package com.novanovastudio.service;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.novanovastudio.agent.AgentTaskOrchestrator;
import com.novanovastudio.ai.AiProviderAdapterRegistry;
import com.novanovastudio.ai.provider.CustomProviderAdapter;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.task.AiTaskEventPublisher;
import com.novanovastudio.task.AiTaskQueue;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Mono;

/**
 * AI模型目录访问权限测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-24 23:09
 */
class AiTaskModelAccessTest {

    /**
     * 未登录用户查询模型目录时应被拒绝，并且不得读取平台模型配置。
     *
     * @return void 无返回值
     */
    @Test
    void shouldRejectModelCatalogRequestWithoutAuthenticatedUser() {
        PersistenceService persistenceService = mock(PersistenceService.class);
        org.mockito.Mockito.when(persistenceService.requireTaskStorageEligible(org.mockito.ArgumentMatchers.anyLong())).thenReturn(reactor.core.publisher.Mono.empty());
        AiTaskService service = new AiTaskService(com.novanovastudio.TeamTestSupport.taskScope(), mock(AiTaskRepository.class), new CurrentUserProvider(), mock(NovanovaProperties.class), persistenceService, mock(ChannelModelConfigService.class), null, com.novanovastudio.MediaAccessTestSupport.echo(), mock(AiTaskEventPublisher.class), mock(AiTaskQueue.class), mock(ModelTaskExecutionDispatcher.class), mock(AgentTaskOrchestrator.class), mock(AiProviderAdapterRegistry.class), mock(CustomProviderAdapter.class), mock(CreditService.class), mock(TransactionalOperator.class));

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> service.listModels().block());

        Assertions.assertEquals(ErrorCode.TOKEN_INVALID, exception.getCode());
        verifyNoInteractions(persistenceService);
    }

    /**
     * 模型目录应仅对开启实扣结算的 Evolink 渠道图片/视频模型标记 actualCostSettlement=true。
     *
     * @return void 无返回值
     */
    @Test
    void shouldExposeActualCostSettlementOnlyForEnabledEvolinkImageAndVideoModels() {
        ChannelModelConfigService channelModelConfigService = mock(ChannelModelConfigService.class);
        AiTaskDtos.AiChannelConfig evolinkOn = new AiTaskDtos.AiChannelConfig(
                "ch-evo-on", "海外", "https://api.evolink.ai/v1", "sk-test", "evolink",
                List.of("img-on", "vid-on", "txt-on", "aud-on", "img-custom"), Map.of(),
                BigDecimal.TEN, BigDecimal.ONE, "round", 2, true, 60,
                null, null, null, null, "idle", null, true);
        AiTaskDtos.AiChannelConfig evolinkOff = new AiTaskDtos.AiChannelConfig(
                "ch-evo-off", "海外关", "https://api.evolink.ai/v1", "sk-test", "evolink",
                List.of("img-off"), Map.of(),
                BigDecimal.TEN, BigDecimal.ONE, "round", 2, true, 60,
                null, null, null, null, "idle", null, false);
        AiTaskDtos.AiChannelConfig evolinkZeroRate = new AiTaskDtos.AiChannelConfig(
                "ch-evo-zero-rate", "海外零汇率", "https://api.evolink.ai/v1", "sk-test", "evolink",
                List.of("img-zero-rate"), Map.of(),
                BigDecimal.ZERO, BigDecimal.ONE, "round", 2, true, 60,
                null, null, null, null, "idle", null, true);
        AiTaskDtos.AiChannelConfig evolinkZeroMultiplier = new AiTaskDtos.AiChannelConfig(
                "ch-evo-zero-mult", "海外零倍率", "https://api.evolink.ai/v1", "sk-test", "evolink",
                List.of("img-zero-mult"), Map.of(),
                BigDecimal.TEN, BigDecimal.ZERO, "round", 2, true, 60,
                null, null, null, null, "idle", null, true);
        AiTaskDtos.AiChannelConfig evolinkMixedCaseNullPricing = new AiTaskDtos.AiChannelConfig(
                "ch-evo-mixed", "海外混合大小写", "https://api.evolink.ai/v1", "sk-test", "EvoLink",
                List.of("img-mixed"), Map.of(),
                null, null, "round", 2, true, 60,
                null, null, null, null, "idle", null, true);
        AiTaskDtos.AiChannelConfig openaiChannel = new AiTaskDtos.AiChannelConfig(
                "ch-openai", "OpenAI", "https://api.openai.com/v1", "sk-test", "openai",
                List.of("img-openai"), Map.of(),
                BigDecimal.TEN, BigDecimal.ONE, "round", 2, true, 60,
                null, null, null, null, "idle", null, true);

        List<PersistenceDtos.ModelConfig> configs = List.of(
                modelConfig("m1", "ch-evo-on", "img-on", "image", true, false),
                modelConfig("m2", "ch-evo-on", "vid-on", "video", true, false),
                modelConfig("m3", "ch-evo-on", "txt-on", "text", true, false),
                modelConfig("m4", "ch-evo-on", "aud-on", "audio", true, false),
                modelConfig("m5", "ch-evo-on", "img-custom", "image", false, true),
                modelConfig("m6", "ch-evo-off", "img-off", "image", false, false),
                modelConfig("m7", "ch-evo-zero-rate", "img-zero-rate", "image", false, false),
                modelConfig("m8", "ch-evo-zero-mult", "img-zero-mult", "image", false, false),
                modelConfig("m9", "ch-evo-mixed", "img-mixed", "image", false, false),
                modelConfig("m10", "ch-openai", "img-openai", "image", false, false));

        org.mockito.Mockito.when(channelModelConfigService.getPlatformAiChannels())
                .thenReturn(Mono.just(List.of(evolinkOn, evolinkOff, evolinkZeroRate, evolinkZeroMultiplier, evolinkMixedCaseNullPricing, openaiChannel)));
        org.mockito.Mockito.when(channelModelConfigService.getPlatformModelConfigs())
                .thenReturn(Mono.just(configs));

        AiTaskService service = new AiTaskService(com.novanovastudio.TeamTestSupport.taskScope(), mock(AiTaskRepository.class), new CurrentUserProvider(), mock(NovanovaProperties.class), mock(PersistenceService.class), channelModelConfigService, null, com.novanovastudio.MediaAccessTestSupport.echo(), mock(AiTaskEventPublisher.class), mock(AiTaskQueue.class), mock(ModelTaskExecutionDispatcher.class), mock(AgentTaskOrchestrator.class), mock(AiProviderAdapterRegistry.class), mock(CustomProviderAdapter.class), mock(CreditService.class), mock(TransactionalOperator.class));

        AiTaskDtos.AiModelListResponse response = service.listModels()
                .contextWrite(context -> context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY, new CurrentUser(1L, "user@example.com", "user", 1)))
                .block();

        Assertions.assertNotNull(response);
        Map<String, Boolean> flagByModel = response.models().stream()
                .collect(java.util.stream.Collectors.toMap(AiTaskDtos.AiModelOption::value, AiTaskDtos.AiModelOption::actualCostSettlement));
        Assertions.assertEquals(Boolean.TRUE, flagByModel.get("ch-evo-on::img-on"));
        Assertions.assertEquals(Boolean.TRUE, flagByModel.get("ch-evo-on::vid-on"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-evo-on::txt-on"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-evo-on::aud-on"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-evo-on::img-custom"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-evo-off::img-off"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-evo-zero-rate::img-zero-rate"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-evo-zero-mult::img-zero-mult"));
        Assertions.assertEquals(Boolean.TRUE, flagByModel.get("ch-evo-mixed::img-mixed"));
        Assertions.assertEquals(Boolean.FALSE, flagByModel.get("ch-openai::img-openai"));

        String json = com.alibaba.fastjson2.JSON.toJSONString(response);
        Assertions.assertTrue(json.contains("\"actualCostSettlement\":true"));
        Assertions.assertTrue(json.contains("\"actualCostSettlement\":false"));
        Assertions.assertFalse(json.contains("apiKey"));
        Assertions.assertFalse(json.contains("baseUrl"));
        Assertions.assertFalse(json.contains("creditsPerYuan"));
        Assertions.assertFalse(json.contains("priceMultiplier"));
        Assertions.assertFalse(json.contains("evolinkCostSettlementEnabled"));
    }

    /**
     * 构造模型目录测试配置。
     */
    private static PersistenceDtos.ModelConfig modelConfig(String id, String channelId, String modelName, String modelType, boolean defaultModel, boolean isCustomModel) {
        return new PersistenceDtos.ModelConfig(
                id, channelId, modelName, modelType, List.of(), defaultModel, 0, new BigDecimal("2"),
                false, "high", "generation", 1, null, null, modelName,
                null, isCustomModel, Map.of(), 0L, false, null,
                null, true, null, null, null,
                false, null, null, false);
    }
}
