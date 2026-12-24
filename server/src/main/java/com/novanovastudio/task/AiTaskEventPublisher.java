package com.novanovastudio.task;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.security.TeamScope;
import jakarta.annotation.PostConstruct;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.listener.PatternTopic;
import org.springframework.data.redis.listener.ReactiveRedisMessageListenerContainer;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;

/**
 * @title        AiTaskEventPublisher.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式AI任务事件发布器
 * @createTime   2026-06-24 18:40:00
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class AiTaskEventPublisher {

    /** 任务事件Redis通道前缀 */
    private static final String EVENT_CHANNEL_PREFIX = "novanova:ai-task:event:";

    /** 任务取消Redis键前缀 */
    private static final String CANCEL_KEY_PREFIX = "novanova:ai-task:cancel:";

    /** Redis模板 */
    private final ReactiveStringRedisTemplate redisTemplate;

    /** Redis消息监听容器 */
    private final ReactiveRedisMessageListenerContainer listenerContainer;

    /** 本地用户事件流 */
    private final Map<String, UserEventSink> userSinks = new ConcurrentHashMap<>();

    /** 本地任务事件流 */
    private final Map<String, UserEventSink> taskSinks = new ConcurrentHashMap<>();

    /**
     * 初始化Redis事件订阅
     */
    @PostConstruct
    public void subscribeRedisEvents() {
        // 订阅所有用户AI任务事件，并转发到本实例的用户事件流和按任务等待的事件流。
        listenerContainer.receive(new PatternTopic(EVENT_CHANNEL_PREFIX + "*"))
                .flatMap(message -> {
                    String channel = message.getChannel();
                    String payload = message.getMessage();
                    String userId = channel.substring(EVENT_CHANNEL_PREFIX.length());
                    if (userId == null) {
                        return Mono.empty();
                    }
                    try {
                        AiTaskDtos.AiTaskEvent event = JSON.parseObject(payload, AiTaskDtos.AiTaskEvent.class);
                        UserEventSink sink = userSinks.get(userId);
                        if (sink != null) {
                            sink.sink().tryEmitNext(event);
                        }
                        String taskId = event.task() == null ? null : event.task().id();
                        if (taskId != null) {
                            UserEventSink taskSink = taskSinks.get(taskId);
                            if (taskSink != null) {
                                taskSink.sink().tryEmitNext(event);
                            }
                        }
                    } catch (Exception exception) {
                        log.error("解析AI任务Redis事件失败: channel={}", channel, exception);
                    }
                    return Mono.empty();
                })
                .onErrorContinue((throwable, ignored) -> log.error("订阅AI任务Redis事件失败", throwable))
                .subscribe();
    }

    /**
     * 订阅指定用户任务事件
     *
     * @param userId Long 用户ID
     * @return Flux<AiTaskEvent> 事件流
     */
    public Flux<AiTaskDtos.AiTaskEvent> subscribe(Long userId) {
        return Flux.deferContextual(context -> subscribeInTeam(TeamScope.from(context).teamId() + ":" + userId));
    }

    /**
     * 订阅用户在唯一团队的事件。
     * @param userId 团队与用户组合键
     * @return 隔离事件流
     */
    private Flux<AiTaskDtos.AiTaskEvent> subscribeInTeam(String userId) {
        // 原子完成事件流创建/复用与订阅计数，避免与最后一个订阅的回收逻辑竞态导致挂到孤立sink。
        return Flux.defer(() -> {
            UserEventSink sink = userSinks.compute(userId, (ignored, current) -> {
                UserEventSink target = current != null ? current
                        : new UserEventSink(Sinks.many().multicast().directBestEffort(), new AtomicInteger());
                target.subscriberCount().incrementAndGet();
                return target;
            });
            log.info("订阅AI任务事件: userId={}, subscribers={}", userId, sink.subscriberCount().get());
            return Flux.concat(
                    Mono.just(new AiTaskDtos.AiTaskEvent("ping", null)),
                    sink.sink().asFlux()
            ).doFinally(signalType -> {
                // 在同一原子回调内递减并回收，仅当计数归零时移除当前实例。
                userSinks.computeIfPresent(userId, (ignored, current) -> {
                    if (current != sink) {
                        return current;
                    }
                    int subscribers = current.subscriberCount().decrementAndGet();
                    log.info("结束订阅AI任务事件: userId={}, signal={}, subscribers={}", userId, signalType, Math.max(subscribers, 0));
                    return subscribers <= 0 ? null : current;
                });
            });
        });
    }

    /**
     * 发布任务事件
     *
     * @param userId Long 用户ID
     * @param event AiTaskEvent 任务事件
     * @return Mono<Void> 发布结果
     */
    public Mono<Void> publish(Long userId, AiTaskDtos.AiTaskEvent event) {
        // 只发布到Redis Pub/Sub，再由统一订阅链路转发到本地用户事件流和按任务等待的事件流，避免同实例重复推送。
        log.debug("发布AI任务事件: userId={}, event={}", userId, JSON.toJSONString(event));
        String payload = JSON.toJSONString(event);
        return Mono.deferContextual(context -> redisTemplate.convertAndSend(EVENT_CHANNEL_PREFIX + TeamScope.from(context).teamId() + ":" + userId, payload))
                .doOnError(exception -> log.error("发布AI任务Redis事件失败: userId={}", userId, exception))
                .onErrorResume(exception -> Mono.empty())
                .then();
    }

    /**
     * 订阅指定任务的事件流，供服务端等待链路在任务状态变化时立即响应。
     *
     * @param taskId String 任务ID
     * @return Flux<AiTaskEvent> 任务事件流
     */
    public Flux<AiTaskDtos.AiTaskEvent> watchTask(String taskId) {
        if (taskId == null || taskId.isBlank()) {
            return Flux.empty();
        }
        return Flux.defer(() -> {
            UserEventSink sink = taskSinks.compute(taskId, (ignored, current) -> {
                UserEventSink target = current != null ? current
                        : new UserEventSink(Sinks.many().multicast().directBestEffort(), new AtomicInteger());
                target.subscriberCount().incrementAndGet();
                return target;
            });
            return Flux.concat(
                            Mono.just(new AiTaskDtos.AiTaskEvent("ping", null)),
                            sink.sink().asFlux())
                    .doFinally(signal -> taskSinks.computeIfPresent(taskId, (ignored, current) -> {
                        if (current != sink) {
                            return current;
                        }
                        int subscribers = current.subscriberCount().decrementAndGet();
                        log.debug("结束订阅AI任务事件: taskId={}, signal={}", taskId, signal);
                        return subscribers <= 0 ? null : current;
                    }));
        });
    }

    /**
     * 标记任务取消请求
     *
     * @param taskId String 任务ID
     * @return Mono<Void> 标记结果
     */
    public Mono<Void> markCancelRequested(String taskId) {
        // 取消标记只保留短TTL，避免Redis长期堆积历史任务键。
        return redisTemplate.opsForValue().set(CANCEL_KEY_PREFIX + taskId, "1", Duration.ofHours(2)).then();
    }

    /**
     * 判断任务是否请求取消
     *
     * @param taskId String 任务ID
     * @return Mono<Boolean> 是否请求取消
     */
    public Mono<Boolean> isCancelRequested(String taskId) {
        // 异步执行线程通过该键判断是否应提前停止。
        return redisTemplate.hasKey(CANCEL_KEY_PREFIX + taskId).defaultIfEmpty(false);
    }

    /**
     * 用户事件流包装
     *
     * @param sink Sinks.Many<AiTaskEvent> 事件流
     * @param subscriberCount AtomicInteger 订阅数量
     */
    private record UserEventSink(Sinks.Many<AiTaskDtos.AiTaskEvent> sink, AtomicInteger subscriberCount) {
    }
}
