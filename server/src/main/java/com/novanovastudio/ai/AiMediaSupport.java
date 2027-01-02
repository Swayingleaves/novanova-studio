package com.novanovastudio.ai;

import java.util.Set;
import java.util.Locale;
import com.novanovastudio.common.TextUtils;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.StorageQuotaException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.service.PersistenceService;
import com.novanovastudio.storage.MediaAccessService;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URLConnection;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Base64;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        AiMediaSupport.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  AI媒体引用解析和结果存储支持
 * @createTime   2026-06-24 20:35:00
 */
@Component
@Slf4j
public class AiMediaSupport {

    /** 生成图片转存时限：上游媒体站被限速时不能拖到任务等待超时。 */
    private static final Duration IMAGE_TRANSFER_TIMEOUT = Duration.ofSeconds(150);

    /** 生成字幕转存时限。 */
    private static final Duration SUBTITLE_TRANSFER_TIMEOUT = Duration.ofSeconds(60);

    /** 生成字幕转存最大字节数（10MB）。 */
    private static final long MAX_GENERATED_SUBTITLE_BYTES = 10L * 1024 * 1024;

    /** 生成音频转存最大字节数（200MB，6 分钟 48kHz 立体声 WAV 约 69MB）。 */
    private static final long MAX_GENERATED_AUDIO_BYTES = 200L * 1024 * 1024;

    /** 转存失败后登记远程地址的时限。 */
    private static final Duration MEDIA_REGISTER_TIMEOUT = Duration.ofSeconds(30);

    /** AI HTTP客户端 */
    private final AiHttpClient aiHttpClient;

    /** 业务持久化服务 */
    private final PersistenceService persistenceService;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 私有存储桶读地址签发，测试环境下允许为空 */
    private final ObjectProvider<MediaAccessService> mediaAccessServiceProvider;

    /** 注入媒体解析依赖。 */
    @Autowired
    public AiMediaSupport(AiHttpClient aiHttpClient, PersistenceService persistenceService, NovanovaProperties properties,
                          ObjectProvider<MediaAccessService> mediaAccessServiceProvider) {
        this.aiHttpClient = aiHttpClient;
        this.persistenceService = persistenceService;
        this.properties = properties;
        this.mediaAccessServiceProvider = mediaAccessServiceProvider;
    }

    /** 保留原有测试和内部调用方的三参数构造方式。 */
    public AiMediaSupport(AiHttpClient aiHttpClient, PersistenceService persistenceService, NovanovaProperties properties) {
        this(aiHttpClient, persistenceService, properties, null);
    }

    /**
     * 从图片接口结果中读取二进制内容
     *
     * @param item JSONObject 图片结果项
     * @return Mono<GeneratedBinary> 图片二进制
     */
    public Mono<GeneratedBinary> imageBinary(JSONObject item) {
        String base64 = TextUtils.firstNonEmpty(item.getString("b64_json"));
        if (StringUtils.hasText(base64)) {
            return Mono.fromCallable(() -> {
                byte[] data = Base64.getDecoder().decode(base64);
                // 识别图片文件头，避免JPEG内容被登记为PNG。
                String mimeType = URLConnection.guessContentTypeFromStream(new ByteArrayInputStream(data));
                return new GeneratedBinary(data, TextUtils.firstNonEmpty(mimeType, "image/png"));
            });
        }
        String url = TextUtils.firstNonEmpty(item.getString("url"));
        if (StringUtils.hasText(url)) {
            if (isDataUrl(url)) {
                return Mono.fromSupplier(() -> dataUrlBinary(url, "image/png"));
            }
            return aiHttpClient.downloadRemoteBinary(url, "image/png");
        }
        return Mono.error(new BusinessException(ErrorCode.THIRD_PARTY_CALL_ERROR, SystemMessage.of("business.imageAPIReturnedNeitherB64JsonNorUrl")));
    }

    /**
     * 保存图片接口结果项
     *
     * @param userId Long 用户ID
     * @param item JSONObject 图片结果项
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedImageItem(Long userId, JSONObject item, Integer width, Integer height, Integer durationMs) {
        String url = TextUtils.firstNonEmpty(item.getString("url"));
        if (isHttpUrl(url)) {
            // 上游返回的图片链接先下载转存默认对象存储，同时保留原始链接。
            return storeGeneratedMediaUrl(userId, AiTaskTypes.IMAGE, url,
                    TextUtils.firstNonEmpty(item.getString("mime_type"), item.getString("mimeType"), "image/png"),
                    width, height, durationMs);
        }
        return imageBinary(item).flatMap(binary -> storeGeneratedMedia(userId, AiTaskTypes.IMAGE,
                "generated." + fileExtension(binary.mimeType(), "png"), binary, width, height, durationMs));
    }

    /**
     * 解析参考媒体可访问URL
     *
     * @param userId Long 用户ID
     * @param reference AiTaskMediaReference 参考媒体
     * @return Mono<String> 可访问URL
     */
    public Mono<String> resolveReferenceUrl(Long userId, AiTaskDtos.AiTaskMediaReference reference) {
        if (reference == null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceMediaIsRequired")));
        }
        if (reference.trimStartMs() != null || reference.trimEndMs() != null) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "服务端已移除音频裁剪，请在浏览器端裁剪后重新上传再提交"));
        }
        if (StringUtils.hasText(reference.storageKey())) {
            return resolveStorageKeyUrl(userId, reference.storageKey());
        }
        if (StringUtils.hasText(reference.url())) {
            return signOwnedUrl(reference.url().trim()).flatMap(this::validateReferenceUrl);
        }
        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceMediaNeedsStorageKeyOrUrl")));
    }

    /**
     * 校验媒体归属并解析指定 {@code storageKey} 对应的第三方可访问 URL（自动按 THIRD_PARTY 用途预签名）。
     *
     * @param userId Long 媒体归属用户ID
     * @param storageKey String 媒体存储键
     * @return Mono<String> 可供第三方渠道访问的预签名 URL
     */
    public Mono<String> resolveStorageKeyUrl(Long userId, String storageKey) {
        if (!StringUtils.hasText(storageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceMediaNeedsStorageKeyOrUrl")));
        }
        return persistenceService.getMediaInfoForUser(userId, storageKey.trim(), MediaAccessService.Purpose.THIRD_PARTY)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.referenceMediaNotFoundOrOwnedByAnotherUser"))))
                .map(PersistenceDtos.UploadedMediaResponse::url)
                .flatMap(this::signOwnedUrl)
                .flatMap(this::validateReferenceUrl);
    }

    /**
     * 把本系统对象存储的历史公开地址换成预签名地址，外部地址原样返回。
     *
     * @param url String 参考媒体地址
     * @return Mono<String> 可用地址
     */
    private Mono<String> signOwnedUrl(String url) {
        if (mediaAccessServiceProvider == null) {
            return Mono.just(url);
        }
        return mediaAccessServiceProvider.getObject().signUrl(url, MediaAccessService.Purpose.THIRD_PARTY);
    }

    /**
     * 解析参考媒体二进制
     *
     * @param userId Long 用户ID
     * @param reference AiTaskMediaReference 参考媒体
     * @param defaultMimeType String 默认MIME类型
     * @return Mono<GeneratedBinary> 参考媒体二进制
     */
    public Mono<GeneratedBinary> resolveReferenceBinary(Long userId, AiTaskDtos.AiTaskMediaReference reference, String defaultMimeType) {
        String mimeType = TextUtils.firstNonEmpty(reference.mimeType(), defaultMimeType);
        return resolveReferenceUrl(userId, reference).flatMap(url -> {
            if (isDataUrl(url)) {
                return Mono.fromSupplier(() -> dataUrlBinary(url, mimeType));
            }
            if (isHttpUrl(url)) {
                return aiHttpClient.downloadRemoteBinary(url, mimeType);
            }
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceURLMustUseHTTPHTTPSOrData")));
        });
    }

    /**
     * 校验参考媒体URL协议。
     *
     * @param url String 参考媒体地址
     * @return Mono<String> 规范化地址
     */
    private Mono<String> validateReferenceUrl(String url) {
        String normalized = StringUtils.hasText(url) ? url.trim() : "";
        if (isHttpUrl(normalized) || isDataUrl(normalized)) {
            return Mono.just(normalized);
        }
        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.referenceURLMustUseHTTPHTTPSOrData")));
    }

    /**
     * 保存AI生成媒体
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param binary GeneratedBinary 媒体二进制
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMedia(Long userId, String kind, String fileName, GeneratedBinary binary, Integer width, Integer height, Integer durationMs) {
        return storeGeneratedMedia(userId, kind, fileName, binary, width, height, durationMs, null);
    }

    /**
     * 保存AI生成媒体，并记录下载前的上游原始链接
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param binary GeneratedBinary 媒体二进制
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param sourceUrl String 上游返回的原始链接，base64或二进制结果为null
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMedia(Long userId, String kind, String fileName, GeneratedBinary binary, Integer width, Integer height, Integer durationMs, String sourceUrl) {
        if (!StringUtils.hasText(sourceUrl)) {
            return persistenceService.storeGeneratedMediaForUser(userId, kind, fileName, binary.mimeType(), binary.data(), width, height, durationMs);
        }
        return persistenceService.storeGeneratedMediaForUser(userId, kind, fileName, binary.mimeType(), binary.data(), width, height, durationMs, sourceUrl);
    }

    /**
     * 将上游生成媒体下载并转存全站默认对象存储，同时保留原始链接。
     * <p>
     * 视频流式下载到临时文件后上传，避免整段视频进入堆内存；转存失败时回退为仅登记原始链接，
     * 不因下载、超限、容量不足或上传失败拖垮生成任务。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param sourceUrl String 第三方返回的媒体URL
     * @param mimeType String MIME类型
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaUrl(Long userId, String kind, String sourceUrl, String mimeType, Integer width, Integer height, Integer durationMs) {
        return storeGeneratedMediaUrl(userId, kind, sourceUrl, mimeType, width, height, durationMs, null);
    }

    /**
     * 将上游生成媒体下载并转存全站默认对象存储，同时保留原始链接；遇 HTTP 401/403 且提供鉴权令牌时自动携带 Bearer Token 重试。
     * <p>
     * 当用户云存储空间已满或转存触发容量不足时，跳过云端上传并回退登记有时效的原始临时链接（附带 temporaryStorage/storageQuotaExceeded 标记），
     * 不因容量不足使生成任务失败；其他转存失败同样回退登记原始链接并标记 temporaryStorage。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param sourceUrl String 第三方返回的媒体URL
     * @param mimeType String MIME类型
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param bearerToken String 可选渠道鉴权令牌，仅在无鉴权下载报 401/403 时使用
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaUrl(Long userId, String kind, String sourceUrl, String mimeType, Integer width, Integer height, Integer durationMs, String bearerToken) {
        if (!isHttpUrl(sourceUrl)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generatedMediaURLMustUseHTTPOrHTTPS")));
        }
        String trimmedUrl = sourceUrl.trim();
        Mono<Boolean> hasAvailable = persistenceService.hasStorageAvailable(userId);
        Mono<Boolean> storageAvailable = hasAvailable == null ? Mono.just(true) : hasAvailable.onErrorReturn(true);
        return storageAvailable.flatMap(available -> {
            if (Boolean.FALSE.equals(available)) {
                log.info("用户云存储空间已满，跳过下载转存并回显临时链接: userId={}, kind={}, sourceUrl={}",
                        userId, kind, sanitizeMediaUrlForLog(trimmedUrl));
                return registerRemoteMedia(userId, kind, trimmedUrl, mimeType, null, width, height, durationMs,
                        temporaryMediaMetadata(true))
                        .timeout(MEDIA_REGISTER_TIMEOUT);
            }
            return downloadAndStoreGeneratedMedia(userId, kind, trimmedUrl, mimeType, width, height, durationMs, bearerToken)
                    .onErrorResume(error -> {
                        if (error instanceof StorageQuotaException) {
                            log.warn("AI生成媒体因云存储剩余空间不足跳过云端保存，回退登记临时链接: userId={}, kind={}, sourceUrl={}",
                                    userId, kind, sanitizeMediaUrlForLog(trimmedUrl), error);
                            return registerRemoteMedia(userId, kind, trimmedUrl, mimeType, null, width, height, durationMs,
                                    temporaryMediaMetadata(true))
                                    .timeout(MEDIA_REGISTER_TIMEOUT);
                        }
                        log.error("AI生成媒体转存对象存储失败，回退登记原始链接: userId={}, kind={}, sourceUrl={}",
                                userId, kind, sanitizeMediaUrlForLog(trimmedUrl), error);
                        // 下载已经连不上，不再对同一个地址读响应头，避免任务多停一轮连接超时。
                        return registerRemoteMedia(userId, kind, trimmedUrl, mimeType, null, width, height, durationMs,
                                temporaryMediaMetadata(false))
                                .timeout(MEDIA_REGISTER_TIMEOUT);
                    });
        });
    }

    /**
     * 登记AI生成媒体URL
     * <p>
     * 只登记第三方媒体地址和元数据，不下载不上传对象存储；用于转存失败时回退保留原始链接。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param sourceUrl String 第三方返回的媒体URL
     * @param mimeType String MIME类型
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> registerGeneratedMediaUrl(Long userId, String kind, String sourceUrl, String mimeType, Integer width, Integer height, Integer durationMs) {
        if (!isHttpUrl(sourceUrl)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generatedMediaURLMustUseHTTPOrHTTPS")));
        }
        String trimmedUrl = sourceUrl.trim();
        return aiHttpClient.readRemoteMediaHeaders(trimmedUrl)
                .flatMap(headers -> registerRemoteMedia(userId, kind, trimmedUrl,
                        TextUtils.firstNonEmpty(mimeType, headers.mimeType(), "application/octet-stream"),
                        headers.bytes(), width, height, durationMs));
    }

    /** 构造临时外链元数据标记。 */
    private static JSONObject temporaryMediaMetadata(boolean quotaExceeded) {
        JSONObject metadata = new JSONObject();
        metadata.put("temporaryStorage", true);
        if (quotaExceeded) {
            metadata.put("storageQuotaExceeded", true);
        }
        return metadata;
    }

    /** 只登记原始链接，不再访问该地址。 */
    private Mono<PersistenceDtos.UploadedMediaResponse> registerRemoteMedia(Long userId, String kind, String sourceUrl, String mimeType, Long bytes, Integer width, Integer height, Integer durationMs) {
        return registerRemoteMedia(userId, kind, sourceUrl, mimeType, bytes, width, height, durationMs, null);
    }

    /** 只登记原始链接并附带元数据，不再访问该地址。 */
    private Mono<PersistenceDtos.UploadedMediaResponse> registerRemoteMedia(Long userId, String kind, String sourceUrl, String mimeType, Long bytes, Integer width, Integer height, Integer durationMs, JSONObject metadata) {
        return persistenceService.registerRemoteMediaForUser(userId, new PersistenceDtos.RegisterRemoteMediaRequest(
                kind, sourceUrl, null, mimeType, bytes, width, height, durationMs, metadata));
    }

    /**
     * 下载并转存上游生成的字幕文件（.srt / .jsonl，上限 10MB）。
     * <p>
     * 失败或云存储空间不足时自动回退登记原始外链并标记 {@code temporaryStorage}，不阻断整单音频任务成功。
     *
     * @param userId Long 用户ID
     * @param sourceUrl String 上游字幕下载 URL
     * @param format String 字幕格式（srt 或 jsonl）
     * @return Mono<UploadedMediaResponse> 已保存或已回退登记的字幕媒体记录
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedSubtitleUrl(Long userId, String sourceUrl, String format) {
        if (!isHttpUrl(sourceUrl)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.generatedMediaURLMustUseHTTPOrHTTPS")));
        }
        String trimmedUrl = sourceUrl.trim();
        String normalizedFormat = "jsonl".equalsIgnoreCase(format == null ? "" : format.trim()) ? "jsonl" : "srt";
        String mimeType = "jsonl".equals(normalizedFormat) ? "application/x-ndjson" : "application/x-subrip";
        Mono<Boolean> hasAvailable = persistenceService.hasStorageAvailable(userId);
        Mono<Boolean> storageAvailable = hasAvailable == null ? Mono.just(true) : hasAvailable.onErrorReturn(true);
        return storageAvailable.flatMap(available -> {
            if (Boolean.FALSE.equals(available)) {
                log.info("用户云存储空间已满，字幕文件跳过转存并回退外链: userId={}, format={}, sourceUrl={}",
                        userId, normalizedFormat, sanitizeMediaUrlForLog(trimmedUrl));
                return registerRemoteMedia(userId, "subtitle", trimmedUrl, mimeType, null, null, null, null,
                        temporaryMediaMetadata(true))
                        .timeout(MEDIA_REGISTER_TIMEOUT);
            }
            return aiHttpClient.downloadRemoteBinary(trimmedUrl, mimeType, SUBTITLE_TRANSFER_TIMEOUT)
                    .flatMap(binary -> {
                        if (binary.data() == null || binary.data().length == 0 || binary.data().length > MAX_GENERATED_SUBTITLE_BYTES) {
                            return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR,
                                    SystemMessage.of("business.remoteMediaExceedsLimit")));
                        }
                        return storeGeneratedMedia(userId, "subtitle", "generated." + normalizedFormat,
                                new GeneratedBinary(binary.data(), mimeType), null, null, null, trimmedUrl);
                    })
                    .onErrorResume(error -> {
                        boolean quotaExceeded = error instanceof StorageQuotaException;
                        log.warn("AI生成字幕转存失败，回退登记原始链接: userId={}, format={}, sourceUrl={}, error={}",
                                userId, normalizedFormat, sanitizeMediaUrlForLog(trimmedUrl), error.getMessage());
                        return registerRemoteMedia(userId, "subtitle", trimmedUrl, mimeType, null, null, null, null,
                                temporaryMediaMetadata(quotaExceeded))
                                .timeout(MEDIA_REGISTER_TIMEOUT);
                    });
        });
    }

    /**
     * 下载上游生成媒体并转存对象存储。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param sourceUrl String 第三方媒体地址
     * @param mimeType String MIME类型
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> downloadAndStoreGeneratedMedia(Long userId, String kind, String sourceUrl, String mimeType, Integer width, Integer height, Integer durationMs, String bearerToken) {
        String defaultMimeType = AiTaskTypes.VIDEO.equals(kind)
                ? "video/mp4"
                : AiTaskTypes.AUDIO.equals(kind) ? "audio/wav" : "image/png";
        String resolvedMimeType = TextUtils.firstNonEmpty(mimeType, defaultMimeType);
        if (AiTaskTypes.VIDEO.equals(kind) || AiTaskTypes.AUDIO.equals(kind)) {
            return storeRemoteStreamedMediaFile(userId, kind, sourceUrl, resolvedMimeType, durationMs, bearerToken);
        }
        // 图片转存必须有时限：上游媒体站被限速时会一直读不完，任务只能等到轮询超时。
        return aiHttpClient.downloadRemoteBinary(sourceUrl, resolvedMimeType, IMAGE_TRANSFER_TIMEOUT)
                .onErrorResume(error -> {
                    if (isAuthRejected(error) && StringUtils.hasText(bearerToken)) {
                        log.info("上游媒体下载被拒绝，携带渠道鉴权重试转存: kind={}, sourceUrl={}", kind, sanitizeMediaUrlForLog(sourceUrl));
                        return aiHttpClient.downloadRemoteBinaryWithBearer(sourceUrl, resolvedMimeType, IMAGE_TRANSFER_TIMEOUT, bearerToken);
                    }
                    return Mono.error(error);
                })
                .flatMap(binary -> storeGeneratedMedia(userId, kind, "generated." + fileExtension(binary.mimeType(), "bin"),
                        binary, width, height, durationMs, sourceUrl));
    }

    /**
     * 流式下载视频或音频到临时文件后上传对象存储，避免大文件进入 JVM 堆内存；成功、失败和取消都会清理临时文件。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型（video 或 audio）
     * @param sourceUrl String 第三方媒体地址
     * @param mimeType String 默认MIME类型
     * @param durationMs Integer 时长毫秒
     * @param bearerToken String 可选渠道鉴权令牌
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> storeRemoteStreamedMediaFile(
            Long userId, String kind, String sourceUrl, String mimeType, Integer durationMs, String bearerToken) {
        long maximumBytes = AiTaskTypes.AUDIO.equals(kind)
                ? Math.max(1L, Math.min(maximumGeneratedVideoBytes(), MAX_GENERATED_AUDIO_BYTES))
                : maximumGeneratedVideoBytes();
        String defaultExt = AiTaskTypes.AUDIO.equals(kind) ? "wav" : "mp4";
        String fileExt = fileExtension(mimeType, defaultExt);
        return Mono.usingWhen(
                Mono.fromCallable(() -> Files.createTempFile("novanova-generated-" + kind + "-", "." + fileExt))
                        .subscribeOn(Schedulers.boundedElastic()),
                file -> aiHttpClient.downloadRemoteMediaToFile(sourceUrl, mimeType, file, maximumBytes)
                        .onErrorResume(error -> {
                            if (isAuthRejected(error) && StringUtils.hasText(bearerToken)) {
                                log.info("上游媒体下载被拒绝，携带渠道鉴权重试转存: kind={}, sourceUrl={}", kind, sanitizeMediaUrlForLog(sourceUrl));
                                return aiHttpClient.downloadRemoteMediaToFileWithBearer(sourceUrl, mimeType, file, maximumBytes, bearerToken);
                            }
                            return Mono.error(error);
                        })
                        .flatMap(downloaded -> {
                            String effectiveMime = TextUtils.firstNonEmpty(downloaded.mimeType(), mimeType);
                            // 服务端按 MIME 推断扩展名，避免上游返回泛化的 application/octet-stream 丢失音频格式后缀。
                            String ext = "application/octet-stream".equalsIgnoreCase(effectiveMime)
                                    ? defaultExt : fileExtension(effectiveMime, defaultExt);
                            return persistenceService.storeGeneratedMediaFileForUser(userId, kind,
                                    "generated." + ext, effectiveMime, file,
                                    null, null, durationMs, sourceUrl);
                        }),
                this::deleteTemporaryFile,
                (file, error) -> deleteTemporaryFile(file),
                file -> deleteTemporaryFile(file));
    }

    /** 判断下载异常是否因上游返回 HTTP 401/403 鉴权拒绝。 */
    private static boolean isAuthRejected(Throwable error) {
        if (!(error instanceof AiProviderException providerException) || providerException.getDetails() == null) {
            return false;
        }
        Integer status = providerException.getDetails().httpStatus();
        return Integer.valueOf(401).equals(status) || Integer.valueOf(403).equals(status);
    }

    /**
     * 清理生成媒体转存临时文件。
     *
     * @param file Path 临时文件
     * @return Mono<Void> 清理结果
     */
    private Mono<Void> deleteTemporaryFile(Path file) {
        return Mono.fromRunnable(() -> {
            try {
                Files.deleteIfExists(file);
            } catch (IOException exception) {
                log.info("清理生成媒体临时文件失败: file={}", file);
            }
        }).subscribeOn(Schedulers.boundedElastic()).then();
    }

    /**
     * 获取生成视频转存允许的最大字节数，沿用视频合成源文件限制。
     *
     * @return long 最大字节数
     */
    private long maximumGeneratedVideoBytes() {
        return Math.max(1L, properties.getAi().getVideoComposition().getMaximumInputBytes());
    }

    /**
     * 去除媒体地址中的查询参数，避免签名信息进入日志。
     *
     * @param url String 媒体地址
     * @return String 可安全记录的媒体地址
     */
    private String sanitizeMediaUrlForLog(String url) {
        if (!StringUtils.hasText(url)) {
            return "";
        }
        int queryIndex = url.indexOf('?');
        return queryIndex < 0 ? url : url.substring(0, queryIndex) + "?***";
    }

    /**
     * 解析base64格式data URL
     *
     * @param url String data URL
     * @param defaultMimeType String 默认MIME类型
     * @return GeneratedBinary 二进制内容
     */
    public GeneratedBinary dataUrlBinary(String url, String defaultMimeType) {
        int commaIndex = url.indexOf(',');
        if (commaIndex < 0 || !url.substring(0, commaIndex).contains(";base64")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.dataURLMustBeBase64Encoded"));
        }
        String header = url.substring(5, commaIndex);
        String mimeType = TextUtils.firstNonEmpty(header.split(";")[0], defaultMimeType);
        return new GeneratedBinary(Base64.getDecoder().decode(url.substring(commaIndex + 1)), mimeType);
    }

    /**
     * 根据MIME类型获取扩展名
     *
     * @param mimeType String MIME类型
     * @param defaultExtension String 默认扩展名
     * @return String 扩展名
     */
    public String fileExtension(String mimeType, String defaultExtension) {
        if (!StringUtils.hasText(mimeType) || !mimeType.contains("/")) {
            return defaultExtension;
        }
        String normalized = mimeType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "image/jpeg", "image/jpg" -> "jpg";
            case "audio/mpeg", "audio/mp3" -> "mp3";
            case "audio/wav", "audio/x-wav", "audio/wave" -> "wav";
            case "audio/ogg" -> "ogg";
            case "audio/pcm" -> "pcm";
            case "application/x-subrip" -> "srt";
            case "application/x-ndjson" -> "jsonl";
            default -> normalized.substring(normalized.indexOf('/') + 1).replace("jpeg", "jpg").replace("mpeg", "mp3");
        };
    }

    /**
     * 判断是否为HTTP媒体地址
     *
     * @param url String 媒体地址
     * @return boolean 是否为HTTP地址
     */
    public boolean isHttpUrl(String url) {
        if (!StringUtils.hasText(url)) return false;
        String normalized = url.trim().toLowerCase(java.util.Locale.ROOT);
        return normalized.startsWith("http://") || normalized.startsWith("https://");
    }

    /**
     * 判断是否为data URL。
     *
     * @param url String 媒体地址
     * @return boolean 是否为data URL
     */
    private boolean isDataUrl(String url) {
        return StringUtils.hasText(url) && url.regionMatches(true, 0, "data:", 0, 5);
    }

    /**
     * 把语音格式规整为供应商支持的取值，不支持时回退 mp3。
     *
     * @param value String 原始格式
     * @param supported Set 供应商支持的非 mp3 格式
     * @return String 规整后的格式
     */
    public static String speechFormat(String value, Set<String> supported) {
        String format = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        return "mp3".equals(format) || supported.contains(format) ? format : "mp3";
    }

    /**
     * 语音格式对应的 MIME 类型，未识别格式按 mp3 处理。
     *
     * @param format String 语音格式
     * @return String MIME 类型
     */
    public static String mimeForSpeechFormat(String format) {
        return switch (format) {
            case "wav" -> "audio/wav";
            case "pcm" -> "audio/pcm";
            case "flac" -> "audio/flac";
            case "ogg_opus" -> "audio/ogg";
            default -> "audio/mpeg";
        };
    }
}
