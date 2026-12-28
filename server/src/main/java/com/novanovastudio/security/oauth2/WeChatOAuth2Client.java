package com.novanovastudio.security.oauth2;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.oauth2.client.endpoint.OAuth2AuthorizationCodeGrantRequest;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserRequest;
import org.springframework.security.oauth2.core.OAuth2AccessToken;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.endpoint.OAuth2AccessTokenResponse;
import org.springframework.security.oauth2.core.user.DefaultOAuth2User;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.security.oauth2.core.user.OAuth2UserAuthority;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.util.UriComponentsBuilder;
import reactor.core.publisher.Mono;

/**
 * 微信开放平台网站应用非标 OAuth2 协议客户端。
 * <p>
 * 负责构建 {@code qrconnect} 扫码授权 URL（使用 {@code appid} 且末尾附带 {@code #wechat_redirect}，不含 PKCE），
 * 并以 GET 请求换取 {@code access_token} 及拉取 {@code userinfo}，以兼容微信返回的 {@code text/plain} JSON。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 20:32
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class WeChatOAuth2Client {

    /** WebClient 构建器 */
    private final WebClient.Builder webClientBuilder;

    /**
     * 构建微信网站应用扫码授权 URL。
     *
     * @param authorizationUri String 微信扫码授权端点
     * @param appId String 微信网站应用 AppID
     * @param scopes Set<String> 授权范围集合
     * @param redirectUri String 回调地址
     * @param state String 防跨站状态参数
     * @return String 完整微信扫码授权 URL
     */
    public String buildAuthorizationRequestUri(String authorizationUri,
                                               String appId,
                                               Set<String> scopes,
                                               String redirectUri,
                                               String state) {
        String scopeValue = String.join(",", scopes);
        return UriComponentsBuilder.fromUriString(authorizationUri)
                .queryParam("appid", encodeQueryValue(appId))
                .queryParam("redirect_uri", encodeQueryValue(redirectUri))
                .queryParam("response_type", "code")
                .queryParam("scope", encodeQueryValue(scopeValue))
                .queryParam("state", encodeQueryValue(state))
                // 微信网页内嵌扫码，禁用 PC 快速登录并在顶层窗口处理回调，避免在二维码框内加载登录页。
                .queryParam("login_type", "jssdk")
                .queryParam("self_redirect", "false")
                .queryParam("stylelite", "1")
                .queryParam("fast_login", "0")
                .fragment("wechat_redirect")
                .build(true)
                .toUriString();
    }

    /**
     * 使用授权码向微信开放平台换取 access_token、openid 与 unionid。
     *
     * @param grantRequest OAuth2AuthorizationCodeGrantRequest 授权码请求
     * @return Mono<OAuth2AccessTokenResponse> 标准 OAuth2 令牌响应
     */
    public Mono<OAuth2AccessTokenResponse> exchangeAccessToken(OAuth2AuthorizationCodeGrantRequest grantRequest) {
        String tokenUri = grantRequest.getClientRegistration().getProviderDetails().getTokenUri();
        String appId = grantRequest.getClientRegistration().getClientId();
        String secret = grantRequest.getClientRegistration().getClientSecret();
        String code = grantRequest.getAuthorizationExchange().getAuthorizationResponse().getCode();

        String requestUrl = UriComponentsBuilder.fromUriString(tokenUri)
                .queryParam("appid", encodeQueryValue(appId))
                .queryParam("secret", encodeQueryValue(secret))
                .queryParam("code", encodeQueryValue(code))
                .queryParam("grant_type", "authorization_code")
                .build(true)
                .toUriString();

        log.info("请求微信OAuth2令牌接口: url={}, headers={{}}, params={{appid={}, secret=***, code={}, grant_type=authorization_code}}",
                tokenUri, appId, maskValue(code));

        return webClientBuilder.build()
                .get()
                .uri(requestUrl)
                .retrieve()
                .bodyToMono(String.class)
                .doOnNext(responseBody -> log.info("微信OAuth2令牌接口响应: url={}, body={}", tokenUri, maskTokenResponse(responseBody)))
                .onErrorMap(exception -> !(exception instanceof OAuth2AuthenticationException),
                        exception -> {
                            log.error("调用微信OAuth2令牌接口失败: url={}", tokenUri, exception);
                            return new OAuth2AuthenticationException(new OAuth2Error("invalid_token_response", "调用微信令牌接口失败", null), exception);
                        })
                .map(this::parseTokenResponse);
    }

    /**
     * 使用 access_token 与 openid 拉取微信用户公开信息（包含 unionid、nickname、headimgurl）。
     *
     * @param userRequest OAuth2UserRequest 用户信息请求
     * @return Mono<OAuth2User> 标准化 OAuth2 用户声明
     */
    public Mono<OAuth2User> loadUser(OAuth2UserRequest userRequest) {
        String userInfoUri = userRequest.getClientRegistration().getProviderDetails().getUserInfoEndpoint().getUri();
        String accessToken = userRequest.getAccessToken().getTokenValue();
        String openId = stringParameter(userRequest.getAdditionalParameters().get("openid"));
        String fallbackUnionId = stringParameter(userRequest.getAdditionalParameters().get("unionid"));
        if (!StringUtils.hasText(openId)) {
            return Mono.error(new OAuth2AuthenticationException(new OAuth2Error("missing_open_id", "微信令牌响应缺少 openid", null)));
        }

        String requestUrl = UriComponentsBuilder.fromUriString(userInfoUri)
                .queryParam("access_token", encodeQueryValue(accessToken))
                .queryParam("openid", encodeQueryValue(openId))
                .queryParam("lang", "zh_CN")
                .build(true)
                .toUriString();

        log.info("请求微信用户信息接口: url={}, headers={{}}, params={{access_token=***, openid={}, lang=zh_CN}}",
                userInfoUri, openId);

        return webClientBuilder.build()
                .get()
                .uri(requestUrl)
                .retrieve()
                .bodyToMono(String.class)
                .doOnNext(responseBody -> log.info("微信用户信息接口响应: url={}, body={}", userInfoUri, responseBody))
                .onErrorMap(exception -> !(exception instanceof OAuth2AuthenticationException),
                        exception -> {
                            log.error("调用微信用户信息接口失败: url={}", userInfoUri, exception);
                            return new OAuth2AuthenticationException(new OAuth2Error("invalid_user_info_response", "调用微信用户信息接口失败", null), exception);
                        })
                .map(body -> parseUserInfoResponse(body, fallbackUnionId));
    }

    /**
     * 解析微信令牌响应 JSON。
     *
     * @param responseBody String 微信接口响应正文
     * @return OAuth2AccessTokenResponse 标准 OAuth2 令牌响应
     */
    OAuth2AccessTokenResponse parseTokenResponse(String responseBody) {
        JSONObject root = parseWeChatObject(responseBody, "invalid_token_response", "微信令牌响应解析失败");
        String accessToken = root.getString("access_token");
        String openId = root.getString("openid");
        if (!StringUtils.hasText(accessToken) || !StringUtils.hasText(openId)) {
            throw new OAuth2AuthenticationException(new OAuth2Error("invalid_token_response", "微信令牌响应缺少 access_token 或 openid", null));
        }
        long expiresIn = root.getLongValue("expires_in", 7200L);
        String rawScope = root.getString("scope");
        Set<String> scopes = StringUtils.hasText(rawScope)
                ? Arrays.stream(rawScope.split(",")).map(String::trim).filter(StringUtils::hasText).collect(Collectors.toSet())
                : Set.of(WeChatOAuth2Provider.SCOPE_SNSAPI_LOGIN);
        Map<String, Object> additionalParameters = new LinkedHashMap<>();
        additionalParameters.put("openid", openId.trim());
        String unionId = root.getString("unionid");
        if (StringUtils.hasText(unionId)) {
            additionalParameters.put("unionid", unionId.trim());
        }
        return OAuth2AccessTokenResponse.withToken(accessToken.trim())
                .tokenType(OAuth2AccessToken.TokenType.BEARER)
                .expiresIn(expiresIn)
                .scopes(scopes)
                .additionalParameters(additionalParameters)
                .build();
    }

    /**
     * 解析微信用户信息响应 JSON。
     *
     * @param responseBody String 微信接口响应正文
     * @param fallbackUnionId String 令牌阶段返回的 unionid 兜底值（userinfo 缺失时使用）
     * @return OAuth2User 标准化 OAuth2 用户声明
     */
    OAuth2User parseUserInfoResponse(String responseBody, String fallbackUnionId) {
        JSONObject root = parseWeChatObject(responseBody, "invalid_user_info_response", "微信用户信息响应解析失败");
        String unionId = StringUtils.hasText(root.getString("unionid")) ? root.getString("unionid").trim() : fallbackUnionId;
        if (!StringUtils.hasText(unionId)) {
            throw new OAuth2AuthenticationException(new OAuth2Error("invalid_user_info_response", "微信用户信息缺少 unionid", null));
        }
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("unionid", unionId);
        putIfText(attributes, "openid", root.getString("openid"));
        putIfText(attributes, "nickname", root.getString("nickname"));
        putIfText(attributes, "headimgurl", root.getString("headimgurl"));
        return new DefaultOAuth2User(List.of(new OAuth2UserAuthority(attributes)), attributes, "unionid");
    }

    /**
     * 解析并校验微信接口 JSON 中的 {@code errcode}。
     *
     * @param responseBody String 原始 JSON 字符串
     * @param errorCode String OAuth2 错误码
     * @param defaultMessage String 默认错误描述
     * @return JSONObject 校验通过的响应对象
     */
    private JSONObject parseWeChatObject(String responseBody, String errorCode, String defaultMessage) {
        JSONObject root;
        try {
            root = JSON.parseObject(responseBody);
        } catch (RuntimeException exception) {
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode, defaultMessage, null), exception);
        }
        if (root == null) {
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode, defaultMessage, null));
        }
        Integer weChatErrorCode = root.getInteger("errcode");
        if (weChatErrorCode != null && weChatErrorCode != 0) {
            String errmsg = root.getString("errmsg");
            String message = StringUtils.hasText(errmsg) ? errmsg : defaultMessage;
            log.error("微信开放平台返回业务错误: errcode={}, errmsg={}", weChatErrorCode, message);
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode, message, null));
        }
        return root;
    }

    /**
     * 读取附加字符串参数。
     *
     * @param value Object 参数值
     * @return String 去除空白后的字符串，非字符串返回空字符串
     */
    private String stringParameter(Object value) {
        return value instanceof String stringValue ? stringValue.trim() : "";
    }

    /**
     * 仅在值非空时写入属性映射。
     *
     * @param attributes Map<String, Object> 目标属性映射
     * @param key String 属性键
     * @param value String 属性值
     */
    private void putIfText(Map<String, Object> attributes, String key, String value) {
        if (StringUtils.hasText(value)) {
            attributes.put(key, value.trim());
        }
    }

    /**
     * 对查询参数值执行 UTF-8 URL 编码。
     *
     * @param value String 原始参数值
     * @return String 编码后的参数值
     */
    private String encodeQueryValue(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    /**
     * 脱敏敏感字段用于日志记录。
     *
     * @param value String 原始值
     * @return String 脱敏值
     */
    private String maskValue(String value) {
        if (!StringUtils.hasText(value) || value.length() <= 6) {
            return "***";
        }
        return value.substring(0, 3) + "***" + value.substring(value.length() - 3);
    }

    /**
     * 脱敏令牌响应中的 access_token 与 refresh_token 后打印日志。
     *
     * @param responseBody String 原始响应体
     * @return String 脱敏后的响应摘要
     */
    private String maskTokenResponse(String responseBody) {
        try {
            JSONObject root = JSON.parseObject(responseBody);
            if (root == null) {
                return "";
            }
            if (root.containsKey("access_token")) {
                root.put("access_token", "***");
            }
            if (root.containsKey("refresh_token")) {
                root.put("refresh_token", "***");
            }
            return root.toJSONString();
        } catch (RuntimeException exception) {
            return "[非JSON响应]";
        }
    }
}
