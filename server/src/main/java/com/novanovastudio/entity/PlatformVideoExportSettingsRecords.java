package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import lombok.Data;

/**
 * 平台漫剧视觉分镜板导出视频开关配置持久化记录。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-19 21:55:00
 */
public final class PlatformVideoExportSettingsRecords {

    private PlatformVideoExportSettingsRecords() {
    }

    /** 导出视频开关配置实体记录 */
    @Data
    public static class VideoExportSettingsRecord {

        /** 是否开启漫剧创作视觉分镜板导出视频功能 */
        private Boolean enabled;

        /** 是否启用画布视频裁剪功能 */
        private Boolean videoClipEnabled;

        /** 全站最大同时视频裁剪任务数 */
        private Integer videoClipMaxConcurrency;

        /** 单用户最大同时视频裁剪任务数 */
        private Integer videoClipMaxUserConcurrency;

        /** 单次视频裁剪最大允许时长（秒） */
        private Integer videoClipMaxDurationSeconds;

        /** 单次视频裁剪 FFmpeg 线程数 */
        private Integer videoClipFfmpegThreads;

        /** 单次视频裁剪超时时间（秒） */
        private Integer videoClipTimeoutSeconds;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }
}
