"use client";

import { useEffect, useMemo } from "react";
import { Alert, App } from "antd";

import { useCanvasStore } from "@/features/canvas/stores/use-canvas-store";
import { useTranslation } from "@/features/locale/use-translation";
import {
    findAssetCanvasReferences,
    formatAssetCanvasReferenceNames,
    type AssetCanvasReferenceSummary,
} from "../lib/asset-canvas-references";

/** 统计当前资产在全部画布中被引用的情况，未加载文档时按需触发加载。 */
export function useAssetCanvasReferences(assetId: string | undefined, active = true): AssetCanvasReferenceSummary {
    const documents = useCanvasStore((state) => state.documents);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const hydrateDocuments = useCanvasStore((state) => state.hydrateDocuments);

    useEffect(() => {
        if (!active || !assetId || hydrated) return;
        void hydrateDocuments().catch(() => undefined);
    }, [active, assetId, hydrateDocuments, hydrated]);

    return useMemo(() => findAssetCanvasReferences(documents, assetId), [assetId, documents]);
}

/** 展示设定卡已被画布引用的提示横幅，提醒用户修改会同步过去。 */
export function AssetCanvasReferenceAlert({
    summary,
    className,
}: {
    summary: AssetCanvasReferenceSummary;
    className?: string;
}) {
    const translate = useTranslation();
    if (!summary.totalCardCount) return null;

    const canvasNames = formatAssetCanvasReferenceNames(summary);
    return (
        <Alert
            type="warning"
            showIcon
            className={className}
            title={translate("assets.referencedByCanvasesBannerTitle", {
                value0: summary.canvases.length,
                value1: summary.totalCardCount,
            })}
            description={translate("assets.referencedByCanvasesBannerDesc", {
                value0: canvasNames,
            })}
        />
    );
}

/** 若资产正被画布设定卡引用，保存前弹出同步提醒确认框。 */
export function confirmAssetSyncUpdate({
    modal,
    summary,
    translate,
    onConfirm,
}: {
    modal: ReturnType<typeof App.useApp>["modal"];
    summary: AssetCanvasReferenceSummary;
    translate: ReturnType<typeof useTranslation>;
    onConfirm: () => void;
}) {
    if (!summary.totalCardCount) {
        onConfirm();
        return;
    }

    modal.confirm({
        title: translate("assets.confirmSyncCanvasesTitle"),
        content: translate("assets.confirmSyncCanvasesContent", {
            value0: formatAssetCanvasReferenceNames(summary),
            value1: summary.canvases.length,
            value2: summary.totalCardCount,
        }),
        okText: translate("assets.confirmAndSync"),
        cancelText: translate("assets.cancel"),
        centered: true,
        mask: { closable: true },
        onOk: onConfirm,
    });
}
