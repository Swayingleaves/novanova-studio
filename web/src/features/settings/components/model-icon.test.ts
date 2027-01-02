import assert from "node:assert/strict";
import test from "node:test";

import {
    MODEL_ICON_MONOCHROME_KEYS,
    MODEL_ICON_OPTIONS,
    isMonochromeModelIcon,
    resolveModelIcon,
    resolveModelIconByKey,
} from "./model-icon.ts";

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
    assert.equal(resolveModelIcon("HappyWan-480"), "/icons/qwen.svg");
    assert.equal(resolveModelIcon("happywan-t-1080"), "/icons/qwen.svg");
    assert.equal(resolveModelIcon("my-HappyWan-pro"), "/icons/qwen.svg");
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
    assert.equal(isMonochromeModelIcon("muse-1"), false);
});

test("resolveModelIcon 仅对 muse 系列模型匹配 Meta 图标，不误匹配 museum 或 llama", () => {
    assert.equal(resolveModelIcon("muse"), "/icons/meta-color.svg");
    assert.equal(resolveModelIcon("Muse-1"), "/icons/meta-color.svg");
    assert.equal(resolveModelIcon("muse2"), "/icons/meta-color.svg");
    assert.equal(resolveModelIcon("nv-muse-video"), "/icons/meta-color.svg");
    assert.equal(resolveModelIcon("museum-video"), "");
    assert.equal(resolveModelIcon("amusement"), "");
    assert.equal(resolveModelIcon("meta-llama-3"), "");
});

test("resolveModelIconByKey 按配置标识解析品牌图标", () => {
    assert.equal(resolveModelIconByKey("claude"), "/icons/claude.svg");
    assert.equal(resolveModelIconByKey("seedance"), "/icons/bytedance.svg");
    assert.equal(resolveModelIconByKey("openai"), "/icons/openai.svg");
    assert.equal(resolveModelIconByKey("qwen"), "/icons/qwen.svg");
    assert.equal(resolveModelIconByKey("kling"), "/icons/kling.svg");
    assert.equal(resolveModelIconByKey("vidu"), "/icons/vidu.svg");
    assert.equal(resolveModelIconByKey("sandai"), "/icons/sandai-color.svg");
    assert.equal(resolveModelIconByKey("meta"), "/icons/meta-color.svg");
});

test("MODEL_ICON_OPTIONS 已合并 LobeHub 静态 SVG 清单并正确标记单色图标", () => {
    assert.ok(MODEL_ICON_OPTIONS.length > 100);
    assert.equal(resolveModelIconByKey("mistral"), "/icons/lobe/mistral-color.svg");
    assert.equal(resolveModelIconByKey("ollama"), "/icons/lobe/ollama.svg");
    assert.equal(MODEL_ICON_MONOCHROME_KEYS.has("ollama"), true);
    assert.equal(MODEL_ICON_MONOCHROME_KEYS.has("mistral"), false);
    assert.equal(MODEL_ICON_MONOCHROME_KEYS.has("meta"), false);
});

test("resolveModelIconByKey 自动匹配与默认图标返回空串", () => {
    assert.equal(resolveModelIconByKey(""), "");
    assert.equal(resolveModelIconByKey("clapperboard"), "");
    assert.equal(resolveModelIconByKey(null), "");
    assert.equal(resolveModelIconByKey("unknown-key"), "");
});

test("resolveModelIcon 为 Midjourney 和 mj-v 系列匹配单色图标并启用暗色反色", () => {
    assert.equal(resolveModelIcon("mj-v8.2"), "/icons/lobe/midjourney.svg");
    assert.equal(resolveModelIcon("mj-v8.1"), "/icons/lobe/midjourney.svg");
    assert.equal(resolveModelIcon("mj-v7"), "/icons/lobe/midjourney.svg");
    assert.equal(resolveModelIcon("midjourney-v6"), "/icons/lobe/midjourney.svg");
    assert.equal(isMonochromeModelIcon("mj-v8.2"), true);
    assert.equal(isMonochromeModelIcon("midjourney"), true);
    assert.equal(MODEL_ICON_MONOCHROME_KEYS.has("midjourney"), true);
    assert.equal(resolveModelIconByKey("midjourney"), "/icons/lobe/midjourney.svg");
});
