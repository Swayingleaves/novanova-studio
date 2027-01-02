import assert from "node:assert/strict";
import test from "node:test";

import { MediaSizeLimitError, readResponseBlobWithLimit } from "./server-media.ts";

test("readResponseBlobWithLimit 在 Content-Length 超限时立即取消流并抛出 MediaSizeLimitError", async () => {
    let canceled = false;
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(new Uint8Array(10));
        },
        cancel() {
            canceled = true;
        },
    });
    const response = new Response(stream, {
        headers: { "content-length": "250", "content-type": "image/png" },
    });

    await assert.rejects(
        () => readResponseBlobWithLimit(response, 100),
        (error: unknown) => {
            assert.ok(error instanceof MediaSizeLimitError);
            assert.equal(error.maxBytes, 100);
            assert.equal(error.actualBytes, 250);
            return true;
        },
    );
    assert.equal(canceled, true);
});

test("readResponseBlobWithLimit 在分块流累计超限时立即取消 reader 并抛出 MediaSizeLimitError", async () => {
    let canceled = false;
    let chunkIndex = 0;
    const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
            chunkIndex += 1;
            controller.enqueue(new Uint8Array(40));
            if (chunkIndex >= 5) controller.close();
        },
        cancel() {
            canceled = true;
        },
    });
    const response = new Response(stream, {
        headers: { "content-type": "application/octet-stream" },
    });

    await assert.rejects(
        () => readResponseBlobWithLimit(response, 100),
        (error: unknown) => {
            assert.ok(error instanceof MediaSizeLimitError);
            assert.equal(error.maxBytes, 100);
            assert.equal(error.actualBytes, 120);
            return true;
        },
    );
    assert.equal(canceled, true);
});

test("readResponseBlobWithLimit 在 AbortSignal 已取消时抛出 AbortError", async () => {
    const controller = new AbortController();
    controller.abort();
    const response = new Response(new Uint8Array(10));

    await assert.rejects(
        () => readResponseBlobWithLimit(response, 100, controller.signal),
        (error: unknown) => error instanceof Error && error.name === "AbortError",
    );
});
