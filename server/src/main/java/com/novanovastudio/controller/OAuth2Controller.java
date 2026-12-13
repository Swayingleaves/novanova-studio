package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.OAuth2Dtos;
import com.novanovastudio.dto.UserDtos;
import com.novanovastudio.security.AuthenticationRateLimitService;
import com.novanovastudio.security.oauth2.ThirdPartyOAuth2Provider;
import com.novanovastudio.security.oauth2.ThirdPartyOAuth2ProviderRegistry;
import com.novanovastudio.service.OAuth2LoginCodeService;
import com.novanovastudio.service.OAuth2InvitationContextService;
import com.novanovastudio.service.OAuth2PendingBindService;
import com.novanovastudio.service.ThirdPartyAuthenticationService;
import com.novanovastudio.service.UserService;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.WebSession;
import reactor.core.publisher.Mono;

/**
 * OAuth2第三方认证接口
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-15 00:00
 */
@RestController
@RequestMapping("/api/v1/auth/oauth")
@RequiredArgsConstructor
public class OAuth2Controller {

    /** 第三方认证渠道注册表 */
    private final ThirdPartyOAuth2ProviderRegistry providerRegistry;

    /** OAuth2一次性登录码服务 */
    private final OAuth2LoginCodeService loginCodeService;

    /** OAuth2邀请上下文服务 */
    private final OAuth2InvitationContextService invitationContextService;

    /** OAuth2待绑定邮箱上下文服务 */
    private final OAuth2PendingBindService pendingBindService;

    /** 第三方账号认证服务 */
    private final ThirdPartyAuthenticationService authenticationService;

    /** 认证接口限流服务 */
    private final AuthenticationRateLimitService authenticationRateLimitService;

    /** 用户服务 */
    private final UserService userService;

    /**
     * 查询当前启用的第三方登录渠道。
     *
     * @return ApiResponse<ProviderListResponse> 第三方登录渠道列表
     */
    @GetMapping("/listProviders")
    public ApiResponse<OAuth2Dtos.ProviderListResponse> listProviders() {
        List<OAuth2Dtos.ProviderInfo> providers = providerRegistry.enabledProviders().stream()
                .map(this::providerInfo)
                .toList();
        return ApiResponse.ok(new OAuth2Dtos.ProviderListResponse(providers));
    }

    /**
     * 验证邀请码并准备OAuth2授权跳转上下文。
     *
     * @param request 授权准备请求
     * @param session OAuth2握手WebSession
     * @return 已验证的授权入口路径
     */
    @PostMapping("/prepareAuthorization")
    public Mono<ApiResponse<OAuth2Dtos.PrepareAuthorizationResponse>> prepareAuthorization(
            @Valid @RequestBody OAuth2Dtos.PrepareAuthorizationRequest request,
            WebSession session) {
        return invitationContextService.prepareAuthorization(request.providerId(), request.invitationCode(), session)
                .map(path -> ApiResponse.ok(new OAuth2Dtos.PrepareAuthorizationResponse(path)));
    }

    /**
     * 使用一次性登录码兑换本地登录态。
     *
     * @param request ExchangeLoginCodeRequest 一次性登录码请求
     * @return Mono<ApiResponse<AuthResponse>> 本地登录响应
     */
    @PostMapping("/exchangeLoginCode")
    public Mono<ApiResponse<UserDtos.AuthResponse>> exchangeLoginCode(@Valid @RequestBody OAuth2Dtos.ExchangeLoginCodeRequest request) {
        return loginCodeService.consume(request.loginCode())
                .flatMap(userService::loginByUserId)
                .map(ApiResponse::ok);
    }

    /**
     * 查询待绑定邮箱的第三方账号信息。
     *
     * @param request GetPendingBindingRequest 请求
     * @return Mono<ApiResponse<PendingBindingResponse>> 第三方账号摘要
     */
    @PostMapping("/getPendingBinding")
    public Mono<ApiResponse<OAuth2Dtos.PendingBindingResponse>> getPendingBinding(@Valid @RequestBody OAuth2Dtos.GetPendingBindingRequest request) {
        return pendingBindService.peek(request.bindToken())
                .map(context -> ApiResponse.ok(new OAuth2Dtos.PendingBindingResponse(
                        context.providerId(),
                        context.displayName(),
                        context.nickname(),
                        context.avatar())));
    }

    /**
     * 为第三方首次登录待绑定邮箱发送验证码。
     *
     * @param request SendBindingEmailCodeRequest 请求
     * @param httpRequest ServerHttpRequest HTTP请求
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/sendBindingEmailCode")
    public Mono<ApiResponse<String>> sendBindingEmailCode(@Valid @RequestBody OAuth2Dtos.SendBindingEmailCodeRequest request,
                                                            ServerHttpRequest httpRequest) {
        return authenticationRateLimitService.checkEmailCode(httpRequest, request.email())
                .then(pendingBindService.peek(request.bindToken()))
                .then(userService.sendOAuthBindEmailCode(request.email()))
                .thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 校验邮箱验证码并完成第三方账号绑定与本地登录。
     *
     * @param request CompleteEmailBindingRequest 请求
     * @return Mono<ApiResponse<UserDtos.AuthResponse>> 本地登录响应
     */
    @PostMapping("/completeEmailBinding")
    public Mono<ApiResponse<UserDtos.AuthResponse>> completeEmailBinding(@Valid @RequestBody OAuth2Dtos.CompleteEmailBindingRequest request) {
        String normalizedEmail = userService.normalizeBindEmail(request.email());
        return pendingBindService.peek(request.bindToken())
                .flatMap(context -> userService.verifyOAuthBindEmailCode(normalizedEmail, request.code())
                        .flatMap(codeId -> userService.markEmailCodeUsed(codeId)
                                .then(authenticationService.bindUserWithVerifiedEmail(context, normalizedEmail))))
                .flatMap(user -> pendingBindService.consume(request.bindToken())
                        .then(userService.loginByUserId(user.getId())))
                .map(ApiResponse::ok);
    }

    /**
     * 转换第三方登录渠道公开信息。
     *
     * @param provider ThirdPartyOAuth2Provider 第三方登录渠道
     * @return ProviderInfo 第三方登录渠道公开信息
     */
    private OAuth2Dtos.ProviderInfo providerInfo(ThirdPartyOAuth2Provider provider) {
        String authorizationPath = "/api/v1/auth/oauth/authorize/" + provider.providerId();
        return new OAuth2Dtos.ProviderInfo(provider.providerId(), provider.displayName(), authorizationPath);
    }
}
