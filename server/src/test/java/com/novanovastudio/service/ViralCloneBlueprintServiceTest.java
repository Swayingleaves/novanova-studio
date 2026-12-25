package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.PersistenceDtos.ObjectStorageConfig;
import com.novanovastudio.dto.ViralCloneBlueprintDtos.*;
import com.novanovastudio.dto.ViralCloneDtos.*;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.ViralCloneBlueprintRepository;
import com.novanovastudio.repository.ViralCloneBlueprintRepository.BatchRow;
import com.novanovastudio.repository.ViralCloneBlueprintRepository.BlueprintRow;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.service.AiTaskService.VideoCloneModelProfile;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.ViralCloneJobQueue;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻 V2 Phase C 蓝图与批量变体单元测试：
 * 覆盖权限隔离、cross-user sharedCopyRef 零拷贝引用、余额门禁与批次幂等。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 18:35:00
 */
class ViralCloneBlueprintServiceTest {

    private ViralCloneBlueprintRepository blueprintRepository;
    private ViralCloneRepository cloneRepository;
    private PersistenceRepository persistenceRepository;
    private ObjectStorageConfigService storageConfigService;
    private MediaAccessService mediaAccessService;
    private CreditRepository creditRepository;
    private AiTaskService aiTaskService;
    private ViralCloneService viralCloneService;
    private ViralCloneJobQueue jobQueue;
    private CurrentUserProvider currentUserProvider;
    private ViralCloneBlueprintService service;

    @BeforeEach
    void setUp() {
        blueprintRepository = mock(ViralCloneBlueprintRepository.class);
        cloneRepository = mock(ViralCloneRepository.class);
        persistenceRepository = mock(PersistenceRepository.class);
        storageConfigService = mock(ObjectStorageConfigService.class);
        mediaAccessService = mock(MediaAccessService.class);
        creditRepository = mock(CreditRepository.class);
        aiTaskService = mock(AiTaskService.class);
        viralCloneService = mock(ViralCloneService.class);
        jobQueue = mock(ViralCloneJobQueue.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        TransactionalOperator tx = mock(TransactionalOperator.class);
        when(tx.transactional(any(Mono.class))).thenAnswer(inv -> inv.getArgument(0));
        when(tx.transactional(any(Flux.class))).thenAnswer(inv -> inv.getArgument(0));

        service = new ViralCloneBlueprintService(
                blueprintRepository, cloneRepository, persistenceRepository,
                storageConfigService, mediaAccessService, creditRepository,
                aiTaskService, viralCloneService, jobQueue, currentUserProvider, tx);

        CurrentUser user = new CurrentUser(99L, "u@test.com", "user", 1);
        when(currentUserProvider.currentUser()).thenReturn(Mono.just(user));
        when(mediaAccessService.signObject(anyString(), anyString(), anyString(), anyString(), any(), anyBoolean()))
                .thenReturn(Mono.empty());

        Tool tool = new Tool("multiShot", 1L, new ToolSettings(
                "多镜头", "说明", true, "gpt-4o",
                List.of("img-m"), "img-m",
                List.of("vid-m"), "vid-m",
                60, 12, "指令",
                List.of(new Template("storyline", "剧情", "模板", "剧情", "描述", ""))));
        when(cloneRepository.tool("multiShot")).thenReturn(Mono.just(tool));
        when(aiTaskService.resolveVideoCloneModelProfile("vid-m", "720p")).thenReturn(Mono.just(
                new VideoCloneModelProfile("vid-m", false, true, 4, 15, 1, "none", List.of("9:16"),
                        4, 15, "none", List.of("9:16"), "720p")));
        when(aiTaskService.quoteTaskCredits(argThat(req -> req != null && "image".equals(req.taskType()))))
                .thenReturn(Mono.just(new BigDecimal("2")));
        when(aiTaskService.quoteTaskCredits(argThat(req -> req != null && "video".equals(req.taskType()))))
                .thenReturn(Mono.just(new BigDecimal("10")));
    }

    /** 普通用户不能发布 official 官方蓝图。 */
    @Test
    void nonAdminCannotPublishOfficialBlueprint() {
        CreateBlueprintFromJobRequest req = new CreateBlueprintFromJobRequest("job-1", "标题", "带货", "official");
        assertThrows(BusinessException.class, () ->
                service.createBlueprintFromJob(req)
                        .contextWrite(TeamScope.PLATFORM::apply)
                        .block());
    }

    /** 余额不足时阻止启动整批变体并抛出清晰缺口提示。 */
    @Test
    void blocksBatchCreationWhenCreditBalanceInsufficient() {
        UUID bpId = UUID.randomUUID();
        BlueprintRow bp = sampleOfficialBlueprint(bpId, 1L);
        when(blueprintRepository.findExistingBatchId(0L, 99L, bpId)).thenReturn(Mono.empty());
        when(blueprintRepository.findBlueprint(bpId)).thenReturn(Mono.just(bp));
        when(creditRepository.getCreditBalance(99L)).thenReturn(Mono.just(new BigDecimal("10")));

        CreateBatchFromBlueprintRequest req = new CreateBatchFromBlueprintRequest(
                bpId, bpId, "批次", "storyline", "9:16", "720p", "img-m", "vid-m",
                "medium", "2K",
                List.of(
                        new BatchVariantItem("v1", List.of(), null, null, List.of(), null, null, "卖点1", "native"),
                        new BatchVariantItem("v2", List.of(), null, null, List.of(), null, null, "卖点2", "native")));

        BusinessException ex = assertThrows(BusinessException.class, () ->
                service.createBatchFromBlueprint(req)
                        .contextWrite(TeamScope.PLATFORM::apply)
                        .block());
        assertTrue(ex.getMessage().contains("可用积分不足"));
        verify(blueprintRepository, never()).insertBatch(any());
    }

    /** 跨用户套用官方蓝图时，创建 sharedCopyRef=true 轻量只读引用并按单用户活跃上限 2 调度队列。 */
    @Test
    void materializesSharedCopyRefAndThrottlesBatchQueue() {
        UUID bpId = UUID.randomUUID();
        UUID reqId = UUID.randomUUID();
        BlueprintRow bp = sampleOfficialBlueprint(bpId, 1L);
        when(blueprintRepository.findExistingBatchId(0L, 99L, reqId)).thenReturn(Mono.empty());
        when(blueprintRepository.findBlueprint(bpId)).thenReturn(Mono.just(bp));
        when(creditRepository.getCreditBalance(99L)).thenReturn(Mono.just(new BigDecimal("100")));
        ObjectStorageConfig cfg = new ObjectStorageConfig(
                "tencent", "ak", "sk", "bkt", "ap-cq", "https://ep", "", "", "cos-1", "tencent-cos", null, true);
        when(storageConfigService.getObjectStorageForCleanup("cos-1")).thenReturn(Mono.just(cfg));
        when(persistenceRepository.saveMedia(any())).thenReturn(Mono.empty());
        when(cloneRepository.countActiveJobsForUser(0L, 99L)).thenReturn(Mono.just(0L));
        when(blueprintRepository.insertBatch(any())).thenReturn(Mono.just(1L));
        when(cloneRepository.insertJob(any())).thenReturn(Mono.just(1L));
        when(cloneRepository.replaceShots(anyString(), anyList())).thenReturn(Mono.empty());
        when(blueprintRepository.incrementUseCount(bpId)).thenReturn(Mono.just(1L));
        when(jobQueue.enqueue(anyString())).thenReturn(Mono.empty());
        when(blueprintRepository.findOwnedBatch(eq(0L), eq(99L), any(UUID.class))).thenAnswer(inv ->
                Mono.just(new BatchRow(inv.getArgument(2), 0L, 99L, reqId, bpId, bp.title(), "批次", 3, "running", null, null)));
        when(cloneRepository.listBatchJobs(eq(0L), eq(99L), any(UUID.class))).thenReturn(Flux.empty());
        when(viralCloneService.signJobSummaries(anyList())).thenReturn(Mono.just(List.of()));

        CreateBatchFromBlueprintRequest req = new CreateBatchFromBlueprintRequest(
                reqId, bpId, "批次", "storyline", "9:16", "720p", "img-m", "vid-m",
                "medium", "2K",
                List.of(
                        new BatchVariantItem("v1", List.of(), null, null, List.of(), null, null, "1", "native"),
                        new BatchVariantItem("v2", List.of(), null, null, List.of(), null, null, "2", "native"),
                        new BatchVariantItem("v3", List.of(), null, null, List.of(), null, null, "3", "native")));

        BatchView result = service.createBatchFromBlueprint(req)
                .contextWrite(TeamScope.PLATFORM::apply)
                .block();

        assertNotNull(result);
        assertEquals(3, result.totalCount());
        // 跨用户媒体：仅写 sharedCopyRef 逻辑记录，不物理拷贝。
        verify(persistenceRepository, times(2)).saveMedia(argThat(rec ->
                rec.getUserId() == 99L
                        && rec.getMetadata() != null
                        && rec.getMetadata().contains("\"sharedCopyRef\":true")));
        // 单用户活跃上限 2：3 条变体中仅立即入队 2 条，第 3 条保持 batchQueued。
        verify(jobQueue, times(2)).enqueue(anyString());
        verify(cloneRepository, times(2)).insertJob(argThat(j -> "pending".equals(j.status())));
        verify(cloneRepository, times(1)).insertJob(argThat(j -> "batchQueued".equals(j.status())));
    }

    private static BlueprintRow sampleOfficialBlueprint(UUID bpId, long ownerUserId) {
        BlueprintMediaObject vid = new BlueprintMediaObject(
                "sourceVideo", null, "video:src", "cos-1", "videos/src.mp4", "video/mp4", 1024L, 720, 1280, 5000);
        BlueprintMediaObject frame = new BlueprintMediaObject(
                "sourceFrame", 1, "image:f1", "cos-1", "images/f1.jpg", "image/jpeg", 512L, 720, 1280, null);
        BlueprintShotSpec shot = new BlueprintShotSpec(
                1, 0, 5000, 5, "image:f1", null, null,
                new ShotScriptData("镜头1", "推镜", "动作", "", "首帧", "视频"),
                new JSONObject());
        BlueprintSpec spec = new BlueprintSpec(
                new AnalysisSummary("风格", "节奏", "摘要", "一致性", 1, 1),
                new BlueprintSlots(true, true, true),
                List.of(shot), new JSONObject(), "native", List.of(vid, frame));
        return new BlueprintRow(bpId, 0L, ownerUserId, 1L, "official", "官方模板", "带货",
                "multiShot", "image:f1", "video:src", 5000, 1, spec, 0, "active", null, null);
    }
}
