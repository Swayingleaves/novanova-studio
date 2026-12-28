-- 管理员手动调整用户永久云存储容量的审计记录。
CREATE TABLE storage_capacity_adjustments (
    id VARCHAR(64) PRIMARY KEY,
    team_id BIGINT NOT NULL DEFAULT current_team_id() REFERENCES teams(id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    operator_user_id BIGINT NOT NULL REFERENCES users(id),
    change_bytes BIGINT NOT NULL CHECK (change_bytes <> 0),
    purchased_bytes_after BIGINT NOT NULL CHECK (purchased_bytes_after >= 0),
    reason VARCHAR(200) NOT NULL CHECK (length(trim(reason)) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
COMMENT ON TABLE storage_capacity_adjustments IS '管理员手动调整用户永久云存储容量的审计记录';
COMMENT ON COLUMN storage_capacity_adjustments.id IS '调整记录标识';
COMMENT ON COLUMN storage_capacity_adjustments.team_id IS '调整生效的空间标识，零表示平台';
COMMENT ON COLUMN storage_capacity_adjustments.user_id IS '被调整容量的用户标识';
COMMENT ON COLUMN storage_capacity_adjustments.operator_user_id IS '执行调整的管理员用户标识';
COMMENT ON COLUMN storage_capacity_adjustments.change_bytes IS '本次调整字节数，正数增加、负数扣减，一G为十亿字节';
COMMENT ON COLUMN storage_capacity_adjustments.purchased_bytes_after IS '调整后该用户已购或手动扩容的永久容量总字节数';
COMMENT ON COLUMN storage_capacity_adjustments.reason IS '管理员填写的调整原因';
COMMENT ON COLUMN storage_capacity_adjustments.created_at IS '调整时间';

CREATE INDEX idx_storage_capacity_adjustments_user ON storage_capacity_adjustments(team_id, user_id, created_at DESC);

ALTER TABLE storage_capacity_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_capacity_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY capacity_space_scope ON storage_capacity_adjustments
    USING (team_system_access() OR team_id = current_team_id())
    WITH CHECK (team_system_access() OR team_id = current_team_id());
