import type { CreditAmount } from "@/shared/lib/credit-amounts";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";
import type { AgentTimelineItem, SuspendedQuestionPayload } from "@/services/api/canvas-agent";
import type { EpisodeDetail, EpisodeSummary, ProductionReadiness, ScriptCharacter, ScriptLocation, ScriptProjectDetail, ScriptScene } from "@/features/script/types";

/** 漫剧生产阶段。 */
export type ComicDramaStage = "readiness" | "settings" | "assets" | "shots" | "storyboard" | "media" | "sound" | "canvas" | "updates";
/** 漫剧项目类型。 */
export type ComicDramaProjectType = "comicDrama" | "liveActionShort" | "animation" | "advertisement" | "musicVideo" | "storyShort";
/** 视觉资产类型。 */
export type ComicDramaAssetType = "character" | "scene" | "prop";
/** 漫剧设置，字段与后端 ProductionSettings 对齐。 */
export type ComicDramaSettings = { projectType: ComicDramaProjectType; targetEpisodeCount: number; episodeTargetDuration: number; overallDuration: number; orientation: "landscape" | "portrait" | "square"; aspectRatio: string; visualStyle: string; eraAtmosphere: string; targetPlatform: string; useCase: string };
/** 视觉资产。 */
export type ComicDramaAsset = { id: string; assetType: ComicDramaAssetType; sourceEntityId?: string | null; name: string; description: string; voicePreference: Record<string, unknown>; usageStatus: "active" | "archived" | "needsUpdate"; revision: number; createdAt?: string; updatedAt?: string };
/** 保存视觉资产所需字段。 */
export type ComicDramaAssetInput = Omit<ComicDramaAsset, "createdAt" | "updatedAt">;
/** 视觉资产版本。 */
export type ComicDramaAssetVersion = { id: string; assetId: string; versionName: string; variantType: string; appearanceDescription: string; referenceMedia: Array<Record<string, unknown>>; attributes: Record<string, unknown>; status: "draft" | "active" | "archived" | "needsUpdate"; revision: number; createdAt?: string; updatedAt?: string };
/** 保存视觉资产版本所需字段。 */
export type ComicDramaAssetVersionInput = Omit<ComicDramaAssetVersion, "createdAt" | "updatedAt">;
/** 正式镜头。 */
export type ComicDramaShot = { id: string; sourceEpisodeId?: string | null; sourceSceneId?: string | null; sourceScriptExcerpt: string; shotNumber: number; sortOrder: number; durationSeconds: number; shotSize: string; composition: string; visualDescription: string; actionDescription: string; cameraMovement: string; lightingAtmosphere: string; dialogueVoiceover: string; soundDescription: string; screenTextCallout?: string; styleOverride: string; includeSubtitles?: boolean; productionStatus: "draft" | "ready" | "generating" | "completed" | "failed" | "needsUpdate"; assetVersionIds: string[]; revision: number; createdAt?: string; updatedAt?: string };
/** 保存正式镜头所需字段。 */
export type ComicDramaShotInput = Omit<ComicDramaShot, "createdAt" | "updatedAt">;
/** 镜头拆分草稿。 */
export type ComicDramaShotDraft = { id: string; projectId: string; scopeType: string; scopeId?: string | null; baseProjectRevision: number; baseScriptRevision: number; instruction: string; model: string; draftData: Record<string, unknown>; chargedCredits: CreditAmount; status: "pending" | "confirmed" | "discarded"; createdAt?: string; confirmedAt?: string | null };
/** 提示词版本。 */
export type ComicDramaPromptVersion = { id: string; shotId: string; versionNumber: number; sourceType: "ai" | "manual"; prompt: string; sourceSnapshot: Record<string, unknown>; model: string; chargedCredits: CreditAmount; status: "draft" | "adopted" | "superseded" | "needsUpdate"; createdAt?: string };
/** 媒体结果。 */
export type ComicDramaMediaResult = { id: string; targetType: string; targetId: string; mediaType: "image" | "video" | "audio" | "composite"; taskId?: string | null; inputSnapshot: Record<string, unknown>; resultData: Record<string, unknown>; status: "quoted" | "queued" | "processing" | "completed" | "failed" | "needsUpdate"; adopted: boolean; failureReason?: string | null; createdAt?: string; updatedAt?: string };
/** 上游变化影响。 */
export type ComicDramaChangeImpact = { id: string; sourceType: string; sourceId?: string | null; targetType: string; targetId: string; changeSummary: string; impactSnapshot: Record<string, unknown>; status: "pending" | "accepted" | "keptOld"; createdAt?: string; resolvedAt?: string | null };
/** 结构化声音条目。 */
export type ComicDramaVoiceTrack = { id: string; shotId?: string | null; sourceBlockId?: string | null; characterId?: string | null; trackType: "dialogue" | "narration" | "ambient" | "soundEffect" | "music"; content: string; voiceModel: string; speechRate: number; tone: string; emotion: string; status: "draft" | "ready" | "generating" | "completed" | "failed" | "needsUpdate"; revision: number; audioStorageKey?: string | null; audioDurationMs?: number | null; timelineStartMs?: number | null; trimStartMs?: number | null; trimEndMs?: number | null; createdAt?: string; updatedAt?: string };
/** 保存结构化声音轨所需字段。 */
export type ComicDramaVoiceTrackInput = Omit<ComicDramaVoiceTrack, "createdAt" | "updatedAt">;
/** 分镜项目绝对时间轴上的文字片段。 */
export type StoryboardFontFamily = "notoSansSc" | "notoSerifSc" | "lxgwWenKai" | "inter" | "montserrat" | "lora" | "caveat";
export type ComicDramaTimelineText = { id: string; content: string; startMs: number; endMs: number; trackNumber: number; positionX: number; positionY: number; fontSize: number; fontFamily: StoryboardFontFamily; color: string; alignment: "left" | "center" | "right"; backgroundColor?: string | null; sourceShotId?: string | null; autoGenerated?: boolean; revision: number; createdAt?: string; updatedAt?: string };
/** 保存文字片段所需字段。 */
export type ComicDramaTimelineTextInput = Omit<ComicDramaTimelineText, "createdAt" | "updatedAt">;
/** 同步分镜台词与画面花字到时间轴文字轨的返回结果。 */
export type ComicDramaSyncTimelineSubtitlesResult = {
    timelineTexts: ComicDramaTimelineText[];
    textTrackCount: number;
    createdCount: number;
    dialogueCreatedCount: number;
    calloutCreatedCount: number;
    removedCount: number;
    preservedManualCount: number;
    revision: number;
};
/** 批量任务。 */
export type ComicDramaBatchTask = { id: string; batchType: string; scopeType: string; scope: Record<string, unknown>; modelSettings: Record<string, unknown>; estimatedCredits: CreditAmount; totalCount: number; queuedCount: number; processingCount: number; completedCount: number; failedCount: number; needsUpdateCount: number; status: string; confirmedAt?: string | null; createdAt?: string; updatedAt?: string };
/** 画布绑定。 */
export type ComicDramaCanvasBinding = { id: string; entityType: string; entityId: string; canvasProjectId: string; nodeId: string; bindingData: Record<string, unknown>; createdAt?: string; updatedAt?: string };
/** 漫剧工作区聚合数据。 */
export type ComicDramaWorkspace = { projectId: string; scriptProjectId: string; scriptProject: ScriptProjectDetail; settings: ComicDramaSettings; revision: number; completionRate: number; productionProgress: { assetCount: number; readyAssetCount: number; shotCount: number; completedShotCount: number; pendingUpdateCount: number; runningTaskCount: number }; readiness: ProductionReadiness; assets: ComicDramaAsset[]; shots: ComicDramaShot[]; shotDrafts: ComicDramaShotDraft[]; promptVersions: ComicDramaPromptVersion[]; media: ComicDramaMediaResult[]; impacts: ComicDramaChangeImpact[]; voiceTracks: ComicDramaVoiceTrack[]; timelineTexts: ComicDramaTimelineText[]; textTrackCount: number; batchTasks: ComicDramaBatchTask[]; canvasBindings: ComicDramaCanvasBinding[] };
/** 项目库摘要。 */
export type ComicDramaProjectSummary = { projectId: string; scriptProjectId: string; title: string; projectType: ComicDramaProjectType; stage: string; completionRate: number; assetCount: number; shotCount: number; completedShotCount: number; pendingUpdateCount: number; runningTaskCount: number; readiness: "ready" | "attention" | "missing"; revision: number; updatedAt: string; coverUrl: string };
export type ComicDramaProjectList = { projects: ComicDramaProjectSummary[]; total: number; page: number; pageSize: number };
/** 项目级写操作的最新修订信息。 */
export type ComicDramaMutationResult = { projectId: string; revision: number; updatedAt: string };
/** 共享剧本来源类型。 */
export type ComicDramaScriptSource = { episodes: EpisodeSummary[]; characters: ScriptCharacter[]; locations: ScriptLocation[]; episodeDetails: Record<string, EpisodeDetail>; scenes: ScriptScene[] };
/** 制片助手直接生效的镜头改动摘要。 */
export type ComicDramaAgentAppliedEdit = { shotId: string; shotNumber: number; updatedFields: string[] };
/** 制片助手提出的待确认动作建议。 */
export type ComicDramaAgentActionSuggestion = { actionType: "oneClickEpisode" | "splitEpisode" | "generateAssets" | "composePrompts" | "generateVideos" | "exportVideo"; label: string; description: string; shotIds: string[] };
/** 制片助手单轮对话响应。 */
export type ComicDramaAgentChatResponse = { sessionId: string; messageId: string; reply: string; appliedEdits: ComicDramaAgentAppliedEdit[]; suggestions: ComicDramaAgentActionSuggestion[]; workspaceChanged: boolean; tokenUsage?: TokenUsageSummary };
/** 制片助手历史会话消息。 */
export type ComicDramaAgentHistoryMessage = { id: string; role: "user" | "assistant"; text: string; meta?: string | null; createdAt?: string };
/** 制片助手运行中的回合实时快照。 */
export type ComicDramaAgentActiveTurn = {
    requestId: string;
    status: string;
    liveTimeline: AgentTimelineItem[];
    streamingText: string;
};
/** 漫剧异步操作子项快照（拆镜头场次或提示词合成镜头）。 */
export type ComicDramaOperationItemSnapshot = {
    id: string;
    name: string;
    meta?: string;
    status: "pending" | "running" | "warning" | "done" | "failed";
    statusText?: string;
    detailText?: string;
    streamThinking?: string;
    streamOutput?: string;
    durationMs?: number;
    chargedCredits?: number | string;
    totalTokens?: number;
};
/** 漫剧异步操作整体快照。 */
export type ComicDramaActiveOperation = {
    operationId: string;
    projectId: string;
    kind: "splitShots" | "composePrompts";
    title: string;
    model: string;
    status: "running" | "done" | "failed" | "canceled";
    summary?: string;
    totalCount: number;
    completedCount: number;
    failedCount: number;
    chargedCredits?: number | string;
    totalTokens?: number;
    startedAt: number;
    items: ComicDramaOperationItemSnapshot[];
    episodeId?: string | null;
};
/** 启动漫剧异步操作响应。 */
export type ComicDramaAsyncOperationStartResponse = {
    operationId: string;
    sessionId: string;
    operation: ComicDramaActiveOperation;
};
/** 制片助手历史会话响应。 */
export type ComicDramaAgentHistoryResponse = {
    sessionId: string;
    messages: ComicDramaAgentHistoryMessage[];
    skillIds?: number[];
    timeline?: AgentTimelineItem[];
    suspendedQuestion?: SuspendedQuestionPayload | null;
    activeTurn?: ComicDramaAgentActiveTurn | null;
    activeOperations?: ComicDramaActiveOperation[];
    pipelines?: ComicDramaEpisodePipeline[];
};
/** 单集一键出集流水线记录。 */
export type ComicDramaEpisodePipeline = { id: string; projectId: string; episodeId?: string | null; executionMode: "review" | "auto"; currentStep: string; status: "idle" | "running" | "paused" | "completed" | "failed" | "canceled"; config: Record<string, unknown>; progress: Record<string, unknown>; errorMessage: string; createdAt?: string; updatedAt?: string };
