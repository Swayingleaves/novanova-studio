import assert from "node:assert/strict";
import test from "node:test";

import { ANNOUNCEMENT_TARGET_PAGE_OPTIONS } from "./announcement-action";

test("公告与横幅目标页面选项包含电商工具箱和爆款复刻", () => {
    assert.ok(
        ANNOUNCEMENT_TARGET_PAGE_OPTIONS.some(
            (item) => item.value === "/ecommerce" && item.label === "电商工具箱 (/ecommerce)",
        ),
        "缺少电商工具箱目标页面选项",
    );
    assert.ok(
        ANNOUNCEMENT_TARGET_PAGE_OPTIONS.some(
            (item) => item.value === "/viral-clone" && item.label === "爆款复刻 (/viral-clone)",
        ),
        "缺少爆款复刻目标页面选项",
    );
});

test("公告与横幅目标页面选项均为唯一的站内相对路径", () => {
    const values = ANNOUNCEMENT_TARGET_PAGE_OPTIONS.map((item) => item.value);
    assert.equal(new Set(values).size, values.length, "目标页面路径存在重复项");
    for (const value of values) {
        assert.ok(value.startsWith("/") && !value.startsWith("//"), `目标页面路径必须为站内相对路径: ${value}`);
    }
});
