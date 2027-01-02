import { useConfigStore, type ModelCapability } from "@/features/settings/stores/use-config-store";
import type { SystemNotification } from "@/services/api/server-content";

const PENDING_TARGET_MODEL_STORAGE_KEY = "novanova:announcement:pending-target-model";

export type AnnouncementTargetPageOption = {
    value: string;
    label: string;
    capability?: ModelCapability;
};

/** 公告与试用横幅可跳转的站内目标页面清单及对应默认模型能力。 */
export const ANNOUNCEMENT_TARGET_PAGE_OPTIONS: readonly AnnouncementTargetPageOption[] = [
    { value: "/image", label: "图片生成 (/image)", capability: "image" },
    { value: "/video", label: "视频生成 (/video)", capability: "video" },
    { value: "/canvas", label: "无限画布 (/canvas)" },
    { value: "/script", label: "剧本创作 (/script)", capability: "text" },
    { value: "/comic-drama", label: "漫剧创作 (/comic-drama)" },
    { value: "/ecommerce", label: "电商工具箱 (/ecommerce)" },
    { value: "/viral-clone", label: "爆款复刻 (/viral-clone)" },
    { value: "/skill-market", label: "技能市场 (/skill-market)" },
    { value: "/prompts", label: "提示词库 (/prompts)" },
];

/** 横幅充值跳转的固定路径。 */
export const BANNER_RECHARGE_PATH = "/credits/purchase";

/** 推导目标页面对应的模型能力筛选，未限定时返回 undefined 表示可选全部能力模型。 */
export function announcementTargetCapability(targetPath?: string | null): ModelCapability | undefined {
    const normalized = targetPath?.trim();
    if (!normalized) return undefined;
    return ANNOUNCEMENT_TARGET_PAGE_OPTIONS.find((item) => item.value === normalized)?.capability;
}

/** 解析横幅按钮展示文案。 */
export function resolveBannerActionLabel(notification: Pick<SystemNotification, "actionLabel" | "bannerActionType">): string {
    const custom = notification.actionLabel?.trim();
    if (custom) return custom;
    return notification.bannerActionType === "recharge" ? "立即充值" : "去试用";
}

function writePendingTargetModel(targetModel: string, targetPath?: string | null): void {
    if (typeof window === "undefined") return;
    try {
        window.sessionStorage.setItem(
            PENDING_TARGET_MODEL_STORAGE_KEY,
            JSON.stringify({ targetModel, targetPath: targetPath?.trim() || "" }),
        );
    } catch {
        // 忽略受限环境写入异常
    }
}

function clearPendingTargetModel(): void {
    if (typeof window === "undefined") return;
    try {
        window.sessionStorage.removeItem(PENDING_TARGET_MODEL_STORAGE_KEY);
    } catch {
        // 忽略受限环境异常
    }
}

/**
 * 在配置水合完成后应用未登录时暂存的模型预选，确保登录后跳转目标页仍自动选中指定模型。
 */
export function applyPendingAnnouncementTargetModel(): void {
    if (typeof window === "undefined") return;
    try {
        const raw = window.sessionStorage.getItem(PENDING_TARGET_MODEL_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { targetModel?: string; targetPath?: string };
        clearPendingTargetModel();
        if (parsed?.targetModel) {
            applyAnnouncementTargetModel(parsed.targetModel, parsed.targetPath);
        }
    } catch {
        clearPendingTargetModel();
    }
}

/**
 * 在跳转前按公告或横幅配置的预选模型同步写入全局配置，使目标页面自动选中该模型。
 * 若模型目录尚未水合完成（例如未登录访问首页后跳登录），同时暂存到 sessionStorage 供水合后补齐。
 */
export function applyAnnouncementTargetModel(targetModel?: string | null, targetPath?: string | null): void {
    const model = targetModel?.trim();
    if (!model) return;
    const { hydrated, config, updateConfig } = useConfigStore.getState();
    if (!hydrated || !config.models.length) {
        writePendingTargetModel(model, targetPath);
        return;
    }
    clearPendingTargetModel();
    if (config.imageModels.includes(model)) {
        updateConfig("imageModel", model);
        return;
    }
    if (config.videoModels.includes(model)) {
        updateConfig("videoModel", model);
        return;
    }
    if (config.textModels.includes(model)) {
        updateConfig("textModel", model);
        return;
    }
    if (config.audioModels.includes(model)) {
        updateConfig("audioModel", model);
        return;
    }
    // 兜底：若能力清单未命中但目标页面存在默认能力，按页面能力预置对应模型字段
    const capability = announcementTargetCapability(targetPath);
    if (capability === "image") updateConfig("imageModel", model);
    else if (capability === "video") updateConfig("videoModel", model);
    else if (capability === "text") updateConfig("textModel", model);
    else if (capability === "audio") updateConfig("audioModel", model);
}
