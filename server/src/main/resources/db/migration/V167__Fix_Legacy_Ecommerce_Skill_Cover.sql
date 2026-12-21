-- 补齐旧版内置技能「电商商品图片制作」（无 workflow_id）的默认封面，保留已有自定义封面。
UPDATE skills
SET cover_url = '/skill-covers/e-commerce-product-image-workflow.webp',
    updated_at = CURRENT_TIMESTAMP
WHERE owner_user_id IS NULL
  AND deleted_at IS NULL
  AND COALESCE(NULLIF(BTRIM(workflow_id), ''), name) = '电商商品图片制作'
  AND COALESCE(BTRIM(cover_url), '') = '';
