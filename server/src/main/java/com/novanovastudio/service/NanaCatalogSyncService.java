package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AudioInputSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SensitiveDataCrypto;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ImageBillingConfiguration;
import com.novanovastudio.dto.NanaCatalogDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * NANA 官方中转站目录拉取、人民币积分换算、自动同步与下架保护服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-20 11:55
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class NanaCatalogSyncService {

    /** 官方渠道默认每 1 元换算积分数。 */
    public static final BigDecimal DEFAULT_CREDITS_PER_YUAN = new BigDecimal("10");
    /** 官方渠道默认加价倍率。 */
    public static final BigDecimal DEFAULT_PRICE_MULTIPLIER = BigDecimal.ONE;
    /** 官方渠道默认取整方式。 */
    public static final String DEFAULT_ROUNDING_MODE = "round";
    /** 官方渠道默认保留小数位。 */
    public static final int DEFAULT_ROUNDING_SCALE = 2;
    /** 官方渠道默认自动同步探测间隔（分钟）。 */
    public static final int DEFAULT_SYNC_INTERVAL_MINUTES = 5;

    /** 业务持久化仓储。 */
    private final PersistenceRepository repository;
    /** 外部 HTTP 客户端。 */
    private final AiHttpClient aiHttpClient;
    /** 服务配置（含敏感字段解密密钥）。 */
    private final NovanovaProperties properties;
    /** 任务执行调度器，用于同步更新模型后刷新并发队列配置。 */
    private final ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /**
     * 按渠道换算规则将人民币金额转换为积分（最多 6 位小数）。
     *
     * @param cnyAmount BigDecimal 人民币单价，null 或 <=0 返回 0
     * @param rule PricingRule 渠道换算规则
     * @return BigDecimal 换算后的非负积分单价
     */
    public static BigDecimal convertCnyToCredits(BigDecimal cnyAmount, NanaCatalogDtos.PricingRule rule) {
        if (cnyAmount == null || cnyAmount.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO;
        }
        BigDecimal creditsPerYuan = rule.creditsPerYuan() == null ? DEFAULT_CREDITS_PER_YUAN : rule.creditsPerYuan();
        BigDecimal multiplier = rule.priceMultiplier() == null ? DEFAULT_PRICE_MULTIPLIER : rule.priceMultiplier();
        if (creditsPerYuan.compareTo(BigDecimal.ZERO) <= 0 || multiplier.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO;
        }
        BigDecimal raw = cnyAmount.multiply(creditsPerYuan).multiply(multiplier);
        String mode = rule.roundingMode() == null ? DEFAULT_ROUNDING_MODE : rule.roundingMode().trim().toLowerCase(Locale.ROOT);
        int scale = Math.max(0, Math.min(6, rule.roundingScale()));
        BigDecimal rounded = switch (mode) {
            case "ceil" -> raw.setScale(scale, RoundingMode.CEILING);
            case "none" -> raw.setScale(6, RoundingMode.HALF_UP).stripTrailingZeros();
            default -> raw.setScale(scale, RoundingMode.HALF_UP);
        };
        if (rounded.compareTo(BigDecimal.ZERO) <= 0) {
            return BigDecimal.ZERO;
        }
        return CreditAmounts.of(rounded);
    }

    /**
     * 解析十进制字符串并换算为积分；空字符串或非法数字返回 null。
     *
     * @param raw String 人民币金额字符串
     * @param rule PricingRule 换算规则
     * @return BigDecimal 积分金额，可为 null
     */
    public static BigDecimal convertCnyStringToCredits(String raw, NanaCatalogDtos.PricingRule rule) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        try {
            return convertCnyToCredits(new BigDecimal(raw.trim()), rule);
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    /**
     * 从渠道记录提取积分换算规则。
     *
     * @param channel UserAiChannelRecord 渠道记录
     * @return PricingRule 换算规则
     */
    public static NanaCatalogDtos.PricingRule pricingRuleOf(PersistenceRecords.UserAiChannelRecord channel) {
        return new NanaCatalogDtos.PricingRule(
                channel.getCreditsPerYuan() == null ? DEFAULT_CREDITS_PER_YUAN : channel.getCreditsPerYuan(),
                channel.getPriceMultiplier() == null ? DEFAULT_PRICE_MULTIPLIER : channel.getPriceMultiplier(),
                StringUtils.hasText(channel.getPriceRoundingMode()) ? channel.getPriceRoundingMode() : DEFAULT_ROUNDING_MODE,
                channel.getPriceRoundingScale() == null ? DEFAULT_ROUNDING_SCALE : channel.getPriceRoundingScale()
        );
    }

    /**
     * 判断两个渠道记录的积分换算参数是否发生变化。
     *
     * @param before UserAiChannelRecord 变更前记录
     * @param after UserAiChannelRecord 变更后记录
     * @return boolean 任意换算参数变化返回 true
     */
    public static boolean pricingRuleChanged(
            PersistenceRecords.UserAiChannelRecord before,
            PersistenceRecords.UserAiChannelRecord after) {
        NanaCatalogDtos.PricingRule oldRule = pricingRuleOf(before);
        NanaCatalogDtos.PricingRule newRule = pricingRuleOf(after);
        return oldRule.creditsPerYuan().compareTo(newRule.creditsPerYuan()) != 0
                || oldRule.priceMultiplier().compareTo(newRule.priceMultiplier()) != 0
                || !Objects.equals(oldRule.roundingMode(), newRule.roundingMode())
                || oldRule.roundingScale() != newRule.roundingScale();
    }

    /**
     * 解析目录快照 JSON。
     *
     * @param snapshotJson String 目录快照 JSON 文本
     * @return CatalogResponse 目录对象，解析失败或为空返回 null
     */
    public static NanaCatalogDtos.CatalogResponse parseSnapshot(String snapshotJson) {
        if (!StringUtils.hasText(snapshotJson)) {
            return null;
        }
        try {
            return JSON.parseObject(snapshotJson, NanaCatalogDtos.CatalogResponse.class);
        } catch (Exception exception) {
            return null;
        }
    }

    /**
     * 将官方目录条目映射到主站模型配置记录，始终保护本地运营字段。
     *
     * @param record UserAiModelConfigRecord 目标模型记录
     * @param item CatalogModelItem 官方目录条目
     * @param rule PricingRule 渠道积分换算规则
     * @param isInitialCreate boolean 是否首次创建（首次创建时补全展示名、图标、描述）
     */
    public static void applyCatalogItemToRecord(
            PersistenceRecords.UserAiModelConfigRecord record,
            NanaCatalogDtos.CatalogModelItem item,
            NanaCatalogDtos.PricingRule rule,
            boolean isInitialCreate) {
        String modelType = StringUtils.hasText(item.modelType())
                ? item.modelType().trim().toLowerCase(Locale.ROOT)
                : record.getModelType();
        if (Set.of("video", "image", "text").contains(modelType)) {
            record.setModelType(modelType);
        }
        if (item.capabilities() != null && !item.capabilities().isEmpty()) {
            List<String> caps = new ArrayList<>(item.capabilities().stream()
                    .filter(StringUtils::hasText)
                    .map(String::trim)
                    .distinct()
                    .toList());
            if ("video".equals(record.getModelType())) {
                appendInferredVideoCapabilities(caps, item.video());
            }
            record.setCapabilities(JSON.toJSONString(caps));
        } else if ("video".equals(record.getModelType())) {
            List<String> caps = new ArrayList<>();
            if (StringUtils.hasText(record.getCapabilities())) {
                try {
                    List<String> existing = JSON.parseArray(record.getCapabilities(), String.class);
                    if (existing != null) {
                        for (String cap : existing) {
                            if (StringUtils.hasText(cap) && !caps.contains(cap.trim())) {
                                caps.add(cap.trim());
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
            }
            appendInferredVideoCapabilities(caps, item.video());
            if (!caps.isEmpty()) {
                record.setCapabilities(JSON.toJSONString(caps));
            }
        }

        // 展示文案仅在新建或当前为空时补全，保留管理员手工文案。
        if ((isInitialCreate || !StringUtils.hasText(record.getDisplayName()))
                && StringUtils.hasText(item.displayName())
                && !item.displayName().trim().equals(record.getModelName())) {
            record.setDisplayName(item.displayName().trim());
        }
        if ((isInitialCreate || !StringUtils.hasText(record.getModelIcon())) && StringUtils.hasText(item.icon())) {
            record.setModelIcon(item.icon().trim());
        }
        if ((isInitialCreate || !StringUtils.hasText(record.getDescription())) && StringUtils.hasText(item.description())) {
            record.setDescription(item.description().trim());
        }

        switch (record.getModelType()) {
            case "video" -> applyVideoPricing(record, item, rule);
            case "image" -> applyImagePricing(record, item, rule);
            case "text" -> applyTextPricing(record, item, rule);
            default -> {
            }
        }
    }

    private static void applyVideoPricing(
            PersistenceRecords.UserAiModelConfigRecord record,
            NanaCatalogDtos.CatalogModelItem item,
            NanaCatalogDtos.PricingRule rule) {
        NanaCatalogDtos.CatalogVideoPricing video = item.video();
        if (video == null) {
            return;
        }
        VideoBillingConfiguration existingConfig = null;
        if (StringUtils.hasText(record.getVideoBillingConfiguration())) {
            try {
                existingConfig = JSON.parseObject(record.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
            } catch (Exception ignored) {
            }
        }
        String billingUnit = normalizeVideoBillingUnit(video.billingUnit());
        Map<String, Map<String, BigDecimal>> modePrices = new LinkedHashMap<>();
        if (video.modePricesCny() != null) {
            for (Map.Entry<String, Map<String, String>> modeEntry : video.modePricesCny().entrySet()) {
                String modeKey = modeEntry.getKey() == null ? "" : modeEntry.getKey().trim();
                if (!StringUtils.hasText(modeKey)
                        || AudioInputSupport.CAPABILITY.equalsIgnoreCase(modeKey)
                        || modeEntry.getValue() == null) {
                    continue;
                }
                Map<String, BigDecimal> resMap = new LinkedHashMap<>();
                for (Map.Entry<String, String> resEntry : modeEntry.getValue().entrySet()) {
                    BigDecimal converted = convertCnyStringToCredits(resEntry.getValue(), rule);
                    if (converted != null && StringUtils.hasText(resEntry.getKey())) {
                        resMap.put(resEntry.getKey().trim(), converted);
                    }
                }
                if (!resMap.isEmpty()) {
                    modePrices.put(modeKey, resMap);
                }
            }
        }
        Map<String, BigDecimal> refVideoPrices = null;
        if (video.referenceVideoInputPricesCny() != null && !video.referenceVideoInputPricesCny().isEmpty()) {
            Map<String, BigDecimal> map = new LinkedHashMap<>();
            for (Map.Entry<String, String> entry : video.referenceVideoInputPricesCny().entrySet()) {
                BigDecimal converted = convertCnyStringToCredits(entry.getValue(), rule);
                if (converted != null && StringUtils.hasText(entry.getKey())) {
                    map.put(entry.getKey().trim(), converted);
                }
            }
            if (!map.isEmpty()) {
                refVideoPrices = map;
            }
        }
        // 上游某次未返回有效价格表时保留本地已有计费配置，避免误清空已有售价。
        if (modePrices.isEmpty() && existingConfig != null
                && existingConfig.modePrices() != null && !existingConfig.modePrices().isEmpty()) {
            for (Map.Entry<String, Map<String, BigDecimal>> entry : existingConfig.modePrices().entrySet()) {
                if (entry.getValue() != null && !entry.getValue().isEmpty()) {
                    modePrices.put(entry.getKey(), new LinkedHashMap<>(entry.getValue()));
                }
            }
            if (refVideoPrices == null && existingConfig.referenceVideoInputPrices() != null
                    && !existingConfig.referenceVideoInputPrices().isEmpty()) {
                refVideoPrices = new LinkedHashMap<>(existingConfig.referenceVideoInputPrices());
            }
            if (StringUtils.hasText(existingConfig.billingUnit())) {
                billingUnit = existingConfig.billingUnit().trim();
            }
        }
        String videoProtocol = StringUtils.hasText(item.videoProtocol())
                ? item.videoProtocol().trim().toLowerCase(Locale.ROOT)
                : VideoBillingConfiguration.VIDEO_PROTOCOL_OPENAI;
        if (!VideoBillingConfiguration.SUPPORTED_VIDEO_PROTOCOLS.contains(videoProtocol)) {
            videoProtocol = VideoBillingConfiguration.VIDEO_PROTOCOL_OPENAI;
        }
        Integer minDur = video.minDurationSeconds();
        Integer maxDur = video.maxDurationSeconds();
        if (maxDur != null && maxDur != VideoBillingConfiguration.UNLIMITED_MAXIMUM_DURATION_SECONDS && maxDur < 1) {
            maxDur = VideoBillingConfiguration.DEFAULT_MAXIMUM_DURATION_SECONDS;
        }
        if (minDur == null) {
            minDur = maxDur != null && maxDur > 0
                    ? Math.min(VideoBillingConfiguration.DEFAULT_MINIMUM_DURATION_SECONDS, maxDur)
                    : VideoBillingConfiguration.DEFAULT_MINIMUM_DURATION_SECONDS;
        } else if (minDur < 1) {
            minDur = 1;
        }
        if (maxDur == null) {
            maxDur = Math.max(VideoBillingConfiguration.DEFAULT_MAXIMUM_DURATION_SECONDS, minDur);
        } else if (maxDur > 0 && maxDur < minDur) {
            maxDur = minDur;
        }
        Integer maxRefImages = resolveEffectiveMaxRefImages(video);
        Integer maxRefVideos = resolveEffectiveMaxRefVideos(video);
        Integer maxRefAudios = resolveEffectiveMaxRefAudios(video);
        if (maxRefImages > 0 && !modePrices.containsKey(VideoGenerationMode.IMAGE_TO_VIDEO)) {
            Map<String, BigDecimal> fallback = modePrices.getOrDefault(
                    VideoGenerationMode.TEXT_TO_VIDEO,
                    modePrices.get(VideoGenerationMode.REFERENCE_TO_VIDEO));
            if (fallback != null && !fallback.isEmpty()) {
                modePrices.put(VideoGenerationMode.IMAGE_TO_VIDEO, new LinkedHashMap<>(fallback));
            }
        }
        if (maxRefVideos > 0 && !modePrices.containsKey(VideoGenerationMode.REFERENCE_TO_VIDEO)) {
            Map<String, BigDecimal> fallback = modePrices.getOrDefault(
                    VideoGenerationMode.IMAGE_TO_VIDEO,
                    modePrices.get(VideoGenerationMode.TEXT_TO_VIDEO));
            if (fallback != null && !fallback.isEmpty()) {
                modePrices.put(VideoGenerationMode.REFERENCE_TO_VIDEO, new LinkedHashMap<>(fallback));
            }
        }
        BigDecimal minPreCharge = convertCnyStringToCredits(video.minimumPreChargeCny(), rule);
        VideoBillingConfiguration config = new VideoBillingConfiguration(
                billingUnit,
                minDur,
                maxDur,
                modePrices,
                refVideoPrices,
                maxRefImages,
                maxRefVideos,
                maxRefAudios,
                videoProtocol,
                minPreCharge,
                StringUtils.hasText(video.motionCaptureBillingUnit()) ? video.motionCaptureBillingUnit().trim() : null
        );
        record.setVideoBillingConfiguration(JSON.toJSONString(config));
        record.setCreditUnit(billingUnit);
        record.setCreditCost(BigDecimal.ZERO);
    }

    private static void applyImagePricing(
            PersistenceRecords.UserAiModelConfigRecord record,
            NanaCatalogDtos.CatalogModelItem item,
            NanaCatalogDtos.PricingRule rule) {
        if (item.convertImageSizeToPixels() != null) {
            record.setConvertImageSizeToPixels(item.convertImageSizeToPixels());
        }
        NanaCatalogDtos.CatalogImagePricing image = item.image();
        if (image == null) {
            return;
        }
        String billingUnit = ImageBillingConfiguration.BILLING_UNIT_TOKEN.equalsIgnoreCase(image.billingUnit())
                ? ImageBillingConfiguration.BILLING_UNIT_TOKEN
                : ImageBillingConfiguration.BILLING_UNIT_GENERATION;
        Map<String, BigDecimal> resolutionPrices = null;
        if (image.resolutionPricesCny() != null && !image.resolutionPricesCny().isEmpty()) {
            Map<String, BigDecimal> map = new LinkedHashMap<>();
            for (Map.Entry<String, String> entry : image.resolutionPricesCny().entrySet()) {
                BigDecimal converted = convertCnyStringToCredits(entry.getValue(), rule);
                if (converted != null && StringUtils.hasText(entry.getKey())) {
                    map.put(entry.getKey().trim().toUpperCase(Locale.ROOT), converted);
                }
            }
            if (!map.isEmpty()) {
                resolutionPrices = map;
            }
        }
        BigDecimal inputCredits = convertCnyStringToCredits(image.inputCnyPerMillion(), rule);
        BigDecimal imageInputCredits = convertCnyStringToCredits(image.imageInputCnyPerMillion(), rule);
        BigDecimal outputCredits = convertCnyStringToCredits(image.outputCnyPerMillion(), rule);
        BigDecimal minPreCharge = convertCnyStringToCredits(image.minimumPreChargeCny(), rule);
        ImageBillingConfiguration config = new ImageBillingConfiguration(
                resolutionPrices,
                billingUnit,
                inputCredits,
                imageInputCredits,
                outputCredits,
                minPreCharge
        );
        record.setImageBillingConfiguration(JSON.toJSONString(config));
        record.setCreditUnit(billingUnit);
        BigDecimal baseUnitCost = convertCnyStringToCredits(image.unitPriceCny(), rule);
        if (baseUnitCost == null && resolutionPrices != null && !resolutionPrices.isEmpty()) {
            baseUnitCost = resolutionPrices.getOrDefault("1K", resolutionPrices.values().iterator().next());
        }
        record.setCreditCost(ImageBillingConfiguration.BILLING_UNIT_TOKEN.equals(billingUnit)
                ? BigDecimal.ZERO
                : (baseUnitCost == null ? BigDecimal.ZERO : baseUnitCost));
    }

    private static void applyTextPricing(
            PersistenceRecords.UserAiModelConfigRecord record,
            NanaCatalogDtos.CatalogModelItem item,
            NanaCatalogDtos.PricingRule rule) {
        NanaCatalogDtos.CatalogTextPricing text = item.text();
        if (text == null) {
            return;
        }
        // 保留管理员已配置的故事知识库切批容量覆盖。
        com.novanovastudio.dto.StoryBibleDtos.QuickConfiguration existingStoryBible = null;
        if (StringUtils.hasText(record.getTextBillingConfiguration())) {
            try {
                TextBillingConfiguration existing = JSON.parseObject(record.getTextBillingConfiguration(), TextBillingConfiguration.class);
                if (existing != null) {
                    existingStoryBible = existing.storyBibleCapacity();
                }
            } catch (Exception ignored) {
            }
        }
        BigDecimal inputRate = nonNullZero(convertCnyStringToCredits(text.inputCnyPerMillion(), rule));
        BigDecimal outputRate = nonNullZero(convertCnyStringToCredits(text.outputCnyPerMillion(), rule));
        BigDecimal cachedRate = convertCnyStringToCredits(text.cachedInputCnyPerMillion(), rule);
        BigDecimal cacheWriteRate = convertCnyStringToCredits(text.cacheWriteCnyPerMillion(), rule);

        TextBillingConfiguration.OffPeakPricing offPeakPricing = null;
        if (text.offPeakPricing() != null && Boolean.TRUE.equals(text.offPeakPricing().enabled())) {
            NanaCatalogDtos.CatalogOffPeakPricing op = text.offPeakPricing();
            List<TextBillingConfiguration.PeakWindow> windows = op.peakWindows() == null ? List.of()
                    : op.peakWindows().stream()
                    .filter(w -> w != null && StringUtils.hasText(w.start()) && StringUtils.hasText(w.end()))
                    .map(w -> new TextBillingConfiguration.PeakWindow(w.start().trim(), w.end().trim()))
                    .toList();
            offPeakPricing = new TextBillingConfiguration.OffPeakPricing(
                    true,
                    StringUtils.hasText(op.timezone()) ? op.timezone().trim() : TextBillingConfiguration.OffPeakPricing.DEFAULT_TIMEZONE,
                    op.peakDaysOfWeek() == null ? List.of() : op.peakDaysOfWeek(),
                    windows,
                    nonNullZero(convertCnyStringToCredits(op.inputCnyPerMillion(), rule)),
                    nonNullZero(convertCnyStringToCredits(op.outputCnyPerMillion(), rule)),
                    convertCnyStringToCredits(op.cachedInputCnyPerMillion(), rule),
                    convertCnyStringToCredits(op.cacheWriteCnyPerMillion(), rule)
            );
        }

        List<TextBillingConfiguration.InputLengthTier> tiers = null;
        if (text.inputLengthTiers() != null && !text.inputLengthTiers().isEmpty()) {
            List<TextBillingConfiguration.InputLengthTier> built = new ArrayList<>();
            for (NanaCatalogDtos.CatalogInputTier tier : text.inputLengthTiers()) {
                if (tier == null || tier.minInputTokens() == null || tier.minInputTokens() <= 0) {
                    continue;
                }
                built.add(new TextBillingConfiguration.InputLengthTier(
                        tier.minInputTokens(),
                        nonNullZero(convertCnyStringToCredits(tier.inputCnyPerMillion(), rule)),
                        nonNullZero(convertCnyStringToCredits(tier.outputCnyPerMillion(), rule)),
                        convertCnyStringToCredits(tier.cachedInputCnyPerMillion(), rule),
                        convertCnyStringToCredits(tier.cacheWriteCnyPerMillion(), rule),
                        convertCnyStringToCredits(tier.offPeakInputCnyPerMillion(), rule),
                        convertCnyStringToCredits(tier.offPeakOutputCnyPerMillion(), rule),
                        convertCnyStringToCredits(tier.offPeakCachedInputCnyPerMillion(), rule),
                        convertCnyStringToCredits(tier.offPeakCacheWriteCnyPerMillion(), rule)
                ));
            }
            if (!built.isEmpty()) {
                tiers = built;
            }
        }

        String textProtocol = TextBillingConfiguration.TEXT_PROTOCOL_RESPONSES.equalsIgnoreCase(item.textProtocol())
                ? TextBillingConfiguration.TEXT_PROTOCOL_RESPONSES
                : TextBillingConfiguration.TEXT_PROTOCOL_CHAT_COMPLETIONS;
        TextBillingConfiguration config = new TextBillingConfiguration(
                inputRate,
                outputRate,
                cachedRate,
                cacheWriteRate,
                existingStoryBible,
                offPeakPricing,
                text.maxContextWindowTokens(),
                tiers,
                textProtocol
        );
        record.setTextBillingConfiguration(JSON.toJSONString(config));
        record.setCreditUnit("token");
        record.setCreditCost(BigDecimal.ZERO);
    }

    private static String normalizeVideoBillingUnit(String raw) {
        if (!StringUtils.hasText(raw)) {
            return "generation";
        }
        return switch (raw.trim().toLowerCase(Locale.ROOT)) {
            case "second" -> "second";
            case "token" -> "token";
            default -> "generation";
        };
    }

    private static void appendInferredVideoCapabilities(
            List<String> caps, NanaCatalogDtos.CatalogVideoPricing video) {
        if (resolveEffectiveMaxRefImages(video) > 0 && !caps.contains(VideoGenerationMode.IMAGE_TO_VIDEO)) {
            caps.add(VideoGenerationMode.IMAGE_TO_VIDEO);
        }
        if (resolveEffectiveMaxRefVideos(video) > 0 && !caps.contains(VideoGenerationMode.REFERENCE_TO_VIDEO)) {
            caps.add(VideoGenerationMode.REFERENCE_TO_VIDEO);
        }
        if (resolveEffectiveMaxRefAudios(video) > 0 && !caps.contains(AudioInputSupport.CAPABILITY)) {
            caps.add(AudioInputSupport.CAPABILITY);
        }
    }

    private static int resolveEffectiveMaxRefImages(NanaCatalogDtos.CatalogVideoPricing video) {
        if (video == null || video.maxReferenceImageCount() == null) {
            return VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_IMAGE_COUNT;
        }
        return Math.max(0, video.maxReferenceImageCount());
    }

    private static int resolveEffectiveMaxRefVideos(NanaCatalogDtos.CatalogVideoPricing video) {
        if (video == null || video.maxReferenceVideoCount() == null) {
            return VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_VIDEO_COUNT;
        }
        return Math.max(0, video.maxReferenceVideoCount());
    }

    private static int resolveEffectiveMaxRefAudios(NanaCatalogDtos.CatalogVideoPricing video) {
        if (video == null || video.maxReferenceAudioCount() == null) {
            return VideoBillingConfiguration.DEFAULT_MAXIMUM_REFERENCE_AUDIO_COUNT;
        }
        return Math.max(0, video.maxReferenceAudioCount());
    }

    private static BigDecimal nonNullZero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    /**
     * 拉取并同步指定官方渠道的目录与模型价格。
     * <p>
     * 远程异常、超时、401/403 或 5xx 时严格保留旧快照与已有模型配置，仅记录失败状态与原因。
     *
     * @param channelId String 官方渠道ID
     * @param manualTrigger boolean 是否管理员手动触发（手动触发会忽略 autoSyncEnabled=false 开关直接应用更新）
     * @return Mono<SyncOfficialChannelResponse> 同步统计结果
     */
    public Mono<PersistenceDtos.SyncOfficialChannelResponse> syncChannel(String channelId, boolean manualTrigger) {
        return repository.getPlatformAiChannel(channelId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "未找到对应渠道")))
                .flatMap(channel -> {
                    if (!"nana".equalsIgnoreCase(channel.getApiFormat())) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "仅官方（nana）渠道支持目录自动同步"));
                    }
                    if (!StringUtils.hasText(channel.getBaseUrl()) || !StringUtils.hasText(channel.getApiKeyEncrypted())) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "渠道地址或密钥为空，无法同步"));
                    }
                    return Mono.fromCallable(() -> SensitiveDataCrypto.decrypt(
                                    channel.getApiKeyEncrypted(), properties.getApp().getSecretKey()))
                            .subscribeOn(Schedulers.boundedElastic())
                            .flatMap(apiKey -> aiHttpClient.fetchNanaCatalog(channel.getBaseUrl(), apiKey, manualTrigger ? null : channel.getCatalogVersion()))
                            .flatMap(catalog -> handleCatalogResponse(channel, catalog, manualTrigger))
                            .onErrorResume(error -> {
                                String errorMsg = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
                                if (error instanceof BusinessException) {
                                    log.warn("同步官方渠道目录失败，保留本地旧快照: channelId={}, error={}", channelId, errorMsg);
                                } else {
                                    log.error("同步官方渠道目录失败，保留本地旧快照: channelId={}, error={}", channelId, errorMsg, error);
                                }
                                channel.setLastSyncStatus("failed");
                                channel.setLastSyncError(errorMsg);
                                return repository.updateChannelSyncState(channel)
                                        .thenReturn(new PersistenceDtos.SyncOfficialChannelResponse(
                                                channel.getChannelId(),
                                                channel.getCatalogVersion(),
                                                channel.getPendingCatalogVersion(),
                                                false,
                                                0,
                                                0,
                                                0,
                                                0,
                                                "failed",
                                                errorMsg
                                        ));
                            });
                });
    }

    @Transactional
    protected Mono<PersistenceDtos.SyncOfficialChannelResponse> handleCatalogResponse(
            PersistenceRecords.UserAiChannelRecord channel,
            NanaCatalogDtos.CatalogResponse catalog,
            boolean manualTrigger) {
        OffsetDateTime now = OffsetDateTime.now();
        if (Boolean.TRUE.equals(catalog.unchanged())) {
            channel.setLastSyncedAt(now);
            channel.setLastSyncStatus("success");
            channel.setLastSyncError(null);
            return repository.updateChannelSyncState(channel)
                    .thenReturn(new PersistenceDtos.SyncOfficialChannelResponse(
                            channel.getChannelId(),
                            channel.getCatalogVersion(),
                            channel.getPendingCatalogVersion(),
                            false,
                            0,
                            0,
                            0,
                            0,
                            "success",
                            null
                    ));
        }

        String newVersion = catalog.catalogVersion();
        // 自动探测且渠道关闭了自动同步开关：仅记录 pending 版本号，等待管理员手动确认。
        if (!manualTrigger && Boolean.FALSE.equals(channel.getAutoSyncEnabled())) {
            channel.setPendingCatalogVersion(newVersion);
            channel.setLastSyncedAt(now);
            channel.setLastSyncStatus("success");
            channel.setLastSyncError(null);
            return repository.updateChannelSyncState(channel)
                    .thenReturn(new PersistenceDtos.SyncOfficialChannelResponse(
                            channel.getChannelId(),
                            channel.getCatalogVersion(),
                            newVersion,
                            false,
                            catalog.data() == null ? 0 : catalog.data().size(),
                            0,
                            0,
                            0,
                            "success",
                            null
                    ));
        }

        List<NanaCatalogDtos.CatalogModelItem> items = catalog.data() == null ? List.of() : catalog.data();
        TreeSet<String> models = new TreeSet<>();
        Map<String, List<String>> modelGroups = new LinkedHashMap<>();
        Map<String, NanaCatalogDtos.CatalogModelItem> itemById = new LinkedHashMap<>();
        for (NanaCatalogDtos.CatalogModelItem item : items) {
            if (item == null || !StringUtils.hasText(item.id())) {
                continue;
            }
            String id = item.id().trim();
            models.add(id);
            itemById.put(id, item);
            if (item.groups() != null && !item.groups().isEmpty()) {
                modelGroups.put(id, item.groups().stream()
                        .filter(StringUtils::hasText)
                        .map(String::trim)
                        .distinct()
                        .toList());
            }
        }
        channel.setModels(JSON.toJSONString(new ArrayList<>(models)));
        channel.setModelGroups(JSON.toJSONString(modelGroups));
        channel.setCatalogVersion(newVersion);
        channel.setPendingCatalogVersion(null);
        channel.setCatalogSnapshot(JSON.toJSONString(catalog));
        channel.setLastSyncedAt(now);
        channel.setLastSyncStatus("success");
        channel.setLastSyncError(null);

        NanaCatalogDtos.PricingRule rule = pricingRuleOf(channel);
        return repository.updateChannelSyncState(channel)
                .then(applyCatalogItemsToChannelModels(channel.getChannelId(), itemById, rule, now))
                .map(stats -> {
                    log.info("同步官方渠道目录完成: channelId={}, version={}, models={}, updated={}, disabled={}, alerts={}",
                            channel.getChannelId(), newVersion, models.size(), stats[0], stats[1], stats[2]);
                    return new PersistenceDtos.SyncOfficialChannelResponse(
                            channel.getChannelId(),
                            newVersion,
                            null,
                            true,
                            models.size(),
                            stats[0],
                            stats[1],
                            stats[2],
                            "success",
                            null
                    );
                });
    }

    /**
     * 修改官方渠道的积分换算参数后，直接基于本地目录快照重算所有跟随模型。
     *
     * @param channel UserAiChannelRecord 已更新换算参数的渠道记录
     * @return Mono<Integer> 重算并更新的模型数量
     */
    @Transactional
    public Mono<Integer> recalculateChannelModelsFromSnapshot(PersistenceRecords.UserAiChannelRecord channel) {
        NanaCatalogDtos.CatalogResponse catalog = parseSnapshot(channel.getCatalogSnapshot());
        if (catalog == null || catalog.data() == null || catalog.data().isEmpty()) {
            return Mono.just(0);
        }
        Map<String, NanaCatalogDtos.CatalogModelItem> itemById = new LinkedHashMap<>();
        for (NanaCatalogDtos.CatalogModelItem item : catalog.data()) {
            if (item != null && StringUtils.hasText(item.id())) {
                itemById.put(item.id().trim(), item);
            }
        }
        return applyCatalogItemsToChannelModels(channel.getChannelId(), itemById, pricingRuleOf(channel), OffsetDateTime.now())
                .map(stats -> stats[0]);
    }

    /**
     * 将目录条目批量应用到指定渠道的关联模型（严格按 model_config_id 主键更新）。
     *
     * @return int[]{updatedModels, disabledModels, alertModels}
     */
    private Mono<int[]> applyCatalogItemsToChannelModels(
            String channelId,
            Map<String, NanaCatalogDtos.CatalogModelItem> itemById,
            NanaCatalogDtos.PricingRule rule,
            OffsetDateTime now) {
        return repository.listPlatformAiModelConfigsByChannel(channelId)
                .collectList()
                .flatMap(records -> {
                    int[] stats = new int[3];
                    List<PersistenceRecords.UserAiModelConfigRecord> toUpdate = new ArrayList<>();
                    for (PersistenceRecords.UserAiModelConfigRecord record : records) {
                        NanaCatalogDtos.CatalogModelItem item = itemById.get(record.getModelName());
                        boolean follow = Boolean.TRUE.equals(record.getFollowOfficialSync());
                        boolean isDefault = Boolean.TRUE.equals(record.getDefaultModel());
                        String prevStatus = record.getOfficialSyncStatus();

                        if (item == null) {
                            record.setOfficialSyncStatus("removed");
                            if (!isDefault && !Boolean.FALSE.equals(record.getEnabled())) {
                                record.setEnabled(false);
                                stats[1]++;
                            } else if (isDefault) {
                                stats[2]++;
                            }
                            toUpdate.add(record);
                            continue;
                        }

                        String serviceStatus = item.serviceStatus() == null ? "normal" : item.serviceStatus().trim().toLowerCase(Locale.ROOT);
                        if (!"normal".equals(serviceStatus)) {
                            record.setOfficialSyncStatus("unavailable");
                            if (!isDefault && !Boolean.FALSE.equals(record.getEnabled())) {
                                record.setEnabled(false);
                                stats[1]++;
                            } else if (isDefault) {
                                stats[2]++;
                            }
                            toUpdate.add(record);
                            continue;
                        }

                        if (follow) {
                            applyCatalogItemToRecord(record, item, rule, false);
                            record.setOfficialSyncStatus("synced");
                            record.setOfficialSyncedAt(now);
                            stats[0]++;
                            toUpdate.add(record);
                        } else if ("removed".equals(prevStatus) || "unavailable".equals(prevStatus)) {
                            record.setOfficialSyncStatus("manual");
                            toUpdate.add(record);
                        }
                    }
                    return Flux.fromIterable(toUpdate)
                            .concatMap(record -> repository.updatePlatformAiModelConfig(record)
                                    .then(isQueueType(record.getModelType())
                                            ? modelTaskExecutionDispatcher.refresh(record.getModelConfigId())
                                            : Mono.empty()))
                            .then(Mono.just(stats));
                });
    }

    /**
     * 批量开启或关闭官方渠道模型的「跟随官方更新」开关；开启时立即按最新快照同步配置。
     *
     * @param modelConfigIds List<String> 目标模型配置ID列表（优先）
     * @param channelId String 目标官方渠道ID（未传 modelConfigIds 时按渠道批量处理）
     * @param follow boolean true 开启跟随并立即同步，false 关闭跟随改为手动锁定
     * @return Mono<List<UserAiModelConfigRecord>> 实际更新后的模型记录列表
     */
    public Mono<List<PersistenceRecords.UserAiModelConfigRecord>> setOfficialFollow(
            List<String> modelConfigIds, String channelId, boolean follow) {
        Mono<List<PersistenceRecords.UserAiModelConfigRecord>> targetsMono;
        if (modelConfigIds != null && !modelConfigIds.isEmpty()) {
            List<String> distinctIds = modelConfigIds.stream()
                    .filter(StringUtils::hasText)
                    .map(String::trim)
                    .distinct()
                    .toList();
            targetsMono = Flux.fromIterable(distinctIds)
                    .concatMap(repository::getPlatformAiModelConfig)
                    .collectList();
        } else if (StringUtils.hasText(channelId)) {
            targetsMono = repository.listPlatformAiModelConfigsByChannel(channelId.trim()).collectList();
        } else {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "请指定模型或渠道"));
        }

        return targetsMono.flatMap(targets -> {
            if (targets.isEmpty()) {
                return Mono.just(List.of());
            }
            if (!follow) {
                return Flux.fromIterable(targets)
                        .concatMap(record -> {
                            record.setFollowOfficialSync(false);
                            record.setOfficialSyncStatus("manual");
                            return repository.updatePlatformAiModelConfig(record).thenReturn(record);
                        })
                        .collectList();
            }
            OffsetDateTime now = OffsetDateTime.now();
            // 按所属渠道分组，只处理 api_format = nana 的官方模型，缺失快照时先拉取一次。
            Map<String, List<PersistenceRecords.UserAiModelConfigRecord>> byChannel = new LinkedHashMap<>();
            for (PersistenceRecords.UserAiModelConfigRecord record : targets) {
                byChannel.computeIfAbsent(record.getChannelId(), key -> new ArrayList<>()).add(record);
            }
            return Flux.fromIterable(byChannel.entrySet())
                    .concatMap(entry -> repository.getPlatformAiChannel(entry.getKey())
                            .filter(channel -> "nana".equalsIgnoreCase(channel.getApiFormat()))
                            .flatMapMany(channel -> ensureCatalogSnapshot(channel)
                                    .flatMapMany(readyChannel -> {
                                        NanaCatalogDtos.CatalogResponse catalog = parseSnapshot(readyChannel.getCatalogSnapshot());
                                        Map<String, NanaCatalogDtos.CatalogModelItem> itemById = new LinkedHashMap<>();
                                        if (catalog != null && catalog.data() != null) {
                                            for (NanaCatalogDtos.CatalogModelItem item : catalog.data()) {
                                                if (item != null && StringUtils.hasText(item.id())) {
                                                    itemById.put(item.id().trim(), item);
                                                }
                                            }
                                        }
                                        NanaCatalogDtos.PricingRule rule = pricingRuleOf(readyChannel);
                                        return Flux.fromIterable(entry.getValue())
                                                .concatMap(record -> {
                                                    record.setFollowOfficialSync(true);
                                                    NanaCatalogDtos.CatalogModelItem item = itemById.get(record.getModelName());
                                                    if (item == null) {
                                                        record.setOfficialSyncStatus("removed");
                                                        if (!Boolean.TRUE.equals(record.getDefaultModel())) {
                                                            record.setEnabled(false);
                                                        }
                                                    } else {
                                                        String serviceStatus = item.serviceStatus() == null
                                                                ? "normal" : item.serviceStatus().trim().toLowerCase(Locale.ROOT);
                                                        if (!"normal".equals(serviceStatus)) {
                                                            record.setOfficialSyncStatus("unavailable");
                                                            if (!Boolean.TRUE.equals(record.getDefaultModel())) {
                                                                record.setEnabled(false);
                                                            }
                                                        } else {
                                                            applyCatalogItemToRecord(record, item, rule, false);
                                                            record.setOfficialSyncStatus("synced");
                                                            record.setOfficialSyncedAt(now);
                                                        }
                                                    }
                                                    return repository.updatePlatformAiModelConfig(record)
                                                            .then(isQueueType(record.getModelType())
                                                                    ? modelTaskExecutionDispatcher.refresh(record.getModelConfigId())
                                                                    : Mono.empty())
                                                            .thenReturn(record);
                                                });
                                    })))
                    .collectList();
        });
    }

    private Mono<PersistenceRecords.UserAiChannelRecord> ensureCatalogSnapshot(PersistenceRecords.UserAiChannelRecord channel) {
        if (StringUtils.hasText(channel.getCatalogSnapshot())) {
            return Mono.just(channel);
        }
        return syncChannel(channel.getChannelId(), true)
                .flatMap(ignored -> repository.getPlatformAiChannel(channel.getChannelId()));
    }

    private static boolean isQueueType(String modelType) {
        return "image".equals(modelType) || "video".equals(modelType) || "audio".equals(modelType);
    }
}
