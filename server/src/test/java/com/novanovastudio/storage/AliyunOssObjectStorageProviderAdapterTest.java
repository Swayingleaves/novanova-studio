package com.novanovastudio.storage;

import com.novanovastudio.dto.PersistenceDtos;
import java.net.URI;
import java.time.Instant;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * 阿里云 OSS 适配器离线签名与自定义域名测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-11 21:28
 */
class AliyunOssObjectStorageProviderAdapterTest {

    private final AliyunOssObjectStorageProviderAdapter adapter = new AliyunOssObjectStorageProviderAdapter();

    /** 标准 OSS Endpoint 应按 bucket.endpoint 格式签发预签名读取地址。 */
    @Test
    void shouldUseBucketPrefixedHostForStandardOssEndpoint() {
        var config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "demo-ak", "demo-sk", "issue-demo-bucket", "cn-hangzhou",
                "https://oss-cn-hangzhou.aliyuncs.com", "novanova-studio", "", "oss-1", "标准OSS", "", false);

        String url = adapter.createReadUrl(config, "images/demo.png", "demo.png", "image/png", false, Instant.now().plusSeconds(300));

        URI uri = URI.create(url);
        Assertions.assertEquals("issue-demo-bucket.oss-cn-hangzhou.aliyuncs.com", uri.getHost());
        Assertions.assertEquals("/images/demo.png", uri.getPath());
        Assertions.assertEquals("https://issue-demo-bucket.oss-cn-hangzhou.aliyuncs.com", adapter.defaultPublicBaseUrl(config));
    }

    /** Endpoint 为绑定桶的自定义域名时应启用 CNAME，不得重复拼接桶名前缀。 */
    @Test
    void shouldNotPrependBucketWhenEndpointIsCustomDomain() {
        var config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "demo-ak", "demo-sk", "issue-demo-bucket", "cn-hangzhou",
                "https://media.example.test", "novanova-studio", "", "oss-2", "自定义Endpoint", "", false);

        String url = adapter.createReadUrl(config, "images/demo.png", "demo.png", "image/png", false, Instant.now().plusSeconds(300));

        URI uri = URI.create(url);
        Assertions.assertEquals("media.example.test", uri.getHost());
        Assertions.assertEquals("/images/demo.png", uri.getPath());
        Assertions.assertEquals("https://media.example.test", adapter.defaultPublicBaseUrl(config));
    }

    /** 仅填写访问基础地址 publicBaseUrl 时，预签名读取也应切换到自定义域名并启用 CNAME。 */
    @Test
    void shouldUsePublicBaseUrlForPresignedReadWhenConfigured() {
        var config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "demo-ak", "demo-sk", "issue-demo-bucket", "cn-hangzhou",
                "https://oss-cn-hangzhou.aliyuncs.com", "novanova-studio", "https://cdn.example.test", "oss-3", "自定义访问域名", "", false);

        String url = adapter.createReadUrl(config, "images/demo.png", "demo.png", "image/png", false, Instant.now().plusSeconds(300));

        URI uri = URI.create(url);
        Assertions.assertEquals("cdn.example.test", uri.getHost());
        Assertions.assertEquals("/images/demo.png", uri.getPath());
    }
}
