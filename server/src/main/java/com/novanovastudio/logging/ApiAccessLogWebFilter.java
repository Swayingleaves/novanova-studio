package com.novanovastudio.logging;

import com.novanovastudio.entity.ApiAccessLog;
import com.novanovastudio.repository.ApiAccessLogRepository;
import com.novanovastudio.security.ClientAddressResolver;
import com.novanovastudio.security.RequestPathNormalizer;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;
import lombok.extern.slf4j.Slf4j;
import org.reactivestreams.Publisher;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpRequestDecorator;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.http.server.reactive.ServerHttpResponseDecorator;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        ApiAccessLogWebFilter.java
 * @description  接口访问日志过滤器：对每个 /api/** 请求在响应完成后异步落库
 * @createTime   2026-08-23
 */
@Slf4j
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
public class ApiAccessLogWebFilter implements WebFilter {

    /** SSE 订阅接口路径（长连接流式响应，不能缓冲） */
    private static final String SSE_TASK_SUBSCRIBE_PATH = "/api/v1/ai/task/subscribe";
    private static final String SSE_AGENT_EVENTS_PATH = "/api/v1/ai/agent/events";

    /** 接口访问日志仓储 */
    private final ApiAccessLogRepository apiAccessLogRepository;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 客户端地址解析器 */
    private final ClientAddressResolver clientAddressResolver;

    /**
     * 构造接口访问日志过滤器。
     *
     * @param apiAccessLogRepository 接口访问日志仓储
     * @param currentUserProvider    当前用户提供器
     * @param clientAddressResolver  客户端地址解析器
     */
    public ApiAccessLogWebFilter(ApiAccessLogRepository apiAccessLogRepository,
                                 CurrentUserProvider currentUserProvider,
                                 ClientAddressResolver clientAddressResolver) {
        this.apiAccessLogRepository = apiAccessLogRepository;
        this.currentUserProvider = currentUserProvider;
        this.clientAddressResolver = clientAddressResolver;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        String path = RequestPathNormalizer.normalizedPath(exchange);
        if (!path.startsWith("/api/")) {
            return chain.filter(exchange);
        }
        // 顺序晚于 TokenAuthenticationWebFilter(+10) 与 RoleAuthFilter(+15)，Reactor 上下文中已有 CurrentUser。
        Instant start = Instant.now();
        ServerHttpRequest request = exchange.getRequest();
        boolean sse = SSE_TASK_SUBSCRIBE_PATH.equals(path) || SSE_AGENT_EVENTS_PATH.equals(path);
        boolean multipart = isMultipart(request.getHeaders().getContentType());
        boolean withoutBody = isMethodWithoutBody(request.getMethod());

        // 关键：当前用户必须在主链捕获，不能在 doFinally 内新建订阅读取（新订阅 Context 为空会导致 user_id 始终为 null）。
        // 注意：optionalCurrentUser() 在无登录态时为空，不能用 defaultIfEmpty(null)，否则 MonoDefaultIfEmpty 构造会 NPE；
        // 改用 doOnNext 填充 holder，再以 then(Mono.defer(...)) 继续主链，空上游时 holder 保持 null（未登录）。
        AtomicReference<Long> uidHolder = new AtomicReference<>();
        return currentUserProvider.optionalCurrentUser()
                .map(CurrentUser::id)
                .doOnNext(uidHolder::set)
                .then(Mono.defer(() -> {
                    if (sse || multipart) {
                        // SSE / 文件上传仅记录元数据，不装饰响应，避免干扰长连接与提前提交。
                        String requestBody = multipart ? "[multipart请求体已省略]" : "";
                        return chain.filter(exchange)
                                .doFinally(signal -> persistAsync(uidHolder.get(), exchange, start, requestBody, null));
                    }
                    if (withoutBody) {
                        RequestBodyCapture errorCapture = new RequestBodyCapture(RequestBodyCapture.MAX_CAPTURE_BYTES);
                        ServerWebExchange decorated = exchange.mutate().response(decorateResponse(exchange, errorCapture)).build();
                        return chain.filter(decorated)
                                .doFinally(signal -> persistAsync(uidHolder.get(), exchange, start, "",
                                        errorCapture.formatErrorSummary(exchange.getResponse().getHeaders().getContentType())));
                    }
                    // 优先复用 HttpLoggingWebFilter 已挂载的限长采样器，避免重复缓冲；独立调用时退回本地流式采样。
                    RequestBodyCapture existingCapture = exchange.getAttribute(HttpLoggingWebFilter.REQUEST_BODY_CAPTURE_ATTRIBUTE);
                    RequestBodyCapture requestCapture = existingCapture != null
                            ? existingCapture : new RequestBodyCapture(RequestBodyCapture.MAX_CAPTURE_BYTES);
                    RequestBodyCapture errorCapture = new RequestBodyCapture(RequestBodyCapture.MAX_CAPTURE_BYTES);
                    ServerWebExchange.Builder builder = exchange.mutate().response(decorateResponse(exchange, errorCapture));
                    if (existingCapture == null) {
                        builder.request(new ServerHttpRequestDecorator(request) {
                            @Override
                            public Flux<DataBuffer> getBody() {
                                return super.getBody().doOnNext(requestCapture::append);
                            }
                        });
                    }
                    return chain.filter(builder.build())
                            .doFinally(signal -> persistAsync(
                                    uidHolder.get(),
                                    exchange,
                                    start,
                                    requestCapture.formatRequestSummary(
                                            request.getHeaders().getContentType(),
                                            request.getHeaders().getFirst("Content-Encoding")),
                                    errorCapture.formatErrorSummary(exchange.getResponse().getHeaders().getContentType())));
                }));
    }

    /**
     * 装饰响应：仅当状态码 >= 400 时流式采样错误响应体，避免完整缓冲大响应。
     *
     * @param exchange     ServerWebExchange 当前请求交换对象
     * @param errorCapture RequestBodyCapture 错误正文采样器
     * @return ServerHttpResponse 装饰后的响应
     */
    private ServerHttpResponse decorateResponse(ServerWebExchange exchange, RequestBodyCapture errorCapture) {
        return new ServerHttpResponseDecorator(exchange.getResponse()) {
            @Override
            public Mono<Void> writeWith(Publisher<? extends DataBuffer> body) {
                HttpStatusCode status = getDelegate().getStatusCode();
                if (status != null && status.value() >= 400) {
                    return super.writeWith(Flux.from(body).doOnNext(errorCapture::append));
                }
                return super.writeWith(body);
            }
        };
    }

    /**
     * 异步持久化接口访问日志（不阻塞响应链）。
     *
     * @param userId      Long 用户 ID
     * @param exchange    ServerWebExchange 当前请求交换对象
     * @param start       Instant 请求开始时间
     * @param requestBody String 请求体
     * @param errorContent String 错误内容
     */
    private void persistAsync(Long userId, ServerWebExchange exchange, Instant start, String requestBody, String errorContent) {
        HttpStatusCode status = exchange.getResponse().getStatusCode();
        int code = status != null ? status.value() : 0;
        ApiAccessLog accessLog = new ApiAccessLog();
        accessLog.setHttpMethod(exchange.getRequest().getMethod() == null ? "" : exchange.getRequest().getMethod().name());
        accessLog.setRequestPath(sanitizedUrl(exchange));
        accessLog.setClientIp(clientAddressResolver.resolve(exchange.getRequest()));
        accessLog.setUserId(userId);
        accessLog.setStatusCode(code);
        accessLog.setSuccess(code > 0 && code < 400);
        accessLog.setHasError(code == 0 || code >= 400);
        accessLog.setErrorContent(errorContent);
        accessLog.setRequestBody(requestBody);
        accessLog.setDurationMs((int) Duration.between(start, Instant.now()).toMillis());
        apiAccessLogRepository.insert(accessLog)
                .subscribeOn(Schedulers.boundedElastic())
                .subscribe(id -> {}, err -> log.error("持久化接口访问日志失败 path={}", accessLog.getRequestPath(), err));
    }

    /**
     * 判断是否为 multipart 请求。
     *
     * @param mediaType MediaType 内容类型
     * @return boolean 是否为 multipart
     */
    private boolean isMultipart(MediaType mediaType) {
        return mediaType != null && MediaType.MULTIPART_FORM_DATA.isCompatibleWith(mediaType);
    }

    /**
     * 判断 HTTP 方法是否无请求体。
     *
     * @param method HttpMethod HTTP 方法
     * @return boolean 是否无请求体
     */
    private boolean isMethodWithoutBody(HttpMethod method) {
        return method == HttpMethod.GET || method == HttpMethod.HEAD || method == HttpMethod.OPTIONS || method == HttpMethod.DELETE;
    }

    /**
     * 对请求 URL 中的敏感查询参数进行脱敏。
     *
     * @param exchange ServerWebExchange 当前请求交换对象
     * @return String 脱敏后的请求 URL
     */
    private String sanitizedUrl(ServerWebExchange exchange) {
        return LogSanitizer.sanitizeUrl(exchange.getRequest().getURI());
    }

    /**
     * 对 JSON 请求正文中的敏感字段进行脱敏。
     *
     * @param body        String 原始请求正文
     * @param contentType MediaType 请求内容类型
     * @return String 脱敏后的请求正文
     */
    private String sanitizeBody(String body, MediaType contentType) {
        return LogSanitizer.sanitizeBody(body, contentType);
    }
}
