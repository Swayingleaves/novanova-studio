"use client";

import { create } from "zustand";

import { listCommunityConfigs, type CommunityConfig } from "@/services/api/community";
import {
    createDeduplicatedLoader,
    type DeduplicatedLoadOptions,
} from "@/shared/lib/page-activity-polling";

const REFRESH_COOLDOWN_MS = 3_000;

type CommunityStore = {
    configs: CommunityConfig[];
    loaded: boolean;
    /** 重新读取平台社群配置，内置并发单飞与短冷却去重，失败时保留上一次结果。 */
    refresh: (options?: DeduplicatedLoadOptions) => Promise<void>;
};

/** 社群配置由平台统一维护，读取失败时保持隐藏入口而不是打断页面。 */
export const useCommunityStore = create<CommunityStore>()((set) => {
    const loadCommunityConfigsDeduplicated = createDeduplicatedLoader(async () => {
        const configs = [...((await listCommunityConfigs()) || [])].sort(
            (first, second) => first.sortOrder - second.sortOrder,
        );
        set({ configs, loaded: true });
        return configs;
    }, REFRESH_COOLDOWN_MS);

    return {
        configs: [],
        loaded: false,
        refresh: async (options) => {
            try {
                await loadCommunityConfigsDeduplicated(options);
            } catch {
                set({ loaded: true });
            }
        },
    };
});
