package com.novanovastudio.ai.provider;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiJsonUtils;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.MediaTokenBillingSupport;
import com.novanovastudio.ai.SeedanceFrameSupport;
import com.novanovastudio.ai.AudioMediaProbe;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * Seedance 视频与语音渠道适配器。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-28 11:45
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class SeedanceProviderAdapter implements AiProviderAdapter {

    /** Seedance视频任务接口路径 */
    private static final String VIDEO_TASK_PATH = "/contents/generations/tasks";

    /** 豆包语音音频生成地址。渠道 Base URL 仍是方舟视频地址时，语音固定走这个接口。 */
    private static final String SPEECH_URL = "https://openspeech.bytedance.com/api/v3/tts/create";

    /** 语音提示词上限，与接口文档一致。 */
    private static final int MAXIMUM_SPEECH_PROMPT_LENGTH = 3000;

    /** 仍需继续轮询的任务状态 */
    private static final Set<String> PROCESSING_STATUSES = Set.of("queued", "running");

    /** 生成失败的任务终态 */
    private static final Set<String> FAILURE_STATUSES = Set.of("failed", "cancelled", "expired");

    /** Seedance支持的视频比例 */
    private static final Map<String, Double> SUPPORTED_RATIOS = Map.of(
            "16:9", 16D / 9D,
            "4:3", 4D / 3D,
            "1:1", 1D,
            "3:4", 3D / 4D,
            "9:16", 9D / 16D,
            "21:9", 21D / 9D
    );

    /** AI HTTP客户端 */
    private final AiHttpClient aiHttpClient;

    /** AI媒体支持 */
    private final AiMediaSupport mediaSupport;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /**
     * 获取渠道调用格式。
     *
     * @return String Seedance渠道调用格式
     */
    @Override
    public String apiFormat() {
        return "seedance";
    }

    /**
     * 判断当前适配器是否支持任务类型。
     *
     * @param taskType String 任务类型
     * @return boolean 是否为视频或语音任务
     */
    @Override
    public boolean supports(String taskType) {
        return AiTaskTypes.VIDEO.equals(taskType) || AiTaskTypes.AUDIO.equals(taskType);
    }

    /**
     * 执行Seedance视频生成任务。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return Mono<JSONObject> 视频生成结果
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        if (AiTaskTypes.AUDIO.equals(context.task().getTaskType())) {
            return executeAudioTask(context);
        }
        if (!supports(context.task().getTaskType())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.seedanceSupportsVideoTasksOnly")));
        }
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("Seedance视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollSeedanceVideoTask(context, existingProviderTaskId)
                    .flatMap(finished -> storeSeedanceVideo(context, existingProviderTaskId, finished));
        }
        List<AiTaskDtos.AiTaskMediaReference> imageReferences =
                AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences =
                AiTaskParameterReader.safeReferences(context.request().videoReferences());
        List<AiTaskDtos.AiTaskMediaReference> audioReferences =
                AiTaskParameterReader.safeReferences(context.request().audioReferences());

        Mono<List<String>> imageUrls = resolveReferenceUrls(context, imageReferences);
        Mono<List<String>> videoUrls = resolveReferenceUrls(context, videoReferences);
        Mono<List<String>> audioUrls = resolveReferenceUrls(context, audioReferences);
        return Mono.zip(imageUrls, videoUrls, audioUrls)
                .flatMap(urls -> createSeedanceVideoTask(context, urls.getT1(), urls.getT2(), urls.getT3(), imageReferences));
    }

    /**
     * 调用豆包语音 seed-audio，同步返回音频后转存。
     *
     * @param context AiTaskExecutionContext 语音任务上下文
     * @return Mono<JSONObject> 含 item 的生成结果
     */
    private Mono<JSONObject> executeAudioTask(AiTaskExecutionContext context) {
        String prompt = context.request().prompt() == null ? "" : context.request().prompt().trim();
        if (prompt.length() > MAXIMUM_SPEECH_PROMPT_LENGTH) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedanceSpeechPromptTooLong")));
        }
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> audioReferences = AiTaskParameterReader.safeReferences(context.request().audioReferences());
        String speaker = speechSpeaker(context.request().parameters());
        if (imageReferences.size() > 1) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.atMostSeedanceReferenceImages", 1)));
        }
        if (audioReferences.size() > 3) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.atMostSeedanceReferenceAudios", 3)));
        }
        if (!imageReferences.isEmpty() && !audioReferences.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedanceSpeechImageAndAudioCannotMix")));
        }
        if (StringUtils.hasText(speaker) && (!imageReferences.isEmpty() || !audioReferences.isEmpty())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedanceSpeechSpeakerCannotMix")));
        }
        Mono<List<String>> imageUrls = imageReferences.isEmpty() ? Mono.just(List.of()) : resolveReferenceUrls(context, imageReferences);
        Mono<List<String>> audioUrls = audioReferences.isEmpty() ? Mono.just(List.of()) : resolveReferenceUrls(context, audioReferences);
        return Mono.zip(imageUrls, audioUrls).flatMap(urls -> {
            Map<String, Object> payload = buildSpeechPayload(context.model(), prompt, context.request().parameters(), urls.getT1(), urls.getT2());
            Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
            String url = speechUrl(context.channel().baseUrl());
            log.info("Seedance语音请求: taskId={}, model={}, url={}, imageCount={}, audioCount={}",
                    context.task().getId(), context.model(), url, urls.getT1().size(), urls.getT2().size());
            return aiHttpClient.postApiKeyJson(url, context.channel().apiKey(), context.task().getId(), body)
                    .flatMap(response -> storeSpeechResult(context, response, speechFormat(context.request().parameters())));
        });
    }

    /**
     * 解析参考媒体URL列表。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param references List<AiTaskMediaReference> 参考媒体列表
     * @return Mono<List<String>> 可供Seedance访问的媒体URL列表
     */
    private Mono<List<String>> resolveReferenceUrls(
            AiTaskExecutionContext context,
            List<AiTaskDtos.AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap(reference -> mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /**
     * 创建Seedance视频任务并等待任务完成。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param imageUrls List<String> 参考图片URL列表
     * @param videoUrls List<String> 参考视频URL列表
     * @return Mono<JSONObject> 视频生成结果
     */
    private Mono<JSONObject> createSeedanceVideoTask(
            AiTaskExecutionContext context, List<String> imageUrls, List<String> videoUrls, List<String> audioUrls,
            List<AiTaskDtos.AiTaskMediaReference> imageReferences) {
        Map<String, Object> payload = buildRequestPayload(
                context.model(), context.request().prompt(), context.request().parameters(), imageUrls, videoUrls, audioUrls,
                context.request().videoGenerationMode(), imageReferences.stream()
                        .map(AiTaskDtos.AiTaskMediaReference::role).toList(), context.customBodyParameters());
        log.info("创建Seedance视频任务: taskId={}, model={}, imageCount={}, videoCount={}, audioCount={}",
                context.task().getId(), context.model(), imageUrls.size(), videoUrls.size(), audioUrls.size());
        return aiHttpClient.sendJsonRequest(context.channel(), "POST", VIDEO_TASK_PATH, payload)
                .map(AiJsonUtils::responsePayload)
                .flatMap(created -> {
                    String providerTaskId = AiTaskParameterReader.firstNonEmpty(created.getString("id"));
                    if (!StringUtils.hasText(providerTaskId)) {
                        return Mono.error(new BusinessException(
                                ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.seedanceReturnedNoTaskID")));
                    }
                    return context.recordProviderTaskId(providerTaskId)
                            .then(context.updateRunningProgress(20))
                            .then(pollSeedanceVideoTask(context, providerTaskId))
                            .flatMap(finished -> storeSeedanceVideo(context, providerTaskId, finished));
                });
    }

    /**
     * 轮询Seedance视频任务。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param providerTaskId String Seedance任务ID
     * @return Mono<JSONObject> Seedance成功状态响应
     */
    private Mono<JSONObject> pollSeedanceVideoTask(AiTaskExecutionContext context, String providerTaskId) {
        String taskPath = VIDEO_TASK_PATH + "/" + providerTaskId;
        Duration pollingInterval = AiTaskPollingSupport.pollingInterval(properties);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, AiTaskTypes.VIDEO);
        return Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(pollingInterval)
                        .then(context.isCancelRequested())
                        .flatMap(cancelRequested -> Boolean.TRUE.equals(cancelRequested)
                                ? cancelSeedanceVideoTask(context, providerTaskId)
                                : querySeedanceVideoTask(context, providerTaskId, taskPath, attempt)))
                .next()
                .switchIfEmpty(Mono.error(AiErrorSupport.providerPollingTimeout(
                        "Seedance 视频生成超时，请稍后重试")));
    }

    /**
     * 查询一次Seedance视频任务状态。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param providerTaskId String Seedance任务ID
     * @param taskPath String Seedance任务查询路径
     * @param attempt int 当前轮询序号
     * @return Mono<JSONObject> 成功时返回状态对象，处理中返回空信号
     */
    private Mono<JSONObject> querySeedanceVideoTask(
            AiTaskExecutionContext context, String providerTaskId, String taskPath, int attempt) {
        log.debug("Seedance视频轮询第{}次: providerTaskId={}", attempt + 1, providerTaskId);
        return aiHttpClient.sendJsonRequest(context.channel(), "GET", taskPath, null)
                .retryWhen(AiTaskPollingSupport.statusQueryRetry(properties))
                .map(AiJsonUtils::responsePayload)
                .flatMap(response -> {
                    String status = AiTaskParameterReader.firstNonEmpty(response.getString("status"))
                            .toLowerCase(Locale.ROOT);
                    int progress = AiTaskPollingSupport.readProgress(response, Math.min(95, 20 + attempt));
                    return context.updateRunningProgress(progress).then(Mono.defer(() -> {
                        if ("succeeded".equals(status)) {
                            return Mono.just(response);
                        }
                        if (PROCESSING_STATUSES.contains(status)) {
                            return Mono.empty();
                        }
                        if (FAILURE_STATUSES.contains(status)) {
                            return Mono.error(AiErrorSupport.providerTaskFailure(
                                    response, seedanceFailureMessage(response, status)));
                        }
                        return Mono.error(new BusinessException(
                                ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.unknownSeedanceTaskStatus", status)));
                    }));
                });
    }

    /**
     * 取消Seedance视频任务。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param providerTaskId String Seedance任务ID
     * @return Mono<JSONObject> 取消后以异常终止当前任务
     */
    private Mono<JSONObject> cancelSeedanceVideoTask(AiTaskExecutionContext context, String providerTaskId) {
        String taskPath = VIDEO_TASK_PATH + "/" + providerTaskId;
        log.info("取消Seedance视频任务: taskId={}, providerTaskId={}", context.task().getId(), providerTaskId);
        return aiHttpClient.sendJsonRequest(context.channel(), "GET", taskPath, null)
                .map(AiJsonUtils::responsePayload)
                .flatMap(response -> requestSeedanceCancellation(context, providerTaskId, taskPath, response))
                .doOnError(exception -> log.error(
                        "取消Seedance视频任务失败: taskId={}, providerTaskId={}",
                        context.task().getId(), providerTaskId, exception))
                .then(Mono.<JSONObject>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"))));
    }

    /**
     * 根据Seedance任务状态决定是否发送远端取消请求。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param providerTaskId String Seedance任务ID
     * @param taskPath String Seedance任务路径
     * @param response JSONObject Seedance任务状态响应
     * @return Mono<Void> 远端取消处理结果
     */
    private Mono<Void> requestSeedanceCancellation(
            AiTaskExecutionContext context, String providerTaskId, String taskPath, JSONObject response) {
        String status = AiTaskParameterReader.firstNonEmpty(response.getString("status")).toLowerCase(Locale.ROOT);
        if ("queued".equals(status)) {
            return aiHttpClient.sendJsonRequest(context.channel(), "DELETE", taskPath, null)
                    .doOnSuccess(ignored -> log.info(
                            "Seedance排队任务已取消: taskId={}, providerTaskId={}",
                            context.task().getId(), providerTaskId))
                    .then();
        }
        if (Set.of("running", "succeeded", "failed", "cancelled", "expired").contains(status)) {
            log.info("Seedance任务当前状态不支持远端取消: taskId={}, providerTaskId={}, status={}",
                    context.task().getId(), providerTaskId, status);
            return Mono.empty();
        }
        return Mono.error(new BusinessException(
                ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.unknownSeedanceTaskStatus", status)));
    }

    /**
     * 下载并保存Seedance生成的视频。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param providerTaskId String Seedance任务ID
     * @param finished JSONObject Seedance成功状态响应
     * @return Mono<JSONObject> 已持久化的视频结果
     */
    private Mono<JSONObject> storeSeedanceVideo(
            AiTaskExecutionContext context, String providerTaskId, JSONObject finished) {
        JSONObject content = finished.getJSONObject("content");
        String videoUrl = content == null ? "" : AiTaskParameterReader.firstNonEmpty(content.getString("video_url"));
        if (!StringUtils.hasText(videoUrl)) {
            return Mono.error(new BusinessException(
                    ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.seedanceTaskSucceededWithoutVideoURL")));
        }
        Integer duration = finished.getInteger("duration");
        Integer durationMilliseconds = duration == null ? null : duration * 1000;
        log.info("Seedance视频任务完成: taskId={}, providerTaskId={}, duration={}",
                context.task().getId(), providerTaskId, duration);
        // Seedance结果地址仅短期有效，流式转存项目媒体存储并保留原始链接，避免整段视频进入堆内存。
        return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, videoUrl,
                        "video/mp4", null, null, durationMilliseconds)
                .map(media -> AiJsonUtils.jsonObject(Map.of(
                        "item", media,
                        "providerTaskId", providerTaskId
                )))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, finished));
    }

    /**
     * 构建Seedance视频任务请求体。
     *
     * @param model String 模型ID或推理接入点ID
     * @param prompt String 视频提示词
     * @param parameters Map<String, Object> 通用视频参数
     * @param imageUrls List<String> 参考图片URL列表
     * @param videoUrls List<String> 参考视频URL列表
     * @return Map<String, Object> Seedance请求体
     */
    static Map<String, Object> buildRequestPayload(
            String model, String prompt, Map<String, Object> parameters,
            List<String> imageUrls, List<String> videoUrls) {
        String inferredMode = imageUrls.isEmpty() && videoUrls.isEmpty()
                ? VideoGenerationMode.TEXT_TO_VIDEO
                : imageUrls.isEmpty() || !videoUrls.isEmpty()
                        ? VideoGenerationMode.REFERENCE_TO_VIDEO
                        : VideoGenerationMode.IMAGE_TO_VIDEO;
        return buildRequestPayload(model, prompt, parameters, imageUrls, videoUrls, inferredMode);
    }

    /**
     * 构建带显式生成模式的 Seedance 请求体。
     *
     * @param model String 模型 ID 或推理接入点 ID
     * @param prompt String 视频提示词
     * @param parameters Map<String, Object> 通用视频参数
     * @param imageUrls List<String> 参考图片 URL 列表
     * @param videoUrls List<String> 参考视频 URL 列表
     * @param videoGenerationMode String 视频生成模式
     * @return Map<String, Object> Seedance 请求体
     * @throws BusinessException 生成模式不受支持时抛出
     */
    static Map<String, Object> buildRequestPayload(
            String model, String prompt, Map<String, Object> parameters,
            List<String> imageUrls, List<String> videoUrls, String videoGenerationMode) {
        return buildRequestPayload(model, prompt, parameters, imageUrls, videoUrls, List.of(), videoGenerationMode, List.of(), null);
    }

    /**
     * 构建带媒体角色和参考音频的 Seedance 请求体。
     *
     * @param model 上游模型名称
     * @param prompt 提示词
     * @param parameters 视频生成参数
     * @param imageUrls 图片地址
     * @param videoUrls 参考视频地址
     * @param audioUrls 参考音频地址
     * @param videoGenerationMode 生成模式
     * @param imageRoles 显式图片角色
     * @param customBodyParameters 模型自定义请求参数
     * @return 实际发送的请求体
     * @throws BusinessException 生成模式或视频参数无效时抛出
     */
    static Map<String, Object> buildRequestPayload(
            String model, String prompt, Map<String, Object> parameters,
            List<String> imageUrls, List<String> videoUrls, List<String> audioUrls, String videoGenerationMode,
            List<String> imageRoles, JSONObject customBodyParameters) {
        String mode = VideoGenerationMode.defaultIfBlank(videoGenerationMode);
        if (!VideoGenerationMode.isSupported(mode)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedVideoGenerationMode"));
        }
        List<String> safeVideos = videoUrls == null ? List.of() : videoUrls;
        List<String> safeAudios = audioUrls == null ? List.of() : audioUrls;
        List<String> resolvedImageRoles = VideoGenerationMode.resolveNonMixedImageRoles(
                imageRoles, imageUrls.size(), mode, !safeVideos.isEmpty() || !safeAudios.isEmpty());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", model);
        payload.put("content", buildContent(prompt, imageUrls, safeVideos, safeAudios, resolvedImageRoles));
        boolean adaptiveRequired = SeedanceFrameSupport.requiresAdaptiveRatio(model, false, mode, resolvedImageRoles);
        if (!adaptiveRequired) payload.put("ratio", normalizeRatio(AiTaskParameterReader.parameterText(parameters, "size", "adaptive")));
        payload.put("resolution", normalizeResolution(AiTaskParameterReader.parameterText(parameters, "resolution", "720p")));
        payload.put("duration", parseDuration(AiTaskParameterReader.parameterText(parameters, "seconds", "5")));
        Boolean watermark = booleanParameter(parameters, "watermark");
        if (watermark != null) payload.put("watermark", watermark);
        return SeedanceFrameSupport.mergeParameters(payload, customBodyParameters, adaptiveRequired);
    }

    /**
     * 构建Seedance多模态内容列表。
     *
     * @param prompt String 视频提示词
     * @param imageUrls List<String> 参考图片URL列表
     * @param videoUrls List<String> 参考视频URL列表
     * @return List<Map<String, Object>> Seedance内容列表
     */
    private static List<Map<String, Object>> buildContent(
            String prompt, List<String> imageUrls, List<String> videoUrls, String videoGenerationMode) {
        List<String> safeVideos = videoUrls == null ? List.of() : videoUrls;
        List<String> resolvedImageRoles = VideoGenerationMode.resolveNonMixedImageRoles(
                List.of(), imageUrls.size(), videoGenerationMode, !safeVideos.isEmpty());
        return buildContent(prompt, imageUrls, safeVideos, List.of(), resolvedImageRoles);
    }

    /** 构建保留工作流媒体角色与参考音频的Seedance多模态内容列表。 */
    private static List<Map<String, Object>> buildContent(
            String prompt, List<String> imageUrls, List<String> videoUrls, List<String> audioUrls,
            List<String> resolvedImageRoles) {
        List<String> safeAudios = audioUrls == null ? List.of() : audioUrls;
        List<Map<String, Object>> content = new ArrayList<>();
        content.add(Map.of("type", "text", "text", referenceAwarePrompt(prompt, imageUrls.size(), videoUrls.size(), safeAudios.size())));
        for (int index = 0; index < imageUrls.size(); index++) {
            String imageUrl = imageUrls.get(index);
            content.add(Map.of(
                    "type", "image_url",
                    "image_url", Map.of("url", imageUrl),
                    "role", resolvedImageRoles.get(index)
            ));
        }
        for (String videoUrl : videoUrls) {
            content.add(Map.of(
                    "type", "video_url",
                    "video_url", Map.of("url", videoUrl),
                    "role", "reference_video"
            ));
        }
        for (String audioUrl : safeAudios) {
            content.add(Map.of(
                    "type", "audio_url",
                    "audio_url", Map.of("url", audioUrl),
                    "role", "reference_audio"
            ));
        }
        return content;
    }

    /**
     * 透传原始提示词，不再自动拼接参考素材编号前缀。
     *
     * @param prompt String 原始提示词
     * @param imageCount int 参考图片数量
     * @param videoCount int 参考视频数量
     * @param audioCount int 参考音频数量
     * @return String 原始提示词
     */
    private static String referenceAwarePrompt(String prompt, int imageCount, int videoCount, int audioCount) {
        return prompt == null ? "" : prompt.trim();
    }

    /**
     * 将通用尺寸参数转换为Seedance比例。
     *
     * @param value String 比例、像素尺寸或自动值
     * @return String Seedance比例
     */
    private static String normalizeRatio(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace(" ", "");
        if (normalized.isEmpty() || "auto".equals(normalized) || "adaptive".equals(normalized)) {
            return "adaptive";
        }
        if (SUPPORTED_RATIOS.containsKey(normalized)) {
            return normalized;
        }
        if (!normalized.matches("^\\d+x\\d+$")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedSeedanceAspectRatio", value));
        }
        String[] dimensions = normalized.split("x");
        double width = Double.parseDouble(dimensions[0]);
        double height = Double.parseDouble(dimensions[1]);
        if (width <= 0 || height <= 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedanceDimensionsMustBePositive"));
        }
        double ratio = width / height;
        return SUPPORTED_RATIOS.entrySet().stream()
                .min(java.util.Comparator.comparingDouble(entry -> Math.abs(entry.getValue() - ratio)))
                .orElseThrow()
                .getKey();
    }

    /**
     * 将通用清晰度参数转换为Seedance分辨率。
     *
     * @param value String 通用清晰度或Seedance分辨率
     * @return String Seedance分辨率
     */
    private static String normalizeResolution(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        normalized = switch (normalized) {
            case "low" -> "480p";
            case "auto", "medium", "high", "" -> "720p";
            default -> normalized.matches("^\\d+$") ? normalized + "p" : normalized;
        };
        if (!Set.of("480p", "720p", "1080p", "4k").contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedSeedanceResolution", value));
        }
        return normalized;
    }

    /**
     * 解析Seedance视频时长。
     *
     * @param value String 视频时长文本
     * @return int 视频时长秒数，-1表示由模型决定
     */
    private static int parseDuration(String value) {
        try {
            int duration = Integer.parseInt(value);
            if (duration == -1 || duration > 0) {
                return duration;
            }
        } catch (NumberFormatException ignored) {
            // 统一在方法末尾抛出参数异常。
        }
        throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedanceDurationMustBeAPositiveIntegerOr1"));
    }

    /**
     * 读取可选布尔参数。
     *
     * @param parameters Map<String, Object> 参数集合
     * @param key String 参数名称
     * @return Boolean 布尔值，未提供时返回null
     */
    private static Boolean booleanParameter(Map<String, Object> parameters, String key) {
        Object value = parameters == null ? null : parameters.get(key);
        if (value == null) {
            return null;
        }
        if (value instanceof Boolean booleanValue) {
            return booleanValue;
        }
        if ("true".equalsIgnoreCase(String.valueOf(value))) {
            return true;
        }
        if ("false".equalsIgnoreCase(String.valueOf(value))) {
            return false;
        }
        throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.seedanceMustBeBoolean", key));
    }

    /**
     * 读取Seedance失败原因。
     *
     * @param response JSONObject Seedance状态响应
     * @param status String Seedance任务状态
     * @return String 失败原因
     */
    private static String seedanceFailureMessage(JSONObject response, String status) {
        JSONObject error = response.getJSONObject("error");
        if (error != null && StringUtils.hasText(error.getString("message"))) {
            return error.getString("message");
        }
        return switch (status) {
            case "cancelled" -> "Seedance 视频任务已取消";
            case "expired" -> "Seedance 视频任务已超时";
            default -> "Seedance 视频生成失败";
        };
    }

    /**
     * 组装豆包语音请求。语速沿用画布 0.5 到 2，换算成接口的 speech_rate：-50 为 0.5 倍，0 为原速，100 为 2 倍。
     */
    static Map<String, Object> buildSpeechPayload(String model, String prompt, Map<String, Object> parameters,
                                                  List<String> imageUrls, List<String> audioUrls) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", StringUtils.hasText(model) ? model : "seed-audio-1.0");
        payload.put("text_prompt", prompt);
        String speaker = speechSpeaker(parameters);
        List<Map<String, String>> references = new ArrayList<>();
        if (StringUtils.hasText(speaker)) {
            references.add(Map.of("speaker", speaker));
        } else {
            for (String url : audioUrls == null ? List.<String>of() : audioUrls) {
                if (StringUtils.hasText(url)) references.add(Map.of("audio_url", url));
            }
            for (String url : imageUrls == null ? List.<String>of() : imageUrls) {
                if (StringUtils.hasText(url)) references.add(Map.of("image_url", url));
            }
        }
        if (!references.isEmpty()) payload.put("references", references);
        Map<String, Object> audioConfig = new LinkedHashMap<>();
        audioConfig.put("format", speechFormat(parameters));
        audioConfig.put("speech_rate", speechRate(parameters));
        audioConfig.put("loudness_rate", loudnessRate(parameters));
        audioConfig.put("pitch_rate", speechPitch(parameters));
        payload.put("audio_config", audioConfig);
        return payload;
    }

    private Mono<JSONObject> storeSpeechResult(AiTaskExecutionContext context, JSONObject response, String format) {
        String errorMessage = speechErrorMessage(response);
        if (StringUtils.hasText(errorMessage)) {
            return Mono.error(AiErrorSupport.providerException(200, new JSONObject(Map.of("message", errorMessage)).toJSONString(), "execution"));
        }
        Integer durationMs = speechDurationMs(response);
        String audio = response.getString("audio");
        if (StringUtils.hasText(audio)) {
            byte[] data;
            try {
                String encoded = audio.trim();
                int comma = encoded.indexOf(',');
                if (encoded.regionMatches(true, 0, "data:", 0, 5) && comma >= 0) encoded = encoded.substring(comma + 1);
                data = Base64.getMimeDecoder().decode(encoded);
            } catch (IllegalArgumentException exception) {
                data = new byte[0];
            }
            if (data.length > 0) {
                String mimeType = mimeForSpeechFormat(format);
                GeneratedBinary binary = new GeneratedBinary(data, mimeType);
                String fileName = "speech." + format;
                return Mono.fromCallable(() -> durationMs != null ? durationMs : probeSpeechDuration(binary.data(), fileName))
                        .subscribeOn(Schedulers.boundedElastic())
                        .flatMap(resolvedDuration -> mediaSupport.storeGeneratedMedia(context.task().getUserId(), AiTaskTypes.AUDIO, fileName, binary,
                                null, null, resolvedDuration != null && resolvedDuration < 0 ? null : resolvedDuration))
                        .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
            }
        }
        String url = response.getString("url");
        if (url != null && url.trim().regionMatches(true, 0, "http", 0, 4)) {
            return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.AUDIO, url.trim(), mimeForSpeechFormat(format), null, null, durationMs)
                    .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
        }
        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.seedanceSpeechReturnedNoAudio")));
    }

    private Integer probeSpeechDuration(byte[] data, String fileName) {
        try {
            Integer durationMs = AudioMediaProbe.probe(data, fileName, properties).durationMs();
            return durationMs == null ? -1 : durationMs;
        } catch (RuntimeException exception) {
            log.info("Seedance语音时长读取失败，节点改用播放器时长: fileName={}, message={}", fileName, exception.getMessage());
            return -1;
        }
    }

    private static String speechUrl(String baseUrl) {
        String base = baseUrl == null ? "" : baseUrl.trim().replaceAll("/+$", "");
        if (base.contains("openspeech.bytedance.com")) {
            if (base.endsWith("/tts/create")) return base;
            if (base.endsWith("/api/v3")) return base + "/tts/create";
            return base + "/api/v3/tts/create";
        }
        return SPEECH_URL;
    }

    private static String speechSpeaker(Map<String, Object> parameters) {
        String speaker = AiTaskParameterReader.stringParameter(parameters, "speaker", "");
        if (!StringUtils.hasText(speaker)) speaker = AiTaskParameterReader.stringParameter(parameters, "voice", "");
        return speaker == null ? "" : speaker.trim();
    }

    private static String speechFormat(Map<String, Object> parameters) {
        String format = AiTaskParameterReader.stringParameter(parameters, "responseFormat", "mp3");
        format = format == null ? "" : format.trim().toLowerCase(Locale.ROOT);
        return Set.of("mp3", "pcm", "wav", "ogg_opus").contains(format) ? format : "mp3";
    }

    private static String mimeForSpeechFormat(String format) {
        return switch (format) {
            case "wav" -> "audio/wav";
            case "pcm" -> "audio/pcm";
            case "ogg_opus" -> "audio/ogg";
            default -> "audio/mpeg";
        };
    }

    /** 0.5 倍速为 -50，原速为 0，2 倍速为 100。 */
    private static int speechRate(Map<String, Object> parameters) {
        Object value = parameters == null ? null : parameters.get("speed");
        double speed = 1;
        if (value instanceof Number number) speed = number.doubleValue();
        else if (value instanceof String text) {
            try {
                speed = Double.parseDouble(text.trim());
            } catch (NumberFormatException ignored) {
                speed = 1;
            }
        }
        if (!Double.isFinite(speed)) speed = 1;
        speed = Math.max(0.5, Math.min(2, speed));
        return (int) Math.round((speed - 1) * 100);
    }

    /** 音量 1 为 0，0.5 为 -50，2 及以上为 100。 */
    private static int loudnessRate(Map<String, Object> parameters) {
        double volume = readSpeechNumber(parameters == null ? null : parameters.get("volume"), 1);
        volume = Math.max(0.1, Math.min(10, volume));
        return (int) Math.max(-50, Math.min(100, Math.round((volume - 1) * 100)));
    }

    private static int speechPitch(Map<String, Object> parameters) {
        double pitch = readSpeechNumber(parameters == null ? null : parameters.get("pitch"), 0);
        return (int) Math.round(Math.max(-12, Math.min(12, pitch)));
    }

    private static double readSpeechNumber(Object value, double fallback) {
        double parsed = fallback;
        if (value instanceof Number number) parsed = number.doubleValue();
        else if (value instanceof String text) {
            try {
                parsed = Double.parseDouble(text.trim());
            } catch (NumberFormatException ignored) {
                parsed = fallback;
            }
        }
        return Double.isFinite(parsed) ? parsed : fallback;
    }

    private static Integer speechDurationMs(JSONObject response) {
        Double duration = response.getDouble("duration");
        if (duration == null) duration = response.getDouble("original_duration");
        if (duration == null || !Double.isFinite(duration) || duration <= 0) return null;
        return (int) Math.round(duration * 1000);
    }

    private static String speechErrorMessage(JSONObject response) {
        if (response == null) return "empty";
        if (StringUtils.hasText(response.getString("audio")) || StringUtils.hasText(response.getString("url"))) return "";
        Integer code = response.getInteger("code");
        if (code == null || code == 0) return "";
        String message = AiTaskParameterReader.firstNonEmpty(response.getString("message"), response.getString("msg"));
        return StringUtils.hasText(message) ? message : String.valueOf(code);
    }
}
