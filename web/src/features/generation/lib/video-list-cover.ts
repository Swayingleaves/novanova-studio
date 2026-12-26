import localforage from "localforage";

import { captureVideoFirstFrameJpeg } from "@/features/media/browser-media";
import { fitThumbnailSize } from "@/features/generation/lib/image-list-thumbnail";
import { batchGetServerVideoCoverAccess, downloadServerMedia, saveServerVideoCover } from "@/services/api/server-media";
import { teamStorageKey } from "@/features/team/stores/use-team-store";

const coverStore = localforage.createInstance({
    name: "novanova-studio",
    storeName: "video_list_covers",
});

/** 封面展示来源。blob 是本地缓存；url 是对象存储临时地址，脚本读不到字节时仍可直接给图片标签使用。 */
export type VideoCoverSource = { blob?: Blob; url?: string };

type PendingCover = { storageKey: string; resolve: (source: VideoCoverSource | null) => void };
type PendingCanvasCover = { storageKey: string; resolve: (url: string) => void };
type CachedCoverUrl = { url: string; expiresAt?: number; cachedAt: number };

/** 服务端 /media/batchVideoCoverAccess 单次最多支持 200 个存储键。 */
const BATCH_COVER_CHUNK_SIZE = 200;
/** 预签名封面地址提前一分钟视为过期。 */
const COVER_URL_REUSE_MARGIN_MS = 60_000;
/** 无封面负缓存有效期，避免无封面视频在重挂/重试时反复请求服务端。 */
const MISSING_COVER_TTL_MS = 120_000;

const pending: PendingCover[] = [];
const pendingCanvas: PendingCanvasCover[] = [];
const inflight = new Map<string, Promise<VideoCoverSource | null>>();
const canvasInflight = new Map<string, Promise<string>>();
const canvasCoverUrls = new Map<string, CachedCoverUrl>();
const missingCoverUntil = new Map<string, number>();
const coverCreationInflight = new Map<string, Promise<VideoCoverSource | null>>();
let scheduled = false;
let canvasScheduled = false;
let readyListenerAttached = false;
export const VIDEO_LIST_COVER_READY_EVENT = "novanova-video-list-cover-ready";

function isCoverMarkedMissing(cacheKey: string): boolean {
    const until = missingCoverUntil.get(cacheKey);
    if (!until) return false;
    if (until <= Date.now()) {
        missingCoverUntil.delete(cacheKey);
        return false;
    }
    return true;
}

function readCachedCanvasCoverUrl(cacheKey: string): string {
    const cached = canvasCoverUrls.get(cacheKey);
    if (!cached) return "";
    if (cached.expiresAt && cached.expiresAt - COVER_URL_REUSE_MARGIN_MS <= Date.now()) {
        canvasCoverUrls.delete(cacheKey);
        return "";
    }
    return cached.url;
}

function writeCachedCanvasCoverUrl(cacheKey: string, url: string, expiresAt?: string) {
    if (!url) return;
    missingCoverUntil.delete(cacheKey);
    canvasCoverUrls.set(cacheKey, {
        url,
        expiresAt: expiresAt ? Date.parse(expiresAt) : undefined,
        cachedAt: Date.now(),
    });
}

function clearCoverCaches(storageKey: string) {
    const cacheKey = teamStorageKey(storageKey.trim());
    missingCoverUntil.delete(cacheKey);
    canvasCoverUrls.delete(cacheKey);
}

function ensureCoverReadyListener() {
    if (readyListenerAttached || typeof window === "undefined") return;
    readyListenerAttached = true;
    window.addEventListener(VIDEO_LIST_COVER_READY_EVENT, (event) => {
        const key = (event as CustomEvent<{ storageKey?: string }>).detail?.storageKey;
        if (key) clearCoverCaches(key);
    });
}

async function fetchVideoCoverAccessMap(storageKeys: string[]): Promise<Map<string, { url: string; expiresAt?: string }>> {
    const resultMap = new Map<string, { url: string; expiresAt?: string }>();
    const chunks: string[][] = [];
    for (let index = 0; index < storageKeys.length; index += BATCH_COVER_CHUNK_SIZE) {
        chunks.push(storageKeys.slice(index, index + BATCH_COVER_CHUNK_SIZE));
    }
    await Promise.all(
        chunks.map(async (chunk) => {
            const result = await batchGetServerVideoCoverAccess(chunk);
            for (const item of result.items || []) {
                resultMap.set(item.storageKey, { url: item.url?.trim() || "", expiresAt: item.expiresAt });
            }
        }),
    );
    return resultMap;
}

/**
 * 读取视频封面。本地已有时不再访问对象存储；没有封面的历史视频返回空。
 */
export function loadVideoListCover(storageKey: string): Promise<VideoCoverSource | null> {
    ensureCoverReadyListener();
    const key = storageKey.trim();
    if (!key) return Promise.resolve(null);
    if (isCoverMarkedMissing(teamStorageKey(key))) return Promise.resolve(null);
    const current = inflight.get(key);
    if (current) return current;
    const task = new Promise<VideoCoverSource | null>((resolve) => {
        pending.push({ storageKey: key, resolve });
        if (!scheduled) {
            scheduled = true;
            setTimeout(() => {
                scheduled = false;
                const batch = pending.splice(0);
                void resolveCoverBatch(batch);
            }, 0);
        }
    });
    inflight.set(key, task);
    void task.finally(() => {
        if (inflight.get(key) === task) inflight.delete(key);
    });
    return task;
}

/**
 * 读取画布主区使用的清晰视频封面地址（直接返回服务端预签名封面 URL，不做 160px 缩放）。
 */
export function loadVideoCanvasCover(storageKey: string, options?: { forceRefresh?: boolean }): Promise<string> {
    ensureCoverReadyListener();
    const key = storageKey.trim();
    if (!key) return Promise.resolve("");
    const cacheKey = teamStorageKey(key);
    if (!options?.forceRefresh) {
        const cached = readCachedCanvasCoverUrl(cacheKey);
        if (cached) return Promise.resolve(cached);
        if (isCoverMarkedMissing(cacheKey)) return Promise.resolve("");
        const current = canvasInflight.get(key);
        if (current) return current;
    } else {
        clearCoverCaches(key);
    }
    const task = new Promise<string>((resolve) => {
        pendingCanvas.push({ storageKey: key, resolve });
        if (!canvasScheduled) {
            canvasScheduled = true;
            setTimeout(() => {
                canvasScheduled = false;
                const batch = pendingCanvas.splice(0);
                void resolveCanvasCoverBatch(batch);
            }, 0);
        }
    });
    if (!options?.forceRefresh) {
        canvasInflight.set(key, task);
        void task.finally(() => {
            if (canvasInflight.get(key) === task) canvasInflight.delete(key);
        });
    }
    return task;
}

/**
 * 读取服务端已经签好地址的视频封面。
 * <p>
 * 用于无法按存储键批量换取封面的列表（例如管理员查看全站任务记录）。
 * 缓存键优先用媒体存储键，没有存储键时用去掉签名参数的地址，命中缓存后不再请求对象存储。
 */
export function loadRemoteVideoCover(cacheKey: string, url: string): Promise<VideoCoverSource | null> {
    const key = cacheKey.trim();
    const target = url.trim();
    if (!key || !target) return Promise.resolve(null);
    const current = inflight.get(key);
    if (current) return current;
    const task = (async () => {
        const cached = await coverStore.getItem<Blob>(teamStorageKey(key)).catch(() => null);
        if (cached instanceof Blob && cached.size > 0) return { blob: cached, url: target };
        try {
            const response = await fetch(target);
            if (!response.ok) return { url: target };
            const shrunk = await shrinkCover(await response.blob());
            if (!shrunk?.size) return { url: target };
            await coverStore.setItem(teamStorageKey(key), shrunk).catch(() => undefined);
            return { blob: shrunk, url: target };
        } catch {
            return { url: target };
        }
    })();
    inflight.set(key, task);
    void task.finally(() => {
        if (inflight.get(key) === task) inflight.delete(key);
    });
    return task;
}

/**
 * 在浏览器中截取已生成视频的首帧并保存为可复用封面。
 *
 * @param storageKey 已保存视频的媒体存储键
 * @return Promise<VideoCoverSource | null> 已保存的封面来源，无法解码时为空
 */
export function createAndSaveVideoListCover(storageKey: string): Promise<VideoCoverSource | null> {
    const key = storageKey.trim();
    if (!key) return Promise.resolve(null);
    const current = coverCreationInflight.get(key);
    if (current) return current;
    const task = (async () => {
        const serverCovers = await batchGetServerVideoCoverAccess([key]);
        const existingCoverUrl = serverCovers.items.find((item) => item.storageKey === key)?.url.trim();
        if (existingCoverUrl) {
            const response = await fetch(existingCoverUrl);
            if (!response.ok) throw new Error("读取视频封面失败");
            const blob = await shrinkCover(await response.blob());
            if (!blob?.size) throw new Error("视频封面内容为空");
            await coverStore.setItem(teamStorageKey(key), blob).catch(() => undefined);
            return { blob, url: existingCoverUrl };
        }
        const video = await downloadServerMedia(key);
        if (!video?.size) return null;
        const cover = await captureVideoFirstFrameJpeg(video);
        if (!cover) return null;
        let savedBlob = cover.blob;
        let savedUrl: string | undefined;
        const saved = await saveServerVideoCover(key, cover.blob);
        if (!saved) {
            const latestCovers = await batchGetServerVideoCoverAccess([key]);
            const latestCoverUrl = latestCovers.items.find((item) => item.storageKey === key)?.url.trim();
            if (!latestCoverUrl) throw new Error("视频封面已由其他请求保存，但服务端没有返回封面地址");
            const response = await fetch(latestCoverUrl);
            if (!response.ok) throw new Error("读取已保存的视频封面失败");
            const blob = await shrinkCover(await response.blob());
            if (!blob?.size) throw new Error("已保存的视频封面内容为空");
            savedBlob = blob;
            savedUrl = latestCoverUrl;
        }
        await coverStore.setItem(teamStorageKey(key), savedBlob).catch(() => undefined);
        clearCoverCaches(key);
        const source = { blob: savedBlob, url: savedUrl };
        window.dispatchEvent(new CustomEvent(VIDEO_LIST_COVER_READY_EVENT, { detail: { storageKey: key } }));
        return source;
    })().catch((error) => {
        console.error("浏览器生成视频封面失败", error);
        return null;
    });
    coverCreationInflight.set(key, task);
    void task.finally(() => {
        if (coverCreationInflight.get(key) === task) coverCreationInflight.delete(key);
    });
    return task;
}

async function resolveCoverBatch(batch: PendingCover[]) {
    const grouped = new Map<string, PendingCover[]>();
    for (const item of batch) {
        const items = grouped.get(item.storageKey) || [];
        items.push(item);
        grouped.set(item.storageKey, items);
    }
    const deliver = (storageKey: string, source: VideoCoverSource | null) => {
        for (const item of grouped.get(storageKey) || []) item.resolve(source);
    };
    const missing: string[] = [];
    await Promise.all([...grouped.keys()].map(async (storageKey) => {
        const cacheKey = teamStorageKey(storageKey);
        if (isCoverMarkedMissing(cacheKey)) {
            deliver(storageKey, null);
            return;
        }
        const cached = await coverStore.getItem<Blob>(cacheKey).catch(() => null);
        if (cached instanceof Blob && cached.size > 0) {
            deliver(storageKey, { blob: cached });
            return;
        }
        missing.push(storageKey);
    }));
    if (!missing.length) return;
    let accessMap: Map<string, { url: string; expiresAt?: string }>;
    try {
        accessMap = await fetchVideoCoverAccessMap(missing);
    } catch (error) {
        console.error("获取视频封面地址失败", error);
        missing.forEach((storageKey) => deliver(storageKey, null));
        return;
    }
    await Promise.all(missing.map(async (storageKey) => {
        const access = accessMap.get(storageKey);
        const url = access?.url || "";
        const cacheKey = teamStorageKey(storageKey);
        if (!url) {
            missingCoverUntil.set(cacheKey, Date.now() + MISSING_COVER_TTL_MS);
            deliver(storageKey, null);
            return;
        }
        writeCachedCanvasCoverUrl(cacheKey, url, access?.expiresAt);
        try {
            const response = await fetch(url);
            if (!response.ok) {
                deliver(storageKey, { url });
                return;
            }
            const shrunk = await shrinkCover(await response.blob());
            if (!shrunk?.size) {
                deliver(storageKey, { url });
                return;
            }
            await coverStore.setItem(cacheKey, shrunk).catch(() => undefined);
            deliver(storageKey, { blob: shrunk, url });
        } catch {
            deliver(storageKey, { url });
        }
    }));
}

async function resolveCanvasCoverBatch(batch: PendingCanvasCover[]) {
    const grouped = new Map<string, PendingCanvasCover[]>();
    for (const item of batch) {
        const items = grouped.get(item.storageKey) || [];
        items.push(item);
        grouped.set(item.storageKey, items);
    }
    const deliver = (storageKey: string, url: string) => {
        for (const item of grouped.get(storageKey) || []) item.resolve(url);
    };
    const missing: string[] = [];
    for (const storageKey of grouped.keys()) {
        const cacheKey = teamStorageKey(storageKey);
        const cached = readCachedCanvasCoverUrl(cacheKey);
        if (cached) {
            deliver(storageKey, cached);
            continue;
        }
        if (isCoverMarkedMissing(cacheKey)) {
            deliver(storageKey, "");
            continue;
        }
        missing.push(storageKey);
    }
    if (!missing.length) return;
    let accessMap: Map<string, { url: string; expiresAt?: string }>;
    try {
        accessMap = await fetchVideoCoverAccessMap(missing);
    } catch (error) {
        console.error("获取画布视频封面地址失败", error);
        missing.forEach((storageKey) => deliver(storageKey, ""));
        return;
    }
    for (const storageKey of missing) {
        const access = accessMap.get(storageKey);
        const url = access?.url || "";
        const cacheKey = teamStorageKey(storageKey);
        if (!url) {
            missingCoverUntil.set(cacheKey, Date.now() + MISSING_COVER_TTL_MS);
            deliver(storageKey, "");
            continue;
        }
        writeCachedCanvasCoverUrl(cacheKey, url, access?.expiresAt);
        deliver(storageKey, url);
    }
}

async function shrinkCover(blob: Blob): Promise<Blob | null> {
    if (!blob.size) return null;
    const bitmap = await createImageBitmap(blob);
    const size = fitThumbnailSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
        bitmap.close();
        return null;
    }
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    return await new Promise((resolve) => canvas.toBlob((output) => resolve(output), "image/jpeg", 0.8));
}
