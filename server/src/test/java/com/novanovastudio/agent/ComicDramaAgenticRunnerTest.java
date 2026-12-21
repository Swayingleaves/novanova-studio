package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.service.ComicDramaService;
import com.novanovastudio.service.SkillPromptAssembler;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * {@link ComicDramaAgenticRunner} 单元测试：
 * 1. 验证多步 ReAct 工具循环（读取工作区实时状态 -> 修订镜头参数）发射 tool-batch / tool-result 与落库生效；
 * 2. 验证 ask_user_questions 挂起保留 extraContext 并支持恢复续跑、触发资产生图与返回 chargedCredits。
 */
class ComicDramaAgenticRunnerTest {

    @Test
    void shouldRunMultiStepWorkspaceReadAndUpdateShot() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-r-1")
                            .content(List.of(toolUse("call-ws-1", "comic_get_workspace_summary", Map.of())))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-r-2")
                            .content(List.of(toolUse("call-upd-1", "comic_update_shot", Map.of(
                                    "edits", List.of(Map.of(
                                            "shotRef", "s1",
                                            "shotSize", "特写",
                                            "finalPrompt", "特写林川眼神凌厉，傍晚暖橙逆光"))))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("cd-r-3")
                        .content(List.of(TextBlock.builder().text("已将镜头 s1 景别改为特写并更新最终提示词。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-comic-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ComicDramaDtos.Workspace ws = sampleWorkspace(true);
        Mockito.when(h.comicDramaService.getWorkspace("proj-1")).thenReturn(Mono.just(ws));
        Mockito.when(h.comicDramaService.saveShot(Mockito.any()))
                .thenReturn(Mono.just(ws.shots().getFirst()));
        Mockito.when(h.comicDramaService.savePrompt(Mockito.any()))
                .thenReturn(Mono.just(new ComicDramaDtos.PromptVersion(
                        "pv-1", "shot1", 2, "manual", "特写林川眼神凌厉", new JSONObject(), "m",
                        BigDecimal.ZERO, "adopted", OffsetDateTime.now())));

        ComicDramaDtos.AgentChatRequest req = new ComicDramaDtos.AgentChatRequest(
                "proj-1", "ep1", "shot1", List.of(), "把第一个镜头改成特写并重写提示词", "ch-1::deepseek");

        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-cd-1"), req, "req-cd-1")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertTrue(outcome.message().contains("特写"));

        Mockito.verify(h.comicDramaService).saveShot(Mockito.argThat(r ->
                "特写".equals(r.shot().shotSize()) && "shot1".equals(r.shot().id())));
        Mockito.verify(h.comicDramaService).savePrompt(Mockito.argThat(r ->
                "shot1".equals(r.shotId()) && r.prompt().contains("特写林川")));

        Assertions.assertTrue(h.events.stream().anyMatch(e -> "tool-batch".equals(e.type())));
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && Boolean.TRUE.equals(e.resultOk())
                        && e.resultData() != null
                        && Boolean.TRUE.equals(e.resultData().get("workspaceChanged"))));
        Assertions.assertTrue(h.events.stream().anyMatch(e -> "task-complete".equals(e.type())));
    }

    @Test
    void shouldSuspendOnAskUserQuestionsAndResumeWithAssetGenerationCredits() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-q-1")
                            .content(List.of(toolUse("call-ask-cd", "ask_user_questions", Map.of(
                                    "questions", List.of(Map.of(
                                            "id", "confirm_assets",
                                            "question", "检测到 s1 缺少资产图，确认开始生成并扣费吗？",
                                            "multiple", false,
                                            "options", List.of(
                                                    Map.of("label", "确认生成", "value", "confirm"),
                                                    Map.of("label", "暂不生成", "value", "cancel"))))))))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-q-2")
                            .content(List.of(toolUse("call-gen-av", "comic_generate_asset_images", Map.of(
                                    "shotRefs", List.of("s1")))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("cd-q-3")
                        .content(List.of(TextBlock.builder().text("已为 s1 提交 1 个缺失资产图生成任务，消耗 5 积分。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-comic-question-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ComicDramaDtos.Workspace ws = sampleWorkspace(false);
        Mockito.when(h.comicDramaService.getWorkspace("proj-1")).thenReturn(Mono.just(ws));
        Mockito.when(h.comicDramaService.createGenerationTask(Mockito.any()))
                .thenReturn(Mono.just(new ComicDramaDtos.GenerationTaskResult(
                        List.of(), 1, BigDecimal.valueOf(5))));

        ComicDramaDtos.AgentChatRequest req = new ComicDramaDtos.AgentChatRequest(
                "proj-1", "ep1", "shot1", List.of(), "帮我看看缺什么资产图", "ch-1::deepseek");

        AgenticLoopRunner.TurnOutcome waitOutcome = h.runner
                .executeTurn(1L, defaultSession("sess-cd-q"), req, "req-cd-q1")
                .block();

        Assertions.assertNotNull(waitOutcome);
        Assertions.assertEquals("waiting_user", waitOutcome.status());
        String savedJson = h.suspendedRef.get();
        Assertions.assertNotNull(savedJson);
        Assertions.assertTrue(savedJson.contains("proj-1"));
        Assertions.assertTrue(h.events.stream().anyMatch(e -> "ask-user-question".equals(e.type())));

        AgentSession suspendedSession = new AgentSession(
                "sess-cd-q", 1L, "漫剧对话", AgentSession.PROFILE_COMIC_DRAMA,
                List.of(), List.of(), h.timelineRef.get(), savedJson,
                OffsetDateTime.now(), OffsetDateTime.now());

        ComicDramaDtos.SubmitQuestionAnswersRequest resumeReq = new ComicDramaDtos.SubmitQuestionAnswersRequest(
                "proj-1", "sess-cd-q", "call-ask-cd", false,
                List.of(Map.of("questionId", "confirm_assets", "selectedValues", List.of("confirm"))),
                "ep1", "shot1", List.of(), "ch-1::deepseek", null);

        AgenticLoopRunner.TurnOutcome resumeOutcome = h.runner
                .executeResume(1L, suspendedSession, resumeReq, "req-cd-q2")
                .block();

        Assertions.assertNotNull(resumeOutcome);
        Assertions.assertEquals("success", resumeOutcome.status());
        Assertions.assertTrue(resumeOutcome.message().contains("5 积分"));

        ArgumentCaptor<ComicDramaDtos.CreateGenerationTaskRequest> genCaptor =
                ArgumentCaptor.forClass(ComicDramaDtos.CreateGenerationTaskRequest.class);
        Mockito.verify(h.comicDramaService).createGenerationTask(genCaptor.capture());
        Assertions.assertEquals("assetVersion", genCaptor.getValue().targetType());
        Assertions.assertEquals(List.of("av1"), genCaptor.getValue().targetIds());
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && e.resultData() != null
                        && "5".equals(String.valueOf(e.resultData().get("chargedCredits")))));
    }

    @Test
    void shouldExposeActiveTurnSnapshotWhileRunningAndClearAfterCompletion() throws Exception {
        CountDownLatch toolEntered = new CountDownLatch(1);
        CountDownLatch releaseTool = new CountDownLatch(1);
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-act-1")
                            .content(List.of(toolUse("call-cd-shot", "comic_update_shot", Map.of(
                                    "edits", List.of(Map.of(
                                            "shotRef", "s1",
                                            "visualDescription", "暴雨中孤身立于城楼"))))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("cd-act-2")
                        .content(List.of(TextBlock.builder().text("已更新镜头 s1 画面描述。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-cd-active-model";
            }
        };

        Harness h = newHarness(fakeModel);
        AgentSession session = defaultSession("sess-cd-active");
        Mockito.when(h.sessionService.findSession(1L, "sess-cd-active")).thenReturn(Mono.just(session));
        Mockito.when(h.comicDramaService.getWorkspace("proj-1")).thenReturn(Mono.just(sampleWorkspace(true)));
        Mockito.when(h.comicDramaService.saveShot(Mockito.any()))
                .thenReturn(Mono.defer(() -> {
                    toolEntered.countDown();
                    try {
                        Assertions.assertTrue(releaseTool.await(5, TimeUnit.SECONDS));
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                    return Mono.just(sampleWorkspace(true).shots().getFirst());
                }).subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic()));

        ComicDramaDtos.AgentChatRequest req = new ComicDramaDtos.AgentChatRequest(
                "proj-1", "ep1", "shot1", List.of(),
                "把镜头 s1 的画面描述改成暴雨中孤身立于城楼", "ch-1::deepseek");

        ComicDramaDtos.AgentStreamStartResponse started = h.runner.startTurn(1L, "sess-cd-active", req).block();
        Assertions.assertNotNull(started);
        Assertions.assertTrue(toolEntered.await(5, TimeUnit.SECONDS));

        ComicDramaDtos.ActiveAgentTurn activeTurn = h.runner.getActiveTurn(1L, "sess-cd-active");
        Assertions.assertNotNull(activeTurn);
        Assertions.assertEquals(started.requestId(), activeTurn.requestId());
        Assertions.assertEquals("running", activeTurn.status());
        Assertions.assertFalse(activeTurn.liveTimeline().isEmpty());
        Assertions.assertNull(h.runner.getActiveTurn(2L, "sess-cd-active"));

        releaseTool.countDown();
        long deadline = System.currentTimeMillis() + 5000;
        while (h.runner.getActiveTurn(1L, "sess-cd-active") != null && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        Assertions.assertNull(h.runner.getActiveTurn(1L, "sess-cd-active"));
    }

    @Test
    void shouldEmitCanceledEventWithRequestIdWhenCancelTurnCalled() throws Exception {
        CountDownLatch streamStarted = new CountDownLatch(1);
        Model hangingModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                return Flux.never();
            }

            @Override
            public String getModelName() {
                return "fake-comic-hanging-model";
            }
        };

        Harness h = newHarness(hangingModel);
        AgentSession session = defaultSession("sess-cd-cancel");
        Mockito.when(h.sessionService.findSession(1L, "sess-cd-cancel")).thenReturn(Mono.just(session));
        Mockito.when(h.comicDramaService.getWorkspace("proj-1")).thenAnswer(inv -> {
            streamStarted.countDown();
            return Mono.just(sampleWorkspace(true));
        });

        ComicDramaDtos.AgentChatRequest req = new ComicDramaDtos.AgentChatRequest(
                "proj-1", "ep1", "shot1", List.of(), "帮我分析一下分镜节奏", "ch-1::deepseek");
        ComicDramaDtos.AgentStreamStartResponse started = h.runner.startTurn(1L, "sess-cd-cancel", req).block();
        Assertions.assertNotNull(started);
        Assertions.assertTrue(streamStarted.await(5, TimeUnit.SECONDS));

        // 非归属用户取消不应误停回合或发射 canceled 事件
        h.runner.cancelTurn(2L, "sess-cd-cancel").block();
        Assertions.assertTrue(h.events.stream().noneMatch(e -> "canceled".equals(e.type())));
        Assertions.assertNotNull(h.runner.getActiveTurn(1L, "sess-cd-cancel"));

        // 归属用户取消应终止流式订阅并发射带 requestId 的 canceled 事件
        h.runner.cancelTurn(1L, "sess-cd-cancel").block();
        long deadline = System.currentTimeMillis() + 5000;
        while (h.runner.getActiveTurn(1L, "sess-cd-cancel") != null && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        Assertions.assertNull(h.runner.getActiveTurn(1L, "sess-cd-cancel"));
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "canceled".equals(e.type())
                        && "sess-cd-cancel".equals(e.sessionId())
                        && started.requestId().equals(e.requestId())));
    }

    @Test
    void shouldFilterAssetGenerationByRefTypeAndNameWithoutSubmittingUnmatchedAssets() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-flt-1")
                            .content(List.of(toolUse("call-flt-ref", "comic_generate_asset_images", Map.of(
                                    "shotRefs", List.of("s1"),
                                    "assetRefs", List.of("a1")))))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-flt-2")
                            .content(List.of(toolUse("call-flt-type", "comic_generate_asset_images", Map.of(
                                    "shotRefs", List.of("s1"),
                                    "assetTypes", List.of("scene")))))
                            .build());
                }
                if (step == 3) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-flt-3")
                            .content(List.of(toolUse("call-flt-name", "comic_generate_asset_images", Map.of(
                                    "shotRefs", List.of("s1"),
                                    "assetNames", List.of("陆辰")))))
                            .build());
                }
                if (step == 4) {
                    return Flux.just(ChatResponse.builder()
                            .id("cd-flt-4")
                            .content(List.of(toolUse("call-flt-miss", "comic_generate_asset_images", Map.of(
                                    "shotRefs", List.of("s1"),
                                    "assetNames", List.of("不存在角色")))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("cd-flt-5")
                        .content(List.of(TextBlock.builder().text("已按条件筛选处理。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-comic-filter-model";
            }
        };

        Harness h = newHarness(fakeModel);

        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "测试漫剧", "comicDrama", "末世", "梗概", "简介", 60, 1, "", "", "", "", "");
        ScriptDtos.ProjectDetail scriptProject = new ScriptDtos.ProjectDetail(
                "proj-1", null, overview, List.of(), List.of(), List.of(), List.of(),
                null, List.of(), List.of(), List.of(), "draft", 50, true, 1L, null, null, "");
        ComicDramaDtos.ProductionSettings settings = new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "portrait", "9:16", "国漫3D", "现代", "抖音", "短剧");
        ComicDramaDtos.ProductionProgress progress = new ComicDramaDtos.ProductionProgress(1, 0, 2, 0, 0, 0);
        ComicDramaDtos.Readiness readiness = new ComicDramaDtos.Readiness("proj-1", false, List.of());
        ComicDramaDtos.Asset charAsset = new ComicDramaDtos.Asset(
                "asset-char", "character", null, "陆辰", "主角", new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.Asset sceneAsset = new ComicDramaDtos.Asset(
                "asset-scene", "scene", null, "血色废墟", "场景", new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.Shot s1 = new ComicDramaDtos.Shot(
                "shot1", "ep1", null, "", 1, 0, BigDecimal.valueOf(5), "中景", "", "画面", "动作",
                "固定", "暖光", "台词", "", "", false, "ready", List.of("av-char", "av-scene"), 1L, null, null);
        ComicDramaDtos.Workspace ws = new ComicDramaDtos.Workspace(
                "proj-1", "proj-1", scriptProject, settings, 1L, 50, progress, readiness,
                List.of(charAsset, sceneAsset), List.of(s1), List.of(), List.of(), List.of(), List.of(),
                List.of(), List.of(), 0, List.of(), List.of());

        ComicDramaDtos.AssetVersion vChar = new ComicDramaDtos.AssetVersion(
                "av-char", "asset-char", "默认", "base", "", List.of(), new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.AssetVersion vScene = new ComicDramaDtos.AssetVersion(
                "av-scene", "asset-scene", "默认", "base", "", List.of(), new JSONObject(), "active", 1L, null, null);

        Mockito.when(h.comicDramaService.getWorkspace("proj-1")).thenReturn(Mono.just(ws));
        Mockito.when(h.repo.listAssetVersionsByIds(Mockito.eq("proj-1"), Mockito.anyList()))
                .thenReturn(Flux.just(vChar, vScene));
        Mockito.when(h.comicDramaService.createGenerationTask(Mockito.any()))
                .thenReturn(Mono.just(new ComicDramaDtos.GenerationTaskResult(
                        List.of(), 1, BigDecimal.ONE)));

        ComicDramaDtos.AgentChatRequest req = new ComicDramaDtos.AgentChatRequest(
                "proj-1", "ep1", "shot1", List.of(), "只生成陆辰和血色废墟，分别测试筛选", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-cd-flt"), req, "req-cd-flt")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());

        ArgumentCaptor<ComicDramaDtos.CreateGenerationTaskRequest> captor =
                ArgumentCaptor.forClass(ComicDramaDtos.CreateGenerationTaskRequest.class);
        Mockito.verify(h.comicDramaService, Mockito.times(3)).createGenerationTask(captor.capture());
        List<ComicDramaDtos.CreateGenerationTaskRequest> calls = captor.getAllValues();
        Assertions.assertEquals(List.of("av-char"), calls.get(0).targetIds());
        Assertions.assertEquals(List.of("av-scene"), calls.get(1).targetIds());
        Assertions.assertEquals(List.of("av-char"), calls.get(2).targetIds());
    }

    private Harness newHarness(Model fakeModel) {
        AgentScopeModelFactory modelFactory = Mockito.mock(AgentScopeModelFactory.class);
        SkillPromptAssembler skillAssembler = Mockito.mock(SkillPromptAssembler.class);
        AgentSessionService sessionService = Mockito.mock(AgentSessionService.class);
        AgentEventEmitter eventEmitter = Mockito.mock(AgentEventEmitter.class);
        AgentExecutionRegistry execRegistry = new AgentExecutionRegistry();
        ComicDramaRepository repo = Mockito.mock(ComicDramaRepository.class);
        ComicDramaService cdService = Mockito.mock(ComicDramaService.class);

        Mockito.when(modelFactory.resolveBillableTextModel(Mockito.any(), Mockito.any()))
                .thenReturn(Mono.just(new AgentScopeModelFactory.TextModelSelection(
                        fakeModel, "ch-1", "ch-1::deepseek", "deepseek", "openai", BigDecimal.ZERO, 0L)));
        Mockito.when(skillAssembler.normalizeNumericIds(Mockito.any())).thenReturn(null);
        Mockito.when(skillAssembler.resolveEffectiveSkillIds(Mockito.any(), Mockito.anyList())).thenReturn(List.of());
        Mockito.when(skillAssembler.resolve(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList(), Mockito.anyBoolean()))
                .thenReturn(Mono.just(SkillPromptAssembler.ResolvedSkills.empty()));

        ComicDramaDtos.AssetVersion av1 = new ComicDramaDtos.AssetVersion(
                "av1", "asset1", "默认", "default", "", List.of(), new JSONObject(), "active", 1L, null, null);
        Mockito.when(repo.listAssetVersionsByIds(Mockito.anyString(), Mockito.anyList())).thenReturn(Flux.just(av1));

        List<AgentEvent> events = new CopyOnWriteArrayList<>();
        Mockito.doAnswer(inv -> {
            events.add(inv.getArgument(1));
            return null;
        }).when(eventEmitter).emit(Mockito.anyLong(), Mockito.any());

        AtomicReference<String> suspendedRef = new AtomicReference<>();
        AtomicReference<List<AgentTimelineItem>> timelineRef = new AtomicReference<>(List.of());
        Mockito.when(sessionService.appendUserMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.updateSuspendedState(Mockito.anyLong(), Mockito.anyString(), Mockito.any()))
                .thenAnswer(inv -> {
                    suspendedRef.set(inv.getArgument(2));
                    return Mono.empty();
                });
        Mockito.when(sessionService.updateSessionTimeline(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList()))
                .thenAnswer(inv -> {
                    timelineRef.set(inv.getArgument(2));
                    return Mono.empty();
                });

        AgenticLoopRunner loopRunner = Mockito.spy(new AgenticLoopRunner(sessionService, eventEmitter, execRegistry));
        Mockito.doReturn(Mono.just(new AgenticLoopRunner.ConfiguredModelCatalog(
                true,
                List.of(new CanvasAgenticTools.ConfiguredModelOption(
                        "ch-img::agnes-image", "agnes-image", "Agnes Image", "image",
                        "ch-img", "Agnes", true, List.of(), null, null, "默认生图")))))
                .when(loopRunner).loadConfiguredModelCatalog();
        ComicDramaAgenticRunner runner = new ComicDramaAgenticRunner(
                modelFactory, skillAssembler, sessionService, eventEmitter, execRegistry,
                loopRunner, repo, cdService);
        return new Harness(runner, sessionService, repo, cdService, events, suspendedRef, timelineRef);
    }

    private ComicDramaDtos.Workspace sampleWorkspace(boolean readyAsset) {
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "测试漫剧", "comicDrama", "都市", "梗概", "简介", 60, 1, "", "", "", "", "");
        ScriptDtos.ProjectDetail scriptProject = new ScriptDtos.ProjectDetail(
                "proj-1", null, overview, List.of(), List.of(), List.of(), List.of(),
                null, List.of(), List.of(), List.of(), "draft", 50, true, 1L, null, null, "");
        ComicDramaDtos.ProductionSettings settings = new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "portrait", "9:16", "国漫3D", "现代", "抖音", "短剧");
        ComicDramaDtos.ProductionProgress progress = new ComicDramaDtos.ProductionProgress(1, readyAsset ? 1 : 0, 1, 0, 0, 0);
        ComicDramaDtos.Readiness readiness = new ComicDramaDtos.Readiness("proj-1", true, List.of());
        ComicDramaDtos.Asset a1 = new ComicDramaDtos.Asset(
                "asset1", "character", null, "林川", "主角", new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.Shot s1 = new ComicDramaDtos.Shot(
                "shot1", "ep1", null, "", 1, 0, BigDecimal.valueOf(5), "中景", "", "画面", "动作",
                "固定", "暖光", "台词", "", "", false, "ready", List.of("av1"), 1L, null, null);
        List<ComicDramaDtos.MediaResult> media = readyAsset
                ? List.of(new ComicDramaDtos.MediaResult(
                        "m1", "assetVersion", "av1", "image", "t1", new JSONObject(),
                        JSONObject.of("items", List.of(JSONObject.of("url", "https://cdn/av1.png"))),
                        "completed", true, "", OffsetDateTime.now(), OffsetDateTime.now()))
                : List.of();
        return new ComicDramaDtos.Workspace(
                "proj-1", "proj-1", scriptProject, settings, 1L, 50, progress, readiness,
                List.of(a1), List.of(s1), List.of(), List.of(), media, List.of(),
                List.of(), List.of(), 0, List.of(), List.of());
    }

    private AgentSession defaultSession(String sessionId) {
        return new AgentSession(sessionId, 1L, "漫剧制片助手", AgentSession.PROFILE_COMIC_DRAMA,
                List.of(), List.of(), List.of(), null, OffsetDateTime.now(), OffsetDateTime.now());
    }

    private static ToolUseBlock toolUse(String id, String name, Map<String, Object> args) {
        return new ToolUseBlock(id, name, args, JSON.toJSONString(args), null);
    }

    private record Harness(
            ComicDramaAgenticRunner runner,
            AgentSessionService sessionService,
            ComicDramaRepository repo,
            ComicDramaService comicDramaService,
            List<AgentEvent> events,
            AtomicReference<String> suspendedRef,
            AtomicReference<List<AgentTimelineItem>> timelineRef) {}
}
