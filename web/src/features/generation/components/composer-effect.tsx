"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Apple, Flower2, Leaf, PartyPopper, Snowflake, Sparkles, TreePine, X, type LucideIcon } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";
import { useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";
import type { ComposerEffectTheme } from "@/services/api/site-settings";

const STORAGE_KEY = "creation-composer-effect-hidden";

export type ComposerEffectThemeMeta = {
    key: ComposerEffectTheme;
    labelKey: string;
    hideKey: string;
    showKey: string;
    icon: LucideIcon;
    swatches: string[];
};

export const COMPOSER_EFFECT_THEME_LIST: ComposerEffectThemeMeta[] = [
    {
        key: "snow",
        labelKey: "generation.effectThemeSnow",
        hideKey: "generation.hideSnow",
        showKey: "generation.showSnow",
        icon: Snowflake,
        swatches: ["#e8f2ff", "#93c5fd", "#60a5fa"],
    },
    {
        key: "firecracker",
        labelKey: "generation.effectThemeFirecracker",
        hideKey: "generation.hideFirecracker",
        showKey: "generation.showFirecracker",
        icon: Sparkles,
        swatches: ["#ef4444", "#dc2626", "#f59e0b"],
    },
    {
        key: "flower",
        labelKey: "generation.effectThemeFlower",
        hideKey: "generation.hideFlower",
        showKey: "generation.showFlower",
        icon: Flower2,
        swatches: ["#fbcfe8", "#f472b6", "#fda4af"],
    },
    {
        key: "leaf",
        labelKey: "generation.effectThemeLeaf",
        hideKey: "generation.hideLeaf",
        showKey: "generation.showLeaf",
        icon: Leaf,
        swatches: ["#f59e0b", "#ea580c", "#b45309"],
    },
    {
        key: "confetti",
        labelKey: "generation.effectThemeConfetti",
        hideKey: "generation.hideConfetti",
        showKey: "generation.showConfetti",
        icon: PartyPopper,
        swatches: ["#38bdf8", "#a855f7", "#facc15"],
    },
    {
        key: "apple",
        labelKey: "generation.effectThemeApple",
        hideKey: "generation.hideApple",
        showKey: "generation.showApple",
        icon: Apple,
        swatches: ["#ef4444", "#dc2626", "#22c55e"],
    },
    {
        key: "christmas",
        labelKey: "generation.effectThemeChristmas",
        hideKey: "generation.hideChristmas",
        showKey: "generation.showChristmas",
        icon: TreePine,
        swatches: ["#dc2626", "#16a34a", "#facc15"],
    },
];

export function getComposerEffectThemeMeta(theme: ComposerEffectTheme): ComposerEffectThemeMeta {
    return COMPOSER_EFFECT_THEME_LIST.find((item) => item.key === theme) ?? COMPOSER_EFFECT_THEME_LIST[0];
}

type ParticleKind =
    | "flake"
    | "scrap"
    | "spark"
    | "petal"
    | "blossom"
    | "leaf"
    | "confetti"
    | "ribbon"
    | "apple"
    | "gift"
    | "tree"
    | "star";

type ParticleStage = "top" | "top-slide" | "composer-side" | "shelf" | "flank";

type ParticleSide = -1 | 1;

type Particle = {
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    size2: number;
    angle: number;
    spin: number;
    phase: number;
    color: string;
    alpha: number;
    life: number;
    maxLife: number;
    kind: ParticleKind;
    stage: ParticleStage;
    side: ParticleSide;
    laneOffset: number;
    flowSpeed: number;
};

/**
 * 首页级联流淌动效所依赖的容器与锚点元素。
 */
export type ComposerEffectCascadeTargets = {
    stageEl: HTMLElement;
    topSlotEl: HTMLElement;
    trayEl: HTMLElement;
    lowerEl: HTMLElement | null;
};

type FlowGeometry = {
    canvasTop: number;
    width: number;
    height: number;
    pileLeft: number;
    pileWidth: number;
    pileBaseY: number;
    composerLeft: number;
    composerRight: number;
    composerTop: number;
    composerBottom: number;
    lowerLeft: number;
    lowerRight: number;
    lowerTop: number;
    hasLower: boolean;
    flowMode: boolean;
};

type PileSpeck = {
    xRatio: number;
    yOffset: number;
    w: number;
    h: number;
    angle: number;
    color: string;
    kind: "rect" | "petal" | "leaf" | "apple" | "gift" | "bauble" | "tree";
};

type Burst = {
    x: number;
    y: number;
    age: number;
    maxAge: number;
    color: string;
};

type Palette = {
    particles: string[];
    softParticles: string[];
    pileTop: string;
    pileBottom: string;
    edge: string;
    speckColors: string[];
};

function isDarkTheme(): boolean {
    const theme = document.documentElement.dataset.theme;
    return theme === "dark" || theme === "aurora" || theme === "purple";
}

function readPalette(effectTheme: ComposerEffectTheme): Palette {
    const dark = isDarkTheme();
    switch (effectTheme) {
        case "firecracker":
            return {
                particles: ["#ef4444", "#dc2626", "#f87171", "#f59e0b", "#fbbf24", "#b91c1c"],
                softParticles: ["#fde047", "#fb923c", "#fca5a5"],
                pileTop: dark ? "rgba(185, 28, 28, 0.28)" : "rgba(220, 38, 38, 0.24)",
                pileBottom: dark ? "rgba(127, 29, 29, 0.88)" : "rgba(185, 28, 28, 0.82)",
                edge: dark ? "rgba(251, 191, 36, 0.55)" : "rgba(245, 158, 11, 0.65)",
                speckColors: ["#ef4444", "#dc2626", "#f59e0b", "#fde68a", "#991b1b", "#fb7185"],
            };
        case "flower":
            return {
                particles: dark
                    ? ["#fbcfe8", "#f9a8d4", "#f472b6", "#fda4af", "#ffe4e6"]
                    : ["#f472b6", "#ec4899", "#fb7185", "#f9a8d4", "#e11d48"],
                softParticles: ["#fce7f3", "#fff1f2", "#fbcfe8"],
                pileTop: dark ? "rgba(244, 114, 182, 0.16)" : "rgba(244, 114, 182, 0.14)",
                pileBottom: dark ? "rgba(244, 114, 182, 0.62)" : "rgba(249, 168, 212, 0.78)",
                edge: dark ? "rgba(255, 241, 242, 0.66)" : "rgba(255, 255, 255, 0.86)",
                speckColors: dark
                    ? ["#fbcfe8", "#f472b6", "#fda4af", "#fff1f2", "#f9a8d4"]
                    : ["#f472b6", "#fb7185", "#fbcfe8", "#ec4899", "#ffe4e6"],
            };
        case "leaf":
            return {
                particles: ["#f59e0b", "#d97706", "#ea580c", "#dc2626", "#eab308", "#b45309"],
                softParticles: ["#fbbf24", "#fb923c", "#facc15"],
                pileTop: dark ? "rgba(217, 119, 6, 0.18)" : "rgba(217, 119, 6, 0.15)",
                pileBottom: dark ? "rgba(180, 83, 9, 0.76)" : "rgba(217, 119, 6, 0.68)",
                edge: dark ? "rgba(253, 224, 71, 0.42)" : "rgba(254, 240, 138, 0.72)",
                speckColors: ["#f59e0b", "#ea580c", "#d97706", "#b91c1c", "#eab308", "#92400e"],
            };
        case "christmas":
            return dark
                ? {
                      particles: ["#ef4444", "#16a34a", "#facc15", "#f87171", "#22c55e"],
                      softParticles: ["rgba(232, 242, 255, 0.92)", "rgba(253, 224, 71, 0.9)"],
                      pileTop: "rgba(214, 230, 248, 0.12)",
                      pileBottom: "rgba(198, 220, 242, 0.68)",
                      edge: "rgba(255, 255, 255, 0.78)",
                      speckColors: ["#dc2626", "#16a34a", "#facc15", "#ef4444", "#22c55e", "#f59e0b"],
                  }
                : {
                      particles: ["#dc2626", "#15803d", "#eab308", "#ef4444", "#16a34a"],
                      softParticles: ["rgba(96, 158, 214, 0.88)", "rgba(234, 179, 8, 0.9)"],
                      pileTop: "rgba(186, 216, 238, 0.08)",
                      pileBottom: "rgba(154, 196, 228, 0.78)",
                      edge: "rgba(255, 255, 255, 0.92)",
                      speckColors: ["#dc2626", "#15803d", "#eab308", "#ef4444", "#16a34a", "#f59e0b"],
                  };
        case "apple":
            return {
                particles: ["#ef4444", "#dc2626", "#f43f5e", "#e11d48", "#f97316"],
                softParticles: ["#fca5a5", "#fda4af", "#fde68a"],
                pileTop: dark ? "rgba(220, 38, 38, 0.2)" : "rgba(239, 68, 68, 0.16)",
                pileBottom: dark ? "rgba(153, 27, 27, 0.82)" : "rgba(220, 38, 38, 0.72)",
                edge: dark ? "rgba(252, 165, 165, 0.52)" : "rgba(255, 255, 255, 0.8)",
                speckColors: ["#ef4444", "#dc2626", "#e11d48", "#f87171", "#b91c1c", "#f97316"],
            };
        case "confetti":
            return {
                particles: ["#38bdf8", "#a855f7", "#facc15", "#f43f5e", "#34d399", "#fb923c"],
                softParticles: ["#7dd3fc", "#c084fc", "#fde047", "#fda4af", "#6ee7b7"],
                pileTop: dark ? "rgba(168, 85, 247, 0.12)" : "rgba(56, 189, 248, 0.12)",
                pileBottom: dark ? "rgba(99, 102, 241, 0.42)" : "rgba(147, 197, 253, 0.48)",
                edge: dark ? "rgba(255, 255, 255, 0.4)" : "rgba(255, 255, 255, 0.75)",
                speckColors: ["#38bdf8", "#a855f7", "#facc15", "#f43f5e", "#34d399", "#fb923c"],
            };
        case "snow":
        default:
            return dark
                ? {
                      particles: ["rgba(232, 242, 255, 0.94)"],
                      softParticles: ["rgba(186, 214, 244, 0.62)"],
                      pileTop: "rgba(214, 230, 248, 0.08)",
                      pileBottom: "rgba(198, 220, 242, 0.62)",
                      edge: "rgba(255, 255, 255, 0.72)",
                      speckColors: [],
                  }
                : {
                      particles: ["rgba(96, 158, 214, 0.92)"],
                      softParticles: ["rgba(146, 188, 224, 0.62)"],
                      pileTop: "rgba(186, 216, 238, 0.02)",
                      pileBottom: "rgba(154, 196, 228, 0.82)",
                      edge: "rgba(255, 255, 255, 0.9)",
                      speckColors: [],
                  };
    }
}

function pick<T>(list: T[]): T {
    return list[Math.floor(Math.random() * list.length)];
}

function cornerTaper(x: number, width: number) {
    const corner = Math.min(x, width - 1 - x);
    return Math.min(1, Math.max(0, corner / 14));
}

function basePileHeight(x: number, width: number, targetCap: number) {
    if (targetCap <= 0) return 0;
    const scale = targetCap / 16;
    const raw = (7 + Math.sin(x * 0.045) * 2.2 + Math.sin(x * 0.012 + 1.2) * 3.2 + Math.sin(x * 0.11 + 0.4) * 1.2) * scale;
    return raw * cornerTaper(x, width);
}

function makeAmbientParticle(
    effectTheme: ComposerEffectTheme,
    palette: Palette,
    width: number,
    height: number,
    fromTop: boolean,
    spawnMinX = 0,
    spawnMaxX = width,
): Particle {
    const span = Math.max(1, spawnMaxX - spawnMinX);
    const x = spawnMinX + Math.random() * span;
    const y = fromTop ? -12 - Math.random() * 28 : Math.random() * height * 0.8;
    const phase = Math.random() * Math.PI * 2;
    const side: ParticleSide = Math.random() < 0.5 ? -1 : 1;
    const laneOffset = 4 + Math.random() * 20;
    const flowSpeed = Math.random();
    const flow = { stage: "top" as ParticleStage, side, laneOffset, flowSpeed };

    if (effectTheme === "snow") {
        const soft = Math.random() < 0.45;
        return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.22,
            vy: 0.26 + Math.random() * 0.5,
            size: Math.random() < 0.16 ? 1.7 + Math.random() * 0.7 : 0.65 + Math.random() * 1.05,
            size2: 0,
            angle: 0,
            spin: 0,
            phase,
            color: soft ? palette.softParticles[0] : palette.particles[0],
            alpha: 1,
            life: 0,
            maxLife: 0,
            kind: "flake",
            ...flow,
        };
    }

    if (effectTheme === "firecracker") {
        return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.35,
            vy: 0.45 + Math.random() * 0.65,
            size: 3.2 + Math.random() * 3.2,
            size2: 1.5 + Math.random() * 2.0,
            angle: Math.random() * Math.PI * 2,
            spin: (Math.random() - 0.5) * 0.12,
            phase,
            color: pick(palette.particles),
            alpha: 0.92,
            life: 0,
            maxLife: 0,
            kind: "scrap",
            ...flow,
        };
    }

    if (effectTheme === "flower") {
        const blossom = Math.random() < 0.18;
        return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.3,
            vy: 0.35 + Math.random() * 0.42,
            size: blossom ? 3.2 + Math.random() * 1.6 : 3.4 + Math.random() * 2.8,
            size2: 2.0 + Math.random() * 1.4,
            angle: Math.random() * Math.PI * 2,
            spin: (Math.random() - 0.5) * 0.055,
            phase,
            color: Math.random() < 0.3 ? pick(palette.softParticles) : pick(palette.particles),
            alpha: 0.9,
            life: 0,
            maxLife: 0,
            kind: blossom ? "blossom" : "petal",
            ...flow,
        };
    }

    if (effectTheme === "leaf") {
        return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.38,
            vy: 0.38 + Math.random() * 0.48,
            size: 4.5 + Math.random() * 3.2,
            size2: 2.4 + Math.random() * 1.8,
            angle: Math.random() * Math.PI * 2,
            spin: (Math.random() - 0.5) * 0.06,
            phase,
            color: pick(palette.particles),
            alpha: 0.92,
            life: 0,
            maxLife: 0,
            kind: "leaf",
            ...flow,
        };
    }

    if (effectTheme === "christmas") {
        const roll = Math.random();
        if (roll < 0.45) {
            return {
                x,
                y,
                vx: (Math.random() - 0.5) * 0.2,
                vy: 0.28 + Math.random() * 0.42,
                size: Math.random() < 0.25 ? 1.8 + Math.random() * 0.7 : 0.8 + Math.random() * 1.1,
                size2: 0,
                angle: 0,
                spin: 0,
                phase,
                color: palette.softParticles[0],
                alpha: 0.92,
                life: 0,
                maxLife: 0,
                kind: "flake",
                ...flow,
            };
        }
        if (roll < 0.65) {
            const size = 5.2 + Math.random() * 2.2;
            return {
                x,
                y,
                vx: (Math.random() - 0.5) * 0.22,
                vy: 0.45 + Math.random() * 0.45,
                size,
                size2: size,
                angle: (Math.random() - 0.5) * 0.45,
                spin: (Math.random() - 0.5) * 0.04,
                phase,
                color: Math.random() < 0.65 ? "#dc2626" : "#16a34a",
                alpha: 0.96,
                life: 0,
                maxLife: 0,
                kind: "gift",
                ...flow,
            };
        }
        if (roll < 0.82) {
            const size = 3.2 + Math.random() * 1.8;
            return {
                x,
                y,
                vx: (Math.random() - 0.5) * 0.24,
                vy: 0.34 + Math.random() * 0.36,
                size,
                size2: size,
                angle: Math.random() * Math.PI,
                spin: (Math.random() - 0.5) * 0.05,
                phase,
                color: "#facc15",
                alpha: 0.95,
                life: 0,
                maxLife: 0,
                kind: "star",
                ...flow,
            };
        }
        const size = 5.4 + Math.random() * 2.2;
        return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.22,
            vy: 0.38 + Math.random() * 0.38,
            size,
            size2: size,
            angle: (Math.random() - 0.5) * 0.3,
            spin: (Math.random() - 0.5) * 0.025,
            phase,
            color: "#16a34a",
            alpha: 0.95,
            life: 0,
            maxLife: 0,
            kind: "tree",
            ...flow,
        };
    }

    if (effectTheme === "apple") {
        const size = 4.6 + Math.random() * 2.4;
        return {
            x,
            y,
            vx: (Math.random() - 0.5) * 0.26,
            vy: 0.55 + Math.random() * 0.65,
            size,
            size2: size,
            angle: (Math.random() - 0.5) * 0.5,
            spin: (Math.random() - 0.5) * 0.04,
            phase,
            color: pick(palette.particles),
            alpha: 0.96,
            life: 0,
            maxLife: 0,
            kind: "apple",
            ...flow,
        };
    }

    const ribbon = Math.random() < 0.32;
    return {
        x,
        y,
        vx: (Math.random() - 0.5) * 0.4,
        vy: 0.48 + Math.random() * 0.6,
        size: ribbon ? 6.5 + Math.random() * 3.2 : 3.2 + Math.random() * 2.8,
        size2: ribbon ? 1.8 + Math.random() * 0.8 : 1.8 + Math.random() * 2.0,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.14,
        phase,
        color: pick(palette.particles),
        alpha: 0.92,
        life: 0,
        maxLife: 0,
        kind: ribbon ? "ribbon" : "confetti",
        ...flow,
    };
}

function buildPileSpecks(effectTheme: ComposerEffectTheme, palette: Palette, width: number, pileCap: number): PileSpeck[] {
    if (pileCap <= 0 || effectTheme === "snow") return [];
    const count = Math.min(180, Math.max(24, Math.round((width / 10) * (pileCap / 16))));
    if (effectTheme === "christmas") {
        const count = Math.min(80, Math.max(12, Math.round((width / 26) * (pileCap / 16))));
        const specks: PileSpeck[] = [];
        for (let i = 0; i < count; i++) {
            const r = Math.random();
            const kind: PileSpeck["kind"] = r < 0.35 ? "gift" : r < 0.58 ? "tree" : "bauble";
            specks.push({
                xRatio: 0.03 + Math.random() * 0.94,
                yOffset: kind === "tree" ? 0.85 : 0.28 + Math.random() * 0.55,
                w: kind === "gift" ? 5 + Math.random() * 2.4 : kind === "tree" ? 5.6 + Math.random() * 2.4 : 2.6 + Math.random() * 1.4,
                h: kind === "gift" ? 4.8 + Math.random() * 2.2 : kind === "tree" ? 6 + Math.random() * 2.4 : 2.6 + Math.random() * 1.4,
                angle: kind === "tree" ? (Math.random() - 0.5) * 0.14 : (Math.random() - 0.5) * 0.45,
                color: kind === "tree" ? (Math.random() < 0.5 ? "#15803d" : "#16a34a") : pick(palette.speckColors),
                kind,
            });
        }
        return specks;
    }
    const kind: PileSpeck["kind"] =
        effectTheme === "flower" ? "petal" : effectTheme === "leaf" ? "leaf" : effectTheme === "apple" ? "apple" : "rect";
    const specks: PileSpeck[] = [];
    for (let i = 0; i < count; i++) {
        specks.push({
            xRatio: 0.02 + Math.random() * 0.96,
            yOffset: Math.random() * 0.85,
            w: kind === "apple" ? 4.4 + Math.random() * 2.2 : kind === "leaf" ? 4 + Math.random() * 3.2 : 2.8 + Math.random() * 3.2,
            h: kind === "apple" ? 4.2 + Math.random() * 2 : kind === "leaf" ? 2 + Math.random() * 1.6 : 1.4 + Math.random() * 1.8,
            angle: kind === "apple" ? (Math.random() - 0.5) * 0.8 : (Math.random() - 0.5) * Math.PI,
            color: pick(palette.speckColors),
            kind,
        });
    }
    return specks;
}

function drawParticle(context: CanvasRenderingContext2D, p: Particle) {
    context.save();
    context.translate(p.x, p.y);
    context.rotate(p.angle);
    context.globalAlpha = p.alpha;
    context.fillStyle = p.color;

    if (p.kind === "flake") {
        context.beginPath();
        context.arc(0, 0, p.size, 0, Math.PI * 2);
        context.fill();
    } else if (p.kind === "spark") {
        context.beginPath();
        context.arc(0, 0, p.size, 0, Math.PI * 2);
        context.fill();
    } else if (p.kind === "scrap" || p.kind === "confetti" || p.kind === "ribbon") {
        const halfW = p.size * 0.5;
        const halfH = p.size2 * 0.5;
        context.fillRect(-halfW, -halfH, p.size, p.size2);
    } else if (p.kind === "petal") {
        context.beginPath();
        context.ellipse(0, 0, p.size * 0.55, p.size2 * 0.48, 0, 0, Math.PI * 2);
        context.fill();
    } else if (p.kind === "blossom") {
        for (let i = 0; i < 5; i++) {
            const theta = (i * Math.PI * 2) / 5;
            context.beginPath();
            context.ellipse(
                Math.cos(theta) * p.size * 0.46,
                Math.sin(theta) * p.size * 0.46,
                p.size * 0.42,
                p.size * 0.28,
                theta,
                0,
                Math.PI * 2,
            );
            context.fill();
        }
        context.fillStyle = "#fde68a";
        context.beginPath();
        context.arc(0, 0, p.size * 0.22, 0, Math.PI * 2);
        context.fill();
    } else if (p.kind === "leaf") {
        const l = p.size * 0.65;
        const w = p.size2 * 0.62;
        context.beginPath();
        context.moveTo(-l, 0);
        context.quadraticCurveTo(0, -w * 1.4, l, 0);
        context.quadraticCurveTo(0, w * 1.4, -l, 0);
        context.fill();
    } else if (p.kind === "apple") {
        drawMiniApple(context, p.size, p.color);
    } else if (p.kind === "gift") {
        drawMiniGift(context, p.size, p.color);
    } else if (p.kind === "tree") {
        drawMiniTree(context, p.size, p.color);
    } else if (p.kind === "star") {
        drawFourPointStar(context, p.size, p.color);
    }

    context.restore();
}

function drawMiniGift(context: CanvasRenderingContext2D, size: number, color: string) {
    const half = size * 0.5;
    context.fillStyle = color;
    context.fillRect(-half, -half, size, size);
    // 金色十字丝带。
    context.fillStyle = "#facc15";
    context.fillRect(-size * 0.11, -half, size * 0.22, size);
    context.fillRect(-half, -size * 0.11, size, size * 0.22);
    // 顶部蝴蝶结。
    context.beginPath();
    context.ellipse(-size * 0.2, -half - size * 0.12, size * 0.19, size * 0.11, -0.35, 0, Math.PI * 2);
    context.ellipse(size * 0.2, -half - size * 0.12, size * 0.19, size * 0.11, 0.35, 0, Math.PI * 2);
    context.fill();
}

function drawMiniTree(context: CanvasRenderingContext2D, size: number, color: string) {
    // 褐色树干。
    context.fillStyle = "#78350f";
    context.fillRect(-size * 0.12, size * 0.34, size * 0.24, size * 0.26);
    // 双层松树冠。
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, -size * 0.28);
    context.lineTo(-size * 0.54, size * 0.38);
    context.lineTo(size * 0.54, size * 0.38);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(0, -size * 0.62);
    context.lineTo(-size * 0.38, size * 0.04);
    context.lineTo(size * 0.38, size * 0.04);
    context.closePath();
    context.fill();
    // 树顶小金星。
    drawFourPointStar(context, size * 0.26, "#facc15", 0, -size * 0.64);
}

function drawFourPointStar(
    context: CanvasRenderingContext2D,
    r: number,
    color: string,
    cx = 0,
    cy = 0,
) {
    const inner = r * 0.32;
    context.fillStyle = color;
    context.beginPath();
    for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const radius = i % 2 === 0 ? r : inner;
        const x = cx + Math.cos(angle) * radius;
        const y = cy + Math.sin(angle) * radius;
        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
    }
    context.closePath();
    context.fill();
}

function drawMiniApple(context: CanvasRenderingContext2D, r: number, color: string) {
    // 绘制带顶部微凹与高光的双瓣小苹果轮廓。
    context.fillStyle = color;
    context.beginPath();
    context.arc(-r * 0.34, r * 0.05, r * 0.66, 0, Math.PI * 2);
    context.arc(r * 0.34, r * 0.05, r * 0.66, 0, Math.PI * 2);
    context.fill();

    // 左上角柔和反光点。
    context.fillStyle = "rgba(255, 255, 255, 0.42)";
    context.beginPath();
    context.ellipse(-r * 0.48, -r * 0.14, r * 0.18, r * 0.28, -0.5, 0, Math.PI * 2);
    context.fill();

    // 褐色果柄。
    context.strokeStyle = "#78350f";
    context.lineWidth = Math.max(1, r * 0.18);
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(0, -r * 0.42);
    context.quadraticCurveTo(r * 0.1, -r * 0.85, r * 0.22, -r * 0.96);
    context.stroke();

    // 翠绿小叶子。
    context.fillStyle = "#22c55e";
    context.beginPath();
    context.ellipse(r * 0.4, -r * 0.72, r * 0.36, r * 0.19, -0.45, 0, Math.PI * 2);
    context.fill();
}

export type ComposerEffectCanvasProps = {
    theme: ComposerEffectTheme;
    density: number;
    pileHeight: number;
    className?: string;
    cascade?: ComposerEffectCascadeTargets | null;
};

/**
 * 纯 Canvas 动效层，可复用于前台创作对话框上方、首页级联流淌与后台管理实时预览。
 */
export function ComposerEffectCanvas({ theme, density, pileHeight, className, cascade }: ComposerEffectCanvasProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const host = canvas?.parentElement;
        const context = canvas?.getContext("2d");
        if (!canvas || !host || !context) return;

        let frame = 0;
        let geom: FlowGeometry = {
            canvasTop: 0,
            width: 1,
            height: 1,
            pileLeft: 0,
            pileWidth: 1,
            pileBaseY: 1,
            composerLeft: 0,
            composerRight: 1,
            composerTop: 1,
            composerBottom: 1,
            lowerLeft: 0,
            lowerRight: 1,
            lowerTop: 1,
            hasLower: false,
            flowMode: false,
        };
        let pile = new Float32Array(0);
        let specks: PileSpeck[] = [];
        const particles: Particle[] = [];
        const transients: Particle[] = [];
        const bursts: Burst[] = [];
        const clampedDensity = Math.max(20, Math.min(100, density));
        const clampedPile = Math.max(0, Math.min(28, pileHeight));
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let lastBurstAt = 0;
        let initialized = false;

        const spawnTopParticle = (palette: Palette, fromTop: boolean) => {
            if (geom.flowMode) {
                return makeAmbientParticle(
                    theme,
                    palette,
                    geom.width,
                    geom.pileBaseY,
                    fromTop,
                    geom.composerLeft - 22,
                    geom.composerRight + 22,
                );
            }
            return makeAmbientParticle(theme, palette, geom.width, geom.height, fromTop);
        };

        const seedCascadeParticle = (palette: Palette, ratio: number): Particle => {
            const p = spawnTopParticle(palette, false);
            const side: ParticleSide = Math.random() < 0.5 ? -1 : 1;
            p.side = side;

            if (ratio < 0.34) {
                p.stage = "top";
                p.y = Math.random() * Math.max(12, geom.pileBaseY * 0.85);
                return p;
            }

            if (ratio < 0.52) {
                p.stage = "composer-side";
                const dist = 5 + p.laneOffset * 0.7;
                p.x = side === -1 ? geom.composerLeft - dist : geom.composerRight + dist;
                p.y = geom.composerTop + Math.random() * Math.max(16, geom.composerBottom - geom.composerTop);
                p.vx = 0;
                p.vy = 0.75 + Math.random() * 0.7;
                return p;
            }

            const shelfGap = side === -1 ? geom.composerLeft - geom.lowerLeft : geom.lowerRight - geom.composerRight;
            if (ratio < 0.68 && geom.hasLower && shelfGap > 16) {
                p.stage = "shelf";
                const progress = Math.random();
                p.x =
                    side === -1
                        ? geom.composerLeft - progress * (geom.composerLeft - geom.lowerLeft + 4)
                        : geom.composerRight + progress * (geom.lowerRight - geom.composerRight + 4);
                const minY = geom.composerBottom + 3;
                const maxY = Math.max(minY, geom.lowerTop - 3);
                p.y = Math.min(maxY, Math.max(minY, geom.lowerTop - (5 + p.laneOffset * 0.45)));
                p.vx = side * (1.05 + p.flowSpeed * 0.85);
                p.vy = 0;
                return p;
            }

            p.stage = "flank";
            const startY = geom.hasLower ? geom.lowerTop : geom.composerBottom;
            const availMargin = side === -1 ? geom.lowerLeft : geom.width - geom.lowerRight;
            const spread = Math.min(54, Math.max(10, availMargin - 6));
            const offset = 5 + Math.random() * Math.max(4, spread - 5);
            p.x = side === -1 ? geom.lowerLeft - offset : geom.lowerRight + offset;
            p.x = Math.min(geom.width - 3, Math.max(3, p.x));
            p.y = startY + Math.random() * Math.max(40, geom.height - startY);
            p.vx = 0;
            p.vy = 0.6 + Math.random() * 0.75;
            return p;
        };

        const spawnFirecrackerBurst = (palette: Palette) => {
            const bx = geom.pileLeft + geom.pileWidth * (0.1 + Math.random() * 0.8);
            const by = Math.max(18, Math.min(geom.pileBaseY * 0.62, 20 + Math.random() * (geom.pileBaseY * 0.34)));
            bursts.push({
                x: bx,
                y: by,
                age: 0,
                maxAge: 28,
                color: Math.random() < 0.35 ? "#fbbf24" : "#ef4444",
            });
            const sparkCount = Math.round(10 + (clampedDensity / 100) * 14);
            for (let i = 0; i < sparkCount; i++) {
                const theta = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.3;
                const speed = 0.8 + Math.random() * 2.1;
                const isScrap = Math.random() < 0.45;
                transients.push({
                    x: bx,
                    y: by,
                    vx: Math.cos(theta) * speed,
                    vy: Math.sin(theta) * speed - 0.4,
                    size: isScrap ? 3.5 + Math.random() * 2.6 : 1.1 + Math.random() * 1.1,
                    size2: isScrap ? 1.8 + Math.random() * 1.4 : 0,
                    angle: Math.random() * Math.PI * 2,
                    spin: (Math.random() - 0.5) * 0.25,
                    phase: Math.random() * Math.PI * 2,
                    color: pick(isScrap ? palette.particles : palette.softParticles),
                    alpha: 1,
                    life: 0,
                    maxLife: isScrap ? 70 + Math.random() * 45 : 22 + Math.random() * 18,
                    kind: isScrap ? "scrap" : "spark",
                    stage: "top",
                    side: Math.random() < 0.5 ? -1 : 1,
                    laneOffset: 8,
                    flowSpeed: 0.5,
                });
            }
            if (transients.length > 180) transients.splice(0, transients.length - 180);
        };

        const measureGeometry = (): FlowGeometry => {
            if (!cascade) {
                const rect = host.getBoundingClientRect();
                const width = Math.max(1, Math.floor(rect.width));
                const height = Math.max(1, Math.floor(rect.height));
                return {
                    canvasTop: 0,
                    width,
                    height,
                    pileLeft: 0,
                    pileWidth: width,
                    pileBaseY: height,
                    composerLeft: 0,
                    composerRight: width,
                    composerTop: height,
                    composerBottom: height,
                    lowerLeft: 0,
                    lowerRight: width,
                    lowerTop: height,
                    hasLower: false,
                    flowMode: false,
                };
            }

            const stageRect = cascade.stageEl.getBoundingClientRect();
            const topSlotRect = cascade.topSlotEl.getBoundingClientRect();
            const trayRect = cascade.trayEl.getBoundingClientRect();
            const lowerRect = cascade.lowerEl?.getBoundingClientRect() ?? null;

            const canvasTop = Math.max(0, Math.round(topSlotRect.top - stageRect.top));
            const originY = stageRect.top + canvasTop;
            const width = Math.max(1, Math.floor(stageRect.width));

            const composerLeft = Math.max(0, Math.min(width - 1, trayRect.left - stageRect.left));
            const composerRight = Math.max(composerLeft + 1, Math.min(width, trayRect.right - stageRect.left));
            const composerTop = Math.max(48, Math.round(trayRect.top - originY));
            const composerBottom = Math.max(composerTop + 1, Math.round(trayRect.bottom - originY));

            const hasLower = Boolean(lowerRect && lowerRect.width > 0);
            const lowerLeft = hasLower ? Math.max(0, Math.min(width - 1, lowerRect!.left - stageRect.left)) : composerLeft;
            const lowerRight = hasLower
                ? Math.max(lowerLeft + 1, Math.min(width, lowerRect!.right - stageRect.left))
                : composerRight;
            const lowerTop = hasLower
                ? Math.max(composerBottom + 6, Math.round(lowerRect!.top - originY))
                : composerBottom + 48;

            const desiredDepth = hasLower
                ? lowerTop + Math.max(560, Math.round(window.innerHeight * 0.78))
                : composerBottom + 360;
            const minCascadeHeight = hasLower ? lowerTop + 40 : composerBottom + 40;
            const stageRemain = Math.max(minCascadeHeight, Math.floor(cascade.stageEl.scrollHeight - canvasTop));
            const height = Math.max(minCascadeHeight, Math.min(1400, Math.min(desiredDepth, stageRemain)));

            return {
                canvasTop,
                width,
                height,
                pileLeft: composerLeft,
                pileWidth: Math.max(1, Math.floor(composerRight - composerLeft)),
                pileBaseY: composerTop,
                composerLeft,
                composerRight,
                composerTop,
                composerBottom,
                lowerLeft,
                lowerRight,
                lowerTop,
                hasLower,
                flowMode: true,
            };
        };

        const syncLayout = () => {
            const nextGeom = measureGeometry();
            const prevPileWidth = pile.length;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);

            if (nextGeom.flowMode) {
                host.style.top = `${nextGeom.canvasTop}px`;
                host.style.height = `${nextGeom.height}px`;
            }

            const pixelW = Math.floor(nextGeom.width * dpr);
            const pixelH = Math.floor(nextGeom.height * dpr);
            if (canvas.width !== pixelW || canvas.height !== pixelH) {
                canvas.width = pixelW;
                canvas.height = pixelH;
            }
            context.setTransform(dpr, 0, 0, dpr, 0, 0);

            geom = nextGeom;
            const palette = readPalette(theme);

            // 仅在首次初始化或积雪宽度发生明显变化时重算堆积与颗粒，避免输入换行或异步内容加载导致闪烁。
            const pileWidthChanged = !initialized || Math.abs(geom.pileWidth - prevPileWidth) > 1;
            if (pileWidthChanged) {
                const nextPile = new Float32Array(geom.pileWidth);
                for (let x = 0; x < geom.pileWidth; x++) nextPile[x] = basePileHeight(x, geom.pileWidth, clampedPile);
                pile = nextPile;
                specks = buildPileSpecks(theme, palette, geom.pileWidth, clampedPile);

                const densityScale = clampedDensity / 60;
                const divisor = theme === "snow" ? 46 : theme === "firecracker" ? 68 : 54;
                const baseCount = Math.max(8, Math.round((geom.pileWidth / divisor) * densityScale));
                const count = geom.flowMode ? Math.min(220, Math.max(28, Math.round(baseCount * 3.2))) : baseCount;

                particles.length = 0;
                for (let i = 0; i < count; i++) {
                    particles.push(
                        geom.flowMode
                            ? seedCascadeParticle(palette, i / Math.max(1, count))
                            : spawnTopParticle(palette, false),
                    );
                }
                if (!initialized) {
                    transients.length = 0;
                    bursts.length = 0;
                    lastBurstAt = 0;
                }
                initialized = true;
            }
        };

        const localPileAt = (x: number) => {
            if (pile.length === 0) return 0;
            const column = Math.max(0, Math.min(pile.length - 1, Math.floor(x - geom.pileLeft)));
            return pile[column];
        };

        const drawPile = (palette: Palette) => {
            const pWidth = pile.length;
            if (clampedPile <= 0 || pWidth <= 1) return;
            const smooth = new Float32Array(pWidth);
            const radius = 7;
            for (let x = 0; x < pWidth; x++) {
                let sum = 0;
                let count = 0;
                const start = Math.max(0, x - radius);
                const end = Math.min(pWidth - 1, x + radius);
                for (let i = start; i <= end; i++) {
                    sum += pile[i];
                    count += 1;
                }
                smooth[x] = (sum / count) * cornerTaper(x, pWidth);
            }

            context.save();
            // 严格裁剪在输入框上边界以内，避免堆积模糊与描边渗入输入框内部。
            context.beginPath();
            context.rect(geom.pileLeft - 2, 0, pWidth + 4, geom.pileBaseY + 1);
            context.clip();

            context.beginPath();
            context.moveTo(geom.pileLeft, geom.pileBaseY + 4);
            context.lineTo(geom.pileLeft, geom.pileBaseY - smooth[0]);
            for (let x = 1; x < pWidth; x += 2) context.lineTo(geom.pileLeft + x, geom.pileBaseY - smooth[x]);
            context.lineTo(geom.pileLeft + pWidth, geom.pileBaseY - smooth[pWidth - 1]);
            context.lineTo(geom.pileLeft + pWidth, geom.pileBaseY + 4);
            context.closePath();

            const gradient = context.createLinearGradient(0, geom.pileBaseY - clampedPile - 4, 0, geom.pileBaseY);
            gradient.addColorStop(0, palette.pileTop);
            gradient.addColorStop(1, palette.pileBottom);
            context.save();
            context.filter = theme === "snow" ? "blur(1.1px)" : "blur(0.6px)";
            context.fillStyle = gradient;
            context.fill();
            context.restore();

            context.beginPath();
            context.moveTo(geom.pileLeft, geom.pileBaseY - smooth[0]);
            for (let x = 1; x < pWidth; x += 2) context.lineTo(geom.pileLeft + x, geom.pileBaseY - smooth[x]);
            context.lineTo(geom.pileLeft + pWidth - 1, geom.pileBaseY - smooth[pWidth - 1]);
            context.strokeStyle = palette.edge;
            context.lineWidth = theme === "snow" ? 1.3 : 1;
            context.stroke();

            if (specks.length > 0) {
                for (const s of specks) {
                    const sx = Math.max(0, Math.min(pWidth - 1, Math.floor(s.xRatio * pWidth)));
                    const localH = smooth[sx];
                    if (localH < 2.2) continue;
                    const sy = geom.pileBaseY - localH * (0.2 + s.yOffset * 0.78);
                    context.save();
                    context.translate(geom.pileLeft + sx, sy);
                    context.rotate(s.angle);
                    context.fillStyle = s.color;
                    context.globalAlpha = 0.88;
                    if (s.kind === "rect") {
                        context.fillRect(-s.w * 0.5, -s.h * 0.5, s.w, s.h);
                    } else if (s.kind === "petal") {
                        context.beginPath();
                        context.ellipse(0, 0, s.w * 0.5, s.h * 0.5, 0, 0, Math.PI * 2);
                        context.fill();
                    } else if (s.kind === "apple") {
                        drawMiniApple(context, s.w * 0.65, s.color);
                    } else if (s.kind === "gift") {
                        drawMiniGift(context, s.w, s.color);
                    } else if (s.kind === "tree") {
                        drawMiniTree(context, s.w, s.color);
                    } else if (s.kind === "bauble") {
                        context.fillStyle = s.color;
                        context.beginPath();
                        context.arc(0, 0, s.w * 0.5, 0, Math.PI * 2);
                        context.fill();
                        context.fillStyle = "rgba(255,255,255,0.5)";
                        context.beginPath();
                        context.arc(-s.w * 0.16, -s.w * 0.16, s.w * 0.14, 0, Math.PI * 2);
                        context.fill();
                    } else {
                        context.beginPath();
                        context.moveTo(-s.w * 0.55, 0);
                        context.quadraticCurveTo(0, -s.h * 1.15, s.w * 0.55, 0);
                        context.quadraticCurveTo(0, s.h * 1.15, -s.w * 0.55, 0);
                        context.fill();
                    }
                    context.restore();
                }
            }

            context.restore();
        };

        const addToPile = (x: number, amount: number) => {
            if (clampedPile <= 0 || amount <= 0 || pile.length === 0) return;
            const column = Math.max(0, Math.min(pile.length - 1, Math.floor(x - geom.pileLeft)));
            const reach = 6;
            for (let offset = -reach; offset <= reach; offset++) {
                const index = column + offset;
                if (index < 0 || index >= pile.length) continue;
                const falloff = 1 - Math.abs(offset) / (reach + 1);
                pile[index] = Math.min(clampedPile, pile[index] + amount * falloff);
            }
        };

        const updateCascadeParticle = (p: Particle, palette: Palette, time: number) => {
            const sway = Math.sin(time * 0.001 + p.phase) * (theme === "snow" ? 0.16 : 0.34);
            const midX = (geom.composerLeft + geom.composerRight) * 0.5;

            if (p.stage === "top") {
                p.y += p.vy;
                p.x += p.vx + sway;
                p.angle += p.spin;
                const minSpawnX = geom.composerLeft - 24;
                const maxSpawnX = geom.composerRight + 24;
                if (p.x < minSpawnX) p.x = maxSpawnX - 2;
                if (p.x > maxSpawnX) p.x = minSpawnX + 2;

                const outsideLeft = p.x < geom.composerLeft + 3;
                const outsideRight = p.x > geom.composerRight - 3;
                if ((outsideLeft || outsideRight) && p.y >= geom.composerTop - 4) {
                    p.stage = "composer-side";
                    p.side = outsideLeft ? -1 : 1;
                    p.vy = 0.75 + Math.random() * 0.7;
                    p.vx = 0;
                    return;
                }

                const floorY = clampedPile > 0 ? geom.pileBaseY - localPileAt(p.x) : geom.pileBaseY + 10;
                if (p.y >= floorY) {
                    addToPile(p.x, theme === "snow" ? p.size * 0.16 : 0.12);
                    const edgeRatio = (p.x - geom.composerLeft) / Math.max(1, geom.pileWidth);
                    const inEdgeZone = edgeRatio <= 0.32 || edgeRatio >= 0.68;
                    if (inEdgeZone || Math.random() < 0.25) {
                        p.stage = "top-slide";
                        p.side = p.x < midX ? -1 : 1;
                        p.y = geom.composerTop - localPileAt(p.x) - p.size * 0.45;
                        p.vx = 0;
                        p.vy = 0;
                    } else {
                        Object.assign(p, spawnTopParticle(palette, true));
                    }
                }
                return;
            }

            if (p.stage === "top-slide") {
                p.x += p.side * (0.95 + p.flowSpeed * 0.55);
                const targetY = geom.composerTop - localPileAt(p.x) - p.size * 0.45;
                p.y += (targetY - p.y) * 0.32;
                p.angle += p.spin * 1.4;
                if ((p.side === -1 && p.x <= geom.composerLeft - 3) || (p.side === 1 && p.x >= geom.composerRight + 3)) {
                    p.stage = "composer-side";
                    p.vx = p.side * (0.3 + Math.random() * 0.35);
                    p.vy = 0.5 + Math.random() * 0.4;
                }
                return;
            }

            if (p.stage === "composer-side") {
                const targetX =
                    p.side === -1
                        ? geom.composerLeft - (5 + p.laneOffset * 0.7)
                        : geom.composerRight + (5 + p.laneOffset * 0.7);
                p.vx *= 0.92;
                p.x += p.vx + (targetX - p.x) * 0.08 + sway * 0.65;
                if (p.side === -1) p.x = Math.min(geom.composerLeft - 3, Math.max(3, p.x));
                else p.x = Math.max(geom.composerRight + 3, Math.min(geom.width - 3, p.x));

                p.vy = Math.min(1.45, Math.max(0.75, p.vy + 0.018));
                p.y += p.vy;
                p.angle += p.spin;

                if (p.y >= geom.composerBottom + 5) {
                    const shelfGap =
                        p.side === -1 ? geom.composerLeft - geom.lowerLeft : geom.lowerRight - geom.composerRight;
                    if (geom.hasLower && shelfGap > 16) {
                        p.stage = "shelf";
                        p.vx = p.side * (1.05 + p.flowSpeed * 0.85);
                        p.vy = 0;
                    } else {
                        p.stage = "flank";
                        p.vx = 0;
                        p.vy = 0.6 + Math.random() * 0.75;
                    }
                }
                return;
            }

            if (p.stage === "shelf") {
                const speed = 1.05 + p.flowSpeed * 0.85;
                p.x += p.side * speed;
                const minY = geom.composerBottom + 3;
                const maxY = Math.max(minY, geom.lowerTop - 3);
                const targetY = Math.min(maxY, Math.max(minY, geom.lowerTop - (5 + p.laneOffset * 0.45)));
                p.y += (targetY - p.y) * 0.14 + Math.sin(time * 0.002 + p.phase) * 0.22;
                p.y = Math.min(maxY, Math.max(minY, p.y));
                p.angle += p.spin * 1.5;

                if ((p.side === -1 && p.x <= geom.lowerLeft - 4) || (p.side === 1 && p.x >= geom.lowerRight + 4)) {
                    p.stage = "flank";
                    p.vx = p.side * (0.25 + Math.random() * 0.3);
                    p.vy = 0.6 + Math.random() * 0.75;
                }
                return;
            }

            // flank：沿功能卡片与下方作品区外侧通道向下轻盈飘落并淡出。
            const availMargin = p.side === -1 ? geom.lowerLeft : geom.width - geom.lowerRight;
            const spread = Math.min(54, Math.max(10, availMargin - 6));
            const startY = geom.hasLower ? geom.lowerTop : geom.composerBottom;
            const fallProgress = Math.min(1, Math.max(0, (p.y - startY) / 360));
            const laneDist = 5 + Math.min(spread - 5, p.laneOffset * (0.55 + fallProgress * 1.45));
            const targetX = p.side === -1 ? geom.lowerLeft - laneDist : geom.lowerRight + laneDist;

            p.vx *= 0.94;
            p.x += p.vx + (targetX - p.x) * 0.05 + sway * 1.1;
            if (availMargin >= 10) {
                if (p.side === -1) p.x = Math.min(geom.lowerLeft - 4, Math.max(3, p.x));
                else p.x = Math.max(geom.lowerRight + 4, Math.min(geom.width - 3, p.x));
            } else {
                p.x = Math.min(geom.width - 3, Math.max(3, p.x));
            }

            p.vy = Math.min(1.35, Math.max(0.6, p.vy + 0.004));
            p.y += p.vy;
            p.angle += p.spin;

            if (p.y > geom.height + 12) {
                Object.assign(p, spawnTopParticle(palette, true));
            }
        };

        const draw = (time: number) => {
            const palette = readPalette(theme);
            context.clearRect(0, 0, geom.width, geom.height);

            if (!reduced && !document.hidden) {
                if (theme === "firecracker") {
                    const interval = Math.max(700, 2600 - clampedDensity * 16);
                    if (lastBurstAt === 0 || time - lastBurstAt > interval) {
                        spawnFirecrackerBurst(palette);
                        lastBurstAt = time;
                    }
                }

                for (const p of particles) {
                    if (geom.flowMode) {
                        updateCascadeParticle(p, palette, time);
                        continue;
                    }
                    p.y += p.vy;
                    p.x += p.vx + Math.sin(time * 0.001 + p.phase) * (theme === "snow" ? 0.16 : 0.34);
                    p.angle += p.spin;
                    if (p.x < -12) p.x = geom.width + 6;
                    if (p.x > geom.width + 12) p.x = -6;
                    const floorY = clampedPile > 0 ? geom.pileBaseY - localPileAt(p.x) : geom.height + 10;
                    if (p.y >= floorY) {
                        addToPile(p.x, theme === "snow" ? p.size * 0.16 : 0.12);
                        Object.assign(p, spawnTopParticle(palette, true));
                    }
                }

                for (let i = transients.length - 1; i >= 0; i--) {
                    const t = transients[i];
                    t.life += 1;
                    t.x += t.vx;
                    t.y += t.vy;
                    t.vx *= t.kind === "scrap" ? 0.97 : 0.94;
                    t.vy += t.kind === "scrap" ? 0.045 : 0.06;
                    t.angle += t.spin;
                    const progress = t.life / t.maxLife;
                    t.alpha = Math.max(0, 1 - progress * progress);
                    const inPileSpan = t.x >= geom.pileLeft && t.x <= geom.pileLeft + pile.length;
                    const floorY = clampedPile > 0 && inPileSpan ? geom.pileBaseY - localPileAt(t.x) : geom.pileBaseY + 10;
                    if (t.kind === "scrap" && inPileSpan && t.y >= floorY) {
                        addToPile(t.x, 0.16);
                        transients.splice(i, 1);
                        continue;
                    }
                    if (t.life >= t.maxLife || t.y > geom.pileBaseY + 14) {
                        transients.splice(i, 1);
                    }
                }

                for (let i = bursts.length - 1; i >= 0; i--) {
                    bursts[i].age += 1;
                    if (bursts[i].age >= bursts[i].maxAge) bursts.splice(i, 1);
                }
            }

            drawPile(palette);

            for (const b of bursts) {
                const progress = b.age / b.maxAge;
                const radius = 6 + progress * 22;
                context.save();
                context.globalAlpha = Math.max(0, (1 - progress) * 0.65);
                context.strokeStyle = b.color;
                context.lineWidth = 1.6;
                context.beginPath();
                context.arc(b.x, b.y, radius, 0, Math.PI * 2);
                context.stroke();
                context.restore();
            }

            for (const p of particles) {
                const fadeIn = p.stage === "top" ? Math.min(1, Math.max(0, p.y / 14)) : 1;
                let fadeOut = 1;
                if (geom.flowMode && p.stage === "flank") {
                    const startY = geom.hasLower ? geom.lowerTop : geom.composerBottom;
                    const fadeBand = Math.min(180, Math.max(40, (geom.height - startY) * 0.45));
                    const fadeStart = geom.height - fadeBand;
                    if (p.y > fadeStart) fadeOut = Math.max(0, 1 - (p.y - fadeStart) / fadeBand);
                    const availMargin = p.side === -1 ? geom.lowerLeft : geom.width - geom.lowerRight;
                    if (availMargin < 10) {
                        fadeOut *= Math.max(0, 1 - (p.y - startY) / 120);
                    }
                }
                const savedAlpha = p.alpha;
                p.alpha = savedAlpha * fadeIn * fadeOut;
                if (p.alpha > 0.01) drawParticle(context, p);
                p.alpha = savedAlpha;
            }

            for (const t of transients) {
                drawParticle(context, t);
            }

            if (!reduced) frame = requestAnimationFrame(draw);
        };

        syncLayout();
        const observer = new ResizeObserver(syncLayout);
        if (cascade) {
            // 级联模式只监听外层舞台和目标容器，避免修改 host.style.height 引发回调循环。
            observer.observe(cascade.stageEl);
            observer.observe(cascade.trayEl);
            if (cascade.lowerEl) observer.observe(cascade.lowerEl);
        } else {
            observer.observe(host);
        }
        window.addEventListener("resize", syncLayout);
        if (reduced) draw(0);
        else frame = requestAnimationFrame(draw);

        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            window.removeEventListener("resize", syncLayout);
        };
    }, [theme, density, pileHeight, cascade]);

    return <canvas ref={canvasRef} className={className ?? "absolute inset-0 size-full"} aria-hidden="true" />;
}

/**
 * 创作对话框上方的氛围动效：受后台「界面管理 · 对话框上方动效」控制，
 * 在首页自动扩展为沿输入框外沿滑落并顺着下方卡片两侧飘落的级联效果，
 * 开启时保留用户侧全局隐藏/显示按钮。
 */
export function ComposerEffect() {
    const translate = useTranslation();
    const enabled = useSiteSettingsStore((state) => state.settings.composerEffectEnabled);
    const theme = useSiteSettingsStore((state) => state.settings.composerEffectTheme);
    const density = useSiteSettingsStore((state) => state.settings.composerEffectDensity);
    const pileHeight = useSiteSettingsStore((state) => state.settings.composerEffectPileHeight);
    const cascadeEnabled = useSiteSettingsStore((state) => state.settings.composerEffectCascadeEnabled);
    const [hidden, setHidden] = useState(false);
    const [ready, setReady] = useState(false);
    const slotRef = useRef<HTMLDivElement>(null);
    const [cascadeTargets, setCascadeTargets] = useState<ComposerEffectCascadeTargets | null>(null);

    useEffect(() => {
        setHidden(window.localStorage.getItem(STORAGE_KEY) === "1");
        setReady(true);
    }, []);

    useEffect(() => {
        if (!enabled || !ready || hidden || !cascadeEnabled) {
            setCascadeTargets(null);
            return;
        }
        const topSlotEl = slotRef.current;
        if (!topSlotEl) return;
        const stageEl = topSlotEl.closest<HTMLElement>("[data-composer-effect-stage='true']");
        const trayEl = topSlotEl.parentElement?.querySelector<HTMLElement>("[data-composer-effect-tray='true']");
        if (!stageEl || !trayEl) {
            setCascadeTargets(null);
            return;
        }
        const lowerEl = stageEl.querySelector<HTMLElement>("[data-composer-effect-lower='true']");
        setCascadeTargets({ stageEl, topSlotEl, trayEl, lowerEl });
    }, [enabled, ready, hidden, cascadeEnabled]);

    if (!enabled || !ready) return null;

    const meta = getComposerEffectThemeMeta(theme);
    const Icon = meta.icon;
    const toggleClass =
        "pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 text-xs! text-[var(--studio-muted)]! shadow-[var(--studio-shadow)] transition hover:text-[var(--studio-ink)]!";

    if (hidden) {
        return (
            <div className="pointer-events-none relative z-10 mb-2 flex justify-end">
                <button
                    type="button"
                    className={toggleClass}
                    onClick={() => {
                        window.localStorage.removeItem(STORAGE_KEY);
                        setHidden(false);
                    }}
                >
                    <Icon className="size-3" strokeWidth={2} aria-hidden="true" />
                    {translate(meta.showKey)}
                </button>
            </div>
        );
    }

    return (
        <>
            <div
                ref={slotRef}
                className={
                    cascadeTargets
                        ? "pointer-events-none relative z-20 h-[96px] w-full"
                        : "pointer-events-none relative z-10 h-[96px] w-full transition-transform duration-[220ms] ease-out group-focus-within:-translate-y-0.5 motion-reduce:transition-none"
                }
                aria-hidden={false}
            >
                {cascadeTargets ? null : <ComposerEffectCanvas theme={theme} density={density} pileHeight={pileHeight} />}
                <button
                    type="button"
                    className={`absolute top-1.5 right-1.5 z-20 ${toggleClass}`}
                    onClick={() => {
                        window.localStorage.setItem(STORAGE_KEY, "1");
                        setHidden(true);
                    }}
                >
                    {translate(meta.hideKey)}
                    <X className="size-3" strokeWidth={2} aria-hidden="true" />
                </button>
            </div>
            {cascadeTargets
                ? createPortal(
                      <div
                          className="pointer-events-none absolute inset-x-0 z-[15] overflow-hidden"
                          style={{ top: 0, height: 96 }}
                          aria-hidden="true"
                      >
                          <ComposerEffectCanvas
                              theme={theme}
                              density={density}
                              pileHeight={pileHeight}
                              cascade={cascadeTargets}
                              className="block size-full"
                          />
                      </div>,
                      cascadeTargets.stageEl,
                  )
                : null}
        </>
    );
}
