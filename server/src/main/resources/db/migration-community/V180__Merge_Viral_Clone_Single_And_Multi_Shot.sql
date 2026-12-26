-- 将 singleShot 与 multiShot 统一合并为「短视频一键复刻」，并入 multiShot 内置模板并下架 multiShot 独立入口（保留记录兼容历史任务外键）。
WITH merged AS (
    SELECT single.tool_key,
           COALESCE(
               (
                   SELECT jsonb_agg(item ORDER BY ord)
                   FROM (
                       SELECT s.elem AS item, s.ord AS ord
                       FROM jsonb_array_elements(COALESCE(single.settings->'templates', '[]'::jsonb)) WITH ORDINALITY AS s(elem, ord)
                       UNION ALL
                       SELECT CASE
                                  WHEN COALESCE(m.elem->>'coverUrl', '') = ''
                                       AND (m.elem->>'key') IN ('storyline', 'fastCut', 'vlog')
                                  THEN m.elem || jsonb_build_object('coverUrl', '/viral-clone/templates/multiShot-' || (m.elem->>'key') || '.webp')
                                  ELSE m.elem
                              END AS item,
                              10000 + m.ord AS ord
                       FROM viral_clone_tools multi
                       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(multi.settings->'templates', '[]'::jsonb)) WITH ORDINALITY AS m(elem, ord)
                       WHERE multi.tool_key = 'multiShot'
                         AND NOT EXISTS (
                             SELECT 1
                             FROM jsonb_array_elements(COALESCE(single.settings->'templates', '[]'::jsonb)) AS existing(elem)
                             WHERE existing.elem->>'key' = m.elem->>'key'
                         )
                   ) combined
               ),
               '[]'::jsonb
           ) AS templates
    FROM viral_clone_tools single
    WHERE single.tool_key = 'singleShot'
)
UPDATE viral_clone_tools tools
SET settings = jsonb_set(
        jsonb_set(
            jsonb_set(
                jsonb_set(
                    jsonb_set(
                        jsonb_set(tools.settings, '{name}', to_jsonb('短视频一键复刻'::text)),
                        '{description}', to_jsonb('上传参考爆款短视频，自动识别单/多镜头切点并匹配直出或首帧精控，一键完成复刻合片。'::text)
                    ),
                    '{instruction}', to_jsonb('按原视频镜头节奏与叙事结构进行复刻。单镜时严格还原构图、景别、光影色调、机位运动和主体动作；多镜时确保跨镜头人物外貌、服装、场景色调与转场衔接高度连贯；若提供替换人物或商品图，须保持其面部五官、服饰或产品包装一致并自然融入场景。'::text)
                ),
                '{maxDurationSeconds}', to_jsonb(GREATEST(COALESCE((tools.settings->>'maxDurationSeconds')::int, 0), 60))
            ),
            '{maxShots}', to_jsonb(GREATEST(COALESCE((tools.settings->>'maxShots')::int, 0), 12))
        ),
        '{templates}', merged.templates
    ),
    version = tools.version + 1,
    updated_at = now()
FROM merged
WHERE tools.tool_key = merged.tool_key;

UPDATE viral_clone_tools
SET settings = jsonb_set(settings, '{enabled}', 'false'::jsonb),
    version = version + 1,
    updated_at = now()
WHERE tool_key = 'multiShot';
