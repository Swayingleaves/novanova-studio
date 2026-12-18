import { BookOpenText, Clapperboard, FileText, Flame, Frame, ImageIcon, Images, Plug, ShoppingBag, SendToBack, Store, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type NavigationTool = {
    slug: string;
    labelKey: string;
    icon: LucideIcon;
    adminOnly?: boolean;
    /** 近期新增功能，在导航中展示 NEW 角标。 */
    isNew?: boolean;
    group: "create" | "resources" | "settings";
};

export const navigationTools = [
    { slug: "image",   labelKey: "common.image",     icon: ImageIcon,    group: "create",    adminOnly: undefined, isNew: undefined },
    { slug: "video",   labelKey: "common.video",     icon: Clapperboard, group: "create",    adminOnly: undefined, isNew: undefined },
    { slug: "canvas",  labelKey: "common.infiniteCanvas",   icon: SendToBack,    group: "create",    adminOnly: undefined, isNew: undefined },
    { slug: "script",  labelKey: "common.scriptCreation",   icon: BookOpenText,  group: "create",    adminOnly: undefined, isNew: true },
    { slug: "comic-drama", labelKey: "common.comicDramaCreation", icon: Frame,       group: "create",    adminOnly: undefined, isNew: true },
    { slug: "ecommerce", labelKey: "common.ecommerce", icon: ShoppingBag, group: "create", adminOnly: undefined, isNew: true },
    { slug: "viral-clone", labelKey: "common.viralClone", icon: Flame, group: "create", adminOnly: undefined, isNew: true },
    { slug: "assets",  labelKey: "common.assetLibrary",   icon: Images,       group: "resources", adminOnly: undefined, isNew: undefined },
    { slug: "prompts", labelKey: "common.promptLibrary",   icon: FileText,     group: "resources", adminOnly: undefined, isNew: undefined },
    { slug: "skill-market", labelKey: "common.skillMarket", icon: Store,      group: "resources", adminOnly: undefined, isNew: undefined },
    { slug: "plugin",       labelKey: "common.agentPlugin", icon: Plug,       group: "resources", adminOnly: undefined, isNew: true },
    { slug: "admin/system", labelKey: "common.administration", icon: Users,    group: "settings",  adminOnly: true,      isNew: undefined },
] as const satisfies readonly NavigationTool[];

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];

export const NAV_GROUPS = [
    { key: "create",    labelKey: "common.create" },
    { key: "resources", labelKey: "common.resources" },
    { key: "settings",  labelKey: "common.settings" },
] as const;
