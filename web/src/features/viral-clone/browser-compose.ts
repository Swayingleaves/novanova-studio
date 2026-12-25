"use client";

import {
    decodeAudioTrackWithMediabunny,
    evenDimension,
    pushAudioBufferInChunks,
    yieldToMain,
} from "@/features/media/browser-media";
import type { AudioStrategy } from "@/features/viral-clone/modes";
import {
    applyDipToBlackTransition,
    ensureOverlayFontLoaded,
    normalizeCompositionSpec,
    renderOverlayFrame,
    type ShotOverlayData,
} from "@/features/viral-clone/overlay-renderer";
import { getOrDownloadSourceBlob } from "@/features/viral-clone/source-blob-cache";
import { downloadServerMedia, uploadServerMedia } from "@/services/api/server-media";
import {
    completeViralCloneComposition,
    type ViralCloneJobDetail,
} from "@/services/api/viral-clone";

const TARGET_FPS = 24;
const TARGET_SAMPLE_RATE = 48_000;
const TARGET_CHANNELS = 2;
const COVER_MAX_EDGE = 720;
const MAX_OUTPUT_EDGE = 1920;

export type BrowserComposeProgress = {
    phase: "downloading" | "composing" | "uploading";
    percent: number;
    message: string;
};

async function captureCoverFromCanvas(canvas: HTMLCanvasElement): Promise<{ blob: Blob; width: number; height: number } | null> {
    const maxEdge = Math.max(canvas.width, canvas.height);
    const scale = maxEdge > COVER_MAX_EDGE ? COVER_MAX_EDGE / maxEdge : 1;
    const width = Math.max(2, Math.round(canvas.width * scale));
    const height = Math.max(2, Math.round(canvas.height * scale));
    const coverCanvas = document.createElement("canvas");
    coverCanvas.width = width;
    coverCanvas.height = height;
    const ctx = coverCanvas.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
        coverCanvas.toBlob((result) => resolve(result), "image/jpeg", 0.88),
    );
    coverCanvas.width = 0;
    coverCanvas.height = 0;
    if (!blob || blob.size === 0) return null;
    return { blob, width, height };
}

function chooseModalDimensions(
    metas: Array<{ width: number; height: number }>,
): { width: number; height: number } {
    const counts = new Map<string, { count: number; w: number; h: number }>();
    for (const m of metas) {
        const w = evenDimension(m.width, 720);
        const h = evenDimension(m.height, 1280);
        const key = `${w}x${h}`;
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { count: 1, w, h });
    }
    let best = { count: -1, w: 720, h: 1280 };
    for (const item of counts.values()) {
        if (item.count > best.count) best = item;
    }
    const maxEdge = Math.max(best.w, best.h);
    const scale = maxEdge > MAX_OUTPUT_EDGE ? MAX_OUTPUT_EDGE / maxEdge : 1;
    return {
        width: evenDimension(best.w * scale, 720),
        height: evenDimension(best.h * scale, 1280),
    };
}

/**
 * 在浏览器端完成爆款复刻多镜拼接、缩放（≤5%误差 cover 防微黑边）、音轨处理与 0.5s 封面截取，
 * 然后回传成片与封面并校验 compositionVersion 防覆盖新包装。
 */
export async function composeViralCloneInBrowser(
    job: ViralCloneJobDetail,
    audioStrategy: AudioStrategy,
    onProgress: (progress: BrowserComposeProgress) => void,
    signal?: AbortSignal,
): Promise<ViralCloneJobDetail> {
    const assertNotAborted = () => {
        if (signal?.aborted) {
            throw new DOMException("已停止浏览器合片", "AbortError");
        }
    };
    assertNotAborted();
    if (!globalThis.isSecureContext || typeof globalThis.VideoEncoder === "undefined") {
        throw new Error("当前浏览器不支持本地视频编码（需要 HTTPS 或 localhost 下的 Chrome / Edge）");
    }

    const orderedShots = [...job.shots].sort((a, b) => a.shotIndex - b.shotIndex);
    if (orderedShots.length === 0 || orderedShots.some((s) => !s.videoStorageKey)) {
        throw new Error("存在未完成视频生成的镜头，无法合片");
    }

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

    // 1. 下载全部纯净分镜视频（keepSource 模式复用有界内存 LRU 缓存的原视频）。
    const totalDownloads = orderedShots.length + (audioStrategy === "keepSource" ? 1 : 0);
    const shotBlobs: Array<Blob | null> = [];
    for (let i = 0; i < orderedShots.length; i += 1) {
        assertNotAborted();
        const shot = orderedShots[i];
        onProgress({
            phase: "downloading",
            percent: Math.round(((i + 1) / totalDownloads) * 20),
            message: `正在下载镜头 ${shot.shotIndex}（${i + 1}/${orderedShots.length}）…`,
        });
        const blob = await downloadServerMedia(shot.videoStorageKey!);
        if (!blob || blob.size === 0) {
            throw new Error(`下载镜头 ${shot.shotIndex} 视频失败`);
        }
        shotBlobs.push(blob);
    }

    let sourceVideoBlob: Blob | null = null;
    if (audioStrategy === "keepSource") {
        assertNotAborted();
        onProgress({
            phase: "downloading",
            percent: 20,
            message: "正在读取原参考视频音轨…",
        });
        sourceVideoBlob = await getOrDownloadSourceBlob(job.inputs.sourceVideoKey);
    }

    // 2. 探测各分镜尺寸、时长与音轨存在性。
    type ShotMeta = {
        durationSeconds: number;
        frameCount: number;
        width: number;
        height: number;
        hasAudio: boolean;
    };
    const shotMetas: ShotMeta[] = [];
    for (let i = 0; i < shotBlobs.length; i += 1) {
        const input = new Input({ source: new BlobSource(shotBlobs[i]!), formats: ALL_FORMATS });
        try {
            const videoTrack = await input.getPrimaryVideoTrack();
            if (!videoTrack) {
                throw new Error(`镜头 ${orderedShots[i].shotIndex} 缺少有效画面轨`);
            }
            const audioTrack = await input.getPrimaryAudioTrack();
            const computed = await videoTrack.computeDuration();
            const durationSeconds = computed > 0.05 ? computed : Math.max(0.5, orderedShots[i].durationSeconds);
            shotMetas.push({
                durationSeconds,
                frameCount: Math.max(1, Math.round(durationSeconds * TARGET_FPS)),
                width: videoTrack.displayWidth,
                height: videoTrack.displayHeight,
                hasAudio: Boolean(audioTrack),
            });
        } finally {
            input.dispose();
        }
    }

    let { width: outWidth, height: outHeight } = chooseModalDimensions(shotMetas);
    const totalFrames = shotMetas.reduce((sum, item) => sum + item.frameCount, 0);
    const totalDurationSeconds = totalFrames / TARGET_FPS;
    const coverTargetFrame = Math.min(12, Math.floor(totalFrames / 4));

    const compositionSpec = normalizeCompositionSpec(job.compositionSpec);
    await ensureOverlayFontLoaded();

    let keepSourceHasAudio = false;
    if (audioStrategy === "keepSource" && sourceVideoBlob) {
        const srcInput = new Input({ source: new BlobSource(sourceVideoBlob), formats: ALL_FORMATS });
        try {
            keepSourceHasAudio = Boolean(await srcInput.getPrimaryAudioTrack());
        } finally {
            srcInput.dispose();
        }
    }

    const needNativeAudio = audioStrategy === "native" && shotMetas.some((m) => m.hasAudio);
    const needSourceAudio = audioStrategy === "keepSource" && keepSourceHasAudio;
    const includeAudio = needNativeAudio || needSourceAudio;

    const pickVideoBitrate = (w: number, h: number) => (Math.max(w, h) <= 1280 ? 4_000_000 : 6_000_000);
    let videoQuality = new Quality({ bitrate: pickVideoBitrate(outWidth, outHeight) });
    const audioQuality = new Quality({ bitrate: 128_000 });

    if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: TARGET_FPS, quality: videoQuality }))) {
        // 硬件编码器不支持高分辨率时自动降档至 720p 重试。
        const downScale = 1280 / Math.max(outWidth, outHeight);
        if (downScale < 1) {
            outWidth = evenDimension(outWidth * downScale, 720);
            outHeight = evenDimension(outHeight * downScale, 1280);
            videoQuality = new Quality({ bitrate: pickVideoBitrate(outWidth, outHeight) });
        }
        if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: TARGET_FPS, quality: videoQuality }))) {
            throw new Error(`当前浏览器不支持编码 ${outWidth}×${outHeight} H.264 视频`);
        }
    }

    let audioCodec: "aac" | "opus" | null = null;
    if (includeAudio) {
        if (
            await canEncodeAudio("aac", {
                numberOfChannels: TARGET_CHANNELS,
                sampleRate: TARGET_SAMPLE_RATE,
                quality: audioQuality,
            })
        ) {
            audioCodec = "aac";
        } else if (
            await canEncodeAudio("opus", {
                numberOfChannels: TARGET_CHANNELS,
                sampleRate: TARGET_SAMPLE_RATE,
                quality: audioQuality,
            })
        ) {
            audioCodec = "opus";
        } else {
            throw new Error("当前浏览器不支持 AAC/Opus 音频编码，请切换 Chrome / Edge 浏览器，或选择「静音无声」模式合成");
        }
    }

    // 3. 逐镜编码：采用 Hold Last Frame 防尾帧黑闪，≤5% 比例误差使用 cover 铺满，sRGB 色域一致。
    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) {
        throw new Error("无法创建浏览器渲染画布");
    }

    const output = new Output({
        format: new Mp4OutputFormat({ fastStart: "in-memory" }),
        target: new BufferTarget(),
    });

    let cover: { blob: Blob; width: number; height: number } | null = null;
    try {
        const videoSource = new CanvasSource(canvas, {
            codec: "avc",
            quality: videoQuality,
            keyFrameInterval: 2,
        });
        output.addVideoTrack(videoSource, { frameRate: TARGET_FPS });

        const audioSource = audioCodec ? new AudioBufferSource({ codec: audioCodec, quality: audioQuality }) : null;
        if (audioSource) {
            output.addAudioTrack(audioSource);
        }

        await output.start();

        let globalFrame = 0;
        for (let i = 0; i < shotMetas.length; i += 1) {
            const meta = shotMetas[i];
            const blob = shotBlobs[i]!;
            const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
            try {
                const videoTrack = await input.getPrimaryVideoTrack();
                if (!videoTrack) throw new Error(`镜头 ${orderedShots[i].shotIndex} 缺少有效画面轨`);
                const audioTrack = needNativeAudio ? await input.getPrimaryAudioTrack() : null;
                const sink = new VideoSampleSink(videoTrack);
                const maxTs = Math.max(0, meta.durationSeconds - 0.001);
                const timestamps = Array.from({ length: meta.frameCount }, (_, idx) =>
                    Math.min(maxTs, idx / TARGET_FPS),
                );
                let frameInShot = 0;
                ctx.fillStyle = "#000000";
                ctx.fillRect(0, 0, outWidth, outHeight);
                const outRatio = outWidth / outHeight;
                for await (const sample of sink.samplesAtTimestamps(timestamps)) {
                    assertNotAborted();
                    if (sample) {
                        try {
                            const srcRatio = sample.displayWidth / Math.max(1, sample.displayHeight);
                            const useCover = Math.abs(srcRatio - outRatio) / outRatio <= 0.05;
                            ctx.fillStyle = "#000000";
                            ctx.fillRect(0, 0, outWidth, outHeight);
                            const scale = useCover
                                ? Math.max(outWidth / sample.displayWidth, outHeight / sample.displayHeight)
                                : Math.min(outWidth / sample.displayWidth, outHeight / sample.displayHeight);
                            const drawW = sample.displayWidth * scale;
                            const drawH = sample.displayHeight * scale;
                            sample.draw(ctx, (outWidth - drawW) / 2, (outHeight - drawH) / 2, drawW, drawH);
                        } finally {
                            sample.close();
                        }
                    }
                    // sample === null 时保留上一有效帧（Hold Last Frame），防止尾帧对齐产生黑闪。
                    const shotLocalMs = Math.round((frameInShot / TARGET_FPS) * 1000);
                    const shotDurationMs = Math.round((meta.frameCount / TARGET_FPS) * 1000);
                    const globalTimeMs = Math.round((globalFrame / TARGET_FPS) * 1000);
                    applyDipToBlackTransition(
                        ctx, outWidth, outHeight,
                        i, shotMetas.length, shotLocalMs, shotDurationMs,
                        compositionSpec.transition,
                    );
                    renderOverlayFrame(ctx, {
                        width: outWidth,
                        height: outHeight,
                        globalTimeMs,
                        shotLocalMs,
                        shotDurationMs,
                        spec: compositionSpec,
                        overlay: orderedShots[i].overlayData as ShotOverlayData | undefined,
                    });
                    if (!cover && (globalFrame === coverTargetFrame || globalFrame === totalFrames - 1)) {
                        cover = await captureCoverFromCanvas(canvas);
                    }
                    await videoSource.add(globalFrame / TARGET_FPS, 1 / TARGET_FPS);
                    globalFrame += 1;
                    frameInShot += 1;
                    if (frameInShot % 12 === 0 || globalFrame === totalFrames) {
                        onProgress({
                            phase: "composing",
                            percent: 20 + Math.round((globalFrame / totalFrames) * 60),
                            message: `正在合成画面（镜头 ${orderedShots[i].shotIndex}/${shotMetas.length} · ${Math.round((globalFrame / totalFrames) * 100)}%）…`,
                        });
                        await yieldToMain();
                    }
                }

                // native 模式：复用同一个 Input 的 AudioBufferSink 流式解码该镜音轨（无音轨则补等长静音）。
                if (audioSource && needNativeAudio) {
                    assertNotAborted();
                    const normalized = await decodeAudioTrackWithMediabunny(
                        audioTrack,
                        meta.frameCount / TARGET_FPS,
                        0,
                        meta.frameCount / TARGET_FPS,
                    );
                    await pushAudioBufferInChunks(audioSource, normalized);
                }
            } finally {
                input.dispose();
                // 逐镜编码完成后立即释放大视频 Blob 引用，降低内存峰值。
                shotBlobs[i] = null;
            }
        }

        // keepSource 模式：多镜头按各镜原区间 (startMs, endMs) 逐镜抽取对齐原音轨，避免 clampDurationSeconds 引发漂移。
        if (audioSource && needSourceAudio && sourceVideoBlob) {
            assertNotAborted();
            onProgress({
                phase: "composing",
                percent: 82,
                message: "正在合成原视频音轨…",
            });
            const srcInput = new Input({ source: new BlobSource(sourceVideoBlob), formats: ALL_FORMATS });
            try {
                const srcAudioTrack = await srcInput.getPrimaryAudioTrack();
                const hasShotBounds = orderedShots.length > 1 && orderedShots.every((s) => s.endMs > s.startMs);
                if (hasShotBounds) {
                    for (let i = 0; i < orderedShots.length; i += 1) {
                        assertNotAborted();
                        const s = orderedShots[i];
                        const targetSec = shotMetas[i].frameCount / TARGET_FPS;
                        const sliceStart = Math.max(0, s.startMs / 1000);
                        const sliceEnd = Math.max(sliceStart + 0.05, s.endMs / 1000);
                        const normalizedSlice = await decodeAudioTrackWithMediabunny(
                            srcAudioTrack,
                            targetSec,
                            sliceStart,
                            sliceEnd,
                        );
                        await pushAudioBufferInChunks(audioSource, normalizedSlice);
                    }
                } else {
                    const normalizedSource = await decodeAudioTrackWithMediabunny(
                        srcAudioTrack,
                        totalDurationSeconds,
                        0,
                        totalDurationSeconds,
                    );
                    await pushAudioBufferInChunks(audioSource, normalizedSource);
                }
            } finally {
                srcInput.dispose();
            }
        }

        videoSource.close();
        audioSource?.close();
        await output.finalize();

        const buffer = output.target.buffer;
        if (!buffer?.byteLength) {
            throw new Error("浏览器视频编码未生成有效数据");
        }
        const videoBlob = new Blob([buffer], { type: "video/mp4" });
        const durationMs = Math.round(totalDurationSeconds * 1000);

        // 4. 上传成片 MP4 与 0.5s 封面 JPEG 回服务端，携带 compositionVersion 防覆盖新包装。
        assertNotAborted();
        onProgress({
            phase: "uploading",
            percent: 88,
            message: "正在上传成片视频…",
        });
        const uploadedVideo = await uploadServerMedia(
            videoBlob,
            {
                kind: "video",
                mimeType: "video/mp4",
                width: outWidth,
                height: outHeight,
                durationMs,
            },
            `viral-clone-${job.jobId}.mp4`,
        );

        let coverStorageKey: string | undefined;
        if (cover) {
            onProgress({
                phase: "uploading",
                percent: 95,
                message: "正在上传成片封面…",
            });
            const uploadedCover = await uploadServerMedia(
                cover.blob,
                {
                    kind: "image",
                    mimeType: "image/jpeg",
                    width: cover.width,
                    height: cover.height,
                },
                `viral-clone-cover-${job.jobId}.jpg`,
            );
            coverStorageKey = uploadedCover.storageKey;
        }

        onProgress({
            phase: "uploading",
            percent: 99,
            message: "正在保存任务结果…",
        });
        return await completeViralCloneComposition({
            jobId: job.jobId,
            audioStrategy,
            videoStorageKey: uploadedVideo.storageKey,
            coverStorageKey,
            width: outWidth,
            height: outHeight,
            durationMs,
            compositionVersion: job.compositionVersion,
        });
    } catch (error) {
        if (output.state !== "finalized") {
            try {
                await output.cancel();
            } catch (cleanupError) {
                console.error("释放爆款复刻浏览器合片资源失败", cleanupError);
            }
        }
        throw error;
    } finally {
        canvas.width = 0;
        canvas.height = 0;
    }
}
