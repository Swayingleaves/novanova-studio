import type { TranslationKey } from "@/features/locale/translate";
import type { CanvasDirectorDeskObject, CanvasDirectorDeskScenePreset } from "@/features/canvas/types";
import * as Three from "three";

/** 内置布景清单。顺序即添加菜单的顺序。 */
export const DIRECTOR_DESK_SCENE_PRESETS: Array<{ id: CanvasDirectorDeskScenePreset; label: TranslationKey }> = [
    { id: "street", label: "directorDesk.sceneStreet" },
    { id: "home", label: "directorDesk.sceneHome" },
    { id: "courtyard", label: "directorDesk.sceneCourtyard" },
    { id: "hospital", label: "directorDesk.sceneHospital" },
    { id: "school", label: "directorDesk.sceneSchool" },
    { id: "concert", label: "directorDesk.sceneConcert" },
    { id: "office", label: "directorDesk.sceneOffice" },
];

/** 按底面摆盒子，薄片不投射阴影，避免地面把自己压暗。 */
class SceneKit {
    readonly group = new Three.Group();
    private materials = new Map<string, Three.MeshStandardMaterial>();

    private material(color: number, opacity = 1, emissive = 0): Three.MeshStandardMaterial {
        const key = `${color}:${opacity}:${emissive}`;
        const existing = this.materials.get(key);
        if (existing) return existing;
        const material = new Three.MeshStandardMaterial({
            color, roughness: emissive ? 0.4 : 0.82, metalness: 0.04,
            transparent: opacity < 1, opacity, emissive, emissiveIntensity: emissive ? 0.85 : 0,
        });
        this.materials.set(key, material);
        return material;
    }

    box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, opacity = 1, emissive = 0): Three.Mesh {
        const mesh = new Three.Mesh(new Three.BoxGeometry(w, h, d), this.material(color, opacity, emissive));
        mesh.position.set(x, y + h / 2, z);
        mesh.castShadow = h > 0.12;
        mesh.receiveShadow = true;
        mesh.userData.floor = h <= 0.12;
        this.group.add(mesh);
        return mesh;
    }

    pole(x: number, y: number, z: number, radius: number, height: number, color: number, emissive = 0): void {
        const mesh = new Three.Mesh(new Three.CylinderGeometry(radius, radius, height, 8), this.material(color, 1, emissive));
        mesh.position.set(x, y + height / 2, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
    }

    ball(x: number, y: number, z: number, radius: number, color: number): void {
        const mesh = new Three.Mesh(new Three.SphereGeometry(radius, 12, 8), this.material(color));
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
    }
}

/** 朝街的楼：窗户贴在朝向马路的那一面。 */
function building(kit: SceneKit, x: number, z: number, depth: number, width: number, height: number, color: number, face: 1 | -1): void {
    kit.box(x, 0.08, z, depth, height, width, color);
    const faceX = x + face * (depth / 2 + 0.03);
    const rows = Math.max(1, Math.floor((height - 1.1) / 1.45));
    for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < 2; column += 1) {
            kit.box(faceX, 1.15 + row * 1.45, z + (column - 0.5) * width * 0.38, 0.05, 0.78, 0.62, row % 2 === 0 ? 0x9ed4ea : 0x234056);
        }
    }
}

function car(kit: SceneKit, x: number, z: number, color: number): void {
    kit.box(x, 0.06, z, 1.7, 0.42, 3.3, color);
    kit.box(x, 0.48, z - 0.1, 1.5, 0.5, 1.6, color);
    kit.box(x, 0.58, z - 0.1, 1.32, 0.32, 1.35, 0xb7e2f2);
}

function lamp(kit: SceneKit, x: number, z: number): void {
    kit.pole(x, 0.08, z, 0.05, 3.2, 0x2a2e34);
    kit.box(x, 3.2, z, 0.62, 0.1, 0.28, 0x2a2e34);
    kit.box(x, 3.12, z, 0.42, 0.05, 0.16, 0xffe7a8, 1, 0xffe7a8);
}

function street(kit: SceneKit): void {
    kit.box(0, 0, -1, 4.4, 0.04, 11, 0x3c4148);
    kit.box(-3.05, 0, -1, 1.7, 0.08, 11, 0xb7b1a4);
    kit.box(3.05, 0, -1, 1.7, 0.08, 11, 0xb7b1a4);
    for (let index = -2; index <= 2; index += 1) kit.box(0, 0.04, -1 + index * 1.7, 0.12, 0.012, 0.7, 0xe6d36a);
    for (let index = -2; index <= 2; index += 1) kit.box(index * 0.62, 0.045, 1.4, 0.32, 0.012, 2.2, 0xf2f2ee);
    building(kit, -5.3, -3.6, 3.2, 3.4, 5.2, 0xc46b4e, 1);
    building(kit, -5.15, -0.4, 3, 3.2, 7.6, 0xded6c8, 1);
    building(kit, -5.4, 2.8, 3.3, 3.4, 4, 0x6f8ea8, 1);
    building(kit, 5.3, -3.5, 3.2, 3.2, 6.6, 0x8c6a52, -1);
    building(kit, 5.2, -0.2, 3, 3.4, 4.4, 0xd7c7a4, -1);
    building(kit, 5.45, 2.9, 3.3, 3.2, 5.6, 0x5d6b78, -1);
    kit.box(-3.55, 2.6, -0.4, 1.1, 0.08, 2.4, 0xb33a3a);
    car(kit, 0.8, 0.4, 0xb33a3a);
    car(kit, -0.75, -2.6, 0x2c5f96);
    lamp(kit, -2.55, -3.2);
    lamp(kit, 2.55, 2.4);
    kit.box(2.5, 0.08, -1.4, 0.42, 0.42, 1.2, 0x6d5844);
    kit.box(2.5, 0.48, -1.4, 0.38, 0.08, 1.1, 0x8a6a42);
}

function home(kit: SceneKit): void {
    kit.box(0, 0, -1, 8, 0.05, 6.4, 0xd7c4a8);
    kit.box(0, 0, -4.15, 8, 2.8, 0.16, 0xf3efe6);
    kit.box(-3.92, 0, -1, 0.16, 2.8, 6.4, 0xf3efe6);
    kit.box(3.92, 0, -2.7, 0.16, 2.8, 3, 0xf3efe6);
    kit.box(3.92, 0, 0.9, 0.16, 2.8, 2.2, 0xf3efe6);
    kit.box(3.92, 2.15, -0.7, 0.16, 0.65, 1.6, 0xf3efe6);
    kit.box(3.92, 0, -0.7, 0.16, 0.85, 1.6, 0xf3efe6);
    kit.box(3.78, 0.9, -0.7, 0.04, 1.15, 1.35, 0xb7e2f2, 0.55);
    kit.box(0, 0.05, -0.4, 3.2, 0.02, 2.2, 0xa34b45);
    kit.box(0, 0.07, 0.35, 2.2, 0.42, 0.85, 0x5e6d7a);
    kit.box(0, 0.49, 0.15, 2.2, 0.28, 0.7, 0x5e6d7a);
    kit.box(-0.7, 0.72, 0.15, 0.45, 0.16, 0.4, 0xc46b4e);
    kit.box(0.55, 0.72, 0.15, 0.4, 0.16, 0.38, 0xd8c07a);
    kit.box(0, 0.07, -1.15, 1.05, 0.32, 0.6, 0x8a6244);
    kit.box(0, 0.39, -3.95, 1.5, 0.55, 0.28, 0x2a3038);
    kit.box(0, 0.94, -3.95, 1.35, 0.72, 0.08, 0x121820);
    kit.box(-3.7, 0, -2.6, 0.32, 1.7, 1.3, 0x8a6244);
    for (let shelf = 0; shelf < 3; shelf += 1) kit.box(-3.52, 0.35 + shelf * 0.45, -2.6, 0.06, 0.18, 1.05, shelf === 1 ? 0xc46b4e : 0x3d6ea8);
    kit.pole(-3.2, 0.05, 1.5, 0.16, 0.28, 0xc47a4a);
    kit.ball(-3.2, 0.7, 1.5, 0.32, 0x3f7a45);
    kit.pole(2.4, 0.05, 1.6, 0.04, 1.35, 0xcbbba4);
    kit.box(2.4, 1.35, 1.6, 0.42, 0.08, 0.42, 0xf2efe6, 1, 0xfff1c9);
}

function courtyard(kit: SceneKit): void {
    kit.box(0, 0, 0, 11, 0.05, 11, 0x6f8f55);
    kit.box(0, 0.05, 0.4, 1.6, 0.03, 9.2, 0xcbb892);
    kit.box(0, 0, -5.4, 11, 1.15, 0.28, 0xd8d0c2);
    kit.box(-5.4, 0, 0, 0.28, 1.15, 11, 0xd8d0c2);
    kit.box(5.4, 0, 0, 0.28, 1.15, 11, 0xd8d0c2);
    kit.box(-3.4, 0, 5.4, 4.2, 1.15, 0.28, 0xd8d0c2);
    kit.box(3.4, 0, 5.4, 4.2, 1.15, 0.28, 0xd8d0c2);
    kit.box(-1.15, 0.7, 5.4, 0.12, 1.5, 0.12, 0x6a5340);
    kit.box(1.15, 0.7, 5.4, 0.12, 1.5, 0.12, 0x6a5340);
    kit.pole(-2.4, 0.05, -1.2, 0.16, 1.5, 0x6b4a32);
    kit.ball(-2.4, 2.15, -1.2, 0.85, 0x3e7a3a);
    kit.ball(-2.05, 2.45, -0.85, 0.55, 0x4e8f46);
    for (const x of [-1.5, 1.5]) {
        kit.pole(x, 0.05, -3.3, 0.08, 2.1, 0x7a5a3a);
        kit.pole(x, 0.05, -1.5, 0.08, 2.1, 0x7a5a3a);
    }
    kit.box(0, 2.15, -2.4, 3.6, 0.16, 2.4, 0x8c4d3a);
    kit.box(0, 2.31, -2.4, 3.1, 0.1, 1.9, 0xa35b42);
    kit.box(2.3, 0.05, 1.6, 0.45, 0.42, 1.3, 0x6d5844);
    kit.box(-4.6, 0.05, -2, 0.7, 0.35, 2.2, 0x8a5a3a);
    kit.ball(-4.6, 0.6, -2.5, 0.22, 0xd24b5a);
    kit.ball(-4.6, 0.58, -1.6, 0.2, 0xf0d35a);
}

function hospital(kit: SceneKit): void {
    kit.box(0, 0, -0.6, 9, 0.05, 8, 0xe4eef2);
    kit.box(0, 0.05, -0.6, 0.35, 0.012, 7.2, 0x3d8fbf);
    kit.box(0, 0, -4.55, 9, 2.9, 0.16, 0xf7f8f6);
    kit.box(-4.45, 0, -0.6, 0.16, 2.9, 8, 0xf7f8f6);
    kit.box(4.45, 0, -0.6, 0.16, 2.9, 8, 0xf7f8f6);
    kit.box(0, 1.55, -4.4, 0.16, 0.72, 0.16, 0xd64545);
    kit.box(0, 1.78, -4.4, 0.16, 0.18, 0.72, 0xd64545);
    kit.box(-2.3, 0.05, -3.3, 2.2, 0.95, 0.7, 0xd5dde3);
    kit.box(-2.3, 1, -3.3, 0.7, 0.45, 0.05, 0x243038);
    kit.box(-1.6, 0.05, -0.2, 0.95, 0.45, 2.1, 0xd8dee4);
    kit.box(-1.6, 0.5, -0.2, 0.85, 0.18, 1.9, 0xf7fbfc);
    kit.box(-1.6, 0.68, -1, 0.4, 0.1, 0.28, 0x7eb6d6);
    kit.box(-2.15, 0.5, -1.05, 0.08, 0.55, 0.7, 0xd8dee4);
    kit.pole(-0.85, 0.05, -0.9, 0.03, 1.6, 0xc5ced6);
    kit.box(-0.85, 1.55, -0.9, 0.16, 0.22, 0.16, 0xd64545);
    for (let index = 0; index < 4; index += 1) {
        const z = -2.4 + index * 0.85;
        kit.box(3.5, 0.05, z, 0.5, 0.42, 0.5, 0x4f7f9a);
        kit.box(3.5, 0.47, z - 0.18, 0.5, 0.45, 0.08, 0x4f7f9a);
    }
}

function school(kit: SceneKit): void {
    kit.box(0, 0, -0.4, 8.4, 0.05, 8.2, 0xc6a36a);
    kit.box(0, 0, -4.45, 8.4, 2.9, 0.16, 0xf4efe4);
    kit.box(-4.15, 0, -0.4, 0.16, 2.9, 8.2, 0xf4efe4);
    kit.box(4.15, 0, -2.5, 0.16, 2.9, 4, 0xf4efe4);
    kit.box(4.15, 0, 2.2, 0.16, 2.9, 1.8, 0xf4efe4);
    kit.box(4.15, 2.05, -0.2, 0.16, 0.85, 2.6, 0xf4efe4);
    kit.box(4.15, 0, -0.2, 0.16, 0.85, 2.6, 0xf4efe4);
    kit.box(4.02, 0.9, -0.2, 0.04, 1.05, 2.3, 0xb7e2f2, 0.5);
    kit.box(0, 1.15, -4.28, 2.6, 1.15, 0.06, 0x2c4638);
    kit.box(0, 1.05, -4.22, 2.75, 0.06, 0.06, 0x8a7352);
    kit.box(0, 0.05, -3.15, 1.4, 0.75, 0.65, 0xc48a4a);
    for (let row = 0; row < 3; row += 1) {
        for (const x of [-1.7, 1.7]) {
            const z = -1.5 + row * 1.35;
            kit.box(x, 0.55, z, 1.15, 0.06, 0.55, 0xc48a4a);
            kit.box(x, 0.05, z, 0.9, 0.5, 0.08, 0x8a6238);
            kit.box(x, 0.05, z + 0.45, 0.42, 0.42, 0.42, 0x3d5166);
            kit.box(x, 0.47, z + 0.62, 0.42, 0.4, 0.06, 0x3d5166);
        }
    }
}

function concert(kit: SceneKit): void {
    kit.box(0, 0, 1.2, 12, 0.04, 8, 0x17191e);
    kit.box(0, 0, -3.2, 10, 0.7, 4.2, 0x2a2c33);
    kit.box(0, 0.7, -5.15, 10, 4.2, 0.18, 0x101114);
    kit.box(0, 2.2, -5.02, 3.2, 1.6, 0.04, 0x7a2340);
    for (const x of [-4.2, 4.2]) {
        kit.box(x, 0.7, -4.2, 0.7, 0.55, 0.55, 0x0c0d10);
        kit.box(x, 1.25, -4.2, 0.62, 0.5, 0.5, 0x0c0d10);
        kit.box(x, 1.75, -4.2, 0.5, 0.4, 0.45, 0x16181e);
        kit.pole(x, 0.7, -2.2, 0.06, 3.5, 0x3a3d46);
    }
    kit.box(0, 4.15, -2.2, 9, 0.1, 0.1, 0x3a3d46);
    const lights = [0xff4d4d, 0x4d7dff, 0xffc14d, 0x49e08a];
    lights.forEach((color, index) => kit.box(-3 + index * 2, 3.85, -2.2, 0.28, 0.22, 0.28, color, 1, color));
    kit.pole(0, 0.7, -3.1, 0.03, 1.15, 0xc9ccd4);
    kit.box(0, 1.82, -3.1, 0.08, 0.12, 0.08, 0x22262e);
    kit.box(-4.6, 0.04, 0.6, 0.12, 0.9, 7, 0xc9a24a);
    kit.box(4.6, 0.04, 0.6, 0.12, 0.9, 7, 0xc9a24a);
    kit.box(0, 0.04, 0.2, 8.8, 0.9, 0.1, 0xc9a24a);
}

function office(kit: SceneKit): void {
    kit.box(0, 0, 0, 9, 0.05, 8, 0x8e8b86);
    kit.box(0, 0, -3.95, 9, 2.7, 0.14, 0xe7e4de);
    kit.box(-4.45, 0, 0, 0.14, 2.7, 8, 0xe7e4de);
    kit.box(4.45, 0, 0, 0.14, 2.7, 8, 0xe7e4de);
    kit.box(0, 1.15, -3.82, 4.6, 1.15, 0.04, 0xb7e2f2, 0.45);
    kit.box(0, 0.05, -0.2, 6.4, 1.15, 0.08, 0xd5d8dc);
    for (let column = 0; column < 3; column += 1) {
        for (const z of [-1.7, 1.15]) {
            const x = -2.2 + column * 2.2;
            kit.box(x, 0.7, z, 1.3, 0.06, 0.65, 0xc4a077);
            kit.box(x, 0.05, z, 1.1, 0.65, 0.08, 0xa4845c);
            kit.box(x, 0.78, z - 0.12, 0.46, 0.32, 0.05, 0x1e2830);
            kit.box(x, 0.86, z - 0.08, 0.38, 0.2, 0.02, 0x6ec8e0, 1, 0x2a6d86);
            const chairZ = z + (z < 0 ? 0.5 : -0.5);
            kit.box(x, 0.05, chairZ, 0.42, 0.42, 0.42, 0x3d4654);
            kit.box(x, 0.47, chairZ + (z < 0 ? 0.16 : -0.16), 0.42, 0.42, 0.06, 0x3d4654);
        }
    }
    kit.box(0, 0.7, 2.7, 2.4, 0.08, 1.1, 0x6d5844);
    for (const [x, z] of [[-0.8, 2.25], [0.8, 2.25], [-0.8, 3.15], [0.8, 3.15]] as const) {
        kit.box(x, 0.05, z, 0.4, 0.42, 0.4, 0x3d4654);
    }
}

const BUILDERS: Record<CanvasDirectorDeskScenePreset, (kit: SceneKit) => void> = {
    street, home, courtyard, hospital, school, concert, office,
};

/** 生成一套可摆放角色的布景。原点在场地中部，地面贴着 y=0。 */
export function createDirectorDeskScene(preset: CanvasDirectorDeskScenePreset = "street"): Three.Group {
    const kit = new SceneKit();
    (BUILDERS[preset] || street)(kit);
    return kit.group;
}

type GroundRect = { minX: number; maxX: number; minZ: number; maxZ: number };

const sceneBoundsCache = new Map<CanvasDirectorDeskScenePreset, GroundRect>();

/** 布景在自身原点下的地面占地。测量后释放几何，避免重复建场景。 */
export function directorDeskSceneBounds(preset: CanvasDirectorDeskScenePreset = "street"): GroundRect {
    const cached = sceneBoundsCache.get(preset);
    if (cached) return cached;
    const group = createDirectorDeskScene(preset);
    const box = new Three.Box3().setFromObject(group);
    const geometries = new Set<Three.BufferGeometry>();
    const materials = new Set<Three.Material>();
    group.traverse((child) => {
        const mesh = child as Three.Mesh;
        if (mesh.geometry) geometries.add(mesh.geometry);
        if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    const bounds = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
    sceneBoundsCache.set(preset, bounds);
    return bounds;
}

const CLEARANCE = 1.2;

function intersects(first: GroundRect, second: GroundRect): boolean {
    return first.minX < second.maxX && first.maxX > second.minX && first.minZ < second.maxZ && first.maxZ > second.minZ;
}

/** 物体在地面上的占地。角色和道具用身体范围，布景用实测轮廓。 */
function objectGroundRect(object: Pick<CanvasDirectorDeskObject, "kind" | "scenePreset" | "transform">): GroundRect {
    const radius = object.kind === "character" ? 0.5 : object.kind === "sphere" ? 0.6 : object.kind === "cube" ? 0.55 : object.kind === "scene" ? 0 : 1.5;
    const local = object.kind === "scene" ? directorDeskSceneBounds(object.scenePreset) : { minX: -radius, maxX: radius, minZ: -radius, maxZ: radius };
    const { position, rotation, scale } = object.transform;
    const yaw = rotation.y || 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [localX, localZ] of [[local.minX, local.minZ], [local.maxX, local.minZ], [local.minX, local.maxZ], [local.maxX, local.maxZ]] as const) {
        const x = localX * scale.x;
        const z = localZ * scale.z;
        const worldX = position.x + x * cos + z * sin;
        const worldZ = position.z - x * sin + z * cos;
        minX = Math.min(minX, worldX);
        maxX = Math.max(maxX, worldX);
        minZ = Math.min(minZ, worldZ);
        maxZ = Math.max(maxZ, worldZ);
    }
    return { minX, maxX, minZ, maxZ };
}

/** 把新布景放在已有物体附近、互不重叠的空地上。没有物体时放在原点。 */
export function placeDirectorDeskScene(objects: ReadonlyArray<Pick<CanvasDirectorDeskObject, "id" | "kind" | "scenePreset" | "transform">>, preset: CanvasDirectorDeskScenePreset, nearId?: string | null): { x: number; y: number; z: number } {
    const occupied = objects.filter((object) => object.kind !== "ground").map(objectGroundRect);
    const local = directorDeskSceneBounds(preset);
    const offsetX = (local.minX + local.maxX) / 2;
    const offsetZ = (local.minZ + local.maxZ) / 2;
    if (!occupied.length) return { x: -offsetX, y: 0, z: -offsetZ };
    const near = objects.find((object) => object.id === nearId && object.kind !== "ground");
    const anchors = (near ? [near] : objects.filter((object) => object.kind !== "ground")).map(objectGroundRect);
    const anchor = {
        x: anchors.reduce((sum, rect) => sum + (rect.minX + rect.maxX) / 2, 0) / anchors.length,
        z: anchors.reduce((sum, rect) => sum + (rect.minZ + rect.maxZ) / 2, 0) / anchors.length,
    };
    const fits = (x: number, z: number) => {
        const mine = { minX: x + local.minX - CLEARANCE, maxX: x + local.maxX + CLEARANCE, minZ: z + local.minZ - CLEARANCE, maxZ: z + local.maxZ + CLEARANCE };
        return occupied.every((rect) => !intersects(mine, rect));
    };
    for (let ring = 0; ring <= 40; ring += 1) {
        let best: { x: number; z: number; distance: number } | null = null;
        for (let column = -ring; column <= ring; column += 1) {
            for (let row = -ring; row <= ring; row += 1) {
                if (Math.max(Math.abs(column), Math.abs(row)) !== ring) continue;
                const centerX = anchor.x + column * 2;
                const centerZ = anchor.z + row * 2;
                const x = centerX - offsetX;
                const z = centerZ - offsetZ;
                if (!fits(x, z)) continue;
                const distance = Math.hypot(centerX - anchor.x, centerZ - anchor.z);
                if (!best || distance < best.distance) best = { x, z, distance };
            }
        }
        if (best) return { x: best.x, y: 0, z: best.z };
    }
    return { x: anchor.x - offsetX + 24, y: 0, z: anchor.z - offsetZ };
}
