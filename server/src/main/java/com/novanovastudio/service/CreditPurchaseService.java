package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.CreditDtos;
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
import org.springframework.beans.factory.annotation.Autowired;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * 平台积分商品、购买订单和支付结算服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-27 14:30
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CreditPurchaseService {

    /** 支付宝和微信的成功交易状态。 */
    private static final List<String> SUCCESS_STATUSES = List.of("TRADE_SUCCESS", "TRADE_FINISHED", "SUCCESS");
    /** 支付渠道明确关闭的交易状态。 */
    private static final List<String> CLOSED_STATUSES = List.of("TRADE_CLOSED", "CLOSED");
    /** 购买订单有效期。 */
    private static final long ORDER_EXPIRATION_MINUTES = 15;
    /** 支付渠道查单节流键前缀。 */
    private static final String QUERY_THROTTLE_KEY_PREFIX = "credit:order-query:";
    /** 同一订单最短查单间隔。 */
    private static final Duration QUERY_THROTTLE_WINDOW = Duration.ofSeconds(5);
    /** 订单列表单次最多返回条数。 */
    private static final int MAX_ORDER_PAGE_SIZE = 100;
    /** 平台积分兑换口径：1 元等于 10 积分。 */
    private static final BigDecimal CREDITS_PER_YUAN = BigDecimal.TEN;
    /** 收入统计业务时区。 */
    private static final ZoneId REVENUE_TIME_ZONE = ZoneId.of("Asia/Shanghai");
    /** 收入月度趋势的月份格式。 */
    private static final DateTimeFormatter REVENUE_MONTH_FORMATTER = DateTimeFormatter.ofPattern("yyyy-MM");

    /** 商品订单仓储。 */
    private final CreditPurchaseRepository purchaseRepository;
    /** 积分仓储。 */
    private final CreditRepository creditRepository;
    /** 用户仓储。 */
    private final UserRepository userRepository;
    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;
    /** 支付提供方注册表。 */
    private final PaymentProviderRegistry providerRegistry;
    /** 响应式事务操作器。 */
    private final TransactionalOperator transactionalOperator;
    /** 积分余额事件发布器。 */
    private final AiTaskEventPublisher eventPublisher;
    /** 应用支付配置。 */
    private final NovanovaProperties properties;
    /** Redis模板。 */
    private final ReactiveStringRedisTemplate redisTemplate;
    /** 积分购买成功通知邮件服务。 */
    private final CreditPurchaseMailService creditPurchaseMailService;

    /** 生图畅享卡仓储（可选注入，兼容仅测积分的单元测试）。 */
    @Autowired(required = false)
    private ImagePassRepository imagePassRepository;

    /** 生图畅享卡业务服务（可选注入，兼容仅测积分的单元测试）。 */
    @Autowired(required = false)
    private ImagePassService imagePassService;

    /** 测试用注入生图畅享卡依赖。 */
    void setImagePassSupport(ImagePassRepository imagePassRepository, ImagePassService imagePassService) {
        this.imagePassRepository = imagePassRepository;
        this.imagePassService = imagePassService;
    }

    /**
     * 查询当前用户的首充赠送状态。
     *
     * @return Mono<FirstPurchaseBonusStatusResponse> 比例、是否开启、是否仍可享和弹窗是否已展示
     */
    public Mono<CreditDtos.FirstPurchaseBonusStatusResponse> getFirstPurchaseBonusStatus() {
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId()
                .flatMap(userId -> Mono.zip(creditRepository.getFirstPurchaseBonusPercent().defaultIfEmpty(BigDecimal.ZERO),
                                purchaseRepository.hasPaidPurchaseOrder(userId),
                                userRepository.hasSeenFirstPurchaseBonusNotice(userId))
                        .map(tuple -> {
                            BigDecimal percent = tuple.getT1();
                            boolean enabled = percent.signum() > 0;
                            return new CreditDtos.FirstPurchaseBonusStatusResponse(percent, enabled, enabled && !Boolean.TRUE.equals(tuple.getT2()), Boolean.TRUE.equals(tuple.getT3()));
                        }))));
    }

    /**
     * 标记首充赠送弹窗已展示，仅影响弹窗，不消耗赠送资格。
     *
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> acknowledgeFirstPurchaseBonus() {
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId()
                .flatMap(userId -> userRepository.markFirstPurchaseBonusNoticeSeen(userId))));
    }

    /**
     * 查询当前启用的积分商品及可用支付方式。
     *
     * @return Mono<CreditProductListResponse> 商品列表与可用支付方式
     */
    public Mono<PaymentDtos.CreditProductListResponse> listProducts() {
        return requirePlatform().then(Mono.defer(() -> purchaseRepository.listEnabledProducts().map(products ->
                new PaymentDtos.CreditProductListResponse(
                        products.stream().map(this::productResponse).toList(),
                        providerRegistry.availableMethods()))));
    }

    /**
     * 查询管理员可配置的全部积分商品。
     *
     * @return Mono<List<CreditProductResponse>> 商品列表
     */
    public Mono<List<PaymentDtos.CreditProductResponse>> listAllProducts() {
        return requirePlatform().then(Mono.defer(() -> purchaseRepository.listAllProducts().map(products -> products.stream().map(this::productResponse).toList())));
    }

    /**
     * 创建积分商品。
     *
     * @param request CreateCreditProductRequest 商品参数
     * @return Mono<CreditProductResponse> 创建后的商品
     */
    public Mono<PaymentDtos.CreditProductResponse> createProduct(PaymentDtos.CreateCreditProductRequest request) {
        validateProduct(request.credits(), request.bonusCredits(), request.priceAmount(), request.sortOrder());
        validateEnabled(request.enabled());
        return requirePlatform().then(Mono.defer(() -> validateGiftImagePass(request.giftImagePassProductId())
                .then(Mono.defer(() -> purchaseRepository.createProduct(
                                request.credits(), request.bonusCredits(), request.priceAmount(),
                                request.sortOrder(), request.enabled(), request.giftImagePassProductId())
                        .map(this::productResponse)))));
    }

    /**
     * 修改积分商品配置。
     *
     * @param request UpdateCreditProductRequest 商品参数
     * @return Mono<CreditProductResponse> 修改后的商品
     */
    public Mono<PaymentDtos.CreditProductResponse> updateProduct(PaymentDtos.UpdateCreditProductRequest request) {
        validateProduct(request.credits(), request.bonusCredits(), request.priceAmount(), request.sortOrder());
        validateEnabled(request.enabled());
        return requirePlatform().then(Mono.defer(() -> validateGiftImagePass(request.giftImagePassProductId())
                .then(Mono.defer(() -> purchaseRepository.updateProduct(
                                request.id(), request.credits(), request.bonusCredits(), request.priceAmount(),
                                request.sortOrder(), request.enabled(), request.giftImagePassProductId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "积分商品不存在")))
                        .map(this::productResponse)))));
    }

    /**
     * 修改积分商品启用状态。
     *
     * @param request UpdateCreditProductStatusRequest 商品状态参数
     * @return Mono<CreditProductResponse> 修改后的商品
     */
    public Mono<PaymentDtos.CreditProductResponse> updateProductStatus(PaymentDtos.UpdateCreditProductStatusRequest request) {
        validateEnabled(request.enabled());
        return requirePlatform().then(Mono.defer(() -> purchaseRepository.updateProductStatus(request.id(), request.enabled())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "积分商品不存在")))
                .map(this::productResponse)));
    }

    /**
     * 创建当前用户的积分支付订单并生成支付表单。
     *
     * @param request CreateCreditOrderRequest 商品和支付方式
     * @return Mono<CreateCreditOrderResponse> 平台订单和支付表单
     */
    public Mono<PaymentDtos.CreateCreditOrderResponse> createOrder(PaymentDtos.CreateCreditOrderRequest request) {
        String paymentMethod = normalizePaymentMethod(request.paymentMethod());
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId().zipWith(
                        purchaseRepository.findProduct(request.productId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "积分商品不存在"))))))
                .flatMap(tuple -> {
                    PaymentProvider provider = providerRegistry.require(paymentMethod);
                    provider.ensureConfigured();
                    Long userId = tuple.getT1();
                    CreditPurchaseRepository.Product product = tuple.getT2();
                    if (!product.enabled()) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "积分商品已停用");
                    String orderNo = createOrderNo();
                    OffsetDateTime expiresAt = OffsetDateTime.now().plusMinutes(ORDER_EXPIRATION_MINUTES);
                    Mono<CreditPurchaseRepository.Order> createdOrderMono;
                    if (product.giftImagePassProductId() != null) {
                        if (imagePassRepository == null) {
                            return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "生图畅享卡服务未初始化"));
                        }
                        createdOrderMono = imagePassRepository.findProduct(product.giftImagePassProductId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "关联的生图畅享卡商品不存在")))
                                .flatMap(giftPass -> purchaseRepository.createOrder(
                                        orderNo, userId, product.id(), product.credits(), product.totalCredits(),
                                        product.priceAmount(), paymentMethod, expiresAt, giftPass));
                    } else {
                        createdOrderMono = purchaseRepository.createOrder(
                                orderNo, userId, product.id(), product.credits(), product.totalCredits(),
                                product.priceAmount(), paymentMethod, expiresAt);
                    }
                    return createdOrderMono
                            .flatMap(order -> provider.createPayment(new PaymentProvider.PaymentOrder(order.orderNo(),
                                            orderSubject(order.credits()), order.priceAmount(), order.expiresAt()))
                                    .map(paymentUrl -> orderResponse(order, paymentUrl)));
                })
                .doOnSuccess(response -> log.info("创建积分购买订单成功: orderNo={}, paymentMethod={}", response.orderNo(), response.paymentMethod()));
    }

    /**
     * 创建当前用户的生图畅享卡支付订单并生成支付表单。
     *
     * @param request CreateImagePassOrderRequest 畅享卡商品与支付方式
     * @return Mono<CreateCreditOrderResponse> 平台订单和支付表单
     */
    public Mono<PaymentDtos.CreateCreditOrderResponse> createImagePassOrder(ImagePassDtos.CreateImagePassOrderRequest request) {
        if (imagePassRepository == null || imagePassService == null) {
            return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "生图畅享卡服务未初始化"));
        }
        String paymentMethod = normalizePaymentMethod(request.paymentMethod());
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId().zipWith(
                        imagePassRepository.findProduct(request.productId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "生图畅享卡商品不存在"))))))
                .flatMap(tuple -> {
                    PaymentProvider provider = providerRegistry.require(paymentMethod);
                    provider.ensureConfigured();
                    Long userId = tuple.getT1();
                    ImagePassRepository.Product product = tuple.getT2();
                    if (!product.enabled()) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "生图畅享卡商品已停用"));
                    }
                    return imagePassService.validateUserCanPurchaseProduct(userId, product.id())
                            .then(Mono.defer(() -> {
                                String orderNo = createOrderNo();
                                OffsetDateTime expiresAt = OffsetDateTime.now().plusMinutes(ORDER_EXPIRATION_MINUTES);
                                return purchaseRepository.createImagePassOrder(
                                                orderNo, userId, product, paymentMethod, expiresAt)
                                        .flatMap(order -> provider.createPayment(new PaymentProvider.PaymentOrder(
                                                        order.orderNo(), orderSubject(order), order.priceAmount(), order.expiresAt()))
                                                .map(paymentUrl -> orderResponse(order, paymentUrl)));
                            }));
                })
                .doOnSuccess(response -> log.info("创建生图畅享卡订单成功: orderNo={}, paymentMethod={}",
                        response.orderNo(), response.paymentMethod()));
    }

    /**
     * 查询当前用户订单状态，并对待支付订单执行渠道补偿查询。
     *
     * @param orderNo String 平台订单号
     * @return Mono<CreditOrderStatusResponse> 订单状态
     */
    public Mono<PaymentDtos.CreditOrderStatusResponse> getOrderStatus(String orderNo) {
        if (orderNo == null || orderNo.isBlank() || orderNo.length() > 64) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "订单号无效"));
        }
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId().flatMap(userId -> purchaseRepository.findOrder(orderNo, userId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "积分购买订单不存在")))
                        .flatMap(this::refreshOrderStatus))));
    }

    /**
     * 查询当前用户最近的积分购买订单。
     *
     * @param limit int 返回条数
     * @return Mono<CreditOrderListResponse> 订单列表
     */
    public Mono<PaymentDtos.CreditOrderListResponse> listOrders(int limit) {
        int pageSize = Math.min(Math.max(limit, 1), MAX_ORDER_PAGE_SIZE);
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId()
                .flatMap(userId -> purchaseRepository.listOrders(userId, pageSize))
                .map(orders -> new PaymentDtos.CreditOrderListResponse(orders.stream().map(this::orderItem).toList()))));
    }

    /**
     * 查询管理员可见的收入概览。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @return Mono<RevenueOverviewResponse> 收入合计、已消耗金额、剩余金额、支付方式分布和月度趋势
     */
    public Mono<CreditDtos.RevenueOverviewResponse> getAdminRevenueOverview(Long userId, LocalDate startDate, LocalDate endDate) {
        return requirePlatform().then(Mono.defer(() -> {
            CreditPurchaseRepository.RevenueQuery query = createRevenueQuery(userId, startDate, endDate);
            return Mono.zip(
                            purchaseRepository.getRevenueSummary(query),
                            purchaseRepository.getConsumedCredits(query),
                            purchaseRepository.listRevenueByPaymentMethod(query).collectList(),
                            purchaseRepository.listMonthlyRevenue(query).collectList())
                    .map(result -> {
                        BigDecimal totalRevenue = normalizeMoney(result.getT1().totalRevenue());
                        // 已消耗金额按平台统一口径 1 元 = 10 积分折算，再与收入合计相减保证页面展示恒等。
                        BigDecimal consumedAmount = creditsToMoney(result.getT2());
                        BigDecimal remainingAmount = totalRevenue.subtract(consumedAmount);
                        return new CreditDtos.RevenueOverviewResponse(
                                totalRevenue.toPlainString(),
                                consumedAmount.toPlainString(),
                                remainingAmount.toPlainString(),
                                result.getT1().orderCount(),
                                result.getT1().baseCredits(),
                                result.getT1().bonusCredits(),
                                result.getT1().firstPurchaseBonusCredits(),
                                result.getT1().totalCredits(),
                                result.getT3(),
                                completeMonthlyRevenue(query.startDate(), query.endDate(), result.getT4()));
                    });
        })).contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true));
    }

    /**
     * 分页查询管理员可见的收入明细。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<AdminRevenueRecordListResponse> 收入明细
     */
    public Mono<CreditDtos.AdminRevenueRecordListResponse> listAdminRevenueRecords(Long userId, LocalDate startDate, LocalDate endDate, int page, int pageSize) {
        if (page < 1 || pageSize < 1 || pageSize > MAX_ORDER_PAGE_SIZE) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        return requirePlatform().then(Mono.defer(() -> {
            CreditPurchaseRepository.RevenueQuery query = createRevenueQuery(userId, startDate, endDate);
            return Mono.zip(
                            purchaseRepository.listRevenueRecords(query, page, pageSize).collectList(),
                            purchaseRepository.countRevenueRecords(query))
                    .map(result -> new CreditDtos.AdminRevenueRecordListResponse(result.getT1(), result.getT2()));
        })).contextWrite(context -> context.put(TeamScope.SYSTEM_KEY, true));
    }

    /**
     * 构建并校验收入统计查询条件。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @return RevenueQuery 已校验的查询条件
     */
    private CreditPurchaseRepository.RevenueQuery createRevenueQuery(Long userId, LocalDate startDate, LocalDate endDate) {
        if (startDate == null || endDate == null || startDate.isAfter(endDate)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidCreditDateFilter"));
        }
        return new CreditPurchaseRepository.RevenueQuery(userId, startDate, endDate,
                startDate.atStartOfDay(REVENUE_TIME_ZONE).toOffsetDateTime(),
                endDate.plusDays(1).atStartOfDay(REVENUE_TIME_ZONE).toOffsetDateTime());
    }

    /**
     * 为没有收入的月份补零。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param items List<RevenueTrendItem> 已产生收入的月份
     * @return List<RevenueTrendItem> 完整连续的月度趋势
     */
    private static List<CreditDtos.RevenueTrendItem> completeMonthlyRevenue(LocalDate startDate, LocalDate endDate, List<CreditDtos.RevenueTrendItem> items) {
        Map<String, String> revenueByPeriod = new HashMap<>();
        items.forEach(item -> revenueByPeriod.put(item.period(), item.revenueAmount()));
        LocalDate month = startDate.withDayOfMonth(1);
        LocalDate lastMonth = endDate.withDayOfMonth(1);
        List<CreditDtos.RevenueTrendItem> completed = new ArrayList<>();
        while (!month.isAfter(lastMonth)) {
            String period = month.format(REVENUE_MONTH_FORMATTER);
            completed.add(new CreditDtos.RevenueTrendItem(period, revenueByPeriod.getOrDefault(period, "0.00")));
            month = month.plusMonths(1);
        }
        return completed;
    }

    /**
     * 将金额归一化为两位小数。
     *
     * @param amount BigDecimal 金额
     * @return BigDecimal 两位小数金额，空值返回 0.00
     */
    private static BigDecimal normalizeMoney(BigDecimal amount) {
        return amount == null
                ? BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP)
                : amount.setScale(2, RoundingMode.HALF_UP);
    }

    /**
     * 按平台口径（1 元等于 10 积分）将积分折算为金额。
     *
     * @param credits BigDecimal 积分数量
     * @return BigDecimal 折算后的两位小数金额，空值返回 0.00
     */
    private static BigDecimal creditsToMoney(BigDecimal credits) {
        return credits == null
                ? BigDecimal.ZERO.setScale(2, RoundingMode.HALF_UP)
                : credits.divide(CREDITS_PER_YUAN, 2, RoundingMode.HALF_UP);
    }

    /**
     * 取消用户主动放弃支付的订单。
     *
     * @param orderNo String 平台订单号
     * @return Mono<CreditOrderStatusResponse> 取消后的订单状态
     */
    public Mono<PaymentDtos.CreditOrderStatusResponse> cancelOrder(String orderNo) {
        if (orderNo == null || orderNo.isBlank() || orderNo.length() > 64) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "订单号无效"));
        }
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId().flatMap(userId ->
                purchaseRepository.findOrder(orderNo, userId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "积分购买订单不存在")))
                        .flatMap(order -> cancelPendingOrder(order, userId)))));
    }

    /**
     * 关闭渠道交易并把待支付订单置为已取消。
     *
     * @param order Order 当前订单
     * @param userId Long 用户标识
     * @return Mono<CreditOrderStatusResponse> 取消后的订单状态
     */
    private Mono<PaymentDtos.CreditOrderStatusResponse> cancelPendingOrder(CreditPurchaseRepository.Order order, Long userId) {
        if ("paid".equals(order.status())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "订单已支付，无法取消"));
        }
        if ("processing".equals(order.status())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "订单正在确认支付，无法取消"));
        }
        // 已关闭或已取消的订单直接返回当前状态，取消操作保持幂等。
        if (!"pending".equals(order.status())) return Mono.just(orderStatus(order));
        // 微信关单前主动查单，先补齐已收款结果；关单不明时保留本地待支付状态。
        Mono<PaymentDtos.CreditOrderStatusResponse> checked = "wechat".equals(order.paymentMethod())
                ? queryAndSettle(order) : Mono.just(orderStatus(order));
        return checked.flatMap(status -> {
            if ("paid".equals(status.status()) || "processing".equals(status.status())) {
                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "订单已支付或正在确认支付，无法取消"));
            }
            if (!"pending".equals(status.status())) return Mono.just(status);
            return providerRegistry.require(order.paymentMethod()).closePayment(order.orderNo())
                    .then(Mono.defer(() -> purchaseRepository.cancelOrder(order.orderNo(), userId)))
                    .map(this::orderStatus)
                    .switchIfEmpty(Mono.defer(() -> purchaseRepository.findOrder(order.orderNo(), userId)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "订单状态已变化，请刷新后重试")))
                            .map(this::orderStatus)));
        });
    }

    /**
     * 为待支付订单重新签发支付页面地址。
     *
     * @param orderNo String 平台订单号
     * @return Mono<CreateCreditOrderResponse> 订单和支付页面地址
     */
    public Mono<PaymentDtos.CreateCreditOrderResponse> getOrderPayment(String orderNo) {
        if (orderNo == null || orderNo.isBlank() || orderNo.length() > 64) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "订单号无效"));
        }
        return requirePlatform().then(Mono.defer(() -> currentUserProvider.currentUserId().flatMap(userId -> purchaseRepository.findOrder(orderNo, userId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "积分购买订单不存在")))
                .flatMap(this::recreatePayment))));
    }

    /**
     * 处理支付宝异步通知。
     *
     * @param parameters Map<String, String> 支付宝通知参数
     * @return Mono<Void> 通知处理完成
     */
    public Mono<Void> handleAlipayNotification(Map<String, String> parameters) {
        return handleNotification("alipay", parameters);
    }

    /**
     * 处理微信原始支付通知，业务成功持久化后才确认接收。
     * @param parameters 微信签名头与原始回调正文
     * @return 通知处理完成信号
     */
    public Mono<Void> handleWechatNotification(Map<String, String> parameters) {
        return handleNotification("wechat", parameters).contextWrite(TeamScope.PLATFORM::apply);
    }

    /**
     * 通过渠道验签后进入统一的幂等结算流程。
     * @param paymentMethod 接收通知的渠道
     * @param parameters 渠道通知参数
     * @return 通知处理完成信号
     */
    private Mono<Void> handleNotification(String paymentMethod, Map<String, String> parameters) {
        PaymentProvider provider = providerRegistry.require(paymentMethod);
        return provider.verifyNotification(parameters)
                .flatMap(notification -> {
                    if (!paymentMethod.equals(notification.paymentMethod())) {
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "支付通知来源不匹配"));
                    }
                    log.info("支付回调验签通过: paymentMethod={}, orderNo={}, providerTradeNo={}, tradeStatus={}, amount={}",
                            paymentMethod, notification.orderNo(), notification.providerTradeNo(),
                            notification.tradeStatus(), notification.amount());
                    if (SUCCESS_STATUSES.contains(notification.tradeStatus())) return settleNotification(notification).then();
                    if (CLOSED_STATUSES.contains(notification.tradeStatus())) return closeNotification(notification);
                    log.info("忽略未完成的支付通知: paymentMethod={}, orderNo={}, tradeStatus={}", paymentMethod, notification.orderNo(), notification.tradeStatus());
                    return Mono.empty();
                })
                .then();
    }

    /**
     * 分页扫描本轮开始前的微信待支付订单，覆盖页面关闭或回调丢失的场景。
     * @return 本轮查单、入账和超时关单完成信号
     */
    public Mono<Void> reconcileWechatOrders() {
        OffsetDateTime scanBefore = OffsetDateTime.now();
        return purchaseRepository.listPendingWechatOrders(0L, scanBefore, MAX_ORDER_PAGE_SIZE)
                .expand(orders -> orders.size() < MAX_ORDER_PAGE_SIZE ? Mono.empty()
                        : purchaseRepository.listPendingWechatOrders(orders.getLast().id(), scanBefore, MAX_ORDER_PAGE_SIZE))
                .flatMapIterable(orders -> orders)
                .concatMap(order -> refreshOrderStatus(order).onErrorResume(error -> {
                    log.error("后台核对微信支付订单失败，保留订单供下轮核对: orderNo={}", order.orderNo(), error);
                    return Mono.empty();
                }))
                .then().contextWrite(TeamScope.PLATFORM::apply);
    }

    /**
     * 构造支付宝同步返回地址。
     *
     * @param orderNo String 支付宝回传的平台订单号
     * @return String 前端购买页地址
     */
    public String frontendReturnUrl(String orderNo) {
        String baseUrl = validatedFrontendBaseUrl();
        String location = baseUrl.replaceAll("/+$", "") + "/credits/purchase";
        if (orderNo != null && !orderNo.isBlank()) location += "?orderNo=" + encodeQueryValue(orderNo);
        return location;
    }

    /**
     * 校验前端公开地址，避免把不受信任的协议、路径或查询参数拼入同步回跳地址。
     *
     * @return String 已校验的前端根地址
     */
    private String validatedFrontendBaseUrl() {
        String baseUrl = properties.getApp().getFrontendBaseUrl();
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "未配置前端公开地址，无法处理支付宝同步回跳");
        }
        try {
            URI uri = URI.create(baseUrl.trim());
            String scheme = uri.getScheme();
            String path = uri.getPath();
            if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                    || uri.getHost() == null || uri.getUserInfo() != null
                    || uri.getQuery() != null || uri.getFragment() != null
                    || (path != null && !path.isEmpty() && !"/".equals(path))) {
                throw new IllegalArgumentException();
            }
            return uri.toString();
        } catch (IllegalArgumentException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "前端公开地址必须是没有路径、查询参数和片段的HTTP(S)地址");
        }
    }

    /**
     * 刷新订单状态。
     *
     * @param order Order 当前订单
     * @return Mono<CreditOrderStatusResponse> 订单状态
     */
    private Mono<PaymentDtos.CreditOrderStatusResponse> refreshOrderStatus(CreditPurchaseRepository.Order order) {
        if ("pending".equals(order.status()) && !order.expiresAt().isAfter(OffsetDateTime.now())) {
            // 过期前一刻可能刚好付完款，先向渠道确认一次，确认未支付才关单，避免钱付了单却关了。
            return providerRegistry.require(order.paymentMethod()).queryOrder(order.orderNo())
                    .flatMap(notification -> {
                        validateNotification(order, notification);
                        return SUCCESS_STATUSES.contains(notification.tradeStatus())
                                ? settleNotification(notification).map(result -> orderStatus(result.order()))
                                : Mono.<PaymentDtos.CreditOrderStatusResponse>empty();
                    })
                    .switchIfEmpty(Mono.defer(() -> providerRegistry.require(order.paymentMethod()).closePayment(order.orderNo())
                            .then(Mono.defer(() -> purchaseRepository.closeExpiredOrder(order.orderNo())))
                            .then(purchaseRepository.findOrder(order.orderNo(), order.userId()))
                            .map(this::orderStatus)));
        }
        if (!"pending".equals(order.status())) return Mono.just(orderStatus(order));
        // 页面轮询与后台扫描共用按订单节流，避免同时反复调用渠道查单。
        return claimQuerySlot(order.orderNo())
                .flatMap(claimed -> Boolean.TRUE.equals(claimed) ? queryAndSettle(order) : Mono.just(orderStatus(order)));
    }

    /**
     * 为仍可支付的订单重新生成支付页面地址。
     *
     * @param order Order 当前订单
     * @return Mono<CreateCreditOrderResponse> 订单和支付页面地址
     */
    private Mono<PaymentDtos.CreateCreditOrderResponse> recreatePayment(CreditPurchaseRepository.Order order) {
        if (!"pending".equals(order.status())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "订单已支付、已关闭或已取消，无法重新支付"));
        }
        if (!order.expiresAt().isAfter(OffsetDateTime.now())) {
            return refreshOrderStatus(order)
                    .flatMap(status -> Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                            "paid".equals(status.status()) || "processing".equals(status.status())
                                    ? "订单已支付，请刷新查看到账结果" : "订单已超时关闭，请重新下单")));
        }
        return providerRegistry.require(order.paymentMethod())
                .createPayment(new PaymentProvider.PaymentOrder(order.orderNo(), orderSubject(order), order.priceAmount(), order.expiresAt()))
                .map(paymentUrl -> orderResponse(order, paymentUrl));
    }

    /**
     * 占用一次渠道查单机会。
     *
     * @param orderNo String 平台订单号
     * @return Mono<Boolean> 是否允许本次查单，Redis 不可用时放行
     */
    private Mono<Boolean> claimQuerySlot(String orderNo) {
        return redisTemplate.opsForValue()
                .setIfAbsent(QUERY_THROTTLE_KEY_PREFIX + orderNo, "1", QUERY_THROTTLE_WINDOW)
                .defaultIfEmpty(false)
                .onErrorResume(error -> {
                    log.warn("支付渠道查单节流键写入失败，本次直接查单: orderNo={}", orderNo, error);
                    return Mono.just(true);
                });
    }

    /**
     * 主动查询渠道订单并结算。
     *
     * @param order Order 当前订单
     * @return Mono<CreditOrderStatusResponse> 订单状态
     */
    private Mono<PaymentDtos.CreditOrderStatusResponse> queryAndSettle(CreditPurchaseRepository.Order order) {
        PaymentProvider provider = providerRegistry.require(order.paymentMethod());
        return provider.queryOrder(order.orderNo())
                .flatMap(notification -> {
                    validateNotification(order, notification);
                    if (SUCCESS_STATUSES.contains(notification.tradeStatus())) {
                        log.info("主动查单确认支付成功，进入结算: paymentMethod={}, orderNo={}, providerTradeNo={}, tradeStatus={}",
                                order.paymentMethod(), order.orderNo(), notification.providerTradeNo(), notification.tradeStatus());
                        return settleNotification(notification).map(result -> orderStatus(result.order()));
                    }
                    return CLOSED_STATUSES.contains(notification.tradeStatus())
                            ? closeNotification(notification).then(purchaseRepository.findOrder(order.orderNo(), order.userId()).map(this::orderStatus))
                            : Mono.just(orderStatus(order));
                })
                .defaultIfEmpty(orderStatus(order));
    }

    /**
     * 处理支付渠道明确关闭的交易。
     *
     * @param notification PaymentNotification 已验签的关闭通知
     * @return Mono<Void> 关闭处理完成信号
     */
    private Mono<Void> closeNotification(PaymentProvider.PaymentNotification notification) {
        return purchaseRepository.findOrder(notification.orderNo())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "支付订单不存在")))
                .flatMap(order -> {
                    validateNotification(order, notification);
                    if ("paid".equals(order.status())) return Mono.empty();
                    return purchaseRepository.closeOrder(order.orderNo());
                });
    }

    /**
     * 校验并结算一笔支付通知。
     *
     * @param notification PaymentNotification 已验签通知
     * @return Mono<SettlementResult> 结算结果
     */
    private Mono<SettlementResult> settleNotification(PaymentProvider.PaymentNotification notification) {
        if (!SUCCESS_STATUSES.contains(notification.tradeStatus())) {
            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "支付渠道订单尚未支付成功"));
        }
        return purchaseRepository.findOrder(notification.orderNo())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "支付订单不存在")))
                .flatMap(order -> {
                    validateNotification(order, notification);
                    if ("paid".equals(order.status())) {
                        log.info("订单已完成入账，幂等跳过重复通知: paymentMethod={}, orderNo={}, userId={}",
                                order.paymentMethod(), order.orderNo(), order.userId());
                        return Mono.just(new SettlementResult(order, false, null));
                    }
                    return transactionalOperator.transactional(
                                    purchaseRepository.claimOrderForSettlement(order.orderNo(), notification.providerTradeNo())
                                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "支付订单正在处理中或已关闭")))
                                            // 必须先锁平台钱包：同一用户的多笔订单串行结算，否则两笔同时到达时会各发一次首充赠送。
                                            .flatMap(claimed -> creditRepository.lockWallet(claimed.userId())
                                                    .flatMap(exists -> Boolean.TRUE.equals(exists) ? Mono.just(claimed)
                                                            : Mono.<CreditPurchaseRepository.Order>error(new BusinessException(ErrorCode.BUSINESS_ERROR, "平台积分账户不存在")))
                                                    .flatMap(claimedOrder -> settleClaimedOrder(claimedOrder)
                                                            .flatMap(balance -> purchaseRepository.markOrderPaid(claimedOrder.orderNo(), notification.paidAt())
                                                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "订单状态已变化，入账已回滚")))
                                                                    .map(paid -> new SettlementResult(paid, true, balance))))))
                            .flatMap(result -> result.newlyPaid()
                                    ? publishSettlementSuccess(result, notification.providerTradeNo())
                                    : Mono.just(result));
                });
    }

    private Mono<BigDecimal> settleClaimedOrder(CreditPurchaseRepository.Order claimedOrder) {
        if (claimedOrder.isImagePassOrder()) {
            if (imagePassService == null || claimedOrder.imagePassProductId() == null) {
                return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "生图畅享卡结算服务不可用"));
            }
            Mono<BigDecimal> bonusGrant = claimedOrder.credits() != null && claimedOrder.credits().signum() > 0
                    ? creditRepository.changeBalance(claimedOrder.userId(), claimedOrder.credits())
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "平台积分账户不存在")))
                            .flatMap(balance -> creditRepository.createCreditPurchaseTransaction(
                                            claimedOrder.userId(), claimedOrder.orderNo(), claimedOrder.credits(), balance,
                                            "购买生图畅享卡附赠积分：" + claimedOrder.orderNo())
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "积分购买流水已存在")))
                                    .thenReturn(balance))
                    : creditRepository.getCreditBalance(claimedOrder.userId()).defaultIfEmpty(BigDecimal.ZERO);
            return imagePassService.activatePassFromOrder(
                            claimedOrder.userId(), claimedOrder.imagePassProductId(), claimedOrder.orderNo())
                    .then(bonusGrant);
        }
        return creditRepository.changeBalance(claimedOrder.userId(), claimedOrder.credits())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "平台积分账户不存在")))
                .flatMap(balance -> creditRepository.createCreditPurchaseTransaction(claimedOrder.userId(), claimedOrder.orderNo(), claimedOrder.credits(), balance,
                                "购买积分订单：" + claimedOrder.orderNo())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "积分购买流水已存在")))
                        .then(grantFirstPurchaseBonus(claimedOrder, balance))
                        .flatMap(finalBalance -> {
                            if (!claimedOrder.hasGiftImagePass()) {
                                return Mono.just(finalBalance);
                            }
                            if (imagePassService == null) {
                                return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "生图畅享卡结算服务不可用"));
                            }
                            // 仅发放关联的生图畅享卡权益本身，不额外叠加畅享卡自身的附赠积分。
                            return imagePassService.activatePassFromOrder(
                                            claimedOrder.userId(), claimedOrder.imagePassProductId(),
                                            claimedOrder.orderNo(), "购买积分商品附赠")
                                    .thenReturn(finalBalance);
                        }));
    }

    private Mono<SettlementResult> publishSettlementSuccess(SettlementResult result, String providerTradeNo) {
        boolean hasCreditGain = !result.order().isImagePassOrder()
                || (result.order().credits() != null && result.order().credits().signum() > 0);
        Mono<Void> publishEvent = hasCreditGain && result.balanceAfter() != null
                ? eventPublisher.publish(result.order().userId(), new AiTaskDtos.AiTaskEvent("credit-balance", null, null, result.balanceAfter()))
                : Mono.empty();
        return publishEvent
                .doOnSuccess(ignored -> {
                    log.info("订单支付入账成功: productType={}, paymentMethod={}, orderNo={}, userId={}, credits={}, priceAmount={}, balanceAfter={}, providerTradeNo={}",
                            result.order().productType(), result.order().paymentMethod(), result.order().orderNo(),
                            result.order().userId(), result.order().credits(), result.order().priceAmount(),
                            result.balanceAfter(), providerTradeNo);
                    creditPurchaseMailService.sendPurchaseSuccessEmailAsync(result.order().orderNo(), result.balanceAfter());
                })
                .thenReturn(result);
    }

    /**
     * 在结算事务内发放首充赠送积分。
     * <p>
     * 赠送与主入账同事务：任一步失败整体回滚，由渠道重试或订单查单补偿。
     *
     * @param order 已抢占的订单
     * @param balanceAfterPurchase 主入账后的余额
     * @return Mono<BigDecimal> 含赠送后的最终余额
     */
    private Mono<BigDecimal> grantFirstPurchaseBonus(CreditPurchaseRepository.Order order, BigDecimal balanceAfterPurchase) {
        return creditRepository.getFirstPurchaseBonusPercent()
                .defaultIfEmpty(BigDecimal.ZERO)
                .flatMap(percent -> {
                    BigDecimal firstBonus = firstPurchaseBonusCredits(order.priceAmount(), percent);
                    // 商品自带赠送与首充赠送取较大额度，首充只补差额，避免同一笔订单重复发放。
                    BigDecimal baseCredits = order.baseCredits() == null ? BigDecimal.ZERO : order.baseCredits();
                    BigDecimal productBonus = order.credits().subtract(baseCredits).max(BigDecimal.ZERO);
                    BigDecimal bonus = firstBonus.subtract(productBonus).max(BigDecimal.ZERO);
                    if (bonus.signum() <= 0) return Mono.just(balanceAfterPurchase);
                    return purchaseRepository.claimFirstPurchaseBonus(order.userId(), order.orderNo(), bonus)
                            .flatMap(granted -> creditRepository.changeBalance(order.userId(), granted)
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "平台积分账户不存在")))
                                    .flatMap(balance -> creditRepository.createFirstPurchaseBonusTransaction(order.userId(), order.orderNo(), granted, balance,
                                                    "首充赠送（" + percent.stripTrailingZeros().toPlainString() + "%）：" + order.orderNo())
                                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "首充赠送流水已存在")))
                                            .thenReturn(balance)))
                            .defaultIfEmpty(balanceAfterPurchase);
                });
    }

    /**
     * 计算首充赠送积分，按平台口径 1 元等于 10 积分折算后乘以比例。
     *
     * @param priceAmount 订单支付金额
     * @param percent 赠送比例，单位百分数
     * @return BigDecimal 赠送积分，六位小数向下取整
     */
    private BigDecimal firstPurchaseBonusCredits(BigDecimal priceAmount, BigDecimal percent) {
        if (priceAmount == null || percent == null || percent.signum() <= 0) return BigDecimal.ZERO.setScale(CreditAmounts.SCALE, RoundingMode.DOWN);
        return priceAmount.multiply(CREDITS_PER_YUAN).multiply(percent)
                .divide(BigDecimal.valueOf(100)).setScale(CreditAmounts.SCALE, RoundingMode.DOWN);
    }

    /**
     * 校验通知中的应用、订单和金额快照。
     *
     * @param order Order 平台订单
     * @param notification PaymentNotification 支付通知
     */
    private void validateNotification(CreditPurchaseRepository.Order order, PaymentProvider.PaymentNotification notification) {
        if (!order.paymentMethod().equals(notification.paymentMethod())) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "订单支付方式不匹配");
        if (order.walletTeamId() == null || order.walletTeamId() != 0L) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "订单钱包作用域无效");
        if (!providerRegistry.require(order.paymentMethod()).applicationId().equals(notification.appId())) throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "支付应用标识不匹配");
        if (!order.orderNo().equals(notification.orderNo())) throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "支付订单号不匹配");
        if ((SUCCESS_STATUSES.contains(notification.tradeStatus()) && notification.amount() == null)
                || (notification.amount() != null && order.priceAmount().compareTo(notification.amount()) != 0)) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "支付金额不匹配");
        }
        if ("paid".equals(order.status()) && order.providerTradeNo() != null && !order.providerTradeNo().equals(notification.providerTradeNo())) {
            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "支付渠道交易号不匹配");
        }
    }

    /**
     * 校验商品参数。
     *
     * @param credits BigDecimal 积分数量
     * @param bonusCredits BigDecimal 赠送积分数量
     * @param priceAmount BigDecimal 商品金额
     * @param sortOrder int 展示排序
     */
    private void validateProduct(BigDecimal credits, BigDecimal bonusCredits, BigDecimal priceAmount, int sortOrder) {
        if (credits == null || CreditAmounts.of(credits).signum() <= 0) throw new BusinessException(ErrorCode.PARAM_INVALID, "积分数量必须大于零");
        if (bonusCredits == null || CreditAmounts.of(bonusCredits).signum() < 0) throw new BusinessException(ErrorCode.PARAM_INVALID, "赠送积分不能小于零");
        if (priceAmount == null || priceAmount.signum() <= 0 || priceAmount.scale() > 2) throw new BusinessException(ErrorCode.PARAM_INVALID, "商品金额必须为两位小数以内的正数");
        if (sortOrder < 0) throw new BusinessException(ErrorCode.PARAM_INVALID, "排序不能小于零");
    }

    /**
     * 校验关联赠送的生图畅享卡商品是否存在（允许关联未上架的专属赠卡）。
     *
     * @param giftImagePassProductId Long 关联的生图畅享卡商品标识，可为空
     * @return Mono<Void> 校验完成信号
     */
    private Mono<Void> validateGiftImagePass(Long giftImagePassProductId) {
        if (giftImagePassProductId == null) {
            return Mono.empty();
        }
        if (imagePassRepository == null) {
            return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "生图畅享卡服务未初始化"));
        }
        return imagePassRepository.findProduct(giftImagePassProductId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "关联的生图畅享卡商品不存在")))
                .then();
    }

    /**
     * 校验商品启用状态。
     *
     * @param enabled Boolean 商品是否启用
     */
    private void validateEnabled(Boolean enabled) {
        if (enabled == null) throw new BusinessException(ErrorCode.PARAM_INVALID, "商品启用状态不能为空");
    }

    /**
     * 规范化支付方式。
     *
     * @param paymentMethod String 支付方式
     * @return String 小写支付方式
     */
    private String normalizePaymentMethod(String paymentMethod) {
        if (paymentMethod == null || paymentMethod.isBlank()) throw new BusinessException(ErrorCode.PARAM_MISSING, "支付方式不能为空");
        return paymentMethod.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 要求当前响应式请求处于平台空间。
     *
     * @return Mono<Void> 平台作用域校验结果
     */
    private Mono<Void> requirePlatform() {
        return TeamScope.current().flatMap(scope -> scope.teamId() == 0 ? Mono.empty() : Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "团队空间不能操作平台积分商品和支付订单")));
    }

    /**
     * 将商品转换为接口响应。
     *
     * @param product Product 商品
     * @return CreditProductResponse 商品响应
     */
    private PaymentDtos.CreditProductResponse productResponse(CreditPurchaseRepository.Product product) {
        PaymentDtos.GiftImagePassSummary giftSummary = product.giftImagePass() == null ? null
                : new PaymentDtos.GiftImagePassSummary(
                        product.giftImagePass().id(),
                        product.giftImagePass().name(),
                        product.giftImagePass().description(),
                        product.giftImagePass().durationDays(),
                        product.giftImagePass().dailyLimit(),
                        product.giftImagePass().allowedModels(),
                        product.giftImagePass().maxResolution());
        return new PaymentDtos.CreditProductResponse(
                product.id(), product.credits(), product.bonusCredits(), product.totalCredits(),
                product.priceAmount().setScale(2).toPlainString(), product.sortOrder(), product.enabled(),
                product.giftImagePassProductId(), giftSummary);
    }

    /**
     * 将订单转换为接口响应。
     *
     * @param order Order 订单
     * @return CreditOrderStatusResponse 订单状态响应
     */
    private PaymentDtos.CreditOrderStatusResponse orderStatus(CreditPurchaseRepository.Order order) {
        BigDecimal bonusCredits = order.firstPurchaseBonusCredits() == null ? BigDecimal.ZERO : order.firstPurchaseBonusCredits();
        return new PaymentDtos.CreditOrderStatusResponse(order.orderNo(), order.credits(), bonusCredits,
                order.priceAmount().setScale(2).toPlainString(), order.paymentMethod(), order.status(),
                order.paidAt() == null ? null : order.paidAt().toString(),
                order.productType(), order.productName());
    }

    /**
     * 将订单转换为列表项。
     *
     * @param order Order 订单
     * @return CreditOrderItem 订单列表项
     */
    private PaymentDtos.CreditOrderItem orderItem(CreditPurchaseRepository.Order order) {
        return new PaymentDtos.CreditOrderItem(order.orderNo(), order.credits(), order.priceAmount().setScale(2).toPlainString(),
                order.paymentMethod(), order.status(), order.createdAt(), order.expiresAt(), order.paidAt(),
                order.productType(), order.productName());
    }

    /**
     * 将订单和支付页面地址转换为接口响应。
     *
     * @param order Order 订单
     * @param paymentUrl String 支付页面地址
     * @return CreateCreditOrderResponse 订单和支付页面地址
     */
    private PaymentDtos.CreateCreditOrderResponse orderResponse(CreditPurchaseRepository.Order order, String paymentUrl) {
        return new PaymentDtos.CreateCreditOrderResponse(order.orderNo(), order.paymentMethod(), order.status(), paymentUrl,
                order.priceAmount().setScale(2).toPlainString(), order.expiresAt());
    }

    /**
     * 构造支付页面标题。
     *
     * @param order Order 平台订单
     * @return String 支付页面标题
     */
    private String orderSubject(CreditPurchaseRepository.Order order) {
        if (order != null && order.isImagePassOrder()) {
            return (order.productName() == null || order.productName().isBlank()) ? "生图畅享卡" : order.productName();
        }
        return orderSubject(order == null ? BigDecimal.ZERO : order.credits());
    }

    /**
     * 构造支付页面标题。
     *
     * @param credits BigDecimal 积分数量
     * @return String 支付页面标题
     */
    private String orderSubject(BigDecimal credits) {
        return "购买" + amountText(credits) + "积分";
    }

    /**
     * 生成平台订单号。
     *
     * @return String 平台订单号
     */
    private String createOrderNo() {
        // 微信商户订单号最多 32 位，支付宝同样接受此格式。
        return UUID.randomUUID().toString().replace("-", "");
    }

    /**
     * 格式化积分数量用于支付标题。
     *
     * @param credits BigDecimal 积分数量
     * @return String 积分数量文本
     */
    private String amountText(BigDecimal credits) {
        return credits.stripTrailingZeros().toPlainString();
    }

    /**
     * 编码同步返回地址中的订单号。
     *
     * @param value String 原始订单号
     * @return String 编码后的订单号
     */
    private String encodeQueryValue(String value) {
        return java.net.URLEncoder.encode(value, java.nio.charset.StandardCharsets.UTF_8);
    }

    /** 支付结算结果。 */
    private record SettlementResult(CreditPurchaseRepository.Order order, boolean newlyPaid, BigDecimal balanceAfter) {
    }
}
