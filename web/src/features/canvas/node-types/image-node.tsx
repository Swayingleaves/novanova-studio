"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NodeResizer, useUpdateNodeInternals, type NodeProps, type Node } from "@xyflow/react";
import { AlertTriangle, ChevronRight, Image as ImageIcon, Images, Sparkles } from "lucide-react";
import type { CanvasImageNode } from "../types";
import { type BatchImagePreview, useNodeActions } from "./node-action-context";
import { CanvasConnectionHandles, CanvasNodeGenerationMeta, CanvasNodeTitle, NodeHoverSurface, NodeMediaLoading, NodeMediaUnavailable, TemporaryMediaBadge } from "./shared";
import { isTemporaryMediaItem } from "@/features/storage/storage-quota-notice";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { acquireCanvasImageLoadSlot, isElementNearViewport, type CanvasMediaLoadSlotHandle } from "../utils/canvas-media-load-queue";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import { WatermarkBadge } from "@/features/watermark/components/watermark-badge";
import { RequeryFailedTaskButton } from "@/features/ai-task/requery-failed-task-button";
import { IMAGE_RESOLUTIONS, type ImageResolution } from "@/features/generation/lib/image-size-mappings";

const BATCH_COLLAPSE_TRANSITION_MS = 260;
const EMPTY_BATCH_PREVIEWS: BatchImagePreview[] = [];

export const ImageNode = memo(function ImageNode({ data, selected }: NodeProps<Node<CanvasImageNode>>) {
    const translate = useTranslation();
    const actions = useNodeActions();
    const theme = useCanvasTheme();
    const updateNodeInternals = useUpdateNodeInternals();
    const hasContent = Boolean(data.content.source);
    const isLoading = data.execution.phase === "running";
    const isError = data.execution.phase === "failed";
    const borderColor = selected ? theme.node.activeStroke : isError ? "#ef4444" : theme.node.stroke;
    const batchRootId = data.grouping.rootId;
    const batchAnimationPhase = useCanvasUiStore((state) =>
        !batchRootId
            ? null
            : state.batchOpeningRootIds.has(batchRootId)
              ? "opening"
              : state.batchCollapsingRootIds.has(batchRootId)
                ? "collapsing"
                : null,
    );
    const batchCardStackTransform = useCanvasUiStore((state) =>
        !batchRootId ? "scale(0.94)" : state.batchCardStackTransformsByNodeId.get(data.id) || "scale(0.94)",
    );
    const isBatchTransitioning = useCanvasUiStore((state) =>
        data.grouping.isRoot ? state.batchOpeningRootIds.has(data.id) || state.batchCollapsingRootIds.has(data.id) : false,
    );
    const batchImagePreviews = useCanvasUiStore((state) =>
        data.grouping.isRoot ? state.batchImagePreviewsByRootId.get(data.id) || EMPTY_BATCH_PREVIEWS : EMPTY_BATCH_PREVIEWS,
    );
    const batchSurfaceRef = useRef<HTMLDivElement>(null);
    const imageContainerRef = useRef<HTMLDivElement>(null);
    const imageSlotRef = useRef<CanvasMediaLoadSlotHandle | null>(null);
    const previousBatchExpandedRef = useRef(data.grouping.expanded);
    const [showCollapsedBatchStack, setShowCollapsedBatchStack] = useState(() => !data.grouping.expanded);
    // 记录加载失败的媒体地址，地址变化（重新生成/替换）后自动恢复显示。
    const [failedSource, setFailedSource] = useState<string | null>(null);
    // 有存储键时通过接口换取当前临时地址，地址过期后由渲染错误触发续签。
    const media = useMediaUrl({ storageKey: data.content.storageKey, url: data.content.source, objectStorage: data.content.objectStorage, kind: "image" });
    const displaySource = media.url || data.content.source;
    const isTemporaryExternalMedia = hasContent && isTemporaryMediaItem({ url: data.content.source, objectStorage: data.content.objectStorage });
    const needsLoadQueue = !data.grouping.isRoot && hasContent && /^https?:\/\//i.test(displaySource);
    const [imageSlotReady, setImageSlotReady] = useState(() => !needsLoadQueue);
    const isMediaUnavailable = hasContent && (failedSource === data.content.source || (Boolean(data.content.storageKey) && media.failed));

    useEffect(() => {
        if (!needsLoadQueue) {
            imageSlotRef.current?.release();
            imageSlotRef.current = null;
            setImageSlotReady(true);
            return;
        }
        if (imageSlotReady) return;
        const element = imageContainerRef.current;
        const priority = element && isElementNearViewport(element, 240) ? "high" : "normal";
        const slot = acquireCanvasImageLoadSlot(priority, () => setImageSlotReady(true));
        imageSlotRef.current = slot;

        let observer: IntersectionObserver | null = null;
        if (element && typeof IntersectionObserver !== "undefined") {
            observer = new IntersectionObserver(
                (entries) => {
                    if (!entries.some((entry) => entry.isIntersecting)) return;
                    slot.promote();
                    observer?.disconnect();
                },
                { rootMargin: "240px" },
            );
            observer.observe(element);
        }

        return () => {
            observer?.disconnect();
            slot.release();
            if (imageSlotRef.current === slot) imageSlotRef.current = null;
        };
    }, [imageSlotReady, needsLoadQueue]);

    const releaseImageSlot = () => {
        imageSlotRef.current?.release();
        imageSlotRef.current = null;
    };

    useLayoutEffect(() => {
        const wasExpanded = previousBatchExpandedRef.current;
        previousBatchExpandedRef.current = data.grouping.expanded;
        if (data.grouping.expanded || !wasExpanded) {
            setShowCollapsedBatchStack(!data.grouping.expanded);
            return;
        }

        const prefersReducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (prefersReducedMotion) {
            setShowCollapsedBatchStack(true);
            return;
        }

        setShowCollapsedBatchStack(false);
        const timeoutId = window.setTimeout(() => setShowCollapsedBatchStack(true), BATCH_COLLAPSE_TRANSITION_MS);
        return () => window.clearTimeout(timeoutId);
    }, [data.grouping.expanded]);

    useLayoutEffect(() => {
        const surface = batchSurfaceRef.current;
        const prefersReducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (!surface || !batchAnimationPhase) return;
        if (prefersReducedMotion) {
            updateNodeInternals(data.id);
            return;
        }
        const animation = surface.animate(
            batchAnimationPhase === "opening"
                ? [
                      { opacity: 0, transform: batchCardStackTransform },
                      { opacity: 1, transform: "scale(1)" },
                  ]
                : [
                      { opacity: 1, transform: "scale(1)" },
                      { opacity: 0, transform: batchCardStackTransform },
                  ],
            {
                duration: batchAnimationPhase === "opening" ? 260 : 220,
                easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                fill: "both",
            },
        );
        // 固定结束帧，避免隐藏节点前取消动画导致样式短暂回到首帧。
        void animation.finished
            .then(() => {
                animation.commitStyles();
                animation.cancel();
                updateNodeInternals(data.id);
            })
            .catch(() => undefined);
        return () => animation.cancel();
    }, [batchAnimationPhase, batchCardStackTransform, data.id, updateNodeInternals]);

    if (data.grouping.isRoot) {
        const totalCount = Math.max(1, data.generation.count);
        const progress = Math.max(0, Math.min(100, data.execution.progress || 0));
        const completedCount = Math.min(totalCount, Math.round((progress / 100) * totalCount));
        const batchImagePreviewsList = batchImagePreviews;
        const statusText = isError ? data.execution.errorMessage || translate("canvas.generationFailed") : data.execution.phase === "succeeded" ? translate("canvas.completed_f0fecc", { value0: totalCount, value1: totalCount }) : translate("canvas.generating_b3e54f", { value0: completedCount, value1: totalCount });

        return (
            <>
                <NodeResizer
                    minWidth={280}
                    minHeight={180}
                    keepAspectRatio={false}
                    isVisible={selected}
                    lineStyle={{ borderColor: theme.node.activeStroke }}
                    handleStyle={{ borderColor: theme.node.activeStroke, backgroundColor: theme.node.panel }}
                    onResizeEnd={(_, params) => {
                        actions.onResize?.(data.id, params.width, params.height, { x: params.x, y: params.y });
                    }}
                />
                <NodeHoverSurface
                    nodeId={data.id}
                    className="relative flex select-none flex-col overflow-visible rounded-2xl border"
                    style={{
                        width: "100%",
                        height: "100%",
                        background: theme.node.panel,
                        borderColor,
                        boxShadow: selected ? `0 0 0 1px ${theme.node.activeStroke}55` : undefined,
                    }}
                >
                    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-[inherit] p-4">
                        <CanvasNodeTitle nodeId={data.id} title={data.title} defaultTitle={translate("canvas.image_37e4e4")} onTitleChange={actions.onTitleChange} />
                    <CanvasNodeGenerationMeta
                        selected={selected}
                        model={data.generation.model}
                        resolution={readValidImageResolution(data.generation.resolution)}
                        size={data.generation.size}
                    />
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                                <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ background: theme.node.fill, color: theme.node.activeStroke }}>
                                    <Sparkles className="size-4" />
                                </span>
                                <div className="min-w-0">
                                    <div className="truncate text-sm font-semibold" style={{ color: theme.node.text }}>
                                        {translate("canvas.imageGeneration")}</div>
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: theme.node.muted }}>
                                        <Images className="size-3" />
                                        {totalCount} {translate("canvas.results")}</div>
                                </div>
                            </div>
                            <span className="max-w-[130px] truncate text-[11px] font-medium" style={{ color: isError ? "#ef4444" : theme.node.muted }} title={statusText}>
                                {statusText}
                            </span>
                        </div>

                        <p className="mt-3 line-clamp-3 min-h-0 flex-1 text-xs leading-5" style={{ color: data.generation.prompt ? theme.node.text : theme.node.placeholder }}>
                            {data.generation.prompt || translate("canvas.enterImageGenerationPrompt")}
                        </p>

                        <div className="mt-3 grid grid-cols-[44px_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t pt-3 text-[11px]" style={{ borderColor: theme.node.stroke }}>
                            <span style={{ color: theme.node.muted }}>{translate("canvas.model")}</span>
                            <span className="truncate text-right" style={{ color: theme.node.text }}>
                                {data.generation.model || translate("canvas.notConfigured")}
                            </span>
                            <span style={{ color: theme.node.muted }}>{translate("canvas.dimensions")}</span>
                            <span className="text-right" style={{ color: theme.node.text }}>
                                {data.generation.size || translate("canvas.auto")}
                            </span>
                        </div>

                        <div className="mt-3 h-1 overflow-hidden rounded-full" style={{ background: theme.node.fill }} role="progressbar" aria-label={translate("canvas.imageGenerationProgress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                            <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${progress}%`, background: isError ? "#ef4444" : theme.node.activeStroke }} />
                        </div>
                    </div>
                    {data.grouping.childIds.length ? (
                        <button
                            type="button"
                            className="nodrag nopan absolute right-0 top-1/2 z-20 grid size-8 translate-x-[calc(100%+16px)] -translate-y-1/2 place-items-center rounded-lg border transition-colors disabled:cursor-default disabled:opacity-60"
                            style={{ color: theme.node.muted, background: theme.node.panel, borderColor: theme.node.stroke }}
                            disabled={isBatchTransitioning}
                            aria-label={data.grouping.expanded ? translate("canvas.collapseResults") : translate("canvas.expandResults")}
                            aria-expanded={data.grouping.expanded}
                            title={data.grouping.expanded ? translate("canvas.collapseResults") : translate("canvas.expandResults")}
                            onPointerDown={(event) => event.stopPropagation()}
                            onMouseDown={(event) => event.stopPropagation()}
                            onMouseEnter={(event) => {
                                event.currentTarget.style.background = theme.node.fill;
                                event.currentTarget.style.color = theme.node.text;
                            }}
                            onMouseLeave={(event) => {
                                event.currentTarget.style.background = theme.node.panel;
                                event.currentTarget.style.color = theme.node.muted;
                            }}
                            onClick={(event) => {
                                event.stopPropagation();
                                actions.onToggleBatch?.(data.id);
                            }}
                        >
                            <ChevronRight className={`size-4 transition-transform duration-200 motion-reduce:transition-none ${data.grouping.expanded ? "rotate-180" : ""}`} />
                        </button>
                    ) : null}
                    <CanvasConnectionHandles />
                    {!data.grouping.expanded && showCollapsedBatchStack && !isBatchTransitioning ? <CollapsedBatchImageStack previews={batchImagePreviewsList} theme={theme} /> : null}
                </NodeHoverSurface>
            </>
        );
    }

    return (
        <>
            <NodeResizer
                minWidth={220}
                minHeight={160}
                keepAspectRatio={!data.frame.freeResize}
                isVisible={selected}
                lineStyle={{ borderColor: theme.node.activeStroke }}
                handleStyle={{ borderColor: theme.node.activeStroke, backgroundColor: theme.node.panel }}
                onResizeEnd={(_, params) => {
                    actions.onResize?.(data.id, params.width, params.height, { x: params.x, y: params.y });
                }}
            />
            <NodeHoverSurface nodeId={data.id} className="relative h-full w-full select-none">
                <div
                    ref={batchSurfaceRef}
                    className="relative flex h-full w-full flex-col rounded-3xl border-2"
                    style={{
                        background: hasContent && !isMediaUnavailable ? "transparent" : theme.node.fill,
                        borderColor,
                        transformOrigin: "center center",
                        boxShadow: selected ? `0 0 0 1px ${theme.node.activeStroke}55` : undefined,
                    }}
                >
                    <CanvasNodeTitle nodeId={data.id} title={data.title} defaultTitle={translate("canvas.image_37e4e4")} onTitleChange={actions.onTitleChange} />
                    <CanvasNodeGenerationMeta
                        selected={selected}
                        model={data.generation.model}
                        resolution={readValidImageResolution(data.generation.resolution)}
                        size={data.generation.size}
                    />
                    <div ref={imageContainerRef} className="flex h-full w-full overflow-hidden rounded-[inherit]">
                        {isLoading ? (
                            <NodeMediaLoading progress={data.execution.progress} />
                        ) : isError ? (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center" style={{ color: theme.node.muted }}>
                                <AlertTriangle className="size-6 text-red-400" />
                                <span className="text-xs text-red-400">{data.execution.errorMessage || translate("canvas.generationFailed")}</span>
                                <RequeryFailedTaskButton taskId={data.execution.taskId} onRestarted={() => actions.onResumeFailedTask?.(data)} />
                            </div>
                        ) : isMediaUnavailable ? (
                            <NodeMediaUnavailable kind="image" temporary={isTemporaryExternalMedia} onRetry={() => { setFailedSource(null); media.retry(); }} />
                        ) : hasContent ? (
                            imageSlotReady ? (
                                <div className="relative h-full w-full">
                                    <img
                                        key={`${data.content.storageKey || displaySource}#${media.reloadVersion}`}
                                        src={displaySource}
                                        alt={data.title || ""}
                                        decoding="async"
                                        className="h-full w-full object-contain"
                                        draggable={false}
                                        onLoad={({ currentTarget }) => {
                                            releaseImageSlot();
                                            actions.onMediaDimensions?.(data.id, data.content.source, currentTarget.naturalWidth, currentTarget.naturalHeight);
                                        }}
                                        onError={() => {
                                            releaseImageSlot();
                                            if (data.content.storageKey) media.onError();
                                            else setFailedSource(data.content.source);
                                        }}
                                    />
                                    <WatermarkBadge size="md" disableBlur />
                                    {isTemporaryExternalMedia ? <TemporaryMediaBadge /> : null}
                                </div>
                            ) : (
                                <div className="relative flex h-full w-full items-center justify-center" style={{ color: theme.node.placeholder }}>
                                    <ImageIcon className="size-8 opacity-25" aria-hidden="true" />
                                    {isTemporaryExternalMedia ? <TemporaryMediaBadge /> : null}
                                </div>
                            )
                        ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-xl" style={{ color: theme.node.placeholder }}>
                                <ImageIcon className="size-9 opacity-35" />
                                <span>{translate("canvas.emptyImageNode")}</span>
                            </div>
                        )}
                    </div>
                </div>
                <div className={batchAnimationPhase ? "pointer-events-none opacity-0" : undefined}>
                    <CanvasConnectionHandles />
                </div>
            </NodeHoverSurface>
        </>
    );
});

function CollapsedBatchImageStack({ previews, theme }: { previews: BatchImagePreview[]; theme: ReturnType<typeof useCanvasTheme> }) {
    const stackRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const stack = stackRef.current;
        const prefersReducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (!stack || prefersReducedMotion) return;
        const animation = stack.animate(
            [
                { opacity: 0, transform: "translateY(-8px) scale(0.96)" },
                { opacity: 1, transform: "translateY(0) scale(1)" },
            ],
            { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" },
        );
        return () => animation.cancel();
    }, []);

    if (!previews.length) return null;
    return (
        <div ref={stackRef} aria-hidden className="pointer-events-none absolute left-[calc(100%+64px)] top-[calc(50%-40px)] h-20 w-32">
            {previews.slice(0, 3).map((preview, index) => (
                <span
                    key={preview.id}
                    className="absolute left-0 top-0 block h-[72px] w-28 overflow-hidden rounded-md border"
                    style={{
                        transform: `translate(${index * 7}px, ${index * 4}px) rotate(${index * 2 - 2}deg)`,
                        zIndex: index,
                        background: theme.node.fill,
                        borderColor: theme.node.stroke,
                    }}
                >
                    <CollapsedBatchImagePreview preview={preview} />
                </span>
            ))}
        </div>
    );
}

/** 折叠批次里的单张预览图；加载失败时退化为默认图标。 */
function CollapsedBatchImagePreview({ preview }: { preview: BatchImagePreview }) {
    const [failed, setFailed] = useState(false);

    if (failed) return <NodeMediaUnavailable kind="image" compact />;
    return <img src={preview.source} alt="" className="h-full w-full object-contain" draggable={false} onError={() => setFailed(true)} />;
}

/** 仅展示合法的图片清晰度（1K / 2K / 4K / 8K），避免历史脏值（如 480p）误显。 */
function readValidImageResolution(value?: string): string {
    const normalized = (value || "").trim().toUpperCase();
    return IMAGE_RESOLUTIONS.includes(normalized as ImageResolution) ? normalized : "";
}
