-- 剧本质量增强与剧本↔漫剧零损耗桥接字段
ALTER TABLE script_projects
    ADD COLUMN template_key VARCHAR(64) NOT NULL DEFAULT '';
COMMENT ON COLUMN script_projects.template_key IS '创建项目时采用的剧本模板标识';

ALTER TABLE script_episodes
    ADD COLUMN opening_hook TEXT NOT NULL DEFAULT '';
COMMENT ON COLUMN script_episodes.opening_hook IS '本集开场前3秒视觉或冲突钩子';

ALTER TABLE script_blocks
    ADD COLUMN delivery_type VARCHAR(24) NOT NULL DEFAULT 'normal',
    ADD COLUMN emotion_cue VARCHAR(160) NOT NULL DEFAULT '';
COMMENT ON COLUMN script_blocks.delivery_type IS '对白/旁白传递方式：normal/os/vo/phone/broadcast';
COMMENT ON COLUMN script_blocks.emotion_cue IS '表演情绪、语气或微表情提示';

ALTER TABLE comic_drama_shot_drafts
    ADD COLUMN base_scope_digest VARCHAR(64) NOT NULL DEFAULT '';
COMMENT ON COLUMN comic_drama_shot_drafts.base_scope_digest IS '拆分范围内的剧本与视觉设定SHA-256内容指纹';

-- 防止并发初始化重复预建同一剧本角色/场景资产（prop允许多个道具共用来源实体）
CREATE UNIQUE INDEX uq_comic_drama_assets_source_entity
    ON comic_drama_assets (script_project_id, asset_type, source_entity_id)
    WHERE source_entity_id IS NOT NULL AND asset_type IN ('character', 'scene');
