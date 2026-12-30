import assert from "node:assert/strict";
import test from "node:test";

import { getAntThemeConfig } from "./app-theme.ts";

test("getAntThemeConfig 返回浅色主题 token", () => {
    const config = getAntThemeConfig("light");

    assert.equal(config.token?.colorBgLayout, "#f4f5f2");
    assert.equal(config.token?.colorText, "#171a17");
    assert.equal(config.components?.Modal?.contentBg, "#ffffff");
    assert.equal(config.components?.Modal?.headerBg, "#ffffff");
    assert.equal(config.components?.Modal?.footerBg, "#ffffff");
    assert.equal(config.components?.Segmented?.trackBg, "#ecefe9");
    assert.equal(config.components?.Segmented?.itemColor, "#394037");
    assert.equal(config.components?.Segmented?.itemHoverColor, "#171a17");
    assert.equal(config.components?.Segmented?.itemSelectedBg, "#526f1e");
    assert.equal(config.components?.Segmented?.itemSelectedColor, "#ffffff");
    assert.equal(config.token?.colorBgSpotlight, undefined);
});

test("getAntThemeConfig 返回暗色主题 token", () => {
    const config = getAntThemeConfig("dark");

    assert.equal(config.token?.colorBgLayout, "#050606");
    assert.equal(config.token?.colorText, "#f3f6f0");
    assert.equal(config.token?.colorBgContainer, "#0c0e0d");
    assert.equal(config.components?.Modal?.contentBg, "#0c0e0d");
    assert.equal(config.components?.Modal?.headerBg, "#0c0e0d");
    assert.equal(config.components?.Modal?.footerBg, "#0c0e0d");
    assert.equal(config.components?.Segmented?.trackBg, "#121512");
    assert.equal(config.components?.Segmented?.itemColor, "#c2c9c0");
    assert.equal(config.components?.Segmented?.itemHoverColor, "#f3f6f0");
    assert.equal(config.components?.Segmented?.itemSelectedBg, "#c7f36b");
    assert.equal(config.components?.Segmented?.itemSelectedColor, "#11170a");
    assert.equal(config.token?.colorBgSpotlight, "#dfe4d8");
});

test("getAntThemeConfig 紫色主题使用深色底与浅色文字", () => {
    const config = getAntThemeConfig("purple");

    assert.equal(config.token?.colorBgLayout, "#050505");
    assert.equal(config.token?.colorBgContainer, "#0d0d0f");
    assert.equal(config.token?.colorText, "#f5f5f5");
    assert.equal(config.token?.colorBgElevated, "#141418");
    assert.equal(config.components?.Modal?.contentBg, "#0d0d0f");
    assert.equal(config.components?.Modal?.headerBg, "#0d0d0f");
    assert.equal(config.components?.Modal?.footerBg, "#0d0d0f");
    assert.equal(config.components?.Segmented?.trackBg, "#141418");
    assert.equal(config.components?.Segmented?.itemColor, "#d4d4d6");
    assert.equal(config.components?.Segmented?.itemHoverColor, "#f5f5f5");
    assert.equal(config.components?.Segmented?.itemSelectedBg, "#b85cf6");
    assert.equal(config.components?.Segmented?.itemSelectedColor, "#ffffff");
});
