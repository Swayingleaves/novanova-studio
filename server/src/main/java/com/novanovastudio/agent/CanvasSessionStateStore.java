package com.novanovastudio.agent;

import io.agentscope.core.state.AgentState;
import io.agentscope.core.state.InMemoryAgentStateStore;
import io.agentscope.core.util.JsonUtils;
import org.springframework.util.StringUtils;

/**
 * 画布 Agent 断点状态存储桥接器。
 * <p>
 * 基于 AgentScope {@link InMemoryAgentStateStore}，在挂起时导出 {@code agent_state} JSON
 * 写入数据库 {@code agent_session.suspended_state}，在用户提交提问卡片回答时原样恢复，
 * 使 ReAct 循环可在任意多步中间暂停并在重启后无缝续跑。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-05 23:00
 */
public class CanvasSessionStateStore extends InMemoryAgentStateStore {

    private static final String AGENT_STATE_KEY = "agent_state";

    /**
     * 构造状态存储，可从持久化 JSON 预装载上次挂起的 AgentState。
     *
     * @param userId             String 用户 ID 字符串
     * @param sessionId          String 会话 ID
     * @param persistedStateJson String 上次挂起导出的 AgentState JSON，可为空
     */
    public CanvasSessionStateStore(String userId, String sessionId, String persistedStateJson) {
        if (StringUtils.hasText(persistedStateJson)) {
            AgentState restored = JsonUtils.getJsonCodec().fromJson(persistedStateJson, AgentState.class);
            if (restored != null) {
                save(userId, sessionId, AGENT_STATE_KEY, restored);
            }
        }
    }

    /**
     * 导出指定会话当前保存的 AgentState JSON，供写入数据库断点字段。
     *
     * @param userId    String 用户 ID 字符串
     * @param sessionId String 会话 ID
     * @return String 序列化后的 AgentState JSON；不存在时返回 null
     */
    public String exportAgentStateJson(String userId, String sessionId) {
        return get(userId, sessionId, AGENT_STATE_KEY, AgentState.class)
                .map(state -> JsonUtils.getJsonCodec().toJson(state))
                .orElse(null);
    }
}
