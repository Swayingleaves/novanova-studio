package com.novanovastudio.repository;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.UserDtos;
import org.springframework.dao.DuplicateKeyException;
import com.novanovastudio.entity.EmailVerificationCode;
import com.novanovastudio.entity.PasswordResetToken;
import com.novanovastudio.entity.User;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        UserRepository.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  响应式用户仓储
 * @createTime   2026-06-24 18:25:00
 */
@Repository
@RequiredArgsConstructor
public class UserRepository {

    /** 管理端时间筛选的兜底时区，与用户统计保持一致 */
    private static final ZoneId FILTER_TIME_ZONE = ZoneId.of("Asia/Shanghai");

    /** 同一快照内扣除已到期但尚未清理的签到积分，保留实际欠费。 */
    private static final String USER_BALANCE_QUERY = """
            SELECT users.*, accounts.credit_balance - COALESCE((
                SELECT SUM(grants.remaining_amount) FROM user_credit_grants grants
                WHERE grants.user_id = accounts.user_id AND grants.team_id = accounts.team_id
                  AND grants.remaining_amount > 0 AND grants.expires_at <= CURRENT_TIMESTAMP
            ), 0) AS credit_balance
            FROM users JOIN user_credit_accounts accounts ON accounts.user_id = users.id AND accounts.team_id = 0
            """;

    /** 数据库客户端 */
    private final DatabaseClient databaseClient;

    /**
     * 根据用户ID查询用户
     *
     * @param id Long 用户ID
     * @return Mono<User> 用户信息
     */
    public Mono<User> findById(Long id) {
        // 按主键查询单个用户。
        return databaseClient.sql(USER_BALANCE_QUERY + " WHERE users.id = :id")
                .bind("id", id)
                .map((row, metadata) -> RowMappers.user(row))
                .one();
    }

    /**
     * 按指定用户汇总个人钱包、邀请注册和各空间成功生成的任务。
     *
     * @param userId 用户标识
     * @return 用户累计统计，无记录的项目为零
     */
    public Mono<UserDtos.UserDetailStatistics> getUserDetailStatistics(Long userId) {
        // 各表独立聚合成一行，避免多笔订单和多条任务关联后重复计费或计数。
        return databaseClient.sql("""
                SELECT payments.*, tasks.*,
                       (SELECT COALESCE(-SUM(change_amount), 0) FROM user_credit_transactions
                        WHERE user_id = :userId AND wallet_team_id = 0
                          AND transaction_type IN (%s)) AS consumed_credits,
                       (SELECT COUNT(*) FROM users WHERE invited_by_user_id = :userId) AS invited_user_count
                FROM (
                    SELECT COALESCE(SUM(price_amount) FILTER (WHERE product_type = 'credit'), 0) AS recharge_amount,
                           COALESCE(SUM(price_amount) FILTER (WHERE product_type = 'image_pass'), 0) AS image_pass_amount,
                           COALESCE(SUM(price_amount), 0) AS total_paid_amount
                    FROM credit_purchase_orders
                    WHERE user_id = :userId AND wallet_team_id = 0 AND status = 'paid'
                ) payments
                CROSS JOIN (
                    SELECT COUNT(*) FILTER (WHERE task_type = 'image') AS image_task_count,
                           COUNT(*) FILTER (WHERE task_type = 'video') AS video_task_count
                    FROM ai_generation_tasks
                    WHERE user_id = :userId AND status = 'success' AND NOT data_purged
                ) tasks
                """.formatted(CreditRepository.CONSUMPTION_TYPES))
                .bind("userId", userId)
                .map((row, metadata) -> new UserDtos.UserDetailStatistics(
                        row.get("recharge_amount", BigDecimal.class), row.get("image_pass_amount", BigDecimal.class),
                        row.get("total_paid_amount", BigDecimal.class), row.get("consumed_credits", BigDecimal.class),
                        row.get("image_task_count", Long.class), row.get("video_task_count", Long.class),
                        row.get("invited_user_count", Long.class)))
                .one();
    }

    /**
     * 锁定账号以串行处理密码重置与资料变更。
     * @param id 用户标识
     * @return 已锁定账号
     */
    public Mono<User> lockUser(Long id) {
        return databaseClient.sql(USER_BALANCE_QUERY + " WHERE users.id = :id FOR UPDATE OF users")
                .bind("id", id).map((row, metadata) -> RowMappers.user(row)).one();
    }

    /**
     * 根据邮箱查询用户
     *
     * @param email String 邮箱
     * @return Mono<User> 用户信息
     */
    public Mono<User> findByEmail(String email) {
        // 邮箱字段有唯一索引，适合登录和注册占用校验。
        return databaseClient.sql(USER_BALANCE_QUERY + " WHERE users.email = :email")
                .bind("email", email)
                .map((row, metadata) -> RowMappers.user(row))
                .one();
    }

    /**
     * 根据用户名查询用户
     *
     * @param username String 用户名
     * @return Mono<User> 用户信息
     */
    public Mono<User> findByUsername(String username) {
        // 用户名使用全平台唯一索引精确匹配，保留大小写。
        return databaseClient.sql(USER_BALANCE_QUERY + " WHERE users.username = :username")
                .bind("username", username)
                .map((row, metadata) -> RowMappers.user(row))
                .one();
    }

    /**
     * 创建用户
     *
     * @param user User 用户信息
     * @return Mono<Long> 用户ID
     */
    public Mono<Long> createUser(User user) {
        // 插入用户并通过RETURNING直接取回数据库生成的主键ID。
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO users(username, password, email, nickname, avatar, role, status, invitation_code, invited_by_user_id, registered_at, created_by_team_id, created_by_user_id)
                VALUES (:username, :password, :email, :nickname, :avatar, :role, :status, :invitationCode, :invitedByUserId, :registeredAt, :createdByTeamId, :createdByUserId)
                RETURNING id
                """)
                .bind("username", user.getUsername())
                .bind("password", user.getPassword())
                .bind("nickname", user.getNickname());
        spec = R2dbcBindings.bindNullable(spec, "email", user.getEmail(), String.class);
        spec = R2dbcBindings.bindNullable(spec, "createdByTeamId", user.getCreatedByTeamId(), Long.class);
        spec = R2dbcBindings.bindNullable(spec, "createdByUserId", user.getCreatedByUserId(), Long.class);
        spec = R2dbcBindings.bindNullable(spec, "avatar", user.getAvatar(), String.class)
                .bind("role", user.getRole())
                .bind("status", user.getStatus())
                .bind("invitationCode", user.getInvitationCode());
        spec = R2dbcBindings.bindNullable(spec, "invitedByUserId", user.getInvitedByUserId(), Long.class)
                .bind("registeredAt", user.getRegisteredAt());
        return spec
                .map((row, metadata) -> row.get("id", Long.class))
                .one()
                .onErrorMap(DuplicateKeyException.class, exception -> new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.accountAlreadyExists")));
    }

    /**
     * 仅在初始管理员不存在时创建
     *
     * @param user User 管理员用户
     * @return Mono<Long> 新建管理员ID，管理员已存在时为空
     */
    public Mono<Long> createInitialAdminIfAbsent(User user) {
        // 利用唯一约束原子创建，账号已存在时绝不更新其密码、角色或状态。
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO users(username, password, email, nickname, avatar, role, status, invitation_code, invited_by_user_id, registered_at)
                VALUES (:username, :password, :email, :nickname, :avatar, :role, :status, :invitationCode, NULL, :registeredAt)
                ON CONFLICT DO NOTHING
                RETURNING id
                """)
                .bind("username", user.getUsername())
                .bind("password", user.getPassword())
                .bind("email", user.getEmail())
                .bind("nickname", user.getNickname());
        spec = R2dbcBindings.bindNullable(spec, "avatar", user.getAvatar(), String.class)
                .bind("role", user.getRole())
                .bind("status", user.getStatus())
                .bind("invitationCode", user.getInvitationCode())
                .bind("registeredAt", user.getRegisteredAt());
        return spec.map((row, metadata) -> row.get("id", Long.class)).one();
    }

    /**
     * 创建邮箱验证码
     *
     * @param record EmailVerificationCode 验证码记录
     * @return Mono<Long> 验证码ID
     */
    public Mono<Long> createEmailCode(EmailVerificationCode record) {
        // 验证码只保存哈希值，明文验证码不落库。
        return databaseClient.sql("""
                INSERT INTO email_verification_codes(email, code_hash, purpose, send_count, status, expires_at)
                VALUES (:email, :codeHash, :purpose, :sendCount, :status, :expiresAt)
                RETURNING id
                """)
                .bind("email", record.getEmail())
                .bind("codeHash", record.getCodeHash())
                .bind("purpose", record.getPurpose())
                .bind("sendCount", record.getSendCount())
                .bind("status", record.getStatus())
                .bind("expiresAt", record.getExpiresAt())
                .map((row, metadata) -> row.get("id", Long.class))
                .one();
    }

    /**
     * 查询最新有效验证码
     *
     * @param email String 邮箱
     * @param purpose String 用途
     * @return Mono<EmailVerificationCode> 验证码
     */
    public Mono<EmailVerificationCode> latestValidEmailCode(String email, String purpose) {
        // 只读取未使用且未过期的最新验证码。
        return databaseClient.sql("""
                SELECT * FROM email_verification_codes
                WHERE email = :email AND purpose = :purpose AND status = 0 AND expires_at > CURRENT_TIMESTAMP
                ORDER BY id DESC
                LIMIT 1
                """)
                .bind("email", email)
                .bind("purpose", purpose)
                .map((row, metadata) -> RowMappers.emailCode(row))
                .one();
    }

    /**
     * 标记验证码已使用
     *
     * @param id Long 验证码ID
     * @return Mono<Long> 更新数量
     */
    public Mono<Long> markEmailCodeUsed(Long id) {
        // 使用状态和过期时间作为更新条件，避免重复消费验证码。
        return databaseClient.sql("""
                UPDATE email_verification_codes
                SET status = 1, used_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE id = :id AND status = 0 AND expires_at > CURRENT_TIMESTAMP
                """).bind("id", id).fetch().rowsUpdated();
    }

    /**
     * 保存密码重置令牌。
     * <p>
     * 同一用户始终只保留最新的一个有效链接，新请求会立即覆盖旧令牌。
     *
     * @param token PasswordResetToken 密码重置令牌
     * @return Mono<Void> 保存结果
     */
    public Mono<Void> upsertPasswordResetToken(PasswordResetToken token) {
        return databaseClient.sql("""
                INSERT INTO password_reset_tokens(user_id, token_hash, expires_at)
                VALUES (:userId, :tokenHash, :expiresAt)
                ON CONFLICT (user_id) DO UPDATE
                SET token_hash = EXCLUDED.token_hash,
                    expires_at = EXCLUDED.expires_at,
                    used_at = NULL,
                    created_at = CURRENT_TIMESTAMP,
                    updated_at = CURRENT_TIMESTAMP
                """)
                .bind("userId", token.getUserId())
                .bind("tokenHash", token.getTokenHash())
                .bind("expiresAt", token.getExpiresAt())
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 使指定密码重置令牌失效。
     *
     * @param tokenHash String 重置令牌哈希
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> invalidatePasswordResetToken(String tokenHash) {
        return databaseClient.sql("""
                UPDATE password_reset_tokens
                SET used_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE token_hash = :tokenHash AND used_at IS NULL
                """)
                .bind("tokenHash", tokenHash)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 查询有效的密码重置令牌。
     *
     * @param tokenHash String 重置令牌哈希
     * @return Mono<PasswordResetToken> 有效令牌
     */
    public Mono<PasswordResetToken> findActivePasswordResetToken(String tokenHash) {
        return databaseClient.sql("""
                SELECT * FROM password_reset_tokens
                WHERE token_hash = :tokenHash AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
                """)
                .bind("tokenHash", tokenHash)
                .map((row, metadata) -> RowMappers.passwordResetToken(row))
                .one();
    }

    /**
     * 原子消费密码重置令牌。
     *
     * @param tokenHash String 重置令牌哈希
     * @return Mono<Long> 令牌关联的用户ID
     */
    public Mono<Long> consumePasswordResetToken(String tokenHash) {
        return databaseClient.sql("""
                UPDATE password_reset_tokens
                SET used_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE token_hash = :tokenHash AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
                RETURNING user_id
                """)
                .bind("tokenHash", tokenHash)
                .map((row, metadata) -> row.get("user_id", Long.class))
                .one();
    }

    /**
     * 注册用户并标记验证码已使用
     *
     * @param user User 用户信息
     * @param emailCodeId Long 验证码ID
     * @return Mono<Long> 用户ID
     */
    public Mono<Long> registerUserWithEmailCode(User user, Long emailCodeId) {
        // 事务由用户服务统一包裹，保证用户、验证码和积分账户同时成功或回滚。
        return createUser(user)
                .flatMap(userId -> markEmailCodeUsed(emailCodeId)
                        .flatMap(updated -> updated == 0 ? Mono.error(new IllegalStateException("邮箱验证码无效或已使用")) : Mono.just(userId)));
    }

    /**
     * 更新最后登录时间
     *
     * @param userId Long 用户ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateLastLoginAt(Long userId) {
        // 登录成功后刷新最后登录时间和更新时间。
        return databaseClient.sql("UPDATE users SET last_login_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = :id")
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 标记欢迎引导已读。
     * <p>
     * 使用未读条件保证重复请求不会改写首次已读时间。
     *
     * @param userId Long 用户ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> markWelcomeRead(Long userId) {
        return databaseClient.sql("""
                UPDATE users
                SET welcome_read_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE id = :id AND welcome_read_at IS NULL
                """)
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 标记首充赠送弹窗已展示。
     * <p>
     * 使用未读条件保证重复请求不会改写首次展示时间；该标记只影响弹窗，不消耗赠送资格。
     *
     * @param userId Long 用户ID
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> markFirstPurchaseBonusNoticeSeen(Long userId) {
        return databaseClient.sql("""
                UPDATE users
                SET first_purchase_bonus_notice_seen_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                WHERE id = :id AND first_purchase_bonus_notice_seen_at IS NULL
                """)
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 查询首充赠送弹窗是否已展示。
     *
     * @param userId Long 用户ID
     * @return Mono<Boolean> 已展示过时为 true
     */
    public Mono<Boolean> hasSeenFirstPurchaseBonusNotice(Long userId) {
        return databaseClient.sql("SELECT first_purchase_bonus_notice_seen_at IS NOT NULL AS seen FROM users WHERE id = :id")
                .bind("id", userId)
                .map((row, metadata) -> Boolean.TRUE.equals(row.get("seen", Boolean.class)))
                .one()
                .defaultIfEmpty(false);
    }

    /**
     * 标记用户已完成指定版本的产品引导。
     * <p>
     * 使用 GREATEST 保证重复或乱序请求不会回退版本。
     *
     * @param userId Long 用户ID
     * @param version int 已完成的产品引导版本
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> markOnboardingCompleted(Long userId, int version) {
        return databaseClient.sql("""
                UPDATE users
                SET onboarding_version = GREATEST(onboarding_version, :targetVersion), updated_at = CURRENT_TIMESTAMP
                WHERE id = :id
                """)
                .bind("targetVersion", version)
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 标记用户已完成指定版本的创作页产品导览。
     * <p>
     * 图片与视频创作页共用该版本号，使用 GREATEST 保证重复或乱序请求不会回退版本。
     *
     * @param userId Long 用户ID
     * @param version int 已完成的创作页产品导览版本
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> markCreationTourCompleted(Long userId, int version) {
        return databaseClient.sql("""
                UPDATE users
                SET creation_tour_version = GREATEST(creation_tour_version, :targetVersion), updated_at = CURRENT_TIMESTAMP
                WHERE id = :id
                """)
                .bind("targetVersion", version)
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 分页查询用户列表（支持搜索和筛选）
     *
     * @param page int 页码
     * @param pageSize int 每页数量
     * @param keyword String 搜索关键字
     * @param userId Long 用户ID（精确匹配）
     * @param role String 角色筛选
     * @param status Integer 状态筛选
     * @param createdAfter String 创建时间起始
     * @param createdBefore String 创建时间截止
     * @return Flux<User> 用户列表
     */
    public Flux<User> listUsers(int page, int pageSize, String keyword, Long userId, String role, Integer status, String createdAfter, String createdBefore) {
        StringBuilder sql = new StringBuilder(USER_BALANCE_QUERY + " WHERE (current_admin_team_filter() < 1 OR EXISTS(SELECT 1 FROM team_members members WHERE members.user_id=users.id AND members.team_id=current_admin_team_filter() AND members.member_status <> 'removed'))");
        if (StringUtils.hasText(keyword)) sql.append(" AND (users.username ILIKE :keyword OR users.nickname ILIKE :keyword OR users.email ILIKE :keyword OR COALESCE(users.remark, '') ILIKE :keyword)");
        if (userId != null) sql.append(" AND users.id = :userId");
        if (StringUtils.hasText(role)) sql.append(" AND users.role = :role");
        if (status != null) sql.append(" AND users.status = :status");
        if (StringUtils.hasText(createdAfter)) sql.append(" AND users.created_at >= :createdAfter");
        if (StringUtils.hasText(createdBefore)) sql.append(" AND users.created_at <= :createdBefore");
        sql.append(" ORDER BY users.created_at DESC OFFSET :offset LIMIT :limit");
        var spec = databaseClient.sql(sql.toString())
                .bind("offset", (page - 1) * pageSize)
                .bind("limit", pageSize);
        if (StringUtils.hasText(keyword)) spec = spec.bind("keyword", "%" + keyword.trim() + "%");
        if (userId != null) spec = spec.bind("userId", userId);
        if (StringUtils.hasText(role)) spec = spec.bind("role", role.trim());
        if (status != null) spec = spec.bind("status", status);
        if (StringUtils.hasText(createdAfter)) spec = spec.bind("createdAfter", parseFilterTime(createdAfter));
        if (StringUtils.hasText(createdBefore)) spec = spec.bind("createdBefore", parseFilterTime(createdBefore));
        return spec.map((row, metadata) -> RowMappers.user(row)).all();
    }

    /**
     * 查询用户总数（支持搜索和筛选）
     *
     * @param keyword String 搜索关键字
     * @param userId Long 用户ID（精确匹配）
     * @param role String 角色筛选
     * @param status Integer 状态筛选
     * @param createdAfter String 创建时间起始
     * @param createdBefore String 创建时间截止
     * @return Mono<Long> 用户总数
     */
    public Mono<Long> countUsers(String keyword, Long userId, String role, Integer status, String createdAfter, String createdBefore) {
        StringBuilder sql = new StringBuilder("SELECT COUNT(*) AS total FROM users WHERE (current_admin_team_filter() < 1 OR EXISTS(SELECT 1 FROM team_members members WHERE members.user_id=users.id AND members.team_id=current_admin_team_filter() AND members.member_status <> 'removed'))");
        if (StringUtils.hasText(keyword)) sql.append(" AND (username ILIKE :keyword OR nickname ILIKE :keyword OR email ILIKE :keyword OR COALESCE(remark, '') ILIKE :keyword)");
        if (userId != null) sql.append(" AND id = :userId");
        if (StringUtils.hasText(role)) sql.append(" AND role = :role");
        if (status != null) sql.append(" AND status = :status");
        if (StringUtils.hasText(createdAfter)) sql.append(" AND created_at >= :createdAfter");
        if (StringUtils.hasText(createdBefore)) sql.append(" AND created_at <= :createdBefore");
        var spec = databaseClient.sql(sql.toString());
        if (StringUtils.hasText(keyword)) spec = spec.bind("keyword", "%" + keyword.trim() + "%");
        if (userId != null) spec = spec.bind("userId", userId);
        if (StringUtils.hasText(role)) spec = spec.bind("role", role.trim());
        if (status != null) spec = spec.bind("status", status);
        if (StringUtils.hasText(createdAfter)) spec = spec.bind("createdAfter", parseFilterTime(createdAfter));
        if (StringUtils.hasText(createdBefore)) spec = spec.bind("createdBefore", parseFilterTime(createdBefore));
        return spec.map((row, metadata) -> row.get("total", Long.class)).one().defaultIfEmpty(0L);
    }

    /**
     * 解析管理端时间筛选值，兼容带时区偏移的 ISO-8601、本地日期时间与纯日期。
     * <p>
     * 前端日期选择器传入的是 {@code 2026-09-30T16:00:00.000Z} 这类带Z的字符串，
     * 不能直接交给 {@link LocalDateTime#parse}；纯日期按统计时区的当天零点处理。
     * 包内可见，便于直接单测三种输入格式。
     *
     * @param value String 时间筛选值
     * @return OffsetDateTime 解析后的时间点
     */
    static OffsetDateTime parseFilterTime(String value) {
        String text = value.trim();
        try {
            return OffsetDateTime.parse(text);
        } catch (DateTimeParseException ignored) {
            // 继续尝试不带偏移的本地时间
        }
        try {
            return LocalDateTime.parse(text).atZone(FILTER_TIME_ZONE).toOffsetDateTime();
        } catch (DateTimeParseException ignored) {
            // 继续尝试纯日期
        }
        try {
            return LocalDate.parse(text).atStartOfDay(FILTER_TIME_ZONE).toOffsetDateTime();
        } catch (DateTimeParseException error) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidCreatedTimeFilter"));
        }
    }

    /**
     * 查询用户总量与新增统计。
     * <p>
     * 使用条件聚合在一次表扫描中完成三个计数，避免分别查询造成重复开销。
     *
     * @param monthStart OffsetDateTime 本月开始时间
     * @param dayStart OffsetDateTime 今日开始时间
     * @return Mono<UserStatistics> 用户统计
     */
    public Mono<UserStatistics> getUserStatistics(OffsetDateTime monthStart, OffsetDateTime dayStart) {
        return databaseClient.sql("""
                SELECT COUNT(*) AS total_users,
                       COUNT(*) FILTER (WHERE created_at >= :monthStart) AS monthly_new_users,
                       COUNT(*) FILTER (WHERE created_at >= :dayStart) AS daily_new_users
                FROM users WHERE (current_admin_team_filter() < 1 OR EXISTS(SELECT 1 FROM team_members members WHERE members.user_id=users.id AND members.team_id=current_admin_team_filter() AND members.member_status <> 'removed'))
                """)
                .bind("monthStart", monthStart)
                .bind("dayStart", dayStart)
                .map((row, metadata) -> new UserStatistics(
                        row.get("total_users", Long.class),
                        row.get("monthly_new_users", Long.class),
                        row.get("daily_new_users", Long.class)))
                .one();
    }

    /**
     * 查询区间内每日新增用户数，按统计时区归入自然日。
     *
     * @param start OffsetDateTime 区间开始时间（含）
     * @param endExclusive OffsetDateTime 区间结束时间（不含）
     * @return Flux<DailyNewUsers> 有新增用户的日期及数量
     */
    public Flux<DailyNewUsers> listDailyNewUsers(OffsetDateTime start, OffsetDateTime endExclusive) {
        return databaseClient.sql("""
                SELECT TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD') AS period,
                       COUNT(*) AS new_users
                FROM users WHERE (current_admin_team_filter() < 1 OR EXISTS(SELECT 1 FROM team_members members WHERE members.user_id=users.id AND members.team_id=current_admin_team_filter() AND members.member_status <> 'removed'))
                  AND created_at >= :start AND created_at < :endExclusive
                GROUP BY period ORDER BY period ASC
                """)
                .bind("start", start)
                .bind("endExclusive", endExclusive)
                .map((row, metadata) -> new DailyNewUsers(
                        row.get("period", String.class),
                        row.get("new_users", Long.class)))
                .all();
    }

    /**
     * 统计指定时间之前创建的用户总数，作为用户数量曲线的起点。
     *
     * @param before OffsetDateTime 统计起点时间（不含）
     * @return Mono<Long> 起点前的用户总数
     */
    public Mono<Long> countUsersCreatedBefore(OffsetDateTime before) {
        return databaseClient.sql("""
                SELECT COUNT(*) AS total_users FROM users
                WHERE (current_admin_team_filter() < 1 OR EXISTS(SELECT 1 FROM team_members members WHERE members.user_id=users.id AND members.team_id=current_admin_team_filter() AND members.member_status <> 'removed'))
                  AND created_at < :before
                """)
                .bind("before", before)
                .map((row, metadata) -> row.get("total_users", Long.class))
                .one()
                .defaultIfEmpty(0L);
    }

    /**
     * 更新用户状态
     *
     * @param userId Long 用户ID
     * @param status int 用户状态
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateUserStatus(Long userId, int status) {
        // 只更新状态和更新时间。
        return databaseClient.sql("UPDATE users SET status = :status, updated_at = CURRENT_TIMESTAMP WHERE id = :id")
                .bind("status", status)
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 更新用户管理员备注。
     *
     * @param userId Long 用户ID
     * @param remark String 管理员备注（为空表示清空）
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateUserRemark(Long userId, String remark) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(
                        "UPDATE users SET remark = :remark, updated_at = CURRENT_TIMESTAMP WHERE id = :id")
                .bind("id", userId);
        spec = remark == null ? spec.bindNull("remark", String.class) : spec.bind("remark", remark);
        return spec.fetch().rowsUpdated().then();
    }

    /**
     * 用户统计查询结果。
     *
     * @param totalUsers long 总用户数
     * @param monthlyNewUsers long 本月新增用户数
     * @param dailyNewUsers long 今日新增用户数
     */
    public record UserStatistics(long totalUsers, long monthlyNewUsers, long dailyNewUsers) {
    }

    /**
     * 用户每日新增数。
     *
     * @param date String 日期（yyyy-MM-dd，按统计时区）
     * @param newUsers long 当日新增用户数
     */
    public record DailyNewUsers(String date, long newUsers) {
    }

    /**
     * 更新用户角色
     *
     * @param userId Long 用户ID
     * @param role String 用户角色
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateUserRole(Long userId, String role) {
        // 只更新角色和更新时间。
        return databaseClient.sql("UPDATE users SET role = :role, updated_at = CURRENT_TIMESTAMP WHERE id = :id")
                .bind("role", role)
                .bind("id", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 更新当前用户的基础资料。
     * <p>
     * 使用用户名唯一性条件完成原子校验，避免并发更新时产生重复用户名。
     *
     * @param userId Long 当前用户ID
     * @param username String 新用户名
     * @param nickname String 新昵称
     * @param avatar String 新头像URL
     * @return Mono<Boolean> 是否更新成功
     */
    public Mono<Boolean> updateCurrentUserProfile(Long userId, String username, String nickname, String avatar) {
        return databaseClient.sql("""
                UPDATE users
                SET username = :username,
                    nickname = :nickname,
                    avatar = :avatar,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :userId
                  AND NOT EXISTS (SELECT 1 FROM users WHERE username = :username AND id <> :userId)
                """)
                .bind("username", username)
                .bind("nickname", nickname)
                .bind("avatar", avatar)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .map(updatedRows -> updatedRows > 0);
    }

    /**
     * 更新当前用户的绑定邮箱（仅当目标邮箱未被其他账号占用时更新）。
     *
     * @param userId Long 用户ID
     * @param email String 新邮箱
     * @return Mono<Boolean> 是否更新成功
     */
    public Mono<Boolean> updateCurrentUserEmail(Long userId, String email) {
        return databaseClient.sql("""
                UPDATE users
                SET email = :email,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :userId
                  AND NOT EXISTS (SELECT 1 FROM users WHERE email = :email AND id <> :userId)
                """)
                .bind("email", email)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .map(updatedRows -> updatedRows > 0);
    }

    /**
     * 更新当前用户的密码哈希。
     *
     * @param userId Long 当前用户ID
     * @param encodedPassword String 新密码哈希
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updateCurrentUserPassword(Long userId, String encodedPassword) {
        return databaseClient.sql("UPDATE users SET password = :password, updated_at = CURRENT_TIMESTAMP WHERE id = :userId")
                .bind("password", encodedPassword)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /**
     * 更新重置后的密码并递增令牌版本，同时清除强制改密标记。
     *
     * @param userId Long 用户ID
     * @param encodedPassword String 新密码哈希
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updatePasswordAfterReset(Long userId, String encodedPassword) {
        return databaseClient.sql("""
                UPDATE users
                SET password = :password,
                    token_version = token_version + 1,
                    must_change_password = FALSE,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :userId
                """)
                .bind("password", encodedPassword)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .flatMap(updatedRows -> updatedRows == 1
                        ? Mono.<Void>empty()
                        : Mono.error(new IllegalStateException("密码重置用户不存在")));
    }

    /**
     * 管理员重置为临时密码：更新密码哈希、递增令牌版本踢出旧会话，并标记下次登录必须修改密码。
     *
     * @param userId Long 用户ID
     * @param encodedPassword String 临时密码哈希
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> updatePasswordAfterTemporaryReset(Long userId, String encodedPassword) {
        return databaseClient.sql("""
                UPDATE users
                SET password = :password,
                    token_version = token_version + 1,
                    must_change_password = TRUE,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :userId
                """)
                .bind("password", encodedPassword)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .flatMap(updatedRows -> updatedRows == 1
                        ? Mono.<Void>empty()
                        : Mono.error(new IllegalStateException("密码重置用户不存在")));
    }

    /**
     * 完成强制修改密码：更新密码哈希并清除强制改密标记，保留当前登录会话。
     *
     * @param userId Long 当前用户ID
     * @param encodedPassword String 新密码哈希
     * @return Mono<Void> 操作结果
     */
    public Mono<Void> completeForcedPasswordChange(Long userId, String encodedPassword) {
        return databaseClient.sql("""
                UPDATE users
                SET password = :password,
                    must_change_password = FALSE,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :userId
                """)
                .bind("password", encodedPassword)
                .bind("userId", userId)
                .fetch()
                .rowsUpdated()
                .flatMap(updatedRows -> updatedRows == 1
                        ? Mono.<Void>empty()
                        : Mono.error(new IllegalStateException("密码修改用户不存在")));
    }
}
