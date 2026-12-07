package com.novanovastudio.dto;

/**
 * 平台站点配置接口数据结构。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 17:45:00
 */
public final class SiteSettingsDtos {

    private SiteSettingsDtos() {
    }

    /**
     * 平台站点配置响应。
     *
     * @param creditStoreUrl String 发卡网站地址，未配置时为 null
     * @param githubUrl String 页头展示的项目 GitHub 仓库地址，未配置时为 null
     * @param icpRecordNumber String 前端页脚展示的 ICP 备案号，未配置时为 null
     * @param footerBrandText String 前端首页页脚左侧品牌文案，留空时为空字符串
     * @param footerCopyrightText String 前端首页页脚右侧版权文案，留空时为空字符串
     */
    public record SiteSettings(
            String creditStoreUrl,
            String githubUrl,
            String icpRecordNumber,
            String footerBrandText,
            String footerCopyrightText
    ) {
    }

    /**
     * 保存平台发卡网配置请求。
     *
     * @param creditStoreUrl String 发卡网站地址，可为空
     */
    public record SaveCreditStoreSettingsRequest(
            String creditStoreUrl
    ) {
    }

    /**
     * 保存平台页头与页尾配置请求。
     *
     * @param githubUrl String 页头展示的项目 GitHub 仓库地址，可为空
     * @param icpRecordNumber String 页脚展示的 ICP 备案号，可为空
     * @param footerBrandText String 页脚左侧品牌文案，可为空
     * @param footerCopyrightText String 页脚右侧版权文案，可为空
     */
    public record SaveHeaderFooterSettingsRequest(
            String githubUrl,
            String icpRecordNumber,
            String footerBrandText,
            String footerCopyrightText
    ) {
    }
}
