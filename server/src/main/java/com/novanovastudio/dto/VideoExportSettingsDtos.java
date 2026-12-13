package com.novanovastudio.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

/**
 * 平台漫剧视觉分镜板导出视频及画布视频裁剪配置请求与响应数据传输对象。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-19 21:55:00
 */
public final class VideoExportSettingsDtos {

    private VideoExportSettingsDtos() {
    }

    /**
     * 平台导出视频与视频裁剪限制配置响应。
     *
     * @param enabled 是否开启漫剧视觉分镜板导出视频功能
     * @param videoClipEnabled 是否启用画布视频裁剪功能
     * @param videoClipMaxConcurrency 全站最大同时视频裁剪任务数
     * @param videoClipMaxUserConcurrency 单用户最大同时视频裁剪任务数
     * @param videoClipMaxDurationSeconds 单次视频裁剪最大允许时长（秒）
     * @param videoClipFfmpegThreads 单次视频裁剪 FFmpeg 线程数
     * @param videoClipTimeoutSeconds 单次视频裁剪超时时间（秒）
     */
    public record VideoExportSettings(
            boolean enabled,
            boolean videoClipEnabled,
            int videoClipMaxConcurrency,
            int videoClipMaxUserConcurrency,
            int videoClipMaxDurationSeconds,
            int videoClipFfmpegThreads,
            int videoClipTimeoutSeconds) {

        /** 返回平台默认配置。 */
        public static VideoExportSettings defaults() {
            return new VideoExportSettings(true, true, 2, 1, 180, 2, 120);
        }
    }

    /**
     * 保存平台导出视频与视频裁剪限制配置请求。
     *
     * @param enabled 是否开启漫剧视觉分镜板导出视频功能
     * @param videoClipEnabled 是否启用画布视频裁剪功能
     * @param videoClipMaxConcurrency 全站最大同时视频裁剪任务数
     * @param videoClipMaxUserConcurrency 单用户最大同时视频裁剪任务数
     * @param videoClipMaxDurationSeconds 单次视频裁剪最大允许时长（秒）
     * @param videoClipFfmpegThreads 单次视频裁剪 FFmpeg 线程数
     * @param videoClipTimeoutSeconds 单次视频裁剪超时时间（秒）
     */
    public record SaveVideoExportSettingsRequest(
            @NotNull(message = "business.videoExportSettingsEnabledRequired")
            Boolean enabled,
            Boolean videoClipEnabled,
            @Min(value = 1, message = "business.videoClipSettingsInvalid")
            @Max(value = 32, message = "business.videoClipSettingsInvalid")
            Integer videoClipMaxConcurrency,
            @Min(value = 1, message = "business.videoClipSettingsInvalid")
            @Max(value = 10, message = "business.videoClipSettingsInvalid")
            Integer videoClipMaxUserConcurrency,
            @Min(value = 1, message = "business.videoClipSettingsInvalid")
            @Max(value = 3600, message = "business.videoClipSettingsInvalid")
            Integer videoClipMaxDurationSeconds,
            @Min(value = 1, message = "business.videoClipSettingsInvalid")
            @Max(value = 32, message = "business.videoClipSettingsInvalid")
            Integer videoClipFfmpegThreads,
            @Min(value = 10, message = "business.videoClipSettingsInvalid")
            @Max(value = 1800, message = "business.videoClipSettingsInvalid")
            Integer videoClipTimeoutSeconds) {

        /** 兼容仅传开关的单参数构造。 */
        public SaveVideoExportSettingsRequest(Boolean enabled) {
            this(enabled, null, null, null, null, null, null);
        }
    }
}
