"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { App, AutoComplete, Button, Input, InputNumber, Popover, Select, Spin, Tooltip } from "antd";
import { AtSign, ChevronDown, Clapperboard, MessageSquarePlus, Sparkles, X } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { ModelPicker } from "@/features/settings/components/model-picker";
import { modelOptionName, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { updateAgentSessionSkills, type AgentTimelineItem } from "@/services/api/canvas-agent";
import { AgentSkillChips, AgentSkillSelector, resolveSelectedSkillsByIds } from "@/features/skill-market/components/agent-skill-selector";
import {
    cancelComicDramaAgentChat,
    cancelComicDramaOperation,
    cancelComicDramaPipeline,
    chatComicDramaAgentStream,
    getComicDramaAgentHistory,
    resetComicDramaAgentSession,
    resumeComicDramaPipeline,
    submitComicDramaQuestionAnswers,
    type ComicDramaShotDurationLevel,
} from "@/services/api/comic-drama";
import { listSkills, type SkillOption } from "@/services/api/server-content";
import { AgentQuestionCard } from "@/shared/components/agent-question-card";
import { buildAnsweredAskUserTimelineItem } from "@/shared/lib/agent-question-echo";
import {
    mergeTimelineItems,
    partitionTimelineByAssistantMessage,
    stripTrailingTimeline,
    StudioAgentTimeline,
} from "@/shared/components/studio-agent-timeline";
import { useProjectAgentSSE } from "@/shared/hooks/use-project-agent-sse";
import { StreamingReplyBubble } from "@/features/generation/components/streaming-reply-bubble";
import {
    NanaApprovalCard,
    NanaChatBubble,
    NanaComposerShell,
    NanaHeaderStatus,
    NanaTaskTimeline,
    NanaThinkingRow,
} from "@/shared/components/nana-agent-ui";
import { TokenUsageBadge } from "@/shared/components/token-usage-badge";
import { creditAmount } from "@/shared/lib/credit-amounts";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import {
    DEFAULT_NARRATIVE_RHYTHM,
    filterNarrativeRhythmPresets,
    finalizeNarrativeRhythm,
    normalizeNarrativeRhythmInput,
} from "../lib/narrative-rhythm";
import {
    collectConfirmedSuggestionKeys,
    isPipelineAwaitingVideoConfirm,
    parseComicDramaMessageMeta,
    pipelineCardRecordId,
    pipelineVideoConfirmCardRecordId,
    resolveMediaTrackerState,
    resolvePipelineTrackerState,
    resolvePipelineVideoConfirmState,
    type ComicDramaAgentCardAction,
    type ComicDramaPipelineTracker,
} from "../lib/agent-card-history";
import { resolveComicDramaMissingGuide, useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import {
    useComicDramaStore,
    type ComicDramaAgentEvent,
    type ComicDramaComposePromptPayload,
    type ComicDramaSplitDraftPayload,
} from "../stores/use-comic-drama-store";
import type {
    ComicDramaAgentActionSuggestion,
    ComicDramaAgentHistoryMessage,
    ComicDramaEpisodePipeline,
    ComicDramaMediaResult,
    ComicDramaShot,
} from "../types";

type ComicDramaAgentPanelProps = {
    /** 当前全局选中的分集标识（具体分集ID或 all）。 */
    episodeId: string;
    /** 当前分集下的镜头列表。 */
    episodeShots: ComicDramaShot[];
    /** 当前选中的镜头ID。 */
    selectedShotId: string | null;
    /** 被外部通过「@AI」引用的镜头ID列表。 */
    mentionedShotIds: string[];
    /** 移除某个引用镜头芯片。 */
    onRemoveMention: (shotId: string) => void;
    /** 清空全部引用镜头芯片。 */
    onClearMentions: () => void;
    /** 引用当前选中镜头。 */
    onAttachCurrentShot: () => void;
    /** 点击助手建议的动作卡片（直接在对话内确认并执行）。 */
    onExecuteSuggestion: (suggestion: ComicDramaAgentActionSuggestion, suggestionKey: string, overrideModel?: string) => Promise<boolean | void> | boolean | void;
    /** 从历史卡片打开镜头拆分草稿左右对比审核弹窗。 */
    onOpenDraftReview?: () => void;
    /** 从历史卡片打开指定镜头的完整提示词预览弹窗。 */
    onPreviewPromptShot?: (shotId: string) => void;
    /** 从失败/部分失败历史卡片一键重试指定镜头提示词合成。 */
    onRetryComposePrompts?: (shotIds: string[], model?: string) => void;
    /** 从资产图/视频追踪卡片停止单个排队中或渲染中任务。 */
    onStopMedia?: (media: ComicDramaMediaResult) => void | Promise<void>;
    /** 当前正在停止中的媒体任务 ID 集合（每个任务独立并发取消，用于行级停止按钮 loading 与防连点）。 */
    stoppingMediaIds?: ReadonlySet<string>;
    /** 打开指定分集的一键出集弹窗（失败或已停止后点击「继续出集」）。 */
    onOpenOneClickForEpisode?: (episodeId?: string | null) => void;
    /** 打开与「批量生视频」一致的配置弹窗以确认一键出集最后一步的视频生成。 */
    onOpenPipelineVideoConfirm?: (pipeline: ComicDramaEpisodePipeline) => void;
};

/** 漫剧工作台右侧 Nana助手对话面板（与画布 Nana助手保持一致的视觉、任务卡片与弹簧对话动效）。 */
export function ComicDramaAgentPanel({
    episodeId,
    episodeShots,
    selectedShotId,
    mentionedShotIds,
    onRemoveMention,
    onClearMentions,
    onAttachCurrentShot,
    onExecuteSuggestion,
    onOpenDraftReview,
    onPreviewPromptShot,
    onRetryComposePrompts,
    onStopMedia,
    stoppingMediaIds,
    onOpenOneClickForEpisode,
    onOpenPipelineVideoConfirm,
}: ComicDramaAgentPanelProps) {
    const router = useRouter();
    const translate = useTranslation();
    const assistantName = translate("comicDrama.nanaAgent");
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const workspace = useComicDramaStore((state) => state.workspace);
    const reloadWorkspace = useComicDramaStore((state) => state.reloadWorkspace);
    const agentEvents = useComicDramaStore((state) => state.agentEvents);
    const messages = useComicDramaStore((state) => state.agentHistoryMessages);
    const setAgentHistoryMessages = useComicDramaStore((state) => state.setAgentHistoryMessages);
    const appendLocalAgentMessage = useComicDramaStore((state) => state.appendLocalAgentMessage);
    const clearAgentHistory = useComicDramaStore((state) => state.clearAgentHistory);
    const recordAgentCard = useComicDramaStore((state) => state.recordAgentCard);
    const recordAgentTextMessage = useComicDramaStore((state) => state.recordAgentTextMessage);
    const activeOperations = useComicDramaStore((state) => state.activeOperations);
    const activeOperationSessionId = useComicDramaStore((state) => state.activeOperationSessionId);
    const setActiveOperations = useComicDramaStore((state) => state.setActiveOperations);
    const applyOperationEvent = useComicDramaStore((state) => state.applyOperationEvent);
    const episodePipelines = useComicDramaStore((state) => state.episodePipelines);
    const setEpisodePipelines = useComicDramaStore((state) => state.setEpisodePipelines);
    const upsertEpisodePipeline = useComicDramaStore((state) => state.upsertEpisodePipeline);
    const pipelineActionId = useComicDramaStore((state) => state.pipelineActionId);
    const setPipelineActionId = useComicDramaStore((state) => state.setPipelineActionId);
    const setAgentSplittingEpisodeId = useComicDramaStore((state) => state.setAgentSplittingEpisodeId);
    const agentHistorySyncNonce = useComicDramaStore((state) => state.agentHistorySyncNonce);
    const requestEpisodeExportView = useComicDramaStore((state) => state.requestEpisodeExportView);
    const updateAgentEvent = useComicDramaStore((state) => state.updateAgentEvent);
    const removeAgentEvent = useComicDramaStore((state) => state.removeAgentEvent);
    const navigateToFieldHighlight = useComicDramaStore((state) => state.navigateToFieldHighlight);
    const { navigateToGuide } = useComicDramaErrorGuide();

    const seenUntrackedPipelineIdsRef = useRef<Set<string>>(new Set());
    const [cancelingOpIds, setCancelingOpIds] = useState<string[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [sending, setSending] = useState(false);
    const [animatingMsgId, setAnimatingMsgId] = useState<string | null>(null);
    const [draft, setDraft] = useState("");
    const [model, setModel] = useState("");
    const [quickMenuOpen, setQuickMenuOpen] = useState(false);
    const [sessionId, setSessionId] = useState("");
    const [skillOptions, setSkillOptions] = useState<SkillOption[]>([]);
    const [skillLoading, setSkillLoading] = useState(false);
    const [persistedSkillIds, setPersistedSkillIds] = useState<number[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<SkillOption[]>([]);
    const [historyTimeline, setHistoryTimeline] = useState<AgentTimelineItem[]>([]);
    const [submittingQuestion, setSubmittingQuestion] = useState(false);
    const [suggestionStates, setSuggestionStates] = useState<Record<string, "running" | "done">>({});
    const scrollRef = useRef<HTMLDivElement>(null);
    const workspaceDirtyRef = useRef(false);
    const isActiveTurnAttachedRef = useRef(false);
    const syncingHistoryRef = useRef(false);
    const streamingRunningRef = useRef(false);
    const sessionIdRef = useRef("");
    const syncSessionHistoryRef = useRef<(targetProjectId: string, initialLoad: boolean) => Promise<void>>(async () => undefined);
    const trailingHistoryTimelineRef = useRef<AgentTimelineItem[]>([]);
    const resumingHistoryTurnRef = useRef(false);

    const projectId = workspace?.projectId;

    const {
        isRunning: streamingRunning,
        streamingText,
        liveTimeline,
        pendingQuestion,
        setPendingQuestion,
        bindSession,
        ensureOperationSession,
        attachActiveTurn,
        getOpenSeq,
        runTurn,
        resumeQuestion,
        cancelTurn,
    } = useProjectAgentSSE({
        onConnected: () => {
            const state = useComicDramaStore.getState();
            const activePid = state.workspace?.projectId;
            if (activePid && (
                streamingRunningRef.current
                || isActiveTurnAttachedRef.current
                || sessionIdRef.current
                || state.activeOperations.length > 0
            )) {
                void syncSessionHistoryRef.current(activePid, false);
            }
        },
        onComicDramaOperationEvent: (event) => {
            applyOperationEvent(event);
        },
        onToolResult: (_callId, ok, _msg, data) => {
            if (ok && data?.workspaceChanged) {
                workspaceDirtyRef.current = true;
                void reloadWorkspace();
            }
            const charged = data?.chargedCredits !== undefined ? String(data.chargedCredits) : "";
            if (ok && charged && creditAmount(charged).greaterThan(0)) {
                void refreshCreditWallets().catch(() => undefined);
                message.info(`本次任务已消耗 ${charged} 积分`);
            }
        },
        onTaskComplete: ({ messageId, text, tokenUsage, timeline }) => {
            isActiveTurnAttachedRef.current = false;
            const mergedTimeline = resumingHistoryTurnRef.current
                ? mergeTimelineItems(trailingHistoryTimelineRef.current, timeline)
                : timeline;
            resumingHistoryTurnRef.current = false;
            setHistoryTimeline((prev) => stripTrailingTimeline(prev));
            const assistantId = messageId || `local_a_${Date.now()}`;
            const meta = JSON.stringify({
                tokenUsage: tokenUsage ?? undefined,
                timeline: mergedTimeline,
            });
            setAnimatingMsgId(assistantId);
            appendLocalAgentMessage({
                id: assistantId,
                role: "assistant",
                text: text || "已完成处理。",
                meta,
                createdAt: new Date().toISOString(),
            });
            if (tokenUsage && creditAmount(tokenUsage.consumedCredits || 0).greaterThan(0)) {
                void refreshCreditWallets().catch(() => undefined);
            }
            if (workspaceDirtyRef.current) {
                workspaceDirtyRef.current = false;
                void reloadWorkspace();
            }
        },
        onCanceled: (stoppedMsg, timeline) => {
            isActiveTurnAttachedRef.current = false;
            const mergedTimeline = resumingHistoryTurnRef.current
                ? mergeTimelineItems(trailingHistoryTimelineRef.current, timeline)
                : timeline;
            resumingHistoryTurnRef.current = false;
            setHistoryTimeline((prev) => stripTrailingTimeline(prev));
            recordAgentTextMessage("assistant", stoppedMsg || "已停止生成。", { timeline: mergedTimeline });
        },
        onError: (err, timeline) => {
            isActiveTurnAttachedRef.current = false;
            const mergedTimeline = resumingHistoryTurnRef.current
                ? mergeTimelineItems(trailingHistoryTimelineRef.current, timeline)
                : timeline;
            const preservedQuestions = mergedTimeline.filter((item) => item.kind === "ask-user" && item.status !== "waiting_user");
            resumingHistoryTurnRef.current = false;
            if (preservedQuestions.length > 0) {
                setHistoryTimeline((prev) => mergeTimelineItems(prev, preservedQuestions));
            }
            const errorText = err || `${assistantName}执行失败`;
            recordAgentCard({
                title: `${assistantName}执行失败`,
                description: errorText,
                outcome: "error",
            }, { focus: false });
            message.error(errorText);
        },
    });
    streamingRunningRef.current = streamingRunning;
    sessionIdRef.current = sessionId;

    const isBusy = sending || streamingRunning;
    const historyTimelineGroups = useMemo(
        () => partitionTimelineByAssistantMessage(historyTimeline),
        [historyTimeline],
    );
    trailingHistoryTimelineRef.current = historyTimelineGroups.trailing;

    const refreshSkills = useCallback(async () => {
        setSkillLoading(true);
        try {
            const result = await listSkills("general");
            setSkillOptions(result.skills || []);
        } catch {
            // 保留已有列表
        } finally {
            setSkillLoading(false);
        }
    }, []);

    useEffect(() => {
        void refreshSkills();
    }, [refreshSkills]);

    useEffect(() => {
        if (!persistedSkillIds.length || !skillOptions.length) return;
        setSelectedSkills(resolveSelectedSkillsByIds(persistedSkillIds, skillOptions));
        setPersistedSkillIds([]);
    }, [persistedSkillIds, skillOptions]);

    useEffect(() => {
        if (!model && config.textModel) {
            setModel(config.textModel);
        }
    }, [config.textModel, model]);

    useEffect(() => {
        if (!activeOperationSessionId) return;
        ensureOperationSession(activeOperationSessionId);
        if (!sessionIdRef.current) {
            setSessionId(activeOperationSessionId);
            sessionIdRef.current = activeOperationSessionId;
        }
    }, [activeOperationSessionId, ensureOperationSession]);

    // 取消成功后保持 loading 直到操作真正从 activeOperations 移除，防止收尾期重复点击。
    useEffect(() => {
        if (cancelingOpIds.length === 0) return;
        const alive = new Set(activeOperations.map((op) => op.operationId));
        setCancelingOpIds((prev) => {
            const next = prev.filter((id) => alive.has(id));
            return next.length === prev.length ? prev : next;
        });
    }, [activeOperations, cancelingOpIds.length]);

    const handleCancelOperation = useCallback(async (operationId: string) => {
        if (!projectId || cancelingOpIds.includes(operationId)) return;
        setCancelingOpIds((prev) => [...prev, operationId]);
        try {
            await cancelComicDramaOperation(projectId, operationId);
            message.info("已发送取消请求，正在收尾…");
        } catch (error) {
            setCancelingOpIds((prev) => prev.filter((id) => id !== operationId));
            message.error(error instanceof Error ? error.message : "取消任务失败");
        }
    }, [cancelingOpIds, message, projectId]);

    const syncSessionHistory = useCallback(async (targetProjectId: string, initialLoad: boolean) => {
        if (!initialLoad && syncingHistoryRef.current) return;
        syncingHistoryRef.current = true;
        const openSeqBefore = getOpenSeq();
        const syncStartedAt = Date.now();
        const prevActiveOpIds = useComicDramaStore.getState().activeOperations
            .filter((op) => op.projectId === targetProjectId)
            .map((op) => op.operationId);
        try {
            const res = await getComicDramaAgentHistory(targetProjectId);
            if (useComicDramaStore.getState().workspace?.projectId !== targetProjectId) return;
            const sid = res.sessionId || "";
            setSessionId(sid);
            sessionIdRef.current = sid;
            const nextMessages = res.messages || [];
            const nextTimeline = res.timeline || [];
            const serverActiveOps = res.activeOperations || [];
            const nextActiveOpIds = new Set(serverActiveOps.map((op) => op.operationId));
            const anyOpFinishedWhileDisconnected = !initialLoad
                && prevActiveOpIds.some((id) => !nextActiveOpIds.has(id));
            setAgentHistoryMessages(targetProjectId, nextMessages);
            setActiveOperations(targetProjectId, serverActiveOps, syncStartedAt);
            setEpisodePipelines(targetProjectId, res.pipelines || []);
            setHistoryTimeline(nextTimeline);
            if (initialLoad) {
                setPersistedSkillIds(res.skillIds || []);
                if (!(res.skillIds || []).length) setSelectedSkills([]);
            }
            if (res.activeTurn?.requestId) {
                if (partitionTimelineByAssistantMessage(nextTimeline).trailing.length > 0) {
                    resumingHistoryTurnRef.current = true;
                }
                isActiveTurnAttachedRef.current = true;
                attachActiveTurn({
                    sessionId: sid,
                    requestId: res.activeTurn.requestId,
                    timeline: res.activeTurn.liveTimeline || [],
                    streamingText: res.activeTurn.streamingText || "",
                });
                if (initialLoad && getOpenSeq() !== openSeqBefore) {
                    syncingHistoryRef.current = false;
                    void syncSessionHistoryRef.current(targetProjectId, false);
                }
                return;
            }
            const wasAttached = isActiveTurnAttachedRef.current || streamingRunningRef.current;
            isActiveTurnAttachedRef.current = false;
            if (initialLoad || wasAttached) {
                bindSession(sid);
                setPendingQuestion(res.suspendedQuestion?.questions?.length ? res.suspendedQuestion : null);
            }
            if (!initialLoad && (wasAttached || anyOpFinishedWhileDisconnected)) {
                void reloadWorkspace();
                if (anyOpFinishedWhileDisconnected) {
                    void refreshCreditWallets().catch(() => undefined);
                }
            }
        } finally {
            syncingHistoryRef.current = false;
        }
    }, [attachActiveTurn, bindSession, getOpenSeq, reloadWorkspace, setActiveOperations, setAgentHistoryMessages, setEpisodePipelines, setPendingQuestion]);
    syncSessionHistoryRef.current = syncSessionHistory;

    const prevHistorySyncNonceRef = useRef(agentHistorySyncNonce);
    useEffect(() => {
        if (!projectId || agentHistorySyncNonce <= prevHistorySyncNonceRef.current) return;
        prevHistorySyncNonceRef.current = agentHistorySyncNonce;
        void syncSessionHistoryRef.current(projectId, false);
    }, [agentHistorySyncNonce, projectId]);

    useEffect(() => {
        if (!projectId) return;
        let cancelled = false;
        setLoadingHistory(true);
        setAnimatingMsgId(null);
        setSuggestionStates({});
        isActiveTurnAttachedRef.current = false;
        syncingHistoryRef.current = false;
        resumingHistoryTurnRef.current = false;
        sessionIdRef.current = "";
        bindSession("");
        syncSessionHistory(projectId, true)
            .catch(() => {
                if (!cancelled) {
                    isActiveTurnAttachedRef.current = false;
                    setSessionId("");
                    sessionIdRef.current = "";
                    bindSession("");
                    setAgentHistoryMessages(projectId, []);
                    setHistoryTimeline([]);
                    setSelectedSkills([]);
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingHistory(false);
            });
        return () => {
            cancelled = true;
        };
    }, [projectId, bindSession, setAgentHistoryMessages, syncSessionHistory]);

    const scrollToBottom = useCallback(() => {
        const container = scrollRef.current;
        if (container) {
            container.scrollTop = container.scrollHeight;
        }
    }, []);

    const visibleEvents = useMemo(
        () => agentEvents.filter((item) => item.status !== "dismissed"),
        [agentEvents],
    );
    const hasRunningPipeline = useMemo(
        () => Object.values(episodePipelines).some((item) => item.status === "running" && (!projectId || item.projectId === projectId)),
        [episodePipelines, projectId],
    );
    const hasRunningEvent =
        activeOperations.length > 0
        || hasRunningPipeline
        || visibleEvents.some((item) => item.status === "running" || item.kind === "running");

    // 同步 Nana助手 ReAct 引擎直接执行 comic_split_episode_shots 工具的拆镜态到左侧骨架屏。
    useEffect(() => {
        const isSplittingToolRunning = streamingRunning && liveTimeline.some(
            (item) => item.kind === "tool-batch"
                && Boolean(item.tools?.some((tool) => tool.name === "comic_split_episode_shots" && tool.status === "running")),
        );
        setAgentSplittingEpisodeId(isSplittingToolRunning ? (episodeId || "all") : null);
    }, [streamingRunning, liveTimeline, episodeId, setAgentSplittingEpisodeId]);

    useEffect(() => () => {
        setAgentSplittingEpisodeId(null);
    }, [setAgentSplittingEpisodeId]);

    const untrackedLivePipelines = useMemo(() => {
        if (!projectId) return [] as ComicDramaEpisodePipeline[];
        const trackedIds = new Set<string>();
        for (const msg of messages) {
            const trackerId = parseComicDramaMessageMeta(msg.meta).eventCard?.pipelineTracker?.pipelineId;
            if (trackerId) trackedIds.add(trackerId);
        }
        const matched = Object.values(episodePipelines).filter((item) => {
            if (item.projectId !== projectId || trackedIds.has(item.id)) return false;
            if (item.status === "running" || item.status === "paused") {
                seenUntrackedPipelineIdsRef.current.add(item.id);
                return true;
            }
            return seenUntrackedPipelineIdsRef.current.has(item.id);
        });
        return matched.sort((a, b) => (Date.parse(a.createdAt || "") || 0) - (Date.parse(b.createdAt || "") || 0));
    }, [episodePipelines, messages, projectId]);

    const resolvePipelineEpisodeLabel = useCallback((epId?: string | null) => {
        if (!epId || epId === "all") return undefined;
        const ep = workspace?.scriptProject.episodes.find((item) => item.id === epId);
        return ep ? `第${ep.episodeNumber}集《${ep.title || "未命名"}》` : undefined;
    }, [workspace?.scriptProject.episodes]);

    const handleResumePipelineCard = useCallback(async (pipelineId: string) => {
        if (!projectId || pipelineActionId) return;
        setPipelineActionId(pipelineId);
        try {
            const resumed = await resumeComicDramaPipeline(projectId, pipelineId);
            upsertEpisodePipeline(resumed);
            message.success("已继续生成提示词、镜头视频与成片");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "继续流水线失败");
        } finally {
            setPipelineActionId(null);
        }
    }, [message, pipelineActionId, projectId, setPipelineActionId, upsertEpisodePipeline]);

    const handleCancelPipelineCard = useCallback(async (pipelineId: string) => {
        if (!projectId || pipelineActionId) return;
        setPipelineActionId(pipelineId);
        try {
            const canceled = await cancelComicDramaPipeline(projectId, pipelineId);
            upsertEpisodePipeline(canceled);
            message.info("已停止当前一键出集流水线");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "停止流水线失败");
        } finally {
            setPipelineActionId(null);
        }
    }, [message, pipelineActionId, projectId, setPipelineActionId, upsertEpisodePipeline]);

    const renderPipelineCard = (
        tracker: ComicDramaPipelineTracker,
        livePipeline: ComicDramaEpisodePipeline | undefined,
        key: string,
    ) => {
        const state = resolvePipelineTrackerState(
            tracker,
            livePipeline,
            resolvePipelineEpisodeLabel(tracker.episodeId ?? livePipeline?.episodeId),
            { historyLoaded: !loadingHistory },
        );
        const busy = pipelineActionId === tracker.pipelineId;
        const targetEpId = tracker.episodeId || livePipeline?.episodeId || episodeId || "all";
        const failedGuide = state.pipelineStatus === "failed"
            ? resolveComicDramaMissingGuide(state.errorMessage || state.liveMessage)
            : null;

        const footer = state.pipelineStatus === "running" ? (
            <div className="w-full min-w-0 space-y-1.5 text-[11px]">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-line)]" aria-hidden="true">
                    <div
                        className="h-full rounded-full bg-[var(--studio-action)] transition-all duration-300 motion-reduce:transition-none"
                        style={{ width: `${Math.max(state.percent, 5)}%` }}
                    />
                </div>
                <div className="truncate text-[var(--studio-muted)]">{state.liveMessage}</div>
            </div>
        ) : state.pipelineStatus === "paused" ? (
            <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="min-w-0 flex-1 text-[var(--studio-warning)]">{state.liveMessage}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                        size="small"
                        loading={busy}
                        disabled={Boolean(pipelineActionId && !busy)}
                        onClick={() => void handleCancelPipelineCard(tracker.pipelineId)}
                    >
                        停止
                    </Button>
                    <Button
                        size="small"
                        type="primary"
                        loading={busy}
                        disabled={Boolean(pipelineActionId && !busy)}
                        onClick={() => {
                            if (livePipeline && isPipelineAwaitingVideoConfirm(livePipeline) && onOpenPipelineVideoConfirm) {
                                onOpenPipelineVideoConfirm(livePipeline);
                            } else {
                                void handleResumePipelineCard(tracker.pipelineId);
                            }
                        }}
                    >
                        {isPipelineAwaitingVideoConfirm(livePipeline) ? "选择模型并确认生成" : "继续合成提示词"}
                    </Button>
                </div>
            </div>
        ) : state.pipelineStatus === "failed" ? (
            <div className="w-full min-w-0 space-y-2 text-[11px]">
                <div className="break-words text-[var(--studio-danger)]">{state.errorMessage}</div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {failedGuide ? (
                        <Button size="small" type="primary" onClick={() => navigateToGuide(failedGuide)}>
                            {failedGuide.buttonText}
                        </Button>
                    ) : null}
                    {onOpenOneClickForEpisode ? (
                        <Button size="small" onClick={() => onOpenOneClickForEpisode(targetEpId)}>
                            继续出集
                        </Button>
                    ) : null}
                </div>
            </div>
        ) : state.pipelineStatus === "canceled" ? (
            <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="min-w-0 flex-1 text-[var(--studio-muted)]">{state.liveMessage}</span>
                {onOpenOneClickForEpisode ? (
                    <Button size="small" onClick={() => onOpenOneClickForEpisode(targetEpId)}>
                        继续出集
                    </Button>
                ) : null}
            </div>
        ) : state.pipelineStatus === "completed" ? (
            <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="min-w-0 flex-1 truncate text-[var(--studio-muted)]">{state.liveMessage}</span>
                <Button
                    size="small"
                    type="primary"
                    onClick={() => requestEpisodeExportView(targetEpId, false)}
                >
                    前往成片预览
                </Button>
            </div>
        ) : null;

        return (
            <NanaTaskTimeline
                key={key}
                title={state.title}
                status={state.status}
                summary={state.summary}
                defaultExpanded={state.defaultExpanded}
                maxBodyHeight={320}
                persistentFooter
                headerActions={
                    state.pipelineStatus === "running" ? (
                        <Button
                            size="small"
                            type="text"
                            danger
                            loading={busy}
                            disabled={Boolean(pipelineActionId && !busy)}
                            className="h-5! px-1.5! text-[11px]!"
                            onClick={() => void handleCancelPipelineCard(tracker.pipelineId)}
                        >
                            停止
                        </Button>
                    ) : undefined
                }
                items={state.items.map((row) => ({
                    id: row.id,
                    name: row.name,
                    status: row.status,
                    statusText: row.statusText,
                    detailText: row.detailText,
                }))}
                footer={footer}
            />
        );
    };

    // 历史加载完成后，把尚未锚定的内联卡片绑定到当前末尾消息，避免后续新发消息反而排到旧卡片前面
    useEffect(() => {
        if (loadingHistory) return;
        const unanchored = agentEvents.filter((item) => item.afterMessageId === undefined);
        if (unanchored.length === 0) return;
        const anchorId = messages.length > 0 ? messages[messages.length - 1].id : null;
        for (const item of unanchored) {
            updateAgentEvent(item.id, { afterMessageId: anchorId });
        }
    }, [loadingHistory, agentEvents, messages, updateAgentEvent]);

    const groupedEvents = useMemo(() => {
        const leading: ComicDramaAgentEvent[] = [];
        const byMessageId = new Map<string, ComicDramaAgentEvent[]>();
        const trailing: ComicDramaAgentEvent[] = [];
        const messageIds = new Set(messages.map((item) => item.id));
        const attachAfter = (messageId: string, event: ComicDramaAgentEvent) => {
            const list = byMessageId.get(messageId);
            if (list) list.push(event);
            else byMessageId.set(messageId, [event]);
        };
        for (const event of visibleEvents) {
            if (event.afterMessageId === null) {
                leading.push(event);
                continue;
            }
            if (event.afterMessageId && messageIds.has(event.afterMessageId)) {
                attachAfter(event.afterMessageId, event);
                continue;
            }
            if (event.afterMessageId && messages.length > 0) {
                let matchedId: string | null = null;
                for (const msg of messages) {
                    const ts = msg.createdAt ? Date.parse(msg.createdAt) : Number.NaN;
                    if (Number.isFinite(ts) && ts <= event.createdAt) {
                        matchedId = msg.id;
                    }
                }
                if (matchedId) {
                    attachAfter(matchedId, event);
                    continue;
                }
            }
            trailing.push(event);
        }
        return { leading, byMessageId, trailing };
    }, [messages, visibleEvents]);

    useEffect(() => {
        scrollToBottom();
    }, [messages, visibleEvents, activeOperations, untrackedLivePipelines, isBusy, streamingText, liveTimeline, pendingQuestion, scrollToBottom]);

    const selectedShot = useMemo(
        () => episodeShots.find((shot) => shot.id === selectedShotId) || null,
        [episodeShots, selectedShotId],
    );

    const episodeTitle = useMemo(() => {
        if (!workspace || !episodeId || episodeId === "all") return "全部分集";
        const ep = workspace.scriptProject.episodes.find((item) => item.id === episodeId);
        return ep ? `第${ep.episodeNumber}集${ep.title ? ` · ${ep.title}` : ""}` : "当前分集";
    }, [workspace, episodeId]);

    const quickPrompts = useMemo(() => {
        if (episodeShots.length === 0) {
            return [
                "帮我诊断这一集剧本，规划分镜节奏并建议出集方案",
                "按紧凑爽感短剧节奏，帮我拆分本集镜头",
            ];
        }
        const items: string[] = [];
        if (selectedShot) {
            items.push(`优化镜头 #${selectedShot.shotNumber} 的最终视频提示词，强化电影质感`);
            items.push(`把镜头 #${selectedShot.shotNumber} 的画面和对白改得更有戏剧张力`);
        }
        items.push("诊断本集还缺哪些资产、提示词和视频，给出一键补齐建议");
        return items.slice(0, 3);
    }, [episodeShots.length, selectedShot]);

    // 按分类估算当前漫剧助手的上下文 Token 占用（32K 窗口，与服务端实际注入上下文对齐）。
    const contextUsage = useMemo(() => {
        const systemTokens = 560;
        const shotTokens = Math.round((episodeShots.length * 220) / 2);
        const mentionTokens = Math.round((mentionedShotIds.length * 160) / 2);
        const historyTokens = Math.round(messages.slice(-12).reduce((sum, item) => sum + Math.min(item.text.length, 800), 0) / 2);
        return {
            maxTokens: 32000,
            segments: [
                { key: "system", label: "系统提示词", color: "#6366f1", tokens: systemTokens },
                { key: "shots", label: "当前分集分镜", color: "#10b981", tokens: shotTokens },
                { key: "messages", label: "对话消息", color: "#f59e0b", tokens: historyTokens },
                { key: "mentions", label: "@ 引用镜头", color: "#8b5cf6", tokens: mentionTokens },
            ],
        };
    }, [episodeShots.length, mentionedShotIds.length, messages]);

    const handleSend = async (overrideText?: string) => {
        if (!projectId || isBusy) return;
        const text = (typeof overrideText === "string" ? overrideText : draft).trim();
        if (!text) return;
        if (typeof overrideText !== "string") setDraft("");
        setQuickMenuOpen(false);
        setPendingQuestion(null);
        workspaceDirtyRef.current = false;
        resumingHistoryTurnRef.current = false;
        setHistoryTimeline((prev) => stripTrailingTimeline(prev));

        const optimisticUser: ComicDramaAgentHistoryMessage = {
            id: `local_u_${Date.now()}`,
            role: "user",
            text,
            createdAt: new Date().toISOString(),
        };
        appendLocalAgentMessage(optimisticUser);
        const currentMentions = [...mentionedShotIds];
        onClearMentions();
        setSending(true);
        try {
            const started = await runTurn(() =>
                chatComicDramaAgentStream({
                    projectId,
                    episodeId: episodeId === "all" ? undefined : episodeId,
                    selectedShotId: selectedShotId || undefined,
                    mentionedShotIds: currentMentions.length > 0 ? currentMentions : undefined,
                    message: text,
                    model: model || config.textModel || undefined,
                    skillIds: selectedSkills.map((item) => item.id),
                }),
            );
            if (started?.sessionId) {
                setSessionId(started.sessionId);
            }
        } catch (error) {
            const errorText = error instanceof Error ? error.message : `${assistantName}请求失败`;
            recordAgentCard({ title: `${assistantName}请求失败`, description: errorText, outcome: "error" }, { focus: false });
            message.error(errorText);
        } finally {
            setSending(false);
        }
    };

    const handleSubmitQuestionAnswers = async (
        answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>,
        skipped: boolean,
    ) => {
        if (!projectId || !sessionId || !pendingQuestion || submittingQuestion) return;
        const currentQuestion = pendingQuestion;
        const answeredItem = buildAnsweredAskUserTimelineItem(currentQuestion, answers, skipped, Date.now());
        const prefixTimeline = trailingHistoryTimelineRef.current;
        resumingHistoryTurnRef.current = prefixTimeline.length > 0;
        setSubmittingQuestion(true);
        try {
            await resumeQuestion(
                () =>
                    submitComicDramaQuestionAnswers({
                        projectId,
                        sessionId,
                        callId: currentQuestion.callId,
                        skipped,
                        answers,
                        episodeId: episodeId === "all" ? undefined : episodeId,
                        selectedShotId: selectedShotId || undefined,
                        mentionedShotIds: mentionedShotIds.length > 0 ? mentionedShotIds : undefined,
                        model: model || config.textModel || undefined,
                        skillIds: selectedSkills.map((item) => item.id),
                    }),
                { answeredItem, prefixTimeline },
            );
        } catch (error) {
            resumingHistoryTurnRef.current = false;
            const errorText = error instanceof Error ? error.message : `${assistantName}恢复执行失败`;
            recordAgentCard({ title: `${assistantName}恢复执行失败`, description: errorText, outcome: "error" }, { focus: false });
            message.error(errorText);
        } finally {
            setSubmittingQuestion(false);
        }
    };

    const handleReset = async () => {
        if (!projectId || isBusy) return;
        try {
            const reset = await resetComicDramaAgentSession(projectId);
            const sid = reset.sessionId || "";
            setSessionId(sid);
            bindSession(sid);
            resumingHistoryTurnRef.current = false;
            setHistoryTimeline([]);
            setSelectedSkills([]);
            setPersistedSkillIds([]);
            setAnimatingMsgId(null);
            setSuggestionStates({});
            clearAgentHistory();
            onClearMentions();
            message.success(`已开启新的${assistantName}对话`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "重置会话失败");
        }
    };

    const persistedConfirmedSuggestionKeys = useMemo(
        () => collectConfirmedSuggestionKeys(messages),
        [messages],
    );
    const hasPendingDraft = Boolean(workspace?.shotDrafts?.some((draft) => draft.status === "pending"));
    const existingShotIds = useMemo(
        () => new Set((workspace?.shots || []).map((shot) => shot.id)),
        [workspace?.shots],
    );

    const handleCardAction = useCallback((action: ComicDramaAgentCardAction) => {
        if (action.type === "openDraftReview") {
            onOpenDraftReview?.();
            return;
        }
        if (action.type === "previewPrompt") {
            onPreviewPromptShot?.(action.shotId);
            return;
        }
        if (action.type === "retryComposePrompts") {
            onRetryComposePrompts?.(action.shotIds, action.model);
            return;
        }
        if (action.target.area === "script") {
            const scriptProjectId = useComicDramaStore.getState().workspace?.scriptProjectId;
            if (scriptProjectId) {
                router.push(`/script/${encodeURIComponent(scriptProjectId)}`);
            } else {
                navigateToFieldHighlight({ area: "settings", settingsTab: "readiness" });
            }
            return;
        }
        navigateToFieldHighlight(action.target);
    }, [navigateToFieldHighlight, onOpenDraftReview, onPreviewPromptShot, onRetryComposePrompts, router]);

    const handleConfirmSuggestion = async (key: string, suggestion: ComicDramaAgentActionSuggestion) => {
        if (suggestionStates[key] === "running" || suggestionStates[key] === "done" || persistedConfirmedSuggestionKeys.has(key)) return;
        setSuggestionStates((prev) => ({ ...prev, [key]: "running" }));
        try {
            const result = await onExecuteSuggestion(suggestion, key, model || config.textModel || undefined);
            setSuggestionStates((prev) => {
                if (result === false) {
                    const next = { ...prev };
                    delete next[key];
                    return next;
                }
                return { ...prev, [key]: "done" };
            });
        } catch {
            setSuggestionStates((prev) => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
        }
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--studio-panel-solid)]">
            {/* 精简状态栏（与画布 Nana助手标题栏风格一致） */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-line)] px-3.5 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-1.5 text-[var(--studio-muted)]">
                    <span className="grid size-5 shrink-0 place-items-center rounded-md bg-[color-mix(in_srgb,var(--studio-ink)_8%,transparent)] text-[var(--studio-muted)]">
                        <Clapperboard className="size-3" />
                    </span>
                    <span className="truncate font-medium text-[var(--studio-ink)]">{episodeTitle}</span>
                    {selectedShot ? (
                        <span className="shrink-0 text-[var(--studio-muted)]">· #{selectedShot.shotNumber}</span>
                    ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <NanaHeaderStatus active={isBusy || hasRunningEvent} />
                    <Tooltip title={activeOperations.length > 0 || hasRunningPipeline ? "当前有后台任务正在执行，请等待完成或先取消后再新建对话" : translate("canvas.newConversation")}>
                        <button
                            type="button"
                            onClick={() => void handleReset()}
                            disabled={isBusy || activeOperations.length > 0 || hasRunningPipeline}
                            className="grid size-7 cursor-pointer place-items-center rounded-lg text-[var(--studio-muted)]! opacity-70 transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-30"
                            aria-label={translate("canvas.newConversation")}
                        >
                            <MessageSquarePlus className="size-4" />
                        </button>
                    </Tooltip>
                </div>
            </div>

            {/* 对话消息流 */}
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                <div className="flex flex-col gap-3">
                    {loadingHistory ? (
                        <div className="flex items-center justify-center py-12">
                            <Spin size="small" />
                        </div>
                    ) : messages.length === 0 && visibleEvents.length === 0 && activeOperations.length === 0 && untrackedLivePipelines.length === 0 && !isBusy && !pendingQuestion ? (
                        <div className="space-y-4 py-6">
                            <div className="text-center">
                                <div className="text-sm font-medium text-[var(--studio-ink)]">{assistantName}已就绪</div>
                                <p className="mt-1.5 text-xs leading-5 text-[var(--studio-muted)]">
                                    可以直接让我修改镜头画面、景别、对白或最终视频提示词（改完立即生效）；涉及拆镜头、补资产图、批量生视频或一键出集时，我会输出确认任务卡片。
                                </p>
                            </div>
                            <div className="space-y-1.5">
                                {quickPrompts.map((prompt) => (
                                    <button
                                        key={prompt}
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleSend(prompt)}
                                        className="block w-full cursor-pointer rounded-xl border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_3%,var(--studio-panel-solid))] px-3 py-2 text-left text-xs! leading-5 text-[var(--studio-text)]! transition-colors hover:border-[var(--studio-primary-line)] hover:text-[var(--studio-ink)]! disabled:opacity-50"
                                    >
                                        {prompt}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <>
                        {groupedEvents.leading.map((event) => (
                            <AgentInlineEventCard
                                key={event.id}
                                event={event}
                                onUpdate={(patch) => updateAgentEvent(event.id, patch)}
                            />
                        ))}
                        {messages.map((item) => {
                            const attachedEvents = groupedEvents.byMessageId.get(item.id) || [];
                            const renderAttached = () => attachedEvents.map((event) => (
                                <AgentInlineEventCard
                                    key={event.id}
                                    event={event}
                                    onUpdate={(patch) => updateAgentEvent(event.id, patch)}
                                />
                            ));
                            if (item.role === "user") {
                                return (
                                    <Fragment key={item.id}>
                                        <NanaChatBubble role="user" text={item.text} />
                                        {renderAttached()}
                                    </Fragment>
                                );
                            }
                            const meta = parseComicDramaMessageMeta(item.meta);
                            const eventCard = meta.eventCard;
                            if (eventCard) {
                                if (eventCard.pipelineVideoConfirm) {
                                    const confirmMeta = eventCard.pipelineVideoConfirm;
                                    const stableKey = meta.recordId || pipelineVideoConfirmCardRecordId(confirmMeta.pipelineId);
                                    const livePipeline = episodePipelines[confirmMeta.pipelineId];
                                    const rawVideoModel = typeof livePipeline?.config?.videoModel === "string"
                                        ? livePipeline.config.videoModel
                                        : "";
                                    const confirmState = resolvePipelineVideoConfirmState(confirmMeta, livePipeline, {
                                        modelLabel: rawVideoModel ? modelOptionName(rawVideoModel) : undefined,
                                    });
                                    const busy = pipelineActionId === confirmMeta.pipelineId;
                                    return (
                                        <Fragment key={stableKey}>
                                            <NanaApprovalCard
                                                title={eventCard.title}
                                                description={eventCard.description}
                                                variant={
                                                    confirmState.status === "confirmed"
                                                        ? "done"
                                                        : confirmState.status
                                                }
                                                badge={
                                                    confirmState.status === "confirmed"
                                                        ? "已确认"
                                                        : confirmState.status === "cancelled"
                                                            ? "已取消"
                                                            : "待确认"
                                                }
                                                actions={
                                                    confirmState.status === "pending" ? (
                                                        <div className="flex items-center gap-1.5">
                                                            <Button
                                                                size="small"
                                                                loading={busy}
                                                                disabled={Boolean(pipelineActionId && !busy)}
                                                                onClick={() => void handleCancelPipelineCard(confirmMeta.pipelineId)}
                                                            >
                                                                暂不生成
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                type="primary"
                                                                disabled={Boolean(pipelineActionId && !busy) || !livePipeline || !onOpenPipelineVideoConfirm}
                                                                onClick={() => {
                                                                    if (livePipeline && onOpenPipelineVideoConfirm) {
                                                                        onOpenPipelineVideoConfirm(livePipeline);
                                                                    }
                                                                }}
                                                            >
                                                                选择模型并确认生成
                                                            </Button>
                                                        </div>
                                                    ) : undefined
                                                }
                                            >
                                                {confirmState.details.length > 0 ? (
                                                    <ul className="m-0 list-disc space-y-1 pl-4 text-xs text-[var(--studio-muted)]">
                                                        {confirmState.details.map((line, index) => (
                                                            <li key={index}>{line}</li>
                                                        ))}
                                                    </ul>
                                                ) : null}
                                            </NanaApprovalCard>
                                            {renderAttached()}
                                        </Fragment>
                                    );
                                }
                                if (eventCard.pipelineTracker) {
                                    const stableKey = meta.recordId || pipelineCardRecordId(eventCard.pipelineTracker.pipelineId);
                                    const livePipeline = episodePipelines[eventCard.pipelineTracker.pipelineId];
                                    return (
                                        <Fragment key={stableKey}>
                                            {renderPipelineCard(eventCard.pipelineTracker, livePipeline, stableKey)}
                                            {renderAttached()}
                                        </Fragment>
                                    );
                                }
                                if (eventCard.mediaTracker) {
                                    const mediaState = resolveMediaTrackerState(
                                        eventCard.mediaTracker,
                                        workspace?.media || [],
                                    );
                                    return (
                                        <Fragment key={item.id}>
                                            <NanaTaskTimeline
                                                title={eventCard.title}
                                                status={mediaState.status}
                                                summary={mediaState.summary}
                                                defaultExpanded={mediaState.hasActive}
                                                maxBodyHeight={320}
                                                items={mediaState.items.map((row) => ({
                                                    id: row.id,
                                                    name: row.name,
                                                    status: row.status,
                                                    statusText: row.statusText,
                                                    detailText: row.detailText,
                                                    actions:
                                                        row.media
                                                        && (row.media.status === "queued" || row.media.status === "processing")
                                                        && onStopMedia ? (
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                danger
                                                                loading={Boolean(stoppingMediaIds?.has(row.media.id))}
                                                                disabled={Boolean(stoppingMediaIds?.has(row.media.id)) || !row.media.taskId}
                                                                className="h-5! px-1.5! text-[11px]!"
                                                                onClick={() => void onStopMedia(row.media!)}
                                                            >
                                                                停止
                                                            </Button>
                                                        ) : undefined,
                                                }))}
                                            />
                                            {renderAttached()}
                                        </Fragment>
                                    );
                                }
                                const action = eventCard.action;
                                const canRenderAction = Boolean(
                                    action && (
                                        (action.type === "openDraftReview" && hasPendingDraft && onOpenDraftReview)
                                        || (action.type === "previewPrompt" && existingShotIds.has(action.shotId) && onPreviewPromptShot)
                                        || (action.type === "retryComposePrompts" && action.shotIds.length > 0 && onRetryComposePrompts)
                                        || action.type === "navigateField"
                                    ),
                                );
                                const badgeLabel = eventCard.badge || (
                                    eventCard.outcome === "confirmed" ? "已确认"
                                        : eventCard.outcome === "cancelled" ? "已取消"
                                            : eventCard.outcome === "error" ? "执行失败"
                                                : "已处理"
                                );
                                return (
                                    <Fragment key={item.id}>
                                        <NanaApprovalCard
                                            title={eventCard.title}
                                            tag={eventCard.tag}
                                            badge={badgeLabel}
                                            description={eventCard.description}
                                            variant={
                                                eventCard.outcome === "error"
                                                    ? "error"
                                                    : eventCard.outcome === "cancelled"
                                                        ? "cancelled"
                                                        : "done"
                                            }
                                            actions={
                                                canRenderAction && action ? (
                                                    <Button size="small" type="primary" onClick={() => handleCardAction(action)}>
                                                        {action.label}
                                                    </Button>
                                                ) : undefined
                                            }
                                        >
                                            {eventCard.details && eventCard.details.length > 0 ? (
                                                <ul className="m-0 list-disc space-y-1 pl-4 text-xs text-[var(--studio-muted)]">
                                                    {eventCard.details.map((line, index) => (
                                                        <li key={index}>{line}</li>
                                                    ))}
                                                </ul>
                                            ) : null}
                                            {eventCard.timeline && eventCard.timeline.items.length > 0 ? (
                                                <div className="mt-2">
                                                    <NanaTaskTimeline
                                                        title={eventCard.timeline.title}
                                                        status={eventCard.timeline.status}
                                                        summary={eventCard.timeline.summary}
                                                        defaultExpanded={
                                                            eventCard.timeline.status === "failed"
                                                            || eventCard.timeline.status === "warning"
                                                        }
                                                        maxBodyHeight={260}
                                                        items={eventCard.timeline.items.map((row) => ({
                                                            id: row.id,
                                                            name: row.name,
                                                            meta: [
                                                                row.meta,
                                                                row.durationMs ? `${(row.durationMs / 1000).toFixed(1)}s` : "",
                                                            ].filter(Boolean).join(" · ") || undefined,
                                                            status: row.status,
                                                            statusText: row.statusText,
                                                            detailText: row.detailText,
                                                            actions:
                                                                row.status === "failed" && onRetryComposePrompts && existingShotIds.has(row.id) ? (
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        className="h-5! px-1.5! text-[11px]!"
                                                                        onClick={() => onRetryComposePrompts([row.id])}
                                                                    >
                                                                        重试
                                                                    </Button>
                                                                ) : row.status === "done" && onPreviewPromptShot && existingShotIds.has(row.id) ? (
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        className="h-5! px-1.5! text-[11px]!"
                                                                        onClick={() => onPreviewPromptShot(row.id)}
                                                                    >
                                                                        预览
                                                                    </Button>
                                                                ) : undefined,
                                                        }))}
                                                    />
                                                </div>
                                            ) : null}
                                        </NanaApprovalCard>
                                        {renderAttached()}
                                    </Fragment>
                                );
                            }
                            const edits = meta.appliedEdits || [];
                            const suggestions = meta.suggestions || [];
                            const roundTimeline = meta.timeline || historyTimelineGroups.byMessageId.get(item.id) || [];
                            return (
                                <Fragment key={item.id}>
                                    <div className="space-y-2">
                                        {roundTimeline.length > 0 ? <StudioAgentTimeline items={roundTimeline} /> : null}
                                        {edits.length > 0 ? (
                                            <NanaThinkingRow
                                                title="执行步骤"
                                                preview={`已修订 ${edits.length} 个镜头`}
                                                steps={edits.map((edit) => ({
                                                    id: `${edit.shotId}-${edit.shotNumber}`,
                                                    label: `更新镜头 #${edit.shotNumber}：${edit.updatedFields.join("、")}`,
                                                    status: "done",
                                                }))}
                                            />
                                        ) : null}

                                        <NanaChatBubble
                                            role="assistant"
                                            text={item.text}
                                            animated={item.id === animatingMsgId}
                                            onHeightChange={scrollToBottom}
                                        />

                                        {meta.tokenUsage ? <TokenUsageBadge usage={meta.tokenUsage} /> : null}

                                        {edits.length > 0 ? (
                                            <NanaTaskTimeline
                                                title={`已自动生效 ${edits.length} 项镜头修订`}
                                                status="done"
                                                summary="已落库"
                                                defaultExpanded={item.id === animatingMsgId}
                                                items={edits.map((edit) => ({
                                                    id: `${edit.shotId}-${edit.shotNumber}`,
                                                    name: `镜头 #${edit.shotNumber}`,
                                                    meta: edit.updatedFields.join("、"),
                                                    status: "done",
                                                    statusText: "已生效",
                                                }))}
                                            />
                                        ) : null}

                                        {suggestions.map((suggestion, index) => {
                                            const key = `${item.id}:${index}`;
                                            const isConfirmed = suggestionStates[key] === "done" || persistedConfirmedSuggestionKeys.has(key);
                                            const status = isConfirmed ? "done" : suggestionStates[key];
                                            const confirmLabel = suggestion.actionType === "exportVideo" ? "确认导出" : "确认生成";
                                            return (
                                                <NanaApprovalCard
                                                    key={`${suggestion.actionType}-${index}`}
                                                    title={`待确认操作 · ${suggestion.label}`}
                                                    description={suggestion.description}
                                                    variant={status === "done" ? "done" : "pending"}
                                                    badge={status === "done" ? "已确认" : status === "running" ? "执行中" : undefined}
                                                    actions={
                                                        status === "done" ? undefined : (
                                                            <Button
                                                                size="small"
                                                                type="primary"
                                                                loading={status === "running"}
                                                                disabled={status === "running"}
                                                                onClick={() => void handleConfirmSuggestion(key, suggestion)}
                                                            >
                                                                {confirmLabel}
                                                            </Button>
                                                        )
                                                    }
                                                />
                                            );
                                        })}
                                    </div>
                                    {renderAttached()}
                                </Fragment>
                            );
                        })}

                        {groupedEvents.trailing.map((event) => (
                            <AgentInlineEventCard
                                key={event.id}
                                event={event}
                                onUpdate={(patch) => updateAgentEvent(event.id, patch)}
                            />
                        ))}
                        {untrackedLivePipelines.map((pipe) => {
                            const cfg = (pipe.config || {}) as Record<string, unknown>;
                            return renderPipelineCard(
                                {
                                    pipelineId: pipe.id,
                                    episodeId: pipe.episodeId ?? null,
                                    executionMode: pipe.executionMode === "auto" ? "auto" : "review",
                                    includeSplit: Boolean(cfg.includeSplit),
                                    includeAssets: Boolean(cfg.includeAssets),
                                    includePrompts: Boolean(cfg.includePrompts),
                                    includeVideos: Boolean(cfg.includeVideos),
                                },
                                pipe,
                                pipelineCardRecordId(pipe.id),
                            );
                        })}
                        {activeOperations.map((op) => {
                            const canceling = cancelingOpIds.includes(op.operationId);
                            return (
                                <NanaTaskTimeline
                                    key={op.operationId}
                                    title={op.title}
                                    status="running"
                                    summary={op.summary}
                                    defaultExpanded
                                    autoExpandActiveStream
                                    maxBodyHeight={360}
                                    headerActions={
                                        <Button
                                            size="small"
                                            type="text"
                                            danger
                                            loading={canceling}
                                            className="h-5! px-1.5! text-[11px]!"
                                            onClick={() => void handleCancelOperation(op.operationId)}
                                        >
                                            取消
                                        </Button>
                                    }
                                    items={op.items.map((item) => ({
                                        id: item.id,
                                        name: item.name,
                                        meta: [
                                            item.meta,
                                            item.durationMs ? `${(item.durationMs / 1000).toFixed(1)}s` : "",
                                            item.chargedCredits && Number(item.chargedCredits) > 0
                                                ? `${item.chargedCredits} 积分`
                                                : "",
                                        ].filter(Boolean).join(" · ") || undefined,
                                        status: item.status,
                                        statusText: item.statusText,
                                        detailText: item.detailText,
                                        streamOutput: item.streamOutput,
                                    }))}
                                />
                            );
                        })}
                        {historyTimelineGroups.trailing.length > 0 && liveTimeline.length === 0 ? (
                            <StudioAgentTimeline items={historyTimelineGroups.trailing} />
                        ) : null}
                        </>
                    )}

                    {liveTimeline.length > 0 ? <StudioAgentTimeline items={liveTimeline} active={streamingRunning} /> : null}

                    {streamingText ? (
                        <StreamingReplyBubble
                            animated
                            text={streamingText}
                            thinking={false}
                            onHeightChange={scrollToBottom}
                        />
                    ) : isBusy && liveTimeline.length === 0 ? (
                        <NanaThinkingRow
                            active
                            showBubble
                            preview={`分析 ${episodeTitle}${selectedShot ? ` · 镜头 #${selectedShot.shotNumber}` : ""} 上下文…`}
                            thinkingLabel={translate("chat.thinking")}
                        />
                    ) : isBusy ? (
                        <StreamingReplyBubble animated thinking text="" thinkingLabel={translate("chat.thinking")} />
                    ) : null}

                    {pendingQuestion ? (
                        <AgentQuestionCard
                            payload={pendingQuestion}
                            submitting={submittingQuestion}
                            onSubmit={(answers, skipped) => void handleSubmitQuestionAnswers(answers, skipped)}
                        />
                    ) : null}
                </div>
            </div>

            {/* 底部圆角输入卡片（与画布 AgentChatComposer 结构一致） */}
            <NanaComposerShell
                value={draft}
                disabled={isBusy}
                sending={isBusy}
                canSubmit={Boolean(draft.trim())}
                placeholder={`告诉${assistantName}如何修改镜头、重写提示词或规划本集出片…（Enter 发送）`}
                onChange={setDraft}
                onSubmit={() => void handleSend()}
                onStop={
                    projectId && sessionId
                        ? () => {
                            void cancelTurn((sid) => cancelComicDramaAgentChat(projectId, sid)).catch((error) => {
                                message.error(error instanceof Error ? error.message : "停止生成失败，请重试");
                            });
                        }
                        : undefined
                }
                topBar={
                    <>
                        <span className="inline-flex max-w-[175px] items-center gap-1 rounded-md border border-[var(--studio-line)] bg-[color-mix(in_srgb,var(--studio-ink)_6%,transparent)] px-2 py-0.5 text-[11px] text-[var(--studio-ink)]">
                            <Clapperboard className="size-3 shrink-0 opacity-70" />
                            <span className="truncate">{episodeTitle}</span>
                        </span>
                        <button
                            type="button"
                            onClick={onAttachCurrentShot}
                            disabled={!selectedShot}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-[var(--studio-line)] px-2 py-0.5 text-[11px]! text-[var(--studio-muted)]! transition-colors hover:border-[var(--studio-primary-line)] hover:text-[var(--studio-ink)]! disabled:cursor-not-allowed disabled:opacity-40"
                            title={selectedShot ? `引用当前镜头 #${selectedShot.shotNumber}` : "请先在左侧选中一个镜头"}
                        >
                            <AtSign className="size-3 shrink-0 opacity-70" />
                            <span>引用当前镜</span>
                        </button>
                        <AgentSkillChips
                            selectedSkills={selectedSkills}
                            onRemove={(id) => {
                                const next = selectedSkills.filter((item) => item.id !== id);
                                setSelectedSkills(next);
                                if (sessionId) {
                                    void updateAgentSessionSkills({ sessionId, skillIds: next.map((item) => item.id) }).catch(() => undefined);
                                }
                            }}
                        />
                        {mentionedShotIds.map((shotId) => {
                            const shot = episodeShots.find((item) => item.id === shotId);
                            if (!shot) return null;
                            return (
                                <span
                                    key={shotId}
                                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px]"
                                    style={{
                                        background: "color-mix(in srgb, #f59e0b 16%, transparent)",
                                        color: "#f59e0b",
                                    }}
                                >
                                    <span>@#{shot.shotNumber}</span>
                                    <button
                                        type="button"
                                        onClick={() => onRemoveMention(shotId)}
                                        className="cursor-pointer opacity-75 hover:opacity-100"
                                        aria-label={`移除引用镜头 #${shot.shotNumber}`}
                                    >
                                        <X className="size-3" />
                                    </button>
                                </span>
                            );
                        })}
                    </>
                }
                leftControls={
                    <div className="flex items-center gap-1">
                        <AgentSkillSelector
                            skillOptions={skillOptions}
                            selectedSkills={selectedSkills}
                            loading={skillLoading}
                            disabled={isBusy}
                            defaultImportTargetType="general"
                            onChange={(next) => {
                                setSelectedSkills(next);
                                if (sessionId) {
                                    void updateAgentSessionSkills({ sessionId, skillIds: next.map((item) => item.id) }).catch(() => undefined);
                                }
                            }}
                            onRefreshSkills={refreshSkills}
                        />
                        <Popover
                        open={quickMenuOpen}
                        onOpenChange={setQuickMenuOpen}
                        trigger="click"
                        placement="topLeft"
                        content={
                            <div className="w-72 space-y-1">
                                <div className="mb-1 text-[11px] font-semibold text-[var(--studio-muted)]">快捷指令</div>
                                {quickPrompts.map((prompt) => (
                                    <button
                                        key={prompt}
                                        type="button"
                                        onClick={() => void handleSend(prompt)}
                                        className="block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left text-xs! leading-5 text-[var(--studio-ink)]! transition-colors hover:bg-[var(--studio-surface-hover)]"
                                    >
                                        {prompt}
                                    </button>
                                ))}
                            </div>
                        }
                    >
                        <Tooltip title="快捷指令">
                            <button
                                type="button"
                                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 @[315px]:px-2 text-xs! text-[var(--studio-muted)]! opacity-85 transition hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! hover:opacity-100"
                                aria-label="快捷指令"
                            >
                                <Sparkles className="size-3.5" />
                                <span className="hidden @[315px]:inline">快捷</span>
                            </button>
                        </Tooltip>
                    </Popover>
                    </div>
                }
                contextUsage={contextUsage}
                rightControls={
                    <ModelPicker
                        config={config}
                        value={model}
                        onChange={setModel}
                        capability="text"
                        showChannel={false}
                        collapseToIconWhenNarrow
                        placeholder={translate("canvas.selectTextModel")}
                    />
                }
            />
        </div>
    );
}

/** 渲染 Nana助手对话流中的内联任务进度、缺项引导、费用确认与 AI 拆镜头参数确认卡片。 */
function AgentInlineEventCard({
    event,
    onUpdate,
}: {
    event: ComicDramaAgentEvent;
    onUpdate: (patch: Partial<ComicDramaAgentEvent>) => void;
}) {
    const config = useEffectiveConfig();
    const { message } = App.useApp();
    const recordAgentCard = useComicDramaStore((state) => state.recordAgentCard);
    const removeAgentEvent = useComicDramaStore((state) => state.removeAgentEvent);
    const [rhythm, setRhythm] = useState(event.splitDefaults?.rhythm || DEFAULT_NARRATIVE_RHYTHM);
    const [shotDuration, setShotDuration] = useState<ComicDramaShotDurationLevel>(event.splitDefaults?.shotDuration || "medium");
    const [shotCount, setShotCount] = useState<number | null>(event.splitDefaults?.shotCount ?? null);
    const [focus, setFocus] = useState(event.splitDefaults?.focus || "");
    const [splitModel, setSplitModel] = useState(event.splitDefaults?.model || config.textModel || "");
    const [composeModel, setComposeModel] = useState(event.composeDefaults?.model || config.textModel || "");
    const [composeInstruction, setComposeInstruction] = useState(event.composeDefaults?.instruction || "");
    const [composeMode, setComposeMode] = useState<"regenerate" | "refine">(event.composeDefaults?.mode || "regenerate");
    const rhythmOptions = useMemo(
        () =>
            filterNarrativeRhythmPresets(rhythm).map((item) => ({
                value: item.value,
                label: (
                    <div className="flex items-center justify-between gap-3">
                        <span>{item.value}</span>
                        <span className="truncate text-[11px] text-[var(--studio-muted)]">{item.hint}</span>
                    </div>
                ),
            })),
        [rhythm],
    );

    if (event.status === "running" || event.kind === "running") {
        return (
            <NanaThinkingRow
                active
                showBubble
                title={event.title}
                preview={event.description || "正在执行，请稍候…"}
            />
        );
    }

    if (event.kind === "composeConfig" && event.status === "pending") {
        const defaults = event.composeDefaults;
        const submitCompose = () => {
            if (!composeModel) {
                message.warning("请先选择合成提示词使用的文本模型");
                return;
            }
            const payload: ComicDramaComposePromptPayload = {
                model: composeModel,
                instruction: composeInstruction.trim(),
                mode: composeMode,
                skipUnchanged: defaults?.skipUnchanged,
            };
            void event.onConfirm?.(payload);
        };
        const quickTags = ["强化电影光影", "运镜更平滑", "突出人物微表情", "精简动作防穿帮"];
        return (
            <NanaApprovalCard
                title={event.title}
                description={event.description}
                badge="待确认"
                actions={
                    <>
                        <Button
                            size="small"
                            onClick={() => {
                                event.onCancel?.();
                                recordAgentCard({
                                    title: event.title,
                                    tag: event.tag,
                                    description: event.description,
                                    outcome: "cancelled",
                                }, { focus: false });
                                removeAgentEvent(event.id);
                            }}
                        >
                            {event.cancelLabel || "取消"}
                        </Button>
                        <Button size="small" type="primary" icon={<Sparkles className="size-3.5" />} onClick={submitCompose}>
                            {event.confirmLabel || "确认生成"}
                        </Button>
                    </>
                }
            >
                <div className="space-y-2.5 pt-1">
                    {defaults?.manualEditWarning ? (
                        <div className="rounded-md border border-[color-mix(in_srgb,var(--studio-warning)_40%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-warning)_10%,transparent)] px-2.5 py-1.5 text-[11px] text-[var(--studio-warning)]">
                            当前采用的提示词包含手动精修内容；AI 重写将生成新版本并自动采用（仍可在「放大 → 历史版本」中回退）。
                        </div>
                    ) : null}
                    {defaults && (defaults.missingAssetCount || 0) > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[color-mix(in_srgb,var(--studio-warning)_40%,var(--studio-line))] bg-[color-mix(in_srgb,var(--studio-warning)_10%,transparent)] px-2.5 py-1.5 text-[11px] text-[var(--studio-warning)]">
                            <span>有 {defaults.missingAssetCount} 个绑定资产尚未生成设定图，先补图可避免后续提示词过期重写。</span>
                            {defaults.onFixMissingAssets ? (
                                <button
                                    type="button"
                                    onClick={() => defaults.onFixMissingAssets?.()}
                                    className="cursor-pointer text-[11px]! font-medium text-[var(--studio-warning)]! underline"
                                >
                                    先补齐资产图
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                    <div>
                        <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">文本模型</label>
                        <ModelPicker config={config} capability="text" value={composeModel} onChange={setComposeModel} fullWidth />
                    </div>
                    <div>
                        <div className="mb-1 flex items-center justify-between">
                            <label className="block text-[11px] text-[var(--studio-muted)]">导演微调指令（可选）</label>
                            {defaults?.mode === "refine" || composeMode === "refine" ? (
                                <button
                                    type="button"
                                    onClick={() => setComposeMode((m) => (m === "refine" ? "regenerate" : "refine"))}
                                    className="cursor-pointer text-[10px]! text-[var(--studio-action)]! underline"
                                >
                                    {composeMode === "refine" ? "当前：定向精修" : "当前：整体重写"}
                                </button>
                            ) : null}
                        </div>
                        <div className="mb-1.5 flex flex-wrap gap-1">
                            {quickTags.map((tag) => (
                                <button
                                    key={tag}
                                    type="button"
                                    onClick={() => setComposeInstruction((cur) => cur.trim() ? `${cur.trim()}，${tag}` : tag)}
                                    className="cursor-pointer rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-2 py-0.5 text-[10px]! text-[var(--studio-text)]! hover:border-[var(--studio-action)] hover:text-[var(--studio-action)]!"
                                >
                                    + {tag}
                                </button>
                            ))}
                        </div>
                        <Input.TextArea
                            rows={2}
                            value={composeInstruction}
                            onChange={(e) => setComposeInstruction(e.target.value)}
                            placeholder="留空按当前设定生成；可补充光影、运镜、表演等要求…"
                        />
                    </div>
                </div>
            </NanaApprovalCard>
        );
    }

    if (event.kind === "splitConfig" && event.status === "pending") {
        const submitSplit = () => {
            if (!splitModel) {
                message.warning("请先选择拆镜头使用的文本模型");
                return;
            }
            const payload: ComicDramaSplitDraftPayload = {
                episodeId: event.splitDefaults?.episodeId,
                rhythm: finalizeNarrativeRhythm(rhythm),
                shotDuration,
                shotCount,
                focus,
                model: splitModel,
            };
            void event.onConfirm?.(payload);
        };

        return (
            <NanaApprovalCard
                title={event.title}
                description={event.description}
                badge="待确认"
                actions={
                    <>
                        <Button
                            size="small"
                            onClick={() => {
                                event.onCancel?.();
                                recordAgentCard({
                                    title: event.title,
                                    tag: event.tag,
                                    description: event.description,
                                    outcome: "cancelled",
                                }, { focus: false });
                                removeAgentEvent(event.id);
                            }}
                        >
                            {event.cancelLabel || "取消"}
                        </Button>
                        <Button size="small" type="primary" icon={<Sparkles className="size-3.5" />} onClick={submitSplit}>
                            {event.confirmLabel || "确认拆镜头"}
                        </Button>
                    </>
                }
            >
                <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                        <div>
                            <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">叙事节奏</label>
                            <AutoComplete
                                size="small"
                                className="w-full!"
                                value={rhythm}
                                onChange={(next) => setRhythm(normalizeNarrativeRhythmInput(next))}
                                placeholder="选择预设或自定义输入"
                                allowClear
                                suffixIcon={<ChevronDown className="size-3.5 text-[var(--studio-muted)]" />}
                                popupMatchSelectWidth={false}
                                styles={{ popup: { root: { minWidth: 240 } } }}
                                options={rhythmOptions}
                            />
                        </div>
                        <div>
                            <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">单镜时长</label>
                            <Select
                                size="small"
                                className="w-full!"
                                value={shotDuration}
                                onChange={setShotDuration}
                                options={[
                                    { value: "short", label: "简短 (~5s)" },
                                    { value: "medium", label: "中等 (5~8s)" },
                                    { value: "long", label: "较长 (10~15s)" },
                                    { value: "extraLong", label: "超长 (固定 30s)" },
                                    { value: "ultraLong", label: "超长 (固定 45s)" },
                                ]}
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div>
                            <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">预计镜头数（可选）</label>
                            <InputNumber
                                size="small"
                                min={1}
                                max={100}
                                className="w-full!"
                                placeholder="留空自动判断"
                                value={shotCount}
                                onChange={(val) => setShotCount(val)}
                            />
                        </div>
                        <div>
                            <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">拆分文本模型</label>
                            <ModelPicker config={config} capability="text" value={splitModel} onChange={setSplitModel} fullWidth />
                        </div>
                    </div>
                    <div>
                        <label className="mb-1 block text-[11px] text-[var(--studio-muted)]">拆镜重点补充（可选）</label>
                        <Input.TextArea
                            rows={2}
                            value={focus}
                            onChange={(e) => setFocus(e.target.value)}
                            placeholder="如：开场前 3 镜放大冲突特写、结尾留悬念停顿…"
                        />
                    </div>
                </div>
            </NanaApprovalCard>
        );
    }

    const isDone = event.status === "done";
    const isError = event.status === "error";

    return (
        <NanaApprovalCard
            title={event.title}
            tag={event.tag}
            description={event.description}
            variant={isDone ? "done" : "pending"}
            badge={isDone ? "已处理" : isError ? "未完成" : event.kind === "missing" ? "待补充" : "待确认"}
            actions={
                !isDone && event.confirmLabel ? (
                    <>
                        {event.cancelLabel ? (
                            <Button
                                size="small"
                                onClick={() => {
                                    event.onCancel?.();
                                    recordAgentCard({
                                        title: event.title,
                                        tag: event.tag,
                                        description: event.description,
                                        details: event.details,
                                        outcome: "cancelled",
                                        badge: event.kind === "missing" ? "已忽略" : "已取消",
                                        action: event.missingTarget ? {
                                            type: "navigateField",
                                            label: event.missingActionLabel || event.confirmLabel || "去修改",
                                            target: event.missingTarget,
                                        } : undefined,
                                    }, { focus: false });
                                    removeAgentEvent(event.id);
                                }}
                            >
                                {event.cancelLabel}
                            </Button>
                        ) : null}
                        <Button
                            size="small"
                            type="primary"
                            danger={event.danger}
                            onClick={() => {
                                if (event.kind === "missing") {
                                    recordAgentCard({
                                        title: event.title,
                                        tag: event.tag,
                                        description: event.description,
                                        details: event.details,
                                        outcome: "done",
                                        badge: "已处理",
                                        action: event.missingTarget ? {
                                            type: "navigateField",
                                            label: event.missingActionLabel || event.confirmLabel || "去修改",
                                            target: event.missingTarget,
                                        } : undefined,
                                    }, { focus: false });
                                    removeAgentEvent(event.id);
                                }
                                void event.onConfirm?.();
                            }}
                        >
                            {event.confirmLabel}
                        </Button>
                    </>
                ) : isDone && event.kind === "info" && event.confirmLabel && event.onConfirm ? (
                    <Button size="small" type="primary" onClick={() => void event.onConfirm?.()}>
                        {event.confirmLabel}
                    </Button>
                ) : undefined
            }
        >
            {event.details && event.details.length > 0 ? (
                <ul className="m-0 list-disc space-y-1 pl-4 text-xs text-[var(--studio-muted)]">
                    {event.details.map((line, index) => (
                        <li key={index}>{line}</li>
                    ))}
                </ul>
            ) : null}
        </NanaApprovalCard>
    );
}
