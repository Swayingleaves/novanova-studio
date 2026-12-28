package com.novanovastudio.repository;

import com.novanovastudio.entity.NotificationRecords;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        NotificationRepository.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  系统公告持久化仓储
 * @createTime   2026-06-26 10:00:00
 */
@Repository
@RequiredArgsConstructor
public class NotificationRepository {

    private static final String NOTIFICATION_COLUMNS = """
            id, notification_type, banner_action_type, countdown_end_at,
            title, content, image_url, action_label, target_path, target_model,
            priority, status, published_at, created_by, created_at, updated_at
            """;

    private final DatabaseClient databaseClient;

    /**
     * 查询所有公告与横幅通知（管理员用）
     *
     * @return Flux<SystemNotificationRecord> 通知列表
     */
    public Flux<NotificationRecords.SystemNotificationRecord> listAllNotifications() {
        return listAllNotifications(null);
    }

    /**
     * 按类型查询公告与横幅通知（管理员用）
     *
     * @param notificationType String 可选通知类型：announcement/banner
     * @return Flux<SystemNotificationRecord> 通知列表
     */
    public Flux<NotificationRecords.SystemNotificationRecord> listAllNotifications(String notificationType) {
        if (StringUtils.hasText(notificationType)) {
            return databaseClient.sql("SELECT " + NOTIFICATION_COLUMNS + """
                    FROM system_notifications
                    WHERE notification_type = :notificationType
                      AND target_user_id IS NULL
                    ORDER BY created_at DESC, id DESC
                    """)
                    .bind("notificationType", notificationType.trim())
                    .map((row, metadata) -> mapNotificationRow(row))
                    .all();
        }
        return databaseClient.sql("SELECT " + NOTIFICATION_COLUMNS + """
                FROM system_notifications
                WHERE target_user_id IS NULL
                ORDER BY created_at DESC, id DESC
                """)
                .map((row, metadata) -> mapNotificationRow(row))
                .all();
    }

    /**
     * 查询已发布的系统公告（仅公告类型，不含顶部横幅），含广播公告及定向发给当前用户的个人通知。
     *
     * @param userId Long 用户ID
     * @return Flux<SystemNotificationRecord> 公告列表
     */
    public Flux<NotificationRecords.SystemNotificationRecord> listPublishedNotifications(Long userId) {
        return databaseClient.sql("SELECT " + NOTIFICATION_COLUMNS + """
                FROM system_notifications
                WHERE status = 1 AND notification_type = 'announcement'
                  AND (target_user_id IS NULL OR (target_user_id = :userId AND team_id = current_team_id()))
                ORDER BY published_at DESC, id DESC
                """).bind("userId", userId).map((row, metadata) -> mapNotificationRow(row)).all();
    }

    /**
     * 查询已发布的顶部横幅通知（公开读取，按发布时间倒序）
     *
     * @return Flux<SystemNotificationRecord> 横幅通知列表
     */
    public Flux<NotificationRecords.SystemNotificationRecord> listPublishedBanners() {
        return databaseClient.sql("SELECT " + NOTIFICATION_COLUMNS + """
                FROM system_notifications
                WHERE status = 1 AND notification_type = 'banner'
                  AND target_user_id IS NULL
                ORDER BY published_at DESC, id DESC
                """).map((row, metadata) -> mapNotificationRow(row)).all();
    }

    /**
     * 查询用户已读的公告ID列表
     *
     * @param userId Long 用户ID
     * @return Flux<Long> 已读公告ID列表
     */
    public Flux<Long> listReadNotificationIds(Long userId) {
        return databaseClient.sql("""
                SELECT notification_id FROM user_notification_reads WHERE user_id = :userId
                """).bind("userId", userId).map((row, metadata) -> row.get("notification_id", Long.class)).all();
    }

    /**
     * 创建公告或横幅通知
     *
     * @param record SystemNotificationRecord 通知记录
     * @return Mono<Long> 记录ID
     */
    public Mono<Long> createNotification(NotificationRecords.SystemNotificationRecord record) {
        String notificationType = StringUtils.hasText(record.getNotificationType())
                ? record.getNotificationType().trim()
                : NotificationRecords.TYPE_ANNOUNCEMENT;
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO system_notifications(
                    notification_type, banner_action_type, countdown_end_at,
                    title, content, image_url, action_label, target_path, target_model,
                    priority, status, created_by
                )
                VALUES (
                    :notificationType, :bannerActionType, :countdownEndAt,
                    :title, :content, :imageUrl, :actionLabel, :targetPath, :targetModel,
                    :priority, 0, :createdBy
                )
                """)
                .bind("notificationType", notificationType)
                .bind("title", record.getTitle() == null ? "" : record.getTitle())
                .bind("content", record.getContent() == null ? "" : record.getContent())
                .bind("priority", record.getPriority() == null ? "normal" : record.getPriority())
                .bind("createdBy", record.getCreatedBy());
        spec = bindNullableString(spec, "bannerActionType", record.getBannerActionType());
        spec = bindNullableTimestamp(spec, "countdownEndAt", record.getCountdownEndAt());
        spec = bindNullableString(spec, "imageUrl", record.getImageUrl());
        spec = bindNullableString(spec, "actionLabel", record.getActionLabel());
        spec = bindNullableString(spec, "targetPath", record.getTargetPath());
        spec = bindNullableString(spec, "targetModel", record.getTargetModel());
        return spec.fetch()
                .rowsUpdated()
                .then(databaseClient.sql("SELECT LASTVAL()").map((row, metadata) -> row.get(0, Long.class)).one());
    }

    /**
     * 更新公告（兼容不传递横幅字段的调用方）
     *
     * @param id Long 公告ID
     * @param title String 标题
     * @param content String 内容
     * @param imageUrl String 图片地址，可为null
     * @param actionLabel String 引导按钮文案，可为null
     * @param targetPath String 站内跳转路径，可为null
     * @param targetModel String 预选模型标识，可为null
     * @return Mono<Void>
     */
    public Mono<Void> updateNotification(
            Long id, String title, String content, String imageUrl,
            String actionLabel, String targetPath, String targetModel) {
        return updateNotification(id, title, content, imageUrl, actionLabel, targetPath, targetModel, null, null);
    }

    /**
     * 更新公告或横幅通知（已发布和草稿均可编辑）
     *
     * @param id Long 记录ID
     * @param title String 标题或横幅文案
     * @param content String 内容
     * @param imageUrl String 图片地址，可为null
     * @param actionLabel String 引导按钮文案，可为null
     * @param targetPath String 站内跳转路径，可为null
     * @param targetModel String 预选模型标识，可为null
     * @param bannerActionType String 横幅跳转类型，可为null
     * @param countdownEndAt OffsetDateTime 横幅倒计时结束时间，可为null
     * @return Mono<Void>
     */
    public Mono<Void> updateNotification(
            Long id, String title, String content, String imageUrl,
            String actionLabel, String targetPath, String targetModel,
            String bannerActionType, OffsetDateTime countdownEndAt) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                UPDATE system_notifications
                SET title = :title,
                    content = :content,
                    image_url = :imageUrl,
                    action_label = :actionLabel,
                    target_path = :targetPath,
                    target_model = :targetModel,
                    banner_action_type = :bannerActionType,
                    countdown_end_at = :countdownEndAt,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :id
                """)
                .bind("id", id)
                .bind("title", title == null ? "" : title)
                .bind("content", content == null ? "" : content);
        spec = bindNullableString(spec, "imageUrl", imageUrl);
        spec = bindNullableString(spec, "actionLabel", actionLabel);
        spec = bindNullableString(spec, "targetPath", targetPath);
        spec = bindNullableString(spec, "targetModel", targetModel);
        spec = bindNullableString(spec, "bannerActionType", bannerActionType);
        spec = bindNullableTimestamp(spec, "countdownEndAt", countdownEndAt);
        return spec.fetch().rowsUpdated().then();
    }

    /**
     * 发布公告或横幅通知
     *
     * @param id Long 公告ID
     * @return Mono<Void>
     */
    public Mono<Void> publishNotification(Long id) {
        return databaseClient.sql("""
                UPDATE system_notifications SET status = 1, published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE id = :id AND status = 0
                """).bind("id", id).fetch().rowsUpdated().then();
    }

    /**
     * 删除公告或横幅通知，并仅在主记录实际被删除后清理对应已读记录。
     *
     * @param id Long 通知ID
     * @return Mono<Long> 实际删除的通知ID，不存在或受行级权限限制时为空
     */
    public Mono<Long> deleteNotification(Long id) {
        return databaseClient.sql("""
                WITH deleted AS (
                    DELETE FROM system_notifications
                    WHERE id = :id
                    RETURNING id
                ), deleted_reads AS (
                    DELETE FROM user_notification_reads
                    WHERE notification_id IN (SELECT id FROM deleted)
                )
                SELECT id FROM deleted
                """).bind("id", id).map((row, metadata) -> row.get("id", Long.class)).one();
    }

    /**
     * 标记公告为已读
     *
     * @param userId Long 用户ID
     * @param notificationId Long 公告ID
     * @return Mono<Void>
     */
    public Mono<Void> markAsRead(Long userId, Long notificationId) {
        return databaseClient.sql("""
                INSERT INTO user_notification_reads(user_id, notification_id)
                VALUES (:userId, :notificationId)
                ON CONFLICT (team_id, user_id, notification_id) DO NOTHING
                """).bind("userId", userId).bind("notificationId", notificationId).fetch().rowsUpdated().then();
    }

    /**
     * 创建一条定向发给单个用户的已发布个人通知。
     *
     * @param targetUserId 目标用户ID
     * @param createdBy 创建人用户ID
     * @param title 通知标题
     * @param content 通知正文
     * @param actionLabel 引导按钮文案
     * @param targetPath 站内跳转路径
     * @return Mono<Long> 新通知ID
     */
    public Mono<Long> createPersonalNotification(long targetUserId, long createdBy, String title, String content, String actionLabel, String targetPath) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO system_notifications(
                    notification_type, title, content, action_label, target_path,
                    priority, status, published_at, created_by, target_user_id
                )
                VALUES (
                    'announcement', :title, :content, :actionLabel, :targetPath,
                    'normal', 1, CURRENT_TIMESTAMP, :createdBy, :targetUserId
                )
                """)
                .bind("title", title == null ? "" : title)
                .bind("content", content == null ? "" : content)
                .bind("createdBy", createdBy)
                .bind("targetUserId", targetUserId);
        spec = bindNullableString(spec, "actionLabel", actionLabel);
        spec = bindNullableString(spec, "targetPath", targetPath);
        return spec.fetch()
                .rowsUpdated()
                .then(databaseClient.sql("SELECT LASTVAL()").map((row, metadata) -> row.get(0, Long.class)).one());
    }

    /**
     * 标记用户的所有已发布公告（含本空间个人通知）为已读。
     *
     * @param userId Long 用户ID
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> markAllAsRead(Long userId) {
        return databaseClient.sql("""
                INSERT INTO user_notification_reads(user_id, notification_id)
                SELECT :userId, notifications.id
                FROM system_notifications notifications
                WHERE notifications.status = 1 AND notifications.notification_type = 'announcement'
                  AND (notifications.target_user_id IS NULL OR (notifications.target_user_id = :userId AND notifications.team_id = current_team_id()))
                ON CONFLICT (team_id, user_id, notification_id) DO NOTHING
                """).bind("userId", userId).fetch().rowsUpdated().then();
    }

    private DatabaseClient.GenericExecuteSpec bindNullableString(
            DatabaseClient.GenericExecuteSpec spec, String name, String value) {
        return value == null ? spec.bindNull(name, String.class) : spec.bind(name, value);
    }

    private DatabaseClient.GenericExecuteSpec bindNullableTimestamp(
            DatabaseClient.GenericExecuteSpec spec, String name, OffsetDateTime value) {
        return value == null ? spec.bindNull(name, OffsetDateTime.class) : spec.bind(name, value);
    }

    /**
     * 将数据库行映射为公告持久化记录。
     *
     * @param row io.r2dbc.spi.Row 数据库行
     * @return SystemNotificationRecord 公告记录
     */
    private NotificationRecords.SystemNotificationRecord mapNotificationRow(io.r2dbc.spi.Row row) {
        NotificationRecords.SystemNotificationRecord record = new NotificationRecords.SystemNotificationRecord();
        record.setId(row.get("id", Long.class));
        String type = row.get("notification_type", String.class);
        record.setNotificationType(StringUtils.hasText(type) ? type : NotificationRecords.TYPE_ANNOUNCEMENT);
        record.setBannerActionType(row.get("banner_action_type", String.class));
        record.setCountdownEndAt(row.get("countdown_end_at", OffsetDateTime.class));
        record.setTitle(row.get("title", String.class));
        record.setContent(row.get("content", String.class));
        record.setImageUrl(row.get("image_url", String.class));
        record.setActionLabel(row.get("action_label", String.class));
        record.setTargetPath(row.get("target_path", String.class));
        record.setTargetModel(row.get("target_model", String.class));
        record.setPriority(row.get("priority", String.class));
        record.setStatus(row.get("status", Integer.class));
        record.setPublishedAt(row.get("published_at", OffsetDateTime.class));
        record.setCreatedBy(row.get("created_by", Long.class));
        record.setCreatedAt(row.get("created_at", OffsetDateTime.class));
        record.setUpdatedAt(row.get("updated_at", OffsetDateTime.class));
        return record;
    }
}
