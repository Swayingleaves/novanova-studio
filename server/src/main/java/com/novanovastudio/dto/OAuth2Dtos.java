package com.novanovastudio.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * OAuth2认证接口数据结构
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-15 00:00
 */
public final class OAuth2Dtos {

    /**
     * 禁止实例化。
     */
    private OAuth2Dtos() {
    }

    /**
     * 第三方登录渠道信息。
     *
     * @param providerId 渠道唯一标识
     * @param displayName 渠道展示名称
     * @param authorizationPath 授权入口路径
     */
    public record ProviderInfo(String providerId, String displayName, String authorizationPath) {
    }

    /**
     * 第三方登录渠道列表。
     *
     * @param providers 已启用渠道
     */
    public record ProviderListResponse(List<ProviderInfo> providers) {
    }

    /**
     * OAuth2授权准备请求。
     *
     * @param providerId 渠道唯一标识
     * @param invitationCode 可选邀请码
     */
    public record PrepareAuthorizationRequest(@NotBlank(message = "business.signInProviderIsRequired") String providerId,
                                              @Size(max = 16, message = "business.invitationCodeMustNotExceed16Characters") String invitationCode) {
    }

    /**
     * OAuth2授权准备响应。
     *
     * @param authorizationPath 已验证的授权入口路径
     */
    public record PrepareAuthorizationResponse(String authorizationPath) {
    }

    /**
     * 一次性登录码兑换请求。
     *
     * @param loginCode 一次性登录码
     */
    public record ExchangeLoginCodeRequest(@NotBlank(message = "business.oneTimeSignInCodeIsRequired") String loginCode) {
    }

    /**
     * 查询待绑定邮箱上下文请求。
     *
     * @param bindToken 一次性待绑定令牌
     */
    public record GetPendingBindingRequest(@NotBlank(message = "business.oAuthPendingBindTokenIsRequired") String bindToken) {
    }

    /**
     * 待绑定邮箱的第三方账号摘要。
     *
     * @param providerId 渠道唯一标识
     * @param displayName 渠道展示名称
     * @param nickname 第三方昵称
     * @param avatar 第三方头像地址
     */
    public record PendingBindingResponse(String providerId, String displayName, String nickname, String avatar) {
    }

    /**
     * 发送第三方登录绑定邮箱验证码请求。
     *
     * @param bindToken 一次性待绑定令牌
     * @param email 目标邮箱
     */
    public record SendBindingEmailCodeRequest(@NotBlank(message = "business.oAuthPendingBindTokenIsRequired") String bindToken,
                                              @NotBlank(message = "business.invalidEmailAddress") @Email(message = "business.invalidEmailAddress") String email) {
    }

    /**
     * 完成第三方登录邮箱验证绑定请求。
     *
     * @param bindToken 一次性待绑定令牌
     * @param email 目标邮箱
     * @param code 6位邮箱验证码
     */
    public record CompleteEmailBindingRequest(@NotBlank(message = "business.oAuthPendingBindTokenIsRequired") String bindToken,
                                              @NotBlank(message = "business.invalidEmailAddress") @Email(message = "business.invalidEmailAddress") String email,
                                              @NotBlank(message = "business.emailCodeIsInvalidOrExpired") String code) {
    }

    /**
     * 当前用户已关联的第三方账号摘要。
     *
     * @param providerId 渠道唯一标识
     * @param displayName 渠道展示名称
     * @param nickname 第三方昵称
     * @param avatar 第三方头像地址
     * @param linkedAt 关联时间（ISO偏移时间字符串）
     */
    public record LinkedIdentityInfo(String providerId, String displayName, String nickname, String avatar, String linkedAt) {
    }

    /**
     * 当前用户已关联的第三方账号列表。
     *
     * @param identities 已关联第三方账号
     */
    public record LinkedIdentityListResponse(List<LinkedIdentityInfo> identities) {
    }

    /**
     * 解除第三方账号关联请求。
     *
     * @param providerId 渠道唯一标识
     */
    public record UnlinkIdentityRequest(@NotBlank(message = "business.signInProviderIsRequired") String providerId) {
    }
}
