"use client";

import { create } from "zustand";

import {
    defaultCreationComposerConfigMap,
    mergeCreationComposerConfigs,
    normalizeCreationComposerModuleConfig,
} from "@/features/generation/lib/creation-composer-config";
import {
    listCreationComposerConfigs,
    type CreationComposerModuleConfig,
    type CreationComposerModuleKey,
} from "@/services/api/creation-composer-config";
import {
    createDeduplicatedLoader,
    type DeduplicatedLoadOptions,
} from "@/shared/lib/page-activity-polling";

const COMPOSER_CONFIG_CACHE_KEY = "novanova:creation-composer-configs";
const REFRESH_COOLDOWN_MS = 3_000;

type ConfigMap = Record<CreationComposerModuleKey, CreationComposerModuleConfig>;

let loadComposerConfigsDeduplicated: (options?: DeduplicatedLoadOptions) => Promise<ConfigMap | undefined>;

/** 读取上次成功拉取的对话框配置快照，减少首帧闪烁。 */
function readCachedConfigs(): ConfigMap | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = window.localStorage.getItem(COMPOSER_CONFIG_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? mergeCreationComposerConfigs(parsed as CreationComposerModuleConfig[]) : null;
    } catch {
        return null;
    }
}

/** 写入极简对话框配置快照（仅含 3 个模块 × 7 个组件布尔值与顺序）。 */
function writeCachedConfigs(configs: ConfigMap): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(COMPOSER_CONFIG_CACHE_KEY, JSON.stringify(Object.values(configs)));
    } catch {
        // 隐私模式或存储受限时忽略缓存写入
    }
}

type CreationComposerConfigStore = {
    configs: ConfigMap;
    loaded: boolean;
    /** 读取全部模块的 AI 对话框配置，内置单飞与短冷却去重。 */
    refresh: (options?: DeduplicatedLoadOptions) => Promise<void>;
    /** 后台保存单个模块成功后立即更新本地状态与快照。 */
    setModuleConfig: (config: CreationComposerModuleConfig) => void;
};

/** 平台 AI 对话框组件配置全局状态。 */
export const useCreationComposerConfigStore = create<CreationComposerConfigStore>()((set, get) => {
    loadComposerConfigsDeduplicated = createDeduplicatedLoader(async () => {
        const merged = mergeCreationComposerConfigs(await listCreationComposerConfigs());
        writeCachedConfigs(merged);
        set({ configs: merged, loaded: true });
        return merged;
    }, REFRESH_COOLDOWN_MS);

    return {
        configs: defaultCreationComposerConfigMap(),
        loaded: false,
        refresh: async (options) => {
            try {
                await loadComposerConfigsDeduplicated(options);
            } catch {
                const cached = readCachedConfigs();
                if (cached) {
                    set({ configs: cached, loaded: true });
                    return;
                }
                set({ loaded: true });
            }
        },
        setModuleConfig: (config) => {
            const normalized = normalizeCreationComposerModuleConfig(config.moduleKey, config);
            const nextConfigs: ConfigMap = {
                ...get().configs,
                [normalized.moduleKey]: normalized,
            };
            writeCachedConfigs(nextConfigs);
            set({ configs: nextConfigs, loaded: true });
        },
    };
});

/** 便捷读取单个模块的 AI 对话框配置。 */
export function useCreationComposerModuleConfig(moduleKey?: CreationComposerModuleKey) {
    return useCreationComposerConfigStore((state) => (moduleKey ? state.configs[moduleKey] : undefined));
}
