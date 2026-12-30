package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeAgentFactory;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.agent.AgentSessionService;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ComicDramaAgentContracts;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.agent.RuntimeContext;
import io.agentscope.core.message.Msg;
import io.agentscope.core.model.Model;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * {@link ComicDramaAgentService} 资产图实时上下文注入与动作过滤单元测试。
 */
class ComicDramaAgentServiceTest {

    private CurrentUserProvider currentUserProvider;
    private ComicDramaRepository repository;
    private ComicDramaService comicDramaService;
    private AgentSessionService sessionService;
    private AgentScopeModelFactory modelFactory;
    private AgentScopeAgentFactory agentFactory;
    private SkillPromptAssembler skillPromptAssembler;
    private ComicDramaAgentService service;

    @BeforeEach
    void setUp() {
        currentUserProvider = mock(CurrentUserProvider.class);
        repository = mock(ComicDramaRepository.class);
        comicDramaService = mock(ComicDramaService.class);
        sessionService = mock(AgentSessionService.class);
        modelFactory = mock(AgentScopeModelFactory.class);
        agentFactory = mock(AgentScopeAgentFactory.class);
        skillPromptAssembler = mock(SkillPromptAssembler.class);
        service = new ComicDramaAgentService(
                currentUserProvider, repository, comicDramaService, sessionService,
                modelFactory, agentFactory, new NovanovaProperties(), skillPromptAssembler);

        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.getProject(1L, "project")).thenReturn(Mono.just(
                new ComicDramaRepository.ProjectRecord("project", 1L, "测试项目", "shots", 1L, 0,
                        OffsetDateTime.now(), OffsetDateTime.now())));
        when(repository.getAgentSessionId(1L, "project")).thenReturn(Mono.just("session-1"));
        when(sessionService.getSessionHistory(1L, "session-1")).thenReturn(Mono.just(List.of()));
        when(sessionService.getSessionSkillIds(1L, "session-1")).thenReturn(Mono.just(List.of()));
        when(sessionService.appendUserMessage(eq("session-1"), anyString(), anyString())).thenReturn(Mono.empty());
        when(sessionService.appendAssistantMessage(eq("session-1"), anyString(), anyString(), anyString()))
                .thenReturn(Mono.empty());
        when(skillPromptAssembler.normalizeNumericIds(any())).thenReturn(null);
        when(skillPromptAssembler.resolveEffectiveSkillIds(any(), any())).thenReturn(List.of());
        when(skillPromptAssembler.resolve(eq(1L), eq("comicDrama"), any(), eq(false)))
                .thenReturn(Mono.just(SkillPromptAssembler.ResolvedSkills.empty()));
        when(modelFactory.resolveBillableTextModel(any(), any())).thenReturn(Mono.just(
                new AgentScopeModelFactory.TextModelSelection(
                        mock(Model.class), "channel-1", "deepseek-v4-flash", "deepseek-v4-flash", "openai", BigDecimal.ZERO, 0L)));
    }

    @Test
    void shouldIncludeLiveAssetReadinessAndFilterStaleGenerateAssetsSuggestionWhenAllReady() {
        ComicDramaDtos.AssetVersion v1 = new ComicDramaDtos.AssetVersion(
                "av1", "asset1", "标准版", "default", "", List.of(), new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.AssetVersion v2 = new ComicDramaDtos.AssetVersion(
                "av2", "asset2", "默认参考", "default", "",
                List.of(JSONObject.of("url", "https://example.com/ref.png")), new JSONObject(), "active", 1L, null, null);
        when(repository.listAssetVersionsByIds("project", List.of("av1", "av2")))
                .thenReturn(Flux.just(v1, v2));

        ComicDramaDtos.MediaResult m1 = new ComicDramaDtos.MediaResult(
                "media-1", "assetVersion", "av1", "image", "task-1", new JSONObject(),
                JSONObject.of("items", List.of(JSONObject.of("url", "https://example.com/av1.png"))),
                "completed", true, "", OffsetDateTime.now(), OffsetDateTime.now());
        ComicDramaDtos.Workspace workspace = workspaceWithMedia(List.of(m1));
        when(comicDramaService.getWorkspace("project")).thenReturn(Mono.just(workspace));

        ReActAgent agent = mock(ReActAgent.class);
        Msg msg = mock(Msg.class);
        when(agentFactory.comicDramaAgent(any(), anyString())).thenReturn(agent);
        when(agent.call(anyString(), eq(ComicDramaAgentContracts.AgentTurnResult.class), any(RuntimeContext.class)))
                .thenReturn(Mono.just(msg));
        when(msg.getStructuredData(ComicDramaAgentContracts.AgentTurnResult.class)).thenReturn(
                new ComicDramaAgentContracts.AgentTurnResult(
                        "提示词已准备。",
                        List.of(),
                        List.of(
                                new ComicDramaAgentContracts.ProposedAction("generateAssets", "补齐缺失资产图", "生成缺失图", List.of("s1", "s2")),
                                new ComicDramaAgentContracts.ProposedAction("composePrompts", "批量合成提示词", "合成提示词", List.of("s1", "s2")))));

        ComicDramaDtos.AgentChatResponse response = service.chat(new ComicDramaDtos.AgentChatRequest(
                "project", "ep1", "shot1", List.of(), "检查一下", "deepseek-v4-flash")).block();

        assertNotNull(response);
        assertEquals(1, response.suggestions().size());
        assertEquals("composePrompts", response.suggestions().getFirst().actionType());

        ArgumentCaptor<String> inputCaptor = ArgumentCaptor.forClass(String.class);
        verify(agent).call(inputCaptor.capture(), eq(ComicDramaAgentContracts.AgentTurnResult.class), any(RuntimeContext.class));
        JSONObject input = JSON.parseObject(inputCaptor.getValue());
        JSONObject assetSummary = input.getJSONObject("assetSummary");
        assertEquals(2, assetSummary.getIntValue("episodeReadyAssetVersions"));
        assertEquals(0, assetSummary.getIntValue("episodeMissingAssetVersions"));

        JSONArray shots = input.getJSONArray("shots");
        assertEquals("allReady", shots.getJSONObject(0).getString("assetImageStatus"));
        assertEquals(0, shots.getJSONObject(0).getIntValue("missingAssetImageCount"));
        assertEquals("ready", shots.getJSONObject(0).getJSONArray("assets").getJSONObject(0).getString("status"));
        assertFalse(shots.getJSONObject(0).getJSONArray("assets").getJSONObject(0).containsKey("id"));
        assertEquals("allReady", shots.getJSONObject(1).getString("assetImageStatus"));
    }

    @Test
    void shouldNarrowGenerateAssetsSuggestionToShotsActuallyMissingAssetImages() {
        ComicDramaDtos.AssetVersion v1 = new ComicDramaDtos.AssetVersion(
                "av1", "asset1", "标准版", "default", "", List.of(), new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.AssetVersion v2 = new ComicDramaDtos.AssetVersion(
                "av2", "asset2", "夜景版", "variant", "", List.of(), new JSONObject(), "active", 1L, null, null);
        when(repository.listAssetVersionsByIds("project", List.of("av1", "av2")))
                .thenReturn(Flux.just(v1, v2));

        ComicDramaDtos.MediaResult m1 = new ComicDramaDtos.MediaResult(
                "media-1", "assetVersion", "av1", "image", "task-1", new JSONObject(),
                JSONObject.of("items", List.of(JSONObject.of("url", "https://example.com/av1.png"))),
                "completed", true, "", OffsetDateTime.now(), OffsetDateTime.now());
        ComicDramaDtos.Workspace workspace = workspaceWithMedia(List.of(m1));
        when(comicDramaService.getWorkspace("project")).thenReturn(Mono.just(workspace));

        ReActAgent agent = mock(ReActAgent.class);
        Msg msg = mock(Msg.class);
        when(agentFactory.comicDramaAgent(any(), anyString())).thenReturn(agent);
        when(agent.call(anyString(), eq(ComicDramaAgentContracts.AgentTurnResult.class), any(RuntimeContext.class)))
                .thenReturn(Mono.just(msg));
        when(msg.getStructuredData(ComicDramaAgentContracts.AgentTurnResult.class)).thenReturn(
                new ComicDramaAgentContracts.AgentTurnResult(
                        "s2 仍缺少场景图。",
                        List.of(),
                        List.of(new ComicDramaAgentContracts.ProposedAction(
                                "generateAssets", "补齐缺失资产图", "生成缺失资产图", List.of("s1", "s2")))));

        ComicDramaDtos.AgentChatResponse response = service.chat(new ComicDramaDtos.AgentChatRequest(
                "project", "ep1", "shot2", List.of(), "还有缺图吗", "deepseek-v4-flash")).block();

        assertNotNull(response);
        assertEquals(1, response.suggestions().size());
        assertEquals(List.of("shot2"), response.suggestions().getFirst().shotIds());

        ArgumentCaptor<String> inputCaptor = ArgumentCaptor.forClass(String.class);
        verify(agent).call(inputCaptor.capture(), eq(ComicDramaAgentContracts.AgentTurnResult.class), any(RuntimeContext.class));
        JSONObject input = JSON.parseObject(inputCaptor.getValue());
        assertEquals(1, input.getJSONObject("assetSummary").getIntValue("episodeMissingAssetVersions"));
        JSONArray shots = input.getJSONArray("shots");
        assertTrue("allReady".equals(shots.getJSONObject(0).getString("assetImageStatus")));
        assertEquals("missing", shots.getJSONObject(1).getString("assetImageStatus"));
        assertEquals(1, shots.getJSONObject(1).getIntValue("missingAssetImageCount"));
    }

    @Test
    void shouldAppendAssistantAndUserMessagesWithTrimmedText() {
        String meta = "{\"kind\":\"comicDramaCard\",\"recordId\":\"card_1\"}";
        service.appendMessage(new ComicDramaDtos.AppendAgentMessageRequest(
                "project", "assistant", "  待确认 · 批量合成提示词（已确认）  ", meta)).block();
        verify(sessionService).appendAssistantMessage(
                eq("session-1"), anyString(), eq("待确认 · 批量合成提示词（已确认）"), eq(meta));

        service.appendMessage(new ComicDramaDtos.AppendAgentMessageRequest(
                "project", "user", "  确认执行  ", null)).block();
        verify(sessionService).appendUserMessage(eq("session-1"), anyString(), eq("确认执行"));
    }

    private ComicDramaDtos.Workspace workspaceWithMedia(List<ComicDramaDtos.MediaResult> media) {
        ScriptDtos.ProjectDetail scriptProject = mock(ScriptDtos.ProjectDetail.class);
        ScriptDtos.ProjectOverview overview = mock(ScriptDtos.ProjectOverview.class);
        when(overview.title()).thenReturn("测试漫剧");
        when(scriptProject.overview()).thenReturn(overview);
        when(scriptProject.episodes()).thenReturn(List.of());

        ComicDramaDtos.ProductionSettings settings = new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "portrait", "9:16", "国漫3D", "现代", "抖音", "短剧");
        ComicDramaDtos.ProductionProgress progress = new ComicDramaDtos.ProductionProgress(2, 2, 2, 0, 0, 0);
        ComicDramaDtos.Readiness readiness = new ComicDramaDtos.Readiness("project", true, List.of());

        ComicDramaDtos.Asset a1 = new ComicDramaDtos.Asset("asset1", "character", null, "林川", "主角", new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.Asset a2 = new ComicDramaDtos.Asset("asset2", "scene", null, "练功房", "夜景", new JSONObject(), "active", 1L, null, null);
        ComicDramaDtos.Shot s1 = new ComicDramaDtos.Shot(
                "shot1", "ep1", null, "", 1, 0, BigDecimal.valueOf(5), "中景", "", "画面1", "动作1", "固定", "", "", "", "", false,
                "ready", List.of("av1"), 1L, null, null);
        ComicDramaDtos.Shot s2 = new ComicDramaDtos.Shot(
                "shot2", "ep1", null, "", 2, 1, BigDecimal.valueOf(5), "近景", "", "画面2", "动作2", "推镜", "", "", "", "", false,
                "ready", List.of("av2"), 1L, null, null);
        return new ComicDramaDtos.Workspace(
                "project", "project", scriptProject, settings, 1L, 50, progress, readiness,
                List.of(a1, a2), List.of(s1, s2), List.of(), List.of(), media, List.of(),
                List.of(), List.of(), 0, List.of(), List.of());
    }
}
