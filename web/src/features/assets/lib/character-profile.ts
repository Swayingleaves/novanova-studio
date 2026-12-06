import type { CharacterProfile, CharacterStage, CharacterStageImage, CharacterStageKey } from "../stores/use-asset-store";

const CHARACTER_STAGE_KEYS = ["default", "youth", "middle", "elder"] as const satisfies readonly CharacterStageKey[];
const CHARACTER_AGE_STAGE_KEYS = ["youth", "middle", "elder"] as const satisfies readonly CharacterStageKey[];

const GENDER_SEARCH: Record<string, string> = {
    male: "男 male",
    female: "女 female",
    other: "其他 other",
};

export function characterStageLabelKey(stage: CharacterStageKey): string {
    if (stage === "default") return "assets.characterDefault";
    if (stage === "youth") return "assets.characterYouth";
    if (stage === "middle") return "assets.characterMiddle";
    return "assets.characterElder";
}

/** 没点过「开启年龄」时只有默认形象。旧数据没有这个开关、但已经填了年龄段时仍视为已开启。 */
export function characterAgesEnabled(profile: CharacterProfile | undefined): boolean {
    if (!profile) return false;
    if (profile.ageStagesEnabled === false) return false;
    if (profile.ageStagesEnabled) return true;
    return CHARACTER_AGE_STAGE_KEYS.some((key) => stageHasContent(profile.stages[key]));
}

export function characterGenderLabelKey(gender: string | undefined): string | undefined {
    if (gender === "male") return "assets.characterMale";
    if (gender === "female") return "assets.characterFemale";
    if (gender === "other") return "assets.characterOther";
    return undefined;
}

/** 封面按默认、少年、中年、老年的顺序取第一张人物图片。 */
export function firstCharacterPortrait(profile: CharacterProfile | undefined): CharacterStageImage | undefined {
    if (!profile) return undefined;
    for (const key of CHARACTER_STAGE_KEYS) {
        const portrait = profile.stages[key]?.portrait;
        if (portrait?.dataUrl) return portrait;
    }
    return undefined;
}

export function filledCharacterStages(profile: CharacterProfile | undefined): CharacterStageKey[] {
    if (!profile) return [];
    return CHARACTER_STAGE_KEYS.filter((key) => stageHasContent(profile.stages[key]));
}

/** 拼出各形象里已填写的文字，供文本素材正文和检索使用。 */
export function characterProfileSummary(profile: CharacterProfile | undefined): string {
    if (!profile) return "";
    const parts: string[] = [];
    for (const key of CHARACTER_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        parts.push(...stageText(stage));
    }
    return parts.join("\n");
}

export function characterProfileSearchText(profile: CharacterProfile | undefined): string {
    if (!profile) return "";
    const parts: string[] = [];
    for (const key of CHARACTER_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stage) continue;
        parts.push(...stageText(stage), GENDER_SEARCH[stage.gender || ""] || "", stage.voice?.fileName || "");
    }
    return parts.filter(Boolean).join(" ");
}

/** 去掉完全空白的阶段，避免把空对象写进素材。 */
export function compactCharacterProfile(profile: CharacterProfile | undefined): CharacterProfile | undefined {
    if (!profile) return undefined;
    const stages: CharacterProfile["stages"] = {};
    for (const key of CHARACTER_STAGE_KEYS) {
        const stage = profile.stages[key];
        if (!stageHasContent(stage)) continue;
        stages[key] = trimStage(stage!);
    }
    const hasAgeContent = CHARACTER_AGE_STAGE_KEYS.some((key) => stages[key]);
    const ageStagesEnabled = profile.ageStagesEnabled === true ? true : profile.ageStagesEnabled === false && hasAgeContent ? false : undefined;
    if (!Object.keys(stages).length && ageStagesEnabled !== true) return undefined;
    return ageStagesEnabled === undefined ? { stages } : { stages, ageStagesEnabled };
}

function stageHasContent(stage: CharacterStage | undefined): boolean {
    if (!stage) return false;
    return Boolean(stage.portrait?.dataUrl || stage.fourViewSheet?.dataUrl || stage.voice?.url || stage.gender || stageText(stage).length);
}

function stageText(stage: CharacterStage): string[] {
    return [stage.age, stage.height, stage.weight, stage.personality, stage.note].map((item) => item?.trim() || "").filter(Boolean);
}

function trimStage(stage: CharacterStage): CharacterStage {
    return {
        ...stage,
        age: stage.age?.trim() || undefined,
        height: stage.height?.trim() || undefined,
        weight: stage.weight?.trim() || undefined,
        personality: stage.personality?.trim() || undefined,
        note: stage.note?.trim() || undefined,
        gender: stage.gender || undefined,
    };
}
