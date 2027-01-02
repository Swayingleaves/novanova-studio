import assert from "node:assert/strict";
import test from "node:test";

import { applyCompletedAudioTaskToCanvas } from "./canvas-audio-result.ts";
import { createAudioNode } from "../constants.ts";
import { isAudioNode, isVideoNode } from "./canvas-node.ts";
import type { ServerAiTask } from "@/services/api/server-ai-task";

function makeTask(id: string, resultData: Record<string, unknown>): ServerAiTask {
    return {
        id,
        taskType: "audio",
        model: "evolink-1::seed-audio-1.5",
        status: "success",
        progress: 100,
        resultData,
        completedAt: "2027-01-02T12:00:00Z",
        createdAt: "2027-01-02T11:59:00Z",
    } as ServerAiTask;
}

function rectsOverlap(
    a: { position: { x: number; y: number }; width: number; height: number },
    b: { position: { x: number; y: number }; width: number; height: number },
): boolean {
    return !(
        a.position.x + a.width <= b.position.x
        || b.position.x + b.width <= a.position.x
        || a.position.y + a.height <= b.position.y
        || b.position.y + b.height <= a.position.y
    );
}

test("单轨音频结果原地回填并挂载字幕，不额外派生节点", () => {
    const source = createAudioNode({ id: "audio-src", title: "主配音", position: { x: 100, y: 100 } });
    const task = makeTask("task-single", {
        item: {
            url: "https://cdn.example.com/main.mp3",
            storageKey: "media:main",
            mimeType: "audio/mpeg",
            durationMs: 6500,
            subtitles: [{ format: "srt", url: "https://cdn.example.com/main.srt", storageKey: "sub:main-srt" }],
        },
    });
    const res = applyCompletedAudioTaskToCanvas([source], [], source.id, task);
    assert.equal(res.applied, true);
    assert.equal(res.nodes.length, 1);
    assert.equal(res.connections.length, 0);
    const updated = res.nodes[0];
    assert.ok(isAudioNode(updated));
    assert.equal(updated.content.source, "https://cdn.example.com/main.mp3");
    assert.equal(updated.content.appliedResultTaskId, "task-single");
    assert.equal(updated.content.subtitles?.length, 1);
});

test("3 轨分轨自动派生独立音频节点并连线，且位置互不重叠", () => {
    const source = createAudioNode({ id: "audio-sep", title: "音轨分离", position: { x: 0, y: 0 } });
    const task = makeTask("task-sep", {
        items: [
            { url: "https://cdn.example.com/vocal.mp3", trackType: "speaker", description: "主讲人旁白", mimeType: "audio/mpeg", durationMs: 8000 },
            { url: "https://cdn.example.com/bgm.mp3", trackType: "bgm", description: "舒缓钢琴背景音乐并且贯穿全程直到片尾渐弱结束的极长描述测试", mimeType: "audio/mpeg", durationMs: 8000 },
            { url: "https://cdn.example.com/sfx.mp3", trackType: "sfx", description: "音效", mimeType: "audio/mpeg", durationMs: 8000 },
        ],
    });
    const res = applyCompletedAudioTaskToCanvas([source], [], source.id, task);
    assert.equal(res.applied, true);
    assert.equal(res.nodes.length, 3);
    assert.equal(res.connections.length, 2);
    assert.deepEqual(res.derivedAudioNodeIds, ["audio-derived-task-sep-track-1", "audio-derived-task-sep-track-2"]);
    const mainTrack = res.nodes.find((n) => n.id === source.id);
    assert.ok(mainTrack && isAudioNode(mainTrack));
    assert.equal(mainTrack.content.trackType, "speaker");
    assert.equal(mainTrack.content.trackDescription, "主讲人旁白");
    const bgmTrack = res.nodes.find((n) => n.id === "audio-derived-task-sep-track-1");
    assert.ok(bgmTrack && isAudioNode(bgmTrack));
    assert.equal(bgmTrack.title, "音轨分离 · 配乐（舒缓钢琴背景音乐并且贯穿全程直到片尾渐弱结束的极…）");
    const sfxTrack = res.nodes.find((n) => n.id === "audio-derived-task-sep-track-2");
    assert.ok(sfxTrack && isAudioNode(sfxTrack));
    assert.equal(sfxTrack.title, "音轨分离 · 音效");
    for (let i = 0; i < res.nodes.length; i += 1) {
        for (let j = i + 1; j < res.nodes.length; j += 1) {
            assert.equal(rectsOverlap(res.nodes[i].frame, res.nodes[j].frame), false, "派生节点矩形不得重叠");
        }
    }
});

test("return_video=true 自动派生伴生视频节点并附着双语字幕", () => {
    const source = createAudioNode({ id: "audio-dub", title: "视频译配", position: { x: 50, y: 80 } });
    const task = makeTask("task-dub", {
        item: {
            url: "https://cdn.example.com/dub.mp3",
            mimeType: "audio/mpeg",
            subtitles: [{ format: "srt", url: "https://cdn.example.com/en.srt" }],
            sourceSubtitles: [{ format: "srt", url: "https://cdn.example.com/zh.srt" }],
            video: {
                url: "https://cdn.example.com/dub.mp4",
                mimeType: "video/mp4",
                width: 1280,
                height: 720,
                durationMs: 12000,
            },
        },
    });
    const res = applyCompletedAudioTaskToCanvas([source], [], source.id, task);
    assert.equal(res.nodes.length, 2);
    assert.equal(res.connections.length, 1);
    assert.equal(res.derivedVideoNodeId, "video-derived-task-dub-return");
    const videoNode = res.nodes.find((n) => n.id === "video-derived-task-dub-return");
    assert.ok(videoNode && isVideoNode(videoNode));
    assert.equal(videoNode.content.source, "https://cdn.example.com/dub.mp4");
    assert.equal(videoNode.content.subtitles?.length, 1);
    assert.equal(videoNode.content.sourceSubtitles?.length, 1);
    assert.equal(videoNode.content.derivedFrom?.kind, "video");
});

test("三层幂等：同一完成态连续应用 2 次不会重复创建节点或连线", () => {
    const source = createAudioNode({ id: "audio-idem", title: "幂等测试", position: { x: 0, y: 0 } });
    const task = makeTask("task-idem", {
        items: [
            {
                url: "https://cdn.example.com/t0.mp3",
                trackType: "vocal",
                video: { url: "https://cdn.example.com/v.mp4", width: 1280, height: 720 },
            },
            { url: "https://cdn.example.com/t1.mp3", trackType: "bgm" },
        ],
    });
    const first = applyCompletedAudioTaskToCanvas([source], [], source.id, task);
    assert.equal(first.applied, true);
    assert.equal(first.nodes.length, 3);
    assert.equal(first.connections.length, 2);

    const second = applyCompletedAudioTaskToCanvas(first.nodes, first.connections, source.id, task);
    assert.equal(second.applied, false);
    assert.equal(second.nodes.length, 3);
    assert.equal(second.connections.length, 2);
});
