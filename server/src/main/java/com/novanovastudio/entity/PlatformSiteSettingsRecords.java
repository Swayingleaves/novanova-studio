package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import lombok.Data;

/**
 * 平台站点配置实体集合。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 17:45:00
 */
public final class PlatformSiteSettingsRecords {

    private PlatformSiteSettingsRecords() {
    }

    /**
     * 平台站点配置记录。
     */
    @Data
    public static class SiteSettingsRecord {

        /** 发卡网站地址 */
        private String creditStoreUrl;

        /** 平台品牌名称 */
        private String brandName;

        /** 平台品牌图标地址 */
        private String brandLogoUrl;

        /** 平台品牌简介/副标题 */
        private String brandIntroduction;

        /** 页头展示的项目 GitHub 仓库地址 */
        private String githubUrl;

        /** 前端首页页脚展示的 ICP 备案号 */
        private String icpRecordNumber;

        /** 前端首页页脚左侧品牌文案 */
        private String footerBrandText;

        /** 前端首页页脚右侧版权文案 */
        private String footerCopyrightText;

        /** 前端首页页脚自定义链接分组 JSON 数组 */
        private String footerLinkGroupsJson;

        /** 首页欢迎词自定义文案，为空时沿用系统默认多语言欢迎词 */
        private String homepageGreetingText;

        /** 首页欢迎词左侧是否显示品牌 Logo */
        private Boolean homepageGreetingShowLogo;

        /** 首页欢迎词分段字体配置 JSON 数组 */
        private String homepageGreetingSpansJson;

        /** 对话框上方动效总开关 */
        private Boolean composerEffectEnabled;

        /** 对话框上方动效预设主题 */
        private String composerEffectTheme;

        /** 对话框上方动效飘落密度（20-100） */
        private Integer composerEffectDensity;

        /** 对话框上方动效底部堆积高度像素（0-28） */
        private Integer composerEffectPileHeight;

        /** 首页对话框动效是否开启向下流淌效果 */
        private Boolean composerEffectCascadeEnabled;

        /** 创建时间 */
        private OffsetDateTime createdAt;

        /** 更新时间 */
        private OffsetDateTime updatedAt;
    }
}
