package com.novanovastudio.dto;

import java.util.List;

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
     * 页脚自定义链接分组下的单条列表项。
     *
     * @param label String 展示名称
     * @param url String 可选跳转链接（支持 http/https、mailto:、tel: 或站内路径），留空时按纯文本/二维码触发展示
     * @param iconUrl String 可选图标或品牌 Logo 图片地址
     * @param qrCodeUrl String 可选二维码弹窗图片地址
     */
    public record FooterLinkItem(
            String label,
            String url,
            String iconUrl,
            String qrCodeUrl
    ) {
    }

    /**
     * 页脚自定义链接分组（如“合作伙伴”、“联系方式”）。
     *
     * @param title String 分组标题
     * @param items List<FooterLinkItem> 分组下的条目列表
     */
    public record FooterLinkGroup(
            String title,
            List<FooterLinkItem> items
    ) {
    }

    /**
     * 首页欢迎词分段字体配置。
     *
     * @param start int 起始字符下标（含，基于 UTF-16 字符串偏移）
     * @param end int 结束字符下标（不含）
     * @param fontKey String 预设字体键（bricolage、syne、fredoka、serif、mono）
     */
    public record GreetingFontSpan(
            int start,
            int end,
            String fontKey
    ) {
    }

    /**
     * 平台站点配置响应。
     *
     * @param creditStoreUrl String 发卡网站地址，未配置时为 null
     * @param brandName String 平台品牌名称，默认为 Novanova Studio
     * @param brandLogoUrl String 平台品牌图标地址，未配置时为 null
     * @param brandIntroduction String 平台品牌简介/副标题，留空时为空字符串
     * @param githubUrl String 页头展示的项目 GitHub 仓库地址，未配置时为 null
     * @param icpRecordNumber String 前端页脚展示的 ICP 备案号，未配置时为 null
     * @param footerBrandText String 前端首页页脚左侧品牌文案，留空时为空字符串
     * @param footerCopyrightText String 前端首页页脚右侧版权文案，留空时为空字符串
     * @param footerLinkGroups List<FooterLinkGroup> 前端首页页脚自定义链接分组列表
     * @param homepageGreetingText String 首页欢迎词自定义文案，未配置时为 null
     * @param homepageGreetingShowLogo boolean 首页欢迎词左侧是否显示品牌 Logo
     * @param homepageGreetingSpans List<GreetingFontSpan> 首页欢迎词分段字体配置
     * @param composerEffectEnabled boolean 对话框上方动效是否开启
     * @param composerEffectTheme String 对话框上方动效预设主题（snow、firecracker、flower、leaf、confetti、apple、christmas）
     * @param composerEffectDensity int 对话框上方动效飘落密度（20-100）
     * @param composerEffectPileHeight int 对话框上方动效底部堆积高度像素（0-28）
     * @param composerEffectCascadeEnabled boolean 首页对话框动效是否开启向下流淌效果
     */
    public record SiteSettings(
            String creditStoreUrl,
            String brandName,
            String brandLogoUrl,
            String brandIntroduction,
            String githubUrl,
            String icpRecordNumber,
            String footerBrandText,
            String footerCopyrightText,
            List<FooterLinkGroup> footerLinkGroups,
            String homepageGreetingText,
            boolean homepageGreetingShowLogo,
            List<GreetingFontSpan> homepageGreetingSpans,
            boolean composerEffectEnabled,
            String composerEffectTheme,
            int composerEffectDensity,
            int composerEffectPileHeight,
            boolean composerEffectCascadeEnabled
    ) {

        /** 兼容仅传入站点品牌与页脚字段的既有构造调用。 */
        public SiteSettings(
                String creditStoreUrl,
                String brandName,
                String brandLogoUrl,
                String brandIntroduction,
                String githubUrl,
                String icpRecordNumber,
                String footerBrandText,
                String footerCopyrightText,
                List<FooterLinkGroup> footerLinkGroups) {
            this(
                    creditStoreUrl,
                    brandName,
                    brandLogoUrl,
                    brandIntroduction,
                    githubUrl,
                    icpRecordNumber,
                    footerBrandText,
                    footerCopyrightText,
                    footerLinkGroups,
                    null,
                    true,
                    List.of(),
                    false,
                    "snow",
                    60,
                    16,
                    false);
        }

        /** 兼容未传入对话框上方动效字段的既有构造调用。 */
        public SiteSettings(
                String creditStoreUrl,
                String brandName,
                String brandLogoUrl,
                String brandIntroduction,
                String githubUrl,
                String icpRecordNumber,
                String footerBrandText,
                String footerCopyrightText,
                List<FooterLinkGroup> footerLinkGroups,
                String homepageGreetingText,
                boolean homepageGreetingShowLogo,
                List<GreetingFontSpan> homepageGreetingSpans) {
            this(
                    creditStoreUrl,
                    brandName,
                    brandLogoUrl,
                    brandIntroduction,
                    githubUrl,
                    icpRecordNumber,
                    footerBrandText,
                    footerCopyrightText,
                    footerLinkGroups,
                    homepageGreetingText,
                    homepageGreetingShowLogo,
                    homepageGreetingSpans,
                    false,
                    "snow",
                    60,
                    16,
                    false);
        }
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
     * 保存平台站点品牌与页头页尾配置请求。
     *
     * @param brandName String 平台品牌名称，必填
     * @param brandLogoUrl String 平台品牌图标地址，可为空
     * @param brandIntroduction String 平台品牌简介/副标题，可为空
     * @param githubUrl String 页头展示的项目 GitHub 仓库地址，可为空
     * @param icpRecordNumber String 页脚展示的 ICP 备案号，可为空
     * @param footerBrandText String 页脚左侧品牌文案，可为空
     * @param footerCopyrightText String 页脚右侧版权文案，可为空
     * @param footerLinkGroups List<FooterLinkGroup> 页脚自定义链接分组列表，可为空
     */
    public record SaveHeaderFooterSettingsRequest(
            String brandName,
            String brandLogoUrl,
            String brandIntroduction,
            String githubUrl,
            String icpRecordNumber,
            String footerBrandText,
            String footerCopyrightText,
            List<FooterLinkGroup> footerLinkGroups
    ) {
    }

    /**
     * 保存首页欢迎词配置请求。
     *
     * @param text String 自定义欢迎词文案，最多 80 字，为空时回退系统默认多语言欢迎词
     * @param showLogo Boolean 左侧是否显示站点品牌 Logo
     * @param spans List<GreetingFontSpan> 分段字体配置列表
     */
    public record SaveHomepageGreetingSettingsRequest(
            String text,
            Boolean showLogo,
            List<GreetingFontSpan> spans
    ) {
    }

    /**
     * 保存对话框上方动效配置请求。
     *
     * @param enabled Boolean 是否开启对话框上方动效
     * @param theme String 预设主题（snow、firecracker、flower、leaf、confetti、apple、christmas）
     * @param density Integer 飘落密度（20-100）
     * @param pileHeight Integer 底部堆积高度像素（0-28）
     * @param cascadeEnabled Boolean 是否开启首页向下流淌效果，为空时默认关闭
     */
    public record SaveComposerEffectSettingsRequest(
            Boolean enabled,
            String theme,
            Integer density,
            Integer pileHeight,
            Boolean cascadeEnabled
    ) {
    }
}
