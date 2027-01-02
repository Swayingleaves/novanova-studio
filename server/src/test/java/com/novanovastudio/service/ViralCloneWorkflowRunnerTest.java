package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.dto.AiTaskDtos.AiGenerationTaskResponse;
import com.novanovastudio.dto.ViralCloneDtos.AnalysisSummary;
import com.novanovastudio.dto.ViralCloneDtos.CloneInput;
import com.novanovastudio.dto.ViralCloneDtos.ResultData;
import com.novanovastudio.dto.ViralCloneDtos.ShotScriptData;
import com.novanovastudio.dto.ViralCloneDtos.Template;
import com.novanovastudio.dto.ViralCloneDtos.Tool;
import com.novanovastudio.dto.ViralCloneDtos.ToolSettings;
import com.novanovastudio.repository.ViralCloneRepository;
import com.novanovastudio.repository.ViralCloneRepository.JobRow;
import com.novanovastudio.repository.ViralCloneRepository.ShotRow;
import com.novanovastudio.service.AiTaskService.VideoCloneModelProfile;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻工作流中断恢复去重单元测试，验证已有子任务不会被重复提交或重复扣费。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 17:30:00
 */
class ViralCloneWorkflowRunnerTest {

    private TeamTaskScopeService teamTaskScopeService;
    private ViralCloneRepository repository;
    private AiTaskService aiTaskService;
    private PersistenceService persistenceService;
    private AiHttpClient aiHttpClient;
    private ViralCloneWorkflowRunner runner;

    private Tool defaultTool;
    private VideoCloneModelProfile defaultProfile;

    @BeforeEach
    void setUp() {
        teamTaskScopeService = mock(TeamTaskScopeService.class);
        repository = mock(ViralCloneRepository.class);
        aiTaskService = mock(AiTaskService.class);
        persistenceService = mock(PersistenceService.class);
        aiHttpClient = mock(AiHttpClient.class);
        runner = new ViralCloneWorkflowRunner(
                teamTaskScopeService, repository, aiTaskService, persistenceService,
                aiHttpClient);

        when(teamTaskScopeService.execute(eq("viral_clone_jobs"), anyString(), any()))
                .thenAnswer(invocation -> {
                    Supplier<Mono<Void>> action = invocation.getArgument(2);
                    return action.get();
                });
        when(repository.claimJob(anyString(), anyInt())).thenReturn(Mono.just(true));
        when(repository.renewLease(anyString(), anyInt())).thenReturn(Mono.just(true));
        when(repository.updateJobState(anyString(), anyString(), anyInt(), anyString(), anyBoolean()))
                .thenReturn(Mono.just(1L));
        when(repository.updateJobProgressMonotonic(anyString(), anyString(), anyInt()))
                .thenReturn(Mono.just(1L));
        when(repository.updateAnchorShotIndex(anyString(), anyInt()))
                .thenReturn(Mono.just(1L));
        when(repository.updateJobSuccess(anyString(), any(ResultData.class)))
                .thenReturn(Mono.just(1L));
        when(repository.appendAnalysisTaskId(anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.incrementAnalysisAttemptAndRecordTask(anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotFailed(anyString(), anyInt(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotFrameTask(anyString(), anyInt(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotVideoTask(anyString(), anyInt(), anyString(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotFrameResult(anyString(), anyInt(), anyString(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotVideoResult(anyString(), anyInt(), anyString(), anyString(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotScript(anyString(), anyInt(), any())).thenReturn(Mono.just(1L));
        when(repository.updateJobAnalysis(anyString(), any(), anyString(), anyInt(), anyBoolean()))
                .thenReturn(Mono.just(1L));

        defaultTool = new Tool("singleShot", 1L, new ToolSettings(
                "短视频一键复刻", "说明", true, "gpt-4o",
                List.of("img-model"), "img-model",
                List.of("vid-model"), "vid-model",
                60, 12, "系统指令",
                List.of(new Template("faithful", "高保真", "模板指令", "通用", "描述", ""))));
        defaultProfile = new VideoCloneModelProfile(
                "vid-model", false, true,
                4, 15, 1, "none", List.of("9:16"),
                4, 15, "none", List.of("9:16"), "720p");

        when(repository.tool("singleShot")).thenReturn(Mono.just(defaultTool));
        when(aiTaskService.resolveVideoCloneModelProfile(anyString(), anyString()))
                .thenReturn(Mono.just(defaultProfile));
        when(aiTaskService.resolveImageCloneModelProfile(anyString()))
                .thenReturn(Mono.just(new AiTaskService.ImageCloneModelProfile("img-model", 6)));
    }

    /** 视频镜头已有 running 任务时恢复等待原任务直至成功，不重复发起生视频请求。 */
    @Test
    void reusesRunningVideoTaskOnRecovery() {
        JobRow job = buildJob("job-1", "generatingVideos", null, true);
        ShotRow shot = buildShot("job-1", 1, "frame-key", "frame-task-1", "vid-task-1", null,
                new ShotScriptData("镜头1", "固定", "动作", "", "首帧词", "视频词"));
        AiGenerationTaskResponse running = taskResponse("vid-task-1", "video", "running", null, null);
        AiGenerationTaskResponse done = taskResponse("vid-task-1", "video", "success",
                JSONObject.of("storageKey", "video:reused-1"), null);

        java.util.concurrent.atomic.AtomicReference<JobRow> currentJob = new java.util.concurrent.atomic.AtomicReference<>(job);
        java.util.concurrent.atomic.AtomicReference<ShotRow> currentShot = new java.util.concurrent.atomic.AtomicReference<>(shot);
        when(repository.findJob("job-1")).thenAnswer(inv -> Mono.just(currentJob.get()));
        when(repository.listShots("job-1")).thenAnswer(inv -> Flux.just(currentShot.get()));
        when(repository.updateShotVideoResult(eq("job-1"), eq(1), anyString(), anyString(), anyString(), anyString()))
                .thenAnswer(inv -> {
                    currentShot.set(buildShot("job-1", 1, "frame-key", "frame-task-1", "vid-task-1",
                            inv.getArgument(2), currentShot.get().scriptData()));
                    return Mono.just(1L);
                });
        when(aiTaskService.getTaskForUser(42L, "vid-task-1")).thenReturn(Mono.just(running));
        when(aiTaskService.watchTask("vid-task-1")).thenReturn(Flux.just(done));
        when(persistenceService.getMediaInfoForUser(eq(42L), anyString(), any()))
                .thenReturn(Mono.empty());

        runner.process("job-1").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotVideoResult("job-1", 1, "video:reused-1", "image-to-video", "success", "");
        // 单镜非 keepSource 且无视觉包装，直通 success 并复用 frameStorageKey 作为封面。
        verify(repository).updateJobSuccess(eq("job-1"), argThat(res ->
                "frame-key".equals(res.coverStorageKey()) && "image-to-video".equals(res.videoTrackMode())));
    }

    /** 视频镜头已有 success 任务时直接复用成片键，不重复创建视频任务。 */
    @Test
    void reusesSucceededVideoTaskOnRecovery() {
        JobRow job = buildJob("job-2", "generatingVideos", null, true);
        ShotRow shot = buildShot("job-2", 1, "frame-key", "frame-task-2", "vid-task-2", null,
                new ShotScriptData("镜头1", "固定", "动作", "", "首帧词", "视频词"));
        AiGenerationTaskResponse done = taskResponse("vid-task-2", "video", "success",
                JSONObject.of("storageKey", "video:done-2"), null);

        java.util.concurrent.atomic.AtomicReference<JobRow> currentJob = new java.util.concurrent.atomic.AtomicReference<>(job);
        java.util.concurrent.atomic.AtomicReference<ShotRow> currentShot = new java.util.concurrent.atomic.AtomicReference<>(shot);
        when(repository.findJob("job-2")).thenAnswer(inv -> Mono.just(currentJob.get()));
        when(repository.listShots("job-2")).thenAnswer(inv -> Flux.just(currentShot.get()));
        when(repository.updateShotVideoResult(eq("job-2"), eq(1), anyString(), anyString(), anyString(), anyString()))
                .thenAnswer(inv -> {
                    currentShot.set(buildShot("job-2", 1, "frame-key", "frame-task-2", "vid-task-2",
                            inv.getArgument(2), currentShot.get().scriptData()));
                    return Mono.just(1L);
                });
        when(aiTaskService.getTaskForUser(42L, "vid-task-2")).thenReturn(Mono.just(done));
        when(persistenceService.getMediaInfoForUser(eq(42L), anyString(), any()))
                .thenReturn(Mono.empty());

        runner.process("job-2").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotVideoResult("job-2", 1, "video:done-2", "image-to-video", "success", "");
        verify(repository).updateJobSuccess(eq("job-2"), argThat(res ->
                "frame-key".equals(res.coverStorageKey()) && res.durationMs() == 5000L));
    }

    /** 视频镜头已有 failed 任务时中止并标记失败，避免静默重复扣费。 */
    @Test
    void failsWithoutResubmittingWhenExistingVideoTaskFailed() {
        JobRow job = buildJob("job-3", "generatingVideos", null, true);
        ShotRow shot = buildShot("job-3", 1, "frame-key", "frame-task-3", "vid-task-3", null,
                new ShotScriptData("镜头1", "固定", "动作", "", "首帧词", "视频词"));
        AiGenerationTaskResponse failed = taskResponse("vid-task-3", "video", "failed", null, "上游超时");

        when(repository.findJob("job-3")).thenReturn(Mono.just(job));
        when(repository.listShots("job-3")).thenReturn(Flux.just(shot));
        when(aiTaskService.getTaskForUser(42L, "vid-task-3")).thenReturn(Mono.just(failed));

        runner.process("job-3").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotFailed(eq("job-3"), eq(1), contains("上游超时"));
        verify(repository).updateJobState(eq("job-3"), eq("failed"), eq(0), contains("上游超时"), eq(true));
    }

    /** 首帧镜头已有 running 或 success 任务时复用结果或继续等待，不重复发起生图任务。 */
    @Test
    void reusesExistingFrameTaskOnRecovery() {
        JobRow job = buildJob("job-4", "generatingFrames", null, true);
        ShotRow shot = buildShot("job-4", 1, null, "frame-task-4", null, null,
                new ShotScriptData("镜头1", "固定", "动作", "", "首帧词", "视频词"));
        AiGenerationTaskResponse running = taskResponse("frame-task-4", "image", "running", null, null);
        AiGenerationTaskResponse done = taskResponse("frame-task-4", "image", "success",
                JSONObject.of("storageKey", "image:frame-4"), null);

        when(repository.findJob("job-4")).thenReturn(Mono.just(job));
        when(repository.listShots("job-4")).thenReturn(Flux.just(shot));
        when(aiTaskService.getTaskForUser(42L, "frame-task-4")).thenReturn(Mono.just(running));
        when(aiTaskService.watchTask("frame-task-4")).thenReturn(Flux.just(done));
        com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile storedFile =
                new com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile(
                        "tencent-cos", "https://cos.example.com/frame-4.png", "images/frame-4.png",
                        "bucket", "ap-chongqing", 1024L, "image/png", "2026-12-22T00:00:00Z");
        when(persistenceService.getMediaInfoForUser(42L, "image:frame-4",
                com.novanovastudio.storage.MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:frame-4", "https://cos.example.com/frame-4.png", 1024L, "image/png",
                        720, 1280, null, storedFile, null, null)));

        runner.process("job-4").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotFrameResult("job-4", 1, "image:frame-4", "frameReady", "");
    }

    /** 视频生成前若首帧仅登记了上游外链，应自动补转存到对象存储后再把新地址传给视频模型。 */
    @Test
    void repersistsRemoteOnlyFrameBeforeVideoGeneration() {
        JobRow job = buildJob("job-6", "generatingVideos", null, true);
        ShotRow shot = buildShot("job-6", 1, "image:remote-6", "frame-task-6", null, null,
                new ShotScriptData("镜头1", "固定", "动作", "", "首帧词", "视频词"));
        String remoteUrl = "https://nx5.cc2api.xyz/media/images/evt-temp";
        com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse remoteOnly =
                new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:remote-6", remoteUrl, 1024L, "image/png", 720, 1280, null, null, remoteUrl, null);
        com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile cosFile =
                new com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile(
                        "tencent-cos", "https://cos.example.com/repersist-6.png", "images/repersist-6.png",
                        "bucket", "ap-chongqing", 2048L, "image/png", "2026-12-22T00:00:00Z");
        com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse persisted =
                new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:cos-6", "https://cos.example.com/repersist-6.png", 2048L, "image/png",
                        720, 1280, null, cosFile, remoteUrl, "2026-12-22T02:00:00Z");

        java.util.concurrent.atomic.AtomicReference<JobRow> currentJob = new java.util.concurrent.atomic.AtomicReference<>(job);
        when(repository.findJob("job-6")).thenAnswer(inv -> Mono.just(currentJob.get()));
        when(repository.updateJobState(eq("job-6"), eq("composing"), anyInt(), anyString(), anyBoolean()))
                .thenAnswer(inv -> {
                    currentJob.set(buildJob("job-6", "success", null, true));
                    return Mono.just(1L);
                });
        when(repository.listShots("job-6")).thenReturn(Flux.just(shot));
        when(repository.updateShotVideoTask(eq("job-6"), eq(1), anyString(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(persistenceService.getMediaInfoForUser(42L, "image:remote-6",
                com.novanovastudio.storage.MediaAccessService.Purpose.THIRD_PARTY)).thenReturn(Mono.just(remoteOnly));
        when(aiHttpClient.downloadRemoteBinary(eq(remoteUrl), eq("image/png"), any()))
                .thenReturn(Mono.just(new com.novanovastudio.ai.GeneratedBinary(new byte[] {1, 2, 3}, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(
                eq(42L), eq("image"), eq("shot-frame-repersist-1.png"), eq("image/png"),
                any(byte[].class), eq(720), eq(1280), isNull(), eq(remoteUrl))).thenReturn(Mono.just(persisted));
        when(persistenceService.getMediaInfoForUser(42L, "image:cos-6",
                com.novanovastudio.storage.MediaAccessService.Purpose.THIRD_PARTY)).thenReturn(Mono.just(persisted));
        AiGenerationTaskResponse created = taskResponse("vid-task-6", "video", "success",
                JSONObject.of("storageKey", "video:done-6"), null);
        when(aiTaskService.createTaskForUser(eq(42L), any(), any())).thenReturn(Mono.just(created));
        when(aiTaskService.getTaskForUser(42L, "vid-task-6")).thenReturn(Mono.just(created));

        runner.process("job-6").block(java.time.Duration.ofSeconds(10));

        verify(repository).updateShotFrameResult("job-6", 1, "image:cos-6", "frameReady", "");
        verify(aiTaskService).createTaskForUser(eq(42L), argThat(req ->
                !req.references().isEmpty()
                        && "image:cos-6".equals(req.references().getFirst().storageKey())
                        && "https://cos.example.com/repersist-6.png".equals(req.references().getFirst().url())), any());
    }

    /** 若首帧外链未转存且补下载失败，应立即报错提示重抽首帧，不向视频模型发送坏链接。 */
    @Test
    void failsFastWhenRemoteOnlyFrameCannotBeRepersisted() {
        JobRow job = buildJob("job-7", "generatingVideos", null, true);
        ShotRow shot = buildShot("job-7", 6, "image:remote-7", "frame-task-7", null, null,
                new ShotScriptData("镜头6", "固定", "动作", "", "首帧词", "视频词"));
        String remoteUrl = "https://nx5.cc2api.xyz/media/images/evt-expired";
        com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse remoteOnly =
                new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:remote-7", remoteUrl, 1024L, "image/png", 720, 1280, null, null, remoteUrl, null);

        when(repository.findJob("job-7")).thenReturn(Mono.just(job));
        when(repository.listShots("job-7")).thenReturn(Flux.just(shot));
        when(persistenceService.getMediaInfoForUser(42L, "image:remote-7",
                com.novanovastudio.storage.MediaAccessService.Purpose.THIRD_PARTY)).thenReturn(Mono.just(remoteOnly));
        when(aiHttpClient.downloadRemoteBinary(eq(remoteUrl), eq("image/png"), any()))
                .thenReturn(Mono.error(new RuntimeException("HTTP 404")));

        runner.process("job-7").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotFailed(eq("job-7"), eq(6), contains("镜头 6 的首帧实景图未转存到对象存储"));
        verify(repository).updateJobState(eq("job-7"), eq("failed"), eq(0),
                contains("镜头 6 的首帧实景图未转存到对象存储"), eq(true));
    }

    /** 拆解阶段已有 analysisTaskId 且初始分镜已落库时，直接复用分析结果，不重下视频且不重复提交。 */
    @Test
    void reusesExistingAnalysisTaskWhenInitialShotsExist() {
        JobRow job = buildJob("job-5", "analyzing", "analysis-task-5", true);
        ShotRow initialShot = buildShot("job-5", 1, null, null, null, null,
                new ShotScriptData("", "", "", "", "", ""));
        String content = """
                {
                  "overallStyle": "清新",
                  "pacing": "明快",
                  "narrativeSummary": "展示卖点",
                  "characterGuidance": "保持一致",
                  "shots": [{
                    "shot": "s1",
                    "title": "开场展示",
                    "cameraMotion": "推镜",
                    "actionDescription": "拿起商品",
                    "dialogue": "",
                    "imagePrompt": "高清首帧提示词",
                    "videoPrompt": "自然流畅视频提示词"
                  }]
                }
                """;
        AiGenerationTaskResponse done = taskResponse("analysis-task-5", "text", "success",
                JSONObject.of("content", content), null);

        when(repository.findJob("job-5")).thenReturn(Mono.just(job));
        when(repository.listShots("job-5")).thenReturn(Flux.just(initialShot));
        when(aiTaskService.getTaskForUser(42L, "analysis-task-5")).thenReturn(Mono.just(done));

        runner.process("job-5").block(java.time.Duration.ofSeconds(10));

        verifyNoInteractions(aiHttpClient);
        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotScript(eq("job-5"), eq(1), argThat(script ->
                "高清首帧提示词".equals(script.imagePrompt()) && "自然流畅视频提示词".equals(script.videoPrompt())));
        verify(repository).updateJobAnalysis(eq("job-5"), any(AnalysisSummary.class), eq("waitingScript"), eq(30), eq(true));
    }

    /** 分析 JSON 损坏时发起 1 次纯文本修复重试（带 systemRetryFree），仍失败则中止不静默降级假文案。 */
    @Test
    void repairsInvalidAnalysisJsonOnceAndFailsWithoutSilentFallback() {
        JobRow job = buildJob("job-repair", "analyzing", "bad-task-1", false);
        ShotRow initialShot = buildShot("job-repair", 1, null, null, null, null,
                new ShotScriptData("", "", "", "", "", ""));
        AiGenerationTaskResponse badResult = taskResponse("bad-task-1", "text", "success",
                JSONObject.of("content", "抱歉我无法输出 JSON"), null);
        AiGenerationTaskResponse stillBad = taskResponse("repair-task-1", "text", "success",
                JSONObject.of("content", "{bad json"), null);

        when(repository.findJob("job-repair")).thenReturn(Mono.just(job));
        when(repository.listShots("job-repair")).thenReturn(Flux.just(initialShot));
        when(aiTaskService.getTaskForUser(42L, "bad-task-1")).thenReturn(Mono.just(badResult));
        when(aiTaskService.createTaskForUser(eq(42L), any(), any())).thenReturn(Mono.just(stillBad));
        when(aiTaskService.getTaskForUser(42L, "repair-task-1")).thenReturn(Mono.just(stillBad));

        runner.process("job-repair").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, times(1)).createTaskForUser(eq(42L), argThat(req ->
                "text".equals(req.taskType())
                        && req.references().isEmpty()
                        && Boolean.TRUE.equals(req.parameters().get("systemRetryFree"))), any());
        verify(repository).updateJobState(eq("job-repair"), eq("failed"), eq(0),
                contains("视频结构解析异常"), eq(true));
        verify(repository, never()).updateJobAnalysis(anyString(), any(), anyString(), anyInt(), anyBoolean());
    }

    /** 多镜头生成首帧时：锚点镜优先生成，非锚点镜参考图将锚点置于第 2 位，视频阶段不传锚点图。 */
    @Test
    void ordersAnchorShotFrameAtIndexTwoForNonAnchorShots() {
        CloneInput input = new CloneInput(
                "singleShot", 1L, "faithful", "video:source",
                List.of("image:char-1"), null, null, List.of(), null, null,
                "9:16", "720p", "img-model", "vid-model", "", "mute",
                true, "medium", "2K");
        JobRow job = new JobRow("job-anchor", 0L, 42L, null, UUID.randomUUID(), "singleShot",
                "generatingFrames", true, "mute", input, null, 2, 0, List.of(), 1, new JSONObject(),
                new AnalysisSummary("", "", "", "", 2, 2),
                new ResultData(null, null, null, null, null, null, null, null, "mute"),
                35, "", null, null);
        ShotRow shot1 = buildShot("job-anchor", 1, null, null, null, null,
                new ShotScriptData("镜头1", "固定", "动作1", "", "首帧1", "视频1"));
        ShotRow shot2 = buildShot("job-anchor", 2, "image:anchor-ready", "f2", null, null,
                new ShotScriptData("镜头2", "固定", "动作2", "", "首帧2", "视频2"));

        com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile cosFile =
                new com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile(
                        "cos", "https://cos.example.com/ok.png", "images/ok.png",
                        "bucket", "ap-chongqing", 1024L, "image/png", "2026-12-22T00:00:00Z");
        when(repository.findJob("job-anchor")).thenReturn(Mono.just(job));
        when(repository.listShots("job-anchor")).thenReturn(Flux.just(shot1, shot2));
        when(persistenceService.getMediaInfoForUser(eq(42L), anyString(), any()))
                .thenAnswer(inv -> {
                    String key = inv.getArgument(1);
                    return Mono.just(new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                            key, "https://cos.example.com/" + key.replace(":", "_") + ".png",
                            1024L, "image/png", 720, 1280, null, cosFile, null, null));
                });
        AiGenerationTaskResponse frameDone = taskResponse("f1-new", "image", "success",
                JSONObject.of("storageKey", "image:frame-1-new"), null);
        when(aiTaskService.createTaskForUser(eq(42L), any(), any())).thenReturn(Mono.just(frameDone));
        when(aiTaskService.getTaskForUser(42L, "f1-new")).thenReturn(Mono.just(frameDone));

        runner.process("job-anchor").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService).createTaskForUser(eq(42L), argThat(req ->
                "image".equals(req.taskType())
                        && req.references().size() == 3
                        && "image:src-frame".equals(req.references().get(0).storageKey())
                        && "image:anchor-ready".equals(req.references().get(1).storageKey())
                        && "image:char-1".equals(req.references().get(2).storageKey())), any());
    }

    /** 图生视频提示词应清洗失效的 @引用 标签与后期叠字备注，跳过含 @引用 的补充要求并保留原生口播台词。 */
    @Test
    void sanitizesVideoPromptAndSkipsMentionNotesWhileKeepingDialogue() {
        CloneInput input = new CloneInput(
                "singleShot", 1L, "faithful", "video:source",
                List.of(), null, null, List.of(), null, null,
                "9:16", "720p", "img-model", "vid-model",
                "把@视频1中的讲解商品替换为@图片1，床替换为@图片2", "native",
                false, "medium", "2K");
        JobRow job = new JobRow("job-sanitize", 0L, 42L, null, UUID.randomUUID(), "singleShot",
                "generatingVideos", false, "native", input, null, 1, 0, List.of(), 1, new JSONObject(),
                new AnalysisSummary("", "", "", "", 1, 1),
                new ResultData(null, null, null, null, null, null, null, null, "native"),
                65, "", null, null);
        ShotRow shot = buildShot("job-sanitize", 1, "image:frame-ok", "frame-task-ok", null, null,
                new ShotScriptData("镜头1", "固定", "动作", "一抖就铺开了。", "首帧词",
                        "0–1.1秒，@图片1碎花被扬起，落向@图片2床面。后期可叠『铺开就能盖』，不沿用原片促销数字。"));
        com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile cosFile =
                new com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile(
                        "cos", "https://cos.example.com/ok.png", "images/ok.png",
                        "bucket", "ap-chongqing", 1024L, "image/png", "2026-12-26T00:00:00Z");
        when(repository.findJob("job-sanitize")).thenReturn(Mono.just(job));
        when(repository.listShots("job-sanitize")).thenReturn(Flux.just(shot));
        when(persistenceService.getMediaInfoForUser(eq(42L), anyString(), any()))
                .thenReturn(Mono.just(new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:frame-ok", "https://cos.example.com/ok.png", 1024L, "image/png",
                        720, 1280, null, cosFile, null, null)));
        AiGenerationTaskResponse created = taskResponse("vid-sanitize", "video", "success",
                JSONObject.of("storageKey", "video:done-sanitize"), null);
        when(aiTaskService.createTaskForUser(eq(42L), any(), any())).thenReturn(Mono.just(created));
        when(aiTaskService.getTaskForUser(42L, "vid-sanitize")).thenReturn(Mono.just(created));

        runner.process("job-sanitize").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService).createTaskForUser(eq(42L), argThat(req -> {
            String p = req.prompt();
            return p.contains("碎花被扬起，落向床面。")
                    && p.contains("人物口播台词：一抖就铺开了。")
                    && !p.contains("@图片1")
                    && !p.contains("@图片2")
                    && !p.contains("@视频1")
                    && !p.contains("后期可叠")
                    && !p.contains("补充要求：");
        }), any());
    }

    /** 不含媒体引用的纯风格补充要求应继续保留在分镜视频提示词中。 */
    @Test
    void keepsPlainStyleNotesInShotVideoPrompt() {
        CloneInput input = new CloneInput(
                "singleShot", 1L, "faithful", "video:source",
                List.of(), null, null, List.of(), null, null,
                "9:16", "720p", "img-model", "vid-model",
                "整体暖色调，节奏轻快", "native",
                false, "medium", "2K");
        JobRow job = new JobRow("job-plain-notes", 0L, 42L, null, UUID.randomUUID(), "singleShot",
                "generatingVideos", false, "native", input, null, 1, 0, List.of(), 1, new JSONObject(),
                new AnalysisSummary("", "", "", "", 1, 1),
                new ResultData(null, null, null, null, null, null, null, null, "native"),
                65, "", null, null);
        ShotRow shot = buildShot("job-plain-notes", 1, "image:frame-ok", "frame-task-ok", null, null,
                new ShotScriptData("镜头1", "固定", "动作", "", "首帧词", "缓慢推进展示被面质感。"));
        com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile cosFile =
                new com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile(
                        "cos", "https://cos.example.com/ok.png", "images/ok.png",
                        "bucket", "ap-chongqing", 1024L, "image/png", "2026-12-26T00:00:00Z");
        when(repository.findJob("job-plain-notes")).thenReturn(Mono.just(job));
        when(repository.listShots("job-plain-notes")).thenReturn(Flux.just(shot));
        when(persistenceService.getMediaInfoForUser(eq(42L), anyString(), any()))
                .thenReturn(Mono.just(new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:frame-ok", "https://cos.example.com/ok.png", 1024L, "image/png",
                        720, 1280, null, cosFile, null, null)));
        AiGenerationTaskResponse created = taskResponse("vid-plain", "video", "success",
                JSONObject.of("storageKey", "video:done-plain"), null);
        when(aiTaskService.createTaskForUser(eq(42L), any(), any())).thenReturn(Mono.just(created));
        when(aiTaskService.getTaskForUser(42L, "vid-plain")).thenReturn(Mono.just(created));

        runner.process("job-plain-notes").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService).createTaskForUser(eq(42L), argThat(req ->
                req.prompt().contains("补充要求：整体暖色调，节奏轻快")), any());
    }

    /** 首帧图生图补充要求应将 @视频1/@图片N 改写为实际参考图编号，且清洗函数应移除留位叠字备注。 */
    @Test
    void rewritesFrameNotesMentionsToActualRefPositions() {
        var extra1 = new com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference(
                "image:p1", "商品1", "image/png", "image:p1", "https://cos.example.com/p1.png");
        var extra2 = new com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference(
                "image:p2", "商品2", "image/png", "image:p2", "https://cos.example.com/p2.png");
        var src = new com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference(
                "image:src", "原镜头首帧", "image/png", "image:src", "https://cos.example.com/src.png");
        var anchor = new com.novanovastudio.dto.AiTaskDtos.AiTaskMediaReference(
                "image:anchor", "锚点镜定妆参考", "image/png", "image:anchor", "https://cos.example.com/anchor.png");

        String rewritten = ViralCloneWorkflowRunner.rewriteNotesForFrameRefs(
                "把@视频1中的讲解商品替换为@图片1，床替换为@图片2",
                List.of(extra1, extra2),
                List.of(src, anchor, extra1, extra2));
        assertEquals("把图1（原镜头首帧）中的讲解商品替换为图3，床替换为图4", rewritten);

        String cleaned = ViralCloneWorkflowRunner.sanitizeShotVideoPrompt(
                "保持右侧柔光和安静神态，不做夸张的弹起。后期下方留位叠『蓬松柔软』。");
        assertEquals("保持右侧柔光和安静神态，不做夸张的弹起。", cleaned);
    }

    /** 官方模板 1-shot storyboard 任务在首帧与视频阶段注入 internalPromptSnapshot 隐藏提示词并免合片完结。 */
    @Test
    void templateStoryboardInjectsInternalPromptSnapshot() {
        UUID templateId = UUID.fromString("22222222-2222-2222-2222-222222222222");
        JSONObject internalPrompts = JSONObject.of(
                "prompt", "隐藏视频提示词-XYZ",
                "framePrompt", "隐藏首帧提示词-ABC",
                "templateTitle", "海边模板");
        CloneInput input = new CloneInput(
                "templateHub", 1L, templateId.toString(), "video:tpl-ref:1",
                List.of("image:p1"), null, null, List.of(), null, null,
                "auto", "720p", "img-model", "vid-model", "", "native",
                false, "medium", "2K", 8, "storyboard", 720, 1280, 8000L, null, null, false);
        Tool templateTool = new Tool("templateHub", 1L, new ToolSettings(
                "复刻模板", "说明", true, "",
                List.of(), "img-model", List.of(), "vid-model", 15, 1, "", List.of()));
        when(repository.tool("templateHub")).thenReturn(Mono.just(templateTool));

        JobRow job = new JobRow("job-tpl-1", 0L, 42L, null, UUID.randomUUID(), "templateHub",
                "generatingVideos", false, "native", input, null, 1, 0, List.of(), 1, new JSONObject(),
                null, null, templateId, internalPrompts, "海边模板",
                null, null, 65, "", null, null);
        ShotRow shot = buildShot("job-tpl-1", 1, "image:frame-ready", "frame-t1", null, null,
                new ShotScriptData("主镜头", "", "", "", "", ""));
        com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile cosFile =
                new com.novanovastudio.dto.PersistenceDtos.ObjectStorageFile(
                        "cos", "https://cos.example.com/ok.png", "images/ok.png",
                        "bucket", "ap-chongqing", 1024L, "image/png", "2026-12-26T00:00:00Z");
        when(repository.findJob("job-tpl-1")).thenReturn(Mono.just(job));
        when(repository.listShots("job-tpl-1")).thenReturn(Flux.just(shot));
        when(persistenceService.getMediaInfoForUser(eq(42L), anyString(), any()))
                .thenReturn(Mono.just(new com.novanovastudio.dto.PersistenceDtos.UploadedMediaResponse(
                        "image:frame-ready", "https://cos.example.com/ok.png", 1024L, "image/png",
                        720, 1280, null, cosFile, null, null)));
        AiGenerationTaskResponse created = taskResponse("vid-tpl-1", "video", "success",
                JSONObject.of("storageKey", "video:done-tpl"), null);
        when(aiTaskService.createTaskForUser(eq(42L), any(), any())).thenReturn(Mono.just(created));
        when(aiTaskService.getTaskForUser(42L, "vid-tpl-1")).thenReturn(Mono.just(created));

        runner.process("job-tpl-1").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService).createTaskForUser(eq(42L), argThat(req ->
                req.prompt().contains("隐藏视频提示词-XYZ")), any());
    }

    private JobRow buildJob(String id, String status, String analysisTaskId, boolean pauseAtCheckpoints) {
        CloneInput input = new CloneInput(
                "singleShot", 1L, "faithful", "video:source",
                List.of(), null, null, List.of(), null, null,
                "9:16", "720p", "img-model", "vid-model", "", "mute",
                pauseAtCheckpoints, "medium", "2K");
        return new JobRow(id, 0L, 42L, null, UUID.randomUUID(), "singleShot", status,
                pauseAtCheckpoints, "mute", input, analysisTaskId,
                new AnalysisSummary("", "", "", "", 0),
                new ResultData(null, null, null, null, null, null, null, null, "mute"),
                10, "", null, null);
    }

    private ShotRow buildShot(String jobId, int shotIndex, String frameStorageKey,
                              String frameTaskId, String videoTaskId, String videoStorageKey,
                              ShotScriptData scriptData) {
        return new ShotRow(jobId, shotIndex, 0, 5000, 5, "image:src-frame", null,
                scriptData, frameTaskId, frameStorageKey, 1,
                videoTaskId, videoStorageKey, "image-to-video", 1, "pending", "");
    }

    private AiGenerationTaskResponse taskResponse(String id, String type, String status,
                                                  JSONObject resultData, String errorMessage) {
        return new AiGenerationTaskResponse(id, type, "model", "provider", status, 100,
                new JSONObject(), resultData, errorMessage, null, null, null, null, null);
    }
}
