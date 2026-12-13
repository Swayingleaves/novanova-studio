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
 * 抖音非标 OAuth2 协议客户端测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 19:45
 */
class DouyinOAuth2ClientTest {

    /**
     * 验证抖音授权链接使用 client_key 且不附加 client_id 与 PKCE 参数。
     */
    @Test
    @DisplayName("抖音授权URL使用client_key且不含client_id或PKCE")
    void shouldBuildDouyinAuthorizationRequestUri() {
        DouyinOAuth2Client client = new DouyinOAuth2Client(WebClient.builder());

        String uri = client.buildAuthorizationRequestUri(
                DouyinOAuth2Provider.AUTHORIZATION_URI,
                "aw123456",
                Set.of("user_info"),
                "https://studio.example.com/api/v1/auth/oauth/callback/douyin",
                "state-xyz");

        assertTrue(uri.startsWith("https://open.douyin.com/platform/oauth/connect?"));
        assertTrue(uri.contains("client_key=aw123456"));
        assertTrue(uri.contains("response_type=code"));
        assertTrue(uri.contains("scope=user_info"));
        assertTrue(uri.contains("redirect_uri=https%3A%2F%2Fstudio.example.com%2Fapi%2Fv1%2Fauth%2Foauth%2Fcallback%2Fdouyin"));
        assertTrue(uri.contains("state=state-xyz"));
        assertFalse(uri.contains("client_id="));
        assertFalse(uri.contains("code_challenge="));
    }

    /**
     * 验证抖音成功令牌响应可以提取 access_token 与 open_id。
     */
    @Test
    @DisplayName("解析抖音成功令牌响应")
    void shouldParseValidTokenResponse() {
        DouyinOAuth2Client client = new DouyinOAuth2Client(WebClient.builder());
        String json = """
                {
                  "message": "success",
                  "data": {
                    "access_token": "act.123456",
                    "expires_in": 86400,
                    "open_id": "_000openId",
                    "scope": "user_info"
                  }
                }
                """;

        OAuth2AccessTokenResponse response = client.parseTokenResponse(json);

        assertEquals("act.123456", response.getAccessToken().getTokenValue());
        assertEquals("_000openId", response.getAdditionalParameters().get("open_id"));
        assertEquals(Set.of("user_info"), response.getAccessToken().getScopes());
    }

    /**
     * 验证抖音令牌接口返回非零 error_code 时抛出认证异常。
     */
    @Test
    @DisplayName("抖音令牌接口返回error_code非0时抛出异常")
    void shouldRejectErrorTokenResponse() {
        DouyinOAuth2Client client = new DouyinOAuth2Client(WebClient.builder());
        String json = """
                {
                  "message": "error",
                  "data": {
                    "error_code": 10002,
                    "description": "参数不合法"
                  }
                }
                """;

        OAuth2AuthenticationException exception = assertThrows(OAuth2AuthenticationException.class,
                () -> client.parseTokenResponse(json));

        assertEquals("invalid_token_response", exception.getError().getErrorCode());
    }

    /**
     * 验证抖音用户信息接口可以提取 union_id、nickname 与 avatar。
     */
    @Test
    @DisplayName("解析抖音成功用户信息响应")
    void shouldParseValidUserInfoResponse() {
        DouyinOAuth2Client client = new DouyinOAuth2Client(WebClient.builder());
        String json = """
                {
                  "message": "success",
                  "data": {
                    "error_code": 0,
                    "open_id": "_000openId",
                    "union_id": "union-1",
                    "nickname": "小抖",
                    "avatar": "https://example.com/dy.png"
                  }
                }
                """;

        OAuth2User user = client.parseUserInfoResponse(json);

        assertEquals("union-1", user.getName());
        assertEquals("小抖", user.getAttributes().get("nickname"));
        assertEquals("https://example.com/dy.png", user.getAttributes().get("avatar"));
    }

    /**
     * 验证抖音用户信息缺少 union_id 或 error_code 非 0 时拒绝登录。
     */
    @Test
    @DisplayName("抖音用户信息异常时抛出认证异常")
    void shouldRejectInvalidUserInfoResponse() {
        DouyinOAuth2Client client = new DouyinOAuth2Client(WebClient.builder());

        assertThrows(OAuth2AuthenticationException.class, () -> client.parseUserInfoResponse("{\"data\":{\"error_code\":2100005}}"));
        assertThrows(OAuth2AuthenticationException.class, () -> client.parseUserInfoResponse("{\"data\":{\"error_code\":0,\"open_id\":\"_000openId\",\"nickname\":\"noUnionId\"}}"));
    }
}
