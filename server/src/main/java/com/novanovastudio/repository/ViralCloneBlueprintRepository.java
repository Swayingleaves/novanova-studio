package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.dto.ViralCloneBlueprintDtos.BlueprintSpec;
import io.r2dbc.spi.Row;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻蓝图（viral_clone_blueprints）与批量变体批次（viral_clone_batches）仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 18:22:00
 */
@Repository
@RequiredArgsConstructor
public class ViralCloneBlueprintRepository {

    private static final DateTimeFormatter TIME_FORMATTER = DateTimeFormatter.ISO_OFFSET_DATE_TIME;

    private final DatabaseClient database;

    /** 蓝图持久化行记录。 */
    public record BlueprintRow(
            UUID id,
            long teamId,
            long userId,
            long version,
            String scope,
            String title,
            String category,
            String toolKey,
            String coverStorageKey,
            String sourceVideoKey,
            int durationMs,
            int shotCount,
            BlueprintSpec spec,
            int useCount,
            String status,
            String createdAt,
            String updatedAt
    ) {}

    /** 批次持久化行记录。 */
    public record BatchRow(
            UUID id,
            long teamId,
            long userId,
            UUID requestId,
            UUID blueprintId,
            String blueprintTitle,
            String title,
            int totalCount,
            String status,
            String createdAt,
            String updatedAt
    ) {}

    /**
     * 插入新爆款蓝图记录。
     *
     * @param row BlueprintRow 待写入蓝图
     * @return Mono<Long> 写入行数
     */
    public Mono<Long> insertBlueprint(BlueprintRow row) {
        var spec = database.sql("""
                INSERT INTO viral_clone_blueprints(
                    id, team_id, user_id, scope, title, category, tool_key,
                    cover_storage_key, source_video_key, duration_ms, shot_count,
                    blueprint_spec, use_count, status
                ) VALUES (
                    :id, :teamId, :userId, :scope, :title, :category, :toolKey,
                    :coverKey, :sourceVideoKey, :durationMs, :shotCount,
                    CAST(:spec AS jsonb), 0, 'active'
                )
                """)
                .bind("id", row.id())
                .bind("teamId", row.teamId())
                .bind("userId", row.userId())
                .bind("scope", row.scope())
                .bind("title", row.title())
                .bind("category", row.category() == null ? "" : row.category())
                .bind("toolKey", row.toolKey())
                .bind("sourceVideoKey", row.sourceVideoKey())
                .bind("durationMs", row.durationMs())
                .bind("shotCount", row.shotCount())
                .bind("spec", JSON.toJSONString(row.spec()));
        spec = row.coverStorageKey() == null
                ? spec.bindNull("coverKey", String.class)
                : spec.bind("coverKey", row.coverStorageKey());
        return spec.fetch().rowsUpdated();
    }

    /**
     * 按主键读取未删除蓝图。
     *
     * @param id UUID 蓝图标识
     * @return Mono<BlueprintRow> 蓝图记录
     */
    public Mono<BlueprintRow> findBlueprint(UUID id) {
        return database.sql("""
                SELECT id, team_id, user_id, version, scope, title, category, tool_key,
                       cover_storage_key, source_video_key, duration_ms, shot_count,
                       blueprint_spec::text AS blueprint_spec, use_count, status,
                       created_at, updated_at
                FROM viral_clone_blueprints
                WHERE id = :id AND status <> 'deleted'
                """)
                .bind("id", id)
                .map((row, metadata) -> mapBlueprint(row))
                .one();
    }

    /**
     * 查询当前用户可访问的蓝图列表（personal 仅本人、team 本团队、official 全站有效）。
     *
     * @param teamId      long 当前团队标识
     * @param userId      long 当前用户标识
     * @param scopeFilter String 范围筛选（空串查全部 / personal / team / official）
     * @param category    String 分类筛选（空串不限）
     * @return Flux<BlueprintRow> 蓝图列表
     */
    public Flux<BlueprintRow> listAccessibleBlueprints(long teamId, long userId, String scopeFilter, String category) {
        return database.sql("""
                SELECT id, team_id, user_id, version, scope, title, category, tool_key,
                       cover_storage_key, source_video_key, duration_ms, shot_count,
                       blueprint_spec::text AS blueprint_spec, use_count, status,
                       created_at, updated_at
                FROM viral_clone_blueprints
                WHERE status = 'active'
                  AND (
                      (scope = 'official')
                      OR (scope = 'team' AND team_id = :teamId)
                      OR (scope = 'personal' AND team_id = :teamId AND user_id = :userId)
                  )
                  AND (:scopeFilter = '' OR scope = :scopeFilter)
                  AND (:category = '' OR category = :category)
                ORDER BY use_count DESC, updated_at DESC
                LIMIT 100
                """)
                .bind("teamId", teamId)
                .bind("userId", userId)
                .bind("scopeFilter", scopeFilter == null ? "" : scopeFilter)
                .bind("category", category == null ? "" : category)
                .map((row, metadata) -> mapBlueprint(row))
                .all();
    }

    /**
     * 软删除指定蓝图（不破坏已派生任务与批次外键）。
     *
     * @param id      UUID 蓝图标识
     * @param teamId  long 当前团队标识
     * @param userId  long 当前用户标识
     * @param isAdmin boolean 是否平台管理员
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> softDeleteBlueprint(UUID id, long teamId, long userId, boolean isAdmin) {
        String sql = isAdmin ? """
                UPDATE viral_clone_blueprints
                SET status = 'deleted', updated_at = now()
                WHERE id = :id AND status <> 'deleted'
                """ : """
                UPDATE viral_clone_blueprints
                SET status = 'deleted', updated_at = now()
                WHERE id = :id AND team_id = :teamId AND user_id = :userId AND status <> 'deleted'
                """;
        var spec = database.sql(sql).bind("id", id);
        if (!isAdmin) {
            spec = spec.bind("teamId", teamId).bind("userId", userId);
        }
        return spec.fetch().rowsUpdated();
    }

    /**
     * 递增蓝图累计套用次数。
     *
     * @param id UUID 蓝图标识
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> incrementUseCount(UUID id) {
        return database.sql("""
                UPDATE viral_clone_blueprints
                SET use_count = use_count + 1, updated_at = now()
                WHERE id = :id
                """)
                .bind("id", id)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 按幂等标识查询已有批次标识。
     *
     * @param teamId    long 团队标识
     * @param userId    long 用户标识
     * @param requestId UUID 幂等标识
     * @return Mono<UUID> 已有批次标识
     */
    public Mono<UUID> findExistingBatchId(long teamId, long userId, UUID requestId) {
        return database.sql("""
                SELECT id FROM viral_clone_batches
                WHERE team_id = :teamId AND user_id = :userId AND request_id = :requestId
                """)
                .bind("teamId", teamId)
                .bind("userId", userId)
                .bind("requestId", requestId)
                .map((row, metadata) -> row.get("id", UUID.class))
                .one();
    }

    /**
     * 插入新批量变体批次记录。
     *
     * @param row BatchRow 待写入批次
     * @return Mono<Long> 写入行数
     */
    public Mono<Long> insertBatch(BatchRow row) {
        return database.sql("""
                INSERT INTO viral_clone_batches(
                    id, team_id, user_id, request_id, blueprint_id, title, total_count, status
                ) VALUES (
                    :id, :teamId, :userId, :requestId, :blueprintId, :title, :totalCount, :status
                )
                """)
                .bind("id", row.id())
                .bind("teamId", row.teamId())
                .bind("userId", row.userId())
                .bind("requestId", row.requestId())
                .bind("blueprintId", row.blueprintId())
                .bind("title", row.title())
                .bind("totalCount", row.totalCount())
                .bind("status", row.status())
                .fetch()
                .rowsUpdated();
    }

    /**
     * 读取当前用户所属的单个批次。
     *
     * @param teamId  long 团队标识
     * @param userId  long 用户标识
     * @param batchId UUID 批次标识
     * @return Mono<BatchRow> 批次记录
     */
    public Mono<BatchRow> findOwnedBatch(long teamId, long userId, UUID batchId) {
        return database.sql("""
                SELECT b.id, b.team_id, b.user_id, b.request_id, b.blueprint_id,
                       COALESCE(bp.title, '') AS blueprint_title,
                       b.title, b.total_count, b.status, b.created_at, b.updated_at
                FROM viral_clone_batches b
                LEFT JOIN viral_clone_blueprints bp ON bp.id = b.blueprint_id
                WHERE b.id = :id AND b.team_id = :teamId AND b.user_id = :userId
                """)
                .bind("id", batchId)
                .bind("teamId", teamId)
                .bind("userId", userId)
                .map((row, metadata) -> mapBatch(row))
                .one();
    }

    /**
     * 列出当前用户的近期批量变体批次。
     *
     * @param teamId long 团队标识
     * @param userId long 用户标识
     * @return Flux<BatchRow> 批次列表
     */
    public Flux<BatchRow> listOwnedBatches(long teamId, long userId) {
        return database.sql("""
                SELECT b.id, b.team_id, b.user_id, b.request_id, b.blueprint_id,
                       COALESCE(bp.title, '') AS blueprint_title,
                       b.title, b.total_count, b.status, b.created_at, b.updated_at
                FROM viral_clone_batches b
                LEFT JOIN viral_clone_blueprints bp ON bp.id = b.blueprint_id
                WHERE b.team_id = :teamId AND b.user_id = :userId
                ORDER BY b.created_at DESC
                LIMIT 30
                """)
                .bind("teamId", teamId)
                .bind("userId", userId)
                .map((row, metadata) -> mapBatch(row))
                .all();
    }

    /**
     * 按批次子任务真实状态汇总并回写批次状态（running/success/partialSuccess/failed/canceled）。
     *
     * @param batchId UUID 批次标识
     * @return Mono<String> 更新后的批次状态
     */
    public Mono<String> refreshBatchStatus(UUID batchId) {
        return database.sql("""
                WITH stats AS (
                    SELECT count(*) AS total,
                           count(*) FILTER (WHERE status = 'success') AS ok_cnt,
                           count(*) FILTER (WHERE status = 'failed') AS fail_cnt,
                           count(*) FILTER (WHERE status = 'canceled') AS cancel_cnt,
                           count(*) FILTER (WHERE status IN ('batchQueued','pending','analyzing','generatingFrames','generatingVideos','waitingScript','waitingFrames','composing')) AS active_cnt
                    FROM viral_clone_jobs
                    WHERE batch_id = :batchId
                )
                UPDATE viral_clone_batches b
                SET status = CASE
                        WHEN stats.active_cnt > 0 THEN 'running'
                        WHEN stats.total = 0 OR stats.cancel_cnt = stats.total THEN 'canceled'
                        WHEN stats.ok_cnt = stats.total THEN 'success'
                        WHEN stats.ok_cnt > 0 THEN 'partialSuccess'
                        ELSE 'failed'
                    END,
                    updated_at = now()
                FROM stats
                WHERE b.id = :batchId
                RETURNING b.status
                """)
                .bind("batchId", batchId)
                .map((row, metadata) -> row.get("status", String.class))
                .one();
    }

    private static BlueprintRow mapBlueprint(Row row) {
        String specJson = row.get("blueprint_spec", String.class);
        return new BlueprintRow(
                row.get("id", UUID.class),
                row.get("team_id", Long.class),
                row.get("user_id", Long.class),
                row.get("version", Long.class),
                row.get("scope", String.class),
                row.get("title", String.class),
                row.get("category", String.class),
                row.get("tool_key", String.class),
                row.get("cover_storage_key", String.class),
                row.get("source_video_key", String.class),
                row.get("duration_ms", Integer.class),
                row.get("shot_count", Integer.class),
                specJson == null || specJson.isBlank() ? null : JSON.parseObject(specJson, BlueprintSpec.class),
                row.get("use_count", Integer.class),
                row.get("status", String.class),
                formatTime(row.get("created_at", OffsetDateTime.class)),
                formatTime(row.get("updated_at", OffsetDateTime.class)));
    }

    private static BatchRow mapBatch(Row row) {
        return new BatchRow(
                row.get("id", UUID.class),
                row.get("team_id", Long.class),
                row.get("user_id", Long.class),
                row.get("request_id", UUID.class),
                row.get("blueprint_id", UUID.class),
                row.get("blueprint_title", String.class),
                row.get("title", String.class),
                row.get("total_count", Integer.class),
                row.get("status", String.class),
                formatTime(row.get("created_at", OffsetDateTime.class)),
                formatTime(row.get("updated_at", OffsetDateTime.class)));
    }

    private static String formatTime(OffsetDateTime time) {
        return time == null ? null : TIME_FORMATTER.format(time);
    }
}
