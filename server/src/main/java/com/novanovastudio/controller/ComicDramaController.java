package com.novanovastudio.controller;

import com.novanovastudio.logging.HeaderLogSanitizer;
import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.VideoCompositionDtos;
import com.novanovastudio.service.ComicDramaAgentService;
import com.novanovastudio.service.ComicDramaOperationService;
import com.novanovastudio.service.ComicDramaPipelineService;
import com.novanovastudio.service.ComicDramaService;
import com.novanovastudio.service.ComicDramaTimelineSyncService;
import com.novanovastudio.service.VideoCompositionTaskService;
import com.novanovastudio.service.PersistenceService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 漫剧生产项目、视觉资产、镜头、媒体、声音与画布接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-21 13:00
 */
@Slf4j
@RestController
@RequestMapping("/api/v1/comicDrama")
@RequiredArgsConstructor
public class ComicDramaController {

    /** 漫剧生产业务服务。 */
    private final ComicDramaService service;

    /** 视频合成任务服务。 */
    private final VideoCompositionTaskService videoCompositionTaskService;

    /** 媒体流服务。 */
    private final PersistenceService persistenceService;

    /** 漫剧制片助手Agent服务。 */
    private final ComicDramaAgentService agentService;

    /** 漫剧异步耗时操作服务。 */
    private final ComicDramaOperationService operationService;

    /** 漫剧单集一键出集流水线服务。 */
    private final ComicDramaPipelineService pipelineService;

    /** 时间轴字幕与花字自动同步服务。 */
    private final ComicDramaTimelineSyncService timelineSyncService;

    /**
     * 创建分镜成片导出任务。
     * @param request 项目与分集选择
     * @param httpRequest 当前HTTP请求
     * @return 已创建的任务
     */
    @PostMapping("/exportVideo")
    public Mono<ApiResponse<VideoCompositionDtos.VideoCompositionTaskResponse>> exportVideo(
            @Valid @RequestBody VideoCompositionDtos.ExportStoryboardVideoRequest request, ServerHttpRequest httpRequest) {
        return execute("导出分镜视频", httpRequest, request, videoCompositionTaskService.exportStoryboardVideo(request));
    }

    /**
     * 接收浏览器端合成完成的分镜成片并回写导出任务。
     * @param request 导出结果回传请求
     * @param httpRequest 当前HTTP请求
     * @return 更新后的导出任务
     */
    @PostMapping("/completeExportVideo")
    public Mono<ApiResponse<VideoCompositionDtos.VideoCompositionTaskResponse>> completeExportVideo(
            @Valid @RequestBody VideoCompositionDtos.CompleteStoryboardExportRequest request, ServerHttpRequest httpRequest) {
        return execute("回传分镜导出结果", httpRequest, request, videoCompositionTaskService.completeStoryboardExport(request));
    }

    /**
     * 直接保存浏览器端本地合成并预览确认后上传的分镜成片。
     * @param request 已上传成片元数据保存请求
     * @param httpRequest 当前HTTP请求
     * @return 已保存的成片任务记录
     */
    @PostMapping("/saveExportVideo")
    public Mono<ApiResponse<VideoCompositionDtos.VideoCompositionTaskResponse>> saveExportVideo(
            @Valid @RequestBody VideoCompositionDtos.SaveStoryboardExportRequest request, ServerHttpRequest httpRequest) {
        return execute("保存分镜成片", httpRequest, request, videoCompositionTaskService.saveStoryboardExport(request));
    }

    /**
     * 查询项目或指定分集最近一次已保存的成片导出记录。
     * @param request 项目与可选分集标识
     * @param httpRequest 当前HTTP请求
     * @return 最近的已保存成片记录
     */
    @PostMapping("/getLatestExportVideoTask")
    public Mono<ApiResponse<VideoCompositionDtos.LatestStoryboardExportResponse>> getLatestExportVideoTask(
            @Valid @RequestBody VideoCompositionDtos.LatestStoryboardExportRequest request, ServerHttpRequest httpRequest) {
        return execute("查询最近分镜导出任务", httpRequest, request,
                videoCompositionTaskService.getLatestStoryboardExport(request.projectId(), request.episodeId())
                        .map(VideoCompositionDtos.LatestStoryboardExportResponse::new)
                        .defaultIfEmpty(new VideoCompositionDtos.LatestStoryboardExportResponse(null)));
    }

    /**
     * 流式下载已完成的分镜成片。
     * @param request 导出任务标识
     * @param httpRequest 当前HTTP请求
     * @return MP4数据流响应
     */
    @PostMapping("/downloadExportVideo")
    public Mono<ResponseEntity<Flux<DataBuffer>>> downloadExportVideo(
            @Valid @RequestBody VideoCompositionDtos.VideoCompositionTaskIdRequest request, ServerHttpRequest httpRequest) {
        log.info("下载分镜导出视频: url=/api/v1/comicDrama/downloadExportVideo, headers={}, request={}",
                HeaderLogSanitizer.sanitize(httpRequest), request);
        return videoCompositionTaskService.getStoryboardExportStorageKey(request.taskId()).flatMap(storageKey ->
            persistenceService.streamVideoMediaForCurrentUser(storageKey)
                    .map(body -> ResponseEntity.ok().contentType(MediaType.valueOf("video/mp4"))
                            .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=storyboard-export.mp4")
                            .body(body.subscribeOn(Schedulers.boundedElastic()))));
    }

    /** 分页查询当前用户漫剧项目。 */
    @GetMapping("/listProjects")
    public Mono<ApiResponse<ComicDramaDtos.ProjectListResponse>> listProjects(
            @RequestParam(defaultValue = "1") int page, @RequestParam(defaultValue = "20") int pageSize,
            @RequestParam(defaultValue = "") String keyword, ServerHttpRequest httpRequest) {
        return execute("查询漫剧项目", httpRequest, Map.of("page", page, "pageSize", pageSize, "keyword", keyword),
                service.listProjects(page, pageSize, keyword));
    }

    /** 批量删除当前用户的漫剧生产项目，共享剧本保留。 */
    @PostMapping("/deleteProjects")
    public Mono<ApiResponse<List<String>>> deleteProjects(
            @Valid @RequestBody ComicDramaDtos.DeleteProjectsRequest request, ServerHttpRequest httpRequest) {
        return execute("删除漫剧项目", httpRequest, request, service.deleteProjects(request.projects()));
    }

    /** 查询项目生产工作区。 */
    @PostMapping("/getWorkspace")
    public Mono<ApiResponse<ComicDramaDtos.Workspace>> getWorkspace(
            @Valid @RequestBody ComicDramaDtos.ProjectIdRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧工作区", httpRequest, request, service.getWorkspace(request.projectId()));
    }

    /** 初始化共享剧本的一对一漫剧项目。 */
    @PostMapping("/initializeProject")
    public Mono<ApiResponse<ComicDramaDtos.Workspace>> initializeProject(
            @Valid @RequestBody ComicDramaDtos.InitializeProjectRequest request, ServerHttpRequest httpRequest) {
        return execute("初始化漫剧项目", httpRequest, request, service.initializeProject(request));
    }

    /** 幂等从共享剧本补齐尚未承接的人物与场景基础视觉资产。 */
    @PostMapping("/syncAssetsFromScript")
    public Mono<ApiResponse<ComicDramaDtos.Workspace>> syncAssetsFromScript(
            @Valid @RequestBody ComicDramaDtos.ProjectIdRequest request, ServerHttpRequest httpRequest) {
        return execute("从剧本同步基础资产", httpRequest, request, service.syncAssetsFromScript(request.projectId()));
    }

    /** 更新项目生产设置。 */
    @PostMapping("/updateSettings")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> updateSettings(
            @Valid @RequestBody ComicDramaDtos.UpdateSettingsRequest request, ServerHttpRequest httpRequest) {
        return execute("更新漫剧生产设置", httpRequest, request, service.updateSettings(request));
    }

    /** 查询视觉资产。 */
    @PostMapping("/listAssets")
    public Mono<ApiResponse<List<ComicDramaDtos.Asset>>> listAssets(
            @Valid @RequestBody ComicDramaDtos.ListAssetsRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧视觉资产", httpRequest, request, service.listAssets(request));
    }

    /** 保存视觉资产。 */
    @PostMapping("/saveAsset")
    public Mono<ApiResponse<ComicDramaDtos.Asset>> saveAsset(
            @Valid @RequestBody ComicDramaDtos.SaveAssetRequest request, ServerHttpRequest httpRequest) {
        return execute("保存漫剧视觉资产", httpRequest, request, service.saveAsset(request));
    }

    /** 查询视觉资产版本。 */
    @PostMapping("/listAssetVersions")
    public Mono<ApiResponse<List<ComicDramaDtos.AssetVersion>>> listAssetVersions(
            @Valid @RequestBody ComicDramaDtos.ListAssetVersionsRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧资产版本", httpRequest, request, service.listAssetVersions(request));
    }

    /** 按资产版本标识批量查询视觉资产版本。 */
    @PostMapping("/listAssetVersionsByIds")
    public Mono<ApiResponse<List<ComicDramaDtos.AssetVersion>>> listAssetVersionsByIds(
            @Valid @RequestBody ComicDramaDtos.ListAssetVersionsByIdsRequest request, ServerHttpRequest httpRequest) {
        return execute("批量查询漫剧资产版本", httpRequest, request, service.listAssetVersionsByIds(request));
    }

    /** 保存视觉资产版本。 */
    @PostMapping("/saveAssetVersion")
    public Mono<ApiResponse<ComicDramaDtos.AssetVersion>> saveAssetVersion(
            @Valid @RequestBody ComicDramaDtos.SaveAssetVersionRequest request, ServerHttpRequest httpRequest) {
        return execute("保存漫剧资产版本", httpRequest, request, service.saveAssetVersion(request));
    }

    /** 查询共享剧本生产准备度。 */
    @PostMapping("/getReadiness")
    public Mono<ApiResponse<ComicDramaDtos.Readiness>> getReadiness(
            @Valid @RequestBody ComicDramaDtos.ProjectIdRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧生产准备度", httpRequest, request, service.getReadiness(request.projectId()));
    }

    /** 生成待确认镜头草稿。 */
    @PostMapping("/generateShotDraft")
    public Mono<ApiResponse<ComicDramaDtos.ShotDraft>> generateShotDraft(
            @Valid @RequestBody ComicDramaDtos.GenerateShotDraftRequest request, ServerHttpRequest httpRequest) {
        return execute("生成漫剧镜头草稿", httpRequest, request, service.generateShotDraft(request));
    }

    /** 异步启动 AI 拆镜头并实时推送逐场进度。 */
    @PostMapping("/generateShotDraftAsync")
    public Mono<ApiResponse<ComicDramaDtos.AsyncOperationStartResponse>> generateShotDraftAsync(
            @Valid @RequestBody ComicDramaDtos.GenerateShotDraftRequest request, ServerHttpRequest httpRequest) {
        return execute("异步生成漫剧镜头草稿", httpRequest, request, operationService.startGenerateShotDraft(request));
    }

    /** 异步启动批量或单镜最终提示词合成并实时推送逐镜进度。 */
    @PostMapping("/composePromptsAsync")
    public Mono<ApiResponse<ComicDramaDtos.AsyncOperationStartResponse>> composePromptsAsync(
            @Valid @RequestBody ComicDramaDtos.ComposePromptsRequest request, ServerHttpRequest httpRequest) {
        return execute("异步合成漫剧提示词", httpRequest, request, operationService.startComposePrompts(request));
    }

    /** 取消正在运行的漫剧异步操作。 */
    @PostMapping("/operation/cancel")
    public Mono<ApiResponse<Boolean>> cancelOperation(
            @Valid @RequestBody ComicDramaDtos.CancelOperationRequest request, ServerHttpRequest httpRequest) {
        return execute("取消漫剧异步操作", httpRequest, request, operationService.cancelOperation(request));
    }

    /** 确认镜头草稿并覆盖替换对应范围的正式镜头。 */
    @PostMapping("/confirmShotDraft")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> confirmShotDraft(
            @Valid @RequestBody ComicDramaDtos.ConfirmShotDraftRequest request, ServerHttpRequest httpRequest) {
        return execute("确认漫剧镜头草稿", httpRequest, request, service.confirmShotDraft(request));
    }

    /** 保存编辑后的镜头草稿。 */
    @PostMapping("/updateShotDraft")
    public Mono<ApiResponse<ComicDramaDtos.ShotDraft>> updateShotDraft(
            @Valid @RequestBody ComicDramaDtos.UpdateShotDraftRequest request, ServerHttpRequest httpRequest) {
        return execute("保存漫剧镜头草稿", httpRequest, request, service.updateShotDraft(request));
    }

    /** 放弃待确认镜头草稿。 */
    @PostMapping("/discardShotDraft")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> discardShotDraft(
            @Valid @RequestBody ComicDramaDtos.DiscardShotDraftRequest request, ServerHttpRequest httpRequest) {
        return execute("放弃漫剧镜头草稿", httpRequest, request, service.discardShotDraft(request));
    }

    /** 查询镜头清单。 */
    @PostMapping("/listShots")
    public Mono<ApiResponse<List<ComicDramaDtos.Shot>>> listShots(
            @Valid @RequestBody ComicDramaDtos.ListShotsRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧镜头", httpRequest, request, service.listShots(request));
    }

    /** 保存正式镜头。 */
    @PostMapping("/saveShot")
    public Mono<ApiResponse<ComicDramaDtos.Shot>> saveShot(
            @Valid @RequestBody ComicDramaDtos.SaveShotRequest request, ServerHttpRequest httpRequest) {
        return execute("保存漫剧镜头", httpRequest, request, service.saveShot(request));
    }

    /** 调整全部镜头顺序。 */
    @PostMapping("/reorderShots")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> reorderShots(
            @Valid @RequestBody ComicDramaDtos.ReorderShotsRequest request, ServerHttpRequest httpRequest) {
        return execute("调整漫剧镜头顺序", httpRequest, request, service.reorderShots(request));
    }

    /** 删除用户已确认的镜头。 */
    @PostMapping("/deleteShot")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> deleteShot(
            @Valid @RequestBody ComicDramaDtos.DeleteShotRequest request, ServerHttpRequest httpRequest) {
        return execute("删除漫剧镜头", httpRequest, request, service.deleteShot(request));
    }

    /** 查询删除镜头将影响的媒体结果，供用户二次确认。 */
    @PostMapping("/getShotDeleteImpact")
    public Mono<ApiResponse<ComicDramaDtos.ShotDeleteImpact>> getShotDeleteImpact(
            @Valid @RequestBody ComicDramaDtos.ShotDeleteImpactRequest request, ServerHttpRequest httpRequest) {
        return execute("查询镜头删除影响", httpRequest, request,
                service.getShotDeleteImpact(request.projectId(), request.shotId()));
    }

    /** 查询删除单个或多个视觉资产的全局影响范围，供用户二次确认。 */
    @PostMapping("/getAssetDeleteImpact")
    public Mono<ApiResponse<ComicDramaDtos.AssetDeleteImpact>> getAssetDeleteImpact(
            @Valid @RequestBody ComicDramaDtos.AssetDeleteImpactRequest request, ServerHttpRequest httpRequest) {
        return execute("查询视觉资产删除影响", httpRequest, request,
                service.getAssetDeleteImpact(request.projectId(), request.assetIds()));
    }

    /** 确认后物理删除单个或多个视觉资产并清理关联数据。 */
    @PostMapping("/deleteAssets")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> deleteAssets(
            @Valid @RequestBody ComicDramaDtos.DeleteAssetsRequest request, ServerHttpRequest httpRequest) {
        return execute("删除漫剧视觉资产", httpRequest, request, service.deleteAssets(request));
    }

    /** 合成待确认镜头提示词。 */
    @PostMapping("/composePrompt")
    public Mono<ApiResponse<ComicDramaDtos.PromptVersion>> composePrompt(
            @Valid @RequestBody ComicDramaDtos.ComposePromptRequest request, ServerHttpRequest httpRequest) {
        return execute("合成漫剧镜头提示词", httpRequest, request, service.composePrompt(request));
    }

    /** 批量合成镜头最终提示词，服务端并发请求模型后统一采用。 */
    @PostMapping("/composePrompts")
    public Mono<ApiResponse<ComicDramaDtos.ComposePromptsResult>> composePrompts(
            @Valid @RequestBody ComicDramaDtos.ComposePromptsRequest request, ServerHttpRequest httpRequest) {
        return execute("批量合成漫剧镜头提示词", httpRequest, request, service.composePrompts(request));
    }

    /** 保存用户编辑后的提示词版本。 */
    @PostMapping("/savePrompt")
    public Mono<ApiResponse<ComicDramaDtos.PromptVersion>> savePrompt(
            @Valid @RequestBody ComicDramaDtos.SavePromptRequest request, ServerHttpRequest httpRequest) {
        return execute("保存漫剧镜头提示词", httpRequest, request, service.savePrompt(request));
    }

    /** 估算生成任务数量和积分。 */
    @PostMapping("/estimateGeneration")
    public Mono<ApiResponse<ComicDramaDtos.GenerationEstimate>> estimateGeneration(
            @Valid @RequestBody ComicDramaDtos.EstimateGenerationRequest request, ServerHttpRequest httpRequest) {
        return execute("估算漫剧生成费用", httpRequest, request, service.estimateGeneration(request));
    }

    /** 创建用户已确认的图片或视频生成任务。 */
    @PostMapping("/createGenerationTask")
    public Mono<ApiResponse<ComicDramaDtos.GenerationTaskResult>> createGenerationTask(
            @Valid @RequestBody ComicDramaDtos.CreateGenerationTaskRequest request, ServerHttpRequest httpRequest) {
        return execute("创建漫剧媒体任务", httpRequest, request, service.createGenerationTask(request));
    }

    /** 查询媒体任务和生成结果。 */
    @PostMapping("/listMedia")
    public Mono<ApiResponse<List<ComicDramaDtos.MediaResult>>> listMedia(
            @Valid @RequestBody ComicDramaDtos.ListMediaRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧媒体结果", httpRequest, request, service.listMedia(request));
    }

    /** 采用一个媒体生成版本。 */
    @PostMapping("/adoptMedia")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> adoptMedia(
            @Valid @RequestBody ComicDramaDtos.AdoptMediaRequest request, ServerHttpRequest httpRequest) {
        return execute("采用漫剧媒体结果", httpRequest, request, service.adoptMedia(request));
    }

    /** 查询上游变化影响。 */
    @GetMapping("/listImpacts")
    public Mono<ApiResponse<List<ComicDramaDtos.ChangeImpact>>> listImpacts(
            @RequestParam String projectId, ServerHttpRequest httpRequest) {
        return execute("查询漫剧变化影响", httpRequest, projectId, service.listImpacts(projectId));
    }

    /** 确认用户选择的影响更新范围。 */
    @PostMapping("/confirmUpdate")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> confirmUpdate(
            @Valid @RequestBody ComicDramaDtos.ConfirmUpdateRequest request, ServerHttpRequest httpRequest) {
        return execute("确认漫剧更新范围", httpRequest, request, service.confirmUpdate(request));
    }

    /** 查询P1结构化声音轨。 */
    @PostMapping("/listVoiceTracks")
    public Mono<ApiResponse<List<ComicDramaDtos.VoiceTrack>>> listVoiceTracks(
            @Valid @RequestBody ComicDramaDtos.ListVoiceTracksRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧声音轨", httpRequest, request, service.listVoiceTracks(request));
    }

    /** 保存P1结构化声音轨。 */
    @PostMapping("/saveVoiceTrack")
    public Mono<ApiResponse<ComicDramaDtos.VoiceTrack>> saveVoiceTrack(
            @Valid @RequestBody ComicDramaDtos.SaveVoiceTrackRequest request, ServerHttpRequest httpRequest) {
        return execute("保存漫剧声音轨", httpRequest, request, service.saveVoiceTrack(request));
    }

    /**
     * 查询分镜时间轴文字片段。
     *
     * @param request 项目标识
     * @param httpRequest 当前HTTP请求
     * @return 项目的文字片段列表
     */
    @PostMapping("/listTimelineTexts")
    public Mono<ApiResponse<List<ComicDramaDtos.TimelineText>>> listTimelineTexts(
            @Valid @RequestBody ComicDramaDtos.ListTimelineTextsRequest request, ServerHttpRequest httpRequest) {
        return execute("查询分镜时间轴文字", httpRequest, request, service.listTimelineTexts(request));
    }

    /**
     * 保存分镜时间轴文字片段。
     *
     * @param request 项目修订号和文字片段
     * @param httpRequest 当前HTTP请求
     * @return 保存后的文字片段
     */
    @PostMapping("/saveTimelineText")
    public Mono<ApiResponse<ComicDramaDtos.TimelineText>> saveTimelineText(
            @Valid @RequestBody ComicDramaDtos.SaveTimelineTextRequest request, ServerHttpRequest httpRequest) {
        return execute("保存分镜时间轴文字", httpRequest, request, service.saveTimelineText(request));
    }

    /**
     * 原子保存文字轨道片段换位。
     *
     * @param request 项目修订号和受影响文字片段
     * @param httpRequest 当前HTTP请求
     * @return 保存后的文字片段列表
     */
    @PostMapping("/reorderTimelineTexts")
    public Mono<ApiResponse<List<ComicDramaDtos.TimelineText>>> reorderTimelineTexts(
            @Valid @RequestBody ComicDramaDtos.ReorderTimelineTextsRequest request, ServerHttpRequest httpRequest) {
        return execute("重排分镜时间轴文字", httpRequest, request, service.reorderTimelineTexts(request));
    }

    /**
     * 删除分镜时间轴文字片段。
     *
     * @param request 项目修订号和文字片段标识
     * @param httpRequest 当前HTTP请求
     * @return 更新后的项目修订信息
     */
    @PostMapping("/deleteTimelineText")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> deleteTimelineText(
            @Valid @RequestBody ComicDramaDtos.DeleteTimelineTextRequest request, ServerHttpRequest httpRequest) {
        return execute("删除分镜时间轴文字", httpRequest, request, service.deleteTimelineText(request));
    }

    /**
     * 删除新增的文字轨道及其片段。
     *
     * @param request 项目修订号与轨道编号
     * @param httpRequest 当前HTTP请求
     * @return 更新后的项目修订信息
     */
    @PostMapping("/deleteTextTrack")
    public Mono<ApiResponse<ComicDramaDtos.MutationResult>> deleteTextTrack(
            @Valid @RequestBody ComicDramaDtos.DeleteTextTrackRequest request, ServerHttpRequest httpRequest) {
        return execute("删除分镜文字轨道", httpRequest, request, service.deleteTextTrack(request));
    }

    /**
     * 按镜头对白与花字自动同步时间轴字幕轨（0号轨）与花字轨（1号轨）。
     *
     * @param request 同步范围与可选镜头时长覆盖映射
     * @param httpRequest 当前HTTP请求
     * @return 同步统计结果与最新文字片段列表
     */
    @PostMapping("/syncTimelineSubtitles")
    public Mono<ApiResponse<ComicDramaDtos.SyncTimelineSubtitlesResult>> syncTimelineSubtitles(
            @Valid @RequestBody ComicDramaDtos.SyncTimelineSubtitlesRequest request, ServerHttpRequest httpRequest) {
        return execute("同步时间轴字幕与花字", httpRequest, request, timelineSyncService.syncTimelineSubtitles(request));
    }

    /** 查询P1批量生产任务。 */
    @GetMapping("/listBatchTasks")
    public Mono<ApiResponse<List<ComicDramaDtos.BatchTask>>> listBatchTasks(
            @RequestParam String projectId, ServerHttpRequest httpRequest) {
        return execute("查询漫剧批量任务", httpRequest, projectId, service.listBatchTasks(projectId));
    }

    /** 创建用户已确认的P1批量生产计划。 */
    @PostMapping("/createBatchTask")
    public Mono<ApiResponse<ComicDramaDtos.BatchTask>> createBatchTask(
            @Valid @RequestBody ComicDramaDtos.CreateBatchTaskRequest request, ServerHttpRequest httpRequest) {
        return execute("创建漫剧批量任务", httpRequest, request, service.createBatchTask(request));
    }

    /** 查询无限画布绑定。 */
    @GetMapping("/listCanvasBindings")
    public Mono<ApiResponse<List<ComicDramaDtos.CanvasBinding>>> listCanvasBindings(
            @RequestParam String projectId, ServerHttpRequest httpRequest) {
        return execute("查询漫剧画布绑定", httpRequest, projectId, service.listCanvasBindings(projectId));
    }

    /** 创建或更新无限画布节点绑定。 */
    @PostMapping("/bindCanvas")
    public Mono<ApiResponse<ComicDramaDtos.CanvasBinding>> bindCanvas(
            @Valid @RequestBody ComicDramaDtos.BindCanvasRequest request, ServerHttpRequest httpRequest) {
        return execute("绑定漫剧画布节点", httpRequest, request, service.bindCanvas(request));
    }

    /** 查询项目制片助手历史会话。 */
    @PostMapping("/agent/getHistory")
    public Mono<ApiResponse<ComicDramaDtos.AgentHistoryResponse>> getAgentHistory(
            @Valid @RequestBody ComicDramaDtos.ProjectIdRequest request, ServerHttpRequest httpRequest) {
        return execute("查询漫剧制片助手历史", httpRequest, request, agentService.getHistory(request.projectId()));
    }

    /** 发送漫剧制片助手对话消息，镜头与提示词修改直接生效，扣费动作返回确认建议。 */
    @PostMapping("/agent/chat")
    public Mono<ApiResponse<ComicDramaDtos.AgentChatResponse>> agentChat(
            @Valid @RequestBody ComicDramaDtos.AgentChatRequest request, ServerHttpRequest httpRequest) {
        return execute("漫剧制片助手对话", httpRequest, request, agentService.chat(request));
    }

    /** 启动漫剧制片助手统一流式 ReAct 对话。 */
    @PostMapping("/agent/chatStream")
    public Mono<ApiResponse<ComicDramaDtos.AgentStreamStartResponse>> agentChatStream(
            @Valid @RequestBody ComicDramaDtos.AgentChatRequest request, ServerHttpRequest httpRequest) {
        return execute("漫剧制片助手流式对话", httpRequest, request, agentService.chatStream(request));
    }

    /** 提交漫剧制片助手多步提问回答，从挂起断点恢复继续。 */
    @PostMapping("/agent/submitQuestionAnswers")
    public Mono<ApiResponse<ComicDramaDtos.AgentStreamStartResponse>> submitAgentQuestionAnswers(
            @Valid @RequestBody ComicDramaDtos.SubmitQuestionAnswersRequest request, ServerHttpRequest httpRequest) {
        return execute("漫剧制片助手提问恢复", httpRequest, request, agentService.submitQuestionAnswers(request));
    }

    /** 取消正在运行的漫剧制片助手流式回合。 */
    @PostMapping("/agent/cancelChat")
    public Mono<ApiResponse<Void>> cancelAgentChat(
            @Valid @RequestBody ComicDramaDtos.CancelAgentChatRequest request, ServerHttpRequest httpRequest) {
        return execute("取消漫剧制片助手对话", httpRequest, request, agentService.cancelChat(request));
    }

    /** 向漫剧制片助手会话追加一条前端产生的对话记录（如确认卡片、缺项引导、任务结果）。 */
    @PostMapping("/agent/appendMessage")
    public Mono<ApiResponse<Void>> appendAgentMessage(
            @Valid @RequestBody ComicDramaDtos.AppendAgentMessageRequest request, ServerHttpRequest httpRequest) {
        return execute("追加漫剧制片助手对话记录", httpRequest, request, agentService.appendMessage(request));
    }

    /** 重置当前项目的制片助手会话。 */
    @PostMapping("/agent/resetSession")
    public Mono<ApiResponse<ComicDramaDtos.AgentHistoryResponse>> resetAgentSession(
            @Valid @RequestBody ComicDramaDtos.ProjectIdRequest request, ServerHttpRequest httpRequest) {
        return execute("重置漫剧制片助手会话", httpRequest, request, agentService.resetSession(request.projectId()));
    }

    /** 查询指定分集最近一次一键出集流水线状态。 */
    @PostMapping("/pipeline/getLatest")
    public Mono<ApiResponse<ComicDramaDtos.EpisodePipeline>> getLatestEpisodePipeline(
            @Valid @RequestBody ComicDramaDtos.GetEpisodePipelineRequest request, ServerHttpRequest httpRequest) {
        return execute("查询单集一键出集状态", httpRequest, request,
                pipelineService.getLatestPipeline(request.projectId(), request.episodeId())
                        .defaultIfEmpty(new ComicDramaDtos.EpisodePipeline(
                                "", request.projectId(), request.episodeId(), "review", "idle", "idle",
                                new com.alibaba.fastjson2.JSONObject(), new com.alibaba.fastjson2.JSONObject(), "", null, null)));
    }

    /** 查询项目最近的一键出集流水线列表（供前端单次轮询同步所有运行中流水线）。 */
    @PostMapping("/pipeline/list")
    public Mono<ApiResponse<java.util.List<ComicDramaDtos.EpisodePipeline>>> listEpisodePipelines(
            @Valid @RequestBody ComicDramaDtos.ProjectIdRequest request, ServerHttpRequest httpRequest) {
        return execute("查询项目一键出集列表", httpRequest, request,
                pipelineService.listPipelines(request.projectId()));
    }

    /** 启动单集一键出集流水线。 */
    @PostMapping("/pipeline/start")
    public Mono<ApiResponse<ComicDramaDtos.EpisodePipeline>> startEpisodePipeline(
            @Valid @RequestBody ComicDramaDtos.StartEpisodePipelineRequest request, ServerHttpRequest httpRequest) {
        return execute("启动单集一键出集", httpRequest, request, pipelineService.startPipeline(request));
    }

    /** 在关键节点停顿确认后继续执行一键出集流水线。 */
    @PostMapping("/pipeline/resume")
    public Mono<ApiResponse<ComicDramaDtos.EpisodePipeline>> resumeEpisodePipeline(
            @Valid @RequestBody ComicDramaDtos.EpisodePipelineActionRequest request, ServerHttpRequest httpRequest) {
        return execute("继续单集一键出集", httpRequest, request, pipelineService.resumePipeline(request));
    }

    /** 取消当前正在运行或暂停的一键出集流水线。 */
    @PostMapping("/pipeline/cancel")
    public Mono<ApiResponse<ComicDramaDtos.EpisodePipeline>> cancelEpisodePipeline(
            @Valid @RequestBody ComicDramaDtos.EpisodePipelineActionRequest request, ServerHttpRequest httpRequest) {
        return execute("取消单集一键出集", httpRequest, request, pipelineService.cancelPipeline(request));
    }

    /**
     * 统一记录请求、脱敏请求头、请求内容与响应内容。
     *
     * @param action 接口动作名称
     * @param request 当前HTTP请求
     * @param body 请求内容
     * @param operation 业务操作
     * @return 统一成功响应
     */
    private <T> Mono<ApiResponse<T>> execute(String action, ServerHttpRequest request, Object body, Mono<T> operation) {
        log.debug("{}请求: url={}, headers={}, request={}", action, request.getURI(), HeaderLogSanitizer.sanitize(request), body);
        return operation.map(ApiResponse::ok)
                .doOnNext(response -> log.debug("{}响应: response={}", action, response));
    }

}
