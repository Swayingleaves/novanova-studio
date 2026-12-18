import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const imagePageSource = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
const videoPageSource = readFileSync(new URL("../video/page.tsx", import.meta.url), "utf8");

test("图片页统一基于已恢复或默认配置生成模型与参数摘要，且不在挂载时异步覆盖会话", () => {
    assert.ok(imagePageSource.includes("const settingsSummary = buildImageSettingsSummary(config, effectiveConfig, model);"), "图片页未使用统一 config 生成设置摘要");
    assert.ok(imagePageSource.includes("value={model}"), "图片页 ModelPicker 未使用统一 model");
    assert.ok(imagePageSource.includes("applyImageConversationSettings(resolveDefaultImageConversationSettings(effectiveConfig));"), "图片页未在新建/初始化时恢复系统默认配置");
    assert.ok(imagePageSource.includes("applyImageConversationSettings(resolveImageConversationSettings(activeConversation.rounds, effectiveConfig));"), "图片页未在 hydration 后恢复当前会话配置");
    assert.ok(!imagePageSource.includes("loadImageLastUsedSettings"), "图片页挂载时仍存在异步读取上次设置覆盖会话的竞态");
});

test("视频页统一基于已恢复或默认配置生成参数摘要，且不在挂载时异步覆盖会话", () => {
    assert.ok(videoPageSource.includes("const settingsSummary = buildVideoSettingsSummary({ ...config, size: videoSize }, effectiveConfig, model);"), "视频页未使用统一 config 生成设置摘要");
    assert.ok(videoPageSource.includes("applyVideoConversationSettings(resolveDefaultVideoConversationSettings(effectiveConfig));"), "视频页未在新建/初始化时恢复系统默认配置");
    assert.ok(videoPageSource.includes("applyVideoConversationSettings(resolveVideoConversationSettings(activeConversation.rounds, effectiveConfig));"), "视频页未在 hydration 后恢复当前会话配置");
    assert.ok(!videoPageSource.includes("loadVideoLastUsedSettings"), "视频页挂载时仍存在异步读取上次设置覆盖会话的竞态");
});
