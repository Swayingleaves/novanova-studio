import assert from "node:assert/strict";
import test from "node:test";
import type { ComicDramaPromptVersion } from "../types";
import { fullPromptWithBody, readPromptBody, readReferenceInstructions, syncSubtitleInPromptBody } from "./prompt-references";

test("只编辑正文，复制时按方案 A 将系统参考资产置于分镜时间轴之前且不重复", () => {
    const instructions = "【参考资产】\n@图片1 为场景「庭院」的背景与环境参考。";
    const body = "【视觉风格与约束】\n国漫写实 3D；画面纯净无字幕、无文字、无水印。\n\n【分镜时间轴（5秒）】\n0-5秒（中景）：@图片1 庭院微风吹过。";
    const expected = `【视觉风格与约束】\n国漫写实 3D；画面纯净无字幕、无文字、无水印。\n\n${instructions}\n\n【分镜时间轴（5秒）】\n0-5秒（中景）：@图片1 庭院微风吹过。`;
    const version = { prompt: expected, sourceSnapshot: { promptBody: body, referenceInstructions: instructions } } as unknown as ComicDramaPromptVersion;
    assert.equal(readPromptBody(version), body);
    assert.equal(readReferenceInstructions(version), instructions);
    assert.equal(fullPromptWithBody(readPromptBody(version), version), expected);
    assert.equal(fullPromptWithBody("普通正文", version), `${instructions}\n\n普通正文`);
    assert.equal((fullPromptWithBody(readPromptBody(version), version).match(/【参考资产】/g) || []).length, 1);
});

test("方案 A 带括号景别时间轴支持双向无损切换字幕约束", () => {
    const base = [
        "【视觉风格与约束】",
        "国漫写实 3D；画面纯净无字幕、无文字、无水印，无背景音乐。",
        "",
        "【分镜时间轴（13秒）】",
        "0-5秒（全景缓推至中景）：陈钥在修复舱中苏醒。",
        "5-9秒（硬切至手背特写，微距下压）：手背皮肤平整微亮。",
        "9-13秒（硬切回中近景，固定微推）：陈钥低头凝视手背，缓慢吐出一句：“……第几次了。”",
        "",
        "【声音设计】",
        "金属基座低频嗡鸣贯穿全程，9-13秒人声贴合口型。",
    ].join("\n");

    const enabled = syncSubtitleInPromptBody(base, true, "陈钥：……第几次了。");
    assert.ok(enabled.includes("画面无水印"));
    assert.ok(!enabled.includes("无字幕"));
    assert.ok(enabled.includes("9-13秒台词时段，画面底部居中同步显示清晰简洁的中文字幕「……第几次了。」"));
    assert.ok(enabled.indexOf("9-13秒台词时段") < enabled.indexOf("【声音设计】"));

    const restored = syncSubtitleInPromptBody(enabled, false, "陈钥：……第几次了。");
    assert.equal(restored, base);
});

test("旧版与首次手动创建保持原文，不猜测缺失的图片说明", () => {
    const version = { prompt: "旧版正文", sourceSnapshot: {} } as unknown as ComicDramaPromptVersion;
    assert.equal(readPromptBody(version), "旧版正文");
    assert.equal(readReferenceInstructions(version), "");
    assert.equal(fullPromptWithBody("正文", null), "正文");
    assert.equal(readPromptBody(), "");
});
