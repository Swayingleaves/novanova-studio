"use client";

import { create } from "zustand";

import { getSiteSettings, type ComposerEffectTheme, type FooterLinkGroup, type FooterLinkItem, type SiteSettings } from "@/services/api/site-settings";
import { normalizeGreetingFontSpans } from "@/features/site-settings/lib/homepage-greeting";

const COMPOSER_EFFECT_THEMES = new Set<ComposerEffectTheme>(["snow", "firecracker", "flower", "leaf", "confetti", "apple", "christmas"]);

/** 规范化对话框上方动效主题标识。 */
export function normalizeComposerEffectTheme(raw: unknown): ComposerEffectTheme {
    if (typeof raw === "string") {
        const lower = raw.trim().toLowerCase() as ComposerEffectTheme;
        if (COMPOSER_EFFECT_THEMES.has(lower)) return lower;
    }
    return "snow";
}

function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
    if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
    return Math.max(min, Math.min(max, Math.round(raw)));
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
    creditStoreUrl: null,
    brandName: "Novanova Studio",
    brandLogoUrl: null,
    brandIntroduction: "",
    githubUrl: null,
    icpRecordNumber: null,
    footerBrandText: "Novanova Studio",
    footerCopyrightText: "© 2026 All rights reserved",
    footerLinkGroups: [],
    homepageGreetingText: null,
    homepageGreetingShowLogo: true,
    homepageGreetingSpans: [],
    composerEffectEnabled: false,
    composerEffectTheme: "snow",
    composerEffectDensity: 60,
    composerEffectPileHeight: 16,
    composerEffectCascadeEnabled: false,
};

/** 规范化页脚自定义链接分组，去除首尾空白、将空白可选字段归一为 null 并过滤无效空项。 */
export function normalizeFooterLinkGroups(raw: unknown): FooterLinkGroup[] {
    if (!Array.isArray(raw)) return [];
    const groups: FooterLinkGroup[] = [];
    for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue;
        const candidate = entry as Partial<FooterLinkGroup>;
        const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
        if (!title) continue;
        const rawItems = Array.isArray(candidate.items) ? candidate.items : [];
        const items: FooterLinkItem[] = [];
        for (const rawItem of rawItems) {
            if (!rawItem || typeof rawItem !== "object") continue;
            const itemCandidate = rawItem as Partial<FooterLinkItem>;
            const label = typeof itemCandidate.label === "string" ? itemCandidate.label.trim() : "";
            if (!label) continue;
            items.push({
                label,
                url: typeof itemCandidate.url === "string" ? itemCandidate.url.trim() || null : null,
                iconUrl: typeof itemCandidate.iconUrl === "string" ? itemCandidate.iconUrl.trim() || null : null,
                qrCodeUrl: typeof itemCandidate.qrCodeUrl === "string" ? itemCandidate.qrCodeUrl.trim() || null : null,
            });
        }
        groups.push({ title, items });
    }
    return groups;
}

/** 规范化站点配置字段，保留已保存的空字符串，避免把管理员显式清空的页脚文案还原成默认值。 */
export function normalizeSiteSettings(raw: Partial<SiteSettings> | null | undefined): SiteSettings {
    const greetingText = raw?.homepageGreetingText?.trim() || null;
    return {
        creditStoreUrl: raw?.creditStoreUrl?.trim() || null,
        brandName: raw?.brandName?.trim() || DEFAULT_SITE_SETTINGS.brandName,
        brandLogoUrl: raw?.brandLogoUrl?.trim() || null,
        brandIntroduction: typeof raw?.brandIntroduction === "string" ? raw.brandIntroduction.trim() : "",
        githubUrl: raw?.githubUrl?.trim() || null,
        icpRecordNumber: raw?.icpRecordNumber?.trim() || null,
        footerBrandText: typeof raw?.footerBrandText === "string" ? raw.footerBrandText.trim() : DEFAULT_SITE_SETTINGS.footerBrandText,
        footerCopyrightText: typeof raw?.footerCopyrightText === "string" ? raw.footerCopyrightText.trim() : DEFAULT_SITE_SETTINGS.footerCopyrightText,
        footerLinkGroups: normalizeFooterLinkGroups(raw?.footerLinkGroups),
        homepageGreetingText: greetingText,
        homepageGreetingShowLogo: typeof raw?.homepageGreetingShowLogo === "boolean" ? raw.homepageGreetingShowLogo : true,
        homepageGreetingSpans: greetingText ? normalizeGreetingFontSpans(raw?.homepageGreetingSpans, greetingText.length) : [],
        composerEffectEnabled: Boolean(raw?.composerEffectEnabled),
        composerEffectTheme: normalizeComposerEffectTheme(raw?.composerEffectTheme),
        composerEffectDensity: clampNumber(raw?.composerEffectDensity, 20, 100, DEFAULT_SITE_SETTINGS.composerEffectDensity),
        composerEffectPileHeight: clampNumber(raw?.composerEffectPileHeight, 0, 28, DEFAULT_SITE_SETTINGS.composerEffectPileHeight),
        composerEffectCascadeEnabled: Boolean(raw?.composerEffectCascadeEnabled),
    };
}

type SiteSettingsStore = {
    settings: SiteSettings;
    loaded: boolean;
    /** 用首屏服务端预取配置灌入全局状态（仅在尚未加载时写入，避免覆盖客户端更新）。 */
    hydrate: (settings: Partial<SiteSettings> | null | undefined) => void;
    /** 重新读取平台站点配置，失败时保留上一次结果。 */
    refresh: (force?: boolean) => Promise<void>;
    /** 距离上次加载超过指定毫秒数时静默刷新，用于保持私有存储预签名图标地址长期有效。 */
    refreshIfStale: (maxAgeMs?: number) => Promise<void>;
    /** 保存成功后立即同步到全局状态，避免等待下一次刷新。 */
    setSettings: (settings: SiteSettings) => void;
};

let inFlightRefresh: Promise<void> | null = null;
let lastLoadedAt = 0;

/** 站点配置由平台统一维护，读取失败时保持当前默认值而不打断页面渲染。 */
export const useSiteSettingsStore = create<SiteSettingsStore>()((set, get) => ({
    settings: DEFAULT_SITE_SETTINGS,
    loaded: false,
    hydrate: (settings) => {
        if (!settings || get().loaded) return;
        lastLoadedAt = Date.now();
        set({ settings: normalizeSiteSettings(settings), loaded: true });
    },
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
    refreshIfStale: async (maxAgeMs = 20 * 60 * 1000) => {
        if (!get().loaded || Date.now() - lastLoadedAt >= maxAgeMs) {
            return get().refresh(true);
        }
    },
    setSettings: (settings) => {
        lastLoadedAt = Date.now();
        set({ settings: normalizeSiteSettings(settings), loaded: true });
    },
}));
