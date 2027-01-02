import { canvasAssetCardLabelKey } from "@/features/assets/lib/asset-library";
import {
    characterAgesEnabled,
    characterGenderLabelKey,
    characterProfileSummary,
    characterStageLabelKey,
    filledCharacterStages,
    firstCharacterPortrait,
} from "@/features/assets/lib/character-profile";
import {
    filledSceneStages,
    firstSceneAngleImage,
    firstSceneCover,
    itemProfileSummary,
    sceneProfileSummary,
    sceneSpaceTypeLabelKey,
    sceneStageLabelKey,
    sceneTimeStagesEnabled,
} from "@/features/assets/lib/setting-profiles";
import {
    CHARACTER_STAGE_KEYS,
    SCENE_STAGE_KEYS,
    type Asset,
    type AssetLibrary,
    type CharacterProfile,
    type CharacterStage,
    type CharacterStageImage,
    type CharacterStageKey,
    type CharacterVoice,
    type ItemProfile,
    type SceneProfile,
    type SceneStage,
    type SceneStageKey,
} from "@/features/assets/stores/use-asset-store";
import type { ReferenceImage } from "@/features/generation/types/image";
import type { ReferenceAudio } from "@/features/generation/types/media";
import { translateMessage as translate } from "@/features/locale/translate";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type { CanvasAssetCardNode, CanvasAssetCardReferenceSelection, CanvasImageContent, CanvasNode } from "../types";

export type AssetCardReferenceSlot = keyof CanvasAssetCardReferenceSelection;

export type AssetCardResolvedImage = {
    id: string;
    slot: Exclude<AssetCardReferenceSlot, "text" | "voice">;
    title: string;
    annotation: string;
    image: ReferenceImage;
};

export type AssetCardResolvedAudio = {
    id: string;
    slot: "voice";
    title: string;
    annotation: string;
    audio: ReferenceAudio;
};

export type AssetCardResolvedSnapshot = {
    library: AssetLibrary;
    cardLabel: string;
    title: string;
    note: string;
    tags: string[];
    profile?: CharacterProfile;
    itemProfile?: ItemProfile;
    sceneProfile?: SceneProfile;
    agesEnabled: boolean;
    availableStages: CharacterStageKey[];
    stageKey?: CharacterStageKey;
    stage?: CharacterStage;
    timeStagesEnabled: boolean;
    availableSceneStages: SceneStageKey[];
    sceneStageKey?: SceneStageKey;
    sceneStage?: SceneStage;
    portraitCover?: CanvasImageContent;
    fourViewSheet?: CanvasImageContent;
    threeViewSheet?: CanvasImageContent;
    sceneViews: {
        panorama?: CanvasImageContent;
        frontView?: CanvasImageContent;
        sideView?: CanvasImageContent;
        topView?: CanvasImageContent;
    };
    voice?: CharacterVoice;
    structuredText: string;
    plainText: string;
    selection: Required<CanvasAssetCardReferenceSelection>;
};

export type AssetCardReferenceOptions = {
    assets?: readonly Asset[];
    targetNode?: CanvasNode;
    videoGenerationMode?: VideoGenerationMode;
    supportsAudioInput?: boolean;
};

export type AssetCardResolvedOutputs = {
    snapshot: AssetCardResolvedSnapshot;
    images: AssetCardResolvedImage[];
    audio?: AssetCardResolvedAudio;
    text: string;
};

/** 合并画布设定卡快照与我的资产实时记录，保证详情与下游生成都能拿到最新修改。 */
export function resolveAssetCardSnapshot(node: CanvasAssetCardNode, assets?: readonly Asset[]): AssetCardResolvedSnapshot {
    const liveAsset = node.assetCard.assetId ? assets?.find((item) => item.id === node.assetCard.assetId) : undefined;
    const library = liveAsset?.library || node.assetCard.library;
    const cardLabel = translate(canvasAssetCardLabelKey(library));
    const title = liveAsset?.title?.trim() || node.title?.trim() || cardLabel;
    const profile = liveAsset?.characterProfile ?? node.assetCard.characterProfile;
    const itemProfile = liveAsset?.itemProfile ?? node.assetCard.itemProfile;
    const sceneProfile = liveAsset?.sceneProfile ?? node.assetCard.sceneProfile;
    const note = (liveAsset?.note ?? node.assetCard.note ?? "").trim();
    const tags = liveAsset?.tags ?? node.assetCard.tags ?? [];
    const fallbackCover = resolveFallbackCover(node, liveAsset);

    const agesEnabled = library === "character" && characterAgesEnabled(profile);
    const availableStages = library === "character" ? resolveAvailableCharacterStages(profile, agesEnabled) : [];
    const stageKey = library === "character" ? pickActiveCharacterStageKey(profile, node.assetCard.selectedStage, availableStages, agesEnabled) : undefined;
    const stage = stageKey ? profile?.stages[stageKey] : undefined;

    const timeStagesEnabled = library === "scene" && sceneTimeStagesEnabled(sceneProfile);
    const availableSceneStages = library === "scene" ? resolveAvailableSceneStages(sceneProfile, timeStagesEnabled) : [];
    const sceneStageKey = library === "scene" ? pickActiveSceneStageKey(sceneProfile, node.assetCard.selectedSceneStage, availableSceneStages, timeStagesEnabled) : undefined;
    const sceneStage = sceneStageKey ? sceneProfile?.stages[sceneStageKey] : undefined;

    const sceneViews = resolveSceneViews(library, sceneProfile, sceneStageKey, sceneStage, fallbackCover);
    const portraitCover = resolveCardCover(library, profile, stageKey, stage, itemProfile, sceneViews, fallbackCover);
    const fourViewSheet = library === "character" && stage?.fourViewSheet?.dataUrl ? stageImageToCanvasContent(stage.fourViewSheet) : undefined;
    const threeViewSheet = library === "item" && itemProfile?.threeViewSheet?.dataUrl ? stageImageToCanvasContent(itemProfile.threeViewSheet) : undefined;
    const voice = library === "character" && stage?.voice?.url ? stage.voice : undefined;

    const structuredText = formatStructuredAssetCardText({
        library,
        cardLabel,
        title,
        agesEnabled,
        stageKey,
        stage,
        itemProfile,
        timeStagesEnabled,
        sceneStageKey,
        sceneStage,
        note,
        tags,
    });
    const plainText = resolvePlainText(library, note, profile, stage, itemProfile, sceneProfile, sceneStage);
    const selection: Required<CanvasAssetCardReferenceSelection> = {
        portrait: node.assetCard.referenceSelection?.portrait !== false,
        fourViewSheet: node.assetCard.referenceSelection?.fourViewSheet !== false,
        threeViewSheet: node.assetCard.referenceSelection?.threeViewSheet !== false,
        panorama: node.assetCard.referenceSelection?.panorama !== false,
        frontView: node.assetCard.referenceSelection?.frontView !== false,
        sideView: node.assetCard.referenceSelection?.sideView !== false,
        topView: node.assetCard.referenceSelection?.topView !== false,
        text: node.assetCard.referenceSelection?.text !== false,
        voice: node.assetCard.referenceSelection?.voice !== false,
    };

    return {
        library,
        cardLabel,
        title,
        note,
        tags,
        profile,
        itemProfile,
        sceneProfile,
        agesEnabled,
        availableStages,
        stageKey,
        stage,
        timeStagesEnabled,
        availableSceneStages,
        sceneStageKey,
        sceneStage,
        portraitCover,
        fourViewSheet,
        threeViewSheet,
        sceneViews,
        voice,
        structuredText,
        plainText,
        selection,
    };
}

/** 按下游目标节点类型与生成模式计算设定卡应输出的图片、音频和文字设定。 */
export function resolveAssetCardOutputs(node: CanvasAssetCardNode, options?: AssetCardReferenceOptions): AssetCardResolvedOutputs {
    const snapshot = resolveAssetCardSnapshot(node, options?.assets);
    const isVideoTarget = options?.targetNode?.kind === "video";
    const isAudioTarget = options?.targetNode?.kind === "audio";
    const videoMode = options?.videoGenerationMode ?? (isVideoTarget && options?.targetNode?.kind === "video" ? options.targetNode.generation.videoGenerationMode || "text-to-video" : undefined);
    // 图生视频/首尾帧会把首张或全部输入图当作关键帧，过滤多视图拼版并仅保留单张主图避免变成首帧拼贴。
    const allowMultiView = !isVideoTarget || videoMode === "reference-to-video";
    // 视频全能参考或支持音频输入的音频节点（如 Seed Audio 1.5）允许输出角色音色。
    const allowVoice = Boolean(
        (isVideoTarget && videoMode === "reference-to-video" && options?.supportsAudioInput)
        || (isAudioTarget && options?.supportsAudioInput),
    );

    const roleSubject = `${librarySubjectPrefix(snapshot.library)}「${snapshot.title}」`;
    const images: AssetCardResolvedImage[] = [];

    if (snapshot.library === "character") {
        if (snapshot.selection.portrait && snapshot.portraitCover?.source) {
            const slotLabel = translate("canvas.assetCardPortrait");
            images.push({
                id: `${node.id}-portrait`,
                slot: "portrait",
                title: `${snapshot.title} · ${slotLabel}`,
                annotation: `${roleSubject}${slotLabel}`,
                image: canvasImageToReference(node.id, `${snapshot.title}-${slotLabel}.png`, snapshot.portraitCover),
            });
        }
        if (allowMultiView && snapshot.selection.fourViewSheet && snapshot.fourViewSheet?.source) {
            const slotLabel = translate("assets.characterFourView");
            images.push({
                id: `${node.id}-four-view`,
                slot: "fourViewSheet",
                title: `${snapshot.title} · ${slotLabel}`,
                annotation: `${roleSubject}${slotLabel}`,
                image: canvasImageToReference(`${node.id}-four-view`, `${snapshot.title}-${slotLabel}.png`, snapshot.fourViewSheet),
            });
        }
    } else if (snapshot.library === "item") {
        if (snapshot.selection.portrait && snapshot.portraitCover?.source) {
            const slotLabel = snapshot.itemProfile ? translate("canvas.assetCardMainImage") : translate("canvas.assetCardReferenceImage");
            images.push({
                id: `${node.id}-main`,
                slot: "portrait",
                title: `${snapshot.title} · ${slotLabel}`,
                annotation: `${roleSubject}${slotLabel}`,
                image: canvasImageToReference(node.id, `${snapshot.title}-${slotLabel}.png`, snapshot.portraitCover),
            });
        }
        if (allowMultiView && snapshot.selection.threeViewSheet && snapshot.threeViewSheet?.source) {
            const slotLabel = translate("assets.itemThreeView");
            images.push({
                id: `${node.id}-three-view`,
                slot: "threeViewSheet",
                title: `${snapshot.title} · ${slotLabel}`,
                annotation: `${roleSubject}${slotLabel}`,
                image: canvasImageToReference(`${node.id}-three-view`, `${snapshot.title}-${slotLabel}.png`, snapshot.threeViewSheet),
            });
        }
    } else {
        const sceneAngleSpecs: Array<{
            slot: "panorama" | "frontView" | "sideView" | "topView";
            enabled: boolean;
            content?: CanvasImageContent;
            label: string;
        }> = [
            { slot: "panorama", enabled: snapshot.selection.panorama, content: snapshot.sceneViews.panorama, label: snapshot.sceneProfile ? translate("canvas.assetCardPanorama") : translate("canvas.assetCardReferenceImage") },
            { slot: "frontView", enabled: snapshot.selection.frontView, content: snapshot.sceneViews.frontView, label: translate("assets.sceneFrontView") },
            { slot: "sideView", enabled: snapshot.selection.sideView, content: snapshot.sceneViews.sideView, label: translate("assets.sceneSideView") },
            { slot: "topView", enabled: snapshot.selection.topView, content: snapshot.sceneViews.topView, label: translate("assets.sceneTopView") },
        ];
        const enabledAngles = sceneAngleSpecs.filter((item): item is typeof item & { content: CanvasImageContent } => item.enabled && Boolean(item.content?.source));
        const selectedAngles = allowMultiView ? enabledAngles : enabledAngles.slice(0, 1);
        selectedAngles.forEach((angle, index) => {
            const refId = index === 0 ? node.id : `${node.id}-${angle.slot}`;
            images.push({
                id: `${node.id}-${angle.slot}`,
                slot: angle.slot,
                title: `${snapshot.title} · ${angle.label}`,
                annotation: `${roleSubject}${angle.label}`,
                image: canvasImageToReference(refId, `${snapshot.title}-${angle.label}.png`, angle.content),
            });
        });
    }

    let audio: AssetCardResolvedAudio | undefined;
    if (allowVoice && snapshot.selection.voice && snapshot.voice?.url) {
        const slotLabel = translate("canvas.assetCardCharacterVoice");
        audio = {
            id: `${node.id}-voice`,
            slot: "voice",
            title: `${snapshot.title} · ${slotLabel}`,
            annotation: `${roleSubject}${slotLabel}`,
            audio: {
                id: `${node.id}-voice`,
                name: snapshot.voice.fileName || `${snapshot.title}-${slotLabel}`,
                type: snapshot.voice.mimeType || "audio/mpeg",
                url: snapshot.voice.url,
                storageKey: snapshot.voice.storageKey,
                objectStorage: snapshot.voice.objectStorage,
                durationMs: snapshot.voice.durationMs,
                bytes: snapshot.voice.bytes,
            },
        };
    }

    return {
        snapshot,
        images,
        audio,
        text: snapshot.selection.text ? snapshot.structuredText : "",
    };
}

function resolveFallbackCover(node: CanvasAssetCardNode, liveAsset?: Asset): CanvasImageContent | undefined {
    if (liveAsset?.kind === "image" && liveAsset.data.dataUrl) {
        return {
            source: liveAsset.data.dataUrl,
            storageKey: liveAsset.data.storageKey,
            mimeType: liveAsset.data.mimeType,
            bytes: liveAsset.data.bytes,
            objectStorage: liveAsset.data.objectStorage,
        };
    }
    return node.assetCard.cover;
}

function resolveAvailableCharacterStages(profile: CharacterProfile | undefined, agesEnabled: boolean): CharacterStageKey[] {
    const filled = filledCharacterStages(profile);
    if (!agesEnabled) return filled.includes("default") ? ["default"] : filled.slice(0, 1);
    const ordered = CHARACTER_STAGE_KEYS.filter((key) => filled.includes(key));
    return ordered.length ? ordered : ["default"];
}

function pickActiveCharacterStageKey(
    profile: CharacterProfile | undefined,
    preferred: CharacterStageKey | undefined,
    availableStages: CharacterStageKey[],
    agesEnabled: boolean,
): CharacterStageKey | undefined {
    if (!profile) return undefined;
    if (!agesEnabled) {
        if (profile.stages.default) return "default";
        return availableStages[0];
    }
    if (preferred && profile.stages[preferred] && (availableStages.includes(preferred) || CHARACTER_STAGE_KEYS.includes(preferred))) {
        return preferred;
    }
    if (availableStages.includes("default")) return "default";
    return availableStages[0];
}

function resolveAvailableSceneStages(profile: SceneProfile | undefined, timeEnabled: boolean): SceneStageKey[] {
    const filled = filledSceneStages(profile);
    if (!timeEnabled) return filled.includes("default") ? ["default"] : filled.slice(0, 1);
    const ordered = SCENE_STAGE_KEYS.filter((key) => filled.includes(key));
    return ordered.length ? ordered : ["default"];
}

function pickActiveSceneStageKey(
    profile: SceneProfile | undefined,
    preferred: SceneStageKey | undefined,
    availableStages: SceneStageKey[],
    timeEnabled: boolean,
): SceneStageKey | undefined {
    if (!profile) return undefined;
    if (!timeEnabled) {
        if (profile.stages.default) return "default";
        return availableStages[0];
    }
    if (preferred && profile.stages[preferred] && (availableStages.includes(preferred) || SCENE_STAGE_KEYS.includes(preferred))) {
        return preferred;
    }
    if (availableStages.includes("default")) return "default";
    return availableStages[0];
}

function resolveSceneViews(
    library: AssetLibrary,
    profile: SceneProfile | undefined,
    stageKey: SceneStageKey | undefined,
    stage: SceneStage | undefined,
    fallbackCover: CanvasImageContent | undefined,
): AssetCardResolvedSnapshot["sceneViews"] {
    if (library !== "scene") return {};
    if (stage) {
        const fallbackPanorama = !stage.panorama?.dataUrl && (!stageKey || stageKey === "default") ? fallbackCover : undefined;
        return {
            panorama: stage.panorama?.dataUrl ? stageImageToCanvasContent(stage.panorama) : fallbackPanorama,
            frontView: stage.frontView?.dataUrl ? stageImageToCanvasContent(stage.frontView) : undefined,
            sideView: stage.sideView?.dataUrl ? stageImageToCanvasContent(stage.sideView) : undefined,
            topView: stage.topView?.dataUrl ? stageImageToCanvasContent(stage.topView) : undefined,
        };
    }
    if (!profile) {
        return fallbackCover?.source ? { panorama: fallbackCover } : {};
    }
    const first = !stageKey || stageKey === "default" ? firstSceneCover(profile) : undefined;
    return first?.dataUrl ? { panorama: stageImageToCanvasContent(first) } : fallbackCover?.source ? { panorama: fallbackCover } : {};
}

function resolveCardCover(
    library: AssetLibrary,
    profile: CharacterProfile | undefined,
    stageKey: CharacterStageKey | undefined,
    stage: CharacterStage | undefined,
    itemProfile: ItemProfile | undefined,
    sceneViews: AssetCardResolvedSnapshot["sceneViews"],
    fallbackCover: CanvasImageContent | undefined,
): CanvasImageContent | undefined {
    if (library === "character") {
        if (stage?.portrait?.dataUrl) return stageImageToCanvasContent(stage.portrait);
        if (!stageKey || stageKey === "default") {
            const firstPortrait = firstCharacterPortrait(profile);
            if (firstPortrait?.dataUrl) return stageImageToCanvasContent(firstPortrait);
        }
        return !profile || stageKey === "default" ? fallbackCover : undefined;
    }
    if (library === "item") {
        if (itemProfile?.mainImage?.dataUrl) return stageImageToCanvasContent(itemProfile.mainImage);
        if (!itemProfile) return fallbackCover;
        return itemProfile.threeViewSheet?.dataUrl ? undefined : fallbackCover;
    }
    return sceneViews.panorama || sceneViews.frontView || sceneViews.sideView || sceneViews.topView || fallbackCover;
}

function resolvePlainText(
    library: AssetLibrary,
    note: string,
    profile: CharacterProfile | undefined,
    stage: CharacterStage | undefined,
    itemProfile: ItemProfile | undefined,
    sceneProfile: SceneProfile | undefined,
    sceneStage: SceneStage | undefined,
): string {
    if (library === "character") {
        return (note || stagePlainText(stage) || characterProfileSummary(profile)).trim();
    }
    if (library === "item") {
        return (itemProfileSummary(itemProfile) || note).trim();
    }
    return (sceneStagePlainText(sceneStage) || note || sceneProfileSummary(sceneProfile)).trim();
}

function stageImageToCanvasContent(image: CharacterStageImage): CanvasImageContent {
    return {
        source: image.dataUrl,
        storageKey: image.storageKey,
        mimeType: image.mimeType,
        bytes: image.bytes,
        objectStorage: image.objectStorage,
    };
}

function canvasImageToReference(id: string, name: string, image: CanvasImageContent): ReferenceImage {
    return {
        id,
        name,
        type: image.mimeType || "image/png",
        dataUrl: image.source,
        storageKey: image.storageKey,
        objectStorage: image.objectStorage,
    };
}

function stagePlainText(stage: CharacterStage | undefined): string {
    if (!stage) return "";
    return [stage.age, stage.height, stage.weight, stage.personality, stage.note]
        .map((item) => item?.trim() || "")
        .filter(Boolean)
        .join("\n");
}

function sceneStagePlainText(stage: SceneStage | undefined): string {
    if (!stage) return "";
    const spaceKey = sceneSpaceTypeLabelKey(stage.spaceType);
    return [spaceKey ? translate(spaceKey) : "", stage.weather, stage.lighting, stage.note]
        .map((item) => item?.trim() || "")
        .filter(Boolean)
        .join(" · ");
}

function formatStructuredAssetCardText(input: {
    library: AssetLibrary;
    cardLabel: string;
    title: string;
    agesEnabled: boolean;
    stageKey?: CharacterStageKey;
    stage?: CharacterStage;
    itemProfile?: ItemProfile;
    timeStagesEnabled: boolean;
    sceneStageKey?: SceneStageKey;
    sceneStage?: SceneStage;
    note: string;
    tags: string[];
}): string {
    const details: string[] = [];
    if (input.library === "character" && input.stage) {
        const genderLabel = genderText(input.stage.gender);
        if (genderLabel) details.push(`${translate("assets.characterGender")}：${genderLabel}`);
        if (input.stage.age?.trim()) details.push(`${translate("assets.characterAge")}：${input.stage.age.trim()}`);
        if (input.stage.height?.trim()) details.push(`${translate("assets.characterHeight")}：${input.stage.height.trim()}`);
        if (input.stage.weight?.trim()) details.push(`${translate("assets.characterWeight")}：${input.stage.weight.trim()}`);
        if (input.stage.personality?.trim()) details.push(`${translate("assets.characterPersonality")}：${input.stage.personality.trim()}`);
        if (input.stage.note?.trim()) details.push(`${translate("assets.characterAppearance")}：${input.stage.note.trim()}`);
    } else if (input.library === "item" && input.itemProfile) {
        if (input.itemProfile.category?.trim()) details.push(`${translate("assets.itemCategory")}：${input.itemProfile.category.trim()}`);
        if (input.itemProfile.material?.trim()) details.push(`${translate("assets.itemMaterial")}：${input.itemProfile.material.trim()}`);
        if (input.itemProfile.dimensions?.trim()) details.push(`${translate("assets.itemDimensions")}：${input.itemProfile.dimensions.trim()}`);
        if (input.itemProfile.note?.trim()) details.push(`${translate("assets.itemAppearance")}：${input.itemProfile.note.trim()}`);
    } else if (input.library === "scene" && input.sceneStage) {
        const spaceKey = sceneSpaceTypeLabelKey(input.sceneStage.spaceType);
        if (spaceKey) details.push(`${translate("assets.sceneSpaceType")}：${translate(spaceKey)}`);
        if (input.sceneStage.weather?.trim()) details.push(`${translate("assets.sceneWeather")}：${input.sceneStage.weather.trim()}`);
        if (input.sceneStage.lighting?.trim()) details.push(`${translate("assets.sceneLighting")}：${input.sceneStage.lighting.trim()}`);
        if (input.sceneStage.note?.trim()) details.push(`${translate("assets.sceneAppearance")}：${input.sceneStage.note.trim()}`);
    }

    const usesStageOnlyNote = input.library === "character" || Boolean(input.itemProfile) || Boolean(input.sceneStage);
    if (input.note && !usesStageOnlyNote && !details.some((item) => item.endsWith(`：${input.note}`))) {
        details.push(input.note);
    } else if (input.library === "character" && input.note && !details.some((item) => item.endsWith(`：${input.note}`))) {
        details.push(`补充说明：${input.note}`);
    }
    if (input.tags.length) {
        details.push(`标签：${input.tags.join("、")}`);
    }
    if (!details.length) return "";

    const stageSuffix =
        input.library === "character" && input.agesEnabled && input.stageKey
            ? `（${characterStageLabelText(input.stageKey)}）`
            : input.library === "scene" && input.timeStagesEnabled && input.sceneStageKey
              ? `（${translate(sceneStageLabelKey(input.sceneStageKey))}）`
              : "";
    return `【${input.cardLabel}：${input.title}${stageSuffix}】${details.join("；")}`;
}

function genderText(gender: string | undefined): string {
    if (gender === "male") return translate("assets.characterMale");
    if (gender === "female") return translate("assets.characterFemale");
    if (gender === "other") return translate("assets.characterOther");
    return "";
}

function characterStageLabelText(stage: CharacterStageKey): string {
    if (stage === "default") return translate("assets.characterDefault");
    if (stage === "youth") return translate("assets.characterYouth");
    if (stage === "middle") return translate("assets.characterMiddle");
    return translate("assets.characterElder");
}

function librarySubjectPrefix(library: AssetLibrary): string {
    if (library === "character") return translate("assets.characterSetting").replace(/(?:设定|\s*settings?)$/i, "");
    if (library === "scene") return translate("assets.sceneSetting").replace(/(?:设定|\s*settings?)$/i, "");
    return translate("assets.propSetting").replace(/(?:设定|\s*settings?)$/i, "");
}
