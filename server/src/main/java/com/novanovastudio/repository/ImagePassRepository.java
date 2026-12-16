package com.novanovastudio.repository;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.AdminUserDisplay;
import com.novanovastudio.dto.ImagePassDtos;
import io.r2dbc.spi.Row;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 生图畅享卡商品、用户权益、每日用量与任务扣减数据访问仓储。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 23:59
 */
@Repository
public class ImagePassRepository {

    /** 响应式数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 构造生图畅享卡仓储。
     *
     * @param databaseClient DatabaseClient 数据库客户端
     */
    public ImagePassRepository(DatabaseClient databaseClient) {
        this.databaseClient = databaseClient;
    }

    /** 查询全部已上架启用的生图畅享卡商品。 */
    public Mono<List<Product>> listEnabledProducts() {
        return databaseClient.sql("""
                SELECT id, name, description, price_amount, duration_days, daily_limit,
                       allowed_models, max_resolution, bonus_credits, sort_order, enabled
                FROM image_pass_products
                WHERE enabled = TRUE
                ORDER BY sort_order ASC, id ASC
                """)
                .map((row, metadata) -> mapProduct(row))
                .all()
                .collectList();
    }

    /** 查询全部生图畅享卡商品（含已停用）。 */
    public Mono<List<Product>> listAllProducts() {
        return databaseClient.sql("""
                SELECT id, name, description, price_amount, duration_days, daily_limit,
                       allowed_models, max_resolution, bonus_credits, sort_order, enabled
                FROM image_pass_products
                ORDER BY sort_order ASC, id ASC
                """)
                .map((row, metadata) -> mapProduct(row))
                .all()
                .collectList();
    }

    /** 按标识查询生图畅享卡商品。 */
    public Mono<Product> findProduct(Long productId) {
        return databaseClient.sql("""
                SELECT id, name, description, price_amount, duration_days, daily_limit,
                       allowed_models, max_resolution, bonus_credits, sort_order, enabled
                FROM image_pass_products
                WHERE id = :productId
                """)
                .bind("productId", productId)
                .map((row, metadata) -> mapProduct(row))
                .one();
    }

    /** 新增生图畅享卡商品。 */
    public Mono<Product> createProduct(String name, String description, BigDecimal priceAmount, int durationDays,
                                       int dailyLimit, List<String> allowedModels, String maxResolution,
                                       BigDecimal bonusCredits, int sortOrder, boolean enabled) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO image_pass_products(
                    name, description, price_amount, duration_days, daily_limit,
                    allowed_models, max_resolution, bonus_credits, sort_order, enabled)
                VALUES (
                    :name, :description, :priceAmount, :durationDays, :dailyLimit,
                    :allowedModels::jsonb, :maxResolution, :bonusCredits, :sortOrder, :enabled)
                RETURNING id, name, description, price_amount, duration_days, daily_limit,
                          allowed_models, max_resolution, bonus_credits, sort_order, enabled
                """)
                .bind("name", name)
                .bind("description", description)
                .bind("priceAmount", priceAmount)
                .bind("durationDays", durationDays)
                .bind("dailyLimit", dailyLimit)
                .bind("allowedModels", JSON.toJSONString(allowedModels == null ? List.of() : allowedModels))
                .bind("bonusCredits", bonusCredits)
                .bind("sortOrder", sortOrder)
                .bind("enabled", enabled);
        spec = bindNullable(spec, "maxResolution", maxResolution, String.class);
        return spec.map((row, metadata) -> mapProduct(row)).one();
    }

    /** 修改生图畅享卡商品。 */
    public Mono<Product> updateProduct(Long id, String name, String description, BigDecimal priceAmount, int durationDays,
                                       int dailyLimit, List<String> allowedModels, String maxResolution,
                                       BigDecimal bonusCredits, int sortOrder, boolean enabled) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                UPDATE image_pass_products
                SET name = :name,
                    description = :description,
                    price_amount = :priceAmount,
                    duration_days = :durationDays,
                    daily_limit = :dailyLimit,
                    allowed_models = :allowedModels::jsonb,
                    max_resolution = :maxResolution,
                    bonus_credits = :bonusCredits,
                    sort_order = :sortOrder,
                    enabled = :enabled,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :id
                RETURNING id, name, description, price_amount, duration_days, daily_limit,
                          allowed_models, max_resolution, bonus_credits, sort_order, enabled
                """)
                .bind("id", id)
                .bind("name", name)
                .bind("description", description)
                .bind("priceAmount", priceAmount)
                .bind("durationDays", durationDays)
                .bind("dailyLimit", dailyLimit)
                .bind("allowedModels", JSON.toJSONString(allowedModels == null ? List.of() : allowedModels))
                .bind("bonusCredits", bonusCredits)
                .bind("sortOrder", sortOrder)
                .bind("enabled", enabled);
        spec = bindNullable(spec, "maxResolution", maxResolution, String.class);
        return spec.map((row, metadata) -> mapProduct(row)).one();
    }

    /** 更新生图畅享卡商品启用状态。 */
    public Mono<Product> updateProductStatus(Long id, boolean enabled) {
        return databaseClient.sql("""
                UPDATE image_pass_products
                SET enabled = :enabled, updated_at = CURRENT_TIMESTAMP
                WHERE id = :id
                RETURNING id, name, description, price_amount, duration_days, daily_limit,
                          allowed_models, max_resolution, bonus_credits, sort_order, enabled
                """)
                .bind("id", id)
                .bind("enabled", enabled)
                .map((row, metadata) -> mapProduct(row))
                .one();
    }

    /**
     * 获取订单承诺的完整权益，禁止使用支付时的实时售价或权益。
     *
     * @param orderNo 平台订单号
     * @param userId 下单用户标识
     * @return 下单时的商品快照，缺失时为空
     */
    public Mono<Product> findOrderProduct(String orderNo, Long userId) {
        return databaseClient.sql("""
                SELECT image_pass_snapshot::text AS snapshot FROM credit_purchase_orders
                WHERE order_no = :orderNo AND user_id = :userId AND product_type = 'image_pass'
                  AND image_pass_snapshot IS NOT NULL
                """)
                .bind("orderNo", orderNo).bind("userId", userId)
                .map((row, metadata) -> JSON.parseObject(row.get("snapshot", String.class), Product.class))
                .one();
    }

    /** 将指定用户已到期的 active 权益卡标记为 expired。 */
    public Mono<Void> markExpiredActivePasses(Long userId, OffsetDateTime now) {
        return databaseClient.sql("""
                UPDATE user_image_passes
                SET status = 'expired', updated_at = CURRENT_TIMESTAMP
                WHERE user_id = :userId AND status = 'active' AND expires_at <= :now
                """)
                .bind("userId", userId)
                .bind("now", now)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /** 查询用户当前生效中的畅享卡（不加行锁）。 */
    public Mono<UserImagePass> findActivePass(Long userId) {
        return databaseClient.sql("""
                SELECT id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                       status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                FROM user_image_passes
                WHERE user_id = :userId AND status = 'active'
                  AND starts_at <= CURRENT_TIMESTAMP AND expires_at > CURRENT_TIMESTAMP
                LIMIT 1
                """)
                .bind("userId", userId)
                .map((row, metadata) -> mapUserPass(row))
                .one();
    }

    /** 在事务内锁行查询用户当前生效中的畅享卡。 */
    public Mono<UserImagePass> findActivePassForUpdate(Long userId) {
        return databaseClient.sql("""
                SELECT id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                       status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                FROM user_image_passes
                WHERE user_id = :userId AND status = 'active'
                  AND starts_at <= CURRENT_TIMESTAMP AND expires_at > CURRENT_TIMESTAMP
                LIMIT 1
                FOR UPDATE
                """)
                .bind("userId", userId)
                .map((row, metadata) -> mapUserPass(row))
                .one();
    }

    /**
     * 锁定排期中最后到期的权益，供串行结算和管理员续期使用。
     *
     * @param userId 用户标识
     * @return 包括待生效卡在内的最后一张未到期卡
     */
    public Mono<UserImagePass> findLastPassForUpdate(Long userId) {
        return databaseClient.sql("""
                SELECT id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                       status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                FROM user_image_passes
                WHERE user_id = :userId AND status = 'active'
                  AND expires_at > CURRENT_TIMESTAMP
                ORDER BY expires_at DESC
                LIMIT 1
                FOR UPDATE
                """)
                .bind("userId", userId)
                .map((row, metadata) -> mapUserPass(row))
                .one();
    }

    /** 按权益记录标识查询。 */
    public Mono<UserImagePass> findPassById(Long passId) {
        return databaseClient.sql("""
                SELECT id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                       status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                FROM user_image_passes
                WHERE id = :passId
                """)
                .bind("passId", passId)
                .map((row, metadata) -> mapUserPass(row))
                .one();
    }

    /** 新增一条生效中的用户生图畅享卡记录。 */
    public Mono<UserImagePass> insertActivePass(Long userId, Long productId, String productName, int dailyLimit,
                                              List<String> allowedModels, String maxResolution,
                                              OffsetDateTime startsAt, OffsetDateTime expiresAt,
                                              String source, String lastOrderNo, String remark) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                INSERT INTO user_image_passes(
                    user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                    status, starts_at, expires_at, source, last_order_no, remark)
                VALUES (
                    :userId, :productId, :productName, :dailyLimit, :allowedModels::jsonb, :maxResolution,
                    'active', :startsAt, :expiresAt, :source, :lastOrderNo, :remark)
                RETURNING id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                          status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                """)
                .bind("userId", userId)
                .bind("productId", productId)
                .bind("productName", productName)
                .bind("dailyLimit", dailyLimit)
                .bind("allowedModels", JSON.toJSONString(allowedModels == null ? List.of() : allowedModels))
                .bind("startsAt", startsAt)
                .bind("expiresAt", expiresAt)
                .bind("source", source);
        spec = bindNullable(spec, "maxResolution", maxResolution, String.class);
        spec = bindNullable(spec, "lastOrderNo", lastOrderNo, String.class);
        spec = bindNullable(spec, "remark", remark, String.class);
        return spec.map((row, metadata) -> mapUserPass(row)).one();
    }

    /** 顺延生效中的生图畅享卡到期时间，并按需刷新关联订单与备注。 */
    public Mono<UserImagePass> extendActivePass(Long passId, OffsetDateTime newExpiresAt, String orderNo, String remark) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                UPDATE user_image_passes
                SET expires_at = :newExpiresAt,
                    last_order_no = COALESCE(:orderNo, last_order_no),
                    remark = COALESCE(:remark, remark),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :passId AND status = 'active'
                RETURNING id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                          status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                """)
                .bind("passId", passId)
                .bind("newExpiresAt", newExpiresAt);
        spec = bindNullable(spec, "orderNo", orderNo, String.class);
        spec = bindNullable(spec, "remark", remark, String.class);
        return spec.map((row, metadata) -> mapUserPass(row)).one();
    }

    /** 撤销生效中的生图畅享卡。 */
    public Mono<UserImagePass> revokePass(Long passId, OffsetDateTime revokedAt, String remark) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                UPDATE user_image_passes
                SET status = 'revoked',
                    revoked_at = :revokedAt,
                    remark = COALESCE(:remark, remark),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = :passId AND status = 'active'
                RETURNING id, user_id, product_id, product_name, daily_limit, allowed_models, max_resolution,
                          status, starts_at, expires_at, source, last_order_no, revoked_at, remark, created_at
                """)
                .bind("passId", passId)
                .bind("revokedAt", revokedAt);
        spec = bindNullable(spec, "remark", remark, String.class);
        return spec.map((row, metadata) -> mapUserPass(row)).one();
    }

    /** 查询指定权益卡在指定自然日已使用的生图张数。 */
    public Mono<Integer> findUsedCount(Long passId, LocalDate usageDate) {
        return databaseClient.sql("""
                SELECT used_count
                FROM user_image_pass_daily_usages
                WHERE pass_id = :passId AND usage_date = :usageDate
                """)
                .bind("passId", passId)
                .bind("usageDate", usageDate)
                .map((row, metadata) -> row.get("used_count", Integer.class))
                .one()
                .defaultIfEmpty(0);
    }

    /** 原子扣减当日生图额度：仅当当日已用 + 本次张数 <= dailyLimit 时提交成功并返回最新已用数。 */
    public Mono<Integer> upsertAndConsumeDailyUsage(Long passId, Long userId, LocalDate usageDate, int count, int dailyLimit) {
        return databaseClient.sql("""
                INSERT INTO user_image_pass_daily_usages(pass_id, user_id, usage_date, used_count)
                SELECT :passId, :userId, :usageDate, :count
                WHERE :count <= :dailyLimit
                ON CONFLICT (pass_id, usage_date) DO UPDATE
                SET used_count = user_image_pass_daily_usages.used_count + EXCLUDED.used_count,
                    updated_at = CURRENT_TIMESTAMP
                WHERE user_image_pass_daily_usages.used_count + EXCLUDED.used_count <= :dailyLimit
                RETURNING used_count
                """)
                .bind("passId", passId)
                .bind("userId", userId)
                .bind("usageDate", usageDate)
                .bind("count", count)
                .bind("dailyLimit", dailyLimit)
                .map((row, metadata) -> row.get("used_count", Integer.class))
                .one();
    }

    /** 记录生图任务对应的畅享卡额度扣减流水，供失败/取消时幂等退还。 */
    public Mono<Void> insertTaskConsumption(String taskId, Long passId, Long userId, LocalDate usageDate, int imageCount) {
        return databaseClient.sql("""
                INSERT INTO image_pass_task_consumptions(task_id, pass_id, user_id, usage_date, image_count, status)
                VALUES (:taskId, :passId, :userId, :usageDate, :imageCount, 'consumed')
                """)
                .bind("taskId", taskId)
                .bind("passId", passId)
                .bind("userId", userId)
                .bind("usageDate", usageDate)
                .bind("imageCount", imageCount)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /** 将指定任务的畅享卡额度扣减记录标记为已退还；仅首次退还返回扣减详情。 */
    public Mono<TaskConsumption> markTaskConsumptionRefunded(String taskId) {
        return databaseClient.sql("""
                UPDATE image_pass_task_consumptions
                SET status = 'refunded', updated_at = CURRENT_TIMESTAMP
                WHERE task_id = :taskId AND status = 'consumed'
                RETURNING task_id, pass_id, user_id, usage_date, image_count, status
                """)
                .bind("taskId", taskId)
                .map((row, metadata) -> new TaskConsumption(
                        row.get("task_id", String.class),
                        row.get("pass_id", Long.class),
                        row.get("user_id", Long.class),
                        row.get("usage_date", LocalDate.class),
                        row.get("image_count", Integer.class),
                        row.get("status", String.class)))
                .one();
    }

    /**
     * 原子恢复已退回的次数，跨天或额度已用完也仅记入原卡原日。
     *
     * @param taskId 原始任务标识
     * @return 本次是否恢复了一笔已退款的畅享卡记录
     */
    public Mono<Boolean> restoreRefundedConsumption(String taskId) {
        return databaseClient.sql("""
                WITH restored AS (
                    UPDATE image_pass_task_consumptions
                    SET status = 'consumed', updated_at = CURRENT_TIMESTAMP
                    WHERE task_id = :taskId AND status = 'refunded'
                    RETURNING pass_id, user_id, usage_date, image_count
                )
                INSERT INTO user_image_pass_daily_usages(pass_id, user_id, usage_date, used_count)
                SELECT pass_id, user_id, usage_date, image_count FROM restored
                ON CONFLICT (pass_id, usage_date) DO UPDATE
                SET used_count = user_image_pass_daily_usages.used_count + EXCLUDED.used_count,
                    updated_at = CURRENT_TIMESTAMP
                """)
                .bind("taskId", taskId)
                .fetch().rowsUpdated().map(count -> count > 0);
    }

    /** 退回指定自然日已占用的生图张数（不低于 0）。 */
    public Mono<Void> decrementDailyUsage(Long passId, LocalDate usageDate, int count) {
        return databaseClient.sql("""
                UPDATE user_image_pass_daily_usages
                SET used_count = GREATEST(0, used_count - :count),
                    updated_at = CURRENT_TIMESTAMP
                WHERE pass_id = :passId AND usage_date = :usageDate
                """)
                .bind("passId", passId)
                .bind("usageDate", usageDate)
                .bind("count", count)
                .fetch()
                .rowsUpdated()
                .then();
    }

    /** 分页查询管理员可见的用户生图畅享卡记录（实时将已超时 active 映射为 expired 展示）。 */
    public Flux<ImagePassDtos.AdminUserImagePassItem> listAdminPasses(Long userId, String status, String keyword,
                                                                      LocalDate today, OffsetDateTime now,
                                                                      int page, int pageSize) {
        StringBuilder sql = new StringBuilder("""
                SELECT p.id, p.user_id, u.username, u.nickname, u.email, u.remark AS user_remark,
                       p.product_id, p.product_name, p.daily_limit,
                       COALESCE(d.used_count, 0) AS used_today,
                       p.allowed_models, p.max_resolution,
                       CASE WHEN p.status = 'active' AND p.expires_at <= :now THEN 'expired'
                            WHEN p.status = 'active' AND p.starts_at > :now THEN 'scheduled' ELSE p.status END AS effective_status,
                       p.starts_at, p.expires_at, p.source, p.last_order_no, p.remark, p.created_at
                """);
        sql.append(adminPassFromWhere(userId, status, keyword));
        sql.append("""
                ORDER BY CASE WHEN p.status = 'active' AND p.starts_at <= :now AND p.expires_at > :now THEN 0 ELSE 1 END ASC,
                         p.created_at DESC, p.id DESC
                LIMIT :limit OFFSET :offset
                """);
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql.toString())
                .bind("today", today)
                .bind("now", now)
                .bind("limit", pageSize)
                .bind("offset", (page - 1) * pageSize);
        spec = bindAdminFilters(spec, userId, status, keyword);
        return spec.map((row, metadata) -> {
            String username = row.get("username", String.class);
            String nickname = row.get("nickname", String.class);
            String userRemark = row.get("user_remark", String.class);
            String displayNickname = AdminUserDisplay.withRemark(
                    nickname != null && !nickname.isBlank() ? nickname : username, userRemark);
            Integer usedToday = row.get("used_today", Integer.class);
            return new ImagePassDtos.AdminUserImagePassItem(
                    row.get("id", Long.class),
                    row.get("user_id", Long.class),
                    username,
                    displayNickname,
                    row.get("email", String.class),
                    row.get("product_id", Long.class),
                    row.get("product_name", String.class),
                    row.get("daily_limit", Integer.class),
                    usedToday == null ? 0 : usedToday,
                    parseAllowedModels(row.get("allowed_models", String.class)),
                    row.get("max_resolution", String.class),
                    row.get("effective_status", String.class),
                    row.get("starts_at", OffsetDateTime.class),
                    row.get("expires_at", OffsetDateTime.class),
                    row.get("source", String.class),
                    row.get("last_order_no", String.class),
                    row.get("remark", String.class),
                    row.get("created_at", OffsetDateTime.class));
        }).all();
    }

    /** 统计符合筛选条件的用户生图畅享卡记录总数。 */
    public Mono<Long> countAdminPasses(Long userId, String status, String keyword, LocalDate today, OffsetDateTime now) {
        String sql = "SELECT COUNT(*) AS total " + adminPassFromWhere(userId, status, keyword);
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql)
                .bind("today", today);
        if (usesNowFilter(status)) {
            spec = spec.bind("now", now);
        }
        spec = bindAdminFilters(spec, userId, status, keyword);
        return spec.map((row, metadata) -> row.get("total", Long.class)).one().defaultIfEmpty(0L);
    }

    private static boolean usesNowFilter(String status) {
        return "active".equals(status) || "scheduled".equals(status) || "expired".equals(status);
    }

    private static String adminPassFromWhere(Long userId, String status, String keyword) {
        StringBuilder sb = new StringBuilder("""
                FROM user_image_passes p
                JOIN users u ON u.id = p.user_id
                LEFT JOIN user_image_pass_daily_usages d ON d.pass_id = p.id AND d.usage_date = :today
                WHERE 1 = 1
                """);
        if (userId != null) {
            sb.append(" AND p.user_id = :userId\n");
        }
        if ("active".equals(status)) {
            sb.append(" AND p.status = 'active' AND p.starts_at <= :now AND p.expires_at > :now\n");
        } else if ("scheduled".equals(status)) {
            sb.append(" AND p.status = 'active' AND p.starts_at > :now\n");
        } else if ("expired".equals(status)) {
            sb.append(" AND (p.status = 'expired' OR (p.status = 'active' AND p.expires_at <= :now))\n");
        } else if ("revoked".equals(status)) {
            sb.append(" AND p.status = 'revoked'\n");
        }
        if (keyword != null && !keyword.isBlank()) {
            sb.append(" AND (u.username ILIKE :kw OR u.nickname ILIKE :kw OR u.email ILIKE :kw OR p.product_name ILIKE :kw)\n");
        }
        return sb.toString();
    }

    private static DatabaseClient.GenericExecuteSpec bindAdminFilters(DatabaseClient.GenericExecuteSpec spec,
                                                                      Long userId, String status, String keyword) {
        if (userId != null) {
            spec = spec.bind("userId", userId);
        }
        if (keyword != null && !keyword.isBlank()) {
            spec = spec.bind("kw", "%" + keyword.trim() + "%");
        }
        return spec;
    }

    private static <T> DatabaseClient.GenericExecuteSpec bindNullable(DatabaseClient.GenericExecuteSpec spec,
                                                                      String name, T value, Class<T> type) {
        return value == null ? spec.bindNull(name, type) : spec.bind(name, value);
    }

    private static Product mapProduct(Row row) {
        BigDecimal bonus = row.get("bonus_credits", BigDecimal.class);
        Integer sortOrder = row.get("sort_order", Integer.class);
        return new Product(
                row.get("id", Long.class),
                row.get("name", String.class),
                row.get("description", String.class),
                row.get("price_amount", BigDecimal.class),
                row.get("duration_days", Integer.class),
                row.get("daily_limit", Integer.class),
                parseAllowedModels(row.get("allowed_models", String.class)),
                row.get("max_resolution", String.class),
                bonus == null ? BigDecimal.ZERO : bonus,
                sortOrder == null ? 0 : sortOrder,
                Boolean.TRUE.equals(row.get("enabled", Boolean.class)));
    }

    private static UserImagePass mapUserPass(Row row) {
        return new UserImagePass(
                row.get("id", Long.class),
                row.get("user_id", Long.class),
                row.get("product_id", Long.class),
                row.get("product_name", String.class),
                row.get("daily_limit", Integer.class),
                parseAllowedModels(row.get("allowed_models", String.class)),
                row.get("max_resolution", String.class),
                row.get("status", String.class),
                row.get("starts_at", OffsetDateTime.class),
                row.get("expires_at", OffsetDateTime.class),
                row.get("source", String.class),
                row.get("last_order_no", String.class),
                row.get("revoked_at", OffsetDateTime.class),
                row.get("remark", String.class),
                row.get("created_at", OffsetDateTime.class));
    }

    private static List<String> parseAllowedModels(String raw) {
        if (raw == null || raw.isBlank()) {
            return List.of();
        }
        List<String> parsed = JSON.parseArray(raw, String.class);
        if (parsed == null || parsed.isEmpty()) {
            return List.of();
        }
        return parsed.stream().filter(item -> item != null && !item.isBlank()).map(String::trim).distinct().toList();
    }

    /** 生图畅享卡商品实体。 */
    public record Product(
            Long id,
            String name,
            String description,
            BigDecimal priceAmount,
            int durationDays,
            int dailyLimit,
            List<String> allowedModels,
            String maxResolution,
            BigDecimal bonusCredits,
            int sortOrder,
            boolean enabled) {
    }

    /** 用户生图畅享卡权益实体。 */
    public record UserImagePass(
            Long id,
            Long userId,
            Long productId,
            String productName,
            int dailyLimit,
            List<String> allowedModels,
            String maxResolution,
            String status,
            OffsetDateTime startsAt,
            OffsetDateTime expiresAt,
            String source,
            String lastOrderNo,
            OffsetDateTime revokedAt,
            String remark,
            OffsetDateTime createdAt) {
    }

    /** 生图任务权益扣减记录实体。 */
    public record TaskConsumption(
            String taskId,
            Long passId,
            Long userId,
            LocalDate usageDate,
            int imageCount,
            String status) {
    }
}
