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
import { getStoryboardFonts } from "@/features/comic-drama/components/storyboard-fonts";
import type { StoryboardFontFamily } from "@/features/comic-drama/types";
import { saveComicDramaExportVideo } from "@/services/api/comic-drama";
import { downloadServerMedia, uploadServerMedia } from "@/services/api/server";
import type { VideoCompositionTask } from "@/services/api/video-composition";
import {
    resolveExportCanvasSize,
    type EpisodeExportResolution,
    type EpisodeSynthesisSnapshot,
    type SynthesisSnapshotShot,
    type SynthesisSnapshotText,
} from "./episode-video-synthesis-plan";

export type StoryboardExportProgress = {
    percent: number;
    message: string;
};

export type SynthesizedEpisodeVideo = {
    blob: Blob;
    blobUrl: string;
    cover: { blob: Blob; width: number; height: number } | null;
    width: number;
    height: number;
    durationMs: number;
    includedShotCount: number;
    resolution: EpisodeExportResolution;
};

const TARGET_FPS = 30;

function resolveCanvasFontFamily(fontKey?: string): string {
    if (!fontKey) return "sans-serif";
    const fonts = getStoryboardFonts();
    const matched = fonts[fontKey as StoryboardFontFamily];
    if (matched) return `${matched.cssFamily}, sans-serif`;
    return `"${fontKey}", sans-serif`;
}

function drawTextOverlays(
    ctx: CanvasRenderingContext2D,
    canvasWidth: number,
    canvasHeight: number,
    texts: SynthesisSnapshotText[],
    originalTimeMs: number,
) {
    const active = texts.filter((t) => t.content && originalTimeMs >= t.startMs && originalTimeMs < t.endMs);
    for (const item of active) {
        const fontSize = Math.max(14, Math.round((item.fontSize || 36) * (canvasWidth / 720)));
        const fontFamily = resolveCanvasFontFamily(item.fontFamily);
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

async function fetchShotVideoBlob(shot: SynthesisSnapshotShot, signal?: AbortSignal): Promise<Blob | null> {
    if (shot.storageKey) {
        const blob = await downloadServerMedia(shot.storageKey);
        if (blob && blob.size > 0) return blob;
    }
    if (shot.url) {
        const response = await fetch(shot.url, { signal });
        if (response.ok) {
            const blob = await response.blob();
            if (blob.size > 0) return blob;
        }
    }
    return null;
}

async function ensureStoryboardFontsLoaded(texts: SynthesisSnapshotText[]): Promise<void> {
    if (typeof document === "undefined" || !("fonts" in document)) return;
    const families = new Set(texts.map((t) => t.fontFamily).filter((f): f is string => Boolean(f)));
    if (families.size === 0) return;
    const fonts = getStoryboardFonts();
    await Promise.all(
        [...families].map(async (key) => {
            const font = fonts[key as StoryboardFontFamily];
            const family = font ? font.cssFamily.split(",")[0] : `"${key}"`;
            await document.fonts.load(`600 24px ${family}`).catch(() => undefined);
        }),
    );
}

/**
 * 在浏览器端纯本地将单集选中镜头视频、字幕轨与配音轨合成为 H.264/AAC MP4。
 * 不会提前创建服务端任务或自动上传，返回本地 Blob URL 供用户立即预览。
 */
export async function synthesizeEpisodeVideoInBrowser(
    snapshot: EpisodeSynthesisSnapshot,
    options?: {
        resolution?: EpisodeExportResolution;
        onProgress?: (progress: StoryboardExportProgress) => void;
        signal?: AbortSignal;
    },
): Promise<SynthesizedEpisodeVideo> {
    assertWebCodecsSupported();
    const resolution = options?.resolution || "720p";
    const onProgress = options?.onProgress;
    const signal = options?.signal;
    const selectedShots = (snapshot.shots || []).filter((shot) => shot.selected && (shot.storageKey || shot.url));
    if (selectedShots.length === 0) {
        throw new Error("当前分集没有可用于合成的已完成镜头视频");
    }

    const assertNotAborted = () => {
        if (signal?.aborted) throw new DOMException("已取消成片合成", "AbortError");
    };

    await ensureStoryboardFontsLoaded(snapshot.texts || []);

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

    const sizeConfig = resolveExportCanvasSize(snapshot.aspectRatio, resolution);
    const outWidth = evenDimension(sizeConfig.width, 720);
    const outHeight = evenDimension(sizeConfig.height, 1280);

    const videoQuality = new Quality({ bitrate: sizeConfig.videoBitrate });
    const audioQuality = new Quality({ bitrate: 128_000 });
    if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: TARGET_FPS, quality: videoQuality }))) {
        throw new Error(`当前浏览器不支持编码 ${outWidth}×${outHeight} H.264 视频`);
    }
    const canAudio = await canEncodeAudio("aac", {
        numberOfChannels: DEFAULT_AUDIO_CHANNELS,
        sampleRate: DEFAULT_AUDIO_SAMPLE_RATE,
        quality: audioQuality,
    });

    // 1. 下载全部选中镜头视频（按 storageKey 或 URL 去重缓存）并探测真实视频时长。
    const shotBlobMap = new Map<string, Blob>();
    const shotDurationSecMap = new Map<string, number>();
    for (let i = 0; i < selectedShots.length; i += 1) {
        assertNotAborted();
        const shot = selectedShots[i];
        const cacheKey = shot.storageKey || shot.url || shot.id;
        onProgress?.({
            percent: Math.round(((i + 1) / Math.max(1, selectedShots.length)) * 20),
            message: `正在下载镜头视频（${i + 1}/${selectedShots.length}）…`,
        });
        let blob = shotBlobMap.get(cacheKey) || null;
        if (!blob) {
            blob = await fetchShotVideoBlob(shot, signal);
            if (!blob) {
                throw new Error(`无法下载镜头 #${shot.shotNumber ?? i + 1} 的视频文件，请稍后重试`);
            }
            shotBlobMap.set(cacheKey, blob);
        }
        const probeInput = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        try {
            const videoTrack = await probeInput.getPrimaryVideoTrack();
            const computed = videoTrack ? await videoTrack.computeDuration() : 0;
            const fallbackSec = Math.max(0.2, shot.durationMs / 1000);
            shotDurationSecMap.set(shot.id, computed && Number.isFinite(computed) && computed > 0.05 ? computed : fallbackSec);
        } finally {
            probeInput.dispose();
        }
    }

    // 按真实视频时长构建成片输出时间轴，避免规划时长与真实视频时长不一致造成截断或冻帧。
    const mappedShots: Array<{
        source: SynthesisSnapshotShot;
        cacheKey: string;
        durationSec: number;
        outputStartMs: number;
        frameCount: number;
    }> = [];
    let outputCursorMs = 0;
    for (const shot of selectedShots) {
        const durationSec = shotDurationSecMap.get(shot.id) || Math.max(0.2, shot.durationMs / 1000);
        const frameCount = Math.max(1, Math.round(durationSec * TARGET_FPS));
        mappedShots.push({
            source: shot,
            cacheKey: shot.storageKey || shot.url || shot.id,
            durationSec,
            outputStartMs: outputCursorMs,
            frameCount,
        });
        outputCursorMs += Math.round((frameCount / TARGET_FPS) * 1000);
    }
    const totalFrames = mappedShots.reduce((sum, item) => sum + item.frameCount, 0);

    // 2. 提前在 OfflineAudioContext 中混音全部镜头原声与重叠配音/音乐轨。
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

    let mixedAudio: AudioBuffer | null = null;
    if (canAudio && (shotBlobMap.size > 0 || audioBlobMap.size > 0)) {
        assertNotAborted();
        onProgress?.({ percent: 24, message: "正在混音视频原声与配音轨…" });
        const frameTotal = Math.max(1, Math.round((outputCursorMs / 1000) * DEFAULT_AUDIO_SAMPLE_RATE));
        const offline = new OfflineAudioContext(DEFAULT_AUDIO_CHANNELS, frameTotal, DEFAULT_AUDIO_SAMPLE_RATE);
        let hasAnyAudio = false;
        const decodedVideoAudioCache = new Map<string, AudioBuffer | null>();

        for (const ms of mappedShots) {
            const blob = shotBlobMap.get(ms.cacheKey);
            if (!blob) continue;
            if (!decodedVideoAudioCache.has(ms.cacheKey)) {
                decodedVideoAudioCache.set(ms.cacheKey, await decodeAudioBlob(blob));
            }
            const decoded = decodedVideoAudioCache.get(ms.cacheKey);
            if (!decoded || decoded.duration <= 0) continue;
            const node = offline.createBufferSource();
            node.buffer = decoded;
            node.connect(offline.destination);
            const durSec = Math.min(decoded.duration, ms.durationSec);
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
            const blob = shotBlobMap.get(ms.cacheKey);
            if (!blob) continue;
            const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
            try {
                const videoTrack = await input.getPrimaryVideoTrack();
                if (!videoTrack) continue;
                const sink = new VideoSampleSink(videoTrack);
                const maxTs = Math.max(0, ms.durationSec - 0.001);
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
                        const pct = 26 + Math.round((globalFrame / Math.max(1, totalFrames)) * 64);
                        onProgress?.({
                            percent: Math.min(90, pct),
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
            onProgress?.({ percent: 92, message: "正在写入混音音轨…" });
            await pushAudioBufferInChunks(audioSource, mixedAudio);
        }

        videoSource.close();
        audioSource?.close();
        await output.finalize();

        const buffer = output.target.buffer;
        if (!buffer?.byteLength) throw new Error("浏览器端成片合成未生成有效数据");

        assertNotAborted();
        const blob = new Blob([buffer], { type: "video/mp4" });
        const blobUrl = URL.createObjectURL(blob);
        const durationMs = Math.max(1, Math.round((globalFrame / TARGET_FPS) * 1000));
        onProgress?.({ percent: 100, message: "本地合成完成，可直接预览或上传保存" });
        return {
            blob,
            blobUrl,
            cover,
            width: outWidth,
            height: outHeight,
            durationMs,
            includedShotCount: mappedShots.length,
            resolution,
        };
    } catch (error) {
        if (output.state !== "finalized") {
            await output.cancel().catch(() => undefined);
        }
        throw error;
    }
}

/**
 * 将用户预览确认后的本地合成成片上传至媒体存储并按分集保存到服务端。
 */
export async function uploadSynthesizedEpisodeVideo(params: {
    projectId: string;
    episodeId: string | null;
    synthesized: SynthesizedEpisodeVideo;
    onProgress?: (progress: StoryboardExportProgress) => void;
}): Promise<VideoCompositionTask> {
    const { projectId, episodeId, synthesized, onProgress } = params;
    const epTag = episodeId && episodeId !== "all" ? episodeId : "all";
    onProgress?.({ percent: 15, message: "正在上传成片封面…" });
    let coverStorageKey: string | undefined;
    if (synthesized.cover) {
        const uploadedCover = await uploadServerMedia(
            synthesized.cover.blob,
            {
                kind: "image",
                mimeType: "image/jpeg",
                width: synthesized.cover.width,
                height: synthesized.cover.height,
            },
            `episode-cover-${epTag}-${Date.now()}.jpg`,
        ).catch(() => null);
        coverStorageKey = uploadedCover?.storageKey;
    }

    onProgress?.({ percent: 45, message: "正在上传 MP4 成片至服务端…" });
    const uploaded = await uploadServerMedia(
        synthesized.blob,
        {
            kind: "video",
            mimeType: "video/mp4",
            width: synthesized.width,
            height: synthesized.height,
            durationMs: synthesized.durationMs,
            ...(coverStorageKey ? { metadata: { coverStorageKey } } : {}),
        },
        `episode-export-${epTag}-${Date.now()}.mp4`,
    );

    onProgress?.({ percent: 90, message: "正在保存本集成片记录…" });
    const saved = await saveComicDramaExportVideo({
        projectId,
        episodeId: episodeId && episodeId !== "all" ? episodeId : null,
        storageKey: uploaded.storageKey,
        width: synthesized.width,
        height: synthesized.height,
        durationMs: synthesized.durationMs,
    });
    onProgress?.({ percent: 100, message: "已保存到服务端" });
    return saved;
}

/** 零服务端流量直接触发浏览器下载本地合成的 MP4 Blob。 */
export function downloadBlobAsMp4(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName.endsWith(".mp4") ? fileName : `${fileName}.mp4`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
