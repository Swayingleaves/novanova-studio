"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowUp, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, LoaderCircle, RotateCcw, X } from "lucide-react";
import { Switch } from "antd";

import { useTranslation } from "@/features/locale/use-translation";
import type { TranslationKey } from "@/features/locale/translate";
import { CreditCostDisplay } from "@/features/generation/constants/credits";
import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import type { CanvasImageNode } from "../types";
import { useCanvasTheme } from "./canvas-theme-provider";
import {
    IMAGE_ANGLE_DEFAULT,
    IMAGE_ANGLE_FRAME,
    IMAGE_ANGLE_PRESETS,
    IMAGE_ANGLE_PRESET_ORDER,
    IMAGE_ANGLE_SCALE_ORDER,
    imageAngleFrameTilt,
    nudgeImageAngle,
    projectImageAngleCamera,
    type ImageAngle,
    type ImageAnglePresetId,
    type ImageAngleScale,
} from "../domain/canvas-image-angle";

const PRESET_LABEL: Record<ImageAnglePresetId, TranslationKey> = {
    custom: "canvas.angleCustom",
    fisheye: "canvas.angleFisheye",
    tilt: "canvas.angleTilt",
    frontHigh: "canvas.angleFrontHigh",
    frontLow: "canvas.angleFrontLow",
    wideHigh: "canvas.angleWideHigh",
    back: "canvas.angleBack",
};

const SCALE_LABEL: Record<ImageAngleScale, TranslationKey> = {
    wide: "canvas.angleWide",
    medium: "canvas.angleMedium",
    close: "canvas.angleClose",
};

const PRESET_PROMPT: Partial<Record<ImageAnglePresetId, TranslationKey>> = {
    fisheye: "canvas.anglePromptFisheye",
    tilt: "canvas.anglePromptTilt",
    frontHigh: "canvas.anglePromptFrontHigh",
    frontLow: "canvas.anglePromptFrontLow",
    wideHigh: "canvas.anglePromptWideHigh",
    back: "canvas.anglePromptBack",
};

const VIEW_SIZE = 188;
const VIEW_CENTER = VIEW_SIZE / 2;
const VIEW_RADIUS = 74;

export function CanvasImageAngleEditor({ node, creditCost, actualCostSettlement = false, generating, onClose, onSubmit }: {
    node: CanvasImageNode;
    creditCost: CreditAmount;
    actualCostSettlement?: boolean;
    generating: boolean;
    onClose: () => void;
    onSubmit: (prompt: string) => void;
}) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const media = useMediaUrl({ storageKey: node.content.storageKey, url: node.content.source, objectStorage: node.content.objectStorage, kind: "image" });
    const imageUrl = media.url || node.content.source;
    const [angle, setAngle] = useState<ImageAngle>(IMAGE_ANGLE_DEFAULT);
    const [promptVisible, setPromptVisible] = useState(false);

    useEffect(() => {
        setAngle(IMAGE_ANGLE_DEFAULT);
        setPromptVisible(false);
    }, [node.id]);

    const prompt = useMemo(() => describeAnglePrompt(angle, translate), [angle, translate]);
    const camera = projectImageAngleCamera(angle);
    const cameraX = VIEW_CENTER + camera.x * VIEW_RADIUS;
    const cameraY = VIEW_CENTER - camera.y * VIEW_RADIUS;
    const frame = IMAGE_ANGLE_FRAME[angle.scale] * VIEW_RADIUS * 2;
    const cameraRotation = Math.atan2(VIEW_CENTER - cameraY, VIEW_CENTER - cameraX) * (180 / Math.PI);
    const showGuide = Math.hypot(cameraX - VIEW_CENTER, cameraY - VIEW_CENTER) > frame / 2 + 8;

    const setCustom = (next: Partial<ImageAngle>) => setAngle((current) => ({ ...current, ...next, preset: "custom" }));

    return (
        <div
            className="rounded-2xl border p-3 shadow-2xl"
            style={{ background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">{translate("canvas.multiAngleTitle")}</span>
                <button type="button" className="grid size-7 place-items-center rounded-md text-xs!" style={{ color: theme.node.muted }} aria-label={translate("canvas.closeAngleEditor")} onClick={onClose}>
                    <X className="size-4" />
                </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
                {IMAGE_ANGLE_PRESET_ORDER.map((preset) => {
                    const active = angle.preset === preset;
                    return (
                        <button
                            key={preset}
                            type="button"
                            className="rounded-full border px-2.5 py-1 text-xs!"
                            style={{
                                background: active ? theme.node.text : "transparent",
                                color: active ? theme.node.panel : theme.node.muted,
                                borderColor: active ? theme.node.text : theme.node.stroke,
                            }}
                            aria-pressed={active}
                            onClick={() => setAngle(IMAGE_ANGLE_PRESETS[preset])}
                        >
                            {translate(PRESET_LABEL[preset])}
                        </button>
                    );
                })}
            </div>
            <div className="mt-3 grid grid-cols-[188px_minmax(0,1fr)] gap-4">
                <div className="relative h-[188px] overflow-hidden rounded-xl" style={{ background: theme.toolbar.itemHover }}>
                    <svg viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`} className="absolute inset-0 size-full" aria-hidden="true">
                        {SPHERE_RINGS.map((ring, index) => (
                            <polyline key={index} points={ring} fill="none" stroke={theme.node.faint} strokeWidth="1" opacity="0.55" />
                        ))}
                        {showGuide ? <line x1={cameraX} y1={cameraY} x2={VIEW_CENTER} y2={VIEW_CENTER} stroke={theme.node.muted} strokeWidth="1" opacity="0.7" /> : null}
                    </svg>
                    {imageUrl ? (
                        <img
                            src={imageUrl}
                            alt=""
                            className="pointer-events-none absolute rounded-md object-cover"
                            style={{ width: frame, height: frame, left: VIEW_CENTER, top: VIEW_CENTER, transform: `translate(-50%, -50%) rotate(${imageAngleFrameTilt(angle)}deg)` }}
                            onError={node.content.storageKey ? media.onError : undefined}
                        />
                    ) : null}
                    <span className="pointer-events-none absolute" style={{ left: cameraX, top: cameraY, color: theme.node.text, transform: `translate(-50%, -50%) rotate(${cameraRotation}deg)` }}>
                        <AngleCameraIcon />
                    </span>
                    <NudgeButton label={translate("canvas.angleNudgeUp")} className="left-1/2 top-1 -translate-x-1/2" onClick={() => setAngle((current) => nudgeImageAngle(current, 0, 15))}><ChevronUp className="size-3.5" /></NudgeButton>
                    <NudgeButton label={translate("canvas.angleNudgeDown")} className="bottom-1 left-1/2 -translate-x-1/2" onClick={() => setAngle((current) => nudgeImageAngle(current, 0, -15))}><ChevronDown className="size-3.5" /></NudgeButton>
                    <NudgeButton label={translate("canvas.angleNudgeLeft")} className="left-1 top-1/2 -translate-y-1/2" onClick={() => setAngle((current) => nudgeImageAngle(current, -15, 0))}><ChevronLeft className="size-3.5" /></NudgeButton>
                    <NudgeButton label={translate("canvas.angleNudgeRight")} className="right-1 top-1/2 -translate-y-1/2" onClick={() => setAngle((current) => nudgeImageAngle(current, 15, 0))}><ChevronRight className="size-3.5" /></NudgeButton>
                </div>
                <div className="flex min-w-0 flex-col justify-center gap-3">
                    <AngleSlider label={translate("canvas.angleOrbit")} min={0} max={360} value={angle.azimuth} display={`${angle.azimuth}°`} onChange={(azimuth) => setCustom({ azimuth })} />
                    <AngleSlider label={translate("canvas.angleElevation")} min={-90} max={90} value={angle.elevation} display={`${angle.elevation}°`} onChange={(elevation) => setCustom({ elevation })} />
                    <AngleSlider
                        label={translate("canvas.angleScale")}
                        min={0}
                        max={IMAGE_ANGLE_SCALE_ORDER.length - 1}
                        value={IMAGE_ANGLE_SCALE_ORDER.indexOf(angle.scale)}
                        display={translate(SCALE_LABEL[angle.scale])}
                        onChange={(index) => setCustom({ scale: IMAGE_ANGLE_SCALE_ORDER[index] || "medium" })}
                    />
                    <label className="flex items-center justify-between text-xs" style={{ color: theme.node.muted }}>
                        {translate("canvas.anglePromptToggle")}
                        <Switch size="small" checked={promptVisible} aria-label={translate("canvas.anglePromptToggle")} onChange={setPromptVisible} />
                    </label>
                    {promptVisible ? (
                        <p className="rounded-lg border px-3 py-2 text-xs leading-5" style={{ borderColor: theme.node.stroke, background: theme.toolbar.itemHover, color: theme.node.text }}>
                            {prompt}
                        </p>
                    ) : null}
                </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
                <button type="button" className="inline-flex items-center gap-1.5 text-xs!" style={{ color: theme.node.muted }} onClick={() => { setAngle(IMAGE_ANGLE_DEFAULT); setPromptVisible(false); }}>
                    <RotateCcw className="size-3.5" />
                    {translate("canvas.angleReset")}
                </button>
                <div className="flex items-center gap-3">
                    <CreditCostDisplay creditCost={creditCost} actualCostSettlement={actualCostSettlement} className="text-sm" />
                    <button
                        type="button"
                        className="grid size-10 place-items-center rounded-xl disabled:cursor-not-allowed disabled:opacity-40"
                        style={{ background: theme.node.text, color: theme.node.panel }}
                        disabled={generating}
                        aria-label={translate("canvas.angleGenerate")}
                        onClick={() => onSubmit(prompt)}
                    >
                        {generating ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : <ArrowUp className="size-4" />}
                    </button>
                </div>
            </div>
        </div>
    );
}

function describeAnglePrompt(angle: ImageAngle, translate: ReturnType<typeof useTranslation>) {
    const presetPrompt = PRESET_PROMPT[angle.preset];
    if (presetPrompt) return translate(presetPrompt);
    const azimuth = ((angle.azimuth % 360) + 360) % 360;
    const nearest = (target: number) => {
        const raw = Math.abs(azimuth - target) % 360;
        return Math.min(raw, 360 - raw);
    };
    const facing = nearest(0) <= 20
        ? translate("canvas.angleFacingFront")
        : nearest(180) <= 20
          ? translate("canvas.angleFacingBack")
          : nearest(90) <= 20
            ? translate("canvas.angleFacingRight")
            : nearest(270) <= 20
              ? translate("canvas.angleFacingLeft")
              : translate("canvas.angleFacingOrbit", { value0: angle.azimuth });
    const pitch = Math.abs(angle.elevation) < 8
        ? translate("canvas.anglePitchLevel")
        : translate(angle.elevation > 0 ? "canvas.anglePitchHigh" : "canvas.anglePitchLow", { value0: Math.abs(angle.elevation) });
    return translate("canvas.anglePromptCustom", { value0: translate(SCALE_LABEL[angle.scale]), value1: facing, value2: pitch });
}

function AngleSlider({ label, min, max, value, display, onChange }: { label: string; min: number; max: number; value: number; display: string; onChange: (value: number) => void }) {
    const theme = useCanvasTheme();
    return (
        <label className="grid grid-cols-[4.5rem_minmax(0,1fr)_3.25rem] items-center gap-2 text-xs" style={{ color: theme.node.muted }}>
            <span>{label}</span>
            <input
                type="range"
                min={min}
                max={max}
                step={1}
                value={value}
                aria-label={label}
                aria-valuetext={display}
                className="h-1 w-full cursor-pointer appearance-auto"
                style={{ accentColor: theme.node.activeStroke }}
                onChange={(event) => onChange(Number(event.currentTarget.value))}
            />
            <span className="text-right" style={{ color: theme.node.text }}>{display}</span>
        </label>
    );
}

function NudgeButton({ label, className, onClick, children }: { label: string; className: string; onClick: () => void; children: ReactNode }) {
    const theme = useCanvasTheme();
    return (
        <button type="button" className={`absolute grid size-6 place-items-center rounded-md text-xs! ${className}`} style={{ color: theme.node.muted }} aria-label={label} onClick={onClick}>
            {children}
        </button>
    );
}

function AngleCameraIcon() {
    return (
        <svg width="28" height="18" viewBox="0 0 28 18" aria-hidden="true">
            <rect x="1" y="3" width="16" height="12" rx="2.5" fill="currentColor" />
            <path d="M17 6.5 26 3.2v11.6L17 11.5Z" fill="currentColor" />
            <circle cx="8.5" cy="9" r="2.3" fill="#ff4d4f" />
        </svg>
    );
}

const SPHERE_RINGS = buildSphereRings();

function buildSphereRings() {
    const rings: string[] = [];
    const steps = 64;
    for (const latitude of [-75, -50, -25, 0, 25, 50, 75]) {
        rings.push(ringPoints((index) => point(latitude, (index / steps) * 360)));
    }
    for (let longitude = 0; longitude <= 90; longitude += 22.5) {
        rings.push(ringPoints((index) => point((index / steps) * 360 - 180, longitude)));
    }
    return rings;
}

function ringPoints(at: (index: number) => { x: number; y: number }) {
    return Array.from({ length: 65 }, (_, index) => {
        const point = at(index);
        return `${VIEW_CENTER + point.x * VIEW_RADIUS},${VIEW_CENTER - point.y * VIEW_RADIUS}`;
    }).join(" ");
}

function point(latitude: number, longitude: number) {
    const lat = (latitude * Math.PI) / 180;
    const lon = (longitude * Math.PI) / 180;
    return { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat) };
}
