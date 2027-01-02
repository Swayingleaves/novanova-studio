"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { useEffect, useRef, useState, type ReactNode } from "react";
import { AudioLines, BookOpenText, ChevronRight, Clapperboard, GripVertical, ImageIcon, List, LoaderCircle, Plus, Video } from "lucide-react";
import { listSkills, type SkillOption } from "@/services/api/server-content";

import type { CanvasTheme, CanvasBackgroundMode } from "@/shared/lib/canvas-theme";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { BrandLoader } from "@/shared/components/brand-loader";
import { readCanvasLastUsedGenerationSettings } from "../services/canvas-last-used-generation-settings";
import { formatGroupedGenerationStyleMessage } from "@/features/generation/lib/style-command";
import { createAssetCardNode, createAudioNode, createBackgroundNode, createDirectorDeskNode, createImageNode, createStoryboardNode, createTextNode, createVideoCompositionNode, createVideoNode, getCanvasNodeTemplate } from "../constants";
import { isBackgroundNode, isImageNode, isStoryboardNode, isTextNode, isVideoCompositionNode, isVideoNode, type CanvasNodeAttributes } from "../domain/canvas-node";
import { applyCanvasNodeConfig } from "../domain/canvas-page-node";
import {
    type CanvasAssistantMessage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNode,
    type CanvasNodeKind,
    type ConnectionHandle,
    type CanvasPoint,
    type CanvasViewTransform,
} from "../types";

export type CanvasClipboard = {
    nodes: CanvasNode[];
    connections: CanvasConnection[];
};

export type PendingConnectionCreate = {
    connection: ConnectionHandle;
    position: CanvasPoint;
    menuPosition?: CanvasPoint;
    /** 多选批量创建时的全部来源节点。 */
    sourceNodeIds?: string[];
    /** 从选区圆点开始拖动的位置，使用画布容器的屏幕坐标。 */
    startScreenPoint?: CanvasPoint;
};

export type PendingConnectionCreateNodeType = CanvasNodeKind;

export type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

export type EdgeDeletePopover = {
    connectionId: string;
    x: number;
    y: number;
};

export type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

const CONNECTION_CREATE_MENU_WIDTH = 300;
const CONNECTION_CREATE_MENU_HEIGHT = 400;
const AGENT_HISTORY_MESSAGE_LIMIT = 12;

export function createCanvasNode(kind: CanvasNodeKind, position: CanvasPoint, attributes?: CanvasNodeAttributes, defaultSize?: string): CanvasNode {
    const frameSize = getCanvasNodeTemplate(kind);
    const input = {
        id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        position: {
            x: position.x - frameSize.width / 2,
            y: position.y - frameSize.height / 2,
        },
    };
    const node = kind === "audio" ? createAudioNode(input) : kind === "image"
        ? createImageNode(input)
        : kind === "video"
            ? createVideoNode(input)
            : kind === "storyboard"
                ? createStoryboardNode(input)
                : kind === "videoComposition"
                    ? createVideoCompositionNode(input)
                    : kind === "directorDesk"
                        ? createDirectorDeskNode(input)
                        : kind === "background"
                            ? createBackgroundNode(input)
                            : kind === "assetCard"
                                ? createAssetCardNode(input)
                                : createTextNode(input);
    return applyCanvasNodeConfig(node, { ...readCanvasLastUsedGenerationSettings(kind), ...attributes }, defaultSize);
}

export function buildAgentChatHistory(messages: CanvasAssistantMessage[]) {
    return messages
        .flatMap((item) => {
            if (item.role !== "user" && item.role !== "assistant") return [];
            const text = item.text.trim();
            if (!text) return [];
            const styleText = item.generationStyles?.length ? formatGroupedGenerationStyleMessage("", item.generationStyles).trim() : "";
            const withStyles = styleText ? `${styleText}\n${text}` : text;
            if (item.role === "assistant" || !item.references?.length) {
                return [{ role: item.role, text: withStyles }];
            }
            const references = item.references.map((reference) => `- ${reference.title}：${reference.text || ""}`).join("\n");
            return [{ role: item.role, text: translate("canvas.selectedNodes", { value0: withStyles, value1: references }) }];
        })
        .slice(-AGENT_HISTORY_MESSAGE_LIMIT);
}

export function CanvasLoadingShell() {
    const translate = useTranslation();
    const theme = useCanvasTheme();

    return (
        <main className="relative h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.backgroundGradient, color: theme.node.faint }}>
            <div
                className="absolute inset-0 opacity-60"
                style={{
                    backgroundImage: `radial-gradient(circle, ${theme.canvas.dot} 1px, transparent 1px)`,
                    backgroundSize: "28px 28px",
                }}
            />

            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-6">
                <BrandLoader size="lg" label={translate("canvas.loadingCanvas")} />
            </div>

            <div className="absolute bottom-5 left-1/2 z-50 flex h-11 -translate-x-1/2 items-center gap-0.5 rounded-lg px-1" style={{ background: theme.toolbar.panel }} aria-hidden="true">
                {Array.from({ length: 9 }).map((_, index) => (
                    <div key={index} className="size-9 rounded-md bg-current opacity-10" />
                ))}
            </div>

            <div className="absolute bottom-24 left-6 z-50 h-40 w-[240px] rounded-lg border shadow-xl backdrop-blur-sm" style={{ background: theme.node.panel, borderColor: theme.node.stroke }} aria-hidden="true">
                <div className="absolute left-7 top-7 h-5 w-12 rounded-sm bg-current opacity-10" />
                <div className="absolute left-28 top-16 h-6 w-16 rounded-sm bg-current opacity-10" />
                <div className="absolute bottom-7 left-16 h-8 w-20 rounded-sm bg-current opacity-10" />
                <div className="absolute inset-5 rounded border border-current opacity-15" />
            </div>

            <div className="absolute bottom-5 left-5 z-50 flex h-11 w-[260px] items-center gap-2 rounded-lg px-1" style={{ background: theme.toolbar.panel }} aria-hidden="true">
                <div className="size-8 rounded-md bg-current opacity-10" />
                <div className="size-8 rounded-md bg-current opacity-10" />
                <div className="h-1 flex-1 rounded-full bg-current opacity-10" />
                <div className="h-4 w-10 rounded bg-current opacity-10" />
                <div className="size-8 rounded-md bg-current opacity-10" />
            </div>
        </main>
    );
}

/** 画布为空时展示居中极简引导提示，不拦截拖拽、缩放或右键操作。 */
export function CanvasEmptyHint() {
    const translate = useTranslation();
    const theme = useCanvasTheme();

    return (
        <div className="pointer-events-none absolute inset-0 z-10 flex select-none items-center justify-center px-6">
            <div className="flex max-w-md flex-col items-center text-center">
                <div
                    className="grid size-14 place-items-center rounded-full border border-dashed"
                    style={{
                        borderColor: theme.node.stroke,
                        background: theme.node.fill,
                        color: theme.node.muted,
                    }}
                >
                    <Plus className="size-5" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <p className="mt-3.5 text-sm font-medium" style={{ color: theme.node.muted }}>
                    {translate("canvas.emptyCanvasHintTitle")}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed" style={{ color: theme.node.faint }}>
                    {translate("canvas.emptyCanvasHintDescription")}
                </p>
            </div>
        </div>
    );
}

export function ConnectionCreateMenu({
    pending,
    sourceNode,
    sourceNodes,
    onPositionChange,
    onCreate,
    onCreateSettingGraph,
    onClose,
}: {
    pending: PendingConnectionCreate;
    sourceNode: CanvasNode | null;
    sourceNodes?: CanvasNode[];
    onPositionChange: (position: CanvasPoint) => void;
    onCreate: (type: PendingConnectionCreateNodeType) => void;
    onCreateSettingGraph: (skill: SkillOption) => void;
    onClose: () => void;
}) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const menuRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ pointerId: number; startX: number; startY: number; position: CanvasPoint } | null>(null);
    const menuPosition = pending.menuPosition ?? pending.position;
    const allSourceNodes = sourceNodes?.length ? sourceNodes : sourceNode ? [sourceNode] : [];
    const allSourcesAreImages = allSourceNodes.length > 0 && allSourceNodes.every(isImageNode);
    const allSourcesAreVideos = allSourceNodes.length > 0 && allSourceNodes.every(isVideoNode);
    const allSourcesAreTexts = allSourceNodes.length > 0 && allSourceNodes.every(isTextNode);

    /** 将菜单限制在画布可见区域，保留标题栏可操作。 */
    const moveMenu = (x: number, y: number) => {
        const menu = menuRef.current;
        const container = menu?.offsetParent;
        if (!menu || !(container instanceof HTMLElement)) return;
        onPositionChange({
            x: Math.max(0, Math.min(x, container.clientWidth - menu.offsetWidth)),
            y: Math.max(0, Math.min(y, container.clientHeight - menu.offsetHeight)),
        });
    };

    // 首次渲染后把菜单拉回可见区域，避免在画布边缘释放时菜单被裁掉。
    const positionedRef = useRef(false);
    useEffect(() => {
        if (positionedRef.current) return;
        positionedRef.current = true;
        moveMenu(menuPosition.x, menuPosition.y);
    });

    return (
        <div
            ref={menuRef}
            className="absolute z-[120] rounded-[18px] border p-3 shadow-2xl"
            data-connection-create-menu
            style={{
                left: menuPosition.x,
                top: menuPosition.y,
                width: CONNECTION_CREATE_MENU_WIDTH,
                background: theme.node.panel,
                borderColor: theme.node.stroke,
                color: theme.node.text,
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between px-1">
                <button
                    type="button"
                    className="flex min-h-7 flex-1 cursor-grab touch-none select-none items-center gap-1.5 rounded text-left text-sm font-medium active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                    style={{ color: theme.node.muted }}
                    aria-label={translate("canvas.moveReferenceGenerationPanel")}
                    title={translate("canvas.dragToMovePanel")}
                    onPointerDown={(event) => {
                        if (event.button !== 0 || !event.isPrimary) return;
                        event.preventDefault();
                        event.stopPropagation();
                        dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, position: menuPosition };
                        event.currentTarget.setPointerCapture(event.pointerId);
                    }}
                    onPointerMove={(event) => {
                        const drag = dragRef.current;
                        if (!drag || drag.pointerId !== event.pointerId) return;
                        event.stopPropagation();
                        moveMenu(drag.position.x + event.clientX - drag.startX, drag.position.y + event.clientY - drag.startY);
                    }}
                    onPointerUp={(event) => {
                        if (dragRef.current?.pointerId !== event.pointerId) return;
                        dragRef.current = null;
                        event.currentTarget.releasePointerCapture(event.pointerId);
                    }}
                    onPointerCancel={() => { dragRef.current = null; }}
                    onLostPointerCapture={() => { dragRef.current = null; }}
                    onKeyDown={(event) => {
                        const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
                        if (!direction) return;
                        event.preventDefault();
                        event.stopPropagation();
                        moveMenu(menuPosition.x + direction[0] * 10, menuPosition.y + direction[1] * 10);
                    }}
                >
                    <GripVertical className="size-4 shrink-0" aria-hidden="true" />
                    {allSourceNodes.length > 1
                        ? allSourcesAreImages
                            ? translate("canvas.referenceSelectedImageNodes", { value0: allSourceNodes.length })
                            : translate("canvas.referenceSelectedNodes", { value0: allSourceNodes.length })
                        : translate("canvas.generateFromThisNode")}</button>
                <button type="button" className="grid size-7 place-items-center rounded-lg text-base opacity-55 transition hover:bg-black/5 hover:opacity-100" onClick={onClose} aria-label={translate("canvas.close")}>
                    ×
                </button>
            </div>
            <div className="grid gap-1">
                <ConnectionCreateOption theme={theme} icon={<List className="size-5" />} title={translate("canvas.textGeneration")} description={translate("canvas.scriptsAdCopyBrandCopy")} onClick={() => onCreate("text")} />
                <ConnectionCreateOption theme={theme} icon={<ImageIcon className="size-5" />} title={translate("canvas.imageGeneration")} onClick={() => onCreate("image")} />
                <ConnectionCreateOption theme={theme} icon={<Video className="size-5" />} title={translate("canvas.videoGeneration")} onClick={() => onCreate("video")} />
                <ConnectionCreateOption theme={theme} icon={<AudioLines className="size-5" />} title="音频生成" onClick={() => onCreate("audio")} />
                <ConnectionCreateSettingGraphOption theme={theme} sourceNode={sourceNode} sourceNodes={allSourceNodes} onSelect={onCreateSettingGraph} />
                <ConnectionCreateOption
                    theme={theme}
                    icon={<Clapperboard className="size-5" />}
                    title={translate("canvas.composeVideo")}
                    description={allSourcesAreVideos ? translate("canvas.joinVideosInDragOrder") : translate("canvas.videoNodesOnly")}
                    disabled={!allSourcesAreVideos}
                    disabledReason={translate("canvas.videoNodesOnly")}
                    onClick={() => onCreate("videoComposition")}
                />
                {allSourcesAreTexts ? <ConnectionCreateOption theme={theme} icon={<Clapperboard className="size-5" />} title={translate("canvas.storyboardScript")} description={translate("canvas.generateShotsAndAssetsFromAScript")} onClick={() => onCreate("storyboard")} /> : null}
            </div>
        </div>
    );
}

function ConnectionCreateSettingGraphOption({
    theme,
    sourceNode,
    sourceNodes,
    onSelect,
}: {
    theme: CanvasTheme;
    sourceNode: CanvasNode | null;
    sourceNodes?: CanvasNode[];
    onSelect: (skill: SkillOption) => void;
}) {
    const translate = useTranslation();
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [skills, setSkills] = useState<SkillOption[]>([]);
    const [error, setError] = useState<string | null>(null);
    const availableSources = sourceNodes?.length ? sourceNodes : sourceNode ? [sourceNode] : [];
    const available = availableSources.length > 0 && availableSources.every((node) => isTextNode(node) || isImageNode(node));
    const unsupportedSource = availableSources.find((node) => !isTextNode(node) && !isImageNode(node)) ?? sourceNode;
    const disabledReason = availableSources.length > 1
        ? translate("canvas.referenceSheetsSupportTextAndImageNodes")
        : unsupportedSource
            ? settingGraphDisabledReason(unsupportedSource)
            : translate("canvas.referenceSheetsSupportTextAndImageNodes");
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const skillButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [highlightedIndex, setHighlightedIndex] = useState(0);

    useEffect(() => {
        if (open && skills.length > 0) skillButtonRefs.current[highlightedIndex]?.focus();
    }, [highlightedIndex, open, skills.length]);

    const load = async () => {
        if (!available || loading || skills.length) return;
        setLoading(true);
        setError(null);
        try {
            const response = await listSkills("canvasSettingGraph");
            setSkills(response.skills);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : translate("canvas.failedToLoadReferenceSheetSkills"));
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="relative" onMouseLeave={() => setOpen(false)}>
            <button
                type="button"
                ref={menuButtonRef}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={open}
                disabled={!available}
                className="flex h-16 w-full items-center gap-3 rounded-2xl px-3 text-left transition disabled:cursor-not-allowed"
                style={{ color: theme.node.text, opacity: available ? 1 : 0.45, background: open ? theme.node.fill : "transparent" }}
                title={available ? translate("canvas.referenceSheet_649580") : disabledReason}
                onMouseEnter={() => {
                    setOpen(true);
                    void load();
                }}
                onFocus={() => {
                    setOpen(true);
                    void load();
                }}
                onClick={() => {
                    setOpen((value) => !value);
                    void load();
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        setOpen(false);
                    } else if (event.key === "ArrowRight" || event.key === "Enter") {
                        event.preventDefault();
                        setOpen(true);
                        void load();
                        window.setTimeout(() => skillButtonRefs.current[0]?.focus(), 0);
                    }
                }}
            >
                <span className="grid size-11 shrink-0 place-items-center rounded-xl" style={{ background: theme.node.fill, color: theme.node.muted }}>
                    <BookOpenText className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-base font-semibold leading-5">{translate("canvas.referenceSheet_649580")}</span>
                    <span className="mt-1 block truncate text-sm" style={{ color: theme.node.muted }}>
                        {translate("canvas.characterAndSceneReference")}</span>
                </span>
                <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
            </button>
            {open && available ? (
                <div
                    role="menu"
                    aria-label={translate("canvas.referenceSheetType")}
                    className="absolute left-full top-0 z-[130] min-w-56 rounded-2xl border p-2 shadow-2xl"
                    style={{ background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    {loading ? (
                        <div className="flex h-24 items-center justify-center gap-2 text-xs" style={{ color: theme.node.muted }}>
                            <LoaderCircle className="size-4 animate-spin" />
                            {translate("canvas.loadingReferenceSheetSkills")}</div>
                    ) : error ? (
                        <div className="px-3 py-4 text-xs" style={{ color: theme.node.muted }}>{error}</div>
                    ) : skills.length ? skills.map((skill, index) => (
                        <button
                            key={skill.id}
                            ref={(element) => { skillButtonRefs.current[index] = element; }}
                            type="button"
                            role="menuitem"
                            className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm transition hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2"
                            style={{ color: theme.node.text }}
                            onFocus={() => setHighlightedIndex(index)}
                            aria-current={highlightedIndex === index ? "true" : undefined}
                            onClick={() => onSelect(skill)}
                            onKeyDown={(event) => {
                                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                                    event.preventDefault();
                                    const next = event.key === "ArrowDown" ? Math.min(index + 1, skills.length - 1) : Math.max(index - 1, 0);
                                    setHighlightedIndex(next);
                                    skillButtonRefs.current[next]?.focus();
                                } else if (event.key === "ArrowLeft" || event.key === "Escape") {
                                    event.preventDefault();
                                    setOpen(false);
                                    menuButtonRef.current?.focus();
                                }
                            }}
                        >
                            <span className="min-w-0 truncate">{skill.name}</span>
                        </button>
                    )) : <div className="px-3 py-4 text-xs" style={{ color: theme.node.muted }}>{translate("canvas.noReferenceSheetSkills")}</div>}
                </div>
            ) : null}
        </div>
    );
}

function ConnectionCreateOption({
    theme,
    icon,
    title,
    description,
    onClick,
    disabled = false,
    disabledReason,
}: {
    theme: CanvasTheme;
    icon: ReactNode;
    title: string;
    description?: string;
    onClick?: () => void;
    disabled?: boolean;
    disabledReason?: string;
}) {
    return (
        <button
            type="button"
            className="flex h-16 w-full items-center gap-3 rounded-2xl px-3 text-left transition disabled:cursor-not-allowed"
            style={{ color: theme.node.text, opacity: disabled ? 0.45 : 1 }}
            disabled={disabled}
            title={disabled ? disabledReason : title}
            onClick={onClick}
            onMouseEnter={(event) => {
                if (!disabled) event.currentTarget.style.background = theme.node.fill;
            }}
            onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}
        >
            <span className="grid size-11 shrink-0 place-items-center rounded-xl" style={{ background: theme.node.fill, color: theme.node.muted }}>
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-base font-semibold leading-5">{title}</span>
                {description ? (
                    <span className="mt-1 block truncate text-sm" style={{ color: theme.node.muted }}>
                        {description}
                    </span>
                ) : null}
            </span>
        </button>
    );
}

function settingGraphDisabledReason(sourceNode: CanvasNode): string {
    if (isTextNode(sourceNode) || isImageNode(sourceNode)) return "";
    if (isVideoNode(sourceNode)) return translate("canvas.videoNodesDoNotSupportReferenceSheets");
    if (isStoryboardNode(sourceNode)) return translate("canvas.storyboardNodesDoNotSupportReferenceSheets");
    if (isBackgroundNode(sourceNode)) return translate("canvas.backgroundNodesDoNotSupportReferenceSheets");
    if (isVideoCompositionNode(sourceNode)) return translate("canvas.compositionNodesDoNotSupportReferenceSheets");
    return translate("canvas.thisNodeDoesNotSupportReferenceSheets");
}

export function PendingConnectionLine({
    pending,
    nodes,
    viewport: viewportProp,
}: {
    pending: PendingConnectionCreate;
    nodes: CanvasNode[];
    viewport?: CanvasViewTransform;
}) {
    const theme = useCanvasTheme();
    const storeViewport = useCanvasUiStore((state) => state.viewport);
    const viewport = viewportProp ?? storeViewport;
    const sourceNode = nodes.find((node) => node.id === pending.connection.nodeId);
    if (!sourceNode && !pending.startScreenPoint) return null;

    const sourceWorldX = sourceNode
        ? (pending.connection.handleType === "source" ? sourceNode.frame.position.x + sourceNode.frame.width : sourceNode.frame.position.x)
        : 0;
    const sourceWorldY = sourceNode ? sourceNode.frame.position.y + sourceNode.frame.height / 2 : 0;
    const startX = pending.startScreenPoint?.x ?? viewport.x + sourceWorldX * viewport.k;
    const startY = pending.startScreenPoint?.y ?? viewport.y + sourceWorldY * viewport.k;
    const menuLeft = pending.menuPosition?.x ?? pending.position.x;
    const menuTop = pending.menuPosition?.y ?? pending.position.y;
    const menuRight = menuLeft + CONNECTION_CREATE_MENU_WIDTH;
    const menuAnchorPadding = 18;
    const endX = startX <= menuLeft + CONNECTION_CREATE_MENU_WIDTH / 2 ? menuLeft : menuRight;
    const endY = Math.min(Math.max(startY, menuTop + menuAnchorPadding), menuTop + CONNECTION_CREATE_MENU_HEIGHT - menuAnchorPadding);
    const direction = endX >= startX ? 1 : -1;
    const distance = Math.abs(endX - startX);
    const curvature = Math.max(distance * 0.45, 56);
    const pathD = `M ${startX} ${startY} C ${startX + curvature * direction} ${startY}, ${endX - curvature * direction} ${endY}, ${endX} ${endY}`;

    return (
        <svg className="pointer-events-none absolute inset-0 z-[119] h-full w-full overflow-visible" aria-hidden="true">
            <path d={pathD} stroke={theme.node.muted} strokeWidth="2.5" strokeDasharray="6 6" strokeLinecap="round" fill="none" opacity="0.9" />
        </svg>
    );
}

export function isHiddenBatchChild(
    node: CanvasNode,
    nodes: CanvasNode[],
    collapsingBatchIds?: Set<string>,
    nodeById?: ReadonlyMap<string, CanvasNode>,
) {
    const rootId = isImageNode(node) ? node.grouping.rootId : undefined;
    if (!rootId) return false;
    const root = nodeById ? nodeById.get(rootId) : nodes.find((item) => item.id === rootId);
    if (root && collapsingBatchIds?.has(rootId)) return false;
    return Boolean(root && isImageNode(root) && !root.grouping.expanded);
}

export function isHiddenBatchConnectionEndpoint(node: CanvasNode, nodes: CanvasNode[]) {
    const rootId = isImageNode(node) ? node.grouping.rootId : undefined;
    if (!rootId) return false;
    const root = nodes.find((item) => item.id === rootId);
    return Boolean(root && isImageNode(root) && !root.grouping.expanded);
}
