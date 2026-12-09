CREATE TABLE IF NOT EXISTS platform_site_settings (
    id SMALLINT PRIMARY KEY DEFAULT 1,
    credit_store_url VARCHAR(1024),
    github_url VARCHAR(1024),
    icp_record_number VARCHAR(128),
    footer_brand_text VARCHAR(200) NOT NULL DEFAULT 'Novanova Studio',
    footer_copyright_text VARCHAR(200) NOT NULL DEFAULT '© 2026 All rights reserved',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_platform_site_settings_singleton CHECK (id = 1)
);

COMMENT ON TABLE platform_site_settings IS '平台站点配置（发卡网地址、页头 GitHub 仓库与页脚备案/版权文案），固定单行，由管理后台维护';
COMMENT ON COLUMN platform_site_settings.id IS '固定单行标识';
COMMENT ON COLUMN platform_site_settings.credit_store_url IS '发卡网站地址，留空时购买积分页面不展示外部购买入口';
COMMENT ON COLUMN platform_site_settings.github_url IS '页头展示的项目 GitHub 仓库地址，留空时不显示入口';
COMMENT ON COLUMN platform_site_settings.icp_record_number IS '前端首页页脚展示的 ICP 备案号，留空时不显示备案链接';
COMMENT ON COLUMN platform_site_settings.footer_brand_text IS '前端首页页脚左侧品牌文案，留空时不显示';
COMMENT ON COLUMN platform_site_settings.footer_copyright_text IS '前端首页页脚右侧版权文案，留空时不显示';
COMMENT ON COLUMN platform_site_settings.created_at IS '创建时间';
COMMENT ON COLUMN platform_site_settings.updated_at IS '更新时间';

INSERT INTO platform_site_settings(id, credit_store_url, github_url, icp_record_number, footer_brand_text, footer_copyright_text)
VALUES (1, NULL, 'https://github.com/Swayingleaves/novanova-studio', NULL, 'Novanova Studio', '© 2026 All rights reserved')
ON CONFLICT (id) DO NOTHING;
