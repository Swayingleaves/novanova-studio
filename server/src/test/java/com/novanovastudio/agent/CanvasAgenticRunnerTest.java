package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.agent.dto.AgentChatRequest;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.agent.dto.AgentToolResult.ToolResult;
import com.novanovastudio.agent.dto.CreationPlan;
import com.novanovastudio.agent.dto.CreationSettings;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.repository.AgentPlanRepository;
import com.novanovastudio.service.ChannelModelConfigService;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.PromptTemplateType;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.SystemPromptTemplateService;
import java.math.BigDecimal;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.ObjectProvider;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 画布长程 ReAct 引擎单元测试：验证多步思考、并行工具调用、工作区文档同步与 ask_user_questions 挂起恢复闭环。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 23:25
 */
class CanvasAgenticRunnerTest {

    @Test
    void shouldStreamThinkingParallelToolsAndSuspendResumeCleanly() {
        AtomicInteger modelTurn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = modelTurn.incrementAndGet();
                if (turn == 1) {
                    // 第 1 轮：思考 + 并行读画布与写工作区文档
                    return Flux.just(ChatResponse.builder()
                            .id("resp-1")
                            .content(List.of(
                                    ThinkingBlock.builder().thinking("先并行读取画布剧本节点并记录分镜检查表。").build(),
                                    toolUse("call-read-1", "canvas_read_nodes", Map.of("node_ids", List.of("script-1"))),
                                    toolUse("call-write-1", "doc_write", Map.of(
                                            "doc_key", "checklist",
                                            "title", "《测试剧本》检查表",
                                            "doc_type", "checklist",
                                            "mode", "overwrite",
                                            "content", "共 4 场戏，待确认视频模型"))))
                            .build());
                }
                if (turn == 2) {
                    // 第 2 轮：发起 ask_user_questions 挂起等待用户选择
                    return Flux.just(ChatResponse.builder()
                            .id("resp-2")
                            .content(List.of(
                                    ThinkingBlock.builder().thinking("检查表已写完，视频模型尚未选定，请用户确认。").build(),
                                    toolUse("call-ask-1", "ask_user_questions", Map.of(
                                            "questions", List.of(Map.of(
                                                    "id", "video_model",
                                                    "question", "请选择视频生成模型方案？",
                                                    "multiple", false,
                                                    "options", List.of(
                                                            Map.of("label", "沿用 Wan 3.0", "value", "wan-3.0"),
                                                            Map.of("label", "改用 Seedance 2.5", "value", "seedance-2.5"))))))))
                            .build());
                }
                // 第 3 轮（恢复后）：校验 ToolResultBlock 内携带用户提交的提问答案并给出最终回复
                boolean hasAnswerToolResult = containsToolResultText(messages, "wan-3.0");
                Assertions.assertTrue(hasAnswerToolResult, "恢复后的上下文必须携带用户提交的提问答案");
                return Flux.just(ChatResponse.builder()
                        .id("resp-3")
                        .content(List.of(
                                ThinkingBlock.builder().thinking("用户已确认使用 Wan 3.0，输出最终结论。").build(),
                                TextBlock.builder().text("已记录分镜检查表并按 Wan 3.0 完成确认，可随时进入生成。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-thinking-model";
            }
        };

        AgentScopeModelFactory modelFactory = Mockito.mock(AgentScopeModelFactory.class);
        Mockito.when(modelFactory.defaultTextModel()).thenReturn(Mono.just(fakeModel));
        Mockito.when(modelFactory.resolveBillableTextModel(Mockito.any(), Mockito.any()))
                .thenReturn(Mono.just(new AgentScopeModelFactory.TextModelSelection(
                        fakeModel, "model-config", "fake-thinking-model", "模型", "openai",
                        java.math.BigDecimal.ZERO, 0L)));

        SystemPromptTemplateService promptService = Mockito.mock(SystemPromptTemplateService.class);
        Mockito.when(promptService.get(PromptTemplateType.AGENT_CANVAS)).thenReturn("你是画布助手");
        Mockito.when(promptService.get(PromptTemplateType.AGENT_USER_ACTIONS)).thenReturn("");

        SkillPromptAssembler skillAssembler = Mockito.mock(SkillPromptAssembler.class);
        Mockito.when(skillAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());
        Mockito.when(skillAssembler.resolveEffectiveSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());

        AtomicReference<String> persistedSuspendedState = new AtomicReference<>();
        AtomicReference<List<AgentTimelineItem>> persistedTimeline = new AtomicReference<>(List.of());
        List<String> assistantReplies = new ArrayList<>();

        AgentSessionService sessionService = Mockito.mock(AgentSessionService.class);
        Mockito.when(sessionService.updateSuspendedState(Mockito.anyLong(), Mockito.anyString(), Mockito.any()))
                .thenAnswer(inv -> {
                    persistedSuspendedState.set(inv.getArgument(2));
                    return Mono.empty();
                });
        Mockito.when(sessionService.updateSessionTimeline(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList()))
                .thenAnswer(inv -> {
                    persistedTimeline.set(inv.getArgument(2));
                    return Mono.empty();
                });
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenAnswer(inv -> {
                    assistantReplies.add(inv.getArgument(2));
                    return Mono.empty();
                });
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenAnswer(inv -> {
                    assistantReplies.add(inv.getArgument(2));
                    return Mono.empty();
                });

        AgentWorkspaceDocRepository docRepo = Mockito.mock(AgentWorkspaceDocRepository.class);
        Map<String, com.novanovastudio.agent.dto.AgentWorkspaceDoc> docStore = new java.util.concurrent.ConcurrentHashMap<>();
        Mockito.when(docRepo.findBySessionId(Mockito.anyLong(), Mockito.anyString()))
                .thenAnswer(inv -> Flux.fromIterable(docStore.values()));
        Mockito.when(docRepo.findBySessionAndKey(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString()))
                .thenAnswer(inv -> Mono.justOrEmpty(java.util.Optional.ofNullable(docStore.get(inv.getArgument(2)))));
        Mockito.when(docRepo.upsertDoc(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.anyInt(), Mockito.anyInt()))
                .thenAnswer(inv -> {
                    var doc = new com.novanovastudio.agent.dto.AgentWorkspaceDoc(
                            1L, inv.getArgument(1), inv.getArgument(0), inv.getArgument(2),
                            inv.getArgument(3), inv.getArgument(4), inv.getArgument(5), "node-doc-1",
                            inv.getArgument(6), inv.getArgument(7), 1, OffsetDateTime.now(), OffsetDateTime.now());
                    docStore.put(doc.docKey(), doc);
                    return Mono.just(doc);
                });
        Mockito.when(docRepo.updateCanvasNodeId(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());

        List<AgentEvent> emittedEvents = new CopyOnWriteArrayList<>();
        AgentEventEmitter emitter = new AgentEventEmitter(null) {
            @Override
            public void emit(Long userId, AgentEvent event) {
                emittedEvents.add(event);
            }
        };

        AgentTaskOrchestrator bridge = Mockito.mock(AgentTaskOrchestrator.class);
        Mockito.when(bridge.executeFrontendTool(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyMap()))
                .thenReturn(Mono.just(new ToolResult(true, "ok", Map.of("nodeId", "node-doc-1"))));

        @SuppressWarnings("unchecked")
        ObjectProvider<AgentTaskOrchestrator> bridgeProvider = Mockito.mock(ObjectProvider.class);
        Mockito.when(bridgeProvider.getIfAvailable()).thenReturn(bridge);

        AgentWorkspaceDocService docService = new AgentWorkspaceDocService(docRepo, emitter, bridgeProvider);
        AgentToolRegistry toolRegistry = new AgentToolRegistry();
        AgentPlanRepository planRepo = Mockito.mock(AgentPlanRepository.class);
        CreationPlanExecutor planExecutor = Mockito.mock(CreationPlanExecutor.class);
        AgentExecutionRegistry execRegistry = new AgentExecutionRegistry();
        execRegistry.open(1L, "canvas-sess-1");
        CanvasSnapshotCompactor compactor = new CanvasSnapshotCompactor();

        CanvasAgenticTools agenticTools = new CanvasAgenticTools(
                docService, toolRegistry, bridgeProvider, planRepo, planExecutor, emitter, execRegistry, compactor);

        CanvasAgenticRunner runner = new CanvasAgenticRunner(
                modelFactory, promptService, skillAssembler, sessionService, docService, agenticTools, emitter, execRegistry, compactor);

        AgentSession session = new AgentSession(
                "canvas-sess-1", 1L, "分镜测试", CreationEntrySource.CANVAS, List.of(), List.of(),
                OffsetDateTime.now(), OffsetDateTime.now());
        Map<String, Object> canvasSnapshot = Map.of(
                "projectId", "proj-1",
                "nodes", List.of(Map.of(
                        "id", "script-1",
                        "kind", "text",
                        "title", "《测试剧本》",
                        "content", Map.of("text", "第一场：街道清晨，主角登场。"))),
                "connections", List.of(),
                "selectedNodeIds", List.of("script-1"));
        AgentChatRequest request = new AgentChatRequest(
                "canvas-sess-1", CreationEntrySource.CANVAS, "请做分镜规划", canvasSnapshot,
                List.of(), List.of(), List.of(), null, null);

        CanvasAgenticRunner.TurnOutcome suspendOutcome = runner.runTurn(1L, session, request, "req-1", null).block();
        Assertions.assertNotNull(suspendOutcome);
        Assertions.assertEquals("waiting_user", suspendOutcome.status());
        Assertions.assertNotNull(persistedSuspendedState.get(), "ask_user_questions 必须保存挂起断点 JSON");
        Assertions.assertTrue(emittedEvents.stream().anyMatch(e -> "thought-delta".equals(e.type())));
        Assertions.assertTrue(emittedEvents.stream().anyMatch(e -> "doc-artifact".equals(e.type())));
        Assertions.assertTrue(emittedEvents.stream().anyMatch(e -> "tool-batch".equals(e.type())));
        Assertions.assertTrue(emittedEvents.stream().anyMatch(e -> "tool-batch".equals(e.type())
                && "done".equals(e.status())
                && e.text() != null && e.text().contains("已执行")),
                "工具批次必须在执行结束后切换为 done（已执行 N 个工具）");
        Assertions.assertTrue(emittedEvents.stream().anyMatch(e -> "ask-user-question".equals(e.type())));

        AgentSession suspendedSession = new AgentSession(
                "canvas-sess-1", 1L, "分镜测试", CreationEntrySource.CANVAS, List.of(), List.of(),
                persistedTimeline.get(), persistedSuspendedState.get(),
                OffsetDateTime.now(), OffsetDateTime.now());
        AgentChatRequest resumeRequest = new AgentChatRequest(
                "canvas-sess-1", CreationEntrySource.CANVAS, "", canvasSnapshot,
                List.of(), List.of(), List.of(), null, null, List.of(), null, null, "agent", "auto", null,
                Map.of(
                        "callId", "call-ask-1",
                        "skipped", false,
                        "answers", List.of(Map.of("questionId", "video_model", "selectedValues", List.of("wan-3.0")))));

        CanvasAgenticRunner.TurnOutcome resumeOutcome = runner.resumeTurn(1L, suspendedSession, resumeRequest, "req-2", null).block();
        Assertions.assertNotNull(resumeOutcome);
        Assertions.assertEquals("success", resumeOutcome.status());
        Assertions.assertTrue(resumeOutcome.message().contains("Wan 3.0"));
        Assertions.assertEquals(1, assistantReplies.size());
        Assertions.assertTrue(emittedEvents.stream().anyMatch(e -> "task-complete".equals(e.type())));
        AgentTimelineItem answeredItem = persistedTimeline.get().stream()
                .filter(item -> "ask-user".equals(item.kind()) && "call-ask-1".equals(item.id()))
                .findFirst()
                .orElseThrow();
        Assertions.assertEquals("answered", answeredItem.status());
        Assertions.assertNotNull(answeredItem.data().get("answeredAt"), "已回答的 ask-user 时间线项必须持久化 answeredAt 时间戳");
        Assertions.assertNotNull(answeredItem.data().get("questions"), "已回答的 ask-user 时间线项必须保留原始提问列表");
        Assertions.assertNotNull(answeredItem.data().get("answers"), "已回答的 ask-user 时间线项必须保留用户回答");
    }

    @Test
    void shouldExposeActiveTurnSnapshotThroughSharedLoopRunner() throws Exception {
        CountDownLatch toolEntered = new CountDownLatch(1);
        CountDownLatch releaseTool = new CountDownLatch(1);
        AtomicInteger modelTurn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = modelTurn.incrementAndGet();
                if (turn == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("canvas-act-1")
                            .content(List.of(
                                    ThinkingBlock.builder().thinking("先读取画布节点确认上下文。").build(),
                                    toolUse("call-write-live", "doc_write", Map.of(
                                            "doc_key", "checklist",
                                            "title", "实时检查表",
                                            "doc_type", "checklist",
                                            "mode", "overwrite",
                                            "content", "第一场待核对"))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("canvas-act-2")
                        .content(List.of(TextBlock.builder().text("画布节点读取完成。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-canvas-active-model";
            }
        };

        AgentScopeModelFactory modelFactory = Mockito.mock(AgentScopeModelFactory.class);
        Mockito.when(modelFactory.resolveBillableTextModel(Mockito.any(), Mockito.any()))
                .thenReturn(Mono.just(new AgentScopeModelFactory.TextModelSelection(
                        fakeModel, "model-config", "fake-canvas-active-model", "模型", "openai",
                        BigDecimal.ZERO, 0L)));

        SystemPromptTemplateService promptService = Mockito.mock(SystemPromptTemplateService.class);
        Mockito.when(promptService.get(PromptTemplateType.AGENT_CANVAS)).thenReturn("你是画布助手");
        Mockito.when(promptService.get(PromptTemplateType.AGENT_USER_ACTIONS)).thenReturn("");

        SkillPromptAssembler skillAssembler = Mockito.mock(SkillPromptAssembler.class);
        Mockito.when(skillAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());
        Mockito.when(skillAssembler.resolveEffectiveSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());

        AgentSessionService sessionService = Mockito.mock(AgentSessionService.class);
        Mockito.when(sessionService.updateSessionTimeline(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());

        AgentWorkspaceDocRepository docRepo = Mockito.mock(AgentWorkspaceDocRepository.class);
        Mockito.when(docRepo.findBySessionId(Mockito.anyLong(), Mockito.anyString())).thenReturn(Flux.empty());
        Mockito.when(docRepo.findBySessionAndKey(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());
        Mockito.when(docRepo.updateCanvasNodeId(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString()))
                .thenReturn(Mono.empty());
        Mockito.when(docRepo.upsertDoc(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.anyInt(),
                        Mockito.anyInt()))
                .thenAnswer(inv -> Mono.defer(() -> {
                    toolEntered.countDown();
                    try {
                        Assertions.assertTrue(releaseTool.await(5, TimeUnit.SECONDS));
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                    return Mono.just(new com.novanovastudio.agent.dto.AgentWorkspaceDoc(
                            1L,
                            inv.getArgument(1),
                            inv.getArgument(0),
                            inv.getArgument(2),
                            inv.getArgument(3),
                            inv.getArgument(4),
                            inv.getArgument(5),
                            "node-doc-1",
                            inv.getArgument(6),
                            inv.getArgument(7),
                            1,
                            OffsetDateTime.now(),
                            OffsetDateTime.now()));
                }).subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic()));

        AgentEventEmitter emitter = new AgentEventEmitter(null) {
            @Override
            public void emit(Long userId, AgentEvent event) {
            }
        };
        AgentTaskOrchestrator bridge = Mockito.mock(AgentTaskOrchestrator.class);

        @SuppressWarnings("unchecked")
        ObjectProvider<AgentTaskOrchestrator> bridgeProvider = Mockito.mock(ObjectProvider.class);
        Mockito.when(bridgeProvider.getIfAvailable()).thenReturn(bridge);

        AgentWorkspaceDocService docService = new AgentWorkspaceDocService(docRepo, emitter, bridgeProvider);
        AgentToolRegistry toolRegistry = new AgentToolRegistry();
        AgentPlanRepository planRepo = Mockito.mock(AgentPlanRepository.class);
        CreationPlanExecutor planExecutor = Mockito.mock(CreationPlanExecutor.class);
        AgentExecutionRegistry execRegistry = new AgentExecutionRegistry();
        execRegistry.open(1L, "canvas-sess-live");
        CanvasSnapshotCompactor compactor = new CanvasSnapshotCompactor();
        CanvasAgenticTools agenticTools = new CanvasAgenticTools(
                docService, toolRegistry, bridgeProvider, planRepo, planExecutor, emitter, execRegistry, compactor);
        AgenticLoopRunner sharedLoopRunner = new AgenticLoopRunner(sessionService, emitter, execRegistry);
        CanvasAgenticRunner runner = new CanvasAgenticRunner(
                modelFactory, promptService, skillAssembler, sessionService, docService, agenticTools, compactor, sharedLoopRunner);

        AgentSession session = new AgentSession(
                "canvas-sess-live", 1L, "画布实时快照测试", CreationEntrySource.CANVAS, List.of(), List.of(),
                OffsetDateTime.now(), OffsetDateTime.now());
        AgentChatRequest request = new AgentChatRequest(
                "canvas-sess-live", CreationEntrySource.CANVAS, "读取节点", defaultSnapshot(),
                List.of(), List.of(), List.of(), null, null);

        AtomicReference<CanvasAgenticRunner.TurnOutcome> outcomeRef = new AtomicReference<>();
        runner.runTurn(1L, session, request, "req-canvas-live", null)
                .doOnSuccess(outcomeRef::set)
                .subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic())
                .subscribe();

        Assertions.assertTrue(toolEntered.await(5, TimeUnit.SECONDS));
        AgenticLoopRunner.ActiveTurnSnapshot snapshot = sharedLoopRunner.getActiveTurn(1L, "canvas-sess-live");
        Assertions.assertNotNull(snapshot);
        Assertions.assertEquals("req-canvas-live", snapshot.requestId());
        Assertions.assertNotNull(snapshot.assistantMessageId());
        Assertions.assertFalse(snapshot.liveTimeline().isEmpty());
        Assertions.assertNull(sharedLoopRunner.getActiveTurn(2L, "canvas-sess-live"));

        releaseTool.countDown();
        long deadline = System.currentTimeMillis() + 5000;
        while ((outcomeRef.get() == null || sharedLoopRunner.getActiveTurn(1L, "canvas-sess-live") != null)
                && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        Assertions.assertNotNull(outcomeRef.get());
        Assertions.assertNull(sharedLoopRunner.getActiveTurn(1L, "canvas-sess-live"));
    }

    @Test
    void shouldDispatchCreationBatchAndReturnPlanAndNodeIds() {
        AtomicInteger modelTurn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = modelTurn.incrementAndGet();
                if (turn == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("batch-resp-1")
                            .content(List.of(toolUse("call-batch-1", "dispatch_creation_batch", Map.of(
                                    "summary", "批量生成人物设定图",
                                    "tasks", List.of(Map.of(
                                            "taskId", "t1",
                                            "taskType", "image",
                                            "prompt", "赛博朋克雨夜少女立绘",
                                            "title", "主角设定图"))))))
                            .build());
                }
                Assertions.assertTrue(containsToolResultText(messages, "img-node-1"),
                        "工具结果必须把执行返回的 nodeId 回传给主 ReAct 上下文");
                return Flux.just(ChatResponse.builder()
                        .id("batch-resp-2")
                        .content(List.of(TextBlock.builder().text("已完成批量生成，节点 img-node-1 已上画布。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-batch-model";
            }
        };

        TestHarness harness = newHarness(fakeModel);
        Mockito.when(harness.planRepo.create(Mockito.anyLong(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());
        Mockito.when(harness.planExecutor.execute(Mockito.anyLong(), Mockito.anyString(), Mockito.any(), Mockito.any(), Mockito.any()))
                .thenAnswer(inv -> {
                    com.novanovastudio.agent.dto.CreationPlan plan = inv.getArgument(2);
                    return Mono.just(new CreationPlanExecutor.PlanExecutionSummary(
                            plan.planId(), "success", "全部生成完成",
                            List.of(new CreationPlanExecutor.TaskExecutionResult(
                                    "t1", "success", "图片生成完成", Map.of("nodeId", "img-node-1"))),
                            null));
                });

        AtomicReference<String> createdPlanId = new AtomicReference<>();
        AgentChatRequest request = new AgentChatRequest(
                "canvas-sess-1", CreationEntrySource.CANVAS, "批量生成一张主角设定图", defaultSnapshot(),
                List.of(), List.of(), List.of(), null, null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession(), request, "req-batch", createdPlanId::set)
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertNotNull(createdPlanId.get());
        Mockito.verify(harness.planRepo).create(Mockito.eq(1L), Mockito.eq("canvas-sess-1"), Mockito.any());
        Mockito.verify(harness.planExecutor).execute(Mockito.eq(1L), Mockito.eq("canvas-sess-1"), Mockito.any(), Mockito.any(), Mockito.eq(fakeModel));
        Assertions.assertTrue(harness.emittedEvents.stream().anyMatch(e -> "plan-created".equals(e.type())));
        Assertions.assertTrue(outcome.message().contains("img-node-1"));
    }

    @Test
    void shouldRunIsolatedSubtaskAndHandoffToWorkspaceDoc() {
        AtomicInteger modelTurn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = modelTurn.incrementAndGet();
                if (turn == 1) {
                    // 主 Agent：发起隔离上下文子任务
                    return Flux.just(ChatResponse.builder()
                            .id("sub-parent-1")
                            .content(List.of(toolUse("call-sub-1", "run_subtask", Map.of(
                                    "role", "规则核对员",
                                    "goal", "检查剧本场次并输出核对报告",
                                    "node_ids", List.of("script-1"),
                                    "output_doc_key", "audit"))))
                            .build());
                }
                if (turn == 2) {
                    // 子 Agent 第 1 轮：确认拿到预加载节点文本并写入工作区文档 audit
                    boolean hasInjectedScript = messages.stream()
                            .anyMatch(m -> m.getTextContent() != null && m.getTextContent().contains("街道清晨"));
                    Assertions.assertTrue(hasInjectedScript, "子 Agent 必须收到预加载的画布节点完整文本");
                    return Flux.just(ChatResponse.builder()
                            .id("sub-child-1")
                            .content(List.of(toolUse("call-sub-doc", "doc_write", Map.of(
                                    "doc_key", "audit",
                                    "title", "剧本核对报告",
                                    "doc_type", "checklist",
                                    "mode", "overwrite",
                                    "content", "场次核对通过：共 1 场"))))
                            .build());
                }
                if (turn == 3) {
                    // 子 Agent 第 2 轮：返回精炼结论给父 Agent
                    return Flux.just(ChatResponse.builder()
                            .id("sub-child-2")
                            .content(List.of(TextBlock.builder().text("子任务结论：剧本共1场，已写入 audit 文档。").build()))
                            .build());
                }
                // 主 Agent 第 2 轮：接收子 Agent 摘要
                Assertions.assertTrue(containsToolResultText(messages, "已写入 audit 文档"),
                        "父 Agent 必须收到 run_subtask 返回的子任务结论摘要");
                return Flux.just(ChatResponse.builder()
                        .id("sub-parent-2")
                        .content(List.of(TextBlock.builder().text("核对已完成，审计结论已记录至工作区文档。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-subtask-model";
            }
        };

        TestHarness harness = newHarness(fakeModel);
        AgentChatRequest request = new AgentChatRequest(
                "canvas-sess-1", CreationEntrySource.CANVAS, "请派子助手核对剧本场次", defaultSnapshot(),
                List.of(), List.of(), List.of(), null, null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession(), request, "req-sub", null)
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertTrue(harness.docStore.containsKey("audit"), "子 Agent 必须能通过 doc_write 产出跨上下文文档");
        Assertions.assertTrue(outcome.message().contains("核对已完成"));
    }

    @Test
    void shouldInjectConfiguredModelsAndFilterAskUserModelOptions() {
        AtomicInteger modelTurn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = modelTurn.incrementAndGet();
                if (turn == 1) {
                    String allText = messages.stream()
                            .map(Msg::getTextContent)
                            .filter(java.util.Objects::nonNull)
                            .collect(java.util.stream.Collectors.joining("\n"));
                    Assertions.assertTrue(allText.contains("ch-1::doubao-seedance-2-0-mini-260615"),
                            "注入上下文必须包含已启用的视频模型 ID");
                    Assertions.assertTrue(allText.contains("ch-2::wan3.0-video"),
                            "注入上下文必须包含跨渠道已启用的视频模型 ID");
                    Assertions.assertFalse(allText.contains("disabled-video-model"),
                            "已关闭模型不得出现在可选模型目录中");
                    return Flux.just(ChatResponse.builder()
                            .id("cfg-resp-1")
                            .content(List.of(toolUse("call-ask-cfg", "ask_user_questions", Map.of(
                                    "questions", List.of(Map.of(
                                            "id", "video_model",
                                            "question", "请选择本次生成视频使用的模型",
                                            "options", List.of(
                                                    Map.of("label", "Kling 4.0（未配置）", "value", "kling-4.0"),
                                                    Map.of("label", "Disabled Model", "value", "ch-1::disabled-video-model"),
                                                    Map.of("label", "Wan 3.0", "value", "wan3.0-video"))))))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("cfg-resp-2")
                        .content(List.of(TextBlock.builder().text("completed").build()))
                        .build());
            }

            @Override public String getModelName() { return "fake-cfg-model"; }
        };

        TestHarness harness = newHarness(fakeModel, mockConfiguredChannelModelConfigService());
        AgentChatRequest request = new AgentChatRequest(
                "canvas-sess-1", CreationEntrySource.CANVAS, "请帮我规划并推荐视频生成模型", defaultSnapshot(),
                List.of(), List.of(), List.of(), null, null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession(), request, "req-cfg", null)
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("waiting_user", outcome.status());
        AgentEvent askEvent = harness.emittedEvents.stream()
                .filter(e -> "ask-user-question".equals(e.type()))
                .findFirst()
                .orElseThrow();
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> questions = (List<Map<String, Object>>) askEvent.resultData().get("questions");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> options = (List<Map<String, Object>>) questions.getFirst().get("options");
        List<String> values = options.stream().map(o -> String.valueOf(o.get("value"))).toList();
        Assertions.assertFalse(values.contains("kling-4.0"), "未配置外部模型必须被剔除");
        Assertions.assertFalse(values.contains("ch-1::disabled-video-model"), "已禁用模型必须被剔除");
        Assertions.assertTrue(values.contains("ch-2::wan3.0-video"), "模型短名应自动归一化为完整 modelId");
        Assertions.assertTrue(values.contains("ch-1::doubao-seedance-2-0-mini-260615"), "应补充当前项目已配置的真实默认视频模型");
    }

    @Test
    void shouldRejectUnconfiguredModelAndPreserveUserSelectedConfiguredVideoModel() {
        AtomicInteger modelTurn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int turn = modelTurn.incrementAndGet();
                if (turn == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("val-resp-1")
                            .content(List.of(toolUse("call-bad-model", "dispatch_creation_batch", Map.of(
                                    "summary", "尝试使用未配置模型",
                                    "tasks", List.of(Map.of(
                                            "taskId", "v1",
                                            "taskType", "video",
                                            "model", "kling-4.0",
                                            "prompt", "清晨街道慢镜头"))))))
                            .build());
                }
                if (turn == 2) {
                    Assertions.assertTrue(containsToolResultText(messages, "未在当前项目中启用或不可选择"),
                            "使用未配置模型必须返回清晰的参数错误提示");
                    return Flux.just(ChatResponse.builder()
                            .id("val-resp-2")
                            .content(List.of(toolUse("call-good-model", "dispatch_creation_batch", Map.of(
                                    "summary", "改用用户选定的项目已配置模型",
                                    "tasks", List.of(Map.of(
                                            "taskId", "v1",
                                            "taskType", "video",
                                            "model", "ch-2::wan3.0-video",
                                            "prompt", "清晨街道慢镜头",
                                            "seconds", "5"))))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("val-resp-3")
                        .content(List.of(TextBlock.builder().text("已按 ch-2::wan3.0-video 派发生成任务。").build()))
                        .build());
            }

            @Override public String getModelName() { return "fake-validation-model"; }
        };

        TestHarness harness = newHarness(fakeModel, mockConfiguredChannelModelConfigService());
        Mockito.when(harness.planRepo.create(Mockito.anyLong(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());
        AtomicReference<CreationPlan> capturedPlan = new AtomicReference<>();
        Mockito.when(harness.planExecutor.execute(
                        Mockito.anyLong(), Mockito.anyString(), Mockito.any(), Mockito.any(), Mockito.any()))
                .thenAnswer(inv -> {
                    CreationPlan plan = inv.getArgument(2);
                    capturedPlan.set(plan);
                    return Mono.just(new CreationPlanExecutor.PlanExecutionSummary(
                            plan.planId(), "success", "ok", List.of(new CreationPlanExecutor.TaskExecutionResult(
                                    "v1", "success", "ok", Map.of("nodeId", "vid-node-1"))), null));
                });

        CreationSettings settings = new CreationSettings(
                "ch-text::gpt", "9:16", "720p", "medium", 1, "5", false,
                null, null, Map.of(), "text-to-video", "ch-1::doubao-seedance-2-0-mini-260615",
                "ch-2::gpt-image-2.6", "9:16", "1K", "standard");
        AgentChatRequest request = new AgentChatRequest(
                "canvas-sess-1", CreationEntrySource.CANVAS, "按确认好的 Wan 3.0 模型生成视频", defaultSnapshot(),
                List.of(), List.of(), List.of(), settings, null);

        CanvasAgenticRunner.TurnOutcome outcome = harness.runner
                .runTurn(1L, defaultSession(), request, "req-model-preserve", null)
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        CreationPlan executedPlan = capturedPlan.get();
        Assertions.assertNotNull(executedPlan);
        Assertions.assertEquals("ch-2::wan3.0-video", executedPlan.tasks().getFirst().toolArguments().get("model"),
                "用户确认的已配置视频模型不得被侧边栏默认 settings.videoModel() 覆盖");
        Assertions.assertEquals("", executedPlan.creationSettings().videoModel(),
                "计划级别 creationSettings.videoModel 应清空，防止执行器二次覆盖任务选定模型");
    }

    private static ChannelModelConfigService mockConfiguredChannelModelConfigService() {
        ChannelModelConfigService channelModelConfigService = Mockito.mock(ChannelModelConfigService.class);
        Mockito.when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(
                new AiTaskDtos.AiChannelConfig("ch-1", "nana官方video", "https://api.example", "sk-1", "nana",
                        List.of("doubao-seedance-2-0-mini-260615", "disabled-video-model")),
                new AiTaskDtos.AiChannelConfig("ch-2", "天才", "https://api2.example", "sk-2", "openai",
                        List.of("wan3.0-video", "gpt-image-2.6")))));
        Mockito.when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(
                new PersistenceDtos.ModelConfig(
                        "mc-1", "ch-1", "doubao-seedance-2-0-mini-260615", "video",
                        List.of("text-to-video", "image-to-video"), true, 1, BigDecimal.ZERO,
                        false, null, "second", 2, null,
                        new VideoBillingConfiguration("second", 4, 15, Map.of(), Map.of()),
                        "Doubao Seedance 2.0", null, false, Map.of(), null,
                        false, Map.of(), null, true, "稳定默认视频模型"),
                new PersistenceDtos.ModelConfig(
                        "mc-2", "ch-1", "disabled-video-model", "video",
                        List.of("text-to-video"), false, 2, BigDecimal.ZERO,
                        false, null, "second", 2, null, null,
                        "已禁用视频模型", null, false, Map.of(), null,
                        false, Map.of(), null, false, "未启用"),
                new PersistenceDtos.ModelConfig(
                        "mc-3", "ch-2", "wan3.0-video", "video",
                        List.of("text-to-video", "image-to-video"), false, 3, BigDecimal.ZERO,
                        false, null, "second", 2, null,
                        new VideoBillingConfiguration("second", 5, 10, Map.of(), Map.of()),
                        "Wan 3.0", null, false, Map.of(), null,
                        false, Map.of(), null, true, "运动自然"),
                new PersistenceDtos.ModelConfig(
                        "mc-4", "ch-2", "gpt-image-2.6", "image",
                        List.of(), true, 1, BigDecimal.ONE,
                        false, null, "generation", 4, null, null,
                        "GPT Image 2.6", null, false, Map.of(), null,
                        false, Map.of(), null, true, "主力生图模型"))));
        return channelModelConfigService;
    }

    private static boolean containsToolResultText(List<Msg> messages, String needle) {
        return messages.stream()
                .flatMap(m -> m.getContentBlocks(ToolResultBlock.class).stream())
                .flatMap(tr -> tr.getOutput().stream())
                .filter(b -> b instanceof TextBlock)
                .map(b -> ((TextBlock) b).getText())
                .anyMatch(t -> t != null && t.contains(needle));
    }

    private static AgentSession defaultSession() {
        return new AgentSession(
                "canvas-sess-1", 1L, "分镜测试", CreationEntrySource.CANVAS, List.of(), List.of(),
                OffsetDateTime.now(), OffsetDateTime.now());
    }

    private static Map<String, Object> defaultSnapshot() {
        return Map.of(
                "projectId", "proj-1",
                "nodes", List.of(Map.of(
                        "id", "script-1",
                        "kind", "text",
                        "title", "《测试剧本》",
                        "content", Map.of("text", "第一场：街道清晨，主角登场。"))),
                "connections", List.of(),
                "selectedNodeIds", List.of("script-1"));
    }

    private static TestHarness newHarness(Model fakeModel) {
        return newHarness(fakeModel, null);
    }

    private static TestHarness newHarness(Model fakeModel, ChannelModelConfigService channelModelConfigService) {
        AgentScopeModelFactory modelFactory = Mockito.mock(AgentScopeModelFactory.class);
        Mockito.when(modelFactory.defaultTextModel()).thenReturn(Mono.just(fakeModel));
        Mockito.when(modelFactory.resolveBillableTextModel(Mockito.any(), Mockito.any()))
                .thenReturn(Mono.just(new AgentScopeModelFactory.TextModelSelection(
                        fakeModel, "model-config", "fake-thinking-model", "模型", "openai",
                        java.math.BigDecimal.ZERO, 0L)));

        SystemPromptTemplateService promptService = Mockito.mock(SystemPromptTemplateService.class);
        Mockito.when(promptService.get(PromptTemplateType.AGENT_CANVAS)).thenReturn("你是画布助手");
        Mockito.when(promptService.get(PromptTemplateType.AGENT_USER_ACTIONS)).thenReturn("");

        SkillPromptAssembler skillAssembler = Mockito.mock(SkillPromptAssembler.class);
        Mockito.when(skillAssembler.parseRequestedSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());
        Mockito.when(skillAssembler.resolveEffectiveSkillIds(Mockito.any(), Mockito.any())).thenReturn(List.of());

        AgentSessionService sessionService = Mockito.mock(AgentSessionService.class);
        Mockito.when(sessionService.updateSuspendedState(Mockito.anyLong(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.updateSessionTimeline(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());

        AgentWorkspaceDocRepository docRepo = Mockito.mock(AgentWorkspaceDocRepository.class);
        Map<String, com.novanovastudio.agent.dto.AgentWorkspaceDoc> docStore = new java.util.concurrent.ConcurrentHashMap<>();
        Mockito.when(docRepo.findBySessionId(Mockito.anyLong(), Mockito.anyString()))
                .thenAnswer(inv -> Flux.fromIterable(docStore.values()));
        Mockito.when(docRepo.findBySessionAndKey(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString()))
                .thenAnswer(inv -> Mono.justOrEmpty(java.util.Optional.ofNullable(docStore.get(inv.getArgument(2)))));
        Mockito.when(docRepo.upsertDoc(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.anyInt(), Mockito.anyInt()))
                .thenAnswer(inv -> {
                    var doc = new com.novanovastudio.agent.dto.AgentWorkspaceDoc(
                            1L, inv.getArgument(1), inv.getArgument(0), inv.getArgument(2),
                            inv.getArgument(3), inv.getArgument(4), inv.getArgument(5), "node-doc-1",
                            inv.getArgument(6), inv.getArgument(7), 1, OffsetDateTime.now(), OffsetDateTime.now());
                    docStore.put(doc.docKey(), doc);
                    return Mono.just(doc);
                });
        Mockito.when(docRepo.updateCanvasNodeId(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());

        List<AgentEvent> emittedEvents = new CopyOnWriteArrayList<>();
        AgentEventEmitter emitter = new AgentEventEmitter(null) {
            @Override
            public void emit(Long userId, AgentEvent event) {
                emittedEvents.add(event);
            }
        };

        AgentTaskOrchestrator bridge = Mockito.mock(AgentTaskOrchestrator.class);
        Mockito.when(bridge.executeFrontendTool(Mockito.anyLong(), Mockito.anyString(), Mockito.anyString(),
                        Mockito.anyString(), Mockito.anyMap()))
                .thenReturn(Mono.just(new ToolResult(true, "ok", Map.of("nodeId", "node-doc-1"))));

        @SuppressWarnings("unchecked")
        ObjectProvider<AgentTaskOrchestrator> bridgeProvider = Mockito.mock(ObjectProvider.class);
        Mockito.when(bridgeProvider.getIfAvailable()).thenReturn(bridge);

        AgentWorkspaceDocService docService = new AgentWorkspaceDocService(docRepo, emitter, bridgeProvider);
        AgentToolRegistry toolRegistry = new AgentToolRegistry();
        AgentPlanRepository planRepo = Mockito.mock(AgentPlanRepository.class);
        CreationPlanExecutor planExecutor = Mockito.mock(CreationPlanExecutor.class);
        AgentExecutionRegistry execRegistry = new AgentExecutionRegistry();
        execRegistry.open(1L, "canvas-sess-1");
        CanvasSnapshotCompactor compactor = new CanvasSnapshotCompactor();

        CanvasAgenticTools agenticTools = new CanvasAgenticTools(
                docService, toolRegistry, bridgeProvider, planRepo, planExecutor, emitter, execRegistry, compactor);

        CanvasAgenticRunner runner = new CanvasAgenticRunner(
                modelFactory, promptService, skillAssembler, sessionService, docService, agenticTools, emitter, execRegistry, compactor);
        if (channelModelConfigService != null) {
            runner.setChannelModelConfigService(channelModelConfigService);
        }
        return new TestHarness(runner, planRepo, planExecutor, emittedEvents, docStore);
    }

    private record TestHarness(
            CanvasAgenticRunner runner,
            AgentPlanRepository planRepo,
            CreationPlanExecutor planExecutor,
            List<AgentEvent> emittedEvents,
            Map<String, com.novanovastudio.agent.dto.AgentWorkspaceDoc> docStore) {}

    private static ToolUseBlock toolUse(String id, String name, Map<String, Object> args) {
        return new ToolUseBlock(id, name, args, JSON.toJSONString(args), null);
    }
}
