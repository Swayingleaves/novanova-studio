"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Drawer } from "antd";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import {
    BookmarkPlus,
    CheckCircle2,
    Download,
    Pause,
    Play,
    RefreshCw,
    RotateCcw,
    Sparkles,
    XCircle,
} from "lucide-react";
import {
    AUDIO_STRATEGY_OPTIONS,
    JOB_STATUS_LABELS,
    SHOT_STATUS_LABELS,
    viralCloneModes,
    type AudioStrategy,
} from "@/features/viral-clone/modes";
import {
    cancelViralCloneJob,
    confirmViralCloneFrames,
    confirmViralCloneScript,
    getViralCloneJob,
    recomposeViralCloneJob,
    regenerateViralCloneShotFrame,
    regenerateViralCloneShotVideo,
    type ShotScriptData,
    type ViralCloneInput,
    type ViralCloneJobDetail,
} from "@/services/api/viral-clone";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { downloadMedia } from "@/features/storage/services/media-download";
import { teamStorageKey } from "@/features/team/stores/use-team-store";

export const viralCloneHistoryKey = () => [teamStorageKey("viralCloneJobs")];

const ACTIVE_STATUSES = new Set([
    "pending",
    "analyzing",
    "generatingFrames",
    "generatingVideos",
    "composing",
]);

function StageBar({ status, progress }: { status: string; progress: number }) {
    const stages = [
        { key: "analyze", label: "1. 拆解分析", min: 5 },
        { key: "frame", label: "2. 首帧实景图", min: 35 },
        { key: "video", label: "3. 视频生成", min: 65 },
        { key: "compose", label: "4. 合片成片", min: 90 },
    ];
    return (
        <div className="space-y-2 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
            <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--studio-title)]">
                    当前状态：{JOB_STATUS_LABELS[status] || status}
                </span>
                <span className="text-[var(--studio-muted)]">{progress}%</span>
            </div>
            <progress className="h-1.5 w-full accent-[var(--studio-action)]" value={progress} max={100} />
            <div className="grid grid-cols-4 gap-1.5 text-[11px]">
                {stages.map((stage) => {
                    const reached = status === "success" || progress >= stage.min;
                    return (
                        <div
                            key={stage.key}
                            className={`rounded-md px-2 py-1 text-center ${
                                reached
                                    ? "bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-action)]"
                                    : "bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]"
                            }`}
                        >
                            {stage.label}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

export function CloneDetailDrawer({
    jobId,
    onClose,
    onReuse,
}: {
    jobId: string;
    onClose: () => void;
    onReuse?: (input: ViralCloneInput) => void;
}) {
    const client = useQueryClient();
    const addAsset = useAssetStore((state) => state.addAsset);
    const assets = useAssetStore((state) => state.assets);
    const sourceVideoRef = useRef<HTMLVideoElement>(null);
    const resultVideoRef = useRef<HTMLVideoElement>(null);
    const [syncPlaying, setSyncPlaying] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [scriptEdits, setScriptEdits] = useState<Record<number, ShotScriptData>>({});
    const [recomposeAudio, setRecomposeAudio] = useState<AudioStrategy>("native");

    const { data: job, isPending, error: loadError } = useQuery({
        queryKey: [...viralCloneHistoryKey(), "detail", jobId],
        queryFn: () => getViralCloneJob(jobId),
        refetchInterval: (query) => {
            const st = query.state.data?.status;
            return st && ACTIVE_STATUSES.has(st) ? 3000 : false;
        },
    });

    useEffect(() => {
        if (!job) return;
        setRecomposeAudio(job.audioStrategy || "native");
        const initial: Record<number, ShotScriptData> = {};
        for (const shot of job.shots) {
            initial[shot.shotIndex] = { ...shot.scriptData };
        }
        setScriptEdits(initial);
    }, [job]);

    async function refreshAll() {
        await client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
    }

    async function runAction(action: () => Promise<ViralCloneJobDetail>, successTip: string) {
        setBusy(true);
        setError("");
        setNotice("");
        try {
            await action();
            await refreshAll();
            setNotice(successTip);
        } catch (reason) {
            setError((reason as Error).message);
        } finally {
            setBusy(false);
        }
    }

    function toggleSyncCompare() {
        const src = sourceVideoRef.current;
        const dst = resultVideoRef.current;
        if (!src || !dst) return;
        if (syncPlaying) {
            src.pause();
            dst.pause();
            setSyncPlaying(false);
            return;
        }
        src.currentTime = 0;
        dst.currentTime = 0;
        void Promise.all([src.play(), dst.play()])
            .then(() => setSyncPlaying(true))
            .catch(() => setSyncPlaying(false));
    }

    const modeName = viralCloneModes.find((m) => m.key === job?.toolKey)?.name || "爆款复刻";
    const resultUrl = job?.resultData?.url;
    const resultStorageKey = job?.resultData?.storageKey;
    const allShotsHaveVideo = Boolean(job?.shots.length && job.shots.every((s) => Boolean(s.videoStorageKey)));
    const allShotsHaveFrame = Boolean(job?.shots.length && job.shots.every((s) => Boolean(s.frameStorageKey)));
    const alreadySavedAsset = Boolean(
        job && assets.some((asset) => asset.metadata?.viralCloneJobId === job.jobId),
    );

    return (
        <Drawer
            open
            onClose={onClose}
            size="large"
            styles={{ wrapper: { width: "min(94vw, 960px)" } }}
            title={
                <div className="flex flex-wrap items-center gap-2">
                    <span>{modeName} · 任务详情</span>
                    {job && (
                        <span className="rounded-full bg-[var(--studio-primary-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--studio-action)]">
                            {JOB_STATUS_LABELS[job.status] || job.status}
                        </span>
                    )}
                </div>
            }
        >
            {isPending && <p className="text-sm text-[var(--studio-muted)]">正在加载复刻详情…</p>}
            {loadError && <p role="alert" className="text-sm">{loadError.message}</p>}

            {job && (
                <div className="space-y-5 text-sm">
                    <StageBar status={job.status} progress={job.progress} />

                    {job.errorMessage && (
                        <div role="alert" className="rounded-xl border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] p-3 text-xs">
                            失败原因：{job.errorMessage}
                        </div>
                    )}
                    {error && <p role="alert" className="text-xs">{error}</p>}
                    {notice && <p role="status" className="text-xs text-[var(--studio-action)]">{notice}</p>}

                    {/* 原视频与成片双屏对比播放器 */}
                    <section className="space-y-2.5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="studio-title font-semibold">原视频 vs 复刻成片对比</h3>
                            {job.sourceVideoUrl && resultUrl && (
                                <button
                                    type="button"
                                    onClick={toggleSyncCompare}
                                    className="flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--studio-primary-soft)] px-3 py-1.5 text-xs! font-medium text-[var(--studio-action)]!"
                                >
                                    {syncPlaying ? <Pause size={14} /> : <Play size={14} />}
                                    {syncPlaying ? "暂停对比" : "同步对比播放"}
                                </button>
                            )}
                        </div>
                        <div className="grid gap-4 md:grid-cols-2">
                            <div className="space-y-1.5">
                                <span className="block text-xs text-[var(--studio-muted)]">原参考视频</span>
                                {job.sourceVideoUrl ? (
                                    <video
                                        ref={sourceVideoRef}
                                        src={job.sourceVideoUrl}
                                        controls
                                        playsInline
                                        onEnded={() => setSyncPlaying(false)}
                                        className="max-h-72 w-full rounded-lg bg-[var(--studio-surface)] object-contain"
                                    />
                                ) : (
                                    <div className="grid h-44 place-content-center rounded-lg bg-[var(--studio-surface)] text-xs text-[var(--studio-muted)]">
                                        暂无原视频预览
                                    </div>
                                )}
                            </div>
                            <div className="space-y-1.5">
                                <span className="block text-xs text-[var(--studio-muted)]">复刻成片</span>
                                {resultUrl ? (
                                    <video
                                        ref={resultVideoRef}
                                        src={resultUrl}
                                        poster={job.resultData?.coverUrl}
                                        controls
                                        playsInline
                                        onEnded={() => setSyncPlaying(false)}
                                        className="max-h-72 w-full rounded-lg bg-[var(--studio-surface)] object-contain"
                                    />
                                ) : (
                                    <div className="grid h-44 place-content-center rounded-lg bg-[var(--studio-surface)] text-xs text-[var(--studio-muted)]">
                                        {ACTIVE_STATUSES.has(job.status)
                                            ? `处理中（${job.progress}%）…`
                                            : job.status === "waitingScript"
                                                ? "等待您确认下方分镜脚本"
                                                : job.status === "waitingFrames"
                                                    ? "等待您确认下方首帧实景图"
                                                    : "暂未生成成片"}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* 成片导出、入库、音频重新合片与参数复用 */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                            <div className="flex flex-wrap items-center gap-2">
                                {resultStorageKey && (
                                    <>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => {
                                                void downloadMedia(
                                                    { storageKey: resultStorageKey, url: resultUrl },
                                                    `viral-clone-${job.jobId.slice(0, 8)}.mp4`,
                                                ).catch((reason) => setError((reason as Error).message));
                                            }}
                                            className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-surface)]"
                                        >
                                            <Download size={14} />下载成片
                                        </button>
                                        <button
                                            type="button"
                                            disabled={alreadySavedAsset || !resultUrl}
                                            onClick={() => {
                                                if (!resultUrl) return;
                                                addAsset({
                                                    kind: "video",
                                                    title: `${modeName} 成片`,
                                                    coverUrl: job.resultData?.coverUrl || "",
                                                    tags: ["爆款复刻"],
                                                    source: "爆款复刻",
                                                    data: {
                                                        url: resultUrl,
                                                        storageKey: resultStorageKey,
                                                        width: job.resultData?.width || 720,
                                                        height: job.resultData?.height || 1280,
                                                        bytes: 0,
                                                        mimeType: "video/mp4",
                                                    },
                                                    metadata: { viralCloneJobId: job.jobId },
                                                });
                                                setNotice("已保存到资产库");
                                            }}
                                            className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-surface)] disabled:opacity-50"
                                        >
                                            <BookmarkPlus size={14} />{alreadySavedAsset ? "已入资产库" : "保存到资产库"}
                                        </button>
                                    </>
                                )}
                                {onReuse && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onReuse(job.inputs);
                                            onClose();
                                        }}
                                        className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-surface)]"
                                    >
                                        <RotateCcw size={14} />复用参数
                                    </button>
                                )}
                                {(ACTIVE_STATUSES.has(job.status) ||
                                    job.status === "waitingScript" ||
                                    job.status === "waitingFrames") && (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                            if (!window.confirm("确认取消任务？已完成子步骤不退费，未开始步骤不再扣费。")) return;
                                            void runAction(() => cancelViralCloneJob(job.jobId), "任务已取消");
                                        }}
                                        className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-surface)]"
                                    >
                                        <XCircle size={14} />取消任务
                                    </button>
                                )}
                            </div>

                            {allShotsHaveVideo && (job.status === "success" || job.status === "failed") && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        aria-label="合片音频策略"
                                        value={recomposeAudio}
                                        onChange={(e) => setRecomposeAudio(e.target.value as AudioStrategy)}
                                        className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5 text-xs"
                                    >
                                        {AUDIO_STRATEGY_OPTIONS.map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                                {opt.label}
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                            void runAction(
                                                () => recomposeViralCloneJob(job.jobId, recomposeAudio),
                                                "已提交重新合片，请稍候查看成片",
                                            )
                                        }
                                        className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--studio-surface-raised)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-primary-soft)]"
                                    >
                                        <RefreshCw size={13} />重新合片
                                    </button>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* 整体拆解摘要 */}
                    {job.analysisSummary && (job.analysisSummary.overallStyle || job.analysisSummary.narrativeSummary) && (
                        <section className="space-y-1.5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4 text-xs">
                            <h3 className="studio-title text-sm font-semibold">视频拆解摘要</h3>
                            {job.analysisSummary.overallStyle && (
                                <p><strong className="text-[var(--studio-title)]">视觉调性：</strong>{job.analysisSummary.overallStyle}</p>
                            )}
                            {job.analysisSummary.pacing && (
                                <p><strong className="text-[var(--studio-title)]">镜头节奏：</strong>{job.analysisSummary.pacing}</p>
                            )}
                            {job.analysisSummary.narrativeSummary && (
                                <p><strong className="text-[var(--studio-title)]">内容结构：</strong>{job.analysisSummary.narrativeSummary}</p>
                            )}
                            {job.analysisSummary.characterGuidance && (
                                <p><strong className="text-[var(--studio-title)]">替换融合要点：</strong>{job.analysisSummary.characterGuidance}</p>
                            )}
                        </section>
                    )}

                    {/* 分镜脚本、首帧图确认与逐镜重做区 */}
                    {job.shots.length > 0 && (
                        <section className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="studio-title text-base font-semibold">
                                    分镜拆解与生成明细（共 {job.shots.length} 镜）
                                </h3>
                                {job.status === "waitingScript" && (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                            void runAction(
                                                () =>
                                                    confirmViralCloneScript(
                                                        job.jobId,
                                                        job.shots.map((shot) => ({
                                                            shotIndex: shot.shotIndex,
                                                            ...(scriptEdits[shot.shotIndex] || shot.scriptData),
                                                        })),
                                                    ),
                                                "脚本已确认，开始生成替换首帧实景图",
                                            )
                                        }
                                        className="flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--studio-action)] px-4 py-2 text-xs! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                    >
                                        <CheckCircle2 size={14} />确认脚本并生成首帧图
                                    </button>
                                )}
                                {job.status === "waitingFrames" && (
                                    <button
                                        type="button"
                                        disabled={busy || !allShotsHaveFrame}
                                        onClick={() =>
                                            void runAction(
                                                () => confirmViralCloneFrames(job.jobId),
                                                "首帧图已确认，开始生成视频",
                                            )
                                        }
                                        className="flex cursor-pointer items-center gap-1.5 rounded-full bg-[var(--studio-action)] px-4 py-2 text-xs! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                    >
                                        <Sparkles size={14} />确认首帧图并生成视频
                                    </button>
                                )}
                            </div>

                            {job.shots.map((shot) => {
                                const draft = scriptEdits[shot.shotIndex] || shot.scriptData;
                                const canEditScript = job.status === "waitingScript";
                                const canRedoFrame = ["waitingFrames", "success", "failed"].includes(job.status);
                                const canRedoVideo =
                                    Boolean(shot.frameStorageKey) && ["success", "failed"].includes(job.status);
                                return (
                                    <article
                                        key={shot.shotIndex}
                                        className="space-y-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <span className="rounded-md bg-[var(--studio-primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--studio-action)]">
                                                    镜头 #{shot.shotIndex}
                                                </span>
                                                <span className="text-xs text-[var(--studio-muted)]">
                                                    {(shot.startMs / 1000).toFixed(1)}s ~ {(shot.endMs / 1000).toFixed(1)}s（生成 {shot.durationSeconds}s）
                                                </span>
                                                {shot.videoMode && (
                                                    <span className="rounded bg-[var(--studio-surface-raised)] px-2 py-0.5 text-[11px] text-[var(--studio-muted)]">
                                                        {shot.videoMode === "reference-to-video" ? "全能参考轨" : "图生视频轨"}
                                                    </span>
                                                )}
                                            </div>
                                            <span className="text-xs text-[var(--studio-muted)]">
                                                {SHOT_STATUS_LABELS[shot.status] || shot.status}
                                            </span>
                                        </div>

                                        <div className="grid gap-3 md:grid-cols-3">
                                            <div>
                                                <span className="mb-1 block text-xs text-[var(--studio-muted)]">原视频抽帧</span>
                                                {shot.sourceFrameUrl ? (
                                                    <img
                                                        src={shot.sourceFrameUrl}
                                                        alt={`原镜头${shot.shotIndex}抽帧`}
                                                        className="aspect-video w-full rounded-lg bg-[var(--studio-surface)] object-contain"
                                                    />
                                                ) : (
                                                    <div className="grid aspect-video place-content-center rounded-lg bg-[var(--studio-surface)] text-xs text-[var(--studio-muted)]">
                                                        待抽取
                                                    </div>
                                                )}
                                            </div>

                                            <div>
                                                <div className="mb-1 flex items-center justify-between">
                                                    <span className="text-xs text-[var(--studio-muted)]">
                                                        替换首帧实景图 {shot.frameAttempt > 0 ? `(第${shot.frameAttempt}版)` : ""}
                                                    </span>
                                                    {canRedoFrame && (
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                void runAction(
                                                                    () =>
                                                                        regenerateViralCloneShotFrame(
                                                                            job.jobId,
                                                                            shot.shotIndex,
                                                                            draft.imagePrompt,
                                                                        ),
                                                                    `镜头 #${shot.shotIndex} 已发起重抽首帧图`,
                                                                )
                                                            }
                                                            className="cursor-pointer text-xs! text-[var(--studio-action)]! hover:underline"
                                                        >
                                                            重抽首帧
                                                        </button>
                                                    )}
                                                </div>
                                                {shot.frameUrl ? (
                                                    <img
                                                        src={shot.frameUrl}
                                                        alt={`替换镜头${shot.shotIndex}首帧`}
                                                        className="aspect-video w-full rounded-lg bg-[var(--studio-surface)] object-contain"
                                                    />
                                                ) : (
                                                    <div className="grid aspect-video place-content-center rounded-lg bg-[var(--studio-surface)] text-xs text-[var(--studio-muted)]">
                                                        {shot.status === "frameRunning" ? "正在生成首帧图…" : "待生成"}
                                                    </div>
                                                )}
                                            </div>

                                            <div>
                                                <div className="mb-1 flex items-center justify-between">
                                                    <span className="text-xs text-[var(--studio-muted)]">
                                                        单镜视频 {shot.videoAttempt > 0 ? `(第${shot.videoAttempt}版)` : ""}
                                                    </span>
                                                    {canRedoVideo && (
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                void runAction(
                                                                    () =>
                                                                        regenerateViralCloneShotVideo(
                                                                            job.jobId,
                                                                            shot.shotIndex,
                                                                            draft.videoPrompt,
                                                                        ),
                                                                    `镜头 #${shot.shotIndex} 已发起单镜重生成`,
                                                                )
                                                            }
                                                            className="cursor-pointer text-xs! text-[var(--studio-action)]! hover:underline"
                                                        >
                                                            单镜重做
                                                        </button>
                                                    )}
                                                </div>
                                                {shot.videoUrl ? (
                                                    <video
                                                        src={shot.videoUrl}
                                                        controls
                                                        playsInline
                                                        className="aspect-video w-full rounded-lg bg-[var(--studio-surface)] object-contain"
                                                    />
                                                ) : (
                                                    <div className="grid aspect-video place-content-center rounded-lg bg-[var(--studio-surface)] text-xs text-[var(--studio-muted)]">
                                                        {shot.status === "videoRunning" ? "正在生成视频…" : "待生成"}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* 脚本与提示词展示 / 编辑 */}
                                        <div className="grid gap-2.5 text-xs md:grid-cols-2">
                                            <label className="block">
                                                <span className="text-[var(--studio-muted)]">运镜与景别</span>
                                                <input
                                                    readOnly={!canEditScript}
                                                    value={draft.cameraMotion || ""}
                                                    onChange={(e) =>
                                                        setScriptEdits((prev) => ({
                                                            ...prev,
                                                            [shot.shotIndex]: { ...draft, cameraMotion: e.target.value },
                                                        }))
                                                    }
                                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                                />
                                            </label>
                                            <div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <label htmlFor={`shot-dialogue-${shot.shotIndex}`} className="block text-[var(--studio-muted)]">口播 / 台词</label>
                                                    <span className="inline-flex items-center gap-1.5 text-[var(--studio-muted)]">
                                                        <span>共 {(draft.dialogue || "").length} 字</span>
                                                        <PromptExpandButton
                                                            title={`镜头 ${shot.shotIndex} · 口播 / 台词`}
                                                            value={draft.dialogue || ""}
                                                            readOnly={!canEditScript}
                                                            placeholder="无口播台词"
                                                            onChange={(next) =>
                                                                setScriptEdits((prev) => ({
                                                                    ...prev,
                                                                    [shot.shotIndex]: { ...draft, dialogue: next },
                                                                }))
                                                            }
                                                        />
                                                    </span>
                                                </div>
                                                <input
                                                    id={`shot-dialogue-${shot.shotIndex}`}
                                                    readOnly={!canEditScript}
                                                    value={draft.dialogue || ""}
                                                    onChange={(e) =>
                                                        setScriptEdits((prev) => ({
                                                            ...prev,
                                                            [shot.shotIndex]: { ...draft, dialogue: e.target.value },
                                                        }))
                                                    }
                                                    placeholder="无口播台词"
                                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                                />
                                            </div>
                                            <div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <label htmlFor={`shot-image-prompt-${shot.shotIndex}`} className="block text-[var(--studio-muted)]">首帧实景图提示词</label>
                                                    <span className="inline-flex items-center gap-1.5 text-[var(--studio-muted)]">
                                                        <span>共 {(draft.imagePrompt || "").length} 字</span>
                                                        <PromptExpandButton
                                                            title={`镜头 ${shot.shotIndex} · 首帧实景图提示词`}
                                                            value={draft.imagePrompt || ""}
                                                            readOnly={!canEditScript && !canRedoFrame}
                                                            onChange={(next) =>
                                                                setScriptEdits((prev) => ({
                                                                    ...prev,
                                                                    [shot.shotIndex]: { ...draft, imagePrompt: next },
                                                                }))
                                                            }
                                                        />
                                                    </span>
                                                </div>
                                                <textarea
                                                    id={`shot-image-prompt-${shot.shotIndex}`}
                                                    rows={2}
                                                    readOnly={!canEditScript && !canRedoFrame}
                                                    value={draft.imagePrompt || ""}
                                                    onChange={(e) =>
                                                        setScriptEdits((prev) => ({
                                                            ...prev,
                                                            [shot.shotIndex]: { ...draft, imagePrompt: e.target.value },
                                                        }))
                                                    }
                                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                                />
                                            </div>
                                            <div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <label htmlFor={`shot-video-prompt-${shot.shotIndex}`} className="block text-[var(--studio-muted)]">视频生成提示词</label>
                                                    <span className="inline-flex items-center gap-1.5 text-[var(--studio-muted)]">
                                                        <span>共 {(draft.videoPrompt || "").length} 字</span>
                                                        <PromptExpandButton
                                                            title={`镜头 ${shot.shotIndex} · 视频生成提示词`}
                                                            value={draft.videoPrompt || ""}
                                                            readOnly={!canEditScript && !canRedoVideo}
                                                            onChange={(next) =>
                                                                setScriptEdits((prev) => ({
                                                                    ...prev,
                                                                    [shot.shotIndex]: { ...draft, videoPrompt: next },
                                                                }))
                                                            }
                                                        />
                                                    </span>
                                                </div>
                                                <textarea
                                                    id={`shot-video-prompt-${shot.shotIndex}`}
                                                    rows={2}
                                                    readOnly={!canEditScript && !canRedoVideo}
                                                    value={draft.videoPrompt || ""}
                                                    onChange={(e) =>
                                                        setScriptEdits((prev) => ({
                                                            ...prev,
                                                            [shot.shotIndex]: { ...draft, videoPrompt: e.target.value },
                                                        }))
                                                    }
                                                    className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                                                />
                                            </div>
                                        </div>
                                        {shot.errorMessage && <p role="alert" className="text-xs">{shot.errorMessage}</p>}
                                    </article>
                                );
                            })}
                        </section>
                    )}
                </div>
            )}
        </Drawer>
    );
}
