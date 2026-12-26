import { serverGet, serverPost } from "./server-request";
import type { GreetingFontSpan } from "@/features/site-settings/lib/homepage-greeting";

export type FooterLinkItem = {
    label: string;
    url: string | null;
    iconUrl: string | null;
    qrCodeUrl: string | null;
};

export type FooterLinkGroup = {
    title: string;
    items: FooterLinkItem[];
};

export type ComposerEffectTheme = "snow" | "firecracker" | "flower" | "leaf" | "confetti" | "apple" | "christmas";

export type SiteSettings = {
    creditStoreUrl: string | null;
    brandName: string;
    brandLogoUrl: string | null;
    brandIntroduction: string;
    githubUrl: string | null;
    icpRecordNumber: string | null;
    footerBrandText: string;
    footerCopyrightText: string;
    footerLinkGroups: FooterLinkGroup[];
    homepageGreetingText: string | null;
    homepageGreetingShowLogo: boolean;
    homepageGreetingSpans: GreetingFontSpan[];
    composerEffectEnabled: boolean;
    composerEffectTheme: ComposerEffectTheme;
    composerEffectDensity: number;
    composerEffectPileHeight: number;
    composerEffectCascadeEnabled: boolean;
};

export type SaveHeaderFooterSettingsRequest = {
    brandName: string;
    brandLogoUrl: string | null;
    brandIntroduction: string;
    githubUrl: string | null;
    icpRecordNumber: string | null;
    footerBrandText: string;
    footerCopyrightText: string;
    footerLinkGroups: FooterLinkGroup[];
};

/** 读取平台站点配置（发卡网地址、站点品牌、页头 GitHub 仓库与页脚文案），公开接口且未登录也可访问。 */
export const getSiteSettings = () =>
    serverGet<SiteSettings>("/platform/getSiteSettings", { auth: false, scope: "platform" });

/** 平台管理员保存发卡网配置。 */
export const saveCreditStoreSettings = (creditStoreUrl: string | null) =>
    serverPost<SiteSettings>("/admin/platform/saveCreditStoreSettings", { creditStoreUrl });

export type SaveHomepageGreetingSettingsRequest = {
    text: string | null;
    showLogo: boolean;
    spans: GreetingFontSpan[];
};

/** 平台管理员保存页头与页尾配置。 */
export const saveHeaderFooterSettings = (settings: SaveHeaderFooterSettingsRequest) =>
    serverPost<SiteSettings>("/admin/platform/saveHeaderFooterSettings", settings);

export type SaveComposerEffectSettingsRequest = {
    enabled: boolean;
    theme: ComposerEffectTheme;
    density: number;
    pileHeight: number;
    cascadeEnabled: boolean;
};

/** 平台管理员保存首页欢迎词配置。 */
export const saveHomepageGreetingSettings = (payload: SaveHomepageGreetingSettingsRequest) =>
    serverPost<SiteSettings>("/admin/platform/saveHomepageGreetingSettings", payload);

/** 平台管理员保存对话框上方动效配置。 */
export const saveComposerEffectSettings = (payload: SaveComposerEffectSettingsRequest) =>
    serverPost<SiteSettings>("/admin/platform/saveComposerEffectSettings", payload);
