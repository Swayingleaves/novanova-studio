"use client";

import { Fragment, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Modal } from "antd";
import { ChevronLeft, ChevronRight, ImageOff, Loader2, RotateCw, X } from "lucide-react";

import { currentLanguageTag } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";
import {
    clampAnnouncementIndex,
    classifyAnnouncementMode,
    resolveAnnouncementTabLabel,
    shouldCoverPosterImage,
    stepAnnouncementIndex,
} from "@/features/notification/lib/announcement-popup-policy";
import { useCachedNotificationImage } from "@/features/notification/lib/notification-image-cache";
import type { SystemNotification } from "@/services/api/server-content";

export type AnnouncementSecondaryAction = {
    key: string;
    label: string;
    disabled?: boolean;
    loading?: boolean;
    onClick: () => void;
};

export type AnnouncementStageModalProps = {
    items: readonly SystemNotification[];
    activeIndex?: number;
    onActiveIndexChange?: (index: number) => void;
    maskClosable: boolean;
    onClose: () => void;
    primaryLabel: string;
    primaryDisabled?: boolean;
    primaryLoading?: boolean;
    onPrimaryAction: (item: SystemNotification) => void;
    onPosterClick?: (item: SystemNotification) => void;
    secondaryActions?: ReadonlyArray<AnnouncementSecondaryAction>;
    showUnreadBadge?: boolean;
    showTimestamp?: boolean;
    disableClose?: boolean;
};

const MODAL_STYLES = {
    mask: {
        backgroundColor: "rgba(5, 6, 8, 0.80)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
    },
    container: {
        background: "transparent",
        border: 0,
        boxShadow: "none",
        padding: 0,
        borderRadius: 0,
        backdropFilter: "none",
        WebkitBackdropFilter: "none",
        pointerEvents: "none" as const,
    },
    body: {
        padding: 0,
        background: "transparent",
    },
};

const DESKTOP_SCRIM_STYLE = {
    backgroundImage: [
        "linear-gradient(96deg, rgba(8, 10, 12, 0.86) 0%, rgba(8, 10, 12, 0.72) 44%, rgba(8, 10, 12, 0.2) 72%, rgba(8, 10, 12, 0.06) 100%)",
        "linear-gradient(0deg, rgba(8, 10, 12, 0.64) 0%, rgba(8, 10, 12, 0.16) 32%, rgba(8, 10, 12, 0) 60%)",
    ].join(", "),
};

const IMAGE_ONLY_CORNER_SCRIM_STYLE = {
    backgroundImage: "linear-gradient(0deg, rgba(8, 10, 12, 0.52) 0%, rgba(8, 10, 12, 0) 36%)",
};

const FOCUS_RING_CLASS =
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)]";

function formatAnnouncementTime(item: SystemNotification, translate: ReturnType<typeof useTranslation>): string {
    const lang = currentLanguageTag();
    if (item.publishedAt) {
        return translate("notification.published", { value0: new Date(item.publishedAt).toLocaleString(lang) });
    }
    return translate("notification.created", { value0: new Date(item.createdAt).toLocaleString(lang) });
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    return target.isContentEditable;
}

/**
 * 系统公告与通知详情共享的无边框舞台式弹窗组件。
 * 统一承载纯图海报、图文混合与纯文本无图三种形态，以及多公告切换条与外部静默操作栏。
 */
export function AnnouncementStageModal({
    items,
    activeIndex = 0,
    onActiveIndexChange,
    maskClosable,
    onClose,
    primaryLabel,
    primaryDisabled = false,
    primaryLoading = false,
    onPrimaryAction,
    onPosterClick,
    secondaryActions,
    showUnreadBadge = false,
    showTimestamp = false,
    disableClose = false,
}: AnnouncementStageModalProps) {
    const translate = useTranslation();
    const safeIndex = clampAnnouncementIndex(activeIndex, items.length);
    const currentItem = items[safeIndex] ?? null;
    const rawImageUrl = currentItem?.imageUrl?.trim() || "";
    const cachedImageUrl = useCachedNotificationImage(rawImageUrl);

    const [retryNonce, setRetryNonce] = useState(0);
    const [fallbackToRawKey, setFallbackToRawKey] = useState<string | null>(null);
    const [failedImageKey, setFailedImageKey] = useState<string | null>(null);
    const [imageRatioState, setImageRatioState] = useState<{ key: string; width: number; height: number } | null>(null);

    const activeTabRef = useRef<HTMLButtonElement | null>(null);

    const total = items.length;
    const hasMultiple = total > 1;
    const isFirst = safeIndex <= 0;
    const isLast = safeIndex >= total - 1;

    useEffect(() => {
        if (!hasMultiple || !onActiveIndexChange) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            if (primaryLoading || isEditableTarget(event.target)) return;
            if (event.key === "ArrowLeft") {
                event.preventDefault();
                const next = stepAnnouncementIndex(safeIndex, total, -1);
                if (next !== safeIndex) onActiveIndexChange(next);
            } else if (event.key === "ArrowRight") {
                event.preventDefault();
                const next = stepAnnouncementIndex(safeIndex, total, 1);
                if (next !== safeIndex) onActiveIndexChange(next);
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [hasMultiple, onActiveIndexChange, primaryLoading, safeIndex, total]);

    useEffect(() => {
        if (!hasMultiple) return;
        activeTabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }, [hasMultiple, safeIndex]);

    if (!currentItem) return null;

    const imageIdentity = `${currentItem.id}:${rawImageUrl}:${retryNonce}`;
    const ratioKey = `${currentItem.id}:${rawImageUrl}`;
    const shouldUseRaw = fallbackToRawKey === imageIdentity;
    const displayImageUrl = rawImageUrl ? (shouldUseRaw ? rawImageUrl : cachedImageUrl || rawImageUrl) : "";
    const imageFailed = Boolean(rawImageUrl) && failedImageKey === imageIdentity;
    const isCover =
        imageRatioState?.key === ratioKey
            ? shouldCoverPosterImage(imageRatioState.width, imageRatioState.height)
            : true;

    const { mode, hasTitle, hasContent, hasDisplayImage } = classifyAnnouncementMode(currentItem, imageFailed);
    const isMediaStage = mode === "image-only" || mode === "image-text";
    const imageAlt = currentItem.title?.trim() || translate("notification.systemAnnouncement");
    const timestampText = showTimestamp ? formatAnnouncementTime(currentItem, translate) : "";

    const handleCancel = () => {
        if (disableClose) return;
        onClose();
    };

    const handleImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        if (naturalWidth > 0 && naturalHeight > 0) {
            setImageRatioState({ key: ratioKey, width: naturalWidth, height: naturalHeight });
        }
    };

    const handleImageError = () => {
        // 本地 blob: 缓存读取异常时，先回退到原始远端地址再判定失败
        if (displayImageUrl && displayImageUrl !== rawImageUrl && fallbackToRawKey !== imageIdentity) {
            setFallbackToRawKey(imageIdentity);
            return;
        }
        setFailedImageKey(imageIdentity);
    };

    const handleRetryImage = () => {
        const nextNonce = retryNonce + 1;
        // 重试时直接绕过可能已损坏的本地 blob: 缓存，使用原始地址重新加载避免闪烁
        const nextIdentity = `${currentItem.id}:${rawImageUrl}:${nextNonce}`;
        setFailedImageKey(null);
        setFallbackToRawKey(nextIdentity);
        setRetryNonce(nextNonce);
    };

    const handleStep = (delta: number) => {
        if (!onActiveIndexChange) return;
        const next = stepAnnouncementIndex(safeIndex, total, delta);
        if (next !== safeIndex) onActiveIndexChange(next);
    };

    const closeButtonClass = isMediaStage
        ? `absolute top-3 right-3 z-[3] inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/90! backdrop-blur-md transition before:absolute before:-inset-1.5 before:content-[''] hover:bg-black/65 hover:text-white! active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none md:before:inset-0 ${FOCUS_RING_CLASS}`
        : `absolute top-3 right-3 z-[3] inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]! transition before:absolute before:-inset-1.5 before:content-[''] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none md:before:inset-0 ${FOCUS_RING_CLASS}`;

    const pagerButtonClass = isMediaStage
        ? `relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/18 bg-black/45 text-white/90! backdrop-blur-md transition before:absolute before:-inset-1 before:content-[''] hover:bg-black/65 hover:text-white! active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35 motion-reduce:transform-none md:before:inset-0 ${FOCUS_RING_CLASS}`
        : `relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-text)]! transition before:absolute before:-inset-1 before:content-[''] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]! active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-35 motion-reduce:transform-none md:before:inset-0 ${FOCUS_RING_CLASS}`;

    const primaryButtonClass = isMediaStage
        ? `inline-flex h-[38px] min-w-[112px] max-w-[200px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-white/95 px-6 text-sm! font-medium whitespace-nowrap text-neutral-950! shadow-[0_6px_20px_rgba(0,0,0,0.28)] ring-1 ring-black/8 transition hover:bg-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transform-none ${FOCUS_RING_CLASS}`
        : `inline-flex h-[38px] min-w-[112px] max-w-[200px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--studio-action)] px-6 text-sm! font-medium whitespace-nowrap text-[var(--studio-action-foreground)]! transition hover:bg-[var(--studio-action-hover)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transform-none ${FOCUS_RING_CLASS}`;

    const renderActionControls = () => (
        <div className="flex shrink-0 items-center gap-2">
            {hasMultiple ? (
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        disabled={isFirst || primaryLoading}
                        aria-label={translate("notification.previousAnnouncement")}
                        onClick={() => handleStep(-1)}
                        className={pagerButtonClass}
                    >
                        <ChevronLeft className="size-4" />
                    </button>
                    <button
                        type="button"
                        disabled={isLast || primaryLoading}
                        aria-label={translate("notification.nextAnnouncement")}
                        onClick={() => handleStep(1)}
                        className={pagerButtonClass}
                    >
                        <ChevronRight className="size-4" />
                    </button>
                </div>
            ) : null}
            <button
                type="button"
                disabled={primaryDisabled || primaryLoading}
                onClick={() => onPrimaryAction(currentItem)}
                className={primaryButtonClass}
            >
                {primaryLoading ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : null}
                <span className="truncate">{primaryLabel}</span>
            </button>
        </div>
    );

    const renderPosterImage = () => (
        <>
            {!isCover ? (
                <img
                    src={displayImageUrl}
                    alt=""
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-60 blur-2xl brightness-40"
                />
            ) : null}
            <img
                key={imageIdentity}
                src={displayImageUrl}
                alt={imageAlt}
                onLoad={handleImageLoad}
                onError={handleImageError}
                className={isCover ? "size-full object-cover" : "relative z-0 size-full object-contain"}
            />
        </>
    );

    const renderCard = () => {
        if (mode === "image-only") {
            if (!hasDisplayImage) {
                return (
                    <div
                        key={currentItem.id}
                        aria-live="polite"
                        className="relative flex min-h-[240px] w-full flex-col overflow-hidden rounded-[12px] bg-neutral-950 shadow-[0_24px_64px_rgba(0,0,0,0.48)] animate-in fade-in duration-200 motion-reduce:animate-none md:min-h-0 md:aspect-[16/9] md:max-h-[min(450px,68dvh)]"
                    >
                        <button
                            type="button"
                            disabled={disableClose}
                            aria-label={translate("notification.closeAnnouncement")}
                            onClick={handleCancel}
                            className={closeButtonClass}
                        >
                            <X className="size-4" />
                        </button>

                        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 pt-12 pb-4 text-center md:py-6">
                            <ImageOff className="size-9 text-white/45" aria-hidden="true" />
                            <p className="text-sm text-white/72">{translate("notification.imageLoadFailed")}</p>
                            <button
                                type="button"
                                onClick={handleRetryImage}
                                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/18 bg-white/10 px-3.5 text-xs! font-medium text-white/90! transition hover:bg-white/18 active:scale-[0.98] motion-reduce:transform-none ${FOCUS_RING_CLASS}`}
                            >
                                <RotateCw className="size-3.5" />
                                <span>{translate("notification.retry")}</span>
                            </button>
                        </div>

                        <div className="flex shrink-0 items-center justify-end gap-3 px-4 pb-4">
                            {renderActionControls()}
                        </div>
                    </div>
                );
            }

            return (
                <div
                    key={currentItem.id}
                    aria-live="polite"
                    className={`relative w-full overflow-hidden rounded-[12px] bg-neutral-950 shadow-[0_24px_64px_rgba(0,0,0,0.48)] animate-in fade-in duration-200 motion-reduce:animate-none md:aspect-[16/9] md:max-h-[min(450px,68dvh)] ${
                        !isCover ? "aspect-[16/9] max-h-[52dvh]" : "aspect-[16/9]"
                    }`}
                >
                    {renderPosterImage()}
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-[1]"
                        style={IMAGE_ONLY_CORNER_SCRIM_STYLE}
                    />
                    {onPosterClick ? (
                        <button
                            type="button"
                            onClick={() => onPosterClick(currentItem)}
                            aria-label={primaryLabel}
                            title={primaryLabel}
                            className="absolute inset-0 z-[2] cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--studio-action)]"
                        />
                    ) : null}

                    <button
                        type="button"
                        disabled={disableClose}
                        aria-label={translate("notification.closeAnnouncement")}
                        onClick={handleCancel}
                        className={closeButtonClass}
                    >
                        <X className="size-4" />
                    </button>

                    <div className="absolute right-4 bottom-4 z-[3] flex items-center gap-3">
                        {renderActionControls()}
                    </div>
                </div>
            );
        }

        if (mode === "image-text") {
            return (
                <div
                    key={currentItem.id}
                    aria-live="polite"
                    className="relative flex max-h-[74dvh] w-full flex-col overflow-hidden rounded-[12px] bg-neutral-950 shadow-[0_24px_64px_rgba(0,0,0,0.48)] animate-in fade-in duration-200 motion-reduce:animate-none md:block md:aspect-[16/9] md:max-h-[min(450px,68dvh)]"
                >
                    <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-neutral-950 md:absolute md:inset-0 md:aspect-auto md:h-full">
                        {renderPosterImage()}
                        <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-neutral-950/30 to-neutral-950 md:hidden"
                        />
                        <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 hidden md:block"
                            style={DESKTOP_SCRIM_STYLE}
                        />
                    </div>

                    <button
                        type="button"
                        disabled={disableClose}
                        aria-label={translate("notification.closeAnnouncement")}
                        onClick={handleCancel}
                        className={closeButtonClass}
                    >
                        <X className="size-4" />
                    </button>

                    <div className="relative z-[2] flex min-h-0 flex-1 flex-col justify-between overflow-hidden bg-neutral-950 px-5 pt-2 pb-4 md:h-full md:w-[62%] md:max-w-[448px] md:justify-center md:bg-transparent md:pt-8 md:pr-4 md:pb-16 md:pl-8">
                        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-none md:max-h-full">
                            {timestampText ? (
                                <div className="mb-2 shrink-0 text-xs text-white/60 tabular-nums">{timestampText}</div>
                            ) : null}
                            {hasTitle ? (
                                <h2 className="shrink-0 line-clamp-2 text-[20px] leading-[1.3] font-bold text-white md:text-[26px] md:leading-[1.28]">
                                    {currentItem.title}
                                </h2>
                            ) : null}
                            {hasContent ? (
                                <div className="thin-scrollbar mt-2.5 min-h-0 flex-1 overflow-y-auto pr-2 text-sm leading-[1.7] whitespace-pre-wrap break-words text-white/85 md:mt-3">
                                    {currentItem.content}
                                </div>
                            ) : null}
                        </div>

                        <div className="mt-3 flex shrink-0 items-center justify-end gap-2 md:hidden">
                            {renderActionControls()}
                        </div>
                    </div>

                    <div className="absolute right-5 bottom-5 z-[3] hidden items-center gap-3 md:flex">
                        {renderActionControls()}
                    </div>
                </div>
            );
        }

        return (
            <div
                key={currentItem.id}
                aria-live="polite"
                className="relative flex min-h-[260px] max-h-[70dvh] w-full flex-col overflow-hidden rounded-[12px] border border-[var(--studio-line-strong)] bg-[var(--studio-panel-solid)] shadow-[0_24px_64px_rgba(0,0,0,0.32)] animate-in fade-in duration-200 motion-reduce:animate-none md:aspect-[16/9] md:max-h-[min(450px,68dvh)]"
            >
                <button
                    type="button"
                    disabled={disableClose}
                    aria-label={translate("notification.closeAnnouncement")}
                    onClick={handleCancel}
                    className={closeButtonClass}
                >
                    <X className="size-4" />
                </button>

                <div className="flex min-h-0 flex-1 flex-col px-6 pt-6 pb-4 md:px-8 md:pt-8 md:pb-5">
                    <div className="flex items-center gap-2 pr-10 text-xs font-medium text-[var(--studio-muted)]">
                        <span className="size-2 shrink-0 rounded-full bg-[var(--studio-action)]" aria-hidden="true" />
                        <span>{translate("notification.systemAnnouncement")}</span>
                        {timestampText ? (
                            <>
                                <span aria-hidden="true" className="text-[var(--studio-line-strong)]">
                                    ·
                                </span>
                                <span className="truncate text-[var(--studio-faint)] tabular-nums">{timestampText}</span>
                            </>
                        ) : null}
                    </div>

                    {hasTitle ? (
                        <h2 className="mt-3 line-clamp-2 pr-8 text-[20px] leading-[1.35] font-semibold text-[var(--studio-ink)] md:text-[22px]">
                            {currentItem.title}
                        </h2>
                    ) : null}

                    <div className="thin-scrollbar mt-3 min-h-0 max-w-[65ch] flex-1 overflow-y-auto pr-2 text-sm leading-[1.75] whitespace-pre-wrap break-words text-[var(--studio-text)]">
                        {hasContent ? currentItem.content : translate("notification.noContent")}
                    </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-[var(--studio-line)] px-6 py-3.5 md:px-8 md:py-4">
                    <div className="min-w-0 truncate text-xs text-[var(--studio-faint)] tabular-nums">
                        {hasMultiple ? (
                            `${safeIndex + 1} / ${total}`
                        ) : (
                            <span className="hidden md:inline">{timestampText}</span>
                        )}
                    </div>
                    {renderActionControls()}
                </div>
            </div>
        );
    };

    return (
        <Modal
            open
            centered
            footer={null}
            closable={false}
            destroyOnHidden
            mask={{ closable: maskClosable }}
            width="min(740px, calc(100vw - 32px))"
            onCancel={handleCancel}
            styles={MODAL_STYLES}
        >
            <div className="flex flex-col items-center gap-3.5">
                <div className="pointer-events-auto w-full">{renderCard()}</div>

                {hasMultiple ? (
                    <div className="hide-scrollbar pointer-events-auto w-full overflow-x-auto">
                        <div role="tablist" className="mx-auto flex w-max items-center gap-2 px-1 py-0.5">
                            {items.map((item, index) => {
                                const isActive = index === safeIndex;
                                const label = resolveAnnouncementTabLabel(item, index);
                                const showNew = showUnreadBadge && !item.read;
                                return (
                                    <button
                                        key={item.id}
                                        ref={isActive ? activeTabRef : null}
                                        type="button"
                                        role="tab"
                                        aria-selected={isActive}
                                        title={label}
                                        onClick={() => onActiveIndexChange?.(index)}
                                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-xs! font-medium transition active:scale-[0.98] motion-reduce:transform-none ${FOCUS_RING_CLASS} ${
                                            isActive
                                                ? "bg-white/18 text-white! ring-1 ring-white/30"
                                                : "bg-white/8 text-white/65! hover:bg-white/14 hover:text-white/90!"
                                        }`}
                                    >
                                        <span className="max-w-[180px] truncate sm:max-w-[200px]">{label}</span>
                                        {showNew ? (
                                            <span className="shrink-0 rounded-[4px] bg-sky-400/18 px-1.5 py-[2px] text-[10px] leading-none font-bold text-sky-300 uppercase">
                                                NEW
                                            </span>
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ) : null}

                {secondaryActions && secondaryActions.length > 0 ? (
                    <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5">
                        {secondaryActions.map((action, index) => (
                            <Fragment key={action.key}>
                                {index > 0 ? <span aria-hidden="true" className="h-3 w-px bg-white/16" /> : null}
                                <button
                                    type="button"
                                    disabled={action.disabled || action.loading}
                                    onClick={action.onClick}
                                    className={`inline-flex cursor-pointer items-center gap-1 bg-transparent text-xs! text-white/56! transition hover:text-white/92! active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none ${FOCUS_RING_CLASS}`}
                                >
                                    {action.loading ? <Loader2 className="size-3 shrink-0 animate-spin" /> : null}
                                    <span>{action.label}</span>
                                </button>
                            </Fragment>
                        ))}
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
