"use client";

import type { AudioStrategy } from "@/features/viral-clone/modes";
import { downloadServerMedia, uploadServerMedia } from "@/services/api/server-media";
import {
    completeViralCloneComposition,
    type ViralCloneJobDetail,
} from "@/services/api/viral-clone";

const TARGET_FPS = 24;
const TARGET_SAMPLE_RATE = 48_000;
const TARGET_CHANNELS = 2;
const COVER_MAX_EDGE = 720;
const AUDIO_CHUNK_SECONDS = 1;

export type BrowserComposeProgress = {
    phase: "downloading" | "composing" | "uploading";
    percent: number;
    message: string;
};

function evenDimension(value: number, fallback: number): number {
    const safe = Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
    return Math.max(2, Math.floor(safe / 2) * 2);
}

/**
 * 使用 OfflineAudioContext 将任意 AudioBuffer 重采样/混音为 48kHz 双声道并精确对齐目标时长。
 * 若源音轨缺失则生成等长静音，避免多镜拼接时音画漂移。
 */
async function normalizeAudioToLength(
    source: AudioBuffer | null,
    targetDurationSeconds: number,
): Promise<AudioBuffer> {
    const frameCount = Math.max(1, Math.round(targetDurationSeconds * TARGET_SAMPLE_RATE));
    const offline = new OfflineAudioContext(TARGET_CHANNELS, frameCount, TARGET_SAMPLE_RATE);
    if (source && source.duration > 0) {
        const node = offline.createBufferSource();
        node.buffer = source;
        node.connect(offline.destination);
        node.start(0);
    }
    return offline.startRendering();
}

/**
 * 从视频 Blob 中使用浏览器原生解码器提取音频；若无音轨或解码失败则返回 null。
 */
async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer | null> {
    const arrayBuffer = await blob.arrayBuffer();
    const audioCtx = new AudioContext();
    try {
        return await audioCtx.decodeAudioData(arrayBuffer);
    } catch {
        return null;
    } finally {
        await audioCtx.close().catch(() => undefined);
    }
}

/**
 * 将已归一化的 48kHz 双声道 AudioBuffer 按 1 秒切片顺序送入 AudioBufferSource，避免单次大帧占用峰值内存。
 */
async function pushAudioBufferInChunks(
    audioSource: { add: (buffer: AudioBuffer) => Promise<void> },
    buffer: AudioBuffer,
) {
    const chunkFrames = TARGET_SAMPLE_RATE * AUDIO_CHUNK_SECONDS;
    for (let offset = 0; offset < buffer.length; offset += chunkFrames) {
        const length = Math.min(chunkFrames, buffer.length - offset);
        const chunk = new AudioBuffer({
            length,
            numberOfChannels: buffer.numberOfChannels,
            sampleRate: buffer.sampleRate,
        });
        for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
            chunk.copyToChannel(buffer.getChannelData(ch).subarray(offset, offset + length), ch);
        }
        await audioSource.add(chunk);
    }
}

/**
 * 从当前画布截取首帧封面并按长边 720px 等比缩放为 JPEG Blob。
 */
async function captureCoverFromCanvas(canvas: HTMLCanvasElement): Promise<{ blob: Blob; width: number; height: number } | null> {
    const maxEdge = Math.max(canvas.width, canvas.height);
    const scale = maxEdge > COVER_MAX_EDGE ? COVER_MAX_EDGE / maxEdge : 1;
    const width = Math.max(2, Math.round(canvas.width * scale));
    const height = Math.max(2, Math.round(canvas.height * scale));
    const coverCanvas = document.createElement("canvas");
    coverCanvas.width = width;
    coverCanvas.height = height;
    const ctx = coverCanvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
        coverCanvas.toBlob((result) => resolve(result), "image/jpeg", 0.88),
    );
    if (!blob || blob.size === 0) return null;
    return { blob, width, height };
}

/**
 * 在浏览器端完成爆款复刻多镜拼接、缩放补黑边、音轨策略处理与首帧封面截取，
 * 然后将成片 MP4 与封面 JPEG 上传回服务端并更新任务为完成状态。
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

    // 1. 通过同源代理接口下载全部镜头视频（及 keepSource 模式下的原视频），避免第三方 CORS 污染。
    const totalDownloads = orderedShots.length + (audioStrategy === "keepSource" ? 1 : 0);
    const shotBlobs: Blob[] = [];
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
            message: "正在下载原参考视频音轨…",
        });
        sourceVideoBlob = await downloadServerMedia(job.inputs.sourceVideoKey);
        if (!sourceVideoBlob || sourceVideoBlob.size === 0) {
            throw new Error("下载原参考视频失败，无法保留原音轨");
        }
    }

    // 2. 探测各分镜尺寸、时长与是否存在音轨。
    type ShotMeta = {
        blob: Blob;
        durationSeconds: number;
        frameCount: number;
        width: number;
        height: number;
        hasAudio: boolean;
    };
    const shotMetas: ShotMeta[] = [];
    for (let i = 0; i < shotBlobs.length; i += 1) {
        const input = new Input({ source: new BlobSource(shotBlobs[i]), formats: ALL_FORMATS });
        try {
            const videoTrack = await input.getPrimaryVideoTrack();
            if (!videoTrack) {
                throw new Error(`镜头 ${orderedShots[i].shotIndex} 缺少有效画面轨`);
            }
            const audioTrack = await input.getPrimaryAudioTrack();
            const computed = await videoTrack.computeDuration();
            const durationSeconds = computed > 0.05 ? computed : Math.max(0.5, orderedShots[i].durationSeconds);
            shotMetas.push({
                blob: shotBlobs[i],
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

    const outWidth = evenDimension(shotMetas[0].width, 720);
    const outHeight = evenDimension(shotMetas[0].height, 1280);
    const totalFrames = shotMetas.reduce((sum, item) => sum + item.frameCount, 0);
    const totalDurationSeconds = totalFrames / TARGET_FPS;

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

    const videoQuality = new Quality({ bitrate: 6_000_000 });
    const audioQuality = new Quality({ bitrate: 128_000 });

    if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: TARGET_FPS, quality: videoQuality }))) {
        throw new Error(`当前浏览器不支持编码 ${outWidth}×${outHeight} H.264 视频`);
    }
    if (
        includeAudio &&
        !(await canEncodeAudio("aac", {
            numberOfChannels: TARGET_CHANNELS,
            sampleRate: TARGET_SAMPLE_RATE,
            quality: audioQuality,
        }))
    ) {
        throw new Error("当前浏览器不支持 AAC 音频编码，请切换 Chrome / Edge 浏览器，或选择「静音无声」模式合成");
    }

    // 3. 开始编码：逐镜按 24fps 等比缩放居中补黑边写入 MP4，首帧顺带截取封面。
    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = outHeight;
    const ctx = canvas.getContext("2d");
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

        const audioSource = includeAudio
            ? new AudioBufferSource({ codec: "aac", quality: audioQuality })
            : null;
        if (audioSource) {
            output.addAudioTrack(audioSource);
        }

        await output.start();

        let globalFrame = 0;
        for (let i = 0; i < shotMetas.length; i += 1) {
            const meta = shotMetas[i];
            const input = new Input({ source: new BlobSource(meta.blob), formats: ALL_FORMATS });
            try {
                const videoTrack = await input.getPrimaryVideoTrack();
                if (!videoTrack) throw new Error(`镜头 ${orderedShots[i].shotIndex} 缺少有效画面轨`);
                const sink = new VideoSampleSink(videoTrack);
                const maxTs = Math.max(0, meta.durationSeconds - 0.001);
                const timestamps = Array.from({ length: meta.frameCount }, (_, idx) =>
                    Math.min(maxTs, idx / TARGET_FPS),
                );
                let frameInShot = 0;
                for await (const sample of sink.samplesAtTimestamps(timestamps)) {
                    assertNotAborted();
                    ctx.fillStyle = "#000000";
                    ctx.fillRect(0, 0, outWidth, outHeight);
                    if (sample) {
                        const scale = Math.min(outWidth / sample.displayWidth, outHeight / sample.displayHeight);
                        const drawW = sample.displayWidth * scale;
                        const drawH = sample.displayHeight * scale;
                        const dx = (outWidth - drawW) / 2;
                        const dy = (outHeight - drawH) / 2;
                        sample.draw(ctx, dx, dy, drawW, drawH);
                        sample.close();
                    }
                    if (!cover && globalFrame === 0) {
                        cover = await captureCoverFromCanvas(canvas);
                    }
                    await videoSource.add(globalFrame / TARGET_FPS, 1 / TARGET_FPS);
                    globalFrame += 1;
                    frameInShot += 1;
                    if (frameInShot % 6 === 0 || globalFrame === totalFrames) {
                        onProgress({
                            phase: "composing",
                            percent: 20 + Math.round((globalFrame / totalFrames) * 60),
                            message: `正在合成画面（镜头 ${orderedShots[i].shotIndex}/${shotMetas.length} · ${Math.round((globalFrame / totalFrames) * 100)}%）…`,
                        });
                        await new Promise<void>((resolve) => setTimeout(resolve, 0));
                    }
                }
            } finally {
                input.dispose();
            }

            // native 模式：每镜视频写入后，拼接对应时长音轨（无音轨则补静音）。
            if (audioSource && needNativeAudio) {
                assertNotAborted();
                const decoded = meta.hasAudio ? await decodeAudioBlob(meta.blob) : null;
                const normalized = await normalizeAudioToLength(decoded, meta.frameCount / TARGET_FPS);
                await pushAudioBufferInChunks(audioSource, normalized);
            }
        }

        // keepSource 模式：将原视频音轨按最终画面总时长截断/补齐（等价 FFmpeg -shortest）。
        if (audioSource && needSourceAudio && sourceVideoBlob) {
            assertNotAborted();
            onProgress({
                phase: "composing",
                percent: 82,
                message: "正在合成原视频音轨…",
            });
            const decodedSource = await decodeAudioBlob(sourceVideoBlob);
            const normalizedSource = await normalizeAudioToLength(decodedSource, totalDurationSeconds);
            await pushAudioBufferInChunks(audioSource, normalizedSource);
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

        // 4. 上传成片 MP4 与封面 JPEG 回服务端，并调用完成回传接口更新任务状态。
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
    }
}
