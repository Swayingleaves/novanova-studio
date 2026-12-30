import assert from "node:assert/strict";
import test from "node:test";

import type { ComicDramaMediaResult, ComicDramaShot, ComicDramaWorkspace } from "../types";
import { buildEpisodeSynthesisPlan, resolveExportCanvasSize, resolveExportTextPosition } from "./episode-video-synthesis-plan";

function makeShot(id: string, episodeId: string, shotNumber: number, sortOrder: number, durationSeconds = 5): ComicDramaShot {
    return {
        id,
        sourceEpisodeId: episodeId,
        sourceSceneId: null,
        sourceScriptExcerpt: "",
        shotNumber,
        sortOrder,
        durationSeconds,
        shotSize: "中景",
        composition: "",
        visualDescription: "",
        actionDescription: "",
        cameraMovement: "",
        lightingAtmosphere: "",
        dialogueVoiceover: "",
        soundDescription: "",
        styleOverride: "",
        productionStatus: "ready",
        assetVersionIds: [],
        revision: 1,
    };
}

function makeVideoMedia(shotId: string, status: ComicDramaMediaResult["status"], storageKey?: string, durationMs = 4000): ComicDramaMediaResult {
    return {
        id: `m-${shotId}`,
        targetType: "shot",
        targetId: shotId,
        mediaType: "video",
        taskId: `t-${shotId}`,
        inputSnapshot: {},
        resultData: {
            item: {
                storageKey: storageKey || "",
                url: storageKey ? `https://cdn.example/${storageKey}` : "",
                durationMs,
            },
        },
        status,
        adopted: true,
    };
}

function makeWorkspace(overrides: Partial<ComicDramaWorkspace> = {}): ComicDramaWorkspace {
    return {
        projectId: "proj-1",
        scriptProjectId: "script-1",
        scriptProject: { episodes: [] } as unknown as ComicDramaWorkspace["scriptProject"],
        settings: {
            projectType: "comicDrama",
            targetEpisodeCount: 2,
            episodeTargetDuration: 60,
            overallDuration: 120,
            orientation: "portrait",
            aspectRatio: "9:16",
            visualStyle: "国漫",
            eraAtmosphere: "现代",
            targetPlatform: "抖音",
            useCase: "短剧",
        },
        revision: 1,
        completionRate: 0,
        productionProgress: {
            assetCount: 0,
            readyAssetCount: 0,
            shotCount: 0,
            completedShotCount: 0,
            pendingUpdateCount: 0,
            runningTaskCount: 0,
        },
        readiness: { projectId: "proj-1", ready: true, items: [] } as unknown as ComicDramaWorkspace["readiness"],
        assets: [],
        shots: [],
        shotDrafts: [],
        promptVersions: [],
        media: [],
        impacts: [],
        voiceTracks: [],
        timelineTexts: [],
        textTrackCount: 1,
        batchTasks: [],
        canvasBindings: [],
        ...overrides,
    };
}

test("resolveExportCanvasSize 返回偶数像素并支持 720p 与 1080p", () => {
    for (const ratio of ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]) {
        for (const resolution of ["720p", "1080p"] as const) {
            const size = resolveExportCanvasSize(ratio, resolution);
            assert.equal(size.width % 2, 0, `${ratio} ${resolution} width must be even`);
            assert.equal(size.height % 2, 0, `${ratio} ${resolution} height must be even`);
            assert.ok(size.videoBitrate > 0);
        }
    }
    assert.deepEqual(
        { w: resolveExportCanvasSize("16:9", "720p").width, h: resolveExportCanvasSize("16:9", "720p").height },
        { w: 1280, h: 720 },
    );
    assert.deepEqual(
        { w: resolveExportCanvasSize("16:9", "1080p").width, h: resolveExportCanvasSize("16:9", "1080p").height },
        { w: 1920, h: 1080 },
    );
});

test("导出多行字幕按最长行对齐，文字和背景共用预览中心", () => {
    assert.deepEqual(resolveExportTextPosition(720, 0.8, 216, "left", 16), { x: 468, backgroundX: 452 });
    assert.deepEqual(resolveExportTextPosition(720, 0.2, 216, "right", 16), { x: 252, backgroundX: 20 });
    assert.deepEqual(resolveExportTextPosition(720, 0.5, 216, "center", 2), { x: 360, backgroundX: 250 });
});

test("导出实际字宽大于预览时给背景和描边留出边距", () => {
    assert.deepEqual(resolveExportTextPosition(720, 0.12, 216, "left", 16), { x: 16, backgroundX: 0 });
    assert.deepEqual(resolveExportTextPosition(720, 0.88, 216, "right", 2), { x: 718, backgroundX: 500 });
});

test("buildEpisodeSynthesisPlan 按分集过滤并跳过缺失/失败/生成中的镜头", () => {
    const workspace = makeWorkspace({
        shots: [
            makeShot("s1", "ep-1", 1, 0, 5),
            makeShot("s2", "ep-1", 2, 1, 5),
            makeShot("s3", "ep-1", 3, 2, 5),
            makeShot("s4", "ep-1", 4, 3, 5),
            makeShot("s5", "ep-2", 5, 4, 5),
        ],
        media: [
            makeVideoMedia("s1", "completed", "videos/s1.mp4", 4200),
            makeVideoMedia("s2", "failed"),
            makeVideoMedia("s3", "processing"),
            makeVideoMedia("s5", "completed", "videos/s5.mp4", 6000),
        ],
    });

    const plan = buildEpisodeSynthesisPlan({
        workspace,
        episodeId: "ep-1",
        realVideoDurations: { s1: 4.5 },
    });

    assert.equal(plan.episodeId, "ep-1");
    assert.equal(plan.totalShotCount, 4);
    assert.equal(plan.includedShots.length, 1);
    assert.equal(plan.includedShots[0].id, "s1");
    assert.equal(plan.includedShots[0].durationMs, 4500);
    assert.deepEqual(plan.missingShots, [
        { id: "s2", shotNumber: 2, status: "failed" },
        { id: "s3", shotNumber: 3, status: "generating" },
        { id: "s4", shotNumber: 4, status: "missing" },
    ]);
    assert.equal(plan.estimatedDurationMs, 4500);
    assert.deepEqual(
        plan.snapshot.shots.filter((shot) => shot.selected).map((shot) => shot.id),
        ["s1"],
    );
});

test("buildEpisodeSynthesisPlan 合并未保存字幕与配音轨并统计重叠数量", () => {
    const workspace = makeWorkspace({
        shots: [
            makeShot("s1", "ep-1", 1, 0, 5),
            makeShot("s2", "ep-1", 2, 1, 5),
        ],
        media: [
            makeVideoMedia("s1", "completed", "videos/s1.mp4", 5000),
            makeVideoMedia("s2", "needsUpdate", "videos/s2.mp4", 5000),
        ],
        timelineTexts: [
            {
                id: "txt-1",
                content: "旧字幕",
                startMs: 500,
                endMs: 2000,
                trackNumber: 0,
                positionX: 0.5,
                positionY: 0.85,
                fontSize: 36,
                fontFamily: "notoSansSc",
                color: "#fff",
                alignment: "center",
                revision: 1,
            },
        ],
    });

    const plan = buildEpisodeSynthesisPlan({
        workspace,
        episodeId: "ep-1",
        pendingTimelineTexts: {
            "txt-1": {
                id: "txt-1",
                content: "新字幕",
                startMs: 500,
                endMs: 2500,
                trackNumber: 0,
                positionX: 0.5,
                positionY: 0.85,
                fontSize: 36,
                fontFamily: "notoSansSc",
                color: "#fff",
                alignment: "center",
                revision: 1,
            },
        },
        pendingTimelineVoices: {
            "voice-1": {
                id: "voice-1",
                trackType: "music",
                content: "背景乐",
                voiceModel: "",
                speechRate: 1,
                tone: "",
                emotion: "",
                status: "ready",
                revision: 0,
                audioStorageKey: "audio/bgm.mp3",
                audioDurationMs: 8000,
                timelineStartMs: 1000,
                trimStartMs: 0,
                trimEndMs: 6000,
            },
        },
    });

    assert.equal(plan.includedShots.length, 2);
    assert.equal(plan.missingShots.length, 0);
    assert.equal(plan.subtitleCount, 1);
    assert.equal(plan.audioTrackCount, 1);
    assert.equal(plan.snapshot.texts[0].content, "新字幕");
    assert.equal(plan.snapshot.audioTracks[0].storageKey, "audio/bgm.mp3");
});

test("buildEpisodeSynthesisPlan 无有效视频时 includedShots 为空", () => {
    const workspace = makeWorkspace({
        shots: [makeShot("s1", "ep-1", 1, 0, 5)],
        media: [],
    });
    const plan = buildEpisodeSynthesisPlan({ workspace, episodeId: "ep-1" });
    assert.equal(plan.includedShots.length, 0);
    assert.equal(plan.missingShots.length, 1);
    assert.equal(plan.estimatedDurationMs, 0);
});
