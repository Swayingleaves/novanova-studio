"use client";

import { useEffect, useRef, useState } from "react";
import { Snowflake, X } from "lucide-react";

import { useTranslation } from "@/features/locale/use-translation";

const STORAGE_KEY = "creation-composer-snow-hidden";
const PILE_CAP = 16;

type Flake = { x: number; y: number; r: number; vy: number; vx: number; phase: number; soft: boolean };

type Palette = { flake: string; flakeSoft: string; pileTop: string; pileBottom: string; edge: string };

function readPalette(): Palette {
    const theme = document.documentElement.dataset.theme;
    if (theme === "dark" || theme === "purple") {
        return {
            flake: "rgba(232, 242, 255, 0.94)",
            flakeSoft: "rgba(186, 214, 244, 0.62)",
            pileTop: "rgba(214, 230, 248, 0.08)",
            pileBottom: "rgba(198, 220, 242, 0.62)",
            edge: "rgba(255, 255, 255, 0.72)",
        };
    }
    return {
        flake: "rgba(96, 158, 214, 0.92)",
        flakeSoft: "rgba(146, 188, 224, 0.62)",
        pileTop: "rgba(186, 216, 238, 0.02)",
        pileBottom: "rgba(154, 196, 228, 0.82)",
        edge: "rgba(255, 255, 255, 0.9)",
    };
}

function cornerTaper(x: number, width: number) {
    const corner = Math.min(x, width - 1 - x);
    return Math.min(1, Math.max(0, corner / 14));
}

function driftHeight(x: number, width: number) {
    const raw = 7 + Math.sin(x * 0.045) * 2.2 + Math.sin(x * 0.012 + 1.2) * 3.2 + Math.sin(x * 0.11 + 0.4) * 1.2;
    return raw * cornerTaper(x, width);
}

function makeFlake(width: number, height: number, fromTop: boolean): Flake {
    return {
        x: Math.random() * width,
        y: fromTop ? -10 - Math.random() * 28 : Math.random() * height * 0.82,
        r: Math.random() < 0.16 ? 1.7 + Math.random() * 0.7 : 0.65 + Math.random() * 1.05,
        vy: 0.26 + Math.random() * 0.5,
        vx: (Math.random() - 0.5) * 0.22,
        phase: Math.random() * Math.PI * 2,
        soft: Math.random() < 0.45,
    };
}

/** 图片和视频对话框上方的落雪：雪花落下后堆在输入框上沿，可关掉并记住。 */
export function ComposerSnow() {
    const translate = useTranslation();
    const hostRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [hidden, setHidden] = useState(false);
    const [ready, setReady] = useState(false);

    useEffect(() => {
        setHidden(window.localStorage.getItem(STORAGE_KEY) === "1");
        setReady(true);
    }, []);

    useEffect(() => {
        if (!ready || hidden) return;
        const host = hostRef.current;
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!host || !canvas || !context) return;

        let frame = 0;
        let width = 0;
        let height = 0;
        let pile = new Float32Array(0);
        const flakes: Flake[] = [];
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        const resize = () => {
            const rect = host.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = Math.max(1, Math.floor(rect.width));
            height = Math.max(1, Math.floor(rect.height));
            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            const next = new Float32Array(width);
            for (let x = 0; x < width; x++) next[x] = driftHeight(x, width);
            pile = next;
            const count = Math.max(12, Math.round(width / 46));
            while (flakes.length < count) flakes.push(makeFlake(width, height, false));
            flakes.length = count;
        };

        const drawPile = (palette: Palette) => {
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
            const gradient = context.createLinearGradient(0, height - PILE_CAP - 4, 0, height);
            gradient.addColorStop(0, palette.pileTop);
            gradient.addColorStop(1, palette.pileBottom);
            context.save();
            context.filter = "blur(1.1px)";
            context.fillStyle = gradient;
            context.fill();
            context.restore();
            context.beginPath();
            context.moveTo(0, height - smooth[0]);
            for (let x = 1; x < width; x += 2) context.lineTo(x, height - smooth[x]);
            context.lineTo(width - 1, height - smooth[width - 1]);
            context.strokeStyle = palette.edge;
            context.lineWidth = 1.3;
            context.stroke();
        };

        const draw = (time: number) => {
            const palette = readPalette();
            context.clearRect(0, 0, width, height);
            if (!reduced && !document.hidden) {
                for (const flake of flakes) {
                    flake.y += flake.vy;
                    flake.x += flake.vx + Math.sin(time * 0.001 + flake.phase) * 0.16;
                    if (flake.x < -6) flake.x = width + 2;
                    if (flake.x > width + 6) flake.x = -2;
                    const column = Math.max(0, Math.min(width - 1, Math.floor(flake.x)));
                    if (flake.y < height - pile[column]) continue;
                    const reach = 6;
                    for (let offset = -reach; offset <= reach; offset++) {
                        const index = column + offset;
                        if (index < 0 || index >= width) continue;
                        const falloff = 1 - Math.abs(offset) / (reach + 1);
                        pile[index] = Math.min(PILE_CAP, pile[index] + flake.r * 0.16 * falloff);
                    }
                    Object.assign(flake, makeFlake(width, height, true));
                }
            }
            drawPile(palette);
            for (const flake of flakes) {
                context.globalAlpha = Math.min(1, Math.max(0, flake.y / 14));
                context.fillStyle = flake.soft ? palette.flakeSoft : palette.flake;
                context.beginPath();
                context.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
                context.fill();
            }
            context.globalAlpha = 1;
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
    }, [ready, hidden]);

    if (!ready) return null;

    const toggleClass = "pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface)] px-2.5 text-xs! text-[var(--studio-muted)]! shadow-[var(--studio-shadow)] transition hover:text-[var(--studio-ink)]!";

    if (hidden) {
        return (
            <div className="pointer-events-none relative z-10 mb-2 flex justify-end">
                <button type="button" className={toggleClass} onClick={() => {
                    window.localStorage.removeItem(STORAGE_KEY);
                    setHidden(false);
                }}>
                    <Snowflake className="size-3" strokeWidth={2} aria-hidden="true" />
                    {translate("generation.showSnow")}
                </button>
            </div>
        );
    }

    return (
        <div
            ref={hostRef}
            className="pointer-events-none relative z-10 h-[96px] w-full transition-transform duration-[220ms] ease-out group-focus-within:-translate-y-0.5 motion-reduce:transition-none"
            aria-hidden={false}
        >
            <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden="true" />
            <button
                type="button"
                className={`absolute top-1.5 right-1.5 z-10 ${toggleClass}`}
                onClick={() => {
                    window.localStorage.setItem(STORAGE_KEY, "1");
                    setHidden(true);
                }}
            >
                {translate("generation.hideSnow")}
                <X className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
        </div>
    );
}
