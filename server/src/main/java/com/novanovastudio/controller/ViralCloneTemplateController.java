package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ViralCloneDtos.JobDetail;
import com.novanovastudio.dto.ViralCloneTemplateDtos.*;
import com.novanovastudio.service.ViralCloneTemplateService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻官方「复刻模板」广场与平台管理接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-01 23:28:00
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/viralClone")
public class ViralCloneTemplateController {

    private final ViralCloneTemplateService service;

    /**
     * 分页查询已上架的官方复刻模板（公开视图，不含内部提示词）。
     *
     * @param keyword  String 搜索关键词
     * @param category String 分类筛选
     * @param sort     String 排序方式（recommended / hot / latest）
     * @param page     int 页码（从 1 开始）
     * @param pageSize int 每页数量（1~60）
     * @return Mono<ApiResponse<PublicTemplatePage>> 模板广场分页响应
     */
    @GetMapping("/listTemplates")
    public Mono<ApiResponse<PublicTemplatePage>> listTemplates(
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String category,
            @RequestParam(defaultValue = "recommended") String sort,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "24") int pageSize) {
        return service.listTemplates(keyword, category, sort, page, pageSize).map(ApiResponse::ok);
    }

    /**
     * 提交前按模板及管理员默认/覆写模型估算积分并校验可用余额。
     *
     * @param request QuoteTemplateJobRequest 报价请求
     * @return Mono<ApiResponse<TemplateJobQuoteResponse>> 报价与余额结果
     */
    @PostMapping("/quoteTemplateJob")
    public Mono<ApiResponse<TemplateJobQuoteResponse>> quoteTemplateJob(
            @RequestBody @Valid QuoteTemplateJobRequest request) {
        return service.quoteTemplateJob(request).map(ApiResponse::ok);
    }

    /**
     * 基于官方复刻模板与用户人物图一键创建复刻任务（幂等防重）。
     *
     * @param request CreateTemplateJobRequest 建单请求
     * @return Mono<ApiResponse<JobDetail>> 任务详情（不含隐藏提示词）
     */
    @PostMapping("/createTemplateJob")
    public Mono<ApiResponse<JobDetail>> createTemplateJob(
            @RequestBody @Valid CreateTemplateJobRequest request) {
        return service.createTemplateJob(request).map(ApiResponse::ok);
    }

    /**
     * 读取「复刻模板」全局默认模型与策略配置（仅平台管理员）。
     *
     * @return Mono<ApiResponse<TemplateGlobalSettings>> 全局默认配置
     */
    @GetMapping("/getTemplateSettings")
    public Mono<ApiResponse<TemplateGlobalSettings>> getTemplateSettings() {
        return service.getTemplateSettings().map(ApiResponse::ok);
    }

    /**
     * 保存「复刻模板」全局默认模型与策略配置（仅平台管理员）。
     *
     * @param request TemplateGlobalSettings 新配置
     * @return Mono<ApiResponse<Long>> 更新后的乐观锁版本号
     */
    @PostMapping("/saveTemplateSettings")
    public Mono<ApiResponse<Long>> saveTemplateSettings(
            @RequestBody @Valid TemplateGlobalSettings request) {
        return service.saveTemplateSettings(request).map(ApiResponse::ok);
    }

    /**
     * 管理端分页查询全部未软删模板（仅平台管理员）。
     *
     * @param keyword   String 搜索关键词
     * @param category  String 分类筛选
     * @param status    String 状态筛选
     * @param cloneMode String 执行模式筛选
     * @param page      int 页码
     * @param pageSize  int 每页条数
     * @return Mono<ApiResponse<AdminTemplatePage>> 管理端模板分页响应
     */
    @GetMapping("/adminListTemplates")
    public Mono<ApiResponse<AdminTemplatePage>> adminListTemplates(
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String category,
            @RequestParam(defaultValue = "") String status,
            @RequestParam(defaultValue = "") String cloneMode,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return service.adminListTemplates(keyword, category, status, cloneMode, page, pageSize).map(ApiResponse::ok);
    }

    /**
     * 新建或编辑官方复刻模板（仅平台管理员）。
     *
     * @param request SaveTemplateRequest 保存请求
     * @return Mono<ApiResponse<AdminTemplateItem>> 保存后的模板详情
     */
    @PostMapping("/saveTemplate")
    public Mono<ApiResponse<AdminTemplateItem>> saveTemplate(
            @RequestBody @Valid SaveTemplateRequest request) {
        return service.saveTemplate(request).map(ApiResponse::ok);
    }

    /**
     * 批量上架、下架、修改分类或软删除模板（仅平台管理员）。
     *
     * @param request BatchUpdateTemplatesRequest 批量操作请求
     * @return Mono<ApiResponse<Long>> 受影响行数
     */
    @PostMapping("/batchUpdateTemplates")
    public Mono<ApiResponse<Long>> batchUpdateTemplates(
            @RequestBody @Valid BatchUpdateTemplatesRequest request) {
        return service.batchUpdateTemplates(request).map(ApiResponse::ok);
    }

    /**
     * 复制现有模板为新草稿模板（仅平台管理员）。
     *
     * @param request CopyTemplateRequest 复制请求
     * @return Mono<ApiResponse<AdminTemplateItem>> 新建的草稿模板
     */
    @PostMapping("/copyTemplate")
    public Mono<ApiResponse<AdminTemplateItem>> copyTemplate(
            @RequestBody @Valid CopyTemplateRequest request) {
        return service.copyTemplate(request).map(ApiResponse::ok);
    }
}
