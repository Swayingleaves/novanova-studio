package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.repository.ComicDramaRepository.ShotReferenceImage;
import com.novanovastudio.security.CurrentUserProvider;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 漫剧提示词来源继承、图片任务与扣费前校验的业务测试。
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-28 10:00
 */
class ComicDramaPromptServiceTest {
    /** 仓储依赖。 */
    private ComicDramaRepository repository;
    /** 共享提示词 Agent。 */
    private StoryboardAgentService storyboardAgentService;
    /** 计费和底层任务依赖。 */
    private AiTaskService aiTaskService;
    /** 独立提示词定价。 */
    private ComicDramaFinalPromptPricingService pricingService;
    /** 本次固定模型，通用价格与专项价格不同。 */
    private final com.novanovastudio.agent.AgentScopeModelFactory.TextModelSelection model =
            new com.novanovastudio.agent.AgentScopeModelFactory.TextModelSelection(null, "model-config", "model", "模型", "渠道", BigDecimal.TEN, 0L);
    /** 被测业务服务。 */
    private ComicDramaService service;
    /** 角色图片。 */
    private final ShotReferenceImage actor = image("character", "actor");
    /** 分镜图片。 */
    private final ShotReferenceImage frame = image("storyboard", "frame");

    /** 建立独立依赖及项目权限、事务边界。 */
    @BeforeEach
    void setUp() {
        repository = mock(ComicDramaRepository.class);
        storyboardAgentService = mock(StoryboardAgentService.class);
        when(storyboardAgentService.refundPromptComposition(anyString(), any(), anyLong())).thenReturn(Mono.empty());
        aiTaskService = mock(AiTaskService.class);
        pricingService = mock(ComicDramaFinalPromptPricingService.class);
        when(pricingService.prepare("model", 1L)).thenReturn(Mono.just(
                new ComicDramaFinalPromptPricingService.PreparedPricing(model, BigDecimal.ONE, 1L)));
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        TransactionalOperator transaction = mock(TransactionalOperator.class);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(7L));
        when(repository.getProject(7L, "project")).thenReturn(Mono.just(new ComicDramaRepository.ProjectRecord(
                "project", 7L, "测试项目", "draft", 3L, 1, OffsetDateTime.now(), OffsetDateTime.now())));
        when(repository.getShot("project", "shot")).thenReturn(Mono.just(shot("shot", 1)));
        when(repository.advanceRevision(7L, "project", 3L)).thenReturn(Mono.just(4L));
        when(repository.createPromptVersion(eq("project"), any())).thenReturn(Mono.empty());
        when(repository.refreshProjectProductionStatus("project")).thenReturn(Mono.empty());
        when(transaction.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));
        service = new ComicDramaService(currentUserProvider, repository, mock(ScriptService.class),
                storyboardAgentService, pricingService, aiTaskService, mock(PersistenceService.class), transaction, new NovanovaProperties(),
                com.novanovastudio.MediaAccessTestSupport.echo());
    }

    /** 单条合成和批量合成必须生成完全相同的正文、说明和映射。 */
    @Test
    void shouldComposeSingleAndBatchWithSameReferenceInstructions() {
        ComicDramaDtos.Shot shot = shot("shot", 1);
        when(repository.getShot("project", "shot")).thenReturn(Mono.just(shot));
        when(repository.listShots("project", null, null)).thenReturn(Flux.just(shot));
        when(repository.getSettings("project")).thenReturn(Mono.just(new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "landscape", "16:9", "国风", "", "", "")));
        when(repository.listShotStoryboardAssets("project", "shot")).thenReturn(Flux.just(
                new StoryboardDtos.StoryboardAsset("no-image", "prop", "无图道具", "只保留文字描述")));
        when(repository.listShotReferencesForVideo("project", "shot")).thenReturn(Mono.just(List.of(frame, actor)));
        when(repository.nextPromptVersion("project", "shot")).thenReturn(Mono.just(1));
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString())).thenReturn(Mono.just(new StoryboardDtos.ComposePromptsResponse(
                List.of(new StoryboardDtos.StoryboardPrompt("shot", "八段正文及无图道具描述")), BigDecimal.ONE)));

        ComicDramaDtos.PromptVersion single = service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, true)).block();
        service.composePrompts(new ComicDramaDtos.ComposePromptsRequest("project", 3L, List.of("shot"), "model", 1L, true)).block();

        ArgumentCaptor<ComicDramaDtos.PromptVersion> versions = ArgumentCaptor.forClass(ComicDramaDtos.PromptVersion.class);
        verify(repository, times(2)).createPromptVersion(eq("project"), versions.capture());
        ComicDramaDtos.PromptVersion batch = versions.getAllValues().getLast();
        assertEquals(single.prompt(), batch.prompt());
        assertEquals(single.sourceSnapshot().getJSONArray("referenceImages"), batch.sourceSnapshot().getJSONArray("referenceImages"));
        assertEquals("draft", single.status());
        assertEquals("adopted", batch.status());
        assertEquals(2, batch.sourceSnapshot().getJSONArray("referenceImages").size());
        ArgumentCaptor<StoryboardDtos.ComposePromptsRequest> agent = ArgumentCaptor.forClass(StoryboardDtos.ComposePromptsRequest.class);
        verify(storyboardAgentService, times(2)).composePrompts(agent.capture(), eq(model), eq(BigDecimal.ONE), anyString());
        assertEquals("无图道具", agent.getValue().assets().getFirst().name());
    }

    /** 采用草稿和手动编辑均保留原引用，修改正文不能让过期引用重新有效。 */
    @Test
    void shouldInheritDraftSnapshotAndKeepStaleReferencesStale() {
        ComicDramaDtos.PromptVersion draft = prompt("shot", List.of(actor));
        when(repository.nextPromptVersion("project", "shot")).thenReturn(Mono.just(2));
        when(repository.listPromptVersions("project", "shot")).thenReturn(Flux.just(draft));
        ComicDramaDtos.PromptVersion adopted = service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", ComicDramaPromptReferences.body(draft), 1, draft.id())).block();
        assertEquals(draft.prompt(), adopted.prompt());
        assertEquals(draft.sourceSnapshot(), adopted.sourceSnapshot());
        ComicDramaDtos.PromptVersion edited = service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", "新正文", 1, draft.id())).block();
        assertEquals("新正文", ComicDramaPromptReferences.body(edited));
        assertEquals(draft.sourceSnapshot().getJSONArray("referenceImages"), edited.sourceSnapshot().getJSONArray("referenceImages"));
        assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(edited, List.of(frame, actor), 1));
        verify(repository, never()).listShotReferencesForVideo(anyString(), anyString());
    }

    /** 只有首次手动创建按当前图片构建说明；未显式传来源时也不能覆盖已有来源。 */
    @Test
    void shouldInitializeOnlyFirstManualPromptAndPreserveLegacyStaleness() {
        when(repository.nextPromptVersion("project", "shot")).thenReturn(Mono.just(1));
        when(repository.listPromptVersions("project", "shot")).thenReturn(Flux.empty());
        when(repository.listShotReferencesForVideo("project", "shot")).thenReturn(Mono.just(List.of(actor)));
        ComicDramaDtos.PromptVersion first = service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", "手动正文", 0, null)).block();
        assertTrue(first.prompt().contains("@图片1"));
        assertDoesNotThrow(() -> ComicDramaPromptReferences.validate(first, List.of(actor), 1));
        ComicDramaDtos.PromptVersion legacy = new ComicDramaDtos.PromptVersion("legacy", "shot", 1, "manual",
                "旧版正文", new JSONObject(), "model", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
        when(repository.nextPromptVersion("project", "shot")).thenReturn(Mono.just(2));
        when(repository.listPromptVersions("project", "shot")).thenReturn(Flux.just(legacy));
        ComicDramaDtos.PromptVersion edited = service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", "旧版编辑", 1, null)).block();
        assertFalse(edited.sourceSnapshot().containsKey("referenceImages"));
        assertThrows(BusinessException.class, () -> ComicDramaPromptReferences.validate(edited, List.of(actor), 1));
        verify(repository, times(1)).listShotReferencesForVideo("project", "shot");
    }

    /** 来源必须属于当前镜头，版本冲突仍在任何写入前被拒绝。 */
    @Test
    void shouldRejectForeignSourceAndVersionConflict() {
        when(repository.nextPromptVersion("project", "shot")).thenReturn(Mono.just(3));
        when(repository.listPromptVersions("project", "shot")).thenReturn(Flux.just(prompt("shot", List.of(actor))));
        assertThrows(BusinessException.class, () -> service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", "正文", 2, "foreign-version")).block());
        assertThrows(BusinessException.class, () -> service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", "正文", 1, null)).block());
        verify(repository, never()).createPromptVersion(anyString(), any());
    }

    /** 参考图片变化时不再阻断报价和视频生成，报价返回提示与受影响镜头，提交沿用原正文并按当前参考图更新说明。 */
    @Test
    void shouldWarnInsteadOfRejectingWhenVideoReferenceImagesChanged() {
        bindGeneration("valid", 1, prompt("valid", List.of(actor)), List.of(actor));
        bindGeneration("stale", 2, prompt("stale", List.of(actor)), List.of(frame, actor));
        when(aiTaskService.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        when(repository.createMediaResult(eq("project"), any())).thenReturn(Mono.empty());
        when(repository.createBatchTask(eq(7L), eq("project"), any())).thenReturn(Mono.empty());
        when(repository.updateBatchTaskProgress(eq("project"), anyString(), anyInt(), anyInt(), anyString())).thenReturn(Mono.empty());
        when(aiTaskService.createTask(any(AiTaskDtos.CreateAiTaskRequest.class), any()))
                .thenReturn(Mono.just(new AiTaskDtos.AiGenerationTaskResponse(
                        "task", "video", "model", "provider", "queued", 0, new JSONObject(), new JSONObject(),
                        "", null, null, null, null, null)));

        JSONObject settings = JSONObject.of("mediaType", "video");
        ComicDramaDtos.GenerationEstimate estimate = service.estimateGeneration(new ComicDramaDtos.EstimateGenerationRequest(
                "project", "shot", List.of("valid", "stale"), "model", settings)).block();
        assertNotNull(estimate);
        assertEquals(2, estimate.taskCount());
        assertEquals(List.of("stale"), estimate.stalePromptShotIds());
        assertEquals(1, estimate.warnings().size());
        assertTrue(estimate.warnings().getFirst().contains("镜头2"));
        assertTrue(estimate.warnings().getFirst().contains("参考图片已变化"));

        ComicDramaDtos.GenerationTaskResult single = service.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                "project", 3L, "shot", List.of("stale"), "model", settings, true)).block();
        assertNotNull(single);
        assertEquals(1, single.taskCount());

        ComicDramaDtos.BatchTask batch = service.createBatchTask(new ComicDramaDtos.CreateBatchTaskRequest(
                "project", 3L, "project", List.of("valid", "stale"), "video", "model", settings, true)).block();
        assertNotNull(batch);
        assertEquals(2, batch.totalCount());

        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> submitted = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService, times(3)).createTask(submitted.capture(), any());
        AiTaskDtos.CreateAiTaskRequest staleTask = submitted.getAllValues().getFirst();
        assertTrue(staleTask.prompt().startsWith("八段正文"));
        assertTrue(staleTask.prompt().contains("@图片1"));
        assertTrue(staleTask.prompt().contains("@图片2"));
        assertEquals(List.of(frame.reference(), actor.reference()), staleTask.references());
    }

    /** 手动编辑提示词并显式同步参考图时，应按当前最新参考图刷新快照并消除过期状态。 */
    @Test
    void shouldRefreshReferenceSnapshotWhenSavingEditedPromptWithSyncReferences() {
        ComicDramaDtos.PromptVersion draft = prompt("shot", List.of(actor));
        when(repository.nextPromptVersion("project", "shot")).thenReturn(Mono.just(2));
        when(repository.listPromptVersions("project", "shot")).thenReturn(Flux.just(draft));
        when(repository.listShotReferencesForVideo("project", "shot")).thenReturn(Mono.just(List.of(frame, actor)));
        ComicDramaDtos.PromptVersion synced = service.savePrompt(new ComicDramaDtos.SavePromptRequest(
                "project", 3L, "shot", "优化后的正文", 1, draft.id(), true)).block();
        assertNotNull(synced);
        assertEquals("优化后的正文", ComicDramaPromptReferences.body(synced));
        assertFalse(ComicDramaPromptReferences.hasReferenceChanges(synced, List.of(frame, actor)));
        assertTrue(synced.prompt().contains("@图片2"));
    }

    /** 图片任务使用相同正文但移除自身分镜图并独立编号，快照记录实际输入。 */
    @Test
    void shouldSubmitImageWithOnlyAssetReferencesAndVideoWithExactSavedPrompt() {
        ComicDramaDtos.PromptVersion version = prompt("shot", List.of(frame, actor));
        bindGeneration("shot", 1, version, List.of(frame, actor));
        when(repository.listShotAssetReferenceImages("project", "shot")).thenReturn(Flux.just(actor));
        when(aiTaskService.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        when(aiTaskService.createTask(any(), any())).thenReturn(Mono.just(new AiTaskDtos.AiGenerationTaskResponse(
                "task", "image", "model", "provider", "queued", 0, new JSONObject(), new JSONObject(),
                null, null, null, null, null, null)));
        when(repository.createMediaResult(eq("project"), any())).thenReturn(Mono.empty());
        ComicDramaDtos.GenerationTaskResult image = service.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                "project", 3L, "shot", List.of("shot"), "model", JSONObject.of("mediaType", "image"), true)).block();
        service.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest(
                "project", 3L, "shot", List.of("shot"), "model", JSONObject.of("mediaType", "video"), true)).block();
        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> tasks = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService, times(2)).createTask(tasks.capture(), any());
        AiTaskDtos.CreateAiTaskRequest imageTask = tasks.getAllValues().getFirst();
        assertEquals(List.of(actor.reference()), imageTask.references());
        assertTrue(imageTask.prompt().contains("@图片1"));
        assertFalse(imageTask.prompt().contains("@图片2"));
        assertFalse(imageTask.prompt().contains("首帧与构图参考"));
        ArgumentCaptor<ComicDramaDtos.MediaResult> media = ArgumentCaptor.forClass(ComicDramaDtos.MediaResult.class);
        verify(repository, times(2)).createMediaResult(eq("project"), media.capture());
        JSONObject input = media.getAllValues().getFirst().inputSnapshot();
        assertEquals(imageTask.prompt(), input.getString("prompt"));
        assertEquals(ComicDramaPromptReferences.mapping(List.of(actor)), input.getJSONArray("referenceImages"));
        AiTaskDtos.CreateAiTaskRequest videoTask = tasks.getAllValues().getLast();
        assertEquals(version.prompt(), videoTask.prompt());
        assertEquals(List.of(frame.reference(), actor.reference()), videoTask.references());
        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> quoted = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService, times(2)).quoteTaskCredits(quoted.capture());
        assertEquals(quoted.getAllValues(), tasks.getAllValues());
    }

    /** 旧版无图提示词继续作为文生视频报价。 */
    @Test
    void shouldQuoteLegacyTextToVideoWithoutReferenceSnapshot() {
        ComicDramaDtos.PromptVersion legacy = new ComicDramaDtos.PromptVersion("legacy", "shot", 1, "manual",
                "旧版正文", new JSONObject(), "model", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
        bindGeneration("shot", 1, legacy, List.of());
        when(aiTaskService.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        service.estimateGeneration(new ComicDramaDtos.EstimateGenerationRequest("project", "shot", List.of("shot"),
                "model", JSONObject.of("mediaType", "video", "seconds", "15"))).block();
        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> quoted = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService).quoteTaskCredits(quoted.capture());
        assertEquals("旧版正文", quoted.getValue().prompt());
        assertEquals("text-to-video", quoted.getValue().videoGenerationMode());
        assertEquals("15", quoted.getValue().parameters().get("seconds"));
    }

    /** 批量视频报价和提交均使用各镜头规划时长，而非共享设置中的默认时长。 */
    @Test
    void shouldUsePlannedDurationForEachBatchShot() {
        bindGeneration("five-seconds", 1, BigDecimal.valueOf(5));
        bindGeneration("four-seconds", 2, BigDecimal.valueOf(4));
        when(aiTaskService.quoteTaskCredits(any())).thenReturn(Mono.just(BigDecimal.ONE));
        when(repository.createMediaResult(eq("project"), any())).thenReturn(Mono.empty());
        when(repository.refreshProjectProductionStatus("project")).thenReturn(Mono.empty());
        AiTaskDtos.AiGenerationTaskResponse created = new AiTaskDtos.AiGenerationTaskResponse(
                "task", "video", "model", "provider", "queued", 0, new JSONObject(), new JSONObject(),
                "", null, null, null, null, null);
        when(aiTaskService.createTask(any(AiTaskDtos.CreateAiTaskRequest.class), any()))
                .thenReturn(Mono.just(created));

        service.createGenerationTask(new ComicDramaDtos.CreateGenerationTaskRequest("project", 3L, "shot",
                List.of("five-seconds", "four-seconds"), "model",
                JSONObject.of("mediaType", "video", "seconds", "15", "usePlannedShotDuration", true), true)).block();

        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> quoted = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService, times(2)).quoteTaskCredits(quoted.capture());
        assertEquals(List.of("5", "4"), quoted.getAllValues().stream()
                .map(request -> request.parameters().get("seconds")).toList());
        ArgumentCaptor<AiTaskDtos.CreateAiTaskRequest> submitted = ArgumentCaptor.forClass(AiTaskDtos.CreateAiTaskRequest.class);
        verify(aiTaskService, times(2)).createTask(submitted.capture(), any());
        assertEquals(List.of("5", "4"), submitted.getAllValues().stream()
                .map(request -> request.parameters().get("seconds")).toList());
        assertTrue(submitted.getAllValues().stream().allMatch(request -> !request.parameters().containsKey("usePlannedShotDuration")));
        ArgumentCaptor<ComicDramaDtos.MediaResult> saved = ArgumentCaptor.forClass(ComicDramaDtos.MediaResult.class);
        verify(repository, times(2)).createMediaResult(eq("project"), saved.capture());
        assertEquals(List.of("5", "4"), saved.getAllValues().stream()
                .map(media -> media.inputSnapshot().getString("seconds")).toList());
    }

    /** 未确认费用时，单镜头和批量入口均不得查询价格、调用模型或保存版本。 */
    @Test
    void shouldRejectUnconfirmedPromptComposition() {
        clearInvocations(repository, pricingService, storyboardAgentService);
        assertThrows(BusinessException.class, () -> service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, false)).block());
        assertThrows(BusinessException.class, () -> service.composePrompts(
                new ComicDramaDtos.ComposePromptsRequest("project", 3L, List.of("shot"), "model", 1L, false)).block());
        verifyNoInteractions(repository, pricingService, storyboardAgentService);
    }

    /** 未定价或修订过期时，单镜头和批量入口均不得调用模型或保存版本。 */
    @Test
    void shouldRejectPricingBeforeEveryPromptEntry() {
        bindPromptComposition();
        when(pricingService.prepare("model", 1L)).thenReturn(Mono.error(new BusinessException(
                com.novanovastudio.common.ErrorCode.DATA_CONFLICT, "价格已变化")));
        assertThrows(BusinessException.class, () -> service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, true)).block());
        assertThrows(BusinessException.class, () -> service.composePrompts(
                new ComicDramaDtos.ComposePromptsRequest("project", 3L, List.of("shot", "second"), "model", 1L, true)).block());
        verifyNoInteractions(storyboardAgentService);
        verify(repository, never()).createPromptVersion(anyString(), any());
    }

    /** 同一批次只准备一次价格，成功版本和汇总仅计成功镜头，全部失败为零。 */
    @Test
    void shouldShareBatchSnapshotAndSummarizeOnlySuccessfulShots() {
        bindPromptComposition();
        AtomicBoolean priceChanged = new AtomicBoolean();
        when(pricingService.prepare("model", 1L)).thenAnswer(invocation -> priceChanged.get()
                ? Mono.error(new IllegalStateException("后台已改价"))
                : Mono.just(new ComicDramaFinalPromptPricingService.PreparedPricing(model, BigDecimal.ONE, 1L)));
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString())).thenAnswer(invocation -> {
            StoryboardDtos.ComposePromptsRequest request = invocation.getArgument(0);
            String shotId = request.shots().getFirst().id();
            // 模拟批量执行期间后台改价，已启动批次继续使用原快照。
            priceChanged.set(true);
            return "second".equals(shotId) ? Mono.error(new IllegalStateException("模型失败")) : Mono.just(
                    new StoryboardDtos.ComposePromptsResponse(List.of(new StoryboardDtos.StoryboardPrompt(shotId, "正文")), BigDecimal.ONE));
        });
        var result = service.composePrompts(new ComicDramaDtos.ComposePromptsRequest(
                "project", 3L, List.of("shot", "second"), "model", 1L, true)).block();
        assertEquals(List.of("shot"), result.succeededShotIds());
        assertEquals(List.of("second"), result.failedShotIds());
        assertEquals(0, BigDecimal.ONE.compareTo(result.chargedCredits()));
        verify(pricingService).prepare("model", 1L);
        verify(storyboardAgentService, times(2)).composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString());
        ArgumentCaptor<ComicDramaDtos.PromptVersion> version = ArgumentCaptor.forClass(ComicDramaDtos.PromptVersion.class);
        verify(repository).createPromptVersion(eq("project"), version.capture());
        assertEquals(BigDecimal.ONE, version.getValue().chargedCredits());

        when(pricingService.prepare("model", 1L)).thenReturn(Mono.just(
                new ComicDramaFinalPromptPricingService.PreparedPricing(model, BigDecimal.ONE, 1L)));
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString()))
                .thenReturn(Mono.error(new IllegalStateException("模型失败")));
        var failed = service.composePrompts(new ComicDramaDtos.ComposePromptsRequest(
                "project", 3L, List.of("shot", "second"), "model", 1L, true)).block();
        assertTrue(failed.succeededShotIds().isEmpty());
        assertEquals(2, failed.failedShotIds().size());
        assertEquals(0, failed.chargedCredits().signum());
        verify(repository, times(1)).createPromptVersion(anyString(), any());
    }

    /** 明确保存的免费价格必须原样传递并记录在生成版本中。 */
    @Test
    void shouldAllowFreePromptComposition() {
        bindPromptComposition();
        when(pricingService.prepare("model", 1L)).thenReturn(Mono.just(
                new ComicDramaFinalPromptPricingService.PreparedPricing(model, BigDecimal.ZERO, 1L)));
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ZERO), anyString())).thenReturn(Mono.just(
                new StoryboardDtos.ComposePromptsResponse(List.of(new StoryboardDtos.StoryboardPrompt("shot", "正文")), BigDecimal.ZERO)));
        var version = service.composePrompt(new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, true)).block();
        assertEquals(0, version.chargedCredits().signum());
        verify(storyboardAgentService).composePrompts(any(), eq(model), eq(BigDecimal.ZERO), anyString());
    }

    /** 单镜头写库失败后按原扣费操作退款。 */
    @Test
    void shouldRefundSinglePromptWhenPersistenceFails() {
        bindPromptComposition();
        stubSuccessfulComposition();
        when(repository.createPromptVersion(eq("project"), any())).thenReturn(Mono.error(new IllegalStateException("写库失败")));
        assertThrows(IllegalStateException.class, () -> service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, true)).block());
        ArgumentCaptor<String> operation = ArgumentCaptor.forClass(String.class);
        verify(storyboardAgentService).composePrompts(any(), eq(model), eq(BigDecimal.ONE), operation.capture());
        verify(storyboardAgentService).refundPromptComposition(operation.getValue(), BigDecimal.ONE, model.ownerTeamId());
    }

    /** 批量写库事务失败时，单次退款异常不能阻止其他已扣费镜头退款。 */
    @Test
    void shouldRefundEveryComposedPromptWhenBatchPersistenceFails() {
        bindPromptComposition();
        stubSuccessfulComposition();
        when(repository.advanceRevision(7L, "project", 3L)).thenReturn(Mono.error(new IllegalStateException("版本冲突")));
        when(storyboardAgentService.refundPromptComposition(anyString(), any(), anyLong()))
                .thenReturn(Mono.error(new IllegalStateException("退款异常")), Mono.empty());
        IllegalStateException failure = assertThrows(IllegalStateException.class, () -> service.composePrompts(
                new ComicDramaDtos.ComposePromptsRequest("project", 3L, List.of("shot", "second"), "model", 1L, true)).block());
        assertEquals("版本冲突", failure.getMessage());
        ArgumentCaptor<String> charged = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> refunded = ArgumentCaptor.forClass(String.class);
        verify(storyboardAgentService, times(2)).composePrompts(any(), eq(model), eq(BigDecimal.ONE), charged.capture());
        verify(storyboardAgentService, times(2)).refundPromptComposition(refunded.capture(), eq(BigDecimal.ONE), eq(model.ownerTeamId()));
        assertEquals(new java.util.HashSet<>(charged.getAllValues()), new java.util.HashSet<>(refunded.getAllValues()));
        assertEquals(2, new java.util.HashSet<>(charged.getAllValues()).size());
    }

    /** 转换失败退原扣费；模型调用失败由底层退款，避免重复补偿。 */
    @Test
    void shouldRefundOnlySuccessfulModelCallsWhenConversionFails() {
        bindPromptComposition();
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString()))
                .thenReturn(Mono.just(new StoryboardDtos.ComposePromptsResponse(List.of(), BigDecimal.ONE)));
        assertThrows(java.util.NoSuchElementException.class, () -> service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, true)).block());
        verify(storyboardAgentService).refundPromptComposition(anyString(), eq(BigDecimal.ONE), eq(model.ownerTeamId()));
        clearInvocations(storyboardAgentService);
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString()))
                .thenReturn(Mono.error(new IllegalStateException("模型失败")));
        assertThrows(IllegalStateException.class, () -> service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot", "model", 1L, true)).block());
        verify(storyboardAgentService, never()).refundPromptComposition(anyString(), any(), anyLong());
    }

    /** 让模型按请求镜头返回成功正文。 */
    private void stubSuccessfulComposition() {
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString())).thenAnswer(invocation -> {
            StoryboardDtos.ComposePromptsRequest request = invocation.getArgument(0);
            return Mono.just(new StoryboardDtos.ComposePromptsResponse(List.of(new StoryboardDtos.StoryboardPrompt(
                    request.shots().getFirst().id(), "正文")), BigDecimal.ONE));
        });
    }

    /** 初始化两个镜头的提示词合成输入与版本持久化。 */
    private void bindPromptComposition() {
        when(repository.listShots("project", null, null)).thenReturn(Flux.just(shot("shot", 1), shot("second", 2)));
        when(repository.getSettings("project")).thenReturn(Mono.just(new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "landscape", "16:9", "国风", "", "", "")));
        for (String shotId : List.of("shot", "second")) {
            when(repository.listShotStoryboardAssets("project", shotId)).thenReturn(Flux.empty());
            when(repository.listShotReferencesForVideo("project", shotId)).thenReturn(Mono.just(List.of()));
            when(repository.nextPromptVersion("project", shotId)).thenReturn(Mono.just(1));
        }
    }

    /** 设置当前镜头及其采用版本和图片。
     * @param shotId 镜头标识
     * @param number 镜头序号
     * @param version 已采用版本
     * @param images 当前视频图片
     */
    private void bindGeneration(String shotId, int number, ComicDramaDtos.PromptVersion version, List<ShotReferenceImage> images) {
        when(repository.getShot("project", shotId)).thenReturn(Mono.just(shot(shotId, number)));
        when(repository.getLatestPrompt("project", shotId)).thenReturn(Mono.just(version));
        when(repository.listShotReferencesForVideo("project", shotId)).thenReturn(Mono.just(images));
    }

    /** 设置指定规划时长的镜头及其空引用提示词。
     * @param shotId 镜头标识
     * @param number 镜头序号
     * @param durationSeconds 镜头规划时长
     */
    private void bindGeneration(String shotId, int number, BigDecimal durationSeconds) {
        bindGeneration(shotId, number, prompt(shotId, List.of()), List.of());
        when(repository.getShot("project", shotId)).thenReturn(Mono.just(shot(shotId, number, durationSeconds)));
    }

    /** 创建指定来源的测试图片。
     * @param type 资产类型
     * @param id 媒体身份
     * @return 测试图片
     */
    private static ShotReferenceImage image(String type, String id) {
        return new ShotReferenceImage("storyboard".equals(type) ? "shot" : "assetVersion", id, type, id,
                new AiTaskDtos.AiTaskMediaReference(id, id, "image/png", id + ".png", "", "storyboard".equals(type) ? "first_frame" : "subject"));
    }

    /** 创建完整提示词版本。
     * @param shotId 所属镜头
     * @param images 生成时图片
     * @return 带快照的提示词版本
     */
    private static ComicDramaDtos.PromptVersion prompt(String shotId, List<ShotReferenceImage> images) {
        JSONObject snapshot = ComicDramaPromptReferences.snapshot("八段正文", images, new JSONObject());
        return new ComicDramaDtos.PromptVersion("prompt-" + shotId, shotId, 1, "ai", ComicDramaPromptReferences.fullPrompt(snapshot),
                snapshot, "model", BigDecimal.ZERO, "adopted", OffsetDateTime.now());
    }

    /** 创建带来源正文的镜头。
     * @param id 镜头标识
     * @param number 镜头序号
     * @return 测试镜头
     */
    private static ComicDramaDtos.Shot shot(String id, int number) {
        return shot(id, number, BigDecimal.valueOf(5));
    }

    /** 勾选生成字幕的镜头在合成最终提示词时应向 AI 传入字幕要求，并兜底确保最终提示词包含画面字幕显示。 */
    @Test
    void shouldIncludeSubtitleDisplayWhenShotEnablesSubtitles() {
        ComicDramaDtos.Shot subtitleShot = new ComicDramaDtos.Shot("shot-sub", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(5), "中景", "", "林川站在雨夜武馆门口", "", "缓慢推进", "冷色调雨夜",
                "名字划掉了，我自己挣回来。", "雨声", "", true, "ready", List.of("actor"), 0, null, null);
        when(repository.getShot("project", "shot-sub")).thenReturn(Mono.just(subtitleShot));
        when(repository.getSettings("project")).thenReturn(Mono.just(new ComicDramaDtos.ProductionSettings(
                "comicDrama", 1, 60, 60, "landscape", "16:9", "国风", "", "", "")));
        when(repository.listShotStoryboardAssets("project", "shot-sub")).thenReturn(Flux.empty());
        when(repository.listShotReferencesForVideo("project", "shot-sub")).thenReturn(Mono.just(List.of()));
        when(repository.nextPromptVersion("project", "shot-sub")).thenReturn(Mono.just(1));
        when(storyboardAgentService.composePrompts(any(), eq(model), eq(BigDecimal.ONE), anyString())).thenReturn(Mono.just(
                new StoryboardDtos.ComposePromptsResponse(List.of(new StoryboardDtos.StoryboardPrompt(
                        "shot-sub", "镜头规格：中景，5 秒。\n画面内容：林川站在武馆门口。\n场景：林氏武馆。\n视觉风格：国风")), BigDecimal.ONE)));

        ComicDramaDtos.PromptVersion composed = service.composePrompt(
                new ComicDramaDtos.ComposePromptRequest("project", "shot-sub", "model", 1L, true)).block();

        ArgumentCaptor<StoryboardDtos.ComposePromptsRequest> agent = ArgumentCaptor.forClass(StoryboardDtos.ComposePromptsRequest.class);
        verify(storyboardAgentService).composePrompts(agent.capture(), eq(model), eq(BigDecimal.ONE), anyString());
        assertTrue(agent.getValue().instruction().contains("画面字幕"));
        assertTrue(agent.getValue().instruction().contains("名字划掉了，我自己挣回来。"));
        assertTrue(composed.prompt().contains("中文字幕「名字划掉了，我自己挣回来。」"));
        assertTrue(composed.prompt().indexOf("中文字幕") < composed.prompt().indexOf("\n场景："));
    }

    /** 已有最终提示词的镜头，后续勾选或取消「生成字幕」以及修改对白时应自动同步更新最终提示词。 */
    @Test
    void shouldAutoSyncFinalPromptWhenTogglingShotSubtitlesAfterPromptGeneration() {
        ComicDramaDtos.Shot beforeShot = new ComicDramaDtos.Shot("shot-toggle", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(6), "中景", "", "林川推开武馆大门", "", "缓慢推进", "冷色调雨夜",
                "从今日起，你不配列在这本册子上。", "雨声", "", false, "ready", List.of("actor"), 0, null, null);
        ComicDramaDtos.Shot enabledShot = new ComicDramaDtos.Shot("shot-toggle", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(6), "中景", "", "林川推开武馆大门", "", "缓慢推进", "冷色调雨夜",
                "从今日起，你不配列在这本册子上。", "雨声", "", true, "ready", List.of("actor"), 0, null, null);
        JSONObject baseSnapshot = ComicDramaPromptReferences.snapshot(
                "【风格】国漫写实 3D，无字幕。【场景】傍晚的武馆前厅。", List.of(actor), new JSONObject());
        ComicDramaDtos.PromptVersion existingPrompt = new ComicDramaDtos.PromptVersion(
                "prompt-v1", "shot-toggle", 1, "ai", ComicDramaPromptReferences.fullPrompt(baseSnapshot),
                baseSnapshot, "model", BigDecimal.ONE, "adopted", OffsetDateTime.now());

        when(repository.validateShotSourceReferences(eq("project"), any())).thenReturn(Mono.just(true));
        when(repository.saveShot(eq("project"), any())).thenReturn(Mono.just(1L));
        when(repository.replaceShotAssetVersions(eq("project"), eq("shot-toggle"), eq(List.of("actor")))).thenReturn(Mono.just(1L));
        when(repository.getShot("project", "shot-toggle")).thenReturn(Mono.just(beforeShot), Mono.just(enabledShot));
        when(repository.getLatestPrompt("project", "shot-toggle")).thenReturn(Mono.just(existingPrompt));
        when(repository.nextPromptVersion("project", "shot-toggle")).thenReturn(Mono.just(2));

        service.saveShot(new ComicDramaDtos.SaveShotRequest("project", 3L, enabledShot)).block();

        ArgumentCaptor<ComicDramaDtos.PromptVersion> savedPrompt = ArgumentCaptor.forClass(ComicDramaDtos.PromptVersion.class);
        verify(repository).createPromptVersion(eq("project"), savedPrompt.capture());
        ComicDramaDtos.PromptVersion v2 = savedPrompt.getValue();
        assertEquals(2, v2.versionNumber());
        assertEquals("adopted", v2.status());
        assertFalse(ComicDramaPromptReferences.body(v2).contains("无字幕"));
        assertTrue(v2.prompt().contains("【字幕】仅在人物开口说出台词的对应时段，画面底部居中同步显示清晰简洁的中文字幕「从今日起，你不配列在这本册子上。」"));
        assertEquals(baseSnapshot.getJSONArray("referenceImages"), v2.sourceSnapshot().getJSONArray("referenceImages"));

        // 关闭生成字幕时自动移除已追加的字幕段落
        String removed = ComicDramaService.syncSubtitleInFinalPrompt(ComicDramaPromptReferences.body(v2), beforeShot);
        assertFalse(removed.contains("字幕"));
        assertTrue(removed.contains("【场景】傍晚的武馆前厅。"));

        // 开启字幕状态下修改对白时，自动更新字幕文案
        ComicDramaDtos.Shot editedDialogueShot = new ComicDramaDtos.Shot("shot-toggle", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(6), "中景", "", "林川推开武馆大门", "", "缓慢推进", "冷色调雨夜",
                "这笔账，今天连本带利算清。", "雨声", "", true, "ready", List.of("actor"), 0, null, null);
        String updatedDialogue = ComicDramaService.syncSubtitleInFinalPrompt(ComicDramaPromptReferences.body(v2), editedDialogueShot);
        assertTrue(updatedDialogue.contains("「这笔账，今天连本带利算清。」"));
        assertFalse(updatedDialogue.contains("你不配列在这本册子上"));
    }

    /** 分段时间戳提示词应自动把字幕绑定到台词所在秒数区间，剥离说话人前缀，并声明其余无台词时段不显示字幕。 */
    @Test
    void shouldBindSubtitleToExactDialogueTimeRangeInSlicedPrompt() {
        String slicedPrompt = "画面内容：0~2 秒：中景，林承岳背手站在木柱前；"
                + "2~4.5 秒：镜头向右侧横移，林承岳嘴唇开合，平直地说出“名字想要，自己挣回来。”；"
                + "4.5~7 秒：人群从前景掠过；"
                + "7~10 秒：林川抬头低声说“我会拿回来。”；"
                + "10~14 秒：镜头缓缓拉开。\n"
                + "场景：林氏武馆前厅。";
        ComicDramaDtos.Shot singleDialogueShot = new ComicDramaDtos.Shot("shot-time", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(14), "中景", "", "画面描述", "", "横移", "暖斜光",
                "林承岳：名字想要，自己挣回来。", "底噪", "", true, "ready", List.of("actor"), 0, null, null);

        String synced = ComicDramaService.syncSubtitleInFinalPrompt(slicedPrompt, singleDialogueShot);
        assertTrue(synced.contains("2~4.5 秒台词时段，画面底部居中同步显示清晰简洁的中文字幕「名字想要，自己挣回来。」"));
        assertFalse(synced.contains("「林承岳："));
        assertTrue(synced.contains("其余无台词时段不显示字幕"));
        assertTrue(synced.indexOf("2~4.5 秒台词时段") < synced.indexOf("\n场景："));

        // 取消勾选后完整还原，不残留时间段字幕描述
        ComicDramaDtos.Shot disabledShot = new ComicDramaDtos.Shot("shot-time", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(14), "中景", "", "画面描述", "", "横移", "暖斜光",
                "林承岳：名字想要，自己挣回来。", "底噪", "", false, "ready", List.of("actor"), 0, null, null);
        String restored = ComicDramaService.syncSubtitleInFinalPrompt(synced, disabledShot);
        assertFalse(restored.contains("字幕"));
        assertEquals(slicedPrompt, restored);

        // 多句台词分别绑定各自秒数区间
        ComicDramaDtos.Shot multiDialogueShot = new ComicDramaDtos.Shot("shot-time", null, null, "来源剧本", 1, 1,
                BigDecimal.valueOf(14), "中景", "", "画面描述", "", "横移", "暖斜光",
                "林承岳：名字想要，自己挣回来。\n林川：我会拿回来。", "底噪", "", true, "ready", List.of("actor"), 0, null, null);
        String multiSynced = ComicDramaService.syncSubtitleInFinalPrompt(slicedPrompt, multiDialogueShot);
        assertTrue(multiSynced.contains("2~4.5 秒显示中文字幕「名字想要，自己挣回来。」"));
        assertTrue(multiSynced.contains("7~10 秒显示中文字幕「我会拿回来。」"));
    }

    /** 创建指定规划时长的测试镜头。
     * @param id 镜头标识
     * @param number 镜头序号
     * @param durationSeconds 镜头规划时长
     * @return 测试镜头
     */
    private static ComicDramaDtos.Shot shot(String id, int number, BigDecimal durationSeconds) {
        return new ComicDramaDtos.Shot(id, null, null, "来源剧本", number, number, durationSeconds,
                "中景", "", "画面", "", "固定", "", "", "", "", false, "ready", List.of("actor"), 0, null, null);
    }
}
