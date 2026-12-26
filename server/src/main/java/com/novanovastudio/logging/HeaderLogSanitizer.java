package com.novanovastudio.logging;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.http.server.reactive.ServerHttpRequest;

/**
 * 请求头日志脱敏工具，供控制器记录请求日志时复用。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 00:00
 */
public final class HeaderLogSanitizer {

    /** 日志中须脱敏的请求头（小写）。 */
    private static final Set<String> SENSITIVE_HEADERS = Set.of("authorization", "proxy-authorization",
            "cookie", "set-cookie", "x-api-key", "api-key", "x-auth-token", "x-access-token", "x-refresh-token");

    /**
     * 禁止实例化工具类。
     */
    private HeaderLogSanitizer() {
    }

    /**
     * 复制请求头并对敏感头取值脱敏。
     *
     * @param request ServerHttpRequest 当前请求
     * @return Map 脱敏后的请求头
     */
    public static Map<String, List<String>> sanitize(ServerHttpRequest request) {
        Map<String, List<String>> headers = new LinkedHashMap<>();
        request.getHeaders().forEach((name, values) -> headers.put(name,
                SENSITIVE_HEADERS.contains(name.toLowerCase(Locale.ROOT))
                        ? List.of(LogSanitizer.MASKED_VALUE) : List.copyOf(values)));
        return headers;
    }
}
