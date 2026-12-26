import localforage from "localforage";

import { teamStorageKey } from "@/features/team/stores/use-team-store";
import { batchGetServerCardCoverAccess, batchGetServerListThumbnailAccess } from "@/services/api/server-media";

/** 列表缩略图长边。和对象存储读取时的缩放保持一致，约等于 40px 展示的四倍。 */
export const IMAGE_LIST_THUMBNAIL_EDGE = 160;

/** 资产卡片封面长边。按两倍屏上的大卡片准备，避免把 160 像素小图拉大。 */
export const IMAGE_CARD_COVER_EDGE = 1440;

const thumbnailStore = localforage.createInstance({
    name: "novanova-studio",
    storeName: "image_list_thumbnails",
});

type ThumbnailAccess = (storageKeys: string[]) => Promise<{ items: { storageKey: string; url: string }[] }>;

type PendingThumbnail = { storageKey: string; cacheKey: string; resolve: (blob: Blob | null) => void };

type ThumbnailQueue = {
    pending: PendingThumbnail[];
    scheduled: boolean;
    edge: number;
    preserveFitted: boolean;
    access: ThumbnailAccess;
};

const listQueue: ThumbnailQueue = { pending: [], scheduled: false, edge: IMAGE_LIST_THUMBNAIL_EDGE, preserveFitted: false, access: batchGetServerListThumbnailAccess };
const cardQueue: ThumbnailQueue = { pending: [], scheduled: false, edge: IMAGE_CARD_COVER_EDGE, preserveFitted: true, access: batchGetServerCardCoverAccess };

function loadCachedImage(storageKey: string, cacheKey: string, queue: ThumbnailQueue): Promise<Blob | null> {
    const key = storageKey.trim();
    if (!key) return Promise.resolve(null);
    const current = inflight.get(cacheKey);
    if (current) return current;
    const task = new Promise<Blob | null>((resolve) => {
        queue.pending.push({ storageKey: key, cacheKey, resolve });
        if (!queue.scheduled) {
            queue.scheduled = true;
            setTimeout(() => {
                queue.scheduled = false;
                const batch = queue.pending.splice(0);
                void resolveThumbnailBatch(batch, queue);
            }, 0);
        }
    });
    inflight.set(cacheKey, task);
    void task.finally(() => {
        if (inflight.get(cacheKey) === task) inflight.delete(cacheKey);
    });
    return task;
}

async function resolveThumbnailBatch(batch: PendingThumbnail[], queue: ThumbnailQueue) {
    const grouped = new Map<string, PendingThumbnail[]>();
    for (const item of batch) {
        const items = grouped.get(item.storageKey) || [];
        items.push(item);
        grouped.set(item.storageKey, items);
    }
    const deliver = (storageKey: string, blob: Blob | null) => {
        for (const item of grouped.get(storageKey) || []) item.resolve(blob);
    };
    const missing: string[] = [];
    await Promise.all([...grouped.keys()].map(async (storageKey) => {
        const cacheKey = grouped.get(storageKey)?.[0]?.cacheKey || storageKey;
        const cached = await thumbnailStore.getItem<Blob>(teamStorageKey(cacheKey)).catch(() => null);
        if (cached instanceof Blob && cached.size > 0) {
            deliver(storageKey, cached);
            return;
        }
        missing.push(storageKey);
    }));
    if (!missing.length) return;
    let urls = new Map<string, string>();
    try {
        const result = await queue.access(missing);
        urls = new Map(result.items.map((item) => [item.storageKey, item.url]));
    } catch (error) {
        console.error("获取列表缩略图地址失败", error);
        missing.forEach((storageKey) => deliver(storageKey, null));
        return;
    }
    await Promise.all(missing.map(async (storageKey) => {
        const url = urls.get(storageKey)?.trim();
        const cacheKey = grouped.get(storageKey)?.[0]?.cacheKey || storageKey;
        if (!url) {
            deliver(storageKey, null);
            return;
        }
        const shrunk = await fetchAndShrinkThumbnail(url, storageKey, queue.edge, queue.preserveFitted);
        if (shrunk) await thumbnailStore.setItem(teamStorageKey(cacheKey), shrunk).catch(() => undefined);
        deliver(storageKey, shrunk);
    }));
}

async function fetchAndShrinkThumbnail(url: string, label: string, edge = IMAGE_LIST_THUMBNAIL_EDGE, preserveFitted = false): Promise<Blob | null> {
    try {
        const response = await fetch(url);
        if (!response.ok) return null;
        const shrunk = await shrinkThumbnail(await response.blob(), edge, preserveFitted);
        return shrunk?.size ? shrunk : null;
    } catch (error) {
        console.error("读取列表缩略图失败", label, error);
        return null;
    }
}

async function shrinkThumbnail(blob: Blob, edge = IMAGE_LIST_THUMBNAIL_EDGE, preserveFitted = false): Promise<Blob | null> {
    if (!blob.size) return null;
    const bitmap = await createImageBitmap(blob);
    const size = fitThumbnailSize(bitmap.width, bitmap.height, edge);
    if (preserveFitted && size.width === bitmap.width && size.height === bitmap.height) {
        bitmap.close();
        return blob;
    }
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
        bitmap.close();
        return null;
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    const quality = edge > IMAGE_LIST_THUMBNAIL_EDGE ? 0.92 : 0.8;
    return await new Promise((resolve) => canvas.toBlob((output) => resolve(output), "image/jpeg", quality));
}

/** 列表缩略图缓存键：优先用媒体存储键，没有时用去掉签名参数的地址。 */
export function listThumbnailCacheKey(storageKey?: string, url?: string) {
    const key = storageKey?.trim();
    if (key) return key;
    return url?.trim().split("?")[0] || "";
}

const inflight = new Map<string, Promise<Blob | null>>();

/** 把图片限制在列表缩略图长边以内，不放大小图。 */
export function fitThumbnailSize(width: number, height: number, edge = IMAGE_LIST_THUMBNAIL_EDGE) {
    const longest = Math.max(width, height);
    if (width < 1 || height < 1 || longest <= edge) {
        return { width: Math.max(1, Math.round(width) || 1), height: Math.max(1, Math.round(height) || 1) };
    }
    const scale = edge / longest;
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * 读取资产卡片封面。和列表缩略图分开缓存，避免把 160 像素小图放大到卡片上。
 */
export function loadImageCardCover(storageKey: string): Promise<Blob | null> {
    return loadCachedImage(storageKey, `card-cover:${storageKey.trim()}`, cardQueue);
}

/**
 * 读取任务列表缩略图。本地已有小图时不再访问对象存储；没有时同一帧内的多个存储键合并成一次地址请求。
 */
export function loadImageListThumbnail(storageKey: string): Promise<Blob | null> {
    return loadCachedImage(storageKey, storageKey.trim(), listQueue);
}

/**
 * 读取服务端已经签好地址的列表缩略图。
 * <p>
 * 用于无法按存储键批量换取地址的列表（例如管理员查看全站任务记录）。
 * 缓存键优先用媒体存储键，没有存储键时用去掉签名参数的地址，命中缓存后不再请求对象存储。
 */
export function loadRemoteListThumbnail(cacheKey: string, url: string, edge = IMAGE_LIST_THUMBNAIL_EDGE): Promise<Blob | null> {
    const key = cacheKey.trim();
    const target = url.trim();
    if (!key || !target) return Promise.resolve(null);
    const storedKey = edge === IMAGE_LIST_THUMBNAIL_EDGE ? key : `${key}:e${edge}`;
    const current = inflight.get(storedKey);
    if (current) return current;
    const task = (async () => {
        const cached = await thumbnailStore.getItem<Blob>(teamStorageKey(storedKey)).catch(() => null);
        if (cached instanceof Blob && cached.size > 0) return cached;
        const shrunk = await fetchAndShrinkThumbnail(target, storedKey, edge, edge > IMAGE_LIST_THUMBNAIL_EDGE);
        if (shrunk) await thumbnailStore.setItem(teamStorageKey(storedKey), shrunk).catch(() => undefined);
        return shrunk;
    })();
    inflight.set(storedKey, task);
    void task.finally(() => {
        if (inflight.get(storedKey) === task) inflight.delete(storedKey);
    });
    return task;
}
