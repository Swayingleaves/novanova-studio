"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App } from "antd";
import { Eye, Film, RefreshCw, Sparkles, XCircle } from "lucide-react";
import { WorkView } from "../ecommerce/work-panels";
import {
    JOB_STATUS_LABELS,
    viralCloneModes,
    type ViralCloneKey,
} from "@/features/viral-clone/modes";
import { notifyCompletedViralCloneJob } from "@/features/ai-task/lib/task-completion-notification";
import {
    subscribeComposeComplete,
    useComposeQueueStore,
} from "@/features/viral-clone/compose-queue-store";
import { isWebCodecsSupported } from "@/features/media/browser-media";
import {
    cancelViralCloneJob,
    listViralCloneJobs,
    type ViralCloneJobSummary,
} from "@/services/api/viral-clone";
import { viralCloneHistoryKey } from "./clone-detail-drawer";

const FILTER_LABELS: Record<string, string> = {
    "": "全部",
    running: "进行中",
    waiting: "待确认",
    success: "已完成",
    failed: "失败",
    canceled: "已取消",
};

const ACTIVE_STATUSES = new Set([
    "pending",
    "analyzing",
    "generatingFrames",
    "generatingVideos",
]);

function JobCard({
    job,
    onOpenDetail,
    onRefresh,
}: {
    job: ViralCloneJobSummary;
    onOpenDetail: (jobId: string) => void;
    onRefresh: () => void;
}) {
    const { modal, message } = App.useApp();
    const [busy, setBusy] = useState(false);
    const composeProgress = useComposeQueueStore((state) => state.progressByJobId[job.jobId]);
    const composeFailed = useComposeQueueStore((state) => state.failedByJobId[job.jobId]);
    const externalTab = useComposeQueueStore((state) => Boolean(state.externalTabJobIds[job.jobId]));
    const enqueueCompose = useComposeQueueStore((state) => state.enqueueCompose);
    const abortCompose = useComposeQueueStore((state) => state.abortCompose);

    const modeLabel =
        job.toolKey === "templateHub"
            ? job.templateTitle || "复刻模板"
            : viralCloneModes.find((m) => m.key === (job.toolKey === "multiShot" ? "singleShot" : job.toolKey))?.name ||
              job.toolKey;
    const isActive = ACTIVE_STATUSES.has(job.status);
    const isWaiting =
        job.status === "waitingScript" ||
        job.status === "waitingFrames" ||
        job.status === "composing";
    const cover = job.resultCoverUrl || job.sourceCoverUrl;
    // 仅当任务真正处于 success 状态时展示成片视频，避免重做/重合成期间误把旧成片当新成片。
    const showResultVideo = job.status === "success" && Boolean(job.resultUrl);

    return (
        <article className="flex flex-col gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                    <span className="rounded-md bg-[var(--studio-surface-raised)] px-2 py-0.5 font-medium text-[var(--studio-title)]">
                        {modeLabel}
                    </span>
                    <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                            job.status === "success" || isWaiting
                                ? "bg-[var(--studio-primary-soft)] text-[var(--studio-action)]"
                                : "bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]"
                        }`}
                    >
                        {JOB_STATUS_LABELS[job.status] || job.status}
                    </span>
                </div>
                <span className="text-[var(--studio-muted)]">
                    {new Date(job.createdAt).toLocaleString()}
                </span>
            </div>

            {showResultVideo ? (
                <video
                    src={job.resultUrl}
                    poster={job.resultCoverUrl}
                    controls
                    playsInline
                    className="max-h-60 w-full rounded-lg bg-[var(--studio-surface)] object-contain"
                />
            ) : (
                <div className="relative flex min-h-40 flex-col items-center justify-center gap-2 overflow-hidden rounded-lg bg-[var(--studio-surface)] p-4 text-center">
                    {cover && (
                        <img
                            src={cover}
                            alt=""
                            className="pointer-events-none absolute inset-0 size-full object-cover opacity-20"
                        />
                    )}
                    <div className="relative z-10 w-full max-w-xs space-y-2">
                        <strong className="block text-sm text-[var(--studio-title)]">
                            {composeProgress
                                ? externalTab
                                    ? `正在其他标签页合片 · ${composeProgress.percent}%`
                                    : `正在本地合片 · ${composeProgress.percent}%`
                                : externalTab
                                    ? "正在其他标签页合片中…"
                                    : `${JOB_STATUS_LABELS[job.status] || job.status}${isActive ? ` · ${job.progress}%` : ""}`}
                        </strong>
                        {(isActive || isWaiting || composeProgress) && (
                            <progress
                                className="h-1.5 w-full accent-[var(--studio-action)]"
                                value={composeProgress ? composeProgress.percent : job.progress}
                                max={100}
                            />
                        )}
                        {composeProgress && (
                            <p className="text-[11px] text-[var(--studio-muted)]">{composeProgress.message}</p>
                        )}
                        {job.status === "composing" && composeFailed && !composeProgress && (
                            <p className="line-clamp-2 text-[11px] text-[var(--studio-action)]">
                                自动合片暂停：{composeFailed}
                            </p>
                        )}
                        {job.shotCount > 0 && (
                            <p className="text-xs text-[var(--studio-muted)]">
                                镜头进度：{job.completedShots} / {job.shotCount}
                            </p>
                        )}
                        {job.errorMessage && (
                            <p className="line-clamp-2 text-xs text-[var(--studio-muted)]">{job.errorMessage}</p>
                        )}
                    </div>
                </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => onOpenDetail(job.jobId)}
                        className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--studio-surface-raised)] px-3 py-1.5 text-xs! font-medium text-[var(--studio-title)]! hover:bg-[var(--studio-primary-soft)] hover:text-[var(--studio-action)]!"
                    >
                        <Eye size={14} />
                        {job.status === "waitingScript"
                            ? "去确认脚本"
                            : job.status === "waitingFrames"
                                ? "去确认首帧图"
                                : job.status === "composing"
                                    ? "查看详情 / 合片"
                                    : "查看详情 / 对比"}
                    </button>
                    {job.status === "composing" && composeFailed && !composeProgress && isWebCodecsSupported() && (
                        <button
                            type="button"
                            onClick={() => enqueueCompose(job.jobId, { force: true, priority: "front" })}
                            className="flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--studio-action)] px-2.5 py-1.5 text-xs! font-medium text-[var(--studio-action-foreground)]!"
                        >
                            <Sparkles size={13} />重试合片
                        </button>
                    )}
                </div>
                {(isActive || isWaiting) && (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                            modal.confirm({
                                title: "停止爆款复刻任务",
                                centered: true,
                                content: "将取消进行中的子任务，已完成子步骤不退费，未开始步骤不再扣费。",
                                okText: "确认停止",
                                cancelText: "继续执行",
                                okButtonProps: { danger: true },
                                onOk: async () => {
                                    setBusy(true);
                                    try {
                                        abortCompose(job.jobId);
                                        await cancelViralCloneJob(job.jobId);
                                        onRefresh();
                                        message.success("已停止任务并取消进行中的子任务");
                                    } catch (reason) {
                                        message.error((reason as Error).message || "停止任务失败");
                                    } finally {
                                        setBusy(false);
                                    }
                                },
                            });
                        }}
                        className="flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-raised)]"
                    >
                        <XCircle size={14} />停止任务
                    </button>
                )}
            </div>
        </article>
    );
}

export function CloneHistory({
    toolKey = "",
    onOpenDetail,
}: {
    toolKey?: ViralCloneKey | "templateHub" | "";
    onOpenDetail: (jobId: string) => void;
}) {
    const client = useQueryClient();
    const { setActive } = useContext(WorkView);
    const enqueueCompose = useComposeQueueStore((state) => state.enqueueCompose);
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);
    const prevStatusByJobIdRef = useRef<Map<string, string>>(new Map());

    const { data, error } = useQuery({
        queryKey: [...viralCloneHistoryKey(), toolKey, status, page],
        queryFn: () => listViralCloneJobs(toolKey, status, page),
        refetchInterval: (query) => (query.state.data?.active ? 3000 : false),
    });

    // 监听全局合片完成事件（含其他标签页），自动刷新列表与详情。
    useEffect(() => {
        return subscribeComposeComplete(() => {
            void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
        });
    }, [client]);

    // 侦测到非合片路径（直出/单镜直通）状态跃迁为 success 时触发完成提醒（跨标签页按 jobId 去重）。
    useEffect(() => {
        if (!data?.items?.length) return;
        for (const item of data.items) {
            const prev = prevStatusByJobIdRef.current.get(item.jobId);
            if (prev && prev !== "success" && item.status === "success") {
                notifyCompletedViralCloneJob(item.jobId);
            }
            prevStatusByJobIdRef.current.set(item.jobId, item.status);
        }
    }, [data?.items]);

    // 侦测到 composing 任务自动入队单例串行合片队列（受失败熔断与 Web Locks 跨标签互斥保护）。
    useEffect(() => {
        if (!data?.items?.length || !isWebCodecsSupported()) return;
        for (const item of data.items) {
            if (item.status === "composing") {
                enqueueCompose(item.jobId);
            }
        }
    }, [data?.items, enqueueCompose]);

    useEffect(() => {
        setActive((data?.active || 0) + (data?.waiting || 0));
    }, [data?.active, data?.waiting, setActive]);

    useEffect(() => {
        if (data && page > 1 && data.total <= (page - 1) * 20) {
            setPage(page - 1);
        }
    }, [data, page]);

    const refresh = () => {
        void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
    };

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="studio-title font-semibold">复刻作品 · {data?.total ?? "…"}</h2>
                <div className="flex flex-wrap items-center gap-1">
                    {Object.keys(FILTER_LABELS).map((key) => (
                        <button
                            key={key}
                            type="button"
                            aria-pressed={key === status}
                            onClick={() => {
                                setStatus(key);
                                setPage(1);
                            }}
                            className="cursor-pointer rounded-full px-2.5 py-1.5 text-xs! aria-pressed:bg-[var(--studio-panel)] aria-pressed:font-semibold aria-pressed:text-[var(--studio-action)]!"
                        >
                            {FILTER_LABELS[key]}
                            {key === "running" && data?.active ? ` ${data.active}` : ""}
                            {key === "waiting" && data?.waiting ? ` ${data.waiting}` : ""}
                        </button>
                    ))}
                    <button
                        type="button"
                        aria-label="刷新列表"
                        onClick={refresh}
                        className="cursor-pointer rounded-full p-1.5 text-xs! text-[var(--studio-muted)]! hover:bg-[var(--studio-panel)]"
                    >
                        <RefreshCw size={14} />
                    </button>
                </div>
            </div>

            {error ? (
                <p role="alert" className="text-sm">{error.message}</p>
            ) : !data ? (
                <p className="text-sm text-[var(--studio-muted)]">正在加载作品…</p>
            ) : !data.total ? (
                <div className="grid min-h-[45vh] place-content-center justify-items-center gap-3 text-center text-sm text-[var(--studio-muted)]">
                    <Film strokeWidth={1.4} size={36} />
                    <p>{status ? "没有符合条件的复刻作品" : "上传参考视频并开始复刻后，作品会显示在这里"}</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-4 @min-[580px]:grid-cols-2">
                    {data.items.map((job) => (
                        <JobCard
                            key={job.jobId}
                            job={job}
                            onOpenDetail={onOpenDetail}
                            onRefresh={refresh}
                        />
                    ))}
                </div>
            )}

            {data && data.total > 20 && (
                <div className="my-4 flex items-center justify-center gap-4 text-xs">
                    <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage(page - 1)}
                        className="cursor-pointer p-2 text-xs! disabled:opacity-40"
                    >
                        上一页
                    </button>
                    <span>
                        {page} / {Math.ceil(data.total / 20)}
                    </span>
                    <button
                        type="button"
                        disabled={page * 20 >= data.total}
                        onClick={() => setPage(page + 1)}
                        className="cursor-pointer p-2 text-xs! disabled:opacity-40"
                    >
                        下一页
                    </button>
                </div>
            )}
        </div>
    );
}
