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

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.agent.TokenBillingContext;
import com.novanovastudio.agent.TokenUsageAccumulator;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.TokenUsageSummary;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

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

        // 1. 显式设置缓存命中单价 0.5 / 1M，未设置缓存写入单价（null 表示免费 0 积分且从总输入扣除）
        TextBillingConfiguration cachedConfig = new TextBillingConfiguration(
                new BigDecimal("2"), new BigDecimal("6"), new BigDecimal("0.5"), null);
        // (600_000*2 + 400_000*0.5 + 500_000*6)/1_000_000 = (1.2 + 0.2 + 3.0) = 4.4
        assertEquals(0, new BigDecimal("4.400000").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, cachedConfig)));
        // 含 200_000 缓存写入 Token 但未配置单价时：从总输入扣减后按 0 积分免费计费
        // (400_000*2 + 400_000*0.5 + 200_000*0 + 500_000*6)/1_000_000 = 4.0
        assertEquals(0, new BigDecimal("4.000000").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, 200_000L, cachedConfig)));

        // 2. 显式设置缓存写入单价 2.5 / 1M
        TextBillingConfiguration cacheWriteConfig = new TextBillingConfiguration(
                new BigDecimal("2"), new BigDecimal("6"), new BigDecimal("0.5"), new BigDecimal("2.5"), null, null);
        // (400_000*2 + 400_000*0.5 + 200_000*2.5 + 500_000*6)/1_000_000 = 0.8 + 0.2 + 0.5 + 3.0 = 4.5
        assertEquals(0, new BigDecimal("4.500000").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, 200_000L, cacheWriteConfig)));

        // 3. 仅配置缓存写入单价 > 0 时 hasPositiveRate 为 true
        TextBillingConfiguration writeOnlyConfig = new TextBillingConfiguration(
                BigDecimal.ZERO, BigDecimal.ZERO, null, new BigDecimal("3"), null, null);
        assertTrue(writeOnlyConfig.hasPositiveRate());
        assertTrue(writeOnlyConfig.resolveRatesAt(Instant.now()).hasPositiveRate());
    }

    @Test
    void shouldSettleCallUpdateAccumulatorAndInvokeCallback() {
        TextBillingConfiguration paid = new TextBillingConfiguration(
                new BigDecimal("10"), new BigDecimal("30"), new BigDecimal("2"), null);
        // input=1000 (cached=200 -> 800 non-cached), output=500 -> (800*10 + 200*2 + 500*30)/1_000_000 = 0.023400
        when(creditService.chargeTokenUsage(
                eq(7L), eq("cfg-1"), eq("deepseek-chat"), eq("script"),
                anyString(), anyString(), eq(CreditAmounts.of("0.0234")),
                eq(1000L), eq(500L), eq(200L), eq(0L), eq(true)))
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
                anyString(), anyString(), any(), anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean());
        TokenUsageSummary summary = accumulator.snapshot();
        assertEquals(520L, summary.totalTokens());
        assertFalse(summary.estimated());
        assertEquals(0, BigDecimal.ZERO.compareTo(summary.consumedCredits()));
    }

    @Test
    void shouldShareBillingReferenceAcrossStepsWithinSameTurnContext() {
        TextBillingConfiguration paid = new TextBillingConfiguration(
                new BigDecimal("10"), new BigDecimal("30"), null, null);
        org.mockito.ArgumentCaptor<String> refCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        org.mockito.ArgumentCaptor<String> reasonCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(creditService.chargeTokenUsage(
                eq(9L), eq("cfg-1"), eq("deepseek-chat"), eq("canvas"),
                reasonCaptor.capture(), refCaptor.capture(), any(),
                anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean()))
                .thenReturn(Mono.just(CreditAmounts.of("0.01")));

        TokenUsageAccumulator turnAcc = new TokenUsageAccumulator();
        TokenBillingContext turnCtx = new TokenBillingContext(9L, "canvas", "画布Agent对话", "req-turn-1", turnAcc);
        billingService.settleCall(turnCtx, "cfg-1", "deepseek-chat", paid, 1000L, 200L, 0L, false).block();
        billingService.settleCall(turnCtx, "cfg-1", "deepseek-chat", paid, 1500L, 300L, 500L, false).block();

        TokenBillingContext nextTurnCtx = new TokenBillingContext(9L, "canvas", "画布Agent对话", "req-turn-2", new TokenUsageAccumulator());
        billingService.settleCall(nextTurnCtx, "cfg-1", "deepseek-chat", paid, 500L, 100L, 0L, false).block();

        java.util.List<String> refs = refCaptor.getAllValues();
        java.util.List<String> reasons = reasonCaptor.getAllValues();
        assertEquals(3, refs.size());
        assertEquals(refs.get(0), refs.get(1));
        assertTrue(!refs.get(0).equals(refs.get(2)));
        assertTrue(reasons.get(1).contains("共 2 次调用"));
        assertTrue(reasons.get(1).contains("输入 2500"));
        assertTrue(reasons.get(1).contains("输出 500"));
    }

    @Test
    void shouldEstimateTokenCostRangeAccurately() {
        TextBillingConfiguration paid = new TextBillingConfiguration(
                new BigDecimal("2"), new BigDecimal("8"), null, null);
        // min: 100_000 * 2 + 20_000 * 8 = 360_000 / 1_000_000 = 0.36
        // max: 200_000 * 2 + 50_000 * 8 = 800_000 / 1_000_000 = 0.80
        com.novanovastudio.dto.TokenCostEstimate estimate =
                billingService.estimateRange(100_000L, 200_000L, 20_000L, 50_000L, paid);
        assertEquals(100_000L, estimate.estimatedInputTokensMin());
        assertEquals(200_000L, estimate.estimatedInputTokensMax());
        assertEquals(20_000L, estimate.estimatedOutputTokensMin());
        assertEquals(50_000L, estimate.estimatedOutputTokensMax());
        assertEquals(0, CreditAmounts.of("0.36").compareTo(estimate.estimatedMinCredits()));
        assertEquals(0, CreditAmounts.of("0.8").compareTo(estimate.estimatedMaxCredits()));

        com.novanovastudio.dto.TokenCostEstimate free =
                billingService.estimateRange(50_000L, 50_000L, 10_000L, 10_000L, TextBillingConfiguration.zero());
        assertEquals(0, BigDecimal.ZERO.compareTo(free.estimatedMaxCredits()));
    }

    @Test
    void shouldIsolateChildAccumulatorWhileMergingParentLedger() {
        TextBillingConfiguration paid = new TextBillingConfiguration(
                new BigDecimal("10"), new BigDecimal("20"), null, null);
        org.mockito.ArgumentCaptor<String> reasonCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(creditService.chargeTokenUsage(
                eq(8L), eq("cfg-1"), eq("deepseek-chat"), eq("script"),
                reasonCaptor.capture(), eq("token:story_bible:job-parent"), any(),
                anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean()))
                .thenReturn(Mono.just(CreditAmounts.of("0.012")))
                .thenReturn(Mono.just(CreditAmounts.of("0.018")));

        TokenUsageAccumulator jobAcc = new TokenUsageAccumulator();
        TokenUsageAccumulator unit1Acc = new TokenUsageAccumulator(jobAcc);
        TokenUsageAccumulator unit2Acc = new TokenUsageAccumulator(jobAcc);

        TokenBillingContext ctx1 = new TokenBillingContext(
                8L, "script", "故事知识库分析", "job-parent", unit1Acc, null, "token:story_bible:job-parent");
        TokenBillingContext ctx2 = new TokenBillingContext(
                8L, "script", "故事知识库分析", "job-parent", unit2Acc, null, "token:story_bible:job-parent");

        billingService.settleCall(ctx1, "cfg-1", "deepseek-chat", paid, 800L, 200L, 0L, false).block();
        billingService.settleCall(ctx2, "cfg-1", "deepseek-chat", paid, 1200L, 300L, 0L, false).block();

        assertEquals(1000L, unit1Acc.snapshot().totalTokens());
        assertEquals(0, CreditAmounts.of("0.012").compareTo(unit1Acc.snapshot().consumedCredits()));
        assertEquals(1500L, unit2Acc.snapshot().totalTokens());
        assertEquals(0, CreditAmounts.of("0.018").compareTo(unit2Acc.snapshot().consumedCredits()));

        assertEquals(2, jobAcc.snapshot().callCount());
        assertEquals(2500L, jobAcc.snapshot().totalTokens());
        assertEquals(0, CreditAmounts.of("0.03").compareTo(jobAcc.snapshot().consumedCredits()));
        assertTrue(reasonCaptor.getAllValues().get(1).contains("共 2 次调用"));
        assertTrue(reasonCaptor.getAllValues().get(1).contains("输入 2000"));
    }

    @Test
    void shouldResolveDeepSeekPeakAndOffPeakRatesAcrossBoundaries() {
        TextBillingConfiguration deepseekFlash = new TextBillingConfiguration(
                new BigDecimal("2"),
                new BigDecimal("8"),
                new BigDecimal("0.04"),
                null,
                new TextBillingConfiguration.OffPeakPricing(
                        true,
                        "Asia/Shanghai",
                        List.of(1, 2, 3, 4, 5),
                        List.of(
                                new TextBillingConfiguration.PeakWindow("09:00", "12:00"),
                                new TextBillingConfiguration.PeakWindow("14:00", "18:00")
                        ),
                        new BigDecimal("1"),
                        new BigDecimal("4"),
                        new BigDecimal("0.02")));

        // 2026-12-07 为周一：08:59 空闲、09:00 高峰、11:59 高峰、12:00 空闲、14:00 高峰、17:59 高峰、18:00 空闲
        assertEquals(TextBillingConfiguration.BillingPeriod.OFF_PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T00:59:00Z")).period()); // 08:59 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T01:00:00Z")).period()); // 09:00 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T03:59:00Z")).period()); // 11:59 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.OFF_PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T04:00:00Z")).period()); // 12:00 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T06:00:00Z")).period()); // 14:00 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T09:59:00Z")).period()); // 17:59 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.OFF_PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-07T10:00:00Z")).period()); // 18:00 CST
        // 周六 10:00 与 周日 15:00 全天空闲
        assertEquals(TextBillingConfiguration.BillingPeriod.OFF_PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-05T02:00:00Z")).period()); // 周六 10:00 CST
        assertEquals(TextBillingConfiguration.BillingPeriod.OFF_PEAK,
                deepseekFlash.resolveRatesAt(Instant.parse("2026-12-06T07:00:00Z")).period()); // 周日 15:00 CST

        // 验证实际计算：600k 非缓存 + 400k 缓存 + 500k 输出
        // 高峰: (600_000*2 + 400_000*0.04 + 500_000*8)/1_000_000 = 1.2 + 0.016 + 4.0 = 5.216
        assertEquals(0, CreditAmounts.of("5.216").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, deepseekFlash,
                        Instant.parse("2026-12-07T02:00:00Z")))); // 周一 10:00 CST
        // 空闲: (600_000*1 + 400_000*0.02 + 500_000*4)/1_000_000 = 0.6 + 0.008 + 2.0 = 2.608
        assertEquals(0, CreditAmounts.of("2.608").compareTo(
                billingService.calculateCredits(1_000_000L, 500_000L, 400_000L, deepseekFlash,
                        Instant.parse("2026-12-07T12:00:00Z")))); // 周一 20:00 CST
    }

    @Test
    void shouldSupportCustomWeekendDays24EndAndOffPeakCachedFallback() {
        TextBillingConfiguration weekendPeak = new TextBillingConfiguration(
                new BigDecimal("10"),
                new BigDecimal("20"),
                new BigDecimal("2"),
                null,
                new TextBillingConfiguration.OffPeakPricing(
                        true,
                        "Asia/Shanghai",
                        List.of(6, 7),
                        List.of(new TextBillingConfiguration.PeakWindow("22:00", "24:00")),
                        new BigDecimal("3"),
                        new BigDecimal("6"),
                        null)); // 空闲缓存单价为空时回退使用空闲输入单价 3，而非高峰输入 10

        // 周六 23:59 CST -> 命中 22:00-24:00 高峰
        assertEquals(TextBillingConfiguration.BillingPeriod.PEAK,
                weekendPeak.resolveRatesAt(Instant.parse("2026-12-05T15:59:00Z")).period());
        // 周一 10:00 CST -> 空闲，缓存单价回退到空闲输入单价 3
        TextBillingConfiguration.ResolvedRates offPeakRates =
                weekendPeak.resolveRatesAt(Instant.parse("2026-12-07T02:00:00Z"));
        assertEquals(TextBillingConfiguration.BillingPeriod.OFF_PEAK, offPeakRates.period());
        assertEquals(0, CreditAmounts.of("3").compareTo(offPeakRates.cachedInputRate()));
    }

    @Test
    void shouldUseInjectedClockForSettleEstimateBalanceAndFastjsonRoundTrip() {
        TextBillingConfiguration config = new TextBillingConfiguration(
                new BigDecimal("2"),
                new BigDecimal("8"),
                new BigDecimal("0.04"),
                null,
                new TextBillingConfiguration.OffPeakPricing(
                        true,
                        "Asia/Shanghai",
                        List.of(1, 2, 3, 4, 5),
                        List.of(new TextBillingConfiguration.PeakWindow("09:00", "12:00")),
                        BigDecimal.ZERO,
                        BigDecimal.ZERO,
                        null));

        // 1. 高峰时段（周一 10:00 CST）：按高峰计费且流水携带「高峰时段」
        Clock peakClock = Clock.fixed(Instant.parse("2026-12-07T02:00:00Z"), ZoneId.of("Asia/Shanghai"));
        TextTokenBillingService peakBillingService = new TextTokenBillingService(creditService, peakClock);
        org.mockito.ArgumentCaptor<String> peakReason = org.mockito.ArgumentCaptor.forClass(String.class);
        when(creditService.chargeTokenUsage(
                eq(11L), eq("cfg-1"), eq("deepseek-flash"), eq("script"),
                peakReason.capture(), anyString(), any(),
                anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean()))
                .thenReturn(Mono.just(CreditAmounts.of("0.01")));
        when(creditService.requirePositiveBalance(11L, "cfg-1", "剧本对话")).thenReturn(Mono.empty());

        StepVerifier.create(peakBillingService.requirePositiveBalance(11L, "cfg-1", config, "剧本对话"))
                .verifyComplete();
        verify(creditService).requirePositiveBalance(11L, "cfg-1", "剧本对话");

        var peakEstimate = peakBillingService.estimateRange(100_000L, 100_000L, 25_000L, 25_000L, config);
        // 100k * 2 + 25k * 8 = 0.40
        assertEquals(0, CreditAmounts.of("0.4").compareTo(peakEstimate.estimatedMaxCredits()));

        TokenBillingContext peakCtx = new TokenBillingContext(11L, "script", "剧本对话", "req-peak", new TokenUsageAccumulator());
        peakBillingService.settleCall(peakCtx, "cfg-1", "deepseek-flash", config, 1000L, 200L, 0L, false).block();
        assertTrue(peakReason.getValue().contains("高峰时段"));

        // 2. 空闲时段（周一 13:00 CST）且空闲单价全为 0：跳过余额校验、估算为 0
        Clock offPeakClock = Clock.fixed(Instant.parse("2026-12-07T05:00:00Z"), ZoneId.of("Asia/Shanghai"));
        TextTokenBillingService offPeakService = new TextTokenBillingService(creditService, offPeakClock);
        StepVerifier.create(offPeakService.requirePositiveBalance(12L, "cfg-1", config, "剧本对话"))
                .verifyComplete();
        verify(creditService, never()).requirePositiveBalance(12L, "cfg-1", "剧本对话");
        assertEquals(0, BigDecimal.ZERO.compareTo(
                offPeakService.estimateRange(100_000L, 100_000L, 25_000L, 25_000L, config).estimatedMaxCredits()));

        // 3. 当空闲单价 > 0 时，settleCall 流水携带「空闲时段」
        TextBillingConfiguration paidOffPeak = new TextBillingConfiguration(
                new BigDecimal("2"),
                new BigDecimal("8"),
                new BigDecimal("0.04"),
                null,
                new TextBillingConfiguration.OffPeakPricing(
                        true,
                        "Asia/Shanghai",
                        List.of(1, 2, 3, 4, 5),
                        List.of(new TextBillingConfiguration.PeakWindow("09:00", "12:00")),
                        new BigDecimal("1"),
                        new BigDecimal("4"),
                        new BigDecimal("0.02")));
        org.mockito.ArgumentCaptor<String> offPeakReason = org.mockito.ArgumentCaptor.forClass(String.class);
        when(creditService.chargeTokenUsage(
                eq(13L), eq("cfg-1"), eq("deepseek-flash"), eq("script"),
                offPeakReason.capture(), anyString(), any(),
                anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean()))
                .thenReturn(Mono.just(CreditAmounts.of("0.005")));
        TokenBillingContext offPeakCtx = new TokenBillingContext(13L, "script", "剧本对话", "req-offpeak", new TokenUsageAccumulator());
        offPeakService.settleCall(offPeakCtx, "cfg-1", "deepseek-flash", paidOffPeak, 1000L, 200L, 0L, false).block();
        assertTrue(offPeakReason.getValue().contains("空闲时段"));

        // 4. Fastjson2 往返序列化/反序列化
        String json = JSON.toJSONString(paidOffPeak);
        TextBillingConfiguration parsed = JSON.parseObject(json, TextBillingConfiguration.class);
        assertTrue(parsed.offPeakPricing() != null && parsed.offPeakPricing().isEnabled());
        assertEquals("Asia/Shanghai", parsed.offPeakPricing().timezone());
        assertEquals(List.of(1, 2, 3, 4, 5), parsed.offPeakPricing().peakDaysOfWeek());
        assertEquals(0, CreditAmounts.of("1").compareTo(parsed.offPeakPricing().effectiveInputRate()));
        assertEquals(0, CreditAmounts.of("4").compareTo(parsed.offPeakPricing().effectiveOutputRate()));
        assertEquals(0, CreditAmounts.of("0.02").compareTo(parsed.offPeakPricing().effectiveCachedInputRate()));

        String zeroJson = JSON.toJSONString(TextBillingConfiguration.zero());
        assertNull(JSON.parseObject(zeroJson, TextBillingConfiguration.class).offPeakPricing());
    }

    @Test
    void shouldValidatePeakWindowTimeFormatStrictly() {
        assertEquals(0, TextBillingConfiguration.PeakWindow.parseMinutes("00:00", false));
        assertEquals(1440, TextBillingConfiguration.PeakWindow.parseMinutes("24:00", true));
        assertThrows(IllegalArgumentException.class,
                () -> TextBillingConfiguration.PeakWindow.parseMinutes("24:00", false));
        assertThrows(IllegalArgumentException.class,
                () -> TextBillingConfiguration.PeakWindow.parseMinutes("25:00", true));
        assertThrows(IllegalArgumentException.class,
                () -> TextBillingConfiguration.PeakWindow.parseMinutes("09:60", true));
        assertThrows(IllegalArgumentException.class,
                () -> TextBillingConfiguration.PeakWindow.parseMinutes("9:00", false));
    }

    @Test
    void shouldSettleCacheWriteTokensAndRespectOffPeakNullWithoutPeakFallback() {
        TextBillingConfiguration config = new TextBillingConfiguration(
                new BigDecimal("10"),
                new BigDecimal("30"),
                new BigDecimal("2"),
                new BigDecimal("12"),
                null,
                new TextBillingConfiguration.OffPeakPricing(
                        true,
                        "Asia/Shanghai",
                        List.of(1, 2, 3, 4, 5),
                        List.of(new TextBillingConfiguration.PeakWindow("09:00", "12:00")),
                        new BigDecimal("5"),
                        new BigDecimal("15"),
                        new BigDecimal("1"),
                        null)); // 空闲时段未配置缓存写入单价 -> 按 0 积分免费计费

        // 高峰（周一 10:00 CST）：input=1000 (cached=200, cacheWrite=300 -> nonCached=500), output=100
        // (500*10 + 200*2 + 300*12 + 100*30) / 1_000_000 = (5000+400+3600+3000)/1_000_000 = 0.012000
        Instant peakInstant = Instant.parse("2026-12-07T02:00:00Z");
        assertEquals(0, CreditAmounts.of("0.012").compareTo(
                billingService.calculateCredits(1000L, 100L, 200L, 300L, config, peakInstant)));

        // 空闲（周一 20:00 CST）：cacheWriteRate 为 0，300 cacheWrite 按 0 计费
        // (500*5 + 200*1 + 300*0 + 100*15) / 1_000_000 = (2500+200+1500)/1_000_000 = 0.004200
        Instant offPeakInstant = Instant.parse("2026-12-07T12:00:00Z");
        assertEquals(0, CreditAmounts.of("0.0042").compareTo(
                billingService.calculateCredits(1000L, 100L, 200L, 300L, config, offPeakInstant)));

        Clock peakClock = Clock.fixed(peakInstant, ZoneId.of("Asia/Shanghai"));
        TextTokenBillingService peakService = new TextTokenBillingService(creditService, peakClock);
        org.mockito.ArgumentCaptor<String> reasonCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(creditService.chargeTokenUsage(
                eq(21L), eq("cfg-cw"), eq("claude-sonnet"), eq("script"),
                reasonCaptor.capture(), anyString(), eq(CreditAmounts.of("0.012")),
                eq(1000L), eq(100L), eq(200L), eq(300L), eq(false)))
                .thenReturn(Mono.just(CreditAmounts.of("0.012")));

        TokenUsageAccumulator accumulator = new TokenUsageAccumulator();
        TokenBillingContext ctx = new TokenBillingContext(21L, "script", "剧本润色", "req-cw", accumulator);
        StepVerifier.create(peakService.settleCall(ctx, "cfg-cw", "claude-sonnet", config, 1000L, 100L, 200L, 300L, false))
                .expectNextMatches(val -> val.compareTo(CreditAmounts.of("0.012")) == 0)
                .verifyComplete();

        TokenUsageSummary summary = accumulator.snapshot();
        assertEquals(300L, summary.cacheWriteTokens());
        assertTrue(reasonCaptor.getValue().contains("缓存写入 300"));
    }

    @Test
    void shouldApplyInputLengthTiersWithFullHitAndOffPeakCombination() {
        TextBillingConfiguration.InputLengthTier tier272k = new TextBillingConfiguration.InputLengthTier(
                272_000,
                new BigDecimal("4"),
                new BigDecimal("30"),
                new BigDecimal("0.8"),
                new BigDecimal("5"),
                new BigDecimal("2"),
                new BigDecimal("15"),
                null, // 留空且配置了空闲输入单价 -> 回退空闲输入单价 2
                null); // 留空 -> 回退本档高峰缓存写入单价 5
        TextBillingConfiguration.InputLengthTier tier512k = new TextBillingConfiguration.InputLengthTier(
                512_000,
                new BigDecimal("8"),
                new BigDecimal("60"),
                new BigDecimal("1.6"),
                null);
        TextBillingConfiguration config = new TextBillingConfiguration(
                new BigDecimal("2"),
                new BigDecimal("12"),
                new BigDecimal("0.4"),
                new BigDecimal("2.5"),
                null,
                new TextBillingConfiguration.OffPeakPricing(
                        true,
                        "Asia/Shanghai",
                        List.of(1, 2, 3, 4, 5),
                        List.of(new TextBillingConfiguration.PeakWindow("09:00", "12:00")),
                        new BigDecimal("1"),
                        new BigDecimal("6"),
                        new BigDecimal("0.2"),
                        new BigDecimal("1.2")),
                1_000_000,
                List.of(tier512k, tier272k));

        Instant peakInstant = Instant.parse("2026-12-07T02:00:00Z"); // 周一 10:00 CST（高峰）
        Instant offPeakInstant = Instant.parse("2026-12-07T12:00:00Z"); // 周一 20:00 CST（空闲）

        // 1. 完整输入 == 272_000（<= 272K）命中基准档
        // (172_000*2 + 50_000*0.4 + 50_000*2.5 + 10_000*12) / 1_000_000 = (344_000 + 20_000 + 125_000 + 120_000) / 1_000_000 = 0.609000
        assertEquals(0, CreditAmounts.of("0.609").compareTo(
                billingService.calculateCredits(272_000L, 10_000L, 50_000L, 50_000L, config, peakInstant)));

        // 2. 完整输入 == 272_001（> 272K）全量命中 >272K 档位（高峰）
        // (172_001*4 + 50_000*0.8 + 50_000*5 + 10_000*30) / 1_000_000 = (688_004 + 40_000 + 250_000 + 300_000) / 1_000_000 = 1.278004
        assertEquals(0, CreditAmounts.of("1.278004").compareTo(
                billingService.calculateCredits(272_001L, 10_000L, 50_000L, 50_000L, config, peakInstant)));

        // 3. 空闲时段命中 >272K 档位，且验证空闲缓存命中回退空闲输入单价(2)与空闲缓存写入回退高峰缓存写入(5)
        // (172_001*2 + 50_000*2 + 50_000*5 + 10_000*15) / 1_000_000 = (344_002 + 100_000 + 250_000 + 150_000) / 1_000_000 = 0.844002
        assertEquals(0, CreditAmounts.of("0.844002").compareTo(
                billingService.calculateCredits(272_001L, 10_000L, 50_000L, 50_000L, config, offPeakInstant)));

        // 4. 完整输入 == 600_000（> 512K）命中最高满足档位 >512K
        // 高峰：(600_000*8 + 10_000*60) / 1_000_000 = 5.400000
        assertEquals(0, CreditAmounts.of("5.4").compareTo(
                billingService.calculateCredits(600_000L, 10_000L, 0L, 0L, config, peakInstant)));

        // 5. estimateRange 跨阈值预估：min=200_000 走基准档，max=300_000 走 >272K 档
        TextTokenBillingService peakService = new TextTokenBillingService(
                creditService, Clock.fixed(peakInstant, ZoneId.of("Asia/Shanghai")));
        var estimate = peakService.estimateRange(200_000L, 300_000L, 10_000L, 10_000L, config);
        // min: (200_000*2 + 10_000*12)/1e6 = 0.52; max: (300_000*4 + 10_000*30)/1e6 = 1.50
        assertEquals(0, CreditAmounts.of("0.52").compareTo(estimate.estimatedMinCredits()));
        assertEquals(0, CreditAmounts.of("1.5").compareTo(estimate.estimatedMaxCredits()));

        // 6. settleCall 流水备注携带 >272K 长上下文
        org.mockito.ArgumentCaptor<String> reasonCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(creditService.chargeTokenUsage(
                eq(31L), eq("cfg-tier"), eq("gpt-5"), eq("script"),
                reasonCaptor.capture(), anyString(), any(),
                anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean()))
                .thenReturn(Mono.just(CreditAmounts.of("1.2")));
        TokenBillingContext ctx = new TokenBillingContext(31L, "script", "剧本分析", "req-tier", new TokenUsageAccumulator());
        peakService.settleCall(ctx, "cfg-tier", "gpt-5", config, 272_001L, 10_000L, 0L, 0L, false).block();
        assertTrue(reasonCaptor.getValue().contains("高峰时段"));
        assertTrue(reasonCaptor.getValue().contains(">272K 长上下文"));

        // 7. 基准档免费但 >272K 收费时，requirePositiveBalance 仍生效
        TextBillingConfiguration freeBasePaidLong = new TextBillingConfiguration(
                BigDecimal.ZERO, BigDecimal.ZERO, null, null, null, null, 1_000_000, List.of(tier272k));
        assertTrue(freeBasePaidLong.hasPositiveRate());
        when(creditService.requirePositiveBalance(32L, "cfg-long", "剧本分析")).thenReturn(Mono.empty());
        StepVerifier.create(peakService.requirePositiveBalance(32L, "cfg-long", freeBasePaidLong, "剧本分析"))
                .verifyComplete();
        verify(creditService).requirePositiveBalance(32L, "cfg-long", "剧本分析");

        // 8. Fastjson2 往返序列化保留最大上下文窗口与阶梯列表
        String json = JSON.toJSONString(config);
        TextBillingConfiguration parsed = JSON.parseObject(json, TextBillingConfiguration.class);
        assertEquals(1_000_000, parsed.maxContextWindowTokens());
        assertEquals(2, parsed.inputLengthTiers().size());
    }
}
