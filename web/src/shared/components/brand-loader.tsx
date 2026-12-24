"use client";

import { useId } from "react";

export type BrandLoaderSize = "md" | "lg" | "xl";
export type BrandLoaderVariant = "brand" | "mono";

type BrandLoaderProps = {
    size?: BrandLoaderSize;
    variant?: BrandLoaderVariant;
    label?: string;
    ariaLabel?: string;
    className?: string;
};

const SIZE_CLASS_MAP: Record<BrandLoaderSize, string> = {
    md: "size-7",
    lg: "size-14",
    xl: "size-16",
};

/**
 * 渲染与 Novanova Studio 矢量 Logo 一致的「成笔点星」加载动画。
 *
 * @param props BrandLoaderProps 尺寸、配色变体、可选状态文案与无障碍标签
 * @return JSX.Element 品牌加载状态指示器
 */
export function BrandLoader({ size = "lg", variant = "brand", label, ariaLabel, className = "" }: BrandLoaderProps) {
    const gradientPrefix = useId().replace(/:/g, "");
    const leftGradientId = `${gradientPrefix}-left`;
    const rightGradientId = `${gradientPrefix}-right`;
    const strokeGradientId = `${gradientPrefix}-stroke`;
    const isBrand = variant === "brand";
    const sizeClass = SIZE_CLASS_MAP[size];
    const resolvedAriaLabel = label ? undefined : ariaLabel;

    return (
        <div
            className={`inline-flex flex-col items-center justify-center gap-3 ${className}`}
            role="status"
            aria-live="polite"
            aria-label={resolvedAriaLabel}
            data-brand-loader="true"
            data-brand-loader-variant={variant}
        >
            <svg
                viewBox="0 0 100 100"
                className={`${sizeClass} overflow-visible ${isBrand ? "" : "text-[var(--studio-action)]"}`}
                aria-hidden="true"
            >
                {isBrand ? (
                    <defs>
                        <linearGradient id={leftGradientId} x2="0" y2="1">
                            <stop stopColor="#d498f2" />
                            <stop offset="1" stopColor="#9070fa" />
                        </linearGradient>
                        <linearGradient id={rightGradientId} x2="0" y2="1">
                            <stop stopColor="#f7a9c1" />
                            <stop offset="1" stopColor="#ff76c0" />
                        </linearGradient>
                        <linearGradient id={strokeGradientId} x1="40.3" y1="0" x2="55.3" y2="0" gradientUnits="userSpaceOnUse">
                            <stop stopColor="#c897f4" />
                            <stop offset="0.5" stopColor="#cf96ed" />
                            <stop offset="1" stopColor="#f88bc2" />
                        </linearGradient>
                    </defs>
                ) : null}
                <path
                    className="novanova-loader-diag"
                    pathLength={100}
                    d="M30.1 32 63.8 65.7"
                    fill="none"
                    stroke={isBrand ? `url(#${strokeGradientId})` : "currentColor"}
                    strokeWidth="20.4"
                    strokeLinecap="round"
                />
                <rect
                    className="novanova-loader-left"
                    x="18.6"
                    y="21.4"
                    width="21.7"
                    height="56.1"
                    rx="10.9"
                    fill={isBrand ? `url(#${leftGradientId})` : "currentColor"}
                />
                <rect
                    className="novanova-loader-right"
                    x="55.3"
                    y="21.4"
                    width="22.3"
                    height="56.1"
                    rx="11.2"
                    fill={isBrand ? `url(#${rightGradientId})` : "currentColor"}
                />
                <path
                    className="novanova-loader-star"
                    d="M82.8 21.4 87 26.1 82.8 30.8 78.6 26.1Z"
                    fill={isBrand ? "#fbd079" : "currentColor"}
                    stroke={isBrand ? "#fbd079" : undefined}
                    strokeWidth={isBrand ? "0.8" : undefined}
                    strokeLinejoin={isBrand ? "round" : undefined}
                />
            </svg>
            {label ? <span className="text-xs font-medium text-[var(--studio-muted)]">{label}</span> : null}
        </div>
    );
}
