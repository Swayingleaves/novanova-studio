package com.novanovastudio.logging;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.MediaType;
import org.springframework.util.StringUtils;

/**
 * 流式正文限长采样器：在不完整缓冲和复制全量正文的条件下采集日志摘要。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-11 21:18
 */
final class RequestBodyCapture {

    /** 默认最大采样字节数（64KB）。 */
    static final int MAX_CAPTURE_BYTES = 64 * 1024;

    /** 最大日志正文字符数。 */
    static final int MAX_BODY_LENGTH = 20_000;

    /** 采样字节上限。 */
    private final int maxCaptureBytes;

    /** 已采集的前缀字节缓冲。 */
    private final ByteArrayOutputStream bufferStream = new ByteArrayOutputStream();

    /** 累计流经的正文字节总数。 */
    private long totalBytes;

    /** 是否超过采样字节上限。 */
    private boolean exceeded;

    /**
     * 使用指定采样上限创建正文采样器。
     *
     * @param maxCaptureBytes int 最大采样字节数
     */
    RequestBodyCapture(int maxCaptureBytes) {
        this.maxCaptureBytes = Math.max(0, maxCaptureBytes);
    }

    /**
     * 在透传流中采样数据块，不修改原 DataBuffer 读指针。
     *
     * @param buffer DataBuffer 透传的数据块
     */
    synchronized void append(DataBuffer buffer) {
        if (buffer == null) {
            return;
        }
        int readable = buffer.readableByteCount();
        if (readable <= 0) {
            return;
        }
        totalBytes += readable;
        int remaining = maxCaptureBytes - bufferStream.size();
        if (remaining > 0) {
            int toCopy = Math.min(readable, remaining);
            byte[] chunk = new byte[toCopy];
            try (DataBuffer.ByteBufferIterator iterator = buffer.readableByteBuffers()) {
                int offset = 0;
                while (offset < toCopy && iterator.hasNext()) {
                    ByteBuffer byteBuffer = iterator.next();
                    int length = Math.min(toCopy - offset, byteBuffer.remaining());
                    byteBuffer.get(chunk, offset, length);
                    offset += length;
                }
            }
            bufferStream.writeBytes(chunk);
        }
        if (totalBytes > maxCaptureBytes) {
            exceeded = true;
            // 超出采样上限后不再保留半截正文，避免截断 JSON 跳过脱敏规则。
            bufferStream.reset();
        }
    }

    /**
     * 返回流经的累计字节数。
     *
     * @return long 累计字节数
     */
    synchronized long totalBytes() {
        return totalBytes;
    }

    /**
     * 格式化请求正文日志摘要（含脱敏与截断）。
     *
     * @param contentType MediaType 请求内容类型
     * @param encoding String Content-Encoding 请求头
     * @return String 日志摘要
     */
    synchronized String formatRequestSummary(MediaType contentType, String encoding) {
        if (totalBytes == 0) {
            return "";
        }
        if (!isTextMedia(contentType)) {
            return "[非文本请求体已省略, size=" + totalBytes + "]";
        }
        if (StringUtils.hasText(encoding) && !"identity".equalsIgnoreCase(encoding)) {
            return "[请求体已压缩(encoding=" + encoding + ")，内容已省略]";
        }
        if (exceeded) {
            return "[请求体超过采样上限已省略, size=" + totalBytes + "]";
        }
        Charset charset = resolveCharset(contentType);
        String sanitized = LogSanitizer.sanitizeBody(bufferStream.toString(charset), contentType);
        return truncate(sanitized, "...[日志正文已截断, 原长度=");
    }

    /**
     * 格式化错误响应正文日志摘要（含脱敏与截断）。
     *
     * @param contentType MediaType 响应内容类型
     * @return String 错误正文摘要，未写入正文时返回 null
     */
    synchronized String formatErrorSummary(MediaType contentType) {
        if (totalBytes == 0) {
            return null;
        }
        if (!isTextMedia(contentType)) {
            return "[非文本错误响应体已省略, size=" + totalBytes + "]";
        }
        if (exceeded) {
            return "[错误响应体超过采样上限已省略, size=" + totalBytes + "]";
        }
        Charset charset = resolveCharset(contentType);
        String sanitized = LogSanitizer.sanitizeBody(bufferStream.toString(charset), contentType);
        return truncate(sanitized, "...[内容已截断, 原长度=");
    }

    /**
     * 判断是否为可按文本解析的媒体类型。
     *
     * @param mediaType MediaType 媒体类型
     * @return boolean 是否为文本类型
     */
    static boolean isTextMedia(MediaType mediaType) {
        if (mediaType == null) {
            return true;
        }
        String value = mediaType.toString().toLowerCase(java.util.Locale.ROOT);
        return value.contains("json") || value.contains("xml") || value.startsWith("text/") || value.contains("form");
    }

    /**
     * 从 Content-Type 解析字符集，未指定时使用 UTF-8。
     *
     * @param mediaType MediaType 媒体类型
     * @return Charset 字符集
     */
    private static Charset resolveCharset(MediaType mediaType) {
        return mediaType != null && mediaType.getCharset() != null ? mediaType.getCharset() : StandardCharsets.UTF_8;
    }

    /**
     * 按字符数上限截断文本。
     *
     * @param body String 原始文本
     * @param suffixPrefix String 截断说明前缀
     * @return String 截断后的文本
     */
    private static String truncate(String body, String suffixPrefix) {
        if (body == null || body.length() <= MAX_BODY_LENGTH) {
            return body;
        }
        return body.substring(0, MAX_BODY_LENGTH) + suffixPrefix + body.length() + "]";
    }
}
