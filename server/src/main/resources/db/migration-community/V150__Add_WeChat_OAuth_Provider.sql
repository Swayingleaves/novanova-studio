INSERT INTO platform_oauth_providers (provider) VALUES ('wechat') ON CONFLICT (provider) DO NOTHING;

COMMENT ON COLUMN platform_oauth_providers.provider IS '渠道标识，与认证渠道实现保持一致：google、linuxDo、douyin 或 wechat';
