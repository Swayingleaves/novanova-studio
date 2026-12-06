import assert from "node:assert/strict";
import test from "node:test";

import { createAssetCardNode, createTextNode } from "../../canvas/constants.ts";
import { createCanvasDocument } from "../../canvas/domain/canvas-document.ts";
import { findAssetCanvasReferences, formatAssetCanvasReferenceNames } from "./asset-canvas-references.ts";

test("统计所有画布中引用指定设定卡的画布和节点数量", () => {
    const docA = createCanvasDocument({ id: "doc-a", title: "第一场戏", now: "2026-12-05T00:00:00Z" });
    docA.scene.nodes = [
        createAssetCardNode({ id: "n1", title: "林默", position: { x: 0, y: 0 }, assetCard: { assetId: "asset-linmo", library: "character", tags: [] } }),
        createAssetCardNode({ id: "n2", title: "林默副本", position: { x: 400, y: 0 }, assetCard: { assetId: "asset-linmo", library: "character", tags: [] } }),
        createTextNode({ id: "t1", position: { x: 800, y: 0 }, text: "备注" }),
    ];

    const docB = createCanvasDocument({ id: "doc-b", title: "第二场戏", now: "2026-12-05T00:00:00Z" });
    docB.scene.nodes = [
        createAssetCardNode({ id: "n3", title: "古剑", position: { x: 0, y: 0 }, assetCard: { assetId: "asset-sword", library: "item", tags: [] } }),
    ];

    const docC = createCanvasDocument({ id: "doc-c", title: "第三场戏", now: "2026-12-05T00:00:00Z" });
    docC.scene.nodes = [
        createAssetCardNode({ id: "n4", title: "林默", position: { x: 0, y: 0 }, assetCard: { assetId: "asset-linmo", library: "character", tags: [] } }),
    ];

    const summary = findAssetCanvasReferences([docA, docB, docC], "asset-linmo");
    assert.deepEqual(summary, {
        canvases: [
            { id: "doc-a", title: "第一场戏", cardCount: 2 },
            { id: "doc-c", title: "第三场戏", cardCount: 1 },
        ],
        totalCardCount: 3,
    });
    assert.equal(formatAssetCanvasReferenceNames(summary), "「第一场戏」、「第三场戏」");
});

test("未被画布引用或超过三个画布时格式化正确", () => {
    const empty = findAssetCanvasReferences([], "asset-none");
    assert.deepEqual(empty, { canvases: [], totalCardCount: 0 });
    assert.equal(formatAssetCanvasReferenceNames(empty), "");

    const docs = ["A", "B", "C", "D"].map((label, index) => {
        const doc = createCanvasDocument({ id: `doc-${index}`, title: `画布${label}`, now: "2026-12-05T00:00:00Z" });
        doc.scene.nodes = [
            createAssetCardNode({ id: `card-${index}`, title: "场景", position: { x: 0, y: 0 }, assetCard: { assetId: "asset-scene", library: "scene", tags: [] } }),
        ];
        return doc;
    });

    const summary = findAssetCanvasReferences(docs, "asset-scene");
    assert.equal(summary.canvases.length, 4);
    assert.equal(summary.totalCardCount, 4);
    assert.equal(formatAssetCanvasReferenceNames(summary, 3), "「画布A」、「画布B」、「画布C」 等 4 个画布");
});
