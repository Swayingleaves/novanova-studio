-- 爆款复刻 V2 Phase A：新增锚点镜、分析重试/批次记录、包装版本与配置、关键帧网格图，并放开各场景时长与镜头上限。

ALTER TABLE viral_clone_jobs
    ADD COLUMN anchor_shot_index integer NOT NULL DEFAULT 1 CHECK (anchor_shot_index > 0),
    ADD COLUMN analysis_attempt integer NOT NULL DEFAULT 0,
    ADD COLUMN analysis_task_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN composition_version integer NOT NULL DEFAULT 1,
    ADD COLUMN composition_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN blueprint_id uuid,
    ADD COLUMN batch_id uuid;

COMMENT ON COLUMN viral_clone_jobs.anchor_shot_index IS '主视觉锚点镜头序号，从 1 开始';
COMMENT ON COLUMN viral_clone_jobs.analysis_attempt IS '多模态分析结构修复自动重试次数，上限为 1';
COMMENT ON COLUMN viral_clone_jobs.analysis_task_ids IS '多模态分析各批次及修复重试子任务标识列表';
COMMENT ON COLUMN viral_clone_jobs.composition_version IS '成片包装配置乐观锁版本号，防止旧合片覆盖新包装';
COMMENT ON COLUMN viral_clone_jobs.composition_spec IS '成片合成与视觉包装配置（字幕样式、转场、开场标题等）';
COMMENT ON COLUMN viral_clone_jobs.blueprint_id IS '可选关联的源爆款蓝图标识（Phase C 使用）';
COMMENT ON COLUMN viral_clone_jobs.batch_id IS '可选关联的批量变体批次标识（Phase C 使用）';

ALTER TABLE viral_clone_shots
    ADD COLUMN contact_sheet_key varchar(500),
    ADD COLUMN overlay_data jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN viral_clone_shots.contact_sheet_key IS '该镜头 2×2 关键帧网格图存储键，供多模态拆解与详情核对';
COMMENT ON COLUMN viral_clone_shots.overlay_data IS '单镜头字幕、高亮词、左上角角标及未来语音对齐扩展字段';

-- 放开除 multiShot 外其余场景的硬上限，避免统一主工作台智能路由被 15s/1镜 拦截。
UPDATE viral_clone_tools
SET settings = jsonb_set(
        jsonb_set(settings, '{maxDurationSeconds}', '60'::jsonb),
        '{maxShots}', '12'::jsonb
    ),
    updated_at = now()
WHERE tool_key IN ('singleShot', 'characterSwap', 'productPromo', 'talkingHead');
