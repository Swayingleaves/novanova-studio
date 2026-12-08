ALTER TABLE platform_site_settings
    ADD COLUMN IF NOT EXISTS footer_link_groups JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN platform_site_settings.footer_link_groups IS '前端首页页脚自定义链接分组配置（JSON 数组，含分组标题与条目列表，支持链接、图标与二维码弹窗）';
