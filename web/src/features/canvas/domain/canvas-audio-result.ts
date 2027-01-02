import type { ServerAiTask } from "@/services/api/server-ai-task";
import type { ObjectStorageFile } from "@/shared/types/object-storage";
import { formatTrackTypeLabel } from "@/features/generation/lib/evolink-seed-audio";
import { isAudioNode, updateCanvasNodeExecution } from "./canvas-node.ts";
import type {
    CanvasAudioNode,
    CanvasConnection,
    CanvasNode,
    CanvasSubtitleFile,
    CanvasVideoNode,
} from "../types.ts";

const DERIVED_HORIZONTAL_GAP = 64;
const DERIVED_VERTICAL_GAP = 32;
const DEFAULT_AUDIO_WIDTH = 340;
const DEFAULT_AUDIO_HEIGHT = 180;
const DEFAULT_VIDEO_WIDTH = 420;
const DEFAULT_VIDEO_HEIGHT = 236;

export type AudioTaskTrackResult = {
    url: string;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    width?: number;
    height?: number;
    objectStorage?: ObjectStorageFile;
    trackType?: string;
    description?: string;
    video?: {
        url?: string;
        storageKey?: string;
        mimeType?: string;
        bytes?: number;
        durationMs?: number;
        width?: number;
        height?: number;
        objectStorage?: ObjectStorageFile;
        subtitles?: CanvasSubtitleFile[];
        sourceSubtitles?: CanvasSubtitleFile[];
    };
    subtitles?: CanvasSubtitleFile[];
    sourceSubtitles?: CanvasSubtitleFile[];
};

export type ApplyCompletedAudioTaskResult = {
    nodes: CanvasNode[];
    connections: CanvasConnection[];
    applied: boolean;
    derivedAudioNodeIds: string[];
    derivedVideoNodeId?: string;
};

function isRectOverlapping(
    ax: number,
    ay: number,
    aw: number,
    ah: number,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    padding = 12,
): boolean {
    return !(
        ax + aw + padding <= bx
        || bx + bw + padding <= ax
        || ay + ah + padding <= by
        || by + bh + padding <= ay
    );
}

function findNonOverlappingPosition(
    existingNodes: readonly CanvasNode[],
    preferredX: number,
    preferredY: number,
    width: number,
    height: number,
): { x: number; y: number } {
    let x = preferredX;
    let y = preferredY;
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const collision = existingNodes.find((node) =>
            isRectOverlapping(
                x,
                y,
                width,
                height,
                node.frame.position.x,
                node.frame.position.y,
                node.frame.width,
                node.frame.height,
            ),
        );
        if (!collision) return { x, y };
        y = Math.max(y + DERIVED_VERTICAL_GAP, collision.frame.position.y + collision.frame.height + DERIVED_VERTICAL_GAP);
    }
    return { x, y };
}

function normalizeSubtitleList(raw: unknown): CanvasSubtitleFile[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const list: CanvasSubtitleFile[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const entry = item as Record<string, unknown>;
        const format = typeof entry.format === "string" ? entry.format.trim() : "";
        const url = typeof entry.url === "string" ? entry.url.trim() : "";
        if (!format && !url && typeof entry.storageKey !== "string") continue;
        list.push({
            format: format || "srt",
            url,
            storageKey: typeof entry.storageKey === "string" ? entry.storageKey : undefined,
            mimeType: typeof entry.mimeType === "string" ? entry.mimeType : undefined,
            bytes: typeof entry.bytes === "number" ? entry.bytes : undefined,
            objectStorage:
                entry.objectStorage && typeof entry.objectStorage === "object"
                    ? (entry.objectStorage as ObjectStorageFile)
                    : undefined,
            sourceUrl: typeof entry.sourceUrl === "string" ? entry.sourceUrl : undefined,
        });
    }
    return list.length > 0 ? list : undefined;
}

function parseTrackItem(raw: unknown): AudioTaskTrackResult | null {
    if (!raw || typeof raw !== "object") return null;
    const entry = raw as Record<string, unknown>;
    const url = typeof entry.url === "string" ? entry.url.trim() : "";
    if (!url) return null;

    const rawVideo = entry.video && typeof entry.video === "object" ? (entry.video as Record<string, unknown>) : null;
    const videoUrl = rawVideo && typeof rawVideo.url === "string" ? rawVideo.url.trim() : "";

    return {
        url,
        storageKey: typeof entry.storageKey === "string" ? entry.storageKey : undefined,
        mimeType: typeof entry.mimeType === "string" ? entry.mimeType : undefined,
        bytes: typeof entry.bytes === "number" ? entry.bytes : undefined,
        durationMs: typeof entry.durationMs === "number" ? entry.durationMs : undefined,
        width: typeof entry.width === "number" ? entry.width : undefined,
        height: typeof entry.height === "number" ? entry.height : undefined,
        objectStorage:
            entry.objectStorage && typeof entry.objectStorage === "object"
                ? (entry.objectStorage as ObjectStorageFile)
                : undefined,
        trackType: typeof entry.trackType === "string" ? entry.trackType : undefined,
        description: typeof entry.description === "string" ? entry.description : undefined,
        subtitles: normalizeSubtitleList(entry.subtitles),
        sourceSubtitles: normalizeSubtitleList(entry.sourceSubtitles),
        video: videoUrl
            ? {
                  url: videoUrl,
                  storageKey: typeof rawVideo?.storageKey === "string" ? rawVideo.storageKey : undefined,
                  mimeType: typeof rawVideo?.mimeType === "string" ? rawVideo.mimeType : undefined,
                  bytes: typeof rawVideo?.bytes === "number" ? rawVideo.bytes : undefined,
                  durationMs: typeof rawVideo?.durationMs === "number" ? rawVideo.durationMs : undefined,
                  width: typeof rawVideo?.width === "number" ? rawVideo.width : undefined,
                  height: typeof rawVideo?.height === "number" ? rawVideo.height : undefined,
                  objectStorage:
                      rawVideo?.objectStorage && typeof rawVideo.objectStorage === "object"
                          ? (rawVideo.objectStorage as ObjectStorageFile)
                          : undefined,
                  subtitles: normalizeSubtitleList(rawVideo?.subtitles),
                  sourceSubtitles: normalizeSubtitleList(rawVideo?.sourceSubtitles),
              }
            : undefined,
    };
}

function extractAudioTracks(task: ServerAiTask): AudioTaskTrackResult[] {
    const result =
        task.resultData && typeof task.resultData === "object"
            ? (task.resultData as Record<string, unknown>)
            : null;
    if (!result) return [];
    const itemsRaw = Array.isArray(result.items) ? result.items : [];
    const parsedItems = itemsRaw.map(parseTrackItem).filter((item): item is AudioTaskTrackResult => item !== null);
    if (parsedItems.length > 0) return parsedItems;
    const single = parseTrackItem(result.item);
    return single ? [single] : [];
}

function deriveVideoSize(video: NonNullable<AudioTaskTrackResult["video"]>): { width: number; height: number } {
    const naturalW = video.width;
    const naturalH = video.height;
    if (naturalW && naturalH && naturalW > 0 && naturalH > 0) {
        const ratio = naturalW / naturalH;
        if (ratio >= 1) {
            const width = DEFAULT_VIDEO_WIDTH;
            const height = Math.max(200, Math.round(width / ratio));
            return { width, height };
        }
        const height = 380;
        const width = Math.max(210, Math.round(height * ratio));
        return { width, height };
    }
    return { width: DEFAULT_VIDEO_WIDTH, height: DEFAULT_VIDEO_HEIGHT };
}

function formatDerivedTrackTitle(baseTitle: string, trackLabel: string, description?: string | null): string {
    const cleaned = (description ?? "").trim();
    if (!cleaned || cleaned === trackLabel) {
        return `${baseTitle} · ${trackLabel}`;
    }
    const shortDesc = cleaned.length > 24 ? `${cleaned.slice(0, 24)}…` : cleaned;
    return `${baseTitle} · ${trackLabel}（${shortDesc}）`;
}

function makeDerivedConnection(sourceNodeId: string, targetNodeId: string): CanvasConnection {
    return {
        id: `conn-derived-${sourceNodeId}-${targetNodeId}`,
        source: { nodeId: sourceNodeId, portId: "right" },
        target: { nodeId: targetNodeId, portId: "left" },
    };
}

/**
 * 将已完成的音频任务结果幂等应用到画布（纯函数，无副作用）。
 * - 第 1 轨原地回填目标音频节点；
 * - 分轨第 2~N 轨在右侧无重叠自动创建独立 CanvasAudioNode 并连线；
 * - 返回伴生 video 时在右侧无重叠自动创建独立 CanvasVideoNode 并连线；
 * - 三层幂等：appliedResultTaskId + 确定性节点/连线 ID + 已存在检测。
 */
export function applyCompletedAudioTaskToCanvas(
    nodes: readonly CanvasNode[],
    connections: readonly CanvasConnection[],
    targetNodeId: string,
    task: ServerAiTask,
): ApplyCompletedAudioTaskResult {
    const target = nodes.find((node) => node.id === targetNodeId);
    if (!target || !isAudioNode(target)) {
        return {
            nodes: [...nodes],
            connections: [...connections],
            applied: false,
            derivedAudioNodeIds: [],
        };
    }

    const tracks = extractAudioTracks(task);
    if (tracks.length === 0) {
        return {
            nodes: nodes.map((node) =>
                node.id === targetNodeId
                    ? updateCanvasNodeExecution(node, {
                          phase: "failed",
                          errorMessage: "生成完成但未返回有效音频地址",
                      })
                    : node,
            ),
            connections: [...connections],
            applied: false,
            derivedAudioNodeIds: [],
        };
    }

    // 第 1 层幂等：已应用相同 task.id 且所需派生节点均已存在时直接短路。
    const expectedAudioDerivedIds = tracks
        .slice(1)
        .map((_, idx) => `audio-derived-${task.id}-track-${idx + 1}`);
    const mainTrack = tracks[0];
    const hasVideoReturn = Boolean(mainTrack.video?.url);
    const expectedVideoDerivedId = hasVideoReturn ? `video-derived-${task.id}-return` : undefined;
    const nodeIdSet = new Set(nodes.map((node) => node.id));
    const connectionIdSet = new Set(connections.map((conn) => conn.id));

    const allDerivedPresent =
        expectedAudioDerivedIds.every((id) => nodeIdSet.has(id) && connectionIdSet.has(`conn-derived-${targetNodeId}-${id}`))
        && (!expectedVideoDerivedId
            || (nodeIdSet.has(expectedVideoDerivedId) && connectionIdSet.has(`conn-derived-${targetNodeId}-${expectedVideoDerivedId}`)));

    if (target.content.appliedResultTaskId === task.id && allDerivedPresent) {
        return {
            nodes: [...nodes],
            connections: [...connections],
            applied: false,
            derivedAudioNodeIds: expectedAudioDerivedIds,
            derivedVideoNodeId: expectedVideoDerivedId,
        };
    }

    const completedAt = task.completedAt || new Date().toISOString();
    const updatedTarget: CanvasAudioNode = {
        ...target,
        execution: {
            phase: "succeeded",
            ...(target.execution.startedAt ? { startedAt: target.execution.startedAt } : {}),
            completedAt,
        },
        content: {
            ...target.content,
            source: mainTrack.url,
            storageKey: mainTrack.storageKey,
            mimeType: mainTrack.mimeType || target.content.mimeType || "audio/mpeg",
            bytes: mainTrack.bytes,
            durationMilliseconds: mainTrack.durationMs,
            objectStorage: mainTrack.objectStorage,
            waveformPeaks: target.content.source === mainTrack.url ? target.content.waveformPeaks : [],
            trimStartMilliseconds: undefined,
            trimEndMilliseconds: undefined,
            trackType: mainTrack.trackType,
            trackDescription: mainTrack.description,
            subtitles: mainTrack.subtitles,
            sourceSubtitles: mainTrack.sourceSubtitles,
            appliedResultTaskId: task.id,
        },
    };

    const nextNodes: CanvasNode[] = nodes.map((node) => (node.id === targetNodeId ? updatedTarget : node));
    const nextConnections: CanvasConnection[] = [...connections];
    const derivedAudioNodeIds: string[] = [];

    const rightColumnX = target.frame.position.x + target.frame.width + DERIVED_HORIZONTAL_GAP;
    let nextCursorY = target.frame.position.y;

    // 1. 派生分轨音频节点（第 2~N 轨）
    tracks.slice(1).forEach((track, offset) => {
        const trackIndex = offset + 1;
        const derivedId = `audio-derived-${task.id}-track-${trackIndex}`;
        derivedAudioNodeIds.push(derivedId);
        const connId = `conn-derived-${targetNodeId}-${derivedId}`;
        if (!nodeIdSet.has(derivedId)) {
            const width = Math.max(DEFAULT_AUDIO_WIDTH, target.frame.width);
            const height = Math.max(DEFAULT_AUDIO_HEIGHT, target.frame.height);
            const pos = findNonOverlappingPosition(nextNodes, rightColumnX, nextCursorY, width, height);
            nextCursorY = pos.y + height + DERIVED_VERTICAL_GAP;
            const trackLabel = formatTrackTypeLabel(track.trackType, trackIndex);
            const derivedAudioNode: CanvasAudioNode = {
                id: derivedId,
                kind: "audio",
                title: formatDerivedTrackTitle(target.title, trackLabel, track.description),
                frame: { position: pos, width, height },
                execution: { phase: "succeeded", completedAt },
                content: {
                    source: track.url,
                    storageKey: track.storageKey,
                    mimeType: track.mimeType || "audio/mpeg",
                    bytes: track.bytes,
                    durationMilliseconds: track.durationMs,
                    objectStorage: track.objectStorage,
                    waveformPeaks: [],
                    model: target.content.model,
                    trackType: track.trackType,
                    trackDescription: track.description,
                    subtitles: track.subtitles,
                    sourceSubtitles: track.sourceSubtitles,
                    derivedFrom: {
                        sourceNodeId: targetNodeId,
                        taskId: task.id,
                        trackIndex,
                        trackType: track.trackType,
                        kind: "track",
                    },
                },
            };
            nextNodes.push(derivedAudioNode);
            nodeIdSet.add(derivedId);
        }
        if (!connectionIdSet.has(connId)) {
            nextConnections.push(makeDerivedConnection(targetNodeId, derivedId));
            connectionIdSet.add(connId);
        }
    });

    // 2. 派生伴生视频节点（return_video=true）
    let derivedVideoNodeId: string | undefined;
    if (mainTrack.video?.url) {
        const video = mainTrack.video;
        derivedVideoNodeId = `video-derived-${task.id}-return`;
        const connId = `conn-derived-${targetNodeId}-${derivedVideoNodeId}`;
        if (!nodeIdSet.has(derivedVideoNodeId)) {
            const { width, height } = deriveVideoSize(video);
            const pos = findNonOverlappingPosition(nextNodes, rightColumnX, nextCursorY, width, height);
            const derivedVideoNode: CanvasVideoNode = {
                id: derivedVideoNodeId,
                kind: "video",
                title: `${target.title} · 合成视频`,
                frame: {
                    position: pos,
                    width,
                    height,
                    naturalWidth: video.width,
                    naturalHeight: video.height,
                },
                execution: { phase: "succeeded", completedAt },
                content: {
                    source: video.url!,
                    storageKey: video.storageKey,
                    mimeType: video.mimeType || "video/mp4",
                    bytes: video.bytes,
                    durationMilliseconds: video.durationMs,
                    objectStorage: video.objectStorage,
                    subtitles: video.subtitles ?? mainTrack.subtitles,
                    sourceSubtitles: video.sourceSubtitles ?? mainTrack.sourceSubtitles,
                    derivedFrom: {
                        sourceNodeId: targetNodeId,
                        taskId: task.id,
                        kind: "video",
                    },
                },
                generation: {
                    prompt: target.content.prompt || "",
                    model: "",
                    size: "16:9",
                    seconds: "5",
                    quality: "720p",
                    watermark: "false",
                    count: 1,
                    references: [],
                    referenceObjectStorages: [],
                    generationStyleIds: [],
                    generationStyleSnapshots: [],
                },
            };
            nextNodes.push(derivedVideoNode);
            nodeIdSet.add(derivedVideoNodeId);
        }
        if (!connectionIdSet.has(connId)) {
            nextConnections.push(makeDerivedConnection(targetNodeId, derivedVideoNodeId));
            connectionIdSet.add(connId);
        }
    }

    return {
        nodes: nextNodes,
        connections: nextConnections,
        applied: true,
        derivedAudioNodeIds,
        derivedVideoNodeId,
    };
}
