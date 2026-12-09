package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemEmailTemplate;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.config.PlatformJavaMailSender;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import java.net.URI;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.util.UriComponentsBuilder;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 团队邀请邮件，与邀请事务同生共死：发不出去就让本次邀请回滚。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-23 10:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class TeamInvitationMailService {
    /** 邀请有效期天数，与 team_invitations.expires_at 的 7 天保持一致。 */
    public static final int INVITATION_VALID_DAYS = 7;

    /** 邮件发送器。 */
    private final JavaMailSender mailSender;
    /** 项目业务配置。 */
    private final NovanovaProperties properties;
    /** 平台站点配置服务。 */
    private final SiteSettingsService siteSettingsService;

    /**
     * 建邀请前做纯内存校验，配置缺失时立即失败，不占用事务与团队行锁。
     */
    public void requireConfigured() {
        if (!properties.emailSettings().configured()) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.mailServiceNotConfiguredForTeamInvitation"));
        }
        frontendBaseUri();
    }

    /**
     * 发送团队邀请邮件，阻塞式 SMTP 放入 boundedElastic，异常原样抛回事务链。
     *
     * @param email 收件邮箱
     * @param teamName 团队名称
     * @param inviterName 邀请人昵称
     * @param invitationId 邀请标识，同时是邮件链接凭据
     * @return 发送完成信号
     */
    public Mono<Void> send(String email, String teamName, String inviterName, UUID invitationId) {
        String invitationUrl = invitationUrl(invitationId);
        return siteSettingsService.resolveMailBrand()
                .flatMap(brand -> Mono.fromRunnable(() -> {
                    try {
                        MimeMessage message = mailSender.createMimeMessage();
                        MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
                        NovanovaProperties.RuntimeEmailSettings emailSettings = properties.emailSettings();
                        PlatformJavaMailSender.applyFrom(helper, emailSettings.fromEmail(), emailSettings.fromName());
                        helper.setTo(email);
                        helper.setSubject(brand.brandName() + " 团队邀请");
                        helper.setText(buildInvitationEmailHtml(teamName, inviterName, invitationUrl, brand), true);
                        mailSender.send(message);
                        log.info("团队邀请邮件已发送：邮箱={}, invitationId={}", email, invitationId);
                    } catch (MessagingException | RuntimeException exception) {
                        log.error("发送团队邀请邮件失败，邮箱={}, invitationId={}, 异常类型={}",
                                email, invitationId, exception.getClass().getName());
                        throw new BusinessException(
                                ErrorCode.SYSTEM_ERROR,
                                SystemMessage.of("business.failedToSendTeamInvitationEmail"));
                    }
                }).subscribeOn(Schedulers.boundedElastic()).then());
    }

    /**
     * 构建邀请落地链接。
     *
     * @param invitationId 邀请标识
     * @return String 前端团队邀请链接
     */
    private String invitationUrl(UUID invitationId) {
        URI frontendUri = frontendBaseUri();
        return UriComponentsBuilder.newInstance()
                .scheme(frontendUri.getScheme())
                .host(frontendUri.getHost())
                .port(frontendUri.getPort())
                .path("/teams")
                .queryParam("invitation", invitationId)
                .build()
                .encode()
                .toUriString();
    }

    /**
     * 校验前端公开地址配置。
     *
     * @return URI 合法的前端公开地址
     */
    private URI frontendBaseUri() {
        String frontendBaseUrl = properties.getApp().getFrontendBaseUrl();
        if (!StringUtils.hasText(frontendBaseUrl)) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.fRONTENDBASEURLIsMissingCannotSendTeamInvitationEmail"));
        }
        try {
            URI frontendUri = URI.create(frontendBaseUrl.trim());
            String scheme = frontendUri.getScheme();
            String path = frontendUri.getPath();
            if ((!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)))
                    || !StringUtils.hasText(frontendUri.getHost())
                    || StringUtils.hasText(frontendUri.getRawUserInfo())
                    || StringUtils.hasText(frontendUri.getRawQuery())
                    || StringUtils.hasText(frontendUri.getRawFragment())
                    || (StringUtils.hasText(path) && !"/".equals(path))) {
                throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.fRONTENDBASEURLMustBeAPublicHTTPSOrigin"));
            }
            return frontendUri;
        } catch (IllegalArgumentException exception) {
            throw new BusinessException(ErrorCode.SYSTEM_ERROR, SystemMessage.of("business.invalidFRONTENDBASEURL"));
        }
    }

    /**
     * 构建团队邀请邮件HTML内容。
     *
     * @param teamName String 团队名称
     * @param inviterName String 邀请人昵称
     * @param invitationUrl String 邀请链接
     * @param brand ResolvedMailBrand 站点品牌信息
     * @return String HTML邮件正文
     */
    private String buildInvitationEmailHtml(
            String teamName,
            String inviterName,
            String invitationUrl,
            SiteSettingsService.ResolvedMailBrand brand) {
        String safeTeamName = org.springframework.web.util.HtmlUtils.htmlEscape(teamName);
        String safeInviterName = org.springframework.web.util.HtmlUtils.htmlEscape(inviterName);
        String bodyHtml = """
                <p style="margin:0 0 28px;font-size:15px;line-height:1.75;color:#262626;">
                    您好，%s 邀请您加入团队「%s」。此邀请在 %d 天内有效，接受后即可进入该团队空间协作。
                </p>
                %s
                <p style="margin:0;font-size:13px;line-height:1.7;color:#525252;">
                    无法打开按钮？请点击<a href="%s" style="color:#111111;text-decoration:underline;">此邀请链接</a>继续。如果这不是您预期的邀请，请忽略此邮件。
                </p>
                """.formatted(
                safeInviterName,
                safeTeamName,
                INVITATION_VALID_DAYS,
                SystemEmailTemplate.primaryButton(invitationUrl, "查看并接受邀请"),
                org.springframework.web.util.HtmlUtils.htmlEscape(invitationUrl)
        );
        return SystemEmailTemplate.render(
                brand.brandName() + " 团队邀请",
                "邀请您加入团队「" + teamName + "」",
                bodyHtml,
                brand.brandName(),
                brand.brandLogoUrl());
    }
}
