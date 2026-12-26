"use client";

import { useEffect, useState } from "react";
import { createBlobCache } from "@/shared/lib/blob-cache";

/**
 * 公告图片缓存键：去掉对象存储临时预签名查询参数，重新签名后依然命中同一本地缓存。
 */
export function notificationImageCacheKey(url?: string | null): string {
    return url?.trim().split("?")[0] || "";
}

/**
 * 读取并按原始字节缓存公告图片到 IndexedDB，命中后不再请求对象存储，节省带宽资源。
 */
export const loadCachedNotificationImage = createBlobCache("notification_images", notificationImageCacheKey);

/**
 * 优先返回本地缓存的公告图片 Object URL，缓存拉取失败或未就绪时自动回退原始地址。
 */
export function useCachedNotificationImage(url?: string | null): string {
    const normalized = url?.trim() || "";
    const [resolvedUrl, setResolvedUrl] = useState(normalized);

    useEffect(() => {
        if (!normalized) {
            setResolvedUrl("");
            return;
        }
        // 非 http(s) 地址（如 data:/blob:）直接使用，无需重复缓存
        if (!/^https?:\/\//i.test(normalized)) {
            setResolvedUrl(normalized);
            return;
        }
        let active = true;
        let objectUrl = "";
        setResolvedUrl(normalized);
        void loadCachedNotificationImage(normalized).then((blob) => {
            if (!active || !blob) return;
            objectUrl = URL.createObjectURL(blob);
            setResolvedUrl(objectUrl);
        });
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [normalized]);

    return resolvedUrl;
}
