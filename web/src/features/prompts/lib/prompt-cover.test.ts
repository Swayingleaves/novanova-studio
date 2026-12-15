import assert from "node:assert/strict";
import test from "node:test";

import { canShowPromptImage } from "./prompt-cover.ts";

const origin = "https://studio.example";

test("仅用本地封面时不请求外站图片，保留本地路径与同源图片", () => {
    for (const url of ["https://raw.githubusercontent.com/a/b/demo.jpg", "//pbs.twimg.com/media/demo", "https://studio.example.net/file"]) {
        assert.equal(canShowPromptImage(url, true, origin), false);
        assert.equal(canShowPromptImage(url, false, origin), true);
    }
    assert.equal(canShowPromptImage("/covers/1.webp", true, origin), true);
    assert.equal(canShowPromptImage(origin + "/my-cover.png", true, origin), true);
});

test("空封面始终展示本地标题，异常外链不发请求", () => {
    assert.equal(canShowPromptImage("", false, origin), false);
    assert.equal(canShowPromptImage(" ", true, origin), false);
    assert.equal(canShowPromptImage("https://[broken", true, origin), false);
});
