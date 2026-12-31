"use client";
import { translateMessage as translate } from "@/features/locale/translate";


import { Cog } from "lucide-react";

import type { AiConfig } from "@/features/settings/stores/use-config-store";
import { resolveSupportedImageResolution } from "@/features/generation/lib/image-billing";
import { formatMidjourneySettingsSummary, resolveEvolinkMidjourneyVersion } from "@/features/generation/lib/evolink-midjourney";
import { ImageSettingsPanel, imageQualityLabel, imageResolutionLabel, imageSizeLabel, normalizeImageGenerationCount } from "@/features/generation/components/image-settings-panel";
import { SettingsPopoverShell } from "./settings-popover-shell";
import { useCanvasTheme } from "./canvas-theme-provider";

type CanvasImageSettingsPopoverProps = {
    config: AiConfig;
    onConfigChange: (key: keyof AiConfig, value: string) => void;
    onOpenChange?: (open: boolean) => void;
    buttonClassName?: string;
    placement?: "topLeft" | "top" | "topRight" | "bottomLeft" | "bottom" | "bottomRight";
    autoAdjustOverflow?: boolean;
    getPopupContainer?: (triggerNode: HTMLElement) => HTMLElement;
};

export function CanvasImageSettingsPopover({
    config,
    onConfigChange,
    onOpenChange,
    buttonClassName,
    placement = "topLeft",
}: CanvasImageSettingsPopoverProps) {
    const theme = useCanvasTheme();
    const summary = buildImageSettingsSummary(config);

    return (
        <SettingsPopoverShell
            summary={summary}
            icon={<Cog className="size-3.5 shrink-0" />}
            buttonClassName={buttonClassName}
            placement={placement}
            onOpenChange={onOpenChange}
            width={420}
        >
            <ImageSettingsPanel
                config={config}
                onConfigChange={(key, value) => onConfigChange(key, value)}
                theme={theme}
                showTitle={false}
                className="space-y-3.5"
            />
        </SettingsPopoverShell>
    );
}

function buildImageSettingsSummary(config: AiConfig) {
    const activeModel = config.imageModel || config.model;
    const mjVersion = resolveEvolinkMidjourneyVersion(config, activeModel);
    if (mjVersion) {
        return formatMidjourneySettingsSummary(mjVersion, config.midjourney, config.size);
    }
    const quality = config.quality || "auto";
    const resolution = resolveSupportedImageResolution(
        config.modelCosts,
        activeModel,
        config.imageResolution || "2K",
    );
    const size = config.size || "auto";
    const count = normalizeImageGenerationCount(config.count);
    return `${imageResolutionLabel(resolution)} · ${imageSizeLabel(size)} · ${imageQualityLabel(quality)} · ${count}张`;
}
