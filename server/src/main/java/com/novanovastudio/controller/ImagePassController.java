package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.ImagePassDtos;
import com.novanovastudio.dto.PaymentDtos;
import com.novanovastudio.service.CreditPurchaseService;
import com.novanovastudio.service.ImagePassService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 用户端生图畅享卡查询与购买接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-12 23:59
 */
@RestController
@RequestMapping("/api/v1/payment/imagePass")
@RequiredArgsConstructor
public class ImagePassController {

    /** 生图畅享卡服务。 */
    private final ImagePassService imagePassService;
    /** 支付订单服务。 */
    private final CreditPurchaseService creditPurchaseService;

    /**
     * 查询已上架的生图畅享卡商品列表。
     *
     * @return Mono<ApiResponse<ImagePassProductListResponse>> 商品列表
     */
    @GetMapping("/listProducts")
    public Mono<ApiResponse<ImagePassDtos.ImagePassProductListResponse>> listProducts() {
        return imagePassService.listEnabledProducts().map(ApiResponse::ok);
    }

    /**
     * 查询当前用户的生图畅享卡生效状态与今日剩余额度。
     *
     * @return Mono<ApiResponse<UserImagePassStatusResponse>> 权益状态
     */
    @GetMapping("/getMyPass")
    public Mono<ApiResponse<ImagePassDtos.UserImagePassStatusResponse>> getMyPass() {
        return imagePassService.getCurrentUserPassStatus().map(ApiResponse::ok);
    }

    /**
     * 创建生图畅享卡购买订单并生成支付二维码链接。
     *
     * @param request CreateImagePassOrderRequest 商品与支付方式
     * @return Mono<ApiResponse<CreateCreditOrderResponse>> 支付订单信息
     */
    @PostMapping("/createOrder")
    public Mono<ApiResponse<PaymentDtos.CreateCreditOrderResponse>> createOrder(
            @Valid @RequestBody ImagePassDtos.CreateImagePassOrderRequest request) {
        return creditPurchaseService.createImagePassOrder(request).map(ApiResponse::ok);
    }
}
