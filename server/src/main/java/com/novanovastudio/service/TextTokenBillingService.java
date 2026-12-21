package com.novanovastudio.service;

import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.TokenCostEstimate;
import com.novanovastudio.dto.TokenUsageSummary;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/**
 * 文本模型按 Token 实时计费服务：负责余额前置拦截、单价计算、实扣落账与流水记录。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:59
 */
@Service
@Slf4j
public class TextTokenBillingService {

    /** 百万 Token 基数。 */
    private static final BigDecimal ONE_MILLION = BigDecimal.valueOf(1_000_000L);

    /** 积分账本服务。 */
    private final CreditService creditService;

    /** 用于判定高峰/空闲时段的时钟（测试可注入固定时钟）。 */
    private final Clock clock;

    /**
     * Spring 注入默认系统时钟的构造器。
     *
     * @param creditService CreditService 积分账本服务
     */
    @Autowired
    public TextTokenBillingService(CreditService creditService) {
        this(creditService, Clock.systemDefaultZone());
    }

    /**
     * 支持注入指定时钟的构造器（主要用于单元测试）。
     *
     * @param creditService CreditService 积分账本服务
     * @param clock         Clock 时钟
     */
    TextTokenBillingService(CreditService creditService, Clock clock) {
        this.creditService = creditService;
        this.clock = clock == null ? Clock.systemDefaultZone() : clock;
    }

    /**
     * 判断文本模型在当前时刻是否存在正数 Token 计费单价。
     *
     * @param billing TextBillingConfiguration 模型 Token 计费配置
     * @return boolean 当前是否按 Token 实时收费
     */
    public boolean hasPositiveRateNow(TextBillingConfiguration billing) {
        return billing != null && billing.hasPositiveRateAt(clock.instant());
    }

    /**
     * 若模型在当前时段存在正数计费单价，则校验发起方钱包可用余额大于 0。
     *
     * @param userId        Long 用户 ID
     * @param modelConfigId String 模型配置 ID
     * @param billing       TextBillingConfiguration 模型 Token 计费配置
     * @param operationName String 业务名称
     * @return Mono&lt;Void&gt; 校验完成信号
     */
    public Mono<Void> requirePositiveBalance(Long userId, String modelConfigId,
                                             TextBillingConfiguration billing, String operationName) {
        if (billing == null || !billing.hasPositiveRateAt(clock.instant())) {
            return Mono.empty();
        }
        return creditService.requirePositiveBalance(userId, modelConfigId, operationName);
    }

    /**
     * 按当前时刻生效时段的输入（非缓存）、缓存命中输入与输出 Token 分别乘以每百万单价，保留 6 位小数。
     *
     * @param inputTokens  long 总输入 Token 数（含缓存命中）
     * @param outputTokens long 输出 Token 数
     * @param cachedTokens long 缓存命中输入 Token 数
     * @param billing      TextBillingConfiguration 模型计费配置
     * @return BigDecimal 理论应扣积分
     */
    public BigDecimal calculateCredits(long inputTokens, long outputTokens, long cachedTokens,
                                       TextBillingConfiguration billing) {
        return calculateCredits(inputTokens, outputTokens, cachedTokens, 0L, billing, clock.instant());
    }

    /**
     * 按当前时刻生效时段的输入（非缓存）、缓存命中输入、缓存写入输入与输出 Token 分别乘以每百万单价，保留 6 位小数。
     *
     * @param inputTokens      long 总输入 Token 数（含缓存命中与缓存写入）
     * @param outputTokens     long 输出 Token 数
     * @param cachedTokens     long 缓存命中输入 Token 数
     * @param cacheWriteTokens long 缓存写入输入 Token 数
     * @param billing          TextBillingConfiguration 模型计费配置
     * @return BigDecimal 理论应扣积分
     */
    public BigDecimal calculateCredits(long inputTokens, long outputTokens, long cachedTokens,
                                       long cacheWriteTokens, TextBillingConfiguration billing) {
        return calculateCredits(inputTokens, outputTokens, cachedTokens, cacheWriteTokens, billing, clock.instant());
    }

    /**
     * 按指定时刻生效时段的输入（非缓存）、缓存命中输入与输出 Token 分别乘以每百万单价，保留 6 位小数。
     *
     * @param inputTokens  long 总输入 Token 数（含缓存命中）
     * @param outputTokens long 输出 Token 数
     * @param cachedTokens long 缓存命中输入 Token 数
     * @param billing      TextBillingConfiguration 模型计费配置
     * @param at           Instant 计费时刻
     * @return BigDecimal 理论应扣积分
     */
    public BigDecimal calculateCredits(long inputTokens, long outputTokens, long cachedTokens,
                                       TextBillingConfiguration billing, Instant at) {
        return calculateCredits(inputTokens, outputTokens, cachedTokens, 0L, billing, at);
    }

    /**
     * 按指定时刻生效时段的输入（非缓存）、缓存命中输入、缓存写入输入与输出 Token 分别乘以每百万单价，保留 6 位小数。
     *
     * @param inputTokens      long 总输入 Token 数（含缓存命中与缓存写入）
     * @param outputTokens     long 输出 Token 数
     * @param cachedTokens     long 缓存命中输入 Token 数
     * @param cacheWriteTokens long 缓存写入输入 Token 数
     * @param billing          TextBillingConfiguration 模型计费配置
     * @param at               Instant 计费时刻
     * @return BigDecimal 理论应扣积分
     */
    public BigDecimal calculateCredits(long inputTokens, long outputTokens, long cachedTokens,
                                       long cacheWriteTokens, TextBillingConfiguration billing, Instant at) {
        if (billing == null) {
            return CreditAmounts.of(0);
        }
        long safeInput = Math.max(0L, inputTokens);
        TextBillingConfiguration.ResolvedRates rates = billing.resolveRatesAt(at, safeInput);
        if (!rates.hasPositiveRate()) {
            return CreditAmounts.of(0);
        }
        long safeOutput = Math.max(0L, outputTokens);
        long safeCached = Math.min(safeInput, Math.max(0L, cachedTokens));
        long safeCacheWrite = Math.min(safeInput - safeCached, Math.max(0L, cacheWriteTokens));
        long nonCachedInput = safeInput - safeCached - safeCacheWrite;

        BigDecimal inputCost = rates.inputRate().multiply(BigDecimal.valueOf(nonCachedInput));
        BigDecimal cachedCost = rates.cachedInputRate().multiply(BigDecimal.valueOf(safeCached));
        BigDecimal cacheWriteCost = (rates.cacheWriteRate() == null ? BigDecimal.ZERO : rates.cacheWriteRate())
                .multiply(BigDecimal.valueOf(safeCacheWrite));
        BigDecimal outputCost = rates.outputRate().multiply(BigDecimal.valueOf(safeOutput));
        BigDecimal total = inputCost.add(cachedCost).add(cacheWriteCost).add(outputCost)
                .divide(ONE_MILLION, CreditAmounts.SCALE, RoundingMode.HALF_UP);
        return CreditAmounts.of(total);
    }

    /**
     * 基于预估输入/输出 Token 上下限与当前生效模型单价计算预估积分消耗区间（假定无缓存命中，给出稳健上限）。
     *
     * @param minInputTokens  long 最小预估输入 Token 数
     * @param maxInputTokens  long 最大预估输入 Token 数
     * @param minOutputTokens long 最小预估输出 Token 数
     * @param maxOutputTokens long 最大预估输出 Token 数
     * @param billing         TextBillingConfiguration 模型计费配置
     * @return TokenCostEstimate 预估 Token 与积分区间
     */
    public TokenCostEstimate estimateRange(long minInputTokens, long maxInputTokens,
                                           long minOutputTokens, long maxOutputTokens,
                                           TextBillingConfiguration billing) {
        long minIn = Math.max(0L, minInputTokens);
        long maxIn = Math.max(minIn, maxInputTokens);
        long minOut = Math.max(0L, minOutputTokens);
        long maxOut = Math.max(minOut, maxOutputTokens);
        Instant now = clock.instant();
        BigDecimal minCredits = calculateCredits(minIn, minOut, 0L, billing, now);
        BigDecimal maxCredits = calculateCredits(maxIn, maxOut, 0L, billing, now);
        return new TokenCostEstimate(minIn, maxIn, minOut, maxOut, minCredits, maxCredits);
    }

    /**
     * 结算单次底层 LLM 调用消耗：按调用时刻生效时段实时扣费（允许欠费，后续充值抵扣），并更新累加器与业务回调。
     *
     * @param context       TokenBillingContext 计费上下文
     * @param modelConfigId String 模型配置 ID
     * @param modelName     String 真实模型名称
     * @param billing       TextBillingConfiguration 计费配置
     * @param inputTokens   long 输入 Token 数
     * @param outputTokens  long 输出 Token 数
     * @param cachedTokens  long 缓存命中输入 Token 数
     * @param estimated     boolean 是否由字符估算
     * @return Mono&lt;BigDecimal&gt; 本次实际扣减积分
     */
    public Mono<BigDecimal> settleCall(TokenBillingContext context, String modelConfigId, String modelName,
                                         TextBillingConfiguration billing, long inputTokens, long outputTokens,
                                         long cachedTokens, boolean estimated) {
        return settleCall(context, modelConfigId, modelName, billing,
                inputTokens, outputTokens, cachedTokens, 0L, estimated);
    }

    /**
     * 结算单次底层 LLM 调用消耗：按调用时刻生效时段实时扣费（允许欠费，后续充值抵扣），并更新累加器与业务回调。
     *
     * @param context          TokenBillingContext 计费上下文
     * @param modelConfigId    String 模型配置 ID
     * @param modelName        String 真实模型名称
     * @param billing          TextBillingConfiguration 计费配置
     * @param inputTokens      long 输入 Token 数
     * @param outputTokens     long 输出 Token 数
     * @param cachedTokens     long 缓存命中输入 Token 数
     * @param cacheWriteTokens long 缓存写入输入 Token 数
     * @param estimated        boolean 是否由字符估算
     * @return Mono&lt;BigDecimal&gt; 本次实际扣减积分
     */
    public Mono<BigDecimal> settleCall(TokenBillingContext context, String modelConfigId, String modelName,
                                         TextBillingConfiguration billing, long inputTokens, long outputTokens,
                                         long cachedTokens, long cacheWriteTokens, boolean estimated) {
        if (context == null || context.userId() == null) {
            return Mono.just(CreditAmounts.of(0));
        }
        long safeInput = Math.max(0L, inputTokens);
        long safeOutput = Math.max(0L, outputTokens);
        long safeCached = Math.min(safeInput, Math.max(0L, cachedTokens));
        long safeCacheWrite = Math.min(safeInput - safeCached, Math.max(0L, cacheWriteTokens));
        Instant now = clock.instant();
        TextBillingConfiguration.ResolvedRates rates = billing == null ? null : billing.resolveRatesAt(now, safeInput);
        TextBillingConfiguration.BillingPeriod period =
                rates == null ? TextBillingConfiguration.BillingPeriod.STANDARD : rates.period();
        Integer matchedMinInputTokens = rates == null ? null : rates.matchedMinInputTokens();
        BigDecimal billedCredits = calculateCredits(safeInput, safeOutput, safeCached, safeCacheWrite, billing, now);
        if (billedCredits.compareTo(BigDecimal.ZERO) <= 0) {
            recordMetrics(context, safeInput, safeOutput, safeCached, safeCacheWrite, estimated, BigDecimal.ZERO);
            log.info("文本模型Token统计(免费或零金额): userId={}, source={}, operation={}, model={}, period={}, tierThreshold={}, input={}, output={}, cached={}, cacheWrite={}, estimated={}",
                    context.userId(), context.generationSource(), context.operationName(), modelName, period,
                    matchedMinInputTokens, safeInput, safeOutput, safeCached, safeCacheWrite, estimated);
            return Mono.just(CreditAmounts.of(0));
        }
        TokenUsageSummary prev = context.accumulator() == null ? null : context.accumulator().ledgerSnapshot();
        long totalInput = (prev == null ? 0L : prev.inputTokens()) + safeInput;
        long totalOutput = (prev == null ? 0L : prev.outputTokens()) + safeOutput;
        long totalCached = (prev == null ? 0L : prev.cachedTokens()) + safeCached;
        long totalCacheWrite = (prev == null ? 0L : prev.cacheWriteTokens()) + safeCacheWrite;
        long totalCalls = (prev == null ? 0L : prev.callCount()) + 1L;
        boolean anyEstimated = (prev != null && prev.estimated()) || estimated;
        String reason = buildTransactionReason(
                context.operationName(), totalInput, totalOutput, totalCached, totalCacheWrite,
                anyEstimated, totalCalls, period, matchedMinInputTokens);
        String billingReference = (context.billingReference() != null && !context.billingReference().isBlank())
                ? context.billingReference()
                : ("token:" + UUID.randomUUID());
        return creditService.chargeTokenUsage(
                        context.userId(), modelConfigId, modelName, context.generationSource(),
                        reason, billingReference, billedCredits,
                        safeInput, safeOutput, safeCached, safeCacheWrite, estimated)
                .defaultIfEmpty(BigDecimal.ZERO)
                .doOnNext(actualCharged -> {
                    BigDecimal safeCharged = actualCharged == null ? BigDecimal.ZERO : CreditAmounts.of(actualCharged);
                    recordMetrics(context, safeInput, safeOutput, safeCached, safeCacheWrite, estimated, safeCharged);
                    if (safeCharged.compareTo(BigDecimal.ZERO) > 0 && context.onCharged() != null) {
                        context.onCharged().accept(safeCharged);
                    }
                    log.info("文本模型Token扣费完成: userId={}, source={}, operation={}, operationId={}, model={}, period={}, tierThreshold={}, input={}, output={}, cached={}, cacheWrite={}, estimated={}, billedCredits={}, actualCharged={}",
                            context.userId(), context.generationSource(), context.operationName(), context.operationId(),
                            modelName, period, matchedMinInputTokens, safeInput, safeOutput, safeCached, safeCacheWrite, estimated,
                            CreditAmounts.text(billedCredits), CreditAmounts.text(safeCharged));
                });
    }

    private void recordMetrics(TokenBillingContext context, long inputTokens, long outputTokens,
                               long cachedTokens, long cacheWriteTokens, boolean estimated, BigDecimal charged) {
        if (context.accumulator() != null) {
            context.accumulator().record(inputTokens, outputTokens, cachedTokens, cacheWriteTokens, estimated, charged);
        }
    }

    private String buildTransactionReason(String operationName, long inputTokens, long outputTokens,
                                          long cachedTokens, long cacheWriteTokens, boolean estimated, long callCount,
                                          TextBillingConfiguration.BillingPeriod period,
                                          Integer matchedMinInputTokens) {
        String name = (operationName == null || operationName.isBlank()) ? "文本模型调用" : operationName.trim();
        StringBuilder sb = new StringBuilder(name).append("（");
        if (callCount > 1) {
            sb.append("共 ").append(callCount).append(" 次调用，");
        }
        sb.append("输入 ")
                .append(inputTokens)
                .append(" / 输出 ")
                .append(outputTokens)
                .append(" tokens");
        if (cachedTokens > 0) {
            sb.append(" / 缓存 ").append(cachedTokens);
        }
        if (cacheWriteTokens > 0) {
            sb.append(" / 缓存写入 ").append(cacheWriteTokens);
        }
        if (estimated) {
            sb.append("，估算");
        }
        if (period == TextBillingConfiguration.BillingPeriod.PEAK) {
            sb.append("，高峰时段");
        } else if (period == TextBillingConfiguration.BillingPeriod.OFF_PEAK) {
            sb.append("，空闲时段");
        }
        if (matchedMinInputTokens != null && matchedMinInputTokens > 0) {
            sb.append("，>").append(TextBillingConfiguration.formatTokenThreshold(matchedMinInputTokens)).append(" 长上下文");
        }
        sb.append("）");
        return sb.toString();
    }
}
