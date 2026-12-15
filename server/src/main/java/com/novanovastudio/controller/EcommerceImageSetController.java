package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.EcommerceDtos.*;
import com.novanovastudio.service.EcommerceImageSetService;
import jakarta.validation.Valid;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Mono;

/**
 * 商品套图接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-15 00:41
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/ecommerce")
public class EcommerceImageSetController {
    private final EcommerceImageSetService service;

    /**
     * 逐项计算套图初始报价。
     * @param plan 方案内容
     * @return 各项预计积分
     */
    @PostMapping("/quoteImageSet")
    public Mono<ApiResponse<List<BigDecimal>>> quoteImageSet(@RequestBody @Valid SetPlan plan) {
        return service.quote(plan).map(ApiResponse::ok);
    }

    /**
     * 保存不可变套图方案。
     * @param start 创建请求
     * @return 已保存方案
     */
    @PostMapping("/createImageSet")
    public Mono<ApiResponse<SetRecord>> createImageSet(@RequestBody @Valid StartSet start) {
        return service.start(start).map(ApiResponse::ok);
    }

    /**
     * 分页列出当前用户的作品。
     * @param status 作品状态
     * @param page 页码，从一开始
     * @return 分页作品与统计
     */
    @GetMapping("/listImageSets")
    public Mono<ApiResponse<Works<SetSummary>>> listImageSets(
            @RequestParam(defaultValue = "") String status, @RequestParam(defaultValue = "1") int page) {
        return service.list(status, page).map(ApiResponse::ok);
    }

    /**
     * 恢复方案和尝试记录。
     * @param setId 套图标识
     * @return 当前进度
     */
    @GetMapping("/getImageSet")
    public Mono<ApiResponse<SetProgress>> getImageSet(@RequestParam UUID setId) {
        return service.progress(setId).map(ApiResponse::ok);
    }

    /**
     * 确认主视觉版本。
     * @param choice 主视觉选择
     * @return 更新行数
     */
    @PostMapping("/confirmMainImage")
    public Mono<ApiResponse<Long>> confirmMainImage(@RequestBody @Valid ChooseMain choice) {
        return service.choose(choice).map(ApiResponse::ok);
    }

    /**
     * 按当前主视觉重新核价。
     * @param setId 套图标识
     * @return 逐项报价
     */
    @GetMapping("/quoteRemainingItems")
    public Mono<ApiResponse<List<BigDecimal>>> quoteRemainingItems(@RequestParam UUID setId) {
        return service.requote(setId).map(ApiResponse::ok);
    }

    /**
     * 提交新分项或重新生成。
     * @param item 确认价格及尝试序号
     * @return 已受理的尝试序号
     */
    @PostMapping("/submitImageSetItem")
    public Mono<ApiResponse<Integer>> submitImageSetItem(@RequestBody @Valid SubmitItem item) {
        return service.submit(item).map(ApiResponse::ok);
    }

    /**
     * 停止未提交的分项。
     * @param request 停止请求
     * @return 匹配行数
     */
    @PostMapping("/stopImageSet")
    public Mono<ApiResponse<Long>> stopImageSet(@RequestBody @Valid StopSet request) {
        return service.stop(request.setId()).map(ApiResponse::ok);
    }
}
