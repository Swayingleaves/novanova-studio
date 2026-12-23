"use client";

import { createContext, useContext } from "react";
import type { CanvasAssetCardData, CanvasAssetCardNode, CanvasAudioNode, CanvasBackgroundLabel, CanvasBackgroundLabelSelection, CanvasBackgroundNode, CanvasDirectorDeskNode, CanvasNode, CanvasPoint, CanvasScriptContent, CanvasScriptNode, CanvasStoryboardNode, CanvasVideoCompositionNode, CanvasVideoNode } from "../types";

export type BatchImagePreview = {
    id: string;
    source: string;
};

/** 画布节点操作回调集合，由 canvas-client-page 提供 */
export type NodeActions = {
    textEditingNodeId?: string | null;
    textEditRequestVersion?: number;
    onInfo: (node: CanvasNode) => void;
    onTitleChange?: (nodeId: string, title: string) => void;
    onEditText: (node: CanvasNode) => void;
    onContentChange?: (nodeId: string, content: string) => void;
    onDecreaseFont: (node: CanvasNode) => void;
    onIncreaseFont: (node: CanvasNode) => void;
    onGenerateImage: (node: CanvasNode) => void;
    onGenerateAudio?: (node: CanvasAudioNode, prompt: string) => void;
    onAudioMetadata?: (nodeId: string, metadata: { durationMs: number; waveformPeaks?: number[] }) => void;
    onUpload: (node: CanvasNode) => void;
    onUploadObjectStorage: (node: CanvasNode) => void;
    onDownload: (node: CanvasNode) => void;
    onSaveAsset: (node: CanvasNode) => void;
    onCrop: (node: CanvasNode) => void;
    onTrim: (node: CanvasNode) => void;
    onSplit: (node: CanvasNode) => void;
    onViewImage: (node: CanvasNode) => void;
    onViewVideo: (node: CanvasNode) => void;
    onCaptureVideoFrame?: (node: CanvasVideoNode, video: HTMLVideoElement) => Promise<void>;
    onRetry: (node: CanvasNode) => void;
    onResumeFailedTask?: (node: CanvasNode) => void;
    onOpenStoryboard: (node: CanvasStoryboardNode) => void;
    onOpenDirectorDesk?: (node: CanvasDirectorDeskNode) => void;
    onOpenAssetCard?: (node: CanvasAssetCardNode) => void;
    onOpenScriptEditor?: (node: CanvasScriptNode) => void;
    onUpdateScriptNode?: (nodeId: string, patch: Partial<CanvasScriptContent>) => void;
    onPickAssetForCard?: (node: CanvasAssetCardNode) => void;
    onUpdateAssetCard?: (nodeId: string, patch: Partial<CanvasAssetCardData>) => void;
    onStoryboardInstructionChange?: (nodeId: string, instruction: string) => void;
    onStoryboardVisualStyleChange?: (nodeId: string, visualStyle: string) => void;
    onStoryboardModelChange?: (nodeId: string, model: string) => void;
    onGenerateStoryboard?: (node: CanvasStoryboardNode) => void;
    videoNodesById?: Map<string, CanvasVideoNode>;
    onVideoCompositionInputOrderChange?: (nodeId: string, inputVideoNodeIds: string[]) => void;
    onComposeVideo?: (node: CanvasVideoCompositionNode) => void;
    onMissingTextModelConfig?: () => void;
    onToggleBatch?: (nodeId: string) => void;
    batchOpeningRootIds?: Set<string>;
    batchCollapsingRootIds?: Set<string>;
    batchImagePreviewsByRootId?: Map<string, BatchImagePreview[]>;
    batchCardStackTransformsByNodeId?: Map<string, string>;
    onToggleFreeResize: (node: CanvasNode) => void;
    onDelete: (node: CanvasNode) => void;
    onKeepToolbar?: (nodeId: string) => void;
    onHideToolbar?: () => void;
    onMediaDimensions?: (nodeId: string, source: string, width: number, height: number) => void;
    onResize?: (nodeId: string, width: number, height: number, position?: CanvasPoint) => void;
    onBackgroundTitleChange?: (node: CanvasBackgroundNode, title: string) => void;
    onBackgroundColorChange?: (node: CanvasBackgroundNode, color: string) => void;
    selectedBackgroundLabel?: CanvasBackgroundLabelSelection | null;
    onSelectBackgroundLabel?: (selection: CanvasBackgroundLabelSelection | null) => void;
    onBackgroundLabelsChange?: (nodeId: string, labels: CanvasBackgroundLabel[]) => void;
};

const noop = () => {};

const NodeActionContext = createContext<NodeActions>({
    onInfo: noop,
    onTitleChange: noop,
    onEditText: noop,
    onDecreaseFont: noop,
    onIncreaseFont: noop,
    onGenerateImage: noop,
    onUpload: noop,
    onUploadObjectStorage: noop,
    onDownload: noop,
    onSaveAsset: noop,
    onCrop: noop,
    onTrim: noop,
    onSplit: noop,
    onViewImage: noop,
    onViewVideo: noop,
    onRetry: noop,
    onOpenStoryboard: noop,
    onOpenDirectorDesk: noop,
    onToggleFreeResize: noop,
    onDelete: noop,
});

export const NodeActionProvider = NodeActionContext.Provider;

export function useNodeActions(): NodeActions {
    return useContext(NodeActionContext);
}
