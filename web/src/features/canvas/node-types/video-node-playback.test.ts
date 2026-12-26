import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activateCanvasAudio, releaseCanvasAudio, stopCanvasAudio } from "../services/canvas-audio-playback";

const nodeSource = readFileSync(new URL("./video-node.tsx", import.meta.url), "utf8");
const pageSource = readFileSync(new URL("../pages/canvas-client-page.tsx", import.meta.url), "utf8");
const overlaySource = readFileSync(new URL("../components/canvas-workspace-overlays.tsx", import.meta.url), "utf8");
const navigationSource = readFileSync(new URL("../components/canvas-navigation-panel.tsx", import.meta.url), "utf8");
const compositionNodeSource = readFileSync(new URL("./video-composition-node.tsx", import.meta.url), "utf8");
const serverRequestSource = readFileSync(new URL("../../../services/api/server-request.ts", import.meta.url), "utf8");

test("视频节点可在画布内播放和截帧，仍保留放大预览", () => {
    assert.ok(nodeSource.includes("video.play()"));
    assert.ok(nodeSource.includes("await onCapture(video)"));
    assert.ok(nodeSource.includes("onPreview={() => actions.onViewVideo(data)}"));
    assert.match(pageSource, /onCaptureVideoFrame: captureVideoFrame/);
    assert.match(overlaySource, /autoPlay controls playsInline/);
    assert.match(overlaySource, /destroyOnHidden/);
});

test("画布导航栏与合成节点不再挂载 video 缩略图，视频节点使用清晰封面且不覆写原始分辨率", () => {
    const nodePreviewBlock = navigationSource.slice(navigationSource.indexOf("function NodePreview("));
    const nodePreviewBody = nodePreviewBlock.slice(0, nodePreviewBlock.indexOf("function NodeKindIcon("));
    assert.ok(!nodePreviewBody.includes("<video"), "导航栏 NodePreview 不能渲染 <video>");
    assert.ok(nodePreviewBody.includes("loadVideoListCover"));
    assert.ok(nodePreviewBody.includes("loadImageListThumbnail"));

    assert.ok(!compositionNodeSource.includes("<video"), "视频合成节点输入行不能渲染 <video>");
    assert.ok(compositionNodeSource.includes("loadVideoListCover"));

    assert.ok(nodeSource.includes("loadVideoCanvasCover"));
    assert.ok(!nodeSource.includes("<CanvasVideoPlayer\n                        key="));
    const coverImgMatch = nodeSource.match(/coverStatus === "ready" && coverUrl && coverSlotReady \? \(([\s\S]*?)\) : \(/);
    assert.ok(coverImgMatch, "应存在封面 <img> 渲染分支");
    assert.ok(!coverImgMatch[1].includes("onDimensions"), "封面 <img> 不能调用 onDimensions 覆写视频原始尺寸");
});

test("只读 /media/* 查询接口不触发存储容量刷新", () => {
    assert.match(serverRequestSource, /export function shouldNotifyStorageCapacityChange/);
    assert.match(serverRequestSource, /getMediaInfo\|getDownloadUrl\|batch\[A-Za-z\]\*Access\|downloadMedia/);
});

test("画布同时只播放一个媒体，释放旧节点不影响新节点", () => {
    const pauses: string[] = [];
    const first = { pause: () => { pauses.push("first"); } } as HTMLMediaElement;
    const second = { pause: () => { pauses.push("second"); } } as HTMLMediaElement;
    activateCanvasAudio(first);
    activateCanvasAudio(second);
    assert.deepEqual(pauses, ["first"]);
    releaseCanvasAudio(first);
    stopCanvasAudio();
    stopCanvasAudio();
    assert.deepEqual(pauses, ["first", "first", "second"]);
});
