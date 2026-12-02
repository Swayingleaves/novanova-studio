package com.novanovastudio.config;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Max;
import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;

/**
 * 邮件群发的全局并发与队列配置，多实例共用数据库中的并发名额。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-10-24 16:00
 */
@Data
@Validated
@Component
@ConfigurationProperties("novanova.email-campaign")
public class EmailCampaignProperties {
    /** 全局同时并发发送的邮件数量上限。 */
    @Min(1)
    @Max(100)
    private int concurrency = 10;
    /** 同时排队或发送的任务数量上限。 */
    @Min(1)
    private int maximumActiveCampaigns = 20;
}
