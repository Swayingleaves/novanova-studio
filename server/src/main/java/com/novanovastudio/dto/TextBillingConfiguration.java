package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import com.novanovastudio.common.CreditAmounts;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;

/**
 * 文本模型按 Token 计费及故事知识库切批容量可选配置。
 *
 * @param inputCreditsPerMillion       输入每百万 Token 积分单价（非负，最多六位小数；开启分时段计费时代表高峰时段单价）
 * @param outputCreditsPerMillion      输出每百万 Token 积分单价（非负，最多六位小数；开启分时段计费时代表高峰时段单价）
 * @param cachedInputCreditsPerMillion 缓存命中输入每百万 Token 积分单价，为空时默认同输入单价
 * @param cacheWriteCreditsPerMillion  缓存写入输入每百万 Token 积分单价，为空时表示无此计费项（按 0 积分计费）
 * @param storyBibleCapacity           可选的故事知识库分批分析容量覆写，为空时使用系统默认值
 * @param offPeakPricing               可选的高级分时段计费配置（默认关闭；开启后命中高峰星期与时段按基准单价，其余按空闲单价）
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:50
 */
public record TextBillingConfiguration(
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal inputCreditsPerMillion,
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal outputCreditsPerMillion,
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal cachedInputCreditsPerMillion,
        @JSONField(serializeUsing = CreditAmountWriter.class)
        BigDecimal cacheWriteCreditsPerMillion,
        StoryBibleDtos.QuickConfiguration storyBibleCapacity,
        OffPeakPricing offPeakPricing
) {

    /**
     * 兼容不包含缓存写入与分时段计费配置的四参数构造器。
     *
     * @param inputCreditsPerMillion       输入单价
     * @param outputCreditsPerMillion      输出单价
     * @param cachedInputCreditsPerMillion 缓存命中输入单价
     * @param storyBibleCapacity           故事知识库容量配置
     */
    public TextBillingConfiguration(
            BigDecimal inputCreditsPerMillion,
            BigDecimal outputCreditsPerMillion,
            BigDecimal cachedInputCreditsPerMillion,
            StoryBibleDtos.QuickConfiguration storyBibleCapacity
    ) {
        this(inputCreditsPerMillion, outputCreditsPerMillion, cachedInputCreditsPerMillion, null, storyBibleCapacity, null);
    }

    /**
     * 兼容不包含缓存写入单价的五参数构造器。
     *
     * @param inputCreditsPerMillion       输入单价
     * @param outputCreditsPerMillion      输出单价
     * @param cachedInputCreditsPerMillion 缓存命中输入单价
     * @param storyBibleCapacity           故事知识库容量配置
     * @param offPeakPricing               分时段计费配置
     */
    public TextBillingConfiguration(
            BigDecimal inputCreditsPerMillion,
            BigDecimal outputCreditsPerMillion,
            BigDecimal cachedInputCreditsPerMillion,
            StoryBibleDtos.QuickConfiguration storyBibleCapacity,
            OffPeakPricing offPeakPricing
    ) {
        this(inputCreditsPerMillion, outputCreditsPerMillion, cachedInputCreditsPerMillion, null, storyBibleCapacity, offPeakPricing);
    }

    /**
     * 当前计费时段类型。
     */
    public enum BillingPeriod {
        /** 未开启分时段，统一按标准单价计费。 */
        STANDARD,
        /** 命中高峰星期与时段，按高峰单价计费。 */
        PEAK,
        /** 未命中高峰时段，按空闲单价计费。 */
        OFF_PEAK
    }

    /**
     * 单日高峰时间段（左闭右开 {@code [start, end)}，24 小时制 {@code HH:mm}）。
     *
     * @param start 开始时间，合法范围 {@code 00:00} 至 {@code 23:59}
     * @param end   结束时间，合法范围 {@code 00:01} 至 {@code 24:00} 且晚于开始时间
     */
    public record PeakWindow(String start, String end) {

        /**
         * 解析严格 {@code HH:mm} 格式的时间为当日分钟数。
         *
         * @param value          时间文本
         * @param allowEndOfDay  是否允许 {@code 24:00}
         * @return int 当日分钟数（0..1440）
         */
        public static int parseMinutes(String value, boolean allowEndOfDay) {
            if (value == null) {
                throw new IllegalArgumentException("时间不能为空");
            }
            String trimmed = value.trim();
            if (trimmed.length() != 5 || trimmed.charAt(2) != ':') {
                throw new IllegalArgumentException("时间格式必须为 HH:mm: " + value);
            }
            int hour;
            int minute;
            try {
                hour = Integer.parseInt(trimmed.substring(0, 2));
                minute = Integer.parseInt(trimmed.substring(3, 5));
            } catch (NumberFormatException exception) {
                throw new IllegalArgumentException("时间格式必须为数字 HH:mm: " + value, exception);
            }
            if (hour < 0 || minute < 0 || minute > 59) {
                throw new IllegalArgumentException("时间数值超出范围: " + value);
            }
            if (hour == 24) {
                if (!allowEndOfDay || minute != 0) {
                    throw new IllegalArgumentException("24:00 仅支持作为结束时间: " + value);
                }
                return 24 * 60;
            }
            if (hour > 23) {
                throw new IllegalArgumentException("小时不能大于 23: " + value);
            }
            int total = hour * 60 + minute;
            if (allowEndOfDay && total <= 0) {
                throw new IllegalArgumentException("结束时间必须大于 00:00");
            }
            return total;
        }

        /**
         * 格式化分钟数为规范的 {@code HH:mm} 文本。
         *
         * @param totalMinutes 分钟数（0..1440）
         * @return String 规范时间字符串
         */
        public static String formatMinutes(int totalMinutes) {
            int hour = totalMinutes / 60;
            int minute = totalMinutes % 60;
            return String.format("%02d:%02d", hour, minute);
        }

        /**
         * 判断指定当日分钟数是否落入本高峰时间段（左闭右开）。
         *
         * @param minuteOfDay 当日分钟数（0..1439）
         * @return boolean 命中返回 true
         */
        public boolean containsMinute(int minuteOfDay) {
            try {
                int startMin = parseMinutes(start, false);
                int endMin = parseMinutes(end, true);
                return endMin > startMin && minuteOfDay >= startMin && minuteOfDay < endMin;
            } catch (IllegalArgumentException exception) {
                return false;
            }
        }
    }

    /**
     * 高级分时段计费配置（默认时区 {@code Asia/Shanghai}）。
     *
     * @param enabled                      是否启用分时段计费
     * @param timezone                     判定高峰与空闲的时区（默认 {@code Asia/Shanghai}）
     * @param peakDaysOfWeek               高峰星期列表（ISO-8601：1=周一 .. 7=周日）
     * @param peakWindows                  高峰时间段列表（左闭右开）
     * @param inputCreditsPerMillion       空闲时段输入每百万 Token 积分单价
     * @param outputCreditsPerMillion      空闲时段输出每百万 Token 积分单价
     * @param cachedInputCreditsPerMillion 空闲时段缓存命中输入每百万 Token 积分单价，为空时默认同空闲输入单价
     * @param cacheWriteCreditsPerMillion  空闲时段缓存写入输入每百万 Token 积分单价，为空时表示无此计费项（按 0 积分计费）
     */
    public record OffPeakPricing(
            Boolean enabled,
            String timezone,
            List<Integer> peakDaysOfWeek,
            List<PeakWindow> peakWindows,
            @JSONField(serializeUsing = CreditAmountWriter.class)
            BigDecimal inputCreditsPerMillion,
            @JSONField(serializeUsing = CreditAmountWriter.class)
            BigDecimal outputCreditsPerMillion,
            @JSONField(serializeUsing = CreditAmountWriter.class)
            BigDecimal cachedInputCreditsPerMillion,
            @JSONField(serializeUsing = CreditAmountWriter.class)
            BigDecimal cacheWriteCreditsPerMillion
    ) {
        /** 兼容不包含缓存写入单价的七参数构造器。 */
        public OffPeakPricing(
                Boolean enabled,
                String timezone,
                List<Integer> peakDaysOfWeek,
                List<PeakWindow> peakWindows,
                BigDecimal inputCreditsPerMillion,
                BigDecimal outputCreditsPerMillion,
                BigDecimal cachedInputCreditsPerMillion
        ) {
            this(enabled, timezone, peakDaysOfWeek, peakWindows,
                    inputCreditsPerMillion, outputCreditsPerMillion, cachedInputCreditsPerMillion, null);
        }
        /** 默认时区（北京时间）。 */
        public static final String DEFAULT_TIMEZONE = "Asia/Shanghai";

        /** 是否启用了分时段计费。 */
        public boolean isEnabled() {
            return Boolean.TRUE.equals(enabled);
        }

        /** 解析生效时区，缺省或非法时回退至 {@code Asia/Shanghai}。 */
        public ZoneId effectiveZoneId() {
            if (timezone == null || timezone.isBlank()) {
                return ZoneId.of(DEFAULT_TIMEZONE);
            }
            try {
                return ZoneId.of(timezone.trim());
            } catch (Exception exception) {
                return ZoneId.of(DEFAULT_TIMEZONE);
            }
        }

        /** 空闲时段有效输入单价。 */
        public BigDecimal effectiveInputRate() {
            return inputCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(inputCreditsPerMillion);
        }

        /** 空闲时段有效输出单价。 */
        public BigDecimal effectiveOutputRate() {
            return outputCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(outputCreditsPerMillion);
        }

        /** 空闲时段有效缓存命中输入单价，未配置时回退为空闲输入单价。 */
        public BigDecimal effectiveCachedInputRate() {
            return cachedInputCreditsPerMillion == null
                    ? effectiveInputRate()
                    : CreditAmounts.of(cachedInputCreditsPerMillion);
        }

        /** 空闲时段有效缓存写入单价，未配置时返回 0。 */
        public BigDecimal effectiveCacheWriteRate() {
            return cacheWriteCreditsPerMillion == null
                    ? BigDecimal.ZERO
                    : CreditAmounts.of(cacheWriteCreditsPerMillion);
        }

        /** 空闲时段是否存在任何大于 0 的计费单价。 */
        public boolean hasPositiveRate() {
            return effectiveInputRate().compareTo(BigDecimal.ZERO) > 0
                    || effectiveOutputRate().compareTo(BigDecimal.ZERO) > 0
                    || (cachedInputCreditsPerMillion != null
                    && CreditAmounts.of(cachedInputCreditsPerMillion).compareTo(BigDecimal.ZERO) > 0)
                    || effectiveCacheWriteRate().compareTo(BigDecimal.ZERO) > 0;
        }

        /**
         * 判断给定时刻是否命中高峰时段（按配置时区判断星期与时间段）。
         *
         * @param instant 待判定时刻
         * @return boolean 命中高峰返回 true，其余为空闲返回 false
         */
        public boolean isPeakAt(Instant instant) {
            if (!isEnabled() || peakDaysOfWeek == null || peakDaysOfWeek.isEmpty()
                    || peakWindows == null || peakWindows.isEmpty()) {
                return false;
            }
            Instant safeInstant = instant == null ? Instant.now() : instant;
            ZonedDateTime zoned = safeInstant.atZone(effectiveZoneId());
            int dayOfWeek = zoned.getDayOfWeek().getValue();
            if (!peakDaysOfWeek.contains(dayOfWeek)) {
                return false;
            }
            int minuteOfDay = zoned.getHour() * 60 + zoned.getMinute();
            for (PeakWindow window : peakWindows) {
                if (window != null && window.containsMinute(minuteOfDay)) {
                    return true;
                }
            }
            return false;
        }
    }

    /**
     * 按时刻解析后的生效计费单价结果。
     *
     * @param period          当前计费时段
     * @param inputRate       生效输入每百万 Token 积分单价
     * @param outputRate      生效输出每百万 Token 积分单价
     * @param cachedInputRate 生效缓存命中输入每百万 Token 积分单价
     * @param cacheWriteRate  生效缓存写入输入每百万 Token 积分单价
     */
    public record ResolvedRates(
            BillingPeriod period,
            BigDecimal inputRate,
            BigDecimal outputRate,
            BigDecimal cachedInputRate,
            BigDecimal cacheWriteRate
    ) {
        /** 兼容不包含缓存写入单价的四参数构造器。 */
        public ResolvedRates(
                BillingPeriod period,
                BigDecimal inputRate,
                BigDecimal outputRate,
                BigDecimal cachedInputRate
        ) {
            this(period, inputRate, outputRate, cachedInputRate, BigDecimal.ZERO);
        }

        /** 当前生效时段是否存在大于 0 的计费单价。 */
        public boolean hasPositiveRate() {
            return (inputRate != null && inputRate.compareTo(BigDecimal.ZERO) > 0)
                    || (outputRate != null && outputRate.compareTo(BigDecimal.ZERO) > 0)
                    || (cachedInputRate != null && cachedInputRate.compareTo(BigDecimal.ZERO) > 0)
                    || (cacheWriteRate != null && cacheWriteRate.compareTo(BigDecimal.ZERO) > 0);
        }
    }

    /**
     * 返回全零单价的默认免费配置。
     *
     * @return TextBillingConfiguration 免费配置
     */
    public static TextBillingConfiguration zero() {
        return new TextBillingConfiguration(BigDecimal.ZERO, BigDecimal.ZERO, null, null, null, null);
    }

    /**
     * 获取有效的输入每百万 Token 积分单价（基准/高峰）。
     *
     * @return BigDecimal 输入单价（非空，默认 0）
     */
    public BigDecimal effectiveInputRate() {
        return inputCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(inputCreditsPerMillion);
    }

    /**
     * 获取有效的输出每百万 Token 积分单价（基准/高峰）。
     *
     * @return BigDecimal 输出单价（非空，默认 0）
     */
    public BigDecimal effectiveOutputRate() {
        return outputCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(outputCreditsPerMillion);
    }

    /**
     * 获取有效的缓存命中输入每百万 Token 积分单价，未配置时回退输入单价。
     *
     * @return BigDecimal 缓存输入单价
     */
    public BigDecimal effectiveCachedInputRate() {
        return cachedInputCreditsPerMillion == null ? effectiveInputRate() : CreditAmounts.of(cachedInputCreditsPerMillion);
    }

    /**
     * 获取有效的缓存写入输入每百万 Token 积分单价，未配置时返回 0。
     *
     * @return BigDecimal 缓存写入单价
     */
    public BigDecimal effectiveCacheWriteRate() {
        return cacheWriteCreditsPerMillion == null ? BigDecimal.ZERO : CreditAmounts.of(cacheWriteCreditsPerMillion);
    }

    /**
     * 按指定时刻解析生效时段与单价。
     *
     * @param instant 待判定时刻，为空时使用当前系统时刻
     * @return ResolvedRates 生效时段与四项单价
     */
    public ResolvedRates resolveRatesAt(Instant instant) {
        if (offPeakPricing == null || !offPeakPricing.isEnabled()) {
            return new ResolvedRates(
                    BillingPeriod.STANDARD,
                    effectiveInputRate(),
                    effectiveOutputRate(),
                    effectiveCachedInputRate(),
                    effectiveCacheWriteRate());
        }
        if (offPeakPricing.isPeakAt(instant)) {
            return new ResolvedRates(
                    BillingPeriod.PEAK,
                    effectiveInputRate(),
                    effectiveOutputRate(),
                    effectiveCachedInputRate(),
                    effectiveCacheWriteRate());
        }
        return new ResolvedRates(
                BillingPeriod.OFF_PEAK,
                offPeakPricing.effectiveInputRate(),
                offPeakPricing.effectiveOutputRate(),
                offPeakPricing.effectiveCachedInputRate(),
                offPeakPricing.effectiveCacheWriteRate());
    }

    /**
     * 判断该文本模型在基准或空闲时段是否存在任何正数计费单价。
     *
     * @return boolean 任意单价大于 0 时返回 true
     */
    public boolean hasPositiveRate() {
        boolean basePositive = effectiveInputRate().compareTo(BigDecimal.ZERO) > 0
                || effectiveOutputRate().compareTo(BigDecimal.ZERO) > 0
                || (cachedInputCreditsPerMillion != null && CreditAmounts.of(cachedInputCreditsPerMillion).compareTo(BigDecimal.ZERO) > 0)
                || effectiveCacheWriteRate().compareTo(BigDecimal.ZERO) > 0;
        return basePositive || (offPeakPricing != null && offPeakPricing.isEnabled() && offPeakPricing.hasPositiveRate());
    }
}
