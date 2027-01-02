package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.agent.AgentTaskOrchestrator;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiProviderAdapterRegistry;
import com.novanovastudio.ai.AiErrorDetails;
import com.novanovastudio.ai.AiProviderException;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.VideoGenerationMode;
import com.novanovastudio.ai.provider.CustomProviderAdapter;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.dto.VideoGenerationConstraints;
import com.novanovastudio.entity.AiGenerationTask;
import com.novanovastudio.logging.HttpLoggingWebFilter;
import com.novanovastudio.logging.MappedDiagnosticContext;
import com.novanovastudio.logging.MappedDiagnosticContextConfiguration;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.AiTaskEventPublisher;
import com.novanovastudio.task.AiTaskQueue;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.mockito.Mock;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.scheduler.Schedulers;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * AI任务服务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-10 00:00
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class AiTaskServiceTest {

    /** AI任务仓储 */
    @Mock
    private AiTaskRepository repository;

    /** 当前用户提供器 */
    @Mock
    private CurrentUserProvider currentUserProvider;

    /** 服务配置 */
    @Mock
    private NovanovaProperties properties;

    /** 业务持久化服务 */
    @Mock
    private PersistenceService persistenceService;

    @Mock
    private ChannelModelConfigService channelModelConfigService;

    /** 媒体读地址签发 */
    @Mock
    private MediaAccessService mediaAccessService;

    /** 任务事件发布器 */
    @Mock
    private AiTaskEventPublisher eventPublisher;

    /** AI任务队列 */
    @Mock
    private AiTaskQueue taskQueue;

    /** 模型任务执行调度器 */
    @Mock
    private ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /** Agent任务编排器 */
    @Mock
    private AgentTaskOrchestrator orchestrator;

    /** 渠道适配器注册表 */
    @Mock
    private AiProviderAdapterRegistry adapterRegistry;

    /** 自定义模型供应商适配器 */
    @Mock
    private CustomProviderAdapter customProviderAdapter;

    /** 图片供应商适配器 */
    private AiProviderAdapter providerAdapter;

    /** 积分服务 */
    @Mock
    private CreditService creditService;

    /** 响应式事务操作器 */
    @Mock
    private TransactionalOperator transactionalOperator;

    /** 待测试服务 */
    private AiTaskService service;

    /** 响应式操作实际执行顺序 */
    private List<String> executionOrder;

    /**
     * 初始化测试依赖和响应式执行记录。
     */
    @BeforeEach
    void setUp() {
        executionOrder = new ArrayList<>();
        when(persistenceService.requireTaskStorageEligible(org.mockito.ArgumentMatchers.anyLong())).thenReturn(Mono.empty());
        service = new AiTaskService(com.novanovastudio.TeamTestSupport.taskScope(), repository, currentUserProvider, properties, persistenceService, channelModelConfigService, null, mediaAccessService, eventPublisher, taskQueue, modelTaskExecutionDispatcher, orchestrator, adapterRegistry, customProviderAdapter, creditService, transactionalOperator);
        org.mockito.Mockito.lenient().when(mediaAccessService.signJson(any(), any())).thenAnswer(invocation -> Mono.just(invocation.getArgument(0)));

        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel-1", "图片渠道", "https://example.com", "key", "openai", List.of("model-1"));
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(7L));
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(channel)));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(
                new PersistenceDtos.ModelConfig("model-config-1", "channel-1", "model-1", AiTaskTypes.IMAGE, List.of(), true, 0, java.math.BigDecimal.valueOf(0), true, "high"),
                new PersistenceDtos.ModelConfig("model-config-2", "channel-1", "model-1", AiTaskTypes.VIDEO,
                        List.of(VideoGenerationMode.TEXT_TO_VIDEO, VideoGenerationMode.IMAGE_TO_VIDEO, VideoGenerationMode.REFERENCE_TO_VIDEO), true, 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 1,
                        new com.alibaba.fastjson2.JSONObject(), new VideoBillingConfiguration("generation", 3, null,
                        Map.of(VideoGenerationMode.TEXT_TO_VIDEO, Map.of("720p", java.math.BigDecimal.valueOf(6)),
                                VideoGenerationMode.IMAGE_TO_VIDEO, Map.of("720p", java.math.BigDecimal.valueOf(8)),
                                VideoGenerationMode.REFERENCE_TO_VIDEO, Map.of("720p", java.math.BigDecimal.valueOf(10)))), null, null, false, null),
                new PersistenceDtos.ModelConfig("model-config-3", "channel-1", "model-1", AiTaskTypes.TEXT, List.of(), true, 0, java.math.BigDecimal.valueOf(0), true, "high")
        )));
        providerAdapter = mock(AiProviderAdapter.class);
        when(adapterRegistry.resolve(any(AiTaskDtos.AiChannelConfig.class), eq(AiTaskTypes.IMAGE)))
                .thenReturn(providerAdapter);
        when(adapterRegistry.resolve(any(AiTaskDtos.AiChannelConfig.class), eq(AiTaskTypes.VIDEO)))
                .thenReturn(providerAdapter);
        when(adapterRegistry.resolve(any(AiTaskDtos.AiChannelConfig.class), eq(AiTaskTypes.TEXT)))
                .thenReturn(providerAdapter);
        when(repository.createTask(any(AiGenerationTask.class))).thenReturn(Mono.defer(() -> {
            executionOrder.add("create");
            return Mono.empty();
        }));
        when(creditService.chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class))).thenReturn(Mono.empty());
        org.mockito.Mockito.lenient().when(creditService.refundTask(anyLong(), anyString(), anyString())).thenReturn(Mono.empty());
        when(transactionalOperator.transactional(org.mockito.ArgumentMatchers.<Mono<Object>>any())).thenAnswer(invocation -> invocation.getArgument(0));
        org.mockito.Mockito.lenient().when(repository.updateTaskIfNotTerminal(anyString(), any(), org.mockito.ArgumentMatchers.nullable(String.class))).thenReturn(Mono.just(true));
        when(repository.getTask(eq(7L), anyString())).thenAnswer(invocation -> Mono.defer(() -> {
            executionOrder.add("read");
            return Mono.just(task(invocation.getArgument(1)));
        }));
        org.mockito.Mockito.lenient().when(eventPublisher.publish(anyLong(), any(AiTaskDtos.AiTaskEvent.class))).thenReturn(Mono.defer(() -> {
            executionOrder.add("publish");
            return Mono.empty();
        }));
        org.mockito.Mockito.lenient().when(taskQueue.enqueue(anyString())).thenReturn(Mono.defer(() -> {
            executionOrder.add("enqueue");
            return Mono.empty();
        }));
        org.mockito.Mockito.lenient().when(modelTaskExecutionDispatcher.enqueue(anyString(), anyString())).thenReturn(Mono.defer(() -> {
            executionOrder.add("modelEnqueue");
            return Mono.empty();
        }));
    }

    /**
     * 图片任务入库并读取响应后，应先完成入队前处理，再发布事件和写入模型队列。
     */
    @Test
    void shouldRunBeforeEnqueueAfterTaskResponseAndBeforePublishAndEnqueue() {
        AiTaskDtos.AiGenerationTaskResponse response = service.createTask(request(), taskResponse -> Mono.fromRunnable(() -> {
            executionOrder.add("beforeEnqueue");
            Assertions.assertNotNull(taskResponse.id());
            Assertions.assertFalse(taskResponse.id().isBlank());
        })).block();

        Assertions.assertNotNull(response);
        Assertions.assertEquals(List.of("create", "read", "beforeEnqueue", "publish", "modelEnqueue"), executionOrder);
        verify(modelTaskExecutionDispatcher).enqueue(eq("model-config-1"), anyString());
    }

    /** 视频任务应按对应模型配置进入模型队列。 */
    @Test
    void shouldEnqueueVideoTaskToModelQueue() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "生成视频", "channel-1::model-1", java.util.Map.of("seconds", 5, "resolution", "720p"), List.of(), List.of(), AiTaskSources.VIDEO_PAGE);

        AiTaskDtos.AiGenerationTaskResponse response = service.createTask(request).block();

        Assertions.assertNotNull(response);
        Assertions.assertTrue(executionOrder.contains("modelEnqueue"));
        verify(modelTaskExecutionDispatcher).enqueue(eq("model-config-2"), anyString());
    }

    /**
     * 文本任务应继续使用全局AI任务队列。
     */
    @Test
    void shouldEnqueueTextTaskToGlobalQueue() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.TEXT, "生成文本", "channel-1::model-1", java.util.Map.of(), List.of(), List.of(), null);

        AiTaskDtos.AiGenerationTaskResponse response = service.createTask(request).block();

        Assertions.assertNotNull(response);
        Assertions.assertTrue(executionOrder.contains("enqueue"));
        Assertions.assertFalse(executionOrder.contains("modelEnqueue"));
    }

    /**
     * 入队前处理失败时，应保留已创建任务行但不得发布事件或写入队列。
     */
    @Test
    void shouldNotPublishOrEnqueueWhenBeforeEnqueueFails() {
        IllegalStateException exception = Assertions.assertThrows(IllegalStateException.class,
                () -> service.createTask(request(), taskResponse -> Mono.defer(() -> {
                    executionOrder.add("beforeEnqueue");
                    return Mono.error(new IllegalStateException("pending保存失败"));
                })).block());

        Assertions.assertEquals("pending保存失败", exception.getMessage());
        Assertions.assertEquals(List.of("create", "read", "beforeEnqueue"), executionOrder);
    }

    /** 请求结束后独立执行任务，供应商调用与失败退款应恢复原链路，不能串入调度请求。 */
    @Test
    void shouldRestoreRequestTraceForQueuedProviderFailure() {
        var configuration = new MappedDiagnosticContextConfiguration();
        configuration.registerReactorHook();
        try {
            var exchange = MockServerWebExchange.from(MockServerHttpRequest.post("/api/v1/ai/task/createTask")
                    .header("X-Request-Id", "original-request").build());
            new HttpLoggingWebFilter().filter(exchange, ignored -> service.createTask(request()).then()).block();
            var captured = ArgumentCaptor.forClass(AiGenerationTask.class);
            verify(repository).createTask(captured.capture());
            AiGenerationTask queued = captured.getValue();
            String traceId = exchange.getResponse().getHeaders().getFirst("X-Trace-Id");
            Assertions.assertEquals(traceId, queued.getTraceId());
            Assertions.assertEquals("original-request", queued.getOriginRequestId());

            String taskId = queued.getId();
            when(repository.getTaskById(taskId)).thenReturn(Mono.just(queued));
            when(repository.markTaskRunningIfExecutable(taskId)).thenReturn(Mono.just(true));
            when(eventPublisher.isCancelRequested(taskId)).thenReturn(Mono.just(false).publishOn(Schedulers.parallel()));
            var observed = new java.util.concurrent.CopyOnWriteArrayList<Map<String, String>>();
            when(providerAdapter.execute(any())).thenReturn(Mono.<JSONObject>fromCallable(() -> {
                observed.add(MappedDiagnosticContext.currentValues());
                throw new IllegalStateException("模拟上游失败");
            }).subscribeOn(Schedulers.boundedElastic()));
            when(creditService.refundTask(7L, taskId, AiTaskTypes.IMAGE)).thenReturn(Mono.fromRunnable(
                    () -> observed.add(MappedDiagnosticContext.currentValues())));

            service.executeQueuedTask(taskId)
                    .contextWrite(context -> MappedDiagnosticContext.putAll(context, Map.of(
                            "requestId", "other-request", "traceId", "other-trace", "userId", "100")))
                    .block();

            Assertions.assertEquals(2, observed.size());
            for (var values : observed) {
                Assertions.assertEquals(traceId, values.get("traceId"));
                Assertions.assertEquals("original-request", values.get("originRequestId"));
                Assertions.assertEquals(taskId, values.get("taskId"));
                Assertions.assertEquals("7", values.get("userId"));
                Assertions.assertNull(values.get("requestId"));
            }
            Assertions.assertNull(MappedDiagnosticContext.currentValues().get("traceId"));
        } finally {
            configuration.removeReactorHook();
        }
    }

    /**
     * 供应商结构化失败进入任务终态时必须退回该任务积分。
     */
    @Test
    void shouldRefundCreditsWhenProviderTaskFails() {
        when(repository.getTaskById("task-1")).thenReturn(Mono.just(task("task-1")));
        when(repository.markTaskRunningIfExecutable("task-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-1")).thenReturn(Mono.just(false));
        when(providerAdapter.execute(any())).thenReturn(Mono.error(new AiProviderException(
                new AiErrorDetails("provider", "prompt_policy_violation", "submission", 400,
                        "content_policy_violation", "invalid_request_error", "prompt", "提示词不符合内容策略",
                        false, true))));

        service.executeQueuedTask("task-1").block();

        verify(creditService).refundTask(7L, "task-1", AiTaskTypes.IMAGE);
    }

    /** 图片任务执行时应读取绑定模型的开关，不能修改持久化的原始比例。 */
    @Test
    void shouldPassImageSizeConversionToBoundModelExecution() {
        PersistenceDtos.ModelConfig enabled = new PersistenceDtos.ModelConfig(
                "model-config-1", "channel-1", "model-1", AiTaskTypes.IMAGE, List.of(), true, 0, java.math.BigDecimal.ZERO,
                false, "high", "generation", 1, new JSONObject(), null, null, null, false, null, 0L, true,
                Map.of("9:16", Map.of("2K", "1440x2560")));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(enabled)));
        AiGenerationTask queuedTask = task("task-1");
        queuedTask.setRequestData(JSON.toJSONString(new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "图片", "model-1",
                Map.of("size", "9:16", "resolution", "2K"), List.of(), List.of(), AiTaskSources.IMAGE_PAGE)));
        when(repository.getTaskById("task-1")).thenReturn(Mono.just(queuedTask));
        when(repository.markTaskRunningIfExecutable("task-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-1")).thenReturn(Mono.just(false));
        when(providerAdapter.execute(any())).thenAnswer(invocation -> {
            com.novanovastudio.ai.AiTaskExecutionContext context = invocation.getArgument(0);
            Assertions.assertTrue(context.convertImageSizeToPixels());
            Assertions.assertEquals("1440x2560", context.imageSizeMappings().get("9:16").get("2K"));
            Assertions.assertEquals("9:16", context.request().parameters().get("size"));
            return Mono.just(new JSONObject());
        });

        service.executeQueuedTask("task-1").block();

        verify(providerAdapter).execute(any());
        Assertions.assertEquals("9:16", JSON.parseObject(queuedTask.getRequestData()).getJSONObject("parameters").getString("size"));
    }

    /** 已持久化模型配置缺失时，图片任务不得按同名模型改投。 */
    @Test
    void shouldFailAndRefundWhenQueuedModelConfigIsMissing() {
        AiGenerationTask queuedTask = task("task-1");
        queuedTask.setModelConfigId("deleted-model-config");
        when(repository.getTaskById("task-1")).thenReturn(Mono.just(queuedTask));
        when(repository.markTaskRunningIfExecutable("task-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-1")).thenReturn(Mono.just(false));

        service.executeQueuedTask("task-1").block();

        verify(creditService).refundTask(7L, "task-1", AiTaskTypes.IMAGE);
        verify(providerAdapter, never()).execute(any());
    }

    /**
     * 分镜来源不能创建文本任务。
     */
    @Test
    void shouldRejectStoryboardSourceForTextTask() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.TEXT, "文本任务", "channel-1::model-1", java.util.Map.of(), List.of(), List.of(), AiTaskSources.STORYBOARD);

        Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());
    }

    /**
     * 分镜来源应允许创建视频任务。
     */
    @Test
    void shouldAllowStoryboardSourceForVideoTask() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "生成分镜视频", "channel-1::model-1", java.util.Map.of("seconds", 5, "resolution", "720p"), List.of(), List.of(), AiTaskSources.STORYBOARD);

        AiTaskDtos.AiGenerationTaskResponse response = service.createTask(request).block();

        Assertions.assertNotNull(response);
    }

    /**
     * 漫剧创作来源应允许创建视频任务。
     */
    @Test
    void shouldAllowComicDramaSourceForVideoTask() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "生成漫剧视频", "channel-1::model-1", java.util.Map.of("seconds", 5, "resolution", "720p"), List.of(), List.of(), AiTaskSources.COMIC_DRAMA);

        AiTaskDtos.AiGenerationTaskResponse response = service.createTask(request).block();

        Assertions.assertNotNull(response);
    }

    /**
     * 非图片媒体不能通过图片参考列表进入视频任务，失败时不得创建任务或扣积分。
     */
    @Test
    void shouldRejectNonImageMimeTypeBeforeCreatingVideoTask() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "生成视频", "channel-1::model-1", Map.of("seconds", 5, "resolution", "720p"),
                List.of(new AiTaskDtos.AiTaskMediaReference("reference-1", "说明文件", "application/pdf", "files/reference-1", "https://example.com/reference-1")),
                List.of(), AiTaskSources.VIDEO_PAGE, null, null, VideoGenerationMode.IMAGE_TO_VIDEO);

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());

        Assertions.assertTrue(exception.getMessage().contains("图片参考列表只能包含图片素材"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
        verify(modelTaskExecutionDispatcher, never()).enqueue(anyString(), anyString());
    }

    /** storageKey 查询不到媒体时，视频任务不得创建、扣费或入队。 */
    @Test
    void shouldRejectMissingVideoReferenceStorageKeyBeforeSideEffects() {
        when(persistenceService.getMediaInfoForUser(7L, "image:missing")).thenReturn(Mono.empty());
        AiTaskDtos.CreateAiTaskRequest request = videoRequest(VideoGenerationMode.IMAGE_TO_VIDEO,
                List.of(new AiTaskDtos.AiTaskMediaReference("missing", "图片", "image/png", " image:missing ", "https://example.com/missing.png")), List.of());

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());

        Assertions.assertTrue(exception.getMessage().contains("不存在或不属于当前用户"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
        verify(modelTaskExecutionDispatcher, never()).enqueue(anyString(), anyString());
    }

    /** 媒体查询抛出资源不存在时，仍需统一返回素材归属错误且不产生副作用。 */
    @Test
    void shouldRejectVideoReferenceOwnedByAnotherUserBeforeSideEffects() {
        when(persistenceService.getMediaInfoForUser(7L, "image:other"))
                .thenReturn(Mono.error(new BusinessException(com.novanovastudio.common.ErrorCode.RESOURCE_NOT_FOUND, "媒体不存在")));
        AiTaskDtos.CreateAiTaskRequest request = videoRequest(VideoGenerationMode.IMAGE_TO_VIDEO,
                List.of(new AiTaskDtos.AiTaskMediaReference("other", "图片", "image/png", "image:other", "https://example.com/other.png")), List.of());

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());

        Assertions.assertTrue(exception.getMessage().contains("不存在或不属于当前用户"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
        verify(modelTaskExecutionDispatcher, never()).enqueue(anyString(), anyString());
    }

    /** 数据库媒体类型与请求声明不一致时，视频任务必须失败。 */
    @Test
    void shouldRejectVideoReferenceWhenStoredMimeTypeDoesNotMatchDeclaration() {
        when(persistenceService.getMediaInfoForUser(7L, "image:stored"))
                .thenReturn(Mono.just(uploadedMedia("image:stored", "https://example.com/stored.png", "video/mp4")));
        AiTaskDtos.CreateAiTaskRequest request = videoRequest(VideoGenerationMode.IMAGE_TO_VIDEO,
                List.of(new AiTaskDtos.AiTaskMediaReference("stored", "图片", "image/png", "image:stored", "https://example.com/stored.png")), List.of());

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());

        Assertions.assertTrue(exception.getMessage().contains("素材类型与声明不一致"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
        verify(modelTaskExecutionDispatcher, never()).enqueue(anyString(), anyString());
    }

    /** 参考素材没有地址或地址协议非法时，视频任务必须失败。 */
    @Test
    void shouldRejectVideoReferenceWithoutAccessibleHttpUrl() {
        when(persistenceService.getMediaInfoForUser(7L, "image:no-url"))
                .thenReturn(Mono.just(uploadedMedia("image:no-url", "javascript:alert(1)", "image/png")));
        AiTaskDtos.CreateAiTaskRequest request = videoRequest(VideoGenerationMode.IMAGE_TO_VIDEO,
                List.of(new AiTaskDtos.AiTaskMediaReference("no-url", "图片", "image/png", "image:no-url", "https://example.com/no-url.png")), List.of());

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());

        Assertions.assertTrue(exception.getMessage().contains("没有可访问的http或https地址"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
        verify(modelTaskExecutionDispatcher, never()).enqueue(anyString(), anyString());
    }

    /** 构造带图片或视频参考的视频请求。 */
    private AiTaskDtos.CreateAiTaskRequest videoRequest(String mode,
                                                        List<AiTaskDtos.AiTaskMediaReference> references,
                                                        List<AiTaskDtos.AiTaskMediaReference> videoReferences) {
        return new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "生成视频", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "720p"), references, videoReferences,
                AiTaskSources.VIDEO_PAGE, null, null, mode);
    }

    /** 构造素材查询响应。 */
    private PersistenceDtos.UploadedMediaResponse uploadedMedia(String storageKey, String url, String mimeType) {
        return new PersistenceDtos.UploadedMediaResponse(storageKey, url, 12L, mimeType, null, null, null, null);
    }

    /**
     * 构建图片生成任务请求。
     *
     * @return CreateAiTaskRequest 图片任务请求
     */
    private AiTaskDtos.CreateAiTaskRequest request() {
        return new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.IMAGE, "生成图片", "channel-1::model-1",
                java.util.Map.of("size", "1:1"), List.of(), List.of(), AiTaskSources.IMAGE_PAGE);
    }

    /**
     * 构建仓储查询返回的任务实体。
     *
     * @param taskId String 任务ID
     * @return AiGenerationTask 任务实体
     */
    private AiGenerationTask task(String taskId) {
        AiGenerationTask task = new AiGenerationTask();
        task.setId(taskId);
        task.setUserId(7L);
        task.setTaskType(AiTaskTypes.IMAGE);
        task.setModel("model-1");
        task.setProvider("图片渠道");
        task.setModelConfigId("model-config-1");
        task.setStatus("pending");
        task.setProgress(0);
        task.setRequestData("{}");
        task.setResultData("{}");
        return task;
    }
    /** 未开启能力时应在创建任务和扣费前拒绝音频。 */
    @Test
    void shouldRejectAudioWithoutCapabilityBeforeCharging() {
        BusinessException error = Assertions.assertThrows(BusinessException.class, () -> service.createTask(audioRequest()).block());
        Assertions.assertTrue(error.getMessage().contains("未开启音频输入"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
    }

    /** 音频输入是否可用由模型配置能力决定，不依据适配器预置标记拒绝。 */
    @Test
    void shouldUseConfiguredCapabilityInsteadOfAdapterWhitelist() {
        configureAudioModel("openai");
        when(persistenceService.getMediaInfoForUser(7L, "audio:reference")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("audio:reference", "https://example.com/audio.mp3", 100L, "audio/mpeg", null, null, 5000, null)));
        Assertions.assertDoesNotThrow(() -> service.createTask(audioRequest()).block());
        verify(repository).createTask(any(AiGenerationTask.class));
        verify(creditService).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
    }

    /** 非当前用户的音频不能提交给渠道，也不会扣费。 */
    @Test
    void shouldRejectUnownedAudioBeforeCharging() {
        configureAudioModel("minimax");
        when(persistenceService.getMediaInfoForUser(7L, "audio:reference")).thenReturn(Mono.empty());
        BusinessException error = Assertions.assertThrows(BusinessException.class, () -> service.createTask(audioRequest()).block());
        Assertions.assertTrue(error.getMessage().contains("不属于当前用户"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
        verify(creditService, never()).chargeTask(anyLong(), anyString(), org.mockito.ArgumentMatchers.any(java.math.BigDecimal.class), anyString(), org.mockito.ArgumentMatchers.nullable(String.class));
    }

    /** Evolink 必须在音频以外提供视觉参考。 */
    @Test
    void shouldRejectEvolinkAudioWithoutVisualReference() {
        configureAudioModel("evolink");
        BusinessException error = Assertions.assertThrows(BusinessException.class, () -> service.createTask(audioRequest()).block());
        Assertions.assertTrue(error.getMessage().contains("同时提供图片或视频"));
        verify(repository, never()).createTask(any(AiGenerationTask.class));
    }

    /** 自定义 Evolink 接口仅按已配置的全能参考限制校验音频素材。 */
    @Test
    void shouldAllowCustomEvolinkAudioOnlyWhenConfigured() {
        configureAudioModel("evolink");
        var constraints = new VideoGenerationConstraints(2, 10, 0, 0, List.of("16:9"), 0, 1);
        var group = new PersistenceDtos.CustomModelGroupConfig("/video", "POST", "video", "{}", null, null,
                "url", null, null, null, null, null, null, constraints, null);
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-2", "channel-1", "model-1", AiTaskTypes.VIDEO, List.of("reference-to-video", "audio-input"),
                true, 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1, new JSONObject(),
                new VideoBillingConfiguration("generation", 3, null, Map.of("reference-to-video", Map.of("720p", java.math.BigDecimal.TEN))),
                null, null, true, Map.of("reference-to-video", group)))));
        var request = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "参考音频", "channel-1::model-1",
                Map.of("seconds", 5, "size", "16:9", "resolution", "720p"), List.of(), List.of(),
                AiTaskSources.VIDEO_PAGE, null, null, "reference-to-video", audioRequest().audioReferences());

        Assertions.assertEquals(10, service.quoteTaskCredits(request).block().intValue());
    }

    /** 音频请求即便声明合法，服务端也必须检查保存的实际媒体类型。 */
    @Test
    void shouldRejectStoredAudioTypeMismatch() {
        configureAudioModel("minimax");
        when(persistenceService.getMediaInfoForUser(7L, "audio:reference")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("audio:reference", "https://example.com/file.mp4", 100L, "video/mp4", null, null, 4000, null)));
        Assertions.assertThrows(BusinessException.class, () -> service.createTask(audioRequest()).block());
        verify(repository, never()).createTask(any(AiGenerationTask.class));
    }

    /** 仅开启图生视频和音频输入（未开启全能参考）的非自定义和自定义模型均允许图+音任务，超分模式仍拒绝音频。 */
    @Test
    void shouldAllowImageToVideoWithAudioWithoutUniversalReference() {
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(new AiTaskDtos.AiChannelConfig(
                "channel-1", "音频测试渠道", "https://example.com", "key", "minimax", List.of("model-1")))));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-2", "channel-1", "model-1", AiTaskTypes.VIDEO, List.of("image-to-video", "video-upscale", "audio-input"),
                true, 0, java.math.BigDecimal.ZERO, true, "high", "generation", 1, new JSONObject(),
                new VideoBillingConfiguration("generation", 3, null, Map.of("image-to-video", Map.of("720p", java.math.BigDecimal.TEN), "video-upscale", Map.of("1080p", java.math.BigDecimal.TEN))),
                null, null, false, null))));
        when(persistenceService.getMediaInfoForUser(7L, "img:1")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("img:1", "https://example.com/img.png", 100L, "image/png", 512, 512, null, null)));
        when(persistenceService.getMediaInfoForUser(7L, "audio:reference")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("audio:reference", "https://example.com/audio.mp3", 100L, "audio/mpeg", null, null, 5000, null)));
        var i2vRequest = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "图生视频加音频", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "720p"),
                List.of(new AiTaskDtos.AiTaskMediaReference("img-1", "首图", "image/png", "img:1", "https://example.com/img.png")),
                List.of(), AiTaskSources.VIDEO_PAGE, null, null, "image-to-video", audioRequest().audioReferences());
        Assertions.assertDoesNotThrow(() -> service.createTask(i2vRequest).block());

        var customConstraints = new VideoGenerationConstraints(2, 10, 1, 2, List.of("16:9"), null, 1);
        var customGroup = new PersistenceDtos.CustomModelGroupConfig("/video", "POST", "video", "{}", null, null,
                "url", null, null, null, null, null, null, customConstraints, null);
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-2", "channel-1", "model-1", AiTaskTypes.VIDEO, List.of("image-to-video", "audio-input"),
                true, 0, java.math.BigDecimal.ZERO, false, "high", "generation", 1, new JSONObject(),
                new VideoBillingConfiguration("generation", 3, null, Map.of("image-to-video", Map.of("720p", java.math.BigDecimal.TEN))),
                null, null, true, Map.of("image-to-video", customGroup)))));
        var customRequest = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "自定义图生视频加音频", "channel-1::model-1",
                Map.of("seconds", 5, "size", "16:9", "resolution", "720p"),
                List.of(new AiTaskDtos.AiTaskMediaReference("img-1", "首图", "image/png", "img:1", "https://example.com/img.png")),
                List.of(), AiTaskSources.VIDEO_PAGE, null, null, "image-to-video", audioRequest().audioReferences());
        Assertions.assertEquals(10, service.quoteTaskCredits(customRequest).block().intValue());

        var upscaleRequest = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "超分带音频", "channel-1::model-1",
                Map.of("seconds", 5, "size", "16:9", "resolution", "1080p"),
                List.of(), List.of(new AiTaskDtos.AiTaskMediaReference("vid-1", "视频", "video/mp4", "vid:1", "https://example.com/v.mp4")),
                AiTaskSources.VIDEO_PAGE, null, null, "video-upscale", audioRequest().audioReferences());
        Assertions.assertThrows(BusinessException.class, () -> service.createTask(upscaleRequest).block());
    }

    /**
     * 为测试启用支持音频输入的全能参考模型。
     * @param format String 渠道格式
     */
    private void configureAudioModel(String format) {
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(new AiTaskDtos.AiChannelConfig(
                "channel-1", "音频测试渠道", "https://example.com", "key", format, List.of("model-1")))));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-2", "channel-1", "model-1", AiTaskTypes.VIDEO, List.of("reference-to-video", "audio-input"), true, 0, java.math.BigDecimal.valueOf(0), true, "high", "generation", 1,
                new com.alibaba.fastjson2.JSONObject(), new VideoBillingConfiguration("generation", 3, null, Map.of("reference-to-video", Map.of("720p", java.math.BigDecimal.valueOf(10)))), null, null, false, null))));
    }

    /**
     * 创建仅含音频的全能参考请求。
     * @return CreateAiTaskRequest 请求数据
     */
    private AiTaskDtos.CreateAiTaskRequest audioRequest() {
        return new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.VIDEO, "参考音频1", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "720p"), List.of(), List.of(), AiTaskSources.VIDEO_PAGE, null, null, "reference-to-video",
                List.of(new AiTaskDtos.AiTaskMediaReference("audio-1", "配乐", "audio/mpeg", "audio:reference", "https://example.com/audio.mp3")));
    }

    /** 非法自定义输入在报价和创建时返回相同原因，不写任务、不扣费、不派发供应商。 */
    @Test
    void shouldRejectCustomVideoBeforeSideEffects() {
        configureCustomVideoModel(2);
        var request = new AiTaskDtos.CreateAiTaskRequest("video", "生成视频", "channel-1::model-1",
                Map.of("seconds", 5, "size", "4:3", "resolution", "720p"), List.of(), List.of(), "videoPage", null, null, "text-to-video");
        var quoteError = Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(request).block());
        var createError = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());
        Assertions.assertEquals(quoteError.getMessage(), createError.getMessage());
        Assertions.assertTrue(createError.getMessage().contains("16:9"));
        verify(repository, never()).createTask(any());
        verify(creditService, never()).chargeTask(anyLong(), anyString(), any(), anyString(), any());
        org.mockito.Mockito.verifyNoInteractions(customProviderAdapter);
    }

    /** 排队后配置收紧时，执行前再次拒绝，供应商不能收到非法请求。 */
    @Test
    void shouldRevalidateCustomVideoBeforeQueuedExecution() {
        configureCustomVideoModel(2);
        var queued = task("task-1");
        queued.setTaskType("video");
        queued.setModelConfigId("model-config-2");
        queued.setRequestData(JSON.toJSONString(new AiTaskDtos.CreateAiTaskRequest("video", "生成视频", "channel-1::model-1",
                Map.of("seconds", 11, "size", "16:9", "resolution", "720p"), List.of(), List.of(), "videoPage", null, null, "text-to-video")));
        when(repository.getTaskById("task-1")).thenReturn(Mono.just(queued));
        when(repository.markTaskRunningIfExecutable("task-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-1")).thenReturn(Mono.just(false));
        service.executeQueuedTask("task-1").block();
        verify(creditService).refundTask(7L, "task-1", "video");
        verify(customProviderAdapter, never()).execute(any());
        verify(providerAdapter, never()).execute(any());
    }

    /** 已登录用户读取的模型目录包含限制，但不包含调用模板。 */
    @Test
    void shouldExposeCustomVideoConstraintsWithoutTemplates() {
        configureCustomVideoModel(2);
        var option = service.listModels().block().models().getFirst();
        Assertions.assertTrue(option.isCustomModel());
        Assertions.assertEquals(10, option.videoGenerationConstraints().get("text-to-video").maximumDurationSeconds());
        Assertions.assertFalse(JSON.toJSONString(option).contains("requestTemplate"));
    }

    /** 工作流图片阶段也必须检查未来视频需要的两张素材和比例。 */
    @Test
    void shouldPreflightExpectedWorkflowReferencesBeforeImageStage() {
        configureCustomVideoModel(1);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "videoWorkflowRegistry", new com.novanovastudio.agent.workflow.VideoWorkflowRegistry(
                List.of(new com.novanovastudio.agent.workflow.FirstLastFrameVideoWorkflow())));
        var request = new AiTaskDtos.VideoWorkflowQuoteRequest("first-last-frame", "channel-1::model-1", "channel-1::model-1",
                "720p", "5", "image", "16:9");
        var quote = service.quoteVideoWorkflow(request).block();
        Assertions.assertFalse(quote.available());
        Assertions.assertTrue(quote.reason().contains("2"));
        verify(repository, never()).createTask(any());
        org.mockito.Mockito.verifyNoInteractions(customProviderAdapter);
    }

    /** 图片请求尚未发出时取消，应退回积分。 */
    @Test
    void shouldRefundWhenProviderRequestHasNotBeenSent() {
        when(repository.cancelActiveTask(eq("task-open"), org.mockito.ArgumentMatchers.anyMap(), eq(false))).thenReturn(Mono.just(false));
        when(eventPublisher.markCancelRequested("task-open")).thenReturn(Mono.empty());
        service.cancelTask("task-open", false).block();
        verify(creditService).refundTask(7L, "task-open", AiTaskTypes.IMAGE);
    }

    /** 图片请求已经发出且用户未确认时，不能取消，也不能退款。 */
    @Test
    void shouldRejectCancelAfterProviderRequestWithoutRefund() {
        AiGenerationTask sent = task("task-sent");
        sent.setStatus("running");
        sent.setProviderRequestSent(true);
        when(repository.getTask(7L, "task-sent")).thenReturn(Mono.just(sent));
        when(repository.cancelActiveTask(eq("task-sent"), org.mockito.ArgumentMatchers.anyMap(), eq(false))).thenReturn(Mono.empty());
        BusinessException error = Assertions.assertThrows(BusinessException.class, () -> service.cancelTask("task-sent", false).block());
        Assertions.assertEquals("business.providerRequestAlreadySentCannotCancel", error.getSystemMessage().key());
        verify(creditService, never()).refundTask(anyLong(), anyString(), anyString());
    }

    /** 用户确认取消已发送的视频请求时，任务取消且不退款。 */
    @Test
    void shouldCancelSentVideoRequestWithoutRefundAfterConfirmation() {
        AiGenerationTask sent = task("task-video");
        sent.setTaskType(AiTaskTypes.VIDEO);
        sent.setStatus("running");
        sent.setProviderRequestSent(true);
        when(repository.getTask(7L, "task-video")).thenReturn(Mono.just(sent));
        when(repository.cancelActiveTask(eq("task-video"), org.mockito.ArgumentMatchers.anyMap(), eq(true))).thenReturn(Mono.just(true));
        when(eventPublisher.markCancelRequested("task-video")).thenReturn(Mono.empty());
        service.cancelTask("task-video", true).block();
        verify(creditService, never()).refundTask(anyLong(), anyString(), anyString());
        verify(eventPublisher).markCancelRequested("task-video");
    }

    /**
     * 配置带独立模式限制的自定义测试模型。
     * @param referenceImages int 全能参考图片上限
     */
    private void configureCustomVideoModel(int referenceImages) {
        var text = new VideoGenerationConstraints(2, 10, 0, 0, List.of("16:9", "auto"), null, null);
        var reference = new VideoGenerationConstraints(2, 10, 0, referenceImages, List.of("16:9"), 1, 0);
        var textGroup = new PersistenceDtos.CustomModelGroupConfig("/video", "POST", "video", "{}", null, null, "url", null, null, null, null, null, null, text, null);
        var referenceGroup = new PersistenceDtos.CustomModelGroupConfig("/video", "POST", "video", "{}", null, null, "url", null, null, null, null, null, null, reference, null);
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-2", "channel-1", "model-1", "video", List.of("text-to-video", "reference-to-video"), true, 0, java.math.BigDecimal.ZERO,
                false, "high", "generation", 1, new JSONObject(), new VideoBillingConfiguration("generation", 3, null,
                Map.of("text-to-video", Map.of("720p", java.math.BigDecimal.ONE), "reference-to-video", Map.of("720p", java.math.BigDecimal.ONE))),
                null, null, true, Map.of("text-to-video", textGroup, "reference-to-video", referenceGroup)))));
    }

    /** 超分模式只接收一个视频，按模式时长范围及秒数计费。 */
    @Test
    void shouldQuoteAndValidateCustomVideoUpscaleTask() {
        var upscaleConstraints = new VideoGenerationConstraints(5, 30, null, null, null, null, null);
        var upscaleGroup = new PersistenceDtos.CustomModelGroupConfig("/video/upscale", "POST", "upscale-model", "{}",
                null, null, "url", null, null, null, null, null, null, upscaleConstraints, null);
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-upscale", "channel-1", "model-1", "video", List.of("video-upscale"), true, 0, java.math.BigDecimal.ZERO,
                false, "high", "second", 1, new JSONObject(), new VideoBillingConfiguration("second", 3, 15,
                Map.of("video-upscale", Map.of("1080p", java.math.BigDecimal.valueOf(3)))),
                null, null, true, Map.of("video-upscale", upscaleGroup)))));
        var videoRef = List.of(new AiTaskDtos.AiTaskMediaReference("v1", "input.mp4", "video/mp4", "video:v1", "https://example.com/v1.mp4"));
        var imageRef = List.of(new AiTaskDtos.AiTaskMediaReference("i1", "img.png", "image/png", "image:i1", "https://example.com/i1.png"));

        var validRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "1080p"), List.of(), videoRef, "videoPage", null, null, "video-upscale");
        Assertions.assertEquals(15, service.quoteTaskCredits(validRequest).block().intValue());
        var longestRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 30, "resolution", "1080p"), List.of(), videoRef, "videoPage", null, null, "video-upscale");
        Assertions.assertEquals(90, service.quoteTaskCredits(longestRequest).block().intValue());

        var noVideoRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "1080p"), List.of(), List.of(), "videoPage", null, null, "video-upscale");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(noVideoRequest).block());

        var twoVideoRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "1080p"), List.of(),
                List.of(videoRef.getFirst(), new AiTaskDtos.AiTaskMediaReference("v2", "v2.mp4", "video/mp4", "video:v2", "https://example.com/v2.mp4")),
                "videoPage", null, null, "video-upscale");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(twoVideoRequest).block());

        var withImageRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "1080p"), imageRef, videoRef, "videoPage", null, null, "video-upscale");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(withImageRequest).block());

        var overDurationRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 31, "resolution", "1080p"), List.of(), videoRef, "videoPage", null, null, "video-upscale");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(overDurationRequest).block());
    }

    /** 仅允许画布使用单视频捕捉，独立计价不受普通视频按 Token 计费影响。 */
    @Test
    void shouldQuoteAndValidateDeepMotionCaptureTask() {
        var captureConstraints = new VideoGenerationConstraints(2, 10, null, null, null, null, null);
        var captureGroup = new PersistenceDtos.CustomModelGroupConfig("/video/capture", "POST", "capture-model", "{}",
                null, null, "url", null, null, null, null, null, null, captureConstraints, null);
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-capture", "channel-1", "model-1", "video", List.of("deep-motion-capture"), true, 0, java.math.BigDecimal.ZERO,
                false, "high", "second", 1, new JSONObject(), new VideoBillingConfiguration("token", 2, 15,
                Map.of("deep-motion-capture", Map.of("auto", java.math.BigDecimal.valueOf(3))), null, null, null, null, null, null, "second"),
                null, null, true, Map.of("deep-motion-capture", captureGroup)))));
        var videoRef = List.of(new AiTaskDtos.AiTaskMediaReference("v1", "input.mp4", "video/mp4", "video:v1", "https://example.com/v1.mp4"));
        var imageRef = List.of(new AiTaskDtos.AiTaskMediaReference("i1", "img.png", "image/png", "image:i1", "https://example.com/i1.png"));

        var validRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "auto"), List.of(), videoRef, "canvas", null, null, "deep-motion-capture");
        Assertions.assertEquals(15, service.quoteTaskCredits(validRequest).block().intValue());

        var promptedRequest = new AiTaskDtos.CreateAiTaskRequest("video", "重点捕捉手部动作", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "auto"), List.of(), videoRef, "canvas", null, null, "deep-motion-capture");
        Assertions.assertEquals(15, service.quoteTaskCredits(promptedRequest).block().intValue());

        var videoPageRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5), List.of(), videoRef, "videoPage", null, null, "deep-motion-capture");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(videoPageRequest).block());

        var noVideoRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "auto"), List.of(), List.of(), "canvas", null, null, "deep-motion-capture");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(noVideoRequest).block());

        var twoVideoRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "auto"), List.of(),
                List.of(videoRef.getFirst(), new AiTaskDtos.AiTaskMediaReference("v2", "v2.mp4", "video/mp4", "video:v2", "https://example.com/v2.mp4")),
                "canvas", null, null, "deep-motion-capture");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(twoVideoRequest).block());

        var withImageRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "auto"), imageRef, videoRef, "canvas", null, null, "deep-motion-capture");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(withImageRequest).block());

        var overDurationRequest = new AiTaskDtos.CreateAiTaskRequest("video", "", "channel-1::model-1",
                Map.of("seconds", 12, "resolution", "auto"), List.of(), videoRef, "canvas", null, null, "deep-motion-capture");
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(overDurationRequest).block());
    }

    /** 首尾帧请求缺少图片角色时按顺序自动补齐，显式颠倒角色仍必须拦截。 */
    @Test
    void shouldBackfillMissingFirstLastFrameRolesAndRejectReversedRoles() {
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(new PersistenceDtos.ModelConfig(
                "model-config-flf", "channel-1", "model-1", "video", List.of(VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO), true, 0, java.math.BigDecimal.ZERO,
                false, "high", "generation", 1, new JSONObject(), new VideoBillingConfiguration("generation", 3, 15,
                Map.of(VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO, Map.of("720p", java.math.BigDecimal.valueOf(10)))),
                null, null, false, Map.of()))));
        var firstMissingRole = new AiTaskDtos.AiTaskMediaReference("i1", "first.png", "image/png", "image:1", "https://example.com/1.png");
        var lastMissingRole = new AiTaskDtos.AiTaskMediaReference("i2", "last.png", "image/png", "image:2", "https://example.com/2.png");
        var missingRoleRequest = new AiTaskDtos.CreateAiTaskRequest("video", "转场", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "720p"), List.of(firstMissingRole, lastMissingRole), List.of(),
                "videoPage", null, null, VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO);
        Assertions.assertEquals(10, service.quoteTaskCredits(missingRoleRequest).block().intValue());

        var reversedFirst = new AiTaskDtos.AiTaskMediaReference("i1", "first.png", "image/png", "image:1", "https://example.com/1.png", "last_frame");
        var reversedLast = new AiTaskDtos.AiTaskMediaReference("i2", "last.png", "image/png", "image:2", "https://example.com/2.png", "first_frame");
        var reversedRequest = new AiTaskDtos.CreateAiTaskRequest("video", "转场", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "720p"), List.of(reversedFirst, reversedLast), List.of(),
                "videoPage", null, null, VideoGenerationMode.FIRST_LAST_FRAME_TO_VIDEO);
        Assertions.assertThrows(BusinessException.class, () -> service.quoteTaskCredits(reversedRequest).block());
    }

    /** 爆款复刻解析视频模型画像时应支持 768p 分辨率回退并校验内置模型视频参考上限。 */
    @Test
    void shouldResolve768pAndRespectVideoRefLimitForViralCloneModelProfile() {
        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel-1", "视频渠道", "https://example.com", "key", "nana",
                List.of("minimax_h3_fast", "minimax_h3_zero_vid", "minimax_h3_unpriced_ref"));
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(channel)));

        var fastConfig = new PersistenceDtos.ModelConfig(
                "model-config-minimax-fast", "channel-1", "minimax_h3_fast", "video",
                List.of(VideoGenerationMode.IMAGE_TO_VIDEO, "audio-input"), true, 0, java.math.BigDecimal.ZERO,
                true, "high", "second", 1, new JSONObject(),
                new VideoBillingConfiguration("second", 4, 15,
                        Map.of(VideoGenerationMode.IMAGE_TO_VIDEO, Map.of("768p", new java.math.BigDecimal("0.6"))),
                        null, 6, 0, 3, "openai"),
                null, null, false, Map.of());
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(fastConfig)));

        var fastProfile = service.resolveVideoCloneModelProfile("channel-1::minimax_h3_fast", "720p").block();
        Assertions.assertNotNull(fastProfile);
        Assertions.assertEquals("768p", fastProfile.resolvedResolution());
        Assertions.assertTrue(fastProfile.supportsImageToVideo());
        Assertions.assertFalse(fastProfile.supportsReferenceToVideo());
        Assertions.assertEquals(VideoGenerationMode.IMAGE_TO_VIDEO, fastProfile.preferredMode());

        // 同时声明 R2V 与 I2V，但 maximumReferenceVideoCount=0 -> 禁用 R2V 并回退到 I2V 768p
        var zeroVidRefConfig = new PersistenceDtos.ModelConfig(
                "model-config-zero-vid-ref", "channel-1", "minimax_h3_zero_vid", "video",
                List.of(VideoGenerationMode.IMAGE_TO_VIDEO, VideoGenerationMode.REFERENCE_TO_VIDEO, "audio-input"),
                true, 0, java.math.BigDecimal.ZERO, true, "high", "second", 1, new JSONObject(),
                new VideoBillingConfiguration("second", 4, 15,
                        Map.of(
                                VideoGenerationMode.IMAGE_TO_VIDEO, Map.of("768p", new java.math.BigDecimal("0.6")),
                                VideoGenerationMode.REFERENCE_TO_VIDEO, Map.of("768p", new java.math.BigDecimal("0.6"))),
                        null, 6, 0, 3, "openai"),
                null, null, false, Map.of());
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(zeroVidRefConfig)));

        var zeroVidProfile = service.resolveVideoCloneModelProfile("channel-1::minimax_h3_zero_vid", "720p").block();
        Assertions.assertNotNull(zeroVidProfile);
        Assertions.assertFalse(zeroVidProfile.supportsReferenceToVideo());
        Assertions.assertTrue(zeroVidProfile.supportsImageToVideo());
        Assertions.assertEquals("768p", zeroVidProfile.resolvedResolution());

        // R2V 声明存在且 videoCount=2，但 R2V 未配置价格而 I2V 配置了 768p -> 不报错并回退 I2V 768p
        var unpricedRefConfig = new PersistenceDtos.ModelConfig(
                "model-config-unpriced-ref", "channel-1", "minimax_h3_unpriced_ref", "video",
                List.of(VideoGenerationMode.IMAGE_TO_VIDEO, VideoGenerationMode.REFERENCE_TO_VIDEO),
                true, 0, java.math.BigDecimal.ZERO, true, "high", "second", 1, new JSONObject(),
                new VideoBillingConfiguration("second", 4, 15,
                        Map.of(VideoGenerationMode.IMAGE_TO_VIDEO, Map.of("768p", new java.math.BigDecimal("0.6"))),
                        null, 6, 2, 0, "openai"),
                null, null, false, Map.of());
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(unpricedRefConfig)));

        var unpricedRefProfile = service.resolveVideoCloneModelProfile("channel-1::minimax_h3_unpriced_ref", "720p").block();
        Assertions.assertNotNull(unpricedRefProfile);
        Assertions.assertFalse(unpricedRefProfile.supportsReferenceToVideo());
        Assertions.assertTrue(unpricedRefProfile.supportsImageToVideo());
        Assertions.assertEquals("768p", unpricedRefProfile.resolvedResolution());
    }

    /**
     * 验证视频任务创建前仅校验账号准入（requireTaskStorageEligible），不因云存储容量满硬拦截。
     */
    @Test
    void shouldCheckAccountEligibilityInsteadOfStorageCapacityWhenCreatingVideoTask() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "海浪拍打礁石", "channel-1::model-1",
                Map.of("seconds", 5, "resolution", "720p"), List.of(), List.of(), AiTaskSources.VIDEO_PAGE);

        AiTaskDtos.AiGenerationTaskResponse response = service.createTask(request).block();

        Assertions.assertNotNull(response);
        verify(persistenceService).requireTaskStorageEligible(7L);
        verify(persistenceService, never()).requireStorageWritable(anyLong());
        verify(persistenceService, never()).requireStorageWritable(anyLong(), anyLong());
    }

    /**
     * 验证 NANA 官方渠道按秒视频任务返回 usage.cost.cny 时执行实扣多退少补，缺失时保持预扣不变。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldSettleNanaOfficialChannelVideoTaskByCostCny() throws Exception {
        AiTaskDtos.AiChannelConfig nanaChannel = new AiTaskDtos.AiChannelConfig(
                "vip-ch", "vip", "https://api.nanai.tv/v1", "sk-test", "nana",
                List.of("happywan"), Map.of(),
                new java.math.BigDecimal("10"), java.math.BigDecimal.ONE,
                "round", 2, true, 5, null, null, null, null, "success", null, false);
        VideoBillingConfiguration videoBilling = new VideoBillingConfiguration(
                "second", 4, 45,
                Map.of(VideoGenerationMode.REFERENCE_TO_VIDEO, Map.of("480p", new java.math.BigDecimal("3"))),
                null, 50, 10, 10, "dashscope");
        Class<?> resolvedModelClass = Class.forName("com.novanovastudio.service.AiTaskService$ResolvedModel");
        var ctor = resolvedModelClass.getDeclaredConstructor(
                AiTaskDtos.AiChannelConfig.class, String.class, String.class, java.math.BigDecimal.class,
                String.class, List.class, VideoBillingConfiguration.class,
                boolean.class, String.class, JSONObject.class,
                boolean.class, Map.class,
                boolean.class, Map.class,
                com.novanovastudio.dto.ImageBillingConfiguration.class,
                com.novanovastudio.dto.TextBillingConfiguration.class,
                boolean.class);
        ctor.setAccessible(true);
        Object resolvedModel = ctor.newInstance(
                nanaChannel, "happywan", "mc-happywan", java.math.BigDecimal.ZERO,
                "second", List.of(VideoGenerationMode.REFERENCE_TO_VIDEO), videoBilling,
                false, "default", new JSONObject(),
                false, Map.of(),
                false, null,
                null, null, false);

        AiGenerationTask task = new AiGenerationTask();
        task.setId("task-nana-cost-1");
        task.setUserId(7L);
        task.setTaskType(AiTaskTypes.VIDEO);
        task.setRequestData(JSON.toJSONString(Map.of("chargedCredits", "69")));
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.VIDEO, "人物换角", "vip-ch::happywan",
                Map.of("seconds", 23, "resolution", "480p"),
                List.of(), List.of(), AiTaskSources.VIRAL_CLONE, VideoGenerationMode.REFERENCE_TO_VIDEO);

        when(creditService.settleMediaTaskCostUsage(
                eq(7L), eq("task-nana-cost-1"), eq(AiTaskTypes.VIDEO),
                eq(AiTaskSources.VIRAL_CLONE), eq("happywan"),
                eq(new java.math.BigDecimal("69.000000")), eq(new java.math.BigDecimal("138.000000"))))
                .thenReturn(Mono.just(new java.math.BigDecimal("138.000000")));

        var method = AiTaskService.class.getDeclaredMethod(
                "settleMediaTokenBillingIfNeeded",
                AiGenerationTask.class, AiTaskDtos.CreateAiTaskRequest.class, resolvedModelClass, JSONObject.class);
        method.setAccessible(true);

        // 1. 返回 usage.cost.cny = 13.8 -> 补扣至 138 积分并写入 costSettlement
        JSONObject resultWithCost = new JSONObject();
        resultWithCost.put("usage", Map.of("cost", Map.of("cny", "13.8")));
        JSONObject settledResult = ((Mono<JSONObject>) method.invoke(service, task, request, resolvedModel, resultWithCost)).block();
        Assertions.assertNotNull(settledResult);
        JSONObject settlement = settledResult.getJSONObject("costSettlement");
        Assertions.assertNotNull(settlement);
        Assertions.assertEquals("69", settlement.getString("preChargedCredits"));
        Assertions.assertEquals("138", settlement.getString("actualCredits"));
        Assertions.assertEquals("69", settlement.getString("deltaCredits"));
        Assertions.assertEquals("13.8", settlement.getString("costCny"));
        verify(creditService).settleMediaTaskCostUsage(
                eq(7L), eq("task-nana-cost-1"), eq(AiTaskTypes.VIDEO),
                eq(AiTaskSources.VIRAL_CLONE), eq("happywan"),
                eq(new java.math.BigDecimal("69.000000")), eq(new java.math.BigDecimal("138.000000")));

        // 2. 缺失 usage.cost.cny -> 不触发补扣
        org.mockito.Mockito.clearInvocations(creditService);
        JSONObject resultNoCost = new JSONObject();
        JSONObject untouched = ((Mono<JSONObject>) method.invoke(service, task, request, resolvedModel, resultNoCost)).block();
        Assertions.assertNotNull(untouched);
        Assertions.assertNull(untouched.getJSONObject("costSettlement"));
        verify(creditService, never()).settleMediaTaskCostUsage(
                anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any());
    }

    /**
     * Evolink Midjourney 图片模型携带至少 2 张参考图时允许空提示词；非 Midjourney 图片模型仍必须拒绝空提示词。
     */
    @Test
    void shouldAllowEmptyPromptOnlyForMidjourneyWithAtLeastTwoImages() {
        AiTaskDtos.AiChannelConfig evolink = new AiTaskDtos.AiChannelConfig(
                "ch-evolink", "Evolink", "https://api.evolink.ai/v1", "key", "evolink", List.of("mj-v8.2", "gpt-image-1"));
        AiTaskDtos.AiChannelConfig openai = new AiTaskDtos.AiChannelConfig(
                "ch-openai", "OpenAI", "https://api.openai.com/v1", "key", "openai", List.of("gpt-image-1"));
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(evolink, openai)));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(
                new PersistenceDtos.ModelConfig("mc-mj", "ch-evolink", "mj-v8.2", AiTaskTypes.IMAGE,
                        List.of("image-to-image"), true, 0, java.math.BigDecimal.ZERO, true, "high"),
                new PersistenceDtos.ModelConfig("mc-other", "ch-openai", "gpt-image-1", AiTaskTypes.IMAGE,
                        List.of("image-to-image"), true, 0, java.math.BigDecimal.ZERO, true, "high")
        )));

        AiTaskDtos.AiTaskMediaReference r1 = new AiTaskDtos.AiTaskMediaReference("1", "1.png", "image/png", "k1", "https://img/1.png");
        AiTaskDtos.AiTaskMediaReference r2 = new AiTaskDtos.AiTaskMediaReference("2", "2.png", "image/png", "k2", "https://img/2.png");

        AiTaskDtos.CreateAiTaskRequest mjBlend = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.IMAGE, "", "ch-evolink::mj-v8.2", Map.of(), List.of(r1, r2), List.of(), AiTaskSources.IMAGE_PAGE);
        Assertions.assertTrue(mjBlend.isPromptProvidedWhenRequired());
        Assertions.assertNotNull(service.createTask(mjBlend).block());

        AiTaskDtos.CreateAiTaskRequest nonMjEmpty = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.IMAGE, "", "ch-openai::gpt-image-1", Map.of(), List.of(r1, r2), List.of(), AiTaskSources.IMAGE_PAGE);
        Assertions.assertTrue(nonMjEmpty.isPromptProvidedWhenRequired());
        Assertions.assertThrows(BusinessException.class, () -> service.createTask(nonMjEmpty).block());
    }

    /**
     * Evolink Seed Audio 1.5：dubbing 免 prompt，非 dubbing 空 prompt 拦截；audioReferences 放行；
     * 80MB 分轨源音频通过；16MB 参考音频拒绝。
     */
    @Test
    void shouldValidateEvolinkSeedAudioPromptAndMediaLimits() {
        AiTaskDtos.AiChannelConfig evolink = new AiTaskDtos.AiChannelConfig(
                "ch-evo", "Evolink", "https://api.evolink.ai/v1", "key", "evolink",
                List.of("seed-audio-1.5", "seed-audio-1.5-video-dubbing", "seed-audio-1.5-audio-separation"));
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(evolink)));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(
                new PersistenceDtos.ModelConfig("mc-gen", "ch-evo", "seed-audio-1.5", AiTaskTypes.AUDIO,
                        List.of(), true, 0, java.math.BigDecimal.TEN, true, "high"),
                new PersistenceDtos.ModelConfig("mc-dub", "ch-evo", "seed-audio-1.5-video-dubbing", AiTaskTypes.AUDIO,
                        List.of(), true, 0, java.math.BigDecimal.TEN, false, "high"),
                new PersistenceDtos.ModelConfig("mc-sep", "ch-evo", "seed-audio-1.5-audio-separation", AiTaskTypes.AUDIO,
                        List.of(), true, 0, java.math.BigDecimal.TEN, false, "high")
        )));
        when(persistenceService.getMediaInfoForUser(7L, "vid:1")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("vid:1", "https://oss/v.mp4", 10_000_000L, "video/mp4", 1280, 720, 15_000, null)));
        when(persistenceService.getMediaInfoForUser(7L, "aud:80m")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("aud:80m", "https://oss/80m.wav", 80L * 1024 * 1024, "audio/wav", null, null, 200_000, null)));
        when(persistenceService.getMediaInfoForUser(7L, "aud:16m")).thenReturn(Mono.just(
                new PersistenceDtos.UploadedMediaResponse("aud:16m", "https://oss/16m.wav", 16L * 1024 * 1024, "audio/wav", null, null, 10_000, null)));

        var vidRef = new AiTaskDtos.AiTaskMediaReference("v1", "v.mp4", "video/mp4", "vid:1", "https://oss/v.mp4");
        var dubReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "", "ch-evo::seed-audio-1.5-video-dubbing",
                Map.of("seedAudio", Map.of("targetLanguage", "ja")),
                List.of(), List.of(vidRef), AiTaskSources.CANVAS);
        Assertions.assertTrue(dubReq.isPromptProvidedWhenRequired());
        Assertions.assertNotNull(service.createTask(dubReq).block());

        var nonDubEmpty = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "", "ch-evo::seed-audio-1.5",
                Map.of(), List.of(), List.of(vidRef), AiTaskSources.CANVAS);
        Assertions.assertThrows(BusinessException.class, () -> service.createTask(nonDubEmpty).block());

        var sepRef = new AiTaskDtos.AiTaskMediaReference("a80", "mix.wav", "audio/wav", "aud:80m", "https://oss/80m.wav");
        var sepReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "拆成人声和配乐", "ch-evo::seed-audio-1.5-audio-separation",
                Map.of("seedAudio", Map.of("format", "mp3")),
                List.of(), List.of(), AiTaskSources.CANVAS, null, null, null, List.of(sepRef));
        Assertions.assertNotNull(service.createTask(sepReq).block());

        var bigRef = new AiTaskDtos.AiTaskMediaReference("a16", "ref.wav", "audio/wav", "aud:16m", "https://oss/16m.wav");
        var genBigRefReq = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "用参考音频1说话：“你好”", "ch-evo::seed-audio-1.5",
                Map.of(), List.of(), List.of(), AiTaskSources.CANVAS, null, null, null, List.of(bigRef));
        Assertions.assertThrows(BusinessException.class, () -> service.createTask(genBigRefReq).block());
    }

    /**
     * Evolink 开启实扣结算时，音频任务应按 usage.cost.cny 多退少补；缺失 cost.cny 时保留预扣不变。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldSettleEvolinkAudioTaskByCostCnyAndKeepPreChargeWhenMissing() throws Exception {
        AiTaskDtos.AiChannelConfig evolink = new AiTaskDtos.AiChannelConfig(
                "evo-ch", "Evolink", "https://api.evolink.ai/v1", "sk-test", "evolink",
                List.of("seed-audio-1.5"), Map.of(),
                new java.math.BigDecimal("10"), java.math.BigDecimal.ONE,
                "round", 2, false, 5, null, null, null, null, null, null, true);
        Class<?> resolvedModelClass = Class.forName("com.novanovastudio.service.AiTaskService$ResolvedModel");
        var ctor = resolvedModelClass.getDeclaredConstructor(
                AiTaskDtos.AiChannelConfig.class, String.class, String.class, java.math.BigDecimal.class,
                String.class, List.class, VideoBillingConfiguration.class,
                boolean.class, String.class, JSONObject.class,
                boolean.class, Map.class,
                boolean.class, Map.class,
                com.novanovastudio.dto.ImageBillingConfiguration.class,
                com.novanovastudio.dto.TextBillingConfiguration.class,
                boolean.class);
        ctor.setAccessible(true);
        Object resolvedModel = ctor.newInstance(
                evolink, "seed-audio-1.5", "mc-audio", new java.math.BigDecimal("20"),
                "generation", List.of(), null,
                false, "default", new JSONObject(),
                false, Map.of(),
                false, null,
                null, null, false);

        AiGenerationTask task = new AiGenerationTask();
        task.setId("task-evo-audio-cost");
        task.setUserId(7L);
        task.setTaskType(AiTaskTypes.AUDIO);
        task.setRequestData(JSON.toJSONString(Map.of("chargedCredits", "20")));
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.AUDIO, "测试：“你好”", "evo-ch::seed-audio-1.5", Map.of(),
                List.of(), List.of(), AiTaskSources.CANVAS);

        when(creditService.settleMediaTaskCostUsage(
                eq(7L), eq("task-evo-audio-cost"), eq(AiTaskTypes.AUDIO),
                eq(AiTaskSources.CANVAS), eq("seed-audio-1.5"),
                eq(new java.math.BigDecimal("20.000000")), eq(new java.math.BigDecimal("12.500000"))))
                .thenReturn(Mono.just(new java.math.BigDecimal("12.500000")));

        var method = AiTaskService.class.getDeclaredMethod(
                "settleMediaTokenBillingIfNeeded",
                AiGenerationTask.class, AiTaskDtos.CreateAiTaskRequest.class, resolvedModelClass, JSONObject.class);
        method.setAccessible(true);

        JSONObject resultWithCost = new JSONObject();
        resultWithCost.put("usage", Map.of("cost", Map.of("cny", "1.25")));
        JSONObject settled = ((Mono<JSONObject>) method.invoke(service, task, request, resolvedModel, resultWithCost)).block();
        Assertions.assertNotNull(settled);
        Assertions.assertEquals("12.5", settled.getJSONObject("costSettlement").getString("actualCredits"));
        Assertions.assertEquals("-7.5", settled.getJSONObject("costSettlement").getString("deltaCredits"));

        org.mockito.Mockito.clearInvocations(creditService);
        JSONObject noCost = new JSONObject();
        JSONObject untouched = ((Mono<JSONObject>) method.invoke(service, task, request, resolvedModel, noCost)).block();
        Assertions.assertNull(untouched.getJSONObject("costSettlement"));
        verify(creditService, never()).settleMediaTaskCostUsage(
                anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any());
    }

    /**
     * 音频任务等待超时应与视频一致（900 秒），resultStorageKeys 应提取嵌套伴生视频与字幕存储键。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldUseVideoTimeoutForAudioAndExtractNestedResultStorageKeys() throws Exception {
        NovanovaProperties realProps = new NovanovaProperties();
        Assertions.assertEquals(java.time.Duration.ofSeconds(900),
                com.novanovastudio.ai.AiTaskPollingSupport.taskWaitTimeout(realProps, AiTaskTypes.AUDIO));

        var method = AiTaskService.class.getDeclaredMethod("resultStorageKeys", String.class);
        method.setAccessible(true);
        String resultJson = """
                {
                  "item": {
                    "storageKey": "audio:1",
                    "video": {"storageKey": "video:dub"},
                    "subtitles": [{"storageKey": "subtitle:target"}],
                    "sourceSubtitles": [{"storageKey": "subtitle:source"}]
                  },
                  "items": [
                    {
                      "storageKey": "audio:1",
                      "video": {"storageKey": "video:dub"},
                      "subtitles": [{"storageKey": "subtitle:target"}],
                      "sourceSubtitles": [{"storageKey": "subtitle:source"}]
                    },
                    {"storageKey": "audio:2"}
                  ]
                }
                """;
        List<String> keys = (List<String>) method.invoke(service, resultJson);
        Assertions.assertEquals(List.of("audio:1", "video:dub", "subtitle:target", "subtitle:source", "audio:2"), keys);
    }

    /**
     * 音频多维计费：4 种模式预扣/确定性扣费、按秒多退少补（durationSettlement）、按 Token 结算（tokenSettlement）以及 Evolink cost.cny 最高优先级。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldCalculateAndSettleAllAudioBillingModesWithEvolinkCostPriority() throws Exception {
        Class<?> resolvedModelClass = Class.forName("com.novanovastudio.service.AiTaskService$ResolvedModel");
        var ctor = resolvedModelClass.getDeclaredConstructor(
                AiTaskDtos.AiChannelConfig.class, String.class, String.class, java.math.BigDecimal.class,
                String.class, List.class, VideoBillingConfiguration.class,
                boolean.class, String.class, JSONObject.class,
                boolean.class, Map.class,
                boolean.class, Map.class,
                com.novanovastudio.dto.ImageBillingConfiguration.class,
                com.novanovastudio.dto.TextBillingConfiguration.class,
                boolean.class,
                com.novanovastudio.dto.AudioBillingConfiguration.class);
        ctor.setAccessible(true);

        var calcMethod = AiTaskService.class.getDeclaredMethod(
                "calculateTaskCredits", AiTaskDtos.CreateAiTaskRequest.class, resolvedModelClass);
        calcMethod.setAccessible(true);

        var settleMethod = AiTaskService.class.getDeclaredMethod(
                "settleMediaTokenBillingIfNeeded",
                AiGenerationTask.class, AiTaskDtos.CreateAiTaskRequest.class, resolvedModelClass, JSONObject.class);
        settleMethod.setAccessible(true);

        AiTaskDtos.AiChannelConfig evolink = new AiTaskDtos.AiChannelConfig(
                "evo-ch", "Evolink", "https://api.evolink.ai/v1", "sk-test", "evolink",
                List.of("seed-audio-1.5"), Map.of(),
                new java.math.BigDecimal("10"), java.math.BigDecimal.ONE,
                "round", 2, false, 5, null, null, null, null, null, null, true);
        AiTaskDtos.AiChannelConfig other = new AiTaskDtos.AiChannelConfig(
                "mm-ch", "MiniMax", "https://api.minimax.io/v1", "sk-test", "minimax",
                List.of("speech-02-hd"));

        var secondCfg = new com.novanovastudio.dto.AudioBillingConfiguration(
                "second", new java.math.BigDecimal("2"), null, null, null, new java.math.BigDecimal("3"));
        var tokenCfg = new com.novanovastudio.dto.AudioBillingConfiguration(
                "token", null, new java.math.BigDecimal("100"), new java.math.BigDecimal("500"), null, null);
        var charCfg = new com.novanovastudio.dto.AudioBillingConfiguration(
                "character", null, null, null, new java.math.BigDecimal("1000"), null);

        Object genModel = ctor.newInstance(other, "speech-02-hd", "mc-1", new java.math.BigDecimal("5"),
                "generation", List.of(), null, false, "default", new JSONObject(),
                false, Map.of(), false, null, null, null, false, null);
        Object secondModel = ctor.newInstance(evolink, "seed-audio-1.5", "mc-2", java.math.BigDecimal.ZERO,
                "second", List.of(), null, false, "default", new JSONObject(),
                false, Map.of(), false, null, null, null, false, secondCfg);
        Object tokenModel = ctor.newInstance(other, "speech-02-hd", "mc-3", java.math.BigDecimal.ZERO,
                "token", List.of(), null, false, "default", new JSONObject(),
                false, Map.of(), false, null, null, null, false, tokenCfg);
        Object charModel = ctor.newInstance(other, "speech-02-hd", "mc-4", java.math.BigDecimal.ZERO,
                "character", List.of(), null, false, "default", new JSONObject(),
                false, Map.of(), false, null, null, null, false, charCfg);

        var genReq = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.AUDIO, "你好", "mm-ch::speech-02-hd", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);
        var secReqWithDur = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.AUDIO, "你好", "evo-ch::seed-audio-1.5",
                Map.of("sourceDurationSeconds", 4.1), List.of(), List.of(), AiTaskSources.CANVAS);
        var secReqNoDur = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.AUDIO, "你好", "evo-ch::seed-audio-1.5",
                Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);
        var charReq = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.AUDIO, "你好😀", "mm-ch::speech-02-hd",
                Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);

        // 1. 预扣与确定性扣费验证
        Assertions.assertEquals(0, new java.math.BigDecimal("5").compareTo((java.math.BigDecimal) calcMethod.invoke(service, genReq, genModel)));
        Assertions.assertEquals(0, new java.math.BigDecimal("10").compareTo((java.math.BigDecimal) calcMethod.invoke(service, secReqWithDur, secondModel)));
        Assertions.assertEquals(0, new java.math.BigDecimal("3").compareTo((java.math.BigDecimal) calcMethod.invoke(service, secReqNoDur, secondModel)));
        Assertions.assertEquals(0, new java.math.BigDecimal("0.52").compareTo((java.math.BigDecimal) calcMethod.invoke(service, genReq, tokenModel)));
        // 含 Emoji 长文本按 Unicode 码点计数（200 个 'a' + 50 个 '😀' = 250 码点，而非 UTF-16 长度 300）
        var emojiTokenReq = new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.AUDIO, " " + "a".repeat(200) + "😀".repeat(50) + " ",
                "mm-ch::speech-02-hd", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);
        Assertions.assertEquals(0, new java.math.BigDecimal("0.525").compareTo((java.math.BigDecimal) calcMethod.invoke(service, emojiTokenReq, tokenModel)));
        Assertions.assertEquals(0, new java.math.BigDecimal("0.3").compareTo((java.math.BigDecimal) calcMethod.invoke(service, charReq, charModel)));

        // 2. Evolink cost.cny 优先级高于音频按秒结算
        AiGenerationTask secondTask = new AiGenerationTask();
        secondTask.setId("task-audio-sec-1");
        secondTask.setUserId(7L);
        secondTask.setTaskType(AiTaskTypes.AUDIO);
        secondTask.setRequestData(JSON.toJSONString(Map.of("chargedCredits", "10")));
        when(creditService.settleMediaTaskCostUsage(
                eq(7L), eq("task-audio-sec-1"), eq(AiTaskTypes.AUDIO), eq(AiTaskSources.CANVAS),
                eq("seed-audio-1.5"), eq(new java.math.BigDecimal("10.000000")), eq(new java.math.BigDecimal("7.500000"))))
                .thenReturn(Mono.just(new java.math.BigDecimal("7.500000")));

        JSONObject costAndSeconds = JSON.parseObject("""
                {"usage":{"billedSeconds":12,"cost":{"cny":"0.75"}}}
                """);
        JSONObject costSettled = ((Mono<JSONObject>) settleMethod.invoke(service, secondTask, secReqWithDur, secondModel, costAndSeconds)).block();
        Assertions.assertNotNull(costSettled.getJSONObject("costSettlement"));
        Assertions.assertNull(costSettled.getJSONObject("durationSettlement"));
        verify(creditService, never()).settleMediaTaskDurationUsage(anyLong(), anyString(), anyString(), anyString(), anyString(), any(), any(), org.mockito.ArgumentMatchers.anyBoolean());

        // 3. 无 cost.cny 时按秒多退少补（billedSeconds=12 -> 24 积分）
        when(creditService.settleMediaTaskDurationUsage(
                eq(7L), eq("task-audio-sec-1"), eq(AiTaskTypes.AUDIO), eq(AiTaskSources.CANVAS),
                eq("seed-audio-1.5"), eq(new java.math.BigDecimal("10.000000")), eq(new java.math.BigDecimal("24.000000")), eq(false)))
                .thenReturn(Mono.just(new java.math.BigDecimal("24.000000")));
        JSONObject onlySeconds = JSON.parseObject("""
                {"usage":{"billedSeconds":12}}
                """);
        JSONObject durSettled = ((Mono<JSONObject>) settleMethod.invoke(service, secondTask, secReqWithDur, secondModel, onlySeconds)).block();
        JSONObject ds = durSettled.getJSONObject("durationSettlement");
        Assertions.assertNotNull(ds);
        Assertions.assertEquals("24", ds.getString("actualCredits"));
        Assertions.assertEquals("14", ds.getString("deltaCredits"));
        Assertions.assertEquals("12", ds.getString("billedSeconds"));
        Assertions.assertEquals(false, ds.getBoolean("durationEstimated"));

        // 4. 缺失时长标记 durationEstimated = true 并保留预扣
        when(creditService.settleMediaTaskDurationUsage(
                eq(7L), eq("task-audio-sec-1"), eq(AiTaskTypes.AUDIO), eq(AiTaskSources.CANVAS),
                eq("seed-audio-1.5"), eq(new java.math.BigDecimal("10.000000")), eq(new java.math.BigDecimal("10.000000")), eq(true)))
                .thenReturn(Mono.just(new java.math.BigDecimal("10.000000")));
        JSONObject noDuration = new JSONObject();
        JSONObject estSettled = ((Mono<JSONObject>) settleMethod.invoke(service, secondTask, secReqWithDur, secondModel, noDuration)).block();
        Assertions.assertEquals(true, estSettled.getJSONObject("durationSettlement").getBoolean("durationEstimated"));
        Assertions.assertNull(estSettled.getJSONObject("durationSettlement").get("billedSeconds"));

        // 5. 按 Token 结算写入 tokenSettlement
        AiGenerationTask tokenTask = new AiGenerationTask();
        tokenTask.setId("task-audio-tok-1");
        tokenTask.setUserId(7L);
        tokenTask.setTaskType(AiTaskTypes.AUDIO);
        tokenTask.setRequestData(JSON.toJSONString(Map.of("chargedCredits", "0.52")));
        when(creditService.settleMediaTaskTokenUsage(
                eq(7L), eq("task-audio-tok-1"), eq(AiTaskTypes.AUDIO), eq(AiTaskSources.CANVAS),
                eq("speech-02-hd"), eq(new java.math.BigDecimal("0.520000")), eq(new java.math.BigDecimal("1.030000")),
                eq(300L), eq(2000L), eq(false)))
                .thenReturn(Mono.just(new java.math.BigDecimal("1.030000")));
        JSONObject withUsage = JSON.parseObject("""
                {"usage":{"inputTokens":300,"outputTokens":2000,"totalTokens":2300}}
                """);
        JSONObject tokSettled = ((Mono<JSONObject>) settleMethod.invoke(service, tokenTask, genReq, tokenModel, withUsage)).block();
        Assertions.assertEquals("1.03", tokSettled.getJSONObject("tokenSettlement").getString("actualCredits"));
        Assertions.assertEquals(false, tokSettled.getJSONObject("tokenSettlement").getBoolean("tokenEstimated"));
    }

}
