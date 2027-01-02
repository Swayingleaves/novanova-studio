package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import com.alibaba.fastjson2.JSONObject;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

/**
 * 漫剧生产工作台接口请求、响应与结构化领域数据。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-21 10:00
 */
public final class ComicDramaDtos {

    /** 禁止实例化数据结构工具类。 */
    private ComicDramaDtos() {
    }

    /** 漫剧项目分页摘要。 */
    public record ProjectSummary(String projectId, String scriptProjectId, String title, String projectType,
                                 String stage, int completionRate, int assetCount, int shotCount,
                                 int completedShotCount, int pendingUpdateCount, int runningTaskCount,
                                 String readiness, long revision, OffsetDateTime updatedAt, String coverUrl) {
    }

    /** 漫剧项目分页结果。 */
    public record ProjectListResponse(List<ProjectSummary> projects, long total, int page, int pageSize) {
    }

    /** 单个漫剧项目删除请求，期望修订号防止删除期间项目被其他操作修改。 */
    public record ProjectDeletion(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision) {
    }

    /** 批量删除漫剧生产项目请求，共享剧本不受影响。 */
    public record DeleteProjectsRequest(@NotEmpty @Size(max = 100) List<@NotNull @Valid ProjectDeletion> projects) {
    }

    /** 项目级生产设置。 */
    public record ProductionSettings(
            @NotBlank @Size(max = 32) String projectType,
            @Min(1) int targetEpisodeCount,
            @Min(0) int episodeTargetDuration,
            @Min(0) int overallDuration,
            @NotBlank @Size(max = 16) String orientation,
            @NotBlank @Size(max = 16) String aspectRatio,
            @Size(max = 8000) String visualStyle,
            @Size(max = 8000) String eraAtmosphere,
            @Size(max = 120) String targetPlatform,
            @Size(max = 200) String useCase) {
    }

    /** 视觉资产。 */
    public record Asset(@NotBlank @Size(max = 64) String id, @NotBlank @Size(max = 20) String assetType,
                        @Size(max = 64) String sourceEntityId, @NotBlank @Size(max = 200) String name,
                        @Size(max = 12000) String description, JSONObject voicePreference,
                        @NotBlank @Size(max = 20) String usageStatus, @Min(0) long revision,
                        OffsetDateTime createdAt, OffsetDateTime updatedAt) {
    }

    /** 视觉资产版本。 */
    public record AssetVersion(@NotBlank @Size(max = 64) String id, @NotBlank @Size(max = 64) String assetId,
                               @NotBlank @Size(max = 160) String versionName,
                               @NotBlank @Size(max = 40) String variantType,
                               @Size(max = 12000) String appearanceDescription,
                               List<JSONObject> referenceMedia, JSONObject attributes,
                               @NotBlank @Size(max = 20) String status, @Min(0) long revision,
                               OffsetDateTime createdAt, OffsetDateTime updatedAt) {
    }

    /** 正式镜头。 */
    public record Shot(@NotBlank @Size(max = 64) String id, @Size(max = 64) String sourceEpisodeId,
                       @Size(max = 64) String sourceSceneId, @Size(max = 30000) String sourceScriptExcerpt,
                       @Positive int shotNumber, @Min(0) int sortOrder,
                       @NotNull BigDecimal durationSeconds, @Size(max = 40) String shotSize,
                       @Size(max = 12000) String composition, @Size(max = 12000) String visualDescription,
                       @Size(max = 12000) String actionDescription, @Size(max = 8000) String cameraMovement,
                       @Size(max = 8000) String lightingAtmosphere, @Size(max = 8000) String dialogueVoiceover,
                       @Size(max = 8000) String soundDescription, @Size(max = 8000) String styleOverride,
                       boolean includeSubtitles,
                       @NotBlank @Size(max = 24) String productionStatus,
                       @NotNull List<@NotBlank @Size(max = 64) String> assetVersionIds,
                       @Min(0) long revision, OffsetDateTime createdAt, OffsetDateTime updatedAt,
                       @Size(max = 120) String screenTextCallout) {

        /** 兼容不包含 screenTextCallout 的 22 参构造。 */
        public Shot(String id, String sourceEpisodeId, String sourceSceneId, String sourceScriptExcerpt,
                    int shotNumber, int sortOrder, BigDecimal durationSeconds, String shotSize,
                    String composition, String visualDescription, String actionDescription,
                    String cameraMovement, String lightingAtmosphere, String dialogueVoiceover,
                    String soundDescription, String styleOverride, boolean includeSubtitles,
                    String productionStatus, List<String> assetVersionIds, long revision,
                    OffsetDateTime createdAt, OffsetDateTime updatedAt) {
            this(id, sourceEpisodeId, sourceSceneId, sourceScriptExcerpt, shotNumber, sortOrder, durationSeconds,
                    shotSize, composition, visualDescription, actionDescription, cameraMovement, lightingAtmosphere,
                    dialogueVoiceover, soundDescription, styleOverride, includeSubtitles, productionStatus,
                    assetVersionIds, revision, createdAt, updatedAt, "");
        }
    }

    /** 镜头拆分草稿。 */
    public record ShotDraft(String id, String projectId, String scopeType, String scopeId,
                            long baseProjectRevision, long baseScriptRevision, String baseScopeDigest,
                            String instruction, String model,
                            JSONObject draftData, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits, String status,
                            OffsetDateTime createdAt, OffsetDateTime confirmedAt) {
        /** 兼容不包含 baseScopeDigest 的既有 13 参数构造调用。 */
        public ShotDraft(String id, String projectId, String scopeType, String scopeId,
                         long baseProjectRevision, long baseScriptRevision, String instruction, String model,
                         JSONObject draftData, BigDecimal chargedCredits, String status,
                         OffsetDateTime createdAt, OffsetDateTime confirmedAt) {
            this(id, projectId, scopeType, scopeId, baseProjectRevision, baseScriptRevision, "",
                    instruction, model, draftData, chargedCredits, status, createdAt, confirmedAt);
        }
    }

    /** 镜头提示词版本。 */
    public record PromptVersion(String id, String shotId, int versionNumber, String sourceType,
                                String prompt, JSONObject sourceSnapshot, String model, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits,
                                String status, OffsetDateTime createdAt) {
    }

    /** 媒体任务或生成结果。 */
    public record MediaResult(String id, String targetType, String targetId, String mediaType, String taskId,
                              JSONObject inputSnapshot, JSONObject resultData, String status, boolean adopted,
                              String failureReason, OffsetDateTime createdAt, OffsetDateTime updatedAt) {
    }

    /** 上游变化影响项。 */
    public record ChangeImpact(String id, String sourceType, String sourceId, String targetType, String targetId,
                               String changeSummary, JSONObject impactSnapshot, String status,
                               OffsetDateTime createdAt, OffsetDateTime resolvedAt) {
    }

    /** P1结构化声音轨。 */
    public record VoiceTrack(@NotBlank @Size(max = 64) String id, @Size(max = 64) String shotId,
                             @Size(max = 64) String sourceBlockId, @Size(max = 64) String characterId,
                             @NotBlank @Size(max = 20) String trackType, @Size(max = 12000) String content,
                             @Size(max = 256) String voiceModel, @NotNull BigDecimal speechRate,
                             @Size(max = 120) String tone, @Size(max = 120) String emotion,
                             @NotBlank @Size(max = 20) String status, @Min(0) long revision,
                             @Size(max = 256) String audioStorageKey, @Positive Long audioDurationMs,
                             @Min(0) Long timelineStartMs, @Min(0) Long trimStartMs, @Positive Long trimEndMs,
                             OffsetDateTime createdAt, OffsetDateTime updatedAt) {
    }

    /** 分镜时间轴文字片段。 */
    public record TimelineText(@NotBlank @Size(max = 64) String id,
                               @NotBlank @Size(max = 2000) String content,
                               @Min(0) long startMs, @Positive long endMs,
                               @Min(0) @Max(2) int trackNumber,
                               @NotNull @DecimalMin("0") @DecimalMax("1") BigDecimal positionX,
                               @NotNull @DecimalMin("0") @DecimalMax("1") BigDecimal positionY,
                                @Min(12) @Max(120) int fontSize,
                                @NotBlank String fontFamily,
                                @NotBlank @Pattern(regexp = "#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?") String color,
                               @NotBlank @Pattern(regexp = "left|center|right") String alignment,
                               @Pattern(regexp = "#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?") String backgroundColor,
                               @Min(0) long revision, OffsetDateTime createdAt, OffsetDateTime updatedAt,
                               @Size(max = 64) String sourceShotId, boolean autoGenerated) {

        /** 兼容不包含来源镜头与自动生成标记的 15 参构造。 */
        public TimelineText(String id, String content, long startMs, long endMs, int trackNumber,
                            BigDecimal positionX, BigDecimal positionY, int fontSize, String fontFamily,
                            String color, String alignment, String backgroundColor, long revision,
                            OffsetDateTime createdAt, OffsetDateTime updatedAt) {
            this(id, content, startMs, endMs, trackNumber, positionX, positionY, fontSize, fontFamily,
                    color, alignment, backgroundColor, revision, createdAt, updatedAt, null, false);
        }
    }

    /** P1批量任务。 */
    public record BatchTask(String id, String batchType, String scopeType, JSONObject scope,
                            JSONObject modelSettings, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal estimatedCredits, int totalCount, int queuedCount,
                            int processingCount, int completedCount, int failedCount, int needsUpdateCount,
                            String status, OffsetDateTime confirmedAt, OffsetDateTime createdAt,
                            OffsetDateTime updatedAt) {
    }

    /** 无限画布节点绑定。 */
    public record CanvasBinding(String id, String entityType, String entityId, String canvasProjectId,
                                String nodeId, JSONObject bindingData, OffsetDateTime createdAt,
                                OffsetDateTime updatedAt) {
    }

    /** 工作区生产进度统计。 */
    public record ProductionProgress(int assetCount, int readyAssetCount, int shotCount, int completedShotCount,
                                     int pendingUpdateCount, int runningTaskCount) {
    }

    /** 项目生产工作区聚合数据。 */
    public record Workspace(String projectId, String scriptProjectId, ScriptDtos.ProjectDetail scriptProject,
                            ProductionSettings settings, long revision, int completionRate,
                            ProductionProgress productionProgress, Readiness readiness,
                            List<Asset> assets, List<Shot> shots, List<ShotDraft> shotDrafts,
                            List<PromptVersion> promptVersions, List<MediaResult> media, List<ChangeImpact> impacts,
                            List<VoiceTrack> voiceTracks, List<TimelineText> timelineTexts, int textTrackCount,
                            List<BatchTask> batchTasks,
                            List<CanvasBinding> canvasBindings) {
    }

    /** 生产准备度检查项。 */
    public record ReadinessItem(String key, String status, String title, String description, String targetSection) {
    }

    /** 漫剧生产准备度。 */
    public record Readiness(String projectId, boolean ready, List<ReadinessItem> items) {
    }

    /** 生成费用预估。 */
    public record GenerationEstimate(String targetType, int taskCount, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal estimatedCredits,
                                     String model, JSONObject settings, List<String> warnings, List<String> stalePromptShotIds) {
        public GenerationEstimate(String targetType, int taskCount, BigDecimal estimatedCredits, String model, JSONObject settings) {
            this(targetType, taskCount, estimatedCredits, model, settings, List.of(), List.of());
        }
    }

    /** 批量媒体任务创建结果。 */
    public record GenerationTaskResult(
            List<MediaResult> mediaResults,
            int taskCount,
            @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits) {
        public GenerationTaskResult(List<MediaResult> mediaResults, int taskCount) {
            this(mediaResults, taskCount, BigDecimal.ZERO);
        }
    }

    /** 通用写操作修订结果。 */
    public record MutationResult(String projectId, long revision, OffsetDateTime updatedAt) {
    }

    /** 通用项目标识请求。 */
    public record ProjectIdRequest(@NotBlank @Size(max = 64) String projectId) {
    }

    /** 初始化漫剧项目请求。 */
    public record InitializeProjectRequest(@NotBlank @Size(max = 64) String scriptProjectId,
                                           @Size(max = 32) String projectType,
                                           @Size(max = 8000) String visualStyle,
                                           @Pattern(regexp = "^$|9:16|16:9|1:1|3:4|4:3|2:3|3:2|21:9") String aspectRatio) {
        /** 兼容既有 2 参数构造调用。 */
        public InitializeProjectRequest(String scriptProjectId, String projectType) {
            this(scriptProjectId, projectType, null, null);
        }
    }

    /** 更新生产设置请求。 */
    public record UpdateSettingsRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                        @NotNull @Valid ProductionSettings settings) {
    }

    /** 资产列表请求。 */
    public record ListAssetsRequest(@NotBlank @Size(max = 64) String projectId, @Size(max = 20) String assetType) {
    }

    /** 保存视觉资产请求。 */
    public record SaveAssetRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                   @NotNull @Valid Asset asset) {
    }

    /** 资产版本列表请求。 */
    public record ListAssetVersionsRequest(@NotBlank @Size(max = 64) String projectId,
                                           @NotBlank @Size(max = 64) String assetId) {
    }

    /** 按资产版本标识批量查询请求。 */
    public record ListAssetVersionsByIdsRequest(@NotBlank @Size(max = 64) String projectId,
                                                @NotEmpty @Size(max = 1000) List<@NotBlank @Size(max = 64) String> versionIds) {
    }

    /** 保存资产版本请求。 */
    public record SaveAssetVersionRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                          @NotNull @Valid AssetVersion version) {
    }

    /**
     * 生成镜头草稿请求。
     * <p>shotDuration 是单镜头时长档位：short 约 5 秒，medium 为 5 到 8 秒，long 为 10 到 15 秒，extraLong 固定 30 秒，ultraLong 固定 45 秒。</p>
     */
    public record GenerateShotDraftRequest(@NotBlank @Size(max = 64) String projectId,
                                           @Size(max = 64) String episodeId, @Size(max = 64) String sceneId,
                                           @Min(1) @Max(StoryboardDtos.MAX_SHOT_COUNT) Integer shotCount, @Size(max = 120) String rhythm,
                                           @Size(max = 8000) String focus,
                                           @NotBlank @Pattern(regexp = "short|medium|long|extraLong|ultraLong") String shotDuration,
                                           @NotBlank @Size(max = 256) String model,
                                           @AssertTrue(message = "生成镜头草稿前必须明确确认费用") boolean confirmed) {
    }

    /** 确认镜头草稿请求。 */
    public record ConfirmShotDraftRequest(@NotBlank @Size(max = 64) String projectId,
                                          @Min(0) long expectedRevision,
                                          @NotBlank @Size(max = 64) String draftId) {
    }

    /** 保存用户编辑后的镜头草稿请求。 */
    public record UpdateShotDraftRequest(@NotBlank @Size(max = 64) String projectId,
                                         @Min(0) long expectedRevision,
                                         @NotBlank @Size(max = 64) String draftId,
                                         @NotNull JSONObject draftData) {
    }

    /** 放弃待确认镜头草稿请求。 */
    public record DiscardShotDraftRequest(@NotBlank @Size(max = 64) String projectId,
                                          @Min(0) long expectedRevision,
                                          @NotBlank @Size(max = 64) String draftId) {
    }

    /** 镜头列表请求。 */
    public record ListShotsRequest(@NotBlank @Size(max = 64) String projectId,
                                   @Size(max = 64) String episodeId, @Size(max = 64) String sceneId) {
    }

    /** 保存镜头请求。 */
    public record SaveShotRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                  @NotNull @Valid Shot shot) {
    }

    /** 镜头排序请求。 */
    public record ReorderShotsRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                      @NotEmpty List<@NotBlank @Size(max = 64) String> shotIds) {
    }

    /** 删除镜头请求。 */
    public record DeleteShotRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                    @NotBlank @Size(max = 64) String shotId, @AssertTrue boolean confirm) {
    }

    /** 镜头删除影响预检结果。 */
    public record ShotDeleteImpact(String shotId, int affectedMediaCount, List<String> mediaIds,
                                   boolean requiresConfirmation) {
    }

    /** 镜头删除影响预检请求。 */
    public record ShotDeleteImpactRequest(@NotBlank @Size(max = 64) String projectId,
                                          @NotBlank @Size(max = 64) String shotId) {
    }

    /** 视觉资产删除影响预检请求（支持单条或批量）。 */
    public record AssetDeleteImpactRequest(@NotBlank @Size(max = 64) String projectId,
                                           @NotEmpty @Size(max = 200) List<@NotBlank @Size(max = 64) String> assetIds) {
    }

    /** 受资产删除影响的镜头摘要。 */
    public record AssetDeleteAffectedShot(String shotId, int shotNumber) {
    }

    /** 视觉资产删除影响预检结果。 */
    public record AssetDeleteImpact(List<String> assetIds, int versionCount, int affectedMediaCount,
                                    List<AssetDeleteAffectedShot> affectedShots, int affectedPromptCount,
                                    int runningTaskCount, boolean hasScriptSource) {
    }

    /** 确认删除视觉资产请求（支持单条或批量）。 */
    public record DeleteAssetsRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                      @NotEmpty @Size(max = 200) List<@NotBlank @Size(max = 64) String> assetIds,
                                      @AssertTrue boolean confirm) {
    }

    /** AI合成镜头提示词请求。 */
    public record ComposePromptRequest(@NotBlank @Size(max = 64) String projectId,
                                       @NotBlank @Size(max = 64) String shotId,
                                       @NotBlank @Size(max = 256) String model,
                                       Long expectedPricingRevision,
                                       @AssertTrue(message = "合成提示词前必须明确确认费用") boolean confirmed) {
        /** 兼容4参构造。 */
        public ComposePromptRequest(String projectId, String shotId, String model, boolean confirmed) {
            this(projectId, shotId, model, null, confirmed);
        }
    }

    /** 批量合成镜头提示词请求，一次提交多个镜头由服务端并发处理。 */
    public record ComposePromptsRequest(@NotBlank @Size(max = 64) String projectId,
                                        @Min(0) long expectedRevision,
                                        @NotEmpty @Size(max = 100, message = "单次批量合成最多支持100个镜头") List<@NotBlank @Size(max = 64) String> shotIds,
                                        @NotBlank @Size(max = 256) String model,
                                        Long expectedPricingRevision,
                                        @AssertTrue(message = "合成提示词前必须明确确认费用") boolean confirmed,
                                        @Size(max = 2000) String instruction,
                                        @Size(max = 32) String mode,
                                        Boolean skipUnchanged) {
        /** 兼容5参构造。 */
        public ComposePromptsRequest(String projectId, long expectedRevision, List<String> shotIds, String model, boolean confirmed) {
            this(projectId, expectedRevision, shotIds, model, null, confirmed, null, null, null);
        }

        /** 兼容6参构造。 */
        public ComposePromptsRequest(String projectId, long expectedRevision, List<String> shotIds, String model,
                                     Long expectedPricingRevision, boolean confirmed) {
            this(projectId, expectedRevision, shotIds, model, expectedPricingRevision, confirmed, null, null, null);
        }
    }

    /** 批量合成结果：成功与失败的镜头标识、失败原因、实际扣费与Token消耗汇总。 */
    public record ComposePromptsResult(List<String> succeededShotIds, List<String> failedShotIds, String failureMessage,
                                       @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits,
                                       TokenUsageSummary tokenUsage) {
        /** 兼容4参构造。 */
        public ComposePromptsResult(List<String> succeededShotIds, List<String> failedShotIds,
                                    String failureMessage, BigDecimal chargedCredits) {
            this(succeededShotIds, failedShotIds, failureMessage, chargedCredits, TokenUsageSummary.empty());
        }
    }

    /** 手动保存提示词请求。 */
    public record SavePromptRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                    @NotBlank @Size(max = 64) String shotId,
                                    @NotBlank @Size(max = 16000) String prompt,
                                    Integer expectedPromptVersion, @Size(max = 64) String sourcePromptVersionId,
                                    Boolean syncReferences) {
        public SavePromptRequest(String projectId, long expectedRevision, String shotId, String prompt,
                                 Integer expectedPromptVersion, String sourcePromptVersionId) {
            this(projectId, expectedRevision, shotId, prompt, expectedPromptVersion, sourcePromptVersionId, null);
        }
    }

    /** 生成报价请求。 */
    public record EstimateGenerationRequest(@NotBlank @Size(max = 64) String projectId,
                                            @NotBlank @Size(max = 24) String targetType,
                                            @NotEmpty List<@NotBlank @Size(max = 64) String> targetIds,
                                            @NotBlank @Size(max = 256) String model,
                                            @NotNull JSONObject settings) {
    }

    /** 创建媒体生成任务请求。 */
    public record CreateGenerationTaskRequest(@NotBlank @Size(max = 64) String projectId,
                                              @Min(0) long expectedRevision,
                                              @NotBlank @Size(max = 24) String targetType,
                                              @NotEmpty List<@NotBlank @Size(max = 64) String> targetIds,
                                              @NotBlank @Size(max = 256) String model,
                                              @NotNull JSONObject settings, @AssertTrue boolean confirmed) {
    }

    /** 查询媒体结果请求。 */
    public record ListMediaRequest(@NotBlank @Size(max = 64) String projectId, @Size(max = 64) String shotId,
                                   @Size(max = 64) String assetId) {
    }

    /** 采用媒体结果请求。 */
    public record AdoptMediaRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                    @NotBlank @Size(max = 64) String mediaId) {
    }

    /**
     * 确认处理上游变化请求。
     *
     * @param scope 处理范围：{@code all} 或某个目标类型
     * @param targetId 只处理该目标，空表示不限
     * @param sourceType 只处理来自该来源类型的变更，空表示不限
     * @param sourceId 只处理来自该来源标识的变更，空表示不限
     */
    public record ConfirmUpdateRequest(@NotBlank @Size(max = 64) String projectId,
                                       @Min(0) long expectedRevision,
                                       @NotBlank @Size(max = 24) String scope,
                                       @Size(max = 64) String targetId,
                                       @Size(max = 24) String sourceType,
                                       @Size(max = 64) String sourceId,
                                       @NotBlank @jakarta.validation.constraints.Pattern(regexp = "keepOld|update",
                                               message = "resolution仅支持keepOld或update") String resolution,
                                       @AssertTrue boolean confirmed) {
    }

    /** 查询声音轨请求。 */
    public record ListVoiceTracksRequest(@NotBlank @Size(max = 64) String projectId,
                                         @Size(max = 64) String shotId) {
    }

    /** 保存声音轨请求。 */
    public record SaveVoiceTrackRequest(@NotBlank @Size(max = 64) String projectId,
                                        @Min(0) long expectedRevision,
                                        @NotNull @Valid VoiceTrack voiceTrack) {
    }

    /** 查询分镜时间轴文字片段请求。 */
    public record ListTimelineTextsRequest(@NotBlank @Size(max = 64) String projectId) {
    }

    /** 保存分镜时间轴文字片段请求。 */
    public record SaveTimelineTextRequest(@NotBlank @Size(max = 64) String projectId,
                                          @Min(0) long expectedRevision,
                                          @NotNull @Valid TimelineText timelineText) {
    }

    /** 批量保存同轨文字片段换位请求。 */
    public record ReorderTimelineTextsRequest(@NotBlank @Size(max = 64) String projectId,
                                              @Min(0) long expectedRevision,
                                              @NotEmpty List<@NotNull @Valid TimelineText> timelineTexts) {
    }

    /** 删除分镜时间轴文字片段请求。 */
    public record DeleteTimelineTextRequest(@NotBlank @Size(max = 64) String projectId,
                                            @Min(0) long expectedRevision,
                                            @NotBlank @Size(max = 64) String timelineTextId) {
    }

    /** 删除新增文字轨道请求。 */
    public record DeleteTextTrackRequest(@NotBlank @Size(max = 64) String projectId,
                                         @Min(0) long expectedRevision,
                                         @Min(1) @Max(2) int trackNumber) {
    }

    /** 同步时间轴字幕与花字请求。 */
    public record SyncTimelineSubtitlesRequest(
            @NotBlank @Size(max = 64) String projectId,
            @Size(max = 64) String episodeId,
            Boolean overwriteAuto,
            Map<@NotBlank @Size(max = 64) String, @Positive Long> shotDurationMsMap) {
    }

    /** 同步时间轴字幕与花字响应。 */
    public record SyncTimelineSubtitlesResult(
            List<TimelineText> timelineTexts,
            int textTrackCount,
            int createdCount,
            int dialogueCreatedCount,
            int calloutCreatedCount,
            int removedCount,
            int preservedManualCount,
            long revision) {
    }

    /** 创建批量任务请求。 */
    public record CreateBatchTaskRequest(@NotBlank @Size(max = 64) String projectId,
                                         @Min(0) long expectedRevision, @NotBlank @Size(max = 20) String scope,
                                         @NotEmpty List<@NotBlank @Size(max = 64) String> targetIds,
                                         @NotBlank @Size(max = 24) String taskType,
                                         @NotBlank @Size(max = 256) String model,
                                         @NotNull JSONObject settings, @AssertTrue boolean confirmed) {
    }

    /** 画布绑定列表请求。 */
    public record ListCanvasBindingsRequest(@NotBlank @Size(max = 64) String projectId) {
    }

    /** 创建或更新画布绑定请求。 */
    public record BindCanvasRequest(@NotBlank @Size(max = 64) String projectId,
                                    @Min(0) long expectedRevision,
                                    @NotBlank @Size(max = 128) String canvasProjectId,
                                    @NotBlank @Size(max = 32) String entityType,
                                    @NotBlank @Size(max = 64) String entityId,
                                    @NotBlank @Size(max = 128) String nodeId) {
    }

    /** 漫剧制片助手对话请求。 */
    public record AgentChatRequest(@NotBlank @Size(max = 64) String projectId,
                                   @Size(max = 64) String episodeId,
                                   @Size(max = 64) String selectedShotId,
                                   List<@NotBlank @Size(max = 64) String> mentionedShotIds,
                                   @NotBlank @Size(max = 8000) String message,
                                   @Size(max = 256) String model,
                                   List<Long> skillIds) {
        /** 保留六参数构造方式。 */
        public AgentChatRequest(String projectId, String episodeId, String selectedShotId,
                                List<String> mentionedShotIds, String message, String model) {
            this(projectId, episodeId, selectedShotId, mentionedShotIds, message, model, null);
        }
    }

    /** 制片助手已立即生效的镜头修改摘要。 */
    public record AgentAppliedEdit(String shotId, int shotNumber, List<String> updatedFields) {
    }

    /** 制片助手提出的待确认动作建议（涉及扣费或长流程时由前端展示预算并确认）。 */
    public record AgentActionSuggestion(String actionType, String label, String description, List<String> shotIds) {
    }

    /** 漫剧制片助手单轮对话响应。 */
    public record AgentChatResponse(String sessionId, String messageId, String reply,
                                    List<AgentAppliedEdit> appliedEdits,
                                    List<AgentActionSuggestion> suggestions,
                                    boolean workspaceChanged,
                                    TokenUsageSummary tokenUsage) {
        /** 兼容6参构造。 */
        public AgentChatResponse(String sessionId, String messageId, String reply,
                                 List<AgentAppliedEdit> appliedEdits,
                                 List<AgentActionSuggestion> suggestions,
                                 boolean workspaceChanged) {
            this(sessionId, messageId, reply, appliedEdits, suggestions, workspaceChanged, TokenUsageSummary.empty());
        }
    }

    /** 漫剧制片助手运行中的回合实时快照，用于切页返回或刷新后的实时状态恢复。 */
    public record ActiveAgentTurn(
            String requestId,
            String status,
            List<com.novanovastudio.agent.dto.AgentTimelineItem> liveTimeline,
            String streamingText) {
    }

    /** 漫剧制片助手历史会话响应。 */
    public record AgentHistoryResponse(String sessionId,
                                       List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                       List<Long> skillIds,
                                       List<com.novanovastudio.agent.dto.AgentTimelineItem> timeline,
                                       Map<String, Object> suspendedQuestion,
                                       ActiveAgentTurn activeTurn,
                                       List<ActiveOperationSnapshot> activeOperations,
                                       List<EpisodePipeline> pipelines) {
        /** 保留两参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages) {
            this(sessionId, messages, List.of(), List.of(), null, null, List.of(), List.of());
        }

        /** 保留三参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                    List<Long> skillIds) {
            this(sessionId, messages, skillIds, List.of(), null, null, List.of(), List.of());
        }

        /** 保留五参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                    List<Long> skillIds,
                                    List<com.novanovastudio.agent.dto.AgentTimelineItem> timeline,
                                    Map<String, Object> suspendedQuestion) {
            this(sessionId, messages, skillIds, timeline, suspendedQuestion, null, List.of(), List.of());
        }

        /** 保留六参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                    List<Long> skillIds,
                                    List<com.novanovastudio.agent.dto.AgentTimelineItem> timeline,
                                    Map<String, Object> suspendedQuestion,
                                    ActiveAgentTurn activeTurn) {
            this(sessionId, messages, skillIds, timeline, suspendedQuestion, activeTurn, List.of(), List.of());
        }

        /** 保留七参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                    List<Long> skillIds,
                                    List<com.novanovastudio.agent.dto.AgentTimelineItem> timeline,
                                    Map<String, Object> suspendedQuestion,
                                    ActiveAgentTurn activeTurn,
                                    List<ActiveOperationSnapshot> activeOperations) {
            this(sessionId, messages, skillIds, timeline, suspendedQuestion, activeTurn, activeOperations, List.of());
        }
    }

    /** 漫剧异步操作单项快照（场次拆镜或单镜提示词合成）。 */
    public record OperationItemSnapshot(
            /** 子项标识（如 seg-0 或 shotId）。 */
            String id,
            /** 子项名称（如「第1场 · 书房」或「镜头 #3」）。 */
            String name,
            /** 子项辅助说明（如「预计约 3 镜」或产出镜数）。 */
            String meta,
            /** 子项状态：pending / running / warning / done / failed。 */
            String status,
            /** 子项右侧状态文案（如「排队中」「执行中」「第1次重试」「已完成」）。 */
            String statusText,
            /** 子项补充详情或失败原因（可持久化）。 */
            String detailText,
            /** 执行中累积的思考流预览（仅内存保留，不落库）。 */
            String streamThinking,
            /** 执行中累积的生成文本预览（仅内存保留，不落库）。 */
            String streamOutput,
            /** 子项执行耗时毫秒数。 */
            long durationMs,
            /** 子项已消耗积分。 */
            @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits,
            /** 子项已消耗总 Token 数。 */
            long totalTokens) {
    }

    /** 漫剧异步操作整体快照，用于页面刷新或切回时续接进度。 */
    public record ActiveOperationSnapshot(
            /** 操作唯一标识。 */
            String operationId,
            /** 所属漫剧项目标识。 */
            String projectId,
            /** 操作类型：splitShots / composePrompts。 */
            String kind,
            /** 进度卡片标题。 */
            String title,
            /** 使用的文本模型名称。 */
            String model,
            /** 操作整体状态：running / done / failed / canceled。 */
            String status,
            /** 头部实时汇总文案。 */
            String summary,
            /** 子项总数。 */
            int totalCount,
            /** 已完成子项数。 */
            int completedCount,
            /** 失败子项数。 */
            int failedCount,
            /** 当前累计消耗积分。 */
            @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits,
            /** 当前累计消耗 Token 数。 */
            long totalTokens,
            /** 操作启动时间戳毫秒数。 */
            long startedAt,
            /** 按顺序排列的子项快照。 */
            List<OperationItemSnapshot> items,
            /** 关联分集标识（拆镜头等按分集执行的操作携带，用于前端按分集隔离骨架屏）。 */
            String episodeId) {
        /** 保留不携带分集标识的 14 参数构造方式。 */
        public ActiveOperationSnapshot(String operationId, String projectId, String kind, String title,
                                       String model, String status, String summary, int totalCount,
                                       int completedCount, int failedCount, BigDecimal chargedCredits,
                                       long totalTokens, long startedAt, List<OperationItemSnapshot> items) {
            this(operationId, projectId, kind, title, model, status, summary, totalCount,
                    completedCount, failedCount, chargedCredits, totalTokens, startedAt, items, null);
        }
    }

    /** 启动漫剧异步操作响应。 */
    public record AsyncOperationStartResponse(
            /** 异步操作标识。 */
            String operationId,
            /** 绑定的项目助手会话标识。 */
            String sessionId,
            /** 操作初始快照。 */
            ActiveOperationSnapshot operation) {
    }

    /** 取消漫剧异步操作请求。 */
    public record CancelOperationRequest(
            /** 所属漫剧项目标识。 */
            @NotBlank @Size(max = 64) String projectId,
            /** 待取消的操作标识。 */
            @NotBlank @Size(max = 64) String operationId) {
    }

    /** 漫剧制片助手流式回合受理响应。 */
    public record AgentStreamStartResponse(String sessionId, String requestId, String status) {
    }

    /** 提交漫剧助手 ask_user_questions 追问回答以断点恢复请求。 */
    public record SubmitQuestionAnswersRequest(
            @NotBlank @Size(max = 64) String projectId,
            @NotBlank @Size(max = 64) String sessionId,
            String callId,
            Boolean skipped,
            List<Map<String, Object>> answers,
            @Size(max = 64) String episodeId,
            @Size(max = 64) String selectedShotId,
            List<@NotBlank @Size(max = 64) String> mentionedShotIds,
            @Size(max = 256) String model,
            List<Long> skillIds) {
    }

    /** 取消正在执行的漫剧助手流式请求。 */
    public record CancelAgentChatRequest(
            @NotBlank @Size(max = 64) String projectId,
            @NotBlank @Size(max = 64) String sessionId) {
    }

    /** 追加一条前端产生的漫剧制片助手对话记录。 */
    public record AppendAgentMessageRequest(
            @NotBlank @Size(max = 64) String projectId,
            @NotBlank @Pattern(regexp = "user|assistant") String role,
            @NotBlank @Size(max = 4000) String text,
            @Size(max = 20000) String meta) {
    }

    /** 单集一键出集流水线记录。 */
    public record EpisodePipeline(String id, String projectId, String episodeId, String executionMode,
                                  String currentStep, String status, JSONObject config, JSONObject progress,
                                  String errorMessage, OffsetDateTime createdAt, OffsetDateTime updatedAt) {
    }

    /** 启动单集一键出集流水线请求。 */
    public record StartEpisodePipelineRequest(@NotBlank @Size(max = 64) String projectId,
                                              @Size(max = 64) String episodeId,
                                              @NotBlank @Pattern(regexp = "review|auto") String executionMode,
                                              boolean includeSplit,
                                              boolean includeAssets,
                                              boolean includePrompts,
                                              boolean includeVideos,
                                              boolean includeExport,
                                              @Size(max = 256) String textModel,
                                              @Size(max = 256) String imageModel,
                                              @Size(max = 256) String videoModel,
                                              @Pattern(regexp = "short|medium|long|extraLong|ultraLong") String shotDuration,
                                              @Size(max = 120) String rhythm,
                                              @Size(max = 32) String videoSize,
                                              @Size(max = 32) String videoResolution,
                                              Long expectedPricingRevision,
                                              @AssertTrue(message = "启动一键出集流水线前必须明确确认预算") boolean confirmed,
                                              @Size(max = 128) String suggestionKey) {
        /** 兼容不携带建议卡片标识的构造方式。 */
        public StartEpisodePipelineRequest(String projectId, String episodeId, String executionMode,
                                           boolean includeSplit, boolean includeAssets, boolean includePrompts,
                                           boolean includeVideos, boolean includeExport, String textModel,
                                           String imageModel, String videoModel, String shotDuration,
                                           String rhythm, String videoSize, String videoResolution,
                                           Long expectedPricingRevision, boolean confirmed) {
            this(projectId, episodeId, executionMode, includeSplit, includeAssets, includePrompts,
                    includeVideos, includeExport, textModel, imageModel, videoModel, shotDuration,
                    rhythm, videoSize, videoResolution, expectedPricingRevision, confirmed, null);
        }
    }

    /** 查询指定分集最新一键出集流水线请求。 */
    public record GetEpisodePipelineRequest(@NotBlank @Size(max = 64) String projectId,
                                            @Size(max = 64) String episodeId) {
    }

    /** 继续或取消单集一键出集流水线请求。 */
    public record EpisodePipelineActionRequest(@NotBlank @Size(max = 64) String projectId,
                                               @NotBlank @Size(max = 64) String pipelineId,
                                               @Size(max = 256) String videoModel,
                                               @Size(max = 32) String videoSize,
                                               @Size(max = 32) String videoResolution,
                                               Boolean generateAudio,
                                               List<@NotBlank @Size(max = 64) String> targetShotIds) {
        /** 保留不携带视频确认参数的两参数构造方式。 */
        public EpisodePipelineActionRequest(String projectId, String pipelineId) {
            this(projectId, pipelineId, null, null, null, null, null);
        }
    }
}
