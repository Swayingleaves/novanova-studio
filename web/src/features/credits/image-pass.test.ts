import assert from "node:assert/strict";
import test from "node:test";
import { formatImagePassBriefScope, formatImagePassScopeSummary, isImagePassCoveringRequest, partitionImagePassAllowedModels } from "./image-pass.ts";

const activePass = {
    hasActivePass: true,
    passId: 1,
    productId: 2,
    productName: "生图畅享月卡",
    dailyLimit: 99,
    usedToday: 10,
    remainingToday: 89,
    allowedModels: ["ch-a::gpt-image-1", "ch-a::flux-pro"],
    maxResolution: "2K",
    startsAt: "2026-12-01T00:00:00+08:00",
    expiresAt: "2026-12-31T23:59:59+08:00",
    source: "purchase",
    usageDate: "2026-12-12",
};

test("isImagePassCoveringRequest 准确校验空间、过期时间、每日余量、模型与分辨率上限", () => {
    const now = new Date("2026-12-12T12:00:00+08:00");

    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-a::gpt-image-1", resolution: "1K", count: 1, isTeam: false, now }), true);
    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-a::gpt-image-1", resolution: "2K", count: 1, isTeam: false, now }), true);
    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-a::gpt-image-1", resolution: "AUTO", count: 1, isTeam: false, now }), true);
    // 超过最高分辨率 2K -> 回退积分
    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-a::gpt-image-1", resolution: "4K", count: 1, isTeam: false, now }), false);
    // 非适用模型 -> 回退积分
    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-b::other", resolution: "2K", count: 1, isTeam: false, now }), false);
    // 团队空间 -> 不生效
    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-a::gpt-image-1", resolution: "2K", count: 1, isTeam: true, now }), false);
    // 今日余量不足本次批量张数 -> 回退积分
    assert.equal(isImagePassCoveringRequest(activePass, { model: "ch-a::gpt-image-1", resolution: "2K", count: 90, isTeam: false, now }), false);
    // 已过期 -> 不生效
    assert.equal(
        isImagePassCoveringRequest(activePass, {
            model: "ch-a::gpt-image-1",
            resolution: "2K",
            count: 1,
            isTeam: false,
            now: new Date("2027-01-01T00:00:01+08:00"),
        }),
        false,
    );
});

test("formatImagePassScopeSummary 格式化适用模型与分辨率摘要", () => {
    assert.equal(formatImagePassScopeSummary({ allowedModels: [], maxResolution: null }), "全部图片模型 · 不限分辨率");
    assert.equal(
        formatImagePassScopeSummary(
            { allowedModels: ["ch-a::gpt-image-1", "ch-a::flux-pro"], maxResolution: "2K" },
            (m) => m.split("::")[1],
        ),
        "gpt-image-1、flux-pro · 最高 2K",
    );
    assert.equal(
        formatImagePassScopeSummary(
            { allowedModels: ["ch-a::m1", "ch-a::m2", "ch-a::m3"], maxResolution: "4K" },
            (m) => m.split("::")[1],
        ),
        "m1、m2 等 3 个模型 · 最高 4K",
    );
});

test("formatImagePassBriefScope 格式化卡片精简适用范围摘要", () => {
    assert.equal(formatImagePassBriefScope({ allowedModels: [], maxResolution: null }), "全部图片模型 · 不限分辨率");
    assert.equal(formatImagePassBriefScope({ allowedModels: ["ch-a::m1"], maxResolution: "1K" }), "指定 1 个模型 · 最高 1K");
    const thirtyModels = Array.from({ length: 30 }, (_, index) => `ch-a::m${index + 1}`);
    assert.equal(formatImagePassBriefScope({ allowedModels: thirtyModels, maxResolution: "2K" }), "指定 30 个模型 · 最高 2K");
});

test("partitionImagePassAllowedModels 过滤已删除模型并在全部失效时给出兜底提示", () => {
    const thirtyModels = Array.from({ length: 30 }, (_, index) => `ch-a::m${index + 1}`);
    const available28 = thirtyModels.slice(0, 28);

    const partial = partitionImagePassAllowedModels(thirtyModels, available28);
    assert.equal(partial.unlimited, false);
    assert.equal(partial.activeModels.length, 28);
    assert.equal(partial.unavailableModels.length, 2);
    assert.equal(formatImagePassBriefScope({ allowedModels: thirtyModels, maxResolution: "2K" }, available28), "指定 28 个模型 · 最高 2K");

    // 原本限定了模型但后来全部被删除 -> 不能误认为全部图片模型
    const allDeleted = partitionImagePassAllowedModels(["ch-a::deleted-1", "ch-a::deleted-2"], available28);
    assert.equal(allDeleted.unlimited, false);
    assert.equal(allDeleted.activeModels.length, 0);
    assert.equal(allDeleted.unavailableModels.length, 2);
    assert.equal(formatImagePassBriefScope({ allowedModels: ["ch-a::deleted-1"], maxResolution: "1K" }, available28), "暂无可用适用模型 · 最高 1K");

    // 原本就未限制模型（空数组）-> 仍为全部图片模型
    const unlimited = partitionImagePassAllowedModels([], available28);
    assert.equal(unlimited.unlimited, true);
    assert.equal(formatImagePassBriefScope({ allowedModels: [], maxResolution: null }, available28), "全部图片模型 · 不限分辨率");

    // availableModels 未传入时保留原列表，避免水合前闪烁误判
    const unhydrated = partitionImagePassAllowedModels(thirtyModels, undefined);
    assert.equal(unhydrated.activeModels.length, 30);
    assert.equal(unhydrated.unavailableModels.length, 0);
});
