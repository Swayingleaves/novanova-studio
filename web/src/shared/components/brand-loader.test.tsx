import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { BrandLoader } from "./brand-loader";

test("BrandLoader 渲染品牌彩版与单色主题版状态", () => {
    const brandMarkup = renderToStaticMarkup(<BrandLoader size="lg" label="正在打开画布" />);
    const monoMarkup = renderToStaticMarkup(<BrandLoader size="md" variant="mono" ariaLabel="加载中" />);

    assert.match(brandMarkup, /data-brand-loader="true"/);
    assert.match(brandMarkup, /data-brand-loader-variant="brand"/);
    assert.match(brandMarkup, /role="status"/);
    assert.match(brandMarkup, /aria-live="polite"/);
    assert.match(brandMarkup, /正在打开画布/);
    assert.match(brandMarkup, /<linearGradient/);
    assert.match(brandMarkup, /novanova-loader-star/);

    assert.match(monoMarkup, /data-brand-loader-variant="mono"/);
    assert.match(monoMarkup, /aria-label="加载中"/);
    assert.doesNotMatch(monoMarkup, /<linearGradient/);
    assert.match(monoMarkup, /text-\[var\(--studio-action\)\]/);
});

test("多个 BrandLoader 实例使用独立的渐变标识", () => {
    const markup = renderToStaticMarkup(
        <>
            <BrandLoader size="lg" ariaLabel="加载一" />
            <BrandLoader size="lg" ariaLabel="加载二" />
        </>,
    );
    const ids = Array.from(markup.matchAll(/<linearGradient id="([^"]+)"/g), (match) => match[1]);

    assert.equal(ids.length, 6);
    assert.equal(new Set(ids).size, 6);
});
