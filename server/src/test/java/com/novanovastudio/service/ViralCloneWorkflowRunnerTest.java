package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.config.NovanovaProperties;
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
import com.novanovastudio.task.ViralCloneMediaProcessor;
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
    private ViralCloneMediaProcessor mediaProcessor;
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
        mediaProcessor = mock(ViralCloneMediaProcessor.class);
        runner = new ViralCloneWorkflowRunner(
                teamTaskScopeService, repository, aiTaskService, persistenceService,
                aiHttpClient, mediaProcessor, new NovanovaProperties());

        when(teamTaskScopeService.execute(eq("viral_clone_jobs"), anyString(), any()))
                .thenAnswer(invocation -> {
                    Supplier<Mono<Void>> action = invocation.getArgument(2);
                    return action.get();
                });
        when(repository.claimJob(anyString(), anyInt())).thenReturn(Mono.just(true));
        when(repository.renewLease(anyString(), anyInt())).thenReturn(Mono.just(true));
        when(repository.updateJobState(anyString(), anyString(), anyInt(), anyString(), anyBoolean()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotFrameResult(anyString(), anyInt(), anyString(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotVideoResult(anyString(), anyInt(), anyString(), anyString(), anyString(), anyString()))
                .thenReturn(Mono.just(1L));
        when(repository.updateShotScript(anyString(), anyInt(), any())).thenReturn(Mono.just(1L));
        when(repository.updateJobAnalysis(anyString(), any(), anyString(), anyInt(), anyBoolean()))
                .thenReturn(Mono.just(1L));

        defaultTool = new Tool("singleShot", 1L, new ToolSettings(
                "短视频一镜复刻", "说明", true, "gpt-4o",
                List.of("img-model"), "img-model",
                List.of("vid-model"), "vid-model",
                15, 1, "系统指令",
                List.of(new Template("faithful", "高保真", "模板指令", "通用", "描述", ""))));
        defaultProfile = new VideoCloneModelProfile(
                "vid-model", false, true,
                4, 15, 1, "none", List.of("9:16"),
                4, 15, "none", List.of("9:16"), "720p");

        when(repository.tool("singleShot")).thenReturn(Mono.just(defaultTool));
        when(aiTaskService.resolveVideoCloneModelProfile(anyString(), anyString()))
                .thenReturn(Mono.just(defaultProfile));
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
        when(repository.findJob("job-1")).thenAnswer(inv -> Mono.just(currentJob.get()));
        when(repository.updateJobState(eq("job-1"), eq("composing"), anyInt(), anyString(), anyBoolean()))
                .thenAnswer(inv -> {
                    currentJob.set(buildJob("job-1", "success", null, true));
                    return Mono.just(1L);
                });
        when(repository.listShots("job-1")).thenReturn(Flux.just(shot));
        when(aiTaskService.getTaskForUser(42L, "vid-task-1")).thenReturn(Mono.just(running));
        when(aiTaskService.watchTask("vid-task-1")).thenReturn(Flux.just(done));

        runner.process("job-1").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotVideoResult("job-1", 1, "video:reused-1", "image-to-video", "success", "");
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
        when(repository.findJob("job-2")).thenAnswer(inv -> Mono.just(currentJob.get()));
        when(repository.updateJobState(eq("job-2"), eq("composing"), anyInt(), anyString(), anyBoolean()))
                .thenAnswer(inv -> {
                    currentJob.set(buildJob("job-2", "success", null, true));
                    return Mono.just(1L);
                });
        when(repository.listShots("job-2")).thenReturn(Flux.just(shot));
        when(aiTaskService.getTaskForUser(42L, "vid-task-2")).thenReturn(Mono.just(done));

        runner.process("job-2").block(java.time.Duration.ofSeconds(10));

        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotVideoResult("job-2", 1, "video:done-2", "image-to-video", "success", "");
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
        verify(repository).updateJobState("job-3", "failed", 0, "上游超时", true);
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

        verifyNoInteractions(aiHttpClient, mediaProcessor);
        verify(aiTaskService, never()).createTaskForUser(anyLong(), any(), any());
        verify(repository).updateShotScript(eq("job-5"), eq(1), argThat(script ->
                "高清首帧提示词".equals(script.imagePrompt()) && "自然流畅视频提示词".equals(script.videoPrompt())));
        verify(repository).updateJobAnalysis(eq("job-5"), any(AnalysisSummary.class), eq("waitingScript"), eq(30), eq(true));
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
