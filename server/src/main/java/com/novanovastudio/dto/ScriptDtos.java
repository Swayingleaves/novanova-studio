package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;

import com.alibaba.fastjson2.JSONObject;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

/**
 * 剧本创作项目、结构化正文、版本与AI草稿数据结构。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-20 10:00
 */
public final class ScriptDtos {

    /** 禁止实例化数据结构容器。 */
    private ScriptDtos() {
    }

    /** 剧本模板结构段。 */
    public record TemplateSection(String id, String title, String sectionType, String guidance, int sortOrder) {
    }

    /** 剧本模板。 */
    public record ScriptTemplate(String templateKey, String category, String name, String description,
                                 String contentType, String genre, String structureType,
                                 int recommendedEpisodeCount, List<TemplateSection> sections) {
    }

    /** 项目列表摘要。 */
    public record ProjectSummary(String id, String title, String contentType, String genre, String logline,
                                 String coverUrl, String stage, int completionRate, int episodeCount, int targetEpisodeCount,
                                 boolean productionStarted, long revision, OffsetDateTime updatedAt) {
    }

    /** 分页项目列表。 */
    public record ProjectListResponse(List<ProjectSummary> projects, long total, int page, int pageSize) {
    }

    /** 项目基础概览。 */
    public record ProjectOverview(
            @NotBlank(message = "项目名称不能为空") @Size(max = 120, message = "项目名称不能超过120字") String title,
            @NotBlank(message = "内容形式不能为空")
            @Pattern(regexp = "comicDrama|liveActionShort|animation|advertisement|musicVideo|storyShort",
                    message = "内容形式不受支持") String contentType,
            @Size(max = 80, message = "题材不能超过80字") String genre,
            @Size(max = 2000, message = "一句话创意不能超过2000字") String logline,
            @Size(max = 20000, message = "故事简介不能超过20000字") String synopsis,
            @Min(value = 0, message = "目标时长不能小于0") @Max(value = 864000, message = "目标时长不能超过10天") int targetDurationSeconds,
            @Min(value = 1, message = "目标集数不能小于1") @Max(value = 1000, message = "目标集数不能超过1000") int targetEpisodeCount,
            @Size(max = 8000, message = "叙事风格不能超过8000字") String narrativeStyle,
            @Size(max = 8000, message = "故事主题不能超过8000字") String theme,
            @Size(max = 30000, message = "主线剧情不能超过30000字") String mainPlot,
            @Size(max = 12000, message = "主要冲突不能超过12000字") String mainConflict,
            @Size(max = 12000, message = "结局方向不能超过12000字") String endingDirection) {
    }

    /** 大纲结构段。 */
    public record OutlineSection(@NotBlank @Size(max = 64) String id,
                                 @NotBlank @Pattern(regexp = "act|mainPlot|subplot|characterArc") String sectionType,
                                 @NotBlank @Size(max = 120) String title, @Size(max = 30000) String content,
                                 @Min(0) int sortOrder) {
    }

    /** 故事关键事件。 */
    public record StoryEvent(@NotBlank @Size(max = 64) String id, @Size(max = 64) String outlineSectionId,
                             @Size(max = 64) String episodeId, @Size(max = 64) String sceneId,
                             @NotBlank @Pattern(regexp = "plot|conflict|suspense|twist|climax|ending") String eventType,
                             @NotBlank @Size(max = 160) String title,
                             @Size(max = 12000) String description, @Min(0) int sortOrder) {
    }

    /** 人物文字设定。 */
    public record Character(
            @NotBlank @Size(max = 64) String id, @NotBlank @Size(max = 120) String name,
            @Size(max = 40) String gender,
            @Size(max = 4000) String identity, @Size(max = 40) String age, @Size(max = 120) String occupation,
            @Size(max = 80) String roleType, @Size(max = 8000) String personality,
            @Size(max = 8000) String valuesDescription, @Size(max = 8000) String goal,
            @Size(max = 8000) String desire, @Size(max = 8000) String fear,
            @Size(max = 8000) String motivation, @Size(max = 12000) String appearanceDescription,
            @Size(max = 8000) String habits, @Size(max = 8000) String speechStyle,
            @Size(max = 16000) String backgroundStory, @Size(max = 16000) String characterArc,
            @Min(0) int sortOrder) {
        /** 显式声明规范构造器并归一化 gender，兼容缺少 gender 的历史快照与模型同义词。 */
        @com.alibaba.fastjson2.annotation.JSONCreator
        public Character {
            gender = normalizeGender(gender);
        }

        /** 兼容不包含 gender 的既有 18 参数构造调用。 */
        public Character(
                String id, String name, String identity, String age, String occupation,
                String roleType, String personality, String valuesDescription, String goal,
                String desire, String fear, String motivation, String appearanceDescription,
                String habits, String speechStyle, String backgroundStory, String characterArc,
                int sortOrder) {
            this(id, name, "", identity, age, occupation, roleType, personality, valuesDescription,
                    goal, desire, fear, motivation, appearanceDescription, habits, speechStyle,
                    backgroundStory, characterArc, sortOrder);
        }

        /** 归一化人物性别或视觉性别特征枚举，未知值安全回退空串。 */
        public static String normalizeGender(String value) {
            if (value == null || value.isBlank()) {
                return "";
            }
            String normalized = value.trim().toLowerCase(java.util.Locale.ROOT)
                    .replace("　", "")
                    .replaceAll("\\s+", "");
            int parenIdx = normalized.indexOf('(');
            if (parenIdx < 0) parenIdx = normalized.indexOf('（');
            if (parenIdx > 0) {
                normalized = normalized.substring(0, parenIdx);
            }
            return switch (normalized) {
                case "male", "m", "man", "boy", "男", "男性", "男人", "男生", "少年", "青年男性", "成年男性", "中年男性", "老年男性", "老翁", "先生" -> "male";
                case "female", "f", "woman", "girl", "女", "女性", "女人", "女生", "少女", "青年女性", "成年女性", "中年女性", "老年女性", "老妇", "女士" -> "female";
                case "masculine", "masculine-leaning", "偏男", "偏男性", "偏男性特征", "偏男性向", "男性向", "男性化", "偏阳刚" -> "masculine";
                case "feminine", "feminine-leaning", "偏女", "偏女性", "偏女性特征", "偏女性向", "女性向", "女性化", "偏阴柔" -> "feminine";
                case "androgynous", "neutral", "unisex", "nonbinary", "non-binary", "中性", "中性气质", "中性特征", "雌雄莫辨", "无明显性别特征", "双性" -> "androgynous";
                case "none", "genderless", "agender", "n/a", "na", "无性别", "无", "非人", "无性别非人类", "无性别非人类形态" -> "none";
                default -> {
                    if (normalized.startsWith("偏男") || normalized.contains("男性向") || normalized.contains("男性特征")) yield "masculine";
                    if (normalized.startsWith("偏女") || normalized.contains("女性向") || normalized.contains("女性特征")) yield "feminine";
                    if (normalized.startsWith("中性") || normalized.contains("雌雄莫辨")) yield "androgynous";
                    if (normalized.contains("无性别")) yield "none";
                    if (normalized.equals("男") || normalized.startsWith("男/")) yield "male";
                    if (normalized.equals("女") || normalized.startsWith("女/")) yield "female";
                    yield "";
                }
            };
        }

        /** 返回用于生图提示词、声线偏好与写作上下文的中文性别语义文本。 */
        public static String genderVisualLabel(String value) {
            return switch (normalizeGender(value)) {
                case "male" -> "男性";
                case "female" -> "女性";
                case "masculine" -> "非人类，偏男性特征（男性向外观）";
                case "feminine" -> "非人类，偏女性特征（女性向外观）";
                case "androgynous" -> "中性气质外观";
                case "none" -> "无性别非人类形态";
                default -> "";
            };
        }

        /** 返回用于声线描述的简洁中文性别标签；无性别/未知返回空串。 */
        public static String genderVoiceLabel(String value) {
            return switch (normalizeGender(value)) {
                case "male" -> "男性";
                case "female" -> "女性";
                case "masculine" -> "偏男性特征";
                case "feminine" -> "偏女性特征";
                case "androgynous" -> "中性";
                default -> "";
            };
        }
    }

    /** 人物关系。 */
    public record CharacterRelation(
            @NotBlank @Size(max = 64) String id, @NotBlank @Size(max = 64) String sourceCharacterId,
            @NotBlank @Size(max = 64) String targetCharacterId, @NotBlank @Size(max = 120) String relationshipType,
            @NotBlank @Pattern(regexp = "directed|bidirectional") String relationshipDirection,
            @Size(max = 120) String storyStage,
            @Size(max = 8000) String conflictDescription, @Size(max = 8000) String description,
            @Min(0) int sortOrder) {
    }

    /** 世界观基础设定。 */
    public record WorldSetting(@Size(max = 160) String era, @Size(max = 240) String region,
                               @Size(max = 12000) String socialBackground, @Size(max = 8000) String overallTone) {
    }

    /** 世界观分类条目。 */
    public record WorldItem(@NotBlank @Size(max = 64) String id,
                            @NotBlank @Pattern(regexp = "rule|organization|faction|hierarchy|restriction|history") String itemType,
                            @NotBlank @Size(max = 160) String name, @Size(max = 12000) String description,
                            @Min(0) int sortOrder) {
    }

    /** 场景地点文字设定。 */
    public record Location(@NotBlank @Size(max = 64) String id, @NotBlank @Size(max = 160) String name,
                           @Size(max = 8000) String spacePurpose, @Size(max = 8000) String narrativeRole,
                           @Size(max = 120) String defaultTime, @Size(max = 120) String weather,
                           @Size(max = 8000) String atmosphere, @Size(max = 8000) String keyObjects,
                           @Size(max = 12000) String mainEvents, @Min(0) int sortOrder) {
    }

    /** 分集摘要。 */
    public record EpisodeSummary(@NotBlank @Size(max = 64) String id, @Min(1) int episodeNumber,
                                 @NotBlank @Size(max = 160) String title, @Size(max = 16000) String summary,
                                 @Size(max = 12000) String keyEvents, @Size(max = 12000) String mainConflict,
                                 @Size(max = 12000) String climax, @Size(max = 12000) String endingHook,
                                 @Size(max = 12000) String openingHook,
                                 @Min(0) @Max(86400) int targetDurationSeconds,
                                 @NotBlank @Pattern(regexp = "planning|draft|complete") String completionStatus,
                                 @Min(0) int sortOrder) {
        /** 显式声明规范构造器并归一化可选字段，兼容历史快照与缺少 openingHook 的模型输出。 */
        @com.alibaba.fastjson2.annotation.JSONCreator
        public EpisodeSummary {
            openingHook = openingHook == null ? "" : openingHook;
        }

        /** 兼容不包含 openingHook 的既有 11 参数构造调用。 */
        public EpisodeSummary(String id, int episodeNumber, String title, String summary, String keyEvents,
                              String mainConflict, String climax, String endingHook,
                              int targetDurationSeconds, String completionStatus, int sortOrder) {
            this(id, episodeNumber, title, summary, keyEvents, mainConflict, climax, endingHook, "",
                    targetDurationSeconds, completionStatus, sortOrder);
        }
    }

    /**
     * 结构化剧本正文块。
     *
     * @param origin 内容来源：{@code original} 来自原著事实，{@code adapted} 为 AI 新增的改编创作。
     *               由服务端归一，模型填其他值或留空都按 {@code original} 处理，避免整批草稿作废。
     * @param deliveryType 对白/旁白传递方式：{@code normal}、{@code os}、{@code vo}、{@code phone}、{@code broadcast}。
     *                     由服务端归一，未知值回退 {@code normal}，避免模型填错导致整批草稿作废。
     * @param emotionCue 表演情绪、语气或微表情提示，与纯台词分离以免污染下游配音。
     */
    public record ScriptBlock(@NotBlank @Size(max = 64) String id,
                              @NotBlank @Pattern(regexp = "action|dialogue|narration|transition") String blockType,
                              @Size(max = 64) String characterId, @Size(max = 30000) String content,
                              String origin, String deliveryType, @Size(max = 160) String emotionCue,
                              @Min(0) int sortOrder) {
        /** 显式声明规范构造器并归一化新增可选字段。 */
        @com.alibaba.fastjson2.annotation.JSONCreator
        public ScriptBlock {
            deliveryType = normalizeDeliveryType(deliveryType);
            emotionCue = emotionCue == null ? "" : (emotionCue.length() > 160 ? emotionCue.substring(0, 160) : emotionCue);
        }

        /** 兼容不包含 deliveryType 和 emotionCue 的既有 6 参数构造调用。 */
        public ScriptBlock(String id, String blockType, String characterId, String content,
                           String origin, int sortOrder) {
            this(id, blockType, characterId, content, origin, "normal", "", sortOrder);
        }

        /** 归一传递方式枚举，保证历史快照和模型容错输出都能稳定落库。 */
        public static String normalizeDeliveryType(String value) {
            if (value == null || value.isBlank()) {
                return "normal";
            }
            return switch (value.trim().toLowerCase(java.util.Locale.ROOT)) {
                case "os", "inner", "inner_monologue", "innermonologue", "monologue" -> "os";
                case "vo", "voiceover", "voice_over" -> "vo";
                case "phone", "call", "telephone" -> "phone";
                case "broadcast", "radio", "pa", "tv" -> "broadcast";
                default -> "normal";
            };
        }
    }

    /** 剧本场次。 */
    public record Scene(@NotBlank @Size(max = 64) String id, @Size(max = 64) String locationId,
                        @Min(1) int sceneNumber, @Size(max = 160) String title,
                        @NotBlank @Pattern(regexp = "interior|exterior|mixed") String interiorExterior,
                        @Size(max = 120) String timeDescription,
                        @Size(max = 12000) String sceneGoal, @Size(max = 20000) String actionSummary,
                        @Size(max = 8000) String transitionDescription, @Size(max = 8000) String previousRelation,
                        @Size(max = 8000) String nextRelation, @Min(0) int sortOrder,
                        @NotNull @Size(max = 100) List<@NotBlank @Size(max = 64) String> characterIds,
                        @NotNull @Size(max = 1000) List<@Valid ScriptBlock> blocks) {
    }

    /** 单集完整内容。 */
    public record EpisodeDetail(@NotNull @Valid EpisodeSummary episode,
                                @NotNull @Size(max = 500) List<@Valid Scene> scenes) {
    }

    /** 项目基础详情，不包含分集正文。sourceType 为空表示该项目不是由导入原文创建的。importMode 为 adapt 或 direct。coverUrl 为空表示未设置封面。 */
    public record ProjectDetail(String id, String sourceType, ProjectOverview overview, List<OutlineSection> outlineSections,
                                List<StoryEvent> storyEvents, List<Character> characters,
                                List<CharacterRelation> characterRelations, WorldSetting worldSetting,
                                List<WorldItem> worldItems, List<Location> locations,
                                List<EpisodeSummary> episodes, String stage, int completionRate,
                                boolean productionStarted, long revision, OffsetDateTime createdAt,
                                OffsetDateTime updatedAt, String coverUrl, String importMode) {
        /** 显式声明规范构造器供 Fastjson2 反序列化历史快照。 */
        @com.alibaba.fastjson2.annotation.JSONCreator
        public ProjectDetail {
        }

        /** 兼容不包含 importMode 的既有构造调用。 */
        public ProjectDetail(String id, String sourceType, ProjectOverview overview, List<OutlineSection> outlineSections,
                             List<StoryEvent> storyEvents, List<Character> characters,
                             List<CharacterRelation> characterRelations, WorldSetting worldSetting,
                             List<WorldItem> worldItems, List<Location> locations,
                             List<EpisodeSummary> episodes, String stage, int completionRate,
                             boolean productionStarted, long revision, OffsetDateTime createdAt,
                             OffsetDateTime updatedAt, String coverUrl) {
            this(id, sourceType, overview, outlineSections, storyEvents, characters, characterRelations, worldSetting,
                    worldItems, locations, episodes, stage, completionRate, productionStarted, revision, createdAt,
                    updatedAt, coverUrl, "");
        }
    }

    /** 用于版本保存与恢复的完整项目快照。 */
    public record ProjectSnapshot(ProjectDetail project, List<EpisodeDetail> episodeDetails) {
    }

    /** AI大纲草稿结构。 */
    public record OutlineDraft(@NotNull List<@Valid OutlineSection> sections,
                               @NotNull List<@Valid StoryEvent> events) {
    }

    /** AI人物与人物关系草稿结构。 */
    public record CharacterDraft(@NotNull List<@Valid Character> characters,
                                 @NotNull List<@Valid CharacterRelation> relations) {
    }

    /** AI世界观与地点草稿结构。 */
    public record WorldDraft(@NotNull @Valid WorldSetting worldSetting,
                             @NotNull List<@Valid WorldItem> worldItems,
                             @NotNull List<@Valid Location> locations) {
    }

    /** AI分集规划草稿结构。 */
    public record EpisodePlanDraft(@NotNull List<@Valid EpisodeSummary> episodes) {
    }

    /** 单个候选故事方向。 */
    public record StoryDirection(@NotBlank @Size(max = 120) String name,
                                 @NotBlank @Size(max = 2000) String logline,
                                 @Size(max = 20000) String synopsis,
                                 @Size(max = 8000) String theme,
                                 @Size(max = 12000) String mainConflict,
                                 @Size(max = 12000) String endingDirection) {
    }

    /** 候选故事方向草稿及用户选择。 */
    public record StoryDirectionDraft(
            @NotNull
            @Size(min = 3, max = 3, message = "候选故事方向必须为3个")
            List<@NotNull @Valid StoryDirection> candidates,
            @Min(0) int selectedIndex) {
    }

    /** 新建项目请求。 */
    public record CreateProjectRequest(
            @NotBlank(message = "项目名称不能为空") @Size(max = 120, message = "项目名称不能超过120字") String title,
            @Size(max = 64, message = "模板标识长度不合法") String templateKey,
            @NotBlank(message = "内容形式不能为空")
            @Pattern(regexp = "comicDrama|liveActionShort|animation|advertisement|musicVideo|storyShort",
                    message = "内容形式不受支持") String contentType,
            @Size(max = 2000, message = "一句话创意不能超过2000字") String logline,
            @Size(max = 2000, message = "封面地址不能超过2000字")
            @Pattern(regexp = "^$|^https?://\\S+$", message = "封面地址必须是 http 或 https 链接") String coverUrl) {
    }

    /** 更新项目封面。空地址表示移除封面。 */
    public record UpdateCoverRequest(@NotBlank @Size(max = 64) String projectId,
                                     @Size(max = 2000, message = "封面地址不能超过2000字")
                                     @Pattern(regexp = "^$|^https?://\\S+$", message = "封面地址必须是 http 或 https 链接")
                                     String coverUrl) {
    }

    /** 已保存的项目封面。 */
    public record ProjectCover(String projectId, String coverUrl) {
    }

    /** 项目标识请求。 */
    public record ProjectIdRequest(@NotBlank @Size(max = 64) String projectId) {
    }

    /** 带项目修订号的修改请求。 */
    public record ProjectRevisionRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision) {
    }

    /** 分集标识请求。 */
    public record EpisodeIdRequest(@NotBlank @Size(max = 64) String projectId,
                                   @NotBlank @Size(max = 64) String episodeId) {
    }

    /** 单个待软删除项目及其期望修订号。 */
    public record ProjectDeletion(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision) {
    }

    /** 批量删除项目请求。 */
    public record DeleteProjectsRequest(@NotEmpty @Size(max = 100) List<@NotNull @Valid ProjectDeletion> projects) {
    }

    /** 已软删除项目的最新修订信息。 */
    public record DeletedProjectResult(String projectId, long revision, OffsetDateTime updatedAt) {
    }

    /** 保存故事概览请求。 */
    public record SaveOverviewRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                      @NotNull @Valid ProjectOverview overview) {
    }

    /** 保存故事大纲请求。 */
    public record SaveOutlineRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                     @NotNull @Size(max = 100) List<@Valid OutlineSection> sections,
                                     @NotNull @Size(max = 1000) List<@Valid StoryEvent> events) {
    }

    /** 保存人物设定与关系请求。 */
    public record SaveCharactersRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                        @NotNull @Size(max = 2000) List<@Valid Character> characters,
                                        @NotNull @Size(max = 2000) List<@Valid CharacterRelation> relations) {
    }

    /** 保存世界观与场景地点请求。 */
    public record SaveWorldRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                   @NotNull @Valid WorldSetting worldSetting,
                                   @NotNull @Size(max = 1000) List<@Valid WorldItem> worldItems,
                                   @NotNull @Size(max = 1000) List<@Valid Location> locations) {
    }

    /** 保存单集请求。 */
    public record SaveEpisodeRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                     @NotNull @Valid EpisodeDetail episodeDetail) {
    }

    /** 调整分集顺序请求。 */
    public record ReorderEpisodesRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                         @NotEmpty @Size(max = 1000) List<@NotBlank @Size(max = 64) String> episodeIds) {
    }

    /** 删除分集请求。 */
    public record DeleteEpisodeRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                       @NotBlank @Size(max = 64) String episodeId) {
    }

    /** 修改操作结果。 */
    public record MutationResult(long revision, String stage, int completionRate, OffsetDateTime updatedAt) {
    }

    /** 版本摘要。 */
    public record VersionSummary(String id, String versionName, String changeSource, String changeSummary,
                                 long sourceRevision, OffsetDateTime createdAt) {
    }

    /** 版本详情。 */
    public record VersionDetail(String id, String versionName, String changeSource, String changeSummary,
                                long sourceRevision, JSONObject snapshotData, OffsetDateTime createdAt) {
    }

    /** 创建命名版本请求。 */
    public record CreateVersionRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                       @NotBlank @Size(max = 120) String versionName,
                                       @Size(max = 2000) String changeSummary) {
    }

    /** 版本标识请求。 */
    public record VersionIdRequest(@NotBlank @Size(max = 64) String projectId,
                                   @NotBlank @Size(max = 64) String versionId) {
    }

    /** 恢复版本请求。 */
    public record RestoreVersionRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                        @NotBlank @Size(max = 64) String versionId) {
    }

    /** AI草稿。 */
    public record AiDraft(String id, String projectId, String actionType, String targetType, String targetId,
                          long baseRevision, String instruction, JSONObject sourceData, JSONObject draftData,
                          String model, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits, String status, OffsetDateTime createdAt,
                          TokenUsageSummary tokenUsage) {
        /** 兼容不包含 Token 消耗明细的旧构造调用。 */
        public AiDraft(String id, String projectId, String actionType, String targetType, String targetId,
                       long baseRevision, String instruction, JSONObject sourceData, JSONObject draftData,
                       String model, BigDecimal chargedCredits, String status, OffsetDateTime createdAt) {
            this(id, projectId, actionType, targetType, targetId, baseRevision, instruction, sourceData, draftData,
                    model, chargedCredits, status, createdAt, null);
        }

        /** 附加本次生成实际消耗的 Token 明细。 */
        public AiDraft withTokenUsage(TokenUsageSummary summary) {
            return new AiDraft(id, projectId, actionType, targetType, targetId, baseRevision, instruction,
                    sourceData, draftData, model, chargedCredits, status, createdAt, summary);
        }
    }

    /** 应用AI草稿请求。 */
    public record ApplyAiDraftRequest(@NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
                                      @NotBlank @Size(max = 64) String draftId, @NotNull JSONObject draftData,
                                      @Size(max = 500) List<@NotBlank @Size(max = 64) String> selectedTargetIds) {
        public ApplyAiDraftRequest(String projectId, long expectedRevision, String draftId, JSONObject draftData) {
            this(projectId, expectedRevision, draftId, draftData, List.of());
        }
    }

    /** 放弃AI草稿请求。 */
    public record DiscardAiDraftRequest(@NotBlank @Size(max = 64) String projectId,
                                        @Min(0) long expectedRevision,
                                        @NotBlank @Size(max = 64) String draftId) {
    }

    /** 生成结构化AI草稿请求。 */
    public record GenerateDraftRequest(
            @NotBlank @Size(max = 64) String projectId, @Min(0) long expectedRevision,
            @NotBlank @Size(max = 40) String actionType, @NotBlank @Size(max = 32) String targetType,
            @Size(max = 64) String targetId, @Size(max = 12000) String instruction,
            @NotBlank @Size(max = 256) String model,
            @Min(value = 30, message = "单集时长不能少于30秒") @Max(value = 600, message = "单集时长不能超过600秒")
            Integer episodeDurationSeconds,
            @Min(value = 1, message = "目标集数不能少于1集") @Max(value = 1000, message = "目标集数不能超过1000集")
            Integer targetEpisodeCount,
            List<Long> skillIds) {
        public GenerateDraftRequest(String projectId, long expectedRevision, String actionType, String targetType,
                                    String targetId, String instruction, String model) {
            this(projectId, expectedRevision, actionType, targetType, targetId, instruction, model, null, null, null);
        }

        public GenerateDraftRequest(String projectId, long expectedRevision, String actionType, String targetType,
                                    String targetId, String instruction, String model,
                                    Integer episodeDurationSeconds) {
            this(projectId, expectedRevision, actionType, targetType, targetId, instruction, model,
                    episodeDurationSeconds, null, null);
        }

        public GenerateDraftRequest(String projectId, long expectedRevision, String actionType, String targetType,
                                    String targetId, String instruction, String model,
                                    Integer episodeDurationSeconds, Integer targetEpisodeCount) {
            this(projectId, expectedRevision, actionType, targetType, targetId, instruction, model,
                    episodeDurationSeconds, targetEpisodeCount, null);
        }
    }

    /** Agent返回的通用结构化草稿。 */
    public record GeneratedDraft(JSONObject draftData) {
    }

    /** Agent返回的强类型候选故事方向草稿。 */
    public record GeneratedStoryDirectionDraft(@NotNull @Valid StoryDirectionDraft draftData) {
    }

    /** Agent返回的强类型故事大纲草稿。 */
    public record GeneratedOutlineDraft(@NotNull @Valid OutlineDraft draftData) {
    }

    /** Agent返回的强类型项目概览草稿。 */
    public record GeneratedOverviewDraft(@NotNull @Valid ProjectOverview draftData) {
    }

    /** Agent返回的强类型人物草稿。 */
    public record GeneratedCharacterDraft(@NotNull @Valid CharacterDraft draftData) {
    }

    /** Agent返回的强类型世界观草稿。 */
    public record GeneratedWorldDraft(@NotNull @Valid WorldDraft draftData) {
    }

    /** Agent返回的强类型分集规划草稿。 */
    public record GeneratedEpisodePlanDraft(@NotNull @Valid EpisodePlanDraft draftData) {
    }

    /** Agent返回的强类型单集草稿。 */
    public record GeneratedEpisodeDetailDraft(@NotNull @Valid EpisodeDetail draftData) {
    }

    /** Agent返回的强类型场次草稿。 */
    public record GeneratedSceneDraft(@NotNull @Valid Scene draftData) {
    }

    /** Agent返回的强类型正文块草稿。 */
    public record GeneratedScriptBlockDraft(@NotNull @Valid ScriptBlock draftData) {
    }

    /** Agent返回的分析问题。 */
    public record GeneratedAnalysisIssue(
            @NotBlank @Size(max = 32) String category,
            @NotBlank @Pattern(regexp = "info|warning|important") String severity,
            @Size(max = 64) String episodeId,
            @Size(max = 64) String sceneId,
            @Size(max = 64) String blockId,
            @NotBlank @Size(max = 200) String title,
            @NotBlank @Size(max = 12000) String reason,
            @NotBlank @Size(max = 12000) String suggestion) {
    }

    /** Agent返回的结构化分析报告。 */
    public record GeneratedAnalysis(@NotBlank @Size(max = 30000) String summary,
                                    @NotNull @Size(max = 1000) List<@Valid GeneratedAnalysisIssue> issues) {
    }

    /** 分析问题。 */
    public record AnalysisIssue(String id, String category, String severity, String episodeId, String sceneId,
                                String blockId, String title, String reason, String suggestion, int sortOrder) {
    }

    /** 分析报告。 */
    public record AnalysisReport(String id, String projectId, String scopeType, String scopeId, String summary,
                                 String model, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal chargedCredits, long sourceRevision,
                                 OffsetDateTime createdAt, List<AnalysisIssue> issues, TokenUsageSummary tokenUsage) {
        /** 兼容不包含 Token 消耗明细的旧构造调用。 */
        public AnalysisReport(String id, String projectId, String scopeType, String scopeId, String summary,
                              String model, BigDecimal chargedCredits, long sourceRevision,
                              OffsetDateTime createdAt, List<AnalysisIssue> issues) {
            this(id, projectId, scopeType, scopeId, summary, model, chargedCredits, sourceRevision, createdAt, issues, null);
        }

        /** 附加本次分析实际消耗的 Token 明细。 */
        public AnalysisReport withTokenUsage(TokenUsageSummary summary) {
            return new AnalysisReport(id, projectId, scopeType, scopeId, this.summary, model, chargedCredits,
                    sourceRevision, createdAt, issues, summary);
        }
    }

    /** 准备度检查项。 */
    public record ReadinessItem(String key, String status, String title, String description, String targetSection) {
    }

    /** 漫剧生产准备度。 */
    public record ProductionReadiness(String projectId, boolean ready, List<ReadinessItem> items) {
    }

    /** 剧本对话助手请求。 */
    public record AgentChatRequest(
            @NotBlank @Size(max = 64) String projectId,
            @Size(max = 32) String section,
            @Size(max = 64) String selectedEpisodeId,
            @Size(max = 32) String targetType,
            @Size(max = 64) String targetId,
            @Size(max = 200) String targetLabel,
            @NotBlank @Size(max = 8000) String message,
            @Size(max = 256) String model,
            List<Long> skillIds) {
        /** 保留八参数构造方式。 */
        public AgentChatRequest(String projectId, String section, String selectedEpisodeId, String targetType,
                                String targetId, String targetLabel, String message, String model) {
            this(projectId, section, selectedEpisodeId, targetType, targetId, targetLabel, message, model, null);
        }
    }

    /** 剧本对话助手推荐的可执行草稿动作。 */
    public record AgentActionRecommendation(
            String actionType,
            String label,
            String description,
            String instruction,
            String targetType,
            String targetId,
            String targetLabel,
            Integer episodeDurationSeconds) {
    }

    /** 剧本对话助手生成的待确认写入提案（经用户确认后写入对应板块，已有内容时需二次确认覆盖）。 */
    public record AgentProposedWrite(
            String id,
            String targetSection,
            String title,
            String summary,
            boolean hasExistingContent,
            List<String> overwrittenFields,
            JSONObject payload) {
    }

    /** 剧本对话助手单轮响应。 */
    public record AgentChatResponse(
            String sessionId,
            String messageId,
            String reply,
            List<AgentActionRecommendation> recommendations,
            List<AgentProposedWrite> proposedWrites,
            TokenUsageSummary tokenUsage) {
        /** 兼容不包含 Token 消耗明细的旧构造调用。 */
        public AgentChatResponse(String sessionId, String messageId, String reply,
                                 List<AgentActionRecommendation> recommendations,
                                 List<AgentProposedWrite> proposedWrites) {
            this(sessionId, messageId, reply, recommendations, proposedWrites, null);
        }
    }

    /** 剧本对话助手运行中的回合实时快照，用于切页返回或刷新后的实时状态恢复。 */
    public record ActiveAgentTurn(
            String requestId,
            String status,
            List<com.novanovastudio.agent.dto.AgentTimelineItem> liveTimeline,
            String streamingText,
            List<String> draftIds) {
    }

    /** 剧本对话助手历史会话响应。 */
    public record AgentHistoryResponse(
            String sessionId,
            List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
            List<Long> skillIds,
            List<com.novanovastudio.agent.dto.AgentTimelineItem> timeline,
            Map<String, Object> suspendedQuestion,
            ActiveAgentTurn activeTurn) {
        /** 保留两参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages) {
            this(sessionId, messages, List.of(), List.of(), null, null);
        }

        /** 保留三参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                    List<Long> skillIds) {
            this(sessionId, messages, skillIds, List.of(), null, null);
        }

        /** 保留五参数构造方式。 */
        public AgentHistoryResponse(String sessionId,
                                    List<com.novanovastudio.agent.dto.AgentSessionHistoryMessage> messages,
                                    List<Long> skillIds,
                                    List<com.novanovastudio.agent.dto.AgentTimelineItem> timeline,
                                    Map<String, Object> suspendedQuestion) {
            this(sessionId, messages, skillIds, timeline, suspendedQuestion, null);
        }
    }

    /** 剧本对话助手流式回合受理响应。 */
    public record AgentStreamStartResponse(String sessionId, String requestId, String status) {
    }

    /** 提交剧本助手 ask_user_questions 追问回答以断点恢复请求。 */
    public record SubmitQuestionAnswersRequest(
            @NotBlank @Size(max = 64) String projectId,
            @NotBlank @Size(max = 64) String sessionId,
            String callId,
            Boolean skipped,
            List<Map<String, Object>> answers,
            @Size(max = 32) String section,
            @Size(max = 64) String selectedEpisodeId,
            @Size(max = 32) String targetType,
            @Size(max = 64) String targetId,
            @Size(max = 200) String targetLabel,
            @Size(max = 256) String model,
            List<Long> skillIds) {
    }

    /** 追加一条前端产生的剧本助手对话记录。 */
    public record AppendAgentMessageRequest(
            @NotBlank @Size(max = 64) String projectId,
            @NotBlank @Pattern(regexp = "user|assistant") String role,
            @NotBlank @Size(max = 4000) String text,
            @Size(max = 20000) String meta) {
    }

    /** 取消正在执行的剧本助手流式请求。 */
    public record CancelAgentChatRequest(
            @NotBlank @Size(max = 64) String projectId,
            @NotBlank @Size(max = 64) String sessionId) {
    }
}
