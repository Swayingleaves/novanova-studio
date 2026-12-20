package com.novanovastudio.service;

import com.novanovastudio.common.SystemEmailTemplate;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.config.PlatformJavaMailSender;
import com.novanovastudio.entity.User;
import com.novanovastudio.repository.CreditPurchaseRepository;
import com.novanovastudio.repository.UserRepository;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.util.HtmlUtils;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 积分购买成功通知邮件服务。
 * <p>
 * 仅在订单首次支付成功并完成积分入账后异步发送，发送失败只记录错误日志，不影响支付回调与积分到账。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 22:46:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CreditPurchaseMailService {

    /** 不可收信的隐私中转邮箱域名后缀。 */
    private static final String PRIVATE_RELAY_SUFFIX = ".privaterelay.appleid.com";

    /** 已知本地/测试占位邮箱域名，跳过发信避免无效退信。 */
    private static final Set<String> NON_DELIVERABLE_DOMAINS = Set.of("admin.com", "localhost", "example.com", "example.org", "test.local");

    /** 单封发信最大超时时间。 */
    private static final Duration MAIL_SEND_TIMEOUT = Duration.ofSeconds(15);

    /** 展示时间使用的业务时区。 */
    private static final ZoneId DISPLAY_TIME_ZONE = ZoneId.of("Asia/Shanghai");

    /** 展示时间格式。 */
    private static final DateTimeFormatter PAID_AT_FORMATTER = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");

    /** 邮件发送器。 */
    private final JavaMailSender mailSender;

    /** 平台运行时配置。 */
    private final NovanovaProperties properties;

    /** 用户仓储。 */
    private final UserRepository userRepository;

    /** 积分订单仓储。 */
    private final CreditPurchaseRepository purchaseRepository;

    /** 平台站点配置服务。 */
    private final SiteSettingsService siteSettingsService;

    /**
     * 异步触发积分购买成功通知邮件，不阻塞支付结算链路。
     *
     * @param orderNo      String 订单编号
     * @param balanceAfter BigDecimal 入账后的当前可用积分余额
     */
    public void sendPurchaseSuccessEmailAsync(String orderNo, BigDecimal balanceAfter) {
        try {
            sendPurchaseSuccessEmail(orderNo, balanceAfter)
                    .timeout(MAIL_SEND_TIMEOUT)
                    .subscribe(
                            ignored -> { },
                            error -> log.error("异步发送积分购买成功邮件异常: orderNo={}", orderNo, error));
        } catch (Throwable error) {
            log.error("触发积分购买成功邮件异常（已隔离不影响订单入账）: orderNo={}", orderNo, error);
        }
    }

    /**
     * 执行积分购买成功通知邮件发送（内部方法，便于单元测试直接校验）。
     *
     * @param orderNo      String 订单编号
     * @param balanceAfter BigDecimal 入账后的当前可用积分余额
     * @return Mono<Void> 发送完成信号
     */
    Mono<Void> sendPurchaseSuccessEmail(String orderNo, BigDecimal balanceAfter) {
        if (!StringUtils.hasText(orderNo)) {
            return Mono.empty();
        }
        NovanovaProperties.RuntimeEmailSettings emailSettings = properties.emailSettings();
        if (emailSettings == null || !emailSettings.configured()) {
            log.info("邮箱服务未配置，跳过积分购买成功邮件: orderNo={}", orderNo);
            return Mono.empty();
        }
        return purchaseRepository.findOrder(orderNo)
                .flatMap(order -> userRepository.findById(order.userId())
                        .flatMap(user -> sendToUser(emailSettings, order, user, balanceAfter)))
                .onErrorResume(error -> {
                    log.error("发送积分购买成功邮件失败: orderNo={}", orderNo, error);
                    return Mono.empty();
                });
    }

    private Mono<Void> sendToUser(
            NovanovaProperties.RuntimeEmailSettings emailSettings,
            CreditPurchaseRepository.Order order,
            User user,
            BigDecimal balanceAfter) {
        String email = user.getEmail() == null ? "" : user.getEmail().trim();
        if (!isDeliverableEmail(email)) {
            log.info("用户未绑定可收信邮箱，跳过积分购买成功邮件: orderNo={}, userId={}", order.orderNo(), user.getId());
            return Mono.empty();
        }
        return siteSettingsService.resolveMailBrand()
                .flatMap(brand -> {
                    String html = buildPurchaseSuccessEmailHtml(order, user, balanceAfter, brand);
                    return Mono.fromRunnable(() -> {
                        try {
                            MimeMessage message = mailSender.createMimeMessage();
                            MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
                            PlatformJavaMailSender.applyFrom(helper, emailSettings.fromEmail(), emailSettings.fromName());
                            helper.setTo(email);
                            helper.setSubject(order.isImagePassOrder()
                                    ? brand.brandName() + " 生图畅享卡开通成功通知"
                                    : brand.brandName() + " 积分购买成功通知");
                            helper.setText(html, true);
                            mailSender.send(message);
                            log.info("积分购买成功邮件已发送: orderNo={}, userId={}, email={}",
                                    order.orderNo(), user.getId(), email);
                        } catch (MessagingException | RuntimeException exception) {
                            log.error("发送积分购买成功邮件失败: orderNo={}, userId={}, email={}, 异常类型={}",
                                    order.orderNo(), user.getId(), email, exception.getClass().getName(), exception);
                        }
                    }).subscribeOn(Schedulers.boundedElastic()).then();
                });
    }

    /**
     * 构建积分购买成功通知邮件 HTML 正文（使用当前运行时默认品牌）。
     *
     * @param order        Order 已支付订单信息
     * @param user         User 购买用户
     * @param balanceAfter BigDecimal 入账后的可用积分余额
     * @return String HTML 邮件正文
     */
    String buildPurchaseSuccessEmailHtml(CreditPurchaseRepository.Order order, User user, BigDecimal balanceAfter) {
        String configuredBaseUrl = properties == null || properties.getApp() == null
                ? null
                : properties.getApp().getFrontendBaseUrl();
        return buildPurchaseSuccessEmailHtml(
                order,
                user,
                balanceAfter,
                SiteSettingsService.buildResolvedMailBrand(null, configuredBaseUrl));
    }

    /**
     * 构建积分购买成功通知邮件 HTML 正文。
     *
     * @param order        Order 已支付订单信息
     * @param user         User 购买用户
     * @param balanceAfter BigDecimal 入账后的可用积分余额
     * @param brand        ResolvedMailBrand 站点品牌信息
     * @return String HTML 邮件正文
     */
    String buildPurchaseSuccessEmailHtml(
            CreditPurchaseRepository.Order order,
            User user,
            BigDecimal balanceAfter,
            SiteSettingsService.ResolvedMailBrand brand) {
        String nickname = firstNonEmpty(user.getNickname(), user.getUsername(), user.getEmail());
        String account = firstNonEmpty(user.getUsername(), user.getEmail(), nickname);
        String priceText = safeAmount(order.priceAmount()).setScale(2, RoundingMode.HALF_UP).toPlainString();
        String paymentMethodText = formatPaymentMethod(order.paymentMethod());
        OffsetDateTime paidTime = order.paidAt() != null ? order.paidAt() : OffsetDateTime.now();
        String paidAtText = paidTime.atZoneSameInstant(DISPLAY_TIME_ZONE).format(PAID_AT_FORMATTER);
        String balanceText = formatCredits(balanceAfter != null ? balanceAfter : safeAmount(user.getCreditBalance()));
        String siteUrl = brand.siteUrl();
        String creditsUrl = siteUrl.isEmpty() ? "/credits" : siteUrl + "/credits";
        String homeUrl = siteUrl.isEmpty() ? "/" : siteUrl;
        String brandName = brand.brandName();

        if (order.isImagePassOrder()) {
            String passName = firstNonEmpty(order.productName(), "生图畅享卡");
            BigDecimal giftCredits = safeAmount(order.credits()).max(BigDecimal.ZERO);
            String giftText = giftCredits.signum() > 0
                    ? "，同时附赠 <strong>" + HtmlUtils.htmlEscape(formatCredits(giftCredits)) + " 积分</strong>已发放至您的账户"
                    : "";
            String bodyHtml = """
                    <p style="margin:0 0 24px;font-size:15px;line-height:1.75;color:#262626;">
                        您好，%s，您购买的 <strong>%s</strong> 订单 <span style="font-family:monospace;color:#0a0a0a;">%s</span>（¥ %s · %s）已支付成功%s。权益已自动开通或顺延，您可前往「积分与账单」或生图页面查看今日剩余额度。
                    </p>
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="border-collapse:collapse;margin:0 0 28px;border-top:1px solid #ececec;font-size:13px;">
                        <tr>
                            <td style="padding:10px 0;border-bottom:1px solid #ececec;color:#737373;">开通账号</td>
                            <td align="right" style="padding:10px 0;border-bottom:1px solid #ececec;color:#111111;">%s</td>
                        </tr>
                        <tr>
                            <td style="padding:10px 0;border-bottom:1px solid #ececec;color:#737373;">支付时间</td>
                            <td align="right" style="padding:10px 0;border-bottom:1px solid #ececec;color:#111111;">%s</td>
                        </tr>
                        <tr>
                            <td style="padding:10px 0;border-bottom:1px solid #ececec;color:#737373;">当前可用积分</td>
                            <td align="right" style="padding:10px 0;border-bottom:1px solid #ececec;color:#0a0a0a;font-weight:600;">%s 积分</td>
                        </tr>
                    </table>
                    %s
                    <p style="margin:0;font-size:13px;line-height:1.7;color:#525252;">
                        需要核对权益或订单详情？请点击<a href="%s" style="color:#111111;text-decoration:underline;">查看个人账户</a>，或直接登录 %s 使用。
                    </p>
                    """.formatted(
                    HtmlUtils.htmlEscape(nickname),
                    HtmlUtils.htmlEscape(passName),
                    HtmlUtils.htmlEscape(order.orderNo()),
                    HtmlUtils.htmlEscape(priceText),
                    HtmlUtils.htmlEscape(paymentMethodText),
                    giftText,
                    HtmlUtils.htmlEscape(account),
                    HtmlUtils.htmlEscape(paidAtText),
                    balanceText,
                    SystemEmailTemplate.primaryButton(homeUrl, "前往工作台"),
                    HtmlUtils.htmlEscape(creditsUrl),
                    HtmlUtils.htmlEscape(brandName)
            );
            return SystemEmailTemplate.render(
                    brandName + " 生图畅享卡开通成功通知",
                    "您的「" + passName + "」已生效",
                    bodyHtml,
                    brandName,
                    brand.brandLogoUrl());
        }

        BigDecimal baseCredits = order.baseCredits() != null && order.baseCredits().signum() > 0
                ? order.baseCredits()
                : safeAmount(order.credits());
        BigDecimal orderCredits = safeAmount(order.credits());
        BigDecimal productBonus = orderCredits.subtract(baseCredits).max(BigDecimal.ZERO);
        BigDecimal firstBonus = safeAmount(order.firstPurchaseBonusCredits()).max(BigDecimal.ZERO);
        BigDecimal totalCredits = orderCredits.add(firstBonus);

        String totalCreditsText = formatCredits(totalCredits);
        String breakdownText = buildCreditBreakdownText(baseCredits, productBonus, firstBonus);
        String giftPassText = order.hasGiftImagePass()
                ? "同时获赠生图畅享卡「<strong>" + HtmlUtils.htmlEscape(firstNonEmpty(order.productName(), "生图畅享卡")) + "</strong>」，权益已自动开通或顺延。"
                : "";

        String bodyHtml = """
                <p style="margin:0 0 24px;font-size:15px;line-height:1.75;color:#262626;">
                    您好，%s，您的充值订单 <span style="font-family:monospace;color:#0a0a0a;">%s</span>（¥ %s · %s）已支付成功。%s已自动发放至您的账户，当前可用余额 <strong>%s 积分</strong>。%s
                </p>
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="border-collapse:collapse;margin:0 0 28px;border-top:1px solid #ececec;font-size:13px;">
                    <tr>
                        <td style="padding:10px 0;border-bottom:1px solid #ececec;color:#737373;">充值账号</td>
                        <td align="right" style="padding:10px 0;border-bottom:1px solid #ececec;color:#111111;">%s</td>
                    </tr>
                    <tr>
                        <td style="padding:10px 0;border-bottom:1px solid #ececec;color:#737373;">支付时间</td>
                        <td align="right" style="padding:10px 0;border-bottom:1px solid #ececec;color:#111111;">%s</td>
                    </tr>
                    <tr>
                        <td style="padding:10px 0;border-bottom:1px solid #ececec;color:#737373;">当前可用积分</td>
                        <td align="right" style="padding:10px 0;border-bottom:1px solid #ececec;color:#0a0a0a;font-weight:600;">%s 积分</td>
                    </tr>
                </table>
                %s
                <p style="margin:0;font-size:13px;line-height:1.7;color:#525252;">
                    需要核对充值记录？请点击<a href="%s" style="color:#111111;text-decoration:underline;">查看积分明细</a>，或直接登录 %s 查看账户余额。
                </p>
                """.formatted(
                HtmlUtils.htmlEscape(nickname),
                HtmlUtils.htmlEscape(order.orderNo()),
                HtmlUtils.htmlEscape(priceText),
                HtmlUtils.htmlEscape(paymentMethodText),
                breakdownText,
                balanceText,
                giftPassText,
                HtmlUtils.htmlEscape(account),
                HtmlUtils.htmlEscape(paidAtText),
                balanceText,
                SystemEmailTemplate.primaryButton(homeUrl, "前往工作台"),
                HtmlUtils.htmlEscape(creditsUrl),
                HtmlUtils.htmlEscape(brandName)
        );
        return SystemEmailTemplate.render(
                brandName + " 积分购买成功通知",
                "您的积分已到账（+" + totalCreditsText + " 积分）",
                bodyHtml,
                brandName,
                brand.brandLogoUrl());
    }

    private String buildCreditBreakdownText(BigDecimal baseCredits, BigDecimal productBonus, BigDecimal firstBonus) {
        if (productBonus.signum() <= 0 && firstBonus.signum() <= 0) {
            return "本次充值积分";
        }
        List<String> parts = new ArrayList<>();
        parts.add("基础积分 " + formatCredits(baseCredits));
        if (productBonus.signum() > 0) {
            parts.add("套餐赠送 " + formatCredits(productBonus));
        }
        if (firstBonus.signum() > 0) {
            parts.add("首充赠送 " + formatCredits(firstBonus));
        }
        return "含" + String.join(" + ", parts) + "，";
    }

    private boolean isDeliverableEmail(String email) {
        if (!StringUtils.hasText(email)) {
            return false;
        }
        int atIndex = email.lastIndexOf('@');
        if (atIndex <= 0 || atIndex >= email.length() - 1) {
            return false;
        }
        String domain = email.substring(atIndex + 1).toLowerCase(Locale.ROOT);
        if (domain.endsWith(PRIVATE_RELAY_SUFFIX) || domain.endsWith(".local") || domain.endsWith(".invalid")) {
            return false;
        }
        return !NON_DELIVERABLE_DOMAINS.contains(domain);
    }

    private String formatPaymentMethod(String paymentMethod) {
        if (paymentMethod == null) {
            return "在线支付";
        }
        return switch (paymentMethod.trim().toLowerCase(Locale.ROOT)) {
            case "wechat", "wechatpay", "wxpay" -> "微信支付";
            case "alipay" -> "支付宝";
            default -> paymentMethod;
        };
    }

    private String formatCredits(BigDecimal value) {
        BigDecimal normalized = safeAmount(value).stripTrailingZeros();
        if (normalized.scale() < 0) {
            normalized = normalized.setScale(0);
        }
        DecimalFormat formatter = new DecimalFormat("#,##0.######");
        return formatter.format(normalized);
    }

    private BigDecimal safeAmount(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private String firstNonEmpty(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "用户";
    }
}
