-- 仅为未设置封面的官方技能配置随 Web 发布的图片，保留已有自定义封面。
WITH covers(skill_key, url) AS (
    VALUES
        ('角色设定图', '/skill-covers/character-design.webp'),
        ('角色脸部三视图', '/skill-covers/character-face.webp'),
        ('角色三视图', '/skill-covers/character-views.webp'),
        ('e-commerce-product-image-workflow', '/skill-covers/e-commerce-product-image-workflow.webp'),
        ('ecommerce-scene', '/skill-covers/ecommerce-scene.webp'),
        ('ecommerce-selling-points', '/skill-covers/ecommerce-selling-points.webp'),
        ('ecommerce-white-bg', '/skill-covers/ecommerce-white-bg.webp'),
        ('first-last-frame', '/skill-covers/first-last-frame.webp'),
        ('portrait-headshot', '/skill-covers/portrait-headshot.webp'),
        ('portrait-outfit', '/skill-covers/portrait-outfit.webp'),
        ('poster-cover', '/skill-covers/poster-cover.webp'),
        ('场景设定图', '/skill-covers/scene-design.webp'),
        ('still-to-video', '/skill-covers/still-to-video.webp'),
        ('viral-cover-replica', '/skill-covers/viral-cover-replica.webp'),
        ('whitemodel-video', '/skill-covers/whitemodel-video.webp')
), targets AS (
    SELECT s.id, covers.url
    FROM skills s
    JOIN covers ON covers.skill_key = COALESCE(NULLIF(s.workflow_id, ''), s.name)
    WHERE s.owner_user_id IS NULL AND s.deleted_at IS NULL AND COALESCE(BTRIM(s.cover_url), '') = ''
)
UPDATE skills SET cover_url = targets.url FROM targets WHERE skills.id = targets.id;
