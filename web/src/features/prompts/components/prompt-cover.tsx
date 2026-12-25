"use client";

import { useState, useSyncExternalStore } from "react";
import { createStore } from "zustand";
import { persist } from "zustand/middleware";

import type { Prompt } from "../../../services/api/prompts";
import { canShowPromptImage } from "../lib/prompt-cover";

type PromptCoverPreference = {
    localOnly: boolean;
    setLocalOnly: (localOnly: boolean) => void;
};

const preference = createStore<PromptCoverPreference>()(
    persist(
        (set) => ({
            localOnly: false,
            setLocalOnly: (localOnly) => set({ localOnly }),
        }),
        { name: "novanova-prompt-cover" },
    ),
);

// 服务端和首次水合时不加载图片，等浏览器读出本地偏好后再决定是否请求外站。
export function usePromptCoverPreference() {
    return useSyncExternalStore(preference.subscribe, preference.getState, () => undefined);
}

/** 卡片和详情共用封面偏好。标题封面只使用站内图案，不改变提示词或原图地址。 */
export function PromptCover({ prompt }: { prompt: Prompt }) {
    const settings = usePromptCoverPreference();
    const [failedUrl, setFailedUrl] = useState("");
    const { coverUrl, title, id } = prompt;
    if (settings && failedUrl !== coverUrl && canShowPromptImage(coverUrl, settings.localOnly, window.location.origin)) {
        return <img src={coverUrl} alt={title} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" onError={() => setFailedUrl(coverUrl)} />;
    }

    // 同一条提示词始终使用相同的本地图案，翻页或筛选时不跳色。
    const pattern = Array.from(id).reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 8, 0);
    return (
        <div className="flex aspect-[4/3] w-full flex-col justify-end bg-cover p-5 text-left text-white" style={{ backgroundImage: "url(/prompt-covers/" + pattern + ".webp)" }}>
            <span className="line-clamp-3 text-lg leading-snug font-semibold [overflow-wrap:anywhere]">{title}</span>
        </div>
    );
}
