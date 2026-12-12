"use client";

import { create } from "zustand";

import {
    createDeduplicatedLoader,
    type DeduplicatedLoadOptions,
} from "@/shared/lib/page-activity-polling";
import {
    listMyNotifications,
    listPublishedBanners,
    markAllNotificationsRead,
    markNotificationRead,
    type SystemNotification,
} from "@/services/api/server";
import { listMyInvitations, type TeamInvitation } from "@/services/api/team";

export type NotificationLoadOptions = DeduplicatedLoadOptions;

const NOTIFICATION_COOLDOWN_MS = 8_000;

type NotificationStore = {
    notifications: SystemNotification[];
    /** 顶部横幅通知（公开接口拉取，独立于公告未读状态）。 */
    banners: SystemNotification[];
    /** 待接受团队邀请，直接复用邀请接口，不单独落通知表。 */
    invitations: TeamInvitation[];
    unreadCount: number;
    loaded: boolean;
    bannersLoaded: boolean;
    loadNotifications: (options?: NotificationLoadOptions) => Promise<void>;
    loadBanners: (options?: NotificationLoadOptions) => Promise<void>;
    markRead: (notificationId: number) => Promise<boolean>;
    markAllRead: () => Promise<boolean>;
};

/** 邀请只能靠接受或撤销消解，不随「全部已读」消失。 */
const unreadTotal = (notifications: SystemNotification[], invitations: TeamInvitation[]) =>
    notifications.filter((notification) => !notification.read).length + invitations.length;

export const useNotificationStore = create<NotificationStore>()((set, get) => {
    const loadNotificationsDeduplicated = createDeduplicatedLoader(async () => {
        // 两类数据各自兜底：某一项失败时保留上一次结果，避免轮询抖动把角标清零。
        const [notifications, invitations] = await Promise.all([
            listMyNotifications().then((result) => result.notifications || []).catch(() => get().notifications),
            listMyInvitations().catch(() => get().invitations),
        ]);
        set({ notifications, invitations, unreadCount: unreadTotal(notifications, invitations), loaded: true });
    }, NOTIFICATION_COOLDOWN_MS);

    const loadBannersDeduplicated = createDeduplicatedLoader(async () => {
        const banners = await listPublishedBanners()
            .then((result) => result.notifications || [])
            .catch(() => get().banners);
        set({ banners, bannersLoaded: true });
    }, NOTIFICATION_COOLDOWN_MS);

    return {
        notifications: [],
        banners: [],
        invitations: [],
        unreadCount: 0,
        loaded: false,
        bannersLoaded: false,
        loadNotifications: async (options) => {
            await loadNotificationsDeduplicated(options);
        },
        loadBanners: async (options) => {
            await loadBannersDeduplicated(options);
        },
        markRead: async (notificationId: number) => {
            try {
                await markNotificationRead(notificationId);
                const notifications = get().notifications.map((notification) => (notification.id === notificationId ? { ...notification, read: true } : notification));
                set({ notifications, unreadCount: unreadTotal(notifications, get().invitations) });
                return true;
            } catch {
                return false;
            }
        },
        markAllRead: async () => {
            try {
                await markAllNotificationsRead();
                const notifications = get().notifications.map((notification) => ({ ...notification, read: true }));
                set({ notifications, unreadCount: unreadTotal(notifications, get().invitations) });
                return true;
            } catch {
                return false;
            }
        },
    };
});
