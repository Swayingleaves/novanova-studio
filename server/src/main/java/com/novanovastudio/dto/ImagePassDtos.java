package com.novanovastudio.dto;

import com.alibaba.fastjson2.annotation.JSONField;
import com.novanovastudio.common.CreditAmountWriter;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 生图畅享卡商品、用户权益及后台管理数据传输对象。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 23:59
 */
public final class ImagePassDtos {

    /** 禁止实例化。 */
    private ImagePassDtos() {
    }

    /**
     * 生图畅享卡商品信息。
     *
     * @param id Long 商品标识
     * @param name String 商品名称
     * @param description String 商品简介与卖点说明
     * @param priceAmount String 人民币价格文本
     * @param durationDays int 有效天数
     * @param dailyLimit int 每日生图张数上限
     * @param allowedModels List<String> 适用图片模型标识列表，为空表示全部图片模型
     * @param maxResolution String 最高适用分辨率（1K/2K/4K/8K），为空表示不限
     * @param bonusCredits BigDecimal 附赠积分数量
     * @param sortOrder int 展示排序
     * @param enabled boolean 是否上架启用
     */
    public record ImagePassProductResponse(
            Long id,
            String name,
            String description,
            String priceAmount,
            int durationDays,
            int dailyLimit,
            List<String> allowedModels,
            String maxResolution,
            @JSONField(serializeUsing = CreditAmountWriter.class) BigDecimal bonusCredits,
            int sortOrder,
            boolean enabled) {
    }

    /**
     * 生图畅享卡商品列表响应。
     *
     * @param products List<ImagePassProductResponse> 商品列表
     */
    public record ImagePassProductListResponse(List<ImagePassProductResponse> products) {
    }

    /**
     * 新增生图畅享卡商品请求。
     *
     * @param name String 商品名称
     * @param description String 商品简介
     * @param priceAmount BigDecimal 人民币价格
     * @param durationDays Integer 有效天数
     * @param dailyLimit Integer 每日张数上限
     * @param allowedModels List<String> 适用图片模型列表，为空表示全部
     * @param maxResolution String 最高分辨率，为空表示不限
     * @param bonusCredits BigDecimal 可选附赠积分
     * @param sortOrder Integer 排序值
     * @param enabled Boolean 是否启用
     */
    public record CreateImagePassProductRequest(
            @NotBlank(message = "商品名称不能为空")
            @Size(max = 100, message = "商品名称不能超过100个字符")
            String name,
            @Size(max = 500, message = "商品简介不能超过500个字符")
            String description,
            @NotNull(message = "商品金额不能为空")
            @DecimalMin(value = "0.01", message = "商品金额必须大于零")
            @Digits(integer = 10, fraction = 2, message = "商品金额最多保留两位小数")
            BigDecimal priceAmount,
            @NotNull(message = "有效天数不能为空")
            @Min(value = 1, message = "有效天数必须大于零")
            @Max(value = 3650, message = "有效天数不能超过3650天")
            Integer durationDays,
            @NotNull(message = "每日上限不能为空")
            @Min(value = 1, message = "每日上限必须大于零")
            @Max(value = 100000, message = "每日上限不能超过100000")
            Integer dailyLimit,
            List<String> allowedModels,
            String maxResolution,
            @DecimalMin(value = "0", message = "附赠积分不能小于零")
            @Digits(integer = 18, fraction = 6, message = "附赠积分最多保留六位小数")
            BigDecimal bonusCredits,
            @NotNull(message = "排序不能为空")
            @Min(value = 0, message = "排序不能小于零")
            Integer sortOrder,
            @NotNull(message = "商品启用状态不能为空")
            Boolean enabled) {
    }

    /**
     * 修改生图畅享卡商品请求。
     *
     * @param id Long 商品标识
     * @param name String 商品名称
     * @param description String 商品简介
     * @param priceAmount BigDecimal 人民币价格
     * @param durationDays Integer 有效天数
     * @param dailyLimit Integer 每日张数上限
     * @param allowedModels List<String> 适用图片模型列表，为空表示全部
     * @param maxResolution String 最高分辨率，为空表示不限
     * @param bonusCredits BigDecimal 可选附赠积分
     * @param sortOrder Integer 排序值
     * @param enabled Boolean 是否启用
     */
    public record UpdateImagePassProductRequest(
            @NotNull(message = "商品标识不能为空")
            Long id,
            @NotBlank(message = "商品名称不能为空")
            @Size(max = 100, message = "商品名称不能超过100个字符")
            String name,
            @Size(max = 500, message = "商品简介不能超过500个字符")
            String description,
            @NotNull(message = "商品金额不能为空")
            @DecimalMin(value = "0.01", message = "商品金额必须大于零")
            @Digits(integer = 10, fraction = 2, message = "商品金额最多保留两位小数")
            BigDecimal priceAmount,
            @NotNull(message = "有效天数不能为空")
            @Min(value = 1, message = "有效天数必须大于零")
            @Max(value = 3650, message = "有效天数不能超过3650天")
            Integer durationDays,
            @NotNull(message = "每日上限不能为空")
            @Min(value = 1, message = "每日上限必须大于零")
            @Max(value = 100000, message = "每日上限不能超过100000")
            Integer dailyLimit,
            List<String> allowedModels,
            String maxResolution,
            @DecimalMin(value = "0", message = "附赠积分不能小于零")
            @Digits(integer = 18, fraction = 6, message = "附赠积分最多保留六位小数")
            BigDecimal bonusCredits,
            @NotNull(message = "排序不能为空")
            @Min(value = 0, message = "排序不能小于零")
            Integer sortOrder,
            @NotNull(message = "商品启用状态不能为空")
            Boolean enabled) {
    }

    /**
     * 更新生图畅享卡商品启用状态请求。
     *
     * @param id Long 商品标识
     * @param enabled Boolean 是否启用
     */
    public record UpdateImagePassProductStatusRequest(
            @NotNull(message = "商品标识不能为空") Long id,
            @NotNull(message = "商品启用状态不能为空") Boolean enabled) {
    }

    /**
     * 创建生图畅享卡购买订单请求。
     *
     * @param productId Long 生图畅享卡商品标识
     * @param paymentMethod String 支付方式
     */
    public record CreateImagePassOrderRequest(
            @NotNull(message = "商品标识不能为空") Long productId,
            @NotBlank(message = "支付方式不能为空") String paymentMethod) {
    }

    /**
     * 当前用户的生图畅享卡生效状态。
     *
     * @param hasActivePass boolean 当前是否有生效中的畅享卡
     * @param passId Long 权益卡标识
     * @param productId Long 商品标识
     * @param productName String 商品名称
     * @param dailyLimit int 每日张数上限
     * @param usedToday int 今日已用张数
     * @param remainingToday int 今日剩余张数
     * @param allowedModels List<String> 适用模型列表，为空表示全部
     * @param maxResolution String 最高分辨率，为空表示不限
     * @param startsAt OffsetDateTime 生效开始时间
     * @param expiresAt OffsetDateTime 到期时间
     * @param source String 发放来源
     * @param usageDate LocalDate 统计自然日（北京时间）
     */
    public record UserImagePassStatusResponse(
            boolean hasActivePass,
            Long passId,
            Long productId,
            String productName,
            int dailyLimit,
            int usedToday,
            int remainingToday,
            List<String> allowedModels,
            String maxResolution,
            OffsetDateTime startsAt,
            OffsetDateTime expiresAt,
            String source,
            LocalDate usageDate) {

        /** 返回无有效畅享卡的空状态。 */
        public static UserImagePassStatusResponse empty(LocalDate usageDate) {
            return new UserImagePassStatusResponse(
                    false, null, null, null, 0, 0, 0, List.of(), null, null, null, null, usageDate);
        }
    }

    /**
     * 管理员查看的用户生图畅享卡权益项。
     *
     * @param passId Long 权益卡标识
     * @param userId Long 用户标识
     * @param username String 用户名
     * @param nickname String 昵称（含备注）
     * @param email String 邮箱
     * @param productId Long 商品标识
     * @param productName String 商品名称
     * @param dailyLimit int 每日张数上限
     * @param usedToday int 今日已用张数
     * @param allowedModels List<String> 适用模型列表
     * @param maxResolution String 最高分辨率
     * @param status String 状态
     * @param startsAt OffsetDateTime 开始时间
     * @param expiresAt OffsetDateTime 到期时间
     * @param source String 发放来源
     * @param lastOrderNo String 最近关联订单号
     * @param remark String 备注
     * @param createdAt OffsetDateTime 创建时间
     */
    public record AdminUserImagePassItem(
            Long passId,
            Long userId,
            String username,
            String nickname,
            String email,
            Long productId,
            String productName,
            int dailyLimit,
            int usedToday,
            List<String> allowedModels,
            String maxResolution,
            String status,
            OffsetDateTime startsAt,
            OffsetDateTime expiresAt,
            String source,
            String lastOrderNo,
            String remark,
            OffsetDateTime createdAt) {
    }

    /**
     * 管理员查看用户生图畅享卡分页列表响应。
     *
     * @param items List<AdminUserImagePassItem> 权益记录列表
     * @param total long 总条数
     */
    public record AdminUserImagePassListResponse(List<AdminUserImagePassItem> items, long total) {
    }

    /**
     * 管理员手动发放生图畅享卡请求。
     *
     * @param userId Long 目标用户标识
     * @param productId Long 生图畅享卡商品标识
     * @param durationDays Integer 有效天数，为空时采用商品默认天数
     * @param remark String 备注说明
     */
    public record AdminGrantImagePassRequest(
            @NotNull(message = "用户标识不能为空") Long userId,
            @NotNull(message = "商品标识不能为空") Long productId,
            @Min(value = 1, message = "有效天数必须大于零")
            @Max(value = 3650, message = "有效天数不能超过3650天")
            Integer durationDays,
            @Size(max = 500, message = "备注不能超过500个字符") String remark) {
    }

    /**
     * 管理员为生效中的生图畅享卡续期请求。
     *
     * @param passId Long 权益卡标识
     * @param extraDays Integer 增加天数
     * @param remark String 备注说明
     */
    public record AdminExtendImagePassRequest(
            @NotNull(message = "权益卡标识不能为空") Long passId,
            @NotNull(message = "续期天数不能为空")
            @Min(value = 1, message = "续期天数必须大于零")
            @Max(value = 3650, message = "续期天数不能超过3650天")
            Integer extraDays,
            @Size(max = 500, message = "备注不能超过500个字符") String remark) {
    }

    /**
     * 管理员撤销用户生图畅享卡请求。
     *
     * @param passId Long 权益卡标识
     * @param remark String 撤销备注
     */
    public record AdminRevokeImagePassRequest(
            @NotNull(message = "权益卡标识不能为空") Long passId,
            @Size(max = 500, message = "备注不能超过500个字符") String remark) {
    }
}
