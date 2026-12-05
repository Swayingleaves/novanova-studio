import assert from "node:assert/strict";
import test from "node:test";
import { formatSkillMarkdown, parseSkillMarkdown } from "./skill-markdown";

test("parseSkillMarkdown parses YAML frontmatter and markdown body", () => {
    const input = `---
name: 电影级冷峻色调规则
description: 保持低饱和冷蓝阴影与高对比戏剧光影
targetType: general
skillMode: rule
aspectRatio: 21:9
workflowId: cinematic-cold
---

## 执行规范
1. 所有提示词强调冷暖对比与体积光。
2. 人物面部保持写实质感。
`;
    const parsed = parseSkillMarkdown(input);
    assert.equal(parsed.name, "电影级冷峻色调规则");
    assert.equal(parsed.description, "保持低饱和冷蓝阴影与高对比戏剧光影");
    assert.equal(parsed.targetType, "general");
    assert.equal(parsed.skillMode, "rule");
    assert.equal(parsed.aspectRatio, "21:9");
    assert.equal(parsed.workflowId, "cinematic-cold");
    assert.match(parsed.systemPrompt, /所有提示词强调冷暖对比与体积光/);
});

test("parseSkillMarkdown supports plain markdown with heading and defaults", () => {
    const input = `# 悬疑反转分镜规范

每集结尾必须留有一个情绪或信息钩子。`;
    const parsed = parseSkillMarkdown(input, { targetType: "canvas", skillMode: "rule" });
    assert.equal(parsed.name, "悬疑反转分镜规范");
    assert.equal(parsed.targetType, "canvas");
    assert.equal(parsed.skillMode, "rule");
    assert.equal(parsed.aspectRatio, "16:9");
    assert.equal(parsed.workflowId, undefined);
    assert.match(parsed.systemPrompt, /情绪或信息钩子/);
});

test("formatSkillMarkdown round-trips cleanly through parseSkillMarkdown", () => {
    const markdown = formatSkillMarkdown({
        name: "分镜构图规范",
        description: "优先中近景与过肩镜头",
        targetType: "canvas",
        skillMode: "rule",
        aspectRatio: "16:9",
        systemPrompt: "优先使用过肩镜头建立人物空间关系。",
    });
    const parsed = parseSkillMarkdown(markdown);
    assert.equal(parsed.name, "分镜构图规范");
    assert.equal(parsed.description, "优先中近景与过肩镜头");
    assert.equal(parsed.targetType, "canvas");
    assert.equal(parsed.skillMode, "rule");
    assert.equal(parsed.systemPrompt, "优先使用过肩镜头建立人物空间关系。");
});
