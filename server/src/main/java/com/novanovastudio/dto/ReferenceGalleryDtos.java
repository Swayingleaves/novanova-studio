package com.novanovastudio.dto;

import jakarta.validation.constraints.NotBlank;
import java.util.List;
import java.util.Map;

/**
 * 参考图库接口数据传输对象集合。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:00:00
 */
public final class ReferenceGalleryDtos {

    private ReferenceGalleryDtos() {
    }

    /**
     * 参考图库分页查询参数。
     *
     * @param libraryType 参考图库类型
     * @param category    一级分类筛选
     * @param subCategory 二级分类筛选
     * @param keyword     关键词搜索
     * @param page        页码（从 1 开始）
     * @param pageSize    每页条数
     */
    public record ListItemsQuery(
            String libraryType,
            String category,
            String subCategory,
            String angle,
            String styleGroup,
            boolean hotOnly,
            String keyword,
            int page,
            int pageSize) {
    }

    /**
     * 单个参考图条目响应。
     *
     * @param id             条目 ID
     * @param libraryType    参考图库类型
     * @param sourceItemId   外部来源标识
     * @param title          展示标题
     * @param category       一级分类
     * @param subCategory    二级分类
     * @param tags           标签列表
     * @param promptKeywords 提示词与检索关键词
     * @param thumbnailUrl   缩略图地址
     * @param imageUrl       原图或高清预览图地址
     * @param metadata       扩展元数据
     * @param builtin        是否系统内置
     * @param owner          是否为当前用户自建
     * @param createdAt      创建时间 ISO 字符串
     */
    public record ItemResponse(
            String id,
            String libraryType,
            String sourceItemId,
            String title,
            String category,
            String subCategory,
            List<String> tags,
            String promptKeywords,
            String thumbnailUrl,
            String imageUrl,
            Map<String, Object> metadata,
            boolean builtin,
            boolean owner,
            String createdAt) {
    }

    /**
     * 参考图库分页列表响应。
     *
     * @param items         当前页条目列表
     * @param total         符合条件的总条数
     * @param page          当前页码
     * @param pageSize      每页条数
     * @param categories    当前库下可选的一级分类列表
     * @param subCategories 当前库下可选的二级分类列表
     */
    public record ListItemsResponse(
            List<ItemResponse> items,
            long total,
            int page,
            int pageSize,
            List<String> categories,
            List<String> subCategories,
            List<String> angles) {
    }

    /**
     * 新增自定义参考图请求。
     *
     * @param libraryType    参考图库类型
     * @param title          标题
     * @param category       一级分类
     * @param subCategory    二级分类
     * @param tags           标签列表
     * @param promptKeywords 提示词或关键词
     * @param thumbnailUrl   缩略图地址（为空时默认复用 imageUrl）
     * @param imageUrl       图片地址
     * @param metadata       扩展元数据（如 storageKey、mimeType、objectStorage）
     */
    public record CreateItemRequest(
            @NotBlank(message = "参考图库类型不能为空") String libraryType,
            @NotBlank(message = "标题不能为空") String title,
            String category,
            String subCategory,
            List<String> tags,
            String promptKeywords,
            String thumbnailUrl,
            @NotBlank(message = "图片地址不能为空") String imageUrl,
            Map<String, Object> metadata) {
    }

    /**
     * 删除自定义参考图请求。
     *
     * @param id 条目 ID
     */
    public record DeleteItemRequest(
            @NotBlank(message = "参考图ID不能为空") String id) {
    }
}
