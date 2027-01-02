package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.AudioBillingConfiguration;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.AiTaskRepository;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.TeamRepository;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import reactor.core.publisher.Mono;

/**
 * 音频模型多维计费配置归一化与持久化单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-02 23:25
 */
@ExtendWith(MockitoExtension.class)
class ChannelModelConfigServiceTest {

    /** 业务仓储。 */
    @Mock
    private PersistenceRepository repository;

    /** AI 任务仓储。 */
    @Mock
    private AiTaskRepository aiTaskRepository;

    /** 外部 HTTP 客户端。 */
    @Mock
    private AiHttpClient aiHttpClient;

    /** 平台配置属性。 */
    @Mock
    private NovanovaProperties properties;

    /** 模型任务调度器。 */
    @Mock
    private ModelTaskExecutionDispatcher modelTaskExecutionDispatcher;

    /** 待测渠道模型配置服务。 */
    private ChannelModelConfigService service;

    @BeforeEach
    void setUp() {
        TeamRepository teamRepository = com.novanovastudio.TeamTestSupport.teamRepository();
        service = new ChannelModelConfigService(
                repository, teamRepository, aiTaskRepository, aiHttpClient, properties, modelTaskExecutionDispatcher);
    }

    /**
     * 音频模型配置按秒/按Token/按万字符计费时应同步 creditUnit 并序列化落库；反序列化应还原配置。
     */
    @Test
    void shouldNormalizeAndPersistAudioBillingConfiguration() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"seed-audio-1.5\",\"speech-02-hd\"]");
        channel.setApiFormat("evolink");
        when(repository.getPlatformAiChannel("ch-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        AudioBillingConfiguration secondCfg = new AudioBillingConfiguration(
                "SECOND", new BigDecimal("1.5"), new BigDecimal("99"), null, null, new BigDecimal("2"));
        var createReq = new PersistenceDtos.CreateModelConfigRequest(
                "ch-1", "seed-audio-1.5", "audio", List.of("text-to-speech"),
                0, BigDecimal.ZERO, false, "default", "generation", 1, null,
                null, null, null, false, null, false, null,
                null, true, null, null, false, null, secondCfg);

        PersistenceDtos.ModelConfig created = service.createModelConfig(createReq).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals("second", created.creditUnit());
        Assertions.assertNotNull(created.audioBillingConfiguration());
        Assertions.assertEquals("second", created.audioBillingConfiguration().billingUnit());
        Assertions.assertEquals(0, new BigDecimal("1.5").compareTo(created.audioBillingConfiguration().creditsPerSecond()));
        Assertions.assertNull(created.audioBillingConfiguration().inputCreditsPerMillion());
        Assertions.assertEquals(0, new BigDecimal("2").compareTo(created.audioBillingConfiguration().minimumPreChargeCredits()));

        ArgumentCaptor<PersistenceRecords.UserAiModelConfigRecord> captor =
                ArgumentCaptor.forClass(PersistenceRecords.UserAiModelConfigRecord.class);
        verify(repository).createPlatformAiModelConfig(captor.capture());
        Assertions.assertEquals("second", captor.getValue().getCreditUnit());
        AudioBillingConfiguration parsed = JSON.parseObject(captor.getValue().getAudioBillingConfiguration(), AudioBillingConfiguration.class);
        Assertions.assertEquals("second", parsed.effectiveBillingUnit());
    }

    /**
     * 纯按次且无扩展字段的音频计费配置应归一化为 null，creditUnit 保持 generation。
     */
    @Test
    void shouldCollapseEmptyGenerationAudioBillingConfigurationToNull() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"speech-02-hd\"]");
        when(repository.getPlatformAiChannel("ch-1")).thenReturn(Mono.just(channel));
        when(repository.createPlatformAiModelConfig(any(PersistenceRecords.UserAiModelConfigRecord.class))).thenReturn(Mono.empty());

        AudioBillingConfiguration generationCfg = new AudioBillingConfiguration("generation", null, null, null, null, null);
        var createReq = new PersistenceDtos.CreateModelConfigRequest(
                "ch-1", "speech-02-hd", "audio", List.of("text-to-speech"),
                0, new BigDecimal("3"), false, "default", "generation", 1, null,
                null, null, null, false, null, false, null,
                null, true, null, null, false, null, generationCfg);

        PersistenceDtos.ModelConfig created = service.createModelConfig(createReq).block();
        Assertions.assertNotNull(created);
        Assertions.assertEquals("generation", created.creditUnit());
        Assertions.assertNull(created.audioBillingConfiguration());
    }

    /**
     * 非音频模型传入音频计费配置、非法 billingUnit 或负数单价均应被拒绝。
     */
    @Test
    void shouldRejectInvalidAudioBillingConfiguration() {
        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setModels("[\"gpt-image-1\",\"speech-02-hd\"]");
        when(repository.getPlatformAiChannel("ch-1")).thenReturn(Mono.just(channel));

        AudioBillingConfiguration charCfg = new AudioBillingConfiguration(
                "character", null, null, null, new BigDecimal("50"), null);
        var imageReq = new PersistenceDtos.CreateModelConfigRequest(
                "ch-1", "gpt-image-1", "image", List.of("text-to-image"),
                0, BigDecimal.ONE, false, "default", "generation", 1, null,
                null, null, null, false, null, false, null,
                null, true, null, null, false, null, charCfg);
        Assertions.assertThrows(BusinessException.class, () -> service.createModelConfig(imageReq).block());

        AudioBillingConfiguration negativeCfg = new AudioBillingConfiguration(
                "second", new BigDecimal("-1"), null, null, null, null);
        var negReq = new PersistenceDtos.CreateModelConfigRequest(
                "ch-1", "speech-02-hd", "audio", List.of("text-to-speech"),
                0, BigDecimal.ZERO, false, "default", "generation", 1, null,
                null, null, null, false, null, false, null,
                null, true, null, null, false, null, negativeCfg);
        Assertions.assertThrows(BusinessException.class, () -> service.createModelConfig(negReq).block());

        AudioBillingConfiguration badUnitCfg = new AudioBillingConfiguration(
                "minute", null, null, null, null, null);
        var badReq = new PersistenceDtos.CreateModelConfigRequest(
                "ch-1", "speech-02-hd", "audio", List.of("text-to-speech"),
                0, BigDecimal.ZERO, false, "default", "generation", 1, null,
                null, null, null, false, null, false, null,
                null, true, null, null, false, null, badUnitCfg);
        Assertions.assertThrows(BusinessException.class, () -> service.createModelConfig(badReq).block());
    }
}
