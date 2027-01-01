"use client";
import { useTranslation } from "@/features/locale/use-translation";


import type { ReactNode } from "react";
import { useEffect } from "react";
import { usePathname, useRouter } from "@/shared/lib/team-navigation";

import { AppShell } from "@/features/app-shell/components/app-shell";
import { AuroraBackdrop } from "@/features/theme/components/aurora-backdrop";
import { ForestBackdrop } from "@/features/theme/components/forest-backdrop";
import { BrandLoader } from "@/shared/components/brand-loader";
import { safeAuthRedirect } from "@/features/auth/lib/oauth2-login";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { sendAuthHeartbeat } from "@/services/api/server-auth";

const ONLINE_HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000;

export default function UserLayout({ children }: { children: ReactNode }) {
    const router = useRouter();
    const pathname = usePathname();
    const hydrated = useUserStore((state) => state.hydrated);
    const hydrateSession = useUserStore((state) => state.hydrateSession);
    const user = useUserStore((state) => state.user);
    const team = useTeamStore((state) => state.team);
    const openAuthModal = useUserStore((state) => state.openAuthModal);
    const publicPath = pathname === "/" || pathname === "/editions" || /^\/share\/[^/]+\/?$/.test(pathname);

    useEffect(() => {
        hydrateSession();
    }, [hydrateSession]);

    /* 已登录且页面可见时定时上报在线心跳，保证静默停留画布等页面时在线人数准确 */
    useEffect(() => {
        if (!user) return;
        let lastSentAt = 0;
        const beat = () => {
            if (document.visibilityState !== "visible") return;
            const now = Date.now();
            if (now - lastSentAt < ONLINE_HEARTBEAT_INTERVAL_MS - 5_000) return;
            lastSentAt = now;
            void sendAuthHeartbeat().catch(() => {});
        };
        const timer = window.setInterval(beat, ONLINE_HEARTBEAT_INTERVAL_MS);
        document.addEventListener("visibilitychange", beat);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", beat);
        };
    }, [user?.id]);

    /* 未登录时访问非公开路由 → 回首页并附加 redirect 参数 */
    useEffect(() => {
        if (!hydrated || user || publicPath) return;
        const target = typeof window === "undefined" ? pathname : `${window.location.pathname}${window.location.search}`;
        if (team) { openAuthModal(target); return; }
        router.replace(`/?redirect=${encodeURIComponent(target)}`);
    }, [hydrated, openAuthModal, pathname, publicPath, router, team, user]);

    /* 首页检测 ?redirect= 参数 → 弹登录窗 */
    useEffect(() => {
        if (!hydrated || user || pathname !== "/") return;
        const params = new URLSearchParams(window.location.search);
        const redirect = params.get("redirect");
        if (redirect && safeAuthRedirect(redirect) !== "/") {
            openAuthModal(redirect);
        }
    }, [hydrated, user, pathname, openAuthModal]);

    /* hydration 未完成 → loading */
    if (!hydrated) {
        return <UserLoadingFallback />;
    }

    /* 未登录 + 非公开页面（正在重定向中）→ loading */
    if (!user && !publicPath) {
        return <UserLoadingFallback />;
    }

    return <AppShell>{children}</AppShell>;
}

function UserLoadingFallback() {
    const translate = useTranslation();
    return (
        <div className="studio-shell-bg relative isolate flex h-dvh items-center justify-center">
            <ForestBackdrop />
            <AuroraBackdrop />
            <div className="relative z-10">
                <BrandLoader size="lg" ariaLabel={translate("layout.loading")} />
            </div>
        </div>
    );
}
