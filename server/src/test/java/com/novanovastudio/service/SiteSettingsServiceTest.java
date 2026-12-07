package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/**
 * 平台站点配置服务测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-07 17:45:00
 */
class SiteSettingsServiceTest {

    /** 合法的 http/https 链接应去空白保留，空白应归一为 null，非法链接应拒绝。 */
    @Test
    void shouldNormalizeAndValidateHttpUrls() {
        Assertions.assertNull(SiteSettingsService.normalizeHttpUrl(
                null, "business.creditStoreUrlTooLong", "business.creditStoreUrlInvalid"));
        Assertions.assertNull(SiteSettingsService.normalizeHttpUrl(
                "   ", "business.creditStoreUrlTooLong", "business.creditStoreUrlInvalid"));
        Assertions.assertEquals(
                "https://github.com/Swayingleaves/novanova-studio",
                SiteSettingsService.normalizeHttpUrl(
                        "  https://github.com/Swayingleaves/novanova-studio  ",
                        "business.githubUrlTooLong",
                        "business.githubUrlInvalid"));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeHttpUrl(
                "javascript:alert(1)", "business.githubUrlTooLong", "business.githubUrlInvalid"));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeHttpUrl(
                "not-a-url", "business.creditStoreUrlTooLong", "business.creditStoreUrlInvalid"));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeHttpUrl(
                "https://example.com/" + "a".repeat(1024),
                "business.creditStoreUrlTooLong",
                "business.creditStoreUrlInvalid"));
    }

    /** 可选与非空文本应去空白并校验最大长度。 */
    @Test
    void shouldNormalizeAndValidateFooterTexts() {
        Assertions.assertNull(SiteSettingsService.normalizeNullableText(
                "   ", 128, "business.icpRecordNumberTooLong"));
        Assertions.assertEquals("京ICP备2025118934号", SiteSettingsService.normalizeNullableText(
                "  京ICP备2025118934号  ", 128, "business.icpRecordNumberTooLong"));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeNullableText(
                "a".repeat(129), 128, "business.icpRecordNumberTooLong"));

        Assertions.assertEquals("", SiteSettingsService.normalizeNonNullText(
                null, 200, "business.footerBrandTextTooLong"));
        Assertions.assertEquals("", SiteSettingsService.normalizeNonNullText(
                "   ", 200, "business.footerBrandTextTooLong"));
        Assertions.assertEquals("My Studio", SiteSettingsService.normalizeNonNullText(
                "  My Studio  ", 200, "business.footerBrandTextTooLong"));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeNonNullText(
                "a".repeat(201), 200, "business.footerCopyrightTextTooLong"));
    }
}
