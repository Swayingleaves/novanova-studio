package com.novanovastudio.ai.provider;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AudioMediaProbe;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.AiJsonUtils;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiProviderRequestTracking;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.MediaTokenBillingSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.util.retry.Retry;

/**
 * @title        CustomProviderAdapter.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  自定义模型渠道适配器
 * @createTime   2026-08-24 00:00
 * <p>
 * 按模型配置的请求示例模板组装请求体（{{prompt}}等占位符替换），POST到渠道baseUrl发起调用，
 * 再按配置的结果路径（如data.image.url、data[0].b64_json）提取媒体地址或图片内容；视频模型与开启异步的图片能力支持提交后轮询查询接口，
 * 全部提取失败时交给默认文本模型（LLM）从响应原文中提取媒体地址。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class CustomProviderAdapter implements AiProviderAdapter {

    /** AI构造请求体返回空内容或非法JSON时的最大重试次数 */
    private static final int BODY_BUILD_MAX_RETRIES = 2;

    /** 请求体模板占位符匹配，如{{prompt}} */
    private static final Pattern PLACEHOLDER_PATTERN = Pattern.compile("\\{\\{(\\w+)}}");

    /** 常见媒体URL匹配 */
    private static final Pattern MEDIA_URL_PATTERN = Pattern.compile("https?://[^\\s\"'<>]+");

    /** AI HTTP客户端 */
    private final AiHttpClient aiHttpClient;

    /** AI媒体支持 */
    private final AiMediaSupport mediaSupport;

    /** 服务配置，读取统一轮询间隔 */
    private final NovanovaProperties properties;

    /**
     * AgentScope模型工厂。
     * <p>
     * 懒加载以避免与适配器注册表（构造依赖本适配器）形成初始化循环依赖。
     */
    @Autowired
    @Lazy
    private AgentScopeModelFactory agentScopeModelFactory;

    /**
     * 获取渠道调用格式
     *
     * @return String 渠道调用格式
     */
    @Override
    public String apiFormat() {
        return "custom";
    }

    /**
     * 判断当前适配器是否支持任务类型，支持图片、视频与音频。
     *
     * @param taskType String 任务类型
     * @return boolean 是否支持
     */
    @Override
    public boolean supports(String taskType) {
        return List.of(AiTaskTypes.IMAGE, AiTaskTypes.VIDEO, AiTaskTypes.AUDIO).contains(taskType);
    }

    /**
     * 执行自定义模型任务
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return Mono<JSONObject> 任务结果JSON
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return switch (context.task().getTaskType()) {
            case AiTaskTypes.IMAGE -> executeImageTask(context);
            case AiTaskTypes.VIDEO -> executeVideoTask(context);
            case AiTaskTypes.AUDIO -> executeAudioTask(context);
            default -> Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.customFormatDoesNotSupportTasks", context.task().getTaskType())));
        };
    }

    /**
     * 执行自定义模型图片任务，按是否有参考图判定文生图或图生图模式。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return Mono<JSONObject> 图片结果
     */
    private Mono<JSONObject> executeImageTask(AiTaskExecutionContext context) {
        String mode = AiTaskParameterReader.safeReferences(context.request().references()).isEmpty()
                ? "text-to-image" : "image-to-image";
        PersistenceDtos.CustomModelGroupConfig group = requireGroup(context, mode);
        AtomicReference<JSONObject> responseRef = new AtomicReference<>();
        return resolveReferenceUrls(context, AiTaskParameterReader.safeReferences(context.request().references()))
                .flatMap(referenceUrls -> submitAndResolveResult(context, group, mode, AiTaskTypes.IMAGE, referenceUrls, List.of(), List.of(), responseRef))
                .flatMap(result -> registerMedia(context, AiTaskTypes.IMAGE, result))
                .doOnNext(output -> MediaTokenBillingSupport.attachUsageAtPath(output, responseRef.get(), group.usagePath()));
    }

    /**
     * 执行自定义模型视频任务，按请求的视频生成模式或参考图判定文生视频、图生视频或全能参考模式。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return Mono<JSONObject> 视频结果
     */
    private Mono<JSONObject> executeVideoTask(AiTaskExecutionContext context) {
        String mode = resolveVideoMode(context);
        PersistenceDtos.CustomModelGroupConfig group = requireGroup(context, mode);
        AtomicReference<JSONObject> responseRef = new AtomicReference<>();
        return Mono.zip(
                        resolveReferenceUrls(context, AiTaskParameterReader.safeReferences(context.request().references())),
                        resolveReferenceUrls(context, AiTaskParameterReader.safeReferences(context.request().videoReferences())),
                        resolveReferenceUrls(context, AiTaskParameterReader.safeReferences(context.request().audioReferences())))
                .flatMap(tuple -> submitAndResolveResult(context, group, mode, AiTaskTypes.VIDEO, tuple.getT1(), tuple.getT2(), tuple.getT3(), responseRef))
                .flatMap(url -> registerMedia(context, AiTaskTypes.VIDEO, url))
                .doOnNext(output -> MediaTokenBillingSupport.attachUsageAtPath(output, responseRef.get(), group.usagePath()));
    }

    /**
     * 执行自定义模型语音任务。JSON 交付沿用结果路径解析，二进制交付把响应体直接存成音频。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return Mono<JSONObject> 音频结果
     */
    private Mono<JSONObject> executeAudioTask(AiTaskExecutionContext context) {
        PersistenceDtos.CustomModelGroupConfig group = requireGroup(context, "text-to-speech");
        String format = speechFormat(group.audioResponseFormat());
        if ("binary".equals(group.audioResultDelivery())) {
            return submitAndResolveBinaryAudio(context, group, format)
                    .flatMap(binary -> storeAudioBytes(context, binary, format));
        }
        AtomicReference<JSONObject> speechResponse = new AtomicReference<>();
        return submitAndResolveResult(context, group, "text-to-speech", AiTaskTypes.AUDIO, List.of(), List.of(), List.of(), speechResponse)
                .flatMap(result -> registerAudio(context, result, format, speechResponse.get()));
    }

    /**
     * 按二进制交付拉取语音：同步响应体就是音频；异步时提交响应是带任务ID的JSON，查询响应才是音频字节。
     */
    private Mono<GeneratedBinary> submitAndResolveBinaryAudio(AiTaskExecutionContext context,
                                                              PersistenceDtos.CustomModelGroupConfig group, String format) {
        boolean asyncEnabled = Boolean.TRUE.equals(group.asyncQuery());
        String existingProviderTaskId = context.existingProviderTaskId();
        if (asyncEnabled && StringUtils.hasText(group.queryPath()) && StringUtils.hasText(existingProviderTaskId)) {
            return pollBinaryAudio(context, group, existingProviderTaskId, format);
        }
        if (!StringUtils.hasText(group.requestPath())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customModelRequestPathIsMissing")));
        }
        String method = normalizeMethod(group.requestMethod());
        String url = resolveCustomUrl(context.channel().baseUrl(), group.requestPath(), null);
        String mimeType = mimeForSpeechFormat(format);
        return resolveSubmitBody(context, group, List.of(), List.of(), List.of())
                .flatMap(body -> sendBinaryAudio(context, method, url, body, mimeType, "text-to-speech", group.requestHeaders()))
                .flatMap(binary -> acceptBinaryAudioOrPoll(context, group, binary, format, asyncEnabled));
    }

    private Mono<GeneratedBinary> acceptBinaryAudioOrPoll(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                                          GeneratedBinary binary, String format, boolean asyncEnabled) {
        if (!looksLikeJson(binary)) {
            return Mono.just(binary);
        }
        JSONObject response = AiJsonUtils.parseJson(new String(binary.data(), StandardCharsets.UTF_8));
        String errorMessage = providerErrorMessage(response);
        if (StringUtils.hasText(errorMessage)) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.customModelRequestFailed", errorMessage)));
        }
        String extracted = extractByPath(response, group.resultPath());
        if (asyncEnabled && StringUtils.hasText(group.queryPath()) && StringUtils.hasText(extracted)) {
            log.info("自定义模型音频提交返回任务ID，开始轮询: taskId={}, providerTaskId={}", context.task().getId(), extracted);
            return context.recordProviderTaskId(extracted).then(pollBinaryAudio(context, group, extracted, format));
        }
        return Mono.error(AiErrorSupport.providerException(200, new String(binary.data(), StandardCharsets.UTF_8), "execution"));
    }

    private Mono<GeneratedBinary> pollBinaryAudio(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                                  String taskId, String format) {
        Duration interval = AiTaskPollingSupport.pollingInterval(properties);
        String method = normalizeMethod(group.queryMethod());
        String queryUrl = resolveCustomUrl(context.channel().baseUrl(), group.queryPath(), taskId);
        Mono<JSONObject> bodyMono = resolveQueryBody(context, group, taskId).cache();
        String mimeType = mimeForSpeechFormat(format);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, AiTaskTypes.AUDIO);
        return Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(interval)
                        .then(context.isCancelRequested())
                        .flatMap(cancelRequested -> {
                            if (Boolean.TRUE.equals(cancelRequested)) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled")));
                            }
                            return bodyMono.flatMap(body -> sendBinaryAudio(context, method, queryUrl, body, mimeType, "text-to-speech", group.queryHeaders())
                                    .retryWhen(Retry.max(2).filter(CustomProviderAdapter::isTransientNetworkError))
                                    .flatMap(binary -> {
                                        if (!looksLikeJson(binary)) {
                                            return Mono.just(binary);
                                        }
                                        JSONObject response = AiJsonUtils.parseJson(new String(binary.data(), StandardCharsets.UTF_8));
                                        String errorMessage = providerErrorMessage(response);
                                        if (StringUtils.hasText(errorMessage)) {
                                            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.customModelQueryFailed", errorMessage)));
                                        }
                                        log.info("自定义模型音频查询尚未完成: taskId={}, providerTaskId={}, attempt={}",
                                                context.task().getId(), taskId, attempt + 1);
                                        return Mono.empty();
                                    }));
                        }))
                .next()
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                        SystemMessage.of("business.cannotParseMediaURLCheckAPIExamplesAndResultPath", "音频"))));
    }

    private Mono<GeneratedBinary> sendBinaryAudio(AiTaskExecutionContext context, String method, String url, JSONObject body,
                                                  String mimeType, String mode, Map<String, String> customHeaders) {
        log.info("自定义模型音频请求: taskId={}, mode={}, method={}, url={}, body={}", context.task().getId(), mode, method, url,
                abbreviate(body == null ? "" : body.toJSONString()));
        Mono<GeneratedBinary> request = hasCustomHeaders(customHeaders)
                ? aiHttpClient.sendBearerBinaryUrlRequest(context.channel(), method, url, body, mimeType, customHeaders)
                : aiHttpClient.sendBearerBinaryUrlRequest(context.channel(), method, url, body, mimeType);
        if ("POST".equals(method)) {
            return request;
        }
        return AiProviderRequestTracking.markIfPresent().flatMap(accepted -> Boolean.TRUE.equals(accepted)
                ? request
                : Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"))));
    }

    private Mono<JSONObject> registerAudio(AiTaskExecutionContext context, String result, String format, JSONObject response) {
        SpeechContent content;
        try {
            content = readSpeechContent(result, response, format);
        } catch (RuntimeException exception) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                    SystemMessage.of("business.cannotParseMediaURLCheckAPIExamplesAndResultPath", "音频")));
        }
        if (StringUtils.hasText(content.url())) {
            return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.AUDIO, content.url(), mimeForSpeechFormat(content.format()), null, null, content.durationMs(), context.channel().apiKey())
                    .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
        }
        return storeAudioBytes(context, new GeneratedBinary(content.data(), mimeForSpeechFormat(content.format())), content.format(), content.durationMs());
    }

    private Mono<JSONObject> storeAudioBytes(AiTaskExecutionContext context, GeneratedBinary binary, String format) {
        return storeAudioBytes(context, binary, format, null);
    }

    private Mono<JSONObject> storeAudioBytes(AiTaskExecutionContext context, GeneratedBinary binary, String format, Integer knownDurationMs) {
        if (binary.data() == null || binary.data().length == 0) {
            return Mono.error(AiErrorSupport.malformedResponse("execution"));
        }
        String mimeType = mimeForSpeechFormat(format);
        GeneratedBinary audio = new GeneratedBinary(binary.data(), mimeType);
        String fileName = "speech." + format;
        return Mono.fromCallable(() -> {
                    if (knownDurationMs != null && knownDurationMs > 0) return knownDurationMs;
                    Integer durationMs = probeSpeechDuration(audio.data(), fileName);
                    return durationMs == null ? -1 : durationMs;
                })
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(durationMs -> mediaSupport.storeGeneratedMedia(context.task().getUserId(), AiTaskTypes.AUDIO, fileName, audio,
                        null, null, durationMs < 0 ? null : durationMs))
                .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
    }

    private Integer probeSpeechDuration(byte[] data, String fileName) {
        try {
            return AudioMediaProbe.probe(data, fileName, properties).durationMs();
        } catch (RuntimeException exception) {
            log.info("自定义模型语音时长读取失败，节点改用播放器时长: fileName={}, message={}", fileName, exception.getMessage());
            return null;
        }
    }

    private static double speechSpeed(Map<String, Object> parameters) {
        Object value = parameters == null ? null : parameters.get("speed");
        double parsed = 1;
        if (value instanceof Number number) {
            parsed = number.doubleValue();
        } else if (value instanceof String text) {
            try {
                parsed = Double.parseDouble(text.trim());
            } catch (NumberFormatException ignored) {
                parsed = 1;
            }
        }
        if (!Double.isFinite(parsed)) return 1;
        double clamped = Math.max(0.5, Math.min(2, parsed));
        return Math.round(clamped * 10d) / 10d;
    }

    private static int speechPitch(Map<String, Object> parameters) {
        Object value = parameters == null ? null : parameters.get("pitch");
        double pitch = value instanceof Number number ? number.doubleValue() : 0;
        if (!Double.isFinite(pitch)) pitch = 0;
        return (int) Math.round(Math.max(-12, Math.min(12, pitch)));
    }

    private static double speechVolume(Map<String, Object> parameters) {
        Object value = parameters == null ? null : parameters.get("volume");
        double volume = value instanceof Number number ? number.doubleValue() : 1;
        if (!Double.isFinite(volume)) volume = 1;
        volume = Math.max(0.1, Math.min(10, volume));
        return Math.round(volume * 10d) / 10d;
    }

    private static String speechLanguage(Map<String, Object> parameters) {
        String language = AiTaskParameterReader.stringParameter(parameters, "language", "auto");
        return StringUtils.hasText(language) ? language.trim() : "auto";
    }

    private static String speechFormat(String value) {
        String format = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        return Set.of("pcm", "wav", "flac").contains(format) ? format : "mp3";
    }

    private static String mimeForSpeechFormat(String format) {
        return switch (format) {
            case "wav" -> "audio/wav";
            case "pcm" -> "audio/pcm";
            case "flac" -> "audio/flac";
            default -> "audio/mpeg";
        };
    }

    /**
     * 从自定义音频 JSON 里取出音频。结果路径优先；没有时依次看 data.audio、audio。
     * 内容按网址、data URL、hex、base64 识别。时长和格式读取 extra_info。
     */
    static SpeechContent readSpeechContent(String extracted, JSONObject response, String configuredFormat) {
        String value = extracted == null ? "" : extracted.trim();
        if (!StringUtils.hasText(value) && response != null) {
            value = AiTaskParameterReader.firstNonEmpty(extractByPath(response, "data.audio"), extractByPath(response, "audio"));
        }
        String format = speechFormat(AiTaskParameterReader.firstNonEmpty(extractByPath(response, "extra_info.audio_format"), configuredFormat));
        Integer durationMs = speechDurationMs(response);
        if (!StringUtils.hasText(value)) {
            throw new IllegalArgumentException("empty audio");
        }
        if (isHttpUrl(value)) {
            return new SpeechContent(null, value, format, durationMs);
        }
        if (value.regionMatches(true, 0, "data:", 0, 5)) {
            int comma = value.indexOf(',');
            if (comma < 0) throw new IllegalArgumentException("invalid data url");
            return new SpeechContent(Base64.getDecoder().decode(value.substring(comma + 1)), null, format, durationMs);
        }
        if (isHexAudio(value)) {
            return new SpeechContent(decodeHex(value), null, format, durationMs);
        }
        return new SpeechContent(Base64.getDecoder().decode(value), null, format, durationMs);
    }

    private static Integer speechDurationMs(JSONObject response) {
        String length = extractByPath(response, "extra_info.audio_length");
        if (!StringUtils.hasText(length)) length = extractByPath(response, "audio_length");
        if (!StringUtils.hasText(length)) return null;
        try {
            int durationMs = Integer.parseInt(length.trim());
            return durationMs > 0 ? durationMs : null;
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static boolean isHexAudio(String value) {
        if (value.length() < 64 || (value.length() & 1) != 0) return false;
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            boolean hex = (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f') || (character >= 'A' && character <= 'F');
            if (!hex) return false;
        }
        return true;
    }

    private static byte[] decodeHex(String hex) {
        byte[] data = new byte[hex.length() / 2];
        for (int index = 0; index < data.length; index++) {
            int high = Character.digit(hex.charAt(index * 2), 16);
            int low = Character.digit(hex.charAt(index * 2 + 1), 16);
            if (high < 0 || low < 0) throw new IllegalArgumentException("invalid hex");
            data[index] = (byte) ((high << 4) + low);
        }
        return data;
    }

    /** 自定义音频解析结果。url 和 data 只会有一个有值。 */
    record SpeechContent(byte[] data, String url, String format, Integer durationMs) {
    }

    private static boolean looksLikeJson(GeneratedBinary binary) {
        String mime = binary.mimeType() == null ? "" : binary.mimeType().toLowerCase();
        if (mime.contains("json")) return true;
        byte[] data = binary.data();
        if (data == null) return false;
        int index = 0;
        while (index < data.length && (data[index] == ' ' || data[index] == '\n' || data[index] == '\r' || data[index] == '\t')) {
            index++;
        }
        return index < data.length && (data[index] == '{' || data[index] == '[');
    }

    /**
     * 提交请求并解析最终媒体地址或图片内容。
     * <p>
     * 提交响应按结果路径提取：命中http(s)地址时直接成功；视频配置查询路径、或图片能力开启异步开关时，
     * 将提取结果作为任务ID进入轮询；图片同步结果可为地址或Base64内容；其余情况交给默认文本模型提取地址。
     *
     * @param context           AiTaskExecutionContext AI任务执行上下文
     * @param group             PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param mode              String 能力或模式
     * @param taskKind          String 任务类型
     * @param referenceUrls     List<String> 参考图片URL列表
     * @param videoReferenceUrls List<String> 参考视频URL列表
     * @param audioReferenceUrls List<String> 参考音频URL列表
     * @return Mono<String> 媒体URL或Base64图片内容
     */
    private Mono<String> submitAndResolveResult(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                             String mode, String taskKind, List<String> referenceUrls, List<String> videoReferenceUrls,
                                             List<String> audioReferenceUrls, AtomicReference<JSONObject> speechResponse) {
        boolean inlineContent = AiTaskTypes.IMAGE.equals(taskKind) || AiTaskTypes.AUDIO.equals(taskKind);
        // 统一按能力/模式级的异步开关判定是否走轮询。
        boolean asyncEnabled = Boolean.TRUE.equals(group.asyncQuery());
        String existingProviderTaskId = context.existingProviderTaskId();
        if (asyncEnabled && StringUtils.hasText(group.queryPath()) && StringUtils.hasText(existingProviderTaskId)) {
            log.info("自定义模型恢复轮询上游任务: taskId={}, taskKind={}, mode={}, providerTaskId={}",
                    context.task().getId(), taskKind, mode, existingProviderTaskId);
            return pollQuery(context, group, existingProviderTaskId, taskKind, speechResponse);
        }
        if (!StringUtils.hasText(group.requestPath())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customModelRequestPathIsMissing")));
        }
        String method = normalizeMethod(group.requestMethod());
        String url = resolveCustomUrl(context.channel().baseUrl(), group.requestPath(), null);
        Mono<JSONObject> bodyMono = resolveSubmitBody(context, group, referenceUrls, videoReferenceUrls, audioReferenceUrls);
        return bodyMono.flatMap(body -> {
                    log.info("自定义模型提交请求: taskId={}, taskType={}, mode={}, method={}, url={}, body={}", context.task().getId(), taskKind,
                            mode, method, url, abbreviate(body == null ? "" : body.toJSONString()));
                    Mono<JSONObject> request = Mono.defer(() -> sendBearerJsonRequest(context, method, url, body, group.requestHeaders()));
                    if ("POST".equals(method)) {
                        return request;
                    }
                    // GET 提交不会走统一的 POST 标记，这里在真正发出前单独记录。
                    return AiProviderRequestTracking.markIfPresent().flatMap(accepted -> Boolean.TRUE.equals(accepted)
                            ? request
                            : Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"))));
                })
                .flatMap(response -> {
                    log.info("自定义模型提交响应: taskId={}, mode={}, response={}", context.task().getId(), mode,
                            AiJsonUtils.formatResponseForLog(response).toJSONString());
                    String errorMessage = providerErrorMessage(response);
                    if (StringUtils.hasText(errorMessage)) {
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.customModelRequestFailed", errorMessage)));
                    }
                    String extracted = extractByPath(response, group.resultPath());
                    if (!StringUtils.hasText(extracted) && AiTaskTypes.AUDIO.equals(taskKind)) {
                        extracted = AiTaskParameterReader.firstNonEmpty(extractByPath(response, "data.audio"), extractByPath(response, "audio"));
                    }
                    // 异步模式下提交阶段的提取值通常是任务 ID，不能拼接结果前缀，避免把任务 ID 误判为最终地址
                    if (!asyncEnabled) {
                        extracted = applyResultUrlPrefix(extracted, group.resultUrlPrefix());
                    }
                    // 提交响应直接给出媒体地址时无需轮询
                    if (isHttpUrl(extracted)) {
                        rememberSpeechResponse(speechResponse, response);
                        return Mono.just(extracted);
                    }
                    // 仅当开启异步查询且配置了查询路径时按任务 ID 轮询
                    if (asyncEnabled && StringUtils.hasText(group.queryPath()) && StringUtils.hasText(extracted)) {
                        log.info("自定义模型提交响应返回任务ID，开始轮询: taskId={}, taskKind={}, mode={}, providerTaskId={}",
                                context.task().getId(), taskKind, mode, extracted);
                        return context.recordProviderTaskId(extracted)
                                .then(pollQuery(context, group, extracted, taskKind, speechResponse));
                    }
                    // 图片和音频的同步结果可以是地址、hex、Base64 或 data URL。
                    if (inlineContent && StringUtils.hasText(extracted)) {
                        rememberSpeechResponse(speechResponse, response);
                        return Mono.just(extracted);
                    }
                    rememberSpeechResponse(speechResponse, response);
                    return extractWithAgent(context, taskKind, response);
                });
    }

    /**
     * 构造提交请求体：GET无请求体；配置了AI构造提示词时交给Agent生成；否则按模板+占位符拼接。
     *
     * @param context           AiTaskExecutionContext AI任务执行上下文
     * @param group             PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param referenceUrls     List<String> 参考图片URL列表
     * @param videoReferenceUrls List<String> 参考视频URL列表
     * @param audioReferenceUrls List<String> 参考音频URL列表
     * @return Mono<JSONObject> 请求体，GET时为空对象
     */
    private Mono<JSONObject> resolveSubmitBody(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                               List<String> referenceUrls, List<String> videoReferenceUrls,
                                               List<String> audioReferenceUrls) {
        String method = normalizeMethod(group.requestMethod());
        if ("GET".equals(method)) {
            // Mono.just不允许null；GET时HTTP客户端忽略请求体，返回空对象即可
            return Mono.just(new JSONObject());
        }
        if (StringUtils.hasText(group.aiRequestPrompt())) {
            return buildBodyWithAgent(context, group, group.aiRequestPrompt(), "请求体", referenceUrls, videoReferenceUrls, audioReferenceUrls, null);
        }
        return Mono.fromCallable(() -> {
            JSONObject body = parseRenderedBody(
                    renderTemplate(group.requestTemplate(), buildPlaceholders(context, group, group.requestTemplate(), referenceUrls, videoReferenceUrls, audioReferenceUrls, null)), "请求示例");
            keepCanvasSpeechLanguage(body, context.task().getTaskType(), context.request().parameters());
            return body;
        }).flatMap(body -> translateCanvasSpeech(context, body));
    }

    /**
     * 轮询查询接口直到提取到媒体地址（图片可为Base64内容）或超时。
     *
     * @param context  AiTaskExecutionContext AI任务执行上下文
     * @param group    PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param taskId   String 提交响应提取的任务ID
     * @param taskKind String 任务类型
     * @return Mono<String> 媒体URL或Base64图片内容
     */
    private Mono<String> pollQuery(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                   String taskId, String taskKind, AtomicReference<JSONObject> speechResponse) {
        // 轮询间隔统一使用全局AI_TASK_POLLING_INTERVAL_SECONDS配置
        Duration interval = AiTaskPollingSupport.pollingInterval(properties);
        boolean inlineContent = AiTaskTypes.IMAGE.equals(taskKind) || AiTaskTypes.AUDIO.equals(taskKind);
        String method = normalizeMethod(group.queryMethod());
        String queryUrl = resolveCustomUrl(context.channel().baseUrl(), group.queryPath(), taskId);
        // 查询请求体只构造一次：AI构造模式避免每轮重复调用LLM，模板模式渲染结果幂等。
        Mono<JSONObject> bodyMono = resolveQueryBody(context, group, taskId).cache();
        AtomicReference<JSONObject> lastResponse = new AtomicReference<>();
        // 进度只增不减，渠道偶尔回退或重启恢复时不让前端百分比倒退。
        int initialProgress = context.task().getProgress() == null ? 20 : Math.max(20, Math.min(95, context.task().getProgress()));
        AtomicInteger lastProgress = new AtomicInteger(initialProgress);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, taskKind);
        Mono<String> polling = Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(interval)
                        .then(context.isCancelRequested())
                        .<JSONObject>flatMap(cancelRequested -> {
                            if (Boolean.TRUE.equals(cancelRequested)) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled")));
                            }
                            int fallback = Math.min(95, 20 + attempt);
                            return bodyMono.flatMap(body -> {
                                        log.info("自定义模型查询轮询第{}次: taskId={}, providerTaskId={}, method={}, url={}, body={}",
                                                attempt + 1, context.task().getId(), taskId, method, queryUrl, abbreviate(body == null ? "" : body.toJSONString()));
                                        return sendBearerJsonRequest(context, method, queryUrl, body, group.queryHeaders())
                                                // GOAWAY/连接重置等瞬态IO错误重发新连接即可恢复，不放大为任务失败
                                                .retryWhen(Retry.max(2).filter(CustomProviderAdapter::isTransientNetworkError))
                                                .doOnNext(response -> lastResponse.set(response))
                                                .flatMap(response -> {
                                                    String errorMessage = providerErrorMessage(response);
                                                    if (StringUtils.hasText(errorMessage)) {
                                                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.customModelQueryFailed", errorMessage)));
                                                    }
                                                    String taskFailure = providerTaskFailureMessage(response);
                                                    if (StringUtils.hasText(taskFailure)) {
                                                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.customModelQueryFailed", taskFailure)));
                                                    }
                                                    log.info("自定义模型查询轮询第{}次响应: taskId={}, providerTaskId={}, response={}",
                                                            attempt + 1, context.task().getId(), taskId,
                                                            AiJsonUtils.formatResponseForLog(response).toJSONString());
                                                    int progress = Math.max(lastProgress.get(), providerProgress(response, fallback));
                                                    lastProgress.set(progress);
                                                    return context.updateRunningProgress(progress).thenReturn(response);
                                                });
                                    });
                        }))
                .map(response -> {
                    if (isTaskInProgress(response)) {
                        return "";
                    }
                    String value = extractByPath(response, group.queryResultPath());
                    if (!StringUtils.hasText(value) && AiTaskTypes.AUDIO.equals(taskKind)) {
                        value = AiTaskParameterReader.firstNonEmpty(extractByPath(response, "data.audio"), extractByPath(response, "audio"));
                    }
                    value = applyResultUrlPrefix(value, group.resultUrlPrefix());
                    if (isHttpUrl(value) || (inlineContent && StringUtils.hasText(value))) {
                        rememberSpeechResponse(speechResponse, response);
                    }
                    return value;
                })
                // 图片和音频查询结果可以是地址、hex、Base64 或 data URL；视频仍只认 http(s)
                .filter(value -> isHttpUrl(value) || (inlineContent && StringUtils.hasText(value)))
                .next()
                .switchIfEmpty(Mono.defer(() -> {
                    JSONObject finalResp = lastResponse.get() == null ? new JSONObject() : lastResponse.get();
                    rememberSpeechResponse(speechResponse, finalResp);
                    return extractWithAgent(context, taskKind, finalResp);
                }));
        return context.updateRunningProgress(lastProgress.get()).then(polling);
    }

    /** 仅当配置了非空自定义请求头时调用带请求头重载，避免影响未配置自定义头时的既有调用方式。 */
    private Mono<JSONObject> sendBearerJsonRequest(AiTaskExecutionContext context, String method, String url,
                                                     JSONObject body, Map<String, String> customHeaders) {
        return hasCustomHeaders(customHeaders)
                ? aiHttpClient.sendBearerJsonUrlRequest(context.channel(), method, url, body, customHeaders)
                : aiHttpClient.sendBearerJsonUrlRequest(context.channel(), method, url, body);
    }

    private static boolean hasCustomHeaders(Map<String, String> customHeaders) {
        return customHeaders != null && !customHeaders.isEmpty();
    }

    /**
     * 读取渠道返回的执行进度。取不到时按轮询次数兜底，并把结果限制在 1 到 95 之间。
     *
     * @param response JSONObject 查询响应
     * @param fallback int 兜底进度
     * @return int 进度，1 到 95
     */
    private static int providerProgress(JSONObject response, int fallback) {
        int progress = AiTaskPollingSupport.readProgress(response, fallback);
        return Math.max(1, Math.min(95, progress));
    }

    /**
     * 构造查询请求体：GET无请求体；配置了AI构造提示词时交给Agent生成；否则按模板+占位符拼接。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param group   PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param taskId  String 轮询任务ID
     * @return Mono<JSONObject> 查询请求体，GET时为空对象
     */
    private Mono<JSONObject> resolveQueryBody(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                              String taskId) {
        String method = normalizeMethod(group.queryMethod());
        if ("GET".equals(method)) {
            // Mono.just不允许null；GET时HTTP客户端忽略请求体，返回空对象即可
            return Mono.just(new JSONObject());
        }
        if (StringUtils.hasText(group.aiQueryPrompt())) {
            return buildBodyWithAgent(context, group, group.aiQueryPrompt(), "查询请求体", List.of(), List.of(), List.of(), taskId);
        }
        return Mono.fromCallable(() -> parseRenderedBody(
                renderTemplate(group.queryRequestTemplate(), buildPlaceholders(context, group, group.queryRequestTemplate(), List.of(), List.of(), List.of(), taskId)), "查询请求示例"));
    }

    /**
     * 交由默认文本模型按用户提示词与本次请求参数构造请求体JSON。
     *
     * @param context           AiTaskExecutionContext AI任务执行上下文
     * @param group             PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param userPrompt        String 用户配置的AI构造提示词
     * @param purpose           String 构造用途（请求体/查询请求体），用于错误提示
     * @param referenceUrls     List<String> 参考图片URL列表
     * @param videoReferenceUrls List<String> 参考视频URL列表
     * @param audioReferenceUrls List<String> 参考音频URL列表
     * @param taskId            String 轮询任务ID，提交阶段为null
     * @return Mono<JSONObject> AI构造的请求体
     */
    private Mono<JSONObject> buildBodyWithAgent(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                                String userPrompt, String purpose, List<String> referenceUrls,
                                                List<String> videoReferenceUrls, List<String> audioReferenceUrls, String taskId) {
        String prompt = "你是AI请求体构造助手。请严格按用户要求构造JSON请求体对象。\n\n"
                + "用户构造要求：\n" + renderPromptPlaceholders(userPrompt, group, generateAudioPlaceholder(context)) + "\n\n"
                + "本次请求信息：\n" + describeRequestParameters(context, group, referenceUrls, videoReferenceUrls, audioReferenceUrls, taskId) + "\n\n"
                + "【约束规则】：严格仅包含用户构造要求或示例中明确需要的字段，严禁自行扩展未提及的额外字段（如 count、batch 等）。\n"
                + "【重要】请求模型名称必须原样使用「请求模型名称」给出的值，不得改写、缩写或推测变体。\n"
                + "只返回请求体JSON对象，不要返回解释、Markdown代码块或任何其他内容。";
        log.info("AI构造请求体请求: taskId={}, purpose={}, prompt={}", context.task().getId(), purpose, abbreviate(prompt));
        AtomicReference<String> agentOutput = new AtomicReference<>();
        return Mono.defer(() -> agentScopeModelFactory.defaultTextModel()
                        .flatMap(model -> {
                            Msg userMsg = Msg.builder().role(MsgRole.USER).textContent(prompt).build();
                            // 聚合整条流而非取首个块：deepseek思考模式首个SSE增量块content为空
                            return model.stream(List.of(userMsg), List.of(), GenerateOptions.builder().build())
                                    .map(CustomProviderAdapter::chatResponseText)
                                    .collectList()
                                    .map(parts -> String.join("", parts))
                                    .timeout(Duration.ofSeconds(properties.timeoutSettings().aiRequestBodyTimeoutSeconds()));
                        })
                        .doOnNext(text -> {
                            agentOutput.set(text);
                            log.info("AI构造请求体响应: taskId={}, purpose={}, output={}", context.task().getId(), purpose, abbreviate(text));
                        })
                        .map(CustomProviderAdapter::extractFirstJsonObject)
                        // AI可能改写服务端权威字段（如把模型名写成近似的错误标识），统一回填为真实值
                        .map(body -> applyAuthoritativePlaceholders(body, context, group))
                        // 偶发空返回或非法JSON：清空上次输出记录并有限重试后再判定失败
                        .retryWhen(Retry.fixedDelay(BODY_BUILD_MAX_RETRIES, Duration.ofMillis(200))
                                .filter(CustomProviderAdapter::isRetryableBodyError)
                                .doAfterRetry(retrySignal -> agentOutput.set(null))))
                .onErrorResume(exception -> Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                        SystemMessage.of("business.aIFailedToBuild", purpose, exception.getMessage(),
                                StringUtils.hasText(agentOutput.get()) ? "，AI返回内容: " + abbreviate(agentOutput.get()) : ""))))
                .flatMap(body -> translateCanvasSpeech(context, body));
    }

    /**
     * 将用户构造提示词中的占位符替换为服务端确定的值。
     * <p>
     * 提示词里的占位符（如示例JSON中的{@code "model": "{{model}}"}}）原本要求模型自行翻译成实际值，
     * 但模型可能改写这类标识（例如把 seedance-2.0-fast-text-to-video 写成 seedance-2.0-fast-to-video），
     * 造成第三方接口拒绝请求。这里在提示词层面先替换为真实值，模型只需原样照抄。
     * 提示词为自然语言与内嵌JSON混排，占位符值按JSON字符串转义后替换，保证内嵌JSON仍然合法。
     *
     * @param userPrompt 用户配置的AI构造提示词
     * @param group      PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param generateAudio Boolean 视频任务的生成音频开关，非视频任务为空（不替换 {{generateAudio}}）
     * @return String 替换后的提示词
     */
    private static String renderPromptPlaceholders(String userPrompt, PersistenceDtos.CustomModelGroupConfig group, Boolean generateAudio) {
        if (!StringUtils.hasText(userPrompt)) {
            return userPrompt;
        }
        String requestModelName = group.requestModelName();
        String rendered = StringUtils.hasText(requestModelName) ? userPrompt.replace("{{model}}", escapeJsonString(requestModelName)) : userPrompt;
        return generateAudio == null ? rendered : rendered.replace("{{generateAudio}}", String.valueOf(generateAudio));
    }

    /**
     * 视频任务「生成音频」占位符的值：按本次开关，没传按开启（接口只认布尔时不能给 null）；非视频任务为空。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return Boolean 占位符值
     */
    private static Boolean generateAudioPlaceholder(AiTaskExecutionContext context) {
        if (!AiTaskTypes.VIDEO.equals(context.task().getTaskType())) {
            return null;
        }
        return !Boolean.FALSE.equals(VideoAudioSupport.requested(context.request().parameters()));
    }

    /**
     * 回填AI构造结果中由服务端掌握的权威字段。
     * <p>
     * AI构造请求体时，{@code {{model}}}、{@code {{prompt}}}等占位符只以文本形式出现在提示词里，
     * 需由模型自行翻译成实际值。模型可能改写这些值（如把模型名写成近似的错误标识），
     * 导致第三方接口拒绝请求。因此这里对已存在的字段强制回填为服务端确定的值：
     * 模型名取配置的请求模型名称，提示词取用户原始提示词。字段不存在时不新增，
     * 避免引入用户未要求的额外字段。
     *
     * @param body    AI构造出的请求体
     * @param context AI任务执行上下文
     * @param group   PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @return JSONObject 回填后的请求体
     */
    private static JSONObject applyAuthoritativePlaceholders(JSONObject body, AiTaskExecutionContext context,
                                                            PersistenceDtos.CustomModelGroupConfig group) {
        if (body == null) {
            return body;
        }
        String requestModelName = group.requestModelName();
        if (StringUtils.hasText(requestModelName) && body.containsKey("model")) {
            String current = body.getString("model");
            if (!requestModelName.equals(current)) {
                body.put("model", requestModelName);
            }
        }
        // 提示词原样透传：用户写的内容不应被模型改写或截断
        String prompt = context.request().prompt();
        if (StringUtils.hasText(prompt) && body.containsKey("prompt")) {
            String current = body.getString("prompt");
            if (!prompt.equals(current)) {
                body.put("prompt", prompt);
            }
        }
        keepCanvasSpeechLanguage(body, context.task().getTaskType(), context.request().parameters());
        return body;
    }

    /**
     * 画布选定的语言写入 MiniMax language_boost。
     * 构造提示词若要求省略该字段，这里仍按画布选择补上；已有值不覆盖。自动语言不新增字段。
     */
    static void keepCanvasSpeechLanguage(JSONObject body, String taskType, Map<String, Object> parameters) {
        if (body == null || !AiTaskTypes.AUDIO.equals(taskType) || !body.containsKey("voice_setting")) return;
        String language = speechLanguage(parameters);
        if (!StringUtils.hasText(language) || "auto".equals(language)) return;
        if (!StringUtils.hasText(body.getString("language_boost"))) body.put("language_boost", language);
        JSONObject voice = body.getJSONObject("voice_setting");
        if (voice == null) return;
        String mapped = SpeechLanguageSupport.defaultVoice(language);
        String current = voice.getString("voice_id");
        if (StringUtils.hasText(mapped) && (!StringUtils.hasText(current) || SpeechLanguageSupport.DEFAULT_VOICE.equals(current.trim()))) {
            voice.put("voice_id", mapped);
        }
    }

    /** 画布语言不是中文或粤语时，把即将朗读的 text 译成该语言。 */
    private Mono<JSONObject> translateCanvasSpeech(AiTaskExecutionContext context, JSONObject body) {
        if (body == null || !AiTaskTypes.AUDIO.equals(context.task().getTaskType())) return Mono.just(body == null ? new JSONObject() : body);
        String language = speechLanguage(context.request().parameters());
        String text = body.getString("text");
        if (!SpeechLanguageSupport.shouldTranslate(language, text)) return Mono.just(body);
        return SpeechLanguageSupport.translate(agentScopeModelFactory, properties.timeoutSettings().aiRequestBodyTimeoutSeconds(), text, language)
                .doOnNext(translated -> log.info("语音文本已按画布语言翻译: taskId={}, language={}", context.task().getId(), language))
                .map(translated -> {
                    body.put("text", translated);
                    return body;
                });
    }

    /**
     * 描述本次请求的实际参数，供AI构造请求体时参考。
     *
     * @param context           AiTaskExecutionContext AI任务执行上下文
     * @param group             PersistenceDtos.CustomModelGroupConfig 当前能力或模式配置
     * @param referenceUrls     List<String> 参考图片URL列表
     * @param videoReferenceUrls List<String> 参考视频URL列表
     * @param audioReferenceUrls List<String> 参考音频URL列表
     * @param taskId            String 轮询任务ID，可为null
     * @return String 参数描述文本
     */
    private String describeRequestParameters(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group,
                                             List<String> referenceUrls, List<String> videoReferenceUrls,
                                             List<String> audioReferenceUrls, String taskId) {
        StringBuilder builder = new StringBuilder();
        builder.append("- 用户提示词: ").append(context.request().prompt() == null ? "" : context.request().prompt()).append('\n');
        if (StringUtils.hasText(group.requestModelName())) {
            builder.append("- 请求模型名称: ").append(group.requestModelName()).append('\n');
        }
        builder.append("- 请求路径: ").append(group.requestPath()).append('\n');
        builder.append("- 请求方法: ").append(normalizeMethod(group.requestMethod())).append('\n');
        if (referenceUrls != null && !referenceUrls.isEmpty()) {
            builder.append("- 参考图片: ").append(referenceUrls).append('\n');
            if (AiTaskTypes.VIDEO.equals(context.task().getTaskType())
                    && VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(context.request().videoGenerationMode())
                    && referenceUrls.size() >= 2) {
                builder.append("- 视频生成模式: 首尾帧生视频 (first-last-frame-to-video)\n");
                builder.append("- 首帧图片URL: ").append(referenceUrls.get(0)).append('\n');
                builder.append("- 尾帧图片URL: ").append(referenceUrls.get(1)).append('\n');
            }
        }
        if (videoReferenceUrls != null && !videoReferenceUrls.isEmpty()) {
            builder.append("- 参考视频: ").append(videoReferenceUrls).append('\n');
        }
        if (audioReferenceUrls != null && !audioReferenceUrls.isEmpty()) {
            builder.append("- 参考音频: ").append(audioReferenceUrls).append('\n');
        }
        Map<String, Object> parameters = context.request().parameters() == null ? Map.of() : context.request().parameters();
        String size = AiTaskParameterReader.stringParameter(parameters, "size", "");
        if (StringUtils.hasText(size)) {
            builder.append("- 画幅: ").append(size).append('\n');
        }
        String resolution = AiTaskParameterReader.stringParameter(parameters, "resolution",
                AiTaskTypes.IMAGE.equals(context.task().getTaskType()) ? "2K" : "");
        if (StringUtils.hasText(resolution)) {
            builder.append("- 分辨率: ").append(resolution).append('\n');
        }
        if (AiTaskTypes.IMAGE.equals(context.task().getTaskType()) && StringUtils.hasText(size)) {
            String requestSize = AiImageSizeSupport.resolveSize(parameters, context.convertImageSizeToPixels(), context.imageSizeMappings());
            builder.append("- size比例转像素: ").append(context.convertImageSizeToPixels() ? "开启" : "关闭").append('\n');
            builder.append("- 请求size: ").append(StringUtils.hasText(requestSize) ? requestSize : size).append('\n');
            builder.append("- 尺寸规则: 用户构造要求明确写死size时保留该值；否则直接使用上述请求size，不要自行换算。\n");
        }
        String seconds = AiTaskParameterReader.parameterText(parameters, "seconds", "");
        if (StringUtils.hasText(seconds)) {
            builder.append("- 时长(秒): ").append(seconds).append('\n');
        }
        Boolean generateAudio = AiTaskTypes.VIDEO.equals(context.task().getTaskType()) ? VideoAudioSupport.requested(parameters) : null;
        if (generateAudio != null) {
            builder.append("- 生成音频: ").append(generateAudio ? "开启" : "关闭")
                    .append("（接口有生成声音、音效或背景音乐的开关字段时按此填写，没有时不要编造字段）").append('\n');
        }
        if (AiTaskTypes.IMAGE.equals(context.task().getTaskType())) {
            builder.append("- 数量: ").append(AiTaskParameterReader.intParameter(parameters, "count", 1, 1, 10)).append('\n');
        }
        if (AiTaskTypes.AUDIO.equals(context.task().getTaskType())) {
            builder.append("- 语速: ").append(speechSpeed(parameters)).append('\n');
            builder.append("- 音高: ").append(speechPitch(parameters)).append('\n');
            builder.append("- 音量: ").append(speechVolume(parameters)).append('\n');
            builder.append("- 语言: ").append(speechLanguage(parameters)).append("（不是 auto 时写入 language_boost，已有该字段则保留）").append('\n');
            builder.append("- 返回格式: ").append(speechFormat(group.audioResponseFormat())).append('\n');
        }
        if (StringUtils.hasText(taskId)) {
            builder.append("- 轮询任务ID: ").append(taskId).append('\n');
        }
        return builder.toString().trim();
    }

    /**
     * 交由默认文本模型从响应原文中提取媒体URL，仍失败时报错。
     *
     * @param context  AiTaskExecutionContext AI任务执行上下文
     * @param taskKind String 任务类型
     * @param response JSONObject 实际响应原文
     * @return Mono<String> 媒体URL
     */
    private Mono<String> extractWithAgent(AiTaskExecutionContext context, String taskKind, JSONObject response) {
        String rawResponse = AiJsonUtils.formatResponseForLog(response).toJSONString();
        String target = AiTaskTypes.VIDEO.equals(taskKind) ? "视频" : AiTaskTypes.AUDIO.equals(taskKind) ? "音频" : "图片";
        return agentScopeModelFactory.defaultTextModel()
                .flatMap(model -> {
                    String prompt = "你是媒体地址提取助手。以下是调用第三方AI接口返回的JSON响应，请从中提取"
                            + target + "文件的直接可访问URL（http或https开头）。"
                            + "只返回一个JSON对象，格式为 {\"url\": \"<完整URL>\"}，不要返回任何其他内容。\n\n响应原文：\n" + rawResponse;
                    Msg userMsg = Msg.builder().role(MsgRole.USER).textContent(prompt).build();
                    // 聚合整条流而非取首个块：deepseek思考模式首个SSE增量块content为空
                    return model.stream(List.of(userMsg), List.of(), GenerateOptions.builder().build())
                            .map(CustomProviderAdapter::chatResponseText)
                            .collectList()
                            .map(parts -> String.join("", parts))
                            .timeout(Duration.ofSeconds(properties.timeoutSettings().aiRequestBodyTimeoutSeconds()));
                })
                .map(CustomProviderAdapter::findFirstMediaUrl)
                .flatMap(url -> StringUtils.hasText(url)
                        ? Mono.just(url)
                        : Mono.<String>error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.cannotParseMediaURLCheckAPIExamplesAndResultPath", target))))
                .onErrorResume(BusinessException.class, Mono::error)
                .onErrorResume(exception -> Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.cannotParseMediaURLCheckAPIExamplesAndResultPath", target))));
    }

    /**
     * 登记生成媒体地址或转存Base64图片，并返回任务结果。
     *
     * @param context  AiTaskExecutionContext AI任务执行上下文
     * @param taskKind String 任务类型
     * @param result   String 媒体URL或Base64图片内容
     * @return Mono<JSONObject> 任务结果JSON
     */
    private Mono<JSONObject> registerMedia(AiTaskExecutionContext context, String taskKind, String result) {
        String value = result.trim();
        if (AiTaskTypes.IMAGE.equals(taskKind) && !isHttpUrl(value)) {
            String field = value.regionMatches(true, 0, "data:", 0, 5) ? "url" : "b64_json";
            return mediaSupport.storeGeneratedImageItem(context.task().getUserId(),
                            new JSONObject(Map.of(field, value)), null, null, null)
                    .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
        }
        String mimeType = AiTaskTypes.VIDEO.equals(taskKind) ? "video/mp4" : null;
        return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), taskKind, value, mimeType, null, null, null, context.channel().apiKey())
                .map(media -> AiJsonUtils.jsonObject(Map.of("item", media)));
    }

    /**
     * 解析参考媒体URL列表，保持关联顺序。
     *
     * @param context    AiTaskExecutionContext AI任务执行上下文
     * @param references List<AiTaskMediaReference> 原始参考媒体列表
     * @return Mono<List<String>> 解析后的公网URL列表
     */
    private Mono<List<String>> resolveReferenceUrls(AiTaskExecutionContext context,
                                                    List<AiTaskDtos.AiTaskMediaReference> references) {
        return Flux.fromIterable(AiTaskParameterReader.safeReferences(references))
                .concatMap(reference -> mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /**
     * 判定视频生成模式：优先使用请求声明的模式；音频未声明模式时使用全能参考；其余按参考图判定。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @return String 视频生成模式
     */
    private String resolveVideoMode(AiTaskExecutionContext context) {
        String mode = AiTaskParameterReader.firstNonEmpty(context.request().videoGenerationMode());
        if (StringUtils.hasText(mode)) {
            if (!VideoGenerationMode.REFERENCE_TO_VIDEO.equals(mode)
                    && !AiTaskParameterReader.safeReferences(context.request().audioReferences()).isEmpty()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioInputRequiresUniversalReferenceMode"));
            }
            return mode;
        }
        if (!AiTaskParameterReader.safeReferences(context.request().audioReferences()).isEmpty()) {
            return VideoGenerationMode.REFERENCE_TO_VIDEO;
        }
        if (!AiTaskParameterReader.safeReferences(context.request().references()).isEmpty()) {
            return VideoGenerationMode.IMAGE_TO_VIDEO;
        }
        return VideoGenerationMode.TEXT_TO_VIDEO;
    }

    /**
     * 读取当前能力或模式的自定义配置，缺失时抛错。
     *
     * @param context AiTaskExecutionContext AI任务执行上下文
     * @param mode    String 能力或模式
     * @return PersistenceDtos.CustomModelGroupConfig 分组配置
     */
    private PersistenceDtos.CustomModelGroupConfig requireGroup(AiTaskExecutionContext context, String mode) {
        Map<String, PersistenceDtos.CustomModelGroupConfig> configs = context.customModelConfig();
        PersistenceDtos.CustomModelGroupConfig group = configs == null ? null : configs.get(mode);
        if (group == null) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.customModelCapabilityOrModeIsNotConfigured", mode));
        }
        return group;
    }

    /**
     * 组装占位符值，值经JSON编码后替换模板中的{{xxx}}占位符。
     *
     * @param context           AiTaskExecutionContext AI任务执行上下文
     * @param group             PersistenceDtos.CustomModelGroupConfig 当前分组配置
     * @param template          String 当前实际使用的请求或查询模板
     * @param referenceUrls     List<String> 参考图片URL列表
     * @param videoReferenceUrls List<String> 参考视频URL列表
     * @param audioReferenceUrls List<String> 参考音频URL列表
     * @param taskId            String 轮询任务ID，提交阶段为null
     * @return Map<String, Object> 占位符值表
     */
    private Map<String, Object> buildPlaceholders(AiTaskExecutionContext context, PersistenceDtos.CustomModelGroupConfig group, String template,
                                                  List<String> referenceUrls, List<String> videoReferenceUrls,
                                                  List<String> audioReferenceUrls, String taskId) {
        Map<String, Object> placeholders = new LinkedHashMap<>();
        placeholders.put("prompt", context.request().prompt() == null ? "" : context.request().prompt());
        placeholders.put("model", group.requestModelName());
        if (referenceUrls != null && !referenceUrls.isEmpty()) {
            placeholders.put("references", referenceUrls);
            placeholders.put("firstFrameUrl", referenceUrls.get(0));
            if (referenceUrls.size() > 1) {
                placeholders.put("lastFrameUrl", referenceUrls.get(1));
            }
        }
        if (videoReferenceUrls != null && !videoReferenceUrls.isEmpty()) {
            placeholders.put("videoReferences", videoReferenceUrls);
            placeholders.put("videoUrl", videoReferenceUrls.get(0));
        }
        if (audioReferenceUrls != null && !audioReferenceUrls.isEmpty()) {
            placeholders.put("audioReferences", audioReferenceUrls);
        }
        Map<String, Object> parameters = context.request().parameters() == null ? Map.of() : context.request().parameters();
        String size = AiTaskParameterReader.stringParameter(parameters, "size", "");
        if (StringUtils.hasText(size)) {
            // 模板未引用size时保留其手写值，不要求无关的尺寸映射完整。
            String requestSize = AiTaskTypes.IMAGE.equals(context.task().getTaskType()) && template != null && template.contains("{{size}}")
                    ? AiImageSizeSupport.resolveSize(parameters, context.convertImageSizeToPixels(), context.imageSizeMappings()) : size;
            placeholders.put("size", StringUtils.hasText(requestSize) ? requestSize : size);
        }
        String resolution = AiTaskParameterReader.stringParameter(parameters, "resolution", "");
        if (StringUtils.hasText(resolution)) {
            placeholders.put("resolution", resolution);
        }
        String seconds = AiTaskParameterReader.parameterText(parameters, "seconds", "");
        if (StringUtils.hasText(seconds)) {
            placeholders.put("seconds", seconds);
        }
        Boolean generateAudio = generateAudioPlaceholder(context);
        if (generateAudio != null) {
            placeholders.put(VideoAudioSupport.PARAMETER, generateAudio);
        }
        placeholders.put("count", AiTaskParameterReader.intParameter(parameters, "count", 1, 1, 10));
        if (AiTaskTypes.AUDIO.equals(context.task().getTaskType())) {
            placeholders.put("speed", speechSpeed(parameters));
            placeholders.put("pitch", speechPitch(parameters));
            placeholders.put("volume", speechVolume(parameters));
            placeholders.put("language", speechLanguage(parameters));
            placeholders.put("responseFormat", speechFormat(group.audioResponseFormat()));
        }
        if (StringUtils.hasText(taskId)) {
            placeholders.put("taskId", taskId);
            // 兼容{{task_id}}占位符写法
            placeholders.put("task_id", taskId);
        }
        return placeholders;
    }

    /**
     * 规范化自定义模型请求方法，空值默认POST。
     *
     * @param method String 原始请求方法
     * @return String GET或POST
     */
    private static String normalizeMethod(String method) {
        String normalized = StringUtils.hasText(method) ? method.trim().toUpperCase() : "POST";
        return "GET".equals(normalized) ? "GET" : "POST";
    }

    /**
     * 解析自定义模型接口地址。
     * <p>
     * 以 http:// 或 https:// 开头的完整地址直接返回；以 / 开头的相对路径与渠道 baseUrl 拼接。
     *
     * @param baseUrl String 渠道基础地址
     * @param path    String 配置的请求路径或完整地址
     * @param taskId  String 轮询任务ID，提交阶段为null
     * @return String 解析后的完整请求地址
     */
    static String resolveCustomUrl(String baseUrl, String path, String taskId) {
        String rendered = renderUrlPath(path, taskId).trim();
        if (isHttpUrl(rendered)) {
            return rendered;
        }
        return AiHttpClient.buildAiUrl(baseUrl, rendered);
    }

    /**
     * 渲染请求或查询路径，将{{taskId}}占位符替换为URL编码的任务ID。
     * <p>
     * 与请求体模板渲染（JSON编码）刻意分离：路径占位符值需URL编码，提交阶段无任务ID时替换为空串。
     *
     * @param path   String 请求或查询路径
     * @param taskId String 轮询任务ID，提交阶段为null
     * @return String 渲染后的路径
     */
    private static String renderUrlPath(String path, String taskId) {
        if (!StringUtils.hasText(path)) {
            return "";
        }
        String encoded = StringUtils.hasText(taskId) ? URLEncoder.encode(taskId, StandardCharsets.UTF_8).replace("+", "%20") : "";
        // 兼容{{taskId}}与{{task_id}}两种占位符写法
        return path.replace("{{taskId}}", encoded).replace("{{task_id}}", encoded);
    }

    /**
     * 严格解析渲染后的请求体模板，渲染结果不是合法JSON对象时显式报错。
     * <p>
     * 避免模板为空或含尾逗号/注释等错误时静默发送空请求体，导致第三方接口报"缺少必填参数"而难以定位。
     *
     * @param rendered  String 渲染后的JSON文本
     * @param fieldName String 配置项名称，用于错误提示
     * @return JSONObject 解析后的请求体
     */
    private static JSONObject parseRenderedBody(String rendered, String fieldName) {
        try {
            JSONObject parsed = JSON.parseObject(StringUtils.hasText(rendered) ? rendered : "");
            if (parsed == null) {
                throw new IllegalArgumentException("解析结果为空");
            }
            return parsed;
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customModelIsNotValidJSONCheckPlaceholdersAndQuotes", fieldName, abbreviate(StringUtils.hasText(rendered) ? rendered : "")));
        }
    }

    /**
     * 渲染请求模板，缺失占位符替换为JSON的null。
     * <p>
     * 占位符渲染为上下文感知：被JSON引号包裹时（如 "prompt": "{{prompt}}"）替换为转义后的裸字符串值；
     * 未包裹时（如 "image": {{references}}）替换为JSON编码值。两种写法均支持，避免双重引号。
     *
     * @param template     String 请求体JSON模板
     * @param placeholders Map<String, Object> 占位符值表
     * @return String 渲染后的JSON文本
     */
    private static String renderTemplate(String template, Map<String, Object> placeholders) {
        if (!StringUtils.hasText(template)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customModelRequestExampleIsRequired"));
        }
        Matcher matcher = PLACEHOLDER_PATTERN.matcher(template);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String key = matcher.group(1);
            Object value = placeholders.get(key);
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(renderPlaceholder(template, matcher.start(), matcher.end(), value)));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    /**
     * 按上下文渲染单个占位符。
     *
     * @param template String 完整模板
     * @param start    int 占位符起始位置
     * @param end      int 占位符结束位置
     * @param value    Object 占位符值
     * @return String 替换文本
     */
    private static String renderPlaceholder(String template, int start, int end, Object value) {
        if (value == null) {
            return "null";
        }
        if (isWrappedByQuotes(template, start, end)) {
            // 字符串上下文：替换为转义后的裸字符串值，避免与模板引号叠加成双重引号。
            return escapeJsonString(String.valueOf(value));
        }
        // 值上下文：替换为JSON编码值（字符串带引号、数组为JSON数组、数字为数字）。
        return JSON.toJSONString(value);
    }

    /**
     * 判断占位符是否被JSON引号包裹，即紧邻占位符两侧（允许空白）各有一个双引号。
     *
     * @param template String 完整模板
     * @param start    int 占位符起始位置
     * @param end      int 占位符结束位置
     * @return boolean 是否处于字符串上下文
     */
    private static boolean isWrappedByQuotes(String template, int start, int end) {
        int before = start - 1;
        while (before >= 0 && Character.isWhitespace(template.charAt(before))) {
            before--;
        }
        int after = end;
        while (after < template.length() && Character.isWhitespace(template.charAt(after))) {
            after++;
        }
        return before >= 0 && after < template.length()
                && template.charAt(before) == '"' && template.charAt(after) == '"';
    }

    /**
     * 将字符串转义为JSON字符串字面量内容（不含外层引号）。
     *
     * @param text String 原始文本
     * @return String 转义后的裸字符串内容
     */
    private static String escapeJsonString(String text) {
        if (text == null) {
            return "";
        }
        String encoded = JSON.toJSONString(text);
        if (encoded.length() >= 2 && encoded.startsWith("\"") && encoded.endsWith("\"")) {
            return encoded.substring(1, encoded.length() - 1);
        }
        return encoded;
    }

    /**
     * 从第三方响应中提取可展示的错误信息。
     * <p>
     * 兼容常见错误结构：顶层error对象/字符串，或非成功code搭配msg/message。
     * 成功响应（code为0/success/ok）不视为错误。
     *
     * @param response JSONObject 第三方响应
     * @return String 错误信息，无错误时返回空字符串
     */
    private static String providerErrorMessage(JSONObject response) {
        if (response == null) {
            return "";
        }
        Object error = response.get("error");
        if (error instanceof JSONObject errorObj) {
            String message = AiTaskParameterReader.firstNonEmpty(
                    errorObj.getString("message"), errorObj.getString("msg"), errorObj.getString("code"));
            if (StringUtils.hasText(message)) {
                return message;
            }
        }
        if (error instanceof String text && StringUtils.hasText(text)) {
            return text;
        }
        JSONObject baseResp = response.getJSONObject("base_resp");
        if (baseResp != null && baseResp.containsKey("status_code") && baseResp.getIntValue("status_code") != 0) {
            String statusMessage = baseResp.getString("status_msg");
            return StringUtils.hasText(statusMessage) ? statusMessage : String.valueOf(baseResp.getIntValue("status_code"));
        }
        String code = response.getString("code");
        String message = AiTaskParameterReader.firstNonEmpty(response.getString("msg"), response.getString("message"));
        if (StringUtils.hasText(code) && !isSuccessfulCode(code) && StringUtils.hasText(message)) {
            return code + ": " + message;
        }
        return "";
    }

    /** 异步轮询中尚未完成的状态集合（即使响应同时携带预构造 url 也不能提前结束轮询）。 */
    private static final Set<String> IN_PROGRESS_TASK_STATUSES = Set.of(
            "QUEUED", "PENDING", "RUNNING", "PROCESSING", "IN_PROGRESS", "IN-PROGRESS",
            "SUBMITTED", "WAITING", "STARTING", "CREATED", "INIT", "PREPARING", "GENERATING",
            "NOT_START", "NOT_STARTED");

    /** 异步轮询终态失败状态集合。 */
    private static final Set<String> FAILED_TASK_STATUSES = Set.of(
            "FAILED", "FAILURE", "ERROR", "CANCELED", "CANCELLED", "EXPIRED", "TIMEOUT", "REJECTED");

    /** 读取查询响应中的任务状态并归一化为大写。 */
    private static String readTaskStatus(JSONObject response) {
        if (response == null) {
            return "";
        }
        JSONObject payload = AiJsonUtils.responsePayload(response);
        String status = firstNonBlankField(payload, "status", "state", "task_status", "taskStatus");
        if (!StringUtils.hasText(status) && payload != response) {
            status = firstNonBlankField(response, "status", "state", "task_status", "taskStatus");
        }
        return status.trim().toUpperCase(Locale.ROOT);
    }

    /** 判断查询响应是否处于仍在进行中的非终态。 */
    private static boolean isTaskInProgress(JSONObject response) {
        String status = readTaskStatus(response);
        return StringUtils.hasText(status) && IN_PROGRESS_TASK_STATUSES.contains(status);
    }

    /** 检查查询响应是否返回终态失败状态，命中时提取失败原因或状态文案。 */
    private static String providerTaskFailureMessage(JSONObject response) {
        String status = readTaskStatus(response);
        if (!StringUtils.hasText(status) || !FAILED_TASK_STATUSES.contains(status)) {
            return "";
        }
        JSONObject payload = AiJsonUtils.responsePayload(response);
        String reason = firstNonBlankField(payload, "fail_reason", "failure_reason", "error_message", "error_msg", "message", "msg");
        if (!StringUtils.hasText(reason) && payload != response) {
            reason = firstNonBlankField(response, "fail_reason", "failure_reason", "error_message", "error_msg", "message", "msg");
        }
        return StringUtils.hasText(reason) ? reason : "任务状态: " + status;
    }

    private static String firstNonBlankField(JSONObject object, String... keys) {
        if (object == null) {
            return "";
        }
        for (String key : keys) {
            Object raw = object.get(key);
            if (raw instanceof String text && StringUtils.hasText(text)) {
                return text.trim();
            }
        }
        return "";
    }

    /**
     * 判断第三方响应错误码是否为成功码。
     *
     * @param code String 响应code字段
     * @return boolean 是否为成功码
     */
    private static boolean isSuccessfulCode(String code) {
        String normalized = code.trim();
        return "0".equals(normalized) || "0.0".equals(normalized)
                || "success".equalsIgnoreCase(normalized) || "ok".equalsIgnoreCase(normalized);
    }

    /**
     * 按点分路径从响应中提取字符串值，支持数组索引如data.items[0].url，兼容code/data统一包装。
     *
     * @param response JSONObject 第三方响应
     * @param path     String 点分路径
     * @return String 提取的字符串值，未命中返回空字符串
     */
    private static String extractByPath(JSONObject response, String path) {
        if (response == null || !StringUtils.hasText(path)) {
            return "";
        }
        // 先按统一包装解包后的载荷解析；若配置路径带 code/data 前缀导致未命中，回退到原始响应再解析
        String result = resolvePath(AiJsonUtils.responsePayload(response), splitPath(path.trim()));
        return StringUtils.hasText(result) ? result : resolvePath(response, splitPath(path.trim()));
    }

    /** 按段列表从给定根节点逐层取值。 */
    private static String resolvePath(Object root, List<String> segments) {
        Object current = root;
        for (String segment : segments) {
            if (current instanceof JSONObject object) {
                current = object.get(segment);
            } else if (current instanceof JSONArray array) {
                int index = parseIndex(segment);
                current = index >= 0 && index < array.size() ? array.get(index) : null;
            } else {
                return "";
            }
            if (current == null) {
                return "";
            }
        }
        if (current instanceof String text) return text;
        if (current instanceof Number || current instanceof Boolean) return String.valueOf(current);
        return "";
    }

    /**
     * 拆分点分路径为段列表，data.items[0].url → [data, items, 0, url]。
     *
     * @param path String 点分路径
     * @return List<String> 段列表
     */
    private static List<String> splitPath(String path) {
        List<String> segments = new ArrayList<>();
        Matcher matcher = Pattern.compile("([^\\[\\].]+)|\\[(\\d+)]").matcher(path);
        while (matcher.find()) {
            segments.add(matcher.group(1) != null ? matcher.group(1) : matcher.group(2));
        }
        return segments;
    }

    /**
     * 解析数组索引段，非数字返回-1。
     *
     * @param segment String 段文本
     * @return int 索引值
     */
    private static int parseIndex(String segment) {
        try {
            return Integer.parseInt(segment);
        } catch (NumberFormatException exception) {
            return -1;
        }
    }

    /**
     * 判断提取结果是否为可访问的http(s)地址。
     *
     * @param value String 提取值
     * @return boolean 是否为http(s)地址
     */
    private static void rememberSpeechResponse(AtomicReference<JSONObject> speechResponse, JSONObject response) {
        if (speechResponse != null && response != null) speechResponse.set(response);
    }

    /**
     * 为非完整 http(s)/data 地址的返回结果拼接可选前缀（如将 /v1/tasks/... 拼成 https://api.example.com/v1/tasks/...）。
     *
     * @param value  String 提取到的原始结果
     * @param prefix String 配置的结果地址前缀，可为空
     * @return String 处理后的结果地址
     */
    static String applyResultUrlPrefix(String value, String prefix) {
        if (!StringUtils.hasText(value) || !StringUtils.hasText(prefix)) {
            return value;
        }
        String trimmedValue = value.trim();
        if (isHttpUrl(trimmedValue) || trimmedValue.regionMatches(true, 0, "data:", 0, 5)) {
            return trimmedValue;
        }
        String normalizedPrefix = prefix.trim().replaceAll("/+$", "");
        String normalizedPath = trimmedValue.startsWith("/") ? trimmedValue : "/" + trimmedValue;
        return normalizedPrefix + normalizedPath;
    }

    /**
     * 判断提取结果是否为可访问的http(s)地址（大小写不敏感）。
     *
     * @param value String 提取值
     * @return boolean 是否为http(s)地址
     */
    private static boolean isHttpUrl(String value) {
        return StringUtils.hasText(value)
                && (value.regionMatches(true, 0, "http://", 0, 7)
                || value.regionMatches(true, 0, "https://", 0, 8));
    }

    /**
     * 判断是否为可重试的瞬态网络错误（GOAWAY、连接重置等IO异常），业务异常不在此列。
     *
     * @param throwable Throwable 异常
     * @return boolean 是否瞬态网络错误
     */
    private static boolean isTransientNetworkError(Throwable throwable) {
        return throwable instanceof IOException;
    }

    /**
     * 拼接模型流式响应的文本内容。
     *
     * @param response ChatResponse 模型响应
     * @return String 文本内容
     */
    private static String chatResponseText(ChatResponse response) {
        if (response == null || response.getContent() == null) {
            return "";
        }
        return response.getContent().stream()
                .filter(block -> block instanceof TextBlock)
                .map(block -> ((TextBlock) block).getText())
                .collect(Collectors.joining());
    }

    /**
     * 从LLM输出中提取首个媒体URL，优先解析JSON的url字段，其次正则匹配。
     *
     * @param text String LLM输出文本
     * @return String 媒体URL，未命中返回空字符串
     */
    private static String findFirstMediaUrl(String text) {
        if (!StringUtils.hasText(text)) {
            return "";
        }
        JSONObject json = AiJsonUtils.parseJson(text);
        String url = json.getString("url");
        if (StringUtils.hasText(url)) {
            return url;
        }
        Matcher matcher = MEDIA_URL_PATTERN.matcher(text);
        return matcher.find() ? matcher.group() : "";
    }

    /**
     * 从LLM输出中提取首个JSON对象，兼容纯JSON、Markdown代码块与前后附带说明文字。
     *
     * @param text String LLM输出文本
     * @return JSONObject 解析出的JSON对象
     * @throws BusinessException LLM输出不含合法JSON对象时抛出
     */
    private static JSONObject extractFirstJsonObject(String text) {
        if (StringUtils.hasText(text)) {
            String trimmed = text.trim();
            try {
                JSONObject direct = JSON.parseObject(trimmed);
                if (direct != null) {
                    return direct;
                }
            } catch (Exception ignored) {
                // 继续尝试其他提取方式
            }
            Matcher codeBlock = Pattern.compile("```(?:json)?\\s*([\\s\\S]*?)```").matcher(trimmed);
            if (codeBlock.find()) {
                try {
                    JSONObject fromCodeBlock = JSON.parseObject(codeBlock.group(1).trim());
                    if (fromCodeBlock != null) {
                        return fromCodeBlock;
                    }
                } catch (Exception ignored) {
                    // 继续尝试花括号提取
                }
            }
            int firstBrace = trimmed.indexOf('{');
            int lastBrace = trimmed.lastIndexOf('}');
            if (firstBrace >= 0 && lastBrace > firstBrace) {
                try {
                    JSONObject fromBraces = JSON.parseObject(trimmed.substring(firstBrace, lastBrace + 1));
                    if (fromBraces != null) {
                        return fromBraces;
                    }
                } catch (Exception ignored) {
                    // 返回下方错误
                }
            }
        }
        throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.aIResponseIsNotAValidJSONObject"));
    }

    /**
     * 判断是否为可重试的请求体构造失败（LLM偶发返回空内容或非法JSON）。
     *
     * @param exception Throwable 异常
     * @return boolean 是否可重试
     */
    private static boolean isRetryableBodyError(Throwable exception) {
        return exception instanceof BusinessException
                && StringUtils.hasText(exception.getMessage())
                && exception.getMessage().contains("不是合法JSON对象");
    }

    /**
     * 截断日志中的请求体。
     *
     * @param body String 请求体JSON文本
     * @return String 截断后的文本
     */
    private static String abbreviate(String body) {
        if (body == null || body.length() <= 10000) {
            return body == null ? "" : body;
        }
        return body.substring(0, 10000) + "...(已截断)";
    }
}
