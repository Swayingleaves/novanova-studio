package com.novanovastudio.dto;

import com.novanovastudio.entity.IpBlacklistRule;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * @title        IpBlacklistDtos.java
 * @description  IP 黑名单管理相关 DTO
 * @createTime   2026-12-23
 */
public final class IpBlacklistDtos {

    /** 禁止实例化 */
    private IpBlacklistDtos() {
    }

    /**
     * 实体转换为响应 DTO。
     *
     * @param rule IpBlacklistRule 黑名单实体
     * @return IpBlacklistRuleResponse 响应 DTO
     */
    public static IpBlacklistRuleResponse toResponse(IpBlacklistRule rule) {
        return new IpBlacklistRuleResponse(
                rule.getId(),
                rule.getIpRule(),
                Boolean.TRUE.equals(rule.getEnabled()),
                rule.getExpiresAt(),
                rule.getRemark(),
                rule.getCreatedBy(),
                rule.getCreatedAt(),
                rule.getUpdatedAt()
        );
    }

    /**
     * 单条 IP 黑名单规则响应。
     *
     * @param id        主键 ID
     * @param ipRule    封禁规则（IP 或 CIDR）
     * @param enabled   是否启用
     * @param expiresAt 过期时间（为空表示永久）
     * @param remark    备注
     * @param createdBy 创建管理员 ID
     * @param createdAt 创建时间
     * @param updatedAt 更新时间
     */
    public record IpBlacklistRuleResponse(
            Long id,
            String ipRule,
            boolean enabled,
            OffsetDateTime expiresAt,
            String remark,
            Long createdBy,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt
    ) {
    }

    /**
     * IP 黑名单分页列表响应。
     *
     * @param rules 规则列表
     * @param total 总条数
     */
    public record IpBlacklistListResponse(
            List<IpBlacklistRuleResponse> rules,
            long total
    ) {
    }

    /**
     * 新增 IP 黑名单规则请求。
     *
     * @param ipRule    封禁规则（IP 或 CIDR）
     * @param enabled   是否启用（默认 true）
     * @param expiresAt 过期时间（为空表示永久）
     * @param remark    备注
     */
    public record CreateIpBlacklistRuleRequest(
            @NotBlank(message = "IP或网段不能为空")
            @Size(max = 64, message = "IP或网段长度不能超过64个字符")
            String ipRule,
            Boolean enabled,
            OffsetDateTime expiresAt,
            @Size(max = 255, message = "备注长度不能超过255个字符")
            String remark
    ) {
    }

    /**
     * 更新 IP 黑名单规则请求。
     *
     * @param id        规则 ID
     * @param ipRule    封禁规则（IP 或 CIDR）
     * @param enabled   是否启用
     * @param expiresAt 过期时间（为空表示永久）
     * @param remark    备注
     */
    public record UpdateIpBlacklistRuleRequest(
            @NotNull(message = "规则ID不能为空")
            Long id,
            @NotBlank(message = "IP或网段不能为空")
            @Size(max = 64, message = "IP或网段长度不能超过64个字符")
            String ipRule,
            @NotNull(message = "启用状态不能为空")
            Boolean enabled,
            OffsetDateTime expiresAt,
            @Size(max = 255, message = "备注长度不能超过255个字符")
            String remark
    ) {
    }

    /**
     * 删除 IP 黑名单规则请求。
     *
     * @param id 规则 ID
     */
    public record DeleteIpBlacklistRuleRequest(
            @NotNull(message = "规则ID不能为空")
            Long id
    ) {
    }
}
