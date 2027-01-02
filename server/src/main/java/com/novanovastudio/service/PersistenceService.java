package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.firstNonEmpty;
import static com.novanovastudio.common.TextUtils.formatIsoTime;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AudioMediaProbe;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.ImageCompressor;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.storage.ObjectStorageService;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLConnection;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.codec.multipart.FilePart;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        PersistenceService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式业务持久化服务
 * @createTime   2026-06-24 18:35:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PersistenceService {

    /** 头像最大文件大小（字节） */
    private static final long AVATAR_MAX_FILE_SIZE_BYTES = 2L * 1024 * 1024;

    /** 音频上传最大文件大小（字节，覆盖分轨源音频上限 90MB）。 */
    private static final long AUDIO_MAX_FILE_SIZE_BYTES = 90L * 1024 * 1024;

    /** 自定义字幕上传最大文件大小（字节，5MB）。 */
    private static final long SUBTITLE_MAX_FILE_SIZE_BYTES = 5L * 1024 * 1024;

    /** 业务仓储 */
    private final PersistenceRepository repository;

    /** 刷新个人复制画布的私有媒体授权，不影响其他媒体。 */
    private final SharedCopyMediaAccessService sharedCopyMediaAccessService;

    /** 实际存储对象计量和欠费控制。 */
    private final StorageBillingService storageBillingService;

    /** 外部媒体下载客户端 */
    private final AiHttpClient aiHttpClient;

    /** 私有存储桶读地址签发。 */
    private final MediaAccessService mediaAccessService;

    /** 当前用户提供器 */
    private final CurrentUserProvider currentUserProvider;

    /** 服务配置 */
    private final NovanovaProperties properties;

    /** 对象存储服务 */
    private final ObjectStorageService objectStorageService;

    /** 对象存储配置服务。 */
    private final ObjectStorageConfigService objectStorageConfigService;


    /**
     * 创建或派发会产生文件的任务前统一检查欠费和存储选择。
     * @param userId 任务用户
     * @return 检查完成信号
     */
    public Mono<Void> requireStorageWritable(Long userId) {
        return requireStorageWritable(userId, 1L);
    }

    /**
     * 创建或派发会产生文件的任务前统一检查欠费、最小剩余空间和存储选择。
     *
     * @param userId 任务用户
     * @param minimumBytes 至少需要可用的字节数
     * @return 检查完成信号
     */
    public Mono<Void> requireStorageWritable(Long userId, long minimumBytes) {
        return storageBillingService.requireWritable(userId, minimumBytes).then(objectStorageConfigService.getPlatformObjectStorageConfig()).then();
    }

    /**
     * AI 生成任务准入校验：仅检查账单欠费、团队成员状态与全站对象存储配置，不因云存储空间满阻止生成。
     *
     * @param userId 任务用户
     * @return 检查完成信号
     */
    public Mono<Void> requireTaskStorageEligible(Long userId) {
        return storageBillingService.requireAccountWritable(userId)
                .then(objectStorageConfigService.getPlatformObjectStorageConfig())
                .then();
    }

    /**
     * 判断用户云存储是否仍有可用空间，供 AI 生成结果决定是否尝试上传对象存储。
     *
     * @param userId 用户ID
     * @return 是否有可用空间
     */
    public Mono<Boolean> hasStorageAvailable(Long userId) {
        return storageBillingService.hasStorageAvailable(userId);
    }

    /**
     * 上传媒体并保存元数据。
     *
     * @param file FilePart 媒体文件
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @param compressImage boolean 为 true 且类型是图片时，先按封面质量策略压缩
     * @return Mono<UploadedMediaResponse> 上传结果
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> uploadMedia(FilePart file, PersistenceDtos.RegisterRemoteMediaRequest input, boolean compressImage) {
        // 上传前读取全站默认对象存储配置，媒体记录仍归属当前用户。
        String kind = normalizeMediaKind(input.kind());
        return currentUserProvider.currentUserId().flatMap(userId -> {
            // 音频文件上限 90MB，使用临时文件流式落盘校验并上传，避免大文件占满 JVM 堆内存。
            if ("audio".equals(kind)) {
                return uploadAudioStream(userId, file, input);
            }
            return readFilePart(file).flatMap(fileBytes -> {
                if ("avatar".equals(kind) && fileBytes.length > AVATAR_MAX_FILE_SIZE_BYTES) {
                    return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.avatarMustNotExceed2MB")));
                }
                if ("subtitle".equals(kind)) {
                    validateSubtitleUpload(fileBytes, file.filename());
                }
                return objectStorageConfigService.getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> {
                    String mimeType = "subtitle".equals(kind)
                            ? "application/x-subrip"
                            : firstNonEmpty(input.mimeType(), file.headers().getContentType() == null ? null : file.headers().getContentType().toString(), URLConnection.guessContentTypeFromName(file.filename()), "application/octet-stream");
                    return compressUploadedImage(fileBytes, mimeType, file.filename(), compressImage, kind).flatMap(compressed -> {
                        String storedMimeType = compressed.changed() ? compressed.mimeType() : mimeType;
                        String storedFileName = compressed.changed() ? compressed.fileName() : file.filename();
                        Integer storedWidth = compressed.changed() ? compressed.width() : input.width();
                        Integer storedHeight = compressed.changed() ? compressed.height() : input.height();
                        byte[] storedBytes = compressed.data();
                        String storageKey = firstNonEmpty(input.storageKey(), kind + ":" + PersistenceSupport.newId());
                        String objectKey = PersistenceSupport.buildObjectKey(objectStorageConfig, kind, storedFileName, storedMimeType);
                        Integer storedDuration = input.durationMs() == null || input.durationMs() < 0 ? null : input.durationMs();
                        return resolveClientVideoCoverKey(userId, kind, input.metadata())
                                .flatMap(coverObjectKey -> putObject(objectStorageConfig, objectKey, storedBytes, storedMimeType,
                                        StorageFileService.describe(storedFileName, kind, storedMimeType, "upload"))
                                        .flatMap(publicUrl -> {
                                            JSONObject metadata = uploadMediaMetadata(input.metadata(), kind, coverObjectKey);
                                            PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, kind, null, publicUrl, objectKey, objectStorageConfig, storedMimeType, (long) storedBytes.length, storedWidth, storedHeight, storedDuration, metadata);
                                            return saveUploadedMedia(record);
                                        }));
                    });
                });
            });
        });
    }

    /**
     * 通过临时文件流式接收、探测并上传音频文件（上限 90MB），无论成功、失败或取消均删除临时文件。
     *
     * @param userId Long 当前用户ID
     * @param file FilePart 上传音频分片
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 上传后的音频媒体信息
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> uploadAudioStream(
            Long userId,
            FilePart file,
            PersistenceDtos.RegisterRemoteMediaRequest input) {
        return Mono.usingWhen(
                Mono.fromCallable(() -> Files.createTempFile("novanova-upload-audio-", ".tmp"))
                        .subscribeOn(Schedulers.boundedElastic()),
                tempFile -> file.transferTo(tempFile)
                        .then(Mono.fromCallable(() -> Files.size(tempFile)).subscribeOn(Schedulers.boundedElastic()))
                        .flatMap(fileSize -> {
                            if (fileSize < 1 || fileSize > AUDIO_MAX_FILE_SIZE_BYTES) {
                                return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.audioIsRequiredAndMustNotExceed90MB")));
                            }
                            return Mono.zip(
                                    objectStorageConfigService.getPlatformObjectStorageConfig(),
                                    Mono.fromCallable(() -> AudioMediaProbe.probeFile(tempFile, file.filename(), properties))
                                            .subscribeOn(Schedulers.boundedElastic())
                            ).flatMap(tuple -> {
                                PersistenceDtos.ObjectStorageConfig objectStorageConfig = tuple.getT1();
                                AudioMediaProbe.ProbeResult probeResult = tuple.getT2();
                                String objectMimeType = probeResult.mimeType();
                                String storedFileName = firstNonEmpty(file.filename(), "audio." + (objectMimeType.equals("audio/mpeg") ? "mp3" : "wav"));
                                String storageKey = firstNonEmpty(input.storageKey(), "audio:" + PersistenceSupport.newId());
                                String objectKey = PersistenceSupport.buildObjectKey(objectStorageConfig, "audio", storedFileName, objectMimeType);
                                Integer storedDuration = probeResult.durationMs() < 0 ? null : probeResult.durationMs();
                                return putObject(objectStorageConfig, objectKey, tempFile, objectMimeType,
                                        StorageFileService.describe(storedFileName, "audio", objectMimeType, "upload"))
                                        .flatMap(publicUrl -> {
                                            PersistenceRecords.MediaFileRecord record = buildMediaRecord(
                                                    userId, storageKey, "audio", null, publicUrl, objectKey,
                                                    objectStorageConfig, objectMimeType, fileSize,
                                                    input.width(), input.height(), storedDuration, input.metadata());
                                            return saveUploadedMedia(record);
                                        });
                            });
                        }),
                this::deleteUploadTempFile,
                (tempFile, error) -> deleteUploadTempFile(tempFile),
                this::deleteUploadTempFile);
    }

    /**
     * 校验上传的自定义字幕文件：大小 1B~5MB、扩展名为 .srt、且必须为合法 UTF-8 编码。
     *
     * @param fileBytes byte[] 字幕文件字节
     * @param fileName String 原始文件名
     * @throws BusinessException 不满足大小、扩展名或 UTF-8 编码要求时抛出
     */
    private void validateSubtitleUpload(byte[] fileBytes, String fileName) {
        if (fileBytes == null || fileBytes.length < 1 || fileBytes.length > SUBTITLE_MAX_FILE_SIZE_BYTES) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.subtitleMustBeValidSrtUtf8AndNotExceed5MB"));
        }
        String normalizedName = fileName == null ? "" : fileName.trim().toLowerCase(Locale.ROOT);
        if (!normalizedName.endsWith(".srt")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.subtitleMustBeValidSrtUtf8AndNotExceed5MB"));
        }
        try {
            StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(fileBytes));
        } catch (CharacterCodingException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.subtitleMustBeValidSrtUtf8AndNotExceed5MB"));
        }
    }

    /**
     * 清理音频上传临时文件。
     *
     * @param file Path 临时文件路径
     * @return Mono<Void> 清理完成信号
     */
    private Mono<Void> deleteUploadTempFile(Path file) {
        return Mono.fromRunnable(() -> {
            try {
                Files.deleteIfExists(file);
            } catch (IOException exception) {
                log.warn("清理音频上传临时文件失败: file={}", file, exception);
            }
        }).subscribeOn(Schedulers.boundedElastic()).then();
    }

    /**
     * 把服务端提取的视频封面关联到上传媒体，保留调用方提供的其他元数据。
     *
     * @param source 上传请求中的元数据
     * @param kind 已规范化的媒体类型
     * @param coverObjectKey 服务端生成的封面对象键
     * @return 写入媒体记录的元数据
     */
    private JSONObject uploadMediaMetadata(JSONObject source, String kind, String coverObjectKey) {
        if (!"video".equals(kind)) {
            return source;
        }
        JSONObject metadata = source == null ? new JSONObject() : new JSONObject(source);
        // 封面对象键由服务端根据已校验的图片记录写入，不直接使用客户端提交的 coverObjectKey。
        metadata.remove("coverObjectKey");
        metadata.remove("coverStorageKey");
        if (StringUtils.hasText(coverObjectKey)) {
            metadata.put("coverObjectKey", coverObjectKey);
        }
        return metadata;
    }

    /**
     * 校验前端上传视频时附带的 coverStorageKey（必须是当前用户已上传的图片），返回其对象键。
     *
     * @param userId Long 当前用户ID
     * @param kind String 媒体类型
     * @param source JSONObject 客户端上传元数据
     * @return Mono&lt;String&gt; 已校验的封面对象键；未提供或无效时为空字符串
     */
    private Mono<String> resolveClientVideoCoverKey(Long userId, String kind, JSONObject source) {
        if (!"video".equals(kind) || source == null) {
            return Mono.just("");
        }
        String coverStorageKey = firstNonEmpty(source.getString("coverStorageKey"));
        if (!StringUtils.hasText(coverStorageKey)) {
            return Mono.just("");
        }
        return repository.getMedia(userId, coverStorageKey)
                .filter(record -> "image".equals(record.getKind()) && StringUtils.hasText(record.getObjectStorageKey()))
                .map(PersistenceRecords.MediaFileRecord::getObjectStorageKey)
                .defaultIfEmpty("")
                .onErrorReturn("");
    }

    /**
     * 技能封面等需要压缩的图片先缩小体积，其它上传保持原文件。
     *
     * @param data byte[] 原始字节
     * @param mimeType String 原始媒体类型
     * @param fileName String 原始文件名
     * @param compressImage boolean 调用方是否要求压缩
     * @param kind String 媒体类型
     * @return Mono<CompressedImage> 实际要存储的图片
     */
    private Mono<ImageCompressor.CompressedImage> compressUploadedImage(byte[] data, String mimeType, String fileName, boolean compressImage, String kind) {
        if (!compressImage || !"image".equals(kind)) {
            return Mono.just(ImageCompressor.CompressedImage.unchanged(data, mimeType, fileName));
        }
        return Mono.fromCallable(() -> ImageCompressor.compress(data, mimeType, fileName)).subscribeOn(Schedulers.boundedElastic());
    }

    /**
     * 登记远程媒体
     *
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> registerRemoteMedia(PersistenceDtos.RegisterRemoteMediaRequest input) {
        // 远程媒体只登记URL和元数据，不执行文件上传。
        if (!StringUtils.hasText(input.sourceUrl())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.remoteURLIsRequired")));
        }
        if ("audio".equalsIgnoreCase(input.kind())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.uploadAudioToValidateItsFormatAndDuration")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> registerRemoteMediaForUser(userId, input));
    }

    /**
     * 为指定用户登记远程媒体
     *
     * @param userId Long 用户ID
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> registerRemoteMediaForUser(Long userId, PersistenceDtos.RegisterRemoteMediaRequest input) {
        // AI异步任务没有请求上下文时，通过显式用户ID登记第三方返回的原始媒体URL，不上传对象存储。
        if (!StringUtils.hasText(input.sourceUrl())) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.remoteURLIsRequired")));
        }
        boolean allowTemporaryAudio = input.metadata() != null && input.metadata().getBooleanValue("temporaryStorage");
        if ("audio".equalsIgnoreCase(input.kind()) && !allowTemporaryAudio) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.uploadAudioToValidateItsFormatAndDuration")));
        }
        String sourceUrl = input.sourceUrl().trim();
        return aiHttpClient.validateRemoteMediaUrl(sourceUrl)
                .then(saveRemoteMediaForUser(userId, input));
    }

    /**
     * 保存远程媒体记录。
     *
     * @param userId Long 媒体归属用户ID
     * @param input RegisterRemoteMediaRequest 媒体元数据
     * @return Mono<UploadedMediaResponse> 已保存的媒体信息
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> saveRemoteMediaForUser(Long userId, PersistenceDtos.RegisterRemoteMediaRequest input) {
        return Mono.defer(() -> {
            String kind = normalizeMediaKind(input.kind());
            String storageKey = firstNonEmpty(input.storageKey(), kind + ":" + PersistenceSupport.newId());
            JSONObject metadata = input.metadata() == null ? new JSONObject() : JSON.parseObject(PersistenceSupport.toJson(input.metadata()));
            PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, kind, input.sourceUrl().trim(), null, null, null, firstNonEmpty(input.mimeType(), "application/octet-stream"), input.bytes() == null ? 0L : input.bytes(), input.width(), input.height(), input.durationMs(), metadata);
            return repository.saveMedia(record).then(mediaResponse(record));
        });
    }

    /**
     * 保存AI生成媒体
     *
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param data byte[] 媒体字节
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMedia(String kind, String fileName, String mimeType, byte[] data, Integer width, Integer height, Integer durationMs) {
        // 默认使用当前登录用户保存生成媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> storeGeneratedMediaForUser(userId, kind, fileName, mimeType, data, width, height, durationMs));
    }

    /**
     * 为指定用户保存AI生成媒体
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param data byte[] 媒体字节
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaForUser(Long userId, String kind, String fileName, String mimeType, byte[] data, Integer width, Integer height, Integer durationMs) {
        return storeGeneratedMediaForUser(userId, kind, fileName, mimeType, data, width, height, durationMs, null);
    }

    /**
     * 为指定用户保存AI生成媒体，同时记录上游返回的原始链接
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param data byte[] 媒体字节
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param sourceUrl String 上游返回的原始链接，base64或二进制结果为null
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaForUser(Long userId, String kind, String fileName, String mimeType, byte[] data, Integer width, Integer height, Integer durationMs, String sourceUrl) {
        // AI异步任务可能脱离请求线程，但始终使用全站默认对象存储。
        return objectStorageConfigService.getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> {
            String normalizedKind = normalizeMediaKind(kind);
            String storageKey = normalizedKind + ":" + PersistenceSupport.newId();
            String objectKey = PersistenceSupport.buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
            String storedMimeType = firstNonEmpty(mimeType, "application/octet-stream");
            return putObject(objectStorageConfig, objectKey, data, storedMimeType,
                    StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "generated"))
                    .flatMap(publicUrl -> finishGeneratedMedia(objectStorageConfig, userId, storageKey, normalizedKind, sourceUrl, publicUrl, objectKey, storedMimeType, data.length, width, height, durationMs, ""));
        });
    }

    /**
     * 为指定用户从本地文件保存生成媒体。
     * <p>
     * 供应商返回的视频结果下载到本地后使用此方法流式上传，避免将完整视频加载到JVM堆内存。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaFileForUser(
            Long userId, String kind, String fileName, String mimeType, Path file, Integer width, Integer height, Integer durationMs) {
        return storeGeneratedMediaFileForUser(userId, kind, fileName, mimeType, file, width, height, durationMs, null);
    }

    /**
     * 为指定用户从本地文件保存生成媒体，同时记录上游返回的原始链接。
     *
     * @param userId Long 用户ID
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param sourceUrl String 上游返回的原始链接，base64或二进制结果为null
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeGeneratedMediaFileForUser(
            Long userId, String kind, String fileName, String mimeType, Path file, Integer width, Integer height, Integer durationMs, String sourceUrl) {
        return objectStorageConfigService.getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> Mono.fromCallable(() -> Files.size(file))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(bytes -> {
                    String normalizedKind = normalizeMediaKind(kind);
                    String storageKey = normalizedKind + ":" + PersistenceSupport.newId();
                    String objectKey = PersistenceSupport.buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
                    String storedMimeType = firstNonEmpty(mimeType, "application/octet-stream");
                    return putObject(objectStorageConfig, objectKey, file, storedMimeType,
                            StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "generated"))
                            .flatMap(publicUrl -> finishGeneratedMedia(objectStorageConfig, userId, storageKey, normalizedKind, sourceUrl, publicUrl, objectKey, storedMimeType, bytes, width, height, durationMs, ""));
                }));
    }

    /**
     * 为指定用户保存带固定存储键的派生媒体。
     * @param userId Long 媒体所属用户
     * @param storageKey String 稳定派生存储键
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param durationMs Integer 媒体时长
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeDerivedMediaFileForUser(
            Long userId, String storageKey, String kind, String fileName, String mimeType, Path file, Integer durationMs) {
        return storeDerivedMediaFileForUser(userId, storageKey, kind, fileName, mimeType, file, null, null, durationMs);
    }

    /**
     * 为指定用户保存带固定存储键的派生媒体，支持写入宽高并在视频时自动截取封面。
     *
     * @param userId Long 媒体所属用户
     * @param storageKey String 稳定派生存储键
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param file Path 本地媒体文件
     * @param width Integer 媒体宽度，可为空
     * @param height Integer 媒体高度，可为空
     * @param durationMs Integer 媒体时长，可为空
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> storeDerivedMediaFileForUser(
            Long userId, String storageKey, String kind, String fileName, String mimeType, Path file,
            Integer width, Integer height, Integer durationMs) {
        return objectStorageConfigService.getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> Mono.fromCallable(() -> Files.size(file))
                .subscribeOn(Schedulers.boundedElastic())
                .flatMap(bytes -> {
                    String normalizedKind = normalizeMediaKind(kind);
                    String objectKey = PersistenceSupport.buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
                    log.info("保存派生媒体到对象存储: userId={}, storageKey={}, objectKey={}, bytes={}, mimeType={}",
                            userId, storageKey, objectKey, bytes, mimeType);
                    return putObject(objectStorageConfig, objectKey, file, firstNonEmpty(mimeType, "application/octet-stream"),
                            StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "generated"))
                            .flatMap(publicUrl -> {
                                JSONObject metadata = uploadMediaMetadata(null, normalizedKind, "");
                                PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, normalizedKind, null, publicUrl, objectKey,
                                        objectStorageConfig, mimeType, bytes, width, height, durationMs, metadata);
                                return saveUploadedMedia(record)
                                        .doOnSuccess(ignored -> log.info("派生媒体记录保存成功: userId={}, storageKey={}, objectKey={}", userId, storageKey, objectKey));
                            });
                }));
    }

    /**
     * 解析媒体可读取地址，私有对象现签，远程媒体回退来源地址。
     *
     * @param record MediaFileRecord 媒体记录
     * @param purpose MediaAccessService.Purpose 用途
     * @return Mono<String> 可读取地址
     */
    private Mono<String> readableUrl(PersistenceRecords.MediaFileRecord record, MediaAccessService.Purpose purpose) {
        return mediaAccessService.sign(record, purpose).map(MediaAccessService.Access::url).filter(StringUtils::hasText);
    }

    /**
     * 批量换取当前用户媒体的临时读地址。
     *
     * @param storageKeys List<String> 媒体存储键
     * @return Mono<MediaAccessResponse> 读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchMediaAccess(List<String> storageKeys) {
        return batchMediaAccess(storageKeys, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 批量换取当前用户媒体的列表缩略图地址。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键
     * @return Mono&lt;MediaAccessResponse&gt; 缩略图读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchListThumbnailAccess(List<String> storageKeys) {
        return batchMediaAccess(storageKeys, MediaAccessService.Purpose.LIST_THUMBNAIL);
    }

    /**
     * 批量换取资产卡片封面地址。支持的对象存储会在读取时把长边缩到 960 像素。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键
     * @return Mono&lt;MediaAccessResponse&gt; 封面读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchCardCoverAccess(List<String> storageKeys) {
        return batchMediaAccess(storageKeys, MediaAccessService.Purpose.CARD_COVER);
    }

    /**
     * 批量换取视频封面的临时读地址。没有封面的历史视频返回空地址。
     *
     * @param storageKeys List&lt;String&gt; 视频媒体存储键
     * @return Mono&lt;MediaAccessResponse&gt; 封面读地址明细
     */
    public Mono<PersistenceDtos.MediaAccessResponse> batchVideoCoverAccess(List<String> storageKeys) {
        List<String> normalized = storageKeys == null ? List.of() : storageKeys.stream()
                .filter(StringUtils::hasText).map(String::trim).distinct().toList();
        if (normalized.isEmpty()) {
            return Mono.just(new PersistenceDtos.MediaAccessResponse(List.of()));
        }
        if (normalized.size() > 200) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次最多换取200个媒体地址"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getMediaBatch(userId, normalized).collectList()
                        .flatMap(records -> {
                            Map<String, PersistenceRecords.MediaFileRecord> byKey = new LinkedHashMap<>();
                            records.forEach(record -> byKey.put(record.getStorageKey(), record));
                            return Flux.fromIterable(normalized)
                                    .concatMap(key -> videoCoverAccess(byKey.get(key), key))
                                    .collectList()
                                    .map(PersistenceDtos.MediaAccessResponse::new);
                        }));
    }

    /**
     * 保存浏览器截取的首帧封面，并将对象键写入原视频元数据。
     *
     * @param storageKey 视频媒体存储键
     * @param file 浏览器生成的 JPEG 封面
     * @return Mono<Boolean> 是否成功关联封面
     */
    public Mono<Boolean> saveVideoCover(String storageKey, FilePart file) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "视频媒体不存在或无权访问")))
                .flatMap(video -> {
                    if (!"video".equals(normalizeMediaKind(video.getKind()))) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "待设置封面的媒体不是视频"));
                    }
                    if (!StringUtils.hasText(video.getObjectStorageConfigId()) || !StringUtils.hasText(video.getObjectStorageKey())) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "视频尚未转存对象存储，无法保存首帧封面"));
                    }
                    if (StringUtils.hasText(videoCoverObjectKey(video))) {
                        return Mono.just(false);
                    }
                    return readFilePart(file).flatMap(bytes -> {
                        if (bytes.length == 0 || bytes.length > 10L * 1024 * 1024) {
                            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "视频封面大小必须在10MB以内"));
                        }
                        return objectStorageConfigService.getPlatformObjectStorageConfig(video.getObjectStorageConfigId()).flatMap(config -> {
                            String coverObjectKey = PersistenceSupport.buildObjectKey(config, "image", "video-cover-" + PersistenceSupport.newId() + ".jpg", "image/jpeg");
                            return putObject(config, coverObjectKey, bytes, "image/jpeg",
                                            StorageFileService.describe(coverObjectKey, "image", "image/jpeg", "generated"))
                                    .then(repository.saveVideoCoverObjectKey(userId, video.getStorageKey(), video.getObjectStorageConfigId(),
                                            video.getObjectStorageKey(), coverObjectKey))
                                    .flatMap(updated -> updated == 1
                                            ? Mono.just(true)
                                            : storageBillingService.requestObjectDeletion(config.id(), coverObjectKey).thenReturn(false));
                        });
                    });
                })
                .doOnSuccess(saved -> log.info("浏览器视频封面保存完成: userId={}, storageKey={}, saved={}", userId, normalizedStorageKey, saved)));
    }

    /**
     * 按存储键批量签发视频封面的临时读地址，不限定用户。
     * <p>
     * 供已经完成数据权限校验的服务端流程使用，例如积分任务记录按生成结果反查视频封面。
     *
     * @param storageKeys List&lt;String&gt; 视频媒体存储键
     * @return Mono&lt;Map&lt;String, String&gt;&gt; 存储键到封面地址的映射，没有封面时地址为空串
     */
    public Mono<Map<String, String>> videoCoverUrls(List<String> storageKeys) {
        List<String> normalized = storageKeys == null ? List.of() : storageKeys.stream()
                .filter(StringUtils::hasText).map(String::trim).distinct().toList();
        if (normalized.isEmpty()) {
            return Mono.just(Map.of());
        }
        if (normalized.size() > 200) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次最多换取200个媒体地址"));
        }
        return repository.getMediaBatchByKeys(normalized).collectList()
                .flatMap(records -> {
                    Map<String, PersistenceRecords.MediaFileRecord> byKey = new LinkedHashMap<>();
                    records.forEach(record -> byKey.put(record.getStorageKey(), record));
                    return Flux.fromIterable(normalized)
                            .concatMap(key -> videoCoverUrl(byKey.get(key), key))
                            .collectMap(Map.Entry::getKey, Map.Entry::getValue, LinkedHashMap::new);
                });
    }

    /**
     * 签发单条视频封面的临时读地址，没有封面时返回空串。
     *
     * @param record MediaFileRecord 视频媒体记录
     * @param storageKey String 请求中的视频存储键
     * @return Mono&lt;Map.Entry&lt;String, String&gt;&gt; 存储键与封面地址
     */
    private Mono<Map.Entry<String, String>> videoCoverUrl(PersistenceRecords.MediaFileRecord record, String storageKey) {
        String coverObjectKey = videoCoverObjectKey(record);
        if (record == null || !StringUtils.hasText(coverObjectKey) || !StringUtils.hasText(record.getObjectStorageConfigId())) {
            return Mono.just(Map.entry(storageKey, ""));
        }
        return mediaAccessService.signObject(record.getObjectStorageConfigId(), coverObjectKey, "cover.jpg", "image/jpeg", MediaAccessService.Purpose.PREVIEW, false)
                .map(access -> Map.entry(storageKey, access.url()))
                .defaultIfEmpty(Map.entry(storageKey, ""))
                .onErrorResume(error -> {
                    log.error("签发视频封面地址失败: storageKey={}", storageKey, error);
                    return Mono.just(Map.entry(storageKey, ""));
                });
    }

    /**
     * 按用途批量换取当前用户媒体的临时读地址。
     *
     * @param storageKeys List&lt;String&gt; 媒体存储键
     * @param purpose MediaAccessService.Purpose 读地址用途
     * @return Mono&lt;MediaAccessResponse&gt; 读地址明细
     */
    private Mono<PersistenceDtos.MediaAccessResponse> batchMediaAccess(List<String> storageKeys, MediaAccessService.Purpose purpose) {
        List<String> normalized = storageKeys == null ? List.of() : storageKeys.stream()
                .filter(StringUtils::hasText).map(String::trim).distinct().toList();
        if (normalized.isEmpty()) {
            return Mono.just(new PersistenceDtos.MediaAccessResponse(List.of()));
        }
        if (normalized.size() > 200) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "单次最多换取200个媒体地址"));
        }
        return currentUserProvider.currentUserId()
                .flatMap(userId -> repository.getMediaBatch(userId, normalized).collectList()
                        .flatMap(records -> mediaAccessService.signAll(records, purpose))
                        .map(accesses -> new PersistenceDtos.MediaAccessResponse(normalized.stream().map(key -> {
                            MediaAccessService.Access access = accesses.get(key);
                            return new PersistenceDtos.MediaAccessItem(key, access == null ? "" : access.url(), access == null ? null : access.expiresAt());
                        }).toList())));
    }

    /**
     * 查询媒体信息
     *
     * @param storageKey String 媒体存储键
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> getMediaInfo(String storageKey) {
        // 默认按当前用户查询媒体。
        return currentUserProvider.currentUserId().flatMap(userId -> getMediaInfoForUser(userId, storageKey));
    }

    /**
     * 查询指定用户媒体信息
     *
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> getMediaInfoForUser(Long userId, String storageKey) {
        // 媒体查询同时限定用户ID和媒体存储键。
        return getMediaInfoForUser(userId, storageKey, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 查询指定用户媒体信息，并按用途签发读地址。
     *
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @param purpose MediaAccessService.Purpose 读地址用途
     * @return Mono<UploadedMediaResponse> 媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> getMediaInfoForUser(Long userId, String storageKey, MediaAccessService.Purpose purpose) {
        // 媒体查询同时限定用户ID和媒体存储键。
        return repository.getMedia(userId, storageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .flatMap(record -> mediaResponse(record, purpose))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))));
    }

    public Mono<PersistenceDtos.MediaAccessItem> getMediaDownloadUrl(String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))))
                .flatMap(record -> mediaAccessService.sign(record, MediaAccessService.Purpose.DOWNLOAD))
                .flatMap(access -> StringUtils.hasText(access.url())
                        ? Mono.just(new PersistenceDtos.MediaAccessItem(normalizedStorageKey, access.url(), access.expiresAt()))
                        : Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.mediaHasNoDownloadURL")))));
    }

    /**
     * 下载当前用户的已登记媒体。
     * <p>
     * 服务端按媒体存储键读取归属记录，再请求媒体源地址，避免浏览器直连第三方媒体地址时受到跨域限制。
     *
     * @param storageKey String 当前用户的媒体存储键
     * @return Mono<DownloadedMedia> 可下载的媒体内容
     */
    public Mono<PersistenceDtos.DownloadedMedia> downloadMedia(String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))))
                .flatMap(record -> {
                    String defaultMimeType = firstNonEmpty(record.getMimeType(), "application/octet-stream");
                    log.info("开始下载媒体: userId={}, storageKey={}", userId, normalizedStorageKey);
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.mediaHasNoDownloadURL"))))
                            .flatMap(sourceUrl -> aiHttpClient.downloadRemoteBinary(sourceUrl, defaultMimeType)
                                    .map(binary -> {
                                        String mimeType = firstNonEmpty(binary.mimeType(), defaultMimeType);
                                        return new PersistenceDtos.DownloadedMedia(
                                                binary.data(),
                                                mimeType,
                                                "generated-" + normalizeMediaKind(record.getKind()) + mediaFileExtension(mimeType));
                                    }));
                }));
    }

    /**
     * 以流式方式下载当前用户的已登记媒体。
     * <p>
     * 服务端校验媒体归属后按分块转发本地文件或上游响应流，不将完整文件加载到 JVM 堆内存，
     * 避免大视频下载受 100MB 内存上限限制。
     *
     * @param storageKey String 当前用户的媒体存储键
     * @return Mono<StreamedMedia> 流式下载媒体内容
     */
    public Mono<PersistenceDtos.StreamedMedia> streamMedia(String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))))
                .flatMap(record -> {
                    String defaultMimeType = firstNonEmpty(record.getMimeType(), "application/octet-stream");
                    log.info("开始流式下载媒体: userId={}, storageKey={}", userId, normalizedStorageKey);
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.mediaHasNoDownloadURL"))))
                            .flatMap(sourceUrl -> aiHttpClient.openRemoteMediaStream(sourceUrl, defaultMimeType)
                                    .map(stream -> {
                                        String mimeType = firstNonEmpty(stream.mimeType(), defaultMimeType);
                                        return new PersistenceDtos.StreamedMedia(
                                                stream.content(),
                                                mimeType,
                                                "generated-" + normalizeMediaKind(record.getKind()) + mediaFileExtension(mimeType),
                                                stream.contentLength(),
                                                stream.closeIfUnconsumed());
                                    }));
                }))
                .doOnDiscard(PersistenceDtos.StreamedMedia.class, media -> media.closeIfUnconsumed().run());
    }

    /**
     * 验证当前用户的成片归属并返回流式下载内容。
     * @param storageKey 成片媒体键
     * @return 媒体数据流
     */
    public Mono<Flux<DataBuffer>> streamVideoMediaForCurrentUser(String storageKey) {
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, storageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "导出视频媒体不存在")))
                .flatMap(record -> {
                    if (!"video".equals(normalizeMediaKind(record.getKind()))) {
                        return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "导出媒体不是视频"));
                    }
                    return readableUrl(record, MediaAccessService.Purpose.DOWNLOAD)
                            .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "导出视频媒体没有可下载地址")))
                            .map(aiHttpClient::streamRemoteMedia);
                }));
    }

    /**
     * 将当前用户登记的远程媒体下载并转存到默认对象存储。
     *
     * @param storageKey String 当前用户的媒体存储键
     * @return Mono<UploadedMediaResponse> 转存后的媒体信息
     */
    public Mono<PersistenceDtos.UploadedMediaResponse> uploadRemoteMediaToObjectStorage(String storageKey) {
        String normalizedStorageKey = firstNonEmpty(storageKey);
        if (!StringUtils.hasText(normalizedStorageKey)) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_MISSING, SystemMessage.of("business.mediaStorageKeyIsRequired")));
        }
        log.info("开始转存远程媒体到默认对象存储: storageKey={}", normalizedStorageKey);
        return currentUserProvider.currentUserId().flatMap(userId -> repository.getMedia(userId, normalizedStorageKey).flatMap(sharedCopyMediaAccessService::resolve)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, SystemMessage.of("business.mediaNotFound"))))
                .flatMap(record -> {
                    if (StringUtils.hasText(record.getObjectStorageKey()) || StringUtils.hasText(record.getObjectStorageUrl())) {
                        return mediaResponse(record);
                    }
                    if (!StringUtils.hasText(record.getSourceUrl())) {
                        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.mediaHasNoRemoteURLToStore")));
                    }
                    String originalMimeType = firstNonEmpty(record.getMimeType(), "application/octet-stream");
                    return aiHttpClient.downloadRemoteBinary(record.getSourceUrl(), originalMimeType)
                            .flatMap(binary -> objectStorageConfigService.getPlatformObjectStorageConfig().flatMap(objectStorageConfig -> {
                                String mimeType = firstNonEmpty(binary.mimeType(), originalMimeType);
                                String normalizedKind = normalizeMediaKind(record.getKind());
                                String fileName = "generated-" + normalizedKind + mediaFileExtension(mimeType);
                                String objectKey = PersistenceSupport.buildObjectKey(objectStorageConfig, normalizedKind, fileName, mimeType);
                                return putObject(objectStorageConfig, objectKey, binary.data(), mimeType,
                                                StorageFileService.describe(firstNonEmpty(fileName, objectKey), normalizedKind, mimeType, "remoteImport"))
                                        .flatMap(publicUrl -> {
                                            record.setObjectStorageProvider(objectStorageConfig.provider());
                                            record.setObjectStorageConfigId(objectStorageConfig.id());
                                            record.setObjectStorageUrl(publicUrl);
                                            record.setObjectStorageKey(objectKey);
                                            record.setBucket(objectStorageConfig.bucket());
                                            record.setRegion(objectStorageConfig.region());
                                            record.setMimeType(mimeType);
                                            record.setBytes((long) binary.data().length);
                                            return saveUploadedMedia(record)
                                                    .doOnSuccess(ignored -> log.info("远程媒体转存完成: userId={}, storageKey={}", userId, normalizedStorageKey));
                                        });
                            }));
                }));
    }

    /**
     * 根据媒体类型生成文件扩展名。
     *
     * @param mimeType String MIME类型
     * @return String 带点号的文件扩展名
     */
    private String mediaFileExtension(String mimeType) {
        String normalizedMimeType = firstNonEmpty(mimeType).split(";", 2)[0].trim().toLowerCase();
        return switch (normalizedMimeType) {
            case "image/png" -> ".png";
            case "image/jpeg", "image/jpg" -> ".jpg";
            case "image/webp" -> ".webp";
            case "image/gif" -> ".gif";
            case "video/webm" -> ".webm";
            case "video/quicktime" -> ".mov";
            case "video/mp4" -> ".mp4";
            case "audio/mpeg", "audio/mp3" -> ".mp3";
            case "audio/wav", "audio/x-wav", "audio/wave" -> ".wav";
            case "audio/ogg" -> ".ogg";
            case "audio/pcm" -> ".pcm";
            case "application/x-subrip" -> ".srt";
            case "application/x-ndjson" -> ".jsonl";
            default -> ".bin";
        };
    }

    /**
     * 删除媒体
     *
     * @param storageKeys List<String> 媒体存储键列表
     * @return Mono<Void> 操作结果
     */
    @Transactional
    public Mono<Void> deleteMedia(List<String> storageKeys) {
        return currentUserProvider.currentUserId().flatMap(userId -> deleteMediaForUser(userId, storageKeys));
    }

    /**
     * 按对象地址回收当前空间中已无引用的媒体。地址对不上已登记文件时不处理。
     *
     * @param urls 去掉查询参数后的对象地址
     * @return 回收完成信号
     */
    public Mono<Void> releaseUnreferencedMediaByUrls(List<String> urls) {
        List<String> normalized = urls == null ? List.of() : urls.stream()
                .filter(StringUtils::hasText)
                .map(url -> {
                    String value = url.trim();
                    int query = value.indexOf('?');
                    int hash = value.indexOf('#');
                    int end = query < 0 ? hash : hash < 0 ? query : Math.min(query, hash);
                    return end < 0 ? value : value.substring(0, end);
                })
                .distinct()
                .toList();
        if (normalized.isEmpty()) {
            return Mono.empty();
        }
        return repository.findMediaByUrls(normalized).collectList().flatMap(records -> Flux.fromIterable(records)
                .groupBy(PersistenceRecords.MediaFileRecord::getUserId)
                .concatMap(group -> group.map(PersistenceRecords.MediaFileRecord::getStorageKey).collectList()
                        .flatMap(keys -> deleteMediaForUser(group.key(), keys)))
                .then());
    }

    public Mono<Void> deleteMediaForUser(Long userId, List<String> storageKeys) {
        if (storageKeys == null || storageKeys.isEmpty()) return Mono.empty();
        List<String> candidates = storageKeys.stream().filter(StringUtils::hasText).map(String::trim).distinct().toList();
        return storageBillingService.referencedMediaKeys(userId, candidates).flatMap(referenced -> {
            List<String> unreferenced = candidates.stream().filter(key -> !referenced.contains(key)).toList();
            return storageBillingService.requestMediaDeletion(userId, unreferenced)
                    .then(repository.deleteUntrackedMedia(userId, unreferenced));
        });
    }

    /**
     * 读取上传文件内容
     *
     * @param file FilePart 上传文件
     * @return Mono<byte[]> 文件字节
     */
    private Mono<byte[]> readFilePart(FilePart file) {
        // 将WebFlux上传文件聚合为字节数组，便于后续对象存储上传。
        return DataBufferUtils.join(file.content()).map(dataBuffer -> {
            try {
                byte[] bytes = new byte[dataBuffer.readableByteCount()];
                dataBuffer.read(bytes);
                return bytes;
            } finally {
                DataBufferUtils.release(dataBuffer);
            }
        });
    }

    /**
     * 保存新上传对象的业务记录，失败或取消时持久化删除请求，避免文件不可见却持续占用容量。
     * @param record 新上传对象对应的媒体记录
     * @return 保存后的媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> saveUploadedMedia(PersistenceRecords.MediaFileRecord record) {
        return Mono.usingWhen(Mono.just(record), value -> repository.saveMedia(value).then(mediaResponse(value)),
                value -> Mono.empty(),
                (value, error) -> storageBillingService.requestObjectDeletion(value.getObjectStorageConfigId(), value.getObjectStorageKey()),
                value -> storageBillingService.requestObjectDeletion(value.getObjectStorageConfigId(), value.getObjectStorageKey()));
    }

    /**
     * 上传对象到对象存储
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象Key
     * @param data byte[] 文件字节
     * @param mimeType String MIME类型
     * @param metadata 已确认的文件元数据
     * @return Mono<String> 公开访问URL
     */
    private Mono<String> putObject(PersistenceDtos.ObjectStorageConfig config, String key, byte[] data, String mimeType, com.novanovastudio.dto.StorageFileDtos.Metadata metadata) {
        // COS上传使用阻塞HttpClient，放入boundedElastic执行。
        return storageBillingService.storeObject(config, key, data.length, metadata, () -> {
            String url = objectStorageService.putObject(config, key, new java.io.ByteArrayInputStream(data), data.length, mimeType);
            if (!StringUtils.hasText(url)) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "对象存储上传未返回公开访问地址");
            return url;
        }).flatMap(url -> requireUploadedObjectUrl(url, key));
    }

    /**
     * 将本地文件流式上传到对象存储。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象Key
     * @param file Path 本地文件
     * @param mimeType String MIME类型
     * @param metadata 已确认的文件元数据
     * @return Mono<String> 公开访问URL
     */
    private Mono<String> putObject(PersistenceDtos.ObjectStorageConfig config, String key, Path file, String mimeType, com.novanovastudio.dto.StorageFileDtos.Metadata metadata) {
        return Mono.fromCallable(() -> Files.size(file)).subscribeOn(Schedulers.boundedElastic()).flatMap(bytes ->
                storageBillingService.storeObject(config, key, bytes, metadata, () -> {
                    try (InputStream inputStream = Files.newInputStream(file)) {
                        String url = objectStorageService.putObject(config, key, inputStream, bytes, mimeType);
                        if (!StringUtils.hasText(url)) throw new BusinessException(ErrorCode.BUSINESS_ERROR, "对象存储上传未返回公开访问地址");
                        return url;
                    }
                })).flatMap(url -> requireUploadedObjectUrl(url, key));
    }

    /** 创建对象存储空地址错误，避免上传适配器返回null时静默结束响应式链路。 */
    private <T> Mono<T> uploadedObjectUrlMissing(String objectKey) {
        log.error("对象存储上传未返回公开访问地址: key={}", objectKey);
        return Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, SystemMessage.of("business.uploadSucceededWithoutAPublicURL")));
    }

    /** 校验对象存储上传结果，避免空地址被响应式链路转换为空信号。 */
    private Mono<String> requireUploadedObjectUrl(String url, String objectKey) {
        if (!StringUtils.hasText(url)) {
            return uploadedObjectUrlMissing(objectKey);
        }
        String normalizedUrl = url.trim();
        log.info("对象存储上传成功: key={}, url={}", objectKey, normalizedUrl);
        return Mono.just(normalizedUrl);
    }

    /**
     * 流式下载到本地的视频媒体信息。
     *
     * @param storageKey String 媒体存储键
     * @param path Path 本地文件路径
     * @param mimeType String MIME类型
     * @param bytes Long 文件字节数
     */
    public record DownloadedMediaFile(String storageKey, Path path, String mimeType, Long bytes) {
    }

    /**
     * 保存已上传的生成媒体。视频封面键写入元数据；保存失败时封面对象一并进入删除队列。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param userId Long 用户ID
     * @param storageKey String 媒体存储键
     * @param kind String 媒体类型
     * @param sourceUrl String 上游原始链接
     * @param publicUrl String 对象公开地址
     * @param objectKey String 对象键
     * @param mimeType String MIME类型
     * @param bytes long 文件字节数
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长毫秒
     * @param coverObjectKey String 封面对象键，没有封面时为空
     * @return Mono&lt;UploadedMediaResponse&gt; 媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> finishGeneratedMedia(
            PersistenceDtos.ObjectStorageConfig config, Long userId, String storageKey, String kind, String sourceUrl,
            String publicUrl, String objectKey, String mimeType, long bytes, Integer width, Integer height, Integer durationMs, String coverObjectKey) {
        PersistenceRecords.MediaFileRecord record = buildMediaRecord(userId, storageKey, kind, sourceUrl, publicUrl, objectKey, config, mimeType, bytes, width, height, durationMs, videoCoverMetadata(coverObjectKey));
        Mono<PersistenceDtos.UploadedMediaResponse> saved = saveUploadedMedia(record);
        if (!StringUtils.hasText(coverObjectKey)) {
            return saved;
        }
        return saved.onErrorResume(error -> discardVideoCover(config.id(), coverObjectKey).then(Mono.error(error)));
    }

    /**
     * 把封面对象键写入媒体元数据。
     *
     * @param coverObjectKey String 封面对象键
     * @return JSONObject 元数据，没有封面时返回 null
     */
    private JSONObject videoCoverMetadata(String coverObjectKey) {
        if (!StringUtils.hasText(coverObjectKey)) {
            return null;
        }
        JSONObject metadata = new JSONObject();
        metadata.put("coverObjectKey", coverObjectKey);
        return metadata;
    }

    /**
     * 读取媒体记录上的视频封面对象键。
     *
     * @param record MediaFileRecord 媒体记录
     * @return String 封面对象键，没有时为空
     */
    private String videoCoverObjectKey(PersistenceRecords.MediaFileRecord record) {
        if (record == null || !StringUtils.hasText(record.getMetadata())) {
            return "";
        }
        try {
            JSONObject metadata = JSON.parseObject(record.getMetadata());
            return metadata == null ? "" : firstNonEmpty(metadata.getString("coverObjectKey"));
        } catch (Exception exception) {
            log.error("读取视频封面键失败: storageKey={}", record.getStorageKey(), exception);
            return "";
        }
    }

    /**
     * 签发一条视频封面临时地址。没有封面时返回空地址。
     *
     * @param record MediaFileRecord 视频媒体记录
     * @param storageKey String 请求中的视频存储键
     * @return Mono&lt;MediaAccessItem&gt; 封面地址
     */
    private Mono<PersistenceDtos.MediaAccessItem> videoCoverAccess(PersistenceRecords.MediaFileRecord record, String storageKey) {
        String coverObjectKey = videoCoverObjectKey(record);
        if (record == null || !StringUtils.hasText(coverObjectKey) || !StringUtils.hasText(record.getObjectStorageConfigId())) {
            return Mono.just(new PersistenceDtos.MediaAccessItem(storageKey, "", null));
        }
        return mediaAccessService.signObject(record.getObjectStorageConfigId(), coverObjectKey, "cover.jpg", "image/jpeg", MediaAccessService.Purpose.PREVIEW, false)
                .map(access -> new PersistenceDtos.MediaAccessItem(storageKey, access.url(), access.expiresAt()))
                .defaultIfEmpty(new PersistenceDtos.MediaAccessItem(storageKey, "", null))
                .onErrorResume(error -> {
                    log.error("签发视频封面地址失败: storageKey={}", storageKey, error);
                    return Mono.just(new PersistenceDtos.MediaAccessItem(storageKey, "", null));
                });
    }

    /**
     * 封面上传成功但视频记录没有保存时，把封面送入删除队列。
     *
     * @param storageId String 存储配置标识
     * @param coverObjectKey String 封面对象键
     * @return Mono&lt;Void&gt; 完成信号
     */
    private Mono<Void> discardVideoCover(String storageId, String coverObjectKey) {
        if (!StringUtils.hasText(storageId) || !StringUtils.hasText(coverObjectKey)) {
            return Mono.empty();
        }
        return storageBillingService.requestObjectDeletion(storageId, coverObjectKey)
                .onErrorResume(error -> {
                    log.error("登记视频封面删除失败: coverObjectKey={}", coverObjectKey, error);
                    return Mono.empty();
                });
    }

    /**
     * 构建媒体记录
     *
     * @param userId Long 用户ID
     * @param storageKey String 存储键
     * @param kind String 类型
     * @param sourceUrl String 远程URL
     * @param objectStorageUrl String 对象存储URL
     * @param objectStorageKey String 对象存储键
     * @param objectStorageConfig ObjectStorageConfig 对象存储配置
     * @param mimeType String MIME类型
     * @param bytes Long 文件大小
     * @param width Integer 宽度
     * @param height Integer 高度
     * @param durationMs Integer 时长
     * @param metadata JSONObject 元数据
     * @return MediaFileRecord 媒体记录
     */
    private PersistenceRecords.MediaFileRecord buildMediaRecord(Long userId, String storageKey, String kind, String sourceUrl, String objectStorageUrl, String objectStorageKey, PersistenceDtos.ObjectStorageConfig objectStorageConfig, String mimeType, Long bytes, Integer width, Integer height, Integer durationMs, JSONObject metadata) {
        // 将接口入参归一化为数据库媒体记录。
        PersistenceRecords.MediaFileRecord record = new PersistenceRecords.MediaFileRecord();
        record.setStorageKey(storageKey);
        record.setUserId(userId);
        record.setKind(kind);
        record.setSourceUrl(sourceUrl);
        record.setObjectStorageProvider(objectStorageConfig == null ? "" : objectStorageConfig.provider());
        record.setObjectStorageConfigId(objectStorageConfig == null ? null : objectStorageConfig.id());
        record.setObjectStorageUrl(objectStorageUrl);
        record.setObjectStorageKey(objectStorageKey);
        record.setBucket(objectStorageConfig == null ? null : objectStorageConfig.bucket());
        record.setRegion(objectStorageConfig == null ? null : objectStorageConfig.region());
        record.setMimeType(firstNonEmpty(mimeType, "application/octet-stream"));
        record.setBytes(bytes == null ? 0L : bytes);
        record.setWidth(width);
        record.setHeight(height);
        record.setDurationMs(durationMs);
        record.setMetadata(metadata == null || metadata.isEmpty() ? "{}" : PersistenceSupport.toJson(metadata));
        record.setStatus(1);
        record.setUpdatedAt(OffsetDateTime.now(ZoneOffset.UTC));
        return record;
    }

    /**
     * 转换媒体响应
     *
     * @param record MediaFileRecord 媒体记录
     * @return Mono<UploadedMediaResponse> 媒体响应，私有存储桶返回预签名地址
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> mediaResponse(PersistenceRecords.MediaFileRecord record) {
        return mediaResponse(record, MediaAccessService.Purpose.PREVIEW);
    }

    /**
     * 按用途转换媒体响应。
     *
     * @param record MediaFileRecord 媒体记录
     * @param purpose MediaAccessService.Purpose 读地址用途
     * @return Mono<UploadedMediaResponse> 媒体响应
     */
    private Mono<PersistenceDtos.UploadedMediaResponse> mediaResponse(PersistenceRecords.MediaFileRecord record, MediaAccessService.Purpose purpose) {
        // 已转存媒体额外返回对象存储详情，远程媒体只返回来源URL；sourceUrl始终保留上游原始链接。
        return mediaAccessService.sign(record, purpose).map(access -> {
            String url = firstNonEmpty(access.url(), record.getObjectStorageUrl(), record.getSourceUrl());
            PersistenceDtos.ObjectStorageFile objectStorage = null;
            Boolean temporaryStorage = null;
            Boolean storageQuotaExceeded = null;
            if (StringUtils.hasText(record.getObjectStorageKey())) {
                objectStorage = new PersistenceDtos.ObjectStorageFile(record.getObjectStorageProvider(), url, record.getObjectStorageKey(), record.getBucket(), record.getRegion(), record.getBytes(), record.getMimeType(), formatIsoTime(record.getUpdatedAt()));
            } else if (StringUtils.hasText(record.getMetadata())) {
                try {
                    JSONObject metadata = JSON.parseObject(record.getMetadata());
                    if (metadata != null && metadata.getBooleanValue("temporaryStorage")) {
                        temporaryStorage = Boolean.TRUE;
                    }
                    if (metadata != null && metadata.getBooleanValue("storageQuotaExceeded")) {
                        storageQuotaExceeded = Boolean.TRUE;
                    }
                } catch (RuntimeException ignored) {
                    // 历史脏元数据不影响媒体地址返回。
                }
            }
            return new PersistenceDtos.UploadedMediaResponse(record.getStorageKey(), url, record.getBytes(), record.getMimeType(), record.getWidth(), record.getHeight(), record.getDurationMs(), objectStorage, record.getSourceUrl(), access.expiresAt(), temporaryStorage, storageQuotaExceeded);
        });
    }

    /**
     * 规范化媒体类型
     *
     * @param kind String 媒体类型
     * @return String 规范化媒体类型
     */
    private String normalizeMediaKind(String kind) {
        // 未传媒体类型时统一归为普通文件。
        return StringUtils.hasText(kind) ? kind.trim() : "file";
    }
}
