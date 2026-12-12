import assert from "node:assert/strict";
import test from "node:test";
import { formatImagePassScopeSummary, isImagePassCoveringRequest } from "./image-pass.ts";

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
