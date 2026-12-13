package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ImagePassDtos;
import com.novanovastudio.security.AdminGuard;
import com.novanovastudio.security.RequireRole;
import com.novanovastudio.service.ImagePassService;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 管理员生图畅享卡商品与用户权益管理接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 23:59
 */
@RestController
@RequestMapping("/api/v1/admin/imagePass")
@RequireRole("admin")
@RequiredArgsConstructor
public class ImagePassAdminController {

    /** 生图畅享卡服务。 */
    private final ImagePassService imagePassService;
    /** 管理员权限校验。 */
    private final AdminGuard adminGuard;

    /** 查询全部生图畅享卡商品。 */
    @GetMapping("/listProducts")
    public Mono<ApiResponse<List<ImagePassDtos.ImagePassProductResponse>>> listProducts() {
        return adminGuard.requireAdmin().then(imagePassService.listAllProducts()).map(ApiResponse::ok);
    }

    /** 新增生图畅享卡商品。 */
    @PostMapping("/createProduct")
    public Mono<ApiResponse<ImagePassDtos.ImagePassProductResponse>> createProduct(
            @Valid @RequestBody ImagePassDtos.CreateImagePassProductRequest request) {
        return adminGuard.requireAdmin().then(imagePassService.createProduct(request)).map(ApiResponse::ok);
    }

    /** 修改生图畅享卡商品。 */
    @PostMapping("/updateProduct")
    public Mono<ApiResponse<ImagePassDtos.ImagePassProductResponse>> updateProduct(
            @Valid @RequestBody ImagePassDtos.UpdateImagePassProductRequest request) {
        return adminGuard.requireAdmin().then(imagePassService.updateProduct(request)).map(ApiResponse::ok);
    }

    /** 启用或停用生图畅享卡商品。 */
    @PostMapping("/updateProductStatus")
    public Mono<ApiResponse<ImagePassDtos.ImagePassProductResponse>> updateProductStatus(
            @Valid @RequestBody ImagePassDtos.UpdateImagePassProductStatusRequest request) {
        return adminGuard.requireAdmin().then(imagePassService.updateProductStatus(request)).map(ApiResponse::ok);
    }

    /** 分页查询用户持有的生图畅享卡权益记录。 */
    @GetMapping("/listUserPasses")
    public Mono<ApiResponse<ImagePassDtos.AdminUserImagePassListResponse>> listUserPasses(
            @RequestParam(required = false) Long userId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        return adminGuard.requireAdmin()
                .then(Mono.defer(() -> imagePassService.listAdminPasses(userId, status, keyword, page, pageSize)))
                .map(ApiResponse::ok);
    }

    /** 管理员手动为用户发放或顺延生图畅享卡。 */
    @PostMapping("/grantUserPass")
    public Mono<ApiResponse<ImagePassDtos.AdminUserImagePassItem>> grantUserPass(
            @Valid @RequestBody ImagePassDtos.AdminGrantImagePassRequest request) {
        return adminGuard.requireAdmin().then(imagePassService.adminGrantPass(request)).map(ApiResponse::ok);
    }

    /** 管理员为生效中的生图畅享卡手动续期。 */
    @PostMapping("/extendUserPass")
    public Mono<ApiResponse<ImagePassDtos.AdminUserImagePassItem>> extendUserPass(
            @Valid @RequestBody ImagePassDtos.AdminExtendImagePassRequest request) {
        return adminGuard.requireAdmin().then(imagePassService.adminExtendPass(request)).map(ApiResponse::ok);
    }

    /** 管理员撤销生效中的生图畅享卡。 */
    @PostMapping("/revokeUserPass")
    public Mono<ApiResponse<ImagePassDtos.AdminUserImagePassItem>> revokeUserPass(
            @Valid @RequestBody ImagePassDtos.AdminRevokeImagePassRequest request) {
        return adminGuard.requireAdmin().then(imagePassService.adminRevokePass(request)).map(ApiResponse::ok);
    }
}
