package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.OAuth2Dtos;
import com.novanovastudio.dto.UserDtos;
import com.novanovastudio.security.AuthenticationRateLimitService;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.service.OnlineUserService;
import com.novanovastudio.service.ThirdPartyAuthenticationService;
import com.novanovastudio.service.UserService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.http.server.reactive.ServerHttpRequest;
import reactor.core.publisher.Mono;

/**
 * @title        AuthController.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式认证接口
 * @createTime   2026-06-24 18:45:00
 */
@RestController
@RequestMapping("/api/v1/auth")
@RequiredArgsConstructor
public class AuthController {

    /** 用户服务 */
    private final UserService userService;

    /** 认证接口限流服务 */
    private final AuthenticationRateLimitService authenticationRateLimitService;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 在线用户统计服务 */
    private final OnlineUserService onlineUserService;

    /** 第三方账号认证服务 */
    private final ThirdPartyAuthenticationService thirdPartyAuthenticationService;

    /**
     * 发送邮箱验证码
     *
     * @param request SendEmailCodeRequest 请求
     * @param httpRequest ServerHttpRequest HTTP请求
     * @return Mono<ApiResponse<String>> 响应
     */
    @PostMapping("/sendEmailCode")
    public Mono<ApiResponse<String>> sendEmailCode(@Valid @RequestBody UserDtos.SendEmailCodeRequest request, ServerHttpRequest httpRequest) {
        return authenticationRateLimitService.checkEmailCode(httpRequest, request.email())
                .then(userService.sendEmailCode(request))
                .thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 邮箱注册
     *
     * @param request RegisterRequest 注册请求
     * @return Mono<ApiResponse<AuthResponse>> 登录响应
     */
    @PostMapping("/register")
    public Mono<ApiResponse<UserDtos.AuthResponse>> register(@Valid @RequestBody UserDtos.RegisterRequest request) {
        return userService.register(request).map(ApiResponse::ok);
    }

    /**
     * 用户名或邮箱密码登录
     *
     * @param request LoginRequest 登录请求
     * @param httpRequest ServerHttpRequest HTTP请求
     * @return Mono<ApiResponse<AuthResponse>> 登录响应
     */
    @PostMapping("/login")
    public Mono<ApiResponse<UserDtos.AuthResponse>> login(@Valid @RequestBody UserDtos.LoginRequest request, ServerHttpRequest httpRequest) {
        return authenticationRateLimitService.checkLogin(httpRequest)
                .then(userService.login(request))
                .map(ApiResponse::ok);
    }

    /**
     * 请求发送密码重置邮件。
     *
     * @param request RequestPasswordResetRequest 请求
     * @param httpRequest ServerHttpRequest HTTP请求
     * @return Mono<ApiResponse<String>> 响应
     */
    @PostMapping("/requestPasswordReset")
    public Mono<ApiResponse<String>> requestPasswordReset(@Valid @RequestBody UserDtos.RequestPasswordResetRequest request, ServerHttpRequest httpRequest) {
        return authenticationRateLimitService.checkPasswordReset(httpRequest, request.email())
                .then(userService.requestPasswordReset(request))
                .thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 使用重置链接设置新密码。
     *
     * @param request ResetPasswordRequest 重置请求
     * @return Mono<ApiResponse<String>> 响应
     */
    @PostMapping("/resetPassword")
    public Mono<ApiResponse<String>> resetPassword(@Valid @RequestBody UserDtos.ResetPasswordRequest request) {
        return userService.resetPassword(request).thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 退出登录
     *
     * @return Mono<ApiResponse<String>> 响应
     */
    @PostMapping("/logout")
    public Mono<ApiResponse<String>> logout() {
        return currentUserProvider.currentUser()
                .flatMap(user -> onlineUserService.markOffline(user.id()))
                .thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 在线心跳上报（通过 TokenAuthenticationWebFilter 自动刷新最近活跃时间）
     *
     * @return Mono<ApiResponse<String>> 响应
     */
    @PostMapping("/heartbeat")
    public Mono<ApiResponse<String>> heartbeat() {
        return Mono.just(ApiResponse.ok("ok"));
    }

    /**
     * 标记当前用户已阅读欢迎引导。
     *
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/acknowledgeWelcome")
    public Mono<ApiResponse<String>> acknowledgeWelcome() {
        return userService.acknowledgeWelcome().thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 标记当前用户已完成产品引导。
     *
     * @param request CompleteOnboardingRequest 完成的产品引导版本
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/completeOnboarding")
    public Mono<ApiResponse<String>> completeOnboarding(@RequestBody UserDtos.CompleteOnboardingRequest request) {
        return userService.completeOnboarding(request.version()).thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 标记当前用户已完成创作页产品导览。
     *
     * @param request CompleteCreationTourRequest 已完成的创作页产品导览版本
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/completeCreationTour")
    public Mono<ApiResponse<String>> completeCreationTour(@RequestBody UserDtos.CompleteCreationTourRequest request) {
        return userService.completeCreationTour(request.version()).thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 查询当前用户信息
     *
     * @return Mono<ApiResponse<UserProfile>> 当前用户
     */
    @GetMapping("/userInfo")
    public Mono<ApiResponse<UserDtos.UserProfile>> userInfo() {
        return userService.userInfo().map(ApiResponse::ok);
    }

    /**
     * 查询当前登录用户已关联的第三方账号。
     *
     * @return Mono<ApiResponse<OAuth2Dtos.LinkedIdentityListResponse>> 已关联第三方账号列表
     */
    @GetMapping("/listLinkedIdentities")
    public Mono<ApiResponse<OAuth2Dtos.LinkedIdentityListResponse>> listLinkedIdentities() {
        return currentUserProvider.currentUserId()
                .flatMap(thirdPartyAuthenticationService::listLinkedIdentities)
                .map(ApiResponse::ok);
    }

    /**
     * 解除当前登录用户已关联的第三方账号。
     *
     * @param request UnlinkIdentityRequest 解除关联请求
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/unlinkIdentity")
    public Mono<ApiResponse<String>> unlinkIdentity(@Valid @RequestBody OAuth2Dtos.UnlinkIdentityRequest request) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> thirdPartyAuthenticationService.unlinkIdentity(userId, request.providerId()))
                .thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 更新当前用户基础资料。
     *
     * @param request UpdateCurrentUserProfileRequest 用户资料请求
     * @return Mono<ApiResponse<UserProfile>> 更新后的用户资料
     */
    @PostMapping("/updateUserProfile")
    public Mono<ApiResponse<UserDtos.UserProfile>> updateUserProfile(@Valid @RequestBody UserDtos.UpdateCurrentUserProfileRequest request) {
        return userService.updateCurrentUserProfile(request).map(ApiResponse::ok);
    }

    /**
     * 修改当前用户密码。
     *
     * @param request ChangeCurrentUserPasswordRequest 修改密码请求
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/changePassword")
    public Mono<ApiResponse<String>> changePassword(@Valid @RequestBody UserDtos.ChangeCurrentUserPasswordRequest request) {
        return userService.changeCurrentUserPassword(request).thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 完成登录后强制修改密码（无需重复输入临时密码）。
     *
     * @param request CompleteForcedPasswordChangeRequest 强制改密请求
     * @return Mono<ApiResponse<UserProfile>> 更新后的用户资料
     */
    @PostMapping("/completeForcedPasswordChange")
    public Mono<ApiResponse<UserDtos.UserProfile>> completeForcedPasswordChange(@Valid @RequestBody UserDtos.CompleteForcedPasswordChangeRequest request) {
        return userService.completeForcedPasswordChange(request).map(ApiResponse::ok);
    }

    /**
     * 发送绑定真实邮箱验证码。
     *
     * @param request SendEmailCodeRequest 邮箱请求
     * @param httpRequest ServerHttpRequest HTTP请求
     * @return Mono<ApiResponse<String>> 操作响应
     */
    @PostMapping("/sendBindEmailCode")
    public Mono<ApiResponse<String>> sendBindEmailCode(@Valid @RequestBody UserDtos.SendEmailCodeRequest request, ServerHttpRequest httpRequest) {
        return authenticationRateLimitService.checkEmailCode(httpRequest, request.email())
                .then(userService.sendBindEmailCode(request))
                .thenReturn(ApiResponse.ok("ok"));
    }

    /**
     * 为当前登录用户绑定真实邮箱。
     *
     * @param request BindEmailRequest 绑定请求
     * @return Mono<ApiResponse<UserProfile>> 更新后的用户资料
     */
    @PostMapping("/bindEmail")
    public Mono<ApiResponse<UserDtos.UserProfile>> bindEmail(@Valid @RequestBody UserDtos.BindEmailRequest request) {
        return userService.bindEmail(request).map(ApiResponse::ok);
    }
}
