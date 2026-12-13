package com.novanovastudio.ai;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.storage.MediaAccessService;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 视频时间裁剪服务单元测试。
 */
class VideoClipServiceTest {

    private static final Long USER_ID = 42L;
    private static final String SOURCE_KEY = "video:source-1";
    private static final String SOURCE_URL = "https://cdn.example.com/source.mp4";

    private VideoClipService createService(AiHttpClient httpClient, PersistenceService persistenceService, NovanovaProperties properties) {
        return new VideoClipService(httpClient, persistenceService, properties);
    }

    @Test
    void shouldRejectNonVideoMimeType() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoClipService service = createService(httpClient, persistenceService, new NovanovaProperties());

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
    void shouldRejectInvalidTrimRanges() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoClipService service = createService(httpClient, persistenceService, new NovanovaProperties());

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

        Mockito.verifyNoInteractions(httpClient);
    }

    @Test
    void shouldReturnOriginalMediaWhenTrimmingFullRange() {
        AiHttpClient httpClient = Mockito.mock(AiHttpClient.class);
        PersistenceService persistenceService = Mockito.mock(PersistenceService.class);
        VideoClipService service = createService(httpClient, persistenceService, new NovanovaProperties());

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
        VideoClipService service = createService(httpClient, persistenceService, new NovanovaProperties());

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
    void shouldBuildFrameAccurateFfmpegCommandWithOptionalAudioStream() {
        NovanovaProperties properties = new NovanovaProperties();
        properties.getAi().getVideoComposition().setFfmpegExecutable("ffmpeg-bin");
        VideoClipService service = createService(
                Mockito.mock(AiHttpClient.class),
                Mockito.mock(PersistenceService.class),
                properties);

        List<String> command = service.buildFfmpegCommand(
                Path.of("input.mp4"),
                Path.of("output.mp4"),
                1250L,
                2500L);

        Assertions.assertEquals("ffmpeg-bin", command.getFirst());
        Assertions.assertTrue(command.containsAll(List.of(
                "-ss", "1.250",
                "-t", "2.500",
                "-map", "0:v:0",
                "-map", "0:a?",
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
