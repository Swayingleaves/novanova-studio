"use client";

import { memo, useMemo } from "react";
import { Button, Tag } from "antd";
import { Box, Check, Eye, Mountain, Users } from "lucide-react";
import { NodeResizer, type NodeProps } from "@xyflow/react";

import { characterGenderLabelKey, characterStageLabelKey } from "@/features/assets/lib/character-profile";
import { sceneSpaceTypeLabelKey, sceneStageLabelKey } from "@/features/assets/lib/setting-profiles";
import { useAssetStore, type AssetLibrary, type CharacterStageKey, type SceneStageKey } from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import type { CanvasAssetCardNode } from "../types";
import { resolveAssetCardSnapshot, type AssetCardReferenceSlot } from "../utils/asset-card-references";
import { useNodeActions } from "./node-action-context";
import { CanvasConnectionHandles, CanvasNodeTitle, NodeHoverSurface } from "./shared";

const CARD_ICONS = {
    character: Users,
    item: Box,
    scene: Mountain,
} as const satisfies Record<AssetLibrary, typeof Users>;

/** 画布中的人物/物品/场景设定卡节点，自动关联我的资产设定并支持切换阶段/时段、选择输出参考和查看完整档案。 */
export const AssetCardNode = memo(function AssetCardNode({ data: rawData, selected }: NodeProps) {
    const translate = useTranslation();
    const data = rawData as unknown as CanvasAssetCardNode;
    const theme = useCanvasTheme();
    const actions = useNodeActions();
    const liveAsset = useAssetStore((state) =>
        data.assetCard.assetId ? state.assets.find((item) => item.id === data.assetCard.assetId) : undefined,
    );

    const snapshot = useMemo(
        () => resolveAssetCardSnapshot(data, liveAsset ? [liveAsset] : undefined),
        [data, liveAsset, translate],
    );
    const {
        library,
        cardLabel,
        title: displayTitle,
        portraitCover,
        stage,
        agesEnabled,
        availableStages,
        stageKey,
        itemProfile,
        timeStagesEnabled,
        availableSceneStages,
        sceneStageKey,
        sceneStage,
        fourViewSheet,
        threeViewSheet,
        sceneViews,
        voice,
        structuredText,
        plainText,
        tags,
        selection,
    } = snapshot;

    const media = useMediaUrl({
        storageKey: portraitCover?.storageKey,
        url: portraitCover?.source,
        objectStorage: portraitCover?.objectStorage,
        kind: "image",
    });
    const imageUrl = media.url || portraitCover?.source || "";

    const cardMeta = useMemo(() => {
        if (library === "character") {
            const genderKey = stage ? characterGenderLabelKey(stage.gender) : undefined;
            const facts = stage
                ? [genderKey ? translate(genderKey) : "", stage.age?.trim() || "", stage.height?.trim() || "", stage.weight?.trim() || ""].filter(Boolean)
                : [];
            return {
                facts,
                badge: fourViewSheet?.source ? translate("canvas.hasFourViewSheet") : "",
            };
        }
        if (library === "item") {
            const facts = itemProfile
                ? [itemProfile.category?.trim() || "", itemProfile.material?.trim() || "", itemProfile.dimensions?.trim() || ""].filter(Boolean)
                : [];
            return {
                facts,
                badge: threeViewSheet?.source ? translate("canvas.hasThreeViewSheet") : "",
            };
        }
        const spaceKey = sceneStage ? sceneSpaceTypeLabelKey(sceneStage.spaceType) : undefined;
        const facts = sceneStage
            ? [spaceKey ? translate(spaceKey) : "", sceneStage.weather?.trim() || "", sceneStage.lighting?.trim() || ""].filter(Boolean)
            : [];
        const viewCount = [sceneViews.panorama, sceneViews.frontView, sceneViews.sideView, sceneViews.topView].filter((v) => Boolean(v?.source)).length;
        return {
            facts,
            badge: viewCount > 1 ? translate("canvas.hasMultiView") : "",
        };
    }, [fourViewSheet?.source, itemProfile, library, sceneStage, sceneViews, stage, threeViewSheet?.source, translate]);

    const referenceToggles = useMemo<Array<{ slot: AssetCardReferenceSlot; label: string; enabled: boolean }>>(() => {
        const items: Array<{ slot: AssetCardReferenceSlot; label: string; enabled: boolean }> = [];
        if (library === "character") {
            if (portraitCover?.source) items.push({ slot: "portrait", label: translate("canvas.assetCardPortrait"), enabled: selection.portrait });
            if (fourViewSheet?.source) items.push({ slot: "fourViewSheet", label: translate("assets.characterFourView"), enabled: selection.fourViewSheet });
        } else if (library === "item") {
            if (portraitCover?.source) {
                items.push({ slot: "portrait", label: translate(itemProfile ? "canvas.assetCardMainImage" : "canvas.assetCardReferenceImage"), enabled: selection.portrait });
            }
            if (threeViewSheet?.source) items.push({ slot: "threeViewSheet", label: translate("assets.itemThreeView"), enabled: selection.threeViewSheet });
        } else {
            if (sceneViews.panorama?.source) items.push({ slot: "panorama", label: translate("canvas.assetCardPanorama"), enabled: selection.panorama });
            if (sceneViews.frontView?.source) items.push({ slot: "frontView", label: translate("assets.sceneFrontView"), enabled: selection.frontView });
            if (sceneViews.sideView?.source) items.push({ slot: "sideView", label: translate("assets.sceneSideView"), enabled: selection.sideView });
            if (sceneViews.topView?.source) items.push({ slot: "topView", label: translate("assets.sceneTopView"), enabled: selection.topView });
        }
        if (structuredText) items.push({ slot: "text", label: translate("canvas.assetCardTextSetting"), enabled: selection.text });
        if (library === "character" && voice?.url) items.push({ slot: "voice", label: translate("canvas.assetCardVoice"), enabled: selection.voice });
        return items;
    }, [fourViewSheet?.source, itemProfile, library, portraitCover?.source, sceneViews, selection, structuredText, threeViewSheet?.source, translate, voice?.url]);

    const toggleReferenceSlot = (slot: AssetCardReferenceSlot) => {
        actions.onUpdateAssetCard?.(data.id, {
            referenceSelection: {
                ...data.assetCard.referenceSelection,
                [slot]: !selection[slot],
            },
        });
    };

    const selectCharacterStage = (nextStage: CharacterStageKey) => {
        actions.onUpdateAssetCard?.(data.id, { selectedStage: nextStage });
    };

    const selectSceneStage = (nextStage: SceneStageKey) => {
        actions.onUpdateAssetCard?.(data.id, { selectedSceneStage: nextStage });
    };

    const summaryText = plainText;
    const Icon = CARD_ICONS[library];
    const isUnbound = !data.assetCard.assetId && !imageUrl && !summaryText && !structuredText && !tags.length;

    const stageSwitcher =
        library === "character" && agesEnabled && availableStages.length > 1
            ? {
                  label: translate("canvas.assetCardAgeStage"),
                  items: availableStages.map((key) => ({ key, label: translate(characterStageLabelKey(key)), active: key === stageKey, onSelect: () => selectCharacterStage(key) })),
              }
            : library === "scene" && timeStagesEnabled && availableSceneStages.length > 1
              ? {
                    label: translate("canvas.assetCardTimeStage"),
                    items: availableSceneStages.map((key) => ({ key, label: translate(sceneStageLabelKey(key)), active: key === sceneStageKey, onSelect: () => selectSceneStage(key) })),
                }
              : null;

    return (
        <>
            <NodeResizer
                minWidth={280}
                minHeight={260}
                isVisible={selected}
                lineStyle={{ borderColor: theme.node.activeStroke }}
                handleStyle={{ borderColor: theme.node.activeStroke, backgroundColor: theme.node.panel }}
                onResizeEnd={(_, params) => actions.onResize?.(data.id, params.width, params.height, { x: params.x, y: params.y })}
            />
            <NodeHoverSurface
                nodeId={data.id}
                className="relative flex select-none flex-col overflow-visible rounded-lg border"
                style={{
                    width: "100%",
                    height: "100%",
                    background: theme.node.panel,
                    color: theme.node.text,
                    borderColor: selected ? theme.node.activeStroke : theme.node.stroke,
                }}
            >
                <CanvasNodeTitle
                    nodeId={data.id}
                    title={displayTitle}
                    defaultTitle={cardLabel}
                    onTitleChange={actions.onTitleChange}
                />
                <div className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: theme.node.stroke }}>
                    <Icon className="size-4 shrink-0" style={{ color: theme.node.activeStroke }} aria-hidden="true" />
                    <span className="truncate text-sm font-medium">{cardLabel}</span>
                    {cardMeta.badge ? <Tag className="ml-auto mr-0! shrink-0 text-[11px]">{cardMeta.badge}</Tag> : null}
                </div>

                {stageSwitcher ? (
                    <div
                        className="nodrag nowheel flex items-center gap-1.5 overflow-x-auto border-b px-3 py-1.5"
                        style={{ borderColor: theme.node.stroke }}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <span className="shrink-0 text-[11px]" style={{ color: theme.node.muted }}>
                            {stageSwitcher.label}
                        </span>
                        {stageSwitcher.items.map((item) => (
                            <button
                                key={item.key}
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    item.onSelect();
                                }}
                                className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] leading-4 transition-colors"
                                style={{
                                    borderColor: item.active ? theme.node.activeStroke : theme.node.stroke,
                                    background: item.active ? theme.node.fill : "transparent",
                                    color: item.active ? theme.node.text : theme.node.muted,
                                }}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>
                ) : null}

                <div
                    className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-3"
                    onDoubleClick={(event) => {
                        event.stopPropagation();
                        if (isUnbound && actions.onPickAssetForCard) actions.onPickAssetForCard(data);
                        else actions.onOpenAssetCard?.(data);
                    }}
                >
                    <div
                        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border"
                        style={{ borderColor: theme.node.stroke, background: theme.node.fill }}
                    >
                        {imageUrl ? (
                            <img
                                src={imageUrl}
                                alt={displayTitle}
                                draggable={false}
                                onError={portraitCover?.storageKey ? media.onError : undefined}
                                className={library === "scene" ? "size-full object-cover" : "size-full object-contain"}
                            />
                        ) : (
                            <div className="flex flex-col items-center gap-1.5 px-3 text-center text-xs" style={{ color: theme.node.muted }}>
                                <Icon className="size-6 opacity-70" aria-hidden="true" />
                                <span className="line-clamp-2">{displayTitle}</span>
                            </div>
                        )}
                    </div>

                    {cardMeta.facts.length || summaryText || tags.length ? (
                        <div className="shrink-0 space-y-1">
                            {cardMeta.facts.length ? (
                                <div className="truncate text-xs font-medium" style={{ color: theme.node.text }}>
                                    {cardMeta.facts.join(" · ")}
                                </div>
                            ) : null}
                            {summaryText ? (
                                <div className="line-clamp-2 text-xs leading-4" style={{ color: theme.node.muted }}>
                                    {summaryText}
                                </div>
                            ) : null}
                            {tags.length ? (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                    {tags.slice(0, 3).map((tag) => (
                                        <Tag key={tag} className="mr-0! text-[11px]">
                                            {tag}
                                        </Tag>
                                    ))}
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </div>

                {referenceToggles.length ? (
                    <div
                        className="nodrag nowheel flex flex-wrap items-center gap-1 border-t px-3 py-1.5"
                        style={{ borderColor: theme.node.stroke }}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <span className="mr-0.5 text-[11px]" style={{ color: theme.node.muted }}>
                            {translate("canvas.assetCardOutputReferences")}
                        </span>
                        {referenceToggles.map((item) => (
                            <button
                                key={item.slot}
                                type="button"
                                aria-pressed={item.enabled}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    toggleReferenceSlot(item.slot);
                                }}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] leading-4 transition-opacity"
                                style={{
                                    borderColor: item.enabled ? theme.node.activeStroke : theme.node.stroke,
                                    background: item.enabled ? theme.node.fill : "transparent",
                                    color: item.enabled ? theme.node.text : theme.node.muted,
                                    opacity: item.enabled ? 1 : 0.6,
                                }}
                            >
                                {item.enabled ? <Check className="size-2.5 shrink-0" style={{ color: theme.node.activeStroke }} /> : null}
                                <span>{item.label}</span>
                            </button>
                        ))}
                    </div>
                ) : null}

                <div className="border-t px-3 py-2" style={{ borderColor: theme.node.stroke }}>
                    {isUnbound && actions.onPickAssetForCard ? (
                        <Button
                            type="default"
                            block
                            size="middle"
                            icon={<Icon className="size-3.5" />}
                            onClick={(event) => {
                                event.stopPropagation();
                                actions.onPickAssetForCard?.(data);
                            }}
                        >
                            {translate("canvas.selectAssetForCard")}
                        </Button>
                    ) : (
                        <Button
                            type="default"
                            block
                            size="middle"
                            icon={<Eye className="size-3.5" />}
                            onClick={(event) => {
                                event.stopPropagation();
                                actions.onOpenAssetCard?.(data);
                            }}
                        >
                            {translate("canvas.viewAssetCardDetails")}
                        </Button>
                    )}
                </div>

                <CanvasConnectionHandles />
            </NodeHoverSurface>
        </>
    );
});
