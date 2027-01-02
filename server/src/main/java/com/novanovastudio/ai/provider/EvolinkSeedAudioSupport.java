package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.common.TextUtils;
import com.novanovastudio.dto.AiTaskDtos;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.util.StringUtils;

/**
 * Evolink Seed Audio 1.5 系列（音频生成 / 按视频配音 / 视频翻配 / 分轨）协议解析、参数校验、请求体构造与结果解析工具。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-02 19:20
 */
public final class EvolinkSeedAudioSupport {

    /** 音色引用前缀。 */
    public static final String SPEAKER_PREFIX = "speaker://";

    /** 单次最多支持的参考图片数量（仅 seed-audio-1.5）。 */
    public static final int MAX_IMAGE_REFERENCES = 1;

    /** 单次最多支持的参考音频或音色槽位总数。 */
    public static final int MAX_AUDIO_SLOTS = 6;

    /** 视频翻配术语表最大条数。 */
    public static final int MAX_GLOSSARY_ITEMS = 1000;

    /** 参考音频单段最大字节数（15MB）。 */
    public static final long MAX_REFERENCE_AUDIO_BYTES = 15L * 1024 * 1024;

    /** 分轨源音频最大字节数（90MB）。 */
    public static final long MAX_SEPARATION_AUDIO_BYTES = 90L * 1024 * 1024;

    /** 参考音频单段最小时长（毫秒，2 秒）。 */
    public static final int MIN_REFERENCE_AUDIO_DURATION_MS = 2000;

    /** 参考音频单段最大时长（毫秒，30 秒）。 */
    public static final int MAX_REFERENCE_AUDIO_DURATION_MS = 30_000;

    /** 参考音频总时长上限（毫秒，180 秒）。 */
    public static final int MAX_TOTAL_REFERENCE_AUDIO_DURATION_MS = 180_000;

    /** 分轨源音频最小时长（毫秒，2 秒）。 */
    public static final int MIN_SEPARATION_AUDIO_DURATION_MS = 2000;

    /** 分轨源音频最大时长（毫秒，360 秒）。 */
    public static final int MAX_SEPARATION_AUDIO_DURATION_MS = 360_000;

    /** 输入视频最小时长（毫秒，4 秒）。 */
    public static final int MIN_VIDEO_DURATION_MS = 4000;

    /** 输入视频最大时长（毫秒，360 秒）。 */
    public static final int MAX_VIDEO_DURATION_MS = 360_000;

    /** 自定义字幕文件最大字节数（5MB）。 */
    public static final long MAX_CUSTOM_SUBTITLE_BYTES = 5L * 1024 * 1024;

    /** 音色编号格式（剥离 speaker:// 前缀后）。 */
    private static final Pattern VOICE_TYPE_PATTERN = Pattern.compile("^[a-zA-Z0-9._-]{1,128}$");

    /** 剥离已规范化参考音频标签外层反引号的正则。 */
    private static final Pattern BACKTICKED_REF_AUDIO_PATTERN = Pattern.compile("`参考音频(\\d+)`");

    /** 匹配未带“参考”前缀的音频编号标签（可含外层反引号），避免重入替换。 */
    private static final Pattern PLAIN_AUDIO_REF_PATTERN = Pattern.compile("`?(?<!参考)音频(\\d+)`?");

    /** 允许的输出音频格式。 */
    private static final Set<String> ALLOWED_FORMATS = Set.of("wav", "mp3", "ogg_opus", "pcm");

    /** 允许的输出采样率（Hz）。 */
    private static final Set<Integer> ALLOWED_SAMPLE_RATES = Set.of(8000, 16000, 24000, 32000, 44100, 48000);

    /** 允许的人声增强档位。 */
    private static final Set<String> ALLOWED_DIALOGUE_ENHANCEMENTS = Set.of("off", "low", "medium", "high");

    /** 视频翻配支持的 30 个目标语言代码（严格区分大小写）。 */
    public static final Set<String> TARGET_LANGUAGES = Set.of(
            "zh", "en", "ja", "ko", "de", "fr",
            "pt-BR", "pt-PT", "es-ES", "es-MX",
            "th", "id", "vi", "ms", "fil",
            "it", "ru", "nl", "pl", "tr",
            "sv", "ar", "fi", "da", "no",
            "cs", "hu", "el", "ro", "hi"
    );

    /** 禁止实例化工具类。 */
    private EvolinkSeedAudioSupport() {
    }

    /**
     * Evolink Seed Audio 1.5 的四种工作模式。
     *
     * @author   zhenglin.cn.cq@gmail.com
     * @date     2027-01-02 19:20
     */
    public enum Mode {
        /** 文/图/音色生成完整音频。 */
        GENERATION("generation", "seed-audio-1.5"),
        /** 按视频画面配音。 */
        VIDEO_TO_AUDIO("videoToAudio", "seed-audio-1.5-video-to-audio"),
        /** 视频多语言翻配。 */
        VIDEO_DUBBING("videoDubbing", "seed-audio-1.5-video-dubbing"),
        /** 混合音频分轨。 */
        AUDIO_SEPARATION("audioSeparation", "seed-audio-1.5-audio-separation");

        /** 透传给前后端的驼峰模式标识。 */
        private final String wireKey;
        /** 对应的 Evolink 精确模型名称。 */
        private final String modelName;

        /**
         * 构造 Seed Audio 1.5 工作模式枚举。
         *
         * @param wireKey String 驼峰模式标识
         * @param modelName String Evolink 模型名称
         */
        Mode(String wireKey, String modelName) {
            this.wireKey = wireKey;
            this.modelName = modelName;
        }

        /**
         * 获取驼峰模式标识。
         *
         * @return String 模式标识
         */
        public String wireKey() {
            return wireKey;
        }

        /**
         * 获取 Evolink 精确模型名称。
         *
         * @return String 模型名称
         */
        public String modelName() {
            return modelName;
        }
    }

    /**
     * 解析后的字幕文件引用。
     *
     * @param format String 字幕格式（如 srt、jsonl）
     * @param url String 字幕下载链接
     */
    public record SubtitleRef(String format, String url) {
    }

    /**
     * 解析后的单条生成音轨结果。
     *
     * @param audioUrl String 音频下载链接
     * @param videoUrl String 伴生视频下载链接（可选）
     * @param trackType String 音轨类型（如 speaker、sfx、bgm，可选）
     * @param description String 音轨描述名称（可选）
     * @param durationSeconds Double 音轨时长（秒，可选）
     * @param subtitles List<SubtitleRef> 目标/生成字幕列表
     * @param sourceSubtitles List<SubtitleRef> 原语言字幕列表
     */
    public record ParsedTrack(
            String audioUrl,
            String videoUrl,
            String trackType,
            String description,
            Double durationSeconds,
            List<SubtitleRef> subtitles,
            List<SubtitleRef> sourceSubtitles) {
    }

    /**
     * 按模型名称精确解析 Seed Audio 1.5 模式（去除首尾空白并忽略大小写）。
     *
     * @param model String 模型名称
     * @return Optional<Mode> 命中的模式，不匹配时返回空
     */
    public static Optional<Mode> resolveMode(String model) {
        if (model == null) {
            return Optional.empty();
        }
        String normalized = model.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "seed-audio-1.5" -> Optional.of(Mode.GENERATION);
            case "seed-audio-1.5-video-to-audio" -> Optional.of(Mode.VIDEO_TO_AUDIO);
            case "seed-audio-1.5-video-dubbing" -> Optional.of(Mode.VIDEO_DUBBING);
            case "seed-audio-1.5-audio-separation" -> Optional.of(Mode.AUDIO_SEPARATION);
            default -> Optional.empty();
        };
    }

    /**
     * 判断模型名是否属于 Evolink Seed Audio 1.5 系列。
     *
     * @param model String 模型名称
     * @return boolean 精确匹配 4 个 Seed Audio 1.5 模型之一时返回 true
     */
    public static boolean isSeedAudioModel(String model) {
        return resolveMode(model).isPresent();
    }

    /**
     * 判断模型名是否为 Evolink Seed Audio 1.5 视频翻配模型。
     *
     * @param model String 模型名称
     * @return boolean 为 seed-audio-1.5-video-dubbing 时返回 true
     */
    public static boolean isVideoDubbingModel(String model) {
        return resolveMode(model).filter(mode -> mode == Mode.VIDEO_DUBBING).isPresent();
    }

    /**
     * 从任务参数中兼容读取 {@code seedAudio} 嵌套对象。
     * <p>
     * 兼容 Fastjson2 {@link JSONObject} / {@link JSONArray} 与普通 {@link Map} / {@link List}，严禁强转具体实现类。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return Map<String, Object> 浅拷贝并规范化键名后的参数映射，未提供时返回空映射
     * @throws BusinessException seedAudio 存在但不是对象结构时抛出
     */
    public static Map<String, Object> readSeedAudioParameters(Map<String, Object> parameters) {
        if (parameters == null) {
            return Map.of();
        }
        Object raw = parameters.get("seedAudio");
        if (raw == null) {
            return Map.of();
        }
        if (!(raw instanceof Map<?, ?> rawMap)) {
            throw invalid("business.seedAudioInvalidParameters");
        }
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : rawMap.entrySet()) {
            if (entry.getKey() != null) {
                result.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
        return result;
    }

    /**
     * 完整校验 Seed Audio 1.5 请求参数、提示词必填性、素材数量、互斥规则与槽位结构。
     *
     * @param mode Mode 当前 Seed Audio 1.5 工作模式
     * @param request CreateAiTaskRequest 创建任务请求
     * @throws BusinessException 任意业务约束不满足时抛出
     */
    public static void validateRequest(Mode mode, AiTaskDtos.CreateAiTaskRequest request) {
        if (mode == null || request == null) {
            throw invalid("business.seedAudioInvalidParameters");
        }
        // 1. 提示词校验：仅视频翻配免 prompt，其余 3 个模式必填。
        if (mode != Mode.VIDEO_DUBBING && !StringUtils.hasText(request.prompt())) {
            throw invalid("business.promptIsRequired");
        }

        Map<String, Object> seedAudio = readSeedAudioParameters(request.parameters());
        List<AiTaskDtos.AiTaskMediaReference> imageRefs = safeList(request.references());
        List<AiTaskDtos.AiTaskMediaReference> videoRefs = safeList(request.videoReferences());
        List<AiTaskDtos.AiTaskMediaReference> audioRefs = safeList(request.audioReferences());
        List<Map<String, Object>> audioSlots = readMapList(seedAudio.get("audioSlots"), "audioSlots");

        // 2. 分模式校验素材数量与互斥规则。
        boolean hasAudioInput = !audioRefs.isEmpty() || !audioSlots.isEmpty();
        switch (mode) {
            case GENERATION -> {
                if (!videoRefs.isEmpty()) {
                    throw invalid("business.seedAudioVideoNotSupported", mode.modelName());
                }
                if (imageRefs.size() > MAX_IMAGE_REFERENCES) {
                    throw invalid("business.seedAudioTooManyImages", MAX_IMAGE_REFERENCES);
                }
                if (!imageRefs.isEmpty() && hasAudioInput) {
                    throw invalid("business.seedAudioImageAndAudioMutuallyExclusive");
                }
                validateAudioSlots(mode, audioRefs, audioSlots, MAX_AUDIO_SLOTS);
            }
            case VIDEO_TO_AUDIO -> {
                if (!imageRefs.isEmpty()) {
                    throw invalid("business.seedAudioImageNotSupported", mode.modelName());
                }
                if (videoRefs.size() != 1) {
                    throw invalid("business.seedAudioRequiresSingleVideo", mode.modelName());
                }
                validateAudioSlots(mode, audioRefs, audioSlots, MAX_AUDIO_SLOTS);
            }
            case VIDEO_DUBBING -> {
                if (!imageRefs.isEmpty()) {
                    throw invalid("business.seedAudioImageNotSupported", mode.modelName());
                }
                if (hasAudioInput) {
                    throw invalid("business.seedAudioAudioNotSupported", mode.modelName());
                }
                if (videoRefs.size() != 1) {
                    throw invalid("business.seedAudioRequiresSingleVideo", mode.modelName());
                }
            }
            case AUDIO_SEPARATION -> {
                if (!imageRefs.isEmpty()) {
                    throw invalid("business.seedAudioImageNotSupported", mode.modelName());
                }
                if (!videoRefs.isEmpty()) {
                    throw invalid("business.seedAudioVideoNotSupported", mode.modelName());
                }
                if (audioRefs.size() != 1) {
                    throw invalid("business.seedAudioRequiresSingleAudio", mode.modelName());
                }
                if (isSpeakerReference(audioRefs.get(0))) {
                    throw invalid("business.seedAudioSeparationForbidsSpeaker");
                }
                validateAudioSlots(mode, audioRefs, audioSlots, 1);
            }
        }

        // 3. 通用输出格式与采样率校验。
        String format = readTrimmedString(seedAudio, "format");
        String normalizedFormat = null;
        if (format != null) {
            normalizedFormat = format.toLowerCase(Locale.ROOT);
            if (!ALLOWED_FORMATS.contains(normalizedFormat)) {
                throw invalid("business.seedAudioInvalidFormat", format);
            }
        }
        Integer sampleRate = readInteger(seedAudio, "sampleRate");
        if (sampleRate != null) {
            if (!ALLOWED_SAMPLE_RATES.contains(sampleRate)) {
                throw invalid("business.seedAudioInvalidSampleRate", sampleRate);
            }
            if ("ogg_opus".equals(normalizedFormat) && sampleRate != 48000) {
                throw invalid("business.seedAudioOggOpusRequires48000");
            }
        }

        // 4. 韵律、字幕与伴生视频参数按模式严格限制。
        Integer speechRate = readInteger(seedAudio, "speechRate");
        Integer loudnessRate = readInteger(seedAudio, "loudnessRate");
        Integer pitchRate = readInteger(seedAudio, "pitchRate");
        Boolean subtitles = readBoolean(seedAudio, "subtitles");
        Boolean returnVideo = readBoolean(seedAudio, "returnVideo");
        Boolean sourceSubtitles = readBoolean(seedAudio, "sourceSubtitles");

        if (mode == Mode.GENERATION || mode == Mode.VIDEO_TO_AUDIO) {
            validateRange("speechRate", speechRate, -50, 100);
            validateRange("loudnessRate", loudnessRate, -50, 100);
            validateRange("pitchRate", pitchRate, -12, 12);
        } else {
            if (speechRate != null) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "speech_rate");
            }
            if (loudnessRate != null) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "loudness_rate");
            }
            if (pitchRate != null) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "pitch_rate");
            }
        }

        if (mode == Mode.AUDIO_SEPARATION && subtitles != null) {
            throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "subtitles");
        }
        if (mode != Mode.VIDEO_TO_AUDIO && mode != Mode.VIDEO_DUBBING && returnVideo != null) {
            throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "return_video");
        }
        if (mode != Mode.VIDEO_DUBBING && sourceSubtitles != null) {
            throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "source_subtitles");
        }

        // 5. 视频翻配专属参数校验。
        String targetLanguage = readTrimmedString(seedAudio, "targetLanguage");
        String dialogueEnhancement = readTrimmedString(seedAudio, "dialogueEnhancement");
        List<Map<String, Object>> glossaries = readMapList(seedAudio.get("glossaries"), "glossaries");
        String customSubtitleUrl = readTrimmedString(seedAudio, "customSubtitleUrl");
        String customSubtitleStorageKey = readTrimmedString(seedAudio, "customSubtitleStorageKey");

        if (mode == Mode.VIDEO_DUBBING) {
            // 语种代码严格区分大小写（例如 pt-BR 合法，pt-br 非法）。
            if (targetLanguage == null || !TARGET_LANGUAGES.contains(targetLanguage)) {
                throw invalid("business.seedAudioInvalidTargetLanguage", targetLanguage == null ? "" : targetLanguage);
            }
            if (dialogueEnhancement != null && !ALLOWED_DIALOGUE_ENHANCEMENTS.contains(dialogueEnhancement)) {
                throw invalid("business.seedAudioInvalidDialogueEnhancement", dialogueEnhancement);
            }
            boolean hasGlossaries = !glossaries.isEmpty();
            boolean hasCustomSubtitle = customSubtitleUrl != null || customSubtitleStorageKey != null;
            if (hasGlossaries && hasCustomSubtitle) {
                throw invalid("business.seedAudioGlossariesAndSubtitleMutuallyExclusive");
            }
            if (hasGlossaries) {
                validateGlossaries(glossaries);
            }
            if (customSubtitleUrl != null && !isHttpUrl(customSubtitleUrl)) {
                throw invalid("business.seedAudioInvalidCustomSubtitleUrl");
            }
        } else {
            if (targetLanguage != null) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "target_language");
            }
            if (dialogueEnhancement != null) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "dialogue_enhancement");
            }
            if (!glossaries.isEmpty()) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "glossaries");
            }
            if (customSubtitleUrl != null || customSubtitleStorageKey != null) {
                throw invalid("business.seedAudioUnsupportedParameter", mode.modelName(), "custom_subtitle_url");
            }
        }
    }

    /**
     * 按 {@code audioSlots} 顺序精确拼装上游 {@code audio_urls} 数组。
     * <p>
     * 若未提供 {@code audioSlots}，则直接返回已解析的参考音频 URL 列表。
     *
     * @param mode Mode 当前工作模式
     * @param seedAudio Map<String, Object> 已读取的 seedAudio 参数
     * @param resolvedAudioUrls List<String> 与 request.audioReferences 顺序对应的已解析公网 URL
     * @return List<String> 按槽位顺序拼装后的 audio_urls
     * @throws BusinessException 槽位引用越界或模式禁止 speaker 时抛出
     */
    public static List<String> assembleAudioUrls(
            Mode mode,
            Map<String, Object> seedAudio,
            List<String> resolvedAudioUrls) {
        List<String> safeUrls = resolvedAudioUrls == null ? List.of() : resolvedAudioUrls;
        List<Map<String, Object>> audioSlots = readMapList(seedAudio == null ? null : seedAudio.get("audioSlots"), "audioSlots");
        if (audioSlots.isEmpty()) {
            return List.copyOf(safeUrls);
        }
        List<String> assembled = new ArrayList<>(audioSlots.size());
        for (Map<String, Object> slot : audioSlots) {
            String kind = readTrimmedString(slot, "kind");
            if ("audio".equals(kind)) {
                Integer refIndex = readInteger(slot, "refIndex");
                if (refIndex == null || refIndex < 0 || refIndex >= safeUrls.size()) {
                    throw invalid("business.seedAudioInvalidAudioSlotRefIndex", refIndex == null ? "" : refIndex);
                }
                assembled.add(safeUrls.get(refIndex));
            } else if ("speaker".equals(kind)) {
                if (mode == Mode.AUDIO_SEPARATION) {
                    throw invalid("business.seedAudioSeparationForbidsSpeaker");
                }
                String normalizedVoiceType = normalizeVoiceType(readTrimmedString(slot, "voiceType"));
                assembled.add(SPEAKER_PREFIX + normalizedVoiceType);
            } else {
                throw invalid("business.seedAudioInvalidAudioSlotKind", kind == null ? "" : kind);
            }
        }
        return assembled;
    }

    /**
     * 将提示词中的 {@code 音频n} / {@code `音频n`} 规范化为官方约定的 {@code 参考音频n}，避免对 {@code 参考音频n} 重入替换。
     *
     * @param prompt String 用户原始提示词
     * @param audioCount int 当前实际传入的 audio_urls 总数
     * @return String 规范化后的提示词
     */
    public static String normalizePromptAudioReferences(String prompt, int audioCount) {
        if (!StringUtils.hasText(prompt) || audioCount <= 0) {
            return prompt == null ? "" : prompt;
        }
        // 先去除已是 `参考音频n` 形态的外层反引号。
        Matcher backtickMatcher = BACKTICKED_REF_AUDIO_PATTERN.matcher(prompt);
        StringBuilder withoutBackticks = new StringBuilder();
        while (backtickMatcher.find()) {
            int index = parsePositiveIndex(backtickMatcher.group(1));
            String replacement = (index >= 1 && index <= audioCount)
                    ? "参考音频" + index
                    : backtickMatcher.group(0);
            backtickMatcher.appendReplacement(withoutBackticks, Matcher.quoteReplacement(replacement));
        }
        backtickMatcher.appendTail(withoutBackticks);

        // 再将未带“参考”前缀的 `音频n` / 音频n 替换为 参考音频n，保证仅替换合法序号且绝不重复加前缀。
        Matcher matcher = PLAIN_AUDIO_REF_PATTERN.matcher(withoutBackticks.toString());
        StringBuilder result = new StringBuilder();
        while (matcher.find()) {
            int index = parsePositiveIndex(matcher.group(1));
            String replacement = (index >= 1 && index <= audioCount)
                    ? "参考音频" + index
                    : matcher.group(0);
            matcher.appendReplacement(result, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(result);
        return result.toString();
    }

    /**
     * 构造提交给 Evolink {@code POST /audios/generations} 的精确蛇形请求体。
     * <p>
     * 严格按模式写入适用字段，绝不透传不适用字段；{@code dialogue_enhancement} 为空不写；
     * {@code return_video} 未传时省略以遵循官方默认。
     *
     * @param mode Mode 工作模式
     * @param model String 实际调用模型名
     * @param rawPrompt String 用户提示词
     * @param parameters Map<String, Object> 原始任务参数
     * @param imageUrls List<String> 已解析参考图片 URL
     * @param videoUrls List<String> 已解析参考视频 URL
     * @param audioUrls List<String> 按槽位顺序拼装后的 audio_urls
     * @param resolvedCustomSubtitleUrl String 已解析的自定义字幕公网 URL（可为空）
     * @return Map<String, Object> Evolink 请求体
     */
    public static Map<String, Object> buildPayload(
            Mode mode,
            String model,
            String rawPrompt,
            Map<String, Object> parameters,
            List<String> imageUrls,
            List<String> videoUrls,
            List<String> audioUrls,
            String resolvedCustomSubtitleUrl) {
        Map<String, Object> seedAudio = readSeedAudioParameters(parameters);
        List<String> safeImageUrls = imageUrls == null ? List.of() : imageUrls;
        List<String> safeVideoUrls = videoUrls == null ? List.of() : videoUrls;
        List<String> safeAudioUrls = audioUrls == null ? List.of() : audioUrls;

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", StringUtils.hasText(model) ? model.trim() : mode.modelName());

        // 视频翻配免 prompt，绝不透传 prompt 字段。
        if (mode != Mode.VIDEO_DUBBING) {
            String normalizedPrompt = normalizePromptAudioReferences(rawPrompt, safeAudioUrls.size());
            payload.put("prompt", normalizedPrompt);
        }

        switch (mode) {
            case GENERATION -> {
                if (!safeImageUrls.isEmpty()) {
                    payload.put("image_urls", safeImageUrls);
                } else if (!safeAudioUrls.isEmpty()) {
                    payload.put("audio_urls", safeAudioUrls);
                }
                putCommonFormatAndSampleRate(payload, seedAudio);
                putProsodyAndSubtitles(payload, seedAudio);
            }
            case VIDEO_TO_AUDIO -> {
                if (!safeVideoUrls.isEmpty()) {
                    payload.put("video_urls", safeVideoUrls);
                }
                if (!safeAudioUrls.isEmpty()) {
                    payload.put("audio_urls", safeAudioUrls);
                }
                putBooleanIfPresent(payload, "return_video", readBoolean(seedAudio, "returnVideo"));
                putCommonFormatAndSampleRate(payload, seedAudio);
                putProsodyAndSubtitles(payload, seedAudio);
            }
            case VIDEO_DUBBING -> {
                if (!safeVideoUrls.isEmpty()) {
                    payload.put("video_urls", safeVideoUrls);
                }
                String targetLanguage = readTrimmedString(seedAudio, "targetLanguage");
                if (targetLanguage != null) {
                    payload.put("target_language", targetLanguage);
                }
                // dialogue_enhancement 为空时不写，交给上游采用默认行为。
                String dialogueEnhancement = readTrimmedString(seedAudio, "dialogueEnhancement");
                if (dialogueEnhancement != null) {
                    payload.put("dialogue_enhancement", dialogueEnhancement);
                }
                List<Map<String, Object>> glossaries = readMapList(seedAudio.get("glossaries"), "glossaries");
                if (!glossaries.isEmpty()) {
                    List<Map<String, String>> sanitized = new ArrayList<>(glossaries.size());
                    for (Map<String, Object> item : glossaries) {
                        sanitized.add(Map.of(
                                "source", readTrimmedString(item, "source"),
                                "target", readTrimmedString(item, "target")));
                    }
                    payload.put("glossaries", sanitized);
                } else if (StringUtils.hasText(resolvedCustomSubtitleUrl)) {
                    payload.put("custom_subtitle_url", resolvedCustomSubtitleUrl.trim());
                }
                putBooleanIfPresent(payload, "return_video", readBoolean(seedAudio, "returnVideo"));
                putBooleanIfPresent(payload, "subtitles", readBoolean(seedAudio, "subtitles"));
                putBooleanIfPresent(payload, "source_subtitles", readBoolean(seedAudio, "sourceSubtitles"));
                putCommonFormatAndSampleRate(payload, seedAudio);
            }
            case AUDIO_SEPARATION -> {
                if (!safeAudioUrls.isEmpty()) {
                    payload.put("audio_urls", safeAudioUrls);
                }
                putCommonFormatAndSampleRate(payload, seedAudio);
            }
        }
        return payload;
    }

    /**
     * 解析 Evolink 音频任务完成响应中的所有音轨结果。
     * <p>
     * 优先读取 {@code result_data} 数组以保留伴生视频、音轨元数据与字幕链接；缺失时回退读取 {@code results} 字符串数组。
     *
     * @param completedResponse JSONObject Evolink 任务完成响应
     * @return List<ParsedTrack> 解析出的音轨列表
     */
    public static List<ParsedTrack> parseCompletedTracks(JSONObject completedResponse) {
        if (completedResponse == null) {
            return List.of();
        }
        JSONArray results = completedResponse.getJSONArray("results");
        JSONArray resultData = completedResponse.getJSONArray("result_data");
        List<ParsedTrack> tracks = new ArrayList<>();
        if (resultData != null && !resultData.isEmpty()) {
            for (int i = 0; i < resultData.size(); i++) {
                JSONObject item = resultData.getJSONObject(i);
                if (item == null) {
                    continue;
                }
                String audioUrl = TextUtils.firstNonEmpty(item.getString("audio_url"));
                if (!StringUtils.hasText(audioUrl) && results != null && i < results.size()) {
                    audioUrl = TextUtils.firstNonEmpty(results.getString(i));
                }
                if (!StringUtils.hasText(audioUrl)) {
                    continue;
                }
                tracks.add(new ParsedTrack(
                        audioUrl.trim(),
                        trimToNull(item.getString("video_url")),
                        trimToNull(item.getString("track_type")),
                        trimToNull(item.getString("description")),
                        parseDoubleOrNull(item.get("duration")),
                        parseSubtitles(item.getJSONArray("subtitles")),
                        parseSubtitles(item.getJSONArray("source_subtitles"))));
            }
            if (!tracks.isEmpty()) {
                return tracks;
            }
        }
        if (results != null && !results.isEmpty()) {
            for (int i = 0; i < results.size(); i++) {
                String audioUrl = TextUtils.firstNonEmpty(results.getString(i));
                if (StringUtils.hasText(audioUrl)) {
                    tracks.add(new ParsedTrack(audioUrl.trim(), null, null, null, null, List.of(), List.of()));
                }
            }
        }
        return tracks;
    }

    /**
     * 根据 Seed Audio 输出格式返回对应的标准 MIME 类型。
     *
     * @param format String 输出音频格式（mp3 / wav / ogg_opus / pcm）
     * @return String MIME 类型，未指定时按官方默认返回 audio/wav
     */
    public static String mimeTypeForFormat(String format) {
        if (!StringUtils.hasText(format)) {
            return "audio/wav";
        }
        return switch (format.trim().toLowerCase(Locale.ROOT)) {
            case "mp3" -> "audio/mpeg";
            case "ogg_opus" -> "audio/ogg";
            case "pcm" -> "audio/pcm";
            default -> "audio/wav";
        };
    }

    /**
     * 从任务参数中读取规范化后的请求输出格式，缺省返回 {@code wav}。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return String 格式名称
     */
    public static String requestedFormat(Map<String, Object> parameters) {
        Map<String, Object> seedAudio = readSeedAudioParameters(parameters);
        String format = readTrimmedString(seedAudio, "format");
        return format == null ? "wav" : format.toLowerCase(Locale.ROOT);
    }

    /**
     * 从任务参数中读取自定义字幕 {@code customSubtitleStorageKey}，未指定时返回 null。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return String 存储键或 null
     */
    public static String customSubtitleStorageKey(Map<String, Object> parameters) {
        return readTrimmedString(readSeedAudioParameters(parameters), "customSubtitleStorageKey");
    }

    /**
     * 从任务参数中读取自定义字幕公网 URL，未指定时返回 null。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return String 公网 URL 或 null
     */
    public static String customSubtitleUrl(Map<String, Object> parameters) {
        return readTrimmedString(readSeedAudioParameters(parameters), "customSubtitleUrl");
    }

    /**
     * 判断音频引用是否为 {@code speaker://} 音色引用。
     *
     * @param reference AiTaskMediaReference 音频引用
     * @return boolean 是否为音色引用
     */
    public static boolean isSpeakerReference(AiTaskDtos.AiTaskMediaReference reference) {
        return reference != null && StringUtils.hasText(reference.url())
                && reference.url().trim().regionMatches(true, 0, SPEAKER_PREFIX, 0, SPEAKER_PREFIX.length());
    }

    /**
     * 校验 {@code audioSlots} 槽位结构与 {@code audioReferences} 完整覆盖关系。
     *
     * @param mode Mode 当前工作模式
     * @param audioRefs List<AiTaskMediaReference> 上传的参考音频列表
     * @param audioSlots List<Map<String, Object>> 槽位列表
     * @param maxSlots int 当前模式允许的最大槽位数
     */
    private static void validateAudioSlots(
            Mode mode,
            List<AiTaskDtos.AiTaskMediaReference> audioRefs,
            List<Map<String, Object>> audioSlots,
            int maxSlots) {
        if (audioSlots.isEmpty()) {
            if (audioRefs.size() > maxSlots) {
                throw invalid("business.seedAudioTooManyAudioSlots", maxSlots);
            }
            return;
        }
        if (audioSlots.size() > maxSlots) {
            throw invalid("business.seedAudioTooManyAudioSlots", maxSlots);
        }
        Set<Integer> seenRefIndices = new HashSet<>();
        for (Map<String, Object> slot : audioSlots) {
            String kind = readTrimmedString(slot, "kind");
            if ("audio".equals(kind)) {
                Integer refIndex = readInteger(slot, "refIndex");
                if (refIndex == null || refIndex < 0 || refIndex >= audioRefs.size()) {
                    throw invalid("business.seedAudioInvalidAudioSlotRefIndex", refIndex == null ? "" : refIndex);
                }
                if (!seenRefIndices.add(refIndex)) {
                    throw invalid("business.seedAudioDuplicateAudioSlotRefIndex", refIndex);
                }
            } else if ("speaker".equals(kind)) {
                if (mode == Mode.AUDIO_SEPARATION) {
                    throw invalid("business.seedAudioSeparationForbidsSpeaker");
                }
                normalizeVoiceType(readTrimmedString(slot, "voiceType"));
            } else {
                throw invalid("business.seedAudioInvalidAudioSlotKind", kind == null ? "" : kind);
            }
        }
        if (seenRefIndices.size() != audioRefs.size()) {
            throw invalid("business.seedAudioAudioSlotsIncomplete");
        }
    }

    /**
     * 剥离可选 {@code speaker://} 前缀并校验音色编号合法性。
     *
     * @param rawVoiceType String 原始音色编号
     * @return String 剥离前缀后的音色编号
     */
    private static String normalizeVoiceType(String rawVoiceType) {
        if (!StringUtils.hasText(rawVoiceType)) {
            throw invalid("business.seedAudioInvalidVoiceType", "");
        }
        String value = rawVoiceType.trim();
        if (value.regionMatches(true, 0, SPEAKER_PREFIX, 0, SPEAKER_PREFIX.length())) {
            value = value.substring(SPEAKER_PREFIX.length()).trim();
        }
        if (!VOICE_TYPE_PATTERN.matcher(value).matches()) {
            throw invalid("business.seedAudioInvalidVoiceType", rawVoiceType);
        }
        return value;
    }

    /**
     * 校验视频翻配术语表数量与键值对非空约束。
     *
     * @param glossaries List<Map<String, Object>> 术语表列表
     */
    private static void validateGlossaries(List<Map<String, Object>> glossaries) {
        if (glossaries.size() > MAX_GLOSSARY_ITEMS) {
            throw invalid("business.seedAudioTooManyGlossaries", MAX_GLOSSARY_ITEMS);
        }
        for (Map<String, Object> item : glossaries) {
            String source = readTrimmedString(item, "source");
            String target = readTrimmedString(item, "target");
            if (source == null || target == null) {
                throw invalid("business.seedAudioInvalidGlossaryItem");
            }
        }
    }

    /**
     * 写入通用 format 与 sample_rate 参数（仅当用户显式指定时）。
     *
     * @param payload Map<String, Object> 目标请求体
     * @param seedAudio Map<String, Object> seedAudio 参数
     */
    private static void putCommonFormatAndSampleRate(Map<String, Object> payload, Map<String, Object> seedAudio) {
        String format = readTrimmedString(seedAudio, "format");
        if (format != null) {
            payload.put("format", format.toLowerCase(Locale.ROOT));
        }
        Integer sampleRate = readInteger(seedAudio, "sampleRate");
        if (sampleRate != null) {
            payload.put("sample_rate", sampleRate);
        }
    }

    /**
     * 写入语速、音量、音调与字幕开关（仅 GENERATION 与 VIDEO_TO_AUDIO 模式使用）。
     *
     * @param payload Map<String, Object> 目标请求体
     * @param seedAudio Map<String, Object> seedAudio 参数
     */
    private static void putProsodyAndSubtitles(Map<String, Object> payload, Map<String, Object> seedAudio) {
        Integer speechRate = readInteger(seedAudio, "speechRate");
        if (speechRate != null) {
            payload.put("speech_rate", speechRate);
        }
        Integer loudnessRate = readInteger(seedAudio, "loudnessRate");
        if (loudnessRate != null) {
            payload.put("loudness_rate", loudnessRate);
        }
        Integer pitchRate = readInteger(seedAudio, "pitchRate");
        if (pitchRate != null) {
            payload.put("pitch_rate", pitchRate);
        }
        putBooleanIfPresent(payload, "subtitles", readBoolean(seedAudio, "subtitles"));
    }

    /**
     * 仅在布尔值非空时写入请求体字段。
     *
     * @param payload Map<String, Object> 目标请求体
     * @param key String 蛇形字段名
     * @param value Boolean 布尔值
     */
    private static void putBooleanIfPresent(Map<String, Object> payload, String key, Boolean value) {
        if (value != null) {
            payload.put(key, value);
        }
    }

    /**
     * 解析字幕链接数组。
     *
     * @param array JSONArray 原始字幕数组
     * @return List<SubtitleRef> 规范化后的字幕引用列表
     */
    private static List<SubtitleRef> parseSubtitles(JSONArray array) {
        if (array == null || array.isEmpty()) {
            return List.of();
        }
        List<SubtitleRef> list = new ArrayList<>(array.size());
        for (int i = 0; i < array.size(); i++) {
            JSONObject obj = array.getJSONObject(i);
            if (obj == null) {
                continue;
            }
            String url = trimToNull(obj.getString("url"));
            if (url == null) {
                continue;
            }
            String format = trimToNull(obj.getString("format"));
            list.add(new SubtitleRef(format == null ? "srt" : format.toLowerCase(Locale.ROOT), url));
        }
        return list;
    }

    /**
     * 兼容读取 {@link JSONArray} 或普通 {@link List} 形态的对象列表。
     *
     * @param raw Object 原始值
     * @param fieldName String 参数名（用于报错）
     * @return List<Map<String, Object>> 规范化后的对象列表
     */
    private static List<Map<String, Object>> readMapList(Object raw, String fieldName) {
        if (raw == null) {
            return List.of();
        }
        if (!(raw instanceof List<?> rawList)) {
            throw invalid("business.seedAudioInvalidParameters");
        }
        if (rawList.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>(rawList.size());
        for (Object item : rawList) {
            if (!(item instanceof Map<?, ?> itemMap)) {
                throw invalid("business.seedAudioInvalidParameterValue", fieldName);
            }
            Map<String, Object> copied = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : itemMap.entrySet()) {
                if (entry.getKey() != null) {
                    copied.put(String.valueOf(entry.getKey()), entry.getValue());
                }
            }
            result.add(copied);
        }
        return result;
    }

    /**
     * 读取去除首尾空白的可选字符串参数。
     *
     * @param map Map<String, Object> 参数映射
     * @param key String 键名
     * @return String 非空文本或 null
     */
    private static String readTrimmedString(Map<String, Object> map, String key) {
        return map == null ? null : trimToNull(map.get(key) == null ? null : String.valueOf(map.get(key)));
    }

    /**
     * 去除首尾空白，空串返回 null。
     *
     * @param value String 原始字符串
     * @return String 处理后的字符串或 null
     */
    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    /**
     * 读取可选整数参数。
     *
     * @param map Map<String, Object> 参数映射
     * @param key String 键名
     * @return Integer 整数值或 null
     */
    private static Integer readInteger(Map<String, Object> map, String key) {
        Object value = map == null ? null : map.get(key);
        if (value == null) {
            return null;
        }
        if (value instanceof Boolean) {
            throw invalid("business.seedAudioInvalidNumberParameter", key);
        }
        String text = String.valueOf(value).trim();
        if (text.isEmpty()) {
            return null;
        }
        try {
            return new BigDecimal(text).intValueExact();
        } catch (NumberFormatException | ArithmeticException exception) {
            throw invalid("business.seedAudioInvalidNumberParameter", key);
        }
    }

    /**
     * 校验整数闭区间范围。
     *
     * @param key String 参数名
     * @param value Integer 参数值
     * @param min int 最小值
     * @param max int 最大值
     */
    private static void validateRange(String key, Integer value, int min, int max) {
        if (value != null && (value < min || value > max)) {
            throw invalid("business.seedAudioParameterOutOfRange", key, min, max);
        }
    }

    /**
     * 读取可选布尔参数。
     *
     * @param map Map<String, Object> 参数映射
     * @param key String 键名
     * @return Boolean 布尔值或 null
     */
    private static Boolean readBoolean(Map<String, Object> map, String key) {
        Object value = map == null ? null : map.get(key);
        if (value == null) {
            return null;
        }
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = String.valueOf(value).trim();
        if (text.isEmpty()) {
            return null;
        }
        if ("true".equalsIgnoreCase(text)) {
            return Boolean.TRUE;
        }
        if ("false".equalsIgnoreCase(text)) {
            return Boolean.FALSE;
        }
        throw invalid("business.seedAudioInvalidBooleanParameter", key);
    }

    /**
     * 安全解析浮点秒数。
     *
     * @param value Object 原始值
     * @return Double 有效正数或 null
     */
    private static Double parseDoubleOrNull(Object value) {
        if (value == null) {
            return null;
        }
        try {
            double parsed = value instanceof Number number ? number.doubleValue() : Double.parseDouble(String.valueOf(value).trim());
            return Double.isFinite(parsed) && parsed > 0 ? parsed : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    /**
     * 解析正整数序号，非法时返回 -1。
     *
     * @param text String 数字文本
     * @return int 正整数或 -1
     */
    private static int parsePositiveIndex(String text) {
        try {
            int value = Integer.parseInt(text);
            return value > 0 ? value : -1;
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    /**
     * 判断是否为合法 HTTP(S) URL。
     *
     * @param url String 地址
     * @return boolean 是否为 HTTP(S) URL
     */
    private static boolean isHttpUrl(String url) {
        if (!StringUtils.hasText(url)) {
            return false;
        }
        String lower = url.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    /**
     * 空列表安全归一化。
     *
     * @param list List<AiTaskMediaReference> 原始列表
     * @return List<AiTaskMediaReference> 非空列表
     */
    private static List<AiTaskDtos.AiTaskMediaReference> safeList(List<AiTaskDtos.AiTaskMediaReference> list) {
        return list == null ? List.of() : list;
    }

    /**
     * 构造统一参数错误异常。
     *
     * @param messageKey String 国际化消息键
     * @param arguments Object... 消息参数
     * @return BusinessException 参数无效异常
     */
    private static BusinessException invalid(String messageKey, Object... arguments) {
        return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(messageKey, arguments));
    }
}
