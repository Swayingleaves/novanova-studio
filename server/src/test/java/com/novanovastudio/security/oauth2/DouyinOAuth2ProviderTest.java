package com.novanovastudio.security.oauth2;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.novanovastudio.service.OAuthProviderConfigService;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.user.OAuth2User;

/**
 * 抖音认证渠道测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 19:45
 */
class DouyinOAuth2ProviderTest {

    /**
     * 验证抖音用户信息可以解析为以 union_id 为标识且无邮箱的标准身份。
     */
    @Test
    @DisplayName("抖音用户信息可以解析为union_id标识且邮箱为空")
    void shouldResolveDouyinIdentity() {
        DouyinOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/douyin");
        OAuth2User user = oauth2User(Map.of(
                "open_id", "_000abc123",
                "union_id", "37337302-467d-5d3f-99d2-dc602a2496f6",
                "nickname", "抖音创作者",
                "avatar", "https://p3.douyinpic.com/avatar.jpg"
        ));

        ThirdPartyUserIdentity identity = provider.resolveIdentity(user);

        assertEquals("douyin", identity.providerId());
        assertEquals("37337302-467d-5d3f-99d2-dc602a2496f6", identity.providerUserId());
        assertEquals("", identity.email());
        assertEquals("抖音创作者", identity.nickname());
        assertEquals("https://p3.douyinpic.com/avatar.jpg", identity.avatar());
    }

    /**
     * 验证缺少昵称时自动回退默认昵称，超长昵称自动截断至 50 字符。
     */
    @Test
    @DisplayName("抖音缺少或超长昵称时自动规范化")
    void shouldFallbackAndTruncateNickname() {
        DouyinOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/douyin");

        ThirdPartyUserIdentity fallback = provider.resolveIdentity(oauth2User(Map.of("union_id", "union-123")));
        ThirdPartyUserIdentity truncated = provider.resolveIdentity(oauth2User(Map.of(
                "union_id", "union-123",
                "nickname", "抖".repeat(80)
        )));

        assertEquals("抖音用户", fallback.nickname());
        assertEquals(50, truncated.nickname().length());
    }

    /**
     * 验证缺少 union_id 或超长头像地址会拒绝登录。
     */
    @Test
    @DisplayName("抖音缺少union_id或头像过长时拒绝登录")
    void shouldRejectMissingUnionIdOrOversizedAvatar() {
        DouyinOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/douyin");

        OAuth2LoginException missingUnionId = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("open_id", "_000abc123", "nickname", "抖音用户"))));
        OAuth2LoginException oversizedAvatar = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("union_id", "union-123", "avatar", "a".repeat(1025)))));

        assertEquals("providerIdentityUnavailable", missingUnionId.getErrorCode());
        assertEquals("providerProfileInvalid", oversizedAvatar.getErrorCode());
    }

    /**
     * 验证正确配置可以生成抖音客户端注册信息且授权范围固定为 user_info。
     */
    @Test
    @DisplayName("正确抖音配置可以生成客户端注册信息")
    void shouldCreateDouyinClientRegistration() {
        DouyinOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/douyin");

        ClientRegistration registration = provider.clientRegistration();

        assertEquals("douyin", registration.getRegistrationId());
        assertEquals(ClientAuthenticationMethod.CLIENT_SECRET_POST, registration.getClientAuthenticationMethod());
        assertEquals(Set.of("user_info"), registration.getScopes());
        assertEquals("union_id", registration.getProviderDetails().getUserInfoEndpoint().getUserNameAttributeName());
        assertTrue(registration.getProviderDetails().getAuthorizationUri().contains("open.douyin.com/platform/oauth/connect"));
    }

    /**
     * 验证错误回调地址或缺失配置时会拒绝生成客户端注册信息。
     */
    @Test
    @DisplayName("抖音回调地址或配置缺失时拒绝注册")
    void shouldRejectInvalidRedirectUriOrMissingConfiguration() {
        DouyinOAuth2Provider invalidRedirectProvider = provider(
                "https://studio.example.com/api/v1/auth/oauth/callback/google");
        OAuthProviderConfigService missingService = mock(OAuthProviderConfigService.class);
        when(missingService.find("douyin")).thenReturn(Optional.empty());
        DouyinOAuth2Provider missingConfigProvider = new DouyinOAuth2Provider(missingService);

        assertThrows(IllegalStateException.class, invalidRedirectProvider::clientRegistration);
        assertThrows(IllegalStateException.class, missingConfigProvider::clientRegistration);
    }

    /**
     * 创建启用且完整的抖音认证渠道。
     *
     * @param redirectUri String OAuth2 回调地址
     * @return DouyinOAuth2Provider 抖音认证渠道
     */
    private DouyinOAuth2Provider provider(String redirectUri) {
        OAuthProviderConfigService service = mock(OAuthProviderConfigService.class);
        when(service.find("douyin")).thenReturn(Optional.of(new ThirdPartyOAuth2Configuration(
                "douyin", true, "douyin-client-key", "douyin-client-secret", redirectUri)));
        return new DouyinOAuth2Provider(service);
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
