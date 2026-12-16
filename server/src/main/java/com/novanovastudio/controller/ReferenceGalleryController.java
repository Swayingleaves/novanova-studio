package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ReferenceGalleryDtos;
import com.novanovastudio.security.RequireRole;
import com.novanovastudio.service.ReferenceGalleryService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 参考图库 HTTP 接口控制器。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 17:00:00
 */
@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class ReferenceGalleryController {

    /** 参考图库业务服务。 */
    private final ReferenceGalleryService referenceGalleryService;

    /**
     * 分页查询指定参考图库的条目及分类筛选项。
     *
     * @param libraryType 参考图库类型（pose/costume/portrait/character/prop/scene）
     * @param category    一级分类筛选
     * @param subCategory 二级分类筛选
     * @param keyword     关键词搜索
     * @param page        页码
     * @param pageSize    每页条数
     * @return 分页结果响应
     */
    @GetMapping("/referenceGallery/listItems")
    public Mono<ApiResponse<ReferenceGalleryDtos.ListItemsResponse>> listItems(
            @RequestParam String libraryType,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String subCategory,
            @RequestParam(required = false) String angle,
            @RequestParam(required = false) String styleGroup,
            @RequestParam(defaultValue = "false") boolean hotOnly,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "24") int pageSize) {
        ReferenceGalleryDtos.ListItemsQuery query = new ReferenceGalleryDtos.ListItemsQuery(
                libraryType, category, subCategory, angle, styleGroup, hotOnly, keyword, page, pageSize);
        return referenceGalleryService.listItems(query).map(ApiResponse::ok);
    }

    /**
     * 为已发布的参考图获取附件下载地址。
     *
     * @param id 参考图条目标识
     * @return 新签发的下载地址
     */
    @GetMapping("/referenceGallery/getDownloadUrl")
    public Mono<ApiResponse<String>> getDownloadUrl(@RequestParam String id) {
        return referenceGalleryService.getDownloadUrl(id).map(ApiResponse::ok);
    }

    /**
     * 管理员新增参考图条目。
     *
     * @param request 新增参考图请求
     * @return 新增后的参考图信息
     */
    @RequireRole("admin")
    @PostMapping("/referenceGallery/createItem")
    public Mono<ApiResponse<ReferenceGalleryDtos.ItemResponse>> createItem(
            @Valid @RequestBody ReferenceGalleryDtos.CreateItemRequest request) {
        return referenceGalleryService.createItem(request).map(ApiResponse::ok);
    }

    /**
     * 管理员删除自定义参考图条目。
     *
     * @param request 删除请求
     * @return 删除结果
     */
    @RequireRole("admin")
    @PostMapping("/referenceGallery/deleteItem")
    public Mono<ApiResponse<String>> deleteItem(
            @Valid @RequestBody ReferenceGalleryDtos.DeleteItemRequest request) {
        return referenceGalleryService.deleteItem(request.id()).thenReturn(ApiResponse.ok("ok"));
    }
}
