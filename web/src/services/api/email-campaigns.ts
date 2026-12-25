import { serverGet, serverPost } from "./server-request";

export type EmailCampaignSettings = {
    configured: boolean;
    fromEmail: string;
    fromName: string;
    concurrency: number;
    maximumActiveCampaigns: number;
};

export type EmailRecipientUser = { id: number; nickname: string; email: string };
export type EmailDomain = { domain: string; userCount: number };
export type EmailRecipientFilter = { keyword: string; emailDomains: string[] };
export type EmailDeliveryStatus = "queued" | "sending" | "sent" | "failed" | "unknown" | "cancelled";
export type EmailCampaign = {
    id: number;
    subject: string;
    recipientMode: "all" | "selected";
    status: "queued" | "running" | "completed" | "cancelled";
    recipientCount: number;
    queuedCount: number;
    sendingCount: number;
    sentCount: number;
    failedCount: number;
    unknownCount: number;
    cancelledCount: number;
    createdByName: string;
    createdAt: string;
    finishedAt: string | null;
};
export type EmailDelivery = {
    id: number;
    userId: number;
    nickname: string;
    email: string;
    status: EmailDeliveryStatus;
    errorMessage: string | null;
    startedAt: string | null;
    finishedAt: string | null;
};
export type CreateEmailCampaign = {
    requestId: string;
    subject: string;
    bodyHtml: string;
    recipientMode: "all" | "selected";
    userIds: number[];
    recipientFilter?: EmailRecipientFilter;
};

export type EmailServiceSettings = {
    smtpHost: string;
    smtpPort: number;
    smtpUsername: string;
    passwordConfigured: boolean;
    fromEmail: string;
    fromName: string;
    allowedSuffixes: string;
};

export type UpdateEmailServiceSettings = {
    smtpHost: string;
    smtpPort: number;
    smtpUsername: string;
    smtpPassword: string;
    fromEmail: string;
    fromName: string;
    allowedSuffixes: string;
};

/** 读取群发限制与邮件配置状态。 */
export const getEmailCampaignSettings = () => serverGet<EmailCampaignSettings>("/admin/email/getSettings");

/** 读取 SMTP、发件人和注册邮箱后缀。响应不包含授权码。 */
export const getEmailServiceSettings = () => serverGet<EmailServiceSettings>("/admin/email/getEmailServiceSettings");

/** 保存邮件服务配置。授权码留空表示不修改。 */
export const updateEmailServiceSettings = (settings: UpdateEmailServiceSettings) => serverPost<EmailServiceSettings>("/admin/email/updateEmailServiceSettings", settings);

/** 使用服务端的安全清理及最终发送排版预览邮件。 */
export const previewEmailCampaignContent = (bodyHtml: string) => serverPost<{ documentHtml: string }>("/admin/email/previewContent", { bodyHtml });

/** 搜索有邮箱的收件用户。 */
export function listEmailRecipientUsers(page: number, keyword: string, emailDomains: string[] = []) {
    const query = new URLSearchParams({ page: String(page), pageSize: "20", keyword });
    emailDomains.forEach(domain => query.append("emailDomains", domain));
    return serverGet<{ users: EmailRecipientUser[]; total: number }>(`/admin/email/listRecipientUsers?${query}`);
}

/** 读取用户实际使用的邮箱后缀及人数。 */
export const listEmailDomains = () => serverGet<EmailDomain[]>("/admin/email/listEmailDomains");

/** 创建持久化群发任务，重复的请求标识不会创建第二个任务。 */
export const createEmailCampaign = (request: CreateEmailCampaign) => serverPost<EmailCampaign>("/admin/email/createCampaign", request);

/** 分页读取群发汇总记录。 */
export const listEmailCampaigns = (page: number) => serverGet<{ campaigns: EmailCampaign[]; total: number }>(`/admin/email/listCampaigns?page=${page}&pageSize=20`);

/** 读取正文与图片预览快照。 */
export const getEmailCampaignDetail = (campaignId: number) => serverGet<{ campaign: EmailCampaign; bodyHtml: string; fromEmail: string; documentHtml: string }>(`/admin/email/getCampaignDetail?campaignId=${campaignId}`);

/** 轮询轻量任务汇总，不重复加载邮件图片。 */
export const getEmailCampaign = (campaignId: number) => serverGet<EmailCampaign>(`/admin/email/getCampaign?campaignId=${campaignId}`);

/** 分页读取逐收件人发送状态。 */
export function listEmailDeliveries(campaignId: number, page: number, status?: EmailDeliveryStatus) {
    const query = new URLSearchParams({ campaignId: String(campaignId), page: String(page), pageSize: "20" });
    if (status) query.set("status", status);
    return serverGet<{ deliveries: EmailDelivery[]; total: number }>(`/admin/email/listDeliveries?${query}`);
}

/** 取消还未派发的邮件。 */
export const cancelEmailCampaign = (campaignId: number) => serverPost("/admin/email/cancelCampaign", { campaignId });

export type EmailCampaignRetryResult = { retriedCount: number; campaign: EmailCampaign };

/** 重试群发任务中发送失败的记录；不传 deliveryId 时重试该任务全部失败记录。 */
export const retryFailedEmailDeliveries = (campaignId: number, deliveryId?: number) =>
    serverPost<EmailCampaignRetryResult>("/admin/email/retryFailedDeliveries", deliveryId === undefined ? { campaignId } : { campaignId, deliveryId });
