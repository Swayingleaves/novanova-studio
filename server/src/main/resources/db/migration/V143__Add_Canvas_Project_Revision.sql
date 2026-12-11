ALTER TABLE canvas_projects
    ADD COLUMN revision BIGINT NOT NULL DEFAULT 1;

COMMENT ON COLUMN canvas_projects.revision IS '画布修订版本号，用于保存乐观锁冲突检测';
