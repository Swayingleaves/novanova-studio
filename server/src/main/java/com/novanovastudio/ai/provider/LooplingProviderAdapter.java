package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AiProviderRequestTracking;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.common.TextUtils;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Predicate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import reactor.util.retry.Retry;

/**
 * loopling 视频渠道适配器：文生视频、图生视频、首尾帧和参考生视频。
 * <p>
 * 一个平台任务只对应一个上游任务：提交时带幂等键，结果不明时用同一个键重发；拿到任务ID后只轮询，不再提交。
 *
 * @author samuelxiong630
 * @date 2026-12-23 00:00
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LooplingProviderAdapter implements AiProviderAdapter {

    /** 官方接口地址，密钥只发往这里。 */
    private static final String BASE_URL = "https://loopling.ai/v1";
    /** 视频任务接口路径。 */
    private static final String VIDEO_PATH = "/video/generations";
    /** 接口接受的固定比例。 */
    private static final List<String> RATIOS = List.of("21:9", "16:9", "4:3", "1:1", "3:4", "9:16");
    /** 上传素材或提交任务遇到瞬时故障时的重试次数。 */
    private static final int REQUEST_RETRIES = 3;
    /** 轮询间隔上限秒数，避免取消响应过慢。 */
    private static final int MAXIMUM_POLLING_SECONDS = 15;
    /** 取消请求的等待上限，上游没有响应时不拖住任务结束。 */
    private static final Duration CANCEL_TIMEOUT = Duration.ofSeconds(10);
    /** AI HTTP客户端。 */
    private final AiHttpClient aiHttpClient;
    /** 媒体存储能力。 */
    private final AiMediaSupport mediaSupport;
    /** 服务配置。 */
    private final NovanovaProperties properties;

    /**
     * 获取渠道调用格式。
     *
     * @return String loopling渠道格式标识
     */
    @Override
    public String apiFormat() {
        return "loopling";
    }

    /**
     * 判断任务类型是否支持。
     *
     * @param taskType String 任务类型
     * @return boolean 是否支持该任务类型
     */
    @Override
    public boolean supports(String taskType) {
        return AiTaskTypes.VIDEO.equals(taskType);
    }

    /**
     * 提交或恢复视频任务，等待完成后转存。等待超时只覆盖提交和轮询，不覆盖素材上传和成片转存。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @return Mono<JSONObject> 已保存的视频媒体结果
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return Mono.defer(() -> {
            AiTaskDtos.AiChannelConfig channel = channel(context.channel());
            String existing = context.existingProviderTaskId();
            if (StringUtils.hasText(existing)) {
                log.info("loopling视频任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existing);
                return poll(context, channel, existing);
            }
            return buildBody(context, channel)
                    .flatMap(body -> submit(context, channel, body))
                    .flatMap(providerTaskId -> context.recordProviderTaskId(providerTaskId)
                            .then(context.updateRunningProgress(10))
                            .then(poll(context, channel, providerTaskId)));
        }).flatMap(finished -> store(context, finished))
                .doOnError(exception -> !isCancelled(exception), exception -> log.error("loopling视频任务失败: taskId={}, providerTaskId={}, message={}",
                        context.task().getId(), context.existingProviderTaskId(), exception.getMessage()));
    }

    /**
     * 规范化渠道配置：去掉首尾空格和末尾斜杠，只接受官方地址，避免把密钥发往其他主机。
     *
     * @param channel AiChannelConfig 原始渠道配置
     * @return AiChannelConfig 规范化后的渠道配置
     */
    private static AiTaskDtos.AiChannelConfig channel(AiTaskDtos.AiChannelConfig channel) {
        String baseUrl = channel.baseUrl() == null ? "" : channel.baseUrl().trim().replaceFirst("/+$", "");
        if (!BASE_URL.equalsIgnoreCase(baseUrl) || !StringUtils.hasText(channel.apiKey())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.checkLooplingBaseURLAndKey"));
        }
        return new AiTaskDtos.AiChannelConfig(channel.id(), channel.name(), BASE_URL, channel.apiKey().trim(),
                channel.apiFormat(), channel.models(), channel.modelGroups());
    }

    /**
     * 上传参考素材并构建请求体。时长、清晰度等上限以上游校验为准，超限时直接展示上游说明，不产生费用。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param channel AiChannelConfig 规范化后的渠道配置
     * @return Mono<Map<String, Object>> 请求体
     */
    private Mono<Map<String, Object>> buildBody(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel) {
        AiTaskDtos.CreateAiTaskRequest request = context.request();
        String mode = VideoGenerationMode.defaultIfBlank(request.videoGenerationMode());
        if (VideoGenerationMode.isSingleVideoOperation(mode)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedVideoGenerationMode")));
        }
        List<AiTaskDtos.AiTaskMediaReference> images = AiTaskParameterReader.safeReferences(request.references());
        List<AiTaskDtos.AiTaskMediaReference> videos = AiTaskParameterReader.safeReferences(request.videoReferences());
        List<AiTaskDtos.AiTaskMediaReference> audios = AiTaskParameterReader.safeReferences(request.audioReferences());
        // 首尾帧和参考素材不能同时传，混用时由统一规则降级为参考图。
        List<String> roles = VideoGenerationMode.resolveNonMixedImageRoles(
                images.stream().map(AiTaskDtos.AiTaskMediaReference::role).toList(), images.size(), mode, !videos.isEmpty() || !audios.isEmpty());
        return upload(context, channel, images, "image/png")
                .flatMap(imageIds -> upload(context, channel, videos, "video/mp4")
                        .flatMap(videoIds -> upload(context, channel, audios, "audio/mpeg").map(audioIds -> {
                            Map<String, Object> body = new LinkedHashMap<>();
                            body.put("model", context.model());
                            body.put("prompt", request.prompt());
                            body.put("duration", AiTaskParameterReader.intParameter(request.parameters(), "seconds", 5, 1, 3600));
                            String resolution = AiTaskParameterReader.parameterText(request.parameters(), "resolution", "").toLowerCase(Locale.ROOT);
                            if (!resolution.isEmpty() && !"auto".equals(resolution)) body.put("resolution", resolution);
                            String ratio = aspectRatio(AiTaskParameterReader.parameterText(request.parameters(), "size", ""));
                            // 画幅选自动时不传比例，由上游按首帧决定；happywan 有首帧时明确传 adaptive，保持首帧的原始比例。
                            if (ratio.isEmpty() && "happywan".equals(context.model()) && roles.contains("first_frame")) ratio = "adaptive";
                            if (!ratio.isEmpty()) body.put("aspect_ratio", ratio);
                            Boolean audio = VideoAudioSupport.nativeValue(VideoAudioSupport.output(apiFormat(), context.model()), request.parameters());
                            if (audio != null) body.put("generate_audio", audio);
                            if (roles.contains("reference_image")) {
                                body.put("reference_image_urls", imageIds);
                            } else {
                                for (int index = 0; index < roles.size(); index++) body.put(roles.get(index) + "_url", imageIds.get(index));
                            }
                            if (!videoIds.isEmpty()) body.put("reference_video_urls", videoIds);
                            if (!audioIds.isEmpty()) body.put("reference_audio_urls", audioIds);
                            // 只标明请求来自哪个项目，不含用户信息。
                            body.put("metadata", Map.of("client", "novanova-studio"));
                            return AiRequestBodySupport.mergeCustomBodyParameters(body, context.customBodyParameters());
                        })));
    }

    /**
     * 逐个上传参考素材，换成上游文件ID；本地或私有存储的素材无需公网地址。同样的内容返回同样的ID，可以安全重试。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param channel AiChannelConfig 规范化后的渠道配置
     * @param references List<AiTaskMediaReference> 同一类参考素材
     * @param defaultMimeType String 默认MIME类型
     * @return Mono<List<String>> 与素材同序的文件ID
     */
    private Mono<List<String>> upload(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel,
                                      List<AiTaskDtos.AiTaskMediaReference> references, String defaultMimeType) {
        return Flux.fromIterable(references)
                .concatMap(reference -> mediaSupport.resolveReferenceBinary(context.task().getUserId(), reference, defaultMimeType)
                        .flatMap(binary -> untracked(aiHttpClient.sendMultipartRequest(channel, "/files",
                                "----NovanovaLooplingBoundary" + UUID.randomUUID(),
                                List.of(aiHttpClient.filePart("file", "reference." + mediaSupport.fileExtension(binary.mimeType(), "bin"),
                                        binary.mimeType(), binary.data()))))
                                .map(LooplingProviderAdapter::requireId)
                                .retryWhen(retry(LooplingProviderAdapter::isTransient))))
                .collectList();
    }

    /**
     * 提交任务。幂等键取平台任务ID，结果不明时用同一个键重发同一请求，上游只会生成一次。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param channel AiChannelConfig 规范化后的渠道配置
     * @param body Map<String, Object> 请求体
     * @return Mono<String> 上游任务ID
     */
    private Mono<String> submit(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel, Map<String, Object> body) {
        log.info("创建loopling视频任务: taskId={}, model={}", context.task().getId(), context.model());
        return aiHttpClient.sendBearerJsonUrlRequest(channel, "POST", BASE_URL + VIDEO_PATH, body,
                        Map.of("Idempotency-Key", "novanova-" + context.task().getId()))
                .map(LooplingProviderAdapter::requireId)
                .retryWhen(retry(LooplingProviderAdapter::isUnclear))
                .timeout(AiTaskPollingSupport.taskWaitTimeout(properties, AiTaskTypes.VIDEO))
                .onErrorMap(TimeoutException.class, exception -> AiErrorSupport.providerPollingTimeout("loopling任务提交超时，请稍后重试"));
    }

    /**
     * 轮询任务直到结束。单次查询的瞬时故障不算任务失败；等待上限取平台配置，上游给出的截止时间更晚时以它为准，
     * 因为提前放弃不会停止生成，仍会计费。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param channel AiChannelConfig 规范化后的渠道配置
     * @param providerTaskId String 上游任务ID
     * @return Mono<JSONObject> 已成功的任务
     */
    private Mono<JSONObject> poll(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel, String providerTaskId) {
        return Mono.defer(() -> {
            AtomicLong waitUntil = new AtomicLong(now() + AiTaskPollingSupport.taskWaitTimeout(properties, AiTaskTypes.VIDEO).toMillis());
            int intervalSeconds = AiTaskPollingSupport.pollingIntervalSeconds(properties);
            AtomicInteger delaySeconds = new AtomicInteger(intervalSeconds);
            AtomicInteger attempt = new AtomicInteger();
            return Mono.defer(() -> now() > waitUntil.get()
                            ? Mono.<Boolean>error(AiErrorSupport.providerPollingTimeout("loopling任务等待超时，可稍后再次查询"))
                            : context.isCancelRequested())
                    .flatMap(cancelled -> Boolean.TRUE.equals(cancelled)
                            ? cancel(context, channel, providerTaskId)
                            : aiHttpClient.sendJsonRequest(channel, "GET", VIDEO_PATH + "/" + providerTaskId, null)
                                    .onErrorResume(LooplingProviderAdapter::isTransient, exception -> {
                                        log.warn("loopling任务查询中断，继续轮询: taskId={}, providerTaskId={}, reason={}",
                                                context.task().getId(), providerTaskId, exception.toString());
                                        return Mono.empty();
                                    }))
                    .flatMap(job -> {
                        String status = TextUtils.firstNonEmpty(job.getString("status")).toLowerCase(Locale.ROOT);
                        if ("succeeded".equals(status)) return Mono.just(job);
                        if (List.of("failed", "cancelled", "canceled").contains(status)) {
                            return Mono.error(AiErrorSupport.providerTaskFailure(job, "loopling任务生成失败"));
                        }
                        waitUntil.accumulateAndGet(deadline(job), Math::max);
                        delaySeconds.set(Math.max(intervalSeconds, AiTaskParameterReader.intParameter(job, "estimated_seconds", 0, 0, MAXIMUM_POLLING_SECONDS * 10) / 10));
                        int progress = AiTaskPollingSupport.readProgress(job, Math.min(95, 10 + attempt.incrementAndGet()));
                        return context.updateRunningProgress(Math.max(10, progress)).then(Mono.<JSONObject>empty());
                    })
                    .repeatWhenEmpty(rounds -> rounds.concatMap(round -> Mono.delay(Duration.ofSeconds(delaySeconds.get()))));
        });
    }

    /**
     * 取消任务。上游仅在任务尚未开始生成时接受取消，被拒绝不影响平台侧的取消结果。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param channel AiChannelConfig 规范化后的渠道配置
     * @param providerTaskId String 上游任务ID
     * @return Mono<JSONObject> 以已取消异常结束
     */
    private Mono<JSONObject> cancel(AiTaskExecutionContext context, AiTaskDtos.AiChannelConfig channel, String providerTaskId) {
        log.info("取消loopling视频任务: taskId={}, providerTaskId={}", context.task().getId(), providerTaskId);
        return untracked(aiHttpClient.sendJsonRequest(channel, "POST", VIDEO_PATH + "/" + providerTaskId + "/cancel", Map.of()))
                .timeout(CANCEL_TIMEOUT)
                .onErrorResume(exception -> {
                    log.info("loopling未接受取消: taskId={}, providerTaskId={}, message={}", context.task().getId(), providerTaskId, exception.getMessage());
                    return Mono.empty();
                })
                .then(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"))));
    }

    /**
     * 判断是否为用户主动取消，取消不算任务失败。
     *
     * @param exception Throwable 任务异常
     * @return boolean 是否为用户主动取消
     */
    private static boolean isCancelled(Throwable exception) {
        return exception instanceof BusinessException businessException && businessException.getSystemMessage() != null
                && "business.taskCanceled".equals(businessException.getSystemMessage().key());
    }

    /**
     * 转存成片。结果是带签名的临时地址，下载时不携带渠道密钥。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param job JSONObject 已成功的任务
     * @return Mono<JSONObject> 已保存的视频媒体结果
     */
    private Mono<JSONObject> store(AiTaskExecutionContext context, JSONObject job) {
        JSONObject video = job.getJSONObject("video");
        String url = video == null ? "" : TextUtils.firstNonEmpty(video.getString("url"));
        if (!StringUtils.hasText(url)) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.looplingTaskCompletedWithoutVideoURL")));
        }
        log.info("loopling视频任务完成: taskId={}, providerTaskId={}", context.task().getId(), context.existingProviderTaskId());
        return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, url, "video/mp4", null, null, null)
                .map(media -> JSONObject.of("item", media, "providerTaskId", context.existingProviderTaskId()));
    }

    /**
     * 上传素材和取消任务不是生成请求，不标记为「已发往供应商」，否则会影响取消退款和重启恢复。
     *
     * @param request Mono<JSONObject> 原始请求
     * @return Mono<JSONObject> 不写入标记的请求
     */
    private static Mono<JSONObject> untracked(Mono<JSONObject> request) {
        return request.contextWrite(context -> context.delete(AiProviderRequestTracking.CONTEXT_KEY));
    }

    /**
     * 按轮询间隔重试，用尽后抛出原始异常。
     *
     * @param filter Predicate<Throwable> 可重试的异常
     * @return Retry 重试策略
     */
    private Retry retry(Predicate<Throwable> filter) {
        return Retry.fixedDelay(REQUEST_RETRIES, AiTaskPollingSupport.pollingInterval(properties))
                .filter(filter).onRetryExhaustedThrow((spec, signal) -> signal.failure());
    }

    /**
     * 判断是否为瞬时故障：连接中断、响应无法解析、限流或服务端 5xx。
     *
     * @param exception Throwable 请求异常
     * @return boolean 是否值得再试
     */
    private static boolean isTransient(Throwable exception) {
        if (!(exception instanceof AiProviderException providerException)) return exception instanceof IOException;
        Integer status = providerException.getDetails().httpStatus();
        return status == null || status == 429 || status >= 500;
    }

    /**
     * 判断提交结果是否不明。上游错误都带 xxx_error 类型，除 409 和 500 外表示任务未受理、不计费；其余是网关页面或残缺响应。
     *
     * @param exception Throwable 提交异常
     * @return boolean 上游是否可能已经受理
     */
    private static boolean isUnclear(Throwable exception) {
        if (!(exception instanceof AiProviderException providerException)) return exception instanceof IOException;
        Integer status = providerException.getDetails().httpStatus();
        String type = providerException.getDetails().type();
        return status == null || status == 409 || status == 500 || type == null || !type.endsWith("_error");
    }

    /**
     * 读取响应中的ID，缺失时按残缺响应处理。
     *
     * @param response JSONObject 上游响应
     * @return String 文件或任务ID
     */
    private static String requireId(JSONObject response) {
        String id = response.getString("id");
        if (!StringUtils.hasText(id)) throw AiErrorSupport.malformedResponse("submission");
        return id.trim();
    }

    /**
     * 读取上游截止时间并留一分钟余量。
     *
     * @param job JSONObject 进行中的任务
     * @return long 毫秒时间戳，没有或无法解析时为0
     */
    private static long deadline(JSONObject job) {
        try {
            return Instant.parse(TextUtils.firstNonEmpty(job.getString("deadline_at"))).toEpochMilli() + 60_000;
        } catch (DateTimeParseException exception) {
            return 0;
        }
    }

    /**
     * 当前时间，与轮询延时使用同一个时钟。
     *
     * @return long 毫秒时间戳
     */
    private static long now() {
        return Schedulers.parallel().now(TimeUnit.MILLISECONDS);
    }

    /**
     * 把界面尺寸转换成接口比例：比例原样传，像素尺寸取最接近的比例，其余不传，由上游按首帧或默认值决定。
     *
     * @param size String 比例或像素尺寸
     * @return String 接口比例，空表示不传
     */
    static String aspectRatio(String size) {
        if (RATIOS.contains(size)) return size;
        if (!size.matches("[1-9]\\d{0,4}x[1-9]\\d{0,4}")) return "";
        double value = ratioValue(size, "x");
        return RATIOS.stream().min(Comparator.comparingDouble(ratio -> Math.abs(value - ratioValue(ratio, ":")))).orElse("");
    }

    /**
     * 计算宽高比数值。
     *
     * @param size String 比例或像素尺寸
     * @param separator String 宽高分隔符
     * @return double 宽高比
     */
    private static double ratioValue(String size, String separator) {
        String[] parts = size.split(separator);
        return Double.parseDouble(parts[0]) / Double.parseDouble(parts[1]);
    }
}
