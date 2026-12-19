package com.novanovastudio.ai.provider;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.ai.AiMediaSupport;
import com.novanovastudio.ai.AiTaskExecutionContext;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.GeneratedBinary;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import com.novanovastudio.service.PersistenceService;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.Model;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Flux;

/**
 * 自定义模型图片结果解析与存储测试。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-20 16:00
 */
class CustomProviderAdapterTest {

    /** 第三方接口客户端。 */
    private AiHttpClient aiHttpClient;

    /** 媒体持久化服务。 */
    private PersistenceService persistenceService;

    /** 用于确认已配置的图片结果不会交给文本模型处理。 */
    private AgentScopeModelFactory modelFactory;

    /** 待测试的自定义模型适配器。 */
    private CustomProviderAdapter adapter;

    /**
     * 使用真实媒体解析流程初始化适配器，仅模拟外部接口与持久化。
     *
     * @return void 无返回值
     */
    @BeforeEach
    void setUp() {
        aiHttpClient = mock(AiHttpClient.class);
        persistenceService = mock(PersistenceService.class);
        modelFactory = mock(AgentScopeModelFactory.class);
        NovanovaProperties properties = new NovanovaProperties();
        adapter = new CustomProviderAdapter(aiHttpClient, new AiMediaSupport(aiHttpClient, persistenceService, properties), properties);
        ReflectionTestUtils.setField(adapter, "agentScopeModelFactory", modelFactory);
    }

    /**
     * 结果路径中的纯Base64应按实际图片格式转存，支持统一响应包装。
     *
     * @param format String 图片格式
     * @param wrapped boolean 是否包装code/data响应
     * @return void 无返回值
     * @throws IOException 测试图片编码失败时抛出
     */
    @ParameterizedTest
    @CsvSource({"png,false", "jpeg,false", "png,true", "jpeg,true"})
    void shouldStoreBase64ImageFromConfiguredPath(String format, boolean wrapped) throws IOException {
        byte[] expected = imageBytes(format);
        String mimeType = "image/" + format;
        String fileName = "generated." + ("jpeg".equals(format) ? "jpg" : format);
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq(fileName), eq(mimeType),
                eq(expected), eq(null), eq(null), eq(null)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated", mimeType)));

        JSONObject result = execute(AiTaskTypes.IMAGE, Base64.getEncoder().encodeToString(expected), wrapped);

        Assertions.assertEquals("https://storage.example/generated", result.getJSONObject("item").getString("url"));
        verify(persistenceService).storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq(fileName), eq(mimeType),
                eq(expected), eq(null), eq(null), eq(null));
        verify(persistenceService, never()).registerRemoteMediaForUser(any(), any());
        verify(aiHttpClient, never()).readRemoteMediaHeaders(anyString());
        verify(aiHttpClient, never()).downloadRemoteBinary(anyString(), anyString(), any(java.time.Duration.class));
        verifyNoInteractions(modelFactory);
    }

    /**
     * 带媒体类型前缀的Base64图片应复用data URL解析并转存。
     *
     * @return void 无返回值
     * @throws IOException 测试图片编码失败时抛出
     */
    @Test
    void shouldStoreDataUrlImageFromConfiguredPath() throws IOException {
        byte[] expected = imageBytes("jpeg");
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq("generated.jpg"), eq("image/jpeg"),
                eq(expected), eq(null), eq(null), eq(null)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.jpg", "image/jpeg")));

        JSONObject result = execute(AiTaskTypes.IMAGE, "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(expected), false);

        Assertions.assertEquals("image/jpeg", result.getJSONObject("item").getString("mimeType"));
        verify(persistenceService, never()).registerRemoteMediaForUser(any(), any());
        verify(aiHttpClient, never()).downloadRemoteBinary(anyString(), anyString(), any(java.time.Duration.class));
        verifyNoInteractions(modelFactory);
    }

    /**
     * 链接图片结果应转存对象存储，同时保留原始链接。
     *
     * @return void 无返回值
     */
    @Test
    void shouldStoreLinkedImageAndKeepSourceUrl() {
        String sourceUrl = "https://provider.example/generated.jpg";
        when(aiHttpClient.downloadRemoteBinary(eq(sourceUrl), eq("image/png"), any(java.time.Duration.class)))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] {1, 2, 3}, "image/jpeg")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq("generated.jpg"), eq("image/jpeg"),
                any(byte[].class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.jpg", sourceUrl, "image/jpeg")));

        JSONObject result = execute(AiTaskTypes.IMAGE, sourceUrl, false);

        JSONObject item = result.getJSONObject("item");
        Assertions.assertEquals("https://storage.example/generated.jpg", item.getString("url"));
        Assertions.assertEquals(sourceUrl, item.getString("sourceUrl"));
        verify(persistenceService, never()).registerRemoteMediaForUser(any(), any());
        verifyNoInteractions(modelFactory);
    }

    /**
     * 链接视频结果应流式转存对象存储，同时保留原始链接。
     *
     * @return void 无返回值
     */
    @Test
    void shouldStoreLinkedVideoByStreamingAndKeepSourceUrl() {
        String sourceUrl = "https://provider.example/generated.mp4";
        when(aiHttpClient.downloadRemoteMediaToFile(eq(sourceUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(12L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), eq("generated.mp4"), eq("video/mp4"),
                any(Path.class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.mp4", sourceUrl, "video/mp4")));

        JSONObject result = execute(AiTaskTypes.VIDEO, sourceUrl, false);

        JSONObject item = result.getJSONObject("item");
        Assertions.assertEquals("https://storage.example/generated.mp4", item.getString("url"));
        Assertions.assertEquals(sourceUrl, item.getString("sourceUrl"));
        verifyNoInteractions(modelFactory);
    }

    /**
     * 已命中路径但Base64不合法时应明确失败，不能调用文本模型猜测地址。
     *
     * @return void 无返回值
     */
    @Test
    void shouldRejectInvalidBase64WithoutAgentExtraction() {
        Assertions.assertThrows(IllegalArgumentException.class, () -> execute(AiTaskTypes.IMAGE, "不是Base64图片", false));

        verifyNoInteractions(persistenceService, modelFactory);
    }

    /**
     * Base64转存失败应传播原始业务错误，不能改为登记远程地址。
     *
     * @return void 无返回值
     * @throws IOException 测试图片编码失败时抛出
     */
    @Test
    void shouldPropagateImageStorageFailure() throws IOException {
        BusinessException failure = new BusinessException(ErrorCode.BUSINESS_ERROR, "对象存储上传失败");
        when(persistenceService.storeGeneratedMediaForUser(any(), anyString(), anyString(), anyString(), any(), any(), any(), any()))
                .thenReturn(Mono.error(failure));
        String base64 = Base64.getEncoder().encodeToString(imageBytes("png"));

        Assertions.assertSame(failure, Assertions.assertThrows(BusinessException.class, () -> execute(AiTaskTypes.IMAGE, base64, false)));

        verify(persistenceService, never()).registerRemoteMediaForUser(any(), any());
        verifyNoInteractions(modelFactory);
    }

    /**
     * 自定义图片能力均应按模型开关替换size，同时保留模板写死的size。
     *
     * @param conversion boolean 是否转换为像素
     * @param editing boolean 是否为图生图
     * @param custom boolean 是否使用模型独立的尺寸映射
     */
    @ParameterizedTest
    @CsvSource({"false,false,false", "true,false,false", "false,true,false", "true,true,false",
            "false,false,true", "true,false,true", "false,true,true", "true,true,true"})
    void shouldResolveTemplateSizeWithoutChangingOriginalRatio(boolean conversion, boolean editing, boolean custom) {
        AiTaskExecutionContext context = imageContext(conversion, editing, "{\"size\":\"{{size}}\",\"resolution\":\"{{resolution}}\"}", null,
                custom ? Map.of("9:16", Map.of("2K", "1440x2560")) : null);
        stubImageResult();

        adapter.execute(context).block();

        ArgumentCaptor<JSONObject> body = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), body.capture());
        Assertions.assertEquals(conversion ? custom ? "1440x2560" : "1152x2048" : "9:16", body.getValue().getString("size"));
        Assertions.assertEquals("2K", body.getValue().getString("resolution"));
        Assertions.assertEquals("9:16", context.request().parameters().get("size"));
        verifyNoInteractions(modelFactory);
    }

    /**
     * 模板未引用size时无需查表，手写值与省略size均不受缺失映射影响。
     *
     * @param editing boolean 是否为图生图
     * @param fixedSize boolean 模板是否写死size
     */
    @ParameterizedTest
    @CsvSource({"false,false", "false,true", "true,false", "true,true"})
    void shouldSkipConversionForTemplateWithoutSizePlaceholder(boolean editing, boolean fixedSize) {
        stubImageResult();

        String template = fixedSize ? "{\"size\":\"1024x1024\"}" : "{\"prompt\":\"{{prompt}}\"}";
        adapter.execute(imageContext(true, editing, template, null, Map.of())).block();

        ArgumentCaptor<JSONObject> body = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), body.capture());
        Assertions.assertEquals(fixedSize ? "1024x1024" : null, body.getValue().getString("size"));
        verifyNoInteractions(modelFactory);
    }

    /**
     * AI构造请求应接收原始比例、分辨率和计算好的size，不自行换算。
     *
     * @param conversion boolean 是否转换为像素
     * @param expectedSize String 应传递的请求尺寸
     * @param custom boolean 是否使用模型尺寸表
     */
    @ParameterizedTest
    @CsvSource({"true,1152x2048,false", "false,9:16,false", "true,1440x2560,true"})
    void shouldDescribeCalculatedSizeToRequestAgent(boolean conversion, String expectedSize, boolean custom) {
        Model model = mock(Model.class);
        ChatResponse response = mock(ChatResponse.class);
        when(response.getContent()).thenReturn(List.of(TextBlock.builder().text("{\"size\":\"" + expectedSize + "\"}").build()));
        when(modelFactory.defaultTextModel()).thenReturn(Mono.just(model));
        when(model.stream(any(), any(), any())).thenAnswer(invocation -> {
            List<io.agentscope.core.message.Msg> messages = invocation.getArgument(0);
            String prompt = messages.getFirst().getTextContent();
            Assertions.assertTrue(prompt.contains("画幅: 9:16"));
            Assertions.assertTrue(prompt.contains("分辨率: 2K"));
            Assertions.assertTrue(prompt.contains("请求size: " + expectedSize));
            Assertions.assertTrue(prompt.contains("不要自行换算"));
            return Flux.just(response);
        });
        stubImageResult();

        adapter.execute(imageContext(conversion, false, "{}", "按参数构造size", custom ? Map.of("9:16", Map.of("2K", "1440x2560")) : null)).block();

        ArgumentCaptor<JSONObject> body = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), body.capture());
        Assertions.assertEquals(expectedSize, body.getValue().getString("size"));
    }

    /** 选择未配置的档位时应在发起供应商请求前失败。 */
    @Test
    void shouldRejectUnconfiguredSizeBeforeSendingRequest() {
        AiTaskExecutionContext context = imageContext(true, false, "{\"size\":\"{{size}}\"}", null, Map.of());
        Assertions.assertThrows(BusinessException.class, () -> adapter.execute(context).block());
        verifyNoInteractions(aiHttpClient, persistenceService, modelFactory);
    }

    /**
     * AI把模型名改写成近似标识时，服务端应回填为配置的请求模型名称。
     *
     * @return void 无返回值
     */
    @Test
    void shouldRestoreModelNameRewrittenByAgent() {
        stubVideoAgentResult("{\"model\":\"seedance-2.0-fast-to-video\",\"prompt\":\"用户提示词\",\"duration\":5}");
        stubVideoSubmitResult();

        adapter.execute(videoContext("seedance-2.0-fast-text-to-video", "{\"model\":\"{{model}}\",\"prompt\":\"{{prompt}}\"}")).block();

        ArgumentCaptor<JSONObject> body = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), body.capture());
        Assertions.assertEquals("seedance-2.0-fast-text-to-video", body.getValue().getString("model"));
    }

    /**
     * AI改写用户提示词时，服务端应回填为用户原始提示词。
     *
     * @return void 无返回值
     */
    @Test
    void shouldRestorePromptRewrittenByAgent() {
        stubVideoAgentResult("{\"model\":\"seedance-2.0-fast-text-to-video\",\"prompt\":\"被改写的提示词\"}");
        stubVideoSubmitResult();

        adapter.execute(videoContext("seedance-2.0-fast-text-to-video", "{\"model\":\"{{model}}\",\"prompt\":\"{{prompt}}\"}")).block();

        ArgumentCaptor<JSONObject> body = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), body.capture());
        Assertions.assertEquals("真实电影感，清晨窗光下的木质桌面", body.getValue().getString("prompt"));
    }

    /**
     * AI输出没有模型字段时不应擅自新增，避免引入用户未要求的字段。
     *
     * @return void 无返回值
     */
    @Test
    void shouldNotAddModelFieldWhenAgentOmitsIt() {
        stubVideoAgentResult("{\"duration\":5}");
        stubVideoSubmitResult();

        adapter.execute(videoContext("seedance-2.0-fast-text-to-video", "{\"duration\":5}")).block();

        ArgumentCaptor<JSONObject> body = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), body.capture());
        Assertions.assertFalse(body.getValue().containsKey("model"));
    }

    /**
     * 构造提示词里的模型占位符应替换为真实模型名，让模型直接照抄而无需翻译。
     *
     * @return void 无返回值
     */
    @Test
    void shouldRenderModelPlaceholderInAgentPrompt() {
        Model model = mock(Model.class);
        ChatResponse response = mock(ChatResponse.class);
        when(response.getContent()).thenReturn(List.of(TextBlock.builder().text("{\"model\":\"x\"}").build()));
        when(modelFactory.defaultTextModel()).thenReturn(Mono.just(model));
        when(model.stream(any(), any(), any())).thenAnswer(invocation -> {
            List<io.agentscope.core.message.Msg> messages = invocation.getArgument(0);
            String prompt = messages.getFirst().getTextContent();
            Assertions.assertTrue(prompt.contains("\"model\": \"seedance-2.0-fast-text-to-video\""));
            Assertions.assertFalse(prompt.contains("{{model}}"));
            return Flux.just(response);
        });
        stubVideoSubmitResult();

        adapter.execute(videoContext("seedance-2.0-fast-text-to-video", "{}")).block();

        verify(modelFactory).defaultTextModel();
    }

    /** 模拟AI构造请求体返回的JSON。 */
    private void stubVideoAgentResult(String body) {
        Model model = mock(Model.class);
        ChatResponse response = mock(ChatResponse.class);
        when(response.getContent()).thenReturn(List.of(TextBlock.builder().text(body).build()));
        when(modelFactory.defaultTextModel()).thenReturn(Mono.just(model));
        when(model.stream(any(), any(), any())).thenReturn(Flux.just(response));
    }

    /** 模拟视频提交接口直接返回媒体地址，避免进入轮询。 */
    private void stubVideoSubmitResult() {
        String sourceUrl = "https://provider.example/generated.mp4";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/videos/generations"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"url\":\"" + sourceUrl + "\"}}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq(sourceUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(12L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), anyString(), anyString(),
                any(Path.class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.mp4", sourceUrl, "video/mp4")));
    }

    /**
     * 构造用于AI构造请求体验证的视频任务上下文。
     *
     * @param requestModelName String 配置的请求模型名称
     * @param template         String 请求模板
     * @return AiTaskExecutionContext 视频任务上下文
     */
    private AiTaskExecutionContext videoContext(String requestModelName, String template) {
        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-video-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        PersistenceDtos.CustomModelGroupConfig group = new PersistenceDtos.CustomModelGroupConfig(
                "/videos/generations", "POST", requestModelName, template,
                "- model固定不变=" + requestModelName + "\n{\n  \"model\": \"{{model}}\",\n  \"prompt\": \"{{prompt}}\"\n}",
                "{}", "data.url", null, null, null, null, null, null);
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                requestModelName, false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "真实电影感，清晨窗光下的木质桌面", requestModelName,
                        Map.of("resolution", "480p", "seconds", "5"), List.of(), List.of(), "videoPage", List.of(), List.of(), "text-to-video", List.of()),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("text-to-video", group), false, null);
    }

    /** 模拟已完成的图片接口及其媒体转存。 */
    private void stubImageResult() {
        String sourceUrl = "https://provider.example/generated.png";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), anyString(), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"url\":\"" + sourceUrl + "\"}}")));
        when(aiHttpClient.downloadRemoteBinary(eq(sourceUrl), eq("image/png"), any(java.time.Duration.class)))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] {1, 2, 3}, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), anyString(), anyString(),
                any(byte[].class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.png", sourceUrl, "image/png")));
    }

    /**
     * 开启异步查询的图片能力应提交拿任务ID后轮询查询接口取图。
     *
     * @return void 无返回值
     */
    @Test
    void shouldPollQueryForAsyncImageTask() {
        shortenPollingInterval();
        String sourceUrl = "https://provider.example/out.png";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/images/generations"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"task_id\":\"img-1\"}}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://provider.example/v1/images/tasks/img-1"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"status\":\"processing\"}}")))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"status\":\"succeeded\",\"url\":\"" + sourceUrl + "\"}}")));
        when(aiHttpClient.downloadRemoteBinary(eq(sourceUrl), eq("image/png"), any(java.time.Duration.class)))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] {1, 2, 3}, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), anyString(), anyString(),
                any(byte[].class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/out.png", sourceUrl, "image/png")));

        JSONObject result = adapter.execute(asyncImageContext(asyncImageGroup("/images/tasks/{{taskId}}", "data.url"))).block();

        Assertions.assertEquals("https://storage.example/out.png", result.getJSONObject("item").getString("url"));
        Assertions.assertEquals(sourceUrl, result.getJSONObject("item").getString("sourceUrl"));
        // 一次提交加两次查询：第一轮仍在处理，第二轮取到地址
        verify(aiHttpClient, org.mockito.Mockito.times(3)).sendBearerJsonUrlRequest(any(), anyString(), anyString(), any());
        verifyNoInteractions(modelFactory);
    }

    /**
     * 查询接口返回data URL时同样按图片内容转存，不要求http地址。
     *
     * @return void 无返回值
     * @throws IOException 测试图片编码失败时抛出
     */
    @Test
    void shouldStoreDataUrlReturnedByAsyncImageQuery() throws IOException {
        shortenPollingInterval();
        byte[] expected = imageBytes("jpeg");
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/images/generations"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"task_id\":\"img-1\"}}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://provider.example/v1/images/tasks/img-1"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"image\":\"data:image/jpeg;base64,"
                        + Base64.getEncoder().encodeToString(expected) + "\"}}")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq("generated.jpg"), eq("image/jpeg"),
                eq(expected), eq(null), eq(null), eq(null)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.jpg", "image/jpeg")));

        JSONObject result = adapter.execute(asyncImageContext(asyncImageGroup("/images/tasks/{{taskId}}", "data.image"))).block();

        Assertions.assertEquals("image/jpeg", result.getJSONObject("item").getString("mimeType"));
        verify(persistenceService, never()).registerRemoteMediaForUser(any(), any());
    }

    /**
     * 图片保持同步时，残留的查询字段不会触发轮询。
     *
     * @return void 无返回值
     */
    @Test
    void shouldNotPollQueryForSyncImageWithQueryFields() {
        shortenPollingInterval();
        String sourceUrl = "https://provider.example/generated.png";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/images/generations"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"url\":\"" + sourceUrl + "\"}}")));
        when(aiHttpClient.downloadRemoteBinary(eq(sourceUrl), eq("image/png"), any(java.time.Duration.class)))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] {1, 2, 3}, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), anyString(), anyString(),
                any(byte[].class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/generated.png", sourceUrl, "image/png")));
        PersistenceDtos.CustomModelGroupConfig group = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "image-model", "{}", null, null, "data.url",
                "/images/tasks/{{taskId}}", "GET", null, null, null, "data.url", null, null);

        JSONObject result = adapter.execute(asyncImageContext(group)).block();

        Assertions.assertEquals("https://storage.example/generated.png", result.getJSONObject("item").getString("url"));
        verify(aiHttpClient, org.mockito.Mockito.times(1)).sendBearerJsonUrlRequest(any(), anyString(), anyString(), any());
        verifyNoInteractions(modelFactory);
    }

    /** 构造带异步开关的图片分组配置，提交响应按结果路径取出任务ID。 */
    private PersistenceDtos.CustomModelGroupConfig asyncImageGroup(String queryPath, String queryResultPath) {
        return new PersistenceDtos.CustomModelGroupConfig("/images/generations", "POST", "image-model", "{}", null, null,
                "data.task_id", queryPath, "GET", null, null, null, queryResultPath, null, Boolean.TRUE);
    }

    /** 构造图片异步查询任务的执行上下文。 */
    private AiTaskExecutionContext asyncImageContext(PersistenceDtos.CustomModelGroupConfig group) {
        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-async-image-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.IMAGE);
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                "image-model", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "生成小猫", "image-model", Map.of(), List.of(), List.of(), "imagePage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("text-to-image", group), false, null);
    }

    /** 把轮询间隔压到1秒，避免测试等待默认的3秒。 */
    private void shortenPollingInterval() {
        NovanovaProperties properties = (NovanovaProperties) ReflectionTestUtils.getField(adapter, "properties");
        properties.replaceTimeoutSettings(properties.timeoutSettings().withAiTaskPollingIntervalSeconds(1));
    }

    /**
     * 构造用于自定义图片请求尺寸验证的执行上下文。
     *
     * @param conversion boolean 是否转换为像素
     * @param editing boolean 是否为图生图
     * @param template String 请求模板
     * @param agentPrompt String AI请求构造提示词
     * @param mappings Map<String, Map<String, String>> 模型独立的尺寸映射
     * @return AiTaskExecutionContext 图片任务上下文
     */
    private AiTaskExecutionContext imageContext(boolean conversion, boolean editing, String template, String agentPrompt,
                                               Map<String, Map<String, String>> mappings) {
        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-size-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.IMAGE);
        PersistenceDtos.CustomModelGroupConfig group = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "custom-image", template, agentPrompt,
                "{}", "data.url", null, null, null, null, null, null);
        List<AiTaskDtos.AiTaskMediaReference> references = editing ? List.of(new AiTaskDtos.AiTaskMediaReference(
                "reference", "参考图片", "image/png", null, "https://provider.example/reference.png")) : List.of();
        return new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                "custom-image", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "生成小猫", "custom-image", Map.of("size", "9:16", "resolution", "2K"), references, List.of(), "imagePage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of(editing ? "image-to-image" : "text-to-image", group), conversion, mappings);
    }

    /**
     * 构造与真实接口相同的结果路径并执行任务。
     *
     * @param taskKind String 任务类型
     * @param value String 结果路径上的媒体内容或地址
     * @param wrapped boolean 是否包装code/data响应
     * @return JSONObject 生成任务结果
     */
    private JSONObject execute(String taskKind, String value, boolean wrapped) {
        JSONObject response = JSON.parseObject("{\"task_id\":\"image:provider-task\",\"data\":[{}]}");
        response.getJSONArray("data").getJSONObject(0).put("b64_json", value);
        if (wrapped) {
            response = new JSONObject(Map.of("code", 0, "data", response));
        }
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/images/generations"), any()))
                .thenReturn(Mono.just(response));
        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-task");
        task.setUserId(1L);
        task.setTaskType(taskKind);
        PersistenceDtos.CustomModelGroupConfig group = new PersistenceDtos.CustomModelGroupConfig(
                "/images/generations", "POST", "custom-image", "{}", null,
                "{\"data\":[{\"b64_json\":\"xxxx\"}]}", "data[0].b64_json", null, null, null, null, null, null);
        AiTaskExecutionContext context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "test-key", "custom", List.of()),
                "custom-image", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(taskKind, "生成一只小猫", "custom-image", Map.of(), List.of(), List.of(), "imagePage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of(AiTaskTypes.VIDEO.equals(taskKind) ? "text-to-video" : "text-to-image", group), false, null);
        return adapter.execute(context).block();
    }

    /**
     * 创建真实的单像素图片，验证解码字节与媒体类型。
     *
     * @param format String 图片编码格式
     * @return byte[] 图片二进制内容
     * @throws IOException 图片编码失败时抛出
     */
    private byte[] imageBytes(String format) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        Assertions.assertTrue(ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), format, output));
        return output.toByteArray();
    }

    /**
     * 构造媒体持久化响应。
     *
     * @param url String 媒体访问地址
     * @param mimeType String 媒体类型
     * @return UploadedMediaResponse 媒体响应
     */
    private PersistenceDtos.UploadedMediaResponse mediaResponse(String url, String mimeType) {
        return new PersistenceDtos.UploadedMediaResponse("image:test", url, 12L, mimeType, null, null, null, null);
    }

    /**
     * 构造同时带原始链接的媒体持久化响应。
     *
     * @param url String 云存储访问地址
     * @param sourceUrl String 上游原始链接
     * @param mimeType String 媒体类型
     * @return UploadedMediaResponse 媒体响应
     */
    private PersistenceDtos.UploadedMediaResponse mediaResponse(String url, String sourceUrl, String mimeType) {
        return new PersistenceDtos.UploadedMediaResponse("media:test", url, 12L, mimeType, null, null, null, null, sourceUrl);
    }

    /**
     * 画布选择的语言应补进 MiniMax 请求的 language_boost。自动语言和已有字段不改。
     */
    @Test
    void shouldFillMiniMaxLanguageBoostFromCanvasLanguage() {
        JSONObject body = JSON.parseObject("{\"voice_setting\":{\"voice_id\":\"male-qn-qingse\",\"pitch\":0,\"vol\":1}}");
        CustomProviderAdapter.keepCanvasSpeechLanguage(body, AiTaskTypes.AUDIO, Map.of("language", "Chinese,Yue"));
        Assertions.assertEquals("Chinese,Yue", body.getString("language_boost"));
        Assertions.assertEquals("Cantonese_GentleLady", body.getJSONObject("voice_setting").getString("voice_id"));

        JSONObject japanese = JSON.parseObject("{\"text\":\"今天天气不错\",\"voice_setting\":{\"voice_id\":\"male-qn-qingse\"}}");
        CustomProviderAdapter.keepCanvasSpeechLanguage(japanese, AiTaskTypes.AUDIO, Map.of("language", "Japanese"));
        Assertions.assertEquals("Japanese", japanese.getString("language_boost"));
        Assertions.assertEquals("Japanese_KindLady", japanese.getJSONObject("voice_setting").getString("voice_id"));
        Assertions.assertTrue(SpeechLanguageSupport.shouldTranslate("Japanese", japanese.getString("text")));
        Assertions.assertFalse(SpeechLanguageSupport.shouldTranslate("Japanese", "こんにちは"));
        Assertions.assertFalse(SpeechLanguageSupport.shouldTranslate("Chinese,Yue", "今天天气不错"));

        JSONObject explicit = JSON.parseObject("{\"voice_setting\":{\"voice_id\":\"English_Graceful_Lady\"}}");
        CustomProviderAdapter.keepCanvasSpeechLanguage(explicit, AiTaskTypes.AUDIO, Map.of("language", "Japanese"));
        Assertions.assertEquals("English_Graceful_Lady", explicit.getJSONObject("voice_setting").getString("voice_id"));

        JSONObject automatic = JSON.parseObject("{\"voice_setting\":{\"voice_id\":\"male-qn-qingse\"}}");
        CustomProviderAdapter.keepCanvasSpeechLanguage(automatic, AiTaskTypes.AUDIO, Map.of("language", "auto"));
        Assertions.assertFalse(automatic.containsKey("language_boost"));

        JSONObject specified = JSON.parseObject("{\"voice_setting\":{},\"language_boost\":\"English\"}");
        CustomProviderAdapter.keepCanvasSpeechLanguage(specified, AiTaskTypes.AUDIO, Map.of("language", "Chinese,Yue"));
        Assertions.assertEquals("English", specified.getString("language_boost"));

        JSONObject otherProvider = JSON.parseObject("{\"input\":\"hello\"}");
        CustomProviderAdapter.keepCanvasSpeechLanguage(otherProvider, AiTaskTypes.AUDIO, Map.of("language", "English"));
        Assertions.assertFalse(otherProvider.containsKey("language_boost"));
    }

    /**
     * MiniMax 同步语音的 data.audio 是 hex，时长和格式在 extra_info。结果路径留空时也能取到音频。
     */
    @Test
    void shouldReadMiniMaxHexSpeechFromCustomJson() {
        String hex = "6869".repeat(40);
        JSONObject response = JSON.parseObject("""
                {"data":{"audio":"%s","status":2},"extra_info":{"audio_length":9900,"audio_format":"mp3"},"base_resp":{"status_code":0,"status_msg":"success"}}
                """.formatted(hex));

        CustomProviderAdapter.SpeechContent content = CustomProviderAdapter.readSpeechContent("", response, "wav");

        Assertions.assertEquals(80, content.data().length);
        Assertions.assertEquals((byte) 'h', content.data()[0]);
        Assertions.assertEquals("mp3", content.format());
        Assertions.assertEquals(9900, content.durationMs());
        Assertions.assertEquals("", ReflectionTestUtils.invokeMethod(CustomProviderAdapter.class, "providerErrorMessage", response));
    }

    /**
     * MiniMax base_resp 非 0 时应把 status_msg 当成错误。
     */
    @Test
    void shouldReadMiniMaxBaseResponseError() {
        JSONObject response = JSON.parseObject("{\"base_resp\":{\"status_code\":1004,\"status_msg\":\"login fail\"}}");

        Assertions.assertEquals("login fail", ReflectionTestUtils.invokeMethod(CustomProviderAdapter.class, "providerErrorMessage", response));
    }

    /**
     * 验证单视频操作按所选模式渲染模板并取回结果。
     *
     * @param mode 视频处理模式
     * @param source 请求来源
     * @param prompt 用户填写的可选提示词
     */
    @ParameterizedTest
    @CsvSource({"video-upscale,videoPage,''", "deep-motion-capture,canvas,''", "deep-motion-capture,canvas,重点捕捉手部动作"})
    void shouldRenderVideoUrlAndOptionalPromptForSingleVideo(String mode, String source, String prompt) {
        String sourceUrl = "https://provider.example/upscaled.mp4";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/videos/upscale"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"url\":\"" + sourceUrl + "\"}}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq(sourceUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(12L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), anyString(), anyString(),
                any(Path.class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/upscaled.mp4", sourceUrl, "video/mp4")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-upscale-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var upscaleGroup = new PersistenceDtos.CustomModelGroupConfig(
                "/videos/upscale", "POST", "upscale-v1",
                "{\"model\":\"{{model}}\",\"prompt\":\"{{prompt}}\",\"video_url\":\"{{videoUrl}}\",\"videos\":{{videoReferences}},\"resolution\":\"{{resolution}}\",\"seconds\":\"{{seconds}}\"}",
                null, null, "data.url", null, null, null, null, null, null,
                new com.novanovastudio.dto.VideoGenerationConstraints(2, 10, null, null, null, null, null), null);
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                "upscale-v1", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, prompt, "upscale-v1",
                        Map.of("resolution", "1080p", "seconds", "video-upscale".equals(mode) ? 6 : "6"), List.of(),
                        List.of(new AiTaskDtos.AiTaskMediaReference("v1", "input.mp4", "video/mp4", null, "https://storage.example/input.mp4")),
                        source, List.of(), List.of(), mode, List.of()),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of(mode, upscaleGroup), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://storage.example/upscaled.mp4", result.getJSONObject("item").getString("url"));
        var bodyCaptor = ArgumentCaptor.forClass(JSONObject.class);
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/videos/upscale"), bodyCaptor.capture());
        JSONObject sent = bodyCaptor.getValue();
        Assertions.assertEquals("upscale-v1", sent.getString("model"));
        Assertions.assertEquals(prompt, sent.getString("prompt"));
        Assertions.assertEquals("https://storage.example/input.mp4", sent.getString("video_url"));
        Assertions.assertEquals(List.of("https://storage.example/input.mp4"), sent.getList("videos", String.class));
        Assertions.assertEquals("1080p", sent.getString("resolution"));
        Assertions.assertEquals("6", sent.getString("seconds"));
    }

    /**
     * 验证单视频操作按所选模式渲染模板并取回结果。
     *
     * @param mode 视频处理模式
     * @param source 请求来源
     */
    @ParameterizedTest
    @CsvSource({"video-upscale,videoPage", "deep-motion-capture,canvas"})
    void shouldPollQueryForAsyncSingleVideoTask(String mode, String source) {
        shortenPollingInterval();
        String sourceUrl = "https://provider.example/upscaled-async.mp4";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/videos/upscale"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"task_id\":\"upscale-1\"}}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://provider.example/v1/videos/tasks/upscale-1"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"status\":\"processing\"}}")))
                .thenReturn(Mono.just(JSON.parseObject("{\"data\":{\"status\":\"succeeded\",\"url\":\"" + sourceUrl + "\"}}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq(sourceUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(12L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), anyString(), anyString(),
                any(Path.class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/upscaled-async.mp4", sourceUrl, "video/mp4")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-upscale-async-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var upscaleGroup = new PersistenceDtos.CustomModelGroupConfig(
                "/videos/upscale", "POST", "upscale-v1",
                "{\"model\":\"{{model}}\",\"video_url\":\"{{videoUrl}}\"}",
                null, null, "data.task_id", "/videos/tasks/{{taskId}}", "GET", null, null, null, "data.url",
                new com.novanovastudio.dto.VideoGenerationConstraints(2, 10, null, null, null, null, null), Boolean.TRUE);
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                "upscale-v1", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "", "upscale-v1",
                        Map.of("resolution", "1080p", "seconds", "5"), List.of(),
                        List.of(new AiTaskDtos.AiTaskMediaReference("v1", "input.mp4", "video/mp4", null, "https://storage.example/input.mp4")),
                        source, List.of(), List.of(), mode, List.of()),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of(mode, upscaleGroup), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://storage.example/upscaled-async.mp4", result.getJSONObject("item").getString("url"));
        verify(aiHttpClient, org.mockito.Mockito.times(3)).sendBearerJsonUrlRequest(any(), anyString(), anyString(), any());
    }

    /** 完整 http(s) 路径直连不拼接渠道 URL，相对路径正常拼接渠道 baseUrl 并替换 taskId。 */
    @Test
    void shouldResolveAbsoluteAndRelativeCustomUrls() {
        Assertions.assertEquals("https://api.ll2.cn/hd/tasks",
                CustomProviderAdapter.resolveCustomUrl("https://channel.example/v1", "https://api.ll2.cn/hd/tasks", null));
        Assertions.assertEquals("http://api.ll2.cn/hd/tasks/job-1",
                CustomProviderAdapter.resolveCustomUrl("https://channel.example/v1", "http://api.ll2.cn/hd/tasks/{{taskId}}", "job-1"));
        Assertions.assertEquals("https://channel.example/v1/hd/tasks",
                CustomProviderAdapter.resolveCustomUrl("https://channel.example/v1/", "/hd/tasks", null));
        Assertions.assertEquals("https://channel.example/v1/hd/tasks/job-1",
                CustomProviderAdapter.resolveCustomUrl("https://channel.example/v1", "/hd/tasks/{{taskId}}", "job-1"));
    }

    /** 异步自定义模型配置完整 URL 时，提交与轮询均直接使用该 URL，不再拼接渠道 URL。 */
    @Test
    void shouldUseFullUrlsWithoutChannelBaseUrlForCustomSubmitAndPoll() {
        shortenPollingInterval();
        String sourceUrl = "https://provider.example/hd-result.png";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://api.ll2.cn/hd/tasks"), any()))
                .thenReturn(Mono.just(JSONObject.of("data", JSONObject.of("task_id", "hd-job-1"))));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/hd/tasks/hd-job-1"), any()))
                .thenReturn(Mono.just(JSONObject.of("data", JSONObject.of("url", sourceUrl))));
        when(aiHttpClient.downloadRemoteBinary(eq(sourceUrl), any(), any()))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] { 1, 2, 3 }, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), anyString(), anyString(),
                any(byte[].class), isNull(), isNull(), isNull(), eq(sourceUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/hd-result.png", sourceUrl, "image/png")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-full-url-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.IMAGE);
        var group = new PersistenceDtos.CustomModelGroupConfig(
                "https://api.ll2.cn/hd/tasks", "POST", "hd-image",
                "{\"model\":\"{{model}}\",\"prompt\":\"{{prompt}}\"}",
                null, null, "data.task_id",
                "https://api.ll2.cn/hd/tasks/{{taskId}}", "GET",
                null, null, null, "data.url", null, Boolean.TRUE);
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://channel.example/v1", "key", "custom", List.of()),
                "hd-image", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "test prompt", "hd-image",
                        Map.of(), List.of(), List.of(), "imagePage", List.of(), List.of(), null, List.of()),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("text-to-image", group), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://storage.example/hd-result.png", result.getJSONObject("item").getString("url"));
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://api.ll2.cn/hd/tasks"), any());
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/hd/tasks/hd-job-1"), any());
    }

    /** 结果地址前缀仅拼接相对路径结果，不破坏完整 URL 与空值。 */
    @Test
    void shouldApplyResultUrlPrefixOnlyToRelativeResults() {
        Assertions.assertEquals("https://api.ll2.cn/v1/tasks/123/artifacts/video/content",
                CustomProviderAdapter.applyResultUrlPrefix("/v1/tasks/123/artifacts/video/content", "https://api.ll2.cn/"));
        Assertions.assertEquals("https://api.ll2.cn/v1/tasks/123",
                CustomProviderAdapter.applyResultUrlPrefix("v1/tasks/123", "https://api.ll2.cn"));
        Assertions.assertEquals("https://cdn.example/already-full.mp4",
                CustomProviderAdapter.applyResultUrlPrefix("https://cdn.example/already-full.mp4", "https://api.ll2.cn"));
        Assertions.assertEquals("/v1/tasks/123",
                CustomProviderAdapter.applyResultUrlPrefix("/v1/tasks/123", ""));
        Assertions.assertNull(CustomProviderAdapter.applyResultUrlPrefix(null, "https://api.ll2.cn"));
    }

    /** 异步视频超分提交返回 task_id 不拼接前缀，轮询返回相对路径时自动拼接前缀并结束轮询。 */
    @Test
    void shouldPrependResultUrlPrefixOnAsyncVideoUpscalePollResult() {
        shortenPollingInterval();
        String expectedDownloadUrl = "https://api.ll2.cn/v1/tasks/task_1hOF/artifacts/video/content";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://api.ll2.cn/hd/tasks"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_1hOF\",\"model\":\"auto-hd\"}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/hd/tasks/task_1hOF"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"status\":\"FINISHED\",\"url\":\"/v1/tasks/task_1hOF/artifacts/video/content\"}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq(expectedDownloadUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(12L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), anyString(), anyString(),
                any(Path.class), isNull(), isNull(), isNull(), eq(expectedDownloadUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/upscaled-prefix.mp4", expectedDownloadUrl, "video/mp4")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-upscale-prefix-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var upscaleGroup = new PersistenceDtos.CustomModelGroupConfig(
                "https://api.ll2.cn/hd/tasks", "POST", "auto-hd",
                "{\"model\":\"{{model}}\",\"video_url\":\"{{videoUrl}}\"}",
                null, null, "id", "https://api.ll2.cn/hd/tasks/{{taskId}}", "GET",
                null, null, null, "url",
                new com.novanovastudio.dto.VideoGenerationConstraints(5, 60, null, null, null, null, null),
                Boolean.TRUE, null, null, "https://api.ll2.cn");
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                "auto-hd", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "", "auto-hd",
                        Map.of("resolution", "1080p", "seconds", "5"), List.of(),
                        List.of(new AiTaskDtos.AiTaskMediaReference("v1", "input.mp4", "video/mp4", null, "https://storage.example/input.mp4")),
                        "videoPage", List.of(), List.of(), "video-upscale", List.of()),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("video-upscale", upscaleGroup), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://storage.example/upscaled-prefix.mp4", result.getJSONObject("item").getString("url"));
        verify(aiHttpClient, org.mockito.Mockito.times(2)).sendBearerJsonUrlRequest(any(), anyString(), anyString(), any());
    }

    /** 产物下载地址无鉴权返回 401 时，自动携带渠道 apiKey 重试下载并成功转存。 */
    @Test
    void shouldRetryVideoDownloadWithChannelBearerOn401() {
        shortenPollingInterval();
        String expectedDownloadUrl = "https://api.ll2.cn/v1/tasks/task_auth/artifacts/video/content";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://api.ll2.cn/hd/tasks"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_auth\",\"model\":\"auto-hd\"}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/hd/tasks/task_auth"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"status\":\"FINISHED\",\"url\":\"/v1/tasks/task_auth/artifacts/video/content\"}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq(expectedDownloadUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.error(com.novanovastudio.ai.AiErrorSupport.providerException(401, "", "download")));
        when(aiHttpClient.downloadRemoteMediaToFileWithBearer(eq(expectedDownloadUrl), eq("video/mp4"), any(Path.class), anyLong(), eq("secret-key")))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(24L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), anyString(), anyString(),
                any(Path.class), isNull(), isNull(), isNull(), eq(expectedDownloadUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/upscaled-auth.mp4", expectedDownloadUrl, "video/mp4")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-upscale-auth-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var upscaleGroup = new PersistenceDtos.CustomModelGroupConfig(
                "https://api.ll2.cn/hd/tasks", "POST", "auto-hd",
                "{\"model\":\"{{model}}\",\"video_url\":\"{{videoUrl}}\"}",
                null, null, "id", "https://api.ll2.cn/hd/tasks/{{taskId}}", "GET",
                null, null, null, "url",
                new com.novanovastudio.dto.VideoGenerationConstraints(5, 60, null, null, null, null, null),
                Boolean.TRUE, null, null, "https://api.ll2.cn");
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "secret-key", "custom", List.of()),
                "auto-hd", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "", "auto-hd",
                        Map.of("resolution", "1080p", "seconds", "5"), List.of(),
                        List.of(new AiTaskDtos.AiTaskMediaReference("v1", "input.mp4", "video/mp4", null, "https://storage.example/input.mp4")),
                        "videoPage", List.of(), List.of(), "video-upscale", List.of()),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("video-upscale", upscaleGroup), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://storage.example/upscaled-auth.mp4", result.getJSONObject("item").getString("url"));
        verify(aiHttpClient).downloadRemoteMediaToFileWithBearer(eq(expectedDownloadUrl), eq("video/mp4"), any(Path.class), anyLong(), eq("secret-key"));
    }

    /** 自定义模型应把提交请求头与查询请求头分别透传到提交和异步轮询请求中。 */
    @Test
    void shouldForwardCustomRequestAndQueryHeaders() {
        shortenPollingInterval();
        Map<String, String> submitHeaders = Map.of("X-DashScope-Async", "enable", "X-Custom-Token", "submit-secret");
        Map<String, String> queryHeaders = Map.of("X-Poll-Token", "poll-secret");
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/submit"), any(), eq(submitHeaders)))
                .thenReturn(Mono.just(JSON.parseObject("{\"task_id\":\"job-h1\"}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://provider.example/tasks/job-h1"), any(), eq(queryHeaders)))
                .thenReturn(Mono.just(JSON.parseObject("{\"url\":\"https://cdn.example/out.png\"}")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq("generated.png"), eq("image/png"),
                any(byte[].class), isNull(), isNull(), isNull(), eq("https://cdn.example/out.png")))
                .thenReturn(Mono.just(mediaResponse("https://cdn.example/out.png", "https://cdn.example/out.png", "image/png")));
        when(aiHttpClient.downloadRemoteBinary(eq("https://cdn.example/out.png"), eq("image/png"), any()))
                .thenReturn(Mono.just(new GeneratedBinary(new byte[] {1, 2, 3}, "image/png")));
        when(persistenceService.storeGeneratedMediaForUser(eq(1L), eq(AiTaskTypes.IMAGE), eq("generated.png"), eq("image/png"),
                any(byte[].class), isNull(), isNull(), isNull()))
                .thenReturn(Mono.just(mediaResponse("https://cdn.example/out.png", "https://cdn.example/out.png", "image/png")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-header-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.IMAGE);
        var group = new PersistenceDtos.CustomModelGroupConfig(
                "https://provider.example/submit", "POST", "my-model",
                "{\"prompt\":\"{{prompt}}\"}",
                null, null, "task_id", "https://provider.example/tasks/{{taskId}}", "GET",
                null, null, null, "url", null, Boolean.TRUE, null, null, null,
                submitHeaders, queryHeaders);
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "key", "custom", List.of()),
                "my-model", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "test", "my-model",
                        Map.of(), List.of(), List.of(), "imagePage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("text-to-image", group), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://cdn.example/out.png", result.getJSONArray("item") != null ? result.getJSONArray("item").getJSONObject(0).getString("url") : result.getJSONObject("item").getString("url"));
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/submit"), any(), eq(submitHeaders));
        verify(aiHttpClient).sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://provider.example/tasks/job-h1"), any(), eq(queryHeaders));
    }

    /** 轮询返回 RUNNING 且提前附带预构造 url 时，必须继续轮询直到任务完成后再下载媒体。 */
    @Test
    void shouldKeepPollingWhenRunningResponseContainsPrefilledUrl() {
        shortenPollingInterval();
        String expectedDownloadUrl = "https://api.ll2.cn/v1/tasks/task_running_1/artifacts/video/content";
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://api.ll2.cn/v1/videos"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_running_1\"}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/v1/tasks/task_running_1"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_running_1\",\"status\":\"RUNNING\",\"url\":\"/v1/tasks/task_running_1/artifacts/video/content\"}")))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_running_1\",\"status\":\"SUCCEEDED\",\"url\":\"/v1/tasks/task_running_1/artifacts/video/content\"}")));
        when(aiHttpClient.downloadRemoteMediaToFile(eq(expectedDownloadUrl), eq("video/mp4"), any(Path.class), anyLong()))
                .thenReturn(Mono.just(new AiHttpClient.RemoteMediaFile(24L, "video/mp4")));
        when(persistenceService.storeGeneratedMediaFileForUser(eq(1L), eq(AiTaskTypes.VIDEO), eq("generated.mp4"), eq("video/mp4"),
                any(Path.class), isNull(), isNull(), isNull(), eq(expectedDownloadUrl)))
                .thenReturn(Mono.just(mediaResponse("https://storage.example/final.mp4", expectedDownloadUrl, "video/mp4")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-running-url-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var group = new PersistenceDtos.CustomModelGroupConfig(
                "https://api.ll2.cn/v1/videos", "POST", "auto-hd", "{}",
                null, null, "id", "https://api.ll2.cn/v1/tasks/{{taskId}}", "GET",
                null, null, null, "url", null, Boolean.TRUE, null, null, "https://api.ll2.cn");
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://api.ll2.cn/v1", "secret-key", "custom", List.of()),
                "auto-hd", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "test", "auto-hd",
                        Map.of(), List.of(), List.of(), "videoPage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("text-to-video", group), false, null);

        JSONObject result = adapter.execute(context).block();
        Assertions.assertEquals("https://storage.example/final.mp4", result.getJSONObject("item").getString("url"));
        verify(aiHttpClient, org.mockito.Mockito.times(2))
                .sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/v1/tasks/task_running_1"), any());
        verify(aiHttpClient, org.mockito.Mockito.times(1))
                .downloadRemoteMediaToFile(eq(expectedDownloadUrl), eq("video/mp4"), any(Path.class), anyLong());
    }

    /** 轮询返回 FAILED 且附带预构造 url 时，应直接终止任务失败而不是发起媒体下载。 */
    @Test
    void shouldFailImmediatelyWhenTaskStatusIsFailedEvenWithPrefilledUrl() {
        shortenPollingInterval();
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://api.ll2.cn/v1/videos"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_failed_1\"}")));
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("GET"), eq("https://api.ll2.cn/v1/tasks/task_failed_1"), any()))
                .thenReturn(Mono.just(JSON.parseObject("{\"id\":\"task_failed_1\",\"status\":\"FAILED\",\"fail_reason\":\"内容违规\",\"url\":\"/v1/tasks/task_failed_1/artifacts/video/content\"}")));

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-failed-url-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var group = new PersistenceDtos.CustomModelGroupConfig(
                "https://api.ll2.cn/v1/videos", "POST", "auto-hd", "{}",
                null, null, "id", "https://api.ll2.cn/v1/tasks/{{taskId}}", "GET",
                null, null, null, "url", null, Boolean.TRUE, null, null, "https://api.ll2.cn");
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://api.ll2.cn/v1", "secret-key", "custom", List.of()),
                "auto-hd", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "test", "auto-hd",
                        Map.of(), List.of(), List.of(), "videoPage"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("text-to-video", group), false, null);

        com.novanovastudio.common.BusinessException error = Assertions.assertThrows(
                com.novanovastudio.common.BusinessException.class,
                () -> adapter.execute(context).block());
        Assertions.assertTrue(error.getMessage().contains("内容违规"));
        verify(aiHttpClient, never()).downloadRemoteMediaToFileWithBearer(anyString(), anyString(), any(), anyLong(), anyString());
    }

    /** 首尾帧模板使用 firstFrameUrl 与 lastFrameUrl 占位符时应正确替换为对应图片地址。 */
    @Test
    void shouldReplaceFirstAndLastFrameUrlPlaceholdersInCustomVideoTemplate() {
        String firstUrl = "https://storage.example/first.png";
        String lastUrl = "https://storage.example/last.png";
        AiTaskDtos.AiTaskMediaReference first = new AiTaskDtos.AiTaskMediaReference(
                "i1", "first.png", "image/png", null, firstUrl, "first_frame");
        AiTaskDtos.AiTaskMediaReference last = new AiTaskDtos.AiTaskMediaReference(
                "i2", "last.png", "image/png", null, lastUrl, "last_frame");
        when(aiHttpClient.sendBearerJsonUrlRequest(any(), eq("POST"), eq("https://provider.example/v1/videos"), any()))
                .thenAnswer(invocation -> {
                    JSONObject body = invocation.getArgument(3);
                    Assertions.assertEquals(firstUrl, body.getString("first_frame_url"));
                    Assertions.assertEquals(lastUrl, body.getString("last_frame_url"));
                    return Mono.error(new IllegalStateException("测试已捕获请求"));
                });

        AiGenerationTask task = new AiGenerationTask();
        task.setId("custom-flf-task");
        task.setUserId(1L);
        task.setTaskType(AiTaskTypes.VIDEO);
        var group = new PersistenceDtos.CustomModelGroupConfig(
                "https://provider.example/v1/videos", "POST", "my-flf-model",
                "{\"model\":\"{{model}}\",\"prompt\":\"{{prompt}}\",\"first_frame_url\":\"{{firstFrameUrl}}\",\"last_frame_url\":\"{{lastFrameUrl}}\"}",
                null, null, null, null, null,
                null, null, null, "url", null, Boolean.FALSE, null, null, null);
        var context = new AiTaskExecutionContext(task,
                new AiTaskDtos.AiChannelConfig("custom-channel", "自定义渠道", "https://provider.example/v1", "secret-key", "custom", List.of()),
                "my-flf-model", false, "", new JSONObject(),
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "首尾帧转场", "my-flf-model",
                        Map.of("seconds", "5", "resolution", "720p"),
                        List.of(first, last), List.of(), "videoPage", null, null, "first-last-frame-to-video"),
                () -> Mono.just(false), progress -> Mono.empty(), delta -> Mono.empty(), true,
                Map.of("first-last-frame-to-video", group), false, null);

        IllegalStateException caught = Assertions.assertThrows(IllegalStateException.class, () -> adapter.execute(context).block());
        Assertions.assertEquals("测试已捕获请求", caught.getMessage());
    }
}
