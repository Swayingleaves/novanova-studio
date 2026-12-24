import assert from "node:assert/strict";
import test from "node:test";

import { autoLinkPromptReferences } from "./canvas-auto-link.ts";

test("匹配多个中文资产名称并保留原文就地标注 @引用", () => {
    const result = autoLinkPromptReferences("陈钥走进修复舱，拿起能量钥匙", [
        { id: "r1", label: "图片1", title: "陈钥" },
        { id: "r2", label: "图片2", title: "修复舱" },
        { id: "r3", label: "图片3", title: "能量钥匙" },
    ]);
    assert.equal(result.prompt, "陈钥(@图片1)走进修复舱(@图片2)，拿起能量钥匙(@图片3)");
    assert.equal(result.insertedCount, 3);
    assert.equal(result.matchedAssetCount, 3);
    assert.equal(result.alreadyAnnotatedCount, 0);
});

test("同一名称多次出现时每次都标注，且重复执行幂等不叠加", () => {
    const refs = [{ id: "r1", label: "图片1", title: "陈钥" }];
    const first = autoLinkPromptReferences("陈钥睁眼，陈钥缓缓起身。", refs);
    assert.equal(first.prompt, "陈钥(@图片1)睁眼，陈钥(@图片1)缓缓起身。");
    assert.equal(first.insertedCount, 2);
    assert.equal(first.matchedAssetCount, 1);

    const second = autoLinkPromptReferences(first.prompt, refs);
    assert.equal(second.prompt, first.prompt);
    assert.equal(second.insertedCount, 0);
    assert.equal(second.alreadyAnnotatedCount, 2);
});

test("兼容中文括号与无@前缀的已有标注，不重复添加", () => {
    const refs = [
        { id: "r1", label: "图片1", title: "陈钥" },
        { id: "r2", label: "图片2", title: "修复舱" },
        { id: "r3", label: "图片3", title: "徽章" },
    ];
    const result = autoLinkPromptReferences("陈钥（@图片1）走进修复舱(图片2)，看着徽章", refs);
    assert.equal(result.prompt, "陈钥（@图片1）走进修复舱(图片2)，看着徽章(@图片3)");
    assert.equal(result.insertedCount, 1);
    assert.equal(result.alreadyAnnotatedCount, 2);
});

test("长名称优先匹配且不截断短名称", () => {
    const result = autoLinkPromptReferences("角色A走向角色", [
        { id: "r1", label: "图片1", title: "角色" },
        { id: "r2", label: "图片2", title: "角色A" },
    ]);
    assert.equal(result.prompt, "角色A(@图片2)走向角色(@图片1)");
});

test("英文与单字符节点名遵守单词边界，避免误匹配单词内部", () => {
    const refs = [
        { id: "r1", label: "图片1", title: "A" },
        { id: "r2", label: "图片2", title: "B" },
        { id: "r3", label: "图片3", title: "C" },
    ];
    const en = autoLinkPromptReferences("A cat walks with B and C", refs);
    assert.equal(en.prompt, "A(@图片1) cat walks with B(@图片2) and C(@图片3)");

    const zh = autoLinkPromptReferences("A和B站在C旁边", refs);
    assert.equal(zh.prompt, "A(@图片1)和B(@图片2)站在C(@图片3)旁边");
});

test("自动去除常见媒体文件扩展名并忽略英文大小写", () => {
    const result = autoLinkPromptReferences("hero_1 在 CyberRoom 中奔跑", [
        { id: "r1", label: "图片1", title: "Hero_1.png" },
        { id: "r2", label: "图片2", title: "cyberroom.WEBP" },
    ]);
    assert.equal(result.prompt, "hero_1(@图片1) 在 CyberRoom(@图片2) 中奔跑");
    assert.equal(result.insertedCount, 2);
});

test("不改写已有的 @引用标签或注解内容，无匹配/空输入原样返回", () => {
    const refs = [{ id: "r1", label: "图片1", title: "图片1" }, { id: "r2", label: "视频1", title: "陈钥" }];
    const unchanged = autoLinkPromptReferences("参考 @图片1 和 陈钥(@视频1)", refs);
    assert.equal(unchanged.prompt, "参考 @图片1 和 陈钥(@视频1)");
    assert.equal(unchanged.insertedCount, 0);

    const noMatch = autoLinkPromptReferences("夕阳下的海边", [{ id: "r2", label: "图片1", title: "陈钥" }]);
    assert.equal(noMatch.prompt, "夕阳下的海边");
    assert.equal(noMatch.insertedCount, 0);
    assert.equal(noMatch.matchedAssetCount, 0);

    const empty = autoLinkPromptReferences("", refs);
    assert.equal(empty.prompt, "");
});

test("重复标题时仅使用首个关联引用，保证结果稳定", () => {
    const result = autoLinkPromptReferences("主角登场", [
        { id: "r1", label: "图片1", title: "主角" },
        { id: "r2", label: "图片2", title: "主角" },
    ]);
    assert.equal(result.prompt, "主角(@图片1)登场");
    assert.equal(result.matchedAssetCount, 1);
});
