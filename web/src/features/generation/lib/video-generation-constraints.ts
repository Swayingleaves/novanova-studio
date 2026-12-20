import { translateMessage as translate } from "@/features/locale/translate";
import type { AiConfig, VideoGenerationConstraints, VideoGenerationMode } from "@/features/settings/stores/use-config-store";

/** 超分和深度动作捕捉只接收一个视频，时长由原视频决定。 */
export function isSingleVideoMode(mode: VideoGenerationMode | undefined) {
    return mode === "video-upscale" || mode === "deep-motion-capture";
}

/** 标准视频生成模式（不含超分、深度动作捕捉等单视频专用模式），均可按配置接收音频参考。 */
export const AUDIO_CAPABLE_VIDEO_MODES: readonly VideoGenerationMode[] = [
    "text-to-video",
    "image-to-video",
    "first-last-frame-to-video",
    "reference-to-video",
];

/** 判断视频生成模式是否允许按模型配置接收音频参考输入。 */
export function isAudioCapableVideoMode(mode: VideoGenerationMode | undefined) {
    return Boolean(mode && !isSingleVideoMode(mode));
}

/** 比例值同时用于配置、任务参数和模板，自动比例统一使用 auto。 */
export const VIDEO_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "auto"] as const;
export type VideoConstraintField = keyof VideoGenerationConstraints;
export type VideoConstraintIssue = { field: VideoConstraintField; message: string };

/** 读取选中模型的公开运行配置，不通过渠道格式推断自定义模型。 */
export function readVideoModelConfiguration(config: AiConfig, model = config.videoModel || config.model) {
    if (!model) return undefined;
    const trimmed = model.trim();
    const direct = config.videoModelBillingConfigurations.find((item) => item.model === trimmed);
    if (direct) return direct;
    const bareName = trimmed.includes("::") ? trimmed.slice(trimmed.indexOf("::") + 2) : trimmed;
    return config.videoModelBillingConfigurations.find((item) => {
        const itemBare = item.model.includes("::") ? item.model.slice(item.model.indexOf("::") + 2) : item.model;
        return itemBare === bareName;
    });
}

/** 返回约束配置字段的当前语言名称。 */
export function videoConstraintFieldLabel(field: VideoConstraintField) {
    return translate(`generation.videoConstraintField_${field}`);
}

/** 校验配置草稿，保留字段位置供表单显示错误。 */
export function videoConstraintConfigurationIssues(mode: VideoGenerationMode, constraints: VideoGenerationConstraints | null | undefined, audioEnabled: boolean): VideoConstraintIssue[] {
    const issues: VideoConstraintIssue[] = [];
    const add = (field: VideoConstraintField, message: string) => issues.push({ field, message });
    const singleVideo = isSingleVideoMode(mode);
    const fields: VideoConstraintField[] = singleVideo
        ? ["minimumDurationSeconds", "maximumDurationSeconds"]
        : ["minimumDurationSeconds", "maximumDurationSeconds", "minimumImageCount", "maximumImageCount"];
    if (mode === "reference-to-video") fields.push("maximumVideoCount", "maximumAudioCount");
    for (const field of fields) {
        const value = constraints?.[field];
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value > 2147483647 || value < (field.includes("Duration") ? 1 : 0)) {
            add(field, translate("generation.videoConstraintInteger", { field: videoConstraintFieldLabel(field), minimum: field.includes("Duration") ? 1 : 0 }));
        }
    }
    if (!singleVideo && mode !== "reference-to-video" && constraints?.maximumAudioCount !== undefined && constraints?.maximumAudioCount !== null) {
        const value = constraints.maximumAudioCount;
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value > 2147483647 || value < 0) {
            add("maximumAudioCount", translate("generation.videoConstraintInteger", { field: videoConstraintFieldLabel("maximumAudioCount"), minimum: 0 }));
        }
    }
    if (!singleVideo) {
        const ratios = constraints?.supportedAspectRatios;
        if (!ratios?.length || ratios.some((ratio) => !VIDEO_ASPECT_RATIOS.includes(ratio as typeof VIDEO_ASPECT_RATIOS[number]))) {
            add("supportedAspectRatios", translate("generation.videoConstraintRatiosRequired"));
        }
    }
    if (issues.length || !constraints) return issues;
    const minimum = constraints.minimumDurationSeconds!;
    const maximum = constraints.maximumDurationSeconds!;
    if (minimum > maximum) add("maximumDurationSeconds", translate("generation.videoConstraintRangeOrder"));
    if (singleVideo) return issues;
    const { minimumImageCount: minimumImages, maximumImageCount: maximumImages } = constraints as Required<VideoGenerationConstraints>;
    if (minimumImages! > maximumImages!) add("maximumImageCount", translate("generation.videoConstraintRangeOrder"));
    if (mode === "text-to-video" && (minimumImages !== 0 || maximumImages !== 0)
        || mode === "first-last-frame-to-video" && (minimumImages !== 2 || maximumImages !== 2)
        || mode === "image-to-video" && minimumImages! < 1) add("minimumImageCount", translate("generation.videoConstraintImageModeConflict"));
    const maxAudio = constraints.maximumAudioCount ?? 0;
    if (!audioEnabled && (mode === "reference-to-video" ? constraints.maximumAudioCount !== 0 : maxAudio !== 0)) {
        add("maximumAudioCount", translate("generation.videoConstraintAudioSwitchConflict"));
    }
    if (mode === "reference-to-video") {
        if (maximumImages! + constraints.maximumVideoCount! + maxAudio < 1) add("maximumImageCount", translate("generation.videoConstraintReferenceRequired"));
    }
    return issues;
}

/** 校验模型级音频输入开关：开启时至少需要一个已启用的标准模式将 maximumAudioCount 设为大于 0。 */
export function videoAudioConstraintModelIssue(
    capabilities: string[],
    constraintsByMode?: Partial<Record<VideoGenerationMode, VideoGenerationConstraints | null | undefined>>,
): string {
    if (!capabilities.includes("audio-input")) return "";
    const anyAllowed = AUDIO_CAPABLE_VIDEO_MODES.some(
        (mode) => capabilities.includes(mode) && (constraintsByMode?.[mode]?.maximumAudioCount ?? 0) >= 1,
    );
    return anyAllowed ? "" : translate("generation.videoConstraintAudioAtLeastOneMode");
}

/** 判断指定视频模型在某个生成模式下是否支持接收音频参考输入。 */
export function videoModelSupportsAudioInMode(config: AiConfig, model: string | undefined, mode: VideoGenerationMode): boolean {
    if (!model || !isAudioCapableVideoMode(mode)) return false;
    const modelConfig = readVideoModelConfiguration(config, model);
    const capabilityEntry = config.modelCapabilities.find((item) => item.model === model);
    const capabilities = capabilityEntry?.capabilities || modelConfig?.capabilities || [];
    if (!capabilities.includes("audio-input") || !capabilities.includes(mode)) return false;
    if (modelConfig?.isCustomModel) {
        return (modelConfig.videoGenerationConstraints?.[mode]?.maximumAudioCount ?? 0) > 0;
    }
    return (modelConfig?.videoBillingConfiguration?.maximumReferenceAudioCount ?? 3) > 0;
}

/** 返回指定视频模型支持接收音频参考输入的所有标准生成模式。 */
export function audioSupportedModesForVideoModel(config: AiConfig, model: string | undefined): VideoGenerationMode[] {
    return AUDIO_CAPABLE_VIDEO_MODES.filter((mode) => videoModelSupportsAudioInMode(config, model, mode));
}

/** 读取当前模式的有效时长区间，缺失或无效时返回空值。 */
export function readVideoModeDurationRange(constraints?: VideoGenerationConstraints | null) {
    const minimum = constraints?.minimumDurationSeconds;
    const maximum = constraints?.maximumDurationSeconds;
    if (typeof minimum !== "number" || !Number.isSafeInteger(minimum) || minimum < 1
        || typeof maximum !== "number" || !Number.isSafeInteger(maximum) || maximum < minimum || maximum > 2147483647) return null;
    return { min: minimum, max: maximum };
}

type VideoConstraintInput = {
    config: AiConfig;
    model?: string;
    mode?: VideoGenerationMode;
    size?: string;
    seconds?: string | number;
    imageCount?: number;
    videoCount?: number;
    audioCount?: number;
    /** 添加素材时只校验上限，允许用户逐步补足最小数量。 */
    addingReferences?: boolean;
    /** 纯报价预览可以缺少素材，但已有素材仍需要满足上限。 */
    requireReferences?: boolean;
};

/** 按同一份公开配置检查参数和素材，非自定义模型继续使用既有协议规则。 */
export function readVideoGenerationConstraintIssue(input: VideoConstraintInput): string {
    const { config } = input;
    const model = readVideoModelConfiguration(config, input.model);
    if (!model?.isCustomModel) return "";
    const mode = input.mode || config.videoGenerationMode;
    if (!model.capabilities.includes(mode)) return translate("generation.selectedVideoModeIsNotConfigured");
    const constraints = model.videoGenerationConstraints?.[mode];
    const configurationIssue = videoConstraintConfigurationIssues(mode, constraints, model.capabilities.includes("audio-input"))[0];
    if (configurationIssue || !constraints) return translate("generation.videoConstraintConfigurationMissing", { mode, reason: configurationIssue?.message || "" });
    if (!input.addingReferences) {
        const minimum = constraints.minimumDurationSeconds!;
        const maximum = constraints.maximumDurationSeconds!;
        const seconds = Number(input.seconds ?? config.videoSeconds);
        if (!Number.isSafeInteger(seconds) || seconds < minimum || seconds > maximum) return translate("generation.videoConstraintDurationRange", { minimum, maximum, current: String(input.seconds ?? config.videoSeconds) });
        if (!isSingleVideoMode(mode)) {
            const size = input.size ?? config.size;
            if (!constraints.supportedAspectRatios!.includes(size)) return translate("generation.videoConstraintAspectRatio", { supported: constraints.supportedAspectRatios!.map((ratio) => ratio === "auto" ? translate("generation.videoConstraintAutomatic") : ratio).join("、"), current: size });
        }
    }
    const images = input.imageCount ?? 0;
    const videos = input.videoCount ?? 0;
    const audios = input.audioCount ?? 0;
    if (isSingleVideoMode(mode)) {
        if (images > 0 || audios > 0 || videos > 1 || !input.addingReferences && input.requireReferences !== false && videos !== 1) {
            return translate(mode === "deep-motion-capture" ? "generation.motionCaptureInput" : "generation.videoUpscaleRequiresExactlyOneVideo");
        }
        return "";
    }
    if (images > constraints.maximumImageCount! || !input.addingReferences && input.requireReferences !== false && images < constraints.minimumImageCount!) return translate("generation.videoConstraintImageRange", { minimum: constraints.minimumImageCount!, maximum: constraints.maximumImageCount!, current: images });
    const maxAudios = constraints.maximumAudioCount ?? 0;
    if (audios > maxAudios) return translate("generation.videoConstraintAudioMaximum", { maximum: maxAudios, current: audios });
    if (mode === "reference-to-video") {
        if (videos > constraints.maximumVideoCount!) return translate("generation.videoConstraintVideoMaximum", { maximum: constraints.maximumVideoCount!, current: videos });
    }
    if (!input.addingReferences && input.requireReferences !== false && mode === "reference-to-video" && images + videos + audios === 0) return translate("generation.universalReferenceNeedsAtLeastOneAsset");
    if (mode !== "reference-to-video" && videos > 0) return translate("generation.imageToVideoCannotIncludeVideoReferences");
    return "";
}
