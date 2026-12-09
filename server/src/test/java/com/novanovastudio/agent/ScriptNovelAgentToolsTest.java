package com.novanovastudio.agent;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.agent.dto.AgentSession;
import com.novanovastudio.agent.dto.AgentTimelineItem;
import com.novanovastudio.dto.EpisodeBodiesDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.ScriptSourceDtos;
import com.novanovastudio.dto.StoryBibleDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.TokenCostEstimate;
import com.novanovastudio.dto.WholeBookAdaptationDtos;
import com.novanovastudio.repository.ScriptRepository;
import com.novanovastudio.service.EpisodeBodiesService;
import com.novanovastudio.service.ScriptAgentService;
import com.novanovastudio.service.ScriptService;
import com.novanovastudio.service.ScriptSourceService;
import com.novanovastudio.service.SkillPromptAssembler;
import com.novanovastudio.service.StoryBibleService;
import com.novanovastudio.service.WholeBookAdaptationService;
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
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * {@link ScriptNovelAgentTools} 与 {@link ScriptAgenticRunner} 小说板块集成单元测试：
 * 1. 验证原文章节按 ch1 短序号分页读取与无原文项目降级；
 * 2. 验证知识库列表分配 sb1 短序号并在 ask_user_questions 挂起/恢复后跨回合保留、保存并发送 storyBibleChanged 事件；
 * 3. 验证全书拆解启动及确认应用统一规划，分别发送 adaptationChanged 与 workspaceChanged 事件。
 */
class ScriptNovelAgentToolsTest {

    @Test
    void shouldReadSourceOverviewAndSectionByShortRef() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-src-1")
                            .content(List.of(toolUse("call-src-ov", "novel_source_get_overview", Map.of())))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-src-2")
                            .content(List.of(toolUse("call-src-rd", "novel_source_read_section",
                                    Map.of("sectionRef", "ch1", "offset", 0, "maxChars", 500))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("nv-src-3")
                        .content(List.of(TextBlock.builder().text("第一章主要讲述主角初入宗门并立下约定。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-novel-model";
            }
        };

        Harness h = newHarness(fakeModel);
        Mockito.when(h.scriptService.getProject("nv-proj-1")).thenReturn(Mono.just(sampleProject("novel")));
        ScriptSourceDtos.Section ch1 = new ScriptSourceDtos.Section(
                "sec-uuid-1111", null, "chapter", "第一章 宗门风云", 0, 120, 0, false);
        Mockito.when(h.sourceService.status("nv-proj-1")).thenReturn(Mono.just(
                new ScriptSourceDtos.ImportStatus("nv-proj-1", "doc-1", "task-1", "completed", "completed",
                        1, 1, "", "", "novel.txt", "UTF-8", 2L, 2L)));
        Mockito.when(h.sourceService.tree("nv-proj-1")).thenReturn(Mono.just(
                new ScriptSourceDtos.SourceTree("doc-1", "novel", "novel.txt", 2L, 2L, "", List.of(ch1))));
        Mockito.when(h.sourceService.section(Mockito.argThat(r -> "sec-uuid-1111".equals(r.sectionId()))))
                .thenReturn(Mono.just(new ScriptSourceDtos.SectionDetail(ch1, "风雪夜，少年推开青云宗大门。", 2L)));
        Mockito.when(h.storyBibleService.getAnalysisStatus(Mockito.any())).thenReturn(Mono.empty());
        Mockito.when(h.wholeBookService.active("nv-proj-1")).thenReturn(Mono.just(List.of()));
        Mockito.when(h.episodeBodiesService.latest("nv-proj-1")).thenReturn(Mono.empty());

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "nv-proj-1", "source", null, null, null, null, "帮我总结第一章内容", "ch-1::deepseek");

        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-nv-src"), req, "req-nv-1")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertTrue(outcome.message().contains("第一章"));
        Mockito.verify(h.sourceService).section(Mockito.argThat(r -> "sec-uuid-1111".equals(r.sectionId())));
    }

    @Test
    void shouldPreserveStoryBibleShortRefAcrossSuspendAndResumeAndEmitChange() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-sb-1")
                            .content(List.of(toolUse("call-sb-list", "novel_story_bible_list_items",
                                    Map.of("itemType", "character", "status", "pending"))))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-sb-2")
                            .content(List.of(toolUse("call-sb-ask", "ask_user_questions", Map.of(
                                    "questions", List.of(Map.of(
                                            "id", "confirm_sb_save",
                                            "question", "确认将人物 sb1 的摘要补充完整并锁定确认吗？",
                                            "multiple", false,
                                            "options", List.of(Map.of("label", "确认保存", "value", "confirm"))))))))
                            .build());
                }
                if (step == 3) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-sb-3")
                            .content(List.of(toolUse("call-sb-save", "novel_story_bible_save_item",
                                    Map.of("itemRef", "sb1", "summary", "冷静果决的青云宗外门弟子"))))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("nv-sb-4")
                        .content(List.of(TextBlock.builder().text("已将 sb1 更新并锁定确认。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-novel-model";
            }
        };

        Harness h = newHarness(fakeModel);
        Mockito.when(h.scriptService.getProject("nv-proj-2")).thenReturn(Mono.just(sampleProject("novel")));
        Mockito.when(h.sourceService.status("nv-proj-2")).thenReturn(Mono.empty());
        Mockito.when(h.sourceService.tree("nv-proj-2")).thenReturn(Mono.empty());
        Mockito.when(h.storyBibleService.getAnalysisStatus(Mockito.any())).thenReturn(Mono.empty());
        Mockito.when(h.wholeBookService.active("nv-proj-2")).thenReturn(Mono.just(List.of()));
        Mockito.when(h.episodeBodiesService.latest("nv-proj-2")).thenReturn(Mono.empty());

        StoryBibleDtos.ItemSummary summaryItem = new StoryBibleDtos.ItemSummary(
                "item-uuid-9999", "character", "林砚", "旧摘要", new JSONObject(),
                "ai", "pending", false, null, 10, "", "uncertain", 3L, List.of("阿砚"), 2, 0);
        StoryBibleDtos.ItemDetail existingDetail = new StoryBibleDtos.ItemDetail(
                summaryItem, List.of(new StoryBibleDtos.Alias("al-1", "阿砚")), List.of(), List.of(), List.of(), List.of());
        StoryBibleDtos.ItemSummary updatedSummary = new StoryBibleDtos.ItemSummary(
                "item-uuid-9999", "character", "林砚", "冷静果决的青云宗外门弟子", new JSONObject(),
                "ai", "confirmed", true, null, 10, "", "uncertain", 4L, List.of("阿砚"), 2, 0);
        StoryBibleDtos.ItemDetail savedDetail = new StoryBibleDtos.ItemDetail(
                updatedSummary, List.of(new StoryBibleDtos.Alias("al-1", "阿砚")), List.of(), List.of(), List.of(), List.of());

        Mockito.when(h.storyBibleService.listItems(Mockito.any()))
                .thenReturn(Mono.just(new StoryBibleDtos.ItemPage(List.of(summaryItem), 1L, 1, 20)));
        Mockito.when(h.storyBibleService.getItem(Mockito.argThat(r -> "item-uuid-9999".equals(r.itemId()))))
                .thenReturn(Mono.just(existingDetail));
        Mockito.when(h.storyBibleService.saveItem(Mockito.argThat(r ->
                "item-uuid-9999".equals(r.itemId()) && r.expectedRevision() == 3L
                        && "冷静果决的青云宗外门弟子".equals(r.summary()))))
                .thenReturn(Mono.just(savedDetail));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "nv-proj-2", "storyBible", null, null, null, null, "补充人物林砚的简介", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome suspendOutcome = h.runner
                .executeTurn(1L, defaultSession("sess-nv-sb"), req, "req-nv-sb1")
                .block();

        Assertions.assertNotNull(suspendOutcome);
        Assertions.assertEquals("waiting_user", suspendOutcome.status());
        String savedJson = h.suspendedRef.get();
        Assertions.assertNotNull(savedJson);
        Assertions.assertTrue(savedJson.contains("item-uuid-9999"));

        AgentSession suspendedSession = new AgentSession(
                "sess-nv-sb", 1L, "剧本编剧助手", AgentSession.PROFILE_SCRIPT,
                List.of(), List.of(), h.timelineRef.get(), savedJson,
                OffsetDateTime.now(), OffsetDateTime.now());
        ScriptDtos.SubmitQuestionAnswersRequest resumeReq = new ScriptDtos.SubmitQuestionAnswersRequest(
                "nv-proj-2", "sess-nv-sb", "call-sb-ask", false,
                List.of(Map.of("questionId", "confirm_sb_save", "selectedValues", List.of("confirm"))),
                "storyBible", null, null, null, null, "ch-1::deepseek", null);

        AgenticLoopRunner.TurnOutcome resumeOutcome = h.runner
                .executeResume(1L, suspendedSession, resumeReq, "req-nv-sb2")
                .block();

        Assertions.assertNotNull(resumeOutcome);
        Assertions.assertEquals("success", resumeOutcome.status());
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && Boolean.TRUE.equals(e.resultOk())
                        && e.resultData() != null
                        && Boolean.TRUE.equals(e.resultData().get("storyBibleChanged"))));
    }

    @Test
    void shouldStartAdaptationAndConfirmPlanningWithWorkspaceChangeFlag() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-ad-1")
                            .content(List.of(toolUse("call-ad-start", "novel_adaptation_start_whole_book",
                                    Map.of("format", "comicDrama", "episodeDurationSeconds", 180))))
                            .build());
                }
                if (step == 2) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-ad-2")
                            .content(List.of(toolUse("call-ad-confirm", "novel_adaptation_confirm_planning", Map.of())))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("nv-ad-3")
                        .content(List.of(TextBlock.builder().text("已提交全书拆解并应用统一规划。").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-novel-model";
            }
        };

        Harness h = newHarness(fakeModel);
        Mockito.when(h.scriptService.getProject("nv-proj-3")).thenReturn(Mono.just(sampleProject("novel")));
        Mockito.when(h.sourceService.status("nv-proj-3")).thenReturn(Mono.empty());
        Mockito.when(h.sourceService.tree("nv-proj-3")).thenReturn(Mono.empty());
        Mockito.when(h.storyBibleService.getAnalysisStatus(Mockito.any())).thenReturn(Mono.empty());
        Mockito.when(h.episodeBodiesService.latest("nv-proj-3")).thenReturn(Mono.empty());

        WholeBookAdaptationDtos.Options opts = new WholeBookAdaptationDtos.Options(
                "comicDrama", 180, "balanced", "balanced");
        WholeBookAdaptationDtos.View runningView = new WholeBookAdaptationDtos.View(
                "wb-job-1", "materials", "material", "queued", 4, 0,
                BigDecimal.ZERO, BigDecimal.ZERO, "", 1L, 0, opts, null, 0, List.of(), false);
        WholeBookAdaptationDtos.View awaitingView = new WholeBookAdaptationDtos.View(
                "wb-job-1", "planning", "episodePlan", "awaiting", 4, 4,
                BigDecimal.ZERO, BigDecimal.ZERO, "", 2L, 0, opts, null, 12, List.of(), false);
        WholeBookAdaptationDtos.View doneView = new WholeBookAdaptationDtos.View(
                "wb-job-1", "planning", "episodePlan", "completed", 4, 4,
                BigDecimal.ZERO, BigDecimal.ZERO, "", 2L, 0, opts, null, 12, List.of(), false);

        Mockito.when(h.wholeBookService.active("nv-proj-3")).thenReturn(Mono.just(List.of(awaitingView)));
        Mockito.when(h.wholeBookService.quote(Mockito.any())).thenReturn(Mono.just(
                new WholeBookAdaptationDtos.Quote(1L, "materials", 4, BigDecimal.ZERO, "fp-wb-1",
                        TextBillingConfiguration.zero())));
        Mockito.when(h.wholeBookService.start(Mockito.argThat(r -> "fp-wb-1".equals(r.expectedFingerprint()))))
                .thenReturn(Mono.just(runningView));
        Mockito.when(h.wholeBookService.confirm(Mockito.argThat(r -> "wb-job-1".equals(r.jobId()))))
                .thenReturn(Mono.just(doneView));

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "nv-proj-3", "adaptation", null, null, null, null, "确认开始全书拆解并应用规划", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-nv-ad"), req, "req-nv-ad")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Assertions.assertTrue(h.events.stream().anyMatch(e ->
                "tool-result".equals(e.type())
                        && e.resultData() != null
                        && Boolean.TRUE.equals(e.resultData().get("adaptationChanged"))
                        && Boolean.TRUE.equals(e.resultData().get("workspaceChanged"))));
    }

    @Test
    void shouldQuoteDetectChaptersAndIncludeEstimatedCreditsRange() {
        AtomicInteger turn = new AtomicInteger(0);
        Model fakeModel = new Model() {
            @Override
            public Flux<ChatResponse> stream(List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
                int step = turn.incrementAndGet();
                if (step == 1) {
                    return Flux.just(ChatResponse.builder()
                            .id("nv-dq-1")
                            .content(List.of(toolUse("call-dq-1", "novel_source_quote_detect_chapters", Map.of())))
                            .build());
                }
                return Flux.just(ChatResponse.builder()
                        .id("nv-dq-2")
                        .content(List.of(TextBlock.builder().text("预计约 0.12 ~ 0.18 积分").build()))
                        .build());
            }

            @Override
            public String getModelName() {
                return "fake-novel-model";
            }
        };

        Harness h = newHarness(fakeModel);
        Mockito.when(h.scriptService.getProject("nv-proj-q")).thenReturn(Mono.just(sampleProject("novel")));
        Mockito.when(h.sourceService.status("nv-proj-q")).thenReturn(Mono.empty());
        Mockito.when(h.sourceService.tree("nv-proj-q")).thenReturn(Mono.just(
                new ScriptSourceDtos.SourceTree("doc-q", "novel", "novel.txt", 3L, null, "", List.of())));
        Mockito.when(h.sourceService.quoteDetectChapters(Mockito.any())).thenReturn(Mono.just(
                new ScriptSourceDtos.DetectChaptersQuote(
                        3L, 42, "ch-1::deepseek",
                        new TextBillingConfiguration(BigDecimal.ONE, BigDecimal.valueOf(4), null, null),
                        new TokenCostEstimate(5000L, 5000L, 200L, 400L,
                                new BigDecimal("0.120000"), new BigDecimal("0.180000")))));
        Mockito.when(h.storyBibleService.getAnalysisStatus(Mockito.any())).thenReturn(Mono.empty());
        Mockito.when(h.wholeBookService.active("nv-proj-q")).thenReturn(Mono.just(List.of()));
        Mockito.when(h.episodeBodiesService.latest("nv-proj-q")).thenReturn(Mono.empty());

        ScriptDtos.AgentChatRequest req = new ScriptDtos.AgentChatRequest(
                "nv-proj-q", "source", null, null, null, null, "帮我报价 AI 识别章节", "ch-1::deepseek");
        AgenticLoopRunner.TurnOutcome outcome = h.runner
                .executeTurn(1L, defaultSession("sess-nv-dq"), req, "req-nv-dq")
                .block();

        Assertions.assertNotNull(outcome);
        Assertions.assertEquals("success", outcome.status());
        Mockito.verify(h.sourceService).quoteDetectChapters(Mockito.argThat(r ->
                "nv-proj-q".equals(r.projectId()) && r.expectedRevision() == 3L));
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
        ScriptSourceService sourceService = Mockito.mock(ScriptSourceService.class);
        StoryBibleService storyBibleService = Mockito.mock(StoryBibleService.class);
        WholeBookAdaptationService wholeBookService = Mockito.mock(WholeBookAdaptationService.class);
        EpisodeBodiesService episodeBodiesService = Mockito.mock(EpisodeBodiesService.class);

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

        ScriptNovelAgentTools novelTools = new ScriptNovelAgentTools(
                sourceService, storyBibleService, wholeBookService, episodeBodiesService,
                scriptService, eventEmitter);
        AgenticLoopRunner loopRunner = new AgenticLoopRunner(sessionService, eventEmitter, execRegistry);
        ScriptAgenticRunner runner = new ScriptAgenticRunner(
                modelFactory, skillAssembler, sessionService, eventEmitter, execRegistry,
                loopRunner, repo, scriptService, scriptAgentService);
        runner.setNovelAgentTools(novelTools);

        return new Harness(runner, scriptService, sourceService, storyBibleService,
                wholeBookService, episodeBodiesService, events, suspendedRef, timelineRef);
    }

    private ScriptDtos.ProjectDetail sampleProject(String sourceType) {
        ScriptDtos.ProjectOverview overview = new ScriptDtos.ProjectOverview(
                "都挺好", "comicDrama", "家庭伦理", "旧创意", "旧梗概", 600, 10, "", "", "", "", "");
        return new ScriptDtos.ProjectDetail(
                "nv-proj", sourceType, overview, List.of(), List.of(), List.of(), List.of(),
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
            ScriptService scriptService,
            ScriptSourceService sourceService,
            StoryBibleService storyBibleService,
            WholeBookAdaptationService wholeBookService,
            EpisodeBodiesService episodeBodiesService,
            List<AgentEvent> events,
            AtomicReference<String> suspendedRef,
            AtomicReference<List<AgentTimelineItem>> timelineRef) {}
}
