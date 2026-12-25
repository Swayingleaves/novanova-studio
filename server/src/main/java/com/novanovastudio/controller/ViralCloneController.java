package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ViralCloneBlueprintDtos.*;
import com.novanovastudio.dto.ViralCloneDtos.CancelJobRequest;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.CompleteCompositionRequest;
import com.novanovastudio.dto.ViralCloneDtos.ConfirmFramesRequest;
import com.novanovastudio.dto.ViralCloneDtos.ConfirmScriptRequest;
import com.novanovastudio.dto.ViralCloneDtos.CreateJobRequest;
import com.novanovastudio.dto.ViralCloneDtos.DeletePersona;
import com.novanovastudio.dto.ViralCloneDtos.JobDetail;
import com.novanovastudio.dto.ViralCloneDtos.JobPage;
import com.novanovastudio.dto.ViralCloneDtos.Persona;
import com.novanovastudio.dto.ViralCloneDtos.QuoteResponse;
import com.novanovastudio.dto.ViralCloneDtos.RegenerateShotFrameRequest;
import com.novanovastudio.dto.ViralCloneDtos.RegenerateShotVideoRequest;
import com.novanovastudio.dto.ViralCloneDtos.RetryFailedShotsRequest;
import com.novanovastudio.dto.ViralCloneDtos.RetryStageRequest;
import com.novanovastudio.dto.ViralCloneDtos.Tool;
import com.novanovastudio.dto.ViralCloneDtos.UpdateCompositionSpecRequest;
import com.novanovastudio.service.ViralCloneBlueprintService;
import com.novanovastudio.service.ViralCloneService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻工作台与管理配置接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:50:00
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/viralClone")
public class ViralCloneController {

    private final ViralCloneService service;
    private final ViralCloneBlueprintService blueprintService;

    /**
     * 获取爆款复刻模式配置。
     *
     * @param toolKey String 模式标识
     * @param admin   boolean 是否读取管理员完整配置
     * @return Mono<ApiResponse<Tool>> 模式配置
     */
    @GetMapping("/getTool")
    public Mono<ApiResponse<Tool>> getTool(@RequestParam String toolKey,
                                           @RequestParam(defaultValue = "false") boolean admin) {
        return service.getTool(toolKey, admin).map(ApiResponse::ok);
    }

    /**
     * 平台管理员发布爆款复刻模式配置。
     *
     * @param tool Tool 模式配置
     * @return Mono<ApiResponse<Long>> 发布后的版本号
     */
    @PostMapping("/saveTool")
    public Mono<ApiResponse<Long>> saveTool(@RequestBody @Valid Tool tool) {
        return service.saveTool(tool).map(ApiResponse::ok);
    }

    /**
     * 获取当前空间内用户的角色档案列表。
     *
     * @return Mono<ApiResponse<List<Persona>>> 角色档案列表
     */
    @GetMapping("/listPersonas")
    public Mono<ApiResponse<List<Persona>>> listPersonas() {
        return service.listPersonas().map(ApiResponse::ok);
    }

    /**
     * 新建或修改当前用户的爆款复刻角色档案。
     *
     * @param persona Persona 角色档案
     * @return Mono<ApiResponse<Persona>> 保存后的角色档案
     */
    @PostMapping("/savePersona")
    public Mono<ApiResponse<Persona>> savePersona(@RequestBody @Valid Persona persona) {
        return service.savePersona(persona).map(ApiResponse::ok);
    }

    /**
     * 删除指定版本的爆款复刻角色档案。
     *
     * @param request DeletePersona 删除请求
     * @return Mono<ApiResponse<Long>> 删除行数
     */
    @PostMapping("/deletePersona")
    public Mono<ApiResponse<Long>> deletePersona(@RequestBody @Valid DeletePersona request) {
        return service.deletePersona(request).map(ApiResponse::ok);
    }

    /**
     * 估算爆款复刻任务各阶段参考积分。
     *
     * @param input CloneInput 用户配置输入
     * @return Mono<ApiResponse<QuoteResponse>> 分项参考报价
     */
    @PostMapping("/quoteJob")
    public Mono<ApiResponse<QuoteResponse>> quoteJob(@RequestBody @Valid CloneInput input) {
        return service.quoteJob(input).map(ApiResponse::ok);
    }

    /**
     * 创建并启动爆款复刻工作流任务。
     *
     * @param request CreateJobRequest 建单请求
     * @return Mono<ApiResponse<JobDetail>> 任务详情
     */
    @PostMapping("/createJob")
    public Mono<ApiResponse<JobDetail>> createJob(@RequestBody @Valid CreateJobRequest request) {
        return service.createJob(request).map(ApiResponse::ok);
    }

    /**
     * 分页列出当前用户的爆款复刻作品。
     *
     * @param toolKey String 指定模式（空串查全部）
     * @param status  String 状态筛选
     * @param page    int 页码（从 1 开始）
     * @return Mono<ApiResponse<JobPage>> 分页作品列表
     */
    @GetMapping("/listJobs")
    public Mono<ApiResponse<JobPage>> listJobs(
            @RequestParam(defaultValue = "") String toolKey,
            @RequestParam(defaultValue = "") String status,
            @RequestParam(defaultValue = "1") int page) {
        return service.listJobs(toolKey, status, page).map(ApiResponse::ok);
    }

    /**
     * 查询单个爆款复刻任务完整详情及各阶段产物地址。
     *
     * @param jobId String 任务标识
     * @return Mono<ApiResponse<JobDetail>> 任务详情
     */
    @GetMapping("/getJob")
    public Mono<ApiResponse<JobDetail>> getJob(@RequestParam String jobId) {
        return service.getJob(jobId).map(ApiResponse::ok);
    }

    /**
     * 确认分镜脚本与提示词，继续执行首帧实景图生成。
     *
     * @param request ConfirmScriptRequest 脚本确认请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/confirmScript")
    public Mono<ApiResponse<JobDetail>> confirmScript(@RequestBody @Valid ConfirmScriptRequest request) {
        return service.confirmScript(request).map(ApiResponse::ok);
    }

    /**
     * 重抽指定镜头的首帧实景图。
     *
     * @param request RegenerateShotFrameRequest 重抽请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/regenerateShotFrame")
    public Mono<ApiResponse<JobDetail>> regenerateShotFrame(@RequestBody @Valid RegenerateShotFrameRequest request) {
        return service.regenerateShotFrame(request).map(ApiResponse::ok);
    }

    /**
     * 确认首帧实景图，继续执行视频生成与合片。
     *
     * @param request ConfirmFramesRequest 首帧确认请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/confirmFrames")
    public Mono<ApiResponse<JobDetail>> confirmFrames(@RequestBody @Valid ConfirmFramesRequest request) {
        return service.confirmFrames(request).map(ApiResponse::ok);
    }

    /**
     * 重生成指定镜头的视频并触发重新合片。
     *
     * @param request RegenerateShotVideoRequest 单镜重生成请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/regenerateShotVideo")
    public Mono<ApiResponse<JobDetail>> regenerateShotVideo(@RequestBody @Valid RegenerateShotVideoRequest request) {
        return service.regenerateShotVideo(request).map(ApiResponse::ok);
    }

    /**
     * 浏览器端完成合片后回传成片与封面。
     *
     * @param request CompleteCompositionRequest 合片完成回传请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/completeComposition")
    public Mono<ApiResponse<JobDetail>> completeComposition(@RequestBody @Valid CompleteCompositionRequest request) {
        return service.completeComposition(request).map(ApiResponse::ok);
    }

    /**
     * 按阶段重试爆款复刻任务（analyze / frame / video）。
     *
     * @param request RetryStageRequest 重试阶段请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/retryStage")
    public Mono<ApiResponse<JobDetail>> retryStage(@RequestBody @Valid RetryStageRequest request) {
        return service.retryStage(request).map(ApiResponse::ok);
    }

    /**
     * 仅续跑失败或缺失的分镜，保留已成功产物避免重复扣费。
     *
     * @param request RetryFailedShotsRequest 续跑请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/retryFailedShots")
    public Mono<ApiResponse<JobDetail>> retryFailedShots(@RequestBody @Valid RetryFailedShotsRequest request) {
        return service.retryFailedShots(request).map(ApiResponse::ok);
    }

    /**
     * 更新全片包装配置与单镜字幕/角标（0 积分触发前端重新合片）。
     *
     * @param request UpdateCompositionSpecRequest 包装更新请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/updateCompositionSpec")
    public Mono<ApiResponse<JobDetail>> updateCompositionSpec(@RequestBody @Valid UpdateCompositionSpecRequest request) {
        return service.updateCompositionSpec(request).map(ApiResponse::ok);
    }

    /**
     * 从已拆解任务沉淀爆款蓝图。
     *
     * @param request CreateBlueprintFromJobRequest 创建蓝图请求
     * @return Mono<ApiResponse<BlueprintView>> 蓝图详情
     */
    @PostMapping("/createBlueprintFromJob")
    public Mono<ApiResponse<BlueprintView>> createBlueprintFromJob(@RequestBody @Valid CreateBlueprintFromJobRequest request) {
        return blueprintService.createBlueprintFromJob(request).map(ApiResponse::ok);
    }

    /**
     * 列出当前用户可访问的爆款蓝图（官方广场 + 本团队 + 个人私有）。
     *
     * @param scope    String 范围筛选
     * @param category String 分类筛选
     * @return Mono<ApiResponse<List<BlueprintView>>> 蓝图列表
     */
    @GetMapping("/listBlueprints")
    public Mono<ApiResponse<List<BlueprintView>>> listBlueprints(
            @RequestParam(defaultValue = "") String scope,
            @RequestParam(defaultValue = "") String category) {
        return blueprintService.listBlueprints(scope, category).map(ApiResponse::ok);
    }

    /**
     * 查询单个爆款蓝图详情。
     *
     * @param blueprintId UUID 蓝图标识
     * @return Mono<ApiResponse<BlueprintView>> 蓝图详情
     */
    @GetMapping("/getBlueprint")
    public Mono<ApiResponse<BlueprintView>> getBlueprint(@RequestParam UUID blueprintId) {
        return blueprintService.getBlueprint(blueprintId).map(ApiResponse::ok);
    }

    /**
     * 软删除指定爆款蓝图。
     *
     * @param request DeleteBlueprintRequest 删除请求
     * @return Mono<ApiResponse<Long>> 删除行数
     */
    @PostMapping("/deleteBlueprint")
    public Mono<ApiResponse<Long>> deleteBlueprint(@RequestBody @Valid DeleteBlueprintRequest request) {
        return blueprintService.deleteBlueprint(request).map(ApiResponse::ok);
    }

    /**
     * 提交批量变体前估算积分并校验余额。
     *
     * @param request QuoteBatchRequest 批量报价请求
     * @return Mono<ApiResponse<BatchQuoteResponse>> 报价与余额校验结果
     */
    @PostMapping("/quoteBatchFromBlueprint")
    public Mono<ApiResponse<BatchQuoteResponse>> quoteBatchFromBlueprint(@RequestBody @Valid QuoteBatchRequest request) {
        return blueprintService.quoteBatchFromBlueprint(request).map(ApiResponse::ok);
    }

    /**
     * 基于蓝图一键批量派生变体任务。
     *
     * @param request CreateBatchFromBlueprintRequest 批量建单请求
     * @return Mono<ApiResponse<BatchView>> 批次详情
     */
    @PostMapping("/createBatchFromBlueprint")
    public Mono<ApiResponse<BatchView>> createBatchFromBlueprint(@RequestBody @Valid CreateBatchFromBlueprintRequest request) {
        return blueprintService.createBatchFromBlueprint(request).map(ApiResponse::ok);
    }

    /**
     * 列出当前用户的批量变体批次列表。
     *
     * @return Mono<ApiResponse<List<BatchView>>> 批次列表
     */
    @GetMapping("/listBatches")
    public Mono<ApiResponse<List<BatchView>>> listBatches() {
        return blueprintService.listBatches().map(ApiResponse::ok);
    }

    /**
     * 查询单个批量变体批次详情。
     *
     * @param batchId UUID 批次标识
     * @return Mono<ApiResponse<BatchView>> 批次详情
     */
    @GetMapping("/getBatch")
    public Mono<ApiResponse<BatchView>> getBatch(@RequestParam UUID batchId) {
        return blueprintService.getBatch(batchId).map(ApiResponse::ok);
    }

    /**
     * 一键重试批次内全部失败变体。
     *
     * @param request BatchIdRequest 批次标识请求
     * @return Mono<ApiResponse<BatchView>> 批次详情
     */
    @PostMapping("/retryFailedBatchVariants")
    public Mono<ApiResponse<BatchView>> retryFailedBatchVariants(@RequestBody @Valid BatchIdRequest request) {
        return blueprintService.retryFailedBatchVariants(request).map(ApiResponse::ok);
    }

    /**
     * 一键停止批次内全部未完成变体。
     *
     * @param request BatchIdRequest 批次标识请求
     * @return Mono<ApiResponse<BatchView>> 批次详情
     */
    @PostMapping("/cancelBatch")
    public Mono<ApiResponse<BatchView>> cancelBatch(@RequestBody @Valid BatchIdRequest request) {
        return blueprintService.cancelBatch(request).map(ApiResponse::ok);
    }

    /**
     * 取消进行中或待确认的爆款复刻任务。
     *
     * @param request CancelJobRequest 取消请求
     * @return Mono<ApiResponse<JobDetail>> 更新后的任务详情
     */
    @PostMapping("/cancelJob")
    public Mono<ApiResponse<JobDetail>> cancelJob(@RequestBody @Valid CancelJobRequest request) {
        return service.cancelJob(request).map(ApiResponse::ok);
    }
}
