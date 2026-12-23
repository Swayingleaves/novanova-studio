package com.novanovastudio.service;

import java.math.BigDecimal;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AudioInputSupport;
import com.novanovastudio.ai.ThinkingEffortSupport;
import com.novanovastudio.ai.VideoAudioSupport;
import com.novanovastudio.ai.VideoGenerationConstraintSupport;
import com.alibaba.fastjson2.TypeReference;
import com.novanovastudio.ai.AudioMediaProbe;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.VideoResolution;
import com.novanovastudio.agent.AgentActivityService;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.ImageCompressor;
import com.novanovastudio.common.SensitiveDataCrypto;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ImageBillingConfiguration;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.StoryBibleDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.TeamScope;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.storage.ObjectStorageService;
import com.novanovastudio.storage.VideoCoverExtractor;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.io.InputStream;
import java.net.URI;
import java.net.URLConnection;
import java.nio.file.Files;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.codec.multipart.FilePart;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        PersistenceService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式业务持久化服务
 * @createTime   2026-06-24 18:35:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PersistenceService {

    /** 按次计费单位。 */
    private static final String CREDIT_UNIT_GENERATION = "generation";

    /** 按秒计费单位。 */
    private static final String CREDIT_UNIT_SECOND = "second";

    /** 按百万Token计费单位。 */
    private static final String CREDIT_UNIT_TOKEN = "token";

    /** 生成记录标题最大长度 */
    private static final int GENERATION_LOG_TITLE_MAX_LENGTH = 100;

    /** 生成记录每页最多返回15条。 */
    private static final int GENERATION_LOG_PAGE_SIZE = 15;

    /** 头像最大文件大小（字节） */
    private static final long AVATAR_MAX_FILE_SIZE_BYTES = 2L * 1024 * 1024;

    /** 生成记录空闲状态 */
    private static final String GENERATION_STATUS_IDLE = "idle";

    /** 生成记录运行状态 */
    private static final String GENERATION_STATUS_RUNNING = "running";

    /** 生成记录成功状态 */
    private static final String GENERATION_STATUS_SUCCESS = "success";

    /** 生成记录失败状态 */
    private static final String GENERATION_STATUS_FAILED = "failed";

    /** 服务端虚拟渠道ID */
    private static final String SERVER_CHANNEL_ID = "server";

    /** 默认对象存储配置ID */
    private static final String DEFAULT_OBJECT_STORAGE_ID = "default";

    /** 安全随机数 */
    private static final SecureRandom secureRandom = new SecureRandom();

    /** 业务仓储 */
    private final PersistenceRepository repository;
    /** 刷新个人复制画布的私有媒体授权，不影响其他媒体。 */
    private final SharedCopyMediaAccessService sharedCopyMediaAccessService;

    /** 团队资源归属与偏好。 */
    private final TeamRepository teamRepository;

    /** 实际存储对象计量和欠费控制。 */
    private final StorageBillingService storageBillingService;

    /** AI任务仓储 */
    private final AiTaskRepository aiTaskRepository;

    /** Agent执行活动服务 */
    private final AgentActivityService agentActivityService;

    /** 外部媒体下载客户端 */
    private final AiHttpClient aiHttpClient;

    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;

    /** 模型调用成功率统计服务。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ModelSuccessRateService modelSuccessRateService;

    /** 官方中转站目录与价格同步服务。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private NanaCatalogSyncService nanaCatalogSyncService;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 对象存储服务 */
    private final ObjectStorageService objectStorageService;

    /** 模型任务执行调度器 */
    private final ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /**
     * 创建或派发会产生文件的任务前统一检查欠费和存储选择。
     * @param userId 任务用户
     * @return 检查完成信号
     */
    public Mono<Void> requireStorageWritable(Long userId) {
        return storageBillingService.requireWritable(userId).then(getPlatformObjectStorageConfig()).then();
    }

    /**
     * 查询全站AI渠道列表
     *
     * @return Mono<List<AiChannelConfig>> AI渠道列表
     */
    public Mono<List<AiTaskDtos.AiChannelConfig>> listChannels() {
        // 渠道由所有管理员共同维护，不再绑定当前管理员账号。
        return TeamScope.current().flatMap(scope -> repository.listPlatformAiChannels().filter(record -> record.getTeamId() == scope.teamId()).concatMap(record -> decryptSecret(record.getApiKeyEncrypted()).map(key -> channelDto(record, key))).collectList()).doOnSuccess(channels -> log.info("读取全站AI渠道列表成功: channels={}", channels.size()));
    }

    /** 创建全站渠道。 */
    public Mono<AiTaskDtos.AiChannelConfig> createChannel(PersistenceDtos.ChannelMutationRequest request) {
        return encryptSecret(request.apiKey()).flatMap(encrypted -> {
            PersistenceRecords.UserAiChannelRecord record = channelRecord(firstNonEmpty(request.id(), UUID.randomUUID().toString()), request, encrypted, null);
            return repository.createPlatformAiChannel(record).thenReturn(channelDto(record, request.apiKey()));
        });
    }

    /** 修改全站渠道。 */
    public Mono<AiTaskDtos.AiChannelConfig> updateChannel(PersistenceDtos.ChannelMutationRequest request) {
        if (!StringUtils.hasText(request.id())) return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.channelIDIsRequired")));
        return requireResourceOwner("channel", request.id()).then(Mono.defer(() -> repository.getPlatformAiChannel(request.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.channelNotFound"))))
                .flatMap(existing -> (StringUtils.hasText(request.apiKey()) ? encryptSecret(request.apiKey()) : Mono.just(existing.getApiKeyEncrypted()))
                        .flatMap(encrypted -> {
                            PersistenceRecords.UserAiChannelRecord record = channelRecord(request.id(), request, encrypted, existing);
                            boolean recalc = "nana".equalsIgnoreCase(record.getApiFormat())
                                    && nanaCatalogSyncService != null
                                    && NanaCatalogSyncService.pricingRuleChanged(existing, record);
                            Mono<Void> recalcMono = recalc
                                    ? nanaCatalogSyncService.recalculateChannelModelsFromSnapshot(record).then()
                                    : Mono.empty();
                            return repository.updatePlatformAiChannel(record)
                                    .then(recalcMono)
                                    .then(decryptSecret(encrypted))
                                    .map(apiKey -> channelDto(record, apiKey));
                        }))));
    }

    /**
     * 手动触发官方渠道目录同步（校验团队空间归属）。
     *
     * @param request SyncOfficialChannelRequest 同步请求
     * @return Mono<SyncOfficialChannelResponse> 同步统计结果
     */
    public Mono<PersistenceDtos.SyncOfficialChannelResponse> syncOfficialChannel(
            PersistenceDtos.SyncOfficialChannelRequest request) {
        if (nanaCatalogSyncService == null) {
            return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "官方目录同步服务未就绪"));
        }
        return requireResourceOwner("channel", request.channelId())
                .then(Mono.defer(() -> nanaCatalogSyncService.syncChannel(
                        request.channelId(), !Boolean.FALSE.equals(request.applyUpdates()))));
    }

    /**
     * 批量开启或关闭模型跟随官方更新（校验团队空间归属）。
     *
     * @param request EnableOfficialFollowRequest 请求参数
     * @return Mono<EnableOfficialFollowResponse> 更新后的模型配置列表
     */
    public Mono<PersistenceDtos.EnableOfficialFollowResponse> enableOfficialFollow(
            PersistenceDtos.EnableOfficialFollowRequest request) {
        if (nanaCatalogSyncService == null) {
            return Mono.error(new BusinessException(ErrorCode.SYSTEM_ERROR, "官方目录同步服务未就绪"));
        }
        boolean follow = !Boolean.FALSE.equals(request.follow());
        Mono<Void> authCheck;
        if (request.modelConfigIds() != null && !request.modelConfigIds().isEmpty()) {
            authCheck = reactor.core.publisher.Flux.fromIterable(request.modelConfigIds())
                    .filter(StringUtils::hasText)
                    .concatMap(id -> requireResourceOwner("model", id.trim()))
                    .then();
        } else if (StringUtils.hasText(request.channelId())) {
            authCheck = requireResourceOwner("channel", request.channelId().trim());
        } else {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, "请指定模型或渠道"));
        }
        return authCheck
                .then(Mono.defer(() -> nanaCatalogSyncService.setOfficialFollow(request.modelConfigIds(), request.channelId(), follow)))
                .map(records -> new PersistenceDtos.EnableOfficialFollowResponse(
                        records.size(),
                        records.stream().map(this::modelConfigDto).toList()));
    }

    /**
     * 使用当前请求中的临时渠道配置拉取模型列表及分组映射。
     * <p>
     * 该操作仅访问第三方渠道，不创建或修改数据库中的渠道。
     *
     * @param request ChannelModelRefreshRequest 渠道连接配置
     * @return Mono<AiHttpClient.ChannelModelsResult> 去重并排序后的模型列表与分组映射
     */
    public Mono<AiHttpClient.ChannelModelsResult> refreshChannelModels(PersistenceDtos.ChannelModelRefreshRequest request) {
        return aiHttpClient.fetchChannelModelList(request.baseUrl(), request.apiKey(), request.apiFormat())
                .doOnSuccess(result -> log.info("拉取渠道模型列表成功: apiFormat={}, models={}, groupedModels={}",
                        request.apiFormat(), result.models().size(), result.modelGroups().size()));
    }

    /** 删除全站渠道。 */
    public Mono<Void> deleteChannel(String channelId) {
        return requireResourceOwner("channel", channelId).then(Mono.defer(() -> repository.existsPlatformModelConfigByChannel(channelId)
                .flatMap(referenced -> referenced
                        ? Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.channelIsReferencedBySiteModelsDeleteLinkedModelsFirst")))
                        : repository.deletePlatformAiChannel(channelId).then())));
    }

    /**
     * 管理操作只能处理当前空间自有资源，必须在解密或变更前完成校验。
     * @param type 资源类型
     * @param resourceId 资源标识
     * @return 所有权验证完成信号
     */
    private Mono<Void> requireResourceOwner(String type, String resourceId) {
        return TeamScope.current().flatMap(scope -> scope.teamId() == 0 ? Mono.empty()
                : teamRepository.findResource(type, resourceId).filter(resource -> resource.getLongValue("teamId") == scope.teamId())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "平台授权资源为只读，只能修改团队自有配置"))).then());
    }

    /**
     * 查询当前空间自有模型配置，并按团队保存的偏好回填默认模型。
     * @return 当前空间的模型配置列表
     */
    public Mono<List<PersistenceDtos.ModelConfig>> listModelConfigs() {
        return TeamScope.current().flatMap(scope -> {
            // 团队默认模型保存在资源偏好中，平台仍使用模型表中的默认标记。
            Mono<List<String>> defaultModelIds = scope.teamId() == 0 ? Mono.just(List.of())
                    : teamRepository.listPreferences(scope.teamId())
                        .filter(item -> "model".equals(item.getString("resourceType")) && item.getBooleanValue("isDefault"))
                        .map(item -> item.getString("resourceId")).collectList();
            Mono<Map<String, com.novanovastudio.dto.ModelStatsDtos.ModelSuccessRateStats>> statsMono = modelSuccessRateService == null
                    ? Mono.just(Map.of())
                    : modelSuccessRateService.getSuccessRateStatsMap();
            return Mono.zip(defaultModelIds, statsMono).flatMap(tuple -> {
                List<String> defaults = tuple.getT1();
                Map<String, com.novanovastudio.dto.ModelStatsDtos.ModelSuccessRateStats> statsByModelConfigId = tuple.getT2();
                return repository.listPlatformAiModelConfigs()
                        .filter(record -> scope.teamId() == 0 || java.util.Objects.equals(record.getTeamId(), scope.teamId()))
                        .map(record -> {
                            if (scope.teamId() > 0) record.setDefaultModel(defaults.contains(record.getModelConfigId()));
                            return modelConfigDto(record, statsByModelConfigId.get(record.getModelConfigId()));
                        }).collectList();
            });
        });
    }

    /** 查询全站模型配置，供任务执行和模型目录复用。 */
    public Mono<List<PersistenceDtos.ModelConfig>> getPlatformModelConfigs() {
        return TeamScope.current().flatMap(scope -> teamRepository.listPreferences(scope.teamId()).collectList().flatMap(preferences ->
                repository.listPlatformAiModelConfigs().filter(record -> scope.teamId() == 0 || preferences.stream().anyMatch(item ->
                        "model".equals(item.getString("resourceType")) && record.getModelConfigId().equals(item.getString("resourceId")) && item.getBooleanValue("enabled")))
                .map(record -> {
                    if (scope.teamId() > 0) record.setDefaultModel(preferences.stream().anyMatch(item ->
                            "model".equals(item.getString("resourceType")) && record.getModelConfigId().equals(item.getString("resourceId")) && item.getBooleanValue("isDefault")));
                    // 共享视频模型仍可正常生成，专用操作只在所属空间启用，防止旧页面调用已停用的配置。
                    if ("video".equals(record.getModelType()) && (Boolean.FALSE.equals(record.getEnabled())
                            || !java.util.Objects.equals(record.getTeamId(), scope.teamId()))) {
                        record.setCapabilities(JSON.toJSONString(parseStringList(record.getCapabilities()).stream()
                                .filter(mode -> !VideoGenerationMode.DEEP_MOTION_CAPTURE.equals(mode)).toList()));
                    }
                    return modelConfigDto(record);
                }).collectList()));
    }

    /** 创建全站模型配置。 */
    @Transactional
    public Mono<PersistenceDtos.ModelConfig> createModelConfig(PersistenceDtos.CreateModelConfigRequest request) {
        validateModelType(request.modelType());
        return requireResourceOwner("channel", request.channelId()).then(Mono.defer(() -> repository.getPlatformAiChannel(request.channelId())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.parentChannelNotFound"))))
                .flatMap(channel -> {
                    if (!parseStringList(channel.getModels()).contains(request.modelName())) {
                        return Mono.<PersistenceDtos.ModelConfig>error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.modelIsNotInItsChannelModelList")));
                    }
                    PersistenceRecords.UserAiModelConfigRecord record = new PersistenceRecords.UserAiModelConfigRecord();
                    record.setModelConfigId(UUID.randomUUID().toString());
                    record.setChannelId(request.channelId());
                    record.setModelName(request.modelName());
                    record.setModelType(request.modelType());
                    List<String> capabilities = normalizeModelCapabilities(request.modelType(), request.capabilities());
                    boolean isCustomModel = Boolean.TRUE.equals(request.isCustomModel());
                    VideoBillingConfiguration videoBillingConfiguration = normalizeVideoBillingConfiguration(
                            request.modelType(), isCustomModel, capabilities, request.videoBillingConfiguration());
                    ImageBillingConfiguration imageBillingConfiguration = normalizeImageBillingConfiguration(
                            request.modelType(), request.imageBillingConfiguration());
                    TextBillingConfiguration textBillingConfiguration = normalizeTextBillingConfiguration(
                            request.modelType(), request.textBillingConfiguration());
                    record.setCapabilities(JSON.toJSONString(capabilities));
                    AudioInputSupport.validateCapability(request.modelType(), capabilities);
                    record.setDefaultModel(false);
                    record.setEnabled(request.enabled() == null || request.enabled());
                    record.setSortOrder(request.sortOrder() == null ? 0 : request.sortOrder());
                    record.setCreditCost(("video".equals(request.modelType()) || "text".equals(request.modelType()))
                            ? BigDecimal.ZERO : request.creditCost() == null ? BigDecimal.ZERO : request.creditCost());
                    record.setCreditUnit(videoBillingConfiguration != null
                            ? videoBillingConfiguration.billingUnit()
                            : (imageBillingConfiguration != null && imageBillingConfiguration.isTokenBilling()
                                    ? CREDIT_UNIT_TOKEN
                                    : normalizeCreditUnit(request.modelType(), request.creditUnit())));
                    record.setThinkingEnabled(thinkingEnabled(request.thinkingEnabled()));
                    record.setReasoningEffort(reasoningEffort(request.reasoningEffort()));
                    record.setRequestConcurrency(normalizeRequestConcurrency(request.requestConcurrency()));
                    record.setConvertImageSizeToPixels("image".equals(request.modelType()) && Boolean.TRUE.equals(request.convertImageSizeToPixels()));
                    record.setEvolinkQualityAsResolution("image".equals(request.modelType()) && Boolean.TRUE.equals(request.evolinkQualityAsResolution()));
                    record.setImageSizeMappings("image".equals(request.modelType())
                            ? JSON.toJSONString(AiImageSizeSupport.normalizeMappings(request.imageSizeMappings())) : null);
                    JSONObject customBodyParameters = request.customBodyParameters() == null
                            ? normalizeCustomBodyParameters(record.getCustomBodyParameters())
                            : normalizeCustomBodyParameters(request.customBodyParameters());
                    record.setCustomBodyParameters(JSON.toJSONString(customBodyParameters));
                    record.setVideoBillingConfiguration(videoBillingConfiguration == null ? null : JSON.toJSONString(videoBillingConfiguration));
                    record.setImageBillingConfiguration(imageBillingConfiguration == null ? null : JSON.toJSONString(imageBillingConfiguration));
                    record.setTextBillingConfiguration(textBillingConfiguration == null ? null : JSON.toJSONString(textBillingConfiguration));
                    record.setIsCustomModel(isCustomModel);
                    record.setCustomModelConfig(JSON.toJSONString(normalizeCustomModelConfig(request.modelType(), isCustomModel, capabilities, request.customModelConfig())));
                    record.setDisplayName(normalizeDisplayName(request.displayName(), request.modelName()));
                    record.setModelIcon(normalizeModelIcon(request.modelIcon()));
                    record.setDescription(normalizeModelDescription(request.description()));
                    boolean isOfficialChannel = "nana".equalsIgnoreCase(channel.getApiFormat());
                    boolean followOfficialSync = request.followOfficialSync() != null
                            ? Boolean.TRUE.equals(request.followOfficialSync())
                            : isOfficialChannel;
                    record.setFollowOfficialSync(followOfficialSync);
                    record.setOfficialSyncStatus(followOfficialSync ? "synced" : "manual");
                    record.setOfficialSyncedAt(followOfficialSync ? java.time.OffsetDateTime.now() : null);
                    // 官方渠道新增模型若前端未传有效价目（含空 modePrices / 空分辨率价 / 全零 Token 价）且本地已有快照，兜底按快照补全完整参数与价格。
                    boolean missingPricing = switch (request.modelType()) {
                        case "video" -> videoBillingConfiguration == null
                                || videoBillingConfiguration.modePrices() == null
                                || videoBillingConfiguration.modePrices().isEmpty();
                        case "image" -> (record.getCreditCost() == null || record.getCreditCost().compareTo(BigDecimal.ZERO) <= 0)
                                && (imageBillingConfiguration == null
                                || ((imageBillingConfiguration.resolutionPrices() == null || imageBillingConfiguration.resolutionPrices().isEmpty())
                                && !imageBillingConfiguration.isTokenBilling()));
                        case "text" -> textBillingConfiguration == null || !textBillingConfiguration.hasPositiveRate();
                        default -> false;
                    };
                    if (isOfficialChannel && followOfficialSync && missingPricing
                            && StringUtils.hasText(channel.getCatalogSnapshot())) {
                        com.novanovastudio.dto.NanaCatalogDtos.CatalogResponse catalog = NanaCatalogSyncService.parseSnapshot(channel.getCatalogSnapshot());
                        if (catalog != null && catalog.data() != null) {
                            catalog.data().stream()
                                    .filter(item -> item != null && request.modelName().equals(item.id()))
                                    .findFirst()
                                    .ifPresent(item -> NanaCatalogSyncService.applyCatalogItemToRecord(
                                            record, item, NanaCatalogSyncService.pricingRuleOf(channel), true));
                        }
                    }
                    Mono<Void> release = capabilities.contains(VideoGenerationMode.DEEP_MOTION_CAPTURE)
                            ? repository.releasePreviousMotionCaptureModel(record.getModelConfigId()) : Mono.empty();
                    return release.then(repository.createPlatformAiModelConfig(record))
                            .onErrorMap(DuplicateKeyException.class, exception -> {
                                // 数据库约束仍负责并发保护，只把同渠道同类型同名模型冲突转换为业务提示。
                                if (exception.getMessage() == null || !exception.getMessage().contains("uk_platform_ai_model_configs_model")) {
                                    return exception;
                                }
                                log.error("模型配置重复: 渠道={}, 模型={}, 类型={}", request.channelId(), request.modelName(), request.modelType(), exception);
                                return new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.modelOfChannelAlreadyExistsReloadAndEditIt", channel.getName(), request.modelName(), request.modelType()));
                            })
                            .thenReturn(modelConfigDto(record));
                })));
    }

    /** 修改全站模型配置。 */
    @Transactional
    public Mono<PersistenceDtos.ModelConfig> updateModelConfig(PersistenceDtos.UpdateModelConfigRequest request) {
        validateModelType(request.modelType());
        return requireResourceOwner("model", request.id()).then(Mono.defer(() -> repository.getPlatformAiModelConfig(request.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.modelConfigurationNotFound"))))
                .flatMap(record -> {
                    // 默认模型关闭后该类型会从用户下拉中整体消失，必须先切换默认模型。
                    boolean enabled = request.enabled() == null ? Boolean.TRUE.equals(record.getEnabled()) : request.enabled();
                    if (!enabled && Boolean.TRUE.equals(record.getDefaultModel())) {
                        return Mono.<PersistenceDtos.ModelConfig>error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.defaultModelCannotBeDisabled")));
                    }
                    List<String> capabilities = normalizeModelCapabilities(request.modelType(), request.capabilities());
                    boolean isCustomModel = Boolean.TRUE.equals(request.isCustomModel());
                    VideoBillingConfiguration existingVideoBillingConfiguration = parseVideoBillingConfiguration(record.getVideoBillingConfiguration());
                    // 视频模型省略配置时沿用旧值；切换为非视频模型时清空旧值，但显式传入仍必须拒绝。
                    VideoBillingConfiguration requestedVideoBillingConfiguration = "video".equals(request.modelType())
                            ? request.videoBillingConfiguration() == null ? existingVideoBillingConfiguration : request.videoBillingConfiguration()
                            : request.videoBillingConfiguration();
                    VideoBillingConfiguration videoBillingConfiguration = normalizeVideoBillingConfiguration(
                            request.modelType(), isCustomModel, capabilities, requestedVideoBillingConfiguration);
                    // 图片价目表以请求为准，null 表示清空；前端保存时始终携带该字段。
                    ImageBillingConfiguration imageBillingConfiguration = normalizeImageBillingConfiguration(
                            request.modelType(), request.imageBillingConfiguration());
                    TextBillingConfiguration textBillingConfiguration = normalizeTextBillingConfiguration(
                            request.modelType(), request.textBillingConfiguration());
                    AudioInputSupport.validateCapability(request.modelType(), capabilities);
                    record.setModelType(request.modelType());
                    record.setCapabilities(JSON.toJSONString(capabilities));
                    record.setSortOrder(request.sortOrder() == null ? 0 : request.sortOrder());
                    record.setEnabled(enabled);
                    record.setCreditCost(("video".equals(request.modelType()) || "text".equals(request.modelType()))
                            ? BigDecimal.ZERO : request.creditCost() == null ? BigDecimal.ZERO : request.creditCost());
                    record.setCreditUnit(videoBillingConfiguration != null
                            ? videoBillingConfiguration.billingUnit()
                            : (imageBillingConfiguration != null && imageBillingConfiguration.isTokenBilling()
                                    ? CREDIT_UNIT_TOKEN
                                    : normalizeCreditUnit(request.modelType(), request.creditUnit())));
                    record.setThinkingEnabled(thinkingEnabled(request.thinkingEnabled()));
                    record.setReasoningEffort(reasoningEffort(request.reasoningEffort()));
                    record.setRequestConcurrency(normalizeRequestConcurrency(
                            request.requestConcurrency() == null ? record.getRequestConcurrency() : request.requestConcurrency()));
                    record.setConvertImageSizeToPixels("image".equals(request.modelType()) && Boolean.TRUE.equals(request.convertImageSizeToPixels()));
                    record.setEvolinkQualityAsResolution("image".equals(request.modelType()) && Boolean.TRUE.equals(request.evolinkQualityAsResolution()));
                    record.setImageSizeMappings("image".equals(request.modelType())
                            ? JSON.toJSONString(AiImageSizeSupport.normalizeMappings(request.imageSizeMappings())) : null);
                    JSONObject customBodyParameters = request.customBodyParameters() == null
                            ? normalizeCustomBodyParameters(record.getCustomBodyParameters())
                            : normalizeCustomBodyParameters(request.customBodyParameters());
                    record.setCustomBodyParameters(JSON.toJSONString(customBodyParameters));
                    record.setVideoBillingConfiguration(videoBillingConfiguration == null ? null : JSON.toJSONString(videoBillingConfiguration));
                    record.setImageBillingConfiguration(imageBillingConfiguration == null ? null : JSON.toJSONString(imageBillingConfiguration));
                    record.setTextBillingConfiguration(textBillingConfiguration == null ? null : JSON.toJSONString(textBillingConfiguration));
                    record.setIsCustomModel(isCustomModel);
                    record.setCustomModelConfig(JSON.toJSONString(normalizeCustomModelConfig(request.modelType(), isCustomModel, capabilities, request.customModelConfig())));
                    record.setDisplayName(normalizeDisplayName(request.displayName(), record.getModelName()));
                    record.setModelIcon(normalizeModelIcon(request.modelIcon()));
                    record.setDescription(normalizeModelDescription(request.description()));
                    if (request.followOfficialSync() != null) {
                        record.setFollowOfficialSync(request.followOfficialSync());
                        if (!request.followOfficialSync()) {
                            record.setOfficialSyncStatus("manual");
                        } else if ("manual".equals(record.getOfficialSyncStatus())) {
                            record.setOfficialSyncStatus("synced");
                        }
                    }
                    PersistenceDtos.ModelConfig modelConfig = modelConfigDto(record);
                    Mono<Void> release = capabilities.contains(VideoGenerationMode.DEEP_MOTION_CAPTURE)
                            ? repository.releasePreviousMotionCaptureModel(record.getModelConfigId()) : Mono.empty();
                    return release.then(repository.updatePlatformAiModelConfig(record))
                            .then(isModelQueueType(modelConfig.modelType())
                                    ? modelTaskExecutionDispatcher.refresh(record.getModelConfigId())
                                    : Mono.empty())
                            .thenReturn(modelConfig);
                })));
    }

    /** 删除全站模型配置。 */
    public Mono<Void> deleteModelConfig(String id) {
        return requireResourceOwner("model", id).then(Mono.defer(() -> aiTaskRepository.existsExecutableTasksByModelConfig(id)
                .flatMap(hasExecutableTasks -> Boolean.TRUE.equals(hasExecutableTasks)
                        ? Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.modelHasQueuedOrRunningTasksCannotDelete")))
                        : repository.deletePlatformAiModelConfig(id).then())));
    }

    /** 设置全站类型默认模型。 */
    @Transactional
    public Mono<Void> setDefaultModel(PersistenceDtos.SetDefaultModelRequest request) {
        return TeamScope.current().flatMap(scope -> {
            if (scope.teamId() > 0) return teamRepository.findResource("model", request.id()).switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "模型未获授权"))).flatMap(resource -> teamRepository.savePreference(scope.teamId(), new com.novanovastudio.dto.TeamDtos.ResourcePreferenceRequest("model", request.id(), true, true), resource.getString("modelType")));
        validateModelType(request.modelType());
        return repository.getPlatformAiModelConfig(request.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.modelConfigurationNotFound"))))
                .flatMap(record -> {
                    if (!request.modelType().equals(record.getModelType())) {
                        return Mono.<Void>error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.defaultModelTypeDoesNotMatchConfiguration")));
                    }
                    // 关闭的模型不会被用户看到，不能设为默认模型。
                    if (Boolean.FALSE.equals(record.getEnabled())) {
                        return Mono.<Void>error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.enableModelBeforeSettingDefault")));
                    }
                    return repository.setDefaultPlatformAiModel(request.modelType(), request.id());
                });
        });
    }

    /** 构建渠道记录。 */
    private PersistenceRecords.UserAiChannelRecord channelRecord(
            String channelId,
            PersistenceDtos.ChannelMutationRequest request,
            String encryptedApiKey,
            PersistenceRecords.UserAiChannelRecord existing) {
        PersistenceRecords.UserAiChannelRecord record = new PersistenceRecords.UserAiChannelRecord();
        record.setChannelId(channelId); record.setName(request.name().trim());
        record.setBaseUrl(firstNonEmpty(request.baseUrl())); record.setApiKeyEncrypted(encryptedApiKey);
        record.setApiFormat(firstNonEmpty(request.apiFormat(), "openai"));
        record.setModels(JSON.toJSONString(request.models() == null ? List.of() : request.models()));
        record.setModelGroups(JSON.toJSONString(normalizeModelGroups(request.modelGroups())));
        record.setSortOrder(request.sortOrder() == null ? 0 : request.sortOrder()); record.setStatus(1);
        record.setCreditsPerYuan(request.creditsPerYuan() != null
                ? request.creditsPerYuan()
                : (existing != null && existing.getCreditsPerYuan() != null
                        ? existing.getCreditsPerYuan() : NanaCatalogSyncService.DEFAULT_CREDITS_PER_YUAN));
        record.setPriceMultiplier(request.priceMultiplier() != null
                ? request.priceMultiplier()
                : (existing != null && existing.getPriceMultiplier() != null
                        ? existing.getPriceMultiplier() : NanaCatalogSyncService.DEFAULT_PRICE_MULTIPLIER));
        String roundingMode = StringUtils.hasText(request.priceRoundingMode())
                ? request.priceRoundingMode().trim().toLowerCase(java.util.Locale.ROOT)
                : (existing != null && StringUtils.hasText(existing.getPriceRoundingMode())
                        ? existing.getPriceRoundingMode() : NanaCatalogSyncService.DEFAULT_ROUNDING_MODE);
        if (!java.util.Set.of("ceil", "round", "none").contains(roundingMode)) {
            roundingMode = NanaCatalogSyncService.DEFAULT_ROUNDING_MODE;
        }
        record.setPriceRoundingMode(roundingMode);
        int roundingScale = request.priceRoundingScale() != null
                ? request.priceRoundingScale()
                : (existing != null && existing.getPriceRoundingScale() != null
                        ? existing.getPriceRoundingScale() : NanaCatalogSyncService.DEFAULT_ROUNDING_SCALE);
        record.setPriceRoundingScale(Math.max(0, Math.min(6, roundingScale)));
        record.setAutoSyncEnabled(request.autoSyncEnabled() != null
                ? request.autoSyncEnabled()
                : (existing == null || existing.getAutoSyncEnabled() == null || Boolean.TRUE.equals(existing.getAutoSyncEnabled())));
        int syncInterval = request.syncIntervalMinutes() != null
                ? request.syncIntervalMinutes()
                : (existing != null && existing.getSyncIntervalMinutes() != null
                        ? existing.getSyncIntervalMinutes() : NanaCatalogSyncService.DEFAULT_SYNC_INTERVAL_MINUTES);
        record.setSyncIntervalMinutes(Math.max(1, syncInterval));
        record.setEvolinkCostSettlementEnabled(request.evolinkCostSettlementEnabled() != null
                ? request.evolinkCostSettlementEnabled()
                : (existing != null && Boolean.TRUE.equals(existing.getEvolinkCostSettlementEnabled())));
        if (StringUtils.hasText(request.catalogSnapshot())) {
            record.setCatalogSnapshot(request.catalogSnapshot());
            record.setCatalogVersion(firstNonEmpty(request.catalogVersion(), existing == null ? null : existing.getCatalogVersion()));
            record.setPendingCatalogVersion(null);
            record.setLastSyncedAt(java.time.OffsetDateTime.now());
            record.setLastSyncStatus("success");
            record.setLastSyncError(null);
        } else if (existing != null) {
            record.setCatalogSnapshot(existing.getCatalogSnapshot());
            record.setCatalogVersion(existing.getCatalogVersion());
            record.setPendingCatalogVersion(existing.getPendingCatalogVersion());
            record.setLastSyncedAt(existing.getLastSyncedAt());
            boolean connectionChanged = !java.util.Objects.equals(existing.getBaseUrl(), record.getBaseUrl())
                    || !java.util.Objects.equals(existing.getApiKeyEncrypted(), record.getApiKeyEncrypted());
            if (connectionChanged && "failed".equalsIgnoreCase(existing.getLastSyncStatus())) {
                // 管理员更新连接地址或密钥后清除失败退避状态，让下一轮调度立即恢复同步。
                record.setLastSyncStatus("idle");
                record.setLastSyncError(null);
            } else {
                record.setLastSyncStatus(existing.getLastSyncStatus() == null ? "idle" : existing.getLastSyncStatus());
                record.setLastSyncError(existing.getLastSyncError());
            }
        } else {
            record.setLastSyncStatus("idle");
        }
        return record;
    }

    /** 构建渠道响应。 */
    private AiTaskDtos.AiChannelConfig channelDto(PersistenceRecords.UserAiChannelRecord record, String apiKey) {
        return new AiTaskDtos.AiChannelConfig(
                record.getChannelId(), record.getName(), record.getBaseUrl(), apiKey,
                record.getApiFormat(), parseStringList(record.getModels()), parseModelGroups(record.getModelGroups()),
                record.getCreditsPerYuan() == null ? NanaCatalogSyncService.DEFAULT_CREDITS_PER_YUAN : record.getCreditsPerYuan(),
                record.getPriceMultiplier() == null ? NanaCatalogSyncService.DEFAULT_PRICE_MULTIPLIER : record.getPriceMultiplier(),
                StringUtils.hasText(record.getPriceRoundingMode()) ? record.getPriceRoundingMode() : NanaCatalogSyncService.DEFAULT_ROUNDING_MODE,
                record.getPriceRoundingScale() == null ? NanaCatalogSyncService.DEFAULT_ROUNDING_SCALE : record.getPriceRoundingScale(),
                record.getAutoSyncEnabled() == null || Boolean.TRUE.equals(record.getAutoSyncEnabled()),
                record.getSyncIntervalMinutes() == null ? NanaCatalogSyncService.DEFAULT_SYNC_INTERVAL_MINUTES : record.getSyncIntervalMinutes(),
                record.getCatalogVersion(),
                record.getPendingCatalogVersion(),
                record.getCatalogSnapshot(),
                record.getLastSyncedAt() == null ? null : record.getLastSyncedAt().toString(),
                record.getLastSyncStatus() == null ? "idle" : record.getLastSyncStatus(),
                record.getLastSyncError(),
                Boolean.TRUE.equals(record.getEvolinkCostSettlementEnabled()));
    }

    /**
     * 规范化模型分组映射，过滤空模型名与空分组项。
     *
     * @param source Map<String, List<String>> 原始模型分组映射
     * @return Map<String, List<String>> 规范化后的模型分组映射
     */
    private static Map<String, List<String>> normalizeModelGroups(Map<String, List<String>> source) {
        if (source == null || source.isEmpty()) {
            return Map.of();
        }
        Map<String, List<String>> normalized = new LinkedHashMap<>();
        for (Map.Entry<String, List<String>> entry : source.entrySet()) {
            if (!StringUtils.hasText(entry.getKey()) || entry.getValue() == null) {
                continue;
            }
            List<String> groups = entry.getValue().stream()
                    .filter(StringUtils::hasText)
                    .map(String::trim)
                    .distinct()
                    .toList();
            if (!groups.isEmpty()) {
                normalized.put(entry.getKey().trim(), groups);
            }
        }
        return normalized;
    }

    /**
     * 解析数据库保存的模型分组映射JSON。
     *
     * @param json String 模型分组映射JSON文本
     * @return Map<String, List<String>> 模型分组映射
     */
    private static Map<String, List<String>> parseModelGroups(String json) {
        if (!StringUtils.hasText(json)) {
            return Map.of();
        }
        try {
            JSONObject object = JSON.parseObject(json);
            if (object == null || object.isEmpty()) {
                return Map.of();
            }
            Map<String, List<String>> result = new LinkedHashMap<>();
            for (String key : object.keySet()) {
                if (!StringUtils.hasText(key)) {
                    continue;
                }
                JSONArray array = object.getJSONArray(key);
                if (array == null || array.isEmpty()) {
                    continue;
                }
                List<String> groups = new ArrayList<>();
                for (int index = 0; index < array.size(); index++) {
                    String value = array.getString(index);
                    if (StringUtils.hasText(value)) {
                        String trimmed = value.trim();
                        if (!groups.contains(trimmed)) {
                            groups.add(trimmed);
                        }
                    }
                }
                if (!groups.isEmpty()) {
                    result.put(key.trim(), groups);
                }
            }
            return result;
        } catch (Exception exception) {
            return Map.of();
        }
    }

    /** 构建模型配置响应。 */
    private PersistenceDtos.ModelConfig modelConfigDto(PersistenceRecords.UserAiModelConfigRecord record) {
        return modelConfigDto(record, null);
    }

    /**
     * 组装携带调用成功率统计的模型配置响应。
     *
     * @param record UserAiModelConfigRecord 模型配置持久化记录
     * @param successRateStats ModelSuccessRateStats 最近窗口成功率统计，无调用记录时为null
     * @return PersistenceDtos.ModelConfig 模型配置响应
     */
    private PersistenceDtos.ModelConfig modelConfigDto(
            PersistenceRecords.UserAiModelConfigRecord record,
            com.novanovastudio.dto.ModelStatsDtos.ModelSuccessRateStats successRateStats) {
        return new PersistenceDtos.ModelConfig(record.getModelConfigId(), record.getChannelId(), record.getModelName(), record.getModelType(),
                parseStringList(record.getCapabilities()), Boolean.TRUE.equals(record.getDefaultModel()), record.getSortOrder(), record.getCreditCost(),
                thinkingEnabled(record.getThinkingEnabled()), reasoningEffort(record.getReasoningEffort()),
                normalizeCreditUnit(record.getModelType(), record.getCreditUnit()), normalizeRequestConcurrency(record.getRequestConcurrency()),
                normalizeCustomBodyParameters(record.getCustomBodyParameters()),
                parseVideoBillingConfiguration(record.getVideoBillingConfiguration()),
                record.getDisplayName(),
                record.getModelIcon(),
                Boolean.TRUE.equals(record.getIsCustomModel()),
                parseCustomModelConfig(record.getCustomModelConfig()), record.getTeamId(),
                "image".equals(record.getModelType()) && Boolean.TRUE.equals(record.getConvertImageSizeToPixels()),
                "image".equals(record.getModelType()) ? AiImageSizeSupport.normalizeMappings(
                        record.getImageSizeMappings() == null ? null : JSON.parseObject(record.getImageSizeMappings(),
                                new TypeReference<Map<String, Map<String, String>>>() {})) : null,
                parseImageBillingConfiguration(record.getImageBillingConfiguration()),
                record.getEnabled() == null || Boolean.TRUE.equals(record.getEnabled()),
                record.getDescription(),
                successRateStats,
                "text".equals(record.getModelType()) ? parseTextBillingConfiguration(record.getTextBillingConfiguration()) : null,
                Boolean.TRUE.equals(record.getFollowOfficialSync()),
                StringUtils.hasText(record.getOfficialSyncStatus()) ? record.getOfficialSyncStatus() : "manual",
                record.getOfficialSyncedAt() == null ? null : record.getOfficialSyncedAt().toString(),
                "image".equals(record.getModelType()) && Boolean.TRUE.equals(record.getEvolinkQualityAsResolution()));
    }

    /**
     * 规范化模型展示名称，空白或与真实模型名相同时返回null，展示时回退真实模型名。
     *
     * @param displayName String 请求展示名称
     * @param modelName String 真实模型名称
     * @return String 规范化展示名称，可为null
     */
    private String normalizeDisplayName(String displayName, String modelName) {
        if (displayName == null || displayName.isBlank()) {
            return null;
        }
        String trimmed = displayName.trim();
        return trimmed.equals(modelName) ? null : trimmed;
    }

    /**
     * 规范化模型展示图标标识，空白返回null，展示时回退自动匹配。
     *
     * @param modelIcon String 请求展示图标标识
     * @return String 规范化展示图标标识，可为null
     */
    private String normalizeModelIcon(String modelIcon) {
        if (modelIcon == null || modelIcon.isBlank()) {
            return null;
        }
        return modelIcon.trim();
    }

    /**
     * 规范化模型说明，空白返回 null，超过 500 字符抛出参数异常。
     *
     * @param description String 请求模型说明
     * @return String 规范化后的模型说明，可为 null
     */
    private String normalizeModelDescription(String description) {
        if (description == null || description.isBlank()) {
            return null;
        }
        String trimmed = description.trim();
        if (trimmed.length() > 500) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.modelDescriptionMustNotExceed500Characters"));
        }
        return trimmed;
    }

    /**
     * 规范化视频模型的模式分辨率分档计费配置。
     *
     * @param modelType String 模型类型
     * @param isCustomModel boolean 是否按模式配置视频时长
     * @param capabilities List<String> 已配置模型能力
     * @param configuration VideoBillingConfiguration 请求计费配置
     * @return VideoBillingConfiguration 规范化结果，非视频模型或未配置时返回null
     */
    private VideoBillingConfiguration normalizeVideoBillingConfiguration(String modelType, boolean isCustomModel, List<String> capabilities,
                                                                          VideoBillingConfiguration configuration) {
        if (!"video".equals(modelType)) {
            if (configuration != null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlyVideoModelsSupportTierPricing"));
            }
            return null;
        }
        boolean motionCapture = capabilities.contains(VideoGenerationMode.DEEP_MOTION_CAPTURE);
        if (motionCapture && (configuration == null
                || !(CREDIT_UNIT_GENERATION.equals(configuration.motionCaptureBillingUnit()) || CREDIT_UNIT_SECOND.equals(configuration.motionCaptureBillingUnit()))
                || !configuration.hasPrice(VideoGenerationMode.DEEP_MOTION_CAPTURE, VideoResolution.AUTO, true))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.motionCaptureConfiguration"));
        }
        if (configuration == null) return null;
        if (!StringUtils.hasText(configuration.billingUnit())) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoModelMustSelectPerRunOrPerSecondBilling"));
        }
        String billingUnit = configuration.billingUnit().trim();
        if (!Set.of(CREDIT_UNIT_GENERATION, CREDIT_UNIT_SECOND, CREDIT_UNIT_TOKEN).contains(billingUnit)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoBillingMustBePerRunOrPerSecond"));
        }
        Integer minimumDurationSeconds = configuration.minimumDurationSeconds();
        Integer maximumDurationSeconds = configuration.maximumDurationSeconds();
        if (!isCustomModel) {
            if (minimumDurationSeconds == null || minimumDurationSeconds < 1) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.minimumVideoDurationMustBePositiveIntegerSeconds"));
            }
            if (maximumDurationSeconds == null) {
                maximumDurationSeconds = VideoBillingConfiguration.DEFAULT_MAXIMUM_DURATION_SECONDS;
            }
            if (maximumDurationSeconds != VideoBillingConfiguration.UNLIMITED_MAXIMUM_DURATION_SECONDS) {
                if (maximumDurationSeconds < 1) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.maximumVideoDurationMustBePositiveIntegerSeconds"));
                }
                if (maximumDurationSeconds < minimumDurationSeconds) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.maximumVideoDurationMustNotBeLessThanMinimum"));
                }
            }
        }
        Map<String, Map<String, BigDecimal>> inputPrices = configuration.modePrices() == null ? Map.of() : configuration.modePrices();
        if (inputPrices.keySet().stream().anyMatch(mode -> !VideoGenerationMode.isSupported(mode))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoPriceTableContainsAnUnsupportedMode"));
        }
        Map<String, Map<String, BigDecimal>> normalizedPrices = new LinkedHashMap<>();
        for (String mode : List.of(VideoGenerationMode.TEXT_TO_VIDEO, VideoGenerationMode.IMAGE_TO_VIDEO,
                VideoGenerationMode.REFERENCE_TO_VIDEO, VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO,
                VideoGenerationMode.VIDEO_UPSCALE, VideoGenerationMode.DEEP_MOTION_CAPTURE)) {
            Map<String, BigDecimal> prices = inputPrices.get(mode);
            Map<String, BigDecimal> normalizedModePrices = new LinkedHashMap<>();
            if (prices != null) {
                if (!prices.isEmpty() && !capabilities.contains(mode)) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlySelectedModesMayHavePrices"));
                }
                for (Map.Entry<String, BigDecimal> entry : prices.entrySet()) {
                    if (!VideoResolution.isSupported(entry.getKey())) {
                        throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoPriceTableContainsAnUnsupportedResolution"));
                    }
                    if (entry.getValue() == null || entry.getValue().signum() < 0) {
                        throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoResolutionPriceMustBeANonnegativeInteger"));
                    }
                    normalizedModePrices.put(entry.getKey(), entry.getValue());
                }
            }
            normalizedPrices.put(mode, Map.copyOf(normalizedModePrices));
        }
        Map<String, BigDecimal> normalizedReferenceVideoInputPrices = new LinkedHashMap<>();
        Map<String, BigDecimal> inputReferenceVideoPrices = configuration.referenceVideoInputPrices();
        if (inputReferenceVideoPrices != null && !inputReferenceVideoPrices.isEmpty()) {
            if (!capabilities.contains(VideoGenerationMode.REFERENCE_TO_VIDEO)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlySelectedModesMayHavePrices"));
            }
            for (Map.Entry<String, BigDecimal> entry : inputReferenceVideoPrices.entrySet()) {
                if (!VideoResolution.isSupported(entry.getKey())) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoPriceTableContainsAnUnsupportedResolution"));
                }
                if (entry.getValue() == null || entry.getValue().signum() < 0) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoResolutionPriceMustBeANonnegativeInteger"));
                }
                normalizedReferenceVideoInputPrices.put(entry.getKey(), entry.getValue());
            }
        }
        for (Integer count : Arrays.asList(configuration.maximumReferenceImageCount(), configuration.maximumReferenceVideoCount(),
                configuration.maximumReferenceAudioCount())) {
            if (count != null && count < 0) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "参考素材数量上限不能小于 0");
            }
        }
        String videoProtocol = null;
        if (StringUtils.hasText(configuration.videoProtocol())) {
            videoProtocol = configuration.videoProtocol().trim().toLowerCase(Locale.ROOT);
            if (!VideoBillingConfiguration.SUPPORTED_VIDEO_PROTOCOLS.contains(videoProtocol)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的视频请求协议");
            }
        }
        if (configuration.minimumPreChargeCredits() != null && configuration.minimumPreChargeCredits().signum() < 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "最低预扣积分不能小于 0");
        }
        return new VideoBillingConfiguration(billingUnit, minimumDurationSeconds, maximumDurationSeconds,
                Map.copyOf(normalizedPrices), Map.copyOf(normalizedReferenceVideoInputPrices),
                configuration.maximumReferenceImageCount(), configuration.maximumReferenceVideoCount(),
                configuration.maximumReferenceAudioCount(), videoProtocol, configuration.minimumPreChargeCredits(),
                motionCapture ? configuration.motionCaptureBillingUnit() : null);
    }

    /**
     * 规范化模型细能力，并限制视频模型只能声明明确的视频生成模式。
     *
     * @param modelType String 模型类型
     * @param capabilities List<String> 原始细能力列表
     * @return List<String> 去重后的细能力列表
     */
    private List<String> normalizeModelCapabilities(String modelType, List<String> capabilities) {
        List<String> normalized = capabilities == null ? List.of() : capabilities.stream()
                .filter(StringUtils::hasText)
                .map(String::trim)
                .distinct()
                .toList();
        if (!"video".equals(modelType)) {
            return normalized;
        }
        if (normalized.stream().anyMatch(capability -> !VideoGenerationMode.isSupported(capability) && !AudioInputSupport.CAPABILITY.equals(capability))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoCapabilitiesContainAnUnsupportedMode"));
        }
        return normalized;
    }

    /**
     * 解析数据库保存的视频分档计费配置。
     *
     * @param value String JSON配置文本
     * @return VideoBillingConfiguration 解析后的配置，未配置时返回null
     */
    private VideoBillingConfiguration parseVideoBillingConfiguration(String value) {
        if (!StringUtils.hasText(value) || "null".equals(value.trim())) return null;
        try {
            return JSON.parseObject(value, VideoBillingConfiguration.class);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidVideoTierPricingFormat"));
        }
    }

    /**
     * 规范化图片模型的1K、2K、4K、8K分辨率价目表。
     *
     * @param modelType String 模型类型
     * @param configuration ImageBillingConfiguration 请求价目表
     * @return ImageBillingConfiguration 规范化结果，非图片模型或未配置时返回null
     */
    private ImageBillingConfiguration normalizeImageBillingConfiguration(String modelType, ImageBillingConfiguration configuration) {
        if (!"image".equals(modelType)) {
            if (configuration != null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlyImageModelsSupportResolutionPricing"));
            }
            return null;
        }
        if (configuration == null) {
            return null;
        }
        String billingUnit = configuration.effectiveBillingUnit();
        if (!Set.of(CREDIT_UNIT_GENERATION, CREDIT_UNIT_TOKEN).contains(billingUnit)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "图片计费方式仅支持按次或按 Token");
        }
        Map<String, BigDecimal> prices = new LinkedHashMap<>();
        if (configuration.resolutionPrices() != null) {
            for (Map.Entry<String, BigDecimal> entry : configuration.resolutionPrices().entrySet()) {
                String resolution = entry.getKey() == null ? "" : entry.getKey().trim().toUpperCase(Locale.ROOT);
                if (!AiImageSizeSupport.RESOLUTIONS.contains(resolution)) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imagePriceTableContainsAnUnsupportedResolution"));
                }
                if (entry.getValue() == null || entry.getValue().signum() < 0) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.imageResolutionPriceMustBeANonnegativeNumber"));
                }
                prices.put(resolution, entry.getValue());
            }
        }
        for (BigDecimal amount : Arrays.asList(
                configuration.inputCreditsPerMillion(),
                configuration.imageInputCreditsPerMillion(),
                configuration.outputCreditsPerMillion(),
                configuration.minimumPreChargeCredits())) {
            if (amount != null && amount.signum() < 0) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "Token 单价和最低预扣积分不能小于 0");
            }
        }
        boolean isTokenBilling = CREDIT_UNIT_TOKEN.equals(billingUnit);
        if (!isTokenBilling && prices.isEmpty()) {
            return null;
        }
        return new ImageBillingConfiguration(
                Map.copyOf(prices),
                billingUnit,
                isTokenBilling ? configuration.effectiveInputCreditsPerMillion() : null,
                isTokenBilling ? configuration.imageInputCreditsPerMillion() : null,
                isTokenBilling ? configuration.effectiveOutputCreditsPerMillion() : null,
                isTokenBilling ? configuration.minimumPreChargeCredits() : null);
    }

    /**
     * 解析数据库保存的图片分辨率价目表。
     *
     * @param value String JSON配置文本
     * @return ImageBillingConfiguration 解析后的配置，未配置时返回null
     */
    private ImageBillingConfiguration parseImageBillingConfiguration(String value) {
        if (!StringUtils.hasText(value) || "null".equals(value.trim())) return null;
        try {
            return JSON.parseObject(value, ImageBillingConfiguration.class);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidImageResolutionPricingFormat"));
        }
    }

    /**
     * 规范化文本模型按 Token 计费与故事知识库切批容量配置。
     *
     * @param modelType String 模型类型
     * @param configuration TextBillingConfiguration 请求配置
     * @return TextBillingConfiguration 规范化结果，非文本模型返回 null
     */
    private TextBillingConfiguration normalizeTextBillingConfiguration(String modelType, TextBillingConfiguration configuration) {
        if (!"text".equals(modelType)) {
            if (configuration != null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "只有文本模型支持配置按Token计费规则");
            }
            return null;
        }
        if (configuration == null) {
            return TextBillingConfiguration.zero();
        }
        BigDecimal inputRate = normalizeTokenCreditRate(configuration.inputCreditsPerMillion(), "输入Token单价");
        BigDecimal outputRate = normalizeTokenCreditRate(configuration.outputCreditsPerMillion(), "输出Token单价");
        BigDecimal cachedRate = configuration.cachedInputCreditsPerMillion() == null
                ? null : normalizeTokenCreditRate(configuration.cachedInputCreditsPerMillion(), "缓存命中输入Token单价");
        BigDecimal cacheWriteRate = configuration.cacheWriteCreditsPerMillion() == null
                ? null : normalizeTokenCreditRate(configuration.cacheWriteCreditsPerMillion(), "缓存写入Token单价");
        StoryBibleDtos.QuickConfiguration capacity = configuration.storyBibleCapacity() == null
                ? null : StoryBibleSupport.validateQuickConfiguration(configuration.storyBibleCapacity());
        TextBillingConfiguration.OffPeakPricing offPeakPricing =
                normalizeOffPeakPricing(configuration.offPeakPricing());
        Integer maxContextWindowTokens = normalizeMaxContextWindowTokens(configuration.maxContextWindowTokens());
        List<TextBillingConfiguration.InputLengthTier> inputLengthTiers = normalizeInputLengthTiers(
                configuration.inputLengthTiers(),
                maxContextWindowTokens,
                offPeakPricing != null && offPeakPricing.isEnabled());
        String textProtocol = normalizeTextProtocol(configuration.textProtocol());
        return new TextBillingConfiguration(
                inputRate,
                outputRate,
                cachedRate,
                cacheWriteRate,
                capacity,
                offPeakPricing,
                maxContextWindowTokens,
                inputLengthTiers,
                textProtocol);
    }

    /** 校验并规范化文本请求协议，为空时返回 null（运行时默认 chatCompletions）。 */
    private String normalizeTextProtocol(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        String trimmed = raw.trim();
        if (TextBillingConfiguration.TEXT_PROTOCOL_CHAT_COMPLETIONS.equalsIgnoreCase(trimmed)) {
            return TextBillingConfiguration.TEXT_PROTOCOL_CHAT_COMPLETIONS;
        }
        if (TextBillingConfiguration.TEXT_PROTOCOL_RESPONSES.equalsIgnoreCase(trimmed)) {
            return TextBillingConfiguration.TEXT_PROTOCOL_RESPONSES;
        }
        throw new BusinessException(ErrorCode.PARAM_INVALID, "文本请求协议只支持 chatCompletions 或 responses");
    }

    /** 校验文本模型最大上下文窗口 Token 数：可空，非空时必须在 [1_000, 100_000_000] 区间。 */
    private Integer normalizeMaxContextWindowTokens(Integer maxContextWindowTokens) {
        if (maxContextWindowTokens == null) {
            return null;
        }
        if (maxContextWindowTokens < 1_000 || maxContextWindowTokens > 100_000_000) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "最大上下文窗口必须在 1,000 至 100,000,000 Token 之间");
        }
        return maxContextWindowTokens;
    }

    /** 校验并按阈值升序规范化输入长度阶梯定价配置；为空时返回 null。 */
    private List<TextBillingConfiguration.InputLengthTier> normalizeInputLengthTiers(
            List<TextBillingConfiguration.InputLengthTier> raw,
            Integer maxContextWindowTokens,
            boolean offPeakEnabled) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        List<TextBillingConfiguration.InputLengthTier> normalized = new ArrayList<>(raw.size());
        Set<Integer> seenThresholds = new HashSet<>();
        for (int index = 0; index < raw.size(); index++) {
            TextBillingConfiguration.InputLengthTier tier = raw.get(index);
            if (tier == null || tier.minInputTokens() == null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "输入长度阶梯第 " + (index + 1) + " 档缺少输入阈值");
            }
            int threshold = tier.minInputTokens();
            if (threshold < 1_000) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "输入长度阶梯阈值不能小于 1,000 Token");
            }
            if (maxContextWindowTokens != null && threshold >= maxContextWindowTokens) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "输入长度阶梯阈值必须小于最大上下文窗口");
            }
            if (!seenThresholds.add(threshold)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "输入长度阶梯阈值不能重复");
            }
            String tierPrefix = "输入长度阶梯(>" + TextBillingConfiguration.formatTokenThreshold(threshold) + ")";
            BigDecimal inputRate = normalizeTokenCreditRate(tier.inputCreditsPerMillion(), tierPrefix + "输入Token单价");
            BigDecimal outputRate = normalizeTokenCreditRate(tier.outputCreditsPerMillion(), tierPrefix + "输出Token单价");
            BigDecimal cachedRate = tier.cachedInputCreditsPerMillion() == null
                    ? null : normalizeTokenCreditRate(tier.cachedInputCreditsPerMillion(), tierPrefix + "缓存命中输入Token单价");
            BigDecimal cacheWriteRate = tier.cacheWriteCreditsPerMillion() == null
                    ? null : normalizeTokenCreditRate(tier.cacheWriteCreditsPerMillion(), tierPrefix + "缓存写入Token单价");
            BigDecimal offPeakInputRate = offPeakEnabled && tier.offPeakInputCreditsPerMillion() != null
                    ? normalizeTokenCreditRate(tier.offPeakInputCreditsPerMillion(), tierPrefix + "空闲输入Token单价")
                    : null;
            BigDecimal offPeakOutputRate = offPeakEnabled && tier.offPeakOutputCreditsPerMillion() != null
                    ? normalizeTokenCreditRate(tier.offPeakOutputCreditsPerMillion(), tierPrefix + "空闲输出Token单价")
                    : null;
            BigDecimal offPeakCachedRate = offPeakEnabled && tier.offPeakCachedInputCreditsPerMillion() != null
                    ? normalizeTokenCreditRate(tier.offPeakCachedInputCreditsPerMillion(), tierPrefix + "空闲缓存命中输入Token单价")
                    : null;
            BigDecimal offPeakCacheWriteRate = offPeakEnabled && tier.offPeakCacheWriteCreditsPerMillion() != null
                    ? normalizeTokenCreditRate(tier.offPeakCacheWriteCreditsPerMillion(), tierPrefix + "空闲缓存写入Token单价")
                    : null;
            normalized.add(new TextBillingConfiguration.InputLengthTier(
                    threshold,
                    inputRate,
                    outputRate,
                    cachedRate,
                    cacheWriteRate,
                    offPeakInputRate,
                    offPeakOutputRate,
                    offPeakCachedRate,
                    offPeakCacheWriteRate));
        }
        normalized.sort(Comparator.comparingInt(TextBillingConfiguration.InputLengthTier::minInputTokens));
        return List.copyOf(normalized);
    }

    /** 校验并规范化高级分时段计费配置；未启用时统一返回 null 保持存储整洁。 */
    private TextBillingConfiguration.OffPeakPricing normalizeOffPeakPricing(
            TextBillingConfiguration.OffPeakPricing raw) {
        if (raw == null || !Boolean.TRUE.equals(raw.enabled())) {
            return null;
        }
        String timezone = StringUtils.hasText(raw.timezone())
                ? raw.timezone().trim()
                : TextBillingConfiguration.OffPeakPricing.DEFAULT_TIMEZONE;
        try {
            ZoneId.of(timezone);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "分时段计费时区无效: " + timezone);
        }

        Set<Integer> daySet = new TreeSet<>();
        if (raw.peakDaysOfWeek() != null) {
            for (Integer day : raw.peakDaysOfWeek()) {
                if (day == null || day < 1 || day > 7) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, "高峰星期配置仅支持 1(周一) 至 7(周日)");
                }
                daySet.add(day);
            }
        }

        record ParsedWindow(int startMin, int endMin, TextBillingConfiguration.PeakWindow canonical) {}
        List<ParsedWindow> parsedWindows = new ArrayList<>();
        if (raw.peakWindows() != null) {
            for (TextBillingConfiguration.PeakWindow window : raw.peakWindows()) {
                if (window == null) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, "高峰时间段格式无效，需满足 HH:mm 且结束时间晚于开始时间");
                }
                int startMin;
                int endMin;
                try {
                    startMin = TextBillingConfiguration.PeakWindow.parseMinutes(window.start(), false);
                    endMin = TextBillingConfiguration.PeakWindow.parseMinutes(window.end(), true);
                } catch (IllegalArgumentException exception) {
                    throw new BusinessException(
                            ErrorCode.PARAM_INVALID,
                            "高峰时间段格式无效，需满足 HH:mm 且结束时间晚于开始时间");
                }
                if (endMin <= startMin) {
                    throw new BusinessException(
                            ErrorCode.PARAM_INVALID,
                            "高峰时间段格式无效，需满足 HH:mm 且结束时间晚于开始时间");
                }
                parsedWindows.add(new ParsedWindow(
                        startMin,
                        endMin,
                        new TextBillingConfiguration.PeakWindow(
                                TextBillingConfiguration.PeakWindow.formatMinutes(startMin),
                                TextBillingConfiguration.PeakWindow.formatMinutes(endMin))));
            }
        }
        parsedWindows.sort(Comparator.comparingInt(ParsedWindow::startMin).thenComparingInt(ParsedWindow::endMin));
        Set<TextBillingConfiguration.PeakWindow> dedupedWindows = new LinkedHashSet<>();
        for (ParsedWindow pw : parsedWindows) {
            dedupedWindows.add(pw.canonical());
        }

        BigDecimal offPeakInput = normalizeTokenCreditRate(raw.inputCreditsPerMillion(), "空闲时段输入Token单价");
        BigDecimal offPeakOutput = normalizeTokenCreditRate(raw.outputCreditsPerMillion(), "空闲时段输出Token单价");
        BigDecimal offPeakCached = raw.cachedInputCreditsPerMillion() == null
                ? null
                : normalizeTokenCreditRate(raw.cachedInputCreditsPerMillion(), "空闲时段缓存命中输入Token单价");
        BigDecimal offPeakCacheWrite = raw.cacheWriteCreditsPerMillion() == null
                ? null
                : normalizeTokenCreditRate(raw.cacheWriteCreditsPerMillion(), "空闲时段缓存写入Token单价");
        return new TextBillingConfiguration.OffPeakPricing(
                true,
                timezone,
                List.copyOf(daySet),
                List.copyOf(dedupedWindows),
                offPeakInput,
                offPeakOutput,
                offPeakCached,
                offPeakCacheWrite);
    }

    /** 校验单个 Token 百万单价为非负且最多六位小数。 */
    private BigDecimal normalizeTokenCreditRate(BigDecimal rate, String label) {
        if (rate == null) {
            return BigDecimal.ZERO;
        }
        BigDecimal scaled = CreditAmounts.of(rate);
        if (scaled.compareTo(BigDecimal.ZERO) < 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, label + "不能小于0");
        }
        return scaled;
    }

    /**
     * 解析数据库保存的文本模型 Token 计费配置。
     *
     * @param value String JSON配置文本
     * @return TextBillingConfiguration 解析后的配置，未配置时返回 null
     */
    private TextBillingConfiguration parseTextBillingConfiguration(String value) {
        if (!StringUtils.hasText(value) || "null".equals(value.trim())) return null;
        try {
            return JSON.parseObject(value, TextBillingConfiguration.class);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "文本模型按Token计费配置格式无效");
        }
    }

    /**
     * 解析数据库保存的自定义模型配置。
     *
     * @param value String JSON配置文本
     * @return Map<String, CustomModelGroupConfig> 按能力或模式分组配置，未配置时返回空表
     */
    private Map<String, PersistenceDtos.CustomModelGroupConfig> parseCustomModelConfig(String value) {
        if (!StringUtils.hasText(value) || "null".equals(value.trim())) return Map.of();
        JSONObject json = parseJson(value);
        if (json == null || json.isEmpty()) return Map.of();
        Map<String, PersistenceDtos.CustomModelGroupConfig> result = new LinkedHashMap<>();
        for (String key : json.keySet()) {
            JSONObject group = json.getJSONObject(key);
            if (group == null) continue;
            result.put(key, new PersistenceDtos.CustomModelGroupConfig(
                    group.getString("requestPath"),
                    group.getString("requestMethod"),
                    group.getString("requestModelName"),
                    group.getString("requestTemplate"),
                    group.getString("aiRequestPrompt"),
                    group.getString("responseExample"),
                    group.getString("resultPath"),
                    group.getString("queryPath"),
                    group.getString("queryMethod"),
                    group.getString("queryRequestTemplate"),
                    group.getString("aiQueryPrompt"),
                    group.getString("queryResponseExample"),
                    group.getString("queryResultPath"),
                    group.getObject("videoGenerationConstraints", com.novanovastudio.dto.VideoGenerationConstraints.class),
                    group.containsKey("asyncQuery") ? group.getBoolean("asyncQuery") : null,
                    group.getString("audioResponseFormat"),
                    group.getString("audioResultDelivery"),
                    group.getString("resultUrlPrefix"),
                    parseCustomHeaders(group.getJSONObject("requestHeaders")),
                    parseCustomHeaders(group.getJSONObject("queryHeaders"))));
        }
        return Map.copyOf(result);
    }

    /**
     * 解析数据库保存的自定义请求头映射，空对象返回 null 以保持草稿与服务端一致。
     *
     * @param headers JSONObject 原始请求头 JSON 对象
     * @return Map<String, String> 非空请求头映射，未配置时为 null
     */
    private static Map<String, String> parseCustomHeaders(JSONObject headers) {
        if (headers == null || headers.isEmpty()) {
            return null;
        }
        Map<String, String> result = new LinkedHashMap<>();
        for (String name : headers.keySet()) {
            if (!StringUtils.hasText(name)) {
                continue;
            }
            String value = headers.getString(name);
            result.put(name.trim(), value == null ? "" : value);
        }
        return result.isEmpty() ? null : Collections.unmodifiableMap(result);
    }

    /**
     * 规范化自定义模型配置，并按模型类型校验能力键与必填字段。
     *
     * @param modelType String 模型类型
     * @param isCustomModel boolean 是否启用自定义模型
     * @param capabilities List<String> 已配置模型能力
     * @param config Map<String, CustomModelGroupConfig> 请求中的自定义模型配置
     * @return Map<String, CustomModelGroupConfig> 规范化后的配置
     */
    private Map<String, PersistenceDtos.CustomModelGroupConfig> normalizeCustomModelConfig(String modelType, boolean isCustomModel,
                                                                                            List<String> capabilities,
                                                                                            Map<String, PersistenceDtos.CustomModelGroupConfig> config) {
        Map<String, PersistenceDtos.CustomModelGroupConfig> input = config == null ? Map.of() : config;
        if ("text".equals(modelType)) {
            if (isCustomModel || !input.isEmpty()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.textModelsDoNotSupportCustomModelConfiguration"));
            }
            return Map.of();
        }
        if (capabilities.contains(VideoGenerationMode.DEEP_MOTION_CAPTURE)) {
            var capture = input.get(VideoGenerationMode.DEEP_MOTION_CAPTURE);
            if (!"video".equals(modelType) || !isCustomModel || capture == null
                    || "GET".equals(normalizeCustomRequestMethod(capture.requestMethod()))
                    || (!StringUtils.hasText(capture.aiRequestPrompt())
                    && (capture.requestTemplate() == null || !capture.requestTemplate().contains("{{videoUrl}}")))) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.motionCaptureRequest"));
            }
        }
        if (!isCustomModel) {
            if (!input.isEmpty()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customTemplatesRequireCustomModelMode"));
            }
            return Map.of();
        }
        boolean videoModel = "video".equals(modelType);
        boolean audioModel = "audio".equals(modelType);
        Set<String> allowedKeys = videoModel
                ? Set.of(VideoGenerationMode.TEXT_TO_VIDEO, VideoGenerationMode.IMAGE_TO_VIDEO, VideoGenerationMode.REFERENCE_TO_VIDEO,
                VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO, VideoGenerationMode.VIDEO_UPSCALE, VideoGenerationMode.DEEP_MOTION_CAPTURE)
                : audioModel ? Set.of("text-to-speech") : Set.of("text-to-image", "image-to-image");
        Map<String, PersistenceDtos.CustomModelGroupConfig> normalized = new LinkedHashMap<>();
        for (Map.Entry<String, PersistenceDtos.CustomModelGroupConfig> entry : input.entrySet()) {
            String key = entry.getKey() == null ? "" : entry.getKey().trim();
            if (!allowedKeys.contains(key)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedCustomCapabilityOrMode", entry.getKey()));
            }
            if (!capabilities.contains(key)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customConfigurationMayOnlyIncludeSelectedCapabilitiesOrModes", key));
            }
            PersistenceDtos.CustomModelGroupConfig group = entry.getValue();
            if (group == null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customConfigurationForIsRequired", key));
            }
            String requestPath = group.requestPath() == null ? "" : group.requestPath().trim();
            if (!isValidCustomEndpointPath(requestPath)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.requestPathForIsRequiredAndMustStartWith", key));
            }
            String requestMethod = normalizeCustomRequestMethod(group.requestMethod());
            if (!"GET".equals(requestMethod) && !StringUtils.hasText(group.requestTemplate()) && !StringUtils.hasText(group.aiRequestPrompt())) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.pOSTRequiresAnExampleOrAIPrompt", key));
            }
            String audioResponseFormat = audioModel ? normalizeAudioResponseFormat(group.audioResponseFormat()) : null;
            String audioResultDelivery = audioModel ? normalizeAudioResultDelivery(group.audioResultDelivery()) : null;
            boolean binaryAudio = audioModel && "binary".equals(audioResultDelivery);
            // 统一按能力/模式级 asyncQuery 开关决定是否异步；切回同步后残留的查询字段原样保存但不触发必填校验。
            boolean asyncEnabled = Boolean.TRUE.equals(group.asyncQuery());
            // 同步且响应体本身就是音频时，没有JSON结果路径。异步仍要从提交响应里取出任务ID。
            if (!(binaryAudio && !asyncEnabled) && !StringUtils.hasText(group.resultPath())) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.resultPathForIsRequired", key));
            }
            String queryPath = group.queryPath() == null ? null : group.queryPath().trim();
            if (asyncEnabled) {
                if (!isValidCustomEndpointPath(queryPath)) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.asyncRequiresAQueryPath", key));
                }
                if (!binaryAudio && !StringUtils.hasText(group.queryResultPath())) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.asyncRequiresAQueryResultPath", key));
                }
            }
            String queryMethod = normalizeCustomRequestMethod(group.queryMethod());
            if (asyncEnabled && !"GET".equals(queryMethod) && !StringUtils.hasText(group.queryRequestTemplate())
                    && !StringUtils.hasText(group.aiQueryPrompt())) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.pOSTQueryRequiresAnExampleOrAIPrompt", key));
            }
            String resultUrlPrefix = StringUtils.hasText(group.resultUrlPrefix()) ? group.resultUrlPrefix().trim() : null;
            if (resultUrlPrefix != null && !isHttpEndpointUrl(resultUrlPrefix)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.resultUrlPrefixMustBeHttpUrl", key));
            }
            Map<String, String> requestHeaders = normalizeCustomHeaders(group.requestHeaders(), key);
            Map<String, String> queryHeaders = normalizeCustomHeaders(group.queryHeaders(), key);
            String usagePath = StringUtils.hasText(group.usagePath()) ? group.usagePath().trim() : null;
            normalized.put(key, new PersistenceDtos.CustomModelGroupConfig(
                    requestPath, requestMethod, group.requestModelName(), group.requestTemplate(), group.aiRequestPrompt(),
                    group.responseExample(), group.resultPath(),
                    queryPath, queryMethod,
                    group.queryRequestTemplate(), group.aiQueryPrompt(),
                    group.queryResponseExample(), group.queryResultPath(), videoModel ? group.videoGenerationConstraints() : null,
                    // 同步态不落键，避免前端草稿与服务端回包在 null/false 之间反复判定为脏配置
                    asyncEnabled ? Boolean.TRUE : null,
                    audioResponseFormat, audioResultDelivery, resultUrlPrefix, requestHeaders, queryHeaders, usagePath));
        }
        // 启用的每个视频模式都必须配置，不能只遍历已提交的分组而遗漏整组缺失。
        if (videoModel) {
            for (String mode : capabilities) {
                if (!VideoGenerationMode.isSupported(mode)) continue;
                PersistenceDtos.CustomModelGroupConfig group = normalized.get(mode);
                VideoGenerationConstraintSupport.validateConfiguration(mode,
                        group == null ? null : group.videoGenerationConstraints(), capabilities);
                // 设为可开关声音却没把 {{generateAudio}} 写进请求，开关就发不出去（超分模式无声音开关配置）
                if (group != null && !VideoGenerationMode.isSingleVideoOperation(mode)
                        && VideoAudioSupport.SWITCHABLE.equals(group.videoGenerationConstraints().audioOutput())
                        && !mentionsGenerateAudio(group.requestTemplate()) && !mentionsGenerateAudio(group.aiRequestPrompt())) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.videoConstraintAudioPlaceholderMissing", mode));
                }
            }
            VideoGenerationConstraintSupport.validateModelAudioConstraints(capabilities, normalized);
        }
        return Map.copyOf(normalized);
    }

    /**
     * 校验并规范化自定义请求头：校验 HTTP token 名称与换行注入，全空映射返回 null。
     *
     * @param headers Map<String, String> 原始请求头映射
     * @param mode String 当前能力或模式名称
     * @return Map<String, String> 规范化后的请求头映射，未配置时返回 null
     */
    private static Map<String, String> normalizeCustomHeaders(Map<String, String> headers, String mode) {
        if (headers == null || headers.isEmpty()) {
            return null;
        }
        Map<String, String> normalized = new LinkedHashMap<>();
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            String rawKey = entry.getKey() == null ? "" : entry.getKey().trim();
            String rawValue = entry.getValue() == null ? "" : entry.getValue().trim();
            if (rawKey.isEmpty() && rawValue.isEmpty()) {
                continue;
            }
            if (rawKey.isEmpty()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customHeaderNameRequired", mode));
            }
            if (!isValidHttpHeaderName(rawKey) || containsLineBreak(rawValue)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customHeaderInvalid", mode, rawKey));
            }
            normalized.put(rawKey, rawValue);
        }
        return normalized.isEmpty() ? null : Collections.unmodifiableMap(normalized);
    }

    /**
     * 判断请求头名称是否符合 HTTP header-name (token) 字符规范且不含换行符。
     *
     * @param name String 请求头名称
     * @return boolean 合法时返回 true
     */
    private static boolean isValidHttpHeaderName(String name) {
        if (!StringUtils.hasText(name)) {
            return false;
        }
        for (int index = 0; index < name.length(); index++) {
            char ch = name.charAt(index);
            boolean valid = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')
                    || ch == '!' || ch == '#' || ch == '$' || ch == '%' || ch == '&' || ch == '\'' || ch == '*'
                    || ch == '+' || ch == '-' || ch == '.' || ch == '^' || ch == '_' || ch == '`' || ch == '|' || ch == '~';
            if (!valid) {
                return false;
            }
        }
        return true;
    }

    /**
     * 判断文本是否包含回车或换行符，防止 HTTP 请求头注入。
     *
     * @param value String 请求头值
     * @return boolean 包含换行符时返回 true
     */
    private static boolean containsLineBreak(String value) {
        return value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0;
    }

    /**
     * 校验自定义模型的请求或查询路径是否合法：允许以 / 开头的相对路径（拼接渠道 URL），或合法的 http(s) 完整地址。
     *
     * @param value String 路径或地址
     * @return boolean 合法时为 true
     */
    private static boolean isValidCustomEndpointPath(String value) {
        if (!StringUtils.hasText(value)) {
            return false;
        }
        return value.startsWith("/") || isHttpEndpointUrl(value);
    }

    /**
     * 判断是否为合法的 http(s) 完整地址（允许路径中包含 {{taskId}} / {{task_id}} 占位符）。
     *
     * @param value String 待校验地址
     * @return boolean 为包含有效主机名的 http/https 地址时返回 true
     */
    private static boolean isHttpEndpointUrl(String value) {
        if (!value.regionMatches(true, 0, "http://", 0, 7)
                && !value.regionMatches(true, 0, "https://", 0, 8)) {
            return false;
        }
        // 替换路径中的任务ID占位符后再做URI语法与主机名校验
        String candidate = value.replace("{{taskId}}", "task").replace("{{task_id}}", "task");
        try {
            URI uri = URI.create(candidate);
            return StringUtils.hasText(uri.getHost());
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    /**
     * 自定义模型的请求示例或 AI 构造提示词里有没有写生成音频占位符。
     *
     * @param text String 请求示例或 AI 构造提示词
     * @return boolean 写了 {{generateAudio}} 时为 true
     */
    private static boolean mentionsGenerateAudio(String text) {
        return text != null && text.contains("{{" + VideoAudioSupport.PARAMETER + "}}");
    }

    /** 音频返回格式只接受 mp3、pcm、wav，其余回落到 mp3。 */
    private static String normalizeAudioResponseFormat(String value) {
        String format = value == null ? "" : value.trim().toLowerCase();
        return Set.of("mp3", "pcm", "wav").contains(format) ? format : "mp3";
    }

    /** 音频结果只区分直接返回字节和 JSON 解析，缺省按 JSON。 */
    private static String normalizeAudioResultDelivery(String value) {
        return "binary".equals(value == null ? "" : value.trim().toLowerCase()) ? "binary" : "json";
    }

    /** 规范化模型自定义JSON请求体参数。 */
    private JSONObject normalizeCustomBodyParameters(JSONObject parameters) {
        return parameters == null ? new JSONObject() : JSON.parseObject(JSON.toJSONString(parameters));
    }

    /**
     * 规范化自定义模型请求方法，空值默认POST。
     *
     * @param method String 原始请求方法
     * @return String GET或POST
     */
    private String normalizeCustomRequestMethod(String method) {
        String normalized = StringUtils.hasText(method) ? method.trim().toUpperCase() : "POST";
        if (!Set.of("GET", "POST").contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customRequestMethodMustBeGETOrPOST"));
        }
        return normalized;
    }

    /** 规范化模型自定义JSON请求体参数字符串。 */
    private JSONObject normalizeCustomBodyParameters(String value) {
        if (!StringUtils.hasText(value)) return new JSONObject();
        JSONObject parameters = parseJson(value);
        if (parameters == null) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customModelJSONMustBeAnObject"));
        return parameters;
    }

    /**
     * 规范化模型计费单位。
     *
     * @param modelType String 模型类型
     * @param creditUnit String 请求中的计费单位
     * @return String 规范化后的计费单位
     * @throws BusinessException 计费单位不支持或非视频模型尝试按秒计费时抛出
     */
    private String normalizeCreditUnit(String modelType, String creditUnit) {
        if ("text".equals(modelType)) {
            return CREDIT_UNIT_TOKEN;
        }
        String value = StringUtils.hasText(creditUnit) ? creditUnit : CREDIT_UNIT_GENERATION;
        if (!Set.of(CREDIT_UNIT_GENERATION, CREDIT_UNIT_SECOND, CREDIT_UNIT_TOKEN).contains(value)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.billingUnitMustBeGenerationOrSecond"));
        }
        if (!"video".equals(modelType) && CREDIT_UNIT_SECOND.equals(value)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlyVideoModelsSupportPerSecondBilling"));
        }
        return value;
    }

    /**
     * 规范化模型同时并发数。
     *
     * @param requestConcurrency Integer 请求中的模型同时并发数
     * @return int 至少为1的模型同时并发数
     */
    private int normalizeRequestConcurrency(Integer requestConcurrency) {
        int value = requestConcurrency == null ? 1 : requestConcurrency;
        if (value < 1) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.modelConcurrencyMustBeAtLeast1"));
        }
        return value;
    }

    /**
     * 判断模型是否使用模型并发队列。
     *
     * @param modelType String 模型类型
     * @return boolean 是否为图片或视频模型
     */
    private boolean isModelQueueType(String modelType) {
        return "image".equals(modelType) || "video".equals(modelType);
    }

    /**
     * 规范化思考模式开关。
     *
     * @param enabled Boolean 请求中的思考模式开关
     * @return boolean 缺省时开启思考模式
     */
    private boolean thinkingEnabled(Boolean enabled) {
        return enabled == null || Boolean.TRUE.equals(enabled);
    }

    /**
     * 规范化思考强度，空值默认回退为 default。
     *
     * @param effort String 请求中的思考强度
     * @return String default、low、medium、high或max
     */
    private String reasoningEffort(String effort) {
        return ThinkingEffortSupport.validateAndNormalize(effort);
    }

    /** 校验模型类型。 */
    private void validateModelType(String modelType) {
        if (!Set.of("image", "video", "text", "audio").contains(modelType)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.modelTypeMustBeImageVideoTextOrAudio"));
        }
    }

    /**
     * 查询全站对象存储列表
     *
     * @return Mono<List<JSONObject>> 对象存储列表
     */
    public Mono<List<JSONObject>> listObjectStorages() {
        // 对象存储由所有管理员共同维护，不再绑定当前管理员账号。
        return TeamScope.current().flatMap(scope -> getPlatformObjectStorages().map(items -> items.stream().filter(item -> scope.teamId() == 0 || item.getLongValue("ownerTeamId") == scope.teamId()).toList())).doOnSuccess(storages -> log.info("读取全站对象存储列表成功: objectStorages={}", storages.size()));
    }

    /**
     * 创建全站对象存储。
     * <p>
     * 全站尚未拥有默认对象存储时，将本次创建的对象存储设为默认项。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @return Mono<JSONObject> 已创建的对象存储配置
     */
    public Mono<JSONObject> createObjectStorage(PersistenceDtos.ObjectStorageConfig config) {
        objectStorageService.validate(config);
        return repository.getDefaultPlatformObjectStorage().hasElement()
                .flatMap(hasDefaultStorage -> buildObjectStorageRecord(config, null)
                        .flatMap(record -> {
                            // 缺少默认项时，将当前配置设为默认项，上传链路才能直接读取。
                            record.setDefaultStorage(!hasDefaultStorage);
                            return repository.createPlatformObjectStorage(record).then(decryptObjectStorage(record));
                        })
                        .map(value -> JSON.parseObject(JSON.toJSONString(value))))
                .doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 修改全站对象存储。 */
    public Mono<JSONObject> updateObjectStorage(PersistenceDtos.ObjectStorageConfig config) {
        if (!StringUtils.hasText(config.id())) return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.objectStorageIDIsRequired")));
        objectStorageService.validate(config);
        return requireResourceOwner("objectStorage", config.id()).then(Mono.defer(() -> repository.getPlatformObjectStorage(config.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.objectStorageNotFound"))))
                .flatMap(existing -> buildObjectStorageRecord(config, existing))
                .flatMap(record -> repository.updatePlatformObjectStorage(record).then(decryptObjectStorage(record)))
                .map(value -> JSON.parseObject(JSON.toJSONString(value))))).doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 删除全站对象存储。 */
    public Mono<Void> deleteObjectStorage(String storageId) {
        return requireResourceOwner("objectStorage", storageId).then(Mono.defer(() -> repository.getPlatformObjectStorage(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.objectStorageNotFound"))))
                .flatMap(record -> Boolean.TRUE.equals(record.getDefaultStorage())
                        ? Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.chooseAnotherDefaultBeforeDeletingThisStorage")))
                        : repository.deletePlatformObjectStorage(storageId).then()))).doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 设置全站默认对象存储。 */
    @Transactional
    public Mono<Void> setDefaultObjectStorage(String storageId) {
        return TeamScope.current().flatMap(scope -> {
            if (scope.teamId() > 0) return teamRepository.findResource("objectStorage", storageId).switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "对象存储未获授权"))).flatMap(resource -> teamRepository.savePreference(scope.teamId(), new com.novanovastudio.dto.TeamDtos.ResourcePreferenceRequest("objectStorage", storageId, true, true), ""));
        return repository.getPlatformObjectStorage(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.objectStorageNotFound"))))
                .then(repository.setDefaultPlatformObjectStorage(storageId));
        }).doOnSuccess(ignored -> invalidateStorageCaches());
    }

    /** 构建对象存储记录。 */
    private Mono<PersistenceRecords.UserObjectStorageRecord> buildObjectStorageRecord(PersistenceDtos.ObjectStorageConfig config,
                                                                                        PersistenceRecords.UserObjectStorageRecord existing) {
        String provider = firstNonEmpty(config.provider(), "tencentCos");
        if (!objectStorageService.supports(provider)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.unsupportedObjectStorageProvider")));
        }
        Mono<String> accessKey = StringUtils.hasText(config.accessKey()) ? encryptSecret(config.accessKey()) : Mono.just(existing == null ? "" : existing.getAccessKeyEncrypted());
        Mono<String> secretKey = StringUtils.hasText(config.secretKey()) ? encryptSecret(config.secretKey()) : Mono.just(existing == null ? "" : existing.getSecretKeyEncrypted());
        return Mono.zip(accessKey, secretKey).map(tuple -> {
            PersistenceRecords.UserObjectStorageRecord record = new PersistenceRecords.UserObjectStorageRecord();
            record.setStorageId(firstNonEmpty(config.id(), UUID.randomUUID().toString()));
            record.setName(firstNonEmpty(config.name(), "未命名对象存储")); record.setProvider(provider);
            record.setAccessKeyEncrypted(tuple.getT1()); record.setSecretKeyEncrypted(tuple.getT2());
            record.setBucket(firstNonEmpty(config.bucket())); record.setRegion(firstNonEmpty(config.region()));
            record.setEndpoint(firstNonEmpty(config.endpoint()));
            record.setDirectory(firstNonEmpty(config.directory())); record.setPublicBaseUrl(firstNonEmpty(config.publicBaseUrl()));
            record.setLastTestedAt(firstNonEmpty(config.lastTestedAt()));
            record.setDefaultStorage(existing != null && Boolean.TRUE.equals(existing.getDefaultStorage())); record.setStatus(1);
            return record;
        });
    }

    /**
     * 查询全站AI渠道配置。
     *
     * @return Mono<List<AiChannelConfig>> 全站AI渠道列表
     */
    public Mono<List<AiTaskDtos.AiChannelConfig>> getPlatformAiChannels() {
        // 服务端执行时解密密钥，普通用户接口不会返回该结果。
        return repository.listPlatformAiChannels()
                .filter(record -> !SERVER_CHANNEL_ID.equals(record.getChannelId()))
                .concatMap(record -> decryptSecret(record.getApiKeyEncrypted())
                        .map(apiKey -> channelDto(record, apiKey)))
                .collectList();
    }

    /**
     * 查询画布项目列表
     *
     * @return Mono<List<JSONObject>> 画布项目列表
     */
    public Mono<List<JSONObject>> listProjects() {
        // 只读取当前用户自己的画布项目，并将数据库JSON字符串还原为节点。
        return currentUserProvider.currentUserId()
                .flatMapMany(userId -> repository.listProjects(userId)
                        .concatMap(record -> sharedCopyMediaAccessService.document(userId, parseJson(record.getData()))
                                .flatMap(document -> mediaAccessService.signJson(document, MediaAccessService.Purpose.PREVIEW))
                                .map(document -> injectProjectRevision(document, record.getRevision()))))
                .collectList();
    }

    /**
     * 查询画布项目详情
     *
     * @param id String 项目ID
     * @return Mono<JSONObject> 画布项目
     */
    public Mono<JSONObject> getProject(String id) {
        // 查询时同时限定用户ID和项目ID，避免跨用户读取。
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getProject(userId, id)
                        .flatMap(record -> sharedCopyMediaAccessService.document(userId, parseJson(record.getData()))
                                .flatMap(document -> mediaAccessService.signJson(document, MediaAccessService.Purpose.PREVIEW))
                                .map(document -> injectProjectRevision(document, record.getRevision()))))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.canvasNotFound"))));
    }

    /**
     * 保存画布项目（兼容仅需完成信号的内部调用方）。
     *
     * @param project JSONObject 画布项目JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveProject(JSONObject project) {
        return saveProjectWithRevision(project).then();
    }

    /**
     * 保存画布项目并返回最新修订版本号，拒绝旧版本覆盖与已删除画布迟到保存。
     *
     * @param project JSONObject 画布项目JSON
     * @return Mono<Long> 保存后的修订版本号
     */
    public Mono<Long> saveProjectWithRevision(JSONObject project) {
        // 画布项目元数据统一从 identity 分组读取，按是否携带版本号分流新建与乐观锁更新。
        SnapshotMetadata metadata = parseCanvasProjectMetadata(project);
        JSONObject identity = project.getJSONObject("identity");
        Long expectedRevision = identity == null ? null : identity.getLong("revision");
        if (expectedRevision != null && expectedRevision < 1L) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "画布版本号无效"));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> {
            PersistenceRecords.SnapshotRecord record = new PersistenceRecords.SnapshotRecord();
            record.setId(metadata.id());
            record.setUserId(userId);
            record.setTitle(metadata.title());
            record.setData(toJson(project));
            return repository.findProjectData(userId, metadata.id()).defaultIfEmpty("")
                    .flatMap(previous -> saveProjectWithOptimisticLock(userId, record, expectedRevision)
                            .flatMap(newRevision -> releaseRemovedMedia(userId, previous, record.getData()).thenReturn(newRevision)));
        });
    }

    /**
     * 执行新建或乐观锁更新，未命中时区分已删除与版本冲突。
     *
     * @param userId Long 用户ID
     * @param record SnapshotRecord 画布项目记录
     * @param expectedRevision Long 期望修订版本号，为空表示首次新建
     * @return Mono<Long> 最新修订版本号
     */
    private Mono<Long> saveProjectWithOptimisticLock(Long userId, PersistenceRecords.SnapshotRecord record, Long expectedRevision) {
        Mono<Long> writeOperation = expectedRevision == null
                ? repository.insertProjectIfAbsent(record)
                : repository.updateProjectWithRevision(record, expectedRevision);
        return writeOperation.switchIfEmpty(Mono.defer(() -> resolveCanvasSaveConflict(userId, record.getId(), expectedRevision == null)));
    }

    /**
     * 查询画布当前状态并返回准确的冲突或已删除异常。
     *
     * @param userId Long 用户ID
     * @param projectId String 画布项目ID
     * @param creating boolean 是否为新建操作
     * @return Mono<Long> 总是返回错误信号
     */
    private Mono<Long> resolveCanvasSaveConflict(Long userId, String projectId, boolean creating) {
        return repository.findProjectState(userId, projectId)
                .flatMap(state -> {
                    if (state.status() != null && state.status() == 0) {
                        return Mono.<Long>error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "画布已删除，无法保存"));
                    }
                    return Mono.<Long>error(new BusinessException(ErrorCode.DATA_CONFLICT, "画布已在其他窗口更新，请刷新后重试"));
                })
                .switchIfEmpty(Mono.defer(() -> Mono.error(creating
                        ? new BusinessException(ErrorCode.DATA_CONFLICT, "画布已在其他窗口更新，请刷新后重试")
                        : new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "画布已删除或不存在，无法保存"))));
    }

    /**
     * 将数据库权威修订号注入返回的画布文档身份分组中。
     *
     * @param document JSONObject 画布文档
     * @param revision Long 修订版本号
     * @return JSONObject 注入版本号后的画布文档
     */
    private JSONObject injectProjectRevision(JSONObject document, Long revision) {
        if (document != null && revision != null) {
            JSONObject identity = document.getJSONObject("identity");
            if (identity != null) {
                identity.put("revision", revision);
            }
        }
        return document;
    }

    /**
     * 解析画布项目元数据。
     *
     * @param project JSONObject 画布项目JSON
     * @return SnapshotMetadata 画布项目元数据
     */
    private SnapshotMetadata parseCanvasProjectMetadata(JSONObject project) {
        // 画布文档使用分组结构，项目标识和标题必须位于 identity 对象中。
        JSONObject identity = project == null ? null : project.getJSONObject("identity");
        return parseSnapshotMetadata(identity, "画布项目");
    }

    /**
     * 删除画布项目
     *
     * @param ids List<String> 项目ID列表
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> deleteProjects(List<String> ids) {
        // 批量删除时仍限定当前用户，避免删除他人项目。软删除后按引用检查回收已无引用的媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> repository.listProjectData(userId, ids).collectList()
                .flatMap(payloads -> repository.deleteProjects(userId, ids)
                        .then(deleteMediaForUser(userId, MediaStorageKeys.fromPayloads(payloads)))));
    }

    /**
     * 查询素材列表
     *
     * @return Mono<List<JSONObject>> 素材列表
     */
    public Mono<List<JSONObject>> listAssets() {
        // 读取当前用户素材快照并转换为前端原始JSON结构。
        return currentUserProvider.currentUserId()
                .flatMapMany(repository::listAssets)
                .concatMap(record -> mediaAccessService.signJson(parseJson(record.getData()), MediaAccessService.Purpose.PREVIEW))
                .collectList();
    }

    /**
     * 保存素材
     *
     * @param asset JSONObject 素材JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveAsset(JSONObject asset) {
        // 素材必须携带类型，便于后续按文本、图片、视频分类处理。
        SnapshotMetadata metadata = parseSnapshotMetadata(asset, "素材");
        String kind = textField(asset, "kind");
        if (!StringUtils.hasText(kind)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.assetTypeIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> {
            PersistenceRecords.SnapshotRecord record = new PersistenceRecords.SnapshotRecord();
            record.setId(metadata.id());
            record.setUserId(userId);
            record.setType(kind);
            record.setTitle(metadata.title());
            record.setData(toJson(asset));
            return repository.saveAsset(record);
        });
    }

    /**
     * 删除素材
     *
     * @param ids List<String> 素材ID列表
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> deleteAssets(List<String> ids) {
        // 素材删除限定当前用户范围。软删除后按引用检查回收已无引用的媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> repository.listAssetData(userId, ids).collectList()
                .flatMap(payloads -> repository.deleteAssets(userId, ids)
                        .then(deleteMediaForUser(userId, MediaStorageKeys.fromPayloads(payloads)))));
    }

    /**
     * 分页查询生成记录，每页最多返回15条。
     *
     * @param logType String 记录类型
     * @param page int 从1开始的页码
     * @return Mono<GenerationLogListResponse> 生成记录和下一页标记
     * @throws BusinessException 页码小于1时抛出
     */
    public Mono<PersistenceDtos.GenerationLogListResponse> listGenerationLogs(String logType, int page) {
        if (page < 1) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidPaginationParameters")));
        }
        // 多查询一条判断下一页，避免为每次滚动执行全量计数。
        return currentUserProvider.currentUserId()
                .flatMapMany(userId -> repository.listGenerationLogs(userId, logType, (page - 1L) * GENERATION_LOG_PAGE_SIZE, GENERATION_LOG_PAGE_SIZE + 1))
                .concatMap(record -> {
                    JSONObject generationLog = parseJson(record.getData());
                    generationLog.put("generationStatus", record.getGenerationStatus());
                    generationLog.put("generationCompletedAt", formatNullableTime(record.getGenerationCompletedAt()));
                    generationLog.put("generationViewedAt", formatNullableTime(record.getGenerationViewedAt()));
                    return mediaAccessService.signJson(generationLog, MediaAccessService.Purpose.PREVIEW);
                })
                .collectList()
                .map(logs -> new PersistenceDtos.GenerationLogListResponse(
                        logs.subList(0, Math.min(logs.size(), GENERATION_LOG_PAGE_SIZE)), logs.size() > GENERATION_LOG_PAGE_SIZE));
    }

    /**
     * 保存生成记录
     *
     * @param logType String 记录类型
     * @param log JSONObject 生成记录JSON
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveGenerationLog(String logType, JSONObject log) {
        // 生成记录当前只接受图片和视频两类。
        if (!"image".equals(logType) && !"video".equals(logType)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generationRecordTypeMustBeImageOrVideo")));
        }
        SnapshotMetadata metadata = parseSnapshotMetadata(log, "生成记录");
        return currentUserProvider.currentUserId().flatMap(userId -> repository.findGenerationLogById(userId, metadata.id())
                .defaultIfEmpty(new PersistenceRecords.GenerationLogRecord())
                .flatMap(existingRecord -> {
                    PersistenceRecords.GenerationLogRecord record = buildGenerationLogRecord(
                            userId, metadata.id(), logType, metadata.title(), log, existingRecord);
                    return repository.saveGenerationLog(record);
                }));
    }

    /**
     * 修改生成记录标题
     *
     * @param id String 记录ID
     * @param title String 新标题
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> renameGenerationLogTitle(String id, String title) {
        String recordId = firstNonEmpty(id);
        if (!StringUtils.hasText(recordId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.recordIDIsRequired")));
        }
        String normalizedTitle = firstNonEmpty(title);
        if (!StringUtils.hasText(normalizedTitle)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.titleIsRequired")));
        }
        if (normalizedTitle.length() > GENERATION_LOG_TITLE_MAX_LENGTH) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.titleMustNotExceed100Characters")));
        }
        return currentUserProvider.currentUserId().flatMap(userId ->
                repository.renameGenerationLogTitle(userId, recordId, normalizedTitle)
                        .flatMap(rowsUpdated -> {
                            if (rowsUpdated == null || rowsUpdated <= 0) {
                                return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.generationRecordNotFound")));
                            }
                            log.info("修改生成记录标题成功: userId={}, id={}, title={}", userId, recordId, normalizedTitle);
                            return Mono.<Void>empty();
                        }));
    }

    /**
     * 标记当前用户的生成记录已查看。
     *
     * @param id String 生成记录ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> markGenerationLogViewed(String id) {
        String recordId = firstNonEmpty(id);
        if (!StringUtils.hasText(recordId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.recordIDIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.markGenerationLogViewed(userId, recordId)
                .flatMap(rowsUpdated -> {
                    if (rowsUpdated == null || rowsUpdated <= 0) {
                        return Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.generationRecordNotFound")));
                    }
                    log.info("标记生成记录已查看: userId={}, id={}", userId, recordId);
                    return Mono.<Void>empty();
                }));
    }

    /**
     * 按稳定轮次ID保存或更新生成轮次。
     * <p>
     * 同一轮次从等待到终态始终覆盖原数组位置；批量终态会移除已合并到结果数组的其他等待轮次，
     * 避免生成记录出现重复或永久等待的轮次。
     *
     * @param userId Long 用户ID
     * @param sessionId String Agent 会话ID（复用为生成记录ID）
     * @param logType String 记录类型（image / video）
     * @param title String 对话标题（首次创建时使用）
     * @param round JSONObject 本轮数据，必须包含稳定ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> saveOrUpdateGenerationRound(Long userId, String sessionId, String logType, String title, JSONObject round) {
        String roundId = textField(round, "id");
        if (!StringUtils.hasText(roundId)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.generationRoundIDIsRequired")));
        }
        JSONArray activities = agentActivityService.activitiesForRound(sessionId, round);
        if (!activities.isEmpty()) {
            round.put("activities", activities);
        }
        return repository.findGenerationLogById(userId, sessionId)
                .defaultIfEmpty(new PersistenceRecords.GenerationLogRecord())
                .flatMap(existingRecord -> {
                    JSONObject log = StringUtils.hasText(existingRecord.getData())
                            ? parseJson(existingRecord.getData()) : new JSONObject();
                    // 首次保存时初始化会话元数据，后续更新保留既有标题和创建时间。
                    if (!log.containsKey("id")) {
                        log.put("id", sessionId);
                        log.put("title", title);
                        log.put("createdAt", System.currentTimeMillis());
                    }
                    JSONArray rounds = log.getJSONArray("rounds");
                    if (rounds == null) {
                        rounds = new JSONArray();
                        log.put("rounds", rounds);
                    }
                    // 按稳定ID原位置覆盖，未找到时才追加新的生成轮次。
                    boolean replaced = false;
                    for (int index = 0; index < rounds.size(); index++) {
                        if (roundId.equals(textField(rounds.getJSONObject(index), "id"))) {
                            JSONObject existingRound = rounds.getJSONObject(index);
                            if (existingRound.containsKey("createdAt")) {
                                round.put("createdAt", existingRound.getLongValue("createdAt"));
                            }
                            if (!round.containsKey("activities") && existingRound.containsKey("activities")) {
                                round.put("activities", existingRound.getJSONArray("activities"));
                            }
                            rounds.set(index, round);
                            replaced = true;
                            break;
                        }
                    }
                    if (!replaced) {
                        rounds.add(round);
                    }
                    // 一个终态轮次可以聚合同批多个工具结果，删除已被聚合的其他 pending 轮次。
                    Set<String> mergedRoundIds = new HashSet<>();
                    JSONArray results = round.getJSONArray("results");
                    if (results != null) {
                        for (int index = 0; index < results.size(); index++) {
                            String resultId = textField(results.getJSONObject(index), "id");
                            if (StringUtils.hasText(resultId)) {
                                mergedRoundIds.add(resultId);
                            }
                        }
                    }
                    for (int index = rounds.size() - 1; index >= 0; index--) {
                        String candidateId = textField(rounds.getJSONObject(index), "id");
                        if (!roundId.equals(candidateId) && mergedRoundIds.contains(candidateId)) {
                            rounds.remove(index);
                        }
                    }
                    log.put("updatedAt", System.currentTimeMillis());

                    PersistenceRecords.GenerationLogRecord record = buildGenerationLogRecord(
                            userId, sessionId, logType, log.getString("title"), log, existingRecord);
                    return repository.saveGenerationLog(record);
                });
    }

    /**
     * 幂等创建空对话生成记录，保证"发起一次对话即有一条记录"。
     * <p>
     * 仅当会话尚无生成记录时初始化（id=sessionId，rounds 为空），
     * 后续生成轮次仍由 saveOrUpdateGenerationRound 在原记录上追加。
     *
     * @param userId Long 用户ID
     * @param sessionId String Agent 会话ID（复用为生成记录ID）
     * @param logType String 记录类型（image / video）
     * @param title String 对话标题（首次创建时使用）
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> ensureGenerationLog(Long userId, String sessionId, String logType, String title) {
        return repository.findGenerationLogById(userId, sessionId)
                .hasElement()
                .flatMap(exists -> Boolean.TRUE.equals(exists)
                        ? Mono.empty()
                        : Mono.defer(() -> {
                            JSONObject log = new JSONObject();
                            log.put("id", sessionId);
                            log.put("title", title);
                            log.put("createdAt", System.currentTimeMillis());
                            log.put("updatedAt", System.currentTimeMillis());
                            log.put("rounds", new JSONArray());
                            PersistenceRecords.GenerationLogRecord record = buildGenerationLogRecord(
                                    userId, sessionId, logType, title, log, new PersistenceRecords.GenerationLogRecord());
                            return repository.saveGenerationLog(record);
                        }));
    }

    /**
     * 构建生成记录实体并根据完整轮次快照计算任务状态。
     *
     * @param userId Long 用户ID
     * @param id String 生成记录ID
     * @param logType String 生成记录类型
     * @param title String 记录标题
     * @param log JSONObject 完整生成记录快照
     * @param existingRecord GenerationLogRecord 既有记录
     * @return GenerationLogRecord 待保存记录
     */
    private PersistenceRecords.GenerationLogRecord buildGenerationLogRecord(Long userId, String id, String logType,
                                                                              String title, JSONObject log,
                                                                              PersistenceRecords.GenerationLogRecord existingRecord) {
        PersistenceRecords.GenerationLogRecord record = new PersistenceRecords.GenerationLogRecord();
        record.setId(id);
        record.setUserId(userId);
        record.setType(logType);
        record.setTitle(title);
        record.setData(toJson(log));

        // 状态必须基于合并后的完整轮次计算，避免多结果任务提前进入终态。
        String generationStatus = determineGenerationStatus(log);
        record.setGenerationStatus(generationStatus);
        record.setGenerationCompletedAt(resolveGenerationCompletedAt(generationStatus, existingRecord));
        return record;
    }

    /**
     * 根据完整生成轮次计算记录任务状态。
     *
     * @param log JSONObject 完整生成记录快照
     * @return String idle、running、success或failed
     */
    private String determineGenerationStatus(JSONObject log) {
        JSONArray rounds = log.getJSONArray("rounds");
        if (rounds == null || rounds.isEmpty()) {
            return GENERATION_STATUS_IDLE;
        }
        // 任一结果仍为pending时，整条记录保持running。
        for (int index = 0; index < rounds.size(); index++) {
            if (roundStatuses(rounds.getJSONObject(index)).contains("pending")) {
                return GENERATION_STATUS_RUNNING;
            }
        }
        // 无等待结果后，以最近完成轮次是否包含成功结果决定终态。
        List<String> latestStatuses = roundStatuses(rounds.getJSONObject(rounds.size() - 1));
        return latestStatuses.contains(GENERATION_STATUS_SUCCESS)
                ? GENERATION_STATUS_SUCCESS : GENERATION_STATUS_FAILED;
    }

    /**
     * 提取生成轮次内所有结果状态。
     *
     * @param round JSONObject 生成轮次
     * @return List<String> 状态列表
     */
    private List<String> roundStatuses(JSONObject round) {
        List<String> statuses = new ArrayList<>();
        JSONArray results = round.getJSONArray("results");
        if (results != null) {
            for (int index = 0; index < results.size(); index++) {
                addGenerationStatus(statuses, results.getJSONObject(index));
            }
        }
        addGenerationStatus(statuses, round.getJSONObject("result"));
        if (statuses.isEmpty()) {
            addGenerationStatus(statuses, round);
        }
        return statuses;
    }

    /**
     * 将非空生成状态加入列表。
     *
     * @param statuses List<String> 状态列表
     * @param value JSONObject 状态来源对象
     */
    private void addGenerationStatus(List<String> statuses, JSONObject value) {
        if (value == null) {
            return;
        }
        String status = textField(value, "status");
        if (StringUtils.hasText(status)) {
            statuses.add(status);
        }
    }

    /**
     * 确定生成任务完成时间。
     *
     * @param generationStatus String 新生成状态
     * @param existingRecord GenerationLogRecord 既有记录
     * @return OffsetDateTime 完成时间，非终态返回null
     */
    private OffsetDateTime resolveGenerationCompletedAt(String generationStatus,
                                                         PersistenceRecords.GenerationLogRecord existingRecord) {
        if (!GENERATION_STATUS_SUCCESS.equals(generationStatus) && !GENERATION_STATUS_FAILED.equals(generationStatus)) {
            return null;
        }
        if (generationStatus.equals(existingRecord.getGenerationStatus())
                && existingRecord.getGenerationCompletedAt() != null) {
            return existingRecord.getGenerationCompletedAt();
        }
        return OffsetDateTime.now(ZoneOffset.UTC);
    }

    /**
     * 删除生成记录
     *
     * @param ids 记录标识列表
     * @param storageKeys 界面提交的生成产物候选键
     * @return 操作结果
     */
    @Transactional
    public Mono<Void> deleteGenerationLogs(List<String> ids, List<String> storageKeys) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.deleteGenerationLogs(userId, ids)
                .then(Mono.defer(() -> deleteMediaForUser(userId, storageKeys))));
    }

    /**
     * 上传媒体并保存元数据。
     *
     * @param file FilePart 媒体文件
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @param compressImage boolean 为 true 且类型是图片时，先按封面质量策略压缩
     * @return Mono<UploadedMediaResponse> 上传结果
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> uploadMedia(FilePart file, PersistenceDtos.RegisterRemoteMediaRequest input, boolean compressImage) {
        // 上传前读取全站默认对象存储配置，媒体记录仍归属当前用户。
        return currentUserProvider.currentUserId()
                .flatMap(userId -> readFilePart(file)
                        .flatMap(fileBytes -> {
                            String kind = normalizeMediaKind(input.kind());
                            if ("avatar".equals(kind) && fileBytes.length > AVATAR_MAX_FILE_SIZE_BYTES) {
                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.avatarMustNotExceed2MB")));
                            }
                            return getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> {
                                String mimeType = firstNonEmpty(input.mimeType(), file.headers().getContentType() == null ? null : file.headers().getContentType().toString(), URLConnection.guessContentTypeFromName(file.filename()), "application/octet-stream");
                                return compressUploadedImage(fileBytes, mimeType, file.filename(), compressImage, kind).flatMap(compressed -> {
                                    if ("audio".equals(kind)) {
                                        if (compressed.data().length < 1 || compressed.data().length > 15L * 1024 * 1024) {
                                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioIsRequiredAndMustNotExceed15MB")));
                                        }
                                    }
                                    String storedMimeType = compressed.changed() ? compressed.mimeType() : mimeType;
                                    String storedFileName = compressed.changed() ? compressed.fileName() : file.filename();
                                    Integer storedWidth = compressed.changed() ? compressed.width() : input.width();
                                    Integer storedHeight = compressed.changed() ? compressed.height() : input.height();
                                    byte[] storedBytes = compressed.data();
                                    String storageKey = firstNonEmpty(input.storageKey(), kind + ":" + newId());
                                    Mono<AudioMediaProbe.ProbeResult> probe = "audio".equals(kind)
                                            ? Mono.fromCallable(() -> AudioMediaProbe.probe(storedBytes, storedFileName, properties))
                                            .subscribeOn(Schedulers.boundedElastic())
                                            : Mono.just(new AudioMediaProbe.ProbeResult(input.durationMs() == null ? -1 : input.durationMs(), storedMimeType));
                                    return probe.flatMap(probeResult -> {
                                        String objectMimeType = "audio".equals(kind) ? probeResult.mimeType() : storedMimeType;
                                        String objectKey = buildObjectKey(objectStorageConfig, kind, storedFileName, objectMimeType);
                                        Integer actualDuration = probeResult.durationMs();
                                        return Mono.usingWhen(
                                                captureVideoCover(objectStorageConfig, kind, storedBytes, storedFileName),
                                                coverObjectKey -> putObject(objectStorageConfig, objectKey, storedBytes, objectMimeType,
                                                        StorageFileService.describe(storedFileName, kind, objectMimeType, "upload"))
                                                        .flatMap(publicUrl -> {
                                                            Integer storedDuration = actualDuration < 0 ? null : actualDuration;
                                                            JSONObject metadata = uploadMediaMetadata(input.metadata(), kind, coverObjectKey);
                                                            PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, kind, null, publicUrl, objectKey, objectStorageConfig, objectMimeType, (long) storedBytes.length, storedWidth, storedHeight, storedDuration, metadata);
                                                            return saveUploadedMedia(record);
                                                        }),
                                                coverObjectKey -> Mono.empty(),
                                                (coverObjectKey, error) -> discardVideoCover(objectStorageConfig.id(), coverObjectKey),
                                                coverObjectKey -> discardVideoCover(objectStorageConfig.id(), coverObjectKey));
                                    });
                                });
                            });
                        }));
    }

    /**
     * 把服务端提取的视频封面关联到上传媒体，保留调用方提供的其他元数据。
     *
     * @param source 上传请求中的元数据
     * @param kind 已规范化的媒体类型
     * @param coverObjectKey 服务端生成的封面对象键
     * @return 写入媒体记录的元数据
     */
    private JSONObject uploadMediaMetadata(JSONObject source, String kind, String coverObjectKey) {
        if (!"video".equals(kind)) {
            return source;
        }
        JSONObject metadata = source == null ? new JSONObject() : new JSONObject(source);
        // 封面对象键由服务端分配，不能直接使用客户端提交的值。
        metadata.remove("coverObjectKey");
        if (StringUtils.hasText(coverObjectKey)) {
            metadata.put("coverObjectKey", coverObjectKey);
        }
        return metadata;
    }

    /**
     * 技能封面等需要压缩的图片先缩小体积，其它上传保持原文件。
     *
     * @param data byte[] 原始字节
     * @param mimeType String 原始媒体类型
     * @param fileName String 原始文件名
     * @param compressImage boolean 调用方是否要求压缩
     * @param kind String 媒体类型
     * @return Mono<CompressedImage> 实际要存储的图片
     */
    private Mono<ImageCompressor.CompressedImage> compressUploadedImage(byte[] data, String mimeType, String fileName, boolean compressImage, String kind) {
        if (!compressImage || !"image".equals(kind)) {
            return Mono.just(ImageCompressor.CompressedImage.unchanged(data, mimeType, fileName));
        }
        return Mono.fromCallable(() -> ImageCompressor.compress(data, mimeType, fileName)).subscribeOn(Schedulers.boundedElastic());
    }

    /**
     * 测试当前请求提供的对象存储配置。
     * <p>
     * 测试上传不依赖已保存的默认对象存储，也不会创建媒体记录；按实际服务商返回地址检查预签名读取并验证匿名读取是否已拦截。
     *
     * @param config ObjectStorageConfig 当前待测试的对象存储配置
     * @return Mono<ObjectStorageFile> 测试文件的对象存储信息与检查结果
     */
    public Mono<PersistenceDtos.ObjectStorageFile> testObjectStorage(PersistenceDtos.ObjectStorageConfig config) {
        String mimeType = "text/plain;charset=utf-8";
        OffsetDateTime testedAt = OffsetDateTime.now(ZoneOffset.UTC);
        byte[] data = ("Novanova Studio 对象存储测试 " + testedAt).getBytes(StandardCharsets.UTF_8);
        boolean localStorage = com.novanovastudio.storage.LocalFileObjectStorageProviderAdapter.PROVIDER.equals(config.provider());
        String key = localStorage
                ? firstNonEmpty(config.directory(), "novanova-studio").replace("\\", "/").replaceAll("^/+|/+$", "") + "/_connectivity-test/object-storage-test.txt"
                : buildObjectKey(config, "file", "object-storage-test.txt", mimeType);
        return Mono.fromCallable(() -> {
                    String publicUrl = objectStorageService.putObject(config, key, new java.io.ByteArrayInputStream(data), data.length, mimeType);
                    if (localStorage) {
                        // 本地存储测试不做容器公网回环探测，保留覆盖写的测试文件供管理员直接点击链接验证。
                        String signedUrl = null;
                        try {
                            signedUrl = objectStorageService.createReadUrl(config, key, "object-storage-test.txt", mimeType, false,
                                    java.time.Instant.now().plusSeconds(300));
                        } catch (RuntimeException exception) {
                            log.warn("本地对象存储预签名生成失败: key={}", key, exception);
                        }
                        String url = StringUtils.hasText(signedUrl) ? signedUrl : publicUrl;
                        return new PersistenceDtos.ObjectStorageFile(
                                config.provider(), url, key, config.bucket(), config.region(),
                                (long) data.length, mimeType, formatTime(testedAt),
                                "skipped", "skipped", "本地存储测试上传成功");
                    }
                    try {
                        String signedUrl;
                        try {
                            signedUrl = objectStorageService.createReadUrl(config, key, "object-storage-test.txt", mimeType, false,
                                    java.time.Instant.now().plusSeconds(300));
                        } catch (RuntimeException exception) {
                            log.warn("对象存储测试上传成功但预签名失败: provider={}, bucket={}", config.provider(), config.bucket(), exception);
                            throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                    "对象存储测试上传成功，但生成预签名读取地址失败，请检查密钥、地域和域名配置");
                        }
                        if (!StringUtils.hasText(signedUrl)) {
                            return new PersistenceDtos.ObjectStorageFile(
                                    config.provider(), publicUrl, key, config.bucket(), config.region(),
                                    (long) data.length, mimeType, formatTime(testedAt),
                                    "skipped", "skipped", "上传成功，当前未生成预签名地址，读取探测已跳过");
                        }
                        String readCheckStatus = "skipped";
                        String anonymousCheckStatus = "skipped";
                        String message;
                        try {
                            int signedStatus = httpStatus(signedUrl, "GET");
                            if (signedStatus != 200) {
                                log.warn("对象存储预签名地址暂不可用: provider={}, bucket={}, status={}", config.provider(), config.bucket(), signedStatus);
                                throw new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                        "对象存储测试上传成功，但预签名读取返回 HTTP " + signedStatus + "，请检查域名、桶权限与签名配置");
                            }
                            readCheckStatus = "passed";
                            String anonymousUrl = publicUrl == null ? "" : publicUrl.split("\\?", 2)[0];
                            if (StringUtils.hasText(anonymousUrl)) {
                                int anonymousStatus = httpStatus(anonymousUrl, "HEAD");
                                if (anonymousStatus == 403) {
                                    anonymousCheckStatus = "blocked";
                                    message = "上传、预签名读取和私有权限校验全部通过（匿名读取已拒绝）";
                                    log.info("对象存储已拒绝匿名读取: provider={}, bucket={}", config.provider(), config.bucket());
                                } else {
                                    anonymousCheckStatus = "allowed";
                                    message = "上传与预签名读取成功，但匿名访问返回 HTTP " + anonymousStatus + "（存储桶可能仍允许公开读取）";
                                    log.warn("对象存储仍允许匿名读取: provider={}, bucket={}, status={}", config.provider(), config.bucket(), anonymousStatus);
                                }
                            } else {
                                message = "上传与预签名读取成功，未获取到公开地址，匿名读取探测已跳过";
                            }
                        } catch (BusinessException exception) {
                            throw exception;
                        } catch (RuntimeException | java.io.IOException | InterruptedException exception) {
                            if (exception instanceof InterruptedException) {
                                Thread.currentThread().interrupt();
                            }
                            log.warn("对象存储读取探测跳过: provider={}, bucket={}", config.provider(), config.bucket(), exception);
                            message = "上传与预签名生成成功，但当前服务网络无法回连存储域名，读取探测已跳过";
                        }
                        return new PersistenceDtos.ObjectStorageFile(
                                config.provider(), signedUrl, key, config.bucket(), config.region(),
                                (long) data.length, mimeType, formatTime(testedAt),
                                readCheckStatus, anonymousCheckStatus, message);
                    } finally {
                        // 连通性测试对象随即删除，避免未保存的配置留下无人计量的测试文件。
                        try {
                            objectStorageService.deletePrivateObject(config, key);
                        } catch (RuntimeException exception) {
                            log.warn("清理对象存储连通性测试对象失败: provider={}, key={}", config.provider(), key, exception);
                        }
                    }
                }).subscribeOn(Schedulers.boundedElastic())
                .doOnSuccess(file -> log.info("对象存储测试完成: provider={}, bucket={}, region={}, key={}, readCheck={}, anonymousCheck={}",
                        config.provider(), config.bucket(), config.region(), key, file.readCheckStatus(), file.anonymousCheckStatus()))
                .doOnError(error -> log.error("对象存储测试上传失败: provider={}, bucket={}, region={}", config.provider(), config.bucket(), config.region(), error));
    }

    /**
     * 发起一次无凭据的 HTTP 探测，读取响应状态码。
     *
     * @param url String 探测地址
     * @param method String 请求方法
     * @return int 响应状态码
     */
    int httpStatus(String url, String method) throws java.io.IOException, InterruptedException {
        var request = java.net.http.HttpRequest.newBuilder(java.net.URI.create(url))
                .timeout(java.time.Duration.ofSeconds(10))
                .method(method, java.net.http.HttpRequest.BodyPublishers.noBody())
                .build();
        return java.net.http.HttpClient.newHttpClient().send(request, java.net.http.HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    /**
     * 登记远程媒体
     *
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> registerRemoteMedia(PersistenceDtos.RegisterRemoteMediaRequest input) {
        // 远程媒体只登记URL和元数据，不执行文件上传。
        if (!StringUtils.hasText(input.sourceUrl())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.remoteURLIsRequired")));
        }
        if ("audio".equalsIgnoreCase(input.kind())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.uploadAudioToValidateItsFormatAndDuration")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> registerRemoteMediaForUser(userId, input));
    }

    /**
     * 为指定用户登记远程媒体
     *
     * @param userId Long 用户ID
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> registerRemoteMediaForUser(Long userId, PersistenceDtos.RegisterRemoteMediaRequest input) {
        // AI异步任务没有请求上下文时，通过显式用户ID登记第三方返回的原始媒体URL，不上传对象存储。
        if (!StringUtils.hasText(input.sourceUrl())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.remoteURLIsRequired")));
        }
        if ("audio".equalsIgnoreCase(input.kind())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.uploadAudioToValidateItsFormatAndDuration")));
        }
        String sourceUrl = input.sourceUrl().trim();
        return aiHttpClient.validateRemoteMediaUrl(sourceUrl)
                .then(saveRemoteMediaForUser(userId, input));
    }

    /**
     * 保存远程媒体记录。
     *
     * @param userId Long 媒体归属用户ID
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 已保存的媒体信息
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> saveRemoteMediaForUser(Long userId, PersistenceDtos.RegisterRemoteMediaRequest input) {
        return Mono.defer(() -> {
            String kind = normalizeMediaKind(input.kind());
            String storageKey = firstNonEmpty(input.storageKey(), kind + ":" + newId());
            JSONObject metadata = input.metadata() == null ? new JSONObject() : JSON.parseObject(toJson(input.metadata()));
            PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, kind, input.sourceUrl().trim(), null, null, null, firstNonEmpty(input.mimeType(), "application/octet-stream"), input.bytes() == null ? 0L : input.bytes(), input.width(), input.height(), input.durationMs(), metadata);
            return repository.saveMedia(record).then(mediaResponse(record));
        });
    }

    /**
     * 保存AI生成媒体
     *
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param data byte[] 媒体字节
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMedia(String kind, String fileName, String mimeType, byte[] data, Integer width, Integer height, Integer durationMs) {
        // 默认使用当前登录用户保存生成媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> storeGeneratedMediaForUser(userId, kind, fileName, mimeType, data, width, height, durationMs));
    }

    /**
     * 为指定用户保存AI生成媒体
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param data byte[] 媒体字节
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaForUser(Long userId, String kind, String fileName, String mimeType, byte[] data, Integer width, Integer height, Integer durationMs) {
        return storeGeneratedMediaForUser(userId, kind, fileName, mimeType, data, width, height, durationMs, null);
    }

    /**
     * 为指定用户保存AI生成媒体，同时记录上游返回的原始链接
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param data byte[] 媒体字节
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param sourceUrl String 上游返回的原始链接，base64或二进制结果为null
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaForUser(Long userId, String kind, String fileName, String mimeType, byte[] data, Integer width, Integer height, Integer durationMs, String sourceUrl) {
        // AI异步任务可能脱离请求线程，但始终使用全站默认对象存储。
        return getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> {
            String normalizedKind = normalizeMediaKind(kind);
            String storageKey = normalizedKind + ":" + newId();
            String objectKey = buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
            String storedMimeType = firstNonEmpty(mimeType, "application/octet-stream");
            return captureVideoCover(objectStorageConfig, normalizedKind, data, fileName)
                    .flatMap(coverObjectKey -> putObject(objectStorageConfig, objectKey, data, storedMimeType,
                            StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "generated"))
                            .flatMap(publicUrl -> finishGeneratedMedia(objectStorageConfig, userId, storageKey, normalizedKind, sourceUrl, publicUrl, objectKey, storedMimeType, data.length, width, height, durationMs, coverObjectKey))
                            .onErrorResume(error -> discardVideoCover(objectStorageConfig.id(), coverObjectKey).then(Mono.error(error))));
        });
    }

    /**
     * 为指定用户从本地文件保存生成媒体。
     * <p>
     * 视频合成任务使用此方法流式上传FFmpeg输出文件，避免将完整成片加载到JVM堆内存。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaFileForUser(
            Long userId, String kind, String fileName, String mimeType, Path file, Integer width, Integer height, Integer durationMs) {
        return storeGeneratedMediaFileForUser(userId, kind, fileName, mimeType, file, width, height, durationMs, null);
    }

    /**
     * 为指定用户从本地文件保存生成媒体，同时记录上游返回的原始链接。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param sourceUrl String 上游返回的原始链接，base64或二进制结果为null
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaFileForUser(
            Long userId, String kind, String fileName, String mimeType, Path file, Integer width, Integer height, Integer durationMs, String sourceUrl) {
        return getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> Mono.fromCallable(() -> Files.size(file))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(bytes -> {
                    String normalizedKind = normalizeMediaKind(kind);
                    String storageKey = normalizedKind + ":" + newId();
                    String objectKey = buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
                    String storedMimeType = firstNonEmpty(mimeType, "application/octet-stream");
                    return captureVideoCover(objectStorageConfig, normalizedKind, file)
                            .flatMap(coverObjectKey -> putObject(objectStorageConfig, objectKey, file, storedMimeType,
                                    StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "generated"))
                                    .flatMap(publicUrl -> finishGeneratedMedia(objectStorageConfig, userId, storageKey, normalizedKind, sourceUrl, publicUrl, objectKey, storedMimeType, bytes, width, height, durationMs, coverObjectKey))
                                    .onErrorResume(error -> discardVideoCover(objectStorageConfig.id(), coverObjectKey).then(Mono.error(error))));
                }));
    }

    /**
     * 为指定用户保存带固定存储键的派生媒体。
     * @param userId Long 媒体所属用户
     * @param storageKey String 稳定派生存储键
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param durationMs Integer 媒体时长
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeDerivedMediaFileForUser(
            Long userId, String storageKey, String kind, String fileName, String mimeType, Path file, Integer durationMs) {
        return storeDerivedMediaFileForUser(userId, storageKey, kind, fileName, mimeType, file, null, null, durationMs);
    }

    /**
     * 为指定用户保存带固定存储键的派生媒体，支持写入宽高并在视频时自动截取封面。
     *
     * @param userId Long 媒体所属用户
     * @param storageKey String 稳定派生存储键
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param width Integer 媒体宽度，可为空
     * @param height Integer 媒体高度，可为空
     * @param durationMs Integer 媒体时长，可为空
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeDerivedMediaFileForUser(
            Long userId, String storageKey, String kind, String fileName, String mimeType, Path file,
            Integer width, Integer height, Integer durationMs) {
        return getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> Mono.fromCallable(() -> Files.size(file))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(bytes -> {
                    String normalizedKind = normalizeMediaKind(kind);
                    String objectKey = buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
                    log.info("保存派生媒体到对象存储: userId={}, storageKey={}, objectKey={}, bytes={}, mimeType={}",
                            userId, storageKey, objectKey, bytes, mimeType);
                    Mono<String> coverMono = "video".equals(normalizedKind)
                            ? captureVideoCover(objectStorageConfig, normalizedKind, file)
                            : Mono.just("");
                    return Mono.usingWhen(
                            coverMono,
                            coverObjectKey -> putObject(objectStorageConfig, objectKey, file, firstNonEmpty(mimeType, "application/octet-stream"),
                                    StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "generated"))
                                    .flatMap(publicUrl -> {
                                        JSONObject metadata = uploadMediaMetadata(null, normalizedKind, coverObjectKey);
                                        PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, normalizedKind, null, publicUrl, objectKey,
                                                objectStorageConfig, mimeType, bytes, width, height, durationMs, metadata);
                                        return saveUploadedMedia(record)
                                                .doOnSuccess(ignored -> log.info("派生媒体记录保存成功: userId={}, storageKey={}, objectKey={}", userId, storageKey, objectKey));
                                    }),
                            coverObjectKey -> Mono.empty(),
                            (coverObjectKey, error) -> discardVideoCover(objectStorageConfig.id(), coverObjectKey),
                            coverObjectKey -> discardVideoCover(objectStorageConfig.id(), coverObjectKey));
                }));
    }

    /**
     * 解析媒体可读取地址，私有对象现签，远程媒体回退来源地址。
     *
     * @param record MediaFileRecord 媒体记录
     * @param purpose MediaAccessService.Purpose 用途
     * @return Mono<String> 可读取地址
     */
    private Mono<String> readableUrl(PersistenceRecords.MediaFileRecord record, MediaAccessService.Purpose purpose) {
        return mediaAccessService.sign(record, purpose).map(MediaAccessService.Access::url).filter(StringUtils::hasText);
    }

    /**
     * 批量换取当前用户媒体的临时读地址。
     *
     * @param storageKeys List<String> 媒体存储键
     * @return Mono<MediaAccessResponse> 读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchMediaAccess(List<String> storageKeys) {
        return batchMediaAccess(storageKeys, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 批量换取当前用户媒体的列表缩略图地址。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键
     * @return Mono&lt;MediaAccessResponse&gt; 缩略图读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchListThumbnailAccess(List<String> storageKeys) {
        return batchMediaAccess(storageKeys, MediaAccessService.Purpose.LIST_THUMBNAIL);
    }

    /**
     * 批量换取资产卡片封面地址。支持的对象存储会在读取时把长边缩到 960 像素。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键
     * @return Mono&lt;MediaAccessResponse&gt; 封面读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchCardCoverAccess(List<String> storageKeys) {
        return batchMediaAccess(storageKeys, MediaAccessService.Purpose.CARD_COVER);
    }

    /**
     * 批量换取视频封面的临时读地址。没有封面的历史视频返回空地址。
     *
     * @param storageKeys List&lt;String&gt; 视频媒体存储键
     * @return Mono&lt;MediaAccessResponse&gt; 封面读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchVideoCoverAccess(List<String> storageKeys) {
        List<String> normalized = storageKeys == null ? List.of() : storageKeys.stream()
                .filter(StringUtils::hasText).map(String::trim).distinct().toList();
        if (normalized.isEmpty()) {
            return Mono.just(new PersistenceDtos.MediaAccessResponse(List.of()));
        }
        if (normalized.size() > 200) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次最多换取200个媒体地址"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getMediaBatch(userId, normalized).collectList()
                        .flatMap(records -> {
                            Map<String, PersistenceRecords.MediaFileRecord> byKey = new LinkedHashMap<>();
                            records.forEach(record -> byKey.put(record.getStorageKey(), record));
                            return Flux.fromIterable(normalized)
                                    .concatMap(key -> videoCoverAccess(byKey.get(key), key))
                                    .collectList()
                                    .map(PersistenceDtos.MediaAccessResponse::new);
                        }));
    }

    /**
     * 按存储键批量签发视频封面的临时读地址，不限定用户。
     * <p>
     * 供已经完成数据权限校验的服务端流程使用，例如积分任务记录按生成结果反查视频封面。
     *
     * @param storageKeys List&lt;String&gt; 视频媒体存储键
     * @return Mono&lt;Map&lt;String, String&gt;&gt; 存储键到封面地址的映射，没有封面时地址为空串
     */
    public Mono<Map<String, String>> videoCoverUrls(List<String> storageKeys) {
        List<String> normalized = storageKeys == null ? List.of() : storageKeys.stream()
                .filter(StringUtils::hasText).map(String::trim).distinct().toList();
        if (normalized.isEmpty()) {
            return Mono.just(Map.of());
        }
        if (normalized.size() > 200) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次最多换取200个媒体地址"));
        }
        return repository.getMediaBatchByKeys(normalized).collectList()
                .flatMap(records -> {
                    Map<String, PersistenceRecords.MediaFileRecord> byKey = new LinkedHashMap<>();
                    records.forEach(record -> byKey.put(record.getStorageKey(), record));
                    return Flux.fromIterable(normalized)
                            .concatMap(key -> videoCoverUrl(byKey.get(key), key))
                            .collectMap(Map.Entry::getKey, Map.Entry::getValue, LinkedHashMap::new);
                });
    }

    /**
     * 签发单条视频封面的临时读地址，没有封面时返回空串。
     *
     * @param record MediaFileRecord 视频媒体记录
     * @param storageKey String 请求中的视频存储键
     * @return Mono&lt;Map.Entry&lt;String, String&gt;&gt; 存储键与封面地址
     */
    private Mono<Map.Entry<String, String>> videoCoverUrl(PersistenceRecords.MediaFileRecord record, String storageKey) {
        String coverObjectKey = videoCoverObjectKey(record);
        if (record == null || !StringUtils.hasText(coverObjectKey) || !StringUtils.hasText(record.getObjectStorageConfigId())) {
            return Mono.just(Map.entry(storageKey, ""));
        }
        return mediaAccessService.signObject(record.getObjectStorageConfigId(), coverObjectKey, "cover.jpg", "image/jpeg", MediaAccessService.Purpose.PREVIEW, false)
                .map(access -> Map.entry(storageKey, access.url()))
                .defaultIfEmpty(Map.entry(storageKey, ""))
                .onErrorResume(error -> {
                    log.error("签发视频封面地址失败: storageKey={}", storageKey, error);
                    return Mono.just(Map.entry(storageKey, ""));
                });
    }

    /**
     * 按用途批量换取当前用户媒体的临时读地址。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键
     * @param purpose MediaAccessService.Purpose 读地址用途
     * @return Mono&lt;MediaAccessResponse&gt; 读地址明细
     */
    private Mono<PersistenceDtos.MediaAccessResponse> batchMediaAccess(List<String> storageKeys, MediaAccessService.Purpose purpose) {
        List<String> normalized = storageKeys == null ? List.of() : storageKeys.stream()
                .filter(StringUtils::hasText).map(String::trim).distinct().toList();
        if (normalized.isEmpty()) {
            return Mono.just(new PersistenceDtos.MediaAccessResponse(List.of()));
        }
        if (normalized.size() > 200) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次最多换取200个媒体地址"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getMediaBatch(userId, normalized).collectList()
                        .flatMap(records -> mediaAccessService.signAll(records, purpose))
                        .map(accesses -> new PersistenceDtos.MediaAccessResponse(normalized.stream().map(key -> {
                            MediaAccessService.Access access = accesses.get(key);
                            return new PersistenceDtos.MediaAccessItem(key, access == null ? "" : access.url(), access == null ? null : access.expiresAt());
                        }).toList())));
    }

    /**
     * 清理存储配置与读地址缓存，配置变更后调用。
     */
    private void invalidateStorageCaches() {
        objectStorageService.invalidatePrivacyChecks();
        mediaAccessService.invalidate();
    }

    /**
     * 查询媒体信息
     *
     * @param storageKey String 媒体存储键
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> getMediaInfo(String storageKey) {
        // 默认按当前用户查询媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> getMediaInfoForUser(userId, storageKey));
    }

    /**
     * 查询指定用户媒体信息
     *
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> getMediaInfoForUser(Long userId, String storageKey) {
        // 媒体查询同时限定用户ID和媒体存储键。
        return getMediaInfoForUser(userId, storageKey, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 查询指定用户媒体信息，并按用途签发读地址。
     *
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @param purpose MediaAccessService.Purpose 读地址用途
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> getMediaInfoForUser(Long userId, String storageKey, MediaAccessService.Purpose purpose) {
        // 媒体查询同时限定用户ID和媒体存储键。
        return repository.getMedia(userId, storageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .flatMap(record -> mediaResponse(record, purpose))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))));
    }

    /**
     * 将指定用户的视频媒体流式下载到本地文件。
     *
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @param target Path 本地目标文件
     * @return Mono<DownloadedMediaFile> 已下载媒体信息
     */
    public Mono<DownloadedMediaFile> downloadVideoMediaToFileForUser(Long userId, String storageKey, Path target) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.videoStorageKeyIsRequired")));
        }
        return repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.videoMediaNotFound"))))
                .flatMap(record -> {
                    if (!"video".equals(normalizeMediaKind(record.getKind()))) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.compositionInputsMustBeVideos")));
                    }
                    String mimeType = firstNonEmpty(record.getMimeType(), "video/mp4");
                    long maximumBytes = Math.max(1L, properties.getAi().getVideoComposition().getMaximumInputBytes());
                    log.info("下载视频合成源媒体: userId={}, storageKey={}", userId, normalizedStorageKey);
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoHasNoDownloadURL"))))
                            .flatMap(sourceUrl -> aiHttpClient.downloadRemoteMediaToFile(sourceUrl, mimeType, target, maximumBytes)
                                    .map(downloaded -> new DownloadedMediaFile(normalizedStorageKey, target, downloaded.mimeType(), downloaded.bytes())));
                });
    }

    /**
     * 将用户音频流式下载到分镜导出的临时文件。
     * @param userId 媒体所属用户
     * @param storageKey 音频媒体键
     * @param target 临时文件
     * @return 已下载的媒体文件
     */
    public Mono<DownloadedMediaFile> downloadAudioMediaToFileForUser(Long userId, String storageKey, Path target) {
        return repository.getMedia(userId, storageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.audioMediaNotFound"))))
                .flatMap(record -> {
                    if (!"audio".equals(normalizeMediaKind(record.getKind()))) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "分镜音轨必须使用音频媒体"));
                    }
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.audioMediaHasNoDownloadURL"))))
                            .flatMap(sourceUrl -> aiHttpClient.downloadRemoteMediaToFile(sourceUrl, firstNonEmpty(record.getMimeType(), "audio/mpeg"),
                                            target, Math.max(1L, properties.getAi().getVideoComposition().getMaximumInputBytes()))
                                    .map(downloaded -> new DownloadedMediaFile(storageKey, target, downloaded.mimeType(), downloaded.bytes())));
                });
    }

    /**
     * 校验指定用户拥有可用于合成的视频媒体。
     *
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @return Mono<Void> 校验结果
     */
    public Mono<Void> validateVideoMediaForUser(Long userId, String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.videoStorageKeyIsRequired")));
        }
        return repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.videoMediaNotFound"))))
                .flatMap(record -> {
                    if (!"video".equals(normalizeMediaKind(record.getKind()))) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.compositionInputsMustBeVideos")));
                    }
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoHasNoDownloadURL"))))
                            .then();
                });
    }

    /**
     * 下载当前用户的已登记媒体。
     * <p>
     * 服务端按媒体存储键读取归属记录，再请求媒体源地址，避免浏览器直连第三方媒体地址时受到跨域限制。
     *
     * @param storageKey String 当前用户的媒体存储键
     * @return Mono<DownloadedMedia> 可下载的媒体内容
     */
    public Mono<PersistenceDtos.DownloadedMedia> downloadMedia(String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))))
                .flatMap(record -> {
                    String defaultMimeType = firstNonEmpty(record.getMimeType(), "application/octet-stream");
                    log.info("开始下载媒体: userId={}, storageKey={}", userId, normalizedStorageKey);
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.mediaHasNoDownloadURL"))))
                            .flatMap(sourceUrl -> aiHttpClient.downloadRemoteBinary(sourceUrl, defaultMimeType)
                                    .map(binary -> {
                                        String mimeType = firstNonEmpty(binary.mimeType(), defaultMimeType);
                                        return new PersistenceDtos.DownloadedMedia(
                                                binary.data(),
                                                mimeType,
                                                "generated-" + normalizeMediaKind(record.getKind()) + mediaFileExtension(mimeType));
                                    }));
                }));
    }

    /**
     * 验证当前用户的成片归属并返回流式下载内容。
     * @param storageKey 成片媒体键
     * @return 媒体数据流
     */
    public Mono<Flux<DataBuffer>> streamVideoMediaForCurrentUser(String storageKey) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, storageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "导出视频媒体不存在")))
                .flatMap(record -> {
                    if (!"video".equals(normalizeMediaKind(record.getKind()))) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "导出媒体不是视频"));
                    }
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "导出视频媒体没有可下载地址")))
                            .map(aiHttpClient::streamRemoteMedia);
                }));
    }

    /**
     * 将当前用户登记的远程媒体下载并转存到默认对象存储。
     *
     * @param storageKey String 当前用户的媒体存储键
     * @return Mono<UploadedMediaResponse> 转存后的媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> uploadRemoteMediaToObjectStorage(String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        log.info("开始转存远程媒体到默认对象存储: storageKey={}", normalizedStorageKey);
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))))
                .flatMap(record -> {
                    if (StringUtils.hasText(record.getObjectStorageKey()) || StringUtils.hasText(record.getObjectStorageUrl())) {
                        return mediaResponse(record);
                    }
                    if (!StringUtils.hasText(record.getSourceUrl())) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.mediaHasNoRemoteURLToStore")));
                    }
                    String originalMimeType = firstNonEmpty(record.getMimeType(), "application/octet-stream");
                    return aiHttpClient.downloadRemoteBinary(record.getSourceUrl(), originalMimeType)
                            .flatMap(binary -> getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> {
                                String mimeType = firstNonEmpty(binary.mimeType(), originalMimeType);
                                String normalizedKind = normalizeMediaKind(record.getKind());
                                String fileName = "generated-" + normalizedKind + mediaFileExtension(mimeType);
                                String objectKey = buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
                                return putObject(objectStorageConfig, objectKey, binary.data(), mimeType,
                                                StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "remoteImport"))
                                        .flatMap(publicUrl -> {
                                            record.setObjectStorageProvider(objectStorageConfig.provider());
                                            record.setObjectStorageConfigId(objectStorageConfig.id());
                                            record.setObjectStorageUrl(publicUrl);
                                            record.setObjectStorageKey(objectKey);
                                            record.setBucket(objectStorageConfig.bucket());
                                            record.setRegion(objectStorageConfig.region());
                                            record.setMimeType(mimeType);
                                            record.setBytes((long) binary.data().length);
                                            return saveUploadedMedia(record)
                                                    .doOnSuccess(ignored -> log.info("远程媒体转存完成: userId={}, storageKey={}", userId, normalizedStorageKey));
                                        });
                            }));
                }));
    }

    /**
     * 根据媒体类型生成文件扩展名。
     *
     * @param mimeType String MIME类型
     * @return String 带点号的文件扩展名
     */
    private String mediaFileExtension(String mimeType) {
        String normalizedMimeType = firstNonEmpty(mimeType).split(";", 2)[0].trim().toLowerCase();
        return switch (normalizedMimeType) {
            case "image/png" -> ".png";
            case "image/jpeg", "image/jpg" -> ".jpg";
            case "image/webp" -> ".webp";
            case "image/gif" -> ".gif";
            case "video/webm" -> ".webm";
            case "video/quicktime" -> ".mov";
            case "video/mp4" -> ".mp4";
            case "audio/mpeg", "audio/mp3" -> ".mp3";
            case "audio/wav", "audio/x-wav", "audio/wave" -> ".wav";
            default -> ".bin";
        };
    }

    /**
     * 删除媒体
     *
     * @param storageKeys List<String> 媒体存储键列表
     * @return Mono<Void> 操作结果
     */
    @Transactional
    public Mono<Void> deleteMedia(List<String> storageKeys) {
        return currentUserProvider.currentUserId().flatMap(userId -> deleteMediaForUser(userId, storageKeys));
    }

    /**
     * 删除指定用户的媒体记录。
     * <p>
     * 异步媒体任务没有HTTP请求上下文时，使用任务已保存的用户ID执行归属限定删除。
     *
     * @param userId Long 媒体所属用户ID
     * @param storageKeys List<String> 媒体存储键列表
     * @return Mono<Void> 删除结果
     */
    @Transactional
    /**
     * 按对象地址回收当前空间中已无引用的媒体。地址对不上已登记文件时不处理。
     *
     * @param urls 去掉查询参数后的对象地址
     * @return 回收完成信号
     */
    public Mono<Void> releaseUnreferencedMediaByUrls(List<String> urls) {
        List<String> normalized = urls == null ? List.of() : urls.stream()
                .filter(StringUtils::hasText)
                .map(url -> {
                    String value = url.trim();
                    int query = value.indexOf('?');
                    int hash = value.indexOf('#');
                    int end = query < 0 ? hash : hash < 0 ? query : Math.min(query, hash);
                    return end < 0 ? value : value.substring(0, end);
                })
                .distinct()
                .toList();
        if (normalized.isEmpty()) {
            return Mono.empty();
        }
        return repository.findMediaByUrls(normalized).collectList().flatMap(records -> Flux.fromIterable(records)
                .groupBy(PersistenceRecords.MediaFileRecord::getUserId)
                .concatMap(group -> group.map(PersistenceRecords.MediaFileRecord::getStorageKey).collectList()
                        .flatMap(keys -> deleteMediaForUser(group.key(), keys)))
                .then());
    }

    /**
     * 保存替换快照后，回收旧快照里已经没有引用的媒体。
     *
     * @param userId 媒体所属用户
     * @param previous 保存前快照
     * @param next 保存后快照
     * @return 回收完成信号
     */
    private Mono<Void> releaseRemovedMedia(Long userId, String previous, String next) {
        return deleteMediaForUser(userId, MediaStorageKeys.removed(previous, next));
    }

    public Mono<Void> deleteMediaForUser(Long userId, List<String> storageKeys) {
        if (storageKeys == null || storageKeys.isEmpty()) return Mono.empty();
        List<String> candidates = storageKeys.stream().filter(StringUtils::hasText).map(String::trim).distinct().toList();
        return storageBillingService.referencedMediaKeys(userId, candidates).flatMap(referenced -> {
            List<String> unreferenced = candidates.stream().filter(key -> !referenced.contains(key)).toList();
            return storageBillingService.requestMediaDeletion(userId, unreferenced)
                    .then(repository.deleteUntrackedMedia(userId, unreferenced));
        });
    }

    /**
     * 获取全站默认对象存储配置。
     *
     * @return Mono<ObjectStorageConfig> 全站对象存储配置
     */
    public Mono<PersistenceDtos.ObjectStorageConfig> getPlatformObjectStorageConfig() {
        // 仅在服务端解密密钥，普通用户永远无法读取对象存储密钥。
        return Mono.deferContextual(context -> context.hasKey(TeamScope.STORAGE_KEY)
                ? (context.<String>get(TeamScope.STORAGE_KEY).isBlank()
                    ? Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "任务创建时未选择对象存储"))
                    : context.getOrDefault(TeamScope.IN_FLIGHT_KEY, false)
                        ? repository.getObjectStorageForCleanup(context.get(TeamScope.STORAGE_KEY)).contextWrite(active -> active.put(TeamScope.SYSTEM_KEY, true))
                        : repository.getPlatformObjectStorage(context.get(TeamScope.STORAGE_KEY)))
                : repository.getDefaultPlatformObjectStorage())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToConfigureDefaultObjectStorage"))))
                .flatMap(record -> decryptObjectStorage(record).map(config -> {
            try {
                objectStorageService.validate(config);
            } catch (BusinessException exception) {
                log.info("全站默认对象存储配置不完整: storageId={}", record.getStorageId());
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.askTheAdministratorToCompleteDefaultObjectStorageConfiguration"));
            }
            return config;
        }));
    }

    /**
     * 按已保存的配置标识读取原文使用的对象存储配置。
     * @param storageId String 存储配置标识
     * @return Mono<ObjectStorageConfig> 解密后的服务端配置
     */
    public Mono<PersistenceDtos.ObjectStorageConfig> getPlatformObjectStorageConfig(String storageId) {
        return repository.getPlatformObjectStorage(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "原文对象存储配置已不存在")))
                .flatMap(this::decryptObjectStorage);
    }

    /**
     * 为待删除实际对象读取原存储，停用的配置也必须完成清理。
     * @param storageId 原配置标识
     * @return 服务端解密后的原存储
     */
    public Mono<PersistenceDtos.ObjectStorageConfig> getObjectStorageForCleanup(String storageId) {
        return repository.getObjectStorageForCleanup(storageId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "待清理对象的原存储配置不存在")))
                .flatMap(this::decryptObjectStorage);
    }

    /**
     * 读取上传文件内容
     *
     * @param file FilePart 上传文件
     * @return Mono<byte[]> 文件字节
     */
    private Mono<byte[]> readFilePart(FilePart file) {
        // 将WebFlux上传文件聚合为字节数组，便于后续对象存储上传。
        return DataBufferUtils.join(file.content()).map(dataBuffer -> {
            try {
                byte[] bytes = new byte[dataBuffer.readableByteCount()];
                dataBuffer.read(bytes);
                return bytes;
            } finally {
                DataBufferUtils.release(dataBuffer);
            }
        });
    }

    /**
     * 保存新上传对象的业务记录，失败或取消时持久化删除请求，避免文件不可见却持续占用容量。
     * @param record 新上传对象对应的媒体记录
     * @return 保存后的媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> saveUploadedMedia(PersistenceRecords.MediaFileRecord record) {
        return Mono.usingWhen(Mono.just(record), value -> repository.saveMedia(value).then(mediaResponse(value)),
                value -> Mono.empty(),
                (value, error) -> storageBillingService.requestObjectDeletion(value.getObjectStorageConfigId(), value.getObjectStorageKey()),
                value -> storageBillingService.requestObjectDeletion(value.getObjectStorageConfigId(), value.getObjectStorageKey()));
    }

    /**
     * 上传对象到对象存储
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象Key
     * @param data byte[] 文件字节
     * @param mimeType String MIME类型
     * @param metadata 已确认的文件元数据
     * @return Mono<String> 公开访问URL
     */
    private Mono<String> putObject(PersistenceDtos.ObjectStorageConfig config, String key, byte[] data, String mimeType, com.novanovastudio.dto.StorageFileDtos.Metadata metadata) {
        // COS上传使用阻塞HttpClient，放入boundedElastic执行。
        return storageBillingService.storeObject(config, key, data.length, metadata, () -> {
            String url = objectStorageService.putObject(config, key, new java.io.ByteArrayInputStream(data), data.length, mimeType);
            if (!StringUtils.hasText(url)) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "对象存储上传未返回公开访问地址");
            return url;
        }).flatMap(url -> requireUploadedObjectUrl(url, key));
    }

    /**
     * 将本地文件流式上传到对象存储。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象Key
     * @param file Path 本地文件
     * @param mimeType String MIME类型
     * @param metadata 已确认的文件元数据
     * @return Mono<String> 公开访问URL
     */
    private Mono<String> putObject(PersistenceDtos.ObjectStorageConfig config, String key, Path file, String mimeType, com.novanovastudio.dto.StorageFileDtos.Metadata metadata) {
        return Mono.fromCallable(() -> Files.size(file)).subscribeOn(Schedulers.boundedElastic()).flatMap(bytes ->
                storageBillingService.storeObject(config, key, bytes, metadata, () -> {
                    try (InputStream inputStream = Files.newInputStream(file)) {
                        String url = objectStorageService.putObject(config, key, inputStream, bytes, mimeType);
                        if (!StringUtils.hasText(url)) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "对象存储上传未返回公开访问地址");
                        return url;
                    }
                })).flatMap(url -> requireUploadedObjectUrl(url, key));
    }

    /** 创建对象存储空地址错误，避免上传适配器返回null时静默结束响应式链路。 */
    private <T> Mono<T> uploadedObjectUrlMissing(String objectKey) {
        log.error("对象存储上传未返回公开访问地址: key={}", objectKey);
        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.uploadSucceededWithoutAPublicURL")));
    }

    /** 校验对象存储上传结果，避免空地址被响应式链路转换为空信号。 */
    private Mono<String> requireUploadedObjectUrl(String url, String objectKey) {
        if (!StringUtils.hasText(url)) {
            return uploadedObjectUrlMissing(objectKey);
        }
        String normalizedUrl = url.trim();
        log.info("对象存储上传成功: key={}, url={}", objectKey, normalizedUrl);
        return Mono.just(normalizedUrl);
    }

    /**
     * 流式下载到本地的视频媒体信息。
     *
     * @param storageKey String 媒体存储键
     * @param path Path 本地文件路径
     * @param mimeType String MIME类型
     * @param bytes Long 文件字节数
     */
    public record DownloadedMediaFile(String storageKey, Path path, String mimeType, Long bytes) {
    }

    /**
     * 保存已上传的生成媒体。视频封面键写入元数据；保存失败时封面对象一并进入删除队列。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @param kind String 媒体类型
     * @param sourceUrl String 上游原始链接
     * @param publicUrl String 对象公开地址
     * @param objectKey String 对象键
     * @param mimeType String MIME类型
     * @param bytes long 文件字节数
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param coverObjectKey String 封面对象键，没有封面时为空
     * @return Mono&lt;UploadedMediaResponse&gt; 媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> finishGeneratedMedia(
            PersistenceDtos.ObjectStorageConfig config, Long userId, String storageKey, String kind, String sourceUrl,
            String publicUrl, String objectKey, String mimeType, long bytes, Integer width, Integer height, Integer durationMs, String coverObjectKey) {
        PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, kind, sourceUrl, publicUrl, objectKey, config, mimeType, bytes, width, height, durationMs, videoCoverMetadata(coverObjectKey));
        Mono<PersistenceDtos.UploadedMediaResponse> saved = saveUploadedMedia(record);
        if (!StringUtils.hasText(coverObjectKey)) {
            return saved;
        }
        return saved.onErrorResume(error -> discardVideoCover(config.id(), coverObjectKey).then(Mono.error(error)));
    }

    /**
     * 从视频字节截取封面并上传。截帧失败时返回空键，不影响视频本身保存。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param kind String 媒体类型
     * @param data byte[] 视频字节
     * @param fileName String 文件名
     * @return Mono&lt;String&gt; 封面对象键，没有封面时为空
     */
    private Mono<String> captureVideoCover(PersistenceDtos.ObjectStorageConfig config, String kind, byte[] data, String fileName) {
        if (!"video".equals(kind) || data == null || data.length == 0) {
            return Mono.just("");
        }
        return Mono.fromCallable(() -> {
                    Path input = Files.createTempFile("novanova-generated-video-", ".mp4");
                    try {
                        Files.write(input, data);
                        return input;
                    } catch (Exception exception) {
                        deleteCoverSource(input);
                        throw exception;
                    }
                }).subscribeOn(Schedulers.boundedElastic())
                .flatMap(input -> captureVideoCover(config, kind, input).doFinally(signal -> deleteCoverSource(input)))
                .onErrorResume(error -> {
                    log.error("准备视频封面截帧失败", error);
                    return Mono.just("");
                });
    }

    /**
     * 从本地视频截取封面并上传。截帧失败时返回空键，不影响视频本身保存。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param kind String 媒体类型
     * @param video Path 本地视频
     * @return Mono&lt;String&gt; 封面对象键，没有封面时为空
     */
    private Mono<String> captureVideoCover(PersistenceDtos.ObjectStorageConfig config, String kind, Path video) {
        if (!"video".equals(kind)) {
            return Mono.just("");
        }
        return Mono.fromCallable(() -> {
                    byte[] frame = VideoCoverExtractor.extract(video, properties.getAi().getVideoComposition().getFfmpegExecutable());
                    if (frame == null || frame.length == 0) {
                        return Optional.<ImageCompressor.CompressedImage>empty();
                    }
                    ImageCompressor.CompressedImage compressed = ImageCompressor.compress(frame, "image/jpeg", "cover.jpg");
                    return compressed.data() == null || compressed.data().length == 0 ? Optional.<ImageCompressor.CompressedImage>empty() : Optional.of(compressed);
                }).subscribeOn(Schedulers.boundedElastic())
                .flatMap(compressed -> {
                    if (compressed.isEmpty()) {
                        return Mono.just("");
                    }
                    ImageCompressor.CompressedImage cover = compressed.get();
                    String coverObjectKey = buildObjectKey(config, "image", cover.fileName(), cover.mimeType());
                    return putObject(config, coverObjectKey, cover.data(), cover.mimeType(),
                            StorageFileService.describe("cover.jpg", "image", cover.mimeType(), "generated"))
                            .doOnNext(ignored -> log.info("视频封面已保存: coverObjectKey={}, bytes={}", coverObjectKey, cover.data().length))
                            .thenReturn(coverObjectKey)
                            .onErrorResume(error -> {
                                log.error("保存视频封面失败: coverObjectKey={}", coverObjectKey, error);
                                return discardVideoCover(config.id(), coverObjectKey).thenReturn("");
                            });
                })
                .onErrorResume(error -> {
                    log.error("截取或保存视频封面失败", error);
                    return Mono.just("");
                });
    }

    /**
     * 把封面对象键写入媒体元数据。
     *
     * @param coverObjectKey String 封面对象键
     * @return JSONObject 元数据，没有封面时返回 null
     */
    private JSONObject videoCoverMetadata(String coverObjectKey) {
        if (!StringUtils.hasText(coverObjectKey)) {
            return null;
        }
        JSONObject metadata = new JSONObject();
        metadata.put("coverObjectKey", coverObjectKey);
        return metadata;
    }

    /**
     * 读取媒体记录上的视频封面对象键。
     *
     * @param record MediaFileRecord 媒体记录
     * @return String 封面对象键，没有时为空
     */
    private String videoCoverObjectKey(PersistenceRecords.MediaFileRecord record) {
        if (record == null || !StringUtils.hasText(record.getMetadata())) {
            return "";
        }
        try {
            JSONObject metadata = JSON.parseObject(record.getMetadata());
            return metadata == null ? "" : firstNonEmpty(metadata.getString("coverObjectKey"));
        } catch (Exception exception) {
            log.error("读取视频封面键失败: storageKey={}", record.getStorageKey(), exception);
            return "";
        }
    }

    /**
     * 签发一条视频封面临时地址。没有封面时返回空地址。
     *
     * @param record MediaFileRecord 视频媒体记录
     * @param storageKey String 请求中的视频存储键
     * @return Mono&lt;MediaAccessItem&gt; 封面地址
     */
    private Mono<PersistenceDtos.MediaAccessItem> videoCoverAccess(PersistenceRecords.MediaFileRecord record, String storageKey) {
        String coverObjectKey = videoCoverObjectKey(record);
        if (record == null || !StringUtils.hasText(coverObjectKey) || !StringUtils.hasText(record.getObjectStorageConfigId())) {
            return Mono.just(new PersistenceDtos.MediaAccessItem(storageKey, "", null));
        }
        return mediaAccessService.signObject(record.getObjectStorageConfigId(), coverObjectKey, "cover.jpg", "image/jpeg", MediaAccessService.Purpose.PREVIEW, false)
                .map(access -> new PersistenceDtos.MediaAccessItem(storageKey, access.url(), access.expiresAt()))
                .defaultIfEmpty(new PersistenceDtos.MediaAccessItem(storageKey, "", null))
                .onErrorResume(error -> {
                    log.error("签发视频封面地址失败: storageKey={}", storageKey, error);
                    return Mono.just(new PersistenceDtos.MediaAccessItem(storageKey, "", null));
                });
    }

    /**
     * 封面上传成功但视频记录没有保存时，把封面送入删除队列。
     *
     * @param storageId String 存储配置标识
     * @param coverObjectKey String 封面对象键
     * @return Mono&lt;Void&gt; 完成信号
     */
    private Mono<Void> discardVideoCover(String storageId, String coverObjectKey) {
        if (!StringUtils.hasText(storageId) || !StringUtils.hasText(coverObjectKey)) {
            return Mono.empty();
        }
        return storageBillingService.requestObjectDeletion(storageId, coverObjectKey)
                .onErrorResume(error -> {
                    log.error("登记视频封面删除失败: coverObjectKey={}", coverObjectKey, error);
                    return Mono.empty();
                });
    }

    /**
     * 删除截帧用的临时视频。
     *
     * @param input Path 临时文件
     */
    private void deleteCoverSource(Path input) {
        try {
            Files.deleteIfExists(input);
        } catch (java.io.IOException exception) {
            log.error("清理截帧临时视频失败: file={}", input, exception);
        }
    }

    /**
     * 构建媒体记录
     *
     * @param userId Long 用户ID
     * @param storageKey String 存储键
     * @param kind String 类型
     * @param sourceUrl String 远程URL
     * @param objectStorageUrl String 对象存储URL
     * @param objectStorageKey String 对象存储键
     * @param objectStorageConfig ObjectStorageConfig 对象存储配置
     * @param mimeType String MIME类型
     * @param bytes Long 文件大小
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长
     * @param metadata JSONObject 元数据
     * @return MediaFileRecord 媒体记录
     */
    private PersistenceRecords.MediaFileRecord buildMediaRecord(Long userId, String storageKey, String kind, String sourceUrl, String objectStorageUrl, String objectStorageKey, PersistenceDtos.ObjectStorageConfig objectStorageConfig, String mimeType, Long bytes, Integer width, Integer height, Integer durationMs, JSONObject metadata) {
        // 将接口入参归一化为数据库媒体记录。
        PersistenceRecords.MediaFileRecord record = new PersistenceRecords.MediaFileRecord();
        record.setStorageKey(storageKey);
        record.setUserId(userId);
        record.setKind(kind);
        record.setSourceUrl(sourceUrl);
        record.setObjectStorageProvider(objectStorageConfig == null ? "" : objectStorageConfig.provider());
        record.setObjectStorageConfigId(objectStorageConfig == null ? null : objectStorageConfig.id());
        record.setObjectStorageUrl(objectStorageUrl);
        record.setObjectStorageKey(objectStorageKey);
        record.setBucket(objectStorageConfig == null ? null : objectStorageConfig.bucket());
        record.setRegion(objectStorageConfig == null ? null : objectStorageConfig.region());
        record.setMimeType(firstNonEmpty(mimeType, "application/octet-stream"));
        record.setBytes(bytes == null ? 0L : bytes);
        record.setWidth(width);
        record.setHeight(height);
        record.setDurationMs(durationMs);
        record.setMetadata(metadata == null || metadata.isEmpty() ? "{}" : toJson(metadata));
        record.setStatus(1);
        record.setUpdatedAt(OffsetDateTime.now(ZoneOffset.UTC));
        return record;
    }

    /**
     * 转换媒体响应
     *
     * @param record MediaFileRecord 媒体记录
     * @return Mono<UploadedMediaResponse> 媒体响应，私有存储桶返回预签名地址
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> mediaResponse(PersistenceRecords.MediaFileRecord record) {
        return mediaResponse(record, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 按用途转换媒体响应。
     *
     * @param record MediaFileRecord 媒体记录
     * @param purpose MediaAccessService.Purpose 读地址用途
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> mediaResponse(PersistenceRecords.MediaFileRecord record, MediaAccessService.Purpose purpose) {
        // 已转存媒体额外返回对象存储详情，远程媒体只返回来源URL；sourceUrl始终保留上游原始链接。
        return mediaAccessService.sign(record, purpose).map(access -> {
            String url = firstNonEmpty(access.url(), record.getObjectStorageUrl(), record.getSourceUrl());
            PersistenceDtos.ObjectStorageFile objectStorage = null;
            if (StringUtils.hasText(record.getObjectStorageKey())) {
                objectStorage = new PersistenceDtos.ObjectStorageFile(record.getObjectStorageProvider(), url, record.getObjectStorageKey(), record.getBucket(), record.getRegion(), record.getBytes(), record.getMimeType(), formatTime(record.getUpdatedAt()));
            }
            return new PersistenceDtos.UploadedMediaResponse(record.getStorageKey(), url, record.getBytes(), record.getMimeType(), record.getWidth(), record.getHeight(), record.getDurationMs(), objectStorage, record.getSourceUrl(), access.expiresAt());
        });
    }

    /**
     * 解析快照元数据
     *
     * @param data JSONObject 快照JSON
     * @param label String 标签
     * @return SnapshotMetadata 快照元数据
     */
    private SnapshotMetadata parseSnapshotMetadata(JSONObject data, String label) {
        // 快照类数据必须是JSON对象，并且必须包含ID。
        if (data == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidJSONData"));
        }
        String id = textField(data, "id");
        if (!StringUtils.hasText(id)) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.iDIsRequired", label));
        }
        return new SnapshotMetadata(id, firstNonEmpty(textField(data, "title"), "未命名"));
    }

    /**
     * 加密配置JSON
     *
     * @param data String 配置JSON
     * @return Mono<String> 加密结果
     */
    private Mono<String> encryptSecret(String data) {
        // AES-GCM加密属于CPU操作，放入boundedElastic执行。
        return Mono.fromCallable(() -> SensitiveDataCrypto.encrypt(data, properties.getApp().getSecretKey()))
                .subscribeOn(Schedulers.boundedElastic()).onErrorMap(exception -> {
            if (exception instanceof BusinessException) {
                return exception;
            }
            log.error("加密敏感配置失败", exception);
            return new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToEncryptSensitiveConfiguration", exception.getMessage()));
        });
    }

    /**
     * 解密配置JSON
     *
     * @param value String 加密配置
     * @return Mono<String> 配置JSON
     */
    private Mono<String> decryptSecret(String value) {
        // 配置必须带版本前缀，便于后续升级加密格式。
        if (!StringUtils.hasText(value)) {
            return Mono.just("");
        }
        return Mono.fromCallable(() -> SensitiveDataCrypto.decrypt(value, properties.getApp().getSecretKey()))
                .subscribeOn(Schedulers.boundedElastic()).onErrorMap(exception -> {
            if (exception instanceof BusinessException) {
                return exception;
            }
            log.error("解密敏感配置失败", exception);
            return new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToDecryptSensitiveConfiguration", exception.getMessage()));
        });
    }

    /**
     * 构建普通配置JSON
     *
     * @param data JSONObject 原始用户配置
     * @return JSONObject 脱敏后的普通配置
     */
    private JSONObject buildPlainSettingsData(JSONObject data) {
        // 深拷贝后移除所有敏感字段，普通配置以明文JSONB保存。
        JSONObject settings = parseJson(toJson(data));
        JSONObject config = settings.getJSONObject("config");
        if (config != null) {
            config.remove("apiKey");
            config.remove("channels");
        }
        settings.remove("objectStorage");
        settings.remove("objectStorages");
        settings.remove("activeObjectStorageId");
        return settings;
    }

    /**
     * 构建用户AI渠道记录
     *
     * @param userId Long 用户ID
     * @param data JSONObject 原始用户配置
     * @return Mono<List<UserAiChannelRecord>> 渠道记录列表
     */
    private Mono<List<PersistenceRecords.UserAiChannelRecord>> buildUserAiChannelRecords(Long userId, JSONObject data) {
        // 前端服务端虚拟渠道不落用户渠道表。
        JSONArray channels = userChannelArray(data);
        return Flux.range(0, channels.size())
                .concatMap(index -> {
                    JSONObject item = channels.getJSONObject(index);
                    if (item == null || SERVER_CHANNEL_ID.equals(textField(item, "id"))) {
                        return Mono.empty();
                    }
                    return encryptSecret(textField(item, "apiKey")).map(encrypted -> {
                        PersistenceRecords.UserAiChannelRecord record = new PersistenceRecords.UserAiChannelRecord();
                        record.setUserId(userId);
                        record.setChannelId(firstNonEmpty(textField(item, "id"), "channel-" + (index + 1)));
                        record.setName(firstNonEmpty(textField(item, "name"), "渠道 " + (index + 1)));
                        record.setBaseUrl(textField(item, "baseUrl"));
                        record.setApiKeyEncrypted(encrypted);
                        record.setApiFormat(firstNonEmpty(textField(item, "apiFormat"), "openai"));
                        record.setModels(toJsonArrayString(item.getJSONArray("models")));
                        JSONObject modelGroups = item.getJSONObject("modelGroups");
                        record.setModelGroups(modelGroups == null ? "{}" : modelGroups.toJSONString());
                        record.setSortOrder(index);
                        record.setStatus(1);
                        return record;
                    });
                })
                .collectList();
    }

    /**
     * 构建用户对象存储记录
     *
     * @param userId Long 用户ID
     * @param data JSONObject 原始用户配置
     * @return Mono<List<UserObjectStorageRecord>> 对象存储记录列表
     */
    private Mono<List<PersistenceRecords.UserObjectStorageRecord>> buildUserObjectStorageRecords(Long userId, JSONObject data) {
        // 对象存储支持多条配置，第一条或显式选中项作为默认配置。
        JSONArray objectStorages = objectStorageArray(data);
        String activeObjectStorageId = textField(data, "activeObjectStorageId");
        return Flux.range(0, objectStorages.size())
                .concatMap(index -> {
                    JSONObject item = objectStorages.getJSONObject(index);
                    if (item == null) {
                        return Mono.empty();
                    }
                    String storageId = firstNonEmpty(textField(item, "id"), index == 0 ? DEFAULT_OBJECT_STORAGE_ID : "storage-" + (index + 1));
                    return Mono.zip(encryptSecret(textField(item, "accessKey")), encryptSecret(textField(item, "secretKey"))).map(tuple -> {
                        PersistenceRecords.UserObjectStorageRecord record = new PersistenceRecords.UserObjectStorageRecord();
                        record.setUserId(userId);
                        record.setStorageId(storageId);
                        record.setName(firstNonEmpty(textField(item, "name"), "对象存储 " + (index + 1)));
                        record.setProvider(firstNonEmpty(textField(item, "provider"), "tencentCos"));
                        record.setAccessKeyEncrypted(tuple.getT1());
                        record.setSecretKeyEncrypted(tuple.getT2());
                        record.setBucket(textField(item, "bucket"));
                        record.setRegion(textField(item, "region"));
                        record.setEndpoint(textField(item, "endpoint"));
                        record.setDirectory(textField(item, "directory"));
                        record.setPublicBaseUrl(textField(item, "publicBaseUrl"));
                        record.setDefaultStorage(Boolean.TRUE.equals(item.getBoolean("defaultStorage")));
                        record.setLastTestedAt(textField(item, "lastTestedAt"));
                        record.setStatus(1);
                        return record;
                    });
                })
                .collectList()
                .map(records -> normalizeDefaultObjectStorage(records, activeObjectStorageId));
    }

    /**
     * 规范化默认对象存储
     *
     * @param records List<UserObjectStorageRecord> 对象存储记录
     * @param activeObjectStorageId String 当前选中对象存储ID
     * @return List<UserObjectStorageRecord> 规范化后的对象存储记录
     */
    private List<PersistenceRecords.UserObjectStorageRecord> normalizeDefaultObjectStorage(List<PersistenceRecords.UserObjectStorageRecord> records, String activeObjectStorageId) {
        // 当前请求必须且只能有一个默认对象存储；旧请求无默认标记时才按选中项补齐。
        if (records.isEmpty()) {
            return records;
        }
        String defaultStorageId = "";
        for (PersistenceRecords.UserObjectStorageRecord record : records) {
            if (Boolean.TRUE.equals(record.getDefaultStorage())) {
                defaultStorageId = record.getStorageId();
                break;
            }
        }
        if (!StringUtils.hasText(defaultStorageId) && StringUtils.hasText(activeObjectStorageId)) {
            for (PersistenceRecords.UserObjectStorageRecord record : records) {
                if (activeObjectStorageId.equals(record.getStorageId())) {
                    defaultStorageId = record.getStorageId();
                    break;
                }
            }
        }
        if (!StringUtils.hasText(defaultStorageId)) {
            defaultStorageId = records.get(0).getStorageId();
        }
        for (PersistenceRecords.UserObjectStorageRecord record : records) {
            record.setDefaultStorage(defaultStorageId.equals(record.getStorageId()));
        }
        return records;
    }

    /**
     * 解密对象存储记录
     *
     * @param record UserObjectStorageRecord 对象存储记录
     * @return Mono<ObjectStorageConfig> 对象存储配置
     */
    private Mono<PersistenceDtos.ObjectStorageConfig> decryptObjectStorage(PersistenceRecords.UserObjectStorageRecord record) {
        // 访问密钥和SecretKey分别解密后还原为业务配置。
        return Mono.zip(decryptSecret(record.getAccessKeyEncrypted()), decryptSecret(record.getSecretKeyEncrypted()))
                .map(tuple -> new PersistenceDtos.ObjectStorageConfig(record.getProvider(), tuple.getT1(), tuple.getT2(), record.getBucket(), record.getRegion(), record.getEndpoint(), record.getDirectory(), record.getPublicBaseUrl(), record.getStorageId(), record.getName(), record.getLastTestedAt(), record.getDefaultStorage()));
    }

    /**
     * 读取用于签发读地址的全部对象存储配置，包含其他团队的配置，仅供服务端内部签名使用。
     *
     * @return Mono<List<ObjectStorageConfig>> 对象存储配置列表
     */
    public Mono<List<PersistenceDtos.ObjectStorageConfig>> listSigningObjectStorageConfigs() {
        return repository.listPlatformObjectStorages().concatMap(this::decryptObjectStorage).collectList();
    }

    /**
     * 查询全站对象存储响应列表。
     *
     * @return Mono<List<JSONObject>> 全站对象存储JSON列表
     */
    public Mono<List<JSONObject>> getPlatformObjectStorages() {
        // 管理员配置接口需要完整对象存储信息，密钥只在管理员鉴权后返回。
        return TeamScope.current().flatMap(scope -> repository.listPlatformObjectStorages().concatMap(record -> {
            if (scope.teamId() == 0 || java.util.Objects.equals(record.getTeamId(), scope.teamId())) return decryptObjectStorage(record).map(config -> {
                JSONObject item = JSON.parseObject(JSON.toJSONString(config)); item.put("ownerTeamId", record.getTeamId()); return item;
            });
            JSONObject item = new JSONObject();
            item.put("id", record.getStorageId()); item.put("name", record.getName()); item.put("provider", record.getProvider());
            item.put("ownerTeamId", record.getTeamId()); item.put("readOnly", true);
            return Mono.just(item);
        }).collectList());
    }

    /**
     * 读取请求中的AI渠道数组
     *
     * @param data JSONObject 原始用户配置
     * @return JSONArray AI渠道数组
     */
    private JSONArray userChannelArray(JSONObject data) {
        // 渠道位于config.channels嵌套结构中。
        JSONObject config = data == null ? null : data.getJSONObject("config");
        JSONArray channels = config == null ? null : config.getJSONArray("channels");
        return channels == null ? new JSONArray() : channels;
    }

    /**
     * 读取请求中的对象存储数组
     *
     * @param data JSONObject 原始用户配置
     * @return JSONArray 对象存储数组
     */
    private JSONArray objectStorageArray(JSONObject data) {
        // 新结构优先读取objectStorages，旧结构则把objectStorage包装为单元素数组。
        JSONArray objectStorages = data == null ? null : data.getJSONArray("objectStorages");
        if (objectStorages != null && !objectStorages.isEmpty()) {
            return objectStorages;
        }
        JSONObject objectStorage = data == null ? null : data.getJSONObject("objectStorage");
        JSONArray array = new JSONArray();
        if (objectStorage != null && !objectStorage.isEmpty()) {
            array.add(objectStorage);
        }
        return array;
    }

    /**
     * 转换JSON数组字符串
     *
     * @param values JSONArray JSON数组
     * @return String JSON数组字符串
     */
    private String toJsonArrayString(JSONArray values) {
        // 空模型列表按空数组保存。
        return JSON.toJSONString(values == null ? new JSONArray() : values);
    }

    /**
     * 解析字符串列表
     *
     * @param value String JSON数组字符串
     * @return List<String> 字符串列表
     */
    private List<String> parseStringList(String value) {
        try {
            // 渠道模型列表按字符串数组处理。
            return JSON.parseObject(StringUtils.hasText(value) ? value : "[]", new TypeReference<List<String>>() {
            });
        } catch (Exception exception) {
            log.error("解析模型列表失败", exception);
            return new ArrayList<>();
        }
    }

    /**
     * 解析JSON
     *
     * @param value String JSON字符串
     * @return JSONObject JSON节点
     */
    private JSONObject parseJson(String value) {
        try {
            // 空字符串按空对象处理，保证前端读取旧空数据时不报错。
            return JSON.parseObject(StringUtils.hasText(value) ? value : "{}");
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToParseJSON", exception.getMessage()));
        }
    }

    /**
     * 转换JSON字符串
     *
     * @param value JSONObject JSON节点
     * @return String JSON字符串
     */
    private String toJson(JSONObject value) {
        try {
            // 空节点按空对象序列化，避免数据库写入null。
            return JSON.toJSONString(value == null ? new JSONObject() : value);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToSerializeJSON", exception.getMessage()));
        }
    }

    /**
     * 读取字符串字段
     *
     * @param data JSONObject JSON节点
     * @param field String 字段名
     * @return String 字段值
     */
    private String textField(JSONObject data, String field) {
        // 只读取文本形式字段，缺失或null统一返回空字符串。
        String value = data == null ? null : data.getString(field);
        return value == null ? "" : value.trim();
    }

    /**
     * 构建对象Key
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @return String 对象Key
     */
    private String buildObjectKey(PersistenceDtos.ObjectStorageConfig config, String kind, String fileName, String mimeType) {
        // 对象键按目录、媒体类型、日期和随机ID组织，便于后续清理和排查。
        String directory = firstNonEmpty(config.directory(), "novanova-studio").replace("\\", "/").replaceAll("^/+|/+$", "");
        String date = java.time.LocalDate.now().format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE);
        return directory + "/" + mediaFolder(kind) + "/" + date + "/" + newId() + "." + fileExtension(fileName, mimeType, kind);
    }

    /**
     * 规范化媒体类型
     *
     * @param kind String 媒体类型
     * @return String 规范化媒体类型
     */
    private String normalizeMediaKind(String kind) {
        // 未传媒体类型时统一归为普通文件。
        return StringUtils.hasText(kind) ? kind.trim() : "file";
    }

    /**
     * 获取媒体目录
     *
     * @param kind String 媒体类型
     * @return String 媒体目录
     */
    private String mediaFolder(String kind) {
        // 根据媒体类型选择对象存储目录。
        if (kind.contains("image")) return "images";
        if (kind.contains("video")) return "videos";
        return "files";
    }

    /**
     * 获取文件扩展名
     *
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param kind String 媒体类型
     * @return String 文件扩展名
     */
    private String fileExtension(String fileName, String mimeType, String kind) {
        // 优先使用原始文件名中的扩展名（纯字符串操作，避免 Paths.get 在 Windows 上因非法路径字符抛异常）。
        if (StringUtils.hasText(fileName)) {
            // 取最后一个 / 或 \ 之后的部分作为纯文件名，不依赖 Paths.get。
            String name = fileName;
            int lastSep = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
            if (lastSep >= 0) name = name.substring(lastSep + 1);
            int index = name.lastIndexOf('.');
            if (index >= 0 && index + 1 < name.length()) {
                String ext = name.substring(index + 1).toLowerCase();
                // 扩展名过长（>10）说明不是真实文件扩展名，走后续类型推导。
                if (ext.length() <= 10) return ext;
            }
        }
        // 文件名无扩展名时从MIME类型推导。
        if (mimeType != null && mimeType.contains("/")) {
            String extension = mimeType.substring(mimeType.indexOf('/') + 1).replace("jpeg", "jpg").replace("mpeg", "mp3");
            if (StringUtils.hasText(extension)) return extension;
        }
        // 最后按媒体类型给出默认扩展名。
        if (kind.contains("image")) return "png";
        if (kind.contains("video")) return "mp4";
        return "bin";
    }

    /**
     * 生成随机ID
     *
     * @return String 随机ID
     */
    private String newId() {
        // 生成短随机十六进制ID用于存储键和对象键。
        byte[] bytes = new byte[12];
        secureRandom.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    /**
     * 返回第一个非空字符串
     *
     * @param values String[] 候选值
     * @return String 第一个非空字符串
     */
    private String firstNonEmpty(String... values) {
        // 依次返回第一个非空文本。
        for (String value : values) {
            if (StringUtils.hasText(value)) return value.trim();
        }
        return "";
    }

    /**
     * 格式化时间
     *
     * @param value OffsetDateTime 时间
     * @return String 时间字符串
     */
    private String formatTime(OffsetDateTime value) {
        // 对外响应统一输出ISO偏移时间。
        return value == null ? "" : value.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    /**
     * 格式化可空时间。
     *
     * @param value OffsetDateTime 时间
     * @return String ISO偏移时间，未设置时返回null
     */
    private String formatNullableTime(OffsetDateTime value) {
        return value == null ? null : value.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    /**
     * 快照元数据
     *
     * @param id String ID
     * @param title String 标题
     */
    private record SnapshotMetadata(String id, String title) {
    }
}
