package com.novanovastudio.controller;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.oauthserver.OAuthProtocolException;
import com.novanovastudio.service.McpService;
import com.novanovastudio.service.OAuthAuthorizationServerService;
import java.util.LinkedHashMap;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

/**
 * 远程 Streamable HTTP MCP 协议入口。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-06 10:00
 */
@RestController
@RequestMapping("/mcp")
@RequiredArgsConstructor
@Slf4j
public class McpController {

    /** 对外 OAuth 鉴权服务 */
    private final OAuthAuthorizationServerService authorizationServerService;

    /** MCP 工具调度服务 */
    private final McpService mcpService;

    /** 应用配置 */
    private final NovanovaProperties properties;

    /**
     * 处理 MCP JSON-RPC 2.0 POST 请求。
     *
     * @param rawBody String 请求体 JSON
     * @param exchange ServerWebExchange 当前请求
     * @return Mono<ResponseEntity<String>> JSON-RPC 响应、202 通知确认或 401 OAuth 挑战
     */
    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    public Mono<ResponseEntity<String>> handlePost(@RequestBody(required = false) String rawBody, ServerWebExchange exchange) {
        String authorization = exchange.getRequest().getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        return authorizationServerService.authenticateMcpBearerToken(authorization)
                .flatMap(currentUser -> {
                    JSONObject payload;
                    try {
                        payload = JSON.parseObject(rawBody);
                    } catch (RuntimeException exception) {
                        return Mono.just(json(HttpStatus.BAD_REQUEST, jsonRpcError(null, -32700, "Parse error")));
                    }
                    if (payload == null) {
                        return Mono.just(json(HttpStatus.BAD_REQUEST, jsonRpcError(null, -32600, "Invalid Request")));
                    }
                    String method = payload.getString("method");
                    if (StringUtils.hasText(method) && method.startsWith("notifications/")) {
                        return Mono.just(ResponseEntity.accepted().<String>build());
                    }
                    return mcpService.handleRequest(payload)
                            .contextWrite(context -> context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY, currentUser))
                            .map(response -> json(HttpStatus.OK, response));
                })
                .onErrorResume(OAuthProtocolException.class, exception -> Mono.just(unauthorizedChallenge(exchange, exception)));
    }

    /**
     * 不开启独立服务端 SSE 长连接，按 Streamable HTTP 规范返回 405。
     *
     * @return ResponseEntity<String> 405 响应
     */
    @GetMapping
    public ResponseEntity<String> handleGet() {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED)
                .header(HttpHeaders.ALLOW, "POST")
                .build();
    }

    /** 构建带 RFC 9728 resource_metadata 的 401/403 响应。 */
    private ResponseEntity<String> unauthorizedChallenge(ServerWebExchange exchange, OAuthProtocolException exception) {
        String origin = McpOAuthMetadataController.resolveExternalOrigin(exchange, properties);
        String challenge = "Bearer resource_metadata=\"" + origin + "/.well-known/oauth-protected-resource\", scope=\"mcp\"";
        return ResponseEntity.status(exception.status())
                .header(HttpHeaders.WWW_AUTHENTICATE, challenge)
                .contentType(MediaType.APPLICATION_JSON)
                .body(JSON.toJSONString(jsonRpcError(null, -32001, exception.getMessage())));
    }

    private ResponseEntity<String> json(HttpStatus status, Map<String, Object> body) {
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .body(JSON.toJSONString(body));
    }

    private Map<String, Object> jsonRpcError(Object id, int code, String message) {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("jsonrpc", "2.0");
        error.put("id", id);
        error.put("error", Map.of("code", code, "message", message));
        return error;
    }
}
