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

    /** 可选父级累加器：子累加器记录单单元精确消耗的同时向父级汇总全任务累计指标。 */
    private final TokenUsageAccumulator parent;

    /** 构造无父级汇总的独立累加器。 */
    public TokenUsageAccumulator() {
        this(null);
    }

    /**
     * 构造绑定父级累加器的子累加器（单步调用同时计入本步与整批/整任务汇总）。
     *
     * @param parent TokenUsageAccumulator 可选父级累加器
     */
    public TokenUsageAccumulator(TokenUsageAccumulator parent) {
        this.parent = parent;
    }

    /** 累计输入 Token 数。 */
    private final AtomicLong inputTokens = new AtomicLong();

    /** 累计输出 Token 数。 */
    private final AtomicLong outputTokens = new AtomicLong();

    /** 累计缓存命中输入 Token 数。 */
    private final AtomicLong cachedTokens = new AtomicLong();

    /** 累计缓存写入输入 Token 数。 */
    private final AtomicLong cacheWriteTokens = new AtomicLong();

    /** 累计调用次数。 */
    private final AtomicInteger callCount = new AtomicInteger();

    /** 是否包含字符估算的调用。 */
    private final AtomicBoolean estimated = new AtomicBoolean(false);

    /** 累计实际扣费积分。 */
    private final AtomicReference<BigDecimal> consumedCredits = new AtomicReference<>(BigDecimal.ZERO);

    /**
     * 累加单次底层模型调用的 Token 消耗与实扣积分（兼容无缓存写入参数调用）。
     *
     * @param input       long 输入 Token 数
     * @param output      long 输出 Token 数
     * @param cached      long 缓存命中输入 Token 数
     * @param isEstimated boolean 是否由字符估算
     * @param charged     BigDecimal 实际扣费积分
     */
    public void record(long input, long output, long cached, boolean isEstimated, BigDecimal charged) {
        record(input, output, cached, 0L, isEstimated, charged);
    }

    /**
     * 累加单次底层模型调用的 Token 消耗与实扣积分。
     *
     * @param input       long 输入 Token 数
     * @param output      long 输出 Token 数
     * @param cached      long 缓存命中输入 Token 数
     * @param cacheWrite  long 缓存写入输入 Token 数
     * @param isEstimated boolean 是否由字符估算
     * @param charged     BigDecimal 实际扣费积分
     */
    public void record(long input, long output, long cached, long cacheWrite, boolean isEstimated, BigDecimal charged) {
        inputTokens.addAndGet(Math.max(0L, input));
        outputTokens.addAndGet(Math.max(0L, output));
        cachedTokens.addAndGet(Math.max(0L, cached));
        cacheWriteTokens.addAndGet(Math.max(0L, cacheWrite));
        callCount.incrementAndGet();
        if (isEstimated) {
            estimated.set(true);
        }
        if (charged != null && charged.compareTo(BigDecimal.ZERO) > 0) {
            consumedCredits.accumulateAndGet(charged, BigDecimal::add);
        }
        if (parent != null) {
            parent.record(input, output, cached, cacheWrite, isEstimated, charged);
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
        long cacheWrite = cacheWriteTokens.get();
        return new TokenUsageSummary(
                in,
                out,
                cached,
                cacheWrite,
                in + out,
                callCount.get(),
                estimated.get(),
                totalConsumedCredits());
    }

    /**
     * 导出用于积分账本合并流水的全局累加快照：若存在父级累加器则返回父级累计结果。
     *
     * @return TokenUsageSummary 全局或当前累加快照
     */
    public TokenUsageSummary ledgerSnapshot() {
        return parent != null ? parent.ledgerSnapshot() : snapshot();
    }
}
