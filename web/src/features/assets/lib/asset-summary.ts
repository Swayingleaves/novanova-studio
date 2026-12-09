import { formatBytes } from "@/features/generation/lib/image-utils";
import { translateMessage } from "@/features/locale/translate";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import type { Asset } from "../stores/use-asset-store";

/** 格式化资产摘要，只展示实际存在的有效尺寸或音频时长。 */
export function formatAssetSummary(asset: Asset, separator = "，"): string {
    if (asset.kind === "text") return asset.data.content;
    if (asset.kind === "audio") {
        const duration = Number.isFinite(asset.data.durationMs) && (asset.data.durationMs || 0) > 0
            ? formatAudioTime((asset.data.durationMs || 0) / 1000)
            : "";
        return [duration, formatBytes(asset.data.bytes) || translateMessage("assets.unknownSize"), asset.data.mimeType]
            .filter(Boolean).join(separator);
    }
    const { width, height, bytes, mimeType } = asset.data;
    const dimensions = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
        ? `${width} × ${height}` : "";
    return [dimensions, formatBytes(bytes) || translateMessage("assets.unknownSize"), mimeType]
        .filter(Boolean).join(separator);
}
