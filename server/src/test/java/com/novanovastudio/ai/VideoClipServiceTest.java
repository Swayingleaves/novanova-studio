package com.novanovastudio.ai;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.VideoExportSettingsDtos;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.VideoExportSettingsService;
import com.novanovastudio.storage.MediaAccessService;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import reactor.core.Disposable;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;
import reactor.test.StepVerifier;

/**
 * 视频时间裁剪服务单元测试。
 */
class VideoClipServiceTest {

    private static final Long USER_ID = 42L;
    private static final Long OTHER_USER_ID = 43L;
    private static final String SOURCE_KEY = "video:source-1";
    private static final String SOURCE_URL = "https://cdn.example.com/source.mp4";

    private VideoClipService createService(
            AiHttpClient httpClient,
            PersistenceService persistenceService,
            NovanovaProperties properties,
            VideoExportSettingsDtos.VideoExportSettings settings) {
        VideoExportSettingsService settingsService = Mockito.mock(VideoExportSettingsService.class);
        Mockito.when(settingsService.getSettings()).thenReturn(Mono.just(settings));
        return new VideoClipService(httpClient, persistenceService, properties, settingsService);
    }

    @Test
    void shouldRejectWhenVideoClipDisabled() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoExportSettingsDtos.VideoExportSettings disabledSettings =
                new VideoExportSettingsDtos.VideoExportSettings(true, false, 2, 1, 180, 2, 120);
        VideoClipService service = createService(httpClient, persistenceService, new NovanovaProperties(), disabledSettings);

        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 0L, 1000L))
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.videoClipDisabled".equals(business.getSystemMessage().key()))
                .verify();

        Mockito.verifyNoInteractions(persistenceService, httpClient);
    }

    @Test
    void shouldRejectNonVideoMimeType() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoClipService service = createService(
                httpClient, persistenceService, new NovanovaProperties(), VideoExportSettingsDtos.VideoExportSettings.defaults());

        PersistenceDtos.UploadedMediaResponse imageMedia = new PersistenceDtos.UploadedMediaResponse(
                SOURCE_KEY, SOURCE_URL, 1024L, "image/png", 1280, 720, null, null);
        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, SOURCE_KEY, MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(imageMedia));

        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 0L, 1000L))
                .expectErrorSatisfies(error -> {
                    Assertions.assertInstanceOf(BusinessException.class, error);
                    Assertions.assertEquals(ErrorCode.PARAM_INVALID, ((BusinessException) error).getCode());
                })
                .verify();
        Mockito.verifyNoInteractions(httpClient);
    }

    @Test
    void shouldRejectInvalidTrimRangesAndDurationExceeded() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoExportSettingsDtos.VideoExportSettings shortLimitSettings =
                new VideoExportSettingsDtos.VideoExportSettings(true, true, 2, 1, 3, 2, 120);
        VideoClipService service = createService(
                httpClient, persistenceService, new NovanovaProperties(), shortLimitSettings);

        PersistenceDtos.UploadedMediaResponse videoMedia = new PersistenceDtos.UploadedMediaResponse(
                SOURCE_KEY, SOURCE_URL, 20480L, "video/mp4", 1280, 720, 5000, null);
        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, SOURCE_KEY, MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(videoMedia));

        // start < 0
        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, -100L, 1000L))
                .expectError(BusinessException.class)
                .verify();

        // end <= start
        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 2000L, 2000L))
                .expectError(BusinessException.class)
                .verify();

        // duration < 100ms
        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 1000L, 1050L))
                .expectError(BusinessException.class)
                .verify();

        // start >= recordedDuration
        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 5000L, 5500L))
                .expectError(BusinessException.class)
                .verify();

        // duration > configured max 3s (4000ms > 3000ms)
        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 500L, 4500L))
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.videoClipDurationExceeded".equals(business.getSystemMessage().key()))
                .verify();

        Mockito.verifyNoInteractions(httpClient);
    }

    @Test
    void shouldReturnOriginalMediaWhenTrimmingFullRange() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoClipService service = createService(
                httpClient, persistenceService, new NovanovaProperties(), VideoExportSettingsDtos.VideoExportSettings.defaults());

        PersistenceDtos.UploadedMediaResponse thirdPartyVideo = new PersistenceDtos.UploadedMediaResponse(
                SOURCE_KEY, SOURCE_URL, 20480L, "video/mp4", 1280, 720, 5000, null);
        PersistenceDtos.UploadedMediaResponse previewVideo = new PersistenceDtos.UploadedMediaResponse(
                SOURCE_KEY, "https://cdn.example.com/preview.mp4", 20480L, "video/mp4", 1280, 720, 5000, null);

        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, SOURCE_KEY, MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(thirdPartyVideo));
        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, SOURCE_KEY, MediaAccessService.Purpose.PREVIEW))
                .thenReturn(Mono.just(previewVideo));

        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 0L, 5000L))
                .expectNext(previewVideo)
                .verifyComplete();

        Mockito.verifyNoInteractions(httpClient);
    }

    @Test
    void shouldReuseExistingDerivedMedia() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoClipService service = createService(
                httpClient, persistenceService, new NovanovaProperties(), VideoExportSettingsDtos.VideoExportSettings.defaults());

        String derivedKey = VideoClipService.derivedStorageKey(SOURCE_KEY, 500L, 2500L);
        PersistenceDtos.UploadedMediaResponse sourceVideo = new PersistenceDtos.UploadedMediaResponse(
                SOURCE_KEY, SOURCE_URL, 20480L, "video/mp4", 1280, 720, 5000, null);
        PersistenceDtos.UploadedMediaResponse existingDerived = new PersistenceDtos.UploadedMediaResponse(
                derivedKey, "https://cdn.example.com/derived.mp4", 10240L, "video/mp4", 1280, 720, 2000, null);

        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, SOURCE_KEY, MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(sourceVideo));
        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, derivedKey, MediaAccessService.Purpose.PREVIEW))
                .thenReturn(Mono.just(existingDerived));

        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 500L, 2500L))
                .expectNext(existingDerived)
                .verifyComplete();

        Mockito.verifyNoInteractions(httpClient);
    }

    @Test
    void shouldEnforceUserAndGlobalConcurrencyLimitsWithoutLeakingSlots() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoExportSettingsDtos.VideoExportSettings tightSettings =
                new VideoExportSettingsDtos.VideoExportSettings(true, true, 1, 1, 180, 2, 120);
        VideoClipService service = createService(httpClient, persistenceService, new NovanovaProperties(), tightSettings);

        PersistenceDtos.UploadedMediaResponse sourceVideo = new PersistenceDtos.UploadedMediaResponse(
                SOURCE_KEY, SOURCE_URL, 20480L, "video/mp4", 1280, 720, 5000, null);
        Mockito.when(persistenceService.getMediaInfoForUser(USER_ID, SOURCE_KEY, MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(sourceVideo));
        Mockito.when(persistenceService.getMediaInfoForUser(OTHER_USER_ID, SOURCE_KEY, MediaAccessService.Purpose.THIRD_PARTY))
                .thenReturn(Mono.just(sourceVideo));
        Mockito.when(persistenceService.getMediaInfoForUser(Mockito.anyLong(), Mockito.startsWith("video-clip:"), Mockito.eq(MediaAccessService.Purpose.PREVIEW)))
                .thenReturn(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "not found")));

        Sinks.One<AiHttpClient.RemoteMediaFile> pendingDownload = Sinks.one();
        Mockito.when(httpClient.downloadRemoteMediaToFile(Mockito.anyString(), Mockito.anyString(), Mockito.any(), Mockito.anyLong()))
                .thenReturn(pendingDownload.asMono());

        Disposable firstTask = service.clipVideo(USER_ID, SOURCE_KEY, 500L, 1500L).subscribe(ignored -> {}, ignored -> {});
        Assertions.assertEquals(1, service.activeGlobalClipCount());
        Assertions.assertEquals(1, service.activeUserClipCount(USER_ID));

        // 同一用户并发发起第二个不同区间任务，应被单用户并发上限拒绝
        StepVerifier.create(service.clipVideo(USER_ID, SOURCE_KEY, 1000L, 2000L))
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.videoClipUserConcurrencyExceeded".equals(business.getSystemMessage().key()))
                .verify();

        // 其他用户并发发起任务，应被全站并发上限 1 拒绝，且不能泄漏该用户槽位
        StepVerifier.create(service.clipVideo(OTHER_USER_ID, SOURCE_KEY, 1000L, 2000L))
                .expectErrorMatches(error -> error instanceof BusinessException business
                        && "business.videoClipServerBusy".equals(business.getSystemMessage().key()))
                .verify();
        Assertions.assertEquals(0, service.activeUserClipCount(OTHER_USER_ID));

        // 首个任务失败结束后，等待 boundedElastic 清理完成，全站和用户槽位必须归零
        pendingDownload.tryEmitError(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, "aborted"));
        long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(3);
        while ((service.activeGlobalClipCount() > 0 || service.activeUserClipCount(USER_ID) > 0)
                && System.nanoTime() < deadline) {
            try {
                Thread.sleep(10);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        firstTask.dispose();
        Assertions.assertEquals(0, service.activeGlobalClipCount());
        Assertions.assertEquals(0, service.activeUserClipCount(USER_ID));
    }

    @Test
    void shouldBuildFrameAccurateFfmpegCommandWithConfiguredThreads() {
        NovanovaProperties properties = new NovanovaProperties();
        properties.getAi().getVideoComposition().setFfmpegExecutable("ffmpeg-bin");
        VideoClipService service = createService(
                Mockito.mock(AiHttpClient.class),
                Mockito.mock(PersistenceService.class),
                properties,
                VideoExportSettingsDtos.VideoExportSettings.defaults());

        List<String> command = service.buildFfmpegCommand(
                Path.of("input.mp4"),
                Path.of("output.mp4"),
                1250L,
                2500L,
                3);

        Assertions.assertEquals("ffmpeg-bin", command.getFirst());
        Assertions.assertTrue(command.containsAll(List.of(
                "-ss", "1.250",
                "-t", "2.500",
                "-map", "0:v:0",
                "-map", "0:a?",
                "-threads", "3",
                "-c:v", "libx264",
                "-c:a", "aac",
                "-movflags", "+faststart")));

        VideoClipService.VideoProbe probe = VideoClipService.parseProbeOutput("""
                {
                  "streams": [
                    {"codec_type": "video", "width": 1920, "height": 1080}
                  ],
                  "format": {"duration": "2.500000"}
                }
                """);
        Assertions.assertEquals(1920, probe.width());
        Assertions.assertEquals(1080, probe.height());
        Assertions.assertEquals(2500L, probe.durationMs());
    }
}
