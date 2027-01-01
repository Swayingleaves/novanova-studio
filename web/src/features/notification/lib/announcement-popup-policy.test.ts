import assert from "node:assert/strict";
import test from "node:test";

import {
    DEFAULT_ANNOUNCEMENT_ACTION_LABEL,
    clampAnnouncementIndex,
    classifyAnnouncementMode,
    resolveAnnouncementActionLabel,
    resolveAnnouncementTabLabel,
    selectPopupAnnouncements,
    shouldCoverPosterImage,
    stepAnnouncementIndex,
} from "./announcement-popup-policy";

test("未读公告按发布时间倒序返回，已读/会话关闭/今日不再提示均被过滤", () => {
    const notifications = [
        { id: 1, title: "旧公告", content: "正文1", imageUrl: null, priority: "normal" as const, status: 1, publishedAt: "2026-11-23T08:00:00Z", read: false, createdAt: "2026-11-23T08:00:00Z" },
        { id: 2, title: "", content: "", imageUrl: "https://cdn.example.com/banner.png", priority: "normal" as const, status: 1, publishedAt: "2026-11-24T09:00:00Z", read: false, createdAt: "2026-11-24T09:00:00Z" },
        { id: 3, title: "已读公告", content: "正文3", imageUrl: null, priority: "normal" as const, status: 1, publishedAt: "2026-11-24T10:00:00Z", read: true, createdAt: "2026-11-24T10:00:00Z" },
        { id: 4, title: "今日静默", content: "正文4", imageUrl: null, priority: "normal" as const, status: 1, publishedAt: "2026-11-24T10:30:00Z", read: false, createdAt: "2026-11-24T10:30:00Z" },
        { id: 5, title: "会话关闭", content: "正文5", imageUrl: null, priority: "normal" as const, status: 1, publishedAt: "2026-11-24T11:00:00Z", read: false, createdAt: "2026-11-24T11:00:00Z" },
    ];

    const popup = selectPopupAnnouncements(notifications, {
        todayKey: "2026-11-24",
        sessionDismissedIds: new Set([5]),
        dailySuppressedMap: { "4": "2026-11-24", "1": "2026-11-23" },
    });

    assert.deepEqual(
        popup.map((item) => item.id),
        [2, 1],
    );
});

test("resolveAnnouncementActionLabel 在缺省或空白时回退默认文案", () => {
    assert.equal(resolveAnnouncementActionLabel({ actionLabel: null }), DEFAULT_ANNOUNCEMENT_ACTION_LABEL);
    assert.equal(resolveAnnouncementActionLabel({ actionLabel: "   " }), DEFAULT_ANNOUNCEMENT_ACTION_LABEL);
    assert.equal(resolveAnnouncementActionLabel({ actionLabel: "  立即前往  " }), "立即前往");
});

test("classifyAnnouncementMode 正确区分纯图/图文/纯文与断图降级", () => {
    assert.deepEqual(
        classifyAnnouncementMode({ title: " ", content: "", imageUrl: "https://cdn.example.com/a.png" }),
        { mode: "image-only", hasTitle: false, hasContent: false, hasDisplayImage: true },
    );
    assert.deepEqual(
        classifyAnnouncementMode({ title: "", content: "", imageUrl: "https://cdn.example.com/a.png" }, true),
        { mode: "image-only", hasTitle: false, hasContent: false, hasDisplayImage: false },
    );
    assert.deepEqual(
        classifyAnnouncementMode({ title: "新功能", content: "说明", imageUrl: "https://cdn.example.com/b.png" }),
        { mode: "image-text", hasTitle: true, hasContent: true, hasDisplayImage: true },
    );
    assert.deepEqual(
        classifyAnnouncementMode({ title: "新功能", content: "说明", imageUrl: "https://cdn.example.com/b.png" }, true),
        { mode: "text-only", hasTitle: true, hasContent: true, hasDisplayImage: false },
    );
    assert.deepEqual(
        classifyAnnouncementMode({ title: "系统维护", content: "凌晨维护", imageUrl: null }),
        { mode: "text-only", hasTitle: true, hasContent: true, hasDisplayImage: false },
    );
});

test("resolveAnnouncementTabLabel 与索引收敛/步进工具按预期工作", () => {
    assert.equal(resolveAnnouncementTabLabel({ title: "  版本更新  " }, 0), "版本更新");
    assert.equal(resolveAnnouncementTabLabel({ title: "   " }, 1), "公告 2");

    assert.equal(clampAnnouncementIndex(3, 0), 0);
    assert.equal(clampAnnouncementIndex(-2, 4), 0);
    assert.equal(clampAnnouncementIndex(9, 4), 3);
    assert.equal(clampAnnouncementIndex(Number.NaN, 4), 0);

    assert.equal(stepAnnouncementIndex(0, 3, -1), 0);
    assert.equal(stepAnnouncementIndex(0, 3, 1), 1);
    assert.equal(stepAnnouncementIndex(2, 3, 1), 2);
});

test("shouldCoverPosterImage 仅在横图区间内铺满裁剪", () => {
    assert.equal(shouldCoverPosterImage(0, 0), true);
    assert.equal(shouldCoverPosterImage(1600, 900), true);
    assert.equal(shouldCoverPosterImage(1450, 1000), true);
    assert.equal(shouldCoverPosterImage(2150, 1000), true);
    assert.equal(shouldCoverPosterImage(1000, 1000), false);
    assert.equal(shouldCoverPosterImage(900, 1600), false);
    assert.equal(shouldCoverPosterImage(3000, 1000), false);
});
