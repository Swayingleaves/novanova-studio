"use client";

import { useEffect, useMemo, useState } from "react";
import { App } from "antd";

import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTranslation } from "@/features/locale/use-translation";
import {
    AnnouncementStageModal,
    type AnnouncementSecondaryAction,
} from "@/features/notification/components/announcement-stage-modal";
import { applyAnnouncementTargetModel } from "@/features/notification/lib/announcement-action";
import {
    clampAnnouncementIndex,
    formatLocalDayKey,
    markAnnouncementSessionDismissed,
    markAnnouncementSuppressedToday,
    readDailySuppressedMap,
    readSessionDismissedIds,
    resolveAnnouncementActionLabel,
    selectPopupAnnouncements,
} from "@/features/notification/lib/announcement-popup-policy";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import type { SystemNotification } from "@/services/api/server-content";
import { usePathname, useRouter } from "@/shared/lib/team-navigation";

export type AnnouncementPopupPreviewModalProps = {
    notification: SystemNotification | null;
    onClose: () => void;
    onTryAction?: (notification: SystemNotification) => void;
};

/**
 * 后台消息管理专用：以与用户端完全一致的居中舞台式弹窗预览单条公告效果。
 */
export function AnnouncementPopupPreviewModal({
    notification,
    onClose,
    onTryAction,
}: AnnouncementPopupPreviewModalProps) {
    const translate = useTranslation();
    if (!notification) return null;

    const targetPath = notification.targetPath?.trim() || "";
    const hasTarget = Boolean(targetPath);
    const actionLabel = resolveAnnouncementActionLabel(notification);

    const handleTry = (item: SystemNotification) => {
        if (!targetPath) return;
        onTryAction?.(item);
    };

    const secondaryActions: AnnouncementSecondaryAction[] = [
        {
            key: "today",
            label: translate("notification.suppressToday"),
            onClick: onClose,
        },
        ...(hasTarget
            ? [
                  {
                      key: "dismiss",
                      label: translate("notification.dismissForever"),
                      onClick: onClose,
                  },
              ]
            : []),
    ];

    return (
        <AnnouncementStageModal
            items={[notification]}
            maskClosable
            onClose={onClose}
            primaryLabel={hasTarget ? actionLabel : translate("notification.gotIt")}
            onPrimaryAction={hasTarget ? handleTry : onClose}
            onPosterClick={hasTarget ? handleTry : undefined}
            secondaryActions={secondaryActions}
        />
    );
}

/**
 * 全局居中系统公告弹窗：
 * - 用户登录后拉取未读公告，按发布时间倒序合并在一个居中弹窗内翻页展示；
 * - 有跳转路径时主按钮为引导跳转，无跳转路径时主按钮为「我知道了」（标记永久已读）；
 * - 外部静默栏提供「今日不再提示」「不再提示」「全部不再提示」（按条件展示）；
 * - 点击右上角关闭仅当前会话静默，退出重新登录或管理员发布新公告时会再次提醒。
 */
export function AnnouncementPopupModal() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const pathname = usePathname();
    const router = useRouter();
    const user = useUserStore((state) => state.user);
    const showAuthModal = useUserStore((state) => state.showAuthModal);
    const notifications = useNotificationStore((state) => state.notifications);
    const loaded = useNotificationStore((state) => state.loaded);
    const markRead = useNotificationStore((state) => state.markRead);
    const markAllRead = useNotificationStore((state) => state.markAllRead);

    const [revision, setRevision] = useState(0);
    const [activeIndex, setActiveIndex] = useState(0);
    const [pendingAction, setPendingAction] = useState<"dismiss" | "today" | "all" | null>(null);

    // 切回页面时仅更新本地修订号，以便跨日重算「今日不再提示」状态，数据拉取由 ClientRootInit 统一调度。
    useEffect(() => {
        if (!user?.id) return;
        const refreshOnVisible = () => {
            if (document.visibilityState !== "visible") return;
            setRevision((value) => value + 1);
        };
        document.addEventListener("visibilitychange", refreshOnVisible);
        return () => {
            document.removeEventListener("visibilitychange", refreshOnVisible);
        };
    }, [user?.id]);

    const userIdKey = user?.id != null ? String(user.id) : "";
    const isAdminRoute = pathname.startsWith("/admin/") || pathname === "/admin";
    const shouldBlockPopup =
        !userIdKey ||
        !loaded ||
        showAuthModal ||
        isAdminRoute ||
        user?.welcomeRead === false ||
        Boolean(user?.emailBindingRequired) ||
        Boolean(user?.passwordChangeRequired);

    const popupItems = useMemo(() => {
        if (shouldBlockPopup || !userIdKey) return [];
        const todayKey = formatLocalDayKey();
        return selectPopupAnnouncements(notifications, {
            todayKey,
            sessionDismissedIds: readSessionDismissedIds(userIdKey),
            dailySuppressedMap: readDailySuppressedMap(userIdKey, todayKey),
        });
    }, [notifications, revision, shouldBlockPopup, userIdKey]);

    const safeIndex = clampAnnouncementIndex(activeIndex, popupItems.length);
    useEffect(() => {
        setActiveIndex((current) => clampAnnouncementIndex(current, popupItems.length));
    }, [popupItems.length]);

    const currentItem = popupItems[safeIndex] ?? null;
    if (!currentItem || !userIdKey) return null;

    const targetPath = currentItem.targetPath?.trim() || "";
    const hasTarget = Boolean(targetPath);
    const actionLabel = resolveAnnouncementActionLabel(currentItem);
    const isBusy = pendingAction !== null;

    const handleCloseOnce = () => {
        markAnnouncementSessionDismissed(
            userIdKey,
            popupItems.map((item) => item.id),
        );
        setRevision((value) => value + 1);
    };

    const handleTryAction = (item: SystemNotification) => {
        const path = item.targetPath?.trim() || "";
        if (!path) return;
        applyAnnouncementTargetModel(item.targetModel, path);
        markAnnouncementSessionDismissed(userIdKey, [item.id]);
        void markRead(item.id);
        setRevision((value) => value + 1);
        router.push(path);
    };

    const handleSuppressToday = () => {
        setPendingAction("today");
        markAnnouncementSuppressedToday(userIdKey, [currentItem.id]);
        setRevision((value) => value + 1);
        setPendingAction(null);
    };

    const handleDismissForever = async (item: SystemNotification = currentItem) => {
        setPendingAction("dismiss");
        const succeeded = await markRead(item.id);
        setPendingAction(null);
        if (!succeeded) {
            message.error(translate("notification.failedToMarkAnnouncementReadTryLater"));
            return;
        }
        setRevision((value) => value + 1);
    };

    const handleDismissAllForever = async () => {
        setPendingAction("all");
        const succeeded = await markAllRead();
        setPendingAction(null);
        if (!succeeded) {
            message.error(translate("notification.failedToMarkAllAnnouncementsRead"));
            return;
        }
        setRevision((value) => value + 1);
    };

    const secondaryActions: AnnouncementSecondaryAction[] = [
        {
            key: "today",
            label: translate("notification.suppressToday"),
            disabled: isBusy,
            loading: pendingAction === "today",
            onClick: handleSuppressToday,
        },
        ...(hasTarget
            ? [
                  {
                      key: "dismiss",
                      label: translate("notification.dismissForever"),
                      disabled: isBusy,
                      loading: pendingAction === "dismiss",
                      onClick: () => void handleDismissForever(currentItem),
                  },
              ]
            : []),
        ...(popupItems.length > 1
            ? [
                  {
                      key: "all",
                      label: translate("notification.dismissAllForever"),
                      disabled: isBusy,
                      loading: pendingAction === "all",
                      onClick: () => void handleDismissAllForever(),
                  },
              ]
            : []),
    ];

    return (
        <AnnouncementStageModal
            items={popupItems}
            activeIndex={safeIndex}
            onActiveIndexChange={setActiveIndex}
            maskClosable={false}
            disableClose={isBusy}
            showUnreadBadge
            onClose={handleCloseOnce}
            primaryLabel={hasTarget ? actionLabel : translate("notification.gotIt")}
            primaryDisabled={hasTarget ? isBusy : pendingAction === "today" || pendingAction === "all"}
            primaryLoading={!hasTarget && pendingAction === "dismiss"}
            onPrimaryAction={hasTarget ? handleTryAction : (item) => void handleDismissForever(item)}
            onPosterClick={hasTarget ? handleTryAction : undefined}
            secondaryActions={secondaryActions}
        />
    );
}
