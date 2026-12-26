import localforage from "localforage";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import type { ProductDetails } from "@/services/api/ecommerce";
import type { PersonaProfile, ViralCloneInput } from "@/services/api/viral-clone";
import { DEFAULT_MAX_SHOT_DURATION_SECONDS, defaultCloneModeForTool, type AudioStrategy, type CloneMode, type RoutePreference, type SegmentStrategy, type ViralCloneKey } from "./modes";

export type ViralCloneDraft = {
    presetKey?: ViralCloneKey;
    routePreference?: RoutePreference;
    segmentStrategy?: SegmentStrategy;
    sourceVideoKey?: string;
    trimRange?: { startSec: number; endSec: number };
    characterKeys: string[];
    personaId?: string;
    personaSnapshot?: PersonaProfile;
    productKeys: string[];
    productId?: string;
    productDetails?: ProductDetails;
    templateKey?: string;
    aspectRatio: ViralCloneInput["aspectRatio"];
    resolution: string;
    imageModel: string;
    videoModel: string;
    notes: string;
    audioStrategy: AudioStrategy;
    pauseAtCheckpoints: boolean;
    imageQuality?: string;
    imageResolution?: string;
    maxShotDurationSeconds?: number;
    cloneMode?: CloneMode;
    updatedAt: number;
};

const draftStorage = localforage.createInstance({
    name: "novanova-studio",
    storeName: "viral_clone_drafts",
});

function storageKey(userId: string | number | null | undefined, toolKey: ViralCloneKey): string {
    return teamStorageKey(`viralClone:${userId ?? "guest"}:${toolKey}`);
}

/** 判断草稿是否包含用户实际配置过的内容（素材或补充要求）。 */
export function hasViralCloneDraftContent(draft: ViralCloneDraft | null | undefined): boolean {
    if (!draft) return false;
    return Boolean(
        draft.sourceVideoKey?.trim() ||
            draft.characterKeys?.length ||
            draft.productKeys?.length ||
            draft.notes?.trim() ||
            draft.personaId ||
            draft.productId,
    );
}

/** 从 localforage 读取当前用户在当前模式下的未提交草稿。 */
export async function loadViralCloneDraft(
    userId: string | number | null | undefined,
    toolKey: ViralCloneKey,
): Promise<ViralCloneDraft | null> {
    try {
        const stored = await draftStorage.getItem<ViralCloneDraft>(storageKey(userId, toolKey));
        if (!hasViralCloneDraftContent(stored)) return null;
        return {
            sourceVideoKey: stored?.sourceVideoKey?.trim() || undefined,
            trimRange: stored?.trimRange,
            characterKeys: Array.isArray(stored?.characterKeys) ? stored.characterKeys.filter(Boolean) : [],
            personaId: stored?.personaId,
            personaSnapshot: stored?.personaSnapshot,
            productKeys: Array.isArray(stored?.productKeys) ? stored.productKeys.filter(Boolean) : [],
            productId: stored?.productId,
            productDetails: stored?.productDetails,
            templateKey: stored?.templateKey,
            aspectRatio: stored?.aspectRatio || "auto",
            resolution: stored?.resolution || "720p",
            imageModel: stored?.imageModel || "",
            videoModel: stored?.videoModel || "",
            notes: stored?.notes || "",
            audioStrategy: stored?.audioStrategy || "native",
            routePreference:
                stored?.routePreference === "direct" || stored?.routePreference === "storyboard" || stored?.routePreference === "auto"
                    ? stored.routePreference
                    : "auto",
            segmentStrategy: stored?.segmentStrategy === "cut" || stored?.segmentStrategy === "auto" ? stored.segmentStrategy : "auto",
            pauseAtCheckpoints: Boolean(stored?.pauseAtCheckpoints),
            imageQuality: stored?.imageQuality || "medium",
            imageResolution: stored?.imageResolution || "2K",
            maxShotDurationSeconds: stored?.maxShotDurationSeconds ?? DEFAULT_MAX_SHOT_DURATION_SECONDS,
            cloneMode: stored?.cloneMode === "direct" || stored?.cloneMode === "storyboard" ? stored.cloneMode : defaultCloneModeForTool(toolKey),
            updatedAt: stored?.updatedAt || Date.now(),
        };
    } catch {
        return null;
    }
}

/** 保存未提交草稿到 localforage；当输入完全清空时自动移除记录。 */
export async function saveViralCloneDraft(
    userId: string | number | null | undefined,
    toolKey: ViralCloneKey,
    draft: ViralCloneDraft,
): Promise<void> {
    const key = storageKey(userId, toolKey);
    if (!hasViralCloneDraftContent(draft)) {
        try {
            await draftStorage.removeItem(key);
        } catch {
            // 本地存储不可用时静默忽略。
        }
        return;
    }
    try {
        await draftStorage.setItem(key, { ...draft, updatedAt: Date.now() });
    } catch {
        // 本地存储不可用时静默忽略。
    }
}

/** 提交任务成功或用户主动清空后移除本地草稿。 */
export async function clearViralCloneDraft(
    userId: string | number | null | undefined,
    toolKey: ViralCloneKey,
): Promise<void> {
    try {
        await draftStorage.removeItem(storageKey(userId, toolKey));
    } catch {
        // 本地存储不可用时静默忽略。
    }
}

function unifiedStorageKey(userId: string | number | null | undefined): string {
    return teamStorageKey(`viralClone:${userId ?? "guest"}:unified`);
}

/** 从 localforage 读取统一主工作台草稿（切换场景预设不丢失素材）。 */
export async function loadUnifiedViralCloneDraft(
    userId: string | number | null | undefined,
): Promise<ViralCloneDraft | null> {
    try {
        const stored = await draftStorage.getItem<ViralCloneDraft>(unifiedStorageKey(userId));
        if (!hasViralCloneDraftContent(stored)) return null;
        return {
            presetKey: stored?.presetKey || "singleShot",
            routePreference:
                stored?.routePreference === "direct" || stored?.routePreference === "storyboard" || stored?.routePreference === "auto"
                    ? stored.routePreference
                    : "auto",
            segmentStrategy: stored?.segmentStrategy === "cut" || stored?.segmentStrategy === "auto" ? stored.segmentStrategy : "auto",
            sourceVideoKey: stored?.sourceVideoKey?.trim() || undefined,
            trimRange: stored?.trimRange,
            characterKeys: Array.isArray(stored?.characterKeys) ? stored.characterKeys.filter(Boolean) : [],
            personaId: stored?.personaId,
            personaSnapshot: stored?.personaSnapshot,
            productKeys: Array.isArray(stored?.productKeys) ? stored.productKeys.filter(Boolean) : [],
            productId: stored?.productId,
            productDetails: stored?.productDetails,
            templateKey: stored?.templateKey,
            aspectRatio: stored?.aspectRatio || "auto",
            resolution: stored?.resolution || "720p",
            imageModel: stored?.imageModel || "",
            videoModel: stored?.videoModel || "",
            notes: stored?.notes || "",
            audioStrategy: stored?.audioStrategy || "native",
            pauseAtCheckpoints: Boolean(stored?.pauseAtCheckpoints),
            imageQuality: stored?.imageQuality || "medium",
            imageResolution: stored?.imageResolution || "2K",
            maxShotDurationSeconds: stored?.maxShotDurationSeconds ?? DEFAULT_MAX_SHOT_DURATION_SECONDS,
            cloneMode: stored?.cloneMode === "direct" || stored?.cloneMode === "storyboard" ? stored.cloneMode : "storyboard",
            updatedAt: stored?.updatedAt || Date.now(),
        };
    } catch {
        return null;
    }
}

/** 保存统一主工作台草稿。 */
export async function saveUnifiedViralCloneDraft(
    userId: string | number | null | undefined,
    draft: ViralCloneDraft,
): Promise<void> {
    const key = unifiedStorageKey(userId);
    if (!hasViralCloneDraftContent(draft)) {
        try {
            await draftStorage.removeItem(key);
        } catch {
            // 忽略本地存储异常
        }
        return;
    }
    try {
        await draftStorage.setItem(key, { ...draft, updatedAt: Date.now() });
    } catch {
        // 忽略本地存储异常
    }
}

/** 清空统一主工作台草稿。 */
export async function clearUnifiedViralCloneDraft(
    userId: string | number | null | undefined,
): Promise<void> {
    try {
        await draftStorage.removeItem(unifiedStorageKey(userId));
    } catch {
        // 忽略本地存储异常
    }
}

/** 构造切换到多镜头复刻时的目标草稿，保留目标模式既有模板与独立参数。 */
export function buildMultiShotTransferDraft(
    current: ViralCloneDraft,
    existingTarget: ViralCloneDraft | null,
): ViralCloneDraft {
    const hasCharacters = current.characterKeys.length > 0;
    const hasProducts = current.productKeys.length > 0;
    return {
        sourceVideoKey: current.sourceVideoKey,
        trimRange: undefined,
        characterKeys: hasCharacters ? [...current.characterKeys] : [...(existingTarget?.characterKeys ?? [])],
        personaId: hasCharacters ? current.personaId : existingTarget?.personaId,
        personaSnapshot: hasCharacters ? current.personaSnapshot : existingTarget?.personaSnapshot,
        productKeys: hasProducts ? [...current.productKeys] : [...(existingTarget?.productKeys ?? [])],
        productId: hasProducts ? current.productId : existingTarget?.productId,
        productDetails: hasProducts ? current.productDetails : existingTarget?.productDetails,
        templateKey: existingTarget?.templateKey,
        aspectRatio: current.aspectRatio,
        resolution: current.resolution,
        imageModel: existingTarget?.imageModel || current.imageModel,
        videoModel: existingTarget?.videoModel || current.videoModel,
        notes: current.notes.trim() ? current.notes : (existingTarget?.notes || ""),
        audioStrategy: current.audioStrategy,
        segmentStrategy: current.segmentStrategy === "cut" || current.segmentStrategy === "auto" ? current.segmentStrategy : "auto",
        pauseAtCheckpoints: current.pauseAtCheckpoints,
        imageQuality: current.imageQuality,
        imageResolution: current.imageResolution,
        maxShotDurationSeconds: current.maxShotDurationSeconds ?? DEFAULT_MAX_SHOT_DURATION_SECONDS,
        cloneMode: current.cloneMode,
        updatedAt: Date.now(),
    };
}
