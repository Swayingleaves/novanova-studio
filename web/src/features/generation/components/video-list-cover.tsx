"use client";

import { useEffect, useState } from "react";

import { useMediaFallback } from "@/features/generation/components/media-fallback";
import { listThumbnailCacheKey } from "@/features/generation/lib/image-list-thumbnail";
import { loadRemoteVideoCover, loadVideoListCover, VIDEO_LIST_COVER_READY_EVENT } from "@/features/generation/lib/video-list-cover";

/** 读取已缓存或对象存储中的视频封面，并维持到组件卸载。 */
export function useVideoListCover(storageKey?: string, url?: string) {
    const remoteUrl = url?.trim();
    const [state, setState] = useState<{ ready: boolean; src?: string }>({ ready: !storageKey?.trim() && !remoteUrl });

    useEffect(() => {
        const key = listThumbnailCacheKey(storageKey, remoteUrl);
        if (!key) {
            setState({ ready: true });
            return;
        }
        let active = true;
        let objectUrl = "";
        let refreshedFromEvent = false;
        const onCoverReady = (event: Event) => {
            const detail = (event as CustomEvent<{ storageKey?: string }>).detail;
            if (detail?.storageKey !== key) return;
            refreshedFromEvent = true;
            void loadVideoListCover(key).then((source) => {
                if (!active || !source) return;
                if (objectUrl) URL.revokeObjectURL(objectUrl);
                if (source.blob) {
                    objectUrl = URL.createObjectURL(source.blob);
                    setState({ ready: true, src: objectUrl });
                    return;
                }
                setState({ ready: true, src: source.url || undefined });
            });
        };
        window.addEventListener(VIDEO_LIST_COVER_READY_EVENT, onCoverReady);
        setState({ ready: false });
        const task = remoteUrl ? loadRemoteVideoCover(key, remoteUrl) : loadVideoListCover(key);
        void task.then((source) => {
            if (!active || refreshedFromEvent) return;
            if (source?.blob) {
                objectUrl = URL.createObjectURL(source.blob);
                setState({ ready: true, src: objectUrl });
                return;
            }
            setState({ ready: true, src: source?.url || undefined });
        });
        return () => {
            active = false;
            window.removeEventListener(VIDEO_LIST_COVER_READY_EVENT, onCoverReady);
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [storageKey, remoteUrl]);

    return state;
}

/** 视频任务列表封面。没有封面时展示视频占位图，不读取原视频。 */
export function VideoListCover({ storageKey, url, className }: { storageKey?: string; url?: string; className?: string }) {
    const cover = useVideoListCover(storageKey, url);
    const { onError, displaySrc } = useMediaFallback(cover.src, "video");
    return <img src={displaySrc} alt="" className={className} onError={onError} />;
}
