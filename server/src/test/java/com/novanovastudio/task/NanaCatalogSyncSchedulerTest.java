package com.novanovastudio.task;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.entity.PersistenceRecords;
import com.novanovastudio.repository.PersistenceRepository;
import com.novanovastudio.service.NanaCatalogSyncService;
import com.novanovastudio.service.TimeoutSettingsService;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;

/**
 * {@link NanaCatalogSyncScheduler} 失败退避、抖动容差与动态排期单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-20 12:08
 */
class NanaCatalogSyncSchedulerTest {

    @Test
    void backsOffFailedChannelsBasedOnErrorTypeAndTolerance() {
        OffsetDateTime now = OffsetDateTime.now();

        // 首次未同步渠道应立即执行
        PersistenceRecords.UserAiChannelRecord fresh = new PersistenceRecords.UserAiChannelRecord();
        assertTrue(NanaCatalogSyncScheduler.isDueForSync(fresh, now, 5));

        // 正常成功渠道：未满 5 分钟（留 5 秒抖动容差）不到期，4 分 55 秒以上到期
        PersistenceRecords.UserAiChannelRecord synced = new PersistenceRecords.UserAiChannelRecord();
        synced.setLastSyncStatus("success");
        synced.setLastSyncedAt(now.minusSeconds(290));
        assertFalse(NanaCatalogSyncScheduler.isDueForSync(synced, now, 5));
        synced.setLastSyncedAt(now.minusSeconds(295));
        assertTrue(NanaCatalogSyncScheduler.isDueForSync(synced, now, 5));

        // 使用全局间隔 15 分钟时，10 分钟未到期，15 分钟到期
        synced.setLastSyncedAt(now.minusMinutes(10));
        assertFalse(NanaCatalogSyncScheduler.isDueForSync(synced, now, 15));
        synced.setLastSyncedAt(now.minusMinutes(15));
        assertTrue(NanaCatalogSyncScheduler.isDueForSync(synced, now, 15));

        // 普通失败按全局 intervalMinutes（5分钟）退避
        PersistenceRecords.UserAiChannelRecord normalFailed = new PersistenceRecords.UserAiChannelRecord();
        normalFailed.setLastSyncStatus("failed");
        normalFailed.setLastSyncError("timeout");
        normalFailed.setUpdatedAt(now.minusMinutes(3));
        assertFalse(NanaCatalogSyncScheduler.isDueForSync(normalFailed, now, 5));
        normalFailed.setUpdatedAt(now.minusMinutes(5));
        assertTrue(NanaCatalogSyncScheduler.isDueForSync(normalFailed, now, 5));

        // 401/403 鉴权或权限失败至少退避 30 分钟
        PersistenceRecords.UserAiChannelRecord authFailed = new PersistenceRecords.UserAiChannelRecord();
        authFailed.setLastSyncStatus("failed");
        authFailed.setLastSyncError("拉取模型失败: HTTP 401，Invalid token");
        authFailed.setUpdatedAt(now.minusMinutes(10));
        assertFalse(NanaCatalogSyncScheduler.isDueForSync(authFailed, now, 5));
        authFailed.setUpdatedAt(now.minusMinutes(30));
        assertTrue(NanaCatalogSyncScheduler.isDueForSync(authFailed, now, 5));

        // 全局间隔大于 30 分钟时，401/403 也遵循更大的全局间隔
        PersistenceRecords.UserAiChannelRecord forbiddenFailed = new PersistenceRecords.UserAiChannelRecord();
        forbiddenFailed.setLastSyncStatus("failed");
        forbiddenFailed.setLastSyncError("拉取模型失败: HTTP 403，No permission");
        forbiddenFailed.setUpdatedAt(now.minusMinutes(40));
        assertFalse(NanaCatalogSyncScheduler.isDueForSync(forbiddenFailed, now, 45));
        forbiddenFailed.setUpdatedAt(now.minusMinutes(45));
        assertTrue(NanaCatalogSyncScheduler.isDueForSync(forbiddenFailed, now, 45));
    }

    @Test
    void readsConfiguredIntervalAndReschedulesOnChange() {
        NovanovaProperties properties = new NovanovaProperties();
        NanaCatalogSyncScheduler scheduler = new NanaCatalogSyncScheduler(
                mock(PersistenceRepository.class),
                mock(NanaCatalogSyncService.class),
                properties);

        assertEquals(5, scheduler.currentIntervalMinutes());

        scheduler.start();
        try {
            properties.replaceTimeoutSettings(properties.timeoutSettings().withOfficialCatalogSyncIntervalMinutes(12));
            assertEquals(12, scheduler.currentIntervalMinutes());
            scheduler.onSyncIntervalChanged(new TimeoutSettingsService.OfficialCatalogSyncIntervalChangedEvent(12));
            assertEquals(12, scheduler.currentIntervalMinutes());

            // 非法配置兜底回默认 5 分钟
            properties.replaceTimeoutSettings(properties.timeoutSettings().withOfficialCatalogSyncIntervalMinutes(0));
            assertEquals(5, scheduler.currentIntervalMinutes());
        } finally {
            scheduler.stop();
        }
    }
}
