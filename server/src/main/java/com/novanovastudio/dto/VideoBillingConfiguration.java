package com.novanovastudio.dto;

import com.alibaba.fastjson2.JSONWriter;
import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.ai.VideoGenerationMode;
import java.math.BigDecimal;

import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 视频模型的模式分辨率分档计费配置。
 *
 * @param billingUnit String 计费方式，generation 按次、second 按秒或 token 按百万 Token
 * @param minimumDurationSeconds Integer 普通视频模型最短可生成时长秒数
 * @param maximumDurationSeconds Integer 普通视频模型最长可生成时长秒数，-1 表示不限制，为空时默认 15 秒
 * @param modePrices Map<String, Map<String, BigDecimal>> 模式到分辨率单价表，接口单价使用十进制字符串；全能参考模式下表示无视频输入价格
 * @param referenceVideoInputPrices Map<String, BigDecimal> 全能参考模式下有视频输入时的分辨率单价表，未配置时沿用无视频输入价格
 * @param maximumReferenceImageCount Integer 非自定义模型最多参考图片数量，为空时沿用默认值
 * @param maximumReferenceVideoCount Integer 非自定义模型最多参考视频数量，为空时沿用默认值
 * @param maximumReferenceAudioCount Integer 非自定义模型最多参考音频数量，为空时沿用默认值
 * @param videoProtocol String NANA-API 视频请求协议（openai / seedance / dashscope / kling），为空时默认 openai
 * @param motionCaptureBillingUnit String 深度动作捕捉计费方式，按次或按输入秒数
 * @param minimumPreChargeCredits BigDecimal 按 Token 计费时的可选最低预扣积分
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-08-18 00:00
 */
public record VideoBillingConfiguration(
        String billingUnit,
        Integer minimumDurationSeconds,
        Integer maximumDurationSeconds,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        Map<String, Map<String, BigDecimal>> modePrices,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        Map<String, BigDecimal> referenceVideoInputPrices,
        Integer maximumReferenceImageCount,
        Integer maximumReferenceVideoCount,
        Integer maximumReferenceAudioCount,
        String videoProtocol,
        @JSONField(serializeFeatures = {JSONWriter.Feature.WriteNonStringValueAsString, JSONWriter.Feature.WriteBigDecimalAsPlain})
        BigDecimal minimumPreChargeCredits,
        String motionCaptureBillingUnit
) {
    /**
     * 未配置深度动作捕捉的构造重载。
     *
     * @param billingUnit String 计费方式
     * @param minimumDurationSeconds Integer 最短可生成时长秒数
     * @param maximumDurationSeconds Integer 最长可生成时长秒数
     * @param modePrices Map<String, Map<String, BigDecimal>> 模式到分辨率单价表
     * @param referenceVideoInputPrices Map<String, BigDecimal> 全能参考模式下有视频输入时的分辨率单价表
     * @param maximumReferenceImageCount Integer 非自定义模型最多参考图片数量
     * @param maximumReferenceVideoCount Integer 非自定义模型最多参考视频数量
     * @param maximumReferenceAudioCount Integer 非自定义模型最多参考音频数量
     * @param videoProtocol String NANA-API 视频请求协议
     * @param minimumPreChargeCredits 按 Token 计费时的最低预扣积分
     */
    public VideoBillingConfiguration(
            String billingUnit,
            Integer minimumDurationSeconds,
            Integer maximumDurationSeconds,
            Map<String, Map<String, BigDecimal>> modePrices,
            Map<String, BigDecimal> referenceVideoInputPrices,
            Integer maximumReferenceImageCount,
            Integer maximumReferenceVideoCount,
            Integer maximumReferenceAudioCount,
            String videoProtocol,
            BigDecimal minimumPreChargeCredits
    ) {
        this(billingUnit, minimumDurationSeconds, maximumDurationSeconds, modePrices, referenceVideoInputPrices,
                maximumReferenceImageCount, maximumReferenceVideoCount, maximumReferenceAudioCount, videoProtocol,
                minimumPreChargeCredits, null);
    }

    /** 未填写最短时间时的默认下限秒数。 */
    public static final int DEFAULT_MINIMUM_DURATION_SECONDS = 3;
    /** 未填写最长时间时的默认上限秒数。 */
    public static final int DEFAULT_MAXIMUM_DURATION_SECONDS = 15;
    /** 最长时间为 -1 时表示不限制上限。 */
    public static final int UNLIMITED_MAXIMUM_DURATION_SECONDS = -1;
    /** 未配置时默认最多参考图片数量。 */
    public static final int DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT = 9;
    /** 未配置时默认最多参考视频数量。 */
    public static final int DEFAULT_MAXIMUM_REFERENCE_VIDEO_COUNT = 3;
    /** 未配置时默认最多参考音频数量。 */
    public static final int DEFAULT_MAXIMUM_REFERENCE_AUDIO_COUNT = 3;
    /** NANA-API 默认视频协议（OpenAI /v1/videos）。 */
    public static final String VIDEO_PROTOCOL_OPENAI = "openai";
    /** NANA-API Seedance v3 视频协议（/api/v3/contents/generations/tasks）。 */
    public static final String VIDEO_PROTOCOL_SEEDANCE = "seedance";
    /** NANA-API 阿里 DashScope 视频协议（/api/v1/services/aigc/video-generation/video-synthesis）。 */
    public static final String VIDEO_PROTOCOL_DASHSCOPE = "dashscope";
    /** NANA-API 可灵 Kling v2 视频协议（/v2/kling/...）。 */
    public static final String VIDEO_PROTOCOL_KLING = "kling";
    /** 支持的 NANA-API 视频请求协议集合。 */
    public static final Set<String> SUPPORTED_VIDEO_PROTOCOLS = Set.of(
            VIDEO_PROTOCOL_OPENAI,
            VIDEO_PROTOCOL_SEEDANCE,
            VIDEO_PROTOCOL_DASHSCOPE,
            VIDEO_PROTOCOL_KLING
    );

    /**
     * 返回生效的视频请求协议标识，未配置时默认返回 openai。
     *
     * @return String 规范化后的视频请求协议标识
     */
    public String effectiveVideoProtocol() {
        if (videoProtocol == null || videoProtocol.isBlank()) {
            return VIDEO_PROTOCOL_OPENAI;
        }
        return videoProtocol.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 返回生效的最多参考图片数量，未配置时使用默认值。
     *
     * @return int 最多参考图片数量
     */
    public int effectiveMaximumReferenceImageCount() {
        return maximumReferenceImageCount == null ? DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT : maximumReferenceImageCount;
    }

    /**
     * 返回生效的最多参考视频数量，未配置时使用默认值。
     *
     * @return int 最多参考视频数量
     */
    public int effectiveMaximumReferenceVideoCount() {
        return maximumReferenceVideoCount == null ? DEFAULT_MAXIMUM_REFERENCE_VIDEO_COUNT : maximumReferenceVideoCount;
    }

    /**
     * 返回生效的最多参考音频数量，未配置时使用默认值。
     *
     * @return int 最多参考音频数量
     */
    public int effectiveMaximumReferenceAudioCount() {
        return maximumReferenceAudioCount == null ? DEFAULT_MAXIMUM_REFERENCE_AUDIO_COUNT : maximumReferenceAudioCount;
    }

    /**
     * 兼容未配置全能参考视频输入独立价格的构造重载。
     *
     * @param billingUnit String 计费方式
     * @param minimumDurationSeconds Integer 最短可生成时长秒数
     * @param maximumDurationSeconds Integer 最长可生成时长秒数
     * @param modePrices Map<String, Map<String, BigDecimal>> 模式到分辨率单价表
     */
    public VideoBillingConfiguration(
            String billingUnit,
            Integer minimumDurationSeconds,
            Integer maximumDurationSeconds,
            Map<String, Map<String, BigDecimal>> modePrices
    ) {
        this(billingUnit, minimumDurationSeconds, maximumDurationSeconds, modePrices, null);
    }

    /**
     * 未配置参考素材数量上限的构造重载。
     *
     * @param billingUnit String 计费方式
     * @param minimumDurationSeconds Integer 最短可生成时长秒数
     * @param maximumDurationSeconds Integer 最长可生成时长秒数
     * @param modePrices Map<String, Map<String, BigDecimal>> 模式到分辨率单价表
     * @param referenceVideoInputPrices Map<String, BigDecimal> 全能参考模式下有视频输入时的分辨率单价表
     */
    public VideoBillingConfiguration(
            String billingUnit,
            Integer minimumDurationSeconds,
            Integer maximumDurationSeconds,
            Map<String, Map<String, BigDecimal>> modePrices,
            Map<String, BigDecimal> referenceVideoInputPrices
    ) {
        this(billingUnit, minimumDurationSeconds, maximumDurationSeconds, modePrices, referenceVideoInputPrices, null, null, null, null, null);
    }

    /**
     * 未配置最低预扣积分的构造重载。
     *
     * @param billingUnit String 计费方式
     * @param minimumDurationSeconds Integer 最短可生成时长秒数
     * @param maximumDurationSeconds Integer 最长可生成时长秒数
     * @param modePrices Map<String, Map<String, BigDecimal>> 模式到分辨率单价表
     * @param referenceVideoInputPrices Map<String, BigDecimal> 全能参考模式下有视频输入时的分辨率单价表
     * @param maximumReferenceImageCount Integer 非自定义模型最多参考图片数量
     * @param maximumReferenceVideoCount Integer 非自定义模型最多参考视频数量
     * @param maximumReferenceAudioCount Integer 非自定义模型最多参考音频数量
     * @param videoProtocol String NANA-API 视频请求协议
     */
    public VideoBillingConfiguration(
            String billingUnit,
            Integer minimumDurationSeconds,
            Integer maximumDurationSeconds,
            Map<String, Map<String, BigDecimal>> modePrices,
            Map<String, BigDecimal> referenceVideoInputPrices,
            Integer maximumReferenceImageCount,
            Integer maximumReferenceVideoCount,
            Integer maximumReferenceAudioCount,
            String videoProtocol
    ) {
        this(billingUnit, minimumDurationSeconds, maximumDurationSeconds, modePrices, referenceVideoInputPrices,
                maximumReferenceImageCount, maximumReferenceVideoCount, maximumReferenceAudioCount, videoProtocol, null);
    }

    /**
     * 判断是否启用了按 Token 计费。
     *
     * @return boolean true 表示按 Token 计费
     */
    public boolean isTokenBilling() {
        return "token".equalsIgnoreCase(billingUnit == null ? "" : billingUnit.trim());
    }

    /**
     * 返回实际生效的最长可生成时长秒数。
     * <p>
     * 未配置时默认返回 15 秒，配置为 -1 时表示不限制并返回 null。
     *
     * @return Integer 生效的最长可生成时长秒数，不限制时返回 null
     */
    public Integer effectiveMaximumDurationSeconds() {
        if (maximumDurationSeconds == null) {
            return DEFAULT_MAXIMUM_DURATION_SECONDS;
        }
        return maximumDurationSeconds == UNLIMITED_MAXIMUM_DURATION_SECONDS ? null : maximumDurationSeconds;
    }

    /**
     * 根据生成模式、分辨率以及是否包含视频参考输入解析生效的积分单价。
     * <p>
     * 全能参考模式且包含视频输入时优先读取 {@link #referenceVideoInputPrices}，未配置对应分辨率时回退到无视频输入价格。
     *
     * @param mode String 视频生成模式
     * @param resolution String 规范化后的分辨率标识
     * @param hasVideoReference boolean 是否包含视频参考输入
     * @return BigDecimal 生效的积分单价，未配置时返回 null
     */
    public BigDecimal resolveUnitPrice(String mode, String resolution, boolean hasVideoReference) {
        if (VideoGenerationMode.REFERENCE_TO_VIDEO.equals(mode)
                && hasVideoReference
                && referenceVideoInputPrices != null
                && referenceVideoInputPrices.containsKey(resolution)) {
            return referenceVideoInputPrices.get(resolution);
        }
        Map<String, BigDecimal> prices = modePrices == null ? null : modePrices.get(mode);
        return prices == null ? null : prices.get(resolution);
    }

    /**
     * 判断指定模式与分辨率在当前视频输入条件下是否配置了价格。
     *
     * @param mode String 视频生成模式
     * @param resolution String 规范化后的分辨率标识
     * @param hasVideoReference boolean 是否包含视频参考输入
     * @return boolean 是否已配置价格
     */
    public boolean hasPrice(String mode, String resolution, boolean hasVideoReference) {
        return resolveUnitPrice(mode, resolution, hasVideoReference) != null;
    }
}
