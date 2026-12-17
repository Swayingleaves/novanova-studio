import localforage from "localforage";
import { teamStorageKey } from "@/features/team/stores/use-team-store";
import type { ProductDetails } from "@/services/api/ecommerce";
import type { PersonaProfile, ViralCloneInput } from "@/services/api/viral-clone";
import type { AudioStrategy, ViralCloneKey } from "./modes";

export type ViralCloneDraft = {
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
            pauseAtCheckpoints: Boolean(stored?.pauseAtCheckpoints),
            imageQuality: stored?.imageQuality || "medium",
            imageResolution: stored?.imageResolution || "2K",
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
