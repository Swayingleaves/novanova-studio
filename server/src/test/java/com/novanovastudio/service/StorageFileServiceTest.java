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

    /** 文件被爆款复刻角色档案及任务引用时阻止删除，并在错误消息中列出全部用途。 */
    @Test
    void blocksDeleteWithSpecificUsageLabels() {
        when(referenceRepository.referencedObjectUsages(0L, 42L, 100L))
                .thenReturn(Flux.just("爆款复刻任务", "爆款复刻角色档案"));

        BusinessException ex = assertThrows(BusinessException.class, () -> service.deleteFile("100").block());

        assertEquals(ErrorCode.DATA_CONFLICT, ex.getCode());
        assertTrue(ex.getMessage().contains("爆款复刻任务"));
        assertTrue(ex.getMessage().contains("爆款复刻角色档案"));
        verify(repository, never()).requestDeletion(anyLong(), anyLong());
    }

    /** 解除全部引用后允许正常登记删除。 */
    @Test
    void allowsDeleteWhenNoReferencesExist() {
        when(referenceRepository.referencedObjectUsages(0L, 42L, 100L)).thenReturn(Flux.empty());

        JSONObject result = service.deleteFile("100").block();

        assertNotNull(result);
        assertEquals("pendingDeletion", result.getString("status"));
        verify(repository).requestDeletion(42L, 100L);
    }

    /** 批量删除支持去重和部分成功：无引用的入队删除，已删除的幂等返回，被引用和不存在的逐项报告原因。 */
    @Test
    void batchDeletesWithPartialSuccessAndDeduplication() {
        JSONObject deletable = JSONObject.of("objectId", "101", "fileName", "free.mp4");
        JSONObject blocked = JSONObject.of("objectId", "102", "fileName", "used.mp4");
        JSONObject alreadyDeleted = JSONObject.of("objectId", "103", "fileName", "gone.mp4", "deletedAt", Instant.now().toString());
        when(repository.lockOwnedBatch(42L, List.of(101L, 102L, 103L, 104L)))
                .thenReturn(Flux.just(deletable, blocked, alreadyDeleted));
        when(referenceRepository.referencedObjectUsagesByIds(0L, 42L, List.of(101L, 102L)))
                .thenReturn(Flux.just(new StorageReferenceRepository.ObjectUsage(102L, "漫剧项目")));
        when(repository.requestDeletionBatch(42L, List.of(101L))).thenReturn(Mono.empty());

        JSONObject result = service.deleteFiles(List.of("101", "102", "101", "103", "104")).block();

        assertNotNull(result);
        assertEquals(4, result.getIntValue("total"));
        assertEquals(1, result.getIntValue("pendingDeletionCount"));
        assertEquals(1, result.getIntValue("deletedCount"));
        assertEquals(2, result.getIntValue("failedCount"));
        verify(repository).requestDeletionBatch(42L, List.of(101L));

        var items = result.getJSONArray("results");
        assertEquals("pendingDeletion", items.getJSONObject(0).getString("status"));
        assertEquals("failed", items.getJSONObject(1).getString("status"));
        assertTrue(items.getJSONObject(1).getString("reason").contains("漫剧项目"));
        assertEquals("deleted", items.getJSONObject(2).getString("status"));
        assertEquals("failed", items.getJSONObject(3).getString("status"));
        assertTrue(items.getJSONObject(3).getString("reason").contains("不存在"));
    }

    /** 全部文件都被引用时不调用批量标记删除 SQL。 */
    @Test
    void batchDeleteSkipsUpdateWhenAllFilesAreBlocked() {
        JSONObject blocked = JSONObject.of("objectId", "201", "fileName", "locked.png");
        when(repository.lockOwnedBatch(42L, List.of(201L))).thenReturn(Flux.just(blocked));
        when(referenceRepository.referencedObjectUsagesByIds(0L, 42L, List.of(201L)))
                .thenReturn(Flux.just(new StorageReferenceRepository.ObjectUsage(201L, "画布项目")));

        JSONObject result = service.deleteFiles(List.of("201")).block();

        assertNotNull(result);
        assertEquals(0, result.getIntValue("pendingDeletionCount"));
        assertEquals(1, result.getIntValue("failedCount"));
        verify(repository, never()).requestDeletionBatch(anyLong(), anyList());
    }
}
