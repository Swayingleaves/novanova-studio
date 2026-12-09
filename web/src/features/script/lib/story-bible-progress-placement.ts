/**
 * 将后端返回的日期时间字符串解析为毫秒时间戳。
 * 兼容 Fastjson2 默认空白分隔（YYYY-MM-DD HH:mm:ss.SSS）与高精度纳秒/微秒 ISO-8601 字符串。
 */
export function parseStoryBibleTimestampMs(value: string | null | undefined): number | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const normalized = trimmed
        .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/, "$1T$2")
        .replace(/(\.\d{3})\d+/, "$1");
    const parsed = Date.parse(normalized);
    return Number.isFinite(parsed) ? parsed : null;
}

export type NovelJobMetaKey = "storyBibleJobId" | "wholeBookJobId" | "episodeBodiesJobId";

function readJobIdFromMeta(meta: string | null | undefined, metaKey: NovelJobMetaKey): string | null {
    if (typeof meta !== "string" || !meta.trim()) return null;
    try {
        const parsed = JSON.parse(meta) as Record<string, unknown>;
        const value = parsed?.[metaKey];
        return typeof value === "string" && value.trim() ? value.trim() : null;
    } catch {
        return null;
    }
}

/**
 * 计算小说后台任务进度卡片（世界知识库 / 全书改编 / 分集正文）在对话消息流中的按时间插入下标（0..messages.length）。
 * - 优先紧跟带同 jobId 标记的本地任务回执消息；
 * - 否则按创建时间插入在第一条晚于该任务启动时刻的 `user` 消息之前，避免把历史任务卡片插到后续提问与回复之间。
 */
export function findNovelJobCardInsertIndex(
    messages: ReadonlyArray<{ id: string; role: string; meta?: string | null; createdAt?: string | null }>,
    job: { jobId: string; createdAt?: string | null } | null | undefined,
    metaKey: NovelJobMetaKey,
): number {
    if (!job || messages.length === 0) {
        return messages.length;
    }
    const localReceiptIndex = messages.findIndex(
        (message) => readJobIdFromMeta(message.meta, metaKey) === job.jobId,
    );
    if (localReceiptIndex >= 0) {
        return localReceiptIndex + 1;
    }
    const jobTime = parseStoryBibleTimestampMs(job.createdAt);
    if (jobTime === null) {
        return messages.length;
    }
    for (let index = 0; index < messages.length; index += 1) {
        const msg = messages[index];
        if (msg.role !== "user") continue;
        const msgTime = parseStoryBibleTimestampMs(msg.createdAt);
        if (msgTime !== null && msgTime > jobTime) {
            return index;
        }
    }
    return messages.length;
}

/** 故事知识库进度卡片插入位置计算快捷入口。 */
export function findStoryBibleCardInsertIndex(
    messages: ReadonlyArray<{ id: string; role: string; meta?: string | null; createdAt?: string | null }>,
    job: { jobId: string; createdAt?: string | null } | null | undefined,
): number {
    return findNovelJobCardInsertIndex(messages, job, "storyBibleJobId");
}
