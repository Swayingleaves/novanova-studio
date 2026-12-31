import assert from "node:assert/strict";
import test from "node:test";
import { normalizeChargedCredits, readTaskChargedCredits, splitChargedCredits } from "./result-credits";

test("normalizeChargedCredits 规范化合法非负数字并拒绝非法值", () => {
    assert.equal(normalizeChargedCredits("10.000000"), "10");
    assert.equal(normalizeChargedCredits("0.50"), "0.5");
    assert.equal(normalizeChargedCredits("0"), "0");
    assert.equal(normalizeChargedCredits(3.25), "3.25");
    assert.equal(normalizeChargedCredits(""), undefined);
    assert.equal(normalizeChargedCredits("-1"), undefined);
    assert.equal(normalizeChargedCredits("abc"), undefined);
    assert.equal(normalizeChargedCredits(null), undefined);
    assert.equal(normalizeChargedCredits(undefined), undefined);
    assert.equal(normalizeChargedCredits(Number.NaN), undefined);
});

test("splitChargedCredits 按产出数量均分总扣费", () => {
    assert.equal(splitChargedCredits("10", 1), "10");
    assert.equal(splitChargedCredits("10", 2), "5");
    assert.equal(splitChargedCredits("1", 3), "0.333333");
    assert.equal(splitChargedCredits("0", 4), "0");
    assert.equal(splitChargedCredits(undefined, 2), undefined);
});

test("readTaskChargedCredits 严格遵循畅享卡 > costSettlement > tokenSettlement > requestData > videoBilling 优先级", () => {
    assert.deepEqual(
        readTaskChargedCredits({
            requestData: { imagePassCovered: true, chargedCredits: "12" },
            resultData: { costSettlement: { actualCredits: "8" } },
        }),
        { chargedCredits: "0", imagePassCovered: true },
    );
    assert.deepEqual(
        readTaskChargedCredits({
            requestData: { chargedCredits: "12", videoBilling: { chargedCredits: "20" } },
            resultData: { costSettlement: { actualCredits: "7.500000" }, tokenSettlement: { actualCredits: "9" } },
        }),
        { chargedCredits: "7.5" },
    );
    assert.deepEqual(
        readTaskChargedCredits({
            requestData: { chargedCredits: "12", videoBilling: { chargedCredits: "20" } },
            resultData: { tokenSettlement: { actualCredits: "9.25" } },
        }),
        { chargedCredits: "9.25" },
    );
    assert.deepEqual(
        readTaskChargedCredits({
            requestData: { chargedCredits: "12.0", videoBilling: { chargedCredits: "20" } },
            resultData: {},
        }),
        { chargedCredits: "12" },
    );
    assert.deepEqual(
        readTaskChargedCredits({
            requestData: { videoBilling: { chargedCredits: "20.00" } },
            resultData: {},
        }),
        { chargedCredits: "20" },
    );
    assert.deepEqual(readTaskChargedCredits({ requestData: {}, resultData: {} }), {});
});
