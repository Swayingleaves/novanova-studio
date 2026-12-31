"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";

import { useUserStore } from "@/features/auth/stores/use-user-store";
import {
    applyAnnouncementTargetModel,
    BANNER_RECHARGE_PATH,
    resolveBannerActionLabel,
} from "@/features/notification/lib/announcement-action";
import {
    computeCountdownParts,
    markBannerSessionDismissed,
    readSessionDismissedBannerIds,
    selectActiveTopBanner,
} from "@/features/notification/lib/top-banner-policy";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import type { SystemNotification } from "@/services/api/server-content";
import { usePathname, useRouter } from "@/shared/lib/team-navigation";

type NotificationBannerBarProps = {
    banner: SystemNotification;
    onAction: (banner: SystemNotification) => void;
    onClose?: () => void;
};

/**
 * 顶部通栏横幅纯展示条，供用户端全局顶部横幅与管理后台预览共用。
 */
export function NotificationBannerBar({ banner, onAction, onClose }: NotificationBannerBarProps) {
    const [nowMs, setNowMs] = useState(() => Date.now());
    const countdown = useMemo(
        () => computeCountdownParts(banner.countdownEndAt, nowMs),
        [banner.countdownEndAt, nowMs],
    );

    useEffect(() => {
        if (!banner.countdownEndAt) return;
        setNowMs(Date.now());
        const timer = window.setInterval(() => {
            setNowMs(Date.now());
        }, 1000);
        return () => window.clearInterval(timer);
    }, [banner.countdownEndAt]);

    const actionLabel = resolveBannerActionLabel(banner);

    return (
        <div
            role="region"
            aria-label="顶部活动横幅通知"
            className="studio-top-banner relative z-50 flex min-h-10 w-full shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-1.5 text-[var(--studio-ink)] sm:px-4"
        >
            <span className="hidden size-7 shrink-0 sm:inline-block" aria-hidden="true" />
            <button
                type="button"
                onClick={() => onAction(banner)}
                className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]"
            >
                {countdown ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums" aria-label="活动倒计时">
                        {[countdown.days, countdown.hours, countdown.minutes, countdown.seconds].map((unit, index) => (
                            <span key={index} className="inline-flex items-center gap-1">
                                {index > 0 ? <span className="text-[var(--studio-muted)]">:</span> : null}
                                <span className="inline-flex min-w-6 items-center justify-center rounded-[4px] border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] px-1.5 py-0.5 text-xs! text-[var(--studio-ink)]!">
                                    {unit}
                                </span>
                            </span>
                        ))}
                    </span>
                ) : null}
                <span className="truncate text-xs! font-medium text-[var(--studio-ink)]! sm:text-sm!">
                    {banner.title}
                </span>
                <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--studio-action)] px-3 py-0.5 text-xs! font-semibold text-[var(--studio-action-foreground)]! transition hover:bg-[var(--studio-action-hover)]">
                    {actionLabel}
                </span>
            </button>
            {onClose ? (
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="关闭横幅通知"
                    title="关闭"
                    className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--studio-muted)]! transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                >
                    <X className="size-4" />
                </button>
            ) : (
                <span className="hidden size-7 shrink-0 sm:inline-block" aria-hidden="true" />
            )}
        </div>
    );
}

/**
 * 全局顶部横幅容器：在所有非管理后台页面顶部展示最新已发布横幅，支持未登录访问、试用模型预选跳转与积分充值跳转。
 */
export function TopNotificationBanner() {
    const pathname = usePathname();
    const router = useRouter();
    const userId = useUserStore((state) => state.user?.id);
    const team = useTeamStore((state) => state.team);
    const banners = useNotificationStore((state) => state.banners);
    const [dismissRevision, setDismissRevision] = useState(0);

    const isAdminRoute = pathname.startsWith("/admin/") || pathname === "/admin";
    const scopeKey = userId != null ? String(userId) : "guest";

    const activeBanner = useMemo(() => {
        if (isAdminRoute) return null;
        return selectActiveTopBanner(banners, {
            isTeam: Boolean(team),
            dismissedIds: readSessionDismissedBannerIds(scopeKey),
        });
    }, [banners, dismissRevision, isAdminRoute, scopeKey, team]);

    if (!activeBanner) return null;

    const handleAction = (banner: SystemNotification) => {
        if (banner.bannerActionType === "recharge") {
            router.push(BANNER_RECHARGE_PATH);
            return;
        }
        const targetPath = banner.targetPath?.trim();
        if (!targetPath) return;
        applyAnnouncementTargetModel(banner.targetModel, targetPath);
        router.push(targetPath);
    };

    const handleClose = () => {
        markBannerSessionDismissed(scopeKey, activeBanner.id);
        setDismissRevision((value) => value + 1);
    };

    return <NotificationBannerBar banner={activeBanner} onAction={handleAction} onClose={handleClose} />;
}
