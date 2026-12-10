"use client";

import type { ReactNode } from "react";
import { useEffect, useLayoutEffect } from "react";
import { usePathname } from "@/shared/lib/team-navigation";
import { ProConfigProvider, enUSIntl, zhCNIntl } from "@ant-design/pro-components";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import enUS from "antd/locale/en_US";
import { NextIntlClientProvider } from "next-intl";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import "dayjs/locale/en";
import { websiteMessages } from "@/features/locale/messages";
import { useLanguageStore } from "@/features/locale/language-store";
import { isWebsiteLocale, languageTag, type WebsiteLocale } from "@/features/locale/locale";

import { InsufficientCreditsModal } from "@/features/credits/insufficient-credits-modal";
import { TeamBoundary } from "@/features/team/components/team-boundary";
import { TeamSwitcherModal } from "@/features/team/components/team-switcher-modal";
import { useTeamSwitcherStore } from "@/features/team/stores/use-team-switcher-store";
import { usePlatformBrand, useSpaceBrand } from "@/features/team/use-space-brand";
import { synchronizeDocumentBrand } from "@/features/team/space-brand";
import { useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";
import type { SiteSettings } from "@/services/api/site-settings";
import { ClientRootInit } from "@/features/app-shell/components/client-root-init";
import { PwaProvider } from "@/features/pwa/components/pwa-provider";
import { getAntThemeConfig } from "@/shared/lib/app-theme";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { trackNavigationHistory } from "@/shared/lib/navigation-history-guard";
import { isDarkResolvedTheme, type ResolvedTheme, type ThemePreference } from "@/shared/lib/theme-preference";

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 30_000,
            retry: false,
            refetchOnWindowFocus: false,
        },
    },
});

export function AppProviders({
    children,
    initialLocale,
    initialThemePreference,
    initialResolvedTheme,
    initialSiteSettings,
}: {
    children: ReactNode;
    initialLocale: WebsiteLocale;
    initialThemePreference: ThemePreference;
    initialResolvedTheme: ResolvedTheme;
    initialSiteSettings?: SiteSettings | null;
}) {
    if (initialSiteSettings) {
        useSiteSettingsStore.getState().hydrate(initialSiteSettings);
    }
    const selectedLocale = useLanguageStore((state) => state.locale);
    const teamSwitcherOpen = useTeamSwitcherStore((state) => state.open);
    const brand = useSpaceBrand();
    const platformBrand = usePlatformBrand();
    const pathname = usePathname();
    const documentLocale = pathname.match(/^\/docs\/(zh-cn|en)(?:\/|$)/)?.[1];
    const locale = isWebsiteLocale(documentLocale) ? documentLocale : selectedLocale ?? initialLocale;
    useLayoutEffect(() => {
        document.documentElement.lang = languageTag(locale);
        document.documentElement.dataset.language = locale;
        dayjs.locale(locale);
        synchronizeDocumentBrand(brand, pathname, {
            description: platformBrand.introduction || websiteMessages[locale].website.description,
            editionsTitle: websiteMessages[locale].editions.compareEditionsNovanovaStudio,
            editionsDescription: websiteMessages[locale].editions.compareEnterpriseFeaturesAcrossNovanovaStudioEditions,
        }, platformBrand);
    }, [brand, locale, pathname, platformBrand]);

    useEffect(() => {
        void useSiteSettingsStore.getState().refresh();
        const handleVisibilityChange = () => {
            if (document.visibilityState === "visible") {
                void useSiteSettingsStore.getState().refreshIfStale();
            }
        };
        document.addEventListener("visibilitychange", handleVisibilityChange);
        return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
    }, []);

    useEffect(() => {
        // 根布局会被客户端导航复用，显式文档路径始终同步到当前浏览器偏好。
        if (isWebsiteLocale(documentLocale)) useLanguageStore.getState().setLocale(documentLocale);
    }, [documentLocale]);
    const hydrated = useThemeStore((state) => state.hydrated);
    const preference = useThemeStore((state) => state.preference);
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const hydrateTheme = useThemeStore((state) => state.hydrateTheme);
    const syncSystemTheme = useThemeStore((state) => state.syncSystemTheme);
    const effectiveResolvedTheme = hydrated ? resolvedTheme : initialResolvedTheme;

    useLayoutEffect(() => {
        hydrateTheme(initialThemePreference);
    }, [hydrateTheme, initialThemePreference]);

    useLayoutEffect(trackNavigationHistory, []);

    useEffect(() => {
        if (typeof window.matchMedia !== "function") return;

        const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
        const handleChange = (event: MediaQueryListEvent) => {
            syncSystemTheme(event.matches);
        };

        syncSystemTheme(mediaQuery.matches);
        mediaQuery.addEventListener("change", handleChange);
        return () => {
            mediaQuery.removeEventListener("change", handleChange);
        };
    }, [preference, syncSystemTheme]);

    return (
        <NextIntlClientProvider locale={locale} messages={websiteMessages[locale]} timeZone="Asia/Shanghai">
            <ConfigProvider locale={locale === "en" ? enUS : zhCN} theme={getAntThemeConfig(effectiveResolvedTheme)}>
                <ProConfigProvider intl={locale === "en" ? enUSIntl : zhCNIntl} dark={isDarkResolvedTheme(effectiveResolvedTheme)}>
                    <App>
                        <QueryClientProvider client={queryClient}>
                            {/* PWA 运行时：安装控制器 + SW 生命周期 + 全局引导/更新弹窗 */}
                            <PwaProvider />
                            <InsufficientCreditsModal />
                            {teamSwitcherOpen ? <TeamSwitcherModal /> : null}
                            <TeamBoundary><ClientRootInit>{children}</ClientRootInit></TeamBoundary>
                        </QueryClientProvider>
                    </App>
                </ProConfigProvider>
            </ConfigProvider>
        </NextIntlClientProvider>
    );
}
