package com.novanovastudio.logging;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;

/**
 * HTTP日志敏感字段脱敏测试
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-15 00:00
 */
class HttpLoggingWebFilterTest {

    /** 私有云文件的临时签名不会进入应用日志或接口记录，普通文件地址仍可用于诊断。 */
    @Test
    void shouldSanitizeTemporaryStorageAccessInBothLogs() {
        String body = "{\"data\":{\"url\":\"https://example.com/private?sign=secret-signature\",\"expiresAt\":\"2026-10-20T10:05:00Z\"},\"preview\":{\"url\":\"https://example.com/public.png\"}}";
        var applicationFilter = new HttpLoggingWebFilter();
        var accessFilter = new ApiAccessLogWebFilter(org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class),
                new com.novanovastudio.security.CurrentUserProvider(), org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class));
        String applicationLog = applicationFilter.sanitizeBody(body, MediaType.APPLICATION_JSON);
        String accessLog = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizeBody", body, MediaType.APPLICATION_JSON);
        for (String sanitized : java.util.List.of(applicationLog, accessLog)) {
            assertFalse(sanitized.contains("secret-signature"));
            assertFalse(sanitized.contains("/private"));
            assertTrue(sanitized.contains("https://example.com/public.png"));
            assertTrue(sanitized.contains("2026-10-20T10:05:00Z"));
        }
    }

    /**
     * 验证请求标识会写入响应头和Reactor上下文。
     */
    @Test
    @DisplayName("请求标识会贯穿HTTP响应式链路")
    void shouldPropagateRequestId() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/health")
                        .header(HttpLoggingWebFilter.REQUEST_ID_HEADER, "request-123")
                        .build()
        );
        AtomicReference<java.util.Map<String, String>> values = new AtomicReference<>();

        filter.filter(exchange, ignored -> reactor.core.publisher.Mono.deferContextual(context -> {
            values.set(MappedDiagnosticContext.values(context));
            return reactor.core.publisher.Mono.empty();
        })).block();

        assertEquals("request-123", exchange.getResponse().getHeaders().getFirst(HttpLoggingWebFilter.REQUEST_ID_HEADER));
        assertEquals("request-123", values.get().get(MappedDiagnosticContext.REQUEST_ID));
        assertEquals("request-123", values.get().get(MappedDiagnosticContext.ORIGIN_REQUEST_ID));
        String traceId = exchange.getResponse().getHeaders().getFirst(HttpLoggingWebFilter.TRACE_ID_HEADER);
        assertTrue(traceId != null && traceId.matches("[0-9a-f]{32}"));
        assertEquals(traceId, values.get().get(MappedDiagnosticContext.TRACE_ID));
    }

    /**
     * 验证非法请求标识不会原样进入日志上下文。
     */
    @Test
    @DisplayName("非法请求标识会被替换")
    void shouldReplaceInvalidRequestId() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/health")
                        .header(HttpLoggingWebFilter.REQUEST_ID_HEADER, "invalid/request")
                        .build()
        );

        filter.filter(exchange, ignored -> reactor.core.publisher.Mono.empty()).block();

        String responseRequestId = exchange.getResponse().getHeaders().getFirst(HttpLoggingWebFilter.REQUEST_ID_HEADER);
        assertFalse("invalid/request".equals(responseRequestId));
        assertTrue(responseRequestId != null && !responseRequestId.isBlank());
    }

    /**
     * 验证OAuth2查询参数不会写入日志。
     */
    @Test
    @DisplayName("OAuth2授权码和state查询参数会被脱敏")
    void shouldSanitizeOAuth2QueryParameters() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/auth/oauth/callback/linuxDo?code=secret-code&state=secret-state&source=linuxDo").build()
        );

        String sanitizedUrl = filter.sanitizedUrl(exchange);

        assertFalse(sanitizedUrl.contains("secret-code"));
        assertFalse(sanitizedUrl.contains("secret-state"));
        assertTrue(sanitizedUrl.contains("source=linuxDo"));
    }

    /**
     * 验证卡密查询参数不会写入明文日志。
     */
    @Test
    @DisplayName("卡密查询参数会被脱敏")
    void shouldSanitizeCardCodeQueryParameter() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/credit/listRedemptionRecords?cardCode=ABCDEFGHJKLMNPQRSTUV&page=1").build()
        );

        String sanitizedUrl = filter.sanitizedUrl(exchange);

        assertFalse(sanitizedUrl.contains("ABCDEFGHJKLMNPQRSTUV"));
        assertTrue(sanitizedUrl.contains("cardCode=[已脱敏]"));
        assertTrue(sanitizedUrl.contains("page=1"));
    }

    /**
     * 验证登录请求中的密码和验证码不会写入日志。
     */
    @Test
    @DisplayName("JSON请求中的认证敏感字段会被脱敏")
    void shouldSanitizeAuthenticationBody() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();

        String sanitizedBody = filter.sanitizeBody(
                "{\"email\":\"user@example.com\",\"password\":\"secret-password\",\"loginCode\":\"secret-code\"}",
                MediaType.APPLICATION_JSON
        );

        assertFalse(sanitizedBody.contains("secret-password"));
        assertFalse(sanitizedBody.contains("secret-code"));
        assertTrue(sanitizedBody.contains("user@example.com"));
    }

    /**
     * 验证修改密码请求中的原密码和新密码不会写入日志。
     */
    @Test
    @DisplayName("修改密码请求中的敏感字段会被脱敏")
    void shouldSanitizePasswordChangeBody() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();

        String sanitizedBody = filter.sanitizeBody(
                "{\"currentPassword\":\"current-secret\",\"newPassword\":\"new-secret\"}",
                MediaType.APPLICATION_JSON
        );

        assertFalse(sanitizedBody.contains("current-secret"));
        assertFalse(sanitizedBody.contains("new-secret"));
        assertTrue(sanitizedBody.contains("[已脱敏]"));
    }

    /** 支付配置里的私钥、公钥和 APIv3 密钥不能进入应用日志或接口记录。 */
    @Test
    @DisplayName("支付配置中的密钥会被脱敏")
    void shouldSanitizePaymentSecrets() {
        String body = "{\"appId\":\"2021000000000000\",\"privateKey\":\"alipay-private-secret\",\"publicKey\":\"alipay-public-secret\",\"apiV3Key\":\"0123456789abcdef0123456789abcdef\"}";
        var applicationFilter = new HttpLoggingWebFilter();
        var accessFilter = new ApiAccessLogWebFilter(org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class),
                new com.novanovastudio.security.CurrentUserProvider(), org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class));
        String applicationLog = applicationFilter.sanitizeBody(body, MediaType.APPLICATION_JSON);
        String accessLog = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizeBody", body, MediaType.APPLICATION_JSON);
        for (String sanitized : java.util.List.of(applicationLog, accessLog)) {
            assertFalse(sanitized.contains("alipay-private-secret"));
            assertFalse(sanitized.contains("alipay-public-secret"));
            assertFalse(sanitized.contains("0123456789abcdef0123456789abcdef"));
            assertTrue(sanitized.contains("2021000000000000"));
        }
    }

    /** 邮件配置里的 SMTP 授权码不能进入应用日志或接口记录。 */
    @Test
    @DisplayName("邮件配置中的授权码会被脱敏")
    void shouldSanitizeSmtpPassword() {
        String body = "{\"smtpHost\":\"smtp.example.com\",\"smtpPassword\":\"secret-auth-code\",\"fromEmail\":\"user@example.com\"}";
        var applicationFilter = new HttpLoggingWebFilter();
        var accessFilter = new ApiAccessLogWebFilter(org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class),
                new com.novanovastudio.security.CurrentUserProvider(), org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class));
        String applicationLog = applicationFilter.sanitizeBody(body, MediaType.APPLICATION_JSON);
        String accessLog = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizeBody", body, MediaType.APPLICATION_JSON);
        for (String sanitized : java.util.List.of(applicationLog, accessLog)) {
            assertFalse(sanitized.contains("secret-auth-code"));
            assertTrue(sanitized.contains("smtp.example.com"));
            assertTrue(sanitized.contains("user@example.com"));
        }
    }

    /**
     * 卡密兑换请求中的明文卡密不会写入请求日志。
     */
    @Test
    @DisplayName("卡密兑换请求中的明文卡密会被脱敏")
    void shouldSanitizeCardCodeBody() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();

        String sanitizedBody = filter.sanitizeBody(
                "{\"cardCode\":\"ABCDEFGHJKLMNPQRSTUV\"}",
                MediaType.APPLICATION_JSON
        );

        assertFalse(sanitizedBody.contains("ABCDEFGHJKLMNPQRSTUV"));
        assertTrue(sanitizedBody.contains("[已脱敏]"));
    }

    /**
     * 验证非法JSON不会回退记录原始敏感正文。
     */
    @Test
    @DisplayName("非法JSON正文会被整体省略")
    void shouldOmitMalformedJsonBody() {
        HttpLoggingWebFilter filter = new HttpLoggingWebFilter();

        String sanitizedBody = filter.sanitizeBody("{password:secret-password", MediaType.APPLICATION_JSON);

        assertFalse(sanitizedBody.contains("secret-password"));
        assertTrue(sanitizedBody.contains("内容已省略"));
    }

    /** 令牌接口的表单密钥和授权码不能进入应用日志或接口记录。 */
    @Test
    @DisplayName("表单中的客户端密钥和授权码会被打码")
    void shouldMaskOauthTokenFormSecrets() {
        String body = "grant_type=authorization_code&code=one-time-code&client_id=nvabc&client_secret=super-secret&redirect_uri=https://example.com/oauth/app";
        var applicationFilter = new HttpLoggingWebFilter();
        var accessFilter = new ApiAccessLogWebFilter(org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class),
                new com.novanovastudio.security.CurrentUserProvider(), org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class));
        String applicationLog = applicationFilter.sanitizeBody(body, MediaType.APPLICATION_FORM_URLENCODED);
        String accessLog = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizeBody", body, MediaType.APPLICATION_FORM_URLENCODED);
        for (String sanitized : java.util.List.of(applicationLog, accessLog)) {
            assertFalse(sanitized.contains("one-time-code"));
            assertFalse(sanitized.contains("super-secret"));
            assertTrue(sanitized.contains("client_id=nvabc"));
            assertTrue(sanitized.contains("grant_type=authorization_code"));
            assertTrue(sanitized.contains("https://example.com/oauth/app"));
        }
    }

    /** 渠道 API 密钥和对象存储 AccessKey/SecretKey 在两类日志中都必须被脱敏。 */
    @Test
    @DisplayName("渠道API密钥与对象存储凭据会被脱敏")
    void shouldSanitizeChannelAndObjectStorageSecretsInBothLogs() {
        String body = "{\"name\":\"主渠道\",\"apiKey\":\"ISSUE_DEMO_CHANNEL_KEY\",\"objectStorage\":{\"provider\":\"aliyunOss\",\"accessKey\":\"ISSUE_DEMO_AK\",\"secretKey\":\"ISSUE_DEMO_SK\",\"bucket\":\"demo-bucket\"}}";
        var applicationFilter = new HttpLoggingWebFilter();
        var accessFilter = new ApiAccessLogWebFilter(org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class),
                new com.novanovastudio.security.CurrentUserProvider(), org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class));
        String applicationLog = applicationFilter.sanitizeBody(body, MediaType.APPLICATION_JSON);
        String accessLog = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizeBody", body, MediaType.APPLICATION_JSON);
        for (String sanitized : java.util.List.of(applicationLog, accessLog)) {
            assertFalse(sanitized.contains("ISSUE_DEMO_CHANNEL_KEY"));
            assertFalse(sanitized.contains("ISSUE_DEMO_AK"));
            assertFalse(sanitized.contains("ISSUE_DEMO_SK"));
            assertTrue(sanitized.contains("主渠道"));
            assertTrue(sanitized.contains("demo-bucket"));
            assertTrue(sanitized.contains("[已脱敏]"));
        }
    }

    /** URL 查询参数和 JSON 内嵌素材链接中的云存储签名参数会被脱敏，普通地址保留。 */
    @Test
    @DisplayName("云存储签名查询参数与内嵌签名链接会被脱敏")
    void shouldSanitizeSignedMediaUrlsInQueryAndBody() {
        var applicationFilter = new HttpLoggingWebFilter();
        var accessFilter = new ApiAccessLogWebFilter(org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class),
                new com.novanovastudio.security.CurrentUserProvider(), org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class));

        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/media/preview?q-signature=cos-secret&x-oss-signature=oss-secret&X-Amz-Signature=s3-secret&OSSAccessKeyId=ak123&token=qn-tok&e=1799999999&key=demo.png").build()
        );
        String sanitizedUrl = applicationFilter.sanitizedUrl(exchange);
        String accessSanitizedUrl = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizedUrl", exchange);
        for (String url : java.util.List.of(sanitizedUrl, accessSanitizedUrl)) {
            assertFalse(url.contains("cos-secret"));
            assertFalse(url.contains("oss-secret"));
            assertFalse(url.contains("s3-secret"));
            assertFalse(url.contains("ak123"));
            assertFalse(url.contains("qn-tok"));
            assertFalse(url.contains("1799999999"));
            assertTrue(url.contains("key=demo.png"));
        }

        String body = "{\"coverUrl\":\"https://cdn.example.com/a.png?OSSAccessKeyId=ak-in-body&Signature=sig-in-body&width=400\",\"publicUrl\":\"https://cdn.example.com/public.png?width=400\"}";
        String applicationLog = applicationFilter.sanitizeBody(body, MediaType.APPLICATION_JSON);
        String accessLog = org.springframework.test.util.ReflectionTestUtils.invokeMethod(accessFilter, "sanitizeBody", body, MediaType.APPLICATION_JSON);
        for (String sanitized : java.util.List.of(applicationLog, accessLog)) {
            assertFalse(sanitized.contains("ak-in-body"));
            assertFalse(sanitized.contains("sig-in-body"));
            assertTrue(sanitized.contains("width=400"));
            assertTrue(sanitized.contains("https://cdn.example.com/public.png?width=400"));
        }
    }

    /** 正常 JSON 请求串联经过两层日志过滤器时共享采样、透传完整正文并完成脱敏。 */
    @Test
    @DisplayName("两层日志过滤器共享请求体采样并透传完整正文")
    void shouldShareRequestBodyCaptureAcrossBothFilters() {
        var applicationFilter = new HttpLoggingWebFilter();
        var logRepository = org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class);
        var savedLog = new AtomicReference<com.novanovastudio.entity.ApiAccessLog>();
        org.mockito.Mockito.when(logRepository.insert(org.mockito.ArgumentMatchers.any())).thenAnswer(invocation -> {
            savedLog.set(invocation.getArgument(0));
            return reactor.core.publisher.Mono.just(1L);
        });
        var addressResolver = org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class);
        org.mockito.Mockito.when(addressResolver.resolve(org.mockito.ArgumentMatchers.any())).thenReturn("127.0.0.1");
        var accessFilter = new ApiAccessLogWebFilter(logRepository, new com.novanovastudio.security.CurrentUserProvider(), addressResolver);

        String payload = "{\"bucket\":\"demo\",\"secretKey\":\"ISSUE_DEMO_SK\"}";
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/v1/config/objectStorage/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(payload)
        );
        AtomicReference<String> downstreamBody = new AtomicReference<>();

        applicationFilter.filter(exchange, appExchange ->
                accessFilter.filter(appExchange, accessExchange ->
                        org.springframework.core.io.buffer.DataBufferUtils.join(accessExchange.getRequest().getBody())
                                .doOnNext(buf -> {
                                    byte[] bytes = new byte[buf.readableByteCount()];
                                    buf.read(bytes);
                                    org.springframework.core.io.buffer.DataBufferUtils.release(buf);
                                    downstreamBody.set(new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
                                })
                                .then()
                )
        ).block();

        assertEquals(payload, downstreamBody.get());
        RequestBodyCapture capture = exchange.getAttribute(HttpLoggingWebFilter.REQUEST_BODY_CAPTURE_ATTRIBUTE);
        assertTrue(capture != null);
        String summary = capture.formatRequestSummary(MediaType.APPLICATION_JSON, null);
        assertFalse(summary.contains("ISSUE_DEMO_SK"));
        assertTrue(summary.contains("[已脱敏]"));
        org.mockito.Mockito.verify(logRepository, org.mockito.Mockito.timeout(2000)).insert(org.mockito.ArgumentMatchers.any());
        assertFalse(savedLog.get().getRequestBody().contains("ISSUE_DEMO_SK"));
        assertTrue(savedLog.get().getRequestBody().contains("[已脱敏]"));
    }

    /** 超过采样上限的大请求不完整缓冲正文，日志省略摘要且业务链路仍收到全部字节。 */
    @Test
    @DisplayName("超长请求体在日志中省略摘要且业务流收到完整字节")
    void shouldOmitOversizedRequestBodySummaryWithoutBreakingStream() {
        var applicationFilter = new HttpLoggingWebFilter();
        var logRepository = org.mockito.Mockito.mock(com.novanovastudio.repository.ApiAccessLogRepository.class);
        var savedLog = new AtomicReference<com.novanovastudio.entity.ApiAccessLog>();
        org.mockito.Mockito.when(logRepository.insert(org.mockito.ArgumentMatchers.any())).thenAnswer(invocation -> {
            savedLog.set(invocation.getArgument(0));
            return reactor.core.publisher.Mono.just(1L);
        });
        var addressResolver = org.mockito.Mockito.mock(com.novanovastudio.security.ClientAddressResolver.class);
        org.mockito.Mockito.when(addressResolver.resolve(org.mockito.ArgumentMatchers.any())).thenReturn("127.0.0.1");
        var accessFilter = new ApiAccessLogWebFilter(logRepository, new com.novanovastudio.security.CurrentUserProvider(), addressResolver);

        String largePad = "a".repeat(128 * 1024);
        String payload = "{\"secretKey\":\"ISSUE_DEMO_LARGE_SK\",\"content\":\"" + largePad + "\"}";
        MockServerWebExchange exchange = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/v1/canvas/saveProject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(payload)
        );
        AtomicReference<Integer> downstreamLength = new AtomicReference<>(0);

        applicationFilter.filter(exchange, appExchange ->
                accessFilter.filter(appExchange, accessExchange ->
                        org.springframework.core.io.buffer.DataBufferUtils.join(accessExchange.getRequest().getBody())
                                .doOnNext(buf -> {
                                    downstreamLength.set(buf.readableByteCount());
                                    org.springframework.core.io.buffer.DataBufferUtils.release(buf);
                                })
                                .then()
                )
        ).block();

        assertEquals(payload.getBytes(java.nio.charset.StandardCharsets.UTF_8).length, downstreamLength.get());
        org.mockito.Mockito.verify(logRepository, org.mockito.Mockito.timeout(2000)).insert(org.mockito.ArgumentMatchers.any());
        String loggedBody = savedLog.get().getRequestBody();
        assertTrue(loggedBody.contains("请求体超过采样上限已省略"));
        assertFalse(loggedBody.contains("ISSUE_DEMO_LARGE_SK"));
    }
}
