package com.novanovastudio.agent.dto;

import java.util.List;

/**
 * 多步提问工具（ask_user_questions）数据结构。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 22:50
 */
public final class AgentQuestion {

    private AgentQuestion() {
    }

    /**
     * 单个待确认问题。
     *
     * @param id String 问题标识
     * @param question String 问题正文
     * @param multiple boolean 是否允许多选
     * @param allowCustom boolean 是否允许自定义补充文本
     * @param options List<OptionItem> 候选项列表
     */
    public record QuestionItem(
            /** 问题唯一标识 */
            String id,
            /** 向用户展示的问题标题 */
            String question,
            /** 是否支持多选 */
            boolean multiple,
            /** 是否允许自定义回答 */
            boolean allowCustom,
            /** 候选项列表 */
            List<OptionItem> options
    ) {
    }

    /**
     * 问题候选项。
     *
     * @param label String 展示标签
     * @param value String 提交值
     * @param description String 补充说明
     */
    public record OptionItem(
            /** 选项展示名称 */
            String label,
            /** 选项提交值 */
            String value,
            /** 选项辅助说明 */
            String description
    ) {
    }

    /**
     * 单题用户回答。
     *
     * @param questionId String 问题标识
     * @param selectedValues List<String> 选中的值列表
     * @param customText String 自定义补充文本
     */
    public record AnswerItem(
            /** 对应的问题 ID */
            String questionId,
            /** 已选中的选项值 */
            List<String> selectedValues,
            /** 用户补充说明文本 */
            String customText
    ) {
    }
}
