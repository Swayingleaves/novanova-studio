import assert from "node:assert/strict";
import test from "node:test";
import * as Three from "three";

import type { CanvasDirectorDeskObject } from "@/features/canvas/types";
import { DIRECTOR_DESK_SCENE_PRESETS, createDirectorDeskScene, directorDeskSceneBounds, placeDirectorDeskScene } from "./director-desk-scenes";

test("每种内置布景都有可站立的地面和高于人的构件", () => {
    for (const preset of DIRECTOR_DESK_SCENE_PRESETS) {
        const group = createDirectorDeskScene(preset.id);
        const box = new Three.Box3().setFromObject(group);
        const size = box.getSize(new Three.Vector3());
        assert.ok(group.children.length >= 8, preset.id);
        assert.ok(size.x > 4 && size.z > 4, preset.id);
        assert.ok(size.y > 1.6, preset.id);
        assert.ok(box.min.y >= -0.01, preset.id);
    }
});

function placed(kind: CanvasDirectorDeskObject["kind"], x: number, z: number, id: string = kind, scenePreset?: CanvasDirectorDeskObject["scenePreset"]): Pick<CanvasDirectorDeskObject, "id" | "kind" | "scenePreset" | "transform"> {
    return { id, kind, ...(scenePreset ? { scenePreset } : {}), transform: { position: { x, y: 0, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } } };
}

function covers(preset: CanvasDirectorDeskObject["scenePreset"], position: { x: number; z: number }, point: { x: number; z: number }): boolean {
    const bounds = directorDeskSceneBounds(preset || "street");
    return point.x > position.x + bounds.minX && point.x < position.x + bounds.maxX && point.z > position.z + bounds.minZ && point.z < position.z + bounds.maxZ;
}

test("新场景落在附近空地，不压住已有的人或布景", () => {
    const empty = placeDirectorDeskScene([placed("ground", 0, 0)], "home");
    const home = directorDeskSceneBounds("home");
    assert.ok(Math.abs(empty.x + (home.minX + home.maxX) / 2) < 0.01);
    assert.ok(Math.abs(empty.z + (home.minZ + home.maxZ) / 2) < 0.01);

    const besideCharacter = placeDirectorDeskScene([placed("character", 0, 0, "actor")], "street", "actor");
    assert.equal(covers("street", besideCharacter, { x: 0, z: 0 }), false);

    const besideStreet = placeDirectorDeskScene([placed("scene", 0, 0, "street-1", "street")], "home");
    const street = directorDeskSceneBounds("street");
    const next = directorDeskSceneBounds("home");
    const separated = besideStreet.x + next.maxX < street.minX || besideStreet.x + next.minX > street.maxX || besideStreet.z + next.maxZ < street.minZ || besideStreet.z + next.minZ > street.maxZ;
    assert.equal(separated, true);
    const streetCenter = { x: (street.minX + street.maxX) / 2, z: (street.minZ + street.maxZ) / 2 };
    const homeCenter = { x: besideStreet.x + (next.minX + next.maxX) / 2, z: besideStreet.z + (next.minZ + next.maxZ) / 2 };
    assert.ok(Math.hypot(homeCenter.x - streetCenter.x, homeCenter.z - streetCenter.z) < 24);
});
