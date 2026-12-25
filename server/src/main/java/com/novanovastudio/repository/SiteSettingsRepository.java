package com.novanovastudio.repository;

import com.novanovastudio.entity.PlatformSiteSettingsRecords;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.stereotype.Repository;
import reactor.core.publisher.Mono;

/**
 * 平台站点配置数据访问层。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 17:45:00
 */
@Repository
@RequiredArgsConstructor
public class SiteSettingsRepository {

    /** 数据库客户端。 */
    private final DatabaseClient databaseClient;

    /**
     * 读取唯一的平台站点配置记录。
     *
     * @return Mono<SiteSettingsRecord> 配置记录
     */
    public Mono<PlatformSiteSettingsRecords.SiteSettingsRecord> findSingleton() {
        return databaseClient.sql("""
                        SELECT credit_store_url, brand_name, brand_logo_url, brand_introduction,
                               github_url, icp_record_number,
                               footer_brand_text, footer_copyright_text,
                               footer_link_groups::text AS footer_link_groups,
                               homepage_greeting_text, homepage_greeting_show_logo,
                               homepage_greeting_spans::text AS homepage_greeting_spans,
                               composer_effect_enabled, composer_effect_theme,
                               composer_effect_density, composer_effect_pile_height,
                               composer_effect_cascade_enabled,
                               created_at, updated_at
                        FROM platform_site_settings
                        WHERE id = 1
                        """)
                .map((row, metadata) -> mapRecord(row))
                .one();
    }

    /**
     * 更新平台发卡网配置并返回最新落库记录。
     *
     * @param creditStoreUrl String 发卡网站地址
     * @return Mono<SiteSettingsRecord> 更新后的配置记录
     */
    public Mono<PlatformSiteSettingsRecords.SiteSettingsRecord> upsertCreditStoreUrl(String creditStoreUrl) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                        INSERT INTO platform_site_settings(id, credit_store_url)
                        VALUES (1, :creditStoreUrl)
                        ON CONFLICT (id) DO UPDATE SET
                            credit_store_url = EXCLUDED.credit_store_url,
                            updated_at = CURRENT_TIMESTAMP
                        RETURNING credit_store_url, brand_name, brand_logo_url, brand_introduction,
                                  github_url, icp_record_number,
                                  footer_brand_text, footer_copyright_text,
                                  footer_link_groups::text AS footer_link_groups,
                                  homepage_greeting_text, homepage_greeting_show_logo,
                                  homepage_greeting_spans::text AS homepage_greeting_spans,
                                  composer_effect_enabled, composer_effect_theme,
                                  composer_effect_density, composer_effect_pile_height,
                                  composer_effect_cascade_enabled,
                                  created_at, updated_at
                        """);
        spec = R2dbcBindings.bindNullable(spec, "creditStoreUrl", creditStoreUrl, String.class);
        return spec.map((row, metadata) -> mapRecord(row)).one();
    }

    /**
     * 更新平台站点品牌与页头页尾配置并返回最新落库记录。
     *
     * @param brandName String 平台品牌名称
     * @param brandLogoUrl String 平台品牌图标地址
     * @param brandIntroduction String 平台品牌简介/副标题
     * @param githubUrl String GitHub 仓库地址
     * @param icpRecordNumber String ICP 备案号
     * @param footerBrandText String 页脚左侧品牌文案
     * @param footerCopyrightText String 页脚右侧版权文案
     * @param footerLinkGroupsJson String 页脚自定义链接分组 JSON 字符串
     * @return Mono<SiteSettingsRecord> 更新后的配置记录
     */
    public Mono<PlatformSiteSettingsRecords.SiteSettingsRecord> upsertHeaderFooterSettings(
            String brandName,
            String brandLogoUrl,
            String brandIntroduction,
            String githubUrl,
            String icpRecordNumber,
            String footerBrandText,
            String footerCopyrightText,
            String footerLinkGroupsJson) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                        INSERT INTO platform_site_settings(
                            id, brand_name, brand_logo_url, brand_introduction,
                            github_url, icp_record_number, footer_brand_text,
                            footer_copyright_text, footer_link_groups
                        )
                        VALUES (1, :brandName, :brandLogoUrl, :brandIntroduction,
                                :githubUrl, :icpRecordNumber, :footerBrandText,
                                :footerCopyrightText, :footerLinkGroups::jsonb)
                        ON CONFLICT (id) DO UPDATE SET
                            brand_name = EXCLUDED.brand_name,
                            brand_logo_url = EXCLUDED.brand_logo_url,
                            brand_introduction = EXCLUDED.brand_introduction,
                            github_url = EXCLUDED.github_url,
                            icp_record_number = EXCLUDED.icp_record_number,
                            footer_brand_text = EXCLUDED.footer_brand_text,
                            footer_copyright_text = EXCLUDED.footer_copyright_text,
                            footer_link_groups = EXCLUDED.footer_link_groups,
                            updated_at = CURRENT_TIMESTAMP
                        RETURNING credit_store_url, brand_name, brand_logo_url, brand_introduction,
                                  github_url, icp_record_number,
                                  footer_brand_text, footer_copyright_text,
                                  footer_link_groups::text AS footer_link_groups,
                                  homepage_greeting_text, homepage_greeting_show_logo,
                                  homepage_greeting_spans::text AS homepage_greeting_spans,
                                  composer_effect_enabled, composer_effect_theme,
                                  composer_effect_density, composer_effect_pile_height,
                                  composer_effect_cascade_enabled,
                                  created_at, updated_at
                        """);
        spec = spec.bind("brandName", brandName);
        spec = R2dbcBindings.bindNullable(spec, "brandLogoUrl", brandLogoUrl, String.class);
        spec = spec.bind("brandIntroduction", brandIntroduction);
        spec = R2dbcBindings.bindNullable(spec, "githubUrl", githubUrl, String.class);
        spec = R2dbcBindings.bindNullable(spec, "icpRecordNumber", icpRecordNumber, String.class);
        spec = spec.bind("footerBrandText", footerBrandText);
        spec = spec.bind("footerCopyrightText", footerCopyrightText);
        spec = spec.bind("footerLinkGroups", footerLinkGroupsJson);
        return spec.map((row, metadata) -> mapRecord(row)).one();
    }

    /**
     * 更新首页欢迎词配置并返回最新落库记录。
     *
     * @param text String 自定义欢迎词文案，可为 null
     * @param showLogo boolean 左侧是否显示品牌 Logo
     * @param spansJson String 分段字体配置 JSON 字符串
     * @return Mono<SiteSettingsRecord> 更新后的配置记录
     */
    public Mono<PlatformSiteSettingsRecords.SiteSettingsRecord> upsertHomepageGreetingSettings(
            String text,
            boolean showLogo,
            String spansJson) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                        INSERT INTO platform_site_settings(
                            id, homepage_greeting_text, homepage_greeting_show_logo, homepage_greeting_spans
                        )
                        VALUES (1, :greetingText, :showLogo, CAST(:greetingSpans AS JSONB))
                        ON CONFLICT (id) DO UPDATE SET
                            homepage_greeting_text = EXCLUDED.homepage_greeting_text,
                            homepage_greeting_show_logo = EXCLUDED.homepage_greeting_show_logo,
                            homepage_greeting_spans = EXCLUDED.homepage_greeting_spans,
                            updated_at = CURRENT_TIMESTAMP
                        RETURNING credit_store_url, brand_name, brand_logo_url, brand_introduction,
                                  github_url, icp_record_number,
                                  footer_brand_text, footer_copyright_text,
                                  footer_link_groups::text AS footer_link_groups,
                                  homepage_greeting_text, homepage_greeting_show_logo,
                                  homepage_greeting_spans::text AS homepage_greeting_spans,
                                  composer_effect_enabled, composer_effect_theme,
                                  composer_effect_density, composer_effect_pile_height,
                                  composer_effect_cascade_enabled,
                                  created_at, updated_at
                        """);
        spec = R2dbcBindings.bindNullable(spec, "greetingText", text, String.class);
        spec = spec.bind("showLogo", showLogo);
        spec = spec.bind("greetingSpans", spansJson);
        return spec.map((row, metadata) -> mapRecord(row)).one();
    }

    /**
     * 更新对话框上方动效配置并返回最新落库记录。
     *
     * @param enabled boolean 是否开启
     * @param theme String 预设主题
     * @param density int 飘落密度（20-100）
     * @param pileHeight int 底部堆积高度像素（0-28）
     * @param cascadeEnabled boolean 是否开启首页向下流淌效果
     * @return Mono<SiteSettingsRecord> 更新后的配置记录
     */
    public Mono<PlatformSiteSettingsRecords.SiteSettingsRecord> upsertComposerEffectSettings(
            boolean enabled,
            String theme,
            int density,
            int pileHeight,
            boolean cascadeEnabled) {
        DatabaseClient.GenericExecuteSpec spec = databaseClient.sql("""
                        INSERT INTO platform_site_settings(
                            id, composer_effect_enabled, composer_effect_theme,
                            composer_effect_density, composer_effect_pile_height,
                            composer_effect_cascade_enabled
                        )
                        VALUES (1, :composerEffectEnabled, :composerEffectTheme,
                                :composerEffectDensity, :composerEffectPileHeight,
                                :composerEffectCascadeEnabled)
                        ON CONFLICT (id) DO UPDATE SET
                            composer_effect_enabled = EXCLUDED.composer_effect_enabled,
                            composer_effect_theme = EXCLUDED.composer_effect_theme,
                            composer_effect_density = EXCLUDED.composer_effect_density,
                            composer_effect_pile_height = EXCLUDED.composer_effect_pile_height,
                            composer_effect_cascade_enabled = EXCLUDED.composer_effect_cascade_enabled,
                            updated_at = CURRENT_TIMESTAMP
                        RETURNING credit_store_url, brand_name, brand_logo_url, brand_introduction,
                                  github_url, icp_record_number,
                                  footer_brand_text, footer_copyright_text,
                                  footer_link_groups::text AS footer_link_groups,
                                  homepage_greeting_text, homepage_greeting_show_logo,
                                  homepage_greeting_spans::text AS homepage_greeting_spans,
                                  composer_effect_enabled, composer_effect_theme,
                                  composer_effect_density, composer_effect_pile_height,
                                  composer_effect_cascade_enabled,
                                  created_at, updated_at
                        """);
        spec = spec.bind("composerEffectEnabled", enabled);
        spec = spec.bind("composerEffectTheme", theme);
        spec = spec.bind("composerEffectDensity", density);
        spec = spec.bind("composerEffectPileHeight", pileHeight);
        spec = spec.bind("composerEffectCascadeEnabled", cascadeEnabled);
        return spec.map((row, metadata) -> mapRecord(row)).one();
    }

    /**
     * 将数据库行映射为平台站点配置实体。
     *
     * @param row io.r2dbc.spi.Row 数据库行
     * @return SiteSettingsRecord 配置实体记录
     */
    private PlatformSiteSettingsRecords.SiteSettingsRecord mapRecord(io.r2dbc.spi.Row row) {
        PlatformSiteSettingsRecords.SiteSettingsRecord record =
                new PlatformSiteSettingsRecords.SiteSettingsRecord();
        record.setCreditStoreUrl(row.get("credit_store_url", String.class));
        record.setBrandName(row.get("brand_name", String.class));
        record.setBrandLogoUrl(row.get("brand_logo_url", String.class));
        record.setBrandIntroduction(row.get("brand_introduction", String.class));
        record.setGithubUrl(row.get("github_url", String.class));
        record.setIcpRecordNumber(row.get("icp_record_number", String.class));
        record.setFooterBrandText(row.get("footer_brand_text", String.class));
        record.setFooterCopyrightText(row.get("footer_copyright_text", String.class));
        record.setFooterLinkGroupsJson(row.get("footer_link_groups", String.class));
        record.setHomepageGreetingText(row.get("homepage_greeting_text", String.class));
        record.setHomepageGreetingShowLogo(row.get("homepage_greeting_show_logo", Boolean.class));
        record.setHomepageGreetingSpansJson(row.get("homepage_greeting_spans", String.class));
        record.setComposerEffectEnabled(row.get("composer_effect_enabled", Boolean.class));
        record.setComposerEffectTheme(row.get("composer_effect_theme", String.class));
        record.setComposerEffectDensity(row.get("composer_effect_density", Integer.class));
        record.setComposerEffectPileHeight(row.get("composer_effect_pile_height", Integer.class));
        record.setComposerEffectCascadeEnabled(row.get("composer_effect_cascade_enabled", Boolean.class));
        record.setCreatedAt(row.get("created_at", OffsetDateTime.class));
        record.setUpdatedAt(row.get("updated_at", OffsetDateTime.class));
        return record;
    }
}
