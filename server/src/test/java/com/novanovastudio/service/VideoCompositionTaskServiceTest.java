package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.MediaAccessTestSupport;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.VideoCompositionDtos;
import com.novanovastudio.entity.VideoCompositionTask;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.repository.VideoCompositionTaskRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

/**
 * 分镜成片按分集保存与查询单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 10:00
 */
class VideoCompositionTaskServiceTest {

    /** 任务仓储。 */
    private VideoCompositionTaskRepository repository;

    /** 当前用户提供器。 */
    private CurrentUserProvider currentUserProvider;

    /** 媒体持久化服务。 */
    private PersistenceService persistenceService;

    /** 漫剧仓储。 */
    private ComicDramaRepository comicDramaRepository;

    /** 剧本服务。 */
    private ScriptService scriptService;

    /** 导出开关服务。 */
    private VideoExportSettingsService videoExportSettingsService;

    /** 被测服务。 */
    private VideoCompositionTaskService service;

    /**
     * 初始化测试替身与被测服务。
     */
    @BeforeEach
    void setUp() {
        repository = mock(VideoCompositionTaskRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        persistenceService = mock(PersistenceService.class);
        comicDramaRepository = mock(ComicDramaRepository.class);
        scriptService = mock(ScriptService.class);
        videoExportSettingsService = mock(VideoExportSettingsService.class);
        service = new VideoCompositionTaskService(
                repository,
                currentUserProvider,
                persistenceService,
                comicDramaRepository,
                scriptService,
                mock(ComicDramaService.class),
                new NovanovaProperties(),
                MediaAccessTestSupport.echo(),
                videoExportSettingsService);
        when(videoExportSettingsService.requireVideoExportEnabled()).thenReturn(Mono.empty());
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(9L));
        when(persistenceService.requireStorageWritable(9L)).thenReturn(Mono.empty());
    }

    /**
     * 保存浏览器端上传的成片时应校验项目、分集与媒体归属，并写入已完成记录。
     */
    @Test
    void shouldSaveCompletedStoryboardExportForEpisode() {
        ComicDramaRepository.ProjectRecord project = new ComicDramaRepository.ProjectRecord(
                "proj-1", 9L, "测试漫剧", "draft", 1L, 1, OffsetDateTime.now(), OffsetDateTime.now());
        ScriptDtos.ProjectDetail script = mock(ScriptDtos.ProjectDetail.class);
        when(script.episodes()).thenReturn(List.of(new ScriptDtos.EpisodeSummary(
                "ep-1", 1, "第一集", "", "", "", "", "", 60, "draft", 0)));
        when(comicDramaRepository.getProject(9L, "proj-1")).thenReturn(Mono.just(project));
        when(scriptService.getProject("proj-1")).thenReturn(Mono.just(script));
        PersistenceDtos.UploadedMediaResponse mediaInfo = new PersistenceDtos.UploadedMediaResponse(
                "video/ep1.mp4", "https://cdn.example/video/ep1.mp4", 102400L, "video/mp4", 1280, 720, 15000, null);
        when(persistenceService.getMediaInfoForUser(9L, "video/ep1.mp4", MediaAccessService.Purpose.PREVIEW))
                .thenReturn(Mono.just(mediaInfo));

        AtomicReference<VideoCompositionTask> savedRef = new AtomicReference<>();
        when(repository.createCompletedStoryboardExport(any())).thenAnswer(invocation -> {
            savedRef.set(invocation.getArgument(0));
            return Mono.empty();
        });
        when(repository.getTask(eq(9L), any())).thenAnswer(invocation -> Mono.just(savedRef.get()));

        VideoCompositionDtos.VideoCompositionTaskResponse response = service.saveStoryboardExport(
                new VideoCompositionDtos.SaveStoryboardExportRequest("proj-1", "ep-1", "video/ep1.mp4", 1280, 720, 15000))
                .block();

        assertEquals("succeeded", response.status());
        assertEquals(100, response.progress());
        assertEquals("video/ep1.mp4", response.resultData().getString("storageKey"));
        assertEquals(15000, response.resultData().getIntValue("durationMs"));
        JSONObject snapshot = JSON.parseObject(savedRef.get().getInputSnapshot());
        assertEquals("proj-1", snapshot.getString("projectId"));
        assertEquals("ep-1", snapshot.getString("episodeId"));
    }

    /**
     * 按分集查询最近成片时应隔离不同分集，且 "all" 与空白参数统一归一化为 null。
     */
    @Test
    void shouldIsolateLatestStoryboardExportByEpisode() {
        ComicDramaRepository.ProjectRecord project = new ComicDramaRepository.ProjectRecord(
                "proj-1", 9L, "测试漫剧", "draft", 1L, 1, OffsetDateTime.now(), OffsetDateTime.now());
        when(comicDramaRepository.getProject(9L, "proj-1")).thenReturn(Mono.just(project));
        when(repository.getLatestStoryboardExport(eq(9L), eq("proj-1"), any())).thenReturn(Mono.empty());

        service.getLatestStoryboardExport("proj-1", "ep-2").block();
        service.getLatestStoryboardExport("proj-1", "all").block();
        service.getLatestStoryboardExport("proj-1", " ").block();

        verify(repository).getLatestStoryboardExport(9L, "proj-1", "ep-2");
        verify(repository, org.mockito.Mockito.times(2)).getLatestStoryboardExport(eq(9L), eq("proj-1"), isNull());
    }

    /**
     * 保存时若漫剧项目不存在或媒体不存在，应抛出业务异常。
     */
    @Test
    void shouldRejectSaveWhenProjectOrMediaMissing() {
        when(comicDramaRepository.getProject(9L, "missing")).thenReturn(Mono.empty());
        assertThrows(BusinessException.class, () -> service.saveStoryboardExport(
                new VideoCompositionDtos.SaveStoryboardExportRequest("missing", null, "video/ep1.mp4", 1280, 720, 5000))
                .block());

        ComicDramaRepository.ProjectRecord project = new ComicDramaRepository.ProjectRecord(
                "proj-1", 9L, "测试漫剧", "draft", 1L, 1, OffsetDateTime.now(), OffsetDateTime.now());
        when(comicDramaRepository.getProject(9L, "proj-1")).thenReturn(Mono.just(project));
        when(persistenceService.getMediaInfoForUser(9L, "video/missing.mp4", MediaAccessService.Purpose.PREVIEW))
                .thenReturn(Mono.empty());
        assertThrows(BusinessException.class, () -> service.saveStoryboardExport(
                new VideoCompositionDtos.SaveStoryboardExportRequest("proj-1", null, "video/missing.mp4", 1280, 720, 5000))
                .block());
    }
}
