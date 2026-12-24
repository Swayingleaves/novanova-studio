"use client";
import { SharedWorkList } from "@/features/shared-work/components/shared-work-list";
import { listTeams } from "@/services/api/team";

import { creditAmount, creditText } from "@/shared/lib/credit-amounts";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { currentLanguageTag } from "@/features/locale/translate";

import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { type Key, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import dayjs, { type Dayjs } from "dayjs";
import { useQuery } from "@tanstack/react-query";
import { Alert, App, Button, Checkbox, DatePicker, Drawer, Dropdown, Empty, Form, Grid, Image as AntdImage, Input, InputNumber, Modal, Pagination, Segmented, Select, Skeleton, Space, Table, Tabs, Tag, Tooltip } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Activity, Bell, BookText, Check, ChevronDown, ClipboardCheck, Coins, Edit, Flame, HardDrive, Image as ImageIcon, LayoutTemplate, Mail, Menu as MenuIcon, Palette, PanelLeft, Plus, Power, Search, Send, Settings2, ShieldBan, ShieldCheck, Sparkles, Tags, Ticket, Trash2, Upload, UserRound, UsersRound, Video, Wallet, X } from "lucide-react";

import {
    adjustServerUserCredits,
    getServerUserStatistics,
    getServerUserTrend,
    unlockServerUserPassword,
    listServerUsers,
    updateServerUserRole,
    updateServerUserStatus,
    updateServerUserRemark,
    adminCreateUser,
    listAdminNotifications,
    createAdminNotification,
    publishAdminNotification,
    deleteAdminNotification,
    updateAdminNotification,
    listAdminPrompts,
    createAdminPrompt,
    updateAdminPrompt,
    updateAdminPromptStatus,
    deleteAdminPrompts,
    listAdminGenerationStyles,
    readAdminGenerationStyleCover,
    replaceAdminGenerationStyleCover,
    createAdminGenerationStyle,
    updateAdminGenerationStyle,
    updateAdminGenerationStyleStatus,
    deleteAdminGenerationStyles,
    listAdminSkills,
    createAdminSkill,
    updateAdminSkill,
    updateAdminSkillStatus,
    deleteAdminSkills,
    reviewAdminSkill,
    listAdminHomepageShowcases,
    createAdminHomepageShowcase,
    updateAdminHomepageShowcase,
    updateAdminHomepageShowcaseStatus,
    deleteAdminHomepageShowcases,
    getAdminCreditOverview,
    listAdminCreditTransactions,
    type HomepageShowcase,
    type ServerAdminCreditTransaction,
    type ServerCreditDirection,
    type ServerCreditSource,
    type ServerPrompt,
    type ServerGenerationStyle,
    type ServerSkill,
    type SkillReviewStatus,
    type BannerActionType,
    type NotificationType,
    type SystemNotification,
} from "@/services/api/server";
import { canManageCurrentSpace, useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore, type ServerUserProfile, type ServerUserRole } from "@/features/auth/stores/use-user-store";
import { getHomepageTargetPath } from "@/features/homepage/api/homepage-showcases";
import { AssetPickerModal, type InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import {
    ANNOUNCEMENT_TARGET_PAGE_OPTIONS,
    announcementTargetCapability,
    BANNER_RECHARGE_PATH,
    resolveBannerActionLabel,
} from "@/features/notification/lib/announcement-action";
import { AnnouncementPopupPreviewModal } from "@/features/notification/components/announcement-popup-modal";
import { NotificationBannerBar } from "@/features/notification/components/top-notification-banner";
import { useNotificationStore } from "@/features/notification/stores/use-notification-store";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionLabel, selectableModelsByCapability, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { adminCreditFilterKey, adminCreditUserLabel } from "./admin-credit-utils";
import { AdminUserLabel } from "./components/admin-user-label";
import { UserDetailModal } from "./components/user-detail-modal";
import { TeamContentScope } from "./components/team-content-scope";
import { TeamManagement, CurrentTeamManagement } from "./components/team-management";
import { ModelConfigTextArea } from "./components/model-config-textarea";
import { SkillPromptLabel } from "@/features/skill-market/components/skill-prompt-help";
import { SkillMarkdownImportModal } from "@/features/skill-market/components/skill-markdown-import-modal";
import type { SkillMode, SkillType } from "@/services/api/server";
import { SKILL_PROMPT_ACTIONS } from "@/features/skill-market/lib/skill-prompt-actions";
import { SystemConfiguration, type ConfigurationTabKey, type SystemConfigurationHandle } from "./components/system-configuration";
import { EcommerceManagement } from "./components/ecommerce-management";
import { ViralCloneManagement } from "./components/viral-clone-management";
import { NavigationMenuManagement } from "./components/navigation-menu-management";
import { CreationComposerManagement } from "./components/creation-composer-management";
import { HomepageGreetingManagement } from "./components/homepage-greeting-management";
import { ComposerEffectManagement } from "./components/composer-effect-management";
import { CommunityConfigTab, ExternalLinkConfigTab, HeaderFooterConfigTab } from "./components/interface-settings-tabs";
import { OAuthClientManagement } from "./components/oauth-client-management";
import { OAuthIntegrationManagement } from "./components/oauth-integration-management";
import { StandardOAuth2Management } from "./components/standard-oauth2-management";
import { ResetAccountPasswordModal } from "./components/reset-account-password-modal";
import { StorageBillingManagement } from "./components/storage-billing-management";
import { CreditCardManagement } from "./components/credit-card-management";
import { ApiLogsManagement } from "./components/api-logs-management";
import { IpBlacklistManagement } from "./components/ip-blacklist-management";
import { RevenueStatistics } from "./components/revenue-statistics";
import { EmailCampaignManagement } from "./components/email-campaign-management";
import { PaymentSettingsManagement } from "./components/payment-settings-management";
import { GenerationStyleCover, GenerationStylePreviewModal } from "@/features/generation/components/generation-style-picker";
import { readExternalGenerationStyleCover, uploadGenerationStyleCover } from "@/features/generation/lib/generation-style-cover-upload";
import { uploadImage } from "@/features/storage/services/image-storage";
import { createCreditDirectionOptions, createCreditSourceOptions, CREDIT_TRANSACTION_PAGE_SIZE, creditTransactionDetail, creditTransactionIcon, creditTransactionTypeLabel, formatCreditChange, formatCredits, formatCreditTime, normalizeGenerationDistribution, normalizeModelDistribution } from "@/app/(user)/credits/credit-page-utils";
import { TaskRecordPanel } from "@/app/(user)/credits/components/task-record-panel";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { cn } from "@/shared/lib/utils";

const PAGE_SIZE = 20;

const CreditChart = dynamic(() => import("@/app/(user)/credits/components/credit-chart").then((module) => module.CreditChart), {
    ssr: false,
    loading: () => <Skeleton active className="px-5 py-6" paragraph={{ rows: 7 }} />,
});

/** 用户增长趋势图依赖浏览器 API，按需加载避免影响首屏。 */
const UserTrendChart = dynamic(() => import("./components/user-trend-chart").then((module) => module.UserTrendChart), {
    ssr: false,
    loading: () => <Skeleton active className="px-5 py-6" paragraph={{ rows: 7 }} />,
});

type GenerationTypeFilter = "all" | "image" | "video" | "audio" | "text";
type TrendUnit = "day" | "month";
/** 积分统计页签：消耗统计与收入统计。 */
type CreditStatisticsTab = "usage" | "revenue";
/** 身份认证页签内部的标准渠道页签。 */
type IdentityAuthTabKey = "oauth" | "standardOAuth2" | "oauthClients";

/** 管理后台左侧菜单的二级菜单项：tab 为所属内容页签，sub 为页签内部的子页签。 */
type AdminMenuLeaf = { key: string; label: string; tab: string; sub?: string };
/** 管理后台左侧菜单的一级菜单项：带 leaves 时可折叠展开二级菜单，只带 tab 时直接切换内容。 */
type AdminMenuItem = { key: string; label: string; icon?: ReactNode; tab?: string; leaves?: AdminMenuLeaf[] };

export default function AdminSystemPage() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [activeTabKey, setActiveTabKey] = useState("users");
    const [configurationTabKey, setConfigurationTabKey] = useState<ConfigurationTabKey>("channels");
    const [identityAuthTabKey, setIdentityAuthTabKey] = useState<IdentityAuthTabKey>("oauth");
    const [expandedMenuKeys, setExpandedMenuKeys] = useState<string[]>([]);
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [pendingChannelLeaveTarget, setPendingChannelLeaveTarget] = useState<{ tab: string; sub?: string } | null>(null);
    const [savingChannelsBeforeLeave, setSavingChannelsBeforeLeave] = useState(false);
    const pageRef = useRef<HTMLElement>(null);
    const systemConfigRef = useRef<SystemConfigurationHandle>(null);
    const currentUser = useUserStore((state) => state.user);
    const isAdmin = canManageCurrentSpace();
    const team = useTeamStore((state) => state.team);

    if (!isAdmin) {
        return (
            <main className="studio-page h-full overflow-auto">
                <div className="mx-auto flex min-h-[420px] max-w-4xl flex-col items-center justify-center px-6 text-center">
                    <h1 className="studio-title text-2xl font-semibold">{translate("administration.administratorAccessRequired")}</h1>
                    <p className="studio-subtitle mt-3 text-sm">{translate("administration.thisAccountCannotAccessAdministration")}</p>
                </div>
            </main>
        );
    }

    // 左侧菜单：配置与用户偏好、创作定价是一级可折叠菜单，其余为一级菜单项；点击菜单同时切换内容区页签和页签内部的子页签。
    const menuItems: AdminMenuItem[] = [
        {
            key: "configuration",
            label: translate("appShell.configurationPreferences"),
            icon: <Settings2 className="size-4" />,
            leaves: [
                { key: "configuration:channels", label: translate("appShell.myChannels"), tab: "configuration", sub: "channels" },
                { key: "configuration:models", label: translate("appShell.myModels"), tab: "configuration", sub: "models" },
                { key: "configuration:credits", label: translate("appShell.creditSettings"), tab: "configuration", sub: "credits" },
                { key: "configuration:creditProducts", label: translate("credits.creditProducts"), tab: "configuration", sub: "creditProducts" },
                ...(!team ? [{ key: "configuration:imagePasses", label: "生图畅享卡", tab: "configuration", sub: "imagePasses" }] : []),
                { key: "configuration:invitationReward", label: translate("appShell.referralReward"), tab: "configuration", sub: "invitationReward" },
                { key: "configuration:checkIn", label: translate("appShell.checkInCredits"), tab: "configuration", sub: "checkIn" },
                { key: "configuration:firstPurchaseBonus", label: translate("appShell.firstPurchaseBonus"), tab: "configuration", sub: "firstPurchaseBonus" },
                { key: "configuration:objectStorage", label: translate("appShell.objectStorage_2caed1"), tab: "configuration", sub: "objectStorage" },
                ...(!team ? [{ key: "configuration:timeouts", label: translate("administration.timeoutSettings"), tab: "configuration", sub: "timeouts" }] : []),
                ...(!team ? [{ key: "configuration:modelStats", label: translate("administration.modelStatsSettings"), tab: "configuration", sub: "modelStats" }] : []),
                ...(!team ? [{ key: "configuration:videoExport", label: translate("administration.videoExportSettings"), tab: "configuration", sub: "videoExport" }] : []),
                ...(!team ? [{ key: "configuration:clientDownload", label: translate("administration.clientDownloadSettings"), tab: "configuration", sub: "clientDownload" }] : []),
                ...(!team ? [{ key: "configuration:creditStore", label: translate("administration.creditStoreConfig"), tab: "configuration", sub: "creditStore" }] : []),
            ],
        },
        ...(!team ? [{ key: "ecommerce", label: translate("common.ecommerce"), icon: <PanelLeft className="size-4" />, tab: "ecommerce" }] : []),
        ...(!team ? [{ key: "viralClone", label: translate("common.viralClone"), icon: <Flame className="size-4" />, tab: "viralClone" }] : []),
        ...(!team ? [{ key: "navigationMenus", label: translate("administration.interfaceManagement"), icon: <PanelLeft className="size-4" />, tab: "navigationMenus" }] : []),
        ...(!team ? [{ key: "identityAuth", label: translate("administration.identityAuthentication"), icon: <ShieldCheck className="size-4" />, leaves: [
            { key: "identityAuth:oauth", label: translate("administration.oauthIntegration"), tab: "identityAuth", sub: "oauth" },
            { key: "identityAuth:standardOAuth2", label: translate("administration.standardOAuth2"), tab: "identityAuth", sub: "standardOAuth2" },
            { key: "identityAuth:oauthClients", label: translate("administration.oauthClients"), tab: "identityAuth", sub: "oauthClients" },
        ] }] : []),
        { key: "team", label: "团队管理", icon: <UsersRound className="size-4" />, tab: team ? "team" : "teams" },
        ...(!team ? [{ key: "users", label: translate("administration.userManagement"), icon: <UserRound className="size-4" />, tab: "users" }] : []),
        ...(!team ? [{ key: "credits", label: translate("administration.creditDetails"), icon: <Coins className="size-4" />, tab: "credits" }] : []),
        ...(!team ? [{ key: "creditCards", label: translate("administration.redemptionCodes"), icon: <Ticket className="size-4" />, tab: "creditCards" }] : []),
        ...(!team ? [{ key: "emailCampaigns", label: "邮件群发", icon: <Mail className="size-4" />, tab: "emailCampaigns" }] : []),
        ...(!team ? [{ key: "paymentSettings", label: "支付配置", icon: <Wallet className="size-4" />, tab: "paymentSettings" }] : []),
        { key: "notifications", label: translate("administration.messageManagement"), icon: <Bell className="size-4" />, tab: "notifications" },
        { key: "prompts", label: translate("administration.promptLibrary"), icon: <BookText className="size-4" />, tab: "prompts" },
        { key: "styles", label: translate("administration.styleManagement"), icon: <Palette className="size-4" />, tab: "styles" },
        { key: "skills", label: translate("administration.skillManagement"), icon: <Sparkles className="size-4" />, tab: "skills" },
        { key: "homepage", label: translate("administration.homepageShowcase"), icon: <LayoutTemplate className="size-4" />, tab: "homepage" },
        { key: "sharedWorks", label: "投稿审核", icon: <ClipboardCheck className="size-4" />, tab: "sharedWorks" },
        { key: "storageBilling", label: translate("storage.capacityManagement"), icon: <HardDrive className="size-4" />, tab: "storageBilling" },
        ...(!team ? [{ key: "apiLogs", label: translate("administration.aPIRecords"), icon: <Activity className="size-4" />, tab: "apiLogs" }] : []),
        ...(!team ? [{ key: "ipBlacklist", label: "IP 封禁", icon: <ShieldBan className="size-4" />, tab: "ipBlacklist" }] : []),
    ];

    // 内容区仍交给 antd Tabs 管理，保留首次访问才挂载、切回不丢表单草稿的行为，左侧菜单只负责切换。
    const tabItems = [
        { key: "configuration", label: translate("appShell.configurationPreferences"), children: <SystemConfiguration ref={systemConfigRef} activeTab={configurationTabKey} onTabChange={setConfigurationTabKey} /> },
        ...(!team ? [{ key: "ecommerce", label: translate("common.ecommerce"), children: <EcommerceManagement /> }] : []),
        ...(!team ? [{ key: "viralClone", label: translate("common.viralClone"), children: <ViralCloneManagement /> }] : []),
        ...(!team ? [{ key: "navigationMenus", label: translate("administration.interfaceManagement"), children: <Tabs
            defaultActiveKey="menus"
            destroyOnHidden={false}
            items={[
                { key: "menus", label: translate("administration.menuManagement"), children: <NavigationMenuManagement /> },
                { key: "aiComposer", label: translate("administration.aiComposerTab"), children: <CreationComposerManagement /> },
                { key: "homepageGreeting", label: translate("administration.homepageGreetingTab"), children: <HomepageGreetingManagement /> },
                { key: "composerEffect", label: translate("administration.composerEffectTab"), children: <ComposerEffectManagement /> },
                { key: "community", label: translate("administration.communityConfig"), children: <CommunityConfigTab /> },
                { key: "externalLink", label: translate("administration.externalLinkConfig"), children: <ExternalLinkConfigTab /> },
                { key: "headerFooter", label: translate("administration.headerFooterConfig"), children: <HeaderFooterConfigTab /> },
            ]}
        /> }] : []),
        ...(!team ? [{ key: "identityAuth", label: translate("administration.identityAuthentication"), children: <Tabs
            activeKey={identityAuthTabKey}
            onChange={(tabKey) => setIdentityAuthTabKey(tabKey as IdentityAuthTabKey)}
            destroyOnHidden={false}
            className="[&>.ant-tabs-nav]:hidden!"
            items={[
                { key: "oauth", label: translate("administration.oauthIntegration"), children: <OAuthIntegrationManagement /> },
                { key: "standardOAuth2", label: translate("administration.standardOAuth2"), children: <StandardOAuth2Management /> },
                { key: "oauthClients", label: translate("administration.oauthClients"), children: <OAuthClientManagement /> },
            ]}
        /> }] : []),
        ...(team ? [{ key: "team", label: "团队管理", children: <CurrentTeamManagement /> }] : [{ key: "teams", label: "团队管理", children: <TeamManagement /> }]),
        ...(!team ? [{ key: "users", label: translate("administration.userManagement"), children: <UserManagement /> }] : []),
        ...(!team ? [{ key: "credits", label: translate("administration.creditDetails"), children: <CreditConsumptionManagement /> }] : []),
        ...(!team ? [{ key: "creditCards", label: translate("administration.redemptionCodes"), children: <CreditCardManagement /> }] : []),
        ...(!team ? [{ key: "emailCampaigns", label: "邮件群发", children: <EmailCampaignManagement /> }] : []),
        ...(!team ? [{ key: "paymentSettings", label: "支付配置", children: <PaymentSettingsManagement /> }] : []),
        { key: "notifications", label: translate("administration.messageManagement"), children: <TeamContentScope moduleName="notifications"><NotificationManagement /></TeamContentScope> },
        { key: "prompts", label: translate("administration.promptLibrary"), children: <TeamContentScope moduleName="prompts"><PromptManagement /></TeamContentScope> },
        { key: "styles", label: translate("administration.styleManagement"), children: <TeamContentScope moduleName="styles"><GenerationStyleManagement /></TeamContentScope> },
        { key: "skills", label: translate("administration.skillManagement"), children: <TeamContentScope moduleName="skills"><SkillManagement /></TeamContentScope> },
        { key: "homepage", label: translate("administration.homepageShowcase"), children: <TeamContentScope moduleName="homepage"><HomepageShowcaseManagement /></TeamContentScope> },
        { key: "sharedWorks", label: "投稿审核", children: <SharedWorkList review /> },
        { key: "storageBilling", label: translate("storage.capacityManagement"), children: <StorageBillingManagement /> },
        ...(!team ? [{ key: "apiLogs", label: translate("administration.aPIRecords"), children: <ApiLogsManagement /> }] : []),
        ...(!team ? [{ key: "ipBlacklist", label: "IP 封禁", children: <IpBlacklistManagement /> }] : []),
    ];
    const currentTabKey = tabItems.some((item) => item.key === activeTabKey) ? activeTabKey : tabItems[0].key;
    const activeMenuLeafKey = currentTabKey === "configuration" ? `configuration:${configurationTabKey}` : currentTabKey === "identityAuth" ? `identityAuth:${identityAuthTabKey}` : currentTabKey;

    const applyMenuSelection = (tab: string, sub?: string) => {
        setActiveTabKey(tab);
        if (tab === "configuration" && sub) setConfigurationTabKey(sub as ConfigurationTabKey);
        if (tab === "identityAuth" && sub) setIdentityAuthTabKey(sub as IdentityAuthTabKey);
        setMobileMenuOpen(false);
        pageRef.current?.scrollTo({ top: 0 });
    };

    const selectMenu = (tab: string, sub?: string) => {
        const targetLeafKey = tab === "configuration" && sub ? `configuration:${sub}` : tab;
        if (activeMenuLeafKey === "configuration:channels" && targetLeafKey !== "configuration:channels" && systemConfigRef.current?.hasUnsavedChannelChanges()) {
            setPendingChannelLeaveTarget({ tab, sub });
            return;
        }
        applyMenuSelection(tab, sub);
    };

    const handleSaveAndLeaveChannels = async () => {
        const target = pendingChannelLeaveTarget;
        if (!target) return;
        setSavingChannelsBeforeLeave(true);
        try {
            const saved = await systemConfigRef.current?.saveChannels();
            if (saved) {
                setPendingChannelLeaveTarget(null);
                applyMenuSelection(target.tab, target.sub);
            }
        } finally {
            setSavingChannelsBeforeLeave(false);
        }
    };

    const toggleMenuGroup = (key: string) => {
        setExpandedMenuKeys((current) => (current.includes(key) ? current.filter((expandedKey) => expandedKey !== key) : [...current, key]));
    };

    const menuButtonClass = "w-full rounded-md px-3 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]";

    const renderMenu = () => (
        <div className="flex flex-col gap-0.5">
            {menuItems.map((item) => {
                if (!item.leaves) {
                    const active = item.tab === currentTabKey;
                    return (
                        <button
                            key={item.key}
                            type="button"
                            aria-current={active ? "page" : undefined}
                            className={cn(menuButtonClass, "flex items-center gap-2 py-2", active ? "bg-[var(--studio-sidebar-active)] font-medium text-[var(--studio-ink)]" : "text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]")}
                            onClick={() => selectMenu(item.tab ?? item.key)}
                        >
                            <span className="shrink-0">{item.icon}</span>
                            <span className="min-w-0">{item.label}</span>
                        </button>
                    );
                }

                const expanded = expandedMenuKeys.includes(item.key);
                return (
                    <div key={item.key}>
                        <button
                            type="button"
                            aria-expanded={expanded}
                            className={cn(menuButtonClass, "flex items-center justify-between gap-2 py-2 text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]")}
                            onClick={() => toggleMenuGroup(item.key)}
                        >
                            <span className="flex min-w-0 items-center gap-2">
                                <span className="shrink-0">{item.icon}</span>
                                <span className="min-w-0">{item.label}</span>
                            </span>
                            <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-[var(--studio-faint)] transition-transform", !expanded && "-rotate-90")} />
                        </button>
                        {expanded ? (
                            <div className="mt-0.5 ml-8 flex flex-col gap-0.5 border-l border-[var(--studio-line)] pl-2">
                                {item.leaves.map((leaf) => {
                                    const active = leaf.key === activeMenuLeafKey;
                                    return (
                                        <button
                                            key={leaf.key}
                                            type="button"
                                            aria-current={active ? "page" : undefined}
                                            className={cn(menuButtonClass, "py-1.5", active ? "bg-[var(--studio-sidebar-active)] font-medium text-[var(--studio-ink)]" : "text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]")}
                                            onClick={() => selectMenu(leaf.tab, leaf.sub)}
                                        >
                                            {leaf.label}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}
                    </div>
                );
            })}
        </div>
    );

    return (
        <main ref={pageRef} className="studio-page h-full overflow-auto">
            <div className="flex w-full max-w-[1920px] flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
                <header className="border-b border-[var(--studio-line)] pb-5">
                    <h1 className="studio-title text-2xl font-semibold">{translate("administration.systemManagement")}</h1>
                    <p className="studio-subtitle mt-2 text-sm">{translate("administration.operationsConsoleForUsersAnnouncementsAndPrompts")}</p>
                </header>

                {/* 窄屏下菜单收进抽屉，避免左侧菜单挤压内容区。 */}
                <div className="lg:hidden">
                    <Button icon={<MenuIcon className="size-4" />} onClick={() => setMobileMenuOpen(true)}>菜单</Button>
                </div>
                <Drawer open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} placement="left" size={288} title={translate("administration.systemManagement")}>
                    {renderMenu()}
                </Drawer>

                <div className="flex min-w-0 flex-col gap-6 lg:flex-row lg:items-start">
                    <nav aria-label={translate("administration.systemManagement")} className="thin-scrollbar hidden lg:sticky lg:top-0 lg:block lg:max-h-[calc(100dvh-2rem)] lg:w-56 lg:shrink-0 lg:overflow-y-auto">
                        {renderMenu()}
                    </nav>
                    <div className="min-w-0 flex-1">
                        <Tabs key={team?.id ?? 0} activeKey={currentTabKey} destroyOnHidden={false} className="[&>.ant-tabs-nav]:hidden!" items={tabItems} />
                    </div>
                </div>
            </div>
            <Modal
                title="未保存的渠道更改"
                open={Boolean(pendingChannelLeaveTarget)}
                centered
                mask={{ closable: !savingChannelsBeforeLeave }}
                closable={!savingChannelsBeforeLeave}
                onCancel={() => {
                    if (!savingChannelsBeforeLeave) setPendingChannelLeaveTarget(null);
                }}
                footer={
                    <div className="flex justify-end gap-2">
                        <Button disabled={savingChannelsBeforeLeave} onClick={() => setPendingChannelLeaveTarget(null)}>
                            取消
                        </Button>
                        <Button
                            disabled={savingChannelsBeforeLeave}
                            onClick={() => {
                                const target = pendingChannelLeaveTarget;
                                setPendingChannelLeaveTarget(null);
                                if (target) applyMenuSelection(target.tab, target.sub);
                            }}
                        >
                            不保存离开
                        </Button>
                        <Button type="primary" loading={savingChannelsBeforeLeave} onClick={() => void handleSaveAndLeaveChannels()}>
                            保存并离开
                        </Button>
                    </div>
                }
            >
                <p className="text-sm text-[var(--studio-text)]">「我的渠道」中有未保存的新增或编辑内容，离开前是否需要保存？</p>
            </Modal>
        </main>
    );
}

/** 积分明细里的用户邮箱：超出列宽时省略，悬停查看完整内容，点击复制邮箱。 */
function AdminCreditEmail({ email }: { email: string }) {
    const translate = useTranslation();
    const copyText = useCopyText();
    if (!email) return null;
    return (
        <Tooltip title={email} placement="topLeft" styles={{ container: { maxWidth: 480, overflowWrap: "anywhere" } }}>
            <button
                type="button"
                className="mt-0.5 block max-w-full cursor-pointer border-0 bg-transparent p-0 text-left text-xs text-[var(--studio-muted)] transition-colors hover:text-[var(--studio-ink)]"
                // 按钮默认最小宽度会撑开表格列；先把宽度压到 0，再由单元格撑满。overflow 写在行内，避免被组件样式盖掉。
                style={{ width: 0, minWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                aria-label={`${translate("administration.copyEmail")}：${email}`}
                onClick={() => copyText(email, translate("administration.emailCopied"))}
            >
                {email}
            </button>
        </Tooltip>
    );
}

const createAdminCreditColumns = (translator: typeof translate = translate): ColumnsType<ServerAdminCreditTransaction> => ([
    {
        get title() { return translator("administration.user"); },
        width: 220,
        onCell: () => ({ style: { maxWidth: 220, overflow: "hidden" } }),
        render: (_, transaction) => (
            <div className="w-0 min-w-full overflow-hidden">
                <div className="truncate font-medium text-[var(--studio-ink)]">
                    <AdminUserLabel name={transaction.nickname || transaction.username || transaction.email} />
                </div>
                <AdminCreditEmail email={transaction.email} />
            </div>
        ),
    },
    {
        get title() { return translator("administration.type"); },
        dataIndex: "transactionType",
        width: 132,
        render: (transactionType: ServerAdminCreditTransaction["transactionType"], record) => {
            const Icon = creditTransactionIcon(record);
            return <span className="inline-flex items-center gap-2 text-[var(--studio-text)]"><Icon className="size-4 text-[var(--studio-primary)]" />{creditTransactionTypeLabel(transactionType)}</span>;
        },
    },
    {
        get title() { return translator("administration.details"); },
        dataIndex: "reason",
        ellipsis: true,
        render: (_, record) => <span className="text-[var(--studio-muted)]">{creditTransactionDetail(record.transactionType, record.generationType, record.model, record.reason, record)}</span>,
    },
    {
        get title() { return translator("administration.creditChange"); },
        dataIndex: "changeAmount",
        width: 128,
        align: "right",
        render: (changeAmount: CreditAmount) => <span className={`font-medium tabular-nums ${creditAmount(changeAmount).greaterThan(0) ? "text-[var(--studio-primary)]" : "text-[var(--studio-ink)]"}`}>{formatCreditChange(changeAmount)}</span>,
    },
    {
        get title() { return translator("administration.balanceSnapshot"); },
        dataIndex: "balanceAfter",
        width: 128,
        align: "right",
        render: (balanceAfter: CreditAmount) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCredits(balanceAfter)}</span>,
    },
    {
        get title() { return translator("administration.time"); },
        dataIndex: "createdAt",
        width: 176,
        render: (createdAt: string) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCreditTime(createdAt)}</span>,
    },
]);

/**
 * 渲染管理员积分统计与明细。
 *
 * @return 积分明细管理内容
 */
function CreditConsumptionManagement() {
    const [filterTeamId, setFilterTeamId] = useState<number | undefined>();
    const teamsQuery = useQuery({ queryKey: ["adminTeams"], queryFn: listTeams });
    const translate = useTranslation();
    const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [generationType, setGenerationType] = useState<GenerationTypeFilter>("all");
    const [trendUnit, setTrendUnit] = useState<TrendUnit>("day");
    const [detailDateRange, setDetailDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [detailDirection, setDetailDirection] = useState<"all" | ServerCreditDirection>("all");
    const [detailSource, setDetailSource] = useState<"all" | ServerCreditSource>("all");
    const [hideTokenUsage, setHideTokenUsage] = useState(false);
    const [statisticsTab, setStatisticsTab] = useState<CreditStatisticsTab>("usage");
    const [detailKeyword, setDetailKeyword] = useState("");
    const [detailSearchKeyword, setDetailSearchKeyword] = useState("");
    const [selectedUser, setSelectedUser] = useState<ServerUserProfile | null>(null);
    const [userKeyword, setUserKeyword] = useState("");
    const [page, setPage] = useState(1);

    const userQuery = useQuery({
        queryKey: ["admin-credit-users", userKeyword],
        queryFn: () => listServerUsers({ page: 1, pageSize: PAGE_SIZE, keyword: userKeyword || undefined }),
    });
    const userOptions = useMemo(() => {
        const users = userQuery.data?.users || [];
        return selectedUser && !users.some((user) => user.id === selectedUser.id) ? [selectedUser, ...users] : users;
    }, [selectedUser, userQuery.data?.users, translate.locale]);
    const filters = useMemo(
        () => ({
            filterTeamId,
            userId: selectedUser?.id,
            startDate: dateRange[0].format("YYYY-MM-DD"),
            endDate: dateRange[1].format("YYYY-MM-DD"),
            generationType: generationType === "all" ? undefined : generationType,
        }),
        [dateRange, generationType, selectedUser?.id, filterTeamId, translate.locale],
    );
    const filterKey = adminCreditFilterKey(filters);
    // 明细筛选独立于上方统计范围，与个人中心积分明细保持一致；空间与用户仍沿用上方选择
    const detailFilters = useMemo(
        () => ({
            filterTeamId,
            userId: selectedUser?.id,
            startDate: detailDateRange[0].format("YYYY-MM-DD"),
            endDate: detailDateRange[1].format("YYYY-MM-DD"),
            direction: detailDirection === "all" ? undefined : detailDirection,
            source: detailSource === "all" ? undefined : detailSource,
            keyword: detailSearchKeyword || undefined,
            excludeToken: hideTokenUsage || undefined,
        }),
        [detailDateRange, detailDirection, detailSource, detailSearchKeyword, hideTokenUsage, selectedUser?.id, filterTeamId, translate.locale],
    );
    const overviewQuery = useQuery({
        queryKey: ["admin-credit-overview", filterTeamId, ...filterKey, trendUnit],
        queryFn: () => getAdminCreditOverview({ ...filters, trendUnit }),
    });
    const transactionsQuery = useQuery({
        queryKey: ["admin-credit-transactions", filterTeamId, detailFilters.userId ?? null, detailFilters.startDate, detailFilters.endDate, detailFilters.direction ?? null, detailFilters.source ?? null, detailFilters.keyword ?? null, detailFilters.excludeToken ?? false, page],
        queryFn: () => listAdminCreditTransactions({ ...detailFilters, page, pageSize: CREDIT_TRANSACTION_PAGE_SIZE }),
    });

    const overview = overviewQuery.data;
    const transactions = transactionsQuery.data;
    const generationDistribution = useMemo(() => normalizeGenerationDistribution(overview?.generationTypeDistribution || []), [overview?.generationTypeDistribution, translate.locale]);
    const modelDistribution = useMemo(() => normalizeModelDistribution(overview?.modelDistribution || []), [overview?.modelDistribution, translate.locale]);
    const trend = useMemo(() => (overview?.trend || []).map((item) => ({ name: item.period, value: Number(item.consumedCredits) })), [overview?.trend, translate.locale]);
    const totalConsumed = trend.reduce<CreditAmount>((total, item) => creditAmount(total).plus(item.value).toFixed(), 0);
    const hasError = overviewQuery.isError || transactionsQuery.isError;

    const resetPage = () => setPage(1);
    /** 查询按钮与搜索框回车共用：关键词变化时更新筛选条件，否则只刷新当前结果。 */
    const queryTransactions = () => {
        const keyword = detailKeyword.trim();
        if (keyword !== detailSearchKeyword) {
            setDetailSearchKeyword(keyword);
            resetPage();
            return;
        }
        void transactionsQuery.refetch();
    };

    return (
        <div>
            <div className="flex flex-wrap items-center gap-3"><Select className="w-48" allowClear placeholder="全部空间" value={filterTeamId} options={[{ value: 0, label: "平台空间" }, ...(teamsQuery.data || []).map((team) => ({ value: team.id, label: team.name }))]} onChange={(value) => { setFilterTeamId(value); setPage(1); }} />
                <Select
                    className="w-72 max-w-full"
                    value={selectedUser?.id}
                    options={userOptions.map((user) => ({ value: user.id, label: adminCreditUserLabel(user) }))}
                    showSearch
                    allowClear
                    filterOption={false}
                    placeholder={translate("administration.allUsersSearchNameOrEmail")}
                    notFoundContent={userQuery.isFetching ? <Skeleton active paragraph={false} title={{ width: "70%" }} /> : translate("administration.noMatchingUsers")}
                    onSearch={setUserKeyword}
                    onChange={(userId) => {
                        setSelectedUser(userOptions.find((user) => user.id === userId) || null);
                        resetPage();
                    }}
                    onClear={() => {
                        setSelectedUser(null);
                        resetPage();
                    }}
                />
                <DatePicker.RangePicker
                    value={dateRange}
                    allowClear={false}
                    disabledDate={(date) => date.isAfter(dayjs(), "day")}
                    presets={[
                        { label: translate("administration.today"), value: [dayjs().startOf("day"), dayjs().endOf("day")] },
                        { label: translate("administration.last7Days"), value: [dayjs().subtract(6, "day"), dayjs()] },
                        { label: translate("administration.last30Days"), value: [dayjs().subtract(29, "day"), dayjs()] },
                        { label: translate("administration.thisMonth"), value: [dayjs().startOf("month"), dayjs()] },
                    ]}
                    onChange={(nextDateRange) => {
                        if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                        setDateRange([nextDateRange[0], nextDateRange[1]]);
                        resetPage();
                    }}
                />
                <Segmented
                    value={generationType}
                    options={[
                        { label: translate("administration.all"), value: "all" },
                        { label: translate("administration.generateImage"), value: "image" },
                        { label: translate("administration.generateVideo"), value: "video" },
                        { label: translate("administration.generateAudio"), value: "audio" },
                        { label: translate("administration.generateText"), value: "text" },
                    ]}
                    onChange={(value) => {
                        setGenerationType(value as GenerationTypeFilter);
                        resetPage();
                    }}
                />
            </div>

            {statisticsTab === "usage" && hasError ? (
                <Alert
                    className="mt-5"
                    type="error"
                    showIcon
                    title={translate("administration.failedToLoadCreditData")}
                    action={
                        <Button
                            size="small"
                            onClick={() => {
                                void overviewQuery.refetch();
                                void transactionsQuery.refetch();
                            }}
                        >
                            {translate("administration.reload")}</Button>
                    }
                />
            ) : null}

            <section className="mt-6">
                <Tabs
                    activeKey={statisticsTab}
                    onChange={(key) => setStatisticsTab(key as CreditStatisticsTab)}
                    items={[
                        {
                            key: "usage",
                            label: translate("administration.usageStatistics"),
                            children: (
                                <div>
                                    <p className="mb-4 text-sm text-[var(--studio-muted)]">
                                        {selectedUser ? translate("administration.thisPeriod", { value0: adminCreditUserLabel(selectedUser) }) : translate("administration.allUsersThisPeriod")}{translate("administration.totalUsage")}{formatCredits(totalConsumed)} {translate("administration.credits")}</p>
                                    <div className="grid gap-4 lg:grid-cols-2">
                                        <AdminChartPanel title={translate("administration.imageVsVideoUsage")} loading={overviewQuery.isLoading} empty={!generationDistribution.length}>
                                            <CreditChart type="pie" data={generationDistribution} ariaLabel={translate("administration.adminImageAndVideoUsageChart")} />
                                        </AdminChartPanel>
                                        <AdminChartPanel title={translate("administration.usageByModel")} loading={overviewQuery.isLoading} empty={!modelDistribution.length}>
                                            <CreditChart type="pie" data={modelDistribution} ariaLabel={translate("administration.adminCreditUsageByModel")} />
                                        </AdminChartPanel>
                                        <AdminChartPanel
                                            className="lg:col-span-2"
                                            title={translate("administration.creditUsageTrend")}
                                            loading={overviewQuery.isLoading}
                                            empty={!trend.some((item) => creditAmount(item.value).greaterThan(0))}
                                            extra={
                                                <Segmented
                                                    value={trendUnit}
                                                    size="small"
                                                    options={[
                                                        { label: translate("administration.daily"), value: "day" },
                                                        { label: translate("administration.monthly"), value: "month" },
                                                    ]}
                                                    onChange={(value) => setTrendUnit(value as TrendUnit)}
                                                />
                                            }
                                        >
                                            <CreditChart type="bar" data={trend} ariaLabel={translate("administration.adminCreditUsageBarChart")} />
                                        </AdminChartPanel>
                                    </div>
                                </div>
                            ),
                        },
                        {
                            key: "revenue",
                            label: translate("administration.revenueStatistics"),
                            children: <RevenueStatistics userId={selectedUser?.id} startDate={filters.startDate} endDate={filters.endDate} />,
                        },
                    ]}
                />
            </section>

            {statisticsTab === "usage" ? (
                <section className="mt-8 border-t border-[var(--studio-line)] pt-6">
                    <Tabs
                        defaultActiveKey="transactions"
                        destroyOnHidden
                        items={[
                            {
                                key: "transactions",
                                label: translate("administration.creditDetails"),
                                children: (
                                    <div>
                                        <div className="mb-4 flex flex-wrap items-center gap-3">
                                            <DatePicker.RangePicker
                                                value={detailDateRange}
                                                allowClear={false}
                                                disabledDate={(date) => date.isAfter(dayjs(), "day")}
                                                onChange={(nextDateRange) => {
                                                    if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                                                    setDetailDateRange([nextDateRange[0], nextDateRange[1]]);
                                                    resetPage();
                                                }}
                                            />
                                            <Segmented
                                                value={detailDirection}
                                                options={createCreditDirectionOptions(translate)}
                                                onChange={(value) => {
                                                    setDetailDirection(value as "all" | ServerCreditDirection);
                                                    resetPage();
                                                }}
                                            />
                                            <Select
                                                value={detailSource}
                                                options={createCreditSourceOptions(translate)}
                                                className="w-40"
                                                onChange={(value) => {
                                                    const nextSource = value as "all" | ServerCreditSource;
                                                    setDetailSource(nextSource);
                                                    if (nextSource === "text" || nextSource === "token_charge") {
                                                        setHideTokenUsage(false);
                                                    }
                                                    resetPage();
                                                }}
                                            />
                                            <Checkbox
                                                checked={hideTokenUsage}
                                                onChange={(event) => {
                                                    const checked = event.target.checked;
                                                    setHideTokenUsage(checked);
                                                    if (checked && (detailSource === "text" || detailSource === "token_charge")) {
                                                        setDetailSource("all");
                                                    }
                                                    resetPage();
                                                }}
                                            >
                                                {translate("credits.hideTokenUsage")}
                                            </Checkbox>
                                            <div className="flex items-center gap-3">
                                                <Input
                                                    placeholder={translate("administration.searchDisplayNameUsernameOrEmail")}
                                                    value={detailKeyword}
                                                    onChange={(event) => setDetailKeyword(event.target.value)}
                                                    onPressEnter={(event) => {
                                                        if (!event.nativeEvent.isComposing) queryTransactions();
                                                    }}
                                                    className="w-64 max-w-full"
                                                    prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                                                    aria-label={translate("administration.searchDisplayNameUsernameOrEmail")}
                                                    allowClear
                                                />
                                                <Button icon={<Search className="size-4" />} loading={transactionsQuery.isFetching} onClick={queryTransactions}>
                                                    {translate("administration.query")}
                                                </Button>
                                            </div>
                                            <span className="ml-auto text-sm tabular-nums text-[var(--studio-muted)]">{transactions?.total || 0} {translate("administration.records")}</span>
                                        </div>
                                        <Table<ServerAdminCreditTransaction>
                                            rowKey="id"
                                            tableLayout="fixed"
                                            columns={createAdminCreditColumns(translate)}
                                            dataSource={transactions?.transactions || []}
                                            loading={transactionsQuery.isLoading}
                                            pagination={false}
                                            scroll={{ x: 1_100 }}
                                            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("administration.noTransactionsInThisPeriod")} /> }}
                                        />
                                        {transactions && transactions.total > CREDIT_TRANSACTION_PAGE_SIZE ? (
                                            <div className="mt-5 flex justify-end">
                                                <Pagination current={page} pageSize={CREDIT_TRANSACTION_PAGE_SIZE} total={transactions.total} showSizeChanger={false} onChange={setPage} />
                                            </div>
                                        ) : null}
                                    </div>
                                ),
                            },
                            {
                                key: "tasks",
                                label: translate("credits.taskRecords"),
                                children: <TaskRecordPanel admin />,
                            },
                        ]}
                    />
                </section>
            ) : null}
        </div>
    );
}

/**
 * 渲染管理员图表面板。
 *
 * @param props 标题、加载、空状态、空状态文案和图表内容
 * @return 图表面板
 */
function AdminChartPanel({ title, loading, empty, emptyText, extra, className, children }: { title: string; loading: boolean; empty: boolean; emptyText?: string; extra?: ReactNode; className?: string; children: ReactNode }) {
    const translate = useTranslation();
    return (
        <section className={`min-w-0 border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4 md:p-5 ${className || ""}`}>
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium text-[var(--studio-ink)]">{title}</h3>
                {extra}
            </div>
            <div className="mt-2">
                {loading ? <Skeleton active className="py-5" paragraph={{ rows: 6 }} /> : null}
                {!loading && empty ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText || translate("administration.noUsageDataInThisPeriod")} className="py-9" /> : null}
                {!loading && !empty ? children : null}
            </div>
        </section>
    );
}

function UserManagement() {
    const screens = Grid.useBreakpoint();
    const [filterTeamId, setFilterTeamId] = useState<number | undefined>();
    const teamsQuery = useQuery({ queryKey: ["adminTeams"], queryFn: listTeams });
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [users, setUsers] = useState<ServerUserProfile[]>([]);
    const [detailUserId, setDetailUserId] = useState<number | null>(null);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(false);
    const [searchKeyword, setSearchKeyword] = useState("");
    const [userIdKeyword, setUserIdKeyword] = useState("");
    const [filterRole, setFilterRole] = useState<string | undefined>();
    const [filterStatus, setFilterStatus] = useState<number | undefined>();
    const [filterCreatedAfter, setFilterCreatedAfter] = useState<string | undefined>();
    const [filterCreatedBefore, setFilterCreatedBefore] = useState<string | undefined>();
    const [createUserOpen, setCreateUserOpen] = useState(false);
    const [newUserAccount, setNewUserAccount] = useState("");
    const [passwordTarget, setPasswordTarget] = useState<ServerUserProfile | null>(null);
    const [newUserPassword, setNewUserPassword] = useState("");
    const [newUserNickname, setNewUserNickname] = useState("");
    const [newUserRole, setNewUserRole] = useState<string>("user");
    const [creditUser, setCreditUser] = useState<ServerUserProfile | null>(null);
    const [creditChangeAmount, setCreditChangeAmount] = useState<CreditAmount | null>(null);
    const [creditReason, setCreditReason] = useState("");
    const [creditSaving, setCreditSaving] = useState(false);
    const [remarkUser, setRemarkUser] = useState<ServerUserProfile | null>(null);
    const [remarkValue, setRemarkValue] = useState("");
    const [remarkSaving, setRemarkSaving] = useState(false);
    const statisticsQuery = useQuery({
        queryKey: ["admin-user-statistics", filterTeamId],
        queryFn: () => getServerUserStatistics(filterTeamId),
        refetchInterval: 30_000,
    });
    // 趋势图跟随搜索区的时间范围；没选范围时默认最近 30 天（含今天）
    const trendRange = useMemo(() => {
        const end = filterCreatedBefore ? dayjs(filterCreatedBefore) : dayjs();
        const start = filterCreatedAfter ? dayjs(filterCreatedAfter) : end.subtract(29, "day");
        return { startDate: start.format("YYYY-MM-DD"), endDate: end.format("YYYY-MM-DD") };
    }, [filterCreatedAfter, filterCreatedBefore]);
    const trendQuery = useQuery({
        queryKey: ["admin-user-trend", trendRange.startDate, trendRange.endDate, filterTeamId],
        queryFn: () => getServerUserTrend(trendRange.startDate, trendRange.endDate, filterTeamId),
    });

    const loadUsers = useCallback(
        async (nextPage = page) => {
            const normalizedUserId = userIdKeyword.trim();
            if (normalizedUserId && !/^[1-9]\d*$/.test(normalizedUserId)) {
                message.warning(translate("administration.enterAPositiveIntegerUserID"));
                return;
            }
            setLoading(true);
            try {
                const result = await listServerUsers({
                    page: nextPage,
                    filterTeamId,
                    pageSize: PAGE_SIZE,
                    keyword: searchKeyword || undefined,
                    userId: normalizedUserId || undefined,
                    role: filterRole,
                    status: filterStatus,
                    createdAfter: filterCreatedAfter,
                    createdBefore: filterCreatedBefore,
                });
                setUsers(result.users);
                setTotal(result.total);
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadUsers"));
            } finally {
                setLoading(false);
            }
        },
        [message, page, searchKeyword, userIdKeyword, filterRole, filterStatus, filterCreatedAfter, filterCreatedBefore, filterTeamId],
    );

    useEffect(() => {
        void loadUsers(page);
    }, [loadUsers, page]);

    const handleSearch = () => {
        setPage(1);
        void loadUsers(1);
    };

    const handleCreateUser = async () => {
        if (!newUserAccount.trim() || !newUserPassword) {
            message.warning(translate("administration.enterAccountAndPassword"));
            return;
        }
        try {
            await adminCreateUser({ account: newUserAccount.trim(), password: newUserPassword, nickname: newUserNickname.trim() || undefined, role: newUserRole });
            message.success(translate("administration.userCreated"));
            setCreateUserOpen(false);
            setNewUserAccount("");
            setNewUserPassword("");
            setNewUserNickname("");
            setNewUserRole("user");
            setPage(1);
            await Promise.all([loadUsers(1), statisticsQuery.refetch(), trendQuery.refetch()]);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToCreateUser"));
        }
    };

    const updateStatus = async (user: ServerUserProfile, status: number) => {
        try {
            await updateServerUserStatus(user.id, status);
            message.success(translate("administration.userStatusUpdated"));
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateUserStatus"));
        }
    };

    const openRemarkEditor = (user: ServerUserProfile) => {
        setRemarkUser(user);
        setRemarkValue(user.remark ?? "");
    };

    const saveRemark = async () => {
        if (!remarkUser) return;
        const normalized = remarkValue.trim();
        if (normalized.length > 20) {
            message.warning(translate("administration.userRemarkPlaceholder"));
            return;
        }
        setRemarkSaving(true);
        try {
            await updateServerUserRemark(remarkUser.id, normalized);
            message.success(translate("administration.userRemarkUpdated"));
            setRemarkUser(null);
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateUserRemark"));
        } finally {
            setRemarkSaving(false);
        }
    };

    const updateRole = async (user: ServerUserProfile, role: ServerUserRole) => {
        try {
            await updateServerUserRole(user.id, role);
            message.success(translate("administration.userRoleUpdated"));
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateUserRole"));
        }
    };

    const openCreditAdjustment = (user: ServerUserProfile) => {
        setCreditUser(user);
        setCreditChangeAmount(null);
        setCreditReason("");
    };

    const saveCreditAdjustment = async () => {
        if (!creditUser || !creditChangeAmount || !creditReason.trim()) {
            message.warning(translate("administration.enterANonzeroCreditChangeAndAReason"));
            return;
        }
        setCreditSaving(true);
        try {
            await adjustServerUserCredits({ userId: creditUser.id, changeAmount: creditChangeAmount, reason: creditReason.trim() });
            message.success(translate("administration.userCreditsAdjusted"));
            setCreditUser(null);
            await loadUsers(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToAdjustUserCredits"));
        } finally {
            setCreditSaving(false);
        }
    };

    const unlockPassword = (user: ServerUserProfile) => {
        modal.confirm({
            title: translate("administration.unlockPassword"),
            content: translate("administration.unlockPasswordSignInFor", { value0: user.nickname || user.email }),
            okText: translate("administration.unlock"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await unlockServerUserPassword(user.id);
                    message.success(translate("administration.passwordUnlocked"));
                    await loadUsers(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUnlockPassword"));
                }
            },
        });
    };

    const columns: ColumnsType<ServerUserProfile> = [
        {
            title: "ID",
            dataIndex: "id",
            width: 120,
            render: (value: number) => <span className="tabular-nums">{value}</span>,
        },
        {
            title: translate("administration.user"),
            dataIndex: "email",
            render: (_, user) => (
                <div>
                    <div className="studio-title font-medium">
                        <AdminUserLabel name={user.nickname || user.username || user.email} remark={user.remark} />
                    </div>
                    <div className="studio-caption mt-1 text-xs">{user.email}</div>
                </div>
            ),
        },
        {
            title: translate("administration.character"),
            dataIndex: "role",
            width: 160,
            render: (_, user) => (
                <Select<ServerUserRole>
                    value={user.role}
                    options={[
                        { label: translate("administration.user_f6a2fa"), value: "user" },
                        { label: translate("administration.administrator"), value: "admin" },
                    ]}
                    onChange={(role) => void updateRole(user, role)}
                    className="w-28"
                />
            ),
        },
        {
            title: translate("administration.status"),
            dataIndex: "status",
            width: 130,
            render: (status: number) => (status === 1 ? <Tag color="green">{translate("administration.normal")}</Tag> : <Tag color="red">{translate("administration.disable")}</Tag>),
        },
        {
            title: translate("administration.availableCredits"),
            dataIndex: "creditBalance",
            width: 120,
            render: (value: number) => <span className="font-medium tabular-nums">{value.toLocaleString(currentLanguageTag())}</span>,
        },
        {
            title: translate("administration.passwordLock"),
            dataIndex: "passwordLockedUntil",
            width: 200,
            render: (value: string | null) => {
                const lockedUntil = value ? new Date(value) : null;
                if (!lockedUntil || Number.isNaN(lockedUntil.getTime()) || lockedUntil.getTime() <= Date.now()) {
                    return <Tag>{translate("administration.unlocked")}</Tag>;
                }
                return <Tag color="orange">{translate("administration.lockedUntil")}{lockedUntil.toLocaleString(currentLanguageTag())}</Tag>;
            },
        },
        {
            title: translate("administration.createdAt"),
            dataIndex: "createdAt",
            width: 180,
            render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-"),
        },
        {
            title: translate("administration.actions"),
            width: 316,
            fixed: screens.md ? "end" : false,
            onCell: () => ({ style: { backgroundColor: "var(--studio-surface)" } }),
            render: (_, user) => (
                <Space size="small">
                    <Button onClick={() => setDetailUserId(user.id)}>{translate("administration.details")}</Button>
                    <Button onClick={() => openCreditAdjustment(user)}>{translate("administration.adjustCredits")}</Button>
                    <Dropdown
                        trigger={["click"]}
                        menu={{ items: [
                            { key: "remark", label: translate("administration.userRemark"), onClick: () => openRemarkEditor(user) },
                            user.canResetPassword ? { key: "resetPassword", label: translate("administration.resetPassword"), onClick: () => setPasswordTarget(user) } : null,
                            user.passwordLockedUntil && new Date(user.passwordLockedUntil).getTime() > Date.now()
                                ? { key: "unlock", label: translate("administration.unlock"), onClick: () => unlockPassword(user) } : null,
                            { type: "divider" },
                            { key: "status", danger: user.status === 1, label: user.status === 1 ? translate("administration.disable") : translate("administration.enable"),
                                onClick: () => void updateStatus(user, user.status === 1 ? 0 : 1) },
                        ] }}
                    >
                        <Button>{translate("administration.moreActions")}<ChevronDown className="size-3.5" /></Button>
                    </Dropdown>
                </Space>
            ),
        },
    ];

    return (
        <div>
            <section className="mb-5 grid grid-cols-1 gap-px border border-[var(--studio-line)] bg-[var(--studio-line)] sm:grid-cols-2 lg:grid-cols-4" aria-label={translate("administration.userStatistics")}>
                {[
                    { label: translate("administration.totalUsers"), value: statisticsQuery.data?.totalUsers },
                    { label: translate("administration.newUsersThisMonth"), value: statisticsQuery.data?.monthlyNewUsers },
                    { label: translate("administration.newUsersToday"), value: statisticsQuery.data?.dailyNewUsers },
                    { label: translate("administration.onlineUsers"), value: statisticsQuery.data?.onlineUsers },
                ].map((item) => (
                    <div key={item.label} className="min-w-0 bg-[var(--studio-surface)] px-5 py-4">
                        <div className="text-sm text-[var(--studio-muted)]">{item.label}</div>
                        {statisticsQuery.isLoading ? <Skeleton.Input active size="small" className="mt-2 !h-8 !w-24" /> : <div className="mt-2 text-2xl font-semibold tabular-nums text-[var(--studio-ink)]">{item.value?.toLocaleString(currentLanguageTag()) ?? "--"}</div>}
                    </div>
                ))}
            </section>
            {statisticsQuery.isError ? (
                <Alert
                    className="mb-4"
                    type="error"
                    showIcon
                    title={translate("administration.failedToLoadUserStatistics")}
                    action={
                        <Button size="small" onClick={() => void statisticsQuery.refetch()}>
                            {translate("administration.reload")}</Button>
                    }
                />
            ) : null}
            {trendQuery.isError ? (
                <Alert
                    className="mb-4"
                    type="error"
                    showIcon
                    title={translate("administration.failedToLoadUserTrend")}
                    action={
                        <Button size="small" onClick={() => void trendQuery.refetch()}>
                            {translate("administration.reload")}</Button>
                    }
                />
            ) : null}
            <AdminChartPanel
                className="mb-5"
                title={translate("administration.userGrowthTrend")}
                loading={trendQuery.isLoading}
                empty={!trendQuery.data?.points?.length}
                emptyText={translate("administration.noUserTrendData")}
                extra={<span className="text-xs tabular-nums text-[var(--studio-muted)]">{trendQuery.data?.startDate || trendRange.startDate} ~ {trendQuery.data?.endDate || trendRange.endDate}</span>}
            >
                <UserTrendChart points={trendQuery.data?.points || []} ariaLabel={translate("administration.userTrendChart")} />
            </AdminChartPanel>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-auto flex-wrap items-center gap-3 sm:flex-1">
                    <Select className="w-48" allowClear placeholder="全部团队用户" value={filterTeamId} options={(teamsQuery.data || []).map((team) => ({ value: team.id, label: team.name }))} onChange={(value) => { setFilterTeamId(value); setPage(1); }} />
                    <Input.Search
                        placeholder={translate("administration.searchDisplayNameUsernameOrEmail")}
                        value={searchKeyword}
                        onChange={(e) => setSearchKeyword(e.target.value)}
                        onSearch={handleSearch}
                        className="max-w-64"
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        allowClear
                    />
                    <Input.Search
                        placeholder={translate("administration.userID_2b8eac")}
                        value={userIdKeyword}
                        onChange={(e) => setUserIdKeyword(e.target.value)}
                        onSearch={handleSearch}
                        className="w-40!"
                        inputMode="numeric"
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        allowClear
                    />
                    <Select<string>
                        placeholder={translate("administration.character")}
                        value={filterRole}
                        onChange={(value) => {
                            setFilterRole(value);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        onClear={() => {
                            setFilterRole(undefined);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        allowClear
                        className="w-28"
                        options={[
                            { label: translate("administration.user_f6a2fa"), value: "user" },
                            { label: translate("administration.administrator"), value: "admin" },
                        ]}
                    />
                    <Select<number>
                        placeholder={translate("administration.status")}
                        value={filterStatus}
                        onChange={(value) => {
                            setFilterStatus(value);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        onClear={() => {
                            setFilterStatus(undefined);
                            setPage(1);
                            void loadUsers(1);
                        }}
                        allowClear
                        className="w-24"
                        options={[
                            { label: translate("administration.normal"), value: 1 },
                            { label: translate("administration.disable"), value: 0 },
                        ]}
                    />
                    <DatePicker.RangePicker
                        onChange={(dates) => {
                            // 起止都取本地自然日边界：只到当天零点会把结束日整天排除掉
                            setFilterCreatedAfter(dates?.[0]?.startOf("day").toISOString());
                            setFilterCreatedBefore(dates?.[1]?.endOf("day").toISOString());
                            setPage(1);
                            void loadUsers(1);
                        }}
                        className="w-60"
                    />
                </div>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateUserOpen(true)}>
                    {translate("administration.addUser")}</Button>
            </div>
            <Table rowKey="id" columns={columns} dataSource={users} loading={loading} pagination={false} scroll={{ x: 1_420 }} />
            <div className="mt-4 flex justify-end">
                <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
            </div>

            {detailUserId !== null && <UserDetailModal userId={detailUserId} onClose={() => setDetailUserId(null)} />}
            <ResetAccountPasswordModal target={passwordTarget ? { userId: passwordTarget.id, username: passwordTarget.username } : null} onClose={() => setPasswordTarget(null)} onReset={() => loadUsers(page)} />
            <Modal title={translate("administration.addUser")} open={createUserOpen} onOk={handleCreateUser} onCancel={() => setCreateUserOpen(false)} okText={translate("administration.create")} cancelText={translate("administration.cancel")}>
                <div className="flex flex-col gap-4">
                    <label className="block text-sm">{translate("auth.account")}<Input className="mt-2" value={newUserAccount} onChange={(e) => setNewUserAccount(e.target.value)} placeholder={translate("auth.enterAccount")} autoComplete="username" /></label>
                    <Input.Password value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} placeholder={translate("administration.passwordAtLeast8Characters")} />
                    <Input value={newUserNickname} onChange={(e) => setNewUserNickname(e.target.value)} placeholder={translate("administration.displayNameOptional")} />
                    <Select<string>
                        value={newUserRole}
                        onChange={setNewUserRole}
                        options={[
                            { label: translate("administration.user_f6a2fa"), value: "user" },
                            { label: translate("administration.administrator"), value: "admin" },
                        ]}
                    />
                </div>
            </Modal>

            <Modal
                title={translate("administration.adjustCredits_8df211", { value0: creditUser ? `：${adminCreditUserLabel(creditUser)}` : "" })}
                open={Boolean(creditUser)}
                confirmLoading={creditSaving}
                onOk={() => void saveCreditAdjustment()}
                onCancel={() => setCreditUser(null)}
                okText={translate("administration.confirmAdjustment")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4">
                    <div className="text-sm text-[var(--studio-muted)]">
                        {translate("administration.availableCredits_2aa38d")}<span className="font-medium tabular-nums text-[var(--studio-ink)]">{creditUser?.creditBalance.toLocaleString(currentLanguageTag()) ?? 0}</span>
                    </div>
                    <InputNumber<string> stringMode value={creditChangeAmount === null ? null : String(creditChangeAmount)} precision={6} className="w-full" placeholder={translate("administration.positiveToAddNegativeToDeduct")} onChange={(value) => setCreditChangeAmount(value === null ? null : value)} />
                    <div className="pb-5">
                        <Input.TextArea value={creditReason} maxLength={200} showCount placeholder={translate("administration.reasonForAdjustment")} autoSize={{ minRows: 3, maxRows: 5 }} onChange={(event) => setCreditReason(event.target.value)} />
                    </div>
                </div>
            </Modal>

            <Modal
                title={remarkUser ? `${translate("administration.setUserRemark")}：${remarkUser.nickname || remarkUser.username || remarkUser.email}` : translate("administration.setUserRemark")}
                open={Boolean(remarkUser)}
                confirmLoading={remarkSaving}
                mask={{ closable: true }}
                onOk={() => void saveRemark()}
                onCancel={() => setRemarkUser(null)}
                okText={translate("administration.save")}
                cancelText={translate("administration.cancel")}
            >
                <div className="py-2">
                    <Input
                        value={remarkValue}
                        maxLength={20}
                        showCount
                        allowClear
                        placeholder={translate("administration.userRemarkPlaceholder")}
                        onChange={(event) => setRemarkValue(event.target.value)}
                        onPressEnter={() => void saveRemark()}
                    />
                </div>
            </Modal>
        </div>
    );
}

function NotificationManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const [notifications, setNotifications] = useState<SystemNotification[]>([]);
    const [typeFilter, setTypeFilter] = useState<"all" | NotificationType>("all");
    const [loading, setLoading] = useState(false);
    const [createOpen, setCreateOpen] = useState(false);
    const [newTitle, setNewTitle] = useState("");
    const [newContent, setNewContent] = useState("");
    const [newImageUrl, setNewImageUrl] = useState("");
    const [newTargetPath, setNewTargetPath] = useState("");
    const [newTargetModel, setNewTargetModel] = useState("");
    const [newActionLabel, setNewActionLabel] = useState("");
    const [uploadingCreateImage, setUploadingCreateImage] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [editId, setEditId] = useState<number | null>(null);
    const [editTitle, setEditTitle] = useState("");
    const [editContent, setEditContent] = useState("");
    const [editImageUrl, setEditImageUrl] = useState("");
    const [editTargetPath, setEditTargetPath] = useState("");
    const [editTargetModel, setEditTargetModel] = useState("");
    const [editActionLabel, setEditActionLabel] = useState("");
    const [uploadingEditImage, setUploadingEditImage] = useState(false);
    const [bannerModalMode, setBannerModalMode] = useState<"create" | "edit" | null>(null);
    const [bannerEditId, setBannerEditId] = useState<number | null>(null);
    const [bannerTitle, setBannerTitle] = useState("");
    const [bannerActionType, setBannerActionType] = useState<BannerActionType>("trial");
    const [bannerTargetPath, setBannerTargetPath] = useState("/image");
    const [bannerTargetModel, setBannerTargetModel] = useState("");
    const [bannerActionLabel, setBannerActionLabel] = useState("");
    const [bannerCountdownEndAt, setBannerCountdownEndAt] = useState<Dayjs | null>(null);
    const [savingBanner, setSavingBanner] = useState(false);
    const [assetPickerTarget, setAssetPickerTarget] = useState<"create" | "edit" | null>(null);
    const [previewNotification, setPreviewNotification] = useState<SystemNotification | null>(null);
    const [previewBanner, setPreviewBanner] = useState<SystemNotification | null>(null);
    const createImageInputRef = useRef<HTMLInputElement>(null);
    const editImageInputRef = useRef<HTMLInputElement>(null);

    const loadNotifications = useCallback(async () => {
        setLoading(true);
        try {
            const result = await listAdminNotifications(typeFilter === "all" ? undefined : typeFilter);
            setNotifications(result.notifications || []);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToLoadAnnouncements"));
        } finally {
            setLoading(false);
        }
    }, [message, typeFilter]);

    useEffect(() => {
        void loadNotifications();
    }, [loadNotifications]);

    const handleUploadAnnouncementImage = async (file: File | undefined, target: "create" | "edit") => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        const setUploading = target === "create" ? setUploadingCreateImage : setUploadingEditImage;
        const setUrl = target === "create" ? setNewImageUrl : setEditImageUrl;
        setUploading(true);
        try {
            const uploaded = await uploadImage(file);
            setUrl(uploaded.url);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleOpenAssetPicker = (target: "create" | "edit") => {
        void useAssetStore.getState().hydrateAssets();
        setAssetPickerTarget(target);
    };

    const handleInsertAssetImage = async (payload: InsertAssetPayload) => {
        const target = assetPickerTarget;
        if (!target) return;
        if (payload.kind !== "image") {
            message.warning("请选择图片类型的资产");
            return;
        }
        setAssetPickerTarget(null);
        const setUploading = target === "create" ? setUploadingCreateImage : setUploadingEditImage;
        const setUrl = target === "create" ? setNewImageUrl : setEditImageUrl;
        const directUrl = payload.objectStorage?.url?.trim() || (/^https?:\/\//i.test(payload.dataUrl || "") ? payload.dataUrl.trim() : "");
        if (directUrl) {
            setUrl(directUrl);
            return;
        }
        if (!payload.dataUrl) {
            message.error("所选资产缺少有效图片地址");
            return;
        }
        setUploading(true);
        try {
            const uploaded = await uploadImage(payload.dataUrl);
            setUrl(uploaded.url);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片上传失败");
        } finally {
            setUploading(false);
        }
    };

    const handleCreate = async () => {
        const title = newTitle.trim();
        const content = newContent.trim();
        const imageUrl = newImageUrl.trim();
        if (!title && !content && !imageUrl) {
            message.warning("标题、内容和图片至少填写一项");
            return;
        }
        try {
            await createAdminNotification({
                title,
                content,
                imageUrl: imageUrl || null,
                targetPath: newTargetPath.trim() || null,
                targetModel: newTargetPath.trim() ? newTargetModel.trim() || null : null,
                actionLabel: newTargetPath.trim() ? newActionLabel.trim() || null : null,
            });
            message.success(translate("administration.announcementCreated"));
            setCreateOpen(false);
            setNewTitle("");
            setNewContent("");
            setNewImageUrl("");
            setNewTargetPath("");
            setNewTargetModel("");
            setNewActionLabel("");
            await loadNotifications();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToCreateAnnouncement"));
        }
    };

    const openCreateBanner = () => {
        setBannerEditId(null);
        setBannerTitle("");
        setBannerActionType("trial");
        setBannerTargetPath("/image");
        setBannerTargetModel("");
        setBannerActionLabel("");
        setBannerCountdownEndAt(null);
        setBannerModalMode("create");
    };

    const openEditBanner = (record: SystemNotification) => {
        setBannerEditId(record.id);
        setBannerTitle(record.title || "");
        setBannerActionType(record.bannerActionType === "recharge" ? "recharge" : "trial");
        setBannerTargetPath(record.targetPath || "/image");
        setBannerTargetModel(record.targetModel || "");
        setBannerActionLabel(record.actionLabel || "");
        setBannerCountdownEndAt(record.countdownEndAt ? dayjs(record.countdownEndAt) : null);
        setBannerModalMode("edit");
    };

    const handleSaveBanner = async () => {
        const title = bannerTitle.trim();
        if (!title) {
            message.warning("请输入横幅通知文案");
            return;
        }
        const isRecharge = bannerActionType === "recharge";
        const targetPath = isRecharge ? BANNER_RECHARGE_PATH : bannerTargetPath.trim();
        const targetModel = isRecharge ? null : bannerTargetModel.trim() || null;
        if (!isRecharge) {
            if (!targetPath) {
                message.warning("请选择试用跳转页面");
                return;
            }
            const capability = announcementTargetCapability(targetPath);
            if (!targetModel && capability && selectableModelsByCapability(effectiveConfig, capability).length > 0) {
                message.warning("请选择跳转后预选的具体模型");
                return;
            }
        }
        const payload = {
            title,
            notificationType: "banner" as const,
            bannerActionType,
            targetPath,
            targetModel,
            actionLabel: bannerActionLabel.trim() || null,
            countdownEndAt: bannerCountdownEndAt ? bannerCountdownEndAt.toISOString() : null,
        };
        setSavingBanner(true);
        try {
            if (bannerModalMode === "edit" && bannerEditId !== null) {
                await updateAdminNotification({ id: bannerEditId, ...payload });
                message.success("横幅通知已更新");
            } else {
                await createAdminNotification(payload);
                message.success("横幅通知已创建");
            }
            setBannerModalMode(null);
            setBannerEditId(null);
            await loadNotifications();
            void useNotificationStore.getState().loadBanners({ force: true });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存横幅通知失败");
        } finally {
            setSavingBanner(false);
        }
    };

    const handleEdit = (record: SystemNotification) => {
        if (record.notificationType === "banner") {
            openEditBanner(record);
            return;
        }
        setEditId(record.id);
        setEditTitle(record.title || "");
        setEditContent(record.content || "");
        setEditImageUrl(record.imageUrl || "");
        setEditTargetPath(record.targetPath || "");
        setEditTargetModel(record.targetModel || "");
        setEditActionLabel(record.actionLabel || "");
        setEditOpen(true);
    };

    const handleEditSave = async () => {
        if (editId === null) return;
        const title = editTitle.trim();
        const content = editContent.trim();
        const imageUrl = editImageUrl.trim();
        if (!title && !content && !imageUrl) {
            message.warning("标题、内容和图片至少填写一项");
            return;
        }
        try {
            await updateAdminNotification({
                id: editId,
                notificationType: "announcement",
                title,
                content,
                imageUrl: imageUrl || null,
                targetPath: editTargetPath.trim() || null,
                targetModel: editTargetPath.trim() ? editTargetModel.trim() || null : null,
                actionLabel: editTargetPath.trim() ? editActionLabel.trim() || null : null,
            });
            message.success(translate("administration.announcementUpdated"));
            setEditOpen(false);
            setEditId(null);
            setEditImageUrl("");
            setEditTargetPath("");
            setEditTargetModel("");
            setEditActionLabel("");
            await loadNotifications();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateAnnouncement"));
        }
    };

    const handlePublish = (id: number) => {
        modal.confirm({
            title: translate("administration.confirmPublish"),
            content: translate("administration.allUsersWillSeeThisAnnouncementAfterPublishingPublish"),
            okText: translate("administration.publish"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await publishAdminNotification(id);
                    message.success(translate("administration.announcementPublished"));
                    await loadNotifications();
                    void useNotificationStore.getState().loadBanners({ force: true });
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToPublishAnnouncement"));
                }
            },
        });
    };

    const handleDelete = (record: SystemNotification) => {
        const label = record.notificationType === "banner" ? "横幅通知" : "公告";
        modal.confirm({
            title: `确认删除该${label}？`,
            content: `删除后用户将不再看到该${label}，且无法恢复。`,
            okText: translate("administration.delete"),
            okType: "danger",
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminNotification(record.id);
                    message.success(`${label}已删除`);
                    await loadNotifications();
                    void useNotificationStore.getState().loadBanners({ force: true });
                    void useNotificationStore.getState().loadNotifications({ force: true });
                } catch (error) {
                    message.error(error instanceof Error ? error.message : `删除${label}失败`);
                }
            },
        });
    };

    const columns: ColumnsType<SystemNotification> = [
        {
            title: "类型",
            dataIndex: "notificationType",
            width: 100,
            render: (type?: NotificationType) =>
                type === "banner" ? <Tag color="blue">横幅通知</Tag> : <Tag>公告</Tag>,
        },
        {
            title: translate("administration.title"),
            dataIndex: "title",
            ellipsis: true,
            render: (text: string, record) => text?.trim() || (record.imageUrl ? "（图片公告）" : "-"),
        },
        { title: translate("administration.content"), dataIndex: "content", ellipsis: true, render: (text: string) => text || "-" },
        {
            title: "图片",
            dataIndex: "imageUrl",
            width: 96,
            render: (url?: string | null) =>
                url ? (
                    <AntdImage src={url} alt="公告图片" width={48} height={32} className="rounded object-cover" />
                ) : (
                    "-"
                ),
        },
        {
            title: "引导跳转",
            dataIndex: "targetPath",
            width: 240,
            render: (path: string | null | undefined, record) => {
                if (record.notificationType === "banner") {
                    const isRecharge = record.bannerActionType === "recharge";
                    return (
                        <div className="space-y-0.5 text-xs">
                            <div className="flex flex-wrap items-center gap-1 font-medium text-[var(--studio-ink)]">
                                <Tag color={isRecharge ? "gold" : "cyan"} className="mr-0!">
                                    {isRecharge ? "充值" : "试用"}
                                </Tag>
                                <span>
                                    {resolveBannerActionLabel(record)} → {path || "-"}
                                </span>
                            </div>
                            {record.targetModel ? (
                                <div className="truncate text-[var(--studio-muted)]" title={modelOptionLabel(effectiveConfig, record.targetModel)}>
                                    模型：{modelOptionLabel(effectiveConfig, record.targetModel)}
                                </div>
                            ) : null}
                            {record.countdownEndAt ? (
                                <div className="text-[var(--studio-faint)]">
                                    倒计时截止：{new Date(record.countdownEndAt).toLocaleString(currentLanguageTag())}
                                </div>
                            ) : null}
                        </div>
                    );
                }
                return path ? (
                    <div className="space-y-0.5 text-xs">
                        <div className="font-medium text-[var(--studio-ink)]">
                            {record.actionLabel?.trim() || "去试一试"} → {path}
                        </div>
                        {record.targetModel ? (
                            <div className="truncate text-[var(--studio-muted)]" title={modelOptionLabel(effectiveConfig, record.targetModel)}>
                                {modelOptionLabel(effectiveConfig, record.targetModel)}
                            </div>
                        ) : null}
                    </div>
                ) : (
                    "-"
                );
            },
        },
        {
            title: translate("administration.priority"),
            dataIndex: "priority",
            width: 100,
            render: (priority: string) => (priority === "high" ? <Tag color="red">{translate("administration.high")}</Tag> : <Tag>{translate("administration.regular")}</Tag>),
        },
        {
            title: translate("administration.status"),
            dataIndex: "status",
            width: 100,
            render: (status: number) => (status === 1 ? <Tag color="green">{translate("administration.published")}</Tag> : <Tag>{translate("administration.draft")}</Tag>),
        },
        {
            title: translate("administration.publishedAt"),
            dataIndex: "publishedAt",
            width: 180,
            render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-"),
        },
        {
            title: translate("administration.createdAt"),
            dataIndex: "createdAt",
            width: 180,
            render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-"),
        },
        {
            title: translate("administration.actions"),
            width: 260,
            render: (_, record) => (
                <span className="inline-flex gap-1">
                    <Button
                        size="small"
                        onClick={() => {
                            if (record.notificationType === "banner") setPreviewBanner(record);
                            else setPreviewNotification(record);
                        }}
                    >
                        预览
                    </Button>
                    <Button size="small" onClick={() => handleEdit(record)}>
                        {translate("administration.edit")}</Button>
                    {record.status === 0 ? (
                        <Button size="small" icon={<Send className="size-3.5" />} onClick={() => handlePublish(record.id)}>
                            {translate("administration.publish")}</Button>
                    ) : null}
                    <Button size="small" danger onClick={() => handleDelete(record)}>
                        {translate("administration.delete")}
                    </Button>
                </span>
            ),
        },
    ];

    const renderImageUploader = (target: "create" | "edit", imageUrl: string, uploading: boolean) => {
        const inputRef = target === "create" ? createImageInputRef : editImageInputRef;
        const clearUrl = target === "create" ? () => setNewImageUrl("") : () => setEditImageUrl("");
        return (
            <div className="space-y-2">
                <input
                    ref={inputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        void handleUploadAnnouncementImage(file, target);
                    }}
                />
                <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-[var(--studio-ink)]">公告图片（可选）</label>
                    <div className="flex items-center gap-2">
                        <Button size="small" icon={<ImageIcon className="size-3.5" />} disabled={uploading} onClick={() => handleOpenAssetPicker(target)}>
                            从我的资产选择
                        </Button>
                        <Button size="small" icon={<Upload className="size-3.5" />} loading={uploading} onClick={() => inputRef.current?.click()}>
                            {imageUrl ? "更换图片" : "上传图片"}
                        </Button>
                        {imageUrl ? (
                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} disabled={uploading} onClick={clearUrl}>
                                移除
                            </Button>
                        ) : null}
                    </div>
                </div>
                {imageUrl ? (
                    <div className="flex justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-2">
                        <AntdImage src={imageUrl} alt="公告图片预览" className="max-h-48 w-auto object-contain" />
                    </div>
                ) : (
                    <div className="rounded-lg border border-dashed border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3 py-4 text-center text-xs text-[var(--studio-muted)]">
                        支持纯图片公告；标题、内容、图片三者至少填写一项
                    </div>
                )}
            </div>
        );
    };

    const renderActionFields = (
        targetPath: string,
        setTargetPath: (value: string) => void,
        targetModel: string,
        setTargetModel: (value: string) => void,
        actionLabel: string,
        setActionLabel: (value: string) => void,
    ) => {
        const capability = announcementTargetCapability(targetPath);
        return (
            <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                <div className="text-xs font-semibold text-[var(--studio-ink)]">点击引导跳转（可选）</div>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">目标页面</label>
                        <Select
                            allowClear
                            value={targetPath || undefined}
                            placeholder="选择跳转页面（留空则无跳转按钮）"
                            className="w-full!"
                            options={ANNOUNCEMENT_TARGET_PAGE_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(value) => {
                                const nextPath = value || "";
                                setTargetPath(nextPath);
                                if (!nextPath) {
                                    setTargetModel("");
                                    setActionLabel("");
                                } else {
                                    const nextCap = announcementTargetCapability(nextPath);
                                    if (nextCap && nextCap !== capability) {
                                        setTargetModel("");
                                    }
                                }
                            }}
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">按钮文案</label>
                        <Input
                            value={actionLabel}
                            maxLength={32}
                            disabled={!targetPath}
                            placeholder="默认：去试一试"
                            onChange={(e) => setActionLabel(e.target.value)}
                        />
                    </div>
                </div>
                {targetPath ? (
                    <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                            <label className="block text-xs font-medium text-[var(--studio-ink)]">跳转后预选模型（可选）</label>
                            {targetModel ? (
                                <button
                                    type="button"
                                    className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                    onClick={() => setTargetModel("")}
                                >
                                    清除模型
                                </button>
                            ) : null}
                        </div>
                        <ModelPicker
                            config={effectiveConfig}
                            value={targetModel}
                            onChange={setTargetModel}
                            capability={capability}
                            fullWidth
                            placeholder="可选：选择用户点击后自动切换的模型"
                        />
                    </div>
                ) : null}
            </div>
        );
    };

    const bannerTargetCapability = announcementTargetCapability(bannerTargetPath);

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Segmented
                    value={typeFilter}
                    onChange={(value) => setTypeFilter(value as "all" | NotificationType)}
                    options={[
                        { label: "全部", value: "all" },
                        { label: "公告", value: "announcement" },
                        { label: "横幅通知", value: "banner" },
                    ]}
                />
                <Space>
                    <Button icon={<Plus className="size-4" />} onClick={openCreateBanner}>
                        新建横幅通知
                    </Button>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                        {translate("administration.newAnnouncement")}</Button>
                </Space>
            </div>
            <Table rowKey="id" columns={columns} dataSource={notifications} loading={loading} pagination={false} />

            <Modal
                title={translate("administration.newAnnouncement")}
                open={createOpen}
                width={580}
                mask={{ closable: false }}
                onOk={handleCreate}
                okButtonProps={{ disabled: uploadingCreateImage }}
                onCancel={() => setCreateOpen(false)}
                okText={translate("administration.create")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4 pt-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.announcementTitle")}（可选）</label>
                        <Input value={newTitle} maxLength={200} onChange={(e) => setNewTitle(e.target.value)} placeholder="可选，留空可仅发送正文或图片" />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.content")}（可选）</label>
                        <Input.TextArea value={newContent} onChange={(e) => setNewContent(e.target.value)} rows={4} placeholder={translate("administration.announcementContentOptional")} />
                    </div>
                    {renderImageUploader("create", newImageUrl, uploadingCreateImage)}
                    {renderActionFields(newTargetPath, setNewTargetPath, newTargetModel, setNewTargetModel, newActionLabel, setNewActionLabel)}
                </div>
            </Modal>

            <Modal
                title={translate("administration.editAnnouncement")}
                open={editOpen}
                width={580}
                mask={{ closable: false }}
                onOk={handleEditSave}
                okButtonProps={{ disabled: uploadingEditImage }}
                onCancel={() => setEditOpen(false)}
                okText={translate("administration.save")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4 pt-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.announcementTitle")}（可选）</label>
                        <Input value={editTitle} maxLength={200} onChange={(e) => setEditTitle(e.target.value)} placeholder="可选，留空可仅发送正文或图片" />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">{translate("administration.content")}（可选）</label>
                        <Input.TextArea value={editContent} onChange={(e) => setEditContent(e.target.value)} rows={4} placeholder={translate("administration.announcementContentOptional")} />
                    </div>
                    {renderImageUploader("edit", editImageUrl, uploadingEditImage)}
                    {renderActionFields(editTargetPath, setEditTargetPath, editTargetModel, setEditTargetModel, editActionLabel, setEditActionLabel)}
                </div>
            </Modal>

            <AssetPickerModal
                open={assetPickerTarget !== null}
                defaultTab="image"
                onInsert={(payload) => void handleInsertAssetImage(payload)}
                onClose={() => setAssetPickerTarget(null)}
            />

            <AnnouncementPopupPreviewModal
                notification={previewNotification}
                onClose={() => setPreviewNotification(null)}
                onTryAction={(item) => {
                    const modelText = item.targetModel ? `，并预选模型「${modelOptionLabel(effectiveConfig, item.targetModel)}」` : "";
                    message.info(`预览模式：点击后将跳转到 ${item.targetPath}${modelText}`);
                }}
            />

            <Modal
                title={bannerModalMode === "edit" ? "编辑横幅通知" : "新建横幅通知"}
                open={bannerModalMode !== null}
                width={580}
                mask={{ closable: false }}
                onOk={() => void handleSaveBanner()}
                confirmLoading={savingBanner}
                onCancel={() => {
                    setBannerModalMode(null);
                    setBannerEditId(null);
                }}
                okText={bannerModalMode === "edit" ? translate("administration.save") : translate("administration.create")}
                cancelText={translate("administration.cancel")}
            >
                <div className="flex flex-col gap-4 pt-2">
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">横幅文案</label>
                        <Input
                            value={bannerTitle}
                            maxLength={200}
                            onChange={(e) => setBannerTitle(e.target.value)}
                            placeholder="例如：SD2.5 Flash 限时低价体验，点击立即试用"
                        />
                    </div>
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">跳转类型</label>
                        <Segmented
                            value={bannerActionType}
                            onChange={(value) => {
                                const nextType = value as BannerActionType;
                                setBannerActionType(nextType);
                                if (nextType === "trial" && !bannerTargetPath) {
                                    setBannerTargetPath("/image");
                                }
                            }}
                            options={[
                                { label: "试用", value: "trial" },
                                { label: "充值", value: "recharge" },
                            ]}
                        />
                    </div>
                    {bannerActionType === "trial" ? (
                        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">目标页面</label>
                                    <Select
                                        value={bannerTargetPath || undefined}
                                        placeholder="选择试用页面"
                                        className="w-full!"
                                        options={ANNOUNCEMENT_TARGET_PAGE_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                                        onChange={(value) => {
                                            const nextPath = value || "";
                                            setBannerTargetPath(nextPath);
                                            const nextCap = announcementTargetCapability(nextPath);
                                            if (nextCap && nextCap !== bannerTargetCapability) {
                                                setBannerTargetModel("");
                                            }
                                        }}
                                    />
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">按钮文案（可选）</label>
                                    <Input
                                        value={bannerActionLabel}
                                        maxLength={32}
                                        placeholder="默认：去试用"
                                        onChange={(e) => setBannerActionLabel(e.target.value)}
                                    />
                                </div>
                            </div>
                            <div>
                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                    <label className="block text-xs font-medium text-[var(--studio-ink)]">预选模型</label>
                                    {bannerTargetModel ? (
                                        <button
                                            type="button"
                                            className="cursor-pointer text-xs! text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                            onClick={() => setBannerTargetModel("")}
                                        >
                                            清除模型
                                        </button>
                                    ) : null}
                                </div>
                                <ModelPicker
                                    config={effectiveConfig}
                                    value={bannerTargetModel}
                                    onChange={setBannerTargetModel}
                                    capability={bannerTargetCapability}
                                    fullWidth
                                    placeholder="选择点击横幅后自动选中的模型"
                                />
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3">
                            <div className="text-xs text-[var(--studio-muted)]">
                                用户点击横幅后将直接跳转至购买积分页面（{BANNER_RECHARGE_PATH}）。
                            </div>
                            <div>
                                <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">按钮文案（可选）</label>
                                <Input
                                    value={bannerActionLabel}
                                    maxLength={32}
                                    placeholder="默认：立即充值"
                                    onChange={(e) => setBannerActionLabel(e.target.value)}
                                />
                            </div>
                        </div>
                    )}
                    <div>
                        <label className="mb-1.5 block text-xs font-medium text-[var(--studio-ink)]">倒计时结束时间（可选）</label>
                        <DatePicker
                            showTime
                            allowClear
                            value={bannerCountdownEndAt}
                            onChange={(value) => setBannerCountdownEndAt(value)}
                            format="YYYY-MM-DD HH:mm:ss"
                            placeholder="不填则不显示倒计时"
                            className="w-full!"
                        />
                    </div>
                </div>
            </Modal>

            <Modal
                title="横幅通知预览"
                open={previewBanner !== null}
                width={880}
                footer={null}
                onCancel={() => setPreviewBanner(null)}
            >
                {previewBanner ? (
                    <div className="space-y-3 pt-2">
                        <div className="overflow-hidden rounded-lg border border-[var(--studio-line)]">
                            <NotificationBannerBar
                                banner={previewBanner}
                                onAction={(item) => {
                                    if (item.bannerActionType === "recharge") {
                                        message.info(`预览模式：点击后将跳转到购买积分页面（${BANNER_RECHARGE_PATH}）`);
                                        return;
                                    }
                                    const modelText = item.targetModel ? `，并选中模型「${modelOptionLabel(effectiveConfig, item.targetModel)}」` : "";
                                    message.info(`预览模式：点击后将跳转到 ${item.targetPath}${modelText}`);
                                }}
                                onClose={() => message.info("预览模式：用户点击右侧关闭按钮后将在本次会话内隐藏该横幅")}
                            />
                        </div>
                        <div className="text-xs text-[var(--studio-muted)]">
                            实际效果将全宽显示在用户端所有非管理后台页面的最上方。
                        </div>
                    </div>
                ) : null}
            </Modal>
        </div>
    );
}

type PromptFormValues = {
    title: string;
    prompt: string;
    category: string;
    tagsText?: string;
    coverUrl?: string;
    preview?: string;
    githubUrl?: string;
    sortOrder?: number;
    status?: number;
};

function PromptManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<PromptFormValues>();
    const [prompts, setPrompts] = useState<ServerPrompt[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState<string | undefined>();
    const [status, setStatus] = useState<number | undefined>();
    const [editOpen, setEditOpen] = useState(false);
    const [editingPrompt, setEditingPrompt] = useState<ServerPrompt | null>(null);
    const [categoryOptions, setCategoryOptions] = useState<string[]>([]);
    const [coverMode, setCoverMode] = useState<"upload" | "url">("upload");
    const [coverFile, setCoverFile] = useState<File | null>(null);
    const [coverPreview, setCoverPreview] = useState("");
    const [saving, setSaving] = useState(false);
    const coverInputRef = useRef<HTMLInputElement>(null);

    const selectCoverFile = (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview);
        setCoverFile(file);
        setCoverPreview(URL.createObjectURL(file));
    };

    const previewCoverUrl = () => {
        const url = String(form.getFieldValue("coverUrl") || "").trim();
        if (!/^https?:\/\//i.test(url)) {
            message.error(translate("administration.enterAValidImageURL"));
            return;
        }
        if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview);
        setCoverFile(null);
        setCoverPreview(url);
    };

    const closeEdit = () => {
        if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview);
        setCoverPreview("");
        setCoverFile(null);
        setEditOpen(false);
    };

    const loadPrompts = useCallback(
        async (nextPage = page) => {
            setLoading(true);
            try {
                const result = await listAdminPrompts({
                    page: nextPage,
                    pageSize: PAGE_SIZE,
                    keyword: keyword || undefined,
                    category,
                    status,
                });
                setPrompts(result.items);
                setTotal(result.total);
                setCategoryOptions(result.categories || []);
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadPrompts"));
            } finally {
                setLoading(false);
            }
        },
        [category, keyword, message, page, status],
    );

    useEffect(() => {
        void loadPrompts(page);
    }, [loadPrompts, page]);

    const openCreate = () => {
        setEditingPrompt(null);
        setCoverMode("upload");
        setCoverFile(null);
        setCoverPreview("");
        form.setFieldsValue({ status: 1, sortOrder: 1000, title: "", prompt: "", category: "", tagsText: "", coverUrl: "", preview: "", githubUrl: "" });
        setEditOpen(true);
    };

    const openEdit = (prompt: ServerPrompt) => {
        setEditingPrompt(prompt);
        setCoverMode(prompt.coverUrl ? "url" : "upload");
        setCoverFile(null);
        setCoverPreview(prompt.coverUrl || "");
        form.setFieldsValue({
            title: prompt.title,
            prompt: prompt.prompt,
            category: prompt.category,
            tagsText: prompt.tags.join("，"),
            coverUrl: prompt.coverUrl,
            preview: prompt.preview,
            githubUrl: prompt.githubUrl,
            sortOrder: prompt.sortOrder ?? 1000,
            status: prompt.status ?? 1,
        });
        setEditOpen(true);
    };

    const savePrompt = async () => {
        let values: PromptFormValues;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }
        setSaving(true);
        try {
            let coverUrlValue = values.coverUrl?.trim() || "";
            if (coverFile) {
                const uploaded = await uploadImage(coverFile);
                coverUrlValue = uploaded.url;
            }
            const input = {
                title: values.title.trim(),
                prompt: values.prompt.trim(),
                category: values.category.trim(),
                tags: splitTags(values.tagsText),
                coverUrl: coverUrlValue,
                preview: values.preview?.trim() || "",
                sourceUrl: values.githubUrl?.trim() || "",
                status: values.status ?? 1,
                sortOrder: values.sortOrder ?? 1000,
            };
            if (editingPrompt) {
                await updateAdminPrompt({ id: editingPrompt.id, ...input });
                message.success(translate("administration.promptUpdated"));
            } else {
                await createAdminPrompt(input);
                message.success(translate("administration.promptCreated"));
            }
            closeEdit();
            await loadPrompts(editingPrompt ? page : 1);
            if (!editingPrompt) setPage(1);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToSavePrompt"));
        } finally {
            setSaving(false);
        }
    };

    const handleStatusChange = (prompt: ServerPrompt) => {
        const nextStatus = prompt.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enablePrompt") : translate("administration.disablePrompt"),
            content: nextStatus === 1 ? translate("administration.enabledPromptsAppearInThePromptLibrary") : translate("administration.disabledPromptsAreHiddenFromUsers"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await updateAdminPromptStatus(prompt.id, nextStatus);
                    message.success(translate("administration.promptStatusUpdated"));
                    await loadPrompts(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUpdatePromptStatus"));
                }
            },
        });
    };

    const handleDelete = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deletePrompt"),
            content: translate("administration.thesePromptsWillDisappearFromUserAndAdminLists"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminPrompts(ids);
                    message.success(translate("administration.promptDeleted"));
                    setSelectedRowKeys([]);
                    const nextPage = prompts.length <= ids.length && page > 1 ? page - 1 : page;
                    setPage(nextPage);
                    await loadPrompts(nextPage);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToDeletePrompt"));
                }
            },
        });
    };

    const handleSearch = () => {
        setPage(1);
        void loadPrompts(1);
    };

    const toggleSelectedPrompt = (promptId: number, checked: boolean) => {
        setSelectedRowKeys((keys) => (checked ? Array.from(new Set([...keys, promptId])) : keys.filter((key) => key !== promptId)));
    };

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    <Input.Search
                        placeholder={translate("administration.searchTitleContentOrCategory")}
                        value={keyword}
                        onChange={(event) => setKeyword(event.target.value)}
                        onSearch={handleSearch}
                        className="w-64"
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        allowClear
                    />
                    <Select<string>
                        placeholder={translate("administration.category")}
                        value={category}
                        onChange={(value) => {
                            setCategory(value);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        onClear={() => {
                            setCategory(undefined);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        allowClear
                        showSearch
                        className="w-44"
                        options={categoryOptions.map((item) => ({ label: item, value: item }))}
                    />
                    <Select<number>
                        placeholder={translate("administration.status")}
                        value={status}
                        onChange={(value) => {
                            setStatus(value);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        onClear={() => {
                            setStatus(undefined);
                            setPage(1);
                            void loadPrompts(1);
                        }}
                        allowClear
                        className="w-28"
                        options={[
                            { label: translate("administration.enable"), value: 1 },
                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                        ]}
                    />
                    <Button danger disabled={!selectedRowKeys.length} icon={<Trash2 className="size-4" />} onClick={() => handleDelete(selectedRowKeys.map(Number))}>
                        {translate("administration.deleteSelected")}</Button>
                </div>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                    {translate("administration.addPrompt")}</Button>
            </div>
            {loading ? (
                <div className="studio-empty flex min-h-60 items-center justify-center">
                    <span className="text-sm">{translate("administration.loading")}</span>
                </div>
            ) : prompts.length ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {prompts.map((prompt) => {
                        const selected = selectedRowKeys.includes(prompt.id);
                        return (
                            <article key={prompt.id} className="studio-panel-solid group flex min-h-[360px] flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-[var(--studio-primary-line)]">
                                <div className="relative aspect-[4/3] overflow-hidden bg-[var(--studio-media)]">
                                    {prompt.coverUrl ? (
                                        <img src={prompt.coverUrl} alt={prompt.title} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                                    ) : (
                                        <div className="studio-empty flex h-full w-full items-center justify-center text-xs">{translate("administration.noCover")}</div>
                                    )}
                                    <label className="absolute left-3 top-3 inline-flex cursor-pointer items-center rounded-md border border-[var(--studio-line)] bg-[var(--studio-glass-strong)] px-2 py-1 text-xs backdrop-blur">
                                        <input type="checkbox" className="mr-1.5" checked={selected} onChange={(event) => toggleSelectedPrompt(prompt.id, event.target.checked)} />
                                        {translate("administration.select")}</label>
                                    <Tag color={prompt.status === 1 ? "green" : "red"} className="absolute right-3 top-3 m-0">
                                        {prompt.status === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}
                                    </Tag>
                                </div>
                                <div className="flex min-h-0 flex-1 flex-col p-4">
                                    <div className="flex items-start justify-between gap-3">
                                        <h3 className="studio-title line-clamp-2 text-sm font-semibold leading-5">{prompt.title}</h3>
                                        <span className="studio-caption shrink-0 text-xs">#{prompt.sortOrder ?? 1000}</span>
                                    </div>
                                    <p className="studio-subtitle mt-2 line-clamp-4 text-xs leading-5">{prompt.prompt}</p>
                                    <div className="mt-3 flex flex-wrap gap-1.5">
                                        <Tag className="m-0 text-[11px]">{prompt.category}</Tag>
                                        {prompt.tags.slice(0, 3).map((tag) => (
                                            <Tag key={tag} className="m-0 text-[11px]">
                                                {tag}
                                            </Tag>
                                        ))}
                                        {prompt.tags.length > 3 ? <Tag className="m-0 text-[11px]">+{prompt.tags.length - 3}</Tag> : null}
                                    </div>
                                    <div className="mt-auto pt-4">
                                        <div className="studio-caption mb-3 text-xs">{translate("administration.updated")}{prompt.updatedAt ? new Date(prompt.updatedAt).toLocaleString(currentLanguageTag()) : "-"}</div>
                                        <div className="grid grid-cols-3 gap-2">
                                            <Button size="small" icon={<Edit className="size-3.5" />} onClick={() => openEdit(prompt)}>
                                                {translate("administration.edit")}</Button>
                                            <Button size="small" icon={<Power className="size-3.5" />} onClick={() => handleStatusChange(prompt)}>
                                                {prompt.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}
                                            </Button>
                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => handleDelete([prompt.id])}>
                                                {translate("administration.delete")}</Button>
                                        </div>
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            ) : (
                <div className="studio-empty flex min-h-60 items-center justify-center text-sm">{translate("administration.noPrompts")}</div>
            )}
            <div className="mt-4 flex justify-end">
                <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
            </div>

            <Modal title={editingPrompt ? translate("administration.editPrompt") : translate("administration.addPrompt")} open={editOpen} onOk={savePrompt} onCancel={closeEdit} okText={translate("administration.save")} cancelText={translate("administration.cancel")} confirmLoading={saving} width={880}>
                <Form form={form} layout="vertical" className="mt-2">
                    <div className="flex h-[560px] gap-5">
                        <div className="flex w-60 shrink-0 flex-col gap-3">
                            <div className="studio-empty flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-media)]">
                                {coverPreview ? (
                                    <img src={coverPreview} alt={translate("administration.coverPreview")} className="h-full w-full object-contain" />
                                ) : (
                                    <span className="text-xs">{translate("administration.noCover")}</span>
                                )}
                            </div>
                            <Segmented
                                block
                                value={coverMode}
                                onChange={(value) => setCoverMode(value as "upload" | "url")}
                                options={[
                                    { label: translate("administration.uploadImage"), value: "upload" },
                                    { label: translate("administration.uploadURL"), value: "url" },
                                ]}
                            />
                            <input
                                ref={coverInputRef}
                                type="file"
                                accept="image/*"
                                hidden
                                onChange={(event) => {
                                    selectCoverFile(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            {coverMode === "upload" ? (
                                <>
                                    <Form.Item name="coverUrl" hidden className="mb-0">
                                        <Input />
                                    </Form.Item>
                                    <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                        {translate("administration.selectImageAndPreview")}</Button>
                                    {coverFile ? <div className="studio-caption truncate text-xs">{coverFile.name}</div> : null}
                                </>
                            ) : (
                                <>
                                    <Form.Item name="coverUrl" className="mb-0">
                                        <Input placeholder="https://..." allowClear onPressEnter={previewCoverUrl} />
                                    </Form.Item>
                                    <Button icon={<Upload className="size-3.5" />} onClick={previewCoverUrl}>
                                        {translate("administration.uploadAndPreview")}</Button>
                                </>
                            )}
                        </div>
                        <div className="min-w-0 flex-1 overflow-y-auto pr-1">
                            <Form.Item name="title" label={translate("administration.title")} rules={[{ required: true, message: translate("administration.enterATitle") }]}>
                                <Input placeholder={translate("administration.enterPromptTitle")} />
                            </Form.Item>
                            <Form.Item name="prompt" label={translate("administration.promptContent")} rules={[{ required: true, message: translate("administration.enterPromptContent") }]}>
                                <Input.TextArea rows={6} placeholder={translate("administration.enterPromptContent")} />
                            </Form.Item>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Form.Item name="category" label={translate("administration.category")} rules={[{ required: true, message: translate("administration.enterACategory") }]}>
                                    <Input placeholder={translate("administration.eGPhotographyPosterCharacter")} />
                                </Form.Item>
                                <Form.Item name="tagsText" label={translate("administration.tags")}>
                                    <Input placeholder={translate("administration.separateTagsWithCommas")} />
                                </Form.Item>
                            </div>
                            <Form.Item name="preview" label={translate("administration.previewContent")}>
                                <Input.TextArea rows={3} placeholder={translate("administration.markdownImagePreviewContent")} />
                            </Form.Item>
                            <Form.Item name="githubUrl" label={translate("administration.sourceURL")}>
                                <Input placeholder="https://..." />
                            </Form.Item>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Form.Item name="sortOrder" label={translate("administration.sort")}>
                                    <InputNumber className="w-full" min={0} precision={0} />
                                </Form.Item>
                                <Form.Item name="status" label={translate("administration.status")}>
                                    <Select<number>
                                        options={[
                                            { label: translate("administration.enable"), value: 1 },
                                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                                        ]}
                                    />
                                </Form.Item>
                            </div>
                        </div>
                    </div>
                </Form>
            </Modal>
        </div>
    );
}

type GenerationStyleFormValues = {
    generationType: "image" | "video";
    name: string;
    stylePrompt: string;
    coverUrl: string;
    category: string;
    sortOrder?: number;
    status?: number;
};

/**
 * 管理员维护图片和视频生成风格。
 *
 * @return 风格管理内容
 */
function GenerationStyleManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<GenerationStyleFormValues>();
    const [styles, setStyles] = useState<ServerGenerationStyle[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [keyword, setKeyword] = useState("");
    const [generationType, setGenerationType] = useState<"all" | "image" | "video">("all");
    const [status, setStatus] = useState<number | undefined>();
    const [loading, setLoading] = useState(false);
    const [refreshVersion, setRefreshVersion] = useState(0);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [editOpen, setEditOpen] = useState(false);
    const [editingStyle, setEditingStyle] = useState<ServerGenerationStyle | null>(null);
    const [previewStyle, setPreviewStyle] = useState<ServerGenerationStyle | null>(null);
    const [compressingStyles, setCompressingStyles] = useState<ReadonlySet<number>>(() => new Set());
    const [preparedCover, setPreparedCover] = useState<Awaited<ReturnType<typeof uploadGenerationStyleCover>> | null>(null);
    const [savingStyle, setSavingStyle] = useState(false);
    const [coverUploading, setCoverUploading] = useState(false);
    const coverInputRef = useRef<HTMLInputElement>(null);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const coverName = Form.useWatch("name", form) || translate("administration.styleCover");

    const loadStyles = useCallback(
        async (nextPage = page) => {
            setLoading(true);
            try {
                const result = await listAdminGenerationStyles({
                    page: nextPage,
                    pageSize: PAGE_SIZE,
                    keyword: keyword || undefined,
                    generationType,
                    status,
                });
                setStyles(result.styles);
                setTotal(result.total);
                setSelectedRowKeys((current) => current.filter((id) => result.styles.some((style) => style.id === Number(id))));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadStyles"));
            } finally {
                setLoading(false);
            }
        },
        [generationType, keyword, message, page, status],
    );

    useEffect(() => {
        void loadStyles(page);
    }, [loadStyles, page, refreshVersion]);

    const openCreate = () => {
        setPreparedCover(null);
        setEditingStyle(null);
        form.setFieldsValue({ generationType: "image", name: "", stylePrompt: "", coverUrl: "", category: "", sortOrder: 1000, status: 1 });
        setEditOpen(true);
    };

    const openEdit = (style: ServerGenerationStyle) => {
        setPreparedCover(null);
        setEditingStyle(style);
        form.setFieldsValue({
            generationType: style.generationType,
            name: style.name,
            stylePrompt: style.stylePrompt,
            coverUrl: style.coverUrl || "",
            category: style.category || "",
            sortOrder: style.sortOrder ?? 1000,
            status: style.status ?? 1,
        });
        setEditOpen(true);
    };

    const saveStyle = async () => {
        if (coverUploading || savingStyle) return;
        setSavingStyle(true);
        try {
            const values = await form.validateFields();
            const enteredCoverUrl = values.coverUrl.trim();
            const updatedCover = editingStyle && enteredCoverUrl === editingStyle.coverUrl
                ? null
                : preparedCover?.coverUrl === enteredCoverUrl
                  ? preparedCover
                  : await uploadGenerationStyleCover(await readExternalGenerationStyleCover(enteredCoverUrl));
            const input = {
                generationType: values.generationType,
                name: values.name.trim(),
                stylePrompt: values.stylePrompt.trim(),
                coverUrl: updatedCover?.coverUrl,
                coverThumbnail: updatedCover?.coverThumbnail,
                category: values.category.trim(),
                sortOrder: values.sortOrder ?? 1000,
                status: values.status ?? 1,
            };
            if (editingStyle) {
                await updateAdminGenerationStyle({ id: editingStyle.id, ...input });
                message.success(translate("administration.styleUpdated"));
            } else {
                if (!updatedCover) return;
                await createAdminGenerationStyle({ ...input, coverUrl: updatedCover.coverUrl });
                message.success(translate("administration.styleCreated"));
            }
            setEditOpen(false);
            await loadStyles(editingStyle ? page : 1);
            if (!editingStyle) setPage(1);
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setSavingStyle(false);
        }
    };

    const compressAndUpdateCover = async (style: ServerGenerationStyle) => {
        if (compressingStyles.has(style.id)) return;
        setCompressingStyles((current) => new Set(current).add(style.id));
        try {
            const storedCover = await readAdminGenerationStyleCover(style);
            const source = storedCover ?? await readExternalGenerationStyleCover(style.coverUrl);
            const { coverUrl, coverThumbnail } = await uploadGenerationStyleCover(source);
            await replaceAdminGenerationStyleCover({ id: style.id, coverRevision: style.coverRevision, coverUrl, coverThumbnail });
            message.success(translate("administration.styleCoverCompressed"));
            setRefreshVersion((current) => current + 1);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToCompressStyleCover"));
        } finally {
            setCompressingStyles((current) => {
                const remaining = new Set(current);
                remaining.delete(style.id);
                return remaining;
            });
        }
    };

    const changeStatus = (style: ServerGenerationStyle) => {
        const nextStatus = style.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enableStyle") : translate("administration.disableStyle"),
            content: nextStatus === 1 ? translate("administration.enabledStylesAreAvailableInImageAndVideoDialogs") : translate("administration.disabledStylesCannotBeSelectedHistoricalSnapshotsRemain"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await updateAdminGenerationStyleStatus(style.id, nextStatus);
                    message.success(translate("administration.styleStatusUpdated"));
                    await loadStyles(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateStyleStatus"));
                }
            },
        });
    };

    const deleteStyles = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deleteStyle"),
            content: translate("administration.theseStylesWillNoLongerBeAvailableForNew"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminGenerationStyles(ids);
                    message.success(translate("administration.styleDeleted"));
                    setSelectedRowKeys([]);
                    const nextPage = styles.length <= ids.length && page > 1 ? page - 1 : page;
                    setPage(nextPage);
                    await loadStyles(nextPage);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToDeleteStyle"));
                }
            },
        });
    };

    const uploadCover = async (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        setCoverUploading(true);
        try {
            const cover = await uploadGenerationStyleCover(file);
            setPreparedCover(cover);
            form.setFieldValue("coverUrl", cover.coverUrl);
            message.success(translate("administration.coverUploaded"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUploadCover"));
        } finally {
            setCoverUploading(false);
        }
    };

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Space wrap>
                    <Input.Search
                        value={keyword}
                        allowClear
                        placeholder={translate("administration.searchNameCategoryOrPrompt")}
                        onChange={(event) => setKeyword(event.target.value)}
                        onSearch={() => {
                            setPage(1);
                            void loadStyles(1);
                        }}
                    />
                    <Select
                        value={generationType}
                        options={[
                            { label: translate("administration.allTypes"), value: "all" },
                            { label: translate("administration.image"), value: "image" },
                            { label: translate("administration.video"), value: "video" },
                        ]}
                        onChange={(value) => {
                            setGenerationType(value);
                            setPage(1);
                        }}
                    />
                    <Select
                        allowClear
                        placeholder={translate("administration.allStatuses")}
                        value={status}
                        options={[
                            { label: translate("administration.enable"), value: 1 },
                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                        ]}
                        onChange={(value) => {
                            setStatus(value);
                            setPage(1);
                        }}
                    />
                </Space>
                <Space>
                    {selectedRowKeys.length ? (
                        <Button danger icon={<Trash2 className="size-3.5" />} onClick={() => deleteStyles(selectedRowKeys.map(Number))}>
                            {translate("administration.deleteSelected")}</Button>
                    ) : null}
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("administration.addStyle")}</Button>
                </Space>
            </div>
            {loading ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {Array.from({ length: 10 }, (_, index) => (
                        <Skeleton.Image key={index} active className="!h-auto !w-full [&_.ant-skeleton-image]:aspect-[3/4] [&_.ant-skeleton-image]:h-auto [&_.ant-skeleton-image]:w-full" />
                    ))}
                </div>
            ) : styles.length ? (
                <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {styles.map((style) => {
                            const selected = selectedRowKeys.includes(style.id);
                            return (
                                <article
                                    key={style.id}
                                    className={`group relative overflow-hidden rounded-md border bg-[var(--studio-surface)] transition ${selected ? "border-[var(--studio-action)] ring-1 ring-[var(--studio-action)]" : "border-[var(--studio-line)] hover:border-[var(--studio-line-strong)]"}`}
                                >
                                    <div className="relative aspect-[3/4] overflow-hidden bg-[var(--studio-surface-raised)]">
                                        <GenerationStyleCover style={style} thumbnail="admin" className="size-full transition duration-200 group-hover:scale-[1.02] motion-reduce:transform-none" />
                                        <span className="absolute left-2 top-2">
                                            <Checkbox
                                                checked={selected}
                                                aria-label={translate("administration.selectStyle", { value0: style.name })}
                                                onChange={(event) => setSelectedRowKeys((current) => (event.target.checked ? [...new Set([...current, style.id])] : current.filter((id) => id !== style.id)))}
                                            />
                                        </span>
                                        <span
                                            className={`absolute right-2 top-2 rounded-sm border px-1.5 py-0.5 text-[11px] ${style.status === 1 ? "border-[var(--studio-success)] text-[var(--studio-success)]" : "border-[var(--studio-line-strong)] text-[var(--studio-muted)]"}`}
                                        >
                                            {style.status === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}
                                        </span>
                                        <span className="absolute bottom-2 left-2 rounded-sm bg-[var(--studio-surface)] px-1.5 py-0.5 text-[11px] text-[var(--studio-muted)]">{style.generationType === "video" ? translate("administration.video") : translate("administration.image")}</span>
                                    </div>
                                    <div className="min-w-0 border-t border-[var(--studio-line)] p-2.5">
                                        <div className="flex min-w-0 items-center justify-between gap-2">
                                            <span className="truncate text-sm font-medium text-[var(--studio-ink)]" title={style.name}>
                                                {style.name}
                                            </span>
                                            <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">#{style.sortOrder}</span>
                                        </div>
                                        <p className="mt-1 truncate text-xs text-[var(--studio-muted)]">{style.category || translate("administration.uncategorized")}</p>
                                        <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
                                            <Button type="text" size="small" disabled={!style.coverUrl} onClick={() => setPreviewStyle(style)}>
                                                {translate("administration.viewStyleCover")}
                                            </Button>
                                            <Button type="text" size="small" disabled={!style.coverUrl} loading={compressingStyles.has(style.id)} onClick={() => void compressAndUpdateCover(style)}>
                                                {translate("administration.compressAndUpdateStyleCover")}
                                            </Button>
                                            <Tooltip title={translate("administration.edit")}>
                                                <Button type="text" size="small" shape="circle" icon={<Edit className="size-3.5" />} onClick={() => openEdit(style)} aria-label={translate("administration.editStyle", { value0: style.name })} />
                                            </Tooltip>
                                            <Tooltip title={style.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}>
                                                <Button type="text" size="small" shape="circle" icon={<Power className="size-3.5" />} onClick={() => changeStatus(style)} aria-label={translate("administration.style", { value0: style.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable"), value1: style.name })} />
                                            </Tooltip>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                    <div className="mt-5 flex justify-end">
                        <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
                    </div>
                </>
            ) : (
                <Empty description={translate("administration.noStyles")} className="border border-dashed border-[var(--studio-line)] py-12" />
            )}
            <Modal title={editingStyle ? translate("administration.editStyle_1fa17d") : translate("administration.addStyle")} open={editOpen} onOk={saveStyle} onCancel={() => setEditOpen(false)} okText={translate("administration.save")} cancelText={translate("administration.cancel")}
                confirmLoading={coverUploading || savingStyle} closable={!coverUploading && !savingStyle}
                keyboard={!coverUploading && !savingStyle} mask={{ closable: !coverUploading && !savingStyle }}
                cancelButtonProps={{ disabled: coverUploading || savingStyle }}
            >
                <Form form={form} layout="vertical">
                    <Form.Item name="name" label={translate("administration.styleName")} rules={[{ required: true, message: translate("administration.enterStyleName") }]}>
                        <Input placeholder={translate("administration.eGCinematic")} />
                    </Form.Item>
                    <Form.Item name="category" label={translate("administration.category")} rules={[{ required: true, message: translate("administration.enterStyleCategory") }]}>
                        <Input placeholder={translate("administration.eGPortraitChineseStyleCinematic")} maxLength={100} />
                    </Form.Item>
                    <Form.Item name="coverUrl" label={translate("administration.cover")} rules={[{ required: true, message: translate("administration.uploadOrEnterStyleCover") }]}>
                        <Input placeholder="https://..." />
                    </Form.Item>
                    <div className="mb-4 flex items-start gap-3">
                        <div className="h-28 w-[84px] shrink-0 overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)]">
                            {editingStyle && coverUrl === editingStyle.coverUrl ? (
                                <GenerationStyleCover style={editingStyle} thumbnail="admin" className="size-full" />
                            ) : (
                                <GenerationStyleCover style={{ name: coverName, coverUrl: preparedCover?.coverUrl === coverUrl ? preparedCover.previewUrl : "" }} className="size-full" />
                            )}
                        </div>
                        <div className="min-w-0">
                            <input
                                ref={coverInputRef}
                                hidden
                                type="file"
                                accept="image/*"
                                onChange={(event) => {
                                    void uploadCover(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            <Button icon={<Upload className="size-3.5" />} disabled={savingStyle} loading={coverUploading} onClick={() => coverInputRef.current?.click()}>
                                {translate("administration.uploadCover")}</Button>
                            <p className="mt-2 text-xs text-[var(--studio-muted)]">{translate("administration.styleCoverUploadDescription")}</p>
                        </div>
                    </div>
                    <Form.Item name="stylePrompt" label={translate("administration.stylePrompt")} rules={[{ required: true, message: translate("administration.enterStylePrompt") }]}>
                        <Input.TextArea rows={6} placeholder={translate("administration.describeStyleFeaturesToAddToThePrompt")} />
                    </Form.Item>
                    <div className="grid grid-cols-3 gap-3">
                        <Form.Item name="generationType" label={translate("administration.type")} rules={[{ required: true, message: translate("administration.selectAType") }]}>
                            <Select
                                options={[
                                    { label: translate("administration.image"), value: "image" },
                                    { label: translate("administration.video"), value: "video" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item name="sortOrder" label={translate("administration.sort")}>
                            <InputNumber className="w-full" min={0} />
                        </Form.Item>
                        <Form.Item name="status" label={translate("administration.status")}>
                            <Select
                                options={[
                                    { label: translate("administration.enable"), value: 1 },
                                    { label: translate("administration.disable_4e6fd0"), value: 0 },
                                ]}
                            />
                        </Form.Item>
                    </div>
                </Form>
            </Modal>
            <GenerationStylePreviewModal style={previewStyle} admin onClose={() => setPreviewStyle(null)} />
        </div>
    );
}

function splitTags(value?: string) {
    if (!value) return [];
    return value
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean);
}

type SkillFormValues = {
    name: string;
    targetType: SkillType;
    skillMode?: SkillMode;
    description?: string;
    systemPrompt: string;
    aspectRatio?: string;
    coverUrl?: string;
    sortOrder?: number;
    status?: number;
    category?: string;
    subtitle?: string;
    workflowId?: string;
};

const skillReviewLabels: Record<SkillReviewStatus, string> = {
    private: "skillMarket.private",
    pending: "skillMarket.pending",
    published: "skillMarket.published",
    rejected: "skillMarket.rejected",
};

function SkillManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<SkillFormValues>();
    const [skills, setSkills] = useState<ServerSkill[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [keyword, setKeyword] = useState("");
    const [targetType, setTargetType] = useState<SkillType>("image");
    const [status, setStatus] = useState<number | undefined>();
    const [reviewStatus, setReviewStatus] = useState<"all" | SkillReviewStatus>("all");
    const [rejecting, setRejecting] = useState<ServerSkill | null>(null);
    const [rejectReason, setRejectReason] = useState("");
    const [loading, setLoading] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [editOpen, setEditOpen] = useState(false);
    const [importMdOpen, setImportMdOpen] = useState(false);
    const [editingSkill, setEditingSkill] = useState<ServerSkill | null>(null);
    const [coverUploading, setCoverUploading] = useState(false);
    const [coverFile, setCoverFile] = useState<File | null>(null);
    const [coverPreview, setCoverPreview] = useState("");
    const coverInputRef = useRef<HTMLInputElement>(null);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const shownCover = coverPreview || coverUrl;
    const coverName = Form.useWatch("name", form) || translate("administration.skillCover");
    const editingTargetType = Form.useWatch("targetType", form);

    const loadSkills = useCallback(
        async (nextPage = page) => {
            setLoading(true);
            try {
                const result = await listAdminSkills({
                    page: nextPage,
                    pageSize: PAGE_SIZE,
                    keyword: keyword || undefined,
                    targetType,
                    status,
                    reviewStatus,
                });
                setSkills(result.skills);
                setTotal(result.total);
                setSelectedRowKeys((current) => current.filter((id) => result.skills.some((skill) => skill.id === Number(id))));
            } catch (error) {
                message.error(error instanceof Error ? error.message : translate("administration.failedToLoadSkills"));
            } finally {
                setLoading(false);
            }
        },
        [keyword, message, page, reviewStatus, status, targetType],
    );

    useEffect(() => {
        void loadSkills(page);
    }, [loadSkills, page]);

    const openCreate = () => {
        setEditingSkill(null);
        clearCoverFile();
        form.setFieldsValue({
            name: "",
            targetType,
            skillMode: "workflow",
            description: "",
            systemPrompt: "",
            aspectRatio: "16:9",
            coverUrl: "",
            sortOrder: 1000,
            status: 1,
            category: targetType === "image" || targetType === "video" ? targetType : undefined,
            subtitle: "",
            workflowId: "",
        });
        setEditOpen(true);
    };

    const openEdit = (skill: ServerSkill) => {
        setEditingSkill(skill);
        clearCoverFile();
        form.setFieldsValue({
            name: skill.name,
            targetType: skill.targetType,
            skillMode: skill.skillMode === "rule" ? "rule" : "workflow",
            description: skill.description || "",
            systemPrompt: skill.systemPrompt,
            aspectRatio: skill.aspectRatio || "16:9",
            coverUrl: skill.coverUrl || "",
            sortOrder: skill.sortOrder ?? 1000,
            status: skill.status ?? 1,
            category: skill.category || undefined,
            subtitle: skill.subtitle || "",
            workflowId: skill.workflowId || "",
        });
        setEditOpen(true);
    };

    const saveSkill = async () => {
        let values: SkillFormValues;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }
        setCoverUploading(true);
        try {
            let cover = (values.coverUrl || "").trim();
            if (coverFile) cover = (await uploadImage(coverFile, { compress: true })).url;
            const input = {
                name: values.name.trim(),
                targetType: values.targetType,
                skillMode: values.skillMode || "workflow",
                description: (values.description || "").trim(),
                systemPrompt: values.systemPrompt.trim(),
                aspectRatio: values.aspectRatio || "16:9",
                coverUrl: cover,
                sortOrder: values.sortOrder ?? 1000,
                status: values.status ?? 1,
                category: values.targetType === "canvasSettingGraph" ? null : values.category || null,
                subtitle: values.subtitle?.trim() || "",
                audience: editingSkill?.audience || "",
                usageSteps: editingSkill?.usageSteps || [],
                workflowId: values.workflowId?.trim() || null,
            };
            if (editingSkill) {
                await updateAdminSkill({ id: editingSkill.id, ...input });
                message.success(translate("administration.skillUpdated"));
            } else {
                await createAdminSkill(input);
                message.success(translate("administration.skillCreated"));
            }
            clearCoverFile();
            setEditOpen(false);
            await loadSkills(editingSkill ? page : 1);
            if (!editingSkill) setPage(1);
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setCoverUploading(false);
        }
    };

    const clearCoverFile = () => {
        setCoverFile(null);
        setCoverPreview((current) => {
            if (current.startsWith("blob:")) URL.revokeObjectURL(current);
            return "";
        });
    };

    const selectCover = (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error(translate("administration.selectAnImageFile"));
            return;
        }
        setCoverFile(file);
        setCoverPreview((current) => {
            if (current.startsWith("blob:")) URL.revokeObjectURL(current);
            return URL.createObjectURL(file);
        });
    };

    const changeStatus = (skill: ServerSkill) => {
        const nextStatus = skill.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enableSkill") : translate("administration.disableSkill"),
            content: nextStatus === 1 ? translate("administration.enabledSkillsAreAvailableInImageAndVideoDialogs") : translate("administration.disabledSkillsAreUnavailableToUsers"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await updateAdminSkillStatus(skill.id, nextStatus);
                    message.success(translate("administration.skillStatusUpdated"));
                    await loadSkills(page);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateSkillStatus"));
                }
            },
        });
    };

    const deleteSkills = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deleteSkill"),
            content: translate("administration.usersWillNoLongerBeAbleToSelectThese"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                try {
                    await deleteAdminSkills(ids);
                    message.success(translate("administration.skillDeleted"));
                    setSelectedRowKeys([]);
                    const nextPage = skills.length <= ids.length && page > 1 ? page - 1 : page;
                    setPage(nextPage);
                    await loadSkills(nextPage);
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("administration.failedToDeleteSkill"));
                }
            },
        });
    };

    const reviewSkill = async (skill: ServerSkill, approved: boolean, reason = "") => {
        try {
            await reviewAdminSkill({ id: skill.id, approved, reason });
            message.success(approved ? translate("administration.skillApproved") : translate("administration.skillRejected"));
            setRejecting(null);
            setRejectReason("");
            await loadSkills(page);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToUpdateSkillStatus"));
        }
    };

    const reviewLabel = (skill: ServerSkill) => {
        if (skill.revisionStatus === "pending") return translate("skillMarket.updatePending");
        if (!skill.ownerUserId) return translate("skillMarket.official");
        return translate(skillReviewLabels[skill.reviewStatus || "published"] || "skillMarket.published");
    };

    return (
        <div>
            <Tabs
                activeKey={targetType}
                items={[
                    { key: "image", label: translate("administration.image") },
                    { key: "video", label: translate("administration.video") },
                    { key: "canvas", label: translate("administration.canvasAgent") },
                    { key: "general", label: translate("administration.generalAllEntries") },
                    { key: "canvasSettingGraph", label: translate("administration.canvasReferenceSheet") },
                ]}
                onChange={(value) => {
                    setTargetType(value as SkillType);
                    setSelectedRowKeys([]);
                    setPage(1);
                }}
            />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <Space wrap>
                    <Input.Search
                        value={keyword}
                        allowClear
                        placeholder={translate("administration.searchSkillNameOrDescription")}
                        onChange={(event) => setKeyword(event.target.value)}
                        onSearch={() => {
                            setPage(1);
                            void loadSkills(1);
                        }}
                    />
                    <Select
                        allowClear
                        placeholder={translate("administration.allStatuses")}
                        value={status}
                        options={[
                            { label: translate("administration.enable"), value: 1 },
                            { label: translate("administration.disable_4e6fd0"), value: 0 },
                        ]}
                        onChange={(value) => {
                            setStatus(value);
                            setPage(1);
                        }}
                    />
                    <Select
                        value={reviewStatus}
                        options={[
                            { label: translate("administration.reviewFilter"), value: "all" },
                            { label: translate("skillMarket.pending"), value: "pending" },
                            { label: translate("skillMarket.published"), value: "published" },
                            { label: translate("skillMarket.rejected"), value: "rejected" },
                            { label: translate("skillMarket.private"), value: "private" },
                        ]}
                        onChange={(value) => {
                            setReviewStatus(value);
                            setPage(1);
                        }}
                    />
                </Space>
                <Space>
                    {selectedRowKeys.length ? (
                        <Button danger icon={<Trash2 className="size-3.5" />} onClick={() => deleteSkills(selectedRowKeys.map(Number))}>
                            {translate("administration.deleteSelected")}</Button>
                    ) : null}
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("administration.addSkill")}</Button>
                </Space>
            </div>
            {loading ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {Array.from({ length: 10 }, (_, index) => (
                        <Skeleton.Image key={index} active className="!h-auto !w-full [&_.ant-skeleton-image]:aspect-[3/4] [&_.ant-skeleton-image]:h-auto [&_.ant-skeleton-image]:w-full" />
                    ))}
                </div>
            ) : skills.length ? (
                <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                        {skills.map((skill) => {
                            const selected = selectedRowKeys.includes(skill.id);
                            const needsReview = (skill.reviewStatus === "pending" || skill.revisionStatus === "pending") && Boolean(skill.ownerUserId);
                            return (
                                <article
                                    key={skill.id}
                                    className={`group relative overflow-hidden rounded-md border bg-[var(--studio-surface)] transition ${selected ? "border-[var(--studio-action)] ring-1 ring-[var(--studio-action)]" : "border-[var(--studio-line)] hover:border-[var(--studio-line-strong)]"}`}
                                >
                                    <div className="relative aspect-[3/4] overflow-hidden bg-[var(--studio-surface-raised)]">
                                        <GenerationStyleCover key={skill.coverUrl} style={{ name: skill.name, coverUrl: skill.coverUrl }} className="size-full transition duration-200 group-hover:scale-[1.02] motion-reduce:transform-none" />
                                        <span className="absolute left-2 top-2">
                                            <Checkbox
                                                checked={selected}
                                                aria-label={skill.name}
                                                onChange={(event) => setSelectedRowKeys((current) => (event.target.checked ? [...new Set([...current, skill.id])] : current.filter((id) => id !== skill.id)))}
                                            />
                                        </span>
                                        <span className={`absolute right-2 top-2 rounded-sm border px-1.5 py-0.5 text-[11px] ${skill.status === 1 ? "border-[var(--studio-success)] text-[var(--studio-success)]" : "border-[var(--studio-line-strong)] text-[var(--studio-muted)]"}`}>
                                            {skill.status === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}
                                        </span>
                                        <span className="absolute bottom-2 left-2 max-w-[calc(100%-16px)] truncate rounded-sm bg-[var(--studio-surface)] px-1.5 py-0.5 text-[11px] text-[var(--studio-muted)]">{reviewLabel(skill)}</span>
                                    </div>
                                    <div className="min-w-0 border-t border-[var(--studio-line)] p-2.5">
                                        <div className="flex min-w-0 items-center justify-between gap-2">
                                            <span className="truncate text-sm font-medium text-[var(--studio-ink)]" title={skill.name}>{skill.name}</span>
                                            <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">{skill.aspectRatio || "16:9"}</span>
                                        </div>
                                        <p className="mt-1 truncate text-xs text-[var(--studio-muted)]">{skill.subtitle || skill.description || (skill.category ? translate(`skillMarket.${skill.category}`) : translate("administration.uncategorized"))}</p>
                                        <div className="mt-2 flex items-center justify-end gap-1">
                                            <Tooltip title={translate("administration.edit")}>
                                                <Button type="text" size="small" shape="circle" icon={<Edit className="size-3.5" />} onClick={() => openEdit(skill)} aria-label={translate("administration.editSkill", { value0: skill.name })} />
                                            </Tooltip>
                                            {needsReview ? (
                                                <>
                                                    <Tooltip title={translate("administration.approve")}>
                                                        <Button type="text" size="small" shape="circle" icon={<Check className="size-3.5" />} onClick={() => void reviewSkill(skill, true)} aria-label={translate("administration.approve")} />
                                                    </Tooltip>
                                                    <Tooltip title={translate("administration.reject")}>
                                                        <Button type="text" size="small" shape="circle" icon={<X className="size-3.5" />} onClick={() => { setRejecting(skill); setRejectReason(""); }} aria-label={translate("administration.reject")} />
                                                    </Tooltip>
                                                </>
                                            ) : null}
                                            <Tooltip title={skill.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}>
                                                <Button type="text" size="small" shape="circle" icon={<Power className="size-3.5" />} onClick={() => changeStatus(skill)} aria-label={translate("administration.skill", { value0: skill.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable"), value1: skill.name })} />
                                            </Tooltip>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                    <div className="mt-5 flex justify-end">
                        <Pagination current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
                    </div>
                </>
            ) : (
                <Empty description={translate("administration.noSkills")} className="border border-dashed border-[var(--studio-line)] py-12" />
            )}
            <Modal
                title={
                    <div className="flex items-center justify-between gap-3 pr-8">
                        <span>{editingSkill ? translate("administration.editSkill_149fb4") : translate("administration.addSkill")}</span>
                        <Button size="small" onClick={() => setImportMdOpen(true)}>
                            {translate("skillMarket.importSkillMd")}
                        </Button>
                    </div>
                }
                open={editOpen}
                onOk={saveSkill}
                onCancel={() => { clearCoverFile(); setEditOpen(false); }}
                okText={translate("administration.save")}
                cancelText={translate("administration.cancel")}
                width={660}
                confirmLoading={coverUploading}
            >
                <Form form={form} layout="vertical">
                    <div className="grid grid-cols-3 gap-3">
                        <Form.Item name="name" label={translate("administration.skillName")} rules={[{ required: true, message: translate("administration.enterSkillName") }]}>
                            <Input placeholder={translate("administration.eGECommerceProductImages")} maxLength={100} />
                        </Form.Item>
                        <Form.Item name="targetType" label={translate("administration.targetType")} rules={[{ required: true, message: translate("administration.selectAType") }]}>
                            <Select
                                options={[
                                    { label: translate("administration.image"), value: "image" },
                                    { label: translate("administration.video"), value: "video" },
                                    { label: translate("administration.canvasAgent"), value: "canvas" },
                                    { label: translate("administration.generalAllEntries"), value: "general" },
                                    { label: translate("administration.canvasReferenceSheet"), value: "canvasSettingGraph" },
                                ]}
                                onChange={(value) => {
                                    if (value === "canvasSettingGraph") form.setFieldValue("category", undefined);
                                }}
                            />
                        </Form.Item>
                        <Form.Item name="skillMode" label={translate("administration.skillMode")}>
                            <Select
                                options={[
                                    { label: translate("administration.skillModeWorkflow"), value: "workflow" },
                                    { label: translate("administration.skillModeRule"), value: "rule" },
                                ]}
                            />
                        </Form.Item>
                    </div>
                    <Form.Item
                        name="workflowId"
                        label={translate("administration.workflowId")}
                        extra={translate("skillMarket.optionalWorkflowIdHint")}
                        rules={[
                            { pattern: /^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,63})?$/, message: translate("administration.workflowIdInvalid") },
                        ]}
                    >
                        <Input maxLength={64} placeholder="fight-storyboard（可留空）" />
                    </Form.Item>
                        <Form.Item name="description" label={translate("administration.skillIntroduction")}>
                        <Input.TextArea rows={2} maxLength={4000} placeholder={translate("administration.introductionShownInTheSkillSelector")} />
                    </Form.Item>
                    <div className="grid grid-cols-2 gap-3">
                        <Form.Item name="category" label={translate("administration.skillCategory")}>
                            <Select
                                allowClear
                                disabled={editingTargetType === "canvasSettingGraph"}
                                options={[
                                    { label: translate("skillMarket.image"), value: "image" },
                                    { label: translate("skillMarket.video"), value: "video" },
                                    { label: translate("skillMarket.ecommerce"), value: "ecommerce" },
                                    { label: translate("skillMarket.portrait"), value: "portrait" },
                                    { label: translate("skillMarket.viralReplica"), value: "viralReplica" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item name="subtitle" label={translate("administration.oneLineIntro")}>
                            <Input maxLength={200} />
                        </Form.Item>
                    </div>
                    <Form.Item name="coverUrl" label={translate("administration.cover")}>
                        <Input placeholder={translate("administration.httpsOptional")} onChange={() => { if (coverFile) clearCoverFile(); }} />
                    </Form.Item>
                    <Form.Item name="aspectRatio" label={translate("administration.defaultAspectRatio")} rules={[{ required: true, message: translate("administration.selectDefaultAspectRatio") }]}>
                        <Select
                            options={[
                                { label: translate("administration.169Landscape"), value: "16:9" },
                                { label: translate("administration.916Portrait"), value: "9:16" },
                                { label: translate("administration.11Square"), value: "1:1" },
                                { label: "4:3", value: "4:3" },
                                { label: "3:4", value: "3:4" },
                            ]}
                        />
                    </Form.Item>
                    <div className="mb-4 flex items-start gap-3">
                        <div className="h-28 w-[84px] shrink-0 overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)]">
                            <GenerationStyleCover key={shownCover} style={{ name: coverName, coverUrl: shownCover }} className="size-full" />
                        </div>
                        <div className="min-w-0">
                            <input
                                ref={coverInputRef}
                                hidden
                                type="file"
                                accept="image/*"
                                onChange={(event) => {
                                    selectCover(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                {translate("administration.uploadCover")}</Button>
                            <p className="mt-2 text-xs text-[var(--studio-muted)]">{translate("administration.publicStorageURLIsSavedAndShownInThe")}</p>
                        </div>
                    </div>
                    <Form.Item name="systemPrompt" label={<SkillPromptLabel text={translate("administration.workflowPrompt")} />} rules={[{ required: true, message: translate("administration.enterWorkflowPrompt") }]}>
                        <ModelConfigTextArea
                            title={translate("administration.workflowPrompt")}
                            placeholder={translate("administration.builtInGenerationInstructionsGuideAgentStepByStep")}
                            minRows={8}
                            maxRows={12}
                            mentions={SKILL_PROMPT_ACTIONS.map((action) => ({ label: translate(`skillMarket.${action.labelKey}`), token: action.token }))}
                        />
                    </Form.Item>
                    <div className="grid grid-cols-3 gap-3">
                        <Form.Item name="sortOrder" label={translate("administration.sort")}>
                            <InputNumber className="w-full" min={0} />
                        </Form.Item>
                        <Form.Item name="status" label={translate("administration.status")}>
                            <Select
                                options={[
                                    { label: translate("administration.enable"), value: 1 },
                                    { label: translate("administration.disable_4e6fd0"), value: 0 },
                                ]}
                            />
                        </Form.Item>
                    </div>
                </Form>
            </Modal>
            <Modal
                title={translate("administration.reject")}
                open={Boolean(rejecting)}
                okText={translate("administration.reject")}
                cancelText={translate("administration.cancel")}
                onCancel={() => setRejecting(null)}
                onOk={() => rejecting && reviewSkill(rejecting, false, rejectReason.trim())}
            >
                <Input.TextArea rows={3} maxLength={500} value={rejectReason} placeholder={translate("administration.enterRejectReason")} onChange={(event) => setRejectReason(event.target.value)} />
            </Modal>
            <SkillMarkdownImportModal
                open={importMdOpen}
                mode="populate"
                defaultTargetType={targetType}
                onClose={() => setImportMdOpen(false)}
                onParsed={(parsed) => {
                    form.setFieldsValue({
                        name: parsed.name,
                        description: parsed.description,
                        targetType: parsed.targetType,
                        skillMode: parsed.skillMode,
                        aspectRatio: parsed.aspectRatio,
                        workflowId: parsed.workflowId || "",
                        systemPrompt: parsed.systemPrompt,
                    });
                }}
            />
        </div>
    );
}

function HomepageShowcaseManagement() {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [items, setItems] = useState<HomepageShowcase[]>([]);
    const [loading, setLoading] = useState(false);
    const [editing, setEditing] = useState<HomepageShowcase | null>(null);
    const [open, setOpen] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
    const [form] = Form.useForm();
    const previewMediaType = Form.useWatch("mediaType", form);
    const previewMediaUrl = Form.useWatch("mediaUrl", form);
    const previewThumbnailUrl = Form.useWatch("thumbnailUrl", form);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const result = await listAdminHomepageShowcases();
            setItems(result.items || []);
            setSelectedRowKeys((current) => current.filter((key) => result.items.some((item) => item.id === Number(key))));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.failedToLoadShowcases"));
        } finally {
            setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        void load();
    }, [load]);

    const openCreate = () => {
        setEditing(null);
        form.resetFields();
        form.setFieldsValue({ category: "视觉海报", creatorName: "Novanova Studio", mediaType: "image", targetType: "image", status: 1, sortOrder: 1000 });
        setOpen(true);
    };

    const openEdit = (item: HomepageShowcase) => {
        setEditing(item);
        form.setFieldsValue(item);
        setOpen(true);
    };

    const save = async () => {
        try {
            const values = await form.validateFields();
            const input = {
                title: values.title.trim(),
                description: values.description?.trim() || "",
                category: values.category.trim(),
                creatorName: values.creatorName.trim(),
                mediaType: values.mediaType,
                mediaUrl: values.mediaUrl.trim(),
                thumbnailUrl: values.thumbnailUrl?.trim() || "",
                targetType: values.targetType,
                targetPath: values.targetPath?.trim() || getHomepageTargetPath(values.targetType),
                promptContent: values.promptContent?.trim() || "",
                sortOrder: values.sortOrder ?? 1000,
                status: values.status ?? 1,
            };
            if (editing) {
                await updateAdminHomepageShowcase({ id: editing.id, ...input });
                message.success(translate("administration.showcaseUpdated"));
            } else {
                await createAdminHomepageShowcase(input);
                message.success(translate("administration.showcaseCreated"));
            }
            setOpen(false);
            await load();
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        }
    };

    const toggleStatus = (item: HomepageShowcase) => {
        const nextStatus = item.status === 1 ? 0 : 1;
        modal.confirm({
            title: nextStatus === 1 ? translate("administration.enableShowcase") : translate("administration.disableShowcase"),
            content: nextStatus === 1 ? translate("administration.enabledContentAppearsInTheHomepageGallery") : translate("administration.disabledContentIsHiddenFromTheHomepage"),
            okText: nextStatus === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0"),
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                await updateAdminHomepageShowcaseStatus(item.id, nextStatus);
                await load();
                message.success(translate("administration.showcaseStatusUpdated"));
            },
        });
    };

    const remove = (ids: number[]) => {
        modal.confirm({
            title: translate("administration.deleteShowcase"),
            content: translate("administration.theseItemsWillDisappearFromTheHomepageContinue"),
            okText: translate("administration.delete"),
            okButtonProps: { danger: true },
            cancelText: translate("administration.cancel"),
            onOk: async () => {
                await deleteAdminHomepageShowcases(ids);
                setSelectedRowKeys([]);
                await load();
                message.success(translate("administration.showcaseDeleted"));
            },
        });
    };

    const columns: ColumnsType<HomepageShowcase> = [
        {
            title: translate("administration.preview"),
            width: 100,
            render: (_, item) =>
                item.mediaType === "video" ? <video src={item.mediaUrl} poster={item.thumbnailUrl || undefined} muted className="h-14 w-20 object-cover" /> : <img src={item.mediaUrl} alt={item.title} className="h-14 w-20 object-cover" />,
        },
        {
            title: translate("administration.title"),
            dataIndex: "title",
            render: (value: string, item) => (
                <div>
                    <div className="studio-title font-medium">{value}</div>
                    <div className="studio-caption mt-1 text-xs">{item.description || translate("administration.noDescription")}</div>
                </div>
            ),
        },
        { title: translate("administration.category"), dataIndex: "category", width: 110, render: (value: string) => <Tag>{value}</Tag> },
        { title: translate("administration.creator"), dataIndex: "creatorName", width: 140, ellipsis: true },
        { title: translate("administration.media"), dataIndex: "mediaType", width: 100, render: (value: HomepageShowcase["mediaType"]) => <Tag icon={value === "video" ? <Video className="size-3" /> : <ImageIcon className="size-3" />}>{value === "video" ? translate("administration.video") : translate("administration.image")}</Tag> },
        { title: translate("administration.entry"), dataIndex: "targetType", width: 100, render: (value: string) => (value === "canvas" ? translate("administration.canvas") : value === "asset" ? translate("administration.assets") : value === "video" ? translate("administration.video") : translate("administration.image")) },
        { title: translate("administration.sort"), dataIndex: "sortOrder", width: 80 },
        { title: translate("administration.status"), dataIndex: "status", width: 90, render: (value: number) => <Tag color={value === 1 ? "green" : "default"}>{value === 1 ? translate("administration.enable") : translate("administration.disable_4e6fd0")}</Tag> },
        { title: translate("administration.updatedAt"), dataIndex: "updatedAt", width: 180, render: (value: string) => (value ? new Date(value).toLocaleString(currentLanguageTag()) : "-") },
        {
            title: translate("administration.actions"),
            key: "actions",
            width: 190,
            render: (_, item) => (
                <Space>
                    <Button size="small" icon={<Edit className="size-3.5" />} onClick={() => openEdit(item)}>
                        {translate("administration.edit")}</Button>
                    <Button size="small" icon={<Power className="size-3.5" />} onClick={() => toggleStatus(item)}>
                        {item.status === 1 ? translate("administration.disable_4e6fd0") : translate("administration.enable")}
                    </Button>
                    <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => remove([item.id])}>
                        {translate("administration.delete")}</Button>
                </Space>
            ),
        },
    ];

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <span className="studio-subtitle text-sm">{translate("administration.manageHomepageArtworkBuiltInSamplesAppearWhenEmpty")}</span>
                <Space>
                    <Button danger disabled={!selectedRowKeys.length} icon={<Trash2 className="size-4" />} onClick={() => remove(selectedRowKeys.map(Number))}>
                        {translate("administration.deleteSelected")}</Button>
                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                        {translate("administration.addShowcase")}</Button>
                </Space>
            </div>
            <Table rowKey="id" rowSelection={{ selectedRowKeys, onChange: setSelectedRowKeys }} loading={loading} columns={columns} dataSource={items} pagination={false} locale={{ emptyText: translate("administration.noShowcases") }} />
            <Modal title={editing ? translate("administration.editHomepageShowcase") : translate("administration.addHomepageShowcase")} open={open} onOk={() => void save()} onCancel={() => setOpen(false)} okText={translate("administration.save")} cancelText={translate("administration.cancel")} width={720} destroyOnHidden>
                <Form form={form} layout="vertical" className="mt-3">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="title" label={translate("administration.title")} rules={[{ required: true, message: translate("administration.enterATitle") }]}>
                            <Input placeholder={translate("administration.eGArchitecturalCompositionAtNight")} />
                        </Form.Item>
                        <Form.Item name="description" label={translate("administration.description")}>
                            <Input placeholder={translate("administration.shortDescriptionForHomepageGallery")} />
                        </Form.Item>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="category" label={translate("administration.category")} rules={[{ required: true, message: translate("administration.enterArtworkCategory") }]}>
                            <Input placeholder={translate("administration.eGVisualPoster")} maxLength={50} />
                        </Form.Item>
                        <Form.Item name="creatorName" label={translate("administration.creator")} rules={[{ required: true, message: translate("administration.enterCreatorName") }]}>
                            <Input placeholder={translate("administration.eGNovanovaStudio")} maxLength={100} />
                        </Form.Item>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="mediaType" label={translate("administration.mediaType")} rules={[{ required: true }]}>
                            <Select
                                options={[
                                    { label: translate("administration.image"), value: "image" },
                                    { label: translate("administration.video"), value: "video" },
                                ]}
                            />
                        </Form.Item>
                        <Form.Item name="targetType" label={translate("administration.targetEntry")} rules={[{ required: true }]}>
                            <Select
                                options={[
                                    { label: translate("administration.imageWorkspace"), value: "image" },
                                    { label: translate("administration.videoWorkspace"), value: "video" },
                                    { label: translate("administration.infiniteCanvas"), value: "canvas" },
                                    { label: translate("administration.assetLibrary"), value: "asset" },
                                ]}
                            />
                        </Form.Item>
                    </div>
                    <Form.Item name="mediaUrl" label={translate("administration.mediaURL")} rules={[{ required: true, type: "url", message: translate("administration.enterAValidMediaURL") }]}>
                        <Input placeholder="https://..." />
                    </Form.Item>
                    <Form.Item name="thumbnailUrl" label={translate("administration.videoThumbnailURL")} rules={[{ type: "url", message: translate("administration.enterAValidURL") }]}>
                        <Input placeholder={translate("administration.optionalForVideoLeaveEmptyForImages")} />
                    </Form.Item>
                    {previewMediaUrl ? (
                        <div className="mb-4 overflow-hidden rounded-[8px] border border-[var(--studio-line)] bg-[var(--studio-media)]">
                            {previewMediaType === "video" ? (
                                <video src={previewMediaUrl} poster={previewThumbnailUrl || undefined} muted controls className="mx-auto max-h-64 w-full object-contain" />
                            ) : (
                                <img src={previewMediaUrl} alt={translate("administration.showcasePreview")} className="mx-auto max-h-64 w-full object-contain" />
                            )}
                        </div>
                    ) : null}
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Form.Item name="targetPath" label={translate("administration.targetPath")}>
                            <Input placeholder={translate("administration.generatedFromTargetEntryEGImage")} />
                        </Form.Item>
                        <Form.Item name="sortOrder" label={translate("administration.sort")}>
                            <InputNumber className="w-full" min={0} precision={0} />
                        </Form.Item>
                    </div>
                    <Form.Item name="promptContent" label={translate("administration.linkPrompt")}>
                        <Input.TextArea rows={3} placeholder={translate("administration.promptUsedWhenOpeningTheArtwork")} />
                    </Form.Item>
                    <Form.Item name="status" label={translate("administration.status")}>
                        <Select
                            options={[
                                { label: translate("administration.enable"), value: 1 },
                                { label: translate("administration.disable_4e6fd0"), value: 0 },
                            ]}
                        />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
}
