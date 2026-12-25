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
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos.AiChannelConfig;
import com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference;
import java.math.BigInteger;
import java.net.URI;
import java.time.Duration;
import java.util.ArrayList;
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

/**
 * MartLLM 文生图、图片编辑与视频（文生、首尾帧、参考图/参考视频/参考音频）。
 * <p>
 * 图片是同步接口：/images/generations，带参考图时走 /images/edits。
 * 视频是异步任务：POST /video/generations（Idempotency-Key 防重复扣费）拿到任务编号并保存，
 * 再轮询 GET /video/generations/{id}，服务重启后只轮询原任务。
 * 结果链接需要同一个密钥下载，密钥只发往 api.martllm.com。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class MartLLMProviderAdapter implements AiProviderAdapter {
    /** 官方地址，只允许它，避免把密钥发往其他主机。 */
    static final String BASE_URL = "https://api.martllm.com/v1";
    private static final String API_HOST = "api.martllm.com";
    private static final Set<String> RUNNING = Set.of("queued", "running");
    private static final Set<String> FAILED = Set.of("failed", "canceled", "expired");
    /** 比例与像素尺寸，各边必须是正整数（不透传 0:0、0x0）。 */
    private static final String RATIO = "[1-9]\\d*:[1-9]\\d*";
    private static final String PIXELS = "[1-9]\\d*x[1-9]\\d*";
    private final AiHttpClient client;
    private final AiMediaSupport media;
    private final NovanovaProperties properties;

    @Override
    public String apiFormat() {
        return "martllm";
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
            String existing = context.existingProviderTaskId();
            if (AiTaskTypes.VIDEO.equals(type) && StringUtils.hasText(existing)) {
                log.info("恢复 MartLLM 视频任务，任务编号={}", context.task().getId());
                String id = validId(existing);
                return poll(context, channel, id).flatMap(job -> storeVideo(context, channel, id, job));
            }
            var request = context.request();
            var images = AiTaskParameterReader.safeReferences(request.references());
            var videos = AiTaskParameterReader.safeReferences(request.videoReferences());
            var audios = AiTaskParameterReader.safeReferences(request.audioReferences());
            if (AiTaskTypes.IMAGE.equals(type) && (!videos.isEmpty() || !audios.isEmpty())) {
                return Mono.error(invalid("unsupported"));
            }
            return Mono.zip(urls(context, images), urls(context, videos), urls(context, audios))
                    .flatMap(urls -> AiTaskTypes.IMAGE.equals(type)
                            ? image(context, channel, urls.getT1())
                            : video(context, channel, images, urls.getT1(), urls.getT2(), urls.getT3()));
        }).doOnError(e -> {
            // 用户主动取消是正常结束，只记 INFO，不打成 ERROR。
            if (isCancelled(e)) log.info("MartLLM 任务已取消，任务编号={}", context.task().getId());
            else log.error("MartLLM 任务失败，任务编号={}，异常类型={}", context.task().getId(), e.getClass().getSimpleName());
        });
    }

    /** 规范化渠道配置：只接受官方地址和非空密钥。 */
    static AiChannelConfig channel(AiTaskExecutionContext context) {
        var c = context.channel();
        String base = c.baseUrl() == null ? "" : c.baseUrl().trim().replaceFirst("/+$", "");
        if (!BASE_URL.equals(base) || c.apiKey() == null || c.apiKey().isBlank()) throw invalid("channel");
        return new AiChannelConfig(c.id(), c.name(), base, c.apiKey().trim(), c.apiFormat(), c.models(), c.modelGroups());
    }

    private Mono<List<String>> urls(AiTaskExecutionContext context, List<AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap(reference -> media.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /** 图片：一次请求，结果按返回顺序转存。 */
    private Mono<JSONObject> image(AiTaskExecutionContext context, AiChannelConfig channel, List<String> refs) {
        // 复用后台「比例转像素」开关与模型尺寸表，结果可能是比例或宽x高。
        String size = AiImageSizeSupport.resolveSize(context.request().parameters(), context.convertImageSizeToPixels(),
                context.imageSizeMappings());
        var body = imageBody(context.model(), context.request().prompt(), context.request().parameters(), size, refs,
                context.customBodyParameters());
        String path = refs.isEmpty() ? "/images/generations" : "/images/edits";
        return context.isCancelRequested().flatMap(cancel -> {
            if (cancel) return Mono.error(cancelled());
            log.info("提交 MartLLM 图片任务，任务编号={}，参考图={}", context.task().getId(), refs.size());
            return client.sendBearerJsonUrlRequest(channel, "POST", BASE_URL + path, body);
        }).flatMap(response -> {
            JSONArray data = response.getJSONArray("data");
            if (data == null || data.isEmpty()) {
                return Mono.error(AiErrorSupport.providerTaskFailure(response, "MartLLM 未返回图片"));
            }
            Long user = context.task().getUserId();
            return Flux.fromIterable(data).concatMap(entry -> {
                JSONObject item = entry instanceof JSONObject json ? json : new JSONObject();
                String url = AiTaskParameterReader.firstNonEmpty(item.getString("url")).trim();
                // 没有链接或是 data: 地址时按 b64_json / data URL 转存，只有 http(s) 链接才下载。
                if (!media.isHttpUrl(url)) return media.storeGeneratedImageItem(user, item, null, null, 0);
                return media.storeGeneratedMediaUrl(user, AiTaskTypes.IMAGE, url,
                        AiTaskParameterReader.firstNonEmpty(item.getString("mime_type"), item.getString("mimeType"), "image/png"),
                        null, null, null, keyFor(channel, url));
            }).collectList().map(items -> JSONObject.of("items", items));
        });
    }

    /** 构建图片请求体，size 为已解析的比例或宽x高，模型自定义参数最后合并（覆盖同名字段）。 */
    static Map<String, Object> imageBody(String model, String prompt, Map<String, Object> parameters, String resolvedSize,
                                         List<String> refs, JSONObject custom) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("prompt", prompt);
        int count = AiTaskParameterReader.intParameter(parameters, "count", 1, 1, 10);
        if (count > 1) body.put("n", count);
        String size = resolvedSize == null ? "" : resolvedSize.trim().toLowerCase(Locale.ROOT).replace(" ", "");
        if (size.matches(RATIO)) body.put("aspect_ratio", size);
        else if (size.matches(PIXELS)) body.put("size", size);
        AiTaskParameterReader.putNonAuto(body, parameters, "resolution");
        if (!refs.isEmpty()) body.put("input_images", refs);
        return AiRequestBodySupport.mergeCustomBodyParameters(body, custom);
    }

    /** 视频：幂等提交，保存任务编号后轮询。 */
    private Mono<JSONObject> video(AiTaskExecutionContext context, AiChannelConfig channel, List<AiTaskMediaReference> imageRefs,
                                   List<String> imageUrls, List<String> videoUrls, List<String> audioUrls) {
        var body = videoBody(context.model(), context.request().prompt(), context.request().parameters(),
                context.request().videoGenerationMode(), imageRefs, imageUrls, videoUrls, audioUrls, context.customBodyParameters());
        return context.isCancelRequested().flatMap(cancel -> {
            if (cancel) return Mono.error(cancelled());
            log.info("提交 MartLLM 视频任务，任务编号={}", context.task().getId());
            return client.sendBearerJsonUrlRequest(channel, "POST", BASE_URL + "/video/generations", body,
                    Map.of("Idempotency-Key", "novanova-" + context.task().getId()));
        }).flatMap(created -> {
            String id = validId(created.getString("id"));
            return context.recordProviderTaskId(id)
                    .then(context.updateRunningProgress(10))
                    .then(poll(context, channel, id))
                    .flatMap(job -> storeVideo(context, channel, id, job));
        });
    }

    /**
     * 构建视频请求体。首帧/尾帧按参考角色（忽略大小写和空白）取下标，图生视频模式缺角色时用第一张未被占用的图作首帧，
     * 其余图片按下标作为参考图（input_images），同一张图既是首帧又是参考图时两处都保留。
     * 一个参考音频发字符串，多个发数组（MartLLM 对只收一个音频的模型把单元素数组当作一个，多个会被拒）。
     * 模型自定义参数最后合并。
     */
    static Map<String, Object> videoBody(String model, String prompt, Map<String, Object> parameters, String mode,
                                         List<AiTaskMediaReference> imageRefs, List<String> imageUrls,
                                         List<String> videoUrls, List<String> audioUrls, JSONObject custom) {
        if (VideoGenerationMode.isSingleVideoOperation(mode)) throw invalid("unsupported");
        int firstIndex = frameIndex(imageRefs, imageUrls, "first_frame");
        int lastIndex = frameIndex(imageRefs, imageUrls, "last_frame");
        boolean frameMode = VideoGenerationMode.IMAGE_TO_VIDEO.equals(mode) || VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode);
        if (frameMode && firstIndex < 0) firstIndex = unused(imageUrls.size(), lastIndex, -1);
        if (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode) && lastIndex < 0) lastIndex = unused(imageUrls.size(), firstIndex, firstIndex);
        List<String> refs = new ArrayList<>();
        for (int i = 0; i < imageUrls.size(); i++) if (i != firstIndex && i != lastIndex) refs.add(imageUrls.get(i));
        String first = firstIndex < 0 ? "" : imageUrls.get(firstIndex);
        String last = lastIndex < 0 ? "" : imageUrls.get(lastIndex);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("prompt", prompt);
        body.put("duration_seconds", AiTaskParameterReader.intParameter(parameters, "seconds", 5, 1, 60));
        String ratio = ratio(AiTaskParameterReader.parameterText(parameters, "size", ""));
        if (!ratio.isEmpty()) body.put("aspect_ratio", ratio);
        AiTaskParameterReader.putNonAuto(body, parameters, "resolution");
        if (!first.isEmpty()) body.put("image_url", first);
        if (!last.isEmpty()) body.put("end_image_url", last);
        if (!refs.isEmpty()) body.put("input_images", refs);
        if (!videoUrls.isEmpty()) body.put("reference_video_urls", videoUrls);
        if (audioUrls.size() == 1) body.put("audio_url", audioUrls.get(0));
        else if (!audioUrls.isEmpty()) body.put("audio_url", audioUrls);
        // 内置模型的声音能力按模型默认（VideoAudioSupport 中 martllm 为 unknown，前端不发开关）；
        // 只有自定义模型在约束里声明可开关时才会带 generateAudio。
        Boolean audio = VideoAudioSupport.requested(parameters);
        if (audio != null) body.put("audio", audio);
        return AiRequestBodySupport.mergeCustomBodyParameters(body, custom);
    }

    /** 每个轮询间隔查询一次，取消时请求停止任务。 */
    private Mono<JSONObject> poll(AiTaskExecutionContext context, AiChannelConfig channel, String id) {
        String url = BASE_URL + "/video/generations/" + id;
        return Flux.range(0, AiTaskPollingSupport.maxPollingAttempts(properties, AiTaskTypes.VIDEO))
                .concatMap(attempt -> Mono.delay(AiTaskPollingSupport.pollingInterval(properties))
                        .then(context.isCancelRequested())
                        .flatMap(cancel -> {
                            if (cancel) {
                                // 尽力停止，已生成的任务仍可能完成并计费。
                                return client.sendBearerJsonUrlRequest(channel, "DELETE", url, null)
                                        .timeout(Duration.ofSeconds(10))
                                        .onErrorResume(e -> Mono.empty())
                                        .then(Mono.<JSONObject>error(cancelled()));
                            }
                            // 已受理的任务不因一次网络或服务端错误而丢失：下一轮再查，直到等待上限；
                            // 密钥失效、任务不存在等 4xx（408、429 除外）直接报错。
                            return client.sendBearerJsonUrlRequest(channel, "GET", url, null).onErrorResume(MartLLMProviderAdapter::retryable, e -> {
                                log.warn("MartLLM 视频任务查询失败，稍后重试，任务编号={}，异常类型={}",
                                        context.task().getId(), e.getClass().getSimpleName());
                                return Mono.empty();
                            }).flatMap(job -> {
                                String status = AiTaskParameterReader.firstNonEmpty(job.getString("status")).toLowerCase(Locale.ROOT);
                                if ("succeeded".equals(status)) return Mono.just(job);
                                if (FAILED.contains(status)) return Mono.error(AiErrorSupport.providerTaskFailure(job, "MartLLM 视频任务失败"));
                                if (!RUNNING.contains(status)) return Mono.error(AiErrorSupport.providerTaskFailure(job, "MartLLM 视频任务状态未知"));
                                return context.updateRunningProgress(progress(job)).then(Mono.<JSONObject>empty());
                            });
                        }))
                .next()
                .switchIfEmpty(Mono.error(AiErrorSupport.providerPollingTimeout("MartLLM 视频任务等待超时")));
    }

    /** 查询失败是否可以下一轮重试。 */
    static boolean retryable(Throwable error) {
        if (!(error instanceof AiProviderException provider)) return !(error instanceof BusinessException);
        Integer status = provider.getDetails() == null ? null : provider.getDetails().httpStatus();
        return status == null || status >= 500 || status == 408 || status == 429;
    }

    /** MartLLM 进度为 0 到 1。 */
    static int progress(JSONObject job) {
        Object value = job.get("progress");
        double fraction = value instanceof Number number ? number.doubleValue() : 0;
        return (int) Math.max(10, Math.min(95, Math.round(fraction * 100)));
    }

    private Mono<JSONObject> storeVideo(AiTaskExecutionContext context, AiChannelConfig channel, String id, JSONObject job) {
        JSONArray results = job.getJSONArray("results");
        JSONObject first = results == null || results.isEmpty() ? null : results.getJSONObject(0);
        String url = first == null ? null : first.getString("url");
        if (!StringUtils.hasText(url)) return Mono.error(AiErrorSupport.providerTaskFailure(job, "MartLLM 任务完成但没有视频地址"));
        String mime = AiTaskParameterReader.firstNonEmpty(first.getString("content_type"), "video/mp4");
        return media.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, url, mime, null, null, null,
                        keyFor(channel, url))
                .map(item -> JSONObject.of("item", item, "providerTaskId", id));
    }

    /** 下载需要密钥时只对官方主机提供。 */
    static String keyFor(AiChannelConfig channel, String url) {
        try {
            URI uri = URI.create(url.trim());
            return "https".equalsIgnoreCase(uri.getScheme()) && API_HOST.equalsIgnoreCase(uri.getHost()) ? channel.apiKey() : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** 像素尺寸约分成比例，比例原样，其余（含 0 和非数字）不传；BigInteger 解析，超长数字不会抛异常。 */
    static String ratio(String size) {
        String value = size == null ? "" : size.trim().toLowerCase(Locale.ROOT).replace(" ", "");
        if (value.matches(RATIO)) return value;
        if (!value.matches(PIXELS)) return "";
        String[] parts = value.split("x");
        BigInteger width = new BigInteger(parts[0]);
        BigInteger height = new BigInteger(parts[1]);
        BigInteger divisor = width.gcd(height);
        return width.divide(divisor) + ":" + height.divide(divisor);
    }

    /** 按角色找参考图下标，角色忽略大小写和首尾空白，没有返回 -1。 */
    static int frameIndex(List<AiTaskMediaReference> refs, List<String> urls, String role) {
        for (int i = 0; i < refs.size() && i < urls.size(); i++) {
            String value = refs.get(i).role();
            if (value != null && role.equals(value.trim().toLowerCase(Locale.ROOT))) return i;
        }
        return -1;
    }

    /** 第一个未被占用的下标（跳过 a、b），没有返回 -1。 */
    private static int unused(int size, int a, int b) {
        for (int i = 0; i < size; i++) if (i != a && i != b) return i;
        return -1;
    }

    /** 是否为用户主动取消。 */
    static boolean isCancelled(Throwable error) {
        return error instanceof BusinessException business && business.getSystemMessage() != null
                && "business.taskCanceled".equals(business.getSystemMessage().key());
    }

    /** 任务编号写入路径前校验，禁止路径注入。 */
    static String validId(String id) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,128}")) throw invalid("id");
        return id;
    }

    private static BusinessException invalid(String reason) {
        return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.martllm." + reason));
    }

    private static BusinessException cancelled() {
        return new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled"));
    }
}
