package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import com.novanovastudio.agent.AgentEventEmitter;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.dto.ComicDramaDtos;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/**
 * {@link ComicDramaOperationRegistry} 注册、流缓冲截断、取消与精简历史摘要单元测试。
 */
class ComicDramaOperationRegistryTest {

    @Test
    void shouldTrackProgressBoundStreamAndExcludeRawStreamsFromHistory() {
        AgentEventEmitter emitter = mock(AgentEventEmitter.class);
        ComicDramaOperationRegistry registry = new ComicDramaOperationRegistry(emitter);
        List<ComicDramaDtos.OperationItemSnapshot> initial = List.of(
                new ComicDramaDtos.OperationItemSnapshot("seg-0", "第1场", "预计约 3 镜", "pending", "排队中", "", "", "", 0L, BigDecimal.ZERO, 0L),
                new ComicDramaDtos.OperationItemSnapshot("seg-1", "第2场", "预计约 2 镜", "pending", "排队中", "", "", "", 0L, BigDecimal.ZERO, 0L));

        ComicDramaOperationRegistry.OperationHandle handle = registry.register(
                1L, "proj-1", "sess-1", "op-1", "splitShots", "正在拆分镜头", "gpt-6.2-sol", initial);

        assertEquals(1, registry.listActive(1L, "proj-1").size());
        assertEquals(0, registry.listActive(2L, "proj-1").size());

        handle.markItemRunning("seg-0", "拆分中");
        String longThinking = "思".repeat(ComicDramaOperationRegistry.MAX_STREAM_BUFFER_CHARS + 500);
        handle.appendStream("seg-0", "thinking", longThinking);
        handle.appendStream("seg-0", "text", "{\"shots\":[]}");
        handle.markItemDone("seg-0", "生成 3 镜", "已完成", new BigDecimal("0.025"), 5160L, 2400L);

        ComicDramaDtos.ActiveOperationSnapshot snap = handle.snapshot();
        assertEquals(1, snap.completedCount());
        assertEquals(ComicDramaOperationRegistry.MAX_STREAM_BUFFER_CHARS, snap.items().getFirst().streamThinking().length());
        assertEquals("{\"shots\":[]}", snap.items().getFirst().streamOutput());
        assertTrue(snap.summary().contains("1/2 场"));
        assertTrue(snap.summary().contains("0.025 积分"));

        List<Map<String, Object>> compact = handle.toCompactHistoryItems();
        assertEquals(2, compact.size());
        assertFalse(compact.getFirst().containsKey("streamThinking"));
        assertFalse(compact.getFirst().containsKey("streamOutput"));
        assertEquals(2400L, compact.getFirst().get("durationMs"));

        assertTrue(registry.cancel(1L, "proj-1", "op-1"));
        assertTrue(handle.isCanceled());
        handle.markRemainingCanceled();
        assertEquals("已取消", handle.snapshot().items().get(1).statusText());

        handle.complete("canceled", Map.of("workspaceChanged", false));
        assertTrue(registry.listActive(1L, "proj-1").isEmpty());

        ArgumentCaptor<AgentEvent> eventCaptor = ArgumentCaptor.forClass(AgentEvent.class);
        verify(emitter, atLeastOnce()).emit(eq(1L), eventCaptor.capture());
        List<String> types = eventCaptor.getAllValues().stream().map(AgentEvent::type).toList();
        assertTrue(types.contains("comic-drama-op-init"));
        assertTrue(types.contains("comic-drama-op-item"));
        assertTrue(types.contains("comic-drama-op-stream"));
        assertTrue(types.contains("comic-drama-op-complete"));
    }
}
