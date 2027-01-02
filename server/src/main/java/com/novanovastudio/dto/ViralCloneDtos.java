package com.novanovastudio.dto;

import com.alibaba.fastjson2.JSONObject;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * 爆款复刻工作台配置、角色档案、工作流任务与分镜 DTO 定义。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:20:00
 */
public final class ViralCloneDtos {

    /** 禁止实例化。 */
    private ViralCloneDtos() {
    }

    /** 内置复刻模式正则。 */
    public static final String TOOL_KEYS = "singleShot|multiShot|characterSwap|productPromo|talkingHead";

    /** 官方「复刻模板」全局默认配置键（刻意不加入 TOOL_KEYS，禁止走旧 /createJob 绕过模板校验）。 */
    public static final String TEMPLATE_HUB_TOOL_KEY = "templateHub";

    /** 音频处理策略正则。 */
    public static final String AUDIO_STRATEGIES = "native|keepSource|mute";

    /** 目标视频画面比例正则。 */
    public static final String ASPECT_RATIOS = "auto|9:16|16:9|1:1|3:4|4:3|21:9";

    /** 复刻生成模式正则：direct（原视频+替换图直发视频模型）/ storyboard（拆解→首帧→视频精控）。 */
    public static final String CLONE_MODES = "direct|storyboard";

    /**
     * 复刻效果模板，内部指令仅平台管理员编辑时返回。
     *
     * @param key         模板标识
     * @param name        模板名称
     * @param instruction 内部提示词指令
     * @param category    模板分类
     * @param description 公开简介
     * @param coverUrl    封面图地址
     */
    public record Template(
            @NotBlank @Size(max = 64) String key,
            @NotBlank @Size(max = 40) String name,
            @NotBlank @Size(max = 4000) String instruction,
            @Size(max = 32) String category,
            @Size(max = 160) String description,
            @Size(max = 2048) String coverUrl
    ) {}

    /**
     * 复刻模式发布配置。
     *
     * @param name               模式名称
     * @param description        模式介绍
     * @param enabled            是否上架
     * @param analysisModel      默认多模态视频分析模型（为空则使用平台默认文本模型）
     * @param imageModels        允许的首帧图生图模型列表（为空则开放全部图生图模型）
     * @param defaultImageModel  默认首帧图生图模型
     * @param videoModels        允许的视频生成模型列表（为空则开放全部图生视频/全能参考模型）
     * @param defaultVideoModel  默认视频生成模型
     * @param maxDurationSeconds 原视频允许最大时长（秒）
     * @param maxShots           最多拆解镜头数
     * @param instruction        模式系统级提示词
     * @param templates          效果模板列表
     */
    public record ToolSettings(
            @NotBlank @Size(max = 40) String name,
            @NotBlank @Size(max = 300) String description,
            boolean enabled,
            @NotNull @Size(max = 200) String analysisModel,
            @NotNull List<@NotBlank String> imageModels,
            @NotNull @Size(max = 200) String defaultImageModel,
            @NotNull List<@NotBlank String> videoModels,
            @NotNull @Size(max = 200) String defaultVideoModel,
            @Min(5) @Max(300) int maxDurationSeconds,
            @Min(1) @Max(24) int maxShots,
            @NotBlank @Size(max = 4000) String instruction,
            @NotEmpty @Size(max = 50) List<@Valid @NotNull Template> templates
    ) {}

    /**
     * 带乐观锁版本号的模式配置。
     *
     * @param toolKey  模式标识
     * @param version  配置版本号
     * @param settings 配置内容
     */
    public record Tool(
            @NotNull @Pattern(regexp = TOOL_KEYS) String toolKey,
            @Positive long version,
            @NotNull @Valid ToolSettings settings
    ) {}

    /**
     * 爆款复刻专属角色档案内容。
     *
     * @param name          角色名称
     * @param gender        角色性别或定位
     * @param appearance    外貌/穿搭特征描述
     * @param speakingStyle 口播语调与表达风格
     * @param notes         额外备注
     * @param storageKeys   角色参考图存储键列表（1~5 张）
     */
    public record PersonaProfile(
            @NotBlank @Size(max = 80) String name,
            @Size(max = 32) String gender,
            @Size(max = 500) String appearance,
            @Size(max = 300) String speakingStyle,
            @Size(max = 500) String notes,
            @NotNull @Size(min = 1, max = 5) List<@NotBlank String> storageKeys
    ) {}

    /**
     * 爆款复刻角色档案实体响应/保存请求。
     *
     * @param personaId 角色标识（新建为空）
     * @param version   乐观锁版本号
     * @param profile   角色详情
     */
    public record Persona(
            UUID personaId,
            @PositiveOrZero long version,
            @NotNull @Valid PersonaProfile profile
    ) {}

    /**
     * 删除角色档案请求。
     *
     * @param personaId 角色标识
     * @param version   乐观锁版本号
     */
    public record DeletePersona(
            @NotNull UUID personaId,
            @Positive long version
    ) {}

    /**
     * 复刻工作流公开输入快照。
     *
     * @param toolKey            复刻模式标识
     * @param version            模式配置版本号
     * @param templateKey        选择的效果模板标识
     * @param sourceVideoKey     原参考视频存储键
     * @param characterKeys      可选替换人物参考图存储键（0~3 张）
     * @param personaId          可选关联角色档案标识
     * @param personaSnapshot    提交时的角色档案快照
     * @param productKeys        可选替换商品图存储键（0~3 张）
     * @param productId          可选关联电商商品标识
     * @param productDetails     提交时的商品资料快照
     * @param aspectRatio        目标画面比例
     * @param resolution         目标视频分辨率
     * @param imageModel         可选指定首帧图生图模型
     * @param videoModel         目标视频生成模型
     * @param notes              用户补充要求或口播台词改写
     * @param audioStrategy      音频处理策略（native/keepSource/mute）
     * @param pauseAtCheckpoints 是否在分镜脚本和首帧图节点暂停确认
     * @param imageQuality           可选首帧生图画质（low/medium/high）
     * @param imageResolution        可选首帧生图清晰度（1K/2K/4K/8K）
     * @param maxShotDurationSeconds 可选单镜拆解时长上限（秒，支持 4~60，默认 15）
     * @param cloneMode              可选复刻生成模式（direct 直出复刻 / storyboard 首帧精控，历史记录为空按 storyboard 处理）
     */
    /**
     * 浏览器端预拆解出的分镜媒体信息（无 FFmpeg 模式提交）。
     *
     * @param shotIndex              分镜序号（从 1 开始）
     * @param startMs                起始毫秒
     * @param endMs                  结束毫秒
     * @param durationSeconds        目标时长（秒）
     * @param frameStorageKey        首帧抽帧图存储键
     * @param clipStorageKey         可选参考片段视频存储键（R2V 模式）
     * @param contactSheetStorageKey 可选 2×2 关键帧网格图存储键（供多模态分析）
     */
    public record PreparedShot(
            @Positive int shotIndex,
            @Min(0) int startMs,
            @Positive int endMs,
            @Positive int durationSeconds,
            @NotBlank @Size(max = 500) String frameStorageKey,
            @Size(max = 500) String clipStorageKey,
            @Size(max = 500) String contactSheetStorageKey
    ) {
        /** 兼容未传网格图存储键的既有构造调用。 */
        public PreparedShot(int shotIndex, int startMs, int endMs, int durationSeconds,
                            String frameStorageKey, String clipStorageKey) {
            this(shotIndex, startMs, endMs, durationSeconds, frameStorageKey, clipStorageKey, null);
        }
    }

    /**
     * 上传后本地切点检测得到的轻量分镜区间（用于提交前精确报价）。
     *
     * @param startMs         起始毫秒
     * @param endMs           结束毫秒
     * @param durationSeconds 目标时长（秒）
     */
    public record EstimatedSegment(
            @Min(0) int startMs,
            @Positive int endMs,
            @Positive int durationSeconds
    ) {}

    public record CloneInput(
            @NotNull @Pattern(regexp = TOOL_KEYS) String toolKey,
            @Positive long version,
            @NotBlank String templateKey,
            @NotBlank @Size(max = 500) String sourceVideoKey,
            @NotNull @Size(max = 3) List<@NotBlank String> characterKeys,
            UUID personaId,
            @Valid PersonaProfile personaSnapshot,
            @NotNull @Size(max = 3) List<@NotBlank String> productKeys,
            UUID productId,
            @Valid EcommerceDtos.Details productDetails,
            @NotNull @Pattern(regexp = ASPECT_RATIOS) String aspectRatio,
            @NotBlank @Size(max = 16) String resolution,
            @Size(max = 200) String imageModel,
            @Size(max = 200) String videoModel,
            @NotNull @Size(max = 2000) String notes,
            @NotNull @Pattern(regexp = AUDIO_STRATEGIES) String audioStrategy,
            boolean pauseAtCheckpoints,
            @Pattern(regexp = "low|medium|high") String imageQuality,
            @Pattern(regexp = "1K|2K|4K|8K") String imageResolution,
            @Min(4) @Max(60) Integer maxShotDurationSeconds,
            @Pattern(regexp = CLONE_MODES) String cloneMode,
            @Positive Integer sourceWidth,
            @Positive Integer sourceHeight,
            @Positive Long sourceDurationMs,
            @Size(max = 24) List<@Valid PreparedShot> preparedShots,
            @Size(max = 24) List<@Valid EstimatedSegment> estimatedSegments,
            Boolean autoRoute
    ) {

        /** 兼容未传预估分镜与自动路由的既有构造调用。 */
        public CloneInput(
                String toolKey,
                long version,
                String templateKey,
                String sourceVideoKey,
                List<String> characterKeys,
                UUID personaId,
                PersonaProfile personaSnapshot,
                List<String> productKeys,
                UUID productId,
                EcommerceDtos.Details productDetails,
                String aspectRatio,
                String resolution,
                String imageModel,
                String videoModel,
                String notes,
                String audioStrategy,
                boolean pauseAtCheckpoints,
                String imageQuality,
                String imageResolution,
                Integer maxShotDurationSeconds,
                String cloneMode,
                Integer sourceWidth,
                Integer sourceHeight,
                Long sourceDurationMs,
                List<PreparedShot> preparedShots) {
            this(toolKey, version, templateKey, sourceVideoKey, characterKeys, personaId, personaSnapshot,
                    productKeys, productId, productDetails, aspectRatio, resolution, imageModel, videoModel,
                    notes, audioStrategy, pauseAtCheckpoints, imageQuality, imageResolution, maxShotDurationSeconds,
                    cloneMode, sourceWidth, sourceHeight, sourceDurationMs, preparedShots, null, null);
        }

        /** 兼容未传前端预拆解结果的既有构造调用。 */
        public CloneInput(
                String toolKey,
                long version,
                String templateKey,
                String sourceVideoKey,
                List<String> characterKeys,
                UUID personaId,
                PersonaProfile personaSnapshot,
                List<String> productKeys,
                UUID productId,
                EcommerceDtos.Details productDetails,
                String aspectRatio,
                String resolution,
                String imageModel,
                String videoModel,
                String notes,
                String audioStrategy,
                boolean pauseAtCheckpoints,
                String imageQuality,
                String imageResolution,
                Integer maxShotDurationSeconds,
                String cloneMode) {
            this(toolKey, version, templateKey, sourceVideoKey, characterKeys, personaId, personaSnapshot,
                    productKeys, productId, productDetails, aspectRatio, resolution, imageModel, videoModel,
                    notes, audioStrategy, pauseAtCheckpoints, imageQuality, imageResolution, maxShotDurationSeconds,
                    cloneMode, null, null, null, null, null, null);
        }

        /** 兼容未传单镜拆解时长上限和复刻生成模式的既有构造调用。 */
        public CloneInput(
                String toolKey,
                long version,
                String templateKey,
                String sourceVideoKey,
                List<String> characterKeys,
                UUID personaId,
                PersonaProfile personaSnapshot,
                List<String> productKeys,
                UUID productId,
                EcommerceDtos.Details productDetails,
                String aspectRatio,
                String resolution,
                String imageModel,
                String videoModel,
                String notes,
                String audioStrategy,
                boolean pauseAtCheckpoints,
                String imageQuality,
                String imageResolution) {
            this(toolKey, version, templateKey, sourceVideoKey, characterKeys, personaId, personaSnapshot,
                    productKeys, productId, productDetails, aspectRatio, resolution, imageModel, videoModel,
                    notes, audioStrategy, pauseAtCheckpoints, imageQuality, imageResolution, null, null,
                    null, null, null, null, null, null);
        }

        /** 兼容未传复刻生成模式的既有构造调用。 */
        public CloneInput(
                String toolKey,
                long version,
                String templateKey,
                String sourceVideoKey,
                List<String> characterKeys,
                UUID personaId,
                PersonaProfile personaSnapshot,
                List<String> productKeys,
                UUID productId,
                EcommerceDtos.Details productDetails,
                String aspectRatio,
                String resolution,
                String imageModel,
                String videoModel,
                String notes,
                String audioStrategy,
                boolean pauseAtCheckpoints,
                String imageQuality,
                String imageResolution,
                Integer maxShotDurationSeconds) {
            this(toolKey, version, templateKey, sourceVideoKey, characterKeys, personaId, personaSnapshot,
                    productKeys, productId, productDetails, aspectRatio, resolution, imageModel, videoModel,
                    notes, audioStrategy, pauseAtCheckpoints, imageQuality, imageResolution, maxShotDurationSeconds,
                    null, null, null, null, null, null, null);
        }
    }

    /**
     * 提交前参考积分报价响应。
     *
     * @param analysisCredits     文本分析预估积分（按 Token 实时计费时为 0）
     * @param frameCredits        首帧替换图预估积分合计
     * @param videoCredits        视频生成预估积分合计
     * @param estimatedShots      预估分镜数量
     * @param totalCredits        参考总积分（当 analysisTokenBilled 为 true 时不含视频拆解费用）
     * @param videoMode           预计优先使用的视频生成轨（reference-to-video 或 image-to-video）
     * @param analysisTokenBilled 视频拆解文本模型是否按实际 Token 用量结算
     */
    public record QuoteResponse(
            BigDecimal analysisCredits,
            BigDecimal frameCredits,
            BigDecimal videoCredits,
            int estimatedShots,
            BigDecimal totalCredits,
            String videoMode,
            boolean analysisTokenBilled
    ) {}

    /**
     * 创建爆款复刻任务请求。
     *
     * @param requestId 幂等请求标识
     * @param input     公开工作流输入
     */
    public record CreateJobRequest(
            @NotNull UUID requestId,
            @NotNull @Valid CloneInput input
    ) {}

    /**
     * 原视频整体拆解汇总。
     *
     * @param overallStyle      整体视觉与调性概括
     * @param pacing            剪辑与镜头节奏说明
     * @param narrativeSummary  内容/台词结构摘要
     * @param characterGuidance 人物/商品替换融合要点
     * @param shotCount         实际拆解镜头总数
     * @param anchorShotIndex   推荐的主视觉锚点镜头序号
     */
    public record AnalysisSummary(
            String overallStyle,
            String pacing,
            String narrativeSummary,
            String characterGuidance,
            int shotCount,
            Integer anchorShotIndex
    ) {
        /** 兼容未传锚点镜序号的既有构造调用。 */
        public AnalysisSummary(String overallStyle, String pacing, String narrativeSummary,
                               String characterGuidance, int shotCount) {
            this(overallStyle, pacing, narrativeSummary, characterGuidance, shotCount, 1);
        }
    }

    /**
     * 单镜头脚本与提示词结构。
     *
     * @param title             镜头标题
     * @param cameraMotion      景别与运镜方式
     * @param actionDescription 主体动作与场景变化描述
     * @param dialogue          本镜口播/台词文案
     * @param imagePrompt       首帧实景图生成提示词
     * @param videoPrompt       视频动态生成提示词
     * @param visualOverlayText 视觉识别到的原画面花字/字幕文案（供 Phase B 复用）
     */
    public record ShotScriptData(
            @Size(max = 100) String title,
            @Size(max = 200) String cameraMotion,
            @Size(max = 600) String actionDescription,
            @Size(max = 600) String dialogue,
            @Size(max = 2000) String imagePrompt,
            @Size(max = 2000) String videoPrompt,
            @Size(max = 600) String visualOverlayText
    ) {
        /** 兼容未传屏幕花字的既有构造调用。 */
        public ShotScriptData(String title, String cameraMotion, String actionDescription,
                              String dialogue, String imagePrompt, String videoPrompt) {
            this(title, cameraMotion, actionDescription, dialogue, imagePrompt, videoPrompt, "");
        }
    }

    /**
     * 用户确认或编辑单个镜头的脚本补丁。
     *
     * @param shotIndex         镜头序号（从 1 开始）
     * @param title             镜头标题
     * @param cameraMotion      景别与运镜方式
     * @param actionDescription 主体动作描述
     * @param dialogue          口播/台词
     * @param imagePrompt       首帧生图提示词
     * @param videoPrompt       视频生成提示词
     */
    public record ShotScriptPatch(
            @Positive int shotIndex,
            @Size(max = 100) String title,
            @Size(max = 200) String cameraMotion,
            @Size(max = 600) String actionDescription,
            @Size(max = 600) String dialogue,
            @NotBlank @Size(max = 2000) String imagePrompt,
            @NotBlank @Size(max = 2000) String videoPrompt
    ) {}

    /**
     * 确认脚本并继续生成首帧图请求。
     *
     * @param jobId           任务标识
     * @param shots           用户编辑后的分镜脚本列表
     * @param anchorShotIndex 可选改选的主视觉锚点镜头序号
     */
    public record ConfirmScriptRequest(
            @NotBlank String jobId,
            @NotEmpty List<@Valid @NotNull ShotScriptPatch> shots,
            @Positive Integer anchorShotIndex
    ) {
        /** 兼容未传锚点镜序号的既有构造调用。 */
        public ConfirmScriptRequest(String jobId, List<ShotScriptPatch> shots) {
            this(jobId, shots, null);
        }
    }

    /**
     * 重抽指定镜头首帧实景图请求。
     *
     * @param jobId             任务标识
     * @param shotIndex         镜头序号
     * @param imagePrompt       可选覆盖的首帧提示词
     * @param cascadeOtherShots 重抽锚点镜时是否同步重置其余镜头首帧与视频
     */
    public record RegenerateShotFrameRequest(
            @NotBlank String jobId,
            @Positive int shotIndex,
            @Size(max = 2000) String imagePrompt,
            Boolean cascadeOtherShots
    ) {
        /** 兼容未传级联标志的既有构造调用。 */
        public RegenerateShotFrameRequest(String jobId, int shotIndex, String imagePrompt) {
            this(jobId, shotIndex, imagePrompt, false);
        }
    }

    /**
     * 确认首帧实景图并继续生成视频请求。
     *
     * @param jobId 任务标识
     */
    public record ConfirmFramesRequest(@NotBlank String jobId) {}

    /**
     * 重生成指定镜头视频并重新合片请求。
     *
     * @param jobId       任务标识
     * @param shotIndex   镜头序号
     * @param videoPrompt 可选覆盖的视频提示词
     */
    public record RegenerateShotVideoRequest(
            @NotBlank String jobId,
            @Positive int shotIndex,
            @Size(max = 2000) String videoPrompt
    ) {}

    /**
     * 浏览器端完成合片后回传成片与封面的请求。
     *
     * @param jobId              任务标识
     * @param audioStrategy      生效的音频处理策略
     * @param videoStorageKey    成片视频存储键
     * @param coverStorageKey    成片封面存储键（可选）
     * @param width              成片宽度（像素）
     * @param height             成片高度（像素）
     * @param durationMs         成片时长（毫秒）
     * @param compositionVersion 可选包装配置版本号，用于乐观防覆盖
     */
    public record CompleteCompositionRequest(
            @NotBlank String jobId,
            @NotNull @Pattern(regexp = AUDIO_STRATEGIES) String audioStrategy,
            @NotBlank @Size(max = 500) String videoStorageKey,
            @Size(max = 500) String coverStorageKey,
            @Positive int width,
            @Positive int height,
            @Positive long durationMs,
            @Positive Integer compositionVersion
    ) {
        /** 兼容未传包装版本号的既有构造调用。 */
        public CompleteCompositionRequest(String jobId, String audioStrategy, String videoStorageKey,
                                          String coverStorageKey, int width, int height, long durationMs) {
            this(jobId, audioStrategy, videoStorageKey, coverStorageKey, width, height, durationMs, null);
        }
    }

    /**
     * 仅续跑失败或缺失的镜头请求（保留已成功镜头产物，不重复扣费）。
     *
     * @param jobId 任务标识
     */
    public record RetryFailedShotsRequest(@NotBlank String jobId) {}

    /**
     * 开场 Hook 标题横幅配置。
     *
     * @param enabled    是否启用
     * @param text       标题文案
     * @param durationMs 展示时长毫秒（默认 2800）
     */
    public record HookBannerSpec(
            boolean enabled,
            @Size(max = 80) String text,
            @Min(500) @Max(10000) Integer durationMs
    ) {}

    /**
     * 单镜头视觉包装编辑补丁（同时预留未来语音对齐字段）。
     *
     * @param shotIndex      镜头序号
     * @param captionText    本镜屏幕字幕
     * @param highlightWords 高亮关键词列表
     * @param badgeText      左上角卖点角标文案
     */
    public record ShotOverlayPatch(
            @Positive int shotIndex,
            @Size(max = 300) String captionText,
            @Size(max = 10) List<@Size(max = 32) String> highlightWords,
            @Size(max = 32) String badgeText
    ) {}

    /**
     * 成片合成与爆款视觉包装配置。
     *
     * @param subtitleStyle 字幕预设样式（none/douyinBold/xiaohongshuClean/promoCard）
     * @param transition    镜间转场（cut/fadeShort）
     * @param hookBanner    开场 Hook 标题横幅配置
     */
    public record CompositionSpec(
            @NotNull @Pattern(regexp = "none|douyinBold|xiaohongshuClean|promoCard") String subtitleStyle,
            @NotNull @Pattern(regexp = "cut|fadeShort") String transition,
            @Valid HookBannerSpec hookBanner
    ) {}

    /**
     * 更新成片包装配置与单镜字幕/角标请求（0 积分触发前端重新合片）。
     *
     * @param jobId           任务标识
     * @param compositionSpec 全片包装配置
     * @param shots           单镜包装补丁列表
     */
    public record UpdateCompositionSpecRequest(
            @NotBlank String jobId,
            @NotNull @Valid CompositionSpec compositionSpec,
            @Size(max = 24) List<@Valid ShotOverlayPatch> shots
    ) {}

    /**
     * 取消爆款复刻任务请求。
     *
     * @param jobId 任务标识
     */
    public record CancelJobRequest(@NotBlank String jobId) {}

    /**
     * 按阶段重试爆款复刻任务请求（analyze / frame / video）。
     * 合片阶段（compose）在浏览器端直接重试，不经过此接口。
     *
     * @param jobId 任务标识
     * @param stage 目标重试阶段（analyze / frame / video）
     */
    public record RetryStageRequest(
            @NotBlank String jobId,
            @NotNull @Pattern(regexp = "analyze|frame|video") String stage
    ) {}

    /**
     * 最终成片结果元数据。
     *
     * @param storageKey      成片视频存储键
     * @param url             成片预览地址
     * @param width           视频宽度
     * @param height          视频高度
     * @param durationMs      视频时长毫秒
     * @param coverStorageKey 成片封面存储键
     * @param coverUrl        成片封面地址
     * @param videoTrackMode  主要使用的视频生成轨
     * @param audioStrategy   成片生效的音频策略
     */
    public record ResultData(
            String storageKey,
            String url,
            Integer width,
            Integer height,
            Long durationMs,
            String coverStorageKey,
            String coverUrl,
            String videoTrackMode,
            String audioStrategy
    ) {}

    /**
     * 前端展示的单个分镜详情（含签发后的预览地址）。
     *
     * @param shotIndex       镜头序号
     * @param startMs         原视频起始毫秒
     * @param endMs           原视频结束毫秒
     * @param durationSeconds 生成视频目标秒数
     * @param sourceFrameKey  原抽帧存储键
     * @param sourceFrameUrl  原抽帧预览地址
     * @param sourceClipKey   原切片存储键
     * @param sourceClipUrl   原切片预览地址
     * @param scriptData      分镜脚本与提示词
     * @param frameTaskId     首帧生图子任务标识
     * @param frameStorageKey 替换首帧图存储键
     * @param frameUrl        替换首帧图预览地址
     * @param frameAttempt    首帧图生成次数
     * @param videoTaskId     视频生成子任务标识
     * @param videoStorageKey 镜头视频存储键
     * @param videoUrl        镜头视频预览地址
     * @param videoMode       实际使用的生成轨
     * @param videoAttempt    视频生成次数
     * @param status          镜头状态
     * @param errorMessage    错误信息
     */
    public record ShotView(
            int shotIndex,
            int startMs,
            int endMs,
            int durationSeconds,
            String sourceFrameKey,
            String sourceFrameUrl,
            String sourceClipKey,
            String sourceClipUrl,
            String contactSheetKey,
            String contactSheetUrl,
            JSONObject overlayData,
            ShotScriptData scriptData,
            String frameTaskId,
            String frameStorageKey,
            String frameUrl,
            int frameAttempt,
            String videoTaskId,
            String videoStorageKey,
            String videoUrl,
            String videoMode,
            int videoAttempt,
            String status,
            String errorMessage
    ) {}

    /**
     * 右侧作品流卡片摘要。
     *
     * @param jobId              任务标识
     * @param toolKey            复刻模式标识
     * @param status             任务状态
     * @param progress           进度百分比
     * @param pauseAtCheckpoints 是否开启关键节点确认
     * @param audioStrategy      音频策略
     * @param sourceVideoKey     原视频存储键
     * @param sourceVideoUrl     原视频预览地址
     * @param sourceCoverUrl     原视频封面地址
     * @param resultUrl          成片播放地址
     * @param resultCoverUrl     成片封面地址
     * @param resultStorageKey   成片存储键
     * @param shotCount          镜头总数
     * @param completedShots     已完成镜头数
     * @param errorMessage       错误信息
     * @param createdAt          创建时间
     * @param updatedAt          更新时间
     */
    public record JobSummary(
            String jobId,
            String toolKey,
            String status,
            int progress,
            boolean pauseAtCheckpoints,
            String audioStrategy,
            String sourceVideoKey,
            String sourceVideoUrl,
            String sourceCoverUrl,
            String resultUrl,
            String resultCoverUrl,
            String resultStorageKey,
            int shotCount,
            int completedShots,
            String errorMessage,
            String createdAt,
            String updatedAt,
            UUID templateId,
            String templateTitle
    ) {
        /** 兼容未传来源模板信息的既有构造调用。 */
        public JobSummary(String jobId, String toolKey, String status, int progress,
                          boolean pauseAtCheckpoints, String audioStrategy,
                          String sourceVideoKey, String sourceVideoUrl, String sourceCoverUrl,
                          String resultUrl, String resultCoverUrl, String resultStorageKey,
                          int shotCount, int completedShots, String errorMessage,
                          String createdAt, String updatedAt) {
            this(jobId, toolKey, status, progress, pauseAtCheckpoints, audioStrategy,
                    sourceVideoKey, sourceVideoUrl, sourceCoverUrl,
                    resultUrl, resultCoverUrl, resultStorageKey,
                    shotCount, completedShots, errorMessage,
                    createdAt, updatedAt, null, null);
        }
    }

    /**
     * 爆款复刻任务完整详情（含双屏对比资源与全部镜头明细）。
     *
     * @param jobId              任务标识
     * @param toolKey            复刻模式标识
     * @param status             任务状态
     * @param progress           进度百分比
     * @param pauseAtCheckpoints 是否开启关键节点确认
     * @param audioStrategy      音频策略
     * @param inputs             输入参数快照
     * @param sourceVideoUrl     原视频预览地址
     * @param characterUrls      替换人物图预览地址列表
     * @param productUrls        替换商品图预览地址列表
     * @param analysisSummary    原视频拆解汇总
     * @param resultData         最终成片结果
     * @param shots              有序分镜列表
     * @param errorMessage       错误信息
     * @param createdAt          创建时间
     * @param updatedAt          更新时间
     */
    public record JobDetail(
            String jobId,
            String toolKey,
            String status,
            int progress,
            boolean pauseAtCheckpoints,
            String audioStrategy,
            CloneInput inputs,
            String sourceVideoUrl,
            List<String> characterUrls,
            List<String> productUrls,
            int anchorShotIndex,
            int compositionVersion,
            JSONObject compositionSpec,
            AnalysisSummary analysisSummary,
            ResultData resultData,
            List<ShotView> shots,
            String errorMessage,
            String createdAt,
            String updatedAt,
            UUID templateId,
            String templateTitle
    ) {
        /** 兼容未传来源模板信息的既有构造调用。 */
        public JobDetail(String jobId, String toolKey, String status, int progress,
                         boolean pauseAtCheckpoints, String audioStrategy,
                         CloneInput inputs, String sourceVideoUrl,
                         List<String> characterUrls, List<String> productUrls,
                         int anchorShotIndex, int compositionVersion, JSONObject compositionSpec,
                         AnalysisSummary analysisSummary, ResultData resultData,
                         List<ShotView> shots, String errorMessage,
                         String createdAt, String updatedAt) {
            this(jobId, toolKey, status, progress, pauseAtCheckpoints, audioStrategy,
                    inputs, sourceVideoUrl, characterUrls, productUrls,
                    anchorShotIndex, compositionVersion, compositionSpec,
                    analysisSummary, resultData, shots, errorMessage,
                    createdAt, updatedAt, null, null);
        }
    }

    /**
     * 分页作品列表与状态统计。
     *
     * @param items   当前页任务摘要
     * @param total   当前筛选条件下总数
     * @param active  进行中数量
     * @param waiting 待确认数量
     */
    public record JobPage(
            List<JobSummary> items,
            long total,
            long active,
            long waiting
    ) {}
}
