package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;

import jakarta.validation.constraints.*;
import java.util.List;

/**
 * 逐集正文批量生成的报价、启动与进度契约。
 * <p>
 * 与全书改编共用改编任务与生成单元：素材、策略与统一规划由全书改编负责，
 * 这里只承接“把已固定的分集写成场次与正文”这一段，因此集数与分集身份不在这里设定。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-10-09 10:00
 */
public final class EpisodeBodiesDtos {
    /** 禁止实例化契约容器。 */
    private EpisodeBodiesDtos() { }

    /** 生成模式：只出草稿先审阅，或生成后立即写入正式剧本。 */
    private static final String MODE_PATTERN = "draft|apply";

    /** 逐集正文批量的通用请求。 */
    public record BatchRequest(@NotBlank String projectId, @NotBlank String model,
                               @NotBlank @Pattern(regexp=MODE_PATTERN) String mode,
                               @NotNull @Size(max=1000) List<@NotBlank String> episodeIds) { }

    /** 报价请求，与启动请求同一份输入，保证报价与执行范围一致。 */
    public record QuoteRequest(@NotBlank String projectId, @Min(0) long expectedRevision, @NotBlank String model,
                               @NotBlank @Pattern(regexp=MODE_PATTERN) String mode,
                               @NotNull @Size(max=1000) List<@NotBlank String> episodeIds) { }

    /** 启动请求，提交已确认的报价金额与输入指纹。 */
    public record StartRequest(@NotBlank String projectId, @Min(0) long expectedRevision,
                               @NotBlank @Size(max=64) String clientRequestId, @NotBlank String model,
                               @NotBlank @Pattern(regexp=MODE_PATTERN) String mode,
                               @NotNull @Size(max=1000) List<@NotBlank String> episodeIds,
                               @Min(0) @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal expectedCredits, @NotBlank String expectedFingerprint) { }

    /** 任务查询与取消请求。 */
    public record JobRequest(@NotBlank String projectId, @NotBlank String jobId) { }

    /** 只按项目查询的请求。 */
    public record ProjectRequest(@NotBlank String projectId) { }

    /** 报价：本次要生成的分集、调用次数、Token费率及预估积分消耗区间（credits始终为0由按Token实时扣费）。 */
    public record Quote(long revision, int episodes, int calls, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal credits, String fingerprint, List<String> episodeIds, TextBillingConfiguration billingConfiguration, TokenCostEstimate costEstimate) {

        /** 兼容旧6参构造。 */
        public Quote(long revision, int episodes, int calls, BigDecimal credits, String fingerprint, List<String> episodeIds) {
            this(revision, episodes, calls, credits, fingerprint, episodeIds, TextBillingConfiguration.zero(), TokenCostEstimate.zero());
        }

        /** 兼容旧7参构造。 */
        public Quote(long revision, int episodes, int calls, BigDecimal credits, String fingerprint, List<String> episodeIds, TextBillingConfiguration billingConfiguration) {
            this(revision, episodes, calls, credits, fingerprint, episodeIds, billingConfiguration, TokenCostEstimate.zero());
        }
    }

    /**
     * 单集正文生成单元的实时进度与 Token/积分消耗明细。
     *
     * @param key             String 单元唯一标识
     * @param episodeId       String 分集标识
     * @param episodeNumber   int 分集序号（未解析时为 0）
     * @param label           String 中文步骤标题
     * @param status          String 状态（pending/running/completed/failed）
     * @param consumedCredits BigDecimal 本集实扣积分
     * @param inputTokens     long 输入 Token 数
     * @param outputTokens    long 输出 Token 数
     * @param totalTokens     long 总 Token 数
     * @param detail          String 状态说明
     */
    public record UnitProgress(String key, String episodeId, int episodeNumber, String label, String status,
                               @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal consumedCredits,
                               long inputTokens, long outputTokens, long totalTokens, String detail) { }

    /** 任务进度：分集级进度、当前阶段与结算情况。 */
    public record Job(String jobId, String phase, String status, String mode, int totalEpisodes, int processedEpisodes,
                      @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal credits, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal refundedCredits, String errorMessage, long revision, int retryCount,
                      List<String> failedEpisodeIds, String createdAt, List<UnitProgress> units) {

        /** 兼容旧12参构造（无创建时间与分集单元明细）。 */
        public Job(String jobId, String phase, String status, String mode, int totalEpisodes, int processedEpisodes,
                   BigDecimal credits, BigDecimal refundedCredits, String errorMessage, long revision, int retryCount,
                   List<String> failedEpisodeIds) {
            this(jobId, phase, status, mode, totalEpisodes, processedEpisodes, credits, refundedCredits, errorMessage,
                    revision, retryCount, failedEpisodeIds, null, List.of());
        }
    }
}
