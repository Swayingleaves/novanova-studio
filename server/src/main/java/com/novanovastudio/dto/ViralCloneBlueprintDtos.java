package com.novanovastudio.dto;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ViralCloneDtos.AnalysisSummary;
import com.novanovastudio.dto.ViralCloneDtos.JobSummary;
import com.novanovastudio.dto.ViralCloneDtos.PersonaProfile;
import com.novanovastudio.dto.ViralCloneDtos.ShotScriptData;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * 爆款复刻蓝图（Blueprint）与批量变体批次（Batch）DTO 定义。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 18:20:00
 */
public final class ViralCloneBlueprintDtos {

    /** 禁止实例化。 */
    private ViralCloneBlueprintDtos() {
    }

    /** 蓝图可见范围正则。 */
    public static final String SCOPES = "personal|team|official";

    /**
     * 蓝图固化的物理媒体坐标（供 GC 全局保护与跨团队 sharedCopyRef 零拷贝引用）。
     *
     * @param role       媒体角色（sourceVideo/cover/sourceFrame/contactSheet/sourceClip）
     * @param shotIndex  关联镜头序号（全片资源为空）
     * @param storageKey 原作者逻辑存储键
     * @param storageId  对象存储配置标识
     * @param objectKey  对象存储物理键
     * @param mimeType   MIME 类型
     * @param bytes      文件字节数
     * @param width      像素宽（可选）
     * @param height     像素高（可选）
     * @param durationMs 时长毫秒（可选）
     */
    public record BlueprintMediaObject(
            String role,
            Integer shotIndex,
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
     * 蓝图中的单镜结构模板。
     *
     * @param shotIndex       镜头序号（从 1 开始）
     * @param startMs         起始毫秒
     * @param endMs           结束毫秒
     * @param durationSeconds 目标时长（秒）
     * @param sourceFrameKey  原首帧存储键
     * @param contactSheetKey 原 2×2 网格图存储键
     * @param sourceClipKey   原参考片段存储键
     * @param scriptTemplate  分镜脚本与提示词模板
     * @param defaultOverlay  默认字幕/角标配置
     */
    public record BlueprintShotSpec(
            int shotIndex,
            int startMs,
            int endMs,
            int durationSeconds,
            String sourceFrameKey,
            String contactSheetKey,
            String sourceClipKey,
            ShotScriptData scriptTemplate,
            JSONObject defaultOverlay
    ) {}

    /**
     * 蓝图支持的可替换槽位声明。
     *
     * @param hasCharacterSlot 是否支持替换人物
     * @param hasProductSlot   是否支持替换商品
     * @param hasCopySlot      是否支持改写文案/花字
     */
    public record BlueprintSlots(
            boolean hasCharacterSlot,
            boolean hasProductSlot,
            boolean hasCopySlot
    ) {}

    /**
     * 爆款蓝图完整结构快照。
     *
     * @param summary              原视频拆解汇总
     * @param slots                可替换槽位声明
     * @param shots                有序分镜模板列表
     * @param defaultComposition   默认合成包装配置
     * @param defaultAudioStrategy 默认音频策略
     * @param mediaObjects         固化的物理媒体坐标列表
     */
    public record BlueprintSpec(
            AnalysisSummary summary,
            BlueprintSlots slots,
            List<BlueprintShotSpec> shots,
            JSONObject defaultComposition,
            String defaultAudioStrategy,
            List<BlueprintMediaObject> mediaObjects
    ) {}

    /**
     * 从已拆解任务沉淀爆款蓝图请求。
     *
     * @param jobId    来源任务标识
     * @param title    蓝图标题
     * @param category 蓝图分类
     * @param scope    可见范围（personal/team/official）
     */
    public record CreateBlueprintFromJobRequest(
            @NotBlank String jobId,
            @NotBlank @Size(max = 120) String title,
            @Size(max = 32) String category,
            @Pattern(regexp = SCOPES) String scope
    ) {}

    /**
     * 删除蓝图请求（软删）。
     *
     * @param blueprintId 蓝图标识
     */
    public record DeleteBlueprintRequest(@NotNull UUID blueprintId) {}

    /**
     * 爆款蓝图展示视图。
     *
     * @param id             蓝图标识
     * @param scope          可见范围
     * @param title          蓝图标题
     * @param category       分类标签
     * @param toolKey        来源场景模式
     * @param coverUrl       签名封面预览地址
     * @param sourceVideoUrl 签名原视频预览地址
     * @param durationMs     原视频时长毫秒
     * @param shotCount      镜头数量
     * @param useCount       累计使用次数
     * @param status         蓝图状态
     * @param spec           蓝图结构快照
     * @param ownedByMe      是否当前用户创建
     * @param createdAt      创建时间
     * @param updatedAt      更新时间
     */
    public record BlueprintView(
            UUID id,
            String scope,
            String title,
            String category,
            String toolKey,
            String coverUrl,
            String sourceVideoUrl,
            int durationMs,
            int shotCount,
            int useCount,
            String status,
            BlueprintSpec spec,
            boolean ownedByMe,
            String createdAt,
            String updatedAt
    ) {}

    /**
     * 批量派生中的单个变体输入。
     *
     * @param label           变体标签名（可选）
     * @param characterKeys   替换人物图存储键列表
     * @param personaId       可选角色档案标识
     * @param personaSnapshot 角色档案快照
     * @param productKeys     替换商品图存储键列表
     * @param productId       可选商品标识
     * @param productDetails  商品资料快照
     * @param notes           变体改写说明/卖点文案
     * @param audioStrategy   音频策略（空则沿用蓝图默认）
     */
    public record BatchVariantItem(
            @Size(max = 80) String label,
            @NotNull @Size(max = 3) List<@NotBlank String> characterKeys,
            UUID personaId,
            @Valid PersonaProfile personaSnapshot,
            @NotNull @Size(max = 3) List<@NotBlank String> productKeys,
            UUID productId,
            @Valid EcommerceDtos.Details productDetails,
            @Size(max = 2000) String notes,
            @Pattern(regexp = ViralCloneDtos.AUDIO_STRATEGIES) String audioStrategy
    ) {}

    /**
     * 基于蓝图批量报价请求。
     *
     * @param blueprintId  蓝图标识
     * @param templateKey  效果模板标识
     * @param resolution   目标视频分辨率
     * @param imageModel   首帧生图模型
     * @param videoModel   视频生成模型
     * @param imageQuality 首帧图画质
     * @param imageResolution 首帧图清晰度
     * @param variantCount 变体数量
     */
    public record QuoteBatchRequest(
            @NotNull UUID blueprintId,
            @NotBlank String templateKey,
            @NotBlank @Size(max = 16) String resolution,
            @Size(max = 200) String imageModel,
            @Size(max = 200) String videoModel,
            @Pattern(regexp = "low|medium|high") String imageQuality,
            @Pattern(regexp = "1K|2K|4K|8K") String imageResolution,
            int variantCount
    ) {}

    /**
     * 基于蓝图批量报价与余额校验响应。
     *
     * @param perVariantCredits 单条变体预估积分
     * @param totalCredits      全批次预估总积分
     * @param availableBalance  当前钱包可用余额
     * @param sufficientBalance 余额是否充足
     * @param variantCount      变体数量
     * @param shotCount         每条变体分镜数量
     */
    public record BatchQuoteResponse(
            BigDecimal perVariantCredits,
            BigDecimal totalCredits,
            BigDecimal availableBalance,
            boolean sufficientBalance,
            int variantCount,
            int shotCount
    ) {}

    /**
     * 基于蓝图创建批量变体任务请求。
     *
     * @param requestId       批次幂等请求标识
     * @param blueprintId     蓝图标识
     * @param title           批次标题
     * @param templateKey     效果模板标识
     * @param aspectRatio     目标画幅比例
     * @param resolution      目标视频分辨率
     * @param imageModel      首帧生图模型
     * @param videoModel      视频生成模型
     * @param imageQuality    首帧图画质
     * @param imageResolution 首帧图清晰度
     * @param variants        1~10 组变体配置
     */
    public record CreateBatchFromBlueprintRequest(
            @NotNull UUID requestId,
            @NotNull UUID blueprintId,
            @Size(max = 120) String title,
            @NotBlank String templateKey,
            @NotNull @Pattern(regexp = ViralCloneDtos.ASPECT_RATIOS) String aspectRatio,
            @NotBlank @Size(max = 16) String resolution,
            @Size(max = 200) String imageModel,
            @Size(max = 200) String videoModel,
            @Pattern(regexp = "low|medium|high") String imageQuality,
            @Pattern(regexp = "1K|2K|4K|8K") String imageResolution,
            @NotEmpty @Size(max = 10) List<@Valid @NotNull BatchVariantItem> variants
    ) {}

    /**
     * 批量操作请求（按 batchId）。
     *
     * @param batchId 批次标识
     */
    public record BatchIdRequest(@NotNull UUID batchId) {}

    /**
     * 批量变体批次视图。
     *
     * @param batchId        批次标识
     * @param blueprintId    源蓝图标识
     * @param blueprintTitle 源蓝图标题
     * @param title          批次标题
     * @param totalCount     总变体数
     * @param completedCount 成功数量
     * @param failedCount    失败数量
     * @param runningCount   进行中/排队中数量
     * @param status         批次状态
     * @param jobs           子任务摘要列表
     * @param createdAt      创建时间
     * @param updatedAt      更新时间
     */
    public record BatchView(
            UUID batchId,
            UUID blueprintId,
            String blueprintTitle,
            String title,
            int totalCount,
            int completedCount,
            int failedCount,
            int runningCount,
            String status,
            List<JobSummary> jobs,
            String createdAt,
            String updatedAt
    ) {}
}
