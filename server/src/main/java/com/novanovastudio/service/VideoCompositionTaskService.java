package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.StoryboardExportSnapshot;
import com.novanovastudio.dto.VideoCompositionDtos;
import com.novanovastudio.entity.VideoCompositionTask;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.repository.VideoCompositionTaskRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 分镜导出快照与任务状态服务（已移除服务端 FFmpeg 队列与转码执行，合成均由浏览器端完成）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-11 00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class VideoCompositionTaskService {

    /** 等待浏览器端合成导出状态。 */
    public static final String STATUS_PENDING_BROWSER_EXPORT = "pendingBrowserExport";

    /** 成功状态。 */
    private static final String STATUS_SUCCEEDED = "succeeded";

    /** 失败状态。 */
    private static final String STATUS_FAILED = "failed";

    /** 已取消状态。 */
    private static final String STATUS_CANCELED = "canceled";

    /** 任务仓储。 */
    private final VideoCompositionTaskRepository repository;

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 媒体持久化服务。 */
    private final PersistenceService persistenceService;

    /** 漫剧项目归属查询。 */
    private final ComicDramaRepository comicDramaRepository;

    /** 剧本分集查询。 */
    private final ScriptService scriptService;

    /** 漫剧媒体任务状态同步。 */
    private final ComicDramaService comicDramaService;

    /** 服务配置。 */
    private final NovanovaProperties properties;

    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;

    /** 平台导出视频功能开关配置服务。 */
    private final VideoExportSettingsService videoExportSettingsService;

    /**
     * 按已保存的项目数据生成待浏览器端合成的分镜导出快照任务。
     *
     * @param request 导出项目与分集选择
     * @return 待浏览器合成导出任务响应（含 inputSnapshot）
     */
    public Mono<VideoCompositionDtos.VideoCompositionTaskResponse> exportStoryboardVideo(
            VideoCompositionDtos.ExportStoryboardVideoRequest request) {
        return videoExportSettingsService.requireVideoExportEnabled().then(currentUserProvider.currentUserId().flatMap(userId ->
                persistenceService.requireStorageWritable(userId).then(Mono.defer(() -> comicDramaRepository.getProject(userId, request.projectId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                        .flatMap(project -> Mono.zip(comicDramaRepository.getSettings(request.projectId()),
                                comicDramaRepository.listShots(request.projectId(), null, null).collectList(),
                                comicDramaService.listMedia(new ComicDramaDtos.ListMediaRequest(request.projectId(), null, null)),
                                comicDramaRepository.listVoiceTracks(request.projectId(), null).collectList(),
                                comicDramaRepository.listTimelineTexts(request.projectId()).collectList(),
                                scriptService.getProject(request.projectId())))
                        .flatMap(data -> {
                            StoryboardExportSnapshot snapshot = buildStoryboardSnapshot(request.projectId(), request.episodeId(),
                                    data.getT1(), data.getT2(), data.getT3(), data.getT4(), data.getT5(), data.getT6().episodes());
                            VideoCompositionTask task = new VideoCompositionTask();
                            task.setId(UUID.randomUUID().toString());
                            task.setUserId(userId);
                            task.setStatus(STATUS_PENDING_BROWSER_EXPORT);
                            task.setProgress(0);
                            task.setTaskType("storyboardExport");
                            task.setProjectId(request.projectId());
                            task.setSourceStorageKeys("[]");
                            task.setInputSnapshot(JSON.toJSONString(snapshot));
                            task.setResultData("{}");
                            task.setErrorMessage("");
                            log.info("创建待浏览器端合成的分镜导出任务: taskId={}, projectId={}, episodeId={}",
                                    task.getId(), request.projectId(), request.episodeId());
                            return repository.createTask(task).then(taskResponse(task));
                        })))));
    }

    /**
     * 接收浏览器端合成完成的分镜成片并标记导出任务完成。
     *
     * @param request 浏览器端完成回传请求
     * @return 更新后的导出任务响应
     */
    public Mono<VideoCompositionDtos.VideoCompositionTaskResponse> completeStoryboardExport(
            VideoCompositionDtos.CompleteStoryboardExportRequest request) {
        return videoExportSettingsService.requireVideoExportEnabled().then(currentUserProvider.currentUserId().flatMap(userId ->
                repository.getTask(userId, request.taskId())
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "分镜导出任务不存在")))
                        .flatMap(task -> {
                            if (!"storyboardExport".equals(task.getTaskType())) {
                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "非分镜导出任务"));
                            }
                            if (STATUS_SUCCEEDED.equals(task.getStatus())) {
                                return taskResponse(task);
                            }
                            return persistenceService.getMediaInfoForUser(userId, request.storageKey(), MediaAccessService.Purpose.PREVIEW)
                                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "成片视频不存在或无权访问")))
                                    .flatMap(media -> {
                                        JSONObject result = new JSONObject();
                                        result.put("storageKey", media.storageKey());
                                        result.put("url", media.url());
                                        result.put("bytes", media.bytes());
                                        result.put("mimeType", media.mimeType());
                                        result.put("width", request.width());
                                        result.put("height", request.height());
                                        result.put("durationMs", request.durationMs());
                                        result.put("objectStorage", JSON.toJSON(media.objectStorage()));
                                        return repository.completeStoryboardExport(userId, task.getId(), result.toJSONString())
                                                .then(repository.getTask(userId, task.getId()))
                                                .flatMap(this::taskResponse);
                                    });
                        })));
    }

    /**
     * 直接保存浏览器端本地合成并经用户预览确认后上传的分镜成片。
     *
     * @param request 已上传成片元数据保存请求
     * @return 已完成的成片记录响应
     */
    public Mono<VideoCompositionDtos.VideoCompositionTaskResponse> saveStoryboardExport(
            VideoCompositionDtos.SaveStoryboardExportRequest request) {
        String normalizedEpisodeId = normalizeEpisodeId(request.episodeId());
        return videoExportSettingsService.requireVideoExportEnabled().then(currentUserProvider.currentUserId().flatMap(userId ->
                persistenceService.requireStorageWritable(userId)
                        .then(comicDramaRepository.getProject(userId, request.projectId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在"))))
                        .then(Mono.defer(() -> normalizedEpisodeId == null ? Mono.empty() : scriptService.getProject(request.projectId())
                                .flatMap(script -> script.episodes().stream().anyMatch(ep -> normalizedEpisodeId.equals(ep.id()))
                                        ? Mono.empty()
                                        : Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "所选分集不存在")))))
                        .then(Mono.defer(() -> persistenceService.getMediaInfoForUser(userId, request.storageKey(), MediaAccessService.Purpose.PREVIEW)
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "成片视频不存在或无权访问")))))
                        .flatMap(media -> {
                            JSONObject inputSnapshot = new JSONObject();
                            inputSnapshot.put("projectId", request.projectId());
                            if (normalizedEpisodeId != null) {
                                inputSnapshot.put("episodeId", normalizedEpisodeId);
                            }
                            JSONObject result = new JSONObject();
                            result.put("storageKey", media.storageKey());
                            result.put("url", media.url());
                            result.put("bytes", media.bytes());
                            result.put("mimeType", media.mimeType());
                            result.put("width", request.width());
                            result.put("height", request.height());
                            result.put("durationMs", request.durationMs());
                            result.put("objectStorage", JSON.toJSON(media.objectStorage()));
                            VideoCompositionTask task = new VideoCompositionTask();
                            task.setId(UUID.randomUUID().toString());
                            task.setUserId(userId);
                            task.setStatus(STATUS_SUCCEEDED);
                            task.setProgress(100);
                            task.setTaskType("storyboardExport");
                            task.setProjectId(request.projectId());
                            task.setSourceStorageKeys("[]");
                            task.setInputSnapshot(inputSnapshot.toJSONString());
                            task.setResultData(result.toJSONString());
                            task.setErrorMessage("");
                            log.info("保存浏览器端上传的分镜成片: taskId={}, projectId={}, episodeId={}, storageKey={}",
                                    task.getId(), request.projectId(), normalizedEpisodeId, media.storageKey());
                            return repository.createCompletedStoryboardExport(task)
                                    .then(repository.getTask(userId, task.getId()))
                                    .flatMap(this::taskResponse);
                        })));
    }

    /**
     * 查询项目或指定分集最近已保存的导出成片。
     *
     * @param projectId 项目标识
     * @param episodeId 分集标识，为空或 "all" 时查询全集成片
     * @return 最近已保存成片记录
     */
    public Mono<VideoCompositionDtos.VideoCompositionTaskResponse> getLatestStoryboardExport(String projectId, String episodeId) {
        String normalizedEpisodeId = normalizeEpisodeId(episodeId);
        return currentUserProvider.currentUserId().flatMap(userId -> comicDramaRepository.getProject(userId, projectId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                .then(repository.getLatestStoryboardExport(userId, projectId, normalizedEpisodeId))
                .flatMap(this::taskResponse));
    }

    /** 规范化分集标识：空白或 "all" 统一转为 null，表示全部分集。 */
    private String normalizeEpisodeId(String episodeId) {
        if (!StringUtils.hasText(episodeId)) {
            return null;
        }
        String trimmed = episodeId.trim();
        return "all".equals(trimmed) ? null : trimmed;
    }

    /**
     * 验证导出任务归属与完成状态后读取媒体键。
     *
     * @param taskId 导出任务标识
     * @return 成片媒体键
     */
    public Mono<String> getStoryboardExportStorageKey(String taskId) {
        return videoExportSettingsService.requireVideoExportEnabled().then(currentUserProvider.currentUserId().flatMap(userId -> repository.getTask(userId, taskId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "分镜导出任务不存在")))
                .map(task -> {
                    if (!"storyboardExport".equals(task.getTaskType()) || !STATUS_SUCCEEDED.equals(task.getStatus())) {
                        throw new BusinessException(ErrorCode.BUSINESS_ERROR, "分镜视频尚未导出完成");
                    }
                    String key = parseJsonObject(task.getResultData()).getString("storageKey");
                    if (!StringUtils.hasText(key)) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "分镜视频媒体不存在");
                    return key;
                })));
    }

    /**
     * 查询当前用户的任务。
     *
     * @param taskId String 任务ID
     * @return Mono<VideoCompositionTaskResponse> 任务响应
     */
    public Mono<VideoCompositionDtos.VideoCompositionTaskResponse> getTask(String taskId) {
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getTask(userId, taskId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.videoCompositionTaskNotFound"))))
                        .flatMap(this::taskResponse));
    }

    /**
     * 取消当前用户的任务。
     *
     * @param taskId String 任务ID
     * @return Mono<VideoCompositionTaskResponse> 已取消或原任务响应
     */
    public Mono<VideoCompositionDtos.VideoCompositionTaskResponse> cancelTask(String taskId) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getTask(userId, taskId)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.videoCompositionTaskNotFound"))))
                .flatMap(task -> {
                    if (isTerminal(task.getStatus())) {
                        return taskResponse(task);
                    }
                    return repository.cancelTask(userId, taskId)
                            .then(repository.getTask(userId, taskId))
                            .flatMap(this::taskResponse);
                }));
    }

    /** 将已保存的数据冻结为项目绝对时间轴快照。 */
    private StoryboardExportSnapshot buildStoryboardSnapshot(String projectId, String episodeId,
            ComicDramaDtos.ProductionSettings settings, List<ComicDramaDtos.Shot> sourceShots,
            List<ComicDramaDtos.MediaResult> mediaResults, List<ComicDramaDtos.VoiceTrack> voiceTracks,
            List<ComicDramaDtos.TimelineText> timelineTexts, List<ScriptDtos.EpisodeSummary> episodes) {
        if (episodeId != null && episodes.stream().noneMatch(item -> episodeId.equals(item.id()))) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "所选分集不存在");
        }
        List<ComicDramaDtos.Shot> ordered = sourceShots.stream()
                .sorted(Comparator.comparingInt(ComicDramaDtos.Shot::sortOrder)).toList();
        List<StoryboardExportSnapshot.Shot> shots = new java.util.ArrayList<>();
        long cursor = 0;
        long selectedDuration = 0;
        for (ComicDramaDtos.Shot shot : ordered) {
            ComicDramaDtos.MediaResult media = mediaResults.stream()
                    .filter(item -> "shot".equals(item.targetType()) && shot.id().equals(item.targetId())
                            && "video".equals(item.mediaType()))
                    .findFirst().orElse(null);
            JSONObject result = media == null ? null : media.resultData();
            JSONObject item = result == null ? null : result.getJSONObject("item");
            if (item == null && result != null && result.getJSONArray("items") != null
                    && !result.getJSONArray("items").isEmpty()) {
                item = result.getJSONArray("items").getJSONObject(0);
            }
            boolean selected = episodeId == null || episodeId.equals(shot.sourceEpisodeId());
            String storageKey = media != null && ("completed".equals(media.status()) || "needsUpdate".equals(media.status()))
                    && item != null ? item.getString("storageKey") : null;
            if (selected && media != null && ("completed".equals(media.status()) || "needsUpdate".equals(media.status()))
                    && storageKey == null && item != null && StringUtils.hasText(item.getString("url"))) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, "镜头视频尚未保存到媒体库，无法导出: " + shot.shotNumber());
            }
            long duration = item != null && item.getLongValue("durationMs") > 0
                    ? item.getLongValue("durationMs") : shot.durationSeconds().multiply(BigDecimal.valueOf(1000)).longValue();
            if (item != null && item.getLongValue("durationMs") < 1) {
                Object rawDuration = item.get("duration");
                if (rawDuration instanceof Number number && number.doubleValue() > 0) {
                    duration = Math.round(number.doubleValue() * 1000);
                }
            }
            shots.add(new StoryboardExportSnapshot.Shot(shot.id(), storageKey, cursor, duration, selected));
            cursor += duration;
            if (selected) selectedDuration += duration;
        }
        if (selectedDuration < 1) throw new BusinessException(ErrorCode.PARAM_INVALID, "当前导出范围没有镜头");
        long maximum = Math.max(1, properties.getAi().getVideoComposition().getMaximumTotalDurationSeconds()) * 1000L;
        if (selectedDuration > maximum) throw new BusinessException(ErrorCode.PARAM_INVALID, "导出时长不能超过10分钟");
        List<StoryboardExportSnapshot.Text> texts = timelineTexts.stream()
                .map(item -> new StoryboardExportSnapshot.Text(item.id(), item.content(), item.startMs(), item.endMs(),
                        item.trackNumber(), item.positionX().doubleValue(), item.positionY().doubleValue(),
                        item.fontSize(), item.fontFamily(), item.color(), item.alignment(), item.backgroundColor())).toList();
        List<StoryboardExportSnapshot.Audio> audio = voiceTracks.stream()
                .filter(item -> StringUtils.hasText(item.audioStorageKey()) && item.timelineStartMs() != null
                        && item.trimStartMs() != null && item.trimEndMs() != null)
                .map(item -> new StoryboardExportSnapshot.Audio(item.id(), item.audioStorageKey(),
                        item.timelineStartMs(), item.trimStartMs(), item.trimEndMs())).toList();
        return new StoryboardExportSnapshot(projectId, episodeId, settings.aspectRatio(), shots, texts, audio);
    }

    private Mono<VideoCompositionDtos.VideoCompositionTaskResponse> taskResponse(VideoCompositionTask task) {
        JSONObject resultData = parseJsonObject(task.getResultData());
        JSONObject inputSnapshot = "storyboardExport".equals(task.getTaskType())
                ? parseJsonObject(task.getInputSnapshot()) : new JSONObject();
        List<String> keys = "storyboardExport".equals(task.getTaskType()) ? List.of() : parseSourceStorageKeysSafe(task.getSourceStorageKeys());
        return mediaAccessService.signJson(resultData, MediaAccessService.Purpose.PREVIEW)
                .defaultIfEmpty(resultData)
                .map(signed -> new VideoCompositionDtos.VideoCompositionTaskResponse(
                        task.getId(), task.getStatus(), task.getProgress(), keys, signed, inputSnapshot,
                        task.getErrorMessage(), SystemMessage.stored(task.getErrorMessageKey(), task.getErrorMessageArguments()),
                        formatTime(task.getStartedAt()), formatTime(task.getCompletedAt()),
                        formatTime(task.getCreatedAt()), formatTime(task.getUpdatedAt())
                ));
    }

    private List<String> parseSourceStorageKeysSafe(String raw) {
        try {
            List<String> list = JSON.parseArray(raw, String.class);
            return list == null ? List.of() : list;
        } catch (Exception ignored) {
            return List.of();
        }
    }

    private boolean isTerminal(String status) {
        return STATUS_SUCCEEDED.equals(status) || STATUS_FAILED.equals(status) || STATUS_CANCELED.equals(status);
    }

    private JSONObject parseJsonObject(String value) {
        try {
            JSONObject result = JSON.parseObject(value);
            return result == null ? new JSONObject() : result;
        } catch (Exception exception) {
            return new JSONObject();
        }
    }

    private String formatTime(OffsetDateTime value) {
        return value == null ? null : DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value);
    }
}
