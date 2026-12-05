/**
 * @title        AgentSession.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  Agent 会话实体
 * @createTime   2026-06-27 10:00:00
 */
package com.novanovastudio.agent.dto;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * Agent 会话实体
 *
 * @param id             String 会话ID
 * @param userId         Long 用户ID
 * @param title          String 会话标题
 * @param profile        String 入口来源：canvas | imagePage | videoPage
 * @param messages       List<AgentMessage> 消息列表
 * @param skillIds       List<Long> 会话绑定的技能ID列表
 * @param timeline       List<AgentTimelineItem> 交错时间线项列表
 * @param suspendedState String ask_user 挂起断点状态 JSON，可为空
 * @param createdAt      OffsetDateTime 创建时间
 * @param updatedAt      OffsetDateTime 更新时间
 */
public record AgentSession(
    String id,
    Long userId,
    String title,
    String profile,
    List<AgentMessage> messages,
    List<Long> skillIds,
    List<AgentTimelineItem> timeline,
    String suspendedState,
    OffsetDateTime createdAt,
    OffsetDateTime updatedAt
) {

    /** 保留七参数构造方式，默认空技能列表与时间线。 */
    public AgentSession(String id, Long userId, String title, String profile, List<AgentMessage> messages,
                        OffsetDateTime createdAt, OffsetDateTime updatedAt) {
        this(id, userId, title, profile, messages, List.of(), List.of(), null, createdAt, updatedAt);
    }

    /** 保留八参数构造方式，默认空时间线与无挂起状态。 */
    public AgentSession(String id, Long userId, String title, String profile, List<AgentMessage> messages,
                        List<Long> skillIds, OffsetDateTime createdAt, OffsetDateTime updatedAt) {
        this(id, userId, title, profile, messages, skillIds, List.of(), null, createdAt, updatedAt);
    }

    /** 画布会话 */
    public static final String PROFILE_CANVAS = "canvas";
    /** 图片创作页会话 */
    public static final String PROFILE_IMAGE_PAGE = "imagePage";
    /** 视频创作页会话 */
    public static final String PROFILE_VIDEO_PAGE = "videoPage";
    /** 漫剧工作台制片助手会话 */
    public static final String PROFILE_COMIC_DRAMA = "comicDrama";
    /** 剧本工作台AI编剧助手会话 */
    public static final String PROFILE_SCRIPT = "script";
}
