package com.novanovastudio.security;

import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.common.WebsiteLanguage;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.entity.User;
import com.novanovastudio.logging.MappedDiagnosticContext;
import com.novanovastudio.repository.UserRepository;
import com.novanovastudio.service.OnlineUserService;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Objects;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.PathContainer;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;
import reactor.core.publisher.Mono;

/**
 * @title        TokenAuthenticationWebFilter.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式Token认证过滤器
 * @createTime   2026-06-24 18:20:00
 */
@Component
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class TokenAuthenticationWebFilter implements WebFilter {

    /** 公开路径模式（无需登录即可访问） */
    private static final List<PathPattern> PUBLIC_PATTERNS = List.of(
            PathPatternParser.defaultInstance.parse("/api/v1/health"),
            PathPatternParser.defaultInstance.parse("/api/v1/auth/sendEmailCode"),
            PathPatternParser.defaultInstance.parse("/api/v1/auth/register"),
            PathPatternParser.defaultInstance.parse("/api/v1/auth/login"),
            PathPatternParser.defaultInstance.parse("/api/v1/auth/requestPasswordReset"),
            PathPatternParser.defaultInstance.parse("/api/v1/auth/resetPassword"),
            PathPatternParser.defaultInstance.parse("/api/v1/auth/oauth/**"),
            PathPatternParser.defaultInstance.parse("/api/v1/oauth/authorize"),
            PathPatternParser.defaultInstance.parse("/api/v1/oauth/token"),
            PathPatternParser.defaultInstance.parse("/api/v1/oauth/register"),
            PathPatternParser.defaultInstance.parse("/api/v1/oauth/getAuthorizationRequest"),
            PathPatternParser.defaultInstance.parse("/api/v1/ai/model/listModels"),
            PathPatternParser.defaultInstance.parse("/api/v1/config/getRuntimeConfig"),
            PathPatternParser.defaultInstance.parse("/api/v1/homepage/listShowcases"),
            PathPatternParser.defaultInstance.parse("/api/v1/homepage/listFantasticWorks"),
            PathPatternParser.defaultInstance.parse("/api/v1/notification/listBanners"),
            PathPatternParser.defaultInstance.parse("/api/v1/sharedWork/getPublicWork"),
            PathPatternParser.defaultInstance.parse("/api/v1/sharedWork/getMediaAccess"),
            PathPatternParser.defaultInstance.parse("/api/v1/community/listCommunityConfigs"),
            PathPatternParser.defaultInstance.parse("/api/v1/platform/getExternalLinkConfig"),
            PathPatternParser.defaultInstance.parse("/api/v1/platform/listNavigationMenuConfigs"),
            PathPatternParser.defaultInstance.parse("/api/v1/platform/listCreationComposerConfigs"),
            PathPatternParser.defaultInstance.parse("/api/v1/platform/getVideoExportSettings"),
            PathPatternParser.defaultInstance.parse("/api/v1/platform/getClientDownloadSettings"),
            PathPatternParser.defaultInstance.parse("/api/v1/platform/getSiteSettings"),
            PathPatternParser.defaultInstance.parse("/api/v1/team/getPublicTeam"),
            PathPatternParser.defaultInstance.parse("/api/v1/payment/alipay/notify"),
            PathPatternParser.defaultInstance.parse("/api/v1/payment/wechat/notify"),
            PathPatternParser.defaultInstance.parse("/api/v1/payment/alipay/return"),
            PathPatternParser.defaultInstance.parse("/api/v1/storage/local/read/**")
    );

    /** 对外用户信息接口使用独立访问令牌，不能按本站登录令牌解析 */
    private static final PathPattern OAUTH_USER_INFO_PATTERN = PathPatternParser.defaultInstance.parse("/api/v1/oauth/userinfo");

    /** 远程 MCP 端点使用 OAuth Bearer 令牌并按 RFC 9728 返回 401 挑战 */
    private static final PathPattern MCP_PATTERN = PathPatternParser.defaultInstance.parse("/mcp");

    /** 退出登录路径（登出请求不再刷新在线活跃时间） */
    private static final String LOGOUT_PATH = "/api/v1/auth/logout";

    /** Token服务 */
    private final TokenService tokenService;

    /** 用户仓储 */
    private final UserRepository userRepository;

    /** 在线用户统计服务 */
    private final OnlineUserService onlineUserService;

    /**
     * 构造响应式Token认证过滤器。
     *
     * @param tokenService TokenService Token服务
     * @param userRepository UserRepository 用户仓储
     * @param onlineUserService OnlineUserService 在线用户统计服务
     */
    @Autowired
    public TokenAuthenticationWebFilter(TokenService tokenService, UserRepository userRepository, OnlineUserService onlineUserService) {
        this.tokenService = tokenService;
        this.userRepository = userRepository;
        this.onlineUserService = onlineUserService;
    }

    /**
     * 构造不含在线统计的认证过滤器（用于单元测试）。
     *
     * @param tokenService TokenService Token服务
     * @param userRepository UserRepository 用户仓储
     */
    public TokenAuthenticationWebFilter(TokenService tokenService, UserRepository userRepository) {
        this(tokenService, userRepository, null);
    }

    /**
     * 执行Token认证
     *
     * @param exchange ServerWebExchange 当前请求交换对象
     * @param chain WebFilterChain 过滤器链
     * @return Mono<Void> 过滤执行结果
     */
    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        PathContainer pathWithinApplication = exchange.getRequest().getPath().pathWithinApplication();
        String path = RequestPathNormalizer.normalizedPath(exchange);
        if (OAUTH_USER_INFO_PATTERN.matches(pathWithinApplication)
                || MCP_PATTERN.matches(pathWithinApplication)) {
            return chain.filter(exchange);
        }
        // 优先从Authorization头读取Bearer Token，SSE场景兼容query token。
        String token = tokenService.bearerToken(exchange.getRequest().getHeaders().getFirst(HttpHeaders.AUTHORIZATION));
        if (!StringUtils.hasText(token)) {
            token = exchange.getRequest().getQueryParams().getFirst("token");
        }
        if (!StringUtils.hasText(token)) {
            // OPTIONS 预检请求不做登录校验
            if (exchange.getRequest().getMethod() == HttpMethod.OPTIONS) {
                return chain.filter(exchange);
            }
            // 非 API 路径（静态资源等）不需要登录
            if (path.startsWith("/api/") && !isPublicPath(pathWithinApplication)) {
                return writeUnauthenticatedError(exchange);
            }
            return chain.filter(exchange);
        }
        try {
            TokenService.TokenClaims claims = tokenService.parse(token);
            return userRepository.findById(claims.userId())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.TOKEN_INVALID, SystemMessage.of("business.userNotFound"))))
                    .flatMap(user -> authenticateUser(user, claims))
                    .onErrorResume(BusinessException.class, exception -> writeAuthError(exchange, exception).then(Mono.empty()))
                    .flatMap(currentUser -> recordUserActivity(path, currentUser)
                            .then(chain.filter(exchange).contextWrite(context -> MappedDiagnosticContext.put(
                                    context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY, currentUser), MappedDiagnosticContext.USER_ID, currentUser.id()))));
        } catch (BusinessException exception) {
            return writeAuthError(exchange, exception);
        }
    }

    /**
     * 认证用户并写入上下文
     *
     * @param user User 用户实体
     * @param claims TokenClaims 登录令牌声明
     * @return Mono<CurrentUser> 已验证的登录身份
     */
    private Mono<CurrentUser> authenticateUser(User user, TokenService.TokenClaims claims) {
        // 确认账号仍处于启用状态，再把当前用户写入Reactor上下文。
        if (user.getStatus() == null || user.getStatus() != 1) {
            return Mono.error(new BusinessException(ErrorCode.TOKEN_INVALID, SystemMessage.of("business.accountDisabled")));
        }
        if (!Objects.equals(claims.tokenVersion(), user.getTokenVersion())) {
            return Mono.error(new BusinessException(ErrorCode.TOKEN_INVALID, SystemMessage.of("business.sessionInvalidSignInAgain")));
        }
        CurrentUser currentUser = new CurrentUser(user.getId(), user.getEmail(), user.getRole(), user.getStatus());
        return Mono.just(currentUser);
    }

    /**
     * 记录已认证用户的在线活跃状态，登出请求不计入活跃。
     *
     * @param path String 当前请求路径
     * @param currentUser CurrentUser 当前登录用户
     * @return Mono<Void> 完成信号
     */
    private Mono<Void> recordUserActivity(String path, CurrentUser currentUser) {
        if (onlineUserService == null || LOGOUT_PATH.equals(path)) {
            return Mono.empty();
        }
        return onlineUserService.recordActivity(currentUser.id());
    }

    /**
     * 判断请求路径是否为公开路径（无需登录）。
     *
     * @param pathWithinApplication PathContainer 应用内路径容器
     * @return boolean 是否为公开路径
     */
    private boolean isPublicPath(PathContainer pathWithinApplication) {
        if (RequestPathNormalizer.hasUnsafeSegment(pathWithinApplication)) {
            return false;
        }
        return PUBLIC_PATTERNS.stream().anyMatch(pattern -> pattern.matches(pathWithinApplication));
    }

    /**
     * 写出未登录响应（用于未携带 Token 访问需登录接口，debug 级别避免日志刷屏）。
     *
     * @param exchange ServerWebExchange 当前请求交换对象
     * @return Mono<Void> 写出结果
     */
    private Mono<Void> writeUnauthenticatedError(ServerWebExchange exchange) {
        log.debug("未登录请求受保护接口: uri={}", exchange.getRequest().getURI().getPath());
        exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
        exchange.getResponse().getHeaders().setContentType(MediaType.APPLICATION_JSON);
        byte[] bytes = JSON.toJSONString(ApiResponse.fail(ErrorCode.TOKEN_INVALID, SystemMessage.of("business.pleaseSignIn").render(WebsiteLanguage.resolve(exchange)))).getBytes(StandardCharsets.UTF_8);
        DataBuffer buffer = exchange.getResponse().bufferFactory().wrap(bytes);
        return exchange.getResponse().writeWith(Mono.just(buffer));
    }

    /**
     * 写出认证失败响应（Token 无效或过期等异常，ERROR 级别记录）。
     *
     * @param exchange ServerWebExchange 当前请求交换对象
     * @param exception BusinessException 业务异常
     * @return Mono<Void> 写出结果
     */
    private Mono<Void> writeAuthError(ServerWebExchange exchange, BusinessException exception) {
        // 认证失败时直接写出统一响应结构。
        log.error("Token认证失败: uri={}, code={}, message={}", exchange.getRequest().getURI().getPath(), exception.getCode(), exception.getMessage(), exception);
        exchange.getResponse().setStatusCode(HttpStatus.UNAUTHORIZED);
        exchange.getResponse().getHeaders().setContentType(MediaType.APPLICATION_JSON);
        byte[] bytes = JSON.toJSONString(ApiResponse.fail(exception.getCode(), exception.getSystemMessage().render(WebsiteLanguage.resolve(exchange)))).getBytes(StandardCharsets.UTF_8);
        DataBuffer buffer = exchange.getResponse().bufferFactory().wrap(bytes);
        return exchange.getResponse().writeWith(Mono.just(buffer));
    }
}
