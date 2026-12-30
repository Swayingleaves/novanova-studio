"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { Handle, Position, useStoreApi } from "@xyflow/react";
import { Tooltip } from "antd";
import { LoaderCircle, AlertTriangle, ImageOff, Plus, VideoOff } from "lucide-react";
import { forwardRef, memo, useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type MouseEventHandler, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import { CANVAS_CONNECTION_HANDLE_FOLLOW_RANGE, CANVAS_CONNECTION_HANDLE_OFFSET, CANVAS_CONNECTION_HANDLE_SIZE, CANVAS_CONNECTION_RAIL_SIZE } from "../constants";
import type { CanvasNode } from "../types";
import { useNodeActions } from "./node-action-context";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { RequeryFailedTaskButton } from "@/features/ai-task/requery-failed-task-button";
import { modelOptionName, useEffectiveConfig } from "@/features/settings/stores/use-config-store";

/** 共享加载状态组件 */
export function NodeLoading() {
    const translate = useTranslation();
    const t = useCanvasTheme();
    return (
        <div className="flex h-full w-full items-center justify-center gap-2" style={{ color: t.node.muted }}>
            <LoaderCircle className="size-5 animate-spin" />
            <span className="text-sm">{translate("canvas.generating")}</span>
        </div>
    );
}

/** 媒体节点（图片/视频）生成中的骨架屏状态组件 */
export function NodeMediaLoading({ progress }: { progress?: number }) {
    const translate = useTranslation();
    const t = useCanvasTheme();
    const normalizedProgress = typeof progress === "number" && Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress))) : 0;
    const showProgress = normalizedProgress > 0;
    return (
        <div
            className="relative h-full min-h-0 w-full min-w-0 overflow-hidden rounded-[inherit]"
            role="status"
            aria-live="polite"
            aria-label={showProgress ? `${translate("canvas.generating")} ${normalizedProgress}%` : translate("canvas.generating")}
        >
            <div className="studio-skeleton studio-skeleton-media h-full w-full" aria-hidden="true" />
            {showProgress ? (
                <span
                    className="pointer-events-none absolute right-3 top-3 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                    style={{ background: t.node.panel, color: t.node.text, border: `1px solid ${t.node.stroke}` }}
                >
                    {normalizedProgress}%
                </span>
            ) : null}
        </div>
    );
}

/** 共享错误状态组件 */
export function NodeError({ node, onRetry }: { node: CanvasNode; onRetry?: (node: CanvasNode) => void }) {
    const translate = useTranslation();
    const actions = useNodeActions();
    const t = useCanvasTheme();
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-3 text-center" style={{ color: t.node.muted }}>
            <AlertTriangle className="size-6 text-red-400" />
            <span className="text-xs text-red-400">{node.execution.errorMessage || translate("canvas.generationFailed")}</span>
            <RequeryFailedTaskButton taskId={node.execution.taskId} onRestarted={() => actions.onResumeFailedTask?.(node)} />
            {onRetry ? (
                <button type="button" className="mt-1 rounded-full border border-red-400/40 px-3 py-0.5 text-xs text-red-400 transition hover:bg-red-400/10" onClick={() => onRetry(node)}>
                    {translate("canvas.retry")}</button>
            ) : null}
        </div>
    );
}

/**
 * 媒体失效占位。
 * <p>
 * 图片或视频已经加载不出来时，用默认图标替换原始内容。
 */
export function NodeMediaUnavailable({ kind, compact = false, temporary = false, onRetry }: { kind: "image" | "video"; compact?: boolean; temporary?: boolean; onRetry?: () => void }) {
    const translate = useTranslation();
    const t = useCanvasTheme();
    const Icon = kind === "image" ? ImageOff : VideoOff;
    const label = temporary
        ? translate(kind === "image" ? "storage.temporaryLinkExpiredImage" : "storage.temporaryLinkExpiredVideo")
        : kind === "image"
          ? translate("canvas.failedToLoadImage")
          : translate("canvas.failedToLoadVideo");
    if (compact) {
        return (
            <span role="img" aria-label={label} title={label} className="grid h-full w-full place-items-center" style={{ color: t.node.placeholder }}>
                <Icon className="size-4 opacity-70" aria-hidden="true" />
            </span>
        );
    }
    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-4 text-center text-sm" style={{ color: t.node.placeholder }}>
            <Icon className="size-7 opacity-60" aria-hidden="true" />
            <span>{label}</span>
            {temporary ? <span className="max-w-[260px] text-[11px] opacity-80">{translate("storage.temporaryLinkExpiredHint")}</span> : null}
            {onRetry ? (
                <button
                    type="button"
                    data-canvas-no-zoom
                    className="nodrag nopan mt-1.5 rounded-full border px-3 py-1 text-xs! transition hover:opacity-90"
                    style={{ borderColor: t.node.stroke, color: t.node.text, background: t.node.panel }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                        event.stopPropagation();
                        onRetry();
                    }}
                >
                    {translate("canvas.retry")}
                </button>
            ) : null}
        </div>
    );
}

/** 未上传云存储的临时外链角标（置于右上角，避免与左上角水印及底部控制栏重叠）。 */
export function TemporaryMediaBadge({ className = "" }: { className?: string }) {
    const translate = useTranslation();
    return (
        <Tooltip title={translate("storage.temporaryLinkTooltip")}>
            <span
                data-canvas-no-zoom
                className={`nodrag nopan absolute right-2 top-2 z-20 inline-flex max-w-[calc(100%-16px)] select-none items-center gap-1 rounded-full border border-amber-400/70 bg-amber-950/90 px-2 py-0.5 text-[10px]! font-medium leading-4 text-amber-100 ${className}`}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
            >
                <AlertTriangle className="size-3 shrink-0 text-amber-300" aria-hidden="true" />
                <span className="truncate">{translate("storage.temporaryLinkBadge")}</span>
            </span>
        </Tooltip>
    );
}


/** 节点默认最小尺寸 */
export const NODE_MIN_WIDTH = 220;
export const NODE_MIN_HEIGHT = 160;

export const selectionBlue = "#8b5cf6";

type CanvasNodeTitleProps = {
    nodeId: string;
    title: string;
    defaultTitle: string;
    onTitleChange?: (nodeId: string, title: string) => void;
};

/** 画布节点名称，默认常显，悬停后切换为可编辑输入框。 */
export const CanvasNodeTitle = memo(function CanvasNodeTitle({ nodeId, title, defaultTitle, onTitleChange }: CanvasNodeTitleProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const fontSize = useCanvasUiStore((state) => state.nodeTitleFontSize);
    const adjustFontSize = useCanvasUiStore((state) => state.adjustNodeTitleFontSize);
    const inputRef = useRef<HTMLInputElement>(null);
    const cancelRef = useRef(false);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(title || defaultTitle);
    const lineHeight = Math.round(fontSize * 1.4);

    useEffect(() => {
        if (!editing) setDraft(title || defaultTitle);
    }, [defaultTitle, editing, title]);

    useEffect(() => {
        if (!editing) cancelRef.current = false;
    }, [editing]);

    useEffect(() => {
        if (!editing) return;
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [editing]);

    const cancel = useCallback(() => {
        cancelRef.current = true;
        setDraft(title || defaultTitle);
        setEditing(false);
    }, [defaultTitle, title]);

    const save = useCallback(() => {
        const nextTitle = draft.trim() || title.trim() || defaultTitle;
        onTitleChange?.(nodeId, nextTitle);
        setDraft(nextTitle);
        setEditing(false);
    }, [defaultTitle, draft, nodeId, onTitleChange, title]);

    const stopCanvasEvent = (event: MouseEvent | PointerEvent | WheelEvent) => {
        event.stopPropagation();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            cancel();
        } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            save();
        }
    };

    return (
        <div
            className="group nodrag nopan nowheel pointer-events-auto absolute left-0 top-0 z-[65] flex max-w-full items-center gap-1"
            data-canvas-no-zoom
            data-canvas-node-title
            style={{ transform: "translateY(calc(-100% - 8px))" }}
            onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setEditing(true);
            }}
            onMouseDown={stopCanvasEvent}
            onPointerDown={stopCanvasEvent}
            onWheel={(event) => {
                event.stopPropagation();
                if (event.ctrlKey || event.metaKey) {
                    event.preventDefault();
                    adjustFontSize(event.deltaY < 0 ? 2 : -2);
                }
            }}
        >
            {editing ? (
                <input
                    ref={inputRef}
                    value={draft}
                    aria-label={translate("canvas.nodeName")}
                    className="nodrag nopan nowheel min-w-32 max-w-full rounded-md border px-2 py-0.5 font-medium outline-none transition-colors focus-visible:ring-2 motion-reduce:transition-none"
                    style={{ background: theme.node.panel, borderColor: theme.node.activeStroke, color: theme.node.text, outlineColor: theme.node.activeStroke, fontSize, lineHeight: `${lineHeight}px` }}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={() => {
                        if (cancelRef.current) {
                            cancelRef.current = false;
                            return;
                        }
                        save();
                    }}
                    onKeyDown={handleKeyDown}
                    onMouseDown={stopCanvasEvent}
                    onPointerDown={stopCanvasEvent}
                    onWheel={stopCanvasEvent}
                />
            ) : (
                <span
                    className="block min-w-0 cursor-text truncate px-1 py-1 font-medium"
                    title={translate("canvas.doubleClickToRenameNode", { value0: title || defaultTitle })}
                    style={{ color: theme.node.text, textShadow: "0 1px 3px rgba(0,0,0,.55)", fontSize, lineHeight: `${lineHeight}px` }}
                >
                    {title || defaultTitle}
                </span>
            )}
            <span
                className="absolute left-full top-0 ml-1 inline-flex items-center gap-0.5 rounded-md border px-0.5 py-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100"
                style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}
                onDoubleClick={(event) => event.stopPropagation()}
            >
                <button
                    type="button"
                    aria-label="缩小节点标题字体"
                    title={`缩小标题字体 (${fontSize}px)`}
                    disabled={fontSize <= 10}
                    className="inline-flex h-6 items-center justify-center rounded px-1.5 text-sm! font-medium opacity-75 transition hover:opacity-100 disabled:opacity-25"
                    style={{ color: theme.node.text }}
                    onClick={() => adjustFontSize(-2)}
                >
                    A-
                </button>
                <button
                    type="button"
                    aria-label="放大节点标题字体"
                    title={`放大标题字体 (${fontSize}px)`}
                    disabled={fontSize >= 36}
                    className="inline-flex h-6 items-center justify-center rounded px-1.5 text-sm! font-medium opacity-75 transition hover:opacity-100 disabled:opacity-25"
                    style={{ color: theme.node.text }}
                    onClick={() => adjustFontSize(2)}
                >
                    A+
                </button>
            </span>
        </div>
    );
});

type CanvasNodeGenerationMetaProps = {
    selected?: boolean;
    model?: string;
    resolution?: string;
    size?: string;
};

/** 选中图片或视频节点时，在节点右上角展示生成该内容时使用的模型、分辨率与比例。 */
export const CanvasNodeGenerationMeta = memo(function CanvasNodeGenerationMeta({ selected, model, resolution, size }: CanvasNodeGenerationMetaProps) {
    if (!selected) return null;
    return <CanvasNodeGenerationMetaContent model={model} resolution={resolution} size={size} />;
});

function CanvasNodeGenerationMetaContent({ model, resolution, size }: Omit<CanvasNodeGenerationMetaProps, "selected">) {
    const theme = useCanvasTheme();
    const config = useEffectiveConfig();
    const trimmedModel = model?.trim() || "";
    const modelName = trimmedModel ? config.modelDisplayNames?.[trimmedModel] || modelOptionName(trimmedModel) : "";
    const parts = [modelName, resolution?.trim() || "", size?.trim() || ""].filter(Boolean);
    if (!parts.length) return null;

    return (
        <div
            className="pointer-events-none absolute right-2.5 top-2.5 z-[30] flex max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-full border px-3 py-1 text-[15px] font-medium"
            style={{
                background: `${theme.node.panel}eb`,
                borderColor: theme.node.stroke,
                color: theme.node.text,
            }}
            title={parts.join(" · ")}
        >
            <span className="truncate">{parts.join(" · ")}</span>
        </div>
    );
}

const connectionHandlePositions = [Position.Left, Position.Right] as const;
const connectionHandleIds: Record<(typeof connectionHandlePositions)[number], string> = {
    [Position.Left]: "left",
    [Position.Right]: "right",
};

/**
 * 画布节点左右两侧通用连接点。
 * <p>
 * 配合 React Flow 的 Loose 连接模式，每侧都可以发起或接收连线。
 *
 * @return React.ReactElement 节点连接点元素
 */
export const CanvasConnectionHandles = memo(function CanvasConnectionHandles() {
    const theme = useCanvasTheme();
    // 通过 storeApi 在事件内按需读取 zoom，避免缩放时全部节点的连接点重渲染。
    const store = useStoreApi();
    const leftVisualRef = useRef<HTMLSpanElement>(null);
    const rightVisualRef = useRef<HTMLSpanElement>(null);

    const visualRef = (position: Position) => (position === Position.Left ? leftVisualRef : rightVisualRef);

    const resetVisual = (position: Position) => {
        const element = visualRef(position).current;
        if (element) element.style.transform = "translate(0px, 0px) scale(1)";
    };

    // 热区内以手柄中心为原点小幅跟手：参考 open-ai-canvas 的做法，视觉圆点浮动，
    // 真正的连线锚点始终固定在热区中心，因此不需要重算边的端点。
    const followPointer = (event: PointerEvent<HTMLDivElement>, position: Position) => {
        const element = visualRef(position).current;
        if (!element) return;
        const zoom = store.getState().transform[2];
        const inverseScale = 1 / Math.max(zoom, 0.05);
        const bounds = event.currentTarget.getBoundingClientRect();
        const deltaX = event.clientX - (bounds.left + bounds.width / 2);
        const deltaY = event.clientY - (bounds.top + bounds.height / 2);
        const limit = CANVAS_CONNECTION_HANDLE_FOLLOW_RANGE;
        const offsetX = Math.max(-limit, Math.min(limit, deltaX)) * inverseScale;
        const offsetY = Math.max(-limit, Math.min(limit, deltaY)) * inverseScale;
        const focus = 1 + Math.max(0, 1 - Math.hypot(deltaX, deltaY) / limit) * 0.08;
        element.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${focus})`;
    };

    return (
        <>
            {connectionHandlePositions.map((position) => (
                <Handle
                    key={position}
                    id={connectionHandleIds[position]}
                    type="source"
                    position={position}
                    className="!opacity-0 transition-opacity duration-150 group-hover:!opacity-100 hover:!opacity-100 focus-visible:!opacity-100 motion-reduce:transition-none"
                    style={{
                        width: CANVAS_CONNECTION_RAIL_SIZE,
                        height: CANVAS_CONNECTION_RAIL_SIZE,
                        border: 0,
                        background: "transparent",
                        cursor: "crosshair",
                        ...(position === Position.Left ? { marginLeft: -CANVAS_CONNECTION_HANDLE_OFFSET } : { marginRight: -CANVAS_CONNECTION_HANDLE_OFFSET }),
                    }}
                    onPointerEnter={(event) => followPointer(event, position)}
                    onPointerMove={(event) => followPointer(event, position)}
                    onPointerLeave={() => resetVisual(position)}
                >
                    <span
                        ref={visualRef(position)}
                        className="canvas-connection-handle-visual pointer-events-none absolute left-1/2 top-1/2 flex items-center justify-center rounded-full border-2"
                        style={{
                            width: CANVAS_CONNECTION_HANDLE_SIZE,
                            height: CANVAS_CONNECTION_HANDLE_SIZE,
                            marginLeft: -CANVAS_CONNECTION_HANDLE_SIZE / 2,
                            marginTop: -CANVAS_CONNECTION_HANDLE_SIZE / 2,
                            background: theme.node.panel,
                            borderColor: theme.node.activeStroke,
                            color: theme.node.activeStroke,
                            transition: "transform 90ms ease-out",
                        }}
                    >
                        <Plus className="size-3" strokeWidth={2.4} aria-hidden="true" />
                    </span>
                </Handle>
            ))}
        </>
    );
});

/**
 * React Flow 节点的 hover 热区，用于恢复页面级节点快捷工具栏。
 */
type NodeHoverSurfaceProps = {
    nodeId: string;
    className?: string;
    style?: CSSProperties;
    onMouseEnter?: MouseEventHandler<HTMLDivElement>;
    onMouseLeave?: MouseEventHandler<HTMLDivElement>;
    children: ReactNode;
};

export const NodeHoverSurface = forwardRef<HTMLDivElement, NodeHoverSurfaceProps>(function NodeHoverSurface({ nodeId, className, style, onMouseEnter, onMouseLeave, children }, ref) {
    const translate = useTranslation();
    const actions = useNodeActions();
    const theme = useCanvasTheme();
    const uploading = useCanvasUiStore((state) => state.uploadingNodeIds.has(nodeId));

    return (
        <div
            ref={ref}
            className={`group ${className ?? ""}`}
            style={style}
            aria-busy={uploading}
            onMouseEnter={(event) => {
                actions.onKeepToolbar?.(nodeId);
                onMouseEnter?.(event);
            }}
            onMouseLeave={(event) => {
                actions.onHideToolbar?.();
                onMouseLeave?.(event);
            }}
        >
            {children}
            {uploading ? (
                <div
                    role="status"
                    className="nodrag nopan absolute inset-0 z-[60] flex items-center justify-center gap-2 rounded-[inherit]"
                    style={{ background: theme.node.fill, color: theme.node.muted }}
                    onPointerDown={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    <span className="text-sm">{translate("canvas.uploading_ce1c9d")}</span>
                </div>
            ) : null}
        </div>
    );
});
