import assert from "node:assert/strict";
import test from "node:test";

import { IMAGE_ANGLE_PRESETS, imageAngleFrameTilt, nudgeImageAngle, projectImageAngleCamera } from "./canvas-image-angle.ts";

test("预设机位和截图里的滑杆一致", () => {
    assert.deepEqual(IMAGE_ANGLE_PRESETS.custom, { preset: "custom", azimuth: 180, elevation: 0, scale: "medium" });
    assert.deepEqual(IMAGE_ANGLE_PRESETS.fisheye, { preset: "fisheye", azimuth: 0, elevation: 30, scale: "close" });
    assert.deepEqual(IMAGE_ANGLE_PRESETS.tilt, { preset: "tilt", azimuth: 45, elevation: -30, scale: "medium" });
    assert.deepEqual(IMAGE_ANGLE_PRESETS.frontHigh, { preset: "frontHigh", azimuth: 0, elevation: 60, scale: "medium" });
    assert.deepEqual(IMAGE_ANGLE_PRESETS.frontLow, { preset: "frontLow", azimuth: 0, elevation: -30, scale: "medium" });
    assert.deepEqual(IMAGE_ANGLE_PRESETS.wideHigh, { preset: "wideHigh", azimuth: 45, elevation: 30, scale: "wide" });
    assert.deepEqual(IMAGE_ANGLE_PRESETS.back, { preset: "back", azimuth: 180, elevation: 0, scale: "medium" });
});

test("摄像机按环绕和俯仰落到球体上的对应位置", () => {
    const high = projectImageAngleCamera(IMAGE_ANGLE_PRESETS.frontHigh);
    assert.ok(high.y > 0.7 && Math.abs(high.x) < 0.05);
    const low = projectImageAngleCamera(IMAGE_ANGLE_PRESETS.frontLow);
    assert.ok(low.y < -0.4 && Math.abs(low.x) < 0.05);
    const tilt = projectImageAngleCamera(IMAGE_ANGLE_PRESETS.tilt);
    assert.ok(tilt.x > 0.4 && tilt.y < -0.3);
    const wide = projectImageAngleCamera(IMAGE_ANGLE_PRESETS.wideHigh);
    assert.ok(wide.x > tilt.x * 0.8 && wide.y > 0.3);
    const back = projectImageAngleCamera(IMAGE_ANGLE_PRESETS.back);
    assert.ok(back.z < 0 && Math.abs(back.x) < 0.05);
    assert.ok(Math.hypot(wide.x, wide.y, wide.z) > Math.hypot(...Object.values(projectImageAngleCamera(IMAGE_ANGLE_PRESETS.fisheye))));
});

test("微调机位会切回自定义并限制在滑杆范围内", () => {
    assert.deepEqual(nudgeImageAngle(IMAGE_ANGLE_PRESETS.frontHigh, 15, 40), { preset: "custom", azimuth: 15, elevation: 90, scale: "medium" });
    assert.equal(imageAngleFrameTilt(IMAGE_ANGLE_PRESETS.tilt), -14);
    assert.equal(imageAngleFrameTilt(IMAGE_ANGLE_PRESETS.custom), 0);
});
