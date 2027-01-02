package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.PersistenceDtos.ObjectStorageConfig;
import com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse;
import com.novanovastudio.dto.ViralCloneDtos.JobDetail;
import com.novanovastudio.dto.ViralCloneTemplateDtos.*;
import com.novanovastudio.repository.CreditRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.repository.ViralCloneRepository.JobRow;
import com.novanovastudio.repository.ViralCloneRepository.ShotRow;
import com.novanovastudio.repository.ViralCloneTemplateRepository;
import com.novanovastudio.repository.ViralCloneTemplateRepository.GlobalSettingsRow;
import com.novanovastudio.repository.ViralCloneTemplateRepository.TemplateRow;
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
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 官方「复刻模板」服务单元测试：
 * 覆盖权限隔离、内部提示词脱敏、1~3 张人物图校验、余额门禁、幂等、跨管理员编辑保留快照及直出/首帧精控建单。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-01 23:32:00
 */
class ViralCloneTemplateServiceTest {

    private ViralCloneTemplateRepository templateRepository;
    private ViralCloneRepository cloneRepository;
    private PersistenceRepository persistenceRepository;
    private PersistenceService persistenceService;
    private ObjectStorageConfigService storageConfigService;
    private MediaAccessService mediaAccessService;
    private CreditRepository creditRepository;
    private AiTaskService aiTaskService;
    private ViralCloneService viralCloneService;
    private ViralCloneJobQueue jobQueue;
    private CurrentUserProvider currentUserProvider;
    private ViralCloneTemplateService service;

    private final UUID sampleId = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private VideoCloneModelProfile dualProfile;
    private ObjectStorageConfig storageCfg;

    @BeforeEach
    void setUp() {
        templateRepository = mock(ViralCloneTemplateRepository.class);
        cloneRepository = mock(ViralCloneRepository.class);
        persistenceRepository = mock(PersistenceRepository.class);
        persistenceService = mock(PersistenceService.class);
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

        service = new ViralCloneTemplateService(
                templateRepository, cloneRepository, persistenceRepository, persistenceService,
                storageConfigService, mediaAccessService, creditRepository, aiTaskService,
                viralCloneService, jobQueue, currentUserProvider, tx);

        dualProfile = new VideoCloneModelProfile(
                "vid-model", true, true,
                4, 15, 3, "switchable", List.of("auto", "9:16"),
                4, 15, "switchable", List.of("auto", "9:16"), "720p");

        storageCfg = mock(ObjectStorageConfig.class);
        when(storageCfg.id()).thenReturn("oss-1");
        when(storageCfg.provider()).thenReturn("oss");
        when(storageCfg.bucket()).thenReturn("bucket");
        when(storageCfg.region()).thenReturn("cn-hangzhou");

        JSONObject settingsJson = new JSONObject();
        settingsJson.put("enabled", true);
        settingsJson.put("defaultCloneMode", "direct");
        settingsJson.put("defaultVideoModel", "vid-model");
        settingsJson.put("defaultImageModel", "img-model");
        settingsJson.put("defaultResolution", "720p");
        settingsJson.put("defaultAspectRatio", "auto");
        settingsJson.put("defaultImageQuality", "medium");
        settingsJson.put("defaultImageResolution", "2K");
        settingsJson.put("defaultAudioStrategy", "native");
        settingsJson.put("maxDurationSeconds", 15);
        when(templateRepository.getTemplateSettingsRow())
                .thenReturn(Mono.just(new GlobalSettingsRow(1L, settingsJson)));
        when(aiTaskService.resolveVideoCloneModelProfile(anyString(), anyString()))
                .thenReturn(Mono.just(dualProfile));
        when(aiTaskService.requireImageToImage(anyString())).thenReturn(Mono.empty());
        when(aiTaskService.requireVideoCloneModel(anyString())).thenReturn(Mono.empty());
        when(aiTaskService.quoteTaskCredits(argThat(r -> r != null && "video".equals(r.taskType()))))
                .thenReturn(Mono.just(new BigDecimal("10")));
        when(aiTaskService.quoteTaskCredits(argThat(r -> r != null && "image".equals(r.taskType()))))
                .thenReturn(Mono.just(new BigDecimal("2")));
        when(storageConfigService.getObjectStorageForCleanup("oss-1")).thenReturn(Mono.just(storageCfg));
        when(mediaAccessService.signObject(anyString(), anyString(), anyString(), anyString(), any(), anyBoolean()))
                .thenReturn(Mono.just(new MediaAccessService.Access("https://cdn.example.com/signed", null)));
        when(persistenceRepository.saveMedia(any())).thenReturn(Mono.empty());
        when(persistenceService.getMediaInfo(startsWith("image:")))
                .thenAnswer(inv -> Mono.just(new UploadedMediaResponse(
                        inv.getArgument(0), "https://cdn.example.com/p.png", 1024L,
                        "image/png", 512, 512, null, null, null, null)));
        when(cloneRepository.findExistingJobId(anyLong(), anyLong(), any())).thenReturn(Mono.empty());
        when(cloneRepository.insertJob(any())).thenReturn(Mono.just(1L));
        when(cloneRepository.replaceShots(anyString(), anyList())).thenReturn(Mono.empty());
        when(templateRepository.incrementUseCount(any())).thenReturn(Mono.just(1L));
        when(jobQueue.enqueue(anyString())).thenReturn(Mono.empty());
    }

    /** 普通用户不能访问管理端模板配置接口。 */
    @Test
    void nonAdminCannotAccessAdminEndpoints() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(10L, "user@test.com", "user", 1)));

        assertThrows(BusinessException.class, () ->
                service.getTemplateSettings()
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());

        assertThrows(BusinessException.class, () ->
                service.adminListTemplates("", "", "", "", 1, 20)
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());
    }

    /** 团队空间管理员也不能修改全站官方模板。 */
    @Test
    void teamAdminCannotSaveTemplate() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(10L, "admin@test.com", "admin", 1)));

        SaveTemplateRequest req = new SaveTemplateRequest(
                null, 0, "测试模板", "简介", "穿搭", List.of(),
                "image:cover", "video:src", "image:frame",
                8000, 720, 1280, "direct", "隐藏提示词", "", "native",
                null, 2, null, 0, "published");

        assertThrows(BusinessException.class, () ->
                service.saveTemplate(req)
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(5L, "team")))
                        .block());
    }

    /** 用户端 listTemplates 返回的公开卡片不包含内部 prompt/framePrompt。 */
    @Test
    void publicListTemplatesExcludesInternalPrompts() {
        TemplateRow row = sampleTemplate("published", "direct", "绝密提示词-DO-NOT-LEAK", "绝密首帧词");
        when(templateRepository.listPublished("", "", "recommended", 1, 24)).thenReturn(Flux.just(row));
        when(templateRepository.countPublished("", "")).thenReturn(Mono.just(1L));
        when(templateRepository.listPublishedCategories()).thenReturn(Flux.empty());

        PublicTemplatePage page = service.listTemplates("", "", "recommended", 1, 24).block();
        assertNotNull(page);
        assertTrue(page.enabled());
        assertEquals(1, page.items().size());
        String serialized = com.alibaba.fastjson2.JSON.toJSONString(page);
        assertFalse(serialized.contains("绝密提示词"));
        assertFalse(serialized.contains("绝密首帧词"));
    }

    /** 人物图数量为空、重复或超出模板 maxImages 上限时拒绝报价与建单。 */
    @Test
    void rejectsInvalidCharacterImages() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(20L, "u@test.com", "user", 1)));
        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("published", "direct", "内部词", "", 1)));

        assertThrows(BusinessException.class, () ->
                service.quoteTemplateJob(new QuoteTemplateJobRequest(sampleId, List.of("image:dup", "image:dup")))
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());

        // 模板配置最多 1 张时，传 2 张不同图片应被拦截
        assertThrows(BusinessException.class, () ->
                service.quoteTemplateJob(new QuoteTemplateJobRequest(sampleId, List.of("image:a", "image:b")))
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());

        assertThrows(BusinessException.class, () ->
                service.createTemplateJob(new CreateTemplateJobRequest(
                                UUID.randomUUID(), sampleId, List.of("image:a", "image:b"), null, null))
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());
    }

    /** 余额不足时拒绝建单，已下架模板拒绝下单。 */
    @Test
    void rejectsInsufficientBalanceAndOfflineTemplate() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(20L, "u@test.com", "user", 1)));
        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("published", "direct", "内部词", "")));
        when(creditRepository.getCreditBalance(20L)).thenReturn(Mono.just(new BigDecimal("3")));

        assertThrows(BusinessException.class, () ->
                service.createTemplateJob(new CreateTemplateJobRequest(
                                UUID.randomUUID(), sampleId, List.of("image:p1"), null, null))
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());

        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("offline", "direct", "内部词", "")));
        assertThrows(BusinessException.class, () ->
                service.createTemplateJob(new CreateTemplateJobRequest(
                                UUID.randomUUID(), sampleId, List.of("image:p1"), null, null))
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());
    }

    /** 首帧精控模板建单时跳过拆解分析，预写入 1 条无提示词分镜，真实提示词只进 internalPromptSnapshot。 */
    @Test
    void createStoryboardTemplateJobSkipsAnalysisAndIsolatesPrompt() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(20L, "u@test.com", "user", 1)));
        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("published", "storyboard", "内部视频词", "内部首帧词")));
        when(creditRepository.getCreditBalance(20L)).thenReturn(Mono.just(new BigDecimal("100")));
        when(viralCloneService.getJob(anyString())).thenAnswer(inv -> Mono.just(mock(JobDetail.class)));

        service.createTemplateJob(new CreateTemplateJobRequest(
                        UUID.randomUUID(), sampleId, List.of("image:p1"), null, null))
                .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                .block();

        ArgumentCaptor<JobRow> jobCaptor = ArgumentCaptor.forClass(JobRow.class);
        verify(cloneRepository).insertJob(jobCaptor.capture());
        JobRow savedJob = jobCaptor.getValue();
        assertEquals("generatingFrames", savedJob.status());
        assertEquals("", savedJob.inputs().notes());
        assertEquals(sampleId, savedJob.templateId());
        assertEquals("内部视频词", savedJob.internalPromptSnapshot().getString("prompt"));
        assertEquals("内部首帧词", savedJob.internalPromptSnapshot().getString("framePrompt"));

        ArgumentCaptor<List<ShotRow>> shotsCaptor = ArgumentCaptor.forClass(List.class);
        verify(cloneRepository).replaceShots(eq(savedJob.id()), shotsCaptor.capture());
        assertEquals(1, shotsCaptor.getValue().size());
        ShotRow shot = shotsCaptor.getValue().getFirst();
        assertEquals("", shot.scriptData().imagePrompt());
        assertEquals("", shot.scriptData().videoPrompt());
        assertNull(shot.sourceClipKey());
        assertTrue(shot.sourceFrameKey().startsWith("image:tpl-ref:"));
        verify(jobQueue).enqueue(savedJob.id());
    }

    /** 跨管理员编辑模板且未更换视频/封面时直接复用原 media_snapshot，不触发媒体归属报错。 */
    @Test
    void editTemplateByAnotherAdminReusesExistingMediaSnapshot() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(2L, "admin2@test.com", "admin", 1)));
        TemplateRow existing = sampleTemplate("draft", "direct", "旧词", "");
        when(templateRepository.findById(sampleId)).thenReturn(Mono.just(existing));
        when(templateRepository.update(any())).thenReturn(Mono.just(2L));

        SaveTemplateRequest req = new SaveTemplateRequest(
                sampleId, 1L, "改名后的模板", "新简介", "穿搭", List.of("爆款"),
                "image:cover-1", "video:src-1", "image:frame-1",
                8000, 720, 1280, "direct", "新提示词", "", "native",
                null, 3, null, 10, "draft");

        AdminTemplateItem saved = service.saveTemplate(req)
                .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                .block();
        assertNotNull(saved);
        verify(persistenceRepository, never()).getMedia(eq(2L), anyString());
    }

    /** 保存 4 个槽位（第 4 个选填）时自动按 1..4 规范化并同步 maxImages=4。 */
    @Test
    void saveTemplateNormalizesFourSlotsWithOptionalFourth() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(1L, "admin@test.com", "admin", 1)));
        when(templateRepository.insert(any())).thenReturn(Mono.just(1L));
        when(templateRepository.findById(any())).thenAnswer(inv -> {
            ArgumentCaptor<TemplateRow> captor = ArgumentCaptor.forClass(TemplateRow.class);
            verify(templateRepository).insert(captor.capture());
            return Mono.just(captor.getValue());
        });
        when(persistenceRepository.getMedia(eq(1L), anyString())).thenAnswer(inv -> {
            String key = inv.getArgument(1);
            com.novanovastudio.entity.PersistenceRecords.MediaFileRecord rec =
                    new com.novanovastudio.entity.PersistenceRecords.MediaFileRecord();
            rec.setStorageKey(key);
            rec.setMimeType(key.startsWith("video:") ? "video/mp4" : "image/jpeg");
            rec.setObjectStorageConfigId("oss-1");
            rec.setObjectStorageKey("obj/" + key);
            rec.setBytes(100L);
            return Mono.just(rec);
        });

        List<TemplateImageSlot> rawSlots = List.of(
                new TemplateImageSlot(9, "左侧男性角色", "正面半身", true),
                new TemplateImageSlot(8, "右侧女性角色", "正面清晰", true),
                new TemplateImageSlot(7, "成品场景", "空镜空间", true),
                new TemplateImageSlot(6, "桌子外观", "留空自动适配", false));

        SaveTemplateRequest req = new SaveTemplateRequest(
                null, 0, "双人白模复刻", "四图模板", "剧情", List.of(),
                "image:cover-1", "video:src-1", "image:frame-1",
                8000, 720, 1280, "storyboard", "@图1与@图2在@图3中，桌子用@图4", "", "mute",
                null, 1, rawSlots, 0, "draft");

        AdminTemplateItem saved = service.saveTemplate(req)
                .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                .block();
        assertNotNull(saved);
        assertEquals(4, saved.maxImages());
        assertEquals(4, saved.imageSlots().size());
        assertEquals(List.of(1, 2, 3, 4), saved.imageSlots().stream().map(TemplateImageSlot::index).toList());
        assertFalse(saved.imageSlots().get(3).required());
    }

    /** 跳过末尾选填槽位 4 时建单成功且提示词原样保留（不破坏未提供图4时的语义）。 */
    @Test
    void createJobWithOptionalTrailingSlotSkippedPreservesPrompt() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(20L, "u@test.com", "user", 1)));
        List<TemplateImageSlot> fourSlots = List.of(
                new TemplateImageSlot(1, "左侧男性角色", "", true),
                new TemplateImageSlot(2, "右侧女性角色", "", true),
                new TemplateImageSlot(3, "成品场景", "", true),
                new TemplateImageSlot(4, "桌子外观", "未提供时自动适配", false));
        String prompt = "@图1和@图2位于@图3，未提供@图4时按场景风格生成";
        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("published", "storyboard", prompt, "", 4, fourSlots)));
        when(creditRepository.getCreditBalance(20L)).thenReturn(Mono.just(new BigDecimal("100")));
        when(viralCloneService.getJob(anyString())).thenAnswer(inv -> Mono.just(mock(JobDetail.class)));

        service.createTemplateJob(new CreateTemplateJobRequest(
                        UUID.randomUUID(), sampleId, null, null, null,
                        List.of("image:p1", "image:p2", "image:p3", "")))
                .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                .block();

        ArgumentCaptor<JobRow> captor = ArgumentCaptor.forClass(JobRow.class);
        verify(cloneRepository).insertJob(captor.capture());
        JobRow saved = captor.getValue();
        assertEquals(List.of("image:p1", "image:p2", "image:p3"), saved.inputs().characterKeys());
        assertEquals(prompt, saved.internalPromptSnapshot().getString("prompt"));
    }

    /** 缺少必填槽位时抛出包含槽位标题的业务异常。 */
    @Test
    void rejectsMissingRequiredSlotWithLabel() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(20L, "u@test.com", "user", 1)));
        List<TemplateImageSlot> slots = List.of(
                new TemplateImageSlot(1, "左侧男性角色", "", true),
                new TemplateImageSlot(2, "右侧女性角色", "", true));
        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("published", "storyboard", "@图1与@图2", "", 2, slots)));

        BusinessException ex = assertThrows(BusinessException.class, () ->
                service.quoteTemplateJob(new QuoteTemplateJobRequest(
                                sampleId, null, List.of("image:p1", "")))
                        .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                        .block());
        assertTrue(ex.getMessage().contains("右侧女性角色"));
    }

    /** 跳过中间选填槽位 2 时，仅在当前任务快照内将 @图片3/@图3 重映射为 @图片2/@图2。 */
    @Test
    void createJobSkippingMiddleOptionalSlotRemapsMentions() {
        when(currentUserProvider.currentUser())
                .thenReturn(Mono.just(new CurrentUser(20L, "u@test.com", "user", 1)));
        List<TemplateImageSlot> slots = List.of(
                new TemplateImageSlot(1, "主人物", "", true),
                new TemplateImageSlot(2, "可选配角", "", false),
                new TemplateImageSlot(3, "成品场景", "", true));
        when(templateRepository.findById(sampleId))
                .thenReturn(Mono.just(sampleTemplate("published", "storyboard",
                        "把@图1放入@图片3中，若有@图2则站旁侧", "首帧用@图1与@图3", 3, slots)));
        when(creditRepository.getCreditBalance(20L)).thenReturn(Mono.just(new BigDecimal("100")));
        when(viralCloneService.getJob(anyString())).thenAnswer(inv -> Mono.just(mock(JobDetail.class)));

        service.createTemplateJob(new CreateTemplateJobRequest(
                        UUID.randomUUID(), sampleId, null, null, null,
                        List.of("image:p1", "", "image:p3")))
                .contextWrite(ctx -> ctx.put(TeamScope.CONTEXT_KEY, new TeamScope(0L, "personal")))
                .block();

        ArgumentCaptor<JobRow> captor = ArgumentCaptor.forClass(JobRow.class);
        verify(cloneRepository).insertJob(captor.capture());
        JobRow saved = captor.getValue();
        assertEquals(List.of("image:p1", "image:p3"), saved.inputs().characterKeys());
        assertEquals("把@图1放入@图片2中，若有@图2则站旁侧", saved.internalPromptSnapshot().getString("prompt"));
        assertEquals("首帧用@图1与@图2", saved.internalPromptSnapshot().getString("framePrompt"));
    }

    private TemplateRow sampleTemplate(String status, String cloneMode, String prompt, String framePrompt) {
        return sampleTemplate(status, cloneMode, prompt, framePrompt, 3, List.of());
    }

    private TemplateRow sampleTemplate(String status, String cloneMode, String prompt, String framePrompt, int maxImages) {
        return sampleTemplate(status, cloneMode, prompt, framePrompt, maxImages, List.of());
    }

    private TemplateRow sampleTemplate(String status, String cloneMode, String prompt, String framePrompt,
                                       int maxImages, List<TemplateImageSlot> imageSlots) {
        List<TemplateMediaObject> snapshot = List.of(
                new TemplateMediaObject("sourceVideo", "video:src-1", "oss-1", "videos/src.mp4", "video/mp4", 1024L, 720, 1280, 8000),
                new TemplateMediaObject("cover", "image:cover-1", "oss-1", "images/cover.jpg", "image/jpeg", 512L, 720, 1280, null),
                new TemplateMediaObject("sourceFrame", "image:frame-1", "oss-1", "images/frame.jpg", "image/jpeg", 512L, 720, 1280, null));
        return new TemplateRow(
                sampleId, "海边夕阳回眸", "适合日常人像", "穿搭", List.of("夕阳"),
                "image:cover-1", "video:src-1", "image:frame-1",
                8000, 720, 1280, cloneMode, prompt, framePrompt, "native",
                new TemplateModelOverrides("", "", "", "", "", ""),
                snapshot, maxImages, imageSlots, 5, 12, status, 1L, 1L,
                "2027-01-01T12:00:00+08:00", "2027-01-01T12:00:00+08:00");
    }
}
