"use client";

import {
    assertWebCodecsSupported,
    captureCoverFromCanvas,
    DEFAULT_AUDIO_CHANNELS,
    DEFAULT_AUDIO_SAMPLE_RATE,
    decodeAudioBlob,
    evenDimension,
    pushAudioBufferInChunks,
} from "@/features/media/browser-media";
import { completeComicDramaExportVideo } from "@/services/api/comic-drama";
import { downloadServerMedia, uploadServerMedia } from "@/services/api/server";
import type { VideoCompositionTask } from "@/services/api/video-composition";

export type StoryboardExportSnapshot = {
    projectId: string;
    episodeId?: string | null;
    aspectRatio?: string;
    shots: Array<{ id: string; storageKey?: string | null; startMs: number; durationMs: number; selected: boolean }>;
    texts: Array<{
        id: string;
        content: string;
        startMs: number;
        endMs: number;
        trackNumber: number;
        positionX: number;
        positionY: number;
        fontSize: number;
        fontFamily?: string;
        color?: string;
        alignment?: string;
        backgroundColor?: string;
    }>;
    audioTracks: Array<{ id: string; storageKey: string; startMs: number; trimStartMs: number; trimEndMs: number }>;
};

export type StoryboardExportProgress = {
    percent: number;
    message: string;
};

const TARGET_FPS = 30;

function resolveCanvasSize(aspectRatio?: string): { width: number; height: number } {
    switch (aspectRatio) {
        case "16:9":
            return { width: 1280, height: 720 };
        case "1:1":
            return { width: 1080, height: 1080 };
        case "4:3":
            return { width: 1280, height: 960 };
        case "3:4":
            return { width: 960, height: 1280 };
        case "21:9":
            return { width: 1280, height: 548 };
        default:
            return { width: 720, height: 1280 };
    }
}

function drawTextOverlays(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    texts: StoryboardExportSnapshot["texts"],
    originalTimeMs: number,
) {
    const active = texts.filter((t) => t.content && originalTimeMs >= t.startMs && originalTimeMs < t.endMs);
    for (const item of active) {
        const fontSize = Math.max(14, Math.round((item.fontSize || 36) * (canvasWidth / 720)));
        const fontFamily = item.fontFamily ? `"${item.fontFamily}", sans-serif` : "sans-serif";
        ctx.save();
        ctx.font = `600 ${fontSize}px ${fontFamily}`;
        ctx.textBaseline = "middle";
        const align = item.alignment === "left" || item.alignment === "right" ? item.alignment : "center";
        ctx.textAlign = align;
        const x = Math.max(16, Math.min(canvasWidth - 16, (Number.isFinite(item.positionX) ? item.positionX : 0.5) * canvasWidth));
        const y = Math.max(fontSize, Math.min(canvasHeight - fontSize, (Number.isFinite(item.positionY) ? item.positionY : 0.85) * canvasHeight));
        const lines = item.content.split(/\r?\n/);
        const lineHeight = fontSize * 1.25;
        const totalH = lines.length * lineHeight;
        const maxLineWidth = Math.max(...lines.map((line) => ctx.measureText(line).width), 0);

        if (item.backgroundColor && item.backgroundColor !== "transparent") {
            const padX = Math.round(fontSize * 0.45);
            const padY = Math.round(fontSize * 0.25);
            let bgX = x - maxLineWidth / 2 - padX;
            if (align === "left") bgX = x - padX;
            else if (align === "right") bgX = x - maxLineWidth - padX;
            ctx.fillStyle = item.backgroundColor;
            ctx.fillRect(bgX, y - totalH / 2 - padY, maxLineWidth + padX * 2, totalH + padY * 2);
        }

        ctx.fillStyle = item.color || "#ffffff";
        lines.forEach((line, idx) => {
            const lineY = y - totalH / 2 + lineHeight * (idx + 0.5);
            ctx.strokeStyle = "rgba(0,0,0,0.65)";
            ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.1));
            ctx.lineJoin = "round";
            ctx.strokeText(line, x, lineY);
            ctx.fillText(line, x, lineY);
        });
        ctx.restore();
    }
}

/**
 * 在浏览器端将漫剧/分镜时间轴快照合成为 H.264/AAC MP4（含字幕图层与多轨配音混音），
 * 上传至媒体库后调用服务端 completeExportVideo 完成任务回写。
 */
export async function exportStoryboardInBrowser(
    task: VideoCompositionTask,
    onProgress?: (progress: StoryboardExportProgress) => void,
    signal?: AbortSignal,
): Promise<VideoCompositionTask> {
    assertWebCodecsSupported();
    const snapshot = task.inputSnapshot as StoryboardExportSnapshot | undefined;
    if (!snapshot || !Array.isArray(snapshot.shots)) {
        throw new Error("导出任务缺少时间轴快照，无法在浏览器端合成");
    }
    const selectedShots = snapshot.shots.filter((shot) => shot.selected && shot.durationMs > 0);
    if (selectedShots.length === 0) {
        throw new Error("当前导出范围没有有效镜头");
    }

    const assertNotAborted = () => {
        if (signal?.aborted) throw new DOMException("已取消分镜导出", "AbortError");
    };

    const {
        ALL_FORMATS,
        AudioBufferSource,
        BlobSource,
        BufferTarget,
        CanvasSource,
        Input,
        Mp4OutputFormat,
        Output,
        Quality,
        VideoSampleSink,
        canEncodeAudio,
        canEncodeVideo,
    } = await import("mediabunny");

    const { width: rawW, height: rawH } = resolveCanvasSize(snapshot.aspectRatio);
    const outWidth = evenDimension(rawW, 720);
    const outHeight = evenDimension(rawH, 1280);

    // 1. 下载全部选中镜头的视频与重叠音频轨。
    const videoBlobMap = new Map<string, Blob>();
    const uniqueVideoKeys = [...new Set(selectedShots.map((s) => s.storageKey).filter((k): k is string => Boolean(k)))];
    for (let i = 0; i < uniqueVideoKeys.length; i += 1) {
        assertNotAborted();
        onProgress?.({
            percent: Math.round(((i + 1) / Math.max(1, uniqueVideoKeys.length)) * 18),
            message: `正在下载镜头视频（${i + 1}/${uniqueVideoKeys.length}）…`,
        });
        const blob = await downloadServerMedia(uniqueVideoKeys[i]);
        if (blob && blob.size > 0) videoBlobMap.set(uniqueVideoKeys[i], blob);
    }

    const totalDurationMs = selectedShots.reduce((sum, s) => sum + s.durationMs, 0);
    const totalDurationSec = totalDurationMs / 1000;
    const totalFrames = Math.max(1, Math.round(totalDurationSec * TARGET_FPS));

    // 建立源时间轴到成片时间轴的映射表，用于字幕和配音对齐。
    const mappedShots: Array<{ source: StoryboardExportSnapshot["shots"][number]; outputStartMs: number; frameCount: number }> = [];
    let outputCursorMs = 0;
    for (const shot of selectedShots) {
        const frameCount = Math.max(1, Math.round((shot.durationMs / 1000) * TARGET_FPS));
        mappedShots.push({ source: shot, outputStartMs: outputCursorMs, frameCount });
        outputCursorMs += Math.round((frameCount / TARGET_FPS) * 1000);
    }

    // 2. 提前在 OfflineAudioContext 中混音全部镜头原声与重叠音频轨。
    const overlappingAudio = (snapshot.audioTracks || []).filter((track) =>
        selectedShots.some((shot) => {
            const audioEnd = track.startMs + (track.trimEndMs - track.trimStartMs);
            return track.startMs < shot.startMs + shot.durationMs && audioEnd > shot.startMs;
        }),
    );
    const audioBlobMap = new Map<string, Blob>();
    for (const track of overlappingAudio) {
        if (!audioBlobMap.has(track.storageKey)) {
            assertNotAborted();
            const blob = await downloadServerMedia(track.storageKey);
            if (blob && blob.size > 0) audioBlobMap.set(track.storageKey, blob);
        }
    }

    const videoQuality = new Quality({ bitrate: 6_000_000 });
    const audioQuality = new Quality({ bitrate: 128_000 });
    if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: TARGET_FPS, quality: videoQuality }))) {
        throw new Error(`当前浏览器不支持编码 ${outWidth}×${outHeight} H.264 视频`);
    }
    const canAudio = await canEncodeAudio("aac", {
        numberOfChannels: DEFAULT_AUDIO_CHANNELS,
        sampleRate: DEFAULT_AUDIO_SAMPLE_RATE,
        quality: audioQuality,
    });

    let mixedAudio: AudioBuffer | null = null;
    if (canAudio && (videoBlobMap.size > 0 || audioBlobMap.size > 0)) {
        assertNotAborted();
        onProgress?.({ percent: 22, message: "正在混音视频原声与配音轨…" });
        const frameTotal = Math.max(1, Math.round((outputCursorMs / 1000) * DEFAULT_AUDIO_SAMPLE_RATE));
        const offline = new OfflineAudioContext(DEFAULT_AUDIO_CHANNELS, frameTotal, DEFAULT_AUDIO_SAMPLE_RATE);
        let hasAnyAudio = false;

        for (const ms of mappedShots) {
            const key = ms.source.storageKey;
            const blob = key ? videoBlobMap.get(key) : undefined;
            if (!blob) continue;
            const decoded = await decodeAudioBlob(blob);
            if (!decoded || decoded.duration <= 0) continue;
            const node = offline.createBufferSource();
            node.buffer = decoded;
            node.connect(offline.destination);
            const durSec = Math.min(decoded.duration, ms.source.durationMs / 1000);
            node.start(ms.outputStartMs / 1000, 0, durSec);
            hasAnyAudio = true;
        }

        const audioCache = new Map<string, AudioBuffer | null>();
        for (const track of overlappingAudio) {
            const blob = audioBlobMap.get(track.storageKey);
            if (!blob) continue;
            if (!audioCache.has(track.storageKey)) {
                audioCache.set(track.storageKey, await decodeAudioBlob(blob));
            }
            const decoded = audioCache.get(track.storageKey);
            if (!decoded || decoded.duration <= 0) continue;
            const trackEnd = track.startMs + Math.max(0, track.trimEndMs - track.trimStartMs);
            for (const ms of mappedShots) {
                const start = Math.max(track.startMs, ms.source.startMs);
                const end = Math.min(trackEnd, ms.source.startMs + ms.source.durationMs);
                if (end <= start) continue;
                const offsetInSourceSec = (track.trimStartMs + (start - track.startMs)) / 1000;
                const durSec = Math.min(Math.max(0, decoded.duration - offsetInSourceSec), (end - start) / 1000);
                if (durSec <= 0.01) continue;
                const startInOutSec = (ms.outputStartMs + (start - ms.source.startMs)) / 1000;
                const node = offline.createBufferSource();
                node.buffer = decoded;
                node.connect(offline.destination);
                node.start(startInOutSec, offsetInSourceSec, durSec);
                hasAnyAudio = true;
            }
        }

        if (hasAnyAudio) {
            mixedAudio = await offline.startRendering();
        }
    }

    // 3. 逐帧渲染画面与字幕叠加到 Canvas 并编码为 MP4。
    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建浏览器渲染画布");

    const output = new Output({
        format: new Mp4OutputFormat({ fastStart: "in-memory" }),
        target: new BufferTarget(),
    });

    let cover: { blob: Blob; width: number; height: number } | null = null;
    try {
        const videoSource = new CanvasSource(canvas, { codec: "avc", quality: videoQuality, keyFrameInterval: 2 });
        output.addVideoTrack(videoSource, { frameRate: TARGET_FPS });
        const audioSource = mixedAudio ? new AudioBufferSource({ codec: "aac", quality: audioQuality }) : null;
        if (audioSource) output.addAudioTrack(audioSource);

        await output.start();
        let globalFrame = 0;

        for (let i = 0; i < mappedShots.length; i += 1) {
            const ms = mappedShots[i];
            const blob = ms.source.storageKey ? videoBlobMap.get(ms.source.storageKey) : undefined;
            if (!blob) {
                for (let f = 0; f < ms.frameCount; f += 1) {
                    assertNotAborted();
                    ctx.fillStyle = "#000000";
                    ctx.fillRect(0, 0, outWidth, outHeight);
                    const originalTimeMs = ms.source.startMs + Math.round((f / TARGET_FPS) * 1000);
                    drawTextOverlays(ctx, outWidth, outHeight, snapshot.texts || [], originalTimeMs);
                    if (!cover && globalFrame === 0) cover = await captureCoverFromCanvas(canvas);
                    await videoSource.add(globalFrame / TARGET_FPS, 1 / TARGET_FPS);
                    globalFrame += 1;
                }
                continue;
            }
            const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
            try {
                const videoTrack = await input.getPrimaryVideoTrack();
                if (!videoTrack) {
                    for (let f = 0; f < ms.frameCount; f += 1) {
                        assertNotAborted();
                        ctx.fillStyle = "#000000";
                        ctx.fillRect(0, 0, outWidth, outHeight);
                        const originalTimeMs = ms.source.startMs + Math.round((f / TARGET_FPS) * 1000);
                        drawTextOverlays(ctx, outWidth, outHeight, snapshot.texts || [], originalTimeMs);
                        if (!cover && globalFrame === 0) cover = await captureCoverFromCanvas(canvas);
                        await videoSource.add(globalFrame / TARGET_FPS, 1 / TARGET_FPS);
                        globalFrame += 1;
                    }
                    continue;
                }
                const sink = new VideoSampleSink(videoTrack);
                const srcDurationSec = (await videoTrack.computeDuration()) || ms.source.durationMs / 1000;
                const maxTs = Math.max(0, srcDurationSec - 0.001);
                const timestamps = Array.from({ length: ms.frameCount }, (_, idx) => Math.min(maxTs, idx / TARGET_FPS));
                let localFrame = 0;
                for await (const sample of sink.samplesAtTimestamps(timestamps)) {
                    assertNotAborted();
                    ctx.fillStyle = "#000000";
                    ctx.fillRect(0, 0, outWidth, outHeight);
                    if (sample) {
                        const scale = Math.min(outWidth / sample.displayWidth, outHeight / sample.displayHeight);
                        const drawW = sample.displayWidth * scale;
                        const drawH = sample.displayHeight * scale;
                        sample.draw(ctx, (outWidth - drawW) / 2, (outHeight - drawH) / 2, drawW, drawH);
                        sample.close();
                    }
                    const originalTimeMs = ms.source.startMs + Math.round((localFrame / TARGET_FPS) * 1000);
                    drawTextOverlays(ctx, outWidth, outHeight, snapshot.texts || [], originalTimeMs);
                    if (!cover && globalFrame === 0) cover = await captureCoverFromCanvas(canvas);
                    await videoSource.add(globalFrame / TARGET_FPS, 1 / TARGET_FPS);
                    localFrame += 1;
                    globalFrame += 1;
                    if (globalFrame % 6 === 0 || globalFrame === totalFrames) {
                        const pct = 25 + Math.round((globalFrame / Math.max(1, totalFrames)) * 60);
                        onProgress?.({
                            percent: Math.min(85, pct),
                            message: `正在合成成片画面与字幕（${i + 1}/${mappedShots.length}）…`,
                        });
                        await new Promise<void>((resolve) => setTimeout(resolve, 0));
                    }
                }
            } finally {
                input.dispose();
            }
        }

        if (audioSource && mixedAudio) {
            onProgress?.({ percent: 88, message: "正在写入混音音轨…" });
            await pushAudioBufferInChunks(audioSource, mixedAudio);
        }

        videoSource.close();
        audioSource?.close();
        await output.finalize();

        const buffer = output.target.buffer;
        if (!buffer?.byteLength) throw new Error("浏览器端成片导出未生成有效数据");

        assertNotAborted();
        onProgress?.({ percent: 92, message: "正在上传导出成片…" });
        let coverStorageKey: string | undefined;
        if (cover) {
            const uploadedCover = await uploadServerMedia(
                cover.blob,
                { kind: "image", mimeType: "image/jpeg", width: cover.width, height: cover.height },
                `storyboard-cover-${task.id}.jpg`,
            ).catch(() => null);
            coverStorageKey = uploadedCover?.storageKey;
        }
        const durationMs = Math.round((globalFrame / TARGET_FPS) * 1000);
        const uploaded = await uploadServerMedia(
            new Blob([buffer], { type: "video/mp4" }),
            {
                kind: "video",
                mimeType: "video/mp4",
                width: outWidth,
                height: outHeight,
                durationMs,
                ...(coverStorageKey ? { metadata: { coverStorageKey } } : {}),
            },
            `storyboard-export-${task.id}.mp4`,
        );

        onProgress?.({ percent: 99, message: "正在保存导出结果…" });
        return await completeComicDramaExportVideo({
            taskId: task.id,
            storageKey: uploaded.storageKey,
            width: outWidth,
            height: outHeight,
            durationMs,
        });
    } catch (error) {
        if (output.state !== "finalized") {
            await output.cancel().catch(() => undefined);
        }
        throw error;
    }
}
