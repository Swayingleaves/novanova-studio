package com.novanovastudio.repository;

import com.novanovastudio.dto.EmailCampaignDtos;
import com.novanovastudio.entity.EmailCampaignRecords;
import io.r2dbc.spi.Row;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 群发任务、收件快照与跨实例派发额度仓储。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-24 16:00
 */
@Repository
@RequiredArgsConstructor
public class EmailCampaignRepository {
    /** 任务分页仅查询汇总字段，避免重复读取正文与图片。 */
    private static final String CAMPAIGN_SELECT = """
            SELECT c.id, c.subject, c.recipient_mode, c.status, c.recipient_count,
                   c.created_at, c.finished_at,
                   CASE WHEN NULLIF(BTRIM(u.remark), '') IS NOT NULL
                        THEN COALESCE(NULLIF(BTRIM(u.nickname), ''), NULLIF(BTRIM(u.username), ''), '') || '(' || BTRIM(u.remark) || ')'
                        ELSE COALESCE(u.nickname, '') END AS created_by_name,
                   totals.*
            FROM email_campaigns c LEFT JOIN users u ON u.id = c.created_by
            CROSS JOIN LATERAL (
                SELECT COUNT(*) FILTER (WHERE status = 'queued') AS queued_count,
                       COUNT(*) FILTER (WHERE status = 'sending') AS sending_count,
                       COUNT(*) FILTER (WHERE status = 'sent') AS sent_count,
                       COUNT(*) FILTER (WHERE status = 'failed') AS failed_count,
                       COUNT(*) FILTER (WHERE status = 'unknown') AS unknown_count,
                       COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_count
                FROM email_deliveries WHERE campaign_id = c.id
            ) totals
            """;
    /** 有邮箱用户的固定筛选条件，搜索值始终使用绑定参数。 */
    private static final String USER_FILTER = """
            FROM users WHERE email IS NOT NULL AND btrim(email) <> ''
            AND (email ILIKE :keyword OR nickname ILIKE :keyword OR username ILIKE :keyword OR COALESCE(remark, '') ILIKE :keyword)
            """;
    /** 与用户域名表达式索引保持一致，搜索时只匹配@后的完整域名。 */
    private static final String EMAIL_DOMAIN_FILTER = " AND lower(split_part(btrim(email), '@', 2)) IN (:emailDomains)";
    /** 响应式数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 锁定全局派发行，事务结束后立即释放，不跨邮件网络调用持锁。
     * @param skipLocked 是否在其他实例持锁时跳过
     * @return 成功锁定的标识，无可用锁时为空
     */
    public Mono<Integer> lockControl(boolean skipLocked) {
        return databaseClient.sql("SELECT id FROM email_dispatch_control WHERE id = 1 FOR UPDATE" + (skipLocked ? " SKIP LOCKED" : ""))
                .map((row, metadata) -> row.get("id", Integer.class)).one();
    }

    /**
     * 查询请求标识对应的既有任务，重复提交不新增任务。
     * @param requestId 防重复提交标识
     * @param userId 创建管理员
     * @return 已创建的任务主键
     */
    public Mono<Long> findByRequestId(UUID requestId, long userId) {
        return databaseClient.sql("SELECT id FROM email_campaigns WHERE request_id = :requestId AND created_by = :userId")
                .bind("requestId", requestId).bind("userId", userId).map((row, metadata) -> row.get("id", Long.class)).one();
    }

    /** @return 排队及执行中的任务总数 */
    public Mono<Long> countActive() {
        return databaseClient.sql("SELECT COUNT(*) FROM email_campaigns WHERE status IN ('queued', 'running')")
                .map((row, metadata) -> row.get(0, Long.class)).one();
    }

    /**
     * 新建不可变任务内容。
     * @param request 已校验的请求
     * @param bodyHtml 安全正文
     * @param fromEmail 发件地址
     * @param userId 创建管理员
     * @return 新任务主键，请求重复时为空
     */
    public Mono<Long> insertCampaign(EmailCampaignDtos.CreateRequest request, String bodyHtml, String fromEmail, long userId) {
        return databaseClient.sql("""
                INSERT INTO email_campaigns(request_id, subject, body_html, from_email, recipient_mode, created_by)
                VALUES (:requestId, :subject, :bodyHtml, :fromEmail, :mode, :userId)
                ON CONFLICT (request_id) DO NOTHING RETURNING id
                """).bind("requestId", request.requestId()).bind("subject", request.subject().trim())
                .bind("bodyHtml", bodyHtml).bind("fromEmail", fromEmail).bind("mode", request.recipientMode())
                .bind("userId", userId)
                .map((row, metadata) -> row.get("id", Long.class)).one();
    }

    /**
     * 在一次数据库插入中固定收件范围，后续新注册或邮箱修改不会改变任务。
     * @param campaignId 任务主键
     * @param allUsers 是否全部有邮箱用户
     * @param userIds 指定用户主键
     * @param recipientFilter 全选搜索结果的标准化条件，未全选时为空
     * @return 实际收件人数
     */
    public Mono<Long> snapshotRecipients(long campaignId, boolean allUsers, List<Long> userIds, EmailCampaignDtos.RecipientFilter recipientFilter) {
        String recipients = recipientFilter == null
                ? " FROM users WHERE email IS NOT NULL AND btrim(email) <> ''" + (allUsers ? "" : " AND id IN (:userIds)")
                : USER_FILTER + (recipientFilter.emailDomains().isEmpty() ? "" : EMAIL_DOMAIN_FILTER);
        var query = databaseClient.sql("""
                INSERT INTO email_deliveries(campaign_id, user_id, email, nickname)
                SELECT :campaignId, id, lower(btrim(email)), COALESCE(nickname, '')
                """ + recipients)
                .bind("campaignId", campaignId);
        // 全选直接插入全部匹配用户，不受界面分页或手动用户标识数量限制。
        if (recipientFilter != null) {
            query = query.bind("keyword", "%" + recipientFilter.keyword() + "%");
            if (!recipientFilter.emailDomains().isEmpty()) query = query.bind("emailDomains", recipientFilter.emailDomains());
        } else if (!allUsers) query = query.bind("userIds", userIds);
        return query.fetch().rowsUpdated();
    }

    /**
     * 保存总人数。
     * @param campaignId 任务主键
     * @param count 实际收件人数
     * @return 完成信号
     */
    public Mono<Void> updateRecipientCount(long campaignId, int count) {
        return databaseClient.sql("UPDATE email_campaigns SET recipient_count = :count WHERE id = :id")
                .bind("count", count).bind("id", campaignId).fetch().rowsUpdated().then();
    }

    /**
     * 保存图片内容快照，邮件发送不再依赖对象存储链接。
     * @param campaignId 任务主键
     * @param image 图片快照
     * @return 完成信号
     */
    public Mono<Void> insertImage(long campaignId, EmailCampaignRecords.Image image) {
        return databaseClient.sql("INSERT INTO email_campaign_images(campaign_id, content_id, mime_type, image_data) VALUES (:id, :contentId, :mimeType, :data)")
                .bind("id", campaignId).bind("contentId", image.contentId()).bind("mimeType", image.mimeType()).bind("data", image.data())
                .fetch().rowsUpdated().then();
    }

    /**
     * 读取邮件内嵌图片。
     * @param campaignId 任务主键
     * @return 图片列表
     */
    public Flux<EmailCampaignRecords.Image> listImages(long campaignId) {
        return databaseClient.sql("SELECT content_id, mime_type, image_data FROM email_campaign_images WHERE campaign_id = :id ORDER BY content_id")
                .bind("id", campaignId).map((row, metadata) -> new EmailCampaignRecords.Image(row.get("content_id", String.class),
                        row.get("mime_type", String.class), row.get("image_data", byte[].class))).all();
    }

    /**
     * 搜索可收件的用户。
     * @param keyword 已标准化的搜索词
     * @param offset 分页偏移
     * @param pageSize 分页大小
     * @param emailDomains 已标准化的邮箱域名，空列表不限制
     * @return 用户列表
     */
    public Flux<EmailCampaignDtos.RecipientUser> listUsers(String keyword, int offset, int pageSize, List<String> emailDomains) {
        var query = databaseClient.sql(
                "SELECT id, CASE WHEN NULLIF(BTRIM(remark), '') IS NOT NULL THEN COALESCE(NULLIF(BTRIM(nickname), ''), username, '') || '(' || BTRIM(remark) || ')' ELSE COALESCE(nickname, '') END AS nickname, email "
                + USER_FILTER
                + (emailDomains.isEmpty() ? "" : EMAIL_DOMAIN_FILTER) + " ORDER BY id LIMIT :limit OFFSET :offset")
                .bind("keyword", "%" + keyword + "%").bind("limit", pageSize).bind("offset", offset);
        if (!emailDomains.isEmpty()) query = query.bind("emailDomains", emailDomains);
        return query.map((row, metadata) -> new EmailCampaignDtos.RecipientUser(row.get("id", Long.class), row.get("nickname", String.class), row.get("email", String.class))).all();
    }

    /**
     * @param keyword 搜索词
     * @param emailDomains 已标准化的邮箱域名，空列表不限制
     * @return 可收件用户总数
     */
    public Mono<Long> countUsers(String keyword, List<String> emailDomains) {
        var query = databaseClient.sql("SELECT COUNT(*) " + USER_FILTER + (emailDomains.isEmpty() ? "" : EMAIL_DOMAIN_FILTER))
                .bind("keyword", "%" + keyword + "%");
        if (!emailDomains.isEmpty()) query = query.bind("emailDomains", emailDomains);
        return query.map((row, metadata) -> row.get(0, Long.class)).one();
    }

    /**
     * 统计有邮箱用户实际使用的邮箱域名，供收件人搜索筛选展示。
     * @return 邮箱域名与人数，人数相同时按域名排序
     */
    public Flux<EmailCampaignDtos.EmailDomain> listEmailDomains() {
        return databaseClient.sql("""
                SELECT lower(split_part(btrim(email), '@', 2)) AS domain, COUNT(*) AS user_count
                FROM users WHERE email IS NOT NULL AND btrim(email) <> '' AND position('@' IN email) > 1
                GROUP BY lower(split_part(btrim(email), '@', 2)) ORDER BY user_count DESC, domain
                """).map((row, metadata) -> new EmailCampaignDtos.EmailDomain(row.get("domain", String.class), row.get("user_count", Long.class))).all();
    }

    /**
     * @param offset 分页偏移
     * @param pageSize 分页大小
     * @return 任务汇总列表
     */
    public Flux<EmailCampaignDtos.Campaign> listCampaigns(int offset, int pageSize) {
        return databaseClient.sql(CAMPAIGN_SELECT + " ORDER BY c.created_at DESC, c.id DESC LIMIT :limit OFFSET :offset")
                .bind("limit", pageSize).bind("offset", offset).map((row, metadata) -> campaign(row)).all();
    }

    /** @return 任务总数 */
    public Mono<Long> countCampaigns() {
        return databaseClient.sql("SELECT COUNT(*) FROM email_campaigns").map((row, metadata) -> row.get(0, Long.class)).one();
    }

    /**
     * @param campaignId 任务主键
     * @return 任务汇总
     */
    public Mono<EmailCampaignDtos.Campaign> getCampaign(long campaignId) {
        return databaseClient.sql(CAMPAIGN_SELECT + " WHERE c.id = :id").bind("id", campaignId).map((row, metadata) -> campaign(row)).one();
    }

    /**
     * @param campaignId 任务主键
     * @return 正文与发件人快照
     */
    public Mono<EmailCampaignRecords.Content> getContent(long campaignId) {
        return databaseClient.sql("SELECT body_html, from_email FROM email_campaigns WHERE id = :id").bind("id", campaignId)
                .map((row, metadata) -> new EmailCampaignRecords.Content(row.get("body_html", String.class), row.get("from_email", String.class))).one();
    }

    /**
     * @param campaignId 任务主键
     * @param status 已校验的状态，空串表示全部
     * @param offset 分页偏移
     * @param pageSize 分页大小
     * @return 逐用户发送记录
     */
    public Flux<EmailCampaignDtos.Delivery> listDeliveries(long campaignId, String status, int offset, int pageSize) {
        return databaseClient.sql("SELECT * FROM email_deliveries WHERE campaign_id = :id" + (status.isEmpty() ? "" : " AND status = :status") + " ORDER BY id LIMIT :limit OFFSET :offset")
                .bindValues(status.isEmpty() ? java.util.Map.of("id", campaignId, "limit", pageSize, "offset", offset)
                        : java.util.Map.of("id", campaignId, "status", status, "limit", pageSize, "offset", offset))
                .map((row, metadata) -> new EmailCampaignDtos.Delivery(row.get("id", Long.class), row.get("user_id", Long.class),
                        row.get("nickname", String.class), row.get("email", String.class), row.get("status", String.class),
                        row.get("error_message", String.class), row.get("started_at", OffsetDateTime.class), row.get("finished_at", OffsetDateTime.class))).all();
    }

    /**
     * @param campaignId 任务主键
     * @param status 已校验的状态，空串表示全部
     * @return 发送记录总数
     */
    public Mono<Long> countDeliveries(long campaignId, String status) {
        var query = databaseClient.sql("SELECT COUNT(*) FROM email_deliveries WHERE campaign_id = :id" + (status.isEmpty() ? "" : " AND status = :status"))
                .bind("id", campaignId);
        if (!status.isEmpty()) query = query.bind("status", status);
        return query.map((row, metadata) -> row.get(0, Long.class)).one();
    }

    /**
     * 按当前可用并发名额原子领取一批待发送收件人，全局行锁防止多实例重复领取或超并发。
     * @param maxConcurrent 全局同时并发发送上限
     * @return 本次领取的邮件列表，无可用名额或任务时为空列表
     */
    public Mono<List<EmailCampaignRecords.Dispatch>> claimNextBatch(int maxConcurrent) {
        return databaseClient.sql("""
                WITH available AS (
                    SELECT GREATEST(0, :maxConcurrent - (SELECT COUNT(*) FROM email_deliveries WHERE status = 'sending')) AS slots
                ),
                candidate AS (
                    SELECT d.id, c.id AS campaign_id, d.email, c.subject, c.body_html, c.from_email
                    FROM email_campaigns c JOIN email_deliveries d ON d.campaign_id = c.id AND d.status = 'queued'
                    WHERE c.status IN ('queued', 'running')
                    ORDER BY c.id, d.id LIMIT (SELECT slots FROM available) FOR UPDATE OF c, d
                )
                UPDATE email_deliveries d SET status = 'sending', started_at = CURRENT_TIMESTAMP
                FROM candidate WHERE d.id = candidate.id
                RETURNING d.id, candidate.campaign_id, candidate.email, candidate.subject, candidate.body_html,
                          candidate.from_email
                """).bind("maxConcurrent", maxConcurrent)
                .map((row, metadata) -> new EmailCampaignRecords.Dispatch(row.get("id", Long.class), row.get("campaign_id", Long.class),
                        row.get("email", String.class), row.get("subject", String.class), row.get("body_html", String.class),
                        row.get("from_email", String.class))).all().collectList()
                .flatMap(dispatches -> {
                    if (dispatches.isEmpty()) return Mono.just(dispatches);
                    List<Long> campaignIds = dispatches.stream().map(EmailCampaignRecords.Dispatch::campaignId).distinct().toList();
                    return databaseClient.sql("UPDATE email_campaigns SET status = 'running' WHERE id IN (:ids) AND status = 'queued'")
                            .bind("ids", campaignIds).fetch().rowsUpdated().thenReturn(dispatches);
                });
    }

    /**
     * 记录单封结果，已过期的领取结果不得覆盖恢复状态。
     * @param deliveryId 发送记录主键
     * @param status 最终状态
     * @param errorMessage 结果说明，成功时为空
     * @return 完成信号
     */
    public Mono<Void> finishDelivery(long deliveryId, String status, String errorMessage) {
        var query = databaseClient.sql("UPDATE email_deliveries SET status = :status, error_message = :error, finished_at = CURRENT_TIMESTAMP WHERE id = :id AND status = 'sending'")
                .bind("id", deliveryId).bind("status", status);
        return R2dbcBindings.bindNullable(query, "error", errorMessage, String.class).fetch().rowsUpdated().then();
    }

    /**
     * 服务中断后不自动重发可能已被邮件服务器接受的邮件。
     * @return 标记为结果不确定的数量
     */
    public Mono<Long> recoverInterrupted() {
        return databaseClient.sql("""
                UPDATE email_deliveries d SET status = 'unknown', error_message = '发送过程超时或服务中断，请核对邮件服务器记录，系统不会自动重发', finished_at = CURRENT_TIMESTAMP
                WHERE d.id IN (SELECT id FROM email_deliveries WHERE status = 'sending' AND started_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
                  AND d.status = 'sending'
                """).fetch().rowsUpdated();
    }

    /** @return 更新已无待处理收件人的任务后的完成信号 */
    public Mono<Void> completeCampaigns() {
        return databaseClient.sql("""
                UPDATE email_campaigns c SET status = 'completed', finished_at = CURRENT_TIMESTAMP
                WHERE c.id IN (
                    SELECT active.id FROM email_campaigns active WHERE active.status IN ('queued', 'running')
                      AND NOT EXISTS (SELECT 1 FROM email_deliveries d WHERE d.campaign_id = active.id AND d.status IN ('queued', 'sending'))
                ) AND c.status IN ('queued', 'running')
                """).fetch().rowsUpdated().then();
    }

    /**
     * 取消未派发的收件人，已开始的邮件保留真实发送结果。
     * @param campaignId 任务主键
     * @return 是否成功取消活动任务
     */
    public Mono<Boolean> cancelCampaign(long campaignId) {
        return databaseClient.sql("UPDATE email_campaigns SET status = 'cancelled', finished_at = CURRENT_TIMESTAMP WHERE id = :id AND status IN ('queued', 'running') RETURNING id")
                .bind("id", campaignId).map((row, metadata) -> row.get("id", Long.class)).one()
                .flatMap(id -> databaseClient.sql("UPDATE email_deliveries SET status = 'cancelled', finished_at = CURRENT_TIMESTAMP WHERE id IN (SELECT id FROM email_deliveries WHERE campaign_id = :id AND status = 'queued') AND status = 'queued'")
                        .bind("id", id).fetch().rowsUpdated().thenReturn(true)).defaultIfEmpty(false);
    }

    /**
     * 将指定群发任务中状态为 failed 的收件记录重新置回 queued，并同步恢复已完成或已取消的任务为 queued 以便派发器继续消费。
     *
     * @param campaignId 群发任务主键
     * @param deliveryId 可选单条发送记录主键；为空时重试该任务全部失败记录
     * @return Mono<Long> 本次重新入队的记录条数
     */
    public Mono<Long> retryFailedDeliveries(long campaignId, Long deliveryId) {
        String sql = "UPDATE email_deliveries SET status = 'queued', error_message = NULL, started_at = NULL, finished_at = NULL "
                + "WHERE campaign_id = :campaignId AND status = 'failed'"
                + (deliveryId == null ? "" : " AND id = :deliveryId");
        var query = databaseClient.sql(sql).bind("campaignId", campaignId);
        if (deliveryId != null) {
            query = query.bind("deliveryId", deliveryId);
        }
        return query.fetch().rowsUpdated()
                .flatMap(retriedCount -> {
                    if (retriedCount == null || retriedCount <= 0) {
                        return Mono.just(0L);
                    }
                    return databaseClient.sql("UPDATE email_campaigns SET status = 'queued', finished_at = NULL WHERE id = :campaignId AND status IN ('completed', 'cancelled')")
                            .bind("campaignId", campaignId)
                            .fetch()
                            .rowsUpdated()
                            .thenReturn(retriedCount);
                });
    }

    /**
     * @param row 数据库任务汇总行
     * @return 管理页面任务汇总
     */
    private EmailCampaignDtos.Campaign campaign(Row row) {
        return new EmailCampaignDtos.Campaign(row.get("id", Long.class), row.get("subject", String.class), row.get("recipient_mode", String.class),
                row.get("status", String.class), row.get("recipient_count", Integer.class),
                row.get("queued_count", Long.class), row.get("sending_count", Long.class), row.get("sent_count", Long.class),
                row.get("failed_count", Long.class), row.get("unknown_count", Long.class), row.get("cancelled_count", Long.class),
                row.get("created_by_name", String.class), row.get("created_at", OffsetDateTime.class), row.get("finished_at", OffsetDateTime.class));
    }
}
