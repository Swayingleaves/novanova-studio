package com.novanovastudio.service;

import com.novanovastudio.security.AdminGuard;
import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemEmailTemplate;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.SiteSettingsDtos;
import com.novanovastudio.entity.PlatformSiteSettingsRecords;
import com.novanovastudio.repository.SiteSettingsRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 平台站点配置业务服务（发卡网地址、页头 GitHub 地址及页脚备案/版权/自定义链接分组）。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 17:45:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class SiteSettingsService {

    /** 链接字段最大长度。 */
    private static final int MAX_URL_LENGTH = 1024;

    /** 平台品牌名称最大长度。 */
    static final int MAX_BRAND_NAME_LENGTH = 100;

    /** 平台品牌简介最大长度。 */
    static final int MAX_BRAND_INTRODUCTION_LENGTH = 300;

    /** ICP 备案号最大长度。 */
    private static final int MAX_ICP_RECORD_LENGTH = 128;

    /** 页脚自定义文案最大长度。 */
    private static final int MAX_FOOTER_TEXT_LENGTH = 200;

    /** 页脚自定义链接分组最大数量。 */
    static final int MAX_FOOTER_GROUP_COUNT = 8;

    /** 单个页脚分组下最多允许的链接条目数。 */
    static final int MAX_FOOTER_ITEMS_PER_GROUP = 20;

    /** 页脚分组标题最大长度。 */
    static final int MAX_FOOTER_GROUP_TITLE_LENGTH = 60;

    /** 页脚链接条目名称最大长度。 */
    static final int MAX_FOOTER_ITEM_LABEL_LENGTH = 80;

    /** 默认平台品牌名称。 */
    static final String DEFAULT_BRAND_NAME = "Novanova Studio";

    /** 邮件默认位图图标站内路径（邮件客户端不渲染 SVG）。 */
    static final String DEFAULT_MAIL_LOGO_PATH = "/logo/novanovastudio-108x108.png";

    /** 默认页脚左侧品牌文案。 */
    static final String DEFAULT_FOOTER_BRAND_TEXT = "Novanova Studio";

    /** 首页欢迎词最大长度。 */
    static final int MAX_HOMEPAGE_GREETING_LENGTH = 80;

    /** 首页欢迎词分段字体最大数量。 */
    static final int MAX_GREETING_FONT_SPANS = 30;

    /** 允许的首页欢迎词预设字体键集合。 */
    static final Set<String> ALLOWED_GREETING_FONT_KEYS = Set.of(
            "bricolage", "syne", "fredoka", "serif", "mono"
    );

    /** 默认对话框上方动效预设主题。 */
    static final String DEFAULT_COMPOSER_EFFECT_THEME = "snow";

    /** 默认对话框上方动效飘落密度。 */
    static final int DEFAULT_COMPOSER_EFFECT_DENSITY = 60;

    /** 对话框上方动效最小飘落密度。 */
    static final int MIN_COMPOSER_EFFECT_DENSITY = 20;

    /** 对话框上方动效最大飘落密度。 */
    static final int MAX_COMPOSER_EFFECT_DENSITY = 100;

    /** 默认对话框上方动效堆积高度（像素）。 */
    static final int DEFAULT_COMPOSER_EFFECT_PILE_HEIGHT = 16;

    /** 对话框上方动效最小堆积高度（像素）。 */
    static final int MIN_COMPOSER_EFFECT_PILE_HEIGHT = 0;

    /** 对话框上方动效最大堆积高度（像素）。 */
    static final int MAX_COMPOSER_EFFECT_PILE_HEIGHT = 28;

    /** 允许的对话框上方动效预设主题集合。 */
    static final Set<String> ALLOWED_COMPOSER_EFFECT_THEMES = Set.of(
            "snow", "firecracker", "flower", "leaf", "confetti", "apple", "christmas"
    );

    /** 默认页脚右侧版权文案。 */
    static final String DEFAULT_FOOTER_COPYRIGHT_TEXT = "© 2026 All rights reserved";

    /** 平台站点配置仓储。 */
    private final SiteSettingsRepository repository;

    /** 当前登录用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /** 平台运行时配置。 */
    private final NovanovaProperties properties;

    /** 私有存储桶读地址签发与去签名服务。 */
    private final MediaAccessService mediaAccessService;

    /**
     * 系统通知邮件使用的品牌解析结果。
     *
     * @param brandName String 品牌名称
     * @param brandLogoUrl String 完整品牌图标地址
     * @param siteUrl String 站点公开根地址（无尾斜杠，未配置时为空字符串）
     */
    public record ResolvedMailBrand(
            String brandName,
            String brandLogoUrl,
            String siteUrl
    ) {
    }

    /**
     * 公开读取平台站点配置；数据库未记录时返回默认品牌与页脚文案及空外链配置。
     * <p>
     * 私有对象存储内的品牌图标与页脚图标/二维码会自动重签为有效预览地址。
     *
     * @return Mono<SiteSettings> 平台站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> getSettings() {
        return repository.findSingleton()
                .map(SiteSettingsService::toDto)
                .defaultIfEmpty(defaultSiteSettings())
                .flatMap(settings -> signSettings(settings, MediaAccessService.Purpose.PREVIEW));
    }

    /**
     * 解析系统通知邮件使用的品牌名称、公网图标地址与站点根地址。
     * <p>
     * 站点配置读取失败时自动降级为默认品牌，确保发信链路不受阻断。
     *
     * @return Mono<ResolvedMailBrand> 邮件品牌信息
     */
    public Mono<ResolvedMailBrand> resolveMailBrand() {
        String configuredBaseUrl = properties == null || properties.getApp() == null
                ? null
                : properties.getApp().getFrontendBaseUrl();
        String siteUrl = trimTrailingSlashes(configuredBaseUrl);
        return repository.findSingleton()
                .map(SiteSettingsService::toDto)
                .defaultIfEmpty(defaultSiteSettings())
                .flatMap(settings -> signSettings(settings, MediaAccessService.Purpose.THIRD_PARTY))
                .onErrorReturn(defaultSiteSettings())
                .map(settings -> buildResolvedMailBrand(settings, siteUrl));
    }

    /**
     * 根据站点配置和站点根地址拼装邮件品牌信息。
     *
     * @param settings SiteSettings 站点配置
     * @param siteUrl String 规范化后的站点根地址（无尾斜杠）
     * @return ResolvedMailBrand 解析后的邮件品牌信息
     */
    static ResolvedMailBrand buildResolvedMailBrand(SiteSettingsDtos.SiteSettings settings, String siteUrl) {
        String normalizedSiteUrl = trimTrailingSlashes(siteUrl);
        String brandName = settings != null && settings.brandName() != null && !settings.brandName().isBlank()
                ? settings.brandName().trim()
                : DEFAULT_BRAND_NAME;
        String rawLogoUrl = settings == null ? null : settings.brandLogoUrl();
        String trimmedLogoUrl = rawLogoUrl == null ? "" : rawLogoUrl.trim();
        String resolvedLogoUrl;
        if (trimmedLogoUrl.startsWith("http://") || trimmedLogoUrl.startsWith("https://")) {
            resolvedLogoUrl = trimmedLogoUrl;
        } else if (trimmedLogoUrl.startsWith("/")) {
            resolvedLogoUrl = normalizedSiteUrl.isEmpty() ? trimmedLogoUrl : normalizedSiteUrl + trimmedLogoUrl;
        } else {
            resolvedLogoUrl = normalizedSiteUrl.isEmpty()
                    ? SystemEmailTemplate.BRAND_LOGO_URL
                    : normalizedSiteUrl + DEFAULT_MAIL_LOGO_PATH;
        }
        return new ResolvedMailBrand(brandName, resolvedLogoUrl, normalizedSiteUrl);
    }

    private static SiteSettingsDtos.SiteSettings defaultSiteSettings() {
        return new SiteSettingsDtos.SiteSettings(
                null, DEFAULT_BRAND_NAME, null, "", null, null,
                DEFAULT_FOOTER_BRAND_TEXT, DEFAULT_FOOTER_COPYRIGHT_TEXT, List.of());
    }

    private static String trimTrailingSlashes(String value) {
        if (value == null || value.isBlank()) {
            return "";
        }
        String trimmed = value.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }

    /**
     * 平台管理员保存发卡网配置。
     *
     * @param request SaveCreditStoreSettingsRequest 保存请求
     * @return Mono<SiteSettings> 保存后的站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> saveCreditStoreSettings(
            SiteSettingsDtos.SaveCreditStoreSettingsRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
            String creditStoreUrl = normalizeHttpUrl(
                    request == null ? null : request.creditStoreUrl(),
                    "business.creditStoreUrlTooLong",
                    "business.creditStoreUrlInvalid");
            return repository.upsertCreditStoreUrl(creditStoreUrl)
                    .doOnNext(record -> log.info("保存平台发卡网配置成功: hasCreditStoreUrl={}",
                            record.getCreditStoreUrl() != null))
                    .map(SiteSettingsService::toDto)
                    .flatMap(settings -> signSettings(settings, MediaAccessService.Purpose.PREVIEW));
        }));
    }

    /**
     * 平台管理员保存站点品牌与页头页尾配置。
     *
     * @param request SaveHeaderFooterSettingsRequest 保存请求
     * @return Mono<SiteSettings> 保存后的站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> saveHeaderFooterSettings(
            SiteSettingsDtos.SaveHeaderFooterSettingsRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
            String brandName = normalizeRequiredBrandName(request == null ? null : request.brandName());
            String brandIntroduction = normalizeNonNullText(
                    request == null ? null : request.brandIntroduction(),
                    MAX_BRAND_INTRODUCTION_LENGTH,
                    "business.brandIntroductionTooLong");
            String githubUrl = normalizeHttpUrl(
                    request == null ? null : request.githubUrl(),
                    "business.githubUrlTooLong",
                    "business.githubUrlInvalid");
            String icpRecordNumber = normalizeNullableText(
                    request == null ? null : request.icpRecordNumber(),
                    MAX_ICP_RECORD_LENGTH,
                    "business.icpRecordNumberTooLong");
            String footerBrandText = normalizeNonNullText(
                    request == null ? null : request.footerBrandText(),
                    MAX_FOOTER_TEXT_LENGTH,
                    "business.footerBrandTextTooLong");
            String footerCopyrightText = normalizeNonNullText(
                    request == null ? null : request.footerCopyrightText(),
                    MAX_FOOTER_TEXT_LENGTH,
                    "business.footerCopyrightTextTooLong");
            String rawBrandLogoUrl = request == null ? null : request.brandLogoUrl();
            List<SiteSettingsDtos.FooterLinkGroup> rawGroups =
                    request == null ? null : request.footerLinkGroups();
            return stripOwnedAssetUrls(rawBrandLogoUrl, rawGroups)
                    .flatMap(stripped -> {
                        String brandLogoUrl = normalizeFooterAssetUrl(
                                stripped.brandLogoUrl(),
                                "business.brandLogoUrlTooLong",
                                "business.brandLogoUrlInvalid");
                        List<SiteSettingsDtos.FooterLinkGroup> footerLinkGroups =
                                normalizeFooterLinkGroups(stripped.footerLinkGroups());
                        String footerLinkGroupsJson = JSON.toJSONString(footerLinkGroups);
                        return repository.upsertHeaderFooterSettings(
                                        brandName,
                                        brandLogoUrl,
                                        brandIntroduction,
                                        githubUrl,
                                        icpRecordNumber,
                                        footerBrandText,
                                        footerCopyrightText,
                                        footerLinkGroupsJson)
                                .doOnNext(record -> log.info(
                                        "保存平台站点品牌与页头页尾配置成功: brandName={}, hasBrandLogoUrl={}, hasBrandIntroduction={}, hasGithubUrl={}, hasIcpRecordNumber={}, hasFooterBrand={}, hasFooterCopyright={}, footerLinkGroupCount={}",
                                        record.getBrandName(),
                                        record.getBrandLogoUrl() != null,
                                        record.getBrandIntroduction() != null
                                                && !record.getBrandIntroduction().isEmpty(),
                                        record.getGithubUrl() != null,
                                        record.getIcpRecordNumber() != null,
                                        record.getFooterBrandText() != null
                                                && !record.getFooterBrandText().isEmpty(),
                                        record.getFooterCopyrightText() != null
                                                && !record.getFooterCopyrightText().isEmpty(),
                                        footerLinkGroups.size()))
                                .map(SiteSettingsService::toDto)
                                .flatMap(settings -> signSettings(settings, MediaAccessService.Purpose.PREVIEW));
                    });
        }));
    }

    /**
     * 平台管理员保存首页欢迎词配置。
     *
     * @param request SaveHomepageGreetingSettingsRequest 保存请求
     * @return Mono<SiteSettings> 保存后的站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> saveHomepageGreetingSettings(
            SiteSettingsDtos.SaveHomepageGreetingSettingsRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
            String text = normalizeHomepageGreetingText(request == null ? null : request.text());
            boolean showLogo = request == null || request.showLogo() == null || request.showLogo();
            List<SiteSettingsDtos.GreetingFontSpan> spans = normalizeGreetingFontSpans(
                    text, request == null ? null : request.spans());
            String spansJson = JSON.toJSONString(spans);
            return repository.upsertHomepageGreetingSettings(text, showLogo, spansJson)
                    .doOnNext(record -> log.info(
                            "保存首页欢迎词配置成功: hasCustomText={}, showLogo={}, spanCount={}",
                            record.getHomepageGreetingText() != null,
                            showLogo,
                            spans.size()))
                    .map(SiteSettingsService::toDto)
                    .flatMap(settings -> signSettings(settings, MediaAccessService.Purpose.PREVIEW));
        }));
    }

    /**
     * 平台管理员保存对话框上方动效配置。
     *
     * @param request SaveComposerEffectSettingsRequest 保存请求
     * @return Mono<SiteSettings> 保存后的站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> saveComposerEffectSettings(
            SiteSettingsDtos.SaveComposerEffectSettingsRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
            boolean enabled = request != null && Boolean.TRUE.equals(request.enabled());
            String theme = normalizeComposerEffectTheme(request == null ? null : request.theme());
            int density = normalizeComposerEffectDensity(request == null ? null : request.density());
            int pileHeight = normalizeComposerEffectPileHeight(request == null ? null : request.pileHeight());
            boolean cascadeEnabled = request != null && Boolean.TRUE.equals(request.cascadeEnabled());
            return repository.upsertComposerEffectSettings(enabled, theme, density, pileHeight, cascadeEnabled)
                    .doOnNext(record -> log.info(
                            "保存对话框上方动效配置成功: enabled={}, theme={}, density={}, pileHeight={}, cascadeEnabled={}",
                            enabled,
                            theme,
                            density,
                            pileHeight,
                            cascadeEnabled))
                    .map(SiteSettingsService::toDto)
                    .flatMap(settings -> signSettings(settings, MediaAccessService.Purpose.PREVIEW));
        }));
    }

    /**
     * 规范化并校验对话框上方动效预设主题，为空时默认 snow，非法值抛参数错误。
     *
     * @param rawTheme String 原始主题标识
     * @return String 合法的主题标识
     */
    static String normalizeComposerEffectTheme(String rawTheme) {
        if (rawTheme == null || rawTheme.isBlank()) {
            return DEFAULT_COMPOSER_EFFECT_THEME;
        }
        String normalized = rawTheme.trim().toLowerCase();
        if (!ALLOWED_COMPOSER_EFFECT_THEMES.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的对话框上方动效主题");
        }
        return normalized;
    }

    /**
     * 规范化并校验对话框上方动效飘落密度（20-100），为空时取默认值。
     *
     * @param rawDensity Integer 原始密度值
     * @return int 合法的密度值
     */
    static int normalizeComposerEffectDensity(Integer rawDensity) {
        if (rawDensity == null) {
            return DEFAULT_COMPOSER_EFFECT_DENSITY;
        }
        if (rawDensity < MIN_COMPOSER_EFFECT_DENSITY || rawDensity > MAX_COMPOSER_EFFECT_DENSITY) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID,
                    "飘落密度必须在 " + MIN_COMPOSER_EFFECT_DENSITY + " 到 " + MAX_COMPOSER_EFFECT_DENSITY + " 之间");
        }
        return rawDensity;
    }

    /**
     * 规范化并校验对话框上方动效堆积高度像素（0-28），为空时取默认值。
     *
     * @param rawPileHeight Integer 原始堆积高度值
     * @return int 合法的堆积高度值
     */
    static int normalizeComposerEffectPileHeight(Integer rawPileHeight) {
        if (rawPileHeight == null) {
            return DEFAULT_COMPOSER_EFFECT_PILE_HEIGHT;
        }
        if (rawPileHeight < MIN_COMPOSER_EFFECT_PILE_HEIGHT || rawPileHeight > MAX_COMPOSER_EFFECT_PILE_HEIGHT) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID,
                    "堆积高度必须在 " + MIN_COMPOSER_EFFECT_PILE_HEIGHT + " 到 " + MAX_COMPOSER_EFFECT_PILE_HEIGHT + " 之间");
        }
        return rawPileHeight;
    }

    /**
     * 规范化并校验首页欢迎词文案，留空返回 null（前端回退默认多语言欢迎词）。
     *
     * @param rawText String 原始欢迎词
     * @return String 规范化后的欢迎词或 null
     */
    static String normalizeHomepageGreetingText(String rawText) {
        if (rawText == null || rawText.trim().isEmpty()) {
            return null;
        }
        String trimmed = rawText.trim();
        if (trimmed.length() > MAX_HOMEPAGE_GREETING_LENGTH) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID,
                    "首页欢迎词最多 " + MAX_HOMEPAGE_GREETING_LENGTH + " 个字符");
        }
        return trimmed;
    }

    /**
     * 规范化并校验首页欢迎词分段字体区间，自动按起始下标排序并拒绝重叠/越界区间。
     *
     * @param text String 规范化后的欢迎词，为 null 时返回空列表
     * @param rawSpans List<GreetingFontSpan> 原始分段列表
     * @return List<GreetingFontSpan> 合法有序的分段字体列表
     */
    static List<SiteSettingsDtos.GreetingFontSpan> normalizeGreetingFontSpans(
            String text,
            List<SiteSettingsDtos.GreetingFontSpan> rawSpans) {
        if (text == null || rawSpans == null || rawSpans.isEmpty()) {
            return List.of();
        }
        if (rawSpans.size() > MAX_GREETING_FONT_SPANS) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID,
                    "字体分段数量最多 " + MAX_GREETING_FONT_SPANS + " 段");
        }
        int maxLen = text.length();
        List<SiteSettingsDtos.GreetingFontSpan> normalized = new ArrayList<>(rawSpans.size());
        for (SiteSettingsDtos.GreetingFontSpan span : rawSpans) {
            if (span == null || span.fontKey() == null) {
                continue;
            }
            String fontKey = span.fontKey().trim();
            if ("default".equals(fontKey) || fontKey.isEmpty()) {
                continue;
            }
            if (!ALLOWED_GREETING_FONT_KEYS.contains(fontKey)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的欢迎词字体标识: " + fontKey);
            }
            if (span.start() < 0 || span.end() <= span.start() || span.end() > maxLen) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "欢迎词字体区间越界或无效");
            }
            normalized.add(new SiteSettingsDtos.GreetingFontSpan(span.start(), span.end(), fontKey));
        }
        normalized.sort((a, b) -> a.start() != b.start()
                ? Integer.compare(a.start(), b.start())
                : Integer.compare(a.end(), b.end()));
        for (int i = 1; i < normalized.size(); i++) {
            if (normalized.get(i).start() < normalized.get(i - 1).end()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "欢迎词字体区间存在重叠");
            }
        }
        return List.copyOf(normalized);
    }

    /**
     * 解析数据库存储的欢迎词分段字体 JSON，异常或空内容降级为空列表。
     *
     * @param json String 数据库 JSON 字符串
     * @param text String 欢迎词文案
     * @return List<GreetingFontSpan> 合法分段列表
     */
    private static List<SiteSettingsDtos.GreetingFontSpan> parseGreetingFontSpans(String json, String text) {
        if (text == null || text.isBlank() || json == null || json.isBlank()) {
            return List.of();
        }
        try {
            List<SiteSettingsDtos.GreetingFontSpan> parsed =
                    JSON.parseArray(json, SiteSettingsDtos.GreetingFontSpan.class);
            if (parsed == null || parsed.isEmpty()) {
                return List.of();
            }
            int maxLen = text.length();
            List<SiteSettingsDtos.GreetingFontSpan> result = new ArrayList<>(parsed.size());
            for (SiteSettingsDtos.GreetingFontSpan span : parsed) {
                if (span == null || span.fontKey() == null) {
                    continue;
                }
                String fontKey = span.fontKey().trim();
                if (!ALLOWED_GREETING_FONT_KEYS.contains(fontKey)) {
                    continue;
                }
                if (span.start() < 0 || span.end() <= span.start() || span.end() > maxLen) {
                    continue;
                }
                result.add(new SiteSettingsDtos.GreetingFontSpan(span.start(), span.end(), fontKey));
            }
            result.sort((a, b) -> Integer.compare(a.start(), b.start()));
            return List.copyOf(result);
        } catch (RuntimeException exception) {
            log.warn("解析首页欢迎词字体分段 JSON 失败，已降级为空列表: {}", exception.getMessage());
            return List.of();
        }
    }

    /**
     * 规范化并校验必填的平台品牌名称。
     *
     * @param rawBrandName String 原始品牌名称
     * @return String 去空白后的品牌名称
     */
    static String normalizeRequiredBrandName(String rawBrandName) {
        if (rawBrandName == null || rawBrandName.isBlank()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.brandNameRequired"));
        }
        String trimmed = rawBrandName.trim();
        if (trimmed.length() > MAX_BRAND_NAME_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.brandNameTooLong"));
        }
        return trimmed;
    }

    /**
     * 规范化并校验页脚自定义链接分组列表。
     *
     * @param rawGroups List<FooterLinkGroup> 原始分组列表
     * @return List<FooterLinkGroup> 规范化后的只读分组列表
     */
    static List<SiteSettingsDtos.FooterLinkGroup> normalizeFooterLinkGroups(
            List<SiteSettingsDtos.FooterLinkGroup> rawGroups) {
        if (rawGroups == null || rawGroups.isEmpty()) {
            return List.of();
        }
        if (rawGroups.size() > MAX_FOOTER_GROUP_COUNT) {
            throw new BusinessException(
                    ErrorCode.PARAM_INVALID,
                    SystemMessage.of("business.footerLinkGroupLimitExceeded"));
        }
        List<SiteSettingsDtos.FooterLinkGroup> normalizedGroups = new ArrayList<>(rawGroups.size());
        for (SiteSettingsDtos.FooterLinkGroup rawGroup : rawGroups) {
            if (rawGroup == null || rawGroup.title() == null || rawGroup.title().isBlank()) {
                throw new BusinessException(
                        ErrorCode.PARAM_INVALID,
                        SystemMessage.of("business.footerLinkGroupTitleRequired"));
            }
            String title = rawGroup.title().trim();
            if (title.length() > MAX_FOOTER_GROUP_TITLE_LENGTH) {
                throw new BusinessException(
                        ErrorCode.PARAM_INVALID,
                        SystemMessage.of("business.footerLinkGroupTitleTooLong"));
            }
            List<SiteSettingsDtos.FooterLinkItem> rawItems = rawGroup.items();
            List<SiteSettingsDtos.FooterLinkItem> normalizedItems;
            if (rawItems == null || rawItems.isEmpty()) {
                normalizedItems = List.of();
            } else {
                if (rawItems.size() > MAX_FOOTER_ITEMS_PER_GROUP) {
                    throw new BusinessException(
                            ErrorCode.PARAM_INVALID,
                            SystemMessage.of("business.footerLinkItemLimitExceeded"));
                }
                normalizedItems = new ArrayList<>(rawItems.size());
                for (SiteSettingsDtos.FooterLinkItem rawItem : rawItems) {
                    if (rawItem == null || rawItem.label() == null || rawItem.label().isBlank()) {
                        throw new BusinessException(
                                ErrorCode.PARAM_INVALID,
                                SystemMessage.of("business.footerLinkItemLabelRequired"));
                    }
                    String label = rawItem.label().trim();
                    if (label.length() > MAX_FOOTER_ITEM_LABEL_LENGTH) {
                        throw new BusinessException(
                                ErrorCode.PARAM_INVALID,
                                SystemMessage.of("business.footerLinkItemLabelTooLong"));
                    }
                    String url = normalizeFooterLinkUrl(rawItem.url());
                    String iconUrl = normalizeFooterAssetUrl(
                            rawItem.iconUrl(),
                            "business.footerLinkIconUrlTooLong",
                            "business.footerLinkIconUrlInvalid");
                    String qrCodeUrl = normalizeFooterAssetUrl(
                            rawItem.qrCodeUrl(),
                            "business.footerLinkQrCodeUrlTooLong",
                            "business.footerLinkQrCodeUrlInvalid");
                    normalizedItems.add(new SiteSettingsDtos.FooterLinkItem(label, url, iconUrl, qrCodeUrl));
                }
                normalizedItems = List.copyOf(normalizedItems);
            }
            normalizedGroups.add(new SiteSettingsDtos.FooterLinkGroup(title, normalizedItems));
        }
        return List.copyOf(normalizedGroups);
    }

    /**
     * 规范化并校验页脚条目的跳转链接；允许空白、http(s)、mailto:、tel: 及以单 / 开头的站内路径。
     *
     * @param rawUrl String 原始跳转链接
     * @return String 规范化后的链接，空白返回 null
     */
    static String normalizeFooterLinkUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.length() > MAX_URL_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.footerLinkUrlTooLong"));
        }
        if (trimmed.startsWith("/")) {
            if (trimmed.startsWith("//") || hasControlOrWhitespace(trimmed)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.footerLinkUrlInvalid"));
            }
            return trimmed;
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            if (scheme == null || scheme.isBlank()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.footerLinkUrlInvalid"));
            }
            if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                if (uri.getHost() == null || uri.getHost().isBlank()) {
                    throw new BusinessException(
                            ErrorCode.PARAM_INVALID,
                            SystemMessage.of("business.footerLinkUrlInvalid"));
                }
                return trimmed;
            }
            if ("mailto".equalsIgnoreCase(scheme) || "tel".equalsIgnoreCase(scheme)) {
                String target = uri.getSchemeSpecificPart();
                if (target == null || target.isBlank() || hasControlOrWhitespace(trimmed)) {
                    throw new BusinessException(
                            ErrorCode.PARAM_INVALID,
                            SystemMessage.of("business.footerLinkUrlInvalid"));
                }
                return trimmed;
            }
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.footerLinkUrlInvalid"));
        } catch (IllegalArgumentException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.footerLinkUrlInvalid"));
        }
    }

    /**
     * 规范化并校验页脚图标/二维码图片地址；允许空白、http(s) 或以单 / 开头的站内路径。
     *
     * @param rawUrl String 原始图片地址
     * @param tooLongKey String 超长错误提示键
     * @param invalidKey String 格式错误提示键
     * @return String 规范化后的图片地址，空白返回 null
     */
    static String normalizeFooterAssetUrl(String rawUrl, String tooLongKey, String invalidKey) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.length() > MAX_URL_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(tooLongKey));
        }
        if (trimmed.startsWith("/")) {
            if (trimmed.startsWith("//") || hasControlOrWhitespace(trimmed)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(invalidKey));
            }
            return trimmed;
        }
        return normalizeHttpUrl(trimmed, tooLongKey, invalidKey);
    }

    private static boolean hasControlOrWhitespace(String value) {
        for (int i = 0; i < value.length(); i++) {
            if (Character.isWhitespace(value.charAt(i)) || Character.isISOControl(value.charAt(i))) {
                return true;
            }
        }
        return false;
    }

    /**
     * 规范化并校验 HTTP(S) 链接，空白返回 null，非空必须为合法的 http/https 链接。
     *
     * @param rawUrl String 原始链接
     * @param tooLongKey String 超长错误提示键
     * @param invalidKey String 格式错误提示键
     * @return String 规范化后的链接，可为 null
     */
    static String normalizeHttpUrl(String rawUrl, String tooLongKey, String invalidKey) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.length() > MAX_URL_LENGTH) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(tooLongKey));
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            if ((!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))
                    || uri.getHost() == null || uri.getHost().isBlank()) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(invalidKey));
            }
            return trimmed;
        } catch (IllegalArgumentException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(invalidKey));
        }
    }

    /**
     * 规范化可选文本，空白返回 null，并校验最大长度。
     *
     * @param rawText String 原始文本
     * @param maxLength int 最大长度
     * @param tooLongKey String 超长错误提示键
     * @return String 规范化后的文本，可为 null
     */
    static String normalizeNullableText(String rawText, int maxLength, String tooLongKey) {
        if (rawText == null || rawText.isBlank()) {
            return null;
        }
        String trimmed = rawText.trim();
        if (trimmed.length() > maxLength) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(tooLongKey));
        }
        return trimmed;
    }

    /**
     * 规范化非空文本（允许为空字符串），空白返回空字符串，并校验最大长度。
     *
     * @param rawText String 原始文本
     * @param maxLength int 最大长度
     * @param tooLongKey String 超长错误提示键
     * @return String 规范化后的文本，不为 null
     */
    static String normalizeNonNullText(String rawText, int maxLength, String tooLongKey) {
        if (rawText == null || rawText.isBlank()) {
            return "";
        }
        String trimmed = rawText.trim();
        if (trimmed.length() > maxLength) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of(tooLongKey));
        }
        return trimmed;
    }

    private static SiteSettingsDtos.SiteSettings toDto(PlatformSiteSettingsRecords.SiteSettingsRecord record) {
        String brandName = record.getBrandName() == null || record.getBrandName().isBlank()
                ? DEFAULT_BRAND_NAME
                : record.getBrandName().trim();
        String greetingText = record.getHomepageGreetingText() == null || record.getHomepageGreetingText().isBlank()
                ? null
                : record.getHomepageGreetingText().trim();
        boolean showLogo = record.getHomepageGreetingShowLogo() == null || record.getHomepageGreetingShowLogo();
        boolean effectEnabled = Boolean.TRUE.equals(record.getComposerEffectEnabled());
        String rawTheme = record.getComposerEffectTheme();
        String effectTheme = rawTheme != null && ALLOWED_COMPOSER_EFFECT_THEMES.contains(rawTheme.trim().toLowerCase())
                ? rawTheme.trim().toLowerCase()
                : DEFAULT_COMPOSER_EFFECT_THEME;
        Integer rawDensity = record.getComposerEffectDensity();
        int effectDensity = rawDensity == null
                ? DEFAULT_COMPOSER_EFFECT_DENSITY
                : Math.max(MIN_COMPOSER_EFFECT_DENSITY, Math.min(MAX_COMPOSER_EFFECT_DENSITY, rawDensity));
        Integer rawPileHeight = record.getComposerEffectPileHeight();
        int effectPileHeight = rawPileHeight == null
                ? DEFAULT_COMPOSER_EFFECT_PILE_HEIGHT
                : Math.max(MIN_COMPOSER_EFFECT_PILE_HEIGHT, Math.min(MAX_COMPOSER_EFFECT_PILE_HEIGHT, rawPileHeight));
        boolean effectCascadeEnabled = Boolean.TRUE.equals(record.getComposerEffectCascadeEnabled());
        return new SiteSettingsDtos.SiteSettings(
                record.getCreditStoreUrl(),
                brandName,
                record.getBrandLogoUrl(),
                record.getBrandIntroduction() == null ? "" : record.getBrandIntroduction(),
                record.getGithubUrl(),
                record.getIcpRecordNumber(),
                record.getFooterBrandText() == null ? "" : record.getFooterBrandText(),
                record.getFooterCopyrightText() == null ? "" : record.getFooterCopyrightText(),
                parseFooterLinkGroups(record.getFooterLinkGroupsJson()),
                greetingText,
                showLogo,
                parseGreetingFontSpans(record.getHomepageGreetingSpansJson(), greetingText),
                effectEnabled,
                effectTheme,
                effectDensity,
                effectPileHeight,
                effectCascadeEnabled);
    }

    /**
     * 将数据库存储的 JSON 字符串解析为页脚分组列表，异常或空内容时返回空列表。
     *
     * @param json String 数据库 JSON 字段
     * @return List<FooterLinkGroup> 页脚分组列表
     */
    private static List<SiteSettingsDtos.FooterLinkGroup> parseFooterLinkGroups(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            List<SiteSettingsDtos.FooterLinkGroup> parsed =
                    JSON.parseArray(json, SiteSettingsDtos.FooterLinkGroup.class);
            if (parsed == null || parsed.isEmpty()) {
                return List.of();
            }
            List<SiteSettingsDtos.FooterLinkGroup> result = new ArrayList<>(parsed.size());
            for (SiteSettingsDtos.FooterLinkGroup group : parsed) {
                if (group == null || group.title() == null || group.title().isBlank()) {
                    continue;
                }
                List<SiteSettingsDtos.FooterLinkItem> items = group.items() == null
                        ? List.of()
                        : group.items().stream()
                                .filter(item -> item != null && item.label() != null && !item.label().isBlank())
                                .toList();
                result.add(new SiteSettingsDtos.FooterLinkGroup(group.title().trim(), items));
            }
            return List.copyOf(result);
        } catch (RuntimeException exception) {
            log.warn("解析页脚自定义链接分组 JSON 失败，已降级为空列表: {}", exception.getMessage());
            return List.of();
        }
    }

    private Mono<StrippedAssetUrls> stripOwnedAssetUrls(
            String brandLogoUrl,
            List<SiteSettingsDtos.FooterLinkGroup> footerLinkGroups) {
        Set<String> httpUrls = new LinkedHashSet<>();
        collectHttpAssetUrl(brandLogoUrl, httpUrls);
        if (footerLinkGroups != null) {
            for (SiteSettingsDtos.FooterLinkGroup group : footerLinkGroups) {
                if (group == null || group.items() == null) {
                    continue;
                }
                for (SiteSettingsDtos.FooterLinkItem item : group.items()) {
                    if (item == null) {
                        continue;
                    }
                    collectHttpAssetUrl(item.iconUrl(), httpUrls);
                    collectHttpAssetUrl(item.qrCodeUrl(), httpUrls);
                }
            }
        }
        if (httpUrls.isEmpty()) {
            return Mono.just(new StrippedAssetUrls(brandLogoUrl, footerLinkGroups));
        }
        return Flux.fromIterable(httpUrls)
                .concatMap(url -> mediaAccessService.stripOwnedSignature(url)
                        .map(stripped -> Map.entry(url, stripped)))
                .collectMap(Map.Entry::getKey, Map.Entry::getValue)
                .map(strippedMap -> {
                    String nextBrandLogo = replaceMappedUrl(brandLogoUrl, strippedMap);
                    if (footerLinkGroups == null || footerLinkGroups.isEmpty()) {
                        return new StrippedAssetUrls(nextBrandLogo, footerLinkGroups);
                    }
                    List<SiteSettingsDtos.FooterLinkGroup> nextGroups = new ArrayList<>(footerLinkGroups.size());
                    for (SiteSettingsDtos.FooterLinkGroup group : footerLinkGroups) {
                        if (group == null) {
                            nextGroups.add(null);
                            continue;
                        }
                        if (group.items() == null) {
                            nextGroups.add(group);
                            continue;
                        }
                        List<SiteSettingsDtos.FooterLinkItem> nextItems = new ArrayList<>(group.items().size());
                        for (SiteSettingsDtos.FooterLinkItem item : group.items()) {
                            if (item == null) {
                                nextItems.add(null);
                                continue;
                            }
                            nextItems.add(new SiteSettingsDtos.FooterLinkItem(
                                    item.label(),
                                    item.url(),
                                    replaceMappedUrl(item.iconUrl(), strippedMap),
                                    replaceMappedUrl(item.qrCodeUrl(), strippedMap)));
                        }
                        nextGroups.add(new SiteSettingsDtos.FooterLinkGroup(group.title(), nextItems));
                    }
                    return new StrippedAssetUrls(nextBrandLogo, nextGroups);
                });
    }

    private Mono<SiteSettingsDtos.SiteSettings> signSettings(
            SiteSettingsDtos.SiteSettings settings,
            MediaAccessService.Purpose purpose) {
        if (settings == null || mediaAccessService == null) {
            return Mono.justOrEmpty(settings);
        }
        Set<String> assetUrls = new LinkedHashSet<>();
        collectHttpAssetUrl(settings.brandLogoUrl(), assetUrls);
        if (settings.footerLinkGroups() != null) {
            for (SiteSettingsDtos.FooterLinkGroup group : settings.footerLinkGroups()) {
                if (group == null || group.items() == null) {
                    continue;
                }
                for (SiteSettingsDtos.FooterLinkItem item : group.items()) {
                    if (item == null) {
                        continue;
                    }
                    collectHttpAssetUrl(item.iconUrl(), assetUrls);
                    collectHttpAssetUrl(item.qrCodeUrl(), assetUrls);
                }
            }
        }
        if (assetUrls.isEmpty()) {
            return Mono.just(settings);
        }
        return mediaAccessService.signUrls(assetUrls, purpose)
                .onErrorReturn(Map.of())
                .map(signedMap -> {
                    if (signedMap.isEmpty()) {
                        return settings;
                    }
                    String signedBrandLogoUrl = replaceMappedUrl(settings.brandLogoUrl(), signedMap);
                    List<SiteSettingsDtos.FooterLinkGroup> signedGroups = settings.footerLinkGroups();
                    if (signedGroups != null && !signedGroups.isEmpty()) {
                        List<SiteSettingsDtos.FooterLinkGroup> rebuiltGroups = new ArrayList<>(signedGroups.size());
                        for (SiteSettingsDtos.FooterLinkGroup group : signedGroups) {
                            List<SiteSettingsDtos.FooterLinkItem> rebuiltItems = new ArrayList<>(group.items().size());
                            for (SiteSettingsDtos.FooterLinkItem item : group.items()) {
                                rebuiltItems.add(new SiteSettingsDtos.FooterLinkItem(
                                        item.label(),
                                        item.url(),
                                        replaceMappedUrl(item.iconUrl(), signedMap),
                                        replaceMappedUrl(item.qrCodeUrl(), signedMap)));
                            }
                            rebuiltGroups.add(new SiteSettingsDtos.FooterLinkGroup(
                                    group.title(),
                                    List.copyOf(rebuiltItems)));
                        }
                        signedGroups = List.copyOf(rebuiltGroups);
                    }
                    return new SiteSettingsDtos.SiteSettings(
                            settings.creditStoreUrl(),
                            settings.brandName(),
                            signedBrandLogoUrl,
                            settings.brandIntroduction(),
                            settings.githubUrl(),
                            settings.icpRecordNumber(),
                            settings.footerBrandText(),
                            settings.footerCopyrightText(),
                            signedGroups,
                            settings.homepageGreetingText(),
                            settings.homepageGreetingShowLogo(),
                            settings.homepageGreetingSpans(),
                            settings.composerEffectEnabled(),
                            settings.composerEffectTheme(),
                            settings.composerEffectDensity(),
                            settings.composerEffectPileHeight(),
                            settings.composerEffectCascadeEnabled());
                });
    }

    private static void collectHttpAssetUrl(String rawUrl, Set<String> target) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return;
        }
        String trimmed = rawUrl.trim();
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            target.add(trimmed);
        }
    }

    private static String replaceMappedUrl(String rawUrl, Map<String, String> mapped) {
        if (rawUrl == null || rawUrl.isBlank() || mapped.isEmpty()) {
            return rawUrl;
        }
        String trimmed = rawUrl.trim();
        return mapped.getOrDefault(trimmed, rawUrl);
    }

    private record StrippedAssetUrls(
            String brandLogoUrl,
            List<SiteSettingsDtos.FooterLinkGroup> footerLinkGroups
    ) {
    }

    /**
     * 限定平台空间的全局管理员才能修改平台站点配置。
     *
     * @return Mono<Void> 权限校验通过信号
     */
    private Mono<Void> requirePlatformAdministrator() {
        return AdminGuard.requirePlatformAdministrator(currentUserProvider, SystemMessage.of("business.onlyPlatformAdministratorCanManageSiteSettings")).then();
    }
}
