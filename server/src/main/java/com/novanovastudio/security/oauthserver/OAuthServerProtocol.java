package com.novanovastudio.security.oauthserver;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriUtils;

/**
 * 对外 OAuth2 授权码协议中可独立校验的规则。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-11-09 18:40
 */
public final class OAuthServerProtocol {

    /** 未传授权范围时默认接受的范围 */
    public static final String DEFAULT_SCOPE = "profile email";

    /** 客户端标识格式：nv 加 32 位小写十六进制 */
    private static final java.util.regex.Pattern CLIENT_ID_PATTERN = java.util.regex.Pattern.compile("^nv[a-f0-9]{32}$");

    /** 动态 MCP 客户端标识前缀 */
    public static final String DYNAMIC_CLIENT_ID_PREFIX = "nvmcp_";

    /** 动态 MCP 客户端标识格式：nvmcp_ 加 32 位小写十六进制 */
    private static final java.util.regex.Pattern DYNAMIC_CLIENT_ID_PATTERN = java.util.regex.Pattern.compile("^nvmcp_[a-f0-9]{32}$");

    /** PKCE code_challenge 允许的 base64url 字符格式 */
    private static final java.util.regex.Pattern PKCE_CHALLENGE_PATTERN = java.util.regex.Pattern.compile("^[A-Za-z0-9_-]{43,128}$");

    /** PKCE code_verifier 允许的 RFC 7636 非保留字符格式（含 . 与 ~） */
    private static final java.util.regex.Pattern PKCE_VERIFIER_PATTERN = java.util.regex.Pattern.compile("^[A-Za-z0-9._~-]{43,128}$");

    /** 合法 URI scheme 格式（RFC 3986） */
    private static final java.util.regex.Pattern URI_SCHEME_PATTERN = java.util.regex.Pattern.compile("^[a-zA-Z][a-zA-Z0-9+.-]*$");

    /** 禁止用作 OAuth 动态回调的危险 scheme */
    private static final Set<String> BLOCKED_REDIRECT_SCHEMES = Set.of("javascript", "data", "vbscript", "file", "blob", "about", "mailto", "tel");

    /** 允许出现在授权请求中的范围。openid 只表示允许登录，不签发身份令牌；mcp 表示远程 MCP 插件工具访问 */
    private static final Set<String> ALLOWED_SCOPES = Set.of("openid", "profile", "email", "mcp");

    /** 单个客户端最多登记的回调地址数量 */
    private static final int MAX_REDIRECT_URIS = 10;

    /** 授权状态参数的最大长度 */
    private static final int MAX_STATE_LENGTH = 512;

    /**
     * 禁止实例化。
     */
    private OAuthServerProtocol() {
    }

    /**
     * 校验并整理授权范围。空范围使用 profile 与 email。
     *
     * @param rawScope String 原始范围，空格分隔
     * @return String 去重后的范围
     * @throws OAuthProtocolException 包含不支持的范围时抛出
     */
    public static String grantedScope(String rawScope) {
        if (!StringUtils.hasText(rawScope)) {
            return DEFAULT_SCOPE;
        }
        LinkedHashSet<String> granted = new LinkedHashSet<>();
        for (String part : rawScope.trim().split("\\s+")) {
            if (!ALLOWED_SCOPES.contains(part)) {
                throw new OAuthProtocolException("invalid_scope", HttpStatus.BAD_REQUEST, "Unsupported scope");
            }
            granted.add(part);
        }
        if (granted.isEmpty()) {
            throw new OAuthProtocolException("invalid_scope", HttpStatus.BAD_REQUEST, "Unsupported scope");
        }
        return String.join(" ", granted);
    }

    /**
     * 判断是否为动态注册的 MCP 公共客户端标识。
     *
     * @param clientId String 客户端标识
     * @return boolean 是否为动态客户端标识
     */
    public static boolean isDynamicClientId(String clientId) {
        return StringUtils.hasText(clientId) && DYNAMIC_CLIENT_ID_PATTERN.matcher(clientId.trim()).matches();
    }

    /**
     * 校验 PKCE 挑战参数，仅支持 S256 算法。
     *
     * @param codeChallenge String 挑战摘要
     * @param codeChallengeMethod String 挑战方法
     * @throws OAuthProtocolException 挑战参数格式错误或方法不受支持时抛出
     */
    public static void validateCodeChallenge(String codeChallenge, String codeChallengeMethod) {
        if (!StringUtils.hasText(codeChallenge)) {
            if (StringUtils.hasText(codeChallengeMethod)) {
                throw new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "code_challenge is required");
            }
            return;
        }
        if (!"S256".equals(codeChallengeMethod)) {
            throw new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "Only S256 code_challenge_method is supported");
        }
        if (!PKCE_CHALLENGE_PATTERN.matcher(codeChallenge.trim()).matches()) {
            throw new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "Invalid code_challenge");
        }
    }

    /**
     * 校验 PKCE code_verifier 与已保存的 S256 code_challenge 是否匹配。
     *
     * @param codeVerifier String 原始验证码
     * @param codeChallenge String 已保存的挑战摘要
     * @return boolean 是否校验通过
     */
    public static boolean verifyCodeVerifier(String codeVerifier, String codeChallenge) {
        if (!StringUtils.hasText(codeVerifier) || !StringUtils.hasText(codeChallenge)) {
            return false;
        }
        String verifier = codeVerifier.trim();
        if (!PKCE_VERIFIER_PATTERN.matcher(verifier).matches()) {
            return false;
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            String computed = Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
            return constantEquals(computed, codeChallenge.trim());
        } catch (java.security.NoSuchAlgorithmException exception) {
            throw new IllegalStateException("当前 Java 环境不支持 SHA-256", exception);
        }
    }

    /**
     * 校验动态客户端注册提交的回调地址：允许 HTTPS、本机回环 HTTP(S) 及 RFC 8252 原生应用自定义协议（如 workbuddy://、cursor://）。
     *
     * @param redirectUris List<String> 回调地址列表
     * @return List<String> 规范化后的回调地址列表
     * @throws OAuthProtocolException 回调地址不合法时抛出
     */
    public static List<String> normalizeDynamicRedirectUris(List<String> redirectUris) {
        if (redirectUris == null || redirectUris.isEmpty()) {
            throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "redirect_uris is required");
        }
        if (redirectUris.size() > MAX_REDIRECT_URIS) {
            throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Too many redirect_uris");
        }
        List<String> normalized = new ArrayList<>();
        for (String redirectUri : redirectUris) {
            String value = redirectUri == null ? "" : redirectUri.trim();
            if (!StringUtils.hasText(value) || value.length() > 512 || value.chars().anyMatch(Character::isWhitespace)) {
                throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Invalid redirect_uri");
            }
            if (normalized.contains(value)) {
                continue;
            }
            try {
                URI uri = URI.create(value);
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if (!StringUtils.hasText(scheme)
                        || !URI_SCHEME_PATTERN.matcher(scheme).matches()
                        || BLOCKED_REDIRECT_SCHEMES.contains(scheme.toLowerCase(java.util.Locale.ROOT))
                        || StringUtils.hasText(uri.getRawUserInfo())
                        || StringUtils.hasText(uri.getRawFragment())) {
                    throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Invalid redirect_uri");
                }
                boolean isHttps = "https".equalsIgnoreCase(scheme);
                boolean isHttp = "http".equalsIgnoreCase(scheme);
                if (isHttps) {
                    if (!StringUtils.hasText(host)) {
                        throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Invalid redirect_uri");
                    }
                } else if (isHttp) {
                    boolean isLoopback = "localhost".equalsIgnoreCase(host)
                            || "127.0.0.1".equals(host)
                            || "::1".equals(host)
                            || "[::1]".equals(host);
                    if (!isLoopback) {
                        throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Dynamic http redirect_uri must use loopback host");
                    }
                } else if (!StringUtils.hasText(host) && !StringUtils.hasText(uri.getRawPath())) {
                    throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Invalid native app redirect_uri");
                }
            } catch (IllegalArgumentException exception) {
                throw new OAuthProtocolException("invalid_redirect_uri", HttpStatus.BAD_REQUEST, "Invalid redirect_uri");
            }
            normalized.add(value);
        }
        return List.copyOf(normalized);
    }

    /**
     * 校验客户端标识格式。
     *
     * @param clientId String 客户端标识
     * @throws BusinessException 格式不合法时抛出
     */
    public static void requireClientId(String clientId) {
        if (!StringUtils.hasText(clientId) || !CLIENT_ID_PATTERN.matcher(clientId).matches()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.oauthClientIdIsInvalid"));
        }
    }

    /**
     * 校验并去重回调地址，保留管理员提交的原文。
     *
     * @param redirectUris List<String> 回调地址
     * @return List<String> 规范化后的回调地址
     * @throws BusinessException 地址缺失、重复或不是绝对 HTTP(S) 地址时抛出
     */
    public static List<String> normalizeRedirectUris(List<String> redirectUris) {
        if (redirectUris == null || redirectUris.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.oauthClientRedirectUriIsRequired"));
        }
        if (redirectUris.size() > MAX_REDIRECT_URIS) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.oauthClientTooManyRedirectUris"));
        }
        List<String> normalized = new ArrayList<>();
        for (String redirectUri : redirectUris) {
            String value = redirectUri == null ? "" : redirectUri.trim();
            if (!StringUtils.hasText(value)) {
                throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.oauthClientRedirectUriIsRequired"));
            }
            if (value.length() > 512) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.oauthClientRedirectUriIsTooLong"));
            }
            if (normalized.contains(value)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.oauthClientRedirectUriDuplicated"));
            }
            requireAbsoluteHttpUri(value);
            normalized.add(value);
        }
        return List.copyOf(normalized);
    }

    /**
     * 判断回调地址是否与已登记地址全字匹配。
     *
     * @param registered List<String> 已登记地址
     * @param redirectUri String 请求中的回调地址
     * @return boolean 是否匹配
     */
    public static boolean redirectMatches(List<String> registered, String redirectUri) {
        return StringUtils.hasText(redirectUri) && registered != null && registered.contains(redirectUri);
    }

    /**
     * 校验授权状态参数长度。
     *
     * @param state String 授权状态
     * @throws OAuthProtocolException 超过长度时抛出
     */
    public static void requireStateLength(String state) {
        if (state != null && state.length() > MAX_STATE_LENGTH) {
            throw new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "State is too long");
        }
    }

    /**
     * 拼接授权成功回调。
     *
     * @param redirectUri String 已登记回调地址
     * @param code String 授权码
     * @param state String 授权状态，空则不带回
     * @return String 回调地址
     */
    public static String successCallback(String redirectUri, String code, String state) {
        StringBuilder query = new StringBuilder();
        query.append("code=").append(UriUtils.encodeQueryParam(text(code), StandardCharsets.UTF_8));
        if (StringUtils.hasText(state)) {
            query.append("&state=").append(UriUtils.encodeQueryParam(state, StandardCharsets.UTF_8));
        }
        return appendQuery(redirectUri, query.toString());
    }

    /**
     * 拼接授权失败回调。
     *
     * @param redirectUri String 已登记回调地址
     * @param error String OAuth 错误码
     * @param description String 错误说明
     * @param state String 授权状态，空则不带回
     * @return String 回调地址
     */
    public static String errorCallback(String redirectUri, String error, String description, String state) {
        StringBuilder query = new StringBuilder();
        query.append("error=").append(UriUtils.encodeQueryParam(text(error), StandardCharsets.UTF_8));
        query.append("&error_description=").append(UriUtils.encodeQueryParam(description == null ? "" : description, StandardCharsets.UTF_8));
        if (StringUtils.hasText(state)) {
            query.append("&state=").append(UriUtils.encodeQueryParam(state, StandardCharsets.UTF_8));
        }
        return appendQuery(redirectUri, query.toString());
    }

    /** 保留原回调地址的已编码部分（如 %3A），仅在末尾追加新查询参数。 */
    private static String appendQuery(String redirectUri, String query) {
        String base = text(redirectUri);
        String separator;
        if (!base.contains("?")) {
            separator = "?";
        } else if (base.endsWith("?") || base.endsWith("&")) {
            separator = "";
        } else {
            separator = "&";
        }
        return base + separator + query;
    }

    /**
     * 解析令牌请求中的客户端凭据。请求头和请求体同时出现时必须一致。
     *
     * @param authorization String Authorization 请求头
     * @param bodyClientId String 请求体中的客户端标识
     * @param bodyClientSecret String 请求体中的客户端密钥
     * @return String[] 客户端标识和密钥
     * @throws OAuthProtocolException 凭据缺失或两种方式不一致时抛出
     */
    public static String[] clientCredentials(String authorization, String bodyClientId, String bodyClientSecret) {
        String[] basic = basicCredentials(authorization);
        String clientId = text(bodyClientId);
        String clientSecret = text(bodyClientSecret);
        if (basic != null && (StringUtils.hasText(clientId) || StringUtils.hasText(clientSecret))) {
            if (!constantEquals(basic[0], clientId) || !constantEquals(basic[1], clientSecret)) {
                throw invalidClient();
            }
        }
        if (basic != null) {
            return basic;
        }
        if (!StringUtils.hasText(clientId) || !StringUtils.hasText(clientSecret)) {
            throw invalidClient();
        }
        return new String[] {clientId, clientSecret};
    }

    /**
     * 比较两段密钥，避免按内容提前返回。
     *
     * @param left String 左侧文本
     * @param right String 右侧文本
     * @return boolean 是否相同
     */
    public static boolean constantEquals(String left, String right) {
        byte[] leftBytes = text(left).getBytes(StandardCharsets.UTF_8);
        byte[] rightBytes = text(right).getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(leftBytes, rightBytes);
    }

    /**
     * 创建客户端认证失败错误。
     *
     * @return OAuthProtocolException 客户端认证失败
     */
    public static OAuthProtocolException invalidClient() {
        return new OAuthProtocolException("invalid_client", HttpStatus.UNAUTHORIZED, "Client authentication failed");
    }

    /**
     * 校验回调地址是绝对 HTTP(S) 地址，且没有用户信息或片段。
     *
     * @param redirectUri String 回调地址
     * @throws BusinessException 地址不合法时抛出
     */
    private static void requireAbsoluteHttpUri(String redirectUri) {
        if (redirectUri.chars().anyMatch(Character::isWhitespace)) {
            throw redirectUriInvalid();
        }
        try {
            URI uri = URI.create(redirectUri);
            String scheme = uri.getScheme();
            boolean http = "http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme);
            if (!http || !StringUtils.hasText(uri.getHost()) || StringUtils.hasText(uri.getRawUserInfo()) || StringUtils.hasText(uri.getRawFragment())) {
                throw redirectUriInvalid();
            }
        } catch (IllegalArgumentException exception) {
            throw redirectUriInvalid();
        }
    }

    /**
     * 从 Basic 认证头读取未经额外编码的客户端标识和密钥。
     *
     * @param authorization String Authorization 请求头
     * @return String[] 客户端凭据；不是 Basic 认证时为空
     * @throws OAuthProtocolException Basic 内容无法解析时抛出
     */
    private static String[] basicCredentials(String authorization) {
        if (!StringUtils.hasText(authorization)) {
            return null;
        }
        String value = authorization.trim();
        int space = value.indexOf(' ');
        if (space <= 0 || !"Basic".equalsIgnoreCase(value.substring(0, space))) {
            return null;
        }
        try {
            String pair = new String(Base64.getDecoder().decode(value.substring(space + 1).trim()), StandardCharsets.UTF_8);
            int separator = pair.indexOf(':');
            if (separator <= 0 || separator == pair.length() - 1) {
                throw invalidClient();
            }
            return new String[] {pair.substring(0, separator), pair.substring(separator + 1)};
        } catch (IllegalArgumentException exception) {
            throw invalidClient();
        }
    }

    /**
     * 创建回调地址错误。
     *
     * @return BusinessException 回调地址错误
     */
    private static BusinessException redirectUriInvalid() {
        return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.oauthClientRedirectUriIsInvalid"));
    }

    /**
     * 把空文本收成空字符串。
     *
     * @param value String 原始文本
     * @return String 去除首尾空白后的文本
     */
    private static String text(String value) {
        return value == null ? "" : value.trim();
    }
}
