package com.novanovastudio.task;

import static org.assertj.core.api.Assertions.assertThat;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.task.ViralCloneMediaProcessor.SegmentRange;
import com.novanovastudio.task.ViralCloneMediaProcessor.VideoProbe;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 爆款复刻媒体处理器单元测试：验证镜头切分合并逻辑与音频策略 FFmpeg 命令构造。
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
    void shouldMergeShortCutsSplitLongSegmentsAndRespectMaxShots() {
        // 30 秒视频，存在 1.2s 的过短切点与 18s 的超长段，应被合并拆分后不超过 maxShots
        List<SegmentRange> segments = ViralCloneMediaProcessor.computeSegments(
                30000L, List.of(1200L, 12000L), true, 4);
        assertThat(segments.size()).isBetween(2, 4);
        assertThat(segments.getFirst().startMs()).isEqualTo(0);
        assertThat(segments.getLast().endMs()).isEqualTo(30000);
        for (int i = 0; i < segments.size(); i++) {
            assertThat(segments.get(i).shotIndex()).isEqualTo(i + 1);
            assertThat(segments.get(i).durationSeconds()).isBetween(4, 15);
            if (i > 0) {
                assertThat(segments.get(i).startMs()).isEqualTo(segments.get(i - 1).endMs());
            }
        }
    }

    @Test
    void shouldRespectConfigurableMaxShotDurationSeconds() {
        // 28.7 秒无切点视频，默认 15s 上限应拆成 2 镜（而不是旧的 5 镜）。
        List<SegmentRange> default15 = ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12);
        assertThat(default15).hasSize(2);
        assertThat(default15.getFirst().endMs()).isEqualTo(14350);
        assertThat(default15.getLast().endMs()).isEqualTo(28700);

        // 5s 上限 -> 6 镜；10s 上限 -> 3 镜；30s / 45s 上限 -> 1 镜。
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 5)).hasSize(6);
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 10)).hasSize(3);
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 30)).hasSize(1);
        assertThat(ViralCloneMediaProcessor.computeSegments(28700L, List.of(), true, 12, 45)).hasSize(1);

        assertThat(ViralCloneMediaProcessor.normalizeMaxShotDurationSeconds(null)).isEqualTo(15);
        assertThat(ViralCloneMediaProcessor.normalizeMaxShotDurationSeconds(30)).isEqualTo(30);

        // 28.7 秒带自然切点（5.1s / 15.4s / 25.6s）在 15s 上限下应优先合并相邻段为 2 镜，且生成秒数均不超过 15s。
        List<SegmentRange> mergedWithCuts = ViralCloneMediaProcessor.computeSegments(
                28700L, List.of(5100L, 15400L, 25600L), true, 12, 15);
        assertThat(mergedWithCuts).hasSize(2);
        assertThat(mergedWithCuts.get(0).startMs()).isEqualTo(0);
        assertThat(mergedWithCuts.get(0).endMs()).isEqualTo(15400);
        assertThat(mergedWithCuts.get(0).durationSeconds()).isEqualTo(15);
        assertThat(mergedWithCuts.get(1).startMs()).isEqualTo(15400);
        assertThat(mergedWithCuts.get(1).endMs()).isEqualTo(28700);
        assertThat(mergedWithCuts.get(1).durationSeconds()).isEqualTo(13);
    }

    @Test
    void shouldBuildComposeCommandForNativeKeepSourceAndMuteAudioStrategies() {
        ViralCloneMediaProcessor processor = new ViralCloneMediaProcessor(new NovanovaProperties());
        List<Path> shots = List.of(Path.of("shot1.mp4"), Path.of("shot2.mp4"));
        List<VideoProbe> probes = List.of(
                new VideoProbe(720, 1280, 5000L, true),
                new VideoProbe(720, 1280, 5000L, false));
        Path out = Path.of("out.mp4");

        // native 策略下会为无音轨的第二个分镜注入 anullsrc 并执行音视频 concat
        List<String> nativeCmd = processor.buildComposeCommand(shots, probes, null, "native", out);
        String nativeFilter = nativeCmd.get(nativeCmd.indexOf("-filter_complex") + 1);
        assertThat(nativeFilter).contains("anullsrc").contains("concat=n=2:v=1:a=1[vout][aout]");
        assertThat(nativeCmd).contains("[aout]");

        // keepSource 策略下映射第三个输入（原视频）的音频轨
        List<String> keepCmd = processor.buildComposeCommand(shots, probes, Path.of("source.mp4"), "keepSource", out);
        assertThat(keepCmd).contains("2:a:0", "-shortest");
        assertThat(keepCmd.get(keepCmd.indexOf("-filter_complex") + 1)).contains("concat=n=2:v=1:a=0[vout]");

        // mute 策略下显式禁用音轨
        List<String> muteCmd = processor.buildComposeCommand(shots, probes, null, "mute", out);
        assertThat(muteCmd).contains("-an");
    }
}
