package com.novanovastudio.controller;

import com.novanovastudio.common.ApiResponse;
import com.novanovastudio.dto.SiteSettingsDtos;
import com.novanovastudio.security.RequireRole;
import com.novanovastudio.service.SiteSettingsService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * 平台站点配置接口（发卡网配置、页头和页尾配置）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 17:45:00
 */
@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class PlatformSiteSettingsController {

    /** 平台站点配置业务服务。 */
    private final SiteSettingsService service;

    /**
     * 公开读取平台站点配置。
     *
     * @return Mono<ApiResponse<SiteSettings>> 平台站点配置
     */
    @GetMapping("/platform/getSiteSettings")
    public Mono<ApiResponse<SiteSettingsDtos.SiteSettings>> getSiteSettings() {
        return service.getSettings().map(ApiResponse::ok);
    }

    /**
     * 平台管理员保存发卡网配置。
     *
     * @param request SaveCreditStoreSettingsRequest 发卡网配置请求
     * @return Mono<ApiResponse<SiteSettings>> 保存后的站点配置
     */
    @PostMapping("/admin/platform/saveCreditStoreSettings")
    @RequireRole("admin")
    public Mono<ApiResponse<SiteSettingsDtos.SiteSettings>> saveCreditStoreSettings(
            @RequestBody SiteSettingsDtos.SaveCreditStoreSettingsRequest request) {
        return service.saveCreditStoreSettings(request).map(ApiResponse::ok);
    }

    /**
     * 平台管理员保存页头与页尾配置。
     *
     * @param request SaveHeaderFooterSettingsRequest 页头和页尾配置请求
     * @return Mono<ApiResponse<SiteSettings>> 保存后的站点配置
     */
    @PostMapping("/admin/platform/saveHeaderFooterSettings")
    @RequireRole("admin")
    public Mono<ApiResponse<SiteSettingsDtos.SiteSettings>> saveHeaderFooterSettings(
            @RequestBody SiteSettingsDtos.SaveHeaderFooterSettingsRequest request) {
        return service.saveHeaderFooterSettings(request).map(ApiResponse::ok);
    }

    /**
     * 平台管理员保存首页欢迎词配置。
     *
     * @param request SaveHomepageGreetingSettingsRequest 首页欢迎词配置请求
     * @return Mono<ApiResponse<SiteSettings>> 保存后的站点配置
     */
    @PostMapping("/admin/platform/saveHomepageGreetingSettings")
    @RequireRole("admin")
    public Mono<ApiResponse<SiteSettingsDtos.SiteSettings>> saveHomepageGreetingSettings(
            @RequestBody SiteSettingsDtos.SaveHomepageGreetingSettingsRequest request) {
        return service.saveHomepageGreetingSettings(request).map(ApiResponse::ok);
    }

    /**
     * 平台管理员保存对话框上方动效配置。
     *
     * @param request SaveComposerEffectSettingsRequest 对话框上方动效配置请求
     * @return Mono<ApiResponse<SiteSettings>> 保存后的站点配置
     */
    @PostMapping("/admin/platform/saveComposerEffectSettings")
    @RequireRole("admin")
    public Mono<ApiResponse<SiteSettingsDtos.SiteSettings>> saveComposerEffectSettings(
            @RequestBody SiteSettingsDtos.SaveComposerEffectSettingsRequest request) {
        return service.saveComposerEffectSettings(request).map(ApiResponse::ok);
    }
}
