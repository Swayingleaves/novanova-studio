"use client";

import { useState } from "react";
import { Button, Tooltip } from "antd";
import { Cog } from "lucide-react";
import { CreationSettingsModal, SettingsRatioGlyph } from "@/features/generation/components/creation-settings-modal";
import { ImageSettingsPanel } from "@/features/generation/components/image-settings-panel";
import { imageQualitySummaryLabel } from "@/features/generation/lib/generation-settings-summary";
import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { canvasThemes } from "@/shared/lib/canvas-theme";
import type { ProductImageInput } from "@/services/api/ecommerce";

type Settings = Partial<Pick<ProductImageInput, "size" | "quality" | "resolution" | "count">>;

/** 套图每张独立设置比例，整套共用画质和分辨率。仅展示当前可编辑的参数。 */
export function EcommerceImageSettings({ value, onChange, title = "图片设置", model }: {
    value: Settings;
    onChange: (patch: Settings) => void;
    title?: string;
    model?: string;
}) {
    const [open, setOpen] = useState(false);
    const theme = useThemeStore(state => canvasThemes[state.resolvedTheme]);
    const { size, quality, resolution, count } = value;
    const summary = [size, imageQualitySummaryLabel(quality), resolution, count && count > 1 && count + " 张"].filter(Boolean).join(" · ");

    return <>
        <Tooltip title={summary}>
            <Button size="small" className="creation-composer-action min-w-0" aria-label={title + "，" + summary}
                icon={size ? <SettingsRatioGlyph ratio={size} /> : <Cog size={14} />} onClick={() => setOpen(true)}>
                <span className="creation-composer-action-label">{summary}</span>
            </Button>
        </Tooltip>
        {open && <CreationSettingsModal open title={title} onClose={() => setOpen(false)}>
            <ImageSettingsPanel theme={theme} showTitle={false} className="space-y-4"
                model={model}
                config={{ size, quality, imageResolution: resolution, count: count?.toString() }}
                showQuality={!!quality} showResolution={!!resolution} showRatio={!!size} showCount={!!count}
                countPresets={[1, 2, 3, 4]}
                onConfigChange={(key, next) => {
                    if (key === "count") onChange({ count: Number(next) });
                    else if (key === "imageResolution") onChange({ resolution: next });
                    else onChange({ [key]: next });
                }} />
        </CreationSettingsModal>}
    </>;
}
