package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;

import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSONObject;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import java.util.List;
import java.util.Map;

/**
 * @title        AiTaskDtos.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  AI任务DTO
 * @createTime   2026-06-24 11:02:00
 */
public final class AiTaskDtos {

    /**
     * 禁止实例化
     */
    private AiTaskDtos() {
    }

    /**
     * 任务媒体引用
     *
     * @param id String 引用ID
     * @param name String 引用名称
     * @param mimeType String MIME类型
     * @param storageKey String 后端媒体存储键
     * @param url String 公网URL或远程URL
     * @param role String 媒体角色
     * @param trimStartMs Integer 裁剪开始时间（毫秒）
     * @param trimEndMs Integer 裁剪结束时间（毫秒）
     */
    public record AiTaskMediaReference(String id, String name, String mimeType, String storageKey, String url, String role,
                                       Integer trimStartMs, Integer trimEndMs) {

        /**
         * 保留媒体角色扩展前的构造方式。
         *
         * @param id String 媒体标识
         * @param name String 媒体名称
         * @param mimeType String MIME类型
         * @param storageKey String 存储键
         * @param url String 访问地址
         */
        public AiTaskMediaReference(String id, String name, String mimeType, String storageKey, String url) {
            this(id, name, mimeType, storageKey, url, null, null, null);
        }

        /** 保留带媒体角色的构造方式。 */
        public AiTaskMediaReference(String id, String name, String mimeType, String storageKey, String url, String role) {
            this(id, name, mimeType, storageKey, url, role, null, null);
        }
    }

    /**
     * 创建AI生成任务请求
     *
     * @param taskType String 任务类型
     * @param prompt String 提示词
     * @param model String 模型名称
     * @param parameters Map<String, Object> 参数
     * @param references List<AiTaskMediaReference> 图片引用
     * @param audioReferences List<AiTaskMediaReference> 音频引用
     * @param videoReferences List<AiTaskMediaReference> 视频引用
     * @param generationSource String 生成来源
     * @param videoGenerationMode String 视频生成模式
     */
    public record CreateAiTaskRequest(@NotBlank(message = "business.taskTypeIsRequired") String taskType,
                                      String prompt,
                                      String model,
                                      Map<String, Object> parameters,
                                      List<AiTaskMediaReference> references,
                                      List<AiTaskMediaReference> videoReferences,
                                      String generationSource,
                                      List<Long> generationStyleIds,
                                      List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                                      String videoGenerationMode,
                                      List<AiTaskMediaReference> audioReferences) {
        /**
         * 为不携带音频的内部调用创建任务请求。
         * @param taskType String 任务类型
         * @param prompt String 用户提示词
         * @param model String 模型标识
         * @param parameters Map 生成参数
         * @param references List 图片引用
         * @param videoReferences List 视频引用
         * @param generationSource String 生成来源
         * @param generationStyleIds List 风格标识
         * @param generationStyleSnapshots List 风格快照
         * @param videoGenerationMode String 视频生成模式
         */
        public CreateAiTaskRequest(String taskType, String prompt, String model, Map<String, Object> parameters,
                                   List<AiTaskMediaReference> references, List<AiTaskMediaReference> videoReferences,
                                   String generationSource, List<Long> generationStyleIds,
                                   List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots, String videoGenerationMode) {
            this(taskType, prompt, model, parameters, references, videoReferences, generationSource, generationStyleIds, generationStyleSnapshots, videoGenerationMode, null);
        }
        /** 保持既有调用方不指定视频生成模式。 */
        public CreateAiTaskRequest(String taskType, String prompt, String model, Map<String, Object> parameters,
                                   List<AiTaskMediaReference> references, List<AiTaskMediaReference> videoReferences,
                                   String generationSource, List<Long> generationStyleIds,
                                   List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots) {
            this(taskType, prompt, model, parameters, references, videoReferences, generationSource,
                    generationStyleIds, generationStyleSnapshots, null);
        }

        public CreateAiTaskRequest(String taskType, String prompt, String model, Map<String, Object> parameters,
                                   List<AiTaskMediaReference> references, List<AiTaskMediaReference> videoReferences,
                                   String generationSource) {
            this(taskType, prompt, model, parameters, references, videoReferences, generationSource, null, null, null);
        }

        public CreateAiTaskRequest(String taskType, String prompt, String model, Map<String, Object> parameters,
                                   List<AiTaskMediaReference> references, List<AiTaskMediaReference> videoReferences,
                                   String generationSource, String videoGenerationMode) {
            this(taskType, prompt, model, parameters, references, videoReferences, generationSource, null, null, videoGenerationMode, null);
        }

        /**
         * 校验提示词是否必填；单视频处理操作、携带至少2张参考图的图片请求（由服务层校验是否为Midjourney模型）
         * 或携带视频参考的音频请求（由服务层校验是否为视频翻配模型）允许不填提示词。
         *
         * @return boolean 提示词是否有效
         */
        @JSONField(serialize = false)
        @AssertTrue(message = "business.promptIsRequired")
        public boolean isPromptProvidedWhenRequired() {
            if ("video".equals(taskType) && com.novanovastudio.ai.VideoGenerationMode.isSingleVideoOperation(videoGenerationMode)) {
                return true;
            }
            if ("image".equals(taskType) && references != null && references.size() >= 2) {
                return true;
            }
            if (com.novanovastudio.ai.AiTaskTypes.AUDIO.equals(taskType) && videoReferences != null && !videoReferences.isEmpty()) {
                return true;
            }
            return prompt != null && !prompt.isBlank();
        }
    }

    /**
     * AI任务ID请求
     *
     * @param taskId String 任务ID
     * @param forfeitRefund Boolean 请求已发出时是否确认取消且不退款
     */
    public record AiTaskIdRequest(@NotBlank(message = "business.taskIDIsRequired") String taskId, Boolean forfeitRefund) {
        /**
         * 保持只传任务ID的调用，默认仍按可退款规则取消。
         *
         * @param taskId String 任务ID
         */
        public AiTaskIdRequest(String taskId) {
            this(taskId, false);
        }
    }

    /**
     * AI任务响应
     *
     * @param id String 任务ID
     * @param taskType String 任务类型
     * @param model String 模型名称
     * @param provider String 渠道名称
     * @param status String 任务状态
     * @param progress Integer 进度
     * @param requestData JSONObject 请求摘要
     * @param resultData JSONObject 结果数据
     * @param errorMessage String 错误信息
     * @param systemMessage SystemMessage 与语言无关的错误说明
     * @param startedAt String 开始时间
     * @param completedAt String 完成时间
     * @param createdAt String 创建时间
     * @param updatedAt String 更新时间
     * @param providerRequestSent Boolean 图片或视频生成请求是否已经发往供应商
     * @param canRequery Boolean 失败任务是否还能按已保存的供应商任务号再次查询
     */
    public record AiGenerationTaskResponse(String id,
                                           String taskType,
                                           String model,
                                           String provider,
                                           String status,
                                           Integer progress,
                                           JSONObject requestData,
                                           JSONObject resultData,
                                           String errorMessage,
                                           SystemMessage systemMessage,
                                           String startedAt,
                                           String completedAt,
                                           String createdAt,
                                           String updatedAt,
                                           Boolean providerRequestSent,
                                           Boolean canRequery) {
        /**
         * 保持尚未返回供应商请求标记的调用，默认视为尚未发出，也不能再次查询。
         */
        public AiGenerationTaskResponse(String id, String taskType, String model, String provider, String status, Integer progress,
                                        JSONObject requestData, JSONObject resultData, String errorMessage, SystemMessage systemMessage,
                                        String startedAt, String completedAt, String createdAt, String updatedAt) {
            this(id, taskType, model, provider, status, progress, requestData, resultData, errorMessage, systemMessage, startedAt, completedAt, createdAt, updatedAt, false, false);
        }

        /**
         * 按当前请求语言显示系统错误，原始结果内容保持原样。
         * @param locale java.util.Locale 当前请求语言
         * @return AiGenerationTaskResponse 当前语言任务快照
         */
        public AiGenerationTaskResponse withLocale(java.util.Locale locale) {
            return new AiGenerationTaskResponse(id, taskType, model, provider, status, progress, requestData, resultData, systemMessage == null ? errorMessage : systemMessage.render(locale), systemMessage, startedAt, completedAt, createdAt, updatedAt, providerRequestSent, canRequery);
        }
    }

    /**
     * AI任务列表响应
     *
     * @param tasks List<AiGenerationTaskResponse> 任务列表
     */
    public record AiTaskListResponse(List<AiGenerationTaskResponse> tasks) {
    }

    /** 视频工作流报价请求。 */
    public record VideoWorkflowQuoteRequest(String workflowType, String model, String imageModel,
                                            String resolution, String seconds, String stage, String size) {

        /**
         * 构造未指定视频比例的报价请求，视频自定义模式会显式拒绝缺失比例。
         * @param workflowType String 工作流类型
         * @param model String 视频模型
         * @param imageModel String 图片模型
         * @param resolution String 分辨率
         * @param seconds String 时长
         * @param stage String 报价阶段
         */
        public VideoWorkflowQuoteRequest(String workflowType, String model, String imageModel,
                String resolution, String seconds, String stage) {
            this(workflowType, model, imageModel, resolution, seconds, stage, null);
        }

        /**
         * 兼容未指定报价阶段的调用，默认计算完整工作流报价。
         *
         * @param workflowType String 工作流类型
         * @param model String 视频模型
         * @param imageModel String 图片模型
         * @param resolution String 视频分辨率
         * @param seconds String 视频时长
         */
        public VideoWorkflowQuoteRequest(String workflowType, String model, String imageModel,
                                        String resolution, String seconds) {
            this(workflowType, model, imageModel, resolution, seconds, null);
        }
    }

    /** 视频工作流阶段报价。 */
    public record VideoWorkflowStageQuote(String role, String displayName, String taskType, String model,
                                          Integer taskCount, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal credits, String videoGenerationMode) {

        /**
         * 创建不适用视频模式的阶段报价，保留非视频阶段的原有构造方式。
         *
         * @param role String 阶段角色
         * @param displayName String 阶段展示名称
         * @param taskType String 阶段任务类型
         * @param model String 阶段模型
         * @param taskCount Integer 阶段任务数量
         * @param credits Integer 阶段积分
         */
        public VideoWorkflowStageQuote(String role, String displayName, String taskType, String model,
                                       Integer taskCount, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal credits) {
            this(role, displayName, taskType, model, taskCount, credits, null);
        }
    }

    /** 视频工作流报价响应。 */
    public record VideoWorkflowQuoteResponse(Boolean available, String workflowType,
                                             List<VideoWorkflowStageQuote> stages, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal credits,
                                             String reason, List<String> requiredCapabilities) {
    }

    /**
     * AI任务SSE事件
     *
     * @param type String 事件类型，取值为task、ping、text-delta、credit-balance
     * @param task AiGenerationTaskResponse 任务信息，text-delta事件携带精简快照用于关联任务
     * @param delta String 流式文本增量片段，仅text-delta事件使用，其它事件为null
     * @param creditBalance Integer 可用积分，仅credit-balance事件使用，其它事件为null
     */
    public record AiTaskEvent(String type, AiGenerationTaskResponse task, String delta, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal creditBalance) {

        /**
         * 构造任务状态事件，delta默认为null
         *
         * @param type String 事件类型
         * @param task AiGenerationTaskResponse 任务信息
         */
        public AiTaskEvent(String type, AiGenerationTaskResponse task) {
            this(type, task, null, null);
        }

        /**
         * 构造携带文本增量的任务事件，积分余额默认为null。
         *
         * @param type String 事件类型
         * @param task AiGenerationTaskResponse 任务信息
         * @param delta String 文本增量
         */
        public AiTaskEvent(String type, AiGenerationTaskResponse task, String delta) {
            this(type, task, delta, null);
        }
    }

    /**
     * AI模型选项
     *
     * @param value String 模型值
     * @param label String 显示名称
     * @param capability String 能力
     * @param provider String 渠道
     * @param apiFormat String 渠道调用格式
     * @param defaultModel Boolean 是否为默认模型
     * @param creditCost Integer 非视频模型当前计费单位对应的积分单价
     * @param creditUnit String 非视频模型积分计费单位
     * @param capabilities List<String> 模型细能力列表
     * @param videoBillingConfiguration VideoBillingConfiguration 视频分档计费配置
     * @param icon String 模型展示图标标识，可为null
     * @param imageBillingConfiguration ImageBillingConfiguration 图片分辨率价目表，可为null
     * @param isCustomModel Boolean 是否使用自定义调用，独立于渠道格式
     * @param videoGenerationConstraints Map 按视频模式分组的公开限制
     * @param description String 模型说明，为空时不展示
     * @param successRateStats ModelSuccessRateStats 最近统计窗口内的模型调用成功率，无调用记录时为null
     * @param textBillingConfiguration TextBillingConfiguration 文本模型按Token计费单价与可选容量配置
     * @param actualCostSettlement Boolean 是否按实际费用多退少补结算（仅对开启实扣结算的 Evolink 图片/视频/音频模型为 true）
     * @param audioBillingConfiguration AudioBillingConfiguration 音频模型多维计费配置，可为null
     */
    public record AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                                Boolean defaultModel, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal creditCost, String creditUnit, List<String> capabilities,
                                VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                                ImageBillingConfiguration imageBillingConfiguration, Boolean isCustomModel,
                                Map<String, VideoGenerationConstraints> videoGenerationConstraints, String description,
                                ModelStatsDtos.ModelSuccessRateStats successRateStats,
                                TextBillingConfiguration textBillingConfiguration,
                                Boolean actualCostSettlement,
                                AudioBillingConfiguration audioBillingConfiguration) {
        /** 保持旧调用方不返回音频多维计费配置。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, BigDecimal creditCost, String creditUnit, List<String> capabilities,
                             VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                             ImageBillingConfiguration imageBillingConfiguration, Boolean isCustomModel,
                             Map<String, VideoGenerationConstraints> videoGenerationConstraints, String description,
                             ModelStatsDtos.ModelSuccessRateStats successRateStats,
                             TextBillingConfiguration textBillingConfiguration,
                             Boolean actualCostSettlement) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities,
                    videoBillingConfiguration, icon, ownerTeamId, imageBillingConfiguration, isCustomModel,
                    videoGenerationConstraints, description, successRateStats, textBillingConfiguration, actualCostSettlement, null);
        }
        /** 保持旧调用方不返回按实扣多退少补标记。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, BigDecimal creditCost, String creditUnit, List<String> capabilities,
                             VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                             ImageBillingConfiguration imageBillingConfiguration, Boolean isCustomModel,
                             Map<String, VideoGenerationConstraints> videoGenerationConstraints, String description,
                             ModelStatsDtos.ModelSuccessRateStats successRateStats,
                             TextBillingConfiguration textBillingConfiguration) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities,
                    videoBillingConfiguration, icon, ownerTeamId, imageBillingConfiguration, isCustomModel,
                    videoGenerationConstraints, description, successRateStats, textBillingConfiguration, Boolean.FALSE);
        }
        /** 保持旧调用方不返回文本Token计费配置。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, BigDecimal creditCost, String creditUnit, List<String> capabilities,
                             VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                             ImageBillingConfiguration imageBillingConfiguration, Boolean isCustomModel,
                             Map<String, VideoGenerationConstraints> videoGenerationConstraints, String description,
                             ModelStatsDtos.ModelSuccessRateStats successRateStats) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities,
                    videoBillingConfiguration, icon, ownerTeamId, imageBillingConfiguration, isCustomModel,
                    videoGenerationConstraints, description, successRateStats, null);
        }
        /** 保持旧调用方不返回调用成功率统计。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, BigDecimal creditCost, String creditUnit, List<String> capabilities,
                             VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                             ImageBillingConfiguration imageBillingConfiguration, Boolean isCustomModel,
                             Map<String, VideoGenerationConstraints> videoGenerationConstraints, String description) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities,
                    videoBillingConfiguration, icon, ownerTeamId, imageBillingConfiguration, isCustomModel,
                    videoGenerationConstraints, description, null, null);
        }
        /** 保持旧调用方不返回模型说明。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, BigDecimal creditCost, String creditUnit, List<String> capabilities,
                             VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                             ImageBillingConfiguration imageBillingConfiguration, Boolean isCustomModel,
                             Map<String, VideoGenerationConstraints> videoGenerationConstraints) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities,
                    videoBillingConfiguration, icon, ownerTeamId, imageBillingConfiguration, isCustomModel,
                    videoGenerationConstraints, null, null);
        }
        /**
         * 构造普通模型目录项。
         * @param value String 模型标识
         * @param label String 展示名称
         * @param capability String 模型类型
         * @param provider String 渠道名称
         * @param apiFormat String 渠道格式
         * @param defaultModel Boolean 是否默认
         * @param creditCost BigDecimal 积分单价
         * @param creditUnit String 计费单位
         * @param capabilities List 模型能力
         * @param videoBillingConfiguration VideoBillingConfiguration 视频计费
         * @param icon String 图标
         * @param ownerTeamId Long 所属空间
         * @param imageBillingConfiguration ImageBillingConfiguration 图片计费
         */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                Boolean defaultModel, BigDecimal creditCost, String creditUnit, List<String> capabilities,
                VideoBillingConfiguration videoBillingConfiguration, String icon, Long ownerTeamId,
                ImageBillingConfiguration imageBillingConfiguration) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities,
                    videoBillingConfiguration, icon, ownerTeamId, imageBillingConfiguration, false, Map.of());
        }
        /**
         * 创建平台模型展示记录。
         * @param value 模型配置字段
         * @param label 模型配置字段
         * @param capability 模型配置字段
         * @param provider 模型配置字段
         * @param apiFormat 模型配置字段
         * @param defaultModel 模型配置字段
         * @param creditCost 模型配置字段
         * @param creditUnit 模型配置字段
         * @param capabilities 模型配置字段
         * @param videoBillingConfiguration 模型配置字段
         * @param icon 模型配置字段
         */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                                Boolean defaultModel, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, String creditUnit, List<String> capabilities,
                                VideoBillingConfiguration videoBillingConfiguration, String icon) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, capabilities, videoBillingConfiguration, icon, 0L, null);
        }
        /** 保持既有调用方不返回视频分档计费配置。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost, String creditUnit) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, creditUnit, List.of(), null, null);
        }

        /** 保持旧调用方按次计费。 */
        public AiModelOption(String value, String label, String capability, String provider, String apiFormat,
                             Boolean defaultModel, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) BigDecimal creditCost) {
            this(value, label, capability, provider, apiFormat, defaultModel, creditCost, "generation", List.of(), null, null);
        }
    }

    /**
     * AI模型列表响应
     *
     * @param models List<AiModelOption> 全部模型
     * @param imageModels List<String> 生图模型
     * @param videoModels List<String> 视频模型
     * @param textModels List<String> 文本模型
     * @param audioModels List<String> 音频模型
     */
    public record AiModelListResponse(List<AiModelOption> models, List<String> imageModels, List<String> videoModels, List<String> textModels, List<String> audioModels) {
    }

    /**
     * AI渠道配置
     *
     * @param id String 渠道ID
     * @param name String 渠道名称
     * @param baseUrl String 基础URL
     * @param apiKey String API Key
     * @param apiFormat String 调用格式
     * @param models List<String> 模型列表
     * @param modelGroups Map<String, List<String>> 模型分组映射
     */
    public record AiChannelConfig(String id, String name, String baseUrl, String apiKey, String apiFormat,
                                  List<String> models, Map<String, List<String>> modelGroups,
                                  BigDecimal creditsPerYuan, BigDecimal priceMultiplier,
                                  String priceRoundingMode, Integer priceRoundingScale,
                                  Boolean autoSyncEnabled, Integer syncIntervalMinutes,
                                  String catalogVersion, String pendingCatalogVersion,
                                  String catalogSnapshot, String lastSyncedAt,
                                  String lastSyncStatus, String lastSyncError,
                                  Boolean evolinkCostSettlementEnabled) {

        /** 保持旧调用方不携带 evolinkCostSettlementEnabled。 */
        public AiChannelConfig(String id, String name, String baseUrl, String apiKey, String apiFormat,
                               List<String> models, Map<String, List<String>> modelGroups,
                               BigDecimal creditsPerYuan, BigDecimal priceMultiplier,
                               String priceRoundingMode, Integer priceRoundingScale,
                               Boolean autoSyncEnabled, Integer syncIntervalMinutes,
                               String catalogVersion, String pendingCatalogVersion,
                               String catalogSnapshot, String lastSyncedAt,
                               String lastSyncStatus, String lastSyncError) {
            this(id, name, baseUrl, apiKey, apiFormat, models, modelGroups,
                    creditsPerYuan, priceMultiplier, priceRoundingMode, priceRoundingScale,
                    autoSyncEnabled, syncIntervalMinutes, catalogVersion, pendingCatalogVersion,
                    catalogSnapshot, lastSyncedAt, lastSyncStatus, lastSyncError, Boolean.FALSE);
        }

        /** 保持旧调用方仅携带模型分组映射。 */
        public AiChannelConfig(String id, String name, String baseUrl, String apiKey, String apiFormat,
                               List<String> models, Map<String, List<String>> modelGroups) {
            this(id, name, baseUrl, apiKey, apiFormat, models, modelGroups,
                    null, null, null, null, null, null, null, null, null, null, null, null);
        }

        /** 保持旧调用方使用空模型分组映射。 */
        public AiChannelConfig(String id, String name, String baseUrl, String apiKey, String apiFormat, List<String> models) {
            this(id, name, baseUrl, apiKey, apiFormat, models, Map.of());
        }

        /**
         * 读取指定模型的分组标识列表。
         *
         * @param modelName String 模型名称
         * @return List<String> 分组标识列表，未配置时返回空列表
         */
        public List<String> modelGroupsFor(String modelName) {
            if (modelGroups == null || modelGroups.isEmpty() || modelName == null) {
                return List.of();
            }
            List<String> groups = modelGroups.get(modelName.trim());
            return groups == null ? List.of() : groups;
        }
    }
}
