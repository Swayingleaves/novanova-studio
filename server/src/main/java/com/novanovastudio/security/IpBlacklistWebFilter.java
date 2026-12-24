package com.novanovastudio.security;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.common.WebsiteLanguage;
import com.novanovastudio.service.IpBlacklistService;
import java.nio.charset.StandardCharsets;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

/**
 * @title        IpBlacklistWebFilter.java
 * @description  应用层 IP 黑名单拦截过滤器（位于 CORS 之后、Token 认证之前）
 * @createTime   2026-12-23
 */
@Slf4j
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 5)
@RequiredArgsConstructor
public class IpBlacklistWebFilter implements WebFilter {

    /** 豁免的健康检查路径 */
    private static final String HEALTH_PATH = "/api/v1/health";

    /** 客户端真实地址解析器 */
    private final ClientAddressResolver clientAddressResolver;

    /** IP 黑名单服务 */
    private final IpBlacklistService ipBlacklistService;

    /**
     * 执行 IP 黑名单检查。
     *
     * @param exchange ServerWebExchange 当前请求交换对象
     * @param chain    WebFilterChain 过滤器链
     * @return Mono<Void> 过滤执行结果
     */
    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        if (exchange.getRequest().getMethod() == HttpMethod.OPTIONS) {
            return chain.filter(exchange);
        }
        String path = exchange.getRequest().getPath().value();
        if (HEALTH_PATH.equals(path)) {
            return chain.filter(exchange);
        }
        String clientIp = clientAddressResolver.resolve(exchange.getRequest());
        if (!ipBlacklistService.isBlocked(clientIp)) {
            return chain.filter(exchange);
        }
        log.warn("IP黑名单拦截请求: ip={}, method={}, path={}", clientIp, exchange.getRequest().getMethod(), path);
        exchange.getResponse().setStatusCode(HttpStatus.FORBIDDEN);
        exchange.getResponse().getHeaders().setContentType(MediaType.APPLICATION_JSON);
        String msg = SystemMessage.of("business.ipBlocked").render(WebsiteLanguage.resolve(exchange));
        byte[] bytes = JSON.toJSONString(ApiResponse.fail(ErrorCode.PERMISSION_DENIED, msg)).getBytes(StandardCharsets.UTF_8);
        DataBuffer buffer = exchange.getResponse().bufferFactory().wrap(bytes);
        return exchange.getResponse().writeWith(Mono.just(buffer));
    }
}
