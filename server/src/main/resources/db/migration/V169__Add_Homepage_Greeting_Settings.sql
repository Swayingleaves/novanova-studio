ALTER TABLE platform_site_settings
    ADD COLUMN IF NOT EXISTS homepage_greeting_text VARCHAR(80),
    ADD COLUMN IF NOT EXISTS homepage_greeting_show_logo BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS homepage_greeting_spans JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN platform_site_settings.homepage_greeting_text IS '首页欢迎词自定义文案（最多 80 字，为空时沿用系统默认多语言欢迎词）';
COMMENT ON COLUMN platform_site_settings.homepage_greeting_show_logo IS '首页欢迎词左侧是否显示站点品牌 Logo：true显示、false隐藏';
COMMENT ON COLUMN platform_site_settings.homepage_greeting_spans IS '首页欢迎词分段字体配置 JSON 数组，元素包含 start、end、fontKey';
