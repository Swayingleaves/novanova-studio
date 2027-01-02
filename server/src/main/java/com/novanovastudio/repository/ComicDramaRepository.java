package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.ComicDramaDtos;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.service.ComicDramaPromptReferences;
import io.r2dbc.spi.Row;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 漫剧生产关系数据仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-21 10:20
 */
@Repository
@RequiredArgsConstructor
public class ComicDramaRepository {

    /** 响应式数据库客户端。 */
    private final DatabaseClient databaseClient;

    /** 漫剧项目数据库记录。 */
    public record ProjectRecord(String projectId, Long userId, String title, String productionStatus,
                                long revision, int textTrackCount, OffsetDateTime createdAt, OffsetDateTime updatedAt) {
    }

    /** 分镜生成需要的共享剧本正文与项目视觉风格。 */
    public record ShotGenerationSource(String scriptContent, String visualStyle, long scriptRevision) {
    }

    /** 按场次拆分镜头所需的结构化场次正文、所属分集目标时长、剧本元数据与项目视觉风格。 */
    public record SceneGenerationSource(String episodeId, int episodeNumber, int episodeDurationSeconds,
                                        String sceneId, int sceneNumber, String sceneTitle, String locationName,
                                        String interiorExterior, String timeDescription, String bodyContent,
                                        String spokenContent, String actionContent, String visualStyle,
                                        int projectEpisodeDurationSeconds, long scriptRevision,
                                        String sceneGoal, String actionSummary, String transitionDescription,
                                        String previousRelation, String nextRelation,
                                        String openingHook, String climax, String endingHook,
                                        String locationAtmosphere, String locationWeather, String locationKeyObjects,
                                        String aspectRatio, String worldEra, String worldRegion, String worldOverallTone,
                                        String characterBriefs, String scopeDigestFragment) {
        /** 兼容不包含扩展元数据的既有 15 参数构造调用。 */
        public SceneGenerationSource(String episodeId, int episodeNumber, int episodeDurationSeconds,
                                     String sceneId, int sceneNumber, String sceneTitle, String locationName,
                                     String interiorExterior, String timeDescription, String bodyContent,
                                     String spokenContent, String actionContent, String visualStyle,
                                     int projectEpisodeDurationSeconds, long scriptRevision) {
            this(episodeId, episodeNumber, episodeDurationSeconds, sceneId, sceneNumber, sceneTitle, locationName,
                    interiorExterior, timeDescription, bodyContent, spokenContent, actionContent, visualStyle,
                    projectEpisodeDurationSeconds, scriptRevision,
                    "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "");
        }

        /** 附加独立批量查询得到的本场出场人物外观摘要。 */
        public SceneGenerationSource withCharacters(String briefs, String digestFragment) {
            return new SceneGenerationSource(episodeId, episodeNumber, episodeDurationSeconds, sceneId, sceneNumber,
                    sceneTitle, locationName, interiorExterior, timeDescription, bodyContent, spokenContent, actionContent,
                    visualStyle, projectEpisodeDurationSeconds, scriptRevision, sceneGoal, actionSummary,
                    transitionDescription, previousRelation, nextRelation, openingHook, climax, endingHook,
                    locationAtmosphere, locationWeather, locationKeyObjects, aspectRatio, worldEra, worldRegion,
                    worldOverallTone, briefs == null ? "" : briefs, digestFragment == null ? "" : digestFragment);
        }
    }

    /** 场次关联人物的视觉摘要记录。 */
    public record SceneCharacterBrief(String sceneId, String characterId, String name, String gender, String appearanceDescription) {
        /** 兼容不包含 gender 的既有 4 参数构造调用。 */
        public SceneCharacterBrief(String sceneId, String characterId, String name, String appearanceDescription) {
            this(sceneId, characterId, name, "", appearanceDescription);
        }
    }

    /**
     * 分页查询当前用户的漫剧项目。
     *
     * @param userId 当前用户ID
     * @param keyword 标题搜索词
     * @param offset 分页偏移
     * @param limit 每页数量
     * @return 项目摘要流
     */
    public Flux<ComicDramaDtos.ProjectSummary> listProjects(Long userId, String keyword, int offset, int limit) {
        return databaseClient.sql("""
                SELECT c.script_project_id, s.title, s.cover_url, st.project_type, c.production_status stage, c.revision, c.updated_at,
                       assets.asset_count,shots.shot_count,shots.completed_count,impacts.impact_count,media.running_count,
                       CASE WHEN assets.asset_count+shots.shot_count=0 THEN 0 ELSE
                           ((assets.ready_count+shots.completed_count)*100/(assets.asset_count+shots.shot_count))::INTEGER
                       END completion_rate,
                       CASE WHEN s.synopsis='' OR NOT EXISTS (SELECT 1 FROM script_episodes e WHERE e.project_id=s.id) THEN 'missing'
                            WHEN NOT EXISTS (SELECT 1 FROM script_characters ch WHERE ch.project_id=s.id)
                              OR NOT EXISTS (SELECT 1 FROM script_locations lo WHERE lo.project_id=s.id) THEN 'attention'
                            ELSE 'ready' END readiness
                FROM comic_drama_projects c
                JOIN script_projects s ON s.id=c.script_project_id AND s.status=1
                JOIN comic_drama_project_settings st ON st.script_project_id=c.script_project_id
                CROSS JOIN LATERAL (SELECT COUNT(*)::INTEGER asset_count,
                    COUNT(*) FILTER (WHERE usage_status='active')::INTEGER ready_count
                    FROM comic_drama_assets WHERE script_project_id=c.script_project_id) assets
                CROSS JOIN LATERAL (SELECT COUNT(*)::INTEGER shot_count,
                    COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM comic_drama_media_results adopted
                        WHERE adopted.script_project_id=c.script_project_id AND adopted.target_type='shot'
                          AND adopted.target_id=sh.id AND adopted.status='completed' AND adopted.adopted=TRUE))::INTEGER completed_count
                    FROM comic_drama_shots sh WHERE sh.script_project_id=c.script_project_id) shots
                CROSS JOIN LATERAL (SELECT COUNT(*) FILTER (WHERE status='pending')::INTEGER impact_count
                    FROM comic_drama_change_impacts WHERE script_project_id=c.script_project_id) impacts
                CROSS JOIN LATERAL (SELECT COUNT(*) FILTER (WHERE status IN ('queued','processing'))::INTEGER running_count
                    FROM comic_drama_media_results WHERE script_project_id=c.script_project_id) media
                WHERE c.user_id=:userId AND (:keyword='' OR s.title ILIKE '%' || :keyword || '%')
                ORDER BY c.updated_at DESC, c.script_project_id OFFSET :offset LIMIT :limit
                """).bind("userId", userId).bind("keyword", text(keyword)).bind("offset", offset).bind("limit", limit)
                .map((row, metadata) -> new ComicDramaDtos.ProjectSummary(
                        row.get("script_project_id", String.class), row.get("script_project_id", String.class),
                        row.get("title", String.class), row.get("project_type", String.class), row.get("stage", String.class),
                        value(row, "completion_rate", Integer.class, 0),
                        value(row, "asset_count", Integer.class, 0), value(row, "shot_count", Integer.class, 0),
                        value(row, "completed_count", Integer.class, 0), value(row, "impact_count", Integer.class, 0),
                        value(row, "running_count", Integer.class, 0), row.get("readiness", String.class),
                        value(row, "revision", Long.class, 0L), row.get("updated_at", OffsetDateTime.class),
                        text(row.get("cover_url", String.class)))).all();
    }

    /**
     * 统计当前用户漫剧项目数量。
     *
     * @param userId 当前用户ID
     * @param keyword 标题搜索词
     * @return 项目总数
     */
    public Mono<Long> countProjects(Long userId, String keyword) {
        return databaseClient.sql("""
                SELECT COUNT(*) total FROM comic_drama_projects c JOIN script_projects s ON s.id=c.script_project_id
                WHERE c.user_id=:userId AND s.status=1 AND (:keyword='' OR s.title ILIKE '%' || :keyword || '%')
                """).bind("userId", userId).bind("keyword", text(keyword))
                .map((row, metadata) -> value(row, "total", Long.class, 0L)).one();
    }

    /**
     * 初始化当前用户拥有的共享剧本项目。
     *
     * @param userId 当前用户ID
     * @param projectId 共享剧本项目ID
     * @param projectType 项目类型
     * @return Mono&lt;Boolean&gt; 是否为首次创建（首次创建为 true，已存在为 false）
     */
    public Mono<Boolean> initializeProject(Long userId, String projectId, String projectType) {
        return initializeProject(userId, projectId, projectType, null, null, null);
    }

    /**
     * 初始化共享剧本项目，使用 LEFT JOIN 预填世界观时代氛围及可选视觉风格、画幅与方向。
     *
     * @param userId 当前用户ID
     * @param projectId 共享剧本项目ID
     * @param projectType 项目类型
     * @param visualStyle 可选视觉风格
     * @param aspectRatio 可选画幅比例
     * @param orientation 由画幅比例自动推导的画面方向
     * @return Mono&lt;Boolean&gt; 是否首次创建
     */
    public Mono<Boolean> initializeProject(Long userId, String projectId, String projectType,
                                           String visualStyle, String aspectRatio, String orientation) {
        Mono<Long> projectInsert = databaseClient.sql("""
                INSERT INTO comic_drama_projects(script_project_id, user_id)
                SELECT id, user_id FROM script_projects WHERE id=:projectId AND user_id=:userId AND status=1
                ON CONFLICT (script_project_id) DO NOTHING
                """).bind("projectId", projectId).bind("userId", userId).fetch().rowsUpdated();
        String safeStyle = text(visualStyle);
        String safeRatio = StringUtils.hasText(aspectRatio) ? aspectRatio.trim() : "9:16";
        String safeOrientation = StringUtils.hasText(orientation) ? orientation.trim() : "portrait";
        Mono<Long> settingsInsert = databaseClient.sql("""
                INSERT INTO comic_drama_project_settings(script_project_id, project_type, visual_style, orientation, aspect_ratio,
                    period_atmosphere, target_episode_count, total_duration_seconds, episode_duration_seconds)
                SELECT p.id, :projectType, :visualStyle, :orientation, :aspectRatio,
                       LEFT(CONCAT_WS(' · ',
                           NULLIF(BTRIM(ws.era), ''),
                           NULLIF(BTRIM(ws.region), ''),
                           NULLIF(BTRIM(ws.overall_tone), '')), 500),
                       p.target_episode_count, p.target_duration_seconds,
                       CASE WHEN p.target_episode_count > 0 THEN p.target_duration_seconds / p.target_episode_count ELSE 0 END
                FROM script_projects p
                JOIN comic_drama_projects c ON c.script_project_id=p.id
                LEFT JOIN script_world_settings ws ON ws.project_id=p.id
                WHERE p.id=:projectId AND c.user_id=:userId
                ON CONFLICT (script_project_id) DO NOTHING
                """)
                .bind("projectType", projectType)
                .bind("visualStyle", safeStyle)
                .bind("orientation", safeOrientation)
                .bind("aspectRatio", safeRatio)
                .bind("projectId", projectId)
                .bind("userId", userId)
                .fetch().rowsUpdated();
        return projectInsert.flatMap(inserted -> settingsInsert.thenReturn(inserted != null && inserted > 0));
    }

    /**
     * 按当前用户查询漫剧项目。
     *
     * @param userId 当前用户ID
     * @param projectId 项目ID
     * @return 项目记录
     */
    public Mono<ProjectRecord> getProject(Long userId, String projectId) {
        return databaseClient.sql("""
                SELECT c.script_project_id, c.user_id, s.title, c.production_status, c.revision, c.text_track_count,
                       c.created_at, c.updated_at
                FROM comic_drama_projects c JOIN script_projects s ON s.id=c.script_project_id AND s.status=1
                WHERE c.script_project_id=:projectId AND c.user_id=:userId
                """).bind("projectId", projectId).bind("userId", userId).map((row, metadata) -> new ProjectRecord(
                        row.get("script_project_id", String.class), row.get("user_id", Long.class), row.get("title", String.class),
                        row.get("production_status", String.class), value(row, "revision", Long.class, 0L),
                        value(row, "text_track_count", Integer.class, 1),
                        row.get("created_at", OffsetDateTime.class), row.get("updated_at", OffsetDateTime.class))).one();
    }

    /**
     * 按项目乐观锁删除漫剧生产数据，共享剧本保持不变。
     *
     * @param userId 当前用户ID
     * @param projectId 项目ID
     * @param expectedRevision 期望修订号
     * @return 已删除的项目ID，修订号不一致或项目不存在时为空
     */
    public Mono<String> deleteProject(Long userId, String projectId, long expectedRevision) {
        return databaseClient.sql("""
                DELETE FROM comic_drama_projects
                WHERE script_project_id=:projectId AND user_id=:userId AND revision=:expectedRevision
                RETURNING script_project_id
                """).bind("projectId", projectId).bind("userId", userId).bind("expectedRevision", expectedRevision)
                .map((row, metadata) -> row.get("script_project_id", String.class)).one();
    }

    /**
     * 使用乐观锁推进项目修订号。
     *
     * @param userId 当前用户ID
     * @param projectId 项目ID
     * @param expectedRevision 期望修订号
     * @return 新修订号，冲突时为空
     */
    public Mono<Long> advanceRevision(Long userId, String projectId, long expectedRevision) {
        return databaseClient.sql("""
                UPDATE comic_drama_projects SET revision=revision+1, updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND user_id=:userId AND revision=:expectedRevision
                RETURNING revision
                """).bind("projectId", projectId).bind("userId", userId).bind("expectedRevision", expectedRevision)
                .map((row, metadata) -> value(row, "revision", Long.class, 0L)).one();
    }

    /** 查询项目生产设置。 */
    public Mono<ComicDramaDtos.ProductionSettings> getSettings(String projectId) {
        return databaseClient.sql("SELECT * FROM comic_drama_project_settings WHERE script_project_id=:projectId")
                .bind("projectId", projectId).map((row, metadata) -> new ComicDramaDtos.ProductionSettings(
                        row.get("project_type", String.class), value(row, "target_episode_count", Integer.class, 1),
                        value(row, "episode_duration_seconds", Integer.class, 0), value(row, "total_duration_seconds", Integer.class, 0),
                        row.get("orientation", String.class), row.get("aspect_ratio", String.class),
                        row.get("visual_style", String.class), row.get("period_atmosphere", String.class),
                        row.get("target_platform", String.class), row.get("use_case", String.class))).one();
    }

    /** 更新项目生产设置。 */
    public Mono<Void> updateSettings(String projectId, ComicDramaDtos.ProductionSettings settings) {
        return databaseClient.sql("""
                UPDATE comic_drama_project_settings SET project_type=:projectType, target_episode_count=:episodeCount,
                    episode_duration_seconds=:episodeDuration, total_duration_seconds=:totalDuration,
                    orientation=:orientation, aspect_ratio=:aspectRatio, visual_style=:visualStyle,
                    period_atmosphere=:atmosphere, target_platform=:targetPlatform, use_case=:useCase, updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId
                """).bind("projectType", settings.projectType()).bind("episodeCount", settings.targetEpisodeCount())
                .bind("episodeDuration", settings.episodeTargetDuration()).bind("totalDuration", settings.overallDuration())
                .bind("orientation", settings.orientation()).bind("aspectRatio", settings.aspectRatio())
                .bind("visualStyle", text(settings.visualStyle())).bind("atmosphere", text(settings.eraAtmosphere()))
                .bind("targetPlatform", text(settings.targetPlatform())).bind("useCase", text(settings.useCase()))
                .bind("projectId", projectId).fetch().rowsUpdated().then();
    }

    /** 查询项目视觉资产。 */
    public Flux<ComicDramaDtos.Asset> listAssets(String projectId, String assetType) {
        return databaseClient.sql("""
                SELECT * FROM comic_drama_assets WHERE script_project_id=:projectId
                AND (:assetType='' OR asset_type=:assetType) ORDER BY asset_type, updated_at DESC, id
                """).bind("projectId", projectId).bind("assetType", text(assetType))
                .map((row, metadata) -> mapAsset(row)).all();
    }

    /** 查询单个视觉资产。 */
    public Mono<ComicDramaDtos.Asset> getAsset(String projectId, String assetId) {
        return databaseClient.sql("SELECT * FROM comic_drama_assets WHERE script_project_id=:projectId AND id=:assetId")
                .bind("projectId", projectId).bind("assetId", assetId).map((row, metadata) -> mapAsset(row)).one();
    }

    /**
     * 校验视觉资产来源实体属于当前共享剧本。
     *
     * @param projectId 共享剧本项目标识
     * @param asset 待保存的视觉资产
     * @return 来源为空或归属正确时返回true
     */
    public Mono<Boolean> validateAssetSourceReference(String projectId, ComicDramaDtos.Asset asset) {
        if (asset == null || asset.assetType() == null) {
            return Mono.just(false);
        }
        if (asset.sourceEntityId() == null || asset.sourceEntityId().isBlank()) {
            return Mono.just(true);
        }
        String sceneExists = "EXISTS (SELECT 1 FROM script_scenes s JOIN script_episodes e ON e.id=s.episode_id "
                + "WHERE e.project_id=:projectId AND s.id=:sourceEntityId)";
        String locationExists = "EXISTS (SELECT 1 FROM script_locations WHERE project_id=:projectId AND id=:sourceEntityId)";
        String characterExists = "EXISTS (SELECT 1 FROM script_characters WHERE project_id=:projectId AND id=:sourceEntityId)";
        String sql = switch (asset.assetType()) {
            case "character" -> "SELECT " + characterExists + " AS valid";
            case "scene" -> "SELECT (" + locationExists + " OR " + sceneExists + ") AS valid";
            case "prop" -> "SELECT (" + characterExists + " OR " + locationExists + " OR " + sceneExists + ") AS valid";
            default -> null;
        };
        if (sql == null) {
            return Mono.just(false);
        }
        return databaseClient.sql(sql).bind("projectId", projectId).bind("sourceEntityId", asset.sourceEntityId())
                .map((row, metadata) -> Boolean.TRUE.equals(row.get("valid", Boolean.class))).one();
    }

    /** 新增或按实体修订号更新视觉资产。 */
    public Mono<Long> saveAsset(String projectId, ComicDramaDtos.Asset asset) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_assets(id, script_project_id, asset_type, source_entity_id, name, description,
                    voice_preference, usage_status) VALUES (:id,:projectId,:assetType,:sourceEntityId,:name,:description,
                    CAST(:voicePreference AS jsonb),:usageStatus)
                ON CONFLICT (id) DO UPDATE SET asset_type=EXCLUDED.asset_type, source_entity_id=EXCLUDED.source_entity_id,
                    name=EXCLUDED.name, description=EXCLUDED.description, voice_preference=EXCLUDED.voice_preference,
                    usage_status=EXCLUDED.usage_status, revision=comic_drama_assets.revision+1, updated_at=CURRENT_TIMESTAMP
                WHERE comic_drama_assets.script_project_id=EXCLUDED.script_project_id AND comic_drama_assets.revision=:revision
                RETURNING revision
                """).bind("id", asset.id()).bind("projectId", projectId).bind("assetType", asset.assetType());
        spec = bindNullable(spec, "sourceEntityId", asset.sourceEntityId(), String.class);
        return spec.bind("name", asset.name()).bind("description", text(asset.description()))
                .bind("voicePreference", json(asset.voicePreference())).bind("usageStatus", asset.usageStatus())
                .bind("revision", asset.revision()).map((row, metadata) -> value(row, "revision", Long.class, 0L)).one();
    }

    /** 将镜头草稿返回的新资产严格插入当前项目，不覆盖已有稳定标识。 */
    public Mono<Long> createShotDraftAsset(String projectId, ComicDramaDtos.Asset asset) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_assets(id,script_project_id,asset_type,source_entity_id,name,description,
                    voice_preference,usage_status)
                VALUES (:id,:projectId,:assetType,:sourceEntityId,:name,:description,CAST(:voicePreference AS jsonb),'active')
                ON CONFLICT (id) DO NOTHING
                """).bind("id", asset.id()).bind("projectId", projectId).bind("assetType", asset.assetType());
        spec = bindNullable(spec, "sourceEntityId", asset.sourceEntityId(), String.class);
        return spec.bind("name", asset.name()).bind("description", text(asset.description()))
                .bind("voicePreference", json(asset.voicePreference())).fetch().rowsUpdated();
    }

    /** 查询资产全部版本。 */
    public Flux<ComicDramaDtos.AssetVersion> listAssetVersions(String projectId, String assetId) {
        return databaseClient.sql("""
                SELECT v.* FROM comic_drama_asset_versions v JOIN comic_drama_assets a ON a.id=v.asset_id
                WHERE a.script_project_id=:projectId AND v.asset_id=:assetId ORDER BY v.created_at DESC, v.id
                """).bind("projectId", projectId).bind("assetId", assetId)
                .map((row, metadata) -> mapAssetVersion(row)).all();
    }

    /** 按版本标识批量查询当前项目内的资产版本。 */
    public Flux<ComicDramaDtos.AssetVersion> listAssetVersionsByIds(String projectId, List<String> versionIds) {
        if (versionIds == null || versionIds.isEmpty()) {
            return Flux.empty();
        }
        return databaseClient.sql("""
                SELECT v.* FROM comic_drama_asset_versions v JOIN comic_drama_assets a ON a.id=v.asset_id
                WHERE a.script_project_id=:projectId AND v.id IN (:versionIds) ORDER BY v.id
                """).bind("projectId", projectId).bind("versionIds", versionIds)
                .map((row, metadata) -> mapAssetVersion(row)).all();
    }

    /**
     * 批量查询指定资产各自最适合复用的非归档版本。
     * <p>
     * 优先选择已有可用图片（已完成/待更新的生成图或手动上传参考图）的版本，其次选择正在排队或生成中的版本，
     * 再优先默认变体并按创建时间倒序取最新记录，确保后续分集拆镜头可直接沿用已有资产图。
     *
     * @param projectId 所属共享剧本项目ID
     * @param assetIds 待查询的资产ID列表
     * @return 每个资产对应的首选可复用版本流
     */
    public Flux<ComicDramaDtos.AssetVersion> listPreferredReusableAssetVersions(String projectId, List<String> assetIds) {
        if (assetIds == null || assetIds.isEmpty()) {
            return Flux.empty();
        }
        return databaseClient.sql("""
                SELECT DISTINCT ON (v.asset_id) v.*
                FROM comic_drama_asset_versions v
                JOIN comic_drama_assets a ON a.id = v.asset_id
                WHERE a.script_project_id = :projectId
                  AND v.asset_id IN (:assetIds)
                  AND v.status <> 'archived'
                ORDER BY v.asset_id,
                         (EXISTS (
                             SELECT 1 FROM comic_drama_media_results mr
                             WHERE mr.script_project_id = :projectId
                               AND mr.target_type = 'assetVersion'
                               AND mr.target_id = v.id
                               AND mr.media_type = 'image'
                               AND mr.status IN ('completed', 'needsUpdate')
                         ) OR EXISTS (
                             SELECT 1 FROM jsonb_array_elements(v.reference_media) AS rm
                             WHERE jsonb_typeof(rm) = 'object'
                               AND COALESCE(NULLIF(BTRIM(rm->>'storageKey'), ''), NULLIF(BTRIM(rm->>'url'), '')) IS NOT NULL
                         )) DESC,
                         EXISTS (
                             SELECT 1 FROM comic_drama_media_results mr
                             WHERE mr.script_project_id = :projectId
                               AND mr.target_type = 'assetVersion'
                               AND mr.target_id = v.id
                               AND mr.media_type = 'image'
                               AND mr.status IN ('queued', 'processing')
                         ) DESC,
                         (v.variant_type = 'default') DESC,
                         v.created_at DESC,
                         v.id
                """).bind("projectId", projectId).bind("assetIds", assetIds)
                .map((row, metadata) -> mapAssetVersion(row)).all();
    }

    /**
     * 查询指定资产版本最新一张已完成图片。没有可用图片的版本不会出现在结果里。
     *
     * @param projectId 漫剧项目标识
     * @param versionIds 资产版本标识
     * @return 可提交给图生图的参考图
     */
    public Flux<AiTaskDtos.AiTaskMediaReference> listGeneratedAssetImages(String projectId, List<String> versionIds) {
        if (versionIds == null || versionIds.isEmpty()) {
            return Flux.empty();
        }
        return databaseClient.sql("""
                SELECT v.id AS version_id,
                       a.name AS name,
                       m.result_data
                FROM comic_drama_asset_versions v
                JOIN comic_drama_assets a ON a.id = v.asset_id
                JOIN LATERAL (
                    SELECT mr.result_data
                    FROM comic_drama_media_results mr
                    WHERE mr.script_project_id = :projectId
                      AND mr.target_type = 'assetVersion'
                      AND mr.target_id = v.id
                      AND mr.media_type = 'image'
                      AND mr.status IN ('completed', 'needsUpdate')
                    ORDER BY mr.adopted DESC, mr.created_at DESC, mr.id
                    LIMIT 1
                ) m ON TRUE
                WHERE a.script_project_id = :projectId
                  AND v.id IN (:versionIds)
                """).bind("projectId", projectId).bind("versionIds", versionIds)
                .map((row, metadata) -> {
                    AiTaskDtos.AiTaskMediaReference reference = extractMediaReference(
                            row.get("version_id", String.class), row.get("name", String.class), "subject", object(row, "result_data"), null);
                    return Optional.ofNullable(reference);
                }).all().filter(Optional::isPresent).map(Optional::get);
    }

    /** 查询单个资产版本。 */
    public Mono<ComicDramaDtos.AssetVersion> getAssetVersion(String projectId, String versionId) {
        return databaseClient.sql("""
                SELECT v.* FROM comic_drama_asset_versions v JOIN comic_drama_assets a ON a.id=v.asset_id
                WHERE a.script_project_id=:projectId AND v.id=:versionId
                """).bind("projectId", projectId).bind("versionId", versionId)
                .map((row, metadata) -> mapAssetVersion(row)).one();
    }

    /**
     * 更新指定主载体的外观描述（单资产模式下编辑主资产描述即同步主载体生图描述）。
     */
    public Mono<Long> syncPrimaryAssetVersionDescription(String projectId, String assetId, String versionId,
                                                         String newDescription) {
        return databaseClient.sql("""
                UPDATE comic_drama_asset_versions v
                SET appearance_description=:newDescription, updated_at=CURRENT_TIMESTAMP
                FROM comic_drama_assets a
                WHERE v.asset_id=a.id
                  AND a.script_project_id=:projectId
                  AND v.asset_id=:assetId
                  AND v.id=:versionId
                """)
                .bind("projectId", projectId)
                .bind("assetId", assetId)
                .bind("versionId", versionId)
                .bind("newDescription", text(newDescription))
                .fetch().rowsUpdated();
    }

    /**
     * 查询关联剧本角色的最新性别枚举（用于存量无性别角色资产生图前兜底注入）。
     */
    public Mono<String> findScriptCharacterGender(String projectId, String sourceEntityId, String assetName) {
        if (StringUtils.hasText(sourceEntityId)) {
            return databaseClient.sql("""
                    SELECT c.gender
                    FROM script_characters c
                    WHERE c.project_id=:projectId AND c.id=:sourceEntityId
                    LIMIT 1
                    """)
                    .bind("projectId", projectId)
                    .bind("sourceEntityId", sourceEntityId.trim())
                    .map((row, metadata) -> com.novanovastudio.dto.ScriptDtos.Character.normalizeGender(
                            row.get("gender", String.class)))
                    .one()
                    .filter(StringUtils::hasText)
                    .switchIfEmpty(findScriptCharacterGenderByUniqueName(projectId, assetName));
        }
        return findScriptCharacterGenderByUniqueName(projectId, assetName);
    }

    private Mono<String> findScriptCharacterGenderByUniqueName(String projectId, String assetName) {
        if (!StringUtils.hasText(assetName)) {
            return Mono.empty();
        }
        String trimmedName = assetName.trim();
        return databaseClient.sql("""
                SELECT c.gender
                FROM script_characters c
                WHERE c.project_id=:projectId AND LOWER(BTRIM(c.name))=LOWER(BTRIM(:assetName))
                ORDER BY c.sort_order, c.id
                LIMIT 2
                """)
                .bind("projectId", projectId)
                .bind("assetName", trimmedName)
                .map((row, metadata) -> com.novanovastudio.dto.ScriptDtos.Character.normalizeGender(
                        row.get("gender", String.class)))
                .all()
                .collectList()
                .flatMap(list -> {
                    if (list.size() == 1 && StringUtils.hasText(list.getFirst())) {
                        return Mono.just(list.getFirst());
                    }
                    // 精确同名已命中（但性别为空或重名）时，主名集合必为超集，不再重复查库。
                    if (!list.isEmpty()) {
                        return Mono.empty();
                    }
                    // 精确同名无结果时，按全/半角斜杠前的主名唯一匹配兜底（如「陈钥」匹配「陈钥／第164号」）。
                    String primaryName = trimmedName.replace('／', '/').split("/", 2)[0].trim();
                    if (!StringUtils.hasText(primaryName)) {
                        return Mono.empty();
                    }
                    return databaseClient.sql("""
                            SELECT c.gender
                            FROM script_characters c
                            WHERE c.project_id=:projectId
                              AND BTRIM(SPLIT_PART(REPLACE(c.name, '／', '/'), '/', 1)) <> ''
                              AND LOWER(BTRIM(SPLIT_PART(REPLACE(c.name, '／', '/'), '/', 1))) = LOWER(BTRIM(:primaryName))
                            ORDER BY c.sort_order, c.id
                            LIMIT 2
                            """)
                            .bind("projectId", projectId)
                            .bind("primaryName", primaryName)
                            .map((row, metadata) -> com.novanovastudio.dto.ScriptDtos.Character.normalizeGender(
                                    row.get("gender", String.class)))
                            .all()
                            .collectList()
                            .flatMap(primaryList -> primaryList.size() == 1 && StringUtils.hasText(primaryList.getFirst())
                                    ? Mono.just(primaryList.getFirst()) : Mono.empty());
                });
    }

    /**
     * 更新主资产描述时，仅同步尚未分叉的默认版本（variant_type='default' 且描述为空或仍等于旧主资产描述）。
     */
    public Mono<Long> syncDefaultAssetVersionDescription(String projectId, String assetId,
                                                         String oldDescription, String newDescription) {
        return databaseClient.sql("""
                UPDATE comic_drama_asset_versions v
                SET appearance_description=:newDescription, updated_at=CURRENT_TIMESTAMP
                FROM comic_drama_assets a
                WHERE v.asset_id=a.id
                  AND a.script_project_id=:projectId
                  AND v.asset_id=:assetId
                  AND v.variant_type='default'
                  AND (BTRIM(COALESCE(v.appearance_description, ''))='' OR v.appearance_description=:oldDescription)
                """)
                .bind("projectId", projectId)
                .bind("assetId", assetId)
                .bind("oldDescription", text(oldDescription))
                .bind("newDescription", text(newDescription))
                .fetch().rowsUpdated();
    }

    /** 仅为未绑定来源的存量资产补绑剧本实体 ID，不修改描述或版本。 */
    public Mono<Long> bindAssetSourceEntity(String projectId, String assetId, String sourceEntityId) {
        return databaseClient.sql("""
                UPDATE comic_drama_assets
                SET source_entity_id=:sourceEntityId, updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:assetId AND source_entity_id IS NULL
                """)
                .bind("projectId", projectId)
                .bind("assetId", assetId)
                .bind("sourceEntityId", sourceEntityId)
                .fetch().rowsUpdated();
    }

    /** 幂等插入从剧本继承的基础视觉资产（配合部分唯一索引避免并发重复创建）。 */
    public Mono<Long> insertBaseAssetFromScript(String projectId, ComicDramaDtos.Asset asset) {
        return databaseClient.sql("""
                INSERT INTO comic_drama_assets(id, script_project_id, asset_type, source_entity_id, name,
                    description, voice_preference, usage_status)
                VALUES (:id, :projectId, :type, :sourceEntityId, :name, :description, CAST(:voice AS jsonb), 'active')
                ON CONFLICT (script_project_id, asset_type, source_entity_id)
                    WHERE source_entity_id IS NOT NULL AND asset_type IN ('character', 'scene')
                DO NOTHING
                """)
                .bind("id", asset.id())
                .bind("projectId", projectId)
                .bind("type", asset.assetType())
                .bind("sourceEntityId", asset.sourceEntityId())
                .bind("name", asset.name())
                .bind("description", text(asset.description()))
                .bind("voice", json(asset.voicePreference()))
                .fetch().rowsUpdated();
    }

    /** 新增或按实体修订号更新资产版本。 */
    public Mono<Long> saveAssetVersion(ComicDramaDtos.AssetVersion version) {
        return databaseClient.sql("""
                INSERT INTO comic_drama_asset_versions(id,asset_id,version_name,variant_type,appearance_description,
                    reference_media,attributes,status) VALUES (:id,:assetId,:name,:variant,:description,
                    CAST(:media AS jsonb),CAST(:attributes AS jsonb),:status)
                ON CONFLICT (id) DO UPDATE SET version_name=EXCLUDED.version_name, variant_type=EXCLUDED.variant_type,
                    appearance_description=EXCLUDED.appearance_description, reference_media=EXCLUDED.reference_media,
                    attributes=EXCLUDED.attributes, status=EXCLUDED.status,
                    revision=comic_drama_asset_versions.revision+1, updated_at=CURRENT_TIMESTAMP
                WHERE comic_drama_asset_versions.asset_id=EXCLUDED.asset_id AND comic_drama_asset_versions.revision=:revision
                RETURNING revision
                """).bind("id", version.id()).bind("assetId", version.assetId()).bind("name", version.versionName())
                .bind("variant", version.variantType()).bind("description", text(version.appearanceDescription()))
                .bind("media", JSON.toJSONString(version.referenceMedia() == null ? List.of() : version.referenceMedia()))
                .bind("attributes", json(version.attributes())).bind("status", version.status()).bind("revision", version.revision())
                .map((row, metadata) -> value(row, "revision", Long.class, 0L)).one();
    }

    /** 为镜头草稿资产创建不可覆盖的初始版本。 */
    public Mono<Long> createShotDraftAssetVersion(ComicDramaDtos.AssetVersion version) {
        return databaseClient.sql("""
                INSERT INTO comic_drama_asset_versions(id,asset_id,version_name,variant_type,appearance_description,
                    reference_media,attributes,status)
                VALUES (:id,:assetId,:name,:variant,:description,CAST(:media AS jsonb),CAST(:attributes AS jsonb),'active')
                ON CONFLICT (id) DO NOTHING
                """).bind("id", version.id()).bind("assetId", version.assetId()).bind("name", version.versionName())
                .bind("variant", version.variantType()).bind("description", text(version.appearanceDescription()))
                .bind("media", JSON.toJSONString(version.referenceMedia() == null ? List.of() : version.referenceMedia()))
                .bind("attributes", json(version.attributes())).fetch().rowsUpdated();
    }

    /** 加载指定范围的共享剧本正文与视觉风格。 */
    public Mono<ShotGenerationSource> getShotGenerationSource(String projectId, String episodeId, String sceneId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT COALESCE(string_agg(CASE WHEN b.block_type='dialogue' THEN COALESCE(ch.name || '：','') || b.content
                     ELSE b.content END, E'\n' ORDER BY e.sort_order, sc.sort_order, b.sort_order), '') script_content,
                       st.visual_style, p.revision script_revision
                FROM comic_drama_project_settings st
                JOIN script_projects p ON p.id=st.script_project_id
                LEFT JOIN script_episodes e ON e.project_id=st.script_project_id
                LEFT JOIN script_scenes sc ON sc.episode_id=e.id
                LEFT JOIN script_blocks b ON b.scene_id=sc.id
                LEFT JOIN script_characters ch ON ch.id=b.character_id
                WHERE st.script_project_id=:projectId AND (:episodeId IS NULL OR e.id=:episodeId)
                      AND (:sceneId IS NULL OR sc.id=:sceneId)
                GROUP BY st.visual_style,p.revision
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "episodeId", episodeId, String.class);
        spec = bindNullable(spec, "sceneId", sceneId, String.class);
        return spec.map((row, metadata) -> new ShotGenerationSource(
                row.get("script_content", String.class), row.get("visual_style", String.class),
                value(row, "script_revision", Long.class, 0L))).one();
    }

    /**
     * 查询镜头拆分范围内的结构化场次列表及所属分集目标时长。
     * <p>
     * 当指定具体场次时，同时加载同集全部场次，供业务层按场次体量占比分摊单集目标时长。
     *
     * @param projectId 漫剧项目标识
     * @param episodeId 可选分集标识
     * @param sceneId 可选场次标识
     * @return 按分集与场次顺序排列的结构化场次源数据
     */
    public Flux<SceneGenerationSource> listShotGenerationScenes(String projectId, String episodeId, String sceneId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT e.id AS episode_id,
                       e.episode_number,
                       e.target_duration_seconds AS episode_duration_seconds,
                       e.opening_hook,
                       e.climax,
                       e.ending_hook,
                       sc.id AS scene_id,
                       sc.scene_number,
                       sc.title AS scene_title,
                       sc.scene_goal,
                       sc.action_summary,
                       sc.transition_description,
                       sc.previous_relation,
                       sc.next_relation,
                       COALESCE(loc.name, '') AS location_name,
                       COALESCE(loc.atmosphere, '') AS location_atmosphere,
                       COALESCE(loc.weather, '') AS location_weather,
                       COALESCE(loc.key_objects, '') AS location_key_objects,
                       sc.interior_exterior,
                       sc.time_description,
                       COALESCE(string_agg(
                           CASE
                               WHEN b.block_type='dialogue' THEN
                                   COALESCE(ch.name, '')
                                   || CASE
                                       WHEN NULLIF(CONCAT_WS('·',
                                           CASE WHEN COALESCE(b.delivery_type, 'normal')='normal' THEN NULL
                                                ELSE UPPER(b.delivery_type) END,
                                           NULLIF(BTRIM(COALESCE(b.emotion_cue, '')), '')), '') IS NOT NULL
                                       THEN '（' || CONCAT_WS('·',
                                           CASE WHEN COALESCE(b.delivery_type, 'normal')='normal' THEN NULL
                                                ELSE UPPER(b.delivery_type) END,
                                           NULLIF(BTRIM(COALESCE(b.emotion_cue, '')), '')) || '）'
                                       ELSE ''
                                   END
                                   || CASE WHEN ch.name IS NOT NULL OR COALESCE(b.delivery_type, 'normal')<>'normal'
                                                OR BTRIM(COALESCE(b.emotion_cue, ''))<>'' THEN '：' ELSE '' END
                                   || b.content
                               ELSE b.content
                           END, E'\n' ORDER BY b.sort_order), '') AS body_content,
                       COALESCE(string_agg(CASE WHEN b.block_type IN ('dialogue','narration')
                            THEN b.content END, E'\n' ORDER BY b.sort_order), '') AS spoken_content,
                       COALESCE(string_agg(CASE WHEN b.block_type NOT IN ('dialogue','narration')
                            THEN b.content END, E'\n' ORDER BY b.sort_order), '') AS action_content,
                       st.visual_style,
                       st.aspect_ratio,
                       st.episode_duration_seconds AS project_episode_duration_seconds,
                       COALESCE(ws.era, '') AS world_era,
                       COALESCE(ws.region, '') AS world_region,
                       COALESCE(ws.overall_tone, '') AS world_overall_tone,
                       p.revision AS script_revision
                FROM comic_drama_project_settings st
                JOIN script_projects p ON p.id=st.script_project_id AND p.status=1
                JOIN script_episodes e ON e.project_id=p.id
                JOIN script_scenes sc ON sc.episode_id=e.id
                LEFT JOIN script_locations loc ON loc.id=sc.location_id
                LEFT JOIN script_world_settings ws ON ws.project_id=p.id
                LEFT JOIN script_blocks b ON b.scene_id=sc.id
                LEFT JOIN script_characters ch ON ch.id=b.character_id
                WHERE st.script_project_id=:projectId
                  AND (:episodeId IS NULL OR e.id=:episodeId)
                  AND (:sceneId IS NULL OR e.id=(
                      SELECT s2.episode_id FROM script_scenes s2
                      JOIN script_episodes e2 ON e2.id=s2.episode_id
                      WHERE e2.project_id=:projectId AND s2.id=:sceneId))
                GROUP BY e.id, e.episode_number, e.sort_order, e.target_duration_seconds,
                         e.opening_hook, e.climax, e.ending_hook,
                         sc.id, sc.scene_number, sc.sort_order, sc.title,
                         sc.scene_goal, sc.action_summary, sc.transition_description, sc.previous_relation, sc.next_relation,
                         loc.name, loc.atmosphere, loc.weather, loc.key_objects,
                         sc.interior_exterior, sc.time_description,
                         st.visual_style, st.aspect_ratio, st.episode_duration_seconds,
                         ws.era, ws.region, ws.overall_tone, p.revision
                ORDER BY e.sort_order, sc.sort_order
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "episodeId", episodeId, String.class);
        spec = bindNullable(spec, "sceneId", sceneId, String.class);
        return spec.map((row, metadata) -> new SceneGenerationSource(
                row.get("episode_id", String.class),
                value(row, "episode_number", Integer.class, 1),
                value(row, "episode_duration_seconds", Integer.class, 0),
                row.get("scene_id", String.class),
                value(row, "scene_number", Integer.class, 1),
                text(row.get("scene_title", String.class)),
                text(row.get("location_name", String.class)),
                text(row.get("interior_exterior", String.class)),
                text(row.get("time_description", String.class)),
                text(row.get("body_content", String.class)),
                text(row.get("spoken_content", String.class)),
                text(row.get("action_content", String.class)),
                text(row.get("visual_style", String.class)),
                value(row, "project_episode_duration_seconds", Integer.class, 0),
                value(row, "script_revision", Long.class, 0L),
                text(row.get("scene_goal", String.class)),
                text(row.get("action_summary", String.class)),
                text(row.get("transition_description", String.class)),
                text(row.get("previous_relation", String.class)),
                text(row.get("next_relation", String.class)),
                text(row.get("opening_hook", String.class)),
                text(row.get("climax", String.class)),
                text(row.get("ending_hook", String.class)),
                text(row.get("location_atmosphere", String.class)),
                text(row.get("location_weather", String.class)),
                text(row.get("location_key_objects", String.class)),
                text(row.get("aspect_ratio", String.class)),
                text(row.get("world_era", String.class)),
                text(row.get("world_region", String.class)),
                text(row.get("world_overall_tone", String.class)),
                "", "")).all();
    }

    /** 独立批量查询指定场次的出场人物视觉摘要，避免与 script_blocks JOIN 导致笛卡尔积重复。 */
    public Flux<SceneCharacterBrief> listSceneCharactersForScenes(String projectId, List<String> sceneIds) {
        if (sceneIds == null || sceneIds.isEmpty()) {
            return Flux.empty();
        }
        String[] idArray = sceneIds.toArray(String[]::new);
        return databaseClient.sql("""
                SELECT sc.scene_id, ch.id AS character_id, ch.name, ch.gender, ch.appearance_description
                FROM script_scene_characters sc
                JOIN script_characters ch ON ch.id=sc.character_id AND ch.project_id=:projectId
                WHERE sc.scene_id = ANY(:sceneIds)
                ORDER BY sc.scene_id, sc.sort_order, ch.id
                """)
                .bind("projectId", projectId)
                .bind("sceneIds", idArray)
                .map((row, metadata) -> new SceneCharacterBrief(
                        row.get("scene_id", String.class),
                        row.get("character_id", String.class),
                        text(row.get("name", String.class)),
                        text(row.get("gender", String.class)),
                        text(row.get("appearance_description", String.class))))
                .all();
    }

    /** 查询镜头实际引用的资产版本并转换为分镜Agent资产输入（清洗默认版本后缀并注入人物声线配置）。 */
    public Flux<StoryboardDtos.StoryboardAsset> listShotStoryboardAssets(String projectId, String shotId) {
        return databaseClient.sql("""
                SELECT v.id, a.asset_type, a.name, v.version_name,
                       COALESCE(NULLIF(BTRIM(v.appearance_description), ''), a.description) AS appearance_description,
                       a.voice_preference, ch.gender AS character_gender, ch.age AS character_age, ch.speech_style AS character_speech_style
                FROM comic_drama_shot_asset_versions sav
                JOIN comic_drama_asset_versions v ON v.id=sav.asset_version_id
                JOIN comic_drama_assets a ON a.id=v.asset_id
                JOIN comic_drama_shots sh ON sh.id=sav.shot_id
                LEFT JOIN LATERAL (
                    SELECT c.gender, c.age, c.speech_style
                    FROM script_characters c
                    WHERE a.asset_type='character'
                      AND c.project_id=a.script_project_id
                      AND (
                          c.id=a.source_entity_id
                          OR LOWER(TRIM(c.name))=LOWER(TRIM(a.name))
                          OR (
                              BTRIM(SPLIT_PART(REPLACE(a.name, '／', '/'), '/', 1)) <> ''
                              AND LOWER(BTRIM(SPLIT_PART(REPLACE(c.name, '／', '/'), '/', 1)))
                                  = LOWER(BTRIM(SPLIT_PART(REPLACE(a.name, '／', '/'), '/', 1)))
                          )
                      )
                    ORDER BY CASE
                        WHEN a.source_entity_id IS NOT NULL AND c.id=a.source_entity_id THEN 0
                        WHEN LOWER(TRIM(c.name))=LOWER(TRIM(a.name)) THEN 1
                        ELSE 2
                    END, c.sort_order, c.id
                    LIMIT 1
                ) ch ON TRUE
                WHERE sh.script_project_id=:projectId AND sh.id=:shotId ORDER BY sav.sort_order, v.id
                """).bind("projectId", projectId).bind("shotId", shotId)
                .map((row, metadata) -> {
                    String assetType = row.get("asset_type", String.class);
                    String displayName = ComicDramaPromptReferences.formatAssetDisplayName(
                            row.get("name", String.class), row.get("version_name", String.class));
                    String voiceProfile = resolveCharacterVoiceProfile(assetType,
                            object(row, "voice_preference"),
                            row.get("character_gender", String.class),
                            row.get("character_age", String.class),
                            row.get("character_speech_style", String.class));
                    return new StoryboardDtos.StoryboardAsset(
                            row.get("id", String.class),
                            assetType,
                            displayName,
                            row.get("appearance_description", String.class),
                            voiceProfile);
                }).all();
    }

    /** 解析角色资产声线提示：优先读取资产自定义声线，其次回退剧本人物性别、年龄与说话风格。 */
    private String resolveCharacterVoiceProfile(String assetType, JSONObject voicePreference,
                                                String characterGender, String characterAge, String speechStyle) {
        if (!"character".equals(assetType)) {
            return null;
        }
        String genderVoice = com.novanovastudio.dto.ScriptDtos.Character.genderVoiceLabel(characterGender);
        if (voicePreference != null) {
            for (String key : List.of("voiceDescription", "timbre", "tone", "description")) {
                String value = voicePreference.getString(key);
                if (StringUtils.hasText(value)) {
                    String trimmed = value.trim();
                    if (StringUtils.hasText(genderVoice) && !trimmed.contains(genderVoice) && !trimmed.contains("性别")) {
                        return genderVoice + "；" + trimmed;
                    }
                    return trimmed;
                }
            }
        }
        List<String> fallback = new ArrayList<>();
        if (StringUtils.hasText(genderVoice)) {
            fallback.add(genderVoice);
        }
        if (StringUtils.hasText(characterAge)) {
            fallback.add("年龄：" + characterAge.trim());
        }
        if (StringUtils.hasText(speechStyle)) {
            fallback.add("说话风格：" + speechStyle.trim());
        }
        return fallback.isEmpty() ? null : String.join("；", fallback);
    }

    /** 保存待确认镜头草稿，并将同项目此前未处理的待确认草稿自动标记为已放弃。 */
    public Mono<Void> createShotDraft(Long userId, ComicDramaDtos.ShotDraft draft) {
        Mono<Long> discardPrevious = databaseClient.sql("""
                UPDATE comic_drama_shot_drafts SET status='discarded'
                WHERE script_project_id=:projectId AND user_id=:userId AND status='pending'
                """).bind("projectId", draft.projectId()).bind("userId", userId).fetch().rowsUpdated();
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_shot_drafts(id,script_project_id,user_id,scope_type,scope_id,
                    base_project_revision,base_script_revision,base_scope_digest,instruction,model,draft_data,charged_credits)
                VALUES (:id,:projectId,:userId,:scopeType,:scopeId,:baseRevision,:baseScriptRevision,:baseScopeDigest,:instruction,:model,
                    CAST(:draftData AS jsonb),:chargedCredits)
                """).bind("id", draft.id()).bind("projectId", draft.projectId()).bind("userId", userId)
                .bind("scopeType", draft.scopeType());
        spec = bindNullable(spec, "scopeId", draft.scopeId(), String.class);
        Mono<Long> insertCurrent = spec.bind("baseRevision", draft.baseProjectRevision())
                .bind("baseScriptRevision", draft.baseScriptRevision())
                .bind("baseScopeDigest", text(draft.baseScopeDigest()))
                .bind("instruction", text(draft.instruction()))
                .bind("model", draft.model()).bind("draftData", json(draft.draftData()))
                .bind("chargedCredits", draft.chargedCredits()).fetch().rowsUpdated();
        return discardPrevious.then(insertCurrent).then();
    }

    /** 查询当前用户待确认镜头草稿。 */
    public Mono<ComicDramaDtos.ShotDraft> getPendingShotDraft(Long userId, String projectId, String draftId) {
        return databaseClient.sql("""
                SELECT * FROM comic_drama_shot_drafts WHERE script_project_id=:projectId AND user_id=:userId
                AND id=:draftId AND status='pending'
                """).bind("projectId", projectId).bind("userId", userId).bind("draftId", draftId)
                .map((row, metadata) -> mapShotDraft(row)).one();
    }

    /** 查询项目镜头草稿历史。 */
    public Flux<ComicDramaDtos.ShotDraft> listShotDrafts(String projectId) {
        return databaseClient.sql("SELECT * FROM comic_drama_shot_drafts WHERE script_project_id=:projectId ORDER BY created_at DESC,id")
                .bind("projectId", projectId).map((row, metadata) -> mapShotDraft(row)).all();
    }

    /** 标记镜头草稿已确认（仅校作用域内容指纹匹配，不因其他分集修改误杀），并清理同项目其他遗留待确认草稿。 */
    public Mono<Long> confirmShotDraft(String projectId, String draftId) {
        return databaseClient.sql("""
                UPDATE comic_drama_shot_drafts SET status='confirmed', confirmed_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:draftId AND status='pending'
                """).bind("projectId", projectId).bind("draftId", draftId).fetch().rowsUpdated()
                .flatMap(updated -> updated == 0 ? Mono.just(0L) : databaseClient.sql("""
                        UPDATE comic_drama_shot_drafts SET status='discarded'
                        WHERE script_project_id=:projectId AND id<>:draftId AND status='pending'
                        """).bind("projectId", projectId).bind("draftId", draftId).fetch().rowsUpdated().thenReturn(updated));
    }

    /** 在作用域内容指纹未变化时保存镜头草稿编辑结果（移除全项目 script_projects.revision 硬锁）。 */
    public Mono<Long> updateShotDraft(String projectId, String draftId, long expectedRevision, JSONObject draftData) {
        return databaseClient.sql("""
                UPDATE comic_drama_shot_drafts
                SET draft_data=CAST(:draftData AS jsonb),base_project_revision=:nextRevision
                WHERE script_project_id=:projectId AND id=:draftId AND status='pending'
                """).bind("projectId", projectId).bind("draftId", draftId)
                .bind("nextRevision", expectedRevision + 1)
                .bind("draftData", json(draftData)).fetch().rowsUpdated();
    }

    /** 标记待确认镜头草稿已放弃（即使剧本已变化也允许用户放弃旧草稿）。 */
    public Mono<Long> discardShotDraft(String projectId, String draftId, long expectedRevision) {
        return databaseClient.sql("""
                UPDATE comic_drama_shot_drafts SET status='discarded'
                WHERE script_project_id=:projectId AND id=:draftId AND status='pending'
                """).bind("projectId", projectId).bind("draftId", draftId).fetch().rowsUpdated();
    }

    /** 查询镜头列表。 */
    public Flux<ComicDramaDtos.Shot> listShots(String projectId, String episodeId, String sceneId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT sh.*, COALESCE(jsonb_agg(sav.asset_version_id ORDER BY sav.sort_order)
                    FILTER (WHERE sav.asset_version_id IS NOT NULL), '[]'::jsonb) asset_version_ids
                FROM comic_drama_shots sh LEFT JOIN comic_drama_shot_asset_versions sav ON sav.shot_id=sh.id
                WHERE sh.script_project_id=:projectId AND (:episodeId IS NULL OR sh.source_episode_id=:episodeId)
                    AND (:sceneId IS NULL OR sh.source_scene_id=:sceneId)
                GROUP BY sh.id ORDER BY sh.sort_order, sh.id
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "episodeId", episodeId, String.class);
        spec = bindNullable(spec, "sceneId", sceneId, String.class);
        return spec.map((row, metadata) -> mapShot(row)).all();
    }

    /** 查询单个镜头。 */
    public Mono<ComicDramaDtos.Shot> getShot(String projectId, String shotId) {
        return databaseClient.sql("""
                SELECT sh.*, COALESCE(jsonb_agg(sav.asset_version_id ORDER BY sav.sort_order)
                    FILTER (WHERE sav.asset_version_id IS NOT NULL), '[]'::jsonb) asset_version_ids
                FROM comic_drama_shots sh LEFT JOIN comic_drama_shot_asset_versions sav ON sav.shot_id=sh.id
                WHERE sh.script_project_id=:projectId AND sh.id=:shotId GROUP BY sh.id
                """).bind("projectId", projectId).bind("shotId", shotId).map((row, metadata) -> mapShot(row)).one();
    }

    /** 新增或按实体修订号更新正式镜头。 */
    public Mono<Long> saveShot(String projectId, ComicDramaDtos.Shot shot) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_shots(id,script_project_id,source_episode_id,source_scene_id,source_script_excerpt,
                    shot_number,sort_order,duration_seconds,shot_size,composition,visual_description,action_description,
                    camera_movement,lighting_atmosphere,dialogue_voiceover,sound_description,style_override,include_subtitles,
                    screen_text_callout,production_status)
                VALUES (:id,:projectId,:episodeId,:sceneId,:excerpt,:shotNumber,:sortOrder,:duration,:shotSize,:composition,
                    :visual,:action,:camera,:lighting,:dialogue,:sound,:style,:includeSubtitles,:screenTextCallout,:status)
                ON CONFLICT (id) DO UPDATE SET source_episode_id=EXCLUDED.source_episode_id, source_scene_id=EXCLUDED.source_scene_id,
                    source_script_excerpt=EXCLUDED.source_script_excerpt, shot_number=EXCLUDED.shot_number,
                    sort_order=EXCLUDED.sort_order,duration_seconds=EXCLUDED.duration_seconds,shot_size=EXCLUDED.shot_size,
                    composition=EXCLUDED.composition,visual_description=EXCLUDED.visual_description,
                    action_description=EXCLUDED.action_description,camera_movement=EXCLUDED.camera_movement,
                    lighting_atmosphere=EXCLUDED.lighting_atmosphere,dialogue_voiceover=EXCLUDED.dialogue_voiceover,
                    sound_description=EXCLUDED.sound_description,style_override=EXCLUDED.style_override,
                    include_subtitles=EXCLUDED.include_subtitles,
                    screen_text_callout=EXCLUDED.screen_text_callout,
                    production_status=EXCLUDED.production_status,revision=comic_drama_shots.revision+1,updated_at=CURRENT_TIMESTAMP
                WHERE comic_drama_shots.script_project_id=EXCLUDED.script_project_id AND comic_drama_shots.revision=:revision
                RETURNING revision
                """).bind("id", shot.id()).bind("projectId", projectId);
        spec = bindNullable(spec, "episodeId", shot.sourceEpisodeId(), String.class);
        spec = bindNullable(spec, "sceneId", shot.sourceSceneId(), String.class);
        return spec.bind("excerpt", text(shot.sourceScriptExcerpt())).bind("shotNumber", shot.shotNumber())
                .bind("sortOrder", shot.sortOrder()).bind("duration", shot.durationSeconds()).bind("shotSize", text(shot.shotSize()))
                .bind("composition", text(shot.composition())).bind("visual", text(shot.visualDescription()))
                .bind("action", text(shot.actionDescription())).bind("camera", text(shot.cameraMovement()))
                .bind("lighting", text(shot.lightingAtmosphere())).bind("dialogue", text(shot.dialogueVoiceover()))
                .bind("sound", text(shot.soundDescription())).bind("style", text(shot.styleOverride()))
                .bind("includeSubtitles", shot.includeSubtitles())
                .bind("screenTextCallout", text(shot.screenTextCallout()))
                .bind("status", shot.productionStatus()).bind("revision", shot.revision())
                .map((row, metadata) -> value(row, "revision", Long.class, 0L)).one();
    }

    /** 替换镜头引用的当前项目资产版本。 */
    public Mono<Long> replaceShotAssetVersions(String projectId, String shotId, List<String> versionIds) {
        Mono<Void> delete = databaseClient.sql("DELETE FROM comic_drama_shot_asset_versions WHERE shot_id=:shotId")
                .bind("shotId", shotId).fetch().rowsUpdated().then();
        return delete.thenMany(Flux.fromIterable(versionIds == null ? List.<String>of() : versionIds).index())
                .concatMap(item -> databaseClient.sql("""
                        INSERT INTO comic_drama_shot_asset_versions(shot_id,asset_version_id,sort_order)
                        SELECT :shotId,v.id,:sortOrder
                        FROM comic_drama_asset_versions v
                        JOIN comic_drama_assets a ON a.id=v.asset_id
                        WHERE v.id=:versionId AND a.script_project_id=:projectId
                        """).bind("shotId", shotId).bind("versionId", item.getT2())
                        .bind("sortOrder", item.getT1().intValue()).bind("projectId", projectId)
                        .fetch().rowsUpdated()).reduce(0L, Long::sum);
    }

    /** 按给定稳定标识顺序更新镜头排序。 */
    public Mono<Void> reorderShots(String projectId, List<String> shotIds) {
        return Flux.fromIterable(shotIds).index().concatMap(item -> databaseClient.sql("""
                UPDATE comic_drama_shots SET sort_order=:sortOrder, shot_number=:shotNumber, updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:shotId
                """).bind("sortOrder", item.getT1().intValue()).bind("shotNumber", item.getT1().intValue() + 1)
                .bind("projectId", projectId).bind("shotId", item.getT2()).fetch().rowsUpdated()).then();
    }

    /**
     * 读取项目或指定镜头仍登记的媒体文本，供删除前收集存储键。
     *
     * @param projectId 漫剧项目标识
     * @param shotIds 只收集这些镜头时传入；为空表示整个项目
     * @return 结果 JSON、参考媒体 JSON 或音频存储键
     */
    public Flux<String> listMediaPayloads(String projectId, List<String> shotIds) {
        if (shotIds != null && shotIds.isEmpty()) {
            return Flux.empty();
        }
        boolean scoped = shotIds != null;
        String sql = scoped ? """
                SELECT result_data::text AS payload FROM comic_drama_media_results
                WHERE script_project_id=:projectId AND target_type='shot' AND target_id IN (:shotIds)
                UNION ALL
                SELECT audio_storage_key FROM comic_drama_voice_tracks
                WHERE script_project_id=:projectId AND shot_id IN (:shotIds) AND COALESCE(audio_storage_key, '') <> ''
                """ : """
                SELECT result_data::text AS payload FROM comic_drama_media_results WHERE script_project_id=:projectId
                UNION ALL
                SELECT reference_media::text FROM comic_drama_asset_versions version
                JOIN comic_drama_assets asset ON asset.id=version.asset_id
                WHERE asset.script_project_id=:projectId
                UNION ALL
                SELECT audio_storage_key FROM comic_drama_voice_tracks
                WHERE script_project_id=:projectId AND COALESCE(audio_storage_key, '') <> ''
                """;
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql).bind("projectId", projectId);
        if (scoped) {
            spec = spec.bind("shotIds", shotIds);
        }
        return spec.map((row, metadata) -> row.get("payload", String.class)).all();
    }

    /** 删除镜头自己的媒体结果，资产版本上的共享参考图不在此列。 */
    public Mono<Void> deleteShotMediaResults(String projectId, String shotId) {
        return databaseClient.sql("""
                DELETE FROM comic_drama_media_results
                WHERE script_project_id=:projectId AND target_type='shot' AND target_id=:shotId
                """).bind("projectId", projectId).bind("shotId", shotId).fetch().rowsUpdated().then();
    }

    /** 删除项目内指定镜头，同时清理该镜头自动同步文字片段并保留人工文字片段（解除来源绑定）。 */
    public Mono<Long> deleteShot(String projectId, String shotId) {
        return cleanupTimelineTextsForDeletedShots(projectId, List.of(shotId))
                .then(databaseClient.sql("DELETE FROM comic_drama_shots WHERE script_project_id=:projectId AND id=:shotId")
                        .bind("projectId", projectId).bind("shotId", shotId).fetch().rowsUpdated());
    }

    /**
     * 批量删除被新拆分草稿覆盖替换的旧镜头，并同步清理无外键级联的镜头级媒体、变更影响、画布绑定及自动文字片段。
     * 人工编辑过的文字片段仅解除来源绑定（{@code source_shot_id = NULL}），不会被误删。
     *
     * @param projectId 漫剧项目标识
     * @param shotIds 待替换删除的镜头标识列表
     * @return 删除完成信号
     */
    public Mono<Void> deleteShotsForReplacement(String projectId, List<String> shotIds) {
        if (shotIds == null || shotIds.isEmpty()) {
            return Mono.empty();
        }
        return databaseClient.sql("""
                DELETE FROM comic_drama_media_results
                WHERE script_project_id=:projectId AND target_type='shot' AND target_id IN (:shotIds)
                """).bind("projectId", projectId).bind("shotIds", shotIds).fetch().rowsUpdated()
                .then(databaseClient.sql("""
                        DELETE FROM comic_drama_change_impacts
                        WHERE script_project_id=:projectId AND target_type='shot' AND target_id IN (:shotIds)
                        """).bind("projectId", projectId).bind("shotIds", shotIds).fetch().rowsUpdated())
                .then(databaseClient.sql("""
                        DELETE FROM comic_drama_canvas_bindings
                        WHERE script_project_id=:projectId AND target_type='shot' AND target_id IN (:shotIds)
                        """).bind("projectId", projectId).bind("shotIds", shotIds).fetch().rowsUpdated())
                .then(cleanupTimelineTextsForDeletedShots(projectId, shotIds))
                .then(databaseClient.sql("""
                        DELETE FROM comic_drama_shots
                        WHERE script_project_id=:projectId AND id IN (:shotIds)
                        """).bind("projectId", projectId).bind("shotIds", shotIds).fetch().rowsUpdated())
                .then();
    }

    /** 清理被删除镜头关联的自动文字片段，并将同来源人工片段的 source_shot_id 置空保留。 */
    private Mono<Void> cleanupTimelineTextsForDeletedShots(String projectId, List<String> shotIds) {
        return deleteAutoTimelineTextsByShotIds(projectId, shotIds)
                .then(databaseClient.sql("""
                        UPDATE comic_drama_timeline_texts
                        SET source_shot_id=NULL, updated_at=CURRENT_TIMESTAMP
                        WHERE script_project_id=:projectId AND auto_generated=FALSE AND source_shot_id IN (:shotIds)
                        """).bind("projectId", projectId).bind("shotIds", shotIds).fetch().rowsUpdated())
                .then();
    }

    /** 查询镜头删除前关联的媒体结果。 */
    public Mono<ComicDramaDtos.ShotDeleteImpact> getShotDeleteImpact(String projectId, String shotId) {
        return databaseClient.sql("""
                SELECT sh.id shot_id, COUNT(m.id)::INTEGER affected_count,
                       COALESCE(jsonb_agg(m.id) FILTER (WHERE m.id IS NOT NULL), '[]'::jsonb) media_ids
                FROM comic_drama_shots sh LEFT JOIN comic_drama_media_results m
                  ON m.script_project_id=sh.script_project_id AND m.target_type='shot' AND m.target_id=sh.id
                WHERE sh.script_project_id=:projectId AND sh.id=:shotId GROUP BY sh.id
                """).bind("projectId", projectId).bind("shotId", shotId)
                .map((row, metadata) -> {
                    JSONArray mediaIds = array(row, "media_ids");
                    return new ComicDramaDtos.ShotDeleteImpact(row.get("shot_id", String.class),
                            value(row, "affected_count", Integer.class, 0), mediaIds.toJavaList(String.class), true);
                }).one();
    }

    /** 查询待删除视觉资产的版本标识列表。 */
    public Flux<String> listAssetVersionIdsByAssetIds(String projectId, List<String> assetIds) {
        if (assetIds == null || assetIds.isEmpty()) {
            return Flux.empty();
        }
        return databaseClient.sql("""
                SELECT v.id FROM comic_drama_asset_versions v
                JOIN comic_drama_assets a ON a.id=v.asset_id
                WHERE a.script_project_id=:projectId AND a.id IN (:assetIds)
                """).bind("projectId", projectId).bind("assetIds", assetIds)
                .map((row, metadata) -> row.get("id", String.class)).all();
    }

    /** 查询待删除视觉资产名称列表（用于生成影响说明）。 */
    public Flux<String> listAssetNamesByIds(String projectId, List<String> assetIds) {
        if (assetIds == null || assetIds.isEmpty()) {
            return Flux.empty();
        }
        return databaseClient.sql("""
                SELECT name FROM comic_drama_assets
                WHERE script_project_id=:projectId AND id IN (:assetIds)
                ORDER BY updated_at DESC, id
                """).bind("projectId", projectId).bind("assetIds", assetIds)
                .map((row, metadata) -> text(row.get("name", String.class))).all();
    }

    /** 收集待删除资产版本涉及的媒体载荷（生成图结果与手动上传/引用图）。 */
    public Flux<String> listAssetMediaPayloads(String projectId, List<String> versionIds) {
        if (versionIds == null || versionIds.isEmpty()) {
            return Flux.empty();
        }
        return databaseClient.sql("""
                SELECT result_data::text AS payload FROM comic_drama_media_results
                WHERE script_project_id=:projectId AND target_type='assetVersion' AND target_id IN (:versionIds)
                UNION ALL
                SELECT v.reference_media::text AS payload FROM comic_drama_asset_versions v
                JOIN comic_drama_assets a ON a.id=v.asset_id
                WHERE a.script_project_id=:projectId AND v.id IN (:versionIds)
                """).bind("projectId", projectId).bind("versionIds", versionIds)
                .map((row, metadata) -> row.get("payload", String.class)).all();
    }

    /** 查询批量删除视觉资产的全局影响范围（版本、生成图、进行中任务、关联镜头与已采用提示词）。 */
    public Mono<ComicDramaDtos.AssetDeleteImpact> getAssetDeleteImpact(String projectId, List<String> assetIds) {
        if (assetIds == null || assetIds.isEmpty()) {
            return Mono.empty();
        }
        Mono<List<String>> existingIdsMono = databaseClient.sql("""
                SELECT id, COALESCE(source_entity_id, '') AS source_entity_id
                FROM comic_drama_assets
                WHERE script_project_id=:projectId AND id IN (:assetIds)
                """).bind("projectId", projectId).bind("assetIds", assetIds)
                .map((row, metadata) -> new String[]{row.get("id", String.class), text(row.get("source_entity_id", String.class))})
                .all().collectList()
                .flatMap(rows -> {
                    if (rows.isEmpty()) {
                        return Mono.empty();
                    }
                    return Mono.just(rows.stream().map(r -> r[0]).toList());
                });

        return existingIdsMono.flatMap(existingIds -> {
            Mono<Boolean> hasScriptSourceMono = databaseClient.sql("""
                    SELECT EXISTS (
                        SELECT 1 FROM comic_drama_assets
                        WHERE script_project_id=:projectId AND id IN (:assetIds)
                          AND COALESCE(source_entity_id, '') <> ''
                    ) AS has_source
                    """).bind("projectId", projectId).bind("assetIds", existingIds)
                    .map((row, metadata) -> Boolean.TRUE.equals(row.get("has_source", Boolean.class))).one();

            Mono<Integer> versionCountMono = databaseClient.sql("""
                    SELECT COUNT(*)::INTEGER AS cnt FROM comic_drama_asset_versions v
                    JOIN comic_drama_assets a ON a.id=v.asset_id
                    WHERE a.script_project_id=:projectId AND a.id IN (:assetIds)
                    """).bind("projectId", projectId).bind("assetIds", existingIds)
                    .map((row, metadata) -> value(row, "cnt", Integer.class, 0)).one();

            Mono<int[]> mediaStatsMono = databaseClient.sql("""
                    SELECT COUNT(m.id)::INTEGER AS total_cnt,
                           COUNT(m.id) FILTER (WHERE m.status IN ('queued', 'processing'))::INTEGER AS running_cnt
                    FROM comic_drama_media_results m
                    JOIN comic_drama_asset_versions v ON v.id=m.target_id
                    JOIN comic_drama_assets a ON a.id=v.asset_id
                    WHERE m.script_project_id=:projectId AND m.target_type='assetVersion'
                      AND a.script_project_id=:projectId AND a.id IN (:assetIds)
                    """).bind("projectId", projectId).bind("assetIds", existingIds)
                    .map((row, metadata) -> new int[]{
                            value(row, "total_cnt", Integer.class, 0),
                            value(row, "running_cnt", Integer.class, 0)
                    }).one().defaultIfEmpty(new int[]{0, 0});

            Mono<List<ComicDramaDtos.AssetDeleteAffectedShot>> shotsMono = databaseClient.sql("""
                    SELECT DISTINCT sh.id AS shot_id, sh.shot_number
                    FROM comic_drama_shots sh
                    JOIN comic_drama_shot_asset_versions sav ON sav.shot_id=sh.id
                    JOIN comic_drama_asset_versions v ON v.id=sav.asset_version_id
                    JOIN comic_drama_assets a ON a.id=v.asset_id
                    WHERE sh.script_project_id=:projectId AND a.script_project_id=:projectId
                      AND a.id IN (:assetIds)
                    ORDER BY sh.shot_number, sh.id
                    """).bind("projectId", projectId).bind("assetIds", existingIds)
                    .map((row, metadata) -> new ComicDramaDtos.AssetDeleteAffectedShot(
                            row.get("shot_id", String.class),
                            value(row, "shot_number", Integer.class, 0)))
                    .all().collectList();

            Mono<Integer> promptCountMono = databaseClient.sql("""
                    SELECT COUNT(DISTINCT p.shot_id)::INTEGER AS cnt
                    FROM comic_drama_prompt_versions p
                    JOIN comic_drama_shot_asset_versions sav ON sav.shot_id=p.shot_id
                    JOIN comic_drama_asset_versions v ON v.id=sav.asset_version_id
                    JOIN comic_drama_assets a ON a.id=v.asset_id
                    WHERE p.script_project_id=:projectId AND p.status='adopted'
                      AND a.script_project_id=:projectId AND a.id IN (:assetIds)
                    """).bind("projectId", projectId).bind("assetIds", existingIds)
                    .map((row, metadata) -> value(row, "cnt", Integer.class, 0)).one();

            return Mono.zip(versionCountMono, mediaStatsMono, shotsMono, promptCountMono, hasScriptSourceMono)
                    .map(tuple -> new ComicDramaDtos.AssetDeleteImpact(
                            existingIds,
                            tuple.getT1(),
                            tuple.getT2()[0],
                            tuple.getT3(),
                            tuple.getT4(),
                            tuple.getT2()[1],
                            tuple.getT5()));
        });
    }

    /**
     * 物理删除视觉资产及其级联版本、镜头绑定、生成图结果、旧影响项与画布绑定；
     * 对仍持有已采用提示词的受影响镜头登记待确认变更影响（保持提示词 status='adopted' 可见）。
     */
    public Mono<Void> deleteAssetsWithCleanup(String projectId, List<String> assetIds, List<String> versionIds,
                                              List<ComicDramaDtos.AssetDeleteAffectedShot> affectedShots,
                                              String impactSummary) {
        if (assetIds == null || assetIds.isEmpty()) {
            return Mono.empty();
        }
        List<String> allIds = new ArrayList<>(assetIds);
        if (versionIds != null) {
            allIds.addAll(versionIds);
        }

        Mono<Void> deleteMedia = (versionIds == null || versionIds.isEmpty()) ? Mono.empty()
                : databaseClient.sql("""
                        DELETE FROM comic_drama_media_results
                        WHERE script_project_id=:projectId AND target_type='assetVersion' AND target_id IN (:versionIds)
                        """).bind("projectId", projectId).bind("versionIds", versionIds)
                .fetch().rowsUpdated().then();

        Mono<Void> deleteAssetTargetImpacts = databaseClient.sql("""
                DELETE FROM comic_drama_change_impacts
                WHERE script_project_id=:projectId
                  AND ((target_type='asset' AND target_id IN (:assetIds))
                       OR (source_type='asset' AND source_id IN (:assetIds)))
                """).bind("projectId", projectId).bind("assetIds", assetIds)
                .fetch().rowsUpdated().then();

        Mono<Void> deleteVersionImpacts = (versionIds == null || versionIds.isEmpty()) ? Mono.empty()
                : databaseClient.sql("""
                        DELETE FROM comic_drama_change_impacts
                        WHERE script_project_id=:projectId
                          AND ((target_type='assetVersion' AND target_id IN (:versionIds))
                               OR (source_type='assetVersion' AND source_id IN (:versionIds)))
                        """).bind("projectId", projectId).bind("versionIds", versionIds)
                .fetch().rowsUpdated().then();

        Mono<Void> deleteBindings = databaseClient.sql("""
                DELETE FROM comic_drama_canvas_bindings
                WHERE script_project_id=:projectId
                  AND target_type IN ('asset', 'assetVersion') AND target_id IN (:allIds)
                """).bind("projectId", projectId).bind("allIds", allIds)
                .fetch().rowsUpdated().then();

        List<String> affectedShotIds = affectedShots == null ? List.of()
                : affectedShots.stream().map(ComicDramaDtos.AssetDeleteAffectedShot::shotId).distinct().toList();
        JSONObject snapshot = new JSONObject();
        snapshot.put("deletedAssetIds", assetIds);
        String sourceId = assetIds.size() == 1 ? assetIds.get(0) : projectId;

        Mono<Void> markAffectedShots = affectedShotIds.isEmpty() ? Mono.empty()
                : databaseClient.sql("""
                        INSERT INTO comic_drama_change_impacts(id,script_project_id,source_type,source_id,
                            target_type,target_id,change_summary,impact_snapshot,status)
                        SELECT md5(random()::text || clock_timestamp()::text || p.shot_id),:projectId,'asset',
                            :sourceId,'shot',p.shot_id,:summary,CAST(:snapshot AS jsonb),'pending'
                        FROM (
                            SELECT DISTINCT shot_id FROM comic_drama_prompt_versions
                            WHERE script_project_id=:projectId AND status='adopted' AND shot_id IN (:shotIds)
                        ) p
                        WHERE NOT EXISTS (
                            SELECT 1 FROM comic_drama_change_impacts i
                            WHERE i.script_project_id=:projectId AND i.source_type='asset' AND i.source_id=:sourceId
                              AND i.target_type='shot' AND i.target_id=p.shot_id AND i.status='pending'
                              AND i.change_summary=:summary
                        )
                        """).bind("projectId", projectId).bind("sourceId", sourceId)
                .bind("summary", text(impactSummary)).bind("snapshot", snapshot.toJSONString())
                .bind("shotIds", affectedShotIds)
                .fetch().rowsUpdated().then();

        Mono<Void> deleteAssets = databaseClient.sql("""
                DELETE FROM comic_drama_assets WHERE script_project_id=:projectId AND id IN (:assetIds)
                """).bind("projectId", projectId).bind("assetIds", assetIds)
                .fetch().rowsUpdated().then();

        return deleteMedia
                .then(deleteAssetTargetImpacts)
                .then(deleteVersionImpacts)
                .then(deleteBindings)
                .then(markAffectedShots)
                .then(deleteAssets);
    }

    /** 查询镜头下一个提示词版本号。 */
    public Mono<Integer> nextPromptVersion(String projectId, String shotId) {
        return databaseClient.sql("""
                SELECT COALESCE(MAX(version_number),0)+1 next_version FROM comic_drama_prompt_versions
                WHERE script_project_id=:projectId AND shot_id=:shotId
                """).bind("projectId", projectId).bind("shotId", shotId)
                .map((row, metadata) -> value(row, "next_version", Integer.class, 1)).one();
    }

    /** 保存镜头提示词新版本。 */
    public Mono<Void> createPromptVersion(String projectId, ComicDramaDtos.PromptVersion prompt) {
        Mono<Long> supersede = "adopted".equals(prompt.status())
                ? databaseClient.sql("""
                    UPDATE comic_drama_prompt_versions SET status='superseded'
                    WHERE script_project_id=:projectId AND shot_id=:shotId AND status='adopted'
                    """).bind("projectId", projectId).bind("shotId", prompt.shotId()).fetch().rowsUpdated()
                : Mono.just(0L);
        Mono<Long> insert = databaseClient.sql("""
                INSERT INTO comic_drama_prompt_versions(id,script_project_id,shot_id,version_number,source_type,
                    prompt_text,source_snapshot,model,charged_credits,status)
                VALUES (:id,:projectId,:shotId,:versionNumber,:sourceType,:prompt,CAST(:snapshot AS jsonb),:model,:credits,:status)
                """).bind("id", prompt.id()).bind("projectId", projectId).bind("shotId", prompt.shotId())
                .bind("versionNumber", prompt.versionNumber()).bind("sourceType", prompt.sourceType())
                .bind("prompt", prompt.prompt()).bind("snapshot", json(prompt.sourceSnapshot())).bind("model", text(prompt.model()))
                .bind("credits", prompt.chargedCredits()).bind("status", prompt.status()).fetch().rowsUpdated();
        return supersede.then(insert).then();
    }

    /** 查询镜头当前采用的提示词。 */
    public Mono<ComicDramaDtos.PromptVersion> getLatestPrompt(String projectId, String shotId) {
        return databaseClient.sql("""
                SELECT * FROM comic_drama_prompt_versions
                WHERE script_project_id=:projectId AND shot_id=:shotId AND status='adopted'
                ORDER BY version_number DESC LIMIT 1
                """).bind("projectId", projectId).bind("shotId", shotId).map((row, metadata) -> mapPrompt(row)).one();
    }

    /** 查询项目提示词版本，可按镜头过滤。 */
    public Flux<ComicDramaDtos.PromptVersion> listPromptVersions(String projectId, String shotId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT * FROM comic_drama_prompt_versions
                WHERE script_project_id=:projectId AND (:shotId IS NULL OR shot_id=:shotId)
                ORDER BY shot_id, version_number DESC, created_at DESC, id
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "shotId", shotId, String.class);
        return spec.map((row, metadata) -> mapPrompt(row)).all();
    }

    /** 保存媒体任务记录。 */
    public Mono<Void> createMediaResult(String projectId, ComicDramaDtos.MediaResult media) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_media_results(id,script_project_id,target_type,target_id,media_type,task_id,
                    input_snapshot,result_data,status,adopted,failure_reason)
                VALUES (:id,:projectId,:targetType,:targetId,:mediaType,:taskId,CAST(:input AS jsonb),
                    CAST(:result AS jsonb),:status,:adopted,:failureReason)
                """).bind("id", media.id()).bind("projectId", projectId).bind("targetType", media.targetType())
                .bind("targetId", media.targetId()).bind("mediaType", media.mediaType());
        spec = bindNullable(spec, "taskId", media.taskId(), String.class);
        return spec.bind("input", json(media.inputSnapshot())).bind("result", json(media.resultData()))
                .bind("status", media.status()).bind("adopted", media.adopted())
                .bind("failureReason", text(media.failureReason())).fetch().rowsUpdated().then();
    }

    /** 查询项目媒体任务与结果。 */
    public Flux<ComicDramaDtos.MediaResult> listMedia(String projectId, String shotId, String assetId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT m.* FROM comic_drama_media_results m
                LEFT JOIN comic_drama_asset_versions v ON m.target_type='assetVersion' AND v.id=m.target_id
                WHERE m.script_project_id=:projectId AND (:shotId IS NULL OR (m.target_type='shot' AND m.target_id=:shotId))
                    AND (:assetId IS NULL OR v.asset_id=:assetId) ORDER BY m.created_at DESC, m.id
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "shotId", shotId, String.class);
        spec = bindNullable(spec, "assetId", assetId, String.class);
        return spec.map((row, metadata) -> mapMedia(row)).all();
    }

    /** 查询镜头引用的各资产版本的最新已完成参考图（按引用顺序排列）。 */
    public Flux<ShotReferenceImage> listShotAssetReferenceImages(String projectId, String shotId) {
        return databaseClient.sql("""
                WITH shot_assets AS (
                    SELECT v.id AS version_id,
                           v.version_name,
                           a.name AS asset_name,
                           a.asset_type,
                           v.reference_media,
                           sav.sort_order,
                           sav.reference_role
                    FROM comic_drama_shot_asset_versions sav
                    JOIN comic_drama_asset_versions v ON v.id = sav.asset_version_id
                    JOIN comic_drama_assets a ON a.id = v.asset_id
                    WHERE sav.shot_id = :shotId AND a.script_project_id = :projectId
                )
                SELECT sa.version_id,
                       sa.asset_type,
                       sa.asset_name,
                       sa.version_name,
                       sa.reference_role,
                       sa.reference_media,
                       m.result_data, m.id AS media_id
                FROM shot_assets sa
                LEFT JOIN LATERAL (
                    SELECT mr.id, mr.result_data
                    FROM comic_drama_media_results mr
                    WHERE mr.script_project_id = :projectId
                      AND mr.target_type = 'assetVersion'
                      AND mr.target_id = sa.version_id
                      AND mr.media_type = 'image'
                      AND mr.status IN ('completed','needsUpdate')
                    ORDER BY mr.adopted DESC, mr.created_at DESC, mr.id
                    LIMIT 1
                ) m ON TRUE
                ORDER BY sa.sort_order, sa.version_id
                """).bind("projectId", projectId).bind("shotId", shotId)
                // 该行可能既没有已生成图、reference_media 也为空，必须用 Optional 兜住而不是把 null 交给下游（r2dbc 的 map 收到 null 会抛空值校验异常）
                .map((row, metadata) -> {
                    String versionId = row.get("version_id", String.class);
                    String name = ComicDramaPromptReferences.formatAssetDisplayName(
                            row.get("asset_name", String.class), row.get("version_name", String.class));
                    String role = row.get("reference_role", String.class);
                    JSONObject resultData = object(row, "result_data");
                    JSONArray refMediaArray = array(row, "reference_media");
                    AiTaskDtos.AiTaskMediaReference reference = extractMediaReference(versionId, name, role, resultData, refMediaArray);
                    boolean generated = extractMediaReference(versionId, name, role, resultData, null) != null;
                    return Optional.ofNullable(reference == null ? null : new ShotReferenceImage(
                            "assetVersion", versionId, row.get("asset_type", String.class),
                            generated ? row.get("media_id", String.class) : reference.id(), reference));
                })
                .all().filter(Optional::isPresent).map(Optional::get);
    }

    /** 查询镜头自身已完成的分镜画面图片（若有）。 */
    public Mono<ShotReferenceImage> getShotStoryboardImage(String projectId, String shotId) {
        return databaseClient.sql("""
                SELECT id, result_data FROM comic_drama_media_results
                WHERE script_project_id = :projectId AND target_type = 'shot' AND target_id = :shotId
                  AND media_type = 'image' AND status IN ('completed','needsUpdate')
                ORDER BY adopted DESC, created_at DESC, id LIMIT 1
                """).bind("projectId", projectId).bind("shotId", shotId)
                .map((row, metadata) -> {
                    String mediaId = row.get("id", String.class);
                    JSONObject resultData = object(row, "result_data");
                    AiTaskDtos.AiTaskMediaReference reference = extractMediaReference(mediaId, "分镜画面", "first_frame", resultData, null);
                    return Optional.ofNullable(reference == null ? null : new ShotReferenceImage(
                            "shot", shotId, "storyboard", mediaId, reference));
                })
                .all().filter(Optional::isPresent).map(Optional::get).next();
    }

    /** 查询镜头视频生成所需的全部参考图（分镜图优先置首，后接关联资产图）。 */
    public Mono<List<ShotReferenceImage>> listShotReferencesForVideo(String projectId, String shotId) {
        return Mono.zip(
                getShotStoryboardImage(projectId, shotId).map(Optional::of).defaultIfEmpty(Optional.empty()),
                listShotAssetReferenceImages(projectId, shotId).collectList()
        ).map(tuple -> {
            List<ShotReferenceImage> result = new ArrayList<>();
            tuple.getT1().ifPresent(result::add);
            result.addAll(tuple.getT2());
            return result;
        });
    }

    /**
     * 批量预加载多个镜头的关联资产（按镜头与 sort_order 排序），避免批量合成提示词时 N+1 查库。
     */
    public Mono<Map<String, List<StoryboardDtos.StoryboardAsset>>> listShotStoryboardAssetsByShotIds(
            String projectId, List<String> shotIds) {
        if (shotIds == null || shotIds.isEmpty()) {
            return Mono.just(Map.of());
        }
        String[] idArray = shotIds.toArray(String[]::new);
        return databaseClient.sql("""
                SELECT sh.id AS shot_id, v.id, a.asset_type, a.name, v.version_name,
                       COALESCE(NULLIF(BTRIM(v.appearance_description), ''), a.description) AS appearance_description,
                       a.voice_preference, ch.gender AS character_gender, ch.age AS character_age, ch.speech_style AS character_speech_style
                FROM comic_drama_shot_asset_versions sav
                JOIN comic_drama_asset_versions v ON v.id=sav.asset_version_id
                JOIN comic_drama_assets a ON a.id=v.asset_id
                JOIN comic_drama_shots sh ON sh.id=sav.shot_id
                LEFT JOIN LATERAL (
                    SELECT c.gender, c.age, c.speech_style
                    FROM script_characters c
                    WHERE a.asset_type='character'
                      AND c.project_id=a.script_project_id
                      AND (
                          c.id=a.source_entity_id
                          OR LOWER(TRIM(c.name))=LOWER(TRIM(a.name))
                          OR (
                              BTRIM(SPLIT_PART(REPLACE(a.name, '／', '/'), '/', 1)) <> ''
                              AND LOWER(BTRIM(SPLIT_PART(REPLACE(c.name, '／', '/'), '/', 1)))
                                  = LOWER(BTRIM(SPLIT_PART(REPLACE(a.name, '／', '/'), '/', 1)))
                          )
                      )
                    ORDER BY CASE
                        WHEN a.source_entity_id IS NOT NULL AND c.id=a.source_entity_id THEN 0
                        WHEN LOWER(TRIM(c.name))=LOWER(TRIM(a.name)) THEN 1
                        ELSE 2
                    END, c.sort_order, c.id
                    LIMIT 1
                ) ch ON TRUE
                WHERE sh.script_project_id=:projectId AND sh.id = ANY(:shotIds)
                ORDER BY sh.id, sav.sort_order, v.id
                """).bind("projectId", projectId).bind("shotIds", idArray)
                .map((row, metadata) -> {
                    String shotId = row.get("shot_id", String.class);
                    String assetType = row.get("asset_type", String.class);
                    String displayName = ComicDramaPromptReferences.formatAssetDisplayName(
                            row.get("name", String.class), row.get("version_name", String.class));
                    String voiceProfile = resolveCharacterVoiceProfile(assetType,
                            object(row, "voice_preference"),
                            row.get("character_gender", String.class),
                            row.get("character_age", String.class),
                            row.get("character_speech_style", String.class));
                    return Map.entry(shotId, new StoryboardDtos.StoryboardAsset(
                            row.get("id", String.class), assetType, displayName,
                            row.get("appearance_description", String.class), voiceProfile));
                }).all().collectList().map(entries -> {
                    Map<String, List<StoryboardDtos.StoryboardAsset>> map = new LinkedHashMap<>();
                    for (String sid : shotIds) {
                        map.put(sid, new ArrayList<>());
                    }
                    for (var entry : entries) {
                        map.computeIfAbsent(entry.getKey(), ignored -> new ArrayList<>()).add(entry.getValue());
                    }
                    return map;
                });
    }

    /**
     * 批量预加载多个镜头视频生成所需的全部参考图（分镜图优先置首，后接关联资产图）。
     */
    public Mono<Map<String, List<ShotReferenceImage>>> listShotReferencesForVideoByShotIds(
            String projectId, List<String> shotIds) {
        if (shotIds == null || shotIds.isEmpty()) {
            return Mono.just(Map.of());
        }
        String[] idArray = shotIds.toArray(String[]::new);
        Mono<Map<String, ShotReferenceImage>> storyboardMono = databaseClient.sql("""
                SELECT DISTINCT ON (target_id) target_id AS shot_id, id, result_data
                FROM comic_drama_media_results
                WHERE script_project_id = :projectId AND target_type = 'shot' AND target_id = ANY(:shotIds)
                  AND media_type = 'image' AND status IN ('completed','needsUpdate')
                ORDER BY target_id, adopted DESC, created_at DESC, id
                """).bind("projectId", projectId).bind("shotIds", idArray)
                .map((row, metadata) -> {
                    String shotId = row.get("shot_id", String.class);
                    String mediaId = row.get("id", String.class);
                    JSONObject resultData = object(row, "result_data");
                    AiTaskDtos.AiTaskMediaReference reference = extractMediaReference(mediaId, "分镜画面", "first_frame", resultData, null);
                    return Optional.ofNullable(reference == null ? null
                            : Map.entry(shotId, new ShotReferenceImage("shot", shotId, "storyboard", mediaId, reference)));
                }).all().filter(Optional::isPresent).map(Optional::get)
                .collectMap(Map.Entry::getKey, Map.Entry::getValue);

        Mono<Map<String, List<ShotReferenceImage>>> assetsMono = databaseClient.sql("""
                WITH shot_assets AS (
                    SELECT sav.shot_id,
                           v.id AS version_id,
                           v.version_name,
                           a.name AS asset_name,
                           a.asset_type,
                           v.reference_media,
                           sav.sort_order,
                           sav.reference_role
                    FROM comic_drama_shot_asset_versions sav
                    JOIN comic_drama_asset_versions v ON v.id = sav.asset_version_id
                    JOIN comic_drama_assets a ON a.id = v.asset_id
                    WHERE sav.shot_id = ANY(:shotIds) AND a.script_project_id = :projectId
                )
                SELECT sa.shot_id,
                       sa.version_id,
                       sa.asset_type,
                       sa.asset_name,
                       sa.version_name,
                       sa.reference_role,
                       sa.reference_media,
                       m.result_data, m.id AS media_id
                FROM shot_assets sa
                LEFT JOIN LATERAL (
                    SELECT mr.id, mr.result_data
                    FROM comic_drama_media_results mr
                    WHERE mr.script_project_id = :projectId
                      AND mr.target_type = 'assetVersion'
                      AND mr.target_id = sa.version_id
                      AND mr.media_type = 'image'
                      AND mr.status IN ('completed','needsUpdate')
                    ORDER BY mr.adopted DESC, mr.created_at DESC, mr.id
                    LIMIT 1
                ) m ON TRUE
                ORDER BY sa.shot_id, sa.sort_order, sa.version_id
                """).bind("projectId", projectId).bind("shotIds", idArray)
                .map((row, metadata) -> {
                    String shotId = row.get("shot_id", String.class);
                    String versionId = row.get("version_id", String.class);
                    String name = ComicDramaPromptReferences.formatAssetDisplayName(
                            row.get("asset_name", String.class), row.get("version_name", String.class));
                    String role = row.get("reference_role", String.class);
                    JSONObject resultData = object(row, "result_data");
                    JSONArray refMediaArray = array(row, "reference_media");
                    AiTaskDtos.AiTaskMediaReference reference = extractMediaReference(versionId, name, role, resultData, refMediaArray);
                    boolean generated = extractMediaReference(versionId, name, role, resultData, null) != null;
                    return Optional.ofNullable(reference == null ? null
                            : Map.entry(shotId, new ShotReferenceImage(
                                    "assetVersion", versionId, row.get("asset_type", String.class),
                                    generated ? row.get("media_id", String.class) : reference.id(), reference)));
                }).all().filter(Optional::isPresent).map(Optional::get).collectList()
                .map(entries -> {
                    Map<String, List<ShotReferenceImage>> map = new LinkedHashMap<>();
                    for (var entry : entries) {
                        map.computeIfAbsent(entry.getKey(), ignored -> new ArrayList<>()).add(entry.getValue());
                    }
                    return map;
                });

        return Mono.zip(storyboardMono, assetsMono).map(tuple -> {
            Map<String, List<ShotReferenceImage>> merged = new LinkedHashMap<>();
            for (String sid : shotIds) {
                List<ShotReferenceImage> list = new ArrayList<>();
                ShotReferenceImage sb = tuple.getT1().get(sid);
                if (sb != null) {
                    list.add(sb);
                }
                List<ShotReferenceImage> assetList = tuple.getT2().get(sid);
                if (assetList != null) {
                    list.addAll(assetList);
                }
                merged.put(sid, list);
            }
            return merged;
        });
    }

    /** 批量查询已配置独立配音轨的镜头集合（用于提示词音频策略感知）。 */
    public Mono<Set<String>> listShotIdsWithVoiceTracks(String projectId, List<String> shotIds) {
        if (shotIds == null || shotIds.isEmpty()) {
            return Mono.just(Set.of());
        }
        String[] idArray = shotIds.toArray(String[]::new);
        return databaseClient.sql("""
                SELECT DISTINCT shot_id FROM comic_drama_voice_tracks
                WHERE script_project_id = :projectId AND shot_id = ANY(:shotIds)
                  AND status <> 'failed'
                """).bind("projectId", projectId).bind("shotIds", idArray)
                .map((row, metadata) -> row.get("shot_id", String.class))
                .all().collect(java.util.stream.Collectors.toSet());
    }

    /** 漫剧参考图片及其业务来源，媒体角色继续沿用渠道协议。 */
    public record ShotReferenceImage(String sourceType, String sourceId, String assetType, String mediaId,
                                     AiTaskDtos.AiTaskMediaReference reference) {
    }

    /** 从媒体结果或参考媒体数组中解析出首个有效媒体引用。 */
    private AiTaskDtos.AiTaskMediaReference extractMediaReference(String id, String name, String role,
                                                                   JSONObject resultData, JSONArray refMediaArray) {
        if (resultData != null && !resultData.isEmpty()) {
            JSONObject item = resultData.getJSONObject("item");
            if (item == null) {
                JSONArray items = resultData.getJSONArray("items");
                if (items != null && !items.isEmpty()) {
                    item = items.getJSONObject(0);
                }
            }
            if (item != null) {
                String url = item.getString("url");
                String storageKey = item.getString("storageKey");
                String mimeType = item.getString("mimeType");
                if (StringUtils.hasText(url) || StringUtils.hasText(storageKey)) {
                    return new AiTaskDtos.AiTaskMediaReference(id, name,
                            StringUtils.hasText(mimeType) ? mimeType : "image/png",
                            storageKey, url, StringUtils.hasText(role) ? role : "subject");
                }
            }
        }
        if (refMediaArray != null && !refMediaArray.isEmpty()) {
            for (int i = 0; i < refMediaArray.size(); i++) {
                JSONObject ref = refMediaArray.getJSONObject(i);
                if (ref != null) {
                    String url = ref.getString("url");
                    String storageKey = ref.getString("storageKey");
                    String mimeType = ref.getString("mimeType");
                    if (StringUtils.hasText(url) || StringUtils.hasText(storageKey)) {
                        return new AiTaskDtos.AiTaskMediaReference(StringUtils.hasText(ref.getString("id")) ? ref.getString("id") : id, name,
                                StringUtils.hasText(mimeType) ? mimeType : "image/png",
                                storageKey, url, StringUtils.hasText(role) ? role : "subject");
                    }
                }
            }
        }
        return null;
    }

    /**
     * 按底层任务标识同步漫剧媒体状态、结果和失败原因。
     *
     * @param projectId 漫剧项目ID
     * @param taskId 底层AI任务ID
     * @param status 漫剧媒体状态
     * @param resultData 底层任务结果
     * @param failureReason 失败原因
     * @return 更新行数
     */
    public Mono<Long> updateMediaTaskState(String projectId, String taskId, String status,
                                             JSONObject resultData, String failureReason) {
        return databaseClient.sql("""
                UPDATE comic_drama_media_results
                SET status=:status, result_data=CAST(:resultData AS jsonb), failure_reason=:failureReason,
                    updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND task_id=:taskId
                RETURNING target_type, target_id
                """).bind("projectId", projectId).bind("taskId", taskId).bind("status", status)
                .bind("resultData", json(resultData)).bind("failureReason", text(failureReason))
                .map((row, metadata) -> {
                    String targetType = row.get("target_type", String.class);
                    String targetId = row.get("target_id", String.class);
                    return "shot".equals(targetType) ? targetId : "";
                }).all().collectList()
                .flatMap(shotIds -> {
                    if (shotIds.isEmpty()) {
                        return Mono.just(0L);
                    }
                    return Flux.fromIterable(shotIds.stream().filter(StringUtils::hasText).distinct().toList())
                            .concatMap(shotId -> refreshShotProductionStatus(projectId, shotId))
                            .then(Mono.just((long) shotIds.size()));
                });
    }

    /** 在AI任务入队前将底层任务绑定到预先持久化的媒体记录。 */
    public Mono<Long> attachMediaTask(String projectId, String mediaId, String taskId, String status) {
        return databaseClient.sql("""
                WITH updated_media AS (
                UPDATE comic_drama_media_results SET task_id=:taskId,status=:status,updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:mediaId AND task_id IS NULL
                RETURNING target_type,target_id
                ), updated_shot AS (
                UPDATE comic_drama_shots SET production_status='generating',updated_at=CURRENT_TIMESTAMP
                WHERE id IN (SELECT target_id FROM updated_media WHERE target_type='shot')
                    AND production_status<>'needsUpdate'
                ) SELECT COUNT(*) AS updated_rows FROM updated_media
                """).bind("projectId", projectId).bind("mediaId", mediaId).bind("taskId", taskId)
                .bind("status", status).map((row, metadata) -> value(row, "updated_rows", Long.class, 0L)).one();
    }

    /** 记录媒体子任务在创建或入队阶段的失败。 */
    public Mono<Void> failMediaResult(String projectId, String mediaId, String failureReason) {
        return databaseClient.sql("""
                UPDATE comic_drama_media_results SET status='failed',failure_reason=:failureReason,updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:mediaId
                RETURNING target_type,target_id
                """).bind("projectId", projectId).bind("mediaId", mediaId)
                .bind("failureReason", text(failureReason))
                .map((row, metadata) -> {
                    String targetType = row.get("target_type", String.class);
                    String targetId = row.get("target_id", String.class);
                    return "shot".equals(targetType) ? targetId : "";
                }).one()
                .flatMap(shotId -> StringUtils.hasText(shotId) ? refreshShotProductionStatus(projectId, shotId) : Mono.empty());
    }

    /** 将一个媒体版本设为目标当前采用版本。 */
    public Mono<Long> adoptMedia(String projectId, String mediaId) {
        Mono<String> status = databaseClient.sql("""
                SELECT status FROM comic_drama_media_results
                WHERE script_project_id=:projectId AND id=:mediaId
                """).bind("projectId", projectId).bind("mediaId", mediaId)
                .map((row, metadata) -> row.get("status", String.class)).one();
        Mono<Long> clear = databaseClient.sql("""
                UPDATE comic_drama_media_results SET adopted=FALSE, updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND (target_type,target_id,media_type)=(
                    SELECT target_type,target_id,media_type FROM comic_drama_media_results
                    WHERE script_project_id=:projectId AND id=:mediaId)
                """).bind("projectId", projectId).bind("mediaId", mediaId).fetch().rowsUpdated();
        return status.flatMap(currentStatus -> "completed".equals(currentStatus)
                ? clear.then(databaseClient.sql("""
                UPDATE comic_drama_media_results SET adopted=TRUE, updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:mediaId RETURNING target_id
                """).bind("projectId", projectId).bind("mediaId", mediaId)
                .map((row, metadata) -> row.get("target_id", String.class)).one())
                .flatMap(targetId -> refreshShotProductionStatus(projectId, targetId).thenReturn(1L))
                : Mono.just(-1L));
    }

    /** 刷新镜头生产状态：优先保留needsUpdate；有生成中任务为generating；有完成/采用版本为completed；全失败为failed；否则保持原状。 */
    public Mono<Void> refreshShotProductionStatus(String projectId, String shotId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                UPDATE comic_drama_shots sh SET production_status = CASE
                    WHEN sh.production_status = 'needsUpdate' THEN 'needsUpdate'
                    WHEN EXISTS (
                        SELECT 1 FROM comic_drama_media_results m
                        WHERE m.script_project_id = :projectId AND m.target_type = 'shot' AND m.target_id = sh.id
                          AND m.status IN ('queued', 'processing')
                    ) THEN 'generating'
                    WHEN EXISTS (
                        SELECT 1 FROM comic_drama_media_results m
                        WHERE m.script_project_id = :projectId AND m.target_type = 'shot' AND m.target_id = sh.id
                          AND m.status = 'completed' AND m.adopted = TRUE
                    ) THEN 'completed'
                    WHEN EXISTS (
                        SELECT 1 FROM comic_drama_media_results m
                        WHERE m.script_project_id = :projectId AND m.target_type = 'shot' AND m.target_id = sh.id
                          AND m.status = 'completed'
                    ) THEN 'completed'
                    WHEN EXISTS (
                        SELECT 1 FROM comic_drama_media_results m
                        WHERE m.script_project_id = :projectId AND m.target_type = 'shot' AND m.target_id = sh.id
                          AND m.status = 'failed'
                    ) THEN 'failed'
                    ELSE sh.production_status
                END,
                updated_at = CURRENT_TIMESTAMP
                WHERE sh.script_project_id = :projectId
                  AND (:shotId IS NULL OR sh.id = :shotId)
                  AND sh.production_status <> 'needsUpdate'
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "shotId", shotId, String.class);
        return spec.fetch().rowsUpdated().then();
    }

    /** 查询上游变化影响项。 */
    public Flux<ComicDramaDtos.ChangeImpact> listImpacts(String projectId) {
        return databaseClient.sql("SELECT * FROM comic_drama_change_impacts WHERE script_project_id=:projectId ORDER BY created_at DESC,id")
                .bind("projectId", projectId).map((row, metadata) -> mapImpact(row)).all();
    }

    /**
     * 按上游来源批量写入去重后的下游影响，供用户在「待更新项」中确认，不改动任何下游数据状态。
     *
     * @param projectId 共享剧本项目ID
     * @param sourceType 上游来源类型
     * @param sourceIds 上游来源稳定标识
     * @param summary 变化摘要
     * @return 新增影响记录数量
     */
    public Mono<Long> markUpstreamChanges(String projectId, String sourceType, List<String> sourceIds, String summary) {
        List<String> normalizedIds = sourceIds.isEmpty() ? List.of(projectId) : sourceIds;
        return Flux.fromIterable(normalizedIds).concatMap(sourceId -> markOneUpstreamChange(
                projectId, sourceType, sourceId, summary)).reduce(0L, Long::sum);
    }

    /** 按单一来源稳定标识计算影响范围，仅登记待确认项。 */
    private Mono<Long> markOneUpstreamChange(String projectId, String sourceType, String sourceId, String summary) {
        String shotPredicate = switch (sourceType) {
            case "overview", "versionRestore", "directImport", "worldSetting" -> "TRUE";
            case "episode" -> "sh.source_episode_id=:sourceId";
            case "scene" -> "sh.source_scene_id=:sourceId";
            case "character", "world", "asset", "assetVersion" -> "EXISTS (SELECT 1 FROM comic_drama_shot_asset_versions sav JOIN comic_drama_asset_versions av ON av.id=sav.asset_version_id JOIN comic_drama_assets a ON a.id=av.asset_id WHERE sav.shot_id=sh.id AND (a.source_entity_id=:sourceId OR a.id=:sourceId OR av.id=:sourceId))";
            default -> "FALSE";
        };
        String assetTargetPredicate = switch (sourceType) {
            case "overview", "versionRestore", "directImport", "worldSetting" -> "TRUE";
            case "character", "world" -> "a.source_entity_id=:sourceId";
            default -> "FALSE";
        };
        // 只登记独立生产物：镜头与视觉资产。提示词版本、生成结果、声音轨都是挂在镜头下的派生物，
        // 镜头既然已经记为需要更新，它们本来就该重做，再单独登记一条只会把待办列表撑大而不增加信息。
        String targetQuery = """
                SELECT 'shot' target_type,sh.id target_id FROM comic_drama_shots sh
                    WHERE sh.script_project_id=:projectId AND (%s)
                UNION ALL SELECT 'asset',a.id FROM comic_drama_assets a
                    WHERE a.script_project_id=:projectId AND (%s)
                """.formatted(shotPredicate, assetTargetPredicate);
        JSONObject snapshot = new JSONObject();
        snapshot.put("sourceId", sourceId);
        // 只登记影响项供用户在「待更新项」里确认，绝不改动下游实体自身的状态：
        // 否则上游一次变更就会把已完成/已采用的镜头、资产、提示词、媒体和声音轨直接标记成需要更新，
        // 表现为用户已有成果凭空消失且不可逆。
        return databaseClient.sql("""
                INSERT INTO comic_drama_change_impacts(id,script_project_id,source_type,source_id,target_type,target_id,
                    change_summary,impact_snapshot,status)
                SELECT md5(random()::text || clock_timestamp()::text || target.target_id),:projectId,:sourceType,
                    :sourceId,target.target_type,target.target_id,:summary,CAST(:snapshot AS jsonb),'pending'
                FROM (
                """ + targetQuery + """
                ) target WHERE NOT EXISTS (SELECT 1 FROM comic_drama_change_impacts i
                    WHERE i.script_project_id=:projectId AND i.source_type=:sourceType AND i.source_id=:sourceId
                      AND i.target_type=target.target_type AND i.target_id=target.target_id AND i.status='pending')
                """).bind("projectId", projectId).bind("sourceType", sourceType).bind("sourceId", sourceId)
                .bind("summary", summary).bind("snapshot", snapshot.toJSONString()).fetch().rowsUpdated();
    }

    /**
     * 确认更新或保留旧结果并关闭影响项。
     * <p>
     * 来源过滤为空时不限来源；一次上游变更会为每个受影响目标各插一条影响项，界面按变更分组处理，
     * 因此这里必须支持「只关掉某一次变更产生的那些项」，否则用户只能逐条点击。
     *
     * @param scope String 处理范围：{@code all} 或某个目标类型
     * @param targetId String 只处理该目标，空表示不限
     * @param sourceType String 只处理来自该来源类型的变更，空表示不限
     * @param sourceId String 只处理来自该来源标识的变更，空表示不限
     * @return Mono&lt;Long&gt; 已处理行数
     */
    public Mono<Long> resolveImpacts(String projectId, String scope, String targetId, String sourceType,
                                     String sourceId, String resolution) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                UPDATE comic_drama_change_impacts SET status=:status,resolved_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND status='pending'
                    AND (:scope='all' OR target_type=:scope) AND (:targetId IS NULL OR target_id=:targetId)
                    AND (:sourceType IS NULL OR source_type=:sourceType)
                    AND (:sourceId IS NULL OR source_id=:sourceId)
                """).bind("projectId", projectId).bind("scope", scope)
                .bind("status", "keepOld".equals(resolution) ? "keptOld" : "accepted");
        spec = bindNullable(spec, "targetId", targetId, String.class);
        spec = bindNullable(spec, "sourceType", sourceType, String.class);
        spec = bindNullable(spec, "sourceId", sourceId, String.class);
        return spec.fetch().rowsUpdated();
    }

    /** 查询声音轨。 */
    public Flux<ComicDramaDtos.VoiceTrack> listVoiceTracks(String projectId, String shotId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT * FROM comic_drama_voice_tracks WHERE script_project_id=:projectId
                AND (:shotId IS NULL OR shot_id=:shotId) ORDER BY created_at,id
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "shotId", shotId, String.class);
        return spec.map((row, metadata) -> mapVoiceTrack(row)).all();
    }

    /**
     * 新增或按实体修订号更新声音轨及其音频排期。
     *
     * @param projectId 所属漫剧项目标识
     * @param voiceTrack 声音条目及可选音频编排
     * @return 保存后的实体修订号
     */
    public Mono<Long> saveVoiceTrack(String projectId, ComicDramaDtos.VoiceTrack voiceTrack) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_voice_tracks(id,script_project_id,shot_id,source_block_id,character_id,
                    track_type,content,voice_model,speech_rate,tone,emotion,status,audio_storage_key,audio_duration_ms,
                    timeline_start_ms,trim_start_ms,trim_end_ms)
                VALUES (:id,:projectId,:shotId,:sourceBlockId,:characterId,:trackType,:content,:voiceModel,:speechRate,:tone,:emotion,:status,
                    :audioStorageKey,:audioDurationMs,:timelineStartMs,:trimStartMs,:trimEndMs)
                ON CONFLICT (id) DO UPDATE SET shot_id=EXCLUDED.shot_id,source_block_id=EXCLUDED.source_block_id,
                    character_id=EXCLUDED.character_id,track_type=EXCLUDED.track_type,content=EXCLUDED.content,
                    voice_model=EXCLUDED.voice_model,speech_rate=EXCLUDED.speech_rate,tone=EXCLUDED.tone,
                    emotion=EXCLUDED.emotion,status=EXCLUDED.status,audio_storage_key=EXCLUDED.audio_storage_key,
                    audio_duration_ms=EXCLUDED.audio_duration_ms,timeline_start_ms=EXCLUDED.timeline_start_ms,
                    trim_start_ms=EXCLUDED.trim_start_ms,trim_end_ms=EXCLUDED.trim_end_ms,
                    revision=comic_drama_voice_tracks.revision+1,
                    updated_at=CURRENT_TIMESTAMP
                WHERE comic_drama_voice_tracks.script_project_id=EXCLUDED.script_project_id AND comic_drama_voice_tracks.revision=:revision
                RETURNING revision
                """).bind("id", voiceTrack.id()).bind("projectId", projectId);
        spec = bindNullable(spec, "shotId", voiceTrack.shotId(), String.class);
        spec = bindNullable(spec, "sourceBlockId", voiceTrack.sourceBlockId(), String.class);
        spec = bindNullable(spec, "characterId", voiceTrack.characterId(), String.class);
        spec = bindNullable(spec, "audioStorageKey", voiceTrack.audioStorageKey(), String.class);
        spec = bindNullable(spec, "audioDurationMs", voiceTrack.audioDurationMs(), Long.class);
        spec = bindNullable(spec, "timelineStartMs", voiceTrack.timelineStartMs(), Long.class);
        spec = bindNullable(spec, "trimStartMs", voiceTrack.trimStartMs(), Long.class);
        spec = bindNullable(spec, "trimEndMs", voiceTrack.trimEndMs(), Long.class);
        return spec.bind("trackType", voiceTrack.trackType()).bind("content", text(voiceTrack.content()))
                .bind("voiceModel", text(voiceTrack.voiceModel())).bind("speechRate", voiceTrack.speechRate())
                .bind("tone", text(voiceTrack.tone())).bind("emotion", text(voiceTrack.emotion()))
                .bind("status", voiceTrack.status()).bind("revision", voiceTrack.revision())
                .map((row, metadata) -> value(row, "revision", Long.class, 0L)).one();
    }

    /** 校验声音轨的镜头、人物与正文块均属于同一共享剧本项目。 */
    public Mono<Boolean> validateVoiceTrackReferences(String projectId, ComicDramaDtos.VoiceTrack voiceTrack) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT ((:shotId IS NULL OR EXISTS (
                            SELECT 1 FROM comic_drama_shots WHERE id=:shotId AND script_project_id=:projectId))
                    AND (:characterId IS NULL OR EXISTS (
                            SELECT 1 FROM script_characters WHERE id=:characterId AND project_id=:projectId))
                    AND (:sourceBlockId IS NULL OR EXISTS (
                            SELECT 1 FROM script_blocks b
                            JOIN script_scenes s ON s.id=b.scene_id
                            JOIN script_episodes e ON e.id=s.episode_id
                            WHERE b.id=:sourceBlockId AND e.project_id=:projectId))) AS valid
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "shotId", voiceTrack.shotId(), String.class);
        spec = bindNullable(spec, "characterId", voiceTrack.characterId(), String.class);
        spec = bindNullable(spec, "sourceBlockId", voiceTrack.sourceBlockId(), String.class);
        return spec.map((row, metadata) -> Boolean.TRUE.equals(row.get("valid", Boolean.class))).one();
    }

    /**
     * 查询项目的全部时间轴文字片段。
     *
     * @param projectId 所属漫剧项目标识
     * @return 按轨道及起点排序的文字片段流
     */
    public Flux<ComicDramaDtos.TimelineText> listTimelineTexts(String projectId) {
        return databaseClient.sql("""
                SELECT * FROM comic_drama_timeline_texts
                WHERE script_project_id=:projectId ORDER BY track_number,start_ms,id
                """).bind("projectId", projectId).map((row, metadata) -> mapTimelineText(row)).all();
    }

    /**
     * 按片段修订号保存时间轴文字。
     *
     * @param projectId 所属漫剧项目标识
     * @param timelineText 待保存的文字片段
     * @return 保存后的实体修订号
     */
    public Mono<Long> saveTimelineText(String projectId, ComicDramaDtos.TimelineText timelineText) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_timeline_texts(id,script_project_id,content,start_ms,end_ms,track_number,position_x,position_y,
                    font_size,font_family,color,alignment,background_color,source_shot_id,auto_generated)
                VALUES (:id,:projectId,:content,:startMs,:endMs,:trackNumber,:positionX,:positionY,:fontSize,:fontFamily,:color,:alignment,:backgroundColor,:sourceShotId,:autoGenerated)
                ON CONFLICT (id) DO UPDATE SET content=EXCLUDED.content,start_ms=EXCLUDED.start_ms,end_ms=EXCLUDED.end_ms,
                    track_number=EXCLUDED.track_number,position_x=EXCLUDED.position_x,position_y=EXCLUDED.position_y,font_size=EXCLUDED.font_size,font_family=EXCLUDED.font_family,
                    color=EXCLUDED.color,alignment=EXCLUDED.alignment,background_color=EXCLUDED.background_color,
                    source_shot_id=EXCLUDED.source_shot_id,auto_generated=EXCLUDED.auto_generated,
                    revision=comic_drama_timeline_texts.revision+1,updated_at=CURRENT_TIMESTAMP
                WHERE comic_drama_timeline_texts.script_project_id=EXCLUDED.script_project_id
                    AND comic_drama_timeline_texts.revision=:revision
                RETURNING revision
                """).bind("id", timelineText.id()).bind("projectId", projectId)
                .bind("content", timelineText.content().trim()).bind("startMs", timelineText.startMs())
                .bind("endMs", timelineText.endMs()).bind("trackNumber", timelineText.trackNumber())
                .bind("positionX", timelineText.positionX())
                .bind("positionY", timelineText.positionY()).bind("fontSize", timelineText.fontSize())
                .bind("fontFamily", timelineText.fontFamily())
                .bind("color", timelineText.color()).bind("alignment", timelineText.alignment())
                .bind("autoGenerated", timelineText.autoGenerated())
                .bind("revision", timelineText.revision());
        spec = bindNullable(spec, "backgroundColor", timelineText.backgroundColor(), String.class);
        spec = bindNullable(spec, "sourceShotId", timelineText.sourceShotId(), String.class);
        return spec.map((row, metadata) -> value(row, "revision", Long.class, 0L)).one();
    }

    /**
     * 按来源镜头标识批量删除系统自动生成的时间轴文字片段。
     *
     * @param projectId 所属漫剧项目标识
     * @param shotIds 来源镜头标识集合
     * @return 删除记录数
     */
    public Mono<Long> deleteAutoTimelineTextsByShotIds(String projectId, List<String> shotIds) {
        if (shotIds == null || shotIds.isEmpty()) {
            return Mono.just(0L);
        }
        return databaseClient.sql("""
                DELETE FROM comic_drama_timeline_texts
                WHERE script_project_id=:projectId AND auto_generated=TRUE AND source_shot_id IN (:shotIds)
                """).bind("projectId", projectId).bind("shotIds", shotIds).fetch().rowsUpdated();
    }

    /**
     * 按文字片段标识批量删除时间轴文字片段。
     *
     * @param projectId 所属漫剧项目标识
     * @param ids 待删除文字片段标识集合
     * @return 删除记录数
     */
    public Mono<Long> deleteTimelineTextsByIds(String projectId, List<String> ids) {
        if (ids == null || ids.isEmpty()) {
            return Mono.just(0L);
        }
        return databaseClient.sql("""
                DELETE FROM comic_drama_timeline_texts
                WHERE script_project_id=:projectId AND id IN (:ids)
                """).bind("projectId", projectId).bind("ids", ids).fetch().rowsUpdated();
    }

    /**
     * 批量插入时间轴文字片段（用于自动字幕与花字同步落库）。
     *
     * @param projectId 所属漫剧项目标识
     * @param items 待插入文字片段列表
     * @return 插入记录数
     */
    public Mono<Long> insertTimelineTextBatch(String projectId, List<ComicDramaDtos.TimelineText> items) {
        if (items == null || items.isEmpty()) {
            return Mono.just(0L);
        }
        return Flux.fromIterable(items)
                .concatMap(item -> {
                    DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                            INSERT INTO comic_drama_timeline_texts(id,script_project_id,content,start_ms,end_ms,track_number,
                                position_x,position_y,font_size,font_family,color,alignment,background_color,
                                source_shot_id,auto_generated)
                            VALUES (:id,:projectId,:content,:startMs,:endMs,:trackNumber,:positionX,:positionY,
                                :fontSize,:fontFamily,:color,:alignment,:backgroundColor,:sourceShotId,:autoGenerated)
                            """).bind("id", item.id()).bind("projectId", projectId)
                            .bind("content", item.content().trim()).bind("startMs", item.startMs())
                            .bind("endMs", item.endMs()).bind("trackNumber", item.trackNumber())
                            .bind("positionX", item.positionX()).bind("positionY", item.positionY())
                            .bind("fontSize", item.fontSize()).bind("fontFamily", item.fontFamily())
                            .bind("color", item.color()).bind("alignment", item.alignment())
                            .bind("autoGenerated", item.autoGenerated());
                    spec = bindNullable(spec, "backgroundColor", item.backgroundColor(), String.class);
                    spec = bindNullable(spec, "sourceShotId", item.sourceShotId(), String.class);
                    return spec.fetch().rowsUpdated();
                })
                .reduce(0L, Long::sum);
    }

    /**
     * 删除项目所属的时间轴文字片段。
     *
     * @param projectId 所属漫剧项目标识
     * @param timelineTextId 待删除文字片段标识
     * @return 删除的记录数量
     */
    public Mono<Long> deleteTimelineText(String projectId, String timelineTextId) {
        return databaseClient.sql("""
                DELETE FROM comic_drama_timeline_texts WHERE script_project_id=:projectId AND id=:timelineTextId
                """).bind("projectId", projectId).bind("timelineTextId", timelineTextId).fetch().rowsUpdated();
    }

    /**
     * 判断同一文字轨道是否已有时间重叠的其他片段。
     *
     * @param projectId 所属漫剧项目标识
     * @param timelineText 待保存文字片段
     * @return 是否存在重叠片段
     */
    public Mono<Boolean> hasTimelineTextOverlap(String projectId, ComicDramaDtos.TimelineText timelineText) {
        return databaseClient.sql("""
                SELECT EXISTS (SELECT 1 FROM comic_drama_timeline_texts
                    WHERE script_project_id=:projectId AND track_number=:trackNumber AND id<>:id
                      AND start_ms<:endMs AND end_ms>:startMs) AS present
                """).bind("projectId", projectId).bind("trackNumber", timelineText.trackNumber())
                .bind("id", timelineText.id()).bind("startMs", timelineText.startMs())
                .bind("endMs", timelineText.endMs())
                .map((row, metadata) -> Boolean.TRUE.equals(row.get("present", Boolean.class))).one();
    }

    /**
     * 增加项目文字轨道数量。
     *
     * @param projectId 所属漫剧项目标识
     * @param count 新轨道数量
     * @return 更新完成信号
     */
    public Mono<Void> setTextTrackCount(String projectId, int count) {
        return databaseClient.sql("""
                UPDATE comic_drama_projects SET text_track_count=:count WHERE script_project_id=:projectId
                """).bind("count", count).bind("projectId", projectId).fetch().rowsUpdated().then();
    }

    /**
     * 删除指定新增文字轨道，并将更高编号的轨道顺序前移。
     *
     * @param projectId 所属漫剧项目标识
     * @param trackNumber 待删除轨道编号
     * @return 删除完成信号
     */
    public Mono<Void> deleteTextTrack(String projectId, int trackNumber) {
        return databaseClient.sql("""
                DELETE FROM comic_drama_timeline_texts
                WHERE script_project_id=:projectId AND track_number=:trackNumber
                """).bind("projectId", projectId).bind("trackNumber", trackNumber).fetch().rowsUpdated()
                .then(databaseClient.sql("""
                        UPDATE comic_drama_timeline_texts SET track_number=track_number-1, revision=revision+1,
                            updated_at=CURRENT_TIMESTAMP
                        WHERE script_project_id=:projectId AND track_number>:trackNumber
                        """).bind("projectId", projectId).bind("trackNumber", trackNumber).fetch().rowsUpdated())
                .then(databaseClient.sql("""
                        UPDATE comic_drama_projects SET text_track_count=text_track_count-1
                        WHERE script_project_id=:projectId
                        """).bind("projectId", projectId).fetch().rowsUpdated()).then();
    }

    /** 校验镜头的来源分集与场次属于当前共享剧本。 */
    public Mono<Boolean> validateShotSourceReferences(String projectId, ComicDramaDtos.Shot shot) {
        return validateShotSourceReferences(projectId, shot.sourceEpisodeId(), shot.sourceSceneId());
    }

    /** 校验给定来源分集与场次标识属于当前共享剧本。 */
    public Mono<Boolean> validateShotSourceReferences(String projectId, String episodeId, String sceneId) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT ((:episodeId IS NULL OR EXISTS (
                            SELECT 1 FROM script_episodes WHERE id=:episodeId AND project_id=:projectId))
                    AND (:sceneId IS NULL OR EXISTS (
                            SELECT 1 FROM script_scenes s JOIN script_episodes e ON e.id=s.episode_id
                            WHERE s.id=:sceneId AND e.project_id=:projectId
                              AND (:episodeId IS NULL OR s.episode_id=:episodeId)))) AS valid
                """).bind("projectId", projectId);
        spec = bindNullable(spec, "episodeId", episodeId, String.class);
        spec = bindNullable(spec, "sceneId", sceneId, String.class);
        return spec.map((row, metadata) -> Boolean.TRUE.equals(row.get("valid", Boolean.class))).one();
    }

    /** 根据当前生产数据重新计算漫剧项目生产状态。 */
    public Mono<Void> refreshProjectProductionStatus(String projectId) {
        return refreshShotProductionStatus(projectId, null).then(databaseClient.sql("""
                UPDATE comic_drama_projects c SET production_status=CASE
                    WHEN c.production_status='paused' THEN 'paused'
                    WHEN EXISTS (SELECT 1 FROM comic_drama_shots sh WHERE sh.script_project_id=c.script_project_id)
                      AND NOT EXISTS (SELECT 1 FROM comic_drama_shots sh WHERE sh.script_project_id=c.script_project_id
                          AND NOT EXISTS (SELECT 1 FROM comic_drama_media_results m
                              WHERE m.script_project_id=c.script_project_id AND m.target_type='shot'
                                AND m.target_id=sh.id AND m.status='completed' AND m.adopted=TRUE))
                      AND NOT EXISTS (SELECT 1 FROM comic_drama_change_impacts i
                          WHERE i.script_project_id=c.script_project_id AND i.status='pending') THEN 'completed'
                    WHEN EXISTS (SELECT 1 FROM comic_drama_assets a WHERE a.script_project_id=c.script_project_id)
                      OR EXISTS (SELECT 1 FROM comic_drama_shots sh WHERE sh.script_project_id=c.script_project_id)
                      OR EXISTS (SELECT 1 FROM comic_drama_media_results m WHERE m.script_project_id=c.script_project_id)
                        THEN 'producing'
                    ELSE 'preparing' END,
                    updated_at=CURRENT_TIMESTAMP
                WHERE c.script_project_id=:projectId
                """).bind("projectId", projectId).fetch().rowsUpdated().then());
    }

    /** 查询批量任务。 */
    public Flux<ComicDramaDtos.BatchTask> listBatchTasks(String projectId) {
        return databaseClient.sql("SELECT * FROM comic_drama_batch_tasks WHERE script_project_id=:projectId ORDER BY created_at DESC,id")
                .bind("projectId", projectId).map((row, metadata) -> mapBatchTask(row)).all();
    }

    /** 保存已由用户确认的批量任务计划。 */
    public Mono<Void> createBatchTask(Long userId, String projectId, ComicDramaDtos.BatchTask task) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_batch_tasks(id,script_project_id,user_id,batch_type,scope_type,scope_data,
                    model_settings,estimated_credits,total_count,queued_count,status,confirmed_at)
                VALUES (:id,:projectId,:userId,:batchType,:scopeType,CAST(:scope AS jsonb),CAST(:settings AS jsonb),
                    :credits,:totalCount,:queuedCount,:status,:confirmedAt)
                """).bind("id", task.id()).bind("projectId", projectId).bind("userId", userId)
                .bind("batchType", task.batchType()).bind("scopeType", task.scopeType()).bind("scope", json(task.scope()))
                .bind("settings", json(task.modelSettings())).bind("credits", task.estimatedCredits())
                .bind("totalCount", task.totalCount()).bind("queuedCount", task.queuedCount()).bind("status", task.status());
        spec = bindNullable(spec, "confirmedAt", task.confirmedAt(), OffsetDateTime.class);
        return spec.fetch().rowsUpdated().then();
    }

    /** 更新批量任务的可见子任务进度。 */
    public Mono<Void> updateBatchTaskProgress(String projectId, String taskId, int queuedCount,
                                               int failedCount, String status) {
        return databaseClient.sql("""
                UPDATE comic_drama_batch_tasks
                SET queued_count=:queuedCount,failed_count=:failedCount,status=:status,updated_at=CURRENT_TIMESTAMP
                WHERE script_project_id=:projectId AND id=:taskId
                """).bind("projectId", projectId).bind("taskId", taskId).bind("queuedCount", queuedCount)
                .bind("failedCount", failedCount).bind("status", status).fetch().rowsUpdated().then();
    }

    /** 根据批量任务引用的媒体记录重新计算进度与状态。 */
    public Mono<Void> refreshBatchTaskProgress(String projectId) {
        return databaseClient.sql("""
                WITH progress AS (
                    SELECT b.id,
                        COUNT(*) FILTER (WHERE m.status='queued')::INTEGER queued_count,
                        COUNT(*) FILTER (WHERE m.status='processing')::INTEGER processing_count,
                        COUNT(*) FILTER (WHERE m.status='completed')::INTEGER completed_count,
                        COUNT(*) FILTER (WHERE m.status='failed')::INTEGER failed_count,
                        COUNT(*) FILTER (WHERE m.status='needsUpdate')::INTEGER needs_update_count
                    FROM comic_drama_batch_tasks b
                    CROSS JOIN LATERAL jsonb_array_elements_text(
                        COALESCE(b.model_settings->'mediaResultIds','[]'::jsonb)) AS media_item(media_id)
                    LEFT JOIN comic_drama_media_results m ON m.id=media_item.media_id
                    WHERE b.script_project_id=:projectId
                    GROUP BY b.id
                )
                UPDATE comic_drama_batch_tasks b SET queued_count=p.queued_count,
                    processing_count=p.processing_count,completed_count=p.completed_count,
                    failed_count=p.failed_count,needs_update_count=p.needs_update_count,
                    status=CASE
                        WHEN p.completed_count=b.total_count THEN 'completed'
                        WHEN p.failed_count=b.total_count THEN 'failed'
                        WHEN p.failed_count>0 AND p.queued_count+p.processing_count+p.completed_count>0 THEN 'partialFailed'
                        WHEN p.processing_count>0 THEN 'processing'
                        ELSE 'queued' END,
                    updated_at=CURRENT_TIMESTAMP
                FROM progress p WHERE b.id=p.id
                """).bind("projectId", projectId).fetch().rowsUpdated().then();
    }

    /** 查询画布绑定。 */
    public Flux<ComicDramaDtos.CanvasBinding> listCanvasBindings(String projectId) {
        return databaseClient.sql("SELECT * FROM comic_drama_canvas_bindings WHERE script_project_id=:projectId ORDER BY created_at,id")
                .bind("projectId", projectId).map((row, metadata) -> mapCanvasBinding(row)).all();
    }

    /** 创建或更新画布节点绑定。 */
    public Mono<ComicDramaDtos.CanvasBinding> bindCanvas(String projectId, ComicDramaDtos.CanvasBinding binding) {
        return databaseClient.sql("""
                INSERT INTO comic_drama_canvas_bindings(id,script_project_id,target_type,target_id,canvas_id,node_id,binding_data)
                VALUES (:id,:projectId,:targetType,:targetId,:canvasId,:nodeId,CAST(:data AS jsonb))
                ON CONFLICT (script_project_id,canvas_id,node_id) DO UPDATE SET target_type=EXCLUDED.target_type,
                    target_id=EXCLUDED.target_id,binding_data=EXCLUDED.binding_data,updated_at=CURRENT_TIMESTAMP
                RETURNING *
                """).bind("id", binding.id()).bind("projectId", projectId).bind("targetType", binding.entityType())
                .bind("targetId", binding.entityId()).bind("canvasId", binding.canvasProjectId()).bind("nodeId", binding.nodeId())
                .bind("data", json(binding.bindingData())).map((row, metadata) -> mapCanvasBinding(row)).one();
    }

    /** 校验待绑定的结构化实体属于当前漫剧项目。 */
    public Mono<Boolean> existsProjectEntity(String projectId, String entityType, String entityId) {
        String sql = switch (entityType) {
            case "project" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_projects WHERE script_project_id=:projectId AND script_project_id=:entityId) AS present";
            case "asset" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_assets WHERE script_project_id=:projectId AND id=:entityId) AS present";
            case "assetVersion" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_asset_versions v JOIN comic_drama_assets a ON a.id=v.asset_id WHERE a.script_project_id=:projectId AND v.id=:entityId) AS present";
            case "shot" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_shots WHERE script_project_id=:projectId AND id=:entityId) AS present";
            case "promptVersion" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_prompt_versions WHERE script_project_id=:projectId AND id=:entityId) AS present";
            case "media" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_media_results WHERE script_project_id=:projectId AND id=:entityId) AS present";
            case "voiceTrack" -> "SELECT EXISTS (SELECT 1 FROM comic_drama_voice_tracks WHERE script_project_id=:projectId AND id=:entityId) AS present";
            case "character" -> "SELECT EXISTS (SELECT 1 FROM script_characters WHERE project_id=:projectId AND id=:entityId) AS present";
            case "episode" -> "SELECT EXISTS (SELECT 1 FROM script_episodes WHERE project_id=:projectId AND id=:entityId) AS present";
            case "scene" -> "SELECT EXISTS (SELECT 1 FROM script_scenes s JOIN script_episodes e ON e.id=s.episode_id WHERE e.project_id=:projectId AND s.id=:entityId) AS present";
            case "scriptBlock" -> "SELECT EXISTS (SELECT 1 FROM script_blocks b JOIN script_scenes s ON s.id=b.scene_id JOIN script_episodes e ON e.id=s.episode_id WHERE e.project_id=:projectId AND b.id=:entityId) AS present";
            default -> null;
        };
        if (sql == null) {
            return Mono.just(false);
        }
        return databaseClient.sql(sql).bind("projectId", projectId).bind("entityId", entityId)
                .map((row, metadata) -> Boolean.TRUE.equals(row.get("present", Boolean.class))).one();
    }

    /** 映射视觉资产记录。 */
    private ComicDramaDtos.Asset mapAsset(Row row) {
        return new ComicDramaDtos.Asset(row.get("id", String.class), row.get("asset_type", String.class),
                row.get("source_entity_id", String.class), row.get("name", String.class), row.get("description", String.class),
                object(row, "voice_preference"), row.get("usage_status", String.class), value(row, "revision", Long.class, 0L),
                row.get("created_at", OffsetDateTime.class), row.get("updated_at", OffsetDateTime.class));
    }

    /** 映射视觉资产版本记录。 */
    private ComicDramaDtos.AssetVersion mapAssetVersion(Row row) {
        JSONArray media = array(row, "reference_media");
        return new ComicDramaDtos.AssetVersion(row.get("id", String.class), row.get("asset_id", String.class),
                row.get("version_name", String.class), row.get("variant_type", String.class),
                row.get("appearance_description", String.class), media.toJavaList(JSONObject.class), object(row, "attributes"),
                row.get("status", String.class), value(row, "revision", Long.class, 0L),
                row.get("created_at", OffsetDateTime.class), row.get("updated_at", OffsetDateTime.class));
    }

    /** 映射镜头草稿记录。 */
    private ComicDramaDtos.ShotDraft mapShotDraft(Row row) {
        return new ComicDramaDtos.ShotDraft(row.get("id", String.class), row.get("script_project_id", String.class),
                row.get("scope_type", String.class), row.get("scope_id", String.class),
                value(row, "base_project_revision", Long.class, 0L),
                value(row, "base_script_revision", Long.class, 0L),
                text(row.get("base_scope_digest", String.class)),
                row.get("instruction", String.class),
                row.get("model", String.class), object(row, "draft_data"), value(row, "charged_credits", BigDecimal.class, BigDecimal.ZERO),
                row.get("status", String.class), row.get("created_at", OffsetDateTime.class),
                row.get("confirmed_at", OffsetDateTime.class));
    }

    /** 映射正式镜头记录。 */
    private ComicDramaDtos.Shot mapShot(Row row) {
        return new ComicDramaDtos.Shot(row.get("id", String.class), row.get("source_episode_id", String.class),
                row.get("source_scene_id", String.class), row.get("source_script_excerpt", String.class),
                value(row, "shot_number", Integer.class, 1), value(row, "sort_order", Integer.class, 0),
                value(row, "duration_seconds", BigDecimal.class, BigDecimal.ZERO), row.get("shot_size", String.class),
                row.get("composition", String.class), row.get("visual_description", String.class),
                row.get("action_description", String.class), row.get("camera_movement", String.class),
                row.get("lighting_atmosphere", String.class), row.get("dialogue_voiceover", String.class),
                row.get("sound_description", String.class), row.get("style_override", String.class),
                Boolean.TRUE.equals(value(row, "include_subtitles", Boolean.class, Boolean.FALSE)),
                row.get("production_status", String.class), array(row, "asset_version_ids").toJavaList(String.class),
                value(row, "revision", Long.class, 0L), row.get("created_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class), text(row.get("screen_text_callout", String.class)));
    }

    /** 映射提示词版本记录。 */
    private ComicDramaDtos.PromptVersion mapPrompt(Row row) {
        return new ComicDramaDtos.PromptVersion(row.get("id", String.class), row.get("shot_id", String.class),
                value(row, "version_number", Integer.class, 1), row.get("source_type", String.class),
                row.get("prompt_text", String.class), object(row, "source_snapshot"), row.get("model", String.class),
                value(row, "charged_credits", BigDecimal.class, BigDecimal.ZERO), row.get("status", String.class),
                row.get("created_at", OffsetDateTime.class));
    }

    /** 映射媒体结果记录。 */
    private ComicDramaDtos.MediaResult mapMedia(Row row) {
        return new ComicDramaDtos.MediaResult(row.get("id", String.class), row.get("target_type", String.class),
                row.get("target_id", String.class), row.get("media_type", String.class), row.get("task_id", String.class),
                object(row, "input_snapshot"), object(row, "result_data"), row.get("status", String.class),
                Boolean.TRUE.equals(row.get("adopted", Boolean.class)), row.get("failure_reason", String.class),
                row.get("created_at", OffsetDateTime.class), row.get("updated_at", OffsetDateTime.class));
    }

    /** 映射变化影响记录。 */
    private ComicDramaDtos.ChangeImpact mapImpact(Row row) {
        return new ComicDramaDtos.ChangeImpact(row.get("id", String.class), row.get("source_type", String.class),
                row.get("source_id", String.class), row.get("target_type", String.class), row.get("target_id", String.class),
                row.get("change_summary", String.class), object(row, "impact_snapshot"), row.get("status", String.class),
                row.get("created_at", OffsetDateTime.class), row.get("resolved_at", OffsetDateTime.class));
    }

    /** 映射声音轨记录。 */
    private ComicDramaDtos.VoiceTrack mapVoiceTrack(Row row) {
        return new ComicDramaDtos.VoiceTrack(row.get("id", String.class), row.get("shot_id", String.class),
                row.get("source_block_id", String.class), row.get("character_id", String.class), row.get("track_type", String.class),
                row.get("content", String.class), row.get("voice_model", String.class),
                value(row, "speech_rate", BigDecimal.class, BigDecimal.ONE), row.get("tone", String.class),
                row.get("emotion", String.class), row.get("status", String.class), value(row, "revision", Long.class, 0L),
                row.get("audio_storage_key", String.class), row.get("audio_duration_ms", Long.class),
                row.get("timeline_start_ms", Long.class), row.get("trim_start_ms", Long.class), row.get("trim_end_ms", Long.class),
                row.get("created_at", OffsetDateTime.class), row.get("updated_at", OffsetDateTime.class));
    }

    /**
     * 将数据库行映射为时间轴文字片段。
     *
     * @param row 文字片段数据库行
     * @return 时间轴文字片段
     */
    private ComicDramaDtos.TimelineText mapTimelineText(Row row) {
        return new ComicDramaDtos.TimelineText(row.get("id", String.class), row.get("content", String.class),
                value(row, "start_ms", Long.class, 0L), value(row, "end_ms", Long.class, 0L),
                value(row, "track_number", Integer.class, 0),
                row.get("position_x", BigDecimal.class), row.get("position_y", BigDecimal.class),
                value(row, "font_size", Integer.class, 36), row.get("font_family", String.class), row.get("color", String.class),
                row.get("alignment", String.class), row.get("background_color", String.class),
                value(row, "revision", Long.class, 0L), row.get("created_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class), row.get("source_shot_id", String.class),
                Boolean.TRUE.equals(value(row, "auto_generated", Boolean.class, Boolean.FALSE)));
    }

    /** 映射批量任务记录。 */
    private ComicDramaDtos.BatchTask mapBatchTask(Row row) {
        return new ComicDramaDtos.BatchTask(row.get("id", String.class), row.get("batch_type", String.class),
                row.get("scope_type", String.class), object(row, "scope_data"), object(row, "model_settings"),
                value(row, "estimated_credits", BigDecimal.class, BigDecimal.ZERO), value(row, "total_count", Integer.class, 0),
                value(row, "queued_count", Integer.class, 0), value(row, "processing_count", Integer.class, 0),
                value(row, "completed_count", Integer.class, 0), value(row, "failed_count", Integer.class, 0),
                value(row, "needs_update_count", Integer.class, 0), row.get("status", String.class),
                row.get("confirmed_at", OffsetDateTime.class), row.get("created_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class));
    }

    /** 映射画布绑定记录。 */
    private ComicDramaDtos.CanvasBinding mapCanvasBinding(Row row) {
        return new ComicDramaDtos.CanvasBinding(row.get("id", String.class), row.get("target_type", String.class),
                row.get("target_id", String.class), row.get("canvas_id", String.class), row.get("node_id", String.class),
                object(row, "binding_data"), row.get("created_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class));
    }

    /**
     * 查询漫剧项目绑定的AI制片助手会话标识。
     *
     * @param userId 当前用户ID
     * @param projectId 项目ID
     * @return 会话标识，未绑定时为空
     */
    public Mono<String> getAgentSessionId(Long userId, String projectId) {
        return databaseClient.sql("""
                SELECT agent_session_id FROM comic_drama_projects
                WHERE script_project_id=:projectId AND user_id=:userId
                """).bind("projectId", projectId).bind("userId", userId)
                .map((row, metadata) -> text(row.get("agent_session_id", String.class))).one()
                .filter(StringUtils::hasText);
    }

    /**
     * 更新漫剧项目绑定的AI制片助手会话标识。
     *
     * @param userId 当前用户ID
     * @param projectId 项目ID
     * @param sessionId 会话标识，允许为空表示重置会话
     * @return 受影响行数
     */
    public Mono<Long> updateAgentSessionId(Long userId, String projectId, String sessionId) {
        return bindNullable(databaseClient.sql("""
                UPDATE comic_drama_projects SET agent_session_id=:sessionId, updated_at=NOW()
                WHERE script_project_id=:projectId AND user_id=:userId
                """).bind("projectId", projectId).bind("userId", userId), "sessionId", sessionId, String.class)
                .fetch().rowsUpdated();
    }

    /**
     * 插入或更新单集一键出集流水线状态。
     *
     * @param userId 发起用户ID
     * @param pipeline 流水线记录
     * @return 受影响行数
     */
    public Mono<Long> saveEpisodePipeline(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO comic_drama_episode_pipelines(
                    id, script_project_id, user_id, episode_id, execution_mode, current_step, status,
                    config_json, progress_json, error_message, created_at, updated_at)
                VALUES (
                    :id, :projectId, :userId, :episodeId, :executionMode, :currentStep, :status,
                    CAST(:configJson AS jsonb), CAST(:progressJson AS jsonb), :errorMessage, NOW(), NOW())
                ON CONFLICT (id) DO UPDATE SET
                    execution_mode=EXCLUDED.execution_mode,
                    current_step=EXCLUDED.current_step,
                    status=EXCLUDED.status,
                    config_json=EXCLUDED.config_json,
                    progress_json=EXCLUDED.progress_json,
                    error_message=EXCLUDED.error_message,
                    updated_at=NOW()
                """).bind("id", pipeline.id())
                .bind("projectId", pipeline.projectId())
                .bind("userId", userId)
                .bind("executionMode", text(pipeline.executionMode()))
                .bind("currentStep", text(pipeline.currentStep()))
                .bind("status", text(pipeline.status()))
                .bind("configJson", json(pipeline.config()))
                .bind("progressJson", json(pipeline.progress()))
                .bind("errorMessage", text(pipeline.errorMessage()));
        spec = bindNullable(spec, "episodeId", pipeline.episodeId(), String.class);
        return spec.fetch().rowsUpdated();
    }

    /**
     * 仅在流水线仍处于 running 状态时原子更新阶段、状态、进度与错误信息，防止与取消操作并发覆写。
     *
     * @param userId 发起用户ID
     * @param pipeline 流水线记录
     * @return 受影响行数（0 表示已被取消或已不存在）
     */
    public Mono<Long> updateRunningEpisodePipeline(Long userId, ComicDramaDtos.EpisodePipeline pipeline) {
        return databaseClient.sql("""
                UPDATE comic_drama_episode_pipelines
                SET current_step=:currentStep,
                    status=:status,
                    progress_json=CAST(:progressJson AS jsonb),
                    error_message=:errorMessage,
                    updated_at=NOW()
                WHERE id=:id AND script_project_id=:projectId AND user_id=:userId AND status='running'
                """)
                .bind("id", pipeline.id())
                .bind("projectId", pipeline.projectId())
                .bind("userId", userId)
                .bind("currentStep", text(pipeline.currentStep()))
                .bind("status", text(pipeline.status()))
                .bind("progressJson", json(pipeline.progress()))
                .bind("errorMessage", text(pipeline.errorMessage()))
                .fetch()
                .rowsUpdated();
    }

    /**
     * 按主键查询单集一键出集流水线记录。
     *
     * @param userId 用户ID
     * @param projectId 项目ID
     * @param pipelineId 流水线ID
     * @return 流水线记录
     */
    public Mono<ComicDramaDtos.EpisodePipeline> getEpisodePipeline(Long userId, String projectId, String pipelineId) {
        return databaseClient.sql("""
                SELECT * FROM comic_drama_episode_pipelines
                WHERE id=:pipelineId AND script_project_id=:projectId AND user_id=:userId
                """).bind("pipelineId", pipelineId).bind("projectId", projectId).bind("userId", userId)
                .map((row, metadata) -> mapEpisodePipeline(row)).one();
    }

    /**
     * 查询项目或指定分集最近一次一键出集流水线记录。
     *
     * @param userId 用户ID
     * @param projectId 项目ID
     * @param episodeId 分集ID，可为空
     * @return 最近一次流水线记录
     */
    public Mono<ComicDramaDtos.EpisodePipeline> getLatestEpisodePipeline(Long userId, String projectId, String episodeId) {
        String sql = StringUtils.hasText(episodeId)
                ? """
                  SELECT * FROM comic_drama_episode_pipelines
                  WHERE script_project_id=:projectId AND user_id=:userId AND episode_id=:episodeId
                  ORDER BY updated_at DESC, created_at DESC LIMIT 1
                  """
                : """
                  SELECT * FROM comic_drama_episode_pipelines
                  WHERE script_project_id=:projectId AND user_id=:userId
                  ORDER BY updated_at DESC, created_at DESC LIMIT 1
                  """;
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql)
                .bind("projectId", projectId).bind("userId", userId);
        if (StringUtils.hasText(episodeId)) {
            spec = spec.bind("episodeId", episodeId.trim());
        }
        return spec.map((row, metadata) -> mapEpisodePipeline(row)).one();
    }

    /**
     * 查询项目最近的一键出集流水线记录列表（按创建时间倒序），用于制片助手对话历史状态还原。
     *
     * @param userId 用户ID
     * @param projectId 项目ID
     * @param limit 返回上限
     * @return 流水线记录流
     */
    public Flux<ComicDramaDtos.EpisodePipeline> listEpisodePipelines(Long userId, String projectId, int limit) {
        int safeLimit = Math.max(1, Math.min(limit, 100));
        return databaseClient.sql("""
                SELECT * FROM comic_drama_episode_pipelines
                WHERE script_project_id=:projectId AND user_id=:userId
                ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT :limit
                """)
                .bind("projectId", projectId)
                .bind("userId", userId)
                .bind("limit", safeLimit)
                .map((row, metadata) -> mapEpisodePipeline(row))
                .all();
    }

    /** 映射单集流水线记录。 */
    private ComicDramaDtos.EpisodePipeline mapEpisodePipeline(Row row) {
        return new ComicDramaDtos.EpisodePipeline(
                row.get("id", String.class),
                row.get("script_project_id", String.class),
                row.get("episode_id", String.class),
                row.get("execution_mode", String.class),
                row.get("current_step", String.class),
                row.get("status", String.class),
                object(row, "config_json"),
                object(row, "progress_json"),
                text(row.get("error_message", String.class)),
                row.get("created_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class));
    }

    /** 将可空参数安全绑定到数据库语句。 */
    private <T> DatabaseClient.GenericExecuteSpec bindNullable(DatabaseClient.GenericExecuteSpec spec, String name,
                                                                T value, Class<T> type) {
        return value == null || value instanceof String string && string.isBlank()
                ? spec.bindNull(name, type) : spec.bind(name, value);
    }

    /** 读取行字段并提供非空默认值。 */
    private <T> T value(Row row, String column, Class<T> type, T defaultValue) {
        T result = row.get(column, type);
        return result == null ? defaultValue : result;
    }

    /** 读取JSON对象字段。 */
    private JSONObject object(Row row, String column) {
        JSONObject value = JSON.parseObject(RowMappers.jsonText(row, column));
        return value == null ? new JSONObject() : value;
    }

    /** 读取JSON数组字段。 */
    private JSONArray array(Row row, String column) {
        JSONArray value = JSON.parseArray(RowMappers.jsonText(row, column));
        return value == null ? new JSONArray() : value;
    }

    /** 序列化JSON对象并保证数据库收到对象。 */
    private String json(JSONObject value) {
        return value == null ? "{}" : value.toJSONString();
    }

    /** 标准化可选文本。 */
    private String text(String value) {
        return value == null ? "" : value.trim();
    }
}
