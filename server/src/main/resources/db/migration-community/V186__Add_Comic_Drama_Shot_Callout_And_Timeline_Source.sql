ALTER TABLE comic_drama_shots
    ADD COLUMN screen_text_callout VARCHAR(120) NOT NULL DEFAULT '';
COMMENT ON COLUMN comic_drama_shots.screen_text_callout IS '画面关键信息花字提示，用于非对白文字证据、规则牌或身份标识的后期花字轨同步（建议不超过24字）';

ALTER TABLE comic_drama_timeline_texts
    ADD COLUMN source_shot_id VARCHAR(64),
    ADD COLUMN auto_generated BOOLEAN NOT NULL DEFAULT FALSE;
COMMENT ON COLUMN comic_drama_timeline_texts.source_shot_id IS '自动同步来源镜头标识，人工创建或脱离镜头的片段可为空';
COMMENT ON COLUMN comic_drama_timeline_texts.auto_generated IS '是否由系统从镜头对白或花字自动同步生成；人工编辑保存后置为 FALSE 以防覆盖';

CREATE INDEX idx_comic_drama_timeline_texts_source_shot
    ON comic_drama_timeline_texts(script_project_id, source_shot_id)
    WHERE source_shot_id IS NOT NULL;
