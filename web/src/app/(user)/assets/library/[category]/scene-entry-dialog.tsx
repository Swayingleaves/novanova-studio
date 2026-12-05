"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Form, Input, Modal, Select } from "antd";

import { AssetCanvasReferenceAlert, confirmAssetSyncUpdate, useAssetCanvasReferences } from "@/features/assets/components/asset-canvas-reference-notice";
import { ProfilePhotoFrame } from "@/features/assets/components/profile-photo-frame";
import {
    compactSceneProfile,
    firstSceneCover,
    sceneProfileSummary,
    sceneStageLabelKey,
    sceneTimeStagesEnabled,
} from "@/features/assets/lib/setting-profiles";
import {
    SCENE_STAGE_KEYS,
    useAssetStore,
    type Asset,
    type CharacterStageImage,
    type SceneProfile,
    type SceneStage,
    type SceneStageKey,
} from "@/features/assets/stores/use-asset-store";
import { useTranslation } from "@/features/locale/use-translation";
import { uploadImage } from "@/features/storage/services/image-storage";

type SceneStageText = Pick<SceneStage, "spaceType" | "lighting" | "weather" | "note">;
type SceneFormValues = { title: string; tags?: string[] } & Partial<Record<SceneStageKey, SceneStageText>>;
type SceneImageSlot = "panorama" | "frontView" | "sideView" | "topView";
type SceneStageMedia = Record<SceneImageSlot, CharacterStageImage | null>;

const EMPTY_STAGE_MEDIA = (): SceneStageMedia => ({
    panorama: null,
    frontView: null,
    sideView: null,
    topView: null,
});

const EMPTY_SCENE_MEDIA = (): Record<SceneStageKey, SceneStageMedia> => ({
    default: EMPTY_STAGE_MEDIA(),
    day: EMPTY_STAGE_MEDIA(),
    night: EMPTY_STAGE_MEDIA(),
});

const SCENE_IMAGE_SLOTS: Array<{ slot: SceneImageSlot; labelKey: "assets.scenePanorama" | "assets.sceneFrontView" | "assets.sceneSideView" | "assets.sceneTopView" }> = [
    { slot: "panorama", labelKey: "assets.scenePanorama" },
    { slot: "frontView", labelKey: "assets.sceneFrontView" },
    { slot: "sideView", labelKey: "assets.sceneSideView" },
    { slot: "topView", labelKey: "assets.sceneTopView" },
];

export function SceneEntryDialog({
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
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<SceneFormValues>();
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTarget = useRef<{ stage: SceneStageKey; slot: SceneImageSlot } | null>(null);
    const [media, setMedia] = useState(EMPTY_SCENE_MEDIA);
    const [uploading, setUploading] = useState(false);
    const [activeStage, setActiveStage] = useState<SceneStageKey>("default");
    const [timeStagesEnabled, setTimeStagesEnabled] = useState(false);
    const watched = Form.useWatch([], form);
    const referenceSummary = useAssetCanvasReferences(asset?.id, open && !readOnly);

    useEffect(() => {
        if (!open) return;
        setActiveStage("default");
        setTimeStagesEnabled(sceneTimeStagesEnabled(asset?.sceneProfile));
        const stages = asset?.sceneProfile?.stages;
        const legacyImage = !stages && asset?.kind === "image" ? asset.data : null;
        const legacyNote = !stages ? asset?.note || (asset?.kind === "text" ? asset.data.content : "") : "";
        setMedia({
            default: readStageMedia(stages?.default, legacyImage),
            day: readStageMedia(stages?.day, null),
            night: readStageMedia(stages?.night, null),
        });
        form.setFieldsValue({
            title: asset?.title || "",
            tags: asset?.tags || [],
            default: readStageText(stages?.default, legacyNote),
            day: readStageText(stages?.day),
            night: readStageText(stages?.night),
        });
    }, [asset, form, open]);

    const setSlot = (stage: SceneStageKey, slot: SceneImageSlot, value: CharacterStageImage | null) => {
        setMedia((current) => ({ ...current, [stage]: { ...current[stage], [slot]: value } }));
    };

    const uploadViewImage = async (stage: SceneStageKey, slot: SceneImageSlot, file?: File) => {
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

    const save = async () => {
        const values = await form.validateFields();
        const profile = compactSceneProfile({ ...buildSceneProfile(values, media), timeStagesEnabled });
        if (!profile) {
            message.error(translate("assets.sceneNeedContent"));
            return;
        }
        const cover = firstSceneCover(profile);
        const summary = sceneProfileSummary(profile);
        const common = {
            library: "scene" as const,
            title: values.title.trim(),
            tags: values.tags || [],
            source: libraryLabel,
            note: summary || undefined,
            sceneProfile: profile,
            metadata: { ...(asset?.metadata || {}), source: "asset-library", library: "scene" },
        };
        const next = cover
            ? { ...common, kind: "image" as const, coverUrl: cover.dataUrl, data: cover }
            : { ...common, kind: "text" as const, coverUrl: "", data: { content: summary || values.title.trim() } };

        confirmAssetSyncUpdate({
            modal,
            summary: referenceSummary,
            translate,
            onConfirm: () => onSave?.(next),
        });
    };

    const caption = (text: string) => <span className="block text-xs text-[var(--studio-muted)]">{text}</span>;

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
                <aside className="auth-showcase flex min-h-[420px] flex-col overflow-y-auto p-6 lg:h-full lg:min-h-0 lg:p-8">
                    {SCENE_STAGE_KEYS.map((stage) => (
                        <div key={stage} hidden={stage !== activeStage} className="grid grid-cols-2 gap-4">
                            {SCENE_IMAGE_SLOTS.map(({ slot, labelKey }) => (
                                <ProfilePhotoFrame
                                    key={slot}
                                    readOnly={readOnly}
                                    aspectRatioMode="grid"
                                    label={translate(labelKey)}
                                    image={media[stage][slot]}
                                    uploading={uploading}
                                    onPick={() => {
                                        uploadTarget.current = { stage, slot };
                                        imageInputRef.current?.click();
                                    }}
                                    onRemove={() => setSlot(stage, slot, null)}
                                />
                            ))}
                        </div>
                    ))}
                </aside>
                <Form form={form} disabled={readOnly} layout="vertical" requiredMark={false} className="flex min-h-[420px] min-w-0 flex-col lg:h-full lg:min-h-0">
                    <div className="flex-1 overflow-y-auto px-6 pb-6 pt-12 lg:px-9 lg:pt-11">
                        <h2 className="mb-5 text-xl font-semibold tracking-tight text-[var(--studio-ink)]">
                            {readOnly ? translate("assets.viewAsset") : asset ? translate("assets.editAsset") : translate("assets.addLibraryEntry")}
                        </h2>
                        {!readOnly && asset ? <AssetCanvasReferenceAlert summary={referenceSummary} className="mb-4" /> : null}
                        <Form.Item name="title" label={caption(translate("assets.sceneName"))} rules={[{ required: true, message: translate("assets.enterATitle") }]}>
                            <Input placeholder={translate("assets.sceneNamePlaceholder")} />
                        </Form.Item>
                        <Form.Item name="tags" label={caption(translate("assets.tags"))}>
                            <Select mode="tags" tokenSeparators={[",", "，"]} placeholder={translate("assets.pressEnterToAdd")} />
                        </Form.Item>
                        <div className="mb-4 flex flex-wrap items-center gap-2">
                            {timeStagesEnabled
                                ? SCENE_STAGE_KEYS.map((stage) => (
                                      <button
                                          key={stage}
                                          type="button"
                                          className={`inline-flex items-center rounded-md px-3 py-1 text-sm! ${
                                              stage === activeStage
                                                  ? "bg-[var(--studio-ink)] text-[var(--studio-page)]!"
                                                  : "text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-soft)]"
                                          }`}
                                          onClick={() => setActiveStage(stage)}
                                      >
                                          {translate(sceneStageLabelKey(stage))}
                                          {stageHasDraft(watched?.[stage], media[stage]) ? (
                                              <span className={`ml-1.5 size-1.5 rounded-full ${stage === activeStage ? "bg-[var(--studio-page)]" : "bg-[var(--studio-muted)]"}`} />
                                          ) : null}
                                      </button>
                                  ))
                                : null}
                            {readOnly ? null : (
                                <Button
                                    size="small"
                                    onClick={() => {
                                        if (timeStagesEnabled) {
                                            setTimeStagesEnabled(false);
                                            setActiveStage("default");
                                            return;
                                        }
                                        setTimeStagesEnabled(true);
                                    }}
                                >
                                    {translate(timeStagesEnabled ? "assets.disableTimeStages" : "assets.enableTimeStages")}
                                </Button>
                            )}
                        </div>
                        {SCENE_STAGE_KEYS.map((stage) => (
                            <div key={stage} hidden={stage !== activeStage} className="grid content-start gap-x-4 sm:grid-cols-2">
                                <Form.Item name={[stage, "spaceType"]} label={caption(translate("assets.sceneSpaceType"))}>
                                    <Select
                                        allowClear
                                        placeholder={translate("assets.sceneSelectSpaceType")}
                                        options={[
                                            { value: "indoor", label: translate("assets.sceneIndoor") },
                                            { value: "outdoor", label: translate("assets.sceneOutdoor") },
                                            { value: "semiOutdoor", label: translate("assets.sceneSemiOutdoor") },
                                        ]}
                                    />
                                </Form.Item>
                                <Form.Item name={[stage, "weather"]} label={caption(translate("assets.sceneWeather"))}>
                                    <Input placeholder={translate("assets.sceneWeatherPlaceholder")} />
                                </Form.Item>
                                <Form.Item name={[stage, "lighting"]} label={caption(translate("assets.sceneLighting"))} className="sm:col-span-2">
                                    <Input placeholder={translate("assets.sceneLightingPlaceholder")} />
                                </Form.Item>
                                <Form.Item name={[stage, "note"]} label={caption(translate("assets.sceneAppearance"))} className="sm:col-span-2">
                                    <Input.TextArea rows={4} placeholder={translate("assets.sceneAppearancePlaceholder")} />
                                </Form.Item>
                            </div>
                        ))}
                    </div>
                    <div className="flex justify-end gap-2 border-t border-[var(--studio-line)] px-6 py-4 lg:px-9">
                        <Button disabled={false} onClick={onClose}>{translate("assets.cancel")}</Button>
                        {readOnly ? null : (
                            <Button type="primary" loading={uploading} onClick={() => void save()}>
                                {translate("assets.save")}
                            </Button>
                        )}
                    </div>
                </Form>
            </div>
            {readOnly ? null : (
                <input
                    ref={imageInputRef}
                    hidden
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                        const target = uploadTarget.current;
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (target) void uploadViewImage(target.stage, target.slot, file);
                    }}
                />
            )}
        </Modal>
    );
}

function stageHasDraft(text: SceneStageText | undefined, media: SceneStageMedia): boolean {
    return Boolean(
        media.panorama ||
            media.frontView ||
            media.sideView ||
            media.topView ||
            text?.spaceType ||
            [text?.lighting, text?.weather, text?.note].some((item) => item?.trim()),
    );
}

function readStageMedia(stage: SceneStage | undefined, legacyPanorama: CharacterStageImage | null): SceneStageMedia {
    return {
        panorama: stage?.panorama || legacyPanorama || null,
        frontView: stage?.frontView || null,
        sideView: stage?.sideView || null,
        topView: stage?.topView || null,
    };
}

function readStageText(stage: SceneStage | undefined, legacyNote = ""): SceneStageText {
    return {
        spaceType: stage?.spaceType || undefined,
        lighting: stage?.lighting || "",
        weather: stage?.weather || "",
        note: stage?.note || legacyNote,
    };
}

function buildSceneProfile(values: SceneFormValues, media: Record<SceneStageKey, SceneStageMedia>): SceneProfile {
    const stages: SceneProfile["stages"] = {};
    for (const key of SCENE_STAGE_KEYS) {
        const text = values[key];
        stages[key] = {
            panorama: media[key].panorama || undefined,
            frontView: media[key].frontView || undefined,
            sideView: media[key].sideView || undefined,
            topView: media[key].topView || undefined,
            spaceType: text?.spaceType,
            lighting: text?.lighting,
            weather: text?.weather,
            note: text?.note,
        };
    }
    return { stages };
}
