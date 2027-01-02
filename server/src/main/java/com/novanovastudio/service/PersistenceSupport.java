package com.novanovastudio.service;

import static com.novanovastudio.common.TextUtils.firstNonEmpty;
import com.novanovastudio.common.SystemMessage;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SensitiveDataCrypto;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.security.TeamScope;
import java.security.SecureRandom;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * @title        PersistenceSupport.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  持久化相关服务共用的无状态辅助方法
 * @createTime   2026-12-25 00:00:00
 */
@Slf4j
final class PersistenceSupport {

    /** 安全随机数 */
    static final SecureRandom secureRandom = new SecureRandom();

    private PersistenceSupport() {
    }

    /**
     * 生成随机ID
     *
     * @return String 随机ID
     */
    static String newId() {
        // 生成短随机十六进制ID用于存储键和对象键。
        byte[] bytes = new byte[12];
        secureRandom.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes);
    }

    /**
     * 解析JSON
     *
     * @param value String JSON字符串
     * @return JSONObject JSON节点
     */
    static JSONObject parseJson(String value) {
        try {
            // 空字符串按空对象处理，保证前端读取旧空数据时不报错。
            return JSON.parseObject(StringUtils.hasText(value) ? value : "{}");
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToParseJSON", exception.getMessage()));
        }
    }

    /**
     * 转换JSON字符串
     *
     * @param value JSONObject JSON节点
     * @return String JSON字符串
     */
    static String toJson(JSONObject value) {
        try {
            // 空节点按空对象序列化，避免数据库写入null。
            return JSON.toJSONString(value == null ? new JSONObject() : value);
        } catch (Exception exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToSerializeJSON", exception.getMessage()));
        }
    }

    /**
     * 构建对象Key
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param kind String 媒体类型
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @return String 对象Key
     */
    static String buildObjectKey(PersistenceDtos.ObjectStorageConfig config, String kind, String fileName, String mimeType) {
        // 对象键按目录、媒体类型、日期和随机ID组织，便于后续清理和排查。
        String directory = firstNonEmpty(config.directory(), "novanova-studio").replace("\\", "/").replaceAll("^/+|/+$", "");
        String date = java.time.LocalDate.now().format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE);
        return directory + "/" + mediaFolder(kind) + "/" + date + "/" + newId() + "." + fileExtension(fileName, mimeType, kind);
    }

    /**
     * 获取文件扩展名
     *
     * @param fileName String 文件名
     * @param mimeType String MIME类型
     * @param kind String 媒体类型
     * @return String 文件扩展名
     */
    static String fileExtension(String fileName, String mimeType, String kind) {
        // 优先使用原始文件名中的扩展名（纯字符串操作，避免 Paths.get 在 Windows 上因非法路径字符抛异常）。
        if (StringUtils.hasText(fileName)) {
            // 取最后一个 / 或 \ 之后的部分作为纯文件名，不依赖 Paths.get。
            String name = fileName;
            int lastSep = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
            if (lastSep >= 0) name = name.substring(lastSep + 1);
            int index = name.lastIndexOf('.');
            if (index >= 0 && index + 1 < name.length()) {
                String ext = name.substring(index + 1).toLowerCase();
                // 扩展名过长（>10）说明不是真实文件扩展名，走后续类型推导。
                if (ext.length() <= 10) return ext;
            }
        }
        // 文件名无扩展名时从MIME类型推导。
        if (mimeType != null && mimeType.contains("/")) {
            String normalizedMime = mimeType.split(";", 2)[0].trim().toLowerCase(java.util.Locale.ROOT);
            String extension = switch (normalizedMime) {
                case "image/jpeg", "image/jpg" -> "jpg";
                case "audio/mpeg", "audio/mp3" -> "mp3";
                case "audio/wav", "audio/x-wav", "audio/wave" -> "wav";
                case "audio/ogg" -> "ogg";
                case "audio/pcm" -> "pcm";
                case "application/x-subrip" -> "srt";
                case "application/x-ndjson" -> "jsonl";
                default -> normalizedMime.substring(normalizedMime.indexOf('/') + 1).replace("jpeg", "jpg").replace("mpeg", "mp3");
            };
            if (StringUtils.hasText(extension)) return extension;
        }
        // 最后按媒体类型给出默认扩展名。
        if (kind.contains("image")) return "png";
        if (kind.contains("video")) return "mp4";
        return "bin";
    }

    /**
     * 获取媒体目录
     *
     * @param kind String 媒体类型
     * @return String 媒体目录
     */
    static String mediaFolder(String kind) {
        // 根据媒体类型选择对象存储目录。
        if (kind.contains("image")) return "images";
        if (kind.contains("video")) return "videos";
        return "files";
    }

    /**
     * 加密配置JSON
     *
     * @param data String 配置JSON
     * @return Mono<String> 加密结果
     */
    static Mono<String> encryptSecret(NovanovaProperties properties, String data) {
        // AES-GCM加密属于CPU操作，放入boundedElastic执行。
        return Mono.fromCallable(() -> SensitiveDataCrypto.encrypt(data, properties.getApp().getSecretKey()))
                .subscribeOn(Schedulers.boundedElastic()).onErrorMap(exception -> {
            if (exception instanceof BusinessException) {
                return exception;
            }
            log.error("加密敏感配置失败", exception);
            return new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToEncryptSensitiveConfiguration", exception.getMessage()));
        });
    }

    /**
     * 解密配置JSON
     *
     * @param value String 加密配置
     * @return Mono<String> 配置JSON
     */
    static Mono<String> decryptSecret(NovanovaProperties properties, String value) {
        // 配置必须带版本前缀，便于后续升级加密格式。
        if (!StringUtils.hasText(value)) {
            return Mono.just("");
        }
        return Mono.fromCallable(() -> SensitiveDataCrypto.decrypt(value, properties.getApp().getSecretKey()))
                .subscribeOn(Schedulers.boundedElastic()).onErrorMap(exception -> {
            if (exception instanceof BusinessException) {
                return exception;
            }
            log.error("解密敏感配置失败", exception);
            return new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.failedToDecryptSensitiveConfiguration", exception.getMessage()));
        });
    }

    /**
     * 管理操作只能处理当前空间自有资源，必须在解密或变更前完成校验。
     * @param type 资源类型
     * @param resourceId 资源标识
     * @return 所有权验证完成信号
     */
    static Mono<Void> requireResourceOwner(TeamRepository teamRepository, String type, String resourceId) {
        return TeamScope.current().flatMap(scope -> scope.teamId() == 0 ? Mono.empty()
                : teamRepository.findResource(type, resourceId).filter(resource -> resource.getLongValue("teamId") == scope.teamId())
                    .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED, "平台授权资源为只读，只能修改团队自有配置"))).then());
    }
}
