"use client";

import { create } from "zustand";

import { getSiteSettings, type SiteSettings } from "@/services/api/site-settings";

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
    creditStoreUrl: null,
    githubUrl: null,
    icpRecordNumber: null,
    footerBrandText: "Novanova Studio",
    footerCopyrightText: "© 2026 All rights reserved",
};

/** 规范化站点配置字段，保留已保存的空字符串，避免把管理员显式清空的页脚文案还原成默认值。 */
export function normalizeSiteSettings(raw: Partial<SiteSettings> | null | undefined): SiteSettings {
    return {
        creditStoreUrl: raw?.creditStoreUrl?.trim() || null,
        githubUrl: raw?.githubUrl?.trim() || null,
        icpRecordNumber: raw?.icpRecordNumber?.trim() || null,
        footerBrandText: typeof raw?.footerBrandText === "string" ? raw.footerBrandText.trim() : DEFAULT_SITE_SETTINGS.footerBrandText,
        footerCopyrightText: typeof raw?.footerCopyrightText === "string" ? raw.footerCopyrightText.trim() : DEFAULT_SITE_SETTINGS.footerCopyrightText,
    };
}

type SiteSettingsStore = {
    settings: SiteSettings;
    loaded: boolean;
    /** 重新读取平台站点配置，失败时保留上一次结果。 */
    refresh: (force?: boolean) => Promise<void>;
    /** 保存成功后立即同步到全局状态，避免等待下一次刷新。 */
    setSettings: (settings: SiteSettings) => void;
};

let inFlightRefresh: Promise<void> | null = null;
let lastLoadedAt = 0;

/** 站点配置由平台统一维护，读取失败时保持当前默认值而不打断页面渲染。 */
export const useSiteSettingsStore = create<SiteSettingsStore>()((set, get) => ({
    settings: DEFAULT_SITE_SETTINGS,
    loaded: false,
    refresh: async (force = false) => {
        if (!force && get().loaded && Date.now() - lastLoadedAt < 5000) return;
        if (inFlightRefresh) return inFlightRefresh;
        inFlightRefresh = (async () => {
            try {
                const result = await getSiteSettings();
                lastLoadedAt = Date.now();
                set({ settings: normalizeSiteSettings(result), loaded: true });
            } catch {
                set({ loaded: true });
            } finally {
                inFlightRefresh = null;
            }
        })();
        return inFlightRefresh;
    },
    setSettings: (settings) => {
        lastLoadedAt = Date.now();
        set({ settings: normalizeSiteSettings(settings), loaded: true });
    },
}));
