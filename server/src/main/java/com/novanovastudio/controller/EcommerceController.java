package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.AiTaskDtos.AiGenerationTaskResponse;
import com.novanovastudio.dto.EcommerceDtos.*;
import com.novanovastudio.service.EcommerceService;
import jakarta.validation.Valid;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Mono;

/**
 * 电商工具箱接口。
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-14 10:00
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/ecommerce")
public class EcommerceController {
    private final EcommerceService service;

    /**
     * 获取图片工具。
     * @param toolKey 工具标识
     * @param admin 是否读取管理配置
     * @return 工具详情
     */
    @GetMapping("/getTool")
    public Mono<ApiResponse<Tool>> getTool(@RequestParam String toolKey, @RequestParam(defaultValue = "false") boolean admin) {
        return service.tool(toolKey, admin).map(ApiResponse::ok);
    }

    /**
     * 发布工具配置。
     * @param tool 管理配置
     * @return 新版本号
     */
    @PostMapping("/saveTool")
    public Mono<ApiResponse<Long>> saveTool(@RequestBody @Valid Tool tool) {
        return service.publish(tool).map(ApiResponse::ok);
    }

    /**
     * 估算图片费用。
     * @param input 图片输入
     * @return 预计积分
     */
    @PostMapping("/quoteRun")
    public Mono<ApiResponse<BigDecimal>> quoteRun(@RequestBody @Valid Input input) {
        return service.quote(input).map(ApiResponse::ok);
    }

    /**
     * 提交图片任务。
     * @param submission 已确认的生成请求
     * @return 任务详情
     */
    @PostMapping("/createRun")
    public Mono<ApiResponse<AiGenerationTaskResponse>> createRun(@RequestBody @Valid Submission submission) {
        return service.create(submission).map(ApiResponse::ok);
    }

    /**
     * 分页列出当前用户的作品。
     * @param toolKey 工具标识
     * @param status 作品状态
     * @param page 页码，从一开始
     * @return 分页作品与统计
     */
    @GetMapping("/listRuns")
    public Mono<ApiResponse<Works<Run>>> listRuns(
            @RequestParam(defaultValue = "") String toolKey,
            @RequestParam(defaultValue = "") String status, @RequestParam(defaultValue = "1") int page) {
        return service.history(toolKey, status, page).map(ApiResponse::ok);
    }

    /**
     * 获取本人商品。
     * @return 当前空间的商品列表
     */
    @GetMapping("/listProducts")
    public Mono<ApiResponse<List<Product>>> listProducts() {
        return service.products().map(ApiResponse::ok);
    }

    /**
     * 创建或修改商品。
     * @param product 商品资料
     * @return 已保存的商品
     */
    @PostMapping("/saveProduct")
    public Mono<ApiResponse<Product>> saveProduct(@RequestBody @Valid Product product) {
        return service.saveProduct(product).map(ApiResponse::ok);
    }

    /**
     * 删除个人保存的商品。
     * @param request 商品及版本
     * @return 删除行数
     */
    @PostMapping("/deleteProduct")
    public Mono<ApiResponse<Long>> deleteProduct(@RequestBody @Valid DeleteProduct request) {
        return service.deleteProduct(request).map(ApiResponse::ok);
    }

    /**
     * 列出本人在当前空间保存的海报。
     * @return 草稿摘要列表
     */
    @GetMapping("/listPosterDrafts")
    public Mono<ApiResponse<List<PosterSummary>>> listPosterDrafts() {
        return service.posterDrafts().map(ApiResponse::ok);
    }

    /**
     * 恢复可编辑的海报。
     * @param draftId 草稿标识
     * @return 完整海报草稿
     */
    @GetMapping("/getPosterDraft")
    public Mono<ApiResponse<PosterDraft>> getPosterDraft(@RequestParam UUID draftId) {
        return service.posterDraft(draftId).map(ApiResponse::ok);
    }

    /**
     * 保存分层海报。
     * @param draft 海报草稿
     * @return 保存后的草稿标识和版本
     */
    @PostMapping("/savePosterDraft")
    public Mono<ApiResponse<PosterSummary>> savePosterDraft(@RequestBody @Valid PosterDraft draft) {
        return service.savePosterDraft(draft).map(ApiResponse::ok);
    }

    /**
     * 删除指定版本的个人草稿。
     * @param request 草稿标识及版本
     * @return 删除行数
     */
    @PostMapping("/deletePosterDraft")
    public Mono<ApiResponse<Long>> deletePosterDraft(@RequestBody @Valid DeletePosterDraft request) {
        return service.deletePosterDraft(request).map(ApiResponse::ok);
    }
}
