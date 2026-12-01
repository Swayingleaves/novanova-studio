package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import lombok.Data;

/**
 * 参考图库条目实体。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:00:00
 */
@Data
public class ReferenceGalleryItem {

    /** 参考图条目唯一标识。 */
    private String id;

    /** 参考图库类型：pose、costume、portrait、character、prop、scene。 */
    private String libraryType;

    /** 外部来源条目标识。 */
    private String sourceItemId;

    /** 参考图标题。 */
    private String title;

    /** 一级分类。 */
    private String category;

    /** 二级分类。 */
    private String subCategory;

    /** 标签列表。 */
    private List<String> tags;

    /** 提示词与检索关键词。 */
    private String promptKeywords;

    /** 缩略图地址。 */
    private String thumbnailUrl;

    /** 原图或高清预览图地址。 */
    private String imageUrl;

    /** 扩展元数据（如媒体存储键、对象存储信息、角度、尺寸等）。 */
    private Map<String, Object> metadata;

    /** 是否为系统内置条目。 */
    private boolean builtin;

    /** 创建人用户标识（系统内置条目为空）。 */
    private String userId;

    /** 状态：1 启用，0 停用。 */
    private int status;

    /** 排序值，越小越靠前。 */
    private int sortOrder;

    /** 创建时间。 */
    private OffsetDateTime createdAt;

    /** 更新时间。 */
    private OffsetDateTime updatedAt;
}
