package com.novanovastudio.security.oauth2;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.endpoint.OAuth2AccessTokenResponse;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.web.reactive.function.client.WebClient;

/**
 * 微信开放平台网站应用非标 OAuth2 协议客户端测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 20:35
 */
class WeChatOAuth2ClientTest {

    /**
     * 验证微信扫码授权链接使用 appid、snsapi_login 与 #wechat_redirect，且不含 client_id 或 PKCE。
     */
    @Test
    @DisplayName("微信扫码URL使用appid与#wechat_redirect且不含PKCE")
    void shouldBuildWeChatAuthorizationRequestUri() {
        WeChatOAuth2Client client = new WeChatOAuth2Client(WebClient.builder());

        String uri = client.buildAuthorizationRequestUri(
                WeChatOAuth2Provider.AUTHORIZATION_URI,
                "wx1234567890",
                Set.of("snsapi_login"),
                "https://studio.example.com/api/v1/auth/oauth/callback/wechat",
                "state-wx");

        assertTrue(uri.startsWith("https://open.weixin.qq.com/connect/qrconnect?"));
        assertTrue(uri.contains("appid=wx1234567890"));
        assertTrue(uri.contains("redirect_uri=https%3A%2F%2Fstudio.example.com%2Fapi%2Fv1%2Fauth%2Foauth%2Fcallback%2Fwechat"));
        assertTrue(uri.contains("response_type=code"));
        assertTrue(uri.contains("scope=snsapi_login"));
        assertTrue(uri.contains("state=state-wx"));
        assertTrue(uri.contains("login_type=jssdk"));
        assertTrue(uri.contains("self_redirect=false"));
        assertTrue(uri.contains("stylelite=1"));
        assertTrue(uri.contains("fast_login=0"));
        assertTrue(uri.endsWith("#wechat_redirect"));
        assertFalse(uri.contains("client_id="));
        assertFalse(uri.contains("code_challenge="));
    }

    /**
     * 验证微信成功令牌响应可以提取 access_token、openid 与 unionid。
     */
    @Test
    @DisplayName("解析微信成功令牌响应")
    void shouldParseValidTokenResponse() {
        WeChatOAuth2Client client = new WeChatOAuth2Client(WebClient.builder());
        String json = """
                {
                  "access_token": "wx-act-123",
                  "expires_in": 7200,
                  "refresh_token": "wx-rft-123",
                  "openid": "OPENID_1",
                  "scope": "snsapi_login",
                  "unionid": "UNIONID_1"
                }
                """;

        OAuth2AccessTokenResponse response = client.parseTokenResponse(json);

        assertEquals("wx-act-123", response.getAccessToken().getTokenValue());
        assertEquals("OPENID_1", response.getAdditionalParameters().get("openid"));
        assertEquals("UNIONID_1", response.getAdditionalParameters().get("unionid"));
        assertEquals(Set.of("snsapi_login"), response.getAccessToken().getScopes());
    }

    /**
     * 验证微信令牌接口返回非零 errcode 时抛出认证异常。
     */
    @Test
    @DisplayName("微信令牌接口返回errcode非0时抛出异常")
    void shouldRejectErrorTokenResponse() {
        WeChatOAuth2Client client = new WeChatOAuth2Client(WebClient.builder());
        String json = """
                {
                  "errcode": 40029,
                  "errmsg": "invalid code"
                }
                """;

        OAuth2AuthenticationException exception = assertThrows(OAuth2AuthenticationException.class,
                () -> client.parseTokenResponse(json));

        assertEquals("invalid_token_response", exception.getError().getErrorCode());
    }

    /**
     * 验证微信用户信息响应可以提取 unionid、nickname 与 headimgurl，并支持令牌 unionid 兜底。
     */
    @Test
    @DisplayName("解析微信成功用户信息响应")
    void shouldParseValidUserInfoResponse() {
        WeChatOAuth2Client client = new WeChatOAuth2Client(WebClient.builder());
        String json = """
                {
                  "openid": "OPENID_1",
                  "nickname": "微信用户A",
                  "headimgurl": "https://thirdwx.qlogo.cn/mmopen/a.jpg",
                  "unionid": "UNIONID_1"
                }
                """;

        OAuth2User user = client.parseUserInfoResponse(json, "");

        assertEquals("UNIONID_1", user.getName());
        assertEquals("微信用户A", user.getAttributes().get("nickname"));
        assertEquals("https://thirdwx.qlogo.cn/mmopen/a.jpg", user.getAttributes().get("headimgurl"));
    }

    /**
     * 验证微信用户信息接口返回 errcode 非 0 或缺少 unionid 时抛出认证异常。
     */
    @Test
    @DisplayName("微信用户信息异常时抛出认证异常")
    void shouldRejectInvalidUserInfoResponse() {
        WeChatOAuth2Client client = new WeChatOAuth2Client(WebClient.builder());

        assertThrows(OAuth2AuthenticationException.class,
                () -> client.parseUserInfoResponse("{\"errcode\":40003,\"errmsg\":\"invalid openid\"}", "UNIONID_1"));
        assertThrows(OAuth2AuthenticationException.class,
                () -> client.parseUserInfoResponse("{\"openid\":\"OPENID_1\",\"nickname\":\"noUnion\"}", ""));
    }
}
