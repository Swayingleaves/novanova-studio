package com.novanovastudio.storage;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.imageio.ImageIO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import net.coobird.thumbnailator.Thumbnails;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 本地文件对象存储适配器。
 * <p>
 * 将对象持久化在服务端配置的固定根目录下，所有读取请求均通过 HMAC-SHA256 临时签名接口提供，
 * 避免直接暴露磁盘目录并支持动态缩略图缓存。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-08 11:10
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LocalFileObjectStorageProviderAdapter implements ObjectStorageProviderAdapter {

    /** 本地存储服务商标识。 */
    public static final String PROVIDER = "localStorage";

    /** 本地存储签名读取接口路径前缀。 */
    public static final String READ_API_PREFIX = "/api/v1/storage/local/read";

    /** 缩略图缓存保留子目录名称。 */
    private static final String THUMBNAIL_CACHE_DIR = ".thumbnails";

    /** 缩略图允许的最大缩放长边像素。 */
    private static final int MAX_THUMBNAIL_EDGE = 4096;

    /** 支持动态缩略图缩放的图片扩展名集合。 */
    private static final Set<String> THUMBNAIL_IMAGE_EXTENSIONS = Set.of("png", "jpg", "jpeg", "webp", "bmp", "gif");

    /** 应用配置属性。 */
    private final NovanovaProperties properties;

    /**
     * 获取本地存储服务商标识。
     *
     * @return String 本地存储服务商标识
     */
    @Override
    public String provider() {
        return PROVIDER;
    }

    /**
     * 校验本地存储配置、相对子目录、对外访问基础地址以及本地根目录可写性。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @throws BusinessException 配置不合法或本地根目录不可写时抛出
     */
    @Override
    public void validate(PersistenceDtos.ObjectStorageConfig config) {
        if (StringUtils.hasText(config.directory())) {
            validateRelativeDirectory(config.directory());
        }
        resolveBaseUrl(config);
        ensureRootDirectoryWritable();
    }

    /**
     * 将对象写入本地存储根目录并返回不带签名的基准读取地址。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param inputStream InputStream 文件流
     * @param contentLength long 文件大小
     * @param mimeType String MIME类型
     * @return String 基准读取地址（实际返回给调用方前会由 MediaAccessService 现签）
     * @throws BusinessException 写入失败或路径非法时抛出
     */
    @Override
    public String putObject(PersistenceDtos.ObjectStorageConfig config, String key, InputStream inputStream, long contentLength, String mimeType) {
        validate(config);
        String normalizedKey = normalizeObjectKey(key);
        Path target = resolveObjectPath(normalizedKey);
        writeStreamAtomically(target, inputStream, normalizedKey);
        deleteThumbnailCache(normalizedKey);
        return buildBaseReadUrl(config, normalizedKey);
    }

    /**
     * 签发带 HMAC-SHA256 临时签名的原文件只读地址。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param fileName String 原始文件名
     * @param mimeType String 文件媒体类型
     * @param download boolean 是否附件下载
     * @param expiresAt Instant 到期时间
     * @return String 带临时签名的只读地址
     */
    @Override
    public String createReadUrl(PersistenceDtos.ObjectStorageConfig config, String key, String fileName, String mimeType, boolean download, Instant expiresAt) {
        return buildSignedUrl(config, key, fileName, mimeType, download, expiresAt, 0, false);
    }

    /**
     * 签发带缩略图缩放参数的临时只读地址；非图片类型返回 null 以便回退原图地址。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param fileName String 原始文件名
     * @param mimeType String 文件媒体类型
     * @param download boolean 是否附件下载
     * @param expiresAt Instant 到期时间
     * @param edge int 缩放后的长边像素
     * @param jpeg boolean 是否同时转为 JPEG
     * @return String 缩略图临时只读地址，不支持缩放时返回 null
     */
    @Override
    public String createThumbnailReadUrl(PersistenceDtos.ObjectStorageConfig config, String key, String fileName, String mimeType, boolean download, Instant expiresAt, int edge, boolean jpeg) {
        if (edge <= 0 || !isResizableImage(key, mimeType)) {
            return null;
        }
        int clampedEdge = Math.min(edge, MAX_THUMBNAIL_EDGE);
        return buildSignedUrl(config, key, fileName, mimeType, download, expiresAt, clampedEdge, jpeg);
    }

    /**
     * 确认本地存储处于私有保护状态。
     * <p>
     * 本地存储全部文件均由后端 HMAC 签名接口访问，无有效签名一律返回 403，
     * 因此无需发起外部 HTTP 探针，只需校验根目录可读写即可。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @return boolean 是否已确认私有保护生效
     */
    @Override
    public boolean verifyPrivateBucket(PersistenceDtos.ObjectStorageConfig config) {
        validate(config);
        return true;
    }

    /**
     * 保存不可公开匿名访问的私有对象到本地根目录。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param file Path 本地临时文件
     * @throws BusinessException 保存失败时抛出
     */
    @Override
    public void putPrivateObject(PersistenceDtos.ObjectStorageConfig config, String key, Path file) {
        putPrivateObject(config, key, file, "application/octet-stream");
    }

    /**
     * 保存私有对象到本地根目录。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param file Path 本地临时文件
     * @param mimeType String 媒体类型
     * @throws BusinessException 保存失败时抛出
     */
    @Override
    public void putPrivateObject(PersistenceDtos.ObjectStorageConfig config, String key, Path file, String mimeType) {
        validate(config);
        String normalizedKey = normalizeObjectKey(key);
        Path target = resolveObjectPath(normalizedKey);
        try (InputStream inputStream = Files.newInputStream(file)) {
            writeStreamAtomically(target, inputStream, normalizedKey);
            deleteThumbnailCache(normalizedKey);
        } catch (IOException exception) {
            log.error("写入本地私有对象失败: key={}", normalizedKey, exception);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "写入本地存储文件失败，请检查目录权限");
        }
    }

    /**
     * 从本地根目录复制私有对象到目标路径。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param target Path 目标文件路径
     * @throws BusinessException 对象不存在或复制失败时抛出
     */
    @Override
    public void downloadPrivateObject(PersistenceDtos.ObjectStorageConfig config, String key, Path target) {
        String normalizedKey = normalizeObjectKey(key);
        Path source = resolveObjectPath(normalizedKey);
        if (!Files.isRegularFile(source)) {
            throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "本地存储文件不存在");
        }
        try {
            if (target.getParent() != null) {
                Files.createDirectories(target.getParent());
            }
            Files.copy(source, target, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException exception) {
            log.error("读取本地私有对象失败: key={}", normalizedKey, exception);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "读取本地存储文件失败");
        }
    }

    /**
     * 删除本地对象并同步清理其对应的缩略图缓存文件。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     */
    @Override
    public void deletePrivateObject(PersistenceDtos.ObjectStorageConfig config, String key) {
        String normalizedKey = normalizeObjectKey(key);
        Path target = resolveObjectPath(normalizedKey);
        try {
            Files.deleteIfExists(target);
        } catch (IOException exception) {
            log.error("删除本地存储对象失败: key={}", normalizedKey, exception);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "删除本地存储文件失败");
        } finally {
            deleteThumbnailCache(normalizedKey);
        }
    }

    /**
     * 校验本地存储读取请求的 HMAC-SHA256 签名与有效期。
     *
     * @param key String 对象键
     * @param expiresEpochSeconds long 过期时间戳（秒）
     * @param download boolean 是否附件下载
     * @param fileName String 下载文件名
     * @param mimeType String 媒体类型
     * @param edge int 缩略图长边像素（0 表示原图）
     * @param jpeg boolean 是否转为 JPEG
     * @param signature String 请求携带的签名
     * @return boolean 签名是否有效且未过期
     */
    public boolean verifySignature(String key, long expiresEpochSeconds, boolean download, String fileName, String mimeType, int edge, boolean jpeg, String signature) {
        if (!StringUtils.hasText(key) || !StringUtils.hasText(signature)) {
            return false;
        }
        if (expiresEpochSeconds < Instant.now().getEpochSecond()) {
            return false;
        }
        String normalizedKey;
        try {
            normalizedKey = normalizeObjectKey(key);
        } catch (BusinessException exception) {
            return false;
        }
        String expected = computeSignature(normalizedKey, expiresEpochSeconds, download, fileName, mimeType, edge, jpeg);
        return MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8),
                signature.trim().getBytes(StandardCharsets.UTF_8)
        );
    }

    /**
     * 解析实际待输出的本地文件；若携带缩略图参数则按需生成并缓存缩略图。
     *
     * @param key String 对象键
     * @param edge int 缩略图长边像素（0 表示原图）
     * @param jpeg boolean 是否转为 JPEG
     * @return Path 实际可读文件路径，原文件不存在时返回 null
     */
    public Path resolveReadableFile(String key, int edge, boolean jpeg) {
        String normalizedKey = normalizeObjectKey(key);
        Path source = resolveObjectPath(normalizedKey);
        if (!Files.isRegularFile(source)) {
            return null;
        }
        if (edge <= 0) {
            return source;
        }
        int clampedEdge = Math.min(edge, MAX_THUMBNAIL_EDGE);
        return getOrCreateThumbnail(normalizedKey, source, clampedEdge, jpeg);
    }

    /**
     * 解析本机已签名的本地存储读取地址，供服务端内部下载/流式转发直接读盘，避免发起 HTTP 回环请求。
     *
     * @param url String 待解析的地址
     * @return Optional<LocalReadableMedia> 命中且验签通过时返回本地文件路径及媒体类型
     */
    public Optional<LocalReadableMedia> resolveSignedReadUrl(String url) {
        if (!StringUtils.hasText(url)) {
            return Optional.empty();
        }
        try {
            URI uri = URI.create(url.trim());
            String rawPath = uri.getRawPath();
            String prefix = READ_API_PREFIX + "/";
            if (!StringUtils.hasText(rawPath)) {
                return Optional.empty();
            }
            int prefixIndex = rawPath.indexOf(prefix);
            if (prefixIndex < 0) {
                return Optional.empty();
            }
            String encodedKey = rawPath.substring(prefixIndex + prefix.length());
            String objectKey = ObjectStorageUrlBuilder.decodeKeyPath(encodedKey);
            Map<String, String> query = parseQueryParams(uri.getRawQuery());
            String expiresText = query.get("expires");
            String signature = query.get("signature");
            if (!StringUtils.hasText(expiresText) || !StringUtils.hasText(signature)) {
                return Optional.empty();
            }
            long expires = Long.parseLong(expiresText);
            boolean download = "1".equals(query.get("download"));
            String fileName = query.get("fileName");
            String mimeType = query.get("mimeType");
            int edge = StringUtils.hasText(query.get("edge")) ? Math.max(0, Integer.parseInt(query.get("edge"))) : 0;
            boolean jpeg = "1".equals(query.get("jpeg"));
            if (!verifySignature(objectKey, expires, download, fileName, mimeType, edge, jpeg, signature)) {
                return Optional.empty();
            }
            Path file = resolveReadableFile(objectKey, edge, jpeg);
            if (file == null || !Files.isRegularFile(file)) {
                return Optional.empty();
            }
            String resolvedMime = edge > 0 && jpeg ? "image/jpeg" : mimeType;
            if (!StringUtils.hasText(resolvedMime)) {
                try {
                    resolvedMime = Files.probeContentType(file);
                } catch (IOException ignored) {
                    resolvedMime = null;
                }
            }
            return Optional.of(new LocalReadableMedia(file, resolvedMime));
        } catch (RuntimeException exception) {
            return Optional.empty();
        }
    }

    /**
     * 解析 URL 查询参数。
     *
     * @param rawQuery String 原始查询字符串
     * @return Map<String, String> 解码后的参数映射
     */
    private Map<String, String> parseQueryParams(String rawQuery) {
        Map<String, String> result = new HashMap<>();
        if (!StringUtils.hasText(rawQuery)) {
            return result;
        }
        for (String pair : rawQuery.split("&")) {
            if (!StringUtils.hasText(pair)) {
                continue;
            }
            int idx = pair.indexOf('=');
            String key = URLDecoder.decode((idx >= 0 ? pair.substring(0, idx) : pair).replace("+", "%2B"), StandardCharsets.UTF_8);
            String value = idx >= 0
                    ? URLDecoder.decode(pair.substring(idx + 1).replace("+", "%2B"), StandardCharsets.UTF_8)
                    : "";
            result.put(key, value);
        }
        return result;
    }

    /**
     * 服务端内部直读本地存储文件信息。
     *
     * @param file Path 本地文件路径
     * @param mimeType String 媒体类型，可能为空
     */
    public record LocalReadableMedia(Path file, String mimeType) {
    }

    /**
     * 解析本地存储配置的对外基础访问地址，未单独配置时回退使用 FRONTEND_BASE_URL。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @return String 去除末尾斜杠的基础访问地址
     * @throws BusinessException 未配置有效 HTTP(S) 基础地址时抛出
     */
    public String resolveBaseUrl(PersistenceDtos.ObjectStorageConfig config) {
        String configured = config != null && StringUtils.hasText(config.publicBaseUrl())
                ? config.publicBaseUrl().trim()
                : "";
        String fallback = properties.getApp() != null && StringUtils.hasText(properties.getApp().getFrontendBaseUrl())
                ? properties.getApp().getFrontendBaseUrl().trim()
                : "";
        String baseUrl = StringUtils.hasText(configured) ? configured : fallback;
        if (!StringUtils.hasText(baseUrl)) {
            throw new BusinessException(ErrorCode.PARAM_MISSING, "请填写公开访问基础地址，或在服务端配置 FRONTEND_BASE_URL");
        }
        ObjectStorageUrlBuilder.requireHttpUrl(baseUrl, SystemMessage.of("business.localStoragePublicURL"));
        return baseUrl.replaceAll("/+$", "");
    }

    /**
     * 获取规范化后的本地存储根目录路径。
     *
     * @return Path 本地存储根目录绝对路径
     */
    public Path rootDirectory() {
        String configured = properties.getObjectStorage() != null && properties.getObjectStorage().getLocalStorage() != null
                ? properties.getObjectStorage().getLocalStorage().getRootDir()
                : "./volume/storage";
        String value = StringUtils.hasText(configured) ? configured.trim() : "./volume/storage";
        return Path.of(value).toAbsolutePath().normalize();
    }

    /**
     * 构建带 HMAC 签名的本地文件只读地址。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param key String 对象键
     * @param fileName String 原始文件名
     * @param mimeType String 媒体类型
     * @param download boolean 是否附件下载
     * @param expiresAt Instant 到期时间
     * @param edge int 缩略图长边像素
     * @param jpeg boolean 是否转为 JPEG
     * @return String 带签名的完整访问地址
     */
    private String buildSignedUrl(PersistenceDtos.ObjectStorageConfig config, String key, String fileName, String mimeType, boolean download, Instant expiresAt, int edge, boolean jpeg) {
        String normalizedKey = normalizeObjectKey(key);
        long expires = (expiresAt == null ? Instant.now().plusSeconds(3600) : expiresAt).getEpochSecond();
        String safeFileName = StringUtils.hasText(fileName) ? fileName.trim() : "";
        String safeMimeType = StringUtils.hasText(mimeType) ? mimeType.trim() : "";
        String signature = computeSignature(normalizedKey, expires, download, safeFileName, safeMimeType, edge, jpeg);

        StringBuilder builder = new StringBuilder(buildBaseReadUrl(config, normalizedKey));
        builder.append("?expires=").append(expires);
        if (download) {
            builder.append("&download=1");
        }
        if (StringUtils.hasText(safeFileName)) {
            builder.append("&fileName=").append(encodeQueryParam(safeFileName));
        }
        if (StringUtils.hasText(safeMimeType)) {
            builder.append("&mimeType=").append(encodeQueryParam(safeMimeType));
        }
        if (edge > 0) {
            builder.append("&edge=").append(edge);
        }
        if (jpeg) {
            builder.append("&jpeg=1");
        }
        builder.append("&signature=").append(encodeQueryParam(signature));
        return builder.toString();
    }

    /**
     * 拼接不带查询参数的基准读取地址。
     *
     * @param config ObjectStorageConfig 对象存储配置
     * @param normalizedKey String 规范化后的对象键
     * @return String 基准读取地址
     */
    private String buildBaseReadUrl(PersistenceDtos.ObjectStorageConfig config, String normalizedKey) {
        return ObjectStorageUrlBuilder.buildPublicUrl(resolveBaseUrl(config) + READ_API_PREFIX, normalizedKey);
    }

    /**
     * 计算 HMAC-SHA256 签名。
     *
     * @param normalizedKey String 规范化后的对象键
     * @param expiresEpochSeconds long 过期时间戳（秒）
     * @param download boolean 是否附件下载
     * @param fileName String 文件名
     * @param mimeType String 媒体类型
     * @param edge int 缩略图长边像素
     * @param jpeg boolean 是否转为 JPEG
     * @return String Base64URL 编码后的签名
     */
    private String computeSignature(String normalizedKey, long expiresEpochSeconds, boolean download, String fileName, String mimeType, int edge, boolean jpeg) {
        String secret = properties.getApp() == null ? "" : properties.getApp().getSecretKey();
        if (!StringUtils.hasText(secret)) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "服务端未配置 APP_SECRET_KEY，无法为本地存储签发访问链接");
        }
        String payload = normalizedKey + "\n"
                + expiresEpochSeconds + "\n"
                + (download ? "1" : "0") + "\n"
                + (fileName == null ? "" : fileName) + "\n"
                + (mimeType == null ? "" : mimeType) + "\n"
                + edge + "\n"
                + (jpeg ? "1" : "0");
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] digest = mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (GeneralSecurityException exception) {
            log.error("计算本地存储 HMAC 签名失败", exception);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "计算本地存储签名失败");
        }
    }

    /**
     * 校验根目录存在且可写。
     *
     * @throws BusinessException 目录创建或写入校验失败时抛出
     */
    private void ensureRootDirectoryWritable() {
        Path root = rootDirectory();
        try {
            Files.createDirectories(root);
            if (!Files.isDirectory(root) || !Files.isWritable(root)) {
                throw new BusinessException(ErrorCode.SYSTEM_ERROR, "本地存储根目录不可写: " + root);
            }
        } catch (IOException exception) {
            log.error("初始化本地存储根目录失败: root={}", root, exception);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "无法创建或写入本地存储根目录，请检查服务器目录权限");
        }
    }

    /**
     * 校验管理后台填写的相对子目录前缀，防止路径穿越或绝对路径。
     *
     * @param directory String 用户填写的子目录
     * @throws BusinessException 子目录包含非法路径段时抛出
     */
    private void validateRelativeDirectory(String directory) {
        String trimmed = directory.trim().replace("\\", "/");
        if (trimmed.startsWith("/") || trimmed.contains(":")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "本地存储目录仅支持相对子目录名称，不能填写绝对路径");
        }
        for (String segment : trimmed.split("/")) {
            if ("..".equals(segment) || ".".equals(segment) || THUMBNAIL_CACHE_DIR.equals(segment)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "本地存储目录包含非法路径片段");
            }
        }
    }

    /**
     * 规范化并校验对象键，禁止路径穿越和访问保留缓存目录。
     *
     * @param key String 原始对象键
     * @return String 规范化后的对象键
     * @throws BusinessException 对象键非法时抛出
     */
    public String normalizeObjectKey(String key) {
        if (!StringUtils.hasText(key)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "对象键不能为空");
        }
        String normalized = key.trim().replace("\\", "/").replaceAll("^/+|/+$", "");
        if (!StringUtils.hasText(normalized) || normalized.contains("\0") || normalized.contains(":")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "对象键格式不合法");
        }
        String[] segments = normalized.split("/");
        if (THUMBNAIL_CACHE_DIR.equals(segments[0])) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "对象键不能使用保留目录");
        }
        for (String segment : segments) {
            if (!StringUtils.hasText(segment) || ".".equals(segment) || "..".equals(segment)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "对象键包含非法路径片段");
            }
        }
        return normalized;
    }

    /**
     * 将规范化后的对象键解析为受根目录约束的本地文件路径。
     *
     * @param normalizedKey String 规范化后的对象键
     * @return Path 本地文件路径
     * @throws BusinessException 解析结果越界时抛出
     */
    private Path resolveObjectPath(String normalizedKey) {
        Path root = rootDirectory();
        Path resolved = root.resolve(normalizedKey).normalize();
        if (!resolved.startsWith(root) || resolved.equals(root)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "对象路径超出本地存储根目录限制");
        }
        return resolved;
    }

    /**
     * 通过临时文件原子写入目标路径，避免并发读取到半截文件。
     *
     * @param target Path 目标文件路径
     * @param inputStream InputStream 输入流
     * @param normalizedKey String 对象键（用于日志）
     */
    private void writeStreamAtomically(Path target, InputStream inputStream, String normalizedKey) {
        Path tempFile = null;
        try {
            Path parent = target.getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
            tempFile = Files.createTempFile(parent, ".upload-", ".tmp");
            Files.copy(inputStream, tempFile, StandardCopyOption.REPLACE_EXISTING);
            try {
                Files.move(tempFile, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException atomicFallback) {
                Files.move(tempFile, target, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException exception) {
            if (tempFile != null) {
                try {
                    Files.deleteIfExists(tempFile);
                } catch (IOException ignored) {
                    // 忽略清理临时文件失败。
                }
            }
            log.error("写入本地存储对象失败: key={}", normalizedKey, exception);
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, "写入本地存储文件失败，请检查磁盘空间与权限");
        }
    }

    /**
     * 获取或生成缩略图缓存文件；非受支持图片或无需缩放时直接返回原图。
     *
     * @param normalizedKey String 规范化后的对象键
     * @param source Path 原图文件路径
     * @param edge int 目标长边像素
     * @param jpeg boolean 是否转为 JPEG
     * @return Path 缩略图缓存路径或原图路径
     */
    private Path getOrCreateThumbnail(String normalizedKey, Path source, int edge, boolean jpeg) {
        String keyHash = sha256Hex(normalizedKey);
        String outputExt = jpeg ? "jpg" : resolveOutputExtension(normalizedKey);
        Path cacheDir = rootDirectory().resolve(THUMBNAIL_CACHE_DIR);
        Path cacheFile = cacheDir.resolve(keyHash + "_" + edge + "_" + (jpeg ? "jpg" : outputExt) + "." + outputExt);
        try {
            if (Files.isRegularFile(cacheFile)
                    && Files.getLastModifiedTime(cacheFile).compareTo(Files.getLastModifiedTime(source)) >= 0) {
                return cacheFile;
            }
            BufferedImage image = ImageIO.read(source.toFile());
            if (image == null) {
                return source;
            }
            // 原图已不超过目标长边且无需转成 JPEG 时直接返回原图，避免无谓重编码。
            if (!jpeg && image.getWidth() <= edge && image.getHeight() <= edge) {
                return source;
            }
            Files.createDirectories(cacheDir);
            Path tempFile = cacheDir.resolve(keyHash + "_" + UUID.randomUUID() + "." + outputExt);
            try {
                Thumbnails.Builder<java.io.File> builder = Thumbnails.of(source.toFile())
                        .size(Math.min(edge, Math.max(image.getWidth(), image.getHeight())),
                                Math.min(edge, Math.max(image.getWidth(), image.getHeight())))
                        .keepAspectRatio(true)
                        .outputFormat(outputExt);
                if (jpeg) {
                    builder.outputQuality(0.8f);
                }
                builder.toFile(tempFile.toFile());
                try {
                    Files.move(tempFile, cacheFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } catch (IOException atomicFallback) {
                    Files.move(tempFile, cacheFile, StandardCopyOption.REPLACE_EXISTING);
                }
                return cacheFile;
            } catch (IOException exception) {
                Files.deleteIfExists(tempFile);
                throw exception;
            }
        } catch (Exception exception) {
            log.warn("生成本地缩略图失败，回退返回原图: key={}, edge={}, jpeg={}", normalizedKey, edge, jpeg, exception);
            return source;
        }
    }

    /**
     * 清理指定对象键对应的全部缩略图缓存。
     *
     * @param normalizedKey String 规范化后的对象键
     */
    private void deleteThumbnailCache(String normalizedKey) {
        Path cacheDir = rootDirectory().resolve(THUMBNAIL_CACHE_DIR);
        if (!Files.isDirectory(cacheDir)) {
            return;
        }
        String prefix = sha256Hex(normalizedKey) + "_";
        try (Stream<Path> files = Files.list(cacheDir)) {
            files.filter(path -> path.getFileName().toString().startsWith(prefix))
                    .forEach(path -> {
                        try {
                            Files.deleteIfExists(path);
                        } catch (IOException exception) {
                            log.warn("清理本地缩略图缓存失败: path={}", path, exception);
                        }
                    });
        } catch (IOException exception) {
            log.warn("扫描本地缩略图缓存目录失败: key={}", normalizedKey, exception);
        }
    }

    /**
     * 判断对象是否为可缩放的图片。
     *
     * @param key String 对象键
     * @param mimeType String 媒体类型
     * @return boolean 是否为可缩放图片
     */
    private boolean isResizableImage(String key, String mimeType) {
        if (StringUtils.hasText(mimeType)) {
            String normalizedMime = mimeType.toLowerCase(Locale.ROOT);
            if (normalizedMime.startsWith("image/") && !normalizedMime.contains("svg")) {
                return true;
            }
            if (!normalizedMime.startsWith("image/")) {
                return false;
            }
        }
        String ext = fileExtension(key);
        return THUMBNAIL_IMAGE_EXTENSIONS.contains(ext);
    }

    /**
     * 解析缩略图输出格式扩展名。
     *
     * @param key String 对象键
     * @return String 输出扩展名
     */
    private String resolveOutputExtension(String key) {
        String ext = fileExtension(key);
        if ("jpeg".equals(ext)) {
            return "jpg";
        }
        if ("png".equals(ext) || "jpg".equals(ext) || "bmp".equals(ext) || "gif".equals(ext)) {
            return ext;
        }
        return "jpg";
    }

    /**
     * 提取对象键小写扩展名。
     *
     * @param key String 对象键
     * @return String 小写扩展名
     */
    private String fileExtension(String key) {
        if (!StringUtils.hasText(key)) {
            return "";
        }
        int dot = key.lastIndexOf('.');
        int slash = key.lastIndexOf('/');
        if (dot <= slash || dot + 1 >= key.length()) {
            return "";
        }
        return key.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /**
     * 计算文本的 SHA-256 十六进制摘要。
     *
     * @param value String 原文
     * @return String 十六进制摘要
     */
    private String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("SHA-256 算法不可用", exception);
        }
    }

    /**
     * URL 编码查询参数。
     *
     * @param value String 参数值
     * @return String 编码结果
     */
    private String encodeQueryParam(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }
}
