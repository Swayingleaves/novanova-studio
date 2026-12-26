import React from "react";
import { MessageSquareText } from "lucide-react";
import type {
    AgentQuestionItem,
    AgentQuestionOption,
    AgentTimelineItem,
    SuspendedQuestionPayload,
} from "@/services/api/canvas-agent";
import { partitionTimelineByAssistantMessage } from "./agent-timeline.ts";

export type AgentQuestionAnswerEntry = {
    questionId: string;
    selectedValues: string[];
    customText?: string;
};

export type QuestionEchoLabels = {
    askedLabel: string;
    formatQuestionCount: (count: number) => string;
    resolvedStatus: string;
    skippedStatus: string;
    skippedAnswer: string;
    defaultAnswer: string;
    recommendedPrefix: string;
    answerSeparator: string;
    formatFallbackQuestion: (index: number) => string;
};

export type ResolvedQuestionEchoRow = {
    id: string;
    question: string;
    answerText: string;
    selectedLabels: string[];
    customText: string;
    isSkipped: boolean;
    isEmpty: boolean;
};

export type ResolvedQuestionEchoData = {
    id: string;
    callId: string;
    questionCount: number;
    skipped: boolean;
    answeredAt?: number;
    rows: ResolvedQuestionEchoRow[];
};

const RECOMMENDED_LABEL_PATTERN = /(\(recommended\)|（推荐）|\[推荐\]|（当前默认）|\(default\))/i;

/** 提取 ask-user 时间线项对应的规范 callId（兼容历史 `ask-` 前缀）。 */
export function readAskUserCallId(item: Pick<AgentTimelineItem, "id" | "data">): string {
    const fromData = typeof item.data?.callId === "string" ? item.data.callId.trim() : "";
    if (fromData) return fromData;
    const rawId = (item.id || "").trim();
    return rawId.startsWith("ask-") ? rawId.slice(4) : rawId;
}

/** 构造已提交的 ask-user 时间线项，供实时乐观回显与持久化时间线统一渲染。 */
export function buildAnsweredAskUserTimelineItem(
    payload: SuspendedQuestionPayload,
    answers: AgentQuestionAnswerEntry[],
    skipped: boolean,
    answeredAt = Date.now(),
): AgentTimelineItem {
    const callId = payload.callId || `ask-${answeredAt}`;
    return {
        id: callId,
        roundId: payload.requestId,
        kind: "ask-user",
        status: skipped ? "skipped" : "answered",
        title: skipped ? "已跳过" : "已解决",
        data: {
            callId,
            questions: payload.questions || [],
            answers: answers || [],
            skipped,
            answeredAt,
        },
        createdAt: answeredAt,
    };
}

function formatOptionLabel(option: AgentQuestionOption | undefined, rawValue: string, recommendedPrefix: string): string {
    const baseLabel = (option?.label || rawValue || "").trim();
    if (!baseLabel) return "";
    if (option?.recommended && recommendedPrefix && !RECOMMENDED_LABEL_PATTERN.test(baseLabel)) {
        const needsSpace = /^[A-Za-z0-9(]/.test(recommendedPrefix) && !recommendedPrefix.endsWith(" ");
        return `${recommendedPrefix}${needsSpace ? " " : ""}${baseLabel}`;
    }
    return baseLabel;
}

/** 将 ask-user 时间线项归一化为“问题 + 用户反馈答案”回显模型。 */
export function resolveAskUserEchoData(
    item: AgentTimelineItem,
    labels: QuestionEchoLabels,
): ResolvedQuestionEchoData | null {
    if (item.kind !== "ask-user" || item.status === "waiting_user") {
        return null;
    }

    const data = item.data || {};
    const skipped = item.status === "skipped" || Boolean(data.skipped);
    const questions = Array.isArray(data.questions) ? (data.questions as AgentQuestionItem[]) : [];
    const answers = Array.isArray(data.answers) ? (data.answers as Partial<AgentQuestionAnswerEntry>[]) : [];
    const rawAnsweredAt = typeof data.answeredAt === "number" && Number.isFinite(data.answeredAt) && data.answeredAt > 0
        ? data.answeredAt
        : undefined;

    const rows: ResolvedQuestionEchoRow[] =
        questions.length > 0
            ? questions.map((question, idx) => {
                  const matched = answers.find((entry) => entry?.questionId === question.id);
                  const selectedLabels = (matched?.selectedValues || [])
                      .map((val) => {
                          const option = question.options?.find((opt) => opt.value === val);
                          return formatOptionLabel(option, val, labels.recommendedPrefix);
                      })
                      .filter(Boolean);
                  const customText = typeof matched?.customText === "string" ? matched.customText.trim() : "";
                  const combinedParts = [...selectedLabels, ...(customText ? [customText] : [])];
                  const isEmpty = !skipped && combinedParts.length === 0;
                  const answerText = skipped
                      ? labels.skippedAnswer
                      : combinedParts.length > 0
                        ? combinedParts.join(labels.answerSeparator)
                        : labels.defaultAnswer;

                  return {
                      id: question.id || `q-${idx}`,
                      question: question.question || labels.formatFallbackQuestion(idx + 1),
                      answerText,
                      selectedLabels,
                      customText,
                      isSkipped: skipped,
                      isEmpty,
                  };
              })
            : answers.map((entry, idx) => {
                  const selectedLabels = (entry?.selectedValues || []).map((val) => String(val).trim()).filter(Boolean);
                  const customText = typeof entry?.customText === "string" ? entry.customText.trim() : "";
                  const combinedParts = [...selectedLabels, ...(customText ? [customText] : [])];
                  const isEmpty = !skipped && combinedParts.length === 0;
                  const answerText = skipped
                      ? labels.skippedAnswer
                      : combinedParts.length > 0
                        ? combinedParts.join(labels.answerSeparator)
                        : labels.defaultAnswer;

                  return {
                      id: entry?.questionId || `ans-${idx}`,
                      question: entry?.questionId || labels.formatFallbackQuestion(idx + 1),
                      answerText,
                      selectedLabels,
                      customText,
                      isSkipped: skipped,
                      isEmpty,
                  };
              });

    if (rows.length === 0 && !skipped) {
        return null;
    }

    return {
        id: item.id,
        callId: readAskUserCallId(item),
        questionCount: rows.length || questions.length || answers.length,
        skipped,
        answeredAt: rawAnsweredAt,
        rows,
    };
}

/** 格式化紧凑的本地回答时间（如 9:05 / 14:30）。 */
export function formatQuestionEchoTime(timestamp?: number): string {
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) {
        return "";
    }
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        return "";
    }
    return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * 将后端持久化的已回答 ask-user 时间线项挂接到图片/视频页的生成轮次。
 * - 已在实时聊天区展示的 callId 会自动去重跳过；
 * - 未命中任何生成轮次（例如纯追问回复）的条目归入 trailing，确保刷新后完整回显。
 */
export function attachAskUserEchoesToRounds<T extends { id: string; createdAt?: number }>(
    rounds: readonly T[],
    timeline: readonly AgentTimelineItem[] | undefined,
    excludedCallIds?: ReadonlySet<string>,
): { byRoundId: Map<string, AgentTimelineItem[]>; trailing: AgentTimelineItem[] } {
    const byRoundId = new Map<string, AgentTimelineItem[]>();
    const trailing: AgentTimelineItem[] = [];
    if (!timeline?.length) {
        return { byRoundId, trailing };
    }

    const seenCallIds = new Set<string>(excludedCallIds ? Array.from(excludedCallIds) : []);
    const answeredItems: AgentTimelineItem[] = [];
    for (const item of timeline) {
        if (!item || item.kind !== "ask-user" || item.status === "waiting_user") continue;
        const callId = readAskUserCallId(item);
        if (callId && seenCallIds.has(callId)) continue;
        if (callId) seenCallIds.add(callId);
        answeredItems.push(item);
    }

    if (!answeredItems.length) {
        return { byRoundId, trailing };
    }

    if (!rounds.length) {
        trailing.push(...answeredItems);
        return { byRoundId, trailing };
    }

    const sortedRounds = rounds
        .map((round, index) => ({
            id: round.id,
            createdAt: typeof round.createdAt === "number" && Number.isFinite(round.createdAt) ? round.createdAt : 0,
            index,
        }))
        .sort((a, b) => a.createdAt - b.createdAt || a.index - b.index);

    for (const item of answeredItems) {
        const answeredAt = typeof item.data?.answeredAt === "number" ? item.data.answeredAt : undefined;
        const referenceTs = answeredAt ?? (typeof item.createdAt === "number" ? item.createdAt : 0);
        const target =
            referenceTs > 0
                ? sortedRounds.find((round) => round.createdAt >= referenceTs)
                : undefined;
        if (target) {
            const list = byRoundId.get(target.id);
            if (list) list.push(item);
            else byRoundId.set(target.id, [item]);
        } else {
            trailing.push(item);
        }
    }

    return { byRoundId, trailing };
}

export type ChoiceOptionLike = {
    label: string;
    value: string;
    multiple?: boolean;
    action?: string;
};

/**
 * 识别用户在快捷选项（present_choices）之后实际选择或自定义输入的反馈。
 * 优先按完整 value/label 精确匹配（避免包含顿号的长提示词被误拆），再按多选顿号拆分匹配。
 */
export function matchChoiceReply(
    choices: readonly ChoiceOptionLike[],
    userReply?: string,
): { matchedValues: string[]; customReply: string | null } {
    const trimmed = (userReply || "").trim();
    if (!trimmed || !choices.length) {
        return { matchedValues: [], customReply: null };
    }

    const exact = choices.find((choice) => choice.value.trim() === trimmed || choice.label.trim() === trimmed);
    if (exact) {
        return { matchedValues: [exact.value], customReply: null };
    }

    const isMultiple = choices.some((choice) => choice.multiple);
    if (isMultiple) {
        const parts = trimmed
            .split(/[、,，]/)
            .map((part) => part.trim())
            .filter(Boolean);
        if (parts.length > 0) {
            const matchedValues: string[] = [];
            const unmatchedParts: string[] = [];
            for (const part of parts) {
                const hit = choices.find((choice) => choice.value.trim() === part || choice.label.trim() === part);
                if (hit) {
                    if (!matchedValues.includes(hit.value)) matchedValues.push(hit.value);
                } else {
                    unmatchedParts.push(part);
                }
            }
            if (matchedValues.length > 0) {
                return {
                    matchedValues,
                    customReply: unmatchedParts.length > 0 ? unmatchedParts.join("、") : null,
                };
            }
        }
    }

    return { matchedValues: [], customReply: trimmed };
}

export type HistoryQuestionEchoMessage = {
    id: string;
    role: "system";
    text: "";
    questionEcho: AgentTimelineItem;
};

/**
 * 将后端持久化的已回答 ask-user 时间线项注入按消息列表加载的历史对话中（用于无生成轮次的纯对话恢复）。
 */
export function injectAskUserEchoesIntoHistoryMessages<T extends { id: string; role: string }>(
    messages: readonly T[],
    timeline: readonly AgentTimelineItem[] | undefined,
    excludedCallIds?: ReadonlySet<string>,
): Array<T | HistoryQuestionEchoMessage> {
    if (!timeline?.length) {
        return [...messages];
    }
    const { byMessageId, trailing } = partitionTimelineByAssistantMessage([...timeline]);
    const seenCallIds = new Set<string>(excludedCallIds ? Array.from(excludedCallIds) : []);
    const toEchoMessages = (items: readonly AgentTimelineItem[] | undefined): HistoryQuestionEchoMessage[] => {
        if (!items?.length) return [];
        const result: HistoryQuestionEchoMessage[] = [];
        for (const item of items) {
            if (!item || item.kind !== "ask-user" || item.status === "waiting_user") continue;
            const callId = readAskUserCallId(item);
            if (callId && seenCallIds.has(callId)) continue;
            if (callId) seenCallIds.add(callId);
            result.push({
                id: `ask-user-${callId || item.id}`,
                role: "system",
                text: "",
                questionEcho: item,
            });
        }
        return result;
    };

    const output: Array<T | HistoryQuestionEchoMessage> = [];
    for (const msg of messages) {
        if (msg.role === "assistant") {
            output.push(...toEchoMessages(byMessageId.get(msg.id)));
        }
        output.push(msg);
    }

    // 兜底保留未命中历史消息 ID 的已回答条目以及 trailing 中的已回答条目
    for (const items of byMessageId.values()) {
        output.push(...toEchoMessages(items));
    }
    output.push(...toEchoMessages(trailing));
    return output;
}

export type AgentQuestionEchoViewProps = {
    data: ResolvedQuestionEchoData;
    labels: Pick<QuestionEchoLabels, "askedLabel" | "formatQuestionCount" | "resolvedStatus" | "skippedStatus">;
    className?: string;
};

/**
 * 统一的已回答提问历史回显纯展示视图（采用 React.createElement 以便 Node 单测直接 SSR 验证）：
 * - 顶部：对话图标 +「已提问：N 个问题」
 * - 逐题：问题正文（主层级）+ 用户选择/输入答案（次层级）
 * - 底部：「已解决/已跳过」+ 回答时间
 */
export function AgentQuestionEchoView({ data, labels, className = "" }: AgentQuestionEchoViewProps) {
    const countText = labels.formatQuestionCount(data.questionCount);
    const statusText = data.skipped ? labels.skippedStatus : labels.resolvedStatus;
    const timeText = formatQuestionEchoTime(data.answeredAt);

    return React.createElement(
        "section",
        {
            "aria-label": `${labels.askedLabel} ${countText}`,
            "data-question-echo": data.callId || data.id,
            className: `border-l border-[var(--studio-line)] py-0.5 pl-3 text-xs ${className}`.trim(),
        },
        React.createElement(
            "div",
            { className: "flex items-center gap-1.5 leading-5" },
            React.createElement(MessageSquareText, {
                className: "size-3.5 shrink-0 text-[var(--studio-muted)]",
                "aria-hidden": true,
            }),
            React.createElement("span", { className: "text-[var(--studio-muted)]" }, labels.askedLabel),
            React.createElement("span", { className: "font-medium tabular-nums text-[var(--studio-ink)]" }, countText),
        ),
        data.rows.length > 0
            ? React.createElement(
                  "div",
                  { className: "mt-2 space-y-2" },
                  data.rows.map((row) =>
                      React.createElement(
                          "div",
                          { key: row.id, className: "space-y-0.5" },
                          React.createElement(
                              "div",
                              { className: "break-words text-xs leading-5 text-[var(--studio-ink)]" },
                              row.question,
                          ),
                          React.createElement(
                              "div",
                              { className: "break-words text-xs leading-5 text-[var(--studio-muted)]" },
                              row.answerText,
                          ),
                      ),
                  ),
              )
            : null,
        React.createElement(
            "div",
            { className: "mt-2 flex items-center gap-2 text-[11px] leading-4 text-[var(--studio-faint)]" },
            React.createElement("span", null, statusText),
            timeText ? React.createElement("span", { className: "tabular-nums" }, timeText) : null,
        ),
    );
}
