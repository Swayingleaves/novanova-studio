package com.novanovastudio.controller;

import com.novanovastudio.storage.LocalFileObjectStorageProviderAdapter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 本地对象存储 HMAC 签名读取控制器。
 * <p>
 * 对外提供带过期时间与 HMAC-SHA256 签名校验的文件流读取，支持 HTTP Range 分片播放和动态缩略图。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-08 11:12
 */
@Slf4j
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/storage/local")
public class LocalStorageController {

    /** 本地对象存储适配器。 */
    private final LocalFileObjectStorageProviderAdapter localStorageAdapter;

    /**
     * 按 HMAC 临时签名读取本地存储对象，支持 GET 与 HEAD 请求。
     *
     * @param rawObjectKey String 路径中的对象键（可能带前导斜杠）
     * @param expires Long 签名过期时间戳（秒）
     * @param download Integer 是否附件下载（1 为下载）
     * @param fileName String 原始文件名
     * @param mimeType String 媒体类型
     * @param edge Integer 缩略图长边像素（大于 0 时返回缩略图）
     * @param jpeg Integer 缩略图是否转为 JPEG（1 为转换）
     * @param signature String HMAC-SHA256 签名
     * @return Mono<ResponseEntity<Resource>> 文件流响应；无签名、签名无效或过期返回 403，文件不存在返回 404
     */
    @RequestMapping(value = "/read/{*objectKey}", method = {RequestMethod.GET, RequestMethod.HEAD})
    public Mono<ResponseEntity<Resource>> readObject(
            @PathVariable("objectKey") String rawObjectKey,
            @RequestParam(value = "expires", required = false) Long expires,
            @RequestParam(value = "download", required = false, defaultValue = "0") Integer download,
            @RequestParam(value = "fileName", required = false) String fileName,
            @RequestParam(value = "mimeType", required = false) String mimeType,
            @RequestParam(value = "edge", required = false, defaultValue = "0") Integer edge,
            @RequestParam(value = "jpeg", required = false, defaultValue = "0") Integer jpeg,
            @RequestParam(value = "signature", required = false) String signature) {
        return Mono.fromCallable(() -> {
            String objectKey = rawObjectKey == null ? "" : rawObjectKey.replaceAll("^/+", "");
            boolean isDownload = download != null && download == 1;
            int thumbnailEdge = edge == null ? 0 : Math.max(0, edge);
            boolean toJpeg = jpeg != null && jpeg == 1;
            if (expires == null || !localStorageAdapter.verifySignature(objectKey, expires, isDownload, fileName, mimeType, thumbnailEdge, toJpeg, signature)) {
                log.warn("本地存储读取签名校验失败: key={}, expires={}", objectKey, expires);
                return ResponseEntity.status(HttpStatus.FORBIDDEN).<Resource>build();
            }
            Path file = localStorageAdapter.resolveReadableFile(objectKey, thumbnailEdge, toJpeg);
            if (file == null || !Files.isRegularFile(file)) {
                log.warn("本地存储文件不存在: key={}", objectKey);
                return ResponseEntity.status(HttpStatus.NOT_FOUND).<Resource>build();
            }
            MediaType contentType = resolveMediaType(file, mimeType, thumbnailEdge > 0 && toJpeg);
            long remainingSeconds = Math.max(1L, Math.min(3600L, expires - Instant.now().getEpochSecond()));
            ResponseEntity.BodyBuilder response = ResponseEntity.ok()
                    .contentType(contentType)
                    .cacheControl(CacheControl.maxAge(java.time.Duration.ofSeconds(remainingSeconds)).cachePrivate());
            if (StringUtils.hasText(fileName)) {
                ContentDisposition disposition = ContentDisposition.builder(isDownload ? "attachment" : "inline")
                        .filename(fileName, StandardCharsets.UTF_8)
                        .build();
                response.header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString());
            }
            return response.body((Resource) new FileSystemResource(file));
        }).subscribeOn(Schedulers.boundedElastic());
    }

    /**
     * 解析响应的媒体类型。
     *
     * @param file Path 实际输出的文件路径
     * @param requestedMimeType String 签名中携带的媒体类型
     * @param forceJpeg boolean 是否已转换为 JPEG
     * @return MediaType 响应内容类型
     */
    private MediaType resolveMediaType(Path file, String requestedMimeType, boolean forceJpeg) {
        if (forceJpeg) {
            return MediaType.IMAGE_JPEG;
        }
        if (StringUtils.hasText(requestedMimeType)) {
            try {
                return MediaType.parseMediaType(requestedMimeType.trim());
            } catch (IllegalArgumentException ignored) {
                // 忽略非法 MIME，回退文件探测。
            }
        }
        try {
            String probed = Files.probeContentType(file);
            if (StringUtils.hasText(probed)) {
                return MediaType.parseMediaType(probed);
            }
        } catch (IOException | IllegalArgumentException ignored) {
            // 探测失败回退二进制流。
        }
        return MediaType.APPLICATION_OCTET_STREAM;
    }
}
