import test from "node:test";
import assert from "node:assert/strict";

import { canvasThemes } from "../../../shared/lib/canvas-theme.ts";
import { getCanvasControlStyleVars } from "./canvas-flow-theme.ts";

test("getCanvasControlStyleVars 为暗色控制按钮输出主题变量", () => {
    const styles = getCanvasControlStyleVars(canvasThemes.dark);

    assert.equal(styles.background, canvasThemes.dark.toolbar.panel);
    assert.equal(styles.borderColor, canvasThemes.dark.toolbar.border);
    assert.equal(styles.color, canvasThemes.dark.node.text);
    assert.equal(styles["--xy-controls-button-background-color"], canvasThemes.dark.toolbar.panel);
    assert.equal(styles["--xy-controls-button-background-color-hover-props"], canvasThemes.dark.toolbar.itemHover);
    assert.equal(styles["--xy-controls-button-border-color-props"], canvasThemes.dark.toolbar.border);
    assert.equal(styles["--xy-controls-button-color-props"], canvasThemes.dark.toolbar.item);
    assert.equal(styles["--xy-controls-button-color-hover-props"], canvasThemes.dark.node.text);
});

test("getCanvasControlStyleVars 为浅色-森系控制按钮输出主题变量", () => {
    const styles = getCanvasControlStyleVars(canvasThemes.forest);

    assert.equal(styles.background, canvasThemes.forest.toolbar.panel);
    assert.equal(styles.borderColor, canvasThemes.forest.toolbar.border);
    assert.equal(styles.color, canvasThemes.forest.node.text);
    assert.equal(styles["--xy-controls-button-background-color"], canvasThemes.forest.toolbar.panel);
    assert.equal(styles["--xy-controls-button-background-color-hover-props"], canvasThemes.forest.toolbar.itemHover);
    assert.equal(styles["--xy-controls-button-border-color-props"], canvasThemes.forest.toolbar.border);
    assert.equal(styles["--xy-controls-button-color-props"], canvasThemes.forest.toolbar.item);
    assert.equal(styles["--xy-controls-button-color-hover-props"], canvasThemes.forest.node.text);
});

test("getCanvasControlStyleVars 为暗色-极光控制按钮输出主题变量", () => {
    const styles = getCanvasControlStyleVars(canvasThemes.aurora);

    assert.equal(styles.background, canvasThemes.aurora.toolbar.panel);
    assert.equal(styles.borderColor, canvasThemes.aurora.toolbar.border);
    assert.equal(styles.color, canvasThemes.aurora.node.text);
    assert.equal(styles["--xy-controls-button-background-color"], canvasThemes.aurora.toolbar.panel);
    assert.equal(styles["--xy-controls-button-background-color-hover-props"], canvasThemes.aurora.toolbar.itemHover);
    assert.equal(styles["--xy-controls-button-border-color-props"], canvasThemes.aurora.toolbar.border);
    assert.equal(styles["--xy-controls-button-color-props"], canvasThemes.aurora.toolbar.item);
    assert.equal(styles["--xy-controls-button-color-hover-props"], canvasThemes.aurora.node.text);
});
