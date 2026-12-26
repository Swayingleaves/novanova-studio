import assert from "node:assert/strict";
import test from "node:test";

import { createImageNode, createVideoNode } from "../constants.ts";
import { arrangeCanvasAgentTaskNodes } from "../domain/canvas-page-node.ts";
import { applyCanvasAgentOps, materializeCanvasAgentOpIds, type CanvasAgentOp, type CanvasAgentSnapshot } from "./canvas-agent-ops.ts";

test("Agent 新增图片节点使用新领域模型", () => {
    const snapshot = emptySnapshot();

    const next = applyCanvasAgentOps(snapshot, [
        {
            type: "add_node",
            nodeType: "image",
            id: "image-1",
            title: "示例图",
            x: 20,
            y: 30,
            attributes: {
                content: "data:image/png;base64,abc",
                status: "success",
                prompt: "图片提示",
            },
        },
    ]);

    const node = next.nodes[0];
    assert.equal(node.kind, "image");
    assert.equal(node.frame.position.x, 20);
    assert.equal(node.frame.position.y, 30);
    assert.equal(node.execution.phase, "succeeded");
    assert.equal(node.kind === "image" ? node.content.source : "", "data:image/png;base64,abc");
    assert.equal(node.kind === "image" ? node.generation.prompt : "", "图片提示");
    assert.equal(node.kind === "image" ? node.generation.count : 0, 1);
});

test("Agent 新增音频节点使用音频领域模型和默认尺寸", () => {
    const next = applyCanvasAgentOps(emptySnapshot(), [
        {
            type: "add_node",
            nodeType: "audio",
            id: "audio-1",
            title: "配乐",
            x: 20,
            y: 30,
            attributes: {
                content: "https://example.com/music.mp3",
                storageKey: "audio:music",
                mimeType: "audio/mpeg",
                durationMs: 4000,
                waveformPeaks: [0.2, 0.8],
                status: "success",
            },
        },
    ]);

    const node = next.nodes[0];
    assert.equal(node.kind, "audio");
    assert.equal(node.frame.width, 480);
    assert.equal(node.frame.height, 200);
    assert.equal(node.kind === "audio" ? node.content.storageKey : "", "audio:music");
    assert.equal(node.execution.phase, "succeeded");
});

test("Agent 更新文本节点只修改文本内容和标题", () => {
    const created = applyCanvasAgentOps(emptySnapshot(), [
        { type: "add_node", nodeType: "text", id: "text-1", attributes: { content: "旧文本" } },
    ]);

    const updated = applyCanvasAgentOps(created, [
        { type: "update_node", id: "text-1", title: "新标题", attributes: { content: "新文本", status: "success" } },
    ]);

    const node = updated.nodes[0];
    assert.equal(node.title, "新标题");
    assert.equal(node.kind === "text" ? node.content.text : "", "新文本");
    assert.equal(node.execution.phase, "succeeded");
});

test("Agent 连接操作使用明确的源节点和目标节点", () => {
    const created = applyCanvasAgentOps(emptySnapshot(), [
        { type: "add_node", nodeType: "text", id: "text-1" },
        { type: "add_node", nodeType: "image", id: "image-1" },
    ]);

    const connected = applyCanvasAgentOps(created, [
        { type: "connect_nodes", sourceNodeId: "text-1", targetNodeId: "image-1", id: "connection-1" },
    ]);

    assert.deepEqual(connected.connections, [
        { id: "connection-1", source: { nodeId: "text-1" }, target: { nodeId: "image-1" } },
    ]);
});

test("Agent 不会把分镜节点降级创建为文本节点", () => {
    const invalidOperation = { type: "add_node", nodeType: "storyboard" } as unknown as CanvasAgentOp;
    const next = applyCanvasAgentOps(emptySnapshot(), [invalidOperation]);

    assert.deepEqual(next.nodes, []);
});

test("Agent 新增节点会避开已有节点", () => {
    const existing = createImageNode({ id: "existing", position: { x: 0, y: 0 } });
    const next = applyCanvasAgentOps({ ...emptySnapshot(), nodes: [existing] }, [{ type: "add_node", nodeType: "image", id: "created", x: 0, y: 0 }]);
    const created = next.nodes.find((node) => node.id === "created");

    assert.ok(created);
    assert.notDeepEqual(created.frame.position, existing.frame.position);
});

function emptySnapshot(): CanvasAgentSnapshot {
    return {
        projectId: "document-1",
        title: "测试",
        nodes: [],
        connections: [],
        selectedNodeIds: [],
        viewport: { x: 0, y: 0, k: 1 },
    };
}

test("Agent 新增和更新空媒体节点时使用生成比例并尊重指定位置与尺寸", () => {
    for (const nodeType of ["video", "image"] as const) {
        const position = { x: 20, y: 50 };
        const created = applyCanvasAgentOps(emptySnapshot(), [{ type: "add_node", nodeType, id: "out", position, attributes: { size: "9:16" } }]);
        const original = created.nodes[0].frame;
        assert.deepEqual(original.position, position);
        assert.equal(original.width / original.height, 9 / 16);
        const updated = applyCanvasAgentOps(created, [{ type: "update_node", id: "out", attributes: { size: "16:9" } }]);
        const next = updated.nodes[0].frame;
        assert.equal(next.width / next.height, 16 / 9);
        assert.equal(next.position.y + next.height / 2, position.y + original.height / 2);
        const fixed = applyCanvasAgentOps(updated, [{ type: "update_node", id: "out", patch: { width: 240, height: 240, position }, attributes: { size: "9:16" } }]);
        assert.deepEqual(fixed.nodes[0].frame, { width: 240, height: 240, position });
    }
});

test("materializeCanvasAgentOpIds 为无 ID 的新增节点和连线生成稳定 ID 并保留已有 ID", () => {
    const ops: CanvasAgentOp[] = [
        { type: "add_node", nodeType: "video", title: "视频1" },
        { type: "add_node", id: "video-fixed", nodeType: "video", title: "视频2" },
        { type: "connect_nodes", sourceNodeId: "src-1", targetNodeId: "video-fixed" },
        { type: "connect_nodes", id: "conn-fixed", sourceNodeId: "src-2", targetNodeId: "video-fixed" },
    ];

    const materialized = materializeCanvasAgentOpIds(ops);

    assert.equal(materialized.length, 4);
    assert.ok(materialized[0].id?.startsWith("video-"));
    assert.equal(materialized[1].id, "video-fixed");
    assert.ok(Boolean(materialized[2].id));
    assert.equal(materialized[3].id, "conn-fixed");
    assert.equal(ops[0].id, undefined);
    assert.equal(ops[2].id, undefined);
});

test("并发多视频场景下增量应用 stateOps 不丢失先完成视频的回显与新建节点", () => {
    const video1Completed = applyCanvasAgentOps(emptySnapshot(), [
        {
            type: "add_node",
            id: "video-1",
            nodeType: "video",
            title: "视频1",
            x: 0,
            y: 0,
            attributes: {
                content: "https://example.com/v1.mp4",
                storageKey: "video:v1",
                status: "success",
            },
        },
        {
            type: "add_node",
            id: "video-1-child",
            nodeType: "video",
            title: "1/1",
            x: 400,
            y: 0,
            attributes: {
                status: "loading",
                taskId: "task-1",
            },
        },
    ]);

    const video2StateOps = materializeCanvasAgentOpIds([
        {
            type: "add_node",
            id: "video-2",
            nodeType: "video",
            title: "视频2",
            x: 0,
            y: 360,
            attributes: { status: "idle" },
        },
    ]);

    const merged = applyCanvasAgentOps(video1Completed, video2StateOps);
    const v1 = merged.nodes.find((node) => node.id === "video-1");
    const v1Child = merged.nodes.find((node) => node.id === "video-1-child");
    const v2 = merged.nodes.find((node) => node.id === "video-2");

    assert.ok(v1 && v1.kind === "video");
    assert.equal(v1.execution.phase, "succeeded");
    assert.equal(v1.content.source, "https://example.com/v1.mp4");
    assert.ok(v1Child && v1Child.kind === "video");
    assert.equal(v1Child.execution.phase, "running");
    assert.equal(v1Child.execution.taskId, "task-1");
    assert.ok(v2 && v2.kind === "video");
});

test("arrangeCanvasAgentTaskNodes 重排多个已完成视频节点时保留视频内容与成功状态", () => {
    const v1 = {
        ...createVideoNode({ id: "video-a", title: "视频A", position: { x: 10, y: 10 } }),
        execution: { phase: "succeeded" as const },
        content: { source: "https://example.com/a.mp4", storageKey: "video:a", mimeType: "video/mp4" },
    };
    const v2 = {
        ...createVideoNode({ id: "video-b", title: "视频B", position: { x: 10, y: 10 } }),
        execution: { phase: "succeeded" as const },
        content: { source: "https://example.com/b.mp4", storageKey: "video:b", mimeType: "video/mp4" },
    };

    const arranged = arrangeCanvasAgentTaskNodes([v1, v2], ["video-a", "video-b"]);
    const nextA = arranged.find((node) => node.id === "video-a");
    const nextB = arranged.find((node) => node.id === "video-b");

    assert.ok(nextA && nextA.kind === "video");
    assert.ok(nextB && nextB.kind === "video");
    assert.equal(nextA.execution.phase, "succeeded");
    assert.equal(nextB.execution.phase, "succeeded");
    assert.equal(nextA.content.source, "https://example.com/a.mp4");
    assert.equal(nextB.content.source, "https://example.com/b.mp4");
    assert.notDeepEqual(nextA.frame.position, nextB.frame.position);
});
