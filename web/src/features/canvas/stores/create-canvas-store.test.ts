import assert from "node:assert/strict";
import test from "node:test";

import { createStoryboardNode, createTextNode } from "../constants.ts";
import type { CanvasDocumentPersistence } from "../services/canvas-document-persistence.ts";
import type { CanvasScene } from "../types.ts";
import { createCanvasStore } from "./create-canvas-store.ts";

test("新建画布文档立即写入状态并保存", () => {
    const savedDocumentIds: string[] = [];
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-07-12T00:00:00.000Z",
        persistence: createMemoryPersistence(),
        onDeleteError: () => assert.fail("不应删除失败"),
        saveScheduler: {
            saveNow: async (document) => {
                savedDocumentIds.push(document.identity.id);
            },
            schedule: () => undefined,
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });

    const documentId = store.getState().createDocument("测试画布");

    assert.equal(documentId, "document-1");
    assert.equal(store.getState().documents[0].identity.title, "测试画布");
    assert.deepEqual(savedDocumentIds, ["document-1"]);
});

test("分镜节点及其剧本连线可随画布场景序列化保存", () => {
    const scheduledScenes: CanvasScene[] = [];
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-08-08T00:00:00.000Z",
        persistence: createMemoryPersistence(),
        onDeleteError: () => assert.fail("不应删除失败"),
        saveScheduler: {
            saveNow: async () => undefined,
            schedule: (document) => scheduledScenes.push(document.scene),
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });
    const documentId = store.getState().createDocument("分镜画布");
    const script = createTextNode({ id: "text-1", position: { x: 0, y: 0 }, text: "侦探在雨夜追逐嫌疑人。" });
    const storyboard = createStoryboardNode({ id: "storyboard-1", position: { x: 440, y: 0 } });
    storyboard.content = { instruction: "生成雨夜追逐片段", visualStyle: "国风手绘厚涂", model: "channel-1::story-model" };
    storyboard.storyboard = {
        shots: [{ id: "shot-1", shotNumber: 1, durationSeconds: 5, visualDescription: "雨夜街道", shotSize: "远景", lightingAtmosphere: "霓虹反光", dialogueVoiceover: "别跑", soundEffect: "雨声", cameraMovement: "推进", finalPrompt: "雨夜街道远景，侦探追逐嫌疑人，霓虹反光，镜头推进。", assetIds: ["asset-1"] }],
        assets: [{ id: "asset-1", kind: "character", name: "侦探", description: "黑色风衣" }],
    };
    const scene: CanvasScene = {
        nodes: [script, storyboard],
        connections: [{ id: "connection-1", source: { nodeId: script.id }, target: { nodeId: storyboard.id } }],
        viewport: { offsetX: 0, offsetY: 0, zoom: 1 },
    };

    store.getState().replaceScene(documentId, scene);
    const serializedScene = JSON.parse(JSON.stringify(store.getState().findDocument(documentId)?.scene)) as CanvasScene;
    const restoredStoryboard = serializedScene.nodes.find((node) => node.id === storyboard.id);

    assert.equal(restoredStoryboard?.kind, "storyboard");
    if (!restoredStoryboard || restoredStoryboard.kind !== "storyboard") throw new Error("应恢复分镜节点");
    assert.equal(restoredStoryboard.content.instruction, "生成雨夜追逐片段");
    assert.equal(restoredStoryboard.content.visualStyle, "国风手绘厚涂");
    assert.equal(restoredStoryboard.storyboard.shots[0].finalPrompt, "雨夜街道远景，侦探追逐嫌疑人，霓虹反光，镜头推进。");
    assert.deepEqual(restoredStoryboard.storyboard.shots[0].assetIds, ["asset-1"]);
    assert.equal(restoredStoryboard.storyboard.assets[0].name, "侦探");
    assert.equal(serializedScene.connections[0].target.nodeId, storyboard.id);
    assert.equal(scheduledScenes.length, 1);
});

test("立即替换场景时直接保存，不等待防抖", async () => {
    const savedNodeCounts: number[] = [];
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-11-07T00:00:00.000Z",
        persistence: createMemoryPersistence(),
        onDeleteError: () => assert.fail("不应删除失败"),
        saveScheduler: {
            saveNow: async (document) => {
                savedNodeCounts.push(document.scene.nodes.length);
            },
            schedule: () => assert.fail("立即保存不应进入防抖队列"),
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });
    const documentId = store.getState().createDocument("模板画布");
    const node = createTextNode({ id: "text-1", position: { x: 0, y: 0 }, text: "开场" });

    store.getState().replaceScene(documentId, { nodes: [node], connections: [], viewport: { offsetX: 0, offsetY: 0, zoom: 1 } }, { immediate: true });
    await Promise.resolve();

    assert.deepEqual(savedNodeCounts, [0, 1]);
    assert.equal(store.getState().findDocument(documentId)?.scene.nodes[0]?.id, "text-1");
});

test("并发加载画布文档只请求一次", async () => {
    let loadCount = 0;
    let releaseLoad: (() => void) | undefined;
    const loadGate = new Promise<void>((resolve) => {
        releaseLoad = resolve;
    });
    const persistence = createMemoryPersistence();
    persistence.loadDocuments = async () => {
        loadCount += 1;
        await loadGate;
        return [];
    };
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-07-12T00:00:00.000Z",
        persistence,
        onDeleteError: () => assert.fail("不应删除失败"),
        saveScheduler: {
            saveNow: async () => undefined,
            schedule: () => undefined,
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });

    const firstLoading = store.getState().hydrateDocuments();
    const secondLoading = store.getState().hydrateDocuments();
    assert.equal(loadCount, 1);

    releaseLoad?.();
    await Promise.all([firstLoading, secondLoading]);

    assert.equal(store.getState().hydrated, true);
});

test("删除持久化失败时通过依赖明确上报", async () => {
    const errors: unknown[] = [];
    const persistence = createMemoryPersistence();
    persistence.deleteDocuments = async () => {
        throw new Error("删除失败");
    };
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-07-12T00:00:00.000Z",
        persistence,
        onDeleteError: (_documentIds, error) => errors.push(error),
        saveScheduler: {
            saveNow: async () => undefined,
            schedule: () => undefined,
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });

    store.getState().deleteDocuments(["document-1"]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(errors.length, 1);
});

test("等值场景、会话与偏好更新不会触发无效保存", () => {
    let scheduleCount = 0;
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-12-27T00:00:00.000Z",
        persistence: createMemoryPersistence(),
        onDeleteError: () => assert.fail("不应删除失败"),
        saveScheduler: {
            saveNow: async () => undefined,
            schedule: () => {
                scheduleCount += 1;
            },
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });
    const documentId = store.getState().createDocument("未改动画布");

    store.getState().replaceScene(documentId, { nodes: [], connections: [], viewport: { offsetX: 0, offsetY: 0, zoom: 1 } });
    store.getState().replaceConversation(documentId, { sessions: [], activeSessionId: null });
    store.getState().updatePreferences(documentId, { background: "dots", showImageInformation: false, defaultModels: {} });

    assert.equal(scheduleCount, 0);
});

test("存在版本冲突时暂停自动保存，支持刷新最新与覆盖保存恢复", async () => {
    const savedRevisions: Array<number | undefined> = [];
    let remoteRevision = 3;
    const persistence = createMemoryPersistence();
    persistence.loadDocument = async (documentId) => ({
        identity: {
            id: documentId,
            title: `远端版本-${remoteRevision}`,
            createdAt: "2026-12-27T00:00:00.000Z",
            updatedAt: "2026-12-27T00:01:00.000Z",
            revision: remoteRevision,
        },
        scene: { nodes: [], connections: [], viewport: { offsetX: 0, offsetY: 0, zoom: 1 } },
        conversation: { sessions: [], activeSessionId: null },
        preferences: { background: "dots", showImageInformation: false },
    });
    const store = createCanvasStore({
        createId: () => "document-1",
        createTimestamp: () => "2026-12-27T00:00:00.000Z",
        persistence,
        onDeleteError: () => assert.fail("不应删除失败"),
        saveScheduler: {
            saveNow: async (document) => {
                savedRevisions.push(document.identity.revision);
            },
            schedule: (document) => {
                savedRevisions.push(document.identity.revision);
            },
            cancel: () => undefined,
            flush: async () => undefined,
            isDirty: () => false,
        },
    });
    const documentId = store.getState().createDocument("本地画布");
    savedRevisions.length = 0;

    store.setState({ saveConflicts: { [documentId]: "画布已在其他窗口更新，请刷新后重试" } });
    store.getState().renameDocument(documentId, "本地新标题");
    assert.deepEqual(savedRevisions, []);
    assert.equal(store.getState().findDocument(documentId)?.identity.title, "本地新标题");

    await store.getState().overwriteDocument(documentId);
    assert.deepEqual(savedRevisions, [3]);
    assert.equal(store.getState().saveConflicts[documentId], undefined);
    assert.equal(store.getState().findDocument(documentId)?.identity.title, "本地新标题");

    remoteRevision = 5;
    store.setState({ saveConflicts: { [documentId]: "画布已在其他窗口更新，请刷新后重试" } });
    const refreshed = await store.getState().refreshDocument(documentId);
    assert.equal(refreshed.identity.revision, 5);
    assert.equal(store.getState().findDocument(documentId)?.identity.title, "远端版本-5");
    assert.equal(store.getState().saveConflicts[documentId], undefined);
});

function createMemoryPersistence(): CanvasDocumentPersistence {
    return {
        loadDocuments: async () => [],
        loadDocument: async (documentId) => ({
            identity: {
                id: documentId,
                title: "测试画布",
                createdAt: "2026-07-12T00:00:00.000Z",
                updatedAt: "2026-07-12T00:00:00.000Z",
                revision: 1,
            },
            scene: { nodes: [], connections: [], viewport: { offsetX: 0, offsetY: 0, zoom: 1 } },
            conversation: { sessions: [], activeSessionId: null },
            preferences: { background: "dots", showImageInformation: false },
        }),
        saveDocument: async () => undefined,
        deleteDocuments: async () => undefined,
    };
}
