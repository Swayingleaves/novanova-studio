package com.novanovastudio.common;

import org.springframework.web.util.HtmlUtils;

/**
 * 平台系统通知邮件统一极简布局模板。
 * <p>
 * 统一用于积分购买成功、登录验证码、重置密码与团队邀请四类系统邮件，
 * 保证品牌 Logo、留白层级、黑色药丸主按钮与页脚风格在主流邮箱客户端下保持一致。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 23:22:00
 */
public final class SystemEmailTemplate {

    /** 邮件品牌名称。 */
    public static final String BRAND_NAME = "Novanova Studio";

    /** 邮件品牌 Logo 地址（本站静态资源）。 */
    public static final String BRAND_LOGO_URL = "https://www.novanovastudio.cn/logo/novanovastudio-108x108.png";

    private SystemEmailTemplate() {
    }

    /**
     * 渲染统一样式的系统邮件 HTML（使用默认平台品牌）。
     *
     * @param documentTitle HTML 文档标题
     * @param heading       邮件主卡片顶部大标题（纯文本，内部自动 HTML 转义）
     * @param bodyHtml      主卡片内部正文 HTML（由调用方确保动态值已转义）
     * @return 完整内联样式 HTML 邮件内容
     */
    public static String render(String documentTitle, String heading, String bodyHtml) {
        return render(documentTitle, heading, bodyHtml, BRAND_NAME, BRAND_LOGO_URL);
    }

    /**
     * 渲染统一样式的系统邮件 HTML（支持站点配置的品牌名称与图标地址）。
     *
     * @param documentTitle HTML 文档标题
     * @param heading       邮件主卡片顶部大标题（纯文本，内部自动 HTML 转义）
     * @param bodyHtml      主卡片内部正文 HTML（由调用方确保动态值已转义）
     * @param brandName     品牌名称（为空时回退默认品牌名）
     * @param brandLogoUrl  品牌图标地址（为空时回退默认图标地址）
     * @return 完整内联样式 HTML 邮件内容
     */
    public static String render(
            String documentTitle,
            String heading,
            String bodyHtml,
            String brandName,
            String brandLogoUrl) {
        String resolvedBrandName = (brandName == null || brandName.isBlank()) ? BRAND_NAME : brandName.trim();
        String resolvedLogoUrl = (brandLogoUrl == null || brandLogoUrl.isBlank())
                ? BRAND_LOGO_URL
                : brandLogoUrl.trim();
        String escapedBrandName = HtmlUtils.htmlEscape(resolvedBrandName);
        String escapedLogoUrl = HtmlUtils.htmlEscape(resolvedLogoUrl);
        return """
                <!DOCTYPE html>
                <html lang="zh-CN">
                <head>
                    <meta charset="UTF-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1.0">
                    <title>%s</title>
                </head>
                <body style="margin:0;padding:0;background-color:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;color:#111111;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="background-color:#f5f5f5;margin:0;padding:0;width:100%%;">
                        <tr>
                            <td align="center" style="padding:40px 16px 48px;">
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="max-width:600px;background-color:#ffffff;">
                                    <tr>
                                        <td style="padding:48px 44px 40px;">
                                            <img src="%s" alt="%s" width="40" height="40" style="display:block;width:40px;height:40px;border:0;outline:none;margin:0 0 28px;">
                                            <h1 style="margin:0 0 20px;font-size:26px;line-height:1.35;font-weight:700;color:#0a0a0a;letter-spacing:-0.3px;">
                                                %s
                                            </h1>
                                            %s
                                        </td>
                                    </tr>
                                </table>
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%%" style="max-width:600px;background-color:#f5f5f5;border-top:1px solid #e5e5e5;">
                                    <tr>
                                        <td style="padding:28px 44px 0;font-size:12px;line-height:1.8;color:#737373;">
                                            <p style="margin:0 0 10px;">感谢您选择 %s。如有任何疑问，欢迎随时在工作台内联系平台支持。</p>
                                            <p style="margin:0;color:#999999;">此邮件由系统自动发送，请勿直接回复。© %s</p>
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>
                    </table>
                </body>
                </html>
                """.formatted(
                HtmlUtils.htmlEscape(documentTitle),
                escapedLogoUrl,
                escapedBrandName,
                HtmlUtils.htmlEscape(heading),
                bodyHtml,
                escapedBrandName,
                escapedBrandName
        );
    }

    /**
     * 渲染统一的黑色药丸主行动按钮。
     *
     * @param href  按钮跳转地址
     * @param label 按钮文案
     * @return 按钮表格 HTML 片段
     */
    public static String primaryButton(String href, String label) {
        return """
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                        <td style="padding:0 0 28px;">
                            <a href="%s" style="display:inline-block;padding:12px 34px;background-color:#0a0a0a;color:#ffffff;text-decoration:none;border-radius:999px;font-size:14px;font-weight:600;">
                                %s
                            </a>
                        </td>
                    </tr>
                </table>
                """.formatted(HtmlUtils.htmlEscape(href), HtmlUtils.htmlEscape(label));
    }
}
