"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Form, Image, Input, Modal, Select } from "antd";
import { Upload } from "lucide-react";

import { characterAgesEnabled, characterProfileSummary, characterStageLabelKey, compactCharacterProfile, firstCharacterPortrait } from "@/features/assets/lib/character-profile";
import {
    CHARACTER_STAGE_KEYS,
    useAssetStore,
    type Asset,
    type CharacterProfile,
    type CharacterStage,
    type CharacterStageImage,
    type CharacterStageKey,
    type CharacterVoice,
} from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { isAudioFile, uploadAudioFile } from "@/features/storage/services/audio-storage";
import { uploadImage } from "@/features/storage/services/image-storage";

type StageText = Pick<CharacterStage, "age" | "gender" | "height" | "weight" | "personality" | "note">;
type CharacterFormValues = { title: string; tags?: string[] } & Partial<Record<CharacterStageKey, StageText>>;
type StageMedia = { portrait: CharacterStageImage | null; fourViewSheet: CharacterStageImage | null; voice: CharacterVoice | null };
type ImageSlot = "portrait" | "fourViewSheet";

const EMPTY_MEDIA = (): Record<CharacterStageKey, StageMedia> => ({
    default: { portrait: null, fourViewSheet: null, voice: null },
    youth: { portrait: null, fourViewSheet: null, voice: null },
    middle: { portrait: null, fourViewSheet: null, voice: null },
    elder: { portrait: null, fourViewSheet: null, voice: null },
});

export function CharacterEntryDialog({
    open,
    asset,
    libraryLabel,
    readOnly = false,
    onClose,
    onSave,
}: {
    open: boolean;
    asset: Asset | null;
    libraryLabel: string;
    readOnly?: boolean;
    onClose: () => void;
    onSave?: (value: Parameters<ReturnType<typeof useAssetStore.getState>["addAsset"]>[0]) => void;
}) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [form] = Form.useForm<CharacterFormValues>();
    const imageInputRef = useRef<HTMLInputElement>(null);
    const voiceInputRef = useRef<HTMLInputElement>(null);
    const uploadTarget = useRef<{ stage: CharacterStageKey; slot: ImageSlot | "voice" } | null>(null);
    const [media, setMedia] = useState(EMPTY_MEDIA);
    const [uploading, setUploading] = useState(false);
    const [activeStage, setActiveStage] = useState<CharacterStageKey>("default");
    const [ageStagesEnabled, setAgeStagesEnabled] = useState(false);
    const watched = Form.useWatch([], form);

    useEffect(() => {
        if (!open) return;
        setActiveStage("default");
        setAgeStagesEnabled(characterAgesEnabled(asset?.characterProfile));
        const stages = asset?.characterProfile?.stages;
        setMedia({
            default: readMedia(stages?.default),
            youth: readMedia(stages?.youth),
            middle: readMedia(stages?.middle),
            elder: readMedia(stages?.elder),
        });
        form.setFieldsValue({
            title: asset?.title || "",
            tags: asset?.tags || [],
            default: readText(stages?.default),
            youth: readText(stages?.youth),
            middle: readText(stages?.middle),
            elder: readText(stages?.elder),
        });
    }, [asset, form, open]);

    const setSlot = (stage: CharacterStageKey, slot: ImageSlot | "voice", value: CharacterStageImage | CharacterVoice | null) => {
        setMedia((current) => ({ ...current, [stage]: { ...current[stage], [slot]: value } }));
    };

    const uploadPortrait = async (stage: CharacterStageKey, slot: ImageSlot, file?: File) => {
        if (!file?.type.startsWith("image/")) return;
        setUploading(true);
        try {
            const image = await uploadImage(file);
            setSlot(stage, slot, {
                dataUrl: image.url,
                storageKey: image.storageKey,
                width: image.width,
                height: image.height,
                bytes: image.bytes,
                mimeType: image.mimeType,
                objectStorage: image.objectStorage,
            });
            if (!form.getFieldValue("title")) form.setFieldValue("title", file.name.replace(/\.[^.]+$/, ""));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("assets.failedToUploadAssetImage"));
        } finally {
            setUploading(false);
        }
    };

    const uploadVoice = async (stage: CharacterStageKey, file?: File) => {
        if (!file) return;
        if (!isAudioFile(file)) {
            message.error(translate("storage.onlyMP3AndWAVAudioSupported"));
            return;
        }
        setUploading(true);
        try {
            const audio = await uploadAudioFile(file);
            setSlot(stage, "voice", {
                url: audio.url,
                storageKey: audio.storageKey,
                mimeType: audio.mimeType,
                bytes: audio.bytes,
                durationMs: audio.durationMs,
                fileName: file.name,
                objectStorage: audio.objectStorage,
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("storage.failedToParseAudioChooseAValidMP3Or"));
        } finally {
            setUploading(false);
        }
    };

    const save = async () => {
        const values = await form.validateFields();
        const profile = compactCharacterProfile({ ...buildProfile(values, media), ageStagesEnabled });
        const portrait = firstCharacterPortrait(profile);
        const summary = characterProfileSummary(profile);
        const common = {
            library: "character" as const,
            title: values.title.trim(),
            tags: values.tags || [],
            source: libraryLabel,
            note: summary || undefined,
            characterProfile: profile,
            metadata: { ...(asset?.metadata || {}), source: "asset-library", library: "character" },
        };
        const next = portrait
            ? { ...common, kind: "image" as const, coverUrl: portrait.dataUrl, data: portrait }
            : { ...common, kind: "text" as const, coverUrl: "", data: { content: summary || values.title.trim() } };
        onSave?.(next);
    };

    return (
        <Modal
            open={open}
            width={1000}
            centered
            footer={null}
            className="auth-modal"
            mask={{ closable: true }}
            destroyOnHidden
            styles={{ body: { padding: 0 } }}
            onCancel={onClose}
        >
            <div className="grid lg:h-[min(86vh,760px)] lg:grid-cols-[55%_45%]">
                <aside className="auth-showcase flex min-h-[420px] flex-col p-6 lg:h-full lg:min-h-0 lg:p-8">
                    {CHARACTER_STAGE_KEYS.map((stage) => (
                        <div key={stage} hidden={stage !== activeStage} className="flex min-h-0 flex-1 flex-col gap-4">
                            <PhotoFrame readOnly={readOnly} label={translate("assets.characterPortrait")} image={media[stage].portrait} uploading={uploading} onPick={() => { uploadTarget.current = { stage, slot: "portrait" }; imageInputRef.current?.click(); }} />
                            <PhotoFrame readOnly={readOnly} label={translate("assets.characterFourView")} image={media[stage].fourViewSheet} uploading={uploading} onPick={() => { uploadTarget.current = { stage, slot: "fourViewSheet" }; imageInputRef.current?.click(); }} />
                        </div>
                    ))}
                </aside>
                <Form form={form} disabled={readOnly} layout="vertical" requiredMark={false} className="flex min-h-[420px] min-w-0 flex-col lg:h-full lg:min-h-0">
                    <div className="flex-1 overflow-y-auto px-6 pb-6 pt-12 lg:px-9 lg:pt-11">
                        <h2 className="mb-5 text-xl font-semibold tracking-tight text-[var(--studio-ink)]">{readOnly ? translate("assets.viewAsset") : asset ? translate("assets.editAsset") : translate("assets.addLibraryEntry")}</h2>
                        <Form.Item name="title" label={<span className="block text-xs text-[var(--studio-muted)]">{translate("assets.characterName")}</span>} rules={[{ required: true, message: translate("assets.enterATitle") }]}>
                            <Input placeholder={translate("assets.characterNamePlaceholder")} />
                        </Form.Item>
                        <Form.Item name="tags" label={<span className="block text-xs text-[var(--studio-muted)]">{translate("assets.tags")}</span>}>
                            <Select mode="tags" tokenSeparators={[",", "，"]} placeholder={translate("assets.pressEnterToAdd")} />
                        </Form.Item>
                        <div className="mb-4 flex flex-wrap items-center gap-2">
                            {ageStagesEnabled ? CHARACTER_STAGE_KEYS.map((stage) => (
                                <button
                                    key={stage}
                                    type="button"
                                    className={`inline-flex items-center rounded-md px-3 py-1 text-sm! ${stage === activeStage ? "bg-[var(--studio-ink)] text-[var(--studio-page)]!" : "text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-soft)]"}`}
                                    onClick={() => setActiveStage(stage)}
                                >
                                    {translate(characterStageLabelKey(stage))}
                                    {stageHasDraft(watched?.[stage], media[stage]) ? <span className={`ml-1.5 size-1.5 rounded-full ${stage === activeStage ? "bg-[var(--studio-page)]" : "bg-[var(--studio-muted)]"}`} /> : null}
                                </button>
                            )) : null}
                            {readOnly ? null : (
                                <Button
                                    size="small"
                                    onClick={() => {
                                        if (ageStagesEnabled) {
                                            setAgeStagesEnabled(false);
                                            setActiveStage("default");
                                            return;
                                        }
                                        setAgeStagesEnabled(true);
                                    }}
                                >
                                    {translate(ageStagesEnabled ? "assets.disableAgeStages" : "assets.enableAgeStages")}
                                </Button>
                            )}
                        </div>
                        {CHARACTER_STAGE_KEYS.map((stage) => (
                            <div key={stage} hidden={stage !== activeStage}>
                                <StageFields
                                    stage={stage}
                                    readOnly={readOnly}
                                    media={media[stage]}
                                    uploading={uploading}
                                    onPickVoice={() => {
                                        uploadTarget.current = { stage, slot: "voice" };
                                        voiceInputRef.current?.click();
                                    }}
                                    onRemoveVoice={() => setSlot(stage, "voice", null)}
                                />
                            </div>
                        ))}
                    </div>
                    <div className="flex justify-end gap-2 border-t border-[var(--studio-line)] px-6 py-4 lg:px-9">
                        <Button disabled={false} onClick={onClose}>{translate("assets.cancel")}</Button>
                        {readOnly ? null : <Button type="primary" loading={uploading} onClick={() => void save()}>{translate("assets.save")}</Button>}
                    </div>
                </Form>
            </div>
            {readOnly ? null : (
                <>
                    <input
                        ref={imageInputRef}
                        hidden
                        type="file"
                        accept="image/*"
                        onChange={(event) => {
                            const target = uploadTarget.current;
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (target && target.slot !== "voice") void uploadPortrait(target.stage, target.slot, file);
                        }}
                    />
                    <input
                        ref={voiceInputRef}
                        hidden
                        type="file"
                        accept="audio/mpeg,audio/wav,.mp3,.wav"
                        onChange={(event) => {
                            const target = uploadTarget.current;
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (target?.slot === "voice") void uploadVoice(target.stage, file);
                        }}
                    />
                </>
            )}
        </Modal>
    );
}

function StageFields({
    stage,
    media,
    uploading,
    readOnly,
    onPickVoice,
    onRemoveVoice,
}: {
    stage: CharacterStageKey;
    media: StageMedia;
    uploading: boolean;
    readOnly: boolean;
    onPickVoice: () => void;
    onRemoveVoice: () => void;
}) {
    const translate = useTranslation();
    const caption = (text: string) => <span className="block text-xs text-[var(--studio-muted)]">{text}</span>;
    return (
        <div className="grid content-start gap-x-4 sm:grid-cols-2">
            <Form.Item name={[stage, "age"]} label={caption(translate("assets.characterAge"))}>
                <Input placeholder={translate("assets.characterAgePlaceholder")} />
            </Form.Item>
            <Form.Item name={[stage, "gender"]} label={caption(translate("assets.characterGender"))}>
                <Select
                    allowClear
                    placeholder={translate("assets.characterSelectGender")}
                    options={[
                        { value: "male", label: translate("assets.characterMale") },
                        { value: "female", label: translate("assets.characterFemale") },
                        { value: "other", label: translate("assets.characterOther") },
                    ]}
                />
            </Form.Item>
            <Form.Item name={[stage, "height"]} label={caption(translate("assets.characterHeight"))}>
                <Input placeholder={translate("assets.characterHeightPlaceholder")} />
            </Form.Item>
            <Form.Item name={[stage, "weight"]} label={caption(translate("assets.characterWeight"))}>
                <Input placeholder={translate("assets.characterWeightPlaceholder")} />
            </Form.Item>
            <Form.Item name={[stage, "personality"]} label={caption(translate("assets.characterPersonality"))} className="sm:col-span-2">
                <Input.TextArea rows={2} placeholder={translate("assets.characterPersonalityPlaceholder")} />
            </Form.Item>
            <Form.Item name={[stage, "note"]} label={caption(translate("assets.characterAppearance"))} className="sm:col-span-2">
                <Input.TextArea rows={3} placeholder={translate("assets.characterAppearancePlaceholder")} />
            </Form.Item>
            <div className="sm:col-span-2">
                <span className="mb-2 block text-xs text-[var(--studio-muted)]">{translate("assets.characterVoice")}</span>
                {readOnly ? (
                    media.voice ? null : <span className="studio-caption text-xs">{translate("assets.characterVoiceHint")}</span>
                ) : (
                    <div className="flex flex-wrap items-center gap-2">
                        <Button icon={<Upload className="size-4" />} loading={uploading} onClick={onPickVoice}>{translate("assets.selectCharacterVoice")}</Button>
                        {media.voice ? <Button onClick={onRemoveVoice}>{translate("assets.removeCharacterVoice")}</Button> : <span className="studio-caption text-xs">{translate("assets.characterVoiceHint")}</span>}
                    </div>
                )}
                {media.voice ? <audio controls src={media.voice.url} className="mt-3 w-full" /> : null}
            </div>
        </div>
    );
}

function PhotoFrame({ label, image, uploading, readOnly, onPick }: { label: string; image: CharacterStageImage | null; uploading: boolean; readOnly: boolean; onPick: () => void }) {
    const translate = useTranslation();
    const [previewOpen, setPreviewOpen] = useState(false);
    const ratio = image?.width && image?.height ? image.height / image.width : 1;
    const openPreview = () => { if (image) setPreviewOpen(true); };
    return (
        <div className="flex min-h-0 flex-col" style={{ flex: `${ratio} 1 0` }}>
            <span className="mb-2 block shrink-0 text-xs text-[var(--studio-muted)]">{label}</span>
            <div
                role="button"
                tabIndex={0}
                onClick={() => { if (uploading) return; if (image) openPreview(); else if (!readOnly) onPick(); }}
                onKeyDown={(event) => {
                    if (uploading || (event.key !== "Enter" && event.key !== " ")) return;
                    event.preventDefault();
                    if (image) openPreview();
                    else if (!readOnly) onPick();
                }}
                className={`relative grid min-h-24 flex-1 place-items-center overflow-hidden rounded-lg border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-panel)] ${image ? "cursor-zoom-in" : ""}`}
            >
                {image ? <img src={image.dataUrl} alt={label} className="h-full w-full object-contain" /> : <span className="px-3 text-center text-xs! text-[var(--studio-faint)]!">{translate(readOnly ? "assets.noImageSelected" : "assets.selectImage")}</span>}
                {image && !readOnly ? <button type="button" className="absolute top-2 right-2 rounded-md bg-black/55 px-2 py-1 text-xs! text-white!" onClick={(event) => { event.stopPropagation(); onPick(); }}>{translate("assets.updateLibraryImage")}</button> : null}
            </div>
            {image ? <Image alt={label} src={image.dataUrl} styles={{ root: { display: "none" } }} preview={{ open: previewOpen, onOpenChange: setPreviewOpen }} /> : null}
        </div>
    );
}

function stageHasDraft(text: StageText | undefined, media: StageMedia): boolean {
    return Boolean(media.portrait || media.fourViewSheet || media.voice || text?.gender || [text?.age, text?.height, text?.weight, text?.personality, text?.note].some((item) => item?.trim()));
}

function readMedia(stage: CharacterStage | undefined): StageMedia {
    return { portrait: stage?.portrait || null, fourViewSheet: stage?.fourViewSheet || null, voice: stage?.voice || null };
}

function readText(stage: CharacterStage | undefined): StageText {
    return { age: stage?.age || "", gender: stage?.gender || undefined, height: stage?.height || "", weight: stage?.weight || "", personality: stage?.personality || "", note: stage?.note || "" };
}

function buildProfile(values: CharacterFormValues, media: Record<CharacterStageKey, StageMedia>): CharacterProfile {
    const stages: CharacterProfile["stages"] = {};
    for (const key of CHARACTER_STAGE_KEYS) {
        const text = values[key];
        stages[key] = {
            age: text?.age,
            gender: text?.gender,
            height: text?.height,
            weight: text?.weight,
            personality: text?.personality,
            note: text?.note,
            portrait: media[key].portrait || undefined,
            fourViewSheet: media[key].fourViewSheet || undefined,
            voice: media[key].voice || undefined,
        };
    }
    return { stages };
}
