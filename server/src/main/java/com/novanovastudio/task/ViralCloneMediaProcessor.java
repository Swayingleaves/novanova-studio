package com.novanovastudio.task;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.springframework.stereotype.Component;

/**
 * 爆款复刻纯计算镜头切分器（已移除 FFmpeg / FFprobe 进程调用，音视频拆解与合片均在浏览器端完成）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 16:30:00
 */
@Component
public class ViralCloneMediaProcessor {

    /** 默认单镜拆解时长上限（秒）。 */
    public static final int DEFAULT_MAX_SHOT_DURATION_SECONDS = 15;
    /** 允许的单镜拆解时长下限（秒）。 */
    public static final int MIN_ALLOWED_SHOT_DURATION_SECONDS = 4;
    /** 允许的单镜拆解时长上限（秒）。 */
    public static final int MAX_ALLOWED_SHOT_DURATION_SECONDS = 60;
    /** 噪点短片段合并阈值（毫秒）：低于 1.5 秒并入较短相邻镜头。 */
    private static final int MIN_SHOT_DURATION_MS = 1500;

    /** 逻辑分镜时间区间。 */
    public record SegmentRange(int shotIndex, int startMs, int endMs, int durationSeconds) {}

    /**
     * 规范化单镜拆解时长上限（秒），允许 4~60 连续整数区间，为空时默认 15。
     *
     * @param raw Integer 原始配置值
     * @return int 规范化后的秒数上限
     */
    public static int normalizeMaxShotDurationSeconds(Integer raw) {
        if (raw == null) {
            return DEFAULT_MAX_SHOT_DURATION_SECONDS;
        }
        if (raw < MIN_ALLOWED_SHOT_DURATION_SECONDS || raw > MAX_ALLOWED_SHOT_DURATION_SECONDS) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "单镜拆解时长上限须在 4 ~ 60 秒之间");
        }
        return raw;
    }

    /**
     * 根据场景切换点与默认 15 秒上限计算稳定的镜头时间区间。
     *
     * @param totalDurationMs long 原视频总时长毫秒
     * @param detectedCutsMs  List<Long> 转场时间点（毫秒）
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
     * @param detectedCutsMs         List<Long> 转场时间点（毫秒）
     * @param multiShot              boolean 是否多镜头模式
     * @param maxShots               int 允许的最大镜头数
     * @param maxShotDurationSeconds int 单镜拆解时长上限（秒）
     * @return List<SegmentRange> 有序镜头区间列表
     */
    public static List<SegmentRange> computeSegments(long totalDurationMs, List<Long> detectedCutsMs,
                                                     boolean multiShot, int maxShots, int maxShotDurationSeconds) {
        int safeTotal = (int) Math.max(1000L, totalDurationMs);
        int cap = Math.max(1, maxShots);
        int maxDurationSec = Math.max(MIN_ALLOWED_SHOT_DURATION_SECONDS, maxShotDurationSeconds);
        int maxShotDurationMs = maxDurationSec * 1000;
        if (!multiShot || cap == 1) {
            return List.of(new SegmentRange(1, 0, safeTotal, clampDurationSeconds(safeTotal, maxDurationSec)));
        }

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

        List<int[]> merged = new ArrayList<>();
        for (int[] seg : raw) {
            merged.add(new int[]{seg[0], seg[1]});
        }
        // 仅合并低于 1.5s 的噪点片段，且优先并入较短的相邻镜头，保留真实快剪节奏。
        while (merged.size() > 1) {
            int shortIdx = -1;
            for (int i = 0; i < merged.size(); i++) {
                if (merged.get(i)[1] - merged.get(i)[0] < MIN_SHOT_DURATION_MS) {
                    shortIdx = i;
                    break;
                }
            }
            if (shortIdx < 0) {
                break;
            }
            if (shortIdx == 0) {
                merged.get(1)[0] = merged.get(0)[0];
                merged.remove(0);
            } else if (shortIdx == merged.size() - 1) {
                merged.get(shortIdx - 1)[1] = merged.get(shortIdx)[1];
                merged.remove(shortIdx);
            } else {
                int leftLen = merged.get(shortIdx - 1)[1] - merged.get(shortIdx - 1)[0];
                int rightLen = merged.get(shortIdx + 1)[1] - merged.get(shortIdx + 1)[0];
                if (leftLen <= rightLen) {
                    merged.get(shortIdx - 1)[1] = merged.get(shortIdx)[1];
                } else {
                    merged.get(shortIdx + 1)[0] = merged.get(shortIdx)[0];
                }
                merged.remove(shortIdx);
            }
        }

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

    private static int clampDurationSeconds(int durationMs, int maxDurationSec) {
        return Math.max(4, Math.min(maxDurationSec, (int) Math.round(durationMs / 1000.0)));
    }
}
