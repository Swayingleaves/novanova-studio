"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import { type MouseEvent, type ReactNode, useEffect, useMemo } from "react";
import { ConfigProvider } from "antd";
import { availableImageResolutions } from "@/features/generation/lib/image-billing";
import { IMAGE_ASPECT_RATIOS, IMAGE_RESOLUTIONS, type ImageResolution } from "@/features/generation/lib/image-size-mappings";
import { resolveEvolinkMidjourneyVersion, type MidjourneyImageParams } from "@/features/generation/lib/evolink-midjourney";
import { MidjourneySettingsSection } from "./midjourney-settings-section";

import type { CanvasTheme } from "@/shared/lib/canvas-theme";
import { useConfigStore, type AiConfig } from "@/features/settings/stores/use-config-store";

/** 图片设置面板支持的配置键。 */
type ImageConfigKey = "quality" | "imageResolution" | "size" | "count";

type ImageSettingsPanelProps = {
    config: Partial<Pick<AiConfig, ImageConfigKey | "imageModel" | "model" | "modelCosts">>;
    onConfigChange: (key: ImageConfigKey, value: string) => void;
    theme: CanvasTheme;
    model?: string;
    resolutionOptions?: readonly ImageResolution[];
    showTitle?: boolean;
    className?: string;
    showCount?: boolean;
    showQuality?: boolean;
    showResolution?: boolean;
    showRatio?: boolean;
    countPresets?: readonly number[];
    midjourney?: MidjourneyImageParams;
    onMidjourneyChange?: (next: MidjourneyImageParams) => void;
};

/** 图片画质选项。 */
const createQualityPresets = (translator: typeof translate = translate) => ([
    { value: "low", get label() { return translator("generation.lowQuality_ebe981"); } },
    { value: "medium", get label() { return translator("generation.standardQuality_3da00d"); } },
    { value: "high", get label() { return translator("generation.highQuality_f31c44"); } },
]);

/** 图片清晰度选项使用全局 IMAGE_RESOLUTIONS。 */

/** 宽高比预设。 */
type RatioPreset = {
    value: string;
    label: string;
    w: number;
    h: number;
};

const RATIO_PRESETS: RatioPreset[] = IMAGE_ASPECT_RATIOS.map((value) => {
    const [w, h] = value.split(":").map(Number);
    return { value, label: value, w, h };
});

const IMAGE_COUNT_PRESETS = [1, 2, 4] as const;

export function ImageSettingsPanel({
    config,
    onConfigChange,
    theme,
    model,
    resolutionOptions,
    showTitle = true,
    className = "w-[320px] space-y-3.5 px-1 py-0.5",
    showCount = true,
    showQuality = true,
    showResolution = true,
    showRatio = true,
    countPresets = IMAGE_COUNT_PRESETS,
    midjourney,
    onMidjourneyChange,
}: ImageSettingsPanelProps) {
    const translate = useTranslation();
    const storeConfig = useConfigStore((state) => state.config);
    const storeUpdateConfig = useConfigStore((state) => state.updateConfig);
    const modelCosts = config.modelCosts ?? storeConfig.modelCosts;
    const activeModel = (model || config.imageModel || config.model || "").trim();
    const mjVersion = useMemo(
        () => resolveEvolinkMidjourneyVersion({ ...storeConfig, ...config }, activeModel),
        [storeConfig, config, activeModel],
    );
    const supportedResolutions = useMemo(
        () => (resolutionOptions?.length ? [...resolutionOptions] : availableImageResolutions(modelCosts, activeModel)),
        [resolutionOptions, modelCosts, activeModel],
    );
    const sizeRaw = config.size || "1:1";
    const matched = useMemo(() => matchRatio(sizeRaw), [sizeRaw, translate.locale]);
    const count = countPresets.includes(Number(config.count)) ? Number(config.count) : countPresets[0];
    const quality = config.quality || "medium";
    const rawResolution = (config.imageResolution || "").trim().toUpperCase();
    const imageResolution: ImageResolution = supportedResolutions.includes(rawResolution as ImageResolution)
        ? (rawResolution as ImageResolution)
        : !rawResolution && supportedResolutions.includes("2K")
          ? "2K"
          : (supportedResolutions[0] ?? "2K");

    // 切换模型或打开包含已下线清晰度的设置面板时，自动校准为当前模型支持的清晰度。
    useEffect(() => {
        if (mjVersion || !showResolution || !supportedResolutions.length || !rawResolution) return;
        if (!supportedResolutions.includes(rawResolution as ImageResolution)) {
            onConfigChange("imageResolution", imageResolution);
        }
    }, [mjVersion, showResolution, supportedResolutions, rawResolution, imageResolution, onConfigChange]);

    if (mjVersion) {
        return (
            <ImageSettingsTheme theme={theme}>
                <MidjourneySettingsSection
                    version={mjVersion}
                    params={midjourney ?? storeConfig.midjourney}
                    onChange={onMidjourneyChange ?? ((next) => storeUpdateConfig("midjourney", next))}
                    size={sizeRaw}
                    onSizeChange={(nextSize) => onConfigChange("size", nextSize)}
                    theme={theme}
                    showTitle={showTitle}
                    className={className}
                />
            </ImageSettingsTheme>
        );
    }

    return (
        <ImageSettingsTheme theme={theme}>
            <div className={className} style={{ color: theme.node.text }} onMouseDown={stopAndBlur}>
                {showTitle ? <PanelHeading text={translate("generation.imageSettings")} theme={theme} /> : null}

                {showQuality && <Field label={translate("generation.quality")} theme={theme}>
                    <ChipRow columns={3} theme={theme}>
                        {createQualityPresets(translate).map((item) => (
                            <Chip key={item.value} active={quality === item.value} theme={theme} onMouseDown={stopDown} onClick={() => onConfigChange("quality", item.value)}>
                                {item.label}
                            </Chip>
                        ))}
                    </ChipRow>
                </Field>}

                {showResolution && <Field label={translate("generation.resolution")} theme={theme}>
                    <ChipRow columns={Math.max(1, supportedResolutions.length)} theme={theme}>
                        {supportedResolutions.map((resolution) => (
                            <Chip key={resolution} active={imageResolution === resolution} theme={theme} onMouseDown={stopDown} onClick={() => onConfigChange("imageResolution", resolution)}>
                                {resolution}
                            </Chip>
                        ))}
                    </ChipRow>
                </Field>}

                {showRatio && <Field label={translate("generation.aspectRatio")} theme={theme}>
                    <div className="grid grid-cols-5 gap-2">
                        {RATIO_PRESETS.map((preset) => {
                            const active = matched.value === preset.value;
                            return (
                                <button
                                    key={preset.value}
                                    type="button"
                                    className="flex h-20 flex-col items-center justify-center gap-1 rounded-lg border text-xs transition-colors"
                                    style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, color: active ? "var(--studio-action-foreground)" : theme.node.text, background: active ? theme.node.activeStroke : "transparent" }}
                                    onMouseDown={stopDown}
                                    onClick={() => onConfigChange("size", preset.value)}
                                >
                                    <RatioGlyph w={preset.w} h={preset.h} color={active ? "var(--studio-action-foreground)" : theme.node.text} />
                                    {preset.label}
                                </button>
                            );
                        })}
                    </div>
                </Field>}

                {showCount ? (
                    <Field label={translate("generation.outputCount")} theme={theme}>
                        <ChipRow columns={countPresets.length} theme={theme}>
                            {countPresets.map((n) => (
                                <Chip key={n} active={count === n} theme={theme} onMouseDown={stopDown} onClick={() => onConfigChange("count", String(n))}>
                                    {n}{translate("generation.images")}</Chip>
                            ))}
                        </ChipRow>
                    </Field>
                ) : null}
            </div>
        </ImageSettingsTheme>
    );
}

/** 为子树内的 antd 控件注入画布主题 token。 */
export function ImageSettingsTheme({ theme, children }: { theme: CanvasTheme; children: ReactNode }) {
    return (
        <ConfigProvider
            theme={{
                token: {
                    colorBgContainer: theme.toolbar.panel,
                    colorBgElevated: theme.node.panel,
                    colorBorder: theme.node.stroke,
                    colorPrimary: theme.node.activeStroke,
                    colorText: theme.node.text,
                    colorTextLightSolid: "#ffffff",
                },
                components: {
                    Segmented: {
                        itemSelectedBg: theme.node.activeStroke,
                        // 选中项文字取主色反色，暗色主题下浅绿底配深字，和下方比例、清晰度按钮保持一致。
                        itemSelectedColor: "var(--studio-action-foreground)",
                    },
                    Button: {
                        primaryColor: theme.toolbar.activeGradientText,
                        defaultBg: theme.toolbar.panel,
                        defaultBorderColor: theme.node.stroke,
                        defaultColor: theme.node.text,
                    },
                },
            }}
        >
            {children}
        </ConfigProvider>
    );
}

export function imageQualityLabel(value: string): string {
    return createQualityPresets().find((item) => item.value === value)?.label ?? value;
}

export function imageResolutionLabel(value: string): string {
    return normalizeImageResolution(value);
}

export function imageSizeLabel(size: string): string {
    return matchRatio(size).label ?? size;
}

// ---- 内部工具 ----

function PanelHeading({ text, theme }: { text: string; theme: CanvasTheme }) {
    return <div className="text-base font-semibold" style={{ color: theme.node.text }}>{text}</div>;
}

function Field({ label, theme, trailing, children }: { label: string; theme: CanvasTheme; trailing?: ReactNode; children: ReactNode }) {
    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: theme.node.muted }}>{label}</span>
                {trailing}
            </div>
            {children}
        </div>
    );
}

function ChipRow({ columns, theme: _theme, children }: { columns: number; theme: CanvasTheme; children: ReactNode }) {
    return <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>{children}</div>;
}

function Chip({ active, theme, onMouseDown, onClick, children }: { active: boolean; theme: CanvasTheme; onMouseDown: (e: MouseEvent) => void; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            className="h-10 rounded-lg border text-xs transition-colors"
            style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, color: active ? "var(--studio-action-foreground)" : theme.node.text, background: active ? theme.node.activeStroke : "transparent" }}
            onMouseDown={onMouseDown}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

/** 按真实宽高比绘制一个方框作为比例缩略。 */
function RatioGlyph({ w, h, color }: { w: number; h: number; color: string }) {
    if (!w || !h) return <span className="h-5 w-5" />;
    const r = w / h;
    const boxW = r >= 1 ? 22 : Math.max(8, 22 * r);
    const boxH = r >= 1 ? Math.max(8, 22 / r) : 22;
    return (
        <span className="grid h-5 w-6 place-items-center">
            <span className="rounded-[2px] border" style={{ width: boxW, height: boxH, borderColor: color }} />
        </span>
    );
}

function matchRatio(size: string): RatioPreset {
    return RATIO_PRESETS.find((preset) => preset.value === size) ?? RATIO_PRESETS[0];
}

export function normalizeImageGenerationCount(value: string | number): 1 | 2 | 4 {
    const count = Math.floor(Math.abs(Number(value)) || 1);
    return count === 2 || count === 4 ? count : 1;
}

function normalizeImageResolution(value: string): ImageResolution {
    const normalized = value.toUpperCase();
    return IMAGE_RESOLUTIONS.includes(normalized as ImageResolution) ? (normalized as ImageResolution) : "2K";
}

function stopDown(event: MouseEvent) {
    event.stopPropagation();
}

function stopAndBlur(event: MouseEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (document.activeElement instanceof HTMLElement && event.currentTarget.contains(document.activeElement)) {
        document.activeElement.blur();
    }
}
