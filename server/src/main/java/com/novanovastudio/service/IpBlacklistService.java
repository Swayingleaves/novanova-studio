package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.IpBlacklistDtos;
import com.novanovastudio.entity.IpBlacklistRule;
import com.novanovastudio.repository.IpBlacklistRepository;
import com.novanovastudio.security.TrustedProxyMatcher;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * @title        IpBlacklistService.java
 * @description  IP 黑名单管理服务与内存快照缓存
 * @createTime   2026-12-23
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class IpBlacklistService {

    /** 禁止封禁的本地回环地址 */
    private static final List<String> LOOPBACK_ADDRESSES = List.of("127.0.0.1", "::1");

    /** IP 黑名单仓储 */
    private final IpBlacklistRepository ipBlacklistRepository;

    /** 生效规则内存快照（不可变列表） */
    private volatile List<IpBlacklistRule> activeRules = List.of();

    /**
     * 应用启动完成后加载生效规则快照。
     */
    @EventListener(ApplicationReadyEvent.class)
    public void onApplicationReady() {
        refreshCache().subscribe(
                null,
                error -> log.error("启动加载IP黑名单缓存失败", error)
        );
    }

    /**
     * 每 30 秒从数据库兜底刷新一次内存快照，兼顾多实例与过期规则清理。
     */
    @Scheduled(fixedDelay = 30_000L, initialDelay = 30_000L)
    public void scheduledRefresh() {
        refreshCache().subscribe(
                null,
                error -> log.error("定时刷新IP黑名单缓存失败", error)
        );
    }

    /**
     * 刷新生效规则内存快照。
     *
     * @return Mono<Void> 刷新完成信号
     */
    public Mono<Void> refreshCache() {
        return ipBlacklistRepository.listActiveRules()
                .collectList()
                .doOnNext(list -> activeRules = List.copyOf(list))
                .doOnNext(list -> log.debug("已刷新IP黑名单内存快照, 生效规则数={}", list.size()))
                .then();
    }

    /**
     * 判断客户端 IP 是否命中当前生效的黑名单规则。
     *
     * @param clientIp String 客户端 IP
     * @return boolean 是否应拦截
     */
    public boolean isBlocked(String clientIp) {
        if (!StringUtils.hasText(clientIp) || "unknown".equalsIgnoreCase(clientIp)) {
            return false;
        }
        List<IpBlacklistRule> snapshot = activeRules;
        if (snapshot.isEmpty()) {
            return false;
        }
        OffsetDateTime now = OffsetDateTime.now();
        for (IpBlacklistRule rule : snapshot) {
            if (!Boolean.TRUE.equals(rule.getEnabled())) {
                continue;
            }
            if (rule.getExpiresAt() != null && !rule.getExpiresAt().isAfter(now)) {
                continue;
            }
            if (TrustedProxyMatcher.matches(rule.getIpRule(), clientIp)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 分页查询黑名单规则。
     *
     * @param page     int 页码
     * @param pageSize int 每页数量
     * @param keyword  String 关键字
     * @param enabled  Boolean 启用状态筛选
     * @return Mono<IpBlacklistListResponse> 分页结果
     */
    public Mono<IpBlacklistDtos.IpBlacklistListResponse> listRules(int page, int pageSize, String keyword, Boolean enabled) {
        int safePage = Math.max(1, page);
        int safePageSize = Math.min(100, Math.max(1, pageSize));
        return ipBlacklistRepository.listRules(keyword, enabled, safePage, safePageSize)
                .collectList()
                .zipWith(ipBlacklistRepository.countRules(keyword, enabled))
                .map(pair -> new IpBlacklistDtos.IpBlacklistListResponse(
                        pair.getT1().stream().map(IpBlacklistDtos::toResponse).toList(),
                        pair.getT2()
                ));
    }

    /**
     * 新增黑名单规则并立即刷新内存缓存。
     *
     * @param request    CreateIpBlacklistRuleRequest 新增请求
     * @param operatorId Long 操作管理员 ID
     * @param operatorIp String 操作管理员当前 IP
     * @return Mono<IpBlacklistRuleResponse> 新增后的规则
     */
    public Mono<IpBlacklistDtos.IpBlacklistRuleResponse> createRule(
            IpBlacklistDtos.CreateIpBlacklistRuleRequest request,
            Long operatorId,
            String operatorIp) {
        String ipRule = normalizeAndValidateRule(request.ipRule());
        boolean enabled = request.enabled() == null || request.enabled();
        OffsetDateTime expiresAt = request.expiresAt();
        if (expiresAt != null && !expiresAt.isAfter(OffsetDateTime.now())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.ipBlacklistExpiresMustBeFuture")));
        }
        if (enabled) {
            validateNotBlockingProtectedAddress(ipRule, operatorIp);
        }
        IpBlacklistRule entity = IpBlacklistRule.builder()
                .ipRule(ipRule)
                .enabled(enabled)
                .expiresAt(expiresAt)
                .remark(normalizeRemark(request.remark()))
                .createdBy(operatorId)
                .build();
        return ipBlacklistRepository.insert(entity)
                .onErrorMap(DataIntegrityViolationException.class,
                        ex -> new BusinessException(ErrorCode.RESOURCE_ALREADY_EXISTS, SystemMessage.of("business.ipBlacklistRuleExists")))
                .flatMap(saved -> refreshCache().thenReturn(saved))
                .doOnNext(saved -> log.info("管理员新增IP黑名单规则: operatorId={}, id={}, ipRule={}, enabled={}, expiresAt={}",
                        operatorId, saved.getId(), saved.getIpRule(), saved.getEnabled(), saved.getExpiresAt()))
                .map(IpBlacklistDtos::toResponse);
    }

    /**
     * 更新黑名单规则并立即刷新内存缓存。
     *
     * @param request    UpdateIpBlacklistRuleRequest 更新请求
     * @param operatorId Long 操作管理员 ID
     * @param operatorIp String 操作管理员当前 IP
     * @return Mono<IpBlacklistRuleResponse> 更新后的规则
     */
    public Mono<IpBlacklistDtos.IpBlacklistRuleResponse> updateRule(
            IpBlacklistDtos.UpdateIpBlacklistRuleRequest request,
            Long operatorId,
            String operatorIp) {
        String ipRule = normalizeAndValidateRule(request.ipRule());
        boolean enabled = Boolean.TRUE.equals(request.enabled());
        OffsetDateTime expiresAt = request.expiresAt();
        return ipBlacklistRepository.findById(request.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.ipBlacklistRuleNotFound"))))
                .flatMap(existing -> {
                    boolean expiresChanged = !Objects.equals(
                            existing.getExpiresAt() == null ? null : existing.getExpiresAt().toInstant(),
                            expiresAt == null ? null : expiresAt.toInstant()
                    );
                    if (expiresChanged && expiresAt != null && !expiresAt.isAfter(OffsetDateTime.now())) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.ipBlacklistExpiresMustBeFuture")));
                    }
                    if (enabled) {
                        validateNotBlockingProtectedAddress(ipRule, operatorIp);
                    }
                    existing.setIpRule(ipRule);
                    existing.setEnabled(enabled);
                    existing.setExpiresAt(expiresAt);
                    existing.setRemark(normalizeRemark(request.remark()));
                    return ipBlacklistRepository.update(existing);
                })
                .onErrorMap(DataIntegrityViolationException.class,
                        ex -> new BusinessException(ErrorCode.RESOURCE_ALREADY_EXISTS, SystemMessage.of("business.ipBlacklistRuleExists")))
                .flatMap(saved -> refreshCache().thenReturn(saved))
                .doOnNext(saved -> log.info("管理员更新IP黑名单规则: operatorId={}, id={}, ipRule={}, enabled={}, expiresAt={}",
                        operatorId, saved.getId(), saved.getIpRule(), saved.getEnabled(), saved.getExpiresAt()))
                .map(IpBlacklistDtos::toResponse);
    }

    /**
     * 删除黑名单规则并立即刷新内存缓存。
     *
     * @param id         Long 规则 ID
     * @param operatorId Long 操作管理员 ID
     * @return Mono<Void> 删除完成信号
     */
    public Mono<Void> deleteRule(Long id, Long operatorId) {
        return ipBlacklistRepository.deleteById(id)
                .flatMap(deleted -> {
                    if (deleted == 0) {
                        return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.ipBlacklistRuleNotFound")));
                    }
                    return refreshCache();
                })
                .doOnSuccess(ignored -> log.info("管理员删除IP黑名单规则: operatorId={}, id={}", operatorId, id));
    }

    /**
     * 规范化并校验 IP/CIDR 规则格式。
     */
    private String normalizeAndValidateRule(String rawRule) {
        String normalized = rawRule == null ? "" : rawRule.trim();
        if (!TrustedProxyMatcher.isValidIpOrCidr(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.ipBlacklistInvalidRule"));
        }
        return normalized;
    }

    /**
     * 校验启用的封禁规则未覆盖回环地址或当前操作管理员 IP。
     */
    private void validateNotBlockingProtectedAddress(String ipRule, String operatorIp) {
        for (String loopback : LOOPBACK_ADDRESSES) {
            if (TrustedProxyMatcher.matches(ipRule, loopback)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.ipBlacklistCannotBlockLoopback"));
            }
        }
        if (StringUtils.hasText(operatorIp) && TrustedProxyMatcher.matches(ipRule, operatorIp)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.ipBlacklistCannotBlockSelf", operatorIp));
        }
    }

    /**
     * 规范化备注文本。
     */
    private String normalizeRemark(String remark) {
        return remark == null ? "" : remark.trim();
    }
}
