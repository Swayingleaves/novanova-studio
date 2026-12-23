"use client";

import { useEffect, useRef, useState } from "react";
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
    return theme === "dark" || theme === "purple";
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
): Particle {
    const x = Math.random() * width;
    const y = fromTop ? -12 - Math.random() * 28 : Math.random() * height * 0.8;
    const phase = Math.random() * Math.PI * 2;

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
};

/**
 * 纯 Canvas 动效层，可复用于前台创作对话框上方与后台管理实时预览。
 */
export function ComposerEffectCanvas({ theme, density, pileHeight, className }: ComposerEffectCanvasProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const host = canvas?.parentElement;
        const context = canvas?.getContext("2d");
        if (!canvas || !host || !context) return;

        let frame = 0;
        let width = 0;
        let height = 0;
        let pile = new Float32Array(0);
        let specks: PileSpeck[] = [];
        const particles: Particle[] = [];
        const transients: Particle[] = [];
        const bursts: Burst[] = [];
        const clampedDensity = Math.max(20, Math.min(100, density));
        const clampedPile = Math.max(0, Math.min(28, pileHeight));
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let lastBurstAt = 0;

        const spawnFirecrackerBurst = (palette: Palette) => {
            const bx = width * (0.1 + Math.random() * 0.8);
            const by = Math.max(18, Math.min(height * 0.56, 20 + Math.random() * (height * 0.34)));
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
                });
            }
            if (transients.length > 180) transients.splice(0, transients.length - 180);
        };

        const resize = () => {
            const rect = host.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = Math.max(1, Math.floor(rect.width));
            height = Math.max(1, Math.floor(rect.height));
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            context.setTransform(dpr, 0, 0, dpr, 0, 0);

            const next = new Float32Array(width);
            for (let x = 0; x < width; x++) next[x] = basePileHeight(x, width, clampedPile);
            pile = next;

            const palette = readPalette(theme);
            specks = buildPileSpecks(theme, palette, width, clampedPile);

            const densityScale = clampedDensity / 60;
            const divisor = theme === "snow" ? 46 : theme === "firecracker" ? 68 : 54;
            const count = Math.max(8, Math.round((width / divisor) * densityScale));
            particles.length = 0;
            for (let i = 0; i < count; i++) {
                particles.push(makeAmbientParticle(theme, palette, width, height, false));
            }
            transients.length = 0;
            bursts.length = 0;
            lastBurstAt = 0;
        };

        const drawPile = (palette: Palette) => {
            if (clampedPile <= 0 || width <= 1) return;
            const smooth = new Float32Array(width);
            const radius = 7;
            for (let x = 0; x < width; x++) {
                let sum = 0;
                let count = 0;
                const start = Math.max(0, x - radius);
                const end = Math.min(width - 1, x + radius);
                for (let i = start; i <= end; i++) {
                    sum += pile[i];
                    count += 1;
                }
                smooth[x] = (sum / count) * cornerTaper(x, width);
            }

            context.beginPath();
            context.moveTo(0, height + 4);
            context.lineTo(0, height - smooth[0]);
            for (let x = 1; x < width; x += 2) context.lineTo(x, height - smooth[x]);
            context.lineTo(width, height - smooth[width - 1]);
            context.lineTo(width, height + 4);
            context.closePath();

            const gradient = context.createLinearGradient(0, height - clampedPile - 4, 0, height);
            gradient.addColorStop(0, palette.pileTop);
            gradient.addColorStop(1, palette.pileBottom);
            context.save();
            context.filter = theme === "snow" ? "blur(1.1px)" : "blur(0.6px)";
            context.fillStyle = gradient;
            context.fill();
            context.restore();

            context.beginPath();
            context.moveTo(0, height - smooth[0]);
            for (let x = 1; x < width; x += 2) context.lineTo(x, height - smooth[x]);
            context.lineTo(width - 1, height - smooth[width - 1]);
            context.strokeStyle = palette.edge;
            context.lineWidth = theme === "snow" ? 1.3 : 1;
            context.stroke();

            if (specks.length > 0) {
                for (const s of specks) {
                    const sx = Math.max(0, Math.min(width - 1, Math.floor(s.xRatio * width)));
                    const localH = smooth[sx];
                    if (localH < 2.2) continue;
                    const sy = height - localH * (0.2 + s.yOffset * 0.78);
                    context.save();
                    context.translate(sx, sy);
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
        };

        const addToPile = (x: number, amount: number) => {
            if (clampedPile <= 0 || amount <= 0) return;
            const column = Math.max(0, Math.min(width - 1, Math.floor(x)));
            const reach = 6;
            for (let offset = -reach; offset <= reach; offset++) {
                const index = column + offset;
                if (index < 0 || index >= width) continue;
                const falloff = 1 - Math.abs(offset) / (reach + 1);
                pile[index] = Math.min(clampedPile, pile[index] + amount * falloff);
            }
        };

        const draw = (time: number) => {
            const palette = readPalette(theme);
            context.clearRect(0, 0, width, height);

            if (!reduced && !document.hidden) {
                if (theme === "firecracker") {
                    const interval = Math.max(700, 2600 - clampedDensity * 16);
                    if (lastBurstAt === 0 || time - lastBurstAt > interval) {
                        spawnFirecrackerBurst(palette);
                        lastBurstAt = time;
                    }
                }

                for (const p of particles) {
                    p.y += p.vy;
                    p.x += p.vx + Math.sin(time * 0.001 + p.phase) * (theme === "snow" ? 0.16 : 0.34);
                    p.angle += p.spin;
                    if (p.x < -12) p.x = width + 6;
                    if (p.x > width + 12) p.x = -6;
                    const column = Math.max(0, Math.min(width - 1, Math.floor(p.x)));
                    const floorY = clampedPile > 0 ? height - pile[column] : height + 10;
                    if (p.y >= floorY) {
                        addToPile(p.x, theme === "snow" ? p.size * 0.16 : 0.12);
                        Object.assign(p, makeAmbientParticle(theme, palette, width, height, true));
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
                    const column = Math.max(0, Math.min(width - 1, Math.floor(t.x)));
                    const floorY = clampedPile > 0 ? height - pile[column] : height + 10;
                    if (t.kind === "scrap" && t.y >= floorY) {
                        addToPile(t.x, 0.16);
                        transients.splice(i, 1);
                        continue;
                    }
                    if (t.life >= t.maxLife || t.y > height + 14) {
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
                const fadeIn = Math.min(1, Math.max(0, p.y / 14));
                const savedAlpha = p.alpha;
                p.alpha = savedAlpha * fadeIn;
                drawParticle(context, p);
                p.alpha = savedAlpha;
            }

            for (const t of transients) {
                drawParticle(context, t);
            }

            if (!reduced) frame = requestAnimationFrame(draw);
        };

        resize();
        const observer = new ResizeObserver(resize);
        observer.observe(host);
        if (reduced) draw(0);
        else frame = requestAnimationFrame(draw);

        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
        };
    }, [theme, density, pileHeight]);

    return <canvas ref={canvasRef} className={className ?? "absolute inset-0 size-full"} aria-hidden="true" />;
}

/**
 * 创作对话框上方的氛围动效：受后台「界面管理 · 对话框上方动效」控制，
 * 开启时保留用户侧全局隐藏/显示按钮。
 */
export function ComposerEffect() {
    const translate = useTranslation();
    const enabled = useSiteSettingsStore((state) => state.settings.composerEffectEnabled);
    const theme = useSiteSettingsStore((state) => state.settings.composerEffectTheme);
    const density = useSiteSettingsStore((state) => state.settings.composerEffectDensity);
    const pileHeight = useSiteSettingsStore((state) => state.settings.composerEffectPileHeight);
    const [hidden, setHidden] = useState(false);
    const [ready, setReady] = useState(false);

    useEffect(() => {
        setHidden(window.localStorage.getItem(STORAGE_KEY) === "1");
        setReady(true);
    }, []);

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
        <div
            className="pointer-events-none relative z-10 h-[96px] w-full transition-transform duration-[220ms] ease-out group-focus-within:-translate-y-0.5 motion-reduce:transition-none"
            aria-hidden={false}
        >
            <ComposerEffectCanvas theme={theme} density={density} pileHeight={pileHeight} />
            <button
                type="button"
                className={`absolute top-1.5 right-1.5 z-10 ${toggleClass}`}
                onClick={() => {
                    window.localStorage.setItem(STORAGE_KEY, "1");
                    setHidden(true);
                }}
            >
                {translate(meta.hideKey)}
                <X className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
        </div>
    );
}
