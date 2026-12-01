ALTER TABLE platform_email_settings
    ADD COLUMN from_name VARCHAR(120) NOT NULL DEFAULT '';

COMMENT ON COLUMN platform_email_settings.from_name IS '发件人名称，留空则只显示发件人邮箱';
