CREATE TABLE ip_blacklist (
    id BIGSERIAL PRIMARY KEY,
    ip_rule VARCHAR(64) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at TIMESTAMPTZ,
    remark VARCHAR(255) NOT NULL DEFAULT '',
    created_by BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uk_ip_blacklist_ip_rule ON ip_blacklist (ip_rule);
CREATE INDEX idx_ip_blacklist_enabled_expires ON ip_blacklist (enabled, expires_at);

COMMENT ON TABLE ip_blacklist IS '应用层IP封禁黑名单规则表';
COMMENT ON COLUMN ip_blacklist.id IS '主键ID';
COMMENT ON COLUMN ip_blacklist.ip_rule IS '封禁规则，支持单个IPv4/IPv6或CIDR网段';
COMMENT ON COLUMN ip_blacklist.enabled IS '是否启用封禁规则';
COMMENT ON COLUMN ip_blacklist.expires_at IS '过期时间，为空表示永久封禁';
COMMENT ON COLUMN ip_blacklist.remark IS '封禁备注';
COMMENT ON COLUMN ip_blacklist.created_by IS '创建管理员用户ID';
COMMENT ON COLUMN ip_blacklist.created_at IS '创建时间';
COMMENT ON COLUMN ip_blacklist.updated_at IS '更新时间';
