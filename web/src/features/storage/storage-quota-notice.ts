import Decimal from "decimal.js";
import { create } from "zustand";
import type { StorageCapacity } from "@/services/api/storage";

/** 视频任务低容量提醒阈值（十进制 150 MB，与后端 1 G = 1,000,000,000 字节口径一致）。 */
export const VIDEO_LOW_STORAGE_THRESHOLD_BYTES = 150_000_000;
/** 图片/音频任务低容量提醒阈值（十进制 10 MB）。 */
export const MEDIA_LOW_STORAGE_THRESHOLD_BYTES = 10_000_000;
/** 批量提交时同级别提示的去重冷却时间（毫秒）。 */
export const SUBMIT_WARNING_COOLDOWN_MS = 30_000;
/** 已提醒任务 ID 最大缓存条数。 */
const NOTIFIED_TASK_MAX_ENTRIES = 200;

export type StorageQuotaRiskLevel = "full" | "low";

export type StorageQuotaEvaluation = {
    level: StorageQuotaRiskLevel;
    availableBytes: string;
};

export type StorageQuotaNoticeKind = "submitFull" | "submitLow" | "resultQuota" | "resultFallback";

export type StorageQuotaNoticeEvent = {
    seq: number;
    kind: StorageQuotaNoticeKind;
    taskType: string;
    availableBytes?: string;
    taskId?: string;
};

export type TemporaryMediaCheckInput = {
    url?: string | null;
    objectStorage?: { key?: string | null; url?: string | null } | null;
    temporaryStorage?: boolean | null;
};

export type TemporaryTaskResultSummary = {
    hasTemporary: boolean;
    quotaExceeded: boolean;
};

type StorageQuotaNoticeState = {
    scope: string;
    capacity: StorageCapacity | null;
    expansionModalOpen: boolean;
    notice: StorageQuotaNoticeEvent | null;
    seq: number;
    setScope: (scope: string) => void;
    setCapacity: (capacity: StorageCapacity | null) => void;
    openExpansionModal: () => void;
    closeExpansionModal: () => void;
    clearNotice: () => void;
    emitNotice: (event: Omit<StorageQuotaNoticeEvent, "seq">) => void;
};

const lastSubmitWarningAt = new Map<StorageQuotaRiskLevel, number>();
const notifiedTaskIds = new Set<string>();

/** 清理内存去重状态，供账号/团队切换与单元测试复用。 */
export function resetStorageQuotaNoticeState() {
    lastSubmitWarningAt.clear();
    notifiedTaskIds.clear();
}

/**
 * 判断媒体项是否为未保存到云存储的临时外链。
 * <p>
 * 已存在对象存储 key 或 url 时一律返回 false，确保扩容后手动转存到云存储的文件自动取消临时标记。
 */
export function isTemporaryMediaItem(media: TemporaryMediaCheckInput | null | undefined): boolean {
    if (!media) return false;
    const objectStorageKey = typeof media.objectStorage?.key === "string" ? media.objectStorage.key.trim() : "";
    const objectStorageUrl = typeof media.objectStorage?.url === "string" ? media.objectStorage.url.trim() : "";
    if (objectStorageKey || objectStorageUrl) return false;
    if (media.temporaryStorage === true) return true;
    const url = typeof media.url === "string" ? media.url.trim() : "";
    return /^https?:\/\//i.test(url);
}

/** 根据最新容量快照评估提交指定类型 AI 任务时的存储风险。 */
export function evaluateStorageQuotaForTask(
    capacity: StorageCapacity | null | undefined,
    taskType: string,
): StorageQuotaEvaluation | null {
    if (!capacity || taskType === "text") return null;
    const total = safeDecimal(capacity.totalBytes);
    if (!total || total.lte(0)) return null;
    const used = safeDecimal(capacity.usedBytes) ?? new Decimal(0);
    const reserved = safeDecimal(capacity.reservedBytes) ?? new Decimal(0);
    const available = Decimal.max(0, total.minus(used).minus(reserved));
    if (available.lte(0)) {
        return { level: "full", availableBytes: "0" };
    }
    const threshold = taskType === "video" ? VIDEO_LOW_STORAGE_THRESHOLD_BYTES : MEDIA_LOW_STORAGE_THRESHOLD_BYTES;
    if (available.lt(threshold)) {
        return { level: "low", availableBytes: available.toFixed(0) };
    }
    return null;
}

/** 检查已成功的 AI 任务结果中是否包含未保存到云存储的临时外链。 */
export function inspectTaskTemporaryMedia(task: {
    id: string;
    taskType?: string;
    status?: string;
    resultData?: unknown;
}): TemporaryTaskResultSummary {
    if (task.status !== "success" || task.taskType === "text") {
        return { hasTemporary: false, quotaExceeded: false };
    }
    const items = extractResultMediaItems(task.resultData);
    let hasTemporary = false;
    let quotaExceeded = false;
    for (const item of items) {
        if (!isTemporaryMediaItem(item)) continue;
        hasTemporary = true;
        if (item.storageQuotaExceeded === true) {
            quotaExceeded = true;
        }
    }
    return { hasTemporary, quotaExceeded };
}

function safeDecimal(raw: string | number | null | undefined): Decimal | null {
    if (raw === null || raw === undefined || raw === "") return null;
    try {
        const value = new Decimal(raw);
        return value.isFinite() ? value : null;
    } catch {
        return null;
    }
}

type RawMediaCandidate = TemporaryMediaCheckInput & { storageQuotaExceeded?: boolean | null };

function extractResultMediaItems(resultData: unknown): RawMediaCandidate[] {
    if (!resultData || typeof resultData !== "object") return [];
    const record = resultData as { item?: unknown; items?: unknown };
    const candidates: RawMediaCandidate[] = [];
    if (record.item && typeof record.item === "object") {
        candidates.push(record.item as RawMediaCandidate);
    }
    if (Array.isArray(record.items)) {
        for (const entry of record.items) {
            if (entry && typeof entry === "object") {
                candidates.push(entry as RawMediaCandidate);
            }
        }
    }
    return candidates;
}

function markTaskNotified(taskId: string) {
    if (notifiedTaskIds.has(taskId)) return false;
    notifiedTaskIds.add(taskId);
    if (notifiedTaskIds.size > NOTIFIED_TASK_MAX_ENTRIES) {
        const oldest = notifiedTaskIds.values().next().value;
        if (oldest !== undefined) notifiedTaskIds.delete(oldest);
    }
    return true;
}

export const useStorageQuotaNoticeStore = create<StorageQuotaNoticeState>()((set) => ({
    scope: "",
    capacity: null,
    expansionModalOpen: false,
    notice: null,
    seq: 0,
    setScope: (scope) =>
        set((state) => {
            if (state.scope === scope) return state;
            resetStorageQuotaNoticeState();
            return { scope, capacity: null, expansionModalOpen: false, notice: null };
        }),
    setCapacity: (capacity) => set({ capacity }),
    openExpansionModal: () => set({ expansionModalOpen: true }),
    closeExpansionModal: () => set({ expansionModalOpen: false }),
    clearNotice: () => set({ notice: null }),
    emitNotice: (event) =>
        set((state) => {
            const nextSeq = state.seq + 1;
            return { seq: nextSeq, notice: { ...event, seq: nextSeq } };
        }),
}));

/**
 * 提交 AI 生成任务前检测云存储容量，若已满或偏低则触发非阻塞提醒（同级别 30 秒去重）。
 */
export function warnStorageBeforeGeneration(taskType: string, now = Date.now()): void {
    const state = useStorageQuotaNoticeStore.getState();
    const evaluation = evaluateStorageQuotaForTask(state.capacity, taskType);
    if (!evaluation) return;
    const previous = lastSubmitWarningAt.get(evaluation.level);
    if (previous !== undefined && now - previous < SUBMIT_WARNING_COOLDOWN_MS) return;
    lastSubmitWarningAt.set(evaluation.level, now);
    state.emitNotice({
        kind: evaluation.level === "full" ? "submitFull" : "submitLow",
        taskType,
        availableBytes: evaluation.availableBytes,
    });
}

/**
 * AI 任务完成（SSE 推送 success）后检查是否含有临时外链结果，按 task.id 去重提醒用户尽快下载。
 */
export function notifyTemporaryStorageTaskResult(task: {
    id: string;
    taskType?: string;
    status?: string;
    resultData?: unknown;
}): void {
    if (!task.id) return;
    const summary = inspectTaskTemporaryMedia(task);
    if (!summary.hasTemporary) return;
    if (!markTaskNotified(task.id)) return;
    useStorageQuotaNoticeStore.getState().emitNotice({
        kind: summary.quotaExceeded ? "resultQuota" : "resultFallback",
        taskType: task.taskType || "media",
        taskId: task.id,
    });
}
