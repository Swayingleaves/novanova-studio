package com.novanovastudio.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.repository.StorageFileRepository;
import com.novanovastudio.repository.StorageReferenceRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 云空间文件删除引用拦截测试：验证阻断删除时会返回具体引用来源中文用途。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 17:30:00
 */
class StorageFileServiceTest {

    private StorageFileRepository repository;
    private StorageReferenceRepository referenceRepository;
    private StorageFileService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        repository = mock(StorageFileRepository.class);
        referenceRepository = mock(StorageReferenceRepository.class);
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        TransactionalOperator transactionalOperator = mock(TransactionalOperator.class);

        when(currentUserProvider.currentUserId()).thenReturn(Mono.just(42L));
        when(repository.lockOwned(42L, 100L)).thenReturn(Mono.just(JSONObject.of("objectId", "100")));
        when(repository.requestDeletion(42L, 100L)).thenReturn(Mono.empty());
        when(transactionalOperator.transactional(any(Mono.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        service = new StorageFileService(
                repository,
                referenceRepository,
                currentUserProvider,
                mock(ObjectProvider.class),
                mock(MediaAccessService.class),
                transactionalOperator);
    }

    /** 文件被爆款复刻角色档案及任务引用时仍允许删除，并返回全部引用用途供前端提示删除后无法显示。 */
    @Test
    void allowsDeleteWithReferencedUsagesNotice() {
        when(referenceRepository.referencedObjectUsages(0L, 42L, 100L))
                .thenReturn(Flux.just("爆款复刻任务", "爆款复刻角色档案"));

        JSONObject result = service.deleteFile("100").block();

        assertNotNull(result);
        assertEquals("pendingDeletion", result.getString("status"));
        assertEquals(List.of("爆款复刻任务", "爆款复刻角色档案"), result.getList("referencedUsages", String.class));
        verify(repository).requestDeletion(42L, 100L);
    }

    /** 解除全部引用后允许正常登记删除且不返回引用提示。 */
    @Test
    void allowsDeleteWhenNoReferencesExist() {
        when(referenceRepository.referencedObjectUsages(0L, 42L, 100L)).thenReturn(Flux.empty());

        JSONObject result = service.deleteFile("100").block();

        assertNotNull(result);
        assertEquals("pendingDeletion", result.getString("status"));
        assertNull(result.get("referencedUsages"));
        verify(repository).requestDeletion(42L, 100L);
    }

    /** 批量删除支持去重和部分成功：有引用的也允许入队并返回用途提示，已删除的幂等返回，不存在的报告失败。 */
    @Test
    void batchDeletesWithReferencedUsagesAndMissingFile() {
        JSONObject deletable = JSONObject.of("objectId", "101", "fileName", "free.mp4");
        JSONObject referenced = JSONObject.of("objectId", "102", "fileName", "used.mp4");
        JSONObject alreadyDeleted = JSONObject.of("objectId", "103", "fileName", "gone.mp4", "deletedAt", Instant.now().toString());
        when(repository.lockOwnedBatch(42L, List.of(101L, 102L, 103L, 104L)))
                .thenReturn(Flux.just(deletable, referenced, alreadyDeleted));
        when(referenceRepository.referencedObjectUsagesByIds(0L, 42L, List.of(101L, 102L)))
                .thenReturn(Flux.just(new StorageReferenceRepository.ObjectUsage(102L, "漫剧项目")));
        when(repository.requestDeletionBatch(42L, List.of(101L, 102L))).thenReturn(Mono.empty());

        JSONObject result = service.deleteFiles(List.of("101", "102", "101", "103", "104")).block();

        assertNotNull(result);
        assertEquals(4, result.getIntValue("total"));
        assertEquals(2, result.getIntValue("pendingDeletionCount"));
        assertEquals(1, result.getIntValue("deletedCount"));
        assertEquals(1, result.getIntValue("failedCount"));
        verify(repository).requestDeletionBatch(42L, List.of(101L, 102L));

        var items = result.getJSONArray("results");
        assertEquals("pendingDeletion", items.getJSONObject(0).getString("status"));
        assertNull(items.getJSONObject(0).get("referencedUsages"));
        assertEquals("pendingDeletion", items.getJSONObject(1).getString("status"));
        assertEquals(List.of("漫剧项目"), items.getJSONObject(1).getList("referencedUsages", String.class));
        assertEquals("deleted", items.getJSONObject(2).getString("status"));
        assertEquals("failed", items.getJSONObject(3).getString("status"));
        assertTrue(items.getJSONObject(3).getString("reason").contains("不存在"));
    }

    /** 全部文件都不存在时不调用批量标记删除 SQL。 */
    @Test
    void batchDeleteSkipsUpdateWhenNoOwnedFilesExist() {
        when(repository.lockOwnedBatch(42L, List.of(201L))).thenReturn(Flux.empty());

        JSONObject result = service.deleteFiles(List.of("201")).block();

        assertNotNull(result);
        assertEquals(0, result.getIntValue("pendingDeletionCount"));
        assertEquals(1, result.getIntValue("failedCount"));
        verify(repository, never()).requestDeletionBatch(anyLong(), anyList());
    }
}
