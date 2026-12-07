import assert from "node:assert/strict";
import test from "node:test";

const { DEFAULT_SITE_SETTINGS, normalizeSiteSettings } = await import(
    new URL("./use-site-settings-store.ts", import.meta.url).href
);

test("normalizeSiteSettings 保留管理员清空的页脚文案且规范化空白链接", () => {
    assert.deepEqual(
        normalizeSiteSettings({
            creditStoreUrl: "   ",
            githubUrl: "  https://github.com/Swayingleaves/novanova-studio  ",
            icpRecordNumber: "  京ICP备2025118934号 ",
            footerBrandText: "",
            footerCopyrightText: "  ",
        }),
        {
            creditStoreUrl: null,
            githubUrl: "https://github.com/Swayingleaves/novanova-studio",
            icpRecordNumber: "京ICP备2025118934号",
            footerBrandText: "",
            footerCopyrightText: "",
        },
    );
});

test("normalizeSiteSettings 在缺失字段时回退默认页脚文案", () => {
    assert.deepEqual(normalizeSiteSettings(null), DEFAULT_SITE_SETTINGS);
    assert.deepEqual(normalizeSiteSettings(undefined), DEFAULT_SITE_SETTINGS);
});
