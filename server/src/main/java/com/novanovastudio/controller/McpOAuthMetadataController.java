package com.novanovastudio.controller;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.config.NovanovaProperties;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * MCP OAuth 2.1 受保护资源元数据与授权服务器元数据发现接口。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-06 09:55
 */
@RestController
@RequiredArgsConstructor
public class McpOAuthMetadataController {

    /** 服务端应用配置 */
    private final NovanovaProperties properties;

    /**
     * RFC 9728 受保护资源元数据（根路径与 /mcp 子路径兼容）。
     *
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ResponseEntity<String>> 元数据 JSON
     */
    @GetMapping({
            "/.well-known/oauth-protected-resource",
            "/.well-known/oauth-protected-resource/mcp"
    })
    public Mono<ResponseEntity<String>> protectedResourceMetadata(ServerWebExchange exchange) {
        String origin = resolveExternalOrigin(exchange, properties);
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("resource", origin + "/mcp");
        metadata.put("authorization_servers", List.of(origin));
        metadata.put("scopes_supported", List.of("mcp", "profile", "email"));
        metadata.put("bearer_methods_supported", List.of("header"));
        return Mono.just(json(metadata));
    }

    /**
     * RFC 8414 OAuth 授权服务器元数据（兼容 OpenID Connect 发现路径）。
     *
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ResponseEntity<String>> 元数据 JSON
     */
    @GetMapping({
            "/.well-known/oauth-authorization-server",
            "/.well-known/openid-configuration"
    })
    public Mono<ResponseEntity<String>> authorizationServerMetadata(ServerWebExchange exchange) {
        String origin = resolveExternalOrigin(exchange, properties);
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("issuer", origin);
        metadata.put("authorization_endpoint", origin + "/api/v1/oauth/authorize");
        metadata.put("token_endpoint", origin + "/api/v1/oauth/token");
        metadata.put("registration_endpoint", origin + "/api/v1/oauth/register");
        metadata.put("userinfo_endpoint", origin + "/api/v1/oauth/userinfo");
        metadata.put("response_types_supported", List.of("code"));
        metadata.put("grant_types_supported", List.of("authorization_code", "refresh_token"));
        metadata.put("code_challenge_methods_supported", List.of("S256"));
        metadata.put("token_endpoint_auth_methods_supported", List.of("none", "client_secret_post", "client_secret_basic"));
        metadata.put("scopes_supported", List.of("mcp", "openid", "profile", "email"));
        return Mono.just(json(metadata));
    }

    /**
     * 解析对外公开访问的站点源（优先反向代理头，其次当前请求 Host，最后配置中的前端基准地址）。
     *
     * @param exchange ServerWebExchange 当前请求
     * @param properties NovanovaProperties 服务配置
     * @return String 形如 https://example.com 的站点源
     */
    public static String resolveExternalOrigin(ServerWebExchange exchange, NovanovaProperties properties) {
        var headers = exchange.getRequest().getHeaders();
        String forwardedProto = firstHeaderValue(headers.getFirst("X-Forwarded-Proto"));
        String forwardedHost = firstHeaderValue(headers.getFirst("X-Forwarded-Host"));
        if (StringUtils.hasText(forwardedHost)) {
            String scheme = StringUtils.hasText(forwardedProto) ? forwardedProto : exchange.getRequest().getURI().getScheme();
            return (StringUtils.hasText(scheme) ? scheme : "https") + "://" + forwardedHost;
        }
        String host = firstHeaderValue(headers.getFirst("Host"));
        if (StringUtils.hasText(host)) {
            String scheme = StringUtils.hasText(forwardedProto) ? forwardedProto : exchange.getRequest().getURI().getScheme();
            return (StringUtils.hasText(scheme) ? scheme : "http") + "://" + host;
        }
        String fallback = properties.getApp().getFrontendBaseUrl();
        if (StringUtils.hasText(fallback)) {
            return fallback.trim().replaceAll("/+$", "");
        }
        return "http://localhost:8080";
    }

    /** 读取逗号分隔请求头中的首个值。 */
    private static String firstHeaderValue(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        int comma = value.indexOf(',');
        return (comma >= 0 ? value.substring(0, comma) : value).trim();
    }

    /** 输出标准 JSON 响应。 */
    private ResponseEntity<String> json(Map<String, Object> body) {
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .body(JSON.toJSONString(body));
    }
}
