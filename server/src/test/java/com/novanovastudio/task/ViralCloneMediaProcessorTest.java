package com.novanovastudio.task;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.task.ViralCloneMediaProcessor.SegmentRange;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 爆款复刻媒体处理器单元测试：验证 V2 真实切点保留、短噪点合并与超长拆分。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 17:00:00
 */
class ViralCloneMediaProcessorTest {

    @Test
    void shouldReturnSingleSegmentWhenMultiShotDisabled() {
        List<SegmentRange> segments = ViralCloneMediaProcessor.computeSegments(12000L, List.of(3000L, 7000L), false, 12);
        assertThat(segments).hasSize(1);
        assertThat(segments.getFirst().shotIndex()).isEqualTo(1);
        assertThat(segments.getFirst().startMs()).isEqualTo(0);
        assertThat(segments.getFirst().endMs()).isEqualTo(12000);
        assertThat(segments.getFirst().durationSeconds()).isEqualTo(12);
    }

    @Test
    void shouldPreserveFastCutsWithoutGreedyMergingTo15Seconds() {
        // 14.8 秒快剪视频含 5 个真实镜头，V2 不再贪心合并成 1 镜。
        List<SegmentRange> segments = ViralCloneMediaProcessor.computeSegments(
                14800L, List.of(3000L, 6200L, 9100L, 12000L), true, 12, 15);
        assertThat(segments).hasSize(5);
        assertThat(segments.get(0).startMs()).isEqualTo(0);
        assertThat(segments.get(0).endMs()).isEqualTo(3000);
        assertThat(segments.get(4).startMs()).isEqualTo(12000);
        assertThat(segments.get(4).endMs()).isEqualTo(14800);
        for (int i = 0; i < segments.size(); i++) {
            assertThat(segments.get(i).shotIndex()).isEqualTo(i + 1);
            assertThat(segments.get(i).durationSeconds()).isBetween(4, 15);
        }
    }

    @Test
    void shouldMergeShortNoiseCutsIntoShorterNeighbor() {
        // 0-1000 (<1.5s) 并入 1000-4000 => 0-4000; 4000-4900 (<1.5s) 比较左右 4000 vs 5100 并入左 => 0-4900
        List<SegmentRange> segments = ViralCloneMediaProcessor.computeSegments(
                10000L, List.of(1000L, 4000L, 4900L), true, 12, 15);
        assertThat(segments).hasSize(2);
        assertThat(segments.get(0).startMs()).isEqualTo(0);
        assertThat(segments.get(0).endMs()).isEqualTo(4900);
        assertThat(segments.get(1).startMs()).isEqualTo(4900);
        assertThat(segments.get(1).endMs()).isEqualTo(10000);
    }

    @Test
    void shouldSplitLongSegmentsAndRespectMaxShots() {
        // 28.7 秒无切点视频，默认 15s 上限应均分成 2 镜。
        List<SegmentRange> default15 = ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12);
        assertThat(default15).hasSize(2);
        assertThat(default15.getFirst().endMs()).isEqualTo(14350);
        assertThat(default15.getLast().endMs()).isEqualTo(28700);

        // 5s 上限 -> 6 镜；10s 上限 -> 3 镜；30s / 45s 上限 -> 1 镜。
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 5)).hasSize(6);
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 10)).hasSize(3);
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 30)).hasSize(1);
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 45)).hasSize(1);

        // 超过 maxShots 时压缩至上限。
        List<SegmentRange> capped = ViralCloneMediaProcessor.computeSegments(
                20000L, List.of(2500L, 5000L, 7500L, 10000L, 12500L, 15000L, 17500L), true, 4, 15);
        assertThat(capped).hasSize(4);
        assertThat(capped.getFirst().startMs()).isEqualTo(0);
        assertThat(capped.getLast().endMs()).isEqualTo(20000);
    }

    @Test
    void shouldNormalizeContinuousShotDurationBoundsAndSplitAt4Seconds() {
        assertThat(ViralCloneMediaProcessor.normalizeMaxShotDurationSeconds(null)).isEqualTo(15);
        for (int sec : List.of(4, 8, 12, 20, 30, 60)) {
            assertThat(ViralCloneMediaProcessor.normalizeMaxShotDurationSeconds(sec)).isEqualTo(sec);
        }
        assertThatThrownBy(() -> ViralCloneMediaProcessor.normalizeMaxShotDurationSeconds(3))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("4 ~ 60");
        assertThatThrownBy(() -> ViralCloneMediaProcessor.normalizeMaxShotDurationSeconds(61))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("4 ~ 60");

        // 12 秒无切点视频按 4 秒上限切分为 3 镜，按 60 秒上限保持 1 镜。
        List<SegmentRange> split4 = ViralCloneMediaProcessor.computeSegments(12000L, List.of(), true, 12, 4);
        assertThat(split4).hasSize(3);
        assertThat(split4.get(0).endMs()).isEqualTo(4000);
        assertThat(split4.get(1).endMs()).isEqualTo(8000);
        assertThat(split4.get(2).endMs()).isEqualTo(12000);
        assertThat(ViralCloneMediaProcessor.computeSegments(45000L, List.of(), true, 12, 60)).hasSize(1);
    }
}
