import { translateMessage } from "@/features/locale/translate";

import type { ComicDramaAssetType } from "../types";

/** 场景资产图支持的视图生成类型：默认四宫格多视角、单幅空景全景、45° 等轴测剖面图。 */
export type SceneAssetViewMode = "quadView" | "panoramic" | "isometric";

/** 复合选项解析结果：拆分出纯比例 size 与可选的场景视图类型 sceneViewMode。 */
export type ParsedAssetGenSizeOption = {
    size: string;
    sceneViewMode?: SceneAssetViewMode;
};

const VALID_SCENE_VIEW_MODES: ReadonlySet<string> = new Set<SceneAssetViewMode>(["quadView", "panoramic", "isometric"]);

const SCENE_OPTION_VALUES: ReadonlySet<string> = new Set([
    "16:9::quadView",
    "16:9::panoramic",
    "16:9::isometric",
    "3:2::quadView",
    "1:1::isometric",
    "1:1::panoramic",
    "9:16::panoramic",
    "3:4::panoramic",
]);

const LEGACY_SCENE_SIZE_MAP: Record<string, string> = {
    "16:9": "16:9::quadView",
    "3:2": "3:2::quadView",
    "1:1": "1:1::panoramic",
    "9:16": "9:16::panoramic",
    "3:4": "3:4::panoramic",
};

/** 人物与道具输出多视角设定图，需要横构图容纳并排视角。 */
export function isMultiViewAssetType(assetType: ComicDramaAssetType): boolean {
    return assetType === "character" || assetType === "prop";
}

/** 是否非空且全部为场景资产。 */
export function isSceneOnlyAssetTypes(assetTypes?: ComicDramaAssetType[]): boolean {
    return Boolean(assetTypes && assetTypes.length > 0 && assetTypes.every((assetType) => assetType === "scene"));
}

/** 按所选资产类型给出默认画面比例/视图选项：人物/道具用 3:2，场景默认 16:9 四宫格多视角，混合沿用项目画幅。 */
export function defaultAssetGenSize(assetTypes: ComicDramaAssetType[], projectAspectRatio: string): string {
    if (assetTypes.length === 0) return projectAspectRatio || "1:1";
    if (assetTypes.every(isMultiViewAssetType)) return "3:2";
    if (isSceneOnlyAssetTypes(assetTypes)) return "16:9::quadView";
    return projectAspectRatio || "1:1";
}

/** 将历史缓存的纯比例或当前复合选项规整为当前资产类别合法的下拉选项值。 */
export function normalizeAssetGenSizeOption(
    rawValue: string | undefined,
    assetTypes: ComicDramaAssetType[],
    projectAspectRatio: string,
): string {
    const trimmed = rawValue?.trim() || "";
    if (isSceneOnlyAssetTypes(assetTypes)) {
        if (SCENE_OPTION_VALUES.has(trimmed)) return trimmed;
        if (trimmed in LEGACY_SCENE_SIZE_MAP) return LEGACY_SCENE_SIZE_MAP[trimmed];
        return "16:9::quadView";
    }
    if (!trimmed) return defaultAssetGenSize(assetTypes, projectAspectRatio);
    return parseAssetGenSizeOption(trimmed).size || defaultAssetGenSize(assetTypes, projectAspectRatio);
}

/** 拆分复合选项值为纯画面比例 size 与可选的场景视图类型 sceneViewMode。 */
export function parseAssetGenSizeOption(optionValue: string): ParsedAssetGenSizeOption {
    const trimmed = optionValue.trim();
    const sepIndex = trimmed.indexOf("::");
    if (sepIndex < 0) {
        return { size: trimmed };
    }
    const size = trimmed.slice(0, sepIndex).trim();
    const mode = trimmed.slice(sepIndex + 2).trim();
    if (VALID_SCENE_VIEW_MODES.has(mode)) {
        return { size, sceneViewMode: mode as SceneAssetViewMode };
    }
    return { size };
}

/** 资产图画面比例（及场景视图类型）选项；纯场景时提供四宫格、单幅空景与 45° 轴测剖面预设。 */
export const getAssetGenSizeOptions = (translate = translateMessage, assetTypes?: ComicDramaAssetType[]) => {
    if (isSceneOnlyAssetTypes(assetTypes)) {
        return [
            { value: "16:9::quadView", label: translate("comicDrama.sceneOption169QuadView") },
            { value: "16:9::panoramic", label: translate("comicDrama.sceneOption169Panoramic") },
            { value: "16:9::isometric", label: translate("comicDrama.sceneOption169Isometric") },
            { value: "3:2::quadView", label: translate("comicDrama.sceneOption32QuadView") },
            { value: "1:1::isometric", label: translate("comicDrama.sceneOption11Isometric") },
            { value: "1:1::panoramic", label: translate("comicDrama.sceneOption11Panoramic") },
            { value: "9:16::panoramic", label: translate("comicDrama.sceneOption916Panoramic") },
            { value: "3:4::panoramic", label: translate("comicDrama.sceneOption34Panoramic") },
        ];
    }
    return [
        { value: "1:1", label: translate("comicDrama.message11SquareReference") },
        { value: "3:2", label: translate("comicDrama.message32LandscapeMultipleViews") },
        { value: "16:9", label: translate("comicDrama.message169PanoramicScene") },
        { value: "9:16", label: translate("comicDrama.message916FullBodyCharacter") },
        { value: "3:4", label: translate("comicDrama.message34StandardCharacter") },
    ];
};

/** 资产图固定形态说明，仅在整批类型一致时给出。 */
export function assetImageShapeHint(
    assetTypes: ComicDramaAssetType[],
    translate = translateMessage,
    sceneViewMode?: SceneAssetViewMode,
): string {
    const [shared] = assetTypes;
    if (!shared || assetTypes.some((assetType) => assetType !== shared)) return "";
    if (shared === "character") return translate("comicDrama.charactersUseAThreeViewReferenceSheetOnAWhite");
    if (shared === "prop") return translate("comicDrama.propsUseAMultiViewReferenceSheetOnAWhite");
    if (shared === "scene") {
        if (sceneViewMode === "panoramic") return translate("comicDrama.scenesUsePanoramicEmptyReference");
        if (sceneViewMode === "isometric") return translate("comicDrama.scenesUseIsometricCutawayReference");
        return translate("comicDrama.scenesUseQuadViewReferenceSheet");
    }
    return "";
}
