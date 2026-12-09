package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.CreditCardDtos;
import com.novanovastudio.dto.CreditDtos;
import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.security.RequireRole;
import com.novanovastudio.service.CreditCardService;
import com.novanovastudio.service.CreditPurchaseService;
import com.novanovastudio.service.CreditService;
import jakarta.validation.Valid;
import java.time.LocalDate;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 管理员积分消耗查询接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-19 15:20
 */
@RestController
@RequestMapping("/api/v1/admin/credit")
@RequiredArgsConstructor
@RequireRole("admin")
public class AdminCreditController {

    /** 积分服务 */
    private final CreditService creditService;

    /** 卡密管理服务 */
    private final CreditCardService creditCardService;

    /** 积分购买订单服务 */
    private final CreditPurchaseService creditPurchaseService;

    /** 管理员校验 */
    private final AdminGuard adminGuard;

    /**
     * 查询管理员可见的积分消耗概览。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param generationType String 图片或视频任务类型，可为空
     * @param trendUnit String 按日或按月聚合单位
     * @return Mono<ApiResponse<CreditOverviewResponse>> 积分消耗概览
     */
    @GetMapping("/getCreditOverview")
    public Mono<ApiResponse<CreditDtos.CreditOverviewResponse>> getCreditOverview(
            @RequestParam(required = false) Long userId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate,
            @RequestParam(required = false) String generationType,
            @RequestParam String trendUnit) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> creditService.getAdminCreditOverview(userId, startDate, endDate, generationType, trendUnit)))
                .map(ApiResponse::ok);
    }

    /**
     * 分页查询管理员可见的积分明细（含消耗、充值与签到等全部变动）。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param direction String 变动方向：all 全部 / add 增加 / spend 消耗，可为空默认全部
     * @param source String 来源筛选：image/video/task_refund/card_redeem/admin_adjustment/initial_grant/invitation_reward/daily_check_in/credit_expired/storage_purchase/storage_charge/credit_purchase，可为空
     * @param keyword String 用户名、昵称或邮箱搜索词，可为空
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<ApiResponse<AdminCreditTransactionListResponse>> 积分明细
     */
    @GetMapping("/listCreditTransactions")
    public Mono<ApiResponse<CreditDtos.AdminCreditTransactionListResponse>> listCreditTransactions(
            @RequestParam(required = false) Long userId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate,
            @RequestParam(required = false) String direction,
            @RequestParam(required = false) String source,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) Boolean excludeToken,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> creditService.listAdminCreditTransactions(userId, startDate, endDate, direction, source, keyword, Boolean.TRUE.equals(excludeToken), page, pageSize)))
                .map(ApiResponse::ok);
    }

    /**
     * 查询管理员可见的收入概览。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @return Mono<ApiResponse<RevenueOverviewResponse>> 收入概览
     */
    @GetMapping("/getRevenueOverview")
    public Mono<ApiResponse<CreditDtos.RevenueOverviewResponse>> getRevenueOverview(
            @RequestParam(required = false) Long userId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> creditPurchaseService.getAdminRevenueOverview(userId, startDate, endDate)))
                .map(ApiResponse::ok);
    }

    /**
     * 分页查询管理员可见的收入明细。
     *
     * @param userId Long 用户ID，可为空表示全部用户
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<ApiResponse<AdminRevenueRecordListResponse>> 收入明细
     */
    @GetMapping("/listRevenueRecords")
    public Mono<ApiResponse<CreditDtos.AdminRevenueRecordListResponse>> listRevenueRecords(
            @RequestParam(required = false) Long userId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> creditPurchaseService.listAdminRevenueRecords(userId, startDate, endDate, page, pageSize)))
                .map(ApiResponse::ok);
    }

    /**
     * 分页查询管理员可见的全站图片与视频任务记录。
     *
     * @param startDate LocalDate 筛选起始日期
     * @param endDate LocalDate 筛选结束日期
     * @param taskType String 任务类型筛选：image/video，可为空表示全部
     * @param keyword String 提示词或模型搜索词，可为空
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<ApiResponse<AdminTaskRecordListResponse>> 任务记录
     */
    @GetMapping("/listTaskRecords")
    public Mono<ApiResponse<CreditDtos.AdminTaskRecordListResponse>> listTaskRecords(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate startDate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate,
            @RequestParam(required = false) String taskType,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> creditService.listAdminTaskRecords(startDate, endDate, taskType, keyword, page, pageSize)))
                .map(ApiResponse::ok);
    }

    /**
     * 批量生成积分卡密。
     *
     * @param request GenerateCreditCardsRequest 生成参数
     * @return Mono<ApiResponse<GenerateCreditCardsResponse>> 生成结果
     */
    @PostMapping("/generateCreditCards")
    public Mono<ApiResponse<CreditCardDtos.GenerateCreditCardsResponse>> generateCreditCards(@Valid @RequestBody CreditCardDtos.GenerateCreditCardsRequest request) {
        return adminGuard.requireAdmin().then(Mono.defer(() -> creditCardService.generateCreditCards(request))).map(ApiResponse::ok);
    }

    /**
     * 分页查询卡密生成批次。
     *
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<ApiResponse<CreditCardBatchListResponse>> 批次列表
     */
    @GetMapping("/listCreditCardBatches")
    public Mono<ApiResponse<CreditCardDtos.CreditCardBatchListResponse>> listCreditCardBatches(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return adminGuard.requireAdmin().then(Mono.defer(() -> creditCardService.listCreditCardBatches(page, pageSize))).map(ApiResponse::ok);
    }

    /**
     * 分页查询卡密库存及兑换详情。
     *
     * @param batchId Long 批次ID
     * @param status String 卡密状态
     * @param cardCode String 卡密完整值或末四位
     * @param redeemedUserKeyword String 兑换用户关键词
     * @param includeCode boolean 是否返回卡密明文
     * @param page int 页码
     * @param pageSize int 每页数量
     * @return Mono<ApiResponse<CreditCardListResponse>> 卡密列表
     */
    @GetMapping("/listCreditCards")
    public Mono<ApiResponse<CreditCardDtos.CreditCardListResponse>> listCreditCards(
            @RequestParam(required = false) Long batchId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String cardCode,
            @RequestParam(required = false) String redeemedUserKeyword,
            @RequestParam(defaultValue = "false") boolean includeCode,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> creditCardService.listCreditCards(batchId, status, cardCode, redeemedUserKeyword, includeCode, page, pageSize)))
                .map(ApiResponse::ok);
    }
}
