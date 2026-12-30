/**
 * @title        AgentEvent.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  Agent SSE 事件数据结构
 * @createTime   2026-06-27 10:00:00
 */
package com.novanovastudio.agent.dto;

import java.util.Map;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.TokenUsageSummary;

/**
 * Agent SSE 事件数据结构
 *
 * @param type             String 事件类型
 * @param sessionId        String 会话ID
 * @param callId           String 工具调用ID
 * @param name             String 工具名
 * @param arguments        Map 工具参数
 * @param delta            String text-delta 时的增量文本
 * @param messageId        String AI消息ID
 * @param text             String AI最终消息文本
 * @param errorMessage     String 错误信息
 * @param thoughtId        String 思考过程ID
 * @param thoughtDelta     String 思考增量文本
 * @param thoughtDurationMs Integer 思考耗时毫秒
 * @param resultOk         Boolean 工具结果成功标志
 * @param resultMessage    String 工具结果消息
 * @param resultData       Map 工具结果数据
 * @param progress         Integer 进度百分比
 * @param taskId           String 关联任务ID
 * @param status           String 状态
 * @param action           AgentAction 前端交互动作
 * @param requestId        String 主Agent请求ID
 */
public record AgentEvent(
    String type,
    String sessionId,
    String callId,
    String name,
    Map<String, Object> arguments,
    String delta,
    String messageId,
    String text,
    String errorMessage,
    String thoughtId,
    String thoughtDelta,
    Integer thoughtDurationMs,
    Boolean resultOk,
    String resultMessage,
    Map<String, Object> resultData,
    Integer progress,
    String taskId,
    String status,
    AgentAction action,
    String requestId,
    SystemMessage systemMessage,
    TokenUsageSummary tokenUsage
) {

    /**
     * 兼容21参数构造，默认 tokenUsage 为空。
     */
    public AgentEvent(String type, String sessionId, String callId, String name, Map<String, Object> arguments,
                      String delta, String messageId, String text, String errorMessage, String thoughtId,
                      String thoughtDelta, Integer thoughtDurationMs, Boolean resultOk, String resultMessage,
                      Map<String, Object> resultData, Integer progress, String taskId, String status,
                      AgentAction action, String requestId, SystemMessage systemMessage) {
        this(type, sessionId, callId, name, arguments, delta, messageId, text, errorMessage, thoughtId,
                thoughtDelta, thoughtDurationMs, resultOk, resultMessage, resultData, progress, taskId, status,
                action, requestId, systemMessage, null);
    }

    /**
     * 兼容现有事件构造调用，默认不关联统一主Agent请求。
     *
     * @param type String 事件类型
     * @param sessionId String 会话ID
     * @param callId String 工具调用ID
     * @param name String 工具名称
     * @param arguments Map 工具参数
     * @param delta String 文本增量
     * @param messageId String 消息ID
     * @param text String 文本内容
     * @param errorMessage String 错误信息
     * @param thoughtId String 思考ID
     * @param thoughtDelta String 思考增量
     * @param thoughtDurationMs Integer 思考耗时
     * @param resultOk Boolean 工具结果状态
     * @param resultMessage String 工具结果说明
     * @param resultData Map 工具结果数据
     * @param progress Integer 进度
     * @param taskId String 关联任务ID
     * @param status String 状态
     * @param action AgentAction 前端动作
     */
    public AgentEvent(String type, String sessionId, String callId, String name, Map<String, Object> arguments,
                      String delta, String messageId, String text, String errorMessage, String thoughtId,
                      String thoughtDelta, Integer thoughtDurationMs, Boolean resultOk, String resultMessage,
                      Map<String, Object> resultData, Integer progress, String taskId, String status,
                      AgentAction action) {
        this(type, sessionId, callId, name, arguments, delta, messageId, text, errorMessage, thoughtId,
                thoughtDelta, thoughtDurationMs, resultOk, resultMessage, resultData, progress, taskId, status,
                action, null, null);
    }

    /**
     * 构造流式文本增量事件
     *
     * @param sessionId String 会话ID
     * @param messageId String AI消息ID，与 task-complete 使用同一ID，确保前端更新同一条消息
     * @param delta     String 增量文本
     * @return AgentEvent 文本增量事件
     */
    public static AgentEvent textDelta(String sessionId, String messageId, String delta) {
        return new AgentEvent("text-delta", sessionId, null, null, null, delta, messageId, null, null, null, null, null, null, null, null, null, null, null, null);
    }

    /**
     * 构造工具执行事件，要求前端执行画布操作
     *
     * @param sessionId String 会话ID
     * @param callId    String 工具调用ID
     * @param name      String 工具名
     * @param arguments Map 工具参数
     * @return AgentEvent 工具执行事件
     */
    public static AgentEvent toolExecute(String sessionId, String callId, String name, Map<String, Object> arguments) {
        return new AgentEvent("tool-execute", sessionId, callId, name, arguments, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
    }

    /**
     * 构造任务完成事件
     *
     * @param sessionId String 会话ID
     * @param messageId String AI消息ID
     * @param text      String AI最终消息文本
     * @return AgentEvent 任务完成事件
     */
    public static AgentEvent taskComplete(String sessionId, String messageId, String text) {
        return taskComplete(sessionId, messageId, text, null);
    }

    /**
     * 构造带前端交互动作的任务完成事件。
     *
     * @param sessionId String 会话ID
     * @param messageId String AI消息ID
     * @param text String AI最终消息文本
     * @param action AgentAction 前端交互动作，可为空
     * @return AgentEvent 任务完成事件
     */
    public static AgentEvent taskComplete(String sessionId, String messageId, String text, AgentAction action) {
        return new AgentEvent("task-complete", sessionId, null, null, null, null, messageId, text, null, null, null, null, null, null, null, null, null, null, action);
    }

    /**
     * 构造错误事件
     *
     * @param sessionId    String 会话ID
     * @param errorMessage String 错误信息
     * @return AgentEvent 错误事件
     */
    public static AgentEvent error(String sessionId, String errorMessage) {
        return new AgentEvent("error", sessionId, null, null, null, null, null, null, errorMessage, null, null, null, null, null, null, null, null, null, null);
    }

    /**
     * 构造思考过程增量事件
     *
     * @param sessionId String 会话ID
     * @param thoughtId String 思考ID
     * @param delta     String 增量文本
     * @return AgentEvent 思考增量事件
     */
    public static AgentEvent thoughtDelta(String sessionId, String thoughtId, String delta) {
        return new AgentEvent("thought-delta", sessionId, null, null, null, null, null, null, null, thoughtId, delta, null, null, null, null, null, null, null, null);
    }

    /**
     * 构造思考完成事件
     *
     * @param sessionId  String 会话ID
     * @param thoughtId  String 思考ID
     * @param durationMs int 思考耗时毫秒
     * @return AgentEvent 思考完成事件
     */
    public static AgentEvent thoughtComplete(String sessionId, String thoughtId, int durationMs) {
        return new AgentEvent("thought-complete", sessionId, null, null, null, null, null, null, null, thoughtId, null, durationMs, null, null, null, null, null, null, null);
    }

    /**
     * 构造生成进度事件
     *
     * @param sessionId String 会话ID
     * @param callId    String 工具调用ID
     * @param taskId    String 关联任务ID
     * @param progress  int 进度百分比
     * @param status    String 任务状态
     * @return AgentEvent 进度事件
     */
    public static AgentEvent progress(String sessionId, String callId, String taskId, int progress, String status) {
        return new AgentEvent("progress", sessionId, callId, null, null, null, null, null, null, null, null, null, null, null, null, progress, taskId, status, null);
    }

    /**
     * 构造工具执行结果事件
     *
     * @param sessionId String 会话ID
     * @param callId    String 工具调用ID
     * @param ok        boolean 是否成功
     * @param message   String 结果说明
     * @param data      Map 结果数据
     * @return AgentEvent 工具结果事件
     */
    public static AgentEvent toolResult(String sessionId, String callId, boolean ok, String message, Map<String, Object> data) {
        return new AgentEvent("tool-result", sessionId, callId, null, null, null, null, null, null, null, null, null, ok, message, data, null, null, null, null);
    }

    /**
     * 构造前端工具取消事件，用于服务端等待超时后中止对应浏览器任务。
     *
     * @param sessionId String 会话ID
     * @param callId String 工具调用ID
     * @param message String 取消原因
     * @return AgentEvent 工具取消事件
     */
    public static AgentEvent toolCancel(String sessionId, String callId, String message) {
        return new AgentEvent("tool-cancel", sessionId, callId, null, null, null, null, message, null,
                null, null, null, null, null, null, null, null, "canceled", null);
    }

    /**
     * 构造提示事件，用于向用户推送过程性提示（如模型不支持视频编辑时降级说明）。
     *
     * @param sessionId String 会话ID
     * @param message   String 提示文本
     * @return AgentEvent 提示事件
     */
    public static AgentEvent notice(String sessionId, String message) {
        return new AgentEvent("notice", sessionId, null, null, null, null, null, message, null, null, null, null, null, null, null, null, null, null, null);
    }

    /**
     * 构造会话已停止事件。
     *
     * @param sessionId String Agent 会话ID
     * @param message String 停止提示文本
     * @return AgentEvent 会话停止事件
     */
    public static AgentEvent canceled(String sessionId, String message) {
        return new AgentEvent("canceled", sessionId, null, null, null, null, null, message, null, null, null, null, null, null, null, null, null, null, null);
    }

    /**
     * 构造计划已创建事件。
     *
     * @param sessionId String 会话ID
     * @param planId String 计划ID
     * @param summary String 计划摘要
     * @param taskCount int 任务数量
     * @return AgentEvent 计划事件
     */
    public static AgentEvent planCreated(String sessionId, String planId, String summary, int taskCount) {
        return new AgentEvent("plan-created", sessionId, null, null, null, null, null, summary, null, null, null, null,
                null, null, Map.of("planId", planId, "summary", summary == null ? "" : summary, "taskCount", taskCount), null, null, "created", null);
    }

    /**
     * 构造计划任务状态事件。
     *
     * @param sessionId String 会话ID
     * @param planId String 计划ID
     * @param taskId String 计划任务ID
     * @param status String 任务状态
     * @param message String 状态说明
     * @return AgentEvent 计划任务状态事件
     */
    public static AgentEvent planTaskStatus(String sessionId, String planId, String taskId, String status, String message) {
        return new AgentEvent("plan-task-status", sessionId, taskId, null, null, null, null, message, null, null, null, null,
                null, null, Map.of("planId", planId, "taskId", taskId, "message", message == null ? "" : message), null, null, status, null);
    }

    /**
     * 构造提示词准备完成事件。
     *
     * @param sessionId String 会话ID
     * @param planId String 计划ID
     * @param taskId String 计划任务ID
     * @param strategy String 提示词策略
     * @return AgentEvent 提示词准备事件
     */
    public static AgentEvent promptPrepared(String sessionId, String planId, String taskId, String strategy) {
        return new AgentEvent("prompt-prepared", sessionId, taskId, null, null, null, null, "提示词已准备", null, null, null, null,
                null, null, Map.of("planId", planId, "taskId", taskId, "strategy", strategy), null, null, "prepared", null)
                .withSystemMessage(SystemMessage.of("system.promptPrepared"));
    }

    /**
     * 构造主Agent排队或领取状态事件。
     *
     * @param sessionId String 会话ID
     * @param requestId String 主Agent请求ID
     * @param status String queued或running
     * @param message String 状态说明
     * @return AgentEvent 排队状态事件
     */
    public static AgentEvent queueStatus(String sessionId, String requestId, String status, String message) {
        return new AgentEvent("queue-status", sessionId, null, null, null, null, null, message, null,
                null, null, null, null, null, null, null, null, status, null, requestId);
    }

    /**
     * 构造工作区创作文档变更事件（保存 / 修改 / 读取，关联已同步的画布文本节点）。
     *
     * @param sessionId    String 会话 ID
     * @param callId       String 工具调用 ID
     * @param action       String saved | updated | read
     * @param docKey       String 文档键
     * @param title        String 文档标题
     * @param docType      String 文档类型
     * @param canvasNodeId String 同步关联的画布文本节点 ID
     * @param byteSize     int 内容 UTF-8 字节数
     * @param lineCount    int 总行数
     * @param version      int 文档版本号
     * @return AgentEvent 文档产物事件
     */
    public static AgentEvent docArtifact(
            String sessionId,
            String callId,
            String action,
            String docKey,
            String title,
            String docType,
            String canvasNodeId,
            int byteSize,
            int lineCount,
            int version) {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("docKey", docKey == null ? "" : docKey);
        data.put("title", title == null ? "" : title);
        data.put("docType", docType == null ? "note" : docType);
        data.put("action", action == null ? "saved" : action);
        data.put("canvasNodeId", canvasNodeId == null ? "" : canvasNodeId);
        data.put("byteSize", byteSize);
        data.put("lineCount", lineCount);
        data.put("version", version);
        return new AgentEvent("doc-artifact", sessionId, callId, "doc_workspace", null, null, null,
                title, null, null, null, null, Boolean.TRUE, null, data, null, null, action, null);
    }

    /**
     * 构造工具批次聚合事件（用于前端折叠显示“已执行 N 个工具”）。
     *
     * @param sessionId String 会话 ID
     * @param batchId   String 批次 ID
     * @param status    String running | done | error
     * @param summary   String 展示摘要
     * @param tools     List<Map<String, Object>> 批次内工具列表
     * @return AgentEvent 工具批次事件
     */
    public static AgentEvent toolBatch(
            String sessionId,
            String batchId,
            String status,
            String summary,
            java.util.List<Map<String, Object>> tools) {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("batchId", batchId == null ? "" : batchId);
        data.put("summary", summary == null ? "" : summary);
        data.put("tools", tools == null ? java.util.List.of() : tools);
        return new AgentEvent("tool-batch", sessionId, batchId, "tool_batch", null, null, null,
                summary, null, null, null, null, !"error".equals(status), null, data, null, null, status, null);
    }

    /**
     * 构造 ask_user_questions 多步提问卡片事件。
     *
     * @param sessionId String 会话 ID
     * @param requestId String 请求 ID
     * @param callId    String 挂起工具调用 ID
     * @param questions java.util.List<Map<String, Object>> 问题列表
     * @return AgentEvent 多步提问事件
     */
    public static AgentEvent askUserQuestion(
            String sessionId,
            String requestId,
            String callId,
            java.util.List<Map<String, Object>> questions) {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("questions", questions == null ? java.util.List.of() : questions);
        return new AgentEvent("ask-user-question", sessionId, callId, "ask_user_questions", null, null, null,
                null, null, null, null, null, null, null, data, null, null, "waiting_user", null, requestId);
    }

    /**
     * 返回携带指定主Agent请求ID的事件副本。
     *
     * @param value String 主Agent请求ID
     * @return AgentEvent 新事件
     */
    public AgentEvent withRequestId(String value) {
        if (value == null || value.equals(requestId)) {
            return this;
        }
        return new AgentEvent(type, sessionId, callId, name, arguments, delta, messageId, text, errorMessage,
                thoughtId, thoughtDelta, thoughtDurationMs, resultOk, resultMessage, resultData, progress, taskId,
                status, action, value, systemMessage, tokenUsage);
    }

    /**
     * 创建带请求归属、尚未绑定系统说明的事件。
     * @param type String 事件类型
     * @param sessionId String 会话ID
     * @param callId String 工具调用ID
     * @param name String 工具名称
     * @param arguments Map 工具参数
     * @param delta String 文本增量
     * @param messageId String 消息ID
     * @param text String 文本
     * @param errorMessage String 错误诊断
     * @param thoughtId String 思考ID
     * @param thoughtDelta String 思考增量
     * @param thoughtDurationMs Integer 思考耗时
     * @param resultOk Boolean 执行结果
     * @param resultMessage String 结果说明
     * @param resultData Map 结果数据
     * @param progress Integer 进度
     * @param taskId String 任务ID
     * @param status String 状态
     * @param action AgentAction 交互动作
     * @param requestId String 请求ID
     */
    public AgentEvent(String type, String sessionId, String callId, String name, Map<String, Object> arguments,
                      String delta, String messageId, String text, String errorMessage, String thoughtId,
                      String thoughtDelta, Integer thoughtDurationMs, Boolean resultOk, String resultMessage,
                      Map<String, Object> resultData, Integer progress, String taskId, String status,
                      AgentAction action, String requestId) {
        this(type, sessionId, callId, name, arguments, delta, messageId, text, errorMessage, thoughtId,
                thoughtDelta, thoughtDurationMs, resultOk, resultMessage, resultData, progress, taskId, status, action, requestId, null);
    }

    /**
     * 绑定语言中立系统说明，模型生成的文本和工具参数保持原样。
     * @param message SystemMessage 系统消息
     * @return AgentEvent 新事件
     */
    public AgentEvent withSystemMessage(SystemMessage message) {
        return new AgentEvent(type, sessionId, callId, name, arguments, delta, messageId, text, errorMessage,
                thoughtId, thoughtDelta, thoughtDurationMs, resultOk, resultMessage, resultData, progress, taskId,
                status, action, requestId, message, tokenUsage);
    }

    /**
     * 构造漫剧异步操作实时事件（拆镜头、合成提示词），不绑定对话 requestId 以免干扰聊天流路由。
     *
     * @param type String 事件类型：comic-drama-op-init / item / stream / complete
     * @param sessionId String 项目助手会话ID
     * @param operationId String 异步操作ID
     * @param payload Map 事件载荷
     * @return AgentEvent 漫剧异步操作事件
     */
    public static AgentEvent comicDramaOperation(String type, String sessionId, String operationId, Map<String, Object> payload) {
        return new AgentEvent(type, sessionId, null, null, null, null, null, null, null, null, null, null,
                null, null, payload, null, operationId, null, null, null, null, null);
    }

    /**
     * 绑定本轮 Token 与积分消耗汇总。
     */
    public AgentEvent withTokenUsage(TokenUsageSummary usage) {
        if (usage == null) {
            return this;
        }
        return new AgentEvent(type, sessionId, callId, name, arguments, delta, messageId, text, errorMessage,
                thoughtId, thoughtDelta, thoughtDurationMs, resultOk, resultMessage, resultData, progress, taskId,
                status, action, requestId, systemMessage, usage);
    }

    /**
     * 在订阅边界生成用户当前语言的系统说明。
     * @param locale java.util.Locale 当前订阅语言
     * @return AgentEvent 当前语言事件
     */
    public AgentEvent withLocale(java.util.Locale locale) {
        SystemMessage message = systemMessage;
        if (message == null && "canceled".equals(type)) message = SystemMessage.of("system.taskCanceled");
        if (message == null && "queue-status".equals(type)) message = SystemMessage.of("queued".equals(status) ? "system.queued" : "system.running");
        if (message == null && "error".equals(type)) message = SystemMessage.of("system.executionFailed", errorMessage);
        AgentAction translatedAction = action == null ? null : action.withLocale(locale);
        if (message == null && translatedAction == null) return this;
        String translated = message == null ? null : message.render(locale);
        Map<String, Object> translatedData = resultData;
        if (message != null && "plan-task-status".equals(type) && resultData != null) {
            translatedData = new java.util.LinkedHashMap<>(resultData);
            translatedData.put("message", translated);
        }
        boolean messageIsText = "canceled".equals(type) || "queue-status".equals(type) || "plan-task-status".equals(type)
                || "task-complete".equals(type) || "prompt-prepared".equals(type) || "notice".equals(type) || "tool-cancel".equals(type);
        return new AgentEvent(type, sessionId, callId, name, arguments, delta, messageId,
                translated != null && messageIsText ? translated : text, translated != null && "error".equals(type) ? translated : errorMessage,
                thoughtId, thoughtDelta, thoughtDurationMs, resultOk, translated != null && "tool-result".equals(type) ? translated : resultMessage,
                translatedData, progress, taskId, status, translatedAction, requestId, message, tokenUsage);
    }

}
