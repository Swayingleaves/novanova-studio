"use client";

export const DEFAULT_AUDIO_SAMPLE_RATE = 48_000;
export const DEFAULT_AUDIO_CHANNELS = 2;
const AUDIO_CHUNK_SECONDS = 1;
const COVER_MAX_EDGE = 720;

export type VideoClipProgress = {
    percent: number;
    message: string;
};

export type BrowserVideoProbe = {
    width: number;
    height: number;
    durationMs: number;
    hasAudio: boolean;
};

/** 校验当前环境是否支持 WebCodecs 本地视频编码。 */
export function assertWebCodecsSupported(): void {
    if (!globalThis.isSecureContext || typeof globalThis.VideoEncoder === "undefined") {
        throw new Error("当前浏览器不支持本地视频编码（需要 HTTPS 或 localhost 下的 Chrome / Edge / 新版浏览器）");
    }
}

/** 将视频宽高规整为 H.264 要求的偶数像素。 */
export function evenDimension(value: number, fallback: number): number {
    const safe = Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
    return Math.max(2, Math.floor(safe / 2) * 2);
}

/**
 * 从当前画布截取首帧封面并按指定长边等比缩放为 JPEG Blob。
 */
export async function captureCoverFromCanvas(
    canvas: HTMLCanvasElement,
    maxEdge = COVER_MAX_EDGE,
    quality = 0.88,
): Promise<{ blob: Blob; width: number; height: number } | null> {
    const largest = Math.max(canvas.width, canvas.height);
    const scale = largest > maxEdge ? maxEdge / largest : 1;
    const width = Math.max(2, Math.round(canvas.width * scale));
    const height = Math.max(2, Math.round(canvas.height * scale));
    const coverCanvas = document.createElement("canvas");
    coverCanvas.width = width;
    coverCanvas.height = height;
    const ctx = coverCanvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
        coverCanvas.toBlob((result) => resolve(result), "image/jpeg", quality),
    );
    if (!blob || blob.size === 0) return null;
    return { blob, width, height };
}

/**
 * 使用浏览器原生 <video> + <canvas> 截取视频首帧并导出为 JPEG Blob。
 * 失败时返回 null，避免阻塞上传或展示流程。
 */
export async function captureVideoFirstFrameJpeg(
    source: Blob | string,
    maxEdge = COVER_MAX_EDGE,
    quality = 0.85,
): Promise<{ blob: Blob; width: number; height: number } | null> {
    const objectUrl = source instanceof Blob ? URL.createObjectURL(source) : "";
    const url = objectUrl || (typeof source === "string" ? source : "");
    if (!url) return null;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    if (!objectUrl) {
        video.crossOrigin = "anonymous";
    }
    try {
        await new Promise<void>((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                video.removeEventListener("loadeddata", onReady);
                video.removeEventListener("error", onError);
            };
            const onReady = () => {
                cleanup();
                resolve();
            };
            const onError = () => {
                cleanup();
                reject(new Error("无法解码视频首帧"));
            };
            const timer = setTimeout(onError, 12_000);
            video.addEventListener("loadeddata", onReady);
            video.addEventListener("error", onError);
            video.src = url;
        });
        if (!video.videoWidth || !video.videoHeight) return null;
        if (video.currentTime !== 0) {
            video.currentTime = 0;
            await new Promise<void>((resolve) => {
                const done = () => {
                    video.removeEventListener("seeked", done);
                    resolve();
                };
                video.addEventListener("seeked", done);
                setTimeout(done, 2_000);
            });
        }
        const largest = Math.max(video.videoWidth, video.videoHeight);
        const scale = largest > maxEdge ? maxEdge / largest : 1;
        const width = Math.max(2, Math.round(video.videoWidth * scale));
        const height = Math.max(2, Math.round(video.videoHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, width, height);
        const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((result) => resolve(result), "image/jpeg", quality),
        );
        if (!blob || blob.size === 0) return null;
        return { blob, width, height };
    } catch {
        return null;
    } finally {
        video.removeAttribute("src");
        video.load();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
}

/**
 * 从音视频 Blob 中使用浏览器原生解码器提取 AudioBuffer；若无音轨或解码失败则返回 null。
 */
export async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer | null> {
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
 * 使用 OfflineAudioContext 将任意 AudioBuffer 重采样/混音为 48kHz 双声道并精确对齐目标时长。
 * 若源音轨缺失则生成等长静音，避免多镜拼接时音画漂移。
 */
export async function normalizeAudioToLength(
    source: AudioBuffer | null,
    targetDurationSeconds: number,
    sampleRate = DEFAULT_AUDIO_SAMPLE_RATE,
    channels = DEFAULT_AUDIO_CHANNELS,
): Promise<AudioBuffer> {
    const frameCount = Math.max(1, Math.round(targetDurationSeconds * sampleRate));
    const offline = new OfflineAudioContext(channels, frameCount, sampleRate);
    if (source && source.duration > 0) {
        const node = offline.createBufferSource();
        node.buffer = source;
        node.connect(offline.destination);
        node.start(0);
    }
    return offline.startRendering();
}

/**
 * 按 1 秒切片顺序将 AudioBuffer 送入 mediabunny AudioBufferSource，降低峰值内存。
 */
export async function pushAudioBufferInChunks(
    audioSource: { add: (buffer: AudioBuffer) => Promise<void> },
    buffer: AudioBuffer,
): Promise<void> {
    const chunkFrames = buffer.sampleRate * AUDIO_CHUNK_SECONDS;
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
 * 将 AudioBuffer 编码为标准 16-bit PCM RIFF/WAVE Blob，兼容全部服务端校验与 AI 模型接口。
 */
export function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
    const channels = Math.min(2, Math.max(1, buffer.numberOfChannels));
    const sampleRate = buffer.sampleRate;
    const numFrames = buffer.length;
    const bytesPerSample = 2;
    const blockAlign = channels * bytesPerSample;
    const dataSize = numFrames * blockAlign;
    const arrayBuffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(arrayBuffer);

    const writeAscii = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i += 1) {
            view.setUint8(offset + i, text.charCodeAt(i));
        }
    };

    writeAscii(0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeAscii(8, "WAVE");
    writeAscii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeAscii(36, "data");
    view.setUint32(40, dataSize, true);

    const channelData: Float32Array[] = [];
    for (let ch = 0; ch < channels; ch += 1) {
        channelData.push(buffer.getChannelData(ch));
    }

    let offset = 44;
    for (let i = 0; i < numFrames; i += 1) {
        for (let ch = 0; ch < channels; ch += 1) {
            const sample = Math.max(-1, Math.min(1, channelData[ch][i] ?? 0));
            const int16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
            view.setInt16(offset, int16, true);
            offset += 2;
        }
    }

    return new Blob([arrayBuffer], { type: "audio/wav" });
}

/**
 * 在浏览器端按起止毫秒裁剪音频并导出 16-bit PCM WAV。
 */
export async function clipAudioBlobInBrowser(
    blob: Blob,
    trimStartMs: number,
    trimEndMs: number,
): Promise<{ blob: Blob; durationMs: number; mimeType: string }> {
    const decoded = await decodeAudioBlob(blob);
    if (!decoded || decoded.duration <= 0) {
        throw new Error("无法解码源音频文件");
    }
    const totalMs = Math.round(decoded.duration * 1000);
    const startMs = Math.max(0, Math.min(totalMs, Math.round(trimStartMs)));
    const endMs = Math.max(startMs, Math.min(totalMs, Math.round(trimEndMs)));
    const durationMs = endMs - startMs;
    if (durationMs < 100) {
        throw new Error("音频裁剪时长至少需要 0.1 秒");
    }
    const targetSampleRate = decoded.sampleRate || 44_100;
    const targetChannels = Math.min(2, Math.max(1, decoded.numberOfChannels));
    const frameCount = Math.max(1, Math.round((durationMs / 1000) * targetSampleRate));
    const offline = new OfflineAudioContext(targetChannels, frameCount, targetSampleRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0, startMs / 1000, durationMs / 1000);
    const rendered = await offline.startRendering();
    return {
        blob: encodeAudioBufferToWavBlob(rendered),
        durationMs: Math.round(rendered.duration * 1000),
        mimeType: "audio/wav",
    };
}

/**
 * 使用 mediabunny 探测视频分辨率、时长与音轨信息。
 */
export async function probeVideoInBrowser(blob: Blob): Promise<BrowserVideoProbe> {
    const { ALL_FORMATS, BlobSource, Input } = await import("mediabunny");
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const videoTrack = await input.getPrimaryVideoTrack();
        if (!videoTrack) {
            throw new Error("视频缺少有效画面轨");
        }
        const audioTrack = await input.getPrimaryAudioTrack();
        const computed = await videoTrack.computeDuration();
        return {
            width: evenDimension(videoTrack.displayWidth, 1280),
            height: evenDimension(videoTrack.displayHeight, 720),
            durationMs: Math.max(1, Math.round((computed || 0) * 1000)),
            hasAudio: Boolean(audioTrack),
        };
    } finally {
        input.dispose();
    }
}

/**
 * 在浏览器端使用 mediabunny + WebCodecs 对视频执行帧级精确裁剪，输出 H.264/AAC MP4。
 */
export async function clipVideoBlobInBrowser(
    blob: Blob,
    trimStartMs: number,
    trimEndMs: number,
    options: {
        fps?: number;
        videoBitrate?: number;
        onProgress?: (progress: VideoClipProgress) => void;
        signal?: AbortSignal;
    } = {},
): Promise<{ blob: Blob; width: number; height: number; durationMs: number }> {
    assertWebCodecsSupported();
    const signal = options.signal;
    const assertNotAborted = () => {
        if (signal?.aborted) {
            throw new DOMException("已取消视频裁剪", "AbortError");
        }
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

    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
        const videoTrack = await input.getPrimaryVideoTrack();
        if (!videoTrack) {
            throw new Error("源视频缺少有效画面轨");
        }
        const audioTrack = await input.getPrimaryAudioTrack();
        const totalDurationSec = await videoTrack.computeDuration();
        const totalMs = Math.max(0, Math.round((totalDurationSec || 0) * 1000));
        const startMs = Math.max(0, Math.round(trimStartMs));
        const endMs = Math.min(totalMs > 0 ? totalMs : Math.round(trimEndMs), Math.round(trimEndMs));
        const clipDurationMs = endMs - startMs;
        if (clipDurationMs < 100) {
            throw new Error("视频裁剪时长至少需要 0.1 秒");
        }

        const outWidth = evenDimension(videoTrack.displayWidth, 1280);
        const outHeight = evenDimension(videoTrack.displayHeight, 720);
        const fps = options.fps ?? 30;
        const clipDurationSec = clipDurationMs / 1000;
        const frameCount = Math.max(1, Math.round(clipDurationSec * fps));
        const includeAudio = Boolean(audioTrack);

        const videoQuality = new Quality({ bitrate: options.videoBitrate ?? 6_000_000 });
        const audioQuality = new Quality({ bitrate: 128_000 });

        if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: fps, quality: videoQuality }))) {
            throw new Error(`当前浏览器不支持编码 ${outWidth}×${outHeight} H.264 视频`);
        }
        const canAudio =
            includeAudio &&
            (await canEncodeAudio("aac", {
                numberOfChannels: DEFAULT_AUDIO_CHANNELS,
                sampleRate: DEFAULT_AUDIO_SAMPLE_RATE,
                quality: audioQuality,
            }));

        const canvas = document.createElement("canvas");
        canvas.width = outWidth;
        canvas.height = outHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("无法创建浏览器渲染画布");

        const output = new Output({
            format: new Mp4OutputFormat({ fastStart: "in-memory" }),
            target: new BufferTarget(),
        });

        try {
            const videoSource = new CanvasSource(canvas, {
                codec: "avc",
                quality: videoQuality,
                keyFrameInterval: 2,
            });
            output.addVideoTrack(videoSource, { frameRate: fps });

            const audioSource = canAudio
                ? new AudioBufferSource({ codec: "aac", quality: audioQuality })
                : null;
            if (audioSource) {
                output.addAudioTrack(audioSource);
            }

            await output.start();

            const sink = new VideoSampleSink(videoTrack);
            const startSec = startMs / 1000;
            const maxTs = Math.max(startSec, (totalDurationSec || endMs / 1000) - 0.001);
            const timestamps = Array.from({ length: frameCount }, (_, idx) =>
                Math.min(maxTs, startSec + idx / fps),
            );

            let frameIdx = 0;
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
                await videoSource.add(frameIdx / fps, 1 / fps);
                frameIdx += 1;
                if (frameIdx % 6 === 0 || frameIdx === frameCount) {
                    options.onProgress?.({
                        percent: Math.round((frameIdx / frameCount) * 85),
                        message: `正在裁剪视频（${Math.round((frameIdx / frameCount) * 100)}%）…`,
                    });
                    await new Promise<void>((resolve) => setTimeout(resolve, 0));
                }
            }

            if (audioSource) {
                assertNotAborted();
                options.onProgress?.({ percent: 90, message: "正在处理裁剪音轨…" });
                const decoded = await decodeAudioBlob(blob);
                if (decoded && decoded.duration > 0) {
                    const targetFrames = Math.max(1, Math.round(clipDurationSec * DEFAULT_AUDIO_SAMPLE_RATE));
                    const offline = new OfflineAudioContext(DEFAULT_AUDIO_CHANNELS, targetFrames, DEFAULT_AUDIO_SAMPLE_RATE);
                    const srcNode = offline.createBufferSource();
                    srcNode.buffer = decoded;
                    srcNode.connect(offline.destination);
                    srcNode.start(0, startSec, clipDurationSec);
                    const rendered = await offline.startRendering();
                    await pushAudioBufferInChunks(audioSource, rendered);
                } else {
                    const silent = await normalizeAudioToLength(null, clipDurationSec);
                    await pushAudioBufferInChunks(audioSource, silent);
                }
            }

            videoSource.close();
            audioSource?.close();
            await output.finalize();

            const buffer = output.target.buffer;
            if (!buffer?.byteLength) {
                throw new Error("浏览器视频裁剪未生成有效数据");
            }
            options.onProgress?.({ percent: 100, message: "视频裁剪完成" });
            return {
                blob: new Blob([buffer], { type: "video/mp4" }),
                width: outWidth,
                height: outHeight,
                durationMs: Math.round((frameCount / fps) * 1000),
            };
        } catch (error) {
            if (output.state !== "finalized") {
                await output.cancel().catch(() => undefined);
            }
            throw error;
        }
    } finally {
        input.dispose();
    }
}

/**
 * 浏览器端简易帧差转场检测：低分辨率采样比较相邻帧 RGB 平均绝对差，返回候选切点毫秒数组。
 */
export async function detectSceneCutsInBrowser(
    blob: Blob,
    durationMs: number,
    options: { sampleStepMs?: number; threshold?: number; minGapMs?: number } = {},
): Promise<number[]> {
    const sampleStepMs = options.sampleStepMs ?? 500;
    const threshold = options.threshold ?? 32;
    const minGapMs = options.minGapMs ?? 2000;
    if (durationMs < minGapMs * 2) return [];

    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 36;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
        URL.revokeObjectURL(objectUrl);
        return [];
    }

    const cuts: number[] = [];
    let prevPixels: Uint8ClampedArray | null = null;
    let lastCutMs = 0;

    try {
        await new Promise<void>((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                video.removeEventListener("loadeddata", onReady);
                video.removeEventListener("error", onError);
            };
            const onReady = () => {
                cleanup();
                resolve();
            };
            const onError = () => {
                cleanup();
                reject(new Error("无法加载视频进行转场检测"));
            };
            const timer = setTimeout(onError, 15_000);
            video.addEventListener("loadeddata", onReady);
            video.addEventListener("error", onError);
            video.src = objectUrl;
        });

        for (let t = 0; t < durationMs; t += sampleStepMs) {
            video.currentTime = Math.min(Math.max(0, durationMs / 1000 - 0.05), t / 1000);
            await new Promise<void>((resolve) => {
                const done = () => {
                    video.removeEventListener("seeked", done);
                    resolve();
                };
                video.addEventListener("seeked", done);
                setTimeout(done, 1_500);
            });
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            if (prevPixels) {
                let diff = 0;
                const pixelCount = canvas.width * canvas.height;
                for (let i = 0; i < data.length; i += 4) {
                    diff += Math.abs(data[i] - prevPixels[i]);
                    diff += Math.abs(data[i + 1] - prevPixels[i + 1]);
                    diff += Math.abs(data[i + 2] - prevPixels[i + 2]);
                }
                const meanDiff = diff / (pixelCount * 3);
                if (meanDiff >= threshold && t - lastCutMs >= minGapMs) {
                    cuts.push(t);
                    lastCutMs = t;
                }
            }
            prevPixels = new Uint8ClampedArray(data);
        }
        return cuts;
    } catch {
        return [];
    } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(objectUrl);
    }
}

/**
 * 从视频 Blob 的指定毫秒位置抽取一帧并导出为 JPEG Blob。
 */
export async function extractVideoFrameAtMsJpeg(
    blob: Blob,
    timeMs: number,
    maxEdge = 1280,
    quality = 0.9,
): Promise<{ blob: Blob; width: number; height: number } | null> {
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
        await new Promise<void>((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                video.removeEventListener("loadeddata", onReady);
                video.removeEventListener("error", onError);
            };
            const onReady = () => {
                cleanup();
                resolve();
            };
            const onError = () => {
                cleanup();
                reject(new Error("无法加载视频抽帧"));
            };
            const timer = setTimeout(onError, 15_000);
            video.addEventListener("loadeddata", onReady);
            video.addEventListener("error", onError);
            video.src = objectUrl;
        });
        if (!video.videoWidth || !video.videoHeight) return null;
        const maxSec = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.05) : timeMs / 1000;
        const targetSec = Math.max(0, Math.min(maxSec, timeMs / 1000));
        if (Math.abs(video.currentTime - targetSec) > 0.01) {
            video.currentTime = targetSec;
            await new Promise<void>((resolve) => {
                const done = () => {
                    video.removeEventListener("seeked", done);
                    resolve();
                };
                video.addEventListener("seeked", done);
                setTimeout(done, 3_000);
            });
        }
        const largest = Math.max(video.videoWidth, video.videoHeight);
        const scale = largest > maxEdge ? maxEdge / largest : 1;
        const width = Math.max(2, Math.round(video.videoWidth * scale));
        const height = Math.max(2, Math.round(video.videoHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, width, height);
        const jpeg = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((result) => resolve(result), "image/jpeg", quality),
        );
        if (!jpeg || jpeg.size === 0) return null;
        return { blob: jpeg, width, height };
    } catch {
        return null;
    } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(objectUrl);
    }
}

/**
 * 在浏览器端拼接多段视频（画布视频合成），统一缩放补黑边并保留原音轨（缺失音轨补静音），输出 H.264/AAC MP4 与首帧封面。
 */
export async function composeVideosInBrowser(
    blobs: Blob[],
    options: {
        fps?: number;
        videoBitrate?: number;
        onProgress?: (progress: VideoClipProgress) => void;
        signal?: AbortSignal;
    } = {},
): Promise<{
    blob: Blob;
    width: number;
    height: number;
    durationMs: number;
    cover: { blob: Blob; width: number; height: number } | null;
}> {
    assertWebCodecsSupported();
    if (blobs.length < 2) {
        throw new Error("至少需要 2 段视频才能执行合成");
    }
    const signal = options.signal;
    const assertNotAborted = () => {
        if (signal?.aborted) {
            throw new DOMException("已取消视频合成", "AbortError");
        }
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

    const fps = options.fps ?? 30;
    const metas: Array<{ blob: Blob; durationSec: number; frameCount: number; width: number; height: number; hasAudio: boolean }> = [];
    for (let i = 0; i < blobs.length; i += 1) {
        const input = new Input({ source: new BlobSource(blobs[i]), formats: ALL_FORMATS });
        try {
            const videoTrack = await input.getPrimaryVideoTrack();
            if (!videoTrack) throw new Error(`第 ${i + 1} 段视频缺少有效画面轨`);
            const audioTrack = await input.getPrimaryAudioTrack();
            const computed = await videoTrack.computeDuration();
            const durationSec = computed > 0.05 ? computed : 1;
            metas.push({
                blob: blobs[i],
                durationSec,
                frameCount: Math.max(1, Math.round(durationSec * fps)),
                width: videoTrack.displayWidth,
                height: videoTrack.displayHeight,
                hasAudio: Boolean(audioTrack),
            });
        } finally {
            input.dispose();
        }
    }

    const outWidth = evenDimension(metas[0].width, 1280);
    const outHeight = evenDimension(metas[0].height, 720);
    const totalFrames = metas.reduce((sum, item) => sum + item.frameCount, 0);
    const includeAudio = metas.some((m) => m.hasAudio);

    const videoQuality = new Quality({ bitrate: options.videoBitrate ?? 6_000_000 });
    const audioQuality = new Quality({ bitrate: 128_000 });

    if (!(await canEncodeVideo("avc", { width: outWidth, height: outHeight, frameRate: fps, quality: videoQuality }))) {
        throw new Error(`当前浏览器不支持编码 ${outWidth}×${outHeight} H.264 视频`);
    }
    const canAudio =
        includeAudio &&
        (await canEncodeAudio("aac", {
            numberOfChannels: DEFAULT_AUDIO_CHANNELS,
            sampleRate: DEFAULT_AUDIO_SAMPLE_RATE,
            quality: audioQuality,
        }));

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
        output.addVideoTrack(videoSource, { frameRate: fps });
        const audioSource = canAudio ? new AudioBufferSource({ codec: "aac", quality: audioQuality }) : null;
        if (audioSource) output.addAudioTrack(audioSource);

        await output.start();
        let globalFrame = 0;

        for (let i = 0; i < metas.length; i += 1) {
            const meta = metas[i];
            const input = new Input({ source: new BlobSource(meta.blob), formats: ALL_FORMATS });
            try {
                const videoTrack = await input.getPrimaryVideoTrack();
                if (!videoTrack) throw new Error(`第 ${i + 1} 段视频缺少有效画面轨`);
                const sink = new VideoSampleSink(videoTrack);
                const maxTs = Math.max(0, meta.durationSec - 0.001);
                const timestamps = Array.from({ length: meta.frameCount }, (_, idx) => Math.min(maxTs, idx / fps));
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
                    if (!cover && globalFrame === 0) {
                        cover = await captureCoverFromCanvas(canvas);
                    }
                    await videoSource.add(globalFrame / fps, 1 / fps);
                    globalFrame += 1;
                    if (globalFrame % 6 === 0 || globalFrame === totalFrames) {
                        const pct = Math.round((globalFrame / totalFrames) * 90);
                        options.onProgress?.({
                            percent: pct,
                            message: `正在合成视频（${i + 1}/${metas.length} · ${pct}%）…`,
                        });
                        await new Promise<void>((resolve) => setTimeout(resolve, 0));
                    }
                }
            } finally {
                input.dispose();
            }

            if (audioSource) {
                assertNotAborted();
                const decoded = meta.hasAudio ? await decodeAudioBlob(meta.blob) : null;
                const normalized = await normalizeAudioToLength(decoded, meta.frameCount / fps);
                await pushAudioBufferInChunks(audioSource, normalized);
            }
        }

        videoSource.close();
        audioSource?.close();
        await output.finalize();

        const buffer = output.target.buffer;
        if (!buffer?.byteLength) throw new Error("浏览器视频合成未生成有效数据");
        options.onProgress?.({ percent: 100, message: "视频合成完成" });
        return {
            blob: new Blob([buffer], { type: "video/mp4" }),
            width: outWidth,
            height: outHeight,
            durationMs: Math.round((totalFrames / fps) * 1000),
            cover,
        };
    } catch (error) {
        if (output.state !== "finalized") {
            await output.cancel().catch(() => undefined);
        }
        throw error;
    }
}
