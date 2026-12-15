-- 保留管理员的模板顺序和内部指令，只为内置模板补充公开展示内容。
WITH examples(tool_key, template_key, category, description) AS (VALUES
    ('productImage','studio','棚拍','浅灰背景，柔光突出商品轮廓'),
    ('productImage','daylight','生活','温暖窗光与木质台面'),
    ('productImage','luxury','轻奢','深色展台衬托金属光泽'),
    ('studio','studio','棚拍','纯净背景，清晰呈现细节'),
    ('studio','daylight','生活','窗边茶席，明亮自然'),
    ('studio','luxury','轻奢','用明暗层次勾勒器物'),
    ('retouch','clean','修饰','减少杂点，保留原有纹理'),
    ('retouch','light','光影','提亮暗部，柔化阴影'),
    ('retouch','texture','质感','突出材质与精细纹路'),
    ('recolor','body','整体','替换商品主色，保留配件'),
    ('recolor','detail','局部','只调整指定部位的颜色'),
    ('referenceDesign','faithful','还原','沿用参考图的构图与配色'),
    ('referenceDesign','inspired','创意','重组参考元素，探索新构图'),
    ('poster','launch','上新','明亮的新品陈列，上方留白'),
    ('poster','sale','促销','暖红配色，下方预留优惠区'),
    ('poster','catalog','品牌','右侧陈列，左侧留出文案区'),
    ('imageSet','clean','简约','浅色背景，统一整组光线'),
    ('imageSet','natural','生活','日常场景与自然材质'),
    ('imageSet','premium','轻奢','深色光影，突出产品质感')
), configured AS (
    SELECT tools.tool_key, jsonb_agg(CASE WHEN examples.template_key IS NULL THEN entry ELSE
        jsonb_build_object('category', examples.category, 'description', examples.description,
            'coverUrl', '/ecommerce/templates/' || tools.tool_key || '-' || examples.template_key || '.webp') || entry
        END ORDER BY position) AS templates
    FROM ecommerce_tools tools
    CROSS JOIN LATERAL jsonb_array_elements(settings->'templates') WITH ORDINALITY AS templates(entry, position)
    LEFT JOIN examples ON examples.tool_key=tools.tool_key AND examples.template_key=entry->>'key'
    GROUP BY tools.tool_key
)
UPDATE ecommerce_tools tools SET settings=jsonb_set(settings,'{templates}',configured.templates),
    version=version+1, updated_at=now()
FROM configured WHERE tools.tool_key=configured.tool_key AND settings->'templates' IS DISTINCT FROM configured.templates;
COMMENT ON COLUMN ecommerce_tools.settings IS '名称、开关、模型、内部指令及按顺序配置的效果模板，含分类、简介和封面地址';

-- 仅统计每个位置最后一次提交，未提交完的方案保持可继续状态。
CREATE VIEW ecommerce_image_set_progress AS
SELECT s.set_id, s.team_id, s.user_id, s.created_at, s.stopped,
       s.plan #>> '{input,details,name}' AS name, jsonb_array_length(s.plan->'items') AS total, progress.completed,
       CASE WHEN progress.active THEN 'running'
            WHEN progress.completed=jsonb_array_length(s.plan->'items') THEN 'success'
            WHEN s.stopped THEN 'canceled'
            WHEN progress.failed THEN 'failed'
            WHEN progress.canceled THEN 'canceled'
            ELSE 'waiting' END AS status
FROM ecommerce_image_sets s
CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE latest.white_key IS NOT NULL OR task.status='success')::integer AS completed,
           bool_or(task.status IN ('pending','running')) AS active,
           bool_or(task.status='failed' OR (task.id IS NULL AND latest.white_key IS NULL)) AS failed,
           bool_or(task.status='canceled') AS canceled
    FROM (
        SELECT DISTINCT ON (position) task_id, white_key FROM ecommerce_image_set_attempts
        WHERE set_id=s.set_id ORDER BY position, attempt DESC
    ) latest
    LEFT JOIN ai_generation_tasks task ON task.id=latest.task_id AND task.team_id=s.team_id
        AND task.user_id=s.user_id AND NOT task.data_purged
) progress;
COMMENT ON VIEW ecommerce_image_set_progress IS '根据套图各位置最近一次任务计算的个人作品进度';
