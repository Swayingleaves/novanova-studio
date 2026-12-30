package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.reactive.TransactionalOperator;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

/**
 * 漫剧时间轴字幕与花字自动同步服务。
 * <p>
 * 仅依赖 {@link CurrentUserProvider}、{@link ComicDramaRepository} 与 {@link TransactionalOperator}，
 * 避免与 {@link ComicDramaService} 产生循环依赖。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-30 16:40
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ComicDramaTimelineSyncService {

    /** 单条对白字幕推荐最大长度，超出后按中文标点温和切分。 */
    static final int MAX_SUBTITLE_SEGMENT_CHARS = 32;

    /** 常规镜头单条自动字幕最小时长（毫秒）。 */
    static final long MIN_CLIP_DURATION_MS = 600L;

    /** 极短镜头单条自动文字兜底最小时长（毫秒）。 */
    static final long MIN_SHORT_CLIP_DURATION_MS = 200L;

    /** 默认字幕字体标识（与字体目录一致）。 */
    private static final String DEFAULT_FONT_FAMILY = "notoSansSc";

    /** 匹配常见说话人前缀（如“陈钥：”“陈钥（OS·低沉）：”“旁白：”）。 */
    private static final Pattern SPEAKER_PREFIX_PATTERN = Pattern.compile(
            "^\\s*[^：:]{1,20}(?:[（(\\[【][^）)\\]】]{0,24}[）)\\]】])?\\s*[：:]\\s*");

    /** 匹配行内句末/句内中文标点切分点（保留标点归属前段）。 */
    private static final Pattern PUNCTUATION_SPLIT_PATTERN = Pattern.compile("(?<=[。！？；，、…!?])");

    /** 统计有效字符数时忽略空白与标点。 */
    private static final Pattern NON_EFFECTIVE_CHAR_PATTERN = Pattern.compile(
            "[\\s\\p{Punct}，。！？；：、‘’“”（）【】《》…—·「」『』]");

    /** 当前用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 漫剧仓储。 */
    private final ComicDramaRepository repository;

    /** 响应式事务操作器。 */
    private final TransactionalOperator transactionalOperator;

    /** 同步执行计划（纯函数输出）。 */
    record SyncPlan(
            List<String> removeIds,
            List<ComicDramaDtos.TimelineText> insertItems,
            int targetTextTrackCount,
            int dialogueCreatedCount,
            int calloutCreatedCount,
            int preservedManualCount) {
    }

    /** 闭开时间区间，用于同轨障碍避让计算。 */
    private record TimeRange(long startMs, long endMs) {
        long length() {
            return Math.max(0L, endMs - startMs);
        }

        boolean overlaps(TimeRange other) {
            return startMs < other.endMs && endMs > other.startMs;
        }
    }

    /**
     * 对外接口入口：在事务中按当前项目或指定分集同步字幕轨与花字轨。
     */
    public Mono<ComicDramaDtos.SyncTimelineSubtitlesResult> syncTimelineSubtitles(
            ComicDramaDtos.SyncTimelineSubtitlesRequest request) {
        boolean overwriteAuto = Boolean.TRUE.equals(request.overwriteAuto());
        Map<String, Long> durationOverride = request.shotDurationMsMap() == null
                ? Map.of() : request.shotDurationMsMap();
        return currentUserProvider.currentUserId()
                .flatMap(userId -> transactionalOperator.transactional(
                        repository.getProject(userId, request.projectId())
                                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                                .flatMap(project -> executeSync(userId, project, request.episodeId(),
                                        overwriteAuto, durationOverride, true))));
    }

    /**
     * 供外层已开启事务的业务（如确认镜头草稿）复用同步逻辑，不再重复推进项目修订号。
     */
    Mono<ComicDramaDtos.SyncTimelineSubtitlesResult> syncInTransaction(
            String projectId, String scopeEpisodeId, boolean overwriteAuto, Map<String, Long> shotDurationMsMap) {
        Map<String, Long> durationOverride = shotDurationMsMap == null ? Map.of() : shotDurationMsMap;
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getProject(userId, projectId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                        .flatMap(project -> executeSync(userId, project, scopeEpisodeId,
                                overwriteAuto, durationOverride, false)));
    }

    /**
     * 供一键出集流水线视频完成后调用：显式传入用户标识并同步对齐真实视频时长。
     */
    Mono<ComicDramaDtos.SyncTimelineSubtitlesResult> syncForPipeline(
            Long userId, String projectId, String episodeId) {
        return transactionalOperator.transactional(
                repository.getProject(userId, projectId)
                        .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "漫剧项目不存在")))
                        .flatMap(project -> executeSync(userId, project, episodeId, false, Map.of(), true)));
    }

    /**
     * 读取项目镜头、媒体、文字片段，计算并落库同步计划。
     */
    private Mono<ComicDramaDtos.SyncTimelineSubtitlesResult> executeSync(
            Long userId, ComicDramaRepository.ProjectRecord project, String scopeEpisodeId,
            boolean overwriteAuto, Map<String, Long> shotDurationMsMap, boolean advanceProjectRevision) {
        String projectId = project.projectId();
        return Mono.zip(
                        repository.listShots(projectId, null, null).collectList(),
                        repository.listMedia(projectId, null, null).collectList(),
                        repository.listTimelineTexts(projectId).collectList())
                .flatMap(tuple -> {
                    SyncPlan plan = buildSyncPlan(tuple.getT1(), tuple.getT2(), tuple.getT3(),
                            project.textTrackCount(), scopeEpisodeId, overwriteAuto, shotDurationMsMap);
                    Mono<Void> trackStep = plan.targetTextTrackCount() > project.textTrackCount()
                            ? repository.setTextTrackCount(projectId, plan.targetTextTrackCount())
                            : Mono.empty();
                    Mono<Long> revStep = advanceProjectRevision
                            ? repository.advanceRevision(userId, projectId, project.revision())
                                    .defaultIfEmpty(project.revision())
                            : Mono.just(project.revision());
                    return repository.deleteTimelineTextsByIds(projectId, plan.removeIds())
                            .then(trackStep)
                            .then(repository.insertTimelineTextBatch(projectId, plan.insertItems()))
                            .then(revStep)
                            .flatMap(finalRevision -> repository.listTimelineTexts(projectId).collectList()
                                    .map(allTexts -> {
                                        log.info("时间轴字幕与花字同步完成: projectId={}, episodeId={}, overwriteAuto={}, "
                                                        + "created={}, dialogue={}, callout={}, removed={}, preservedManual={}",
                                                projectId, scopeEpisodeId, overwriteAuto,
                                                plan.insertItems().size(), plan.dialogueCreatedCount(),
                                                plan.calloutCreatedCount(), plan.removeIds().size(),
                                                plan.preservedManualCount());
                                        return new ComicDramaDtos.SyncTimelineSubtitlesResult(
                                                allTexts,
                                                Math.max(project.textTrackCount(), plan.targetTextTrackCount()),
                                                plan.insertItems().size(),
                                                plan.dialogueCreatedCount(),
                                                plan.calloutCreatedCount(),
                                                plan.removeIds().size(),
                                                plan.preservedManualCount(),
                                                finalRevision);
                                    }));
                });
    }

    /**
     * 纯函数：计算待删除旧自动片段、待插入新自动片段、轨道扩容与统计信息。
     */
    static SyncPlan buildSyncPlan(
            List<ComicDramaDtos.Shot> allShots,
            List<ComicDramaDtos.MediaResult> allMedia,
            List<ComicDramaDtos.TimelineText> existingTexts,
            int currentTextTrackCount,
            String scopeEpisodeId,
            boolean overwriteAuto,
            Map<String, Long> shotDurationMsMap) {
        List<ComicDramaDtos.Shot> orderedShots = (allShots == null ? List.<ComicDramaDtos.Shot>of() : allShots)
                .stream()
                .sorted(Comparator.comparingInt(ComicDramaDtos.Shot::sortOrder)
                        .thenComparingInt(ComicDramaDtos.Shot::shotNumber))
                .toList();
        boolean projectWide = !StringUtils.hasText(scopeEpisodeId) || "all".equals(scopeEpisodeId.trim());
        String normalizedEpisodeId = projectWide ? null : scopeEpisodeId.trim();

        Map<String, Long> videoDurationByShotId = resolveVideoDurationsMs(allMedia);
        Map<String, Long> overrideMap = shotDurationMsMap == null ? Map.of() : shotDurationMsMap;

        Set<String> allShotIds = new LinkedHashSet<>();
        Set<String> scopedShotIds = new LinkedHashSet<>();
        Map<String, TimeRange> shotRangeMap = new LinkedHashMap<>();
        long cursorMs = 0L;
        for (ComicDramaDtos.Shot shot : orderedShots) {
            allShotIds.add(shot.id());
            if (projectWide || normalizedEpisodeId.equals(shot.sourceEpisodeId())) {
                scopedShotIds.add(shot.id());
            }
            long durationMs = resolveShotDurationMs(shot, overrideMap, videoDurationByShotId);
            shotRangeMap.put(shot.id(), new TimeRange(cursorMs, cursorMs + durationMs));
            cursorMs += durationMs;
        }

        List<ComicDramaDtos.TimelineText> safeExisting = existingTexts == null ? List.of() : existingTexts;
        List<String> removeIds = new ArrayList<>();
        Set<String> removeIdSet = new LinkedHashSet<>();
        int preservedManualCount = 0;
        Set<String> manualShotTracks = new LinkedHashSet<>();
        Map<Integer, List<TimeRange>> occupiedByTrack = new LinkedHashMap<>();

        for (ComicDramaDtos.TimelineText existing : safeExisting) {
            if (!existing.autoGenerated()) {
                preservedManualCount++;
                if (StringUtils.hasText(existing.sourceShotId())) {
                    manualShotTracks.add(existing.sourceShotId() + "\u0000" + existing.trackNumber());
                }
                occupiedByTrack.computeIfAbsent(existing.trackNumber(), ignored -> new ArrayList<>())
                        .add(new TimeRange(existing.startMs(), existing.endMs()));
                continue;
            }
            boolean orphan = !StringUtils.hasText(existing.sourceShotId()) || !allShotIds.contains(existing.sourceShotId());
            boolean inScope = scopedShotIds.contains(existing.sourceShotId()) || (projectWide && orphan);
            if (inScope) {
                removeIds.add(existing.id());
                removeIdSet.add(existing.id());
            } else {
                // 分集同步时严禁误删其他分集的自动片段，同时将其视为不可移动障碍。
                occupiedByTrack.computeIfAbsent(existing.trackNumber(), ignored -> new ArrayList<>())
                        .add(new TimeRange(existing.startMs(), existing.endMs()));
            }
        }

        List<ComicDramaDtos.TimelineText> insertItems = new ArrayList<>();
        int dialogueCreatedCount = 0;
        int calloutCreatedCount = 0;
        boolean hasTrack1Clip = safeExisting.stream()
                .anyMatch(item -> !removeIdSet.contains(item.id()) && item.trackNumber() >= 1);
        OffsetDateTime now = OffsetDateTime.now();

        for (ComicDramaDtos.Shot shot : orderedShots) {
            if (!scopedShotIds.contains(shot.id())) {
                continue;
            }
            TimeRange shotRange = shotRangeMap.get(shot.id());
            if (shotRange == null || shotRange.length() <= 0L) {
                continue;
            }
            long shotDurationMs = shotRange.length();
            long minAllowed = shotDurationMs < MIN_CLIP_DURATION_MS ? MIN_SHORT_CLIP_DURATION_MS : MIN_CLIP_DURATION_MS;

            // Track 0：对白 / OS / 旁白字幕轨
            boolean hasManualTrack0 = manualShotTracks.contains(shot.id() + "\u0000" + 0);
            if (StringUtils.hasText(shot.dialogueVoiceover()) && (overwriteAuto || !hasManualTrack0)) {
                List<String> segments = splitDialogueSegments(shot.dialogueVoiceover(), shotDurationMs);
                if (!segments.isEmpty()) {
                    List<TimeRange> allocated = allocateSegmentRanges(segments, shotRange.startMs(), shotRange.endMs());
                    List<TimeRange> track0Occupied = occupiedByTrack.computeIfAbsent(0, ignored -> new ArrayList<>());
                    for (int i = 0; i < segments.size(); i++) {
                        TimeRange placed = placeWithoutOverlap(allocated.get(i), track0Occupied, minAllowed);
                        if (placed == null) {
                            continue;
                        }
                        track0Occupied.add(placed);
                        insertItems.add(new ComicDramaDtos.TimelineText(
                                UUID.randomUUID().toString(),
                                segments.get(i),
                                placed.startMs(),
                                placed.endMs(),
                                0,
                                new BigDecimal("0.5"),
                                new BigDecimal("0.88"),
                                36,
                                DEFAULT_FONT_FAMILY,
                                "#FFFFFF",
                                "center",
                                "#00000099",
                                0L,
                                now,
                                now,
                                shot.id(),
                                true));
                        dialogueCreatedCount++;
                    }
                }
            }

            // Track 1：顶部安全区花字轨（screenTextCallout）
            boolean hasManualTrack1 = manualShotTracks.contains(shot.id() + "\u0000" + 1);
            String callout = shot.screenTextCallout() == null ? "" : shot.screenTextCallout().trim();
            if (!callout.isEmpty() && (overwriteAuto || !hasManualTrack1)) {
                List<TimeRange> track1Occupied = occupiedByTrack.computeIfAbsent(1, ignored -> new ArrayList<>());
                TimeRange placed = placeWithoutOverlap(shotRange, track1Occupied, minAllowed);
                if (placed != null) {
                    track1Occupied.add(placed);
                    insertItems.add(new ComicDramaDtos.TimelineText(
                            UUID.randomUUID().toString(),
                            callout,
                            placed.startMs(),
                            placed.endMs(),
                            1,
                            new BigDecimal("0.5"),
                            new BigDecimal("0.14"),
                            38,
                            DEFAULT_FONT_FAMILY,
                            "#FFE58F",
                            "center",
                            "#111827CC",
                            0L,
                            now,
                            now,
                            shot.id(),
                            true));
                    calloutCreatedCount++;
                    hasTrack1Clip = true;
                }
            }
        }

        int targetTrackCount = hasTrack1Clip ? Math.max(currentTextTrackCount, 2) : Math.max(currentTextTrackCount, 1);
        return new SyncPlan(removeIds, insertItems, targetTrackCount,
                dialogueCreatedCount, calloutCreatedCount, preservedManualCount);
    }

    /**
     * 解析每个镜头已生成视频的真实时长（毫秒），优先采用已采用（adopted）版本。
     */
    private static Map<String, Long> resolveVideoDurationsMs(List<ComicDramaDtos.MediaResult> allMedia) {
        Map<String, Long> durations = new LinkedHashMap<>();
        if (allMedia == null || allMedia.isEmpty()) {
            return durations;
        }
        List<ComicDramaDtos.MediaResult> candidates = allMedia.stream()
                .filter(m -> "shot".equals(m.targetType()) && "video".equals(m.mediaType())
                        && ("completed".equals(m.status()) || "needsUpdate".equals(m.status())))
                .sorted(Comparator.comparing(ComicDramaDtos.MediaResult::adopted).reversed()
                        .thenComparing(m -> m.createdAt() == null ? OffsetDateTime.MIN : m.createdAt(),
                                Comparator.reverseOrder()))
                .toList();
        for (ComicDramaDtos.MediaResult media : candidates) {
            if (durations.containsKey(media.targetId())) {
                continue;
            }
            long ms = extractVideoDurationMs(media.resultData());
            if (ms > 0L) {
                durations.put(media.targetId(), ms);
            }
        }
        return durations;
    }

    private static long extractVideoDurationMs(JSONObject resultData) {
        if (resultData == null || resultData.isEmpty()) {
            return 0L;
        }
        long direct = resultData.getLongValue("durationMs");
        if (direct > 0L) {
            return direct;
        }
        JSONArray items = resultData.getJSONArray("items");
        if (items == null) {
            items = resultData.getJSONArray("videos");
        }
        if (items != null && !items.isEmpty()) {
            JSONObject first = items.getJSONObject(0);
            if (first != null) {
                long nestedMs = first.getLongValue("durationMs");
                if (nestedMs > 0L) {
                    return nestedMs;
                }
                double nestedSeconds = first.getDoubleValue("duration");
                if (nestedSeconds > 0D) {
                    return Math.round(nestedSeconds * 1000D);
                }
            }
        }
        double directSeconds = resultData.getDoubleValue("duration");
        if (directSeconds > 0D) {
            return Math.round(directSeconds * 1000D);
        }
        return 0L;
    }

    /** 时长优先级：前端传入 shotDurationMsMap > 视频真实 durationMs > shot.durationSeconds * 1000。 */
    private static long resolveShotDurationMs(
            ComicDramaDtos.Shot shot,
            Map<String, Long> overrideMap,
            Map<String, Long> videoDurationMap) {
        Long override = overrideMap.get(shot.id());
        if (override != null && override > 0L) {
            return override;
        }
        Long videoMs = videoDurationMap.get(shot.id());
        if (videoMs != null && videoMs > 0L) {
            return videoMs;
        }
        if (shot.durationSeconds() != null && shot.durationSeconds().compareTo(BigDecimal.ZERO) > 0) {
            return Math.max(200L, shot.durationSeconds().multiply(BigDecimal.valueOf(1000L)).longValue());
        }
        return 3000L;
    }

    /**
     * 剥离说话人前缀与外层引号；超过 32 字时按中文标点温和切分，极短镜头自动合并。
     */
    static List<String> splitDialogueSegments(String rawDialogue, long shotDurationMs) {
        if (!StringUtils.hasText(rawDialogue)) {
            return List.of();
        }
        List<String> initialParts = new ArrayList<>();
        for (String rawLine : rawDialogue.replace("\r\n", "\n").replace('\r', '\n').split("\\n+")) {
            String cleaned = cleanDialogueLine(rawLine);
            if (cleaned.isEmpty()) {
                continue;
            }
            if (cleaned.length() <= MAX_SUBTITLE_SEGMENT_CHARS) {
                initialParts.add(cleaned);
            } else {
                String[] pieces = PUNCTUATION_SPLIT_PATTERN.split(cleaned);
                StringBuilder buf = new StringBuilder();
                for (String piece : pieces) {
                    String trimmed = piece.trim();
                    if (trimmed.isEmpty()) {
                        continue;
                    }
                    if (!buf.isEmpty() && buf.length() + trimmed.length() > MAX_SUBTITLE_SEGMENT_CHARS) {
                        initialParts.add(buf.toString().trim());
                        buf.setLength(0);
                    }
                    buf.append(trimmed);
                }
                if (!buf.isEmpty()) {
                    initialParts.add(buf.toString().trim());
                }
            }
        }
        if (initialParts.isEmpty()) {
            return List.of();
        }
        int maxSegments = Math.max(1, (int) (shotDurationMs / MIN_CLIP_DURATION_MS));
        while (initialParts.size() > maxSegments && initialParts.size() > 1) {
            int last = initialParts.size() - 1;
            String merged = initialParts.get(last - 1) + " " + initialParts.get(last);
            initialParts.set(last - 1, merged);
            initialParts.remove(last);
        }
        return initialParts;
    }

    private static String cleanDialogueLine(String rawLine) {
        String text = rawLine == null ? "" : rawLine.trim();
        if (text.isEmpty()) {
            return "";
        }
        text = SPEAKER_PREFIX_PATTERN.matcher(text).replaceFirst("").trim();
        boolean stripped;
        do {
            stripped = false;
            if (text.length() >= 2) {
                char first = text.charAt(0);
                char last = text.charAt(text.length() - 1);
                if ((first == '“' && last == '”')
                        || (first == '"' && last == '"')
                        || (first == '「' && last == '」')
                        || (first == '『' && last == '』')
                        || (first == '‘' && last == '’')
                        || (first == '\'' && last == '\'')) {
                    text = text.substring(1, text.length() - 1).trim();
                    stripped = true;
                }
            }
        } while (stripped);
        return text;
    }

    /** 按有效字数比例顺次切分镜头时间区间，末段精确对齐镜头结束毫秒。 */
    private static List<TimeRange> allocateSegmentRanges(List<String> segments, long startMs, long endMs) {
        int count = segments.size();
        if (count == 1) {
            return List.of(new TimeRange(startMs, endMs));
        }
        long totalMs = endMs - startMs;
        int[] weights = new int[count];
        int totalWeight = 0;
        for (int i = 0; i < count; i++) {
            int w = Math.max(1, NON_EFFECTIVE_CHAR_PATTERN.matcher(segments.get(i)).replaceAll("").length());
            weights[i] = w;
            totalWeight += w;
        }
        List<TimeRange> ranges = new ArrayList<>(count);
        long cursor = startMs;
        for (int i = 0; i < count; i++) {
            if (i == count - 1) {
                ranges.add(new TimeRange(cursor, endMs));
            } else {
                long remainingMin = (long) (count - 1 - i) * MIN_CLIP_DURATION_MS;
                long share = Math.round((double) totalMs * weights[i] / totalWeight);
                long maxAllowed = (endMs - cursor) - remainingMin;
                long segDuration = Math.max(Math.min(MIN_CLIP_DURATION_MS, Math.max(1L, maxAllowed)),
                        Math.min(share, maxAllowed));
                long segEnd = Math.min(endMs, cursor + segDuration);
                ranges.add(new TimeRange(cursor, segEnd));
                cursor = segEnd;
            }
        }
        return ranges;
    }

    /**
     * 在同轨障碍区间集合内寻找不重叠的落点：无冲突直接使用原区间，有冲突取最大可用空隙，空隙不足则返回 null 跳过。
     */
    private static TimeRange placeWithoutOverlap(TimeRange desired, List<TimeRange> occupied, long minAllowedMs) {
        boolean hasOverlap = occupied.stream().anyMatch(desired::overlaps);
        if (!hasOverlap) {
            return desired.length() >= Math.min(minAllowedMs, desired.length()) && desired.length() > 0L
                    ? desired : null;
        }
        List<TimeRange> sorted = occupied.stream()
                .filter(desired::overlaps)
                .sorted(Comparator.comparingLong(TimeRange::startMs))
                .toList();
        long cursor = desired.startMs();
        TimeRange bestGap = null;
        for (TimeRange block : sorted) {
            if (block.startMs() > cursor) {
                TimeRange gap = new TimeRange(cursor, Math.min(block.startMs(), desired.endMs()));
                if (bestGap == null || gap.length() > bestGap.length()) {
                    bestGap = gap;
                }
            }
            cursor = Math.max(cursor, block.endMs());
        }
        if (cursor < desired.endMs()) {
            TimeRange tailGap = new TimeRange(cursor, desired.endMs());
            if (bestGap == null || tailGap.length() > bestGap.length()) {
                bestGap = tailGap;
            }
        }
        if (bestGap == null || bestGap.length() < minAllowedMs) {
            return null;
        }
        return bestGap;
    }
}
