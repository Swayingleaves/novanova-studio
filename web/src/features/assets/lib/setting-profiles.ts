import {
    SCENE_STAGE_KEYS,
    type CharacterStageImage,
    type ItemProfile,
    type SceneProfile,
    type SceneStage,
    type SceneStageKey,
} from "../stores/use-asset-store";

const SCENE_TIME_STAGE_KEYS = ["day", "night"] as const satisfies readonly SceneStageKey[];

export function sceneStageLabelKey(stage: SceneStageKey) {
    if (stage === "day") return "assets.sceneDay" as const;
    if (stage === "night") return "assets.sceneNight" as const;
    return "assets.characterDefault" as const;
}

export function sceneSpaceTypeLabelKey(spaceType: string | undefined) {
    if (spaceType === "indoor") return "assets.sceneIndoor" as const;
    if (spaceType === "outdoor") return "assets.sceneOutdoor" as const;
    if (spaceType === "semiOutdoor") return "assets.sceneSemiOutdoor" as const;
    return undefined;
}

const SPACE_TYPE_SEARCH: Record<string, string> = {
    indoor: "室内 indoor",
    outdoor: "室外 outdoor",
    semiOutdoor: "半室外 semi-outdoor",
};

/** 物品主图优先作为封面，没有主图时回退三视图。 */
export function firstItemCover(profile: ItemProfile | undefined): CharacterStageImage | undefined {
    if (!profile) return undefined;
    if (profile.mainImage?.dataUrl) return profile.mainImage;
    if (profile.threeViewSheet?.dataUrl) return profile.threeViewSheet;
    return undefined;
}

export function hasItemProfileContent(profile: ItemProfile | undefined): boolean {
    if (!profile) return false;
    return Boolean(profile.mainImage?.dataUrl || profile.threeViewSheet?.dataUrl || itemTextParts(profile).length);
}

/** 清理空白物品属性；如果全空则返回 undefined。 */
export function compactItemProfile(profile: ItemProfile | undefined): ItemProfile | undefined {
    if (!profile) return undefined;
    const next: ItemProfile = {
        ...(profile.mainImage?.dataUrl ? { mainImage: profile.mainImage } : {}),
        ...(profile.threeViewSheet?.dataUrl ? { threeViewSheet: profile.threeViewSheet } : {}),
        ...(profile.category?.trim() ? { category: profile.category.trim() } : {}),
        ...(profile.material?.trim() ? { material: profile.material.trim() } : {}),
        ...(profile.dimensions?.trim() ? { dimensions: profile.dimensions.trim() } : {}),
        ...(profile.note?.trim() ? { note: profile.note.trim() } : {}),
    };
    return hasItemProfileContent(next) ? next : undefined;
}

export function itemProfileSummary(profile: ItemProfile | undefined): string {
    return itemTextParts(profile).join(" · ");
}

export function itemProfileSearchText(profile: ItemProfile | undefined): string {
    return itemTextParts(profile).join(" ");
}

function itemTextParts(profile: ItemProfile | undefined): string[] {
    if (!profile) return [];
    return [profile.category, profile.material, profile.dimensions, profile.note]
        .map((item) => item?.trim() || "")
        .filter(Boolean);
}

/** 没开启「昼夜」时只有默认状态；旧数据已填写日景/夜景时仍视为开启。 */
export function sceneTimeStagesEnabled(profile: SceneProfile | undefined): boolean {
    if (!profile) return false;
    if (profile.timeStagesEnabled === false) return false;
    if (profile.timeStagesEnabled) return true;
    return SCENE_TIME_STAGE_KEYS.some((key) => sceneStageHasContent(profile.stages[key]));
}

export function filledSceneStages(profile: SceneProfile | undefined): SceneStageKey[] {
    if (!profile) return [];
    return SCENE_STAGE_KEYS.filter((key) => sceneStageHasContent(profile.stages[key]));
}

/** 场景列表/卡片封面按默认、日景、夜景依次取第一张可用全景图或任意视角图。 */
export function firstSceneCover(profile: SceneProfile | undefined): CharacterStageImage | undefined {
    if (!profile) return undefined;
    for (const key of SCENE_STAGE_KEYS) {
        const stage = profile.stages[key];
        const candidate = stage?.panorama?.dataUrl ? stage.panorama : firstSceneAngleImage(stage);
        if (candidate?.dataUrl) return candidate;
    }
    return undefined;
}

export function firstSceneAngleImage(stage: SceneStage | undefined): CharacterStageImage | undefined {
    if (!stage) return undefined;
    for (const image of [stage.panorama, stage.frontView, stage.sideView, stage.topView]) {
        if (image?.dataUrl) return image;
    }
    return undefined;
}

export function compactSceneProfile(profile: SceneProfile | undefined): SceneProfile | undefined {
    if (!profile) return undefined;
    const stages: SceneProfile["stages"] = {};
    for (const key of SCENE_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!sceneStageHasContent(stage)) continue;
        stages[key] = {
            ...stage,
            spaceType: stage?.spaceType || undefined,
            lighting: stage?.lighting?.trim() || undefined,
            weather: stage?.weather?.trim() || undefined,
            note: stage?.note?.trim() || undefined,
        };
    }
    const hasTimeContent = SCENE_TIME_STAGE_KEYS.some((key) => Boolean(stages[key]));
    const timeStagesEnabled = profile.timeStagesEnabled === true ? true : profile.timeStagesEnabled === false && hasTimeContent ? false : undefined;
    if (!Object.keys(stages).length && timeStagesEnabled !== true) return undefined;
    return timeStagesEnabled === undefined ? { stages } : { stages, timeStagesEnabled };
}

export function sceneProfileSummary(profile: SceneProfile | undefined): string {
    if (!profile) return "";
    const parts: string[] = [];
    for (const key of SCENE_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        parts.push(...sceneStageText(stage));
    }
    return parts.join(" · ");
}

export function sceneProfileSearchText(profile: SceneProfile | undefined): string {
    if (!profile) return "";
    const parts: string[] = [];
    for (const key of SCENE_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        parts.push(...sceneStageText(stage), SPACE_TYPE_SEARCH[stage.spaceType || ""] || "");
    }
    return parts.filter(Boolean).join(" ");
}

export function sceneStageHasContent(stage: SceneStage | undefined): boolean {
    if (!stage) return false;
    return Boolean(
        stage.panorama?.dataUrl ||
            stage.frontView?.dataUrl ||
            stage.sideView?.dataUrl ||
            stage.topView?.dataUrl ||
            stage.spaceType ||
            sceneStageText(stage).length,
    );
}

function sceneStageText(stage: SceneStage): string[] {
    return [stage.lighting, stage.weather, stage.note]
        .map((item) => item?.trim() || "")
        .filter(Boolean);
}
