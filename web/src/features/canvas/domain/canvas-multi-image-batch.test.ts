import assert from "node:assert/strict";
import test from "node:test";

import { createImageNode } from "../constants.ts";
import { isImageNode } from "./canvas-node.ts";
import { appendExtraImagesToBatch, expandSingleNodeIntoImageBatch } from "./canvas-page-node.ts";

test("expandSingleNodeIntoImageBatch 将 4 张结果展开为 2 列批次并同步根节点状态", () => {
    const root = createImageNode({ id: "root-1", title: "生成图片", position: { x: 100, y: 100 } });
    const images = Array.from({ length: 4 }, (_, index) => ({
        attributes: {
            content: `https://example.com/img-${index + 1}.png`,
            status: "success" as const,
            naturalWidth: 1024,
            naturalHeight: 1024,
        },
        width: 320,
        height: 320,
    }));
    const childIds = ["c1", "c2", "c3", "c4"];

    const result = expandSingleNodeIntoImageBatch([root], {
        rootId: "root-1",
        rootSize: { width: 480, height: 330 },
        childIds,
        title: "图片生成",
        prompt: "sunset beach",
        generationAttributes: { model: "ev::mj-v8.2", size: "1:1" },
        batchUsesReferenceImages: false,
        images,
    });

    assert.deepEqual(result.childIds, childIds);
    assert.equal(result.nodes.length, 5);
    const updatedRoot = result.nodes.find((node) => node.id === "root-1");
    assert.ok(updatedRoot && isImageNode(updatedRoot));
    assert.equal(updatedRoot.grouping.isRoot, true);
    assert.deepEqual(updatedRoot.grouping.childIds, childIds);
    assert.equal(updatedRoot.grouping.expanded, true);
    assert.equal(updatedRoot.execution.phase, "succeeded");
    assert.equal(updatedRoot.execution.progress, 100);
    assert.equal(updatedRoot.frame.width, 480);
    assert.equal(updatedRoot.frame.height, 330);

    const children = childIds.map((id) => result.nodes.find((node) => node.id === id)!);
    // 4 张按 2 列排布：第 1/2 张同一行，第 3/4 张第二行
    assert.equal(children[0].frame.position.y, children[1].frame.position.y);
    assert.equal(children[2].frame.position.y, children[3].frame.position.y);
    assert.ok(children[2].frame.position.y > children[0].frame.position.y);
    assert.equal(children[0].title, "1/4");
    assert.equal(children[3].title, "4/4");
});

test("expandSingleNodeIntoImageBatch 超过 4 张结果时按 4 列排布", () => {
    const root = createImageNode({ id: "root-24", title: "草图", position: { x: 0, y: 0 } });
    const count = 8;
    const images = Array.from({ length: count }, (_, index) => ({
        attributes: {
            content: `https://example.com/draft-${index + 1}.png`,
            status: "success" as const,
            naturalWidth: 512,
            naturalHeight: 512,
        },
        width: 240,
        height: 240,
    }));
    const childIds = Array.from({ length: count }, (_, index) => `d-${index + 1}`);

    const result = expandSingleNodeIntoImageBatch([root], {
        rootId: "root-24",
        rootSize: { width: 480, height: 330 },
        childIds,
        prompt: "draft sketch",
        generationAttributes: { model: "ev::mj-v8.2", size: "1:1" },
        batchUsesReferenceImages: false,
        images,
    });

    assert.equal(result.nodes.length, 9);
    const firstRow = childIds.slice(0, 4).map((id) => result.nodes.find((node) => node.id === id)!);
    const secondRow = childIds.slice(4, 8).map((id) => result.nodes.find((node) => node.id === id)!);
    assert.ok(firstRow.every((node) => node.frame.position.y === firstRow[0].frame.position.y));
    assert.ok(secondRow.every((node) => node.frame.position.y === secondRow[0].frame.position.y));
    assert.ok(secondRow[0].frame.position.y > firstRow[0].frame.position.y);
});

test("appendExtraImagesToBatch 在已有批次后追加子节点并同步状态", () => {
    const root = createImageNode({ id: "batch-root", title: "批次", position: { x: 0, y: 0 } });
    root.grouping = { isRoot: true, childIds: ["slot-1"], usesReferenceImages: false, expanded: true };
    const slot1 = createImageNode({ id: "slot-1", title: "1/1", position: { x: 660, y: 0 } });
    slot1.grouping = { isRoot: false, rootId: "batch-root", childIds: [], usesReferenceImages: false, expanded: false };
    slot1.execution = { phase: "succeeded" };

    const extra = appendExtraImagesToBatch([root, slot1], {
        rootId: "batch-root",
        extraChildIds: ["extra-1", "extra-2"],
        prompt: "extra images",
        generationAttributes: { model: "ev::mj-v7", size: "1:1" },
        images: [
            { attributes: { content: "https://example.com/e1.png", status: "success" }, width: 320, height: 320 },
            { attributes: { content: "https://example.com/e2.png", status: "success" }, width: 320, height: 320 },
        ],
    });

    assert.deepEqual(extra.addedChildIds, ["extra-1", "extra-2"]);
    assert.equal(extra.nodes.length, 4);
    const updatedRoot = extra.nodes.find((node) => node.id === "batch-root");
    assert.ok(updatedRoot && isImageNode(updatedRoot));
    assert.deepEqual(updatedRoot.grouping.childIds, ["slot-1", "extra-1", "extra-2"]);
    assert.equal(updatedRoot.execution.phase, "succeeded");
    assert.equal(extra.nodes.find((node) => node.id === "slot-1")?.title, "1/3");
    assert.equal(extra.nodes.find((node) => node.id === "extra-1")?.title, "2/3");
    assert.equal(extra.nodes.find((node) => node.id === "extra-2")?.title, "3/3");
});
