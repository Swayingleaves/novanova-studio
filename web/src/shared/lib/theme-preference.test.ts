import assert from "node:assert/strict";
import test from "node:test";

import {
    THEME_COOKIE_KEY,
    THEME_STORAGE_KEY,
    buildThemeBootstrapScript,
    getInitialResolvedTheme,
    isDarkResolvedTheme,
    normalizeThemePreference,
    parseThemePreferenceFromCookie,
    resolveThemePreference,
} from "./theme-preference.ts";

test("normalizeThemePreference 仅接受 system、light、forest、dark、aurora、purple", () => {
    assert.equal(normalizeThemePreference("system"), "system");
    assert.equal(normalizeThemePreference("light"), "light");
    assert.equal(normalizeThemePreference("forest"), "forest");
    assert.equal(normalizeThemePreference("dark"), "dark");
    assert.equal(normalizeThemePreference("aurora"), "aurora");
    assert.equal(normalizeThemePreference("purple"), "purple");
    assert.equal(normalizeThemePreference("auto"), null);
    assert.equal(normalizeThemePreference(null), null);
});

test("resolveThemePreference 在 system 下按系统主题解析，forest/aurora 原样返回", () => {
    assert.equal(resolveThemePreference("system", true), "dark");
    assert.equal(resolveThemePreference("system", false), "light");
    assert.equal(resolveThemePreference("light", true), "light");
    assert.equal(resolveThemePreference("forest", true), "forest");
    assert.equal(resolveThemePreference("forest", false), "forest");
    assert.equal(resolveThemePreference("dark", false), "dark");
    assert.equal(resolveThemePreference("aurora", true), "aurora");
    assert.equal(resolveThemePreference("aurora", false), "aurora");
    assert.equal(resolveThemePreference("purple", true), "purple");
    assert.equal(resolveThemePreference("purple", false), "purple");
});

test("parseThemePreferenceFromCookie 只读取目标 cookie", () => {
    const cookieValue = `${THEME_COOKIE_KEY}=dark; another=1`;
    assert.equal(parseThemePreferenceFromCookie(cookieValue), "dark");
    assert.equal(parseThemePreferenceFromCookie(`${THEME_COOKIE_KEY}=forest`), "forest");
    assert.equal(parseThemePreferenceFromCookie(`${THEME_COOKIE_KEY}=aurora`), "aurora");
    assert.equal(parseThemePreferenceFromCookie("another=1"), null);
});

test("getInitialResolvedTheme 对显式 forest/dark/aurora/purple 返回自身，其余默认浅色", () => {
    assert.equal(getInitialResolvedTheme("forest"), "forest");
    assert.equal(getInitialResolvedTheme("dark"), "dark");
    assert.equal(getInitialResolvedTheme("aurora"), "aurora");
    assert.equal(getInitialResolvedTheme("purple"), "purple");
    assert.equal(getInitialResolvedTheme("light"), "light");
    assert.equal(getInitialResolvedTheme("system"), "light");
});

test("isDarkResolvedTheme 中 light 与 forest 为浅色系，dark、aurora 与 purple 为暗色", () => {
    assert.equal(isDarkResolvedTheme("light"), false);
    assert.equal(isDarkResolvedTheme("forest"), false);
    assert.equal(isDarkResolvedTheme("dark"), true);
    assert.equal(isDarkResolvedTheme("aurora"), true);
    assert.equal(isDarkResolvedTheme("purple"), true);
});

test("buildThemeBootstrapScript 包含本地存储、cookie、matchMedia、forest 与 aurora 分支", () => {
    const script = buildThemeBootstrapScript("system");

    assert.match(script, new RegExp(THEME_STORAGE_KEY));
    assert.match(script, new RegExp(THEME_COOKIE_KEY));
    assert.match(script, /matchMedia/);
    assert.match(script, /data-theme/);
    assert.match(script, /colorScheme/);
    assert.match(script, /"forest"/);
    assert.match(script, /"aurora"/);
    assert.doesNotMatch(script, /resolved!=="light"/);
});
