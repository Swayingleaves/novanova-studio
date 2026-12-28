import type { AgentTimelineItem } from "@/services/api/canvas-agent";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";
import type {
    ComicDramaAgentActionSuggestion,
    ComicDramaAgentAppliedEdit,
    ComicDramaAgentHistoryMessage,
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
    | { type: "navigateField"; label: string; target: ComicDramaFieldHighlightTarget };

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
