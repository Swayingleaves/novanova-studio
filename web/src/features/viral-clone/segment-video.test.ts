import assert from "node:assert/strict";
import test from "node:test";
import { computeViralCloneSegments } from "./segment-video.ts";

test("computeViralCloneSegments preserves real fast cuts without greedy merging to 15s", () => {
    const cuts = [3000, 6200, 9100, 12000];
    const segments = computeViralCloneSegments(14800, cuts, true, 12, 15);
    assert.equal(segments.length, 5);
    assert.equal(segments[0].startMs, 0);
    assert.equal(segments[0].endMs, 3000);
    assert.equal(segments[4].startMs, 12000);
    assert.equal(segments[4].endMs, 14800);
    for (let i = 0; i < segments.length; i += 1) {
        assert.equal(segments[i].shotIndex, i + 1);
    }
});

test("computeViralCloneSegments merges segments shorter than 1500ms into shorter neighbor", () => {
    // 0-1000 (short) -> merges into 1000-4000 => 0-4000
    // 4000-4900 (short) -> left=4000, right=4900-10000=5100 => merges left => 0-4900
    const segments = computeViralCloneSegments(10000, [1000, 4000, 4900], true, 12, 15);
    assert.equal(segments.length, 2);
    assert.deepEqual(
        segments.map((s) => [s.startMs, s.endMs]),
        [
            [0, 4900],
            [4900, 10000],
        ],
    );
});

test("computeViralCloneSegments splits segments exceeding maxShotDuration and enforces maxShots", () => {
    const splitLong = computeViralCloneSegments(28000, [], true, 12, 15);
    assert.equal(splitLong.length, 2);
    assert.equal(splitLong[0].endMs, 14000);
    assert.equal(splitLong[1].endMs, 28000);

    const capped = computeViralCloneSegments(20000, [2500, 5000, 7500, 10000, 12500, 15000, 17500], true, 4, 15);
    assert.equal(capped.length, 4);
    assert.equal(capped[0].startMs, 0);
    assert.equal(capped[3].endMs, 20000);
});
