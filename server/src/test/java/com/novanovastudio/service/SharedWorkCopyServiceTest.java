package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.ai.AiHttpClient;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.dto.SharedWorkDtos;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.repository.SharedWorkRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.ObjectStorageService;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 零物理拷贝画布复刻服务单元测试。
 */
class SharedWorkCopyServiceTest {

    @Test
    @SuppressWarnings("unchecked")
    void copyCanvasCreatesSharedMediaReferencesWithoutPhysicalDownloadOrUpload() {
        SharedWorkService works = mock(SharedWorkService.class);
        SharedWorkRepository repository = mock(SharedWorkRepository.class);
        PersistenceRepository persistenceRepository = mock(PersistenceRepository.class);
        PersistenceService persistenceService = mock(PersistenceService.class);
        ProjectAssetService projectAssetService = mock(ProjectAssetService.class);
        ObjectStorageConfigService objectStorageConfigService = mock(ObjectStorageConfigService.class);
        StorageBillingService billing = mock(StorageBillingService.class);
        SharedWorkMediaService media = mock(SharedWorkMediaService.class);
        ObjectStorageService storage = mock(ObjectStorageService.class);
        AiHttpClient httpClient = mock(AiHttpClient.class);
        NovanovaProperties properties = new NovanovaProperties();
        CurrentUserProvider currentUser = new CurrentUserProvider();
        TransactionalOperator transactions = mock(TransactionalOperator.class);

        when(transactions.transactional(any(Mono.class))).thenAnswer(invocation -> invocation.getArgument(0));

        String shareCode = "share-123";
        long recipientId = 202L;
        String storageId = "cos-main";

        JSONObject snapshot = JSONObject.of(
                "kind", "canvas",
                "preferences", JSONObject.of("background", "dots", "showImageInformation", true),
                "scene", JSONObject.of(
                        "nodes", JSONArray.of(
                                JSONObject.of(
                                        "id", "old-node-video",
                                        "kind", "video",
                                        "title", "舞蹈视频",
                                        "frame", JSONObject.of("width", 400, "height", 300, "position", JSONObject.of("x", 0, "y", 0)),
                                        "content", JSONObject.of("source", "shared-asset:asset-video"),
                                        "generation", JSONObject.of(
                                                "prompt", "女孩跳舞",
                                                "model", "",
                                                "references", JSONArray.of("shared-asset:asset-img"))),
                                JSONObject.of(
                                        "id", "old-node-img",
                                        "kind", "image",
                                        "title", "参考图",
                                        "frame", JSONObject.of("width", 300, "height", 200, "position", JSONObject.of("x", 500, "y", 0)),
                                        "content", JSONObject.of("source", "shared-asset:asset-img"),
                                        "generation", JSONObject.of("prompt", "四视图", "model", "", "references", new JSONArray()))),
                        "connections", JSONArray.of(JSONObject.of(
                                "id", "old-conn-1",
                                "source", JSONObject.of("nodeId", "old-node-img", "portId", "right"),
                                "target", JSONObject.of("nodeId", "old-node-video", "portId", "left")))));

        JSONObject work = JSONObject.of(
                "shareCode", shareCode,
                "workType", "canvas",
                "title", "爆款舞蹈复刻",
                "snapshot", snapshot.toJSONString());

        JSONObject videoAsset = JSONObject.of(
                "assetId", "asset-video",
                "storageId", storageId,
                "objectKey", "shared-work/share-123/asset-video",
                "fileName", "dance.mp4",
                "mimeType", "video/mp4",
                "fileBytes", 12_345_678L);
        JSONObject imgAsset = JSONObject.of(
                "assetId", "asset-img",
                "storageId", storageId,
                "objectKey", "shared-work/share-123/asset-img",
                "fileName", "ref.png",
                "mimeType", "image/png",
                "fileBytes", 234_567L);

        PersistenceDtos.ObjectStorageConfig config = new PersistenceDtos.ObjectStorageConfig(
                "tencentCos", "ak", "sk", "bucket-1", "ap-chongqing", "", "", "", storageId, "主存储", "", false);

        when(works.published(shareCode)).thenReturn(Mono.just(work));
        when(repository.media(shareCode)).thenReturn(Flux.just(videoAsset, imgAsset));
        when(objectStorageConfigService.getObjectStorageForCleanup(storageId)).thenReturn(Mono.just(config));
        when(storage.createReadUrl(any(), anyString(), anyString(), anyString(), anyBoolean(), any(Instant.class)))
                .thenAnswer(invocation -> "https://signed.example/" + invocation.getArgument(1, String.class) + "?sign=temp");

        List<PersistenceRecords.MediaFileRecord> savedMedia = new ArrayList<>();
        when(persistenceRepository.saveMedia(any())).thenAnswer(invocation -> {
            PersistenceRecords.MediaFileRecord record = invocation.getArgument(0);
            savedMedia.add(record);
            return Mono.empty();
        });
        AtomicReference<JSONObject> savedProject = new AtomicReference<>();
        when(projectAssetService.saveProject(any())).thenAnswer(invocation -> {
            savedProject.set(invocation.getArgument(0));
            return Mono.empty();
        });

        SharedWorkCopyService service = new SharedWorkCopyService(
                works, repository, persistenceRepository, persistenceService, projectAssetService, objectStorageConfigService, billing, media, storage, httpClient, properties, currentUser, transactions);

        Mono<SharedWorkDtos.CopyResult> call = service.copy(shareCode)
                .contextWrite(context -> context.put(CurrentUserProvider.CURRENT_USER_CONTEXT_KEY,
                        new CurrentUser(recipientId, "user@example.com", "user", 1)));

        StepVerifier.create(call)
                .assertNext(result -> assertEquals(savedProject.get().getJSONObject("identity").getString("id"), result.documentId()))
                .verifyComplete();

        // 零物理下载、零上传、零重复计费、零远程验桶
        verifyNoInteractions(httpClient, billing, media);
        verify(storage, org.mockito.Mockito.never()).putPrivateObject(any(), anyString(), any(), anyString());

        // 媒体引用记录校验
        assertEquals(2, savedMedia.size());
        for (PersistenceRecords.MediaFileRecord record : savedMedia) {
            assertEquals(recipientId, record.getUserId());
            assertEquals(storageId, record.getObjectStorageConfigId());
            assertTrue(record.getStorageKey().contains(":shared-copy:"));
            assertTrue(record.getObjectStorageKey().startsWith("shared-work/share-123/"));
            assertNull(record.getObjectStorageUrl());
            JSONObject meta = JSON.parseObject(record.getMetadata());
            assertTrue(meta.getBooleanValue("sharedCopyRef"));
            assertTrue(meta.getBooleanValue("sharedWorkCopy"));
        }

        // 画布场景 ID 重映射与新 storageKey 挂载校验
        JSONObject doc = savedProject.get();
        JSONArray nodes = doc.getJSONObject("scene").getJSONArray("nodes");
        JSONObject copiedVideoNode = nodes.getJSONObject(0);
        JSONObject copiedImgNode = nodes.getJSONObject(1);
        assertNotEquals("old-node-video", copiedVideoNode.getString("id"));
        assertNotEquals("old-node-img", copiedImgNode.getString("id"));
        assertEquals("https://signed.example/shared-work/share-123/asset-video?sign=temp",
                copiedVideoNode.getJSONObject("content").getString("source"));
        assertTrue(copiedVideoNode.getJSONObject("content").getString("storageKey").startsWith("video:shared-copy:"));
        assertTrue(copiedImgNode.getJSONObject("content").getString("storageKey").startsWith("image:shared-copy:"));
        assertEquals("女孩跳舞", copiedVideoNode.getJSONObject("generation").getString("prompt"));

        JSONObject conn = doc.getJSONObject("scene").getJSONArray("connections").getJSONObject(0);
        assertNotEquals("old-conn-1", conn.getString("id"));
        assertEquals(copiedImgNode.getString("id"), conn.getJSONObject("source").getString("nodeId"));
        assertEquals(copiedVideoNode.getString("id"), conn.getJSONObject("target").getString("nodeId"));
    }
}
