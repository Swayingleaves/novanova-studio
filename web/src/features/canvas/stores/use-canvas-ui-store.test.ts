import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import {
    PROMPT_EDITOR_DEFAULT_HEIGHT,
    PROMPT_EDITOR_HEIGHT_KEY,
    PROMPT_EDITOR_MAX_HEIGHT,
    PROMPT_EDITOR_MIN_HEIGHT,
    clampPromptEditorHeight,
    readStoredPromptEditorHeight,
    useCanvasUiStore,
} from "./use-canvas-ui-store.ts";

function installMockLocalStorage(t: TestContext, initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const mockLocalStorage = {
        getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
        setItem: (key: string, value: string) => {
            store.set(key, String(value));
        },
        removeItem: (key: string) => {
            store.delete(key);
        },
        clear: () => {
            store.clear();
        },
    };
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: mockLocalStorage },
    });
    t.after(() => {
        if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
        else Reflect.deleteProperty(globalThis, "window");
        useCanvasUiStore.setState({ promptDraftsByNodeId: {}, promptEditorHeight: PROMPT_EDITOR_DEFAULT_HEIGHT });
    });
    return store;
}

test("按节点 ID 独立保存提示词草稿，并支持保留主动清空后的空字符串", (t) => {
    installMockLocalStorage(t);
    const { setPromptDraft, clearPromptDraft } = useCanvasUiStore.getState();

    setPromptDraft("node-a", "修改背景为暖色阳光");
    setPromptDraft("node-b", "把标题改得更简洁");
    assert.equal(useCanvasUiStore.getState().promptDraftsByNodeId["node-a"], "修改背景为暖色阳光");
    assert.equal(useCanvasUiStore.getState().promptDraftsByNodeId["node-b"], "把标题改得更简洁");

    setPromptDraft("node-a", "");
    assert.equal(useCanvasUiStore.getState().promptDraftsByNodeId["node-a"], "");
    assert.equal(useCanvasUiStore.getState().promptDraftsByNodeId["node-c"], undefined);

    clearPromptDraft("node-a");
    assert.equal("node-a" in useCanvasUiStore.getState().promptDraftsByNodeId, false);
    assert.equal(useCanvasUiStore.getState().promptDraftsByNodeId["node-b"], "把标题改得更简洁");
});

test("clampPromptEditorHeight 限制在最小和最大高度之间并取整", () => {
    assert.equal(clampPromptEditorHeight(40), PROMPT_EDITOR_MIN_HEIGHT);
    assert.equal(clampPromptEditorHeight(999), PROMPT_EDITOR_MAX_HEIGHT);
    assert.equal(clampPromptEditorHeight(245.6), 246);
    assert.equal(clampPromptEditorHeight(Number.NaN), PROMPT_EDITOR_DEFAULT_HEIGHT);
});

test("setPromptEditorHeight 持久化到 localStorage 且 readStoredPromptEditorHeight 过滤非法值", (t) => {
    const store = installMockLocalStorage(t);

    useCanvasUiStore.getState().setPromptEditorHeight(312.4);
    assert.equal(useCanvasUiStore.getState().promptEditorHeight, 312);
    assert.equal(store.get(PROMPT_EDITOR_HEIGHT_KEY), "312");
    assert.equal(readStoredPromptEditorHeight(), 312);

    store.set(PROMPT_EDITOR_HEIGHT_KEY, "invalid");
    assert.equal(readStoredPromptEditorHeight(), PROMPT_EDITOR_DEFAULT_HEIGHT);

    store.set(PROMPT_EDITOR_HEIGHT_KEY, "999");
    assert.equal(readStoredPromptEditorHeight(), PROMPT_EDITOR_DEFAULT_HEIGHT);

    store.set(PROMPT_EDITOR_HEIGHT_KEY, "");
    assert.equal(readStoredPromptEditorHeight(), PROMPT_EDITOR_DEFAULT_HEIGHT);
});

test("clearAllPromptDrafts 清空全部草稿，且 setPromptEditorHeight 相等时短路不重复写入", (t) => {
    const store = installMockLocalStorage(t);
    let writeCount = 0;
    const originalSetItem = window.localStorage.setItem;
    window.localStorage.setItem = (key: string, value: string) => {
        writeCount += 1;
        originalSetItem(key, value);
    };

    const state = useCanvasUiStore.getState();
    state.setPromptDraft("node-1", "草稿1");
    state.setPromptDraft("node-2", "草稿2");
    state.clearAllPromptDrafts();
    assert.deepEqual(useCanvasUiStore.getState().promptDraftsByNodeId, {});

    state.setPromptEditorHeight(260);
    state.setPromptEditorHeight(260);
    assert.equal(writeCount, 1);
    assert.equal(store.get(PROMPT_EDITOR_HEIGHT_KEY), "260");
});

test("localStorage 异常与 SSR 环境均安全回退默认高度", (t) => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    t.after(() => {
        if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
        else Reflect.deleteProperty(globalThis, "window");
        useCanvasUiStore.setState({ promptEditorHeight: PROMPT_EDITOR_DEFAULT_HEIGHT });
    });

    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: undefined,
    });
    assert.equal(readStoredPromptEditorHeight(), PROMPT_EDITOR_DEFAULT_HEIGHT);

    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            localStorage: {
                getItem: () => {
                    throw new Error("SecurityError");
                },
                setItem: () => {
                    throw new Error("QuotaExceededError");
                },
            },
        },
    });
    assert.equal(readStoredPromptEditorHeight(), PROMPT_EDITOR_DEFAULT_HEIGHT);
    assert.doesNotThrow(() => useCanvasUiStore.getState().setPromptEditorHeight(300));
    assert.equal(useCanvasUiStore.getState().promptEditorHeight, 300);
});
