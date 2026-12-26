ALTER TABLE platform_site_settings
    ADD COLUMN IF NOT EXISTS composer_effect_cascade_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN platform_site_settings.composer_effect_cascade_enabled IS '首页对话框动效是否开启向下流淌效果：true沿输入框与下方卡片外沿流淌飘落、false仅在对话框上方展示（默认关闭）';
