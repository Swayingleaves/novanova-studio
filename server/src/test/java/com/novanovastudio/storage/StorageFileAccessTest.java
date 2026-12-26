package com.novanovastudio.storage;

import static org.junit.jupiter.api.Assertions.*;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.ContentDisposition;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * 离线验证三种提供方SDK签名、到期时间、对象键编码及中文下载文件名。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-20 12:00
 */
class StorageFileAccessTest {
    /**
     * 签名不发出网络请求，也不调整对象或桶的公开权限。
     * @param provider 提供方标识
     */
    @ParameterizedTest
    @ValueSource(strings = {"tencentCos", "aliyunOss", "qiniuKodo"})
    void signsReadOnlyLinksWithExpiryAndDownloadName(String provider) {
        var adapters = Map.<String, ObjectStorageProviderAdapter>of(
                "tencentCos", new TencentCosObjectStorageProviderAdapter(new NovanovaProperties()),
                "aliyunOss", new AliyunOssObjectStorageProviderAdapter(), "qiniuKodo", new QiniuKodoObjectStorageProviderAdapter());
        var config = new PersistenceDtos.ObjectStorageConfig(provider, "test-access", "test-private-secret", "test-bucket-123456",
                provider.equals("qiniuKodo") ? "z0" : provider.equals("aliyunOss") ? "cn-hangzhou" : "ap-guangzhou",
                "https://oss-cn-hangzhou.aliyuncs.com", "", "https://files.example.com", "original-storage", "原存储", "", false);
        Instant expiry = Instant.now().plusSeconds(300);
        String key = "images/中文 图片.png";
        String url = adapters.get(provider).createReadUrl(config, key, "中文 图片.png", "image/png", true, expiry);
        URI uri = URI.create(url);
        assertEquals("/" + key, uri.getPath());
        assertFalse(url.contains("test-private-secret"));
        var parameters = UriComponentsBuilder.fromUri(uri).build().getQueryParams();
        if (provider.equals("qiniuKodo")) {
            assertEquals(Long.toString(expiry.getEpochSecond()), parameters.getFirst("e"));
            assertTrue(parameters.containsKey("token"));
            assertEquals("中文 图片.png", URLDecoder.decode(parameters.getFirst("attname"), StandardCharsets.UTF_8));
            return;
        }
        var disposition = ContentDisposition.parse(URLDecoder.decode(parameters.getFirst("response-content-disposition"), StandardCharsets.UTF_8));
        assertEquals("attachment", disposition.getType());
        assertEquals("中文 图片.png", disposition.getFilename());
        if (provider.equals("tencentCos")) {
            assertEquals("image/png", URLDecoder.decode(parameters.getFirst("response-content-type"), StandardCharsets.UTF_8));
            var signature = parameters.containsKey("sign")
                    ? UriComponentsBuilder.fromUriString("https://example.com/?" + URLDecoder.decode(parameters.getFirst("sign"), StandardCharsets.UTF_8)).build().getQueryParams() : parameters;
            assertTrue(signature.containsKey("q-signature"));
            assertTrue(URLDecoder.decode(signature.getFirst("q-sign-time"), StandardCharsets.UTF_8).endsWith(";" + expiry.getEpochSecond()));
        } else {
            assertFalse(parameters.containsKey("response-content-type"));
            assertTrue(parameters.containsKey("x-oss-signature"));
            long expires = Long.parseLong(parameters.getFirst("x-oss-expires"));
            assertTrue(expires >= 295 && expires <= 300);
        }
    }

    /**
     * 同一腾讯云适配器实例连续签发多个对象键时应复用预签名客户端并可安全释放资源。
     */
    @org.junit.jupiter.api.Test
    void reusesTencentCosPresignClientAcrossKeysAndShutsDownSafely() {
        var adapter = new TencentCosObjectStorageProviderAdapter(new NovanovaProperties());
        var config = new PersistenceDtos.ObjectStorageConfig("tencentCos", "test-access", "test-private-secret",
                "test-bucket-123456", "ap-chongqing", "", "", "https://files.example.com", "cos-1", "COS", "", false);
        Instant expiry = Instant.now().plusSeconds(300);
        try {
            String firstUrl = adapter.createReadUrl(config, "videos/one.mp4", "one.mp4", "video/mp4", false, expiry);
            String secondUrl = adapter.createReadUrl(config, "images/two.jpg", "two.jpg", "image/jpeg", true, expiry);
            assertEquals("/videos/one.mp4", URI.create(firstUrl).getPath());
            assertEquals("/images/two.jpg", URI.create(secondUrl).getPath());
            assertTrue(firstUrl.contains("q-signature"));
            assertTrue(secondUrl.contains("q-signature"));
            var secondParams = UriComponentsBuilder.fromUri(URI.create(secondUrl)).build().getQueryParams();
            var disposition = ContentDisposition.parse(URLDecoder.decode(secondParams.getFirst("response-content-disposition"), StandardCharsets.UTF_8));
            assertEquals("attachment", disposition.getType());
            assertEquals("two.jpg", disposition.getFilename());
        } finally {
            adapter.shutdownPresignClients();
        }
    }
}
