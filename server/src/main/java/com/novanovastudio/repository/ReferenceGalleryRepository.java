package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.alibaba.fastjson2.TypeReference;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.entity.ReferenceGalleryItem;
import io.r2dbc.spi.Row;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 参考图库数据库持久化仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:00:00
 */
@Repository
@RequiredArgsConstructor
public class ReferenceGalleryRepository {

    /** 数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 分页查询当前用户可见的参考图库条目。
     *
     * @param query  查询条件
     * @param userId 当前登录用户 ID（可空，仅查看系统内置）
     * @return 条目记录流
     */
    public Flux<ReferenceGalleryItem> listItems(ReferenceGalleryDtos.ListItemsQuery query, String userId) {
        QueryParts parts = buildWhere(query, userId);
        int limit = Math.max(1, query.pageSize());
        int offset = (Math.max(1, query.page()) - 1) * limit;
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT id, library_type, source_item_id, title, category, sub_category,
                       tags_data::text AS tags_data, prompt_keywords, thumbnail_url, image_url,
                       metadata_data::text AS metadata_data, is_builtin, user_id, status,
                       sort_order, created_at, updated_at
                FROM reference_gallery_items
                %s
                ORDER BY is_builtin ASC, sort_order ASC, created_at DESC, id ASC
                LIMIT :limit OFFSET :offset
                """.formatted(parts.where()))
                .bind("limit", limit)
                .bind("offset", offset);
        spec = bindQuery(spec, parts);
        return spec.map((row, metadata) -> mapRow(row)).all();
    }

    /**
     * 统计符合条件的参考图库条目总数。
     *
     * @param query  查询条件
     * @param userId 当前登录用户 ID
     * @return 条目总数
     */
    public Mono<Long> countItems(ReferenceGalleryDtos.ListItemsQuery query, String userId) {
        QueryParts parts = buildWhere(query, userId);
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(
                "SELECT COUNT(1) AS total FROM reference_gallery_items " + parts.where());
        spec = bindQuery(spec, parts);
        return spec.map((row, metadata) -> Objects.requireNonNull(row.get("total", Long.class))).one();
    }

    /**
     * 查询指定参考图库下所有去重后的一级分类。
     *
     * @param libraryType 参考图库类型
     * @param styleGroup  风格分组（可选，如 realistic/anime）
     * @param userId      当前登录用户 ID
     * @return 一级分类列表
     */
    public Flux<String> listCategories(String libraryType, String styleGroup, String userId) {
        StringBuilder sql = new StringBuilder("""
                SELECT DISTINCT category
                FROM reference_gallery_items
                WHERE status = 1 AND library_type = :libraryType
                  AND category IS NOT NULL AND category <> ''
                """);
        if (userId != null && !userId.isBlank()) {
            sql.append(" AND (is_builtin = TRUE OR user_id = :userId)");
        } else {
            sql.append(" AND is_builtin = TRUE");
        }
        if (styleGroup != null && !styleGroup.isBlank()) {
            sql.append(" AND metadata_data->>'styleGroup' = :styleGroup");
        }
        sql.append(" ORDER BY category ASC");
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString())
                .bind("libraryType", libraryType);
        if (userId != null && !userId.isBlank()) {
            spec = spec.bind("userId", userId);
        }
        if (styleGroup != null && !styleGroup.isBlank()) {
            spec = spec.bind("styleGroup", styleGroup.trim());
        }
        return spec.map((row, metadata) -> row.get("category", String.class)).all();
    }

    /**
     * 查询指定参考图库下所有去重后的二级分类。
     *
     * @param libraryType 参考图库类型
     * @param category    一级分类（可选，用于联动过滤二级分类）
     * @param styleGroup  风格分组（可选）
     * @param userId      当前登录用户 ID
     * @return 二级分类列表
     */
    public Flux<String> listSubCategories(String libraryType, String category, String styleGroup, String userId) {
        StringBuilder sql = new StringBuilder("""
                SELECT DISTINCT sub_category
                FROM reference_gallery_items
                WHERE status = 1 AND library_type = :libraryType
                  AND sub_category IS NOT NULL AND sub_category <> ''
                """);
        if (userId != null && !userId.isBlank()) {
            sql.append(" AND (is_builtin = TRUE OR user_id = :userId)");
        } else {
            sql.append(" AND is_builtin = TRUE");
        }
        if (category != null && !category.isBlank()) {
            sql.append(" AND category = :category");
        }
        if (styleGroup != null && !styleGroup.isBlank()) {
            sql.append(" AND metadata_data->>'styleGroup' = :styleGroup");
        }
        sql.append(" ORDER BY sub_category ASC");

        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString())
                .bind("libraryType", libraryType);
        if (userId != null && !userId.isBlank()) {
            spec = spec.bind("userId", userId);
        }
        if (category != null && !category.isBlank()) {
            spec = spec.bind("category", category.trim());
        }
        if (styleGroup != null && !styleGroup.isBlank()) {
            spec = spec.bind("styleGroup", styleGroup.trim());
        }
        return spec.map((row, metadata) -> row.get("sub_category", String.class)).all();
    }

    /**
     * 查询指定参考图库下所有去重后的视角列表（主要用于动作姿势库）。
     *
     * @param libraryType 参考图库类型
     * @param userId      当前登录用户 ID
     * @return 视角列表
     */
    public Flux<String> listAngles(String libraryType, String userId) {
        String visibility = userId != null && !userId.isBlank()
                ? "(is_builtin = TRUE OR user_id = :userId)"
                : "is_builtin = TRUE";
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                SELECT DISTINCT metadata_data->>'angle' AS angle
                FROM reference_gallery_items
                WHERE status = 1 AND library_type = :libraryType AND %s
                  AND metadata_data->>'angle' IS NOT NULL AND metadata_data->>'angle' <> ''
                ORDER BY angle ASC
                """.formatted(visibility))
                .bind("libraryType", libraryType);
        if (userId != null && !userId.isBlank()) {
            spec = spec.bind("userId", userId);
        }
        return spec.map((row, metadata) -> row.get("angle", String.class)).all();
    }

    /**
     * 根据主键查询单条参考图记录。
     *
     * @param id 条目 ID
     * @return 条目记录
     */
    public Mono<ReferenceGalleryItem> findById(String id) {
        return databaseClient.sql("""
                SELECT id, library_type, source_item_id, title, category, sub_category,
                       tags_data::text AS tags_data, prompt_keywords, thumbnail_url, image_url,
                       metadata_data::text AS metadata_data, is_builtin, user_id, status,
                       sort_order, created_at, updated_at
                FROM reference_gallery_items
                WHERE id = :id
                """)
                .bind("id", id)
                .map((row, metadata) -> mapRow(row))
                .one();
    }

    /**
     * 新增一条用户自定义参考图记录。
     *
     * @param item 待写入的参考图实体
     * @return 新增完成后的实体
     */
    public Mono<ReferenceGalleryItem> insertItem(ReferenceGalleryItem item) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO reference_gallery_items (
                    id, library_type, source_item_id, title, category, sub_category,
                    tags_data, prompt_keywords, thumbnail_url, image_url, metadata_data,
                    is_builtin, user_id, status, sort_order, created_at, updated_at
                ) VALUES (
                    :id, :libraryType, :sourceItemId, :title, :category, :subCategory,
                    CAST(:tagsData AS jsonb), :promptKeywords, :thumbnailUrl, :imageUrl, CAST(:metadataData AS jsonb),
                    :isBuiltin, :userId, :status, :sortOrder, :createdAt, :updatedAt
                )
                """)
                .bind("id", item.getId())
                .bind("libraryType", item.getLibraryType())
                .bind("title", item.getTitle())
                .bind("tagsData", JSON.toJSONString(item.getTags() == null ? Collections.emptyList() : item.getTags()))
                .bind("thumbnailUrl", item.getThumbnailUrl())
                .bind("imageUrl", item.getImageUrl())
                .bind("metadataData", JSON.toJSONString(item.getMetadata() == null ? Collections.emptyMap() : item.getMetadata()))
                .bind("isBuiltin", item.isBuiltin())
                .bind("status", item.getStatus())
                .bind("sortOrder", item.getSortOrder())
                .bind("createdAt", item.getCreatedAt())
                .bind("updatedAt", item.getUpdatedAt());
        spec = bindNullable(spec, "sourceItemId", item.getSourceItemId(), String.class);
        spec = bindNullable(spec, "category", item.getCategory(), String.class);
        spec = bindNullable(spec, "subCategory", item.getSubCategory(), String.class);
        spec = bindNullable(spec, "promptKeywords", item.getPromptKeywords(), String.class);
        spec = bindNullable(spec, "userId", item.getUserId(), String.class);
        return spec.fetch().rowsUpdated().thenReturn(item);
    }

    /**
     * 按主键与归属用户删除用户自建参考图。
     *
     * @param id     条目 ID
     * @param userId 当前登录用户 ID
     * @return 受影响行数
     */
    public Mono<Long> deleteUserItem(String id, String userId) {
        return databaseClient.sql("""
                DELETE FROM reference_gallery_items
                WHERE id = :id AND is_builtin = FALSE AND user_id = :userId
                """)
                .bind("id", id)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated();
    }

    private QueryParts buildWhere(ReferenceGalleryDtos.ListItemsQuery query, String userId) {
        List<String> clauses = new ArrayList<>();
        Map<String, Object> params = new LinkedHashMap<>();
        clauses.add("status = 1");
        clauses.add("library_type = :libraryType");
        params.put("libraryType", query.libraryType());

        if (userId != null && !userId.isBlank()) {
            clauses.add("(is_builtin = TRUE OR user_id = :userId)");
            params.put("userId", userId);
        } else {
            clauses.add("is_builtin = TRUE");
        }
        if (query.category() != null && !query.category().isBlank()) {
            clauses.add("category = :category");
            params.put("category", query.category().trim());
        }
        if (query.subCategory() != null && !query.subCategory().isBlank()) {
            clauses.add("sub_category = :subCategory");
            params.put("subCategory", query.subCategory().trim());
        }
        if (query.angle() != null && !query.angle().isBlank()) {
            clauses.add("metadata_data->>'angle' = :angle");
            params.put("angle", query.angle().trim());
        }
        if (query.styleGroup() != null && !query.styleGroup().isBlank()) {
            clauses.add("metadata_data->>'styleGroup' = :styleGroup");
            params.put("styleGroup", query.styleGroup().trim());
        }
        if (query.hotOnly()) {
            clauses.add("COALESCE((metadata_data->>'hot')::boolean, FALSE) = TRUE");
        }
        if (query.keyword() != null && !query.keyword().isBlank()) {
            clauses.add("(title ILIKE :keyword OR COALESCE(category, '') ILIKE :keyword OR COALESCE(sub_category, '') ILIKE :keyword OR COALESCE(prompt_keywords, '') ILIKE :keyword OR tags_data::text ILIKE :keyword)");
            params.put("keyword", "%" + query.keyword().trim() + "%");
        }
        return new QueryParts("WHERE " + String.join(" AND ", clauses), params);
    }

    private DatabaseClient.GenericExecuteSpec bindQuery(DatabaseClient.GenericExecuteSpec spec, QueryParts parts) {
        DatabaseClient.GenericExecuteSpec current = spec;
        for (Map.Entry<String, Object> entry : parts.params().entrySet()) {
            current = current.bind(entry.getKey(), entry.getValue());
        }
        return current;
    }

    private <T> DatabaseClient.GenericExecuteSpec bindNullable(
            DatabaseClient.GenericExecuteSpec spec, String name, T value, Class<T> type) {
        return value == null ? spec.bindNull(name, type) : spec.bind(name, value);
    }

    private ReferenceGalleryItem mapRow(Row row) {
        ReferenceGalleryItem item = new ReferenceGalleryItem();
        item.setId(row.get("id", String.class));
        item.setLibraryType(row.get("library_type", String.class));
        item.setSourceItemId(row.get("source_item_id", String.class));
        item.setTitle(row.get("title", String.class));
        item.setCategory(row.get("category", String.class));
        item.setSubCategory(row.get("sub_category", String.class));
        item.setTags(parseTags(row.get("tags_data", String.class)));
        item.setPromptKeywords(row.get("prompt_keywords", String.class));
        item.setThumbnailUrl(row.get("thumbnail_url", String.class));
        item.setImageUrl(row.get("image_url", String.class));
        item.setMetadata(parseMetadata(row.get("metadata_data", String.class)));
        item.setBuiltin(Boolean.TRUE.equals(row.get("is_builtin", Boolean.class)));
        item.setUserId(row.get("user_id", String.class));
        Number status = row.get("status", Number.class);
        item.setStatus(status == null ? 1 : status.intValue());
        Number sortOrder = row.get("sort_order", Number.class);
        item.setSortOrder(sortOrder == null ? 0 : sortOrder.intValue());
        item.setCreatedAt(row.get("created_at", OffsetDateTime.class));
        item.setUpdatedAt(row.get("updated_at", OffsetDateTime.class));
        return item;
    }

    private List<String> parseTags(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return Collections.emptyList();
        }
        List<String> parsed = JSON.parseArray(rawJson, String.class);
        return parsed == null ? Collections.emptyList() : parsed;
    }

    private Map<String, Object> parseMetadata(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return Collections.emptyMap();
        }
        Map<String, Object> parsed = JSON.parseObject(rawJson, new TypeReference<Map<String, Object>>() {});
        return parsed == null ? Collections.emptyMap() : parsed;
    }

    private record QueryParts(String where, Map<String, Object> params) {
    }
}
