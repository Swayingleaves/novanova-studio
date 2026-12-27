package com.novanovastudio.ai.provider;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.MediaTokenBillingSupport;
import com.novanovastudio.ai.MultipartPart;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.common.TextUtils;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos.AiChannelConfig;
import com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * HaryAI 图片与视频渠道：文生图、图片编辑，以及方舟格式的视频（文生、图生、首尾帧、全能参考）。
 * <p>
 * 图片是同步接口：/images/generations，带参考图时走 /images/edits（multipart）。
 * 视频是异步任务：请求体与方舟 Seedance 相同，由 {@link SeedanceProviderAdapter} 构建。
 * 提交后保存任务编号再轮询，服务重启后只轮询原任务；提交只发一次，结果不明时不重发，避免重复计费。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class HaryAIProviderAdapter implements AiProviderAdapter {
    /** 官方地址，只允许它，避免把密钥发往其他主机。 */
    static final String BASE_URL = "https://api.haryai.com/v1";
    /** 视频任务地址，与图片接口同一主机、不同版本路径。 */
    static final String VIDEO_URL = "https://api.haryai.com/api/v3/contents/generations/tasks";
    private static final Set<String> RUNNING = Set.of("queued", "running");
    private static final String RATIO = "[1-9]\\d*:[1-9]\\d*";
    private static final String PIXELS = "[1-9]\\d*x[1-9]\\d*";
    private final AiHttpClient client;
    private final AiMediaSupport media;
    private final NovanovaProperties properties;

    @Override
    public String apiFormat() {
        return "haryai";
    }

    @Override
    public boolean supports(String type) {
        return AiTaskTypes.IMAGE.equals(type) || AiTaskTypes.VIDEO.equals(type);
    }

    /**
     * 执行图片或视频任务，已保存任务编号时只恢复轮询。
     *
     * @param context 任务上下文
     * @return 已转存的媒体
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        return Mono.defer(() -> {
            String type = context.task().getTaskType();
            if (!supports(type)) return Mono.error(invalid("unsupported"));
            var channel = channel(context);
            if (AiTaskTypes.IMAGE.equals(type)) return images(context, channel);
            String existing = context.existingProviderTaskId();
            if (StringUtils.hasText(existing)) {
                log.info("恢复 HaryAI 视频任务，任务编号={}", context.task().getId());
                String id = validId(existing);
                return poll(context, channel, id).flatMap(job -> storeVideo(context, id, job));
            }
            return video(context, channel);
        }).doOnError(e -> {
            // 用户主动取消是正常结束，只记 INFO。
            if (isCancelled(e)) log.info("HaryAI 任务已取消，任务编号={}", context.task().getId());
            else log.error("HaryAI 任务失败，任务编号={}，异常类型={}", context.task().getId(), e.getClass().getSimpleName());
        });
    }

    /** 规范化渠道配置：只接受官方地址和非空密钥。 */
    private static AiChannelConfig channel(AiTaskExecutionContext context) {
        var c = context.channel();
        String base = c.baseUrl() == null ? "" : c.baseUrl().trim().replaceFirst("/+$", "");
        if (!BASE_URL.equals(base) || !StringUtils.hasText(c.apiKey())) throw invalid("channel");
        return new AiChannelConfig(c.id(), c.name(), base, c.apiKey().trim(), c.apiFormat(), c.models(), c.modelGroups());
    }

    /** 图片：Nano Banana 每次请求只出一张，数量大于 1 时逐张请求；其他模型一次请求返回全部。 */
    private Mono<JSONObject> images(AiTaskExecutionContext context, AiChannelConfig channel) {
        var request = context.request();
        if (!AiTaskParameterReader.safeReferences(request.videoReferences()).isEmpty()
                || !AiTaskParameterReader.safeReferences(request.audioReferences()).isEmpty()) {
            return Mono.error(invalid("unsupported"));
        }
        boolean nanoBanana = isNanoBanana(context.model());
        // Seedream、GPT-Image 只收像素尺寸，比例按后台尺寸表换算；Nano Banana 直接收比例。
        boolean ratio = AiTaskParameterReader.parameterText(request.parameters(), "size", "").matches(RATIO);
        String size = AiImageSizeSupport.resolveSize(request.parameters(),
                context.convertImageSizeToPixels() || ratio && !nanoBanana, context.imageSizeMappings());
        var body = imageBody(context.model(), request.prompt(), request.parameters(), size, context.customBodyParameters());
        int requests = nanoBanana ? AiTaskParameterReader.intParameter(request.parameters(), "count", 1, 1, 10) : 1;
        return imageParts(context).flatMap(files -> Flux.range(0, requests)
                        .concatMap(index -> submitImage(context, channel, body, files))
                        .collectList())
                .flatMap(responses -> Flux.fromIterable(responses)
                        .concatMapIterable(response -> response.getJSONArray("data"))
                        .concatMap(item -> media.storeGeneratedImageItem(context.task().getUserId(), (JSONObject) item, null, null, 0))
                        .collectList()
                        .map(items -> {
                            JSONObject result = JSONObject.of("items", items);
                            // 逐张请求时单次用量不等于总用量，不上报，避免少记。
                            if (responses.size() == 1) MediaTokenBillingSupport.attachUsage(result, responses.get(0));
                            return result;
                        }));
    }

    /** 参考图作为文件上传，私有存储的素材不需要公网地址。GPT-Image 的字段名是 image[]。 */
    private Mono<List<MultipartPart>> imageParts(AiTaskExecutionContext context) {
        String field = isGptImage(context.model()) ? "image[]" : "image";
        return Flux.fromIterable(AiTaskParameterReader.safeReferences(context.request().references()))
                .concatMap(reference -> media.resolveReferenceBinary(context.task().getUserId(), reference, "image/png"))
                .index((index, binary) -> client.filePart(field,
                        "reference-" + (index + 1) + "." + media.fileExtension(binary.mimeType(), "png"), binary.mimeType(), binary.data()))
                .collectList();
    }

    /** 提交一次图片请求，没有图片时报错。 */
    private Mono<JSONObject> submitImage(AiTaskExecutionContext context, AiChannelConfig channel, Map<String, Object> body, List<MultipartPart> files) {
        return context.isCancelRequested().flatMap(cancel -> {
            if (cancel) return Mono.error(cancelled());
            log.info("提交 HaryAI 图片任务，任务编号={}，参考图={}", context.task().getId(), files.size());
            if (files.isEmpty()) return client.sendBearerJsonUrlRequest(channel, "POST", BASE_URL + "/images/generations", body);
            List<MultipartPart> parts = new ArrayList<>();
            body.forEach((name, value) -> parts.add(client.formPart(name, String.valueOf(value))));
            parts.addAll(files);
            return client.sendMultipartRequest(channel, "/images/edits", "----NovanovaHaryAIBoundary" + UUID.randomUUID(), parts);
        }).flatMap(response -> {
            JSONArray data = response.getJSONArray("data");
            return data == null || data.isEmpty() ? Mono.error(AiErrorSupport.providerTaskFailure(response, "HaryAI 未返回图片")) : Mono.just(response);
        });
    }

    /** 构建图片请求参数，size 为已解析的比例或宽x高，模型自定义参数最后合并（覆盖同名字段）。 */
    static Map<String, Object> imageBody(String model, String prompt, Map<String, Object> parameters, String size, JSONObject custom) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("prompt", prompt);
        String resolution = AiTaskParameterReader.parameterText(parameters, "resolution", "").toUpperCase(Locale.ROOT);
        boolean hasResolution = !resolution.isEmpty() && !"AUTO".equals(resolution);
        if (size.matches(PIXELS)) body.put("size", size);
        if (isNanoBanana(model)) {
            if (size.matches(RATIO)) body.put("aspect_ratio", size);
            if (hasResolution && !body.containsKey("size")) body.put("image_size", resolution);
        } else {
            int count = AiTaskParameterReader.intParameter(parameters, "count", 1, 1, 10);
            if (count > 1) body.put("n", count);
            // Seedream 没选比例时可以只传档位；GPT-Image 不收档位名。
            if (hasResolution && !body.containsKey("size") && !isGptImage(model)) body.put("size", resolution);
        }
        // GPT-Image 固定返回 b64_json，只有它支持 quality；其他模型返回链接，避免响应过大。
        if (isGptImage(model)) AiTaskParameterReader.putNonAuto(body, parameters, "quality");
        else body.put("response_format", "url");
        return AiRequestBodySupport.mergeCustomBodyParameters(body, custom);
    }

    /** 视频：提交一次，保存任务编号后轮询。 */
    private Mono<JSONObject> video(AiTaskExecutionContext context, AiChannelConfig channel) {
        var request = context.request();
        if (VideoGenerationMode.isSingleVideoOperation(request.videoGenerationMode())) return Mono.error(invalid("unsupported"));
        var images = AiTaskParameterReader.safeReferences(request.references());
        return Mono.zip(urls(context, images), urls(context, AiTaskParameterReader.safeReferences(request.videoReferences())),
                urls(context, AiTaskParameterReader.safeReferences(request.audioReferences()))).flatMap(urls -> {
            var body = videoBody(context.model(), request.prompt(), request.parameters(), request.videoGenerationMode(),
                    images.stream().map(AiTaskMediaReference::role).toList(), urls.getT1(), urls.getT2(), urls.getT3(), context.customBodyParameters());
            return context.isCancelRequested().flatMap(cancel -> {
                if (cancel) return Mono.error(cancelled());
                log.info("提交 HaryAI 视频任务，任务编号={}", context.task().getId());
                return client.sendBearerJsonUrlRequest(channel, "POST", VIDEO_URL, body);
            });
        }).flatMap(created -> {
            String id = validId(created.getString("id"));
            return context.recordProviderTaskId(id)
                    .then(context.updateRunningProgress(10))
                    .then(poll(context, channel, id))
                    .flatMap(job -> storeVideo(context, id, job));
        });
    }

    private Mono<List<String>> urls(AiTaskExecutionContext context, List<AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap(reference -> media.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /** 构建视频请求体：与方舟 Seedance 相同，另按声音开关写 generate_audio；有首帧或尾帧时画幅跟随首帧，传 adaptive。 */
    static Map<String, Object> videoBody(String model, String prompt, Map<String, Object> parameters, String mode, List<String> roles,
                                         List<String> images, List<String> videos, List<String> audios, JSONObject custom) {
        Map<String, Object> values = new LinkedHashMap<>(parameters == null ? Map.of() : parameters);
        if (VideoGenerationMode.resolveNonMixedImageRoles(roles, images.size(), VideoGenerationMode.defaultIfBlank(mode),
                !videos.isEmpty() || !audios.isEmpty()).stream().anyMatch(role -> !"reference_image".equals(role))) {
            values.put("size", "adaptive");
        }
        Map<String, Object> body = SeedanceProviderAdapter.buildRequestPayload(model, prompt, values, images, videos, audios, mode, roles, custom);
        Boolean audio = VideoAudioSupport.nativeValue(VideoAudioSupport.output("haryai", model), parameters);
        if (audio != null) body.putIfAbsent("generate_audio", audio);
        return body;
    }

    /** 每个轮询间隔查询一次。HaryAI 没有取消接口：用户取消后只停止等待，已受理的任务仍会完成并计费。 */
    private Mono<JSONObject> poll(AiTaskExecutionContext context, AiChannelConfig channel, String id) {
        return Flux.range(0, AiTaskPollingSupport.maxPollingAttempts(properties, AiTaskTypes.VIDEO))
                .concatMap(attempt -> Mono.delay(AiTaskPollingSupport.pollingInterval(properties))
                        .then(context.isCancelRequested())
                        .flatMap(cancel -> cancel ? Mono.<JSONObject>error(cancelled())
                                : client.sendBearerJsonUrlRequest(channel, "GET", VIDEO_URL + "/" + id, null))
                        // 已受理的任务不因一次网络或服务端错误而丢失：下一轮再查，直到等待上限。
                        .onErrorResume(HaryAIProviderAdapter::retryable, e -> {
                            log.warn("HaryAI 视频任务查询失败，稍后重试，任务编号={}，异常类型={}", context.task().getId(), e.getClass().getSimpleName());
                            return Mono.empty();
                        })
                        .flatMap(job -> {
                            String status = TextUtils.firstNonEmpty(job.getString("status")).toLowerCase(Locale.ROOT);
                            if ("succeeded".equals(status)) return Mono.just(job);
                            if (!status.isEmpty() && !RUNNING.contains(status)) return Mono.error(AiErrorSupport.providerTaskFailure(job, "HaryAI 视频任务失败"));
                            return context.updateRunningProgress(Math.min(95, 10 + attempt)).then(Mono.<JSONObject>empty());
                        }))
                .next()
                .switchIfEmpty(Mono.error(AiErrorSupport.providerPollingTimeout("HaryAI 视频任务等待超时")));
    }

    /** 查询失败是否可以下一轮重试：网络错误、408、429 和 5xx 可以，密钥失效、任务不存在等直接报错。 */
    static boolean retryable(Throwable error) {
        if (!(error instanceof AiProviderException provider)) return !(error instanceof BusinessException);
        Integer status = provider.getDetails() == null ? null : provider.getDetails().httpStatus();
        return status == null || status >= 500 || status == 408 || status == 429;
    }

    /** 转存成片，下载链接不需要密钥。 */
    private Mono<JSONObject> storeVideo(AiTaskExecutionContext context, String id, JSONObject job) {
        JSONObject content = job.getJSONObject("content");
        String url = content == null ? null : content.getString("video_url");
        if (!StringUtils.hasText(url)) return Mono.error(AiErrorSupport.providerTaskFailure(job, "HaryAI 任务完成但没有视频地址"));
        return media.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, url, "video/mp4", null, null, null)
                .map(item -> JSONObject.of("item", item, "providerTaskId", id))
                .doOnNext(result -> MediaTokenBillingSupport.attachUsage(result, job));
    }

    private static boolean isNanoBanana(String model) {
        return model.startsWith("gemini-");
    }

    private static boolean isGptImage(String model) {
        return model.startsWith("gpt-image-");
    }

    /** 是否为用户主动取消。 */
    private static boolean isCancelled(Throwable error) {
        return error instanceof BusinessException business && business.getSystemMessage() != null
                && "business.taskCanceled".equals(business.getSystemMessage().key());
    }

    /** 任务编号写入路径前校验，禁止路径注入。 */
    private static String validId(String id) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("id");
        return id;
    }

    private static BusinessException invalid(String reason) {
        return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.haryai." + reason));
    }

    private static BusinessException cancelled() {
        return new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"));
    }
}
