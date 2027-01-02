-- 爆款复刻「复刻模板」库与全局默认配置（单镜直出/单镜首帧精控，隐藏内部提示词）

INSERT INTO viral_clone_tools (tool_key, version, settings)
VALUES (
    'templateHub',
    1,
    '{
        "name": "复刻模板",
        "description": "精选单镜爆款模板，上传人物图一键出片",
        "enabled": true,
        "analysisModel": "",
        "imageModels": [],
        "defaultImageModel": "",
        "videoModels": [],
        "defaultVideoModel": "",
        "maxDurationSeconds": 15,
        "maxShots": 1,
        "instruction": "",
        "templates": [],
        "defaultCloneMode": "direct",
        "defaultResolution": "720p",
        "defaultAspectRatio": "auto",
        "defaultImageQuality": "medium",
        "defaultImageResolution": "2K",
        "defaultAudioStrategy": "native"
    }'::jsonb
)
ON CONFLICT (tool_key) DO NOTHING;

CREATE TABLE viral_clone_templates (
    id UUID PRIMARY KEY,
    title VARCHAR(80) NOT NULL,
    description VARCHAR(300) NOT NULL DEFAULT '',
    category VARCHAR(32) NOT NULL DEFAULT '',
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    cover_storage_key VARCHAR(500),
    source_video_key VARCHAR(500) NOT NULL,
    source_frame_key VARCHAR(500),
    duration_ms INTEGER NOT NULL DEFAULT 5000 CHECK (duration_ms > 0),
    width INTEGER NOT NULL DEFAULT 720 CHECK (width > 0),
    height INTEGER NOT NULL DEFAULT 1280 CHECK (height > 0),
    clone_mode VARCHAR(24) NOT NULL DEFAULT '' CHECK (clone_mode IN ('', 'direct', 'storyboard')),
    prompt TEXT NOT NULL DEFAULT '',
    frame_prompt TEXT NOT NULL DEFAULT '',
    audio_strategy VARCHAR(24) NOT NULL DEFAULT '' CHECK (audio_strategy IN ('', 'native', 'keepSource', 'mute')),
    model_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
    media_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_weight INTEGER NOT NULL DEFAULT 0,
    use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'offline', 'deleted')),
    version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE viral_clone_templates IS '爆款复刻官方单镜模板库';
COMMENT ON COLUMN viral_clone_templates.id IS '模板唯一标识';
COMMENT ON COLUMN viral_clone_templates.title IS '模板标题';
COMMENT ON COLUMN viral_clone_templates.description IS '面向用户展示的公开简介';
COMMENT ON COLUMN viral_clone_templates.category IS '模板分类名称';
COMMENT ON COLUMN viral_clone_templates.tags IS '模板标签JSON字符串数组';
COMMENT ON COLUMN viral_clone_templates.cover_storage_key IS '封面图逻辑存储键，为空时回退原首帧图';
COMMENT ON COLUMN viral_clone_templates.source_video_key IS '原参考视频逻辑存储键';
COMMENT ON COLUMN viral_clone_templates.source_frame_key IS '原参考视频首帧图逻辑存储键，首帧精控模式必填';
COMMENT ON COLUMN viral_clone_templates.duration_ms IS '原参考视频时长（毫秒）';
COMMENT ON COLUMN viral_clone_templates.width IS '原参考视频像素宽度';
COMMENT ON COLUMN viral_clone_templates.height IS '原参考视频像素高度';
COMMENT ON COLUMN viral_clone_templates.clone_mode IS '复刻模式：空串继承全局默认，direct单镜直出，storyboard单镜首帧精控';
COMMENT ON COLUMN viral_clone_templates.prompt IS '隐藏内部视频提示词，仅平台管理员可见';
COMMENT ON COLUMN viral_clone_templates.frame_prompt IS '隐藏内部首帧图提示词，仅平台管理员可见';
COMMENT ON COLUMN viral_clone_templates.audio_strategy IS '音频策略：空串继承全局默认，native模型原生配音，keepSource保留原音轨，mute静音';
COMMENT ON COLUMN viral_clone_templates.model_overrides IS '单模板模型与参数覆写JSON，为空表示继承templateHub全局默认配置';
COMMENT ON COLUMN viral_clone_templates.media_snapshot IS '固化的物理对象存储坐标数组，用于跨空间签发、零拷贝引用与GC保护';
COMMENT ON COLUMN viral_clone_templates.sort_weight IS '排序权重，值越大越靠前';
COMMENT ON COLUMN viral_clone_templates.use_count IS '累计复刻使用次数';
COMMENT ON COLUMN viral_clone_templates.status IS '模板状态：draft草稿，published已上架，offline已下架，deleted软删除';
COMMENT ON COLUMN viral_clone_templates.version IS '乐观锁版本号';
COMMENT ON COLUMN viral_clone_templates.created_by IS '创建管理员用户ID';
COMMENT ON COLUMN viral_clone_templates.created_at IS '创建时间';
COMMENT ON COLUMN viral_clone_templates.updated_at IS '最后更新时间';

CREATE INDEX idx_viral_clone_templates_public_list
    ON viral_clone_templates (category, sort_weight DESC, use_count DESC, updated_at DESC, id DESC)
    WHERE status = 'published';

CREATE INDEX idx_viral_clone_templates_public_latest
    ON viral_clone_templates (created_at DESC, id DESC)
    WHERE status = 'published';

CREATE INDEX idx_viral_clone_templates_admin_list
    ON viral_clone_templates (status, updated_at DESC, id DESC)
    WHERE status <> 'deleted';

CREATE INDEX idx_viral_clone_templates_media_snapshot_gin
    ON viral_clone_templates USING GIN (media_snapshot)
    WHERE status <> 'deleted';

ALTER TABLE viral_clone_jobs
    ADD COLUMN template_id UUID REFERENCES viral_clone_templates(id) ON DELETE SET NULL,
    ADD COLUMN internal_prompt_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN viral_clone_jobs.template_id IS '来源复刻模板ID，非模板任务为空';
COMMENT ON COLUMN viral_clone_jobs.internal_prompt_snapshot IS '服务端内部隐藏提示词快照（prompt/framePrompt/templateTitle），严禁下发普通用户';

CREATE INDEX idx_viral_clone_jobs_template_id
    ON viral_clone_jobs (team_id, user_id, template_id, created_at DESC)
    WHERE template_id IS NOT NULL;
