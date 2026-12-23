package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * @title        IpBlacklistRule.java
 * @description  应用层 IP 封禁黑名单规则实体
 * @createTime   2026-12-23
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class IpBlacklistRule {

    /** 主键 ID */
    private Long id;

    /** 封禁规则，支持单个 IPv4/IPv6 或 CIDR 网段 */
    private String ipRule;

    /** 是否启用封禁规则 */
    private Boolean enabled;

    /** 过期时间，为空表示永久封禁 */
    private OffsetDateTime expiresAt;

    /** 封禁备注 */
    private String remark;

    /** 创建管理员用户 ID */
    private Long createdBy;

    /** 创建时间 */
    private OffsetDateTime createdAt;

    /** 更新时间 */
    private OffsetDateTime updatedAt;
}
