import assert from "node:assert/strict";
import test from "node:test";

const { DEFAULT_SITE_SETTINGS, normalizeFooterLinkGroups, normalizeSiteSettings } = await import(
    new URL("./use-site-settings-store.ts", import.meta.url).href
);

test("normalizeSiteSettings 保留管理员清空的页脚文案且规范化空白链接和品牌字段", () => {
    assert.deepEqual(
        normalizeSiteSettings({
            creditStoreUrl: "   ",
            brandName: "  NanAI Studio  ",
            brandLogoUrl: "  /api/v1/media/logo.png  ",
            brandIntroduction: "  AI 视觉创作平台  ",
            githubUrl: "  https://github.com/Swayingleaves/novanova-studio  ",
            icpRecordNumber: "  京ICP备2025118934号 ",
            footerBrandText: "",
            footerCopyrightText: "  ",
            footerLinkGroups: [
                {
                    title: "  合作伙伴  ",
                    items: [
                        {
                            label: "  Partner A  ",
                            url: "  https://partner.example.com  ",
                            iconUrl: "   ",
                            qrCodeUrl: "  /api/v1/media/qr.png  ",
                        },
                    ],
                },
            ],
        }),
        {
            creditStoreUrl: null,
            brandName: "NanAI Studio",
            brandLogoUrl: "/api/v1/media/logo.png",
            brandIntroduction: "AI 视觉创作平台",
            githubUrl: "https://github.com/Swayingleaves/novanova-studio",
            icpRecordNumber: "京ICP备2025118934号",
            footerBrandText: "",
            footerCopyrightText: "",
            footerLinkGroups: [
                {
                    title: "合作伙伴",
                    items: [
                        {
                            label: "Partner A",
                            url: "https://partner.example.com",
                            iconUrl: null,
                            qrCodeUrl: "/api/v1/media/qr.png",
                        },
                    ],
                },
            ],
        },
    );
});

test("normalizeFooterLinkGroups 过滤空标题分组和空名称条目", () => {
    assert.deepEqual(
        normalizeFooterLinkGroups([
            { title: "   ", items: [{ label: "A", url: null, iconUrl: null, qrCodeUrl: null }] },
            {
                title: " 联系方式 ",
                items: [
                    { label: "   ", url: "https://example.com", iconUrl: null, qrCodeUrl: null },
                    { label: " 商务邮箱 ", url: " mailto:hi@novanova.studio ", iconUrl: "", qrCodeUrl: "" },
                ],
            },
        ]),
        [
            {
                title: "联系方式",
                items: [
                    {
                        label: "商务邮箱",
                        url: "mailto:hi@novanova.studio",
                        iconUrl: null,
                        qrCodeUrl: null,
                    },
                ],
            },
        ],
    );
});

test("normalizeSiteSettings 在缺失字段时回退默认页脚文案", () => {
    assert.deepEqual(normalizeSiteSettings(null), DEFAULT_SITE_SETTINGS);
    assert.deepEqual(normalizeSiteSettings(undefined), DEFAULT_SITE_SETTINGS);
});
