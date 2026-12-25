package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.dto.SiteSettingsDtos;
import com.novanovastudio.entity.PlatformSiteSettingsRecords;
import com.novanovastudio.repository.SiteSettingsRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.storage.MediaAccessService;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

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

    /** 页脚自定义链接支持 http(s)、mailto、tel 与站内路径，并拦截非法协议或双斜杠。 */
    @Test
    void shouldNormalizeAndValidateFooterLinkUrls() {
        Assertions.assertNull(SiteSettingsService.normalizeFooterLinkUrl(null));
        Assertions.assertNull(SiteSettingsService.normalizeFooterLinkUrl("   "));
        Assertions.assertEquals(
                "https://partner.example.com",
                SiteSettingsService.normalizeFooterLinkUrl("  https://partner.example.com  "));
        Assertions.assertEquals(
                "mailto:hi@novanova.studio",
                SiteSettingsService.normalizeFooterLinkUrl("  mailto:hi@novanova.studio  "));
        Assertions.assertEquals(
                "tel:+86-10-88886666",
                SiteSettingsService.normalizeFooterLinkUrl("  tel:+86-10-88886666  "));
        Assertions.assertEquals(
                "/docs/zh-cn",
                SiteSettingsService.normalizeFooterLinkUrl("  /docs/zh-cn  "));

        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkUrl("//evil.example.com"));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkUrl("javascript:alert(1)"));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkUrl("data:text/html,hi"));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkUrl("mailto:"));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkUrl("https://example.com/" + "a".repeat(1024)));
    }

    /** 页脚图标与二维码地址支持 http(s) 与站内路径，拒绝 mailto/javascript/双斜杠。 */
    @Test
    void shouldNormalizeAndValidateFooterAssetUrls() {
        Assertions.assertNull(SiteSettingsService.normalizeFooterAssetUrl(
                "   ", "business.footerLinkIconUrlTooLong", "business.footerLinkIconUrlInvalid"));
        Assertions.assertEquals(
                "/api/v1/media/icon.png",
                SiteSettingsService.normalizeFooterAssetUrl(
                        "  /api/v1/media/icon.png  ",
                        "business.footerLinkIconUrlTooLong",
                        "business.footerLinkIconUrlInvalid"));
        Assertions.assertEquals(
                "https://cdn.example.com/qr.png",
                SiteSettingsService.normalizeFooterAssetUrl(
                        "https://cdn.example.com/qr.png",
                        "business.footerLinkQrCodeUrlTooLong",
                        "business.footerLinkQrCodeUrlInvalid"));

        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeFooterAssetUrl(
                "mailto:hi@example.com",
                "business.footerLinkIconUrlTooLong",
                "business.footerLinkIconUrlInvalid"));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeFooterAssetUrl(
                "//cdn.example.com/a.png",
                "business.footerLinkQrCodeUrlTooLong",
                "business.footerLinkQrCodeUrlInvalid"));
    }

    /** 页脚分组列表应校验必填标题/名称、去空白及数量长度上限。 */
    @Test
    void shouldNormalizeAndValidateFooterLinkGroups() {
        Assertions.assertEquals(List.of(), SiteSettingsService.normalizeFooterLinkGroups(null));
        Assertions.assertEquals(List.of(), SiteSettingsService.normalizeFooterLinkGroups(List.of()));

        List<SiteSettingsDtos.FooterLinkGroup> normalized = SiteSettingsService.normalizeFooterLinkGroups(List.of(
                new SiteSettingsDtos.FooterLinkGroup("  合作伙伴  ", List.of(
                        new SiteSettingsDtos.FooterLinkItem(
                                "  Partner A  ",
                                "  https://partner-a.example.com  ",
                                "  /api/v1/media/partner-a.png  ",
                                "   "))),
                new SiteSettingsDtos.FooterLinkGroup("  联系方式  ", List.of(
                        new SiteSettingsDtos.FooterLinkItem(
                                "  商务微信  ",
                                "",
                                null,
                                "  https://cdn.example.com/wechat-qr.png  "),
                        new SiteSettingsDtos.FooterLinkItem(
                                "  support@novanova.studio  ",
                                "mailto:support@novanova.studio",
                                null,
                                null)))));
        Assertions.assertEquals(2, normalized.size());
        Assertions.assertEquals("合作伙伴", normalized.get(0).title());
        Assertions.assertEquals("Partner A", normalized.get(0).items().get(0).label());
        Assertions.assertEquals("https://partner-a.example.com", normalized.get(0).items().get(0).url());
        Assertions.assertEquals("/api/v1/media/partner-a.png", normalized.get(0).items().get(0).iconUrl());
        Assertions.assertNull(normalized.get(0).items().get(0).qrCodeUrl());
        Assertions.assertNull(normalized.get(1).items().get(0).url());
        Assertions.assertEquals("https://cdn.example.com/wechat-qr.png", normalized.get(1).items().get(0).qrCodeUrl());

        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeFooterLinkGroups(List.of(
                new SiteSettingsDtos.FooterLinkGroup("   ", List.of()))));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeFooterLinkGroups(List.of(
                new SiteSettingsDtos.FooterLinkGroup("a".repeat(61), List.of()))));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeFooterLinkGroups(List.of(
                new SiteSettingsDtos.FooterLinkGroup("合作伙伴", List.of(
                        new SiteSettingsDtos.FooterLinkItem("  ", null, null, null))))));
        Assertions.assertThrows(BusinessException.class, () -> SiteSettingsService.normalizeFooterLinkGroups(List.of(
                new SiteSettingsDtos.FooterLinkGroup("合作伙伴", List.of(
                        new SiteSettingsDtos.FooterLinkItem("a".repeat(81), null, null, null))))));

        List<SiteSettingsDtos.FooterLinkGroup> tooManyGroups = IntStream.range(0, 9)
                .mapToObj(i -> new SiteSettingsDtos.FooterLinkGroup("Group " + i, List.of()))
                .toList();
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkGroups(tooManyGroups));

        List<SiteSettingsDtos.FooterLinkItem> tooManyItems = IntStream.range(0, 21)
                .mapToObj(i -> new SiteSettingsDtos.FooterLinkItem("Item " + i, null, null, null))
                .toList();
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeFooterLinkGroups(List.of(
                        new SiteSettingsDtos.FooterLinkGroup("合作伙伴", tooManyItems))));
    }

    /** 品牌名称必填且去空白并限制长度。 */
    @Test
    void shouldNormalizeAndValidateBrandName() {
        Assertions.assertEquals("NanAI", SiteSettingsService.normalizeRequiredBrandName("  NanAI  "));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeRequiredBrandName(null));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeRequiredBrandName("   "));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeRequiredBrandName("a".repeat(101)));
    }

    /** 邮件品牌解析应支持自定义品牌名、站内相对图标与完整公网图标地址。 */
    @Test
    void shouldResolveMailBrandWithConfiguredAndDefaultLogos() {
        SiteSettingsDtos.SiteSettings customRelative = new SiteSettingsDtos.SiteSettings(
                null, "NanAI Studio", "/api/v1/media/brand.png", "", null, null, "", "", List.of());
        SiteSettingsService.ResolvedMailBrand relativeResolved =
                SiteSettingsService.buildResolvedMailBrand(customRelative, "https://nanai.tv/");
        Assertions.assertEquals("NanAI Studio", relativeResolved.brandName());
        Assertions.assertEquals("https://nanai.tv/api/v1/media/brand.png", relativeResolved.brandLogoUrl());
        Assertions.assertEquals("https://nanai.tv", relativeResolved.siteUrl());

        SiteSettingsDtos.SiteSettings customAbsolute = new SiteSettingsDtos.SiteSettings(
                null, "NanAI", "https://cdn.nanai.tv/logo.png", "", null, null, "", "", List.of());
        SiteSettingsService.ResolvedMailBrand absoluteResolved =
                SiteSettingsService.buildResolvedMailBrand(customAbsolute, "https://nanai.tv");
        Assertions.assertEquals("https://cdn.nanai.tv/logo.png", absoluteResolved.brandLogoUrl());

        SiteSettingsService.ResolvedMailBrand defaultResolved =
                SiteSettingsService.buildResolvedMailBrand(null, "https://nanai.tv");
        Assertions.assertEquals(SiteSettingsService.DEFAULT_BRAND_NAME, defaultResolved.brandName());
        Assertions.assertEquals("https://nanai.tv/logo/novanovastudio-108x108.png", defaultResolved.brandLogoUrl());
    }

    /** 群发邮件渲染模板应随站点品牌名与图标地址动态渲染。 */
    @Test
    void shouldRenderEmailCampaignWithCustomBrand() {
        String html = EmailCampaignContentRenderer.render(
                "<p>欢迎使用</p>",
                "NanAI Studio",
                "https://nanai.tv/api/v1/media/brand.png");
        Assertions.assertTrue(html.contains("https://nanai.tv/api/v1/media/brand.png"));
        Assertions.assertTrue(html.contains("感谢您选择 NanAI Studio"));
        Assertions.assertTrue(html.contains("© NanAI Studio"));
        Assertions.assertFalse(html.contains("Novanova Studio"));
    }

    /** 读取站点配置时应为私有存储内的品牌图标与页脚图标/二维码重签有效预览地址，外链与站内路径保持原样。 */
    @Test
    void shouldSignPrivateStorageAssetsWhenGettingSettings() {
        SiteSettingsRepository repository = mock(SiteSettingsRepository.class);
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        NovanovaProperties properties = new NovanovaProperties();
        MediaAccessService mediaAccessService = mock(MediaAccessService.class);

        String expiredLogoUrl = "https://nanaitv-1253318092.cos.ap-chongqing.myqcloud.com/nanai-tv/images/logo.png?sign=expired";
        String freshLogoUrl = "https://nanaitv-1253318092.cos.ap-chongqing.myqcloud.com/nanai-tv/images/logo.png?sign=fresh";
        String qrUrl = "https://nanaitv-1253318092.cos.ap-chongqing.myqcloud.com/nanai-tv/images/qr.png";
        String freshQrUrl = qrUrl + "?sign=fresh-qr";

        PlatformSiteSettingsRecords.SiteSettingsRecord record = new PlatformSiteSettingsRecords.SiteSettingsRecord();
        record.setBrandName("NanaiTV");
        record.setBrandLogoUrl(expiredLogoUrl);
        record.setBrandIntroduction("创作平台");
        record.setFooterBrandText("NanaiTV");
        record.setFooterCopyrightText("© 2026");
        record.setFooterLinkGroupsJson(JSON.toJSONString(List.of(
                new SiteSettingsDtos.FooterLinkGroup("联系我们", List.of(
                        new SiteSettingsDtos.FooterLinkItem("微信", null, "/logo/wx.png", qrUrl),
                        new SiteSettingsDtos.FooterLinkItem("官网", "https://nanai.tv", "https://external.example.com/icon.png", null))))));

        when(repository.findSingleton()).thenReturn(Mono.just(record));
        when(mediaAccessService.signUrls(any(), eq(MediaAccessService.Purpose.PREVIEW)))
                .thenReturn(Mono.just(Map.of(
                        expiredLogoUrl, freshLogoUrl,
                        qrUrl, freshQrUrl,
                        "https://external.example.com/icon.png", "https://external.example.com/icon.png")));

        SiteSettingsService service = new SiteSettingsService(
                repository, currentUserProvider, properties, mediaAccessService);
        SiteSettingsDtos.SiteSettings settings = service.getSettings().block();

        Assertions.assertNotNull(settings);
        Assertions.assertEquals(freshLogoUrl, settings.brandLogoUrl());
        Assertions.assertEquals("/logo/wx.png", settings.footerLinkGroups().get(0).items().get(0).iconUrl());
        Assertions.assertEquals(freshQrUrl, settings.footerLinkGroups().get(0).items().get(0).qrCodeUrl());
        Assertions.assertEquals("https://external.example.com/icon.png", settings.footerLinkGroups().get(0).items().get(1).iconUrl());
    }

    /** 保存品牌与页头页尾配置前应剥离私有对象存储临时签名参数，并返回新签发的预览地址。 */
    @Test
    void shouldStripOwnedSignaturesOnSaveAndReturnSignedLogo() {
        SiteSettingsRepository repository = mock(SiteSettingsRepository.class);
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        NovanovaProperties properties = new NovanovaProperties();
        MediaAccessService mediaAccessService = mock(MediaAccessService.class);

        String signedInputLogo = "https://nanaitv-1253318092.cos.ap-chongqing.myqcloud.com/nanai-tv/images/logo.png?sign=old-temp";
        String cleanLogo = "https://nanaitv-1253318092.cos.ap-chongqing.myqcloud.com/nanai-tv/images/logo.png";
        String resinedLogo = cleanLogo + "?sign=new-temp";

        when(currentUserProvider.currentUser()).thenReturn(Mono.just(
                new CurrentUser(1L, "admin@admin.com", "admin", 1)));
        when(mediaAccessService.stripOwnedSignature(signedInputLogo)).thenReturn(Mono.just(cleanLogo));
        when(repository.upsertHeaderFooterSettings(
                eq("NanaiTV"), eq(cleanLogo), eq(""), eq(null), eq(null),
                eq("NanaiTV"), eq("© 2026"), anyString()))
                .thenAnswer(invocation -> {
                    PlatformSiteSettingsRecords.SiteSettingsRecord saved =
                            new PlatformSiteSettingsRecords.SiteSettingsRecord();
                    saved.setBrandName("NanaiTV");
                    saved.setBrandLogoUrl(cleanLogo);
                    saved.setBrandIntroduction("");
                    saved.setFooterBrandText("NanaiTV");
                    saved.setFooterCopyrightText("© 2026");
                    saved.setFooterLinkGroupsJson("[]");
                    return Mono.just(saved);
                });
        when(mediaAccessService.signUrls(any(), eq(MediaAccessService.Purpose.PREVIEW)))
                .thenReturn(Mono.just(Map.of(cleanLogo, resinedLogo)));

        SiteSettingsService service = new SiteSettingsService(
                repository, currentUserProvider, properties, mediaAccessService);
        SiteSettingsDtos.SiteSettings saved = service.saveHeaderFooterSettings(
                new SiteSettingsDtos.SaveHeaderFooterSettingsRequest(
                        "NanaiTV", signedInputLogo, "", null, null, "NanaiTV", "© 2026", List.of()))
                .block();

        verify(repository).upsertHeaderFooterSettings(
                eq("NanaiTV"), eq(cleanLogo), eq(""), eq(null), eq(null),
                eq("NanaiTV"), eq("© 2026"), anyString());
        Assertions.assertNotNull(saved);
        Assertions.assertEquals(resinedLogo, saved.brandLogoUrl());
    }

    /** 对话框上方动效主题、密度与堆积高度应正确规范化并拦截非法值。 */
    @Test
    void shouldNormalizeAndValidateComposerEffectSettings() {
        Assertions.assertEquals("snow", SiteSettingsService.normalizeComposerEffectTheme(null));
        Assertions.assertEquals("snow", SiteSettingsService.normalizeComposerEffectTheme("   "));
        Assertions.assertEquals("firecracker", SiteSettingsService.normalizeComposerEffectTheme(" Firecracker "));
        Assertions.assertEquals("flower", SiteSettingsService.normalizeComposerEffectTheme("flower"));
        Assertions.assertEquals("leaf", SiteSettingsService.normalizeComposerEffectTheme("leaf"));
        Assertions.assertEquals("confetti", SiteSettingsService.normalizeComposerEffectTheme("confetti"));
        Assertions.assertEquals("apple", SiteSettingsService.normalizeComposerEffectTheme("apple"));
        Assertions.assertEquals("christmas", SiteSettingsService.normalizeComposerEffectTheme("christmas"));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeComposerEffectTheme("rain"));

        Assertions.assertEquals(60, SiteSettingsService.normalizeComposerEffectDensity(null));
        Assertions.assertEquals(20, SiteSettingsService.normalizeComposerEffectDensity(20));
        Assertions.assertEquals(100, SiteSettingsService.normalizeComposerEffectDensity(100));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeComposerEffectDensity(19));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeComposerEffectDensity(101));

        Assertions.assertEquals(16, SiteSettingsService.normalizeComposerEffectPileHeight(null));
        Assertions.assertEquals(0, SiteSettingsService.normalizeComposerEffectPileHeight(0));
        Assertions.assertEquals(28, SiteSettingsService.normalizeComposerEffectPileHeight(28));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeComposerEffectPileHeight(-1));
        Assertions.assertThrows(BusinessException.class,
                () -> SiteSettingsService.normalizeComposerEffectPileHeight(29));
    }

    /** 对话框动效向下流淌开关应默认关闭，并支持保存与读取 true/null 值。 */
    @Test
    void shouldSaveAndReadComposerEffectCascadeSetting() {
        SiteSettingsRepository repository = mock(SiteSettingsRepository.class);
        CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
        NovanovaProperties properties = new NovanovaProperties();
        MediaAccessService mediaAccessService = mock(MediaAccessService.class);

        when(currentUserProvider.currentUser()).thenReturn(Mono.just(
                new CurrentUser(1L, "admin@admin.com", "admin", 1)));
        when(repository.upsertComposerEffectSettings(true, "snow", 60, 16, true))
                .thenAnswer(invocation -> {
                    PlatformSiteSettingsRecords.SiteSettingsRecord record =
                            new PlatformSiteSettingsRecords.SiteSettingsRecord();
                    record.setBrandName("NanaiTV");
                    record.setComposerEffectEnabled(true);
                    record.setComposerEffectTheme("snow");
                    record.setComposerEffectDensity(60);
                    record.setComposerEffectPileHeight(16);
                    record.setComposerEffectCascadeEnabled(true);
                    return Mono.just(record);
                });
        when(repository.upsertComposerEffectSettings(true, "christmas", 80, 20, false))
                .thenAnswer(invocation -> {
                    PlatformSiteSettingsRecords.SiteSettingsRecord record =
                            new PlatformSiteSettingsRecords.SiteSettingsRecord();
                    record.setBrandName("NanaiTV");
                    record.setComposerEffectEnabled(true);
                    record.setComposerEffectTheme("christmas");
                    record.setComposerEffectDensity(80);
                    record.setComposerEffectPileHeight(20);
                    record.setComposerEffectCascadeEnabled(null);
                    return Mono.just(record);
                });
        when(repository.findSingleton()).thenAnswer(invocation -> {
            PlatformSiteSettingsRecords.SiteSettingsRecord record =
                    new PlatformSiteSettingsRecords.SiteSettingsRecord();
            record.setBrandName("NanaiTV");
            record.setComposerEffectEnabled(true);
            record.setComposerEffectTheme("snow");
            record.setComposerEffectDensity(60);
            record.setComposerEffectPileHeight(16);
            record.setComposerEffectCascadeEnabled(null);
            return Mono.just(record);
        });

        SiteSettingsService service = new SiteSettingsService(
                repository, currentUserProvider, properties, mediaAccessService);

        SiteSettingsDtos.SiteSettings enabledSaved = service.saveComposerEffectSettings(
                new SiteSettingsDtos.SaveComposerEffectSettingsRequest(true, "snow", 60, 16, true))
                .block();
        verify(repository).upsertComposerEffectSettings(true, "snow", 60, 16, true);
        Assertions.assertNotNull(enabledSaved);
        Assertions.assertTrue(enabledSaved.composerEffectCascadeEnabled());

        SiteSettingsDtos.SiteSettings nullCascadeSaved = service.saveComposerEffectSettings(
                new SiteSettingsDtos.SaveComposerEffectSettingsRequest(true, "christmas", 80, 20, null))
                .block();
        verify(repository).upsertComposerEffectSettings(true, "christmas", 80, 20, false);
        Assertions.assertNotNull(nullCascadeSaved);
        Assertions.assertFalse(nullCascadeSaved.composerEffectCascadeEnabled());

        SiteSettingsDtos.SiteSettings loaded = service.getSettings().block();
        Assertions.assertNotNull(loaded);
        Assertions.assertFalse(loaded.composerEffectCascadeEnabled());
    }
}
