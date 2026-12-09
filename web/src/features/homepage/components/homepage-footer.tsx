"use client";

import { Popover } from "antd";
import { QrCode } from "lucide-react";

import type { FooterLinkGroup, FooterLinkItem } from "@/services/api/site-settings";

export type HomepageFooterProps = {
    /** 页脚左侧品牌文案。 */
    brandText: string;
    /** 当前品牌文案是否来自团队空间名称，用于长名称换行处理。 */
    isTeamBrand?: boolean;
    /** ICP 备案号。 */
    icpRecordNumber: string;
    /** 页脚右侧版权文案。 */
    copyrightText: string;
    /** 页脚自定义链接分组列表。 */
    linkGroups: FooterLinkGroup[];
    /** 外层容器自定义样式类（默认包含 mt-10）。 */
    className?: string;
};

/** 校验并规范化前端可安全跳转的链接协议，防止注入危险协议。 */
export function resolveSafeFooterHref(rawUrl: string | null | undefined): string | null {
    const trimmed = rawUrl?.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/")) {
        return trimmed.startsWith("//") ? null : trimmed;
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            return parsed.hostname ? trimmed : null;
        }
        if (parsed.protocol === "mailto:" || parsed.protocol === "tel:") {
            return trimmed.length > parsed.protocol.length ? trimmed : null;
        }
        return null;
    } catch {
        return null;
    }
}

/** 校验前端可安全加载的图标/二维码图片地址。 */
export function resolveSafeFooterAssetSrc(rawUrl: string | null | undefined): string | null {
    const trimmed = rawUrl?.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/")) {
        return trimmed.startsWith("//") ? null : trimmed;
    }
    try {
        const parsed = new URL(trimmed);
        return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname ? trimmed : null;
    } catch {
        return null;
    }
}

function renderFooterLinkItem(item: FooterLinkItem, key: string) {
    const safeUrl = resolveSafeFooterHref(item.url);
    const safeIconUrl = resolveSafeFooterAssetSrc(item.iconUrl);
    const safeQrCodeUrl = resolveSafeFooterAssetSrc(item.qrCodeUrl);
    const isExternalHttp = Boolean(safeUrl && /^https?:\/\//i.test(safeUrl));

    const content = (
        <span className="inline-flex max-w-full items-center gap-1.5">
            {safeIconUrl ? (
                <img src={safeIconUrl} alt="" aria-hidden="true" className="size-4 shrink-0 rounded-sm object-contain" />
            ) : null}
            <span className="truncate">{item.label}</span>
            {!safeUrl && safeQrCodeUrl ? (
                <QrCode className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
            ) : null}
        </span>
    );

    const element = safeUrl ? (
        <a
            href={safeUrl}
            target={isExternalHttp ? "_blank" : undefined}
            rel={isExternalHttp ? "noreferrer" : undefined}
            className="inline-flex max-w-full items-center text-xs text-[var(--studio-muted)] transition hover:text-[var(--studio-ink)]"
        >
            {content}
        </a>
    ) : safeQrCodeUrl ? (
        <button
            type="button"
            className="inline-flex max-w-full items-center text-left text-xs! text-[var(--studio-muted)]! transition hover:text-[var(--studio-ink)]!"
        >
            {content}
        </button>
    ) : (
        <span className="inline-flex max-w-full items-center text-xs text-[var(--studio-muted)]">{content}</span>
    );

    if (!safeQrCodeUrl) {
        return <li key={key} className="min-w-0">{element}</li>;
    }

    return (
        <li key={key} className="min-w-0">
            <Popover
                trigger={safeUrl ? ["hover", "focus"] : ["hover", "focus", "click"]}
                placement="top"
                content={
                    <div className="flex flex-col items-center gap-2 p-0.5">
                        <div className="rounded-lg border border-[var(--studio-line)] bg-white p-1.5">
                            <img src={safeQrCodeUrl} alt={item.label} className="size-36 object-contain" />
                        </div>
                        <span className="max-w-[9rem] truncate text-xs font-medium text-[var(--studio-ink)]">{item.label}</span>
                    </div>
                }
            >
                {element}
            </Popover>
        </li>
    );
}

/**
 * 首页及后台预览共用的页脚组件：支持经典多栏自定义分组链接（含图标与二维码弹窗）与底栏版权/备案信息。
 */
export function HomepageFooter({
    brandText,
    isTeamBrand = false,
    icpRecordNumber,
    copyrightText,
    linkGroups,
    className = "mt-10",
}: HomepageFooterProps) {
    const visibleGroups = linkGroups.filter((group) => group.title.trim().length > 0);
    const hasBottomBar = Boolean(brandText || icpRecordNumber || copyrightText);

    if (!visibleGroups.length && !hasBottomBar) {
        return null;
    }

    return (
        <footer className={`${className} border-t border-[var(--studio-line)]`}>
            {visibleGroups.length > 0 ? (
                <div className="grid grid-cols-2 gap-x-8 gap-y-6 pb-6 pt-7 sm:grid-cols-3 lg:grid-cols-4">
                    {visibleGroups.map((group, groupIndex) => (
                        <div key={`${group.title}-${groupIndex}`} className="min-w-0">
                            <div className="mb-2.5 truncate text-xs font-medium text-[var(--studio-ink)]">{group.title}</div>
                            {group.items.length > 0 ? (
                                <ul className="space-y-2">
                                    {group.items.map((item, itemIndex) =>
                                        renderFooterLinkItem(item, `${groupIndex}-${itemIndex}-${item.label}`),
                                    )}
                                </ul>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : null}

            {hasBottomBar ? (
                <div
                    className={`flex flex-col gap-2 text-[10px] text-[var(--studio-faint)] sm:flex-row sm:items-center sm:justify-between ${
                        visibleGroups.length > 0 ? "border-t border-[var(--studio-line)] pt-4" : "pt-4"
                    }`}
                >
                    {brandText ? <span className={isTeamBrand ? "wrap-anywhere" : undefined}>{brandText}</span> : <span />}
                    {icpRecordNumber || copyrightText ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            {icpRecordNumber ? (
                                <a
                                    href="https://beian.miit.gov.cn/"
                                    target="_blank"
                                    rel="noreferrer"
                                    className="transition hover:text-[var(--studio-muted)]"
                                >
                                    {icpRecordNumber}
                                </a>
                            ) : null}
                            {copyrightText ? <span>{copyrightText}</span> : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </footer>
    );
}
