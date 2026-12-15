package com.novanovastudio.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.Map;

/**
 * 电商工具配置、报价及提交参数。
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-14 10:00
 */
public final class EcommerceDtos {
    /** 禁止实例化。 */
    private EcommerceDtos() {}

    /** 效果模板，内部指令只在管理端返回。 */
    public record Template(@NotBlank @Size(max=64) String key, @NotBlank @Size(max=40) String name,
                           @NotBlank @Size(max=4000) String instruction, @Size(max=32) String category,
                           @Size(max=160) String description, @Size(max=2048) String coverUrl) {}

    /** 作品分页结果，进行中包含排队任务。 */
    public record Works<T>(List<T> items, long total, long active) {}

    /** 工具发布配置，模型列表为空表示允许全部可用的图生图模型。 */
    public record Settings(@NotBlank @Size(max=40) String name, @NotBlank @Size(max=300) String description,
                           boolean enabled, @NotNull List<@NotBlank String> models, @NotNull String defaultModel,
                           @NotBlank @Size(max=4000) String instruction,
                           @NotEmpty @Size(max=50) List<@Valid @NotNull Template> templates) {}

    public static final String TOOL_KEYS = "productImage|studio|retouch|recolor|referenceDesign|poster|imageSet";

    /** 带版本号的工具配置。 */
    public record Tool(@NotNull @Pattern(regexp=TOOL_KEYS) String toolKey, @Positive long version, @NotNull @Valid Settings settings) {}

    /** 与图片设置面板的画幅预设一致，套图分项使用同一组比例。 */
    private static final String IMAGE_RATIOS = "1:1|1:2|2:1|9:16|16:9|3:4|4:3|3:2|2:3|5:4|4:5|21:9|9:21";

    /** 图片任务所需公开输入。 */
    public record Input(@NotNull @Pattern(regexp=TOOL_KEYS) String toolKey, @Positive long version, @NotBlank String templateKey, @NotBlank String model,
                        @Pattern(regexp=IMAGE_RATIOS) @NotNull String size,
                        @Pattern(regexp="1K|2K|4K|8K") @NotNull String resolution,
                        @NotNull @Pattern(regexp="low|medium|high") String quality, @Min(1) @Max(4) int count,
                        @Size(max=1000) @NotNull String notes,
                        @Size(min=1,max=5) @NotNull List<@NotBlank String> storageKeys,
                        @Size(max=500) String designKey, @NotNull @Size(max=9) Map<@NotBlank String, @NotBlank @Size(max=80) String> options,
                        @Valid Details details, @Size(max=500) String logoKey) {}

    /** 生成时确认的商品资料，修改档案不影响历史。 */
    public record Details(@Size(max=100) String name, @Size(max=100) String category, @Size(max=100) String brand,
                          @Size(max=500) String description, @Size(max=500) String highlights,
                          @Size(max=500) String specifications, @Size(max=100) String style) {}

    /** 商品档案仅保存经授权的素材标识。 */
    public record Profile(@NotNull @Valid Details details, @NotNull @Size(min=1,max=5) List<@NotBlank String> storageKeys,
                          @Size(max=500) String logoKey) {}

    /** 新商品不传标识，已有商品须携带当前版本。 */
    public record Product(UUID productId, @PositiveOrZero long version, @NotNull @Valid Profile profile) {}

    /** 删除指定版本的商品。 */
    public record DeleteProduct(@NotNull UUID productId, @Positive long version) {}

    /** 坐标和宽度为画布千分比，保留画幅切换后的相对排版。 */
    public record PosterLayer(@NotNull @Pattern(regexp="base|logo|title|subtitle|price") String kind,
                              @Min(0) @Max(999) int x, @Min(0) @Max(999) int y, @Min(1) @Max(1000) int width,
                              @NotNull @Size(max=80) String text, @NotNull @Pattern(regexp="notoSansSc|notoSerifSc|lxgwWenKai") String font,
                              @Min(12) @Max(240) int fontSize, boolean bold,
                              @NotNull @Pattern(regexp="#[a-fA-F0-9]{6}") String color,
                              @NotNull @Pattern(regexp="left|center|right") String alignment) {}

    /** 只保存可验证的素材引用和排版参数。 */
    public record PosterDocument(@NotBlank @Size(max=500) String baseKey, @Size(max=500) String logoKey,
                                 @Min(320) @Max(4096) int width, @Min(320) @Max(4096) int height,
                                 @NotNull @Pattern(regexp="launch|sale|catalog") String layout,
                                 @NotNull @Pattern(regexp="#[a-fA-F0-9]{6}") String background,
                                 @NotNull @Size(min=5,max=5) List<@NotNull @Valid PosterLayer> layers) {}

    /** 新草稿无标识，覆盖保存须提供上次读取的版本。 */
    public record PosterDraft(UUID draftId, @PositiveOrZero long version, @NotBlank @Size(max=100) String name,
                              @Valid @NotNull PosterDocument document) {}

    /** 草稿选择列表不传完整图层。 */
    public record PosterSummary(UUID draftId, long version, String name) {}

    /** 删除个人草稿需要同时提供版本。 */
    public record DeletePosterDraft(@NotNull UUID draftId, @Positive long version) {}

    /** 提交时携带本次确认的价格及唯一请求标识。 */
    public record Submission(@NotNull UUID requestId, @NotNull BigDecimal credits, @NotNull @Valid Input input) {}

    /** 用户历史和可复用输入。 */
    public record Run(Input input, AiTaskDtos.AiGenerationTaskResponse task) {}

    /** 套图分项顺序由列表确定，白底图仅本地合成。 */
    public record SetItem(@NotNull @Pattern(regexp="white|main|scene|detail|poster") String kind,
                          @NotNull @Pattern(regexp=IMAGE_RATIOS) String size,
                          @NotNull @Size(max=200) String note) {}

    /** 主视觉位置从一开始，零代表直接提交全部。 */
    public record SetPlan(@NotNull @Valid Input input, @NotNull @Size(min=1,max=20) List<@NotNull @Valid SetItem> items,
                          @Min(0) int mainPosition) {}

    /** 创建方案不扣费，分项在单独的提交事务中扣费。 */
    public record StartSet(@NotNull UUID setId, @NotNull @Valid SetPlan plan) {}

    /** 方案及当前执行边界。 */
    public record SetRecord(UUID setId, SetPlan plan, Integer selectedAttempt, boolean stopped) {}

    /** 历史列表仅返回必要的展示字段。 */
    public record SetSummary(UUID setId, String name, int count, String createdAt, boolean stopped, String status, int completed) {}

    /** 本地白底和模型生成互斥，重做需指定下一个尝试序号。 */
    public record SubmitItem(@NotNull UUID setId, @Positive int position, @Positive int attempt,
                             @NotNull UUID requestId, @NotNull @DecimalMin("0") BigDecimal credits,
                             @Size(max=500) String whiteKey) {}

    /** 分项结果保留每次尝试，已清理任务不再返回内容。 */
    public record SetAttempt(int position, int attempt, UUID requestId, String whiteKey, AiTaskDtos.AiGenerationTaskResponse task) {}

    /** 继续提交前重新报价，已确认的主视觉由服务端读取。 */
    public record SetProgress(SetRecord record, List<SetAttempt> attempts) {}

    /** 选择一个成功的主视觉版本。 */
    public record ChooseMain(@NotNull UUID setId, @Positive int attempt) {}

    /** 停止后续提交。 */
    public record StopSet(@NotNull UUID setId) {}
}
