"use client";
import { useTranslation } from "@/features/locale/use-translation";


import { Button, Modal, Tag } from "antd";
import { AudioLines, Copy, Download } from "lucide-react";

import { characterGenderLabelKey, characterStageLabelKey, filledCharacterStages } from "../lib/character-profile";
import { filledSceneStages, sceneSpaceTypeLabelKey, sceneStageLabelKey } from "../lib/setting-profiles";
import { formatAssetSummary } from "../lib/asset-summary";
import { useMediaUrl } from "@/shared/hooks/use-media-url";
import { useAssetCoverSource } from "./asset-cover";
import { WatermarkBadge } from "@/features/watermark/components/watermark-badge";
import { CHARACTER_STAGE_KEYS, SCENE_STAGE_KEYS, type Asset, type CharacterStage, type CharacterStageImage, type CharacterVoice, type ItemProfile, type SceneStage } from "../stores/use-asset-store";

export function AssetPreviewDialog({ asset, onClose, onCopy, onDownload }: { asset: Asset | null; onClose: () => void; onCopy: () => void; onDownload: () => void }) {
    const translate = useTranslation();
    const image = asset?.kind === "image" ? asset.data : undefined;
    const video = asset?.kind === "video" ? asset.data : undefined;
    const audio = asset?.kind === "audio" ? asset.data : undefined;
    const media = useMediaUrl({
        storageKey: image?.storageKey || video?.storageKey || audio?.storageKey,
        objectStorage: image?.objectStorage || video?.objectStorage || audio?.objectStorage,
        url: image ? image.dataUrl || asset?.coverUrl : video ? video.url : audio?.url,
        kind: image ? "image" : "media",
    });
    const poster = useAssetCoverSource(video ? asset : null, Boolean(video));
    if (!asset) return null;
    const showProfile =
        filledCharacterStages(asset.characterProfile).length > 0 ||
        Boolean(asset.itemProfile) ||
        filledSceneStages(asset.sceneProfile).length > 0;
    const cover = image ? media.url : asset.kind === "text" ? asset.coverUrl : "";
    const kindLabel = asset.kind === "image"
        ? translate("assets.image")
        : asset.kind === "video"
          ? translate("assets.video")
          : asset.kind === "audio"
            ? translate("assets.audio")
            : translate("assets.text");
    return (
        <Modal title={asset.title} open centered footer={null} width={showProfile ? 1040 : 820} mask={{ closable: true }} onCancel={onClose} destroyOnHidden>
            <div className="grid gap-5 pt-1">
                {!showProfile && cover ? (
                    <div className="relative">
                        <img src={cover} alt={asset.title} className="max-h-[52vh] w-full rounded-lg object-contain" onError={image ? media.onError : undefined} />
                        {asset.kind === "image" ? <WatermarkBadge /> : null}
                    </div>
                ) : null}
                {!showProfile && video ? <video src={media.url || undefined} poster={poster} controls playsInline preload="none" className="aspect-video w-full rounded-lg bg-black" onError={media.onError} /> : null}
                {!showProfile && audio ? (
                    <div className="studio-panel-solid flex flex-col gap-4 p-4">
                        <div className="flex h-32 items-center justify-center rounded-lg bg-[var(--studio-surface-raised)] px-4">
                            {audio.waveformPeaks?.length ? (
                                <svg className="h-full w-full" viewBox="0 0 512 100" preserveAspectRatio="none" aria-hidden="true">
                                    {audio.waveformPeaks.map((peak, index) => {
                                        const step = 512 / audio.waveformPeaks!.length;
                                        const x = index * step + step / 2;
                                        return (
                                            <line
                                                key={index}
                                                x1={x}
                                                x2={x}
                                                y1={50 - Math.max(2, peak * 42)}
                                                y2={50 + Math.max(2, peak * 42)}
                                                stroke="var(--studio-primary)"
                                                strokeWidth={2.2}
                                                strokeLinecap="round"
                                            />
                                        );
                                    })}
                                </svg>
                            ) : (
                                <AudioLines className="size-10 text-[var(--studio-faint)]" aria-hidden="true" />
                            )}
                        </div>
                        <audio src={media.url || undefined} controls preload="metadata" className="w-full" onError={media.onError} />
                    </div>
                ) : null}
                {!showProfile && asset.kind === "text" ? <div className="studio-panel-solid whitespace-pre-wrap p-4 text-sm leading-6">{asset.data.content}</div> : null}
                {!showProfile && (asset.kind === "image" || asset.kind === "audio") ? <p className="studio-subtitle text-sm">{formatAssetSummary(asset, " · ")}</p> : null}
                <div className="flex flex-wrap gap-2"><Tag>{kindLabel}</Tag>{asset.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}</div>
                {asset.characterProfile ? (
                    <CharacterProfileView asset={asset} />
                ) : asset.itemProfile ? (
                    <ItemProfileView profile={asset.itemProfile} />
                ) : asset.sceneProfile ? (
                    <SceneProfileView asset={asset} />
                ) : asset.note ? (
                    <p className="studio-subtitle text-sm">{translate("assets.notes_732267")}{asset.note}</p>
                ) : null}
                <div>{asset.kind === "text" ? <Button type="primary" icon={<Copy className="size-4" />} onClick={onCopy}>{translate("assets.copyText")}</Button> : <Button type="primary" icon={<Download className="size-4" />} onClick={onDownload}>{translate("assets.download")}{kindLabel}</Button>}</div>
            </div>
        </Modal>
    );
}

function ItemProfileView({ profile }: { profile: ItemProfile }) {
    const translate = useTranslation();
    const hasImage = Boolean(profile.mainImage || profile.threeViewSheet);
    const facts = [
        [translate("assets.itemCategory"), profile.category],
        [translate("assets.itemMaterial"), profile.material],
        [translate("assets.itemDimensions"), profile.dimensions],
        [translate("assets.itemAppearance"), profile.note],
    ].filter((item) => item[1]?.trim());
    return (
        <section className={`studio-panel-solid grid items-start gap-4 p-4 ${hasImage ? "sm:grid-cols-[55%_45%]" : ""}`}>
            {hasImage ? (
                <div className="flex flex-col gap-3">
                    {profile.mainImage ? <ProfileImage image={profile.mainImage} alt={translate("assets.itemMainImage")} /> : null}
                    {profile.threeViewSheet ? <ProfileImage image={profile.threeViewSheet} alt={translate("assets.itemThreeView")} /> : null}
                </div>
            ) : null}
            <div className="min-w-0">
                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    {facts.map(([label, value]) => (
                        <div key={label}>
                            <dt className="studio-caption text-xs">{label}</dt>
                            <dd className="mt-0.5 whitespace-pre-wrap text-[var(--studio-text)]">{value}</dd>
                        </div>
                    ))}
                </dl>
            </div>
        </section>
    );
}

function SceneProfileView({ asset }: { asset: Asset }) {
    const translate = useTranslation();
    const stages = filledSceneStages(asset.sceneProfile);
    if (!stages.length) return null;
    return (
        <div className="flex flex-col gap-4">
            {SCENE_STAGE_KEYS.filter((stage) => stages.includes(stage)).map((stage) => {
                const detail: SceneStage | undefined = asset.sceneProfile?.stages[stage];
                if (!detail) return null;
                const rawImages: Array<[string, CharacterStageImage | undefined]> = [
                    [translate("assets.scenePanorama"), detail.panorama],
                    [translate("assets.sceneFrontView"), detail.frontView],
                    [translate("assets.sceneSideView"), detail.sideView],
                    [translate("assets.sceneTopView"), detail.topView],
                ];
                const images = rawImages.filter((item): item is [string, CharacterStageImage] => Boolean(item[1]?.dataUrl));
                const spaceKey = sceneSpaceTypeLabelKey(detail.spaceType);
                const facts = [
                    [translate("assets.sceneSpaceType"), spaceKey ? translate(spaceKey) : ""],
                    [translate("assets.sceneWeather"), detail.weather],
                    [translate("assets.sceneLighting"), detail.lighting],
                    [translate("assets.sceneAppearance"), detail.note],
                ].filter((item) => item[1]?.trim());
                return (
                    <section key={stage} className={`studio-panel-solid grid items-start gap-4 p-4 ${images.length ? "sm:grid-cols-[55%_45%]" : ""}`}>
                        {images.length ? (
                            <div className="grid grid-cols-2 gap-3">
                                {images.map(([label, image]) => (
                                    <ProfileImage key={label} image={image} alt={label} />
                                ))}
                            </div>
                        ) : null}
                        <div className="min-w-0">
                            <h3 className="studio-title text-sm font-semibold">{translate(sceneStageLabelKey(stage))}</h3>
                            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                                {facts.map(([label, value]) => (
                                    <div key={label}>
                                        <dt className="studio-caption text-xs">{label}</dt>
                                        <dd className="mt-0.5 whitespace-pre-wrap text-[var(--studio-text)]">{value}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

function CharacterProfileView({ asset }: { asset: Asset }) {
    const translate = useTranslation();
    const stages = filledCharacterStages(asset.characterProfile);
    if (!stages.length) return null;
    return (
        <div className="flex flex-col gap-4">
            {CHARACTER_STAGE_KEYS.filter((stage) => stages.includes(stage)).map((stage) => {
                const detail = asset.characterProfile?.stages[stage];
                if (!detail) return null;
                const hasImage = Boolean(detail.portrait || detail.fourViewSheet);
                return (
                    <section key={stage} className={`studio-panel-solid grid items-start gap-4 p-4 ${hasImage ? "sm:grid-cols-[55%_45%]" : ""}`}>
                        {hasImage ? (
                            <div className="flex flex-col gap-3">
                                {detail.portrait ? <ProfileImage image={detail.portrait} alt={translate("assets.characterPortrait")} /> : null}
                                {detail.fourViewSheet ? <ProfileImage image={detail.fourViewSheet} alt={translate("assets.characterFourView")} /> : null}
                            </div>
                        ) : null}
                        <div className="min-w-0">
                            <h3 className="studio-title text-sm font-semibold">{translate(characterStageLabelKey(stage))}</h3>
                            <StageFacts stage={detail} />
                            {detail.voice ? <ProfileAudio voice={detail.voice} /> : null}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

function StageFacts({ stage }: { stage: CharacterStage }) {
    const translate = useTranslation();
    const genderKey = characterGenderLabelKey(stage.gender);
    const facts = [
        [translate("assets.characterAge"), stage.age],
        [translate("assets.characterGender"), genderKey ? translate(genderKey) : ""],
        [translate("assets.characterHeight"), stage.height],
        [translate("assets.characterWeight"), stage.weight],
        [translate("assets.characterPersonality"), stage.personality],
        [translate("assets.characterAppearance"), stage.note],
    ].filter((item) => item[1]?.trim());
    if (!facts.length) return null;
    return (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {facts.map(([label, value]) => (
                <div key={label}>
                    <dt className="studio-caption text-xs">{label}</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap text-[var(--studio-text)]">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

function ProfileImage({ image, alt }: { image: CharacterStageImage; alt: string }) {
    const media = useMediaUrl({ storageKey: image.storageKey, objectStorage: image.objectStorage, url: image.dataUrl, kind: "image" });
    const ratio = image.width && image.height ? `${image.width} / ${image.height}` : undefined;
    return (
        <figure>
            <img src={media.url || image.dataUrl} alt={alt} onError={media.onError} style={ratio ? { aspectRatio: ratio } : undefined} className="w-full rounded-lg object-contain" />
            <figcaption className="studio-caption mt-1 text-xs">{alt}</figcaption>
        </figure>
    );
}

function ProfileAudio({ voice }: { voice: CharacterVoice }) {
    const translate = useTranslation();
    const media = useMediaUrl({ storageKey: voice.storageKey, objectStorage: voice.objectStorage, url: voice.url, kind: "media" });
    return (
        <div className="mt-3">
            <p className="studio-caption text-xs">{translate("assets.characterVoice")}</p>
            <audio controls src={media.url || voice.url} className="mt-1 w-full" />
        </div>
    );
}
