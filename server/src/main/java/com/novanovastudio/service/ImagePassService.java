package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ImagePassDtos;
import com.novanovastudio.repository.ImagePassRepository;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * 生图畅享卡商品配置、权益发放、每日额度扣减与退还服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 23:59
 */
@Service
@Slf4j
public class ImagePassService {

    /** 每日额度刷新业务时区（北京时间）。 */
    static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");

    /** 管理员权益列表单页最大数量。 */
    private static final int MAX_PAGE_SIZE = 100;

    /** 分辨率等级映射（用于比较最高适用分辨率）。 */
    private static final Map<String, Integer> RESOLUTION_RANKS = Map.of(
            "1K", 1,
            "2K", 2,
            "4K", 3,
            "8K", 4);

    /** 畅享卡数据仓储。 */
    private final ImagePassRepository passRepository;
    /** 用户仓储。 */
    private final UserRepository userRepository;
    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;
    /** 响应式事务操作器。 */
    private final TransactionalOperator transactionalOperator;
    /** 时钟（测试可注入固定时钟）。 */
    private final Clock clock;

    /** Spring 默认构造器。 */
    @Autowired
    public ImagePassService(ImagePassRepository passRepository,
                            UserRepository userRepository,
                            CurrentUserProvider currentUserProvider,
                            TransactionalOperator transactionalOperator) {
        this(passRepository, userRepository, currentUserProvider, transactionalOperator, Clock.system(BUSINESS_ZONE));
    }

    /** 测试用构造器，支持注入固定时钟。 */
    ImagePassService(ImagePassRepository passRepository,
                     UserRepository userRepository,
                     CurrentUserProvider currentUserProvider,
                     TransactionalOperator transactionalOperator,
                     Clock clock) {
        this.passRepository = passRepository;
        this.userRepository = userRepository;
        this.currentUserProvider = currentUserProvider;
        this.transactionalOperator = transactionalOperator;
        this.clock = clock == null ? Clock.system(BUSINESS_ZONE) : clock;
    }

    /** 查询平台已上架的生图畅享卡商品（仅限平台空间）。 */
    public Mono<ImagePassDtos.ImagePassProductListResponse> listEnabledProducts() {
        return requirePlatform().then(passRepository.listEnabledProducts()
                .map(list -> new ImagePassDtos.ImagePassProductListResponse(list.stream().map(this::productResponse).toList())));
    }

    /** 查询管理员可见的全部生图畅享卡商品。 */
    public Mono<List<ImagePassDtos.ImagePassProductResponse>> listAllProducts() {
        return requirePlatform().then(passRepository.listAllProducts()
                .map(list -> list.stream().map(this::productResponse).toList()));
    }

    /** 管理员新增生图畅享卡商品。 */
    public Mono<ImagePassDtos.ImagePassProductResponse> createProduct(ImagePassDtos.CreateImagePassProductRequest request) {
        ValidatedProductInput validated = validateProductInput(
                request.name(), request.description(), request.priceAmount(), request.durationDays(),
                request.dailyLimit(), request.allowedModels(), request.maxResolution(), request.bonusCredits(),
                request.sortOrder(), request.enabled());
        return requirePlatform().then(passRepository.createProduct(
                        validated.name(), validated.description(), validated.priceAmount(), validated.durationDays(),
                        validated.dailyLimit(), validated.allowedModels(), validated.maxResolution(),
                        validated.bonusCredits(), validated.sortOrder(), validated.enabled())
                .map(this::productResponse));
    }

    /** 管理员修改生图畅享卡商品。 */
    public Mono<ImagePassDtos.ImagePassProductResponse> updateProduct(ImagePassDtos.UpdateImagePassProductRequest request) {
        ValidatedProductInput validated = validateProductInput(
                request.name(), request.description(), request.priceAmount(), request.durationDays(),
                request.dailyLimit(), request.allowedModels(), request.maxResolution(), request.bonusCredits(),
                request.sortOrder(), request.enabled());
        return requirePlatform().then(passRepository.updateProduct(
                        request.id(), validated.name(), validated.description(), validated.priceAmount(),
                        validated.durationDays(), validated.dailyLimit(), validated.allowedModels(),
                        validated.maxResolution(), validated.bonusCredits(), validated.sortOrder(), validated.enabled())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "生图畅享卡商品不存在")))
                .map(this::productResponse));
    }

    /** 管理员启用或停用生图畅享卡商品。 */
    public Mono<ImagePassDtos.ImagePassProductResponse> updateProductStatus(ImagePassDtos.UpdateImagePassProductStatusRequest request) {
        return requirePlatform().then(passRepository.updateProductStatus(request.id(), Boolean.TRUE.equals(request.enabled()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "生图畅享卡商品不存在")))
                .map(this::productResponse));
    }

    /** 查询当前用户在平台个人空间生效中的生图畅享卡与今日用量；团队空间或无卡返回空状态。 */
    public Mono<ImagePassDtos.UserImagePassStatusResponse> getCurrentUserPassStatus() {
        return TeamScope.current().flatMap(scope -> {
            LocalDate today = today();
            if (scope.teamId() != 0) {
                return Mono.just(ImagePassDtos.UserImagePassStatusResponse.empty(today));
            }
            return currentUserProvider.currentUserId().flatMap(userId -> getUserPassStatus(userId));
        });
    }

    /** 查询指定用户的生效畅享卡状态。 */
    public Mono<ImagePassDtos.UserImagePassStatusResponse> getUserPassStatus(Long userId) {
        OffsetDateTime now = now();
        LocalDate today = now.atZoneSameInstant(BUSINESS_ZONE).toLocalDate();
        return passRepository.findActivePass(userId)
                .filter(pass -> pass.expiresAt() != null && pass.expiresAt().isAfter(now))
                .flatMap(pass -> passRepository.findUsedCount(pass.id(), today)
                        .map(used -> new ImagePassDtos.UserImagePassStatusResponse(
                                true,
                                pass.id(),
                                pass.productId(),
                                pass.productName(),
                                pass.dailyLimit(),
                                used,
                                Math.max(0, pass.dailyLimit() - used),
                                pass.allowedModels(),
                                pass.maxResolution(),
                                pass.startsAt(),
                                pass.expiresAt(),
                                pass.source(),
                                today)))
                .defaultIfEmpty(ImagePassDtos.UserImagePassStatusResponse.empty(today));
    }

    /**
     * 下单前校验用户是否可以购买指定畅享卡商品：
     * 允许无卡新购或同款有效卡续费，禁止在有效期内购买其他档位。
     */
    public Mono<Void> validateUserCanPurchaseProduct(Long userId, Long productId) {
        OffsetDateTime now = now();
        return passRepository.findActivePass(userId)
                .filter(pass -> pass.expiresAt() != null && pass.expiresAt().isAfter(now))
                .flatMap(pass -> {
                    if (!pass.productId().equals(productId)) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                "您当前已有生效中的「" + pass.productName() + "」，到期后可更换其他档位，或直接续费当前档位"));
                    }
                    return Mono.empty();
                });
    }

    /**
     * 在支付结算事务内激活或顺延用户生图畅享卡。
     *
     * @param userId    Long 用户标识
     * @param productId Long 生图畅享卡商品标识
     * @param orderNo   String 支付订单号
     * @return Mono<UserImagePass> 生效后的权益卡
     */
    public Mono<ImagePassRepository.UserImagePass> activatePassFromOrder(Long userId, Long productId, String orderNo) {
        return activatePassFromOrder(userId, productId, orderNo, null);
    }

    /**
     * 在支付结算事务内激活或顺延用户生图畅享卡，并可写入备注说明。
     *
     * @param userId    Long 用户标识
     * @param productId Long 生图畅享卡商品标识
     * @param orderNo   String 支付订单号
     * @param remark    String 权益备注说明，为空时不覆盖原有备注
     * @return Mono<UserImagePass> 生效后的权益卡
     */
    public Mono<ImagePassRepository.UserImagePass> activatePassFromOrder(Long userId, Long productId, String orderNo, String remark) {
        OffsetDateTime now = now();
        String normalizedRemark = normalizeRemark(remark);
        return passRepository.findOrderProduct(orderNo, userId)
                .filter(product -> productId.equals(product.id()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "畅享卡订单缺少匹配的权益快照，请人工核对")))
                .flatMap(product -> passRepository.markExpiredActivePasses(userId, now)
                        // 付款结算事务已持有用户钱包锁，即使同时首次购卡也会依次排期。
                        .then(passRepository.findLastPassForUpdate(userId))
                        .flatMap(existing -> {
                            OffsetDateTime startsAt = existing.expiresAt();
                            if (existing.productId().equals(product.id()) && existing.dailyLimit() == product.dailyLimit()
                                    && java.util.Objects.equals(existing.maxResolution(), product.maxResolution())
                                    && java.util.Set.copyOf(existing.allowedModels()).equals(java.util.Set.copyOf(product.allowedModels()))) {
                                return passRepository.extendActivePass(existing.id(), startsAt.plusDays(product.durationDays()), orderNo, normalizedRemark);
                            }
                            return passRepository.insertActivePass(
                                    userId, product.id(), product.name(), product.dailyLimit(),
                                    product.allowedModels(), product.maxResolution(),
                                    startsAt, startsAt.plusDays(product.durationDays()), "purchase", orderNo, normalizedRemark);
                        })
                        .switchIfEmpty(Mono.defer(() -> passRepository.insertActivePass(
                                userId, product.id(), product.name(), product.dailyLimit(),
                                product.allowedModels(), product.maxResolution(),
                                now, now.plusDays(product.durationDays()), "purchase", orderNo, normalizedRemark))));
    }

    /**
     * 尝试在当前任务事务内使用生图畅享卡扣减今日额度。
     * <p>
     * 仅平台个人空间生效；未命中模型/分辨率范围、或当日额度不足时返回 {@code false}，交由调用方回退积分扣费。
     */
    public Mono<Boolean> tryConsumeForImageTask(Long userId, String taskId, String modelKey, String resolution, int count) {
        if (userId == null || taskId == null || taskId.isBlank() || count <= 0) {
            return Mono.just(false);
        }
        return TeamScope.current().flatMap(scope -> {
            if (scope.teamId() != 0) {
                return Mono.just(false);
            }
            OffsetDateTime now = now();
            LocalDate usageDate = now.atZoneSameInstant(BUSINESS_ZONE).toLocalDate();
            return passRepository.markExpiredActivePasses(userId, now)
                    .then(passRepository.findActivePassForUpdate(userId))
                    .flatMap(pass -> {
                        if (!coversRequest(pass, modelKey, resolution, now)) {
                            return Mono.just(false);
                        }
                        return passRepository.upsertAndConsumeDailyUsage(pass.id(), userId, usageDate, count, pass.dailyLimit())
                                .flatMap(usedAfter -> passRepository.insertTaskConsumption(taskId, pass.id(), userId, usageDate, count)
                                        .doOnSuccess(ignored -> log.info(
                                                "生图畅享卡扣减每日额度成功: userId={}, taskId={}, passId={}, usageDate={}, count={}, usedAfter={}/{}",
                                                userId, taskId, pass.id(), usageDate, count, usedAfter, pass.dailyLimit()))
                                        .thenReturn(true))
                                .defaultIfEmpty(false);
                    })
                    .defaultIfEmpty(false);
        });
    }

    /**
     * 退还生图任务占用的畅享卡每日额度（幂等，非畅享卡扣减的任务无操作）。
     */
    public Mono<Void> refundForImageTask(String taskId) {
        if (taskId == null || taskId.isBlank()) {
            return Mono.empty();
        }
        return passRepository.markTaskConsumptionRefunded(taskId)
                .flatMap(consumption -> passRepository.decrementDailyUsage(
                                consumption.passId(), consumption.usageDate(), consumption.imageCount())
                        .doOnSuccess(ignored -> log.info(
                                "退还生图畅享卡每日额度: taskId={}, passId={}, userId={}, usageDate={}, count={}",
                                consumption.taskId(), consumption.passId(), consumption.userId(),
                                consumption.usageDate(), consumption.imageCount())));
    }

    /**
     * 在任务成功事务内补回先前退还的畅享卡消耗。
     *
     * @param taskId 生图任务标识
     * @return 是否按原始畅享卡完成补记
     */
    public Mono<Boolean> restoreRefundedConsumption(String taskId) {
        return passRepository.restoreRefundedConsumption(taskId).doOnNext(restored -> {
            if (restored) {
                log.info("重查成功，已恢复原畅享卡当日消耗，任务标识={}", taskId);
            }
        });
    }

    /** 管理员分页查询用户生图畅享卡持有记录。 */
    public Mono<ImagePassDtos.AdminUserImagePassListResponse> listAdminPasses(Long userId, String status, String keyword, int page, int pageSize) {
        if (page < 1 || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "分页参数无效"));
        }
        OffsetDateTime now = now();
        LocalDate today = now.atZoneSameInstant(BUSINESS_ZONE).toLocalDate();
        String normalizedStatus = status == null ? null : status.trim().toLowerCase(Locale.ROOT);
        return requirePlatform().then(Mono.zip(
                        passRepository.listAdminPasses(userId, normalizedStatus, keyword, today, now, page, pageSize).collectList(),
                        passRepository.countAdminPasses(userId, normalizedStatus, keyword, today, now))
                .map(tuple -> new ImagePassDtos.AdminUserImagePassListResponse(tuple.getT1(), tuple.getT2())));
    }

    /** 管理员手动为用户发放生图畅享卡（同款有效卡自动顺延，不同款有效卡需先撤销）。 */
    public Mono<ImagePassDtos.AdminUserImagePassItem> adminGrantPass(ImagePassDtos.AdminGrantImagePassRequest request) {
        String remark = normalizeRemark(request.remark());
        return requirePlatform().then(transactionalOperator.transactional(
                userRepository.findById(request.userId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "目标用户不存在")))
                        .then(passRepository.findProduct(request.productId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "生图畅享卡商品不存在"))))
                        .flatMap(product -> {
                            int durationDays = request.durationDays() == null ? product.durationDays() : request.durationDays();
                            OffsetDateTime now = now();
                            return passRepository.markExpiredActivePasses(request.userId(), now)
                                    .then(passRepository.findLastPassForUpdate(request.userId()))
                                    .flatMap(existing -> {
                                        if (existing.startsAt().isAfter(now) || !existing.productId().equals(product.id())) {
                                            return Mono.<ImagePassRepository.UserImagePass>error(new BusinessException(
                                                    ErrorCode.BUSINESS_ERROR,
                                                    "该用户已有待生效或其他档位的畅享卡（" + existing.productName() + "），请核对排期"));
                                        }
                                        OffsetDateTime baseExpire = existing.expiresAt().isAfter(now) ? existing.expiresAt() : now;
                                        return passRepository.extendActivePass(
                                                existing.id(), baseExpire.plusDays(durationDays), null, remark);
                                    })
                                    .switchIfEmpty(Mono.defer(() -> passRepository.insertActivePass(
                                            request.userId(), product.id(), product.name(), product.dailyLimit(),
                                            product.allowedModels(), product.maxResolution(),
                                            now, now.plusDays(durationDays), "admin_grant", null, remark)));
                        })
                        .flatMap(pass -> loadAdminPassItem(pass.id()))));
    }

    /** 管理员为生效中的生图畅享卡手动续期。 */
    public Mono<ImagePassDtos.AdminUserImagePassItem> adminExtendPass(ImagePassDtos.AdminExtendImagePassRequest request) {
        String remark = normalizeRemark(request.remark());
        OffsetDateTime now = now();
        return requirePlatform().then(transactionalOperator.transactional(
                passRepository.findPassById(request.passId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "用户畅享卡记录不存在")))
                        .flatMap(pass -> {
                            if (!"active".equals(pass.status()) || !pass.expiresAt().isAfter(now)) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "仅生效中且未过期的权益卡支持续期，已过期请重新发放"));
                            }
                            return passRepository.findLastPassForUpdate(pass.userId())
                                    .filter(last -> last.id().equals(pass.id()) && !last.startsAt().isAfter(now))
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "存在待生效的畅享卡，无法手动延长当前卡")))
                                    .flatMap(last -> passRepository.extendActivePass(
                                            last.id(), last.expiresAt().plusDays(request.extraDays()), null, remark));
                        })
                        .flatMap(pass -> loadAdminPassItem(pass.id()))));
    }

    /** 管理员撤销生效中的生图畅享卡。 */
    public Mono<ImagePassDtos.AdminUserImagePassItem> adminRevokePass(ImagePassDtos.AdminRevokeImagePassRequest request) {
        String remark = normalizeRemark(request.remark());
        OffsetDateTime now = now();
        return requirePlatform().then(transactionalOperator.transactional(
                passRepository.findPassById(request.passId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "用户畅享卡记录不存在")))
                        .flatMap(pass -> {
                            if (!"active".equals(pass.status())) {
                                return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "仅生效中的权益卡支持撤销"));
                            }
                            return passRepository.revokePass(pass.id(), now, remark);
                        })
                        .flatMap(pass -> loadAdminPassItem(pass.id()))));
    }

    private Mono<ImagePassDtos.AdminUserImagePassItem> loadAdminPassItem(Long passId) {
        OffsetDateTime now = now();
        LocalDate today = now.atZoneSameInstant(BUSINESS_ZONE).toLocalDate();
        return passRepository.findPassById(passId)
                .flatMap(pass -> passRepository.listAdminPasses(pass.userId(), null, null, today, now, 1, 50)
                        .filter(item -> item.passId().equals(passId))
                        .next());
    }

    /** 判定用户畅享卡在给定时刻是否覆盖当前图片模型与分辨率。 */
    static boolean coversRequest(ImagePassRepository.UserImagePass pass, String modelKey, String resolution, OffsetDateTime now) {
        if (pass == null || !"active".equals(pass.status()) || pass.startsAt().isAfter(now) || pass.expiresAt() == null || !pass.expiresAt().isAfter(now)) {
            return false;
        }
        List<String> allowedModels = pass.allowedModels();
        if (allowedModels != null && !allowedModels.isEmpty()) {
            String normalizedModel = modelKey == null ? "" : modelKey.trim();
            if (normalizedModel.isEmpty() || !allowedModels.contains(normalizedModel)) {
                return false;
            }
        }
        String maxResolution = pass.maxResolution();
        if (maxResolution != null && !maxResolution.isBlank()) {
            Integer maxRank = RESOLUTION_RANKS.get(maxResolution.trim().toUpperCase(Locale.ROOT));
            int reqRank = resolutionRank(resolution);
            if (maxRank == null || reqRank <= 0 || reqRank > maxRank) {
                return false;
            }
        }
        return true;
    }

    static int resolutionRank(String resolution) {
        String normalized = resolution == null ? "" : resolution.trim().toUpperCase(Locale.ROOT);
        if (normalized.isEmpty() || "AUTO".equals(normalized)) {
            normalized = "2K";
        }
        return RESOLUTION_RANKS.getOrDefault(normalized, 0);
    }

    private ValidatedProductInput validateProductInput(String name, String description, BigDecimal priceAmount,
                                                       Integer durationDays, Integer dailyLimit,
                                                       List<String> allowedModels, String maxResolution,
                                                       BigDecimal bonusCredits, Integer sortOrder, Boolean enabled) {
        if (name == null || name.isBlank()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "商品名称不能为空");
        }
        String normalizedName = name.trim();
        if (normalizedName.length() > 100) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "商品名称不能超过100个字符");
        }
        String normalizedDesc = description == null ? "" : description.trim();
        if (normalizedDesc.length() > 500) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "商品简介不能超过500个字符");
        }
        if (priceAmount == null || priceAmount.signum() <= 0 || priceAmount.scale() > 2) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "商品金额必须为两位小数以内的正数");
        }
        if (durationDays == null || durationDays < 1 || durationDays > 3650) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "有效天数必须在 1 至 3650 天之间");
        }
        if (dailyLimit == null || dailyLimit < 1 || dailyLimit > 100000) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "每日上限必须在 1 至 100000 之间");
        }
        List<String> normalizedModels = allowedModels == null
                ? List.of()
                : allowedModels.stream().filter(m -> m != null && !m.isBlank()).map(String::trim).distinct().toList();
        String normalizedResolution = null;
        if (maxResolution != null && !maxResolution.isBlank()) {
            String upper = maxResolution.trim().toUpperCase(Locale.ROOT);
            if (!RESOLUTION_RANKS.containsKey(upper)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "最高适用分辨率仅支持 1K、2K、4K 或 8K");
            }
            normalizedResolution = upper;
        }
        BigDecimal normalizedBonus = bonusCredits == null ? BigDecimal.ZERO : CreditAmounts.of(bonusCredits);
        if (normalizedBonus.signum() < 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "附赠积分不能小于零");
        }
        if (sortOrder == null || sortOrder < 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "排序不能小于零");
        }
        if (enabled == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "商品启用状态不能为空");
        }
        return new ValidatedProductInput(normalizedName, normalizedDesc, priceAmount, durationDays, dailyLimit,
                normalizedModels, normalizedResolution, normalizedBonus, sortOrder, enabled);
    }

    private static String normalizeRemark(String remark) {
        if (remark == null || remark.isBlank()) {
            return null;
        }
        String trimmed = remark.trim();
        return trimmed.length() > 500 ? trimmed.substring(0, 500) : trimmed;
    }

    private ImagePassDtos.ImagePassProductResponse productResponse(ImagePassRepository.Product product) {
        return new ImagePassDtos.ImagePassProductResponse(
                product.id(),
                product.name(),
                product.description(),
                product.priceAmount().setScale(2).toPlainString(),
                product.durationDays(),
                product.dailyLimit(),
                product.allowedModels(),
                product.maxResolution(),
                product.bonusCredits(),
                product.sortOrder(),
                product.enabled());
    }

    private Mono<Void> requirePlatform() {
        return TeamScope.current().flatMap(scope -> scope.teamId() == 0
                ? Mono.empty()
                : Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "团队空间不能操作平台生图畅享卡")));
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(clock).withOffsetSameInstant(BUSINESS_ZONE.getRules().getOffset(clock.instant()));
    }

    private LocalDate today() {
        return clock.instant().atZone(BUSINESS_ZONE).toLocalDate();
    }

    private record ValidatedProductInput(
            String name,
            String description,
            BigDecimal priceAmount,
            int durationDays,
            int dailyLimit,
            List<String> allowedModels,
            String maxResolution,
            BigDecimal bonusCredits,
            int sortOrder,
            boolean enabled) {
    }
}
