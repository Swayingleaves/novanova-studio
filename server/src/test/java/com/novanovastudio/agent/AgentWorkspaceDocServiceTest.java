package com.novanovastudio.agent;

import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentToolResult.ToolResult;
import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 工作区文档服务单元测试（含覆盖/追加、字数/行数统计、局部编辑与画布节点直接同步）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 23:25
 */
class AgentWorkspaceDocServiceTest {

    @Test
    void shouldPersistAppendEditAndSyncDirectlyToCanvasNode() {
        Map<String, AgentWorkspaceDoc> store = new ConcurrentHashMap<>();
        AgentWorkspaceDocRepository repository = Mockito.mock(AgentWorkspaceDocRepository.class);
        Mockito.when(repository.findBySessionAndKey(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString()))
                .thenAnswer(inv -> Mono.justOrEmpty(Optional.ofNullable(store.get(inv.getArgument(2)))));
        Mockito.when(repository.upsertDoc(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.anyInt(), Mockito.anyInt()))
                .thenAnswer(inv -> {
                    String key = inv.getArgument(2);
                    AgentWorkspaceDoc prev = store.get(key);
                    AgentWorkspaceDoc doc = new AgentWorkspaceDoc(
                            1L, inv.getArgument(1), inv.getArgument(0), key,
                            inv.getArgument(3), inv.getArgument(4), inv.getArgument(5),
                            prev == null ? "" : prev.canvasNodeId(),
                            inv.getArgument(6), inv.getArgument(7),
                            prev == null ? 1 : prev.version() + 1,
                            OffsetDateTime.now(), OffsetDateTime.now());
                    store.put(key, doc);
                    return Mono.just(doc);
                });
        Mockito.when(repository.updateCanvasNodeId(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenAnswer(inv -> {
                    String key = inv.getArgument(2);
                    String nodeId = inv.getArgument(3);
                    AgentWorkspaceDoc prev = store.get(key);
                    if (prev != null) {
                        store.put(key, new AgentWorkspaceDoc(
                                prev.id(), prev.sessionId(), prev.userId(), prev.docKey(), prev.title(), prev.docType(),
                                prev.content(), nodeId, prev.byteSize(), prev.lineCount(), prev.version(),
                                prev.createdAt(), prev.updatedAt()));
                    }
                    return Mono.empty();
                });
        Mockito.when(repository.findBySessionId(Mockito.anyLong(), Mockito.anyString()))
                .thenAnswer(inv -> Flux.fromIterable(store.values()));

        List<AgentEvent> emittedEvents = new ArrayList<>();
        AgentEventEmitter emitter = new AgentEventEmitter(null) {
            @Override
            public void emit(Long userId, AgentEvent event) {
                emittedEvents.add(event);
            }
        };

        List<String> syncedTools = new ArrayList<>();
        AgentTaskOrchestrator bridge = Mockito.mock(AgentTaskOrchestrator.class);
        Mockito.when(bridge.executeFrontendTool(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyMap()))
                .thenAnswer(inv -> {
                    String toolName = inv.getArgument(3);
                    @SuppressWarnings("unchecked")
                    Map<String, Object> args = inv.getArgument(4);
                    syncedTools.add(toolName);
                    Assertions.assertEquals(Boolean.TRUE, args.get("internalSync"));
                    return Mono.just(new ToolResult(true, "ok", Map.of("nodeId", args.get("id"))));
                });

        @SuppressWarnings("unchecked")
        ObjectProvider<AgentTaskOrchestrator> provider = Mockito.mock(ObjectProvider.class);
        Mockito.when(provider.getIfAvailable()).thenReturn(bridge);

        AgentWorkspaceDocService service = new AgentWorkspaceDocService(repository, emitter, provider);

        AgentWorkspaceDocService.WriteOutcome first = service.writeDoc(
                10L, "s-1", "board_01", "分镜表 v1", "storyboard", "overwrite", "第一镜画面", true, "c-1").block();
        Assertions.assertNotNull(first);
        Assertions.assertEquals("saved", first.action());
        Assertions.assertEquals(1, first.doc().version());
        Assertions.assertFalse(first.doc().canvasNodeId().isBlank());
        String syncedNodeId = first.doc().canvasNodeId();

        AgentWorkspaceDocService.WriteOutcome appended = service.writeDoc(
                10L, "s-1", "board_01", "", "", "append", "第二镜画面", true, "c-2").block();
        Assertions.assertNotNull(appended);
        Assertions.assertEquals("updated", appended.action());
        Assertions.assertEquals(2, appended.doc().version());
        Assertions.assertEquals("第一镜画面\n第二镜画面", appended.doc().content());
        Assertions.assertEquals(2, appended.doc().lineCount());
        Assertions.assertEquals(syncedNodeId, appended.doc().canvasNodeId());

        AgentWorkspaceDocService.WriteOutcome edited = service.editDoc(
                10L, "s-1", "board_01", "第一镜画面", "第一镜特写", true, "c-3").block();
        Assertions.assertNotNull(edited);
        Assertions.assertEquals("第一镜特写\n第二镜画面", edited.doc().content());
        Assertions.assertEquals(3, edited.doc().version());

        Assertions.assertEquals(List.of("canvas_create_text_node", "canvas_update_node_text", "canvas_update_node_text"), syncedTools);
        Assertions.assertEquals(3, emittedEvents.size());
        Assertions.assertEquals("doc-artifact", emittedEvents.get(0).type());
        Assertions.assertEquals("saved", emittedEvents.get(0).status());
        Assertions.assertEquals("updated", emittedEvents.get(1).status());
    }
}
