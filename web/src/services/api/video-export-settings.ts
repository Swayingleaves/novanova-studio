import { serverGet, serverPost } from "./server";

export type VideoExportSettings = {
    enabled: boolean;
    videoClipEnabled: boolean;
    videoClipMaxConcurrency: number;
    videoClipMaxUserConcurrency: number;
    videoClipMaxDurationSeconds: number;
    videoClipFfmpegThreads: number;
    videoClipTimeoutSeconds: number;
};

export const DEFAULT_VIDEO_EXPORT_SETTINGS: VideoExportSettings = {
    enabled: true,
    videoClipEnabled: true,
    videoClipMaxConcurrency: 2,
    videoClipMaxUserConcurrency: 1,
    videoClipMaxDurationSeconds: 180,
    videoClipFfmpegThreads: 2,
    videoClipTimeoutSeconds: 120,
};

function positiveIntOrDefault(value: unknown, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.round(value) : fallback;
}

/** 补齐缺省字段，兼容旧响应并保证表单状态结构完整。 */
export function normalizeVideoExportSettings(raw?: Partial<VideoExportSettings> | null): VideoExportSettings {
    return {
        enabled: raw?.enabled ?? DEFAULT_VIDEO_EXPORT_SETTINGS.enabled,
        videoClipEnabled: raw?.videoClipEnabled ?? DEFAULT_VIDEO_EXPORT_SETTINGS.videoClipEnabled,
        videoClipMaxConcurrency: positiveIntOrDefault(raw?.videoClipMaxConcurrency, DEFAULT_VIDEO_EXPORT_SETTINGS.videoClipMaxConcurrency),
        videoClipMaxUserConcurrency: positiveIntOrDefault(raw?.videoClipMaxUserConcurrency, DEFAULT_VIDEO_EXPORT_SETTINGS.videoClipMaxUserConcurrency),
        videoClipMaxDurationSeconds: positiveIntOrDefault(raw?.videoClipMaxDurationSeconds, DEFAULT_VIDEO_EXPORT_SETTINGS.videoClipMaxDurationSeconds),
        videoClipFfmpegThreads: positiveIntOrDefault(raw?.videoClipFfmpegThreads, DEFAULT_VIDEO_EXPORT_SETTINGS.videoClipFfmpegThreads),
        videoClipTimeoutSeconds: positiveIntOrDefault(raw?.videoClipTimeoutSeconds, DEFAULT_VIDEO_EXPORT_SETTINGS.videoClipTimeoutSeconds),
    };
}

/** 读取平台漫剧视觉分镜板导出视频及画布视频裁剪配置，公开接口且未登录也可访问。 */
export const getVideoExportSettings = () =>
    serverGet<VideoExportSettings>("/platform/getVideoExportSettings", { auth: false });

/** 平台管理员保存漫剧视觉分镜板导出视频及画布视频裁剪配置。 */
export const saveVideoExportSettings = (settings: VideoExportSettings) =>
    serverPost<VideoExportSettings>("/admin/platform/saveVideoExportSettings", settings);
