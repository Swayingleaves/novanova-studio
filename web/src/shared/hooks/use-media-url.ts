"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { resolveImageUrl } from "@/features/storage/services/image-storage";
import { readCachedMediaUrl, resolveMediaUrl } from "@/features/storage/services/file-storage";
import type { ObjectStorageFile } from "@/shared/types/object-storage";

type MediaUrlInput = {
    /** 业务媒体存储键，优先于已保存的地址 */
    storageKey?: string;
    /** 对象存储信息，用于在没有存储键时提供初始展示地址 */
    objectStorage?: ObjectStorageFile;
    /** 初始展示地址 */
    url?: string;
    /** 图片使用图片缓存，其余使用媒体缓存 */
    kind?: "image" | "media";
};

/**
 * 统一解析私有存储桶的临时媒体地址。
 * <p>
 * 有业务存储键时总是通过接口换取当前可用地址；地址失效或偶发加载中断后允许续签并原地重载一次，
 * 同时提供手动 retry 入口以便用户主动恢复。
 *
 * @param input 媒体存储键、对象存储信息和初始地址
 * @return 当前地址、失败状态、重载版本号、手动刷新/重试与错误回调
 */
export function useMediaUrl(input: MediaUrlInput) {
    const storageKey = input.storageKey?.trim() || "";
    const cachedInitial = storageKey ? readCachedMediaUrl(storageKey) : "";
    const initialUrl = cachedInitial || input.url || input.objectStorage?.url || "";
    const [url, setUrl] = useState(initialUrl);
    const [failed, setFailed] = useState(false);
    const [reloadVersion, setReloadVersion] = useState(0);
    const urlRef = useRef(initialUrl);
    urlRef.current = url;
    const retryCount = useRef(0);
    const kind = input.kind || "media";

    const resolve = useCallback(
        async (forceRefresh: boolean) => {
            if (!storageKey) return input.url || "";
            return kind === "image"
                ? resolveImageUrl(storageKey, input.url || "", forceRefresh)
                : resolveMediaUrl(storageKey, input.url || "", forceRefresh);
        },
        [input.url, kind, storageKey],
    );

    useEffect(() => {
        let cancelled = false;
        retryCount.current = 0;
        setFailed(false);
        setReloadVersion(0);
        if (!storageKey) {
            setUrl(input.url || "");
            return;
        }
        const cached = readCachedMediaUrl(storageKey);
        if (cached) {
            setUrl(cached);
            return;
        }
        void resolve(false)
            .then((next) => {
                if (!cancelled && next) {
                    setUrl(next);
                    setFailed(false);
                }
            })
            .catch(() => {
                if (!cancelled && !urlRef.current) {
                    setFailed(true);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [input.url, resolve, storageKey]);

    const refresh = useCallback(async () => {
        if (!storageKey) {
            setFailed(true);
            return;
        }
        try {
            const next = await resolve(true);
            // 服务端签名未临期时会返回同一个可用地址，必须通过递增 reloadVersion 原地重载而不是直接判死。
            if (next) {
                setUrl(next);
                setFailed(false);
                setReloadVersion((version) => version + 1);
            } else {
                setFailed(true);
            }
        } catch {
            setFailed(true);
        }
    }, [resolve, storageKey]);

    const retry = useCallback(() => {
        retryCount.current = 0;
        setFailed(false);
        if (!storageKey) {
            setReloadVersion((version) => version + 1);
            return;
        }
        void refresh();
    }, [refresh, storageKey]);

    const onError = useCallback(() => {
        // 每个 storageKey 只自动续签/重载一次，避免真实失效链接无限重试。
        if (!storageKey || retryCount.current >= 1) {
            setFailed(true);
            return;
        }
        retryCount.current += 1;
        void refresh();
    }, [refresh, storageKey]);

    return { url, failed, reloadVersion, refresh, retry, onError };
}
