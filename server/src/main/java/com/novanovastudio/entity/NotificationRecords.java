package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import lombok.Data;

/**
 * @title        NotificationRecords.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  系统公告持久化记录实体
 * @createTime   2026-06-26 10:00:00
 */
public final class NotificationRecords {

    private NotificationRecords() {
    }

    /** 公告状态：草稿 */
    public static final int STATUS_DRAFT = 0;

    /** 公告状态：已发布 */
    public static final int STATUS_PUBLISHED = 1;

    /** 公告优先级：普通 */
    public static final String PRIORITY_NORMAL = "normal";

    /** 公告优先级：高 */
    public static final String PRIORITY_HIGH = "high";

    /** 通知类型：系统公告 */
    public static final String TYPE_ANNOUNCEMENT = "announcement";

    /** 通知类型：顶部横幅通知 */
    public static final String TYPE_BANNER = "banner";

    /** 横幅跳转类型：试用 */
    public static final String BANNER_ACTION_TRIAL = "trial";

    /** 横幅跳转类型：充值 */
    public static final String BANNER_ACTION_RECHARGE = "recharge";

    /**
     * 系统公告记录
     */
    @Data
    public static class SystemNotificationRecord {

        /** 主键ID */
        private Long id;

        /** 通知类型：announcement 系统公告，banner 顶部横幅通知 */
        private String notificationType;

        /** 横幅跳转类型：trial 试用，recharge 充值 */
        private String bannerActionType;

        /** 横幅倒计时结束时间 */
        private OffsetDateTime countdownEndAt;

        /** 公告标题 */
        private String title;

        /** 公告内容 */
        private String content;

        /** 公告图片地址，可与标题、正文任意组合 */
        private String imageUrl;

        /** 引导按钮文案，为空且配置了跳转路径时默认显示「去试一试」 */
        private String actionLabel;

        /** 点击引导按钮或图片后跳转的站内路径 */
        private String targetPath;

        /** 跳转后自动预选的模型标识（channelId::modelName） */
        private String targetModel;

        /** 优先级：normal/high */
        private String priority;

        /** 状态：0草稿，1已发布 */
        private Integer status;

        /** 发布时间 */
        private OffsetDateTime publishedAt;

        /** 创建人用户ID */
        private Long createdBy;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }

    /**
     * 用户公告已读记录
     */
    @Data
    public static class UserNotificationReadRecord {

        /** 主键ID */
        private Long id;

        /** 用户ID */
        private Long userId;

        /** 公告ID */
        private Long notificationId;

        /** 阅读时间 */
        private OffsetDateTime readAt;
    }
}
