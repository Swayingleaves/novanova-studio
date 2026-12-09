import type { TeamSummary } from "./stores/use-team-store";

export type SpaceBrand = {
    name: string;
    logoUrl: string;
    iconUrl: string;
    introduction: string;
    agentName: string;
    isTeam: boolean;
};

export type PlatformBrandSettings = {
    brandName?: string | null;
    brandLogoUrl?: string | null;
    brandIntroduction?: string | null;
};

/** 平台默认品牌，团队和站点均未自定义时使用相应的默认图标与名称。 */
export const platformBrand: SpaceBrand = {
    name: "Novanova Studio",
    logoUrl: "/logo/novanovastudio.svg",
    iconUrl: "/logo/novanovastudio-108x108.png",
    introduction: "",
    agentName: "Novanova Agent",
    isTeam: false,
};

/** 根据站点配置解析平台品牌；未配置或留空时回退默认平台品牌。 */
export function resolvePlatformBrand(settings?: PlatformBrandSettings | null): SpaceBrand {
    const name = settings?.brandName?.trim() || platformBrand.name;
    const customLogo = settings?.brandLogoUrl?.trim();
    const logoUrl = customLogo || platformBrand.logoUrl;
    const iconUrl = customLogo || platformBrand.iconUrl;
    const introduction = settings?.brandIntroduction?.trim() || "";
    const agentName = name === platformBrand.name ? platformBrand.agentName : `${name} Agent`;
    return {
        name,
        logoUrl,
        iconUrl,
        introduction,
        agentName,
        isTeam: false,
    };
}

/** 根据当前团队与平台站点配置解析展示品牌，保留团队名称原有大小写。 */
export function resolveSpaceBrand(team: TeamSummary | null, settings?: PlatformBrandSettings | null): SpaceBrand {
    const basePlatformBrand = resolvePlatformBrand(settings);
    return team ? {
        name: team.name,
        logoUrl: team.logoUrl || basePlatformBrand.logoUrl,
        iconUrl: team.logoUrl || basePlatformBrand.iconUrl,
        introduction: team.introduction || "",
        agentName: `${team.name} Agent`,
        isTeam: true,
    } : basePlatformBrand;
}

/** 统一同步页面品牌；产品说明页保留平台品牌，退出团队时恢复平台图标。 */
export function synchronizeDocumentBrand(
    brand: SpaceBrand,
    pathname: string,
    platformMetadata: { description: string; editionsTitle: string; editionsDescription: string },
    resolvedPlatformBrand: SpaceBrand = platformBrand,
) {
    const docsPage = /^\/docs(?:\/|$)/.test(pathname);
    const editionsPage = pathname === "/editions";
    const platformPage = pathname === "/credits/purchase" || pathname === "/credits/orders";
    const documentBrand = docsPage || editionsPage || platformPage ? resolvedPlatformBrand : brand;
    if (!docsPage) {
        document.title = editionsPage ? platformMetadata.editionsTitle : documentBrand.name;
        document.querySelector('meta[name="description"]')?.setAttribute("content", editionsPage ? platformMetadata.editionsDescription : documentBrand.introduction || platformMetadata.description);
    }
    document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').forEach((icon) => {
        icon.href = documentBrand.iconUrl;
        // Logo 可使用不同图片格式，不沿用原图标的格式及尺寸声明。
        icon.removeAttribute("type");
        icon.removeAttribute("sizes");
    });
}
