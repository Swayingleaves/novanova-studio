import assert from "node:assert/strict";
import test from "node:test";

import { isMonochromeModelIcon, resolveModelIcon, resolveModelIconByKey } from "./model-icon.ts";

test("resolveModelIcon 根据 Agnes 渠道格式显示渠道图标", () => {
    assert.equal(resolveModelIcon("custom-video-model", "agnes"), "/icons/agnes.svg");
});

test("resolveModelIcon 为 MiniMax 渠道和模型显示 MiniMax 图标", () => {
    assert.equal(resolveModelIcon("custom-video-model", "minimax"), "/icons/minimax.svg");
    assert.equal(resolveModelIcon("MiniMax-H3"), "/icons/minimax.svg");
});

test("resolveModelIcon 为阿里云百炼 DashScope 原生渠道显示 Qwen 图标", () => {
    assert.equal(resolveModelIcon("custom-model", "dashscope"), "/icons/qwen.svg");
    assert.equal(isMonochromeModelIcon("custom-model", "dashscope"), false);
});

test("resolveModelIcon 为 Seedance 渠道和模型显示字节跳动图标", () => {
    assert.equal(resolveModelIcon("custom-video-model", "seedance"), "/icons/bytedance.svg");
    assert.equal(resolveModelIcon("doubao-seedance-1.5-pro"), "/icons/bytedance.svg");
});

test("resolveModelIcon 为 Qwen 和 Wan 系列模型显示 Qwen 图标", () => {
    assert.equal(resolveModelIcon("Qwen3-32B"), "/icons/qwen.svg");
    assert.equal(resolveModelIcon("wan2.2-t2v"), "/icons/qwen.svg");
    assert.equal(resolveModelIcon("WanX-v1"), "/icons/qwen.svg");
    assert.equal(resolveModelIcon("my-wan-video-model"), "/icons/qwen.svg");
    assert.equal(resolveModelIcon("want-video-model"), "");
});

test("resolveModelIcon 为 Kling 和 Vidu 系列模型显示对应图标", () => {
    assert.equal(resolveModelIcon("nv-kling4.0-flash"), "/icons/kling.svg");
    assert.equal(resolveModelIcon("kling-v2.1"), "/icons/kling.svg");
    assert.equal(resolveModelIcon("qh-vidu-q4"), "/icons/vidu.svg");
    assert.equal(resolveModelIcon("qh-vidu-q4-nopeak"), "/icons/vidu.svg");
});

test("resolveModelIcon 为 Sand.ai 和 MAGI 系列模型显示 Sand.ai 图标", () => {
    assert.equal(resolveModelIcon("MAGI-1"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIcon("magi-1-distill"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIcon("magi2"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIcon("nv-magi-1"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIcon("sandai/magi-1"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIcon("sand-ai-video"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIcon("magic-video"), "");
    assert.equal(resolveModelIcon("imagine-v2"), "");
});

test("isMonochromeModelIcon 只标记需要暗色反色的黑白单色图标", () => {
    assert.equal(isMonochromeModelIcon("gpt-image-2"), true);
    assert.equal(isMonochromeModelIcon("grok-video"), true);
    assert.equal(isMonochromeModelIcon("MAGI-1"), true);
    assert.equal(isMonochromeModelIcon("sandai-video"), true);
    // 带品牌色或深浅双色的图标保持原色，不做暗色反色。
    assert.equal(isMonochromeModelIcon("custom-video-model", "agnes"), false);
    assert.equal(isMonochromeModelIcon("doubao-seedance-1.5-pro"), false);
    assert.equal(isMonochromeModelIcon("MiniMax-H3"), false);
    assert.equal(isMonochromeModelIcon("gemini-2.5-flash"), false);
    assert.equal(isMonochromeModelIcon("nv-kling4.0"), false);
    assert.equal(isMonochromeModelIcon("qh-vidu-q4"), false);
});

test("resolveModelIconByKey 按配置标识解析品牌图标", () => {
    assert.equal(resolveModelIconByKey("claude"), "/icons/claude.svg");
    assert.equal(resolveModelIconByKey("seedance"), "/icons/bytedance.svg");
    assert.equal(resolveModelIconByKey("openai"), "/icons/openai.svg");
    assert.equal(resolveModelIconByKey("qwen"), "/icons/qwen.svg");
    assert.equal(resolveModelIconByKey("kling"), "/icons/kling.svg");
    assert.equal(resolveModelIconByKey("vidu"), "/icons/vidu.svg");
    assert.equal(resolveModelIconByKey("sandai"), "/icons/sandai-color.svg");
});

test("resolveModelIconByKey 自动匹配与默认图标返回空串", () => {
    assert.equal(resolveModelIconByKey(""), "");
    assert.equal(resolveModelIconByKey("clapperboard"), "");
    assert.equal(resolveModelIconByKey(null), "");
    assert.equal(resolveModelIconByKey("unknown-key"), "");
});
