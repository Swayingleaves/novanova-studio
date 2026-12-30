"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, App, Button, Progress, Segmented, Tag, Tooltip } from "antd";
import {
    AlertTriangle,
    Captions,
    CheckCircle2,
    CloudUpload,
    Download,
    Film,
    RefreshCw,
    RotateCcw,
    Sparkles,
    Square,
} from "lucide-react";

import { downloadComicDramaExportVideo } from "@/services/api/server-media";
import { downloadBlobAsMp4 } from "../lib/browser-storyboard-export";
import {
    buildEpisodeSynthesisPlan,
    type EpisodeExportResolution,
} from "../lib/episode-video-synthesis-plan";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import {
    buildEpisodeSynthesisTaskKey,
    useEpisodeSynthesisStore,
} from "../stores/use-episode-synthesis-store";

type EpisodeMergedVideoPanelProps = {
    episodeId: string;
    realVideoDurations?: Record<string, number>;
    /** 当前分集中视频已过期的镜头摘要（非阻断提示，可一键打开重生成弹窗）。 */
    staleShots?: Array<{ shotId: string; shotNumber: number; reason: string }>;
    /** 点击「含 N 镜视频已过期」标签时回调。 */
    onRegenerateStaleShots?: (shotIds: string[]) => void;
    /** 外部触发自动开始合成的递增信号（如点击工具栏「合成成片」或顶栏「一键导出」）。 */
    autoStartNonce?: number;
    /** 弹窗等紧凑容器内适当缩减播放器高度。 */
    compact?: boolean;
    /** 上传前回调（如多轨精剪页先自动保存未落库的时间轴草稿）。 */
    onBeforeUpload?: () => Promise<boolean>;
};

function formatDurationMs(durationMs: number): string {
    const safeSec = Math.max(0, Math.round(durationMs / 100) / 10);
    const mins = Math.floor(safeSec / 60);
    const rem = (safeSec - mins * 60).toFixed(1).padStart(4, "0");
    return `${String(mins).padStart(2, "0")}:${rem}`;
}

function formatBytes(bytes?: number): string {
    if (!bytes || bytes <= 0) return "";
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function missingReasonText(status: "missing" | "generating" | "failed"): string {
    if (status === "generating") return "生成中";
    if (status === "failed") return "生成失败";
    return "未生成";
}

/**
 * 漫剧单集成片面板：在浏览器端纯本地合成 MP4 并立即预览，
 * 支持下载本地 MP4 或经用户确认后手动上传保存到服务端（按分集独立回显）。
 */
export function EpisodeMergedVideoPanel({
    episodeId,
    realVideoDurations,
    staleShots = [],
    onRegenerateStaleShots,
    autoStartNonce = 0,
    compact = false,
    onBeforeUpload,
}: EpisodeMergedVideoPanelProps) {
    const { message, modal } = App.useApp();
    const workspace = useComicDramaStore((state) => state.workspace);
    const pendingTimelineTexts = useComicDramaStore((state) => state.pendingTimelineTexts);
    const pendingTimelineVoices = useComicDramaStore((state) => state.pendingTimelineVoices);
    const episodeExports = useComicDramaStore((state) => state.episodeExports);
    const syncTimelineSubtitles = useComicDramaStore((state) => state.syncTimelineSubtitles);

    const projectId = workspace?.projectId || "";
    const exportKey = episodeId || "all";
    const taskKey = buildEpisodeSynthesisTaskKey(projectId, exportKey);
    const savedExport = episodeExports[exportKey] ?? null;

    const task = useEpisodeSynthesisStore((state) => (projectId ? state.tasks[taskKey] : undefined));
    const setTaskResolution = useEpisodeSynthesisStore((state) => state.setResolution);
    const touchTask = useEpisodeSynthesisStore((state) => state.touchTask);
    const clearTaskError = useEpisodeSynthesisStore((state) => state.clearError);
    const discardTaskLocalResult = useEpisodeSynthesisStore((state) => state.discardLocalResult);
    const startSynthesis = useEpisodeSynthesisStore((state) => state.startSynthesis);
    const cancelSynthesis = useEpisodeSynthesisStore((state) => state.cancelSynthesis);
    const uploadLocalResult = useEpisodeSynthesisStore((state) => state.uploadLocalResult);

    const resolution: EpisodeExportResolution = task?.resolution ?? "720p";
    const synthesizing = task?.phase === "synthesizing";
    const uploading = task?.phase === "uploading";
    const synthesisProgress = task?.synthesisProgress ?? { percent: 0, message: "" };
    const synthesisError = task?.synthesisError ?? "";
    const localResult = task?.localResult ?? null;
    const uploadProgress = task?.uploadProgress ?? { percent: 0, message: "" };

    const [downloadingSaved, setDownloadingSaved] = useState(false);
    const [syncingSubtitles, setSyncingSubtitles] = useState(false);
    const lastHandledAutoStartRef = useRef<number>(0);

    const plan = useMemo(() => {
        if (!workspace) return null;
        return buildEpisodeSynthesisPlan({
            workspace,
            episodeId,
            pendingTimelineTexts,
            pendingTimelineVoices,
            realVideoDurations,
        });
    }, [workspace, episodeId, pendingTimelineTexts, pendingTimelineVoices, realVideoDurations]);

    const episodeHasDialogueOrCallout = useMemo(() => {
        if (!workspace) return false;
        return workspace.shots.some((shot) => {
            if (episodeId && episodeId !== "all" && shot.sourceEpisodeId !== episodeId) return false;
            return Boolean(shot.dialogueVoiceover?.trim() || shot.screenTextCallout?.trim());
        });
    }, [workspace, episodeId]);

    const handleSyncSubtitles = useCallback(async () => {
        if (syncingSubtitles) return;
        setSyncingSubtitles(true);
        try {
            const shotDurationMsMap: Record<string, number> = {};
            for (const [shotId, sec] of Object.entries(realVideoDurations || {})) {
                if (Number.isFinite(sec) && sec > 0) {
                    shotDurationMsMap[shotId] = Math.round(sec * 1000);
                }
            }
            const res = await syncTimelineSubtitles({
                episodeId: episodeId && episodeId !== "all" ? episodeId : null,
                overwriteAuto: false,
                shotDurationMsMap,
            });
            const parts: string[] = [];
            if (res.dialogueCreatedCount > 0) parts.push(`台词 ${res.dialogueCreatedCount} 条`);
            if (res.calloutCreatedCount > 0) parts.push(`花字 ${res.calloutCreatedCount} 条`);
            if (res.preservedManualCount > 0) parts.push(`保留手动修改 ${res.preservedManualCount} 条`);
            message.success(parts.length > 0 ? `字幕同步完成：${parts.join("，")}` : "字幕轨已是最新，无需新增条目");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "同步台词与花字失败");
        } finally {
            setSyncingSubtitles(false);
        }
    }, [syncingSubtitles, realVideoDurations, syncTimelineSubtitles, episodeId, message]);

    const episodeTitle = useMemo(() => {
        if (!workspace) return "当前分集";
        if (!episodeId || episodeId === "all") return "全部分集";
        const ep = workspace.scriptProject.episodes.find((item) => item.id === episodeId);
        return ep ? `第${ep.episodeNumber}集《${ep.title || "未命名"}》` : "当前分集";
    }, [workspace, episodeId]);

    const downloadFileName = useMemo(() => {
        const projectTitle = (workspace?.scriptProject?.overview?.title || "漫剧").replace(/[\\/:*?"<>|]/g, "_");
        const epLabel = !episodeId || episodeId === "all"
            ? "全集"
            : (() => {
                const ep = workspace?.scriptProject.episodes.find((item) => item.id === episodeId);
                return ep ? `第${ep.episodeNumber}集` : "本集";
            })();
        return `${projectTitle}-${epLabel}.mp4`;
    }, [workspace, episodeId]);

    const hasLocalResult = Boolean(localResult?.blobUrl);
    useEffect(() => {
        if (!projectId || !hasLocalResult) return;
        touchTask(projectId, exportKey);
    }, [projectId, exportKey, hasLocalResult, touchTask]);

    const runSynthesis = useCallback((targetResolution: EpisodeExportResolution) => {
        if (!projectId || !plan || plan.includedShots.length === 0 || synthesizing || uploading) return;
        void startSynthesis({
            projectId,
            episodeId: exportKey,
            snapshot: plan.snapshot,
            resolution: targetResolution,
            onSuccess: () => message.success("已在浏览器本地合成完成，可立即预览、下载或上传保存"),
            onError: (msg) => message.error(msg),
        });
    }, [projectId, exportKey, plan, synthesizing, uploading, startSynthesis, message]);

    const triggerSynthesize = useCallback(() => {
        if (!plan) return;
        if (plan.includedShots.length === 0) {
            message.warning("当前分集尚未生成任何可用镜头视频，请先生成至少一个镜头视频");
            return;
        }
        if (plan.missingShots.length > 0) {
            const missingLabels = plan.missingShots
                .map((s) => `#${String(s.shotNumber).padStart(2, "0")}（${missingReasonText(s.status)}）`)
                .join("、");
            modal.confirm({
                title: "存在未就绪的镜头视频，是否跳过并部分合成？",
                content: (
                    <div className="space-y-2 text-xs leading-5 text-[var(--studio-text)]">
                        <p className="m-0">以下镜头暂时没有可用视频，将在本次合成中自动跳过：</p>
                        <p className="m-0 rounded border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] p-2 font-mono text-[var(--studio-warning)]">
                            {missingLabels}
                        </p>
                        <p className="m-0 text-[var(--studio-muted)]">
                            将仅合并其余 <strong>{plan.includedShots.length}</strong> 个已生成视频（按镜头顺序拼接，含关联字幕与配音轨）。
                        </p>
                    </div>
                ),
                okText: `跳过缺失并合成 (${plan.includedShots.length} 镜)`,
                cancelText: "取消",
                onOk: () => void runSynthesis(resolution),
            });
            return;
        }
        void runSynthesis(resolution);
    }, [plan, modal, message, runSynthesis, resolution]);

    useEffect(() => {
        if (autoStartNonce <= 0 || autoStartNonce === lastHandledAutoStartRef.current) return;
        if (!plan) return;
        lastHandledAutoStartRef.current = autoStartNonce;
        if (synthesizing) {
            message.info("当前分集正在本地合成中，请稍候…");
            return;
        }
        if (uploading) {
            message.info("当前分集成片正在上传保存中，请稍候…");
            return;
        }
        if (localResult) {
            message.info("当前分集已完成本地合成，可直接在下方预览、下载或上传保存");
            return;
        }
        triggerSynthesize();
    }, [autoStartNonce, plan, synthesizing, uploading, localResult, triggerSynthesize, message]);

    const handleUploadToServer = () => {
        if (!projectId || !localResult || uploading || synthesizing) return;
        void uploadLocalResult({
            projectId,
            episodeId: exportKey,
            onBeforeUpload,
            onSuccess: () => message.success("成片已上传并保存到服务端，刷新或切换分集后可直接回显"),
            onError: (msg) => message.error(msg),
        });
    };

    const handleDiscardLocal = () => {
        if (!projectId || !localResult) return;
        discardTaskLocalResult(projectId, exportKey);
    };

    const handleDownloadSaved = async () => {
        if (!savedExport || downloadingSaved) return;
        setDownloadingSaved(true);
        try {
            const blob = await downloadComicDramaExportVideo(savedExport.id);
            downloadBlobAsMp4(blob, downloadFileName);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "下载服务端成片失败");
        } finally {
            setDownloadingSaved(false);
        }
    };

    if (!workspace || !plan) return null;

    const savedResultData = savedExport?.status === "succeeded" ? savedExport.resultData : null;
    const savedVideoUrl = typeof savedResultData?.url === "string" ? savedResultData.url : "";
    const savedWidth = typeof savedResultData?.width === "number" ? savedResultData.width : 0;
    const savedHeight = typeof savedResultData?.height === "number" ? savedResultData.height : 0;
    const savedDurationMs = typeof savedResultData?.durationMs === "number" ? savedResultData.durationMs : 0;
    const savedBytes = typeof savedResultData?.bytes === "number" ? savedResultData.bytes : 0;
    const savedAtLabel = savedExport?.completedAt
        ? new Date(savedExport.completedAt).toLocaleString("zh-CN", { hour12: false })
        : "";
    const canSynthesize = plan.includedShots.length > 0 && !synthesizing && !uploading;
    const videoHeightClass = compact ? "max-h-[42dvh]" : "max-h-[56dvh]";

    return (
        <div className="flex flex-col gap-3">
            {/* 顶部控制条：范围摘要 + 分辨率 + 主合成按钮 */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--studio-ink)]">{episodeTitle}</span>
                    <Tag className="!m-0 font-mono text-[11px] tabular-nums">
                        可用视频 {plan.includedShots.length}/{plan.totalShotCount}
                    </Tag>
                    {plan.estimatedDurationMs > 0 ? (
                        <span className="font-mono text-[var(--studio-muted)] tabular-nums">
                            约 {formatDurationMs(plan.estimatedDurationMs)}
                        </span>
                    ) : null}
                    {plan.subtitleCount > 0 ? (
                        <Tag color="blue" className="!m-0 text-[11px]">含 {plan.subtitleCount} 条字幕</Tag>
                    ) : null}
                    {plan.audioTrackCount > 0 ? (
                        <Tag color="purple" className="!m-0 text-[11px]">含 {plan.audioTrackCount} 条音轨</Tag>
                    ) : null}
                    {plan.missingShots.length > 0 && plan.includedShots.length > 0 ? (
                        <Tooltip title={`合成时将提示跳过：${plan.missingShots.map((s) => `#${String(s.shotNumber).padStart(2, "0")}`).join("、")}`}>
                            <Tag color="warning" className="!m-0 text-[11px]">
                                <span className="inline-flex items-center gap-1">
                                    <AlertTriangle className="size-3" />
                                    缺 {plan.missingShots.length} 镜
                                </span>
                            </Tag>
                        </Tooltip>
                    ) : null}
                    {staleShots.length > 0 ? (
                        <Tooltip
                            title={
                                <div className="space-y-0.5 text-[11px]">
                                    {staleShots.map((item) => (
                                        <div key={item.shotId}>#{String(item.shotNumber).padStart(2, "0")} · {item.reason}</div>
                                    ))}
                                    <div className="pt-0.5 opacity-80">不影响预览与合成，点击可重生成过期镜头</div>
                                </div>
                            }
                        >
                            <button
                                type="button"
                                onClick={() => onRegenerateStaleShots?.(staleShots.map((item) => item.shotId))}
                                className="inline-flex cursor-pointer items-center gap-1 rounded border border-[color-mix(in_srgb,var(--studio-warning)_45%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-warning)_12%,transparent)] px-1.5 py-0.5 text-[11px]! font-medium text-[var(--studio-warning)]! hover:bg-[color-mix(in_srgb,var(--studio-warning)_20%,transparent)]"
                            >
                                <AlertTriangle className="size-3" aria-hidden="true" />
                                <span>含 {staleShots.length} 镜视频已过期</span>
                            </button>
                        </Tooltip>
                    ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <Segmented<EpisodeExportResolution>
                        size="small"
                        className="ring-1 ring-[var(--studio-line)]"
                        value={resolution}
                        disabled={synthesizing || uploading}
                        onChange={(val) => setTaskResolution(projectId, exportKey, val)}
                        options={[
                            { label: "720p", value: "720p" },
                            { label: "1080p", value: "1080p" },
                        ]}
                    />
                    {synthesizing ? (
                        <button
                            type="button"
                            onClick={() => {
                                cancelSynthesis(projectId, exportKey);
                                message.info("已取消本地成片合成");
                            }}
                            className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--studio-danger)_38%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-danger)_10%,var(--studio-surface-raised))] px-2.5 text-xs! font-medium text-[var(--studio-danger)]! transition-colors hover:border-[color-mix(in_srgb,var(--studio-danger)_65%,var(--studio-line))] hover:bg-[color-mix(in_srgb,var(--studio-danger)_18%,var(--studio-surface-raised))]"
                        >
                            <Square className="size-2.5 fill-current" aria-hidden="true" />
                            <span>取消合成</span>
                        </button>
                    ) : (
                        <Tooltip title={plan.includedShots.length === 0 ? "请先生成至少一个镜头视频" : "在浏览器端本地合成 MP4 并立即预览"}>
                            <Button
                                size="small"
                                type={localResult ? "default" : "primary"}
                                disabled={!canSynthesize}
                                icon={localResult || savedVideoUrl ? <RefreshCw className="size-3.5" /> : <Sparkles className="size-3.5" />}
                                onClick={triggerSynthesize}
                            >
                                {localResult || savedVideoUrl ? "重新合成" : "合成成片"}
                            </Button>
                        </Tooltip>
                    )}
                </div>
            </div>

            {/* 空字幕轻提示条 */}
            {plan.subtitleCount === 0 && episodeHasDialogueOrCallout && !synthesizing ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color-mix(in_srgb,var(--studio-info)_35%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-info)_8%,var(--studio-surface))] px-3.5 py-2 text-xs">
                    <span className="flex items-center gap-1.5 text-[var(--studio-ink)]">
                        <Captions className="size-3.5 shrink-0 text-[var(--studio-info)]" aria-hidden="true" />
                        <span>本集镜头包含对白或画面花字，但时间轴字幕轨为空。</span>
                    </span>
                    <Button
                        size="small"
                        loading={syncingSubtitles}
                        icon={<Captions className="size-3.5" aria-hidden="true" />}
                        onClick={() => void handleSyncSubtitles()}
                    >
                        同步台词与花字到字幕轨
                    </Button>
                </div>
            ) : null}

            {/* 合成进度区 */}
            {synthesizing ? (
                <div className="space-y-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[var(--studio-ink)]">{synthesisProgress.message || "正在浏览器本地合成…"}</span>
                        <span className="font-mono text-[var(--studio-muted)] tabular-nums">{synthesisProgress.percent}%</span>
                    </div>
                    <Progress percent={synthesisProgress.percent} showInfo={false} status="active" strokeColor="var(--studio-action)" />
                    <p className="m-0 text-[11px] text-[var(--studio-muted)]">
                        全程在浏览器本地完成（WebCodecs + Canvas），合成结束后可先预览效果，再决定是否上传保存到服务端。
                    </p>
                </div>
            ) : null}

            {/* 合成报错提示 */}
            {synthesisError && !synthesizing ? (
                <Alert
                    type="error"
                    showIcon
                    title="浏览器本地合成失败"
                    description={synthesisError}
                    closable={{ onClose: () => clearTaskError(projectId, exportKey) }}
                />
            ) : null}

            {/* 上传进度提示 */}
            {uploading ? (
                <div className="space-y-1.5 rounded-lg border border-[var(--studio-info)] bg-[var(--studio-surface-raised)] px-3.5 py-2.5">
                    <div className="flex items-center justify-between text-xs">
                        <span className="text-[var(--studio-info)]">{uploadProgress.message || "正在上传保存…"}</span>
                        <span className="font-mono text-[var(--studio-muted)] tabular-nums">{uploadProgress.percent}%</span>
                    </div>
                    <Progress percent={uploadProgress.percent} size="small" showInfo={false} status="active" strokeColor="var(--studio-action)" />
                </div>
            ) : null}

            {/* 播放器主区：本地预览态 > 云端已保存态 > 未合成空态 */}
            {localResult ? (
                <div className="space-y-3">
                    <div className="relative flex min-h-[260px] items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-black">
                        <video
                            key={localResult.blobUrl}
                            src={localResult.blobUrl}
                            controls
                            playsInline
                            className={`h-full ${videoHeightClass} w-full object-contain`}
                        />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Tag color="warning" className="!m-0">本地预览（未上传）</Tag>
                            <span className="font-mono text-[var(--studio-muted)] tabular-nums">
                                {localResult.width}×{localResult.height} · {formatDurationMs(localResult.durationMs)} · {formatBytes(localResult.blob.size)} · {localResult.includedShotCount} 镜
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {savedVideoUrl ? (
                                <Button
                                    size="small"
                                    icon={<RotateCcw className="size-3.5" />}
                                    disabled={uploading}
                                    onClick={handleDiscardLocal}
                                >
                                    放弃本地预览
                                </Button>
                            ) : null}
                            <Button
                                size="small"
                                icon={<Download className="size-3.5" />}
                                disabled={uploading}
                                onClick={() => downloadBlobAsMp4(localResult.blob, downloadFileName)}
                            >
                                下载本地 MP4
                            </Button>
                            <Button
                                size="small"
                                type="primary"
                                icon={<CloudUpload className="size-3.5" />}
                                loading={uploading}
                                disabled={synthesizing}
                                onClick={() => void handleUploadToServer()}
                            >
                                上传保存到服务端
                            </Button>
                        </div>
                    </div>
                </div>
            ) : savedVideoUrl ? (
                <div className="space-y-3">
                    <div className="relative flex min-h-[260px] items-center justify-center overflow-hidden rounded-lg border border-[var(--studio-line)] bg-black">
                        <video
                            key={savedVideoUrl}
                            src={savedVideoUrl}
                            controls
                            playsInline
                            className={`h-full ${videoHeightClass} w-full object-contain`}
                        />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Tag color="success" className="!m-0">
                                <span className="inline-flex items-center gap-1">
                                    <CheckCircle2 className="size-3" />
                                    已保存到服务端
                                </span>
                            </Tag>
                            <span className="font-mono text-[var(--studio-muted)] tabular-nums">
                                {[
                                    savedWidth && savedHeight ? `${savedWidth}×${savedHeight}` : "",
                                    savedDurationMs ? formatDurationMs(savedDurationMs) : "",
                                    savedBytes ? formatBytes(savedBytes) : "",
                                ].filter(Boolean).join(" · ")}
                            </span>
                            {savedAtLabel ? (
                                <span className="text-[var(--studio-faint)]">保存于 {savedAtLabel}</span>
                            ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                size="small"
                                icon={<Download className="size-3.5" />}
                                loading={downloadingSaved}
                                onClick={() => void handleDownloadSaved()}
                            >
                                下载 MP4
                            </Button>
                            <Button
                                size="small"
                                icon={<RefreshCw className="size-3.5" />}
                                disabled={!canSynthesize}
                                onClick={triggerSynthesize}
                            >
                                重新合成
                            </Button>
                        </div>
                    </div>
                </div>
            ) : !synthesizing ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface)] p-8 text-center">
                    <Film className="size-9 text-[var(--studio-muted)]" />
                    <div className="space-y-1">
                        <h4 className="m-0 text-sm font-semibold text-[var(--studio-ink)]">
                            {plan.includedShots.length === 0 ? "本集还没有可合成的镜头视频" : "尚未合成本集 MP4 成片"}
                        </h4>
                        <p className="m-0 max-w-md text-xs leading-5 text-[var(--studio-muted)]">
                            {plan.includedShots.length === 0
                                ? "请先在「分镜清单」或「一键出集」中完成至少一个镜头的视频生成。"
                                : "点击下方按钮将在浏览器本地快速合并本集已生成视频（自动包含多轨精剪中的字幕与配音轨），合成后立即预览，确认无误再上传保存到服务端。"}
                        </p>
                    </div>
                    <Button
                        type="primary"
                        icon={<Sparkles className="size-4" />}
                        disabled={!canSynthesize}
                        onClick={triggerSynthesize}
                    >
                        立即在浏览器合成成片
                    </Button>
                </div>
            ) : null}
        </div>
    );
}
