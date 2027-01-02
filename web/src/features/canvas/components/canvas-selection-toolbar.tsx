"use client";

import { memo, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { Tooltip } from "antd";
import { Download, Frame, LayoutGrid, LoaderCircle, Play, Trash2 } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import type { CanvasNodesBounds } from "../domain/canvas-batch-connection";
import { computeSelectionToolbarPosition } from "../domain/canvas-selection-batch";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { useCanvasTheme } from "./canvas-theme-provider";

export type CanvasSelectionToolbarProps = {
    executableCount: number;
    downloadableCount: number;
    canAddToBackground: boolean;
    batchExecuting: boolean;
    batchDownloading: boolean;
    onBatchExecute: () => void;
    onBatchDownload: () => void;
    onAddToBackground: () => void;
    onArrange: () => void;
    onDelete: () => void;
};

type CanvasSelectionToolbarHostProps = CanvasSelectionToolbarProps & {
    worldBounds: CanvasNodesBounds | null;
    containerRef: RefObject<HTMLElement | null>;
};

const BASE_BUTTON_CLASS =
    "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs! font-medium leading-[18px]! transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--studio-action)] active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100";

function ToolbarActionButton({
    disabled,
    disabledReason,
    onClick,
    className,
    style,
    ariaLabel,
    children,
}: {
    disabled?: boolean;
    disabledReason?: string;
    onClick: () => void;
    className?: string;
    style?: React.CSSProperties;
    ariaLabel?: string;
    children: ReactNode;
}) {
    const button = (
        <button
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            className={`${BASE_BUTTON_CLASS} ${disabled ? "pointer-events-none opacity-40" : "cursor-pointer"} ${className || ""}`}
            style={style}
            onClick={onClick}
        >
            {children}
        </button>
    );
    if (disabled && disabledReason) {
        return (
            <Tooltip title={disabledReason} placement="top" mouseEnterDelay={0.2}>
                <span className="inline-flex cursor-not-allowed">{button}</span>
            </Tooltip>
        );
    }
    return button;
}

/** 画布多选浮动工具栏本体（5 按钮分 3 组，严格使用主题语义 Token）。 */
export const CanvasSelectionToolbar = memo(function CanvasSelectionToolbar({
    executableCount,
    downloadableCount,
    canAddToBackground,
    batchExecuting,
    batchDownloading,
    onBatchExecute,
    onBatchDownload,
    onAddToBackground,
    onArrange,
    onDelete,
}: CanvasSelectionToolbarProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();

    const executeDisabled = batchExecuting || executableCount === 0;
    const executeDisabledReason = batchExecuting ? undefined : translate("canvas.noPendingNodesToExecute");
    const downloadDisabled = batchDownloading || downloadableCount === 0;
    const downloadDisabledReason = batchDownloading ? undefined : translate("canvas.noDownloadableNodesSelected");
    const backgroundDisabled = !canAddToBackground;
    const backgroundDisabledReason = translate("canvas.allSelectedNodesAreBackgrounds");

    const neutralHoverVars = {
        "--selection-btn-hover": theme.toolbar.itemHover,
    } as React.CSSProperties;

    return (
        <div
            role="toolbar"
            aria-label={translate("canvas.selectionToolbar")}
            className="canvas-floating-toolbar thin-scrollbar flex h-10 max-w-[calc(100vw-24px)] items-center gap-1 overflow-x-auto overflow-y-hidden rounded-xl border px-1.5 py-1 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{
                background: theme.toolbar.panel,
                borderColor: theme.toolbar.border,
                boxShadow: "var(--studio-shadow)",
                color: theme.node.text,
            }}
        >
            {/* 组 1：整组执行 / 批量下载 */}
            <ToolbarActionButton
                disabled={executeDisabled}
                disabledReason={executeDisabledReason}
                onClick={onBatchExecute}
                className={
                    executeDisabled
                        ? "border-transparent bg-transparent"
                        : "hover:border-[var(--studio-action)]! hover:bg-[color-mix(in_srgb,var(--studio-action)_24%,transparent)]!"
                }
                style={
                    executeDisabled
                        ? { color: theme.node.muted, borderColor: "transparent", background: "transparent" }
                        : {
                              background: theme.toolbar.activeBg,
                              borderColor: "var(--studio-primary-line)",
                              color: theme.toolbar.activeText,
                          }
                }
            >
                {batchExecuting ? (
                    <LoaderCircle className="size-3.5 shrink-0 animate-spin" style={{ color: "var(--studio-action)" }} />
                ) : (
                    <Play
                        className="size-3.5 shrink-0"
                        style={{ color: executeDisabled ? theme.node.muted : "var(--studio-action)" }}
                    />
                )}
                <span>
                    {executableCount > 0 ? (
                        <span className="tabular-nums">{translate("canvas.batchExecuteCount", { value0: executableCount })}</span>
                    ) : (
                        translate("canvas.batchExecute")
                    )}
                </span>
            </ToolbarActionButton>

            <ToolbarActionButton
                disabled={downloadDisabled}
                disabledReason={downloadDisabledReason}
                onClick={onBatchDownload}
                className="border-transparent bg-transparent hover:bg-[var(--selection-btn-hover)]"
                style={{ ...neutralHoverVars, color: theme.node.text, borderColor: "transparent" }}
            >
                <span className="relative inline-flex items-center justify-center">
                    <span className={`inline-flex items-center gap-1.5 ${batchDownloading ? "invisible" : ""}`}>
                        <Download className="size-3.5 shrink-0" />
                        <span>
                            {downloadableCount > 0 ? (
                                <span className="tabular-nums">{translate("canvas.batchDownloadCount", { value0: downloadableCount })}</span>
                            ) : (
                                translate("canvas.batchDownload")
                            )}
                        </span>
                    </span>
                    {batchDownloading ? (
                        <span className="absolute inset-0 flex items-center justify-center gap-1.5">
                            <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
                            <span>{translate("canvas.batchDownloading")}</span>
                        </span>
                    ) : null}
                </span>
            </ToolbarActionButton>

            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />

            {/* 组 2：添加到背景板 / 整理节点 */}
            <ToolbarActionButton
                disabled={backgroundDisabled}
                disabledReason={backgroundDisabledReason}
                onClick={onAddToBackground}
                className="border-transparent bg-transparent hover:bg-[var(--selection-btn-hover)]"
                style={{
                    ...neutralHoverVars,
                    color: backgroundDisabled ? theme.node.muted : theme.node.text,
                    borderColor: "transparent",
                }}
            >
                <Frame className="size-3.5 shrink-0" />
                <span>{translate("canvas.addToBackgroundShort")}</span>
            </ToolbarActionButton>

            <ToolbarActionButton
                onClick={onArrange}
                className="border-transparent bg-transparent hover:bg-[var(--selection-btn-hover)]"
                style={{ ...neutralHoverVars, color: theme.node.text, borderColor: "transparent" }}
            >
                <LayoutGrid className="size-3.5 shrink-0" />
                <span>{translate("canvas.arrangeNodesShort")}</span>
            </ToolbarActionButton>

            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />

            {/* 组 3：删除 */}
            <ToolbarActionButton
                onClick={onDelete}
                className="border-transparent bg-transparent hover:bg-[color-mix(in_srgb,var(--studio-danger)_12%,transparent)] active:bg-[color-mix(in_srgb,var(--studio-danger)_18%,transparent)]"
                style={{ color: "var(--studio-danger)", borderColor: "transparent" }}
            >
                <Trash2 className="size-3.5 shrink-0" style={{ color: "var(--studio-danger)" }} />
                <span>{translate("canvas.deleteShort")}</span>
            </ToolbarActionButton>
        </div>
    );
});

/** 独立订阅画布视口与标题字号，隔离平移缩放时的重渲染并计算工具栏防裁切位置。 */
export function CanvasSelectionToolbarHost({
    worldBounds,
    containerRef,
    ...toolbarProps
}: CanvasSelectionToolbarHostProps) {
    const viewport = useCanvasUiStore((state) => state.viewport);
    const nodeTitleFontSize = useCanvasUiStore((state) => state.nodeTitleFontSize);
    const [toolbarElement, setToolbarElement] = useState<HTMLDivElement | null>(null);
    const [metrics, setMetrics] = useState({
        containerWidth: 0,
        containerHeight: 0,
        toolbarWidth: 420,
        toolbarHeight: 40,
        navigationRight: 0,
    });

    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const measure = () => {
            const containerRect = container.getBoundingClientRect();
            const navElement = container.querySelector<HTMLElement>('[data-canvas-navigation="true"]');
            const navRect = navElement?.getBoundingClientRect();
            const navigationRight =
                navRect && navRect.width > 0 ? Math.max(0, navRect.right - containerRect.left) : 0;
            const measuredToolbarWidth = toolbarElement?.offsetWidth || toolbarElement?.getBoundingClientRect().width || 0;
            const measuredToolbarHeight = toolbarElement?.offsetHeight || toolbarElement?.getBoundingClientRect().height || 0;
            setMetrics((current) => {
                const next = {
                    containerWidth: Math.round(containerRect.width),
                    containerHeight: Math.round(containerRect.height),
                    toolbarWidth: measuredToolbarWidth > 0 ? Math.round(measuredToolbarWidth) : current.toolbarWidth,
                    toolbarHeight: measuredToolbarHeight > 0 ? Math.round(measuredToolbarHeight) : current.toolbarHeight,
                    navigationRight: Math.round(navigationRight),
                };
                if (
                    current.containerWidth === next.containerWidth &&
                    current.containerHeight === next.containerHeight &&
                    current.toolbarWidth === next.toolbarWidth &&
                    current.toolbarHeight === next.toolbarHeight &&
                    current.navigationRight === next.navigationRight
                ) {
                    return current;
                }
                return next;
            });
        };

        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(container);
        const navElement = container.querySelector<HTMLElement>('[data-canvas-navigation="true"]');
        if (navElement) observer.observe(navElement);
        if (toolbarElement) observer.observe(toolbarElement);
        return () => observer.disconnect();
    }, [containerRef, toolbarElement, toolbarProps.executableCount, toolbarProps.downloadableCount, toolbarProps.batchExecuting, toolbarProps.batchDownloading]);

    if (!worldBounds) return null;

    const position = computeSelectionToolbarPosition({
        worldBounds,
        viewport,
        containerWidth: metrics.containerWidth,
        containerHeight: metrics.containerHeight,
        toolbarWidth: metrics.toolbarWidth,
        toolbarHeight: metrics.toolbarHeight,
        nodeTitleFontSize,
        navigationRight: metrics.navigationRight,
    });

    if (!position.visible) return null;

    return (
        <div
            ref={setToolbarElement}
            data-canvas-no-zoom
            className="pointer-events-auto absolute left-0 top-0 z-[75]"
            style={{ transform: `translate3d(${position.left}px, ${position.top}px, 0)` }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <CanvasSelectionToolbar {...toolbarProps} />
        </div>
    );
}
