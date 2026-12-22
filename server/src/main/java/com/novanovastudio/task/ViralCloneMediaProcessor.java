package com.novanovastudio.task;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 爆款复刻 FFmpeg / FFprobe 媒体处理器：负责元信息探测、镜头切分、抽帧与多镜合片贴音。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:30:00
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ViralCloneMediaProcessor {

    private static final long PROBE_TIMEOUT_SECONDS = 30L;
    private static final long PROCESS_TIMEOUT_SECONDS = 180L;
    /** 默认单镜拆解时长上限（秒）。 */
    public static final int DEFAULT_MAX_SHOT_DURATION_SECONDS = 15;
    /** 允许的单镜拆解时长上限挡位（秒）。 */
    public static final List<Integer> ALLOWED_MAX_SHOT_DURATION_SECONDS = List.of(5, 10, 15, 30, 45);
    private static final int MIN_SHOT_DURATION_MS = 2500;
    private static final Pattern PTS_TIME_PATTERN = Pattern.compile("pts_time:([0-9]+(?:\\.[0-9]+)?)");

    /**
     * 规范化单镜拆解时长上限（秒），仅允许 5/10/15/30/45，为空时默认 15。
     *
     * @param raw Integer 原始配置值
     * @return int 规范化后的秒数上限
     */
    public static int normalizeMaxShotDurationSeconds(Integer raw) {
        if (raw == null) {
            return DEFAULT_MAX_SHOT_DURATION_SECONDS;
        }
        if (!ALLOWED_MAX_SHOT_DURATION_SECONDS.contains(raw)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "单镜拆解时长上限仅支持 5 / 10 / 15 / 30 / 45 秒");
        }
        return raw;
    }

    private final NovanovaProperties properties;

    /** 视频元信息探测结果。 */
    public record VideoProbe(int width, int height, long durationMs, boolean hasAudio) {}

    /** 逻辑分镜时间区间。 */
    public record SegmentRange(int shotIndex, int startMs, int endMs, int durationSeconds) {}

    /** 实际落盘后的分镜媒体产物。 */
    public record ExtractedShot(int shotIndex, int startMs, int endMs, int durationSeconds, Path frameFile, Path clipFile) {}

    /** 最终合片输出元信息。 */
    public record ComposeResult(int width, int height, long durationMs) {}

    /**
     * 探测视频分辨率、时长与是否包含音轨。
     *
     * @param videoFile Path 本地视频文件
     * @return VideoProbe 探测元信息
     */
    public VideoProbe probe(Path videoFile) {
        List<String> command = List.of(
                executable(properties.getAi().getVideoComposition().getFfprobeExecutable(), "ffprobe"),
                "-v", "error",
                "-show_entries", "stream=codec_type,width,height:format=duration",
                "-of", "json",
                videoFile.toAbsolutePath().toString()
        );
        String payload = runTextProcess(command, PROBE_TIMEOUT_SECONDS, "探测视频元信息超时");
        try {
            JSONObject root = JSON.parseObject(payload);
            JSONArray streams = root == null ? null : root.getJSONArray("streams");
            JSONObject videoStream = null;
            boolean hasAudio = false;
            if (streams != null) {
                for (int i = 0; i < streams.size(); i++) {
                    JSONObject stream = streams.getJSONObject(i);
                    if (stream == null) continue;
                    if ("video".equals(stream.getString("codec_type")) && videoStream == null) {
                        videoStream = stream;
                    }
                    if ("audio".equals(stream.getString("codec_type"))) {
                        hasAudio = true;
                    }
                }
            }
            JSONObject format = root == null ? null : root.getJSONObject("format");
            int width = videoStream == null ? 0 : evenSize(videoStream.getIntValue("width"));
            int height = videoStream == null ? 0 : evenSize(videoStream.getIntValue("height"));
            long durationMs = parseDurationMs(format == null ? null : format.getString("duration"));
            if (width < 2 || height < 2 || durationMs < 100) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "视频文件缺少有效的画面或时长信息");
            }
            return new VideoProbe(width, height, durationMs, hasAudio);
        } catch (BusinessException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "解析视频元信息失败");
        }
    }

    /**
     * 拆解原视频镜头时间区间并抽取各镜首帧与可选片段。
     *
     * @param sourceVideo  Path 原视频文件
     * @param probe        VideoProbe 原视频探测信息
     * @param multiShot    boolean 是否启用多镜头切分
     * @param maxShots     int 最大拆解镜头数
     * @param extractClips boolean 是否切出每个镜头的原视频片段
     * @param workDir      Path 工作临时目录
     * @return List<ExtractedShot> 提取后的镜头清单
     */
    public List<ExtractedShot> segmentAndExtract(Path sourceVideo, VideoProbe probe, boolean multiShot,
                                                 int maxShots, boolean extractClips, Path workDir) {
        return segmentAndExtract(sourceVideo, probe, multiShot, maxShots,
                DEFAULT_MAX_SHOT_DURATION_SECONDS, extractClips, workDir);
    }

    /**
     * 按指定单镜时长上限拆解原视频镜头时间区间并抽取各镜首帧与可选片段。
     *
     * @param sourceVideo            Path 原视频文件
     * @param probe                  VideoProbe 原视频探测信息
     * @param multiShot              boolean 是否启用多镜头切分
     * @param maxShots               int 最大拆解镜头数
     * @param maxShotDurationSeconds int 单镜拆解时长上限（秒）
     * @param extractClips           boolean 是否切出每个镜头的原视频片段
     * @param workDir                Path 工作临时目录
     * @return List<ExtractedShot> 提取后的镜头清单
     */
    public List<ExtractedShot> segmentAndExtract(Path sourceVideo, VideoProbe probe, boolean multiShot,
                                                 int maxShots, int maxShotDurationSeconds,
                                                 boolean extractClips, Path workDir) {
        List<Long> cuts = multiShot ? detectSceneCutsMs(sourceVideo) : List.of();
        List<SegmentRange> segments = computeSegments(probe.durationMs(), cuts, multiShot, maxShots, maxShotDurationSeconds);
        List<ExtractedShot> result = new ArrayList<>(segments.size());
        for (SegmentRange seg : segments) {
            long offsetMs = seg.startMs() + Math.min(300L, Math.max(0L, (seg.endMs() - seg.startMs()) / 8L));
            Path frameFile = workDir.resolve("shot-frame-" + seg.shotIndex() + ".jpg");
            extractFrame(sourceVideo, offsetMs, frameFile);
            Path clipFile = null;
            if (extractClips) {
                clipFile = workDir.resolve("shot-clip-" + seg.shotIndex() + ".mp4");
                extractClip(sourceVideo, seg.startMs(), seg.endMs(), clipFile);
            }
            result.add(new ExtractedShot(seg.shotIndex(), seg.startMs(), seg.endMs(), seg.durationSeconds(), frameFile, clipFile));
        }
        return result;
    }

    /**
     * 根据场景切换点与默认 15 秒上限计算稳定的镜头时间区间。
     *
     * @param totalDurationMs long 原视频总时长毫秒
     * @param detectedCutsMs  List<Long> FFmpeg 探测到的转场时间点（毫秒）
     * @param multiShot       boolean 是否多镜头模式
     * @param maxShots        int 允许的最大镜头数
     * @return List<SegmentRange> 有序镜头区间列表
     */
    public static List<SegmentRange> computeSegments(long totalDurationMs, List<Long> detectedCutsMs,
                                                     boolean multiShot, int maxShots) {
        return computeSegments(totalDurationMs, detectedCutsMs, multiShot, maxShots, DEFAULT_MAX_SHOT_DURATION_SECONDS);
    }

    /**
     * 根据场景切换点与指定单镜时长上限计算稳定的镜头时间区间。
     *
     * @param totalDurationMs        long 原视频总时长毫秒
     * @param detectedCutsMs         List<Long> FFmpeg 探测到的转场时间点（毫秒）
     * @param multiShot              boolean 是否多镜头模式
     * @param maxShots               int 允许的最大镜头数
     * @param maxShotDurationSeconds int 单镜拆解时长上限（秒）
     * @return List<SegmentRange> 有序镜头区间列表
     */
    public static List<SegmentRange> computeSegments(long totalDurationMs, List<Long> detectedCutsMs,
                                                     boolean multiShot, int maxShots, int maxShotDurationSeconds) {
        int safeTotal = (int) Math.max(1000L, totalDurationMs);
        int cap = Math.max(1, maxShots);
        int maxDurationSec = Math.max(5, maxShotDurationSeconds);
        int maxShotDurationMs = maxDurationSec * 1000;
        if (!multiShot || cap == 1) {
            int sec = clampDurationSeconds(safeTotal, maxDurationSec);
            return List.of(new SegmentRange(1, 0, safeTotal, sec));
        }

        // 整理有效切点并构造原始分段。
        List<Integer> points = new ArrayList<>();
        points.add(0);
        if (detectedCutsMs != null) {
            List<Long> sorted = new ArrayList<>(detectedCutsMs);
            Collections.sort(sorted);
            for (Long cut : sorted) {
                if (cut != null && cut > 500 && cut < safeTotal - 500) {
                    int val = cut.intValue();
                    if (val - points.getLast() >= 500) {
                        points.add(val);
                    }
                }
            }
        }
        points.add(safeTotal);

        List<int[]> raw = new ArrayList<>();
        for (int i = 0; i < points.size() - 1; i++) {
            raw.add(new int[]{points.get(i), points.get(i + 1)});
        }

        // 合并过短片段。
        List<int[]> merged = new ArrayList<>();
        for (int[] seg : raw) {
            if (!merged.isEmpty() && (seg[1] - seg[0] < MIN_SHOT_DURATION_MS
                    || merged.getLast()[1] - merged.getLast()[0] < MIN_SHOT_DURATION_MS)) {
                merged.getLast()[1] = seg[1];
            } else {
                merged.add(new int[]{seg[0], seg[1]});
            }
        }

        // 拆分超过单镜时长上限的片段。
        List<int[]> split = new ArrayList<>();
        for (int[] seg : merged) {
            int span = seg[1] - seg[0];
            if (span <= maxShotDurationMs) {
                split.add(seg);
            } else {
                int parts = (int) Math.ceil((double) span / maxShotDurationMs);
                double step = (double) span / parts;
                for (int p = 0; p < parts; p++) {
                    int s = seg[0] + (int) Math.round(p * step);
                    int e = p == parts - 1 ? seg[1] : seg[0] + (int) Math.round((p + 1) * step);
                    if (e > s) {
                        split.add(new int[]{s, e});
                    }
                }
            }
        }

        // 在不超过单镜时长上限（按四舍五入秒数对齐）的前提下，优先合并最短相邻段，减少无谓的细碎切镜。
        int mergeLimitMs = maxDurationSec * 1000 + 499;
        while (split.size() > 1) {
            int bestIdx = -1;
            int bestCombined = Integer.MAX_VALUE;
            for (int i = 0; i < split.size() - 1; i++) {
                int combined = split.get(i + 1)[1] - split.get(i)[0];
                if (combined <= mergeLimitMs && combined < bestCombined) {
                    bestCombined = combined;
                    bestIdx = i;
                }
            }
            if (bestIdx < 0) {
                break;
            }
            split.get(bestIdx)[1] = split.get(bestIdx + 1)[1];
            split.remove(bestIdx + 1);
        }

        // 超出最大镜头数上限时均匀合并相邻较短段。
        while (split.size() > cap && split.size() > 1) {
            int bestIdx = 0;
            int bestCombined = Integer.MAX_VALUE;
            for (int i = 0; i < split.size() - 1; i++) {
                int combined = split.get(i + 1)[1] - split.get(i)[0];
                if (combined < bestCombined) {
                    bestCombined = combined;
                    bestIdx = i;
                }
            }
            split.get(bestIdx)[1] = split.get(bestIdx + 1)[1];
            split.remove(bestIdx + 1);
        }

        List<SegmentRange> result = new ArrayList<>(split.size());
        for (int i = 0; i < split.size(); i++) {
            int start = split.get(i)[0];
            int end = split.get(i)[1];
            result.add(new SegmentRange(i + 1, start, end, clampDurationSeconds(end - start, maxDurationSec)));
        }
        return result;
    }

    /**
     * 拼接所有镜头视频并按音频策略处理音轨输出最终 MP4 成片。
     *
     * @param shotVideos    List<Path> 有序镜头视频文件
     * @param sourceVideo   Path 原参考视频（keepSource 策略时使用，可为 null）
     * @param audioStrategy String 音频策略（native / keepSource / mute）
     * @param outputFile    Path 输出 MP4 路径
     * @return ComposeResult 成片尺寸和时长
     */
    public ComposeResult composeFinalVideo(List<Path> shotVideos, Path sourceVideo,
                                           String audioStrategy, Path outputFile) {
        if (shotVideos == null || shotVideos.isEmpty()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "缺少可合成的镜头视频");
        }
        List<VideoProbe> probes = shotVideos.stream().map(this::probe).toList();
        boolean useSourceAudio = "keepSource".equals(audioStrategy)
                && sourceVideo != null && Files.isRegularFile(sourceVideo) && probe(sourceVideo).hasAudio();

        List<String> command = buildComposeCommand(shotVideos, probes, useSourceAudio ? sourceVideo : null, audioStrategy, outputFile);
        runTextProcess(command, PROCESS_TIMEOUT_SECONDS, "爆款复刻合成成片超时");
        if (!Files.isRegularFile(outputFile)) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "FFmpeg 未生成成片文件");
        }
        VideoProbe out = probe(outputFile);
        return new ComposeResult(out.width(), out.height(), out.durationMs());
    }

    /**
     * 构造合片 FFmpeg 命令，供执行与单元测试验证。
     *
     * @param shotVideos      List<Path> 分镜视频列表
     * @param probes          List<VideoProbe> 分镜探测信息
     * @param keepAudioSource Path 原声来源视频（非空表示贴回原声）
     * @param audioStrategy   String 音频策略
     * @param outputFile      Path 输出文件路径
     * @return List<String> FFmpeg 命令参数
     */
    List<String> buildComposeCommand(List<Path> shotVideos, List<VideoProbe> probes,
                                     Path keepAudioSource, String audioStrategy, Path outputFile) {
        VideoProbe base = probes.getFirst();
        List<String> command = new ArrayList<>();
        command.add(executable(properties.getAi().getVideoComposition().getFfmpegExecutable(), "ffmpeg"));
        command.add("-y");
        command.add("-hide_banner");
        command.add("-nostdin");
        command.add("-loglevel");
        command.add("error");

        for (Path shot : shotVideos) {
            command.add("-i");
            command.add(shot.toAbsolutePath().toString());
        }
        int sourceAudioInputIndex = -1;
        if (keepAudioSource != null) {
            sourceAudioInputIndex = shotVideos.size();
            command.add("-i");
            command.add(keepAudioSource.toAbsolutePath().toString());
        }

        boolean keepNativeAudio = "native".equals(audioStrategy) && probes.stream().anyMatch(VideoProbe::hasAudio);
        StringBuilder filter = new StringBuilder();
        for (int i = 0; i < probes.size(); i++) {
            filter.append('[').append(i).append(":v]")
                    .append("scale=").append(base.width()).append(':').append(base.height())
                    .append(":force_original_aspect_ratio=decrease,")
                    .append("pad=").append(base.width()).append(':').append(base.height())
                    .append(":(ow-iw)/2:(oh-ih)/2:color=black,")
                    .append("fps=24,format=yuv420p,setsar=1[v").append(i).append("];");
            if (keepNativeAudio) {
                VideoProbe p = probes.get(i);
                if (p.hasAudio()) {
                    filter.append('[').append(i).append(":a]")
                            .append("aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a").append(i).append("];");
                } else {
                    double sec = Math.max(0.2, p.durationMs() / 1000.0);
                    filter.append("anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=")
                            .append(String.format(Locale.ROOT, "%.3f", sec)).append("[a").append(i).append("];");
                }
            }
        }
        if (keepNativeAudio) {
            for (int i = 0; i < probes.size(); i++) {
                filter.append("[v").append(i).append("][a").append(i).append("]");
            }
            filter.append("concat=n=").append(probes.size()).append(":v=1:a=1[vout][aout]");
        } else {
            for (int i = 0; i < probes.size(); i++) {
                filter.append("[v").append(i).append("]");
            }
            filter.append("concat=n=").append(probes.size()).append(":v=1:a=0[vout]");
        }

        command.add("-filter_complex");
        command.add(filter.toString());
        command.add("-map");
        command.add("[vout]");
        if (sourceAudioInputIndex >= 0) {
            command.add("-map");
            command.add(sourceAudioInputIndex + ":a:0");
            command.add("-shortest");
        } else if (keepNativeAudio) {
            command.add("-map");
            command.add("[aout]");
        } else {
            command.add("-an");
        }

        command.add("-c:v");
        command.add("libx264");
        command.add("-pix_fmt");
        command.add("yuv420p");
        if (sourceAudioInputIndex >= 0 || keepNativeAudio) {
            command.add("-c:a");
            command.add("aac");
            command.add("-ar");
            command.add("48000");
            command.add("-ac");
            command.add("2");
        }
        command.add("-movflags");
        command.add("+faststart");
        command.add(outputFile.toAbsolutePath().toString());
        return List.copyOf(command);
    }

    private List<Long> detectSceneCutsMs(Path sourceVideo) {
        List<String> command = List.of(
                executable(properties.getAi().getVideoComposition().getFfmpegExecutable(), "ffmpeg"),
                "-hide_banner",
                "-nostdin",
                "-i", sourceVideo.toAbsolutePath().toString(),
                "-vf", "select='gt(scene,0.35)',showinfo",
                "-f", "null",
                "-"
        );
        try {
            String output = runTextProcess(command, PROBE_TIMEOUT_SECONDS, "场景切点识别超时");
            List<Long> cuts = new ArrayList<>();
            Matcher matcher = PTS_TIME_PATTERN.matcher(output);
            while (matcher.find()) {
                double seconds = Double.parseDouble(matcher.group(1));
                cuts.add(Math.round(seconds * 1000.0));
            }
            return cuts;
        } catch (Exception ex) {
            log.warn("场景切点识别失败，回退按均匀时长分段: {}", ex.getMessage());
            return List.of();
        }
    }

    private void extractFrame(Path sourceVideo, long offsetMs, Path outputFrame) {
        List<String> command = List.of(
                executable(properties.getAi().getVideoComposition().getFfmpegExecutable(), "ffmpeg"),
                "-y", "-hide_banner", "-nostdin", "-loglevel", "error",
                "-ss", formatSeconds(offsetMs),
                "-i", sourceVideo.toAbsolutePath().toString(),
                "-frames:v", "1",
                "-q:v", "2",
                outputFrame.toAbsolutePath().toString()
        );
        runTextProcess(command, PROBE_TIMEOUT_SECONDS, "抽取镜头关键帧超时");
        if (!Files.isRegularFile(outputFrame)) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "未能抽取原视频镜头关键帧");
        }
    }

    private void extractClip(Path sourceVideo, int startMs, int endMs, Path outputClip) {
        List<String> command = List.of(
                executable(properties.getAi().getVideoComposition().getFfmpegExecutable(), "ffmpeg"),
                "-y", "-hide_banner", "-nostdin", "-loglevel", "error",
                "-ss", formatSeconds(startMs),
                "-to", formatSeconds(endMs),
                "-i", sourceVideo.toAbsolutePath().toString(),
                "-c:v", "libx264",
                "-pix_fmt", "yuv420p",
                "-c:a", "aac",
                "-movflags", "+faststart",
                outputClip.toAbsolutePath().toString()
        );
        runTextProcess(command, PROCESS_TIMEOUT_SECONDS, "切分原视频片段超时");
        if (!Files.isRegularFile(outputClip)) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "未能切分原视频片段");
        }
    }

    private String runTextProcess(List<String> command, long timeoutSeconds, String timeoutMessage) {
        Process process;
        try {
            process = new ProcessBuilder(command).redirectErrorStream(true).start();
        } catch (IOException ex) {
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "FFmpeg 未配置或不可执行");
        }
        StringBuilder out = new StringBuilder();
        Thread reader = Thread.ofVirtual().start(() -> {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (out.length() < 32768) {
                        out.append(line).append('\n');
                    }
                }
            } catch (IOException ignored) {
                // 进程退出关闭流属于正常情况
            }
        });
        try {
            if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                process.waitFor(5, TimeUnit.SECONDS);
                throw new BusinessException(ErrorCode.BUSINESS_ERROR, timeoutMessage);
            }
            reader.join(5000);
            if (process.exitValue() != 0) {
                String detail = out.toString().trim();
                throw new BusinessException(ErrorCode.BUSINESS_ERROR,
                        detail.isEmpty() ? "媒体处理命令执行失败" : detail.substring(0, Math.min(detail.length(), 400)));
            }
            return out.toString();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            process.destroyForcibly();
            throw new BusinessException(ErrorCode.BUSINESS_ERROR, "媒体处理任务被中断");
        }
    }

    private static int clampDurationSeconds(int durationMs, int maxDurationSec) {
        int sec = (int) Math.round(durationMs / 1000.0);
        return Math.max(4, Math.min(Math.max(15, maxDurationSec), sec));
    }

    private static String formatSeconds(long ms) {
        return String.format(Locale.ROOT, "%.3f", Math.max(0L, ms) / 1000.0);
    }

    private static String executable(String configured, String fallback) {
        return StringUtils.hasText(configured) ? configured.trim() : fallback;
    }

    private static int evenSize(int value) {
        return value <= 1 ? value : (value / 2) * 2;
    }

    private static long parseDurationMs(String raw) {
        if (!StringUtils.hasText(raw)) return 0L;
        try {
            return Math.round(Double.parseDouble(raw.trim()) * 1000.0);
        } catch (NumberFormatException ex) {
            return 0L;
        }
    }
}
