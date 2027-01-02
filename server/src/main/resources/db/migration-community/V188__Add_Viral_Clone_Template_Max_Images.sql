-- 爆款复刻官方模板新增「最多上传参考图片数」（1~9，默认 1）

ALTER TABLE viral_clone_templates
    ADD COLUMN max_images INTEGER NOT NULL DEFAULT 1 CHECK (max_images BETWEEN 1 AND 9);

COMMENT ON COLUMN viral_clone_templates.max_images IS '允许用户上传的参考图片最大张数（1~9，默认1）';
