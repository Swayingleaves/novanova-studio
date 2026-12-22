"use client";

import { useContext, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App } from "antd";
import { Eye, Film, RefreshCw, XCircle } from "lucide-react";
import { WorkView } from "../ecommerce/work-panels";
import {
    JOB_STATUS_LABELS,
    viralCloneModes,
    type ViralCloneKey,
} from "@/features/viral-clone/modes";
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
    const modeLabel = viralCloneModes.find((m) => m.key === job.toolKey)?.name || job.toolKey;
    const isActive = ACTIVE_STATUSES.has(job.status);
    const isWaiting =
        job.status === "waitingScript" ||
        job.status === "waitingFrames" ||
        job.status === "composing";
    const cover = job.resultCoverUrl || job.sourceCoverUrl;

    return (
        <article className="flex flex-col gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                    <span className="rounded-md bg-[var(--studio-surface-raised)] px-2 py-0.5 font-medium text-[var(--studio-title)]">
                        {modeLabel}
                    </span>
                    <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                            job.status === "success"
                                ? "bg-[var(--studio-primary-soft)] text-[var(--studio-action)]"
                                : isWaiting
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

            {job.resultUrl ? (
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
                            {JOB_STATUS_LABELS[job.status] || job.status}
                            {isActive ? ` · ${job.progress}%` : ""}
                        </strong>
                        {(isActive || isWaiting) && (
                            <progress className="h-1.5 w-full accent-[var(--studio-action)]" value={job.progress} max={100} />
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
                                ? "去合成成片"
                                : "查看详情 / 双屏对比"}
                </button>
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
    toolKey?: ViralCloneKey | "";
    onOpenDetail: (jobId: string) => void;
}) {
    const client = useQueryClient();
    const { setActive } = useContext(WorkView);
    const [status, setStatus] = useState("");
    const [page, setPage] = useState(1);

    const { data, error } = useQuery({
        queryKey: [...viralCloneHistoryKey(), toolKey, status, page],
        queryFn: () => listViralCloneJobs(toolKey, status, page),
        refetchInterval: (query) => (query.state.data?.active ? 3000 : false),
    });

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
