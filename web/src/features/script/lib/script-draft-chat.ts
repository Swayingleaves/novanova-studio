import type { ScriptAiDraft } from "../types";
import { parseStoryBibleTimestampMs } from "./story-bible-progress-placement";

type DraftMetaLike = {
    draftId?: unknown;
    draftIds?: unknown;
} | null | undefined;

type ChatMessageLike = {
    role: string;
    createdAt?: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value) ? value.filter(isRecord) : [];
}

function cleanText(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function truncateText(value: string, maxLength: number): string {
    const normalized = value.replace(/\s+/g, " ").trim();
    if (!normalized) return "";
    return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}…` : normalized;
}

function joinNames(items: Array<Record<string, unknown>>, keys: string[], limit: number): string {
    const names = items
        .map((item) => {
            for (const key of keys) {
                const text = cleanText(item[key]);
                if (text) return text;
            }
            return "";
        })
        .filter(Boolean);
    if (!names.length) return "";
    const head = names.slice(0, limit).join("、");
    return names.length > limit ? `${head} 等` : head;
}

function formatDuration(secondsValue: unknown): string {
    if (typeof secondsValue !== "number" || !Number.isFinite(secondsValue) || secondsValue <= 0) {
        return "";
    }
    const seconds = Math.round(secondsValue);
    return seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds} 秒`;
}

/**
 * 从对话消息 meta 中提取关联草稿 ID（兼容单条 draftId 与批量 draftIds，保序去重）。
 */
export function extractMessageDraftIds(meta: DraftMetaLike): string[] {
    if (!meta || typeof meta !== "object") return [];
    const seen = new Set<string>();
    const add = (raw: unknown) => {
        if (typeof raw !== "string") return;
        const id = raw.trim();
        if (id && !seen.has(id)) seen.add(id);
    };
    add(meta.draftId);
    if (Array.isArray(meta.draftIds)) {
        for (const item of meta.draftIds) {
            add(item);
        }
    }
    return [...seen];
}

/**
 * 计算未绑定到具体对话消息的待审核草稿在消息流中的按时间插入下标（0..messages.length）。
 * - 空消息列表返回 0；
 * - 否则插在第一条创建时间晚于草稿创建时间的 user 消息之前，找不到时放在末尾。
 */
export function findPendingDraftInsertIndex(
    messages: ReadonlyArray<ChatMessageLike>,
    draft: { createdAt?: string | null } | null | undefined,
): number {
    if (!draft || messages.length === 0) {
        return 0;
    }
    const draftTime = parseStoryBibleTimestampMs(draft.createdAt);
    if (draftTime === null) {
        return messages.length;
    }
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        if (message.role !== "user") continue;
        const messageTime = parseStoryBibleTimestampMs(message.createdAt);
        if (messageTime !== null && messageTime > draftTime) {
            return index;
        }
    }
    return messages.length;
}

export type UnlinkedDraftPlacementInput = {
    id: string;
    targetType: string;
    targetId?: string | null;
    status: string;
    createdAt?: string | null;
};

/**
 * 筛选并计算未绑定到对话消息的草稿在消息流中的插入位置，避免流式回合产出的草稿提前出现在顶部并在完成后跳到底部。
 */
export function selectUnlinkedDraftPlacements<T extends UnlinkedDraftPlacementInput>(params: {
    drafts: ReadonlyArray<T>;
    messages: ReadonlyArray<ChatMessageLike>;
    linkedDraftIds: ReadonlySet<string>;
    activeTurnDraftIds?: ReadonlySet<string>;
    preTurnDraftIds?: ReadonlySet<string> | null;
    resolvedUnlinkedDraftIds?: ReadonlyArray<string>;
    cardTarget?: { targetType: string; targetId?: string } | null;
    isTurnStreaming?: boolean;
}): Array<{ draft: T; insertIndex: number }> {
    const {
        drafts,
        messages,
        linkedDraftIds,
        activeTurnDraftIds,
        preTurnDraftIds = null,
        resolvedUnlinkedDraftIds = [],
        cardTarget = null,
        isTurnStreaming = false,
    } = params;
    const resolvedSet = new Set(resolvedUnlinkedDraftIds);
    return drafts
        .filter((draft) => !linkedDraftIds.has(draft.id))
        .filter((draft) => !activeTurnDraftIds?.has(draft.id))
        .filter((draft) => !cardTarget || (draft.targetType === cardTarget.targetType && draft.targetId === cardTarget.targetId))
        .filter((draft) => draft.status === "pending" || resolvedSet.has(draft.id))
        .slice()
        .sort((a, b) => (parseStoryBibleTimestampMs(a.createdAt) ?? 0) - (parseStoryBibleTimestampMs(b.createdAt) ?? 0))
        .map((draft) => ({
            draft,
            insertIndex: findPendingDraftInsertIndex(messages, draft),
        }))
        .filter(({ draft, insertIndex }) => {
            if (!isTurnStreaming) {
                return true;
            }
            // 回合发起后新增的草稿（即使 reloadProject 先于 tool-result 返回或存在时钟偏差）均暂缓到回合结束后随助手消息展示。
            if (preTurnDraftIds !== null && !preTurnDraftIds.has(draft.id)) {
                return false;
            }
            // 刷新重连导致没有 preTurnDraftIds 快照时，流式期间暂缓落在消息流尾部的未绑定草稿。
            if (messages.length === 0 || insertIndex >= messages.length) {
                return false;
            }
            return true;
        });
}

/**
 * 为剧本 AI 草稿生成面向编剧的简洁中文摘要（1~4 行），用于对话内确认卡片直接展示变更要点。
 */
export function formatScriptDraftSummary(draft: Pick<ScriptAiDraft, "actionType" | "targetType" | "draftData">): string {
    const data = isRecord(draft.draftData) ? draft.draftData : {};
    if (draft.actionType === "storyDirections") {
        const candidates = asRecords(data.candidates);
        if (!candidates.length) return "";
        const names = joinNames(candidates, ["name"], 3);
        return [`共生成 ${candidates.length} 个候选故事方向${names ? `：${names}` : ""}`, "请在「选择方向并应用」弹窗中挑定方向后应用。"].join("\n");
    }
    if (draft.targetType === "overview") {
        const parts: string[] = [];
        const title = cleanText(data.title);
        const genre = cleanText(data.genre);
        const count = typeof data.targetEpisodeCount === "number" && data.targetEpisodeCount > 0 ? `${data.targetEpisodeCount} 集` : "";
        const head = [title && `《${title}》`, genre, count].filter(Boolean).join(" · ");
        if (head) parts.push(head);
        const logline = truncateText(cleanText(data.logline), 80);
        if (logline) parts.push(`一句话创意：${logline}`);
        return parts.join("\n");
    }
    if (draft.targetType === "outline") {
        const sections = asRecords(data.sections);
        const events = asRecords(data.events);
        const lines: string[] = [];
        if (sections.length || events.length) {
            lines.push(`包含 ${sections.length} 个大纲结构段、${events.length} 个关键事件`);
        }
        const titles = joinNames(sections, ["title"], 3);
        if (titles) lines.push(`段落：${titles}`);
        return lines.join("\n");
    }
    if (draft.targetType === "characters") {
        const characters = asRecords(data.characters);
        const relations = asRecords(data.relations);
        const lines: string[] = [];
        if (characters.length || relations.length) {
            lines.push(`包含 ${characters.length} 个人物设定、${relations.length} 条人物关系`);
        }
        const names = joinNames(characters, ["name"], 5);
        if (names) lines.push(`人物：${names}`);
        return lines.join("\n");
    }
    if (draft.targetType === "world") {
        const worldItems = asRecords(data.worldItems);
        const locations = asRecords(data.locations);
        const lines: string[] = [];
        if (worldItems.length || locations.length) {
            lines.push(`包含 ${worldItems.length} 条世界观设定、${locations.length} 个场景地点`);
        }
        const itemNames = joinNames(worldItems, ["name"], 4);
        const locNames = joinNames(locations, ["name"], 4);
        if (itemNames) lines.push(`设定：${itemNames}`);
        if (locNames) lines.push(`地点：${locNames}`);
        return lines.join("\n");
    }
    if (draft.targetType === "episodes") {
        const episodes = asRecords(data.episodes);
        if (!episodes.length) return "";
        const duration = formatDuration(episodes[0]?.targetDurationSeconds);
        const header = `共规划 ${episodes.length} 集${duration ? `（单集 ${duration}）` : ""}`;
        const titles = joinNames(episodes, ["title"], 3);
        return titles ? `${header}\n分集：${titles}` : header;
    }
    if (draft.targetType === "episode") {
        const episode = isRecord(data.episode) ? data.episode : undefined;
        const scenes = asRecords(data.scenes);
        const blockCount = scenes.reduce((sum, scene) => sum + asRecords(scene.blocks).length, 0);
        const epNum = typeof episode?.episodeNumber === "number" ? `第${episode.episodeNumber}集` : "";
        const epTitle = cleanText(episode?.title);
        const heading = [epNum, epTitle].filter(Boolean).join(" · ");
        const lines: string[] = [];
        if (heading || scenes.length) {
            const countText = scenes.length ? `包含 ${scenes.length} 场戏、${blockCount} 个正文块` : "分集信息调整";
            lines.push(heading ? `${heading}：${countText}` : countText);
        }
        const sceneTitles = joinNames(scenes, ["title"], 3);
        if (sceneTitles) lines.push(`场次：${sceneTitles}`);
        return lines.join("\n");
    }
    if (draft.targetType === "scene") {
        const blocks = asRecords(data.blocks);
        const title = cleanText(data.title);
        const parts = [title && `场次「${title}」`, blocks.length ? `共 ${blocks.length} 个正文块` : ""].filter(Boolean);
        return parts.join(" · ");
    }
    if (draft.targetType === "block") {
        const content = truncateText(cleanText(data.content), 80);
        return content ? `正文：${content}` : "";
    }
    return "";
}
