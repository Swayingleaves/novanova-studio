package com.novanovastudio.repository;

import com.novanovastudio.entity.IpBlacklistRule;
import io.r2dbc.spi.Row;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * @title        IpBlacklistRepository.java
 * @description  IP 黑名单规则仓储
 * @createTime   2026-12-23
 */
@Repository
@RequiredArgsConstructor
public class IpBlacklistRepository {

    /** 数据库客户端 */
    private final DatabaseClient databaseClient;

    /**
     * 查询所有已启用且未过期的规则（供内存快照缓存刷新）。
     *
     * @return Flux<IpBlacklistRule> 生效规则流
     */
    public Flux<IpBlacklistRule> listActiveRules() {
        String sql = """
                SELECT id, ip_rule, enabled, expires_at, remark, created_by, created_at, updated_at
                FROM ip_blacklist
                WHERE enabled = TRUE
                  AND (expires_at IS NULL OR expires_at > NOW())
                ORDER BY id DESC
                """;
        return databaseClient.sql(sql)
                .map((row, metadata) -> mapRule(row))
                .all();
    }

    /**
     * 分页查询黑名单规则。
     *
     * @param keyword  String 关键字（匹配 IP 规则或备注）
     * @param enabled  Boolean 启用状态筛选
     * @param page     int 页码（从 1 开始）
     * @param pageSize int 每页数量
     * @return Flux<IpBlacklistRule> 规则流
     */
    public Flux<IpBlacklistRule> listRules(String keyword, Boolean enabled, int page, int pageSize) {
        String sql = """
                SELECT id, ip_rule, enabled, expires_at, remark, created_by, created_at, updated_at
                FROM ip_blacklist
                WHERE 1 = 1
                """ + buildFilters(keyword, enabled) + """
                ORDER BY updated_at DESC, id DESC
                LIMIT :limit OFFSET :offset
                """;
        return bindFilters(databaseClient.sql(sql), keyword, enabled)
                .bind("limit", pageSize)
                .bind("offset", (long) (page - 1) * pageSize)
                .map((row, metadata) -> mapRule(row))
                .all();
    }

    /**
     * 统计符合条件的规则总数。
     *
     * @param keyword String 关键字
     * @param enabled Boolean 启用状态筛选
     * @return Mono<Long> 总条数
     */
    public Mono<Long> countRules(String keyword, Boolean enabled) {
        String sql = "SELECT COUNT(*) AS total FROM ip_blacklist WHERE 1 = 1 " + buildFilters(keyword, enabled);
        return bindFilters(databaseClient.sql(sql), keyword, enabled)
                .map((row, metadata) -> row.get("total", Long.class))
                .one();
    }

    /**
     * 按主键查询规则。
     *
     * @param id Long 规则 ID
     * @return Mono<IpBlacklistRule> 规则记录
     */
    public Mono<IpBlacklistRule> findById(Long id) {
        String sql = """
                SELECT id, ip_rule, enabled, expires_at, remark, created_by, created_at, updated_at
                FROM ip_blacklist
                WHERE id = :id
                """;
        return databaseClient.sql(sql)
                .bind("id", id)
                .map((row, metadata) -> mapRule(row))
                .one();
    }

    /**
     * 新增一条黑名单规则。
     *
     * @param rule IpBlacklistRule 规则实体
     * @return Mono<IpBlacklistRule> 保存后的规则
     */
    public Mono<IpBlacklistRule> insert(IpBlacklistRule rule) {
        String sql = """
                INSERT INTO ip_blacklist (ip_rule, enabled, expires_at, remark, created_by)
                VALUES (:ipRule, :enabled, :expiresAt, :remark, :createdBy)
                RETURNING id, ip_rule, enabled, expires_at, remark, created_by, created_at, updated_at
                """;
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql)
                .bind("ipRule", rule.getIpRule())
                .bind("enabled", Boolean.TRUE.equals(rule.getEnabled()))
                .bind("remark", rule.getRemark() == null ? "" : rule.getRemark());
        spec = R2dbcBindings.bindNullable(spec, "expiresAt", rule.getExpiresAt(), OffsetDateTime.class);
        spec = R2dbcBindings.bindNullable(spec, "createdBy", rule.getCreatedBy(), Long.class);
        return spec.map((row, metadata) -> mapRule(row)).one();
    }

    /**
     * 更新黑名单规则。
     *
     * @param rule IpBlacklistRule 规则实体
     * @return Mono<IpBlacklistRule> 更新后的规则
     */
    public Mono<IpBlacklistRule> update(IpBlacklistRule rule) {
        String sql = """
                UPDATE ip_blacklist
                SET ip_rule = :ipRule,
                    enabled = :enabled,
                    expires_at = :expiresAt,
                    remark = :remark,
                    updated_at = NOW()
                WHERE id = :id
                RETURNING id, ip_rule, enabled, expires_at, remark, created_by, created_at, updated_at
                """;
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql(sql)
                .bind("id", rule.getId())
                .bind("ipRule", rule.getIpRule())
                .bind("enabled", Boolean.TRUE.equals(rule.getEnabled()))
                .bind("remark", rule.getRemark() == null ? "" : rule.getRemark());
        spec = R2dbcBindings.bindNullable(spec, "expiresAt", rule.getExpiresAt(), OffsetDateTime.class);
        return spec.map((row, metadata) -> mapRule(row)).one();
    }

    /**
     * 按主键删除规则。
     *
     * @param id Long 规则 ID
     * @return Mono<Long> 删除行数
     */
    public Mono<Long> deleteById(Long id) {
        return databaseClient.sql("DELETE FROM ip_blacklist WHERE id = :id")
                .bind("id", id)
                .fetch()
                .rowsUpdated();
    }

    /**
     * 构建筛选 SQL 片段。
     */
    private String buildFilters(String keyword, Boolean enabled) {
        StringBuilder builder = new StringBuilder();
        if (StringUtils.hasText(keyword)) {
            builder.append(" AND (ip_rule ILIKE :keyword OR remark ILIKE :keyword)");
        }
        if (enabled != null) {
            builder.append(" AND enabled = :enabled");
        }
        return builder.toString();
    }

    /**
     * 绑定筛选参数。
     */
    private DatabaseClient.GenericExecuteSpec bindFilters(DatabaseClient.GenericExecuteSpec spec, String keyword, Boolean enabled) {
        DatabaseClient.GenericExecuteSpec bound = spec;
        if (StringUtils.hasText(keyword)) {
            bound = bound.bind("keyword", "%" + keyword.trim() + "%");
        }
        if (enabled != null) {
            bound = bound.bind("enabled", enabled);
        }
        return bound;
    }

    /**
     * 将数据库行映射为规则实体。
     */
    private IpBlacklistRule mapRule(Row row) {
        return IpBlacklistRule.builder()
                .id(row.get("id", Long.class))
                .ipRule(row.get("ip_rule", String.class))
                .enabled(row.get("enabled", Boolean.class))
                .expiresAt(row.get("expires_at", OffsetDateTime.class))
                .remark(row.get("remark", String.class))
                .createdBy(row.get("created_by", Long.class))
                .createdAt(row.get("created_at", OffsetDateTime.class))
                .updatedAt(row.get("updated_at", OffsetDateTime.class))
                .build();
    }
}
