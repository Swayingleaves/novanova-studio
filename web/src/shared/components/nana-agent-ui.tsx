"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Button, Popover, Tooltip } from "antd";
import {
    ArrowUp,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    CircleAlert,
    Copy,
    LoaderCircle,
    PanelRightOpen,
    Sparkles,
    Square,
    X,
    XCircle,
} from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { StreamingReplyBubble } from "@/features/generation/components/streaming-reply-bubble";
import { useCopyText } from "@/shared/hooks/use-copy-text";

/** 与画布 Nana助手一致的右上角运行状态胶囊。 */
export function NanaHeaderStatus({ active, label = "运行中" }: { active: boolean; label?: string }) {
    if (!active) return null;
    return (
        <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-normal text-emerald-500">
            <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>{label}</span>
        </span>
    );
}

/**
 * 与画布 Nana助手一致的对话气泡：
 * - 用户侧：圆角主色胶囊 + 悬停复制；
 * - 助手侧：复用 `StreamingReplyBubble`，新回复支持二阶弹簧平滑展开与逐片模糊上浮显影，历史消息以同款圆角 Markdown 气泡静态渲染。
 */
export function NanaChatBubble({
    role,
    text,
    animated = false,
    onHeightChange,
}: {
    role: "user" | "assistant";
    text: string;
    animated?: boolean;
    onHeightChange?: () => void;
}) {
    const translate = useTranslation();
    const copyText = useCopyText();
    const isUser = role === "user";
    const [entered, setEntered] = useState(!animated);

    useEffect(() => {
        if (!animated) {
            setEntered(true);
            return;
        }
        setEntered(false);
        const frame = requestAnimationFrame(() => {
            setEntered(true);
            onHeightChange?.();
        });
        return () => cancelAnimationFrame(frame);
    }, [animated, text, onHeightChange]);

    if (!text) return null;

    return (
        <div className={`group flex items-start gap-1 ${isUser ? "justify-end" : "justify-start"}`}>
            {isUser ? (
                <div
                    className="max-w-[calc(100%_-_2rem)] cursor-text select-text whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2.5 text-sm leading-relaxed"
                    style={{
                        background: "var(--studio-action)",
                        color: "var(--studio-action-foreground)",
                    }}
                >
                    {text}
                </div>
            ) : (
                <div
                    className={`min-w-0 max-w-[calc(100%_-_2rem)] transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                        entered ? "translate-y-0 opacity-100" : "translate-y-2.5 opacity-0"
                    }`}
                >
                    <StreamingReplyBubble
                        animated={false}
                        text={text}
                        thinking={false}
                        onHeightChange={onHeightChange}
                    />
                </div>
            )}
            <Tooltip title={translate("canvas.copyMessage")}>
                <button
                    type="button"
                    className={`${isUser ? "order-first" : "order-last"} pointer-events-none mt-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg bg-[var(--studio-panel-solid)] text-[var(--studio-muted)]! opacity-0 outline-none transition-[color,background-color,opacity] duration-150 hover:text-[var(--studio-ink)]! group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 motion-reduce:transition-none`}
                    onClick={() => copyText(text, translate("canvas.messageCopied"))}
                    aria-label={translate("canvas.copyMessage")}
                >
                    <Copy className="size-3.5" />
                </button>
            </Tooltip>
        </div>
    );
}

export type NanaTraceStep = {
    id: string;
    label: string;
    status: "running" | "done" | "error";
};

/**
 * 与画布 `CanvasAgentThinkingRow` 一致的单行折叠式思考/步骤轨迹条，
 * 运行中搭配 `StreamingReplyBubble` 的扫光「思考中」胶囊实现统一对话动效。
 */
export function NanaThinkingRow({
    active = false,
    title,
    preview,
    steps = [],
    thinkingLabel = "思考中",
    showBubble = false,
}: {
    active?: boolean;
    title?: string;
    preview?: string;
    steps?: NanaTraceStep[];
    thinkingLabel?: string;
    showBubble?: boolean;
}) {
    const [expanded, setExpanded] = useState(false);
    if (!active && !preview && steps.length === 0) return null;

    const heading = title || (active ? "正在思考" : "思考过程");
    const summaryText = steps.length > 0 ? `${steps.length} 步操作` : "";

    return (
        <div className="space-y-1.5">
            <div className="my-0.5 text-xs">
                <button
                    type="button"
                    onClick={() => steps.length > 0 && setExpanded((current) => !current)}
                    className={`flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-xs! text-[var(--studio-muted)]! transition-colors ${
                        steps.length > 0 ? "cursor-pointer hover:bg-[color-mix(in_srgb,var(--studio-ink)_5%,transparent)]" : "cursor-default"
                    } ${expanded ? "bg-[color-mix(in_srgb,var(--studio-ink)_5%,transparent)]" : ""}`}
                >
                    <span
                        className={`grid size-5 shrink-0 place-items-center rounded-full ${
                            active
                                ? "border border-[color-mix(in_srgb,var(--studio-ink)_24%,transparent)] text-[var(--studio-ink)]"
                                : "text-[var(--studio-muted)]"
                        }`}
                    >
                        <Sparkles className={`size-3 ${active ? "animate-pulse" : ""}`} />
                    </span>
                    <span className={`shrink-0 font-medium ${active ? "text-[var(--studio-ink)]" : "text-[var(--studio-muted)]"}`}>
                        {heading}
                    </span>
                    {preview ? (
                        <span className="min-w-0 flex-1 truncate opacity-75">{preview}</span>
                    ) : (
                        <span className="min-w-0 flex-1" />
                    )}
                    {summaryText ? (
                        <span className="shrink-0 whitespace-nowrap opacity-70">{summaryText}</span>
                    ) : null}
                    {steps.length > 0 ? (
                        <ChevronRight
                            className={`size-3.5 shrink-0 opacity-70 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
                        />
                    ) : null}
                </button>

                {expanded && steps.length > 0 ? (
                    <div className="mt-1 space-y-1.5 rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_4%,var(--studio-panel-solid))] px-3 py-2.5 text-xs leading-5 text-[var(--studio-muted)]">
                        {steps.map((step) => (
                            <div key={step.id} className="flex items-center gap-2">
                                {step.status === "running" ? (
                                    <LoaderCircle className="size-3.5 shrink-0 animate-spin text-blue-500" />
                                ) : step.status === "error" ? (
                                    <X className="size-3.5 shrink-0 text-red-500" />
                                ) : (
                                    <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
                                )}
                                <span className="truncate text-[var(--studio-ink)]">{step.label}</span>
                            </div>
                        ))}
                    </div>
                ) : null}
            </div>

            {active && showBubble ? (
                <StreamingReplyBubble animated thinking text="" thinkingLabel={thinkingLabel} />
            ) : null}
        </div>
    );
}

export type NanaTaskItemStatus = "pending" | "running" | "done" | "failed" | "warning";

export type NanaTaskItem = {
    id: string;
    name: string;
    meta?: string;
    status: NanaTaskItemStatus;
    statusText?: string;
    /** 失败原因或单步补充说明。 */
    detailText?: string;
    /** 实时生成输出流内容（仅执行中展示，不落库）。 */
    streamOutput?: string;
    actions?: ReactNode;
};

/** 单个可展开子项的实时流式日志区，自动滚底显示最新生成片段。 */
function NanaTaskItemStreamBox({
    output,
    detailText,
}: {
    output?: string;
    detailText?: string;
}) {
    const outputRef = useRef<HTMLPreElement>(null);
    useEffect(() => {
        if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }, [output]);
    return (
        <div className="mb-1.5 ml-5 space-y-1.5 rounded-lg border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_4%,var(--studio-panel-solid))] px-2.5 py-2 text-[11px] leading-4">
            {detailText ? (
                <div className="whitespace-pre-wrap break-words text-[var(--studio-muted)]">{detailText}</div>
            ) : null}
            {output ? (
                <div>
                    <div className="mb-0.5 text-[10px] font-medium text-[var(--studio-muted)]">生成流</div>
                    <pre
                        ref={outputRef}
                        className="m-0 max-h-32 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[10.5px] leading-4 text-[var(--studio-ink)] opacity-90"
                    >
                        {output}
                    </pre>
                </div>
            ) : null}
        </div>
    );
}

/**
 * 与画布 `CanvasAgentPlanTimeline` 一致的折叠式任务执行时间线卡片：
 * 适用于展示已应用的镜头修改、待确认草稿任务或批处理步骤。
 */
export function NanaTaskTimeline({
    title,
    status,
    summary,
    items,
    defaultExpanded = true,
    maxBodyHeight,
    headerActions,
    autoExpandActiveStream = false,
    footer,
    persistentFooter = false,
}: {
    title: string;
    status: "running" | "done" | "failed" | "warning";
    summary?: string;
    items: NanaTaskItem[];
    defaultExpanded?: boolean;
    maxBodyHeight?: number;
    /** 头部右侧自定义操作（如运行中任务的「取消」按钮），不会触发展开/折叠。 */
    headerActions?: ReactNode;
    /** 执行中自动展开当前第 1 个带流式输出的活跃子项，避免并发输出串行混杂。 */
    autoExpandActiveStream?: boolean;
    footer?: ReactNode;
    /** 为 true 时即使折叠明细也常驻展示底部操作区（全宽）。 */
    persistentFooter?: boolean;
}) {
    const [expanded, setExpanded] = useState(defaultExpanded);
    const userToggledExpandedRef = useRef(false);
    const prevStatusRef = useRef(status);
    const [manualExpandedItemId, setManualExpandedItemId] = useState<string | null>(null);
    const [dismissedAutoItemId, setDismissedAutoItemId] = useState<string | null>(null);

    // 跟踪运行中 -> 全部完成自动收起；转为失败/警告时若用户未手动折叠则自动展开便于查看与处理。
    useEffect(() => {
        if (!userToggledExpandedRef.current) {
            if (prevStatusRef.current === "running" && status === "done") {
                setExpanded(false);
            } else if ((status === "failed" || status === "warning") && prevStatusRef.current !== status) {
                setExpanded(true);
            }
        }
        prevStatusRef.current = status;
    }, [status]);

    const autoActiveItemId = autoExpandActiveStream
        ? items.find(
              (item) =>
                  (item.status === "running" || item.status === "warning")
                  && Boolean(item.streamOutput),
          )?.id ?? null
        : null;

    // 当手动展开的项已完成且出现新活跃流项时，自动跟随切换至新项；手动折叠当前自动项不影响后续项自动展开。
    const manualItem = manualExpandedItemId ? items.find((item) => item.id === manualExpandedItemId) : undefined;
    const expandedItemId =
        manualExpandedItemId && manualItem && (manualItem.status !== "done" || !autoActiveItemId)
            ? manualExpandedItemId
            : autoActiveItemId && autoActiveItemId !== dismissedAutoItemId
                ? autoActiveItemId
                : null;

    const headerIcon =
        status === "running" ? (
            <LoaderCircle className="size-3.5 animate-spin text-[var(--studio-muted)]" />
        ) : status === "failed" ? (
            <CircleAlert className="size-3.5 text-[var(--studio-danger)]" />
        ) : status === "warning" ? (
            <CircleAlert className="size-3.5 text-[var(--studio-warning)]" />
        ) : (
            <CheckCircle2 className="size-3.5 text-[var(--studio-success)]" />
        );

    const itemBadge = (itemStatus: NanaTaskItemStatus) => {
        if (itemStatus === "done") {
            return (
                <span className="relative z-10 grid size-[13px] shrink-0 place-items-center rounded-full bg-[var(--studio-success)]">
                    <Check className="size-2 text-white" strokeWidth={3.5} />
                </span>
            );
        }
        if (itemStatus === "failed") {
            return (
                <span className="relative z-10 grid size-[13px] shrink-0 place-items-center rounded-full bg-[var(--studio-danger)]">
                    <X className="size-2 text-white" strokeWidth={3.5} />
                </span>
            );
        }
        if (itemStatus === "warning") {
            return (
                <span className="relative z-10 grid size-[13px] shrink-0 place-items-center rounded-full bg-[var(--studio-warning)]">
                    <span className="size-1.5 rounded-full bg-white" />
                </span>
            );
        }
        if (itemStatus === "running") {
            return (
                <span className="relative z-10 grid size-[13px] shrink-0 place-items-center rounded-full bg-[var(--studio-panel-solid)]">
                    <LoaderCircle className="size-3 animate-spin text-[var(--studio-info)]" />
                </span>
            );
        }
        return (
            <span className="relative z-10 grid size-[13px] shrink-0 place-items-center rounded-full bg-[var(--studio-panel-solid)]">
                <span className="size-[7px] rounded-full border border-[var(--studio-muted)] opacity-60" />
            </span>
        );
    };

    const statusTextColor = (itemStatus: NanaTaskItemStatus) => {
        if (itemStatus === "running") return "text-[var(--studio-info)]";
        if (itemStatus === "failed") return "text-[var(--studio-danger)]";
        if (itemStatus === "warning") return "text-[var(--studio-warning)]";
        if (itemStatus === "done") return "text-[var(--studio-success)]";
        return "text-[var(--studio-muted)]";
    };

    return (
        <div className="mr-6 rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_3%,var(--studio-panel-solid))] text-xs text-[var(--studio-ink)]">
            <div className="flex items-center gap-2 px-3 py-2">
                <button
                    type="button"
                    onClick={() => {
                        userToggledExpandedRef.current = true;
                        setExpanded((current) => !current);
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs! text-[var(--studio-ink)]!"
                    aria-expanded={expanded}
                >
                    <span className="grid size-3.5 shrink-0 place-items-center">{headerIcon}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
                    {summary ? <span className="shrink-0 text-[11px] text-[var(--studio-muted)]">{summary}</span> : null}
                    <ChevronDown
                        className={`size-3.5 shrink-0 text-[var(--studio-muted)] transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
                    />
                </button>
                {headerActions ? <div className="flex shrink-0 items-center gap-1">{headerActions}</div> : null}
            </div>

            {expanded ? (
                <div className="px-3 pb-2.5">
                    <div
                        className={`relative ${maxBodyHeight ? "overflow-y-auto pr-1" : ""}`}
                        style={maxBodyHeight ? { maxHeight: maxBodyHeight } : undefined}
                    >
                        {items.length > 1 ? (
                            <span
                                className="absolute bottom-3 left-[6px] top-2 w-px bg-[var(--studio-line)]"
                                aria-hidden
                            />
                        ) : null}
                        {items.map((item) => {
                            const hasDetails = Boolean(item.streamOutput || item.detailText);
                            const isItemExpanded = hasDetails && expandedItemId === item.id;
                            const showInlineFailure = !isItemExpanded && item.status === "failed" && Boolean(item.detailText);
                            return (
                                <div key={item.id} className="relative">
                                    <div className="flex items-center gap-2 py-[3px]">
                                        {itemBadge(item.status)}
                                        {hasDetails ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (isItemExpanded) {
                                                        setManualExpandedItemId(null);
                                                        if (autoActiveItemId === item.id) {
                                                            setDismissedAutoItemId(item.id);
                                                        }
                                                    } else {
                                                        setManualExpandedItemId(item.id);
                                                        if (dismissedAutoItemId === item.id) {
                                                            setDismissedAutoItemId(null);
                                                        }
                                                    }
                                                }}
                                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left text-xs!"
                                                title={`${item.name}${item.meta ? ` · ${item.meta}` : ""}`}
                                            >
                                                <span
                                                    className={`min-w-0 truncate ${item.status === "failed" ? "text-[var(--studio-danger)]" : "text-[var(--studio-ink)]"}`}
                                                >
                                                    {item.name}
                                                    {item.meta ? <span className="text-[var(--studio-muted)]"> · {item.meta}</span> : null}
                                                </span>
                                                <ChevronRight
                                                    className={`size-3 shrink-0 text-[var(--studio-muted)] transition-transform duration-150 ${isItemExpanded ? "rotate-90" : ""}`}
                                                />
                                            </button>
                                        ) : (
                                            <span
                                                className={`min-w-0 flex-1 truncate ${item.status === "failed" ? "text-[var(--studio-danger)]" : "text-[var(--studio-ink)]"}`}
                                                title={`${item.name}${item.meta ? ` · ${item.meta}` : ""}`}
                                            >
                                                {item.name}
                                                {item.meta ? <span className="text-[var(--studio-muted)]"> · {item.meta}</span> : null}
                                            </span>
                                        )}
                                        {item.statusText ? (
                                            <span className={`shrink-0 text-[11px] ${statusTextColor(item.status)}`}>
                                                {item.statusText}
                                            </span>
                                        ) : null}
                                        {item.actions ? <div className="flex shrink-0 items-center gap-1">{item.actions}</div> : null}
                                    </div>
                                    {showInlineFailure ? (
                                        <div className="mb-1 ml-5 truncate text-[11px] text-[var(--studio-danger)] opacity-90" title={item.detailText}>
                                            {item.detailText}
                                        </div>
                                    ) : null}
                                    {isItemExpanded ? (
                                        <NanaTaskItemStreamBox
                                            output={item.streamOutput}
                                            detailText={item.detailText}
                                        />
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                    {footer && !persistentFooter ? <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-[var(--studio-line)] pt-2">{footer}</div> : null}
                </div>
            ) : null}
            {footer && persistentFooter ? (
                <div className="w-full min-w-0 border-t border-[var(--studio-line)] px-3 py-2">{footer}</div>
            ) : null}
        </div>
    );
}

/**
 * 与画布 `pendingApproval` 审批卡片一致的待确认动作建议卡片：
 * - `pending`（默认）：暖预警色边框与底色，突出仍需确认执行的下一步操作；
 * - `done`：中性边框与绿色对勾，用于已完成/已确认的历史卡片；
 * - `cancelled`：中性边框与灰色取消图标，用于已取消/已忽略的历史卡片；
 * - `error`：危险红边框与错误图标，用于执行失败的历史卡片。
 */
export function NanaApprovalCard({
    title,
    tag,
    badge,
    description,
    warning,
    variant = "pending",
    children,
    actions,
}: {
    title: string;
    tag?: string;
    badge?: string;
    description?: string;
    warning?: string;
    variant?: "pending" | "done" | "cancelled" | "error";
    children?: ReactNode;
    actions?: ReactNode;
}) {
    const style =
        variant === "done" || variant === "cancelled"
            ? {
                  borderColor: "var(--studio-line)",
                  background: "color-mix(in srgb, var(--studio-ink) 3%, var(--studio-panel-solid))",
              }
            : variant === "error"
                ? {
                      borderColor: "color-mix(in srgb, var(--studio-danger) 40%, var(--studio-line))",
                      background: "color-mix(in srgb, var(--studio-danger) 7%, var(--studio-panel-solid))",
                  }
                : {
                      borderColor: "color-mix(in srgb, var(--studio-warning) 40%, var(--studio-line))",
                      background: "color-mix(in srgb, var(--studio-warning) 7%, var(--studio-panel-solid))",
                  };
    const titleColor =
        variant === "done"
            ? "text-[var(--studio-success)]"
            : variant === "cancelled"
                ? "text-[var(--studio-muted)]"
                : variant === "error"
                    ? "text-[var(--studio-danger)]"
                    : "text-[var(--studio-warning)]";
    const icon =
        variant === "done" ? (
            <CheckCircle2 className="size-4 shrink-0" />
        ) : variant === "cancelled" ? (
            <XCircle className="size-4 shrink-0" />
        ) : (
            <CircleAlert className="size-4 shrink-0" />
        );
    return (
        <section className="mr-6 rounded-xl border p-3 text-xs text-[var(--studio-ink)]" style={style}>
            <div className="flex items-start justify-between gap-2">
                <div className={`flex min-w-0 flex-wrap items-center gap-1.5 font-medium ${titleColor}`}>
                    {icon}
                    <span className="truncate">{title}</span>
                    {tag ? (
                        <span className="rounded bg-[var(--studio-panel-solid)]/80 px-1.5 py-0.5 text-[10px] font-normal text-[var(--studio-muted)]">
                            {tag}
                        </span>
                    ) : null}
                </div>
                {badge ? <span className="shrink-0 text-[11px] font-medium text-[var(--studio-muted)]">{badge}</span> : null}
            </div>
            {description ? <p className="mt-1.5 whitespace-pre-line leading-5 text-[var(--studio-text)] opacity-90">{description}</p> : null}
            {warning ? <p className="mt-1 text-[11px] text-[var(--studio-warning)]">{warning}</p> : null}
            {children ? <div className="mt-2">{children}</div> : null}
            {actions ? <div className="mt-2.5 flex justify-end gap-1.5">{actions}</div> : null}
        </section>
    );
}

export type NanaContextUsageSegment = {
    key: string;
    label: string;
    color: string;
    tokens: number;
};

export type NanaContextUsage = {
    /** 当前会话上下文窗口上限（Token 数，默认 32000）。 */
    maxTokens: number;
    /** 各部分上下文占用明细。 */
    segments: NanaContextUsageSegment[];
};

function formatTokenCount(tokens: number): string {
    if (tokens >= 1000) {
        return `${(tokens / 1000).toFixed(1)}K`;
    }
    return `${Math.round(tokens)}`;
}

/**
 * 统一的「上下文用量」环形指示器 + 点击详情弹层：
 * 展示总百分比、已使用/上限 Token、分段彩色进度条及各类别占比明细。
 */
export function NanaContextUsagePopover({
    usage,
    triggerColor,
}: {
    usage: NanaContextUsage;
    triggerColor?: string;
}) {
    const [open, setOpen] = useState(false);
    const maxTokens = Math.max(1, usage.maxTokens);
    const usedTokens = usage.segments.reduce((sum, item) => sum + Math.max(0, item.tokens), 0);
    const rawPercent = (usedTokens / maxTokens) * 100;
    const clampedPercent = Math.min(100, Math.max(0, rawPercent));
    const ringPercent = Math.round(clampedPercent);
    const displayPercent = clampedPercent === 0 ? "0%" : `${clampedPercent.toFixed(1)}%`;

    const radius = 6;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - clampedPercent / 100);

    const rows = usage.segments.map((item) => {
        const pct = Math.min(100, Math.max(0, (Math.max(0, item.tokens) / maxTokens) * 100));
        return { ...item, percent: pct };
    });

    const popoverContent = (
        <div className="w-[260px] select-none">
            <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--studio-muted)]">上下文用量</span>
                <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                    aria-label="关闭上下文用量面板"
                >
                    <X className="size-3.5" />
                </button>
            </div>

            <div className="mt-2 flex items-baseline gap-2">
                <span className="text-xl font-semibold leading-none tabular-nums text-[var(--studio-ink)]">
                    {displayPercent}
                </span>
                <span className="text-xs tabular-nums text-[var(--studio-muted)]">
                    已使用 {formatTokenCount(usedTokens)} / {formatTokenCount(maxTokens)}
                </span>
            </div>

            <div className="mt-2.5 flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-[var(--studio-surface-soft)]">
                {rows
                    .filter((item) => item.percent > 0)
                    .map((item) => (
                        <span
                            key={item.key}
                            className="h-full rounded-full transition-[width] duration-200"
                            style={{
                                width: `${Math.max(item.percent, 1.2)}%`,
                                background: item.color,
                            }}
                            title={`${item.label}：${item.percent.toFixed(1)}%`}
                        />
                    ))}
            </div>

            <div className="mt-3.5 space-y-2">
                {rows.map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex min-w-0 items-center gap-2 text-[var(--studio-text)]">
                            <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ background: item.color }}
                                aria-hidden="true"
                            />
                            <span className="truncate">{item.label}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-[var(--studio-muted)]">
                            {item.percent.toFixed(1)}%
                        </span>
                    </div>
                ))}
            </div>

            {clampedPercent >= 80 ? (
                <div className="mt-3 border-t border-[var(--studio-line)] pt-2 text-[11px] text-amber-600 dark:text-amber-400">
                    上下文接近上限，建议开启新对话释放空间
                </div>
            ) : null}
        </div>
    );

    return (
        <Popover
            trigger="click"
            placement="topRight"
            open={open}
            onOpenChange={setOpen}
            content={popoverContent}
        >
            <button
                type="button"
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px]! tabular-nums text-[var(--studio-muted)]! transition-colors hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]!"
                style={triggerColor ? { color: triggerColor } : undefined}
                title={`上下文用量 ${displayPercent}（点击查看明细）`}
                aria-label={`上下文用量 ${displayPercent}`}
            >
                <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90" aria-hidden="true">
                    <circle cx="8" cy="8" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
                    <circle
                        cx="8"
                        cy="8"
                        r={radius}
                        fill="none"
                        stroke={clampedPercent >= 80 ? "#f59e0b" : "currentColor"}
                        strokeWidth="2"
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                        strokeLinecap="round"
                    />
                </svg>
                <span className="hidden @[295px]:inline">{ringPercent}%</span>
            </button>
        </Popover>
    );
}

/**
 * 与画布 `AgentChatComposer` 一致的底部圆角输入卡片容器：
 * 顶部上下文胶囊、无边框输入区、底部左侧快捷工具胶囊 + 右侧内联模型选择器、上下文用量环与圆形发送按钮。
 */
export function NanaComposerShell({
    topBar,
    extraBar,
    value,
    placeholder,
    disabled,
    sending,
    canSubmit,
    leftControls,
    rightControls,
    contextUsage,
    submitIcon,
    submitLabel,
    onChange,
    onSubmit,
    onStop,
}: {
    topBar?: ReactNode;
    extraBar?: ReactNode;
    value: string;
    placeholder: string;
    disabled?: boolean;
    sending?: boolean;
    canSubmit: boolean;
    leftControls?: ReactNode;
    rightControls?: ReactNode;
    contextUsage?: NanaContextUsage;
    submitIcon?: ReactNode;
    submitLabel?: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    onStop?: () => void;
}) {
    const translate = useTranslation();
    return (
        <div className="shrink-0 border-t border-[var(--studio-line)] px-2 pb-2 pt-2">
            <div className="@container rounded-2xl border border-[var(--studio-line-strong)] bg-[var(--studio-panel-solid)] p-3 shadow-lg transition-colors focus-within:border-[var(--studio-primary-line)]">
                {topBar ? <div className="mb-2 flex flex-wrap items-center gap-1.5">{topBar}</div> : null}
                {extraBar ? <div className="mb-2">{extraBar}</div> : null}

                <textarea
                    rows={2}
                    value={value}
                    disabled={disabled}
                    onChange={(event) => onChange(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            if (canSubmit && !sending) onSubmit();
                        }
                    }}
                    placeholder={placeholder}
                    className="w-full resize-none bg-transparent text-sm leading-6 text-[var(--studio-ink)] outline-none placeholder:text-[var(--studio-faint)] disabled:opacity-60"
                />

                <div className="mt-2 flex items-center justify-between gap-1.5">
                    <div className="flex shrink-0 items-center gap-1">{leftControls}</div>
                    <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1">
                        {rightControls}
                        {contextUsage ? <NanaContextUsagePopover usage={contextUsage} /> : null}
                        {sending && onStop ? (
                            <Button
                                type="default"
                                shape="circle"
                                size="small"
                                danger
                                icon={<Square className="size-3 fill-current" />}
                                onClick={onStop}
                                aria-label="停止生成"
                                title="停止生成"
                            />
                        ) : (
                            <Button
                                type="primary"
                                shape="circle"
                                size="small"
                                loading={sending}
                                disabled={!canSubmit}
                                icon={submitIcon ?? <ArrowUp className="size-4" />}
                                onClick={onSubmit}
                                aria-label={submitLabel || translate("canvas.send")}
                                title={submitLabel || translate("canvas.send")}
                            />
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

/** 娜娜助手右侧折叠窄条默认宽度（px）。 */
export const NANA_COLLAPSED_RAIL_WIDTH = 44;

/** 剧本与漫剧工作台共用的右侧娜娜助手折叠窄条：点击任意区域即可展开原面板。 */
export function NanaCollapsedRail({
    label,
    active = false,
    badgeCount = 0,
    onExpand,
}: {
    label: string;
    active?: boolean;
    badgeCount?: number;
    onExpand: () => void;
}) {
    return (
        <Tooltip title={`点击展开${label}`} placement="left">
            <button
                type="button"
                onClick={onExpand}
                aria-label={`展开${label}`}
                className="flex h-full w-full cursor-pointer flex-col items-center gap-2.5 bg-[var(--studio-rail)] px-1 py-3 text-[var(--studio-muted)]! transition-colors hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--studio-action)]"
            >
                <PanelRightOpen className="size-4 shrink-0" aria-hidden="true" />
                <span className="h-px w-5 shrink-0 bg-[var(--studio-line)]" aria-hidden="true" />
                <span
                    className={`size-1.5 shrink-0 rounded-full ${active ? "animate-pulse bg-[var(--studio-success)] motion-reduce:animate-none" : "bg-[var(--studio-action)]"}`}
                    aria-hidden="true"
                />
                <span className="select-none text-xs! font-medium tracking-[0.18em] [writing-mode:vertical-rl]">
                    {label}
                </span>
                {badgeCount > 0 ? (
                    <span className="mt-0.5 inline-flex min-w-5 shrink-0 items-center justify-center rounded-full border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-1 py-0.5 font-mono text-[10px]! leading-none tabular-nums text-[var(--studio-action)]!">
                        {badgeCount > 99 ? "99+" : badgeCount}
                    </span>
                ) : null}
            </button>
        </Tooltip>
    );
}
