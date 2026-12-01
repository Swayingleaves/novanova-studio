-- 扩容用户头像及第三方登录头像字段长度，避免 Google 等 OAuth2 渠道长头像 URL 登录失败
ALTER TABLE users
    ALTER COLUMN avatar TYPE VARCHAR(1024);

ALTER TABLE user_identity_bindings
    ALTER COLUMN provider_avatar TYPE VARCHAR(1024);

COMMENT ON COLUMN users.avatar IS '头像URL（最大1024字符）';
COMMENT ON COLUMN user_identity_bindings.provider_avatar IS '第三方返回头像（最大1024字符）';
