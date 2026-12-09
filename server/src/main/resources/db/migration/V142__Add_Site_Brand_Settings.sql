ALTER TABLE platform_site_settings
    ADD COLUMN IF NOT EXISTS brand_name VARCHAR(100) NOT NULL DEFAULT 'Novanova Studio',
    ADD COLUMN IF NOT EXISTS brand_logo_url VARCHAR(1024),
    ADD COLUMN IF NOT EXISTS brand_introduction VARCHAR(300);

COMMENT ON COLUMN platform_site_settings.brand_name IS '平台品牌名称，联动侧边栏、登录页、服务协议、下载入口、网页标题与系统邮件';
COMMENT ON COLUMN platform_site_settings.brand_logo_url IS '平台品牌图标地址（支持站内路径或 http(s) 图片地址），留空时使用默认图标';
COMMENT ON COLUMN platform_site_settings.brand_introduction IS '平台品牌简介/副标题，用于登录页副标题与页面描述，留空时使用默认文案';
