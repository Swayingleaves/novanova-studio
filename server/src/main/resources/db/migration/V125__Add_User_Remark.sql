-- 为用户表新增管理员备注字段（最多20字符）
ALTER TABLE users
    ADD COLUMN remark VARCHAR(20);

COMMENT ON COLUMN users.remark IS '管理员备注（最多20字符）';
