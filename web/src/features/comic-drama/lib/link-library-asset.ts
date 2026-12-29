import type { InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import { listComicDramaAssetVersions } from "@/services/api/comic-drama";
import { resolvePrimaryAssetVersion } from "./asset-primary-version";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type {
    ComicDramaAsset,
    ComicDramaAssetType,
    ComicDramaAssetVersion,
    ComicDramaShot,
} from "../types";

export const COMIC_DRAMA_ASSET_TYPE_LABELS: Record<ComicDramaAssetType, string> = {
    character: "人物",
    scene: "场景",
    prop: "道具",
};

/** 计算短指纹，避免将整段 base64 data URL 写入 JSONB 去重键。 */
function fingerprintDataUrl(dataUrl: string): string {
    let hash = 2166136261;
    for (let i = 0; i < dataUrl.length; i += 1) {
        hash ^= dataUrl.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return `data:${dataUrl.length}:${(hash >>> 0).toString(36)}`;
}

/** 计算全局资产在当前漫剧项目内的去重键（不占用仅限剧本实体的 sourceEntityId）。 */
export function resolveLibraryAssetKey(payload: Extract<InsertAssetPayload, { kind: "image" }>): string {
    const assetId = payload.assetId?.trim();
    if (assetId) return assetId;
    const storageKey = payload.storageKey?.trim();
    if (storageKey) return `storage:${storageKey}`;
    const url = payload.dataUrl.trim();
    if (url.startsWith("data:")) return fingerprintDataUrl(url);
    return `url:${url}`.slice(0, 512);
}

/** 从全局资产的备注或设定卡片中提取外观描述。 */
export function buildLibraryAssetDescription(payload: Extract<InsertAssetPayload, { kind: "image" }>): string {
    const parts: string[] = [];
    if (payload.note?.trim()) parts.push(payload.note.trim());

    const charDefault = payload.characterProfile?.stages?.default;
    if (charDefault) {
        const meta = [
            charDefault.gender && `性别：${charDefault.gender}`,
            charDefault.age && `年龄：${charDefault.age}`,
            charDefault.height && `身高：${charDefault.height}`,
            charDefault.personality && `性格：${charDefault.personality}`,
            charDefault.note,
        ].filter(Boolean);
        if (meta.length) parts.push(meta.join("；"));
    }

    const item = payload.itemProfile;
    if (item) {
        const meta = [
            item.category && `类别：${item.category}`,
            item.material && `材质：${item.material}`,
            item.dimensions && `尺寸：${item.dimensions}`,
            item.note,
        ].filter(Boolean);
        if (meta.length) parts.push(meta.join("；"));
    }

    const sceneDefault = payload.sceneProfile?.stages?.default;
    if (sceneDefault) {
        const meta = [
            sceneDefault.spaceType && `空间：${sceneDefault.spaceType}`,
            sceneDefault.lighting && `光影：${sceneDefault.lighting}`,
            sceneDefault.weather && `氛围：${sceneDefault.weather}`,
            sceneDefault.note,
        ].filter(Boolean);
        if (meta.length) parts.push(meta.join("；"));
    }

    return Array.from(new Set(parts.filter(Boolean))).join("\n").slice(0, 12000);
}

export type LinkLibraryAssetResult = {
    status: "created" | "reused" | "alreadyLinked";
    asset: ComicDramaAsset;
    version: ComicDramaAssetVersion;
    shotNumber: number;
};

/**
 * 将全局资产库选中的图片资产直接关联到指定漫剧镜头。
 * 同一全局资产（按 voicePreference.libraryAssetKey 匹配）在当前项目中已存在时直接复用其已有版本，避免重复创建。
 */
export async function linkLibraryAssetToShot(params: {
    shot: ComicDramaShot;
    assetType: ComicDramaAssetType;
    payload: InsertAssetPayload;
}): Promise<LinkLibraryAssetResult> {
    const { shot, assetType, payload } = params;
    if (payload.kind !== "image") {
        throw new Error("仅支持选择图片类资产");
    }

    const store = useComicDramaStore.getState();
    const workspace = store.workspace;
    if (!workspace?.projectId) {
        throw new Error("当前漫剧项目尚未加载");
    }

    const libraryAssetKey = resolveLibraryAssetKey(payload);
    const assetName = (payload.title?.trim() || COMIC_DRAMA_ASSET_TYPE_LABELS[assetType]).slice(0, 200);
    const description = buildLibraryAssetDescription(payload);
    const referenceMedia = [{
        id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        storageKey: payload.storageKey || "",
        url: payload.dataUrl,
        mimeType: payload.mimeType || "image/png",
        name: assetName,
    }];

    const existingAsset = workspace.assets.find(
        (item) =>
            item.usageStatus !== "archived" &&
            item.assetType === assetType &&
            item.voicePreference?.libraryAssetKey === libraryAssetKey,
    );

    let asset: ComicDramaAsset;
    let version: ComicDramaAssetVersion | null = null;
    let status: "created" | "reused" = "created";

    if (existingAsset) {
        asset = existingAsset;
        status = "reused";
        const versions = await listComicDramaAssetVersions(workspace.projectId, existingAsset.id);
        version = resolvePrimaryAssetVersion(versions, workspace.media);
        if (!version) {
            await store.saveAsset({
                id: existingAsset.id,
                assetType: existingAsset.assetType,
                sourceEntityId: existingAsset.sourceEntityId ?? null,
                name: existingAsset.name,
                description: existingAsset.description || description,
                voicePreference: existingAsset.voicePreference || { libraryAssetKey },
                usageStatus: existingAsset.usageStatus || "active",
                revision: existingAsset.revision,
            });
            const refreshed = await listComicDramaAssetVersions(workspace.projectId, existingAsset.id);
            version = resolvePrimaryAssetVersion(refreshed, workspace.media);
            if (!version) {
                throw new Error("未能初始化视觉资产主载体，请稍后重试");
            }
            version = await store.saveAssetVersion({
                id: version.id,
                assetId: existingAsset.id,
                versionName: version.versionName || "默认外观",
                variantType: version.variantType || "default",
                appearanceDescription: description || existingAsset.description || "",
                referenceMedia,
                attributes: { ...(version.attributes || {}), libraryAssetKey },
                status: version.status || "active",
                revision: version.revision,
            });
        }
    } else {
        asset = await store.saveAsset({
            id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            assetType,
            sourceEntityId: null,
            name: assetName,
            description,
            voicePreference: { libraryAssetKey },
            usageStatus: "active",
            revision: 0,
        });
        const refreshed = await listComicDramaAssetVersions(workspace.projectId, asset.id);
        const primary = resolvePrimaryAssetVersion(refreshed, workspace.media);
        if (!primary) {
            throw new Error("未能初始化视觉资产主载体，请稍后重试");
        }
        version = await store.saveAssetVersion({
            id: primary.id,
            assetId: asset.id,
            versionName: primary.versionName || "默认外观",
            variantType: primary.variantType || "default",
            appearanceDescription: description,
            referenceMedia,
            attributes: { ...(primary.attributes || {}), libraryAssetKey },
            status: primary.status || "active",
            revision: primary.revision,
        });
    }

    const latestShot = useComicDramaStore.getState().workspace?.shots.find((item) => item.id === shot.id) || shot;
    if (latestShot.assetVersionIds.includes(version.id)) {
        return { status: "alreadyLinked", asset, version, shotNumber: latestShot.shotNumber };
    }

    await store.saveShot({
        id: latestShot.id,
        sourceEpisodeId: latestShot.sourceEpisodeId,
        sourceSceneId: latestShot.sourceSceneId,
        sourceScriptExcerpt: latestShot.sourceScriptExcerpt,
        shotNumber: latestShot.shotNumber,
        sortOrder: latestShot.sortOrder,
        durationSeconds: latestShot.durationSeconds,
        shotSize: latestShot.shotSize,
        composition: latestShot.composition,
        visualDescription: latestShot.visualDescription,
        actionDescription: latestShot.actionDescription,
        cameraMovement: latestShot.cameraMovement,
        lightingAtmosphere: latestShot.lightingAtmosphere,
        dialogueVoiceover: latestShot.dialogueVoiceover,
        soundDescription: latestShot.soundDescription,
        styleOverride: latestShot.styleOverride,
        includeSubtitles: Boolean(latestShot.includeSubtitles),
        productionStatus: latestShot.productionStatus,
        assetVersionIds: [...latestShot.assetVersionIds, version.id],
        revision: latestShot.revision,
    });

    return { status, asset, version, shotNumber: latestShot.shotNumber };
}

/** 仅解除指定资产版本与当前镜头的关联，不会删除资产库中的资产。 */
export async function unlinkShotAssetVersion(shot: ComicDramaShot, versionId: string): Promise<number> {
    const store = useComicDramaStore.getState();
    const latestShot = store.workspace?.shots.find((item) => item.id === shot.id) || shot;
    const nextIds = (latestShot.assetVersionIds || []).filter((id) => id !== versionId);
    if (nextIds.length === (latestShot.assetVersionIds || []).length) {
        return latestShot.shotNumber;
    }
    await store.saveShot({
        id: latestShot.id,
        sourceEpisodeId: latestShot.sourceEpisodeId,
        sourceSceneId: latestShot.sourceSceneId,
        sourceScriptExcerpt: latestShot.sourceScriptExcerpt,
        shotNumber: latestShot.shotNumber,
        sortOrder: latestShot.sortOrder,
        durationSeconds: latestShot.durationSeconds,
        shotSize: latestShot.shotSize,
        composition: latestShot.composition,
        visualDescription: latestShot.visualDescription,
        actionDescription: latestShot.actionDescription,
        cameraMovement: latestShot.cameraMovement,
        lightingAtmosphere: latestShot.lightingAtmosphere,
        dialogueVoiceover: latestShot.dialogueVoiceover,
        soundDescription: latestShot.soundDescription,
        styleOverride: latestShot.styleOverride,
        includeSubtitles: Boolean(latestShot.includeSubtitles),
        productionStatus: latestShot.productionStatus,
        assetVersionIds: nextIds,
        revision: latestShot.revision,
    });
    return latestShot.shotNumber;
}
