"use client";

import { useState } from "react";
import { CheckCircle2, ChevronRight, LoaderCircle, Sparkles, Wrench, XCircle } from "lucide-react";
import type { AgentQuestionItem, AgentTimelineItem } from "@/features/canvas/api/agent";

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

/** 按 kind="text" 的助手消息边界拆分持久化时间线，便于历史消息与挂起断点精确回显对应步骤。 */
export function partitionTimelineByAssistantMessage(timeline: AgentTimelineItem[] | undefined) {
    const byMessageId = new Map<string, AgentTimelineItem[]>();
    const trailing: AgentTimelineItem[] = [];
    if (!timeline?.length) {
        return { byMessageId, trailing };
    }
    let buffer: AgentTimelineItem[] = [];
    for (const item of timeline) {
        if (item.kind === "text") {
            if (item.id && buffer.length > 0) {
                byMessageId.set(item.id, buffer);
            }
            buffer = [];
            continue;
        }
        buffer.push(item);
    }
    trailing.push(...buffer);
    return { byMessageId, trailing };
}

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
                    return <TimelineAskUserSummary key={item.id} item={item} />;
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

type AskUserAnswerEntry = {
    questionId?: string;
    selectedValues?: string[];
    customText?: string;
};

function TimelineAskUserSummary({ item }: { item: AgentTimelineItem }) {
    const [expanded, setExpanded] = useState(false);
    const skipped = item.status === "skipped" || Boolean(item.data?.skipped);
    const questions = Array.isArray(item.data?.questions) ? (item.data.questions as AgentQuestionItem[]) : [];
    const answers = Array.isArray(item.data?.answers) ? (item.data.answers as AskUserAnswerEntry[]) : [];
    const summary = skipped
        ? questions.length > 0
            ? `已跳过 ${questions.length} 项待确认问题，交由助手默认推进`
            : "已跳过待确认问题，交由助手默认推进"
        : `已确认 ${answers.length} 项决策`;

    const rows = questions.length > 0
        ? questions.map((question, idx) => {
              const answer = answers.find((entry) => entry.questionId === question.id);
              const selectedLabels = (answer?.selectedValues || []).map(
                  (val) => question.options?.find((opt) => opt.value === val)?.label || val,
              );
              return {
                  id: question.id || `q-${idx}`,
                  question: question.question,
                  selectedLabels,
                  customText: answer?.customText?.trim() || "",
              };
          })
        : [];

    return (
        <div>
            <button
                type="button"
                onClick={() => rows.length > 0 && setExpanded((prev) => !prev)}
                className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs! text-[var(--studio-muted)]! transition-colors hover:opacity-90 ${
                    expanded ? "bg-[color-mix(in_srgb,var(--studio-ink)_5%,transparent)]" : ""
                }`}
            >
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
                <span className="min-w-0 flex-1 truncate">{summary}</span>
                {rows.length > 0 ? (
                    <ChevronRight className={`size-3.5 shrink-0 opacity-65 transition-transform ${expanded ? "rotate-90" : ""}`} />
                ) : null}
            </button>
            {expanded && rows.length > 0 ? (
                <div className="mt-1 space-y-1.5 rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_3%,var(--studio-panel-solid))] px-3 py-2 text-xs">
                    {rows.map((row) => {
                        const answerParts = [...row.selectedLabels];
                        if (row.customText) answerParts.push(row.customText);
                        return (
                            <div key={row.id} className="space-y-0.5">
                                <div className="text-[11px] text-[var(--studio-muted)]">{row.question}</div>
                                <div className="text-xs font-medium text-[var(--studio-ink)]">
                                    {answerParts.length > 0 ? answerParts.join("、") : "默认"}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
