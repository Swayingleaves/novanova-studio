package com.novanovastudio.ai;

import com.mpatric.mp3agic.Mp3File;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.sound.sampled.AudioFileFormat;
import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioSystem;

/**
 * 使用纯 Java 解析上传音频的实际容器（MP3 / WAV）和时长，不依赖 FFprobe。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-12 00:00
 */
public final class AudioMediaProbe {

    /** 识别出的音频媒体信息。 */
    public record ProbeResult(int durationMs, String mimeType) {
    }

    private AudioMediaProbe() {
    }

    /**
     * 校验音频字节并返回实际时长与可信 MIME 类型。
     * <p>
     * 优先根据文件头魔数识别真实容器，拒绝仅靠扩展名伪装的非 MP3/WAV 或视频文件。
     *
     * @param data byte[] 上传音频字节
     * @param fileName String 原始文件名
     * @param properties NovanovaProperties 服务配置（保留签名兼容既有调用方，纯 Java 实现不使用）
     * @return ProbeResult 实际时长（毫秒）和可信 MIME 类型
     * @throws BusinessException 当音频为空、格式不支持或文件损坏时抛出参数错误
     */
    public static ProbeResult probe(byte[] data, String fileName, NovanovaProperties properties) {
        if (data == null || data.length == 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioIsRequired"));
        }
        try {
            if (isIsoBmffVideo(data)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.onlyMP3AndWAVAudioSupported"));
            }
            if (isRiffWave(data)) {
                long durationMs = parseWavDurationMs(data);
                return toResult(durationMs, "audio/wav");
            }
            long mp3DurationMs = parseMp3DurationMs(data);
            return toResult(mp3DurationMs, "audio/mpeg");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.failedToParseAudioChooseAValidMP3OrWAV"));
        }
    }

    /**
     * 校验解析时长并封装结果。
     *
     * @param durationMs long 音频时长（毫秒）
     * @param mimeType String 可信 MIME 类型
     * @return ProbeResult 探测结果
     */
    private static ProbeResult toResult(long durationMs, String mimeType) {
        if (durationMs < 1 || durationMs > Integer.MAX_VALUE) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioMustBeValidMP3OrWAV"));
        }
        return new ProbeResult((int) durationMs, mimeType);
    }

    /**
     * 判断是否为 MP4/MOV 等 ISO BMFF 容器（ftyp box），直接拒绝视频伪装成音频上传。
     *
     * @param data byte[] 文件字节
     * @return boolean 是否为 ISO BMFF 容器
     */
    private static boolean isIsoBmffVideo(byte[] data) {
        return data.length >= 12
                && data[4] == 'f' && data[5] == 't' && data[6] == 'y' && data[7] == 'p';
    }

    /**
     * 判断是否为 RIFF/WAVE 文件头。
     *
     * @param data byte[] 文件字节
     * @return boolean 是否为 WAVE 容器
     */
    private static boolean isRiffWave(byte[] data) {
        return data.length >= 12
                && data[0] == 'R' && data[1] == 'I' && data[2] == 'F' && data[3] == 'F'
                && data[8] == 'W' && data[9] == 'A' && data[10] == 'V' && data[11] == 'E';
    }

    /**
     * 解析 WAV 时长：优先使用 JDK AudioSystem；对于 AudioSystem 不支持的变种（如 IEEE Float WAV）读取 RIFF 块计算。
     *
     * @param data byte[] WAV 字节
     * @return long 时长（毫秒）
     * @throws Exception 文件损坏或缺少必要块时抛出
     */
    private static long parseWavDurationMs(byte[] data) throws Exception {
        try {
            AudioFileFormat format = AudioSystem.getAudioFileFormat(new ByteArrayInputStream(data));
            if (!AudioFileFormat.Type.WAVE.equals(format.getType())) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioMustBeValidMP3OrWAV"));
            }
            AudioFormat audioFormat = format.getFormat();
            int frameLength = format.getFrameLength();
            float frameRate = audioFormat.getFrameRate();
            if (frameLength > 0 && frameRate > 0) {
                return Math.round(frameLength * 1000.0D / frameRate);
            }
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception ignored) {
            // AudioSystem 对部分 IEEE Float 或扩展 WAV 头不支持，回退到标准 RIFF/WAVE 块解析。
        }
        return parseWavRiffChunksDurationMs(data);
    }

    /**
     * 按 RIFF/WAVE 规范扫描 fmt 与 data 块计算时长。
     *
     * @param data byte[] WAV 字节
     * @return long 时长（毫秒）
     */
    private static long parseWavRiffChunksDurationMs(byte[] data) {
        ByteBuffer buffer = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        int byteRate = 0;
        long dataSize = 0;
        int offset = 12;
        while (offset + 8 <= data.length) {
            String chunkId = new String(data, offset, 4, StandardCharsets.US_ASCII);
            long chunkSize = Integer.toUnsignedLong(buffer.getInt(offset + 4));
            int bodyOffset = offset + 8;
            if (bodyOffset + chunkSize > data.length) {
                // 允许尾部截断场景下不再越界读取。
                if ("data".equals(chunkId)) {
                    dataSize = Math.max(0, data.length - bodyOffset);
                }
                break;
            }
            if ("fmt ".equals(chunkId) && chunkSize >= 16) {
                byteRate = buffer.getInt(bodyOffset + 8);
            } else if ("data".equals(chunkId)) {
                dataSize = chunkSize;
            }
            // RIFF 块按 2 字节偶对齐。
            long nextOffset = bodyOffset + chunkSize + (chunkSize & 1L);
            if (nextOffset <= offset || nextOffset > Integer.MAX_VALUE) {
                break;
            }
            offset = (int) nextOffset;
        }
        if (byteRate <= 0 || dataSize <= 0) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioMustBeValidMP3OrWAV"));
        }
        return Math.round(dataSize * 1000.0D / byteRate);
    }

    /**
     * 使用 mp3agic 解析 MP3 MPEG 帧与时长。
     *
     * @param data byte[] MP3 字节
     * @return long 时长（毫秒）
     * @throws Exception 无有效 MPEG 音频帧或文件损坏时抛出
     */
    private static long parseMp3DurationMs(byte[] data) throws Exception {
        Path temp = Files.createTempFile("novanova-mp3-probe-", ".mp3");
        try {
            Files.write(temp, data);
            Mp3File mp3 = new Mp3File(temp);
            if (mp3.getFrameCount() <= 0 || mp3.getLengthInMilliseconds() <= 0) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioMustBeValidMP3OrWAV"));
            }
            return mp3.getLengthInMilliseconds();
        } finally {
            try {
                Files.deleteIfExists(temp);
            } catch (IOException ignored) {
                // 临时文件清理失败不影响已完成的音频校验。
            }
        }
    }
}
