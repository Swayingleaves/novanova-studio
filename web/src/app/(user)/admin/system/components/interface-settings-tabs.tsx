"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, App, Button, Form, Input, Skeleton, Space } from "antd";
import { LayoutTemplate, Upload } from "lucide-react";

import { useCommunityStore } from "@/features/community/stores/use-community-store";
import { useExternalLinkStore } from "@/features/external-link/stores/use-external-link-store";
import { HomepageFooter, resolveSafeFooterAssetSrc } from "@/features/homepage/components/homepage-footer";
import { useTranslation } from "@/features/locale/use-translation";
import { normalizeSiteSettings, useSiteSettingsStore } from "@/features/site-settings/stores/use-site-settings-store";
import { uploadImage } from "@/features/storage/services/image-storage";
import { platformBrand as defaultPlatformBrand } from "@/features/team/space-brand";
import { saveCommunityConfigs } from "@/services/api/community";
import { saveExternalLinkConfig } from "@/services/api/external-link";
import {
    getSiteSettings,
    saveHeaderFooterSettings,
    type SaveHeaderFooterSettingsRequest,
} from "@/services/api/site-settings";

import {
    communityDraftIssue,
    communityDraftSignature,
    createCommunityDrafts,
    type CommunityConfigDraft,
} from "../community-config";
import {
    createExternalLinkDraft,
    emptyExternalLinkDraft,
    externalLinkDraftIssue,
    externalLinkDraftSignature,
    type ExternalLinkDraft,
} from "../external-link-config";
import { CommunityConfigManagement } from "./community-config-management";
import { ExternalLinkConfigManagement } from "./external-link-config-management";
import {
    FOOTER_GROUP_LIMIT,
    FOOTER_ITEMS_PER_GROUP_LIMIT,
    FooterLinkGroupsEditor,
    sanitizeFooterLinkGroupsForSave,
    validateFooterLinkGroups,
    type FooterLinkValidationIssue,
} from "./footer-link-groups-editor";

const EMPTY_HEADER_FOOTER: SaveHeaderFooterSettingsRequest = {
    brandName: "Novanova Studio",
    brandLogoUrl: null,
    brandIntroduction: "",
    githubUrl: null,
    icpRecordNumber: null,
    footerBrandText: "Novanova Studio",
    footerCopyrightText: "© 2026 All rights reserved",
    footerLinkGroups: [],
};

function isValidHttpUrl(value: string) {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

/** 界面管理 · 社群配置独立页签。 */
export function CommunityConfigTab() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [baseline, setBaseline] = useState<CommunityConfigDraft[]>([]);
    const [draft, setDraft] = useState<CommunityConfigDraft[]>([]);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            await useCommunityStore.getState().refresh({ force: true });
            const drafts = createCommunityDrafts(useCommunityStore.getState().configs);
            setBaseline(drafts);
            setDraft(drafts.map((item) => ({ ...item })));
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : translate("appShell.failedToLoadConfiguration"));
        } finally {
            setLoading(false);
        }
    }, [translate]);

    useEffect(() => {
        void load();
    }, [load]);

    const dirty = communityDraftSignature(draft) !== communityDraftSignature(baseline);

    const handleSave = async () => {
        const issue = communityDraftIssue(draft);
        if (issue) {
            message.error(
                issue === "name"
                    ? translate("administration.communityNameRequired")
                    : issue === "url"
                      ? translate("administration.communityImageUrlInvalid")
                      : translate("administration.communityDuplicate"),
            );
            return;
        }
        setSaving(true);
        try {
            await saveCommunityConfigs(
                draft.map((item) => ({ name: item.name.trim(), imageUrl: item.imageUrl.trim() })),
            );
            const saved = draft.map((item) => ({
                ...item,
                name: item.name.trim(),
                imageUrl: item.imageUrl.trim(),
            }));
            setBaseline(saved.map((item) => ({ ...item })));
            setDraft(saved);
            void useCommunityStore.getState().refresh({ force: true });
            message.success(translate("administration.communitySaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.communitySaveFailed"));
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <Skeleton active className="max-w-2xl" paragraph={{ rows: 4 }} />;
    }
    if (loadError) {
        return (
            <Alert
                type="error"
                showIcon
                title={loadError}
                action={
                    <Button size="small" onClick={() => void load()}>
                        {translate("administration.reload")}
                    </Button>
                }
            />
        );
    }

    return (
        <CommunityConfigManagement
            items={draft}
            dirty={dirty}
            saving={saving}
            onChange={setDraft}
            onSave={() => void handleSave()}
        />
    );
}

/** 界面管理 · 配置展示外链独立页签。 */
export function ExternalLinkConfigTab() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [baseline, setBaseline] = useState<ExternalLinkDraft>(emptyExternalLinkDraft);
    const [draft, setDraft] = useState<ExternalLinkDraft>(emptyExternalLinkDraft);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            await useExternalLinkStore.getState().refresh({ force: true });
            const next = createExternalLinkDraft(useExternalLinkStore.getState().config);
            setBaseline(next);
            setDraft({ ...next });
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : translate("appShell.failedToLoadConfiguration"));
        } finally {
            setLoading(false);
        }
    }, [translate]);

    useEffect(() => {
        void load();
    }, [load]);

    const dirty = externalLinkDraftSignature(draft) !== externalLinkDraftSignature(baseline);

    const handleSave = async () => {
        const issue = externalLinkDraftIssue(draft);
        if (issue) {
            message.error(
                issue === "title"
                    ? translate("administration.externalLinkTitleRequired")
                    : issue === "url"
                      ? translate("administration.externalLinkUrlInvalid")
                      : translate("administration.externalLinkCoverUrlInvalid"),
            );
            return;
        }
        const saved = {
            title: draft.title.trim(),
            url: draft.url.trim(),
            description: draft.description.trim(),
            coverUrl: draft.coverUrl.trim(),
        };
        setSaving(true);
        try {
            await saveExternalLinkConfig(saved);
            setBaseline(saved);
            setDraft(saved);
            void useExternalLinkStore.getState().refresh({ force: true });
            message.success(translate("administration.externalLinkSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.externalLinkSaveFailed"));
        } finally {
            setSaving(false);
        }
    };

    const handleClear = async () => {
        setSaving(true);
        try {
            await saveExternalLinkConfig(emptyExternalLinkDraft());
            const empty = emptyExternalLinkDraft();
            setBaseline(empty);
            setDraft(empty);
            void useExternalLinkStore.getState().refresh({ force: true });
            message.success(translate("administration.externalLinkRemoved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.externalLinkSaveFailed"));
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <Skeleton active className="max-w-2xl" paragraph={{ rows: 4 }} />;
    }
    if (loadError) {
        return (
            <Alert
                type="error"
                showIcon
                title={loadError}
                action={
                    <Button size="small" onClick={() => void load()}>
                        {translate("administration.reload")}
                    </Button>
                }
            />
        );
    }

    return (
        <ExternalLinkConfigManagement
            draft={draft}
            dirty={dirty}
            saving={saving}
            onChange={setDraft}
            onSave={() => void handleSave()}
            onClear={() => void handleClear()}
        />
    );
}

/** 界面管理 · 站点品牌与页头页尾独立页签。 */
export function HeaderFooterConfigTab() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const brandLogoInputRef = useRef<HTMLInputElement>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [uploadingBrandLogo, setUploadingBrandLogo] = useState(false);
    const [baseline, setBaseline] = useState<SaveHeaderFooterSettingsRequest>(EMPTY_HEADER_FOOTER);
    const [draft, setDraft] = useState<SaveHeaderFooterSettingsRequest>(EMPTY_HEADER_FOOTER);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const normalizedSite = normalizeSiteSettings(await getSiteSettings());
            useSiteSettingsStore.getState().setSettings(normalizedSite);
            const snapshot: SaveHeaderFooterSettingsRequest = {
                brandName: normalizedSite.brandName,
                brandLogoUrl: normalizedSite.brandLogoUrl,
                brandIntroduction: normalizedSite.brandIntroduction,
                githubUrl: normalizedSite.githubUrl,
                icpRecordNumber: normalizedSite.icpRecordNumber,
                footerBrandText: normalizedSite.footerBrandText,
                footerCopyrightText: normalizedSite.footerCopyrightText,
                footerLinkGroups: normalizedSite.footerLinkGroups,
            };
            setBaseline(snapshot);
            setDraft(snapshot);
        } catch (error) {
            setLoadError(error instanceof Error ? error.message : translate("appShell.failedToLoadConfiguration"));
        } finally {
            setLoading(false);
        }
    }, [translate]);

    useEffect(() => {
        void load();
    }, [load]);

    const dirty =
        draft.brandName.trim() !== baseline.brandName.trim() ||
        (draft.brandLogoUrl?.trim() || null) !== (baseline.brandLogoUrl?.trim() || null) ||
        draft.brandIntroduction.trim() !== baseline.brandIntroduction.trim() ||
        (draft.githubUrl?.trim() || null) !== (baseline.githubUrl?.trim() || null) ||
        (draft.icpRecordNumber?.trim() || null) !== (baseline.icpRecordNumber?.trim() || null) ||
        draft.footerBrandText.trim() !== baseline.footerBrandText.trim() ||
        draft.footerCopyrightText.trim() !== baseline.footerCopyrightText.trim() ||
        JSON.stringify(sanitizeFooterLinkGroupsForSave(draft.footerLinkGroups)) !==
            JSON.stringify(sanitizeFooterLinkGroupsForSave(baseline.footerLinkGroups));

    const footerValidationMessage = (issue: FooterLinkValidationIssue) => {
        if (issue === "groupLimit") {
            return translate("administration.footerLinkGroupLimitError", { value0: FOOTER_GROUP_LIMIT });
        }
        if (issue === "itemLimit") {
            return translate("administration.footerLinkItemLimitError", { value0: FOOTER_ITEMS_PER_GROUP_LIMIT });
        }
        const keys: Record<Exclude<FooterLinkValidationIssue, "groupLimit" | "itemLimit">, string> = {
            groupTitleRequired: "administration.footerLinkGroupTitleRequired",
            groupTitleTooLong: "administration.footerLinkGroupTitleTooLong",
            itemLabelRequired: "administration.footerLinkItemLabelRequired",
            itemLabelTooLong: "administration.footerLinkItemLabelTooLong",
            urlTooLong: "administration.footerLinkUrlTooLong",
            urlInvalid: "administration.footerLinkUrlInvalid",
            iconUrlTooLong: "administration.footerLinkIconUrlTooLong",
            iconUrlInvalid: "administration.footerLinkIconUrlInvalid",
            qrCodeUrlTooLong: "administration.footerLinkQrCodeUrlTooLong",
            qrCodeUrlInvalid: "administration.footerLinkQrCodeUrlInvalid",
        };
        return translate(keys[issue]);
    };

    const handleBrandLogoFileSelected = async (file: File | undefined) => {
        if (!file) return;
        setUploadingBrandLogo(true);
        try {
            const uploaded = await uploadImage(file);
            setDraft((current) => ({ ...current, brandLogoUrl: uploaded.url }));
        } catch (error) {
            message.error(
                error instanceof Error ? error.message : translate("administration.footerLinkImageUploadFailed"),
            );
        } finally {
            setUploadingBrandLogo(false);
        }
    };

    const handleSave = async () => {
        const brandName = draft.brandName.trim();
        if (!brandName) {
            message.error(translate("administration.brandNameRequired"));
            return;
        }
        const brandLogoUrl = draft.brandLogoUrl?.trim() || null;
        if (brandLogoUrl && !resolveSafeFooterAssetSrc(brandLogoUrl)) {
            message.error(translate("administration.brandLogoUrlInvalid"));
            return;
        }
        const githubUrl = draft.githubUrl?.trim() || null;
        if (githubUrl && !isValidHttpUrl(githubUrl)) {
            message.error(translate("administration.githubUrlInvalid"));
            return;
        }
        const footerGroupsIssue = validateFooterLinkGroups(draft.footerLinkGroups);
        if (footerGroupsIssue) {
            message.error(footerValidationMessage(footerGroupsIssue));
            return;
        }
        setSaving(true);
        try {
            const saved = normalizeSiteSettings(
                await saveHeaderFooterSettings({
                    brandName,
                    brandLogoUrl,
                    brandIntroduction: draft.brandIntroduction.trim(),
                    githubUrl,
                    icpRecordNumber: draft.icpRecordNumber?.trim() || null,
                    footerBrandText: draft.footerBrandText.trim(),
                    footerCopyrightText: draft.footerCopyrightText.trim(),
                    footerLinkGroups: sanitizeFooterLinkGroupsForSave(draft.footerLinkGroups),
                }),
            );
            useSiteSettingsStore.getState().setSettings(saved);
            const next: SaveHeaderFooterSettingsRequest = {
                brandName: saved.brandName,
                brandLogoUrl: saved.brandLogoUrl,
                brandIntroduction: saved.brandIntroduction,
                githubUrl: saved.githubUrl,
                icpRecordNumber: saved.icpRecordNumber,
                footerBrandText: saved.footerBrandText,
                footerCopyrightText: saved.footerCopyrightText,
                footerLinkGroups: saved.footerLinkGroups,
            };
            setBaseline(next);
            setDraft(next);
            message.success(translate("administration.headerFooterSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.headerFooterSaveFailed"));
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <Skeleton active className="max-w-3xl" paragraph={{ rows: 8 }} />;
    }
    if (loadError) {
        return (
            <Alert
                type="error"
                showIcon
                title={loadError}
                action={
                    <Button size="small" onClick={() => void load()}>
                        {translate("administration.reload")}
                    </Button>
                }
            />
        );
    }

    return (
        <Form layout="vertical" requiredMark={false} className="max-w-3xl">
            <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                    <LayoutTemplate className="size-4" aria-hidden="true" />
                    {translate("administration.headerFooterConfig")}
                </div>
                <div className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">
                    {translate("administration.headerFooterConfigHint")}
                </div>

                <input
                    ref={brandLogoInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        void handleBrandLogoFileSelected(file);
                    }}
                />

                <div className="mt-5 border-t border-[var(--studio-line)] pt-4">
                    <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--studio-muted)]">
                        {translate("administration.brandSettingsSection")}
                    </div>
                    <div className="space-y-4">
                        <Form.Item
                            label={<span className="block">{translate("administration.brandNameLabel")}</span>}
                            extra={translate("administration.brandNameHint")}
                            className="mb-0"
                        >
                            <Input
                                maxLength={100}
                                placeholder={translate("administration.brandNamePlaceholder")}
                                value={draft.brandName}
                                disabled={saving}
                                onChange={(event) =>
                                    setDraft((current) => ({ ...current, brandName: event.target.value }))
                                }
                            />
                        </Form.Item>
                        <Form.Item
                            label={<span className="block">{translate("administration.brandLogoUrlLabel")}</span>}
                            extra={translate("administration.brandLogoUrlHint")}
                            className="mb-0"
                        >
                            <div className="flex items-center gap-2.5">
                                <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] p-1">
                                    <img
                                        src={
                                            resolveSafeFooterAssetSrc(draft.brandLogoUrl) ||
                                            defaultPlatformBrand.logoUrl
                                        }
                                        alt=""
                                        aria-hidden="true"
                                        className="size-full object-contain"
                                    />
                                </div>
                                <Space.Compact className="flex-1">
                                    <Input
                                        maxLength={1024}
                                        allowClear
                                        placeholder={translate("administration.brandLogoUrlPlaceholder")}
                                        value={draft.brandLogoUrl || ""}
                                        disabled={saving || uploadingBrandLogo}
                                        onChange={(event) =>
                                            setDraft((current) => ({
                                                ...current,
                                                brandLogoUrl: event.target.value || null,
                                            }))
                                        }
                                    />
                                    <Button
                                        icon={<Upload className="size-3.5" />}
                                        loading={uploadingBrandLogo}
                                        disabled={saving}
                                        onClick={() => brandLogoInputRef.current?.click()}
                                    >
                                        {translate("administration.brandLogoUploadButton")}
                                    </Button>
                                </Space.Compact>
                            </div>
                        </Form.Item>
                        <Form.Item
                            label={<span className="block">{translate("administration.brandIntroductionLabel")}</span>}
                            extra={translate("administration.brandIntroductionHint")}
                            className="mb-0"
                        >
                            <Input
                                maxLength={300}
                                allowClear
                                placeholder={translate("administration.brandIntroductionPlaceholder")}
                                value={draft.brandIntroduction}
                                disabled={saving}
                                onChange={(event) =>
                                    setDraft((current) => ({ ...current, brandIntroduction: event.target.value }))
                                }
                            />
                        </Form.Item>
                    </div>
                </div>

                <div className="mt-5 border-t border-[var(--studio-line)] pt-4">
                    <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--studio-muted)]">
                        {translate("administration.headerSettingsSection")}
                    </div>
                    <Form.Item
                        label={<span className="block">{translate("administration.githubUrlLabel")}</span>}
                        extra={translate("administration.githubUrlHint")}
                        className="mb-0"
                    >
                        <Input
                            maxLength={1024}
                            allowClear
                            placeholder="https://github.com/Swayingleaves/novanova-studio"
                            value={draft.githubUrl || ""}
                            disabled={saving}
                            onChange={(event) =>
                                setDraft((current) => ({ ...current, githubUrl: event.target.value || null }))
                            }
                        />
                    </Form.Item>
                </div>

                <div className="mt-5 border-t border-[var(--studio-line)] pt-4">
                    <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--studio-muted)]">
                        {translate("administration.footerSettingsSection")}
                    </div>
                    <div className="space-y-4">
                        <Form.Item
                            label={<span className="block">{translate("administration.icpRecordNumberLabel")}</span>}
                            extra={translate("administration.icpRecordNumberHint")}
                            className="mb-0"
                        >
                            <Input
                                maxLength={128}
                                allowClear
                                placeholder={translate("administration.icpRecordNumberPlaceholder")}
                                value={draft.icpRecordNumber || ""}
                                disabled={saving}
                                onChange={(event) =>
                                    setDraft((current) => ({
                                        ...current,
                                        icpRecordNumber: event.target.value || null,
                                    }))
                                }
                            />
                        </Form.Item>
                        <div className="grid gap-4 md:grid-cols-2">
                            <Form.Item
                                label={<span className="block">{translate("administration.footerBrandTextLabel")}</span>}
                                extra={translate("administration.footerBrandTextHint")}
                                className="mb-0"
                            >
                                <Input
                                    maxLength={200}
                                    allowClear
                                    placeholder={translate("administration.footerBrandTextPlaceholder")}
                                    value={draft.footerBrandText}
                                    disabled={saving}
                                    onChange={(event) =>
                                        setDraft((current) => ({
                                            ...current,
                                            footerBrandText: event.target.value,
                                        }))
                                    }
                                />
                            </Form.Item>
                            <Form.Item
                                label={<span className="block">{translate("administration.footerCopyrightTextLabel")}</span>}
                                extra={translate("administration.footerCopyrightTextHint")}
                                className="mb-0"
                            >
                                <Input
                                    maxLength={200}
                                    allowClear
                                    placeholder={translate("administration.footerCopyrightTextPlaceholder")}
                                    value={draft.footerCopyrightText}
                                    disabled={saving}
                                    onChange={(event) =>
                                        setDraft((current) => ({
                                            ...current,
                                            footerCopyrightText: event.target.value,
                                        }))
                                    }
                                />
                            </Form.Item>
                        </div>
                        <FooterLinkGroupsEditor
                            groups={draft.footerLinkGroups}
                            disabled={saving}
                            onChange={(footerLinkGroups) =>
                                setDraft((current) => ({ ...current, footerLinkGroups }))
                            }
                        />
                    </div>
                </div>

                <div className="mt-5 rounded-md border border-[var(--studio-line)] bg-[var(--studio-panel)] px-3.5 py-3">
                    <div className="mb-2 text-[11px] font-medium text-[var(--studio-muted)]">
                        {translate("administration.footerPreviewLabel")}
                    </div>
                    <HomepageFooter
                        brandText={draft.footerBrandText.trim()}
                        icpRecordNumber={draft.icpRecordNumber?.trim() || ""}
                        copyrightText={draft.footerCopyrightText.trim()}
                        linkGroups={draft.footerLinkGroups}
                        className="mt-0"
                    />
                </div>

                <Button
                    type="primary"
                    className="mt-5"
                    disabled={!dirty || saving}
                    loading={saving}
                    onClick={() => void handleSave()}
                >
                    {translate("appShell.save")}
                </Button>
            </div>
        </Form>
    );
}
