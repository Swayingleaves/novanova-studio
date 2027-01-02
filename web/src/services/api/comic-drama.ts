import type { CreditAmount } from "@/shared/lib/credit-amounts";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";
import { type ServerAiTask } from "./server-ai-task";
import { serverGet, serverPost } from "./server-request";
import { requestBrowserNotificationPermission } from "@/features/ai-task/lib/task-completion-notification";
import type { VideoCompositionTask } from "./video-composition";
import type {
    ComicDramaAgentChatResponse,
    ComicDramaAgentHistoryResponse,
    ComicDramaAsset,
    ComicDramaAssetInput,
    ComicDramaAssetVersion,
    ComicDramaAssetVersionInput,
    ComicDramaAsyncOperationStartResponse,
    ComicDramaBatchTask,
    ComicDramaCanvasBinding,
    ComicDramaChangeImpact,
    ComicDramaEpisodePipeline,
    ComicDramaMediaResult,
    ComicDramaMutationResult,
    ComicDramaProjectList,
    ComicDramaSettings,
    ComicDramaShot,
    ComicDramaShotInput,
    ComicDramaShotDraft,
    ComicDramaSyncTimelineSubtitlesResult,
    ComicDramaVoiceTrack,
    ComicDramaVoiceTrackInput,
    ComicDramaTimelineText,
    ComicDramaTimelineTextInput,
    ComicDramaPromptVersion,
    ComicDramaWorkspace,
} from "@/features/comic-drama/types";

const COMIC_DRAMA_PATH = "/comicDrama";

/** 创建分镜板视频导出任务（返回待浏览器合成的时间轴快照）。 */
export function exportComicDramaVideo(projectId: string, episodeId: string | null) {
    return serverPost<VideoCompositionTask>(`${COMIC_DRAMA_PATH}/exportVideo`, { projectId, episodeId });
}

/** 回传浏览器端合成完成的分镜成片信息。 */
export function completeComicDramaExportVideo(payload: {
    taskId: string;
    storageKey: string;
    width: number;
    height: number;
    durationMs: number;
}) {
    return serverPost<VideoCompositionTask>(`${COMIC_DRAMA_PATH}/completeExportVideo`, payload);
}

/** 直接保存浏览器端本地合成并经预览确认后上传的分镜成片。 */
export function saveComicDramaExportVideo(payload: {
    projectId: string;
    episodeId: string | null;
    storageKey: string;
    width: number;
    height: number;
    durationMs: number;
}) {
    return serverPost<VideoCompositionTask>(`${COMIC_DRAMA_PATH}/saveExportVideo`, payload);
}

/** 查询项目或指定分集最近一次已保存的成片导出记录。 */
export function getLatestComicDramaVideoExport(projectId: string, episodeId?: string | null) {
    const normalizedEpisodeId = episodeId && episodeId !== "all" ? episodeId : null;
    return serverPost<{ task: VideoCompositionTask | null }>(`${COMIC_DRAMA_PATH}/getLatestExportVideoTask`, {
        projectId,
        episodeId: normalizedEpisodeId,
    });
}

export function listComicDramaProjects(params: { page: number; pageSize: number; keyword?: string }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
    if (params.keyword?.trim()) query.set("keyword", params.keyword.trim());
    return serverGet<ComicDramaProjectList>(`${COMIC_DRAMA_PATH}/listProjects?${query}`);
}

/** 批量删除漫剧生产项目，共享剧本保留。 */
export function deleteComicDramaProjects(projects: Array<{ projectId: string; expectedRevision: number }>) {
    return serverPost<string[]>(`${COMIC_DRAMA_PATH}/deleteProjects`, { projects });
}

export function getComicDramaWorkspace(projectId: string) {
    return serverPost<ComicDramaWorkspace>(`${COMIC_DRAMA_PATH}/getWorkspace`, { projectId });
}

export function initializeComicDramaProject(input: {
    scriptProjectId: string;
    projectType?: string;
    visualStyle?: string;
    aspectRatio?: string;
}) {
    return serverPost<ComicDramaWorkspace>(`${COMIC_DRAMA_PATH}/initializeProject`, input);
}

/** 幂等从共享剧本补齐尚未承接的人物与场景基础视觉资产。 */
export function syncComicDramaAssetsFromScript(projectId: string) {
    return serverPost<ComicDramaWorkspace>(`${COMIC_DRAMA_PATH}/syncAssetsFromScript`, { projectId });
}

export function updateComicDramaSettings(projectId: string, expectedRevision: number, settings: ComicDramaSettings) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/updateSettings`, { projectId, expectedRevision, settings });
}

export function listComicDramaAssets(projectId: string, assetType?: string) {
    return serverPost<ComicDramaAsset[]>(`${COMIC_DRAMA_PATH}/listAssets`, { projectId, assetType });
}

export function saveComicDramaAsset(projectId: string, expectedRevision: number, asset: ComicDramaAssetInput) {
    return serverPost<ComicDramaAsset>(`${COMIC_DRAMA_PATH}/saveAsset`, { projectId, expectedRevision, asset });
}

export function listComicDramaAssetVersions(projectId: string, assetId: string) {
    return serverPost<ComicDramaAssetVersion[]>(`${COMIC_DRAMA_PATH}/listAssetVersions`, { projectId, assetId });
}

export function listComicDramaAssetVersionsByIds(projectId: string, versionIds: string[]) {
    if (versionIds.length === 0) return Promise.resolve([] as ComicDramaAssetVersion[]);
    return serverPost<ComicDramaAssetVersion[]>(`${COMIC_DRAMA_PATH}/listAssetVersionsByIds`, { projectId, versionIds });
}

export function saveComicDramaAssetVersion(projectId: string, expectedRevision: number, version: ComicDramaAssetVersionInput) {
    return serverPost<ComicDramaAssetVersion>(`${COMIC_DRAMA_PATH}/saveAssetVersion`, { projectId, expectedRevision, version });
}

export function getComicDramaReadiness(projectId: string) {
    return serverPost<ComicDramaWorkspace["readiness"]>(`${COMIC_DRAMA_PATH}/getReadiness`, { projectId });
}

export type ComicDramaShotDurationLevel = "short" | "medium" | "long" | "extraLong" | "ultraLong";

export function generateComicDramaShotDraft(input: { projectId: string; episodeId?: string; sceneId?: string; shotCount?: number; rhythm: string; focus: string; shotDuration: ComicDramaShotDurationLevel; model: string; confirmed: true }) {
    return serverPost<ComicDramaShotDraft>(`${COMIC_DRAMA_PATH}/generateShotDraft`, input);
}

/** 异步启动 AI 拆分镜头，返回 operationId 并通过 SSE 推送逐场进度与流式内容。 */
export function startGenerateComicDramaShotDraftAsync(input: {
    projectId: string;
    episodeId?: string;
    sceneId?: string;
    shotCount?: number;
    rhythm: string;
    focus: string;
    shotDuration: ComicDramaShotDurationLevel;
    model: string;
    confirmed: true;
}) {
    return serverPost<ComicDramaAsyncOperationStartResponse>(`${COMIC_DRAMA_PATH}/generateShotDraftAsync`, input);
}

/** 异步启动批量或单镜最终提示词合成，返回 operationId 并通过 SSE 推送逐镜进度与流式内容。 */
export function startComposeComicDramaPromptsAsync(input: {
    projectId: string;
    expectedRevision: number;
    shotIds: string[];
    model: string;
    confirmed: true;
    instruction?: string;
    mode?: "regenerate" | "refine";
    skipUnchanged?: boolean;
}) {
    return serverPost<ComicDramaAsyncOperationStartResponse>(`${COMIC_DRAMA_PATH}/composePromptsAsync`, input);
}

/** 取消正在运行的漫剧异步操作（拆镜头 / 提示词合成）。 */
export function cancelComicDramaOperation(projectId: string, operationId: string) {
    return serverPost<boolean>(`${COMIC_DRAMA_PATH}/operation/cancel`, { projectId, operationId });
}

export function confirmComicDramaShotDraft(projectId: string, expectedRevision: number, draftId: string) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/confirmShotDraft`, { projectId, expectedRevision, draftId });
}

export function updateComicDramaShotDraft(projectId: string, expectedRevision: number, draftId: string, draftData: Record<string, unknown>) {
    return serverPost<ComicDramaShotDraft>(`${COMIC_DRAMA_PATH}/updateShotDraft`, { projectId, expectedRevision, draftId, draftData });
}

export function discardComicDramaShotDraft(projectId: string, expectedRevision: number, draftId: string) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/discardShotDraft`, { projectId, expectedRevision, draftId });
}

export function listComicDramaShots(projectId: string, episodeId?: string, sceneId?: string) {
    return serverPost<ComicDramaShot[]>(`${COMIC_DRAMA_PATH}/listShots`, { projectId, episodeId, sceneId });
}

export function saveComicDramaShot(projectId: string, expectedRevision: number, shot: ComicDramaShotInput) {
    return serverPost<ComicDramaShot>(`${COMIC_DRAMA_PATH}/saveShot`, { projectId, expectedRevision, shot });
}

export function reorderComicDramaShots(projectId: string, expectedRevision: number, shotIds: string[]) {
    return serverPost<{ revision: number }>(`${COMIC_DRAMA_PATH}/reorderShots`, { projectId, expectedRevision, shotIds });
}

export function deleteComicDramaShot(projectId: string, expectedRevision: number, shotId: string, confirm = false) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/deleteShot`, { projectId, expectedRevision, shotId, confirm });
}

export function getComicDramaShotDeleteImpact(projectId: string, shotId: string) {
    return serverPost<{ shotId: string; affectedMediaCount: number; mediaIds: string[]; requiresConfirmation: boolean }>(`${COMIC_DRAMA_PATH}/getShotDeleteImpact`, { projectId, shotId });
}

export type ComicDramaAssetDeleteAffectedShot = {
    shotId: string;
    shotNumber: number;
};

export type ComicDramaAssetDeleteImpact = {
    assetIds: string[];
    versionCount: number;
    affectedMediaCount: number;
    affectedShots: ComicDramaAssetDeleteAffectedShot[];
    affectedPromptCount: number;
    runningTaskCount: number;
    hasScriptSource: boolean;
};

export function getComicDramaAssetDeleteImpact(projectId: string, assetIds: string[]) {
    return serverPost<ComicDramaAssetDeleteImpact>(`${COMIC_DRAMA_PATH}/getAssetDeleteImpact`, { projectId, assetIds });
}

export function deleteComicDramaAssets(projectId: string, expectedRevision: number, assetIds: string[], confirm = false) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/deleteAssets`, { projectId, expectedRevision, assetIds, confirm });
}

export function composeComicDramaPrompt(projectId: string, shotId: string, model: string, expectedPricingRevision?: number, confirmed: true = true) {
    return serverPost<ComicDramaPromptVersion>(`${COMIC_DRAMA_PATH}/composePrompt`, { projectId, shotId, model, expectedPricingRevision, confirmed });
}

export type ComicDramaComposePromptsResult = {
    succeededShotIds: string[];
    failedShotIds: string[];
    failureMessage: string;
    chargedCredits: CreditAmount;
    tokenUsage?: TokenUsageSummary;
};

/** 批量合成并采用多个镜头的最终提示词，服务端并发请求模型。 */
export function composeComicDramaPrompts(input: { projectId: string; expectedRevision: number; shotIds: string[]; model: string; expectedPricingRevision?: number; confirmed: true }) {
    return serverPost<ComicDramaComposePromptsResult>(`${COMIC_DRAMA_PATH}/composePrompts`, input);
}

export function saveComicDramaPrompt(
    projectId: string,
    expectedRevision: number,
    shotId: string,
    prompt: string,
    expectedPromptVersion?: number,
    sourcePromptVersionId?: string,
    syncReferences?: boolean,
) {
    return serverPost<ComicDramaPromptVersion>(`${COMIC_DRAMA_PATH}/savePrompt`, {
        projectId,
        expectedRevision,
        shotId,
        prompt,
        expectedPromptVersion,
        sourcePromptVersionId,
        ...(syncReferences ? { syncReferences: true } : {}),
    });
}

export type ComicDramaGenerationEstimate = {
    targetType: string;
    taskCount: number;
    estimatedCredits: CreditAmount;
    model: string;
    settings: Record<string, unknown>;
    warnings?: string[];
    stalePromptShotIds?: string[];
};

export function estimateComicDramaGeneration(input: { projectId: string; targetType: string; targetIds: string[]; model: string; settings: Record<string, unknown> }) {
    return serverPost<ComicDramaGenerationEstimate>(`${COMIC_DRAMA_PATH}/estimateGeneration`, input);
}

export function createComicDramaGenerationTask(input: { projectId: string; expectedRevision: number; targetType: string; targetIds: string[]; model: string; settings: Record<string, unknown>; confirmed: true }) {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<{ mediaResults: ComicDramaMediaResult[]; taskCount: number; chargedCredits: CreditAmount }>(`${COMIC_DRAMA_PATH}/createGenerationTask`, input);
}

export function listComicDramaMedia(projectId: string, filters: { shotId?: string; assetId?: string } = {}) {
    return serverPost<ComicDramaMediaResult[]>(`${COMIC_DRAMA_PATH}/listMedia`, { projectId, ...filters });
}

export function adoptComicDramaMedia(projectId: string, expectedRevision: number, mediaId: string) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/adoptMedia`, { projectId, expectedRevision, mediaId });
}

export function listComicDramaImpacts(projectId: string) {
    return serverGet<ComicDramaChangeImpact[]>(`${COMIC_DRAMA_PATH}/listImpacts?projectId=${encodeURIComponent(projectId)}`);
}

/** 确认处理上游变化；sourceType/sourceId 用于只关掉某一次上游变更产生的影响项。 */
export function confirmComicDramaUpdate(projectId: string, expectedRevision: number, scope: string, targetId: string | null, resolution: "keepOld" | "update", confirmed: boolean, source?: { sourceType: string; sourceId: string }) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/confirmUpdate`, { projectId, expectedRevision, scope, targetId, resolution, confirmed, sourceType: source?.sourceType ?? null, sourceId: source?.sourceId ?? null });
}

export function listComicDramaVoiceTracks(projectId: string, shotId?: string) {
    return serverPost<ComicDramaVoiceTrack[]>(`${COMIC_DRAMA_PATH}/listVoiceTracks`, { projectId, shotId });
}

export function saveComicDramaVoiceTrack(projectId: string, expectedRevision: number, voiceTrack: ComicDramaVoiceTrackInput) {
    return serverPost<ComicDramaVoiceTrack>(`${COMIC_DRAMA_PATH}/saveVoiceTrack`, { projectId, expectedRevision, voiceTrack });
}

export function listComicDramaTimelineTexts(projectId: string) {
    return serverPost<ComicDramaTimelineText[]>(`${COMIC_DRAMA_PATH}/listTimelineTexts`, { projectId });
}

export function saveComicDramaTimelineText(projectId: string, expectedRevision: number, timelineText: ComicDramaTimelineTextInput) {
    return serverPost<ComicDramaTimelineText>(`${COMIC_DRAMA_PATH}/saveTimelineText`, { projectId, expectedRevision, timelineText });
}

export function reorderComicDramaTimelineTexts(projectId: string, expectedRevision: number, timelineTexts: ComicDramaTimelineTextInput[]) {
    return serverPost<ComicDramaTimelineText[]>(`${COMIC_DRAMA_PATH}/reorderTimelineTexts`, { projectId, expectedRevision, timelineTexts });
}

export function deleteComicDramaTimelineText(projectId: string, expectedRevision: number, timelineTextId: string) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/deleteTimelineText`, { projectId, expectedRevision, timelineTextId });
}

export function deleteComicDramaTextTrack(projectId: string, expectedRevision: number, trackNumber: number) {
    return serverPost<ComicDramaMutationResult>(`${COMIC_DRAMA_PATH}/deleteTextTrack`, { projectId, expectedRevision, trackNumber });
}

/** 从分镜对白与画面花字同步生成时间轴字幕与花字片段。 */
export function syncComicDramaTimelineSubtitles(input: {
    projectId: string;
    episodeId?: string | null;
    overwriteAuto?: boolean;
    shotDurationMsMap?: Record<string, number>;
}) {
    return serverPost<ComicDramaSyncTimelineSubtitlesResult>(`${COMIC_DRAMA_PATH}/syncTimelineSubtitles`, input);
}

export function listComicDramaBatchTasks(projectId: string) {
    return serverGet<ComicDramaBatchTask[]>(`${COMIC_DRAMA_PATH}/listBatchTasks?projectId=${encodeURIComponent(projectId)}`);
}

export function createComicDramaBatchTask(input: { projectId: string; expectedRevision: number; scope: string; targetIds: string[]; taskType: string; model: string; settings: Record<string, unknown>; confirmed: true }) {
    void requestBrowserNotificationPermission({ automatic: true });
    return serverPost<ComicDramaBatchTask>(`${COMIC_DRAMA_PATH}/createBatchTask`, input);
}

export function listComicDramaCanvasBindings(projectId: string) {
    return serverGet<ComicDramaCanvasBinding[]>(`${COMIC_DRAMA_PATH}/listCanvasBindings?projectId=${encodeURIComponent(projectId)}`);
}

export function bindComicDramaCanvas(input: { projectId: string; expectedRevision: number; canvasProjectId: string; entityType: string; entityId: string; nodeId: string }) {
    return serverPost<ComicDramaCanvasBinding>(`${COMIC_DRAMA_PATH}/bindCanvas`, input);
}

/** 查询漫剧工作台制片助手历史对话。 */
export function getComicDramaAgentHistory(projectId: string) {
    return serverPost<ComicDramaAgentHistoryResponse>(`${COMIC_DRAMA_PATH}/agent/getHistory`, { projectId });
}

/** 发送漫剧制片助手消息（改镜头/提示词直接落库生效，扣费动作返回建议卡片）。 */
export function chatComicDramaAgent(input: {
    projectId: string;
    episodeId?: string;
    selectedShotId?: string;
    mentionedShotIds?: string[];
    message: string;
    model?: string;
    skillIds?: number[];
}) {
    return serverPost<ComicDramaAgentChatResponse>(`${COMIC_DRAMA_PATH}/agent/chat`, input);
}

/** 启动漫剧制片助手流式 ReAct 对话。 */
export function chatComicDramaAgentStream(input: {
    projectId: string;
    episodeId?: string;
    selectedShotId?: string;
    mentionedShotIds?: string[];
    message: string;
    model?: string;
    skillIds?: number[];
}) {
    return serverPost<{ sessionId: string; requestId: string; status: string }>(`${COMIC_DRAMA_PATH}/agent/chatStream`, input);
}

/** 提交漫剧制片助手 ask_user_questions 回答，从断点恢复继续。 */
export function submitComicDramaQuestionAnswers(input: {
    projectId: string;
    sessionId: string;
    callId: string;
    skipped?: boolean;
    answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>;
    episodeId?: string;
    selectedShotId?: string;
    mentionedShotIds?: string[];
    model?: string;
    skillIds?: number[];
}) {
    return serverPost<{ sessionId: string; requestId: string; status: string }>(`${COMIC_DRAMA_PATH}/agent/submitQuestionAnswers`, input);
}

/** 取消正在执行的漫剧制片助手流式对话。 */
export function cancelComicDramaAgentChat(projectId: string, sessionId: string) {
    return serverPost<void>(`${COMIC_DRAMA_PATH}/agent/cancelChat`, { projectId, sessionId });
}

/** 追加一条前端产生的漫剧制片助手对话记录（如确认卡片、缺项引导、任务结果）。 */
export function appendComicDramaAgentMessage(input: {
    projectId: string;
    role: "user" | "assistant";
    text: string;
    meta?: string;
}) {
    return serverPost<void>(`${COMIC_DRAMA_PATH}/agent/appendMessage`, input);
}

/** 重置当前项目的制片助手会话。 */
export function resetComicDramaAgentSession(projectId: string) {
    return serverPost<ComicDramaAgentHistoryResponse>(`${COMIC_DRAMA_PATH}/agent/resetSession`, { projectId });
}

/** 查询指定分集最近一次一键出集流水线状态。 */
export function getLatestComicDramaPipeline(projectId: string, episodeId?: string) {
    return serverPost<ComicDramaEpisodePipeline>(`${COMIC_DRAMA_PATH}/pipeline/getLatest`, {
        projectId,
        episodeId: episodeId && episodeId !== "all" ? episodeId : null,
    });
}

/** 查询项目最近的一键出集流水线列表（用于单次轮询同步所有运行中流水线）。 */
export function listComicDramaPipelines(projectId: string) {
    return serverPost<ComicDramaEpisodePipeline[]>(`${COMIC_DRAMA_PATH}/pipeline/list`, { projectId });
}

/** 启动单集一键出集流水线。 */
export function startComicDramaPipeline(input: {
    projectId: string;
    episodeId?: string | null;
    executionMode: "review" | "auto";
    includeSplit: boolean;
    includeAssets: boolean;
    includePrompts: boolean;
    includeVideos: boolean;
    includeExport: boolean;
    textModel?: string;
    imageModel?: string;
    videoModel?: string;
    shotDuration?: ComicDramaShotDurationLevel;
    rhythm?: string;
    videoSize?: string;
    videoResolution?: string;
    confirmed: true;
    suggestionKey?: string;
}) {
    return serverPost<ComicDramaEpisodePipeline>(`${COMIC_DRAMA_PATH}/pipeline/start`, input);
}

/** 在关键节点停顿确认后继续执行一键出集流水线（视频确认阶段支持传入所选模型与参数）。 */
export function resumeComicDramaPipeline(
    projectId: string,
    pipelineId: string,
    options?: {
        videoModel?: string;
        videoSize?: string;
        videoResolution?: string;
        generateAudio?: boolean;
        targetShotIds?: string[];
    },
) {
    return serverPost<ComicDramaEpisodePipeline>(`${COMIC_DRAMA_PATH}/pipeline/resume`, {
        projectId,
        pipelineId,
        ...(options || {}),
    });
}

/** 取消正在运行或等待确认的一键出集流水线。 */
export function cancelComicDramaPipeline(projectId: string, pipelineId: string) {
    return serverPost<ComicDramaEpisodePipeline>(`${COMIC_DRAMA_PATH}/pipeline/cancel`, { projectId, pipelineId });
}

/** 读取漫剧媒体结果里的首个媒体地址：图片任务结果为 { items: [{ url }] }，视频任务结果为 { item: { url } }。 */
export function readComicDramaMediaUrl(resultData: Record<string, unknown>): string {
    const items = Array.isArray(resultData.items) ? (resultData.items as Record<string, unknown>[]) : [];
    const candidate = resultData.item && typeof resultData.item === "object"
        ? resultData.item as Record<string, unknown>
        : items[0];
    const url = candidate?.url;
    return typeof url === "string" ? url : "";
}

/** 读取漫剧媒体结果里的首个媒体来源，供下载时优先走存储键。 */
export function readComicDramaMediaSource(resultData: Record<string, unknown>) {
    const items = Array.isArray(resultData.items) ? (resultData.items as Record<string, unknown>[]) : [];
    const candidate = resultData.item && typeof resultData.item === "object"
        ? resultData.item as Record<string, unknown>
        : items[0];
    return {
        url: typeof candidate?.url === "string" ? candidate.url : "",
        storageKey: typeof candidate?.storageKey === "string" ? candidate.storageKey : undefined,
        mimeType: typeof candidate?.mimeType === "string" ? candidate.mimeType : undefined,
    };
}

/** 将通用 AI 任务结果转成媒体来源，供工作台轮询完成后落库。 */
export function readComicDramaTaskMedia(task: ServerAiTask) {
    const result = task.resultData && typeof task.resultData === "object" ? task.resultData as Record<string, unknown> : {};
    const item = result.item && typeof result.item === "object" ? result.item as Record<string, unknown> : Array.isArray(result.items) && result.items[0] && typeof result.items[0] === "object" ? result.items[0] as Record<string, unknown> : {};
    return {
        source: typeof item.url === "string" ? item.url : "",
        storageKey: typeof item.storageKey === "string" ? item.storageKey : undefined,
        mimeType: typeof item.mimeType === "string" ? item.mimeType : undefined,
    };
}
