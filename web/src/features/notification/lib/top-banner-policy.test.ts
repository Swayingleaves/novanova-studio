import assert from "node:assert/strict";
import test from "node:test";

import { computeCountdownParts, selectActiveTopBanner } from "./top-banner-policy";

test("顶部横幅筛选：团队空间自动隐藏充值横幅，且过滤已关闭项后按最新发布排序", () => {
    const banners = [
        {
            id: 1,
            title: "旧试用横幅",
            content: "",
            notificationType: "banner" as const,
            bannerActionType: "trial" as const,
            targetPath: "/image",
            priority: "normal" as const,
            status: 1,
            publishedAt: "2026-12-01T08:00:00Z",
            read: false,
            createdAt: "2026-12-01T08:00:00Z",
        },
        {
            id: 2,
            title: "新充值横幅",
            content: "",
            notificationType: "banner" as const,
            bannerActionType: "recharge" as const,
            targetPath: "/credits/purchase",
            priority: "normal" as const,
            status: 1,
            publishedAt: "2026-12-02T08:00:00Z",
            read: false,
            createdAt: "2026-12-02T08:00:00Z",
        },
        {
            id: 3,
            title: "已关闭横幅",
            content: "",
            notificationType: "banner" as const,
            bannerActionType: "trial" as const,
            targetPath: "/video",
            priority: "normal" as const,
            status: 1,
            publishedAt: "2026-12-03T08:00:00Z",
            read: false,
            createdAt: "2026-12-03T08:00:00Z",
        },
    ];

    const personal = selectActiveTopBanner(banners, { isTeam: false, dismissedIds: new Set([3]) });
    assert.equal(personal?.id, 2);

    const team = selectActiveTopBanner(banners, { isTeam: true, dismissedIds: new Set([3]) });
    assert.equal(team?.id, 1);
});

test("倒计时计算：正确拆分天时分秒，过期或未配置返回 null", () => {
    const now = Date.parse("2026-12-05T10:00:00Z");
    const target = "2026-12-07T18:31:24Z";
    assert.deepEqual(computeCountdownParts(target, now), {
        days: "02",
        hours: "08",
        minutes: "31",
        seconds: "24",
    });
    assert.equal(computeCountdownParts("2026-12-05T09:59:59Z", now), null);
    assert.equal(computeCountdownParts(null, now), null);
});
