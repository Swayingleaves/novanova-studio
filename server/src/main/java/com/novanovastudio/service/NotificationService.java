package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.NotificationDtos;
import com.novanovastudio.entity.NotificationRecords;
import com.novanovastudio.repository.NotificationRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        NotificationService.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  系统公告与横幅通知服务
 * @createTime   2026-06-26 10:00:00
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationService {

    /** 公告标题与横幅文案最大长度。 */
    private static final int MAX_TITLE_LENGTH = 200;

    /** 公告图片地址最大长度。 */
    private static final int MAX_IMAGE_URL_LENGTH = 2048;

    /** 引导按钮文案最大长度。 */
    private static final int MAX_ACTION_LABEL_LENGTH = 32;

    /** 跳转路径与预选模型标识最大长度。 */
    private static final int MAX_TARGET_FIELD_LENGTH = 255;

    /** 横幅充值固定目标路径。 */
    private static final String RECHARGE_TARGET_PATH = "/credits/purchase";

    private final NotificationRepository repository;
    private final CurrentUserProvider currentUserProvider;

    /** 私有存储桶读地址签发。 */
    @Autowired(required = false)
    private MediaAccessService mediaAccessService;

    /**
     * 查询所有公告与横幅通知（管理员用，支持按类型筛选）
     *
     * @param notificationType String 可选通知类型：announcement/banner
     * @return Mono<List<NotificationItem>> 通知列表
     */
    public Mono<List<NotificationDtos.NotificationItem>> listAllNotifications(String notificationType) {
        String normalizedType = normalizeOptionalFilterType(notificationType);
        Flux<NotificationRecords.SystemNotificationRecord> source = normalizedType == null
                ? repository.listAllNotifications()
                : repository.listAllNotifications(normalizedType);
        return source.concatMap(record -> toSignedItem(record, false)).collectList();
    }

    /**
     * 查询所有公告与横幅通知（管理员用）
     *
     * @return Mono<List<NotificationItem>> 通知列表
     */
    public Mono<List<NotificationDtos.NotificationItem>> listAllNotifications() {
        return listAllNotifications(null);
    }

    /**
     * 查询用户系统公告（仅已发布公告类型，附带已读状态）
     *
     * @return Mono<List<NotificationItem>> 公告列表
     */
    public Mono<List<NotificationDtos.NotificationItem>> listUserNotifications() {
        return currentUserProvider.currentUserId().flatMap(userId ->
                Mono.zip(
                        repository.listPublishedNotifications(userId).collectList(),
                        repository.listReadNotificationIds(userId).collectList()
                ).flatMap(tuple -> {
                    Set<Long> readIds = tuple.getT2().stream().collect(Collectors.toSet());
                    return Flux.fromIterable(tuple.getT1())
                            .concatMap(record -> toSignedItem(record, readIds.contains(record.getId())))
                            .collectList();
                })
        );
    }

    /**
     * 查询已发布的顶部横幅通知（公开接口，未登录用户也可访问）
     *
     * @return Mono<List<NotificationItem>> 横幅通知列表
     */
    public Mono<List<NotificationDtos.NotificationItem>> listPublishedBanners() {
        return repository.listPublishedBanners()
                .concatMap(record -> toSignedItem(record, false))
                .collectList();
    }

    /**
     * 创建公告或横幅通知。
     *
     * @param request CreateNotificationRequest 创建请求
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> createNotification(NotificationDtos.CreateNotificationRequest request) {
        NormalizedPayload payload = normalizeAndValidate(
                request == null ? null : request.notificationType(),
                request == null ? null : request.title(),
                request == null ? null : request.content(),
                request == null ? null : request.imageUrl(),
                request == null ? null : request.actionLabel(),
                request == null ? null : request.targetPath(),
                request == null ? null : request.targetModel(),
                request == null ? null : request.bannerActionType(),
                request == null ? null : request.countdownEndAt());
        return currentUserProvider.currentUserId().flatMap(userId -> {
            NotificationRecords.SystemNotificationRecord record = new NotificationRecords.SystemNotificationRecord();
            record.setNotificationType(payload.notificationType());
            record.setBannerActionType(payload.bannerActionType());
            record.setCountdownEndAt(payload.countdownEndAt());
            record.setTitle(payload.title());
            record.setContent(payload.content());
            record.setImageUrl(payload.imageUrl());
            record.setActionLabel(payload.actionLabel());
            record.setTargetPath(payload.targetPath());
            record.setTargetModel(payload.targetModel());
            record.setPriority(request == null || !StringUtils.hasText(request.priority()) ? "normal" : request.priority().trim());
            record.setCreatedBy(userId);
            return repository.createNotification(record).then();
        }).doOnSuccess(ignored -> log.info("创建{}成功", NotificationRecords.TYPE_BANNER.equals(payload.notificationType()) ? "横幅通知" : "公告"));
    }

    /**
     * 更新公告或横幅通知。
     *
     * @param request UpdateNotificationRequest 更新请求
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> updateNotification(NotificationDtos.UpdateNotificationRequest request) {
        if (request == null || request.id() == null || request.id() <= 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "公告标识无效"));
        }
        NormalizedPayload payload = normalizeAndValidate(
                request.notificationType(),
                request.title(),
                request.content(),
                request.imageUrl(),
                request.actionLabel(),
                request.targetPath(),
                request.targetModel(),
                request.bannerActionType(),
                request.countdownEndAt());
        return repository.updateNotification(
                        request.id(),
                        payload.title(),
                        payload.content(),
                        payload.imageUrl(),
                        payload.actionLabel(),
                        payload.targetPath(),
                        payload.targetModel(),
                        payload.bannerActionType(),
                        payload.countdownEndAt())
                .doOnSuccess(ignored -> log.info("更新{}成功: id={}", NotificationRecords.TYPE_BANNER.equals(payload.notificationType()) ? "横幅通知" : "公告", request.id()));
    }

    /**
     * 更新公告（兼容不携带横幅字段的方法签名）。
     *
     * @param id Long 公告ID
     * @param title String 标题
     * @param content String 内容
     * @param imageUrl String 图片地址，可为null
     * @param actionLabel String 引导按钮文案，可为null
     * @param targetPath String 站内跳转路径，可为null
     * @param targetModel String 预选模型标识，可为null
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> updateNotification(
            Long id, String title, String content, String imageUrl,
            String actionLabel, String targetPath, String targetModel) {
        return updateNotification(new NotificationDtos.UpdateNotificationRequest(
                id, title, content, imageUrl, actionLabel, targetPath, targetModel));
    }

    /**
     * 兼容旧更新公告方法签名（不携带引导跳转参数）。
     *
     * @param id Long 公告ID
     * @param title String 标题
     * @param content String 内容
     * @param imageUrl String 图片地址，可为null
     * @return Mono<Void>
     */
    public Mono<Void> updateNotification(Long id, String title, String content, String imageUrl) {
        return updateNotification(id, title, content, imageUrl, null, null, null);
    }

    /**
     * 兼容旧更新公告方法签名（不携带图片地址）。
     *
     * @param id Long 公告ID
     * @param title String 标题
     * @param content String 内容
     * @return Mono<Void>
     */
    public Mono<Void> updateNotification(Long id, String title, String content) {
        return updateNotification(id, title, content, null);
    }

    /**
     * 发布公告或横幅通知
     *
     * @param id Long 公告ID
     * @return Mono<Void>
     */
    public Mono<Void> publishNotification(Long id) {
        return repository.publishNotification(id)
                .doOnSuccess(ignored -> log.info("发布通知成功: id={}", id));
    }

    /**
     * 删除公告或横幅通知，删除后管理员和用户均不再可见。
     *
     * @param id Long 通知ID
     * @return Mono<Void>
     */
    public Mono<Void> deleteNotification(Long id) {
        if (id == null || id <= 0) {
            return Mono.error(new BusinessException(ErrorCode.PARAM_INVALID, "通知标识无效"));
        }
        return repository.deleteNotification(id)
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.RESOURCE_NOT_FOUND, "公告或横幅通知不存在或无权删除")))
                .doOnSuccess(deletedId -> log.info("删除通知成功: id={}", deletedId))
                .then();
    }

    /**
     * 标记公告为已读
     *
     * @param request ReadNotificationRequest 请求
     * @return Mono<Void>
     */
    public Mono<Void> markAsRead(NotificationDtos.ReadNotificationRequest request) {
        return currentUserProvider.currentUserId().flatMap(userId ->
                repository.markAsRead(userId, request.notificationId())
        ).doOnSuccess(ignored -> log.info("标记公告已读: id={}", request.notificationId()));
    }

    /**
     * 标记当前用户的全部已发布公告为已读。
     *
     * @return Mono<Void> 操作完成信号
     */
    public Mono<Void> markAllAsRead() {
        return currentUserProvider.currentUserId()
                .flatMap(repository::markAllAsRead)
                .doOnSuccess(ignored -> log.info("标记全部公告已读"));
    }

    private String normalizeOptionalFilterType(String notificationType) {
        String normalized = normalizeOptionalText(notificationType);
        if (normalized == null) {
            return null;
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (!NotificationRecords.TYPE_ANNOUNCEMENT.equals(lower) && !NotificationRecords.TYPE_BANNER.equals(lower)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "消息类型筛选参数无效");
        }
        return lower;
    }

    /**
     * 统一规范化并校验公告与横幅通知字段，避免创建与更新校验逻辑分叉。
     */
    private NormalizedPayload normalizeAndValidate(
            String rawType,
            String rawTitle,
            String rawContent,
            String rawImageUrl,
            String rawActionLabel,
            String rawTargetPath,
            String rawTargetModel,
            String rawBannerActionType,
            String rawCountdownEndAt) {
        String notificationType = normalizeNotificationType(rawType);
        String title = normalizeText(rawTitle);
        String content = normalizeText(rawContent);
        String imageUrl = normalizeOptionalText(rawImageUrl);
        String actionLabel = normalizeOptionalText(rawActionLabel);
        String targetPath = normalizeOptionalText(rawTargetPath);
        String targetModel = normalizeOptionalText(rawTargetModel);

        if (title.length() > MAX_TITLE_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "标题或文案不能超过 " + MAX_TITLE_LENGTH + " 个字符");
        }
        if (actionLabel != null && actionLabel.length() > MAX_ACTION_LABEL_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "引导按钮文案不能超过 " + MAX_ACTION_LABEL_LENGTH + " 个字符");
        }
        if (targetModel != null && targetModel.length() > MAX_TARGET_FIELD_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "预选模型标识过长");
        }

        if (NotificationRecords.TYPE_BANNER.equals(notificationType)) {
            if (!StringUtils.hasText(title)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "横幅通知文案不能为空");
            }
            String bannerActionType = normalizeBannerActionType(rawBannerActionType);
            OffsetDateTime countdownEndAt = parseOptionalTimestamp(rawCountdownEndAt);
            if (NotificationRecords.BANNER_ACTION_RECHARGE.equals(bannerActionType)) {
                return new NormalizedPayload(
                        notificationType, bannerActionType, countdownEndAt,
                        title, "", null, actionLabel, RECHARGE_TARGET_PATH, null);
            }
            validateRelativeTargetPath(targetPath, true);
            return new NormalizedPayload(
                    notificationType, bannerActionType, countdownEndAt,
                    title, "", null, actionLabel, targetPath, targetModel);
        }

        if (!StringUtils.hasText(title) && !StringUtils.hasText(content) && !StringUtils.hasText(imageUrl)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "公告标题、文字内容和图片至少填写一项");
        }
        if (imageUrl != null && imageUrl.length() > MAX_IMAGE_URL_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "公告图片地址过长");
        }
        validateRelativeTargetPath(targetPath, false);
        return new NormalizedPayload(
                notificationType, null, null,
                title, content, imageUrl,
                targetPath == null ? null : actionLabel,
                targetPath,
                targetPath == null ? null : targetModel);
    }

    private String normalizeNotificationType(String rawType) {
        String normalized = normalizeOptionalText(rawType);
        if (normalized == null) {
            return NotificationRecords.TYPE_ANNOUNCEMENT;
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (!NotificationRecords.TYPE_ANNOUNCEMENT.equals(lower) && !NotificationRecords.TYPE_BANNER.equals(lower)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的通知类型");
        }
        return lower;
    }

    private String normalizeBannerActionType(String rawActionType) {
        String normalized = normalizeOptionalText(rawActionType);
        if (normalized == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "横幅通知必须选择跳转类型（试用或充值）");
        }
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (!NotificationRecords.BANNER_ACTION_TRIAL.equals(lower)
                && !NotificationRecords.BANNER_ACTION_RECHARGE.equals(lower)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "横幅跳转类型必须为试用或充值");
        }
        return lower;
    }

    private void validateRelativeTargetPath(String targetPath, boolean required) {
        if (targetPath == null) {
            if (required) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "试用类横幅必须选择跳转页面");
            }
            return;
        }
        if (targetPath.length() > MAX_TARGET_FIELD_LENGTH || !targetPath.startsWith("/") || targetPath.startsWith("//")) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "跳转路径必须为站内相对路径");
        }
    }

    private OffsetDateTime parseOptionalTimestamp(String rawValue) {
        String normalized = normalizeOptionalText(rawValue);
        if (normalized == null) {
            return null;
        }
        try {
            return OffsetDateTime.parse(normalized);
        } catch (DateTimeParseException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "倒计时结束时间格式无效");
        }
    }

    /**
     * 将公告或横幅记录转换为 DTO，并对私有存储桶图片地址按需签发读地址。
     *
     * @param record SystemNotificationRecord 持久化记录
     * @param read boolean 当前用户是否已读
     * @return Mono<NotificationItem> 展示 DTO
     */
    private Mono<NotificationDtos.NotificationItem> toSignedItem(
            NotificationRecords.SystemNotificationRecord record, boolean read) {
        String rawImageUrl = normalizeOptionalText(record.getImageUrl());
        Mono<String> signedUrlMono = (rawImageUrl == null || mediaAccessService == null)
                ? Mono.justOrEmpty(rawImageUrl).defaultIfEmpty("")
                : mediaAccessService.signUrl(rawImageUrl, MediaAccessService.Purpose.PREVIEW)
                        .onErrorReturn(rawImageUrl);
        return signedUrlMono.map(signedUrl -> new NotificationDtos.NotificationItem(
                record.getId(),
                record.getTitle() == null ? "" : record.getTitle(),
                record.getContent() == null ? "" : record.getContent(),
                record.getPriority(),
                record.getStatus(),
                record.getPublishedAt() == null ? null : record.getPublishedAt().toString(),
                read,
                record.getCreatedAt() == null ? null : record.getCreatedAt().toString(),
                StringUtils.hasText(signedUrl) ? signedUrl : null,
                normalizeOptionalText(record.getActionLabel()),
                normalizeOptionalText(record.getTargetPath()),
                normalizeOptionalText(record.getTargetModel()),
                StringUtils.hasText(record.getNotificationType()) ? record.getNotificationType() : NotificationRecords.TYPE_ANNOUNCEMENT,
                normalizeOptionalText(record.getBannerActionType()),
                record.getCountdownEndAt() == null ? null : record.getCountdownEndAt().toString()
        ));
    }

    private String normalizeText(String value) {
        return value == null ? "" : value.trim();
    }

    private String normalizeOptionalText(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        return value.trim();
    }

    private record NormalizedPayload(
            String notificationType,
            String bannerActionType,
            OffsetDateTime countdownEndAt,
            String title,
            String content,
            String imageUrl,
            String actionLabel,
            String targetPath,
            String targetModel) {
    }
}
