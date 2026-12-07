package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.TokenUsageSummary;
import java.math.BigDecimal;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 文本模型按 Token 实时计费服务单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 10:25
 */
class TextTokenBillingServiceTest {

    private CreditService creditService;
    private TextTokenBillingService billingService;

    @BeforeEach
    void setUp() {
        creditService = mock(CreditService.class);
        billingService = new TextTokenBillingService(creditService);
    }

    @Test
    void shouldBypassPositiveBalanceCheckWhenRatesAreZero() {
        StepVerifier.create(billingService.requirePositiveBalance(1L, "cfg-1", TextBillingConfiguration.zero(), "剧本对话"))
                .verifyComplete();
        verify(creditService, never()).requirePositiveBalance(anyLong(), anyString(), anyString());

        TextBillingConfiguration paid = new TextBillingConfiguration(BigDecimal.TEN, BigDecimal.valueOf(20), null, null);
        when(creditService.requirePositiveBalance(1L, "cfg-1", "剧本对话")).thenReturn(Mono.empty());
        StepVerifier.create(billingService.requirePositiveBalance(1L, "cfg-1", paid, "剧本对话"))
                .verifyComplete();
        verify(creditService).requirePositiveBalance(1L, "cfg-1", "剧本对话");
    }

    @Test
    void shouldCalculateCreditsWithCachedOverrideAndFallback() {
        // 未设置缓存单价时回退使用输入单价（2.0 / 1M），输出单价 6.0 / 1M
        TextBillingConfiguration fallbackConfig = new TextBillingConfiguration(
                new BigDecimal("2"), new BigDecimal("6"), null, null);
        // input=1_000_000 (cached=400_000), output=500_000 -> (600_000*2 + 400_000*2 + 500_000*6)/1_000_000 = 5.0
        assertEquals(0, new BigDecimal("5.000000").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, fallbackConfig)));

        // 显式设置缓存单价 0.5 / 1M
        TextBillingConfiguration cachedConfig = new TextBillingConfiguration(
                new BigDecimal("2"), new BigDecimal("6"), new BigDecimal("0.5"), null);
        // (600_000*2 + 400_000*0.5 + 500_000*6)/1_000_000 = (1.2 + 0.2 + 3.0) = 4.4
        assertEquals(0, new BigDecimal("4.400000").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, cachedConfig)));
    }

    @Test
    void shouldSettleCallUpdateAccumulatorAndInvokeCallback() {
        TextBillingConfiguration paid = new TextBillingConfiguration(
                new BigDecimal("10"), new BigDecimal("30"), new BigDecimal("2"), null);
        // input=1000 (cached=200 -> 800 non-cached), output=500 -> (800*10 + 200*2 + 500*30)/1_000_000 = 0.023400
        when(creditService.chargeTokenUsage(
                eq(7L), eq("cfg-1"), eq("deepseek-chat"), eq("script"),
                anyString(), anyString(), eq(CreditAmounts.of("0.0234")),
                eq(1000L), eq(500L), eq(200L), eq(true)))
                .thenReturn(Mono.just(CreditAmounts.of("0.015"))); // 余额不足仅实际扣减 0.015

        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        AtomicReference<BigDecimal> callbackCharged = new AtomicReference<>();
        TokenBillingContext ctx = new TokenBillingContext(7L, "script", "剧本草稿", "req-1", accumulator, callbackCharged::set);

        StepVerifier.create(billingService.settleCall(ctx, "cfg-1", "deepseek-chat", paid, 1000L, 500L, 200L, true))
                .expectNextMatches(val -> val.compareTo(CreditAmounts.of("0.015")) == 0)
                .verifyComplete();

        TokenUsageSummary summary = accumulator.snapshot();
        assertEquals(1000L, summary.inputTokens());
        assertEquals(500L, summary.outputTokens());
        assertEquals(200L, summary.cachedTokens());
        assertEquals(1500L, summary.totalTokens());
        assertEquals(1, summary.callCount());
        assertTrue(summary.estimated());
        assertEquals(0, CreditAmounts.of("0.015").compareTo(summary.consumedCredits()));
        assertEquals(0, CreditAmounts.of("0.015").compareTo(callbackCharged.get()));
    }

    @Test
    void shouldRecordFreeTokensWithoutChargingLedger() {
        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext ctx = new TokenBillingContext(7L, "canvas", "画布助手", "req-2", accumulator);

        StepVerifier.create(billingService.settleCall(ctx, "cfg-free", "qwen-free", TextBillingConfiguration.zero(), 400L, 120L, 0L, false))
                .expectNextMatches(val -> val.compareTo(BigDecimal.ZERO) == 0)
                .verifyComplete();

        verify(creditService, never()).chargeTokenUsage(anyLong(), anyString(), anyString(), anyString(),
                anyString(), anyString(), any(), anyLong(), anyLong(), anyLong(), anyBoolean());
        TokenUsageSummary summary = accumulator.snapshot();
        assertEquals(520L, summary.totalTokens());
        assertFalse(summary.estimated());
        assertEquals(0, BigDecimal.ZERO.compareTo(summary.consumedCredits()));
    }
}
