import type { ServerUserImagePassStatus } from "@/services/api/server-credits";

const RESOLUTION_RANKS: Record<string, number> = {
    "1K": 1,
    "2K": 2,
    "4K": 3,
    "8K": 4,
};

function resolutionRank(resolution?: string | null): number {
    const normalized = (resolution || "").trim().toUpperCase();
    const effective = !normalized || normalized === "AUTO" ? "2K" : normalized;
    return RESOLUTION_RANKS[effective] ?? 0;
}

/** 判断用户当前生图畅享卡是否覆盖本次生图请求（个人空间 + 未过期 + 今日余量充足 + 命中模型/分辨率范围）。 */
export function isImagePassCoveringRequest(
    pass: ServerUserImagePassStatus | null | undefined,
    options: {
        model?: string | null;
        resolution?: string | null;
        count?: number;
        isTeam?: boolean;
        now?: Date;
    },
): boolean {
    if (!pass || !pass.hasActivePass || options.isTeam) {
        return false;
    }
    if (pass.expiresAt) {
        const expiresAtMs = new Date(pass.expiresAt).getTime();
        const nowMs = (options.now ?? new Date()).getTime();
        if (!Number.isNaN(expiresAtMs) && expiresAtMs <= nowMs) {
            return false;
        }
    }
    const count = Math.max(1, Math.floor(Number(options.count) || 1));
    if (pass.remainingToday < count) {
        return false;
    }
    const allowedModels = pass.allowedModels || [];
    if (allowedModels.length > 0) {
        const modelKey = (options.model || "").trim();
        if (!modelKey || !allowedModels.includes(modelKey)) {
            return false;
        }
    }
    if (pass.maxResolution && pass.maxResolution.trim() !== "") {
        const maxRank = RESOLUTION_RANKS[pass.maxResolution.trim().toUpperCase()];
        const reqRank = resolutionRank(options.resolution);
        if (!maxRank || !reqRank || reqRank > maxRank) {
            return false;
        }
    }
    return true;
}

/** 按当前可用模型列表拆分畅享卡配置的适用模型，过滤已删除/下线的模型。 */
export type PartitionedImagePassModels = {
    /** 未限制具体模型（对全部可用图片模型生效）。 */
    unlimited: boolean;
    /** 当前仍在线可用的适用模型。 */
    activeModels: string[];
    /** 原配置中存在、但当前已删除或不可用的模型。 */
    unavailableModels: string[];
};

/** 拆分畅享卡的适用模型为「当前可用」与「已下线」。availableModels 未就绪时不判定下线。 */
export function partitionImagePassAllowedModels(
    allowedModels?: string[] | null,
    availableModels?: readonly string[] | null,
): PartitionedImagePassModels {
    const configured: string[] = [];
    const seen = new Set<string>();
    for (const raw of allowedModels || []) {
        const model = raw?.trim();
        if (!model || seen.has(model)) continue;
        seen.add(model);
        configured.push(model);
    }
    if (configured.length === 0) {
        return { unlimited: true, activeModels: [], unavailableModels: [] };
    }
    if (!availableModels) {
        return { unlimited: false, activeModels: configured, unavailableModels: [] };
    }
    const availableSet = new Set(availableModels);
    const activeModels: string[] = [];
    const unavailableModels: string[] = [];
    for (const model of configured) {
        if (availableSet.has(model)) {
            activeModels.push(model);
        } else {
            unavailableModels.push(model);
        }
    }
    return { unlimited: false, activeModels, unavailableModels };
}

/** 格式化生图畅享卡适用范围文案（模型与最高分辨率）。 */
export function formatImagePassScopeSummary(
    scope: { allowedModels?: string[] | null; maxResolution?: string | null },
    resolveModelLabel?: (model: string) => string,
): string {
    const models = (scope.allowedModels || []).filter(Boolean);
    const modelText =
        models.length === 0
            ? "全部图片模型"
            : models.length <= 2
              ? models.map((m) => (resolveModelLabel ? resolveModelLabel(m) : m)).join("、")
              : `${models
                    .slice(0, 2)
                    .map((m) => (resolveModelLabel ? resolveModelLabel(m) : m))
                    .join("、")} 等 ${models.length} 个模型`;
    const resolutionText = scope.maxResolution ? `最高 ${scope.maxResolution}` : "不限分辨率";
    return `${modelText} · ${resolutionText}`;
}

/** 格式化生图畅享卡卡片精简摘要（自动剔除已下线模型计数；全被删除时不误显示为全部模型）。 */
export function formatImagePassBriefScope(
    scope: { allowedModels?: string[] | null; maxResolution?: string | null },
    availableModels?: readonly string[] | null,
): string {
    const { unlimited, activeModels } = partitionImagePassAllowedModels(scope.allowedModels, availableModels);
    const modelText = unlimited
        ? "全部图片模型"
        : activeModels.length > 0
          ? `指定 ${activeModels.length} 个模型`
          : "暂无可用适用模型";
    const resolutionText = scope.maxResolution ? `最高 ${scope.maxResolution}` : "不限分辨率";
    return `${modelText} · ${resolutionText}`;
}
