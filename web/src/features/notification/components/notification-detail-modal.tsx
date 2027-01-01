"use client";

import { useEffect, useState } from "react";
import { App } from "antd";

import { useTranslation } from "@/features/locale/use-translation";
import {
    AnnouncementStageModal,
    type AnnouncementSecondaryAction,
} from "@/features/notification/components/announcement-stage-modal";
import { applyAnnouncementTargetModel } from "@/features/notification/lib/announcement-action";
import { resolveAnnouncementActionLabel } from "@/features/notification/lib/announcement-popup-policy";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import type { SystemNotification } from "@/services/api/server-content";
import { useRouter } from "@/shared/lib/team-navigation";

type NotificationDetailModalProps = {
    notification: SystemNotification | null;
    onClose: () => void;
};

/**
 * 渲染与全局公告视觉统一的系统通知详情弹窗。
 *
 * @param props 当前通知与关闭回调
 * @return 通知详情弹窗
 */
export function NotificationDetailModal({ notification, onClose }: NotificationDetailModalProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const router = useRouter();
    const hasOtherUnreadAnnouncements = useNotificationStore((state) =>
        state.notifications.some((item) => !item.read && item.id !== notification?.id),
    );
    const markRead = useNotificationStore((state) => state.markRead);
    const markAllRead = useNotificationStore((state) => state.markAllRead);
    const [pendingAction, setPendingAction] = useState<"current" | "all" | null>(null);

    useEffect(() => {
        setPendingAction(null);
    }, [notification?.id]);

    if (!notification) return null;

    const targetPath = notification.targetPath?.trim() || "";
    const hasTarget = Boolean(targetPath);
    const actionLabel = resolveAnnouncementActionLabel(notification);
    const isRead = Boolean(notification.read);
    const isBusy = pendingAction !== null;

    const handleMarkCurrentRead = async () => {
        setPendingAction("current");
        const succeeded = await markRead(notification.id);
        setPendingAction(null);
        if (succeeded) {
            onClose();
            return;
        }
        message.error(translate("notification.failedToMarkAnnouncementReadTryLater"));
    };

    const handleMarkAllRead = async () => {
        setPendingAction("all");
        const succeeded = await markAllRead();
        setPendingAction(null);
        if (succeeded) {
            onClose();
            return;
        }
        message.error(translate("notification.failedToMarkAllAnnouncementsRead"));
    };

    const handleTryAction = (item: SystemNotification) => {
        const path = item.targetPath?.trim() || "";
        if (!path) return;
        applyAnnouncementTargetModel(item.targetModel, path);
        if (!item.read) void markRead(item.id);
        onClose();
        router.push(path);
    };

    const secondaryActions: AnnouncementSecondaryAction[] = hasTarget
        ? [
              ...(!isRead
                  ? [
                        {
                            key: "current",
                            label: translate("notification.iHaveRead"),
                            disabled: isBusy,
                            loading: pendingAction === "current",
                            onClick: () => void handleMarkCurrentRead(),
                        },
                    ]
                  : []),
              ...(hasOtherUnreadAnnouncements
                  ? [
                        {
                            key: "all",
                            label: translate("notification.markAllRead"),
                            disabled: isBusy,
                            loading: pendingAction === "all",
                            onClick: () => void handleMarkAllRead(),
                        },
                    ]
                  : []),
          ]
        : hasOtherUnreadAnnouncements
          ? [
                {
                    key: "all",
                    label: translate("notification.markAllRead"),
                    disabled: isBusy,
                    loading: pendingAction === "all",
                    onClick: () => void handleMarkAllRead(),
                },
            ]
          : [];

    const primaryLabel = hasTarget
        ? actionLabel
        : isRead
          ? translate("notification.gotIt")
          : translate("notification.iHaveRead");

    const handlePrimaryAction = hasTarget
        ? handleTryAction
        : () => {
              if (isRead) {
                  onClose();
                  return;
              }
              void handleMarkCurrentRead();
          };

    return (
        <AnnouncementStageModal
            items={[notification]}
            maskClosable
            showTimestamp
            disableClose={isBusy}
            onClose={onClose}
            primaryLabel={primaryLabel}
            primaryDisabled={hasTarget ? isBusy : pendingAction === "all"}
            primaryLoading={!hasTarget && !isRead && pendingAction === "current"}
            onPrimaryAction={handlePrimaryAction}
            onPosterClick={hasTarget ? handleTryAction : undefined}
            secondaryActions={secondaryActions}
        />
    );
}
