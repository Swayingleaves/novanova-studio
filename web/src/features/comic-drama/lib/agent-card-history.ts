import type { AgentEvent, AgentTimelineItem } from "@/services/api/canvas-agent";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";
import type {
    ComicDramaActiveOperation,
    ComicDramaAgentActionSuggestion,
    ComicDramaAgentAppliedEdit,
    ComicDramaAgentHistoryMessage,
    ComicDramaEpisodePipeline,
    ComicDramaMediaResult,
    ComicDramaOperationItemSnapshot,
} from "../types";

/** 缺项跳转目标定义（与 store 中 ComicDramaFieldHighlight 去 nonce 等价）。 */
export type ComicDramaFieldHighlightTarget = {
    area: "settings" | "assets" | "inspector" | "script";
    settingsTab?: "settings" | "readiness" | "sound";
    field?: string;
    shotId?: string;
};

/** 可随历史卡片持久化的回看/跳转动作。 */
export type ComicDramaAgentCardAction =
    | { type: "openDraftReview"; label: string }
    | { type: "previewPrompt"; shotId: string; label: string }
    | { type: "retryComposePrompts"; shotIds: string[]; model?: string; label: string }
    | { type: "navigateField"; label: string; target: ComicDramaFieldHighlightTarget };

/** 历史卡片中折叠保存的逐项执行时间线摘要（不含原始大段流式文本）。 */
export type ComicDramaAgentCardTimeline = {
    title: string;
    status: "done" | "failed" | "warning";
    summary?: string;
    items: Array<{
        id: string;
        name: string;
        meta?: string;
        status: "pending" | "running" | "done" | "failed" | "warning";
        statusText?: string;
        detailText?: string;
        durationMs?: number;
        chargedCredits?: number | string;
        totalTokens?: number;
    }>;
};

/** 历史卡片中记录的资产图/镜头视频追踪元数据，与实时 workspace.media 联动刷新状态。 */
export type ComicDramaMediaTracker = {
    mediaType: "image" | "video";
    modelLabel: string;
    chargedCredits?: string;
    items: Array<{ mediaId: string; targetId: string; name: string }>;
};

/** 历史卡片中记录的一键出集流水线追踪元数据，与实时 episodePipelines 联动刷新进度。 */
export type ComicDramaPipelineTracker = {
    pipelineId: string;
    episodeId?: string | null;
    executionMode: "review" | "auto";
    includeSplit: boolean;
    includeAssets: boolean;
    includePrompts: boolean;
    includeVideos: boolean;
};

/** 历史卡片中记录的一键出集「批量生成镜头视频」确认卡片元数据。 */
export type ComicDramaPipelineVideoConfirm = {
    pipelineId: string;
    episodeId?: string | null;
    shotIds: string[];
    totalShotCount?: number;
};

/** 写入会话历史的交互卡片快照。 */
export type ComicDramaAgentCardRecord = {
    title: string;
    tag?: string;
    description?: string;
    details?: string[];
    outcome: "confirmed" | "cancelled" | "done" | "error";
    badge?: string;
    suggestionKey?: string;
    action?: ComicDramaAgentCardAction;
    timeline?: ComicDramaAgentCardTimeline;
    mediaTracker?: ComicDramaMediaTracker;
    pipelineTracker?: ComicDramaPipelineTracker;
    pipelineVideoConfirm?: ComicDramaPipelineVideoConfirm;
};

/** 漫剧助手历史消息 meta 解析结果。 */
export type ParsedComicDramaMessageMeta = {
    kind?: string;
    recordId?: string;
    appliedEdits?: ComicDramaAgentAppliedEdit[];
    suggestions?: ComicDramaAgentActionSuggestion[];
    tokenUsage?: TokenUsageSummary;
    timeline?: AgentTimelineItem[];
    eventCard?: ComicDramaAgentCardRecord;
};

const MAX_AGENT_MESSAGE_TEXT_LENGTH = 4000;

const SHOT_DURATION_LABELS: Record<string, string> = {
    short: "简短 (~5s)",
    medium: "中等 (5~8s)",
    long: "较长 (10~15s)",
    extraLong: "超长 (固定 30s)",
    ultraLong: "超长 (固定 45s)",
};

/** 安全解析漫剧助手历史消息的 meta JSON。 */
export function parseComicDramaMessageMeta(raw?: string | null): ParsedComicDramaMessageMeta {
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as ParsedComicDramaMessageMeta;
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

/** 构造带唯一 recordId 的文本历史消息，便于并发历史同步去重。 */
export function buildComicDramaTextMessage(
    role: "user" | "assistant",
    text: string,
    metaObject?: Record<string, unknown>,
    options?: { now?: number; recordId?: string },
): { recordId: string; message: ComicDramaAgentHistoryMessage } {
    const now = options?.now ?? Date.now();
    const recordId = options?.recordId || `rec_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const normalizedText = text.trim().slice(0, MAX_AGENT_MESSAGE_TEXT_LENGTH) || "已处理";
    const meta = JSON.stringify({ ...(metaObject || {}), recordId });
    return {
        recordId,
        message: {
            id: `local_${recordId}`,
            role,
            text: normalizedText,
            meta,
            createdAt: new Date(now).toISOString(),
        },
    };
}

/** 构造待持久化的交互卡片历史消息，确保文本非空且不超过后端 4000 字限制。 */
export function buildComicDramaCardMessage(
    card: ComicDramaAgentCardRecord,
    options?: { text?: string; now?: number; recordId?: string },
): { recordId: string; message: ComicDramaAgentHistoryMessage } {
    const now = options?.now ?? Date.now();
    const recordId = options?.recordId || `card_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const suffix = card.outcome === "cancelled" ? "（已取消）" : card.outcome === "confirmed" ? "（已确认）" : "";
    const fallbackText = `${card.title}${suffix}`.trim() || "操作记录";
    const text = (options?.text ?? fallbackText).trim().slice(0, MAX_AGENT_MESSAGE_TEXT_LENGTH) || "操作记录";
    const meta = JSON.stringify({
        kind: "comicDramaCard",
        recordId,
        eventCard: card,
    });
    return {
        recordId,
        message: {
            id: `local_${recordId}`,
            role: "assistant",
            text,
            meta,
            createdAt: new Date(now).toISOString(),
        },
    };
}

/**
 * 合并服务端返回的历史消息与尚未落库确认的本地乐观消息。
 * 通过消息 id 或 meta.recordId 去重，避免并发 syncSessionHistory 丢失刚追加的卡片或渲染两条。
 */
export function mergePersistedAgentMessages(
    serverMessages: ComicDramaAgentHistoryMessage[],
    inFlightMessages: ComicDramaAgentHistoryMessage[],
): ComicDramaAgentHistoryMessage[] {
    if (inFlightMessages.length === 0) return serverMessages;
    const seenIds = new Set<string>();
    const seenRecordIds = new Set<string>();
    for (const msg of serverMessages) {
        if (msg.id) seenIds.add(msg.id);
        const recordId = parseComicDramaMessageMeta(msg.meta).recordId;
        if (recordId) seenRecordIds.add(recordId);
    }
    const pending = inFlightMessages.filter((msg) => {
        if (msg.id && seenIds.has(msg.id)) return false;
        const recordId = parseComicDramaMessageMeta(msg.meta).recordId;
        if (recordId && seenRecordIds.has(recordId)) return false;
        if (msg.id) seenIds.add(msg.id);
        if (recordId) seenRecordIds.add(recordId);
        return true;
    });
    return pending.length > 0 ? [...serverMessages, ...pending] : serverMessages;
}

/** 从历史消息中收集已确认执行过的 AI 建议卡片 key，保证刷新后保持「已确认」态。 */
export function collectConfirmedSuggestionKeys(messages: ComicDramaAgentHistoryMessage[]): Set<string> {
    const keys = new Set<string>();
    for (const msg of messages) {
        const key = parseComicDramaMessageMeta(msg.meta).eventCard?.suggestionKey;
        if (key) keys.add(key);
    }
    return keys;
}

/** 将拆镜确认卡片的参数格式化为便于回看的中文明细列表。 */
export function formatSplitConfigDetails(
    payload: { rhythm: string; shotDuration: string; shotCount: number | null; focus: string },
    modelLabel: string,
): string[] {
    const details: string[] = [
        `叙事节奏：${payload.rhythm.trim() || "默认"}`,
        `单镜时长：${SHOT_DURATION_LABELS[payload.shotDuration] || payload.shotDuration}`,
        `预计镜头数：${payload.shotCount && payload.shotCount > 0 ? `${payload.shotCount} 镜` : "自动判断"}`,
    ];
    if (modelLabel.trim()) {
        details.push(`拆分文本模型：${modelLabel.trim()}`);
    }
    if (payload.focus.trim()) {
        details.push(`重点补充：${payload.focus.trim()}`);
    }
    return details;
}

/** 安全提取错误消息文案，用于写入失败结果历史卡片。 */
export function formatCardErrorMessage(error: unknown, fallback: string): string {
    if (error instanceof Error && error.message.trim()) return error.message.trim();
    if (typeof error === "string" && error.trim()) return error.trim();
    return fallback;
}

const MAX_CLIENT_STREAM_BUFFER_CHARS = 3000;

function appendClientStreamBounded(existing: string | undefined, delta: string): string {
    const combined = `${existing || ""}${delta}`;
    return combined.length <= MAX_CLIENT_STREAM_BUFFER_CHARS
        ? combined
        : combined.slice(combined.length - MAX_CLIENT_STREAM_BUFFER_CHARS);
}

/** 漫剧异步操作 SSE 终结事件载荷。 */
export type ComicDramaOperationCompletedPayload = {
    projectId?: string;
    operationId: string;
    kind: string;
    status: string;
    draftId?: string;
    workspaceChanged?: boolean;
    chargedCredits?: string | number;
    insufficientCredits?: boolean;
    systemMessageKey?: string;
    errorMessage?: string;
    historyMessage?: ComicDramaAgentHistoryMessage;
};

/**
 * 将服务端推送的 comic-drama-op-* 事件归并到当前活跃操作列表。
 * 命中已终结 ID 或已存在 ID 的迟到 init 事件会被忽略，避免回退进度或复活僵尸卡片。
 */
export function applyComicDramaOperationEvent(
    operations: ComicDramaActiveOperation[],
    event: AgentEvent,
    completedOperationIds?: ReadonlySet<string>,
): { operations: ComicDramaActiveOperation[]; completed?: ComicDramaOperationCompletedPayload } {
    const data = (event.resultData || {}) as Record<string, unknown>;
    if (event.type === "comic-drama-op-init") {
        const op = data.operation as ComicDramaActiveOperation | undefined;
        if (!op?.operationId) return { operations };
        if (completedOperationIds?.has(op.operationId)) return { operations };
        if (operations.some((item) => item.operationId === op.operationId)) return { operations };
        return { operations: [...operations, op] };
    }
    const operationId = typeof data.operationId === "string" ? data.operationId : event.taskId || "";
    if (!operationId) return { operations };

    if (event.type === "comic-drama-op-item") {
        const updatedItem = data.item as ComicDramaOperationItemSnapshot | undefined;
        if (!updatedItem?.id) return { operations };
        const shouldResetStream = data.resetStream === true;
        return {
            operations: operations.map((op) => {
                if (op.operationId !== operationId) return op;
                const nextItems = op.items.map((item) =>
                    item.id === updatedItem.id
                        ? {
                              ...item,
                              ...updatedItem,
                              streamThinking: shouldResetStream
                                  ? (updatedItem.streamThinking || "")
                                  : (updatedItem.streamThinking || item.streamThinking),
                              streamOutput: shouldResetStream
                                  ? (updatedItem.streamOutput || "")
                                  : (updatedItem.streamOutput || item.streamOutput),
                          }
                        : item,
                );
                return {
                    ...op,
                    items: nextItems,
                    summary: typeof data.summary === "string" ? data.summary : op.summary,
                    completedCount: typeof data.completedCount === "number" ? data.completedCount : op.completedCount,
                    failedCount: typeof data.failedCount === "number" ? data.failedCount : op.failedCount,
                    chargedCredits:
                        data.chargedCredits !== undefined ? (data.chargedCredits as number | string) : op.chargedCredits,
                    totalTokens: typeof data.totalTokens === "number" ? data.totalTokens : op.totalTokens,
                };
            }),
        };
    }

    if (event.type === "comic-drama-op-stream") {
        const itemId = typeof data.itemId === "string" ? data.itemId : "";
        const streamKind = typeof data.streamKind === "string" ? data.streamKind : "text";
        const delta = typeof data.delta === "string" ? data.delta : "";
        if (!itemId || !delta) return { operations };
        return {
            operations: operations.map((op) => {
                if (op.operationId !== operationId) return op;
                return {
                    ...op,
                    items: op.items.map((item) => {
                        if (item.id !== itemId) return item;
                        if (streamKind === "thinking") {
                            return { ...item, streamThinking: appendClientStreamBounded(item.streamThinking, delta) };
                        }
                        if (streamKind === "status") {
                            return { ...item, statusText: delta };
                        }
                        return { ...item, streamOutput: appendClientStreamBounded(item.streamOutput, delta) };
                    }),
                };
            }),
        };
    }

    if (event.type === "comic-drama-op-complete") {
        return {
            operations: operations.filter((op) => op.operationId !== operationId),
            completed: {
                projectId: typeof data.projectId === "string" ? data.projectId : undefined,
                operationId,
                kind: typeof data.kind === "string" ? data.kind : "",
                status: typeof data.status === "string" ? data.status : "done",
                draftId: typeof data.draftId === "string" ? data.draftId : undefined,
                workspaceChanged: Boolean(data.workspaceChanged),
                chargedCredits: data.chargedCredits as string | number | undefined,
                insufficientCredits: data.insufficientCredits === true,
                systemMessageKey: typeof data.systemMessageKey === "string" ? data.systemMessageKey : undefined,
                errorMessage: typeof data.errorMessage === "string" ? data.errorMessage : undefined,
                historyMessage: data.historyMessage as ComicDramaAgentHistoryMessage | undefined,
            },
        };
    }

    return { operations };
}

/** 媒体追踪卡片的实时派生视图状态。 */
export type ResolvedMediaTrackerState = {
    status: "running" | "done" | "warning" | "failed";
    hasActive: boolean;
    summary: string;
    items: Array<{
        id: string;
        name: string;
        status: "pending" | "running" | "done" | "failed" | "warning";
        statusText: string;
        detailText?: string;
        media?: ComicDramaMediaResult;
    }>;
};

/** 将持久化的资产图/视频追踪记录与当前 workspace.media 关联，派生实时渲染进度。 */
export function resolveMediaTrackerState(
    tracker: ComicDramaMediaTracker,
    workspaceMedia: ComicDramaMediaResult[],
): ResolvedMediaTrackerState {
    const byId = new Map<string, ComicDramaMediaResult>();
    for (const m of workspaceMedia) {
        byId.set(m.id, m);
    }
    let doneCount = 0;
    let failedCount = 0;
    let stoppedCount = 0;
    let missingCount = 0;
    let activeCount = 0;
    const items = tracker.items.map((entry) => {
        const media = byId.get(entry.mediaId);
        if (!media) {
            missingCount += 1;
            return {
                id: entry.mediaId,
                name: entry.name,
                status: "warning" as const,
                statusText: "已移除",
            };
        }
        if (media.status === "queued" || media.status === "quoted") {
            activeCount += 1;
            return { id: entry.mediaId, name: entry.name, status: "pending" as const, statusText: "排队中", media };
        }
        if (media.status === "processing") {
            activeCount += 1;
            return { id: entry.mediaId, name: entry.name, status: "running" as const, statusText: "渲染中", media };
        }
        if (media.status === "completed" || media.status === "needsUpdate") {
            doneCount += 1;
            return { id: entry.mediaId, name: entry.name, status: "done" as const, statusText: "已完成", media };
        }
        if (media.failureReason === "任务已取消") {
            stoppedCount += 1;
            return {
                id: entry.mediaId,
                name: entry.name,
                status: "warning" as const,
                statusText: "已停止",
                detailText: "任务已取消",
                media,
            };
        }
        failedCount += 1;
        return {
            id: entry.mediaId,
            name: entry.name,
            status: "failed" as const,
            statusText: "已失败",
            detailText: media.failureReason || undefined,
            media,
        };
    });
    const total = tracker.items.length;
    const hasWarning = stoppedCount > 0 || missingCount > 0;
    const status: ResolvedMediaTrackerState["status"] =
        activeCount > 0
            ? "running"
            : failedCount === total && total > 0
                ? "failed"
                : failedCount > 0 || hasWarning
                    ? "warning"
                    : "done";
    const unit = tracker.mediaType === "video" ? "镜" : "项";
    const summaryParts = [`${doneCount}/${total} ${unit}`];
    if (activeCount > 0) summaryParts.push(`${activeCount} 生成中`);
    if (stoppedCount > 0) summaryParts.push(`${stoppedCount} 已停止`);
    if (missingCount > 0) summaryParts.push(`${missingCount} 已移除`);
    if (failedCount > 0) summaryParts.push(`${failedCount} 失败`);
    if (tracker.chargedCredits) summaryParts.push(`预扣 ${tracker.chargedCredits} 积分`);
    return {
        status,
        hasActive: activeCount > 0,
        summary: summaryParts.join(" · "),
        items,
    };
}

/** 一键出集流水线历史卡片的稳定去重标识，前后端保持一致。 */
export function pipelineCardRecordId(pipelineId: string): string {
    return `pipeline_${pipelineId}`;
}

/** 一键出集视频确认卡片的稳定去重标识，前后端保持一致。 */
export function pipelineVideoConfirmCardRecordId(pipelineId: string): string {
    return `pipeline_video_confirm_${pipelineId}`;
}

/** 判断流水线当前是否暂停在「等待用户确认视频模型与参数」阶段。 */
export function isPipelineAwaitingVideoConfirm(pipeline?: ComicDramaEpisodePipeline | null): boolean {
    if (!pipeline || pipeline.status !== "paused") return false;
    const progress = (pipeline.progress || {}) as Record<string, unknown>;
    return pipeline.currentStep === "videos" || progress.awaitingStage === "videos";
}

/** 读取流水线在视频确认暂停阶段记录的待生视频镜头 ID 列表。 */
export function readPipelinePendingVideoShotIds(pipeline?: ComicDramaEpisodePipeline | null): string[] {
    const progress = (pipeline?.progress || {}) as Record<string, unknown>;
    const raw = progress.pendingVideoShotIds;
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/** 根据实时流水线快照派生「视频确认卡片」的状态与已选参数明细。 */
export function resolvePipelineVideoConfirmState(
    confirm: ComicDramaPipelineVideoConfirm,
    pipeline?: ComicDramaEpisodePipeline | null,
    options?: { modelLabel?: string },
): { status: "pending" | "confirmed" | "cancelled"; details: string[] } {
    if (!pipeline) {
        return { status: "pending", details: [] };
    }
    if (isPipelineAwaitingVideoConfirm(pipeline)) {
        return { status: "pending", details: [] };
    }
    if (pipeline.status === "canceled") {
        return { status: "cancelled", details: [] };
    }
    const config = (pipeline.config || {}) as Record<string, unknown>;
    const details: string[] = [];
    const modelText = options?.modelLabel?.trim() || (typeof config.videoModel === "string" ? config.videoModel.trim() : "");
    if (modelText) details.push(`视频模型：${modelText}`);
    const size = typeof config.videoSize === "string" ? config.videoSize.trim() : "";
    const resolution = typeof config.videoResolution === "string" ? config.videoResolution.trim() : "";
    if (size || resolution) {
        details.push(`画面规格：${[size, resolution].filter(Boolean).join(" · ")}`);
    }
    if (typeof config.generateAudio === "boolean") {
        details.push(`生成音频：${config.generateAudio ? "开启" : "关闭"}`);
    }
    const selectedIds = Array.isArray(config.selectedVideoShotIds)
        ? config.selectedVideoShotIds.filter((item): item is string => typeof item === "string" && item.length > 0)
        : confirm.shotIds;
    if (selectedIds.length > 0) {
        details.push(`目标镜头：${selectedIds.length} 镜`);
    }
    return { status: "confirmed", details };
}

/** 根据已启动的流水线构造可写入对话历史的追踪卡片。 */
export function buildPipelineTrackerCard(
    pipeline: ComicDramaEpisodePipeline,
    options?: { suggestionKey?: string; title?: string },
): ComicDramaAgentCardRecord {
    const config = (pipeline.config || {}) as Record<string, unknown>;
    return {
        title: options?.title?.trim() || "一键出集流水线",
        outcome: "done",
        ...(options?.suggestionKey ? { suggestionKey: options.suggestionKey } : {}),
        pipelineTracker: {
            pipelineId: pipeline.id,
            episodeId: pipeline.episodeId ?? null,
            executionMode: pipeline.executionMode === "auto" ? "auto" : "review",
            includeSplit: Boolean(config.includeSplit),
            includeAssets: Boolean(config.includeAssets),
            includePrompts: Boolean(config.includePrompts),
            includeVideos: Boolean(config.includeVideos),
        },
    };
}

/** 一键出集流水线追踪卡片的实时派生视图状态。 */
export type ResolvedPipelineTrackerState = {
    title: string;
    status: "running" | "done" | "warning" | "failed";
    pipelineStatus: "running" | "paused" | "completed" | "failed" | "canceled" | "unknown";
    summary: string;
    percent: number;
    liveMessage: string;
    errorMessage: string;
    defaultExpanded: boolean;
    items: Array<{
        id: "split" | "assets" | "prompts" | "videos";
        name: string;
        status: "pending" | "running" | "done" | "failed" | "warning";
        statusText: string;
        detailText?: string;
    }>;
};

const PIPELINE_STEP_DEFS: Array<{
    id: "split" | "assets" | "prompts" | "videos";
    name: string;
    configKey: "includeSplit" | "includeAssets" | "includePrompts" | "includeVideos";
}> = [
    { id: "split", name: "AI 拆镜头", configKey: "includeSplit" },
    { id: "assets", name: "补齐资产设定图", configKey: "includeAssets" },
    { id: "prompts", name: "批量合成提示词", configKey: "includePrompts" },
    { id: "videos", name: "批量生成镜头视频", configKey: "includeVideos" },
];

/** 将持久化的一键出集追踪记录与实时流水线快照合并，派生时间线视图状态。 */
export function resolvePipelineTrackerState(
    tracker: ComicDramaPipelineTracker,
    pipeline?: ComicDramaEpisodePipeline | null,
    episodeLabel?: string,
    options?: { historyLoaded?: boolean },
): ResolvedPipelineTrackerState {
    const title = episodeLabel?.trim() ? `一键出集 · ${episodeLabel.trim()}` : "一键出集流水线";
    const config = (pipeline?.config || {}) as Record<string, unknown>;
    const progress = (pipeline?.progress || {}) as Record<string, unknown>;
    const stepsMap = (progress.steps && typeof progress.steps === "object" ? progress.steps : {}) as Record<string, unknown>;
    const stepMessages = (progress.stepMessages && typeof progress.stepMessages === "object" ? progress.stepMessages : {}) as Record<string, unknown>;
    const rawPercent = Number(progress.percent);
    const liveMessage = typeof progress.message === "string" ? progress.message.trim() : "";
    const errorMessage = pipeline?.errorMessage?.trim() || "";

    const includedDefs = PIPELINE_STEP_DEFS.filter((def) => {
        if (typeof config[def.configKey] === "boolean") {
            return Boolean(config[def.configKey]);
        }
        return Boolean(tracker[def.configKey]);
    });
    const activeDefs = includedDefs.length > 0 ? includedDefs : PIPELINE_STEP_DEFS;

    const rawStatus = pipeline?.status;
    const pipelineStatus: ResolvedPipelineTrackerState["pipelineStatus"] =
        rawStatus === "running" || rawStatus === "paused" || rawStatus === "completed"
        || rawStatus === "failed" || rawStatus === "canceled"
            ? rawStatus
            : "unknown";

    const currentStep = pipeline?.currentStep || "";

    const items = activeDefs.map((def) => {
        const rawStepState = typeof stepsMap[def.id] === "string" ? String(stepsMap[def.id]) : "";
        const rawStepMsg = typeof stepMessages[def.id] === "string" ? String(stepMessages[def.id]).trim() : "";

        if (rawStepState === "completed") {
            return {
                id: def.id,
                name: def.name,
                status: "done" as const,
                statusText: "已完成",
                detailText: rawStepMsg || undefined,
            };
        }
        if (rawStepState === "skipped") {
            return {
                id: def.id,
                name: def.name,
                status: "done" as const,
                statusText: "已跳过",
                detailText: rawStepMsg || undefined,
            };
        }
        if (rawStepState === "failed" || (pipelineStatus === "failed" && currentStep === def.id)) {
            return {
                id: def.id,
                name: def.name,
                status: "failed" as const,
                statusText: "已失败",
                detailText: rawStepMsg || errorMessage || undefined,
            };
        }
        if (rawStepState === "paused" || (pipelineStatus === "paused" && currentStep === def.id)) {
            return {
                id: def.id,
                name: def.name,
                status: "warning" as const,
                statusText: "待确认",
                detailText: rawStepMsg || (currentStep === def.id ? liveMessage : "") || undefined,
            };
        }
        if (rawStepState === "running" || (pipelineStatus === "running" && currentStep === def.id)) {
            return {
                id: def.id,
                name: def.name,
                status: "running" as const,
                statusText: "执行中",
                detailText: rawStepMsg || (currentStep === def.id ? liveMessage : "") || undefined,
            };
        }
        if (pipelineStatus === "completed") {
            return {
                id: def.id,
                name: def.name,
                status: "done" as const,
                statusText: "已完成",
                detailText: rawStepMsg || undefined,
            };
        }
        if (pipelineStatus === "canceled") {
            return {
                id: def.id,
                name: def.name,
                status: "warning" as const,
                statusText: "已停止",
                detailText: rawStepMsg || undefined,
            };
        }
        return {
            id: def.id,
            name: def.name,
            status: "pending" as const,
            statusText: pipelineStatus === "paused" ? "待继续" : "待执行",
            detailText: rawStepMsg || undefined,
        };
    });

    const percent = Number.isFinite(rawPercent)
        ? Math.max(0, Math.min(100, Math.round(rawPercent)))
        : pipelineStatus === "completed"
            ? 100
            : 0;

    if (pipelineStatus === "running") {
        return {
            title,
            status: "running",
            pipelineStatus,
            summary: `${percent}% · 执行中`,
            percent,
            liveMessage: liveMessage || "正在后台按阶段执行…",
            errorMessage: "",
            defaultExpanded: true,
            items,
        };
    }
    if (pipelineStatus === "paused") {
        return {
            title,
            status: "warning",
            pipelineStatus,
            summary: `待确认继续 · ${percent}%`,
            percent,
            liveMessage: liveMessage || "分镜与资产图已就绪，请检查后点击「继续生成视频」",
            errorMessage: "",
            defaultExpanded: true,
            items,
        };
    }
    if (pipelineStatus === "completed") {
        return {
            title,
            status: "done",
            pipelineStatus,
            summary: "已完成 · 100%",
            percent: 100,
            liveMessage: liveMessage || "本集镜头视频已全部就绪，可前往「成片预览」在浏览器本地合成 MP4",
            errorMessage: "",
            defaultExpanded: false,
            items,
        };
    }
    if (pipelineStatus === "failed") {
        return {
            title,
            status: "failed",
            pipelineStatus,
            summary: "已失败",
            percent,
            liveMessage,
            errorMessage: errorMessage || liveMessage || "一键出集执行失败",
            defaultExpanded: true,
            items,
        };
    }
    if (pipelineStatus === "canceled") {
        return {
            title,
            status: "warning",
            pipelineStatus,
            summary: "已停止",
            percent,
            liveMessage: liveMessage || "已手动停止流水线",
            errorMessage: "",
            defaultExpanded: false,
            items,
        };
    }
    const archived = Boolean(options?.historyLoaded);
    return {
        title,
        status: "warning",
        pipelineStatus: "unknown",
        summary: archived ? "历史记录" : "状态同步中",
        percent,
        liveMessage: archived ? "该次流水线状态已归档" : "正在加载流水线状态…",
        errorMessage: "",
        defaultExpanded: false,
        items,
    };
}
