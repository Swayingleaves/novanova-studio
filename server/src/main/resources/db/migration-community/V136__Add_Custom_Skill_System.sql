ALTER TABLE skills
    ADD COLUMN IF NOT EXISTS skill_mode VARCHAR(32) NOT NULL DEFAULT 'workflow';

ALTER TABLE skills
    DROP CONSTRAINT IF EXISTS ck_skills_target_type;

ALTER TABLE skills
    ADD CONSTRAINT ck_skills_target_type
        CHECK (target_type IN ('image', 'video', 'canvas', 'general', 'canvasSettingGraph'));

ALTER TABLE skills
    DROP CONSTRAINT IF EXISTS ck_skills_skill_mode;

ALTER TABLE skills
    ADD CONSTRAINT ck_skills_skill_mode
        CHECK (skill_mode IN ('workflow', 'rule'));

COMMENT ON COLUMN skills.skill_mode IS '技能模式：workflow主流程技能（单选互斥），rule补充规则或规范（可多选叠加）';
COMMENT ON COLUMN skills.target_type IS '适用范围：image图片生成，video视频生成，canvas画布助手，general全场景通用，canvasSettingGraph画布设定图';
COMMENT ON COLUMN skills.workflow_id IS '技能工作流标识，关联内置编排工作流时填写（未删除技能间唯一），自定义技能可留空';
COMMENT ON COLUMN skills.category IS '市场分类：image图片，video视频，ecommerce电商，portrait人像，viralReplica爆款复刻；私有自定义技能和画布设定图可为空';

ALTER TABLE agent_session
    ADD COLUMN IF NOT EXISTS skill_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN agent_session.skill_ids IS '会话加载的技能ID列表JSON，按选择顺序保存，例如[12, 34]';
