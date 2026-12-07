package com.novanovastudio.agent;

import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.TokenUsageSummary;
import java.math.BigDecimal;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 线程安全的文本模型 Token 与实际扣费累加器，用于单回合对话或批量任务全周期汇总。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 09:56
 */
public final class TokenUsageAccumulator {

    /** 累计输入 Token 数。 */
    private final AtomicLong inputTokens = new AtomicLong();

    /** 累计输出 Token 数。 */
    private final AtomicLong outputTokens = new AtomicLong();

    /** 累计缓存命中输入 Token 数。 */
    private final AtomicLong cachedTokens = new AtomicLong();

    /** 累计调用次数。 */
    private final AtomicInteger callCount = new AtomicInteger();

    /** 是否包含字符估算的调用。 */
    private final AtomicBoolean estimated = new AtomicBoolean(false);

    /** 累计实际扣费积分。 */
    private final AtomicReference<BigDecimal> consumedCredits = new AtomicReference<>(BigDecimal.ZERO);

    /**
     * 累加单次底层模型调用的 Token 消耗与实扣积分。
     *
     * @param input    long 输入 Token 数
     * @param output   long 输出 Token 数
     * @param cached   long 缓存命中输入 Token 数
     * @param isEstimated boolean 是否由字符估算
     * @param charged  BigDecimal 实际扣费积分
     */
    public void record(long input, long output, long cached, boolean isEstimated, BigDecimal charged) {
        inputTokens.addAndGet(Math.max(0L, input));
        outputTokens.addAndGet(Math.max(0L, output));
        cachedTokens.addAndGet(Math.max(0L, cached));
        callCount.incrementAndGet();
        if (isEstimated) {
            estimated.set(true);
        }
        if (charged != null && charged.compareTo(BigDecimal.ZERO) > 0) {
            consumedCredits.accumulateAndGet(charged, BigDecimal::add);
        }
    }

    /**
     * 获取当前累计实扣积分。
     *
     * @return BigDecimal 实扣积分（已按 6 位小数规范化）
     */
    public BigDecimal totalConsumedCredits() {
        return CreditAmounts.of(consumedCredits.get());
    }

    /**
     * 导出不可变汇总快照。
     *
     * @return TokenUsageSummary Token 与积分消耗汇总
     */
    public TokenUsageSummary snapshot() {
        long in = inputTokens.get();
        long out = outputTokens.get();
        long cached = cachedTokens.get();
        return new TokenUsageSummary(
                in,
                out,
                cached,
                in + out,
                callCount.get(),
                estimated.get(),
                totalConsumedCredits());
    }
}
