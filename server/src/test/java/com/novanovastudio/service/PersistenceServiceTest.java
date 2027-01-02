package com.novanovastudio.service;

import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentActivityService;
import com.novanovastudio.ai.AudioInputSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.TeamDtos;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.dto.VideoGenerationConstraints;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.storage.ObjectStorageService;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DuplicateKeyException;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        PersistenceServiceTest.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  业务持久化服务测试
 * @createTime   2026-07-09 22:00:00
 */
@ExtendWith(MockitoExtension.class)
class PersistenceServiceTest {

    /** 业务仓储 */
    @Mock
    private PersistenceRepository repository;

    /** AI任务仓储 */
    @Mock
    private AiTaskRepository aiTaskRepository;

    /** Agent执行活动服务 */
    @Mock
    private AgentActivityService agentActivityService;

    /** 外部媒体下载客户端 */
    @Mock
    private AiHttpClient aiHttpClient;

    /** 当前用户提供器 */
    @Mock
    private CurrentUserProvider currentUserProvider;

    /** 服务配置 */
    @Mock
    private NovanovaProperties properties;

    /** 对象存储服务 */
    @Mock
    private ObjectStorageService objectStorageService;

    /** 模型任务执行调度器 */
    @Mock
    private ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /** 待测试服务 */
    private PersistenceService service;

    /** 渠道与模型配置服务 */
    private ChannelModelConfigService channelModelConfigService;

    /** 对象存储配置服务 */
    private ObjectStorageConfigService objectStorageConfigService;

    /** 项目资产与生成记录服务 */
    private ProjectAssetService projectAssetService;

    /** 团队资源偏好仓储 */
    private TeamRepository teamRepository;

    /**
     * 初始化测试对象。
     */
    /** 创建透传普通媒体的测试签名器。 */
    private SharedCopyMediaAccessService sharedMediaAccess() {
        var access = org.mockito.Mockito.mock(SharedCopyMediaAccessService.class);
        org.mockito.Mockito.lenient().when(access.resolve(org.mockito.ArgumentMatchers.any())).thenAnswer(call -> reactor.core.publisher.Mono.just(call.getArgument(0)));
        org.mockito.Mockito.lenient().when(access.document(org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.any())).thenAnswer(call -> reactor.core.publisher.Mono.just(call.getArgument(1)));
        return access;
    }

    /** 创建不访问数据库的测试签名服务。 */
    private com.novanovastudio.storage.MediaAccessService mediaAccess() {
        @SuppressWarnings("unchecked")
        org.springframework.beans.factory.ObjectProvider<ObjectStorageConfigService> provider = org.mockito.Mockito.mock(org.springframework.beans.factory.ObjectProvider.class);
        org.mockito.Mockito.lenient().when(provider.getObject()).thenAnswer(call -> objectStorageConfigService);
        return new com.novanovastudio.storage.MediaAccessService(provider, objectStorageService, new NovanovaProperties());
    }

    @BeforeEach
    void setUp() {
        org.mockito.Mockito.lenient().when(agentActivityService.activitiesForRound(
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any(JSONObject.class)))
                .thenReturn(new JSONArray());
        org.mockito.Mockito.lenient().when(repository.listPlatformObjectStorages()).thenReturn(Flux.empty());
        org.mockito.Mockito.lenient().when(repository.getProject(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenReturn(Mono.empty());
        org.mockito.Mockito.lenient().when(repository.findProjectData(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenReturn(Mono.empty());
        teamRepository = com.novanovastudio.TeamTestSupport.teamRepository();
        var sharedMedia = sharedMediaAccess();
        var mediaAccessService = mediaAccess();
        objectStorageConfigService = new ObjectStorageConfigService(repository, teamRepository, mediaAccessService, properties, objectStorageService);
        channelModelConfigService = new ChannelModelConfigService(repository, teamRepository, aiTaskRepository, aiHttpClient, properties, modelTaskExecutionDispatcher);
        service = new PersistenceService(repository, sharedMedia, com.novanovastudio.TeamTestSupport.storageBilling(), aiHttpClient, mediaAccessService, currentUserProvider, properties, objectStorageService, objectStorageConfigService);
        projectAssetService = new ProjectAssetService(repository, sharedMedia, agentActivityService, mediaAccessService, currentUserProvider, service);
        org.mockito.Mockito.lenient().when(modelTaskExecutionDispatcher.refresh(org.mockito.ArgumentMatchers.anyString())).thenReturn(Mono.empty());
    }

    /** 视频已经关联封面时重复请求应复用旧封面，不能再上传对象。 */
    @Test
    void shouldKeepExistingVideoCoverWhenSavingAgain() {
        PersistenceRecords.MediaFileRecord video = new PersistenceRecords.MediaFileRecord();
        video.setStorageKey("video:1");
        video.setKind("video");
        video.setObjectStorageConfigId("storage-1");
        video.setObjectStorageKey("object-video-1");
        video.setMetadata("{\"coverObjectKey\":\"object-cover-existing\"}");
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        when(repository.getMedia(1L, "video:1")).thenReturn(Mono.just(video));

        Boolean saved = service.saveVideoCover("video:1", null).block();

        Assertions.assertFalse(saved);
        verify(repository, org.mockito.Mockito.never()).getPlatformObjectStorage(org.mockito.ArgumentMatchers.anyString());
    }

    /**
     * 团队默认模型保存后重新查询应保留选择，模拟页面切换和再次进入。
     * @param modelType 图片、视频或文本模型类型
     */
    @ParameterizedTest
    @ValueSource(strings = {"image", "video", "text"})
    void shouldRetainSavedTeamDefaultModelAfterReload(String modelType) {
        AtomicReference<TeamDtos.ResourcePreferenceRequest> savedPreference = new AtomicReference<>();
        TeamDtos.ResourcePreferenceRequest preference = new TeamDtos.ResourcePreferenceRequest("model", "model-1", true, true);
        when(repository.listPlatformAiModelConfigs()).thenAnswer(invocation -> Flux.just(modelConfiguration("model-1", modelType, 101L, false)));
        when(teamRepository.findResource("model", "model-1"))
                .thenReturn(Mono.just(JSONObject.of("teamId", 101L, "modelType", modelType)));
        when(teamRepository.savePreference(101L, preference, modelType))
                .thenReturn(Mono.fromRunnable(() -> savedPreference.set(preference)));
        when(teamRepository.listPreferences(101L)).thenAnswer(invocation -> savedPreference.get() == null ? Flux.empty()
                : Flux.just(JSONObject.of("resourceType", "model", "resourceId", "model-1", "enabled", true, "isDefault", true)));

        Assertions.assertFalse(channelModelConfigService.listModelConfigs()
                .contextWrite(context -> new TeamScope(101, "administrator").apply(context)).block().getFirst().defaultModel());
        channelModelConfigService.setDefaultModel(new PersistenceDtos.SetDefaultModelRequest("model-1", modelType))
                .contextWrite(context -> new TeamScope(101, "administrator").apply(context)).block();

        for (int reload = 0; reload < 2; reload++) {
            List<PersistenceDtos.ModelConfig> configurations = channelModelConfigService.listModelConfigs()
                    .contextWrite(context -> new TeamScope(101, "administrator").apply(context)).block();
            Assertions.assertEquals(1, configurations.size());
            Assertions.assertTrue(configurations.getFirst().defaultModel());
        }
        Assertions.assertEquals(preference, savedPreference.get());
        org.mockito.Mockito.verify(repository, org.mockito.Mockito.never())
                .setDefaultPlatformAiModel(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString());
    }

    /** 团队管理列表只展示自有模型，并用团队偏好覆盖模型表的默认标记。 */
    @Test
    void shouldApplyTeamDefaultsOnlyToOwnedModelConfigurations() {
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(
                modelConfiguration("selected-model", "image", 101L, false),
                modelConfiguration("previous-model", "image", 101L, true),
                modelConfiguration("platform-model", "image", 0L, true),
                modelConfiguration("other-team-model", "image", 202L, true)));
        when(teamRepository.listPreferences(101L)).thenReturn(Flux.just(
                JSONObject.of("resourceType", "model", "resourceId", "selected-model", "enabled", true, "isDefault", true),
                JSONObject.of("resourceType", "objectStorage", "resourceId", "previous-model", "enabled", true, "isDefault", true)));

        List<PersistenceDtos.ModelConfig> configurations = channelModelConfigService.listModelConfigs()
                .contextWrite(context -> new TeamScope(101, "administrator").apply(context)).block();

        Assertions.assertEquals(List.of("selected-model", "previous-model"), configurations.stream().map(PersistenceDtos.ModelConfig::id).toList());
        Assertions.assertTrue(configurations.getFirst().defaultModel());
        Assertions.assertFalse(configurations.getLast().defaultModel());
    }

    /** 没有默认偏好的团队不能沿用模型表中的默认标记。 */
    @Test
    void shouldLeaveTeamDefaultEmptyWithoutPreference() {
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(modelConfiguration("model-1", "text", 101L, true)));

        List<PersistenceDtos.ModelConfig> configurations = channelModelConfigService.listModelConfigs()
                .contextWrite(context -> new TeamScope(101, "administrator").apply(context)).block();

        Assertions.assertFalse(configurations.getFirst().defaultModel());
    }

    /** 查询不同团队的模型配置时必须分别读取各自的默认偏好。 */
    @Test
    void shouldKeepModelDefaultsIsolatedBetweenTeams() {
        when(repository.listPlatformAiModelConfigs()).thenAnswer(invocation -> Flux.just(
                modelConfiguration("team-101-model", "text", 101L, false),
                modelConfiguration("team-202-model", "text", 202L, false)));
        for (long teamId : List.of(101L, 202L)) {
            when(teamRepository.listPreferences(teamId)).thenReturn(Flux.just(JSONObject.of(
                    "resourceType", "model", "resourceId", "team-" + teamId + "-model", "enabled", true, "isDefault", true)));

            List<PersistenceDtos.ModelConfig> configurations = channelModelConfigService.listModelConfigs()
                    .contextWrite(context -> new TeamScope(teamId, "administrator").apply(context)).block();

            Assertions.assertEquals(List.of("team-" + teamId + "-model"), configurations.stream().map(PersistenceDtos.ModelConfig::id).toList());
            Assertions.assertTrue(configurations.getFirst().defaultModel());
            verify(teamRepository).listPreferences(teamId);
        }
    }

    /** 平台默认模型继续使用模型表中的标记，不读取团队偏好。 */
    @Test
    void shouldPreservePlatformDefaultModelConfiguration() {
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(
                modelConfiguration("default-model", "text", 0L, true),
                modelConfiguration("other-model", "text", 0L, false)));

        List<PersistenceDtos.ModelConfig> configurations = channelModelConfigService.listModelConfigs().block();

        Assertions.assertTrue(configurations.getFirst().defaultModel());
        Assertions.assertFalse(configurations.getLast().defaultModel());
        verifyNoInteractions(teamRepository);
    }

    /**
     * 构造来自指定空间的模型配置记录。
     * @param id 模型配置标识
     * @param modelType 模型类型
     * @param teamId 所属空间，零表示平台
     * @param defaultModel 模型表中的默认标记
     * @return 用于查询测试的模型记录
     */
    private PersistenceRecords.UserAiModelConfigRecord modelConfiguration(String id, String modelType, long teamId, boolean defaultModel) {
        PersistenceRecords.UserAiModelConfigRecord record = new PersistenceRecords.UserAiModelConfigRecord();
        record.setModelConfigId(id);
        record.setChannelId("channel-1");
        record.setModelName(id);
        record.setModelType(modelType);
        record.setTeamId(teamId);
        record.setDefaultModel(defaultModel);
        return record;
    }

    /** 团队管理员不能通过更新只读渠道触发平台密钥解密。 */
    @Test
    void shouldRejectUpdatingGrantedPlatformChannelBeforeReadingSecrets() {
        var request = new PersistenceDtos.ChannelMutationRequest("platform-channel", "平台渠道", "https://example.com", "", "openai", List.of("model"), 0);
        reactor.test.StepVerifier.create(channelModelConfigService.updateChannel(request)
                .contextWrite(context -> new com.novanovastudio.security.TeamScope(101, "administrator").apply(context)))
                .expectErrorMatches(error -> error instanceof BusinessException && error.getMessage().contains("只读"))
                .verify();
        verifyNoInteractions(repository);
    }

    /**
     * 拉取渠道模型应只调用第三方客户端，不读写渠道仓储。
     */
    @Test
    void shouldRefreshChannelModelsWithoutPersistingChannel() {
        PersistenceDtos.ChannelModelRefreshRequest request = new PersistenceDtos.ChannelModelRefreshRequest(
                "https://api.example.com/v1", "secret-key", "openai");
        AiHttpClient.ChannelModelsResult expected = new AiHttpClient.ChannelModelsResult(
                List.of("model-a", "model-b"), java.util.Map.of("model-a", List.of("seedance-cheap")));
        when(aiHttpClient.fetchChannelModelList(request.baseUrl(), request.apiKey(), request.apiFormat()))
                .thenReturn(Mono.just(expected));

        AiHttpClient.ChannelModelsResult result = channelModelConfigService.refreshChannelModels(request).block();

        Assertions.assertEquals(expected, result);
        verify(aiHttpClient).fetchChannelModelList(request.baseUrl(), request.apiKey(), request.apiFormat());
        verifyNoInteractions(repository);
    }

    /**
     * saveProject 应从画布身份分组读取项目 ID 和标题，并在新建时返回初始版本号 1。
     */
    @Test
    void shouldSaveProjectMetadataFromIdentity() {
        JSONObject identity = new JSONObject();
        identity.put("id", "canvas-1");
        identity.put("title", "测试画布");
        JSONObject project = new JSONObject();
        project.put("identity", identity);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.insertProjectIfAbsent(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.just(1L));

        Long revision = projectAssetService.saveProjectWithRevision(project).block();

        Assertions.assertEquals(1L, revision);
        ArgumentCaptor<PersistenceRecords.SnapshotRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.SnapshotRecord.class);
        verify(repository).insertProjectIfAbsent(captor.capture());
        PersistenceRecords.SnapshotRecord record = captor.getValue();
        Assertions.assertEquals("canvas-1", record.getId());
        Assertions.assertEquals("测试画布", record.getTitle());
        Assertions.assertEquals("canvas-1", JSON.parseObject(record.getData()).getJSONObject("identity").getString("id"));
    }

    /**
     * 携带当前版本号更新画布应返回递增后的新版本号；携带旧版本号应抛出版本冲突异常。
     */
    @Test
    void shouldRejectStaleRevisionAndReturnIncrementedRevision() {
        JSONObject identity = new JSONObject();
        identity.put("id", "canvas-2");
        identity.put("title", "测试画布");
        identity.put("revision", 2L);
        JSONObject project = new JSONObject();
        project.put("identity", identity);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.updateProjectWithRevision(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(2L)))
                .thenReturn(Mono.just(3L));

        Long updatedRevision = projectAssetService.saveProjectWithRevision(project).block();
        Assertions.assertEquals(3L, updatedRevision);

        identity.put("revision", 1L);
        when(repository.updateProjectWithRevision(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(1L)))
                .thenReturn(Mono.empty());
        when(repository.findProjectState(9L, "canvas-2"))
                .thenReturn(Mono.just(new PersistenceRepository.ProjectState(1, 3L)));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> projectAssetService.saveProjectWithRevision(project).block());
        Assertions.assertEquals(com.novanovastudio.common.ErrorCode.DATA_CONFLICT, exception.getCode());
    }

    /**
     * 已删除画布收到旧窗口迟到保存时应拒绝并保持软删除状态。
     */
    @Test
    void shouldRejectLateSaveForDeletedProject() {
        JSONObject identity = new JSONObject();
        identity.put("id", "canvas-deleted");
        identity.put("title", "已删除画布");
        identity.put("revision", 1L);
        JSONObject project = new JSONObject();
        project.put("identity", identity);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.updateProjectWithRevision(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(1L)))
                .thenReturn(Mono.empty());
        when(repository.findProjectState(9L, "canvas-deleted"))
                .thenReturn(Mono.just(new PersistenceRepository.ProjectState(0, 1L)));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> projectAssetService.saveProjectWithRevision(project).block());
        Assertions.assertEquals(com.novanovastudio.common.ErrorCode.RESOURCE_NOT_FOUND, exception.getCode());
    }

    /**
     * renameGenerationLogTitle 应拒绝空标题。
     */
    @Test
    void shouldRejectBlankGenerationLogTitle() {
        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> projectAssetService.renameGenerationLogTitle("conversation-1", "   ").block());

        Assertions.assertTrue(exception.getMessage().contains("标题不能为空"));
    }

    /**
     * renameGenerationLogTitle 应拒绝超过最大长度的标题。
     */
    @Test
    void shouldRejectTooLongGenerationLogTitle() {
        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> projectAssetService.renameGenerationLogTitle("conversation-1", "a".repeat(101)).block());

        Assertions.assertTrue(exception.getMessage().contains("标题不能超过100个字符"));
    }

    /**
     * renameGenerationLogTitle 应将裁剪后的标题写入仓储。
     */
    @Test
    void shouldRenameGenerationLogTitleWithTrimmedValue() {
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.renameGenerationLogTitle(9L, "conversation-1", "新的标题")).thenReturn(Mono.just(1L));

        projectAssetService.renameGenerationLogTitle("conversation-1", "  新的标题  ").block();

        verify(repository).renameGenerationLogTitle(9L, "conversation-1", "新的标题");
    }

    /**
     * testObjectStorage 应直接使用当前请求配置，不查询默认对象存储。
     */
    @Test
    void shouldTestProvidedObjectStorageWithoutReadingDefaultStorage() {
        PersistenceDtos.ObjectStorageConfig config = new PersistenceDtos.ObjectStorageConfig(
                "tencentCos", "secret-id", "secret-key", "example-1250000000", "ap-guangzhou",
                "", "novanova-studio", "", "storage-1", "测试对象存储", "", false);
        when(objectStorageService.putObject(
                org.mockito.ArgumentMatchers.eq(config),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.eq("text/plain;charset=utf-8")))
                .thenReturn("https://cos.example.com/object-storage-test.txt");

        PersistenceDtos.ObjectStorageFile result = objectStorageConfigService.testObjectStorage(config).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("https://cos.example.com/object-storage-test.txt", result.url());
        Assertions.assertEquals("tencentCos", result.provider());
        Assertions.assertEquals("example-1250000000", result.bucket());
        Assertions.assertEquals("ap-guangzhou", result.region());
        Assertions.assertTrue(result.key().contains("/files/"));
        verifyNoInteractions(repository);
    }

    /**
     * 非 COS 存储测试匿名访问时应使用该服务商实际返回的地址，不得拼接 myqcloud.com。
     */
    @Test
    void shouldUseProviderPublicUrlForNonCosStorageProbeAndReportStatuses() throws Exception {
        PersistenceDtos.ObjectStorageConfig config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "ak", "sk", "demo-bucket", "cn-hangzhou",
                "https://oss-cn-hangzhou.aliyuncs.com", "novanova-studio", "", "oss-1", "阿里云OSS", "", false);
        when(objectStorageService.putObject(
                org.mockito.ArgumentMatchers.eq(config),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.eq("text/plain;charset=utf-8")))
                .thenReturn("https://demo-bucket.oss-cn-hangzhou.aliyuncs.com/novanova-studio/files/test.txt");
        when(objectStorageService.createReadUrl(
                org.mockito.ArgumentMatchers.eq(config),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn("https://demo-bucket.oss-cn-hangzhou.aliyuncs.com/novanova-studio/files/test.txt?x-oss-signature=sig");

        ObjectStorageConfigService spyService = org.mockito.Mockito.spy(objectStorageConfigService);
        org.mockito.Mockito.doReturn(200).when(spyService).httpStatus(
                org.mockito.ArgumentMatchers.contains("x-oss-signature=sig"), org.mockito.ArgumentMatchers.eq("GET"));
        org.mockito.Mockito.doReturn(403).when(spyService).httpStatus(
                org.mockito.ArgumentMatchers.eq("https://demo-bucket.oss-cn-hangzhou.aliyuncs.com/novanova-studio/files/test.txt"),
                org.mockito.ArgumentMatchers.eq("HEAD"));

        PersistenceDtos.ObjectStorageFile result = spyService.testObjectStorage(config).block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals("passed", result.readCheckStatus());
        Assertions.assertEquals("blocked", result.anonymousCheckStatus());
        verify(spyService, org.mockito.Mockito.never()).httpStatus(
                org.mockito.ArgumentMatchers.contains("myqcloud.com"), org.mockito.ArgumentMatchers.anyString());
        verify(objectStorageService).deletePrivateObject(org.mockito.ArgumentMatchers.eq(config), org.mockito.ArgumentMatchers.anyString());
    }

    /**
     * 预签名读取失败或返回非 200 状态时，testObjectStorage 应明确报错且仍清理测试文件。
     */
    @Test
    void shouldFailWhenPresignedReadProbeReturnsNon200AndCleanUpTestObject() throws Exception {
        PersistenceDtos.ObjectStorageConfig config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "ak", "sk", "demo-bucket", "cn-hangzhou",
                "https://oss-cn-hangzhou.aliyuncs.com", "novanova-studio", "", "oss-1", "阿里云OSS", "", false);
        when(objectStorageService.putObject(
                org.mockito.ArgumentMatchers.eq(config),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.eq("text/plain;charset=utf-8")))
                .thenReturn("https://demo-bucket.oss-cn-hangzhou.aliyuncs.com/novanova-studio/files/test.txt");
        when(objectStorageService.createReadUrl(
                org.mockito.ArgumentMatchers.eq(config),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.eq(false),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn("https://demo-bucket.oss-cn-hangzhou.aliyuncs.com/novanova-studio/files/test.txt?x-oss-signature=sig");

        ObjectStorageConfigService spyService = org.mockito.Mockito.spy(objectStorageConfigService);
        org.mockito.Mockito.doReturn(403).when(spyService).httpStatus(
                org.mockito.ArgumentMatchers.contains("x-oss-signature=sig"), org.mockito.ArgumentMatchers.eq("GET"));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> spyService.testObjectStorage(config).block());
        Assertions.assertTrue(exception.getMessage().contains("HTTP 403"));
        verify(objectStorageService).deletePrivateObject(org.mockito.ArgumentMatchers.eq(config), org.mockito.ArgumentMatchers.anyString());
    }

    /**
     * renameGenerationLogTitle 应在记录不存在时返回异常。
     */
    @Test
    void shouldRejectMissingGenerationLogWhenRenamingTitle() {
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.renameGenerationLogTitle(9L, "conversation-1", "新的标题")).thenReturn(Mono.just(0L));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> projectAssetService.renameGenerationLogTitle("conversation-1", "新的标题").block());

        Assertions.assertTrue(exception.getMessage().contains("生成记录不存在"));
    }

    /**
     * saveOrUpdateGenerationRound 应在新轮次 ID 不存在时追加到既有轮次之后。
     */
    @Test
    void shouldAppendGenerationRoundWhenRoundIdIsNew() {
        JSONObject existingLog = generationLog(round("round-1", "pending"));
        when(repository.findGenerationLogById(9L, "conversation-1")).thenReturn(Mono.just(generationLogRecord(existingLog)));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", round("round-2", "pending")).block();

        JSONObject savedLog = capturedGenerationLog();
        JSONArray rounds = savedLog.getJSONArray("rounds");
        Assertions.assertEquals(2, rounds.size());
        Assertions.assertEquals("round-1", rounds.getJSONObject(0).getString("id"));
        Assertions.assertEquals("round-2", rounds.getJSONObject(1).getString("id"));
    }

    /**
     * saveOrUpdateGenerationRound 应在同一会话连续完成两轮后保留全部历史轮次。
     */
    @Test
    void shouldKeepPreviousRoundsWhenCompletingAnotherTurn() {
        AtomicReference<JSONObject> persistedLog = new AtomicReference<>(
                generationLog(roundWithResults("server-round-1", "success")));
        when(repository.findGenerationLogById(9L, "conversation-1"))
                .thenAnswer(invocation -> Mono.just(generationLogRecord(persistedLog.get())));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenAnswer(invocation -> {
            PersistenceRecords.GenerationLogRecord record = invocation.getArgument(0);
            persistedLog.set(JSON.parseObject(record.getData()));
            return Mono.empty();
        });

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片",
                roundWithResults("server-round-2", "pending")).block();
        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片",
                roundWithResults("server-round-2", "success")).block();

        JSONArray rounds = persistedLog.get().getJSONArray("rounds");
        Assertions.assertEquals(2, rounds.size());
        Assertions.assertEquals("server-round-1", rounds.getJSONObject(0).getString("id"));
        Assertions.assertEquals("success", rounds.getJSONObject(0).getJSONArray("results")
                .getJSONObject(0).getString("status"));
        Assertions.assertEquals("server-round-2", rounds.getJSONObject(1).getString("id"));
        Assertions.assertEquals("success", rounds.getJSONObject(1).getJSONArray("results")
                .getJSONObject(0).getString("status"));
    }

    /**
     * saveOrUpdateGenerationRound 应将后端执行活动写入生成轮次。
     */
    @Test
    void shouldSaveBackendActivitiesWithGenerationRound() {
        JSONObject activity = new JSONObject();
        activity.put("id", "tool-round-1");
        activity.put("type", "tool-execute");
        activity.put("title", "调用图片生成工具");
        activity.put("status", "running");
        when(agentActivityService.activitiesForRound(
                org.mockito.ArgumentMatchers.eq("conversation-1"), org.mockito.ArgumentMatchers.any(JSONObject.class)))
                .thenReturn(JSONArray.of(activity));
        when(repository.findGenerationLogById(9L, "conversation-1")).thenReturn(Mono.empty());
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", round("round-1", "pending")).block();

        JSONObject savedRound = capturedGenerationLog().getJSONArray("rounds").getJSONObject(0);
        Assertions.assertEquals("tool-round-1", savedRound.getJSONArray("activities").getJSONObject(0).getString("id"));
    }

    /**
     * saveOrUpdateGenerationRound 应按相同轮次 ID 原位置替换已有轮次。
     */
    @Test
    void shouldReplaceGenerationRoundAtOriginalPositionWhenRoundIdMatches() {
        JSONObject existingLog = generationLog(round("round-1", "pending"), round("round-2", "pending"));
        when(repository.findGenerationLogById(9L, "conversation-1")).thenReturn(Mono.just(generationLogRecord(existingLog)));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", round("round-1", "success")).block();

        JSONArray rounds = capturedGenerationLog().getJSONArray("rounds");
        Assertions.assertEquals(2, rounds.size());
        Assertions.assertEquals("round-1", rounds.getJSONObject(0).getString("id"));
        Assertions.assertEquals("success", rounds.getJSONObject(0).getString("status"));
        Assertions.assertEquals("round-2", rounds.getJSONObject(1).getString("id"));
    }

    /**
     * saveOrUpdateGenerationRound 应在重复写入同一终态时保持轮次数量不变。
     */
    @Test
    void shouldNotDuplicateGenerationRoundWhenTerminalRoundIsSavedRepeatedly() {
        AtomicReference<JSONObject> persistedLog = new AtomicReference<>(generationLog(round("round-1", "pending")));
        when(repository.findGenerationLogById(9L, "conversation-1")).thenAnswer(invocation -> Mono.just(generationLogRecord(persistedLog.get())));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenAnswer(invocation -> {
            PersistenceRecords.GenerationLogRecord record = invocation.getArgument(0);
            persistedLog.set(JSON.parseObject(record.getData()));
            return Mono.empty();
        });

        JSONObject terminalRound = round("round-1", "success");
        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", terminalRound).block();
        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", terminalRound).block();

        JSONArray rounds = persistedLog.get().getJSONArray("rounds");
        Assertions.assertEquals(1, rounds.size());
        Assertions.assertEquals("success", rounds.getJSONObject(0).getString("status"));
        verify(repository, times(2)).saveGenerationLog(org.mockito.ArgumentMatchers.any());
    }

    /**
     * saveOrUpdateGenerationRound 应在批量终态合并结果时删除已吸收的其他 pending 轮次。
     */
    @Test
    void shouldRemoveMergedPendingRoundsAndKeepOriginalCreatedAt() {
        JSONObject firstPendingRound = round("call-1", "pending");
        firstPendingRound.put("createdAt", 100L);
        JSONObject secondPendingRound = round("call-2", "pending");
        secondPendingRound.put("createdAt", 200L);
        when(repository.findGenerationLogById(9L, "conversation-1"))
                .thenReturn(Mono.just(generationLogRecord(generationLog(firstPendingRound, secondPendingRound))));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        JSONObject completedRound = round("call-1", "success");
        completedRound.put("createdAt", 300L);
        completedRound.put("results", JSONArray.of(round("call-1", "success"), round("call-2", "success")));
        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", completedRound).block();

        JSONArray rounds = capturedGenerationLog().getJSONArray("rounds");
        Assertions.assertEquals(1, rounds.size());
        Assertions.assertEquals("call-1", rounds.getJSONObject(0).getString("id"));
        Assertions.assertEquals(100L, rounds.getJSONObject(0).getLongValue("createdAt"));
        Assertions.assertEquals(2, rounds.getJSONObject(0).getJSONArray("results").size());
    }

    /**
     * saveOrUpdateGenerationRound 应在任一结果仍等待时保持记录运行中。
     */
    @Test
    void shouldKeepGenerationLogRunningWhileAnyResultIsPending() {
        JSONObject completedRound = roundWithResults("round-1", "success");
        JSONObject pendingRound = roundWithResults("round-2", "pending");
        when(repository.findGenerationLogById(9L, "conversation-1"))
                .thenReturn(Mono.just(generationLogRecord(generationLog(completedRound, pendingRound))));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", roundWithResults("round-1", "success")).block();

        PersistenceRecords.GenerationLogRecord record = capturedGenerationLogRecord();
        Assertions.assertEquals("running", record.getGenerationStatus());
        Assertions.assertNull(record.getGenerationCompletedAt());
    }

    /**
     * saveOrUpdateGenerationRound 应以最近完成轮次中的任一成功结果标记成功。
     */
    @Test
    void shouldMarkGenerationLogSuccessfulWhenLatestRoundContainsSuccess() {
        JSONObject latestRound = new JSONObject();
        latestRound.put("id", "round-2");
        latestRound.put("results", JSONArray.of(round("result-1", "failed"), round("result-2", "success")));
        when(repository.findGenerationLogById(9L, "conversation-1"))
                .thenReturn(Mono.just(generationLogRecord(generationLog(roundWithResults("round-1", "failed")))));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", latestRound).block();

        PersistenceRecords.GenerationLogRecord record = capturedGenerationLogRecord();
        Assertions.assertEquals("success", record.getGenerationStatus());
        Assertions.assertNotNull(record.getGenerationCompletedAt());
    }

    /**
     * saveOrUpdateGenerationRound 应在最近完成轮次没有成功结果时标记失败。
     */
    @Test
    void shouldMarkGenerationLogFailedWhenLatestRoundHasNoSuccess() {
        when(repository.findGenerationLogById(9L, "conversation-1"))
                .thenReturn(Mono.just(generationLogRecord(generationLog(roundWithResults("round-1", "success")))));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "video", "生成视频", roundWithSingleResult("round-2", "failed")).block();

        PersistenceRecords.GenerationLogRecord record = capturedGenerationLogRecord();
        Assertions.assertEquals("failed", record.getGenerationStatus());
        Assertions.assertNotNull(record.getGenerationCompletedAt());
    }

    /**
     * saveOrUpdateGenerationRound 重复保存相同终态时不应刷新完成时间。
     */
    @Test
    void shouldKeepCompletionTimeWhenSameTerminalStateIsSavedAgain() {
        OffsetDateTime completedAt = OffsetDateTime.parse("2026-07-11T10:00:00Z");
        PersistenceRecords.GenerationLogRecord existingRecord = generationLogRecord(generationLog(roundWithResults("round-1", "success")));
        existingRecord.setGenerationStatus("success");
        existingRecord.setGenerationCompletedAt(completedAt);
        when(repository.findGenerationLogById(9L, "conversation-1")).thenReturn(Mono.just(existingRecord));
        when(repository.saveGenerationLog(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        projectAssetService.saveOrUpdateGenerationRound(9L, "conversation-1", "image", "生成图片", roundWithResults("round-1", "success")).block();

        Assertions.assertEquals(completedAt, capturedGenerationLogRecord().getGenerationCompletedAt());
    }

    /**
     * markGenerationLogViewed 应只更新当前用户所属记录。
     */
    @Test
    void shouldMarkGenerationLogViewedForCurrentUser() {
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.markGenerationLogViewed(9L, "conversation-1")).thenReturn(Mono.just(1L));

        projectAssetService.markGenerationLogViewed("conversation-1").block();

        verify(repository).markGenerationLogViewed(9L, "conversation-1");
    }

    /**
     * markGenerationLogViewed 在记录不存在或不属于当前用户时应返回异常。
     */
    @Test
    void shouldRejectMissingGenerationLogWhenMarkingViewed() {
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.markGenerationLogViewed(9L, "conversation-1")).thenReturn(Mono.just(0L));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> projectAssetService.markGenerationLogViewed("conversation-1").block());

        Assertions.assertTrue(exception.getMessage().contains("生成记录不存在"));
    }

    /**
     * listGenerationLogs 应返回任务状态和未读判断时间。
     */
    @Test
    void shouldIncludeGenerationTaskMetadataWhenListingLogs() {
        OffsetDateTime completedAt = OffsetDateTime.parse("2026-07-11T10:00:00Z");
        OffsetDateTime viewedAt = OffsetDateTime.parse("2026-07-11T09:00:00Z");
        PersistenceRecords.GenerationLogRecord record = generationLogRecord(generationLog(roundWithResults("round-1", "success")));
        record.setGenerationStatus("success");
        record.setGenerationCompletedAt(completedAt);
        record.setGenerationViewedAt(viewedAt);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.listGenerationLogs(9L, "image", 0L, 16)).thenReturn(Flux.just(record));

        JSONObject generationLog = projectAssetService.listGenerationLogs("image", 1).block().logs().getFirst();

        Assertions.assertEquals("success", generationLog.getString("generationStatus"));
        Assertions.assertEquals("2026-07-11T10:00:00Z", generationLog.getString("generationCompletedAt"));
        Assertions.assertEquals("2026-07-11T09:00:00Z", generationLog.getString("generationViewedAt"));
    }

    /**
     * 生成记录每页最多返回15条，通过额外一条判断下一页。
     *
     * @param recordCount int 仓储返回条数，覆盖空页、未满页、整页和存在下一页
     */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 15, 16})
    void shouldLimitGenerationLogPageAndDetectMore(int recordCount) {
        List<PersistenceRecords.GenerationLogRecord> records = java.util.stream.IntStream.range(0, recordCount)
                .mapToObj(index -> generationLogRecord(JSONObject.of("id", "conversation-" + index)))
                .toList();
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.listGenerationLogs(9L, "image", 0L, 16)).thenReturn(Flux.fromIterable(records));

        PersistenceDtos.GenerationLogListResponse response = projectAssetService.listGenerationLogs("image", 1).block();

        Assertions.assertNotNull(response);
        Assertions.assertEquals(Math.min(recordCount, 15), response.logs().size());
        Assertions.assertEquals(recordCount > 15, response.hasMore());
        Assertions.assertEquals(records.stream().limit(15).map(record -> JSON.parseObject(record.getData()).getString("id")).toList(),
                response.logs().stream().map(log -> log.getString("id")).toList());
    }

    /**
     * 第二页从第16条开始查询，末页不再提供下一页。
     */
    @Test
    void shouldReadSecondGenerationLogPageWithOffset() {
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.listGenerationLogs(9L, "video", 15L, 16))
                .thenReturn(Flux.just(generationLogRecord(JSONObject.of("id", "conversation-16"))));

        PersistenceDtos.GenerationLogListResponse response = projectAssetService.listGenerationLogs("video", 2).block();

        Assertions.assertNotNull(response);
        Assertions.assertEquals("conversation-16", response.logs().getFirst().getString("id"));
        Assertions.assertFalse(response.hasMore());
        verify(repository).listGenerationLogs(9L, "video", 15L, 16);
    }

    /**
     * 无效页码直接拒绝，不查询用户或数据库。
     *
     * @param page int 无效页码
     */
    @ParameterizedTest
    @ValueSource(ints = {0, -1})
    void shouldRejectInvalidGenerationLogPage(int page) {
        Assertions.assertThrows(BusinessException.class, () -> projectAssetService.listGenerationLogs("image", page).block());
        verifyNoInteractions(currentUserProvider, repository);
    }

    /**
     * uploadRemoteMediaToObjectStorage 对已转存媒体应直接返回现有对象存储信息。
     */
    @Test
    void shouldReturnExistingObjectStorageMediaWithoutDownloadingAgain() {
        PersistenceRecords.MediaFileRecord record = new PersistenceRecords.MediaFileRecord();
        record.setStorageKey("image:1");
        record.setUserId(9L);
        record.setKind("image");
        record.setSourceUrl("https://example.com/image.png");
        record.setObjectStorageProvider("qiniuKodo");
        record.setObjectStorageUrl("https://cdn.example.com/image.png");
        record.setObjectStorageKey("images/image.png");
        record.setBucket("bucket");
        record.setRegion("ap-test");
        record.setMimeType("image/png");
        record.setBytes(10L);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.getMedia(9L, "image:1")).thenReturn(Mono.just(record));

        PersistenceDtos.UploadedMediaResponse response = service.uploadRemoteMediaToObjectStorage("image:1").block();

        Assertions.assertNotNull(response);
        Assertions.assertEquals("https://cdn.example.com/image.png", response.url());
        Assertions.assertEquals("https://example.com/image.png", response.sourceUrl());
        Assertions.assertEquals("qiniuKodo", response.objectStorage().provider());
        verify(aiHttpClient, times(0)).downloadRemoteBinary(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString());
    }

    /**
     * 流式下载媒体应走 openRemoteMediaStream 而非整文件缓冲 downloadRemoteBinary。
     */
    @Test
    void shouldStreamMediaWithoutBufferingWholeFile() {
        PersistenceRecords.MediaFileRecord record = new PersistenceRecords.MediaFileRecord();
        record.setStorageKey("video:large");
        record.setUserId(9L);
        record.setKind("video");
        record.setSourceUrl("https://example.com/large.mp4");
        record.setMimeType("video/mp4");
        byte[] content = "large-video-bytes".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        long expectedLength = 150L * 1024 * 1024;
        org.springframework.core.io.buffer.DataBuffer buffer = org.springframework.core.io.buffer.DefaultDataBufferFactory.sharedInstance.wrap(content);
        java.util.concurrent.atomic.AtomicInteger closeCalls = new java.util.concurrent.atomic.AtomicInteger();
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(repository.getMedia(9L, "video:large")).thenReturn(Mono.just(record));
        when(aiHttpClient.openRemoteMediaStream("https://example.com/large.mp4", "video/mp4"))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaStream(Flux.just(buffer), "video/mp4", expectedLength, closeCalls::incrementAndGet)));

        PersistenceDtos.StreamedMedia streamed = service.streamMedia("video:large").block();

        Assertions.assertNotNull(streamed);
        Assertions.assertEquals("video/mp4", streamed.mimeType());
        Assertions.assertEquals("generated-video.mp4", streamed.fileName());
        Assertions.assertEquals(expectedLength, streamed.contentLength());
        streamed.closeIfUnconsumed().run();
        Assertions.assertEquals(1, closeCalls.get());
        byte[] received = org.springframework.core.io.buffer.DataBufferUtils.join(streamed.content())
                .map(joined -> {
                    byte[] bytes = new byte[joined.readableByteCount()];
                    joined.read(bytes);
                    org.springframework.core.io.buffer.DataBufferUtils.release(joined);
                    return bytes;
                })
                .block();
        Assertions.assertArrayEquals(content, received);
        verify(aiHttpClient, times(1)).openRemoteMediaStream("https://example.com/large.mp4", "video/mp4");
        verify(aiHttpClient, times(0)).downloadRemoteBinary(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString());

        PersistenceService mockedService = org.mockito.Mockito.mock(PersistenceService.class);
        when(mockedService.streamMedia("video:wildcard")).thenReturn(Mono.just(
                new PersistenceDtos.StreamedMedia(Flux.empty(), "*/*", "generated-video.mp4", null)));
        com.novanovastudio.controller.PersistenceController controller = new com.novanovastudio.controller.PersistenceController(
                mockedService, null, null, null, null, null, null, null);
        org.springframework.http.ResponseEntity<Flux<org.springframework.core.io.buffer.DataBuffer>> response = controller
                .downloadMedia(new PersistenceDtos.MediaInfoRequest("video:wildcard"))
                .block();
        Assertions.assertNotNull(response);
        Assertions.assertEquals(org.springframework.http.MediaType.APPLICATION_OCTET_STREAM, response.getHeaders().getContentType());
    }

    /**
     * AI供应商返回的远程结果地址应按统一远程媒体链路登记。
     */
    @Test
    void shouldRegisterAiGeneratedRemoteMediaThroughUnifiedPath() {
        String sourceUrl = "https://127.0.0.1/generated.png";
        PersistenceDtos.RegisterRemoteMediaRequest input = new PersistenceDtos.RegisterRemoteMediaRequest("image", sourceUrl, null, "image/png", 12L, 1, 1, 0, null);
        when(aiHttpClient.validateRemoteMediaUrl(sourceUrl)).thenReturn(Mono.empty());
        when(repository.saveMedia(org.mockito.ArgumentMatchers.any(PersistenceRecords.MediaFileRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.UploadedMediaResponse response = service.registerRemoteMediaForUser(9L, input).block();

        Assertions.assertNotNull(response);
        Assertions.assertEquals(sourceUrl, response.url());
        Assertions.assertEquals(sourceUrl, response.sourceUrl());
        ArgumentCaptor<PersistenceRecords.MediaFileRecord> recordCaptor = ArgumentCaptor.forClass(PersistenceRecords.MediaFileRecord.class);
        verify(repository).saveMedia(recordCaptor.capture());
        Assertions.assertNotNull(recordCaptor.getValue().getMetadata());
        verify(aiHttpClient).validateRemoteMediaUrl(sourceUrl);
    }

    /** 删除仍被模型配置引用的渠道时应拒绝操作。 */
    @Test
    void shouldRejectDeletingReferencedChannel() {
        when(repository.existsPlatformModelConfigByChannel("channel-1")).thenReturn(Mono.just(true));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.deleteChannel("channel-1").block());

        Assertions.assertTrue(exception.getMessage().contains("仍被全站模型引用"));
    }

    /** 创建模型配置时应校验模型属于指定渠道。 */
    @Test
    void shouldRejectModelOutsideChannelModelList() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"known-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(
                new com.novanovastudio.dto.PersistenceDtos.CreateModelConfigRequest("channel-1", "unknown-model", "image", java.util.List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high")).block());

        Assertions.assertTrue(exception.getMessage().contains("不在所属渠道"));
    }

    /**
     * 模型思考配置应在新建、更新和查询间完整往返。
     */
    @Test
    void shouldRoundTripModelThinkingConfiguration() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"deepseek-reasoner\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "deepseek-reasoner", "text", java.util.List.of(), 0, java.math.BigDecimal.valueOf(0), false, "max")).block();

        Assertions.assertNotNull(created);
        Assertions.assertFalse(created.thinkingEnabled());
        Assertions.assertEquals("max", created.reasoningEffort());
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> createCaptor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(createCaptor.capture());
        PersistenceRecords.UserAiModelConfigRecord record = createCaptor.getValue();
        Assertions.assertFalse(record.getThinkingEnabled());
        Assertions.assertEquals("max", record.getReasoningEffort());

        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(record));
        when(repository.updatePlatformAiModelConfig(record)).thenReturn(Mono.just(1L));
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "text", java.util.List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high")).block();

        Assertions.assertNotNull(updated);
        Assertions.assertTrue(updated.thinkingEnabled());
        Assertions.assertEquals("high", updated.reasoningEffort());
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(record));
        PersistenceDtos.ModelConfig listed = channelModelConfigService.listModelConfigs().block().getFirst();
        Assertions.assertTrue(listed.thinkingEnabled());
        Assertions.assertEquals("high", listed.reasoningEffort());
    }

    /**
     * 同渠道同类型同名模型的数据库并发冲突应返回明确的业务提示。
     */
    @Test
    void shouldExplainDuplicateModelConfiguration() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setName("测试渠道");
        channel.setModels("[\"known-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any()))
                .thenReturn(Mono.error(new DuplicateKeyException("duplicate key: uk_platform_ai_model_configs_model")));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(
                new PersistenceDtos.CreateModelConfigRequest("channel-1", "known-model", "text", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high")).block());

        Assertions.assertTrue(exception.getMessage().contains("测试渠道"));
        Assertions.assertTrue(exception.getMessage().contains("known-model"));
        Assertions.assertTrue(exception.getMessage().contains("已存在"));
    }

    /**
     * 其他唯一约束异常必须保留，不能误报为同名模型重复。
     */
    @Test
    void shouldPreserveUnrelatedDuplicateKeyFailure() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"known-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        DuplicateKeyException failure = new DuplicateKeyException("duplicate key: platform_ai_model_configs_model_config_id_key");
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.error(failure));

        DuplicateKeyException exception = Assertions.assertThrows(DuplicateKeyException.class, () -> channelModelConfigService.createModelConfig(
                new PersistenceDtos.CreateModelConfigRequest("channel-1", "known-model", "text", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high")).block());

        Assertions.assertSame(failure, exception);
    }

    /**
     * 未填写思考配置时应使用历史记录迁移后的默认值。
     */
    @Test
    void shouldDefaultModelThinkingConfiguration() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"deepseek-chat\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "deepseek-chat", "text", java.util.List.of(), 0, java.math.BigDecimal.valueOf(0), null, null)).block();

        Assertions.assertNotNull(created);
        Assertions.assertTrue(created.thinkingEnabled());
        Assertions.assertEquals("default", created.reasoningEffort());

        for (String effort : List.of("default", "low", "medium", "high", "max")) {
            PersistenceDtos.ModelConfig accepted = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                    "channel-1", "deepseek-chat", "text", java.util.List.of(), 0, java.math.BigDecimal.valueOf(0), true, effort)).block();
            Assertions.assertNotNull(accepted);
            Assertions.assertEquals(effort, accepted.reasoningEffort());
        }

        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "deepseek-chat", "text", java.util.List.of(), 0, java.math.BigDecimal.valueOf(0), true, "ultra")).block());
    }

    /** 视频模型的按秒计费单位应在创建、更新和查询间完整往返。 */
    @Test
    void shouldRoundTripVideoCreditUnit() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(), 0, java.math.BigDecimal.valueOf(3), true, "high", "second")).block();

        Assertions.assertNotNull(created);
        Assertions.assertEquals("second", created.creditUnit());
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        Assertions.assertEquals("second", captor.getValue().getCreditUnit());

        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(captor.getValue()));
        when(repository.updatePlatformAiModelConfig(captor.getValue())).thenReturn(Mono.just(1L));
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "video", List.of(), 0, java.math.BigDecimal.valueOf(4), true, "high", "second")).block();

        Assertions.assertNotNull(updated);
        Assertions.assertEquals("second", updated.creditUnit());
    }

    /** 四种启用模式的限制在保存、修改和重新读取时完整保留。 */
    @Test
    void shouldRoundTripCustomVideoConstraints() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());
        var groups = new java.util.LinkedHashMap<String, PersistenceDtos.CustomModelGroupConfig>();
        var prices = new java.util.LinkedHashMap<String, java.util.Map<String, java.math.BigDecimal>>();
        for (String mode : List.of("text-to-video", "image-to-video", "reference-to-video", "first-last-frame-to-video")) {
            int minimum = mode.equals("text-to-video") || mode.equals("reference-to-video") ? 0 : mode.equals("image-to-video") ? 1 : 2;
            int maximum = mode.equals("text-to-video") ? 0 : mode.equals("first-last-frame-to-video") ? 2 : 4;
            int minimumDuration = mode.equals("image-to-video") ? 20 : 2;
            int maximumDuration = mode.equals("image-to-video") ? 30 : 10;
            var constraints = new VideoGenerationConstraints(minimumDuration, maximumDuration, minimum, maximum, List.of("16:9", "auto"),
                    mode.equals("reference-to-video") ? 2 : null, mode.equals("reference-to-video") ? 0 : null);
            groups.put(mode, new PersistenceDtos.CustomModelGroupConfig("/video", "POST", "video", "{}", null, null, "url",
                    null, "POST", null, null, null, null, constraints, null));
            prices.put(mode, java.util.Map.of("720p", java.math.BigDecimal.ONE));
        }
        JSONObject data = JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.copyOf(groups.keySet()), "isCustomModel", true, "customModelConfig", groups,
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("generation", 3, null, prices));
        var created = channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals(groups, created.customModelConfig());
        var captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        var stored = captor.getValue();
        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(stored));
        when(repository.updatePlatformAiModelConfig(stored)).thenReturn(Mono.just(1L));
        JSONObject updateData = JSON.parseObject(JSON.toJSONString(data));
        updateData.put("id", created.id());
        updateData.getJSONObject("customModelConfig").getJSONObject("image-to-video").getJSONObject("videoGenerationConstraints").put("maximumDurationSeconds", 35);
        var updated = channelModelConfigService.updateModelConfig(updateData.to(PersistenceDtos.UpdateModelConfigRequest.class)).block();
        Assertions.assertEquals(35, updated.customModelConfig().get("image-to-video").videoGenerationConstraints().maximumDurationSeconds());
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(stored));
        Assertions.assertEquals(updated.customModelConfig(), channelModelConfigService.listModelConfigs().block().getFirst().customModelConfig());
    }

    /** 验证专用模型可单独启用并保存独立计价，拒绝缺失计价方式的配置。 */
    @Test
    void shouldAssignDedicatedMotionCaptureModel() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());
        when(repository.releasePreviousMotionCaptureModel(org.mockito.ArgumentMatchers.anyString())).thenReturn(Mono.empty());
        var captureConstraints = new VideoGenerationConstraints(2, 10, null, null, null, null, null);
        var captureGroup = new PersistenceDtos.CustomModelGroupConfig("/video/capture", "POST", "capture-model",
                "{\"model\":\"{{model}}\",\"video_url\":\"{{videoUrl}}\",\"resolution\":\"{{resolution}}\"}",
                null, null, "data.url", null, "POST", null, null, null, null, captureConstraints, null);
        var groups = java.util.Map.of("deep-motion-capture", captureGroup);
        var prices = java.util.Map.of("deep-motion-capture", java.util.Map.of("auto", java.math.BigDecimal.valueOf(3)));
        JSONObject data = JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("deep-motion-capture"), "isCustomModel", true, "customModelConfig", groups,
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("token", 2, 15, prices, null, null, null, null, null, null, "second"));

        var created = channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals(captureConstraints, created.customModelConfig().get("deep-motion-capture").videoGenerationConstraints());

        Assertions.assertEquals("second", created.videoBillingConfiguration().motionCaptureBillingUnit());
        org.mockito.Mockito.verify(repository).releasePreviousMotionCaptureModel(created.id());

        // AI 构造请求时不需要额外填写模板，异步查询仍使用提交响应中的任务标识。
        var prompt = "将本次参考视频地址写入 video_url，grayscale 为 true";
        var group = new PersistenceDtos.CustomModelGroupConfig("/api/v1/depth/tasks", "POST", "depth", "",
                prompt, null, "task_id", "/api/v1/depth/tasks/{{task_id}}", "GET", null, null, null,
                "download_url", captureConstraints, true);
        data.put("customModelConfig", java.util.Map.of("deep-motion-capture", group));
        var stored = channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block()
                .customModelConfig().get("deep-motion-capture");
        Assertions.assertEquals(prompt, stored.aiRequestPrompt());
        Assertions.assertTrue(stored.asyncQuery());
        Assertions.assertEquals("download_url", stored.queryResultPath());

        var invalid = JSONObject.from(group);
        invalid.put("aiRequestPrompt", "  ");
        invalid.put("requestTemplate", "{}");
        data.put("customModelConfig", java.util.Map.of("deep-motion-capture", invalid));
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block());

        data.put("customModelConfig", groups);
        data.put("videoBillingConfiguration", new VideoBillingConfiguration("second", 2, 15, prices));
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
    }

    /** 超分模式仅需配置最短和最长时长，不校验图片/视频/音频数量、宽高比和生成音频。 */
    @Test
    void shouldRoundTripCustomVideoUpscaleConstraintsWithoutImageOrRatioLimits() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());
        var upscaleConstraints = new VideoGenerationConstraints(2, 10, null, null, null, null, null);
        var upscaleGroup = new PersistenceDtos.CustomModelGroupConfig("/video/upscale", "POST", "upscale-model",
                "{\"model\":\"{{model}}\",\"video_url\":\"{{videoUrl}}\",\"resolution\":\"{{resolution}}\"}",
                null, null, "data.url", null, "POST", null, null, null, null, upscaleConstraints, null);
        var groups = java.util.Map.of("video-upscale", upscaleGroup);
        var prices = java.util.Map.of("video-upscale", java.util.Map.of("1080p", java.math.BigDecimal.valueOf(3)));
        JSONObject data = JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("video-upscale"), "isCustomModel", true, "customModelConfig", groups,
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("second", 2, 15, prices));

        var created = channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals(upscaleConstraints, created.customModelConfig().get("video-upscale").videoGenerationConstraints());

        var invalidRange = JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("video-upscale"), "isCustomModel", true,
                "customModelConfig", java.util.Map.of("video-upscale", new PersistenceDtos.CustomModelGroupConfig("/video/upscale", "POST", "upscale-model", "{}",
                        null, null, "data.url", null, "POST", null, null, null, null,
                        new VideoGenerationConstraints(10, 5, null, null, null, null, null), null)),
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("second", 2, 15, prices));
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(invalidRange.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
    }

    /** 超分模式支持显式同步/异步切换：同步保留残留查询路径不报错，异步校验查询路径并持久化 asyncQuery=true。 */
    @Test
    void shouldSupportSyncAndAsyncVideoUpscaleConfig() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());
        var constraints = new VideoGenerationConstraints(2, 10, null, null, null, null, null);
        var prices = java.util.Map.of("video-upscale", java.util.Map.of("1080p", java.math.BigDecimal.valueOf(3)));

        var syncWithResidualQuery = new PersistenceDtos.CustomModelGroupConfig("/video/upscale", "POST", "upscale-model", "{}",
                null, null, "data.url", "/video/tasks/{{taskId}}", "GET", null, null, null, null, constraints, null);
        var syncCreated = channelModelConfigService.createModelConfig(JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("video-upscale"), "isCustomModel", true,
                "customModelConfig", java.util.Map.of("video-upscale", syncWithResidualQuery),
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("second", 2, 15, prices))
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(syncCreated);
        Assertions.assertNull(syncCreated.customModelConfig().get("video-upscale").asyncQuery());
        Assertions.assertEquals("/video/tasks/{{taskId}}", syncCreated.customModelConfig().get("video-upscale").queryPath());

        var asyncMissingQuery = new PersistenceDtos.CustomModelGroupConfig("/video/upscale", "POST", "upscale-model", "{}",
                null, null, "data.task_id", null, "GET", null, null, null, "data.url", constraints, Boolean.TRUE);
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("video-upscale"), "isCustomModel", true,
                "customModelConfig", java.util.Map.of("video-upscale", asyncMissingQuery),
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("second", 2, 15, prices))
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block());

        var asyncValid = new PersistenceDtos.CustomModelGroupConfig("/video/upscale", "POST", "upscale-model", "{}",
                null, null, "data.task_id", "/video/tasks/{{taskId}}", "GET", null, null, null, "data.url", constraints, Boolean.TRUE);
        var asyncCreated = channelModelConfigService.createModelConfig(JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("video-upscale"), "isCustomModel", true,
                "customModelConfig", java.util.Map.of("video-upscale", asyncValid),
                "creditCost", 0, "videoBillingConfiguration", new VideoBillingConfiguration("second", 2, 15, prices))
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(asyncCreated);
        Assertions.assertEquals(Boolean.TRUE, asyncCreated.customModelConfig().get("video-upscale").asyncQuery());
    }

    /** 启用了视频模式但缺少整组限制时，必须在写数据库之前拒绝。 */
    @Test
    void shouldRejectMissingEnabledVideoModeConstraints() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        JSONObject data = JSONObject.of("channelId", "channel-1", "modelName", "video-model", "modelType", "video",
                "capabilities", List.of("text-to-video"), "isCustomModel", true, "creditCost", 0,
                "videoBillingConfiguration", new VideoBillingConfiguration("generation", 3, null, java.util.Map.of("text-to-video", java.util.Map.of("720p", java.math.BigDecimal.ONE))));
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
        verify(repository, org.mockito.Mockito.never()).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());
    }

    /** 图片能力保持同步时，残留的查询字段不再触发异步必填校验。 */
    @Test
    void shouldAcceptResidualQueryFieldsForSyncImage() {
        PersistenceDtos.CustomModelGroupConfig group = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "image-model", "{}", null, null, "data.url",
                "/images/tasks/{{taskId}}", "GET", null, null, null, null, null, null);
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(imageCustomModelRequest(group)
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block();

        Assertions.assertNotNull(created);
        PersistenceDtos.CustomModelGroupConfig saved = created.customModelConfig().get("text-to-image");
        Assertions.assertNull(saved.asyncQuery());
        Assertions.assertEquals("/images/tasks/{{taskId}}", saved.queryPath());
    }

    /** 图片能力开启异步后必须配置查询路径。 */
    @Test
    void shouldRejectAsyncImageWithoutQueryPath() {
        PersistenceDtos.CustomModelGroupConfig group = asyncImageGroup(null, "data.url");
        JSONObject data = imageCustomModelRequest(group);
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
        verify(repository, org.mockito.Mockito.never()).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());
    }

    /** 图片能力开启异步后必须配置查询结果路径。 */
    @Test
    void shouldRejectAsyncImageWithoutQueryResultPath() {
        PersistenceDtos.CustomModelGroupConfig group = asyncImageGroup("/images/tasks/{{taskId}}", null);
        JSONObject data = imageCustomModelRequest(group);
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
        verify(repository, org.mockito.Mockito.never()).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());
    }

    /** 图片能力的异步开关保存到JSONB后能原样读回。 */
    @Test
    void shouldRoundTripAsyncQueryForImageGroup() {
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());
        JSONObject data = imageCustomModelRequest(asyncImageGroup("/images/tasks/{{taskId}}", "data.url"));

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block();

        Assertions.assertNotNull(created);
        Assertions.assertEquals(Boolean.TRUE, created.customModelConfig().get("text-to-image").asyncQuery());
        var captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        Assertions.assertTrue(JSON.parseObject(captor.getValue().getCustomModelConfig())
                .getJSONObject("text-to-image").getBooleanValue("asyncQuery"));
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(captor.getValue()));
        Assertions.assertEquals(Boolean.TRUE, channelModelConfigService.listModelConfigs().block().getFirst().customModelConfig().get("text-to-image").asyncQuery());
    }

    /** 自定义模型请求路径与查询路径支持完整 http(s) URL 与相对路径，非法格式应被拒绝。 */
    @Test
    void shouldAcceptFullHttpUrlsAndRejectInvalidPathsInCustomModelConfig() {
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        var validHttpGroup = new PersistenceDtos.CustomModelGroupConfig(
                "https://api.ll2.cn/hd/tasks", "POST", "image-model", "{}", null, null, "data.task_id",
                "http://api.ll2.cn/hd/tasks/{{taskId}}", "GET", null, null, null, "data.url", null, Boolean.TRUE);
        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(imageCustomModelRequest(validHttpGroup)
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(created);
        PersistenceDtos.CustomModelGroupConfig saved = created.customModelConfig().get("text-to-image");
        Assertions.assertEquals("https://api.ll2.cn/hd/tasks", saved.requestPath());
        Assertions.assertEquals("http://api.ll2.cn/hd/tasks/{{taskId}}", saved.queryPath());

        var missingSlashRequest = new PersistenceDtos.CustomModelGroupConfig(
                "hd/tasks", "POST", "image-model", "{}", null, null, "data.url",
                null, "GET", null, null, null, null, null, null);
        JSONObject badRequestData = imageCustomModelRequest(missingSlashRequest);
        BusinessException badRequestEx = Assertions.assertThrows(BusinessException.class,
                () -> channelModelConfigService.createModelConfig(badRequestData.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
        Assertions.assertEquals(com.novanovastudio.common.ErrorCode.PARAM_INVALID, badRequestEx.getCode());

        var invalidHostQuery = asyncImageGroup("https:///hd/tasks/{{taskId}}", "data.url");
        JSONObject badQueryData = imageCustomModelRequest(invalidHostQuery);
        BusinessException badQueryEx = Assertions.assertThrows(BusinessException.class,
                () -> channelModelConfigService.createModelConfig(badQueryData.to(PersistenceDtos.CreateModelConfigRequest.class)).block());
        Assertions.assertEquals(com.novanovastudio.common.ErrorCode.PARAM_INVALID, badQueryEx.getCode());
        verify(repository, org.mockito.Mockito.times(1)).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());
    }

    /** 自定义模型 resultUrlPrefix 默认可为空，填写时保存回读并拒绝非 http(s) 前缀。 */
    @Test
    void shouldSaveAndValidateResultUrlPrefix() {
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        var withPrefix = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "image-model", "{}", null, null, "url",
                null, "GET", null, null, null, null, null, null, null, null, "  https://api.ll2.cn  ");
        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(imageCustomModelRequest(withPrefix)
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals("https://api.ll2.cn", created.customModelConfig().get("text-to-image").resultUrlPrefix());

        var blankPrefix = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "image-model", "{}", null, null, "url",
                null, "GET", null, null, null, null, null, null, null, null, "   ");
        PersistenceDtos.ModelConfig blankCreated = channelModelConfigService.createModelConfig(imageCustomModelRequest(blankPrefix)
                .to(PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertNotNull(blankCreated);
        Assertions.assertNull(blankCreated.customModelConfig().get("text-to-image").resultUrlPrefix());

        var invalidPrefix = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "image-model", "{}", null, null, "url",
                null, "GET", null, null, null, null, null, null, null, null, "api.ll2.cn");
        BusinessException ex = Assertions.assertThrows(BusinessException.class,
                () -> channelModelConfigService.createModelConfig(imageCustomModelRequest(invalidPrefix)
                        .to(PersistenceDtos.CreateModelConfigRequest.class)).block());
        Assertions.assertEquals(com.novanovastudio.common.ErrorCode.PARAM_INVALID, ex.getCode());
    }

    /** 构造带异步查询配置的图片分组，参数留空用于验证必填校验。 */
    private PersistenceDtos.CustomModelGroupConfig asyncImageGroup(String queryPath, String queryResultPath) {
        return new PersistenceDtos.CustomModelGroupConfig("/images/generations", "POST", "image-model", "{}", null, null, "data.task_id",
                queryPath, "GET", null, null, null, queryResultPath, null, Boolean.TRUE);
    }

    /** 构造图片自定义模型创建请求，渠道里必须已存在该模型。 */
    private JSONObject imageCustomModelRequest(PersistenceDtos.CustomModelGroupConfig group) {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"image-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        return JSONObject.of("channelId", "channel-1", "modelName", "image-model", "modelType", "image",
                "capabilities", List.of("text-to-image"), "isCustomModel", true, "creditCost", 0,
                "customModelConfig", java.util.Map.of("text-to-image", group));
    }

    /** 音频输入能力应通过已有能力列表保存，且不能成为分档计费模式。 */
    @Test
    void shouldSaveAudioInputCapabilityAnd1088p1440pVideoPrices() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        channel.setApiFormat("openai");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());
        VideoBillingConfiguration configuration = new VideoBillingConfiguration("generation", 3, null,
                java.util.Map.of(VideoGenerationMode.REFERENCE_TO_VIDEO, java.util.Map.of(
                        "720p", java.math.BigDecimal.valueOf(10),
                        "1088p", java.math.BigDecimal.valueOf(20),
                        "1440p", java.math.BigDecimal.valueOf(30))));

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(VideoGenerationMode.REFERENCE_TO_VIDEO, AudioInputSupport.CAPABILITY), 0, java.math.BigDecimal.valueOf(0),
                true, "high", "generation", 1, new JSONObject(), configuration, null, null, false, null, false, null)).block();

        Assertions.assertNotNull(created);
        Assertions.assertEquals(List.of(VideoGenerationMode.REFERENCE_TO_VIDEO, AudioInputSupport.CAPABILITY), created.capabilities());
        // 计费价格表只按生成模式归一化，音频能力是能力标记，不参与价格表。
        java.util.Map<String, java.util.Map<String, java.math.BigDecimal>> modePrices =
                created.videoBillingConfiguration().modePrices();
        Assertions.assertFalse(modePrices.containsKey(AudioInputSupport.CAPABILITY));
        Assertions.assertEquals(java.util.Map.of(
                "720p", java.math.BigDecimal.valueOf(10),
                "1088p", java.math.BigDecimal.valueOf(20),
                "1440p", java.math.BigDecimal.valueOf(30)), modePrices.get(VideoGenerationMode.REFERENCE_TO_VIDEO));
        // 未勾选能力的模式只保留空价格表，不写入价格。
        modePrices.forEach((mode, prices) -> Assertions.assertTrue(
                VideoGenerationMode.REFERENCE_TO_VIDEO.equals(mode) == !prices.isEmpty(),
                mode + " 的价格表应与已勾选能力一致"));
    }

    /** 未开启全能参考时，服务端必须拒绝音频能力配置。 */
    @Test
    void shouldRejectUnsupportedAudioInputCapability() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        channel.setApiFormat("openai");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));

        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(AudioInputSupport.CAPABILITY), 0, java.math.BigDecimal.valueOf(0),
                true, "high", "generation", 1, new JSONObject(), null, null, null, false, null, false, null)).block());
        verify(repository, times(0)).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());
    }

    /** 从视频模型切换为非视频模型时应清空旧视频分档计费配置。 */
    @Test
    void shouldClearVideoBillingConfigurationWhenChangingModelType() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(VideoGenerationMode.TEXT_TO_VIDEO), 0, java.math.BigDecimal.valueOf(0), true, "high",
                "generation", 1, new JSONObject(), new VideoBillingConfiguration("generation", 3, null,
                java.util.Map.of(VideoGenerationMode.TEXT_TO_VIDEO, java.util.Map.of("720p", java.math.BigDecimal.valueOf(6)))), null, null, false, null, false, null)).block();

        Assertions.assertNotNull(created);
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        PersistenceRecords.UserAiModelConfigRecord record = captor.getValue();
        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(record));
        when(repository.updatePlatformAiModelConfig(record)).thenReturn(Mono.just(1L));

        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "image", List.of(), 0, java.math.BigDecimal.valueOf(4), true, "high", "generation", 1, new JSONObject(), null, null, null, null, null, false, null)).block();

        Assertions.assertNotNull(updated);
        Assertions.assertNull(updated.videoBillingConfiguration());
        Assertions.assertNull(record.getVideoBillingConfiguration());
    }

    /** 非视频模型显式携带视频分档计费配置时应拒绝更新。 */
    @Test
    void shouldRejectVideoBillingConfigurationForNonVideoModel() {
        PersistenceRecords.UserAiModelConfigRecord record = new PersistenceRecords.UserAiModelConfigRecord();
        record.setModelConfigId("model-1");
        record.setModelType("video");
        record.setCapabilities("[]");
        when(repository.getPlatformAiModelConfig("model-1")).thenReturn(Mono.just(record));

        VideoBillingConfiguration configuration = new VideoBillingConfiguration("generation", 3, null,
                java.util.Map.of(VideoGenerationMode.TEXT_TO_VIDEO, java.util.Map.of("720p", java.math.BigDecimal.valueOf(6))));

        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                "model-1", "image", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 1,
                new JSONObject(), configuration, null, null, null, null, false, null)).block());
        verify(repository, times(0)).updatePlatformAiModelConfig(record);
    }

    /** 视频模型显式使用未知计费方式时应拒绝保存。 */
    @Test
    void shouldRejectUnknownVideoBillingUnit() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));

        VideoBillingConfiguration configuration = new VideoBillingConfiguration("invalid", 3, null,
                java.util.Map.of(VideoGenerationMode.TEXT_TO_VIDEO, java.util.Map.of("720p", java.math.BigDecimal.valueOf(6))));

        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(VideoGenerationMode.TEXT_TO_VIDEO), 0, java.math.BigDecimal.valueOf(0),
                true, "high", "generation", 1, new JSONObject(), configuration, null, null, false, null, false, null)).block());
        verify(repository, times(0)).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());
    }

    /** 视频模型最长时间小于最短时间或为0时应拒绝保存，未填默认15秒、-1表示不限制。 */
    @Test
    void shouldValidateAndDefaultMaximumDurationSeconds() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));

        var lessThanMin = new VideoBillingConfiguration("second", 5, 3,
                java.util.Map.of(VideoGenerationMode.TEXT_TO_VIDEO, java.util.Map.of("720p", java.math.BigDecimal.valueOf(6))));
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(VideoGenerationMode.TEXT_TO_VIDEO), 0, java.math.BigDecimal.valueOf(0),
                true, "high", "second", 1, new JSONObject(), lessThanMin, null, null, false, null, false, null)).block());

        var zeroMax = new VideoBillingConfiguration("second", 3, 0,
                java.util.Map.of(VideoGenerationMode.TEXT_TO_VIDEO, java.util.Map.of("720p", java.math.BigDecimal.valueOf(6))));
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "video-model", "video", List.of(VideoGenerationMode.TEXT_TO_VIDEO), 0, java.math.BigDecimal.valueOf(0),
                true, "high", "second", 1, new JSONObject(), zeroMax, null, null, false, null, false, null)).block());
        verify(repository, times(0)).createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any());

        Assertions.assertEquals(15, new VideoBillingConfiguration("second", 3, null, java.util.Map.of()).effectiveMaximumDurationSeconds());
        Assertions.assertNull(new VideoBillingConfiguration("second", 3, -1, java.util.Map.of()).effectiveMaximumDurationSeconds());
    }

    /** 模型说明应在创建与更新时去空白保留，超过500字应拒绝保存。 */
    @Test
    void shouldValidateAndRoundTripModelDescription() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"gpt-image\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "gpt-image", "image", List.of("text-to-image"), 0, java.math.BigDecimal.ONE,
                false, "high", "generation", 1, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE,
                "  适合快速出图  ")).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals("适合快速出图", created.description());

        String tooLong = "a".repeat(501);
        Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "gpt-image", "image", List.of("text-to-image"), 0, java.math.BigDecimal.ONE,
                false, "high", "generation", 1, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE,
                tooLong)).block());
    }

    /** 模型自定义JSON请求体参数应在创建、更新和查询间完整往返。 */
    @Test
    void shouldRoundTripModelCustomBodyParameters() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"image-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 1,
                JSON.parseObject("{\"like\":true}"))).block();

        Assertions.assertNotNull(created);
        Assertions.assertEquals(true, created.customBodyParameters().getBoolean("like"));
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        PersistenceRecords.UserAiModelConfigRecord record = captor.getValue();
        Assertions.assertEquals(true, JSON.parseObject(record.getCustomBodyParameters()).getBoolean("like"));

        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(record));
        when(repository.updatePlatformAiModelConfig(record)).thenReturn(Mono.just(1L));
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "image", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 1,
                JSON.parseObject("{\"like\":false,\"seed\":1}"))).block();

        Assertions.assertNotNull(updated);
        Assertions.assertEquals(false, updated.customBodyParameters().getBoolean("like"));
        Assertions.assertEquals(1, updated.customBodyParameters().getInteger("seed"));
    }

    /** 图片尺寸转换开关应默认关闭，并在保存、查询和再次关闭时完整往返。 */
    @Test
    void shouldRoundTripImageSizeConversion() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"image-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());
        PersistenceDtos.ModelConfig defaultCreated = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.ZERO, false, "high")).block();
        Assertions.assertFalse(defaultCreated.convertImageSizeToPixels());
        Assertions.assertEquals("2880x2880", defaultCreated.imageSizeMappings().get("1:1").get("4K"));

        java.util.Map<String, java.util.Map<String, String>> mappings = java.util.Map.of("1:1", java.util.Map.of("4K", "4096x4096"));

        PersistenceDtos.CreateModelConfigRequest request = new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1,
                new JSONObject(), null, null, null, false, null, true, mappings);
        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(JSON.parseObject(JSON.toJSONString(request), PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertTrue(created.convertImageSizeToPixels());
        Assertions.assertEquals(mappings, created.imageSizeMappings());
        Assertions.assertTrue(JSON.parseObject(JSON.toJSONString(created)).getBooleanValue("convertImageSizeToPixels"));
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> records = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository, times(2)).createPlatformAiModelConfig(records.capture());
        PersistenceRecords.UserAiModelConfigRecord enabled = records.getAllValues().getLast();
        Assertions.assertTrue(enabled.getConvertImageSizeToPixels());
        Assertions.assertEquals("4096x4096", JSON.parseObject(enabled.getImageSizeMappings()).getJSONObject("1:1").getString("4K"));
        Assertions.assertFalse(records.getAllValues().getFirst().getConvertImageSizeToPixels());
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(enabled));
        Assertions.assertTrue(channelModelConfigService.listModelConfigs().block().getFirst().convertImageSizeToPixels());
        Assertions.assertEquals(mappings, channelModelConfigService.listModelConfigs().block().getFirst().imageSizeMappings());

        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(enabled));
        when(repository.updatePlatformAiModelConfig(enabled)).thenReturn(Mono.just(1L));
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "image", List.of(), 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1,
                new JSONObject(), null, null, null, false, null, false, mappings)).block();
        Assertions.assertFalse(updated.convertImageSizeToPixels());
        Assertions.assertEquals(mappings, updated.imageSizeMappings());
        Assertions.assertFalse(enabled.getConvertImageSizeToPixels());
        Assertions.assertFalse(channelModelConfigService.listModelConfigs().block().getFirst().convertImageSizeToPixels());
    }

    /** Evolink quality 直接作为分辨率开关默认关闭，可随创建和更新持久化。 */
    @Test
    void shouldRoundTripEvolinkQualityAsResolution() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"gemini-nano-banana-3\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig defaultCreated = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "gemini-nano-banana-3", "image", List.of(), 0, java.math.BigDecimal.ZERO, false, "high")).block();
        Assertions.assertFalse(defaultCreated.evolinkQualityAsResolution());

        PersistenceDtos.CreateModelConfigRequest request = new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "gemini-nano-banana-3", "image", List.of(), 0, java.math.BigDecimal.ZERO, false, "high",
                "generation", 1, new JSONObject(), null, null, null, false, null, false, null, null, true, null, null, null, true);
        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(
                JSON.parseObject(JSON.toJSONString(request), PersistenceDtos.CreateModelConfigRequest.class)).block();
        Assertions.assertTrue(created.evolinkQualityAsResolution());
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> records = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository, times(2)).createPlatformAiModelConfig(records.capture());
        PersistenceRecords.UserAiModelConfigRecord enabled = records.getAllValues().getLast();
        Assertions.assertTrue(enabled.getEvolinkQualityAsResolution());

        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(enabled));
        when(repository.updatePlatformAiModelConfig(enabled)).thenReturn(Mono.just(1L));
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "image", List.of(), 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1,
                new JSONObject(), null, null, null, false, null, false, null, null, true, null, null, null, false)).block();
        Assertions.assertFalse(updated.evolinkQualityAsResolution());
        Assertions.assertFalse(enabled.getEvolinkQualityAsResolution());
    }

    /** 模型开启开关默认开启，可随创建和更新保存；默认模型不能被关闭。 */
    @Test
    void shouldRoundTripModelEnabledAndProtectDefaultModel() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"text-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "text-model", "text", List.of(), 0, java.math.BigDecimal.ZERO, false, "high")).block();
        Assertions.assertTrue(created.enabled());

        PersistenceDtos.ModelConfig disabled = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "text-model", "text", List.of(), 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1,
                new JSONObject(), null, null, null, false, null, false, null, null, false)).block();
        Assertions.assertFalse(disabled.enabled());

        PersistenceRecords.UserAiModelConfigRecord record = new PersistenceRecords.UserAiModelConfigRecord();
        record.setModelConfigId("model-config-1");
        record.setModelType("text");
        record.setDefaultModel(true);
        record.setEnabled(true);
        when(repository.getPlatformAiModelConfig("model-config-1")).thenReturn(Mono.just(record));
        when(repository.updatePlatformAiModelConfig(record)).thenReturn(Mono.just(1L));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.updateModelConfig(
                new PersistenceDtos.UpdateModelConfigRequest("model-config-1", "text", List.of(), 0, java.math.BigDecimal.ZERO, true, "high", "generation", 1,
                        new JSONObject(), null, null, null, false, null, false, null, null, false)).block());
        Assertions.assertTrue(exception.getMessage().contains("默认模型不能关闭"));
        Assertions.assertTrue(record.getEnabled());

        // 切走默认标记后即可关闭，开关随更新保存。
        record.setDefaultModel(false);
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                "model-config-1", "text", List.of(), 0, java.math.BigDecimal.ZERO, true, "high", "generation", 1,
                new JSONObject(), null, null, null, false, null, false, null, null, false)).block();
        Assertions.assertFalse(updated.enabled());
        Assertions.assertFalse(record.getEnabled());
    }

    /**
     * 文本和视频模型不能开启图片比例转换。
     *
     * @param modelType String 非图片模型类型
     */
    @ParameterizedTest
    @ValueSource(strings = {"text", "video"})
    void shouldDisableImageSizeConversionForOtherModelTypes(String modelType) {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "model", modelType, List.of(), 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1,
                new JSONObject(), null, null, null, false, null, true, null)).block();

        Assertions.assertFalse(created.convertImageSizeToPixels());
    }

    /** 模型同时并发数应默认取1，并在创建、更新和查询间完整往返。 */
    @Test
    void shouldRoundTripModelRequestConcurrency() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"image-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.ModelConfig defaultCreated = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", null)).block();

        Assertions.assertNotNull(defaultCreated);
        Assertions.assertEquals(1, defaultCreated.requestConcurrency());

        PersistenceDtos.ModelConfig created = channelModelConfigService.createModelConfig(new PersistenceDtos.CreateModelConfigRequest(
                "channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 3)).block();

        Assertions.assertNotNull(created);
        Assertions.assertEquals(3, created.requestConcurrency());
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository, times(2)).createPlatformAiModelConfig(captor.capture());
        PersistenceRecords.UserAiModelConfigRecord record = captor.getAllValues().getLast();
        Assertions.assertEquals(3, record.getRequestConcurrency());

        when(repository.getPlatformAiModelConfig(created.id())).thenReturn(Mono.just(record));
        when(repository.updatePlatformAiModelConfig(record)).thenReturn(Mono.just(1L));
        PersistenceDtos.ModelConfig updated = channelModelConfigService.updateModelConfig(new PersistenceDtos.UpdateModelConfigRequest(
                created.id(), "image", List.of(), 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 2)).block();

        Assertions.assertNotNull(updated);
        Assertions.assertEquals(2, updated.requestConcurrency());
        verify(modelTaskExecutionDispatcher).refresh(created.id());
        when(repository.listPlatformAiModelConfigs()).thenReturn(Flux.just(record));
        PersistenceDtos.ModelConfig listed = channelModelConfigService.listModelConfigs().block().getFirst();
        Assertions.assertEquals(2, listed.requestConcurrency());
    }

    /** 视频模型未传同时并发数时应默认取10。 */
    @Test
    void shouldDefaultVideoModelRequestConcurrencyToTen() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"video-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(org.mockito.ArgumentMatchers.any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        JSONObject data = JSONObject.of(
                "channelId", "channel-1",
                "modelName", "video-model",
                "modelType", "video",
                "capabilities", List.of("text-to-video"),
                "creditCost", 0,
                "videoBillingConfiguration", new VideoBillingConfiguration(
                        "generation", 3, null, java.util.Map.of("text-to-video", java.util.Map.of("720p", java.math.BigDecimal.ONE))));
        PersistenceDtos.ModelConfig created = channelModelConfigService
                .createModelConfig(data.to(PersistenceDtos.CreateModelConfigRequest.class)).block();

        Assertions.assertNotNull(created);
        Assertions.assertEquals(10, created.requestConcurrency());
        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        Assertions.assertEquals(10, captor.getValue().getRequestConcurrency());
    }

    /** 模型同时并发数小于1时应拒绝创建。 */
    @Test
    void shouldRejectModelRequestConcurrencyBelowOne() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"image-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(
                new PersistenceDtos.CreateModelConfigRequest("channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.valueOf(0),
                        true, "high", "generation", 0)).block());

        Assertions.assertTrue(exception.getMessage().contains("同时并发数不能小于1"));
    }

    /** 存在等待或运行任务的模型配置不得删除，避免任务失去执行队列。 */
    @Test
    void shouldRejectDeletingModelConfigWithExecutableTasks() {
        when(aiTaskRepository.existsExecutableTasksByModelConfig("model-config-1")).thenReturn(Mono.just(true));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> channelModelConfigService.deleteModelConfig("model-config-1").block());

        Assertions.assertTrue(exception.getMessage().contains("等待或运行任务"));
        verifyNoInteractions(repository);
    }

    /** 图片模型禁止选择按秒计费。 */
    @Test
    void shouldRejectSecondCreditUnitForImageModel() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"image-model\"]");
        when(repository.getPlatformAiChannel("channel-1")).thenReturn(Mono.just(channel));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> channelModelConfigService.createModelConfig(
                new PersistenceDtos.CreateModelConfigRequest("channel-1", "image-model", "image", List.of(), 0, java.math.BigDecimal.valueOf(3), true, "high", "second")).block());

        Assertions.assertTrue(exception.getMessage().contains("只有视频模型"));
    }

    /**
     * 构建包含指定轮次的生成记录。
     *
     * @param rounds JSONObject[] 生成轮次数组
     * @return JSONObject 生成记录
     */
    private JSONObject generationLog(JSONObject... rounds) {
        JSONObject log = new JSONObject();
        log.put("id", "conversation-1");
        log.put("title", "生成图片");
        log.put("rounds", JSONArray.of(rounds));
        return log;
    }

    /**
     * 构建生成轮次。
     *
     * @param id String 轮次稳定ID
     * @param status String 生成状态
     * @return JSONObject 生成轮次
     */
    private JSONObject round(String id, String status) {
        JSONObject round = new JSONObject();
        round.put("id", id);
        round.put("status", status);
        return round;
    }

    /**
     * 将生成记录 JSON 转换为仓储返回对象。
     *
     * @param log JSONObject 生成记录
     * @return GenerationLogRecord 仓储记录
     */
    private PersistenceRecords.GenerationLogRecord generationLogRecord(JSONObject log) {
        PersistenceRecords.GenerationLogRecord record = new PersistenceRecords.GenerationLogRecord();
        record.setData(JSON.toJSONString(log));
        return record;
    }

    /**
     * 捕获并解析最近一次保存的生成记录。
     *
     * @return JSONObject 保存后的生成记录
     */
    private JSONObject capturedGenerationLog() {
        return JSON.parseObject(capturedGenerationLogRecord().getData());
    }

    /**
     * 捕获最近一次保存的生成记录实体。
     *
     * @return GenerationLogRecord 保存后的生成记录实体
     */
    private PersistenceRecords.GenerationLogRecord capturedGenerationLogRecord() {
        ArgumentCaptor<PersistenceRecords.GenerationLogRecord> captor = ArgumentCaptor.forClass(PersistenceRecords.GenerationLogRecord.class);
        verify(repository).saveGenerationLog(captor.capture());
        return captor.getValue();
    }

    /**
     * 构建包含结果数组的生成轮次。
     *
     * @param id String 轮次稳定ID
     * @param status String 结果状态
     * @return JSONObject 生成轮次
     */
    private JSONObject roundWithResults(String id, String status) {
        JSONObject round = new JSONObject();
        round.put("id", id);
        round.put("results", JSONArray.of(round(id, status)));
        return round;
    }

    /**
     * 验证带临时链接与配额超限标记的远程媒体在响应中透传标记，且对象存储信息保持为空。
     */
    @Test
    void shouldExposeTemporaryStorageFlagsForQuotaFallbackRemoteMedia() {
        String sourceUrl = "https://provider.example/temp-video.mp4";
        JSONObject metadata = new JSONObject();
        metadata.put("temporaryStorage", true);
        metadata.put("storageQuotaExceeded", true);
        PersistenceDtos.RegisterRemoteMediaRequest input = new PersistenceDtos.RegisterRemoteMediaRequest(
                "audio", sourceUrl, null, "audio/mpeg", 0L, null, null, 4000, metadata);
        when(aiHttpClient.validateRemoteMediaUrl(sourceUrl)).thenReturn(Mono.empty());
        when(repository.saveMedia(org.mockito.ArgumentMatchers.any(PersistenceRecords.MediaFileRecord.class))).thenReturn(Mono.empty());

        PersistenceDtos.UploadedMediaResponse response = service.registerRemoteMediaForUser(9L, input).block();

        Assertions.assertNotNull(response);
        Assertions.assertEquals(sourceUrl, response.url());
        Assertions.assertNull(response.objectStorage());
        Assertions.assertEquals(Boolean.TRUE, response.temporaryStorage());
        Assertions.assertEquals(Boolean.TRUE, response.storageQuotaExceeded());
    }

    /**
     * 验证 AI 任务准入校验仅调用账号可写检查与平台存储配置，不因容量满调用 requireWritable。
     */
    @Test
    void shouldOnlyCheckAccountWritableForAiTaskStorageEligibility() {
        StorageBillingService billing = org.mockito.Mockito.mock(StorageBillingService.class);
        ObjectStorageConfigService storageConfigs = org.mockito.Mockito.mock(ObjectStorageConfigService.class);
        when(billing.requireAccountWritable(9L)).thenReturn(Mono.empty());
        when(storageConfigs.getPlatformObjectStorageConfig()).thenReturn(Mono.just(new PersistenceDtos.ObjectStorageConfig(
                "tencentCos", "ak", "sk", "bucket-1", "ap-chongqing", "", "", "", "storage-1", "COS", null, true)));
        PersistenceService eligibleService = new PersistenceService(
                repository, sharedMediaAccess(), billing, aiHttpClient, mediaAccess(),
                currentUserProvider, properties, objectStorageService, storageConfigs);

        eligibleService.requireTaskStorageEligible(9L).block();

        verify(billing).requireAccountWritable(9L);
        verify(billing, org.mockito.Mockito.never()).requireWritable(org.mockito.ArgumentMatchers.anyLong());
        verify(billing, org.mockito.Mockito.never()).requireWritable(org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyLong());
    }

    /**
     * 验证音频上传通过临时文件流式落盘探测并上传，且字幕上传强制校验 .srt 扩展名与 UTF-8 编码。
     */
    @Test
    void shouldStreamAudioUploadAndValidateSubtitleUpload() {
        StorageBillingService billing = org.mockito.Mockito.mock(StorageBillingService.class);
        ObjectStorageConfigService storageConfigs = org.mockito.Mockito.mock(ObjectStorageConfigService.class);
        PersistenceDtos.ObjectStorageConfig storageConfig = new PersistenceDtos.ObjectStorageConfig(
                "tencentCos", "ak", "sk", "bucket-1", "ap-chongqing", "", "", "", "storage-1", "COS", null, true);
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(storageConfigs.getPlatformObjectStorageConfig()).thenReturn(Mono.just(storageConfig));
        when(billing.storeObject(org.mockito.ArgumentMatchers.eq(storageConfig), org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenAnswer(inv -> {
                    java.util.concurrent.Callable<String> supplier = inv.getArgument(4);
                    return Mono.fromCallable(supplier);
                });
        when(objectStorageService.putObject(org.mockito.ArgumentMatchers.eq(storageConfig),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any(java.io.InputStream.class),
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyString()))
                .thenReturn("https://cos.example/uploaded");
        when(repository.saveMedia(org.mockito.ArgumentMatchers.any())).thenReturn(Mono.empty());

        com.novanovastudio.storage.MediaAccessService mockMediaAccess = org.mockito.Mockito.mock(com.novanovastudio.storage.MediaAccessService.class);
        when(mockMediaAccess.sign(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenAnswer(inv -> {
                    PersistenceRecords.MediaFileRecord rec = inv.getArgument(0);
                    return Mono.just(new com.novanovastudio.storage.MediaAccessService.Access(rec.getObjectStorageUrl(), null));
                });
        PersistenceService uploadService = new PersistenceService(
                repository, sharedMediaAccess(), billing, aiHttpClient, mockMediaAccess,
                currentUserProvider, properties, objectStorageService, storageConfigs);

        // 1. 构造 1 秒 16kHz 单声道 16bit PCM WAV，验证音频流式 transferTo 上传。
        int dataBytes = 32000;
        java.nio.ByteBuffer wav = java.nio.ByteBuffer.allocate(44 + dataBytes).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        wav.put("RIFF".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(36 + dataBytes)
                .put("WAVE".getBytes(java.nio.charset.StandardCharsets.US_ASCII))
                .put("fmt ".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(16)
                .putShort((short) 1).putShort((short) 1).putInt(16000).putInt(32000)
                .putShort((short) 2).putShort((short) 16)
                .put("data".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(dataBytes);
        byte[] wavBytes = wav.array();

        org.springframework.http.codec.multipart.FilePart audioPart = org.mockito.Mockito.mock(org.springframework.http.codec.multipart.FilePart.class);
        when(audioPart.filename()).thenReturn("voice.wav");
        when(audioPart.transferTo(org.mockito.ArgumentMatchers.any(java.nio.file.Path.class))).thenAnswer(inv -> {
            java.nio.file.Path target = inv.getArgument(0);
            java.nio.file.Files.write(target, wavBytes);
            return Mono.empty();
        });
        PersistenceDtos.UploadedMediaResponse audioResp = uploadService.uploadMedia(
                audioPart, new PersistenceDtos.RegisterRemoteMediaRequest("audio", null, null, "audio/wav", null, null, null, null, null), false).block();
        Assertions.assertNotNull(audioResp);
        Assertions.assertEquals("audio/wav", audioResp.mimeType());
        Assertions.assertEquals(1000, audioResp.durationMs());
        Assertions.assertEquals(wavBytes.length, audioResp.bytes());

        // 2. 合法 UTF-8 .srt 字幕上传成功并归一化 MIME 为 application/x-subrip。
        byte[] srtBytes = "1\n00:00:00,000 --> 00:00:02,000\n你好世界\n".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        org.springframework.http.codec.multipart.FilePart srtPart = mockContentFilePart("sub.srt", srtBytes, "text/plain");
        PersistenceDtos.UploadedMediaResponse srtResp = uploadService.uploadMedia(
                srtPart, new PersistenceDtos.RegisterRemoteMediaRequest("subtitle", null, null, null, null, null, null, null, null), false).block();
        Assertions.assertNotNull(srtResp);
        Assertions.assertEquals("application/x-subrip", srtResp.mimeType());

        // 3. 非法 UTF-8 与非 .srt 扩展名字幕必须拒绝。
        org.springframework.http.codec.multipart.FilePart badUtf8 = mockContentFilePart("bad.srt", new byte[]{(byte) 0xFF, (byte) 0xFE, (byte) 0xFD}, "text/plain");
        Assertions.assertThrows(BusinessException.class, () -> uploadService.uploadMedia(
                badUtf8, new PersistenceDtos.RegisterRemoteMediaRequest("subtitle", null, null, null, null, null, null, null, null), false).block());

        org.springframework.http.codec.multipart.FilePart badExt = mockContentFilePart("sub.txt", srtBytes, "text/plain");
        Assertions.assertThrows(BusinessException.class, () -> uploadService.uploadMedia(
                badExt, new PersistenceDtos.RegisterRemoteMediaRequest("subtitle", null, null, null, null, null, null, null, null), false).block());
    }

    /** 构造返回固定字节流的模拟 FilePart。 */
    private org.springframework.http.codec.multipart.FilePart mockContentFilePart(String filename, byte[] bytes, String contentType) {
        org.springframework.http.codec.multipart.FilePart part = org.mockito.Mockito.mock(org.springframework.http.codec.multipart.FilePart.class);
        when(part.filename()).thenReturn(filename);
        org.springframework.http.HttpHeaders headers = new org.springframework.http.HttpHeaders();
        headers.setContentType(org.springframework.http.MediaType.parseMediaType(contentType));
        org.mockito.Mockito.lenient().when(part.headers()).thenReturn(headers);
        org.springframework.core.io.buffer.DataBuffer buffer = new org.springframework.core.io.buffer.DefaultDataBufferFactory().wrap(bytes);
        when(part.content()).thenReturn(Flux.just(buffer));
        return part;
    }

    /**
     * 构建包含单结果对象的视频生成轮次。
     *
     * @param id String 轮次稳定ID
     * @param status String 结果状态
     * @return JSONObject 生成轮次
     */
    private JSONObject roundWithSingleResult(String id, String status) {
        JSONObject round = new JSONObject();
        round.put("id", id);
        round.put("result", round(id, status));
        return round;
    }
}
