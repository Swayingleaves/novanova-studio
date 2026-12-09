import { useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";

export type DownloadableMediaKind = "img" | "video" | "audio";

/** 将品牌名称规范化为安全的文件名前缀（全小写、去空白并替换非法文件名字符）。 */
export function resolveMediaDownloadPrefix(brandName?: string | null): string {
    const raw = (brandName ?? useSiteSettingsStore.getState().settings.brandName ?? "").trim();
    if (!raw) return "novanovastudio";
    const normalized = raw
        .toLowerCase()
        .replace(/\s+/g, "")
        .replace(/[\\/:*?"<>|]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return normalized || "novanovastudio";
}

export function createMediaDownloadFileName(
    kind: DownloadableMediaKind,
    extension?: string,
    date = new Date(),
    brandName?: string | null,
): string {
    const timestamp = [
        date.getFullYear().toString().padStart(4, "0"),
        (date.getMonth() + 1).toString().padStart(2, "0"),
        date.getDate().toString().padStart(2, "0"),
        date.getHours().toString().padStart(2, "0"),
        date.getMinutes().toString().padStart(2, "0"),
        date.getSeconds().toString().padStart(2, "0"),
    ].join("");
    const suffix = extension ? `.${extension.replace(/^\./, "")}` : "";
    return `${resolveMediaDownloadPrefix(brandName)}-${kind}-${timestamp}${suffix}`;
}
