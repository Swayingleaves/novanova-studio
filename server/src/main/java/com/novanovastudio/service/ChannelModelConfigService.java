package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.firstNonEmpty;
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
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiImageSizeSupport;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.VideoResolution;
import com.novanovastudio.common.CreditAmounts;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.AudioBillingConfiguration;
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
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.net.URI;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        ChannelModelConfigService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  AI 渠道与模型配置服务，负责渠道、模型配置的增删改查与规范化。
 * @createTime   2026-12-25 00:00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ChannelModelConfigService {

    /** 按次计费单位。 */
    private static final String CREDIT_UNIT_GENERATION = "generation";

    /** 按秒计费单位。 */
    private static final String CREDIT_UNIT_SECOND = "second";

    /** 按百万Token计费单位。 */
    private static final String CREDIT_UNIT_TOKEN = "token";

    /** 按万字符计费单位（仅音频模型支持）。 */
    private static final String CREDIT_UNIT_CHARACTER = "character";

    /** 服务端虚拟渠道ID */
    private static final String SERVER_CHANNEL_ID = "server";

    /** 非视频模型默认同时并发数。 */
    private static final int DEFAULT_REQUEST_CONCURRENCY = 1;

    /** 视频模型默认同时并发数。 */
    private static final int DEFAULT_VIDEO_REQUEST_CONCURRENCY = 10;

    /** 业务仓储 */
    private final PersistenceRepository repository;

    /** 团队资源归属与偏好。 */
    private final TeamRepository teamRepository;

    /** AI任务仓储 */
    private final AiTaskRepository aiTaskRepository;

    /** 外部媒体下载客户端 */
    private final AiHttpClient aiHttpClient;

    /** 模型调用成功率统计服务。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ModelSuccessRateService modelSuccessRateService;

    /** 官方中转站目录与价格同步服务。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private NanaCatalogSyncService nanaCatalogSyncService;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 模型任务执行调度器 */
    private final ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /**
     * 查询全站AI渠道列表
     *
     * @return Mono<List<AiChannelConfig>> AI渠道列表
     */
    public Mono<List<AiTaskDtos.AiChannelConfig>> listChannels() {
        // 渠道由所有管理员共同维护，不再绑定当前管理员账号。
        return TeamScope.current().flatMap(scope -> repository.listPlatformAiChannels().filter(record -> record.getTeamId() == scope.teamId()).concatMap(record -> PersistenceSupport.decryptSecret(properties, record.getApiKeyEncrypted()).map(key -> channelDto(record, key))).collectList()).doOnSuccess(channels -> log.info("读取全站AI渠道列表成功: channels={}", channels.size()));
    }

    /** 创建全站渠道。 */
    public Mono<AiTaskDtos.AiChannelConfig> createChannel(PersistenceDtos.ChannelMutationRequest request) {
        return PersistenceSupport.encryptSecret(properties, request.apiKey()).flatMap(encrypted -> {
            PersistenceRecords.UserAiChannelRecord record = channelRecord(firstNonEmpty(request.id(), UUID.randomUUID().toString()), request, encrypted, null);
            return repository.createPlatformAiChannel(record).thenReturn(channelDto(record, request.apiKey()));
        });
    }

    /** 修改全站渠道。 */
    public Mono<AiTaskDtos.AiChannelConfig> updateChannel(PersistenceDtos.ChannelMutationRequest request) {
        if (!StringUtils.hasText(request.id())) return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.channelIDIsRequired")));
        return PersistenceSupport.requireResourceOwner(teamRepository, "channel", request.id()).then(Mono.defer(() -> repository.getPlatformAiChannel(request.id())
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.channelNotFound"))))
                .flatMap(existing -> (StringUtils.hasText(request.apiKey()) ? PersistenceSupport.encryptSecret(properties, request.apiKey()) : Mono.just(existing.getApiKeyEncrypted()))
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
                                    .then(PersistenceSupport.decryptSecret(properties, encrypted))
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
        return PersistenceSupport.requireResourceOwner(teamRepository, "channel", request.channelId())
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
                    .concatMap(id -> PersistenceSupport.requireResourceOwner(teamRepository, "model", id.trim()))
                    .then();
        } else if (StringUtils.hasText(request.channelId())) {
            authCheck = PersistenceSupport.requireResourceOwner(teamRepository, "channel", request.channelId().trim());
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
        return PersistenceSupport.requireResourceOwner(teamRepository, "channel", channelId).then(Mono.defer(() -> repository.existsPlatformModelConfigByChannel(channelId)
                .flatMap(referenced -> referenced
                        ? Mono.<Void>error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.channelIsReferencedBySiteModelsDeleteLinkedModelsFirst")))
                        : repository.deletePlatformAiChannel(channelId).then())));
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
        return PersistenceSupport.requireResourceOwner(teamRepository, "channel", request.channelId()).then(Mono.defer(() -> repository.getPlatformAiChannel(request.channelId())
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
                    AudioBillingConfiguration audioBillingConfiguration = normalizeAudioBillingConfiguration(
                            request.modelType(), request.audioBillingConfiguration());
                    record.setCapabilities(JSON.toJSONString(capabilities));
                    AudioInputSupport.validateCapability(request.modelType(), capabilities);
                    record.setDefaultModel(false);
                    record.setEnabled(request.enabled() == null || request.enabled());
                    record.setSortOrder(request.sortOrder() == null ? 0 : request.sortOrder());
                    record.setCreditCost(("video".equals(request.modelType()) || "text".equals(request.modelType()))
                            ? BigDecimal.ZERO : request.creditCost() == null ? BigDecimal.ZERO : request.creditCost());
                    record.setCreditUnit(resolveModelCreditUnit(request.modelType(), request.creditUnit(),
                            videoBillingConfiguration, imageBillingConfiguration, audioBillingConfiguration));
                    record.setThinkingEnabled(thinkingEnabled(request.thinkingEnabled()));
                    record.setReasoningEffort(reasoningEffort(request.reasoningEffort()));
                    record.setRequestConcurrency(normalizeRequestConcurrency(request.modelType(), request.requestConcurrency()));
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
                    record.setAudioBillingConfiguration(audioBillingConfiguration == null ? null : JSON.toJSONString(audioBillingConfiguration));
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
        return PersistenceSupport.requireResourceOwner(teamRepository, "model", request.id()).then(Mono.defer(() -> repository.getPlatformAiModelConfig(request.id())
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
                    AudioBillingConfiguration audioBillingConfiguration = normalizeAudioBillingConfiguration(
                            request.modelType(), request.audioBillingConfiguration());
                    AudioInputSupport.validateCapability(request.modelType(), capabilities);
                    record.setModelType(request.modelType());
                    record.setCapabilities(JSON.toJSONString(capabilities));
                    record.setSortOrder(request.sortOrder() == null ? 0 : request.sortOrder());
                    record.setEnabled(enabled);
                    record.setCreditCost(("video".equals(request.modelType()) || "text".equals(request.modelType()))
                            ? BigDecimal.ZERO : request.creditCost() == null ? BigDecimal.ZERO : request.creditCost());
                    record.setCreditUnit(resolveModelCreditUnit(request.modelType(), request.creditUnit(),
                            videoBillingConfiguration, imageBillingConfiguration, audioBillingConfiguration));
                    record.setThinkingEnabled(thinkingEnabled(request.thinkingEnabled()));
                    record.setReasoningEffort(reasoningEffort(request.reasoningEffort()));
                    record.setRequestConcurrency(normalizeRequestConcurrency(
                            request.modelType(),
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
                    record.setAudioBillingConfiguration(audioBillingConfiguration == null ? null : JSON.toJSONString(audioBillingConfiguration));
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
        return PersistenceSupport.requireResourceOwner(teamRepository, "model", id).then(Mono.defer(() -> aiTaskRepository.existsExecutableTasksByModelConfig(id)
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
                normalizeCreditUnit(record.getModelType(), record.getCreditUnit()), normalizeRequestConcurrency(record.getModelType(), record.getRequestConcurrency()),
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
                "image".equals(record.getModelType()) && Boolean.TRUE.equals(record.getEvolinkQualityAsResolution()),
                "audio".equals(record.getModelType()) ? parseAudioBillingConfiguration(record.getAudioBillingConfiguration()) : null);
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
        JSONObject json = PersistenceSupport.parseJson(value);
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
        JSONObject parameters = PersistenceSupport.parseJson(value);
        if (parameters == null) throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.customModelJSONMustBeAnObject"));
        return parameters;
    }

    /**
     * 解析数据库保存的音频多维计费配置。
     *
     * @param value String JSON配置文本
     * @return AudioBillingConfiguration 解析后的配置，未配置时返回null
     */
    private AudioBillingConfiguration parseAudioBillingConfiguration(String value) {
        if (!StringUtils.hasText(value) || "null".equals(value.trim())) return null;
        try {
            return JSON.parseObject(value, AudioBillingConfiguration.class);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "音频模型计费配置格式无效");
        }
    }

    /**
     * 规范化音频模型的多维计费配置（按次/按秒/按百万Token/按万字符及最低预扣）。
     *
     * @param modelType String 模型类型
     * @param configuration AudioBillingConfiguration 请求配置
     * @return AudioBillingConfiguration 规范化结果；非音频模型返回 null；纯按次且无扩展字段时返回 null
     */
    private AudioBillingConfiguration normalizeAudioBillingConfiguration(String modelType, AudioBillingConfiguration configuration) {
        if (!"audio".equals(modelType)) {
            if (configuration != null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "只有音频模型支持配置多维音频计费规则");
            }
            return null;
        }
        if (configuration == null) {
            return null;
        }
        String billingUnit = configuration.effectiveBillingUnit();
        if (!Set.of(CREDIT_UNIT_GENERATION, CREDIT_UNIT_SECOND, CREDIT_UNIT_TOKEN, CREDIT_UNIT_CHARACTER).contains(billingUnit)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "音频计费方式仅支持按次、按秒、按 Token 或按万字符");
        }
        for (BigDecimal amount : Arrays.asList(
                configuration.creditsPerSecond(),
                configuration.inputCreditsPerMillion(),
                configuration.outputCreditsPerMillion(),
                configuration.creditsPerTenThousandCharacters(),
                configuration.minimumPreChargeCredits())) {
            if (amount != null && amount.signum() < 0) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "音频计费单价和最低预扣积分不能小于 0");
            }
        }
        boolean hasExtraFields = configuration.creditsPerSecond() != null
                || configuration.inputCreditsPerMillion() != null
                || configuration.outputCreditsPerMillion() != null
                || configuration.creditsPerTenThousandCharacters() != null
                || configuration.minimumPreChargeCredits() != null;
        if (CREDIT_UNIT_GENERATION.equals(billingUnit) && !hasExtraFields) {
            return null;
        }
        return new AudioBillingConfiguration(
                billingUnit,
                CREDIT_UNIT_SECOND.equals(billingUnit) ? configuration.effectiveCreditsPerSecond() : null,
                CREDIT_UNIT_TOKEN.equals(billingUnit) ? configuration.effectiveInputCreditsPerMillion() : null,
                CREDIT_UNIT_TOKEN.equals(billingUnit) ? configuration.effectiveOutputCreditsPerMillion() : null,
                CREDIT_UNIT_CHARACTER.equals(billingUnit) ? configuration.effectiveCreditsPerTenThousandCharacters() : null,
                CREDIT_UNIT_GENERATION.equals(billingUnit) ? null : configuration.minimumPreChargeCredits());
    }

    /**
     * 决定落库时生效的模型 {@code credit_unit} 字段。
     *
     * @param modelType String 模型类型
     * @param requestedCreditUnit String 请求计费单位
     * @param videoBillingConfiguration VideoBillingConfiguration 规范化后的视频计费配置
     * @param imageBillingConfiguration ImageBillingConfiguration 规范化后的图片计费配置
     * @param audioBillingConfiguration AudioBillingConfiguration 规范化后的音频计费配置
     * @return String 生效计费单位
     */
    private String resolveModelCreditUnit(String modelType, String requestedCreditUnit,
                                          VideoBillingConfiguration videoBillingConfiguration,
                                          ImageBillingConfiguration imageBillingConfiguration,
                                          AudioBillingConfiguration audioBillingConfiguration) {
        if (videoBillingConfiguration != null) {
            return videoBillingConfiguration.billingUnit();
        }
        if (imageBillingConfiguration != null && imageBillingConfiguration.isTokenBilling()) {
            return CREDIT_UNIT_TOKEN;
        }
        if (audioBillingConfiguration != null) {
            return audioBillingConfiguration.effectiveBillingUnit();
        }
        return normalizeCreditUnit(modelType, requestedCreditUnit);
    }

    /**
     * 规范化模型计费单位。
     *
     * @param modelType String 模型类型
     * @param creditUnit String 请求中的计费单位
     * @return String 规范化后的计费单位
     * @throws BusinessException 计费单位不支持或模型类型与计费单位不匹配时抛出
     */
    private String normalizeCreditUnit(String modelType, String creditUnit) {
        if ("text".equals(modelType)) {
            return CREDIT_UNIT_TOKEN;
        }
        String value = StringUtils.hasText(creditUnit) ? creditUnit : CREDIT_UNIT_GENERATION;
        if (!Set.of(CREDIT_UNIT_GENERATION, CREDIT_UNIT_SECOND, CREDIT_UNIT_TOKEN, CREDIT_UNIT_CHARACTER).contains(value)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.billingUnitMustBeGenerationOrSecond"));
        }
        if (CREDIT_UNIT_SECOND.equals(value) && !"video".equals(modelType) && !"audio".equals(modelType)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlyVideoModelsSupportPerSecondBilling"));
        }
        if (CREDIT_UNIT_CHARACTER.equals(value) && !"audio".equals(modelType)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "只有音频模型支持按万字符计费");
        }
        return value;
    }

    /**
     * 规范化模型同时并发数。
     *
     * @param modelType String 模型类型
     * @param requestConcurrency Integer 请求中的模型同时并发数
     * @return int 至少为1的模型同时并发数；视频模型缺省为10，其他模型缺省为1
     */
    private int normalizeRequestConcurrency(String modelType, Integer requestConcurrency) {
        int defaultValue = "video".equals(modelType) ? DEFAULT_VIDEO_REQUEST_CONCURRENCY : DEFAULT_REQUEST_CONCURRENCY;
        int value = requestConcurrency == null ? defaultValue : requestConcurrency;
        if (value < 1) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.modelConcurrencyMustBeAtLeast1"));
        }
        return value;
    }

    /**
     * 判断模型是否使用模型并发队列。
     *
     * @param modelType String 模型类型
     * @return boolean 是否为图片、视频或音频模型
     */
    private boolean isModelQueueType(String modelType) {
        return "image".equals(modelType) || "video".equals(modelType) || "audio".equals(modelType);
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
     * 查询全站AI渠道配置。
     *
     * @return Mono<List<AiChannelConfig>> 全站AI渠道列表
     */
    public Mono<List<AiTaskDtos.AiChannelConfig>> getPlatformAiChannels() {
        // 服务端执行时解密密钥，普通用户接口不会返回该结果。
        return repository.listPlatformAiChannels()
                .filter(record -> !SERVER_CHANNEL_ID.equals(record.getChannelId()))
                .concatMap(record -> PersistenceSupport.decryptSecret(properties, record.getApiKeyEncrypted())
                        .map(apiKey -> channelDto(record, apiKey)))
                .collectList();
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
}
