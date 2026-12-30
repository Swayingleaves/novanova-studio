package com.novanovastudio.agent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.event.TextBlockDeltaEvent;
import io.agentscope.core.event.ThinkingBlockDeltaEvent;
import io.agentscope.core.event.ToolCallStartEvent;
import io.agentscope.core.middleware.AgentInput;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;

/**
 * {@link StoryboardStreamMiddleware} 旁路流式转发与无上下文透传单元测试。
 */
class StoryboardStreamMiddlewareTest {

    @Test
    void shouldPassThroughWhenNoStreamContextAttached() {
        StoryboardStreamMiddleware middleware = new StoryboardStreamMiddleware();
        RuntimeContext ctx = RuntimeContext.builder().sessionId("s1").userId("1").build();
        ThinkingBlockDeltaEvent event = mock(ThinkingBlockDeltaEvent.class);

        List<io.agentscope.core.event.AgentEvent> result = middleware
                .onAgent(null, ctx, mock(AgentInput.class), ignored -> Flux.just(event))
                .collectList()
                .block();

        assertEquals(1, result.size());
    }

    @Test
    void shouldSkipThinkingAndForwardTextAndToolCallStatusDeltas() {
        StoryboardStreamMiddleware middleware = new StoryboardStreamMiddleware();
        List<String> captured = new ArrayList<>();
        RuntimeContext ctx = RuntimeContext.builder()
                .sessionId("s1")
                .userId("1")
                .put(StoryboardStreamMiddleware.StoryboardStreamContext.class,
                        new StoryboardStreamMiddleware.StoryboardStreamContext(
                                (kind, delta) -> captured.add(kind + ":" + delta)))
                .build();

        ThinkingBlockDeltaEvent thinking = mock(ThinkingBlockDeltaEvent.class);
        when(thinking.getDelta()).thenReturn("分析当前场次的景别切换节奏");
        TextBlockDeltaEvent text = mock(TextBlockDeltaEvent.class);
        when(text.getDelta()).thenReturn("{\"shots\":[{\"shotNumber\":1}]}");
        ToolCallStartEvent toolStart = mock(ToolCallStartEvent.class);

        middleware.onAgent(null, ctx, mock(AgentInput.class),
                        ignored -> Flux.just(thinking, text, toolStart))
                .collectList()
                .block();

        assertTrue(captured.stream().noneMatch(item -> item.startsWith("thinking:")));
        assertTrue(captured.stream().anyMatch(item -> item.startsWith("text:{\"shots\"")));
        assertTrue(captured.stream().anyMatch(item -> item.equals("status:正在提交结构化结果…")));
    }
}
