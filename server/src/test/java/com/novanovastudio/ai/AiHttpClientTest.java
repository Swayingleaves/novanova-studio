package com.novanovastudio.ai;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

/**
 * @title        AiHttpClientTest.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  AI供应商HTTP调用客户端测试
 * @createTime   2026-07-15 10:00:00
 */
class AiHttpClientTest {

    /** 读取渠道模型名称列表。 */
    private static Mono<List<String>> fetchModels(AiHttpClient client, String baseUrl, String apiKey, String apiFormat) {
        return client.fetchChannelModelList(baseUrl, apiKey, apiFormat).map(AiHttpClient.ChannelModelsResult::models);
    }

    /** 验证 Pixel Router 的 data 数组和版本化模型地址。 */
    @Test
    void shouldFetchPixelRouterModels() throws IOException {
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{\"sandbox\":true,\"data\":[{\"id\":\"bytedance/seedream-5-5\",\"type\":\"image\"}]}",
                exchange -> path.set(exchange.getRequestURI().getPath()));
        try {
            var result = new AiHttpClient().fetchChannelModelList(baseUrl(server) + "/v1", "pr_test_fixture", "pixelrouter").block();
            Assertions.assertEquals(List.of("bytedance/seedream-5-5"), result.models());
            Assertions.assertEquals("/v1/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /** 验证 MartLLM 只拉取图片和视频模型。 */
    @Test
    void shouldFetchMartLLMImageAndVideoModels() throws IOException {
        AtomicReference<String> uri = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{\"data\":[{\"id\":\"bytedance/seedream-v5-5\",\"type\":\"image\"},"
                        + "{\"id\":\"alibaba/happy-wan/text-to-video\",\"type\":\"video\"}]}",
                exchange -> uri.set(exchange.getRequestURI().toString()));
        try {
            var result = new AiHttpClient().fetchChannelModelList(baseUrl(server) + "/v1", "mart_fixture", "martllm").block();
            Assertions.assertEquals(List.of("alibaba/happy-wan/text-to-video", "bytedance/seedream-v5-5"), result.models());
            Assertions.assertEquals("/v1/models?type=image,video", uri.get());
        } finally {
            server.stop(0);
        }
    }

    /** loopling 的模型列表只保留当前可用的视频模型。 */
    @Test
    void shouldFetchAvailableLooplingVideoModels() throws IOException {
        HttpServer server = startJsonServer(200, "{\"object\":\"list\",\"data\":["
                + "{\"id\":\"seedance-2.5\",\"object\":\"model\",\"type\":\"video\",\"available\":true},"
                + "{\"id\":\"happywan\",\"object\":\"model\",\"type\":\"video\",\"available\":true},"
                + "{\"id\":\"magi-2\",\"object\":\"model\",\"type\":\"video\",\"available\":false},"
                + "{\"id\":\"nano-banana-3\",\"object\":\"model\",\"type\":\"image\",\"available\":true}]}", exchange -> { });
        try {
            var result = new AiHttpClient().fetchChannelModelList(baseUrl(server) + "/v1", "test-key", "loopling").block();
            Assertions.assertEquals(List.of("happywan", "seedance-2.5"), result.models());
        } finally {
            server.stop(0);
        }
    }

    /**
     * OpenAI兼容格式应由服务端携带Bearer鉴权拉取模型并完成去重排序，同时解析模型分组标识。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchOpenAiCompatibleModelsFromServer() throws IOException {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200,
                "{\"data\":["
                        + "{\"id\":\"model-b\",\"groups\":[\"seedance-cheap\"]},"
                        + "{\"id\":\"model-a\",\"groups\":[\"doubao-gz\"]},"
                        + "{\"id\":\"model-b\",\"groups\":[\"seedance-cheap\"]}]}",
                exchange -> {
                    authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                    path.set(exchange.getRequestURI().getPath());
                });
        try {
            AiHttpClient client = new AiHttpClient();

            AiHttpClient.ChannelModelsResult result = client.fetchChannelModelList(baseUrl(server) + "/v1", "secret-key", "openai").block();

            Assertions.assertNotNull(result);
            Assertions.assertEquals(List.of("model-a", "model-b"), result.models());
            Assertions.assertEquals(List.of("doubao-gz"), result.modelGroups().get("model-a"));
            Assertions.assertEquals(List.of("seedance-cheap"), result.modelGroups().get("model-b"));
            Assertions.assertEquals("Bearer secret-key", authorization.get());
            Assertions.assertEquals("/v1/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * Agnes格式应沿用OpenAI兼容的模型列表协议。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchAgnesModelsWithBearerAuthentication() throws IOException {
        AtomicReference<String> authorization = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{\"data\":[{\"id\":\"agnes-image-2.1-flash\"}]}",
                exchange -> authorization.set(exchange.getRequestHeaders().getFirst("Authorization")));
        try {
            List<String> models = fetchModels(new AiHttpClient(), baseUrl(server), "agnes-key", "agnes").block();

            Assertions.assertEquals(List.of("agnes-image-2.1-flash"), models);
            Assertions.assertEquals("Bearer agnes-key", authorization.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * Evolink格式应通过OpenAI兼容的模型列表接口拉取模型。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchEvolinkModelsWithBearerAuthentication() throws IOException {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{\"data\":[{\"id\":\"kling-v2.1\"}]}", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            path.set(exchange.getRequestURI().getPath());
        });
        try {
            List<String> models = fetchModels(new AiHttpClient(), baseUrl(server) + "/v1", "evolink-key", "evolink").block();

            Assertions.assertEquals(List.of("kling-v2.1"), models);
            Assertions.assertEquals("Bearer evolink-key", authorization.get());
            Assertions.assertEquals("/v1/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * Seedance格式应使用方舟模型列表接口，并过滤已下线模型但保留即将退役模型。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchSeedanceModelsAndExcludeShutdownModels() throws IOException {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200,
                "{\"data\":["
                        + "{\"id\":\"doubao-seedance-2-0-260128\"},"
                        + "{\"id\":\"doubao-seedance-2-0-fast-260128\",\"status\":\"Retiring\"},"
                        + "{\"id\":\"old-seedance-model\",\"status\":\"Shutdown\"},"
                        + "{\"id\":\"doubao-seedance-2-0-260128\"}]}",
                exchange -> {
                    authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                    path.set(exchange.getRequestURI().getPath());
                });
        try {
            List<String> models = fetchModels(new AiHttpClient(), 
                    baseUrl(server) + "/api/v3", "seedance-key", "seedance").block();

            Assertions.assertEquals(List.of("doubao-seedance-2-0-260128", "doubao-seedance-2-0-fast-260128"), models);
            Assertions.assertEquals("Bearer seedance-key", authorization.get());
            Assertions.assertEquals("/api/v3/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * MiniMax 应请求 OpenAI 兼容的模型列表，基础地址已带 /v1 时不重复拼接。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchMiniMaxModelsFromVersionedList() throws IOException {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200,
                "{\"object\":\"list\",\"data\":[{\"id\":\"MiniMax-M3\"},{\"id\":\"speech-2.8-hd\"},{\"id\":\"MiniMax-H3\"}]}",
                exchange -> {
                    authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                    path.set(exchange.getRequestURI().getPath());
                });
        try {
            List<String> models = fetchModels(new AiHttpClient(), baseUrl(server), "minimax-key", "minimax").block();
            List<String> versioned = fetchModels(new AiHttpClient(), baseUrl(server) + "/v1", "minimax-key", "minimax").block();

            Assertions.assertEquals(List.of("MiniMax-H3", "MiniMax-M3", "speech-2.8-hd"), models);
            Assertions.assertEquals(models, versioned);
            Assertions.assertEquals("Bearer minimax-key", authorization.get());
            Assertions.assertEquals("/v1/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * Gemini格式应使用Google鉴权头，并移除模型名称中的models前缀。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchGeminiModelsWithGoogleApiKey() throws IOException {
        AtomicReference<String> apiKey = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{\"models\":[{\"name\":\"models/gemini-2.5-pro\"}]}", exchange -> {
            apiKey.set(exchange.getRequestHeaders().getFirst("x-goog-api-key"));
            path.set(exchange.getRequestURI().getPath());
        });
        try {
            List<String> models = fetchModels(new AiHttpClient(), baseUrl(server), "gemini-key", "gemini").block();

            Assertions.assertEquals(List.of("gemini-2.5-pro"), models);
            Assertions.assertEquals("gemini-key", apiKey.get());
            Assertions.assertEquals("/v1beta/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * Anthropic格式应使用专用鉴权头和协议版本头。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchAnthropicModelsWithDedicatedHeaders() throws IOException {
        AtomicReference<String> apiKey = new AtomicReference<>();
        AtomicReference<String> version = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{\"data\":[{\"id\":\"claude-sonnet-4\"}]}", exchange -> {
            apiKey.set(exchange.getRequestHeaders().getFirst("x-api-key"));
            version.set(exchange.getRequestHeaders().getFirst("anthropic-version"));
            path.set(exchange.getRequestURI().getPath());
        });
        try {
            List<String> models = fetchModels(new AiHttpClient(), baseUrl(server) + "/v1", "anthropic-key", "anthropic").block();

            Assertions.assertEquals(List.of("claude-sonnet-4"), models);
            Assertions.assertEquals("anthropic-key", apiKey.get());
            Assertions.assertEquals("2023-06-01", version.get());
            Assertions.assertEquals("/v1/models", path.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * 第三方错误响应应转换为包含状态码和渠道消息的业务异常。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldExposeChannelErrorMessage() throws IOException {
        HttpServer server = startJsonServer(401, "{\"error\":{\"message\":\"密钥无效: wrong-key\"}}", exchange -> { });
        try {
            BusinessException exception = Assertions.assertThrows(BusinessException.class,
                    () -> fetchModels(new AiHttpClient(), baseUrl(server), "wrong-key", "openai").block());

            Assertions.assertTrue(exception.getMessage().contains("HTTP 401"));
            Assertions.assertTrue(exception.getMessage().contains("密钥无效"));
            Assertions.assertFalse(exception.getMessage().contains("wrong-key"));
            Assertions.assertTrue(exception.getMessage().contains("***"));
        } finally {
            server.stop(0);
        }
    }

    /**
     * 非法JSON和空模型列表都应返回明确业务异常。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldRejectInvalidOrEmptyModelResponses() throws IOException {
        HttpServer invalidServer = startJsonServer(200, "not-json", exchange -> { });
        try {
            BusinessException invalidJson = Assertions.assertThrows(BusinessException.class,
                    () -> fetchModels(new AiHttpClient(), baseUrl(invalidServer), "key", "openai").block());
            Assertions.assertTrue(invalidJson.getMessage().contains("合法JSON"));
        } finally {
            invalidServer.stop(0);
        }

        HttpServer emptyServer = startJsonServer(200, "{\"data\":[]}", exchange -> { });
        try {
            BusinessException emptyModels = Assertions.assertThrows(BusinessException.class,
                    () -> fetchModels(new AiHttpClient(), baseUrl(emptyServer), "key", "openai").block());
            Assertions.assertTrue(emptyModels.getMessage().contains("没有返回可用模型"));
        } finally {
            emptyServer.stop(0);
        }
    }

    /**
     * 模型拉取应拒绝空字段、非法地址和不支持的调用格式。
     */
    @Test
    void shouldValidateModelRefreshConfiguration() {
        AiHttpClient client = new AiHttpClient();

        Assertions.assertTrue(assertBusinessMessage(() -> fetchModels(client, "", "key", "openai").block()).contains("Base URL"));
        Assertions.assertTrue(assertBusinessMessage(() -> fetchModels(client, "https://example.com/v1", "", "openai").block()).contains("API Key"));
        Assertions.assertTrue(assertBusinessMessage(() -> fetchModels(client, "file:///tmp", "key", "openai").block()).contains("HTTP或HTTPS"));
        Assertions.assertTrue(assertBusinessMessage(() -> fetchModels(client, "https://example.com", "key", "unknown").block()).contains("不支持"));
    }

    /**
     * OpenAI兼容接口必须直接在配置的基础地址后拼接业务路径，不能主动增加版本路径。
     */
    @Test
    void shouldAppendPathToConfiguredAiBaseUrl() {
        Assertions.assertEquals("https://api.deepseek.com/chat/completions",
                AiHttpClient.buildAiUrl("https://api.deepseek.com", "/chat/completions"));
        Assertions.assertEquals("https://api.openai.com/v1/chat/completions",
                AiHttpClient.buildAiUrl("https://api.openai.com/v1/", "/chat/completions"));
    }

    /**
     * 应允许HTTP或HTTPS远程媒体地址。
     */
    @Test
    void shouldAllowHttpAndHttpsRemoteMediaUrls() {
        AiHttpClient client = new AiHttpClient();

        Assertions.assertDoesNotThrow(() -> client.validateRemoteMediaUrl("http://127.0.0.1/media.png").block());
        Assertions.assertDoesNotThrow(() -> client.validateRemoteMediaUrl("https://[::1]/media.png").block());
    }

    /**
     * 应拒绝非HTTP(S)远程媒体地址。
     */
    @Test
    void shouldRejectUnsupportedRemoteMediaProtocol() {
        AiHttpClient client = new AiHttpClient();

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> client.validateRemoteMediaUrl("file:///tmp/media.png").block());

        Assertions.assertTrue(exception.getMessage().contains("HTTP或HTTPS"));
    }

    /**
     * JSON请求必须保留显式DELETE方法，确保排队中的供应商任务能够取消。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldSendExplicitDeleteRequest() throws IOException {
        AtomicReference<String> method = new AtomicReference<>();
        HttpServer server = startJsonServer(200, "{}", exchange -> method.set(exchange.getRequestMethod()));
        try {
            AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                    "channel-1", "测试渠道", baseUrl(server), "secret-key", "openai", List.of("model-1"));

            new AiHttpClient().sendJsonRequest(channel, "DELETE", "/tasks/task-1", null).block();

            Assertions.assertEquals("DELETE", method.get());
        } finally {
            server.stop(0);
        }
    }

    /**
     * JSON请求必须拒绝未支持的HTTP方法，不能静默降级为GET。
     */
    /**
     * DashScope 原生格式应请求 /api/v1/models（无 /compatible-mode 前缀），并支持分页解析 output.models[].model。
     *
     * @throws IOException 本地测试服务创建失败时抛出
     */
    @Test
    void shouldFetchDashScopeNativeModelsWithPagination() throws IOException {
        java.util.List<String> requestedPaths = new java.util.ArrayList<>();
        java.util.List<String> requestedQueries = new java.util.ArrayList<>();
        AtomicReference<String> authorization = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            requestedPaths.add(exchange.getRequestURI().getPath());
            requestedQueries.add(exchange.getRequestURI().getQuery());
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            String query = exchange.getRequestURI().getQuery() == null ? "" : exchange.getRequestURI().getQuery();
            String responseBody;
            if (query.contains("page_no=1")) {
                StringBuilder firstPageModels = new StringBuilder();
                for (int index = 0; index < 100; index++) {
                    if (index > 0) firstPageModels.append(",");
                    firstPageModels.append("{\"model\":\"").append(index == 0 ? "wan3.0-t2v" : "qwen-model-" + index).append("\"}");
                }
                responseBody = "{\"request_id\":\"req-1\",\"output\":{\"total\":101,\"page_no\":1,\"page_size\":100,\"models\":[" + firstPageModels + "]}}";
            } else {
                responseBody = "{\"request_id\":\"req-2\",\"output\":{\"total\":101,\"page_no\":2,\"page_size\":100,\"models\":[{\"model\":\"qwen-plus\"},{\"model\":\"wan3.0-t2v\"}]}}";
            }
            byte[] body = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            List<String> models = fetchModels(new AiHttpClient(), baseUrl(server) + "/api/v1", "ds-secret", "dashscope").block();

            Assertions.assertNotNull(models);
            Assertions.assertEquals(101, models.size());
            Assertions.assertTrue(models.contains("wan3.0-t2v"));
            Assertions.assertTrue(models.contains("qwen-plus"));
            Assertions.assertEquals(List.of("/api/v1/models", "/api/v1/models"), requestedPaths);
            Assertions.assertEquals(List.of("page_no=1&page_size=100", "page_no=2&page_size=100"), requestedQueries);
            Assertions.assertEquals("Bearer ds-secret", authorization.get());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void shouldRejectUnsupportedJsonRequestMethod() {
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel-1", "测试渠道", "https://example.com", "secret-key", "openai", List.of("model-1"));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> new AiHttpClient().sendJsonRequest(channel, "PATCH", "/tasks/task-1", null).block());

        Assertions.assertTrue(exception.getMessage().contains("不支持HTTP方法"));
    }

    /** 验证流式读取远程媒体返回正确的元数据与完整字节，且上游非 2xx 立即抛出异常。 */
    @Test
    void shouldStreamRemoteMediaAndRejectNonSuccessStatus() throws IOException {
        byte[] payload = "streamed-video-payload".getBytes(StandardCharsets.UTF_8);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/ok.mp4", exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "video/mp4");
            exchange.sendResponseHeaders(200, payload.length);
            exchange.getResponseBody().write(payload);
            exchange.close();
        });
        server.createContext("/missing.mp4", exchange -> {
            exchange.sendResponseHeaders(404, 0);
            exchange.close();
        });
        server.createContext("/chunked.mp4", exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "video/mp4");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write(payload);
            exchange.close();
        });
        server.createContext("/bad-length.mp4", exchange -> {
            exchange.getResponseHeaders().set("Content-Type", "video/mp4");
            exchange.getResponseHeaders().set("Content-Length", "not-a-number");
            exchange.sendResponseHeaders(200, 0);
            exchange.getResponseBody().write(payload);
            exchange.close();
        });
        server.start();
        try {
            AiHttpClient client = new AiHttpClient();
            AiHttpClient.RemoteMediaStream stream = client.openRemoteMediaStream(baseUrl(server) + "/ok.mp4", "application/octet-stream").block();
            Assertions.assertNotNull(stream);
            Assertions.assertEquals("video/mp4", stream.mimeType());
            Assertions.assertEquals((long) payload.length, stream.contentLength());
            byte[] received = org.springframework.core.io.buffer.DataBufferUtils.join(stream.content())
                    .map(buffer -> {
                        byte[] bytes = new byte[buffer.readableByteCount()];
                        buffer.read(bytes);
                        org.springframework.core.io.buffer.DataBufferUtils.release(buffer);
                        return bytes;
                    })
                    .block();
            Assertions.assertArrayEquals(payload, received);

            AiHttpClient.RemoteMediaStream chunked = client.openRemoteMediaStream(baseUrl(server) + "/chunked.mp4", "application/octet-stream").block();
            Assertions.assertNotNull(chunked);
            Assertions.assertNull(chunked.contentLength());
            Assertions.assertDoesNotThrow(() -> {
                chunked.closeIfUnconsumed().run();
                chunked.closeIfUnconsumed().run();
            });

            // JDK HttpClient 在解析响应阶段即拒绝非数字 Content-Length，确认异常能正常传播而不挂起。
            Assertions.assertThrows(IllegalArgumentException.class,
                    () -> client.openRemoteMediaStream(baseUrl(server) + "/bad-length.mp4", "application/octet-stream").block());

            Assertions.assertThrows(RuntimeException.class,
                    () -> client.openRemoteMediaStream(baseUrl(server) + "/missing.mp4", "video/mp4").block());
        } finally {
            server.stop(0);
        }
    }

    /**
     * 创建返回固定JSON的本地HTTP测试服务。
     *
     * @param statusCode int HTTP响应状态码
     * @param responseBody String HTTP响应内容
     * @param requestObserver RequestObserver 请求观察器
     * @return HttpServer 已启动的本地HTTP服务
     * @throws IOException 本地服务创建失败时抛出
     */
    private HttpServer startJsonServer(int statusCode, String responseBody, RequestObserver requestObserver) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            requestObserver.accept(exchange);
            byte[] body = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
            exchange.sendResponseHeaders(statusCode, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        return server;
    }

    /**
     * 获取本地HTTP测试服务的基础地址。
     *
     * @param server HttpServer 本地HTTP服务
     * @return String 基础地址
     */
    private String baseUrl(HttpServer server) {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    /**
     * 断言回调抛出业务异常并返回错误消息。
     *
     * @param executable ExecutableCallback 待执行回调
     * @return String 业务异常消息
     */
    private String assertBusinessMessage(ExecutableCallback executable) {
        return Assertions.assertThrows(BusinessException.class, executable::execute).getMessage();
    }

    /** 本地HTTP请求观察器。 */
    @FunctionalInterface
    private interface RequestObserver {

        /**
         * 观察收到的HTTP请求。
         *
         * @param exchange HttpExchange HTTP交换对象
         */
        void accept(HttpExchange exchange);
    }

    /** 可抛异常的测试回调。 */
    @FunctionalInterface
    private interface ExecutableCallback {

        /**
         * 执行测试回调。
         */
        void execute();
    }
}
