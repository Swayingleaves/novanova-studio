"use client";

import { useMemo } from "react";
import { useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";
import { resolvePlatformBrand, resolveSpaceBrand } from "./space-brand";
import { useTeamStore } from "./stores/use-team-store";

/** 直接订阅当前平台站点配置解析的品牌（不含团队覆盖），用于平台级协议、下载弹窗等展示。 */
export function usePlatformBrand() {
    const brandName = useSiteSettingsStore((state) => state.settings.brandName);
    const brandLogoUrl = useSiteSettingsStore((state) => state.settings.brandLogoUrl);
    const brandIntroduction = useSiteSettingsStore((state) => state.settings.brandIntroduction);
    return useMemo(
        () => resolvePlatformBrand({ brandName, brandLogoUrl, brandIntroduction }),
        [brandName, brandLogoUrl, brandIntroduction],
    );
}

/** 直接订阅当前空间品牌（团队优先，未进团队时取平台站点配置），保存资料后同步刷新各处展示。 */
export function useSpaceBrand() {
    const team = useTeamStore((state) => state.team);
    const brandName = useSiteSettingsStore((state) => state.settings.brandName);
    const brandLogoUrl = useSiteSettingsStore((state) => state.settings.brandLogoUrl);
    const brandIntroduction = useSiteSettingsStore((state) => state.settings.brandIntroduction);
    return useMemo(
        () => resolveSpaceBrand(team, { brandName, brandLogoUrl, brandIntroduction }),
        [team, brandName, brandLogoUrl, brandIntroduction],
    );
}
