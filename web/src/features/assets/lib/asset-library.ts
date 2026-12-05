import type { AssetLibrary } from "../stores/use-asset-store";

export type AssetLibraryMeta = {
    type: AssetLibrary;
    labelKey: string;
    descriptionKey: string;
};

/** 我的资产下的人物库、物品库、场景库。 */
export const ASSET_LIBRARIES: readonly AssetLibraryMeta[] = [
    { type: "character", labelKey: "assets.characterLibrary", descriptionKey: "assets.characterLibraryManageDesc" },
    { type: "item", labelKey: "assets.propLibrary", descriptionKey: "assets.itemLibraryManageDesc" },
    { type: "scene", labelKey: "assets.sceneLibrary", descriptionKey: "assets.sceneLibraryManageDesc" },
];

export function findAssetLibrary(rawType: string | undefined): AssetLibraryMeta | undefined {
    if (!rawType) return undefined;
    return ASSET_LIBRARIES.find((item) => item.type === rawType);
}
