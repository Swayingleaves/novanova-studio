"use client";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { translateMessage as translate } from "@/features/locale/translate";
import { refreshCreditWallets } from "@/features/credits/refresh-wallets";
import { notifyInsufficientCredits, useInsufficientCreditsStore } from "@/features/credits/insufficient-credits";
import type { AgentEvent } from "@/services/api/canvas-agent";
import type { VideoCompositionTask } from "@/services/api/video-composition";

import { create } from "zustand";
import { readPromptBody } from "../lib/prompt-references";
import {
    applyComicDramaOperationEvent,
    buildComicDramaCardMessage,
    buildComicDramaTextMessage,
    buildPipelineTrackerCard,
    mergePersistedAgentMessages,
    pipelineCardRecordId,
    parseComicDramaMessageMeta,
    type ComicDramaAgentCardRecord,
    type ComicDramaFieldHighlightTarget,
    type ComicDramaMediaTracker,
} from "../lib/agent-card-history";

import {
    adoptComicDramaMedia,
    appendComicDramaAgentMessage,
    bindComicDramaCanvas,
    composeComicDramaPrompt,
    composeComicDramaPrompts,
    confirmComicDramaShotDraft,
    confirmComicDramaUpdate,
    createComicDramaBatchTask,
    createComicDramaGenerationTask,
    deleteComicDramaShot,
    deleteComicDramaAssets,
    deleteComicDramaTextTrack,
    deleteComicDramaTimelineText,
    discardComicDramaShotDraft,
    generateComicDramaShotDraft,
    getComicDramaWorkspace,
    listComicDramaMedia,
    reorderComicDramaShots,
    reorderComicDramaTimelineTexts,
    saveComicDramaAsset,
    saveComicDramaAssetVersion,
    saveComicDramaPrompt,
    saveComicDramaShot,
    saveComicDramaTimelineText,
    saveComicDramaVoiceTrack,
    syncComicDramaTimelineSubtitles,
    updateComicDramaSettings,
    updateComicDramaShotDraft,
    type ComicDramaComposePromptsResult,
} from "@/services/api/comic-drama";
import { updateScriptCover } from "@/services/api/script";
import type {
    ComicDramaActiveOperation,
    ComicDramaAgentHistoryMessage,
    ComicDramaAsset,
    ComicDramaAssetInput,
    ComicDramaAssetVersion,
    ComicDramaAssetVersionInput,
    ComicDramaBatchTask,
    ComicDramaEpisodePipeline,
    ComicDramaMediaResult,
    ComicDramaMutationResult,
    ComicDramaPromptVersion,
    ComicDramaSettings,
    ComicDramaShot,
    ComicDramaShotDraft,
    ComicDramaShotInput,
    ComicDramaTimelineText,
    ComicDramaTimelineTextInput,
    ComicDramaStage,
    ComicDramaSyncTimelineSubtitlesResult,
    ComicDramaVoiceTrack,
    ComicDramaVoiceTrackInput,
    ComicDramaWorkspace,
} from "../types";

/** 缺项提示点击「去修改」后的目标定位与字段高亮指令。 */
export type ComicDramaFieldHighlight = {
    area: "settings" | "assets" | "inspector" | "script";
    settingsTab?: "settings" | "readiness" | "sound";
    field?: string;
    shotId?: string;
    nonce: number;
};

/** 拆镜内联确认卡片的参数载荷。 */
export type ComicDramaSplitDraftPayload = {
    episodeId?: string;
    rhythm: string;
    shotDuration: "short" | "medium" | "long" | "extraLong" | "ultraLong";
    shotCount: number | null;
    focus: string;
    model: string;
};

/** 提示词合成内联确认卡片的可编辑配置载荷。 */
export type ComicDramaComposePromptPayload = {
    model: string;
    instruction: string;
    mode: "regenerate" | "refine";
    skipUnchanged?: boolean;
};

/** 漫剧 Nana助手对话流内的交互确认卡片、缺项引导与任务执行进度项。 */
export type ComicDramaAgentEvent = {
    id: string;
    kind: "approval" | "missing" | "running" | "info" | "splitConfig" | "composeConfig";
    title: string;
    tag?: string;
    description?: string;
    details?: string[];
    status: "pending" | "running" | "done" | "dismissed" | "error";
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    splitDefaults?: ComicDramaSplitDraftPayload;
    composeDefaults?: ComicDramaComposePromptPayload & {
        missingAssetCount?: number;
        manualEditWarning?: boolean;
        onFixMissingAssets?: () => void;
    };
    onConfirm?: (payload?: any) => void | Promise<void>;
    onCancel?: () => void;
    createdAt: number;
    /** 同类待确认卡片的去重标识（重复点击同一镜头重写时替换旧 pending 卡片并重新聚焦 Nana助手）。 */
    dedupeKey?: string;
    /** 该事件卡片挂载在哪条对话消息之后（null 表示插在对话顶部，undefined 表示尚未锚定）。 */
    afterMessageId?: string | null;
    /** 缺项引导卡片对应的目标跳转位置，便于持久化到历史后仍可点击跳转。 */
    missingTarget?: ComicDramaFieldHighlightTarget;
    /** 缺项引导卡片的跳转按钮文案。 */
    missingActionLabel?: string;
};

type ComicDramaState = {
    workspace: ComicDramaWorkspace | null;
    loading: boolean;
    error: string;
    refreshing: boolean;
    activeStage: ComicDramaStage;
    pendingStage: ComicDramaStage | null;
    /** 顶栏按需抽屉：资产库 / 设置(含准备度与声音) / 媒体中心 / 待更新 / 画布联动。 */
    activeDrawer: "assets" | "settings" | "media" | "updates" | "canvas" | null;
    /** 缺项报错点击「去修改」后的目标定位与高亮状态。 */
    fieldHighlight: ComicDramaFieldHighlight | null;
    /** Nana助手对话流内的待确认卡片、缺项提示与运行状态。 */
    agentEvents: ComicDramaAgentEvent[];
    /** 当前项目的 Nana助手历史消息（包含持久化卡片记录）。 */
    agentHistoryMessages: ComicDramaAgentHistoryMessage[];
    /** 尚未落库确认的本地乐观消息，用于与并发 history 拉取合并去重。 */
    inFlightAgentMessages: Array<{ projectId: string; message: ComicDramaAgentHistoryMessage }>;
    /** 当前项目正在后台执行的异步操作列表（拆镜头 / 合成提示词）。 */
    activeOperations: ComicDramaActiveOperation[];
    /** 最近已终结的异步操作标识，防止迟到的 HTTP 响应或 init 事件复活僵尸卡片。 */
    completedOperationIds: string[];
    /** 异步操作返回的会话标识（用于刚启动异步操作且尚无会话时即时绑定 SSE）。 */
    activeOperationSessionId: string;
    /** 当前项目的一键出集流水线快照字典（按 pipeline.id 索引，驱动对话卡片与顶部进度条联动）。 */
    episodePipelines: Record<string, ComicDramaEpisodePipeline>;
    /** 当前正在执行继续/停止操作的流水线 ID（顶栏与助手卡片共享，防跨区连点）。 */
    pipelineActionId: string | null;
    /** 右侧 Nana助手 ReAct 引擎正在直接执行拆镜头工具的分集 ID（用于同步左侧骨架屏）。 */
    agentSplittingEpisodeId: string | null;
    /** 每次后台拆镜头完成并产出新草稿时递增，驱动工作台自动弹出左右对比审核弹窗。 */
    latestCompletedDraftNonce: number;
    /** 每次新增 Agent 内联事件时递增，驱动工作台自动展开右侧 Nana助手。 */
    agentFocusNonce: number;
    /** 每次后端新增持久化助手卡片（如视频确认卡片）时递增，通知面板拉取最新历史。 */
    agentHistorySyncNonce: number;
    selectedShotId: string | null;
    selectedAssetId: string | null;
    /** 其他阶段请求在资产库定位的资产版本，资产库定位后清空。 */
    focusAssetVersionId: string | null;
    selectedEpisodeId: string | null;
    selectedSceneId: string | null;
    /** 待生成信号：其他阶段点「生成」时写入，媒体生成中心消费后清空。 */
    pendingGeneration: { shotId: string; mediaType: "image" | "video" } | null;
    pendingTimelineTexts: Record<string, ComicDramaTimelineTextInput>;
    pendingTimelineTextReorderIds: string[];
    pendingTimelineVoices: Record<string, ComicDramaVoiceTrackInput>;
    timelineSaving: boolean;
    timelineSaveError: string;
    /** 按分集缓存服务端已保存的最新成片记录（键为 episodeId 或 "all"）。 */
    episodeExports: Record<string, VideoCompositionTask | null>;
    /** 跨组件唤起「成片预览 → 本集成片」的请求信号。 */
    episodeExportRequest: { episodeId: string; autoStart: boolean; nonce: number } | null;

    loadWorkspace: (projectId: string) => Promise<void>;
    reloadWorkspace: () => Promise<void>;
    setActiveStage: (stage: ComicDramaStage) => void;
    clearPendingStage: () => void;
    setActiveDrawer: (drawer: "assets" | "settings" | "media" | "updates" | "canvas" | null) => void;
    /** 打开目标面板并高亮需要补充填写的字段。 */
    navigateToFieldHighlight: (target: Omit<ComicDramaFieldHighlight, "nonce">) => void;
    /** 清除当前字段高亮状态。 */
    clearFieldHighlight: () => void;
    /** 向 Nana助手对话流追加一条交互卡片或进度状态，并自动唤起右侧面板。 */
    pushAgentEvent: (event: Omit<ComicDramaAgentEvent, "id" | "createdAt">) => string;
    /** 更新指定 Agent 对话流卡片状态。 */
    updateAgentEvent: (id: string, patch: Partial<ComicDramaAgentEvent>) => void;
    /** 移除指定 Agent 对话流卡片。 */
    removeAgentEvent: (id: string) => void;
    /** 清空 Agent 对话流内的临时交互卡片。 */
    clearAgentEvents: () => void;
    /** 用服务端历史消息更新当前项目会话，并与在途本地消息合并去重。 */
    setAgentHistoryMessages: (projectId: string, serverMessages: ComicDramaAgentHistoryMessage[]) => void;
    /** 向当前对话流追加一条本地消息（如流式发送与回复完成后立即回显）。 */
    appendLocalAgentMessage: (message: ComicDramaAgentHistoryMessage) => void;
    /** 清空当前项目的会话历史与临时卡片（重置会话时调用）。 */
    clearAgentHistory: () => void;
    /** 追加并持久化一条交互卡片到当前项目 Nana助手对话历史。 */
    recordAgentCard: (card: ComicDramaAgentCardRecord, options?: { focus?: boolean; text?: string }) => void;
    /** 追加并持久化一条文本/时间线记录到当前项目 Nana助手对话历史。 */
    recordAgentTextMessage: (role: "user" | "assistant", text: string, metaObject?: Record<string, unknown>) => void;
    /** 用服务端 getHistory 返回的活跃操作列表同步当前项目状态（保留请求发出后才启动的新操作）。 */
    setActiveOperations: (projectId: string, operations: ComicDramaActiveOperation[], requestStartedAt?: number) => void;
    /** 启动异步操作后立即插入/更新活跃操作并聚焦右侧 Nana助手。 */
    upsertActiveOperation: (operation: ComicDramaActiveOperation, sessionId?: string) => void;
    /** 应用 SSE 推送的漫剧异步操作实时事件，并在终结时同步历史卡片与工作区。 */
    applyOperationEvent: (event: AgentEvent) => void;
    /** 写入一条可持续追踪子任务渲染进度的资产图或镜头视频卡片。 */
    recordMediaTrackerCard: (
        tracker: ComicDramaMediaTracker,
        options?: { title?: string; suggestionKey?: string; focus?: boolean },
    ) => void;
    /** 批量合入服务端历史查询返回的一键出集流水线列表。 */
    setEpisodePipelines: (projectId: string, pipelines: ComicDramaEpisodePipeline[]) => void;
    /** 写入或更新单条一键出集流水线快照。 */
    upsertEpisodePipeline: (pipeline: ComicDramaEpisodePipeline) => void;
    /** 启动一键出集后更新实时字典、按 recordId 去重追加历史追踪卡片并聚焦右侧 Nana助手。 */
    registerStartedPipeline: (
        pipeline: ComicDramaEpisodePipeline,
        options?: { suggestionKey?: string; title?: string; focus?: boolean },
    ) => void;
    /** 设置当前正在操作中的流水线 ID（传 null 释放锁）。 */
    setPipelineActionId: (pipelineId: string | null) => void;
    /** 同步右侧 Nana助手正在直接调用拆镜头工具的分集标识。 */
    setAgentSplittingEpisodeId: (episodeId: string | null) => void;
    /** 触发右侧 Nana助手拉取最新会话历史（可选同步聚焦展开）。 */
    triggerAgentHistorySync: (focus?: boolean) => void;
    setSelectedShotId: (id: string | null) => void;
    setSelectedAssetId: (id: string | null) => void;
    /** 跳转到资产库并定位到指定资产版本所属的资产卡片。 */
    focusAssetVersion: (versionId: string | null) => void;
    setSelectedEpisodeId: (id: string | null) => void;
    setSelectedSceneId: (id: string | null) => void;
    /** 切到媒体生成中心并对指定镜头发起生成。 */
    requestShotGeneration: (shotId: string, mediaType: "image" | "video") => void;
    /** 清空待生成镜头信号。 */
    clearPendingGeneration: () => void;
    /** 更新指定分集已保存的服务端成片记录。 */
    setEpisodeExport: (episodeId: string | null | undefined, task: VideoCompositionTask | null) => void;
    /** 请求跳转到「成片预览 → 本集成片」，可选自动开始本地合成。 */
    requestEpisodeExportView: (episodeId: string, autoStart?: boolean) => void;
    /** 清空跳转成片预览请求信号。 */
    clearEpisodeExportRequest: () => void;

    updateSettings: (settings: ComicDramaSettings) => Promise<ComicDramaMutationResult>;
    updateCover: (coverUrl: string) => Promise<void>;
    saveAsset: (asset: ComicDramaAssetInput) => Promise<ComicDramaAsset>;
    saveAssetVersion: (version: ComicDramaAssetVersionInput) => Promise<ComicDramaAssetVersion>;
    generateShotDraft: (input: {
        episodeId?: string;
        sceneId?: string;
        /** 预计镜头数量；不填时由模型按剧本内容自行判断。 */
        shotCount?: number;
        rhythm: string;
        focus: string;
        /** 单镜头时长档位：short 约 5 秒，medium 为 5 到 8 秒，long 为 10 到 15 秒，extraLong 固定 30 秒，ultraLong 固定 45 秒。 */
        shotDuration: "short" | "medium" | "long" | "extraLong" | "ultraLong";
        model: string;
    }) => Promise<ComicDramaShotDraft>;
    confirmShotDraft: (draftId: string) => Promise<ComicDramaMutationResult>;
    updateShotDraft: (draftId: string, draftData: Record<string, unknown>) => Promise<ComicDramaShotDraft>;
    discardShotDraft: (draftId: string) => Promise<ComicDramaMutationResult>;
    saveShot: (shot: ComicDramaShotInput) => Promise<ComicDramaShot>;
    reorderShots: (shotIds: string[]) => Promise<void>;
    deleteShot: (shotId: string, confirm: boolean) => Promise<ComicDramaMutationResult>;
    deleteAssets: (assetIds: string[], confirm: boolean) => Promise<ComicDramaMutationResult>;
    composePrompt: (projectId: string, shotId: string, model: string) => Promise<ComicDramaPromptVersion>;
    savePrompt: (shotId: string, prompt: string, expectedPromptVersion?: number, sourcePromptVersionId?: string, syncReferences?: boolean) => Promise<ComicDramaPromptVersion>;
    /** AI 合成并立即采用为后续视频生成所使用的最终提示词。 */
    generateFinalVideoPrompt: (projectId: string, shotId: string, model: string) => Promise<ComicDramaPromptVersion>;
    /** 一次提交多个镜头，由服务端并发合成并统一采用，完成后只刷新一次工作区。 */
    composePromptsBatch: (projectId: string, shotIds: string[], model: string) => Promise<ComicDramaComposePromptsResult>;
    createGenerationTask: (input: {
        targetType: string;
        targetIds: string[];
        model: string;
        settings: Record<string, unknown>;
    }) => Promise<{ mediaResults: ComicDramaMediaResult[]; taskCount: number; chargedCredits: CreditAmount }>;
    adoptMedia: (mediaId: string) => Promise<ComicDramaMutationResult>;
    confirmUpdate: (scope: string, targetId: string | null, resolution: "keepOld" | "update", source?: { sourceType: string; sourceId: string }) => Promise<ComicDramaMutationResult>;
    saveVoiceTrack: (voiceTrack: ComicDramaVoiceTrackInput) => Promise<ComicDramaVoiceTrack>;
    saveTimelineText: (timelineText: ComicDramaTimelineTextInput) => Promise<ComicDramaTimelineText>;
    deleteTimelineText: (timelineTextId: string) => Promise<void>;
    deleteTextTrack: (trackNumber: number) => Promise<void>;
    syncTimelineSubtitles: (options?: {
        episodeId?: string | null;
        overwriteAuto?: boolean;
        shotDurationMsMap?: Record<string, number>;
    }) => Promise<ComicDramaSyncTimelineSubtitlesResult>;
    queueTimelineText: (timelineText: ComicDramaTimelineTextInput) => void;
    queueTimelineTextReorder: (timelineTexts: ComicDramaTimelineTextInput[]) => void;
    queueTimelineVoice: (voiceTrack: ComicDramaVoiceTrackInput) => void;
    clearPendingTimelineText: (timelineTextId: string) => void;
    clearPendingTimelineVoice: (voiceTrackId: string) => void;
    discardPendingTimelineChanges: () => void;
    savePendingTimelineChanges: () => Promise<boolean>;
    createBatchTask: (input: {
        scope: string;
        targetIds: string[];
        taskType: string;
        model: string;
        settings: Record<string, unknown>;
    }) => Promise<ComicDramaBatchTask>;
    bindCanvas: (input: {
        canvasProjectId: string;
        entityType: string;
        entityId: string;
        nodeId: string;
    }) => Promise<void>;
    syncMedia: () => Promise<void>;
    reset: () => void;
};

/**
 * 用最新媒体记录重算依赖媒体的产出统计。
 * 口径与后端 ComicDramaService.getWorkspace 保持一致，后端改动时这里需同步。
 *
 * @param workspace 当前工作区
 * @param media 最新媒体记录
 * @returns 已刷新媒体与统计的工作区
 */
function withRefreshedMediaProgress(workspace: ComicDramaWorkspace, media: ComicDramaMediaResult[]): ComicDramaWorkspace {
    const progress = workspace.productionProgress;
    const completedShotCount = workspace.shots.filter((shot) =>
        media.some((item) => item.targetType === "shot" && item.targetId === shot.id && item.adopted && item.status === "completed")
    ).length;
    const runningTaskCount = media.filter((item) => item.status === "queued" || item.status === "processing").length;
    const productionUnits = progress.assetCount + progress.shotCount;
    return {
        ...workspace,
        media,
        // 与后端一样取整除，避免轮询后百分比出现小数抖动
        completionRate: productionUnits === 0 ? 0 : Math.floor((progress.readyAssetCount + completedShotCount) * 100 / productionUnits),
        productionProgress: { ...progress, completedShotCount, runningTaskCount },
    };
}

let timelineSavePromise: Promise<boolean> | null = null;
let latestLoadProjectId: string | null = null;

export const useComicDramaStore = create<ComicDramaState>((set, get) => ({
    workspace: null,
    loading: false,
    error: "",
    refreshing: false,
    activeStage: "readiness",
    pendingStage: null,
    activeDrawer: null,
    fieldHighlight: null,
    agentEvents: [],
    agentHistoryMessages: [],
    inFlightAgentMessages: [],
    activeOperations: [],
    completedOperationIds: [],
    activeOperationSessionId: "",
    episodePipelines: {},
    pipelineActionId: null,
    agentSplittingEpisodeId: null,
    latestCompletedDraftNonce: 0,
    agentFocusNonce: 0,
    agentHistorySyncNonce: 0,
    selectedShotId: null,
    selectedAssetId: null,
    focusAssetVersionId: null,
    selectedEpisodeId: null,
    selectedSceneId: null,
    pendingGeneration: null,
    pendingTimelineTexts: {},
    pendingTimelineTextReorderIds: [],
    pendingTimelineVoices: {},
    timelineSaving: false,
    timelineSaveError: "",
    episodeExports: {},
    episodeExportRequest: null,

    loadWorkspace: async (projectId: string) => {
        const switchingProject = get().workspace?.projectId !== projectId;
        latestLoadProjectId = projectId;
        set({
            ...(switchingProject ? {
                workspace: null,
                pendingTimelineTexts: {},
                pendingTimelineTextReorderIds: [],
                pendingTimelineVoices: {},
                timelineSaveError: "",
                pendingStage: null,
                selectedEpisodeId: null,
                selectedSceneId: null,
                selectedShotId: null,
                selectedAssetId: null,
                focusAssetVersionId: null,
                pendingGeneration: null,
                agentEvents: [],
                agentHistoryMessages: [],
                inFlightAgentMessages: [],
                activeOperations: [],
                completedOperationIds: [],
                activeOperationSessionId: "",
                episodePipelines: {},
                pipelineActionId: null,
                agentSplittingEpisodeId: null,
                episodeExports: {},
                episodeExportRequest: null,
            } : {}),
            loading: true,
            refreshing: false,
            error: "",
        });
        try {
            const workspace = await getComicDramaWorkspace(projectId);
            if (latestLoadProjectId !== projectId) return;
            set({
                workspace,
                loading: false,
                // 只有切换项目（含首次加载）才重新决定默认阶段。同一项目重复加载时无条件重置，
                // 会把用户在加载期间选好的阶段顶掉 —— 表现为刚点开「待更新项」过一会儿又跳回镜头清单。
                ...(switchingProject ? {
                    activeStage: workspace.shots.length > 0 ? "shots" : workspace.readiness.ready ? "settings" : "readiness",
                    selectedEpisodeId: workspace.scriptProject.episodes[0]?.id || null,
                } : {}),
            });
        } catch (requestError) {
            if (latestLoadProjectId !== projectId) return;
            set({
                loading: false,
                error: requestError instanceof Error ? requestError.message : translate("comicDrama.couldNotLoadTheComicDramaWorkspace"),
            });
        }
    },

    reloadWorkspace: async () => {
        const current = get().workspace;
        if (!current) return;
        set({ refreshing: true });
        try {
            const workspace = await getComicDramaWorkspace(current.projectId);
            if (get().workspace?.projectId === current.projectId) set({ workspace, refreshing: false });
        } catch (requestError) {
            if (get().workspace?.projectId !== current.projectId) return;
            set({
                refreshing: false,
                error: requestError instanceof Error ? requestError.message : translate("comicDrama.couldNotRefreshTheWorkspace"),
            });
        }
    },

    setActiveStage: (activeStage) => set((state) => state.activeStage === "storyboard" && activeStage !== "storyboard"
        && (Object.keys(state.pendingTimelineTexts).length > 0 || Object.keys(state.pendingTimelineVoices).length > 0)
        ? { pendingStage: activeStage }
        : { activeStage, pendingStage: null }),
    clearPendingStage: () => set({ pendingStage: null }),
    setActiveDrawer: (activeDrawer) => set({ activeDrawer }),
    navigateToFieldHighlight: (target) => set(() => ({
        fieldHighlight: { ...target, nonce: Date.now() + Math.random() },
        ...(target.area === "settings" ? { activeDrawer: "settings" as const } : {}),
        ...(target.area === "assets" ? { activeDrawer: "assets" as const } : {}),
        ...(target.area === "inspector" ? { activeDrawer: null, ...(target.shotId ? { selectedShotId: target.shotId } : {}) } : {}),
    })),
    clearFieldHighlight: () => set({ fieldHighlight: null }),
    pushAgentEvent: (event) => {
        const id = `agent_evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        set((state) => {
            const baseEvents = event.dedupeKey
                ? state.agentEvents.filter((item) => !(item.status === "pending" && item.dedupeKey === event.dedupeKey))
                : state.agentEvents;
            return {
                agentEvents: [...baseEvents.slice(-19), { ...event, id, createdAt: Date.now() }],
                agentFocusNonce: state.agentFocusNonce + 1,
            };
        });
        return id;
    },
    updateAgentEvent: (id, patch) => set((state) => ({
        agentEvents: state.agentEvents.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    })),
    removeAgentEvent: (id) => set((state) => ({
        agentEvents: state.agentEvents.filter((item) => item.id !== id),
    })),
    clearAgentEvents: () => set({ agentEvents: [] }),
    setAgentHistoryMessages: (projectId, serverMessages) => set((state) => {
        if (state.workspace?.projectId !== projectId) return state;
        const confirmedIds = new Set<string>();
        const confirmedRecordIds = new Set<string>();
        for (const msg of serverMessages) {
            if (msg.id) confirmedIds.add(msg.id);
            const recordId = parseComicDramaMessageMeta(msg.meta).recordId;
            if (recordId) confirmedRecordIds.add(recordId);
        }
        const remainingInFlight = state.inFlightAgentMessages.filter((entry) => {
            if (entry.projectId !== projectId) return true;
            if (entry.message.id && confirmedIds.has(entry.message.id)) return false;
            const recordId = parseComicDramaMessageMeta(entry.message.meta).recordId;
            if (recordId && confirmedRecordIds.has(recordId)) return false;
            return true;
        });
        const pendingForProject = remainingInFlight
            .filter((entry) => entry.projectId === projectId)
            .map((entry) => entry.message);
        return {
            inFlightAgentMessages: remainingInFlight,
            agentHistoryMessages: mergePersistedAgentMessages(serverMessages, pendingForProject),
        };
    }),
    appendLocalAgentMessage: (message) => set((state) => ({
        agentHistoryMessages: [...state.agentHistoryMessages, message],
    })),
    clearAgentHistory: () => set({
        agentEvents: [],
        agentHistoryMessages: [],
        inFlightAgentMessages: [],
    }),
    recordAgentCard: (card, options) => {
        const projectId = get().workspace?.projectId;
        if (!projectId) return;
        const { message } = buildComicDramaCardMessage(card, { text: options?.text });
        set((state) => ({
            agentHistoryMessages: [...state.agentHistoryMessages, message],
            inFlightAgentMessages: [...state.inFlightAgentMessages, { projectId, message }],
            ...(options?.focus === false ? {} : { agentFocusNonce: state.agentFocusNonce + 1 }),
        }));
        void appendComicDramaAgentMessage({
            projectId,
            role: "assistant",
            text: message.text,
            meta: message.meta ?? undefined,
        })
            .catch(() => undefined)
            .finally(() => {
                set((state) => ({
                    inFlightAgentMessages: state.inFlightAgentMessages.filter((entry) => entry.message.id !== message.id),
                }));
            });
    },
    recordAgentTextMessage: (role, text, metaObject) => {
        const projectId = get().workspace?.projectId;
        if (!projectId) return;
        const { message } = buildComicDramaTextMessage(role, text, metaObject);
        set((state) => ({
            agentHistoryMessages: [...state.agentHistoryMessages, message],
            inFlightAgentMessages: [...state.inFlightAgentMessages, { projectId, message }],
        }));
        void appendComicDramaAgentMessage({
            projectId,
            role,
            text: message.text,
            meta: message.meta ?? undefined,
        })
            .catch(() => undefined)
            .finally(() => {
                set((state) => ({
                    inFlightAgentMessages: state.inFlightAgentMessages.filter((entry) => entry.message.id !== message.id),
                }));
            });
    },
    setActiveOperations: (projectId, operations, requestStartedAt) => set((state) => {
        if (state.workspace?.projectId !== projectId) return state;
        const completedSet = new Set(state.completedOperationIds);
        const filteredServer = operations.filter((op) => !completedSet.has(op.operationId));
        const serverIds = new Set(filteredServer.map((op) => op.operationId));
        const newerLocal = requestStartedAt
            ? state.activeOperations.filter(
                  (op) => op.projectId === projectId
                      && !completedSet.has(op.operationId)
                      && !serverIds.has(op.operationId)
                      && op.startedAt >= requestStartedAt,
              )
            : [];
        return { activeOperations: [...filteredServer, ...newerLocal] };
    }),
    upsertActiveOperation: (operation, sessionId) => set((state) => {
        if (state.workspace?.projectId && operation.projectId && operation.projectId !== state.workspace.projectId) {
            return state;
        }
        if (state.completedOperationIds.includes(operation.operationId)) {
            return {
                ...(sessionId ? { activeOperationSessionId: sessionId } : {}),
            };
        }
        const exists = state.activeOperations.some((item) => item.operationId === operation.operationId);
        // 若 SSE init/item 已先于 HTTP 响应到达，不拿初始全 pending 快照回退覆盖已推进进度。
        return {
            ...(exists ? {} : { activeOperations: [...state.activeOperations, operation] }),
            ...(sessionId ? { activeOperationSessionId: sessionId } : {}),
            agentFocusNonce: state.agentFocusNonce + 1,
        };
    }),
    applyOperationEvent: (event) => {
        const eventData = (event.resultData || {}) as Record<string, unknown>;
        const eventProjectId = typeof eventData.projectId === "string"
            ? eventData.projectId
            : (eventData.operation as ComicDramaActiveOperation | undefined)?.projectId;
        const currentProjectId = get().workspace?.projectId;
        if (eventProjectId && currentProjectId && eventProjectId !== currentProjectId) {
            return;
        }
        const currentOps = get().activeOperations;
        const completedSet = new Set(get().completedOperationIds);
        const { operations, completed } = applyComicDramaOperationEvent(currentOps, event, completedSet);
        const appendedHistoryMsg = completed?.historyMessage;
        set((state) => {
            let nextMessages = state.agentHistoryMessages;
            let nextInFlight = state.inFlightAgentMessages;
            if (appendedHistoryMsg && currentProjectId) {
                nextMessages = mergePersistedAgentMessages(state.agentHistoryMessages, [appendedHistoryMsg]);
                nextInFlight = [...state.inFlightAgentMessages, { projectId: currentProjectId, message: appendedHistoryMsg }];
            }
            const nextCompletedIds = completed
                ? [...state.completedOperationIds.filter((id) => id !== completed.operationId), completed.operationId].slice(-50)
                : state.completedOperationIds;
            return {
                activeOperations: operations,
                completedOperationIds: nextCompletedIds,
                agentHistoryMessages: nextMessages,
                inFlightAgentMessages: nextInFlight,
                ...(completed?.kind === "splitShots" && completed.status === "done" && completed.draftId
                    ? { latestCompletedDraftNonce: state.latestCompletedDraftNonce + 1 }
                    : {}),
            };
        });
        if (completed) {
            if (appendedHistoryMsg) {
                setTimeout(() => {
                    set((state) => ({
                        inFlightAgentMessages: state.inFlightAgentMessages.filter(
                            (entry) => entry.message.id !== appendedHistoryMsg.id,
                        ),
                    }));
                }, 5000);
            }
            if (completed.insufficientCredits) {
                notifyInsufficientCredits(
                    completed.systemMessageKey,
                    completed.errorMessage || "可用积分不足",
                    `op:${completed.operationId}`,
                    useInsufficientCreditsStore.getState().scope,
                );
            }
            if (completed.workspaceChanged) {
                void get().reloadWorkspace();
            }
            if (completed.status === "canceled" || (completed.chargedCredits !== undefined && Number(completed.chargedCredits) > 0)) {
                void refreshCreditWallets().catch(() => undefined);
            }
        }
    },
    setEpisodePipelines: (projectId, pipelines) => set((state) => {
        if (state.workspace?.projectId !== projectId) return state;
        let changed = false;
        const next: Record<string, ComicDramaEpisodePipeline> = { ...state.episodePipelines };
        for (const item of pipelines) {
            if (!item?.id) continue;
            const existing = next[item.id];
            if (existing) {
                const existingTs = Date.parse(existing.updatedAt || existing.createdAt || "") || 0;
                const incomingTs = Date.parse(item.updatedAt || item.createdAt || "") || 0;
                if (incomingTs < existingTs) continue;
            }
            next[item.id] = item;
            changed = true;
        }
        return changed ? { episodePipelines: next } : state;
    }),
    upsertEpisodePipeline: (pipeline) => set((state) => {
        if (!pipeline?.id) return state;
        if (!state.workspace?.projectId || (pipeline.projectId && pipeline.projectId !== state.workspace.projectId)) {
            return state;
        }
        const existing = state.episodePipelines[pipeline.id];
        if (existing) {
            const existingTs = Date.parse(existing.updatedAt || existing.createdAt || "") || 0;
            const incomingTs = Date.parse(pipeline.updatedAt || pipeline.createdAt || "") || 0;
            if (incomingTs < existingTs) {
                return state;
            }
        }
        return {
            episodePipelines: {
                ...state.episodePipelines,
                [pipeline.id]: pipeline,
            },
        };
    }),
    registerStartedPipeline: (pipeline, options) => set((state) => {
        if (!pipeline?.id) return state;
        const currentProjectId = state.workspace?.projectId;
        if (!currentProjectId || (pipeline.projectId && pipeline.projectId !== currentProjectId)) {
            return state;
        }
        const recordId = pipelineCardRecordId(pipeline.id);
        const alreadyExists = state.agentHistoryMessages.some(
            (msg) => parseComicDramaMessageMeta(msg.meta).recordId === recordId,
        );
        const cardMessage = alreadyExists
            ? null
            : buildComicDramaCardMessage(
                  buildPipelineTrackerCard(pipeline, {
                      suggestionKey: options?.suggestionKey,
                      title: options?.title,
                  }),
                  { recordId, text: options?.title || "一键出集流水线" },
              ).message;
        return {
            episodePipelines: {
                ...state.episodePipelines,
                [pipeline.id]: pipeline,
            },
            ...(cardMessage
                ? {
                      agentHistoryMessages: [...state.agentHistoryMessages, cardMessage],
                      inFlightAgentMessages: [
                          ...state.inFlightAgentMessages,
                          { projectId: currentProjectId, message: cardMessage },
                      ],
                  }
                : {}),
            ...(options?.focus === false ? {} : { agentFocusNonce: state.agentFocusNonce + 1 }),
        };
    }),
    setPipelineActionId: (pipelineActionId) => set({ pipelineActionId }),
    setAgentSplittingEpisodeId: (agentSplittingEpisodeId) => set((state) =>
        state.agentSplittingEpisodeId === agentSplittingEpisodeId ? state : { agentSplittingEpisodeId }),
    triggerAgentHistorySync: (focus = false) => set((state) => ({
        agentHistorySyncNonce: state.agentHistorySyncNonce + 1,
        ...(focus ? { agentFocusNonce: state.agentFocusNonce + 1 } : {}),
    })),
    recordMediaTrackerCard: (tracker, options) => {
        if (tracker.items.length === 0) return;
        const label = tracker.mediaType === "video" ? "镜头视频生成任务" : "资产图生成任务";
        const unit = tracker.mediaType === "video" ? "镜" : "项";
        const title = options?.title || `${label}（${tracker.items.length} ${unit}）`;
        const description = tracker.chargedCredits
            ? `模型：${tracker.modelLabel}，已预扣 ${tracker.chargedCredits} 积分并进入后台队列（失败自动退还）。`
            : `模型：${tracker.modelLabel}，已进入后台生成队列（失败自动退还）。`;
        get().recordAgentCard(
            {
                title,
                tag: tracker.chargedCredits ? `预扣 ${tracker.chargedCredits} 积分` : "免费",
                description,
                outcome: "done",
                badge: "后台追踪",
                suggestionKey: options?.suggestionKey,
                mediaTracker: tracker,
            },
            { focus: options?.focus },
        );
    },
    setSelectedShotId: (selectedShotId) => set({ selectedShotId }),
    setSelectedAssetId: (selectedAssetId) => set({ selectedAssetId }),
    focusAssetVersion: (focusAssetVersionId) => set({ focusAssetVersionId, ...(focusAssetVersionId ? { activeDrawer: "assets" } : {}) }),
    setSelectedEpisodeId: (selectedEpisodeId) => set({ selectedEpisodeId }),
    setSelectedSceneId: (selectedSceneId) => set({ selectedSceneId }),

    requestShotGeneration: (shotId, mediaType) => set({
        selectedShotId: shotId,
        pendingGeneration: { shotId, mediaType },
        activeDrawer: "media",
    }),

    clearPendingGeneration: () => set({ pendingGeneration: null }),

    setEpisodeExport: (episodeId, task) => set((state) => ({
        episodeExports: { ...state.episodeExports, [episodeId || "all"]: task },
    })),

    requestEpisodeExportView: (episodeId, autoStart = false) => set((state) => ({
        ...(episodeId && episodeId !== state.selectedEpisodeId ? { selectedEpisodeId: episodeId } : {}),
        episodeExportRequest: { episodeId: episodeId || "all", autoStart, nonce: Date.now() + Math.random() },
    })),

    clearEpisodeExportRequest: () => set({ episodeExportRequest: null }),

    updateCover: async (coverUrl) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await updateScriptCover(workspace.scriptProjectId, coverUrl);
        set((state) => {
            if (!state.workspace || state.workspace.scriptProjectId !== workspace.scriptProjectId) return {};
            return { workspace: { ...state.workspace, scriptProject: { ...state.workspace.scriptProject, coverUrl: saved.coverUrl } } };
        });
    },

    updateSettings: async (settings) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await updateComicDramaSettings(workspace.projectId, workspace.revision, settings);
        await get().reloadWorkspace();
        return result;
    },

    saveAsset: async (asset) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await saveComicDramaAsset(workspace.projectId, workspace.revision, asset);
        await get().reloadWorkspace();
        return saved;
    },

    saveAssetVersion: async (version) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await saveComicDramaAssetVersion(workspace.projectId, workspace.revision, version);
        await get().reloadWorkspace();
        return saved;
    },

    generateShotDraft: async (input) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const draft = await generateComicDramaShotDraft({
            projectId: workspace.projectId,
            ...input,
            confirmed: true,
        });
        await get().reloadWorkspace();
        void refreshCreditWallets().catch(() => undefined);
        return draft;
    },

    confirmShotDraft: async (draftId) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await confirmComicDramaShotDraft(workspace.projectId, workspace.revision, draftId);
        await get().reloadWorkspace();
        return result;
    },

    updateShotDraft: async (draftId, draftData) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const updated = await updateComicDramaShotDraft(workspace.projectId, workspace.revision, draftId, draftData);
        await get().reloadWorkspace();
        return updated;
    },

    discardShotDraft: async (draftId) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await discardComicDramaShotDraft(workspace.projectId, workspace.revision, draftId);
        await get().reloadWorkspace();
        return result;
    },

    saveShot: async (shot) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await saveComicDramaShot(workspace.projectId, workspace.revision, shot);
        await get().reloadWorkspace();
        return saved;
    },

    reorderShots: async (shotIds) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        await reorderComicDramaShots(workspace.projectId, workspace.revision, shotIds);
        await get().reloadWorkspace();
    },

    deleteShot: async (shotId, confirm) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await deleteComicDramaShot(workspace.projectId, workspace.revision, shotId, confirm);
        await get().reloadWorkspace();
        return result;
    },
    deleteAssets: async (assetIds, confirm) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await deleteComicDramaAssets(workspace.projectId, workspace.revision, assetIds, confirm);
        await get().reloadWorkspace();
        return result;
    },

    composePrompt: async (projectId, shotId, model) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        if (workspace.projectId !== projectId) throw new Error(translate("comicDrama.finalPromptProjectChanged"));
        const prompt = await composeComicDramaPrompt(projectId, shotId, model, undefined, true);
        if (get().workspace?.projectId === projectId) await get().reloadWorkspace();
        void refreshCreditWallets().catch(() => undefined);
        return prompt;
    },

    savePrompt: async (shotId, prompt, expectedPromptVersion, sourcePromptVersionId, syncReferences) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await saveComicDramaPrompt(workspace.projectId, workspace.revision, shotId, prompt, expectedPromptVersion, sourcePromptVersionId, syncReferences);
        await get().reloadWorkspace();
        return saved;
    },

    // AI 合成结果先保留原始版本，再采用同一文本，确保视频生成读取到的就是界面展示的最终提示词。
    generateFinalVideoPrompt: async (projectId, shotId, model) => {
        const composed = await get().composePrompt(projectId, shotId, model);
        // 生成期间允许切换项目，但采用操作始终绑定用户确认的原项目。
        const workspace = await getComicDramaWorkspace(projectId);
        const saved = await saveComicDramaPrompt(projectId, workspace.revision, shotId, readPromptBody(composed), composed.versionNumber, composed.id);
        if (get().workspace?.projectId === projectId) await get().reloadWorkspace();
        return saved;
    },

    // 批量合成由服务端并发处理，前端只发一次请求，完成后统一刷新一次工作区。
    composePromptsBatch: async (projectId, shotIds, model) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        if (workspace.projectId !== projectId) throw new Error(translate("comicDrama.finalPromptProjectChanged"));
        const result = await composeComicDramaPrompts({
            projectId,
            expectedRevision: workspace.revision,
            shotIds,
            model,
            confirmed: true,
        });
        if (get().workspace?.projectId === projectId) await get().reloadWorkspace();
        void refreshCreditWallets().catch(() => undefined);
        return result;
    },

    createGenerationTask: async (input) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await createComicDramaGenerationTask({
            projectId: workspace.projectId,
            expectedRevision: workspace.revision,
            ...input,
            confirmed: true,
        });
        await get().reloadWorkspace();
        void refreshCreditWallets().catch(() => undefined);
        return result;
    },

    adoptMedia: async (mediaId) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await adoptComicDramaMedia(workspace.projectId, workspace.revision, mediaId);
        await get().reloadWorkspace();
        return result;
    },

    confirmUpdate: async (scope, targetId, resolution, source) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await confirmComicDramaUpdate(workspace.projectId, workspace.revision, scope, targetId, resolution, true, source);
        await get().reloadWorkspace();
        return result;
    },

    saveVoiceTrack: async (voiceTrack) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await saveComicDramaVoiceTrack(workspace.projectId, workspace.revision, voiceTrack);
        await get().reloadWorkspace();
        return saved;
    },

    saveTimelineText: async (timelineText) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const saved = await saveComicDramaTimelineText(workspace.projectId, workspace.revision, timelineText);
        await get().reloadWorkspace();
        return saved;
    },

    deleteTimelineText: async (timelineTextId) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        await deleteComicDramaTimelineText(workspace.projectId, workspace.revision, timelineTextId);
        await get().reloadWorkspace();
    },

    deleteTextTrack: async (trackNumber) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        await deleteComicDramaTextTrack(workspace.projectId, workspace.revision, trackNumber);
        await get().reloadWorkspace();
    },

    syncTimelineSubtitles: async (options = {}) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const normalizedEpisodeId = options.episodeId && options.episodeId !== "all" ? options.episodeId : null;
        const result = await syncComicDramaTimelineSubtitles({
            projectId: workspace.projectId,
            episodeId: normalizedEpisodeId,
            overwriteAuto: options.overwriteAuto,
            shotDurationMsMap: options.shotDurationMsMap,
        });
        const nextIds = new Set(result.timelineTexts.map((item) => item.id));
        set((state) => {
            if (!state.workspace || state.workspace.projectId !== workspace.projectId) return state;
            // 清理被服务端同步覆盖或删除的本地未保存字幕草稿（仅清理仍存在冲突 ID 或自动生成项）
            const pendingTimelineTexts: Record<string, ComicDramaTimelineTextInput> = {};
            const removedPendingIds = new Set<string>();
            for (const [id, draft] of Object.entries(state.pendingTimelineTexts)) {
                if (draft.autoGenerated || nextIds.has(id)) {
                    removedPendingIds.add(id);
                    continue;
                }
                pendingTimelineTexts[id] = draft;
            }
            return {
                workspace: {
                    ...state.workspace,
                    timelineTexts: result.timelineTexts,
                    textTrackCount: result.textTrackCount,
                    revision: result.revision,
                },
                pendingTimelineTexts,
                pendingTimelineTextReorderIds: state.pendingTimelineTextReorderIds.filter((id) => !removedPendingIds.has(id)),
                timelineSaveError: "",
            };
        });
        return result;
    },

    queueTimelineText: (timelineText) => set((state) => ({
        pendingTimelineTexts: { ...state.pendingTimelineTexts, [timelineText.id]: timelineText },
        timelineSaveError: "",
    })),

    queueTimelineTextReorder: (timelineTexts) => set((state) => ({
        pendingTimelineTexts: { ...state.pendingTimelineTexts, ...Object.fromEntries(timelineTexts.map((item) => [item.id, item])) },
        pendingTimelineTextReorderIds: [...new Set([...state.pendingTimelineTextReorderIds, ...timelineTexts.map((item) => item.id)])],
        timelineSaveError: "",
    })),

    queueTimelineVoice: (voiceTrack) => set((state) => ({
        pendingTimelineVoices: { ...state.pendingTimelineVoices, [voiceTrack.id]: voiceTrack },
        timelineSaveError: "",
    })),

    clearPendingTimelineText: (timelineTextId) => set((state) => {
        const pendingTimelineTexts = { ...state.pendingTimelineTexts };
        delete pendingTimelineTexts[timelineTextId];
        return { pendingTimelineTexts, pendingTimelineTextReorderIds: state.pendingTimelineTextReorderIds.filter((id) => id !== timelineTextId) };
    }),

    clearPendingTimelineVoice: (voiceTrackId) => set((state) => {
        const pendingTimelineVoices = { ...state.pendingTimelineVoices };
        delete pendingTimelineVoices[voiceTrackId];
        return { pendingTimelineVoices };
    }),

    discardPendingTimelineChanges: () => set({ pendingTimelineTexts: {}, pendingTimelineTextReorderIds: [], pendingTimelineVoices: {}, timelineSaveError: "" }),

    savePendingTimelineChanges: () => {
        if (timelineSavePromise) return timelineSavePromise;
        timelineSavePromise = Promise.resolve().then(async () => {
            set({ timelineSaving: true, timelineSaveError: "" });
            const workspace = get().workspace;
            if (!workspace) {
                set({ timelineSaving: false, timelineSaveError: translate("comicDrama.workspaceNotInitialized") });
                timelineSavePromise = null;
                return false;
            }
            let expectedRevision = workspace.revision;
            let savedAny = false;
            const applySavedItems = (texts: ComicDramaTimelineText[] = [], voice?: ComicDramaVoiceTrack) => {
                expectedRevision += 1;
                savedAny = true;
                const textIds = new Set(texts.map((item) => item.id));
                // 保存响应已经包含最新片段，直接更新工作区，避免每项保存后重取完整数据。
                set((state) => state.workspace && state.workspace.projectId === workspace.projectId ? { workspace: {
                    ...state.workspace,
                    revision: expectedRevision,
                    timelineTexts: texts.length ? [...state.workspace.timelineTexts.filter((item) => !textIds.has(item.id)), ...texts] : state.workspace.timelineTexts,
                    voiceTracks: voice ? [...state.workspace.voiceTracks.filter((item) => item.id !== voice.id), voice] : state.workspace.voiceTracks,
                    textTrackCount: texts.length ? Math.max(state.workspace.textTrackCount, ...texts.map((item) => item.trackNumber + 1)) : state.workspace.textTrackCount,
                } } : state);
            };
            try {
                if (get().pendingTimelineTextReorderIds.length) {
                    const reorderIds = get().pendingTimelineTextReorderIds;
                    const drafts = reorderIds.map((id) => get().pendingTimelineTexts[id]);
                    const saved = await reorderComicDramaTimelineTexts(workspace.projectId, expectedRevision, drafts);
                    applySavedItems(saved);
                    const savedRevisions = new Map(saved.map((item) => [item.id, item.revision]));
                    set((state) => {
                        const pendingTimelineTexts = { ...state.pendingTimelineTexts };
                        for (const draft of drafts) {
                            if (pendingTimelineTexts[draft.id] === draft) delete pendingTimelineTexts[draft.id];
                            else if (pendingTimelineTexts[draft.id]) pendingTimelineTexts[draft.id] = { ...pendingTimelineTexts[draft.id], revision: savedRevisions.get(draft.id) ?? pendingTimelineTexts[draft.id].revision };
                        }
                        return { pendingTimelineTexts, pendingTimelineTextReorderIds: state.pendingTimelineTextReorderIds.filter((id) => {
                            const submitted = drafts.find((draft) => draft.id === id);
                            return !submitted || state.pendingTimelineTexts[id] !== submitted;
                        }) };
                    });
                }
                // 同一片段只保存最后一次拖动结果；逐条推进项目修订号，沿用保存响应更新工作区。
                for (const [id, draft] of Object.entries(get().pendingTimelineTexts)) {
                    if (get().pendingTimelineTexts[id] !== draft) continue;
                    const saved = await saveComicDramaTimelineText(workspace.projectId, expectedRevision, draft);
                    applySavedItems([saved]);
                    set((state) => {
                        const current = state.pendingTimelineTexts[id];
                        if (!current) return state;
                        const pendingTimelineTexts = { ...state.pendingTimelineTexts };
                        if (current === draft) delete pendingTimelineTexts[id];
                        else pendingTimelineTexts[id] = { ...current, revision: saved.revision };
                        return { pendingTimelineTexts };
                    });
                }
                for (const [id, draft] of Object.entries(get().pendingTimelineVoices)) {
                    if (get().pendingTimelineVoices[id] !== draft) continue;
                    const saved = await saveComicDramaVoiceTrack(workspace.projectId, expectedRevision, draft);
                    applySavedItems([], saved);
                    set((state) => {
                        const current = state.pendingTimelineVoices[id];
                        if (!current) return state;
                        const pendingTimelineVoices = { ...state.pendingTimelineVoices };
                        if (current === draft) delete pendingTimelineVoices[id];
                        else pendingTimelineVoices[id] = { ...current, revision: saved.revision };
                        return { pendingTimelineVoices };
                    });
                }
                return Object.keys(get().pendingTimelineTexts).length === 0 && Object.keys(get().pendingTimelineVoices).length === 0;
            } catch (error) {
                if (savedAny) await get().reloadWorkspace();
                set({ timelineSaveError: error instanceof Error ? error.message : translate("comicDrama.couldNotSaveTheTimeline") });
                return false;
            } finally {
                set({ timelineSaving: false });
                timelineSavePromise = null;
            }
        });
        return timelineSavePromise;
    },

    createBatchTask: async (input) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        const result = await createComicDramaBatchTask({
            projectId: workspace.projectId,
            expectedRevision: workspace.revision,
            ...input,
            confirmed: true,
        });
        await get().reloadWorkspace();
        return result;
    },

    bindCanvas: async (input) => {
        const workspace = get().workspace;
        if (!workspace) throw new Error(translate("comicDrama.workspaceNotInitialized"));
        await bindComicDramaCanvas({
            projectId: workspace.projectId,
            expectedRevision: workspace.revision,
            ...input,
        });
        await get().reloadWorkspace();
    },

    syncMedia: async () => {
        const workspace = get().workspace;
        if (!workspace) return;
        const media = await listComicDramaMedia(workspace.projectId);
        set((state) => state.workspace ? { workspace: withRefreshedMediaProgress(state.workspace, media) } : state);
    },

    reset: () => {
        latestLoadProjectId = null;
        set({
            workspace: null,
            loading: false,
            error: "",
            refreshing: false,
            activeStage: "readiness",
            pendingStage: null,
            activeDrawer: null,
            fieldHighlight: null,
            agentEvents: [],
            agentHistoryMessages: [],
            inFlightAgentMessages: [],
            activeOperations: [],
            completedOperationIds: [],
            activeOperationSessionId: "",
            episodePipelines: {},
            pipelineActionId: null,
            agentSplittingEpisodeId: null,
            latestCompletedDraftNonce: 0,
            agentFocusNonce: 0,
            agentHistorySyncNonce: 0,
            selectedShotId: null,
            selectedAssetId: null,
            focusAssetVersionId: null,
            selectedEpisodeId: null,
            selectedSceneId: null,
            pendingGeneration: null,
            pendingTimelineTexts: {},
            pendingTimelineTextReorderIds: [],
            pendingTimelineVoices: {},
            timelineSaving: false,
            timelineSaveError: "",
            episodeExports: {},
            episodeExportRequest: null,
        });
    },
}));
