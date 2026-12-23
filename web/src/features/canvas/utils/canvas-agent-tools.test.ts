import assert from "node:assert/strict";
import test from "node:test";

import { applyCanvasAgentOps } from "./canvas-agent-ops.ts";
import { positionCanvasAgentAddNodeOps, resolveCanvasAgentTool } from "./canvas-agent-tools.ts";

test("图片生成工具创建稳定配置节点并立即触发生成", () => {
    const execution = resolveCanvasAgentTool(
        "canvas_generate_image",
        {
            prompt: "小猫在吃鱼",
            size: "9:16",
            quality: "high",
            count: 3,
        },
        () => "fixed-id",
    );

    assert.ok(execution);
    assert.deepEqual(execution.ops, [
        {
            type: "add_node",
            id: "image-fixed-id",
            nodeType: "image",
            title: "图片生成",
            x: undefined,
            y: undefined,
            attributes: {
                prompt: "小猫在吃鱼",
                status: "idle",
                size: "9:16",
                quality: "high",
                count: 3,
            },
        },
        {
            type: "run_generation",
            nodeId: "image-fixed-id",
            mode: "image",
            prompt: "小猫在吃鱼",
        },
    ]);
    assert.deepEqual(execution.result.data, { nodeId: "image-fixed-id", status: "running" });
    assert.match(execution.result.message, /已开始/);
    assert.doesNotMatch(execution.result.message, /生成成功|生成完成/);
});

test("通用生成流程仅在autoRun为true时触发生成", () => {
    const idleExecution = resolveCanvasAgentTool(
        "canvas_create_generation_flow",
        {
            mode: "image",
            prompt: "静物摄影",
            size: "1:1",
            autoRun: false,
        },
        () => "idle-id",
    );
    const runningExecution = resolveCanvasAgentTool(
        "canvas_create_generation_flow",
        {
            mode: "image",
            prompt: "静物摄影",
            size: "1:1",
            autoRun: true,
        },
        () => "running-id",
    );

    assert.ok(idleExecution);
    assert.equal(idleExecution.ops.length, 1);
    assert.deepEqual(idleExecution.result.data, { nodeId: "image-idle-id", status: "idle" });
    assert.ok(runningExecution);
    assert.equal(runningExecution.ops[1]?.type, "run_generation");
    assert.deepEqual(runningExecution.result.data, { nodeId: "image-running-id", status: "running" });
});

test("自动生成操作携带服务端注入的风格快照", () => {
    const snapshot = { id: 7, name: "电影感", generationType: "image", stylePrompt: "电影感提示词" } as const;
    const execution = resolveCanvasAgentTool(
        "canvas_generate_image",
        {
            prompt: "城市夜景",
            size: "16:9",
            generationStyleSnapshots: [snapshot],
        },
        () => "styled-id",
    );

    assert.ok(execution);
    assert.deepEqual(execution.ops[1], {
        type: "run_generation",
        nodeId: "image-styled-id",
        mode: "image",
        prompt: "城市夜景",
        generationStyleSnapshots: [snapshot],
    });
});

test("canvas_run_generation 在图片模式下先更新模型尺寸分辨率再原地触发生成", () => {
    const execution = resolveCanvasAgentTool("canvas_run_generation", {
        nodeId: "image-existing-1",
        mode: "image",
        prompt: "角色苏以晴三视图设定图",
        model: "chan-1::flux",
        size: "3:4",
        quality: "high",
        imageResolution: "2K",
    });

    assert.ok(execution);
    assert.deepEqual(execution.ops, [
        {
            type: "update_node",
            id: "image-existing-1",
            attributes: {
                prompt: "角色苏以晴三视图设定图",
                model: "chan-1::flux",
                size: "3:4",
                quality: "high",
                imageResolution: "2K",
            },
        },
        {
            type: "run_generation",
            nodeId: "image-existing-1",
            mode: "image",
            prompt: "角色苏以晴三视图设定图",
        },
    ]);
});

test("视频生成工具保留服务端强制的视频模型和计费参数", () => {
    const execution = resolveCanvasAgentTool(
        "canvas_generate_video",
        {
            prompt: "海边日落延时摄影",
            model: "video-model",
            size: "16:9",
            seconds: "6",
            vquality: "1080p",
            videoGenerationMode: "reference-to-video",
            watermark: true,
        },
        () => "video-id",
    );

    assert.ok(execution);
    assert.deepEqual(execution.ops[0], {
        type: "add_node",
        id: "video-video-id",
        nodeType: "video",
        title: "视频生成",
        x: undefined,
        y: undefined,
        attributes: {
            prompt: "海边日落延时摄影",
            status: "idle",
            model: "video-model",
            size: "16:9",
            seconds: "6",
            vquality: "1080p",
            videoGenerationMode: "reference-to-video",
            watermark: "true",
        },
    });
});

test("通用生成流程缺少明确模式时拒绝执行", () => {
    const execution = resolveCanvasAgentTool(
        "canvas_create_generation_flow",
        {
            prompt: "没有模式",
            autoRun: true,
        },
        () => "unused",
    );

    assert.equal(execution, null);
});

test("立即生图缺少尺寸时不创建节点也不启动任务", () => {
    const execution = resolveCanvasAgentTool(
        "canvas_create_generation_flow",
        {
            mode: "image",
            prompt: "缺少尺寸",
            autoRun: true,
        },
        () => "unused",
    );

    assert.ok(execution);
    assert.equal(execution.result.ok, false);
    assert.match(execution.result.message, /尺寸不能为空/);
    assert.deepEqual(execution.ops, []);
});

test("已有配置节点可以单独触发生成", () => {
    const execution = resolveCanvasAgentTool("canvas_run_generation", {
        nodeId: "image-existing",
        mode: "image",
        prompt: "重新生成",
    });

    assert.ok(execution);
    assert.deepEqual(execution.ops, [
        {
            type: "run_generation",
            nodeId: "image-existing",
            mode: "image",
            prompt: "重新生成",
        },
    ]);
    assert.deepEqual(execution.result.data, { nodeId: "image-existing", status: "running" });
});

test("设定图生成会把技能流程与用户描述合并到同一个节点", () => {
    const execution = resolveCanvasAgentTool("canvas_run_generation", {
        nodeId: "image-setting-graph",
        mode: "image",
        settingGraphPrompt: "要求生成正面、侧面、背面三视图",
        prompt: "古装角色",
    });

    assert.ok(execution);
    assert.equal(execution.ops[0]?.type, "run_generation");
    assert.equal(execution.ops[0]?.nodeId, "image-setting-graph");
    assert.equal(execution.ops[0]?.prompt, "要求生成正面、侧面、背面三视图\n\n古装角色");
});

test("已有视频节点生成前覆盖服务端固定设置", () => {
    const execution = resolveCanvasAgentTool("canvas_run_generation", {
        nodeId: "video-existing",
        mode: "video",
        prompt: "重新生成视频",
        model: "video-model",
        size: "16:9",
        seconds: "4",
        vquality: "720p",
        videoGenerationMode: "image-to-video",
    });

    assert.ok(execution);
    assert.deepEqual(execution.ops, [
        {
            type: "update_node",
            id: "video-existing",
            attributes: {
                model: "video-model",
                size: "16:9",
                seconds: "4",
                vquality: "720p",
                videoGenerationMode: "image-to-video",
            },
        },
        {
            type: "run_generation",
            nodeId: "video-existing",
            mode: "video",
            prompt: "重新生成视频",
        },
    ]);
});

test("缺少坐标的生成节点放在当前画布视口中心", () => {
    const execution = resolveCanvasAgentTool(
        "canvas_generate_image",
        {
            prompt: "小猫在吃鱼",
            size: "9:16",
        },
        () => "centered",
    );

    assert.ok(execution);
    const positioned = positionCanvasAgentAddNodeOps(execution.ops, { x: 1000, y: 800 });
    const { nodes } = applyCanvasAgentOps({ projectId: "test", title: "画布", nodes: [], connections: [], selectedNodeIds: [], viewport: { x: 0, y: 0, k: 1 } }, positioned);
    const { frame } = nodes[0];
    assert.equal(frame.width / frame.height, 9 / 16);
    assert.equal(frame.position.x + frame.width / 2, 1000);
    assert.equal(frame.position.y + frame.height / 2, 800);
    assert.equal(positioned[1]?.type, "run_generation");
});

test("恢复生成复用失败节点并标记为恢复执行", () => {
    const execution = resolveCanvasAgentTool("canvas_generate_image", {
        prompt: "调整后的提示词",
        size: "1:1",
        quality: "medium",
        recoveryNodeIds: ["image-failed"],
    });

    assert.ok(execution);
    assert.deepEqual(execution.ops, [
        {
            type: "update_node",
            id: "image-failed",
            attributes: { prompt: "调整后的提示词", size: "1:1", quality: "medium" },
        },
        {
            type: "run_generation",
            nodeId: "image-failed",
            prompt: "调整后的提示词",
            recovery: true,
        },
    ]);
    assert.equal(
        execution.ops.some((operation) => operation.type === "add_node"),
        false,
    );
});

test("批量画布操作禁止夹带生成", () => {
    const execution = resolveCanvasAgentTool("canvas_apply_ops", {
        ops: [{ type: "run_generation", nodeId: "image-existing" }],
    });

    assert.ok(execution);
    assert.equal(execution.result.ok, false);
    assert.deepEqual(execution.ops, []);
    assert.match(execution.result.message, /不能执行生成/);
});

test("通用 Agent 不允许直接创建分镜节点", () => {
    const execution = resolveCanvasAgentTool("canvas_create_node", { nodeType: "storyboard" });

    assert.ok(execution);
    assert.equal(execution.result.ok, false);
    assert.deepEqual(execution.ops, []);
    assert.match(execution.result.message, /分镜脚本请通过剧本文本节点创建/);
});

test("图片生成工具携带 referenceNodeIds 时先连线参考节点再触发生成", () => {
    const execution = resolveCanvasAgentTool(
        "canvas_generate_image",
        {
            prompt: "基于品牌 Logo 生成宣传图",
            size: "16:9",
            referenceNodeIds: ["image-logo-1", "image-logo-1", "image-fixed-ref"],
        },
        () => "fixed-ref",
    );

    assert.ok(execution);
    assert.deepEqual(
        execution.ops.map((op) => op.type),
        ["add_node", "connect_nodes", "run_generation"],
    );
    assert.deepEqual(execution.ops[1], {
        type: "connect_nodes",
        sourceNodeId: "image-logo-1",
        targetNodeId: "image-fixed-ref",
    });
    assert.equal(execution.ops[2]?.nodeId, "image-fixed-ref");
});

test("canvas_apply_ops 透传 preserveLayout 并保留 background 节点与精确坐标", () => {
    const execution = resolveCanvasAgentTool("canvas_apply_ops", {
        preserveLayout: true,
        ops: [
            {
                type: "add_node",
                id: "bg-char",
                nodeType: "background",
                title: "人物资产",
                x: 800,
                y: -600,
                width: 800,
                height: 472,
                attributes: {
                    backgroundColor: "color-mix(in srgb, var(--studio-info) 12%, var(--studio-surface-raised))",
                    memberNodeIds: ["img-1"],
                },
            },
            {
                type: "add_node",
                id: "img-1",
                nodeType: "image",
                title: "【角色】苏以晴",
                x: 844,
                y: -512,
                width: 340,
                height: 340,
                attributes: { prompt: "角色设定图", size: "3:4", status: "idle" },
            },
        ],
    });

    assert.ok(execution);
    assert.equal(execution.result.ok, true);
    assert.equal(execution.ops.length, 2);
    assert.equal(execution.ops[0]?.preserveLayout, true);
    assert.equal(execution.ops[1]?.preserveLayout, true);

    const positioned = positionCanvasAgentAddNodeOps(execution.ops, { x: 0, y: 0 });
    assert.equal(positioned.length, 2);
    assert.equal(positioned[0]?.nodeType, "background");

    const initialSnapshot = {
        projectId: "proj-1",
        title: "测试画布",
        nodes: [],
        connections: [],
        selectedNodeIds: [],
        viewport: { x: 0, y: 0, k: 1 },
    };
    const next = applyCanvasAgentOps(initialSnapshot, positioned);
    const board = next.nodes.find((node) => node.id === "bg-char");
    const member = next.nodes.find((node) => node.id === "img-1");

    assert.ok(board && board.kind === "background");
    assert.deepEqual(board.frame.position, { x: 800, y: -600 });
    assert.equal(board.frame.width, 800);
    assert.equal(board.frame.height, 472);
    assert.deepEqual(board.memberNodeIds, ["img-1"]);
    assert.equal(board.backgroundColor, "color-mix(in srgb, var(--studio-info) 12%, var(--studio-surface-raised))");

    assert.ok(member && member.kind === "image");
    assert.deepEqual(member.frame.position, { x: 844, y: -512 });

    const expanded = applyCanvasAgentOps(next, [
        {
            type: "update_node",
            id: "bg-char",
            patch: { position: { x: 800, y: -1004 }, height: 876 },
            attributes: { memberNodeIds: ["img-1", "img-2"] },
        },
    ]);
    const updatedBoard = expanded.nodes.find((node) => node.id === "bg-char");
    assert.ok(updatedBoard && updatedBoard.kind === "background");
    assert.deepEqual(updatedBoard.frame.position, { x: 800, y: -1004 });
    assert.equal(updatedBoard.frame.height, 876);
    assert.deepEqual(updatedBoard.memberNodeIds, ["img-1", "img-2"]);
});
