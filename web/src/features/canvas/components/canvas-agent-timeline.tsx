"use client";

import { useState } from "react";
import { Check, CheckCircle2, ChevronRight, FileText, LoaderCircle, MapPin, Sparkles, Wrench, XCircle } from "lucide-react";
import type { AgentQuestionItem, AgentTimelineItem, AgentWorkspaceDoc } from "../api/agent";
import { useCanvasTheme } from "./canvas-theme-provider";

type CanvasAgentTimelineProps = {
    items: AgentTimelineItem[];
    active?: boolean;
    docsByKey?: Record<string, AgentWorkspaceDoc>;
    onFocusNode?: (nodeId: string) => void;
    onPreviewDoc?: (docKey: string, title: string, canvasNodeId?: string) => void;
};

/**
 * 画布长程 Agent 交错时间线渲染组件。
 * 按真实产生顺序展示折叠「思考过程」、折叠「已执行 N 个工具」批次、可定位/预览的「创作文本」卡片与已确认决策摘要。
 */
export function CanvasAgentTimeline({
    items,
    active = false,
    docsByKey,
    onFocusNode,
    onPreviewDoc,
}: CanvasAgentTimelineProps) {
    if (!items.length) return null;
    return (
        <div className="space-y-1.5 text-xs">
            {items.map((item) => {
                if (item.kind === "thinking") {
                    return <TimelineThinkingItem key={item.id} item={item} active={active && item.status === "running"} />;
                }
                if (item.kind === "tool-batch") {
                    return <TimelineToolBatchItem key={item.id} item={item} />;
                }
                if (item.kind === "doc-artifact") {
                    return (
                        <TimelineDocArtifactCard
                            key={item.id}
                            item={item}
                            docsByKey={docsByKey}
                            onFocusNode={onFocusNode}
                            onPreviewDoc={onPreviewDoc}
                        />
                    );
                }
                if (item.kind === "ask-user" && item.status !== "waiting_user") {
                    return <TimelineAskUserSummary key={item.id} item={item} />;
                }
                return null;
            })}
        </div>
    );
}

function TimelineThinkingItem({ item, active }: { item: AgentTimelineItem; active: boolean }) {
    const theme = useCanvasTheme();
    const [expanded, setExpanded] = useState(false);
    const text = (item.text || "").trim();
    if (!active && !text) return null;
    const preview = text.replace(/\s+/g, " ").trim();
    const durationSec = item.durationMs && item.durationMs > 0 ? `${(item.durationMs / 1000).toFixed(1)}s` : "";

    return (
        <div>
            <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:opacity-90"
                style={{
                    color: theme.node.muted,
                    background: expanded ? `color-mix(in srgb, ${theme.node.text} 5%, transparent)` : "transparent",
                }}
            >
                <Sparkles className={`size-3.5 shrink-0 ${active ? "animate-pulse" : ""}`} style={{ color: active ? theme.node.text : theme.node.muted }} />
                <span className="shrink-0 font-medium" style={{ color: active ? theme.node.text : theme.node.muted }}>
                    {active ? "正在思考" : "思考过程"}
                </span>
                {preview ? <span className="min-w-0 flex-1 truncate opacity-75">{preview}</span> : <span className="min-w-0 flex-1" />}
                {durationSec ? <span className="shrink-0 opacity-60">{durationSec}</span> : null}
                <ChevronRight className={`size-3.5 shrink-0 opacity-65 transition-transform ${expanded ? "rotate-90" : ""}`} />
            </button>
            {expanded && text ? (
                <div
                    className="mt-1 whitespace-pre-wrap break-words rounded-xl border px-3 py-2 text-xs leading-5"
                    style={{
                        borderColor: theme.toolbar.border,
                        background: `color-mix(in srgb, ${theme.node.text} 4%, ${theme.node.panel})`,
                        color: theme.node.muted,
                    }}
                >
                    {text}
                </div>
            ) : null}
        </div>
    );
}

function TimelineToolBatchItem({ item }: { item: AgentTimelineItem }) {
    const theme = useCanvasTheme();
    const [expanded, setExpanded] = useState(false);
    const tools = Array.isArray(item.tools) ? item.tools : [];
    const running = item.status === "running";
    const summary = item.title || (running ? `正在执行 ${tools.length} 个工具` : `已执行 ${tools.length} 个工具`);

    return (
        <div>
            <button
                type="button"
                onClick={() => tools.length > 0 && setExpanded((prev) => !prev)}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:opacity-90"
                style={{
                    color: theme.node.muted,
                    background: expanded ? `color-mix(in srgb, ${theme.node.text} 5%, transparent)` : "transparent",
                }}
            >
                {running ? (
                    <LoaderCircle className="size-3.5 shrink-0 animate-spin text-blue-500" />
                ) : (
                    <Wrench className="size-3.5 shrink-0 opacity-75" />
                )}
                <span className="min-w-0 flex-1 truncate">{summary}</span>
                {tools.length > 0 ? (
                    <ChevronRight className={`size-3.5 shrink-0 opacity-65 transition-transform ${expanded ? "rotate-90" : ""}`} />
                ) : null}
            </button>
            {expanded && tools.length > 0 ? (
                <div
                    className="mt-1 space-y-1 rounded-xl border px-3 py-2 text-xs"
                    style={{
                        borderColor: theme.toolbar.border,
                        background: `color-mix(in srgb, ${theme.node.text} 3%, ${theme.node.panel})`,
                    }}
                >
                    {tools.map((tool) => (
                        <div key={tool.callId} className="flex items-center gap-2">
                            {tool.status === "running" ? (
                                <LoaderCircle className="size-3 shrink-0 animate-spin text-blue-500" />
                            ) : tool.status === "error" ? (
                                <XCircle className="size-3 shrink-0 text-red-500" />
                            ) : (
                                <CheckCircle2 className="size-3 shrink-0 text-emerald-500" />
                            )}
                            <span className="truncate font-mono text-[11px]" style={{ color: theme.node.text }}>
                                {tool.name}
                            </span>
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function TimelineDocArtifactCard({
    item,
    docsByKey,
    onFocusNode,
    onPreviewDoc,
}: {
    item: AgentTimelineItem;
    docsByKey?: Record<string, AgentWorkspaceDoc>;
    onFocusNode?: (nodeId: string) => void;
    onPreviewDoc?: (docKey: string, title: string, canvasNodeId?: string) => void;
}) {
    const theme = useCanvasTheme();
    const data = item.data || {};
    const docKey = String(data.docKey || "");
    const doc = docKey && docsByKey ? docsByKey[docKey] : undefined;
    const title = String(data.title || doc?.title || item.title || docKey || "创作文档");
    const action = String(data.action || item.status || "saved");
    const canvasNodeId = String(doc?.canvasNodeId || data.canvasNodeId || "");
    const version = Number(data.version || doc?.version || 1);
    const actionLabel = action === "read" ? "创作文本已读取" : action === "updated" ? "创作文本已修改" : "创作文本已保存";

    return (
        <div className="space-y-1">
            <div className="flex items-center gap-1.5 px-1.5 text-[11px]" style={{ color: theme.node.muted }}>
                <FileText className="size-3 shrink-0 opacity-75" />
                <span>{actionLabel}</span>
                {version > 1 ? <span className="opacity-65">· v{version}</span> : null}
            </div>
            <div
                role="button"
                tabIndex={0}
                onClick={() => onPreviewDoc?.(docKey, title, canvasNodeId || undefined)}
                onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onPreviewDoc?.(docKey, title, canvasNodeId || undefined);
                    }
                }}
                className="group flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors"
                style={{
                    borderColor: theme.toolbar.border,
                    background: `color-mix(in srgb, ${theme.node.text} 4%, ${theme.node.panel})`,
                    color: theme.node.text,
                }}
            >
                <span
                    className="grid size-6 shrink-0 place-items-center rounded-md"
                    style={{
                        background: "color-mix(in srgb, #38bdf8 18%, transparent)",
                        color: "#38bdf8",
                    }}
                >
                    <FileText className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
                {canvasNodeId && onFocusNode ? (
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onFocusNode(canvasNodeId);
                        }}
                        className="grid size-6 shrink-0 place-items-center rounded-md opacity-70 transition hover:opacity-100"
                        style={{ color: theme.node.muted }}
                        title="在画布定位同步节点"
                        aria-label={`在画布定位 ${title}`}
                    >
                        <MapPin className="size-3.5" />
                    </button>
                ) : null}
            </div>
        </div>
    );
}

type AskUserAnswerEntry = {
    questionId?: string;
    selectedValues?: string[];
    customText?: string;
};

function TimelineAskUserSummary({ item }: { item: AgentTimelineItem }) {
    const theme = useCanvasTheme();
    const [expanded, setExpanded] = useState(false);
    const skipped = item.status === "skipped" || Boolean(item.data?.skipped);
    const questions = Array.isArray(item.data?.questions) ? (item.data.questions as AgentQuestionItem[]) : [];
    const answers = Array.isArray(item.data?.answers) ? (item.data.answers as AskUserAnswerEntry[]) : [];
    const summary = skipped
        ? questions.length > 0
            ? `已跳过 ${questions.length} 项待确认问题，交由 Agent 默认推进`
            : "已跳过待确认问题，交由 Agent 默认推进"
        : `已确认 ${answers.length} 项决策`;

    const rows = questions.length > 0
        ? questions.map((q, idx) => {
            const answer = answers.find((entry) => entry.questionId === q.id);
            const selectedLabels = (answer?.selectedValues || []).map(
                (val) => q.options?.find((opt) => opt.value === val)?.label || val,
            );
            return {
                id: q.id || `q-${idx}`,
                question: q.question,
                selectedLabels,
                customText: answer?.customText?.trim() || "",
            };
        })
        : answers.map((answer, idx) => ({
            id: answer.questionId || `ans-${idx}`,
            question: answer.questionId || `问题 ${idx + 1}`,
            selectedLabels: answer.selectedValues || [],
            customText: answer.customText?.trim() || "",
        }));
    const hasDetails = rows.length > 0;

    return (
        <div>
            <button
                type="button"
                aria-expanded={hasDetails ? expanded : undefined}
                onClick={() => hasDetails && setExpanded((prev) => !prev)}
                className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px]! transition-colors ${hasDetails ? "cursor-pointer hover:opacity-90" : "cursor-default"}`}
                style={{
                    borderColor: theme.toolbar.border,
                    background: expanded
                        ? `color-mix(in srgb, ${theme.node.text} 6%, ${theme.node.panel})`
                        : `color-mix(in srgb, ${theme.node.text} 3%, ${theme.node.panel})`,
                    color: theme.node.muted,
                }}
            >
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
                <span className="min-w-0 flex-1 truncate">{summary}</span>
                {hasDetails ? (
                    <ChevronRight className={`size-3.5 shrink-0 opacity-65 transition-transform ${expanded ? "rotate-90" : ""}`} />
                ) : null}
            </button>
            {expanded && hasDetails ? (
                <div
                    className="mt-1 space-y-2.5 rounded-xl border px-3 py-2.5 text-xs"
                    style={{
                        borderColor: theme.toolbar.border,
                        background: `color-mix(in srgb, ${theme.node.text} 3%, ${theme.node.panel})`,
                    }}
                >
                    {rows.map((row, idx) => (
                        <div key={row.id} className="space-y-1">
                            <div className="flex items-start gap-1.5 leading-4" style={{ color: theme.node.muted }}>
                                <span className="shrink-0 tabular-nums opacity-70">{idx + 1}.</span>
                                <span className="min-w-0 flex-1 break-words">{row.question}</span>
                            </div>
                            <div className="space-y-1 pl-4">
                                {skipped ? (
                                    <div className="text-[11px] opacity-75" style={{ color: theme.node.muted }}>
                                        已跳过（由 Agent 按默认方案推进）
                                    </div>
                                ) : (
                                    <>
                                        {row.selectedLabels.map((label, optIdx) => (
                                            <div
                                                key={`${row.id}-sel-${optIdx}`}
                                                className="flex items-start gap-1.5 text-[11px] font-medium leading-4"
                                                style={{ color: theme.node.text }}
                                            >
                                                <Check className="mt-0.5 size-3 shrink-0 text-emerald-500" />
                                                <span className="min-w-0 flex-1 break-words">{label}</span>
                                            </div>
                                        ))}
                                        {row.customText ? (
                                            <div className="text-[11px] leading-4 break-words" style={{ color: theme.node.text }}>
                                                补充说明：{row.customText}
                                            </div>
                                        ) : null}
                                        {row.selectedLabels.length === 0 && !row.customText ? (
                                            <div className="text-[11px] opacity-70" style={{ color: theme.node.muted }}>
                                                未选择
                                            </div>
                                        ) : null}
                                    </>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
