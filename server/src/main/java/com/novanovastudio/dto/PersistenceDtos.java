package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;

import com.alibaba.fastjson2.JSONObject;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.util.List;
import java.util.Map;
import org.springframework.core.io.buffer.DataBuffer;
import reactor.core.publisher.Flux;

/**
 * @title        PersistenceDtos.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  业务持久化DTO
 * @createTime   2026-06-24 11:02:00
 */
public final class PersistenceDtos {

    /**
     * 禁止实例化
     */
    private PersistenceDtos() {
    }

    /** 渠道标识请求。 */
    public record ChannelIdRequest(@NotBlank(message = "business.channelIDIsRequired") String channelId) {
    }

    /** 渠道创建或修改请求。 */
    public record ChannelMutationRequest(String id, @NotNull(message = "business.channelNameMustNotBeNull") String name,
                                         String baseUrl, String apiKey,
                                         @NotBlank(message = "business.aPIFormatIsRequired") String apiFormat,
                                         List<String> models, Map<String, List<String>> modelGroups, Integer sortOrder,
                                         BigDecimal creditsPerYuan, BigDecimal priceMultiplier,
                                         String priceRoundingMode, Integer priceRoundingScale,
                                         Boolean autoSyncEnabled, Integer syncIntervalMinutes,
                                         String catalogVersion, String catalogSnapshot,
                                         Boolean evolinkCostSettlementEnabled) {

        /** 保持旧调用方不传 evolinkCostSettlementEnabled。 */
        public ChannelMutationRequest(String id, String name, String baseUrl, String apiKey, String apiFormat,
                                      List<String> models, Map<String, List<String>> modelGroups, Integer sortOrder,
                                      BigDecimal creditsPerYuan, BigDecimal priceMultiplier,
                                      String priceRoundingMode, Integer priceRoundingScale,
                                      Boolean autoSyncEnabled, Integer syncIntervalMinutes,
                                      String catalogVersion, String catalogSnapshot) {
            this(id, name, baseUrl, apiKey, apiFormat, models, modelGroups, sortOrder,
                    creditsPerYuan, priceMultiplier, priceRoundingMode, priceRoundingScale,
                    autoSyncEnabled, syncIntervalMinutes, catalogVersion, catalogSnapshot, null);
        }

        /** 保持旧调用方不传官方目录同步字段。 */
        public ChannelMutationRequest(String id, String name, String baseUrl, String apiKey, String apiFormat,
                                      List<String> models, Map<String, List<String>> modelGroups, Integer sortOrder) {
            this(id, name, baseUrl, apiKey, apiFormat, models, modelGroups, sortOrder,
                    null, null, null, null, null, null, null, null);
        }

        /** 保持旧调用方不传模型分组映射。 */
        public ChannelMutationRequest(String id, String name, String baseUrl, String apiKey, String apiFormat,
                                      List<String> models, Integer sortOrder) {
            this(id, name, baseUrl, apiKey, apiFormat, models, null, sortOrder);
        }
    }

    /** 渠道模型拉取请求。 */
    public record ChannelModelRefreshRequest(@NotBlank(message = "business.baseURLIsRequired") String baseUrl,
                                             @NotBlank(message = "business.aPIKeyIsRequired") String apiKey,
                                             @NotBlank(message = "business.aPIFormatIsRequired") String apiFormat) {
    }

    /** 渠道模型拉取响应。 */
    public record ChannelModelRefreshResponse(List<String> models, Map<String, List<String>> modelGroups,
                                              String catalogVersion, String catalogSnapshot) {

        /** 保持旧调用方不传官方目录快照。 */
        public ChannelModelRefreshResponse(List<String> models, Map<String, List<String>> modelGroups) {
            this(models, modelGroups, null, null);
        }

        /** 保持旧调用方使用空模型分组映射。 */
        public ChannelModelRefreshResponse(List<String> models) {
            this(models, Map.of(), null, null);
        }
    }

    /** 手动同步官方渠道目录请求。 */
    public record SyncOfficialChannelRequest(@NotBlank(message = "business.channelIDIsRequired") String channelId,
                                             Boolean applyUpdates) {
    }

    /** 手动同步官方渠道目录响应。 */
    public record SyncOfficialChannelResponse(String channelId, String catalogVersion, String pendingCatalogVersion,
                                              boolean updated, int modelCount, int updatedModels,
                                              int disabledModels, int alertModels, String status, String error) {
    }

    /** 一键开启/关闭模型跟随官方更新请求。 */
    public record EnableOfficialFollowRequest(List<String> modelConfigIds, String channelId, Boolean follow) {
    }

    /** 一键开启/关闭模型跟随官方更新响应。 */
    public record EnableOfficialFollowResponse(int updatedCount, List<ModelConfig> modelConfigs) {
    }

    /**
     * 自定义模型单能力/模式分组配置。
     *
     * @param requestPath String 请求路径或完整地址：以/开头时与渠道baseUrl拼接，以http://或https://开头时直接使用，支持{{taskId}}占位符
     * @param requestMethod String 请求方法，GET或POST，默认POST
     * @param requestModelName String 该模式请求体{{model}}占位符使用的模型名称
     * @param requestTemplate String 请求体JSON模板，支持{{prompt}}等占位符，POST且未配置AI构造提示词时必填
     * @param aiRequestPrompt String AI构造请求体提示词，配置后由Agent按提示词与本次参数生成请求体，替代模板拼接
     * @param responseExample String 响应示例JSON，展示用
     * @param resultPath String 提交响应中媒体地址的点分路径，如data.image.url
     * @param queryPath String 异步查询路径或完整地址：以/开头时与渠道baseUrl拼接，以http://或https://开头时直接使用，支持{{taskId}}或{{task_id}}占位符
     * @param queryMethod String 异步查询方法，GET或POST，默认POST
     * @param queryRequestTemplate String 查询请求体JSON模板，支持{{taskId}}，POST查询且未配置AI构造提示词时必填
     * @param aiQueryPrompt String AI构造查询请求体提示词，配置后由Agent生成查询请求体
     * @param queryResponseExample String 查询响应示例JSON，展示用
     * @param queryResultPath String 查询响应中媒体地址的点分路径
     * @param videoGenerationConstraints VideoGenerationConstraints 自定义视频模式的必填生成限制
     * @param asyncQuery Boolean 是否执行异步查询：true时提交响应按结果路径取出任务ID后轮询查询接口，
     *                   null或false为同步（残留的查询字段原样保留但不生效）
     * @param audioResponseFormat String 音频返回格式，mp3、pcm或wav；非音频模型为null
     * @param audioResultDelivery String 音频结果交付方式：binary为响应体直接是音频，json为按结果路径从JSON取出地址或内容；非音频模型为null
     * @param resultUrlPrefix String 可选结果地址前缀：当接口返回相对路径（如/v1/tasks/...）而非http(s)://完整地址时自动拼接，默认为空
     * @param requestHeaders Map<String, String> 提交请求附加的自定义HTTP请求头，为空时不附加
     * @param queryHeaders Map<String, String> 异步查询轮询附加的自定义HTTP请求头，为空时不附加
     * @param usagePath String 可选 Token 用量 JSON 路径（如 usage 或 data.usage），为空时自动探测顶层 usage
     */
    public record CustomModelGroupConfig(String requestPath, String requestMethod, String requestModelName,
                                         String requestTemplate, String aiRequestPrompt, String responseExample,
                                         String resultPath, String queryPath, String queryMethod,
                                         String queryRequestTemplate, String aiQueryPrompt, String queryResponseExample,
                                         String queryResultPath, VideoGenerationConstraints videoGenerationConstraints,
                                         Boolean asyncQuery, String audioResponseFormat, String audioResultDelivery,
                                         String resultUrlPrefix, Map<String, String> requestHeaders,
                                         Map<String, String> queryHeaders, String usagePath) {
        /**
         * 兼容尚未配置 Token 用量路径的调用配置。
         */
        public CustomModelGroupConfig(String requestPath, String requestMethod, String requestModelName,
                String requestTemplate, String aiRequestPrompt, String responseExample, String resultPath,
                String queryPath, String queryMethod, String queryRequestTemplate, String aiQueryPrompt,
                String queryResponseExample, String queryResultPath, VideoGenerationConstraints videoGenerationConstraints,
                Boolean asyncQuery, String audioResponseFormat, String audioResultDelivery,
                String resultUrlPrefix, Map<String, String> requestHeaders, Map<String, String> queryHeaders) {
            this(requestPath, requestMethod, requestModelName, requestTemplate, aiRequestPrompt, responseExample,
                    resultPath, queryPath, queryMethod, queryRequestTemplate, aiQueryPrompt, queryResponseExample,
                    queryResultPath, videoGenerationConstraints, asyncQuery, audioResponseFormat, audioResultDelivery,
                    resultUrlPrefix, requestHeaders, queryHeaders, null);
        }
        /**
         * 兼容尚未配置自定义请求头的调用配置。
         */
        public CustomModelGroupConfig(String requestPath, String requestMethod, String requestModelName,
                String requestTemplate, String aiRequestPrompt, String responseExample, String resultPath,
                String queryPath, String queryMethod, String queryRequestTemplate, String aiQueryPrompt,
                String queryResponseExample, String queryResultPath, VideoGenerationConstraints videoGenerationConstraints,
                Boolean asyncQuery, String audioResponseFormat, String audioResultDelivery,
                String resultUrlPrefix) {
            this(requestPath, requestMethod, requestModelName, requestTemplate, aiRequestPrompt, responseExample,
                    resultPath, queryPath, queryMethod, queryRequestTemplate, aiQueryPrompt, queryResponseExample,
                    queryResultPath, videoGenerationConstraints, asyncQuery, audioResponseFormat, audioResultDelivery,
                    resultUrlPrefix, null, null);
        }

        /**
         * 兼容尚未配置结果地址前缀的调用配置。
         */
        public CustomModelGroupConfig(String requestPath, String requestMethod, String requestModelName,
                String requestTemplate, String aiRequestPrompt, String responseExample, String resultPath,
                String queryPath, String queryMethod, String queryRequestTemplate, String aiQueryPrompt,
                String queryResponseExample, String queryResultPath, VideoGenerationConstraints videoGenerationConstraints,
                Boolean asyncQuery, String audioResponseFormat, String audioResultDelivery) {
            this(requestPath, requestMethod, requestModelName, requestTemplate, aiRequestPrompt, responseExample,
                    resultPath, queryPath, queryMethod, queryRequestTemplate, aiQueryPrompt, queryResponseExample,
                    queryResultPath, videoGenerationConstraints, asyncQuery, audioResponseFormat, audioResultDelivery, null);
        }

        /**
         * 兼容尚未声明音频返回方式的调用配置。
         */
        public CustomModelGroupConfig(String requestPath, String requestMethod, String requestModelName,
                String requestTemplate, String aiRequestPrompt, String responseExample, String resultPath,
                String queryPath, String queryMethod, String queryRequestTemplate, String aiQueryPrompt,
                String queryResponseExample, String queryResultPath, VideoGenerationConstraints videoGenerationConstraints,
                Boolean asyncQuery) {
            this(requestPath, requestMethod, requestModelName, requestTemplate, aiRequestPrompt, responseExample,
                    resultPath, queryPath, queryMethod, queryRequestTemplate, aiQueryPrompt, queryResponseExample,
                    queryResultPath, videoGenerationConstraints, asyncQuery, null, null, null);
        }

        /**
         * 构造不包含视频限制的图片调用配置。
         * @param requestPath String 请求路径
         * @param requestMethod String 请求方法
         * @param requestModelName String 请求模型名称
         * @param requestTemplate String 请求模板
         * @param aiRequestPrompt String 请求构造提示词
         * @param responseExample String 响应示例
         * @param resultPath String 结果路径
         * @param queryPath String 查询路径
         * @param queryMethod String 查询方法
         * @param queryRequestTemplate String 查询模板
         * @param aiQueryPrompt String 查询构造提示词
         * @param queryResponseExample String 查询响应示例
         * @param queryResultPath String 查询结果路径
         */
        public CustomModelGroupConfig(String requestPath, String requestMethod, String requestModelName,
                String requestTemplate, String aiRequestPrompt, String responseExample, String resultPath,
                String queryPath, String queryMethod, String queryRequestTemplate, String aiQueryPrompt,
                String queryResponseExample, String queryResultPath) {
            this(requestPath, requestMethod, requestModelName, requestTemplate, aiRequestPrompt, responseExample,
                    resultPath, queryPath, queryMethod, queryRequestTemplate, aiQueryPrompt, queryResponseExample, queryResultPath, null, null);
        }
    }

    /**
     * 用户模型配置。
     *
     * @param convertImageSizeToPixels Boolean 图片size是否按分辨率转换为像素尺寸，默认关闭
     * @param imageSizeMappings Map<String, Map<String, String>> 图片比例与档位的像素映射，null使用系统默认表
     * @param imageBillingConfiguration ImageBillingConfiguration 图片1K、2K、4K、8K分辨率价目表，null沿用模型单价
     * @param enabled Boolean 模型是否开启，关闭后不出现在用户的模型下拉选择中
     * @param description String 模型说明，为空时不展示
     * @param successRateStats ModelSuccessRateStats 最近统计窗口内的模型调用成功率，无调用记录时为null
     * @param evolinkQualityAsResolution Boolean Evolink图片模型是否将quality直接作为分辨率档位传递且不发送resolution，默认关闭
     * @param audioBillingConfiguration AudioBillingConfiguration 音频模型多维计费配置，null等价于按次计费
     */
    public record ModelConfig(String id, String channelId, String modelName, String modelType,
                              List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal creditCost,
                              Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                              JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                              String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                              Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                              ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                              ModelStatsDtos.ModelSuccessRateStats successRateStats,
                              TextBillingConfiguration textBillingConfiguration,
                              Boolean followOfficialSync, String officialSyncStatus, String officialSyncedAt,
                              Boolean evolinkQualityAsResolution,
                              AudioBillingConfiguration audioBillingConfiguration) {
        /** 保持旧调用方不显式传 audioBillingConfiguration。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                           JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                           String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                           ModelStatsDtos.ModelSuccessRateStats successRateStats,
                           TextBillingConfiguration textBillingConfiguration,
                           Boolean followOfficialSync, String officialSyncStatus, String officialSyncedAt,
                           Boolean evolinkQualityAsResolution) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings,
                    imageBillingConfiguration, enabled, description, successRateStats, textBillingConfiguration,
                    followOfficialSync, officialSyncStatus, officialSyncedAt, evolinkQualityAsResolution, null);
        }
        /** 保持旧调用方不显式传 evolinkQualityAsResolution。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                           JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                           String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                           ModelStatsDtos.ModelSuccessRateStats successRateStats,
                           TextBillingConfiguration textBillingConfiguration,
                           Boolean followOfficialSync, String officialSyncStatus, String officialSyncedAt) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings,
                    imageBillingConfiguration, enabled, description, successRateStats, textBillingConfiguration,
                    followOfficialSync, officialSyncStatus, officialSyncedAt, Boolean.FALSE);
        }
        /** 保持旧调用方不携带官方目录同步状态。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                           JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                           String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                           ModelStatsDtos.ModelSuccessRateStats successRateStats,
                           TextBillingConfiguration textBillingConfiguration) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings,
                    imageBillingConfiguration, enabled, description, successRateStats, textBillingConfiguration,
                    Boolean.FALSE, "manual", null);
        }
        /** 保持旧调用方不携带文本按Token计费配置。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                           JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                           String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                           ModelStatsDtos.ModelSuccessRateStats successRateStats) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings,
                    imageBillingConfiguration, enabled, description, successRateStats, null);
        }
        /** 保持旧调用方不携带成功率统计。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                           JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                           String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings,
                    imageBillingConfiguration, enabled, description, null, null);
        }
        /** 保持旧调用方不配置模型说明。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                              List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                              Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                              JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                              String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                              Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                              ImageBillingConfiguration imageBillingConfiguration, Boolean enabled) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings,
                    imageBillingConfiguration, enabled, null, null);
        }
        /** 保持旧调用方不配置图片分辨率价目表。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                              List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                              Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                              JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                              String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig, Long ownerTeamId,
                              Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled,
                    reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName,
                    modelIcon, isCustomModel, customModelConfig, ownerTeamId, convertImageSizeToPixels, imageSizeMappings, null, Boolean.TRUE);
        }

        /**
         * 创建平台模型展示记录。
         * @param id 模型配置字段
         * @param channelId 模型配置字段
         * @param modelName 模型配置字段
         * @param modelType 模型配置字段
         * @param capabilities 模型配置字段
         * @param defaultModel 模型配置字段
         * @param sortOrder 模型配置字段
         * @param creditCost 模型配置字段
         * @param thinkingEnabled 模型配置字段
         * @param reasoningEffort 模型配置字段
         * @param creditUnit 模型配置字段
         * @param requestConcurrency 模型配置字段
         * @param customBodyParameters 模型配置字段
         * @param videoBillingConfiguration 模型配置字段
         * @param displayName 模型配置字段
         * @param modelIcon 模型配置字段
         * @param isCustomModel 模型配置字段
         * @param customModelConfig 模型配置字段
         */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                              List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                              Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                              JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration, String displayName,
                              String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel, customModelConfig, 0L, false, null, null, Boolean.TRUE);
        }
        /** 保持旧调用方使用空视频分档计费配置。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency,
                           JSONObject customBodyParameters) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost,
                    thinkingEnabled, reasoningEffort, creditUnit, requestConcurrency, customBodyParameters, null, null, null, false, null);
        }

        /** 保持旧调用方使用空自定义请求体参数。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit, Integer requestConcurrency) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost,
                    thinkingEnabled, reasoningEffort, creditUnit, requestConcurrency, new JSONObject(), null, null, null, false, null);
        }

        /** 保持旧调用方使用默认并发数。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort, String creditUnit) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost,
                    thinkingEnabled, reasoningEffort, creditUnit, 1, new JSONObject(), null, null, null, false, null);
        }

        /** 保持旧调用方按次计费。 */
        public ModelConfig(String id, String channelId, String modelName, String modelType,
                           List<String> capabilities, Boolean defaultModel, Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost,
                           Boolean thinkingEnabled, String reasoningEffort) {
            this(id, channelId, modelName, modelType, capabilities, defaultModel, sortOrder, creditCost,
                    thinkingEnabled, reasoningEffort, "generation", 1, new JSONObject(), null, null, null, false, null);
        }
    }

    /** 模型配置列表响应。 */
    public record ModelConfigListResponse(List<ModelConfig> modelConfigs) {
    }

    /**
     * 创建用户模型配置请求。
     *
     * @param convertImageSizeToPixels Boolean 图片size是否按分辨率转换为像素尺寸，默认关闭
     * @param imageSizeMappings Map<String, Map<String, String>> 图片比例与档位的像素映射，null使用系统默认表
     */
    public record CreateModelConfigRequest(@NotBlank(message = "business.channelIDIsRequired") String channelId,
                                           @NotBlank(message = "business.modelNameIsRequired") String modelName,
                                           @NotBlank(message = "business.modelTypeIsRequired") String modelType,
                                           List<String> capabilities, Integer sortOrder,
                                           @Min(value = 0, message = "business.modelCreditsMustNotBeNegative") @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal creditCost,
                                           Boolean thinkingEnabled,
                                           @Pattern(regexp = "default|low|medium|high|max", message = "business.thinkingIntensityMustBeHighOrMax") String reasoningEffort,
                                           @Pattern(regexp = "generation|second|token|character", message = "business.billingUnitMustBeGenerationOrSecond") String creditUnit,
                                           @Min(value = 1, message = "business.modelConcurrencyMustBeAtLeast1") Integer requestConcurrency,
                                           JSONObject customBodyParameters,
                                           VideoBillingConfiguration videoBillingConfiguration,
                                           String displayName,
                                           String modelIcon,
                                           Boolean isCustomModel,
                                           Map<String, CustomModelGroupConfig> customModelConfig,
                                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                           TextBillingConfiguration textBillingConfiguration,
                                           Boolean followOfficialSync,
                                           Boolean evolinkQualityAsResolution,
                                           AudioBillingConfiguration audioBillingConfiguration) {
        /** 保持旧调用方不显式传 audioBillingConfiguration。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters,
                                        VideoBillingConfiguration videoBillingConfiguration, String displayName, String modelIcon,
                                        Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                        TextBillingConfiguration textBillingConfiguration,
                                        Boolean followOfficialSync,
                                        Boolean evolinkQualityAsResolution) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon,
                    isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration,
                    enabled, description, textBillingConfiguration, followOfficialSync, evolinkQualityAsResolution, null);
        }
        /** 保持旧调用方不显式传 evolinkQualityAsResolution。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters,
                                        VideoBillingConfiguration videoBillingConfiguration, String displayName, String modelIcon,
                                        Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                        TextBillingConfiguration textBillingConfiguration,
                                        Boolean followOfficialSync) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon,
                    isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration,
                    enabled, description, textBillingConfiguration, followOfficialSync, null);
        }
        /** 保持旧调用方不显式传 followOfficialSync。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters,
                                        VideoBillingConfiguration videoBillingConfiguration, String displayName, String modelIcon,
                                        Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                        TextBillingConfiguration textBillingConfiguration) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon,
                    isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration,
                    enabled, description, textBillingConfiguration, null);
        }
        /** 保持旧调用方不配置文本按Token计费。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters,
                                        VideoBillingConfiguration videoBillingConfiguration, String displayName, String modelIcon,
                                        Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon,
                    isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled, description, null);
        }
        /** 保持旧调用方不配置模型说明。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters,
                                        VideoBillingConfiguration videoBillingConfiguration, String displayName, String modelIcon,
                                        Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon,
                    isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled, null);
        }
        /** 保持旧调用方使用空视频分档计费配置。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, null, null, null, false, null, false, null, null, Boolean.TRUE);
        }

        /** 保持旧调用方不配置图片分辨率价目表。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency, JSONObject customBodyParameters,
                                        VideoBillingConfiguration videoBillingConfiguration, String displayName, String modelIcon,
                                        Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon,
                    isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, null, Boolean.TRUE);
        }

        /** 保持旧调用方使用空自定义请求体参数。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit, Integer requestConcurrency) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, requestConcurrency, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE);
        }

        /** 保持旧调用方使用默认并发数。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort,
                                        String creditUnit) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    creditUnit, 1, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE);
        }

        /** 保持旧调用方按次计费。 */
        public CreateModelConfigRequest(String channelId, String modelName, String modelType, List<String> capabilities,
                                        Integer sortOrder, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort) {
            this(channelId, modelName, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    "generation", 1, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE);
        }
    }

    /**
     * 修改用户模型配置请求。
     *
     * @param convertImageSizeToPixels Boolean 图片size是否按分辨率转换为像素尺寸，默认关闭
     * @param imageSizeMappings Map<String, Map<String, String>> 图片比例与档位的像素映射，null使用系统默认表
     */
    public record UpdateModelConfigRequest(@NotBlank(message = "business.modelConfigurationIDIsRequired") String id,
                                           @NotBlank(message = "business.modelTypeIsRequired") String modelType,
                                           List<String> capabilities, Integer sortOrder,
                                           @Min(value = 0, message = "business.modelCreditsMustNotBeNegative") @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal creditCost,
                                           Boolean thinkingEnabled,
                                           @Pattern(regexp = "default|low|medium|high|max", message = "business.thinkingIntensityMustBeHighOrMax") String reasoningEffort,
                                           @Pattern(regexp = "generation|second|token|character", message = "business.billingUnitMustBeGenerationOrSecond") String creditUnit,
                                           @Min(value = 1, message = "business.modelConcurrencyMustBeAtLeast1") Integer requestConcurrency,
                                           JSONObject customBodyParameters,
                                           VideoBillingConfiguration videoBillingConfiguration,
                                           String displayName,
                                           String modelIcon,
                                           Boolean isCustomModel,
                                           Map<String, CustomModelGroupConfig> customModelConfig,
                                           Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                           ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                           TextBillingConfiguration textBillingConfiguration,
                                           Boolean followOfficialSync,
                                           Boolean evolinkQualityAsResolution,
                                           AudioBillingConfiguration audioBillingConfiguration) {
        /** 保持旧调用方不显式传 audioBillingConfiguration。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration,
                                        String displayName, String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                        TextBillingConfiguration textBillingConfiguration,
                                        Boolean followOfficialSync,
                                        Boolean evolinkQualityAsResolution) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel,
                    customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled,
                    description, textBillingConfiguration, followOfficialSync, evolinkQualityAsResolution, null);
        }
        /** 保持旧调用方不显式传 evolinkQualityAsResolution。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration,
                                        String displayName, String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                        TextBillingConfiguration textBillingConfiguration,
                                        Boolean followOfficialSync) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel,
                    customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled,
                    description, textBillingConfiguration, followOfficialSync, null);
        }
        /** 保持旧调用方不显式传 followOfficialSync。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration,
                                        String displayName, String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description,
                                        TextBillingConfiguration textBillingConfiguration) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel,
                    customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled,
                    description, textBillingConfiguration, null);
        }
        /** 保持旧调用方不配置文本按Token计费。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration,
                                        String displayName, String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled, String description) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel,
                    customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled, description, null);
        }
        /** 保持旧调用方不配置模型说明。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration,
                                        String displayName, String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                        ImageBillingConfiguration imageBillingConfiguration, Boolean enabled) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel,
                    customModelConfig, convertImageSizeToPixels, imageSizeMappings, imageBillingConfiguration, enabled, null);
        }
        /** 保持旧调用方不配置图片分辨率价目表。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters, VideoBillingConfiguration videoBillingConfiguration,
                                        String displayName, String modelIcon, Boolean isCustomModel, Map<String, CustomModelGroupConfig> customModelConfig,
                                        Boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, videoBillingConfiguration, displayName, modelIcon, isCustomModel,
                    customModelConfig, convertImageSizeToPixels, imageSizeMappings, null, Boolean.TRUE);
        }

        /** 保持旧调用方使用空视频分档计费配置。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency, JSONObject customBodyParameters) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, customBodyParameters, null, null, null, false, null, false, null, null, Boolean.TRUE);
        }

        /** 保持旧调用方使用空自定义请求体参数。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit,
                                        Integer requestConcurrency) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    requestConcurrency, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE);
        }

        /** 保持旧调用方省略并发数时沿用原配置。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort, String creditUnit) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort, creditUnit,
                    null, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE);
        }

        /** 保持旧调用方按次计费。 */
        public UpdateModelConfigRequest(String id, String modelType, List<String> capabilities, Integer sortOrder,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, Boolean thinkingEnabled, String reasoningEffort) {
            this(id, modelType, capabilities, sortOrder, creditCost, thinkingEnabled, reasoningEffort,
                    "generation", null, new JSONObject(), null, null, null, false, null, false, null, null, Boolean.TRUE);
        }
    }

    /** 设置默认模型请求。 */
    public record SetDefaultModelRequest(@NotBlank(message = "business.modelConfigurationIDIsRequired") String id,
                                         @NotBlank(message = "business.modelTypeIsRequired") String modelType) {
    }

    /**
     * 保存画布项目请求
     *
     * @param project JSONObject 画布项目JSON
     */
    public record SaveProjectRequest(@NotNull(message = "business.canvasProjectIsRequired") JSONObject project) {
    }

    /**
     * 保存画布项目响应
     *
     * @param revision Long 保存后的修订版本号
     */
    public record SaveProjectResponse(Long revision) {
    }

    /**
     * 画布项目响应
     *
     * @param project JSONObject 画布项目JSON
     */
    public record ProjectResponse(JSONObject project) {
    }

    /**
     * 画布项目列表响应
     *
     * @param projects List<JSONObject> 画布项目列表
     */
    public record ProjectListResponse(List<JSONObject> projects) {
    }

    /**
     * 单ID请求
     *
     * @param id String 记录ID
     */
    public record IdRequest(@NotBlank(message = "business.iDIsRequired_03ffcc") String id) {
    }

    /**
     * 批量删除ID请求
     *
     * @param ids List<String> ID列表
     */
    public record DeleteIdsRequest(@NotEmpty(message = "business.iDIsRequired_03ffcc") List<String> ids) {
    }

    /**
     * 删除生成会话并检查其中的媒体是否可回收。
     *
     * @param ids 会话标识列表
     * @param storageKeys 可选的媒体回收候选键
     */
    public record DeleteGenerationLogsRequest(@NotEmpty(message = "business.iDIsRequired_03ffcc") List<String> ids,
                                              List<String> storageKeys) {
    }

    /**
     * 保存素材请求
     *
     * @param asset JSONObject 素材JSON
     */
    public record SaveAssetRequest(@NotNull(message = "business.assetIsRequired") JSONObject asset) {
    }

    /**
     * 素材列表响应
     *
     * @param assets List<JSONObject> 素材列表
     */
    public record AssetListResponse(List<JSONObject> assets) {
    }

    /**
     * 保存生成记录请求
     *
     * @param logType String 记录类型
     * @param log JSONObject 生成记录JSON
     */
    public record SaveGenerationLogRequest(@NotBlank(message = "business.recordTypeIsRequired") String logType,
                                           @NotNull(message = "business.generationRecordIsRequired") JSONObject log) {
    }

    /**
     * 修改生成记录标题请求
     *
     * @param id String 记录ID
     * @param title String 新标题
     */
    public record RenameGenerationLogTitleRequest(@NotBlank(message = "business.recordIDIsRequired") String id,
                                                  @NotBlank(message = "business.titleIsRequired") String title) {
    }

    /**
     * 生成记录列表响应
     *
     * @param logs List<JSONObject> 生成记录列表
     * @param hasMore boolean 是否还有下一页
     */
    public record GenerationLogListResponse(List<JSONObject> logs, boolean hasMore) {
    }

    /**
     * 登记远程媒体请求
     *
     * @param kind String 媒体类型
     * @param sourceUrl String 远程URL
     * @param storageKey String 媒体存储键
     * @param mimeType String MIME类型
     * @param bytes Long 文件大小
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param metadata JSONObject 扩展元数据
     */
    public record RegisterRemoteMediaRequest(@NotBlank(message = "business.mediaTypeIsRequired") String kind,
                                             String sourceUrl,
                                             String storageKey,
                                             String mimeType,
                                             Long bytes,
                                             Integer width,
                                             Integer height,
                                             Integer durationMs,
                                             JSONObject metadata) {
    }

    /**
     * 媒体信息请求
     *
     * @param storageKey String 媒体存储键
     */
    public record MediaInfoRequest(@NotBlank(message = "business.mediaStorageKeyIsRequired") String storageKey) {
    }

    /**
     * 远程媒体转存对象存储请求。
     *
     * @param storageKey String 当前用户的媒体存储键
     */
    public record TransferRemoteMediaRequest(@NotBlank(message = "business.mediaStorageKeyIsRequired") String storageKey) {
    }

    /**
     * 批量换取媒体读地址请求。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键列表
     */
    public record MediaAccessRequest(@NotEmpty(message = "business.mediaStorageKeyIsRequired") List<String> storageKeys) {
    }

    /**
     * 媒体读地址明细。
     *
     * @param storageKey String 媒体存储键
     * @param url String 临时读地址，文件不存在时为空
     * @param expiresAt String 到期时间
     */
    public record MediaAccessItem(String storageKey, String url, String expiresAt) {
    }

    /**
     * 批量换取媒体读地址响应。
     *
     * @param items List&lt;MediaAccessItem&gt; 读地址明细
     */
    public record MediaAccessResponse(List<MediaAccessItem> items) {
    }

    /**
     * 删除媒体请求
     *
     * @param storageKeys List<String> 媒体存储键列表
     */
    public record DeleteMediaRequest(@NotEmpty(message = "business.mediaStorageKeyIsRequired") List<String> storageKeys) {
    }

    /**
     * 对象存储文件信息
     *
     * @param provider String 对象存储供应商
     * @param url String 公开访问URL
     * @param key String 对象Key
     * @param bucket String 存储桶
     * @param region String 地域
     * @param bytes Long 文件大小
     * @param mimeType String MIME类型
     * @param uploadedAt String 上传时间
     * @param readCheckStatus String 读取探测状态（passed/skipped）
     * @param anonymousCheckStatus String 匿名读取探测状态（blocked/allowed/skipped）
     * @param message String 连通性与权限探测说明
     */
    public record ObjectStorageFile(String provider, String url, String key, String bucket, String region, Long bytes,
                                    String mimeType, String uploadedAt, String readCheckStatus,
                                    String anonymousCheckStatus, String message) {

        /** 保持旧调用方 8 参数构造，普通上传不附带连通性探测诊断字段。 */
        public ObjectStorageFile(String provider, String url, String key, String bucket, String region, Long bytes,
                                 String mimeType, String uploadedAt) {
            this(provider, url, key, bucket, region, bytes, mimeType, uploadedAt, null, null, null);
        }
    }

    /**
     * 上传媒体响应
     *
     * @param storageKey String 媒体存储键
     * @param url String 可访问URL，私有存储桶为预签名地址
     * @param bytes Long 文件大小
     * @param mimeType String MIME类型
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param objectStorage ObjectStorageFile 对象存储信息
     * @param sourceUrl String 上游返回的原始链接，base64或二进制结果时为null
     * @param expiresAt String 预签名地址到期时间，公开地址或远程链接为空
     * @param temporaryStorage Boolean 是否为未转存云存储的临时链接，已存云存储时为null
     * @param storageQuotaExceeded Boolean 是否因云存储空间不足跳过云端保存，其他情况为null
     */
    public record UploadedMediaResponse(String storageKey, String url, Long bytes, String mimeType, Integer width, Integer height, Integer durationMs, ObjectStorageFile objectStorage, String sourceUrl, String expiresAt, Boolean temporaryStorage, Boolean storageQuotaExceeded) {

        /** 保持旧调用方只传入8个参数，base64或二进制结果没有原始第三方链接。 */
        public UploadedMediaResponse(String storageKey, String url, Long bytes, String mimeType, Integer width, Integer height, Integer durationMs, ObjectStorageFile objectStorage) {
            this(storageKey, url, bytes, mimeType, width, height, durationMs, objectStorage, null, null, null, null);
        }

        /** 保持旧调用方只传入9个参数，兼容没有预签名到期时间的远程媒体。 */
        public UploadedMediaResponse(String storageKey, String url, Long bytes, String mimeType, Integer width, Integer height, Integer durationMs, ObjectStorageFile objectStorage, String sourceUrl) {
            this(storageKey, url, bytes, mimeType, width, height, durationMs, objectStorage, sourceUrl, null, null, null);
        }

        /** 保持旧调用方只传入10个参数，兼容未携带临时链接标记的响应。 */
        public UploadedMediaResponse(String storageKey, String url, Long bytes, String mimeType, Integer width, Integer height, Integer durationMs, ObjectStorageFile objectStorage, String sourceUrl, String expiresAt) {
            this(storageKey, url, bytes, mimeType, width, height, durationMs, objectStorage, sourceUrl, expiresAt, null, null);
        }
    }

    /**
     * 下载媒体内容。
     *
     * @param data byte[] 媒体二进制内容
     * @param mimeType String 媒体MIME类型
     * @param fileName String 下载文件名
     */
    public record DownloadedMedia(byte[] data, String mimeType, String fileName) {
    }

    /**
     * 流式下载媒体内容。
     *
     * @param content Flux<DataBuffer> 媒体数据流
     * @param mimeType String 媒体MIME类型
     * @param fileName String 下载文件名
     * @param contentLength Long 媒体字节数，未知时为空
     * @param closeIfUnconsumed Runnable 数据流在被订阅前取消或丢弃时的兜底关闭回调
     */
    public record StreamedMedia(Flux<DataBuffer> content, String mimeType, String fileName, Long contentLength,
                                Runnable closeIfUnconsumed) {

        /** 兼容无需自定义释放回调的构造调用。 */
        public StreamedMedia(Flux<DataBuffer> content, String mimeType, String fileName, Long contentLength) {
            this(content, mimeType, fileName, contentLength, () -> {});
        }
    }

    /**
     * 对象存储配置
     *
     * @param provider String 对象存储供应商
     * @param accessKey String 访问密钥
     * @param secretKey String SecretKey
     * @param bucket String 存储桶
     * @param region String 地域
     * @param endpoint String 服务Endpoint
     * @param directory String 目录
     * @param publicBaseUrl String 公开访问基础URL
     * @param id String 对象存储配置ID
     * @param name String 对象存储名称
     * @param lastTestedAt String 最后测试时间
     * @param defaultStorage Boolean 是否默认对象存储
     */
    public record ObjectStorageConfig(String provider,
                                      String accessKey,
                                      String secretKey,
                                      String bucket,
                                      String region,
                                      String endpoint,
                                      String directory,
                                      String publicBaseUrl,
                                      String id,
                                      String name,
                                      String lastTestedAt,
                                      Boolean defaultStorage) {
    }

    /** 对象存储标识请求。 */
    public record ObjectStorageIdRequest(@NotBlank(message = "business.objectStorageIDIsRequired") String storageId) {
    }

    /**
     * 用户配置中的对象存储配置载体
     *
     * @param objectStorage ObjectStorageConfig 对象存储配置
     */
    public record ObjectStoragePayload(ObjectStorageConfig objectStorage) {
    }

    /**
     * 通用Map响应
     *
     * @param data Map<String, Object> 响应数据
     */
    public record GenericMapResponse(Map<String, Object> data) {
    }

    /**
     * 渠道列表响应
     *
     * @param channels List<AiChannelConfig> AI渠道列表
     */
    public record ChannelListResponse(List<AiTaskDtos.AiChannelConfig> channels) {
    }

    /**
     * 对象存储列表响应
     *
     * @param objectStorages List<JSONObject> 对象存储列表
     */
    public record ObjectStorageListResponse(List<JSONObject> objectStorages) {
    }

}
