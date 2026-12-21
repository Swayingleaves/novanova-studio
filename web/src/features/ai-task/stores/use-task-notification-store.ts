"use client";

import { create } from "zustand";

import {
    getBrowserNotificationPermission,
    readTaskNotificationSettings,
    requestBrowserNotificationPermission,
    writeTaskNotificationSettings,
    type BrowserNotificationPermissionState,
    type TaskCompletionNotificationSettings,
} from "../lib/task-completion-notification";

type TaskNotificationStore = {
    /** 当前账号的提示音与浏览器桌面通知本地设置。 */
    settings: TaskCompletionNotificationSettings;
    /** 当前浏览器桌面通知授权状态。 */
    permission: BrowserNotificationPermissionState;
    /** 按当前登录账号与浏览器状态重新同步。 */
    refresh: () => void;
    /** 切换完成提示音开关。 */
    setSoundEnabled: (enabled: boolean) => void;
    /** 切换浏览器桌面通知开关。 */
    setBrowserNotificationEnabled: (enabled: boolean) => void;
    /** 主动请求浏览器桌面通知权限。 */
    requestPermission: () => Promise<BrowserNotificationPermissionState>;
};

export const useTaskNotificationStore = create<TaskNotificationStore>((set) => ({
    settings: readTaskNotificationSettings(),
    permission: getBrowserNotificationPermission(),
    refresh: () => set({
        settings: readTaskNotificationSettings(),
        permission: getBrowserNotificationPermission(),
    }),
    setSoundEnabled: (soundEnabled) => {
        const next: TaskCompletionNotificationSettings = {
            ...readTaskNotificationSettings(),
            soundEnabled,
        };
        writeTaskNotificationSettings(next);
        set({ settings: next });
    },
    setBrowserNotificationEnabled: (browserNotificationEnabled) => {
        const next: TaskCompletionNotificationSettings = {
            ...readTaskNotificationSettings(),
            browserNotificationEnabled,
        };
        writeTaskNotificationSettings(next);
        set({ settings: next });
    },
    requestPermission: async () => {
        const permission = await requestBrowserNotificationPermission({ automatic: false });
        set({
            permission,
            settings: readTaskNotificationSettings(),
        });
        return permission;
    },
}));
