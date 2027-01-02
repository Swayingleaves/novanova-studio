"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Drawer, Image, Modal } from "antd";
import { PromptExpandButton } from "@/features/generation/components/prompt-expand-button";
import {
    BookmarkPlus,
    CheckCircle2,
    Download,
    Layers,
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
    SUBTITLE_STYLE_OPTIONS,
    TRANSITION_OPTIONS,
    normalizeCompositionSpec,
    renderOverlayFrame,
    type CompositionSpec,
    type ShotOverlayData,
} from "@/features/viral-clone/overlay-renderer";
import {
    cancelViralCloneJob,
    confirmViralCloneFrames,
    confirmViralCloneScript,
    createBlueprintFromJob,
    getViralCloneJob,
    regenerateViralCloneShotFrame,
    regenerateViralCloneShotVideo,
    retryViralCloneFailedShots,
    retryViralCloneStage,
    updateViralCloneCompositionSpec,
    type BlueprintScope,
    type ShotScriptData,
    type ViralCloneInput,
    type ViralCloneJobDetail,
    type ViralCloneRetryStage,
} from "@/services/api/viral-clone";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { notifyCompletedViralCloneJob } from "@/features/ai-task/lib/task-completion-notification";
import {
    subscribeComposeComplete,
    useComposeQueueStore,
} from "@/features/viral-clone/compose-queue-store";
import { isWebCodecsSupported } from "@/features/media/browser-media";
import { useAssetStore } from "@/features/assets/stores/use-asset-store";
import { downloadMedia } from "@/features/storage/services/media-download";
import { teamStorageKey } from "@/features/team/stores/use-team-store";

export const viralCloneHistoryKey = () => [teamStorageKey("viralCloneJobs")];

const ACTIVE_STATUSES = new Set([
    "pending",
    "analyzing",
    "generatingFrames",
    "generatingVideos",
]);

type StageKey = ViralCloneRetryStage | "compose";

function StageBar({
    status,
    progress,
    busy,
    isDirect,
    isTemplateJob,
    keepSourceAudio,
    canRetry,
    onRetry,
}: {
    status: string;
    progress: number;
    busy: boolean;
    isDirect: boolean;
    isTemplateJob?: boolean;
    keepSourceAudio: boolean;
    canRetry: Record<StageKey, boolean>;
    onRetry: (stage: StageKey) => void;
}) {
    const stages: Array<{ key: StageKey; label: string; min: number }> = isDirect
        ? [
              { key: "video", label: "1. 视频直出", min: 10 },
              ...(keepSourceAudio ? [{ key: "compose" as StageKey, label: "2. 贴回原音轨", min: 90 }] : []),
          ]
        : isTemplateJob
          ? [
                { key: "frame", label: "1. 首帧换人", min: 35 },
                { key: "video", label: "2. 视频生成", min: 65 },
                ...(keepSourceAudio ? [{ key: "compose" as StageKey, label: "3. 贴回原音轨", min: 90 }] : []),
            ]
          : [
                { key: "analyze", label: "1. 拆解分析", min: 5 },
                { key: "frame", label: "2. 首帧实景图", min: 35 },
                { key: "video", label: "3. 视频生成", min: 65 },
                { key: "compose", label: "4. 合片成片", min: 90 },
            ];
    return (
        <div className="min-w-0 space-y-2 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--studio-title)]">
                    当前状态：{JOB_STATUS_LABELS[status] || status}
                    {isDirect ? " · 直出复刻" : ""}
                </span>
                <span className="shrink-0 text-[var(--studio-muted)]">{progress}%</span>
            </div>
            <progress className="h-1.5 w-full accent-[var(--studio-action)]" value={progress} max={100} />
            <div className={`grid gap-1.5 text-[11px] ${isDirect ? (keepSourceAudio ? "grid-cols-2" : "grid-cols-1") : "grid-cols-2 sm:grid-cols-4"}`}>
                {stages.map((stage) => {
                    const reached = status === "success" || progress >= stage.min;
                    const retryable = canRetry[stage.key];
                    return (
                        <div
                            key={stage.key}
                            className={`flex min-w-0 items-center justify-between gap-1 rounded-md px-2 py-1.5 ${
                                reached
                                    ? "bg-[var(--studio-primary-soft)] font-medium text-[var(--studio-action)]"
                                    : "bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]"
                            }`}
                        >
                            <span className="truncate">{stage.label}</span>
                            {retryable && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => onRetry(stage.key)}
                                    title={`重试${stage.label}`}
                                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[10px]! font-medium text-[var(--studio-title)]! transition hover:bg-[var(--studio-panel)] disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                    <RefreshCw size={10} aria-hidden="true" />
                                    重试
                                </button>
                            )}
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
    const { modal, message } = App.useApp();
    const addAsset = useAssetStore((state) => state.addAsset);
    const assets = useAssetStore((state) => state.assets);
    const userRole = useUserStore((state) => state.user?.role);
    const teamId = useTeamStore((state) => state.team?.id ?? 0);
    const isPlatformAdmin = userRole === "admin" && Number(teamId) === 0;
    const sourceVideoRef = useRef<HTMLVideoElement>(null);
    const resultVideoRef = useRef<HTMLVideoElement>(null);
    const previewCanvasRef = useRef<HTMLCanvasElement>(null);
    const prevJobStatusRef = useRef<{ jobId: string; status: string } | null>(null);
    const [syncPlaying, setSyncPlaying] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [scriptEdits, setScriptEdits] = useState<Record<number, ShotScriptData>>({});
    const [selectedAnchorShot, setSelectedAnchorShot] = useState<number>(1);
    const [recomposeAudio, setRecomposeAudio] = useState<AudioStrategy>("native");
    const [compSpec, setCompSpec] = useState<CompositionSpec>({ subtitleStyle: "none", transition: "cut" });
    const [overlayEdits, setOverlayEdits] = useState<Record<number, { captionText: string; highlightText: string; badgeText: string }>>({});
    const [previewShotIndex, setPreviewShotIndex] = useState<number>(1);
    const [blueprintModalOpen, setBlueprintModalOpen] = useState(false);
    const [blueprintTitle, setBlueprintTitle] = useState("");
    const [blueprintCategory, setBlueprintCategory] = useState("");
    const [blueprintScope, setBlueprintScope] = useState<BlueprintScope>("personal");
    const [previewImage, setPreviewImage] = useState<{ src: string; alt: string; open: boolean } | null>(null);

    const composeProgress = useComposeQueueStore((state) => state.progressByJobId[jobId] ?? null);
    const composeFailed = useComposeQueueStore((state) => state.failedByJobId[jobId] ?? "");
    const externalTab = useComposeQueueStore((state) => Boolean(state.externalTabJobIds[jobId]));
    const enqueueCompose = useComposeQueueStore((state) => state.enqueueCompose);
    const abortCompose = useComposeQueueStore((state) => state.abortCompose);
    const composingHere = Boolean(composeProgress);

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
        const prev = prevJobStatusRef.current;
        if (prev && prev.jobId === job.jobId && prev.status !== "success" && job.status === "success") {
            notifyCompletedViralCloneJob(job.jobId);
        }
        prevJobStatusRef.current = { jobId: job.jobId, status: job.status };
    }, [job?.jobId, job?.status]);

    useEffect(() => {
        if (!job) return;
        setRecomposeAudio(job.audioStrategy || "native");
        setSelectedAnchorShot(job.anchorShotIndex || 1);
        setCompSpec(normalizeCompositionSpec(job.compositionSpec));
        const initial: Record<number, ShotScriptData> = {};
        const initialOverlays: Record<number, { captionText: string; highlightText: string; badgeText: string }> = {};
        for (const shot of job.shots) {
            initial[shot.shotIndex] = { ...shot.scriptData };
            const ov = shot.overlayData as ShotOverlayData | undefined;
            initialOverlays[shot.shotIndex] = {
                captionText: ov?.captionText || shot.scriptData?.visualOverlayText || "",
                highlightText: (ov?.highlightWords || []).join(" "),
                badgeText: ov?.badgeText || "",
            };
        }
        setScriptEdits(initial);
        setOverlayEdits(initialOverlays);
        if (job.shots.length > 0) {
            setPreviewShotIndex((prev) =>
                job.shots.some((s) => s.shotIndex === prev) ? prev : job.shots[0].shotIndex,
            );
        }
    }, [job]);

    // 实时透明 Canvas 包装预览（复用纯函数 renderOverlayFrame，0 延迟所见即所得）。
    useEffect(() => {
        const canvas = previewCanvasRef.current;
        if (!canvas || !job) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const target = overlayEdits[previewShotIndex];
        const overlay: ShotOverlayData | undefined = target
            ? {
                  captionText: target.captionText,
                  highlightWords: target.highlightText
                      .split(/[\s,，、]+/)
                      .map((w) => w.trim())
                      .filter(Boolean),
                  badgeText: target.badgeText,
              }
            : undefined;
        renderOverlayFrame(ctx, {
            width: canvas.width,
            height: canvas.height,
            globalTimeMs: 500,
            shotLocalMs: 500,
            shotDurationMs: 3000,
            spec: compSpec,
            overlay,
        });
    }, [compSpec, job, overlayEdits, previewShotIndex]);

    useEffect(() => {
        return subscribeComposeComplete((doneId) => {
            if (doneId === jobId) {
                void client.invalidateQueries({ queryKey: viralCloneHistoryKey() });
                setNotice("浏览器合片完成，成片与封面已保存回服务端");
            }
        });
    }, [client, jobId]);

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

    function runBrowserCompose(targetJob: ViralCloneJobDetail, strategy: AudioStrategy) {
        setError("");
        setNotice("");
        enqueueCompose(targetJob.jobId, {
            audioStrategy: strategy,
            force: true,
            priority: "front",
        });
    }

    function handleRetryStage(targetJob: ViralCloneJobDetail, stage: StageKey) {
        if (stage === "compose") {
            void runBrowserCompose(targetJob, recomposeAudio);
            return;
        }
        const tipMap: Record<ViralCloneRetryStage, { title: string; confirm: string; success: string }> = {
            analyze: {
                title: "重试「1. 拆解分析」",
                confirm: "将清空现有分镜脚本、首帧图、视频和成片并重新拆解。",
                success: "已重新发起拆解分析",
            },
            frame: {
                title: "重试「2. 首帧实景图」",
                confirm: "将保留分镜脚本，清空并重新生成全部首帧图与后续视频。",
                success: "已重新发起首帧实景图生成",
            },
            video: {
                title: "重试「3. 视频生成」",
                confirm: "将保留首帧实景图，清空并重新生成全部单镜视频。",
                success: "已重新发起视频生成",
            },
        };
        const tip = tipMap[stage];
        modal.confirm({
            title: tip.title,
            centered: true,
            content: tip.confirm,
            okText: "确认重试",
            cancelText: "取消",
            onOk: () => runAction(() => retryViralCloneStage(targetJob.jobId, stage), tip.success),
        });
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

    const isTemplateJob = Boolean(job?.templateId || job?.toolKey === "templateHub");
    const modeName = isTemplateJob
        ? job?.templateTitle || "复刻模板"
        : viralCloneModes.find((m) => m.key === job?.toolKey)?.name || "爆款复刻";
    const isDirect = job?.inputs?.cloneMode === "direct";
    const keepSourceAudio = job?.audioStrategy === "keepSource";
    // 仅当任务状态为 success 时展示成片，防止单镜重做/重合成期间误下载旧成片。
    const resultUrl = job?.status === "success" ? job?.resultData?.url : undefined;
    const resultStorageKey = job?.status === "success" ? job?.resultData?.storageKey : undefined;
    const allShotsHaveVideo = Boolean(job?.shots.length && job.shots.every((s) => Boolean(s.videoStorageKey)));
    const allShotsHaveFrame = Boolean(job?.shots.length && job.shots.every((s) => Boolean(s.frameStorageKey)));
    const hasFailedOrMissingShots = Boolean(
        job && job.status === "failed" && job.shots.length > 0 && job.shots.some((s) => !s.videoStorageKey || !s.frameStorageKey),
    );
    const webCodecsOk = isWebCodecsSupported();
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
                <div className="min-w-0 space-y-5 overflow-x-hidden text-sm">
                    <StageBar
                        status={job.status}
                        progress={job.progress}
                        busy={busy}
                        isDirect={isDirect}
                        isTemplateJob={isTemplateJob}
                        keepSourceAudio={keepSourceAudio}
                        canRetry={{
                            analyze: !isDirect && !isTemplateJob && job.status !== "canceled",
                            frame: !isDirect && job.status !== "canceled" && job.shots.length > 0,
                            video:
                                job.status !== "canceled" &&
                                (isDirect ? job.shots.length > 0 : allShotsHaveFrame),
                            compose: job.status !== "canceled" && allShotsHaveVideo,
                        }}
                        onRetry={(stage) => handleRetryStage(job, stage)}
                    />

                    {job.errorMessage && (
                        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--studio-line-strong)] bg-[var(--studio-surface)] p-3 text-xs">
                            <span>失败原因：{job.errorMessage}</span>
                            {hasFailedOrMissingShots && (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                        void runAction(
                                            () => retryViralCloneFailedShots(job.jobId),
                                            "已发起续跑失败镜头（已完成镜头不会重复扣费）",
                                        )
                                    }
                                    className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--studio-action)] px-3 py-1.5 text-xs! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                >
                                    <RefreshCw size={12} />仅重试失败镜头
                                </button>
                            )}
                        </div>
                    )}
                    {error && <p role="alert" className="text-xs">{error}</p>}
                    {composeFailed && !composeProgress && (
                        <p role="alert" className="text-xs">自动合片已暂停：{composeFailed}</p>
                    )}
                    {notice && <p role="status" className="text-xs text-[var(--studio-action)]">{notice}</p>}
                    {composeProgress && (
                        <div className="space-y-1.5 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-[var(--studio-title)]">
                                    {externalTab ? `其他标签页正在合片 · ${composeProgress.message}` : composeProgress.message}
                                </span>
                                <div className="flex shrink-0 items-center gap-2">
                                    <span className="text-[var(--studio-muted)]">{composeProgress.percent}%</span>
                                    {!externalTab && (
                                        <button
                                            type="button"
                                            onClick={() => abortCompose(job.jobId)}
                                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-title)]! hover:bg-[var(--studio-surface-raised)]"
                                        >
                                            <XCircle size={12} />停止合片
                                        </button>
                                    )}
                                </div>
                            </div>
                            <progress className="h-1.5 w-full accent-[var(--studio-action)]" value={composeProgress.percent} max={100} />
                        </div>
                    )}
                    {job.status === "composing" && allShotsHaveVideo && !composeProgress && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--studio-line-strong)] bg-[var(--studio-primary-soft)] p-3 text-xs">
                            <span className="text-[var(--studio-title)]">
                                {webCodecsOk
                                    ? "全部分镜视频已就绪，点击右侧按钮立即在当前浏览器完成合片。"
                                    : "当前浏览器不支持本地视频编码，请逐镜下载单镜视频或在桌面 Chrome / Edge 中打开继续合片。"}
                            </span>
                            {webCodecsOk && (
                                <button
                                    type="button"
                                    disabled={busy || composingHere}
                                    onClick={() => runBrowserCompose(job, recomposeAudio)}
                                    className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--studio-action)] px-3 py-1.5 text-xs! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                >
                                    <Sparkles size={13} />立即合成成片
                                </button>
                            )}
                        </div>
                    )}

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
                        <div className="grid min-w-0 gap-4 md:grid-cols-2">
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
                                                    : job.status === "composing"
                                                        ? "分镜已就绪，请在浏览器合成成片"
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
                                {!isDirect && !isTemplateJob && job.shots.length > 0 && (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                            setBlueprintTitle(`${modeName} 爆款蓝图`);
                                            setBlueprintCategory("");
                                            setBlueprintScope("personal");
                                            setBlueprintModalOpen(true);
                                        }}
                                        className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-action)] px-3 py-1.5 text-xs! text-[var(--studio-action)]! hover:bg-[var(--studio-primary-soft)] disabled:opacity-50"
                                    >
                                        <Layers size={14} />存为爆款蓝图
                                    </button>
                                )}
                                {(ACTIVE_STATUSES.has(job.status) ||
                                    job.status === "waitingScript" ||
                                    job.status === "waitingFrames" ||
                                    job.status === "composing") && (
                                    <button
                                        type="button"
                                        disabled={busy && !composeProgress}
                                        onClick={() => {
                                            modal.confirm({
                                                title: "停止爆款复刻任务",
                                                centered: true,
                                                content: "将取消进行中的子任务，已完成子步骤不退费，未开始步骤不再扣费。",
                                                okText: "确认停止",
                                                cancelText: "继续执行",
                                                okButtonProps: { danger: true },
                                                onOk: async () => {
                                                    abortCompose(job.jobId);
                                                    await runAction(
                                                        () => cancelViralCloneJob(job.jobId),
                                                        "已停止任务并取消进行中的子任务",
                                                    );
                                                },
                                            });
                                        }}
                                        className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--studio-line)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-surface)]"
                                    >
                                        <XCircle size={14} />停止任务
                                    </button>
                                )}
                            </div>

                            {allShotsHaveVideo && (job.status === "composing" || job.status === "success" || job.status === "failed") && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        aria-label="合片音频策略"
                                        value={recomposeAudio}
                                        disabled={busy}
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
                                        onClick={() => void runBrowserCompose(job, recomposeAudio)}
                                        className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--studio-surface-raised)] px-3 py-1.5 text-xs! hover:bg-[var(--studio-primary-soft)] disabled:opacity-50"
                                    >
                                        <RefreshCw size={13} />
                                        {job.status === "composing" ? "合成成片" : "浏览器重新合片"}
                                    </button>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Phase B：字幕与爆款视觉包装（0 积分重新合片） */}
                    {job.shots.length > 0 && ["waitingScript", "waitingFrames", "composing", "success", "failed"].includes(job.status) && (
                        <details className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] p-4 text-xs">
                            <summary className="flex cursor-pointer items-center justify-between font-semibold text-[var(--studio-title)]">
                                <span className="flex items-center gap-1.5">
                                    <Sparkles size={14} className="text-[var(--studio-action)]" />
                                    字幕与爆款包装（改字/换样式 0 积分重出片）
                                </span>
                                <span className="text-[11px] font-normal text-[var(--studio-muted)]">
                                    当前：{SUBTITLE_STYLE_OPTIONS.find((o) => o.value === compSpec.subtitleStyle)?.label || "纯画面"}
                                </span>
                            </summary>
                            <div className="mt-3 space-y-3 border-t border-[var(--studio-line)] pt-3">
                                <div className="grid gap-3 md:grid-cols-[200px_1fr]">
                                    {/* 实时透明 Canvas 包装预览框 */}
                                    <div className="space-y-1.5">
                                        <div className="relative mx-auto aspect-[9/16] w-full max-w-[180px] overflow-hidden rounded-lg bg-neutral-900">
                                            {(() => {
                                                const activeShot = job.shots.find((s) => s.shotIndex === previewShotIndex) || job.shots[0];
                                                const previewImg = activeShot?.frameUrl || activeShot?.sourceFrameUrl;
                                                return previewImg ? (
                                                    <img src={previewImg} alt="包装预览" className="size-full object-cover opacity-85" />
                                                ) : null;
                                            })()}
                                            <canvas
                                                ref={previewCanvasRef}
                                                width={360}
                                                height={640}
                                                className="pointer-events-none absolute inset-0 size-full"
                                            />
                                        </div>
                                        {job.shots.length > 1 && (
                                            <select
                                                aria-label="预览镜头"
                                                value={previewShotIndex}
                                                onChange={(e) => setPreviewShotIndex(Number(e.target.value))}
                                                className="w-full rounded border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-1 text-[11px]"
                                            >
                                                {job.shots.map((s) => (
                                                    <option key={s.shotIndex} value={s.shotIndex}>
                                                        预览镜头 #{s.shotIndex}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </div>

                                    <div className="space-y-2.5">
                                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                            {SUBTITLE_STYLE_OPTIONS.map((opt) => (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    title={opt.hint}
                                                    aria-pressed={compSpec.subtitleStyle === opt.value}
                                                    onClick={() => setCompSpec((prev) => ({ ...prev, subtitleStyle: opt.value }))}
                                                    className="cursor-pointer rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-1.5 text-[11px]! aria-pressed:border-[var(--studio-action)] aria-pressed:bg-[var(--studio-primary-soft)] aria-pressed:font-medium aria-pressed:text-[var(--studio-action)]!"
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-[var(--studio-muted)]">转场：</span>
                                            {TRANSITION_OPTIONS.map((opt) => (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    title={opt.hint}
                                                    aria-pressed={compSpec.transition === opt.value}
                                                    onClick={() => setCompSpec((prev) => ({ ...prev, transition: opt.value }))}
                                                    className="cursor-pointer rounded-md border border-[var(--studio-line)] px-2 py-1 text-[11px]! aria-pressed:border-[var(--studio-action)] aria-pressed:text-[var(--studio-action)]!"
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <label className="flex cursor-pointer items-center gap-1.5">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(compSpec.hookBanner?.enabled)}
                                                    onChange={(e) =>
                                                        setCompSpec((prev) => ({
                                                            ...prev,
                                                            hookBanner: {
                                                                enabled: e.target.checked,
                                                                text: prev.hookBanner?.text || "",
                                                                durationMs: prev.hookBanner?.durationMs ?? 2800,
                                                            },
                                                        }))
                                                    }
                                                />
                                                <span>开场 Hook 标题</span>
                                            </label>
                                            {compSpec.hookBanner?.enabled && (
                                                <input
                                                    value={compSpec.hookBanner.text}
                                                    onChange={(e) =>
                                                        setCompSpec((prev) => ({
                                                            ...prev,
                                                            hookBanner: {
                                                                enabled: true,
                                                                text: e.target.value,
                                                                durationMs: prev.hookBanner?.durationMs ?? 2800,
                                                            },
                                                        }))
                                                    }
                                                    placeholder="输入前 3 秒吸睛大字标题…"
                                                    className="min-w-[200px] flex-1 rounded border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2 py-1"
                                                />
                                            )}
                                        </div>
                                        <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                                            {job.shots.map((s) => {
                                                const ov = overlayEdits[s.shotIndex] || { captionText: "", highlightText: "", badgeText: "" };
                                                return (
                                                    <div key={s.shotIndex} className="grid gap-1.5 rounded-lg bg-[var(--studio-surface)] p-2 sm:grid-cols-[56px_1fr_110px_100px]">
                                                        <span className="self-center font-medium text-[var(--studio-action)]">#{s.shotIndex}</span>
                                                        <input
                                                            value={ov.captionText}
                                                            onFocus={() => setPreviewShotIndex(s.shotIndex)}
                                                            onChange={(e) =>
                                                                setOverlayEdits((prev) => ({
                                                                    ...prev,
                                                                    [s.shotIndex]: { ...ov, captionText: e.target.value },
                                                                }))
                                                            }
                                                            placeholder="底部字幕文案（留空不显示）"
                                                            className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                                        />
                                                        <input
                                                            value={ov.highlightText}
                                                            onFocus={() => setPreviewShotIndex(s.shotIndex)}
                                                            onChange={(e) =>
                                                                setOverlayEdits((prev) => ({
                                                                    ...prev,
                                                                    [s.shotIndex]: { ...ov, highlightText: e.target.value },
                                                                }))
                                                            }
                                                            placeholder="高亮词(空格分)"
                                                            className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                                        />
                                                        <input
                                                            value={ov.badgeText}
                                                            onFocus={() => setPreviewShotIndex(s.shotIndex)}
                                                            onChange={(e) =>
                                                                setOverlayEdits((prev) => ({
                                                                    ...prev,
                                                                    [s.shotIndex]: { ...ov, badgeText: e.target.value },
                                                                }))
                                                            }
                                                            placeholder="左上角标"
                                                            className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel)] px-2 py-1"
                                                        />
                                                    </div>
                                                );
                                            })}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <button
                                                type="button"
                                                disabled={busy}
                                                onClick={async () => {
                                                    setBusy(true);
                                                    setError("");
                                                    setNotice("");
                                                    try {
                                                        const updated = await updateViralCloneCompositionSpec({
                                                            jobId: job.jobId,
                                                            compositionSpec: compSpec,
                                                            shots: job.shots.map((s) => {
                                                                const ov = overlayEdits[s.shotIndex] || { captionText: "", highlightText: "", badgeText: "" };
                                                                return {
                                                                    shotIndex: s.shotIndex,
                                                                    captionText: ov.captionText,
                                                                    highlightWords: ov.highlightText
                                                                        .split(/[\s,，、]+/)
                                                                        .map((w) => w.trim())
                                                                        .filter(Boolean)
                                                                        .slice(0, 10),
                                                                    badgeText: ov.badgeText,
                                                                };
                                                            }),
                                                        });
                                                        await refreshAll();
                                                        if (allShotsHaveVideo && webCodecsOk) {
                                                            runBrowserCompose(updated, recomposeAudio);
                                                            setNotice("包装配置已保存，已触发 0 积分重新合片");
                                                        } else {
                                                            setNotice("包装配置已保存，将在视频就绪合片时自动应用");
                                                        }
                                                    } catch (reason) {
                                                        setError((reason as Error).message);
                                                    } finally {
                                                        setBusy(false);
                                                    }
                                                }}
                                                className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--studio-action)] px-3.5 py-1.5 text-xs! font-medium text-[var(--studio-action-foreground)]! disabled:opacity-50"
                                            >
                                                <Sparkles size={13} />
                                                {allShotsHaveVideo ? "保存包装并 0 积分重新合片" : "保存包装配置"}
                                            </button>
                                            <span className="text-[11px] text-[var(--studio-muted)]">
                                                始终基于纯净分镜底片重绘，切回「纯画面」可无损恢复
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </details>
                    )}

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
                                                        selectedAnchorShot,
                                                    ),
                                                "脚本与锚点已确认，开始生成替换首帧实景图",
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
                                const canEditScript = !isDirect && job.status === "waitingScript";
                                const canRedoFrame = !isDirect && ["waitingFrames", "composing", "success", "failed"].includes(job.status);
                                const canRedoVideo =
                                    (isDirect || Boolean(shot.frameStorageKey)) &&
                                    ["composing", "success", "failed"].includes(job.status);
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
                                                {!isDirect && shot.shotIndex === (canEditScript ? selectedAnchorShot : job.anchorShotIndex) && (
                                                    <span className="rounded bg-[var(--studio-action)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--studio-action-foreground)]">
                                                        主视觉锚点
                                                    </span>
                                                )}
                                                {canEditScript && job.shots.length > 1 && shot.shotIndex !== selectedAnchorShot && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedAnchorShot(shot.shotIndex)}
                                                        className="cursor-pointer rounded border border-[var(--studio-line)] px-1.5 py-0.5 text-[10px]! text-[var(--studio-muted)]! hover:border-[var(--studio-action)] hover:text-[var(--studio-action)]!"
                                                    >
                                                        设为主视觉锚点
                                                    </button>
                                                )}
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

                                        <div className={`grid gap-3 ${isDirect ? "grid-cols-1" : "md:grid-cols-3"}`}>
                                            {!isDirect && (
                                                <>
                                            <div>
                                                <span className="mb-1 flex items-center justify-between gap-2 text-xs text-[var(--studio-muted)]">
                                                    <span>原视频抽帧</span>
                                                    {shot.contactSheetUrl && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setPreviewImage({
                                                                    src: shot.contactSheetUrl!,
                                                                    alt: `镜头 #${shot.shotIndex} 2×2 关键帧网格图`,
                                                                    open: true,
                                                                })
                                                            }
                                                            className="cursor-pointer text-[11px]! text-[var(--studio-action)]! hover:underline"
                                                        >
                                                            查看 2×2 网格图
                                                        </button>
                                                    )}
                                                </span>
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
                                                            onClick={() => {
                                                                const isAnchor = job.shots.length > 1 && shot.shotIndex === job.anchorShotIndex;
                                                                if (!isAnchor) {
                                                                    void runAction(
                                                                        () =>
                                                                            regenerateViralCloneShotFrame(
                                                                                job.jobId,
                                                                                shot.shotIndex,
                                                                                draft.imagePrompt,
                                                                                false,
                                                                            ),
                                                                        `镜头 #${shot.shotIndex} 已发起重抽首帧图`,
                                                                    );
                                                                    return;
                                                                }
                                                                modal.confirm({
                                                                    title: `重抽主视觉锚点（镜头 #${shot.shotIndex}）`,
                                                                    centered: true,
                                                                    content: "重抽锚点镜可能会改变穿搭与光影。是否同步重绘其余镜头首帧与视频以保持跨镜一致？（同步重绘将重新计费）",
                                                                    okText: "重抽并级联重绘其余镜头",
                                                                    cancelText: "仅重抽本镜",
                                                                    onOk: () =>
                                                                        runAction(
                                                                            () =>
                                                                                regenerateViralCloneShotFrame(
                                                                                    job.jobId,
                                                                                    shot.shotIndex,
                                                                                    draft.imagePrompt,
                                                                                    true,
                                                                                ),
                                                                            "已发起重抽锚点镜并级联重绘其余镜头",
                                                                        ),
                                                                    onCancel: () =>
                                                                        runAction(
                                                                            () =>
                                                                                regenerateViralCloneShotFrame(
                                                                                    job.jobId,
                                                                                    shot.shotIndex,
                                                                                    draft.imagePrompt,
                                                                                    false,
                                                                                ),
                                                                            `镜头 #${shot.shotIndex} 已发起仅重抽本镜`,
                                                                        ),
                                                                });
                                                            }}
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
                                                </>
                                            )}

                                            <div>
                                                <div className="mb-1 flex items-center justify-between">
                                                    <span className="text-xs text-[var(--studio-muted)]">
                                                        {isDirect ? "直出成片" : "单镜视频"} {shot.videoAttempt > 0 ? `(第${shot.videoAttempt}版)` : ""}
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
                                            {!isTemplateJob && (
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
                                            )}
                                            {!isTemplateJob && (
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
                                            )}
                                        </div>
                                        {shot.errorMessage && <p role="alert" className="text-xs">{shot.errorMessage}</p>}
                                    </article>
                                );
                            })}
                        </section>
                    )}
                </div>
            )}

            <Modal
                open={blueprintModalOpen}
                onCancel={() => setBlueprintModalOpen(false)}
                okText="保存蓝图"
                cancelText="取消"
                title="存为可复用爆款蓝图"
                mask={{ closable: true }}
                onOk={async () => {
                    if (!job || !blueprintTitle.trim()) return;
                    try {
                        await createBlueprintFromJob({
                            jobId: job.jobId,
                            title: blueprintTitle.trim(),
                            category: blueprintCategory.trim(),
                            scope: blueprintScope,
                        });
                        message.success("已沉淀为爆款蓝图，可在「爆款蓝图 / 批量」中一键派生多条变体");
                        setBlueprintModalOpen(false);
                        await client.invalidateQueries({ queryKey: ["viralCloneBlueprints"] });
                    } catch (reason) {
                        message.error((reason as Error).message || "保存蓝图失败");
                    }
                }}
            >
                <div className="space-y-3 text-xs">
                    <label className="block">
                        <span className="text-[var(--studio-muted)]">蓝图名称 *</span>
                        <input
                            value={blueprintTitle}
                            onChange={(e) => setBlueprintTitle(e.target.value)}
                            maxLength={120}
                            className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                        />
                    </label>
                    <label className="block">
                        <span className="text-[var(--studio-muted)]">分类标签（可选）</span>
                        <input
                            value={blueprintCategory}
                            onChange={(e) => setBlueprintCategory(e.target.value)}
                            placeholder="如：美妆带货、服饰穿搭、干货口播"
                            className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                        />
                    </label>
                    <label className="block">
                        <span className="text-[var(--studio-muted)]">可见范围</span>
                        <select
                            value={blueprintScope}
                            onChange={(e) => setBlueprintScope(e.target.value as BlueprintScope)}
                            className="mt-1 block w-full rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 py-1.5"
                        >
                            <option value="personal">个人私有（仅自己复用）</option>
                            <option value="team">团队共享（当前团队成员复用）</option>
                            {isPlatformAdmin && <option value="official">官方广场（全站用户只读复用）</option>}
                        </select>
                    </label>
                </div>
            </Modal>
            {previewImage && (
                <Image
                    src={previewImage.src}
                    alt={previewImage.alt}
                    styles={{ root: { display: "none" } }}
                    preview={{
                        open: previewImage.open,
                        onOpenChange: (open) => {
                            setPreviewImage((current) => (current ? { ...current, open } : null));
                        },
                    }}
                />
            )}
        </Drawer>
    );
}
