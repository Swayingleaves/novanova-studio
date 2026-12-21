"use client";

import { create } from "zustand";

import { getExternalLinkConfig, type ExternalLinkConfig } from "@/services/api/external-link";
import {
    createDeduplicatedLoader,
    type DeduplicatedLoadOptions,
} from "@/shared/lib/page-activity-polling";

const REFRESH_COOLDOWN_MS = 3_000;

type ExternalLinkStore = {
    config: ExternalLinkConfig | null;
    loaded: boolean;
    /** 重新读取展示外链配置，内置并发单飞与短冷却去重，失败时保留上一次结果。 */
    refresh: (options?: DeduplicatedLoadOptions) => Promise<void>;
};

/** 展示外链由平台统一维护，读取失败时保持隐藏入口而不是打断页面。 */
export const useExternalLinkStore = create<ExternalLinkStore>()((set) => {
    const loadExternalLinkConfigDeduplicated = createDeduplicatedLoader(async () => {
        const raw = await getExternalLinkConfig();
        const config = raw && raw.title && raw.url ? raw : null;
        set({ config, loaded: true });
        return config;
    }, REFRESH_COOLDOWN_MS);

    return {
        config: null,
        loaded: false,
        refresh: async (options) => {
            try {
                await loadExternalLinkConfigDeduplicated(options);
            } catch {
                set({ loaded: true });
            }
        },
    };
});
