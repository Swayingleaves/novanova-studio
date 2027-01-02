package com.novanovastudio.ai.provider;

import com.novanovastudio.common.TextUtils;
import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.alibaba.fastjson2.TypeReference;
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
import com.novanovastudio.ai.AudioMediaProbe;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.TextTaskUsageSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.VideoPromptReferenceDialect;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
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
 * 阿里云百炼 DashScope 原生协议适配器，支持文本、图片、视频与语音合成任务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-10 21:30
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class DashScopeProviderAdapter implements AiProviderAdapter {

    /** 原生纯文本生成接口路径 */
    private static final String TEXT_GENERATION_PATH = "/services/aigc/text-generation/generation";

    /** 原生多模态生成接口路径（视觉理解、Qwen-Image、Qwen-TTS） */
    private static final String MULTIMODAL_GENERATION_PATH = "/services/aigc/multimodal-generation/generation";

    /** 万相文生图异步接口路径 */
    private static final String TEXT_TO_IMAGE_PATH = "/services/aigc/text2image/image-synthesis";

    /** 万相图生图异步接口路径 */
    private static final String IMAGE_TO_IMAGE_PATH = "/services/aigc/image2image/image-synthesis";

    /** 万相文生视频 / 图生视频 / 参考生视频异步接口路径 */
    private static final String VIDEO_SYNTHESIS_PATH = "/services/aigc/video-generation/video-synthesis";

    /** 万相首尾帧生视频异步接口路径 */
    private static final String KEYFRAME_VIDEO_SYNTHESIS_PATH = "/services/aigc/image2video/video-synthesis";

    /** 异步任务查询路径前缀 */
    private static final String TASK_QUERY_PATH_PREFIX = "/tasks/";

    /** 异步提交必填请求头 */
    private static final Map<String, String> ASYNC_HEADERS = Map.of("X-DashScope-Async", "enable");

    /** 语音合成未指定音色时使用的默认音色 */
    private static final String DEFAULT_SPEECH_VOICE = "Cherry";

    /** 异步任务仍在处理中的状态集合 */
    private static final Set<String> PROCESSING_STATUSES = Set.of("PENDING", "RUNNING");

    /** 异步任务失败或取消的终态集合 */
    private static final Set<String> FAILURE_STATUSES = Set.of("FAILED", "CANCELED", "CANCELLED", "UNKNOWN");

    /** AI HTTP 客户端 */
    private final AiHttpClient aiHttpClient;

    /** AI 媒体支持 */
    private final AiMediaSupport mediaSupport;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /**
     * 获取渠道调用格式。
     *
     * @return String dashscope
     */
    @Override
    public String apiFormat() {
        return "dashscope";
    }

    /**
     * 判断当前适配器是否支持指定任务类型。
     *
     * @param taskType String 任务类型
     * @return boolean 支持 text、image、video 与 audio
     */
    @Override
    public boolean supports(String taskType) {
        return List.of(AiTaskTypes.TEXT, AiTaskTypes.IMAGE, AiTaskTypes.VIDEO, AiTaskTypes.AUDIO).contains(taskType);
    }

    /**
     * 执行 DashScope 原生任务。
     *
     * @param context AiTaskExecutionContext AI 任务执行上下文
     * @return Mono<JSONObject> 统一结构化的任务结果
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return switch (context.task().getTaskType()) {
            case AiTaskTypes.TEXT -> executeTextTask(context);
            case AiTaskTypes.IMAGE -> executeImageTask(context);
            case AiTaskTypes.VIDEO -> executeVideoTask(context);
            case AiTaskTypes.AUDIO -> executeAudioTask(context);
            default -> Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                    SystemMessage.of("business.formatDoesNotSupportTasks", apiFormat(), context.task().getTaskType())));
        };
    }

    /**
     * 执行 DashScope 原生文本对话或视觉理解任务。
     *
     * @param context AiTaskExecutionContext 任务执行上下文
     * @return Mono<JSONObject> 含 content 的文本结果
     */
    private Mono<JSONObject> executeTextTask(AiTaskExecutionContext context) {
        List<AiTaskDtos.AiTaskMediaReference> references = AiTaskParameterReader.safeReferences(context.request().references());
        return resolveReferenceUrls(context.task().getUserId(), references)
                .flatMap(imageUrls -> {
                    boolean multimodal = !imageUrls.isEmpty() || isMultimodalTextModel(context.model());
                    String apiPath = multimodal ? MULTIMODAL_GENERATION_PATH : TEXT_GENERATION_PATH;
                    String url = AiHttpClient.buildDashScopeUrl(context.channel().baseUrl(), apiPath);
                    Map<String, Object> payload = buildTextPayload(context, imageUrls, multimodal, references);
                    Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
                    log.info("DashScope文本请求: taskId={}, model={}, url={}, multimodal={}",
                            context.task().getId(), context.model(), url, multimodal);
                    return aiHttpClient.sendBearerJsonUrlRequest(context.channel(), "POST", url, body)
                            .flatMap(DashScopeProviderAdapter::verifyResponseSuccess)
                            .map(response -> {
                                String content = extractTextContent(response);
                                if (!StringUtils.hasText(content)) {
                                    throw AiErrorSupport.malformedResponse("execution");
                                }
                                JSONObject result = AiJsonUtils.jsonObject(Map.of("content", content));
                                TextTaskUsageSupport.attachUsage(result, response);
                                return result;
                            });
                });
    }

    /**
     * 执行 DashScope 原生图片生成或图片编辑任务。
     * <p>
     * Qwen-Image 与 Wan2.6-Image 系列走多模态同步接口；万相其余生图/编辑模型走异步图像合成接口并轮询结果。
     *
     * @param context AiTaskExecutionContext 任务执行上下文
     * @return Mono<JSONObject> 含 items 的图片列表结果
     */
    private Mono<JSONObject> executeImageTask(AiTaskExecutionContext context) {
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("DashScope图片任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollAsyncTask(context, existingProviderTaskId, AiTaskTypes.IMAGE)
                    .flatMap(finished -> storeImageUrls(context, extractImageUrls(finished), finished));
        }
        List<AiTaskDtos.AiTaskMediaReference> references = AiTaskParameterReader.safeReferences(context.request().references());
        return resolveReferenceUrls(context.task().getUserId(), references)
                .flatMap(imageUrls -> {
                    if (isSyncMultimodalImageModel(context.model())) {
                        String url = AiHttpClient.buildDashScopeUrl(context.channel().baseUrl(), MULTIMODAL_GENERATION_PATH);
                        Map<String, Object> payload = buildMultimodalImagePayload(context, imageUrls);
                        Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
                        log.info("DashScope同步图片请求: taskId={}, model={}, url={}, refCount={}",
                                context.task().getId(), context.model(), url, imageUrls.size());
                        return aiHttpClient.sendBearerJsonUrlRequest(context.channel(), "POST", url, body)
                                .flatMap(DashScopeProviderAdapter::verifyResponseSuccess)
                                .flatMap(response -> storeImageUrls(context, extractImageUrls(response), response));
                    }
                    String apiPath = shouldUseImageEditPath(context.model(), imageUrls) ? IMAGE_TO_IMAGE_PATH : TEXT_TO_IMAGE_PATH;
                    String url = AiHttpClient.buildDashScopeUrl(context.channel().baseUrl(), apiPath);
                    Map<String, Object> payload = buildAsyncImagePayload(context, imageUrls);
                    Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
                    log.info("DashScope异步图片请求: taskId={}, model={}, url={}, refCount={}",
                            context.task().getId(), context.model(), url, imageUrls.size());
                    return aiHttpClient.sendBearerJsonUrlRequest(context.channel(), "POST", url, body, ASYNC_HEADERS)
                            .flatMap(DashScopeProviderAdapter::verifyResponseSuccess)
                            .flatMap(created -> {
                                String providerTaskId = extractTaskId(created);
                                if (!StringUtils.hasText(providerTaskId)) {
                                    List<String> directUrls = extractImageUrls(created);
                                    if (!directUrls.isEmpty()) {
                                        return storeImageUrls(context, directUrls, created);
                                    }
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                            SystemMessage.of("business.videoAPIReturnedNoTaskID")));
                                }
                                return context.recordProviderTaskId(providerTaskId)
                                        .then(context.updateRunningProgress(20))
                                        .then(pollAsyncTask(context, providerTaskId, AiTaskTypes.IMAGE))
                                        .flatMap(finished -> storeImageUrls(context, extractImageUrls(finished), finished));
                            });
                });
    }

    /**
     * 执行 DashScope 万相原生视频生成任务，支持文生、图生、首尾帧与参考生视频。
     *
     * @param context AiTaskExecutionContext 任务执行上下文
     * @return Mono<JSONObject> 含 item 与 providerTaskId 的视频结果
     */
    private Mono<JSONObject> executeVideoTask(AiTaskExecutionContext context) {
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("DashScope视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollAsyncTask(context, existingProviderTaskId, AiTaskTypes.VIDEO)
                    .flatMap(finished -> storeVideoResult(context, existingProviderTaskId, finished));
        }
        Mono<List<String>> imageUrlsMono = resolveReferenceUrls(context.task().getUserId(),
                AiTaskParameterReader.safeReferences(context.request().references()));
        Mono<List<String>> videoUrlsMono = resolveReferenceUrls(context.task().getUserId(),
                AiTaskParameterReader.safeReferences(context.request().videoReferences()));
        Mono<List<String>> audioUrlsMono = resolveReferenceUrls(context.task().getUserId(),
                AiTaskParameterReader.safeReferences(context.request().audioReferences()));
        return Mono.zip(imageUrlsMono, videoUrlsMono, audioUrlsMono)
                .flatMap(tuple -> {
                    List<String> imageUrls = tuple.getT1();
                    List<String> videoUrls = tuple.getT2();
                    List<String> audioUrls = tuple.getT3();
                    String mode = resolveVideoMode(context, imageUrls, videoUrls);
                    String apiPath = VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode)
                            ? KEYFRAME_VIDEO_SYNTHESIS_PATH : VIDEO_SYNTHESIS_PATH;
                    String url = AiHttpClient.buildDashScopeUrl(context.channel().baseUrl(), apiPath);
                    Map<String, Object> payload = buildVideoPayload(context, mode, imageUrls, videoUrls, audioUrls);
                    Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
                    log.info("DashScope视频请求: taskId={}, model={}, mode={}, url={}, imgCount={}, vidCount={}, audCount={}",
                            context.task().getId(), context.model(), mode, url, imageUrls.size(), videoUrls.size(), audioUrls.size());
                    return aiHttpClient.sendBearerJsonUrlRequest(context.channel(), "POST", url, body, ASYNC_HEADERS)
                            .flatMap(DashScopeProviderAdapter::verifyResponseSuccess)
                            .flatMap(created -> {
                                String providerTaskId = extractTaskId(created);
                                if (!StringUtils.hasText(providerTaskId)) {
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                            SystemMessage.of("business.videoAPIReturnedNoTaskID")));
                                }
                                return context.recordProviderTaskId(providerTaskId)
                                        .then(context.updateRunningProgress(20))
                                        .then(pollAsyncTask(context, providerTaskId, AiTaskTypes.VIDEO))
                                        .flatMap(finished -> storeVideoResult(context, providerTaskId, finished));
                            });
                });
    }

    /**
     * 执行 DashScope Qwen-TTS 原生语音合成任务。
     *
     * @param context AiTaskExecutionContext 任务执行上下文
     * @return Mono<JSONObject> 含 item 的音频结果
     */
    private Mono<JSONObject> executeAudioTask(AiTaskExecutionContext context) {
        String url = AiHttpClient.buildDashScopeUrl(context.channel().baseUrl(), MULTIMODAL_GENERATION_PATH);
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("text", context.request().prompt() == null ? "" : context.request().prompt().trim());
        String voice = TextUtils.firstNonEmpty(
                AiTaskParameterReader.stringParameter(context.request().parameters(), "voice", ""),
                AiTaskParameterReader.stringParameter(context.request().parameters(), "speaker", ""),
                DEFAULT_SPEECH_VOICE);
        input.put("voice", voice);
        String language = AiTaskParameterReader.stringParameter(context.request().parameters(), "language", "");
        if (StringUtils.hasText(language) && !"auto".equalsIgnoreCase(language)) {
            input.put("language_type", dashScopeLanguageType(language));
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("input", input);
        Map<String, Object> body = AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters());
        log.info("DashScope语音请求: taskId={}, model={}, url={}, voice={}",
                context.task().getId(), context.model(), url, voice);
        return aiHttpClient.sendBearerJsonUrlRequest(context.channel(), "POST", url, body)
                .flatMap(DashScopeProviderAdapter::verifyResponseSuccess)
                .flatMap(response -> storeAudioResult(context, response));
    }

    /**
     * 轮询 DashScope 异步任务状态直到成功、失败或超时。
     *
     * @param context AiTaskExecutionContext 任务执行上下文
     * @param providerTaskId String DashScope 返回的任务 ID
     * @param taskType String 任务类型（image 或 video）
     * @return Mono<JSONObject> 任务成功终态响应
     */
    private Mono<JSONObject> pollAsyncTask(AiTaskExecutionContext context, String providerTaskId, String taskType) {
        Duration pollingInterval = AiTaskPollingSupport.pollingInterval(properties);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, taskType);
        String queryUrl = AiHttpClient.buildDashScopeUrl(context.channel().baseUrl(), TASK_QUERY_PATH_PREFIX + providerTaskId);
        return Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(pollingInterval)
                        .then(context.isCancelRequested())
                        .flatMap(cancelRequested -> {
                            if (Boolean.TRUE.equals(cancelRequested)) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                        SystemMessage.of("business.taskCanceled")));
                            }
                            log.debug("DashScope轮询第{}次: taskId={}, providerTaskId={}",
                                    attempt + 1, context.task().getId(), providerTaskId);
                            return aiHttpClient.sendBearerJsonUrlRequest(context.channel(), "GET", queryUrl, null)
                                    .retryWhen(AiTaskPollingSupport.statusQueryRetry(properties))
                                    .flatMap(DashScopeProviderAdapter::verifyResponseSuccess)
                                    .flatMap(response -> {
                                        JSONObject output = response.getJSONObject("output");
                                        String status = output == null ? ""
                                                : TextUtils.firstNonEmpty(output.getString("task_status"))
                                                        .toUpperCase(Locale.ROOT);
                                        int progress = AiTaskPollingSupport.readProgress(response, Math.min(95, 20 + attempt));
                                        return context.updateRunningProgress(progress).then(Mono.defer(() -> {
                                            if ("SUCCEEDED".equals(status)) {
                                                return Mono.just(response);
                                            }
                                            if (PROCESSING_STATUSES.contains(status) || status.isEmpty()) {
                                                return Mono.empty();
                                            }
                                            if (FAILURE_STATUSES.contains(status)) {
                                                String message = output == null ? "" : TextUtils.firstNonEmpty(
                                                        output.getString("message"), output.getString("code"), "任务执行失败: " + status);
                                                return Mono.error(AiErrorSupport.providerTaskFailure(response, message));
                                            }
                                            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                                    "DashScope 返回未知任务状态: " + status));
                                        }));
                                    });
                        }))
                .next()
                .switchIfEmpty(Mono.error(AiErrorSupport.providerPollingTimeout("阿里云百炼生成超时，请稍后重试")));
    }

    /**
     * 校验 DashScope 业务错误包装：HTTP 200 但响应含非空 code（且无有效 output）时抛出供应商异常。
     *
     * @param response JSONObject DashScope 响应体
     * @return Mono<JSONObject> 合法响应
     */
    static Mono<JSONObject> verifyResponseSuccess(JSONObject response) {
        if (response == null) {
            return Mono.error(AiErrorSupport.malformedResponse("execution"));
        }
        String code = response.getString("code");
        if (StringUtils.hasText(code)) {
            String message = TextUtils.firstNonEmpty(response.getString("message"), code);
            return Mono.error(AiErrorSupport.providerTaskFailure(response, message));
        }
        return Mono.just(response);
    }

    /**
     * 构建 DashScope 文本或视觉理解请求体（兼容旧测试签名）。
     */
    static Map<String, Object> buildTextPayload(AiTaskExecutionContext context, List<String> imageUrls, boolean multimodal) {
        return buildTextPayload(context, imageUrls, multimodal, List.of());
    }

    /**
     * 构建 DashScope 文本或视觉理解请求体（支持图文交错角色标签与 JSON 输出约束）。
     */
    static Map<String, Object> buildTextPayload(AiTaskExecutionContext context, List<String> imageUrls, boolean multimodal,
                                                List<AiTaskDtos.AiTaskMediaReference> references) {
        String systemPrompt = AiTaskParameterReader.stringParameter(context.request().parameters(), "systemPrompt", "");
        String prompt = context.request().prompt() == null ? "" : context.request().prompt();
        List<Map<String, Object>> messages = new ArrayList<>();
        if (StringUtils.hasText(systemPrompt)) {
            messages.add(multimodal
                    ? Map.of("role", "system", "content", List.of(Map.of("text", systemPrompt)))
                    : Map.of("role", "system", "content", systemPrompt));
        }
        if (multimodal) {
            List<Map<String, Object>> contents = new ArrayList<>();
            for (int i = 0; i < imageUrls.size(); i++) {
                if (references != null && i < references.size() && StringUtils.hasText(references.get(i).name())) {
                    contents.add(Map.of("text", "[图" + (i + 1) + ": " + references.get(i).name().trim() + "]"));
                }
                contents.add(Map.of("image", imageUrls.get(i)));
            }
            contents.add(Map.of("text", prompt));
            messages.add(Map.of("role", "user", "content", contents));
        } else {
            messages.add(Map.of("role", "user", "content", prompt));
        }
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("messages", messages);
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("result_format", "message");
        parameters.put("enable_thinking", context.thinkingEnabled());
        if ("json_object".equals(AiTaskParameterReader.stringParameter(context.request().parameters(), "responseFormat", ""))) {
            parameters.put("response_format", Map.of("type", "json_object"));
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("input", input);
        payload.put("parameters", parameters);
        return payload;
    }

    /**
     * 构建 Qwen-Image / Wan2.6-Image 同步多模态生图请求体。
     */
    static Map<String, Object> buildMultimodalImagePayload(AiTaskExecutionContext context, List<String> imageUrls) {
        List<Map<String, Object>> contents = new ArrayList<>();
        for (String imageUrl : imageUrls) {
            contents.add(Map.of("image", imageUrl));
        }
        contents.add(Map.of("text", context.request().prompt() == null ? "" : context.request().prompt()));
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("messages", List.of(Map.of("role", "user", "content", contents)));
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("n", AiTaskParameterReader.intParameter(context.request().parameters(), "count", 1, 1, 6));
        parameters.put("watermark", false);
        String size = resolveDashScopeImageSize(context);
        if (StringUtils.hasText(size)) {
            parameters.put("size", size);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("input", input);
        payload.put("parameters", parameters);
        return payload;
    }

    /**
     * 构建万相异步图片生成/编辑请求体。
     */
    static Map<String, Object> buildAsyncImagePayload(AiTaskExecutionContext context, List<String> imageUrls) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("prompt", context.request().prompt() == null ? "" : context.request().prompt());
        if (!imageUrls.isEmpty()) {
            if (imageUrls.size() == 1 && !context.model().toLowerCase(Locale.ROOT).contains("wan2.5")) {
                input.put("base_image_url", imageUrls.getFirst());
            } else {
                input.put("images", imageUrls);
            }
        }
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("n", AiTaskParameterReader.intParameter(context.request().parameters(), "count", 1, 1, 4));
        parameters.put("watermark", false);
        String size = resolveDashScopeImageSize(context);
        if (StringUtils.hasText(size)) {
            parameters.put("size", size);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("input", input);
        payload.put("parameters", parameters);
        return payload;
    }

    /**
     * 构建万相原生视频生成请求体。
     */
    static Map<String, Object> buildVideoPayload(AiTaskExecutionContext context, String mode,
                                                 List<String> imageUrls, List<String> videoUrls, List<String> audioUrls) {
        Map<String, Object> input = new LinkedHashMap<>();
        String rawPrompt = context.request().prompt() == null ? "" : context.request().prompt();
        String adaptedPrompt = VideoGenerationMode.IMAGE_TO_VIDEO.equals(mode)
                ? VideoPromptReferenceDialect.adaptForSingleImageModel(rawPrompt, imageUrls.isEmpty() ? 0 : 1)
                : VideoGenerationMode.TEXT_TO_VIDEO.equals(mode)
                        ? VideoPromptReferenceDialect.adaptForGenericModel(rawPrompt)
                        : rawPrompt;
        input.put("prompt", adaptedPrompt);
        if (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode)) {
            if (!imageUrls.isEmpty()) {
                input.put("first_frame_url", imageUrls.getFirst());
            }
            if (imageUrls.size() > 1) {
                input.put("last_frame_url", imageUrls.get(1));
            }
        } else if (VideoGenerationMode.IMAGE_TO_VIDEO.equals(mode)) {
            if (!imageUrls.isEmpty()) {
                input.put("img_url", imageUrls.getFirst());
            }
        } else if (VideoGenerationMode.REFERENCE_TO_VIDEO.equals(mode)) {
            List<String> refs = new ArrayList<>();
            refs.addAll(imageUrls);
            refs.addAll(videoUrls);
            if (!refs.isEmpty()) {
                input.put("reference_urls", refs);
            }
        }
        if (!audioUrls.isEmpty()) {
            input.put("audio_url", audioUrls.getFirst());
        }
        Map<String, Object> parameters = new LinkedHashMap<>();
        int duration = AiTaskParameterReader.intParameter(context.request().parameters(), "seconds", 5, 2, 15);
        parameters.put("duration", duration);
        parameters.put("watermark", false);
        String size = AiTaskParameterReader.parameterText(context.request().parameters(), "size", "");
        String resolution = AiTaskParameterReader.stringParameter(context.request().parameters(), "resolution", "");
        if (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode)) {
            // 阿里云百炼首尾帧接口画幅跟随首帧，仅接受 parameters.resolution，不传 parameters.size。
            if (StringUtils.hasText(resolution) && !"auto".equalsIgnoreCase(resolution)) {
                parameters.put("resolution", resolution.toUpperCase(Locale.ROOT));
            }
        } else if (StringUtils.hasText(size) && !"auto".equalsIgnoreCase(size)) {
            if (size.matches("^\\d+[xX*]\\d+$")) {
                parameters.put("size", size.replace('x', '*').replace('X', '*'));
            } else {
                String resolvedSize = resolveVideoSizeForRatio(size, resolution);
                if (StringUtils.hasText(resolvedSize)) {
                    parameters.put("size", resolvedSize);
                }
            }
        } else if (StringUtils.hasText(resolution) && !"auto".equalsIgnoreCase(resolution)) {
            parameters.put("resolution", resolution.toUpperCase(Locale.ROOT));
        }
        Boolean generateAudio = VideoAudioSupport.requested(context.request().parameters());
        if (generateAudio != null) {
            parameters.put("audio", generateAudio);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("input", input);
        payload.put("parameters", parameters);
        return payload;
    }

    /**
     * 解析并转换图片尺寸为 DashScope 要求的 W*H 格式。
     */
    private static String resolveDashScopeImageSize(AiTaskExecutionContext context) {
        String resolved = AiImageSizeSupport.resolveSize(
                context.request().parameters(),
                context.convertImageSizeToPixels() || hasRatioParameter(context.request().parameters()),
                context.imageSizeMappings());
        if (!StringUtils.hasText(resolved)) {
            return "";
        }
        return resolved.replace('x', '*').replace('X', '*');
    }

    private static boolean hasRatioParameter(Map<String, Object> parameters) {
        String size = AiTaskParameterReader.parameterText(parameters, "size", "");
        return size.matches("^[1-9]\\d*:[1-9]\\d*$");
    }

    private static String resolveVideoSizeForRatio(String ratio, String resolution) {
        boolean hd = resolution != null && resolution.toLowerCase(Locale.ROOT).contains("1080");
        return switch (ratio) {
            case "9:16", "3:4" -> hd ? "1080*1920" : "720*1280";
            case "1:1" -> hd ? "1440*1440" : "960*960";
            case "4:3" -> hd ? "1440*1080" : "960*720";
            case "21:9" -> hd ? "2160*920" : "1680*720";
            default -> hd ? "1920*1080" : "1280*720";
        };
    }

    private static String resolveVideoMode(AiTaskExecutionContext context, List<String> imageUrls, List<String> videoUrls) {
        String explicit = context.request().videoGenerationMode();
        if (StringUtils.hasText(explicit)) {
            return explicit;
        }
        if (!videoUrls.isEmpty()) {
            return VideoGenerationMode.REFERENCE_TO_VIDEO;
        }
        if (imageUrls.size() >= 2) {
            return VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO;
        }
        if (imageUrls.size() == 1) {
            return VideoGenerationMode.IMAGE_TO_VIDEO;
        }
        return VideoGenerationMode.TEXT_TO_VIDEO;
    }

    private static boolean isMultimodalTextModel(String model) {
        String lower = model == null ? "" : model.toLowerCase(Locale.ROOT);
        return lower.contains("-vl") || lower.contains("omni") || lower.startsWith("qvq");
    }

    private static boolean isSyncMultimodalImageModel(String model) {
        String lower = model == null ? "" : model.toLowerCase(Locale.ROOT);
        return lower.contains("qwen-image") || lower.contains("wan2.6-image");
    }

    private static boolean shouldUseImageEditPath(String model, List<String> imageUrls) {
        if (imageUrls.isEmpty()) {
            return false;
        }
        String lower = model == null ? "" : model.toLowerCase(Locale.ROOT);
        return lower.contains("i2i") || lower.contains("edit") || lower.contains("sketch") || lower.contains("repaint");
    }

    private Mono<List<String>> resolveReferenceUrls(Long userId, List<AiTaskDtos.AiTaskMediaReference> references) {
        if (references == null || references.isEmpty()) {
            return Mono.just(List.of());
        }
        return Flux.fromIterable(references)
                .concatMap(reference -> mediaSupport.resolveReferenceUrl(userId, reference))
                .filter(StringUtils::hasText)
                .collectList();
    }

    private static String extractTaskId(JSONObject response) {
        JSONObject output = response.getJSONObject("output");
        return output == null ? "" : TextUtils.firstNonEmpty(output.getString("task_id"));
    }

    /**
     * 从 DashScope 文本或多模态响应中提取回复文本。
     */
    static String extractTextContent(JSONObject response) {
        JSONObject output = response == null ? null : response.getJSONObject("output");
        if (output == null) {
            return "";
        }
        JSONArray choices = output.getJSONArray("choices");
        if (choices != null && !choices.isEmpty()) {
            JSONObject firstChoice = choices.getJSONObject(0);
            JSONObject message = firstChoice == null ? null : firstChoice.getJSONObject("message");
            if (message != null) {
                Object content = message.get("content");
                if (content instanceof String text && StringUtils.hasText(text)) {
                    return text.trim();
                }
                if (content instanceof JSONArray parts) {
                    StringBuilder joined = new StringBuilder();
                    for (int index = 0; index < parts.size(); index++) {
                        JSONObject part = parts.getJSONObject(index);
                        if (part != null && StringUtils.hasText(part.getString("text"))) {
                            joined.append(part.getString("text"));
                        }
                    }
                    if (!joined.isEmpty()) {
                        return joined.toString().trim();
                    }
                }
            }
        }
        return TextUtils.firstNonEmpty(output.getString("text"));
    }

    /**
     * 从 DashScope 异步任务结果或多模态响应中提取全部图片地址。
     */
    static List<String> extractImageUrls(JSONObject response) {
        List<String> urls = new ArrayList<>();
        JSONObject output = response == null ? null : response.getJSONObject("output");
        if (output == null) {
            return urls;
        }
        JSONArray results = output.getJSONArray("results");
        if (results != null) {
            for (int index = 0; index < results.size(); index++) {
                JSONObject item = results.getJSONObject(index);
                String url = item == null ? "" : TextUtils.firstNonEmpty(item.getString("url"));
                if (StringUtils.hasText(url)) {
                    urls.add(url);
                }
            }
        }
        JSONArray choices = output.getJSONArray("choices");
        if (choices != null) {
            for (int index = 0; index < choices.size(); index++) {
                JSONObject choice = choices.getJSONObject(index);
                JSONObject message = choice == null ? null : choice.getJSONObject("message");
                JSONArray content = message == null ? null : message.getJSONArray("content");
                if (content == null) {
                    continue;
                }
                for (int itemIndex = 0; itemIndex < content.size(); itemIndex++) {
                    JSONObject part = content.getJSONObject(itemIndex);
                    String image = part == null ? "" : TextUtils.firstNonEmpty(part.getString("image"), part.getString("url"));
                    if (StringUtils.hasText(image)) {
                        urls.add(image);
                    }
                }
            }
        }
        return urls;
    }

    private Mono<JSONObject> storeImageUrls(AiTaskExecutionContext context, List<String> imageUrls, JSONObject rawResponse) {
        if (imageUrls.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                    SystemMessage.of("business.imageAPIReturnedNeitherB64JsonNorUrl")));
        }
        return Flux.fromIterable(imageUrls)
                .concatMap(imageUrl -> mediaSupport.storeGeneratedMediaUrl(
                                context.task().getUserId(), AiTaskTypes.IMAGE, imageUrl, "image/png", null, null, null)
                        .map(media -> JSON.parseObject(JSON.toJSONString(media), new TypeReference<Map<String, Object>>() {
                        })))
                .collectList()
                .map(items -> AiJsonUtils.jsonObject(Map.of("items", items)))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, rawResponse));
    }

    private Mono<JSONObject> storeVideoResult(AiTaskExecutionContext context, String providerTaskId, JSONObject finished) {
        JSONObject output = finished.getJSONObject("output");
        String videoUrl = output == null ? "" : TextUtils.firstNonEmpty(
                output.getString("video_url"), output.getString("url"));
        if (!mediaSupport.isHttpUrl(videoUrl)) {
            return Mono.error(AiErrorSupport.malformedResponse("execution"));
        }
        return mediaSupport.storeGeneratedMediaUrl(
                        context.task().getUserId(), AiTaskTypes.VIDEO, videoUrl, "video/mp4", null, null, null)
                .map(media -> AiJsonUtils.jsonObject(Map.of("item", media, "providerTaskId", providerTaskId)))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, finished));
    }

    private Mono<JSONObject> storeAudioResult(AiTaskExecutionContext context, JSONObject response) {
        JSONObject output = response.getJSONObject("output");
        JSONObject audio = output == null ? null : output.getJSONObject("audio");
        if (audio == null) {
            return Mono.error(AiErrorSupport.malformedResponse("execution"));
        }
        String audioUrl = TextUtils.firstNonEmpty(audio.getString("url"));
        if (mediaSupport.isHttpUrl(audioUrl)) {
            String format = audioUrl.toLowerCase(Locale.ROOT).contains(".mp3") ? "mp3" : "wav";
            String mimeType = "mp3".equals(format) ? "audio/mpeg" : "audio/wav";
            return mediaSupport.storeGeneratedMediaUrl(
                            context.task().getUserId(), AiTaskTypes.AUDIO, audioUrl, mimeType, null, null, null)
                    .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)))
                    .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, response));
        }
        String base64 = TextUtils.firstNonEmpty(audio.getString("data"));
        if (StringUtils.hasText(base64)) {
            byte[] data = Base64.getDecoder().decode(base64);
            GeneratedBinary binary = new GeneratedBinary(data, "audio/wav");
            return Mono.fromCallable(() -> probeSpeechDuration(data, "speech.wav"))
                    .subscribeOn(Schedulers.boundedElastic())
                    .flatMap(durationMs -> mediaSupport.storeGeneratedMedia(
                            context.task().getUserId(), AiTaskTypes.AUDIO, "speech.wav", binary,
                            null, null, durationMs != null && durationMs < 0 ? null : durationMs))
                    .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)))
                    .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, response));
        }
        return Mono.error(AiErrorSupport.malformedResponse("execution"));
    }

    private static String dashScopeLanguageType(String language) {
        String trimmed = language.trim();
        if ("Chinese,Yue".equalsIgnoreCase(trimmed) || "Cantonese".equalsIgnoreCase(trimmed)) {
            return "Cantonese";
        }
        int commaIndex = trimmed.indexOf(',');
        return commaIndex > 0 ? trimmed.substring(0, commaIndex).trim() : trimmed;
    }

    private Integer probeSpeechDuration(byte[] data, String fileName) {
        try {
            Integer durationMs = AudioMediaProbe.probe(data, fileName, properties).durationMs();
            return durationMs == null ? -1 : durationMs;
        } catch (RuntimeException exception) {
            log.info("DashScope语音时长读取失败，节点改用播放器时长: fileName={}, message={}", fileName, exception.getMessage());
            return -1;
        }
    }
}
