ALTER TABLE platform_timeout_settings
    ADD COLUMN IF NOT EXISTS official_catalog_sync_interval_minutes INTEGER NOT NULL DEFAULT 5;

COMMENT ON COLUMN platform_timeout_settings.official_catalog_sync_interval_minutes IS '官方（nana）渠道远程目录与价格定时拉取间隔分钟数，取值 1-1440';
