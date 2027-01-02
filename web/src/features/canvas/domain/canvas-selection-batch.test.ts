import assert from "node:assert/strict";
import test from "node:test";

import {
    createAssetCardNode,
    createAudioNode,
    createBackgroundNode,
    createDirectorDeskNode,
    createImageNode,
    createScriptNode,
    createStoryboardNode,
    createTextNode,
    createVideoCompositionNode,
    createVideoNode,
} from "../constants.ts";
import type { CanvasImageNode, CanvasNode } from "../types.ts";
import {
    analyzeCanvasSelection,
    buildBatchDownloadArchiveName,
    collectBatchMissingReferences,
    computeSelectionFrameTopPadding,
    computeSelectionGroupConnectAnchors,
    computeSelectionToolbarPosition,
    dedupeBatchDownloadFileName,
    estimateBatchDownloadBytes,
    expandBackgroundMembers,
    expandSelectionFrameBounds,
    formatBatchDownloadSize,
    indexUploadedAudioReferences,
    inferCanvasNodeDownloadExtension,
    isBatchVideoPromptSatisfied,
    resolveBatchDownloadableNodes,
    resolveBatchExecutableNodes,
    resolveUploadedAudioReference,
    sanitizeBatchDownloadStem,
} from "./canvas-selection-batch.ts";

function makeImage(
    id: string,
    overrides?: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        title?: string;
        source?: string;
        phase?: CanvasImageNode["execution"]["phase"];
        isRoot?: boolean;
        childIds?: string[];
        bytes?: number;
        mimeType?: string;
        settingGraph?: CanvasImageNode["generation"]["settingGraph"];
    },
): CanvasImageNode {
    const base = createImageNode({
        id,
        title: overrides?.title ?? id,
        position: { x: overrides?.x ?? 0, y: overrides?.y ?? 0 },
    });
    return {
        ...base,
        frame: {
            ...base.frame,
            width: overrides?.width ?? 200,
            height: overrides?.height ?? 150,
        },
        execution: { ...base.execution, phase: overrides?.phase ?? "idle" },
        content: {
            ...base.content,
            source: overrides?.source ?? "",
            bytes: overrides?.bytes,
            mimeType: overrides?.mimeType,
        },
        generation: {
            ...base.generation,
            settingGraph: overrides?.settingGraph,
        },
        grouping: {
            ...base.grouping,
            isRoot: Boolean(overrides?.isRoot),
            childIds: overrides?.childIds ?? [],
        },
    };
}

test("analyzeCanvasSelection 过滤隐藏批次子节点并正确判定 canAddToBackground 与 canArrange", () => {
    const root = makeImage("root", { isRoot: true, childIds: ["child-1"] });
    const child = makeImage("child-1", { source: "https://example.com/1.png" });
    const bg = createBackgroundNode({ id: "bg-1", position: { x: 0, y: 0 }, memberNodeIds: [] });
    const bg2 = createBackgroundNode({ id: "bg-2", position: { x: 400, y: 0 }, memberNodeIds: [] });

    const summary = analyzeCanvasSelection({
        selectedNodeIds: ["root", "child-1"],
        allNodes: [root, child, bg, bg2],
        hiddenBatchNodeIds: new Set(["child-1"]),
    });

    assert.deepEqual(summary.visibleSelectedNodeIds, ["root"]);
    assert.equal(summary.canArrange, false);
    assert.equal(summary.canAddToBackground, true);

    const onlyBackgrounds = analyzeCanvasSelection({
        selectedNodeIds: ["bg-1", "bg-2"],
        allNodes: [root, child, bg, bg2],
    });
    assert.equal(onlyBackgrounds.canAddToBackground, false);
    assert.equal(onlyBackgrounds.canArrange, true);
});

test("expandBackgroundMembers 支持多层嵌套背景板并防环去重且排除隐藏入口", () => {
    const img1 = makeImage("img-1");
    const hidden = makeImage("hidden-child");
    const bgInner = createBackgroundNode({ id: "bg-inner", position: { x: 0, y: 0 }, memberNodeIds: ["bg-outer", "img-1"] });
    const bgOuter = createBackgroundNode({ id: "bg-outer", position: { x: 0, y: 0 }, memberNodeIds: ["bg-inner", "img-1", "missing"] });
    const allNodes: CanvasNode[] = [img1, hidden, bgInner, bgOuter];

    const expanded = expandBackgroundMembers([bgOuter, hidden], allNodes, new Set(["hidden-child"]));
    assert.deepEqual(
        expanded.map((node) => node.id),
        ["bg-outer", "bg-inner", "img-1"],
    );
});

test("resolveBatchExecutableNodes 排除批次根、设定图、已有产物、运行中、上传中与 busy 节点并保留 failed 无产物节点", () => {
    const idleImg = makeImage("img-idle");
    const failedImg = makeImage("img-failed", { phase: "failed" });
    const doneImg = makeImage("img-done", { source: "https://example.com/done.png" });
    const runningImg = makeImage("img-running", { phase: "running" });
    const uploadingImg = makeImage("img-uploading");
    const busyImg = makeImage("img-busy");
    const rootImg = makeImage("img-root", { isRoot: true, childIds: ["child"] });
    const settingImg = makeImage("img-setting", {
        settingGraph: { id: 1, name: "角色设定", targetType: "canvasSettingGraph", systemPrompt: "test" },
    });
    const video = createVideoNode({ id: "vid-1", position: { x: 0, y: 0 } });
    const audio = createAudioNode({ id: "aud-1", position: { x: 0, y: 0 } });
    const bg = createBackgroundNode({ id: "bg-1", position: { x: 0, y: 0 }, memberNodeIds: ["img-idle", "img-failed", "vid-1", "aud-1"] });
    const text = createTextNode({ id: "txt-1", position: { x: 0, y: 0 }, text: "hello" });

    const executable = resolveBatchExecutableNodes(
        [bg, doneImg, runningImg, uploadingImg, busyImg, rootImg, settingImg, text],
        [idleImg, failedImg, doneImg, runningImg, uploadingImg, busyImg, rootImg, settingImg, video, audio, bg, text],
        {
            uploadingNodeIds: new Set(["img-uploading"]),
            isNodeBusy: (id) => id === "img-busy",
        },
    );

    assert.deepEqual(
        executable.map((node) => node.id),
        ["img-idle", "img-failed", "vid-1", "aud-1"],
    );
});

test("resolveBatchDownloadableNodes 展开折叠与展开的图片批次根子图且不重复打包封面", () => {
    const child1 = makeImage("c1", { source: "https://example.com/c1.png" });
    const child2 = makeImage("c2", { source: "https://example.com/c2.png" });
    const childEmpty = makeImage("c3", { source: "" });
    const collapsedRoot = makeImage("root-collapsed", {
        isRoot: true,
        childIds: ["c1", "c2", "c3"],
        source: "https://example.com/cover.png",
    });
    const emptyRootWithCover = makeImage("root-cover-only", {
        isRoot: true,
        childIds: ["c3"],
        source: "https://example.com/cover-only.png",
    });
    const textWithContent = createTextNode({ id: "t1", position: { x: 0, y: 0 }, text: "你好" });
    const emptyText = createTextNode({ id: "t-empty", position: { x: 0, y: 0 }, text: "   " });
    const script = createScriptNode({ id: "s1", position: { x: 0, y: 0 }, content: { markdown: "# 剧本" } });
    const emptyScript = createScriptNode({ id: "s-empty", position: { x: 0, y: 0 }, content: { markdown: " " } });
    const assetCard = createAssetCardNode({ id: "ac1", position: { x: 0, y: 0 } });
    const storyboard = createStoryboardNode({ id: "sb1", position: { x: 0, y: 0 } });
    const composition = createVideoCompositionNode({ id: "vc1", position: { x: 0, y: 0 } });
    const directorDesk = createDirectorDeskNode({ id: "dd1", position: { x: 0, y: 0 } });
    const bg = createBackgroundNode({ id: "bg1", position: { x: 0, y: 0 }, memberNodeIds: ["root-collapsed"] });

    const allNodes: CanvasNode[] = [
        child1,
        child2,
        childEmpty,
        collapsedRoot,
        emptyRootWithCover,
        textWithContent,
        emptyText,
        script,
        emptyScript,
        assetCard,
        storyboard,
        composition,
        directorDesk,
        bg,
    ];

    const downloadable = resolveBatchDownloadableNodes(
        [bg, child1, emptyRootWithCover, textWithContent, emptyText, script, emptyScript, assetCard, storyboard, composition, directorDesk],
        allNodes,
    );

    assert.deepEqual(
        downloadable.map((node) => node.id),
        ["c1", "root-cover-only", "t1", "s1", "c2"],
    );
});

test("computeSelectionFrameTopPadding、expandSelectionFrameBounds 与 computeSelectionGroupConnectAnchors", () => {
    const bounds = { left: 200, top: 300, width: 400, height: 200 };
    assert.equal(computeSelectionFrameTopPadding(16), 72);
    assert.equal(computeSelectionFrameTopPadding(36), 100);
    assert.deepEqual(expandSelectionFrameBounds(bounds, 16), {
        left: 160,
        top: 228,
        width: 480,
        height: 312,
    });
    assert.deepEqual(computeSelectionGroupConnectAnchors(bounds, { x: 0, y: 0, k: 1 }, 16), {
        leftX: 142,
        rightX: 658,
        centerY: 384,
    });
    assert.deepEqual(computeSelectionGroupConnectAnchors(bounds, { x: 50, y: 100, k: 0.5 }, 16), {
        leftX: 112,
        rightX: 388,
        centerY: 292,
    });
});

test("computeSelectionToolbarPosition 覆盖外扩选区框居中上方、缩放平移、离屏隐藏、边缘夹紧与极小容器", () => {
    const bounds = { left: 200, top: 300, width: 400, height: 200 };

    const normal = computeSelectionToolbarPosition({
        worldBounds: bounds,
        viewport: { x: 0, y: 0, k: 1 },
        containerWidth: 1280,
        containerHeight: 720,
        toolbarWidth: 360,
        toolbarHeight: 40,
        nodeTitleFontSize: 16,
    });
    assert.equal(normal.visible, true);
    assert.equal(normal.left, 220);
    // 外扩顶边 = 300 - 72 = 228 -> 228 - 14 - 40 = 174
    assert.equal(normal.top, 174);

    const farLod = computeSelectionToolbarPosition({
        worldBounds: { left: 1000, top: 1000, width: 400, height: 200 },
        viewport: { x: 100, y: 100, k: 0.2 },
        containerWidth: 1280,
        containerHeight: 720,
        toolbarWidth: 360,
        toolbarHeight: 40,
        nodeTitleFontSize: 16,
    });
    assert.equal(farLod.visible, true);
    // frameTop = 100 + (1000 - 72) * 0.2 = 285.6 -> 285.6 - 14 - 40 = 231.6 -> 232
    assert.equal(farLod.top, 232);

    const largeTitle = computeSelectionToolbarPosition({
        worldBounds: bounds,
        viewport: { x: 0, y: 0, k: 1 },
        containerWidth: 1280,
        containerHeight: 720,
        toolbarWidth: 360,
        toolbarHeight: 40,
        nodeTitleFontSize: 36,
    });
    // 外扩顶边 = 300 - 100 = 200 -> 200 - 14 - 40 = 146
    assert.equal(largeTitle.top, 146);

    const offscreen = computeSelectionToolbarPosition({
        worldBounds: { left: -2000, top: -2000, width: 100, height: 100 },
        viewport: { x: 0, y: 0, k: 1 },
        containerWidth: 1280,
        containerHeight: 720,
        toolbarWidth: 360,
        toolbarHeight: 40,
    });
    assert.deepEqual(offscreen, { visible: false, left: 0, top: 0 });

    const clampedWithNav = computeSelectionToolbarPosition({
        worldBounds: { left: 10, top: 10, width: 100, height: 100 },
        viewport: { x: 0, y: 0, k: 1 },
        containerWidth: 1280,
        containerHeight: 720,
        toolbarWidth: 360,
        toolbarHeight: 40,
        navigationRight: 260,
    });
    assert.equal(clampedWithNav.left, 272);
    assert.equal(clampedWithNav.top, 64);

    const tinyContainer = computeSelectionToolbarPosition({
        worldBounds: { left: 0, top: 0, width: 100, height: 100 },
        viewport: { x: 0, y: 0, k: 1 },
        containerWidth: 180,
        containerHeight: 80,
        toolbarWidth: 360,
        toolbarHeight: 40,
        navigationRight: 260,
    });
    assert.equal(tinyContainer.visible, true);
    assert.equal(Number.isFinite(tinyContainer.left), true);
    assert.equal(Number.isFinite(tinyContainer.top), true);
    assert.equal(tinyContainer.left, 12);
    assert.equal(tinyContainer.top, 64);

    const zeroContainer = computeSelectionToolbarPosition({
        worldBounds: bounds,
        viewport: { x: 0, y: 0, k: 1 },
        containerWidth: 0,
        containerHeight: 0,
        toolbarWidth: 360,
        toolbarHeight: 40,
    });
    assert.deepEqual(zeroContainer, { visible: false, left: 0, top: 0 });
});

test("命名清洗、emoji 代理对安全截断、大小写不敏感去重、归档名与大小格式化", () => {
    assert.equal(sanitizeBatchDownloadStem("  A/B\\C:D*?\"<>|\u0007  .. ", "默认"), "A_B_C_D_");
    const emojiTitle = `${"a".repeat(63)}😀b`;
    assert.equal(sanitizeBatchDownloadStem(emojiTitle, "默认", 64), `${"a".repeat(63)}😀`);
    assert.equal(sanitizeBatchDownloadStem("...", "回退"), "回退");

    const used = new Set<string>();
    assert.equal(dedupeBatchDownloadFileName("Hero.png", used), "Hero.png");
    assert.equal(dedupeBatchDownloadFileName("hero.PNG", used), "hero-2.PNG");
    assert.equal(dedupeBatchDownloadFileName("HERO.png", used), "HERO-3.png");

    const archive = buildBatchDownloadArchiveName("我的/画布", "未命名", "批量下载", new Date(2027, 0, 2, 7, 8, 9));
    assert.equal(archive, "我的_画布-批量下载-20270102-070809.zip");
    assert.equal(formatBatchDownloadSize(215.4 * 1024 * 1024), "215.4 MB");
});

test("inferCanvasNodeDownloadExtension 与 estimateBatchDownloadBytes", () => {
    const text = createTextNode({ id: "t1", position: { x: 0, y: 0 }, text: "你好" });
    const script = createScriptNode({ id: "s1", position: { x: 0, y: 0 }, content: { markdown: "abc" } });
    const image = makeImage("i1", { source: "https://example.com/pic.jpg", mimeType: "image/jpeg", bytes: 100 });
    const video = createVideoNode({ id: "v1", position: { x: 0, y: 0 } });
    const audio = createAudioNode({ id: "a1", position: { x: 0, y: 0 } });

    assert.equal(inferCanvasNodeDownloadExtension(text), "txt");
    assert.equal(inferCanvasNodeDownloadExtension(script), "md");
    assert.equal(inferCanvasNodeDownloadExtension(image, "image/png"), "png");
    assert.equal(inferCanvasNodeDownloadExtension(video), "mp4");
    assert.equal(inferCanvasNodeDownloadExtension(audio, "audio/mpeg", true), "wav");
    assert.equal(inferCanvasNodeDownloadExtension(audio, "audio/mpeg", false), "mp3");

    // "你好" UTF-8 = 6 bytes, "abc" = 3 bytes, image = 100 bytes
    assert.equal(estimateBatchDownloadBytes([text, script, image]), 109);
});

test("collectBatchMissingReferences 对参考图与参考音频去重并保留不同裁剪区间", () => {
    const img1 = { id: "img-a", name: "a.png", type: "image/png", dataUrl: "data:image/png;base64,a", storageKey: "image:a" };
    const img1Dup = { id: "img-a-dup", name: "a.png", type: "image/png", dataUrl: "data:image/png;base64,a", storageKey: "image:a" };
    const imgUploaded = {
        id: "img-ok",
        name: "ok.png",
        type: "image/png",
        dataUrl: "https://cdn.example.com/ok.png",
        objectStorage: {
            url: "https://cdn.example.com/ok.png",
            key: "ok",
            mimeType: "image/png",
            bytes: 1,
            bucket: "b",
            region: "ap-guangzhou",
            provider: "aliyunOss" as const,
            uploadedAt: "2027-01-02T00:00:00Z",
        },
    };
    const audioFull = { id: "aud-1", name: "voice.mp3", type: "audio/mpeg", url: "https://example.com/v.mp3", storageKey: "audio:1" };
    const audioFullDup = { id: "aud-1-dup", name: "voice.mp3", type: "audio/mpeg", url: "https://example.com/v.mp3", storageKey: "audio:1" };
    const audioTrim1 = { id: "aud-t1", name: "voice.mp3", type: "audio/mpeg", url: "https://example.com/v.mp3", storageKey: "audio:1", trimStartMs: 0, trimEndMs: 2000 };
    const audioTrim2 = { id: "aud-t2", name: "voice.mp3", type: "audio/mpeg", url: "https://example.com/v.mp3", storageKey: "audio:1", trimStartMs: 1000, trimEndMs: 3000 };

    const result = collectBatchMissingReferences([
        { referenceImages: [img1, imgUploaded], referenceAudios: [audioFull, audioTrim1] },
        { referenceImages: [img1Dup], referenceAudios: [audioFullDup, audioTrim2] },
    ]);

    assert.equal(result.missingImages.length, 1);
    assert.equal(result.missingImages[0].id, "img-a");
    assert.deepEqual(
        result.missingAudios.map((audio) => audio.id),
        ["aud-1", "aud-t1", "aud-t2"],
    );
});

test("indexUploadedAudioReferences 与 resolveUploadedAudioReference 在候选键形态不一致时仍准确回填且隔离不同裁剪区间", () => {
    const nodeAFull = {
        id: "aud-a",
        name: "voice.mp3",
        type: "audio/mpeg",
        storageKey: "audio:shared",
        url: "https://example.com/shared.mp3",
    };
    const nodeBFullUrlOnly = {
        id: "aud-b",
        name: "voice.mp3",
        type: "audio/mpeg",
        url: "https://example.com/shared.mp3",
    };
    const nodeCTrimmed = {
        id: "aud-c",
        name: "voice.mp3",
        type: "audio/mpeg",
        url: "https://example.com/shared.mp3",
        trimStartMs: 500,
        trimEndMs: 2500,
    };
    const nodeDTrimmedFullKey = {
        id: "aud-d",
        name: "voice.mp3",
        type: "audio/mpeg",
        storageKey: "audio:shared",
        url: "https://example.com/shared.mp3",
        trimStartMs: 500,
        trimEndMs: 2500,
    };

    const { missingAudios } = collectBatchMissingReferences([
        { referenceAudios: [nodeAFull, nodeDTrimmedFullKey] },
        { referenceAudios: [nodeBFullUrlOnly, nodeCTrimmed] },
    ]);
    assert.deepEqual(
        missingAudios.map((item) => item.id),
        ["aud-a", "aud-d"],
    );

    const uploadedFull = { ...nodeAFull, url: "https://cdn.example.com/full.mp3" };
    const uploadedTrimmed = { ...nodeDTrimmedFullKey, url: "https://cdn.example.com/trim.wav", trimStartMs: undefined, trimEndMs: undefined };
    const uploadedByKey = indexUploadedAudioReferences(missingAudios, [uploadedFull, uploadedTrimmed]);

    // nodeB 仅有 url（无 storageKey），必须命中 nodeA 上传结果。
    assert.equal(resolveUploadedAudioReference(nodeBFullUrlOnly, uploadedByKey).url, "https://cdn.example.com/full.mp3");
    // nodeC 裁剪区间 500-2500 必须命中 nodeD 上传结果，不会误命中 full 版本。
    assert.equal(resolveUploadedAudioReference(nodeCTrimmed, uploadedByKey).url, "https://cdn.example.com/trim.wav");
});

test("isBatchVideoPromptSatisfied 仅对单视频操作允许空提示词，其余视频模式必须提供非空提示词", () => {
    const promptRequiredModes = [
        "text-to-video",
        "image-to-video",
        "first-last-frame-to-video",
        "reference-to-video",
    ] as const;
    for (const mode of promptRequiredModes) {
        assert.equal(isBatchVideoPromptSatisfied("", mode), false, `${mode} 空提示词应拦截`);
        assert.equal(isBatchVideoPromptSatisfied("   ", mode), false, `${mode} 纯空白提示词应拦截`);
        assert.equal(isBatchVideoPromptSatisfied("镜头推进", mode), true, `${mode} 非空提示词应放行`);
    }
    assert.equal(isBatchVideoPromptSatisfied("", undefined), false);
    assert.equal(isBatchVideoPromptSatisfied("", null), false);

    assert.equal(isBatchVideoPromptSatisfied("", "video-upscale"), true);
    assert.equal(isBatchVideoPromptSatisfied("   ", "deep-motion-capture"), true);
    assert.equal(isBatchVideoPromptSatisfied("保持原动作", "deep-motion-capture"), true);
});
