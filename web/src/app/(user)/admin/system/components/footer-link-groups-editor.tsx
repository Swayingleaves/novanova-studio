"use client";

import { App, Button, Input, Space, Tooltip } from "antd";
import { ChevronDown, ChevronUp, ImageIcon, Plus, QrCode, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { resolveSafeFooterAssetSrc, resolveSafeFooterHref } from "@/features/homepage/components/homepage-footer";
import { useTranslation } from "@/features/locale/use-translation";
import { uploadImage } from "@/features/storage/services/image-storage";
import type { FooterLinkGroup, FooterLinkItem } from "@/services/api/site-settings";

export const FOOTER_GROUP_LIMIT = 8;
export const FOOTER_ITEMS_PER_GROUP_LIMIT = 20;
export const FOOTER_GROUP_TITLE_MAX_LENGTH = 60;
export const FOOTER_ITEM_LABEL_MAX_LENGTH = 80;
export const FOOTER_URL_MAX_LENGTH = 1024;

export type FooterLinkValidationIssue =
    | "groupLimit"
    | "groupTitleRequired"
    | "groupTitleTooLong"
    | "itemLimit"
    | "itemLabelRequired"
    | "itemLabelTooLong"
    | "urlTooLong"
    | "urlInvalid"
    | "iconUrlTooLong"
    | "iconUrlInvalid"
    | "qrCodeUrlTooLong"
    | "qrCodeUrlInvalid";

/** 规范化页脚分组列表，保留管理员编辑的分组顺序与合法字段。 */
export function sanitizeFooterLinkGroupsForSave(groups: FooterLinkGroup[]): FooterLinkGroup[] {
    return groups.map((group) => ({
        title: group.title.trim(),
        items: group.items.map((item) => ({
            label: item.label.trim(),
            url: item.url?.trim() || null,
            iconUrl: item.iconUrl?.trim() || null,
            qrCodeUrl: item.qrCodeUrl?.trim() || null,
        })),
    }));
}

/** 校验页脚链接分组草稿，返回第一个不合法问题的标识；null 表示全部通过。 */
export function validateFooterLinkGroups(groups: FooterLinkGroup[]): FooterLinkValidationIssue | null {
    if (groups.length > FOOTER_GROUP_LIMIT) return "groupLimit";
    for (const group of groups) {
        const title = group.title.trim();
        if (!title) return "groupTitleRequired";
        if (title.length > FOOTER_GROUP_TITLE_MAX_LENGTH) return "groupTitleTooLong";
        if (group.items.length > FOOTER_ITEMS_PER_GROUP_LIMIT) return "itemLimit";
        for (const item of group.items) {
            const label = item.label.trim();
            if (!label) return "itemLabelRequired";
            if (label.length > FOOTER_ITEM_LABEL_MAX_LENGTH) return "itemLabelTooLong";
            const url = item.url?.trim() || "";
            if (url.length > FOOTER_URL_MAX_LENGTH) return "urlTooLong";
            if (url && !resolveSafeFooterHref(url)) return "urlInvalid";
            const iconUrl = item.iconUrl?.trim() || "";
            if (iconUrl.length > FOOTER_URL_MAX_LENGTH) return "iconUrlTooLong";
            if (iconUrl && !resolveSafeFooterAssetSrc(iconUrl)) return "iconUrlInvalid";
            const qrCodeUrl = item.qrCodeUrl?.trim() || "";
            if (qrCodeUrl.length > FOOTER_URL_MAX_LENGTH) return "qrCodeUrlTooLong";
            if (qrCodeUrl && !resolveSafeFooterAssetSrc(qrCodeUrl)) return "qrCodeUrlInvalid";
        }
    }
    return null;
}

type FooterLinkGroupsEditorProps = {
    /** 当前草稿中的页脚分组列表。 */
    groups: FooterLinkGroup[];
    /** 是否禁用编辑（例如正在保存）。 */
    disabled?: boolean;
    /** 列表变更回调。 */
    onChange: (groups: FooterLinkGroup[]) => void;
};

type UploadTarget = {
    groupIndex: number;
    itemIndex: number;
    field: "iconUrl" | "qrCodeUrl";
};

function moveArrayItem<T>(list: T[], from: number, to: number): T[] {
    if (from === to || to < 0 || to >= list.length) return list;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
}

/**
 * 后台系统配置「页头与页尾」中的页脚自定义链接分组编辑器。
 */
export function FooterLinkGroupsEditor({ groups, disabled = false, onChange }: FooterLinkGroupsEditorProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<UploadTarget | null>(null);
    const [uploadingKey, setUploadingKey] = useState("");

    const addGroup = () => {
        if (groups.length >= FOOTER_GROUP_LIMIT) {
            message.warning(translate("administration.footerLinkGroupLimitError", { value0: FOOTER_GROUP_LIMIT }));
            return;
        }
        onChange([
            ...groups,
            {
                title: "",
                items: [{ label: "", url: null, iconUrl: null, qrCodeUrl: null }],
            },
        ]);
    };

    const updateGroup = (groupIndex: number, patch: Partial<FooterLinkGroup>) => {
        onChange(groups.map((group, idx) => (idx === groupIndex ? { ...group, ...patch } : group)));
    };

    const removeGroup = (groupIndex: number) => {
        onChange(groups.filter((_, idx) => idx !== groupIndex));
    };

    const addItem = (groupIndex: number) => {
        const target = groups[groupIndex];
        if (!target) return;
        if (target.items.length >= FOOTER_ITEMS_PER_GROUP_LIMIT) {
            message.warning(
                translate("administration.footerLinkItemLimitError", { value0: FOOTER_ITEMS_PER_GROUP_LIMIT }),
            );
            return;
        }
        updateGroup(groupIndex, {
            items: [...target.items, { label: "", url: null, iconUrl: null, qrCodeUrl: null }],
        });
    };

    const updateItem = (groupIndex: number, itemIndex: number, patch: Partial<FooterLinkItem>) => {
        const target = groups[groupIndex];
        if (!target) return;
        updateGroup(groupIndex, {
            items: target.items.map((item, idx) => (idx === itemIndex ? { ...item, ...patch } : item)),
        });
    };

    const removeItem = (groupIndex: number, itemIndex: number) => {
        const target = groups[groupIndex];
        if (!target) return;
        updateGroup(groupIndex, {
            items: target.items.filter((_, idx) => idx !== itemIndex),
        });
    };

    const triggerImageUpload = (groupIndex: number, itemIndex: number, field: "iconUrl" | "qrCodeUrl") => {
        uploadTargetRef.current = { groupIndex, itemIndex, field };
        fileInputRef.current?.click();
    };

    const handleFileSelected = async (file: File | undefined) => {
        const target = uploadTargetRef.current;
        uploadTargetRef.current = null;
        if (!file || !target) return;
        const key = `${target.groupIndex}-${target.itemIndex}-${target.field}`;
        setUploadingKey(key);
        try {
            const uploaded = await uploadImage(file);
            updateItem(target.groupIndex, target.itemIndex, { [target.field]: uploaded.url });
        } catch (error) {
            message.error(
                error instanceof Error ? error.message : translate("administration.footerLinkImageUploadFailed"),
            );
        } finally {
            setUploadingKey("");
        }
    };

    return (
        <div>
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void handleFileSelected(file);
                }}
            />

            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div className="text-sm font-medium text-[var(--studio-ink)]">
                        {translate("administration.footerLinkGroupsLabel")}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--studio-muted)]">
                        {translate("administration.footerLinkGroupsHint")}
                    </div>
                </div>
                <Button
                    type="default"
                    size="small"
                    icon={<Plus className="size-3.5" />}
                    disabled={disabled || groups.length >= FOOTER_GROUP_LIMIT}
                    onClick={addGroup}
                >
                    {translate("administration.footerLinkAddGroup")}
                </Button>
            </div>

            {groups.length === 0 ? (
                <div className="rounded-md border border-dashed border-[var(--studio-line)] px-4 py-5 text-center text-xs text-[var(--studio-muted)]">
                    {translate("administration.footerLinkGroupsEmpty")}
                </div>
            ) : (
                <div className="space-y-3">
                    {groups.map((group, groupIndex) => (
                        <div
                            key={groupIndex}
                            className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel)] p-3.5"
                        >
                            <div className="flex flex-wrap items-end gap-2">
                                <div className="min-w-[12rem] flex-1">
                                    <label className="mb-1 block text-xs font-medium text-[var(--studio-ink)]">
                                        {translate("administration.footerLinkGroupTitleLabel")}
                                    </label>
                                    <Input
                                        maxLength={FOOTER_GROUP_TITLE_MAX_LENGTH}
                                        placeholder={translate("administration.footerLinkGroupTitlePlaceholder")}
                                        value={group.title}
                                        disabled={disabled}
                                        onChange={(event) => updateGroup(groupIndex, { title: event.target.value })}
                                    />
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    <Tooltip title={translate("administration.communityMoveUp")}>
                                        <Button
                                            size="small"
                                            icon={<ChevronUp className="size-3.5" />}
                                            aria-label={translate("administration.communityMoveUp")}
                                            disabled={disabled || groupIndex === 0}
                                            onClick={() => onChange(moveArrayItem(groups, groupIndex, groupIndex - 1))}
                                        />
                                    </Tooltip>
                                    <Tooltip title={translate("administration.communityMoveDown")}>
                                        <Button
                                            size="small"
                                            icon={<ChevronDown className="size-3.5" />}
                                            aria-label={translate("administration.communityMoveDown")}
                                            disabled={disabled || groupIndex === groups.length - 1}
                                            onClick={() => onChange(moveArrayItem(groups, groupIndex, groupIndex + 1))}
                                        />
                                    </Tooltip>
                                    <Tooltip title={translate("administration.delete")}>
                                        <Button
                                            size="small"
                                            danger
                                            icon={<Trash2 className="size-3.5" />}
                                            aria-label={translate("administration.delete")}
                                            disabled={disabled}
                                            onClick={() => removeGroup(groupIndex)}
                                        />
                                    </Tooltip>
                                </div>
                            </div>

                            <div className="mt-3 space-y-2.5">
                                {group.items.map((item, itemIndex) => {
                                    const safeIcon = resolveSafeFooterAssetSrc(item.iconUrl);
                                    const safeQr = resolveSafeFooterAssetSrc(item.qrCodeUrl);
                                    const iconUploading = uploadingKey === `${groupIndex}-${itemIndex}-iconUrl`;
                                    const qrUploading = uploadingKey === `${groupIndex}-${itemIndex}-qrCodeUrl`;

                                    return (
                                        <div
                                            key={itemIndex}
                                            className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3"
                                        >
                                            <div className="flex flex-wrap items-end gap-2">
                                                <div className="min-w-[10rem] flex-1">
                                                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">
                                                        {translate("administration.footerLinkItemLabel")}
                                                    </label>
                                                    <Input
                                                        maxLength={FOOTER_ITEM_LABEL_MAX_LENGTH}
                                                        placeholder={translate("administration.footerLinkItemLabelPlaceholder")}
                                                        value={item.label}
                                                        disabled={disabled}
                                                        onChange={(event) =>
                                                            updateItem(groupIndex, itemIndex, { label: event.target.value })
                                                        }
                                                    />
                                                </div>
                                                <div className="min-w-[13rem] flex-[1.4]">
                                                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">
                                                        {translate("administration.footerLinkItemUrlLabel")}
                                                    </label>
                                                    <Input
                                                        maxLength={FOOTER_URL_MAX_LENGTH}
                                                        allowClear
                                                        placeholder={translate("administration.footerLinkItemUrlPlaceholder")}
                                                        value={item.url || ""}
                                                        disabled={disabled}
                                                        onChange={(event) =>
                                                            updateItem(groupIndex, itemIndex, {
                                                                url: event.target.value || null,
                                                            })
                                                        }
                                                    />
                                                </div>
                                                <div className="flex shrink-0 items-center gap-1">
                                                    <Tooltip title={translate("administration.communityMoveUp")}>
                                                        <Button
                                                            size="small"
                                                            icon={<ChevronUp className="size-3.5" />}
                                                            aria-label={translate("administration.communityMoveUp")}
                                                            disabled={disabled || itemIndex === 0}
                                                            onClick={() =>
                                                                updateGroup(groupIndex, {
                                                                    items: moveArrayItem(group.items, itemIndex, itemIndex - 1),
                                                                })
                                                            }
                                                        />
                                                    </Tooltip>
                                                    <Tooltip title={translate("administration.communityMoveDown")}>
                                                        <Button
                                                            size="small"
                                                            icon={<ChevronDown className="size-3.5" />}
                                                            aria-label={translate("administration.communityMoveDown")}
                                                            disabled={disabled || itemIndex === group.items.length - 1}
                                                            onClick={() =>
                                                                updateGroup(groupIndex, {
                                                                    items: moveArrayItem(group.items, itemIndex, itemIndex + 1),
                                                                })
                                                            }
                                                        />
                                                    </Tooltip>
                                                    <Tooltip title={translate("administration.delete")}>
                                                        <Button
                                                            size="small"
                                                            danger
                                                            icon={<Trash2 className="size-3.5" />}
                                                            aria-label={translate("administration.delete")}
                                                            disabled={disabled}
                                                            onClick={() => removeItem(groupIndex, itemIndex)}
                                                        />
                                                    </Tooltip>
                                                </div>
                                            </div>

                                            <div className="mt-2.5 grid gap-3 md:grid-cols-2">
                                                <div>
                                                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">
                                                        {translate("administration.footerLinkItemIconUrlLabel")}
                                                    </label>
                                                    <div className="flex items-center gap-2">
                                                        <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--studio-line)] bg-[var(--studio-panel)]">
                                                            {safeIcon ? (
                                                                <img
                                                                    src={safeIcon}
                                                                    alt=""
                                                                    className="size-6 object-contain"
                                                                />
                                                            ) : (
                                                                <ImageIcon
                                                                    className="size-3.5 text-[var(--studio-faint)]"
                                                                    aria-hidden="true"
                                                                />
                                                            )}
                                                        </div>
                                                        <Space.Compact className="w-full!">
                                                            <Input
                                                                maxLength={FOOTER_URL_MAX_LENGTH}
                                                                allowClear
                                                                placeholder={translate(
                                                                    "administration.footerLinkItemIconUrlPlaceholder",
                                                                )}
                                                                value={item.iconUrl || ""}
                                                                disabled={disabled || iconUploading}
                                                                onChange={(event) =>
                                                                    updateItem(groupIndex, itemIndex, {
                                                                        iconUrl: event.target.value || null,
                                                                    })
                                                                }
                                                            />
                                                            <Button
                                                                icon={<Upload className="size-3.5" />}
                                                                loading={iconUploading}
                                                                disabled={disabled || Boolean(uploadingKey)}
                                                                onClick={() =>
                                                                    triggerImageUpload(groupIndex, itemIndex, "iconUrl")
                                                                }
                                                            >
                                                                {translate("administration.uploadImage")}
                                                            </Button>
                                                        </Space.Compact>
                                                    </div>
                                                </div>

                                                <div>
                                                    <label className="mb-1 block text-xs text-[var(--studio-muted)]">
                                                        {translate("administration.footerLinkItemQrCodeUrlLabel")}
                                                    </label>
                                                    <div className="flex items-center gap-2">
                                                        <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--studio-line)] bg-[var(--studio-panel)]">
                                                            {safeQr ? (
                                                                <img
                                                                    src={safeQr}
                                                                    alt=""
                                                                    className="size-7 object-contain"
                                                                />
                                                            ) : (
                                                                <QrCode
                                                                    className="size-3.5 text-[var(--studio-faint)]"
                                                                    aria-hidden="true"
                                                                />
                                                            )}
                                                        </div>
                                                        <Space.Compact className="w-full!">
                                                            <Input
                                                                maxLength={FOOTER_URL_MAX_LENGTH}
                                                                allowClear
                                                                placeholder={translate(
                                                                    "administration.footerLinkItemQrCodeUrlPlaceholder",
                                                                )}
                                                                value={item.qrCodeUrl || ""}
                                                                disabled={disabled || qrUploading}
                                                                onChange={(event) =>
                                                                    updateItem(groupIndex, itemIndex, {
                                                                        qrCodeUrl: event.target.value || null,
                                                                    })
                                                                }
                                                            />
                                                            <Button
                                                                icon={<Upload className="size-3.5" />}
                                                                loading={qrUploading}
                                                                disabled={disabled || Boolean(uploadingKey)}
                                                                onClick={() =>
                                                                    triggerImageUpload(groupIndex, itemIndex, "qrCodeUrl")
                                                                }
                                                            >
                                                                {translate("administration.uploadImage")}
                                                            </Button>
                                                        </Space.Compact>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}

                                <Button
                                    type="dashed"
                                    size="small"
                                    icon={<Plus className="size-3.5" />}
                                    disabled={disabled || group.items.length >= FOOTER_ITEMS_PER_GROUP_LIMIT}
                                    onClick={() => addItem(groupIndex)}
                                >
                                    {translate("administration.footerLinkAddItem")}
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
