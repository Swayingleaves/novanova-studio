"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { Tooltip } from "antd";
import { AudioLines, Box, ChevronRight, Copy, Download, FileText, Frame, IdCard, Image, LayoutGrid, LayoutTemplate, LoaderCircle, Mountain, Play, Plus, Sparkles, Trash2, Type, Upload, Users, Video } from "lucide-react";

import { canvasAssetCardLabelKey } from "@/features/assets/lib/asset-library";
import type { AssetLibrary } from "@/features/assets/stores/use-asset-store";
import type { CanvasNodeKind, CanvasPoint, ContextMenuState } from "../types";
import { useCanvasTheme } from "./canvas-theme-provider";

export type CanvasContextMenuSelectionBatch = {
    executableCount: number;
    downloadableCount: number;
    canAddToBackground: boolean;
    batchExecuting: boolean;
    batchDownloading: boolean;
    onBatchExecute: () => void;
    onBatchDownload: () => void;
};

type CanvasNodeContextMenuProps = {
    menu: ContextMenuState;
    selectionBatch?: CanvasContextMenuSelectionBatch;
    onClose: () => void;
    onCreateNode: (kind: CanvasNodeKind) => void;
    onCreateAssetCard: (library: AssetLibrary) => void;
    onCreateFirstLastFrameVideoTemplate: () => void;
    onUpscaleVideo?: () => void;
    onUpload: (position: CanvasPoint) => void;
    onUploadScript?: (position: CanvasPoint) => void;
    onArrange: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
    onDeleteBackgroundOnly: () => void;
    onAddToBackground: (nodeIds: string[]) => void;
    onAddBackgroundLabel: () => void;
};

type MenuAction = {
    key: string;
    label: string;
    icon: ComponentType<{ className?: string; style?: CSSProperties }>;
    danger?: boolean;
    accent?: boolean;
    spinning?: boolean;
    disabled?: boolean;
    disabledReason?: string;
    run: () => void;
};

const menuItemClassName =
    "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs! transition-colors hover:bg-[var(--ctx-item-hover)]";

export function CanvasNodeContextMenu({ menu, selectionBatch, onClose, onCreateNode, onCreateAssetCard, onCreateFirstLastFrameVideoTemplate, onUpscaleVideo, onUpload, onUploadScript, onArrange, onDuplicate, onDelete, onDeleteBackgroundOnly, onAddToBackground, onAddBackgroundLabel }: CanvasNodeContextMenuProps) {
    const translate = useTranslation();
    const theme = useCanvasTheme();
    const menuRef = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState({ left: menu.x, top: menu.y });

    useLayoutEffect(() => {
        const element = menuRef.current;
        if (!element) return;
        const rect = element.getBoundingClientRect();
        const margin = 8;
        const left = Math.max(margin, Math.min(menu.x, window.innerWidth - rect.width - margin));
        const top = Math.max(margin, Math.min(menu.y, window.innerHeight - rect.height - margin));
        setPosition((current) => (current.left === left && current.top === top ? current : { left, top }));
    }, [menu.x, menu.y, menu.type]);
    const nodeActions: MenuAction[] = menu.type === "canvas"
        ? [
              { key: "add-text", label: translate("canvas.addTextNode"), icon: Type, run: () => onCreateNode("text") },
              { key: "add-image", label: translate("canvas.addImageNode"), icon: Image, run: () => onCreateNode("image") },
              { key: "add-audio", label: translate("canvas.addAudioNode"), icon: AudioLines, run: () => onCreateNode("audio") },
              { key: "add-video", label: translate("canvas.addVideoNode"), icon: Video, run: () => onCreateNode("video") },
              { key: "add-director-desk", label: translate("canvas.add3DDirectorDeskNode"), icon: Box, run: () => onCreateNode("directorDesk") },
          ]
        : [];
    const settingCardActions: MenuAction[] = menu.type === "canvas"
        ? [
              { key: "add-character-card", label: translate(canvasAssetCardLabelKey("character")), icon: Users, run: () => onCreateAssetCard("character") },
              { key: "add-item-card", label: translate(canvasAssetCardLabelKey("item")), icon: Box, run: () => onCreateAssetCard("item") },
              { key: "add-scene-card", label: translate(canvasAssetCardLabelKey("scene")), icon: Mountain, run: () => onCreateAssetCard("scene") },
          ]
        : [];
    const templateActions: MenuAction[] = menu.type === "canvas"
        ? [{ key: "first-last-frame-video", label: translate("canvas.firstLastFrameVideoTemplate"), icon: Video, run: onCreateFirstLastFrameVideoTemplate }]
        : [];
    const backgroundAction: MenuAction | null = menu.type === "canvas" ? { key: "add-background", label: translate("canvas.addBackground"), icon: Frame, run: () => onCreateNode("background") } : null;
    const arrangeAction: MenuAction | null = menu.type === "canvas" ? { key: "arrange-canvas", label: translate("canvas.arrangeCanvas"), icon: LayoutGrid, run: onArrange } : null;
    const isGroupedSelection = menu.type === "selection" && menu.nodeIds.length >= 2;
    const selectionGroups: MenuAction[][] = isGroupedSelection
        ? [
              ...(selectionBatch
                  ? [
                        [
                            {
                                key: "batch-execute",
                                label:
                                    selectionBatch.executableCount > 0
                                        ? translate("canvas.batchExecuteCount", { value0: selectionBatch.executableCount })
                                        : translate("canvas.batchExecute"),
                                icon: selectionBatch.batchExecuting ? LoaderCircle : Play,
                                accent: !selectionBatch.batchExecuting && selectionBatch.executableCount > 0,
                                spinning: selectionBatch.batchExecuting,
                                disabled: selectionBatch.batchExecuting || selectionBatch.executableCount === 0,
                                disabledReason: selectionBatch.batchExecuting ? undefined : translate("canvas.noPendingNodesToExecute"),
                                run: selectionBatch.onBatchExecute,
                            },
                            {
                                key: "batch-download",
                                label: selectionBatch.batchDownloading
                                    ? translate("canvas.batchDownloading")
                                    : selectionBatch.downloadableCount > 0
                                      ? translate("canvas.batchDownloadCount", { value0: selectionBatch.downloadableCount })
                                      : translate("canvas.batchDownload"),
                                icon: selectionBatch.batchDownloading ? LoaderCircle : Download,
                                spinning: selectionBatch.batchDownloading,
                                disabled: selectionBatch.batchDownloading || selectionBatch.downloadableCount === 0,
                                disabledReason: selectionBatch.batchDownloading ? undefined : translate("canvas.noDownloadableNodesSelected"),
                                run: selectionBatch.onBatchDownload,
                            },
                        ],
                    ]
                  : []),
              [
                  ...(menu.position ? [{ key: "upload", label: translate("canvas.uploadAssets"), icon: Upload, run: () => onUpload(menu.position!) }] : []),
                  {
                      key: "add-to-background",
                      label: translate("canvas.addToBackground", { value0: menu.nodeIds.length }),
                      icon: Frame,
                      disabled: selectionBatch ? !selectionBatch.canAddToBackground : false,
                      disabledReason: translate("canvas.allSelectedNodesAreBackgrounds"),
                      run: () => onAddToBackground(menu.nodeIds),
                  },
                  { key: "arrange-selection", label: translate("canvas.arrangeSelectedNodes", { value0: menu.nodeIds.length }), icon: LayoutGrid, run: onArrange },
              ],
              [{ key: "delete", label: translate("canvas.deleteSelectedNodes", { value0: menu.nodeIds.length }), icon: Trash2, danger: true, run: onDelete }],
          ]
        : [];
    const actions: MenuAction[] =
        menu.type === "canvas" || isGroupedSelection
            ? []
            : [
                  ...(menu.type === "node" && menu.nodeKind === "video" && menu.canUpscale && onUpscaleVideo ? [{ key: "one-click-upscale", label: translate("canvas.oneClickUpscale"), icon: Sparkles, run: onUpscaleVideo }] : []),
                  ...(menu.type === "node" ? [{ key: "duplicate", label: translate("canvas.duplicate"), icon: Copy, run: onDuplicate }] : []),
                  ...(menu.type === "selection" ? [{ key: "add-to-background", label: translate("canvas.addToBackground", { value0: menu.nodeIds.length }), icon: Frame, run: () => onAddToBackground(menu.nodeIds) }] : []),
                  ...(menu.type === "node" && menu.nodeKind === "background" ? [{ key: "add-background-description", label: translate("canvas.addBackgroundDescription"), icon: Type, run: onAddBackgroundLabel }, { key: "delete-background-only", label: translate("canvas.deleteBackgroundOnly"), icon: Trash2, danger: true, run: onDeleteBackgroundOnly }] : []),
                  { key: "delete", label: menu.type === "selection" ? translate("canvas.deleteSelectedNodes", { value0: menu.nodeIds.length }) : menu.type === "node" ? translate("canvas.deleteNode") : translate("canvas.deleteConnection"), icon: Trash2, danger: true, run: onDelete },
              ];
    const uploadPosition = !isGroupedSelection && (menu.type === "canvas" || menu.type === "selection") ? menu.position : undefined;
    if (uploadPosition) {
        if (menu.type === "canvas" && onUploadScript) {
            actions.unshift({ key: "upload-script", label: translate("canvas.uploadScript"), icon: FileText, run: () => onUploadScript(uploadPosition) });
        }
        actions.unshift({ key: "upload", label: translate("canvas.uploadAssets"), icon: Upload, run: () => onUpload(uploadPosition) });
    }

    useEffect(() => {
        const closeWhenOutside = (event: PointerEvent) => {
            if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
            onClose();
        };
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
        };
        window.addEventListener("pointerdown", closeWhenOutside, { capture: true });
        window.addEventListener("keydown", closeOnEscape);
        menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']:not(:disabled)")?.focus();
        return () => {
            window.removeEventListener("pointerdown", closeWhenOutside, { capture: true });
            window.removeEventListener("keydown", closeOnEscape);
        };
    }, [onClose]);

    const renderAction = (action: MenuAction) => {
        const Icon = action.icon;
        const hoverBg = action.danger ? "color-mix(in srgb, var(--studio-danger) 12%, transparent)" : theme.toolbar.itemHover;
        const iconColor = action.danger ? "var(--studio-danger)" : action.accent ? "var(--studio-action)" : undefined;
        const textColor = action.danger ? "var(--studio-danger)" : action.disabled ? theme.node.muted : theme.node.text;
        const button = (
            <button
                key={action.key}
                type="button"
                role="menuitem"
                disabled={action.disabled}
                className={`${menuItemClassName} ${action.disabled ? "pointer-events-none opacity-40" : "cursor-pointer"}`}
                style={{ color: textColor, "--ctx-item-hover": hoverBg } as CSSProperties}
                onClick={action.run}
            >
                <Icon className={`size-4 shrink-0 ${action.spinning ? "animate-spin" : ""}`} style={iconColor ? { color: iconColor } : undefined} />
                <span className="min-w-0 flex-1 truncate">{action.label}</span>
            </button>
        );
        if (action.disabled && action.disabledReason) {
            return (
                <Tooltip key={action.key} title={action.disabledReason} placement="right" mouseEnterDelay={0.2}>
                    <span className="block cursor-not-allowed">{button}</span>
                </Tooltip>
            );
        }
        return button;
    };

    return (
        <div
            ref={menuRef}
            role="menu"
            aria-label={menu.type === "canvas" ? translate("canvas.addCanvasNode") : menu.type === "node" ? translate("canvas.nodeActions") : menu.type === "selection" ? translate("canvas.selectedNodeActions") : translate("canvas.connectionActions")}
            className="fixed z-[80] min-w-44 rounded-lg border p-1"
            style={{ left: position.left, top: position.top, background: theme.node.panel, borderColor: theme.toolbar.border, boxShadow: "var(--studio-shadow)" }}
            onPointerDown={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.preventDefault()}
        >
            {isGroupedSelection
                ? selectionGroups.map((group, groupIndex) => (
                      <div key={groupIndex}>
                          {groupIndex > 0 ? <div role="separator" className="my-1 h-px" style={{ background: theme.toolbar.border }} /> : null}
                          {group.map(renderAction)}
                      </div>
                  ))
                : actions.map(renderAction)}
            {menu.type === "canvas" ? <CanvasContextSubmenu label={translate("canvas.addNodeMenu")} icon={Plus} actions={nodeActions} renderAction={renderAction} /> : null}
            {menu.type === "canvas" ? <CanvasContextSubmenu label={translate("canvas.addSettingCardMenu")} icon={IdCard} actions={settingCardActions} renderAction={renderAction} /> : null}
            {menu.type === "canvas" ? <CanvasContextSubmenu label={translate("canvas.templateMenu")} icon={LayoutTemplate} actions={templateActions} renderAction={renderAction} /> : null}
            {backgroundAction ? renderAction(backgroundAction) : null}
            {arrangeAction ? renderAction(arrangeAction) : null}
        </div>
    );
}

/** 右键菜单里向左右展开的悬停子菜单，贴边时翻到另一侧。 */
function CanvasContextSubmenu({ label, icon: Icon, actions, renderAction }: { label: string; icon: ComponentType<{ className?: string }>; actions: MenuAction[]; renderAction: (action: MenuAction) => ReactNode }) {
    const theme = useCanvasTheme();
    const anchorRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [side, setSide] = useState<"left" | "right">("right");

    useLayoutEffect(() => {
        if (!open) return;
        const anchor = anchorRef.current;
        const panel = panelRef.current;
        if (!anchor || !panel) return;
        const anchorRect = anchor.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const margin = 8;
        const overflowsRight = anchorRect.right + panelRect.width > window.innerWidth - margin;
        const fitsLeft = anchorRect.left - panelRect.width >= margin;
        setSide(overflowsRight && fitsLeft ? "left" : "right");
    }, [open]);

    return (
        <div ref={anchorRef} className="relative" onPointerEnter={() => setOpen(true)} onPointerLeave={() => setOpen(false)}>
            <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={open} className={menuItemClassName} style={{ color: theme.node.text, background: open ? theme.toolbar.itemHover : undefined, "--ctx-item-hover": theme.toolbar.itemHover } as CSSProperties}>
                <Icon className="size-4" />
                <span className="min-w-0 flex-1">{label}</span>
                <ChevronRight className="size-4" />
            </button>
            {open ? (
                <div ref={panelRef} role="menu" aria-label={label} className="absolute top-0 z-[81] min-w-44 rounded-lg border p-1" style={{ left: side === "right" ? "100%" : "auto", right: side === "left" ? "100%" : "auto", background: theme.node.panel, borderColor: theme.toolbar.border, boxShadow: "var(--studio-shadow)" }}>
                    {actions.map(renderAction)}
                </div>
            ) : null}
        </div>
    );
}
