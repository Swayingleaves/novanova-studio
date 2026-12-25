"use client";
import { useTranslation } from "@/features/locale/use-translation";


import type { ReactNode } from "react";
import { useEffect } from "react";
import { App } from "antd";
import { usePathname as useBrowserPathname } from "next/navigation";

import { useCanvasStore } from "@/features/canvas/stores/use-canvas-store";
import { useAiTaskStore } from "@/features/ai-task/stores/use-ai-task-store";
import { clearPendingTaskNotificationBatch, installTaskNotificationAudioUnlock } from "@/features/ai-task/lib/task-completion-notification";
import { useConfigStore } from "@/features/settings/stores/use-config-store";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import { applyPendingAnnouncementTargetModel } from "@/features/notification/lib/announcement-action";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { subscribeCreditBalanceEvents } from "@/services/api/server-ai-task";
import { getCurrentUserInfo } from "@/services/api/server-auth";
import { canInitializeSpaceBusiness } from "@/features/team/team-entry";
import { startPageActivityPolling } from "@/shared/lib/page-activity-polling";

export function ClientRootInit({ children }: { children: ReactNode }) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const sessionHydrated = useUserStore((state) => state.hydrated);
    const hydrateSession = useUserStore((state) => state.hydrateSession);
    const user = useUserStore((state) => state.user);
    const authenticationRedirect = useUserStore((state) => state.authenticationRedirect);
    const team = useTeamStore((state) => state.team);
    const browserPathname = useBrowserPathname();
    const businessEnabled = sessionHydrated && Boolean(user) && !authenticationRedirect && canInitializeSpaceBusiness(browserPathname, team);
    const setUser = useUserStore((state) => state.setUser);
    const setCreditBalance = useUserStore((state) => state.setCreditBalance);
    const hydrateConfig = useConfigStore((state) => state.hydrateConfig);
    const hydrateDocuments = useCanvasStore((state) => state.hydrateDocuments);
    const hydrateAssets = useAssetStore((state) => state.hydrateAssets);
    const hydrateRunningTasks = useAiTaskStore((state) => state.hydrateRunningTasks);
    const startTaskSubscribe = useAiTaskStore((state) => state.startSubscribe);
    const stopTaskSubscribe = useAiTaskStore((state) => state.stopSubscribe);

    useEffect(() => {
        hydrateSession();
    }, [hydrateSession]);

    useEffect(() => installTaskNotificationAudioUnlock(), []);

    useEffect(() => () => {
        clearPendingTaskNotificationBatch();
    }, [user?.id]);

    useEffect(() => {
        if (!businessEnabled) return;
        // 登录态只保存了快照，应用启动后以服务端余额覆盖，避免展示过期积分。
        let active = true;
        void getCurrentUserInfo()
            .then((profile) => {
                if (active) setUser(profile);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [businessEnabled, setUser, user?.id]);

    useEffect(() => {
        if (!businessEnabled || !user) return;
        const userId = user.id;
        return subscribeCreditBalanceEvents((creditBalance) => {
            if (useUserStore.getState().user?.id === userId) {
                setCreditBalance(creditBalance);
            }
        });
    }, [businessEnabled, setCreditBalance, user?.id]);

    useEffect(() => {
        if (!businessEnabled) return;
        startTaskSubscribe();
        void Promise.all([
            hydrateConfig().then(() => applyPendingAnnouncementTargetModel()),
            hydrateDocuments(),
            hydrateAssets(),
            hydrateRunningTasks(),
        ]).catch((error) => {
            message.error(error instanceof Error ? error.message : translate("appShell.failedToLoadServerData"));
        });
        return stopTaskSubscribe;
    }, [businessEnabled, hydrateAssets, hydrateConfig, hydrateDocuments, hydrateRunningTasks, message, startTaskSubscribe, stopTaskSubscribe, user]);

    // 钱包余额改由 SSE + 登录/切团队/切回活跃态兜底刷新，取消定时轮询。
    useEffect(() => {
        if (!businessEnabled) return;
        if (document.visibilityState === "visible") {
            void refreshCreditWallets({ force: true }).catch(() => undefined);
        }
        return startPageActivityPolling({
            intervalMs: 0,
            immediate: false,
            onTick: () => {
                void refreshCreditWallets().catch(() => undefined);
            },
        });
    }, [businessEnabled, user?.id, team?.id]);

    // 通知与待接受邀请：仅在页面可见且未挂机时每 60 秒轮询，切回或恢复交互时刷新。
    useEffect(() => {
        if (!businessEnabled) return;
        const load = (force = false) => {
            void useNotificationStore.getState().loadNotifications(force ? { force: true } : undefined);
        };
        if (document.visibilityState === "visible") {
            load(true);
        }
        return startPageActivityPolling({
            intervalMs: 60_000,
            idleTimeoutMs: 10 * 60_000,
            immediate: false,
            onTick: () => load(false),
        });
    }, [businessEnabled, user?.id, team?.id]);

    // 顶部横幅对未登录用户同样可见：仅在页面可见且未挂机时每 3 分钟轮询，切回或恢复交互时刷新。
    useEffect(() => {
        const load = (force = false) => {
            void useNotificationStore.getState().loadBanners(force ? { force: true } : undefined);
        };
        if (document.visibilityState === "visible") {
            load(true);
        }
        return startPageActivityPolling({
            intervalMs: 180_000,
            idleTimeoutMs: 10 * 60_000,
            immediate: false,
            onTick: () => load(false),
        });
    }, [user?.id, team?.id]);

    return <>{children}</>;
}
