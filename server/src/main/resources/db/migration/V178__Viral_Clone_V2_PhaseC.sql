-- 爆款复刻 V2 Phase C：新增爆款蓝图与批量变体批次表，并为任务表补外键与部分索引。

CREATE TABLE viral_clone_blueprints (
    id uuid PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    storage_id_snapshot varchar(64),
    version bigint NOT NULL DEFAULT 1,
    scope varchar(24) NOT NULL CHECK (scope IN ('personal','team','official')),
    title varchar(120) NOT NULL,
    category varchar(32) NOT NULL DEFAULT '',
    tool_key varchar(64) NOT NULL REFERENCES viral_clone_tools(tool_key),
    cover_storage_key varchar(500),
    source_video_key varchar(500) NOT NULL,
    duration_ms integer NOT NULL DEFAULT 0,
    shot_count integer NOT NULL DEFAULT 1,
    blueprint_spec jsonb NOT NULL,
    use_count integer NOT NULL DEFAULT 0,
    status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active','offline','deleted')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE viral_clone_blueprints IS '爆款复刻蓝图模板表（与具体替换素材解耦，一次拆解多次派生）';
COMMENT ON COLUMN viral_clone_blueprints.id IS '蓝图唯一标识';
COMMENT ON COLUMN viral_clone_blueprints.team_id IS '所属团队标识（官方蓝图为 0）';
COMMENT ON COLUMN viral_clone_blueprints.user_id IS '创建者用户标识';
COMMENT ON COLUMN viral_clone_blueprints.storage_id_snapshot IS '创建时对象存储配置快照标识';
COMMENT ON COLUMN viral_clone_blueprints.version IS '乐观锁版本号';
COMMENT ON COLUMN viral_clone_blueprints.scope IS '可见范围：personal个人私有，team团队共享，official官方广场';
COMMENT ON COLUMN viral_clone_blueprints.title IS '蓝图标题';
COMMENT ON COLUMN viral_clone_blueprints.category IS '蓝图分类标签';
COMMENT ON COLUMN viral_clone_blueprints.tool_key IS '来源复刻场景模式标识';
COMMENT ON COLUMN viral_clone_blueprints.cover_storage_key IS '蓝图封面图存储键';
COMMENT ON COLUMN viral_clone_blueprints.source_video_key IS '原参考视频存储键';
COMMENT ON COLUMN viral_clone_blueprints.duration_ms IS '原参考视频时长（毫秒）';
COMMENT ON COLUMN viral_clone_blueprints.shot_count IS '分镜数量';
COMMENT ON COLUMN viral_clone_blueprints.blueprint_spec IS '蓝图结构快照（摘要、槽位、镜头模板、包装与物理媒体坐标）';
COMMENT ON COLUMN viral_clone_blueprints.use_count IS '累计套用次数';
COMMENT ON COLUMN viral_clone_blueprints.status IS '蓝图状态：active生效，offline下架，deleted软删';
COMMENT ON COLUMN viral_clone_blueprints.created_at IS '创建时间';
COMMENT ON COLUMN viral_clone_blueprints.updated_at IS '更新时间';
CREATE INDEX idx_viral_clone_blueprints_scope ON viral_clone_blueprints(scope, team_id, updated_at DESC);
CREATE INDEX idx_viral_clone_blueprints_owner ON viral_clone_blueprints(team_id, user_id, updated_at DESC);
CREATE TRIGGER capture_task_resources BEFORE INSERT ON viral_clone_blueprints FOR EACH ROW EXECUTE FUNCTION capture_task_resources();

CREATE TABLE viral_clone_batches (
    id uuid PRIMARY KEY,
    team_id bigint NOT NULL REFERENCES teams(id),
    user_id bigint NOT NULL,
    storage_id_snapshot varchar(64),
    request_id uuid NOT NULL,
    blueprint_id uuid NOT NULL REFERENCES viral_clone_blueprints(id),
    title varchar(120) NOT NULL,
    total_count integer NOT NULL CHECK (total_count > 0),
    status varchar(24) NOT NULL DEFAULT 'running' CHECK (status IN ('running','success','partialSuccess','failed','canceled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (team_id, user_id, request_id)
);
COMMENT ON TABLE viral_clone_batches IS '爆款复刻批量变体任务批次表';
COMMENT ON COLUMN viral_clone_batches.id IS '批次唯一标识';
COMMENT ON COLUMN viral_clone_batches.team_id IS '发起时所属团队标识';
COMMENT ON COLUMN viral_clone_batches.user_id IS '发起用户标识';
COMMENT ON COLUMN viral_clone_batches.storage_id_snapshot IS '创建时对象存储配置快照标识';
COMMENT ON COLUMN viral_clone_batches.request_id IS '批次幂等请求标识';
COMMENT ON COLUMN viral_clone_batches.blueprint_id IS '关联的源爆款蓝图标识';
COMMENT ON COLUMN viral_clone_batches.title IS '批次标题';
COMMENT ON COLUMN viral_clone_batches.total_count IS '变体任务总数';
COMMENT ON COLUMN viral_clone_batches.status IS '批次状态：running/success/partialSuccess/failed/canceled';
COMMENT ON COLUMN viral_clone_batches.created_at IS '创建时间';
COMMENT ON COLUMN viral_clone_batches.updated_at IS '更新时间';
CREATE INDEX idx_viral_clone_batches_owner ON viral_clone_batches(team_id, user_id, created_at DESC);
CREATE TRIGGER capture_task_resources BEFORE INSERT ON viral_clone_batches FOR EACH ROW EXECUTE FUNCTION capture_task_resources();

ALTER TABLE viral_clone_jobs
    ADD CONSTRAINT fk_viral_clone_jobs_blueprint FOREIGN KEY (blueprint_id) REFERENCES viral_clone_blueprints(id),
    ADD CONSTRAINT fk_viral_clone_jobs_batch FOREIGN KEY (batch_id) REFERENCES viral_clone_batches(id);

CREATE INDEX idx_viral_clone_jobs_batch ON viral_clone_jobs(team_id, user_id, batch_id) WHERE batch_id IS NOT NULL;
