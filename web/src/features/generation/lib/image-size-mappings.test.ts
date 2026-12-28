import assert from "node:assert/strict";
import test from "node:test";
import { cloneImageSizeMappings, IMAGE_ASPECT_RATIOS, normalizeImageSizeMappings } from "./image-size-mappings";

test("默认尺寸严格对应最终13种比例与四档像素，比例顺序保持一致", () => {
    const expected = [
        ["1:1", "1024x1024", "2048x2048", "2880x2880", "5760x5760"],
        ["1:2", "512x1024", "1024x2048", "1648x3296", "3296x6592"],
        ["2:1", "1024x512", "2048x1024", "3296x1648", "6592x3296"],
        ["9:16", "720x1280", "1152x2048", "2160x3840", "4320x7680"],
        ["16:9", "1280x720", "2048x1152", "3840x2160", "7680x4320"],
        ["3:4", "864x1152", "1536x2048", "2448x3264", "4896x6528"],
        ["4:3", "1152x864", "2048x1536", "3264x2448", "6528x4896"],
        ["3:2", "1536x1024", "2400x1600", "3456x2304", "6912x4608"],
        ["2:3", "1024x1536", "1600x2400", "2304x3456", "4608x6912"],
        ["5:4", "1120x896", "2240x1792", "3200x2560", "6400x5120"],
        ["4:5", "896x1120", "1792x2240", "2560x3200", "5120x6400"],
        ["21:9", "1344x576", "2016x864", "3808x1632", "7616x3264"],
        ["9:21", "576x1344", "864x2016", "1632x3808", "3264x7616"],
    ];
    assert.deepEqual(IMAGE_ASPECT_RATIOS, expected.map(([ratio]) => ratio));
    const defaults = cloneImageSizeMappings();
    for (const [ratio, first, second, fourth, eighth] of expected) {
        assert.deepEqual(defaults[ratio], { "1K": first, "2K": second, "4K": fourth, "8K": eighth });
    }
});

test("模型尺寸表深拷贝且恢复默认不会影响其他模型", () => {
    const first = cloneImageSizeMappings();
    const second = cloneImageSizeMappings();
    first["1:1"]["4K"] = "4096x4096";
    assert.equal(second["1:1"]["4K"], "2880x2880");
    assert.equal(cloneImageSizeMappings()["1:1"]["4K"], "2880x2880");
    assert.equal(cloneImageSizeMappings(first)["1:1"]["4K"], "4096x4096");
});

test("自定义尺寸可规范化乘号，支持8K且未填档位保持未配置", () => {
    const mappings = normalizeImageSizeMappings({ "1:1": { "1K": " 1024 × 1024 ", "2K": "2048 X 2048", "4K": "", "8K": "8192 × 8192" } });
    assert.deepEqual(mappings, { "1:1": { "1K": "1024x1024", "2K": "2048x2048", "8K": "8192x8192" } });
    assert.deepEqual(normalizeImageSizeMappings({}), {});
    for (const pixels of ["0x1024", "-1x1024", "1.5x1024", "1024", "1024:1024"]) {
        assert.throws(() => normalizeImageSizeMappings({ "1:1": { "4K": pixels } }));
    }
});
