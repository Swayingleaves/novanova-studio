"use client";

import { nanoid } from "nanoid";

import { captureVideoFirstFrameJpeg } from "@/features/media/browser-media";
import { batchGetServerMediaAccess, downloadServerMedia, getServerMediaInfo, registerRemoteMedia, uploadServerMedia } from "@/services/api/server-media";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { mergeMediaStorageInfo } from "./media-storage-info";

export type UploadedFile = { url: string; sourceUrl?: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number; objectStorage?: ObjectStorageFile };

const resolvedUrls = new Map<string, { url: string; expiresAt?: number; cachedAt: number }>();
const inflightResolutions = new Map<string, Promise<string>>();
const pendingBatchKeys = new Set<string>();
const pendingBatchWaiters = new Map<string, Array<(url: string) => void>>();
let batchScheduled = false;

/** 服务端 /media/batchAccess 单次最多支持 200 个存储键。 */
const BATCH_ACCESS_CHUNK_SIZE = 200;

/** 预签名地址提前一分钟视为过期，避免页面拿到即将失效的地址。 */
const URL_REUSE_MARGIN_MS = 60_000;

/** 读取未过期的媒体签名地址缓存。 */
export function readCachedMediaUrl(storageKey?: string) {
    if (!storageKey) return "";
    const cached = resolvedUrls.get(storageKey);
    if (!cached) return "";
    if (cached.expiresAt && cached.expiresAt - URL_REUSE_MARGIN_MS <= Date.now()) {
        resolvedUrls.delete(storageKey);
        return "";
    }
    return cached.url;
}

/** 判断媒体地址是否在近期刚签发过，用于区分瞬时网络抖动与签名过期。 */
export function isMediaUrlRecentlyCached(storageKey?: string, maxAgeMs = 30_000) {
    if (!storageKey || !readCachedMediaUrl(storageKey)) return false;
    const cached = resolvedUrls.get(storageKey);
    return Boolean(cached && Date.now() - cached.cachedAt <= maxAgeMs);
}

/** 写入媒体签名地址缓存，供图片与视频/音频解析共享。 */
export function writeCachedMediaUrl(storageKey: string, url: string, expiresAt?: string) {
    if (!storageKey || !url) return;
    resolvedUrls.set(storageKey, { url, expiresAt: expiresAt ? Date.parse(expiresAt) : undefined, cachedAt: Date.now() });
}

function flushMediaAccessBatch() {
    batchScheduled = false;
    const keys = [...pendingBatchKeys];
    pendingBatchKeys.clear();
    if (!keys.length) return;
    const chunks: string[][] = [];
    for (let index = 0; index < keys.length; index += BATCH_ACCESS_CHUNK_SIZE) {
        chunks.push(keys.slice(index, index + BATCH_ACCESS_CHUNK_SIZE));
    }
    void Promise.all(
        chunks.map(async (chunk) => {
            const urlByKey = new Map<string, string>();
            try {
                const response = await batchGetServerMediaAccess(chunk);
                for (const item of response.items || []) {
                    if (item.url) {
                        writeCachedMediaUrl(item.storageKey, item.url, item.expiresAt);
                        urlByKey.set(item.storageKey, item.url);
                    }
                }
            } catch {
                // 批量换链失败时回退空串，由各调用方保留 fallback 地址。
            }
            for (const key of chunk) {
                const resolved = urlByKey.get(key) || "";
                const waiters = pendingBatchWaiters.get(key) || [];
                pendingBatchWaiters.delete(key);
                inflightResolutions.delete(key);
                waiters.forEach((resolve) => resolve(resolved));
            }
        }),
    );
}

function enqueueMediaUrlResolution(storageKey: string): Promise<string> {
    const existing = inflightResolutions.get(storageKey);
    if (existing) return existing;
    const promise = new Promise<string>((resolve) => {
        const waiters = pendingBatchWaiters.get(storageKey) || [];
        waiters.push(resolve);
        pendingBatchWaiters.set(storageKey, waiters);
        pendingBatchKeys.add(storageKey);
        if (!batchScheduled) {
            batchScheduled = true;
            setTimeout(flushMediaAccessBatch, 0);
        }
    });
    inflightResolutions.set(storageKey, promise);
    return promise;
}

export async function uploadMediaFile(input: string | Blob, prefix = "file", options: { mimeType?: string; durationMs?: number } = {}): Promise<UploadedFile> {
    if (typeof input === "string" && /^https?:\/\//i.test(input)) {
        const media = await registerRemoteMedia({ kind: prefix, sourceUrl: input, storageKey: `${prefix}:${nanoid()}`, mimeType: options.mimeType });
        return { url: media.url || input, sourceUrl: media.sourceUrl || input, storageKey: media.storageKey, bytes: media.bytes || 0, mimeType: media.mimeType || options.mimeType || "application/octet-stream", width: media.width, height: media.height, durationMs: media.durationMs, objectStorage: media.objectStorage };
    }
    const blob = typeof input === "string" ? await (await fetch(input)).blob() : input;
    const isVideo = blob.type.startsWith("video/") || prefix === "video";
    const localUrl = URL.createObjectURL(blob);
    const meta: Partial<{ width: number; height: number; durationMs: number }> = isVideo ? await readVideoMeta(localUrl) : {};
    URL.revokeObjectURL(localUrl);
    let coverStorageKey: string | undefined;
    if (isVideo) {
        const cover = await captureVideoFirstFrameJpeg(blob);
        if (cover) {
            const uploadedCover = await uploadServerMedia(
                cover.blob,
                { kind: "image", mimeType: "image/jpeg", width: cover.width, height: cover.height },
                `video-cover-${nanoid(8)}.jpg`,
            ).catch(() => null);
            coverStorageKey = uploadedCover?.storageKey;
        }
    }
    const storageKey = `${prefix}:${nanoid()}`;
    const media = await uploadServerMedia(
        blob,
        {
            kind: prefix,
            storageKey,
            mimeType: options.mimeType || blob.type || "application/octet-stream",
            ...meta,
            ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }),
            ...(coverStorageKey ? { metadata: { coverStorageKey } } : {}),
        },
        input instanceof File ? input.name : `${prefix}.bin`,
    );
    writeCachedMediaUrl(media.storageKey, media.url, media.expiresAt);
    return { url: media.url, sourceUrl: media.sourceUrl, storageKey: media.storageKey, bytes: media.bytes || blob.size, mimeType: media.mimeType || options.mimeType || blob.type || "application/octet-stream", width: media.width || meta.width, height: media.height || meta.height, durationMs: media.durationMs || options.durationMs || meta.durationMs, objectStorage: media.objectStorage };
}

export async function resolveMediaUrl(storageKey?: string, fallback = "", forceRefresh = false) {
    if (!storageKey) return fallback;
    if (!forceRefresh) {
        const cached = readCachedMediaUrl(storageKey);
        if (cached) return cached;
        const resolved = await enqueueMediaUrlResolution(storageKey);
        return resolved || fallback;
    }
    try {
        const media = await getServerMediaInfo(storageKey);
        if (!media.url) return fallback;
        writeCachedMediaUrl(storageKey, media.url, media.expiresAt);
        return media.url;
    } catch {
        return fallback;
    }
}

export async function resolveMediaStorageInfo(storageKey?: string, fallbackUrl = "", fallbackObjectStorage?: ObjectStorageFile) {
    if (!storageKey) return mergeMediaStorageInfo(fallbackUrl, fallbackObjectStorage);
    try {
        const media = await getServerMediaInfo(storageKey);
        if (media.url) writeCachedMediaUrl(storageKey, media.url, media.expiresAt);
        return mergeMediaStorageInfo(fallbackUrl, fallbackObjectStorage, media);
    } catch {
        return mergeMediaStorageInfo(fallbackUrl, fallbackObjectStorage);
    }
}

export async function getMediaBlob(storageKey: string, signal?: AbortSignal) {
    if (!storageKey) return null;
    return downloadServerMedia(storageKey, signal);
}

export async function setMediaBlob(storageKey: string, blob: Blob) {
    const audioMeta = blob.type.startsWith("audio/") ? await (await import("./audio-storage")).readAudioMetadata(blob) : null;
    const localUrl = URL.createObjectURL(blob);
    const meta = audioMeta ? { durationMs: audioMeta.durationMs } : blob.type.startsWith("video/") ? await readVideoMeta(localUrl) : {};
    URL.revokeObjectURL(localUrl);
    const media = await uploadServerMedia(blob, { kind: storageKey.split(":", 1)[0] || "file", storageKey, mimeType: blob.type || "application/octet-stream", ...meta }, "media.bin");
    writeCachedMediaUrl(storageKey, media.url, media.expiresAt);
    return media.url;
}

export async function cleanupUnusedMedia(_usedData: unknown) {
    // 后端媒体清理需要引用关系分析，当前只在明确删除业务记录时删除对应元数据。
}

export function collectMediaStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.includes(":")) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectMediaStorageKeys(child, keys)) : collectMediaStorageKeys(item, keys)));
    return keys;
}

function readVideoMeta(url: string) {
    return new Promise<{ width: number; height: number; durationMs?: number }>((resolve) => {
        const video = document.createElement("video");
        const done = () => resolve({ width: video.videoWidth || 1280, height: video.videoHeight || 720, durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined });
        video.onloadedmetadata = done;
        video.onerror = done;
        video.src = url;
    });
}
