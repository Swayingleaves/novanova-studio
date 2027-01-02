"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { App, Dropdown, Modal, Segmented } from "antd";
import { Captions, ChevronDown, ChevronRight, Ellipsis, Eye, Maximize2, SkipBack, SkipForward, Box, Clapperboard, CloudUpload, Copy, Download, FolderPlus, Info, LoaderCircle, Minus, Mountain, Orbit, ScanLine, Paintbrush, Plus, RefreshCw, Scissors, Smile, Sparkles, Trash2, Upload, Video } from "lucide-react";

import { canvasAssetCardLabelKey } from "@/features/assets/lib/asset-library";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import { formatBytes, getDataUrlByteSize } from "@/features/generation/lib/image-utils";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import type { CanvasAssetCardNode, CanvasNode, CanvasScriptNode, CanvasVideoNode, CanvasViewTransform } from "../types";
import { isAssetCardNode, isAudioNode, isDirectorDeskNode, isImageNode, isScriptNode, isStoryboardNode, isTextNode, isVideoCompositionNode, isVideoNode } from "../domain/canvas-node";

export type CanvasScriptQuickAction = "omnipotent" | "character" | "scene" | "prop";
import { buildImageToolbarTools } from "./canvas-image-toolbar-tools";
import { useCanvasTheme } from "./canvas-theme-provider";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { formatGenerationStyleMessage } from "@/features/generation/lib/style-command";
import { audioNodeTrimRange } from "../utils/audio-trim";

type ToolbarAction = {
    id: string;
    title: string;
    label: string;
    icon: ReactNode;
    onClick: () => void;
    active?: boolean;
    danger?: boolean;
    disabled?: boolean;
    loadingLabel?: string;
};

type ToolbarActionFactoryContext = {
    node: CanvasNode;
    hasImage: boolean;
    hasVideo: boolean;
    hasAudio: boolean;
    isText: boolean;
    canRetry: boolean;
    onInfo: (node: CanvasNode) => void;
    onDelete: (node: CanvasNode) => void;
    onRetry: (node: CanvasNode) => void;
    onSaveAsset: (node: CanvasNode) => void;
    onUploadObjectStorage: (node: CanvasNode) => void;
    onDownload: (node: CanvasNode) => void;
    onDecreaseFont: (node: CanvasNode) => void;
    onIncreaseFont: (node: CanvasNode) => void;
    onViewText: (node: CanvasNode) => void;
    onUpload: (node: CanvasNode) => void;
    onGenerateStoryboardVideos: (node: CanvasNode) => void;
    onTrim: (node: CanvasNode) => void;
    onOpenSubtitles?: (node: CanvasNode) => void;
    onOpenAssetCard?: (node: CanvasAssetCardNode) => void;
};

type CanvasNodeHoverToolbarProps = {
    onCaptureFrame: (node: CanvasVideoNode, frame: "first" | "last") => Promise<void>;
    node: CanvasNode | null;
    viewport?: CanvasViewTransform;
    onKeep: (nodeId: string) => void;
    onLeave: () => void;
    onInfo: (node: CanvasNode) => void;
    onDecreaseFont: (node: CanvasNode) => void;
    onIncreaseFont: (node: CanvasNode) => void;
    onViewText?: (node: CanvasNode) => void;
    onUpload: (node: CanvasNode) => void;
    onUploadObjectStorage: (node: CanvasNode) => void;
    onDownload: (node: CanvasNode) => void;
    onSaveAsset: (node: CanvasNode) => void;
    onCrop: (node: CanvasNode) => void;
    onSplit: (node: CanvasNode) => void;
    onSplitPreset: (node: CanvasNode, rows: number, columns: number) => void;
    onViewImage: (node: CanvasNode) => void;
    onReversePrompt: (node: CanvasNode) => void;
    onRetry: (node: CanvasNode) => void;
    onToggleFreeResize: (node: CanvasNode) => void;
    onDelete: (node: CanvasNode) => void;
    onGenerateStoryboardVideos: (node: CanvasNode) => void;
    onTrim: (node: CanvasNode) => void;
    onOpenSubtitles?: (node: CanvasNode) => void;
    onOpenAngle: (node: CanvasNode) => void;
    onOpenRepaint: (node: CanvasNode) => void;
    onOpenAssetCard?: (node: CanvasAssetCardNode) => void;
    onScriptQuickAction?: (node: CanvasNode, action: CanvasScriptQuickAction) => void;
    onOpenScriptEditor?: (node: CanvasScriptNode) => void;
    onDownloadScript?: (node: CanvasScriptNode) => void;
    motionCapture?: { title: string; disabled: boolean; run: (node: CanvasVideoNode) => void };
    onUpscaleVideo?: (node: CanvasVideoNode) => void;
};

export const CanvasNodeHoverToolbar = memo(function CanvasNodeHoverToolbar(props: CanvasNodeHoverToolbarProps) {
    const [pendingCaptures, setPendingCaptures] = useState<ReadonlySet<string>>(() => new Set());

    const captureFrame = async (node: CanvasVideoNode, frame: "first" | "last", captureKey: string) => {
        setPendingCaptures((current) => new Set(current).add(captureKey));
        try {
            await props.onCaptureFrame(node, frame);
        } finally {
            setPendingCaptures((current) => {
                const remaining = new Set(current);
                remaining.delete(captureKey);
                return remaining;
            });
        }
    };

    if (!props.node) return null;
    return (
        <CanvasNodeHoverToolbarContent
            {...props}
            node={props.node}
            pendingCaptures={pendingCaptures}
            onCaptureFrameKey={captureFrame}
        />
    );
});

function CanvasNodeHoverToolbarContent(
    props: Omit<CanvasNodeHoverToolbarProps, "node"> & {
        node: CanvasNode;
        pendingCaptures: ReadonlySet<string>;
        onCaptureFrameKey: (node: CanvasVideoNode, frame: "first" | "last", captureKey: string) => Promise<void>;
    },
) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const copyText = useCopyText();
    const theme = useCanvasTheme();
    const uploading = useCanvasUiStore((state) => state.uploadingNodeIds.has(props.node.id));
    const storeViewport = useCanvasUiStore((state) => state.viewport);
    const viewport = props.viewport ?? storeViewport;

    const toolbarRef = useRef<HTMLDivElement>(null);
    const [splitMenuOpen, setSplitMenuOpen] = useState(false);
    const [moreMenuOpen, setMoreMenuOpen] = useState(false);
    const [scriptActionOpen, setScriptActionOpen] = useState(false);

    const { pendingCaptures, onCaptureFrameKey: captureFrame } = props;
    const node = props.node;
    const hasImage = isImageNode(node) && Boolean(node.content.source);
    const hasVideo = isVideoNode(node) && Boolean(node.content.source);
    const hasAudio = isAudioNode(node) && Boolean(node.content.source);
    const isText = isTextNode(node);
    const isScript = isScriptNode(node);
    const canRetryAudio =
        isAudioNode(node)
        && Boolean(
            node.content.model
            || node.content.prompt?.trim()
            || node.content.seedAudio
            || (node.content.videoReferences?.length ?? 0) > 0
            || (node.content.audioReferences?.length ?? 0) > 0,
        );
    const canRetry =
        node.execution.phase === "failed"
        && (!isAudioNode(node) || canRetryAudio)
        && !isVideoCompositionNode(node)
        && !isDirectorDeskNode(node)
        && !isAssetCardNode(node)
        && !isScript;

    const copyImagePrompt = (targetNode: CanvasNode) => {
        const prompt = isImageNode(targetNode) || isVideoNode(targetNode) ? targetNode.generation.prompt.trim() : "";
        if (!prompt) {
            message.warning(translate("canvas.noPromptToCopy"));
            return;
        }
        const styles = isImageNode(targetNode) || isVideoNode(targetNode) ? targetNode.generation.generationStyleSnapshots : [];
        copyText(formatGenerationStyleMessage(prompt, styles), translate("canvas.promptCopied"));
    };

    const imageToolbarTools = buildImageToolbarTools(node, {
        onUpload: props.onUpload,
        onUploadObjectStorage: props.onUploadObjectStorage,
        onToggleFreeResize: props.onToggleFreeResize,
        onCrop: props.onCrop,
        onSplit: props.onSplit,
        onViewImage: props.onViewImage,
        onCopyPrompt: copyImagePrompt,
        onReversePrompt: props.onReversePrompt,
    });
    const baseActions = buildBaseToolbarActions({
        node,
        hasImage,
        hasVideo,
        hasAudio,
        isText,
        canRetry,
        onInfo: props.onInfo,
        onDelete: props.onDelete,
        onRetry: props.onRetry,
        onSaveAsset: props.onSaveAsset,
        onUploadObjectStorage: props.onUploadObjectStorage,
        onDownload: props.onDownload,
        onDecreaseFont: props.onDecreaseFont,
        onIncreaseFont: props.onIncreaseFont,
        onViewText: props.onViewText ?? props.onViewImage,
        onUpload: props.onUpload,
        onGenerateStoryboardVideos: props.onGenerateStoryboardVideos,
        onTrim: props.onTrim,
        onOpenSubtitles: props.onOpenSubtitles,
        onOpenAssetCard: props.onOpenAssetCard,
    });
    const imageActions = imageToolbarTools.map((tool) => ({
        id: tool.id,
        title: tool.title,
        label: tool.label,
        icon: tool.icon,
        active: tool.active,
        onClick: tool.onClick,
    }));
    const moreActions: ToolbarAction[] = hasImage ? imageActions.filter((action) => action.id === "resize" || action.id === "crop") : [];
    if (hasImage) {
        moreActions.push({
            id: "repaint",
            title: translate("canvas.repaintImage"),
            label: translate("canvas.repaint"),
            icon: <Paintbrush className="size-4" />,
            onClick: () => props.onOpenRepaint(node),
        });
    }
    const allActions: ToolbarAction[] = hasImage ? [...baseActions, ...imageActions.filter((action) => action.id !== "resize" && action.id !== "crop")] : baseActions;
    if (isScript && props.onOpenScriptEditor) {
        allActions.unshift({
            id: "editScript",
            title: translate("canvas.editScript"),
            label: translate("canvas.editScript"),
            icon: <Maximize2 className="size-4" />,
            onClick: () => props.onOpenScriptEditor?.(node),
        });
    }
    if (isScript && props.onDownloadScript) {
        allActions.push({
            id: "downloadScript",
            title: translate("canvas.downloadScript"),
            label: translate("canvas.downloadScript"),
            icon: <Download className="size-4" />,
            onClick: () => props.onDownloadScript?.(node),
        });
    }
    if (hasImage) {
        allActions.push({
            id: "angle",
            title: translate("canvas.multiAngleTitle"),
            label: translate("canvas.multiAngle"),
            icon: <Orbit className="size-4" />,
            onClick: () => props.onOpenAngle(node),
        });
    }
    if (isVideoNode(node) && hasVideo) {
        if (props.onUpscaleVideo) {
            const label = translate("canvas.oneClickUpscale");
            allActions.push({
                id: "upscale",
                title: label,
                label,
                icon: <Sparkles className="size-4" />,
                onClick: () => props.onUpscaleVideo?.(node),
            });
        }
        if (props.motionCapture) {
            allActions.push({
                id: "deep-motion-capture",
                title: props.motionCapture.title,
                label: translate("generation.deepMotionCapture"),
                icon: <ScanLine className="size-4" />,
                disabled: props.motionCapture.disabled,
                onClick: () => props.motionCapture?.run(node),
            });
        }
        allActions.push({
            id: "trimVideo",
            title: translate("canvas.trimIntoNewVideoNode"),
            label: translate("canvas.crop"),
            icon: <Scissors className="size-4" />,
            onClick: () => props.onTrim(node),
        });
        for (const frame of ["first", "last"] as const) {
            const label = translate(frame === "first" ? "canvas.captureFirstFrame" : "canvas.captureLastFrame");
            const captureKey = `${node.id}:${frame}`;
            allActions.push({
                id: frame, title: label, label,
                icon: frame === "first" ? <SkipBack className="size-4" /> : <SkipForward className="size-4" />,
                loadingLabel: pendingCaptures.has(captureKey) ? translate("canvas.capturingVideoFrame") : undefined,
                onClick: () => void captureFrame(node, frame, captureKey),
            });
        }
    }

    const left = viewport.x + (node.frame.position.x + node.frame.width / 2) * viewport.k;
    // 工具栏上移，为节点外侧左上角的浮动名称预留独立间距，避免两者重叠。
    const top = viewport.y + node.frame.position.y * viewport.k - 42;

    return (
        <div
            ref={toolbarRef}
            className="absolute z-[70] flex w-max flex-wrap items-center gap-0.5 overflow-hidden rounded-[18px] border p-1 text-[15px] shadow-[0_8px_28px_rgba(15,23,42,.18)]"
            data-canvas-no-zoom
            style={{ left, top, maxWidth: "min(540px, calc(100vw - 32px))", transform: "translate(-50%, -100%)", background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseEnter={() => props.onKeep(node.id)}
            onMouseLeave={() => { if (!splitMenuOpen && !moreMenuOpen && !scriptActionOpen) props.onLeave(); }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {(isText || isScript) && props.onScriptQuickAction ? (
                <ScriptQuickActionMenu
                    disabled={uploading}
                    open={scriptActionOpen}
                    onOpenChange={(next) => {
                        setScriptActionOpen(next);
                        if (next) props.onKeep(node.id);
                        else if (!toolbarRef.current?.matches(":hover")) props.onLeave();
                    }}
                    onSelect={(action) => props.onScriptQuickAction?.(node, action)}
                />
            ) : null}
            {allActions.map((action) => action.id === "split" ? (
                <SplitGridMenu
                    key={action.id}
                    label={action.label}
                    title={action.title}
                    icon={action.icon}
                    disabled={uploading}
                    open={splitMenuOpen}
                    onOpenChange={(next) => {
                        setSplitMenuOpen(next);
                        if (next) props.onKeep(node.id);
                        else if (!toolbarRef.current?.matches(":hover")) props.onLeave();
                    }}
                    onPreset={(rows, columns) => props.onSplitPreset(node, rows, columns)}
                    onCustom={() => props.onSplit(node)}
                />
            ) : (
                <ToolbarActionButton
                    key={action.id}
                    {...action}
                    icon={uploading && action.id === "uploadObjectStorage" ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : action.icon}
                    disabled={uploading || action.disabled}
                    showLabel
                />
            ))}
            {moreActions.length ? (
                <ImageMoreMenu
                    disabled={uploading}
                    open={moreMenuOpen}
                    actions={moreActions}
                    onOpenChange={(next) => {
                        setMoreMenuOpen(next);
                        if (next) props.onKeep(node.id);
                        else if (!toolbarRef.current?.matches(":hover")) props.onLeave();
                    }}
                />
            ) : null}
        </div>
    );
}

export function CanvasNodeInfoModal({ node, open, onClose }: { node: CanvasNode | null; open: boolean; onClose: () => void }) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const copyText = useCopyText();
    const [view, setView] = useState<"info" | "json">("info");
    const imageBytes = node && isImageNode(node) && node.content.source ? getDataUrlByteSize(node.content.source) : 0;
    const batchCount = node && isImageNode(node) ? node.grouping.childIds.length : 0;
    const json = useMemo(() => buildNodeInfoJson(node), [node, translate.locale]);

    useEffect(() => {
        if (open) {
            setView("info");
        }
    }, [node?.id, open]);

    return (
        <Modal
            className="canvas-node-info-modal"
            title={
                <div className="flex items-center justify-between gap-4 pr-12">
                    <span>{translate("canvas.nodeDetails")}</span>
                    <Segmented
                        size="small"
                        value={view}
                        onChange={(value) => setView(value as "info" | "json")}
                        options={[
                            { label: translate("canvas.information"), value: "info" },
                            { label: "JSON", value: "json" },
                        ]}
                    />
                </div>
            }
            open={open && Boolean(node)}
            centered
            footer={null}
            onCancel={onClose}
        >
            {node ? (
                <div className="h-[56vh] min-h-[360px] text-sm">
                    {view === "info" ? (
                        <div className="thin-scrollbar h-full space-y-3 overflow-auto pr-1">
                            <InfoRow
                                label="ID"
                                value={
                                    <span className="inline-flex items-center gap-2">
                                        {node.id}
                                        <button
                                            type="button"
                                            className="inline-flex size-5 items-center justify-center rounded opacity-40 transition hover:opacity-100"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                copyText(node.id);
                                            }}
                                            title={translate("canvas.copyNodeID")}
                                        >
                                            <Copy className="size-3.5" />
                                        </button>
                                    </span>
                                }
                            />
                            <InfoRow label={translate("canvas.type")} value={readNodeTypeLabel(node)} />
                            <InfoRow label={translate("canvas.dimensions")} value={`${Math.round(node.frame.width)} x ${Math.round(node.frame.height)}`} />
                            {node.frame.naturalWidth && node.frame.naturalHeight ? <InfoRow label={translate("canvas.originalResolution")} value={`${node.frame.naturalWidth} x ${node.frame.naturalHeight}`} /> : null}
                            <InfoRow label={translate("canvas.position")} value={`${Math.round(node.frame.position.x)}, ${Math.round(node.frame.position.y)}`} />
                            <InfoRow label={translate("canvas.status")} value={node.execution.phase} />
                            {batchCount > 1 ? <InfoRow label={translate("canvas.imageGroup")} value={translate("canvas.images_a4f725", { value0: batchCount })} /> : null}
                            {(isImageNode(node) || isVideoNode(node)) && node.generation.prompt ? (
                                <InfoRow
                                    label={translate("canvas.prompt")}
                                    value={
                                        <span className="inline-flex items-start gap-2">
                                            {node.generation.prompt}
                                            <button
                                                type="button"
                                                className="inline-flex size-5 shrink-0 items-center justify-center rounded opacity-40 transition hover:opacity-100"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    copyText(node.generation.prompt, translate("canvas.promptCopied"));
                                                }}
                                                title={translate("canvas.copyPrompt")}
                                            >
                                                <Copy className="size-3.5" />
                                            </button>
                                        </span>
                                    }
                                />
                            ) : null}
                            {isAudioNode(node) ? <><InfoRow label={translate("canvas.audioDuration")} value={formatAudioTime(audioNodeTrimRange(node.content).durationMs / 1000)} /><InfoRow label={translate("canvas.audioSize")} value={formatBytes(node.content.bytes || 0)} /><InfoRow label={translate("canvas.audioFormat")} value={node.content.mimeType || translate("canvas.notUploaded")} />{node.content.trackType ? <InfoRow label="音轨类型" value={node.content.trackType} /> : null}{node.content.subtitles?.length ? <InfoRow label="目标语言字幕" value={node.content.subtitles.map((s) => s.format.toUpperCase()).join(" / ")} /> : null}{node.content.sourceSubtitles?.length ? <InfoRow label="原语言字幕" value={node.content.sourceSubtitles.map((s) => s.format.toUpperCase()).join(" / ")} /> : null}</> : null}
                            {isVideoNode(node) && (node.content.subtitles?.length || node.content.sourceSubtitles?.length) ? <>{node.content.subtitles?.length ? <InfoRow label="目标语言字幕" value={node.content.subtitles.map((s) => s.format.toUpperCase()).join(" / ")} /> : null}{node.content.sourceSubtitles?.length ? <InfoRow label="原语言字幕" value={node.content.sourceSubtitles.map((s) => s.format.toUpperCase()).join(" / ")} /> : null}</> : null}
                            {imageBytes ? <InfoRow label={translate("canvas.imageSize")} value={formatBytes(imageBytes)} /> : null}
                            {(isImageNode(node) || isVideoNode(node) || isAudioNode(node)) && node.content.objectStorage?.url ? (
                                <InfoRow
                                    label={translate("canvas.cloudStorageURL")}
                                    value={
                                        <a href={node.content.objectStorage.url} target="_blank" rel="noreferrer" className="break-all text-[var(--studio-primary)]">
                                            {node.content.objectStorage.url}
                                        </a>
                                    }
                                />
                            ) : null}
                            {node.execution.errorMessage ? (
                                <div className="rounded-lg border p-3 text-red-400" style={{ borderColor: theme.node.stroke }}>
                                    {node.execution.errorMessage}
                                </div>
                            ) : null}
                        </div>
                    ) : (
                        <pre className="thin-scrollbar h-full overflow-auto rounded-lg border p-3 text-xs leading-5" style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}>
                            {json}
                        </pre>
                    )}
                </div>
            ) : null}
        </Modal>
    );
}

function buildBaseToolbarActions(context: ToolbarActionFactoryContext): ToolbarAction[] {
    const actions: ToolbarAction[] = [
        { id: "info", title: translate("canvas.viewNodeDetails"), label: translate("canvas.information"), icon: <Info className="size-4" />, onClick: () => context.onInfo(context.node) },
        { id: "delete", title: translate("canvas.removeNode"), label: translate("canvas.delete"), icon: <Trash2 className="size-4" />, onClick: () => context.onDelete(context.node), danger: true },
    ];

    if (isAssetCardNode(context.node) && context.onOpenAssetCard) {
        const cardNode = context.node;
        actions.splice(1, 0, {
            id: "viewAssetCard",
            title: translate("canvas.viewAssetCardDetails"),
            label: translate("canvas.viewAssetCardDetails"),
            icon: <Eye className="size-4" />,
            onClick: () => context.onOpenAssetCard?.(cardNode),
        });
    }
    if (context.canRetry) {
        actions.push({
            id: "retry",
            title: translate("canvas.regenerate"),
            label: translate("canvas.retry"),
            icon: <RefreshCw className="size-4" />,
            onClick: () => context.onRetry(context.node),
        });
    }
    if (isStoryboardNode(context.node)) {
        actions.splice(1, 0, {
            id: "generateStoryboardVideos",
            title: context.node.storyboard.shots.length ? translate("canvas.generateStoryboardVideosInBatch") : translate("canvas.generateStoryboardShotsFirst"),
            label: translate("canvas.batchVideo"),
            icon: <Clapperboard className="size-4" />,
            disabled: !context.node.storyboard.shots.length,
            onClick: () => context.onGenerateStoryboardVideos(context.node),
        });
    }
    if (context.hasImage || context.hasVideo || context.hasAudio || context.isText) {
        actions.push({
            id: "saveAsset",
            title: translate("canvas.addToMyAssets"),
            label: translate("canvas.saveAsset"),
            icon: <FolderPlus className="size-4" />,
            onClick: () => context.onSaveAsset(context.node),
        });
    }
    if (context.hasImage || context.hasVideo) {
        actions.push({
            id: "uploadObjectStorage",
            title: (isImageNode(context.node) || isVideoNode(context.node)) && context.node.content.objectStorage?.url ? translate("canvas.copyCloudStorageURL") : translate("canvas.uploadToCloudStorage"),
            label: translate("canvas.cloudStorage"),
            icon: <CloudUpload className="size-4" />,
            onClick: () => context.onUploadObjectStorage(context.node),
        });
    }
    if (context.hasImage || context.hasVideo) {
        actions.push({
            id: "download",
            title: context.hasVideo ? translate("canvas.downloadVideo") : translate("canvas.downloadImage"),
            label: translate("canvas.download"),
            icon: <Download className="size-4" />,
            onClick: () => context.onDownload(context.node),
        });
    }
    if (context.isText) {
        actions.push(
            {
                id: "viewText",
                title: translate("canvas.viewTextDetails"),
                label: translate("canvas.viewText"),
                icon: <Maximize2 className="size-4" />,
                onClick: () => context.onViewText(context.node),
            },
            {
                id: "decreaseFont",
                title: translate("canvas.decreaseFontSize"),
                label: translate("canvas.zoomOut"),
                icon: <Minus className="size-4" />,
                onClick: () => context.onDecreaseFont(context.node),
            },
            {
                id: "increaseFont",
                title: translate("canvas.increaseFontSize"),
                label: translate("canvas.zoomIn"),
                icon: <Plus className="size-4" />,
                onClick: () => context.onIncreaseFont(context.node),
            },
        );
    }
    if (isImageNode(context.node) && !context.hasImage) {
        actions.push({
            id: "uploadImage",
            title: translate("canvas.uploadImage"),
            label: translate("canvas.uploadImage_a1704b"),
            icon: <Upload className="size-4" />,
            onClick: () => context.onUpload(context.node),
        });
    }
    if (isAudioNode(context.node)) {
        actions.push({ id: "uploadAudio", title: translate("canvas.uploadOrReplaceAudio"), label: translate("canvas.uploadAudio"), icon: <Upload className="size-4" />, onClick: () => context.onUpload(context.node) });
        if (context.node.content.source) actions.push({ id: "downloadAudio", title: translate("canvas.downloadAudio"), label: translate("canvas.download"), icon: <Download className="size-4" />, onClick: () => context.onDownload(context.node) });
        if (context.node.content.source) actions.push({ id: "trimAudio", title: translate("canvas.trimIntoNewAudioNode"), label: translate("canvas.crop"), icon: <Scissors className="size-4" />, onClick: () => context.onTrim(context.node) });
        if (context.onOpenSubtitles && ((context.node.content.subtitles?.length ?? 0) > 0 || (context.node.content.sourceSubtitles?.length ?? 0) > 0)) {
            actions.push({ id: "subtitles", title: "查看与提取字幕", label: "字幕", icon: <Captions className="size-4" />, onClick: () => context.onOpenSubtitles?.(context.node) });
        }
    }
    if (isVideoNode(context.node) && context.onOpenSubtitles && ((context.node.content.subtitles?.length ?? 0) > 0 || (context.node.content.sourceSubtitles?.length ?? 0) > 0)) {
        actions.push({ id: "subtitles", title: "查看与提取字幕", label: "字幕", icon: <Captions className="size-4" />, onClick: () => context.onOpenSubtitles?.(context.node) });
    }
    if (isVideoNode(context.node)) {
        actions.push({
            id: "uploadVideo",
            title: context.hasVideo ? translate("canvas.replaceVideo") : translate("canvas.uploadVideo"),
            label: context.hasVideo ? translate("canvas.replaceVideo") : translate("canvas.uploadVideo_291969"),
            icon: <Video className="size-4" />,
            onClick: () => context.onUpload(context.node),
        });
    }
    return actions;
}

function buildNodeInfoJson(node: CanvasNode | null) {
    if (!node) return "";
    return JSON.stringify(
        node,
        (key, value) => {
            if (key === "title") return undefined;
            if (key === "content" && typeof value === "string" && value.startsWith("data:")) {
                return "[base64 media]";
            }
            return value;
        },
        2,
    );
}

function readNodeTypeLabel(node: CanvasNode) {
    if (isAssetCardNode(node)) return translate(canvasAssetCardLabelKey(node.assetCard.library));
    const type = node.kind;
    if (type === "audio") return translate("canvas.audio");
    if (type === "text") return translate("canvas.text_dd8186");
    if (type === "script") return translate("canvas.scriptNode");
    if (type === "image") return translate("canvas.image");
    if (type === "storyboard") return translate("canvas.storyboardScript");
    if (type === "videoComposition") return translate("canvas.composeVideo");
    if (type === "directorDesk") return translate("canvas.3DDirectorDesk");
    if (type === "background") return translate("canvas.background");
    return translate("canvas.video");
}

const GRID_SPLIT_PRESETS = [
    { rows: 2, columns: 2, label: "canvas.gridSplit4" },
    { rows: 3, columns: 3, label: "canvas.gridSplit9" },
    { rows: 4, columns: 4, label: "canvas.gridSplit16" },
    { rows: 5, columns: 5, label: "canvas.gridSplit25" },
] as const;

function SplitGridMenu({ label, title, icon, disabled, open, onOpenChange, onPreset, onCustom }: {
    label: string;
    title: string;
    icon: ReactNode;
    disabled: boolean;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onPreset: (rows: number, columns: number) => void;
    onCustom: () => void;
}) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    return (
        <Dropdown open={open} disabled={disabled} trigger={["click"]} placement="bottomLeft" onOpenChange={onOpenChange} styles={{ root: { padding: 0 } }} popupRender={() => (
            <div
                data-canvas-no-zoom
                className="w-40 rounded-xl border p-1 shadow-lg"
                style={{ background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
            >
                {GRID_SPLIT_PRESETS.map((preset) => (
                    <GridSplitMenuRow key={preset.label} label={translate(preset.label)} onClick={() => { onOpenChange(false); onPreset(preset.rows, preset.columns); }} />
                ))}
                <GridSplitMenuRow label={translate("canvas.gridSplitCustom")} trailing={<ChevronRight className="size-3.5" style={{ color: theme.node.muted }} />} onClick={() => { onOpenChange(false); onCustom(); }} />
            </div>
        )}>
            <button
                type="button"
                disabled={disabled}
                aria-label={title}
                aria-haspopup="menu"
                aria-expanded={open}
                className="relative flex h-12 min-w-[78px] shrink-0 items-center justify-center whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40"
            >
                <span className="flex h-9 items-center gap-1.5 rounded-lg px-1.5 transition" style={open ? { background: theme.toolbar.itemHover } : undefined} onMouseEnter={(event) => { if (!open && !disabled) event.currentTarget.style.background = theme.toolbar.itemHover; }} onMouseLeave={(event) => { if (!open) event.currentTarget.style.background = ""; }}>
                    {icon}
                    <span>{label}</span>
                    <ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} style={{ color: theme.node.muted }} />
                </span>
            </button>
        </Dropdown>
    );
}

const SCRIPT_QUICK_ACTIONS: ReadonlyArray<{ key: CanvasScriptQuickAction; labelKey: string; Icon: typeof Sparkles }> = [
    { key: "omnipotent", labelKey: "canvas.omnipotentCreation", Icon: Sparkles },
    { key: "character", labelKey: "canvas.generateCharacterImages", Icon: Smile },
    { key: "scene", labelKey: "canvas.generateSceneImages", Icon: Mountain },
    { key: "prop", labelKey: "canvas.generatePropImages", Icon: Box },
];

function ScriptQuickActionMenu({ disabled, open, onOpenChange, onSelect }: {
    disabled: boolean;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSelect: (action: CanvasScriptQuickAction) => void;
}) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    return (
        <Dropdown
            open={open}
            disabled={disabled}
            trigger={["click"]}
            placement="bottomLeft"
            onOpenChange={onOpenChange}
            styles={{ root: { padding: 0 } }}
            popupRender={() => (
                <div
                    data-canvas-no-zoom
                    className="min-w-40 rounded-xl border p-1 shadow-lg"
                    style={{ background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    {SCRIPT_QUICK_ACTIONS.map(({ key, labelKey, Icon }) => (
                        <button
                            key={key}
                            type="button"
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm! transition"
                            style={{ color: theme.node.text, background: "transparent" }}
                            onMouseEnter={(event) => { event.currentTarget.style.background = theme.toolbar.itemHover; }}
                            onMouseLeave={(event) => { event.currentTarget.style.background = "transparent"; }}
                            onClick={() => { onOpenChange(false); onSelect(key); }}
                        >
                            <Icon className="size-4 shrink-0" style={key === "omnipotent" ? { color: theme.node.activeStroke } : undefined} />
                            <span className="whitespace-nowrap">{translate(labelKey)}</span>
                        </button>
                    ))}
                </div>
            )}
        >
            <button
                type="button"
                disabled={disabled}
                aria-label={translate("canvas.aiCreateMenu")}
                aria-haspopup="menu"
                aria-expanded={open}
                className="relative flex h-12 min-w-[78px] shrink-0 items-center justify-center whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40"
            >
                <span
                    className="flex h-9 items-center gap-1.5 rounded-lg px-2 transition"
                    style={open ? { background: theme.toolbar.itemHover } : undefined}
                    onMouseEnter={(event) => { if (!open && !disabled) event.currentTarget.style.background = theme.toolbar.itemHover; }}
                    onMouseLeave={(event) => { if (!open) event.currentTarget.style.background = ""; }}
                >
                    <Sparkles className="size-4" style={{ color: theme.node.activeStroke }} />
                    <span>{translate("canvas.aiCreateMenu")}</span>
                    <ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} style={{ color: theme.node.muted }} />
                </span>
            </button>
        </Dropdown>
    );
}

function ImageMoreMenu({ actions, disabled, open, onOpenChange }: { actions: ToolbarAction[]; disabled: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    return (
        <Dropdown open={open} disabled={disabled} trigger={["click"]} placement="bottomRight" onOpenChange={onOpenChange} styles={{ root: { padding: 0 } }} popupRender={() => (
            <div data-canvas-no-zoom className="min-w-36 rounded-xl border p-1 shadow-lg" style={{ background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
                {actions.map((action) => (
                    <button
                        key={action.id}
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm!"
                        style={{ color: action.active ? theme.toolbar.activeText : theme.node.text, background: action.active ? theme.toolbar.activeBg : "transparent" }}
                        onMouseEnter={(event) => { if (!action.active) event.currentTarget.style.background = theme.toolbar.itemHover; }}
                        onMouseLeave={(event) => { if (!action.active) event.currentTarget.style.background = "transparent"; }}
                        onClick={() => { onOpenChange(false); action.onClick(); }}
                    >
                        {action.icon}
                        <span>{action.label}</span>
                    </button>
                ))}
            </div>
        )}>
            <button type="button" disabled={disabled} aria-label={translate("canvas.moreActions")} aria-haspopup="menu" aria-expanded={open} className="relative flex h-12 min-w-[78px] shrink-0 items-center justify-center whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40">
                <span className="flex h-9 items-center gap-1.5 rounded-lg px-1.5 transition" style={open ? { background: theme.toolbar.itemHover } : undefined} onMouseEnter={(event) => { if (!open && !disabled) event.currentTarget.style.background = theme.toolbar.itemHover; }} onMouseLeave={(event) => { if (!open) event.currentTarget.style.background = ""; }}>
                    <Ellipsis className="size-4" />
                    <span>{translate("canvas.moreActions")}</span>
                    <ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} style={{ color: theme.node.muted }} />
                </span>
            </button>
        </Dropdown>
    );
}

function GridSplitMenuRow({ label, trailing, onClick }: { label: string; trailing?: ReactNode; onClick: () => void }) {
    const theme = useCanvasTheme();
    return (
        <button
            type="button"
            className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm!"
            style={{ color: theme.node.text }}
            onMouseEnter={(event) => { event.currentTarget.style.background = theme.toolbar.itemHover; }}
            onMouseLeave={(event) => { event.currentTarget.style.background = "transparent"; }}
            onClick={onClick}
        >
            <span>{label}</span>
            {trailing}
        </button>
    );
}

function ToolbarActionButton({ title, label, icon, onClick, showLabel, active = false, danger = false, disabled = false, loadingLabel }: ToolbarAction & { showLabel: boolean }) {
    const theme = useCanvasTheme();
    const hasText = showLabel && Boolean(label);
    return (
        <button
            type="button"
            disabled={disabled || Boolean(loadingLabel)}
            aria-busy={loadingLabel ? true : undefined}
            className={`relative flex h-12 min-w-[78px] shrink-0 items-center justify-center whitespace-nowrap ${loadingLabel ? "cursor-wait" : "disabled:cursor-not-allowed disabled:opacity-40"} ${danger ? "text-[#ef4444]" : ""}`}
            onClick={onClick}
            aria-label={title}
        >
            <span
                className={`flex h-9 items-center rounded-lg transition ${hasText ? "gap-1.5 px-1.5" : "justify-center px-2"}`}
                style={active ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : undefined}
                onMouseEnter={(event) => {
                    if (!active && !disabled && !loadingLabel) event.currentTarget.style.background = theme.toolbar.itemHover;
                }}
                onMouseLeave={(event) => {
                    if (!active) event.currentTarget.style.background = "";
                }}
            >
                {loadingLabel ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : icon}
                {hasText ? (
                    <span className="relative truncate">
                        <span className={loadingLabel ? "invisible" : undefined}>{label}</span>
                        {loadingLabel ? <span className="absolute inset-0 text-center">{loadingLabel}</span> : null}
                    </span>
                ) : null}
            </span>
        </button>
    );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-3">
            <span className="opacity-50">{label}</span>
            <span className="min-w-0 whitespace-pre-wrap break-words">{value}</span>
        </div>
    );
}
