package com.novanovastudio.repository;

import com.novanovastudio.dto.VideoExportSettingsDtos;
import com.novanovastudio.entity.PlatformVideoExportSettingsRecords;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Mono;

/**
 * 平台漫剧视觉分镜板导出视频及画布视频裁剪配置数据访问层。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-19 21:55:00
 */
@Repository
@RequiredArgsConstructor
public class VideoExportSettingsRepository {

    /** 数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 读取唯一的导出视频与视频裁剪配置记录。
     *
     * @return Mono<VideoExportSettingsRecord> 配置记录
     */
    public Mono<PlatformVideoExportSettingsRecords.VideoExportSettingsRecord> findSingleton() {
        return databaseClient.sql("""
                        SELECT enabled,
                               video_clip_enabled,
                               video_clip_max_concurrency,
                               video_clip_max_user_concurrency,
                               video_clip_max_duration_seconds,
                               video_clip_ffmpeg_threads,
                               video_clip_timeout_seconds,
                               created_at,
                               updated_at
                        FROM platform_video_export_settings
                        WHERE id = 1
                        """)
                .map((row, metadata) -> mapRecord(row))
                .one();
    }

    /**
     * 保存导出视频与视频裁剪配置并返回最新落库记录。
     *
     * @param settings VideoExportSettings 最新配置
     * @return Mono<VideoExportSettingsRecord> 更新后的配置记录
     */
    public Mono<PlatformVideoExportSettingsRecords.VideoExportSettingsRecord> upsert(
            VideoExportSettingsDtos.VideoExportSettings settings) {
        return databaseClient.sql("""
                        INSERT INTO platform_video_export_settings(
                            id,
                            enabled,
                            video_clip_enabled,
                            video_clip_max_concurrency,
                            video_clip_max_user_concurrency,
                            video_clip_max_duration_seconds,
                            video_clip_ffmpeg_threads,
                            video_clip_timeout_seconds
                        )
                        VALUES (
                            1,
                            :enabled,
                            :videoClipEnabled,
                            :videoClipMaxConcurrency,
                            :videoClipMaxUserConcurrency,
                            :videoClipMaxDurationSeconds,
                            :videoClipFfmpegThreads,
                            :videoClipTimeoutSeconds
                        )
                        ON CONFLICT (id) DO UPDATE SET
                            enabled = EXCLUDED.enabled,
                            video_clip_enabled = EXCLUDED.video_clip_enabled,
                            video_clip_max_concurrency = EXCLUDED.video_clip_max_concurrency,
                            video_clip_max_user_concurrency = EXCLUDED.video_clip_max_user_concurrency,
                            video_clip_max_duration_seconds = EXCLUDED.video_clip_max_duration_seconds,
                            video_clip_ffmpeg_threads = EXCLUDED.video_clip_ffmpeg_threads,
                            video_clip_timeout_seconds = EXCLUDED.video_clip_timeout_seconds,
                            updated_at = CURRENT_TIMESTAMP
                        RETURNING enabled,
                                  video_clip_enabled,
                                  video_clip_max_concurrency,
                                  video_clip_max_user_concurrency,
                                  video_clip_max_duration_seconds,
                                  video_clip_ffmpeg_threads,
                                  video_clip_timeout_seconds,
                                  created_at,
                                  updated_at
                        """)
                .bind("enabled", settings.enabled())
                .bind("videoClipEnabled", settings.videoClipEnabled())
                .bind("videoClipMaxConcurrency", settings.videoClipMaxConcurrency())
                .bind("videoClipMaxUserConcurrency", settings.videoClipMaxUserConcurrency())
                .bind("videoClipMaxDurationSeconds", settings.videoClipMaxDurationSeconds())
                .bind("videoClipFfmpegThreads", settings.videoClipFfmpegThreads())
                .bind("videoClipTimeoutSeconds", settings.videoClipTimeoutSeconds())
                .map((row, metadata) -> mapRecord(row))
                .one();
    }

    /**
     * 将数据库行映射为配置实体。
     *
     * @param row io.r2dbc.spi.Row 数据库行
     * @return VideoExportSettingsRecord 配置实体记录
     */
    private PlatformVideoExportSettingsRecords.VideoExportSettingsRecord mapRecord(io.r2dbc.spi.Row row) {
        PlatformVideoExportSettingsRecords.VideoExportSettingsRecord record =
                new PlatformVideoExportSettingsRecords.VideoExportSettingsRecord();
        record.setEnabled(row.get("enabled", Boolean.class));
        record.setVideoClipEnabled(row.get("video_clip_enabled", Boolean.class));
        record.setVideoClipMaxConcurrency(row.get("video_clip_max_concurrency", Integer.class));
        record.setVideoClipMaxUserConcurrency(row.get("video_clip_max_user_concurrency", Integer.class));
        record.setVideoClipMaxDurationSeconds(row.get("video_clip_max_duration_seconds", Integer.class));
        record.setVideoClipFfmpegThreads(row.get("video_clip_ffmpeg_threads", Integer.class));
        record.setVideoClipTimeoutSeconds(row.get("video_clip_timeout_seconds", Integer.class));
        record.setCreatedAt(row.get("created_at", OffsetDateTime.class));
        record.setUpdatedAt(row.get("updated_at", OffsetDateTime.class));
        return record;
    }
}
