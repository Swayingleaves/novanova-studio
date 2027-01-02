"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { memo, type ChangeEvent, type RefObject } from "react";
import { Empty, Modal } from "antd";
import { Copy } from "lucide-react";

import { AssetPickerModal, type InsertAssetPayload } from "@/features/assets/components/asset-picker-modal";
import type { AssetLibrary } from "@/features/assets/stores/use-asset-store";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import { isAudioNode, isImageNode, isTextNode, isVideoNode } from "../domain/canvas-node";
import type { CanvasNode, CanvasNodeKind, CanvasPoint, ContextMenuState } from "../types";
import { TextNodeMarkdown } from "../node-types/text-node";
import type { CanvasNavigationStoryboardAsset } from "./canvas-navigation-panel";
import { CanvasNodeContextMenu, type CanvasContextMenuSelectionBatch } from "./canvas-context-menu";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "./canvas-node-crop-dialog";
import { CanvasNodeInfoModal } from "./canvas-node-hover-toolbar";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "./canvas-node-split-dialog";
import { CanvasNodeAudioTrimDialog } from "./canvas-node-audio-trim-dialog";
import { CanvasNodeVideoTrimDialog } from "./canvas-node-video-trim-dialog";
import { CanvasSubtitleModal } from "./canvas-subtitle-modal";
import { useCanvasTheme } from "./canvas-theme-provider";

type CanvasWorkspaceOverlaysProps = {
    contextMenu: ContextMenuState | null;
    selectionBatch?: CanvasContextMenuSelectionBatch;
    imageInputRef: RefObject<HTMLInputElement | null>;
    scriptInputRef?: RefObject<HTMLInputElement | null>;
    infoNode: CanvasNode | null;
    cropNode: CanvasNode | null;
    cropLoading: boolean;
    splitNode: CanvasNode | null;
    splitLoading: boolean;
    audioTrimNode: CanvasNode | null;
    audioTrimLoading: boolean;
    videoTrimNode: CanvasNode | null;
    videoTrimLoading: boolean;
    subtitleNode?: CanvasNode | null;
    onCloseSubtitles?: () => void;
    onExtractSubtitleToTextNode?: (sourceNode: CanvasNode, text: string, label: string) => void;
    previewNode: CanvasNode | null;
    clearConfirmOpen: boolean;
    assetPickerOpen: boolean;
    assetPickerDefaultTab?: string;
    canvasAssetPickerOpen: boolean;
    canvasAssets: CanvasNavigationStoryboardAsset[];
    onCloseContextMenu: () => void;
    onCreateNode: (kind: CanvasNodeKind, position: CanvasPoint) => void;
    onCreateAssetCard: (library: AssetLibrary, position: CanvasPoint) => void;
    onCreateFirstLastFrameVideoTemplate: (position: CanvasPoint) => void;
    onUpscaleVideoNode: (nodeId: string) => void;
    onDuplicateNode: (nodeId: string) => void;
    onAddToBackground: (nodeIds: string[]) => void;
    onDeleteNodes: (nodeIds: Set<string>) => void;
    onDeleteBackgroundOnly: (nodeId: string) => void;
    onAddBackgroundLabel: (nodeId: string, clientX: number, clientY: number) => void;
    onDeleteConnection: (connectionId: string) => void;
    onImageInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
    onScriptInputChange?: (event: ChangeEvent<HTMLInputElement>) => void;
    onUpload: (position: CanvasPoint) => void;
    onUploadScript?: (position: CanvasPoint) => void;
    onArrange: (selectedNodeIds?: string[]) => void;
    onCloseInfo: () => void;
    onCloseCrop: () => void;
    onCrop: (node: CanvasNode, crop: CanvasImageCropRect) => void;
    onCloseSplit: () => void;
    onSplit: (node: CanvasNode, params: CanvasImageSplitParams) => void;
    onCloseAudioTrim: () => void;
    onAudioTrim: (node: CanvasNode, startMs: number, endMs: number) => void;
    onCloseVideoTrim: () => void;
    onVideoTrim: (node: CanvasNode, startMs: number, endMs: number) => void;
    onClosePreview: () => void;
    onCloseClearConfirm: () => void;
    onClearCanvas: () => void;
    onInsertAsset: (payload: InsertAssetPayload) => void;
    onCloseAssetPicker: () => void;
    onSelectCanvasAsset: (asset: CanvasNavigationStoryboardAsset) => void;
    onCloseCanvasAssetPicker: () => void;
};

export const CanvasWorkspaceOverlays = memo(function CanvasWorkspaceOverlays(props: CanvasWorkspaceOverlaysProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const copyText = useCopyText();
    const cropImageNode = props.cropNode && isImageNode(props.cropNode) ? props.cropNode : null;
    const splitImageNode = props.splitNode && isImageNode(props.splitNode) ? props.splitNode : null;
    const previewMediaNode = props.previewNode && (isImageNode(props.previewNode) || isVideoNode(props.previewNode)) ? props.previewNode : null;
    const previewTextNode = props.previewNode && isTextNode(props.previewNode) ? props.previewNode : null;
    const previewIsVideo = Boolean(previewMediaNode && isVideoNode(previewMediaNode));
    const cropMedia = useMediaUrl({
        storageKey: cropImageNode?.content.storageKey,
        url: cropImageNode?.content.source,
        objectStorage: cropImageNode?.content.objectStorage,
        kind: "image",
    });
    const splitMedia = useMediaUrl({
        storageKey: splitImageNode?.content.storageKey,
        url: splitImageNode?.content.source,
        objectStorage: splitImageNode?.content.objectStorage,
        kind: "image",
    });
    const previewMedia = useMediaUrl({
        storageKey: previewMediaNode?.content.storageKey,
        url: previewMediaNode?.content.source,
        objectStorage: previewMediaNode?.content.objectStorage,
        kind: previewIsVideo ? "media" : "image",
    });
    const cropSource = cropMedia.url || cropImageNode?.content.source || "";
    const splitSource = splitMedia.url || splitImageNode?.content.source || "";
    const previewSource = previewMedia.url || previewMediaNode?.content.source || "";
    const audioTrimNode = props.audioTrimNode && isAudioNode(props.audioTrimNode) ? props.audioTrimNode : null;
    const videoTrimNode = props.videoTrimNode && isVideoNode(props.videoTrimNode) ? props.videoTrimNode : null;

    const deleteContextTarget = () => {
        const menu = props.contextMenu;
        if (!menu) return;
        if (menu.type === "node") props.onDeleteNodes(new Set([menu.nodeId]));
        else if (menu.type === "selection") props.onDeleteNodes(new Set(menu.nodeIds));
        else if (menu.type === "connection") props.onDeleteConnection(menu.connectionId);
        props.onCloseContextMenu();
    };

    return (
        <>
            {props.contextMenu ? (
                <CanvasNodeContextMenu
                    menu={props.contextMenu}
                    selectionBatch={
                        props.selectionBatch
                            ? {
                                  ...props.selectionBatch,
                                  onBatchExecute: () => {
                                      props.selectionBatch?.onBatchExecute();
                                      props.onCloseContextMenu();
                                  },
                                  onBatchDownload: () => {
                                      props.selectionBatch?.onBatchDownload();
                                      props.onCloseContextMenu();
                                  },
                              }
                            : undefined
                    }
                    onClose={props.onCloseContextMenu}
                    onCreateNode={(kind) => {
                        if (props.contextMenu?.type === "canvas") props.onCreateNode(kind, props.contextMenu.position);
                        props.onCloseContextMenu();
                    }}
                    onCreateAssetCard={(library) => {
                        if (props.contextMenu?.type === "canvas") props.onCreateAssetCard(library, props.contextMenu.position);
                        props.onCloseContextMenu();
                    }}
                    onCreateFirstLastFrameVideoTemplate={() => {
                        if (props.contextMenu?.type === "canvas") props.onCreateFirstLastFrameVideoTemplate(props.contextMenu.position);
                        props.onCloseContextMenu();
                    }}
                    onUpscaleVideo={() => {
                        if (props.contextMenu?.type === "node") props.onUpscaleVideoNode(props.contextMenu.nodeId);
                        props.onCloseContextMenu();
                    }}
                    onDuplicate={() => {
                        if (props.contextMenu?.type === "node") props.onDuplicateNode(props.contextMenu.nodeId);
                        props.onCloseContextMenu();
                    }}
                    onDelete={deleteContextTarget}
                    onUpload={(position) => {
                        props.onUpload(position);
                        props.onCloseContextMenu();
                    }}
                    onUploadScript={props.onUploadScript ? (position) => {
                        props.onUploadScript?.(position);
                        props.onCloseContextMenu();
                    } : undefined}
                    onArrange={() => {
                        if (props.contextMenu?.type === "selection") props.onArrange(props.contextMenu.nodeIds);
                        else props.onArrange([]);
                        props.onCloseContextMenu();
                    }}
                    onDeleteBackgroundOnly={() => {
                        if (props.contextMenu?.type === "node") props.onDeleteBackgroundOnly(props.contextMenu.nodeId);
                        props.onCloseContextMenu();
                    }}
                    onAddBackgroundLabel={() => {
                        if (props.contextMenu?.type === "node") props.onAddBackgroundLabel(props.contextMenu.nodeId, props.contextMenu.x, props.contextMenu.y);
                        props.onCloseContextMenu();
                    }}
                    onAddToBackground={(nodeIds) => {
                        props.onAddToBackground(nodeIds);
                        props.onCloseContextMenu();
                    }}
                />
            ) : null}

            <input ref={props.imageInputRef} type="file" multiple accept="image/*,video/*,.mp3,.wav,audio/mpeg,audio/wav" hidden onChange={props.onImageInputChange} />
            {props.scriptInputRef && props.onScriptInputChange ? (
                <input ref={props.scriptInputRef} type="file" accept=".doc,.docx,.txt,.md" hidden onChange={props.onScriptInputChange} />
            ) : null}
            <CanvasNodeInfoModal node={props.infoNode} open={Boolean(props.infoNode)} onClose={props.onCloseInfo} />

            {cropSource && props.cropNode ? (
                <CanvasNodeCropDialog dataUrl={cropSource} open loading={props.cropLoading} onClose={props.onCloseCrop} onConfirm={(crop) => props.onCrop(props.cropNode!, crop)} onImageError={cropImageNode?.content.storageKey ? cropMedia.onError : undefined} />
            ) : null}
            {splitSource && props.splitNode ? (
                <CanvasNodeSplitDialog dataUrl={splitSource} open loading={props.splitLoading} onClose={props.onCloseSplit} onConfirm={(params) => props.onSplit(props.splitNode!, params)} onImageError={splitImageNode?.content.storageKey ? splitMedia.onError : undefined} />
            ) : null}
            <CanvasNodeAudioTrimDialog node={audioTrimNode} open={Boolean(audioTrimNode)} loading={props.audioTrimLoading} onClose={props.onCloseAudioTrim} onConfirm={(startMs, endMs) => audioTrimNode && props.onAudioTrim(audioTrimNode, startMs, endMs)} />
            <CanvasNodeVideoTrimDialog node={videoTrimNode} open={Boolean(videoTrimNode)} loading={props.videoTrimLoading} onClose={props.onCloseVideoTrim} onConfirm={(startMs, endMs) => videoTrimNode && props.onVideoTrim(videoTrimNode, startMs, endMs)} />

            <Modal
                title={props.previewNode?.title || (previewIsVideo ? translate("canvas.videoPlayback") : translate("canvas.imageDetails"))}
                open={Boolean(previewSource)}
                centered
                footer={null}
                width={previewIsVideo ? "min(960px, calc(100vw - 32px))" : "auto"}
                destroyOnHidden
                onCancel={props.onClosePreview}
            >
                {previewSource && previewIsVideo ? <video src={previewSource} className="block max-h-[80vh] w-full max-w-full object-contain" autoPlay controls playsInline onError={previewMediaNode?.content.storageKey ? previewMedia.onError : undefined} /> : null}
                {previewSource && !previewIsVideo ? <img src={previewSource} alt={props.previewNode?.title || translate("canvas.image")} className="max-h-[80vh] max-w-full object-contain" onError={previewMediaNode?.content.storageKey ? previewMedia.onError : undefined} /> : null}
            </Modal>

            <Modal
                title={
                    <div className="flex items-center justify-between gap-3 pr-10">
                        <span className="truncate">{previewTextNode?.title || translate("canvas.text_dd8186")}</span>
                        {previewTextNode?.content.text ? (
                            <button
                                type="button"
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs! font-normal transition hover:opacity-80"
                                style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                                onClick={() => copyText(previewTextNode.content.text, translate("canvas.textCopied"))}
                            >
                                <Copy className="size-3.5" />
                                <span>{translate("canvas.copy")}</span>
                            </button>
                        ) : null}
                    </div>
                }
                open={Boolean(previewTextNode)}
                centered
                footer={null}
                width="min(860px, calc(100vw - 32px))"
                destroyOnHidden
                onCancel={props.onClosePreview}
            >
                <div
                    className="thin-scrollbar max-h-[75vh] select-text overflow-y-auto pr-1 text-[15px] leading-[1.7]"
                    style={{ color: theme.node.text }}
                >
                    {previewTextNode?.content.text ? (
                        <TextNodeMarkdown content={previewTextNode.content.text} theme={theme} />
                    ) : (
                        <div className="py-12 text-center text-sm" style={{ color: theme.node.placeholder }}>
                            {translate("canvas.emptyTextContent")}
                        </div>
                    )}
                </div>
            </Modal>

            <Modal
                title={translate("canvas.clearThisCanvas")}
                open={props.clearConfirmOpen}
                centered
                okText={translate("canvas.clear")}
                cancelText={translate("canvas.cancel")}
                okButtonProps={{ danger: true }}
                onOk={props.onClearCanvas}
                onCancel={props.onCloseClearConfirm}
            >
                <p className="text-sm opacity-70">{translate("canvas.allNodesAndConnectionsWillBeRemovedYouCan")}</p>
            </Modal>

            <AssetPickerModal open={props.assetPickerOpen} defaultTab={props.assetPickerDefaultTab} onInsert={props.onInsertAsset} onClose={props.onCloseAssetPicker} />
            <CanvasSubtitleModal
                open={Boolean(props.subtitleNode && (isAudioNode(props.subtitleNode) || isVideoNode(props.subtitleNode)))}
                title={props.subtitleNode?.title || ""}
                subtitles={props.subtitleNode && (isAudioNode(props.subtitleNode) || isVideoNode(props.subtitleNode)) ? props.subtitleNode.content.subtitles : undefined}
                sourceSubtitles={props.subtitleNode && (isAudioNode(props.subtitleNode) || isVideoNode(props.subtitleNode)) ? props.subtitleNode.content.sourceSubtitles : undefined}
                onClose={() => props.onCloseSubtitles?.()}
                onExtractToTextNode={(text, label) => {
                    if (props.subtitleNode) props.onExtractSubtitleToTextNode?.(props.subtitleNode, text, label);
                }}
            />
            <Modal title={translate("canvas.selectCanvasAssetImage")} open={props.canvasAssetPickerOpen} onCancel={props.onCloseCanvasAssetPicker} footer={null} width={760} centered destroyOnHidden>
                {props.canvasAssets.length ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {props.canvasAssets.map((item) => (
                            <button key={item.id} type="button" className="overflow-hidden rounded-xl border text-left transition hover:-translate-y-0.5 hover:border-[var(--studio-primary)]" onClick={() => props.onSelectCanvasAsset(item)}>
                                {item.asset.image?.source ? <img src={item.asset.image.source} alt={item.asset.name || translate("canvas.canvasAsset")} className="aspect-[4/3] w-full object-contain" /> : null}
                                <div className="p-2"><div className="truncate text-sm font-medium">{item.asset.name || translate("canvas.untitledAsset")}</div><div className="mt-1 truncate text-xs opacity-60">{item.storyboardNodeTitle}</div></div>
                            </button>
                        ))}
                    </div>
                ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("canvas.noImageAssetsOnThisCanvas")} className="py-12" />}
            </Modal>
        </>
    );
});
