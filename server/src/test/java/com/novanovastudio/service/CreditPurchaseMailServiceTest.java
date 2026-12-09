package com.novanovastudio.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.entity.User;
import com.novanovastudio.repository.CreditPurchaseRepository;
import com.novanovastudio.repository.UserRepository;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Properties;
import org.junit.jupiter.api.Test;
import org.springframework.mail.javamail.JavaMailSender;
import reactor.core.publisher.Mono;

/**
 * 积分购买成功通知邮件服务单元测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 22:48:00
 */
class CreditPurchaseMailServiceTest {

    private SiteSettingsService defaultSiteSettingsService() {
        SiteSettingsService siteSettingsService = mock(SiteSettingsService.class);
        when(siteSettingsService.resolveMailBrand()).thenReturn(Mono.just(
                new SiteSettingsService.ResolvedMailBrand(
                        "Novanova Studio",
                        "https://www.novanovastudio.cn/logo/novanovastudio-108x108.png",
                        "https://www.novanovastudio.cn")));
        return siteSettingsService;
    }

    @Test
    void buildHtmlShouldIncludeBonusBreakdownAndEscapeNickname() {
        CreditPurchaseMailService service = new CreditPurchaseMailService(
                mock(JavaMailSender.class),
                new NovanovaProperties(),
                mock(UserRepository.class),
                mock(CreditPurchaseRepository.class),
                defaultSiteSettingsService());

        CreditPurchaseRepository.Order order = new CreditPurchaseRepository.Order(
                1L, "ORD20261201001", 10L, 2L,
                new BigDecimal("1000"), new BigDecimal("19.90"), 0L,
                "wechat", "paid", "wx_tx_1",
                OffsetDateTime.now(ZoneOffset.UTC),
                OffsetDateTime.of(2026, 12, 1, 14, 40, 0, 0, ZoneOffset.UTC),
                OffsetDateTime.now(ZoneOffset.UTC),
                new BigDecimal("200"), new BigDecimal("1000"));
        User user = new User();
        user.setId(10L);
        user.setUsername("zhenglin.cn.cq");
        user.setNickname("<老板>");
        user.setEmail("boss@example.com");

        String html = service.buildPurchaseSuccessEmailHtml(order, user, new BigDecimal("1580"));

        assertThat(html).contains("+1,200 积分");
        assertThat(html).contains("含基础积分 1,000 + 首充赠送 200");
        assertThat(html).contains("&lt;老板&gt;");
        assertThat(html).contains("ORD20261201001");
        assertThat(html).contains("微信支付");
        assertThat(html).contains("¥ 19.90");
        assertThat(html).contains("1,580 积分");
        assertThat(html).contains("https://www.novanovastudio.cn/logo/novanovastudio-108x108.png");

        String customHtml = service.buildPurchaseSuccessEmailHtml(
                order,
                user,
                new BigDecimal("1580"),
                new SiteSettingsService.ResolvedMailBrand(
                        "NanAI Studio",
                        "https://nanai.tv/api/v1/media/brand.png",
                        "https://nanai.tv"));
        assertThat(customHtml).contains("NanAI Studio");
        assertThat(customHtml).contains("https://nanai.tv/api/v1/media/brand.png");
        assertThat(customHtml).contains("https://nanai.tv/credits");
    }

    @Test
    void sendShouldSendMimeMessageWhenConfiguredAndDeliverable() {
        JavaMailSender mailSender = mock(JavaMailSender.class);
        NovanovaProperties properties = mock(NovanovaProperties.class);
        UserRepository userRepository = mock(UserRepository.class);
        CreditPurchaseRepository purchaseRepository = mock(CreditPurchaseRepository.class);

        when(properties.emailSettings()).thenReturn(new NovanovaProperties.RuntimeEmailSettings(
                "smtp.example.com", 465, "no-reply@example.com", "secret", "no-reply@example.com", "Novanova Studio", ""));
        NovanovaProperties.App app = new NovanovaProperties.App();
        app.setFrontendBaseUrl("https://www.novanovastudio.cn");
        when(properties.getApp()).thenReturn(app);
        when(mailSender.createMimeMessage()).thenReturn(new MimeMessage(Session.getInstance(new Properties())));

        CreditPurchaseRepository.Order order = new CreditPurchaseRepository.Order(
                1L, "ORD20261201002", 10L, 2L,
                new BigDecimal("1000"), new BigDecimal("19.90"), 0L,
                "alipay", "paid", "ali_tx_1",
                OffsetDateTime.now(ZoneOffset.UTC),
                OffsetDateTime.now(ZoneOffset.UTC),
                OffsetDateTime.now(ZoneOffset.UTC),
                BigDecimal.ZERO, new BigDecimal("1000"));
        User user = new User();
        user.setId(10L);
        user.setUsername("creator");
        user.setNickname("创作者");
        user.setEmail("creator@qq.com");

        when(purchaseRepository.findOrder("ORD20261201002")).thenReturn(Mono.just(order));
        when(userRepository.findById(10L)).thenReturn(Mono.just(user));

        CreditPurchaseMailService service = new CreditPurchaseMailService(
                mailSender, properties, userRepository, purchaseRepository, defaultSiteSettingsService());
        service.sendPurchaseSuccessEmail("ORD20261201002", new BigDecimal("1200")).block();

        verify(mailSender).send(any(MimeMessage.class));
    }

    @Test
    void sendShouldSkipPlaceholderAdminEmail() {
        JavaMailSender mailSender = mock(JavaMailSender.class);
        NovanovaProperties properties = mock(NovanovaProperties.class);
        UserRepository userRepository = mock(UserRepository.class);
        CreditPurchaseRepository purchaseRepository = mock(CreditPurchaseRepository.class);

        when(properties.emailSettings()).thenReturn(new NovanovaProperties.RuntimeEmailSettings(
                "smtp.example.com", 465, "no-reply@example.com", "secret", "no-reply@example.com", "Novanova Studio", ""));
        CreditPurchaseRepository.Order order = new CreditPurchaseRepository.Order(
                1L, "ORD20261201004", 1L, 2L,
                new BigDecimal("100"), new BigDecimal("10.00"), 0L,
                "wechat", "paid", "wx_tx_2",
                OffsetDateTime.now(ZoneOffset.UTC),
                OffsetDateTime.now(ZoneOffset.UTC),
                OffsetDateTime.now(ZoneOffset.UTC),
                BigDecimal.ZERO, new BigDecimal("100"));
        User admin = new User();
        admin.setId(1L);
        admin.setUsername("admin");
        admin.setEmail("admin@admin.com");

        when(purchaseRepository.findOrder("ORD20261201004")).thenReturn(Mono.just(order));
        when(userRepository.findById(1L)).thenReturn(Mono.just(admin));

        CreditPurchaseMailService service = new CreditPurchaseMailService(
                mailSender, properties, userRepository, purchaseRepository, defaultSiteSettingsService());
        service.sendPurchaseSuccessEmail("ORD20261201004", new BigDecimal("500")).block();

        verify(mailSender, never()).send(any(MimeMessage.class));
    }

    @Test
    void sendShouldSkipWhenSmtpNotConfigured() {
        JavaMailSender mailSender = mock(JavaMailSender.class);
        NovanovaProperties properties = mock(NovanovaProperties.class);
        UserRepository userRepository = mock(UserRepository.class);
        CreditPurchaseRepository purchaseRepository = mock(CreditPurchaseRepository.class);

        when(properties.emailSettings()).thenReturn(new NovanovaProperties.RuntimeEmailSettings(
                "", 465, "", "", "", "", ""));

        CreditPurchaseMailService service = new CreditPurchaseMailService(
                mailSender, properties, userRepository, purchaseRepository, defaultSiteSettingsService());
        service.sendPurchaseSuccessEmail("ORD20261201003", new BigDecimal("100")).block();

        verify(mailSender, never()).send(any(MimeMessage.class));
    }
}
