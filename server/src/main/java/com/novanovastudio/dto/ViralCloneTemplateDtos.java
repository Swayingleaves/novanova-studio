package com.novanovastudio.dto;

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
 * 爆款复刻官方「复刻模板」库、全局默认配置与极简一键复刻 DTO 定义。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-01 23:25:00
 */
public final class ViralCloneTemplateDtos {

    /** 禁止实例化。 */
    private ViralCloneTemplateDtos() {
    }

    /** 模板执行模式正则（允许空串继承全局默认）。 */
    public static final String OPTIONAL_CLONE_MODES = "|direct|storyboard";

    /** 模板音频策略正则（允许空串继承全局默认）。 */
    public static final String OPTIONAL_AUDIO_STRATEGIES = "|native|keepSource|mute";

    /** 模板状态正则。 */
    public static final String TEMPLATE_STATUSES = "draft|published|offline|deleted";

    /** 批量操作动作正则。 */
    public static final String BATCH_ACTIONS = "publish|offline|category|delete";

    /**
     * 单模板可选模型与参数覆写（留空字段自动继承 templateHub 全局默认配置）。
     *
     * @param videoModel      可选视频生成模型
     * @param imageModel      可选首帧图生图模型
     * @param resolution      可选视频分辨率
     * @param aspectRatio     可选画面比例
     * @param imageQuality    可选首帧图画质
     * @param imageResolution 可选首帧图清晰度
     */
    public record TemplateModelOverrides(
            @Size(max = 200) String videoModel,
            @Size(max = 200) String imageModel,
            @Size(max = 16) String resolution,
            @Pattern(regexp = "|auto|9:16|16:9|1:1|3:4|4:3|21:9") String aspectRatio,
            @Pattern(regexp = "|low|medium|high") String imageQuality,
            @Pattern(regexp = "|1K|2K|4K|8K") String imageResolution
    ) {
        /** 是否至少包含一项非空覆盖值。 */
        public boolean hasAnyOverride() {
            return notBlank(videoModel) || notBlank(imageModel) || notBlank(resolution)
                    || notBlank(aspectRatio) || notBlank(imageQuality) || notBlank(imageResolution);
        }

        private static boolean notBlank(String value) {
            return value != null && !value.isBlank();
        }
    }

    /**
     * 模板固化的物理对象存储坐标（用于跨空间签发、零拷贝引用与 GC 全局保护）。
     *
     * @param role       媒体角色（sourceVideo / cover / sourceFrame）
     * @param storageKey 上传管理员的逻辑存储键
     * @param storageId  对象存储配置标识
     * @param objectKey  对象存储物理键
     * @param mimeType   MIME 类型
     * @param bytes      文件字节数
     * @param width      像素宽（可选）
     * @param height     像素高（可选）
     * @param durationMs 时长毫秒（可选）
     */
    public record TemplateMediaObject(
            String role,
            String storageKey,
            String storageId,
            String objectKey,
            String mimeType,
            Long bytes,
            Integer width,
            Integer height,
            Integer durationMs
    ) {}

    /**
     * 「复刻模板」全局默认模型与策略配置（存放在 viral_clone_tools.tool_key = 'templateHub'）。
     *
     * @param version                乐观锁版本号
     * @param enabled                是否全站开放「复刻模板」入口
     * @param defaultCloneMode       默认生成链路（direct / storyboard）
     * @param defaultImageModel      默认首帧图生图模型
     * @param defaultVideoModel      默认视频生成模型
     * @param defaultResolution      默认视频分辨率
     * @param defaultAspectRatio     默认画面比例
     * @param defaultImageQuality    默认首帧图画质
     * @param defaultImageResolution 默认首帧图清晰度
     * @param defaultAudioStrategy   默认音频策略（native / keepSource / mute）
     * @param maxDurationSeconds     参考视频建议最大时长（秒）
     * @param instruction            可选全局前置系统指令
     */
    public record TemplateGlobalSettings(
            @Positive long version,
            boolean enabled,
            @NotNull @Pattern(regexp = ViralCloneDtos.CLONE_MODES) String defaultCloneMode,
            @Size(max = 200) String defaultImageModel,
            @Size(max = 200) String defaultVideoModel,
            @NotBlank @Size(max = 16) String defaultResolution,
            @NotNull @Pattern(regexp = ViralCloneDtos.ASPECT_RATIOS) String defaultAspectRatio,
            @NotNull @Pattern(regexp = "low|medium|high") String defaultImageQuality,
            @NotNull @Pattern(regexp = "1K|2K|4K|8K") String defaultImageResolution,
            @NotNull @Pattern(regexp = ViralCloneDtos.AUDIO_STRATEGIES) String defaultAudioStrategy,
            @Min(5) @Max(60) int maxDurationSeconds,
            @Size(max = 4000) String instruction
    ) {}

    /**
     * 模板自定义上传图片槽位定义（与内部提示词中的 @图片N / @图N 序号一一对应）。
     *
     * @param index       槽位序号（从 1 起）
     * @param label       槽位标题（如「左侧男性角色」「成品场景」）
     * @param description 上传引导说明（可选）
     * @param required    是否必传
     */
    public record TemplateImageSlot(
            @Positive int index,
            @NotBlank @Size(max = 24) String label,
            @Size(max = 120) String description,
            boolean required
    ) {}

    /**
     * 模板分类及对应数量统计。
     *
     * @param name  分类名称
     * @param count 模板数量
     */
    public record CategoryCount(String name, long count) {}

    /**
     * 用户端公开模板卡片视图（严禁包含 prompt、framePrompt、modelOverrides、mediaSnapshot）。
     *
     * @param id             模板标识
     * @param title          模板标题
     * @param description    公开简介
     * @param category       分类名称
     * @param tags           标签列表
     * @param coverUrl       签名缩略图封面地址
     * @param sourceVideoUrl 签名原参考视频预览地址
     * @param durationMs     原视频时长（毫秒）
     * @param width          原视频宽度
     * @param height         原视频高度
     * @param cloneMode      生效生成链路（direct / storyboard）
     * @param audioStrategy  生效音频策略
     * @param useCount       累计复刻次数
     * @param createdAt      创建时间
     */
    public record PublicTemplateItem(
            UUID id,
            String title,
            String description,
            String category,
            List<String> tags,
            String coverUrl,
            String sourceVideoUrl,
            int durationMs,
            int width,
            int height,
            String cloneMode,
            String audioStrategy,
            int maxImages,
            List<TemplateImageSlot> imageSlots,
            int useCount,
            String createdAt
    ) {}

    /**
     * 用户端模板广场分页响应。
     *
     * @param enabled    全站复刻模板入口是否启用
     * @param items      当前页模板列表
     * @param total      符合筛选条件的总数
     * @param page       当前页码（从 1 开始）
     * @param pageSize   每页数量
     * @param categories 已上架模板的分类汇总
     */
    public record PublicTemplatePage(
            boolean enabled,
            List<PublicTemplateItem> items,
            long total,
            int page,
            int pageSize,
            List<CategoryCount> categories
    ) {}

    /**
     * 管理端完整模板视图。
     *
     * @param id                  模板标识
     * @param version             乐观锁版本号
     * @param title               模板标题
     * @param description         公开简介
     * @param category            分类名称
     * @param tags                标签列表
     * @param coverStorageKey     封面图存储键
     * @param coverUrl            签名封面地址
     * @param sourceVideoKey      原视频存储键
     * @param sourceVideoUrl      签名原视频地址
     * @param sourceFrameKey      原首帧存储键
     * @param sourceFrameUrl      签名原首帧地址
     * @param durationMs          原视频时长（毫秒）
     * @param width               原视频宽度
     * @param height              原视频高度
     * @param cloneMode           配置的链路（空串继承全局）
     * @param effectiveCloneMode  生效的链路
     * @param prompt              内部视频提示词
     * @param framePrompt         内部首帧提示词
     * @param audioStrategy       配置的音频策略（空串继承全局）
     * @param effectiveAudioStrategy 生效的音频策略
     * @param modelOverrides      单模板高级覆盖配置
     * @param effectiveVideoModel 生效的视频模型名称
     * @param hasOverride         是否设置了单模板覆盖
     * @param sortWeight          排序权重（越大越靠前）
     * @param useCount            累计复刻次数
     * @param status              模板状态
     * @param createdAt           创建时间
     * @param updatedAt           更新时间
     */
    public record AdminTemplateItem(
            UUID id,
            long version,
            String title,
            String description,
            String category,
            List<String> tags,
            String coverStorageKey,
            String coverUrl,
            String sourceVideoKey,
            String sourceVideoUrl,
            String sourceFrameKey,
            String sourceFrameUrl,
            int durationMs,
            int width,
            int height,
            String cloneMode,
            String effectiveCloneMode,
            String prompt,
            String framePrompt,
            String audioStrategy,
            String effectiveAudioStrategy,
            TemplateModelOverrides modelOverrides,
            String effectiveVideoModel,
            boolean hasOverride,
            int maxImages,
            List<TemplateImageSlot> imageSlots,
            int sortWeight,
            int useCount,
            String status,
            String createdAt,
            String updatedAt
    ) {}

    /**
     * 管理端模板分页响应。
     *
     * @param items      模板列表
     * @param total      符合筛选条件的总数
     * @param page       当前页码
     * @param pageSize   每页数量
     * @param categories 未删除模板分类统计
     */
    public record AdminTemplatePage(
            List<AdminTemplateItem> items,
            long total,
            int page,
            int pageSize,
            List<CategoryCount> categories
    ) {}

    /**
     * 管理员新建或更新模板请求。
     *
     * @param id              模板标识（新建为空）
     * @param version         乐观锁版本号（新建为 0）
     * @param title           模板标题
     * @param description     公开简介
     * @param category        分类名称
     * @param tags            标签列表
     * @param coverStorageKey 封面图存储键（可选，空则回退原首帧）
     * @param sourceVideoKey  原参考视频存储键
     * @param sourceFrameKey  原首帧存储键（storyboard 必填）
     * @param durationMs      视频时长（毫秒）
     * @param width           视频宽度
     * @param height          视频高度
     * @param cloneMode       执行链路（空串继承全局 / direct / storyboard）
     * @param prompt          内部视频提示词
     * @param framePrompt     内部首帧提示词
     * @param audioStrategy   音频策略（空串继承全局 / native / keepSource / mute）
     * @param modelOverrides  单模板覆盖配置
     * @param sortWeight      排序权重
     * @param status          目标状态（draft / published / offline）
     */
    public record SaveTemplateRequest(
            UUID id,
            @PositiveOrZero long version,
            @NotBlank @Size(max = 80) String title,
            @Size(max = 300) String description,
            @Size(max = 32) String category,
            @Size(max = 10) List<@NotBlank @Size(max = 24) String> tags,
            @Size(max = 500) String coverStorageKey,
            @NotBlank @Size(max = 500) String sourceVideoKey,
            @Size(max = 500) String sourceFrameKey,
            @Positive int durationMs,
            @Positive int width,
            @Positive int height,
            @Pattern(regexp = OPTIONAL_CLONE_MODES) String cloneMode,
            @NotBlank @Size(max = 4000) String prompt,
            @Size(max = 4000) String framePrompt,
            @Pattern(regexp = OPTIONAL_AUDIO_STRATEGIES) String audioStrategy,
            @Valid TemplateModelOverrides modelOverrides,
            @Min(1) @Max(9) Integer maxImages,
            @Size(max = 9) List<@Valid TemplateImageSlot> imageSlots,
            @Min(0) @Max(999999) int sortWeight,
            @NotNull @Pattern(regexp = "draft|published|offline") String status
    ) {}

    /**
     * 管理端批量操作模板请求。
     *
     * @param ids      目标模板标识列表（1~100）
     * @param action   动作（publish / offline / category / delete）
     * @param category 当 action=category 时的目标分类名
     */
    public record BatchUpdateTemplatesRequest(
            @NotEmpty @Size(max = 100) List<@NotNull UUID> ids,
            @NotNull @Pattern(regexp = BATCH_ACTIONS) String action,
            @Size(max = 32) String category
    ) {}

    /**
     * 管理端复制模板请求。
     *
     * @param id 源模板标识
     */
    public record CopyTemplateRequest(@NotNull UUID id) {}

    /**
     * 用户端极简复刻报价请求。
     *
     * @param templateId    目标模板标识
     * @param characterKeys 兼容旧调用的顺序参考图列表
     * @param slotImages    按槽位下标对齐的上传图片列表（未填选填槽位传空串）
     */
    public record QuoteTemplateJobRequest(
            @NotNull UUID templateId,
            @Size(max = 9) List<String> characterKeys,
            @Size(max = 9) List<@Size(max = 500) String> slotImages
    ) {
        /** 兼容仅传 characterKeys 的构造。 */
        public QuoteTemplateJobRequest(UUID templateId, List<String> characterKeys) {
            this(templateId, characterKeys, null);
        }
    }

    /**
     * 用户端极简复刻报价与余额校验响应。
     *
     * @param templateId             模板标识
     * @param cloneMode              生效生成链路
     * @param audioStrategy          生效音频策略
     * @param frameCredits           首帧生图预估积分
     * @param videoCredits           视频生成预估积分
     * @param totalCredits           总预估积分
     * @param availableBalance       当前用户可用积分余额
     * @param sufficientBalance      余额是否充足
     * @param requiresBrowserCompose 是否需要浏览器端本地合片（keepSource 时为 true）
     * @param videoMode              实际视频生成轨
     */
    public record TemplateJobQuoteResponse(
            UUID templateId,
            String cloneMode,
            String audioStrategy,
            BigDecimal frameCredits,
            BigDecimal videoCredits,
            BigDecimal totalCredits,
            BigDecimal availableBalance,
            boolean sufficientBalance,
            boolean requiresBrowserCompose,
            String videoMode
    ) {}

    /**
     * 用户端极简一键复刻建单请求。
     *
     * @param requestId       幂等请求标识
     * @param templateId      目标模板标识
     * @param characterKeys   兼容旧调用的顺序参考图列表
     * @param personaId       可选关联角色档案标识
     * @param personaSnapshot 可选角色档案快照
     * @param slotImages      按槽位下标对齐的上传图片列表（未填选填槽位传空串）
     */
    public record CreateTemplateJobRequest(
            @NotNull UUID requestId,
            @NotNull UUID templateId,
            @Size(max = 9) List<String> characterKeys,
            UUID personaId,
            @Valid ViralCloneDtos.PersonaProfile personaSnapshot,
            @Size(max = 9) List<@Size(max = 500) String> slotImages
    ) {
        /** 兼容仅传 characterKeys 的构造。 */
        public CreateTemplateJobRequest(UUID requestId, UUID templateId, List<String> characterKeys,
                                        UUID personaId, ViralCloneDtos.PersonaProfile personaSnapshot) {
            this(requestId, templateId, characterKeys, personaId, personaSnapshot, null);
        }
    }
}
