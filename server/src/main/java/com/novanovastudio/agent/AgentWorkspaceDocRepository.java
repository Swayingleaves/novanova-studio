package com.novanovastudio.agent;

import com.novanovastudio.agent.dto.AgentWorkspaceDoc;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * Agent 会话创作工作区文档数据访问层，基于 Spring R2DBC DatabaseClient 与显式 SQL。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 22:50
 */
@Repository
@RequiredArgsConstructor
public class AgentWorkspaceDocRepository {

    private static final String SELECT_COLUMNS = """
            id, session_id, user_id, doc_key, title, doc_type, content, canvas_node_id,
            byte_size, line_count, version, created_at, updated_at
            """;

    private final DatabaseClient databaseClient;

    /**
     * 按会话查询所有工作区文档（按创建时间与更新时间排序）。
     *
     * @param userId    Long 用户 ID
     * @param sessionId String 会话 ID
     * @return Flux<AgentWorkspaceDoc> 工作区文档流
     */
    public Flux<AgentWorkspaceDoc> findBySessionId(Long userId, String sessionId) {
        return databaseClient.sql("SELECT " + SELECT_COLUMNS + """
                FROM agent_workspace_doc
                WHERE user_id = :userId AND session_id = :sessionId
                ORDER BY created_at ASC, id ASC
                """)
                .bind("userId", userId)
                .bind("sessionId", sessionId)
                .map((row, meta) -> mapRow(row))
                .all();
    }

    /**
     * 按会话与文档键查询单篇工作区文档。
     *
     * @param userId    Long 用户 ID
     * @param sessionId String 会话 ID
     * @param docKey    String 文档键
     * @return Mono<AgentWorkspaceDoc> 文档记录
     */
    public Mono<AgentWorkspaceDoc> findBySessionAndKey(Long userId, String sessionId, String docKey) {
        return databaseClient.sql("SELECT " + SELECT_COLUMNS + """
                FROM agent_workspace_doc
                WHERE user_id = :userId AND session_id = :sessionId AND doc_key = :docKey
                """)
                .bind("userId", userId)
                .bind("sessionId", sessionId)
                .bind("docKey", docKey)
                .map((row, meta) -> mapRow(row))
                .one();
    }

    /**
     * 新增或覆盖写入工作区文档，已存在时自动递增版本号。
     *
     * @param userId    Long 用户 ID
     * @param sessionId String 会话 ID
     * @param docKey    String 文档键
     * @param title     String 展示标题
     * @param docType   String 文档类型
     * @param content   String 文档正文
     * @param byteSize  int UTF-8 字节数
     * @param lineCount int 总行数
     * @return Mono<AgentWorkspaceDoc> 写入后的文档记录
     */
    public Mono<AgentWorkspaceDoc> upsertDoc(
            Long userId,
            String sessionId,
            String docKey,
            String title,
            String docType,
            String content,
            int byteSize,
            int lineCount) {
        return databaseClient.sql("""
                INSERT INTO agent_workspace_doc (
                    session_id, user_id, doc_key, title, doc_type, content, canvas_node_id, byte_size, line_count, version
                ) VALUES (
                    :sessionId, :userId, :docKey, :title, :docType, :content, '', :byteSize, :lineCount, 1
                )
                ON CONFLICT (session_id, doc_key) DO UPDATE SET
                    title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE agent_workspace_doc.title END,
                    doc_type = EXCLUDED.doc_type,
                    content = EXCLUDED.content,
                    byte_size = EXCLUDED.byte_size,
                    line_count = EXCLUDED.line_count,
                    version = agent_workspace_doc.version + 1,
                    updated_at = NOW()
                RETURNING """ + " " + SELECT_COLUMNS)
                .bind("sessionId", sessionId)
                .bind("userId", userId)
                .bind("docKey", docKey)
                .bind("title", title == null ? "" : title)
                .bind("docType", docType)
                .bind("content", content == null ? "" : content)
                .bind("byteSize", byteSize)
                .bind("lineCount", lineCount)
                .map((row, meta) -> mapRow(row))
                .one();
    }

    /**
     * 更新文档关联的画布文本节点 ID。
     *
     * @param userId       Long 用户 ID
     * @param sessionId    String 会话 ID
     * @param docKey       String 文档键
     * @param canvasNodeId String 画布文本节点 ID
     * @return Mono<Void>
     */
    public Mono<Void> updateCanvasNodeId(Long userId, String sessionId, String docKey, String canvasNodeId) {
        return databaseClient.sql("""
                UPDATE agent_workspace_doc
                SET canvas_node_id = :canvasNodeId, updated_at = NOW()
                WHERE user_id = :userId AND session_id = :sessionId AND doc_key = :docKey
                """)
                .bind("userId", userId)
                .bind("sessionId", sessionId)
                .bind("docKey", docKey)
                .bind("canvasNodeId", canvasNodeId == null ? "" : canvasNodeId)
                .then();
    }

    private AgentWorkspaceDoc mapRow(io.r2dbc.spi.Row row) {
        Integer byteSize = row.get("byte_size", Integer.class);
        Integer lineCount = row.get("line_count", Integer.class);
        Integer version = row.get("version", Integer.class);
        return new AgentWorkspaceDoc(
                row.get("id", Long.class),
                row.get("session_id", String.class),
                row.get("user_id", Long.class),
                row.get("doc_key", String.class),
                row.get("title", String.class),
                row.get("doc_type", String.class),
                row.get("content", String.class),
                row.get("canvas_node_id", String.class),
                byteSize == null ? 0 : byteSize,
                lineCount == null ? 0 : lineCount,
                version == null ? 1 : version,
                row.get("created_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class));
    }
}
