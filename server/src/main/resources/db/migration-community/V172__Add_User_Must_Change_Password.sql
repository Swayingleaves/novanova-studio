-- 为用户表增加强制修改密码标记，管理员重置为临时密码后设为 TRUE，用户改密完成后清除
ALTER TABLE users
    ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN users.must_change_password IS '是否需要在下次登录后强制修改密码（管理员重置临时密码后置为 true，用户完成改密后置为 false）';
