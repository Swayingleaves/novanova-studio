"use client";
import { useTranslation } from "@/features/locale/use-translation";

/**
 * 图片左上角的 “AI生成” 视觉标识（即梦风格磨砂玻璃）。
 * <p>
 * 只是展示层覆盖，不参与下载；下载时由 canvas 把同样的标识画进文件像素。
 */
export function WatermarkBadge({ className = "", size = "sm" }: { className?: string; size?: "sm" | "md" }) {
    const translate = useTranslation();
    const prominent = size === "md";
    return (
        <span aria-hidden="true" className={`pointer-events-none absolute left-2 top-2 z-10 inline-flex select-none items-center rounded-lg border border-white/55 bg-white/15 font-medium leading-none text-white/95 shadow-sm backdrop-blur-sm ${prominent ? "gap-1.5 px-2.5 py-1.5 text-[15px]" : "gap-1 px-2 py-1 text-[11px]"} ${className}`}>
            <span className={`rounded-full border border-white/90 ${prominent ? "size-2.5" : "size-2"}`} />
            {translate("common.aiWatermarkBadge")}
        </span>
    );
}
