"use client";

import { creditAmount } from "@/shared/lib/credit-amounts";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { notifyInsufficientCredits, useInsufficientCreditsStore } from "@/features/credits/insufficient-credits";
import { requestBrowserNotificationPermission } from "@/features/ai-task/lib/task-completion-notification";
import { warnStorageBeforeGeneration } from "@/features/storage/storage-quota-notice";
import { translateMessage as translate } from "@/features/locale/translate";
import { currentWebsiteLocale } from "@/features/locale/translate";
import { useLanguageStore } from "@/features/locale/language-store";
import { getAuthToken } from "@/features/auth/stores/use-user-store";
import type { VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type { GenerationStyleSnapshot } from "@/services/api/server-content";
import { readOptionalText, ServerApiError, serverBaseUrl, serverGet, serverPost } from "@/services/api/server-request";

export type ServerAiTaskType = "image" | "video" | "text";

/** 任务响应和创建请求使用的类型。音频不进入积分筛选里的图片/视频类型。 */
export type ServerGenerationTaskType = ServerAiTaskType | "audio";

export type ServerAiTaskStatus = "pending" | "running" | "success" | "failed" | "canceled";

export type ServerGenerationSource = "ecommerce" | "viralClone" | "imagePage" | "videoPage" | "canvas" | "storyboard" | "script" | "comicDrama" | "drama" | "mcpPlugin";

export type ServerRuntimeConfig = {
    aiTaskPollingIntervalSeconds: number;
};

/** 服务端系统消息描述，插值参数可以包含嵌套系统消息或原始业务值。 */
export type ServerSystemMessage = {
    key: string;
    arguments: unknown[];
};

export type ServerAiTaskMediaReference = {
    id?: string;
    name?: string;
    mimeType?: string;
    storageKey?: string;
    url?: string;
    role?: string;
    trimStartMs?: number;
    trimEndMs?: number;
};

export type ServerAiTask = {
    id: string;
    taskType: ServerGenerationTaskType;
    model: string;
    provider: string;
    status: ServerAiTaskStatus;
    progress: number;
    providerRequestSent?: boolean;
    canRequery?: boolean;
    requestData: unknown;
    resultData?: unknown;
    errorMessage?: string;
    systemMessage?: ServerSystemMessage | null;
    startedAt?: string;
    completedAt?: string;
    createdAt: string;
    updatedAt: string;
};

export type AiTaskErrorDetails = {
    messageKey?: string;
    source: string;
    category: string;
    stage: string;
    httpStatus?: number;
    code?: string;
    type?: string;
    parameter?: string;
    message: string;
    requestAccepted: boolean | null;
    safeToRetry: boolean;
};

export class AiTaskFailureError extends Error {
    readonly details: AiTaskErrorDetails;

    constructor(message: string, details: AiTaskErrorDetails) {
        super(message);
        this.name = "AiTaskFailureError";
        this.details = details;
    }
}

export type ServerAiTaskCreateInput = {
    taskType: ServerGenerationTaskType;
    prompt: string;
    model?: string;
    parameters?: Record<string, unknown>;
    references?: ServerAiTaskMediaReference[];
    audioReferences?: ServerAiTaskMediaReference[];
    videoReferences?: ServerAiTaskMediaReference[];
    generationSource?: ServerGenerationSource;
    generationStyleIds?: number[];
    generationStyleSnapshots?: GenerationStyleSnapshot[];
    videoGenerationMode?: VideoGenerationMode;
};

export type ServerVideoWorkflowStageQuote = {
    role: string;
    displayName: string;
    taskType: "image" | "video" | string;
    model?: string | null;
    taskCount: number;
    /** 阶段定价失败（报价整体不可用）时为 null，仅保留阶段骨架供前端识别工作流构成。 */
    credits?: CreditAmount | null;
    videoGenerationMode?: VideoGenerationMode | string | null;
};

export type ServerVideoWorkflowQuote = {
    available: boolean;
    workflowType?: string;
    stages: ServerVideoWorkflowStageQuote[];
    credits?: CreditAmount | null;
    reason?: string;
    requiredCapabilities: string[];
};

export type PromptOptimizationType = "image" | "video";

export function createAiTask(input: ServerAiTaskCreateInput) {
    if (input.taskType === "image" || input.taskType === "video") {
        void requestBrowserNotificationPermission({ automatic: true });
    }
    warnStorageBeforeGeneration(input.taskType);
    return serverPost<ServerAiTask>("/ai/task/createTask", input);
}

export function quoteVideoWorkflow(input: { workflowType: string; model: string; imageModel: string; resolution: string; seconds: string; size?: string; stage?: "image" | "video" }) {
    return serverPost<ServerVideoWorkflowQuote>("/ai/video/workflowQuote", input);
}

export function createPromptOptimizationTask(input: { generationType: PromptOptimizationType; prompt: string; generationStyleIds?: number[] }) {
    return serverPost<ServerAiTask>("/ai/prompt/optimizePrompt", input);
}

export async function listAiTasks(statuses?: ServerAiTaskStatus[]) {
    const query = statuses?.length ? `?status=${encodeURIComponent(statuses.join(","))}` : "";
    const data = await serverGet<{ tasks: ServerAiTask[] }>(`/ai/task/listTasks${query}`);
    return data.tasks || [];
}

export function getAiTaskInfo(taskId: string) {
    return serverGet<ServerAiTask>(`/ai/task/getTaskInfo?taskId=${encodeURIComponent(taskId)}`);
}

let runtimeConfigPromise: Promise<ServerRuntimeConfig> | null = null;

/** 丢弃运行时配置缓存，下次读取重新请求。 */
export function resetRuntimeConfig() {
    runtimeConfigPromise = null;
}

/**
 * 读取服务端统一运行时配置。
 *
 * @return Promise<ServerRuntimeConfig> 服务端运行时配置
 */
export function getRuntimeConfig(): Promise<ServerRuntimeConfig> {
    if (!runtimeConfigPromise) {
        runtimeConfigPromise = serverGet<ServerRuntimeConfig>("/config/getRuntimeConfig", { auth: false }).catch((error) => {
            runtimeConfigPromise = null;
            throw error;
        });
    }
    return runtimeConfigPromise;
}

/**
 * 获取统一的AI异步任务状态轮询间隔毫秒数。
 *
 * @return Promise<number> 轮询间隔毫秒数
 */
export async function getAiTaskPollingIntervalMilliseconds(): Promise<number> {
    const seconds = (await getRuntimeConfig()).aiTaskPollingIntervalSeconds;
    if (!Number.isInteger(seconds) || seconds <= 0) {
        throw new Error(translate("common.invalidAITaskPollingInterval"));
    }
    return seconds * 1000;
}

const generationCancelForfeitTaskIds = new Set<string>();

/** 记录用户已确认放弃退款的任务，供等待中的中止路径沿用。 */
export function markGenerationCancelForfeit(taskIds: string[]) {
    taskIds.forEach((taskId) => generationCancelForfeitTaskIds.add(taskId));
}

/** 继续查询已失败、但保存了供应商任务号的任务，不重新提交生成。 */
export function requeryAiTask(taskId: string) {
    return serverPost<ServerAiTask>("/ai/task/requeryTask", { taskId });
}

export function cancelAiTask(taskId: string, options: { forfeitRefund?: boolean } = {}) {
    return serverPost<ServerAiTask>("/ai/task/cancelTask", { taskId, forfeitRefund: options.forfeitRefund === true });
}

/** 生成请求已经发往供应商，普通取消会被服务端拒绝。 */
export function isProviderRequestAlreadySentError(error: unknown) {
    return error instanceof ServerApiError && error.messageKey === "business.providerRequestAlreadySentCannotCancel";
}

function cancelAiTaskForWait(taskId: string) {
    const forfeitRefund = generationCancelForfeitTaskIds.has(taskId);
    generationCancelForfeitTaskIds.delete(taskId);
    return cancelAiTask(taskId, { forfeitRefund });
}

export async function waitAiTask(taskId: string, options: { signal?: AbortSignal; onProgress?: (task: ServerAiTask) => void } = {}) {
    const creditPromptScope = useInsufficientCreditsStore.getState().scope;
    if (options.signal?.aborted) {
        void cancelAiTaskForWait(taskId).catch(() => {});
        throw new DOMException("Aborted", "AbortError");
    }
    const initial = await getAiTaskInfo(taskId);
    if (options.signal?.aborted) {
        void cancelAiTaskForWait(taskId).catch(() => {});
        throw new DOMException("Aborted", "AbortError");
    }
    if (isFinalAiTaskStatus(initial.status)) return completedAiTask(initial, creditPromptScope);
    const pollingIntervalMilliseconds = await getAiTaskPollingIntervalMilliseconds();
    return new Promise<ServerAiTask>((resolve, reject) => {
        let settled = false;
        const cleanupFns: Array<() => void> = [];
        const finish = (callback: () => void) => {
            if (settled) return;
            settled = true;
            cleanupFns.forEach((cleanup) => cleanup());
            callback();
        };
        const onTask = (task: ServerAiTask) => {
            if (task.id !== taskId) return;
            if (!isFinalAiTaskStatus(task.status)) {
                options.onProgress?.(task);
                return;
            }
            finish(() => {
                try {
                    resolve(completedAiTask(task, creditPromptScope));
                } catch (error) {
                    reject(error);
                }
            });
        };
        cleanupFns.push(subscribeAiTaskEvents(onTask));
        const pollTimer = window.setInterval(() => {
            void getAiTaskInfo(taskId)
                .then(onTask)
                .catch((error) => finish(() => reject(error)));
        }, pollingIntervalMilliseconds);
        cleanupFns.push(() => window.clearInterval(pollTimer));
        if (options.signal) {
            const onAbort = () => {
                void cancelAiTaskForWait(taskId).catch(() => {});
                finish(() => reject(new DOMException("Aborted", "AbortError")));
            };
            if (options.signal.aborted) {
                onAbort();
            } else {
                options.signal.addEventListener("abort", onAbort, { once: true });
                cleanupFns.push(() => options.signal?.removeEventListener("abort", onAbort));
            }
        }
    });
}

export function readAiTaskError(error: unknown): AiTaskErrorDetails {
    if (error instanceof AiTaskFailureError) return error.details;
    if (error instanceof DOMException && error.name === "AbortError") {
        return { source: "canvas", category: "canceled", stage: "frontend_tool", message: translate("common.generationStopped"), requestAccepted: true, safeToRetry: false };
    }
    return {
        messageKey: error instanceof ServerApiError ? (error.messageKey ?? undefined) : undefined,
        source: "canvas",
        category: "unknown",
        stage: "frontend_tool",
        message: error instanceof Error ? error.message : translate("common.generationFailed"),
        requestAccepted: true,
        safeToRetry: false,
    };
}

function completedAiTask(task: ServerAiTask, creditPromptScope: string): ServerAiTask {
    if (task.status === "success") return task;
    notifyInsufficientCredits(task.systemMessage?.key, task.errorMessage, `task:${task.id}`, creditPromptScope);
    const rawResult = task.resultData && typeof task.resultData === "object" ? (task.resultData as Record<string, unknown>) : undefined;
    const rawError = rawResult?.error && typeof rawResult.error === "object" ? (rawResult.error as Record<string, unknown>) : undefined;
    const message = task.errorMessage || readOptionalText(rawError?.message) || (task.status === "canceled" ? translate("common.taskCanceled") : translate("common.generationFailed"));
    throw new AiTaskFailureError(message, {
        messageKey: task.systemMessage?.key,
        source: readOptionalText(rawError?.source) || "task",
        category: readOptionalText(rawError?.category) || (task.status === "canceled" ? "canceled" : "unknown"),
        stage: readOptionalText(rawError?.stage) || "execution",
        httpStatus: typeof rawError?.httpStatus === "number" ? rawError.httpStatus : undefined,
        code: readOptionalText(rawError?.code),
        type: readOptionalText(rawError?.type),
        parameter: readOptionalText(rawError?.parameter),
        message,
        requestAccepted: rawError?.requestAccepted === true ? true : rawError?.requestAccepted === false ? false : null,
        safeToRetry: rawError?.safeToRetry === true,
    });
}

type AiTaskListener = (task: ServerAiTask) => void;

type AiTaskDeltaListener = (taskId: string, delta: string) => void;

type CreditBalanceListener = (creditBalance: CreditAmount) => void;

const aiTaskListeners = new Set<AiTaskListener>();

const aiTaskDeltaListeners = new Set<AiTaskDeltaListener>();

const creditBalanceListeners = new Set<CreditBalanceListener>();

let aiTaskEventSource: EventSource | null = null;

let aiTaskReconnectTimer: number | null = null;

export function subscribeAiTaskEvents(listener: AiTaskListener) {
    aiTaskListeners.add(listener);
    ensureAiTaskEventSource();
    return () => {
        aiTaskListeners.delete(listener);
        if (!hasAiTaskEventListeners()) closeAiTaskEventSource();
    };
}

export function subscribeAiTaskDeltas(listener: AiTaskDeltaListener) {
    aiTaskDeltaListeners.add(listener);
    ensureAiTaskEventSource();
    return () => {
        aiTaskDeltaListeners.delete(listener);
        if (!hasAiTaskEventListeners()) closeAiTaskEventSource();
    };
}

export function subscribeCreditBalanceEvents(listener: CreditBalanceListener) {
    creditBalanceListeners.add(listener);
    ensureAiTaskEventSource();
    return () => {
        creditBalanceListeners.delete(listener);
        if (!hasAiTaskEventListeners()) closeAiTaskEventSource();
    };
}

function ensureAiTaskEventSource() {
    if (aiTaskEventSource || typeof window === "undefined") return;
    const token = getAuthToken();
    if (!token) return;
    const source = new EventSource(`${serverBaseUrl()}/ai/task/subscribe?token=${encodeURIComponent(token)}&locale=${currentWebsiteLocale()}&teamId=${useTeamStore.getState().team?.id || 0}`);
    const creditPromptScope = useInsufficientCreditsStore.getState().scope;
    aiTaskEventSource = source;
    source.addEventListener("wallet-change", () => {
        void import("@/features/credits/refresh-wallets")
            .then((module) => module.refreshCreditWallets({ force: true }))
            .catch((error) => console.error("刷新积分钱包失败", error));
    });
    source.addEventListener("storage-change", () => {
        void Promise.all([
            import("@/features/storage/capacity-events").then((module) => module.notifyStorageCapacityChanged()),
            import("@/features/notification/stores/use-notification-store").then((module) => module.useNotificationStore.getState().loadNotifications({ force: true })),
        ]).catch((error) => console.error("刷新云存储状态失败", error));
    });
    source.addEventListener("task", (event) => {
        const payload = parseAiTaskEventData((event as MessageEvent).data);
        if (!payload.task) return;
        if (payload.task.status === "failed") notifyInsufficientCredits(payload.task.systemMessage?.key, payload.task.errorMessage, `task:${payload.task.id}`, creditPromptScope);
        aiTaskListeners.forEach((listener) => listener(payload.task as ServerAiTask));
    });
    source.addEventListener("text-delta", (event) => {
        const payload = parseAiTaskEventData((event as MessageEvent).data);
        if (!payload.task || typeof payload.delta !== "string") return;
        aiTaskDeltaListeners.forEach((listener) => listener(payload.task!.id, payload.delta as string));
    });
    source.addEventListener("credit-balance", (event) => {
        const payload = parseAiTaskEventData((event as MessageEvent).data);
        const creditBalance = payload.creditBalance;
        if (creditBalance === undefined || !creditAmount(creditBalance).isFinite() || creditAmount(creditBalance).isNegative()) return;
        creditBalanceListeners.forEach((listener) => listener(creditBalance));
    });
    source.onerror = () => {
        closeAiTaskEventSource();
        if (!hasAiTaskEventListeners()) return;
        aiTaskReconnectTimer = window.setTimeout(() => {
            aiTaskReconnectTimer = null;
            ensureAiTaskEventSource();
        }, 2000);
    };
}

function closeAiTaskEventSource() {
    if (aiTaskReconnectTimer) {
        window.clearTimeout(aiTaskReconnectTimer);
        aiTaskReconnectTimer = null;
    }
    aiTaskEventSource?.close();
    aiTaskEventSource = null;
}

function hasAiTaskEventListeners() {
    return Boolean(aiTaskListeners.size || aiTaskDeltaListeners.size || creditBalanceListeners.size);
}

function isFinalAiTaskStatus(status: ServerAiTaskStatus) {
    return status === "success" || status === "failed" || status === "canceled";
}

function parseAiTaskEventData(data: string): { task?: ServerAiTask; delta?: string; creditBalance?: CreditAmount } {
    const payload = JSON.parse(data) as { task?: ServerAiTask; delta?: string; creditBalance?: CreditAmount } | string;
    return typeof payload === "string" ? (JSON.parse(payload) as { task?: ServerAiTask; delta?: string; creditBalance?: CreditAmount }) : payload;
}

// 语言变化仅重建订阅，运行中的任务继续由现有轮询对账。
useLanguageStore.subscribe((state, previous) => {
    if (state.locale === previous.locale) return;
    closeAiTaskEventSource();
    if (hasAiTaskEventListeners()) ensureAiTaskEventSource();
});
