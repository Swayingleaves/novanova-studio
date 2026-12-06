package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.OAuthServerDtos;
import com.novanovastudio.entity.PlatformOAuthClientRecords;
import com.novanovastudio.entity.User;
import com.novanovastudio.repository.PlatformOAuthClientRepository;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.TokenService;
import com.novanovastudio.security.oauthserver.OAuthProtocolException;
import com.novanovastudio.security.oauthserver.OAuthServerProtocol;
import com.novanovastudio.service.OAuthAuthorizationCredentialService.DynamicOAuthClient;
import com.novanovastudio.service.OAuthAuthorizationCredentialService.IssuedAccessToken;
import com.novanovastudio.service.OAuthAuthorizationCredentialService.IssuedCode;
import com.novanovastudio.service.OAuthAuthorizationCredentialService.IssuedRefreshToken;
import com.novanovastudio.service.OAuthAuthorizationCredentialService.PendingAuthorization;
import java.net.URI;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;
import reactor.core.publisher.Mono;

/**
 * 对外 OAuth2 授权码、令牌和用户信息。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-11-09 18:40
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class OAuthAuthorizationServerService {

    /** 访问令牌秒数，与 Redis 有效期一致 */
    private static final int ACCESS_TOKEN_EXPIRES_IN = (int) OAuthAuthorizationCredentialService.ACCESS_TOKEN_EXPIRE_DURATION.toSeconds();

    /** MCP 访问令牌秒数 */
    private static final int MCP_ACCESS_TOKEN_EXPIRES_IN = (int) OAuthAuthorizationCredentialService.MCP_ACCESS_TOKEN_EXPIRE_DURATION.toSeconds();

    /** MCP 权限范围标识 */
    private static final String SCOPE_MCP = "mcp";

    /** 授权客户端仓储 */
    private final PlatformOAuthClientRepository clientRepository;

    /** 授权客户端配置，用于签发授权页图标 */
    private final OAuthClientConfigService clientConfigService;

    /** 用户仓储 */
    private final UserRepository userRepository;

    /** 临时凭证 */
    private final OAuthAuthorizationCredentialService credentials;

    /** 本站登录令牌，只用于从请求头识别 Bearer 方案 */
    private final TokenService tokenService;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /**
     * 校验授权请求并跳到本站确认页。回调地址未登记时不向外站跳转。
     *
     * @param clientId String 客户端标识
     * @param redirectUri String 回调地址
     * @param responseType String 响应类型
     * @param scope String 授权范围
     * @param state String 授权状态
     * @param locale Locale 当前请求语言
     * @return Mono<AuthorizeOutcome> 跳转或错误页
     */
    public Mono<OAuthServerDtos.AuthorizeOutcome> beginAuthorization(String clientId, String redirectUri, String responseType,
                                                                     String scope, String state, Locale locale) {
        return beginAuthorization(clientId, redirectUri, responseType, scope, state, null, null, locale);
    }

    /**
     * 校验带可选 PKCE 参数的授权请求并跳到本站确认页。
     *
     * @param clientId String 客户端标识
     * @param redirectUri String 回调地址
     * @param responseType String 响应类型
     * @param scope String 授权范围
     * @param state String 授权状态
     * @param codeChallenge String PKCE 挑战摘要
     * @param codeChallengeMethod String PKCE 挑战方法
     * @param locale Locale 当前请求语言
     * @return Mono<AuthorizeOutcome> 跳转或错误页
     */
    public Mono<OAuthServerDtos.AuthorizeOutcome> beginAuthorization(String clientId, String redirectUri, String responseType,
                                                                     String scope, String state, String codeChallenge,
                                                                     String codeChallengeMethod, Locale locale) {
        if (!StringUtils.hasText(clientId) || !StringUtils.hasText(redirectUri)) {
            return Mono.just(errorPage("business.oauthAuthorizeInvalidRequest"));
        }
        return resolveClient(clientId.trim())
                .map(client -> new ClientMatch(client, redirectUri))
                .flatMap(match -> {
                    if (!match.redirectAccepted()) {
                        return Mono.just(errorPage("business.oauthAuthorizeRedirectRejected"));
                    }
                    if (!match.client().enabled()) {
                        return Mono.just(errorRedirect(match.redirectUri(), "unauthorized_client", "business.oauthAuthorizeClientDisabled", state, locale));
                    }
                    try {
                        OAuthServerProtocol.requireStateLength(state);
                        if (match.client().publicClient() && !StringUtils.hasText(codeChallenge)) {
                            throw new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "PKCE code_challenge is required");
                        }
                        OAuthServerProtocol.validateCodeChallenge(codeChallenge, codeChallengeMethod);
                    } catch (OAuthProtocolException exception) {
                        return Mono.just(errorRedirect(match.redirectUri(), exception.oauthError(), "business.oauthAuthorizeInvalidRequest", state, locale));
                    }
                    if (!"code".equals(responseType)) {
                        return Mono.just(errorRedirect(match.redirectUri(), "unsupported_response_type", "business.oauthAuthorizeUnsupportedResponseType", state, locale));
                    }
                    String requestedScope = (match.client().publicClient() && !StringUtils.hasText(scope))
                            ? "mcp profile email"
                            : scope;
                    String grantedScope;
                    try {
                        grantedScope = OAuthServerProtocol.grantedScope(requestedScope);
                    } catch (OAuthProtocolException exception) {
                        return Mono.just(errorRedirect(match.redirectUri(), exception.oauthError(), "business.oauthAuthorizeInvalidScope", state, locale));
                    }
                    String normalizedChallenge = StringUtils.hasText(codeChallenge) ? codeChallenge.trim() : null;
                    String normalizedMethod = StringUtils.hasText(codeChallengeMethod) ? codeChallengeMethod.trim() : null;
                    PendingAuthorization pending = new PendingAuthorization(match.client().clientId(), match.redirectUri(),
                            state == null ? "" : state, grantedScope, match.client().displayName(), normalizedChallenge, normalizedMethod);
                    return credentials.saveRequest(pending)
                            .map(requestId -> new OAuthServerDtos.AuthorizeOutcome(consentUrl(requestId), null))
                            .doOnSuccess(ignored -> log.info("创建对外授权请求: clientId={}, scope={}, redirectUri={}",
                                    match.client().clientId(), grantedScope, match.redirectUri()));
                })
                .switchIfEmpty(Mono.just(errorPage("business.oauthAuthorizeClientUnavailable")));
    }

    /**
     * 查询确认页要展示的应用名称、图标和说明。
     *
     * @param requestId String 授权请求标识
     * @return Mono<AuthorizationRequestView> 应用信息
     */
    public Mono<OAuthServerDtos.AuthorizationRequestView> authorizationRequest(String requestId) {
        return credentials.peekRequest(requestId)
                .switchIfEmpty(Mono.error(requestExpired()))
                .flatMap(request -> clientRepository.findByClientId(request.clientId())
                        .flatMap(client -> clientConfigService.signedLogoUrl(client)
                                .map(logoUrl -> new OAuthServerDtos.AuthorizationRequestView(
                                        client.getDisplayName(),
                                        request.scope(),
                                        logoUrl,
                                        client.getDisplayContent() == null ? "" : client.getDisplayContent())))
                        .switchIfEmpty(Mono.just(new OAuthServerDtos.AuthorizationRequestView(request.displayName(), request.scope(), "", ""))));
    }

    /**
     * 当前用户同意授权，返回带授权码的回调地址。
     *
     * @param requestId String 授权请求标识
     * @param userId Long 当前用户 ID
     * @return Mono<AuthorizationDecision> 回调地址
     */
    public Mono<OAuthServerDtos.AuthorizationDecision> approve(String requestId, Long userId) {
        return credentials.peekRequest(requestId)
                .switchIfEmpty(Mono.error(requestExpired()))
                .flatMap(request -> activeClient(request.clientId())
                        .flatMap(client -> {
                            if (!OAuthServerProtocol.redirectMatches(client.redirectUris(), request.redirectUri())) {
                                return Mono.error(businessError(ErrorCode.PARAM_INVALID, "business.oauthAuthorizeRedirectRejected"));
                            }
                            return activeUser(userId).thenReturn(request);
                        }))
                .flatMap(request -> credentials.consumeRequest(requestId)
                        .switchIfEmpty(Mono.error(requestExpired()))
                        .flatMap(consumed -> credentials.saveCode(new IssuedCode(
                                        consumed.clientId(), consumed.redirectUri(), userId, consumed.scope(), consumed.codeChallenge()))
                                .map(code -> new OAuthServerDtos.AuthorizationDecision(OAuthServerProtocol.successCallback(consumed.redirectUri(), code, consumed.state())))
                                .doOnSuccess(decision -> log.info("用户同意对外授权: userId={}, clientId={}, scope={}, redirectUri={}",
                                        userId, consumed.clientId(), consumed.scope(), consumed.redirectUri()))));
    }

    /**
     * 当前用户拒绝授权，返回带 access_denied 的回调地址。
     *
     * @param requestId String 授权请求标识
     * @param userId Long 当前用户 ID
     * @param locale Locale 当前请求语言
     * @return Mono<AuthorizationDecision> 回调地址
     */
    public Mono<OAuthServerDtos.AuthorizationDecision> deny(String requestId, Long userId, Locale locale) {
        return credentials.peekRequest(requestId)
                .switchIfEmpty(Mono.error(requestExpired()))
                .flatMap(request -> activeClient(request.clientId())
                        .flatMap(client -> {
                            if (!OAuthServerProtocol.redirectMatches(client.redirectUris(), request.redirectUri())) {
                                return Mono.error(businessError(ErrorCode.PARAM_INVALID, "business.oauthAuthorizeRedirectRejected"));
                            }
                            return Mono.just(request);
                        }))
                .flatMap(request -> credentials.consumeRequest(requestId)
                        .switchIfEmpty(Mono.error(requestExpired()))
                        .map(consumed -> new OAuthServerDtos.AuthorizationDecision(OAuthServerProtocol.errorCallback(
                                consumed.redirectUri(), "access_denied",
                                SystemMessage.of("business.oauthAuthorizeAccessDenied").render(locale), consumed.state()))))
                .doOnSuccess(decision -> log.info("用户拒绝对外授权: userId={}", userId));
    }

    /**
     * 用授权码换取访问令牌。
     *
     * @param authorization String Authorization 请求头
     * @param grantType String 授权类型
     * @param code String 授权码
     * @param redirectUri String 回调地址
     * @param clientId String 请求体中的客户端标识
     * @param clientSecret String 请求体中的客户端密钥
     * @return Mono<Map<String, Object>> OAuth 令牌响应
     */
    public Mono<Map<String, Object>> exchangeToken(String authorization, String grantType, String code, String redirectUri,
                                                   String clientId, String clientSecret) {
        return exchangeToken(authorization, grantType, code, redirectUri, clientId, clientSecret, null, null);
    }

    /**
     * 用授权码（支持 PKCE）或刷新令牌换取访问令牌。
     *
     * @param authorization String Authorization 请求头
     * @param grantType String 授权类型
     * @param code String 授权码
     * @param redirectUri String 回调地址
     * @param clientId String 请求体中的客户端标识
     * @param clientSecret String 请求体中的客户端密钥
     * @param codeVerifier String PKCE 验证码
     * @param refreshToken String 刷新令牌
     * @return Mono<Map<String, Object>> OAuth 令牌响应
     */
    public Mono<Map<String, Object>> exchangeToken(String authorization, String grantType, String code, String redirectUri,
                                                   String clientId, String clientSecret, String codeVerifier, String refreshToken) {
        if (!StringUtils.hasText(grantType)) {
            return Mono.error(new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "grant_type is required"));
        }
        String resolvedClientId;
        String resolvedClientSecret;
        boolean publicDynamicRequest = !StringUtils.hasText(authorization)
                && StringUtils.hasText(clientId)
                && !StringUtils.hasText(clientSecret)
                && OAuthServerProtocol.isDynamicClientId(clientId);
        if (publicDynamicRequest) {
            resolvedClientId = clientId.trim();
            resolvedClientSecret = "";
        } else {
            String[] credentialsPair;
            try {
                credentialsPair = OAuthServerProtocol.clientCredentials(authorization, clientId, clientSecret);
            } catch (OAuthProtocolException exception) {
                return Mono.error(exception);
            }
            resolvedClientId = credentialsPair[0];
            resolvedClientSecret = credentialsPair[1];
        }

        if ("authorization_code".equals(grantType)) {
            if (!StringUtils.hasText(code) || !StringUtils.hasText(redirectUri)) {
                return Mono.error(new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "code and redirect_uri are required"));
            }
            return authenticateTokenClient(resolvedClientId, resolvedClientSecret, publicDynamicRequest)
                    .flatMap(client -> credentials.consumeCode(code)
                            .switchIfEmpty(Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "Authorization code is invalid or expired")))
                            .flatMap(issued -> acceptCode(client, issued, redirectUri, codeVerifier)))
                    .flatMap(issued -> issueTokenPair(issued.clientId(), issued.userId(), issued.scope()))
                    .doOnSuccess(ignored -> log.info("交换对外访问令牌: clientId={}", resolvedClientId));
        }

        if ("refresh_token".equals(grantType)) {
            if (!StringUtils.hasText(refreshToken)) {
                return Mono.error(new OAuthProtocolException("invalid_request", HttpStatus.BAD_REQUEST, "refresh_token is required"));
            }
            return authenticateTokenClient(resolvedClientId, resolvedClientSecret, publicDynamicRequest)
                    .flatMap(client -> credentials.consumeRefreshToken(refreshToken)
                            .switchIfEmpty(Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "Refresh token is invalid or expired")))
                            .flatMap(issued -> acceptRefreshToken(client, issued)))
                    .flatMap(issued -> issueTokenPair(issued.clientId(), issued.userId(), issued.scope()))
                    .doOnSuccess(ignored -> log.info("刷新对外访问令牌: clientId={}", resolvedClientId));
        }

        return Mono.error(new OAuthProtocolException("unsupported_grant_type", HttpStatus.BAD_REQUEST, "Unsupported grant_type"));
    }

    /**
     * 动态注册 MCP 公共客户端（RFC 7591）。
     *
     * @param clientName String 客户端名称
     * @param redirectUris List<String> 回调地址列表
     * @return Mono<Map<String, Object>> 客户端注册响应
     */
    public Mono<Map<String, Object>> registerDynamicClient(String clientName, List<String> redirectUris) {
        return Mono.defer(() -> {
            List<String> normalizedRedirects = OAuthServerProtocol.normalizeDynamicRedirectUris(redirectUris);
            String resolvedName = StringUtils.hasText(clientName) ? clientName.trim() : "MCP Client";
            if (resolvedName.length() > 64) {
                resolvedName = resolvedName.substring(0, 64);
            }
            String clientId = OAuthServerProtocol.DYNAMIC_CLIENT_ID_PREFIX + UUID.randomUUID().toString().replace("-", "");
            DynamicOAuthClient client = new DynamicOAuthClient(clientId, resolvedName, normalizedRedirects);
            return credentials.saveDynamicClient(client)
                    .thenReturn(dynamicClientResponse(client))
                    .doOnSuccess(ignored -> log.info("动态注册 MCP 客户端: clientId={}, clientName={}", clientId, client.clientName()));
        });
    }

    /**
     * 校验 MCP 接口的 OAuth Bearer 访问令牌并返回当前登录用户。
     *
     * @param authorization String Authorization 请求头
     * @return Mono<CurrentUser> 已认证的当前用户
     */
    public Mono<CurrentUser> authenticateMcpBearerToken(String authorization) {
        String accessToken = tokenService.bearerToken(authorization);
        if (!StringUtils.hasText(accessToken)) {
            return Mono.error(invalidToken());
        }
        return credentials.readAccessToken(accessToken)
                .switchIfEmpty(Mono.error(invalidToken()))
                .filter(token -> hasMcpScope(token.scope()))
                .switchIfEmpty(Mono.error(new OAuthProtocolException("insufficient_scope", HttpStatus.FORBIDDEN, "Token does not have mcp scope")))
                .flatMap(token -> activeClient(token.clientId())
                        .onErrorMap(BusinessException.class, exception -> invalidToken())
                        .then(userRepository.findById(token.userId())
                                .switchIfEmpty(Mono.error(invalidToken()))
                                .flatMap(user -> user.getStatus() != null && user.getStatus() == UserService.STATUS_NORMAL
                                        ? Mono.just(new CurrentUser(user.getId(), user.getEmail(), user.getRole(), user.getStatus()))
                                        : Mono.error(invalidToken()))));
    }

    /**
     * 用访问令牌读取用户资料。
     *
     * @param authorization String Authorization 请求头
     * @return Mono<Map<String, String>> 用户资料
     */
    public Mono<Map<String, String>> userInfo(String authorization) {
        String accessToken = tokenService.bearerToken(authorization);
        if (!StringUtils.hasText(accessToken)) {
            return Mono.error(invalidToken());
        }
        return credentials.readAccessToken(accessToken)
                .switchIfEmpty(Mono.error(invalidToken()))
                .flatMap(token -> activeClient(token.clientId())
                        .onErrorMap(BusinessException.class, exception -> invalidToken())
                        .then(userRepository.findById(token.userId())
                                .switchIfEmpty(Mono.error(invalidToken()))
                                .flatMap(user -> user.getStatus() != null && user.getStatus() == UserService.STATUS_NORMAL
                                        ? Mono.just(profile(user))
                                        : Mono.error(invalidToken()))))
                .doOnSuccess(profile -> log.info("读取对外用户信息: userId={}", profile.get("sub")));
    }

    /**
     * 确认授权码属于当前客户端、PKCE 校验通过且用户仍可登录。
     *
     * @param client ResolvedClient 已认证的客户端
     * @param issued IssuedCode 授权码内容
     * @param redirectUri String 换令牌时提交的回调地址
     * @param codeVerifier String PKCE 验证码
     * @return Mono<IssuedCode> 可用的授权码
     */
    private Mono<IssuedCode> acceptCode(ResolvedClient client, IssuedCode issued, String redirectUri, String codeVerifier) {
        if (!client.clientId().equals(issued.clientId()) || !redirectUri.equals(issued.redirectUri()) || issued.userId() <= 0) {
            return Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "Authorization code is invalid or expired"));
        }
        if ((client.publicClient() || StringUtils.hasText(issued.codeChallenge()))
                && !OAuthServerProtocol.verifyCodeVerifier(codeVerifier, issued.codeChallenge())) {
            return Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "PKCE code_verifier verification failed"));
        }
        return ensureUserActiveForGrant(issued.userId(), issued);
    }

    /**
     * 确认刷新令牌属于当前客户端且用户仍可登录。
     *
     * @param client ResolvedClient 已认证的客户端
     * @param issued IssuedRefreshToken 刷新令牌内容
     * @return Mono<IssuedRefreshToken> 可用的刷新令牌
     */
    private Mono<IssuedRefreshToken> acceptRefreshToken(ResolvedClient client, IssuedRefreshToken issued) {
        if (!client.clientId().equals(issued.clientId()) || issued.userId() <= 0) {
            return Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "Refresh token is invalid or expired"));
        }
        return ensureUserActiveForGrant(issued.userId(), issued);
    }

    /**
     * 确认授权关联用户正常可用。
     *
     * @param userId long 用户 ID
     * @param grant T 授权凭证对象
     * @return Mono<T> 可用凭证
     */
    private <T> Mono<T> ensureUserActiveForGrant(long userId, T grant) {
        return userRepository.findById(userId)
                .switchIfEmpty(Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "User is unavailable")))
                .flatMap(user -> user.getStatus() != null && user.getStatus() == UserService.STATUS_NORMAL
                        ? Mono.just(grant)
                        : Mono.error(new OAuthProtocolException("invalid_grant", HttpStatus.BAD_REQUEST, "User is disabled")));
    }

    /**
     * 签发访问令牌，MCP 作用域同时签发刷新令牌。
     *
     * @param clientId String 客户端标识
     * @param userId long 用户 ID
     * @param scope String 授权范围
     * @return Mono<Map<String, Object>> OAuth 令牌响应
     */
    private Mono<Map<String, Object>> issueTokenPair(String clientId, long userId, String scope) {
        boolean mcpScope = hasMcpScope(scope);
        Duration accessDuration = mcpScope
                ? OAuthAuthorizationCredentialService.MCP_ACCESS_TOKEN_EXPIRE_DURATION
                : OAuthAuthorizationCredentialService.ACCESS_TOKEN_EXPIRE_DURATION;
        int expiresIn = mcpScope ? MCP_ACCESS_TOKEN_EXPIRES_IN : ACCESS_TOKEN_EXPIRES_IN;
        Mono<String> accessTokenMono = credentials.saveAccessToken(new IssuedAccessToken(clientId, userId, scope), accessDuration);
        if (!mcpScope) {
            return accessTokenMono.map(accessToken -> tokenResponse(accessToken, scope, expiresIn, null));
        }
        return Mono.zip(accessTokenMono, credentials.saveRefreshToken(new IssuedRefreshToken(clientId, userId, scope)))
                .map(tuple -> tokenResponse(tuple.getT1(), scope, expiresIn, tuple.getT2()));
    }

    /**
     * 校验令牌请求的客户端凭据，兼容动态注册的公共客户端与数据库登记的机密客户端。
     *
     * @param clientId String 客户端标识
     * @param clientSecret String 客户端密钥
     * @param publicDynamicRequest boolean 是否为无密钥的动态客户端请求
     * @return Mono<ResolvedClient> 已认证客户端
     */
    private Mono<ResolvedClient> authenticateTokenClient(String clientId, String clientSecret, boolean publicDynamicRequest) {
        if (publicDynamicRequest) {
            return credentials.readDynamicClient(clientId)
                    .switchIfEmpty(Mono.error(OAuthServerProtocol.invalidClient()))
                    .map(this::toResolvedClient);
        }
        return clientRepository.findByClientId(clientId)
                .switchIfEmpty(Mono.error(OAuthServerProtocol.invalidClient()))
                .flatMap(client -> decryptSecret(client.getClientSecretEncrypted())
                        .flatMap(storedSecret -> {
                            if (!OAuthServerProtocol.constantEquals(storedSecret, clientSecret)) {
                                return Mono.error(OAuthServerProtocol.invalidClient());
                            }
                            if (!Boolean.TRUE.equals(client.getEnabled())) {
                                return Mono.error(new OAuthProtocolException("unauthorized_client", HttpStatus.BAD_REQUEST, "Client is disabled"));
                            }
                            return Mono.just(toResolvedClient(client));
                        }));
    }

    /**
     * 解析客户端信息（数据库客户端优先，其次为动态注册的 MCP 客户端）。
     *
     * @param clientId String 客户端标识
     * @return Mono<ResolvedClient> 客户端信息
     */
    private Mono<ResolvedClient> resolveClient(String clientId) {
        return clientRepository.findByClientId(clientId)
                .map(this::toResolvedClient)
                .switchIfEmpty(Mono.defer(() -> OAuthServerProtocol.isDynamicClientId(clientId)
                        ? credentials.readDynamicClient(clientId).map(this::toResolvedClient)
                        : Mono.empty()));
    }

    /**
     * 读取启用中的客户端。
     *
     * @param clientId String 客户端标识
     * @return Mono<ResolvedClient> 客户端
     */
    private Mono<ResolvedClient> activeClient(String clientId) {
        return resolveClient(clientId)
                .switchIfEmpty(Mono.error(businessError(ErrorCode.RESOURCE_NOT_FOUND, "business.oauthAuthorizeClientUnavailable")))
                .flatMap(client -> client.enabled()
                        ? Mono.just(client)
                        : Mono.error(businessError(ErrorCode.PARAM_INVALID, "business.oauthAuthorizeClientDisabled")));
    }

    /**
     * 确认用户仍可登录。
     *
     * @param userId Long 用户 ID
     * @return Mono<User> 用户
     */
    private Mono<User> activeUser(Long userId) {
        return userRepository.findById(userId)
                .switchIfEmpty(Mono.error(businessError(ErrorCode.RESOURCE_NOT_FOUND, "business.userNotFound")))
                .flatMap(user -> user.getStatus() != null && user.getStatus() == UserService.STATUS_NORMAL
                        ? Mono.just(user)
                        : Mono.error(businessError(ErrorCode.AUTH_ERROR, "business.oauthAuthorizeAccountDisabled")));
    }

    /**
     * 组装用户信息。邮箱或头像为空时不输出对应字段。
     *
     * @param user User 用户
     * @return Map<String, String> 用户资料
     */
    private Map<String, String> profile(User user) {
        String preferredUsername = firstText(user.getUsername(), user.getEmail(), "user" + user.getId());
        Map<String, String> profile = new LinkedHashMap<>();
        profile.put("sub", String.valueOf(user.getId()));
        profile.put("preferred_username", preferredUsername);
        profile.put("name", firstText(user.getNickname(), preferredUsername));
        if (StringUtils.hasText(user.getEmail())) {
            profile.put("email", user.getEmail().trim());
        }
        if (StringUtils.hasText(user.getAvatar())) {
            profile.put("picture", user.getAvatar().trim());
        }
        return profile;
    }

    /**
     * 组装令牌响应。
     *
     * @param accessToken String 访问令牌
     * @param scope String 授权范围
     * @param expiresIn int 有效期秒数
     * @param refreshToken String 刷新令牌，可为空
     * @return Map<String, Object> 令牌响应
     */
    private Map<String, Object> tokenResponse(String accessToken, String scope, int expiresIn, String refreshToken) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("access_token", accessToken);
        body.put("token_type", "Bearer");
        body.put("expires_in", expiresIn);
        body.put("scope", scope);
        if (StringUtils.hasText(refreshToken)) {
            body.put("refresh_token", refreshToken);
        }
        return body;
    }

    /**
     * 组装动态注册客户端响应。
     *
     * @param client DynamicOAuthClient 动态客户端
     * @return Map<String, Object> RFC 7591 响应
     */
    private Map<String, Object> dynamicClientResponse(DynamicOAuthClient client) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("client_id", client.clientId());
        body.put("client_name", client.clientName());
        body.put("redirect_uris", client.redirectUris());
        body.put("grant_types", List.of("authorization_code", "refresh_token"));
        body.put("response_types", List.of("code"));
        body.put("token_endpoint_auth_method", "none");
        return body;
    }

    /**
     * 判断授权范围是否包含 MCP 插件访问权限。
     *
     * @param scope String 空格分隔的授权范围
     * @return boolean 是否包含 mcp
     */
    private boolean hasMcpScope(String scope) {
        if (!StringUtils.hasText(scope)) {
            return false;
        }
        for (String item : scope.trim().split("\\s+")) {
            if (SCOPE_MCP.equals(item)) {
                return true;
            }
        }
        return false;
    }

    /** 将数据库客户端转换为统一客户端视图。 */
    private ResolvedClient toResolvedClient(PlatformOAuthClientRecords.OAuthClientRecord client) {
        return new ResolvedClient(
                client.getClientId(),
                client.getDisplayName(),
                readRedirectUris(client),
                Boolean.TRUE.equals(client.getEnabled()),
                false
        );
    }

    /** 将动态 MCP 客户端转换为统一客户端视图。 */
    private ResolvedClient toResolvedClient(DynamicOAuthClient client) {
        return new ResolvedClient(
                client.clientId(),
                client.clientName(),
                client.redirectUris(),
                true,
                true
        );
    }

    /**
     * 解析已保存的回调地址。
     *
     * @param client OAuthClientRecord 客户端
     * @return List<String> 回调地址
     */
    private List<String> readRedirectUris(PlatformOAuthClientRecords.OAuthClientRecord client) {
        try {
            List<String> values = com.alibaba.fastjson2.JSON.parseArray(client.getRedirectUris(), String.class);
            return values == null ? List.of() : values;
        } catch (RuntimeException exception) {
            log.error("对外授权客户端回调地址无法解析: clientId={}", client.getClientId());
            return List.of();
        }
    }

    /**
     * 解密客户端密钥。解密失败按认证失败处理，避免把内部错误返回给外部系统。
     *
     * @param encrypted String 密文
     * @return Mono<String> 密钥明文
     */
    private Mono<String> decryptSecret(String encrypted) {
        if (!StringUtils.hasText(encrypted)) {
            return Mono.error(OAuthServerProtocol.invalidClient());
        }
        return Mono.fromCallable(() -> com.novanovastudio.common.SensitiveDataCrypto.decrypt(encrypted, properties.getApp().getSecretKey()))
                .subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic())
                .onErrorMap(exception -> OAuthServerProtocol.invalidClient());
    }

    /**
     * 生成确认页地址。
     *
     * @param requestId String 授权请求标识
     * @return String 确认页地址
     */
    private String consentUrl(String requestId) {
        URI frontendUri = validateFrontendBaseUrl();
        return UriComponentsBuilder.newInstance()
                .scheme(frontendUri.getScheme())
                .host(frontendUri.getHost())
                .port(frontendUri.getPort())
                .path("/oauth/authorize")
                .queryParam("requestId", requestId)
                .build()
                .encode()
                .toUriString();
    }

    /**
     * 校验前端公开地址，确认页必须跳回浏览器可访问的站点。
     *
     * @return URI 前端公开地址
     */
    private URI validateFrontendBaseUrl() {
        String frontendBaseUrl = properties.getApp().getFrontendBaseUrl();
        if (!StringUtils.hasText(frontendBaseUrl)) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.fRONTENDBASEURLIsMissingCannotSendResetEmail"));
        }
        try {
            URI frontendUri = URI.create(frontendBaseUrl.trim());
            String scheme = frontendUri.getScheme();
            String path = frontendUri.getPath();
            if ((!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))
                    || !StringUtils.hasText(frontendUri.getHost())
                    || StringUtils.hasText(frontendUri.getRawUserInfo())
                    || StringUtils.hasText(frontendUri.getRawQuery())
                    || StringUtils.hasText(frontendUri.getRawFragment())
                    || (StringUtils.hasText(path) && !"/".equals(path))) {
                throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.fRONTENDBASEURLMustBeAPublicHTTPSOrigin"));
            }
            return frontendUri;
        } catch (IllegalArgumentException exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.invalidFRONTENDBASEURL"));
        }
    }

    /**
     * 构造带错误码的外部回调。
     *
     * @param redirectUri String 回调地址
     * @param error String OAuth 错误码
     * @param messageKey String 说明消息键
     * @param state String 授权状态
     * @param locale Locale 当前请求语言
     * @return AuthorizeOutcome 跳转结果
     */
    private OAuthServerDtos.AuthorizeOutcome errorRedirect(String redirectUri, String error, String messageKey, String state, Locale locale) {
        String description = SystemMessage.of(messageKey).render(locale);
        return new OAuthServerDtos.AuthorizeOutcome(OAuthServerProtocol.errorCallback(redirectUri, error, description, state), null);
    }

    /**
     * 构造本站错误页结果。
     *
     * @param messageKey String 消息键
     * @return AuthorizeOutcome 错误页结果
     */
    private OAuthServerDtos.AuthorizeOutcome errorPage(String messageKey) {
        return new OAuthServerDtos.AuthorizeOutcome(null, SystemMessage.of(messageKey));
    }

    /**
     * 创建授权请求失效错误。
     *
     * @return BusinessException 授权请求失效
     */
    private BusinessException requestExpired() {
        return businessError(ErrorCode.AUTH_ERROR, "business.oauthAuthorizationRequestExpired");
    }

    /**
     * 创建业务异常。
     *
     * @param errorCode int 错误码
     * @param messageKey String 消息键
     * @return BusinessException 业务异常
     */
    private BusinessException businessError(int errorCode, String messageKey) {
        return new BusinessException(errorCode, SystemMessage.of(messageKey));
    }

    /**
     * 创建访问令牌无效错误。
     *
     * @return OAuthProtocolException 访问令牌无效
     */
    private OAuthProtocolException invalidToken() {
        return new OAuthProtocolException("invalid_token", HttpStatus.UNAUTHORIZED, "Access token is invalid or expired");
    }

    /**
     * 返回第一个非空文本。
     *
     * @param values String 候选文本
     * @return String 非空文本，全部为空时返回空字符串
     */
    private String firstText(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "";
    }

    /** 统一的已解析 OAuth 客户端视图。 */
    private record ResolvedClient(String clientId, String displayName, List<String> redirectUris, boolean enabled, boolean publicClient) {
    }

    /**
     * 客户端和本次回调地址是否匹配。
     *
     * @param client 客户端
     * @param redirectUri 请求中的回调地址
     */
    private record ClientMatch(ResolvedClient client, String redirectUri) {

        /**
         * 回调地址是否已登记。
         *
         * @return boolean 是否匹配
         */
        private boolean redirectAccepted() {
            return OAuthServerProtocol.redirectMatches(client.redirectUris(), redirectUri);
        }
    }
}
