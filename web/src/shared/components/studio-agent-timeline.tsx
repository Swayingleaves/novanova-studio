"use client";

import { useState } from "react";
import { CheckCircle2, ChevronRight, LoaderCircle, Sparkles, Wrench, XCircle } from "lucide-react";
import type { AgentTimelineItem } from "@/features/canvas/api/agent";
import { AgentQuestionEcho } from "@/shared/components/agent-question-echo";
export { mergeTimelineItems, partitionTimelineByAssistantMessage, stripTrailingTimeline } from "@/shared/lib/agent-timeline";

const TOOL_LABELS: Record<string, string> = {
    comic_get_workspace_summary: "读取分集与资产状态",
    comic_get_shot_detail: "读取镜头详情",
    comic_update_shot: "修订镜头参数与提示词",
    comic_compose_prompts: "批量合成视频提示词",
    comic_generate_asset_images: "生成缺失资产参考图",
    comic_generate_shot_videos: "生成镜头视频",
    comic_split_episode_shots: "拆分本集镜头",
    comic_export_video: "导出本集 MP4 成片",
    script_get_project_summary: "读取剧本实时状态",
    script_read_episode: "读取分集场次正文",
    script_save_overview: "保存故事概览",
    script_save_outline: "保存故事大纲",
    script_save_characters: "保存人物设定",
    script_save_world: "保存世界观与地点",
    script_generate_draft: "生成剧本 AI 审核草稿",
};

type StudioAgentTimelineProps = {
    items: AgentTimelineItem[];
    active?: boolean;
};

/** 面向漫剧与剧本工作室的主题化交错时间线（思考过程、工具批次与已确认决策摘要）。 */
export function StudioAgentTimeline({ items, active = false }: StudioAgentTimelineProps) {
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
                if (item.kind === "ask-user" && item.status !== "waiting_user") {
                    return <AgentQuestionEcho key={item.id} item={item} />;
                }
                return null;
            })}
        </div>
    );
}

function TimelineThinkingItem({ item, active }: { item: AgentTimelineItem; active: boolean }) {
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
                className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs! transition-colors hover:opacity-90 ${
                    active ? "text-[var(--studio-ink)]!" : "text-[var(--studio-muted)]!"
                } ${expanded ? "bg-[color-mix(in_srgb,var(--studio-ink)_5%,transparent)]" : ""}`}
            >
                <Sparkles className={`size-3.5 shrink-0 ${active ? "animate-pulse" : ""}`} />
                <span className="shrink-0 font-medium">{active ? "正在思考" : "思考过程"}</span>
                {preview ? <span className="min-w-0 flex-1 truncate opacity-75">{preview}</span> : <span className="min-w-0 flex-1" />}
                {durationSec ? <span className="shrink-0 opacity-60">{durationSec}</span> : null}
                <ChevronRight className={`size-3.5 shrink-0 opacity-65 transition-transform ${expanded ? "rotate-90" : ""}`} />
            </button>
            {expanded && text ? (
                <div className="mt-1 whitespace-pre-wrap break-words rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_4%,var(--studio-panel-solid))] px-3 py-2 text-xs leading-5 text-[var(--studio-muted)]">
                    {text}
                </div>
            ) : null}
        </div>
    );
}

function TimelineToolBatchItem({ item }: { item: AgentTimelineItem }) {
    const [expanded, setExpanded] = useState(false);
    const tools = Array.isArray(item.tools) ? item.tools : [];
    const running = item.status === "running";
    const summary = item.title || (running ? `正在执行 ${tools.length} 个工具` : `已执行 ${tools.length} 个工具`);

    return (
        <div>
            <button
                type="button"
                onClick={() => tools.length > 0 && setExpanded((prev) => !prev)}
                className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs! text-[var(--studio-muted)]! transition-colors hover:opacity-90 ${
                    expanded ? "bg-[color-mix(in_srgb,var(--studio-ink)_5%,transparent)]" : ""
                }`}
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
                <div className="mt-1 space-y-1 rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_3%,var(--studio-panel-solid))] px-3 py-2 text-xs">
                    {tools.map((tool) => (
                        <div key={tool.callId} className="flex items-center gap-2">
                            {tool.status === "running" ? (
                                <LoaderCircle className="size-3 shrink-0 animate-spin text-blue-500" />
                            ) : tool.status === "error" ? (
                                <XCircle className="size-3 shrink-0 text-red-500" />
                            ) : (
                                <CheckCircle2 className="size-3 shrink-0 text-emerald-500" />
                            )}
                            <span className="truncate text-[11px] text-[var(--studio-ink)]">
                                {TOOL_LABELS[tool.name] || tool.name}
                            </span>
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
