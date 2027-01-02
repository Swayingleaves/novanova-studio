package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ViralCloneDtos;
import com.novanovastudio.dto.ViralCloneTemplateDtos.CategoryCount;
import com.novanovastudio.dto.ViralCloneTemplateDtos.TemplateImageSlot;
import com.novanovastudio.dto.ViralCloneTemplateDtos.TemplateMediaObject;
import com.novanovastudio.dto.ViralCloneTemplateDtos.TemplateModelOverrides;
import io.r2dbc.spi.Row;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 爆款复刻官方「复刻模板」及全局默认配置仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2027-01-01 23:26:00
 */
@Repository
@RequiredArgsConstructor
public class ViralCloneTemplateRepository {

    private static final DateTimeFormatter TIME_FORMATTER = DateTimeFormatter.ISO_OFFSET_DATE_TIME;

    private final DatabaseClient database;

    /** templateHub 全局默认配置原始行。 */
    public record GlobalSettingsRow(long version, JSONObject settings) {}

    /** 官方复刻模板持久化行记录。 */
    public record TemplateRow(
            UUID id,
            String title,
            String description,
            String category,
            List<String> tags,
            String coverStorageKey,
            String sourceVideoKey,
            String sourceFrameKey,
            int durationMs,
            int width,
            int height,
            String cloneMode,
            String prompt,
            String framePrompt,
            String audioStrategy,
            TemplateModelOverrides modelOverrides,
            List<TemplateMediaObject> mediaSnapshot,
            int maxImages,
            List<TemplateImageSlot> imageSlots,
            int sortWeight,
            int useCount,
            String status,
            long version,
            Long createdBy,
            String createdAt,
            String updatedAt
    ) {}

    /**
     * 读取 templateHub 全局默认配置及乐观锁版本号。
     *
     * @return Mono<GlobalSettingsRow> 全局配置行
     */
    public Mono<GlobalSettingsRow> getTemplateSettingsRow() {
        return database.sql("""
                SELECT version, settings::text AS settings
                FROM viral_clone_tools
                WHERE tool_key = :key
                """)
                .bind("key", ViralCloneDtos.TEMPLATE_HUB_TOOL_KEY)
                .map((row, metadata) -> {
                    String json = row.get("settings", String.class);
                    JSONObject obj = json == null || json.isBlank() ? new JSONObject() : JSON.parseObject(json);
                    return new GlobalSettingsRow(row.get("version", Long.class), obj == null ? new JSONObject() : obj);
                })
                .one();
    }

    /**
     * 按乐观锁版本号发布 templateHub 全局默认配置。
     *
     * @param expectedVersion long 期望版本号
     * @param settings        JSONObject 完整配置 JSON
     * @return Mono<Long> 更新后的新版本号，冲突返回空
     */
    public Mono<Long> publishTemplateSettings(long expectedVersion, JSONObject settings) {
        return database.sql("""
                UPDATE viral_clone_tools
                SET version = version + 1, settings = CAST(:settings AS jsonb), updated_at = now()
                WHERE tool_key = :key AND version = :version
                RETURNING version
                """)
                .bind("key", ViralCloneDtos.TEMPLATE_HUB_TOOL_KEY)
                .bind("settings", JSON.toJSONString(settings))
                .bind("version", expectedVersion)
                .map((row, metadata) -> row.get("version", Long.class))
                .one();
    }

    /**
     * 按主键读取未软删的模板记录。
     *
     * @param id UUID 模板标识
     * @return Mono<TemplateRow> 模板记录
     */
    public Mono<TemplateRow> findById(UUID id) {
        return database.sql("""
                SELECT id, title, description, category, tags::text AS tags,
                       cover_storage_key, source_video_key, source_frame_key,
                       duration_ms, width, height, clone_mode, prompt, frame_prompt,
                       audio_strategy, model_overrides::text AS model_overrides,
                       media_snapshot::text AS media_snapshot, max_images, image_slots::text AS image_slots, sort_weight, use_count,
                       status, version, created_by, created_at, updated_at
                FROM viral_clone_templates
                WHERE id = :id AND status <> 'deleted'
                """)
                .bind("id", id)
                .map((row, metadata) -> mapRow(row))
                .one();
    }

    /**
     * 按主键集合批量查询未软删模板。
     *
     * @param ids List<UUID> 模板标识集合
     * @return Flux<TemplateRow> 模板记录流
     */
    public Flux<TemplateRow> findByIds(List<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return Flux.empty();
        }
        return database.sql("""
                SELECT id, title, description, category, tags::text AS tags,
                       cover_storage_key, source_video_key, source_frame_key,
                       duration_ms, width, height, clone_mode, prompt, frame_prompt,
                       audio_strategy, model_overrides::text AS model_overrides,
                       media_snapshot::text AS media_snapshot, max_images, image_slots::text AS image_slots, sort_weight, use_count,
                       status, version, created_by, created_at, updated_at
                FROM viral_clone_templates
                WHERE id = ANY(:ids) AND status <> 'deleted'
                """)
                .bind("ids", ids.toArray(new UUID[0]))
                .map((row, metadata) -> mapRow(row))
                .all();
    }

    /**
     * 新增官方复刻模板。
     *
     * @param row TemplateRow 待插入模板
     * @return Mono<Long> 写入行数
     */
    public Mono<Long> insert(TemplateRow row) {
        var spec = database.sql("""
                INSERT INTO viral_clone_templates(
                    id, title, description, category, tags,
                    cover_storage_key, source_video_key, source_frame_key,
                    duration_ms, width, height, clone_mode, prompt, frame_prompt,
                    audio_strategy, model_overrides, media_snapshot,
                    max_images, image_slots, sort_weight, use_count, status, version, created_by
                ) VALUES (
                    :id, :title, :description, :category, CAST(:tags AS jsonb),
                    :coverStorageKey, :sourceVideoKey, :sourceFrameKey,
                    :durationMs, :width, :height, :cloneMode, :prompt, :framePrompt,
                    :audioStrategy, CAST(:modelOverrides AS jsonb), CAST(:mediaSnapshot AS jsonb),
                    :maxImages, CAST(:imageSlots AS jsonb), :sortWeight, 0, :status, 1, :createdBy
                )
                """)
                .bind("id", row.id())
                .bind("title", row.title())
                .bind("description", safe(row.description()))
                .bind("category", safe(row.category()))
                .bind("tags", JSON.toJSONString(row.tags() == null ? List.of() : row.tags()))
                .bind("sourceVideoKey", row.sourceVideoKey())
                .bind("durationMs", row.durationMs())
                .bind("width", row.width())
                .bind("height", row.height())
                .bind("cloneMode", safe(row.cloneMode()))
                .bind("prompt", safe(row.prompt()))
                .bind("framePrompt", safe(row.framePrompt()))
                .bind("audioStrategy", safe(row.audioStrategy()))
                .bind("modelOverrides", JSON.toJSONString(row.modelOverrides() == null
                        ? new TemplateModelOverrides(null, null, null, null, null, null) : row.modelOverrides()))
                .bind("mediaSnapshot", JSON.toJSONString(row.mediaSnapshot() == null ? List.of() : row.mediaSnapshot()))
                .bind("maxImages", Math.max(1, Math.min(9, row.maxImages())))
                .bind("imageSlots", JSON.toJSONString(row.imageSlots() == null ? List.of() : row.imageSlots()))
                .bind("sortWeight", row.sortWeight())
                .bind("status", row.status());
        spec = bindNullableString(spec, "coverStorageKey", row.coverStorageKey());
        spec = bindNullableString(spec, "sourceFrameKey", row.sourceFrameKey());
        spec = row.createdBy() == null ? spec.bindNull("createdBy", Long.class) : spec.bind("createdBy", row.createdBy());
        return spec.fetch().rowsUpdated();
    }

    /**
     * 按乐观锁版本号更新模板。
     *
     * @param row TemplateRow 待更新模板
     * @return Mono<Long> 更新后的新版本号，冲突返回空
     */
    public Mono<Long> update(TemplateRow row) {
        var spec = database.sql("""
                UPDATE viral_clone_templates
                SET title = :title,
                    description = :description,
                    category = :category,
                    tags = CAST(:tags AS jsonb),
                    cover_storage_key = :coverStorageKey,
                    source_video_key = :sourceVideoKey,
                    source_frame_key = :sourceFrameKey,
                    duration_ms = :durationMs,
                    width = :width,
                    height = :height,
                    clone_mode = :cloneMode,
                    prompt = :prompt,
                    frame_prompt = :framePrompt,
                    audio_strategy = :audioStrategy,
                    model_overrides = CAST(:modelOverrides AS jsonb),
                    media_snapshot = CAST(:mediaSnapshot AS jsonb),
                    max_images = :maxImages,
                    image_slots = CAST(:imageSlots AS jsonb),
                    sort_weight = :sortWeight,
                    status = :status,
                    version = version + 1,
                    updated_at = now()
                WHERE id = :id AND version = :version AND status <> 'deleted'
                RETURNING version
                """)
                .bind("id", row.id())
                .bind("version", row.version())
                .bind("title", row.title())
                .bind("description", safe(row.description()))
                .bind("category", safe(row.category()))
                .bind("tags", JSON.toJSONString(row.tags() == null ? List.of() : row.tags()))
                .bind("sourceVideoKey", row.sourceVideoKey())
                .bind("durationMs", row.durationMs())
                .bind("width", row.width())
                .bind("height", row.height())
                .bind("cloneMode", safe(row.cloneMode()))
                .bind("prompt", safe(row.prompt()))
                .bind("framePrompt", safe(row.framePrompt()))
                .bind("audioStrategy", safe(row.audioStrategy()))
                .bind("modelOverrides", JSON.toJSONString(row.modelOverrides() == null
                        ? new TemplateModelOverrides(null, null, null, null, null, null) : row.modelOverrides()))
                .bind("mediaSnapshot", JSON.toJSONString(row.mediaSnapshot() == null ? List.of() : row.mediaSnapshot()))
                .bind("maxImages", Math.max(1, Math.min(9, row.maxImages())))
                .bind("imageSlots", JSON.toJSONString(row.imageSlots() == null ? List.of() : row.imageSlots()))
                .bind("sortWeight", row.sortWeight())
                .bind("status", row.status());
        spec = bindNullableString(spec, "coverStorageKey", row.coverStorageKey());
        spec = bindNullableString(spec, "sourceFrameKey", row.sourceFrameKey());
        return spec.map((r, metadata) -> r.get("version", Long.class)).one();
    }

    /**
     * 递增模板累计复刻使用次数。
     *
     * @param id UUID 模板标识
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> incrementUseCount(UUID id) {
        return database.sql("""
                UPDATE viral_clone_templates
                SET use_count = use_count + 1, updated_at = now()
                WHERE id = :id
                """)
                .bind("id", id)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 分页查询已上架模板（用户端广场）。
     *
     * @param keyword  String 标题/标签关键词
     * @param category String 分类名称
     * @param sort     String 排序方式（recommended / hot / latest）
     * @param page     int 页码（从 1 开始）
     * @param pageSize int 每页条数
     * @return Flux<TemplateRow> 模板列表
     */
    public Flux<TemplateRow> listPublished(String keyword, String category, String sort, int page, int pageSize) {
        String orderBy = switch (sort == null ? "" : sort) {
            case "hot" -> "use_count DESC, sort_weight DESC, updated_at DESC, id DESC";
            case "latest" -> "created_at DESC, id DESC";
            default -> "sort_weight DESC, use_count DESC, updated_at DESC, id DESC";
        };
        String sql = """
                SELECT id, title, description, category, tags::text AS tags,
                       cover_storage_key, source_video_key, source_frame_key,
                       duration_ms, width, height, clone_mode, prompt, frame_prompt,
                       audio_strategy, model_overrides::text AS model_overrides,
                       media_snapshot::text AS media_snapshot, max_images, image_slots::text AS image_slots, sort_weight, use_count,
                       status, version, created_by, created_at, updated_at
                FROM viral_clone_templates
                WHERE status = 'published'
                  AND (:category = '' OR category = :category)
                  AND (:keyword = '' OR title ILIKE :pattern OR description ILIKE :pattern OR category ILIKE :pattern OR tags::text ILIKE :pattern)
                ORDER BY """ + " " + orderBy + "\nLIMIT :limit OFFSET :offset\n";
        String kw = safe(keyword).trim();
        return database.sql(sql)
                .bind("category", safe(category).trim())
                .bind("keyword", kw)
                .bind("pattern", "%" + kw + "%")
                .bind("limit", pageSize)
                .bind("offset", Math.max(0, page - 1) * pageSize)
                .map((row, metadata) -> mapRow(row))
                .all();
    }

    /**
     * 统计符合条件的已上架模板总数。
     *
     * @param keyword  String 关键词
     * @param category String 分类名称
     * @return Mono<Long> 总数
     */
    public Mono<Long> countPublished(String keyword, String category) {
        String kw = safe(keyword).trim();
        return database.sql("""
                SELECT count(*) AS cnt
                FROM viral_clone_templates
                WHERE status = 'published'
                  AND (:category = '' OR category = :category)
                  AND (:keyword = '' OR title ILIKE :pattern OR description ILIKE :pattern OR category ILIKE :pattern OR tags::text ILIKE :pattern)
                """)
                .bind("category", safe(category).trim())
                .bind("keyword", kw)
                .bind("pattern", "%" + kw + "%")
                .map((row, metadata) -> row.get("cnt", Long.class))
                .one()
                .defaultIfEmpty(0L);
    }

    /**
     * 汇总已上架模板的非空分类及数量。
     *
     * @return Flux<CategoryCount> 分类列表
     */
    public Flux<CategoryCount> listPublishedCategories() {
        return database.sql("""
                SELECT category AS name, count(*) AS cnt
                FROM viral_clone_templates
                WHERE status = 'published' AND category <> ''
                GROUP BY category
                ORDER BY cnt DESC, category ASC
                """)
                .map((row, metadata) -> new CategoryCount(row.get("name", String.class), row.get("cnt", Long.class)))
                .all();
    }

    /**
     * 管理端分页查询未软删模板。
     *
     * @param keyword   String 关键词
     * @param category  String 分类
     * @param status    String 状态筛选（空串全部）
     * @param cloneMode String 链路筛选（空串全部）
     * @param page      int 页码
     * @param pageSize  int 每页条数
     * @return Flux<TemplateRow> 模板列表
     */
    public Flux<TemplateRow> listAdmin(String keyword, String category, String status, String cloneMode,
                                       int page, int pageSize) {
        String kw = safe(keyword).trim();
        return database.sql("""
                SELECT id, title, description, category, tags::text AS tags,
                       cover_storage_key, source_video_key, source_frame_key,
                       duration_ms, width, height, clone_mode, prompt, frame_prompt,
                       audio_strategy, model_overrides::text AS model_overrides,
                       media_snapshot::text AS media_snapshot, max_images, image_slots::text AS image_slots, sort_weight, use_count,
                       status, version, created_by, created_at, updated_at
                FROM viral_clone_templates
                WHERE status <> 'deleted'
                  AND (:category = '' OR category = :category)
                  AND (:status = '' OR status = :status)
                  AND (:cloneMode = '' OR clone_mode = :cloneMode)
                  AND (:keyword = '' OR title ILIKE :pattern OR description ILIKE :pattern OR category ILIKE :pattern OR tags::text ILIKE :pattern)
                ORDER BY sort_weight DESC, updated_at DESC, id DESC
                LIMIT :limit OFFSET :offset
                """)
                .bind("category", safe(category).trim())
                .bind("status", safe(status).trim())
                .bind("cloneMode", safe(cloneMode).trim())
                .bind("keyword", kw)
                .bind("pattern", "%" + kw + "%")
                .bind("limit", pageSize)
                .bind("offset", Math.max(0, page - 1) * pageSize)
                .map((row, metadata) -> mapRow(row))
                .all();
    }

    /**
     * 管理端统计符合筛选条件的未软删模板总数。
     */
    public Mono<Long> countAdmin(String keyword, String category, String status, String cloneMode) {
        String kw = safe(keyword).trim();
        return database.sql("""
                SELECT count(*) AS cnt
                FROM viral_clone_templates
                WHERE status <> 'deleted'
                  AND (:category = '' OR category = :category)
                  AND (:status = '' OR status = :status)
                  AND (:cloneMode = '' OR clone_mode = :cloneMode)
                  AND (:keyword = '' OR title ILIKE :pattern OR description ILIKE :pattern OR category ILIKE :pattern OR tags::text ILIKE :pattern)
                """)
                .bind("category", safe(category).trim())
                .bind("status", safe(status).trim())
                .bind("cloneMode", safe(cloneMode).trim())
                .bind("keyword", kw)
                .bind("pattern", "%" + kw + "%")
                .map((row, metadata) -> row.get("cnt", Long.class))
                .one()
                .defaultIfEmpty(0L);
    }

    /**
     * 管理端汇总全部未软删模板分类。
     *
     * @return Flux<CategoryCount> 分类列表
     */
    public Flux<CategoryCount> listAdminCategories() {
        return database.sql("""
                SELECT category AS name, count(*) AS cnt
                FROM viral_clone_templates
                WHERE status <> 'deleted' AND category <> ''
                GROUP BY category
                ORDER BY cnt DESC, category ASC
                """)
                .map((row, metadata) -> new CategoryCount(row.get("name", String.class), row.get("cnt", Long.class)))
                .all();
    }

    /**
     * 批量按主键更新模板状态（上架/下架/软删）。
     *
     * @param ids    List<UUID> 模板主键列表
     * @param status String 目标状态
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> batchUpdateStatus(List<UUID> ids, String status) {
        if (ids == null || ids.isEmpty()) {
            return Mono.just(0L);
        }
        return database.sql("""
                UPDATE viral_clone_templates
                SET status = :status, version = version + 1, updated_at = now()
                WHERE id = ANY(:ids) AND status <> 'deleted'
                """)
                .bind("status", status)
                .bind("ids", ids.toArray(new UUID[0]))
                .fetch()
                .rowsUpdated();
    }

    /**
     * 批量按主键更新模板分类。
     *
     * @param ids      List<UUID> 模板主键列表
     * @param category String 新分类名
     * @return Mono<Long> 受影响行数
     */
    public Mono<Long> batchUpdateCategory(List<UUID> ids, String category) {
        if (ids == null || ids.isEmpty()) {
            return Mono.just(0L);
        }
        return database.sql("""
                UPDATE viral_clone_templates
                SET category = :category, version = version + 1, updated_at = now()
                WHERE id = ANY(:ids) AND status <> 'deleted'
                """)
                .bind("category", safe(category).trim())
                .bind("ids", ids.toArray(new UUID[0]))
                .fetch()
                .rowsUpdated();
    }

    private static TemplateRow mapRow(Row row) {
        String tagsJson = row.get("tags", String.class);
        List<String> tags = tagsJson == null || tagsJson.isBlank() ? List.of() : JSON.parseArray(tagsJson, String.class);
        String overridesJson = row.get("model_overrides", String.class);
        TemplateModelOverrides overrides = overridesJson == null || overridesJson.isBlank()
                ? new TemplateModelOverrides(null, null, null, null, null, null)
                : JSON.parseObject(overridesJson, TemplateModelOverrides.class);
        String snapshotJson = row.get("media_snapshot", String.class);
        List<TemplateMediaObject> snapshot = snapshotJson == null || snapshotJson.isBlank()
                ? List.of()
                : JSON.parseArray(snapshotJson, TemplateMediaObject.class);
        Integer maxImagesVal = row.get("max_images", Integer.class);
        String slotsJson = row.get("image_slots", String.class);
        List<TemplateImageSlot> imageSlots = slotsJson == null || slotsJson.isBlank()
                ? List.of()
                : JSON.parseArray(slotsJson, TemplateImageSlot.class);
        return new TemplateRow(
                row.get("id", UUID.class),
                row.get("title", String.class),
                safe(row.get("description", String.class)),
                safe(row.get("category", String.class)),
                tags == null ? List.of() : tags,
                row.get("cover_storage_key", String.class),
                row.get("source_video_key", String.class),
                row.get("source_frame_key", String.class),
                row.get("duration_ms", Integer.class),
                row.get("width", Integer.class),
                row.get("height", Integer.class),
                safe(row.get("clone_mode", String.class)),
                safe(row.get("prompt", String.class)),
                safe(row.get("frame_prompt", String.class)),
                safe(row.get("audio_strategy", String.class)),
                overrides == null ? new TemplateModelOverrides(null, null, null, null, null, null) : overrides,
                snapshot == null ? List.of() : snapshot,
                maxImagesVal == null || maxImagesVal < 1 ? 1 : maxImagesVal,
                imageSlots == null ? List.of() : imageSlots,
                row.get("sort_weight", Integer.class),
                row.get("use_count", Integer.class),
                row.get("status", String.class),
                row.get("version", Long.class),
                row.get("created_by", Long.class),
                formatTime(row.get("created_at", OffsetDateTime.class)),
                formatTime(row.get("updated_at", OffsetDateTime.class)));
    }

    private static DatabaseClient.GenericExecuteSpec bindNullableString(
            DatabaseClient.GenericExecuteSpec spec, String name, String value) {
        return value == null || value.isBlank() ? spec.bindNull(name, String.class) : spec.bind(name, value);
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private static String formatTime(OffsetDateTime time) {
        return time == null ? null : TIME_FORMATTER.format(time);
    }
}
