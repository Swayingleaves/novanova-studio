-- 为爆款复刻内置效果模板回填示意图封面地址（仅填充尚未设置自定义封面的内置模板）。
WITH builtin(tool_key, template_key) AS (VALUES
    ('singleShot', 'faithful'),
    ('singleShot', 'cinematic'),
    ('singleShot', 'vibrant'),
    ('multiShot', 'storyline'),
    ('multiShot', 'fastCut'),
    ('multiShot', 'vlog'),
    ('characterSwap', 'faceAndStyle'),
    ('characterSwap', 'fashionLook'),
    ('productPromo', 'unboxDemo'),
    ('productPromo', 'lifestyleUse'),
    ('talkingHead', 'knowledgeShare'),
    ('talkingHead', 'emotionalHook')
), configured AS (
    SELECT tools.tool_key,
           jsonb_agg(
               CASE
                   WHEN builtin.template_key IS NOT NULL AND COALESCE(entry->>'coverUrl', '') = ''
                   THEN entry || jsonb_build_object('coverUrl', '/viral-clone/templates/' || tools.tool_key || '-' || builtin.template_key || '.webp')
                   ELSE entry
               END
               ORDER BY position
           ) AS templates
    FROM viral_clone_tools tools
    CROSS JOIN LATERAL jsonb_array_elements(settings->'templates') WITH ORDINALITY AS templates(entry, position)
    LEFT JOIN builtin ON builtin.tool_key = tools.tool_key AND builtin.template_key = entry->>'key'
    GROUP BY tools.tool_key
)
UPDATE viral_clone_tools tools
SET settings = jsonb_set(settings, '{templates}', configured.templates),
    version = version + 1,
    updated_at = now()
FROM configured
WHERE tools.tool_key = configured.tool_key
  AND settings->'templates' IS DISTINCT FROM configured.templates;
