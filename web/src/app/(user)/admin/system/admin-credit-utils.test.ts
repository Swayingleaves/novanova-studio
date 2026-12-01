import assert from "node:assert/strict";
import test from "node:test";

const { adminCreditFilterKey, adminCreditUserLabel, splitAdminUserRemark } = await import(new URL("./admin-credit-utils.ts", import.meta.url).href);

test("管理员积分查询键随用户筛选变化", () => {
    assert.deepEqual(adminCreditFilterKey({ userId: 8, startDate: "2026-07-01", endDate: "2026-07-19", generationType: "image" }), [8, "2026-07-01", "2026-07-19", "image"]);
    assert.deepEqual(adminCreditFilterKey({ startDate: "2026-07-01", endDate: "2026-07-19" }), [null, "2026-07-01", "2026-07-19", null]);
});

test("管理员积分用户文案优先显示昵称并在有备注时追加括号备注", () => {
    assert.equal(adminCreditUserLabel({ nickname: "创作者", username: "creator", email: "creator@example.com" }), "创作者");
    assert.equal(adminCreditUserLabel({ nickname: null, username: "creator", email: "creator@example.com" }), "creator");
    assert.equal(adminCreditUserLabel({ nickname: "zhenglin.cn.cq", username: "zhenglin.cn.cq", email: "z@example.com", remark: "VIP客户" }), "zhenglin.cn.cq(VIP客户)");
    assert.equal(adminCreditUserLabel({ nickname: null, username: "zhenglin.cn.cq", email: "z@example.com", remark: "  " }), "zhenglin.cn.cq");
});

test("拆解管理员用户展示名中的备注用于浅色渲染", () => {
    assert.deepEqual(splitAdminUserRemark("admin", "老板"), { base: "admin", remarkText: "(老板)" });
    assert.deepEqual(splitAdminUserRemark("admin(老板)"), { base: "admin", remarkText: "(老板)" });
    assert.deepEqual(splitAdminUserRemark("admin"), { base: "admin", remarkText: null });
});
