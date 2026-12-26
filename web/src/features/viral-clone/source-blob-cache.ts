"use client";

import { downloadServerMedia } from "@/services/api/server-media";

const MAX_ENTRIES = 3;
const MAX_TOTAL_BYTES = 150 * 1024 * 1024;

type CacheEntry = {
    blob: Blob;
    size: number;
    lastUsedAt: number;
};

/**
 * 爆款复刻原视频有界内存 LRU 缓存（严禁将大视频 Blob 写入 localforage / IndexedDB）。
 * 覆盖本地上传、裁剪、跨预设切换与参数复用全路径，避免重复 downloadServerMedia。
 */
const cache = new Map<string, CacheEntry>();

function totalCachedBytes(): number {
    let total = 0;
    for (const entry of cache.values()) {
        total += entry.size;
    }
    return total;
}

function evictOverflow(keepKey?: string): void {
    while (cache.size > MAX_ENTRIES || (cache.size > 1 && totalCachedBytes() > MAX_TOTAL_BYTES)) {
        let oldestKey: string | null = null;
        let oldestAt = Number.POSITIVE_INFINITY;
        for (const [key, entry] of cache.entries()) {
            if (key === keepKey) continue;
            if (entry.lastUsedAt < oldestAt) {
                oldestAt = entry.lastUsedAt;
                oldestKey = key;
            }
        }
        if (!oldestKey) break;
        cache.delete(oldestKey);
    }
}

/** 写入或刷新指定存储键的本地视频 Blob 缓存。 */
export function putSourceBlob(storageKey: string, blob: Blob): void {
    if (!storageKey || !blob || blob.size === 0) return;
    if (blob.size > MAX_TOTAL_BYTES) {
        // 单文件超过总量上限时仅保留当前这 1 条，避免撑爆内存。
        cache.clear();
        cache.set(storageKey, { blob, size: blob.size, lastUsedAt: Date.now() });
        return;
    }
    cache.set(storageKey, { blob, size: blob.size, lastUsedAt: Date.now() });
    evictOverflow(storageKey);
}

/** 命中内存缓存时返回原视频 Blob 并刷新 LRU 时间戳。 */
export function getSourceBlob(storageKey: string): Blob | null {
    if (!storageKey) return null;
    const entry = cache.get(storageKey);
    if (!entry) return null;
    entry.lastUsedAt = Date.now();
    return entry.blob;
}

/** 主动淘汰指定存储键（例如裁剪生成新片段后释放旧大原片）。 */
export function evictSourceBlob(storageKey: string): void {
    if (!storageKey) return;
    cache.delete(storageKey);
}

/** 优先读取内存缓存；未命中时从服务端下载并自动回填缓存。 */
export async function getOrDownloadSourceBlob(storageKey: string): Promise<Blob> {
    const cached = getSourceBlob(storageKey);
    if (cached) return cached;
    const downloaded = await downloadServerMedia(storageKey);
    if (!downloaded || downloaded.size === 0) {
        throw new Error("下载原视频失败，无法读取视频内容");
    }
    putSourceBlob(storageKey, downloaded);
    return downloaded;
}
