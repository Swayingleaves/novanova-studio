-- 服务端已全面移除 FFmpeg 依赖，删除不再使用的视频裁剪 FFmpeg 线程数列。
ALTER TABLE platform_video_export_settings
    DROP COLUMN IF EXISTS video_clip_ffmpeg_threads;
