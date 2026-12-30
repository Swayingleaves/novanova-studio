package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.ScriptRepository;
import com.novanovastudio.service.ScriptAgentService;
import com.novanovastudio.service.ScriptService;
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
import org.mockito.Mockito;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * {@link ScriptAgenticRunner} 单元测试：
 * 1. 验证多步 ReAct 工具循环（读取项目状态 -> 保存概览）发射 tool-batch / tool-result 与落库生效；
 * 2. 验证 ask_user_questions 挂起保留 extraContext 并支持恢复续跑、触发正式草稿生成并返回 chargedCredits。
 */
class ScriptAgenticRunnerTest {

    @Test
    void shouldRunMultiStepScriptReadAndSaveOverview() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("sc-r-1")
                            .content(List.of(toolUse("call-sum-1", "script_get_project_summary", Map.of())))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("sc-r-2")
                            .content(List.of(toolUse("call-ov-1", "script_save_overview", Map.of(
                                    "logline", "废材掌门意外继承天机账本，一笔笔讨回宗门血债",
                                    "theme", "因果清算"))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("sc-r-3")
                        .content(List.of(TextBlock.builder().text("已为你更新并保存故事概览。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-script-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ScriptDtos.ProjectDetail project = sampleProject();
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(project));
        Mockito.when(h.scriptService.saveOverview(Mockito.any()))
                .thenReturn(Mono.just(new ScriptDtos.MutationResult(2L, "overview", 25, OffsetDateTime.now())));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "overview", null, null, null, null,
                "帮我把讨债宗门的一句话创意写进概览", "ch-1::deepseek");

        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-sc-1"), req, "req-sc-1")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertTrue(outcome.message().contains("故事概览"));
        Mockito.verify(h.scriptService).saveOverview(Mockito.argThat(r ->
                "sc-proj-1".equals(r.projectId())
                        && r.overview().logline().contains("天机账本")));
        Assertions.assertTrue(h.events.stream().anyMatch(e -> "tool-batch".equals(e.type())));
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && Boolean.TRUE.equals(e.resultOk())
                        && e.resultData() != null
                        && Boolean.TRUE.equals(e.resultData().get("workspaceChanged"))));
    }

    @Test
    void shouldSuspendOnAskUserQuestionsAndResumeWithGenerateDraftCredits() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("sc-q-1")
                            .content(List.of(toolUse("call-ask-sc", "ask_user_questions", Map.of(
                                    "questions", List.of(Map.of(
                                            "id", "confirm_outline",
                                            "question", "确认耗费文本额度生成故事大纲审核草稿吗？",
                                            "multiple", false,
                                            "options", List.of(
                                                    Map.of("label", "确认生成", "value", "confirm"),
                                                    Map.of("label", "再讨论一下", "value", "cancel"))))))))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("sc-q-2")
                            .content(List.of(toolUse("call-draft-1", "script_generate_draft", Map.of(
                                    "actionType", "outline",
                                    "instruction", "按三幕式强冲突结构起草大纲"))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("sc-q-3")
                        .content(List.of(TextBlock.builder().text("已生成大纲审核草稿，本次消耗 1.5 积分。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-script-q-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ScriptDtos.ProjectDetail project = sampleProject();
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(project));
        Mockito.when(h.scriptAgentService.generateDraft(Mockito.any()))
                .thenReturn(Mono.just(new ScriptDtos.AiDraft(
                        "draft-1", "sc-proj-1", "outline", "outline", "", 1L,
                        "按三幕式强冲突结构起草大纲", new JSONObject(), new JSONObject(),
                        "ch-1::deepseek", BigDecimal.valueOf(1.5), "pending", OffsetDateTime.now())));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "outline", null, null, null, null,
                "帮我出个故事大纲草稿", "ch-1::deepseek");

        AgenticLoopRunner.TurnOutcome waitOutcome = h.runner
                .executeTurn(1L, defaultSession("sess-sc-q"), req, "req-sc-q1")
                .block();

        Assertions.assertNotNull(waitOutcome);
        Assertions.assertEquals("waiting_user", waitOutcome.status());
        String savedJson = h.suspendedRef.get();
        Assertions.assertNotNull(savedJson);
        Assertions.assertTrue(savedJson.contains("sc-proj-1"));
        Assertions.assertTrue(h.events.stream().anyMatch(e -> "ask-user-question".equals(e.type())));

        AgentSession suspendedSession = new AgentSession(
                "sess-sc-q", 1L, "剧本编剧助手", AgentSession.PROFILE_SCRIPT,
                List.of(), List.of(), h.timelineRef.get(), savedJson,
                OffsetDateTime.now(), OffsetDateTime.now());

        ScriptDtos.SubmitQuestionAnswersRequest resumeReq = new ScriptDtos.SubmitQuestionAnswersRequest(
                "sc-proj-1", "sess-sc-q", "call-ask-sc", false,
                List.of(Map.of("questionId", "confirm_outline", "selectedValues", List.of("confirm"))),
                "outline", null, null, null, null, "ch-1::deepseek", null);

        AgenticLoopRunner.TurnOutcome resumeOutcome = h.runner
                .executeResume(1L, suspendedSession, resumeReq, "req-sc-q2")
                .block();

        Assertions.assertNotNull(resumeOutcome);
        Assertions.assertEquals("success", resumeOutcome.status());
        Assertions.assertTrue(resumeOutcome.message().contains("1.5"));
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && e.resultData() != null
                        && "draft-1".equals(e.resultData().get("draftId"))
                        && "1.5".equals(String.valueOf(e.resultData().get("chargedCredits")))));
        String persistedMeta = h.assistantMetaRef.get();
        Assertions.assertNotNull(persistedMeta);
        Assertions.assertTrue(persistedMeta.contains("draftIds"));
        Assertions.assertTrue(persistedMeta.contains("draft-1"));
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
                            .id("sc-act-1")
                            .content(List.of(toolUse("call-act-draft", "script_generate_draft", Map.of(
                                    "actionType", "outline",
                                    "instruction", "先起草三幕结构"))))
                            .build());
                }
                return Flux.just(
                        ChatResponse.builder()
                                .id("sc-act-2")
                                .content(List.of(TextBlock.builder().text("已生成大纲草稿。").build()))
                                .build());
            }

            @Override
            public String getModelName() {
                return "fake-script-active-model";
            }
        };

        Harness h = newHarness(fakeModel);
        AgentSession session = defaultSession("sess-sc-active");
        Mockito.when(h.sessionService.findSession(1L, "sess-sc-active")).thenReturn(Mono.just(session));
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(sampleProject()));
        Mockito.when(h.scriptAgentService.generateDraft(Mockito.any()))
                .thenReturn(Mono.defer(() -> {
                    toolEntered.countDown();
                    try {
                        Assertions.assertTrue(releaseTool.await(5, TimeUnit.SECONDS));
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                    return Mono.just(new ScriptDtos.AiDraft(
                            "draft-live-1", "sc-proj-1", "outline", "outline", "", 1L,
                            "先起草三幕结构", new JSONObject(), new JSONObject(),
                            "ch-1::deepseek", BigDecimal.ONE, "pending", OffsetDateTime.now()));
                }).subscribeOn(reactor.core.scheduler.Schedulers.boundedElastic()));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "outline", null, null, null, null,
                "帮我生成一个大纲草稿", "ch-1::deepseek");

        ScriptDtos.AgentStreamStartResponse started = h.runner.startTurn(1L, "sess-sc-active", req).block();
        Assertions.assertNotNull(started);
        Assertions.assertTrue(toolEntered.await(5, TimeUnit.SECONDS));

        ScriptDtos.ActiveAgentTurn activeTurn = h.runner.getActiveTurn(1L, "sess-sc-active");
        Assertions.assertNotNull(activeTurn);
        Assertions.assertEquals(started.requestId(), activeTurn.requestId());
        Assertions.assertEquals("running", activeTurn.status());
        Assertions.assertFalse(activeTurn.liveTimeline().isEmpty());
        Assertions.assertNull(h.runner.getActiveTurn(2L, "sess-sc-active"));

        releaseTool.countDown();
        long deadline = System.currentTimeMillis() + 5000;
        while (h.runner.getActiveTurn(1L, "sess-sc-active") != null && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        Assertions.assertNull(h.runner.getActiveTurn(1L, "sess-sc-active"));
        Assertions.assertTrue(h.assistantMetaRef.get() != null && h.assistantMetaRef.get().contains("draft-live-1"));
    }

    @Test
    void shouldForwardTargetEpisodeCountAndReturnRealEpisodeSummary() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                if (turn.incrementAndGet() == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("sc-ep-1")
                            .content(List.of(toolUse("call-ep-plan", "script_generate_draft", Map.of(
                                    "actionType", "episodePlan",
                                    "targetEpisodeCount", 20,
                                    "episodeDurationSeconds", 90,
                                    "instruction", "重写分集，先规划20集"))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("sc-ep-2")
                        .content(List.of(TextBlock.builder().text("已生成分集草稿。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-script-episode-model";
            }
        };

        Harness h = newHarness(fakeModel);
        AgentSession session = defaultSession("sess-sc-ep");
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(sampleProject()));
        org.mockito.ArgumentCaptor<ScriptDtos.GenerateDraftRequest> reqCaptor =
                org.mockito.ArgumentCaptor.forClass(ScriptDtos.GenerateDraftRequest.class);
        JSONObject draftData = JSONObject.parseObject("""
                {"episodes":[
                  {"id":"ep-1","episodeNumber":1,"title":"睁眼","summary":"主角醒来发现异样","keyEvents":"","mainConflict":"","climax":"","endingHook":"","targetDurationSeconds":90,"completionStatus":"planning","sortOrder":0},
                  {"id":"ep-2","episodeNumber":2,"title":"征召","summary":"净化署下达征召令","keyEvents":"","mainConflict":"","climax":"","endingHook":"","targetDurationSeconds":90,"completionStatus":"planning","sortOrder":1}
                ]}
                """);
        Mockito.when(h.scriptAgentService.generateDraft(reqCaptor.capture()))
                .thenReturn(Mono.just(new ScriptDtos.AiDraft(
                        "draft-ep-1", "sc-proj-1", "episodePlan", "episodes", "", 1L,
                        "重写分集，先规划20集", new JSONObject(), draftData,
                        "ch-1::deepseek", BigDecimal.valueOf(0.18), "pending", OffsetDateTime.now())));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "episodes", null, null, null, null,
                "重写分集，先写个20集吧", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, session, req, "req-sc-ep")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertEquals(20, reqCaptor.getValue().targetEpisodeCount());
        Assertions.assertEquals(90, reqCaptor.getValue().episodeDurationSeconds());
        AgentEvent toolEvent = h.events.stream()
                .filter(e -> "tool-result".equals(e.type()) && "call-ep-plan".equals(e.callId()))
                .findFirst().orElseThrow();
        JSONObject summary = JSON.parseObject(JSON.toJSONString(toolEvent.resultData().get("draftSummary")));
        Assertions.assertEquals(2, summary.getIntValue("episodeCount"));
        Assertions.assertEquals(90, summary.getIntValue("episodeDurationSeconds"));
        Assertions.assertEquals("睁眼", summary.getJSONArray("episodes").getJSONObject(0).getString("title"));
        Assertions.assertEquals("征召", summary.getJSONArray("episodes").getJSONObject(1).getString("title"));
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
                return "fake-script-hanging-model";
            }
        };

        Harness h = newHarness(hangingModel);
        AgentSession session = defaultSession("sess-sc-cancel");
        Mockito.when(h.sessionService.findSession(1L, "sess-sc-cancel")).thenReturn(Mono.just(session));
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenAnswer(inv -> {
            streamStarted.countDown();
            return Mono.just(sampleProject());
        });

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "overview", null, null, null, null,
                "剧本你觉得写得怎么样？", "ch-1::deepseek");
        ScriptDtos.AgentStreamStartResponse started = h.runner.startTurn(1L, "sess-sc-cancel", req).block();
        Assertions.assertNotNull(started);
        Assertions.assertTrue(streamStarted.await(5, TimeUnit.SECONDS));

        // 非归属用户取消不应误停回合或发射 canceled 事件
        h.runner.cancelTurn(2L, "sess-sc-cancel").block();
        Assertions.assertTrue(h.events.stream().noneMatch(e -> "canceled".equals(e.type())));
        Assertions.assertNotNull(h.runner.getActiveTurn(1L, "sess-sc-cancel"));

        // 归属用户取消应终止流式订阅并发射带 requestId 的 canceled 事件
        h.runner.cancelTurn(1L, "sess-sc-cancel").block();
        long deadline = System.currentTimeMillis() + 5000;
        while (h.runner.getActiveTurn(1L, "sess-sc-cancel") != null && System.currentTimeMillis() < deadline) {
            Thread.sleep(20);
        }
        Assertions.assertNull(h.runner.getActiveTurn(1L, "sess-sc-cancel"));
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "canceled".equals(e.type())
                        && "sess-sc-cancel".equals(e.sessionId())
                        && started.requestId().equals(e.requestId())));
    }

    @Test
    void shouldClearMultipleSectionsSequentiallyWithRevisionChaining() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                if (turn.incrementAndGet() == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("sc-clr-1")
                            .content(List.of(toolUse("call-clr-1", "script_clear_sections", Map.of(
                                    "sections", List.of("world", "characters", "outline", "episodes")))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("sc-clr-2")
                        .content(List.of(TextBlock.builder().text("已按安全依赖顺序清空全部目标板块。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-script-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ScriptDtos.ProjectDetail project = richProject();
        List<String> callOrder = new CopyOnWriteArrayList<>();
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(project));
        Mockito.when(h.scriptService.deleteEpisode(Mockito.any())).thenAnswer(inv -> {
            ScriptDtos.DeleteEpisodeRequest req = inv.getArgument(0);
            callOrder.add("deleteEpisode:" + req.episodeId() + "@rev" + req.expectedRevision());
            return Mono.just(new ScriptDtos.MutationResult(req.expectedRevision() + 1, "episodes", 10, OffsetDateTime.now()));
        });
        Mockito.when(h.scriptService.saveOutline(Mockito.any())).thenAnswer(inv -> {
            ScriptDtos.SaveOutlineRequest req = inv.getArgument(0);
            callOrder.add("saveOutline:s" + req.sections().size() + ",e" + req.events().size() + "@rev" + req.expectedRevision());
            return Mono.just(new ScriptDtos.MutationResult(req.expectedRevision() + 1, "outline", 5, OffsetDateTime.now()));
        });
        Mockito.when(h.scriptService.saveCharacters(Mockito.any())).thenAnswer(inv -> {
            ScriptDtos.SaveCharactersRequest req = inv.getArgument(0);
            callOrder.add("saveCharacters:c" + req.characters().size() + ",r" + req.relations().size() + "@rev" + req.expectedRevision());
            return Mono.just(new ScriptDtos.MutationResult(req.expectedRevision() + 1, "characters", 2, OffsetDateTime.now()));
        });
        Mockito.when(h.scriptService.saveWorld(Mockito.any())).thenAnswer(inv -> {
            ScriptDtos.SaveWorldRequest req = inv.getArgument(0);
            callOrder.add("saveWorld:i" + req.worldItems().size() + ",l" + req.locations().size() + "@rev" + req.expectedRevision());
            return Mono.just(new ScriptDtos.MutationResult(req.expectedRevision() + 1, "world", 0, OffsetDateTime.now()));
        });

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "episodes", null, null, null, null,
                "我已确认清空所有集、大纲、人物、世界观与地点", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-sc-clear"), req, "req-sc-clear")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertEquals(List.of(
                "deleteEpisode:ep-1@rev1",
                "deleteEpisode:ep-2@rev2",
                "saveOutline:s0,e0@rev3",
                "saveCharacters:c0,r0@rev4",
                "saveWorld:i0,l0@rev5"), callOrder);
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && Boolean.TRUE.equals(e.resultOk())
                        && e.resultData() != null
                        && Boolean.TRUE.equals(e.resultData().get("workspaceChanged"))));
    }

    @Test
    void shouldDeleteScenesCharactersWorldAndClearOutlineViaDedicatedTools() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                return switch (step) {
                    case 1 -> Flux.just(ChatResponse.builder().id("dt-1").content(List.of(
                            toolUse("c-ds", "script_delete_scenes", Map.of("episodeRef", "ep1", "sceneRefs", List.of("sc1"))))).build());
                    case 2 -> Flux.just(ChatResponse.builder().id("dt-2").content(List.of(
                            toolUse("c-dc", "script_delete_characters", Map.of("names", List.of("林晚"))))).build());
                    case 3 -> Flux.just(ChatResponse.builder().id("dt-3").content(List.of(
                            toolUse("c-dw", "script_delete_world", Map.of("deleteAll", true)))).build());
                    case 4 -> Flux.just(ChatResponse.builder().id("dt-4").content(List.of(
                            toolUse("c-co", "script_clear_outline", Map.of()))).build());
                    case 5 -> Flux.just(ChatResponse.builder().id("dt-5").content(List.of(
                            toolUse("c-so", "script_save_outline", Map.of("sections", List.of())))).build());
                    default -> Flux.just(ChatResponse.builder().id("dt-6").content(List.of(
                            TextBlock.builder().text("各项删除与清空操作已完成。").build())).build());
                };
            }

            @Override
            public String getModelName() {
                return "fake-script-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ScriptDtos.ProjectDetail project = richProject();
        ScriptDtos.EpisodeSummary ep1 = project.episodes().getFirst();
        ScriptDtos.Scene sc1 = new ScriptDtos.Scene("sc-1", "loc-1", 1, "第一场", "interior", "夜", "", "", "", "", "", 0, List.of("char-1"), List.of());
        ScriptDtos.Scene sc2 = new ScriptDtos.Scene("sc-2", "loc-1", 2, "第二场", "interior", "夜", "", "", "", "", "", 1, List.of("char-1"), List.of());
        ScriptDtos.Scene sc3 = new ScriptDtos.Scene("sc-3", "loc-1", 3, "第三场", "exterior", "雨", "", "", "", "", "", 2, List.of("char-2"), List.of());
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(project));
        Mockito.when(h.scriptService.getEpisode("sc-proj-1", "ep-1"))
                .thenReturn(Mono.just(new ScriptDtos.EpisodeDetail(ep1, List.of(sc1, sc2, sc3))));
        Mockito.when(h.scriptService.saveEpisode(Mockito.any()))
                .thenReturn(Mono.just(new ScriptDtos.MutationResult(2L, "episodes", 15, OffsetDateTime.now())));
        Mockito.when(h.scriptService.saveCharacters(Mockito.any()))
                .thenReturn(Mono.just(new ScriptDtos.MutationResult(3L, "characters", 10, OffsetDateTime.now())));
        Mockito.when(h.scriptService.saveWorld(Mockito.any()))
                .thenReturn(Mono.just(new ScriptDtos.MutationResult(4L, "world", 5, OffsetDateTime.now())));
        Mockito.when(h.scriptService.saveOutline(Mockito.any()))
                .thenReturn(Mono.just(new ScriptDtos.MutationResult(5L, "outline", 0, OffsetDateTime.now())));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "episodes", "ep-1", null, null, null,
                "执行分项删除与清空测试", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-sc-del-tools"), req, "req-sc-del-tools")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        // 场次删除后剩余 sc2/sc3 应连续重排为 sceneNumber 1,2 / sortOrder 0,1
        Mockito.verify(h.scriptService).saveEpisode(Mockito.argThat(r ->
                r.episodeDetail().scenes().size() == 2
                        && "sc-2".equals(r.episodeDetail().scenes().get(0).id())
                        && r.episodeDetail().scenes().get(0).sceneNumber() == 1
                        && r.episodeDetail().scenes().get(0).sortOrder() == 0
                        && "sc-3".equals(r.episodeDetail().scenes().get(1).id())
                        && r.episodeDetail().scenes().get(1).sceneNumber() == 2
                        && r.episodeDetail().scenes().get(1).sortOrder() == 1));
        // 删除林晚后仅剩沈砚，且指向林晚的人物关系被自动清理
        Mockito.verify(h.scriptService).saveCharacters(Mockito.argThat(r ->
                r.characters().size() == 1
                        && "沈砚".equals(r.characters().getFirst().name())
                        && r.relations().isEmpty()));
        // 世界观 deleteAll 清空基础设定、规则条目与地点
        Mockito.verify(h.scriptService).saveWorld(Mockito.argThat(r ->
                "".equals(r.worldSetting().era())
                        && "".equals(r.worldSetting().overallTone())
                        && r.worldItems().isEmpty()
                        && r.locations().isEmpty()));
        // script_clear_outline 与 script_save_outline(sections=[]) 均允许清空结构段和事件
        Mockito.verify(h.scriptService, Mockito.times(2)).saveOutline(Mockito.argThat(r ->
                r.sections().isEmpty() && r.events().isEmpty()));
    }

    @Test
    void shouldRejectUnknownRefsAndNoOpWorldDelete() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                return switch (turn.incrementAndGet()) {
                    case 1 -> Flux.just(ChatResponse.builder().id("rj-1").content(List.of(
                            toolUse("c-bad-ep", "script_delete_scenes", Map.of("episodeRef", "ep99", "deleteAll", true)))).build());
                    case 2 -> Flux.just(ChatResponse.builder().id("rj-2").content(List.of(
                            toolUse("c-bad-world", "script_delete_world", Map.of("locationNames", List.of("不存在的地点"))))).build());
                    default -> Flux.just(ChatResponse.builder().id("rj-3").content(List.of(
                            TextBlock.builder().text("已拦截无效引用并避免空写。").build())).build());
                };
            }

            @Override
            public String getModelName() {
                return "fake-script-model";
            }
        };

        Harness h = newHarness(fakeModel);
        ScriptDtos.ProjectDetail project = richProject();
        Mockito.when(h.scriptService.getProject("sc-proj-1")).thenReturn(Mono.just(project));
        Mockito.when(h.scriptService.getEpisode("sc-proj-1", "ep-1"))
                .thenReturn(Mono.just(new ScriptDtos.EpisodeDetail(project.episodes().getFirst(), List.of())));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "sc-proj-1", "episodes", "ep-1", null, null, null,
                "测试无效引用拦截", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-sc-reject"), req, "req-sc-reject")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Mockito.verify(h.scriptService, Mockito.never()).saveEpisode(Mockito.any());
        Mockito.verify(h.scriptService, Mockito.never()).saveWorld(Mockito.any());
    }

    private ScriptDtos.ProjectDetail richProject() {
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "雨夜验尸官", "comicDrama", "民国悬疑", "旧创意", "旧梗概", 180, 2, "", "", "", "", "");
        List<ScriptDtos.OutlineSection> sections = List.of(
                new ScriptDtos.OutlineSection("out-1", "act", "第一幕", "开端", 0));
        List<ScriptDtos.StoryEvent> events = List.of(
                new ScriptDtos.StoryEvent("evt-1", "out-1", "ep-1", null, "twist", "假签名", "发现验尸单签名", 0));
        List<ScriptDtos.Character> chars = List.of(
                new ScriptDtos.Character("char-1", "沈砚", "法医", "28", "法医", "主角", "冷静", "", "", "", "", "", "", "", "", "", "", 0),
                new ScriptDtos.Character("char-2", "林晚", "记者", "25", "记者", "主角", "敏锐", "", "", "", "", "", "", "", "", "", "", 1));
        List<ScriptDtos.CharacterRelation> relations = List.of(
                new ScriptDtos.CharacterRelation("rel-1", "char-1", "char-2", "搭档", "bidirectional", "开端", "", "", 0));
        List<ScriptDtos.WorldItem> worldItems = List.of(
                new ScriptDtos.WorldItem("wi-1", "rule", "夜禁", "雨夜封锁", 0));
        List<ScriptDtos.Location> locations = List.of(
                new ScriptDtos.Location("loc-1", "老城停尸房", "停尸", "主舞台", "夜", "暴雨", "冷白", "白布", "", 0));
        List<ScriptDtos.EpisodeSummary> episodes = List.of(
                new ScriptDtos.EpisodeSummary("ep-1", 1, "死人还在领钱", "", "", "", "", "", "", 90, "draft", 0),
                new ScriptDtos.EpisodeSummary("ep-2", 2, "照片没拍到的那一下", "", "", "", "", "", "", 90, "planning", 1));
        return new ScriptDtos.ProjectDetail(
                "sc-proj-1", null, overview, sections, events, chars, relations,
                new ScriptDtos.WorldSetting("民国", "老城", "战乱", "冷峻阴雨"),
                worldItems, locations, episodes,
                "episodes", 60, false, 1L, null, null, "");
    }

    private Harness newHarness(Model fakeModel) {
        AgentScopeModelFactory modelFactory = Mockito.mock(AgentScopeModelFactory.class);
        SkillPromptAssembler skillAssembler = Mockito.mock(SkillPromptAssembler.class);
        AgentSessionService sessionService = Mockito.mock(AgentSessionService.class);
        AgentEventEmitter eventEmitter = Mockito.mock(AgentEventEmitter.class);
        AgentExecutionRegistry execRegistry = new AgentExecutionRegistry();
        ScriptRepository repo = Mockito.mock(ScriptRepository.class);
        ScriptService scriptService = Mockito.mock(ScriptService.class);
        ScriptAgentService scriptAgentService = Mockito.mock(ScriptAgentService.class);

        Mockito.when(modelFactory.resolveBillableTextModel(Mockito.any(), Mockito.any()))
                .thenReturn(Mono.just(new AgentScopeModelFactory.TextModelSelection(
                        fakeModel, "ch-1", "ch-1::deepseek", "deepseek", "openai", BigDecimal.ZERO, 0L)));
        Mockito.when(skillAssembler.normalizeNumericIds(Mockito.any())).thenReturn(null);
        Mockito.when(skillAssembler.resolveEffectiveSkillIds(Mockito.any(), Mockito.anyList())).thenReturn(List.of());
        Mockito.when(skillAssembler.resolve(Mockito.anyLong(), Mockito.anyString(), Mockito.anyList(), Mockito.anyBoolean()))
                .thenReturn(Mono.just(SkillPromptAssembler.ResolvedSkills.empty()));

        List<AgentEvent> events = new CopyOnWriteArrayList<>();
        Mockito.doAnswer(inv -> {
            events.add(inv.getArgument(1));
            return null;
        }).when(eventEmitter).emit(Mockito.anyLong(), Mockito.any());

        AtomicReference<String> suspendedRef = new AtomicReference<>();
        AtomicReference<List<AgentTimelineItem>> timelineRef = new AtomicReference<>(List.of());
        AtomicReference<String> assistantMetaRef = new AtomicReference<>();
        Mockito.when(sessionService.appendUserMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString()))
                .thenReturn(Mono.empty());
        Mockito.when(sessionService.appendAssistantMessage(Mockito.anyString(), Mockito.anyString(), Mockito.anyString(), Mockito.any()))
                .thenAnswer(inv -> {
                    assistantMetaRef.set(inv.getArgument(3));
                    return Mono.empty();
                });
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

        AgenticLoopRunner loopRunner = new AgenticLoopRunner(sessionService, eventEmitter, execRegistry);
        ScriptAgenticRunner runner = new ScriptAgenticRunner(
                modelFactory, skillAssembler, sessionService, eventEmitter, execRegistry,
                loopRunner, repo, scriptService, scriptAgentService);
        return new Harness(runner, sessionService, scriptService, scriptAgentService, events, suspendedRef, timelineRef, assistantMetaRef);
    }

    private ScriptDtos.ProjectDetail sampleProject() {
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "天机账本", "comicDrama", "古风悬疑", "旧创意", "旧梗概", 600, 10, "", "", "", "", "");
        return new ScriptDtos.ProjectDetail(
                "sc-proj-1", null, overview, List.of(), List.of(), List.of(), List.of(),
                new ScriptDtos.WorldSetting("", "", "", ""), List.of(), List.of(), List.of(),
                "overview", 20, false, 1L, null, null, "");
    }

    private AgentSession defaultSession(String sessionId) {
        return new AgentSession(sessionId, 1L, "剧本编剧助手", AgentSession.PROFILE_SCRIPT,
                List.of(), List.of(), List.of(), null, OffsetDateTime.now(), OffsetDateTime.now());
    }

    private static ToolUseBlock toolUse(String id, String name, Map<String, Object> args) {
        return new ToolUseBlock(id, name, args, JSON.toJSONString(args), null);
    }

    private record Harness(
            ScriptAgenticRunner runner,
            AgentSessionService sessionService,
            ScriptService scriptService,
            ScriptAgentService scriptAgentService,
            List<AgentEvent> events,
            AtomicReference<String> suspendedRef,
            AtomicReference<List<AgentTimelineItem>> timelineRef,
            AtomicReference<String> assistantMetaRef) {}
}
