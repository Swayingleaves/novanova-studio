import { readVideoModelConfiguration } from "@/features/generation/lib/video-generation-constraints";
import type { AiConfig } from "@/features/settings/stores/use-config-store";
import type { ComicDramaMediaResult, ComicDramaPromptVersion } from "../types";
import type { ShotReferencePreviewItem } from "./shot-reference-images";

export type ShotVideoRouteMode = "text-to-video" | "image-to-video" | "reference-to-video" | "unsupported";

export const DEFAULT_MAX_REFERENCE_IMAGE_COUNT = 9;

export type ShotVideoImageLimits = {
    maxImageToVideoImages: number;
    maxReferenceToVideoImages: number;
};

export type ShotVideoModeResolution = {
    mode: ShotVideoRouteMode;
    label: string;
    warning?: string;
    blockingError?: string;
};

export type ShotVideoStalenessResult = {
    stale: boolean;
    reason: string;
};

/** 读取指定视频模型在图生视频与全能参考模式下的实际参考图上限。 */
export function resolveModelVideoMaxImages(config: AiConfig, model?: string): ShotVideoImageLimits {
    const modelConfig = readVideoModelConfiguration(config, model);
    if (!modelConfig) {
        return {
            maxImageToVideoImages: DEFAULT_MAX_REFERENCE_IMAGE_COUNT,
            maxReferenceToVideoImages: DEFAULT_MAX_REFERENCE_IMAGE_COUNT,
        };
    }
    if (modelConfig.isCustomModel) {
        return {
            maxImageToVideoImages: modelConfig.videoGenerationConstraints?.["image-to-video"]?.maximumImageCount ?? 1,
            maxReferenceToVideoImages: modelConfig.videoGenerationConstraints?.["reference-to-video"]?.maximumImageCount ?? DEFAULT_MAX_REFERENCE_IMAGE_COUNT,
        };
    }
    const billingMax = modelConfig.videoBillingConfiguration?.maximumReferenceImageCount ?? DEFAULT_MAX_REFERENCE_IMAGE_COUNT;
    return {
        maxImageToVideoImages: billingMax,
        maxReferenceToVideoImages: billingMax,
    };
}

/** 读取指定视频模型声明的能力列表（优先精确匹配 modelCapabilities，再回退公开配置）。 */
export function resolveModelVideoCapabilities(config: AiConfig, model?: string): string[] {
    if (!model?.trim()) return [];
    const trimmed = model.trim();
    const bareName = trimmed.includes("::") ? trimmed.slice(trimmed.indexOf("::") + 2) : trimmed;
    const direct = config.modelCapabilities.find((item) => item.model === trimmed);
    if (direct?.capabilities?.length) return direct.capabilities;
    const byBare = config.modelCapabilities.find((item) => {
        const itemBare = item.model.includes("::") ? item.model.slice(item.model.indexOf("::") + 2) : item.model;
        return itemBare === bareName;
    });
    if (byBare?.capabilities?.length) return byBare.capabilities;
    const videoConfig = readVideoModelConfiguration(config, trimmed);
    return videoConfig?.capabilities?.length ? videoConfig.capabilities : [];
}

/** 与后端逐分支镜像：根据当前镜头参考图数量、模型能力及参考图上限决定实际视频生成模式。 */
export function resolveShotVideoMode(
    refCount: number,
    capabilities: string[],
    limits?: Partial<ShotVideoImageLimits>,
): ShotVideoModeResolution {
    const hasCaps = capabilities.length > 0;
    const supportsT2V = capabilities.includes("text-to-video");
    const supportsI2V = capabilities.includes("image-to-video");
    const supportsR2V = capabilities.includes("reference-to-video");
    const maxI2V = limits?.maxImageToVideoImages ?? DEFAULT_MAX_REFERENCE_IMAGE_COUNT;
    const maxR2V = limits?.maxReferenceToVideoImages ?? DEFAULT_MAX_REFERENCE_IMAGE_COUNT;

    if (refCount <= 0) {
        if (!hasCaps || supportsT2V) {
            return {
                mode: "text-to-video",
                label: "文生视频",
                warning: "无参考图，将使用文生视频，跨镜人物与场景一致性较弱",
            };
        }
        return {
            mode: "unsupported",
            label: "模型不支持",
            blockingError: "当前模型不支持文生视频，请先补齐分镜首帧图/参考资产图，或切换支持文生视频的模型。",
        };
    }

    if (hasCaps && !supportsI2V && !supportsR2V) {
        return {
            mode: "unsupported",
            label: "模型不支持",
            blockingError: "当前模型不支持图生视频或多图参考模式，请切换支持参考图的视频模型。",
        };
    }

    if (refCount > 1) {
        if (supportsR2V) {
            if (maxR2V > 0 && refCount > maxR2V) {
                return {
                    mode: "unsupported",
                    label: "参考图超限",
                    blockingError: `当前镜头有 ${refCount} 张参考图，超出所选视频模型上限（最多 ${maxR2V} 张），请精简关联资产或更换模型。`,
                };
            }
            return { mode: "reference-to-video", label: "多图参考" };
        }
        if (supportsI2V) {
            if (maxI2V <= 1) {
                return {
                    mode: "image-to-video",
                    label: "图生视频",
                    warning: "当前模型在图生视频模式下仅支持 1 张参考图，多资产一致性可能减弱",
                };
            }
            if (refCount > maxI2V) {
                return {
                    mode: "unsupported",
                    label: "参考图超限",
                    blockingError: `当前镜头有 ${refCount} 张参考图，超出所选视频模型上限（最多 ${maxI2V} 张），请精简关联资产或更换模型。`,
                };
            }
            return { mode: "image-to-video", label: "多图图生" };
        }
    }

    if (!hasCaps || supportsI2V) {
        return { mode: "image-to-video", label: "图生视频" };
    }
    return { mode: "reference-to-video", label: "多图参考" };
}

/** 去除 URL 查询参数与锚点，避免对象存储临时签名刷新导致误报参考图变更。 */
function stripUrlQuery(url: unknown): string {
    if (typeof url !== "string") return "";
    const trimmed = url.trim();
    if (!trimmed) return "";
    const qIdx = trimmed.indexOf("?");
    const hIdx = trimmed.indexOf("#");
    let cut = trimmed.length;
    if (qIdx >= 0 && qIdx < cut) cut = qIdx;
    if (hIdx >= 0 && hIdx < cut) cut = hIdx;
    return trimmed.slice(0, cut);
}

/** 计算单张参考图稳定身份键（优先 storageKey，其次去 query 的 URL）。 */
function refIdentity(item: { storageKey?: unknown; url?: unknown }): string {
    const key = typeof item.storageKey === "string" ? item.storageKey.trim() : "";
    if (key) return `key:${key}`;
    const url = stripUrlQuery(item.url);
    return url ? `url:${url}` : "";
}

/** 解析媒体快照里记录的参考图身份序列。 */
function extractSnapshotRefIdentities(snapshot: Record<string, unknown>): string[] {
    const rawRefs = snapshot.referenceImages;
    if (Array.isArray(rawRefs)) {
        return rawRefs
            .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
            .map((entry) => refIdentity(entry))
            .filter(Boolean);
    }
    const rawKeys = snapshot.referenceStorageKeys;
    if (Array.isArray(rawKeys)) {
        return rawKeys
            .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
            .map((entry) => `key:${entry.trim()}`);
    }
    const rawUrls = snapshot.referenceImageUrls;
    if (Array.isArray(rawUrls)) {
        return rawUrls.map((entry) => {
            const url = stripUrlQuery(entry);
            return url ? `url:${url}` : "";
        }).filter(Boolean);
    }
    return [];
}

/** 读取媒体快照中记录的参考图数量（严格对齐服务端字段名 referenceCount，未记录时返回 null）。 */
function extractSnapshotRefCount(snapshot: Record<string, unknown>): number | null {
    if (snapshot.referenceCount !== undefined && snapshot.referenceCount !== null) {
        const count = Number(snapshot.referenceCount);
        if (Number.isFinite(count) && count >= 0) return Math.floor(count);
    }
    if (Array.isArray(snapshot.referenceImages)) return snapshot.referenceImages.length;
    return null;
}

/**
 * 与后端 evaluateVideoStale 逐条镜像，判断当前分镜已有视频是否已过期：
 * 1. 媒体状态为 needsUpdate；
 * 2. 旧视频无参考图（文生），但当前已补齐参考图；
 * 3. 参考图身份序列变更（忽略 URL query 签名差异）；
 * 4. promptVersionId 或提示词正文相对视频生成时已升级。
 */
export function evaluateShotVideoStaleness(input: {
    videoMedia?: ComicDramaMediaResult | null;
    adoptedPrompt?: ComicDramaPromptVersion | null;
    currentRefs: ShotReferencePreviewItem[];
}): ShotVideoStalenessResult {
    const { videoMedia, adoptedPrompt, currentRefs } = input;
    if (!videoMedia || videoMedia.mediaType !== "video") {
        return { stale: false, reason: "" };
    }
    if (videoMedia.status === "needsUpdate") {
        return { stale: true, reason: "上游内容已变更" };
    }
    if (videoMedia.status !== "completed") {
        return { stale: false, reason: "" };
    }

    const snap = (videoMedia.inputSnapshot && typeof videoMedia.inputSnapshot === "object"
        ? videoMedia.inputSnapshot
        : {}) as Record<string, unknown>;

    const oldMode = typeof snap.videoGenerationMode === "string" ? snap.videoGenerationMode.trim() : "";
    const oldRefIds = extractSnapshotRefIdentities(snap);
    const oldRefCount = extractSnapshotRefCount(snap);
    const currentRefIds = currentRefs.map((ref) => refIdentity(ref)).filter(Boolean);

    // 2. 旧文生已补图（区分未记录 null 与真实 0，避免 { referenceCount: 2 } 误判）
    if (currentRefs.length > 0) {
        const wasTextToVideo = oldMode === "text-to-video"
            || oldRefCount === 0
            || (!oldMode && oldRefCount === null && oldRefIds.length === 0);
        if (wasTextToVideo) {
            return { stale: true, reason: "已补齐参考图（原为文生视频）" };
        }
    }

    // 3. 参考图身份序列变更（仅在快照记录了参考图身份时精确比对）
    if (oldRefIds.length > 0) {
        if (oldRefIds.join("|") !== currentRefIds.join("|")) {
            return { stale: true, reason: "参考图已变更" };
        }
    } else if (oldRefCount !== null && oldRefCount > 0 && oldRefCount !== currentRefs.length) {
        return { stale: true, reason: "参考图数量已变更" };
    }

    // 4. promptVersionId 优先，未记录时回退比对 prompt 正文
    if (adoptedPrompt && adoptedPrompt.prompt?.trim()) {
        const snapPromptVersionId = typeof snap.promptVersionId === "string" ? snap.promptVersionId.trim() : "";
        if (snapPromptVersionId) {
            if (adoptedPrompt.id && snapPromptVersionId !== adoptedPrompt.id) {
                return { stale: true, reason: `提示词已更新至 v${adoptedPrompt.versionNumber}` };
            }
        } else {
            const snapPromptText = typeof snap.prompt === "string" ? snap.prompt.trim() : "";
            if (snapPromptText && snapPromptText !== adoptedPrompt.prompt.trim()) {
                return { stale: true, reason: "最终提示词正文已更新" };
            }
        }
    }

    return { stale: false, reason: "" };
}
