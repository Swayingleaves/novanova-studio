"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { useEffect, useRef, useState } from "react";
import { App, Button, Form, Input, Modal, Select, Space, Tag } from "antd";
import { AudioLines, Upload } from "lucide-react";

import { formatBytes } from "@/features/generation/lib/image-utils";
import { uploadAudioFile } from "@/features/storage/services/audio-storage";
import { uploadImage } from "@/features/storage/services/image-storage";
import { formatAudioTime } from "@/features/storage/utils/audio-waveform";
import { useAssetStore, type Asset, type AudioAsset, type ImageAsset } from "../stores/use-asset-store";
import { AssetCanvasReferenceAlert, confirmAssetSyncUpdate, useAssetCanvasReferences } from "./asset-canvas-reference-notice";

type AssetFormValues = { kind: "text" | "image" | "audio"; title: string; coverUrl: string; tags: string[]; source?: string; note?: string; content?: string };
type ImageDraft = ImageAsset["data"] | null;
type AudioDraft = AudioAsset["data"] | null;

export function AssetEditorDialog({ open, asset, onClose }: { open: boolean; asset: Asset | null; onClose: () => void }) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<AssetFormValues>();
    const referenceSummary = useAssetCanvasReferences(asset?.id, open);
    const addAsset = useAssetStore((state) => state.addAsset);
    const updateAsset = useAssetStore((state) => state.updateAsset);
    const coverInputRef = useRef<HTMLInputElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const audioInputRef = useRef<HTMLInputElement>(null);
    const [kind, setKind] = useState<"text" | "image" | "audio">("text");
    const [imageDraft, setImageDraft] = useState<ImageDraft>(null);
    const [audioDraft, setAudioDraft] = useState<AudioDraft>(null);
    const [uploadingAudio, setUploadingAudio] = useState(false);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const title = Form.useWatch("title", form) || "";
    const tags = Form.useWatch("tags", form) || [];
    const content = Form.useWatch("content", form) || "";

    useEffect(() => {
        if (!open) return;
        const editableKind: "text" | "image" | "audio" = asset?.kind === "image" ? "image" : asset?.kind === "audio" ? "audio" : "text";
        setKind(editableKind);
        setImageDraft(asset?.kind === "image" ? asset.data : null);
        setAudioDraft(asset?.kind === "audio" ? asset.data : null);
        setUploadingAudio(false);
        form.setFieldsValue({
            kind: editableKind,
            title: asset?.title || "",
            coverUrl: asset?.coverUrl || "",
            tags: asset?.tags || [],
            source: asset?.source || translate("assets.addManually"),
            note: asset?.note || "",
            content: asset?.kind === "text" ? asset.data.content : "",
        });
    }, [asset, form, open]);

    const save = async () => {
        const values = await form.validateFields();
        const common = {
            title: values.title.trim(),
            coverUrl: values.kind === "audio" ? "" : (values.coverUrl?.trim() || (imageDraft?.dataUrl ?? "")),
            tags: values.tags || [],
            source: values.source?.trim(),
            note: values.note?.trim(),
            metadata: asset?.metadata || { source: "manual" },
        };
        if (values.kind === "image" && !imageDraft) {
            return void message.error(translate("assets.selectAnImageFile"));
        }
        if (values.kind === "audio" && !audioDraft) {
            return void message.error(translate("assets.selectAnAudioFile"));
        }
        const nextValue: Parameters<typeof addAsset>[0] =
            values.kind === "text"
                ? { ...common, kind: "text", data: { content: (values.content || "").trim() } }
                : values.kind === "audio"
                  ? { ...common, kind: "audio", data: audioDraft! }
                  : { ...common, kind: "image", data: imageDraft! };
        confirmAssetSyncUpdate({
            modal,
            summary: referenceSummary,
            translate,
            onConfirm: () => {
                persist(nextValue);
                message.success(
                    asset
                        ? referenceSummary.canvases.length
                            ? translate("assets.assetUpdatedAndSynced", { value0: referenceSummary.canvases.length })
                            : translate("assets.assetUpdated")
                        : translate("assets.assetSaved"),
                );
                onClose();
            },
        });
    };
    const persist = (value: Parameters<typeof addAsset>[0]) => asset ? updateAsset(asset.id, value) : addAsset(value);
    const uploadCover = async (file?: File) => {
        if (!file) return;
        try { form.setFieldValue("coverUrl", (await uploadImage(file)).url); } catch (error) { message.error(error instanceof Error ? error.message : translate("assets.failedToUploadCover")); }
    };
    const uploadContent = async (file?: File) => {
        if (!file?.type.startsWith("image/")) return;
        try {
            const image = await uploadImage(file);
            const draft = { dataUrl: image.url, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType, objectStorage: image.objectStorage };
            setImageDraft(draft);
            if (!form.getFieldValue("coverUrl")) form.setFieldValue("coverUrl", image.url);
            if (!form.getFieldValue("title")) form.setFieldValue("title", file.name);
        } catch (error) { message.error(error instanceof Error ? error.message : translate("assets.failedToUploadAssetImage")); }
    };
    const uploadAudioContent = async (file?: File) => {
        if (!file || uploadingAudio) return;
        setUploadingAudio(true);
        try {
            const audio = await uploadAudioFile(file);
            setAudioDraft({
                url: audio.url,
                storageKey: audio.storageKey,
                bytes: audio.bytes,
                mimeType: audio.mimeType,
                durationMs: audio.durationMs,
                waveformPeaks: audio.waveformPeaks,
                objectStorage: audio.objectStorage,
            });
            if (!form.getFieldValue("title")) form.setFieldValue("title", file.name.replace(/\.[^.]+$/, ""));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("assets.failedToUploadAssetAudio"));
        } finally {
            setUploadingAudio(false);
        }
    };

    return (
        <Modal title={asset ? translate("assets.editAsset") : translate("assets.addAsset")} open={open} width={900} okText={translate("assets.save")} cancelText={translate("assets.cancel")} mask={{ closable: true }} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
            {asset ? <AssetCanvasReferenceAlert summary={referenceSummary} className="mt-2 mb-3" /> : null}
            <div className="grid gap-6 pt-2 lg:grid-cols-[minmax(0,1fr)_280px]">
                <Form form={form} layout="vertical" requiredMark={false}>
                    <Form.Item name="kind" label={translate("assets.type")}><Select options={[{ label: translate("assets.text"), value: "text" }, { label: translate("assets.image"), value: "image" }, { label: translate("assets.audio"), value: "audio" }]} onChange={setKind} /></Form.Item>
                    <Form.Item name="title" label={translate("assets.title")} rules={[{ required: true, message: translate("assets.enterATitle") }]}><Input placeholder={translate("assets.aSearchableAssetName")} /></Form.Item>
                    {kind !== "audio" ? <Form.Item name="coverUrl" label={translate("assets.cover")}><Space.Compact className="w-full!"><Input placeholder={translate("assets.imageURLOrLocalUpload")} /><Button icon={<Upload className="size-4" />} onClick={() => coverInputRef.current?.click()}>{translate("assets.upload")}</Button></Space.Compact></Form.Item> : null}
                    <Form.Item name="tags" label={translate("assets.tags")}><Select mode="tags" tokenSeparators={[",", "，"]} placeholder={translate("assets.pressEnterToAdd")} /></Form.Item>
                    <div className="grid gap-4 sm:grid-cols-2"><Form.Item name="source" label={translate("assets.source")}><Input /></Form.Item><Form.Item name="note" label={translate("assets.notes")}><Input /></Form.Item></div>
                    {kind === "text" ? (
                        <Form.Item name="content" label={translate("assets.textContent")} rules={[{ required: true, message: translate("assets.enterTextContent") }]}><Input.TextArea rows={7} /></Form.Item>
                    ) : kind === "audio" ? (
                        <div className="studio-empty flex flex-col gap-3 p-4">
                            <div className="flex flex-wrap items-center gap-3">
                                <Button icon={<Upload className="size-4" />} loading={uploadingAudio} onClick={() => audioInputRef.current?.click()}>
                                    {audioDraft ? translate("assets.replaceAudio") : translate("assets.selectAudio")}
                                </Button>
                                <span className="studio-caption text-xs">
                                    {audioDraft
                                        ? [audioDraft.durationMs ? formatAudioTime(audioDraft.durationMs / 1000) : "", formatBytes(audioDraft.bytes), audioDraft.mimeType].filter(Boolean).join(" · ")
                                        : translate("assets.noAudioSelected")}
                                </span>
                            </div>
                            {audioDraft?.url ? <audio controls preload="metadata" src={audioDraft.url} className="w-full" /> : null}
                        </div>
                    ) : (
                        <div className="studio-empty flex items-center gap-3 p-4"><Button icon={<Upload className="size-4" />} onClick={() => imageInputRef.current?.click()}>{translate("assets.selectImage")}</Button><span className="studio-caption text-xs">{imageDraft ? `${imageDraft.width} × ${imageDraft.height} · ${formatBytes(imageDraft.bytes)}` : translate("assets.noImageSelected")}</span></div>
                    )}
                </Form>
                <aside className="studio-panel-solid h-fit overflow-hidden">
                    <div className="studio-media-frame">
                        {kind === "audio" ? (
                            <div className="studio-empty relative flex aspect-[4/3] items-center justify-center bg-[var(--studio-surface-raised)] p-4">
                                {audioDraft?.waveformPeaks?.length ? (
                                    <svg className="h-full w-full" viewBox="0 0 512 100" preserveAspectRatio="none" aria-hidden="true">
                                        {audioDraft.waveformPeaks.map((peak, index) => {
                                            const step = 512 / audioDraft.waveformPeaks!.length;
                                            const x = index * step + step / 2;
                                            return <line key={index} x1={x} x2={x} y1={50 - Math.max(2, peak * 40)} y2={50 + Math.max(2, peak * 40)} stroke="var(--studio-primary)" strokeWidth={2.2} strokeLinecap="round" />;
                                        })}
                                    </svg>
                                ) : (
                                    <AudioLines className="size-10 text-[var(--studio-faint)]" aria-hidden="true" />
                                )}
                                {audioDraft?.durationMs ? <span className="absolute bottom-2.5 left-3 rounded-md bg-[var(--studio-panel-solid)]/85 px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--studio-ink)]">{formatAudioTime(audioDraft.durationMs / 1000)}</span> : null}
                            </div>
                        ) : coverUrl || imageDraft?.dataUrl ? (
                            <img src={coverUrl || imageDraft?.dataUrl} alt="" className="aspect-[4/3] w-full object-cover" />
                        ) : (
                            <div className="studio-empty flex aspect-[4/3] items-center justify-center p-4 text-center text-sm">{content || translate("assets.noCover")}</div>
                        )}
                    </div>
                    <div className="p-4"><h3 className="studio-title truncate font-medium">{title || translate("assets.untitledAsset")}</h3><div className="mt-2 flex flex-wrap gap-1">{tags.length ? tags.map((tag) => <Tag key={tag}>{tag}</Tag>) : <Tag>{translate("assets.noTags")}</Tag>}</div></div>
                </aside>
            </div>
            <input ref={coverInputRef} hidden type="file" accept="image/*" onChange={(event) => { void uploadCover(event.target.files?.[0]); event.target.value = ""; }} />
            <input ref={imageInputRef} hidden type="file" accept="image/*" onChange={(event) => { void uploadContent(event.target.files?.[0]); event.target.value = ""; }} />
            <input ref={audioInputRef} hidden type="file" accept="audio/mpeg,audio/mp3,audio/wav,.mp3,.wav" onChange={(event) => { void uploadAudioContent(event.target.files?.[0]); event.target.value = ""; }} />
        </Modal>
    );
}
