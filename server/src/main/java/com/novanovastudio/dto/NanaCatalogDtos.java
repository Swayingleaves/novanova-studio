package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * NANA 官方中转站 `/v1/nana/catalog` 目录与价格同步 DTO 集合。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-20 11:50
 */
public final class NanaCatalogDtos {

    /**
     * 禁止实例化。
     */
    private NanaCatalogDtos() {
    }

    /**
     * `/v1/nana/catalog` 接口完整响应。
     */
    public record CatalogResponse(
            Boolean success,
            Boolean unchanged,
            @JSONField(name = "catalog_version") String catalogVersion,
            String currency,
            @JSONField(name = "usd_to_cny_rate") String usdToCnyRate,
            @JSONField(name = "generated_at") Long generatedAt,
            List<CatalogModelItem> data
    ) {
    }

    /**
     * 单个官方目录模型条目。
     */
    public record CatalogModelItem(
            String id,
            @JSONField(name = "display_name") String displayName,
            String description,
            String icon,
            @JSONField(name = "model_type") String modelType,
            @JSONField(name = "service_status") String serviceStatus,
            List<String> groups,
            @JSONField(name = "effective_group") String effectiveGroup,
            @JSONField(name = "group_ratio") String groupRatio,
            List<String> capabilities,
            @JSONField(name = "video_protocol") String videoProtocol,
            @JSONField(name = "text_protocol") String textProtocol,
            @JSONField(name = "convert_image_size_to_pixels") Boolean convertImageSizeToPixels,
            CatalogVideoPricing video,
            CatalogImagePricing image,
            CatalogTextPricing text
    ) {
    }

    /**
     * 视频模型计费参数与人民币单价表。
     */
    public record CatalogVideoPricing(
            @JSONField(name = "billing_unit") String billingUnit,
            @JSONField(name = "min_duration_seconds") Integer minDurationSeconds,
            @JSONField(name = "max_duration_seconds") Integer maxDurationSeconds,
            @JSONField(name = "max_reference_image_count") Integer maxReferenceImageCount,
            @JSONField(name = "max_reference_video_count") Integer maxReferenceVideoCount,
            @JSONField(name = "max_reference_audio_count") Integer maxReferenceAudioCount,
            @JSONField(name = "motion_capture_billing_unit") String motionCaptureBillingUnit,
            @JSONField(name = "minimum_pre_charge_cny") String minimumPreChargeCny,
            @JSONField(name = "mode_prices_cny") Map<String, Map<String, String>> modePricesCny,
            @JSONField(name = "reference_video_input_prices_cny") Map<String, String> referenceVideoInputPricesCny
    ) {
    }

    /**
     * 图片模型计费参数与人民币单价表。
     */
    public record CatalogImagePricing(
            @JSONField(name = "billing_unit") String billingUnit,
            @JSONField(name = "unit_price_cny") String unitPriceCny,
            @JSONField(name = "resolution_prices_cny") Map<String, String> resolutionPricesCny,
            @JSONField(name = "input_cny_per_million") String inputCnyPerMillion,
            @JSONField(name = "image_input_cny_per_million") String imageInputCnyPerMillion,
            @JSONField(name = "output_cny_per_million") String outputCnyPerMillion,
            @JSONField(name = "minimum_pre_charge_cny") String minimumPreChargeCny
    ) {
    }

    /**
     * 文本模型计费单价、分时段与长上下文阶梯。
     */
    public record CatalogTextPricing(
            @JSONField(name = "input_cny_per_million") String inputCnyPerMillion,
            @JSONField(name = "output_cny_per_million") String outputCnyPerMillion,
            @JSONField(name = "cached_input_cny_per_million") String cachedInputCnyPerMillion,
            @JSONField(name = "cache_write_cny_per_million") String cacheWriteCnyPerMillion,
            @JSONField(name = "max_context_window_tokens") Integer maxContextWindowTokens,
            @JSONField(name = "off_peak_pricing") CatalogOffPeakPricing offPeakPricing,
            @JSONField(name = "input_length_tiers") List<CatalogInputTier> inputLengthTiers
    ) {
    }

    /**
     * 文本模型分时段高峰窗口。
     */
    public record CatalogPeakWindow(String start, String end) {
    }

    /**
     * 文本模型分时段人民币计费配置。
     */
    public record CatalogOffPeakPricing(
            Boolean enabled,
            String timezone,
            @JSONField(name = "peak_days_of_week") List<Integer> peakDaysOfWeek,
            @JSONField(name = "peak_windows") List<CatalogPeakWindow> peakWindows,
            @JSONField(name = "input_cny_per_million") String inputCnyPerMillion,
            @JSONField(name = "output_cny_per_million") String outputCnyPerMillion,
            @JSONField(name = "cached_input_cny_per_million") String cachedInputCnyPerMillion,
            @JSONField(name = "cache_write_cny_per_million") String cacheWriteCnyPerMillion
    ) {
    }

    /**
     * 文本模型输入长度阶梯人民币单价。
     */
    public record CatalogInputTier(
            @JSONField(name = "min_input_tokens") Integer minInputTokens,
            @JSONField(name = "input_cny_per_million") String inputCnyPerMillion,
            @JSONField(name = "output_cny_per_million") String outputCnyPerMillion,
            @JSONField(name = "cached_input_cny_per_million") String cachedInputCnyPerMillion,
            @JSONField(name = "cache_write_cny_per_million") String cacheWriteCnyPerMillion,
            @JSONField(name = "off_peak_input_cny_per_million") String offPeakInputCnyPerMillion,
            @JSONField(name = "off_peak_output_cny_per_million") String offPeakOutputCnyPerMillion,
            @JSONField(name = "off_peak_cached_input_cny_per_million") String offPeakCachedInputCnyPerMillion,
            @JSONField(name = "off_peak_cache_write_cny_per_million") String offPeakCacheWriteCnyPerMillion
    ) {
    }

    /**
     * 渠道积分换算规则。
     */
    public record PricingRule(
            BigDecimal creditsPerYuan,
            BigDecimal priceMultiplier,
            String roundingMode,
            int roundingScale
    ) {
    }
}
