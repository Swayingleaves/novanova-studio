import { modelOptionName, resolveModelRequestConfig, type AiConfig } from "@/features/settings/stores/use-config-store";
import { findSeedAudioVoice } from "./evolink-seed-audio-voices";

export type EvolinkSeedAudioMode =
    | "audio-generation"
    | "video-to-audio"
    | "video-dubbing"
    | "audio-separation";

export type SeedAudioFormat = "mp3" | "wav" | "ogg_opus";
export type SeedAudioSampleRate = 8000 | 16000 | 24000 | 32000 | 44100 | 48000;
export type SeedAudioDialogueEnhancement = "off" | "low" | "medium" | "high";

export type SeedAudioGlossaryEntry = {
    source: string;
    target: string;
};

export type SeedAudioSlot =
    | { type: "audio"; refIndex: number }
    | { type: "speaker"; voiceId: string };

export type SeedAudioSettings = {
    format?: SeedAudioFormat;
    sampleRate?: SeedAudioSampleRate;
    speechRate?: number;
    loudnessRate?: number;
    pitchRate?: number;
    subtitles?: boolean;
    sourceSubtitles?: boolean;
    returnVideo?: boolean;
    targetLanguage?: string;
    dialogueEnhancement?: SeedAudioDialogueEnhancement | "";
    translationControlMode?: "none" | "glossary" | "subtitle";
    glossaries?: SeedAudioGlossaryEntry[];
    customSubtitleStorageKey?: string;
    customSubtitleUrl?: string;
    customSubtitleName?: string;
    audioSlots?: SeedAudioSlot[];
};

export type SeedAudioModeSpec = {
    mode: EvolinkSeedAudioMode;
    modelName: string;
    label: string;
    description: string;
    promptRequired: boolean;
    promptHidden: boolean;
    maxImages: number;
    minVideos: number;
    maxVideos: number;
    minVideoDurationSeconds?: number;
    maxVideoDurationSeconds?: number;
    minSourceAudios: number;
    maxAudios: number;
    maxAudioBytes?: number;
    minAudioDurationSeconds?: number;
    maxAudioDurationSeconds?: number;
    allowSpeakers: boolean;
    imageAudioMutuallyExclusive: boolean;
    supportsSpeechControls: boolean;
    supportsSubtitles: boolean;
    supportsSourceSubtitles: boolean;
    supportsReturnVideo: boolean;
    defaultReturnVideo: boolean;
    supportsTargetLanguage: boolean;
    supportsDialogueEnhancement: boolean;
    supportsTranslationControl: boolean;
};

export const SEED_AUDIO_MODEL_NAMES = {
    "audio-generation": "seed-audio-1.5",
    "video-to-audio": "seed-audio-1.5-video-to-audio",
    "video-dubbing": "seed-audio-1.5-video-dubbing",
    "audio-separation": "seed-audio-1.5-audio-separation",
} as const;

const MODEL_NAME_TO_MODE: Record<string, EvolinkSeedAudioMode> = {
    "seed-audio-1.5": "audio-generation",
    "seed-audio-1.5-video-to-audio": "video-to-audio",
    "seed-audio-1.5-video-dubbing": "video-dubbing",
    "seed-audio-1.5-audio-separation": "audio-separation",
};

export const SEED_AUDIO_MODE_SPECS: Record<EvolinkSeedAudioMode, SeedAudioModeSpec> = {
    "audio-generation": {
        mode: "audio-generation",
        modelName: "seed-audio-1.5",
        label: "音频生成",
        description: "通过文本、参考图片或最多 6 个音色/参考音频合成语音与音效",
        promptRequired: true,
        promptHidden: false,
        maxImages: 1,
        minVideos: 0,
        maxVideos: 0,
        minSourceAudios: 0,
        maxAudios: 6,
        allowSpeakers: true,
        imageAudioMutuallyExclusive: true,
        supportsSpeechControls: true,
        supportsSubtitles: true,
        supportsSourceSubtitles: false,
        supportsReturnVideo: false,
        defaultReturnVideo: false,
        supportsTargetLanguage: false,
        supportsDialogueEnhancement: false,
        supportsTranslationControl: false,
    },
    "video-to-audio": {
        mode: "video-to-audio",
        modelName: "seed-audio-1.5-video-to-audio",
        label: "按视频配音",
        description: "为 4~360 秒视频生成契合画面的对白、音效或背景配乐",
        promptRequired: true,
        promptHidden: false,
        maxImages: 0,
        minVideos: 1,
        maxVideos: 1,
        minVideoDurationSeconds: 4,
        maxVideoDurationSeconds: 360,
        minSourceAudios: 0,
        maxAudios: 6,
        allowSpeakers: true,
        imageAudioMutuallyExclusive: false,
        supportsSpeechControls: true,
        supportsSubtitles: true,
        supportsSourceSubtitles: false,
        supportsReturnVideo: true,
        defaultReturnVideo: false,
        supportsTargetLanguage: false,
        supportsDialogueEnhancement: false,
        supportsTranslationControl: false,
    },
    "video-dubbing": {
        mode: "video-dubbing",
        modelName: "seed-audio-1.5-video-dubbing",
        label: "视频译配",
        description: "将 4~360 秒视频译制为目标语言并保留原角色音色特征，无需输入提示词",
        promptRequired: false,
        promptHidden: true,
        maxImages: 0,
        minVideos: 1,
        maxVideos: 1,
        minVideoDurationSeconds: 4,
        maxVideoDurationSeconds: 360,
        minSourceAudios: 0,
        maxAudios: 0,
        allowSpeakers: false,
        imageAudioMutuallyExclusive: false,
        supportsSpeechControls: false,
        supportsSubtitles: true,
        supportsSourceSubtitles: true,
        supportsReturnVideo: true,
        defaultReturnVideo: true,
        supportsTargetLanguage: true,
        supportsDialogueEnhancement: true,
        supportsTranslationControl: true,
    },
    "audio-separation": {
        mode: "audio-separation",
        modelName: "seed-audio-1.5-audio-separation",
        label: "音轨分离",
        description: "从 2~360 秒源音频（≤90MB）中按指令分离人声、配乐或音效轨",
        promptRequired: true,
        promptHidden: false,
        maxImages: 0,
        minVideos: 0,
        maxVideos: 0,
        minSourceAudios: 1,
        maxAudios: 1,
        maxAudioBytes: 90 * 1024 * 1024,
        minAudioDurationSeconds: 2,
        maxAudioDurationSeconds: 360,
        allowSpeakers: false,
        imageAudioMutuallyExclusive: false,
        supportsSpeechControls: false,
        supportsSubtitles: false,
        supportsSourceSubtitles: false,
        supportsReturnVideo: false,
        defaultReturnVideo: false,
        supportsTargetLanguage: false,
        supportsDialogueEnhancement: false,
        supportsTranslationControl: false,
    },
};

export const SEED_AUDIO_FORMATS: readonly { value: SeedAudioFormat; label: string; mimeType: string; ext: string }[] = [
    { value: "mp3", label: "MP3", mimeType: "audio/mpeg", ext: "mp3" },
    { value: "wav", label: "WAV", mimeType: "audio/wav", ext: "wav" },
    { value: "ogg_opus", label: "OGG Opus", mimeType: "audio/ogg", ext: "ogg" },
];

export const SEED_AUDIO_SAMPLE_RATES: readonly { value: SeedAudioSampleRate; label: string }[] = [
    { value: 8000, label: "8 kHz" },
    { value: 16000, label: "16 kHz" },
    { value: 24000, label: "24 kHz" },
    { value: 32000, label: "32 kHz" },
    { value: 44100, label: "44.1 kHz" },
    { value: 48000, label: "48 kHz" },
];

export const SEED_AUDIO_DIALOGUE_ENHANCEMENT_OPTIONS: readonly { value: SeedAudioDialogueEnhancement | ""; label: string }[] = [
    { value: "", label: "默认" },
    { value: "off", label: "关闭" },
    { value: "low", label: "低" },
    { value: "medium", label: "中" },
    { value: "high", label: "高" },
];

export const SEED_AUDIO_TARGET_LANGUAGES: readonly { code: string; label: string }[] = [
    { code: "zh", label: "中文 (zh)" },
    { code: "en", label: "英语 (en)" },
    { code: "ja", label: "日语 (ja)" },
    { code: "ko", label: "韩语 (ko)" },
    { code: "de", label: "德语 (de)" },
    { code: "fr", label: "法语 (fr)" },
    { code: "pt-BR", label: "葡萄牙语 - 巴西 (pt-BR)" },
    { code: "pt-PT", label: "葡萄牙语 - 葡萄牙 (pt-PT)" },
    { code: "es-ES", label: "西班牙语 - 西班牙 (es-ES)" },
    { code: "es-MX", label: "西班牙语 - 墨西哥 (es-MX)" },
    { code: "th", label: "泰语 (th)" },
    { code: "id", label: "印尼语 (id)" },
    { code: "vi", label: "越南语 (vi)" },
    { code: "ms", label: "马来语 (ms)" },
    { code: "fil", label: "菲律宾语 (fil)" },
    { code: "it", label: "意大利语 (it)" },
    { code: "ru", label: "俄语 (ru)" },
    { code: "nl", label: "荷兰语 (nl)" },
    { code: "pl", label: "波兰语 (pl)" },
    { code: "tr", label: "土耳其语 (tr)" },
    { code: "sv", label: "瑞典语 (sv)" },
    { code: "ar", label: "阿拉伯语 (ar)" },
    { code: "fi", label: "芬兰语 (fi)" },
    { code: "da", label: "丹麦语 (da)" },
    { code: "no", label: "挪威语 (no)" },
    { code: "cs", label: "捷克语 (cs)" },
    { code: "hu", label: "匈牙利语 (hu)" },
    { code: "el", label: "希腊语 (el)" },
    { code: "ro", label: "罗马尼亚语 (ro)" },
    { code: "hi", label: "印地语 (hi)" },
];

const SEED_AUDIO_TARGET_LANGUAGE_SET = new Set(SEED_AUDIO_TARGET_LANGUAGES.map((item) => item.code));
const SEED_AUDIO_FORMAT_SET = new Set<string>(SEED_AUDIO_FORMATS.map((item) => item.value));
const SEED_AUDIO_SAMPLE_RATE_SET = new Set<number>(SEED_AUDIO_SAMPLE_RATES.map((item) => item.value));

export const SEED_AUDIO_SEPARATION_TEMPLATES: readonly { label: string; prompt: string }[] = [
    { label: "提取人声", prompt: "请分离并保留清晰的人声轨，去除背景音乐和环境音效。" },
    { label: "提取背景音乐", prompt: "请分离并保留背景音乐（BGM），去除人声和杂音。" },
    { label: "提取环境音效", prompt: "请分离并保留环境音效与动作拟音，去除人声和配乐。" },
    { label: "人声与伴奏分离", prompt: "请将音频分离为人声轨和伴奏轨。" },
];

export const SEED_AUDIO_MAX_GLOSSARIES = 1000;
export const SEED_AUDIO_MAX_SLOTS = 6;

const TRACK_TYPE_LABELS: Record<string, string> = {
    mixed: "主音轨",
    main: "主音轨",
    vocal: "人声",
    vocals: "人声",
    voice: "人声",
    dialogue: "对白",
    speech: "人声",
    speaker: "人声",
    bgm: "配乐",
    music: "背景音乐",
    accompaniment: "伴奏",
    instrumental: "伴奏",
    sfx: "音效",
    effect: "音效",
    effects: "音效",
    ambience: "环境声",
    ambient: "环境声",
    foley: "拟音",
    other: "其他音轨",
};

/** 将后端返回的 trackType 转为中文紧凑标签。 */
export function formatTrackTypeLabel(trackType?: string | null, index = 0): string {
    const raw = (trackType ?? "").trim().toLowerCase();
    if (raw && TRACK_TYPE_LABELS[raw]) return TRACK_TYPE_LABELS[raw];
    if (raw) return trackType!.trim();
    return index === 0 ? "主音轨" : `音轨 ${index + 1}`;
}

/**
 * 识别当前模型是否为 Evolink 渠道官方内置的 Seed Audio 1.5 四模型之一。
 * 严格约束：apiFormat === "evolink" && !isCustomModel && 精确命中 4 个官方模型名。
 */
export function resolveEvolinkSeedAudioMode(
    config: Pick<AiConfig, "channels" | "modelCosts" | "models" | "imageModels" | "videoModels" | "textModels" | "audioModels" | "modelDisplayNames" | "modelIcons" | "modelCapabilities" | "videoModelBillingConfigurations"> & Partial<AiConfig>,
    model: string | null | undefined,
): EvolinkSeedAudioMode | null {
    const trimmed = (model ?? "").trim();
    if (!trimmed) return null;
    const rawName = modelOptionName(trimmed).trim().toLowerCase();
    const mode = MODEL_NAME_TO_MODE[rawName];
    if (!mode) return null;

    const costEntry =
        config.modelCosts?.find((item) => item.model === trimmed && item.taskType === "audio")
        || config.modelCosts?.find((item) => item.model === trimmed);
    if (costEntry?.isCustomModel) return null;

    const resolved = resolveModelRequestConfig(config as AiConfig, trimmed);
    if (resolved.apiFormat !== "evolink") return null;
    return mode;
}

/** 判断指定选项是否为 Evolink Seed Audio 1.5 音频模型。 */
export function isEvolinkSeedAudioModel(
    config: Partial<AiConfig>,
    model: string | null | undefined,
): boolean {
    return resolveEvolinkSeedAudioMode(config as AiConfig, model) !== null;
}

/** 创建指定模式的默认 Seed Audio 1.5 设置。 */
export function createDefaultSeedAudioSettings(mode: EvolinkSeedAudioMode): SeedAudioSettings {
    const spec = SEED_AUDIO_MODE_SPECS[mode];
    return {
        format: "mp3",
        sampleRate: 44100,
        speechRate: 0,
        loudnessRate: 0,
        pitchRate: 0,
        subtitles: false,
        sourceSubtitles: false,
        returnVideo: spec.defaultReturnVideo,
        targetLanguage: mode === "video-dubbing" ? "en" : undefined,
        dialogueEnhancement: "",
        translationControlMode: "none",
        glossaries: [],
        audioSlots: [],
    };
}

/**
 * 归一化 Seed Audio 设置（兼容历史画布数据、ogg_opus 自动锁定 48kHz、范围钳制）。
 */
export function normalizeSeedAudioSettings(
    mode: EvolinkSeedAudioMode,
    input?: SeedAudioSettings | null,
): SeedAudioSettings {
    const spec = SEED_AUDIO_MODE_SPECS[mode];
    const format: SeedAudioFormat = input?.format && SEED_AUDIO_FORMAT_SET.has(input.format)
        ? input.format
        : "mp3";
    const requestedRate = input?.sampleRate && SEED_AUDIO_SAMPLE_RATE_SET.has(input.sampleRate)
        ? input.sampleRate
        : 44100;
    const sampleRate: SeedAudioSampleRate = format === "ogg_opus" ? 48000 : requestedRate;
    const clampInt = (val: unknown, min: number, max: number, fallback: number) => {
        const num = typeof val === "number" && Number.isFinite(val) ? Math.round(val) : fallback;
        return Math.min(max, Math.max(min, num));
    };
    const translationControlMode =
        input?.translationControlMode === "glossary" || input?.translationControlMode === "subtitle"
            ? input.translationControlMode
            : input?.customSubtitleStorageKey || input?.customSubtitleUrl
                ? "subtitle"
                : input?.glossaries?.length
                    ? "glossary"
                    : "none";

    return {
        format,
        sampleRate,
        speechRate: clampInt(input?.speechRate, -50, 100, 0),
        loudnessRate: clampInt(input?.loudnessRate, -50, 100, 0),
        pitchRate: clampInt(input?.pitchRate, -12, 12, 0),
        subtitles: Boolean(input?.subtitles),
        sourceSubtitles: Boolean(input?.sourceSubtitles),
        returnVideo: typeof input?.returnVideo === "boolean" ? input.returnVideo : spec.defaultReturnVideo,
        targetLanguage: input?.targetLanguage ?? (mode === "video-dubbing" ? "en" : undefined),
        dialogueEnhancement: input?.dialogueEnhancement ?? "",
        translationControlMode,
        glossaries: Array.isArray(input?.glossaries) ? input.glossaries.slice(0, SEED_AUDIO_MAX_GLOSSARIES) : [],
        customSubtitleStorageKey: input?.customSubtitleStorageKey?.trim() || undefined,
        customSubtitleUrl: input?.customSubtitleUrl?.trim() || undefined,
        customSubtitleName: input?.customSubtitleName?.trim() || undefined,
        audioSlots: Array.isArray(input?.audioSlots) ? input.audioSlots : [],
    };
}

/**
 * 同步混合槽位列表与当前真实参考音频数量：
 * 1. 移除越界或重复的音频引用槽位；
 * 2. 若允许音色，保留所有有效 speaker 槽位及顺序；若不允许（如音轨分离）则移除 speaker；
 * 3. 自动把尚未入槽的新连线音频追加到末尾；
 * 4. 严格保留用户调整的「音频 + 音色」混排顺序。
 */
export function reconcileSeedAudioSlots(
    currentSlots: readonly SeedAudioSlot[] | undefined,
    audioReferenceCount: number,
    options: { allowSpeakers?: boolean } = {},
): SeedAudioSlot[] {
    const allowSpeakers = options.allowSpeakers !== false;
    const count = Math.max(0, Math.floor(audioReferenceCount));
    const seenAudio = new Set<number>();
    const seenSpeaker = new Set<string>();
    const next: SeedAudioSlot[] = [];

    for (const slot of currentSlots ?? []) {
        if (!slot) continue;
        if (slot.type === "audio") {
            if (
                Number.isInteger(slot.refIndex)
                && slot.refIndex >= 0
                && slot.refIndex < count
                && !seenAudio.has(slot.refIndex)
            ) {
                seenAudio.add(slot.refIndex);
                next.push({ type: "audio", refIndex: slot.refIndex });
            }
        } else if (slot.type === "speaker" && allowSpeakers) {
            const voiceId = (slot.voiceId ?? "").trim();
            if (voiceId && !seenSpeaker.has(voiceId)) {
                seenSpeaker.add(voiceId);
                next.push({ type: "speaker", voiceId });
            }
        }
    }

    for (let i = 0; i < count; i += 1) {
        if (!seenAudio.has(i)) {
            next.push({ type: "audio", refIndex: i });
        }
    }

    return next;
}

export type SeedAudioValidationInput = {
    mode: EvolinkSeedAudioMode;
    prompt: string;
    imageCount: number;
    videoCount: number;
    videoDurationsSeconds?: Array<number | undefined>;
    audioCount: number;
    audioDurationsSeconds?: Array<number | undefined>;
    audioSizesBytes?: Array<number | undefined>;
    settings?: SeedAudioSettings | null;
};

export type SeedAudioValidationResult = {
    valid: boolean;
    errors: string[];
};

/** 校验 Seed Audio 1.5 四模式的输入与参数约束，返回明确中文错误信息。 */
export function validateSeedAudioGeneration(input: SeedAudioValidationInput): SeedAudioValidationResult {
    const spec = SEED_AUDIO_MODE_SPECS[input.mode];
    const normalized = normalizeSeedAudioSettings(input.mode, input.settings);
    const slots = reconcileSeedAudioSlots(normalized.audioSlots, input.audioCount, { allowSpeakers: spec.allowSpeakers });
    const speakerCount = slots.filter((slot) => slot.type === "speaker").length;
    const totalAudioUnits = input.audioCount + speakerCount;
    const errors: string[] = [];

    if (spec.promptRequired && !input.prompt.trim()) {
        errors.push("请输入提示词");
    }

    if (spec.maxImages === 0 && input.imageCount > 0) {
        errors.push(`当前模式「${spec.label}」不支持图片参考，请先断开图片连线`);
    } else if (spec.maxImages > 0 && input.imageCount > spec.maxImages) {
        errors.push(`最多支持 ${spec.maxImages} 张参考图片`);
    }

    if (spec.maxVideos === 0 && input.videoCount > 0) {
        errors.push(`当前模式「${spec.label}」不支持视频参考，请先断开视频连线`);
    } else if (spec.minVideos > 0 && input.videoCount < spec.minVideos) {
        errors.push(`请至少连接或上传 ${spec.minVideos} 个参考视频`);
    } else if (spec.maxVideos > 0 && input.videoCount > spec.maxVideos) {
        errors.push(`最多支持 ${spec.maxVideos} 个参考视频`);
    }

    if (spec.minVideoDurationSeconds && spec.maxVideoDurationSeconds && input.videoDurationsSeconds) {
        for (const duration of input.videoDurationsSeconds) {
            if (typeof duration === "number" && Number.isFinite(duration) && duration > 0) {
                if (duration < spec.minVideoDurationSeconds || duration > spec.maxVideoDurationSeconds) {
                    errors.push(`参考视频时长需在 ${spec.minVideoDurationSeconds}~${spec.maxVideoDurationSeconds} 秒之间`);
                    break;
                }
            }
        }
    }

    if (spec.imageAudioMutuallyExclusive && input.imageCount > 0 && totalAudioUnits > 0) {
        errors.push("参考图片与参考音频/音色不能同时使用，请移除其中一类");
    }

    if (!spec.allowSpeakers) {
        const rawSpeakers = (input.settings?.audioSlots ?? []).filter((slot) => slot.type === "speaker").length;
        if (rawSpeakers > 0) {
            errors.push(`当前模式「${spec.label}」不支持内置音色`);
        }
    }

    if (spec.minSourceAudios > 0 && input.audioCount < spec.minSourceAudios) {
        errors.push(`请连接或上传 ${spec.minSourceAudios} 个待分离源音频`);
    }
    if (spec.maxAudios === 0 && totalAudioUnits > 0) {
        errors.push(`当前模式「${spec.label}」不支持参考音频或音色`);
    } else if (spec.maxAudios > 0 && totalAudioUnits > spec.maxAudios) {
        errors.push(`参考音频与内置音色合计最多 ${spec.maxAudios} 项`);
    }

    if (spec.maxAudioBytes && input.audioSizesBytes) {
        for (const size of input.audioSizesBytes) {
            if (typeof size === "number" && size > spec.maxAudioBytes) {
                errors.push(`源音频大小不能超过 ${Math.round(spec.maxAudioBytes / (1024 * 1024))}MB`);
                break;
            }
        }
    }

    if (spec.minAudioDurationSeconds && spec.maxAudioDurationSeconds && input.audioDurationsSeconds) {
        for (const duration of input.audioDurationsSeconds) {
            if (typeof duration === "number" && Number.isFinite(duration) && duration > 0) {
                if (duration < spec.minAudioDurationSeconds || duration > spec.maxAudioDurationSeconds) {
                    errors.push(`源音频时长需在 ${spec.minAudioDurationSeconds}~${spec.maxAudioDurationSeconds} 秒之间`);
                    break;
                }
            }
        }
    }

    if (spec.supportsTargetLanguage) {
        const targetLanguage = (normalized.targetLanguage ?? "").trim();
        if (!targetLanguage || !SEED_AUDIO_TARGET_LANGUAGE_SET.has(targetLanguage)) {
            errors.push("请选择有效的目标语言");
        }
    }

    if (spec.supportsTranslationControl) {
        const hasGlossaries = normalized.translationControlMode === "glossary"
            && (normalized.glossaries?.some((g) => g.source.trim() && g.target.trim()) ?? false);
        const hasCustomSubtitle = normalized.translationControlMode === "subtitle"
            && Boolean(normalized.customSubtitleStorageKey || normalized.customSubtitleUrl);
        if (hasGlossaries && hasCustomSubtitle) {
            errors.push("术语表与自定义 SRT 字幕不能同时使用");
        }
        if ((normalized.glossaries?.length ?? 0) > SEED_AUDIO_MAX_GLOSSARIES) {
            errors.push(`术语表最多支持 ${SEED_AUDIO_MAX_GLOSSARIES} 对词条`);
        }
        if (normalized.translationControlMode === "subtitle" && normalized.customSubtitleUrl && !/^https?:\/\//i.test(normalized.customSubtitleUrl)) {
            errors.push("自定义字幕 URL 需以 http:// 或 https:// 开头");
        }
    }

    return { valid: errors.length === 0, errors };
}

export type SeedAudioTaskSlotPayload =
    | { kind: "audio"; refIndex: number }
    | { kind: "speaker"; voiceType: string };

/** 构造提交给后端 createAiTask 的 parameters.seedAudio 载荷（仅含该模式合法字段，audioSlots 按后端契约映射）。 */
export function buildSeedAudioTaskParameters(
    mode: EvolinkSeedAudioMode,
    input: {
        audioReferenceCount: number;
        settings?: SeedAudioSettings | null;
    },
): Record<string, unknown> {
    const spec = SEED_AUDIO_MODE_SPECS[mode];
    const normalized = normalizeSeedAudioSettings(mode, input.settings);
    const seedAudio: Record<string, unknown> = {
        format: normalized.format,
        sampleRate: normalized.sampleRate,
    };

    if (spec.supportsSpeechControls) {
        seedAudio.speechRate = normalized.speechRate ?? 0;
        seedAudio.loudnessRate = normalized.loudnessRate ?? 0;
        seedAudio.pitchRate = normalized.pitchRate ?? 0;
    }

    if (spec.supportsSubtitles) {
        seedAudio.subtitles = Boolean(normalized.subtitles);
    }

    if (spec.supportsSourceSubtitles) {
        seedAudio.sourceSubtitles = Boolean(normalized.sourceSubtitles);
    }

    if (spec.supportsReturnVideo) {
        seedAudio.returnVideo = Boolean(normalized.returnVideo);
    }

    if (spec.supportsTargetLanguage && normalized.targetLanguage) {
        seedAudio.targetLanguage = normalized.targetLanguage;
    }

    if (spec.supportsDialogueEnhancement && normalized.dialogueEnhancement) {
        seedAudio.dialogueEnhancement = normalized.dialogueEnhancement;
    }

    if (spec.supportsTranslationControl) {
        if (normalized.translationControlMode === "glossary") {
            const validGlossaries = (normalized.glossaries ?? [])
                .map((entry) => ({ source: entry.source.trim(), target: entry.target.trim() }))
                .filter((entry) => entry.source && entry.target)
                .slice(0, SEED_AUDIO_MAX_GLOSSARIES);
            if (validGlossaries.length > 0) {
                seedAudio.glossaries = validGlossaries;
            }
        } else if (normalized.translationControlMode === "subtitle") {
            if (normalized.customSubtitleStorageKey) {
                seedAudio.customSubtitleStorageKey = normalized.customSubtitleStorageKey;
            } else if (normalized.customSubtitleUrl) {
                seedAudio.customSubtitleUrl = normalized.customSubtitleUrl;
            }
        }
    }

    if (spec.allowSpeakers || input.audioReferenceCount > 0) {
        const slots = reconcileSeedAudioSlots(normalized.audioSlots, input.audioReferenceCount, {
            allowSpeakers: spec.allowSpeakers,
        });
        if (slots.length > 0) {
            const payloadSlots: SeedAudioTaskSlotPayload[] = slots.map((slot) =>
                slot.type === "audio"
                    ? { kind: "audio", refIndex: slot.refIndex }
                    : { kind: "speaker", voiceType: slot.voiceId },
            );
            seedAudio.audioSlots = payloadSlots;
        }
    }

    return seedAudio;
}

/** 批量粘贴解析术语表文本（支持 `源词=译词`、`源词:译词`、`源词\t译词`、`源词->译词`）。 */
export function parseSeedAudioGlossaryText(text: string): SeedAudioGlossaryEntry[] {
    const entries: SeedAudioGlossaryEntry[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const match = line.split(/\s*(?:->|=>|\t|=>|=|：|:)\s*/);
        if (match.length >= 2) {
            const source = match[0].trim();
            const target = match.slice(1).join(" ").trim();
            if (source && target) {
                entries.push({ source, target });
            }
        }
        if (entries.length >= SEED_AUDIO_MAX_GLOSSARIES) break;
    }
    return entries;
}

/** 获取音色显示名称，查不到官方名时回退 voiceId。 */
export function getSeedAudioSpeakerLabel(voiceId: string): string {
    const voice = findSeedAudioVoice(voiceId);
    return voice?.name || voiceId;
}

/** 去除 SRT 时间轴与序号，或从 JSONL 中提取纯文本。 */
export function extractSubtitlePlainText(content: string, format: string): string {
    const normalized = content.trim();
    if (!normalized) return "";
    if (format.toLowerCase() === "jsonl") {
        const lines: string[] = [];
        let charBuffer = "";
        const flushChars = () => {
            if (charBuffer) {
                lines.push(charBuffer);
                charBuffer = "";
            }
        };
        for (const raw of normalized.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) continue;
            try {
                const parsed = JSON.parse(line) as { char?: string; word?: string; text?: string; content?: string; subtitle?: string };
                if (typeof parsed.char === "string" && parsed.char.length > 0) {
                    charBuffer += parsed.char;
                    continue;
                }
                flushChars();
                const text = (parsed.word ?? parsed.text ?? parsed.content ?? parsed.subtitle ?? "").trim();
                if (text) lines.push(text);
            } catch {
                flushChars();
                lines.push(line);
            }
        }
        flushChars();
        return lines.join("\n");
    }
    return normalized
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => {
            if (!line) return false;
            if (/^\d+$/.test(line)) return false;
            if (/^\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{3}/.test(line)) return false;
            return true;
        })
        .join("\n");
}
