package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.CreationComposerConfigDtos;
import com.novanovastudio.security.RequireRole;
import com.novanovastudio.service.CreationComposerConfigService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 平台全局 AI 对话框组件配置接口。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 19:58:00
 */
@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class PlatformCreationComposerController {

    /** AI 对话框配置业务服务。 */
    private final CreationComposerConfigService service;

    /**
     * 公开读取全部模块的 AI 对话框组件配置。
     *
     * @return 图片页、视频页和首页的完整组件配置列表
     */
    @GetMapping("/platform/listCreationComposerConfigs")
    public Mono<ApiResponse<List<CreationComposerConfigDtos.CreationComposerModuleConfig>>> listCreationComposerConfigs() {
        return service.listConfigs().map(ApiResponse::ok);
    }

    /**
     * 平台管理员独立保存单个模块的 AI 对话框组件配置。
     *
     * @param request 单模块配置保存请求
     * @return 保存后的模块配置
     */
    @PostMapping("/admin/platform/saveCreationComposerConfig")
    @RequireRole("admin")
    public Mono<ApiResponse<CreationComposerConfigDtos.CreationComposerModuleConfig>> saveCreationComposerConfig(
            @RequestBody CreationComposerConfigDtos.SaveCreationComposerConfigRequest request) {
        return service.saveConfig(request).map(ApiResponse::ok);
    }
}
