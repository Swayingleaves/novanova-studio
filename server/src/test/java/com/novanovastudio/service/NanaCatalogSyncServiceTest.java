package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.common.SensitiveDataCrypto;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ImageBillingConfiguration;
import com.novanovastudio.dto.NanaCatalogDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.StoryBibleDtos;
import com.novanovastudio.dto.TextBillingConfiguration;
import com.novanovastudio.dto.VideoBillingConfiguration;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.task.ModelTaskExecutionDispatcher;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * {@link NanaCatalogSyncService} 单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-20 12:05
 */
class NanaCatalogSyncServiceTest {

    @Test
    void convertsCnyToCreditsWithRoundingModes() {
        NanaCatalogDtos.PricingRule ceilRule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("100"), new BigDecimal("1.15"), "ceil", 0);
        assertEquals(0, new BigDecimal("16").compareTo(
                NanaCatalogSyncService.convertCnyToCredits(new BigDecimal("0.132"), ceilRule)));

        NanaCatalogDtos.PricingRule roundRule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("100"), new BigDecimal("1.0"), "round", 2);
        assertEquals(0, new BigDecimal("33.33").compareTo(
                NanaCatalogSyncService.convertCnyToCredits(new BigDecimal("0.33334"), roundRule)));

        NanaCatalogDtos.PricingRule noneRule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("100"), new BigDecimal("1.0"), "none", 2);
        assertEquals(0, new BigDecimal("33.334567").compareTo(
                NanaCatalogSyncService.convertCnyToCredits(new BigDecimal("0.33334567"), noneRule)));

        assertEquals(BigDecimal.ZERO,
                NanaCatalogSyncService.convertCnyToCredits(BigDecimal.ZERO, roundRule));
    }

    @Test
    void appliesVideoImageAndTextCatalogItemsWhilePreservingOperationalFields() {
        NanaCatalogDtos.PricingRule rule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("100"), new BigDecimal("1.0"), "round", 2);

        // 视频模型
        PersistenceRecords.UserAiModelConfigRecord videoRecord = new PersistenceRecords.UserAiModelConfigRecord();
        videoRecord.setModelName("doubao-seedance-2-0-260128");
        videoRecord.setModelType("video");
        videoRecord.setSortOrder(99);
        videoRecord.setDefaultModel(true);
        videoRecord.setRequestConcurrency(7);
        videoRecord.setDisplayName("自定义名称");
        NanaCatalogDtos.CatalogModelItem videoItem = new NanaCatalogDtos.CatalogModelItem(
                "doubao-seedance-2-0-260128",
                "官方Seedance",
                "官方描述",
                "bytedance",
                "video",
                "normal",
                List.of("default"),
                "default",
                "1",
                List.of("text-to-video", "image-to-video", "reference-to-video"),
                "seedance",
                null,
                false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "second", 4, 15, 9, 3, 2, null, null,
                        Map.of("text-to-video", Map.of("720p", "0.36"), "reference-to-video", Map.of("720p", "0.40")),
                        Map.of("720p", "0.52")),
                null,
                null);
        NanaCatalogSyncService.applyCatalogItemToRecord(videoRecord, videoItem, rule, false);
        assertEquals(99, videoRecord.getSortOrder());
        assertTrue(videoRecord.getDefaultModel());
        assertEquals(7, videoRecord.getRequestConcurrency());
        assertEquals("自定义名称", videoRecord.getDisplayName());
        assertEquals("second", videoRecord.getCreditUnit());
        VideoBillingConfiguration videoBilling = JSON.parseObject(
                videoRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals("seedance", videoBilling.videoProtocol());
        assertEquals(4, videoBilling.minimumDurationSeconds());
        assertEquals(15, videoBilling.maximumDurationSeconds());
        assertEquals(9, videoBilling.maximumReferenceImageCount());
        assertEquals(3, videoBilling.maximumReferenceVideoCount());
        assertEquals(2, videoBilling.maximumReferenceAudioCount());
        assertEquals(0, new BigDecimal("36").compareTo(videoBilling.resolveUnitPrice("text-to-video", "720p", false)));
        assertEquals(0, new BigDecimal("52").compareTo(videoBilling.resolveUnitPrice("reference-to-video", "720p", true)));

        // 图片模型
        PersistenceRecords.UserAiModelConfigRecord imageRecord = new PersistenceRecords.UserAiModelConfigRecord();
        imageRecord.setModelName("seedream-5-pro");
        imageRecord.setModelType("image");
        NanaCatalogDtos.CatalogModelItem imageItem = new NanaCatalogDtos.CatalogModelItem(
                "seedream-5-pro", "Seedream 5", null, null, "image", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-image", "image-to-image"), null, null, true,
                null,
                new NanaCatalogDtos.CatalogImagePricing(
                        "generation", "0.14", Map.of("1K", "0.14", "2K", "0.28"), null, null, null, null),
                null);
        NanaCatalogSyncService.applyCatalogItemToRecord(imageRecord, imageItem, rule, true);
        assertTrue(imageRecord.getConvertImageSizeToPixels());
        assertEquals(0, new BigDecimal("14").compareTo(imageRecord.getCreditCost()));
        ImageBillingConfiguration imageBilling = JSON.parseObject(
                imageRecord.getImageBillingConfiguration(), ImageBillingConfiguration.class);
        assertEquals(0, new BigDecimal("28").compareTo(imageBilling.resolutionPrices().get("2K")));

        // 文本模型（保留已有 storyBibleCapacity）
        PersistenceRecords.UserAiModelConfigRecord textRecord = new PersistenceRecords.UserAiModelConfigRecord();
        textRecord.setModelName("deepseek-flash");
        textRecord.setModelType("text");
        StoryBibleDtos.QuickConfiguration existingStory = new StoryBibleDtos.QuickConfiguration(5, 10, 1000, 10);
        textRecord.setTextBillingConfiguration(JSON.toJSONString(
                new TextBillingConfiguration(BigDecimal.ONE, BigDecimal.ONE, null, null, existingStory, null, null, null, null)));
        NanaCatalogDtos.CatalogModelItem textItem = new NanaCatalogDtos.CatalogModelItem(
                "deepseek-flash", null, null, null, "text", "normal",
                List.of("default"), "default", "1", List.of("chat"), null, "responses", null,
                null, null,
                new NanaCatalogDtos.CatalogTextPricing(
                        "2.1", "8.4", "0.042", null, 128000,
                        new NanaCatalogDtos.CatalogOffPeakPricing(
                                true, "Asia/Shanghai", List.of(1, 2, 3, 4, 5),
                                List.of(new NanaCatalogDtos.CatalogPeakWindow("09:00", "12:00")),
                                "1.05", "4.2", "0.021", null),
                        List.of(new NanaCatalogDtos.CatalogInputTier(
                                272000, "4.2", "12.6", null, null, "2.1", "6.3", null, null))));
        NanaCatalogSyncService.applyCatalogItemToRecord(textRecord, textItem, rule, true);
        TextBillingConfiguration textBilling = JSON.parseObject(
                textRecord.getTextBillingConfiguration(), TextBillingConfiguration.class);
        assertEquals("responses", textBilling.textProtocol());
        assertEquals(128000, textBilling.maxContextWindowTokens());
        assertNotNull(textBilling.storyBibleCapacity());
        assertEquals(0, new BigDecimal("210").compareTo(textBilling.inputCreditsPerMillion()));
        assertTrue(textBilling.offPeakPricing().isEnabled());
        assertEquals(1, textBilling.inputLengthTiers().size());
        assertEquals(272000, textBilling.inputLengthTiers().get(0).minInputTokens());
    }

    @Test
    void syncChannelHandlesFailurePendingRemovalAndDefaultAlerts() {
        PersistenceRepository repository = mock(PersistenceRepository.class);
        AiHttpClient aiHttpClient = mock(AiHttpClient.class);
        ModelTaskExecutionDispatcher dispatcher = mock(ModelTaskExecutionDispatcher.class);
        NovanovaProperties properties = new NovanovaProperties();
        properties.getApp().setSecretKey("test-secret-key-for-nana-sync-0123456789");
        NanaCatalogSyncService service = new NanaCatalogSyncService(repository, aiHttpClient, properties, dispatcher);

        PersistenceRecords.UserAiChannelRecord channel = new PersistenceRecords.UserAiChannelRecord();
        channel.setChannelId("ch-1");
        channel.setApiFormat("nana");
        channel.setBaseUrl("https://relay.example.com/v1");
        channel.setApiKeyEncrypted(SensitiveDataCrypto.encrypt("sk-test", properties.getApp().getSecretKey()));
        channel.setCatalogVersion("v1");
        channel.setCatalogSnapshot("{\"success\":true,\"catalog_version\":\"v1\",\"data\":[]}");
        channel.setAutoSyncEnabled(false);
        channel.setCreditsPerYuan(new BigDecimal("100"));
        channel.setPriceMultiplier(BigDecimal.ONE);
        channel.setPriceRoundingMode("round");
        channel.setPriceRoundingScale(2);

        when(repository.getPlatformAiChannel("ch-1")).thenReturn(Mono.just(channel));
        when(repository.updateChannelSyncState(any())).thenReturn(Mono.just(1L));
        when(repository.updatePlatformAiModelConfig(any())).thenReturn(Mono.just(1L));
        when(dispatcher.refresh(anyString())).thenReturn(Mono.empty());

        // 1. 网络失败保留旧快照
        when(aiHttpClient.fetchNanaCatalog(eq("https://relay.example.com/v1"), eq("sk-test"), eq("v1")))
                .thenReturn(Mono.error(new RuntimeException("timeout")));
        PersistenceDtos.SyncOfficialChannelResponse failedResp = service.syncChannel("ch-1", false).block();
        assertNotNull(failedResp);
        assertEquals("failed", failedResp.status());
        assertEquals("v1", channel.getCatalogVersion());
        assertEquals("{\"success\":true,\"catalog_version\":\"v1\",\"data\":[]}", channel.getCatalogSnapshot());

        // 2. 自动探测 + autoSyncEnabled=false 时只记录 pendingCatalogVersion
        NanaCatalogDtos.CatalogResponse v2 = new NanaCatalogDtos.CatalogResponse(
                true, false, "v2", "CNY", "7.3", 100L, List.of());
        when(aiHttpClient.fetchNanaCatalog(eq("https://relay.example.com/v1"), eq("sk-test"), eq("v1")))
                .thenReturn(Mono.just(v2));
        PersistenceDtos.SyncOfficialChannelResponse pendingResp = service.syncChannel("ch-1", false).block();
        assertNotNull(pendingResp);
        assertFalse(pendingResp.updated());
        assertEquals("v2", pendingResp.pendingCatalogVersion());
        assertEquals("v1", channel.getCatalogVersion());

        // 3. 手动同步：缺失的非默认模型自动停用，默认模型保留启用并告警
        PersistenceRecords.UserAiModelConfigRecord defaultModel = new PersistenceRecords.UserAiModelConfigRecord();
        defaultModel.setModelConfigId("m-default");
        defaultModel.setChannelId("ch-1");
        defaultModel.setModelName("old-default");
        defaultModel.setModelType("text");
        defaultModel.setDefaultModel(true);
        defaultModel.setEnabled(true);
        defaultModel.setFollowOfficialSync(true);

        PersistenceRecords.UserAiModelConfigRecord normalModel = new PersistenceRecords.UserAiModelConfigRecord();
        normalModel.setModelConfigId("m-normal");
        normalModel.setChannelId("ch-1");
        normalModel.setModelName("old-normal");
        normalModel.setModelType("video");
        normalModel.setDefaultModel(false);
        normalModel.setEnabled(true);
        normalModel.setFollowOfficialSync(true);

        when(repository.listPlatformAiModelConfigsByChannel("ch-1"))
                .thenReturn(Flux.just(defaultModel, normalModel));
        when(aiHttpClient.fetchNanaCatalog(eq("https://relay.example.com/v1"), eq("sk-test"), eq(null)))
                .thenReturn(Mono.just(v2));

        PersistenceDtos.SyncOfficialChannelResponse appliedResp = service.syncChannel("ch-1", true).block();
        assertNotNull(appliedResp);
        assertTrue(appliedResp.updated());
        assertEquals("v2", channel.getCatalogVersion());
        assertNull(channel.getPendingCatalogVersion());
        assertEquals(1, appliedResp.disabledModels());
        assertEquals(1, appliedResp.alertModels());
        assertTrue(defaultModel.getEnabled());
        assertEquals("removed", defaultModel.getOfficialSyncStatus());
        assertFalse(normalModel.getEnabled());
        assertEquals("removed", normalModel.getOfficialSyncStatus());
    }

    @Test
    void videoReferenceMediaCountsDefaultToNineThreeThreeAndPreserveExplicitZero() {
        NanaCatalogDtos.PricingRule rule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("10"), BigDecimal.ONE, "round", 2);

        // 1. 未返回参考上限时回退默认 9 / 3 / 3
        PersistenceRecords.UserAiModelConfigRecord defaultRecord = new PersistenceRecords.UserAiModelConfigRecord();
        defaultRecord.setModelName("cc-sd2-fast-720");
        defaultRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem defaultItem = new NanaCatalogDtos.CatalogModelItem(
                "cc-sd2-fast-720", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, null, null, null, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.9")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(defaultRecord, defaultItem, rule, true);
        VideoBillingConfiguration defaultBilling = JSON.parseObject(
                defaultRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals(9, defaultBilling.maximumReferenceImageCount());
        assertEquals(3, defaultBilling.maximumReferenceVideoCount());
        assertEquals(3, defaultBilling.maximumReferenceAudioCount());

        // 2. 显式返回 0 时严格保留 0
        PersistenceRecords.UserAiModelConfigRecord zeroRecord = new PersistenceRecords.UserAiModelConfigRecord();
        zeroRecord.setModelName("cc-sd2-no-ref-video");
        zeroRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem zeroItem = new NanaCatalogDtos.CatalogModelItem(
                "cc-sd2-no-ref-video", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, 5, 0, 0, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.9")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(zeroRecord, zeroItem, rule, true);
        VideoBillingConfiguration zeroBilling = JSON.parseObject(
                zeroRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals(5, zeroBilling.maximumReferenceImageCount());
        assertEquals(0, zeroBilling.maximumReferenceVideoCount());
        assertEquals(0, zeroBilling.maximumReferenceAudioCount());
    }

    @Test
    void videoDurationBoundsDefaultToThreeFifteenAndPreserveUnlimited() {
        NanaCatalogDtos.PricingRule rule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("10"), BigDecimal.ONE, "round", 2);

        // 1. 未返回时长默认 3~15 秒
        PersistenceRecords.UserAiModelConfigRecord defaultRecord = new PersistenceRecords.UserAiModelConfigRecord();
        defaultRecord.setModelName("cc-sd2-default-dur");
        defaultRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem defaultItem = new NanaCatalogDtos.CatalogModelItem(
                "cc-sd2-default-dur", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", null, null, null, null, null, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.9")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(defaultRecord, defaultItem, rule, true);
        VideoBillingConfiguration defaultBilling = JSON.parseObject(
                defaultRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals(3, defaultBilling.minimumDurationSeconds());
        assertEquals(15, defaultBilling.maximumDurationSeconds());

        // 2. 显式 4~-1（不限）原样保留
        PersistenceRecords.UserAiModelConfigRecord unlimitedRecord = new PersistenceRecords.UserAiModelConfigRecord();
        unlimitedRecord.setModelName("cc-sd2-unlimited-dur");
        unlimitedRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem unlimitedItem = new NanaCatalogDtos.CatalogModelItem(
                "cc-sd2-unlimited-dur", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "second", 4, -1, 9, 3, 3, null, null,
                        Map.of("text-to-video", Map.of("720p", "0.5")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(unlimitedRecord, unlimitedItem, rule, true);
        VideoBillingConfiguration unlimitedBilling = JSON.parseObject(
                unlimitedRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals(4, unlimitedBilling.minimumDurationSeconds());
        assertEquals(-1, unlimitedBilling.maximumDurationSeconds());

        // 3. 显式 5~30 原样保留
        PersistenceRecords.UserAiModelConfigRecord customRecord = new PersistenceRecords.UserAiModelConfigRecord();
        customRecord.setModelName("cc-sd2-custom-dur");
        customRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem customItem = new NanaCatalogDtos.CatalogModelItem(
                "cc-sd2-custom-dur", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "second", 5, 30, 9, 3, 3, null, null,
                        Map.of("text-to-video", Map.of("720p", "0.5")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(customRecord, customItem, rule, true);
        VideoBillingConfiguration customBilling = JSON.parseObject(
                customRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals(5, customBilling.minimumDurationSeconds());
        assertEquals(30, customBilling.maximumDurationSeconds());
    }

    @Test
    void autoEnablesImageReferenceAndAudioCapabilitiesBasedOnReferenceCounts() {
        NanaCatalogDtos.PricingRule rule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("10"), BigDecimal.ONE, "round", 2);

        // 1. 默认 9/3/3 -> 自动开启 image-to-video / reference-to-video（补齐价格）和 audio-input（不进 modePrices）
        PersistenceRecords.UserAiModelConfigRecord bothRecord = new PersistenceRecords.UserAiModelConfigRecord();
        bothRecord.setModelName("auto-both");
        bothRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem bothItem = new NanaCatalogDtos.CatalogModelItem(
                "auto-both", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, null, null, null, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.2"), "audio-input", Map.of("720p", "9.9")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(bothRecord, bothItem, rule, true);
        List<String> bothCaps = JSON.parseArray(bothRecord.getCapabilities(), String.class);
        assertTrue(bothCaps.contains("image-to-video"));
        assertTrue(bothCaps.contains("reference-to-video"));
        assertTrue(bothCaps.contains("audio-input"));
        VideoBillingConfiguration bothBilling = JSON.parseObject(
                bothRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertNotNull(bothBilling.modePrices().get("image-to-video"));
        assertEquals(0, new BigDecimal("12").compareTo(bothBilling.resolveUnitPrice("image-to-video", "720p", false)));
        assertNotNull(bothBilling.modePrices().get("reference-to-video"));
        assertEquals(0, new BigDecimal("12").compareTo(bothBilling.resolveUnitPrice("reference-to-video", "720p", false)));
        assertNull(bothBilling.modePrices().get("audio-input"));

        // 2. image=0, video=0, audio=0 -> 均不自动开启
        PersistenceRecords.UserAiModelConfigRecord allZeroRecord = new PersistenceRecords.UserAiModelConfigRecord();
        allZeroRecord.setModelName("auto-all-zero");
        allZeroRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem allZeroItem = new NanaCatalogDtos.CatalogModelItem(
                "auto-all-zero", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, 0, 0, 0, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.2")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(allZeroRecord, allZeroItem, rule, true);
        List<String> allZeroCaps = JSON.parseArray(allZeroRecord.getCapabilities(), String.class);
        assertFalse(allZeroCaps.contains("image-to-video"));
        assertFalse(allZeroCaps.contains("reference-to-video"));
        assertFalse(allZeroCaps.contains("audio-input"));
        VideoBillingConfiguration allZeroBilling = JSON.parseObject(
                allZeroRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertNull(allZeroBilling.modePrices().get("image-to-video"));

        // 3. image=9, video=0, audio=0 -> 仅开启 image-to-video
        PersistenceRecords.UserAiModelConfigRecord imgOnlyRecord = new PersistenceRecords.UserAiModelConfigRecord();
        imgOnlyRecord.setModelName("auto-img-only");
        imgOnlyRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem imgOnlyItem = new NanaCatalogDtos.CatalogModelItem(
                "auto-img-only", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, 9, 0, 0, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.2")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(imgOnlyRecord, imgOnlyItem, rule, true);
        List<String> imgOnlyCaps = JSON.parseArray(imgOnlyRecord.getCapabilities(), String.class);
        assertTrue(imgOnlyCaps.contains("image-to-video"));
        assertFalse(imgOnlyCaps.contains("reference-to-video"));
        assertFalse(imgOnlyCaps.contains("audio-input"));

        // 4. 仅 video>0（image=0）-> 仅开启 reference-to-video
        PersistenceRecords.UserAiModelConfigRecord vidOnlyRecord = new PersistenceRecords.UserAiModelConfigRecord();
        vidOnlyRecord.setModelName("auto-vid-only");
        vidOnlyRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem vidOnlyItem = new NanaCatalogDtos.CatalogModelItem(
                "auto-vid-only", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, 0, 2, 0, null, null,
                        Map.of("text-to-video", Map.of("720p", "1.2")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(vidOnlyRecord, vidOnlyItem, rule, true);
        List<String> vidOnlyCaps = JSON.parseArray(vidOnlyRecord.getCapabilities(), String.class);
        assertFalse(vidOnlyCaps.contains("image-to-video"));
        assertTrue(vidOnlyCaps.contains("reference-to-video"));
        assertFalse(vidOnlyCaps.contains("audio-input"));

        // 5. image=6, video=0, audio=3 且仅定价 reference-to-video -> 开启 image-to-video 和 audio-input，价格回退自 reference-to-video
        PersistenceRecords.UserAiModelConfigRecord imgAudRecord = new PersistenceRecords.UserAiModelConfigRecord();
        imgAudRecord.setModelName("auto-img-aud");
        imgAudRecord.setModelType("video");
        NanaCatalogDtos.CatalogModelItem imgAudItem = new NanaCatalogDtos.CatalogModelItem(
                "auto-img-aud", null, null, null, "video", "normal",
                List.of("default"), "default", "1",
                List.of("text-to-video"), "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 3, 15, 6, 0, 3, null, null,
                        Map.of("reference-to-video", Map.of("768p", "1.5")), null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(imgAudRecord, imgAudItem, rule, true);
        List<String> imgAudCaps = JSON.parseArray(imgAudRecord.getCapabilities(), String.class);
        assertTrue(imgAudCaps.contains("image-to-video"));
        assertFalse(imgAudCaps.contains("reference-to-video"));
        assertTrue(imgAudCaps.contains("audio-input"));
        VideoBillingConfiguration imgAudBilling = JSON.parseObject(
                imgAudRecord.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals(0, new BigDecimal("15").compareTo(imgAudBilling.resolveUnitPrice("image-to-video", "768p", false)));
    }

    @Test
    void preservesExistingVideoPricesWhenRemoteModePricesAreEmptyAndOverwritesWhenPresent() {
        NanaCatalogDtos.PricingRule rule = new NanaCatalogDtos.PricingRule(
                new BigDecimal("10"), BigDecimal.ONE, "round", 2);

        PersistenceRecords.UserAiModelConfigRecord record = new PersistenceRecords.UserAiModelConfigRecord();
        record.setModelName("happywan");
        record.setModelType("video");
        record.setCreditUnit("second");
        VideoBillingConfiguration existing = new VideoBillingConfiguration(
                "second", 4, 15,
                Map.of("text-to-video", Map.of("720p", new BigDecimal("6"))),
                Map.of("720p", new BigDecimal("7")),
                9, 3, 3, "openai", null, null);
        record.setVideoBillingConfiguration(JSON.toJSONString(existing));

        // 1. 远程未返回 mode_prices_cny 时，保留本地已有价格和计费单位，同时正常更新元数据
        NanaCatalogDtos.CatalogModelItem emptyPriceItem = new NanaCatalogDtos.CatalogModelItem(
                "happywan", null, null, null, "video", "normal",
                List.of("vip"), "vip", "1",
                List.of("text-to-video", "image-to-video", "reference-to-video", "audio-input"),
                "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "generation", 4, 45, 50, 10, 10, null, null, null, null),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(record, emptyPriceItem, rule, false);
        VideoBillingConfiguration preserved = JSON.parseObject(
                record.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals("second", record.getCreditUnit());
        assertEquals("second", preserved.billingUnit());
        assertEquals(45, preserved.maximumDurationSeconds());
        assertEquals(50, preserved.maximumReferenceImageCount());
        assertEquals(10, preserved.maximumReferenceVideoCount());
        assertEquals(10, preserved.maximumReferenceAudioCount());
        assertEquals(0, new BigDecimal("6").compareTo(preserved.resolveUnitPrice("text-to-video", "720p", false)));
        assertEquals(0, new BigDecimal("7").compareTo(preserved.referenceVideoInputPrices().get("720p")));

        // 2. 远程恢复返回有效 mode_prices_cny 时，正常覆盖价格与计费单位
        NanaCatalogDtos.CatalogModelItem pricedItem = new NanaCatalogDtos.CatalogModelItem(
                "happywan", null, null, null, "video", "normal",
                List.of("vip"), "vip", "1",
                List.of("text-to-video", "image-to-video", "reference-to-video", "audio-input"),
                "openai", null, false,
                new NanaCatalogDtos.CatalogVideoPricing(
                        "second", 4, 45, 50, 10, 10, null, null,
                        Map.of("text-to-video", Map.of("720p", "0.85")),
                        Map.of("720p", "0.95")),
                null, null);
        NanaCatalogSyncService.applyCatalogItemToRecord(record, pricedItem, rule, false);
        VideoBillingConfiguration updated = JSON.parseObject(
                record.getVideoBillingConfiguration(), VideoBillingConfiguration.class);
        assertEquals("second", record.getCreditUnit());
        assertEquals("second", updated.billingUnit());
        assertEquals(0, new BigDecimal("8.5").compareTo(updated.resolveUnitPrice("text-to-video", "720p", false)));
        assertEquals(0, new BigDecimal("9.5").compareTo(updated.referenceVideoInputPrices().get("720p")));
    }
}
