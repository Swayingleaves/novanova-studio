package com.novanovastudio.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.controller.LocalStorageController;
import com.novanovastudio.dto.PersistenceDtos;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.web.reactive.server.WebTestClient;

/**
 * 本地文件对象存储适配器与签名读取接口测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-08 11:15
 */
class LocalFileObjectStorageProviderAdapterTest {

    @TempDir
    Path tempDir;

    private NovanovaProperties properties;
    private LocalFileObjectStorageProviderAdapter adapter;
    private WebTestClient webTestClient;

    @BeforeEach
    void setUp() {
        properties = new NovanovaProperties();
        properties.getApp().setSecretKey("test-local-storage-hmac-secret-key-2026");
        properties.getApp().setFrontendBaseUrl("https://studio.example.com");
        properties.getObjectStorage().getLocalStorage().setRootDir(tempDir.toString());
        adapter = new LocalFileObjectStorageProviderAdapter(properties);
        webTestClient = WebTestClient.bindToController(new LocalStorageController(adapter)).build();
    }

    @Test
    void shouldPutSignReadWithRangeAndRejectInvalidSignatures() {
        PersistenceDtos.ObjectStorageConfig config = localConfig("");
        byte[] content = "0123456789abcdefghijklmnopqrstuvwxyz".getBytes(StandardCharsets.UTF_8);
        String key = "novanova-studio/files/20261208/sample.txt";

        String baseUrl = adapter.putObject(config, key, new ByteArrayInputStream(content), content.length, "text/plain");
        assertEquals("https://studio.example.com/api/v1/storage/local/read/novanova-studio/files/20261208/sample.txt", baseUrl);
        assertTrue(adapter.verifyPrivateBucket(config));

        String signedUrl = adapter.createReadUrl(config, key, "sample.txt", "text/plain", false, Instant.now().plusSeconds(300));
        URI signedUri = URI.create(signedUrl);
        String pathAndQuery = signedUri.getRawPath() + "?" + signedUri.getRawQuery();

        // 服务端内部直读应命中并验签通过。
        var resolved = adapter.resolveSignedReadUrl(signedUrl);
        assertTrue(resolved.isPresent());
        assertEquals("text/plain", resolved.get().mimeType());
        assertTrue(adapter.resolveSignedReadUrl(signedUrl + "tampered").isEmpty());

        // 无签名访问应返回 403。
        webTestClient.get().uri(URI.create(signedUri.getRawPath())).exchange().expectStatus().isForbidden();

        // 篡改签名应返回 403。
        webTestClient.get().uri(URI.create(pathAndQuery + "tampered")).exchange().expectStatus().isForbidden();

        // 有效签名应返回 200 及完整内容。
        webTestClient.get().uri(URI.create(pathAndQuery))
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueMatches("Content-Disposition", "inline.*sample\\.txt.*")
                .expectBody(byte[].class).isEqualTo(content);

        // 支持 HTTP Range 分片读取。
        webTestClient.get().uri(URI.create(pathAndQuery))
                .header("Range", "bytes=0-9")
                .exchange()
                .expectStatus().isEqualTo(206)
                .expectHeader().valueEquals("Content-Range", "bytes 0-9/" + content.length)
                .expectBody(byte[].class).isEqualTo("0123456789".getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void shouldRejectExpiredSignatureAndPathTraversal() {
        PersistenceDtos.ObjectStorageConfig config = localConfig("https://cdn.example.com/");
        String key = "novanova-studio/files/test.txt";
        byte[] content = "hello".getBytes(StandardCharsets.UTF_8);
        adapter.putObject(config, key, new ByteArrayInputStream(content), content.length, "text/plain");

        String expiredUrl = adapter.createReadUrl(config, key, "test.txt", "text/plain", false, Instant.now().minusSeconds(10));
        URI uri = URI.create(expiredUrl);
        webTestClient.get().uri(URI.create(uri.getRawPath() + "?" + uri.getRawQuery())).exchange().expectStatus().isForbidden();

        assertThrows(BusinessException.class, () -> adapter.normalizeObjectKey("../escape.txt"));
        assertThrows(BusinessException.class, () -> adapter.normalizeObjectKey(".thumbnails/cache.jpg"));
        assertThrows(BusinessException.class, () -> adapter.validate(new PersistenceDtos.ObjectStorageConfig(
                "localStorage", "", "", "", "", "", "/etc/passwd", "https://cdn.example.com", "local-1", "本地存储", "", true
        )));
    }

    @Test
    void shouldGenerateCacheAndCleanupThumbnailWhenSourceDeleted() throws Exception {
        PersistenceDtos.ObjectStorageConfig config = localConfig("");
        BufferedImage source = new BufferedImage(800, 600, BufferedImage.TYPE_INT_RGB);
        Graphics2D graphics = source.createGraphics();
        graphics.setColor(Color.BLUE);
        graphics.fillRect(0, 0, 800, 600);
        graphics.dispose();
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        ImageIO.write(source, "png", buffer);
        byte[] pngBytes = buffer.toByteArray();

        String key = "novanova-studio/images/20261208/hero.png";
        adapter.putObject(config, key, new ByteArrayInputStream(pngBytes), pngBytes.length, "image/png");

        String thumbUrl = adapter.createThumbnailReadUrl(config, key, "hero.png", "image/png", false, Instant.now().plusSeconds(300), 160, true);
        assertNotNull(thumbUrl);
        URI uri = URI.create(thumbUrl);
        Map<String, String> query = parseQuery(uri.getRawQuery());
        assertEquals("160", query.get("edge"));
        assertEquals("1", query.get("jpeg"));

        byte[] thumbnailBytes = webTestClient.get().uri(URI.create(uri.getRawPath() + "?" + uri.getRawQuery()))
                .exchange()
                .expectStatus().isOk()
                .expectHeader().contentType("image/jpeg")
                .expectBody(byte[].class)
                .returnResult()
                .getResponseBody();
        assertNotNull(thumbnailBytes);
        BufferedImage thumbImage = ImageIO.read(new ByteArrayInputStream(thumbnailBytes));
        assertNotNull(thumbImage);
        assertEquals(160, Math.max(thumbImage.getWidth(), thumbImage.getHeight()));

        Path cacheDir = tempDir.resolve(".thumbnails");
        assertTrue(Files.isDirectory(cacheDir));
        long cachedCountBefore = Files.list(cacheDir).count();
        assertTrue(cachedCountBefore >= 1);

        // 删除原对象后同步清理缩略图缓存。
        adapter.deletePrivateObject(config, key);
        assertFalse(Files.exists(tempDir.resolve(key)));
        assertEquals(0, Files.list(cacheDir).count());
    }

    @Test
    void shouldSupportPrivateObjectRoundTrip() throws Exception {
        PersistenceDtos.ObjectStorageConfig config = localConfig("https://media.example.com");
        Path source = tempDir.resolve("source-upload.bin");
        Files.writeString(source, "private-script-content", StandardCharsets.UTF_8);

        String key = "private/scripts/doc-1.txt";
        adapter.putPrivateObject(config, key, source, "text/plain");
        assertNotEquals(source, tempDir.resolve(key));

        Path downloaded = tempDir.resolve("downloaded.bin");
        adapter.downloadPrivateObject(config, key, downloaded);
        assertEquals("private-script-content", Files.readString(downloaded, StandardCharsets.UTF_8));
    }

    private PersistenceDtos.ObjectStorageConfig localConfig(String publicBaseUrl) {
        return new PersistenceDtos.ObjectStorageConfig(
                LocalFileObjectStorageProviderAdapter.PROVIDER,
                "",
                "",
                "",
                "",
                "",
                "novanova-studio",
                publicBaseUrl,
                "local-1",
                "本地存储",
                "",
                true
        );
    }

    private Map<String, String> parseQuery(String rawQuery) {
        Map<String, String> map = new HashMap<>();
        for (String pair : rawQuery.split("&")) {
            String[] parts = pair.split("=", 2);
            String k = URLDecoder.decode(parts[0], StandardCharsets.UTF_8);
            String v = parts.length > 1 ? URLDecoder.decode(parts[1], StandardCharsets.UTF_8) : "";
            map.put(k, v);
        }
        return map;
    }
}
