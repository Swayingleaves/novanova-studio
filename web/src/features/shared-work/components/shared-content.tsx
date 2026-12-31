"use client";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, Handle, Position, ReactFlow, type Node, type NodeProps, type NodeTypes, type Viewport } from "@xyflow/react";
import { Image, Tag } from "antd";
import { AudioLines, Image as ImageIcon, Video, X } from "lucide-react";
import { canvasThemes, type CanvasTheme } from "@/shared/lib/canvas-theme";
import { isDarkResolvedTheme } from "@/shared/lib/theme-preference";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import type { CanvasNode } from "@/features/canvas/types";
import { buildNodeGenerationReferences, buildNodeMentionReferences, type CanvasResourceReference } from "@/features/canvas/utils/canvas-resource-references";
import { audioReferenceIdentityKeys } from "@/features/canvas/utils/audio-references";
import type { SharedSnapshot } from "@/services/api/shared-work";
import "@xyflow/react/dist/style.css";

/** 只挂载展示组件，不连接画布编辑状态、运行器和自动保存器。 */
export function SharedContent({ snapshot }: { snapshot: SharedSnapshot }) {
    return <div className="space-y-4">
        {snapshot.kind === "canvas" && snapshot.scene ? <SharedCanvasViewer snapshot={snapshot} /> : snapshot.media ? <MediaContent kind={snapshot.kind} source={snapshot.media.source} /> : null}
        {snapshot.generation ? <section className="rounded-lg border border-[var(--studio-line)] p-4"><h3 className="mb-3 font-medium">作者公开的生成信息</h3><dl className="space-y-3">{Object.entries(snapshot.generation).map(([key, value]) => <div key={key}><dt className="text-xs text-[var(--studio-muted)]">{generationLabels[key] || key}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm">{String(value)}</dd></div>)}</dl></section> : null}
    </div>;
}

const generationLabels: Record<string, string> = { prompt: "提示词", generationPrompt: "实际生成提示词", modelName: "模型", quality: "质量", imageResolution: "分辨率", resolution: "分辨率", size: "尺寸", count: "数量", seconds: "时长（秒）", videoSeconds: "时长（秒）", vquality: "视频质量", videoWatermark: "水印", videoGenerationMode: "视频模式" };

function MediaContent({ kind, source, compact = false }: { kind: string; source?: string; compact?: boolean }) {
    if (!source) return <div className="p-5 text-sm text-[var(--studio-muted)]">暂无媒体</div>;
    const className = `${compact ? "max-h-72" : "max-h-[65dvh]"} w-full rounded-lg bg-[var(--studio-media)] object-contain`;
    if (kind === "image") return <Image src={source} alt="分享图片" className={className} styles={{ root: { width: "100%" }, image: { objectFit: "contain", maxHeight: compact ? 288 : "65dvh" } }} />;
    if (kind === "video") return <video src={source} controls playsInline preload="metadata" className={className} />;
    return <audio src={source} controls className="w-full" />;
}

type PublicFlowNode = Node<{ node: CanvasNode }, "shared">;
const publicNodeTypes: NodeTypes = { shared: SharedNode };

export function SharedCanvasViewer({
    snapshot,
    fullHeight = false,
    onSelectedNodeChange,
}: {
    snapshot: SharedSnapshot;
    fullHeight?: boolean;
    onSelectedNodeChange?: (node: CanvasNode | null) => void;
}) {
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const theme = canvasThemes[resolvedTheme];
    const containerRef = useRef<HTMLDivElement>(null);
    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

    const sceneNodes = snapshot.scene?.nodes || [];
    const sceneConnections = snapshot.scene?.connections || [];

    const selectedNode = useMemo(
        () => (selectedNodeId ? sceneNodes.find((item) => item.id === selectedNodeId) || null : null),
        [sceneNodes, selectedNodeId],
    );

    useEffect(() => {
        onSelectedNodeChange?.(selectedNode);
    }, [onSelectedNodeChange, selectedNode]);

    useEffect(() => {
        const element = containerRef.current;
        if (!element) return;
        const measure = () => {
            const rect = element.getBoundingClientRect();
            setContainerSize({ width: rect.width, height: rect.height });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const nodes = useMemo<PublicFlowNode[]>(() => sceneNodes.map((node) => {
        const isSelected = node.id === selectedNodeId && node.kind !== "background";
        return {
            id: node.id,
            type: "shared",
            position: node.frame.position,
            data: { node },
            style: {
                width: node.frame.width,
                height: node.frame.height,
                background: theme.node.fill,
                color: theme.node.text,
                border: isSelected ? `2px solid ${theme.node.activeStroke}` : `1px solid ${theme.node.stroke}`,
                boxShadow: isSelected ? `0 0 0 3px ${theme.node.activeStroke}33` : undefined,
                borderRadius: 8,
                cursor: node.kind === "background" ? "default" : "pointer",
            },
            draggable: false,
            selectable: false,
            connectable: false,
            zIndex: node.kind === "background" ? -1 : isSelected ? 2 : 0,
        };
    }), [sceneNodes, selectedNodeId, theme]);

    const edges = useMemo(() => sceneConnections.map((edge) => ({
        id: edge.id,
        source: edge.source.nodeId,
        target: edge.target.nodeId,
        style: { stroke: theme.node.muted },
    })), [sceneConnections, theme]);

    const popoverReferences = useMemo<CanvasResourceReference[]>(() => {
        if (!selectedNode) return [];
        const list: CanvasResourceReference[] = [];
        const mediaKeys = new Set<string>();
        const mentionRefs = buildNodeMentionReferences(selectedNode, sceneNodes, sceneConnections);
        mentionRefs
            .filter((reference) => reference.active && reference.kind !== "text")
            .forEach((reference) => {
                const keys = reference.kind === "audio" ? audioReferenceIdentityKeys(reference) : reference.previewUrl ? [reference.previewUrl] : [];
                if (keys.some((key) => mediaKeys.has(key))) return;
                list.push(reference);
                keys.forEach((key) => mediaKeys.add(key));
            });
        const hasConnectedAudio = mentionRefs.some((reference) => reference.active && reference.kind === "audio");
        buildNodeGenerationReferences(selectedNode).forEach((reference) => {
            if (hasConnectedAudio && reference.kind === "audio") return;
            const keys = reference.kind === "audio" ? audioReferenceIdentityKeys(reference) : reference.previewUrl ? [reference.previewUrl] : [];
            if (keys.some((key) => mediaKeys.has(key))) return;
            list.push(reference);
            keys.forEach((key) => mediaKeys.add(key));
        });
        return list;
    }, [sceneConnections, sceneNodes, selectedNode]);

    return (
        <div
            ref={containerRef}
            className={fullHeight
                ? "relative size-full overflow-hidden"
                : "relative h-[min(68dvh,680px)] min-h-96 overflow-hidden rounded-lg border border-[var(--studio-line)]"}
            style={{ background: theme.canvas.background }}
            aria-label="只读画布"
        >
            <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={publicNodeTypes}
                fitView
                fitViewOptions={{ padding: 0.15 }}
                minZoom={0.05}
                maxZoom={3}
                nodesDraggable={false}
                nodesConnectable={false}
                elementsSelectable={false}
                edgesReconnectable={false}
                deleteKeyCode={null}
                selectionKeyCode={null}
                multiSelectionKeyCode={null}
                onInit={(instance) => setViewport(instance.getViewport())}
                onMove={(_, nextViewport) => setViewport(nextViewport)}
                onMoveEnd={(_, nextViewport) => setViewport(nextViewport)}
                onNodeClick={(_, flowNode) => {
                    const target = flowNode.data.node;
                    if (target.kind === "background") {
                        setSelectedNodeId(null);
                        return;
                    }
                    setSelectedNodeId(target.id);
                }}
                onPaneClick={() => setSelectedNodeId(null)}
                colorMode={isDarkResolvedTheme(resolvedTheme) ? "dark" : "light"}
                proOptions={{ hideAttribution: true }}
            >
                <Background color={theme.canvas.dot} />
                <Controls showInteractive={false} />
            </ReactFlow>

            <div
                className="pointer-events-none absolute bottom-3 left-14 z-10 rounded-full border px-3 py-1 text-xs backdrop-blur-md"
                style={{
                    background: `${theme.node.panel}d9`,
                    borderColor: theme.node.stroke,
                    color: theme.node.muted,
                }}
            >
                拖动空白处平移，滚轮缩放，点击节点查看提示词与参数
            </div>

            {selectedNode ? (
                <SharedNodePromptPopover
                    node={selectedNode}
                    references={popoverReferences}
                    viewport={viewport}
                    containerSize={containerSize}
                    theme={theme}
                    isDark={isDarkResolvedTheme(resolvedTheme)}
                    onClose={() => setSelectedNodeId(null)}
                />
            ) : null}
        </div>
    );
}

function SharedNode({ data }: NodeProps<PublicFlowNode>) {
    const node = data.node;
    return (
        <div className="size-full overflow-hidden p-2" style={node.kind === "background" ? { background: node.backgroundColor } : undefined}>
            <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
            <div className="cursor-pointer truncate text-xs opacity-70">{node.title}</div>
            {node.kind === "image" ? (
                <img src={node.content.source || undefined} alt={node.title} className="h-[calc(100%-20px)] w-full object-contain" draggable={false} />
            ) : node.kind === "text" ? (
                <p className="whitespace-pre-wrap break-words" style={{ fontSize: node.content.fontSize }}>{node.content.text}</p>
            ) : node.kind === "video" ? (
                <video src={node.content.source} controls playsInline preload="metadata" className="nodrag nopan h-[calc(100%-20px)] w-full object-contain" />
            ) : node.kind === "audio" ? (
                <audio src={node.content.source} controls className="nodrag nopan mt-3 w-full" />
            ) : (
                <p className="mt-4 text-sm opacity-70">点击查看内容</p>
            )}
            <Handle type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
        </div>
    );
}

/** 节点正下方只读 AI 提示词浮层，沿用画布面板视觉风格并随视口定位。 */
function SharedNodePromptPopover({
    node,
    references,
    viewport,
    containerSize,
    theme,
    isDark,
    onClose,
}: {
    node: CanvasNode;
    references: CanvasResourceReference[];
    viewport: Viewport;
    containerSize: { width: number; height: number };
    theme: CanvasTheme;
    isDark: boolean;
    onClose: () => void;
}) {
    const safeWidth = containerSize.width > 0 ? containerSize.width : 960;
    const safeHeight = containerSize.height > 0 ? containerSize.height : 640;
    const panelWidth = Math.min(520, Math.max(280, safeWidth - 24));
    const nodeCenterX = viewport.x + (node.frame.position.x + node.frame.width / 2) * viewport.zoom;
    const nodeBottomY = viewport.y + (node.frame.position.y + node.frame.height) * viewport.zoom;
    const left = Math.max(12, Math.min(nodeCenterX - panelWidth / 2, safeWidth - panelWidth - 12));
    const estimatedMaxHeight = Math.min(safeHeight * 0.45, 380);
    const top = Math.max(12, Math.min(nodeBottomY + 12, safeHeight - estimatedMaxHeight - 12));

    return (
        <div
            data-canvas-no-zoom
            className="thin-scrollbar absolute z-30 flex flex-col gap-3 overflow-y-auto rounded-2xl border p-4 shadow-2xl backdrop-blur-xl"
            style={{
                left,
                top,
                width: panelWidth,
                maxHeight: estimatedMaxHeight,
                background: theme.node.panel,
                borderColor: theme.node.stroke,
                color: theme.node.text,
            }}
            onWheel={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
        >
            <div className="flex items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: theme.node.stroke }}>
                <div className="flex min-w-0 items-center gap-2">
                    <span
                        className="shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-medium"
                        style={{ borderColor: theme.node.stroke, color: theme.node.muted, background: theme.node.fill }}
                    >
                        {nodeKindLabel(node.kind)}
                    </span>
                    <span className="truncate text-sm font-medium">{node.title || nodeKindLabel(node.kind)}</span>
                </div>
                <button
                    type="button"
                    aria-label="关闭节点详情"
                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md opacity-70 transition hover:opacity-100"
                    style={{ color: theme.node.muted }}
                    onClick={onClose}
                >
                    <X className="size-4" aria-hidden="true" />
                </button>
            </div>

            <SharedNodePromptBody node={node} references={references} theme={theme} isDark={isDark} />
        </div>
    );
}

function SharedNodePromptBody({
    node,
    references,
    theme,
    isDark,
}: {
    node: CanvasNode;
    references: CanvasResourceReference[];
    theme: CanvasTheme;
    isDark: boolean;
}) {
    if (node.kind === "text") {
        return (
            <div
                className="select-text whitespace-pre-wrap break-words rounded-xl border p-3 text-sm leading-6"
                style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}
            >
                {node.content.text || "暂无文本内容"}
            </div>
        );
    }

    if (node.kind === "image" || node.kind === "video") {
        const generation = node.generation;
        const promptText = generation?.prompt || "";
        const styles = generation?.generationStyleSnapshots || [];
        const settingGraph = node.kind === "image" ? node.generation?.settingGraph : undefined;
        const params = Object.entries(generation || {}).filter(
            ([key, value]) =>
                ["quality", "imageResolution", "resolution", "size", "count", "seconds", "videoGenerationMode"].includes(key)
                && value !== ""
                && value !== undefined
                && value !== null
                && (typeof value === "string" || typeof value === "number"),
        );

        return (
            <div className="space-y-3">
                {references.length ? (
                    <div className="space-y-1.5">
                        <div className="text-xs font-medium" style={{ color: theme.node.muted }}>参考素材</div>
                        <div className="flex flex-wrap gap-2">
                            {references.map((reference) => (
                                <div
                                    key={reference.id}
                                    className="flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs"
                                    style={{ background: theme.node.fill, borderColor: theme.node.stroke }}
                                >
                                    {reference.kind === "image" && reference.previewUrl ? (
                                        <img src={reference.previewUrl} alt={reference.label} className="size-6 shrink-0 rounded object-cover" />
                                    ) : reference.kind === "video" && reference.previewUrl ? (
                                        <video src={reference.previewUrl} muted playsInline preload="metadata" className="size-6 shrink-0 rounded bg-black object-cover" />
                                    ) : reference.kind === "audio" ? (
                                        <AudioLines className="size-3.5 shrink-0" style={{ color: theme.node.muted }} />
                                    ) : reference.kind === "video" ? (
                                        <Video className="size-3.5 shrink-0" style={{ color: theme.node.muted }} />
                                    ) : (
                                        <ImageIcon className="size-3.5 shrink-0" style={{ color: theme.node.muted }} />
                                    )}
                                    <span className="max-w-28 truncate font-medium">{reference.label}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : null}

                <div className="space-y-1.5">
                    <div className="text-xs font-medium" style={{ color: theme.node.muted }}>提示词</div>
                    <div
                        className="select-text whitespace-pre-wrap break-words rounded-xl border px-3 py-2.5 text-sm leading-[1.85]"
                        style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}
                    >
                        {promptText.trim() ? (
                            <ReadonlyPromptWithChips prompt={promptText} references={references} isDark={isDark} />
                        ) : (
                            <span style={{ color: theme.node.placeholder }}>未填写提示词</span>
                        )}
                    </div>
                </div>

                {styles.length || settingGraph ? (
                    <div className="space-y-2">
                        {styles.map((style) => (
                            <div
                                key={style.id}
                                className="rounded-xl border p-2.5 text-xs"
                                style={{ background: theme.node.fill, borderColor: theme.node.stroke }}
                            >
                                <div className="font-medium">{style.name}</div>
                                {style.stylePrompt ? (
                                    <p className="mt-1 select-text whitespace-pre-wrap break-words" style={{ color: theme.node.muted }}>
                                        {style.stylePrompt}
                                    </p>
                                ) : null}
                            </div>
                        ))}
                        {settingGraph ? (
                            <div
                                className="rounded-xl border p-2.5 text-xs"
                                style={{ background: theme.node.fill, borderColor: theme.node.stroke }}
                            >
                                <div className="font-medium">{settingGraph.name}</div>
                                {settingGraph.systemPrompt ? (
                                    <p className="mt-1 select-text whitespace-pre-wrap break-words" style={{ color: theme.node.muted }}>
                                        {settingGraph.systemPrompt}
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                ) : null}

                {params.length ? (
                    <div className="flex flex-wrap gap-1.5">
                        {params.map(([key, value]) => (
                            <Tag key={key}>{generationLabels[key] || key}：{String(value)}</Tag>
                        ))}
                    </div>
                ) : null}
            </div>
        );
    }

    return <NodeContent node={node} />;
}

/** 将提示词中的引用标签渲染为与画布编辑器一致的分色只读芯片，保留纯文本划选。 */
function ReadonlyPromptWithChips({
    prompt,
    references,
    isDark,
}: {
    prompt: string;
    references: CanvasResourceReference[];
    isDark: boolean;
}) {
    const refByLabel = new Map<string, CanvasResourceReference>();
    references.forEach((ref) => {
        if (ref.label) refByLabel.set(ref.label, ref);
    });
    const labels = [...refByLabel.keys()].sort((a, b) => b.length - a.length);
    if (!labels.length) return <>{prompt}</>;

    const escapedLabels = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const delimiterPattern = new RegExp("`+(" + escapedLabels.join("|") + ")`+", "g");
    const normalized = prompt.replace(delimiterPattern, "$1");
    const tokenRegex = new RegExp("(" + escapedLabels.join("|") + ")", "g");
    const parts = normalized.split(tokenRegex);

    return (
        <>
            {parts.map((part, index) => {
                const ref = refByLabel.get(part);
                if (!ref) return <Fragment key={index}>{part}</Fragment>;
                const palette = chipPalette(ref.kind, isDark);
                return (
                    <span
                        key={index}
                        className="mx-0.5 inline-flex items-center gap-1 rounded-md border px-1.5 py-px align-[-0.14em] text-[0.88em] font-medium leading-[1.35] whitespace-nowrap"
                        style={palette}
                    >
                        {ref.kind === "image" && ref.previewUrl ? (
                            <img src={ref.previewUrl} alt="" className="size-[1.15em] shrink-0 rounded-[3px] object-cover" />
                        ) : ref.kind === "video" ? (
                            <Video className="size-[1em] shrink-0" />
                        ) : ref.kind === "audio" ? (
                            <AudioLines className="size-[1em] shrink-0" />
                        ) : (
                            <ImageIcon className="size-[1em] shrink-0" />
                        )}
                        <span>{part}</span>
                    </span>
                );
            })}
        </>
    );
}

function chipPalette(kind: CanvasResourceReference["kind"], isDark: boolean) {
    if (isDark) {
        if (kind === "image") return { background: "rgba(96,165,250,.14)", color: "#93c5fd", borderColor: "rgba(147,197,253,.20)" };
        if (kind === "video") return { background: "rgba(167,139,250,.15)", color: "#c4b5fd", borderColor: "rgba(196,181,253,.20)" };
        if (kind === "audio") return { background: "rgba(52,211,153,.14)", color: "#6ee7b7", borderColor: "rgba(110,231,183,.20)" };
        return { background: "rgba(148,163,184,.16)", color: "#cbd5e1", borderColor: "rgba(203,213,225,.20)" };
    }
    if (kind === "image") return { background: "rgba(37,99,235,.09)", color: "#1d4ed8", borderColor: "rgba(37,99,235,.16)" };
    if (kind === "video") return { background: "rgba(124,58,237,.09)", color: "#6d28d9", borderColor: "rgba(124,58,237,.16)" };
    if (kind === "audio") return { background: "rgba(5,150,105,.09)", color: "#047857", borderColor: "rgba(5,150,105,.16)" };
    return { background: "rgba(100,116,139,.11)", color: "#475569", borderColor: "rgba(100,116,139,.18)" };
}

function nodeKindLabel(kind: CanvasNode["kind"]) {
    if (kind === "image") return "图片";
    if (kind === "video") return "视频";
    if (kind === "audio") return "音频";
    if (kind === "text") return "文本";
    if (kind === "storyboard") return "分镜";
    if (kind === "directorDesk") return "导演台";
    if (kind === "videoComposition") return "视频合成";
    return "节点";
}

function NodeContent({ node }: { node: CanvasNode }) {
    if (node.kind === "text") return <p className="select-text whitespace-pre-wrap break-words">{node.content.text}</p>;
    if (node.kind === "audio") return <MediaContent kind="audio" source={node.content.source} compact />;
    if (node.kind === "storyboard") return <div className="space-y-4"><p className="select-text whitespace-pre-wrap">{node.content.instruction}</p><p className="text-sm text-[var(--studio-muted)]">{node.content.visualStyle}</p>{node.storyboard.assets.map((asset) => <section key={asset.id}><h4 className="font-medium">{asset.name}</h4><p className="my-2 select-text whitespace-pre-wrap">{asset.description}</p>{asset.image ? <MediaContent kind="image" source={asset.image.source} compact /> : null}</section>)}{node.storyboard.shots.map((shot, index) => <section key={shot.id} className="border-b border-[var(--studio-line)] pb-3"><Tag>分镜 {index + 1}</Tag><Tag>{shot.durationSeconds} 秒</Tag>{Object.entries(shot).filter(([key, value]) => key !== "id" && typeof value === "string").map(([key, value]) => <p key={key} className="mt-2 select-text whitespace-pre-wrap">{String(value)}</p>)}</section>)}</div>;
    if (node.kind === "directorDesk") return <div className="space-y-3">{node.director.cover?.source ? <MediaContent kind="image" source={node.director.cover.source} compact /> : null}<p>导演台场景包含 {node.director.project.objects.length} 个对象</p>{node.director.project.objects.map((object) => <p key={object.id}>{object.name} · 位置（{object.transform.position.x}, {object.transform.position.y}, {object.transform.position.z}）</p>)}<p>机位：{node.director.project.cameras.map((camera) => camera.name).join("、")}</p>{node.director.project.assets.filter((asset) => asset.kind === "image").map((asset) => <MediaContent key={asset.id} kind="image" source={(asset as unknown as { source: string }).source} compact />)}</div>;
    if (node.kind === "videoComposition") return <p>视频合成 · {node.composition.inputVideoNodeIds.length} 个输入节点</p>;
    return <p>{node.title}</p>;
}
