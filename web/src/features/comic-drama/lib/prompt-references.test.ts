import assert from "node:assert/strict";
import test from "node:test";

import {
    computePromptStaleReason,
    stripReferenceSection,
    syncSubtitleInPromptBody,
    validatePromptTimelineDuration,
} from "./prompt-references.ts";
import type { ComicDramaPromptVersion, ComicDramaShot } from "../types.ts";

const baseShot: ComicDramaShot = {
    id: "shot-1",
    sourceEpisodeId: "ep-1",
    sourceSceneId: "sc-1",
    sourceScriptExcerpt: "剧本正文",
    shotNumber: 1,
    sortOrder: 1,
    durationSeconds: 5,
    shotSize: "中景",
    composition: "",
    visualDescription: "陈钥推开舱门",
    actionDescription: "",
    cameraMovement: "缓慢推进",
    lightingAtmosphere: "冷色逆光",
    dialogueVoiceover: "陈钥：我回来了。",
    soundDescription: "门轴声",
    styleOverride: "",
    includeSubtitles: false,
    productionStatus: "draft",
    assetVersionIds: ["v1"],
    revision: 1,
};

test("stripReferenceSection removes duplicate reference header cleanly", () => {
    const raw = `【视觉风格与约束】\n3D国漫。\n\n【参考资产】\n@图片1 为角色「陈钥」的外观与服装参考。\n\n【分镜时间轴（5秒）】\n0-5秒（中景）：陈钥起身。`;
    const cleaned = stripReferenceSection(raw);
    assert.ok(!cleaned.includes("【参考资产】"));
    assert.ok(cleaned.includes("【视觉风格与约束】"));
    assert.ok(cleaned.includes("【分镜时间轴（5秒）】"));
});

test("syncSubtitleInPromptBody never destroys timeline action when disabling subtitles", () => {
    const prompt = `【视觉风格与约束】\n3D国漫；画面无水印。\n\n【分镜时间轴（5秒）】\n0-5秒（中景缓推）：陈钥转头开口，画面底部居中同步显示清晰简洁的中文字幕「你好」。\n\n【声音设计】\n低沉人声。`;
    const disabled = syncSubtitleInPromptBody(prompt, false, "陈钥：你好。");
    assert.ok(disabled.includes("0-5秒（中景缓推）：陈钥转头开口"));
    assert.ok(disabled.includes("画面纯净无字幕、无文字、无水印"));
    assert.ok(!disabled.includes("【字幕约束】"));
});

test("syncSubtitleInPromptBody updates controlled subtitle section when dialogue changes", () => {
    const prompt = `【视觉风格与约束】\n3D国漫；画面纯净无字幕、无文字、无水印。\n\n【分镜时间轴（5秒）】\n0-5秒（中景）：陈钥开口说话。\n\n【字幕约束】\n0-5秒台词时段，画面底部居中同步显示清晰简洁的中文字幕「旧台词」。\n\n【声音设计】\n人声。`;
    const updated = syncSubtitleInPromptBody(prompt, true, "陈钥：新台词。");
    assert.ok(!updated.includes("旧台词"));
    assert.ok(updated.includes("新台词"));
    assert.ok(updated.includes("【字幕约束】"));
    assert.ok(updated.includes("画面无水印"));
});

test("computePromptStaleReason detects reference and shot duration changes", () => {
    const adopted: ComicDramaPromptVersion = {
        id: "p1",
        shotId: "shot-1",
        versionNumber: 1,
        sourceType: "ai",
        prompt: "【视觉风格与约束】\n国漫。\n\n【分镜时间轴（5秒）】\n0-5秒（中景）：画面。",
        sourceSnapshot: {
            durationSeconds: 5,
            visualDescription: "陈钥推开舱门",
            referenceImages: [{ imageNumber: 1, sourceType: "assetVersion", sourceId: "v1", assetType: "character", name: "陈钥" }],
        },
        model: "m",
        chargedCredits: "0",
        status: "adopted",
        createdAt: "",
    };
    const imgMap = new Map([["v1", "https://example.com/1.png"]]);
    assert.equal(computePromptStaleReason(baseShot, adopted, null, imgMap, false), null);
    assert.ok(computePromptStaleReason({ ...baseShot, durationSeconds: 8 }, adopted, null, imgMap, false)?.includes("时长已改"));
    assert.ok(computePromptStaleReason(baseShot, adopted, null, new Map(), false)?.includes("参考图已变更"));
    const withCalloutSnap: ComicDramaPromptVersion = {
        ...adopted,
        sourceSnapshot: { ...adopted.sourceSnapshot, screenTextCallout: "旧花字" },
    };
    assert.ok(computePromptStaleReason({ ...baseShot, screenTextCallout: "新花字" }, withCalloutSnap, null, imgMap, false)?.includes("画面花字已改"));
    assert.equal(computePromptStaleReason({ ...baseShot, screenTextCallout: "新花字" }, adopted, null, imgMap, false), null);
});

test("validatePromptTimelineDuration detects mismatch", () => {
    assert.equal(validatePromptTimelineDuration("【分镜时间轴（5秒）】\n0-5秒（中景）：x", 5), null);
    assert.ok(validatePromptTimelineDuration("【分镜时间轴（5秒）】\n0-5秒（中景）：x", 10)?.includes("10 秒"));
});
