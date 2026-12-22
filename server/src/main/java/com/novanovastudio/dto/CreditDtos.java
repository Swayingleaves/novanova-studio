package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import java.math.BigDecimal;
import com.novanovastudio.common.CreditAmounts;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * @title        CreditDtos.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  积分相关DTO
 * @createTime   2026-07-16 14:00:00
 */
public final class CreditDtos {

    /**
     * 禁止实例化
     */
    private CreditDtos() {
    }

    /**
     * 积分设置响应。
     *
     * @param initialCredits Integer 新用户初始积分
     */
    public record CreditSettingsResponse(@jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal initialCredits) {
    }

    /**
     * 修改积分设置请求。
     *
     * @param initialCredits Integer 新用户初始积分
     */
    public record UpdateCreditSettingsRequest(@NotNull(message = "business.initialCreditsAreRequired") @Min(value = 0, message = "business.initialCreditsMustNotBeNegative") @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal initialCredits) {
    }

    /**
     * 首充赠送设置响应。
     *
     * @param percent BigDecimal 赠送比例，单位百分数
     */
    public record FirstPurchaseBonusSettingsResponse(@jakarta.validation.constraints.Digits(integer = 3, fraction = 2) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal percent) {
    }

    /**
     * 修改首充赠送设置请求。
     *
     * @param percent BigDecimal 赠送比例，单位百分数
     */
    public record UpdateFirstPurchaseBonusSettingsRequest(@NotNull(message = "business.firstPurchaseBonusPercentIsRequired")
                                                          @jakarta.validation.constraints.DecimalMin(value = "0", message = "business.firstPurchaseBonusPercentMustNotBeNegative")
                                                          @jakarta.validation.constraints.DecimalMax(value = "100", message = "business.firstPurchaseBonusPercentMustNotExceed100")
                                                          @jakarta.validation.constraints.Digits(integer = 3, fraction = 2)
                                                          @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal percent) {
    }

    /**
     * 首充赠送状态响应。
     *
     * @param percent BigDecimal 赠送比例，单位百分数
     * @param enabled boolean 是否开启赠送
     * @param eligible boolean 当前账号是否仍享有赠送资格
     * @param noticeSeen boolean 弹窗是否已展示过
     */
    public record FirstPurchaseBonusStatusResponse(@jakarta.validation.constraints.Digits(integer = 3, fraction = 2) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal percent,
                                                   boolean enabled, boolean eligible, boolean noticeSeen) {
    }

    /**
     * 管理员调整用户积分请求。
     *
     * @param userId Long 用户ID
     * @param changeAmount Integer 积分变动值，正数增加、负数扣减
     * @param reason String 调整原因
     */
    public record AdjustUserCreditsRequest(@NotNull(message = "business.userIDIsRequired") Long userId,
                                           @NotNull(message = "business.creditChangeIsRequired") @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal changeAmount,
                                           @NotBlank(message = "business.adjustmentReasonIsRequired") @Size(max = 200, message = "business.reasonMustNotExceed200Characters") String reason) {
    }

    /**
     * 用户积分余额响应。
     *
     * @param userId Long 用户ID
     * @param creditBalance Integer 可用积分
     */
    public record CreditBalanceResponse(Long userId, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal creditBalance) {
    }

    /**
     * 积分消耗分布项。
     *
     * @param name String 分组名称
     * @param consumedCredits Long 消耗积分
     */
    public record CreditDistributionItem(String name, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal consumedCredits) {
    }

    /**
     * 积分消耗趋势项。
     *
     * @param period String 日或月周期
     * @param consumedCredits Long 消耗积分
     */
    public record CreditTrendItem(String period, @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal consumedCredits) {
    }

    /**
     * 用户积分消耗概览响应。
     *
     * @param generationTypeDistribution List<CreditDistributionItem> 图片与视频消耗分布
     * @param modelDistribution List<CreditDistributionItem> 模型消耗分布
     * @param trend List<CreditTrendItem> 日或月消耗趋势
     */
    public record CreditOverviewResponse(List<CreditDistributionItem> generationTypeDistribution,
                                         List<CreditDistributionItem> modelDistribution,
                                         List<CreditTrendItem> trend) {
    }

    /**
     * 用户积分消耗明细项。
     *
     * @param id Long 流水ID
     * @param generationType String 图片或视频任务类型
     * @param model String 实际使用模型
     * @param generationSource String 发起生成的页面来源，可为空
     * @param consumedCredits Long 实际扣除积分
     * @param createdAt String 扣费时间
     */
    public record CreditTransactionItem(Long id,
                                        String generationType,
                                        String model,
                                        String generationSource,
                                        @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal consumedCredits,
                                        String createdAt) {
    }

    /**
     * 用户积分消耗明细列表响应。
     *
     * @param transactions List<CreditTransactionItem> 当前页明细
     * @param total Long 符合筛选条件的总数
     */
    public record CreditTransactionListResponse(List<CreditTransactionItem> transactions, Long total) {
    }

    /**
     * 管理员积分明细项（含增加与消耗）。
     *
     * @param id Long 流水ID
     * @param userId Long 用户ID
     * @param username String 用户名
     * @param nickname String 用户昵称，可为空
     * @param email String 用户邮箱
     * @param transactionType String 流水类型：task_charge/task_refund/admin_adjustment/card_redeem/initial_grant/invitation_reward/daily_check_in/credit_expired/storage_purchase/storage_charge/credit_purchase
     * @param direction String 变动方向：add 增加 / spend 消耗，服务端按 change_amount 符号派生
     * @param generationType String 生成任务类型：image/video，非任务流水为 null
     * @param model String 生成任务实际使用模型，非任务流水为 null
     * @param generationSource String 发起生成的页面来源，可为空
     * @param changeAmount Long 有符号积分变动：正数增加、负数消耗
     * @param reason String 变动原因
     * @param balanceAfter Long 变动后余额快照
     * @param invitedUserId Long 邀请奖励关联的被邀请用户ID
     * @param createdAt String 变动时间
     */
    public record AdminCreditTransactionItem(Long id,
                                             Long userId,
                                             String username,
                                             String nickname,
                                             String email,
                                             String transactionType,
                                             String direction,
                                             String generationType,
                                             String model,
                                             String generationSource,
                                             @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal changeAmount,
                                             String reason,
                                             @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal balanceAfter,
                                             Long invitedUserId,
                                             String createdAt,
                                             Long inputTokens,
                                             Long outputTokens,
                                             Long cachedTokens,
                                             Long cacheWriteTokens,
                                             Boolean tokenEstimated) {
        /** 兼容不包含缓存写入 Token 的旧构造调用。 */
        public AdminCreditTransactionItem(Long id, Long userId, String username, String nickname, String email,
                                          String transactionType, String direction, String generationType, String model,
                                          String generationSource, BigDecimal changeAmount, String reason,
                                          BigDecimal balanceAfter, Long invitedUserId, String createdAt,
                                          Long inputTokens, Long outputTokens, Long cachedTokens, Boolean tokenEstimated) {
            this(id, userId, username, nickname, email, transactionType, direction, generationType, model,
                    generationSource, changeAmount, reason, balanceAfter, invitedUserId, createdAt,
                    inputTokens, outputTokens, cachedTokens, null, tokenEstimated);
        }

        /** 兼容不包含 Token 明细的旧构造调用。 */
        public AdminCreditTransactionItem(Long id, Long userId, String username, String nickname, String email,
                                          String transactionType, String direction, String generationType, String model,
                                          String generationSource, BigDecimal changeAmount, String reason,
                                          BigDecimal balanceAfter, Long invitedUserId, String createdAt) {
            this(id, userId, username, nickname, email, transactionType, direction, generationType, model,
                    generationSource, changeAmount, reason, balanceAfter, invitedUserId, createdAt,
                    null, null, null, null, null);
        }
    }

    /**
     * 管理员积分明细列表响应。
     *
     * @param transactions List<AdminCreditTransactionItem> 当前页明细
     * @param total Long 符合筛选条件的总数
     */
    public record AdminCreditTransactionListResponse(List<AdminCreditTransactionItem> transactions, Long total) {
    }

    /**
     * 用户统一积分流水明细项（含增加与消耗）。
     *
     * @param id Long 流水ID
     * @param transactionType String 流水类型：task_charge/task_refund/admin_adjustment/card_redeem/initial_grant/invitation_reward/daily_check_in/credit_expired/storage_purchase/storage_charge/credit_purchase
     * @param direction String 变动方向：add 增加 / spend 消耗，服务端按 change_amount 符号派生
     * @param generationType String 生成任务类型：image/video，非任务流水为 null
     * @param model String 生成任务模型展示名，非任务流水为 null
     * @param generationSource String 生成来源，可为 null
     * @param changeAmount Long 有符号积分变动：正数增加、负数消耗
     * @param reason String 变动原因
     * @param balanceAfter Long 变动后余额快照
     * @param invitedUserId Long 邀请奖励关联的被邀请用户ID
     * @param createdAt String 变动时间
     */
    public record UserCreditTransactionItem(Long id,
                                            String transactionType,
                                            String direction,
                                            String generationType,
                                            String model,
                                            String generationSource,
                                            @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal changeAmount,
                                            String reason,
                                            @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal balanceAfter,
                                            Long invitedUserId,
                                            String createdAt,
                                            Long inputTokens,
                                            Long outputTokens,
                                            Long cachedTokens,
                                            Long cacheWriteTokens,
                                            Boolean tokenEstimated) {
        /** 兼容不包含缓存写入 Token 的旧构造调用。 */
        public UserCreditTransactionItem(Long id, String transactionType, String direction, String generationType,
                                         String model, String generationSource, BigDecimal changeAmount, String reason,
                                         BigDecimal balanceAfter, Long invitedUserId, String createdAt,
                                         Long inputTokens, Long outputTokens, Long cachedTokens, Boolean tokenEstimated) {
            this(id, transactionType, direction, generationType, model, generationSource, changeAmount, reason,
                    balanceAfter, invitedUserId, createdAt, inputTokens, outputTokens, cachedTokens, null, tokenEstimated);
        }

        /** 兼容不包含 Token 明细的旧构造调用。 */
        public UserCreditTransactionItem(Long id, String transactionType, String direction, String generationType,
                                         String model, String generationSource, BigDecimal changeAmount, String reason,
                                         BigDecimal balanceAfter, Long invitedUserId, String createdAt) {
            this(id, transactionType, direction, generationType, model, generationSource, changeAmount, reason,
                    balanceAfter, invitedUserId, createdAt, null, null, null, null, null);
        }
    }

    /**
     * 用户统一积分流水明细列表响应。
     *
     * @param transactions List<UserCreditTransactionItem> 当前页明细
     * @param total Long 符合筛选条件的总数
     */
    public record UserCreditTransactionListResponse(List<UserCreditTransactionItem> transactions, Long total) {
    }

    /**
     * 用户图片与视频生成任务记录项。
     *
     * @param taskId String 任务ID
     * @param taskType String 任务类型：image/video
     * @param model String 模型展示名
     * @param status String 任务状态：pending/running/success/failed/canceled
     * @param prompt String 生成使用的提示词
     * @param resolution String 选择的分辨率，未记录时为 null
     * @param size String 选择的画面比例，未记录时为 null
     * @param seconds String 视频秒数，图片任务为 null
     * @param consumedCredits Long 任务实际消耗积分，已全额退款时为 0
     * @param resultUrls List<String> 生成结果媒体地址
     * @param storageKeys List<String> 生成结果的媒体存储键，与结果地址一一对应，无法获取时为空
     * @param thumbnailUrls List<String> 生成结果的列表缩略图地址，与结果地址一一对应，无法生成时为空
     * @param errorMessage String 失败原因，非失败任务为 null
     * @param createdAt String 任务创建时间
     * @param completedAt String 任务完成时间
     */
    public record TaskRecordItem(String taskId,
                                 String taskType,
                                 String model,
                                 String status,
                                 String prompt,
                                 String resolution,
                                 String size,
                                 String seconds,
                                 @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal consumedCredits,
                                 List<String> resultUrls,
                                 List<String> storageKeys,
                                 List<String> thumbnailUrls,
                                 String errorMessage,
                                 String createdAt,
                                 String completedAt) {
    }

    /**
     * 用户图片与视频生成任务记录列表响应。
     *
     * @param records List<TaskRecordItem> 当前页记录
     * @param total Long 符合筛选条件的总数
     */
    public record TaskRecordListResponse(List<TaskRecordItem> records, Long total) {
    }

    /**
     * 管理员可见的图片与视频任务记录项。
     *
     * @param taskId String 任务ID
     * @param taskType String 任务类型：image/video
     * @param model String 模型展示名
     * @param status String 任务状态：pending/running/success/failed/canceled
     * @param prompt String 生成使用的提示词
     * @param resolution String 选择的分辨率，未记录时为 null
     * @param size String 选择的画面比例，未记录时为 null
     * @param seconds String 视频秒数，图片任务为 null
     * @param consumedCredits BigDecimal 任务实际消耗积分，已全额退款时为 0
     * @param resultUrls List<String> 生成结果媒体地址
     * @param storageKeys List<String> 生成结果的媒体存储键，与结果地址一一对应，无法获取时为空
     * @param thumbnailUrls List<String> 生成结果的列表缩略图地址，与结果地址一一对应，无法生成时为空
     * @param errorMessage String 失败原因，非失败任务为 null
     * @param createdAt String 任务创建时间
     * @param completedAt String 任务完成时间
     * @param userId Long 用户ID
     * @param username String 用户名
     * @param nickname String 用户昵称
     * @param email String 用户邮箱
     * @param channelName String 模型所属渠道名称，无法关联时为 null
     * @param referenceImageUrls List<String> 引用的图片素材地址
     * @param referenceVideoUrls List<String> 引用的视频素材地址
     * @param referenceAudioUrls List<String> 引用的音频素材地址
     * @param generationSource String 任务触发来源，未记录时为 null
     */
    public record AdminTaskRecordItem(String taskId,
                                      String taskType,
                                      String model,
                                      String status,
                                      String prompt,
                                      String resolution,
                                      String size,
                                      String seconds,
                                      @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal consumedCredits,
                                      List<String> resultUrls,
                                      List<String> storageKeys,
                                      List<String> thumbnailUrls,
                                      String errorMessage,
                                      String createdAt,
                                      String completedAt,
                                      Long userId,
                                      String username,
                                      String nickname,
                                      String email,
                                      String channelName,
                                      List<String> referenceImageUrls,
                                      List<String> referenceVideoUrls,
                                      List<String> referenceAudioUrls,
                                      String generationSource) {
        /** 保持旧调用方不传渠道名称、引用素材与触发来源。 */
        public AdminTaskRecordItem(String taskId, String taskType, String model, String status, String prompt,
                                   String resolution, String size, String seconds, BigDecimal consumedCredits,
                                   List<String> resultUrls, List<String> storageKeys, List<String> thumbnailUrls,
                                   String errorMessage, String createdAt, String completedAt,
                                   Long userId, String username, String nickname, String email) {
            this(taskId, taskType, model, status, prompt, resolution, size, seconds, consumedCredits,
                    resultUrls, storageKeys, thumbnailUrls, errorMessage, createdAt, completedAt,
                    userId, username, nickname, email, null, List.of(), List.of(), List.of(), null);
        }
    }

    /**
     * 管理员图片与视频生成任务记录列表响应。
     *
     * @param records List<AdminTaskRecordItem> 当前页记录
     * @param total Long 符合筛选条件的总数
     */
    public record AdminTaskRecordListResponse(List<AdminTaskRecordItem> records, Long total) {
    }

    /**
     * 收入支付方式分布项。
     *
     * @param name String 支付方式：alipay/wechat
     * @param revenueAmount String 该支付方式的收入金额，单位元
     * @param orderCount Long 该支付方式的已支付订单数
     */
    public record RevenueDistributionItem(String name, String revenueAmount, Long orderCount) {
    }

    /**
     * 收入月度趋势项。
     *
     * @param period String 月份，格式 yyyy-MM
     * @param revenueAmount String 当月收入金额，单位元
     */
    public record RevenueTrendItem(String period, String revenueAmount) {
    }

    /**
     * 管理员收入概览响应。
     *
     * @param totalRevenue String 本期收入合计，单位元
     * @param consumedAmount String 本期已消耗金额，单位元（按个人钱包净消耗积分 ÷ 10 折算）
     * @param remainingAmount String 本期剩余金额，单位元（等于收入合计减去已消耗金额）
     * @param orderCount Long 本期已支付订单数
     * @param baseCredits BigDecimal 本期购买积分合计
     * @param bonusCredits BigDecimal 本期商品赠送合计
     * @param firstPurchaseBonusCredits BigDecimal 本期首充赠送合计
     * @param totalCredits BigDecimal 本期实际到账合计
     * @param paymentMethodDistribution List<RevenueDistributionItem> 支付方式收入分布
     * @param trend List<RevenueTrendItem> 月度收入趋势
     */
    public record RevenueOverviewResponse(String totalRevenue,
                                          String consumedAmount,
                                          String remainingAmount,
                                          Long orderCount,
                                          @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal baseCredits,
                                          @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal bonusCredits,
                                          @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal firstPurchaseBonusCredits,
                                          @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal totalCredits,
                                          List<RevenueDistributionItem> paymentMethodDistribution,
                                          List<RevenueTrendItem> trend) {
    }

    /**
     * 管理员收入明细项。
     *
     * @param orderId Long 订单内部标识
     * @param orderNo String 平台订单号
     * @param userId Long 用户ID
     * @param username String 用户名
     * @param nickname String 用户昵称，可为空
     * @param email String 用户邮箱
     * @param baseCredits BigDecimal 下单时的商品基础积分
     * @param credits BigDecimal 订单到账积分，含商品赠送
     * @param bonusCredits BigDecimal 商品赠送积分
     * @param changeAmount BigDecimal 该订单带来的积分变动，含首充赠送
     * @param priceAmount String 支付金额，单位元
     * @param paymentMethod String 支付渠道：alipay/wechat
     * @param balanceAfter BigDecimal 到账后的余额快照，流水缺失时为空
     * @param paidAt String 支付时间
     * @param productType String 商品类型：credit / image_pass
     * @param productName String 商品名称快照
     */
    public record AdminRevenueRecordItem(Long orderId,
                                         String orderNo,
                                         Long userId,
                                         String username,
                                         String nickname,
                                         String email,
                                         @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal baseCredits,
                                         @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal credits,
                                         @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal bonusCredits,
                                         @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal changeAmount,
                                         String priceAmount,
                                         String paymentMethod,
                                         @jakarta.validation.constraints.Digits(integer = 18, fraction = 6) @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal balanceAfter,
                                         String paidAt,
                                         String productType,
                                         String productName) {
        /** 兼容不包含商品类型与名称的十四参数构造器。 */
        public AdminRevenueRecordItem(Long orderId, String orderNo, Long userId, String username, String nickname,
                                      String email, BigDecimal baseCredits, BigDecimal credits, BigDecimal bonusCredits,
                                      BigDecimal changeAmount, String priceAmount, String paymentMethod,
                                      BigDecimal balanceAfter, String paidAt) {
            this(orderId, orderNo, userId, username, nickname, email, baseCredits, credits, bonusCredits,
                    changeAmount, priceAmount, paymentMethod, balanceAfter, paidAt, "credit", null);
        }
    }

    /**
     * 管理员收入明细列表响应。
     *
     * @param records List<AdminRevenueRecordItem> 当前页明细
     * @param total Long 符合筛选条件的总数
     */
    public record AdminRevenueRecordListResponse(List<AdminRevenueRecordItem> records, Long total) {
    }
}
