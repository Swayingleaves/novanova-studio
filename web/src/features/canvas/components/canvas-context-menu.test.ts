import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const canvasFlowSource = readFileSync(new URL("./canvas-flow.tsx", import.meta.url), "utf8");
const canvasContextMenuSource = readFileSync(new URL("./canvas-context-menu.tsx", import.meta.url), "utf8");
const canvasPageSource = readFileSync(new URL("../pages/canvas-client-page.tsx", import.meta.url), "utf8");

test("CANVAS_PAN_ON_DRAG 不包含鼠标右键以避免微抖吞掉右键菜单", () => {
    const match = canvasFlowSource.match(/const CANVAS_PAN_ON_DRAG = \[([^\]]+)\];/);
    assert.ok(match, "未找到 CANVAS_PAN_ON_DRAG 常量定义");
    const buttons = match[1].split(",").map((item) => Number(item.trim()));
    assert.deepEqual(buttons, [0, 1]);
});

test("节点与连线右键处理器阻止事件冒泡", () => {
    assert.match(
        canvasFlowSource,
        /const handleNodeContextMenu = useCallback\(\s*\(event: React\.MouseEvent, node: Node\) => \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*onNodeContextMenu\?\.\(event, node\.id\);/,
    );
    assert.match(
        canvasFlowSource,
        /const handleEdgeContextMenu = useCallback\(\s*\(event: React\.MouseEvent, edge: Edge\) => \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*onEdgeContextMenu\?\.\(event, edge\.id\);/,
    );
});

test("handleViewportMove 在视口未变化时不触发更新且平移缩放开始才关闭右键菜单", () => {
    assert.match(
        canvasPageSource,
        /const current = viewportRef\.current;\s*if \(current\.x === next\.x && current\.y === next\.y && current\.k === next\.zoom\) return;/,
    );
    assert.match(
        canvasPageSource,
        /const handleMoveStart = useCallback\(\(\) => \{\s*if \(contextMenuRef\.current\) setContextMenu\(null\);/,
    );
});

test("画布页面绑定连线右键菜单并使用稳定的关闭回调", () => {
    assert.ok(canvasPageSource.includes("const handleEdgeContextMenu = useCallback((event: ReactMouseEvent, edgeId: string) => {"));
    assert.ok(canvasPageSource.includes("onEdgeContextMenu={handleEdgeContextMenu}"));
    assert.ok(canvasPageSource.includes("const handleCloseContextMenu = useCallback(() => setContextMenu(null), []);"));
    assert.ok(canvasPageSource.includes("onCloseContextMenu={handleCloseContextMenu}"));
});

test("右键菜单包含视口边界钳制并拦截自身右键事件", () => {
    assert.ok(canvasContextMenuSource.includes("window.innerWidth - rect.width - margin"));
    assert.ok(canvasContextMenuSource.includes("window.innerHeight - rect.height - margin"));
    assert.ok(canvasContextMenuSource.includes("left: position.left, top: position.top"));
    assert.ok(canvasContextMenuSource.includes("onContextMenu={(event) => event.preventDefault()}"));
});
