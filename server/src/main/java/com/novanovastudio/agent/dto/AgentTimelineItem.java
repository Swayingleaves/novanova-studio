package com.novanovastudio.agent.dto;

import java.util.List;
import java.util.Map;

/**
 * Agent 会话交错时间线项，按真实执行顺序记录思考过程、工具批次、创作文档与提问卡片。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 22:50
 */
public record AgentTimelineItem(
        /** 时间线项唯一 ID */
        String id,
        /** 所属请求或轮次 ID */
        String roundId,
        /** 项类型：thinking | tool-batch | doc-artifact | ask-user | plan | text */
        String kind,
        /** 状态：running | done | updated | saved | read | error | waiting_user | answered | skipped */
        String status,
        /** 标题（如工具批次摘要或文档标题） */
        String title,
        /** 文本正文（思考内容或回复文本） */
        String text,
        /** 思考耗时毫秒 */
        Integer durationMs,
        /** 结构化扩展负载（工具详情、文档元数据、提问卡片问题/回答等） */
        Map<String, Object> data,
        /** 子工具列表（kind=tool-batch 时使用） */
        List<Map<String, Object>> tools,
        /** 产生时间戳毫秒 */
        long createdAt
) {
}
