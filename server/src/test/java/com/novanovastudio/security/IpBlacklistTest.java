package com.novanovastudio.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.IpBlacklistDtos;
import com.novanovastudio.entity.IpBlacklistRule;
import com.novanovastudio.repository.IpBlacklistRepository;
import com.novanovastudio.service.IpBlacklistService;
import java.net.InetSocketAddress;
import java.time.OffsetDateTime;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        IpBlacklistTest.java
 * @description  IP 黑名单匹配、防误封校验与过滤器拦截单元测试
 * @createTime   2026-12-23
 */
class IpBlacklistTest {

    private IpBlacklistRepository repository;
    private IpBlacklistService service;
    private IpBlacklistWebFilter filter;

    @BeforeEach
    void setUp() {
        repository = mock(IpBlacklistRepository.class);
        service = new IpBlacklistService(repository);
        NovanovaProperties properties = new NovanovaProperties();
        ClientAddressResolver resolver = new ClientAddressResolver(properties);
        filter = new IpBlacklistWebFilter(resolver, service);
    }

    @Test
    void validatesIpAndCidrFormatsStrictly() {
        assertTrue(TrustedProxyMatcher.isValidIpOrCidr("198.65.44.61"));
        assertTrue(TrustedProxyMatcher.isValidIpOrCidr("198.65.44.0/24"));
        assertTrue(TrustedProxyMatcher.isValidIpOrCidr("2001:db8::1"));
        assertTrue(TrustedProxyMatcher.isValidIpOrCidr("2001:db8::/32"));
        assertTrue(TrustedProxyMatcher.isValidIpOrCidr("::1"));

        assertFalse(TrustedProxyMatcher.isValidIpOrCidr(""));
        assertFalse(TrustedProxyMatcher.isValidIpOrCidr("999.1.1.1"));
        assertFalse(TrustedProxyMatcher.isValidIpOrCidr("198.65.44.61/33"));
        assertFalse(TrustedProxyMatcher.isValidIpOrCidr("198.65.44"));
        assertFalse(TrustedProxyMatcher.isValidIpOrCidr(":::"));
        assertFalse(TrustedProxyMatcher.isValidIpOrCidr("1::2::3"));
        assertFalse(TrustedProxyMatcher.isValidIpOrCidr("example.com"));
    }

    @Test
    void matchesActiveRulesAndIgnoresExpiredOrDisabled() {
        OffsetDateTime future = OffsetDateTime.now().plusHours(1);
        OffsetDateTime past = OffsetDateTime.now().minusMinutes(5);
        when(repository.listActiveRules()).thenReturn(Flux.just(
                IpBlacklistRule.builder().id(1L).ipRule("198.65.44.61").enabled(true).expiresAt(null).build(),
                IpBlacklistRule.builder().id(2L).ipRule("203.0.113.0/24").enabled(true).expiresAt(future).build(),
                IpBlacklistRule.builder().id(3L).ipRule("192.0.2.10").enabled(true).expiresAt(past).build(),
                IpBlacklistRule.builder().id(4L).ipRule("192.0.2.20").enabled(false).expiresAt(null).build()
        ));

        service.refreshCache().block();

        assertTrue(service.isBlocked("198.65.44.61"));
        assertTrue(service.isBlocked("203.0.113.88"));
        assertFalse(service.isBlocked("192.0.2.10"));
        assertFalse(service.isBlocked("192.0.2.20"));
        assertFalse(service.isBlocked("8.8.8.8"));
    }

    @Test
    void preventsBlockingLoopbackOrOperatorIp() {
        assertThrows(BusinessException.class, () -> service.createRule(
                new IpBlacklistDtos.CreateIpBlacklistRuleRequest("127.0.0.1", true, null, "loopback"),
                1L,
                "8.8.8.8"
        ));
        assertThrows(BusinessException.class, () -> service.createRule(
                new IpBlacklistDtos.CreateIpBlacklistRuleRequest("::1", true, null, "loopback6"),
                1L,
                "8.8.8.8"
        ));
        assertThrows(BusinessException.class, () -> service.createRule(
                new IpBlacklistDtos.CreateIpBlacklistRuleRequest("0.0.0.0/0", true, null, "all"),
                1L,
                "8.8.8.8"
        ));
        assertThrows(BusinessException.class, () -> service.createRule(
                new IpBlacklistDtos.CreateIpBlacklistRuleRequest("10.20.30.0/24", true, null, "self-subnet"),
                1L,
                "10.20.30.40"
        ));
    }

    @Test
    void createsRuleAndRefreshesCache() {
        IpBlacklistRule saved = IpBlacklistRule.builder()
                .id(10L)
                .ipRule("198.65.44.61")
                .enabled(true)
                .remark("恶意扫描")
                .createdBy(1L)
                .build();
        when(repository.insert(any(IpBlacklistRule.class))).thenReturn(Mono.just(saved));
        when(repository.listActiveRules()).thenReturn(Flux.just(saved));

        IpBlacklistDtos.IpBlacklistRuleResponse response = service.createRule(
                new IpBlacklistDtos.CreateIpBlacklistRuleRequest("198.65.44.61", true, null, "恶意扫描"),
                1L,
                "8.8.8.8"
        ).block();

        assertEquals("198.65.44.61", response.ipRule());
        assertTrue(service.isBlocked("198.65.44.61"));
    }

    @Test
    void filterBlocksMatchedIpAndAllowsHealthAndOptions() {
        when(repository.listActiveRules()).thenReturn(Flux.just(
                IpBlacklistRule.builder().id(1L).ipRule("198.65.44.61").enabled(true).build()
        ));
        service.refreshCache().block();

        AtomicBoolean called = new AtomicBoolean(false);
        MockServerWebExchange blockedExchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/auth/login")
                        .remoteAddress(new InetSocketAddress("198.65.44.61", 12345))
                        .build()
        );
        filter.filter(blockedExchange, ex -> {
            called.set(true);
            return Mono.empty();
        }).block();
        assertFalse(called.get());
        assertEquals(HttpStatus.FORBIDDEN, blockedExchange.getResponse().getStatusCode());

        MockServerWebExchange healthExchange = MockServerWebExchange.from(
                MockServerHttpRequest.get("/api/v1/health")
                        .remoteAddress(new InetSocketAddress("198.65.44.61", 12345))
                        .build()
        );
        filter.filter(healthExchange, ex -> {
            called.set(true);
            return Mono.empty();
        }).block();
        assertTrue(called.get());

        called.set(false);
        MockServerWebExchange optionsExchange = MockServerWebExchange.from(
                MockServerHttpRequest.options("/api/v1/auth/login")
                        .remoteAddress(new InetSocketAddress("198.65.44.61", 12345))
                        .build()
        );
        filter.filter(optionsExchange, ex -> {
            called.set(true);
            return Mono.empty();
        }).block();
        assertTrue(called.get());
    }
}
