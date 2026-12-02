package com.novanovastudio.service;

import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/**
 * 实时在线用户统计服务，基于 Redis 有序集合记录已登录用户的最近活跃时间。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-30 22:08
 */
@Service
@Slf4j
public class OnlineUserService {

    /** Redis 在线用户有序集合键，成员为 userId，分值为最近活跃毫秒时间戳 */
    static final String ONLINE_USERS_KEY = "novanova:online:users";

    /** 在线判定窗口：最近 5 分钟内有活跃请求或心跳的用户视为在线 */
    static final Duration ONLINE_WINDOW = Duration.ofMinutes(5);

    /** 本地写入节流间隔：同一用户 30 秒内不重复写 Redis，降低高频请求开销 */
    static final Duration RECORD_THROTTLE = Duration.ofSeconds(30);

    /** 本地节流表最大容量保护，超出时清理过期项避免内存增长 */
    private static final int MAX_LOCAL_CACHE_SIZE = 10_000;

    /** 响应式字符串 Redis 模板 */
    private final ReactiveStringRedisTemplate redisTemplate;

    /** 时钟（便于单元测试控制时间） */
    private final Clock clock;

    /** 本地节流缓存：userId -> 最近一次写入 Redis 的毫秒时间戳 */
    private final ConcurrentHashMap<Long, Long> lastRecordedAtByUserId = new ConcurrentHashMap<>();

    /**
     * 构造在线用户统计服务。
     *
     * @param redisTemplate ReactiveStringRedisTemplate 响应式 Redis 模板
     */
    @Autowired
    public OnlineUserService(ReactiveStringRedisTemplate redisTemplate) {
        this(redisTemplate, Clock.systemUTC());
    }

    /**
     * 构造带自定义时钟的在线用户统计服务（用于单元测试）。
     *
     * @param redisTemplate ReactiveStringRedisTemplate 响应式 Redis 模板
     * @param clock Clock 时钟
     */
    OnlineUserService(ReactiveStringRedisTemplate redisTemplate, Clock clock) {
        this.redisTemplate = redisTemplate;
        this.clock = clock;
    }

    /**
     * 记录已登录用户的最近活跃时间。
     * <p>
     * 采用本地节流，同一用户在节流窗口内仅写入一次 Redis；Redis 异常时仅记录日志，不影响业务请求。
     *
     * @param userId Long 用户 ID
     * @return Mono<Void> 完成信号
     */
    public Mono<Void> recordActivity(Long userId) {
        if (userId == null) {
            return Mono.empty();
        }
        long now = clock.millis();
        Long lastRecordedAt = lastRecordedAtByUserId.get(userId);
        if (lastRecordedAt != null && now - lastRecordedAt < RECORD_THROTTLE.toMillis()) {
            return Mono.empty();
        }
        if (lastRecordedAtByUserId.size() >= MAX_LOCAL_CACHE_SIZE) {
            long expireBefore = now - ONLINE_WINDOW.toMillis();
            lastRecordedAtByUserId.entrySet().removeIf(entry -> entry.getValue() < expireBefore);
        }
        lastRecordedAtByUserId.put(userId, now);
        return redisTemplate.opsForZSet()
                .add(ONLINE_USERS_KEY, String.valueOf(userId), now)
                .then()
                .onErrorResume(error -> {
                    lastRecordedAtByUserId.remove(userId, now);
                    log.warn("记录用户在线活跃状态失败: userId={}", userId, error);
                    return Mono.empty();
                });
    }

    /**
     * 标记用户主动下线（如退出登录时立即从在线集合移除）。
     *
     * @param userId Long 用户 ID
     * @return Mono<Void> 完成信号
     */
    public Mono<Void> markOffline(Long userId) {
        if (userId == null) {
            return Mono.empty();
        }
        lastRecordedAtByUserId.remove(userId);
        return redisTemplate.opsForZSet()
                .remove(ONLINE_USERS_KEY, String.valueOf(userId))
                .then()
                .onErrorResume(error -> {
                    log.warn("移除用户在线状态失败: userId={}", userId, error);
                    return Mono.empty();
                });
    }

    /**
     * 统计当前实时在线用户数。
     * <p>
     * 先清理超过在线窗口的过期记录，再统计窗口内仍活跃的去重用户数。
     *
     * @return Mono<Long> 实时在线用户数
     */
    public Mono<Long> countOnlineUsers() {
        long now = clock.millis();
        double minScore = now - ONLINE_WINDOW.toMillis();
        Range<Double> expiredRange = Range.leftUnbounded(Range.Bound.exclusive(minScore));
        Range<Double> activeRange = Range.rightUnbounded(Range.Bound.inclusive(minScore));
        return redisTemplate.opsForZSet()
                .removeRangeByScore(ONLINE_USERS_KEY, expiredRange)
                .then(redisTemplate.opsForZSet().count(ONLINE_USERS_KEY, activeRange))
                .defaultIfEmpty(0L)
                .onErrorResume(error -> {
                    log.error("查询实时在线人数失败", error);
                    return Mono.just(0L);
                });
    }
}
