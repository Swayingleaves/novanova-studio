package com.novanovastudio.storage;

import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.common.BusinessException;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.io.TempDir;
import java.time.Instant;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.ContentDisposition;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * 阿里云 OSS 适配器离线签名与自定义域名测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-11 21:28
 */
class AliyunOssObjectStorageProviderAdapterTest {

    private final AliyunOssObjectStorageProviderAdapter adapter = new AliyunOssObjectStorageProviderAdapter();

    /**
     * 本地存储端点校验客户端发出签名请求、覆盖临时文件，并向上报告无权限错误。
     *
     * @param directory 测试临时目录
     * @throws IOException 创建端点或读写测试文件失败时抛出
     */
    @Test
    void shouldDownloadPrivateSource(@TempDir Path directory) throws IOException {
        byte[] source = "第一章 雨后的清晨".getBytes(StandardCharsets.UTF_8);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try (exchange) {
                if (exchange.getRequestHeaders().getFirst("Authorization") == null
                        || !exchange.getRequestURI().getPath().endsWith("/novels/source.txt")) {
                    exchange.sendResponseHeaders(403, -1);
                    return;
                }
                exchange.sendResponseHeaders(200, source.length);
                exchange.getResponseBody().write(source);
            }
        });
        server.start();
        try {
            var config = new PersistenceDtos.ObjectStorageConfig(
                    "aliyunOss", "demo-ak", "demo-sk", "issue-demo-bucket", "cn-hangzhou",
                    "http://127.0.0.1:" + server.getAddress().getPort(), "novanova-studio",
                    "https://cdn.example.test", "oss-1", "测试存储", "", false);
            Path target = Files.createFile(directory.resolve("source.txt"));
            adapter.downloadPrivateObject(config, "novels/source.txt", target);
            Assertions.assertArrayEquals(source, Files.readAllBytes(target));
            Assertions.assertThrows(BusinessException.class,
                    () -> adapter.downloadPrivateObject(config, "novels/denied.txt", target));
        } finally {
            server.stop(0);
        }
    }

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
        Assertions.assertFalse(UriComponentsBuilder.fromUri(uri).build().getQueryParams().containsKey("response-content-type"));
        Assertions.assertEquals("https://issue-demo-bucket.oss-cn-hangzhou.aliyuncs.com", adapter.defaultPublicBaseUrl(config));
    }

    /**
     * 后台测试文件和视频预览应保留原文件名，由 OSS 返回对象的媒体类型。
     *
     * @param fileName 上传文件名
     * @param mimeType 上传时记录的媒体类型
     */
    @ParameterizedTest
    @CsvSource({"object-storage-test.txt, text/plain;charset=utf-8", "demo.mp4, video/mp4"})
    void shouldUseStoredContentTypeForInlineReads(String fileName, String mimeType) {
        var config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "demo-ak", "demo-sk", "issue-demo-bucket", "cn-beijing",
                "https://media.example.test", "novanova-studio", "https://media.example.test", "oss-1", "自定义域名", "", false);

        String url = adapter.createReadUrl(config, "files/" + fileName, fileName, mimeType, false, Instant.now().plusSeconds(300));
        var parameters = UriComponentsBuilder.fromUriString(url).build().getQueryParams();
        Assertions.assertFalse(parameters.containsKey("response-content-type"));
        Assertions.assertTrue(parameters.containsKey("x-oss-signature"));
        var disposition = ContentDisposition.parse(URLDecoder.decode(parameters.getFirst("response-content-disposition"), StandardCharsets.UTF_8));
        Assertions.assertEquals("inline", disposition.getType());
        Assertions.assertEquals(fileName, disposition.getFilename());
    }

    /** 缩略图链接应保留缩放和转码参数，由 OSS 根据处理结果决定媒体类型。 */
    @Test
    void shouldPreserveThumbnailProcessingWithoutOverridingContentType() {
        var config = new PersistenceDtos.ObjectStorageConfig(
                "aliyunOss", "demo-ak", "demo-sk", "issue-demo-bucket", "cn-hangzhou",
                "https://oss-cn-hangzhou.aliyuncs.com", "novanova-studio", "", "oss-1", "标准OSS", "", false);

        String url = adapter.createThumbnailReadUrl(config, "images/demo.png", null, "image/jpeg", false,
                Instant.now().plusSeconds(300), 320, true);
        var parameters = UriComponentsBuilder.fromUriString(url).build().getQueryParams();
        Assertions.assertFalse(parameters.containsKey("response-content-type"));
        Assertions.assertFalse(parameters.containsKey("response-content-disposition"));
        Assertions.assertEquals("image/resize,m_lfit,w_320,h_320/format,jpg/quality,q_80",
                URLDecoder.decode(parameters.getFirst("x-oss-process"), StandardCharsets.UTF_8));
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
