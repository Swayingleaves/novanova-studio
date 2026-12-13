package com.novanovastudio.repository;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.r2dbc.spi.Row;
import io.r2dbc.spi.RowMetadata;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.function.BiFunction;
import org.junit.jupiter.api.Test;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.r2dbc.core.RowsFetchSpec;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 生图畅享卡仓储参数绑定测试。
 */
class ImagePassRepositoryTest {

    @SuppressWarnings("unchecked")
    private DatabaseClient mockCountDatabaseClient(DatabaseClient.GenericExecuteSpec spec, long countResult) {
        DatabaseClient databaseClient = mock(DatabaseClient.class);
        RowsFetchSpec<Long> rowsFetchSpec = mock(RowsFetchSpec.class);
        when(databaseClient.sql(anyString())).thenReturn(spec);
        when(spec.bind(anyString(), any())).thenReturn(spec);
        when(spec.map(any(BiFunction.class))).thenReturn(rowsFetchSpec);
        when(rowsFetchSpec.one()).thenReturn(Mono.just(countResult));
        return databaseClient;
    }

    @Test
    void countAdminPassesShouldNotBindNowWhenStatusIsNullOrRevoked() {
        LocalDate today = LocalDate.of(2026, 12, 13);
        OffsetDateTime now = OffsetDateTime.parse("2026-12-13T11:10:32+08:00");

        DatabaseClient.GenericExecuteSpec nullStatusSpec = mock(DatabaseClient.GenericExecuteSpec.class);
        ImagePassRepository repo1 = new ImagePassRepository(mockCountDatabaseClient(nullStatusSpec, 3L));
        StepVerifier.create(repo1.countAdminPasses(null, null, null, today, now))
                .expectNext(3L)
                .verifyComplete();
        verify(nullStatusSpec).bind("today", today);
        verify(nullStatusSpec, never()).bind(eq("now"), any());

        DatabaseClient.GenericExecuteSpec revokedSpec = mock(DatabaseClient.GenericExecuteSpec.class);
        ImagePassRepository repo2 = new ImagePassRepository(mockCountDatabaseClient(revokedSpec, 1L));
        StepVerifier.create(repo2.countAdminPasses(null, "revoked", null, today, now))
                .expectNext(1L)
                .verifyComplete();
        verify(revokedSpec).bind("today", today);
        verify(revokedSpec, never()).bind(eq("now"), any());
    }

    @Test
    void countAdminPassesShouldBindNowWhenStatusIsActiveOrExpired() {
        LocalDate today = LocalDate.of(2026, 12, 13);
        OffsetDateTime now = OffsetDateTime.parse("2026-12-13T11:10:32+08:00");

        DatabaseClient.GenericExecuteSpec activeSpec = mock(DatabaseClient.GenericExecuteSpec.class);
        ImagePassRepository repo1 = new ImagePassRepository(mockCountDatabaseClient(activeSpec, 5L));
        StepVerifier.create(repo1.countAdminPasses(null, "active", null, today, now))
                .expectNext(5L)
                .verifyComplete();
        verify(activeSpec).bind("today", today);
        verify(activeSpec).bind("now", now);

        DatabaseClient.GenericExecuteSpec expiredSpec = mock(DatabaseClient.GenericExecuteSpec.class);
        ImagePassRepository repo2 = new ImagePassRepository(mockCountDatabaseClient(expiredSpec, 2L));
        StepVerifier.create(repo2.countAdminPasses(null, "expired", null, today, now))
                .expectNext(2L)
                .verifyComplete();
        verify(expiredSpec).bind("today", today);
        verify(expiredSpec).bind("now", now);
    }
}
