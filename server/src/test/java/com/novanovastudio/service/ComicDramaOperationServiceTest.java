package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentEventEmitter;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.agent.dto.AgentEvent;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.dto.TokenUsageSummary;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.util.context.Context;

/**
 * {@link ComicDramaOperationService} 核心可靠性测试：
 * 覆盖 Reactor Context 传播、版本漂移落库、积分不足短路、单段失败收敛同伴子项、取消语义。
 */
class ComicDramaOperationServiceTest {

    private CurrentUserProvider currentUserProvider;
    private ComicDramaRepository repository;
    private ComicDramaService comicDramaService;
    private ComicDramaAgentService agentService;
    private StoryboardAgentService storyboardAgentService;
    private AgentSessionService sessionService;
    private AgentEventEmitter eventEmitter;
    private ComicDramaOperationRegistry registry;
    private List<AgentEvent> emittedEvents;
    private ComicDramaOperationService service;

    @BeforeEach
    void setUp() {
        currentUserProvider = mock(CurrentUserProvider.class);
        repository = mock(ComicDramaRepository.class);
        comicDramaService = mock(ComicDramaService.class);
        agentService = mock(ComicDramaAgentService.class);
        storyboardAgentService = mock(StoryboardAgentService.class);
        sessionService = mock(AgentSessionService.class);
        eventEmitter = mock(AgentEventEmitter.class);
        emittedEvents = new CopyOnWriteArrayList<>();
        org.mockito.Mockito.doAnswer(inv -> {
            emittedEvents.add(inv.getArgument(1));
            return null;
        }).when(eventEmitter).emit(eq(1L), any(AgentEvent.class));

        registry = new ComicDramaOperationRegistry(eventEmitter);
        NovanovaProperties properties = new NovanovaProperties();
        properties.getAi().getStoryboardAgent().setComposeConcurrency(1);
        service = new ComicDramaOperationService(
                currentUserProvider, repository, comicDramaService, agentService,
                storyboardAgentService, sessionService, registry, properties);

        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.getProject(1L, "p1")).thenReturn(Mono.just(
                new ComicDramaRepository.ProjectRecord("p1", 1L, "测试漫剧", "shots", 5L, 0,
                        OffsetDateTime.now(), OffsetDateTime.now())));
        when(agentService.ensureSessionIdForOperation(1L, "p1")).thenReturn(Mono.just("sess-1"));
        when(sessionService.appendAssistantMessage(eq("sess-1"), anyString(), anyString(), anyString()))
                .thenReturn(Mono.empty());
    }

    @Test
    void shouldPropagateReactorContextToBackgroundSplitShotsAndAbortSiblingsOnFailure() throws Exception {
        ComicDramaRepository.SceneGenerationSource s1 = scene("sc-1", 1, "开场", "林川推门进来。");
        ComicDramaRepository.SceneGenerationSource s2 = scene("sc-2", 2, "走廊", "走廊灯光闪烁。");
        when(repository.validateShotSourceReferences("p1", "ep-1", null)).thenReturn(Mono.just(true));
        when(repository.listShotGenerationScenes("p1", "ep-1", null)).thenReturn(Flux.just(s1, s2));

        AtomicReference<String> capturedTeam = new AtomicReference<>();
        when(storyboardAgentService.generateStoryboardSegmentsObserved(
                eq(1L), anyList(), eq("gpt-test"), any(), any(), any()))
                .thenAnswer(inv -> {
                    StoryboardAgentService.StoryboardSegmentObserver observer = inv.getArgument(3);
                    return Mono.deferContextual(ctx -> {
                        capturedTeam.set(ctx.getOrDefault("teamKey", "missing"));
                        observer.onSegmentStart(0, 1);
                        observer.onSegmentFailed(0, "模拟第1场失败", TokenUsageSummary.empty(), 120L);
                        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "模拟第1场失败"));
                    });
                });

        ComicDramaDtos.AsyncOperationStartResponse start = service.startGenerateShotDraft(
                        new ComicDramaDtos.GenerateShotDraftRequest(
                                "p1", "ep-1", null, null, "紧凑利落", "", "medium", "gpt-test", true))
                .contextWrite(Context.of("teamKey", "team-42"))
                .block(Duration.ofSeconds(5));
        assertNotNull(start);

        AgentEvent complete = awaitCompleteEvent(start.operationId());
        assertEquals("team-42", capturedTeam.get());
        assertEquals("failed", complete.resultData().get("status"));
        verify(repository, never()).createShotDraft(eq(1L), any());

        @SuppressWarnings("unchecked")
        Map<String, Object> historyMessage = (Map<String, Object>) complete.resultData().get("historyMessage");
        JSONObject meta = JSON.parseObject(String.valueOf(historyMessage.get("meta")));
        var items = meta.getJSONObject("eventCard").getJSONObject("timeline").getJSONArray("items");
        assertEquals("failed", items.getJSONObject(0).getString("status"));
        assertEquals("warning", items.getJSONObject(1).getString("status"));
        assertEquals("已中止", items.getJSONObject(1).getString("statusText"));
    }

    @Test
    void shouldShortCircuitRemainingShotsOnInsufficientCreditsAndPersistSucceeded() throws Exception {
        ComicDramaDtos.ProductionSettings settings = new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "portrait", "9:16", "国漫3D", "现代", "抖音", "短剧");
        ComicDramaDtos.Shot shot1 = shot("s1", 1);
        ComicDramaDtos.Shot shot2 = shot("s2", 2);
        ComicDramaDtos.Shot shot3 = shot("s3", 3);
        when(repository.getSettings("p1")).thenReturn(Mono.just(settings));
        when(repository.listShots("p1", null, null)).thenReturn(Flux.just(shot1, shot2, shot3));

        AtomicInteger calls = new AtomicInteger();
        AtomicReference<String> capturedTeam = new AtomicReference<>();
        ComicDramaService.ComposeBatchContext batchCtx = new ComicDramaService.ComposeBatchContext(
                null, "token:batch-1", Map.of(), Map.of(), List.of(shot1, shot2, shot3), java.util.Set.of());
        when(comicDramaService.prepareComposeBatchContext(eq("p1"), eq("gpt-test"), anyList(), anyList()))
                .thenReturn(Mono.just(batchCtx));
        when(comicDramaService.composeSingleShotPromptObserved(
                eq(1L), eq("p1"), any(), eq(settings), eq("gpt-test"), any(), any(), any(), any(),
                any(), any(), any(), any()))
                .thenAnswer(inv -> {
                    ComicDramaDtos.Shot s = inv.getArgument(2);
                    return Mono.deferContextual(ctx -> {
                        capturedTeam.set(ctx.getOrDefault("teamKey", "missing"));
                        int n = calls.incrementAndGet();
                        if ("s1".equals(s.id())) {
                            return Mono.just(new ComicDramaService.ComposedShotPrompt(
                                    "s1", s, settings, "画面提示词1", new JSONObject(),
                                    new BigDecimal("0.01"),
                                    new TokenUsageSummary(100, 50, 0, 0, 150, 1, false, new BigDecimal("0.01")),
                                    ""));
                        }
                        if (n == 2) {
                            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "可用积分不足"));
                        }
                        return Mono.error(new AssertionError("余额不足后不应继续调用第3镜"));
                    });
                });
        when(comicDramaService.persistComposedPromptsForOperation(eq(1L), eq("p1"), eq("gpt-test"), anyList()))
                .thenReturn(Mono.just(new ComicDramaDtos.ComposePromptsResult(
                        List.of("s1"), List.of("s2"), "可用积分不足", new BigDecimal("0.01"), TokenUsageSummary.empty())));

        ComicDramaDtos.AsyncOperationStartResponse start = service.startComposePrompts(
                        new ComicDramaDtos.ComposePromptsRequest(
                                "p1", 5L, List.of("s1", "s2", "s3"), "gpt-test", true))
                .contextWrite(Context.of("teamKey", "team-99"))
                .block(Duration.ofSeconds(5));
        assertNotNull(start);

        AgentEvent complete = awaitCompleteEvent(start.operationId());
        assertEquals("team-99", capturedTeam.get());
        assertEquals(2, calls.get());
        assertEquals("failed", complete.resultData().get("status"));
        assertEquals(Boolean.TRUE, complete.resultData().get("insufficientCredits"));
        assertEquals(Boolean.TRUE, complete.resultData().get("workspaceChanged"));
        verify(comicDramaService).persistComposedPromptsForOperation(eq(1L), eq("p1"), eq("gpt-test"), anyList());
    }

    @Test
    void shouldTreatCancelAfterAllShotsSucceededAsDone() throws Exception {
        ComicDramaDtos.ProductionSettings settings = new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "portrait", "9:16", "国漫3D", "现代", "抖音", "短剧");
        ComicDramaDtos.Shot shot1 = shot("s1", 1);
        when(repository.getSettings("p1")).thenReturn(Mono.just(settings));
        when(repository.listShots("p1", null, null)).thenReturn(Flux.just(shot1));

        ComicDramaService.ComposeBatchContext batchCtx = new ComicDramaService.ComposeBatchContext(
                null, "token:batch-2", Map.of(), Map.of(), List.of(shot1), java.util.Set.of());
        when(comicDramaService.prepareComposeBatchContext(eq("p1"), eq("gpt-test"), anyList(), anyList()))
                .thenReturn(Mono.just(batchCtx));
        when(comicDramaService.composeSingleShotPromptObserved(
                eq(1L), eq("p1"), eq(shot1), eq(settings), eq("gpt-test"), any(), any(), any(), any(),
                any(), any(), any(), any()))
                .thenAnswer(inv -> {
                    // 模拟最后一个镜头完成的同时请求取消
                    registry.cancel(1L, "p1", registry.listActive(1L, "p1").getFirst().operationId());
                    return Mono.just(new ComicDramaService.ComposedShotPrompt(
                            "s1", shot1, settings, "完整提示词\n第二行", new JSONObject(),
                            BigDecimal.ZERO, TokenUsageSummary.empty(), ""));
                });
        when(comicDramaService.persistComposedPromptsForOperation(eq(1L), eq("p1"), eq("gpt-test"), anyList()))
                .thenReturn(Mono.just(new ComicDramaDtos.ComposePromptsResult(
                        List.of("s1"), List.of(), "", BigDecimal.ZERO, TokenUsageSummary.empty())));

        ComicDramaDtos.AsyncOperationStartResponse start = service.startComposePrompts(
                        new ComicDramaDtos.ComposePromptsRequest("p1", 5L, List.of("s1"), "gpt-test", true))
                .block(Duration.ofSeconds(5));
        assertNotNull(start);

        AgentEvent complete = awaitCompleteEvent(start.operationId());
        assertEquals("done", complete.resultData().get("status"));
        assertTrue(registry.listActive(1L, "p1").isEmpty());
        assertFalse(Boolean.TRUE.equals(complete.resultData().get("insufficientCredits")));
    }

    @Test
    void shouldRejectDuplicateActiveComposeOperationOnSameProject() {
        registry.register(1L, "p1", "sess-1", "op-existing", "composePrompts", "运行中", "gpt-test", List.of());

        BusinessException ex = org.junit.jupiter.api.Assertions.assertThrows(
                BusinessException.class,
                () -> service.startComposePrompts(
                                new ComicDramaDtos.ComposePromptsRequest("p1", 5L, List.of("s1"), "gpt-test", true))
                        .block(Duration.ofSeconds(5)));

        assertEquals(ErrorCode.DATA_CONFLICT, ex.getCode());
    }

    private AgentEvent awaitCompleteEvent(String operationId) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5000;
        while (System.currentTimeMillis() < deadline) {
            for (AgentEvent event : new ArrayList<>(emittedEvents)) {
                if ("comic-drama-op-complete".equals(event.type()) && operationId.equals(event.taskId())) {
                    return event;
                }
            }
            Thread.sleep(20);
        }
        throw new AssertionError("等待 comic-drama-op-complete 超时: " + operationId);
    }

    private static ComicDramaRepository.SceneGenerationSource scene(
            String id, int num, String title, String body) {
        return new ComicDramaRepository.SceneGenerationSource(
                "ep-1", 1, 60, id, num, title, "教室", "interior", "日",
                body, body, "", "国漫3D", 60, 1L);
    }

    private static ComicDramaDtos.Shot shot(String id, int number) {
        return new ComicDramaDtos.Shot(
                id, "ep-1", "sc-1", "剧本正文", number, number - 1, BigDecimal.valueOf(5),
                "中景", "", "画面描述", "", "固定", "", "", "", "", false,
                "draft", List.of(), 0, null, null);
    }
}
