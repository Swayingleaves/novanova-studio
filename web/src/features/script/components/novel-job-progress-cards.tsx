"use client";

import { Progress } from "antd";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { NanaTaskTimeline } from "@/shared/components/nana-agent-ui";
import { creditAmount, creditText, type CreditAmount } from "@/shared/lib/credit-amounts";
import { formatTokenCount } from "@/shared/lib/token-billing";
import type {
    EpisodeBodiesJob,
    StoryBibleJob,
    StoryBibleUnitProgress,
    WholeBookAdaptationJob,
} from "../types";

type TimelineHeaderStatus = "running" | "done" | "failed" | "warning";

type TimelineCardStatus = "pending" | TimelineHeaderStatus;

type TimelineCardItem = {
    id: string;
    name: string;
    meta?: string;
    status: TimelineCardStatus;
    statusText?: string;
    detail?: ReactNode;
};

const STORY_BIBLE_JOB_STATUS_LABELS: Record<StoryBibleJob["status"], string> = {
    queued: "排队中",
    running: "分析中",
    retryable: "已中断可续跑",
    completed: "已完成",
    partial: "部分完成",
    failed: "已失败",
    canceled: "已取消",
};

const STORY_BIBLE_STAGE_LABELS: Record<string, string> = {
    extract: "分批提取",
    book: "故事线归纳",
    done: "已完成",
};

const ADAPTATION_STATUS_LABELS: Record<WholeBookAdaptationJob["status"], string> = {
    queued: "排队中",
    running: "生成中",
    awaiting: "待人工确认",
    completed: "已完成",
    failed: "已失败",
    canceled: "已取消",
};

const WHOLE_BOOK_PHASE_LABELS: Record<string, string> = {
    materials: "素材归纳与策略",
    planning: "统一规划",
    drafts: "草稿整理",
};

function mapStoryBibleUnitStatus(unit: StoryBibleUnitProgress): TimelineCardStatus {
    if (unit.status === "completed") return "done";
    if (unit.status === "running") return "running";
    if (unit.status === "split" || unit.status === "gap") return "warning";
    return "pending";
}

function formatStoryBibleUnitStatusText(unit: StoryBibleUnitProgress): string {
    const credits = creditAmount(unit.consumedCredits || 0);
    if (unit.status === "completed") {
        if (credits.greaterThan(0)) return `-${creditText(credits)} 积分`;
        return (unit.totalTokens || 0) > 0 ? "免费" : "已完成";
    }
    if (unit.status === "split") {
        return credits.greaterThan(0) ? `已拆批 · -${creditText(credits)} 积分` : "已拆批";
    }
    if (unit.status === "gap") return "未覆盖";
    if (unit.status === "running") return "分析中…";
    return "排队中";
}

function mapAdaptationUnitStatus(status: string): TimelineCardStatus {
    if (status === "completed") return "done";
    if (status === "running") return "running";
    if (status === "failed") return "failed";
    return "pending";
}

function formatAdaptationUnitStatusText(
    status: string,
    consumedCredits: CreditAmount,
    totalTokens: number,
    runningText: string,
): string {
    const credits = creditAmount(consumedCredits || 0);
    if (status === "completed") {
        if (credits.greaterThan(0)) return `-${creditText(credits)} 积分`;
        return (totalTokens || 0) > 0 ? "免费" : "已完成";
    }
    if (status === "running") return runningText;
    if (status === "failed") return "失败";
    return "排队中";
}

/**
 * 通用小说后台任务进度卡片布局（复用 NanaTaskTimeline 样式，统一展示进度、每步积分与刷新按钮）。
 */
function NovelJobTimelineCard({
    title,
    status,
    processed,
    total,
    credits,
    active,
    defaultExpanded = true,
    items,
    refreshing,
    onRefresh,
}: {
    title: string;
    status: TimelineHeaderStatus;
    processed: number;
    total: number;
    credits: CreditAmount;
    active: boolean;
    defaultExpanded?: boolean;
    items: TimelineCardItem[];
    refreshing: boolean;
    onRefresh: () => void;
}) {
    const totalCredits = creditAmount(credits || 0);
    const percent = total > 0 ? Math.min(99, Math.round((processed / total) * 100)) : 0;
    const creditSummary = totalCredits.greaterThan(0) ? `累计 ${creditText(totalCredits)} 积分` : "累计 0 积分";
    const summaryText = total > 0 ? `${processed}/${total} · ${creditSummary}` : creditSummary;

    return (
        <NanaTaskTimeline
            title={title}
            status={status}
            summary={summaryText}
            defaultExpanded={defaultExpanded}
            maxBodyHeight={240}
            items={items}
            footer={
                <div className="flex w-full flex-wrap items-center gap-2 text-[11px] text-[var(--studio-muted)]">
                    <span className="font-medium text-[var(--studio-ink)]">
                        {totalCredits.greaterThan(0) ? `累计实扣 ${creditText(totalCredits)} 积分` : "按 Token 实时结算"}
                    </span>
                    {active ? (
                        <Progress
                            percent={percent}
                            size="small"
                            showInfo={false}
                            className="min-w-16 flex-1"
                            strokeColor="var(--studio-primary)"
                        />
                    ) : (
                        <span className="flex-1" />
                    )}
                    <button
                        type="button"
                        disabled={refreshing}
                        onClick={onRefresh}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-muted)]! transition-colors hover:border-[var(--studio-primary-line)] hover:text-[var(--studio-ink)]! disabled:opacity-50"
                    >
                        <RefreshCw className={`size-3 ${refreshing ? "animate-spin" : ""}`} />
                        <span>刷新进度</span>
                    </button>
                </div>
            }
        />
    );
}

/**
 * 右侧 Nana 对话流内的世界知识库实时分析进度卡片：
 * 展示分批/归纳各步骤的实时状态、Token 用量与每步消费积分，并支持新建对话后自动重载恢复展示。
 */
export function StoryBibleLiveProgressCard({
    job,
    defaultExpanded = true,
    refreshing,
    onRefresh,
}: {
    job: StoryBibleJob;
    defaultExpanded?: boolean;
    refreshing: boolean;
    onRefresh: () => void;
}) {
    const active = ["queued", "running"].includes(job.status);
    const totalCredits = creditAmount(job.credits || 0);
    const timelineStatus: TimelineHeaderStatus = active
        ? "running"
        : job.status === "completed"
            ? "done"
            : job.status === "retryable" || job.status === "partial"
                ? "warning"
                : "failed";

    const items: TimelineCardItem[] = (job.units && job.units.length > 0)
        ? job.units.map((unit) => {
            const metaParts = [
                unit.detail,
                unit.totalTokens > 0 ? `${formatTokenCount(unit.totalTokens)} tokens` : "",
            ].filter(Boolean);
            return {
                id: unit.id,
                name: unit.label,
                meta: metaParts.join(" · ") || undefined,
                status: mapStoryBibleUnitStatus(unit),
                statusText: formatStoryBibleUnitStatusText(unit),
            };
        })
        : [{
            id: `${job.jobId}:summary`,
            name: `${STORY_BIBLE_STAGE_LABELS[job.stage] || job.stage}（${job.processedUnits} / ${job.totalUnits || "?"}）`,
            meta: `${job.billableChars.toLocaleString("zh-CN")} 字符`,
            status: active ? "running" : job.status === "completed" ? "done" : "warning",
            statusText: totalCredits.greaterThan(0)
                ? `-${creditText(totalCredits)} 积分`
                : (STORY_BIBLE_JOB_STATUS_LABELS[job.status] || job.status),
        }];

    return (
        <NovelJobTimelineCard
            title={`世界知识库分析 · ${STORY_BIBLE_JOB_STATUS_LABELS[job.status] || job.status}`}
            status={timelineStatus}
            processed={job.processedUnits}
            total={job.totalUnits}
            credits={job.credits}
            active={active}
            defaultExpanded={defaultExpanded}
            items={items}
            refreshing={refreshing}
            onRefresh={onRefresh}
        />
    );
}

/**
 * 右侧 Nana 对话流内的全书拆解实时进度卡片：
 * 展示素材提炼/全书策略/概览大纲/人物地点/事件取舍/逐集规划各单元状态与单步积分消耗。
 */
export function WholeBookLiveProgressCard({
    job,
    defaultExpanded = true,
    refreshing,
    onRefresh,
}: {
    job: WholeBookAdaptationJob;
    defaultExpanded?: boolean;
    refreshing: boolean;
    onRefresh: () => void;
}) {
    const active = ["queued", "running"].includes(job.status);
    const totalCredits = creditAmount(job.credits || 0);
    const phaseLabel = WHOLE_BOOK_PHASE_LABELS[job.phase] || job.phase;
    const statusLabel = ADAPTATION_STATUS_LABELS[job.status] || job.status;
    const timelineStatus: TimelineHeaderStatus = active
        ? "running"
        : job.status === "completed"
            ? "done"
            : job.status === "awaiting"
                ? "warning"
                : "failed";

    const items: TimelineCardItem[] = (job.units && job.units.length > 0)
        ? job.units.map((unit) => {
            const metaParts = [
                unit.detail,
                unit.totalTokens > 0 ? `${formatTokenCount(unit.totalTokens)} tokens` : "",
            ].filter(Boolean);
            return {
                id: unit.key,
                name: unit.label,
                meta: metaParts.join(" · ") || undefined,
                status: mapAdaptationUnitStatus(unit.status),
                statusText: formatAdaptationUnitStatusText(unit.status, unit.consumedCredits, unit.totalTokens, "生成中…"),
            };
        })
        : [{
            id: `${job.jobId}:summary`,
            name: `${phaseLabel}（${job.processedUnits} / ${job.totalUnits || "?"}）`,
            meta: job.lockedEpisodeCount > 0 ? `固定 ${job.lockedEpisodeCount} 集` : undefined,
            status: active ? "running" : job.status === "completed" ? "done" : job.status === "awaiting" ? "warning" : "failed",
            statusText: totalCredits.greaterThan(0) ? `-${creditText(totalCredits)} 积分` : statusLabel,
        }];

    return (
        <NovelJobTimelineCard
            title={`全书改编 · ${phaseLabel} · ${statusLabel}`}
            status={timelineStatus}
            processed={job.processedUnits}
            total={job.totalUnits}
            credits={job.credits}
            active={active}
            defaultExpanded={defaultExpanded}
            items={items}
            refreshing={refreshing}
            onRefresh={onRefresh}
        />
    );
}

/**
 * 右侧 Nana 对话流内的逐集正文批量生成进度卡片：
 * 展示每一集正文生成状态、Token 用量与单集消耗积分。
 */
export function EpisodeBodiesLiveProgressCard({
    job,
    defaultExpanded = true,
    refreshing,
    onRefresh,
}: {
    job: EpisodeBodiesJob;
    defaultExpanded?: boolean;
    refreshing: boolean;
    onRefresh: () => void;
}) {
    const active = ["queued", "running"].includes(job.status);
    const totalCredits = creditAmount(job.credits || 0);
    const statusLabel = ADAPTATION_STATUS_LABELS[job.status] || job.status;
    const timelineStatus: TimelineHeaderStatus = active
        ? "running"
        : job.status === "completed"
            ? "done"
            : job.status === "canceled"
                ? "warning"
                : "failed";

    const items: TimelineCardItem[] = (job.units && job.units.length > 0)
        ? job.units.map((unit) => {
            const metaParts = [
                unit.detail,
                unit.totalTokens > 0 ? `${formatTokenCount(unit.totalTokens)} tokens` : "",
            ].filter(Boolean);
            return {
                id: unit.key,
                name: unit.label,
                meta: metaParts.join(" · ") || undefined,
                status: mapAdaptationUnitStatus(unit.status),
                statusText: formatAdaptationUnitStatusText(unit.status, unit.consumedCredits, unit.totalTokens, "生成中…"),
            };
        })
        : [{
            id: `${job.jobId}:summary`,
            name: `逐集正文批量（${job.processedEpisodes} / ${job.totalEpisodes || "?"} 集）`,
            meta: job.mode === "apply" ? "生成后立即写入剧本" : "生成为待审草稿",
            status: active ? "running" : job.status === "completed" ? "done" : "failed",
            statusText: totalCredits.greaterThan(0) ? `-${creditText(totalCredits)} 积分` : statusLabel,
        }];

    const firstEpisode = job.units?.[0]?.episodeNumber;
    const lastEpisode = job.units && job.units.length > 0 ? job.units[job.units.length - 1]?.episodeNumber : undefined;
    const scope = firstEpisode != null
        ? (job.units && job.units.length > 1 && lastEpisode != null && lastEpisode !== firstEpisode
            ? `第 ${firstEpisode}~${lastEpisode} 集`
            : `第 ${firstEpisode} 集`)
        : "";
    const cardTitle = scope ? `逐集正文生成 · ${scope} · ${statusLabel}` : `逐集正文生成 · ${statusLabel}`;

    return (
        <NovelJobTimelineCard
            title={cardTitle}
            status={timelineStatus}
            processed={job.processedEpisodes}
            total={job.totalEpisodes}
            credits={job.credits}
            active={active}
            defaultExpanded={defaultExpanded}
            items={items}
            refreshing={refreshing}
            onRefresh={onRefresh}
        />
    );
}
