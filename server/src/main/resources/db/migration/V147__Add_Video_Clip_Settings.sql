ALTER TABLE platform_video_export_settings
    ADD COLUMN video_clip_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN video_clip_max_concurrency INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN video_clip_max_user_concurrency INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN video_clip_max_duration_seconds INTEGER NOT NULL DEFAULT 180,
    ADD COLUMN video_clip_ffmpeg_threads INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN video_clip_timeout_seconds INTEGER NOT NULL DEFAULT 120;

COMMENT ON COLUMN platform_video_export_settings.video_clip_enabled IS '是否启用画布视频裁剪功能';
COMMENT ON COLUMN platform_video_export_settings.video_clip_max_concurrency IS '全站最大同时视频裁剪任务数';
COMMENT ON COLUMN platform_video_export_settings.video_clip_max_user_concurrency IS '单用户最大同时视频裁剪任务数';
COMMENT ON COLUMN platform_video_export_settings.video_clip_max_duration_seconds IS '单次视频裁剪最大允许时长（秒）';
COMMENT ON COLUMN platform_video_export_settings.video_clip_ffmpeg_threads IS '单次视频裁剪FFmpeg线程数';
COMMENT ON COLUMN platform_video_export_settings.video_clip_timeout_seconds IS '单次视频裁剪超时时间（秒）';
