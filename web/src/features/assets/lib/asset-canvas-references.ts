import type { CanvasDocument } from "@/features/canvas/types";
import { translateMessage as translate } from "@/features/locale/translate";

export type CanvasAssetReferenceItem = {
    /** 画布文档 ID。 */
    id: string;
    /** 画布文档标题（空标题已回退）。 */
    title: string;
    /** 该画布内引用当前资产的设定卡节点数量。 */
    cardCount: number;
};

export type AssetCanvasReferenceSummary = {
    /** 引用了当前资产的画布列表，按文档顺序排列。 */
    canvases: CanvasAssetReferenceItem[];
    /** 所有画布中引用的设定卡节点总数。 */
    totalCardCount: number;
};

/** 统计全部画布文档中通过 assetId 引用指定资产的设定卡位置。 */
export function findAssetCanvasReferences(
    documents: readonly CanvasDocument[],
    assetId: string | undefined,
): AssetCanvasReferenceSummary {
    if (!assetId) return { canvases: [], totalCardCount: 0 };

    const canvases: CanvasAssetReferenceItem[] = [];
    let totalCardCount = 0;

    for (const document of documents) {
        let cardCount = 0;
        for (const node of document.scene.nodes) {
            if (node.kind === "assetCard" && node.assetCard.assetId === assetId) {
                cardCount += 1;
            }
        }
        if (!cardCount) continue;
        totalCardCount += cardCount;
        canvases.push({
            id: document.identity.id,
            title: document.identity.title?.trim() || translate("assets.untitledCanvas"),
            cardCount,
        });
    }

    return { canvases, totalCardCount };
}

/** 格式化引用画布名称摘要，超过上限时追加数量后缀。 */
export function formatAssetCanvasReferenceNames(summary: AssetCanvasReferenceSummary, maxNames = 3): string {
    if (!summary.canvases.length) return "";
    const names = summary.canvases.slice(0, maxNames).map((item) => `「${item.title}」`);
    const joined = names.join("、");
    if (summary.canvases.length <= maxNames) return joined;
    return `${joined}${translate("assets.referencedCanvasesMoreSuffix", { value0: summary.canvases.length })}`;
}
