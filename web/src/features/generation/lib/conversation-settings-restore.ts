import { modelOptionName, type AiConfig, type VideoGenerationMode } from "@/features/settings/stores/use-config-store";
import type { MidjourneyImageParams } from "./evolink-midjourney";
import { DEFAULT_IMAGE_LAST_USED_SETTINGS, DEFAULT_VIDEO_LAST_USED_SETTINGS } from "./last-used-generation-settings";
import { resolveSupportedImageResolution } from "./image-billing";
import { reconcileVideoSettingsForModel } from "./video-billing";

const VALID_VIDEO_MODES = new Set<VideoGenerationMode>([
    "text-to-video",
    "image-to-video",
    "reference-to-video",
    "first-last-frame-to-video",
    "video-upscale",
    "deep-motion-capture",
]);

/** 图片会话恢复/重置后的完整参数快照。 */
export type RestoredImageConversationSettings = {
    imageModel: string;
    quality: string;
    imageResolution: string;
    size: string;
    count: string;
    midjourney?: MidjourneyImageParams;
};

/** 视频会话恢复/重置后的完整参数快照。 */
export type RestoredVideoConversationSettings = {
    videoModel: string;
    videoGenerationMode: VideoGenerationMode;
    vquality: string;
    size: string;
    videoSeconds: string;
    videoWatermark: string;
    videoAudio: string;
};

type ImageHistoryRound = {
    results?: ReadonlyArray<unknown>;
    config?: {
        model?: string;
        imageModel?: string;
        quality?: string;
        imageResolution?: string;
        resolution?: string;
        size?: string;
        count?: string | number;
        midjourney?: MidjourneyImageParams;
    };
};

type VideoHistoryRound = {
    result?: unknown;
    stages?: ReadonlyArray<{ role?: string }>;
    outputs?: ReadonlyArray<{ taskType?: string }>;
    references?: ReadonlyArray<unknown>;
    videoReferences?: ReadonlyArray<unknown>;
    config?: {
        model?: string;
        videoModel?: string;
        videoGenerationMode?: string;
        vquality?: string;
        resolution?: string;
        size?: string;
        videoSeconds?: string | number;
        seconds?: string | number;
        videoWatermark?: boolean | string;
        watermark?: boolean | string;
        videoAudio?: boolean | string;
        generateAudio?: boolean | string;
    };
};

/** 从可选模型列表中匹配历史模型（支持完整 channel::model 或裸模型名），匹配失败返回空串。 */
function matchAvailableModel(candidate: string | undefined, options: readonly string[]): string {
    const trimmed = (candidate || "").trim();
    if (!trimmed || !options.length) return "";
    if (options.includes(trimmed)) return trimmed;
    const candidateName = modelOptionName(trimmed);
    return options.find((item) => modelOptionName(item) === candidateName) || "";
}

/** 解析系统默认图片模型。 */
function resolveDefaultImageModel(config: AiConfig): string {
    return matchAvailableModel(config.defaultImageModel, config.imageModels) || config.imageModels[0] || "";
}

/** 解析系统默认视频模型。 */
function resolveDefaultVideoModel(config: AiConfig): string {
    return matchAvailableModel(config.defaultVideoModel, config.videoModels) || config.videoModels[0] || "";
}

/** 返回新建图片对话时应恢复的系统默认配置。 */
export function resolveDefaultImageConversationSettings(config: AiConfig): RestoredImageConversationSettings {
    const imageModel = resolveDefaultImageModel(config);
    return {
        imageModel,
        quality: DEFAULT_IMAGE_LAST_USED_SETTINGS.quality,
        imageResolution: resolveSupportedImageResolution(
            config.modelCosts,
            imageModel,
            DEFAULT_IMAGE_LAST_USED_SETTINGS.imageResolution,
        ),
        size: DEFAULT_IMAGE_LAST_USED_SETTINGS.size,
        count: DEFAULT_IMAGE_LAST_USED_SETTINGS.count,
    };
}

/** 从历史图片对话的最后一个图片生成轮次恢复模型、画质、分辨率、比例和数量；缺失字段回退系统默认。 */
export function resolveImageConversationSettings(
    rounds: readonly ImageHistoryRound[] | undefined,
    config: AiConfig,
): RestoredImageConversationSettings {
    const defaults = resolveDefaultImageConversationSettings(config);
    if (!rounds?.length) return defaults;

    const targetRound =
        [...rounds].reverse().find((round) => Boolean(round.results?.length) && hasAnyImageConfig(round.config))
        || [...rounds].reverse().find((round) => hasAnyImageConfig(round.config));
    const roundConfig = targetRound?.config;
    if (!roundConfig) return defaults;

    const restoredModel = matchAvailableModel(roundConfig.imageModel || roundConfig.model, config.imageModels);
    const imageModel = restoredModel || defaults.imageModel;
    const midjourney = roundConfig.midjourney && typeof roundConfig.midjourney === "object"
        ? { ...roundConfig.midjourney }
        : undefined;
    return {
        imageModel,
        quality: roundConfig.quality?.trim() || defaults.quality,
        imageResolution: resolveSupportedImageResolution(
            config.modelCosts,
            imageModel,
            (roundConfig.imageResolution || roundConfig.resolution || "").trim() || defaults.imageResolution,
        ),
        size: roundConfig.size?.trim() || defaults.size,
        count: roundConfig.count !== undefined && String(roundConfig.count).trim() ? String(roundConfig.count).trim() : defaults.count,
        ...(midjourney ? { midjourney } : {}),
    };
}

/** 返回新建视频对话时应恢复的系统默认配置（并按默认视频模型校准可用参数）。 */
export function resolveDefaultVideoConversationSettings(config: AiConfig): RestoredVideoConversationSettings {
    const videoModel = resolveDefaultVideoModel(config);
    const base: RestoredVideoConversationSettings = {
        videoModel,
        videoGenerationMode: DEFAULT_VIDEO_LAST_USED_SETTINGS.videoGenerationMode,
        vquality: DEFAULT_VIDEO_LAST_USED_SETTINGS.vquality,
        size: DEFAULT_VIDEO_LAST_USED_SETTINGS.size,
        videoSeconds: DEFAULT_VIDEO_LAST_USED_SETTINGS.videoSeconds,
        videoWatermark: DEFAULT_VIDEO_LAST_USED_SETTINGS.videoWatermark,
        videoAudio: DEFAULT_VIDEO_LAST_USED_SETTINGS.videoAudio,
    };
    return reconcileRestoredVideoSettings(config, base);
}

/** 从历史视频对话的最后一个视频生成轮次恢复模型、模式、分辨率、比例、时长、水印与音频配置；缺失字段回退系统默认。 */
export function resolveVideoConversationSettings(
    rounds: readonly VideoHistoryRound[] | undefined,
    config: AiConfig,
): RestoredVideoConversationSettings {
    const defaults = resolveDefaultVideoConversationSettings(config);
    if (!rounds?.length) return defaults;

    const targetRound =
        [...rounds].reverse().find((round) => isVideoGenerationRound(round) && hasAnyVideoConfig(round.config))
        || [...rounds].reverse().find((round) => hasAnyVideoConfig(round.config));
    const roundConfig = targetRound?.config;
    if (!roundConfig) return defaults;

    const restoredModel = matchAvailableModel(roundConfig.videoModel || roundConfig.model, config.videoModels);
    const rawMode = (roundConfig.videoGenerationMode || "").trim() as VideoGenerationMode;
    const inferredMode: VideoGenerationMode = VALID_VIDEO_MODES.has(rawMode)
        ? rawMode
        : targetRound?.videoReferences?.length
            ? "reference-to-video"
            : targetRound?.references?.length
                ? "image-to-video"
                : DEFAULT_VIDEO_LAST_USED_SETTINGS.videoGenerationMode;

    const rawSeconds = roundConfig.videoSeconds ?? roundConfig.seconds;
    const rawWatermark = roundConfig.videoWatermark ?? roundConfig.watermark;
    const rawAudio = roundConfig.videoAudio ?? roundConfig.generateAudio;
    const base: RestoredVideoConversationSettings = {
        videoModel: restoredModel || defaults.videoModel,
        videoGenerationMode: inferredMode,
        vquality: (roundConfig.vquality || roundConfig.resolution || "").trim().toLowerCase() || DEFAULT_VIDEO_LAST_USED_SETTINGS.vquality,
        size: roundConfig.size?.trim() || DEFAULT_VIDEO_LAST_USED_SETTINGS.size,
        videoSeconds: rawSeconds !== undefined && String(rawSeconds).trim() ? String(rawSeconds).trim() : DEFAULT_VIDEO_LAST_USED_SETTINGS.videoSeconds,
        videoWatermark: normalizeBooleanText(rawWatermark, DEFAULT_VIDEO_LAST_USED_SETTINGS.videoWatermark),
        videoAudio: normalizeBooleanText(rawAudio, DEFAULT_VIDEO_LAST_USED_SETTINGS.videoAudio),
    };
    return reconcileRestoredVideoSettings(config, base);
}

function reconcileRestoredVideoSettings(config: AiConfig, settings: RestoredVideoConversationSettings): RestoredVideoConversationSettings {
    if (!settings.videoModel) return settings;
    const reconciled = reconcileVideoSettingsForModel(
        {
            ...config,
            videoModel: settings.videoModel,
            videoGenerationMode: settings.videoGenerationMode,
            vquality: settings.vquality,
            size: settings.size,
            videoSeconds: settings.videoSeconds,
        },
        settings.videoModel,
        settings.videoGenerationMode,
    );
    return {
        ...settings,
        videoGenerationMode: reconciled.videoGenerationMode || settings.videoGenerationMode,
        vquality: reconciled.vquality || settings.vquality,
        size: reconciled.size || settings.size,
        videoSeconds: reconciled.videoSeconds || settings.videoSeconds,
    };
}

function hasAnyImageConfig(config: ImageHistoryRound["config"]): boolean {
    if (!config) return false;
    return Boolean(
        config.imageModel
        || config.model
        || config.quality
        || config.imageResolution
        || config.resolution
        || config.size
        || config.count
        || (config.midjourney && typeof config.midjourney === "object" && Object.keys(config.midjourney).length > 0),
    );
}

function isVideoGenerationRound(round: VideoHistoryRound): boolean {
    return Boolean(
        round.result
        || round.stages?.some((stage) => stage.role === "video")
        || round.outputs?.some((output) => output.taskType === "video"),
    );
}

function hasAnyVideoConfig(config: VideoHistoryRound["config"]): boolean {
    if (!config) return false;
    return Boolean(
        config.videoModel
        || config.model
        || config.videoGenerationMode
        || config.vquality
        || config.resolution
        || config.size
        || config.videoSeconds
        || config.seconds,
    );
}

function normalizeBooleanText(value: boolean | string | undefined, fallback: string): string {
    if (typeof value === "boolean") return value ? "true" : "false";
    const normalized = (value || "").trim().toLowerCase();
    if (normalized === "true" || normalized === "false") return normalized;
    return fallback;
}
