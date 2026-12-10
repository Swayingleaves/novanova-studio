package com.novanovastudio.task;

import com.novanovastudio.config.EmailCampaignProperties;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.config.PlatformJavaMailSender;
import com.novanovastudio.entity.EmailCampaignRecords;
import com.novanovastudio.repository.EmailCampaignRepository;
import com.novanovastudio.service.EmailCampaignContentRenderer;
import com.novanovastudio.service.SiteSettingsService;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailParseException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.reactive.TransactionalOperator;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

/**
 * 持久化群发派发器，跨实例按并发上限批量领取并并发逐封发送，网络调用不占数据库事务。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-24 16:00
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class EmailCampaignDispatcher {
    /** 群发仓储。 */
    private final EmailCampaignRepository repository;
    /** 全局群发并发配置。 */
    private final EmailCampaignProperties properties;
    /** 运行时邮件配置，用于读取全局发件人名称。 */
    private final NovanovaProperties runtimeProperties;
    /** 沿用已有邮件发送器及连接超时配置。 */
    private final JavaMailSender mailSender;
    /** 只在领取与记录结果时使用短事务。 */
    private final TransactionalOperator transactionalOperator;
    /** 平台站点配置服务。 */
    private final SiteSettingsService siteSettingsService;
    /** 防止同一实例重复启动派发循环，跨实例并发上限由数据库控制。 */
    private final AtomicBoolean dispatching = new AtomicBoolean();

    /**
     * 定时触发派发循环，持续按并发上限批量领取并发送，直至队列清空或无可用并发名额。
     * @return 本轮派发完成信号
     */
    @Scheduled(fixedRate = 1000, initialDelay = 10000)
    public Mono<Void> dispatch() {
        return Mono.defer(() -> {
            if (!dispatching.compareAndSet(false, true)) return Mono.empty();
            return dispatchBatch()
                    .expand(claimedCount -> claimedCount > 0 ? dispatchBatch() : Mono.empty())
                    .then()
                    .onErrorResume(exception -> {
                        log.error("邮件群发调度失败，未完成的领取将在超时后标记为结果不确定", exception);
                        return Mono.empty();
                    }).doFinally(signal -> dispatching.set(false));
        });
    }

    /**
     * 领取一批待发送邮件并并发执行发送，每批次对同一任务只读取一次图片快照。
     * @return 本批次领取的邮件数量，为零时结束连续派发
     */
    private Mono<Integer> dispatchBatch() {
        int concurrency = properties.getConcurrency();
        return repository.lockControl(true).flatMap(ignored -> repository.recoverInterrupted()
                        .doOnNext(count -> { if (count > 0) log.error("发现中断的群发邮件，已标记结果不确定且不自动重发: count={}", count); })
                        .then(repository.completeCampaigns())
                        .then(repository.claimNextBatch(concurrency)))
                .as(transactionalOperator::transactional)
                .defaultIfEmpty(List.of())
                .flatMap(dispatches -> {
                    if (dispatches.isEmpty()) return Mono.just(0);
                    return loadBatchImages(dispatches).flatMap(imagesByCampaign -> Flux.fromIterable(dispatches)
                            .flatMap(dispatch -> sendClaimed(dispatch, imagesByCampaign.get(dispatch.campaignId())), concurrency)
                            .then(Mono.just(dispatches.size())));
                });
    }

    /**
     * 批量加载本批次涉及任务的内嵌图片快照，避免对同一任务重复读取二进制数据。
     * @param dispatches 本批次领取的邮件
     * @return 按任务主键索引的图片快照结果
     */
    private Mono<Map<Long, ImageBatch>> loadBatchImages(List<EmailCampaignRecords.Dispatch> dispatches) {
        List<Long> campaignIds = dispatches.stream().map(EmailCampaignRecords.Dispatch::campaignId).distinct().toList();
        return Flux.fromIterable(campaignIds)
                .flatMap(campaignId -> repository.listImages(campaignId).collectList()
                        .map(images -> Map.entry(campaignId, new ImageBatch(images, false)))
                        .onErrorResume(exception -> {
                            log.error("群发邮件图片读取失败: campaignId={}", campaignId, exception);
                            return Mono.just(Map.entry(campaignId, new ImageBatch(List.of(), true)));
                        }))
                .collectMap(Map.Entry::getKey, Map.Entry::getValue);
    }

    /**
     * 已领取邮件只尝试一次，发送成功后的数据库写入失败不能误报为发送失败或触发重发。
     * @param dispatch 已领取的邮件快照
     * @param imageBatch 任务内嵌图片快照
     * @return 结果持久化完成信号
     */
    private Mono<Void> sendClaimed(EmailCampaignRecords.Dispatch dispatch, ImageBatch imageBatch) {
        Mono<SendResult> sendMono = imageBatch == null || imageBatch.failed()
                ? Mono.just(new SendResult("failed", "邮件图片读取失败，未开始发送", false))
                : siteSettingsService.resolveMailBrand().flatMap(brand ->
                        Mono.fromCallable(() -> send(dispatch, imageBatch.images(), brand))
                                .subscribeOn(Schedulers.boundedElastic()));
        return sendMono.flatMap(result -> repository.lockControl(false)
                        .then(repository.finishDelivery(dispatch.deliveryId(), result.status(), result.errorMessage()))
                        // 认证失败影响整批发送；与单封失败结果在同一事务内取消剩余收件人，防止其他实例继续领取。
                        .then(result.authenticationFailed() ? repository.cancelCampaign(dispatch.campaignId())
                                .doOnNext(cancelled -> log.error("邮件服务器认证失败，已终止群发任务: campaignId={}, cancelled={}", dispatch.campaignId(), cancelled)).then() : Mono.empty())
                        .then(repository.completeCampaigns())
                        .as(transactionalOperator::transactional)
                        .doOnSuccess(ignored -> log.info("群发邮件处理完成: campaignId={}, deliveryId={}, status={}", dispatch.campaignId(), dispatch.deliveryId(), result.status())))
                .onErrorResume(exception -> {
                    log.error("群发邮件结果落库失败，保留在途状态等待超时标记为结果不确定: campaignId={}, deliveryId={}", dispatch.campaignId(), dispatch.deliveryId(), exception);
                    return Mono.empty();
                });
    }

    /**
     * 给单一收件人发送一封包含内嵌图片的邮件。
     * @param dispatch 邮件内容快照
     * @param images 图片快照
     * @param brand 站点邮件品牌信息
     * @return 发送状态，发送结果不明确时禁止自动重试
     */
    private SendResult send(
            EmailCampaignRecords.Dispatch dispatch,
            List<EmailCampaignRecords.Image> images,
            SiteSettingsService.ResolvedMailBrand brand) {
        try {
            var message = mailSender.createMimeMessage();
            var helper = new MimeMessageHelper(message, !images.isEmpty(), "UTF-8");
            PlatformJavaMailSender.applyFrom(helper, dispatch.fromEmail(), runtimeProperties.emailSettings().fromName());
            helper.setTo(dispatch.email());
            helper.setSubject(dispatch.subject());
            helper.setText(
                    EmailCampaignContentRenderer.render(dispatch.bodyHtml(), brand.brandName(), brand.brandLogoUrl()),
                    true);
            for (var image : images) helper.addInline(image.contentId(), new ByteArrayResource(image.data()), image.mimeType());
            mailSender.send(message);
            return new SendResult("sent", null, false);
        } catch (Exception exception) {
            log.error("群发邮件发送异常: campaignId={}, deliveryId={}", dispatch.campaignId(), dispatch.deliveryId(), exception);
            if (exception instanceof MailAuthenticationException
                    || NestedExceptionUtils.getMostSpecificCause(exception) instanceof jakarta.mail.AuthenticationFailedException) {
                return new SendResult("failed", "邮件服务器认证失败，已终止该群发任务并取消剩余邮件，请检查发件账号状态、SMTP服务及授权码后重新创建任务", true);
            }
            // 服务器明确拒收记为失败；连接中断等可能发生于已接收后，必须保留不确定状态。
            if (exception instanceof MailParseException || exception instanceof jakarta.mail.MessagingException) {
                return new SendResult("failed", "邮件地址或内容无效，请检查邮件配置与收件地址", false);
            }
            if (exception instanceof MailSendException mailException && mailException.getFailedMessages().values().stream()
                    .anyMatch(failure -> failure instanceof org.eclipse.angus.mail.smtp.SMTPAddressFailedException
                            || failure instanceof org.eclipse.angus.mail.smtp.SMTPSendFailedException)) {
                return new SendResult("failed", "邮件服务器拒绝接收，请检查收件地址或服务商发送额度", false);
            }
            return new SendResult("unknown", "邮件连接异常，是否已被接收无法确认，请核对邮件服务器记录，系统不会自动重发", false);
        }
    }

    /**
     * @param images 任务内嵌图片列表
     * @param failed 图片读取是否失败
     */
    private record ImageBatch(List<EmailCampaignRecords.Image> images, boolean failed) { }

    /**
     * @param status 发送结果
     * @param errorMessage 发送异常说明
     * @param authenticationFailed 是否因发件认证失败而需要终止整批任务
     */
    private record SendResult(String status, String errorMessage, boolean authenticationFailed) { }
}
