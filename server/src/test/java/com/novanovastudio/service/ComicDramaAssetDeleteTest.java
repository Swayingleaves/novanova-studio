package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.repository.ComicDramaRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 漫剧视觉资产删除与影响预检单元测试。
 */
@ExtendWith(MockitoExtension.class)
class ComicDramaAssetDeleteTest {

    @Mock
    private CurrentUserProvider currentUserProvider;
    @Mock
    private ComicDramaRepository repository;
    @Mock
    private ScriptService scriptService;
    @Mock
    private StoryboardAgentService storyboardAgentService;
    @Mock
    private AiTaskService aiTaskService;
    @Mock
    private PersistenceService persistenceService;
    @Mock
    private TransactionalOperator transactionalOperator;
    @Mock
    private MediaAccessService mediaAccessService;

    private ComicDramaService service;

    @BeforeEach
    void setUp() {
        lenient().when(currentUserProvider.currentUserId()).thenReturn(Mono.just(1L));
        lenient().when(transactionalOperator.transactional(any(Mono.class))).thenAnswer(inv -> inv.getArgument(0));
        service = new ComicDramaService(
                currentUserProvider, repository, scriptService, storyboardAgentService,
                aiTaskService, persistenceService, org.mockito.Mockito.mock(ProjectAssetService.class), transactionalOperator,
                new NovanovaProperties(), mediaAccessService, org.mockito.Mockito.mock(ComicDramaTimelineSyncService.class));
    }

    private ComicDramaRepository.ProjectRecord projectRecord(long revision) {
        OffsetDateTime now = OffsetDateTime.now();
        return new ComicDramaRepository.ProjectRecord("proj-1", 1L, "测试漫剧", "draft", revision, 1, now, now);
    }

    @Test
    void shouldRejectDeleteWithoutConfirmation() {
        StepVerifier.create(service.deleteAssets(new ComicDramaDtos.DeleteAssetsRequest("proj-1", 1L, List.of("a1"), false)))
                .expectError(BusinessException.class)
                .verify();
        verify(repository, never()).deleteAssetsWithCleanup(any(), anyList(), anyList(), anyList(), any());
    }

    @Test
    void shouldBlockDeleteWhenAssetHasRunningImageTasks() {
        when(repository.getProject(1L, "proj-1")).thenReturn(Mono.just(projectRecord(3L)));
        when(repository.getAssetDeleteImpact("proj-1", List.of("a1")))
                .thenReturn(Mono.just(new ComicDramaDtos.AssetDeleteImpact(
                        List.of("a1"), 1, 2, List.of(), 0, 1, false)));

        StepVerifier.create(service.deleteAssets(new ComicDramaDtos.DeleteAssetsRequest("proj-1", 3L, List.of("a1"), true)))
                .expectErrorSatisfies(error -> {
                    Assertions.assertInstanceOf(BusinessException.class, error);
                    Assertions.assertTrue(error.getMessage().contains("排队中或生成中"));
                })
                .verify();
        verify(repository, never()).deleteAssetsWithCleanup(any(), anyList(), anyList(), anyList(), any());
    }

    @Test
    void shouldCleanupAssetsAndReleaseMediaSafelyWhenConfirmed() {
        List<ComicDramaDtos.AssetDeleteAffectedShot> shots = List.of(
                new ComicDramaDtos.AssetDeleteAffectedShot("shot-1", 1));
        when(repository.getAssetDeleteImpact("proj-1", List.of("a1")))
                .thenReturn(Mono.just(new ComicDramaDtos.AssetDeleteImpact(
                        List.of("a1"), 1, 1, shots, 1, 0, true)));
        when(repository.listAssetVersionIdsByAssetIds("proj-1", List.of("a1")))
                .thenReturn(Flux.just("ver-1"));
        when(repository.listAssetNamesByIds("proj-1", List.of("a1")))
                .thenReturn(Flux.just("陈钥"));
        when(repository.listAssetMediaPayloads("proj-1", List.of("ver-1")))
                .thenReturn(Flux.just("{\"storageKey\":\"image:asset_img_1\"}"));
        when(repository.deleteAssetsWithCleanup(eq("proj-1"), eq(List.of("a1")), eq(List.of("ver-1")), eq(shots), any()))
                .thenReturn(Mono.empty());
        when(repository.getProject(1L, "proj-1"))
                .thenReturn(Mono.just(projectRecord(3L)), Mono.just(projectRecord(3L)), Mono.just(projectRecord(4L)));
        when(repository.advanceRevision(1L, "proj-1", 3L)).thenReturn(Mono.just(4L));
        when(repository.refreshProjectProductionStatus("proj-1")).thenReturn(Mono.empty());
        when(persistenceService.deleteMediaForUser(eq(1L), anyList())).thenReturn(Mono.empty());

        StepVerifier.create(service.deleteAssets(new ComicDramaDtos.DeleteAssetsRequest("proj-1", 3L, List.of("a1", "a1"), true)))
                .assertNext(result -> Assertions.assertEquals(4L, result.revision()))
                .verifyComplete();

        ArgumentCaptor<String> summaryCaptor = ArgumentCaptor.forClass(String.class);
        verify(repository).deleteAssetsWithCleanup(eq("proj-1"), eq(List.of("a1")), eq(List.of("ver-1")), eq(shots), summaryCaptor.capture());
        Assertions.assertTrue(summaryCaptor.getValue().contains("陈钥"));
        verify(persistenceService).deleteMediaForUser(eq(1L), eq(List.of("image:asset_img_1")));
    }
}
