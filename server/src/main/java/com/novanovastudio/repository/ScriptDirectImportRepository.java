package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.dto.ScriptDirectImportDtos;
import io.r2dbc.postgresql.codec.Json;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Mono;

/**
 * 剧本免改编直导预览草稿与状态乐观锁仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 11:05
 */
@Repository
@RequiredArgsConstructor
public class ScriptDirectImportRepository {

    /** 响应式数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 读取指定原文的直导预览 JSON。
     *
     * @param documentId String 原文文档标识
     * @return Mono&lt;ScriptDirectImportDtos.Preview&gt; 预览对象
     */
    public Mono<ScriptDirectImportDtos.Preview> findDraft(String documentId) {
        return databaseClient.sql("SELECT payload_json FROM script_direct_import_drafts WHERE document_id=:documentId")
                .bind("documentId", documentId)
                .map((row, metadata) -> {
                    Json json = row.get("payload_json", Json.class);
                    return JSON.parseObject(json == null ? "{}" : json.asString(),
                            ScriptDirectImportDtos.Preview.class);
                })
                .one();
    }

    /**
     * 新增或覆盖写入直导预览草稿。
     *
     * @param documentId String 原文文档标识
     * @param projectId String 剧本项目标识
     * @param preview Preview 预览对象
     * @return Mono&lt;Void&gt; 写入完成信号
     */
    public Mono<Void> upsertDraft(String documentId, String projectId, ScriptDirectImportDtos.Preview preview) {
        String payload = JSON.toJSONString(preview);
        return databaseClient.sql("""
                        INSERT INTO script_direct_import_drafts(document_id, project_id, payload_json, updated_at)
                        VALUES (:documentId, :projectId, CAST(:payload AS jsonb), CURRENT_TIMESTAMP)
                        ON CONFLICT (document_id) DO UPDATE
                        SET payload_json = EXCLUDED.payload_json,
                            updated_at = CURRENT_TIMESTAMP
                        """)
                .bind("documentId", documentId)
                .bind("projectId", projectId)
                .bind("payload", payload)
                .fetch().rowsUpdated().then();
    }

    /**
     * 初始化直导状态为 ready（解析完成时调用）。
     *
     * @param documentId String 原文文档标识
     * @return Mono&lt;Void&gt; 更新结果
     */
    public Mono<Void> markReady(String documentId) {
        return databaseClient.sql("""
                        UPDATE script_source_documents
                        SET direct_import_status='ready',
                            updated_at=CURRENT_TIMESTAMP
                        WHERE id=:documentId AND import_mode='direct' AND direct_import_status='none'
                        """)
                .bind("documentId", documentId)
                .fetch().rowsUpdated().then();
    }

    /**
     * 以乐观锁递增直导预览修订号。
     *
     * @param documentId String 原文文档标识
     * @param expectedRevision long 期望的直导修订号
     * @return Mono&lt;Boolean&gt; 是否成功递增
     */
    public Mono<Boolean> advanceRevision(String documentId, long expectedRevision) {
        return databaseClient.sql("""
                        UPDATE script_source_documents
                        SET direct_import_revision=direct_import_revision+1,
                            direct_import_status=CASE WHEN direct_import_status='none' THEN 'ready' ELSE direct_import_status END,
                            updated_at=CURRENT_TIMESTAMP
                        WHERE id=:documentId AND import_mode='direct' AND direct_import_revision=:expectedRevision
                        """)
                .bind("documentId", documentId)
                .bind("expectedRevision", expectedRevision)
                .fetch().rowsUpdated()
                .map(count -> count > 0);
    }

    /**
     * 标记直导已确认写入正式剧本，同时递增直导修订号。
     *
     * @param documentId String 原文文档标识
     * @param expectedRevision long 期望修订号
     * @param confirmedAt OffsetDateTime 确认时间
     * @return Mono&lt;Boolean&gt; 是否更新成功
     */
    public Mono<Boolean> markConfirmed(String documentId, long expectedRevision, OffsetDateTime confirmedAt) {
        return databaseClient.sql("""
                        UPDATE script_source_documents
                        SET direct_import_status='confirmed',
                            direct_import_confirmed_at=:confirmedAt,
                            direct_import_revision=direct_import_revision+1,
                            updated_at=CURRENT_TIMESTAMP
                        WHERE id=:documentId AND import_mode='direct' AND direct_import_revision=:expectedRevision
                        """)
                .bind("documentId", documentId)
                .bind("expectedRevision", expectedRevision)
                .bind("confirmedAt", confirmedAt)
                .fetch().rowsUpdated()
                .map(count -> count > 0);
    }
}
