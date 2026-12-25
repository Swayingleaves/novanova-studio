package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.TeamTestSupport;
import com.novanovastudio.agent.AgentTaskOrchestrator;
import com.novanovastudio.ai.AiProviderAdapter;
import com.novanovastudio.ai.AiProviderAdapterRegistry;
import com.novanovastudio.ai.AiTaskSources;
import com.novanovastudio.ai.AiTaskTypes;
import com.novanovastudio.ai.TextTaskUsageSupport;
import com.novanovastudio.ai.provider.CustomProviderAdapter;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.entity.AiGenerationTask;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import com.novanovastudio.task.AiTaskEventPublisher;
import com.novanovastudio.task.AiTaskQueue;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * 文本任务（AiTaskTypes.TEXT）余额前置校验与按 Token 实时计费单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-17 20:40
 */
class AiTaskTextTokenBillingTest {

    private AiTaskRepository repository;
    private CurrentUserProvider currentUserProvider;
    private PersistenceService persistenceService;

    private ChannelModelConfigService channelModelConfigService;
    private AiTaskEventPublisher eventPublisher;
    private AiTaskQueue taskQueue;
    private AiProviderAdapterRegistry adapterRegistry;
    private AiProviderAdapter providerAdapter;
    private CreditService creditService;
    private TextTokenBillingService textTokenBillingService;
    private AiTaskService service;

    @BeforeEach
    void setUp() {
        repository = mock(AiTaskRepository.class);
        currentUserProvider = mock(CurrentUserProvider.class);
        NovanovaProperties properties = mock(NovanovaProperties.class);
        persistenceService = mock(PersistenceService.class);
        channelModelConfigService = mock(ChannelModelConfigService.class);
        MediaAccessService mediaAccessService = mock(MediaAccessService.class);
        eventPublisher = mock(AiTaskEventPublisher.class);
        taskQueue = mock(AiTaskQueue.class);
        ModelTaskExecutionDispatcher dispatcher = mock(ModelTaskExecutionDispatcher.class);
        AgentTaskOrchestrator orchestrator = mock(AgentTaskOrchestrator.class);
        adapterRegistry = mock(AiProviderAdapterRegistry.class);
        CustomProviderAdapter customProviderAdapter = mock(CustomProviderAdapter.class);
        creditService = mock(CreditService.class);
        TransactionalOperator transactionalOperator = mock(TransactionalOperator.class);
        textTokenBillingService = new TextTokenBillingService(creditService);

        service = new AiTaskService(
                TeamTestSupport.taskScope(),
                repository,
                currentUserProvider,
                properties,
                persistenceService,
                channelModelConfigService,
                null,
                mediaAccessService,
                eventPublisher,
                taskQueue,
                dispatcher,
                orchestrator,
                adapterRegistry,
                customProviderAdapter,
                creditService,
                transactionalOperator);
        service.setTextTokenBillingService(textTokenBillingService);

        AiTaskDtos.AiChannelConfig channel = new AiTaskDtos.AiChannelConfig(
                "channel-1", "文本渠道", "https://example.com", "key", "openai", List.of("paid-text", "free-text"));
        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(7L));
        when(channelModelConfigService.getPlatformAiChannels()).thenReturn(Mono.just(List.of(channel)));
        when(channelModelConfigService.getPlatformModelConfigs()).thenReturn(Mono.just(List.of(
                modelConfig("cfg-free", "free-text", true, TextBillingConfiguration.zero()),
                modelConfig("cfg-paid", "paid-text", false, new TextBillingConfiguration(
                        new BigDecimal("2"), new BigDecimal("8"), new BigDecimal("0.5"), null)))));

        providerAdapter = mock(AiProviderAdapter.class);
        when(adapterRegistry.resolve(any(AiTaskDtos.AiChannelConfig.class), eq(AiTaskTypes.TEXT))).thenReturn(providerAdapter);
        when(mediaAccessService.signJson(any(), any())).thenAnswer(invocation -> Mono.just(invocation.getArgument(0)));
        when(repository.createTask(any(AiGenerationTask.class))).thenReturn(Mono.empty());
        when(creditService.chargeTask(anyLong(), anyString(), any(BigDecimal.class), anyString(), any())).thenReturn(Mono.empty());
        when(creditService.chargeRefundedTask(anyLong(), anyString(), anyString())).thenReturn(Mono.empty());
        when(creditService.refundTask(anyLong(), anyString(), anyString())).thenReturn(Mono.empty());
        when(transactionalOperator.transactional(org.mockito.ArgumentMatchers.<Mono<Object>>any()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(repository.updateTaskIfNotTerminal(anyString(), any(), org.mockito.ArgumentMatchers.nullable(String.class)))
                .thenReturn(Mono.just(true));
        when(eventPublisher.publish(anyLong(), any(AiTaskDtos.AiTaskEvent.class))).thenReturn(Mono.empty());
        when(taskQueue.enqueue(anyString())).thenReturn(Mono.empty());
        when(repository.getTask(eq(7L), anyString())).thenAnswer(invocation -> Mono.just(buildTask(
                invocation.getArgument(1), "paid-text", "cfg-paid",
                new AiTaskDtos.CreateAiTaskRequest(AiTaskTypes.TEXT, "写一段剧本", "channel-1::paid-text", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS))));
    }

    @Test
    void shouldRejectPaidTextTaskCreationWhenBalanceInsufficient() {
        when(creditService.requirePositiveBalance(7L, "cfg-paid", "画布文本生成"))
                .thenReturn(Mono.error(new BusinessException(ErrorCode.BUSINESS_ERROR, "积分不足，无法执行画布文本生成")));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.TEXT, "生成分镜脚本", "channel-1::paid-text", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);

        BusinessException error = Assertions.assertThrows(BusinessException.class, () -> service.createTask(request).block());
        Assertions.assertTrue(error.getMessage().contains("积分不足"));
        verify(repository, never()).createTask(any());
    }

    @Test
    void shouldSettleTextTaskUsingProviderUsageAndWriteTokenUsageSummary() {
        when(creditService.requirePositiveBalance(7L, "cfg-paid", "画布文本生成")).thenReturn(Mono.empty());
        when(creditService.chargeTokenUsage(
                eq(7L), eq("cfg-paid"), eq("paid-text"), eq(AiTaskSources.CANVAS),
                anyString(), eq("task:task-paid-1"), any(BigDecimal.class),
                eq(1_000_000L), eq(500_000L), eq(400_000L), eq(0L), eq(false)))
                .thenAnswer(invocation -> Mono.just(invocation.getArgument(6)));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.TEXT, "写一段旁白", "channel-1::paid-text", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);
        AiGenerationTask queued = buildTask("task-paid-1", "paid-text", "cfg-paid", request);
        when(repository.getTaskById("task-paid-1")).thenReturn(Mono.just(queued));
        when(repository.markTaskRunningIfExecutable("task-paid-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-paid-1")).thenReturn(Mono.just(false));
        when(providerAdapter.execute(any())).thenAnswer(invocation -> {
            JSONObject result = new JSONObject();
            result.put("content", "生成的文本结果");
            TextTaskUsageSupport.attachUsage(result, new TextTaskUsageSupport.TextTaskUsage(1_000_000L, 500_000L, 400_000L, 0L, 1_500_000L));
            return Mono.just(result);
        });

        service.executeQueuedTask("task-paid-1").block();

        ArgumentCaptor<Map<String, Object>> valuesCaptor = ArgumentCaptor.forClass(Map.class);
        ArgumentCaptor<String> resultCaptor = ArgumentCaptor.forClass(String.class);
        verify(repository).updateTaskIfNotTerminal(eq("task-paid-1"), valuesCaptor.capture(), resultCaptor.capture());
        Assertions.assertEquals("success", valuesCaptor.getValue().get("status"));
        JSONObject storedResult = JSON.parseObject(resultCaptor.getValue());
        JSONObject tokenUsage = storedResult.getJSONObject("tokenUsage");
        Assertions.assertNotNull(tokenUsage);
        Assertions.assertEquals(1_000_000L, tokenUsage.getLongValue("inputTokens"));
        Assertions.assertEquals(500_000L, tokenUsage.getLongValue("outputTokens"));
        Assertions.assertEquals(400_000L, tokenUsage.getLongValue("cachedTokens"));
        Assertions.assertEquals(1_500_000L, tokenUsage.getLongValue("totalTokens"));
        Assertions.assertFalse(tokenUsage.getBooleanValue("estimated"));
        // (600_000*2 + 400_000*0.5 + 500_000*8) / 1_000_000 = 1.2 + 0.2 + 4.0 = 5.4
        Assertions.assertEquals("5.4", tokenUsage.getString("consumedCredits"));
    }

    @Test
    void shouldFallbackToEstimatedTokensWhenProviderOmitsUsage() {
        when(creditService.requirePositiveBalance(7L, "cfg-paid", "画布文本生成")).thenReturn(Mono.empty());
        when(creditService.chargeTokenUsage(
                eq(7L), eq("cfg-paid"), eq("paid-text"), eq(AiTaskSources.CANVAS),
                anyString(), eq("task:task-est-1"), any(BigDecimal.class),
                anyLong(), anyLong(), eq(0L), eq(0L), eq(true)))
                .thenAnswer(invocation -> Mono.just(invocation.getArgument(6)));

        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.TEXT, "请生成一段小猫玩耍的脚本", "channel-1::paid-text", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);
        AiGenerationTask queued = buildTask("task-est-1", "paid-text", "cfg-paid", request);
        when(repository.getTaskById("task-est-1")).thenReturn(Mono.just(queued));
        when(repository.markTaskRunningIfExecutable("task-est-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-est-1")).thenReturn(Mono.just(false));
        when(providerAdapter.execute(any())).thenReturn(Mono.just(new JSONObject(Map.of("content", "一只橘猫在阳光下追逐毛线球。"))));

        service.executeQueuedTask("task-est-1").block();

        ArgumentCaptor<Map<String, Object>> valuesCaptor = ArgumentCaptor.forClass(Map.class);
        ArgumentCaptor<String> resultCaptor = ArgumentCaptor.forClass(String.class);
        verify(repository).updateTaskIfNotTerminal(eq("task-est-1"), valuesCaptor.capture(), resultCaptor.capture());
        Assertions.assertEquals("success", valuesCaptor.getValue().get("status"));
        JSONObject tokenUsage = JSON.parseObject(resultCaptor.getValue()).getJSONObject("tokenUsage");
        Assertions.assertNotNull(tokenUsage);
        Assertions.assertTrue(tokenUsage.getBooleanValue("estimated"));
        Assertions.assertTrue(tokenUsage.getLongValue("inputTokens") > 0L);
        Assertions.assertTrue(tokenUsage.getLongValue("outputTokens") > 0L);
    }

    @Test
    void shouldAllowFreeTextModelWithoutCharging() {
        AiTaskDtos.CreateAiTaskRequest request = new AiTaskDtos.CreateAiTaskRequest(
                AiTaskTypes.TEXT, "免费文本生成", "channel-1::free-text", Map.of(), List.of(), List.of(), AiTaskSources.CANVAS);
        AiGenerationTask queued = buildTask("task-free-1", "free-text", "cfg-free", request);
        when(repository.getTask(7L, "task-free-1")).thenReturn(Mono.just(queued));
        when(repository.getTaskById("task-free-1")).thenReturn(Mono.just(queued));
        when(repository.markTaskRunningIfExecutable("task-free-1")).thenReturn(Mono.just(true));
        when(eventPublisher.isCancelRequested("task-free-1")).thenReturn(Mono.just(false));
        when(providerAdapter.execute(any())).thenReturn(Mono.just(new JSONObject(Map.of("content", "免费输出"))));

        AiTaskDtos.AiGenerationTaskResponse created = service.createTask(request).block();
        Assertions.assertNotNull(created);
        service.executeQueuedTask("task-free-1").block();

        verify(creditService, never()).requirePositiveBalance(anyLong(), anyString(), anyString());
        verify(creditService, never()).chargeTokenUsage(
                anyLong(), anyString(), anyString(), anyString(), anyString(), anyString(),
                any(BigDecimal.class), anyLong(), anyLong(), anyLong(), anyLong(), anyBoolean());
    }

    private static PersistenceDtos.ModelConfig modelConfig(String id, String modelName, boolean isDefault, TextBillingConfiguration billing) {
        return new PersistenceDtos.ModelConfig(
                id, "channel-1", modelName, AiTaskTypes.TEXT, List.of(), isDefault, 0, BigDecimal.ZERO,
                true, "high", "token", 1, new JSONObject(), null, null, null, false, null,
                0L, false, null, null, true, null, null, billing);
    }

    private static AiGenerationTask buildTask(String id, String model, String modelConfigId, AiTaskDtos.CreateAiTaskRequest request) {
        AiGenerationTask task = new AiGenerationTask();
        task.setId(id);
        task.setUserId(7L);
        task.setTaskType(AiTaskTypes.TEXT);
        task.setModel(model);
        task.setProvider("文本渠道");
        task.setModelConfigId(modelConfigId);
        task.setStatus("pending");
        task.setProgress(0);
        task.setRequestData(JSON.toJSONString(request));
        task.setResultData("{}");
        return task;
    }
}
