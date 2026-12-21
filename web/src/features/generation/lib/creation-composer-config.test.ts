import assert from "node:assert/strict";
import test from "node:test";

import {
    ALL_COMPOSER_COMPONENT_KEYS,
    creationComposerConfigSignature,
    defaultCreationComposerModuleConfig,
    isComposerComponentEnabled,
    mergeCreationComposerConfigs,
    orderedLeftComposerComponentKeys,
    resolveEffectiveCreationMode,
    toSaveCreationComposerConfigInput,
} from "./creation-composer-config.ts";

test("默认配置包含全部 7 个组件且全部启用、默认模式为 agent", () => {
    const config = defaultCreationComposerModuleConfig("image");

    assert.equal(config.moduleKey, "image");
    assert.equal(config.defaultCreationMode, "agent");
    assert.deepEqual(
        config.items.map((item) => item.componentKey),
        [...ALL_COMPOSER_COMPONENT_KEYS],
    );
    assert.ok(config.items.every((item) => item.enabled));
});

test("mergeCreationComposerConfigs 补齐缺失模块与组件并保持左侧排序", () => {
    const merged = mergeCreationComposerConfigs([
        {
            moduleKey: "image",
            defaultCreationMode: "chat",
            items: [
                { componentKey: "assets", enabled: false, sortOrder: 0 },
                { componentKey: "style", enabled: true, sortOrder: 1 },
                { componentKey: "mode", enabled: false, sortOrder: 2 },
            ],
        },
    ]);

    assert.equal(merged.image.defaultCreationMode, "chat");
    assert.deepEqual(
        orderedLeftComposerComponentKeys(merged.image),
        ["assets", "style", "skill", "upload", "prompt-library"],
    );
    assert.equal(isComposerComponentEnabled(merged.image, "assets"), false);
    assert.equal(isComposerComponentEnabled(merged.image, "style"), true);
    assert.equal(isComposerComponentEnabled(merged.image, "mode"), false);
    assert.equal(isComposerComponentEnabled(merged.image, "optimize-prompt"), true);
    assert.equal(merged.video.defaultCreationMode, "agent");
    assert.equal(merged.homepage.items.length, ALL_COMPOSER_COMPONENT_KEYS.length);
});

test("隐藏 mode 时忽略用户本地偏好并强制返回默认锁定模式", () => {
    const visibleModeConfig = defaultCreationComposerModuleConfig("image");
    assert.equal(resolveEffectiveCreationMode("chat", visibleModeConfig), "chat");
    assert.equal(resolveEffectiveCreationMode("agent", visibleModeConfig), "agent");

    const hiddenChatConfig = mergeCreationComposerConfigs([
        {
            moduleKey: "image",
            defaultCreationMode: "chat",
            items: [{ componentKey: "mode", enabled: false, sortOrder: 0 }],
        },
    ]).image;
    assert.equal(resolveEffectiveCreationMode("agent", hiddenChatConfig), "chat");

    const hiddenAgentConfig = mergeCreationComposerConfigs([
        {
            moduleKey: "image",
            defaultCreationMode: "agent",
            items: [{ componentKey: "mode", enabled: false, sortOrder: 0 }],
        },
    ]).image;
    assert.equal(resolveEffectiveCreationMode("chat", hiddenAgentConfig), "agent");
});

test("签名与保存输入转换保持确定性", () => {
    const a = defaultCreationComposerModuleConfig("homepage");
    const b = defaultCreationComposerModuleConfig("homepage");
    assert.equal(creationComposerConfigSignature(a), creationComposerConfigSignature(b));

    const payload = toSaveCreationComposerConfigInput({
        ...a,
        items: a.items.map((item) =>
            item.componentKey === "skill" ? { ...item, enabled: false } : item,
        ),
    });
    assert.equal(payload.moduleKey, "homepage");
    assert.equal(payload.items.find((item) => item.componentKey === "skill")?.enabled, false);
});
