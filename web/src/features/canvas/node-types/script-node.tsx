"use client";

import { memo, useMemo } from "react";
import { FileText, Pencil } from "lucide-react";
import { NodeResizer, type NodeProps, type Node } from "@xyflow/react";

import { useTranslation } from "@/features/locale/use-translation";
import { useCanvasTheme } from "../components/canvas-theme-provider";
import type { CanvasScriptNode } from "../types";
import { useNodeActions } from "./node-action-context";
import { CanvasConnectionHandles, CanvasNodeTitle, NodeHoverSurface } from "./shared";
import { TextNodeMarkdown } from "./text-node";

/** 画布独立剧本节点：左侧一级目录切换，右侧 Markdown 预览，顶部支持点击全屏编辑。 */
export const ScriptNode = memo(function ScriptNode({ data, selected }: NodeProps<Node<CanvasScriptNode>>) {
    const translate = useTranslation();
    const actions = useNodeActions();
    const theme = useCanvasTheme();
    const borderColor = selected ? theme.node.activeStroke : theme.node.stroke;
    const sections = data.content.sections || [];
    const activeSection = useMemo(() => {
        if (!sections.length) return null;
        return sections.find((sec) => sec.id === data.content.activeSectionId) || sections[0];
    }, [data.content.activeSectionId, sections]);

    const selectSection = (sectionId: string) => {
        actions.onUpdateScriptNode?.(data.id, { activeSectionId: sectionId });
    };

    return (
        <>
            <NodeResizer
                minWidth={520}
                minHeight={340}
                isVisible={selected}
                lineStyle={{ borderColor: theme.node.activeStroke }}
                handleStyle={{ backgroundColor: theme.node.activeStroke, width: 8, height: 8, borderRadius: 2 }}
                onResizeEnd={(_event, params) => actions.onResize?.(data.id, params.width, params.height, { x: params.x, y: params.y })}
            />
            <NodeHoverSurface
                nodeId={data.id}
                className="relative flex size-full flex-col overflow-hidden rounded-[22px] border shadow-sm"
                style={{
                    background: theme.node.panel,
                    borderColor,
                    color: theme.node.text,
                }}
            >
                <CanvasNodeTitle
                    nodeId={data.id}
                    title={data.title}
                    defaultTitle={translate("canvas.scriptNode")}
                    onTitleChange={actions.onTitleChange}
                />
                {/* 头部：标题 + 日期 + 编辑按钮 */}
                <div
                    className="relative flex shrink-0 flex-col items-center justify-center border-b px-6 pb-3.5 pt-5"
                    style={{ borderColor: theme.node.stroke }}
                >
                    <div className="flex max-w-[72%] items-center gap-2 text-center text-xl font-bold tracking-tight" style={{ color: theme.node.text }}>
                        <FileText className="size-5 shrink-0" style={{ color: theme.node.activeStroke }} />
                        <span className="truncate">{data.title || translate("canvas.scriptNode")}</span>
                    </div>
                    {data.content.createdDate ? (
                        <div className="mt-1 text-xs" style={{ color: theme.node.muted }}>
                            {data.content.createdDate}
                        </div>
                    ) : null}
                    <button
                        type="button"
                        className="nodrag absolute right-5 top-5 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs! font-medium transition hover:opacity-85"
                        style={{
                            background: theme.toolbar.itemHover,
                            borderColor: theme.toolbar.border,
                            color: theme.node.text,
                        }}
                        onClick={(event) => {
                            event.stopPropagation();
                            actions.onOpenScriptEditor?.(data);
                        }}
                    >
                        <Pencil className="size-3.5" />
                        <span>{translate("canvas.editScript")}</span>
                    </button>
                </div>

                {/* 主体分栏：左侧目录 + 右侧预览 */}
                <div className="flex min-h-0 flex-1 overflow-hidden">
                    <div
                        className="nodrag nowheel thin-scrollbar w-[148px] shrink-0 overflow-y-auto border-r px-3 py-4"
                        style={{ borderColor: theme.node.stroke }}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <div className="flex flex-col gap-1">
                            {sections.map((section) => {
                                const active = activeSection?.id === section.id;
                                return (
                                    <button
                                        key={section.id}
                                        type="button"
                                        className="w-full rounded-lg px-2.5 py-2 text-left text-[13px]! leading-snug transition"
                                        style={{
                                            background: active ? theme.toolbar.itemHover : "transparent",
                                            color: active ? theme.node.activeStroke : theme.node.muted,
                                            fontWeight: active ? 600 : 400,
                                        }}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            selectSection(section.id);
                                        }}
                                    >
                                        <span className="line-clamp-1">{section.title}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div
                        className="nodrag nowheel thin-scrollbar relative min-w-0 flex-1 overflow-y-auto px-6 py-4 text-[13px] leading-relaxed"
                        style={{ color: theme.node.text }}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        {activeSection?.content ? (
                            <TextNodeMarkdown content={activeSection.content} theme={theme} />
                        ) : (
                            <div className="text-xs" style={{ color: theme.node.muted }}>
                                {translate("canvas.scriptEmptyHint")}
                            </div>
                        )}
                        <div
                            className="pointer-events-none sticky inset-x-0 bottom-0 h-8"
                            style={{ background: `linear-gradient(to bottom, transparent, ${theme.node.panel})` }}
                        />
                    </div>
                </div>
                <CanvasConnectionHandles />
            </NodeHoverSurface>
        </>
    );
});
