package com.novanovastudio.security.oauth2;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.novanovastudio.service.OAuthProviderConfigService;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.user.OAuth2User;

/**
 * Google认证渠道测试
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-16 00:00
 */
class GoogleOAuth2ProviderTest {

    /**
     * 验证已认证Google账号可以解析为标准身份。
     */
    @Test
    @DisplayName("已验证邮箱的Google账号可以解析")
    void shouldResolveVerifiedGoogleIdentity() {
        GoogleOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/google");
        OAuth2User user = oauth2User(Map.of(
                "sub", "google-user-123",
                "email", "USER@EXAMPLE.COM",
                "email_verified", true,
                "name", "Google用户",
                "picture", "https://example.com/avatar.png"
        ));

        ThirdPartyUserIdentity identity = provider.resolveIdentity(user);

        assertEquals("google", identity.providerId());
        assertEquals("google-user-123", identity.providerUserId());
        assertEquals("user@example.com", identity.email());
        assertEquals("Google用户", identity.nickname());
        assertEquals("https://example.com/avatar.png", identity.avatar());
    }

    /**
     * 验证未认证邮箱不能登录。
     */
    @Test
    @DisplayName("未验证邮箱的Google账号不能登录")
    void shouldRejectUnverifiedEmail() {
        GoogleOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/google");

        OAuth2LoginException exception = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("sub", "google-user-123", "email", "user@example.com", "email_verified", false))));

        assertEquals("emailUnverified", exception.getErrorCode());
    }

    /**
     * 验证缺少或格式不正确的邮箱不能登录。
     */
    @Test
    @DisplayName("Google账号缺少或返回无效邮箱时不能登录")
    void shouldRejectMissingOrInvalidEmail() {
        GoogleOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/google");

        OAuth2LoginException missingEmailException = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("sub", "google-user-123", "email_verified", true))));
        OAuth2LoginException invalidEmailException = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("sub", "google-user-123", "email", "invalid-email", "email_verified", true))));

        assertEquals("emailUnavailable", missingEmailException.getErrorCode());
        assertEquals("emailUnavailable", invalidEmailException.getErrorCode());
    }

    /**
     * 验证缺少第三方用户标识不能登录。
     */
    @Test
    @DisplayName("Google账号缺少用户标识时不能登录")
    void shouldRejectMissingProviderUserId() {
        GoogleOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/google");

        OAuth2LoginException exception = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("email", "user@example.com", "email_verified", true))));

        assertEquals("providerIdentityUnavailable", exception.getErrorCode());
    }

    /**
     * 验证超过 255 字符但不超过 1024 字符的 Google 长头像地址可以正常登录，超过 1024 字符时拒绝登录。
     */
    @Test
    @DisplayName("Google头像地址过长时不能登录")
    void shouldRejectOversizedProfile() {
        GoogleOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/google");
        String longAvatar = "https://lh3.googleusercontent.com/a/" + "a".repeat(300);
        ThirdPartyUserIdentity accepted = provider.resolveIdentity(oauth2User(Map.of(
                "sub", "google-user-123",
                "email", "user@example.com",
                "email_verified", true,
                "picture", longAvatar
        )));
        assertEquals(longAvatar, accepted.avatar());

        OAuth2User oversizedUser = oauth2User(Map.of(
                "sub", "google-user-123",
                "email", "user@example.com",
                "email_verified", true,
                "picture", "a".repeat(1025)
        ));

        OAuth2LoginException exception = assertThrows(OAuth2LoginException.class, () -> provider.resolveIdentity(oversizedUser));

        assertEquals("providerProfileInvalid", exception.getErrorCode());
    }

    /**
     * 验证正确配置会生成Google客户端注册信息。
     */
    @Test
    @DisplayName("正确Google配置可以生成客户端注册信息")
    void shouldCreateGoogleClientRegistration() {
        GoogleOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/google");

        assertEquals("google", provider.clientRegistration().getRegistrationId());
        assertEquals(ClientAuthenticationMethod.CLIENT_SECRET_POST, provider.clientRegistration().getClientAuthenticationMethod());
    }

    /**
     * 验证错误回调地址和缺失客户端配置都会拒绝启动。
     */
    @Test
    @DisplayName("Google回调地址或客户端配置错误时拒绝启动")
    void shouldRejectInvalidRedirectUriOrMissingConfiguration() {
        GoogleOAuth2Provider invalidRedirectProvider = provider(
                "https://studio.example.com/api/v1/auth/oauth/callback/google?source=invalid");
        OAuthProviderConfigService missingClientIdService = mock(OAuthProviderConfigService.class);
        when(missingClientIdService.find("google")).thenReturn(Optional.of(new ThirdPartyOAuth2Configuration(
                "google", true, "", "google-client-secret", "https://studio.example.com/api/v1/auth/oauth/callback/google")));
        GoogleOAuth2Provider missingClientIdProvider = new GoogleOAuth2Provider(missingClientIdService);
        OAuthProviderConfigService missingConfigService = mock(OAuthProviderConfigService.class);
        when(missingConfigService.find("google")).thenReturn(Optional.empty());
        GoogleOAuth2Provider missingConfigProvider = new GoogleOAuth2Provider(missingConfigService);

        assertThrows(IllegalStateException.class, invalidRedirectProvider::clientRegistration);
        assertThrows(IllegalStateException.class, missingClientIdProvider::clientRegistration);
        assertThrows(IllegalStateException.class, missingConfigProvider::clientRegistration);
    }

    /**
     * 创建启用且完整的Google认证渠道。
     *
     * @param redirectUri String OAuth2回调地址
     * @return GoogleOAuth2Provider Google认证渠道
     */
    private GoogleOAuth2Provider provider(String redirectUri) {
        OAuthProviderConfigService service = mock(OAuthProviderConfigService.class);
        when(service.find("google")).thenReturn(Optional.of(new ThirdPartyOAuth2Configuration(
                "google", true, "google-client-id", "google-client-secret", redirectUri)));
        return new GoogleOAuth2Provider(service);
    }

    /**
     * 创建携带指定属性的用户桩对象。
     *
     * @param attributes Map<String, Object> 用户属性
     * @return OAuth2User 用户桩对象
     */
    private OAuth2User oauth2User(Map<String, Object> attributes) {
        OAuth2User user = mock(OAuth2User.class);
        when(user.getAttributes()).thenReturn(attributes);
        return user;
    }
}
