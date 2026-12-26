"use client";
import { SharedWorkList } from "@/features/shared-work/components/shared-work-list";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import { type ReactNode, useRef, useState } from "react";
import { App, Button, Drawer, Modal, Tabs } from "antd";
import { Activity, Bell, BookText, ChevronDown, ClipboardCheck, Coins, Flame, HardDrive, LayoutTemplate, Mail, Menu as MenuIcon, Palette, PanelLeft, Settings2, ShieldBan, ShieldCheck, Sparkles, Ticket, UserRound, UsersRound, Wallet } from "lucide-react";
import { canManageCurrentSpace, useTeamStore } from "@/features/team/stores/use-team-store";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { TeamContentScope } from "./components/team-content-scope";
import { TeamManagement, CurrentTeamManagement } from "./components/team-management";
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
import { StorageBillingManagement } from "./components/storage-billing-management";
import { CreditCardManagement } from "./components/credit-card-management";
import { ApiLogsManagement } from "./components/api-logs-management";
import { IpBlacklistManagement } from "./components/ip-blacklist-management";
import { EmailCampaignManagement } from "./components/email-campaign-management";
import { PaymentSettingsManagement } from "./components/payment-settings-management";
import { cn } from "@/shared/lib/utils";
import { UserManagement } from "@/app/(user)/admin/system/components/user-management";
import { CreditConsumptionManagement } from "@/app/(user)/admin/system/components/credit-consumption-management";
import { NotificationManagement } from "@/app/(user)/admin/system/components/notification-management";
import { PromptManagement } from "@/app/(user)/admin/system/components/prompt-management";
import { GenerationStyleManagement } from "@/app/(user)/admin/system/components/generation-style-management";
import { SkillManagement } from "@/app/(user)/admin/system/components/skill-management";
import { HomepageShowcaseManagement } from "@/app/(user)/admin/system/components/homepage-showcase-management";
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
