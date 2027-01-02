package com.novanovastudio.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.novanovastudio.common.BusinessException;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 纯 Java 音频探测单元测试，验证 MP3 / WAV 容器识别、时长计算与伪装文件拒绝。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-23 22:35:00
 */
class AudioMediaProbeTest {

    @Test
    void shouldProbePcmWavDurationAndMimeType() {
        byte[] wav = buildWav(1, 16000, 16, 1, 32000); // 16kHz 单声道 16bit, 16000 帧 = 1000ms
        AudioMediaProbe.ProbeResult result = AudioMediaProbe.probe(wav, "sample.wav", null);
        assertThat(result.mimeType()).isEqualTo("audio/wav");
        assertThat(result.durationMs()).isEqualTo(1000);
    }

    @Test
    void shouldProbeIeeeFloatWavDurationViaRiffFallback() {
        byte[] wav = buildWav(3, 48000, 32, 2, 48000 * 4 * 2 / 2); // 0.5 秒 = 500ms
        AudioMediaProbe.ProbeResult result = AudioMediaProbe.probe(wav, "float.wav", null);
        assertThat(result.mimeType()).isEqualTo("audio/wav");
        assertThat(result.durationMs()).isEqualTo(500);
    }

    @Test
    void shouldProbeValidMp3FramesDurationAndMimeType() {
        byte[] mp3 = buildMinimalMp3(20); // 20 帧 MPEG1 Layer3 44.1kHz ≈ 522ms
        AudioMediaProbe.ProbeResult result = AudioMediaProbe.probe(mp3, "clip.mp3", null);
        assertThat(result.mimeType()).isEqualTo("audio/mpeg");
        assertThat(result.durationMs()).isBetween(500, 550);
    }

    @Test
    void shouldRejectDisguisedMp4VideoAndInvalidBytes() {
        byte[] fakeMp4 = new byte[32];
        System.arraycopy("ftypisom".getBytes(StandardCharsets.US_ASCII), 0, fakeMp4, 4, 8);
        assertThatThrownBy(() -> AudioMediaProbe.probe(fakeMp4, "fake.mp3", null))
                .isInstanceOf(BusinessException.class);

        assertThatThrownBy(() -> AudioMediaProbe.probe(new byte[0], "empty.mp3", null))
                .isInstanceOf(BusinessException.class);

        assertThatThrownBy(() -> AudioMediaProbe.probe("not an audio file".getBytes(StandardCharsets.UTF_8), "bad.mp3", null))
                .isInstanceOf(BusinessException.class);
    }

    @Test
    void shouldProbeFileForWavFloatWavMp3AndRejectFakeMp4(@TempDir Path tempDir) throws Exception {
        Path pcmWav = tempDir.resolve("pcm.wav");
        Files.write(pcmWav, buildWav(1, 16000, 16, 1, 32000));
        AudioMediaProbe.ProbeResult pcmResult = AudioMediaProbe.probeFile(pcmWav, "pcm.wav", null);
        assertThat(pcmResult.mimeType()).isEqualTo("audio/wav");
        assertThat(pcmResult.durationMs()).isEqualTo(1000);

        Path floatWav = tempDir.resolve("float.wav");
        Files.write(floatWav, buildWav(3, 48000, 32, 2, 48000 * 4 * 2 / 2));
        AudioMediaProbe.ProbeResult floatResult = AudioMediaProbe.probeFile(floatWav, "float.wav", null);
        assertThat(floatResult.mimeType()).isEqualTo("audio/wav");
        assertThat(floatResult.durationMs()).isEqualTo(500);

        Path mp3 = tempDir.resolve("clip.mp3");
        Files.write(mp3, buildMinimalMp3(20));
        AudioMediaProbe.ProbeResult mp3Result = AudioMediaProbe.probeFile(mp3, "clip.mp3", null);
        assertThat(mp3Result.mimeType()).isEqualTo("audio/mpeg");
        assertThat(mp3Result.durationMs()).isBetween(500, 550);

        Path fakeMp4 = tempDir.resolve("fake.mp3");
        byte[] fakeBytes = new byte[32];
        System.arraycopy("ftypisom".getBytes(StandardCharsets.US_ASCII), 0, fakeBytes, 4, 8);
        Files.write(fakeMp4, fakeBytes);
        assertThatThrownBy(() -> AudioMediaProbe.probeFile(fakeMp4, "fake.mp3", null))
                .isInstanceOf(BusinessException.class);
    }

    /** 构造标准 RIFF/WAVE 测试字节。 */
    private static byte[] buildWav(int audioFormat, int sampleRate, int bitsPerSample, int channels, int dataBytes) {
        int blockAlign = channels * (bitsPerSample / 8);
        int byteRate = sampleRate * blockAlign;
        ByteBuffer buf = ByteBuffer.allocate(44 + dataBytes).order(ByteOrder.LITTLE_ENDIAN);
        buf.put("RIFF".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(36 + dataBytes);
        buf.put("WAVE".getBytes(StandardCharsets.US_ASCII));
        buf.put("fmt ".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(16);
        buf.putShort((short) audioFormat);
        buf.putShort((short) channels);
        buf.putInt(sampleRate);
        buf.putInt(byteRate);
        buf.putShort((short) blockAlign);
        buf.putShort((short) bitsPerSample);
        buf.put("data".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(dataBytes);
        return buf.array();
    }

    /** 构造指定帧数的 MPEG1 Layer3 128kbps 44.1kHz 立体声测试字节（每帧 417 字节，无 padding）。 */
    private static byte[] buildMinimalMp3(int frameCount) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] frame = new byte[417];
        frame[0] = (byte) 0xFF;
        frame[1] = (byte) 0xFB; // MPEG1, Layer III, 无 CRC
        frame[2] = (byte) 0x90; // 128kbps, 44.1kHz, 无 padding
        frame[3] = (byte) 0x00; // Stereo
        for (int i = 0; i < frameCount; i++) {
            out.writeBytes(frame);
        }
        return out.toByteArray();
    }
}
