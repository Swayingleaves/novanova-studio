import type { AssetLibrary } from "../stores/use-asset-store";

/** 我的资产下的人物设定、物品设定、场景设定。 */
export const ASSET_LIBRARIES = [
    {
        type: "character",
        labelKey: "assets.characterSetting",
        cardLabelKey: "assets.characterSettingCard",
        descriptionKey: "assets.characterLibraryManageDesc",
    },
    {
        type: "item",
        labelKey: "assets.propSetting",
        cardLabelKey: "assets.propSettingCard",
        descriptionKey: "assets.itemLibraryManageDesc",
    },
    {
        type: "scene",
        labelKey: "assets.sceneSetting",
        cardLabelKey: "assets.sceneSettingCard",
        descriptionKey: "assets.sceneLibraryManageDesc",
    },
] as const;

export type AssetLibraryMeta = (typeof ASSET_LIBRARIES)[number];

export function findAssetLibrary(rawType: string | undefined): AssetLibraryMeta | undefined {
    if (!rawType) return undefined;
    return ASSET_LIBRARIES.find((item) => item.type === rawType);
}

/** 读取我的资产设定分组在列表/选择器中的显示键名。 */
export function assetLibraryLabelKey(library: AssetLibrary): AssetLibraryMeta["labelKey"] | "assets.myAssets" {
    return findAssetLibrary(library)?.labelKey || "assets.myAssets";
}

/** 读取资产在画布中对应设定卡的显示键名。 */
export function canvasAssetCardLabelKey(library: AssetLibrary): AssetLibraryMeta["cardLabelKey"] | "canvas.assetCard" {
    return findAssetLibrary(library)?.cardLabelKey || "canvas.assetCard";
}
