ALTER TABLE storage_objects
    ADD COLUMN IF NOT EXISTS force_delete BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN storage_objects.force_delete IS '用户确认强制删除标记，为 true 时物理清理跳过业务引用撤销保护';
