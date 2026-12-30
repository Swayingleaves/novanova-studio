import { clampPreviewPosition } from "../components/storyboard-timeline";
import type {
    ComicDramaMediaResult,
    ComicDramaShot,
    ComicDramaTimelineTextInput,
    ComicDramaVoiceTrackInput,
    ComicDramaWorkspace,
} from "../types";

export type EpisodeExportResolution = "720p" | "1080p";

export type SynthesisSnapshotShot = {
    id: string;
    shotNumber?: number;
    storageKey?: string | null;
    url?: string | null;
    startMs: number;
    durationMs: number;
    selected: boolean;
};

export type SynthesisSnapshotText = {
    id: string;
    content: string;
    startMs: number;
    endMs: number;
    trackNumber: number;
    positionX: number;
    positionY: number;
    fontSize: number;
    fontFamily?: string;
    color?: string;
    alignment?: string;
    backgroundColor?: string;
};

export type SynthesisSnapshotAudio = {
    id: string;
    storageKey: string;
    startMs: number;
    trimStartMs: number;
    trimEndMs: number;
};

export type EpisodeSynthesisSnapshot = {
    projectId: string;
    episodeId?: string | null;
    aspectRatio?: string;
    shots: SynthesisSnapshotShot[];
    texts: SynthesisSnapshotText[];
    audioTracks: SynthesisSnapshotAudio[];
};

export type MissingSynthesisShot = {
    id: string;
    shotNumber: number;
    status: "missing" | "generating" | "failed";
};

export type EpisodeSynthesisPlan = {
    episodeId: string | null;
    totalShotCount: number;
    includedShots: SynthesisSnapshotShot[];
    missingShots: MissingSynthesisShot[];
    estimatedDurationMs: number;
    subtitleCount: number;
    audioTrackCount: number;
    snapshot: EpisodeSynthesisSnapshot;
};

/** 将视频宽高规整为 H.264 编码器要求的偶数像素。 */
function evenPixel(value: number): number {
    return Math.max(2, Math.floor(Math.round(value) / 2) * 2);
}

/** 按项目画幅与目标清晰度（720p / 1080p）解析输出尺寸与推荐视频码率。 */
export function resolveExportCanvasSize(
    aspectRatio?: string,
    resolution: EpisodeExportResolution = "720p",
): { width: number; height: number; videoBitrate: number } {
    const is1080p = resolution === "1080p";
    const videoBitrate = is1080p ? 10_000_000 : 6_000_000;
    let width: number;
    let height: number;
    switch (aspectRatio) {
        case "16:9":
            width = is1080p ? 1920 : 1280;
            height = is1080p ? 1080 : 720;
            break;
        case "1:1":
            width = is1080p ? 1080 : 720;
            height = is1080p ? 1080 : 720;
            break;
        case "4:3":
            width = is1080p ? 1440 : 960;
            height = is1080p ? 1080 : 720;
            break;
        case "3:4":
            width = is1080p ? 1080 : 720;
            height = is1080p ? 1440 : 960;
            break;
        case "21:9":
            width = is1080p ? 1920 : 1280;
            height = is1080p ? 822 : 548;
            break;
        default:
            width = is1080p ? 1080 : 720;
            height = is1080p ? 1920 : 1280;
            break;
    }
    return { width: evenPixel(width), height: evenPixel(height), videoBitrate };
}

/** 分镜预览保存的是文字框中心，Canvas 的绘制起点则取决于行对齐方式。 */
export function resolveExportTextPosition(canvasWidth: number, positionX: number, maxLineWidth: number, alignment: "left" | "center" | "right", paddingX: number) {
    const boxWidth = maxLineWidth + 2 * paddingX;
    // 保留原有 16px 中心边距，并按导出的实际文字宽度限制拖到边缘的字幕。
    const centerX = clampPreviewPosition(Number.isFinite(positionX) ? positionX : 0.5, Math.max(32, boxWidth), canvasWidth) * canvasWidth;
    const x = alignment === "left" ? centerX - maxLineWidth / 2 : alignment === "right" ? centerX + maxLineWidth / 2 : centerX;
    return { x, backgroundX: centerX - boxWidth / 2 };
}

function readShotVideoSource(media?: ComicDramaMediaResult): { storageKey: string | null; url: string | null; durationMs: number | null } {
    if (!media || media.mediaType !== "video") {
        return { storageKey: null, url: null, durationMs: null };
    }
    const result = media.resultData && typeof media.resultData === "object" ? media.resultData : {};
    const items = Array.isArray(result.items) ? (result.items as Array<Record<string, unknown>>) : [];
    const candidate = result.item && typeof result.item === "object"
        ? (result.item as Record<string, unknown>)
        : items[0];
    const storageKey = typeof candidate?.storageKey === "string" && candidate.storageKey.trim()
        ? candidate.storageKey.trim()
        : null;
    const url = typeof candidate?.url === "string" && candidate.url.trim()
        ? candidate.url.trim()
        : null;

    let durationMs: number | null = null;
    const rawDurationMs = candidate?.durationMs;
    if (typeof rawDurationMs === "number" && Number.isFinite(rawDurationMs) && rawDurationMs > 0) {
        durationMs = Math.round(rawDurationMs);
    } else {
        const input = media.inputSnapshot && typeof media.inputSnapshot === "object" ? media.inputSnapshot : {};
        const settings = input.settings && typeof input.settings === "object" ? (input.settings as Record<string, unknown>) : {};
        const secondsCandidates = [
            result.duration,
            result.videoSeconds,
            result.seconds,
            candidate?.duration,
            candidate?.videoSeconds,
            candidate?.seconds,
            settings.videoSeconds,
            settings.seconds,
            settings.duration,
            input.videoSeconds,
            input.seconds,
            input.duration,
        ];
        for (const value of secondsCandidates) {
            const parsed = typeof value === "number" ? value : typeof value === "string" ? parseFloat(value) : NaN;
            if (Number.isFinite(parsed) && parsed > 0) {
                durationMs = Math.round(parsed * 1000);
                break;
            }
        }
    }
    return { storageKey, url, durationMs };
}

function latestShotVideoMedia(mediaList: ComicDramaMediaResult[], shotId: string): ComicDramaMediaResult | undefined {
    const running = mediaList.find(
        (m) => m.targetType === "shot" && m.targetId === shotId && m.mediaType === "video" && (m.status === "queued" || m.status === "processing"),
    );
    if (running) return running;
    return mediaList.find((m) => m.targetType === "shot" && m.targetId === shotId && m.mediaType === "video" && m.adopted)
        || mediaList.find((m) => m.targetType === "shot" && m.targetId === shotId && m.mediaType === "video");
}

function resolveShotDurationMs(
    shot: ComicDramaShot,
    mediaDurationMs: number | null,
    realVideoDurations?: Record<string, number>,
): number {
    const probedSec = realVideoDurations?.[shot.id];
    if (typeof probedSec === "number" && Number.isFinite(probedSec) && probedSec > 0) {
        return Math.round(probedSec * 1000);
    }
    if (mediaDurationMs && mediaDurationMs > 0) {
        return mediaDurationMs;
    }
    const plannedSec = Number(shot.durationSeconds || 0);
    return Math.max(1000, Math.round((plannedSec > 0 ? plannedSec : 3) * 1000));
}

/**
 * 基于工作区当前数据（及多轨精剪尚未保存的本地草稿）组装浏览器端单集成片合成计划。
 * 缺失/失败/生成中的镜头会被标记为 missingShots，默认跳过不纳入合成。
 */
export function buildEpisodeSynthesisPlan(input: {
    workspace: ComicDramaWorkspace;
    episodeId: string | null | undefined;
    pendingTimelineTexts?: Record<string, ComicDramaTimelineTextInput>;
    pendingTimelineVoices?: Record<string, ComicDramaVoiceTrackInput>;
    realVideoDurations?: Record<string, number>;
}): EpisodeSynthesisPlan {
    const { workspace, pendingTimelineTexts, pendingTimelineVoices, realVideoDurations } = input;
    const normalizedEpisodeId = input.episodeId && input.episodeId.trim() && input.episodeId !== "all"
        ? input.episodeId.trim()
        : null;

    const orderedShots = [...(workspace.shots || [])].sort((a, b) => a.sortOrder - b.sortOrder);
    const mediaList = workspace.media || [];
    const snapshotShots: SynthesisSnapshotShot[] = [];
    const includedShots: SynthesisSnapshotShot[] = [];
    const missingShots: MissingSynthesisShot[] = [];
    let cursorMs = 0;

    for (const shot of orderedShots) {
        const media = latestShotVideoMedia(mediaList, shot.id);
        const source = readShotVideoSource(media);
        const durationMs = resolveShotDurationMs(shot, source.durationMs, realVideoDurations);
        const inEpisode = normalizedEpisodeId === null || shot.sourceEpisodeId === normalizedEpisodeId;
        const isReadyVideo = Boolean(
            media
            && (media.status === "completed" || media.status === "needsUpdate")
            && (source.storageKey || source.url),
        );

        const entry: SynthesisSnapshotShot = {
            id: shot.id,
            shotNumber: shot.shotNumber,
            storageKey: isReadyVideo ? source.storageKey : null,
            url: isReadyVideo ? source.url : null,
            startMs: cursorMs,
            durationMs,
            selected: inEpisode && isReadyVideo,
        };
        snapshotShots.push(entry);

        if (inEpisode) {
            if (isReadyVideo) {
                includedShots.push(entry);
            } else {
                const status: MissingSynthesisShot["status"] =
                    media?.status === "queued" || media?.status === "processing"
                        ? "generating"
                        : media?.status === "failed"
                            ? "failed"
                            : "missing";
                missingShots.push({ id: shot.id, shotNumber: shot.shotNumber, status });
            }
        }
        cursorMs += durationMs;
    }

    // 合并已保存与未保存的字幕草稿（所见即所得）
    const textMap = new Map<string, ComicDramaTimelineTextInput>();
    for (const item of workspace.timelineTexts || []) {
        textMap.set(item.id, item);
    }
    if (pendingTimelineTexts) {
        for (const item of Object.values(pendingTimelineTexts)) {
            textMap.set(item.id, item);
        }
    }
    const texts: SynthesisSnapshotText[] = [...textMap.values()]
        .filter((item) => Boolean(item.content && item.content.trim()) && item.endMs > item.startMs)
        .map((item) => ({
            id: item.id,
            content: item.content,
            startMs: item.startMs,
            endMs: item.endMs,
            trackNumber: Number.isInteger(item.trackNumber) ? item.trackNumber : 0,
            positionX: item.positionX,
            positionY: item.positionY,
            fontSize: item.fontSize,
            fontFamily: item.fontFamily,
            color: item.color,
            alignment: item.alignment,
            backgroundColor: item.backgroundColor || undefined,
        }));

    // 合并已保存与未保存的配音/音乐轨草稿
    const voiceMap = new Map<string, ComicDramaVoiceTrackInput>();
    for (const item of workspace.voiceTracks || []) {
        voiceMap.set(item.id, item);
    }
    if (pendingTimelineVoices) {
        for (const item of Object.values(pendingTimelineVoices)) {
            voiceMap.set(item.id, item);
        }
    }
    const audioTracks: SynthesisSnapshotAudio[] = [...voiceMap.values()]
        .filter(
            (item) =>
                Boolean(item.audioStorageKey)
                && typeof item.timelineStartMs === "number"
                && typeof item.trimStartMs === "number"
                && typeof item.trimEndMs === "number"
                && item.trimEndMs > item.trimStartMs,
        )
        .map((item) => ({
            id: item.id,
            storageKey: item.audioStorageKey!,
            startMs: item.timelineStartMs!,
            trimStartMs: item.trimStartMs!,
            trimEndMs: item.trimEndMs!,
        }));

    const subtitleCount = texts.filter((text) =>
        includedShots.some((shot) => text.startMs < shot.startMs + shot.durationMs && text.endMs > shot.startMs),
    ).length;
    const audioTrackCount = audioTracks.filter((track) => {
        const endMs = track.startMs + (track.trimEndMs - track.trimStartMs);
        return includedShots.some((shot) => track.startMs < shot.startMs + shot.durationMs && endMs > shot.startMs);
    }).length;

    return {
        episodeId: normalizedEpisodeId,
        totalShotCount: includedShots.length + missingShots.length,
        includedShots,
        missingShots,
        estimatedDurationMs: includedShots.reduce((sum, shot) => sum + shot.durationMs, 0),
        subtitleCount,
        audioTrackCount,
        snapshot: {
            projectId: workspace.projectId,
            episodeId: normalizedEpisodeId,
            aspectRatio: workspace.settings?.aspectRatio,
            shots: snapshotShots,
            texts,
            audioTracks,
        },
    };
}
