import { serverGet, serverPost } from "./server-request";
import type { CreationMode } from "@/features/generation/lib/creation-mode-preference";

export type CreationComposerModuleKey = "image" | "video" | "homepage";

export type CreationComposerComponentKey =
    | "style"
    | "skill"
    | "upload"
    | "prompt-library"
    | "assets"
    | "mode"
    | "optimize-prompt";

export type CreationComposerItemConfig = {
    componentKey: CreationComposerComponentKey;
    enabled: boolean;
    sortOrder: number;
};

export type CreationComposerModuleConfig = {
    moduleKey: CreationComposerModuleKey;
    defaultCreationMode: CreationMode;
    items: CreationComposerItemConfig[];
};

export type SaveCreationComposerConfigInput = {
    moduleKey: CreationComposerModuleKey;
    defaultCreationMode: CreationMode;
    items: Array<{
        componentKey: CreationComposerComponentKey;
        enabled: boolean;
    }>;
};

/** 公开读取全部模块的 AI 对话框配置，未登录也可访问。 */
export const listCreationComposerConfigs = () =>
    serverGet<CreationComposerModuleConfig[]>("/platform/listCreationComposerConfigs", { auth: false });

/** 平台管理员独立保存单个模块的 AI 对话框配置。 */
export const saveCreationComposerConfig = (payload: SaveCreationComposerConfigInput) =>
    serverPost<CreationComposerModuleConfig>("/admin/platform/saveCreationComposerConfig", payload);
