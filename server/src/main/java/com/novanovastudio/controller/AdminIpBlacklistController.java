package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.IpBlacklistDtos;
import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.security.ClientAddressResolver;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.RequireRole;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.service.IpBlacklistService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * @title        AdminIpBlacklistController.java
 * @description  平台管理员 IP 黑名单管理接口
 * @createTime   2026-12-23
 */
@RestController
@RequestMapping("/api/v1/admin/ipBlacklist")
@RequiredArgsConstructor
@RequireRole("admin")
public class AdminIpBlacklistController {

    /** IP 黑名单服务 */
    private final IpBlacklistService ipBlacklistService;

    /** 管理员权限校验 */
    private final AdminGuard adminGuard;

    /** 客户端真实地址解析器 */
    private final ClientAddressResolver clientAddressResolver;

    /**
     * 分页查询 IP 黑名单规则。
     *
     * @param page     int 页码
     * @param pageSize int 每页数量
     * @param keyword  String 关键字（匹配 IP/CIDR 或备注）
     * @param enabled  Boolean 启用状态筛选
     * @return Mono<ApiResponse<IpBlacklistListResponse>> 规则列表
     */
    @GetMapping("/listRules")
    public Mono<ApiResponse<IpBlacklistDtos.IpBlacklistListResponse>> listRules(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Boolean enabled) {
        return requirePlatformAdmin()
                .then(ipBlacklistService.listRules(page, pageSize, keyword, enabled))
                .map(ApiResponse::ok);
    }

    /**
     * 新增 IP 黑名单规则。
     *
     * @param request  CreateIpBlacklistRuleRequest 新增请求
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ApiResponse<IpBlacklistRuleResponse>> 新增结果
     */
    @PostMapping("/createRule")
    public Mono<ApiResponse<IpBlacklistDtos.IpBlacklistRuleResponse>> createRule(
            @Valid @RequestBody IpBlacklistDtos.CreateIpBlacklistRuleRequest request,
            ServerWebExchange exchange) {
        String operatorIp = clientAddressResolver.resolve(exchange.getRequest());
        return requirePlatformAdmin()
                .flatMap(admin -> ipBlacklistService.createRule(request, admin.id(), operatorIp))
                .map(ApiResponse::ok);
    }

    /**
     * 更新 IP 黑名单规则。
     *
     * @param request  UpdateIpBlacklistRuleRequest 更新请求
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ApiResponse<IpBlacklistRuleResponse>> 更新结果
     */
    @PostMapping("/updateRule")
    public Mono<ApiResponse<IpBlacklistDtos.IpBlacklistRuleResponse>> updateRule(
            @Valid @RequestBody IpBlacklistDtos.UpdateIpBlacklistRuleRequest request,
            ServerWebExchange exchange) {
        String operatorIp = clientAddressResolver.resolve(exchange.getRequest());
        return requirePlatformAdmin()
                .flatMap(admin -> ipBlacklistService.updateRule(request, admin.id(), operatorIp))
                .map(ApiResponse::ok);
    }

    /**
     * 删除 IP 黑名单规则。
     *
     * @param request DeleteIpBlacklistRuleRequest 删除请求
     * @return Mono<ApiResponse<Void>> 删除结果
     */
    @PostMapping("/deleteRule")
    public Mono<ApiResponse<Void>> deleteRule(@Valid @RequestBody IpBlacklistDtos.DeleteIpBlacklistRuleRequest request) {
        return requirePlatformAdmin()
                .flatMap(admin -> ipBlacklistService.deleteRule(request.id(), admin.id()))
                .thenReturn(ApiResponse.ok(null));
    }

    /**
     * 仅允许平台级管理员操作全局 IP 黑名单，禁止团队上下文访问。
     */
    private Mono<CurrentUser> requirePlatformAdmin() {
        return adminGuard.requireAdmin()
                .flatMap(admin -> TeamScope.current().flatMap(scope -> {
                    if (scope.teamId() > 0 || !"admin".equals(admin.role())) {
                        return Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, SystemMessage.of("business.permissionDenied")));
                    }
                    return Mono.just(admin);
                }));
    }
}
