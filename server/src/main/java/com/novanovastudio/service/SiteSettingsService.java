package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.SiteSettingsDtos;
import com.novanovastudio.entity.PlatformSiteSettingsRecords;
import com.novanovastudio.repository.SiteSettingsRepository;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.net.URI;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/**
 * 平台站点配置业务服务（发卡网地址、页头 GitHub 地址及页脚备案/版权文案）。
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

    /** ICP 备案号最大长度。 */
    private static final int MAX_ICP_RECORD_LENGTH = 128;

    /** 页脚自定义文案最大长度。 */
    private static final int MAX_FOOTER_TEXT_LENGTH = 200;

    /** 默认页脚左侧品牌文案。 */
    static final String DEFAULT_FOOTER_BRAND_TEXT = "Novanova Studio";

    /** 默认页脚右侧版权文案。 */
    static final String DEFAULT_FOOTER_COPYRIGHT_TEXT = "© 2026 All rights reserved";

    /** 平台站点配置仓储。 */
    private final SiteSettingsRepository repository;

    /** 当前登录用户提供器。 */
    private final CurrentUserProvider currentUserProvider;

    /**
     * 公开读取平台站点配置；数据库未记录时返回默认页脚文案与空外链配置。
     *
     * @return Mono<SiteSettings> 平台站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> getSettings() {
        return repository.findSingleton()
                .map(SiteSettingsService::toDto)
                .defaultIfEmpty(new SiteSettingsDtos.SiteSettings(
                        null, null, null, DEFAULT_FOOTER_BRAND_TEXT, DEFAULT_FOOTER_COPYRIGHT_TEXT));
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
                    .map(SiteSettingsService::toDto);
        }));
    }

    /**
     * 平台管理员保存页头与页尾配置。
     *
     * @param request SaveHeaderFooterSettingsRequest 保存请求
     * @return Mono<SiteSettings> 保存后的站点配置
     */
    public Mono<SiteSettingsDtos.SiteSettings> saveHeaderFooterSettings(
            SiteSettingsDtos.SaveHeaderFooterSettingsRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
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
            return repository.upsertHeaderFooterSettings(
                            githubUrl, icpRecordNumber, footerBrandText, footerCopyrightText)
                    .doOnNext(record -> log.info(
                            "保存平台页头和页尾配置成功: hasGithubUrl={}, hasIcpRecordNumber={}, hasFooterBrand={}, hasFooterCopyright={}",
                            record.getGithubUrl() != null,
                            record.getIcpRecordNumber() != null,
                            record.getFooterBrandText() != null && !record.getFooterBrandText().isEmpty(),
                            record.getFooterCopyrightText() != null && !record.getFooterCopyrightText().isEmpty()))
                    .map(SiteSettingsService::toDto);
        }));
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
        return new SiteSettingsDtos.SiteSettings(
                record.getCreditStoreUrl(),
                record.getGithubUrl(),
                record.getIcpRecordNumber(),
                record.getFooterBrandText() == null ? "" : record.getFooterBrandText(),
                record.getFooterCopyrightText() == null ? "" : record.getFooterCopyrightText());
    }

    /**
     * 限定平台空间的全局管理员才能修改平台站点配置。
     *
     * @return Mono<Void> 权限校验通过信号
     */
    private Mono<Void> requirePlatformAdministrator() {
        return currentUserProvider.currentUser().flatMap(user -> TeamScope.current()
                .filter(scope -> scope.teamId() == 0 && "admin".equals(user.role()))
                .switchIfEmpty(Mono.error(new BusinessException(
                        ErrorCode.PERMISSION_DENIED,
                        SystemMessage.of("business.onlyPlatformAdministratorCanManageSiteSettings"))))
                .then());
    }
}
