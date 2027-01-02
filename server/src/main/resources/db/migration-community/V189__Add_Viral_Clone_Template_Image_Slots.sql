-- 爆款复刻官方模板新增「自定义上传图片槽位配置」（与提示词 @图片N 对应）

ALTER TABLE viral_clone_templates
    ADD COLUMN image_slots JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN viral_clone_templates.image_slots IS '自定义上传图片槽位配置数组（每项含 index/label/description/required，与提示词 @图片N 对应）';
