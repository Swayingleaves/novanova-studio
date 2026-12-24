import type { AgentTimelineItem } from "@/features/canvas/api/agent";

/** 按 kind="text" 的助手消息边界拆分持久化时间线，便于历史消息与挂起断点精确回显对应步骤。 */
export function partitionTimelineByAssistantMessage(timeline: AgentTimelineItem[] | undefined) {
    const byMessageId = new Map<string, AgentTimelineItem[]>();
    const trailing: AgentTimelineItem[] = [];
    if (!timeline?.length) {
        return { byMessageId, trailing };
    }
    let buffer: AgentTimelineItem[] = [];
    for (const item of timeline) {
        if (item.kind === "text") {
            if (item.id && buffer.length > 0) {
                byMessageId.set(item.id, buffer);
            }
            buffer = [];
            continue;
        }
        buffer.push(item);
    }
    trailing.push(...buffer);
    return { byMessageId, trailing };
}

/** 裁掉持久化时间线末尾未闭合的 trailing 项（保留最后一条 kind="text" 及其之前各轮步骤）。 */
export function stripTrailingTimeline(
    timeline: AgentTimelineItem[] | undefined,
): AgentTimelineItem[] {
    if (!timeline?.length) return [];
    let lastTextIndex = -1;
    for (let index = timeline.length - 1; index >= 0; index -= 1) {
        if (timeline[index]?.kind === "text") {
            lastTextIndex = index;
            break;
        }
    }
    return lastTextIndex < 0 ? [] : timeline.slice(0, lastTextIndex + 1);
}

function timelineMergeKey(item: AgentTimelineItem): string {
    if (!item.id) return "";
    if (item.kind === "ask-user") {
        const callId = typeof item.data?.callId === "string" && item.data.callId.trim()
            ? item.data.callId.trim()
            : item.id.startsWith("ask-")
              ? item.id.slice(4)
              : item.id;
        return `ask-user:${callId}`;
    }
    return item.id;
}

/** 合并断点恢复前后的时间线，过滤挂起态的 waiting_user 卡片并按 id 去重（后者覆盖前者）。 */
export function mergeTimelineItems(
    prefix: AgentTimelineItem[] | undefined,
    next: AgentTimelineItem[] | undefined,
): AgentTimelineItem[] {
    const merged: AgentTimelineItem[] = [];
    const indexByKey = new Map<string, number>();

    const append = (items: AgentTimelineItem[] | undefined, skipWaitingQuestion: boolean) => {
        if (!items?.length) return;
        for (const item of items) {
            if (!item) continue;
            if (skipWaitingQuestion && item.kind === "ask-user" && item.status === "waiting_user") {
                continue;
            }
            const mergeKey = timelineMergeKey(item);
            if (mergeKey) {
                const existingIndex = indexByKey.get(mergeKey);
                if (existingIndex !== undefined) {
                    merged[existingIndex] = item;
                    continue;
                }
                indexByKey.set(mergeKey, merged.length);
            }
            merged.push(item);
        }
    };

    append(prefix, true);
    append(next, false);
    return merged;
}
