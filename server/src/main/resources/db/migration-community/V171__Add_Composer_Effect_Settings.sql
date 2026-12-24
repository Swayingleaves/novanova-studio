ALTER TABLE platform_site_settings
    ADD COLUMN IF NOT EXISTS composer_effect_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS composer_effect_theme VARCHAR(32) NOT NULL DEFAULT 'snow',
    ADD COLUMN IF NOT EXISTS composer_effect_density INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN IF NOT EXISTS composer_effect_pile_height INTEGER NOT NULL DEFAULT 16;

COMMENT ON COLUMN platform_site_settings.composer_effect_enabled IS '对话框上方动效总开关：true开启、false关闭（默认关闭）';
COMMENT ON COLUMN platform_site_settings.composer_effect_theme IS '对话框上方动效预设主题：snow雪花、firecracker爆竹礼炮、flower鲜花花瓣、leaf秋日落叶、confetti彩纸屑庆典';
COMMENT ON COLUMN platform_site_settings.composer_effect_density IS '对话框上方动效飘落密度（20-100，默认 60）';
COMMENT ON COLUMN platform_site_settings.composer_effect_pile_height IS '对话框上方动效底部堆积高度像素（0-28，0表示不堆积，默认 16）';
