package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.VideoExportSettingsDtos;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.service.VideoExportSettingsService;
import com.novanovastudio.storage.MediaAccessService;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 视频时间裁剪和派生媒体存储服务。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-13 00:00:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class VideoClipService {

    /** 派生处理版本，变更编码参数时同步递增。 */
    private static final String CLIP_VERSION = "1";
    /** 最短允许裁剪时长（毫秒）。 */
    private static final long MINIMUM_CLIP_MS = 100L;
    /** 派生视频最大输入字节数（500MB）。 */
    private static final long MAXIMUM_VIDEO_BYTES = 500L * 1024 * 1024;
    /** FFprobe 探测最长等待时间（秒）。 */
    private static final long PROBE_TIMEOUT_SECONDS = 30L;

    private final AiHttpClient aiHttpClient;
    private final PersistenceService persistenceService;
    private final NovanovaProperties properties;
    private final VideoExportSettingsService videoExportSettingsService;
    /** 同一用户和裁剪区间的并发生成共享一个任务，避免重复转码。 */
    private final ConcurrentMap<String, Mono<PersistenceDtos.UploadedMediaResponse>> inFlightClips = new ConcurrentHashMap<>();
    /** 全站当前执行中的视频裁剪任务数。 */
    private final AtomicInteger activeGlobalClips = new AtomicInteger(0);
    /** 单用户当前执行中的视频裁剪任务数。 */
    private final ConcurrentMap<Long, AtomicInteger> activeUserClips = new ConcurrentHashMap<>();

    /** 视频探测元信息。 */
    record VideoProbe(Integer width, Integer height, long durationMs) {
    }

    /** FFmpeg 执行结果元信息。 */
    private record TrimmedVideoOutput(Integer width, Integer height, Integer durationMs) {
    }

    /**
     * 按起止区间裁剪视频并生成独立视频媒体记录，返回供前端预览使用的媒体信息。
     *
     * @param userId Long 当前用户ID
     * @param storageKey String 原始视频存储键
     * @param trimStartMs Long 裁剪起始位置（毫秒）
     * @param trimEndMs Long 裁剪结束位置（毫秒）
     * @return Mono&lt;UploadedMediaResponse&gt; 裁剪后的视频媒体记录
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> clipVideo(Long userId, String storageKey,
                                                                 Long trimStartMs, Long trimEndMs) {
        return videoExportSettingsService.getSettings()
                .flatMap(settings -> {
                    if (!settings.videoClipEnabled()) {
                        return Mono.error(new BusinessException(
                                ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoClipDisabled")));
                    }
                    return persistenceService.getMediaInfoForUser(userId, storageKey, MediaAccessService.Purpose.THIRD_PARTY)
                            .flatMap(media -> resolveClippedMedia(
                                    userId, media, trimStartMs, trimEndMs, MediaAccessService.Purpose.PREVIEW, settings));
                });
    }

    /** 校验区间并复用或创建裁剪后的派生视频，按目标用途返回媒体响应。 */
    private Mono<PersistenceDtos.UploadedMediaResponse> resolveClippedMedia(
            Long userId,
            PersistenceDtos.UploadedMediaResponse media,
            Long trimStartMs,
            Long trimEndMs,
            MediaAccessService.Purpose purpose,
            VideoExportSettingsDtos.VideoExportSettings settings) {
        if (!isVideoMimeType(media.mimeType())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.trimmedVideoMustBeVideoMedia")));
        }
        long recordedDuration = media.durationMs() == null ? 0L : media.durationMs().longValue();
        long startMs = trimStartMs == null ? 0L : trimStartMs;
        long endMs = trimEndMs == null ? recordedDuration : trimEndMs;
        log.info("解析视频裁剪参数: userId={}, storageKey={}, recordedDurationMs={}, startMs={}, endMs={}, sourceUrlPresent={}",
                userId, media.storageKey(), recordedDuration, startMs, endMs, StringUtils.hasText(media.url()));

        if (startMs < 0 || endMs <= startMs || (endMs - startMs) < MINIMUM_CLIP_MS) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.invalidVideoTrimRange")));
        }
        if (recordedDuration > 0) {
            if (startMs == 0 && endMs >= recordedDuration) {
                return persistenceService.getMediaInfoForUser(userId, media.storageKey(), purpose);
            }
            if (startMs >= recordedDuration) {
                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                        SystemMessage.of("business.invalidVideoTrimRange")));
            }
        }
        long effectiveRequestEndMs = recordedDuration > 0 ? Math.min(endMs, recordedDuration) : endMs;
        long maxDurationSeconds = Math.max(1, settings.videoClipMaxDurationSeconds());
        if ((effectiveRequestEndMs - startMs) > maxDurationSeconds * 1000L) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.videoClipDurationExceeded", maxDurationSeconds)));
        }
        if (!StringUtils.hasText(media.url()) || !isHttpUrl(media.url())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.sourceVideoHasNoDownloadURL")));
        }

        String derivedKey = derivedStorageKey(media.storageKey(), startMs, endMs);
        log.info("准备解析视频派生媒体: userId={}, derivedStorageKey={}, startMs={}, endMs={}",
                userId, derivedKey, startMs, endMs);
        return persistenceService.getMediaInfoForUser(userId, derivedKey, purpose)
                .flatMap(existing -> {
                    if (!StringUtils.hasText(existing.url()) || !isHttpUrl(existing.url())) {
                        log.info("已存在的视频派生媒体地址无效，重新生成: userId={}, storageKey={}", userId, derivedKey);
                        return Mono.empty();
                    }
                    log.info("复用已存在的视频派生媒体: userId={}, storageKey={}", userId, derivedKey);
                    return Mono.just(existing);
                })
                .onErrorResume(BusinessException.class,
                        exception -> exception.getCode() == ErrorCode.RESOURCE_NOT_FOUND ? Mono.empty() : Mono.error(exception))
                .switchIfEmpty(Mono.defer(() -> {
                    String requestKey = userId + ":" + derivedKey;
                    Mono<PersistenceDtos.UploadedMediaResponse> generation = inFlightClips.computeIfAbsent(requestKey,
                            ignored -> Mono.defer(() -> acquireSlotsAndRun(userId, media, derivedKey, startMs, endMs, settings))
                                    .cache());
                    return generation.doFinally(signal -> inFlightClips.remove(requestKey, generation))
                            .flatMap(ignored -> persistenceService.getMediaInfoForUser(userId, derivedKey, purpose));
                }))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                        SystemMessage.of("business.trimmedVideoHasNoAccessibleURL"))));
    }

    /** 申请单用户和全站并发槽位后执行视频裁剪，并在任意终止信号下释放槽位。 */
    private Mono<PersistenceDtos.UploadedMediaResponse> acquireSlotsAndRun(
            Long userId,
            PersistenceDtos.UploadedMediaResponse media,
            String derivedKey,
            long startMs,
            long endMs,
            VideoExportSettingsDtos.VideoExportSettings settings) {
        if (!tryAcquireUserSlot(userId, settings.videoClipMaxUserConcurrency())) {
            return Mono.error(new BusinessException(
                    ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoClipUserConcurrencyExceeded")));
        }
        if (!tryAcquireGlobalSlot(settings.videoClipMaxConcurrency())) {
            releaseUserSlot(userId);
            return Mono.error(new BusinessException(
                    ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoClipServerBusy")));
        }
        return createAndStore(userId, media, derivedKey, startMs, endMs, settings)
                .doFinally(signal -> releaseSlots(userId));
    }

    boolean tryAcquireUserSlot(Long userId, int limit) {
        int max = Math.max(1, limit);
        boolean[] acquired = {false};
        activeUserClips.compute(userId, (key, existing) -> {
            int current = existing == null ? 0 : existing.get();
            if (current >= max) {
                return existing;
            }
            acquired[0] = true;
            if (existing == null) {
                return new AtomicInteger(1);
            }
            existing.incrementAndGet();
            return existing;
        });
        return acquired[0];
    }

    void releaseUserSlot(Long userId) {
        activeUserClips.computeIfPresent(userId, (key, existing) -> {
            int remaining = existing.decrementAndGet();
            return remaining <= 0 ? null : existing;
        });
    }

    boolean tryAcquireGlobalSlot(int limit) {
        int max = Math.max(1, limit);
        while (true) {
            int current = activeGlobalClips.get();
            if (current >= max) {
                return false;
            }
            if (activeGlobalClips.compareAndSet(current, current + 1)) {
                return true;
            }
        }
    }

    void releaseGlobalSlot() {
        activeGlobalClips.updateAndGet(current -> Math.max(0, current - 1));
    }

    void releaseSlots(Long userId) {
        releaseUserSlot(userId);
        releaseGlobalSlot();
    }

    int activeGlobalClipCount() {
        return activeGlobalClips.get();
    }

    int activeUserClipCount(Long userId) {
        AtomicInteger counter = activeUserClips.get(userId);
        return counter == null ? 0 : counter.get();
    }

    /** 创建并保存派生视频，usingWhen 保证临时目录在所有终止信号下清理。 */
    private Mono<PersistenceDtos.UploadedMediaResponse> createAndStore(
            Long userId,
            PersistenceDtos.UploadedMediaResponse media,
            String derivedKey,
            long startMs,
            long endMs,
            VideoExportSettingsDtos.VideoExportSettings settings) {
        log.info("开始创建视频派生媒体: userId={}, sourceStorageKey={}, derivedStorageKey={}, startMs={}, endMs={}",
                userId, media.storageKey(), derivedKey, startMs, endMs);
        return Mono.usingWhen(
                Mono.fromCallable(() -> Files.createTempDirectory("novanova-video-clip-"))
                        .subscribeOn(Schedulers.boundedElastic()),
                directory -> {
                    Path input = directory.resolve("source" + extension(media.mimeType()));
                    Path output = directory.resolve("video-clip.mp4");
                    return aiHttpClient.downloadRemoteMediaToFile(media.url(), media.mimeType(), input, MAXIMUM_VIDEO_BYTES)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR,
                                    SystemMessage.of("business.sourceVideoDownloadReturnedNoFile"))))
                            .flatMap(downloaded -> {
                                log.info("源视频下载完成: userId={}, storageKey={}, bytes={}, mimeType={}",
                                        userId, media.storageKey(), downloaded.bytes(), downloaded.mimeType());
                                return Mono.fromCallable(() -> trimWithFfmpeg(input, output, media, startMs, endMs, settings))
                                        .subscribeOn(Schedulers.boundedElastic());
                            })
                            .flatMap(trimmed -> persistenceService.storeDerivedMediaFileForUser(
                                    userId,
                                    derivedKey,
                                    "video",
                                    "video-clip.mp4",
                                    "video/mp4",
                                    output,
                                    trimmed.width(),
                                    trimmed.height(),
                                    trimmed.durationMs()))
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                    SystemMessage.of("business.trimmedVideoUploadReturnedNoMediaRecord"))))
                            .doOnSuccess(stored -> log.info("视频派生媒体保存成功: userId={}, storageKey={}, bytes={}, width={}, height={}, durationMs={}",
                                    userId, derivedKey, stored.bytes(), stored.width(), stored.height(), stored.durationMs()));
                },
                directory -> Mono.fromRunnable(() -> deleteDirectory(directory)).subscribeOn(Schedulers.boundedElastic()),
                (directory, exception) -> Mono.fromRunnable(() -> deleteDirectory(directory)).subscribeOn(Schedulers.boundedElastic()),
                directory -> Mono.fromRunnable(() -> deleteDirectory(directory)).subscribeOn(Schedulers.boundedElastic())
        ).doOnError(exception -> log.error("创建视频派生媒体失败: userId={}, sourceStorageKey={}, derivedStorageKey={}",
                userId, media.storageKey(), derivedKey, exception));
    }

    /** 使用 ffprobe 校验源时长、执行 FFmpeg 帧级裁剪并探测输出视频元数据。 */
    private TrimmedVideoOutput trimWithFfmpeg(
            Path input,
            Path output,
            PersistenceDtos.UploadedMediaResponse sourceMedia,
            long startMs,
            long endMs,
            VideoExportSettingsDtos.VideoExportSettings settings) {
        VideoProbe sourceProbe = probeVideoSafe(input);
        long sourceDurationMs = sourceProbe.durationMs() > 0
                ? sourceProbe.durationMs()
                : (sourceMedia.durationMs() == null ? 0L : sourceMedia.durationMs().longValue());
        long effectiveEndMs = sourceDurationMs > 0 ? Math.min(endMs, sourceDurationMs) : endMs;
        long clipDurationMs = effectiveEndMs - startMs;
        if (startMs < 0 || clipDurationMs < MINIMUM_CLIP_MS) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidVideoTrimRange"));
        }
        int maxDurationSeconds = Math.max(1, settings.videoClipMaxDurationSeconds());
        if (clipDurationMs > maxDurationSeconds * 1000L) {
            throw new BusinessException(ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.videoClipDurationExceeded", maxDurationSeconds));
        }

        runFfmpeg(input, output, startMs, clipDurationMs, settings.videoClipFfmpegThreads(), settings.videoClipTimeoutSeconds());

        VideoProbe outputProbe = probeVideoSafe(output);
        Integer width = firstPositive(outputProbe.width(), sourceProbe.width(), sourceMedia.width());
        Integer height = firstPositive(outputProbe.height(), sourceProbe.height(), sourceMedia.height());
        int durationMs = outputProbe.durationMs() > 0
                ? (int) Math.min(Integer.MAX_VALUE, outputProbe.durationMs())
                : (int) Math.min(Integer.MAX_VALUE, clipDurationMs);
        return new TrimmedVideoOutput(width, height, durationMs);
    }

    /** 构造帧级精准时间裁剪 FFmpeg 命令，按配置限制编码线程数。 */
    List<String> buildFfmpegCommand(Path input, Path output, long startMs, long durationMs, int ffmpegThreads) {
        NovanovaProperties.Ai.VideoComposition composition = videoComposition();
        return List.of(
                executable(composition.getFfmpegExecutable(), "ffmpeg"),
                "-y", "-hide_banner", "-nostdin", "-loglevel", "error",
                "-ss", seconds(startMs),
                "-i", input.toAbsolutePath().toString(),
                "-t", seconds(durationMs),
                "-map", "0:v:0",
                "-map", "0:a?",
                "-threads", String.valueOf(Math.max(1, ffmpegThreads)),
                "-c:v", "libx264",
                "-preset", "veryfast",
                "-crf", "20",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-b:a", "128k",
                "-movflags", "+faststart",
                output.toAbsolutePath().toString());
    }

    /** 执行 FFmpeg 视频裁剪命令。 */
    private void runFfmpeg(Path input, Path output, long startMs, long durationMs, int ffmpegThreads, int timeoutSeconds) {
        List<String> command = buildFfmpegCommand(input, output, startMs, durationMs, ffmpegThreads);
        try {
            Process process = new ProcessBuilder(command).start();
            StringBuilder error = new StringBuilder();
            Thread reader = Thread.ofVirtual().start(() -> readError(process, error));
            long effectiveTimeout = Math.max(10, timeoutSeconds);
            boolean completed = process.waitFor(effectiveTimeout, TimeUnit.SECONDS);
            if (!completed) {
                process.destroyForcibly();
                process.waitFor(5, TimeUnit.SECONDS);
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoTrimTimedOut"));
            }
            reader.join(1000);
            if (!Files.exists(output) || Files.size(output) < 1) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                        SystemMessage.of("business.videoTrimProducedNoOutputFile"));
            }
            if (process.exitValue() != 0) {
                throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                        SystemMessage.of("business.videoTrimFailed", (error.isEmpty() ? "" : ": " + error)));
            }
        } catch (BusinessException exception) {
            throw exception;
        } catch (IOException exception) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.fFmpegIsMissingOrMisconfigured"));
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.videoTrimInterrupted"));
        }
    }

    /** 探测视频宽高与时长，探测失败时返回空值而不阻断主流程。 */
    private VideoProbe probeVideoSafe(Path videoFile) {
        try {
            NovanovaProperties.Ai.VideoComposition composition = videoComposition();
            List<String> command = List.of(
                    executable(composition.getFfprobeExecutable(), "ffprobe"),
                    "-v", "error",
                    "-show_entries", "stream=codec_type,width,height:format=duration",
                    "-of", "json",
                    videoFile.toAbsolutePath().toString());
            Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
            StringBuilder output = new StringBuilder();
            Thread reader = Thread.ofVirtual().start(() -> readStdout(process, output));
            if (!process.waitFor(PROBE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                process.waitFor(5, TimeUnit.SECONDS);
                log.warn("ffprobe 探测视频超时: file={}", videoFile);
                return new VideoProbe(null, null, 0L);
            }
            reader.join(1000);
            if (process.exitValue() != 0) {
                log.warn("ffprobe 探测视频失败: file={}, exit={}", videoFile, process.exitValue());
                return new VideoProbe(null, null, 0L);
            }
            return parseProbeOutput(output.toString());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return new VideoProbe(null, null, 0L);
        } catch (Exception exception) {
            log.warn("ffprobe 探测视频异常: file={}", videoFile, exception);
            return new VideoProbe(null, null, 0L);
        }
    }

    /** 解析 ffprobe JSON 输出。 */
    static VideoProbe parseProbeOutput(String payload) {
        if (!StringUtils.hasText(payload)) {
            return new VideoProbe(null, null, 0L);
        }
        try {
            JSONObject root = JSON.parseObject(payload);
            JSONArray streams = root == null ? null : root.getJSONArray("streams");
            Integer width = null;
            Integer height = null;
            if (streams != null) {
                for (int index = 0; index < streams.size(); index += 1) {
                    JSONObject stream = streams.getJSONObject(index);
                    if (stream != null && "video".equals(stream.getString("codec_type"))) {
                        int w = stream.getIntValue("width");
                        int h = stream.getIntValue("height");
                        width = w > 0 ? w : null;
                        height = h > 0 ? h : null;
                        break;
                    }
                }
            }
            JSONObject format = root == null ? null : root.getJSONObject("format");
            long durationMs = parseDurationMilliseconds(format == null ? null : format.getString("duration"));
            return new VideoProbe(width, height, durationMs);
        } catch (Exception exception) {
            return new VideoProbe(null, null, 0L);
        }
    }

    private static long parseDurationMilliseconds(String durationText) {
        if (!StringUtils.hasText(durationText)) {
            return 0L;
        }
        try {
            double seconds = Double.parseDouble(durationText.trim());
            if (!Double.isFinite(seconds) || seconds <= 0) {
                return 0L;
            }
            return Math.round(seconds * 1000d);
        } catch (NumberFormatException exception) {
            return 0L;
        }
    }

    /** 读取音视频工具配置，配置对象缺失时返回明确业务错误。 */
    private NovanovaProperties.Ai.VideoComposition videoComposition() {
        if (properties == null || properties.getAi() == null || properties.getAi().getVideoComposition() == null) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                    SystemMessage.of("business.videoTrimRequiresFFmpegConfiguration"));
        }
        return properties.getAi().getVideoComposition();
    }

    /** 读取 FFmpeg 错误输出。 */
    private void readError(Process process, StringBuilder error) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getErrorStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null && error.length() < 2000) {
                error.append(line).append(' ');
            }
        } catch (IOException ignored) {
            log.info("读取视频裁剪进程输出失败");
        }
    }

    /** 读取 ffprobe 标准输出。 */
    private void readStdout(Process process, StringBuilder output) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null && output.length() < 65536) {
                output.append(line).append('\n');
            }
        } catch (IOException ignored) {
            log.info("读取视频探测进程输出失败");
        }
    }

    /** 生成包含源文件和区间的稳定派生存储键。 */
    static String derivedStorageKey(String sourceKey, long startMs, long endMs) {
        String raw = String.valueOf(sourceKey) + ":" + startMs + ":" + endMs + ":" + CLIP_VERSION;
        try {
            return "video-clip:" + HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(raw.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.failedToCreateDerivedVideoID"));
        }
    }

    private static boolean isVideoMimeType(String mimeType) {
        return StringUtils.hasText(mimeType) && mimeType.trim().toLowerCase(Locale.ROOT).startsWith("video/");
    }

    private static String extension(String mimeType) {
        if (!StringUtils.hasText(mimeType)) {
            return ".mp4";
        }
        String lower = mimeType.toLowerCase(Locale.ROOT);
        if (lower.contains("webm")) return ".webm";
        if (lower.contains("quicktime") || lower.contains("mov")) return ".mov";
        return ".mp4";
    }

    private static Integer firstPositive(Integer... candidates) {
        for (Integer value : candidates) {
            if (value != null && value > 0) {
                return value;
            }
        }
        return null;
    }

    private String seconds(long milliseconds) {
        return String.format(Locale.ROOT, "%.3f", milliseconds / 1000d);
    }

    private String executable(String configured, String fallback) {
        return StringUtils.hasText(configured) ? configured.trim() : fallback;
    }

    private boolean isHttpUrl(String url) {
        if (!StringUtils.hasText(url)) {
            return false;
        }
        String lower = url.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    /** 递归清理裁剪临时目录。 */
    private void deleteDirectory(Path directory) {
        try (var paths = Files.walk(directory)) {
            paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException exception) {
                    log.info("清理视频裁剪临时文件失败: {}", path);
                }
            });
        } catch (IOException exception) {
            log.info("清理视频裁剪临时目录失败: {}", directory);
        }
    }
}
