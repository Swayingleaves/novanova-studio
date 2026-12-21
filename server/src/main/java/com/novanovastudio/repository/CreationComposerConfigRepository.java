package com.novanovastudio.repository;

import com.novanovastudio.entity.PlatformCreationComposerConfigRecords;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 平台全局 AI 对话框组件配置数据库访问层。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 19:58:00
 */
@Repository
@RequiredArgsConstructor
public class CreationComposerConfigRepository {

    /** R2DBC 数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 查询全部已保存的 AI 对话框模块配置。
     *
     * @return 模块配置记录流
     */
    public Flux<PlatformCreationComposerConfigRecords.CreationComposerConfigRecord> listAll() {
        return databaseClient.sql("""
                SELECT module_key, default_creation_mode, items_json::text AS items_json, created_at, updated_at
                FROM platform_creation_composer_configs
                ORDER BY module_key ASC
                """).map((row, metadata) -> mapRecord(row)).all();
    }

    /**
     * 按模块主键新增或覆盖 AI 对话框配置。
     *
     * @param record 待保存的模块配置记录
     * @return 写入完成信号
     */
    public Mono<Void> upsert(PlatformCreationComposerConfigRecords.CreationComposerConfigRecord record) {
        return databaseClient.sql("""
                INSERT INTO platform_creation_composer_configs(module_key, default_creation_mode, items_json, updated_at)
                VALUES (:moduleKey, :defaultCreationMode, CAST(:itemsJson AS JSONB), CURRENT_TIMESTAMP)
                ON CONFLICT (module_key) DO UPDATE SET
                    default_creation_mode = EXCLUDED.default_creation_mode,
                    items_json = EXCLUDED.items_json,
                    updated_at = CURRENT_TIMESTAMP
                """)
                .bind("moduleKey", record.getModuleKey())
                .bind("defaultCreationMode", record.getDefaultCreationMode())
                .bind("itemsJson", record.getItemsJson())
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 将数据库行映射为 AI 对话框配置记录。
     *
     * @param row R2DBC 查询行
     * @return 映射后的配置记录
     */
    private PlatformCreationComposerConfigRecords.CreationComposerConfigRecord mapRecord(io.r2dbc.spi.Row row) {
        PlatformCreationComposerConfigRecords.CreationComposerConfigRecord record =
                new PlatformCreationComposerConfigRecords.CreationComposerConfigRecord();
        record.setModuleKey(row.get("module_key", String.class));
        record.setDefaultCreationMode(row.get("default_creation_mode", String.class));
        record.setItemsJson(row.get("items_json", String.class));
        record.setCreatedAt(row.get("created_at", OffsetDateTime.class));
        record.setUpdatedAt(row.get("updated_at", OffsetDateTime.class));
        return record;
    }
}
