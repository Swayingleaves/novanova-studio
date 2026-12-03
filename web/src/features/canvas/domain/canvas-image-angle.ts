/** 图片多角度编辑的机位参数。水平角 0° 在主体正面，180° 在背面；俯仰正值是俯拍。 */
export type ImageAnglePresetId = "custom" | "fisheye" | "tilt" | "frontHigh" | "frontLow" | "wideHigh" | "back";

export type ImageAngleScale = "wide" | "medium" | "close";

export type ImageAngle = {
    preset: ImageAnglePresetId;
    /** 水平环绕，0 到 360。 */
    azimuth: number;
    /** 垂直俯仰，-90 到 90。 */
    elevation: number;
    scale: ImageAngleScale;
};

export const IMAGE_ANGLE_PRESET_ORDER: ImageAnglePresetId[] = ["custom", "fisheye", "tilt", "frontHigh", "frontLow", "wideHigh", "back"];

export const IMAGE_ANGLE_SCALE_ORDER: ImageAngleScale[] = ["wide", "medium", "close"];

export const IMAGE_ANGLE_DEFAULT: ImageAngle = { preset: "custom", azimuth: 180, elevation: 0, scale: "medium" };

/** 预设对应的机位。数值与编辑器里点选预设后的滑杆一致。 */
export const IMAGE_ANGLE_PRESETS: Record<ImageAnglePresetId, ImageAngle> = {
    custom: IMAGE_ANGLE_DEFAULT,
    fisheye: { preset: "fisheye", azimuth: 0, elevation: 30, scale: "close" },
    tilt: { preset: "tilt", azimuth: 45, elevation: -30, scale: "medium" },
    frontHigh: { preset: "frontHigh", azimuth: 0, elevation: 60, scale: "medium" },
    frontLow: { preset: "frontLow", azimuth: 0, elevation: -30, scale: "medium" },
    wideHigh: { preset: "wideHigh", azimuth: 45, elevation: 30, scale: "wide" },
    back: { preset: "back", azimuth: 180, elevation: 0, scale: "medium" },
};

const CAMERA_DISTANCE: Record<ImageAngleScale, number> = { close: 0.72, medium: 0.92, wide: 1.05 };

/** 主体卡片相对球体半径的大小。特写更大，全景更小。 */
export const IMAGE_ANGLE_FRAME: Record<ImageAngleScale, number> = { close: 0.42, medium: 0.3, wide: 0.2 };

export function clampImageAngle(angle: ImageAngle): ImageAngle {
    return {
        ...angle,
        azimuth: Math.max(0, Math.min(360, Math.round(angle.azimuth))),
        elevation: Math.max(-90, Math.min(90, Math.round(angle.elevation))),
    };
}

/** 方向键微调后回到自定义，避免预设名和滑杆数值对不上。 */
export function nudgeImageAngle(angle: ImageAngle, azimuthDelta: number, elevationDelta: number): ImageAngle {
    return clampImageAngle({ ...angle, preset: "custom", azimuth: angle.azimuth + azimuthDelta, elevation: angle.elevation + elevationDelta });
}

/** 摄像机在主体坐标系中的位置。x 向右，y 向上，z 朝向观察者。 */
export function projectImageAngleCamera(angle: ImageAngle) {
    const azimuth = (angle.azimuth * Math.PI) / 180;
    const elevation = (angle.elevation * Math.PI) / 180;
    const distance = CAMERA_DISTANCE[angle.scale];
    return {
        x: Math.sin(azimuth) * Math.cos(elevation) * distance,
        y: Math.sin(elevation) * distance,
        z: Math.cos(azimuth) * Math.cos(elevation) * distance,
    };
}

/** 倾斜视角把画面绕光轴转一点，其它预设保持水平。 */
export function imageAngleFrameTilt(angle: ImageAngle) {
    return angle.preset === "tilt" ? -14 : 0;
}
