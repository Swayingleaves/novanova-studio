import { resolveMediaUrl } from "@/features/storage/services/file-storage";
import { agnesVideoMaxSeconds, isAgnesVideoConfig } from "./agnes-video";
import { isMiniMaxH3VideoConfig } from "./minimax-h3-video";
import { isSeedanceVideoConfig } from "./seedance-video";
import { resolveModelRequestConfig, type AiConfig } from "@/features/settings/stores/use-config-store";
import { DEFAULT_VIDEO_MAXIMUM_DURATION_SECONDS, resolveBillingMaximumDurationSeconds } from "./video-billing";
import { readVideoModeDurationRange, readVideoModelConfiguration } from "./video-generation-constraints";

export type VideoDurationRange = {
    min: number;
    max: number;
    unlimited?: boolean;
};

/**
 * 读取当前视频模型支持的生成时长范围。
 */
export function readVideoDurationRange(config: AiConfig): VideoDurationRange | null {
    const model = readVideoModelConfiguration(config);
    if (model?.isCustomModel) {
        return readVideoModeDurationRange(model.videoGenerationConstraints?.[config.videoGenerationMode]);
    }
    const billingMax = resolveBillingMaximumDurationSeconds(model?.videoBillingConfiguration);
    const resolvedConfig = resolveModelRequestConfig(config, config.videoModel || config.model);
    if (isSeedanceVideoConfig(resolvedConfig) || isMiniMaxH3VideoConfig(resolvedConfig)) {
        return billingMax === null ? { min: 4, max: DEFAULT_VIDEO_MAXIMUM_DURATION_SECONDS, unlimited: true } : { min: 4, max: billingMax };
    }
    if (isAgnesVideoConfig(resolvedConfig)) {
        const defaultAgnesMax = Math.min(DEFAULT_VIDEO_MAXIMUM_DURATION_SECONDS, Math.floor(agnesVideoMaxSeconds(resolvedConfig.vquality)));
        return billingMax === null ? { min: 1, max: defaultAgnesMax, unlimited: true } : { min: 1, max: billingMax };
    }
    return billingMax === null ? { min: 1, max: DEFAULT_VIDEO_MAXIMUM_DURATION_SECONDS, unlimited: true } : { min: 1, max: billingMax };
}

/**
 * 判断镜头时长是否被当前视频模型支持。
 */
export function isVideoDurationSupported(config: AiConfig, durationSeconds: number): boolean {
    if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 1) return false;
    const range = readVideoDurationRange(config);
    return range !== null && durationSeconds >= range.min && (Boolean(range.unlimited) || durationSeconds <= range.max);
}

/**
 * 将毫秒或秒级视频时长向上取整为至少 1 秒的整数秒数；无效时长返回 null。
 */
export function normalizeUpscaleVideoSeconds(durationMs?: number | null, durationSeconds?: number | null): number | null {
    if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
        return Math.max(1, Math.ceil(durationMs / 1000));
    }
    if (typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0) {
        return Math.max(1, Math.ceil(durationSeconds));
    }
    return null;
}

/**
 * 探测视频资源时长（向上取整秒）：优先使用已有 durationMs，否则在浏览器端读取视频元数据。
 */
export async function probeVideoDurationSeconds(input: { url?: string; storageKey?: string; durationMs?: number | null }): Promise<number | null> {
    const direct = normalizeUpscaleVideoSeconds(input.durationMs);
    if (direct !== null) return direct;
    if (typeof document === "undefined") return null;
    const resolvedUrl = await resolveMediaUrl(input.storageKey, input.url || "").catch(() => input.url || "");
    if (!resolvedUrl?.trim()) return null;
    return new Promise((resolve) => {
        const video = document.createElement("video");
        let settled = false;
        const finish = (seconds: number | null) => {
            if (settled) return;
            settled = true;
            video.removeAttribute("src");
            video.load();
            resolve(seconds);
        };
        const timer = window.setTimeout(() => finish(null), 6000);
        video.preload = "metadata";
        video.muted = true;
        video.onloadedmetadata = () => {
            window.clearTimeout(timer);
            finish(normalizeUpscaleVideoSeconds(null, video.duration));
        };
        video.onerror = () => {
            window.clearTimeout(timer);
            finish(null);
        };
        video.src = resolvedUrl;
    });
}
