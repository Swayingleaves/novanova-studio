package com.novanovastudio.agent;

import io.agentscope.core.agent.Agent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.event.TextBlockDeltaEvent;
import io.agentscope.core.event.TextBlockEndEvent;
import io.agentscope.core.event.TextBlockStartEvent;
import io.agentscope.core.event.ToolCallStartEvent;
import io.agentscope.core.middleware.AgentInput;
import io.agentscope.core.middleware.MiddlewareBase;
import java.util.function.BiConsumer;
import java.util.function.Function;
import lombok.extern.slf4j.Slf4j;
import reactor.core.publisher.Flux;
import reactor.core.publisher.SignalType;

/**
 * 分镜 Agent 旁路流式观测中间件。
 * <p>
 * 仅在 RuntimeContext 中显式挂载了 {@link StoryboardStreamContext} 时才转发生成文本增量与提交状态；
 * 未挂载时直接透传事件流，对既有同步调用零影响。内部缓冲区使用独立锁保护，并在旁路回调外隔离异常。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 00:30
 */
@Slf4j
public class StoryboardStreamMiddleware implements MiddlewareBase {

    /** 生成文本增量触发推送的字符阈值。 */
    private static final int TEXT_FLUSH_CHARS = 12;

    /** 任意流触发推送的最大等待间隔（60ms），避免低速输出时界面长时间停滞。 */
    private static final long FLUSH_INTERVAL_NANOS = 60_000_000L;

    /**
     * 旁路观察分镜 Agent 事件流，并按节流阈值转发生成文本及工具调用状态。
     *
     * @param agent Agent 当前分镜 Agent 实例
     * @param runtimeContext RuntimeContext 当前调用上下文
     * @param input AgentInput 当前 Agent 输入
     * @param next Function 后续中间件或 Agent 核心逻辑
     * @return 原始 AgentScope 事件流
     */
    @Override
    public Flux<io.agentscope.core.event.AgentEvent> onAgent(
            Agent agent,
            RuntimeContext runtimeContext,
            AgentInput input,
            Function<AgentInput, Flux<io.agentscope.core.event.AgentEvent>> next) {
        StoryboardStreamContext context = runtimeContext == null
                ? null : runtimeContext.get(StoryboardStreamContext.class);
        if (context == null || context.onDelta() == null) {
            return next.apply(input);
        }
        final Object lock = new Object();
        final StringBuilder textBuf = new StringBuilder();
        final long[] lastTextEmitAt = {0L};
        return next.apply(input).doOnNext(event -> {
            if (event instanceof TextBlockStartEvent) {
                safeEmit(context, drain(lock, textBuf, lastTextEmitAt, TEXT_FLUSH_CHARS, true), "text");
            } else if (event instanceof TextBlockDeltaEvent delta) {
                if (delta.getDelta() != null && !delta.getDelta().isEmpty()) {
                    String chunk = appendAndDrain(lock, textBuf, lastTextEmitAt, delta.getDelta(), TEXT_FLUSH_CHARS);
                    safeEmit(context, chunk, "text");
                }
            } else if (event instanceof TextBlockEndEvent) {
                safeEmit(context, drain(lock, textBuf, lastTextEmitAt, TEXT_FLUSH_CHARS, true), "text");
            } else if (event instanceof ToolCallStartEvent) {
                safeEmit(context, drain(lock, textBuf, lastTextEmitAt, TEXT_FLUSH_CHARS, true), "text");
                safeEmit(context, "正在提交结构化结果…", "status");
            }
        }).doFinally(signal -> {
            // 仅正常完成时刷出尾缓冲；取消或异常时避免跨线程推送残片。
            if (signal == SignalType.ON_COMPLETE) {
                safeEmit(context, drain(lock, textBuf, lastTextEmitAt, TEXT_FLUSH_CHARS, true), "text");
            }
        });
    }

    /** 线程安全追加文本并在达到阈值时取出待推送分片。 */
    private String appendAndDrain(Object lock, StringBuilder buffer, long[] lastEmitAt, String delta, int minChars) {
        synchronized (lock) {
            buffer.append(delta);
            return drainLocked(buffer, lastEmitAt, minChars, false);
        }
    }

    /** 线程安全取出缓冲区待推送分片。 */
    private String drain(Object lock, StringBuilder buffer, long[] lastEmitAt, int minChars, boolean force) {
        synchronized (lock) {
            return drainLocked(buffer, lastEmitAt, minChars, force);
        }
    }

    private String drainLocked(StringBuilder buffer, long[] lastEmitAt, int minChars, boolean force) {
        if (buffer.isEmpty()) {
            return null;
        }
        long now = System.nanoTime();
        if (!force && buffer.length() < minChars && now - lastEmitAt[0] < FLUSH_INTERVAL_NANOS) {
            return null;
        }
        String chunk = buffer.toString();
        buffer.setLength(0);
        lastEmitAt[0] = now;
        return chunk;
    }

    /** 隔离旁路回调异常，确保流式观测故障不会打断主分镜 Agent 流程。 */
    private void safeEmit(StoryboardStreamContext context, String chunk, String kind) {
        if (chunk == null || chunk.isEmpty()) {
            return;
        }
        try {
            context.onDelta().accept(kind, chunk);
        } catch (RuntimeException ex) {
            log.warn("分镜流式旁路回调异常（已忽略）: kind={}, reason={}", kind, ex.getMessage());
        }
    }

    /**
     * 分镜 Agent 流式旁路观测上下文。
     *
     * @param onDelta 回调参数为 (streamKind, delta)，streamKind 取 text 或 status
     */
    public record StoryboardStreamContext(BiConsumer<String, String> onDelta) {
    }
}
