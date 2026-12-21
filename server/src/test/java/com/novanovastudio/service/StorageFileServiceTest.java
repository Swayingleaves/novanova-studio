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
}
