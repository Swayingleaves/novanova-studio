package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * {@link ComicDramaPipelineService} 一键出集助手历史卡片写入与状态流转单元测试。
 */
class ComicDramaPipelineServiceTest {

    private CurrentUserProvider currentUserProvider;
    private ComicDramaRepository repository;
    private ComicDramaService comicDramaService;
    private ComicDramaTimelineSyncService timelineSyncService;
    private ComicDramaAgentService agentService;
    private AgentSessionService sessionService;
    private ComicDramaPipelineService service;

    @BeforeEach
    void setUp() {
        currentUserProvider = mock(CurrentUserProvider.class);
        repository = mock(ComicDramaRepository.class);
        comicDramaService = mock(ComicDramaService.class);
        timelineSyncService = mock(ComicDramaTimelineSyncService.class);
        agentService = mock(ComicDramaAgentService.class);
        sessionService = mock(AgentSessionService.class);
        service = new ComicDramaPipelineService(
                currentUserProvider, repository, comicDramaService, timelineSyncService);
        ReflectionTestUtils.setField(service, "agentService", agentService);
        ReflectionTestUtils.setField(service, "sessionService", sessionService);

        CurrentUser user = new CurrentUser(1L, "tester@example.com", "user", 1);
        when(currentUserProvider.currentUser()).thenReturn(Mono.just(user));
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.getProject(1L, "project-1")).thenReturn(Mono.just(
                new ComicDramaRepository.ProjectRecord("project-1", 1L, "测试项目", "shots", 1L, 0,
                        OffsetDateTime.now(), OffsetDateTime.now())));
        when(repository.getLatestEpisodePipeline(1L, "project-1", "ep-1")).thenReturn(Mono.empty());
        when(repository.listEpisodePipelines(1L, "project-1", 30)).thenReturn(Flux.empty());
        when(repository.saveEpisodePipeline(anyLong(), any())).thenReturn(Mono.just(1L));
        when(repository.updateRunningEpisodePipeline(anyLong(), any())).thenReturn(Mono.just(1L));
        when(comicDramaService.getWorkspace("project-1")).thenReturn(Mono.never());
        when(agentService.ensureSessionIdForOperation(1L, "project-1")).thenReturn(Mono.just("session-1"));
        when(sessionService.appendAssistantMessage(eq("session-1"), anyString(), anyString(), anyString()))
                .thenReturn(Mono.empty());
    }

    @AfterEach
    void tearDown() {
        service.shutdown();
    }

    @Test
    void startPipelinePersistsPipelineTrackerCardToAgentHistory() {
        ComicDramaDtos.StartEpisodePipelineRequest request = new ComicDramaDtos.StartEpisodePipelineRequest(
                "project-1", "ep-1", "review",
                true, true, true, true, false,
                "gpt-test", "img-test", "vid-test",
                "medium", "紧凑利落", "16:9", "720p",
                null, true, "msg-1:0");

        ComicDramaDtos.EpisodePipeline started = service.startPipeline(request).block();
        assertNotNull(started);
        assertEquals("running", started.status());

        ArgumentCaptor<String> metaCaptor = ArgumentCaptor.forClass(String.class);
        verify(sessionService).appendAssistantMessage(
                eq("session-1"), anyString(), eq("一键出集流水线"), metaCaptor.capture());

        JSONObject meta = JSON.parseObject(metaCaptor.getValue());
        assertEquals("comicDramaCard", meta.getString("kind"));
        assertEquals("pipeline_" + started.id(), meta.getString("recordId"));

        JSONObject card = meta.getJSONObject("eventCard");
        assertNotNull(card);
        assertEquals("msg-1:0", card.getString("suggestionKey"));

        JSONObject tracker = card.getJSONObject("pipelineTracker");
        assertNotNull(tracker);
        assertEquals(started.id(), tracker.getString("pipelineId"));
        assertEquals("ep-1", tracker.getString("episodeId"));
        assertEquals("review", tracker.getString("executionMode"));
        assertTrue(tracker.getBooleanValue("includeSplit"));
        assertTrue(tracker.getBooleanValue("includeAssets"));
        assertTrue(tracker.getBooleanValue("includePrompts"));
        assertTrue(tracker.getBooleanValue("includeVideos"));
    }

    @Test
    void resumeAndCancelPipelineUpdateStatus() {
        ComicDramaDtos.EpisodePipeline paused = new ComicDramaDtos.EpisodePipeline(
                "pipe-1", "project-1", "ep-1", "review",
                "paused", "paused", new JSONObject(), new JSONObject(), "",
                OffsetDateTime.now(), OffsetDateTime.now());
        when(repository.getEpisodePipeline(1L, "project-1", "pipe-1")).thenReturn(Mono.just(paused));
        when(comicDramaService.getWorkspace("project-1")).thenReturn(Mono.empty());

        ComicDramaDtos.EpisodePipeline resumed = service.resumePipeline(
                new ComicDramaDtos.EpisodePipelineActionRequest("project-1", "pipe-1")).block();
        assertNotNull(resumed);
        assertEquals("running", resumed.status());
        assertEquals("prompts", resumed.currentStep());

        ComicDramaDtos.EpisodePipeline canceled = service.cancelPipeline(
                new ComicDramaDtos.EpisodePipelineActionRequest("project-1", "pipe-1")).block();
        assertNotNull(canceled);
        assertEquals("canceled", canceled.status());
        assertEquals("canceled", canceled.currentStep());
    }

    @Test
    void resumePipelineRejectsWhenEpisodeAlreadyRunning() {
        ComicDramaDtos.EpisodePipeline paused = new ComicDramaDtos.EpisodePipeline(
                "pipe-old", "project-1", "ep-1", "review",
                "paused", "paused", new JSONObject(), new JSONObject(), "",
                OffsetDateTime.now(), OffsetDateTime.now());
        ComicDramaDtos.EpisodePipeline runningOther = new ComicDramaDtos.EpisodePipeline(
                "pipe-new", "project-1", "ep-1", "auto",
                "assets", "running", new JSONObject(), new JSONObject(), "",
                OffsetDateTime.now(), OffsetDateTime.now());
        when(repository.getEpisodePipeline(1L, "project-1", "pipe-old")).thenReturn(Mono.just(paused));
        when(repository.listEpisodePipelines(1L, "project-1", 30)).thenReturn(Flux.just(runningOther));

        assertThrows(BusinessException.class, () -> service.resumePipeline(
                new ComicDramaDtos.EpisodePipelineActionRequest("project-1", "pipe-old")).block());
    }

    @Test
    void persistPipelineCardFailureDoesNotBlockStart() {
        when(sessionService.appendAssistantMessage(eq("session-1"), anyString(), anyString(), anyString()))
                .thenReturn(Mono.error(new RuntimeException("会话写入失败")));

        ComicDramaDtos.StartEpisodePipelineRequest request = new ComicDramaDtos.StartEpisodePipelineRequest(
                "project-1", "ep-1", "auto",
                true, false, false, false, false,
                "gpt-test", "", "",
                "medium", "紧凑利落", "16:9", "720p",
                null, true, null);

        ComicDramaDtos.EpisodePipeline started = service.startPipeline(request).block();
        assertNotNull(started);
        assertEquals("running", started.status());
    }
}
