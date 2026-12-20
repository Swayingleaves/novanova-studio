import assert from "node:assert/strict";
import test from "node:test";

import type { ReferenceImage } from "@/features/generation/types/image";
import {
    findEmptyFirstLastFrameSlots,
    normalizeReferencesForFirstLastFrame,
    readFirstLastFrameSlots,
    setFirstLastFrameSlot,
} from "./first-last-frame-slots";

function img(id: string, frameRole?: "first" | "last"): ReferenceImage {
    return {
        id,
        name: `${id}.png`,
        type: "image/png",
        dataUrl: `https://example.com/${id}.png`,
        ...(frameRole ? { frameRole } : {}),
    };
}

test("空列表读取为空槽且两个空槽按先首帧后尾帧返回", () => {
    assert.deepEqual(readFirstLastFrameSlots([]), { first: null, last: null });
    assert.deepEqual(findEmptyFirstLastFrameSlots([]), ["first", "last"]);
});

test("先上传尾帧不串位，补传首帧后保持 [首帧, 尾帧] 顺序", () => {
    const afterLast = setFirstLastFrameSlot([], "last", img("b"));
    assert.equal(afterLast.length, 1);
    assert.equal(afterLast[0].id, "b");
    assert.equal(afterLast[0].frameRole, "last");
    assert.deepEqual(readFirstLastFrameSlots(afterLast), {
        first: null,
        last: img("b", "last"),
    });
    assert.deepEqual(findEmptyFirstLastFrameSlots(afterLast), ["first"]);

    const afterFirst = setFirstLastFrameSlot(afterLast, "first", img("a"));
    assert.deepEqual(afterFirst.map((item) => [item.id, item.frameRole]), [
        ["a", "first"],
        ["b", "last"],
    ]);
    assert.deepEqual(findEmptyFirstLastFrameSlots(afterFirst), []);
});

test("删除首帧后尾帧仍留在尾帧槽位", () => {
    const both = [img("a", "first"), img("b", "last")];
    const remaining = setFirstLastFrameSlot(both, "first", null);
    assert.deepEqual(remaining, [img("b", "last")]);
    assert.deepEqual(readFirstLastFrameSlots(remaining), {
        first: null,
        last: img("b", "last"),
    });
    assert.deepEqual(findEmptyFirstLastFrameSlots(remaining), ["first"]);
});

test("未携带 frameRole 的数组归一化时按顺序分配首尾帧并截断超出 2 张的图片", () => {
    const normalized = normalizeReferencesForFirstLastFrame([img("a"), img("b"), img("c")]);
    assert.deepEqual(normalized, [img("a", "first"), img("b", "last")]);
});
