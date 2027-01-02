"use client";
import { translateMessage as translate } from "@/features/locale/translate";


import { uploadMediaFile } from "./file-storage";
import { extractWaveformPeaks } from "../utils/audio-waveform";

/** 参考音频与视频全能参考音频的默认上限（15MB）。 */
export const MAX_REFERENCE_AUDIO_BYTES = 15 * 1024 * 1024;
/** 音轨分离等音频上传最大上限（90MB）。 */
export const MAX_AUDIO_UPLOAD_BYTES = 90 * 1024 * 1024;
/** 超过 20MB 的音频跳过浏览器端 decodeAudioData 波形解码，避免主线程 OOM。 */
export const MAX_WAVEFORM_DECODE_BYTES = 20 * 1024 * 1024;

/** 判断文件是否属于支持的音频格式；实际内容仍须通过解码或元数据探测验证。 */
export function isAudioFile(file: File): boolean {
    return (
        /\.(mp3|wav|ogg|opus)$/i.test(file.name)
        || ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave", "audio/ogg", "audio/opus"].includes(file.type)
    );
}

function inferAudioMimeType(file: File): string {
    if (/\.wav$/i.test(file.name) || file.type.includes("wav")) return "audio/wav";
    if (/\.(ogg|opus)$/i.test(file.name) || file.type.includes("ogg") || file.type.includes("opus")) return "audio/ogg";
    return "audio/mpeg";
}

/** 使用隐藏 <audio> 标签探测大文件音频时长（不解码整段 PCM）。 */
function probeAudioDurationWithElement(blob: Blob): Promise<number> {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(blob);
        const audio = document.createElement("audio");
        audio.preload = "metadata";
        const cleanup = () => {
            audio.onloadedmetadata = null;
            audio.onerror = null;
            audio.removeAttribute("src");
            audio.load();
            URL.revokeObjectURL(objectUrl);
        };
        audio.onloadedmetadata = () => {
            const seconds = audio.duration;
            cleanup();
            if (!Number.isFinite(seconds) || seconds <= 0) {
                reject(new Error(translate("storage.invalidAudioDuration")));
                return;
            }
            resolve(Math.round(seconds * 1000));
        };
        audio.onerror = () => {
            cleanup();
            reject(new Error(translate("storage.failedToParseAudioChooseAValidMP3Or")));
        };
        audio.src = objectUrl;
    });
}

/** 解码上传文件，保存真实时长与固定长度波形（>20MB 改为元数据探测时长），不保留解码缓冲区。 */
export async function uploadAudioFile(file: File, options?: { maxBytes?: number }) {
    const maxBytes = options?.maxBytes ?? MAX_AUDIO_UPLOAD_BYTES;
    if (!isAudioFile(file)) throw new Error(translate("storage.onlyMP3AndWAVAudioSupported"));
    if (!file.size || file.size > maxBytes) {
        if (maxBytes === MAX_REFERENCE_AUDIO_BYTES) {
            throw new Error(translate("storage.audioIsRequiredAndMustNotExceed15MB"));
        }
        throw new Error(`音频文件不能为空且不能超过 ${Math.round(maxBytes / (1024 * 1024))}MB`);
    }
    const { durationMs, waveformPeaks } = await readAudioMetadata(file, { maxBytes });
    const mimeType = inferAudioMimeType(file);
    const uploaded = await uploadMediaFile(file, "audio", { mimeType, durationMs });
    return { ...uploaded, durationMs: uploaded.durationMs || durationMs, waveformPeaks };
}

/** 使用浏览器解码器读取上传和归档恢复的音频元数据；超过 20MB 时改用 <audio> 元数据探测时长。 */
export async function readAudioMetadata(file: Blob, options?: { maxBytes?: number }) {
    const maxBytes = options?.maxBytes ?? MAX_AUDIO_UPLOAD_BYTES;
    if (!file.size || file.size > maxBytes) {
        if (maxBytes === MAX_REFERENCE_AUDIO_BYTES) {
            throw new Error(translate("storage.audioIsRequiredAndMustNotExceed15MB"));
        }
        throw new Error(`音频文件不能为空且不能超过 ${Math.round(maxBytes / (1024 * 1024))}MB`);
    }
    if (file.size > MAX_WAVEFORM_DECODE_BYTES) {
        const durationMs = await probeAudioDurationWithElement(file);
        return { durationMs, waveformPeaks: [] as number[] };
    }
    let context: AudioContext | null = null;
    let durationMs: number;
    let waveformPeaks: number[];
    try {
        context = new AudioContext();
        const buffer = await context.decodeAudioData(await file.arrayBuffer());
        if (!Number.isFinite(buffer.duration) || buffer.duration <= 0) throw new Error(translate("storage.invalidAudioDuration"));
        durationMs = Math.round(buffer.duration * 1000);
        waveformPeaks = extractWaveformPeaks(Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)));
    } catch {
        throw new Error(translate("storage.failedToParseAudioChooseAValidMP3Or"));
    } finally {
        if (context) await context.close().catch(() => undefined);
    }
    return { durationMs, waveformPeaks };
}
