package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.ReactiveZSetOperations;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 实时在线用户统计服务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-30 22:08
 */
class OnlineUserServiceTest {

    /**
     * 同一用户在节流窗口内多次活跃只应写入一次 Redis，超过节流窗口后再次写入。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldThrottleRepeatedActivityWritesWithinWindow() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        ReactiveZSetOperations<String, String> zSetOperations = mock(ReactiveZSetOperations.class);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(zSetOperations.add(eq(OnlineUserService.ONLINE_USERS_KEY), eq("42"), anyDouble())).thenReturn(Mono.just(true));

        AtomicLong nowMillis = new AtomicLong(1_700_000_000_000L);
        Clock mutableClock = new Clock() {
            @Override
            public ZoneOffset getZone() {
                return ZoneOffset.UTC;
            }

            @Override
            public Clock withZone(java.time.ZoneId zone) {
                return this;
            }

            @Override
            public Instant instant() {
                return Instant.ofEpochMilli(nowMillis.get());
            }
        };

        OnlineUserService service = new OnlineUserService(redisTemplate, mutableClock);

        StepVerifier.create(service.recordActivity(42L)).verifyComplete();
        nowMillis.addAndGet(10_000L);
        StepVerifier.create(service.recordActivity(42L)).verifyComplete();
        nowMillis.addAndGet(25_000L);
        StepVerifier.create(service.recordActivity(42L)).verifyComplete();

        verify(zSetOperations, times(2)).add(eq(OnlineUserService.ONLINE_USERS_KEY), eq("42"), anyDouble());
    }

    /**
     * 主动下线应从 Redis 移除用户并清理本地节流缓存。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldRemoveUserFromRedisAndResetThrottleOnOffline() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        ReactiveZSetOperations<String, String> zSetOperations = mock(ReactiveZSetOperations.class);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(zSetOperations.add(eq(OnlineUserService.ONLINE_USERS_KEY), eq("7"), anyDouble())).thenReturn(Mono.just(true));
        when(zSetOperations.remove(OnlineUserService.ONLINE_USERS_KEY, "7")).thenReturn(Mono.just(1L));

        Clock fixedClock = Clock.fixed(Instant.ofEpochMilli(1_700_000_000_000L), ZoneOffset.UTC);
        OnlineUserService service = new OnlineUserService(redisTemplate, fixedClock);

        StepVerifier.create(service.recordActivity(7L)).verifyComplete();
        StepVerifier.create(service.markOffline(7L)).verifyComplete();
        StepVerifier.create(service.recordActivity(7L)).verifyComplete();

        verify(zSetOperations, times(1)).remove(OnlineUserService.ONLINE_USERS_KEY, "7");
        verify(zSetOperations, times(2)).add(eq(OnlineUserService.ONLINE_USERS_KEY), eq("7"), anyDouble());
    }

    /**
     * 统计在线人数应先清理过期记录再返回窗口内数量。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldPruneExpiredAndCountActiveOnlineUsers() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        ReactiveZSetOperations<String, String> zSetOperations = mock(ReactiveZSetOperations.class);
        when(redisTemplate.opsForZSet()).thenReturn(zSetOperations);
        when(zSetOperations.removeRangeByScore(eq(OnlineUserService.ONLINE_USERS_KEY), any(Range.class))).thenReturn(Mono.just(2L));
        when(zSetOperations.count(eq(OnlineUserService.ONLINE_USERS_KEY), any(Range.class))).thenReturn(Mono.just(12L));

        Clock fixedClock = Clock.fixed(Instant.ofEpochMilli(1_700_000_000_000L), ZoneOffset.UTC);
        OnlineUserService service = new OnlineUserService(redisTemplate, fixedClock);

        StepVerifier.create(service.countOnlineUsers())
                .assertNext(count -> Assertions.assertEquals(12L, count))
                .verifyComplete();

        verify(zSetOperations, times(1)).removeRangeByScore(eq(OnlineUserService.ONLINE_USERS_KEY), any(Range.class));
        verify(zSetOperations, times(1)).count(eq(OnlineUserService.ONLINE_USERS_KEY), any(Range.class));
    }
}
