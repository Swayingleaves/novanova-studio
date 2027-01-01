import { useTeamStore } from "@/features/team/stores/use-team-store";
import { requestBrowserNotificationPermission } from "@/features/ai-task/lib/task-completion-notification";

import { currentWebsiteLocale } from "@/features/locale/translate";
import { getAuthToken } from "@/features/auth/stores/use-user-store";
import { serverBaseUrl, serverGet, serverPost } from "@/services/api/server-request";
import type { ServerSystemMessage } from "@/services/api/server-ai-task";
import type { SkillOption } from "@/services/api/server-content";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type { MidjourneyImageParams } from "@/features/generation/lib/evolink-midjourney";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";

export type AgentAttachment = {
    url: string;
    type: string;
    name: string;
    storageKey?: string;
    /** 工作流内媒体业务角色，由服务端按顺序解释。 */
    role?: string;
};

export type CreationSettings = {
    model?: string;
    size?: string;
    resolution?: string;
    quality?: string;
    count?: number;
    midjourney?: MidjourneyImageParams;
    seconds?: string;
    watermark?: boolean;
    /** 是否生成声音，只在能开关声音的视频模型上带。 */
    generateAudio?: boolean;
    generationStyleIds?: number[];
    generationStyleSnapshots?: GenerationStyleSnapshot[];
    generationStyleIdsByType?: { image?: number[]; video?: number[] };
    /** 视频生成模式，作为服务端 Agent 执行任务时不可被模型改写的约束。 */
    videoGenerationMode?: VideoGenerationMode;
    /** 画布 Agent 执行视频任务时固定使用的视频模型。 */
    videoModel?: string;
    /** 视频工作流图片阶段固定使用的图片模型。 */
    imageModel?: string;
    /** 视频工作流图片阶段宽高比。 */
    imageSize?: string;
    /** 视频工作流图片阶段清晰度。 */
    imageResolution?: string;
    /** 视频工作流图片阶段画质。 */
    imageQuality?: string;
    /** 画布对话与Agent使用的文本模型编码（channelId::modelName）。 */
    textModel?: string;
    /** 设定图生成时锁定的目标图片节点。 */
    settingGraphNodeId?: string;
    /** 设定图技能快照，供历史节点复现流程。 */
    settingGraphSkillSnapshot?: { id: number; name: string; targetType: "canvasSettingGraph"; systemPrompt: string; aspectRatio?: string };
};

export type GenerationStyleSnapshot = {
    id: number;
    name: string;
    generationType: "image" | "video";
    stylePrompt: string;
};

export type AgentAction = {
    type: "navigate" | "choice";
    label: string;
    labelMessage?: ServerSystemMessage | null;
    href?: string;
    initialPrompt?: string;
    /** type=choice 时的可点击选项，点击后其 value 作为用户消息发送；multiple=true 时整组支持多选（勾选多个后提交，value 用顿号拼接）；action=upload_image 时点击直接触发页面参考图上传、不发送消息 */
    options?: { label: string; value: string; multiple?: boolean; action?: string }[];
};

export interface AgentChatParams {
    sessionId?: string;
    entrySource: "imagePage" | "videoPage" | "canvas";
    message: string;
    /** 对话模式：agent 由主 Agent 规划优化，chat 跳过规划直接生成。 */
    mode?: "agent" | "chat";
    /** 审批模式：auto 自动执行，manual 高成本操作前等待用户确认。 */
    approvalMode?: "auto" | "manual";
    /** 当前选中视频模型的实际能力区间（最小时长、最大时长、支持画幅）。 */
    videoModelCapabilities?: {
        minDurationSeconds?: number;
        maxDurationSeconds?: number;
        supportedAspectRatios?: string[];
    };
    canvasSnapshot?: Record<string, unknown>;
    references?: { title: string; text: string }[];
    attachments?: AgentAttachment[];
    history?: AgentChatHistoryMessage[];
    creationSettings?: CreationSettings;
    /** 选中技能ID（兼容单选，可为空） */
    skillId?: string;
    /** 选中技能ID列表（支持 1 个主流程 + 多个规则技能叠加，显式传空数组会清空会话绑定） */
    skillIds?: string[];
    /** 画布设定图生成目标节点ID。 */
    settingGraphNodeId?: string;
    /** 画布设定图技能快照。 */
    settingGraphSkillSnapshot?: { id: number; name: string; targetType: "canvasSettingGraph"; systemPrompt: string; aspectRatio?: string };
}

export type AgentChatHistoryMessage = {
    role: "user" | "assistant";
    text: string;
};

export interface AgentToolResultParams {
    sessionId: string;
    requestId: string;
    callId: string;
    result: { ok: boolean; message: string; data?: Record<string, unknown> };
}

export interface AgentEvent {
    type: string;
    sessionId: string;
    requestId?: string;
    callId?: string;
    name?: string;
    arguments?: Record<string, unknown>;
    delta?: string;
    messageId?: string;
    text?: string;
    errorMessage?: string;
    systemMessage?: ServerSystemMessage | null;
    thoughtId?: string;
    thoughtDelta?: string;
    thoughtDurationMs?: number;
    resultOk?: boolean;
    resultMessage?: string;
    resultData?: Record<string, unknown>;
    progress?: number;
    taskId?: string;
    status?: string;
    action?: AgentAction;
    tokenUsage?: TokenUsageSummary | null;
}

export type AgentTimelineItemKind = "thinking" | "tool-batch" | "doc-artifact" | "ask-user" | "plan" | "text";

export type AgentTimelineItem = {
    id: string;
    roundId?: string;
    kind: AgentTimelineItemKind;
    status: string;
    title?: string;
    text?: string;
    durationMs?: number;
    data?: Record<string, unknown>;
    tools?: Array<{ callId: string; name: string; status: string }>;
    createdAt?: number;
};

export type AgentWorkspaceDoc = {
    id?: number;
    sessionId: string;
    docKey: string;
    title: string;
    docType: string;
    content: string;
    canvasNodeId?: string;
    byteSize: number;
    lineCount: number;
    version: number;
};

export type AgentQuestionOption = {
    label: string;
    value: string;
    description?: string;
    recommended?: boolean;
    /** 可选内置动作：ask_user_upload_image / ask_user_upload_video / ask_user_model_config */
    action?: string;
};

export type AgentQuestionItem = {
    id: string;
    question: string;
    multiple?: boolean;
    allowCustom?: boolean;
    options: AgentQuestionOption[];
};

export type SuspendedQuestionPayload = {
    requestId?: string;
    callId: string;
    questions: AgentQuestionItem[];
    tokenUsage?: TokenUsageSummary | null;
};

export type AgentRequestStatus = "queued" | "running" | "waiting_user" | "success" | "failed" | "canceled" | "interrupted";

/** 发起对话，复用统一请求入口绑定当前团队及认证。 */
export function agentChat(params: AgentChatParams) {
    if (params.entrySource === "imagePage" || params.entrySource === "videoPage" || params.entrySource === "canvas") {
        void requestBrowserNotificationPermission({ automatic: true });
    }
    return serverPost<{ sessionId: string; requestId: string; status: AgentRequestStatus }>("/ai/agent/chat", params);
}

/** 停止当前空间中的请求及其关联任务。 */
export async function cancelAgentChat(sessionId: string, requestId: string, forfeitSubmittedGeneration = false): Promise<void> {
    await serverPost("/ai/agent/cancelChat", { sessionId, requestId, forfeitSubmittedGeneration });
}

/** 查询会话已绑定的可用技能列表。 */
export function getAgentSessionSkills(sessionId: string) {
    return serverGet<SkillOption[]>(`/ai/agent/getSessionSkills?sessionId=${encodeURIComponent(sessionId)}`);
}

/** 同步更新会话绑定的技能列表。 */
export function updateAgentSessionSkills(params: {
    sessionId: string;
    entrySource?: "imagePage" | "videoPage" | "canvas";
    skillIds: number[];
}) {
    return serverPost<number[]>("/ai/agent/updateSessionSkills", params);
}

/** 查询当前空间中的主Agent请求状态。 */
export function agentRequestStatus(requestId: string) {
    return serverGet<{ status: AgentRequestStatus; message: string }>(`/ai/agent/requestStatus?requestId=${encodeURIComponent(requestId)}`);
}

/** 查询当前空间、当前入口仍在执行的请求。 */
export function agentActiveRequest(entrySource: string) {
    return serverGet<{ requestId: string; sessionId: string; status: AgentRequestStatus; message: string; projectId: string } | null>(`/ai/agent/activeRequest?entrySource=${encodeURIComponent(entrySource)}`);
}

/** 页面刷新后重放当前空间中尚未执行的工具调用。 */
export function agentReplayPendingTools(params: { sessionId: string; requestId: string; activeToolCallIds: string[] }) {
    return serverPost<number>("/ai/agent/replayPendingTools", params);
}

/** EventSource通过查询参数显式传递团队，服务端验证成员关系。 */
export function agentSubscribeEvents(): EventSource {
    const token = getAuthToken();
    return new EventSource(`${serverBaseUrl()}/ai/agent/events?locale=${currentWebsiteLocale()}&teamId=${useTeamStore.getState().team?.id || 0}${token ? `&token=${encodeURIComponent(token)}` : ""}`);
}

/** 回传工具结果，同样验证原会话属于当前空间。 */
export async function agentSubmitToolResult(params: AgentToolResultParams): Promise<void> {
    await serverPost("/ai/agent/tool-result", params);
}

/** 后端运行中对话回合实时快照（供切页返回恢复思考流、工具批次与流式正文）。 */
export type AgentActiveTurnSnapshot = {
    requestId: string;
    status: string;
    assistantMessageId?: string | null;
    liveTimeline?: AgentTimelineItem[];
    streamingText?: string;
    draftIds?: string[];
};

/** 获取画布长程会话状态（时间线、工作区文档与挂起多步提问卡片）。 */
export function getCanvasAgentState(sessionId: string) {
    return serverGet<{
        timeline: AgentTimelineItem[];
        workspaceDocs: AgentWorkspaceDoc[];
        suspendedQuestion: SuspendedQuestionPayload | null;
        activeTurn?: AgentActiveTurnSnapshot | null;
    }>(`/ai/agent/getCanvasAgentState?sessionId=${encodeURIComponent(sessionId)}`);
}

/** 获取通用 Agent 会话状态（时间线与挂起多步提问卡片，不自动新建会话）。 */
export function getAgentSessionState(sessionId: string) {
    return serverGet<{
        timeline: AgentTimelineItem[];
        workspaceDocs: AgentWorkspaceDoc[];
        suspendedQuestion: SuspendedQuestionPayload | null;
        activeTurn?: AgentActiveTurnSnapshot | null;
    }>(`/ai/agent/getSessionState?sessionId=${encodeURIComponent(sessionId)}`);
}

/** 提交 ask_user_questions 多步提问回答，从挂起断点恢复继续执行。 */
export function submitAgentQuestionAnswers(params: {
    sessionId: string;
    callId: string;
    skipped?: boolean;
    answers: Array<{ questionId: string; selectedValues: string[]; customText?: string }>;
    attachments?: AgentAttachment[];
    canvasSnapshot?: Record<string, unknown>;
    creationSettings?: CreationSettings;
    approvalMode?: "auto" | "manual";
    skillId?: string;
    skillIds?: string[];
    entrySource?: "imagePage" | "videoPage" | "canvas";
}) {
    return serverPost<{ sessionId: string; requestId: string; status: AgentRequestStatus }>("/ai/agent/submitQuestionAnswers", params);
}
