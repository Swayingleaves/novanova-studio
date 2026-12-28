/**
 * @title        AgentEventEmitter.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  支持Redis跨实例转发的Agent SSE事件发射器
 * @createTime   2026-06-27 10:00:00
 */
package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.agent.dto.AgentEvent;
import jakarta.annotation.PostConstruct;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.listener.PatternTopic;
import org.springframework.data.redis.listener.ReactiveRedisMessageListenerContainer;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;

/**
 * Agent SSE事件发射器。事件先写入Redis Pub/Sub，再由每个服务实例转发给本地SSE订阅。
 */
@Component
@Slf4j
public class AgentEventEmitter {

    /** 主Agent事件Redis通道前缀 */
    private static final String EVENT_CHANNEL_PREFIX = "novanova:creation-agent:event:";

    /** Agent执行活动服务 */
    private final AgentActivityService activityService;

    /** Redis模板，测试构造器中允许为空 */
    private final ReactiveStringRedisTemplate redisTemplate;

    /** Redis消息监听容器，测试构造器中允许为空 */
    private final ReactiveRedisMessageListenerContainer listenerContainer;

    /** 按持久化会话解析事件归属，不能使用发射线程的当前空间。 */
    private final org.springframework.r2dbc.core.DatabaseClient databaseClient;

    /** 当前实例的用户事件流 */
    private final ConcurrentHashMap<String, UserEventSink> userSinks = new ConcurrentHashMap<>();

    /** 运行中会话对应的主Agent请求ID */
    private final ConcurrentHashMap<String, String> requestIdsBySession = new ConcurrentHashMap<>();

    /** 会话所属团队空间缓存，避免逐字流式推送时每个分片并发查库导致乱序 */
    private final ConcurrentHashMap<String, Mono<Long>> sessionTeamIdCache = new ConcurrentHashMap<>();

    /**
     * 创建生产环境事件发射器。
     *
     * @param activityService AgentActivityService 执行活动服务
     * @param redisTemplate ReactiveStringRedisTemplate Redis模板
     * @param listenerContainer ReactiveRedisMessageListenerContainer Redis消息监听容器
     */
    @Autowired
    public AgentEventEmitter(AgentActivityService activityService, ReactiveStringRedisTemplate redisTemplate,
                             ReactiveRedisMessageListenerContainer listenerContainer, org.springframework.r2dbc.core.DatabaseClient databaseClient) {
        this.activityService = activityService;
        this.redisTemplate = redisTemplate;
        this.listenerContainer = listenerContainer;
        this.databaseClient = databaseClient;
    }

    /**
     * 创建测试用本地事件发射器。
     *
     * @param activityService AgentActivityService 执行活动服务
     */
    protected AgentEventEmitter(AgentActivityService activityService) {
        this.activityService = activityService;
        this.redisTemplate = null;
        this.listenerContainer = null;
        this.databaseClient = null;
    }

    /**
     * 初始化Redis事件订阅。
     */
    @PostConstruct
    public void subscribeRedisEvents() {
        if (listenerContainer == null) {
            return;
        }
        listenerContainer.receive(new PatternTopic(EVENT_CHANNEL_PREFIX + "*"))
                .flatMap(message -> {
                    String userId = message.getChannel().substring(EVENT_CHANNEL_PREFIX.length());
                    if (userId == null) {
                        return Mono.empty();
                    }
                    try {
                        deliver(userId, JSON.parseObject(message.getMessage(), AgentEvent.class));
                    } catch (Exception exception) {
                        log.error("解析主Agent Redis事件失败: channel={}", message.getChannel(), exception);
                    }
                    return Mono.empty();
                })
                .onErrorContinue((throwable, ignored) -> log.error("订阅主Agent Redis事件失败", throwable))
                .subscribe();
    }

    /**
     * 订阅指定用户事件流。
     *
     * @param userId Long 用户ID
     * @return Flux<AgentEvent> 事件流
     */
    public Flux<AgentEvent> subscribe(Long userId) {
        return Flux.deferContextual(context -> subscribeSpace(com.novanovastudio.security.TeamScope.from(context).teamId() + ":" + userId));
    }

    /**
     * 订阅唯一用户及空间的事件流。
     * @param userId 用户和空间组合键
     * @return 隔离事件流
     */
    private Flux<AgentEvent> subscribeSpace(String userId) {
        UserEventSink sink = userSinks.computeIfAbsent(userId,
                ignored -> new UserEventSink(Sinks.many().multicast().onBackpressureBuffer(256, false), new AtomicInteger()));
        return sink.sink().asFlux()
                .doOnSubscribe(subscription -> sink.subscriberCount().incrementAndGet())
                .doFinally(signal -> {
                    int subscribers = sink.subscriberCount().decrementAndGet();
                    if (subscribers <= 0) {
                        userSinks.computeIfPresent(userId, (ignored, current) -> current == sink ? null : current);
                    }
                });
    }

    /**
     * 推送事件给指定用户。
     *
     * @param userId Long 用户ID
     * @param event AgentEvent 事件
     */
    public void emit(Long userId, AgentEvent event) {
        AgentEvent enriched = enrichRequestId(event);
        if (redisTemplate == null) {
            deliver("0:" + userId, enriched);
            return;
        }
        resolveSessionTeamId(userId, enriched.sessionId())
                .flatMap(teamId -> redisTemplate.convertAndSend(EVENT_CHANNEL_PREFIX + teamId + ":" + userId, JSON.toJSONString(enriched)))
                .subscribe(
                        ignored -> {
                        },
                        exception -> log.error("发布主Agent Redis事件失败: userId={}", userId, exception)
                );
    }

    /**
     * 查询并缓存会话归属的团队空间 ID，避免流式逐字推送时高频查库引起乱序。
     *
     * @param userId    Long 用户ID
     * @param sessionId String 会话ID
     * @return Mono<Long> 团队空间ID
     */
    private Mono<Long> resolveSessionTeamId(Long userId, String sessionId) {
        if (sessionId == null) {
            return Mono.empty();
        }
        String cacheKey = userId + ":" + sessionId;
        if (sessionTeamIdCache.size() > 2048) {
            sessionTeamIdCache.clear();
        }
        return sessionTeamIdCache.computeIfAbsent(cacheKey, ignored ->
                databaseClient.sql("SELECT team_id FROM agent_session WHERE id = :session AND user_id = :user")
                        .bind("session", sessionId)
                        .bind("user", userId)
                        .map((row, metadata) -> row.get("team_id", Long.class))
                        .one()
                        .contextWrite(context -> context.put(com.novanovastudio.security.TeamScope.SYSTEM_KEY, true))
                        .doOnError(err -> sessionTeamIdCache.remove(cacheKey))
                        .cache());
    }

    /**
     * 推送事件给指定用户，调用方已知团队空间时跳过归属查询。
     * <p>逐字流式会高频发事件，这条路径不再每条事件查一次库。</p>
     *
     * @param userId Long 用户ID
     * @param teamId Long 团队空间ID
     * @param event AgentEvent 事件
     */
    public void emit(Long userId, Long teamId, AgentEvent event) {
        AgentEvent enriched = enrichRequestId(event);
        if (redisTemplate == null) {
            deliver("0:" + userId, enriched);
            return;
        }
        redisTemplate.convertAndSend(EVENT_CHANNEL_PREFIX + teamId + ":" + userId, JSON.toJSONString(enriched))
                .subscribe(
                        ignored -> {
                        },
                        exception -> log.error("发布主Agent Redis事件失败: userId={}", userId, exception)
                );
    }

    /**
     * 绑定正在执行的会话和本次主Agent请求。
     *
     * @param sessionId String Agent会话ID
     * @param requestId String 主Agent请求ID
     */
    public void bindRequest(String sessionId, String requestId) {
        if (sessionId != null && requestId != null) {
            requestIdsBySession.put(sessionId, requestId);
        }
    }

    /**
     * 解绑已结束请求。
     *
     * @param sessionId String Agent会话ID
     * @param requestId String 主Agent请求ID
     */
    public void unbindRequest(String sessionId, String requestId) {
        if (sessionId != null && requestId != null) {
            requestIdsBySession.remove(sessionId, requestId);
        }
    }

    /**
     * 判断请求是否仍绑定为当前实例该会话的运行主Agent。
     *
     * @param sessionId String Agent会话ID
     * @param requestId String 主Agent请求ID
     * @return boolean 是否匹配
     */
    public boolean matchesBoundRequest(String sessionId, String requestId) {
        return sessionId != null && requestId != null && requestId.equals(requestIdsBySession.get(sessionId));
    }

    /**
     * 保存指定生成轮次的最新执行活动。
     *
     * @param userId Long 当前用户ID
     * @param sessionId String Agent会话ID
     * @param roundId String 生成轮次ID
     * @return Mono<Void> 保存结果
     */
    public Mono<Void> persistRoundActivities(Long userId, String sessionId, String roundId) {
        return activityService.persistRoundActivities(userId, sessionId, roundId);
    }

    /**
     * 保存指定生成轮次的最新执行活动，并在保存快照时强制收尾残留的执行中活动。
     *
     * @param userId Long 当前用户ID
     * @param sessionId String Agent会话ID
     * @param roundId String 生成轮次ID
     * @param terminalStatus String 轮次终态
     * @return Mono<Void> 保存结果
     */
    public Mono<Void> persistRoundActivities(Long userId, String sessionId, String roundId, String terminalStatus) {
        return activityService.persistRoundActivities(userId, sessionId, roundId, terminalStatus);
    }

    /**
     * 清理用户连接。
     *
     * @param userId Long 用户ID
     */
    public void remove(Long userId) {
        UserEventSink userEventSink = userSinks.remove("0:" + userId);
        if (userEventSink != null) {
            userEventSink.sink().tryEmitComplete();
        }
    }

    /**
     * 向当前实例的SSE连接分发Redis事件。
     *
     * @param userId Long 用户ID
     * @param event AgentEvent 事件
     */
    private void deliver(String userId, AgentEvent event) {
        if (event == null) {
            return;
        }
        boolean isComicDramaOp = event.type() != null && event.type().startsWith("comic-drama-op-");
        if (!isComicDramaOp) {
            activityService.record(event);
        }
        UserEventSink userEventSink = userSinks.get(userId);
        if (userEventSink != null) {
            userEventSink.sink().tryEmitNext(event);
        }
        if (!isComicDramaOp
                && ("task-complete".equals(event.type()) || "canceled".equals(event.type()) || "error".equals(event.type()))) {
            activityService.clear(event.sessionId());
        }
    }

    /**
     * 为当前运行会话补齐请求ID；漫剧异步操作事件独立于对话回合，不注入对话 requestId。
     *
     * @param event AgentEvent 原始事件
     * @return AgentEvent 带请求ID的事件
     */
    private AgentEvent enrichRequestId(AgentEvent event) {
        if (event == null || event.requestId() != null || event.sessionId() == null) {
            return event;
        }
        if (event.type() != null && event.type().startsWith("comic-drama-op-")) {
            return event;
        }
        String requestId = requestIdsBySession.get(event.sessionId());
        return requestId == null ? event : event.withRequestId(requestId);
    }

    /**
     * 本地用户事件流及订阅数量。
     *
     * @param sink Sinks.Many<AgentEvent> 事件流
     * @param subscriberCount AtomicInteger 订阅数量
     */
    private record UserEventSink(Sinks.Many<AgentEvent> sink, AtomicInteger subscriberCount) {
    }
}
