import type { ResolvedTheme } from "./theme-preference";

/** 画布主题色板明暗标识。 */
export type CanvasColorTheme = ResolvedTheme;

/** 画布背景渲染模式。 */
export type CanvasBackgroundMode = "dots" | "blank";

/** 画布背景相关色值。 */
interface CanvasBgColors {
    background: string;
    /** 画布主背景，与工作台页面背景保持一致。 */
    backgroundGradient: string;
    dot: string;
    selectionStroke: string;
    selectionFill: string;
}

/** 画布节点相关色值。 */
interface CanvasNodeColors {
    label: string;
    fill: string;
    panel: string;
    stroke: string;
    activeStroke: string;
    placeholder: string;
    text: string;
    muted: string;
    faint: string;
}

/** 画布工具栏相关色值。 */
interface CanvasToolbarColors {
    panel: string;
    border: string;
    item: string;
    itemHover: string;
    activeBg: string;
    activeText: string;
    activeGradient: string;
    activeGradientText: string;
}

/** 三维导演台视口色值，保证地面网格与场景背景的明度区分。 */
interface CanvasDirectorDeskColors {
    background: string;
    grid: string;
}

/** 单个主题色板。 */
interface CanvasColorPalette {
    canvas: CanvasBgColors;
    node: CanvasNodeColors;
    toolbar: CanvasToolbarColors;
    directorDesk: CanvasDirectorDeskColors;
}

/**
 * 画布主题色板表。
 * <p>
 * 画布主题色板与工作台深浅主题保持相同的页面背景和操作色。
 * 色值为字符串字面量并 `as const`，便于类型推导。
 */
export const canvasThemes = {
    light: {
        canvas: {
            background: "#f4f5f2",
            backgroundGradient: "#f4f5f2",
            dot: "rgba(82,111,30,.38)",
            selectionStroke: "#526f1e",
            selectionFill: "rgba(82,111,30,.10)",
        },
        node: {
            label: "#596157",
            fill: "#ffffff",
            panel: "#ffffff",
            stroke: "#c7cec4",
            activeStroke: "#526f1e",
            placeholder: "#687066",
            text: "#171a17",
            muted: "#596157",
            faint: "#687066",
        },
        toolbar: {
            panel: "rgba(255,255,255,.94)",
            border: "#dce1da",
            item: "#596157",
            itemHover: "#e5e9e2",
            activeBg: "rgba(82,111,30,.12)",
            activeText: "#405718",
            activeGradient: "#526f1e",
            activeGradientText: "#ffffff",
        },
        directorDesk: {
            background: "#ecefe9",
            grid: "#7d8a78",
        },
    },
    forest: {
        canvas: {
            background: "#f4f5f2",
            backgroundGradient: "#f4f5f2",
            dot: "rgba(104, 145, 92, 0.40)",
            selectionStroke: "#526f1e",
            selectionFill: "rgba(82, 111, 30, 0.10)",
        },
        node: {
            label: "#4f584d",
            fill: "#ffffff",
            panel: "#ffffff",
            stroke: "#ccd5c8",
            activeStroke: "#526f1e",
            placeholder: "#5c665a",
            text: "#171a17",
            muted: "#4f584d",
            faint: "#5c665a",
        },
        toolbar: {
            panel: "rgba(255, 255, 255, 0.78)",
            border: "rgba(23, 26, 23, 0.10)",
            item: "#4f584d",
            itemHover: "rgba(82, 111, 30, 0.08)",
            activeBg: "rgba(82, 111, 30, 0.12)",
            activeText: "#405718",
            activeGradient: "#526f1e",
            activeGradientText: "#ffffff",
        },
        directorDesk: {
            background: "#eaefe8",
            grid: "#7a8c76",
        },
    },
    dark: {
        canvas: {
            background: "#050606",
            backgroundGradient: "#050606",
            dot: "rgba(199,243,107,.26)",
            selectionStroke: "#c7f36b",
            selectionFill: "rgba(199,243,107,.12)",
        },
        node: {
            label: "#c2c9c0",
            fill: "#0c0e0d",
            panel: "#0c0e0d",
            stroke: "#363c36",
            activeStroke: "#c7f36b",
            placeholder: "#858d84",
            text: "#f3f6f0",
            muted: "#c2c9c0",
            faint: "#727a71",
        },
        toolbar: {
            panel: "rgba(12,14,13,.94)",
            border: "#242824",
            item: "#c2c9c0",
            itemHover: "#181c18",
            activeBg: "rgba(199,243,107,.16)",
            activeText: "#f3f6f0",
            activeGradient: "#c7f36b",
            activeGradientText: "#11170a",
        },
        directorDesk: {
            background: "#1b211e",
            grid: "#66766b",
        },
    },
    aurora: {
        canvas: {
            background: "#050706",
            backgroundGradient: "#050706",
            dot: "rgba(52, 211, 153, 0.28)",
            selectionStroke: "#c7f36b",
            selectionFill: "rgba(199, 243, 107, 0.12)",
        },
        node: {
            label: "#c9d3c6",
            fill: "#0c110e",
            panel: "#0c110e",
            stroke: "#26332c",
            activeStroke: "#c7f36b",
            placeholder: "#849282",
            text: "#f3f6f0",
            muted: "#c9d3c6",
            faint: "#849282",
        },
        toolbar: {
            panel: "rgba(14, 19, 16, 0.72)",
            border: "rgba(220, 255, 225, 0.10)",
            item: "#c9d3c6",
            itemHover: "rgba(199, 243, 107, 0.10)",
            activeBg: "rgba(199, 243, 107, 0.16)",
            activeText: "#f3f6f0",
            activeGradient: "#c7f36b",
            activeGradientText: "#11170a",
        },
        directorDesk: {
            background: "#141d19",
            grid: "#537568",
        },
    },
    purple: {
        canvas: {
            background: "#050505",
            backgroundGradient: "#050505",
            dot: "rgba(184,92,246,.30)",
            selectionStroke: "#b85cf6",
            selectionFill: "rgba(184,92,246,.14)",
        },
        node: {
            label: "#d4d4d6",
            fill: "#0d0d0f",
            panel: "#0d0d0f",
            stroke: "#35353c",
            activeStroke: "#b85cf6",
            placeholder: "#8a8a90",
            text: "#f5f5f5",
            muted: "#b8b8b9",
            faint: "#8a8a90",
        },
        toolbar: {
            panel: "rgba(13,13,15,.94)",
            border: "#25252a",
            item: "#d4d4d6",
            itemHover: "#1a1a20",
            activeBg: "rgba(184,92,246,.18)",
            activeText: "#f5f5f5",
            activeGradient: "#b85cf6",
            activeGradientText: "#ffffff",
        },
        directorDesk: {
            background: "#201c26",
            grid: "#7d718d",
        },
    },
} as const satisfies Record<CanvasColorTheme, CanvasColorPalette>;

/** 单个主题色板类型。 */
export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
