package com.novanovastudio.security;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.controller.HealthController;
import com.novanovastudio.repository.UserRepository;
import java.net.URI;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 验证健康检查公开访问及业务接口的登录边界。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-31 19:00
 */
class TokenAuthenticationWebFilterTest {

    /**
     * 未登录的健康检查必须能够到达控制器，供部署探针检测服务状态。
     */
    @Test
    void shouldAllowHealthCheckWithoutToken() {
        UserRepository repository = Mockito.mock(UserRepository.class);
        TokenAuthenticationWebFilter filter = new TokenAuthenticationWebFilter(new TokenService(new NovanovaProperties()), repository);
        WebTestClient.bindToController(new HealthController()).webFilter(filter).build()
                .get().uri("/api/v1/health").exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.code").isEqualTo(0).jsonPath("$.data").isEqualTo("ok");
        Mockito.verifyNoInteractions(repository);
    }

    /**
     * 健康检查的子路径及普通业务接口仍须登录，不能因公开规则扩大而放行。
     */
    @Test
    void shouldRejectProtectedPathsWithoutToken() {
        UserRepository repository = Mockito.mock(UserRepository.class);
        TokenAuthenticationWebFilter filter = new TokenAuthenticationWebFilter(new TokenService(new NovanovaProperties()), repository);
        for (String path : java.util.List.of("/api/v1/health/private", "/api/v1/auth/userInfo")) {
            MockServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.get(path));
            AtomicInteger calls = new AtomicInteger();
            filter.filter(exchange, request -> Mono.fromRunnable(calls::incrementAndGet)).block();
            Assertions.assertEquals(HttpStatus.UNAUTHORIZED, exchange.getResponse().getStatusCode());
            Assertions.assertEquals(ErrorCode.TOKEN_INVALID, JSON.parseObject(exchange.getResponse().getBodyAsString().block()).getIntValue("code"));
            Assertions.assertEquals(0, calls.get());
        }
        Mockito.verifyNoInteractions(repository);
    }

    /**
     * URL 编码、矩阵参数、重复斜杠及路径穿越变体在未登录时必须被拦截为 401，不得绕过认证。
     */
    @Test
    void shouldRejectEncodedMatrixDoubleSlashAndTraversalPathsWithoutToken() {
        UserRepository repository = Mockito.mock(UserRepository.class);
        TokenAuthenticationWebFilter filter = new TokenAuthenticationWebFilter(new TokenService(new NovanovaProperties()), repository);
        for (String rawUri : java.util.List.of(
                "/%61pi/v1/prompt/listPrompts",
                "/api;x=1/v1/prompt/listPrompts",
                "/%61pi;foo=bar/v1/auth/userInfo",
                "//api/v1/auth/userInfo",
                "/api/v1/auth/oauth/../../config/objectStorage/listObjectStorages",
                "/api/v1/auth/oauth/..%2f..%2fconfig/objectStorage/listObjectStorages")) {
            MockServerWebExchange exchange = MockServerWebExchange.from(
                    MockServerHttpRequest.method(HttpMethod.GET, URI.create("http://localhost" + rawUri)));
            AtomicInteger calls = new AtomicInteger();
            filter.filter(exchange, request -> Mono.fromRunnable(calls::incrementAndGet)).block();
            Assertions.assertEquals(HttpStatus.UNAUTHORIZED, exchange.getResponse().getStatusCode(), "Expected 401 for " + rawUri);
            Assertions.assertEquals(ErrorCode.TOKEN_INVALID, JSON.parseObject(exchange.getResponse().getBodyAsString().block()).getIntValue("code"));
            Assertions.assertEquals(0, calls.get(), "Filter chain should not execute for " + rawUri);
        }
        Mockito.verifyNoInteractions(repository);
    }

    /**
     * 端到端验证 /%61pi/v1/... 无法穿过 TokenAuthenticationWebFilter 命中受保护控制器。
     */
    @Test
    void shouldBlockEncodedApiBypassBeforeProtectedController() {
        UserRepository repository = Mockito.mock(UserRepository.class);
        TokenAuthenticationWebFilter filter = new TokenAuthenticationWebFilter(new TokenService(new NovanovaProperties()), repository);
        AtomicInteger controllerCalls = new AtomicInteger();
        ProtectedTestController controller = new ProtectedTestController(controllerCalls);
        WebTestClient.bindToController(controller).webFilter(filter).build()
                .get().uri(URI.create("/%61pi/v1/testProtected")).exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.code").isEqualTo(ErrorCode.TOKEN_INVALID);
        Assertions.assertEquals(0, controllerCalls.get());
        Mockito.verifyNoInteractions(repository);
    }

    @RestController
    @RequestMapping("/api/v1/testProtected")
    static class ProtectedTestController {
        private final AtomicInteger calls;

        ProtectedTestController(AtomicInteger calls) {
            this.calls = calls;
        }

        @GetMapping
        Mono<String> get() {
            calls.incrementAndGet();
            return Mono.just("secret");
        }
    }
}
