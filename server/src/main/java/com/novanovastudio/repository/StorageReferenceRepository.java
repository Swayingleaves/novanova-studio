package com.novanovastudio.repository;

import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;

/**
 * 按媒体存储键、对象键和历史地址检查仍然有效的业务引用及其用途来源。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-26 21:38
 */
@Repository
@RequiredArgsConstructor
public class StorageReferenceRepository {

    /** 读取引用时显式限定媒体所有者和团队空间。 */
    private final DatabaseClient databaseClient;

    /** 对一批候选对象只扫描一次当前用户的业务快照，并同时产出引用来源中文用途标签。 */
    private static final String REFERENCE_USAGES_LOOKUP = """
            WITH targets AS (%s),
            snapshots AS (
                SELECT '素材库资产' AS usage_label, asset_data AS data FROM assets WHERE team_id = :teamId AND user_id = :userId AND status = 1
                UNION ALL SELECT '电商商品套图', plan FROM ecommerce_image_sets WHERE team_id = :teamId AND user_id = :userId
                UNION ALL SELECT '电商营销海报草稿', document FROM ecommerce_poster_drafts WHERE team_id = :teamId AND user_id = :userId
                UNION ALL SELECT '电商商品档案', profile FROM ecommerce_products WHERE team_id = :teamId AND user_id = :userId
                UNION ALL SELECT '电商生图记录', run.inputs FROM ecommerce_runs run
                    JOIN ai_generation_tasks task ON task.id = run.task_id AND NOT task.data_purged
                    WHERE run.team_id = :teamId AND run.user_id = :userId AND task.task_type = 'image'
                UNION ALL SELECT '画布项目', project_data FROM canvas_projects WHERE team_id = :teamId AND user_id = :userId AND status = 1
                UNION ALL SELECT '历史生成记录', log_data FROM generation_logs WHERE team_id = :teamId AND user_id = :userId AND status = 1
                UNION ALL SELECT '进行中的生成任务', request_data FROM ai_generation_tasks
                    WHERE team_id = :teamId AND user_id = :userId AND status IN ('pending', 'queued', 'running')
                UNION ALL SELECT '进行中的视频合成任务', source_storage_keys FROM video_composition_tasks
                    WHERE team_id = :teamId AND user_id = :userId AND status IN ('pending', 'queued', 'running')
                UNION ALL SELECT '漫剧项目', result.result_data FROM comic_drama_media_results result
                    JOIN comic_drama_projects project USING (script_project_id)
                    WHERE project.team_id = :teamId AND project.user_id = :userId
                UNION ALL SELECT '漫剧项目', version.reference_media FROM comic_drama_asset_versions version
                    JOIN comic_drama_assets asset ON asset.id = version.asset_id
                    JOIN comic_drama_projects project ON project.script_project_id = asset.script_project_id
                    WHERE project.team_id = :teamId AND project.user_id = :userId
                UNION ALL SELECT '爆款复刻角色档案', profile FROM viral_clone_personas
                    WHERE team_id = :teamId AND user_id = :userId
                UNION ALL SELECT '爆款复刻任务', inputs FROM viral_clone_jobs
                    WHERE team_id = :teamId AND user_id = :userId AND status <> 'canceled'
                UNION ALL SELECT '爆款复刻任务', result_data FROM viral_clone_jobs
                    WHERE team_id = :teamId AND user_id = :userId AND status <> 'canceled'
                UNION ALL SELECT '爆款复刻分镜包装', shot.overlay_data FROM viral_clone_shots shot
                    JOIN viral_clone_jobs job ON job.id = shot.job_id
                    WHERE job.team_id = :teamId AND job.user_id = :userId AND job.status <> 'canceled'
                UNION ALL SELECT '爆款复刻蓝图', blueprint_spec FROM viral_clone_blueprints
                    WHERE team_id = :teamId AND user_id = :userId AND status <> 'deleted'
            ),
            reference_values AS (
                SELECT snapshots.usage_label, item.value #>> '{}' AS value
                FROM snapshots CROSS JOIN LATERAL jsonb_path_query(data, 'strict $.** ? (@.type() == "string")') item(value)
                UNION ALL SELECT '电商商品套图', item.white_key FROM ecommerce_image_set_attempts item
                    JOIN ecommerce_image_sets parent USING (set_id)
                    WHERE parent.team_id = :teamId AND parent.user_id = :userId AND item.white_key IS NOT NULL
                UNION ALL SELECT '漫剧项目', voice.audio_storage_key FROM comic_drama_voice_tracks voice
                    JOIN comic_drama_projects project USING (script_project_id)
                    WHERE project.team_id = :teamId AND project.user_id = :userId
                UNION ALL SELECT '爆款复刻分镜素材', shot_key.value FROM viral_clone_shots shot
                    JOIN viral_clone_jobs job ON job.id = shot.job_id
                    CROSS JOIN LATERAL (VALUES (shot.source_frame_key), (shot.source_clip_key),
                        (shot.contact_sheet_key), (shot.frame_storage_key), (shot.video_storage_key)) AS shot_key(value)
                    WHERE job.team_id = :teamId AND job.user_id = :userId AND job.status <> 'canceled'
                      AND shot_key.value IS NOT NULL
                UNION ALL SELECT '剧本创作项目', cover_url FROM script_projects
                    WHERE team_id = :teamId AND user_id = :userId AND status = 1
                UNION ALL SELECT '电商工具模板封面', item->>'coverUrl' FROM ecommerce_tools
                    CROSS JOIN LATERAL jsonb_array_elements(settings->'templates') item WHERE :teamId = 0
                UNION ALL SELECT '爆款复刻模板封面', item->>'coverUrl' FROM viral_clone_tools
                    CROSS JOIN LATERAL jsonb_array_elements(settings->'templates') item WHERE :teamId = 0
                UNION ALL SELECT '爆款复刻官方模板', tpl_key.value FROM viral_clone_templates tpl
                    CROSS JOIN LATERAL (VALUES (tpl.cover_storage_key), (tpl.source_video_key), (tpl.source_frame_key)) AS tpl_key(value)
                    WHERE :teamId = 0 AND tpl.status <> 'deleted' AND tpl_key.value IS NOT NULL
                UNION ALL SELECT '爆款复刻蓝图', bp.cover_storage_key FROM viral_clone_blueprints bp
                    WHERE bp.team_id = :teamId AND bp.user_id = :userId AND bp.status <> 'deleted' AND bp.cover_storage_key IS NOT NULL
                UNION ALL SELECT '爆款复刻蓝图', bp.source_video_key FROM viral_clone_blueprints bp
                    WHERE bp.team_id = :teamId AND bp.user_id = :userId AND bp.status <> 'deleted' AND bp.source_video_key IS NOT NULL
                UNION ALL SELECT '风格配置封面', cover_url FROM generation_styles WHERE team_id = :teamId AND deleted_at IS NULL
                UNION ALL SELECT '技能封面', cover_url FROM skills WHERE team_id = :teamId AND deleted_at IS NULL
                UNION ALL SELECT '提示词库封面', cover_url FROM prompt_library WHERE team_id = :teamId AND deleted_at IS NULL
                UNION ALL SELECT '首页展示案例', media_url FROM homepage_showcases WHERE team_id = :teamId AND deleted_at IS NULL
                UNION ALL SELECT '首页展示案例', thumbnail_url FROM homepage_showcases WHERE team_id = :teamId AND deleted_at IS NULL
            ),
            normalized_references AS MATERIALIZED (
                SELECT DISTINCT usage_label, split_part(split_part(value, '?', 1), '#', 1) AS value FROM reference_values
                WHERE length(value) BETWEEN 1 AND 2048
            ),
            matched_usages AS (
                SELECT DISTINCT target.identifier, reference.usage_label
                FROM targets target
                JOIN normalized_references reference
                  ON reference.value IN (target.storage_key, target.object_key, target.cover_key,
                      split_part(split_part(target.object_url, '?', 1), '#', 1),
                      split_part(split_part(target.source_url, '?', 1), '#', 1))
                UNION
                SELECT target.identifier, '剧本创作项目'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM script_source_documents document JOIN script_projects project ON project.id = document.project_id
                    WHERE project.team_id = :teamId AND project.user_id = :userId AND project.status = 1
                      AND document.storage_config_id = target.storage_id AND document.object_key = target.object_key
                )
                UNION
                SELECT target.identifier, '开放平台应用图标'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM platform_oauth_clients client
                    WHERE client.logo_storage_id = target.storage_id AND client.logo_object_key = target.object_key
                )
                UNION
                SELECT target.identifier, '分享作品'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM shared_work_media media JOIN shared_works work USING (share_code)
                    WHERE media.storage_id = target.storage_id AND media.cleaned_at IS NULL
                      AND work.work_status NOT IN ('withdrawn', 'failed')
                      AND (work.work_status <> 'preparing' OR work.updated_at >= CURRENT_TIMESTAMP - INTERVAL '2 hours')
                      AND (media.object_key IN (target.object_key, target.cover_key)
                           OR media.cover_object_key IN (target.object_key, target.cover_key))
                )
                UNION
                SELECT target.identifier, '分享作品'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM shared_work_copy_jobs copy
                    WHERE copy.copy_status = 'preparing' AND copy.updated_at >= CURRENT_TIMESTAMP - INTERVAL '2 hours'
                      AND (copy.media_manifest @> jsonb_build_array(jsonb_build_object('targetStorageId', target.storage_id, 'targetObjectKey', target.object_key))
                           OR copy.media_manifest @> jsonb_build_array(jsonb_build_object('targetStorageId', target.storage_id, 'targetObjectKey', target.cover_key)))
                )
                UNION
                SELECT target.identifier, '爆款复刻官方模板'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM viral_clone_templates tpl
                    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(tpl.media_snapshot, '[]'::jsonb)) item
                    WHERE tpl.status <> 'deleted'
                      AND item->>'storageId' = target.storage_id
                      AND item->>'objectKey' IN (target.object_key, target.cover_key)
                )
                UNION
                SELECT target.identifier, '爆款复刻共享蓝图'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM viral_clone_blueprints bp
                    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(bp.blueprint_spec->'mediaObjects', '[]'::jsonb)) item
                    WHERE bp.status = 'active' AND bp.scope IN ('official', 'team')
                      AND item->>'storageId' = target.storage_id
                      AND item->>'objectKey' IN (target.object_key, target.cover_key)
                )
                UNION
                SELECT target.identifier, '其他空间或成员的媒体引用'
                FROM targets target
                WHERE EXISTS (
                    SELECT 1 FROM media_files ref_media
                    WHERE ref_media.status = 1
                      AND ref_media.object_storage_config_id = target.storage_id
                      AND ref_media.object_storage_key IN (target.object_key, target.cover_key)
                      AND (ref_media.team_id <> :teamId OR ref_media.user_id <> :userId)
                )
            )
            %s
            """;

    /**
     * 筛出仍被引用的媒体，调用方只回收其余候选。
     *
     * @param teamId      long 媒体所属空间
     * @param userId      long 媒体所属用户
     * @param storageKeys List<String> 候选媒体键
     * @return Flux<String> 仍被引用的候选媒体键
     */
    public Flux<String> referencedMedia(long teamId, long userId, List<String> storageKeys) {
        if (storageKeys.isEmpty()) return Flux.empty();
        return scopedQuery(teamId, userId, """
                SELECT media.storage_key AS identifier, media.storage_key, media.object_storage_config_id AS storage_id,
                       media.object_storage_key AS object_key, media.metadata->>'coverObjectKey' AS cover_key,
                       media.object_storage_url AS object_url, media.source_url
                FROM media_files media
                WHERE media.team_id = :teamId AND media.user_id = :userId AND media.storage_key IN (:storageKeys)
                """, "SELECT DISTINCT identifier FROM matched_usages")
                .bind("storageKeys", storageKeys).map((row, metadata) -> row.get("identifier", String.class)).all();
    }

    /**
     * 对象台账的任意文件都可查询，包括没有媒体记录的原文或分享副本。
     *
     * @param teamId    long 对象所属空间
     * @param userId    long 对象所属用户
     * @param objectIds List<Long> 台账对象标识
     * @return Flux<Long> 仍被引用的对象标识
     */
    public Flux<Long> referencedObjects(long teamId, long userId, List<Long> objectIds) {
        if (objectIds.isEmpty()) return Flux.empty();
        return scopedQuery(teamId, userId, """
                SELECT file.id AS identifier, media.storage_key, file.storage_id, file.object_key,
                       media.metadata->>'coverObjectKey' AS cover_key, media.object_storage_url AS object_url, media.source_url
                FROM storage_objects file LEFT JOIN media_files media
                  ON media.team_id = file.team_id AND media.user_id = file.user_id AND media.object_storage_config_id = file.storage_id
                 AND (media.object_storage_key = file.object_key OR media.metadata->>'coverObjectKey' = file.object_key)
                WHERE file.team_id = :teamId AND file.user_id = :userId AND file.id IN (:objectIds)
                """, "SELECT DISTINCT identifier FROM matched_usages")
                .bind("objectIds", objectIds).map((row, metadata) -> row.get("identifier", Long.class)).all();
    }

    /**
     * 查询单个云空间对象当前被哪些业务用途引用，用于删除拦截时给出明确提示。
     *
     * @param teamId   long 对象所属空间
     * @param userId   long 对象所属用户
     * @param objectId long 台账对象标识
     * @return Flux<String> 去重并排序后的引用来源中文用途名称
     */
    public Flux<String> referencedObjectUsages(long teamId, long userId, long objectId) {
        return scopedQuery(teamId, userId, """
                SELECT file.id AS identifier, media.storage_key, file.storage_id, file.object_key,
                       media.metadata->>'coverObjectKey' AS cover_key, media.object_storage_url AS object_url, media.source_url
                FROM storage_objects file LEFT JOIN media_files media
                  ON media.team_id = file.team_id AND media.user_id = file.user_id AND media.object_storage_config_id = file.storage_id
                 AND (media.object_storage_key = file.object_key OR media.metadata->>'coverObjectKey' = file.object_key)
                WHERE file.team_id = :teamId AND file.user_id = :userId AND file.id = :objectId
                """, "SELECT DISTINCT usage_label FROM matched_usages ORDER BY usage_label")
                .bind("objectId", objectId).map((row, metadata) -> row.get("usage_label", String.class)).all();
    }

    /**
     * 批量查询云空间对象当前被哪些业务用途引用，单次扫描即可返回对象标识与用途标签的配对结果。
     *
     * @param teamId    long 对象所属空间
     * @param userId    long 对象所属用户
     * @param objectIds List<Long> 台账对象标识列表
     * @return Flux<ObjectUsage> 按对象标识和用途名称排序的引用关系
     */
    public Flux<ObjectUsage> referencedObjectUsagesByIds(long teamId, long userId, List<Long> objectIds) {
        if (objectIds.isEmpty()) return Flux.empty();
        return scopedQuery(teamId, userId, """
                SELECT file.id AS identifier, media.storage_key, file.storage_id, file.object_key,
                       media.metadata->>'coverObjectKey' AS cover_key, media.object_storage_url AS object_url, media.source_url
                FROM storage_objects file LEFT JOIN media_files media
                  ON media.team_id = file.team_id AND media.user_id = file.user_id AND media.object_storage_config_id = file.storage_id
                 AND (media.object_storage_key = file.object_key OR media.metadata->>'coverObjectKey' = file.object_key)
                WHERE file.team_id = :teamId AND file.user_id = :userId AND file.id IN (:objectIds)
                """, "SELECT DISTINCT identifier, usage_label FROM matched_usages ORDER BY identifier, usage_label")
                .bind("objectIds", objectIds)
                .map((row, metadata) -> new ObjectUsage(row.get("identifier", Long.class), row.get("usage_label", String.class)))
                .all();
    }

    /**
     * 对象与引用来源用途标签的配对记录。
     *
     * @param objectId   Long 台账对象标识
     * @param usageLabel String 引用来源中文用途名称
     */
    public record ObjectUsage(Long objectId, String usageLabel) { }

    /**
     * 绑定业务作用域，候选与输出投影由仓储内部固定提供。
     *
     * @param teamId     long 业务空间
     * @param userId     long 文件所属用户
     * @param targets    String 固定候选查询
     * @param projection String 外层查询投影
     * @return GenericExecuteSpec 引用查询规格
     */
    private DatabaseClient.GenericExecuteSpec scopedQuery(long teamId, long userId, String targets, String projection) {
        return databaseClient.sql(REFERENCE_USAGES_LOOKUP.formatted(targets, projection))
                .bind("teamId", teamId)
                .bind("userId", userId);
    }
}
