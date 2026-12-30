package com.novanovastudio.ai.provider;

import com.novanovastudio.common.TextUtils;
import com.novanovastudio.common.SystemMessage;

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
import com.novanovastudio.ai.SeedanceFrameSupport;
import com.novanovastudio.ai.TextTaskUsageSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.VideoPromptReferenceDialect;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * NANA-API 官方中转站适配器。
 * <p>
 * 文本与图片走 OpenAI 兼容协议；视频按模型配置的协议分别走 OpenAI、Seedance v3、阿里 DashScope 与可灵 Kling v2，
 * 用户只需配置渠道地址与密钥，并在“我的模型”中启用模型即可使用。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-20 18:30
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class NanaProviderAdapter implements AiProviderAdapter {

    /** OpenAI 兼容聊天补全路径。 */
    private static final String CHAT_COMPLETIONS_PATH = "/chat/completions";
    /** OpenAI 兼容图片生成路径。 */
    private static final String IMAGE_GENERATION_PATH = "/images/generations";
    /** OpenAI 兼容图片编辑路径。 */
    private static final String IMAGE_EDIT_PATH = "/images/edits";
    /** Seedance 官转视频任务路径。 */
    private static final String SEEDANCE_TASK_PATH = "/api/v3/contents/generations/tasks";
    /** Wan 视频创建任务路径。 */
    private static final String WAN_CREATE_PATH = "/api/v1/services/aigc/video-generation/video-synthesis";
    /** Wan 视频查询任务路径前缀。 */
    private static final String WAN_QUERY_PATH = "/api/v1/tasks/";
    /** 可灵 Kling v2 视频创建路径前缀。 */
    private static final String KLING_PATH_PREFIX = "/v2/kling/";
    /** 可灵 Kling v2 视频查询路径前缀。 */
    private static final String KLING_QUERY_PATH = "/v2/kling/tasks?task_ids=";
    /** 可灵 Kling v2 文生视频支持的宽高比。 */
    private static final List<String> KLING_TEXT_ASPECT_RATIOS = List.of("21:9", "16:9", "9:16", "1:1");
    /** 图片任务最大生成张数。 */
    private static final int MAXIMUM_IMAGE_COUNT = 10;
    /** 任务完成状态。 */
    private static final Set<String> SUCCESS_STATUSES = Set.of("succeeded", "success", "completed", "done");
    /** 继续轮询的任务状态。 */
    private static final Set<String> PROCESSING_STATUSES = Set.of(
            "not_start", "submitted", "queued", "in_queue", "waiting", "in_progress", "processing", "pending", "running");
    /** 失败任务状态。 */
    private static final Set<String> FAILURE_STATUSES = Set.of(
            "failed", "failure", "cancelled", "canceled", "expired");
    /** 支持的输出比例。 */
    private static final List<String> SUPPORTED_ASPECT_RATIOS = List.of("21:9", "16:9", "4:3", "1:1", "3:4", "9:16");

    /** AI HTTP 客户端。 */
    private final AiHttpClient aiHttpClient;
    /** AI 媒体支持。 */
    private final AiMediaSupport mediaSupport;
    /** 服务配置。 */
    private final NovanovaProperties properties;
    /** OpenAI 兼容渠道适配器，用作未命中专用分组时的视频兜底调用。 */
    private final OpenAiProviderAdapter openAiProviderAdapter;

    /**
     * 获取渠道调用格式。
     *
     * @return String NANA-API 渠道调用格式
     */
    @Override
    public String apiFormat() {
        return "nana";
    }

    /**
     * 判断当前渠道是否支持任务类型。
     *
     * @param taskType String 任务类型
     * @return boolean 是否支持文本、图片或视频任务
     */
    @Override
    public boolean supports(String taskType) {
        return List.of(AiTaskTypes.TEXT, AiTaskTypes.IMAGE, AiTaskTypes.VIDEO).contains(taskType);
    }

    /**
     * 执行 NANA-API 任务。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 任务结果
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return switch (context.task().getTaskType()) {
            case AiTaskTypes.TEXT -> executeTextTask(context);
            case AiTaskTypes.IMAGE -> executeImageTask(context);
            case AiTaskTypes.VIDEO -> executeVideoTask(context);
            default -> Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.nanaSupportsTextImageAndVideoTasksOnly")));
        };
    }

    /**
     * 执行文本任务，使用 OpenAI 兼容的聊天补全协议（支持多模态参考图与图文交错标签）。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 文本结果
     */
    private Mono<JSONObject> executeTextTask(AiTaskExecutionContext context) {
        List<AiTaskDtos.AiTaskMediaReference> references = AiTaskParameterReader.safeReferences(context.request().references());
        Mono<List<Map<String, Object>>> contentPartsMono = references.isEmpty()
                ? Mono.just(List.of())
                : Flux.range(0, references.size())
                        .concatMap(index -> {
                            AiTaskDtos.AiTaskMediaReference reference = references.get(index);
                            return mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference)
                                    .map(url -> {
                                        List<Map<String, Object>> parts = new ArrayList<>();
                                        if (StringUtils.hasText(reference.name())) {
                                            parts.add(Map.of("type", "text", "text", "[图" + (index + 1) + ": " + reference.name().trim() + "]"));
                                        }
                                        parts.add(Map.of("type", "image_url", "image_url", Map.of("url", url)));
                                        return parts;
                                    });
                        })
                        .collectList()
                        .map(groups -> {
                            List<Map<String, Object>> parts = new ArrayList<>();
                            parts.add(Map.of("type", "text", "text", context.request().prompt()));
                            for (List<Map<String, Object>> group : groups) {
                                parts.addAll(group);
                            }
                            return parts;
                        });
        return contentPartsMono.flatMap(contentParts -> {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("model", context.model());
            String systemPrompt = AiTaskParameterReader.stringParameter(context.request().parameters(), "systemPrompt", "");
            List<Map<String, Object>> messages = new ArrayList<>();
            if (StringUtils.hasText(systemPrompt)) {
                messages.add(Map.of("role", "system", "content", systemPrompt));
            }
            if (contentParts.isEmpty()) {
                messages.add(Map.of("role", "user", "content", context.request().prompt()));
            } else {
                messages.add(Map.of("role", "user", "content", contentParts));
            }
            payload.put("messages", messages);
            if ("json_object".equals(AiTaskParameterReader.stringParameter(context.request().parameters(), "responseFormat", ""))) {
                payload.put("response_format", Map.of("type", "json_object"));
            }
            return aiHttpClient.sendJsonRequest(openAiChannel(context), "POST", CHAT_COMPLETIONS_PATH,
                            AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                    .map(AiJsonUtils::responsePayload)
                    .map(response -> {
                        JSONObject result = AiJsonUtils.jsonObject(Map.of("content", requireChatCompletionsText(response)));
                        TextTaskUsageSupport.attachUsage(result, response);
                        return result;
                    });
        });
    }

    /**
     * 执行图片生成或图片编辑任务。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 图片结果
     */
    private Mono<JSONObject> executeImageTask(AiTaskExecutionContext context) {
        if (!AiTaskParameterReader.safeReferences(context.request().references()).isEmpty()) {
            return executeImageEditTask(context);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", context.model());
        payload.put("prompt", context.request().prompt());
        payload.put("n", AiTaskParameterReader.intParameter(context.request().parameters(), "count", 1, 1, MAXIMUM_IMAGE_COUNT));
        payload.put("size", resolveImageSize(context));
        AiTaskParameterReader.putNonAuto(payload, context.request().parameters(), "quality");
        return aiHttpClient.sendJsonRequest(openAiChannel(context), "POST", IMAGE_GENERATION_PATH,
                        AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                .flatMap(response -> storeImageItems(context, AiJsonUtils.responseArrayPayload(response, "data"))
                        .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, response)));
    }

    /**
     * 执行图片编辑任务，参考图以公网地址放在 images 数组中。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 图片结果
     */
    private Mono<JSONObject> executeImageEditTask(AiTaskExecutionContext context) {
        return Flux.fromIterable(AiTaskParameterReader.safeReferences(context.request().references()))
                .concatMap((AiTaskDtos.AiTaskMediaReference reference) -> mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList()
                .flatMap(imageUrls -> {
                    Map<String, Object> payload = new LinkedHashMap<>();
                    payload.put("model", context.model());
                    payload.put("prompt", context.request().prompt());
                    payload.put("n", AiTaskParameterReader.intParameter(context.request().parameters(), "count", 1, 1, MAXIMUM_IMAGE_COUNT));
                    payload.put("size", resolveImageSize(context));
                    payload.put("images", imageUrls.stream().map(url -> Map.of("image_url", url)).toList());
                    AiTaskParameterReader.putNonAuto(payload, context.request().parameters(), "quality");
                    return aiHttpClient.sendJsonRequest(openAiChannel(context), "POST", IMAGE_EDIT_PATH,
                            AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()));
                })
                .flatMap(response -> storeImageItems(context, AiJsonUtils.responseArrayPayload(response, "data"))
                        .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, response)));
    }

    /**
     * 执行视频任务，按模型在「基础与计费」配置的视频请求协议分发，未配置时默认走 OpenAI 兼容协议。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> executeVideoTask(AiTaskExecutionContext context) {
        VideoProtocol protocol = resolveVideoProtocol(context.videoProtocol());
        log.info("NANA-API视频协议路由: taskId={}, model={}, protocol={}",
                context.task().getId(), context.model(), protocol);
        return switch (protocol) {
            case SEEDANCE -> executeSeedanceVideoTask(context);
            case DASHSCOPE -> executeWanVideoTask(context);
            case KLING -> executeKlingVideoTask(context);
            case OPENAI -> executeOpenAiFallbackVideoTask(context);
        };
    }

    /**
     * 根据后台配置的协议标识解析 NANA-API 视频请求协议。
     *
     * @param configuredProtocol String 配置的视频协议标识（openai / seedance / dashscope / kling）
     * @return VideoProtocol 解析后的视频协议，未配置或未知时默认 OPENAI
     */
    static VideoProtocol resolveVideoProtocol(String configuredProtocol) {
        return switch (normalizeText(configuredProtocol)) {
            case "seedance" -> VideoProtocol.SEEDANCE;
            case "dashscope" -> VideoProtocol.DASHSCOPE;
            case "kling" -> VideoProtocol.KLING;
            default -> VideoProtocol.OPENAI;
        };
    }

    /**
     * 使用 OpenAI 兼容视频协议执行视频任务。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> executeOpenAiFallbackVideoTask(AiTaskExecutionContext context) {
        AiTaskExecutionContext openAiContext = new AiTaskExecutionContext(
                context.task(), openAiChannel(context), context.model(), context.thinkingEnabled(),
                context.reasoningEffort(), context.customBodyParameters(), context.request(),
                context.cancelChecker(), context.progressReporter(), context.deltaEmitter(),
                context.isCustomModel(), context.customModelConfig(),
                context.convertImageSizeToPixels(), context.imageSizeMappings(),
                context.providerTaskIdRecorder(), context.videoProtocol());
        return openAiProviderAdapter.execute(openAiContext);
    }

    /**
     * 执行 Seedance 视频任务。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> executeSeedanceVideoTask(AiTaskExecutionContext context) {
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = AiTaskParameterReader.safeReferences(context.request().videoReferences());
        List<AiTaskDtos.AiTaskMediaReference> audioReferences = AiTaskParameterReader.safeReferences(context.request().audioReferences());
        AiTaskDtos.AiChannelConfig channel = originChannel(context);
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("NANA-API Seedance视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollVideoTask(context, channel, SEEDANCE_TASK_PATH + "/" + existingProviderTaskId,
                    NanaProviderAdapter::readSeedanceState, "NANA-API Seedance视频生成超时，请稍后重试")
                    .flatMap(finished -> storeVideoResult(context, existingProviderTaskId, finished));
        }
        return Mono.zip(resolveReferenceUrls(context, imageReferences), resolveReferenceUrls(context, videoReferences), resolveReferenceUrls(context, audioReferences))
                .flatMap(urls -> {
                    Map<String, Object> payload = buildSeedancePayload(context.model(), context.request().prompt(), context.request().parameters(),
                            urls.getT1(), urls.getT2(), urls.getT3(), context.request().videoGenerationMode(),
                            imageReferences.stream().map(AiTaskDtos.AiTaskMediaReference::role).toList(), context.customBodyParameters());
                    log.info("创建NANA-API Seedance视频任务: taskId={}, model={}, imageCount={}, videoCount={}, audioCount={}",
                            context.task().getId(), context.model(), urls.getT1().size(), urls.getT2().size(), urls.getT3().size());
                    return aiHttpClient.sendJsonRequest(channel, "POST", SEEDANCE_TASK_PATH, payload)
                            .map(AiJsonUtils::responsePayload)
                            .flatMap(created -> {
                                String providerTaskId = TextUtils.firstNonEmpty(created.getString("id"), created.getString("task_id"));
                                if (!StringUtils.hasText(providerTaskId)) {
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.nanaVideoRequestReturnedNoTaskID")));
                                }
                                return context.recordProviderTaskId(providerTaskId)
                                        .then(context.updateRunningProgress(10))
                                        .then(pollVideoTask(context, channel, SEEDANCE_TASK_PATH + "/" + providerTaskId,
                                                NanaProviderAdapter::readSeedanceState, "NANA-API Seedance视频生成超时，请稍后重试"))
                                        .flatMap(finished -> storeVideoResult(context, providerTaskId, finished));
                            });
                });
    }

    /**
     * 执行 Wan 视频任务。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> executeWanVideoTask(AiTaskExecutionContext context) {
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = AiTaskParameterReader.safeReferences(context.request().videoReferences());
        List<AiTaskDtos.AiTaskMediaReference> audioReferences = AiTaskParameterReader.safeReferences(context.request().audioReferences());
        AiTaskDtos.AiChannelConfig channel = originChannel(context);
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("NANA-API Wan视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollVideoTask(context, channel, WAN_QUERY_PATH + existingProviderTaskId,
                    NanaProviderAdapter::readWanState, "NANA-API Wan视频生成超时，请稍后重试")
                    .flatMap(finished -> storeVideoResult(context, existingProviderTaskId, finished));
        }
        return Mono.zip(resolveReferenceUrls(context, imageReferences), resolveReferenceUrls(context, videoReferences), resolveReferenceUrls(context, audioReferences))
                .flatMap(urls -> {
                    Map<String, Object> payload = buildWanPayload(context.model(), context.request().prompt(), context.request().parameters(),
                            urls.getT1(), urls.getT2(), urls.getT3(), context.request().videoGenerationMode(),
                            imageReferences.stream().map(AiTaskDtos.AiTaskMediaReference::role).toList());
                    log.info("创建NANA-API Wan视频任务: taskId={}, model={}, imageCount={}, videoCount={}, audioCount={}",
                            context.task().getId(), context.model(), urls.getT1().size(), urls.getT2().size(), urls.getT3().size());
                    return aiHttpClient.sendJsonRequest(channel, "POST", WAN_CREATE_PATH,
                                    AiRequestBodySupport.mergeCustomBodyParameters(payload, context.customBodyParameters()))
                            .map(AiJsonUtils::responsePayload)
                            .flatMap(created -> {
                                JSONObject output = created.getJSONObject("output");
                                String providerTaskId = output == null ? "" : TextUtils.firstNonEmpty(output.getString("task_id"));
                                if (!StringUtils.hasText(providerTaskId)) {
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.nanaVideoRequestReturnedNoTaskID")));
                                }
                                return context.recordProviderTaskId(providerTaskId)
                                        .then(context.updateRunningProgress(10))
                                        .then(pollVideoTask(context, channel, WAN_QUERY_PATH + providerTaskId,
                                                NanaProviderAdapter::readWanState, "NANA-API Wan视频生成超时，请稍后重试"))
                                        .flatMap(finished -> storeVideoResult(context, providerTaskId, finished));
                            });
                });
    }

    /**
     * 执行可灵 Kling v2 视频任务。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> executeKlingVideoTask(AiTaskExecutionContext context) {
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = AiTaskParameterReader.safeReferences(context.request().videoReferences());
        AiTaskDtos.AiChannelConfig channel = originChannel(context);
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("NANA-API Kling视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollVideoTask(context, channel, klingQueryPath(existingProviderTaskId),
                    NanaProviderAdapter::readKlingState, "NANA-API Kling视频生成超时，请稍后重试", false)
                    .flatMap(finished -> storeVideoResult(context, existingProviderTaskId, finished));
        }
        return Mono.zip(resolveReferenceUrls(context, imageReferences), resolveReferenceUrls(context, videoReferences))
                .flatMap(urls -> {
                    List<String> imageRoles = imageReferences.stream().map(AiTaskDtos.AiTaskMediaReference::role).toList();
                    KlingVideoRequest klingRequest = buildKlingPayload(context.model(), context.request().prompt(),
                            context.request().parameters(), urls.getT1(), urls.getT2(),
                            context.request().videoGenerationMode(), imageRoles);
                    String createPath = klingCreatePath(klingRequest.endpoint(), context.model());
                    log.info("创建NANA-API Kling视频任务: taskId={}, model={}, endpoint={}, imageCount={}, videoCount={}",
                            context.task().getId(), context.model(), klingRequest.endpoint(), urls.getT1().size(), urls.getT2().size());
                    return aiHttpClient.sendJsonRequest(channel, "POST", createPath,
                                    AiRequestBodySupport.mergeCustomBodyParameters(klingRequest.payload(), context.customBodyParameters()))
                            .map(response -> response == null ? new JSONObject() : response)
                            .flatMap(created -> {
                                Integer code = created.getInteger("code");
                                if (code != null && code != 0) {
                                    return Mono.error(AiErrorSupport.providerTaskFailure(created,
                                            TextUtils.firstNonEmpty(created.getString("message"), "NANA-API Kling 视频生成失败")));
                                }
                                JSONObject data = created.getJSONObject("data");
                                String providerTaskId = TextUtils.firstNonEmpty(
                                        data == null ? null : data.getString("id"),
                                        data == null ? null : data.getString("task_id"),
                                        created.getString("id"),
                                        created.getString("task_id"));
                                if (!StringUtils.hasText(providerTaskId)) {
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.nanaVideoRequestReturnedNoTaskID")));
                                }
                                return context.recordProviderTaskId(providerTaskId)
                                        .then(context.updateRunningProgress(10))
                                        .then(pollVideoTask(context, channel, klingQueryPath(providerTaskId),
                                                NanaProviderAdapter::readKlingState, "NANA-API Kling视频生成超时，请稍后重试", false))
                                        .flatMap(finished -> storeVideoResult(context, providerTaskId, finished));
                            });
                });
    }

    /**
     * 轮询视频任务直到完成。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @param channel AiTaskDtos.AiChannelConfig 查询请求使用的渠道
     * @param path String 任务查询路径
     * @param reader Function<JSONObject, VideoTaskState> 响应状态读取器
     * @param timeoutMessage String 轮询超时提示
     * @return Mono<JSONObject> 完成状态响应
     */
    private Mono<JSONObject> pollVideoTask(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel, String path,
                                           Function<JSONObject, VideoTaskState> reader, String timeoutMessage) {
        return pollVideoTask(context, channel, path, reader, timeoutMessage, true);
    }

    /**
     * 轮询视频任务直到完成。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @param channel AiTaskDtos.AiChannelConfig 查询请求使用的渠道
     * @param path String 任务查询路径
     * @param reader Function<JSONObject, VideoTaskState> 响应状态读取器
     * @param timeoutMessage String 轮询超时提示
     * @param unwrapResponse boolean 是否通过 responsePayload 解包 {code, data}
     * @return Mono<JSONObject> 完成状态响应
     */
    private Mono<JSONObject> pollVideoTask(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel, String path,
                                           Function<JSONObject, VideoTaskState> reader, String timeoutMessage,
                                           boolean unwrapResponse) {
        Duration pollingInterval = AiTaskPollingSupport.pollingInterval(properties);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, AiTaskTypes.VIDEO);
        return Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(pollingInterval)
                        .then(context.isCancelRequested())
                        .flatMap(cancelled -> {
                            if (Boolean.TRUE.equals(cancelled)) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled")));
                            }
                            return aiHttpClient.sendJsonRequest(channel, "GET", path, null)
                                    .retryWhen(AiTaskPollingSupport.statusQueryRetry(properties))
                                    .map(response -> unwrapResponse ? AiJsonUtils.responsePayload(response) : (response == null ? new JSONObject() : response))
                                    .flatMap(response -> processVideoTaskResponse(context, response, reader.apply(response), attempt));
                        }))
                .next()
                .switchIfEmpty(Mono.<JSONObject>error(AiErrorSupport.providerPollingTimeout(timeoutMessage)));
    }

    /**
     * 处理一次视频任务查询响应。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @param response JSONObject 渠道响应载荷
     * @param state VideoTaskState 解析后的任务状态
     * @param attempt int 当前轮询序号
     * @return Mono<JSONObject> 完成时返回响应，处理中返回空信号
     */
    private Mono<JSONObject> processVideoTaskResponse(AiTaskExecutionContext context, JSONObject response, VideoTaskState state, int attempt) {
        int progress = Math.max(10, Math.min(95, state.progress() > 0 ? state.progress() : 10 + attempt));
        return context.updateRunningProgress(progress).then(Mono.defer(() -> {
            if (SUCCESS_STATUSES.contains(state.status())) return Mono.just(response);
            if (PROCESSING_STATUSES.contains(state.status())) return Mono.empty();
            if (FAILURE_STATUSES.contains(state.status())) {
                return Mono.error(AiErrorSupport.providerTaskFailure(response, TextUtils.firstNonEmpty(state.failureMessage(), "NANA-API 视频生成失败")));
            }
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                    SystemMessage.of("business.unknownNanaAPITaskStatus", state.status())));
        }));
    }

    /**
     * 保存视频结果到项目媒体存储。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @param providerTaskId String 渠道任务ID
     * @param finished JSONObject 完成状态响应
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> storeVideoResult(AiTaskExecutionContext context, String providerTaskId, JSONObject finished) {
        VideoTaskState state = resolveVideoState(finished);
        if (!mediaSupport.isHttpUrl(state.videoUrl())) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.nanaTaskSucceededWithoutVideoURL")));
        }
        Integer durationMilliseconds = state.durationSeconds() == null ? null : state.durationSeconds() * 1000;
        log.info("NANA-API视频任务完成: taskId={}, providerTaskId={}, duration={}",
                context.task().getId(), providerTaskId, state.durationSeconds());
        return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, state.videoUrl(),
                        "video/mp4", null, null, durationMilliseconds)
                .map(media -> AiJsonUtils.jsonObject(Map.of("item", media, "providerTaskId", providerTaskId)))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, finished));
    }

    /**
     * 按响应结构读取视频任务状态，兼容 Seedance v3、阿里 DashScope 与可灵 Kling v2 协议。
     *
     * @param response JSONObject 完成状态响应
     * @return VideoTaskState 视频任务状态
     */
    private static VideoTaskState resolveVideoState(JSONObject response) {
        VideoTaskState seedance = readSeedanceState(response);
        if (StringUtils.hasText(seedance.videoUrl())) return seedance;
        VideoTaskState wan = readWanState(response);
        if (StringUtils.hasText(wan.videoUrl())) return wan;
        return readKlingState(response);
    }

    /**
     * 读取 Seedance 任务状态。
     *
     * @param response JSONObject Seedance 响应
     * @return VideoTaskState 任务状态
     */
    static VideoTaskState readSeedanceState(JSONObject response) {
        JSONObject content = response.getJSONObject("content");
        JSONObject error = response.getJSONObject("error");
        return new VideoTaskState(
                normalizeText(response.getString("status")),
                readProgress(response, 0),
                content == null ? "" : TextUtils.firstNonEmpty(content.getString("video_url")),
                error == null ? "" : TextUtils.firstNonEmpty(error.getString("message")),
                response.getInteger("duration"));
    }

    /**
     * 读取 Wan 任务状态，支持 output.video_url 与 output.results[0].url 两种返回结构。
     *
     * @param response JSONObject Wan 响应
     * @return VideoTaskState 任务状态
     */
    static VideoTaskState readWanState(JSONObject response) {
        JSONObject output = response.getJSONObject("output");
        if (output == null) return new VideoTaskState("", readProgress(response, 0), "", "", null);
        // 兼容 DashScope 直接返回 output.video_url 与 results[0].url 两种结构。
        String resultUrl = "";
        JSONArray results = output.getJSONArray("results");
        if (results != null && !results.isEmpty()) {
            JSONObject result = results.getJSONObject(0);
            resultUrl = result == null ? "" : TextUtils.firstNonEmpty(result.getString("url"));
        }
        String videoUrl = TextUtils.firstNonEmpty(output.getString("video_url"), resultUrl);
        return new VideoTaskState(normalizeText(output.getString("task_status")), readProgress(response, 0), videoUrl,
                TextUtils.firstNonEmpty(output.getString("message")), null);
    }

    /**
     * 读取可灵 Kling v2 任务状态。
     *
     * @param response JSONObject Kling v2 查询响应
     * @return VideoTaskState 任务状态
     */
    static VideoTaskState readKlingState(JSONObject response) {
        if (response == null) return new VideoTaskState("", 0, "", "", null);
        Integer code = response.getInteger("code");
        if (code != null && code != 0) {
            return new VideoTaskState("failed", 0, "",
                    TextUtils.firstNonEmpty(response.getString("message"), "NANA-API Kling 视频生成失败"), null);
        }
        JSONObject entry = null;
        Object data = response.get("data");
        if (data instanceof JSONArray array) {
            entry = array.isEmpty() ? null : array.getJSONObject(0);
        } else if (data instanceof JSONObject object) {
            entry = object;
        }
        if (entry == null) return new VideoTaskState("submitted", readProgress(response, 0), "", "", null);
        String videoUrl = "";
        String outputDuration = null;
        JSONArray outputs = entry.getJSONArray("outputs");
        if (outputs != null) {
            JSONObject fallback = null;
            for (int index = 0; index < outputs.size(); index++) {
                JSONObject item = outputs.getJSONObject(index);
                if (item == null || !StringUtils.hasText(item.getString("url"))) continue;
                if ("video".equalsIgnoreCase(item.getString("type"))) {
                    videoUrl = item.getString("url").trim();
                    outputDuration = item.getString("duration");
                    break;
                }
                if (fallback == null) fallback = item;
            }
            if (!StringUtils.hasText(videoUrl) && fallback != null) {
                videoUrl = fallback.getString("url").trim();
                outputDuration = fallback.getString("duration");
            }
        }
        JSONObject usage = entry.getJSONObject("usage");
        String durationText = usage == null ? outputDuration : TextUtils.firstNonEmpty(usage.getString("output_duration"), outputDuration);
        String failureMessage = TextUtils.firstNonEmpty(entry.getString("message"), response.getString("message"));
        return new VideoTaskState(normalizeText(entry.getString("status")),
                readProgress(entry, readProgress(response, 0)), videoUrl, failureMessage, parseRoundedSeconds(durationText));
    }

    /**
     * 构建 Seedance 视频请求体。
     *
     * @param model String 模型名称
     * @param prompt String 视频提示词
     * @param parameters Map<String, Object> 页面视频参数
     * @param imageUrls List<String> 参考图片地址
     * @param videoUrls List<String> 参考视频地址
     * @param audioUrls List<String> 参考音频地址
     * @param videoGenerationMode String 视频生成模式
     * @param imageRoles List<String> 图片角色
     * @param customBodyParameters 模型自定义请求参数
     * @return Map<String, Object> Seedance 请求体
     */
    static Map<String, Object> buildSeedancePayload(String model, String prompt, Map<String, Object> parameters,
                                                     List<String> imageUrls, List<String> videoUrls, List<String> audioUrls,
                                                     String videoGenerationMode, List<String> imageRoles,
                                                     JSONObject customBodyParameters) {
        String mode = VideoGenerationMode.defaultIfBlank(videoGenerationMode);
        List<Map<String, Object>> content = new ArrayList<>();
        List<String> resolvedImageRoles = VideoGenerationMode.resolveNonMixedImageRoles(
                imageRoles, imageUrls.size(), mode, !videoUrls.isEmpty() || !audioUrls.isEmpty());
        String adaptedPrompt = VideoPromptReferenceDialect.adaptForSeedance(prompt, imageRoles, resolvedImageRoles, mode);
        content.add(Map.of("type", "text", "text", referenceAwarePrompt(adaptedPrompt, imageUrls.size(), videoUrls.size(), audioUrls.size())));
        for (int index = 0; index < imageUrls.size(); index++) {
            content.add(Map.of("type", "image_url", "image_url", Map.of("url", imageUrls.get(index)),
                    "role", resolvedImageRoles.get(index)));
        }
        for (String videoUrl : videoUrls) {
            content.add(Map.of("type", "video_url", "video_url", Map.of("url", videoUrl), "role", "reference_video"));
        }
        for (String audioUrl : audioUrls) {
            content.add(Map.of("type", "audio_url", "audio_url", Map.of("url", audioUrl), "role", "reference_audio"));
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", model);
        payload.put("content", content);
        boolean adaptiveRequired = SeedanceFrameSupport.requiresAdaptiveRatio(model, true, mode, resolvedImageRoles);
        if (!adaptiveRequired) payload.put("ratio", normalizeAspectRatio(AiTaskParameterReader.parameterText(parameters, "size", "adaptive")));
        payload.put("resolution", normalizeSeedanceResolution(AiTaskParameterReader.parameterText(parameters, "resolution", "720p")));
        payload.put("duration", normalizeDuration(parameters, 1, 15, 5));
        Boolean watermark = AiTaskParameterReader.booleanParameter(parameters, "watermark");
        if (watermark != null) payload.put("watermark", watermark);
        return SeedanceFrameSupport.mergeParameters(payload, customBodyParameters, adaptiveRequired);
    }

    /**
     * 构建 Wan 视频请求体。
     *
     * @param model String 模型名称
     * @param prompt String 视频提示词
     * @param parameters Map<String, Object> 页面视频参数
     * @param imageUrls List<String> 参考图片地址
     * @param videoUrls List<String> 参考视频地址
     * @param audioUrls List<String> 参考音频地址
     * @param videoGenerationMode String 视频生成模式
     * @param imageRoles List<String> 图片角色
     * @return Map<String, Object> Wan 请求体
     */
    static Map<String, Object> buildWanPayload(String model, String prompt, Map<String, Object> parameters,
                                                List<String> imageUrls, List<String> videoUrls, List<String> audioUrls,
                                                String videoGenerationMode, List<String> imageRoles) {
        String mode = VideoGenerationMode.defaultIfBlank(videoGenerationMode);
        List<Map<String, Object>> media = new ArrayList<>();
        for (int index = 0; index < imageUrls.size(); index++) {
            media.add(Map.of("type", VideoGenerationMode.imageRole(imageRoles, index, mode), "url", imageUrls.get(index)));
        }
        for (String videoUrl : videoUrls) media.add(Map.of("type", "reference_video", "url", videoUrl));
        for (String audioUrl : audioUrls) media.add(Map.of("type", "reference_audio", "url", audioUrl));

        Map<String, Object> input = new LinkedHashMap<>();
        input.put("prompt", referenceAwarePrompt(prompt, imageUrls.size(), videoUrls.size(), audioUrls.size()));
        if (!media.isEmpty()) input.put("media", media);

        Map<String, Object> videoParameters = new LinkedHashMap<>();
        videoParameters.put("resolution", normalizeWanResolution(AiTaskParameterReader.parameterText(parameters, "resolution", "720p")));
        videoParameters.put("ratio", normalizeAspectRatio(AiTaskParameterReader.parameterText(parameters, "size", "adaptive")));
        videoParameters.put("duration", normalizeDuration(parameters, 2, 30, 5, true));
        Boolean watermark = AiTaskParameterReader.booleanParameter(parameters, "watermark");
        if (watermark != null) videoParameters.put("watermark", watermark);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", model);
        payload.put("input", input);
        payload.put("parameters", videoParameters);
        return payload;
    }

    /**
     * 构建可灵 Kling v2 创建路径。
     *
     * @param endpoint String 端点类型（text-to-video / image-to-video / omni-video）
     * @param model String 模型名称
     * @return String 请求路径
     */
    static String klingCreatePath(String endpoint, String model) {
        String encodedModel = URLEncoder.encode(model == null ? "" : model.trim(), StandardCharsets.UTF_8).replace("+", "%20");
        return KLING_PATH_PREFIX + endpoint + "/" + encodedModel;
    }

    /**
     * 构建可灵 Kling v2 查询路径。
     *
     * @param providerTaskId String 渠道任务 ID
     * @return String 查询路径
     */
    static String klingQueryPath(String providerTaskId) {
        return KLING_QUERY_PATH + URLEncoder.encode(providerTaskId, StandardCharsets.UTF_8);
    }

    /**
     * 构建可灵 Kling v2 视频请求端点与请求体。
     *
     * @param model String 模型名称
     * @param prompt String 视频提示词
     * @param parameters Map<String, Object> 页面视频参数
     * @param imageUrls List<String> 参考图片地址
     * @param videoUrls List<String> 参考视频地址
     * @param videoGenerationMode String 视频生成模式
     * @param imageRoles List<String> 图片角色
     * @return KlingVideoRequest 目标端点与请求体
     */
    static KlingVideoRequest buildKlingPayload(String model, String prompt, Map<String, Object> parameters,
                                               List<String> imageUrls, List<String> videoUrls,
                                               String videoGenerationMode, List<String> imageRoles) {
        boolean isFlash = normalizeText(model).contains("flash");
        String mode = VideoGenerationMode.defaultIfBlank(videoGenerationMode);
        String endpoint;
        if (imageUrls.isEmpty() && videoUrls.isEmpty()) {
            endpoint = "text-to-video";
        } else if (videoUrls.isEmpty()
                && ((VideoGenerationMode.IMAGE_TO_VIDEO.equals(mode) && imageUrls.size() == 1)
                || (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode) && !isFlash && imageUrls.size() <= 2))) {
            endpoint = "image-to-video";
        } else {
            endpoint = "omni-video";
        }

        Map<String, Object> settings = new LinkedHashMap<>();
        settings.put("resolution", normalizeKlingResolution(AiTaskParameterReader.parameterText(parameters, "resolution", "720p"), isFlash));
        settings.put("duration", normalizeDuration(parameters, 3, isFlash ? 20 : 30, 5));
        if ("text-to-video".equals(endpoint)) {
            settings.put("aspect_ratio", normalizeKlingAspectRatio(AiTaskParameterReader.parameterText(parameters, "size", "16:9"), false));
        } else if ("omni-video".equals(endpoint)) {
            settings.put("aspect_ratio", normalizeKlingAspectRatio(AiTaskParameterReader.parameterText(parameters, "size", "adaptive"), true));
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        if ("text-to-video".equals(endpoint)) {
            payload.put("prompt", referenceAwarePrompt(VideoPromptReferenceDialect.adaptForKling(prompt, imageRoles, mode, 0), 0, 0, 0));
        } else {
            List<Map<String, Object>> contents = new ArrayList<>();
            String adaptedKlingPrompt = VideoPromptReferenceDialect.adaptForKling(prompt, imageRoles, mode, imageUrls.size());
            String promptText = referenceAwarePrompt(adaptedKlingPrompt, imageUrls.size(), videoUrls.size(), 0);
            if (StringUtils.hasText(promptText)) {
                contents.add(Map.of("type", "prompt", "text", promptText));
            }
            int referIndex = 0;
            for (int index = 0; index < imageUrls.size(); index++) {
                String role = VideoGenerationMode.imageRole(imageRoles, index, mode);
                if ("first_frame".equals(role)) {
                    contents.add(Map.of("type", "first_frame", "url", imageUrls.get(index)));
                } else if ("last_frame".equals(role)) {
                    contents.add(Map.of("type", "last_frame", "url", imageUrls.get(index)));
                } else {
                    contents.add(Map.of("type", "refer_image", "id", "image_" + (++referIndex), "url", imageUrls.get(index)));
                }
            }
            for (int index = 0; index < videoUrls.size(); index++) {
                contents.add(Map.of("type", "feature_video", "id", "video_" + (index + 1), "url", videoUrls.get(index)));
            }
            payload.put("contents", contents);
        }
        payload.put("settings", settings);
        Boolean watermark = AiTaskParameterReader.booleanParameter(parameters, "watermark");
        if (watermark != null) {
            payload.put("options", Map.of("watermark_info", Map.of("enabled", watermark)));
        }
        return new KlingVideoRequest(endpoint, payload);
    }

    /**
     * 解析图片生成尺寸，NANA-API 只接受像素尺寸。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return String 像素尺寸
     */
    private static String resolveImageSize(AiTaskExecutionContext context) {
        String size = AiImageSizeSupport.resolveSize(context.request().parameters(), true, context.imageSizeMappings());
        return StringUtils.hasText(size) ? size : "1024x1024";
    }

    /**
     * 保存图片结果列表。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @param data JSONArray 图片响应项
     * @return Mono<JSONObject> 图片结果
     */
    private Mono<JSONObject> storeImageItems(AiTaskExecutionContext context, JSONArray data) {
        if (data == null || data.isEmpty()) return Mono.just(AiJsonUtils.jsonObject(Map.of("items", List.of())));
        return Flux.fromIterable(data)
                .concatMap(item -> mediaSupport.storeGeneratedImageItem(context.task().getUserId(), JSON.parseObject(JSON.toJSONString(item)), null, null, 0)
                        .map(media -> JSON.parseObject(JSON.toJSONString(media), new TypeReference<Map<String, Object>>() {})))
                .collectList()
                .map(items -> AiJsonUtils.jsonObject(Map.of("items", items)));
    }

    /**
     * 解析参考媒体地址列表。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @param references List<AiTaskMediaReference> 参考媒体
     * @return Mono<List<String>> 可供渠道访问的地址列表
     */
    private Mono<List<String>> resolveReferenceUrls(AiTaskExecutionContext context, List<AiTaskDtos.AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap((AiTaskDtos.AiTaskMediaReference reference) -> mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /**
     * 读取Chat Completions文本内容，空内容按生成失败处理。
     *
     * @param response JSONObject 接口响应载荷
     * @return String 文本内容
     */
    static String readChatCompletionsText(JSONObject response) {
        JSONArray choices = response == null ? null : response.getJSONArray("choices");
        if (choices == null || choices.isEmpty()) return "";
        JSONObject message = choices.getJSONObject(0).getJSONObject("message");
        return message == null ? "" : TextUtils.firstNonEmpty(message.getString("content"));
    }

    /**
     * 读取文本结果，空内容显性报错。
     *
     * @param response JSONObject 接口响应载荷
     * @return String 文本内容
     */
    private static String requireChatCompletionsText(JSONObject response) {
        String text = readChatCompletionsText(response);
        if (!StringUtils.hasText(text)) throw AiErrorSupport.malformedResponse("execution");
        return text;
    }

    /**
     * 构建带 /v1 前缀的 OpenAI 兼容渠道，兼容用户只填站点域名的情况。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return AiChannelConfig 渠道配置
     */
    private static AiTaskDtos.AiChannelConfig openAiChannel(AiTaskExecutionContext context) {
        return channelWithBaseUrl(context.channel(), AiHttpClient.buildNanaBaseUrl(context.channel().baseUrl()));
    }

    /**
     * 构建站点根路径渠道，用于不使用 /v1 前缀的视频任务路径。
     *
     * @param context AiTaskExecutionContext 当前任务上下文
     * @return AiChannelConfig 渠道配置
     */
    private static AiTaskDtos.AiChannelConfig originChannel(AiTaskExecutionContext context) {
        return channelWithBaseUrl(context.channel(), AiHttpClient.buildNanaOriginUrl(context.channel().baseUrl()));
    }

    /**
     * 复制渠道配置并替换基础地址。
     *
     * @param channel AiChannelConfig 原渠道配置
     * @param baseUrl String 新的基础地址
     * @return AiChannelConfig 渠道配置
     */
    private static AiTaskDtos.AiChannelConfig channelWithBaseUrl(AiTaskDtos.AiChannelConfig channel, String baseUrl) {
        return new AiTaskDtos.AiChannelConfig(channel.id(), channel.name(), baseUrl, channel.apiKey(),
                channel.apiFormat(), channel.models(), channel.modelGroups());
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
     * 规范化视频比例。
     *
     * @param value String 页面尺寸或比例
     * @return String 支持的比例或 adaptive
     */
    static String normalizeAspectRatio(String value) {
        String normalized = normalizeText(value);
        if (normalized.isEmpty() || "auto".equals(normalized)) return "adaptive";
        if (SUPPORTED_ASPECT_RATIOS.contains(normalized)) return normalized;
        if (!normalized.matches("^\\d+x\\d+$")) return "adaptive";
        String[] dimensions = normalized.split("x");
        try {
            double ratio = Double.parseDouble(dimensions[0]) / Double.parseDouble(dimensions[1]);
            return SUPPORTED_ASPECT_RATIOS.stream()
                    .min(java.util.Comparator.comparingDouble(candidate -> Math.abs(ratio - AiImageSizeSupport.ratioValue(candidate))))
                    .orElse("16:9");
        } catch (NumberFormatException exception) {
            return "adaptive";
        }
    }

    /**
     * 规范化 Seedance 分辨率。
     *
     * @param value String 页面清晰度
     * @return String Seedance 分辨率
     */
    static String normalizeSeedanceResolution(String value) {
        return switch (normalizeText(value)) {
            case "low", "480p" -> "480p";
            case "", "auto", "medium", "high", "720p", "768p" -> "720p";
            case "1080p", "1088p", "1440p", "2k" -> "1080p";
            case "4k" -> "4k";
            default -> "720p";
        };
    }

    /**
     * 规范化 Wan 分辨率。
     *
     * @param value String 页面清晰度
     * @return String Wan 分辨率
     */
    static String normalizeWanResolution(String value) {
        return switch (normalizeText(value)) {
            case "low", "480p" -> "480P";
            case "", "auto", "medium", "high", "720p", "768p" -> "720P";
            default -> "1080P";
        };
    }

    /**
     * 规范化可灵 Kling v2 分辨率，Flash 仅支持 720p。
     *
     * @param value String 页面清晰度
     * @param isFlash boolean 是否为 Flash 模型
     * @return String Kling 分辨率
     */
    static String normalizeKlingResolution(String value, boolean isFlash) {
        if (isFlash) return "720p";
        return switch (normalizeText(value)) {
            case "1080p", "1088p", "1440p", "2k", "4k" -> "1080p";
            default -> "720p";
        };
    }

    /**
     * 规范化可灵 Kling v2 宽高比，不支持的 4:3 / 3:4 映射到接近的 16:9 / 9:16。
     *
     * @param value String 页面尺寸或比例
     * @param allowAdaptive boolean 是否允许 adaptive（仅 omni-video 支持）
     * @return String Kling 宽高比
     */
    static String normalizeKlingAspectRatio(String value, boolean allowAdaptive) {
        String normalized = normalizeAspectRatio(value);
        return switch (normalized) {
            case "adaptive" -> allowAdaptive ? "adaptive" : "16:9";
            case "4:3" -> "16:9";
            case "3:4" -> "9:16";
            default -> KLING_TEXT_ASPECT_RATIOS.contains(normalized) ? normalized : allowAdaptive ? "adaptive" : "16:9";
        };
    }

    /**
     * 将小数或整数秒数字符串解析为四舍五入的整数秒。
     *
     * @param value String 时长字符串
     * @return Integer 正整数秒数，无效或非正数时返回 null
     */
    private static Integer parseRoundedSeconds(String value) {
        if (!StringUtils.hasText(value)) return null;
        try {
            double seconds = Double.parseDouble(value.trim());
            return seconds > 0 ? (int) Math.round(seconds) : null;
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    /**
     * 读取视频时长并限制在协议范围内。
     *
     * @param parameters Map<String, Object> 页面参数
     * @param minimum int 最小时长
     * @param maximum int 最大时长
     * @param fallback int 缺省时长
     * @return int 视频时长
     */
    private static int normalizeDuration(Map<String, Object> parameters, int minimum, int maximum, int fallback) {
        return normalizeDuration(parameters, minimum, maximum, fallback, false);
    }

    /**
     * 读取视频时长并限制在协议范围内，可保留 -1 智能时长。
     *
     * @param parameters Map<String, Object> 页面参数
     * @param minimum int 最小时长
     * @param maximum int 最大时长
     * @param fallback int 缺省时长
     * @param allowSmart boolean 是否允许 -1
     * @return int 视频时长
     */
    private static int normalizeDuration(Map<String, Object> parameters, int minimum, int maximum, int fallback, boolean allowSmart) {
        String value = AiTaskParameterReader.parameterText(parameters, "seconds", String.valueOf(fallback)).trim();
        try {
            int seconds = Integer.parseInt(value);
            if (allowSmart && seconds == -1) return -1;
            if (seconds <= 0) return fallback;
            return Math.max(minimum, Math.min(maximum, seconds));
        } catch (NumberFormatException exception) {
            return fallback;
        }
    }

    /**
     * 读取任务进度，兼容数字和带百分号的字符串。
     *
     * @param response JSONObject 查询响应
     * @param fallback int 无法读取时的回退进度
     * @return int 任务进度
     */
    static int readProgress(JSONObject response, int fallback) {
        Object value = response == null ? null : response.get("progress");
        if (value instanceof Number number) return number.intValue();
        if (value instanceof String text) {
            String normalized = text.trim();
            if (normalized.endsWith("%")) normalized = normalized.substring(0, normalized.length() - 1).trim();
            try {
                return Integer.parseInt(normalized);
            } catch (NumberFormatException exception) {
                return fallback;
            }
        }
        return fallback;
    }

    /**
     * 规范化文本。
     *
     * @param value String 原始文本
     * @return String 小写且去除首尾空白的文本
     */
    static String normalizeText(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * NANA-API 视频协议路由类型。
     */
    enum VideoProtocol {
        /** OpenAI 兼容视频通道（/v1/videos）。 */
        OPENAI,
        /** Seedance v3 通道（/api/v3/contents/generations/tasks）。 */
        SEEDANCE,
        /** 阿里 DashScope 通道（/api/v1/services/aigc/video-generation/video-synthesis）。 */
        DASHSCOPE,
        /** 可灵 Kling v2 通道（/v2/kling/...）。 */
        KLING
    }

    /**
     * 可灵 Kling v2 视频创建请求。
     *
     * @param endpoint String 目标端点（text-to-video / image-to-video / omni-video）
     * @param payload Map<String, Object> 请求体
     */
    record KlingVideoRequest(String endpoint, Map<String, Object> payload) {
    }

    /**
     * 视频任务状态。
     *
     * @param status String 小写任务状态
     * @param progress int 任务进度
     * @param videoUrl String 视频地址
     * @param failureMessage String 失败原因
     * @param durationSeconds Integer 视频时长秒数
     */
    record VideoTaskState(String status, int progress, String videoUrl, String failureMessage, Integer durationSeconds) {
    }
}
