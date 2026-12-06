package com.novanovastudio.agent.dto;

import java.time.OffsetDateTime;

/**
 * Agent 会话创作工作区文档。
 * <p>
 * 用于承载长程创作中的需求、检查表、分镜表与核对报告，并与画布文本节点保持同步。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 22:50
 */
public record AgentWorkspaceDoc(
        /** 文档主键 ID */
        Long id,
        /** 所属 Agent 会话 ID */
        String sessionId,
        /** 所属用户 ID */
        Long userId,
        /** 会话内唯一文档键 */
        String docKey,
        /** 文档展示标题 */
        String title,
        /** 文档类型：spec | checklist | storyboard | verification | note */
        String docType,
        /** 文档完整内容 */
        String content,
        /** 直接同步的画布文本节点 ID */
        String canvasNodeId,
        /** 内容 UTF-8 字节数 */
        int byteSize,
        /** 内容总行数 */
        int lineCount,
        /** 递增版本号 */
        int version,
        /** 创建时间 */
        OffsetDateTime createdAt,
        /** 更新时间 */
        OffsetDateTime updatedAt
) {
}
