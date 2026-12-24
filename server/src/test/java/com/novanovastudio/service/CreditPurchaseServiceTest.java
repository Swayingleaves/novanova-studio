package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ImagePassDtos;
import com.novanovastudio.dto.PaymentDtos;
import com.novanovastudio.payment.PaymentProvider;
import com.novanovastudio.payment.PaymentProviderRegistry;
import com.novanovastudio.repository.CreditPurchaseRepository;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.ImagePassRepository;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.task.AiTaskEventPublisher;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 积分商品和支付订单业务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-27 20:30
 */
class CreditPurchaseServiceTest {

    /** 商品订单仓储。 */
    private CreditPurchaseRepository purchaseRepository;
    /** 积分仓储。 */
    private CreditRepository creditRepository;
    /** 用户仓储。 */
    private UserRepository userRepository;
    /** 当前用户提供器。 */
    private CurrentUserProvider currentUserProvider;
    /** 支付提供方注册表。 */
    private PaymentProviderRegistry providerRegistry;
    /** 支付宝提供方。 */
    private PaymentProvider provider;
    /** 事务操作器。 */
    private TransactionalOperator transactionalOperator;
    /** 余额事件发布器。 */
    private AiTaskEventPublisher eventPublisher;
    /** 应用配置。 */
    private NovanovaProperties properties;
    /** Redis模板。 */
    private ReactiveStringRedisTemplate redisTemplate;
    /** 积分购买服务。 */
    private CreditPurchaseService purchaseService;

    /** 初始化测试依赖。 */
    @BeforeEach
    void setUp() {
        purchaseRepository = mock(CreditPurchaseRepository.class);
        creditRepository = mock(CreditRepository.class);
        userRepository = mock(UserRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        providerRegistry = mock(PaymentProviderRegistry.class);
        provider = mock(PaymentProvider.class);
        transactionalOperator = mock(TransactionalOperator.class);
        eventPublisher = mock(AiTaskEventPublisher.class);
        properties = new NovanovaProperties();
        properties.getAlipay().setAppId("app-id");
        redisTemplate = mock(ReactiveStringRedisTemplate.class);
        when(providerRegistry.require("alipay")).thenReturn(provider);
        when(providerRegistry.require("wechat")).thenReturn(provider);
        when(provider.applicationId()).thenReturn("app-id");
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(42L));
        when(transactionalOperator.transactional(org.mockito.ArgumentMatchers.<Mono<Object>>any()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(eventPublisher.publish(anyLong(), any())).thenReturn(Mono.empty());
        when(creditRepository.lockWallet(anyLong())).thenReturn(Mono.just(true));
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(BigDecimal.ZERO));
        when(purchaseRepository.claimFirstPurchaseBonus(anyLong(), anyString(), any(BigDecimal.class))).thenReturn(Mono.empty());
        CreditPurchaseMailService creditPurchaseMailService = mock(CreditPurchaseMailService.class);
        purchaseService = new CreditPurchaseService(purchaseRepository, creditRepository, userRepository, currentUserProvider,
                providerRegistry, transactionalOperator, eventPublisher, properties, redisTemplate, creditPurchaseMailService);
    }

    /** 商品积分数量和金额必须为正数且金额最多保留两位小数。 */
    @Test
    void shouldRejectInvalidProductValues() {
        assertThrows(BusinessException.class, () -> purchaseService.createProduct(
                new PaymentDtos.CreateCreditProductRequest(BigDecimal.ZERO, BigDecimal.ZERO, new BigDecimal("1.00"), 10, true)));
        assertThrows(BusinessException.class, () -> purchaseService.createProduct(
                new PaymentDtos.CreateCreditProductRequest(new BigDecimal("10"), BigDecimal.ZERO, new BigDecimal("1.001"), 10, true)));
        assertThrows(BusinessException.class, () -> purchaseService.createProduct(
                new PaymentDtos.CreateCreditProductRequest(new BigDecimal("10"), BigDecimal.ZERO, new BigDecimal("1.00"), -1, true)));
    }

    /** 创建订单必须使用服务端商品快照生成支付金额，不能使用客户端覆盖值。 */
    @Test
    void shouldCreateOrderWithProductSnapshotAmount() {
        CreditPurchaseRepository.Product product = product(7L, "20", "5", "2.00", true);
        CreditPurchaseRepository.Order order = order("order-1", "pending", "25", "2.00", null);
        when(purchaseRepository.findProduct(7L)).thenReturn(Mono.just(product));
        when(purchaseRepository.createOrder(anyString(), eq(42L), eq(7L), eq(product.credits()), eq(product.totalCredits()), eq(product.priceAmount()),
                eq("alipay"), any(OffsetDateTime.class))).thenReturn(Mono.just(order));
        when(provider.createPayment(any())).thenReturn(Mono.just("https://openapi.alipay.com/gateway.do?sign=1"));

        StepVerifier.create(purchaseService.createOrder(new PaymentDtos.CreateCreditOrderRequest(7L, "alipay")))
                .assertNext(response -> {
                    assertEquals("order-1", response.orderNo());
                    assertEquals("https://openapi.alipay.com/gateway.do?sign=1", response.paymentUrl());
                    assertEquals("2.00", response.priceAmount());
                })
                .verifyComplete();

        ArgumentCaptor<PaymentProvider.PaymentOrder> paymentOrder = ArgumentCaptor.forClass(PaymentProvider.PaymentOrder.class);
        verify(provider).createPayment(paymentOrder.capture());
        assertEquals("order-1", paymentOrder.getValue().orderNo());
        assertEquals("购买25积分", paymentOrder.getValue().subject());
        assertEquals(new BigDecimal("2.00"), paymentOrder.getValue().amount());
        assertEquals(order.expiresAt(), paymentOrder.getValue().expiresAt());
        verify(purchaseRepository).createOrder(anyString(), eq(42L), eq(7L), eq(new BigDecimal("20")), eq(new BigDecimal("25")),
                eq(new BigDecimal("2.00")), eq("alipay"), any(OffsetDateTime.class));
        ArgumentCaptor<String> generatedOrderNo = ArgumentCaptor.forClass(String.class);
        verify(purchaseRepository).createOrder(generatedOrderNo.capture(), eq(42L), eq(7L), any(), any(), any(), eq("alipay"), any());
        assertEquals(32, generatedOrderNo.getValue().length());
    }

    /** 支付渠道未完成配置时应直接失败且不得先落库创建待支付订单。 */
    @Test
    void shouldRejectOrderCreationWhenPaymentProviderNotConfigured() {
        CreditPurchaseRepository.Product product = product(7L, "20", "5", "2.00", true);
        when(purchaseRepository.findProduct(7L)).thenReturn(Mono.just(product));
        org.mockito.Mockito.doThrow(new BusinessException(ErrorCode.BUSINESS_ERROR, "支付宝支付尚未完成配置"))
                .when(provider).ensureConfigured();

        StepVerifier.create(purchaseService.createOrder(new PaymentDtos.CreateCreditOrderRequest(7L, "alipay")))
                .expectErrorSatisfies(error -> {
                    BusinessException ex = (BusinessException) error;
                    assertEquals(ErrorCode.BUSINESS_ERROR, ex.getCode());
                })
                .verify();

        verify(purchaseRepository, never()).createOrder(anyString(), anyLong(), anyLong(), any(), any(), any(), anyString(), any());
        verify(provider, never()).createPayment(any());
    }

    /** 已支付或已关闭的订单不得重新签发支付地址。 */
    @Test
    void shouldRejectReissuingPaymentForUnpaidClosedOrder() {
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(order("order-1", "paid", "20", "2.00", "trade-1")));

        StepVerifier.create(purchaseService.getOrderPayment("order-1"))
                .expectErrorSatisfies(error -> assertEquals(ErrorCode.BUSINESS_ERROR, ((BusinessException) error).getCode()))
                .verify();

        verify(provider, never()).createPayment(any());
    }

    /** 团队空间不得读取平台积分商品。 */
    @Test
    void shouldRejectTeamScopeBeforeListingProducts() {
        StepVerifier.create(purchaseService.listProducts()
                        .contextWrite(context -> new TeamScope(9L, "member").apply(context)))
                .expectErrorSatisfies(error -> assertEquals(ErrorCode.PERMISSION_DENIED, ((BusinessException) error).getCode()))
                .verify();

        verify(purchaseRepository, never()).listEnabledProducts();
    }

    /** 商品列表响应应包含当前可用的支付方式。 */
    @Test
    void shouldReturnAvailablePaymentMethodsWithProducts() {
        CreditPurchaseRepository.Product product = product(7L, "20", "5", "2.00", true);
        when(purchaseRepository.listEnabledProducts()).thenReturn(Mono.just(List.of(product)));
        when(providerRegistry.availableMethods()).thenReturn(List.of("alipay"));

        StepVerifier.create(purchaseService.listProducts())
                .assertNext(response -> {
                    assertEquals(1, response.products().size());
                    assertEquals(List.of("alipay"), response.availablePaymentMethods());
                })
                .verifyComplete();
    }

    /** 支付宝两种成功交易状态都应完成入账。 */
    @Test
    void shouldSettleSuccessAndFinishedNotifications() {
        for (String tradeStatus : new String[]{"TRADE_SUCCESS", "TRADE_FINISHED"}) {
            resetSettlementMocks();
            CreditPurchaseRepository.Order pending = order("order-1", "pending", "20", "2.00", null);
            CreditPurchaseRepository.Order processing = order("order-1", "processing", "20", "2.00", "trade-1");
            when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "2.00", "trade-1", tradeStatus)));
            when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
            when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(processing));
            when(creditRepository.changeBalance(42L, new BigDecimal("20"))).thenReturn(Mono.just(new BigDecimal("120")));
            when(creditRepository.createCreditPurchaseTransaction(42L, "order-1", new BigDecimal("20"), new BigDecimal("120"), "购买积分订单：order-1"))
                    .thenReturn(Mono.just(99L));
            when(purchaseRepository.markOrderPaid(eq("order-1"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(order("order-1", "paid", "20", "2.00", "trade-1", "0", "20")));

            StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                    .verifyComplete();
            verify(creditRepository).changeBalance(42L, new BigDecimal("20"));
            verify(eventPublisher).publish(eq(42L), any(AiTaskDtos.AiTaskEvent.class));
        }
    }

    /** 首笔已支付订单按支付金额折算积分后乘以比例发放首充赠送。 */
    @Test
    void shouldGrantFirstPurchaseBonusOnFirstPaidOrder() {
        // 模拟首次主动查单获准通过频率限制。
        @SuppressWarnings("unchecked")
        org.springframework.data.redis.core.ReactiveValueOperations<String, String> values =
                mock(org.springframework.data.redis.core.ReactiveValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(values);
        when(values.setIfAbsent(anyString(), eq("1"), any(java.time.Duration.class))).thenReturn(Mono.just(true));
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "200", "20.00", null);
        CreditPurchaseRepository.Order processing = order("order-1", "processing", "200", "20.00", "trade-1");
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(pending));
        when(provider.queryOrder("order-1")).thenReturn(Mono.just(notification("app-id", "order-1", "20.00", "trade-1", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(processing));
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(new BigDecimal("50")));
        when(purchaseRepository.claimFirstPurchaseBonus(42L, "order-1", new BigDecimal("100.000000"))).thenReturn(Mono.just(new BigDecimal("100.000000")));
        when(creditRepository.changeBalance(42L, new BigDecimal("200"))).thenReturn(Mono.just(new BigDecimal("400")));
        when(creditRepository.changeBalance(42L, new BigDecimal("100.000000"))).thenReturn(Mono.just(new BigDecimal("500")));
        when(creditRepository.createCreditPurchaseTransaction(42L, "order-1", new BigDecimal("200"), new BigDecimal("400"), "购买积分订单：order-1"))
                .thenReturn(Mono.just(99L));
        when(creditRepository.createFirstPurchaseBonusTransaction(42L, "order-1", new BigDecimal("100.000000"), new BigDecimal("500"), "首充赠送（50%）：order-1"))
                .thenReturn(Mono.just(100L));
        when(purchaseRepository.markOrderPaid(eq("order-1"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(order("order-1", "paid", "200", "20.00", "trade-1", "100", "200")));

        StepVerifier.create(purchaseService.getOrderStatus("order-1"))
                .expectNextMatches(status -> "paid".equals(status.status()) && status.paidAt() != null
                        && status.credits().add(status.bonusCredits()).compareTo(new BigDecimal("300")) == 0)
                .verifyComplete();

        verify(creditRepository).changeBalance(42L, new BigDecimal("200"));
        verify(creditRepository).changeBalance(42L, new BigDecimal("100.000000"));
        verify(creditRepository).createFirstPurchaseBonusTransaction(42L, "order-1", new BigDecimal("100.000000"), new BigDecimal("500"), "首充赠送（50%）：order-1");
        verify(eventPublisher).publish(eq(42L), any(AiTaskDtos.AiTaskEvent.class));
    }

    /** 首充赠送只发一次：已被领取时主入账照常、赠送分文不发。 */
    @Test
    void shouldSkipFirstPurchaseBonusWhenAlreadyClaimed() {
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "200", "20.00", null);
        CreditPurchaseRepository.Order processing = order("order-1", "processing", "200", "20.00", "trade-1");
        when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "20.00", "trade-1", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(processing));
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(new BigDecimal("50")));
        when(creditRepository.changeBalance(42L, new BigDecimal("200"))).thenReturn(Mono.just(new BigDecimal("400")));
        when(creditRepository.createCreditPurchaseTransaction(42L, "order-1", new BigDecimal("200"), new BigDecimal("400"), "购买积分订单：order-1"))
                .thenReturn(Mono.just(99L));
        when(purchaseRepository.markOrderPaid(eq("order-1"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(order("order-1", "paid", "200", "20.00", "trade-1", "0", "200")));

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                .verifyComplete();

        verify(creditRepository).changeBalance(42L, new BigDecimal("200"));
        verify(creditRepository, never()).changeBalance(42L, new BigDecimal("100.000000"));
        verify(creditRepository, never()).createFirstPurchaseBonusTransaction(anyLong(), anyString(), any(BigDecimal.class), any(BigDecimal.class), anyString());
    }

    /** 商品自带赠送小于首充额度时只补差额，不叠加。 */
    @Test
    void shouldGrantOnlyTheDifferenceWhenProductBonusIsSmaller() {
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "250", "20.00", null, "0", "200");
        CreditPurchaseRepository.Order processing = order("order-1", "processing", "250", "20.00", "trade-1", "0", "200");
        when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "20.00", "trade-1", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(processing));
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(new BigDecimal("50")));
        when(purchaseRepository.claimFirstPurchaseBonus(42L, "order-1", new BigDecimal("50.000000"))).thenReturn(Mono.just(new BigDecimal("50.000000")));
        when(creditRepository.changeBalance(42L, new BigDecimal("250"))).thenReturn(Mono.just(new BigDecimal("450")));
        when(creditRepository.changeBalance(42L, new BigDecimal("50.000000"))).thenReturn(Mono.just(new BigDecimal("500")));
        when(creditRepository.createCreditPurchaseTransaction(42L, "order-1", new BigDecimal("250"), new BigDecimal("450"), "购买积分订单：order-1"))
                .thenReturn(Mono.just(99L));
        when(creditRepository.createFirstPurchaseBonusTransaction(42L, "order-1", new BigDecimal("50.000000"), new BigDecimal("500"), "首充赠送（50%）：order-1"))
                .thenReturn(Mono.just(100L));
        when(purchaseRepository.markOrderPaid(eq("order-1"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(order("order-1", "paid", "250", "20.00", "trade-1", "50", "200")));

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                .verifyComplete();

        verify(purchaseRepository).claimFirstPurchaseBonus(42L, "order-1", new BigDecimal("50.000000"));
        verify(creditRepository).changeBalance(42L, new BigDecimal("50.000000"));
    }

    /** 商品自带赠送已经大于首充额度时以商品赠送为准，首充不再补发。 */
    @Test
    void shouldNotGrantFirstPurchaseBonusWhenProductBonusIsLarger() {
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "350", "20.00", null, "0", "200");
        CreditPurchaseRepository.Order processing = order("order-1", "processing", "350", "20.00", "trade-1", "0", "200");
        when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "20.00", "trade-1", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(processing));
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(new BigDecimal("50")));
        when(creditRepository.changeBalance(42L, new BigDecimal("350"))).thenReturn(Mono.just(new BigDecimal("550")));
        when(creditRepository.createCreditPurchaseTransaction(42L, "order-1", new BigDecimal("350"), new BigDecimal("550"), "购买积分订单：order-1"))
                .thenReturn(Mono.just(99L));
        when(purchaseRepository.markOrderPaid(eq("order-1"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(order("order-1", "paid", "350", "20.00", "trade-1", "0", "200")));

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                .verifyComplete();

        verify(purchaseRepository, never()).claimFirstPurchaseBonus(anyLong(), anyString(), any(BigDecimal.class));
        verify(creditRepository, never()).createFirstPurchaseBonusTransaction(anyLong(), anyString(), any(BigDecimal.class), any(BigDecimal.class), anyString());
    }

    /** 比例为 0 时不判定也不发放首充赠送。 */
    @Test
    void shouldNotClaimFirstPurchaseBonusWhenDisabled() {
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "200", "20.00", null);
        CreditPurchaseRepository.Order processing = order("order-1", "processing", "200", "20.00", "trade-1");
        when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "20.00", "trade-1", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(processing));
        when(creditRepository.changeBalance(42L, new BigDecimal("200"))).thenReturn(Mono.just(new BigDecimal("400")));
        when(creditRepository.createCreditPurchaseTransaction(42L, "order-1", new BigDecimal("200"), new BigDecimal("400"), "购买积分订单：order-1"))
                .thenReturn(Mono.just(99L));
        when(purchaseRepository.markOrderPaid(eq("order-1"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(order("order-1", "paid", "200", "20.00", "trade-1", "0", "200")));

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                .verifyComplete();

        verify(purchaseRepository, never()).claimFirstPurchaseBonus(anyLong(), anyString(), any(BigDecimal.class));
    }

    /** 已支付订单收到重复通知时不得再次改余额或写流水。 */
    @Test
    void shouldIgnoreDuplicatePaidNotification() {        CreditPurchaseRepository.Order paid = order("order-1", "paid", "20", "2.00", "trade-1");
        when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "2.00", "trade-1", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(paid));

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                .verifyComplete();

        verify(creditRepository, never()).changeBalance(anyLong(), any(BigDecimal.class));
        verify(creditRepository, never()).createCreditPurchaseTransaction(anyLong(), anyString(), any(BigDecimal.class), any(BigDecimal.class), anyString());
        verify(eventPublisher, never()).publish(anyLong(), any());
    }

    /** 支付宝应用标识、订单号或金额不匹配时必须拒绝通知。 */
    @Test
    void shouldRejectNotificationWhenCriticalFieldsDoNotMatch() {
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "20", "2.00", null);
        when(purchaseRepository.findOrder(anyString())).thenReturn(Mono.just(pending));

        assertNotificationRejected(notification("other-app", "order-1", "2.00", "trade-1", "TRADE_SUCCESS"));
        assertNotificationRejected(notification("app-id", "other-order", "2.00", "trade-1", "TRADE_SUCCESS"));
        assertNotificationRejected(notification("app-id", "order-1", "3.00", "trade-1", "TRADE_SUCCESS"));

        verify(purchaseRepository, never()).claimOrderForSettlement(anyString(), anyString());
        verify(creditRepository, never()).changeBalance(anyLong(), any(BigDecimal.class));
    }

    /** 支付宝明确关闭交易时应关闭待支付订单且不发放积分。 */
    @Test
    void shouldCloseTradeClosedNotification() {
        CreditPurchaseRepository.Order pending = order("order-1", "pending", "20", "2.00", null);
        when(provider.verifyNotification(any())).thenReturn(Mono.just(notification("app-id", "order-1", "2.00", "trade-1", "TRADE_CLOSED")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(purchaseRepository.closeOrder("order-1")).thenReturn(Mono.empty());

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-1")))
                .verifyComplete();

        verify(purchaseRepository).closeOrder("order-1");
        verify(creditRepository, never()).changeBalance(anyLong(), any(BigDecimal.class));
    }

    /** 微信重复成功通知只入账一次，首充赠送仍在原结算流程内发放。 */
    @Test
    void shouldSettleWechatNotificationOnlyOnceWithFirstPurchaseBonus() {
        CreditPurchaseRepository.Order pending = wechatOrder("order-1", "pending", false);
        CreditPurchaseRepository.Order paid = wechatOrder("order-1", "paid", false);
        when(provider.verifyNotification(any())).thenReturn(Mono.just(wechatNotification("order-1", "2.00", "SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending), Mono.just(paid));
        prepareWechatSettlement();
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(new BigDecimal("50")));
        when(purchaseRepository.claimFirstPurchaseBonus(42L, "order-1", new BigDecimal("10.000000"))).thenReturn(Mono.just(new BigDecimal("10.000000")));
        when(creditRepository.changeBalance(42L, new BigDecimal("10.000000"))).thenReturn(Mono.just(new BigDecimal("130")));
        when(creditRepository.createFirstPurchaseBonusTransaction(eq(42L), eq("order-1"), eq(new BigDecimal("10.000000")), any(), anyString()))
                .thenReturn(Mono.just(100L));

        StepVerifier.create(purchaseService.handleWechatNotification(Map.of()).then(purchaseService.handleWechatNotification(Map.of())))
                .verifyComplete();

        verify(creditRepository).changeBalance(42L, new BigDecimal("20"));
        verify(creditRepository).changeBalance(42L, new BigDecimal("10.000000"));
        verify(purchaseRepository).claimOrderForSettlement("order-1", "trade-1");
        verify(eventPublisher).publish(eq(42L), any());
    }

    /** 微信通知不得为支付宝订单结算，金额不符也不能进入事务。 */
    @Test
    void shouldRejectCrossChannelAndIncorrectWechatAmount() {
        when(provider.verifyNotification(any())).thenReturn(Mono.just(wechatNotification("order-1", "2.00", "SUCCESS")));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(order("order-1", "pending", "20", "2.00", null)));
        StepVerifier.create(purchaseService.handleWechatNotification(Map.of())).expectError(BusinessException.class).verify();

        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(wechatOrder("order-1", "pending", false)));
        when(provider.verifyNotification(any())).thenReturn(Mono.just(wechatNotification("order-1", "3.00", "SUCCESS")));
        StepVerifier.create(purchaseService.handleWechatNotification(Map.of())).expectError(BusinessException.class).verify();
        verify(purchaseRepository, never()).claimOrderForSettlement(anyString(), anyString());
    }

    /** 过期时查到微信支付成功必须补发积分，不能关闭已经付款的订单。 */
    @Test
    void shouldSettleExpiredWechatOrderFoundPaid() {
        CreditPurchaseRepository.Order expired = wechatOrder("order-1", "pending", true);
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(expired));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(expired));
        when(provider.queryOrder("order-1")).thenReturn(Mono.just(wechatNotification("order-1", "2.00", "SUCCESS")));
        prepareWechatSettlement();

        StepVerifier.create(purchaseService.getOrderStatus("order-1")).expectNextCount(1).verifyComplete();
        verify(creditRepository).changeBalance(42L, new BigDecimal("20"));
        verify(provider, never()).closePayment(anyString());
        verify(purchaseRepository, never()).closeExpiredOrder(anyString());
    }

    /** 取消微信订单时，查单或关单失败均不得修改本地状态。 */
    @Test
    void shouldKeepWechatOrderPendingWhenCancellationIsUncertain() {
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(wechatOrder("order-1", "pending", false)));
        when(provider.queryOrder("order-1")).thenReturn(Mono.error(new IllegalStateException("模拟网络超时")));
        StepVerifier.create(purchaseService.cancelOrder("order-1")).expectError().verify();
        verify(provider, never()).closePayment(anyString());

        when(provider.queryOrder("order-1")).thenReturn(Mono.just(wechatNotification("order-1", "2.00", "NOTPAY")));
        when(provider.closePayment("order-1")).thenReturn(Mono.error(new IllegalStateException("模拟关单结果不明")));
        StepVerifier.create(purchaseService.cancelOrder("order-1")).expectError().verify();
        verify(purchaseRepository, never()).cancelOrder(anyString(), anyLong());
    }

    /** 微信已收款但回调未达时，取消动作必须补单，不能执行关单。 */
    @Test
    void shouldSettleBeforeRejectingCancellationOfPaidWechatOrder() {
        CreditPurchaseRepository.Order pending = wechatOrder("order-1", "pending", false);
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(pending));
        when(purchaseRepository.findOrder("order-1")).thenReturn(Mono.just(pending));
        when(provider.queryOrder("order-1")).thenReturn(Mono.just(wechatNotification("order-1", "2.00", "SUCCESS")));
        prepareWechatSettlement();

        StepVerifier.create(purchaseService.cancelOrder("order-1")).expectError(BusinessException.class).verify();
        verify(creditRepository).changeBalance(42L, new BigDecimal("20"));
        verify(provider, never()).closePayment(anyString());
        verify(purchaseRepository, never()).cancelOrder(anyString(), anyLong());
    }

    /** 重新打开已过期微信订单时，查单失败不能直接关闭本地订单。 */
    @Test
    void shouldKeepExpiredWechatOrderWhenReissuingPaymentFailsToQuery() {
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(wechatOrder("order-1", "pending", true)));
        when(provider.queryOrder("order-1")).thenReturn(Mono.error(new IllegalStateException("模拟查单失败")));
        StepVerifier.create(purchaseService.getOrderPayment("order-1")).expectError().verify();
        verify(purchaseRepository, never()).closeExpiredOrder(anyString());
        verify(provider, never()).createPayment(any());
    }

    /** 微信关单成功后才允许关闭本地过期订单。 */
    @Test
    void shouldCloseExpiredWechatOrderAfterRemoteClosure() {
        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(wechatOrder("order-1", "pending", true)), Mono.just(wechatOrder("order-1", "closed", true)));
        when(provider.queryOrder("order-1")).thenReturn(Mono.just(wechatNotification("order-1", "2.00", "NOTPAY")));
        when(provider.closePayment("order-1")).thenReturn(Mono.error(new IllegalStateException("模拟关单失败")));
        StepVerifier.create(purchaseService.getOrderStatus("order-1")).expectError().verify();
        verify(purchaseRepository, never()).closeExpiredOrder(anyString());

        when(purchaseRepository.findOrder("order-1", 42L)).thenReturn(Mono.just(wechatOrder("order-1", "pending", true)), Mono.just(wechatOrder("order-1", "closed", true)));
        when(provider.closePayment("order-1")).thenReturn(Mono.empty());
        when(purchaseRepository.closeExpiredOrder("order-1")).thenReturn(Mono.empty());
        StepVerifier.create(purchaseService.getOrderStatus("order-1")).assertNext(status -> assertEquals("closed", status.status())).verifyComplete();
        verify(purchaseRepository).closeExpiredOrder("order-1");
    }

    /** 后台扫描不依赖当前登录用户，单笔查单失败也继续处理后续订单。 */
    @Test
    void shouldReconcileNextWechatOrderAfterOneFailure() {
        when(purchaseRepository.listPendingWechatOrders(eq(0L), any(), eq(100))).thenReturn(Mono.just(List.of(
                wechatOrder("order-1", "pending", true), wechatOrder("order-2", "pending", true))));
        when(provider.queryOrder("order-1")).thenReturn(Mono.error(new IllegalStateException("模拟第一笔查单失败")));
        when(provider.queryOrder("order-2")).thenReturn(Mono.empty());
        when(provider.closePayment("order-2")).thenReturn(Mono.empty());
        when(purchaseRepository.closeExpiredOrder("order-2")).thenReturn(Mono.empty());
        when(purchaseRepository.findOrder("order-2", 42L)).thenReturn(Mono.just(wechatOrder("order-2", "closed", true)));

        StepVerifier.create(purchaseService.reconcileWechatOrders().contextWrite(context -> new TeamScope(9L, "member").apply(context))).verifyComplete();
        verify(purchaseRepository).closeExpiredOrder("order-2");
        verify(purchaseRepository, never()).closeExpiredOrder("order-1");
        verify(currentUserProvider, never()).currentUserId();
    }

    /** 准备微信主入账及零首充赠送的成功事务。 */
    private void prepareWechatSettlement() {
        when(purchaseRepository.claimOrderForSettlement("order-1", "trade-1")).thenReturn(Mono.just(wechatOrder("order-1", "processing", false)));
        when(creditRepository.changeBalance(42L, new BigDecimal("20"))).thenReturn(Mono.just(new BigDecimal("120")));
        when(creditRepository.createCreditPurchaseTransaction(eq(42L), eq("order-1"), eq(new BigDecimal("20")), any(), anyString())).thenReturn(Mono.just(99L));
        when(purchaseRepository.markOrderPaid(eq("order-1"), any())).thenReturn(Mono.just(wechatOrder("order-1", "paid", false)));
    }

    /** 构造属于平台钱包的微信订单。 */
    private CreditPurchaseRepository.Order wechatOrder(String orderNo, String status, boolean expired) {
        return new CreditPurchaseRepository.Order(1L, orderNo, 42L, 7L, new BigDecimal("20"), new BigDecimal("2.00"),
                0L, "wechat", status, "pending".equals(status) ? null : "trade-1", OffsetDateTime.now().plusMinutes(expired ? -1 : 10),
                "paid".equals(status) ? OffsetDateTime.now() : null, OffsetDateTime.now(), BigDecimal.ZERO, new BigDecimal("20"));
    }

    /** 构造已经由渠道验签的微信交易状态。 */
    private PaymentProvider.PaymentNotification wechatNotification(String orderNo, String amount, String status) {
        return new PaymentProvider.PaymentNotification("wechat", "app-id", orderNo, new BigDecimal(amount), "trade-1", status, OffsetDateTime.now());
    }

    /** 未配置前端公开地址时不得构造未经确认的同步回跳地址。 */
    @Test
    void shouldRejectMissingFrontendReturnUrl() {
        properties.getApp().setFrontendBaseUrl("");

        assertThrows(BusinessException.class, () -> purchaseService.frontendReturnUrl("order-1"));
    }

    /** 同步回跳地址必须是没有附加路径、查询参数和片段的HTTP(S)根地址。 */
    @Test
    void shouldRejectUnsafeFrontendReturnUrl() {
        for (String baseUrl : new String[]{"javascript:alert(1)", "file:///tmp/frontend", "https://example.com/app", "https://example.com?next=evil"}) {
            properties.getApp().setFrontendBaseUrl(baseUrl);
            assertThrows(BusinessException.class, () -> purchaseService.frontendReturnUrl("order-1"));
        }
    }

    /** 有效前端根地址应生成购买页同步回跳地址。 */
    @Test
    void shouldBuildFrontendReturnUrl() {
        properties.getApp().setFrontendBaseUrl("https://example.com/");

        assertEquals("https://example.com/credits/purchase?orderNo=order-1", purchaseService.frontendReturnUrl("order-1"));
    }

    /** 构造测试商品。 */
    private CreditPurchaseRepository.Product product(Long id, String credits, String priceAmount, boolean enabled) {
        return product(id, credits, "0", priceAmount, enabled);
    }

    /** 构造带赠送积分的测试商品。 */
    private CreditPurchaseRepository.Product product(Long id, String credits, String bonusCredits, String priceAmount, boolean enabled) {
        return new CreditPurchaseRepository.Product(id, new BigDecimal(credits), new BigDecimal(bonusCredits), new BigDecimal(priceAmount), 10, enabled);
    }

    /** 构造测试订单，默认商品没有自带赠送。 */
    private CreditPurchaseRepository.Order order(String orderNo, String status, String credits, String priceAmount, String providerTradeNo) {
        return order(orderNo, status, credits, priceAmount, providerTradeNo, "0", credits);
    }

    /** 构造带首充赠送积分的测试订单。 */
    private CreditPurchaseRepository.Order order(String orderNo, String status, String credits, String priceAmount, String providerTradeNo,
                                                 String firstPurchaseBonusCredits) {
        return order(orderNo, status, credits, priceAmount, providerTradeNo, firstPurchaseBonusCredits, credits);
    }

    /** 构造带商品基础积分快照的测试订单。 */
    private CreditPurchaseRepository.Order order(String orderNo, String status, String credits, String priceAmount, String providerTradeNo,
                                                 String firstPurchaseBonusCredits, String baseCredits) {
        return new CreditPurchaseRepository.Order(1L, orderNo, 42L, 7L, new BigDecimal(credits), new BigDecimal(priceAmount),
                0L, "alipay", status, providerTradeNo, OffsetDateTime.now().plusMinutes(10),
                "paid".equals(status) ? OffsetDateTime.now() : null, OffsetDateTime.now(), new BigDecimal(firstPurchaseBonusCredits),
                new BigDecimal(baseCredits));
    }

    /** 构造已验签的支付宝通知。 */
    private PaymentProvider.PaymentNotification notification(String appId, String orderNo, String amount,
                                                             String tradeNo, String tradeStatus) {
        return new PaymentProvider.PaymentNotification("alipay", appId, orderNo, new BigDecimal(amount), tradeNo, tradeStatus, OffsetDateTime.now());
    }

    /** 断言通知被服务端拒绝。 */
    private void assertNotificationRejected(PaymentProvider.PaymentNotification paymentNotification) {
        when(provider.verifyNotification(any())).thenReturn(Mono.just(paymentNotification));
        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", paymentNotification.orderNo())))
                .expectError(BusinessException.class)
                .verify();
    }

    /** 清理循环测试中每次结算的 Mockito 交互和桩。 */
    private void resetSettlementMocks() {
        org.mockito.Mockito.clearInvocations(provider, purchaseRepository, creditRepository, eventPublisher);
    }

    /** 购买生图畅享卡应创建 image_pass 订单、激活权益卡、发放附赠积分，且不触发或不消耗首充赠送。 */
    @Test
    void shouldCreateAndSettleImagePassOrderWithoutFirstPurchaseBonus() {
        ImagePassRepository imagePassRepository = mock(ImagePassRepository.class);
        ImagePassService imagePassService = mock(ImagePassService.class);
        purchaseService.setImagePassSupport(imagePassRepository, imagePassService);

        ImagePassRepository.Product passProduct = new ImagePassRepository.Product(
                9L, "生图畅享月卡", "每日99张", new BigDecimal("99.00"), 30, 99,
                List.of(), "2K", new BigDecimal("50"), 10, true);
        CreditPurchaseRepository.Order pendingPassOrder = new CreditPurchaseRepository.Order(
                10L, "order-pass-1", 42L, null, new BigDecimal("50"), new BigDecimal("99.00"),
                0L, "wechat", "pending", null, OffsetDateTime.now().plusMinutes(10),
                null, OffsetDateTime.now(), BigDecimal.ZERO, BigDecimal.ZERO,
                "image_pass", 9L, "生图畅享月卡");

        when(imagePassRepository.findProduct(9L)).thenReturn(Mono.just(passProduct));
        when(imagePassService.validateUserCanPurchaseProduct(42L, 9L)).thenReturn(Mono.empty());
        when(purchaseRepository.createImagePassOrder(anyString(), eq(42L), eq(passProduct), eq("wechat"), any(OffsetDateTime.class)))
                .thenReturn(Mono.just(pendingPassOrder));
        when(provider.createPayment(any())).thenReturn(Mono.just("weixin://wxpay/bizpayurl?pr=pass"));

        StepVerifier.create(purchaseService.createImagePassOrder(
                        new ImagePassDtos.CreateImagePassOrderRequest(9L, "wechat"))
                        .contextWrite(TeamScope.PLATFORM::apply))
                .expectNextMatches(resp -> "order-pass-1".equals(resp.orderNo()) && "99.00".equals(resp.priceAmount()))
                .verifyComplete();

        when(provider.verifyNotification(any())).thenReturn(Mono.just(new PaymentProvider.PaymentNotification(
                "wechat", "app-id", "order-pass-1", new BigDecimal("99.00"), "wx-trade-1", "SUCCESS", OffsetDateTime.now())));
        when(purchaseRepository.findOrder("order-pass-1")).thenReturn(Mono.just(pendingPassOrder));
        when(purchaseRepository.claimOrderForSettlement("order-pass-1", "wx-trade-1")).thenReturn(Mono.just(pendingPassOrder));
        when(imagePassService.activatePassFromOrder(42L, 9L, "order-pass-1")).thenReturn(Mono.empty());
        when(creditRepository.changeBalance(42L, new BigDecimal("50"))).thenReturn(Mono.just(new BigDecimal("150")));
        when(creditRepository.createCreditPurchaseTransaction(eq(42L), eq("order-pass-1"), eq(new BigDecimal("50")),
                eq(new BigDecimal("150")), anyString())).thenReturn(Mono.just(1L));
        when(purchaseRepository.markOrderPaid(eq("order-pass-1"), any())).thenReturn(Mono.just(pendingPassOrder));

        StepVerifier.create(purchaseService.handleWechatNotification(Map.of("order", "order-pass-1")))
                .verifyComplete();

        verify(imagePassService).activatePassFromOrder(42L, 9L, "order-pass-1");
        verify(creditRepository).changeBalance(42L, new BigDecimal("50"));
        verify(purchaseRepository, never()).claimFirstPurchaseBonus(anyLong(), anyString(), any());
    }

    /** 新增/编辑积分商品关联不存在的生图畅享卡应拒绝；关联已存在（含未上架赠卡）的畅享卡应成功。 */
    @Test
    void shouldValidateAndAllowUnlistedGiftImagePassOnCreditProduct() {
        ImagePassRepository imagePassRepository = mock(ImagePassRepository.class);
        ImagePassService imagePassService = mock(ImagePassService.class);
        purchaseService.setImagePassSupport(imagePassRepository, imagePassService);

        ImagePassRepository.Product unlistedGiftPass = new ImagePassRepository.Product(
                15L, "专属赠卡", "仅随积分套餐赠送", new BigDecimal("99.00"), 30, 50,
                List.of(), "2K", new BigDecimal("20"), 10, false);
        CreditPurchaseRepository.GiftImagePass giftSummary = new CreditPurchaseRepository.GiftImagePass(
                15L, "专属赠卡", "仅随积分套餐赠送", 30, 50, List.of(), "2K");
        CreditPurchaseRepository.Product savedProduct = new CreditPurchaseRepository.Product(
                8L, new BigDecimal("1000"), BigDecimal.ZERO, new BigDecimal("100.00"), 10, true, 15L, giftSummary);

        when(imagePassRepository.findProduct(999L)).thenReturn(Mono.empty());
        when(imagePassRepository.findProduct(15L)).thenReturn(Mono.just(unlistedGiftPass));
        when(purchaseRepository.createProduct(
                new BigDecimal("1000"), BigDecimal.ZERO, new BigDecimal("100.00"), 10, true, 15L))
                .thenReturn(Mono.just(savedProduct));
        when(purchaseRepository.updateProduct(
                8L, new BigDecimal("1000"), BigDecimal.ZERO, new BigDecimal("100.00"), 10, true, 15L))
                .thenReturn(Mono.just(savedProduct));

        StepVerifier.create(purchaseService.createProduct(new PaymentDtos.CreateCreditProductRequest(
                        new BigDecimal("1000"), BigDecimal.ZERO, new BigDecimal("100.00"), 10, true, 999L))
                        .contextWrite(TeamScope.PLATFORM::apply))
                .expectErrorSatisfies(error -> assertEquals(ErrorCode.RESOURCE_NOT_FOUND, ((BusinessException) error).getCode()))
                .verify();

        StepVerifier.create(purchaseService.createProduct(new PaymentDtos.CreateCreditProductRequest(
                        new BigDecimal("1000"), BigDecimal.ZERO, new BigDecimal("100.00"), 10, true, 15L))
                        .contextWrite(TeamScope.PLATFORM::apply))
                .assertNext(resp -> {
                    assertEquals(15L, resp.giftImagePassProductId());
                    assertEquals("专属赠卡", resp.giftImagePass().name());
                    assertEquals(30, resp.giftImagePass().durationDays());
                })
                .verifyComplete();

        StepVerifier.create(purchaseService.updateProduct(new PaymentDtos.UpdateCreditProductRequest(
                        8L, new BigDecimal("1000"), BigDecimal.ZERO, new BigDecimal("100.00"), 10, true, 15L))
                        .contextWrite(TeamScope.PLATFORM::apply))
                .assertNext(resp -> assertEquals(15L, resp.giftImagePassProductId()))
                .verifyComplete();
    }

    /** 购买关联生图畅享卡的积分商品应写入畅享卡快照，结算时同事务发积分、首充赠送并激活畅享卡。 */
    @Test
    void shouldCreateAndSettleCreditOrderWithGiftImagePass() {
        ImagePassRepository imagePassRepository = mock(ImagePassRepository.class);
        ImagePassService imagePassService = mock(ImagePassService.class);
        purchaseService.setImagePassSupport(imagePassRepository, imagePassService);

        ImagePassRepository.Product giftPass = new ImagePassRepository.Product(
                15L, "专属赠卡", "仅随积分套餐赠送", new BigDecimal("99.00"), 30, 50,
                List.of(), "2K", new BigDecimal("20"), 10, false);
        CreditPurchaseRepository.GiftImagePass giftSummary = new CreditPurchaseRepository.GiftImagePass(
                15L, "专属赠卡", "仅随积分套餐赠送", 30, 50, List.of(), "2K");
        CreditPurchaseRepository.Product product = new CreditPurchaseRepository.Product(
                8L, new BigDecimal("200"), BigDecimal.ZERO, new BigDecimal("20.00"), 10, true, 15L, giftSummary);
        CreditPurchaseRepository.Order pendingOrder = new CreditPurchaseRepository.Order(
                20L, "order-gift-1", 42L, 8L, new BigDecimal("200"), new BigDecimal("20.00"),
                0L, "alipay", "pending", null, OffsetDateTime.now().plusMinutes(10),
                null, OffsetDateTime.now(), BigDecimal.ZERO, new BigDecimal("200"),
                "credit", 15L, "专属赠卡");
        CreditPurchaseRepository.Order processingOrder = new CreditPurchaseRepository.Order(
                20L, "order-gift-1", 42L, 8L, new BigDecimal("200"), new BigDecimal("20.00"),
                0L, "alipay", "processing", "ali-trade-gift", OffsetDateTime.now().plusMinutes(10),
                null, OffsetDateTime.now(), BigDecimal.ZERO, new BigDecimal("200"),
                "credit", 15L, "专属赠卡");
        CreditPurchaseRepository.Order paidOrder = new CreditPurchaseRepository.Order(
                20L, "order-gift-1", 42L, 8L, new BigDecimal("200"), new BigDecimal("20.00"),
                0L, "alipay", "paid", "ali-trade-gift", OffsetDateTime.now().plusMinutes(10),
                OffsetDateTime.now(), OffsetDateTime.now(), new BigDecimal("100.000000"), new BigDecimal("200"),
                "credit", 15L, "专属赠卡");

        when(purchaseRepository.findProduct(8L)).thenReturn(Mono.just(product));
        when(imagePassRepository.findProduct(15L)).thenReturn(Mono.just(giftPass));
        when(purchaseRepository.createOrder(anyString(), eq(42L), eq(8L), eq(new BigDecimal("200")),
                eq(new BigDecimal("200")), eq(new BigDecimal("20.00")), eq("alipay"),
                any(OffsetDateTime.class), eq(giftPass))).thenReturn(Mono.just(pendingOrder));
        when(provider.createPayment(any())).thenReturn(Mono.just("https://openapi.alipay.com/gateway.do?gift=1"));

        StepVerifier.create(purchaseService.createOrder(new PaymentDtos.CreateCreditOrderRequest(8L, "alipay"))
                        .contextWrite(TeamScope.PLATFORM::apply))
                .expectNextMatches(resp -> "order-gift-1".equals(resp.orderNo()))
                .verifyComplete();

        when(provider.verifyNotification(any())).thenReturn(Mono.just(
                notification("app-id", "order-gift-1", "20.00", "ali-trade-gift", "TRADE_SUCCESS")));
        when(purchaseRepository.findOrder("order-gift-1")).thenReturn(Mono.just(pendingOrder));
        when(purchaseRepository.claimOrderForSettlement("order-gift-1", "ali-trade-gift")).thenReturn(Mono.just(processingOrder));
        when(creditRepository.getFirstPurchaseBonusPercent()).thenReturn(Mono.just(new BigDecimal("50")));
        when(purchaseRepository.claimFirstPurchaseBonus(42L, "order-gift-1", new BigDecimal("100.000000")))
                .thenReturn(Mono.just(new BigDecimal("100.000000")));
        when(creditRepository.changeBalance(42L, new BigDecimal("200"))).thenReturn(Mono.just(new BigDecimal("200")));
        when(creditRepository.changeBalance(42L, new BigDecimal("100.000000"))).thenReturn(Mono.just(new BigDecimal("300")));
        when(creditRepository.createCreditPurchaseTransaction(42L, "order-gift-1", new BigDecimal("200"),
                new BigDecimal("200"), "购买积分订单：order-gift-1")).thenReturn(Mono.just(1L));
        when(creditRepository.createFirstPurchaseBonusTransaction(42L, "order-gift-1",
                new BigDecimal("100.000000"), new BigDecimal("300"), "首充赠送（50%）：order-gift-1")).thenReturn(Mono.just(2L));
        when(imagePassService.activatePassFromOrder(42L, 15L, "order-gift-1", "购买积分商品附赠"))
                .thenReturn(Mono.empty());
        when(purchaseRepository.markOrderPaid(eq("order-gift-1"), any(OffsetDateTime.class))).thenReturn(Mono.just(paidOrder));

        StepVerifier.create(purchaseService.handleAlipayNotification(Map.of("out_trade_no", "order-gift-1")))
                .verifyComplete();

        verify(creditRepository).changeBalance(42L, new BigDecimal("200"));
        verify(creditRepository).changeBalance(42L, new BigDecimal("100.000000"));
        // 畅享卡自身的 bonusCredits(20) 不应叠加发放
        verify(creditRepository, never()).changeBalance(42L, new BigDecimal("20"));
        verify(imagePassService).activatePassFromOrder(42L, 15L, "order-gift-1", "购买积分商品附赠");
    }

    /** 收入概览应按 1 元 = 10 积分折算已消耗金额，并按收入合计减去已消耗金额计算剩余金额。 */
    @Test
    void shouldCalculateConsumedAndRemainingAmountsInRevenueOverview() {
        java.time.LocalDate startDate = java.time.LocalDate.of(2026, 12, 1);
        java.time.LocalDate endDate = java.time.LocalDate.of(2026, 12, 22);
        when(purchaseRepository.getRevenueSummary(any())).thenReturn(Mono.just(new CreditPurchaseRepository.RevenueSummary(
                new BigDecimal("100.00"), 3L, new BigDecimal("1000"), new BigDecimal("50"),
                new BigDecimal("100"), new BigDecimal("1150"))));
        when(purchaseRepository.getConsumedCredits(any())).thenReturn(Mono.just(new BigDecimal("250.56")));
        when(purchaseRepository.listRevenueByPaymentMethod(any())).thenReturn(reactor.core.publisher.Flux.empty());
        when(purchaseRepository.listMonthlyRevenue(any())).thenReturn(reactor.core.publisher.Flux.empty());

        StepVerifier.create(purchaseService.getAdminRevenueOverview(null, startDate, endDate)
                        .contextWrite(TeamScope.PLATFORM::apply))
                .assertNext(response -> {
                    assertEquals("100.00", response.totalRevenue());
                    assertEquals("25.06", response.consumedAmount());
                    assertEquals("74.94", response.remainingAmount());
                })
                .verifyComplete();

        when(purchaseRepository.getRevenueSummary(any())).thenReturn(Mono.just(new CreditPurchaseRepository.RevenueSummary(
                new BigDecimal("10.00"), 1L, new BigDecimal("100"), BigDecimal.ZERO,
                BigDecimal.ZERO, new BigDecimal("100"))));
        when(purchaseRepository.getConsumedCredits(any())).thenReturn(Mono.just(new BigDecimal("150")));

        StepVerifier.create(purchaseService.getAdminRevenueOverview(42L, startDate, endDate)
                        .contextWrite(TeamScope.PLATFORM::apply))
                .assertNext(response -> {
                    assertEquals("10.00", response.totalRevenue());
                    assertEquals("15.00", response.consumedAmount());
                    assertEquals("-5.00", response.remainingAmount());
                })
                .verifyComplete();
    }
}
