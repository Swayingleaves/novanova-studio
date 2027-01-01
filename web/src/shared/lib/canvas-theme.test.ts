import assert from "node:assert/strict";
import test from "node:test";

import { canvasThemes } from "./canvas-theme.ts";

test("canvasThemes 保留浅色画布色板", () => {
    assert.equal(canvasThemes.light.canvas.background, "#f4f5f2");
    assert.equal(canvasThemes.light.node.text, "#171a17");
});

test("canvasThemes 提供暗色画布色板", () => {
    assert.equal(canvasThemes.dark.canvas.background, "#050606");
    assert.equal(canvasThemes.dark.node.text, "#f3f6f0");
    assert.equal(canvasThemes.dark.toolbar.panel, "rgba(12,14,13,.94)");
});

test("canvasThemes 提供紫色画布色板（暗色系）", () => {
    assert.equal(canvasThemes.purple.canvas.background, "#050505");
    assert.equal(canvasThemes.purple.node.fill, "#0d0d0f");
    assert.equal(canvasThemes.purple.node.text, "#f5f5f5");
    assert.equal(canvasThemes.purple.node.activeStroke, "#b85cf6");
});

test("canvasThemes 提供浅色-森系画布色板并保留 6 位 hex 供透明度拼接", () => {
    const hex6 = /^#[0-9a-fA-F]{6}$/;

    assert.equal(canvasThemes.forest.canvas.background, "#f4f5f2");
    assert.equal(canvasThemes.forest.canvas.backgroundGradient, "#f4f5f2");
    assert.equal(canvasThemes.forest.node.fill, "#ffffff");
    assert.equal(canvasThemes.forest.node.panel, "#ffffff");
    assert.equal(canvasThemes.forest.node.activeStroke, "#526f1e");
    assert.equal(canvasThemes.forest.toolbar.panel, "rgba(255, 255, 255, 0.78)");
    assert.match(canvasThemes.forest.canvas.background, hex6);
    assert.match(canvasThemes.forest.canvas.backgroundGradient, hex6);
    assert.match(canvasThemes.forest.node.fill, hex6);
    assert.match(canvasThemes.forest.node.panel, hex6);
    assert.match(canvasThemes.forest.node.activeStroke, hex6);
});

test("canvasThemes 提供暗色-极光画布色板并保留 6 位 hex 供透明度拼接", () => {
    const hex6 = /^#[0-9a-fA-F]{6}$/;

    assert.equal(canvasThemes.aurora.canvas.background, "#050706");
    assert.equal(canvasThemes.aurora.canvas.backgroundGradient, "#050706");
    assert.equal(canvasThemes.aurora.node.fill, "#0c110e");
    assert.equal(canvasThemes.aurora.node.panel, "#0c110e");
    assert.equal(canvasThemes.aurora.node.activeStroke, "#c7f36b");
    assert.equal(canvasThemes.aurora.toolbar.panel, "rgba(14, 19, 16, 0.72)");
    assert.match(canvasThemes.aurora.canvas.background, hex6);
    assert.match(canvasThemes.aurora.canvas.backgroundGradient, hex6);
    assert.match(canvasThemes.aurora.node.fill, hex6);
    assert.match(canvasThemes.aurora.node.panel, hex6);
    assert.match(canvasThemes.aurora.node.activeStroke, hex6);
});
