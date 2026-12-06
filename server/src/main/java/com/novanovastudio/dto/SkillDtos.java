package com.novanovastudio.dto;

import jakarta.validation.constraints.NotBlank;
import java.util.List;

/**
 * 图片和视频生成技能接口数据结构。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-27 00:00
 */
public final class SkillDtos {

    private SkillDtos() {
    }

    /**
     * 用户侧技能选项。
     *
     * @param id 技能ID
     * @param name 技能名称
     * @param description 技能简介
     * @param targetType 适用生成类型：image、video或canvasSettingGraph
     * @param aspectRatio 默认生成比例
     * @param coverUrl 封面地址
     * @param workflowType 服务端识别的视频工作流类型
     * @param systemPrompt 技能流程提示词，画布设定图节点用于保存快照
     */
    public record SkillOption(Long id, String name, String description, String targetType, String coverUrl,
                              String workflowType, String systemPrompt, String aspectRatio, String skillMode) {
        /** 保留八参数构造方式。 */
        public SkillOption(Long id, String name, String description, String targetType, String coverUrl,
                           String workflowType, String systemPrompt, String aspectRatio) {
            this(id, name, description, targetType, coverUrl, workflowType, systemPrompt, aspectRatio, "workflow");
        }
    }

    /**
     * 管理端技能条目。
     *
     * @param id 技能ID
     * @param name 技能名称
     * @param description 技能简介
     * @param targetType 适用范围：image、video、canvas、general或canvasSettingGraph
     * @param systemPrompt 技能流程系统提示词
     * @param aspectRatio 默认生成比例
     * @param coverUrl 封面地址
     * @param status 状态
     * @param sortOrder 排序值
     * @param createdAt 创建时间
     * @param updatedAt 更新时间
     * @param skillMode 技能模式：workflow主流程 | rule规则叠加
     */
    public record SkillItem(Long id, String name, String description, String targetType, String systemPrompt, String coverUrl,
                            String aspectRatio, Integer status, Integer sortOrder, String createdAt, String updatedAt,
                            String category, String subtitle, String audience, List<SkillUsageStep> usageSteps,
                            Long ownerUserId, String reviewStatus, String rejectReason, String authorName, String workflowId,
                            String revisionStatus, String skillMode) {
        /** 保留二十一参数构造方式。 */
        public SkillItem(Long id, String name, String description, String targetType, String systemPrompt, String coverUrl,
                         String aspectRatio, Integer status, Integer sortOrder, String createdAt, String updatedAt,
                         String category, String subtitle, String audience, List<SkillUsageStep> usageSteps,
                         Long ownerUserId, String reviewStatus, String rejectReason, String authorName, String workflowId,
                         String revisionStatus) {
            this(id, name, description, targetType, systemPrompt, coverUrl, aspectRatio, status, sortOrder, createdAt,
                    updatedAt, category, subtitle, audience, usageSteps, ownerUserId, reviewStatus, rejectReason,
                    authorName, workflowId, revisionStatus, "workflow");
        }
    }

    /**
     * 管理端技能列表请求。
     *
     * @param keyword 关键词
     * @param targetType 适用生成类型：image、video或canvasSettingGraph
     * @param status 状态
     * @param page 页码
     * @param pageSize 每页数量
     */
    public record SkillListRequest(String keyword, String targetType, Integer status, int page, int pageSize, String reviewStatus) {
    }

    /**
     * 技能列表响应。
     *
     * @param skills 技能条目
     * @param total 总数
     */
    public record SkillListResponse(List<SkillItem> skills, long total) {
    }

    /**
     * 用户侧技能列表响应。
     *
     * @param skills 技能选项
     */
    public record SkillOptionListResponse(List<SkillOption> skills) {
    }

    /**
     * 创建技能请求。
     *
     * @param name 技能名称
     * @param description 技能简介
     * @param targetType 适用生成类型：image、video或canvasSettingGraph
     * @param systemPrompt 技能流程系统提示词
     * @param aspectRatio 默认生成比例
     * @param coverUrl 封面地址
     * @param status 状态
     * @param sortOrder 排序值
     * @param workflowId 工作流标识，必填且唯一
     */
    public record CreateSkillRequest(@NotBlank(message = "business.skillNameIsRequired") String name,
                                     String description,
                                     @NotBlank(message = "business.skillTypeIsRequired") String targetType,
                                     @NotBlank(message = "business.skillSystemPromptIsRequired") String systemPrompt,
                                     String aspectRatio, String coverUrl,
                                     Integer status, Integer sortOrder,
                                     String category, String subtitle, String audience, List<SkillUsageStep> usageSteps,
                                     String workflowId,
                                     String skillMode) {
        /** 保留十三参数构造方式。 */
        public CreateSkillRequest(String name, String description, String targetType, String systemPrompt,
                                  String aspectRatio, String coverUrl, Integer status, Integer sortOrder,
                                  String category, String subtitle, String audience, List<SkillUsageStep> usageSteps,
                                  String workflowId) {
            this(name, description, targetType, systemPrompt, aspectRatio, coverUrl, status, sortOrder,
                    category, subtitle, audience, usageSteps, workflowId, "workflow");
        }
    }

    /**
     * 更新技能请求。
     *
     * @param id 技能ID
     * @param name 技能名称
     * @param description 技能简介
     * @param targetType 适用范围
     * @param systemPrompt 技能流程系统提示词
     * @param aspectRatio 默认生成比例
     * @param coverUrl 封面地址
     * @param status 状态
     * @param sortOrder 排序值
     * @param workflowId 工作流标识，可为空
     * @param skillMode 技能模式：workflow主流程 | rule规则叠加
     */
    public record UpdateSkillRequest(Long id,
                                     @NotBlank(message = "business.skillNameIsRequired") String name,
                                     String description,
                                     @NotBlank(message = "business.skillTypeIsRequired") String targetType,
                                     @NotBlank(message = "business.skillSystemPromptIsRequired") String systemPrompt,
                                     String aspectRatio, String coverUrl,
                                     Integer status, Integer sortOrder,
                                     String category, String subtitle, String audience, List<SkillUsageStep> usageSteps,
                                     String workflowId,
                                     String skillMode) {
        /** 保留十四参数构造方式。 */
        public UpdateSkillRequest(Long id, String name, String description, String targetType, String systemPrompt,
                                  String aspectRatio, String coverUrl, Integer status, Integer sortOrder,
                                  String category, String subtitle, String audience, List<SkillUsageStep> usageSteps,
                                  String workflowId) {
            this(id, name, description, targetType, systemPrompt, aspectRatio, coverUrl, status, sortOrder,
                    category, subtitle, audience, usageSteps, workflowId, "workflow");
        }
    }

    /**
     * 更新技能状态请求。
     *
     * @param id 技能ID
     * @param status 状态
     */
    public record UpdateSkillStatusRequest(Long id, Integer status) {
    }

    /**
     * 批量删除技能请求。
     *
     * @param ids 技能ID列表
     */
    public record DeleteSkillsRequest(List<Long> ids) {
    }

    /**
     * 使用步骤。
     *
     * @param title 步骤标题
     * @param detail 步骤说明
     */
    public record SkillUsageStep(String title, String detail) {
    }

    /**
     * 市场技能卡片。
     *
     * @param id 技能ID
     * @param name 技能名称
     * @param subtitle 一句话介绍
     * @param description 技能描述
     * @param category 市场分类
     * @param targetType 创作去向
     * @param coverUrl 封面地址
     * @param aspectRatio 默认生成比例
     * @param workflowType 视频工作流类型
     * @param authorName 作者名称，官方技能为空
     * @param official 是否官方技能
     * @param favorited 当前用户是否已收藏
     */
    public record SkillMarketCard(Long id, String name, String subtitle, String description, String category, String targetType,
                                  String coverUrl, String aspectRatio, String workflowType, String authorName,
                                  boolean official, boolean favorited, String skillMode) {
        /** 保留十二参数构造方式。 */
        public SkillMarketCard(Long id, String name, String subtitle, String description, String category, String targetType,
                               String coverUrl, String aspectRatio, String workflowType, String authorName,
                               boolean official, boolean favorited) {
            this(id, name, subtitle, description, category, targetType, coverUrl, aspectRatio, workflowType, authorName,
                    official, favorited, "workflow");
        }
    }

    /**
     * 市场列表响应。
     *
     * @param skills 技能卡片
     * @param total 总数
     */
    public record SkillMarketListResponse(List<SkillMarketCard> skills, long total) {
    }

    /**
     * 技能详情。
     *
     * @param systemPrompt 流程提示词，仅作者可见
     * @param owned 是否当前用户创建
     * @param related 相关技能
     */
    public record SkillDetail(Long id, String name, String subtitle, String description, String category, String targetType,
                              String coverUrl, String aspectRatio, String workflowType, String audience, List<SkillUsageStep> usageSteps,
                              String authorName, boolean official, boolean favorited, Integer status, String reviewStatus,
                              String rejectReason, String systemPrompt, boolean owned, List<SkillMarketCard> related, String workflowId,
                              String revisionStatus, String revisionRejectReason, SkillPendingRevision pendingRevision, String skillMode) {
        /** 保留二十四参数构造方式。 */
        public SkillDetail(Long id, String name, String subtitle, String description, String category, String targetType,
                           String coverUrl, String aspectRatio, String workflowType, String audience, List<SkillUsageStep> usageSteps,
                           String authorName, boolean official, boolean favorited, Integer status, String reviewStatus,
                           String rejectReason, String systemPrompt, boolean owned, List<SkillMarketCard> related, String workflowId,
                           String revisionStatus, String revisionRejectReason, SkillPendingRevision pendingRevision) {
            this(id, name, subtitle, description, category, targetType, coverUrl, aspectRatio, workflowType, audience,
                    usageSteps, authorName, official, favorited, status, reviewStatus, rejectReason, systemPrompt,
                    owned, related, workflowId, revisionStatus, revisionRejectReason, pendingRevision, "workflow");
        }
    }

    /**
     * 作者正在审核中的更新。市场和创作页仍使用已发布内容。
     */
    public record SkillPendingRevision(String name, String subtitle, String description, String category, String targetType,
                                       String coverUrl, String aspectRatio, String audience, List<SkillUsageStep> usageSteps,
                                       String systemPrompt, String workflowId, String skillMode) {
        /** 保留十一参数构造方式。 */
        public SkillPendingRevision(String name, String subtitle, String description, String category, String targetType,
                                    String coverUrl, String aspectRatio, String audience, List<SkillUsageStep> usageSteps,
                                    String systemPrompt, String workflowId) {
            this(name, subtitle, description, category, targetType, coverUrl, aspectRatio, audience, usageSteps,
                    systemPrompt, workflowId, "workflow");
        }
    }

    /**
     * 我的技能卡片。
     */
    public record SkillMineCard(Long id, String name, String subtitle, String description, String category, String targetType,
                                String coverUrl, String aspectRatio, String workflowType, String authorName, boolean official,
                                boolean favorited, Integer status, String reviewStatus, String rejectReason, boolean owned,
                                String revisionStatus, String skillMode) {
        /** 保留十七参数构造方式。 */
        public SkillMineCard(Long id, String name, String subtitle, String description, String category, String targetType,
                             String coverUrl, String aspectRatio, String workflowType, String authorName, boolean official,
                             boolean favorited, Integer status, String reviewStatus, String rejectReason, boolean owned,
                             String revisionStatus) {
            this(id, name, subtitle, description, category, targetType, coverUrl, aspectRatio, workflowType, authorName,
                    official, favorited, status, reviewStatus, rejectReason, owned, revisionStatus, "workflow");
        }
    }

    /**
     * 我的技能列表响应。
     *
     * @param skills 技能卡片
     * @param total 总数
     */
    public record SkillMineListResponse(List<SkillMineCard> skills, long total) {
    }

    /**
     * 用户保存技能请求。
     *
     * @param id 技能ID，创建时为空
     * @param name 技能名称
     * @param subtitle 一句话介绍
     * @param description 技能描述
     * @param category 市场分类
     * @param targetType 创作去向：image或video
     * @param systemPrompt 技能流程系统提示词
     * @param aspectRatio 默认生成比例
     * @param coverUrl 封面地址
     * @param audience 适合人群
     * @param usageSteps 使用步骤
     * @param workflowId 工作流标识，必填且唯一
     */
    public record SaveUserSkillRequest(Long id,
                                       @NotBlank(message = "business.skillNameIsRequired") String name,
                                       String subtitle,
                                       String description,
                                       String category,
                                       @NotBlank(message = "business.skillTypeIsRequired") String targetType,
                                       @NotBlank(message = "business.skillSystemPromptIsRequired") String systemPrompt,
                                       String aspectRatio, String coverUrl, String audience, List<SkillUsageStep> usageSteps,
                                       String workflowId,
                                       String skillMode) {
        /** 保留十二参数构造方式。 */
        public SaveUserSkillRequest(Long id, String name, String subtitle, String description, String category,
                                    String targetType, String systemPrompt, String aspectRatio, String coverUrl,
                                    String audience, List<SkillUsageStep> usageSteps, String workflowId) {
            this(id, name, subtitle, description, category, targetType, systemPrompt, aspectRatio, coverUrl,
                    audience, usageSteps, workflowId, "workflow");
        }
    }

    /**
     * 技能ID请求。
     *
     * @param id 技能ID
     */
    public record SkillIdRequest(Long id) {
    }

    /**
     * 审核技能请求。
     *
     * @param id 技能ID
     * @param approved 是否通过
     * @param reason 驳回原因
     */
    public record ReviewSkillRequest(Long id, Boolean approved, String reason) {
    }
}
