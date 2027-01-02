package com.novanovastudio.ai.provider;

import com.novanovastudio.common.TextUtils;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.AiJsonUtils;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.MediaTokenBillingSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * Evolink视频、图片与音频生成渠道适配器。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-12 10:30
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class EvolinkProviderAdapter implements AiProviderAdapter {

    /** Evolink视频创建接口。 */
    private static final String VIDEO_GENERATION_PATH = "/videos/generations";
    /** Evolink图片创建接口。 */
    private static final String IMAGE_GENERATION_PATH = "/images/generations";
    /** Evolink音频创建接口。 */
    private static final String AUDIO_GENERATION_PATH = "/audios/generations";
    /** Evolink任务查询接口前缀。 */
    private static final String TASK_PATH_PREFIX = "/tasks/";
    /** 单张图片转存超时，慢速CDN下载超过该时长就退化为登记远程地址。 */
    private static final Duration IMAGE_TRANSFER_TIMEOUT = Duration.ofSeconds(150);
    /** 登记远程图片地址超时。 */
    private static final Duration IMAGE_REGISTER_TIMEOUT = Duration.ofSeconds(30);
    /** Wan 系列视频模型名称匹配（与后台能力预置规则一致）。 */
    private static final Pattern WAN_VIDEO_MODEL_PATTERN = Pattern.compile("(?i)(?:^|[^a-z0-9])wan(?:x|\\d)");
    /** 处理中状态。 */
    private static final Set<String> PROCESSING_STATUSES = Set.of("pending", "processing");
    /** AI HTTP客户端。 */
    private final AiHttpClient aiHttpClient;
    /** 媒体存储能力。 */
    private final AiMediaSupport mediaSupport;
    /** 服务配置。 */
    private final NovanovaProperties properties;

    /**
     * 获取渠道调用格式。
     *
     * @return String Evolink渠道格式标识
     */
    @Override
    public String apiFormat() {
        return "evolink";
    }

    /**
     * 判断任务类型是否支持。
     *
     * @param taskType String 任务类型
     * @return boolean 是否支持该任务类型
     */
    @Override
    public boolean supports(String taskType) {
        return AiTaskTypes.VIDEO.equals(taskType)
                || AiTaskTypes.IMAGE.equals(taskType)
                || AiTaskTypes.AUDIO.equals(taskType);
    }

    /**
     * 创建并等待Evolink图片、视频或音频任务。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @return Mono<JSONObject> 已保存的媒体结果
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        if (AiTaskTypes.IMAGE.equals(context.task().getTaskType())) return executeImageTask(context);
        if (AiTaskTypes.AUDIO.equals(context.task().getTaskType())) return executeAudioTask(context);
        if (!AiTaskTypes.VIDEO.equals(context.task().getTaskType())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.evolinkSupportsImageVideoAndAudioTasksOnly")));
        }
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("Evolink视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollTask(context, existingProviderTaskId, AiTaskTypes.VIDEO)
                    .flatMap(finished -> storeResult(context, existingProviderTaskId, finished));
        }
        // 参考素材数量上限在创建任务时按模型配置校验，这里不再写死
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = AiTaskParameterReader.safeReferences(context.request().videoReferences());
        return Mono.zip(resolveUrls(context, imageReferences), resolveUrls(context, videoReferences), resolveUrls(context, AiTaskParameterReader.safeReferences(context.request().audioReferences())))
                .flatMap(urls -> createTask(context, urls.getT1(), urls.getT2(), urls.getT3()));
    }

    /**
     * 解析参考媒体URL。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param references List<AiTaskMediaReference> 参考媒体列表
     * @return Mono<List<String>> 可供Evolink访问的媒体URL
     */
    private Mono<List<String>> resolveUrls(AiTaskExecutionContext context, List<AiTaskDtos.AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap(reference -> mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /**
     * 创建Evolink任务并轮询结果。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param imageUrls List<String> 参考图片地址
     * @param videoUrls List<String> 参考视频地址
     * @param audioUrls List<String> 按提示词编号排列的参考音频地址
     * @return Mono<JSONObject> 已保存的视频媒体结果
     */
    private Mono<JSONObject> createTask(AiTaskExecutionContext context, List<String> imageUrls, List<String> videoUrls, List<String> audioUrls) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("prompt", audioReferencePrompt(context.request().prompt(), audioUrls.size()));
        if (!audioUrls.isEmpty()) payload.put("audio_urls", audioUrls);
        if (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(context.request().videoGenerationMode())
                && isWanVideoModel(context.model()) && imageUrls.size() >= 2) {
            // Evolink 文档：Wan 系列首尾帧使用 image_start / image_end 显式字段，不传 image_urls。
            payload.put("image_start", imageUrls.get(0));
            payload.put("image_end", imageUrls.get(1));
        } else if (!imageUrls.isEmpty()) {
            payload.put("image_urls", imageUrls);
        }
        if (!videoUrls.isEmpty()) payload.put("video_urls", videoUrls);
        payload.put("duration", parameterInt(context, "seconds", 5));
        payload.put("quality", normalizeQuality(parameterText(context, "resolution", "720p")));
        payload.put("aspect_ratio", normalizeAspectRatio(parameterText(context, "size", "adaptive")));
        // 生成音频：Seedance 系列按开关（没传仍是 true，与原来一致）；MiniMax H3 参数表 additionalProperties=false、没有声音字段，不写；
        // 其它文档外模型保持原来写死的 true。
        String audioOutput = VideoAudioSupport.output("evolink", context.model());
        if (VideoAudioSupport.SWITCHABLE.equals(audioOutput)) {
            payload.put("generate_audio", !Boolean.FALSE.equals(VideoAudioSupport.requested(context.request().parameters())));
        } else if (VideoAudioSupport.UNKNOWN.equals(audioOutput)) {
            payload.put("generate_audio", true);
        }
        payload.put("content_filter", true);
        log.info("创建Evolink视频任务: taskId={}, model={}, audioCount={}", context.task().getId(), context.model(), audioUrls.size());
        return aiHttpClient.sendJsonRequest(context.channel(), "POST", VIDEO_GENERATION_PATH, AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                .map(AiJsonUtils::responsePayload)
                .flatMap(created -> {
                    String providerTaskId = created.getString("id");
                    if (!StringUtils.hasText(providerTaskId)) {
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.evolinkReturnedNoTaskID")));
                    }
                    return context.recordProviderTaskId(providerTaskId)
                            .then(context.updateRunningProgress(10))
                            .then(pollTask(context, providerTaskId, AiTaskTypes.VIDEO))
                            .flatMap(finished -> storeResult(context, providerTaskId, finished));
                });
    }

    /**
     * 轮询Evolink任务。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param providerTaskId String Evolink任务ID
     * @param taskType String 任务类型（决定平台轮询超时阈值，音频与视频共用 900s）
     * @return Mono<JSONObject> 已完成的Evolink任务响应
     */
    private Mono<JSONObject> pollTask(AiTaskExecutionContext context, String providerTaskId, String taskType) {
        Duration pollingInterval = AiTaskPollingSupport.pollingInterval(properties);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, taskType);
        return Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(pollingInterval).then(context.isCancelRequested()).flatMap(cancelled -> {
                    if (Boolean.TRUE.equals(cancelled)) return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled")));
                    return aiHttpClient.sendJsonRequest(context.channel(), "GET", TASK_PATH_PREFIX + providerTaskId, null)
                            .retryWhen(AiTaskPollingSupport.statusQueryRetry(properties))
                            .map(AiJsonUtils::responsePayload)
                            .flatMap(response -> {
                                String status = TextUtils.firstNonEmpty(response.getString("status")).toLowerCase(Locale.ROOT);
                                int progress = AiTaskPollingSupport.readProgress(response, Math.min(95, 10 + attempt));
                                return context.updateRunningProgress(progress).then(Mono.defer(() -> {
                                    if ("completed".equals(status)) return Mono.just(response);
                                    if (PROCESSING_STATUSES.contains(status)) return Mono.empty();
                                    if ("failed".equals(status) || "cancelled".equals(status)) return Mono.error(AiErrorSupport.providerTaskFailure(response, "Evolink任务生成失败"));
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.unknownEvolinkTaskStatus", status)));
                                }));
                            });
                }))
                .next()
                .switchIfEmpty(Mono.error(AiErrorSupport.providerPollingTimeout("Evolink任务生成超时，请稍后重试")));
    }

    /**
     * 下载并保存Evolink视频结果。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param providerTaskId String Evolink任务ID
     * @param response JSONObject Evolink完成任务响应
     * @return Mono<JSONObject> 已保存的视频媒体结果
     */
    private Mono<JSONObject> storeResult(AiTaskExecutionContext context, String providerTaskId, JSONObject response) {
        JSONArray results = response.getJSONArray("results");
        String resultUrl = results == null || results.isEmpty() ? "" : results.getString(0);
        if (!StringUtils.hasText(resultUrl)) return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.evolinkTaskCompletedWithoutVideoURL")));
        return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, resultUrl, "video/mp4", null, null, null)
                .map(media -> AiJsonUtils.jsonObject(Map.of("item", media, "providerTaskId", providerTaskId)))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, response));
    }

    /**
     * 创建并等待 Evolink Seed Audio 1.5 音频任务（支持重启后按 providerTaskId 直接恢复轮询）。
     *
     * @param context AiTaskExecutionContext 当前 AI 任务上下文
     * @return Mono<JSONObject> 已转存的音频结果（含多轨、伴生视频、字幕与用量）
     */
    private Mono<JSONObject> executeAudioTask(AiTaskExecutionContext context) {
        EvolinkSeedAudioSupport.Mode mode = EvolinkSeedAudioSupport.resolveMode(context.model())
                .orElseThrow(() -> new BusinessException(ErrorCode.PARAM_INVALID,
                        SystemMessage.of("business.evolinkUnsupportedAudioModel", context.model())));
        String requestedFormat = EvolinkSeedAudioSupport.requestedFormat(context.request().parameters());
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("Evolink音频任务恢复轮询: taskId={}, model={}, providerTaskId={}",
                    context.task().getId(), context.model(), existingProviderTaskId);
            return pollTask(context, existingProviderTaskId, AiTaskTypes.AUDIO)
                    .flatMap(finished -> storeAudioResult(context, existingProviderTaskId, mode, requestedFormat, finished));
        }

        EvolinkSeedAudioSupport.validateRequest(mode, context.request());
        Map<String, Object> seedAudio = EvolinkSeedAudioSupport.readSeedAudioParameters(context.request().parameters());
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = AiTaskParameterReader.safeReferences(context.request().videoReferences());
        List<AiTaskDtos.AiTaskMediaReference> audioReferences = AiTaskParameterReader.safeReferences(context.request().audioReferences());

        Mono<String> customSubtitleUrlMono = resolveCustomSubtitleUrl(context, seedAudio);
        return Mono.zip(
                resolveUrls(context, imageReferences),
                resolveUrls(context, videoReferences),
                resolveAudioReferenceUrls(context, audioReferences),
                customSubtitleUrlMono
        ).flatMap(tuple -> {
            List<String> audioUrls = EvolinkSeedAudioSupport.assembleAudioUrls(mode, seedAudio, tuple.getT3());
            String customSubtitleUrl = StringUtils.hasText(tuple.getT4()) ? tuple.getT4() : null;
            Map<String, Object> payload = EvolinkSeedAudioSupport.buildPayload(
                    mode, context.model(), context.request().prompt(), context.request().parameters(),
                    tuple.getT1(), tuple.getT2(), audioUrls, customSubtitleUrl);
            log.info("创建Evolink音频任务: taskId={}, model={}, mode={}, imageCount={}, videoCount={}, audioCount={}",
                    context.task().getId(), context.model(), mode.wireKey(),
                    tuple.getT1().size(), tuple.getT2().size(), audioUrls.size());
            return aiHttpClient.sendJsonRequest(context.channel(), "POST", AUDIO_GENERATION_PATH,
                            AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                    .map(AiJsonUtils::responsePayload)
                    .flatMap(created -> {
                        String providerTaskId = created.getString("id");
                        if (!StringUtils.hasText(providerTaskId)) {
                            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                    SystemMessage.of("business.evolinkReturnedNoTaskID")));
                        }
                        return context.recordProviderTaskId(providerTaskId)
                                .then(context.updateRunningProgress(10))
                                .then(pollTask(context, providerTaskId, AiTaskTypes.AUDIO))
                                .flatMap(finished -> storeAudioResult(context, providerTaskId, mode, requestedFormat, finished));
                    });
        });
    }

    /**
     * 解析参考音频 URL，直传 {@code speaker://} 音色编号时原样透传。
     *
     * @param context AiTaskExecutionContext 当前 AI 任务上下文
     * @param references List<AiTaskMediaReference> 参考音频列表
     * @return Mono<List<String>> 解析后的地址列表
     */
    private Mono<List<String>> resolveAudioReferenceUrls(
            AiTaskExecutionContext context,
            List<AiTaskDtos.AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap(reference -> EvolinkSeedAudioSupport.isSpeakerReference(reference)
                        ? Mono.just(reference.url().trim())
                        : mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /**
     * 解析视频翻配的自定义字幕公网 URL（优先按 {@code customSubtitleStorageKey} 签发第三方读地址）。
     *
     * @param context AiTaskExecutionContext 当前 AI 任务上下文
     * @param seedAudio Map<String, Object> seedAudio 参数映射
     * @return Mono<String> 已解析 URL，未提供时返回空字符串
     */
    private Mono<String> resolveCustomSubtitleUrl(AiTaskExecutionContext context, Map<String, Object> seedAudio) {
        String storageKey = seedAudio.get("customSubtitleStorageKey") == null
                ? null : String.valueOf(seedAudio.get("customSubtitleStorageKey")).trim();
        if (StringUtils.hasText(storageKey)) {
            return mediaSupport.resolveStorageKeyUrl(context.task().getUserId(), storageKey)
                    .defaultIfEmpty("");
        }
        String subtitleUrl = seedAudio.get("customSubtitleUrl") == null
                ? null : String.valueOf(seedAudio.get("customSubtitleUrl")).trim();
        return Mono.just(StringUtils.hasText(subtitleUrl) ? subtitleUrl : "");
    }

    /**
     * 并发保序转存 Evolink 音频任务输出的全部音轨、伴生视频与字幕文件。
     *
     * @param context AiTaskExecutionContext 当前 AI 任务上下文
     * @param providerTaskId String Evolink 任务ID
     * @param mode EvolinkSeedAudioSupport.Mode Seed Audio 工作模式
     * @param requestedFormat String 请求的输出格式
     * @param response JSONObject Evolink 完成响应
     * @return Mono<JSONObject> 统一音频任务结果 JSON
     */
    private Mono<JSONObject> storeAudioResult(
            AiTaskExecutionContext context,
            String providerTaskId,
            EvolinkSeedAudioSupport.Mode mode,
            String requestedFormat,
            JSONObject response) {
        List<EvolinkSeedAudioSupport.ParsedTrack> tracks = EvolinkSeedAudioSupport.parseCompletedTracks(response);
        if (tracks.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                    SystemMessage.of("business.evolinkTaskCompletedWithoutAudioURL")));
        }
        String defaultAudioMime = EvolinkSeedAudioSupport.mimeTypeForFormat(requestedFormat);
        return Flux.fromIterable(tracks)
                .flatMapSequential(track -> storeAudioTrack(context, track, defaultAudioMime), 4)
                .collectList()
                .map(items -> {
                    JSONObject result = new JSONObject();
                    result.put("providerTaskId", providerTaskId);
                    result.put("model", context.model());
                    result.put("seedAudioMode", mode.wireKey());
                    result.put("item", items.get(0));
                    result.put("items", items);
                    MediaTokenBillingSupport.attachUsage(result, response);
                    return result;
                });
    }

    /**
     * 转存单条生成音轨及其可选的伴生视频、目标字幕与原语言字幕。
     *
     * @param context AiTaskExecutionContext 当前 AI 任务上下文
     * @param track EvolinkSeedAudioSupport.ParsedTrack 已解析音轨信息
     * @param defaultAudioMime String 默认音频 MIME 类型
     * @return Mono<JSONObject> 序列化后的音轨结果对象
     */
    private Mono<JSONObject> storeAudioTrack(
            AiTaskExecutionContext context,
            EvolinkSeedAudioSupport.ParsedTrack track,
            String defaultAudioMime) {
        Long userId = context.task().getUserId();
        Integer durationMs = track.durationSeconds() == null
                ? null : (int) Math.max(1L, Math.round(track.durationSeconds() * 1000.0));
        Mono<PersistenceDtos.UploadedMediaResponse> audioMono = mediaSupport.storeGeneratedMediaUrl(
                userId, AiTaskTypes.AUDIO, track.audioUrl(), defaultAudioMime, null, null, durationMs);
        Mono<JSONObject> videoMono = StringUtils.hasText(track.videoUrl())
                ? mediaSupport.storeGeneratedMediaUrl(
                        userId, AiTaskTypes.VIDEO, track.videoUrl(), "video/mp4", null, null, durationMs)
                        .map(this::toJsonObject)
                : Mono.just(new JSONObject());
        Mono<List<JSONObject>> subtitlesMono = storeSubtitles(userId, track.subtitles());
        Mono<List<JSONObject>> sourceSubtitlesMono = storeSubtitles(userId, track.sourceSubtitles());

        return Mono.zip(audioMono, videoMono, subtitlesMono, sourceSubtitlesMono)
                .map(tuple -> {
                    JSONObject item = toJsonObject(tuple.getT1());
                    if (StringUtils.hasText(track.trackType())) {
                        item.put("trackType", track.trackType());
                    }
                    if (StringUtils.hasText(track.description())) {
                        item.put("description", track.description());
                    }
                    if (!tuple.getT2().isEmpty()) {
                        item.put("video", tuple.getT2());
                    }
                    if (!tuple.getT3().isEmpty()) {
                        item.put("subtitles", tuple.getT3());
                    }
                    if (!tuple.getT4().isEmpty()) {
                        item.put("sourceSubtitles", tuple.getT4());
                    }
                    return item;
                });
    }

    /**
     * 并发保序转存字幕列表；单个字幕转存失败仅降级保留原 URL，不拖垮整单音频任务。
     *
     * @param userId Long 用户ID
     * @param subtitles List<SubtitleRef> 字幕引用列表
     * @return Mono<List<JSONObject>> 已转存或已降级的字幕结果列表
     */
    private Mono<List<JSONObject>> storeSubtitles(Long userId, List<EvolinkSeedAudioSupport.SubtitleRef> subtitles) {
        if (subtitles == null || subtitles.isEmpty()) {
            return Mono.just(List.of());
        }
        return Flux.fromIterable(subtitles)
                .flatMapSequential(sub -> mediaSupport.storeGeneratedSubtitleUrl(userId, sub.url(), sub.format())
                        .map(stored -> {
                            JSONObject node = toJsonObject(stored);
                            node.put("format", sub.format());
                            return node;
                        })
                        .onErrorResume(error -> {
                            log.warn("Evolink字幕转存异常，保留原URL降级返回: format={}, url={}, error={}",
                                    sub.format(), sub.url(), error.getMessage());
                            JSONObject fallback = new JSONObject();
                            fallback.put("format", sub.format());
                            fallback.put("url", sub.url());
                            fallback.put("sourceUrl", sub.url());
                            fallback.put("temporaryStorage", true);
                            return Mono.just(fallback);
                        }), 2)
                .collectList();
    }

    /**
     * 使用 Fastjson2 将媒体响应记录转换为可追加扩展字段的 JSONObject。
     *
     * @param media UploadedMediaResponse 媒体响应记录
     * @return JSONObject 转换后的 JSON 对象
     */
    private JSONObject toJsonObject(PersistenceDtos.UploadedMediaResponse media) {
        return JSON.parseObject(JSON.toJSONString(media));
    }

    /**
     * 创建并等待Evolink图片任务。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @return Mono<JSONObject> 已保存的图片媒体结果
     */
    private Mono<JSONObject> executeImageTask(AiTaskExecutionContext context) {
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("Evolink图片任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollTask(context, existingProviderTaskId, AiTaskTypes.IMAGE)
                    .flatMap(finished -> storeImageResult(context, existingProviderTaskId, finished));
        }
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        // Midjourney 最多20张参考图；Gemini/Nano Banana 单次最多14张参考图；其余模型16张。
        int maximumImages = EvolinkMidjourneySupport.isMidjourneyImageModel(context.model())
                ? EvolinkMidjourneySupport.MAX_REFERENCE_IMAGES
                : usesGeminiImageSemantics(context.model()) ? 14 : 16;
        if (imageReferences.size() > maximumImages) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.evolinkSupportsUpToImages", maximumImages)));
        }
        return resolveUrls(context, imageReferences).flatMap(imageUrls -> createImageTask(context, imageUrls));
    }

    /**
     * 判断模型是否使用Gemini/Nano Banana家族约束。
     * <p>
     * 该系列单次最多14张参考图、不支持一次生成多张，且 size 只接受比例枚举。
     * quality 与 resolution 字段语义由模型配置的 evolinkQualityAsResolution 开关独立控制。
     *
     * @param model String 模型名称
     * @return boolean 是否属于Gemini/Nano Banana家族
     */
    private static boolean usesGeminiImageSemantics(String model) {
        String normalized = model == null ? "" : model.toLowerCase(Locale.ROOT);
        return normalized.contains("gemini") || normalized.contains("nano-banana");
    }

    /**
     * 读取图片清晰度档位，缺省或auto时按供应商默认的2K。
     *
     * @param parameters Map<String, Object> 任务参数
     * @return String 1K、2K、4K或8K
     */
    private static String imageResolution(Map<String, Object> parameters) {
        String value = AiTaskParameterReader.parameterText(parameters, "resolution", "");
        String normalized = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        return AiImageSizeSupport.RESOLUTIONS.contains(normalized) ? normalized : "2K";
    }

    /**
     * 创建Evolink图片任务并轮询结果。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param imageUrls List<String> 参考图片地址
     * @return Mono<JSONObject> 已保存的图片媒体结果
     */
    private Mono<JSONObject> createImageTask(AiTaskExecutionContext context, List<String> imageUrls) {
        if (EvolinkMidjourneySupport.isMidjourneyImageModel(context.model())) {
            Map<String, Object> payload = EvolinkMidjourneySupport.buildPayload(
                    context.model(), context.request().prompt(), context.request().parameters(), imageUrls);
            log.info("创建Evolink Midjourney图片任务: taskId={}, model={}, imageCount={}, quality={}, modelParams={}, promptLength={}",
                    context.task().getId(), context.model(), imageUrls.size(), payload.get("quality"),
                    payload.get("model_params"), String.valueOf(payload.get("prompt")).length());
            return sendImageGenerationAndPoll(context, payload);
        }
        boolean geminiSemantics = usesGeminiImageSemantics(context.model());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("prompt", context.request().prompt());
        if (!imageUrls.isEmpty()) payload.put("image_urls", imageUrls);
        // 部分图片模型不接受n参数，只有需要多张时才显式传递；Gemini系列不支持一次生成多张。
        int count = AiTaskParameterReader.intParameter(context.request().parameters(), "count", 1, 1, 10);
        if (geminiSemantics && count > 1) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.evolinkGeminiDoesNotSupportMultipleImages")));
        }
        if (count > 1) payload.put("n", count);
        // 手写size优先，其次按模型尺寸表转换；auto不传，交给供应商决定。Gemini只接受比例，忽略像素转换。
        if (context.customBodyParameters() == null || !context.customBodyParameters().containsKey("size")) {
            String imageSize = AiImageSizeSupport.resolveSize(context.request().parameters(),
                    !geminiSemantics && context.convertImageSizeToPixels(), context.imageSizeMappings());
            if (StringUtils.hasText(imageSize)) payload.put("size", imageSize);
        }
        boolean qualityAsResolution = context.evolinkQualityAsResolution();
        if (qualityAsResolution) {
            // 开关开启时 quality 直接表达分辨率档位（如 2K），不发送 resolution 字段。
            if (context.customBodyParameters() == null || !context.customBodyParameters().containsKey("quality")) {
                payload.put("quality", imageResolution(context.request().parameters()));
            }
        } else {
            // 默认关闭：size 为比例时实际像素档位由 resolution 决定，quality 作为渲染质量（缺省或 auto 默认 high）。
            if (context.customBodyParameters() == null || !context.customBodyParameters().containsKey("resolution")) {
                String resolution = AiTaskParameterReader.parameterText(context.request().parameters(), "resolution", "");
                if (StringUtils.hasText(resolution) && !"auto".equalsIgnoreCase(resolution)) {
                    payload.put("resolution", resolution.trim().toUpperCase(Locale.ROOT));
                }
            }
            if (context.customBodyParameters() == null || !context.customBodyParameters().containsKey("quality")) {
                String quality = AiTaskParameterReader.stringParameter(context.request().parameters(), "quality", "");
                payload.put("quality", StringUtils.hasText(quality) && !"auto".equalsIgnoreCase(quality) ? quality : "high");
            }
        }
        log.info("创建Evolink图片任务: taskId={}, model={}, imageCount={}, qualityAsResolution={}, quality={}, resolution={}", context.task().getId(),
                context.model(), imageUrls.size(), qualityAsResolution, payload.get("quality"), payload.get("resolution"));
        return sendImageGenerationAndPoll(context, payload);
    }

    /**
     * 发送 Evolink 图片创建请求并轮询转存结果。
     *
     * @param context AiTaskExecutionContext 当前 AI 任务上下文
     * @param payload Map<String, Object> 待发送请求体
     * @return Mono<JSONObject> 已保存的图片媒体结果
     */
    private Mono<JSONObject> sendImageGenerationAndPoll(AiTaskExecutionContext context, Map<String, Object> payload) {
        return aiHttpClient.sendJsonRequest(context.channel(), "POST", IMAGE_GENERATION_PATH, AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                .map(AiJsonUtils::responsePayload)
                .flatMap(created -> {
                    String providerTaskId = created.getString("id");
                    if (!StringUtils.hasText(providerTaskId)) {
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.evolinkReturnedNoTaskID")));
                    }
                    return context.recordProviderTaskId(providerTaskId)
                            .then(context.updateRunningProgress(10))
                            .then(pollTask(context, providerTaskId, AiTaskTypes.IMAGE))
                            .flatMap(finished -> storeImageResult(context, providerTaskId, finished));
                });
    }

    /**
     * 下载并保存Evolink图片结果。
     * <p>
     * Evolink生成的图片链接只有24小时有效期，必须转存到对象存储，否则历史记录很快失效。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param providerTaskId String Evolink任务ID
     * @param response JSONObject Evolink完成任务响应
     * @return Mono<JSONObject> 已保存的图片媒体结果
     */
    private Mono<JSONObject> storeImageResult(AiTaskExecutionContext context, String providerTaskId, JSONObject response) {
        JSONArray results = response.getJSONArray("results");
        if (results == null || results.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.evolinkTaskCompletedWithoutImageURL")));
        }
        return Flux.fromIterable(results)
                .flatMapSequential(url -> storeImage(context, String.valueOf(url)), 4)
                .collectList()
                .map(items -> AiJsonUtils.jsonObject(Map.of("items", items, "providerTaskId", providerTaskId)))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, response));
    }

    /**
     * 转存单张图片；下载过慢时退化为登记远程地址，避免任务挂到等待超时。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param url String Evolink图片地址
     * @return Mono<UploadedMediaResponse> 已保存的图片媒体
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> storeImage(AiTaskExecutionContext context, String url) {
        return aiHttpClient.downloadRemoteBinary(url, "image/png")
                .timeout(IMAGE_TRANSFER_TIMEOUT)
                .flatMap(binary -> mediaSupport.storeGeneratedMedia(context.task().getUserId(), AiTaskTypes.IMAGE,
                        imageFileName(binary.mimeType()), binary, null, null, null, url))
                .onErrorResume(error -> {
                    // 供应商图片链接24小时内可用，转存超时或失败时先登记远程地址，保证任务能正常结束。
                    log.warn("Evolink图片转存失败，改为登记远程地址: taskId={}, url={}, error={}", context.task().getId(), url, error.getMessage());
                    return mediaSupport.registerGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.IMAGE, url,
                                    "image/png", null, null, null)
                            .timeout(IMAGE_REGISTER_TIMEOUT);
                });
    }

    /**
     * 按图片MIME类型生成保存文件名。
     *
     * @param mimeType String 图片MIME类型
     * @return String 保存文件名
     */
    private static String imageFileName(String mimeType) {
        String normalized = mimeType == null ? "" : mimeType.trim().toLowerCase(Locale.ROOT);
        if ("image/jpeg".equals(normalized) || "image/jpg".equals(normalized)) return "generated-evolink-image.jpg";
        if ("image/webp".equals(normalized)) return "generated-evolink-image.webp";
        return "generated-evolink-image.png";
    }

    /**
     * 判断是否为 Wan 系列视频模型。
     *
     * @param model String 模型名称
     * @return boolean 是否匹配 Wan 系列
     */
    static boolean isWanVideoModel(String model) {
        return model != null && WAN_VIDEO_MODEL_PATTERN.matcher(model.trim()).find();
    }

    /**
     * 读取整型任务参数。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param key String 参数名称
     * @param defaultValue int 默认值
     * @return int 参数值
     */
    private static int parameterInt(AiTaskExecutionContext context, String key, int defaultValue) {
        return AiTaskParameterReader.intParameter(context.request().parameters(), key, defaultValue, 4, 15);
    }

    /**
     * 读取文本任务参数。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param key String 参数名称
     * @param defaultValue String 默认值
     * @return String 参数值
     */
    private static String parameterText(AiTaskExecutionContext context, String key, String defaultValue) {
        return AiTaskParameterReader.parameterText(context.request().parameters(), key, defaultValue);
    }

    /**
     * 规范化Evolink视频清晰度。
     *
     * @param value String 原始清晰度
     * @return String Evolink支持的清晰度
     */
    private static String normalizeQuality(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        if ("low".equals(normalized)) return "480p";
        if ("auto".equals(normalized) || "medium".equals(normalized) || "high".equals(normalized) || normalized.isEmpty()) return "720p";
        if (Set.of("480p", "720p", "1080p").contains(normalized)) return normalized;
        throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.evolinkResolutionMustBe480p720pOr1080p"));
    }

    /**
     * 规范化Evolink视频比例。
     *
     * @param value String 原始视频比例
     * @return String Evolink支持的视频比例
     */
    private static String normalizeAspectRatio(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace(" ", "");
        if (normalized.isEmpty() || "auto".equals(normalized) || "adaptive".equals(normalized)) return "adaptive";
        if (Set.of("16:9", "9:16", "1:1", "4:3", "3:4", "21:9").contains(normalized)) return normalized;
        if (normalized.matches("^\\d+x\\d+$")) {
            String[] dimensions = normalized.split("x");
            double width = Double.parseDouble(dimensions[0]);
            double height = Double.parseDouble(dimensions[1]);
            if (width <= 0 || height <= 0) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.evolinkVideoDimensionsMustBePositive"));
            double ratio = width / height;
            return Set.of("16:9", "9:16", "1:1", "4:3", "3:4", "21:9").stream()
                    .min(java.util.Comparator.comparingDouble(candidate -> Math.abs(ratio - AiImageSizeSupport.ratioValue(candidate))))
                    .orElseThrow();
        }
        throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedEvolinkAspectRatio", value));
    }

    /**
     * 将界面中的音频编号转换成渠道显式引用标签。
     * @param prompt String 用户提示词
     * @param count int 实际音频数量
     * @return String 与音频数组顺序一致的提示词
     */
    static String audioReferencePrompt(String prompt, int count) {
        String result = prompt;
        for (int index = count; index >= 1; index--) result = result.replaceAll("`?音频" + index + "(?![0-9])`?", "@audio" + index);
        List<String> missingLabels = new java.util.ArrayList<>();
        for (int index = 1; index <= count; index++) {
            String label = "@audio" + index;
            if (!result.matches("(?s).*" + java.util.regex.Pattern.quote(label) + "(?![0-9]).*")) missingLabels.add(label);
        }
        if (!missingLabels.isEmpty()) result = result + "\n\n参考音频：" + String.join("、", missingLabels);
        return result;
    }

}
