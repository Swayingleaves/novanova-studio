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
 * 微信开放平台网站应用认证渠道测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 20:35
 */
class WeChatOAuth2ProviderTest {

    /**
     * 验证微信用户信息使用 unionid 作为唯一标识并返回空邮箱。
     */
    @Test
    @DisplayName("微信用户信息可以解析为unionid标识且邮箱为空")
    void shouldResolveWeChatIdentity() {
        WeChatOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/wechat");
        OAuth2User user = oauth2User(Map.of(
                "unionid", "o6_bmasdasdsad6_2sgVt7hMZOPfL",
                "openid", "OPENID123",
                "nickname", "微信创作者",
                "headimgurl", "https://thirdwx.qlogo.cn/mmopen/avatar.jpg"
        ));

        ThirdPartyUserIdentity identity = provider.resolveIdentity(user);

        assertEquals("wechat", identity.providerId());
        assertEquals("o6_bmasdasdsad6_2sgVt7hMZOPfL", identity.providerUserId());
        assertEquals("", identity.email());
        assertEquals("微信创作者", identity.nickname());
        assertEquals("https://thirdwx.qlogo.cn/mmopen/avatar.jpg", identity.avatar());
    }

    /**
     * 验证缺少昵称时回退默认昵称，超长昵称自动截断至 50 字符。
     */
    @Test
    @DisplayName("微信缺少或超长昵称时自动规范化")
    void shouldFallbackAndTruncateNickname() {
        WeChatOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/wechat");

        ThirdPartyUserIdentity fallback = provider.resolveIdentity(oauth2User(Map.of("unionid", "union-1")));
        ThirdPartyUserIdentity truncated = provider.resolveIdentity(oauth2User(Map.of(
                "unionid", "union-1",
                "nickname", "微".repeat(80)
        )));

        assertEquals("微信用户", fallback.nickname());
        assertEquals(50, truncated.nickname().length());
    }

    /**
     * 验证缺少 unionid 或超长头像地址会拒绝登录。
     */
    @Test
    @DisplayName("微信缺少unionid或头像过长时拒绝登录")
    void shouldRejectMissingUnionIdOrOversizedAvatar() {
        WeChatOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/wechat");

        OAuth2LoginException missingUnionId = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("openid", "open-1", "nickname", "微信用户"))));
        OAuth2LoginException oversizedAvatar = assertThrows(OAuth2LoginException.class,
                () -> provider.resolveIdentity(oauth2User(Map.of("unionid", "union-1", "headimgurl", "a".repeat(1025)))));

        assertEquals("providerIdentityUnavailable", missingUnionId.getErrorCode());
        assertEquals("providerProfileInvalid", oversizedAvatar.getErrorCode());
    }

    /**
     * 验证正确配置可以生成微信客户端注册信息且授权范围固定为 snsapi_login。
     */
    @Test
    @DisplayName("正确微信配置可以生成客户端注册信息")
    void shouldCreateWeChatClientRegistration() {
        WeChatOAuth2Provider provider = provider("https://studio.example.com/api/v1/auth/oauth/callback/wechat");

        ClientRegistration registration = provider.clientRegistration();

        assertEquals("wechat", registration.getRegistrationId());
        assertEquals(ClientAuthenticationMethod.CLIENT_SECRET_POST, registration.getClientAuthenticationMethod());
        assertEquals(Set.of("snsapi_login"), registration.getScopes());
        assertEquals("unionid", registration.getProviderDetails().getUserInfoEndpoint().getUserNameAttributeName());
        assertTrue(registration.getProviderDetails().getAuthorizationUri().contains("open.weixin.qq.com/connect/qrconnect"));
    }

    /**
     * 验证错误回调地址或缺失配置时会拒绝生成客户端注册信息。
     */
    @Test
    @DisplayName("微信回调地址或配置缺失时拒绝注册")
    void shouldRejectInvalidRedirectUriOrMissingConfiguration() {
        WeChatOAuth2Provider invalidRedirectProvider = provider(
                "https://studio.example.com/api/v1/auth/oauth/callback/douyin");
        OAuthProviderConfigService missingService = mock(OAuthProviderConfigService.class);
        when(missingService.find("wechat")).thenReturn(Optional.empty());
        WeChatOAuth2Provider missingConfigProvider = new WeChatOAuth2Provider(missingService);

        assertThrows(IllegalStateException.class, invalidRedirectProvider::clientRegistration);
        assertThrows(IllegalStateException.class, missingConfigProvider::clientRegistration);
    }

    /**
     * 创建启用且完整的微信认证渠道。
     *
     * @param redirectUri String OAuth2 回调地址
     * @return WeChatOAuth2Provider 微信认证渠道
     */
    private WeChatOAuth2Provider provider(String redirectUri) {
        OAuthProviderConfigService service = mock(OAuthProviderConfigService.class);
        when(service.find("wechat")).thenReturn(Optional.of(new ThirdPartyOAuth2Configuration(
                "wechat", true, "wx1234567890", "wx-app-secret", redirectUri)));
        return new WeChatOAuth2Provider(service);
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
