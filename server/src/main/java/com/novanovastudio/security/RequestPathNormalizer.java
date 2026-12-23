package com.novanovastudio.security;

import org.springframework.http.server.PathContainer;
import org.springframework.web.server.ServerWebExchange;

/**
 * 请求路径规范化工具，避免 URL 编码、矩阵参数或重复斜杠绕过安全与日志过滤器。
 */
public final class RequestPathNormalizer {

    private RequestPathNormalizer() {
    }

    /**
     * 返回与 Spring WebFlux 路由匹配口径一致的解码规范化路径（去除矩阵参数并折叠连续斜杠）。
     *
     * @param exchange ServerWebExchange 当前请求交换对象
     * @return String 规范化后的应用内路径
     */
    public static String normalizedPath(ServerWebExchange exchange) {
        PathContainer pathWithinApplication = exchange.getRequest().getPath().pathWithinApplication();
        StringBuilder builder = new StringBuilder();
        boolean lastWasSlash = false;
        for (PathContainer.Element element : pathWithinApplication.elements()) {
            if (element instanceof PathContainer.Separator) {
                if (!lastWasSlash) {
                    builder.append('/');
                    lastWasSlash = true;
                }
            } else if (element instanceof PathContainer.PathSegment segment) {
                builder.append(segment.valueToMatch());
                lastWasSlash = false;
            }
        }
        return builder.isEmpty() ? "/" : builder.toString();
    }

    /**
     * 判断路径中是否包含点段或解码后的路径分隔符，防止穿越路径命中公开通配符规则。
     *
     * @param pathWithinApplication PathContainer 应用内路径容器
     * @return boolean 是否包含不安全路径段
     */
    public static boolean hasUnsafeSegment(PathContainer pathWithinApplication) {
        for (PathContainer.Element element : pathWithinApplication.elements()) {
            if (element instanceof PathContainer.PathSegment segment) {
                String value = segment.valueToMatch();
                if (".".equals(value) || "..".equals(value) || value.indexOf('/') >= 0 || value.indexOf('\\') >= 0) {
                    return true;
                }
            }
        }
        return false;
    }
}
