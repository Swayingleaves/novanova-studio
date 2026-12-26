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

/** 检测当前浏览器是否具备本地 WebCodecs 编解码能力。 */
export function isWebCodecsSupported(): boolean {
    return Boolean(globalThis.isSecureContext && typeof globalThis.VideoEncoder !== "undefined");
}

/**
 * 让出主线程且避开后台标签页 setTimeout(0) 1000ms 节流。
 * 优先使用 scheduler.yield()，回退 MessageChannel 宏任务。
 */
export function yieldToMain(): Promise<void> {
    const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (scheduler && typeof scheduler.yield === "function") {
        return scheduler.yield();
    }
    if (typeof MessageChannel !== "undefined") {
        return new Promise<void>((resolve) => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => resolve();
            channel.port2.postMessage(null);
        });
    }
    return new Promise<void>((resolve) => setTimeout(resolve, 0));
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
 * 使用 mediabunny AudioBufferSink 流式解码音轨并重采样对齐为 48kHz 双声道，
 * 避免 new AudioContext() 实例限制、Autoplay Policy 挂起与整文件 arrayBuffer() 内存峰值。
 */
export async function decodeAudioTrackWithMediabunny(
    audioTrack: unknown,
    targetDurationSeconds: number,
    startSec = 0,
    endSec?: number,
    sampleRate = DEFAULT_AUDIO_SAMPLE_RATE,
    channels = DEFAULT_AUDIO_CHANNELS,
): Promise<AudioBuffer> {
    const { AudioBufferSink } = await import("mediabunny");
    const safeTarget = Math.max(0.05, targetDurationSeconds);
    const frameCount = Math.max(1, Math.round(safeTarget * sampleRate));
    const offline = new OfflineAudioContext(channels, frameCount, sampleRate);
    if (audioTrack) {
        const sink = new AudioBufferSink(audioTrack as ConstructorParameters<typeof AudioBufferSink>[0]);
        const rangeEnd = endSec !== undefined ? endSec : startSec + safeTarget;
        for await (const wrapped of sink.buffers(startSec, rangeEnd)) {
            if (!wrapped?.buffer) continue;
            const offsetSec = wrapped.timestamp - startSec;
            if (offsetSec >= safeTarget) break;
            if (offsetSec + wrapped.buffer.duration <= 0) continue;
            const node = offline.createBufferSource();
            node.buffer = wrapped.buffer;
            if (offsetSec >= 0) {
                node.connect(offline.destination);
                node.start(offsetSec);
            } else {
                const skipSec = -offsetSec;
                node.connect(offline.destination);
                node.start(0, skipSec);
            }
        }
    }
    return offline.startRendering();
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
        maxEdge?: number;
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

        const rawW = videoTrack.displayWidth || 1280;
        const rawH = videoTrack.displayHeight || 720;
        const maxEdge = options.maxEdge ?? 0;
        const scaleDown = maxEdge > 0 && Math.max(rawW, rawH) > maxEdge ? maxEdge / Math.max(rawW, rawH) : 1;
        const outWidth = evenDimension(rawW * scaleDown, 1280);
        const outHeight = evenDimension(rawH * scaleDown, 720);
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
        const ctx = canvas.getContext("2d", { colorSpace: "srgb" });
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
                if (sample) {
                    try {
                        ctx.fillStyle = "#000000";
                        ctx.fillRect(0, 0, outWidth, outHeight);
                        const scale = Math.min(outWidth / sample.displayWidth, outHeight / sample.displayHeight);
                        const drawW = sample.displayWidth * scale;
                        const drawH = sample.displayHeight * scale;
                        sample.draw(ctx, (outWidth - drawW) / 2, (outHeight - drawH) / 2, drawW, drawH);
                    } finally {
                        sample.close();
                    }
                }
                await videoSource.add(frameIdx / fps, 1 / fps);
                frameIdx += 1;
                if (frameIdx % 12 === 0 || frameIdx === frameCount) {
                    options.onProgress?.({
                        percent: Math.round((frameIdx / frameCount) * 85),
                        message: `正在裁剪视频（${Math.round((frameIdx / frameCount) * 100)}%）…`,
                    });
                    await yieldToMain();
                }
            }

            if (audioSource && audioTrack) {
                assertNotAborted();
                options.onProgress?.({ percent: 90, message: "正在处理裁剪音轨…" });
                const rendered = await decodeAudioTrackWithMediabunny(
                    audioTrack,
                    clipDurationSec,
                    startSec,
                    startSec + clipDurationSec,
                );
                await pushAudioBufferInChunks(audioSource, rendered);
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
        } finally {
            canvas.width = 0;
            canvas.height = 0;
        }
    } finally {
        input.dispose();
    }
}

function computeMedian(values: number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function computeFrameFeatures(data: Uint8ClampedArray): { hist: Float32Array; luma: Uint8Array; meanLuma: number } {
    const pixelCount = data.length / 4;
    // 8-bin 归一化 RGB 颜色直方图（24 维），对相机微晃/人物小动作鲁棒，对切镜敏感。
    const hist = new Float32Array(24);
    const luma = new Uint8Array(pixelCount);
    let lumaSum = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        hist[r >> 5] += 1;
        hist[8 + (g >> 5)] += 1;
        hist[16 + (b >> 5)] += 1;
        const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        luma[p] = y;
        lumaSum += y;
    }
    const norm = Math.max(1, pixelCount);
    for (let k = 0; k < 24; k += 1) {
        hist[k] /= norm;
    }
    return { hist, luma, meanLuma: lumaSum / norm };
}

function detectCutsFromFeatureSeries(
    samples: Array<{ tMs: number; hist: Float32Array; luma: Uint8Array; meanLuma: number }>,
    minGapMs: number,
): number[] {
    if (samples.length < 3) return [];
    const scores: Array<{ tMs: number; score: number }> = [];
    for (let i = 1; i < samples.length; i += 1) {
        const prev = samples[i - 1];
        const cur = samples[i];
        // RGB 直方图交集距离（0~1）
        let intersection = 0;
        for (let k = 0; k < 24; k += 1) {
            intersection += Math.min(prev.hist[k], cur.hist[k]);
        }
        const histDist = Math.max(0, 1 - intersection / 3);
        // 归一化亮度平均绝对差（0~1）
        let lumaDiff = 0;
        for (let p = 0; p < cur.luma.length; p += 1) {
            lumaDiff += Math.abs(cur.luma[p] - prev.luma[p]);
        }
        const lumaMae = lumaDiff / (Math.max(1, cur.luma.length) * 255);
        scores.push({ tMs: cur.tMs, score: 0.65 * histDist + 0.35 * lumaMae });
    }

    const scoreValues = scores.map((s) => s.score);
    const med = computeMedian(scoreValues);
    const absDevs = scoreValues.map((v) => Math.abs(v - med));
    const mad = Math.max(0.02, computeMedian(absDevs));
    const adaptiveThreshold = Math.max(0.24, Math.min(0.65, med + 4.0 * mad));

    const candidates: Array<{ tMs: number; strength: number }> = [];
    for (let i = 0; i < scores.length; i += 1) {
        const s = scores[i];
        if (s.score >= adaptiveThreshold) {
            candidates.push({ tMs: s.tMs, strength: s.score });
        }
    }

    // 黑场/淡入淡出检测：连续 2 帧平均亮度 < 12 时在黑场中点落一个切点。
    let darkStartIdx = -1;
    for (let i = 0; i < samples.length; i += 1) {
        if (samples[i].meanLuma < 12) {
            if (darkStartIdx < 0) darkStartIdx = i;
        } else if (darkStartIdx >= 0) {
            if (i - darkStartIdx >= 2) {
                const midMs = Math.round((samples[darkStartIdx].tMs + samples[i - 1].tMs) / 2);
                candidates.push({ tMs: midMs, strength: 1 });
            }
            darkStartIdx = -1;
        }
    }

    candidates.sort((a, b) => a.tMs - b.tMs);
    const cuts: number[] = [];
    let lastCutMs = 0;
    for (const c of candidates) {
        if (c.tMs < minGapMs) continue;
        if (c.tMs - lastCutMs >= minGapMs) {
            cuts.push(c.tMs);
            lastCutMs = c.tMs;
        }
    }
    return cuts;
}

/**
 * 浏览器端双特征自适应转场检测：
 * - 支持 WebCodecs VideoDecoder 时优先使用 mediabunny CanvasSink 单遍顺序解码（快 10~30 倍，自动应用旋转/翻转）；
 * - 仅在无 VideoDecoder 环境下回退 `<video>` 500ms 步长抽帧；解码失败显式抛错，禁止静默吞错。
 */
export async function detectSceneCutsInBrowser(
    blob: Blob,
    durationMs: number,
    options: { sampleStepMs?: number; minGapMs?: number } = {},
): Promise<number[]> {
    const minGapMs = options.minGapMs ?? 1500;
    if (durationMs < minGapMs * 2) return [];
    const sampleStepMs = options.sampleStepMs ?? (durationMs > 30_000 ? 350 : 250);

    if (typeof globalThis.VideoDecoder !== "undefined") {
        const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        try {
            const videoTrack = await input.getPrimaryVideoTrack();
            if (!videoTrack) {
                throw new Error("原视频缺少有效画面轨，无法检测转场切点");
            }
            const sink = new CanvasSink(videoTrack, {
                width: 96,
                height: 54,
                fit: "fill",
                poolSize: 2,
            });
            const maxTsSec = Math.max(0, durationMs / 1000 - 0.05);
            const tMsList: number[] = [];
            for (let t = 0; t < durationMs; t += sampleStepMs) {
                tMsList.push(t);
            }
            const timestamps = tMsList.map((t) => Math.min(maxTsSec, t / 1000));
            const features: Array<{ tMs: number; hist: Float32Array; luma: Uint8Array; meanLuma: number }> = [];
            let idx = 0;
            const scratch = document.createElement("canvas");
            scratch.width = 96;
            scratch.height = 54;
            const scratchCtx = scratch.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
            if (!scratchCtx) {
                throw new Error("无法初始化转场检测画布");
            }
            try {
                for await (const wrapped of sink.canvasesAtTimestamps(timestamps)) {
                    const tMs = tMsList[idx] ?? Math.round((wrapped?.timestamp ?? 0) * 1000);
                    idx += 1;
                    if (!wrapped?.canvas) continue;
                    scratchCtx.drawImage(wrapped.canvas, 0, 0, 96, 54);
                    const data = scratchCtx.getImageData(0, 0, 96, 54).data;
                    features.push({ tMs, ...computeFrameFeatures(data) });
                    if (idx % 20 === 0) {
                        await yieldToMain();
                    }
                }
            } finally {
                scratch.width = 0;
                scratch.height = 0;
            }
            return detectCutsFromFeatureSeries(features, minGapMs);
        } finally {
            input.dispose();
        }
    }

    // 降级路径：仅在不支持 WebCodecs VideoDecoder 的旧浏览器使用，放宽步长到 500ms。
    const fallbackStep = Math.max(500, sampleStepMs);
    const objectUrl = URL.createObjectURL(blob);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 54;
    const ctx = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
    if (!ctx) {
        URL.revokeObjectURL(objectUrl);
        throw new Error("无法初始化降级转场检测画布");
    }
    const features: Array<{ tMs: number; hist: Float32Array; luma: Uint8Array; meanLuma: number }> = [];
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
        for (let t = 0; t < durationMs; t += fallbackStep) {
            video.currentTime = Math.min(Math.max(0, durationMs / 1000 - 0.05), t / 1000);
            await new Promise<void>((resolve) => {
                const done = () => {
                    video.removeEventListener("seeked", done);
                    resolve();
                };
                video.addEventListener("seeked", done);
                setTimeout(done, 1_500);
            });
            ctx.drawImage(video, 0, 0, 96, 54);
            features.push({ tMs: t, ...computeFrameFeatures(ctx.getImageData(0, 0, 96, 54).data) });
        }
        return detectCutsFromFeatureSeries(features, minGapMs);
    } finally {
        canvas.width = 0;
        canvas.height = 0;
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(objectUrl);
    }
}

export type ShotFrameAndSheetResult = {
    shotIndex: number;
    frame: { blob: Blob; width: number; height: number };
    contactSheet: { blob: Blob; width: number; height: number };
};

function renderContactSheetCanvas(
    shotIndex: number,
    startMs: number,
    endMs: number,
    cells: Array<{ canvas: HTMLCanvasElement; tMs: number }>,
): Promise<{ blob: Blob; width: number; height: number }> {
    const useTwoByOne = cells.length <= 2;
    const cols = 2;
    const rows = useTwoByOne ? 1 : 2;
    const sheetW = 1024;
    const headerH = 40;
    const cellW = Math.floor(sheetW / cols);
    const refCanvas = cells[0]?.canvas;
    const aspect = refCanvas && refCanvas.width > 0 && refCanvas.height > 0 ? refCanvas.height / refCanvas.width : 16 / 9;
    const clampedAspect = Math.max(0.5, Math.min(1.85, aspect));
    const cellH = Math.round(cellW * clampedAspect);
    const sheetH = headerH + cellH * rows;

    const sheet = document.createElement("canvas");
    sheet.width = sheetW;
    sheet.height = sheetH;
    const ctx = sheet.getContext("2d", { colorSpace: "srgb" });
    if (!ctx) {
        return Promise.reject(new Error("无法创建关键帧网格画布"));
    }
    ctx.fillStyle = "#111111";
    ctx.fillRect(0, 0, sheetW, sheetH);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 20px sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(
        `SHOT s${shotIndex} | ${(startMs / 1000).toFixed(1)}s - ${(endMs / 1000).toFixed(1)}s`,
        16,
        headerH / 2,
    );

    cells.forEach((cell, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = col * cellW;
        const y = headerH + row * cellH;
        const scale = Math.min(cellW / Math.max(1, cell.canvas.width), cellH / Math.max(1, cell.canvas.height));
        const dw = cell.canvas.width * scale;
        const dh = cell.canvas.height * scale;
        ctx.drawImage(cell.canvas, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, cellW - 2, cellH - 2);
        const label = `s${shotIndex}-${idx + 1} ${(cell.tMs / 1000).toFixed(1)}s`;
        ctx.font = "bold 16px sans-serif";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(0,0,0,0.68)";
        ctx.fillRect(x + 8, y + 8, tw + 14, 26);
        ctx.fillStyle = "#ffffff";
        ctx.textBaseline = "middle";
        ctx.fillText(label, x + 15, y + 21);
    });

    return new Promise((resolve, reject) => {
        sheet.toBlob(
            (blob) => {
                sheet.width = 0;
                sheet.height = 0;
                if (!blob || blob.size === 0) {
                    reject(new Error(`镜头 ${shotIndex} 关键帧网格图导出失败`));
                    return;
                }
                resolve({ blob, width: sheetW, height: sheetH });
            },
            "image/jpeg",
            0.82,
        );
    });
}

/**
 * 单遍遍历抽取全部分镜的干净首帧（最大边 1280）与 2×2（短镜 1×2）带时间戳关键帧网格图（最大边 1024），
 * 消除逐帧重建 <video> 与随机 seek 开销。
 */
export async function extractShotsFramesAndSheetsInBrowser(
    blob: Blob,
    segments: Array<{ shotIndex: number; startMs: number; endMs: number }>,
    onProgress?: (message: string) => void,
): Promise<ShotFrameAndSheetResult[]> {
    if (segments.length === 0) return [];
    const requests: Array<{ shotIndex: number; role: "frame" | "cell"; tMs: number }> = [];
    for (const seg of segments) {
        const span = Math.max(100, seg.endMs - seg.startMs);
        const frameMs = Math.min(Math.max(seg.startMs, seg.endMs - 80), seg.startMs + 200);
        requests.push({ shotIndex: seg.shotIndex, role: "frame", tMs: frameMs });
        const percents = span < 2000 ? [0.1, 0.9] : [0.05, 0.35, 0.65, 0.9];
        for (const p of percents) {
            requests.push({ shotIndex: seg.shotIndex, role: "cell", tMs: Math.round(seg.startMs + span * p) });
        }
    }
    requests.sort((a, b) => a.tMs - b.tMs);

    const frameMap = new Map<number, { blob: Blob; width: number; height: number }>();
    const cellsMap = new Map<number, Array<{ canvas: HTMLCanvasElement; tMs: number }>>();

    const snapshotCanvas = (draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srcW: number, srcH: number, maxEdge: number) => {
        const largest = Math.max(srcW, srcH, 1);
        const scale = largest > maxEdge ? maxEdge / largest : 1;
        const w = Math.max(2, Math.round(srcW * scale));
        const h = Math.max(2, Math.round(srcH * scale));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d", { colorSpace: "srgb" });
        if (ctx) draw(ctx, w, h);
        return c;
    };

    const canvasToJpeg = (c: HTMLCanvasElement, quality: number) =>
        new Promise<{ blob: Blob; width: number; height: number }>((resolve, reject) => {
            const w = c.width;
            const h = c.height;
            c.toBlob(
                (result) => {
                    c.width = 0;
                    c.height = 0;
                    if (!result || result.size === 0) {
                        reject(new Error("抽帧 JPEG 导出失败"));
                        return;
                    }
                    resolve({ blob: result, width: w, height: h });
                },
                "image/jpeg",
                quality,
            );
        });

    if (typeof globalThis.VideoDecoder !== "undefined") {
        const { ALL_FORMATS, BlobSource, Input, VideoSampleSink } = await import("mediabunny");
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        try {
            const videoTrack = await input.getPrimaryVideoTrack();
            if (!videoTrack) throw new Error("原视频缺少有效画面轨");
            const totalDurationSec = await videoTrack.computeDuration();
            const maxTsSec = Math.max(0, (totalDurationSec || segments[segments.length - 1].endMs / 1000) - 0.01);
            const sink = new VideoSampleSink(videoTrack);
            const timestamps = requests.map((r) => Math.min(maxTsSec, Math.max(0, r.tMs / 1000)));
            let idx = 0;
            onProgress?.(`正在单遍抽取 ${segments.length} 个镜头首帧与关键帧网格图…`);
            for await (const sample of sink.samplesAtTimestamps(timestamps)) {
                const req = requests[idx++];
                if (!req || !sample) continue;
                try {
                    if (req.role === "frame") {
                        const c = snapshotCanvas(
                            (ctx, w, h) => sample.draw(ctx, 0, 0, w, h),
                            sample.displayWidth,
                            sample.displayHeight,
                            1280,
                        );
                        frameMap.set(req.shotIndex, await canvasToJpeg(c, 0.9));
                    } else {
                        const c = snapshotCanvas(
                            (ctx, w, h) => sample.draw(ctx, 0, 0, w, h),
                            sample.displayWidth,
                            sample.displayHeight,
                            512,
                        );
                        const list = cellsMap.get(req.shotIndex) ?? [];
                        list.push({ canvas: c, tMs: req.tMs });
                        cellsMap.set(req.shotIndex, list);
                    }
                } finally {
                    sample.close();
                }
                if (idx % 8 === 0) {
                    await yieldToMain();
                }
            }
        } finally {
            input.dispose();
        }
    } else {
        // 降级路径：仅在不支持 VideoDecoder 的旧浏览器使用。
        for (const req of requests) {
            const extracted = await extractVideoFrameAtMsJpeg(blob, req.tMs, req.role === "frame" ? 1280 : 512, 0.88);
            if (!extracted) continue;
            if (req.role === "frame") {
                frameMap.set(req.shotIndex, extracted);
            } else {
                const bitmap = await createImageBitmap(extracted.blob);
                try {
                    const c = snapshotCanvas((ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h), bitmap.width, bitmap.height, 512);
                    const list = cellsMap.get(req.shotIndex) ?? [];
                    list.push({ canvas: c, tMs: req.tMs });
                    cellsMap.set(req.shotIndex, list);
                } finally {
                    bitmap.close();
                }
            }
        }
    }

    const results: ShotFrameAndSheetResult[] = [];
    for (const seg of segments) {
        const frame = frameMap.get(seg.shotIndex);
        if (!frame) {
            throw new Error(`镜头 ${seg.shotIndex} 首帧抽取失败`);
        }
        const cells = cellsMap.get(seg.shotIndex) ?? [];
        const contactSheet =
            cells.length > 0
                ? await renderContactSheetCanvas(seg.shotIndex, seg.startMs, seg.endMs, cells)
                : frame;
        for (const cell of cells) {
            cell.canvas.width = 0;
            cell.canvas.height = 0;
        }
        results.push({ shotIndex: seg.shotIndex, frame, contactSheet });
    }
    return results;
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
