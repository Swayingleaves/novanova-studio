"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, createLucideIcon } from "lucide-react";
import Link from "@/shared/lib/team-navigation";
import { usePathname } from "@/shared/lib/team-navigation";
import { Popover, Tooltip } from "antd";

import { LanguageMenu } from "@/features/locale/components/language-menu";
import { SidebarInstallEntry } from "@/features/pwa/components/sidebar-install-entry";
import { ThemePreferenceMenu } from "@/features/theme/components/theme-preference-menu";
import { navigationTools, type NavigationToolSlug } from "@/shared/constants/navigation-tools";
import { resolveVisibleNavigationTools, type ResolvedNavigationTool } from "@/features/navigation-menu/lib/navigation-menu-config";
import { useNavigationMenuStore } from "@/features/navigation-menu/stores/use-navigation-menu-store";
import { canManageCurrentSpace, useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { cn } from "@/shared/lib/utils";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import { NotificationDetailModal } from "@/features/notification/components/notification-detail-modal";
import { InvitationNotificationItem } from "@/features/notification/components/invitation-notification-item";
import { listMyTeams } from "@/services/api/team";
import { useTeamSwitcherStore } from "@/features/team/stores/use-team-switcher-store";
import { useSpaceBrand } from "@/features/team/use-space-brand";

/** Lucide 官方 user-round-group 图标（ISC 许可），沿用图标库的尺寸与主题能力。 */
const UserRoundGroup = createLucideIcon("UserRoundGroup", [
    ["path", { d: "M17 21a5 5 0 00-10 0", key: "center-body" }],
    ["path", { d: "M22 10.5a3.5 3.5 0 00-5.507-2.868", key: "right-body" }],
    ["path", { d: "M7.507 7.632A3.5 3.5 0 002 10.5", key: "left-body" }],
    ["circle", { cx: "12", cy: "13", r: "3", key: "center-head" }],
    ["circle", { cx: "18.5", cy: "4.5", r: "2.5", key: "right-head" }],
    ["circle", { cx: "5.5", cy: "4.5", r: "2.5", key: "left-head" }],
]);

export function AppSidebar() {
    const translate = useTranslation();
    const brand = useSpaceBrand();
    const pathname = usePathname();
    const user = useUserStore((state) => state.user);
    const team = useTeamStore((state) => state.team);
    const menuConfigs = useNavigationMenuStore((state) => state.configs);
    const menuLoaded = useNavigationMenuStore((state) => state.loaded);
    const myTeams = useQuery({ queryKey: ["myTeams", user?.id], queryFn: listMyTeams, enabled: Boolean(user && user.role !== "admin") });
    const { notifications, invitations, unreadCount, loadNotifications } = useNotificationStore();
    const [detailNotification, setDetailNotification] = useState<(typeof notifications)[number] | null>(null);
    const teamSwitcherOpen = useTeamSwitcherStore((state) => state.open);

    useEffect(() => {
        if (user) void loadNotifications();
    }, [user, loadNotifications]);

    useEffect(() => {
        void useNavigationMenuStore.getState().refresh();
        const reload = () => {
            if (document.visibilityState !== "hidden") void useNavigationMenuStore.getState().refresh();
        };
        window.addEventListener("focus", reload);
        document.addEventListener("visibilitychange", reload);
        return () => {
            window.removeEventListener("focus", reload);
            document.removeEventListener("visibilitychange", reload);
        };
    }, []);

    const pathSlug = pathname.split("/").filter(Boolean).slice(0, 2).join("/");
    const slug = pathSlug.startsWith("admin/") ? pathSlug : pathname.split("/").filter(Boolean)[0];

    const visibleTools = resolveVisibleNavigationTools(menuConfigs, canManageCurrentSpace());
    const activeSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : undefined;
    const showTeamSwitcher = Boolean(user && user.role !== "admin" && myTeams.data?.length);

    const renderNavItem = (tool: ResolvedNavigationTool) => {
        const Icon = tool.icon;
        const active = tool.slug === activeSlug;
        const label = tool.displayName || translate(tool.labelKey);

        return (
            <Link key={tool.slug} href={`/${tool.slug}`} className={cn("sidebar-rail-item", active ? "sidebar-rail-item-active" : "sidebar-rail-item-inactive")} aria-current={active ? "page" : undefined}>
                <span className="sidebar-rail-icon">
                    <Icon className="size-5" />
                </span>
                <span className="sidebar-rail-label">{label}</span>
                {tool.badgeText ? (
                    <span
                        className="new-badge right-0.5 top-0.5 max-w-[44px] truncate"
                        style={!active && tool.badgeColor ? { color: tool.badgeColor } : undefined}
                        title={tool.badgeText}
                    >
                        {tool.badgeText}
                    </span>
                ) : null}
            </Link>
        );
    };

    const notificationContent = (
        <div className="w-72">
            <div className="border-b border-[var(--studio-line)] px-3 py-2 text-sm font-semibold text-[var(--studio-ink)]">{translate("appShell.announcements")}</div>
            <div className="max-h-72 overflow-y-auto">
                {invitations.length || notifications.length ? (
                    <>
                        {invitations.map((invitation) => (
                            <InvitationNotificationItem key={invitation.id} invitation={invitation} compact />
                        ))}
                        {notifications.map((notification) => (
                            <button
                                key={notification.id}
                                type="button"
                                className={cn("block w-full border-b border-[var(--studio-line)] px-3 py-2.5 text-left transition hover:bg-[var(--studio-surface-hover)]", !notification.read && "bg-[var(--studio-primary-soft)]")}
                                onClick={() => {
                                    setDetailNotification(notification);
                                }}
                            >
                                <span className="flex items-start justify-between gap-2">
                                    <span className="line-clamp-1 text-sm font-medium text-[var(--studio-ink)]">
                                        {notification.title?.trim() || (notification.imageUrl ? "图片公告" : translate("notification.announcementDetails"))}
                                    </span>
                                    {!notification.read ? <span className="mt-1 size-1.5 shrink-0 rounded-full bg-[var(--studio-primary)]" /> : null}
                                </span>
                                {notification.content ? (
                                    <span className="mt-1 line-clamp-2 text-xs leading-5 text-[var(--studio-muted)]">{notification.content}</span>
                                ) : notification.imageUrl ? (
                                    <span className="mt-1 block text-xs text-[var(--studio-faint)]">[图片]</span>
                                ) : null}
                            </button>
                        ))}
                    </>
                ) : (
                    <div className="px-3 py-8 text-center text-xs text-[var(--studio-faint)]">{translate("appShell.noAnnouncements")}</div>
                )}
            </div>
        </div>
    );

    return (
        <>
            <NotificationDetailModal notification={detailNotification} onClose={() => setDetailNotification(null)} />
            <aside className={cn("studio-sidebar-rail flex h-full shrink-0 flex-col", translate.locale === "en" ? "w-28" : "w-[88px]")}>
                <div className="flex h-[72px] shrink-0 items-center justify-center border-b border-[var(--studio-line)]">
                    <Tooltip title={brand.name} placement="right">
                        <Link href="/" className="sidebar-brand-mark" aria-label={translate("appShell.brandHome", { name: brand.name })}>
                            <img src={brand.logoUrl} alt="" aria-hidden="true" className="size-10 object-contain" />
                        </Link>
                    </Tooltip>
                </div>

                <nav data-tour="sidebar-nav" className="hide-scrollbar flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto px-2 pb-3">{menuLoaded ? visibleTools.map(renderNavItem) : null}</nav>

                <div data-tour="sidebar-actions" className="flex shrink-0 flex-col items-center gap-2 border-t border-[var(--studio-line)] px-2 py-2">
                    <Tooltip title={translate("appShell.announcements")} placement="right">
                        {user ? (
                            <Popover
                                placement="rightBottom"
                                content={notificationContent}
                                trigger="click"
                                arrow={false}
                                onOpenChange={(open) => {
                                    if (open) void loadNotifications();
                                }}
                            >
                                <button type="button" className="sidebar-rail-action sidebar-rail-action-emphasis relative" aria-label={translate("appShell.announcements_069c0e")}>
                                    <Bell className="size-4.5" />
                                    {unreadCount ? <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-[var(--studio-primary)]" /> : null}
                                </button>
                            </Popover>
                        ) : (
                            <button type="button" className="sidebar-rail-action sidebar-rail-action-emphasis relative" onClick={() => useUserStore.getState().openAuthModal()} aria-label={translate("appShell.announcements_069c0e")}>
                                <Bell className="size-4.5" />
                            </button>
                        )}
                    </Tooltip>
                    <SidebarInstallEntry />
                    <LanguageMenu />
                    {showTeamSwitcher ? (
                        <Tooltip title="切换团队" placement="right">
                            <button type="button" className="sidebar-rail-action" onClick={() => useTeamSwitcherStore.setState({ open: true, loginTarget: "", switchingTo: "" })} aria-label="切换团队" aria-haspopup="dialog" aria-expanded={teamSwitcherOpen}>
                                <UserRoundGroup className="size-4.5" />
                            </button>
                        </Tooltip>
                    ) : null}
                    <ThemePreferenceMenu />
                </div>
            </aside>
        </>
    );
}
