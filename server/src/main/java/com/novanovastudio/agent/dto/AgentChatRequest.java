/**
 * @title        AgentChatRequest.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  Agent 对话请求 DTO
 * @createTime   2026-06-27 10:00:00
 */
package com.novanovastudio.agent.dto;

import java.util.List;
import java.util.Map;

/**
 * Agent 对话请求
 *
 * @param sessionId      String 会话ID，为空表示新建
 * @param entrySource    String 入口来源：imagePage | videoPage | canvas
 * @param message        String 用户消息
 * @param canvasSnapshot Map 画布快照（canvas profile 使用，generation 可为 null）
 * @param references     List<Reference> 选中节点引用
 * @param attachments    List<Attachment> 附件（图片参考等，generation profile 使用）
 * @param history        List<HistoryMessage> 前端对话历史
 * @param creationSettings CreationSettings 页面选择的生成设置
 * @param skillId String 选中技能ID（图片/视频页或画布设定图，兼容单选）
 * @param skillIds List<String> 选中技能ID列表（支持 1 个主流程 + 多个规则技能叠加，可为空）
 * @param settingGraphNodeId String 画布设定图目标节点ID
 * @param settingGraphSkillSnapshot Map 画布设定图技能快照
 * @param mode String 对话模式：agent（默认，主Agent规划）| chat（跳过规划直接生成）
 * @param approvalMode String 审批模式：auto（默认，自动执行）| manual（高成本操作前人工确认）
 * @param videoModelCapabilities Map 当前选中视频模型的能力区间（最小时长、最大时长、支持画幅等）
 * @param resumeQuestionPayload Map ask_user_questions 恢复回答载荷（仅恢复流程使用，可为空）
 */
public record AgentChatRequest(
    String sessionId,
    String entrySource,
    String message,
    Map<String, Object> canvasSnapshot,
    List<Reference> references,
    List<Attachment> attachments,
    List<HistoryMessage> history,
    CreationSettings creationSettings,
    String skillId,
    List<String> skillIds,
    String settingGraphNodeId,
    Map<String, Object> settingGraphSkillSnapshot,
    String mode,
    String approvalMode,
    Map<String, Object> videoModelCapabilities,
    Map<String, Object> resumeQuestionPayload
) {

    /** 保留既有十五参数构造方式。 */
    public AgentChatRequest(String sessionId, String entrySource, String message, Map<String, Object> canvasSnapshot,
                            List<Reference> references, List<Attachment> attachments, List<HistoryMessage> history,
                            CreationSettings creationSettings, String skillId, List<String> skillIds,
                            String settingGraphNodeId, Map<String, Object> settingGraphSkillSnapshot,
                            String mode, String approvalMode, Map<String, Object> videoModelCapabilities) {
        this(sessionId, entrySource, message, canvasSnapshot, references, attachments, history, creationSettings,
                skillId, skillIds, settingGraphNodeId, settingGraphSkillSnapshot, mode, approvalMode,
                videoModelCapabilities, null);
    }

    /** 保留既有十四参数构造方式。 */
    public AgentChatRequest(String sessionId, String entrySource, String message, Map<String, Object> canvasSnapshot,
                            List<Reference> references, List<Attachment> attachments, List<HistoryMessage> history,
                            CreationSettings creationSettings, String skillId, String settingGraphNodeId,
                            Map<String, Object> settingGraphSkillSnapshot, String mode, String approvalMode,
                            Map<String, Object> videoModelCapabilities) {
        this(sessionId, entrySource, message, canvasSnapshot, references, attachments, history, creationSettings,
                skillId, null, settingGraphNodeId, settingGraphSkillSnapshot, mode, approvalMode, videoModelCapabilities, null);
    }

    /** 保留既有十三参数构造方式。 */
    public AgentChatRequest(String sessionId, String entrySource, String message, Map<String, Object> canvasSnapshot,
                            List<Reference> references, List<Attachment> attachments, List<HistoryMessage> history,
                            CreationSettings creationSettings, String skillId, String settingGraphNodeId,
                            Map<String, Object> settingGraphSkillSnapshot, String mode, String approvalMode) {
        this(sessionId, entrySource, message, canvasSnapshot, references, attachments, history, creationSettings,
                skillId, null, settingGraphNodeId, settingGraphSkillSnapshot, mode, approvalMode, null, null);
    }

    /** 保留既有十二参数构造方式。 */
    public AgentChatRequest(String sessionId, String entrySource, String message, Map<String, Object> canvasSnapshot,
                            List<Reference> references, List<Attachment> attachments, List<HistoryMessage> history,
                            CreationSettings creationSettings, String skillId, String settingGraphNodeId,
                            Map<String, Object> settingGraphSkillSnapshot, String mode) {
        this(sessionId, entrySource, message, canvasSnapshot, references, attachments, history, creationSettings,
                skillId, null, settingGraphNodeId, settingGraphSkillSnapshot, mode, null, null, null);
    }

    /** 保留既有九参数构造方式。 */
    public AgentChatRequest(String sessionId, String entrySource, String message, Map<String, Object> canvasSnapshot,
                            List<Reference> references, List<Attachment> attachments, List<HistoryMessage> history,
                            CreationSettings creationSettings, String skillId) {
        this(sessionId, entrySource, message, canvasSnapshot, references, attachments, history, creationSettings, skillId, null, null, null, null, null, null, null);
    }

    /** 判断是否 Chat 模式：跳过主Agent规划与提示词优化，直接执行生成工具。 */
    public boolean chatMode() {
        return "chat".equals(mode);
    }

    /**
     * 将入口来源转换为旧画布编排器使用的Profile名称。
     *
     * @return String 旧Profile名称
     */
    public String profile() {
        return switch (entrySource == null ? "" : entrySource) {
            case "imagePage" -> "generation";
            case "videoPage" -> "video";
            default -> "canvas";
        };
    }

    /**
     * 获取页面选择的模型编码，供旧画布编排器读取。
     *
     * @return String 模型编码
     */
    public String model() {
        return creationSettings == null ? null : creationSettings.model();
    }

    /**
     * 选中节点引用
     *
     * @param title String 节点标题
     * @param text  String 节点文本
     */
    public record Reference(String title, String text) {
    }

    /**
     * 附件（参考图等）
     *
     * @param url  String 文件URL
     * @param type String MIME类型
     * @param name String 文件名
     * @param storageKey String 后端媒体存储键
     * @param role String 工作流媒体业务角色
     */
    public record Attachment(String url, String type, String name, String storageKey, String role) {

        /**
         * 保留媒体角色扩展前的构造方式。
         *
         * @param url String 访问地址
         * @param type String MIME类型
         * @param name String 文件名
         * @param storageKey String 后端媒体存储键
         */
        public Attachment(String url, String type, String name, String storageKey) {
            this(url, type, name, storageKey, null);
        }
    }

    /**
     * 前端当前对话历史消息
     *
     * @param role String 角色：user | assistant
     * @param text String 消息文本
     */
    public record HistoryMessage(String role, String text) {
    }
}
