package com.novanovastudio.logging;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import java.net.URI;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.http.MediaType;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponents;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * 统一 HTTP 日志与接口访问日志的敏感字段及签名参数脱敏工具。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-11 21:15
 */
final class LogSanitizer {

    /** 日志脱敏占位文本。 */
    static final String MASKED_VALUE = "[已脱敏]";

    /** 查询参数中的敏感字段（统一小写比较）。 */
    static final Set<String> SENSITIVE_QUERY_FIELDS = Set.of(
            "code", "cardcode", "state", "logincode", "token", "access_token", "refresh_token",
            "id_token", "error_description", "session_state",
            "sign", "signature", "q-signature", "q-ak", "q-sign-time", "q-key-time",
            "q-header-list", "q-url-param-list", "q-sign-algorithm",
            "x-oss-signature", "x-oss-credential", "x-oss-security-token", "ossaccesskeyid",
            "x-amz-signature", "x-amz-credential", "x-amz-security-token", "awsaccesskeyid",
            "e", "apikey", "api_key", "accesskey", "access_key", "secretkey", "secret_key", "secret"
    );

    /** 请求与响应正文中的敏感字段（统一小写比较）。 */
    static final Set<String> SENSITIVE_BODY_FIELDS = Set.of(
            "password", "currentpassword", "newpassword", "smtppassword",
            "privatekey", "publickey", "apiv3key",
            "code", "cardcode", "logincode",
            "clientsecret", "client_secret", "token", "access_token", "refresh_token",
            "apikey", "api_key", "accesskey", "access_key", "accesskeyid", "access_key_id",
            "secretkey", "secret_key", "secretaccesskey", "secret_access_key", "secret",
            "appsecret", "app_secret", "accesstoken", "refreshtoken", "idtoken", "id_token",
            "authorization", "cookie", "signature", "sign"
    );

    /**
     * 禁止实例化。
     */
    private LogSanitizer() {
    }

    /**
     * 对请求 URI 中的敏感查询参数和云存储签名参数进行脱敏。
     *
     * @param uri URI 请求地址
     * @return String 脱敏后的地址字符串
     */
    static String sanitizeUrl(URI uri) {
        if (uri == null) {
            return "";
        }
        UriComponents components = UriComponentsBuilder.fromUri(uri).build();
        if (components.getQueryParams().isEmpty()) {
            return components.toUriString();
        }
        UriComponentsBuilder builder = UriComponentsBuilder.fromUri(uri).replaceQuery(null);
        components.getQueryParams().forEach((name, values) -> appendSanitizedQueryParameters(builder, name, values));
        return builder.build().toUriString();
    }

    /**
     * 对内嵌在文本或 JSON 字段中的 URL 字符串进行查询参数脱敏。
     *
     * @param url String 原始链接文本
     * @return String 脱敏后的链接文本
     */
    static String sanitizeUrlString(String url) {
        if (!StringUtils.hasText(url)) {
            return url;
        }
        String lower = url.toLowerCase(Locale.ROOT);
        if ((!lower.startsWith("http://") && !lower.startsWith("https://")) || !url.contains("?")) {
            return url;
        }
        try {
            return sanitizeUrl(URI.create(url));
        } catch (IllegalArgumentException exception) {
            int queryIndex = url.indexOf('?');
            if (queryIndex < 0 || queryIndex == url.length() - 1) {
                return url;
            }
            int fragmentIndex = url.indexOf('#', queryIndex);
            String prefix = url.substring(0, queryIndex + 1);
            String query = fragmentIndex >= 0 ? url.substring(queryIndex + 1, fragmentIndex) : url.substring(queryIndex + 1);
            String suffix = fragmentIndex >= 0 ? url.substring(fragmentIndex) : "";
            return prefix + FormLogSanitizer.sanitize(query, SENSITIVE_QUERY_FIELDS, MASKED_VALUE) + suffix;
        }
    }

    /**
     * 对请求或错误响应正文进行敏感字段与签名链接脱敏。
     *
     * @param body String 原始正文
     * @param contentType MediaType 内容类型
     * @return String 脱敏后的正文
     */
    static String sanitizeBody(String body, MediaType contentType) {
        if (body == null) {
            return null;
        }
        if (contentType != null && MediaType.APPLICATION_FORM_URLENCODED.includes(contentType)) {
            return FormLogSanitizer.sanitize(body, SENSITIVE_BODY_FIELDS, MASKED_VALUE);
        }
        if (contentType == null || !contentType.toString().toLowerCase(Locale.ROOT).contains("json")) {
            return body;
        }
        try {
            Object jsonValue = JSON.parse(body);
            sanitizeJsonValue(jsonValue);
            return JSON.toJSONString(jsonValue);
        } catch (RuntimeException exception) {
            // 非法JSON由后续参数校验处理，日志中省略正文以避免敏感内容泄漏。
            return "[JSON请求体解析失败，内容已省略]";
        }
    }

    /**
     * 添加脱敏后的查询参数。
     *
     * @param builder UriComponentsBuilder URI构建器
     * @param name String 查询参数名
     * @param values List<String> 查询参数值列表
     */
    private static void appendSanitizedQueryParameters(UriComponentsBuilder builder, String name, List<String> values) {
        String normalizedName = name.toLowerCase(Locale.ROOT);
        boolean sensitive = SENSITIVE_QUERY_FIELDS.contains(normalizedName);
        if (values.isEmpty()) {
            builder.queryParam(name);
            return;
        }
        for (String value : values) {
            builder.queryParam(name, sensitive ? MASKED_VALUE : value);
        }
    }

    /**
     * 递归脱敏 JSON 对象和数组。
     *
     * @param value Object JSON 节点
     */
    private static void sanitizeJsonValue(Object value) {
        if (value instanceof JSONObject jsonObject) {
            // 带到期时间的文件链接等同短期访问凭证，不将签名写入应用或接口日志。
            if (jsonObject.containsKey("expiresAt") && jsonObject.get("url") instanceof String) {
                jsonObject.put("url", MASKED_VALUE);
            }
            for (Map.Entry<String, Object> entry : jsonObject.entrySet()) {
                if (SENSITIVE_BODY_FIELDS.contains(entry.getKey().toLowerCase(Locale.ROOT))) {
                    entry.setValue(MASKED_VALUE);
                } else if (entry.getValue() instanceof String stringValue) {
                    entry.setValue(sanitizeUrlString(stringValue));
                } else {
                    sanitizeJsonValue(entry.getValue());
                }
            }
            return;
        }
        if (value instanceof JSONArray jsonArray) {
            for (int i = 0; i < jsonArray.size(); i++) {
                Object element = jsonArray.get(i);
                if (element instanceof String stringValue) {
                    jsonArray.set(i, sanitizeUrlString(stringValue));
                } else {
                    sanitizeJsonValue(element);
                }
            }
        }
    }
}
