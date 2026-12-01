package com.novanovastudio.service;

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

    /** 邮件品牌名称，与登录验证码及密码重置邮件保持一致。 */
    private static final String MAIL_BRAND_NAME = "Novanova Studio";

    /** 邮件品牌图标地址，与登录验证码及密码重置邮件保持一致。 */
    private static final String MAIL_BRAND_LOGO_URL = "https://www.novanovastudio.cn/logo/novanovastudio-108x108.png";

    /** 邮件默认站点链接。 */
    private static final String DEFAULT_SITE_URL = "https://www.novanovastudio.cn";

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
        String html = buildPurchaseSuccessEmailHtml(order, user, balanceAfter);
        return Mono.fromRunnable(() -> {
            try {
                MimeMessage message = mailSender.createMimeMessage();
                MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
                PlatformJavaMailSender.applyFrom(helper, emailSettings.fromEmail(), emailSettings.fromName());
                helper.setTo(email);
                helper.setSubject(MAIL_BRAND_NAME + " 积分购买成功通知");
                helper.setText(html, true);
                mailSender.send(message);
                log.info("积分购买成功邮件已发送: orderNo={}, userId={}, email={}", order.orderNo(), user.getId(), email);
            } catch (MessagingException | RuntimeException exception) {
                log.error("发送积分购买成功邮件失败: orderNo={}, userId={}, email={}, 异常类型={}",
                        order.orderNo(), user.getId(), email, exception.getClass().getName(), exception);
            }
        }).subscribeOn(Schedulers.boundedElastic()).then();
    }

    /**
     * 构建积分购买成功通知邮件 HTML 正文。
     *
     * @param order        Order 已支付订单信息
     * @param user         User 购买用户
     * @param balanceAfter BigDecimal 入账后的可用积分余额
     * @return String HTML 邮件正文
     */
    String buildPurchaseSuccessEmailHtml(CreditPurchaseRepository.Order order, User user, BigDecimal balanceAfter) {
        String nickname = firstNonEmpty(user.getNickname(), user.getUsername(), user.getEmail());
        String account = firstNonEmpty(user.getUsername(), user.getEmail(), nickname);
        BigDecimal baseCredits = order.baseCredits() != null && order.baseCredits().signum() > 0
                ? order.baseCredits()
                : safeAmount(order.credits());
        BigDecimal orderCredits = safeAmount(order.credits());
        BigDecimal productBonus = orderCredits.subtract(baseCredits).max(BigDecimal.ZERO);
        BigDecimal firstBonus = safeAmount(order.firstPurchaseBonusCredits()).max(BigDecimal.ZERO);
        BigDecimal totalCredits = orderCredits.add(firstBonus);

        String breakdownHtml = buildCreditBreakdownHtml(baseCredits, productBonus, firstBonus);
        String priceText = safeAmount(order.priceAmount()).setScale(2, RoundingMode.HALF_UP).toPlainString();
        String paymentMethodText = formatPaymentMethod(order.paymentMethod());
        OffsetDateTime paidTime = order.paidAt() != null ? order.paidAt() : OffsetDateTime.now();
        String paidAtText = paidTime.atZoneSameInstant(DISPLAY_TIME_ZONE).format(PAID_AT_FORMATTER);
        String balanceText = formatCredits(balanceAfter != null ? balanceAfter : safeAmount(user.getCreditBalance()));
        String siteUrl = resolveSiteUrl();
        String creditsUrl = siteUrl + "/credits";

        return """
                <!DOCTYPE html>
                <html lang="zh-CN">
                <head>
                    <meta charset="UTF-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1.0">
                    <title>%s 积分购买成功通知</title>
                </head>
                <body style="margin:0;padding:0;background-color:#f5f7fb;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;color:#2f3a4a;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background-color:#f5f7fb;margin:0;padding:0;width:100%%;">
                        <tr>
                            <td align="center" style="padding:40px 16px;">
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="max-width:640px;background-color:#f3f5f8;border-radius:12px;overflow:hidden;">
                                    <tr>
                                        <td align="center" style="padding:32px 24px 0;">
                                            <img src="%s" alt="%s" width="56" height="56" style="display:block;width:56px;height:56px;border:0;outline:none;">
                                        </td>
                                    </tr>
                                    <tr>
                                        <td align="center" style="padding:16px 24px 20px;font-size:18px;font-weight:700;color:#223046;">
                                            %s 积分购买成功
                                        </td>
                                    </tr>
                                    <tr>
                                        <td style="padding:0 22px 28px;">
                                            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background-color:#ffffff;border-radius:12px;">
                                                <tr>
                                                    <td style="padding:28px 28px 24px;font-size:14px;line-height:1.75;color:#374151;">
                                                        <p style="margin:0 0 12px;">您好，<strong>%s</strong>：</p>
                                                        <p style="margin:0 0 20px;color:#4b5563;">
                                                            您的积分充值订单已支付成功，积分已自动发放到您的账户，可立即用于图片、视频、画布与剧本创作。
                                                        </p>
                                                        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background-color:#f6f9f0;border:1px solid #d9e8bd;border-radius:10px;margin:0 0 22px;">
                                                            <tr>
                                                                <td align="center" style="padding:18px 16px;">
                                                                    <div style="font-size:12px;color:#526f1e;margin-bottom:4px;">本次到账积分</div>
                                                                    <div style="font-size:28px;font-weight:700;color:#223046;letter-spacing:0.5px;">+%s 积分</div>
                                                                    %s
                                                                </td>
                                                            </tr>
                                                        </table>
                                                        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="border-collapse:collapse;font-size:13px;margin:0 0 24px;">
                                                            <tr>
                                                                <td style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#6b7280;">订单编号</td>
                                                                <td align="right" style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#111827;font-family:monospace;">%s</td>
                                                            </tr>
                                                            <tr>
                                                                <td style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#6b7280;">充值账号</td>
                                                                <td align="right" style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#111827;">%s</td>
                                                            </tr>
                                                            <tr>
                                                                <td style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#6b7280;">支付金额</td>
                                                                <td align="right" style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#111827;font-weight:600;">¥ %s</td>
                                                            </tr>
                                                            <tr>
                                                                <td style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#6b7280;">支付方式</td>
                                                                <td align="right" style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#111827;">%s</td>
                                                            </tr>
                                                            <tr>
                                                                <td style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#6b7280;">支付时间</td>
                                                                <td align="right" style="padding:9px 0;border-bottom:1px solid #eef1f5;color:#111827;">%s</td>
                                                            </tr>
                                                            <tr>
                                                                <td style="padding:9px 0;color:#6b7280;">当前可用积分</td>
                                                                <td align="right" style="padding:9px 0;color:#526f1e;font-weight:700;">%s 积分</td>
                                                            </tr>
                                                        </table>
                                                        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%">
                                                            <tr>
                                                                <td align="center" style="padding:4px 0 12px;">
                                                                    <a href="%s" style="display:inline-block;padding:11px 28px;background-color:#223046;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
                                                                        前往工作台开始创作
                                                                    </a>
                                                                </td>
                                                            </tr>
                                                            <tr>
                                                                <td align="center" style="font-size:12px;color:#6b7280;">
                                                                    也可前往 <a href="%s" style="color:#526f1e;text-decoration:underline;">积分明细</a> 查看充值与消费记录
                                                                </td>
                                                            </tr>
                                                        </table>
                                                    </td>
                                                </tr>
                                            </table>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td align="center" style="padding:0 24px 24px;font-size:12px;line-height:1.6;color:#8c96a5;">
                                            此邮件由系统自动发送，请勿直接回复。感谢您使用 %s！
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>
                    </table>
                </body>
                </html>
                """.formatted(
                MAIL_BRAND_NAME,
                MAIL_BRAND_LOGO_URL,
                MAIL_BRAND_NAME,
                MAIL_BRAND_NAME,
                HtmlUtils.htmlEscape(nickname),
                formatCredits(totalCredits),
                breakdownHtml,
                HtmlUtils.htmlEscape(order.orderNo()),
                HtmlUtils.htmlEscape(account),
                HtmlUtils.htmlEscape(priceText),
                HtmlUtils.htmlEscape(paymentMethodText),
                HtmlUtils.htmlEscape(paidAtText),
                balanceText,
                HtmlUtils.htmlEscape(siteUrl),
                HtmlUtils.htmlEscape(creditsUrl),
                MAIL_BRAND_NAME
        );
    }

    private String buildCreditBreakdownHtml(BigDecimal baseCredits, BigDecimal productBonus, BigDecimal firstBonus) {
        if (productBonus.signum() <= 0 && firstBonus.signum() <= 0) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        parts.add("基础积分 " + formatCredits(baseCredits));
        if (productBonus.signum() > 0) {
            parts.add("套餐赠送 " + formatCredits(productBonus));
        }
        if (firstBonus.signum() > 0) {
            parts.add("首充赠送 " + formatCredits(firstBonus));
        }
        return "<div style=\"font-size:12px;color:#6b7280;margin-top:6px;\">含" + String.join(" + ", parts) + "</div>";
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

    private String resolveSiteUrl() {
        String baseUrl = properties.getApp() == null ? null : properties.getApp().getFrontendBaseUrl();
        if (!StringUtils.hasText(baseUrl)) {
            return DEFAULT_SITE_URL;
        }
        String trimmed = baseUrl.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed.isEmpty() ? DEFAULT_SITE_URL : trimmed;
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
