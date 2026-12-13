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
import org.springframework.http.MediaType;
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
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.reactive.function.BodyInserters;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.util.UriComponentsBuilder;
import reactor.core.publisher.Mono;

/**
 * 抖音开放平台非标 OAuth2 协议客户端。
 * <p>
 * 负责构造抖音授权 URL（{@code client_key} 参数、逗号分隔 scope、无 PKCE），
 * 并以 Fastjson2 解析抖音 {@code { "data": { "error_code": 0, ... } }} 格式的令牌与用户信息响应。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-13 19:30
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class DouyinOAuth2Client {

    /** WebClient 构建器 */
    private final WebClient.Builder webClientBuilder;

    /**
     * 构建抖音授权跳转 URL（使用 client_key 且不附加 PKCE 参数）。
     *
     * @param authorizationUri String 抖音授权端点
     * @param clientKey String 应用 Client Key
     * @param scopes Set<String> 授权范围集合
     * @param redirectUri String 回调地址
     * @param state String 防跨站状态参数
     * @return String 完整抖音授权 URL
     */
    public String buildAuthorizationRequestUri(String authorizationUri,
                                               String clientKey,
                                               Set<String> scopes,
                                               String redirectUri,
                                               String state) {
        String scopeValue = String.join(",", scopes);
        return UriComponentsBuilder.fromUriString(authorizationUri)
                .queryParam("client_key", encodeQueryValue(clientKey))
                .queryParam("response_type", "code")
                .queryParam("scope", encodeQueryValue(scopeValue))
                .queryParam("redirect_uri", encodeQueryValue(redirectUri))
                .queryParam("state", encodeQueryValue(state))
                .build(true)
                .toUriString();
    }

    /**
     * 使用授权码向抖音开放平台换取 access_token 与 open_id。
     *
     * @param grantRequest OAuth2AuthorizationCodeGrantRequest 授权码请求
     * @return Mono<OAuth2AccessTokenResponse> 标准 OAuth2 令牌响应（附加参数包含 open_id）
     */
    public Mono<OAuth2AccessTokenResponse> exchangeAccessToken(OAuth2AuthorizationCodeGrantRequest grantRequest) {
        String tokenUri = grantRequest.getClientRegistration().getProviderDetails().getTokenUri();
        String clientKey = grantRequest.getClientRegistration().getClientId();
        String clientSecret = grantRequest.getClientRegistration().getClientSecret();
        String code = grantRequest.getAuthorizationExchange().getAuthorizationResponse().getCode();

        MultiValueMap<String, String> formData = new LinkedMultiValueMap<>();
        formData.add("client_key", clientKey);
        formData.add("client_secret", clientSecret);
        formData.add("code", code);
        formData.add("grant_type", "authorization_code");

        log.info("请求抖音OAuth2令牌接口: url={}, headers={{Content-Type=application/x-www-form-urlencoded}}, body={{client_key={}, client_secret=***, code={}, grant_type=authorization_code}}",
                tokenUri, clientKey, maskValue(code));

        return webClientBuilder.build()
                .post()
                .uri(tokenUri)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .accept(MediaType.APPLICATION_JSON)
                .body(BodyInserters.fromFormData(formData))
                .retrieve()
                .bodyToMono(String.class)
                .doOnNext(responseBody -> log.info("抖音OAuth2令牌接口响应: url={}, body={}", tokenUri, maskTokenResponse(responseBody)))
                .onErrorMap(exception -> !(exception instanceof OAuth2AuthenticationException),
                        exception -> {
                            log.error("调用抖音OAuth2令牌接口失败: url={}", tokenUri, exception);
                            return new OAuth2AuthenticationException(new OAuth2Error("invalid_token_response", "调用抖音令牌接口失败", null), exception);
                        })
                .map(this::parseTokenResponse);
    }

    /**
     * 使用 access_token 与 open_id 拉取抖音用户公开信息。
     *
     * @param userRequest OAuth2UserRequest 用户信息请求
     * @return Mono<OAuth2User> 标准化 OAuth2 用户声明
     */
    public Mono<OAuth2User> loadUser(OAuth2UserRequest userRequest) {
        String userInfoUri = userRequest.getClientRegistration().getProviderDetails().getUserInfoEndpoint().getUri();
        String accessToken = userRequest.getAccessToken().getTokenValue();
        Object rawOpenId = userRequest.getAdditionalParameters().get("open_id");
        String openId = rawOpenId instanceof String value ? value.trim() : "";
        if (!StringUtils.hasText(openId)) {
            return Mono.error(new OAuth2AuthenticationException(new OAuth2Error("missing_open_id", "抖音令牌响应缺少 open_id", null)));
        }

        MultiValueMap<String, String> formData = new LinkedMultiValueMap<>();
        formData.add("access_token", accessToken);
        formData.add("open_id", openId);

        log.info("请求抖音用户信息接口: url={}, headers={{Content-Type=application/x-www-form-urlencoded}}, body={{access_token=***, open_id={}}}",
                userInfoUri, openId);

        return webClientBuilder.build()
                .post()
                .uri(userInfoUri)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .accept(MediaType.APPLICATION_JSON)
                .body(BodyInserters.fromFormData(formData))
                .retrieve()
                .bodyToMono(String.class)
                .doOnNext(responseBody -> log.info("抖音用户信息接口响应: url={}, body={}", userInfoUri, responseBody))
                .onErrorMap(exception -> !(exception instanceof OAuth2AuthenticationException),
                        exception -> {
                            log.error("调用抖音用户信息接口失败: url={}", userInfoUri, exception);
                            return new OAuth2AuthenticationException(new OAuth2Error("invalid_user_info_response", "调用抖音用户信息接口失败", null), exception);
                        })
                .map(this::parseUserInfoResponse);
    }

    /**
     * 解析抖音令牌响应 JSON。
     *
     * @param responseBody String 抖音接口响应正文
     * @return OAuth2AccessTokenResponse 标准 OAuth2 令牌响应
     */
    OAuth2AccessTokenResponse parseTokenResponse(String responseBody) {
        JSONObject data = parseDouyinData(responseBody, "invalid_token_response", "抖音令牌响应解析失败");
        String accessToken = data.getString("access_token");
        String openId = data.getString("open_id");
        if (!StringUtils.hasText(accessToken) || !StringUtils.hasText(openId)) {
            throw new OAuth2AuthenticationException(new OAuth2Error("invalid_token_response", "抖音令牌响应缺少 access_token 或 open_id", null));
        }
        long expiresIn = data.getLongValue("expires_in", 86400L);
        String rawScope = data.getString("scope");
        Set<String> scopes = StringUtils.hasText(rawScope)
                ? Arrays.stream(rawScope.split(",")).map(String::trim).filter(StringUtils::hasText).collect(Collectors.toSet())
                : Set.of(DouyinOAuth2Provider.SCOPE_USER_INFO);
        return OAuth2AccessTokenResponse.withToken(accessToken.trim())
                .tokenType(OAuth2AccessToken.TokenType.BEARER)
                .expiresIn(expiresIn)
                .scopes(scopes)
                .additionalParameters(Map.of("open_id", openId.trim()))
                .build();
    }

    /**
     * 解析抖音用户信息响应 JSON，提取 union_id 作为统一用户标识。
     *
     * @param responseBody String 抖音接口响应正文
     * @return OAuth2User 标准化 OAuth2 用户声明
     */
    OAuth2User parseUserInfoResponse(String responseBody) {
        JSONObject data = parseDouyinData(responseBody, "invalid_user_info_response", "抖音用户信息响应解析失败");
        String unionId = data.getString("union_id");
        if (!StringUtils.hasText(unionId)) {
            throw new OAuth2AuthenticationException(new OAuth2Error("invalid_user_info_response", "抖音用户信息缺少 union_id", null));
        }
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("union_id", unionId.trim());
        putIfText(attributes, "open_id", data.getString("open_id"));
        putIfText(attributes, "nickname", data.getString("nickname"));
        putIfText(attributes, "avatar", data.getString("avatar"));
        return new DefaultOAuth2User(List.of(new OAuth2UserAuthority(attributes)), attributes, "union_id");
    }

    /**
     * 解析并校验抖音通用 {@code data} 结构及 {@code error_code}。
     *
     * @param responseBody String 原始 JSON 字符串
     * @param errorCode String OAuth2 错误码
     * @param defaultMessage String 默认错误描述
     * @return JSONObject 校验通过的 data 对象
     */
    private JSONObject parseDouyinData(String responseBody, String errorCode, String defaultMessage) {
        JSONObject root;
        try {
            root = JSON.parseObject(responseBody);
        } catch (RuntimeException exception) {
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode, defaultMessage, null), exception);
        }
        JSONObject data = root == null ? null : root.getJSONObject("data");
        if (data == null) {
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode, defaultMessage, null));
        }
        Integer douyinErrorCode = data.getInteger("error_code");
        String rootMessage = root.getString("message");
        if ((douyinErrorCode != null && douyinErrorCode != 0)
                || (douyinErrorCode == null && !"success".equalsIgnoreCase(rootMessage))) {
            String description = data.getString("description");
            String message = StringUtils.hasText(description) ? description : defaultMessage;
            log.error("抖音开放平台返回业务错误: errorCode={}, message={}, description={}", douyinErrorCode, rootMessage, message);
            throw new OAuth2AuthenticationException(new OAuth2Error(errorCode, message, null));
        }
        return data;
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
            JSONObject data = root.getJSONObject("data");
            if (data != null) {
                if (data.containsKey("access_token")) {
                    data.put("access_token", "***");
                }
                if (data.containsKey("refresh_token")) {
                    data.put("refresh_token", "***");
                }
            }
            return root.toJSONString();
        } catch (RuntimeException exception) {
            return "[非JSON响应]";
        }
    }
}
