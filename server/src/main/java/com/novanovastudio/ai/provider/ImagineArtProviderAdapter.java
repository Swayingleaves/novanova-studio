package com.novanovastudio.ai.provider;

import com.novanovastudio.common.TextUtils;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiErrorSupport;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiJsonUtils;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiRequestBodySupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskParameterReader;
import com.novanovastudio.ai.AiTaskPollingSupport;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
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
 * ImagineArt图片与视频生成渠道适配器。
 * <p>
 * ImagineArt是提交加轮询的异步接口：POST创建生成任务拿到id，再轮询
 * /generations/{id}/status，完成后从data.images或data.videos取签名地址。
 * 签名地址约一周后失效，所以结果和Evolink一样转存到自己的对象存储。
 * 首帧、全能参考在ImagineArt是独立模型（seedance-2.0-frames /
 * seedance-2.0-references），配置的是seedance-2.0时按本次素材自动切换，
 * 管理员显式配置了某个变体则不改。图片同理：imagineart-2.0带参考图时
 * 切到imagineart-2.0-edit。
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ImagineArtProviderAdapter implements AiProviderAdapter {

    /** ImagineArt图片创建接口。 */
    private static final String IMAGE_GENERATION_PATH = "/image/generate";
    /** ImagineArt视频创建接口。 */
    private static final String VIDEO_GENERATION_PATH = "/video/generate";
    /** ImagineArt任务状态查询接口，{id}为创建时返回的生成ID。 */
    private static final String STATUS_PATH = "/generations/%s/status";
    /** 处理中状态，轮询继续等待。 */
    private static final Set<String> PROCESSING_STATUSES = Set.of("pending", "queued", "processing", "running");
    /** 失败状态，轮询直接报错。 */
    private static final Set<String> FAILED_STATUSES = Set.of("failed", "cancelled", "canceled", "error");
    /** AI HTTP客户端。 */
    private final AiHttpClient aiHttpClient;
    /** 媒体存储能力。 */
    private final AiMediaSupport mediaSupport;
    /** 服务配置。 */
    private final NovanovaProperties properties;

    /**
     * 获取渠道调用格式。
     *
     * @return String ImagineArt渠道格式标识
     */
    @Override
    public String apiFormat() {
        return "imagineart";
    }

    /**
     * 判断任务类型是否支持。
     *
     * @param taskType String 任务类型
     * @return boolean 是否支持该任务类型
     */
    @Override
    public boolean supports(String taskType) {
        return AiTaskTypes.IMAGE.equals(taskType) || AiTaskTypes.VIDEO.equals(taskType);
    }

    /**
     * 创建并等待ImagineArt图片或视频任务。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @return Mono<JSONObject> 已保存的媒体结果
     */
    @Override
    public Mono<JSONObject> execute(AiTaskExecutionContext context) {
        String taskType = context.task().getTaskType();
        if (!supports(taskType)) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.imagineArtSupportsImageAndVideoTasksOnly")));
        }
        String existingProviderTaskId = context.existingProviderTaskId();
        if (StringUtils.hasText(existingProviderTaskId)) {
            log.info("ImagineArt任务恢复轮询: taskId={}, providerTaskId={}", context.task().getId(), existingProviderTaskId);
            return pollTask(context, existingProviderTaskId)
                    .flatMap(finished -> storeResult(context, existingProviderTaskId, finished));
        }
        if (!AiTaskParameterReader.safeReferences(context.request().audioReferences()).isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtDoesNotSupportAudioReferences")));
        }
        List<AiTaskDtos.AiTaskMediaReference> imageReferences = AiTaskParameterReader.safeReferences(context.request().references());
        List<AiTaskDtos.AiTaskMediaReference> videoReferences = AiTaskParameterReader.safeReferences(context.request().videoReferences());
        return Mono.zip(resolveUrls(context, imageReferences), resolveUrls(context, videoReferences))
                .flatMap(urls -> createTask(context, imageReferences, urls.getT1(), urls.getT2()));
    }

    /**
     * 解析参考媒体URL。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param references List<AiTaskMediaReference> 参考媒体列表
     * @return Mono<List<String>> 可供ImagineArt访问的媒体URL
     */
    private Mono<List<String>> resolveUrls(AiTaskExecutionContext context, List<AiTaskDtos.AiTaskMediaReference> references) {
        return Flux.fromIterable(references)
                .concatMap(reference -> mediaSupport.resolveReferenceUrl(context.task().getUserId(), reference))
                .collectList();
    }

    /**
     * 创建ImagineArt任务并轮询结果。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param imageReferences List<AiTaskMediaReference> 参考图片（含角色）
     * @param imageUrls List<String> 参考图片地址，与imageReferences同序
     * @param videoUrls List<String> 参考视频地址
     * @return Mono<JSONObject> 已保存的媒体结果
     */
    private Mono<JSONObject> createTask(AiTaskExecutionContext context, List<AiTaskDtos.AiTaskMediaReference> imageReferences,
                                        List<String> imageUrls, List<String> videoUrls) {
        boolean image = AiTaskTypes.IMAGE.equals(context.task().getTaskType());
        Map<String, Object> payload;
        try {
            payload = image
                    ? buildImagePayload(context.model(), context.request().prompt(), context.request().parameters(), imageUrls)
                    : buildVideoPayload(context.model(), context.request().prompt(), context.request().parameters(),
                            context.request().videoGenerationMode(), imageReferences, imageUrls, videoUrls);
        } catch (BusinessException exception) {
            return Mono.error(exception);
        }
        // 自定义请求体参数合并进input，管理员可用它覆盖或补齐某个模型独有的字段。
        @SuppressWarnings("unchecked")
        Map<String, Object> input = (Map<String, Object>) payload.get("input");
        payload.put("input", AiRequestBodySupport.mergeCustomBodyParameters(input, context.customBodyParameters()));
        log.info("创建ImagineArt任务: taskId={}, model={}, imageCount={}, videoCount={}",
                context.task().getId(), payload.get("model"), imageUrls.size(), videoUrls.size());
        return aiHttpClient.sendJsonRequest(context.channel(), "POST", image ? IMAGE_GENERATION_PATH : VIDEO_GENERATION_PATH, payload)
                .map(ImagineArtProviderAdapter::dataPayload)
                .flatMap(created -> {
                    String providerTaskId = created.getString("id");
                    if (!StringUtils.hasText(providerTaskId)) {
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.imagineArtReturnedNoTaskID")));
                    }
                    return context.recordProviderTaskId(providerTaskId)
                            .then(context.updateRunningProgress(10))
                            .then(pollTask(context, providerTaskId))
                            .flatMap(finished -> storeResult(context, providerTaskId, finished));
                });
    }

    /**
     * 轮询ImagineArt任务状态。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param providerTaskId String ImagineArt生成ID
     * @return Mono<JSONObject> 已完成的任务响应（data部分）
     */
    private Mono<JSONObject> pollTask(AiTaskExecutionContext context, String providerTaskId) {
        Duration pollingInterval = AiTaskPollingSupport.pollingInterval(properties);
        int maxAttempts = AiTaskPollingSupport.maxPollingAttempts(properties, context.task().getTaskType());
        return Flux.range(0, maxAttempts)
                .concatMap(attempt -> Mono.delay(pollingInterval).then(context.isCancelRequested()).flatMap(cancelled -> {
                    if (Boolean.TRUE.equals(cancelled)) return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.taskCanceled")));
                    return aiHttpClient.sendJsonRequest(context.channel(), "GET", STATUS_PATH.formatted(providerTaskId), null)
                            .retryWhen(AiTaskPollingSupport.statusQueryRetry(properties))
                            .map(ImagineArtProviderAdapter::dataPayload)
                            .flatMap(response -> {
                                String status = TextUtils.firstNonEmpty(response.getString("status")).toLowerCase(Locale.ROOT);
                                int progress = AiTaskPollingSupport.readProgress(response, Math.min(95, 10 + attempt));
                                return context.updateRunningProgress(progress).then(Mono.defer(() -> {
                                    if ("completed".equals(status)) return Mono.just(response);
                                    if (PROCESSING_STATUSES.contains(status)) return Mono.empty();
                                    if (FAILED_STATUSES.contains(status)) return Mono.error(AiErrorSupport.providerTaskFailure(response, "ImagineArt任务生成失败"));
                                    return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.unknownImagineArtTaskStatus", status)));
                                }));
                            });
                }))
                .next()
                .switchIfEmpty(Mono.error(AiErrorSupport.providerPollingTimeout("ImagineArt任务生成超时，请稍后重试")));
    }

    /**
     * 下载并保存ImagineArt结果媒体。
     *
     * @param context AiTaskExecutionContext 当前AI任务上下文
     * @param providerTaskId String ImagineArt生成ID
     * @param response JSONObject 已完成的任务响应（data部分）
     * @return Mono<JSONObject> 已保存的媒体结果
     */
    private Mono<JSONObject> storeResult(AiTaskExecutionContext context, String providerTaskId, JSONObject response) {
        boolean image = AiTaskTypes.IMAGE.equals(context.task().getTaskType());
        List<String> urls = resultUrls(response, image ? "images" : "videos");
        if (urls.isEmpty()) {
            return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                    SystemMessage.of(image ? "business.imagineArtTaskCompletedWithoutImageURL" : "business.imagineArtTaskCompletedWithoutVideoURL")));
        }
        if (!image) {
            return mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.VIDEO, urls.get(0), "video/mp4", null, null, null)
                    .map(media -> AiJsonUtils.jsonObject(Map.of("item", media, "providerTaskId", providerTaskId)));
        }
        return Flux.fromIterable(urls)
                .concatMap(url -> mediaSupport.storeGeneratedMediaUrl(context.task().getUserId(), AiTaskTypes.IMAGE, url, "image/png", null, null, null))
                .collectList()
                .map(items -> AiJsonUtils.jsonObject(Map.of("items", items, "providerTaskId", providerTaskId)));
    }

    /**
     * 构建ImagineArt图片请求体。
     *
     * @param model String 配置的模型名称
     * @param prompt String 提示词
     * @param parameters Map<String, Object> 任务参数
     * @param imageUrls List<String> 参考图片地址
     * @return Map<String, Object> 请求体
     */
    static Map<String, Object> buildImagePayload(String model, String prompt, Map<String, Object> parameters, List<String> imageUrls) {
        int count = AiTaskParameterReader.intParameter(parameters, "count", 1, 1, 10);
        if (count > 1) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtGeneratesOneImagePerRequest"));
        }
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("prompt", prompt);
        if (!imageUrls.isEmpty()) input.put("image_urls", imageUrls);
        String aspectRatio = aspectRatio(AiTaskParameterReader.parameterText(parameters, "size", ""));
        // imagineart-2.0系列接受目录里声明的十种比例（edit另有auto），其余就近靠档。
        if (model != null && model.trim().toLowerCase(Locale.ROOT).startsWith("imagineart-2.0")) {
            // imagineart-2.0系列不声明adaptive，传过去会被拒绝，省略走模型默认。
            aspectRatio = "adaptive".equals(aspectRatio) ? "" : nearestRatio(aspectRatio,
                    List.of("1:1", "9:16", "16:9", "4:3", "3:4", "2:3", "3:2", "21:9", "4:5", "5:4"));
        }
        if (StringUtils.hasText(aspectRatio)) input.put("aspect_ratio", aspectRatio);
        // imagineart-2.0是纯文生图，带参考图要走它的edit变体；显式配置的模型不改。
        String resolvedModel = !imageUrls.isEmpty() && "imagineart-2.0".equalsIgnoreCase(model == null ? "" : model.trim())
                ? "imagineart-2.0-edit" : model;
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", resolvedModel);
        payload.put("input", input);
        return payload;
    }

    /**
     * 构建ImagineArt视频请求体。
     *
     * @param model String 配置的模型名称
     * @param prompt String 提示词
     * @param parameters Map<String, Object> 任务参数
     * @param mode String 视频生成模式
     * @param imageReferences List<AiTaskMediaReference> 参考图片（含角色）
     * @param imageUrls List<String> 参考图片地址，与imageReferences同序
     * @param videoUrls List<String> 参考视频地址
     * @return Map<String, Object> 请求体
     */
    static Map<String, Object> buildVideoPayload(String model, String prompt, Map<String, Object> parameters, String mode,
                                                 List<AiTaskDtos.AiTaskMediaReference> imageReferences,
                                                 List<String> imageUrls, List<String> videoUrls) {
        String firstFrame = frameUrl(imageReferences, imageUrls, "first_frame");
        String lastFrame = frameUrl(imageReferences, imageUrls, "last_frame");
        boolean frameMode = VideoGenerationMode.IMAGE_TO_VIDEO.equals(mode) || VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode);
        if (frameMode && !StringUtils.hasText(firstFrame) && !imageUrls.isEmpty()) firstFrame = imageUrls.get(0);
        if (VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO.equals(mode) && !StringUtils.hasText(lastFrame) && imageUrls.size() > 1) {
            lastFrame = imageUrls.get(1);
        }
        List<String> referenceImages = new ArrayList<>();
        for (int index = 0; index < imageUrls.size(); index++) {
            String url = imageUrls.get(index);
            if (!url.equals(firstFrame) && !url.equals(lastFrame)) referenceImages.add(url);
        }
        boolean frames = StringUtils.hasText(firstFrame) || StringUtils.hasText(lastFrame);
        boolean references = !referenceImages.isEmpty() || !videoUrls.isEmpty();
        // 首尾帧和全能参考在ImagineArt是两个独立模型，一次任务只能选一种素材用法。
        if (frames && references) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtFramesAndReferencesCannotMix"));
        }
        if (StringUtils.hasText(lastFrame) && !StringUtils.hasText(firstFrame)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtLastFrameNeedsFirstFrame"));
        }
        if (VideoGenerationMode.VIDEO_UPSCALE.equals(mode) || VideoGenerationMode.DEEP_MOTION_CAPTURE.equals(mode)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtUnsupportedVideoMode"));
        }

        String resolvedModel = resolveVideoModel(model, frames, references);
        boolean seedance20 = resolvedModel != null
                && resolvedModel.trim().toLowerCase(Locale.ROOT).startsWith("seedance-2.0");
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("prompt", prompt);
        // 时长夹取和分辨率大写P写法是seedance-2.0系列的目录约束；
        // 其他模型（如Kling）原样传用户值，交给上游按各自目录校验。
        input.put("duration", seedance20
                ? AiTaskParameterReader.intParameter(parameters, "seconds", 5, 4, 15)
                : AiTaskParameterReader.intParameter(parameters, "seconds", 5, 1, Integer.MAX_VALUE));
        String resolution = AiTaskParameterReader.parameterText(parameters, "resolution", "720p");
        input.put("resolution", seedance20 ? normalizeResolution(resolution) : resolution);
        String aspectRatio = aspectRatio(AiTaskParameterReader.parameterText(parameters, "size", "adaptive"));
        // seedance-2.0系列接受目录里声明的比例加adaptive，其余就近靠档。
        if (model != null && model.trim().toLowerCase(Locale.ROOT).startsWith("seedance-2.0")) {
            aspectRatio = nearestRatio(aspectRatio, List.of("16:9", "9:16", "1:1", "4:3", "3:4", "21:9"));
        }
        if (StringUtils.hasText(aspectRatio)) input.put("aspect_ratio", aspectRatio);
        if (StringUtils.hasText(firstFrame)) input.put("image_url", firstFrame);
        if (StringUtils.hasText(lastFrame)) input.put("end_image_url", lastFrame);
        // seedance-2.0-references在目录里只声明reference_image_urls，
        // 没有reference_video_urls，发过去会被上游拒绝，显性报错而不是丢素材。
        if (seedance20 && !videoUrls.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtDoesNotSupportVideoReferences"));
        }
        if (!referenceImages.isEmpty()) input.put("reference_image_urls", referenceImages);
        if (!videoUrls.isEmpty()) input.put("reference_video_urls", videoUrls);
        // generate_audio也只有-references变体在目录里声明；基础与首尾帧变体
        // 发这个字段会被拒绝，所以只在声明过的模型上发送，显式要求开关时
        // 做不到就报错，不静默丢弃。
        Boolean audioRequested = VideoAudioSupport.requested(parameters);
        if (seedance20 && !resolvedModel.trim().toLowerCase(Locale.ROOT).endsWith("-references")) {
            if (audioRequested != null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagineArtGenerateAudioOnlyForReferences"));
            }
        } else if (audioRequested != null && seedance20) {
            // seedance-2.0只有-references变体声明generate_audio；没传就不发，按模型默认。
            input.put("generate_audio", audioRequested);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", resolvedModel);
        payload.put("input", input);
        return payload;
    }

    /**
     * 按本次素材选择seedance-2.0的变体模型，显式配置的模型不改。
     *
     * @param model String 配置的模型名称
     * @param frames boolean 是否带首帧或尾帧
     * @param references boolean 是否带参考图片或参考视频
     * @return String 实际请求模型
     */
    private static String resolveVideoModel(String model, boolean frames, boolean references) {
        if (!"seedance-2.0".equalsIgnoreCase(model == null ? "" : model.trim())) return model;
        if (frames) return "seedance-2.0-frames";
        if (references) return "seedance-2.0-references";
        return model;
    }

    /**
     * 按角色取首帧或尾帧地址。
     *
     * @param imageReferences List<AiTaskMediaReference> 参考图片（含角色）
     * @param imageUrls List<String> 参考图片地址，与imageReferences同序
     * @param role String 角色，first_frame或last_frame
     * @return String 对应地址，没有时为空字符串
     */
    private static String frameUrl(List<AiTaskDtos.AiTaskMediaReference> imageReferences, List<String> imageUrls, String role) {
        for (int index = 0; index < imageReferences.size() && index < imageUrls.size(); index++) {
            if (role.equals(imageReferences.get(index).role())) return imageUrls.get(index);
        }
        return "";
    }

    /**
     * 规范化ImagineArt视频清晰度，档位写法是大写P。
     *
     * @param value String 原始清晰度
     * @return String ImagineArt支持的清晰度
     */
    private static String normalizeResolution(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        if ("low".equals(normalized) || "480p".equals(normalized)) return "480P";
        if (Set.of("1080p", "1088p", "1440p", "2k", "4k", "high").contains(normalized)) return "1080P";
        return "720P";
    }

    /**
     * 把界面尺寸转换成ImagineArt的aspect_ratio。
     * <p>
     * 比例和adaptive原样传，auto交给供应商默认；像素尺寸约分后传，
     * 例如1280x720变成16:9。
     *
     * @param value String 原始尺寸
     * @return String aspect_ratio，空表示不传
     */
    private static String aspectRatio(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace(" ", "");
        if (normalized.isEmpty() || "auto".equals(normalized)) return "";
        if ("adaptive".equals(normalized) || normalized.matches("^\\d+:\\d+$")) return normalized;
        if (normalized.matches("^\\d+x\\d+$")) {
            String[] dimensions = normalized.split("x");
            int width = Integer.parseInt(dimensions[0]);
            int height = Integer.parseInt(dimensions[1]);
            if (width <= 0 || height <= 0) return "";
            int divisor = gcd(width, height);
            return (width / divisor) + ":" + (height / divisor);
        }
        return "";
    }

    /**
     * 把比例就近靠到模型支持的档位，adaptive和空值原样返回。
     *
     * @param ratio String 原始比例
     * @param supported List<String> 模型支持的比例
     * @return String 靠近后的比例
     */
    private static String nearestRatio(String ratio, List<String> supported) {
        if (!StringUtils.hasText(ratio) || "adaptive".equals(ratio) || supported.contains(ratio)) return ratio;
        double value = ratioValue(ratio);
        if (value <= 0) return ratio;
        return supported.stream()
                .min(java.util.Comparator.comparingDouble(candidate -> Math.abs(value - ratioValue(candidate))))
                .orElse(ratio);
    }

    /**
     * 计算比例数值。
     *
     * @param ratio String 宽高比文本
     * @return double 宽高比数值，无法解析时为0
     */
    private static double ratioValue(String ratio) {
        String[] parts = ratio.split(":");
        if (parts.length != 2) return 0;
        double height = Double.parseDouble(parts[1]);
        return height <= 0 ? 0 : Double.parseDouble(parts[0]) / height;
    }

    /**
     * 计算最大公约数。
     *
     * @param first int 第一个数
     * @param second int 第二个数
     * @return int 最大公约数
     */
    private static int gcd(int first, int second) {
        return second == 0 ? first : gcd(second, first % second);
    }

    /**
     * 取出ImagineArt响应中的data部分，兼容直接返回业务字段的响应。
     *
     * @param response JSONObject 响应JSON
     * @return JSONObject data部分
     */
    static JSONObject dataPayload(JSONObject response) {
        if (response == null) return new JSONObject();
        JSONObject data = response.getJSONObject("data");
        return data == null ? response : data;
    }

    /**
     * 读取完成响应中的结果媒体地址，兼容对象数组和字符串数组两种写法。
     *
     * @param response JSONObject 已完成的任务响应（data部分）
     * @param key String 结果字段，images或videos
     * @return List<String> 结果媒体地址
     */
    static List<String> resultUrls(JSONObject response, String key) {
        JSONArray results = response == null ? null : response.getJSONArray(key);
        if (results == null) return List.of();
        List<String> urls = new ArrayList<>();
        for (Object result : results) {
            String url = result instanceof JSONObject item ? item.getString("url") : String.valueOf(result);
            if (StringUtils.hasText(url)) urls.add(url.trim());
        }
        return urls;
    }
}
