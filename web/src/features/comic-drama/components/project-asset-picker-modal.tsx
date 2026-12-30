"use client";

import { useEffect, useMemo, useState } from "react";
import { App, Button, Checkbox, Empty, Input, Modal, Segmented, Spin, Tag } from "antd";
import { ImagePlus, Search } from "lucide-react";

import { listComicDramaAssetVersions } from "@/services/api/comic-drama";
import { hasAnyLinkedVersionForAsset, resolvePrimaryAssetVersion } from "../lib/asset-primary-version";
import { resolveAssetVersionImageSource } from "../lib/asset-image-download";
import { COMIC_DRAMA_ASSET_TYPE_LABELS } from "../lib/link-library-asset";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type {
    ComicDramaAsset,
    ComicDramaAssetType,
    ComicDramaAssetVersion,
    ComicDramaShot,
} from "../types";

type ProjectAssetPickerModalProps = {
    open: boolean;
    targetShot: ComicDramaShot | null;
    defaultAssetType?: ComicDramaAssetType;
    onClose: () => void;
};

type TypeFilter = "all" | ComicDramaAssetType;

const TYPE_TAG_COLORS: Record<ComicDramaAssetType, string> = {
    character: "blue",
    scene: "green",
    prop: "orange",
};

/** 从当前漫剧项目的视觉资产库中多选关联到指定镜头。 */
export function ProjectAssetPickerModal({
    open,
    targetShot,
    defaultAssetType = "character",
    onClose,
}: ProjectAssetPickerModalProps) {
    const { message } = App.useApp();
    const workspace = useComicDramaStore((state) => state.workspace);
    const saveAsset = useComicDramaStore((state) => state.saveAsset);
    const saveShot = useComicDramaStore((state) => state.saveShot);

    const [typeFilter, setTypeFilter] = useState<TypeFilter>(defaultAssetType);
    const [keyword, setKeyword] = useState("");
    const [loadingVersions, setLoadingVersions] = useState(false);
    const [versionsByAsset, setVersionsByAsset] = useState<Record<string, ComicDramaAssetVersion[]>>({});
    const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);

    const projectId = workspace?.projectId;
    const projectAssets = useMemo(
        () => (workspace?.assets || []).filter((asset) => asset.usageStatus !== "archived"),
        [workspace?.assets],
    );
    const mediaList = workspace?.media || [];

    const linkedVersionIds = useMemo(() => {
        if (!targetShot) return new Set<string>();
        const latestShot = workspace?.shots.find((item) => item.id === targetShot.id) || targetShot;
        return new Set(latestShot.assetVersionIds || []);
    }, [targetShot, workspace?.shots]);

    useEffect(() => {
        if (!open || !projectId) return;
        setTypeFilter(defaultAssetType);
        setKeyword("");
        setSelectedAssetIds([]);
        let cancelled = false;
        setLoadingVersions(true);
        Promise.all(
            projectAssets.map(async (asset) => {
                const list = await listComicDramaAssetVersions(projectId, asset.id);
                return [asset.id, list.filter((version) => version.status !== "archived")] as const;
            }),
        )
            .then((entries) => {
                if (cancelled) return;
                const map: Record<string, ComicDramaAssetVersion[]> = {};
                for (const [assetId, versions] of entries) {
                    map[assetId] = versions;
                }
                setVersionsByAsset(map);
            })
            .catch((error) => {
                if (!cancelled) {
                    message.error(error instanceof Error ? error.message : "加载当前项目资产失败");
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingVersions(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, projectId, defaultAssetType, projectAssets, message]);

    const filteredAssets = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return projectAssets.filter((asset) => {
            if (typeFilter !== "all" && asset.assetType !== typeFilter) return false;
            if (!query) return true;
            return (
                asset.name.toLowerCase().includes(query) ||
                (asset.description || "").toLowerCase().includes(query)
            );
        });
    }, [projectAssets, typeFilter, keyword]);

    const getPrimaryVersion = (assetId: string): ComicDramaAssetVersion | null =>
        resolvePrimaryAssetVersion(versionsByAsset[assetId] || [], mediaList);

    const toggleAsset = (asset: ComicDramaAsset) => {
        const versions = versionsByAsset[asset.id] || [];
        if (hasAnyLinkedVersionForAsset(versions, Array.from(linkedVersionIds))) return;
        setSelectedAssetIds((current) =>
            current.includes(asset.id)
                ? current.filter((id) => id !== asset.id)
                : [...current, asset.id],
        );
    };

    const handleConfirm = async () => {
        if (!targetShot || !workspace || selectedAssetIds.length === 0) return;
        setSaving(true);
        try {
            const newVersionIds: string[] = [];
            for (const assetId of selectedAssetIds) {
                const asset = projectAssets.find((item) => item.id === assetId);
                if (!asset) continue;
                let version = getPrimaryVersion(asset.id);
                if (!version) {
                    await saveAsset({
                        id: asset.id,
                        assetType: asset.assetType,
                        sourceEntityId: asset.sourceEntityId ?? null,
                        name: asset.name,
                        description: asset.description || "",
                        voicePreference: asset.voicePreference || {},
                        usageStatus: asset.usageStatus || "active",
                        revision: asset.revision,
                    });
                    const refreshed = await listComicDramaAssetVersions(workspace.projectId, asset.id);
                    version = resolvePrimaryAssetVersion(refreshed, mediaList);
                }
                if (version && !linkedVersionIds.has(version.id) && !newVersionIds.includes(version.id)) {
                    newVersionIds.push(version.id);
                }
            }

            const latestShot = useComicDramaStore.getState().workspace?.shots.find((item) => item.id === targetShot.id) || targetShot;
            const mergedIds = Array.from(new Set([...(latestShot.assetVersionIds || []), ...newVersionIds]));
            if (mergedIds.length === (latestShot.assetVersionIds || []).length) {
                message.info("所选资产均已关联到该镜头");
                onClose();
                return;
            }

            await saveShot({
                id: latestShot.id,
                sourceEpisodeId: latestShot.sourceEpisodeId,
                sourceSceneId: latestShot.sourceSceneId,
                sourceScriptExcerpt: latestShot.sourceScriptExcerpt,
                shotNumber: latestShot.shotNumber,
                sortOrder: latestShot.sortOrder,
                durationSeconds: latestShot.durationSeconds,
                shotSize: latestShot.shotSize,
                composition: latestShot.composition,
                visualDescription: latestShot.visualDescription,
                actionDescription: latestShot.actionDescription,
                cameraMovement: latestShot.cameraMovement,
                lightingAtmosphere: latestShot.lightingAtmosphere,
                dialogueVoiceover: latestShot.dialogueVoiceover,
                soundDescription: latestShot.soundDescription,
                styleOverride: latestShot.styleOverride,
                includeSubtitles: Boolean(latestShot.includeSubtitles),
                productionStatus: latestShot.productionStatus,
                assetVersionIds: mergedIds,
                revision: latestShot.revision,
            });
            message.success(`已关联 ${newVersionIds.length} 项项目资产到镜头 #${latestShot.shotNumber}`);
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "关联项目资产失败");
        } finally {
            setSaving(false);
        }
    };

    const modalTitle = targetShot
        ? `从当前项目资产库选择 · 镜头 #${String(targetShot.shotNumber).padStart(2, "0")}`
        : "从当前项目资产库选择";

    return (
        <Modal
            title={modalTitle}
            open={open}
            onCancel={onClose}
            width={880}
            centered
            mask={{ closable: true }}
            destroyOnHidden
            footer={[
                <Button key="cancel" onClick={onClose}>
                    取消
                </Button>,
                <Button
                    key="confirm"
                    type="primary"
                    loading={saving}
                    disabled={loadingVersions || selectedAssetIds.length === 0}
                    onClick={() => void handleConfirm()}
                >
                    确认关联{selectedAssetIds.length > 0 ? ` (${selectedAssetIds.length})` : ""}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4 py-1">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Segmented<TypeFilter>
                        value={typeFilter}
                        onChange={setTypeFilter}
                        options={[
                            { label: `全部 (${projectAssets.length})`, value: "all" },
                            {
                                label: `人物 (${projectAssets.filter((a) => a.assetType === "character").length})`,
                                value: "character",
                            },
                            {
                                label: `场景 (${projectAssets.filter((a) => a.assetType === "scene").length})`,
                                value: "scene",
                            },
                            {
                                label: `道具 (${projectAssets.filter((a) => a.assetType === "prop").length})`,
                                value: "prop",
                            },
                        ]}
                    />
                    <Input
                        allowClear
                        prefix={<Search className="size-4 text-[var(--studio-faint)]" />}
                        value={keyword}
                        placeholder="搜索项目资产名称或描述"
                        className="w-full sm:w-64"
                        onChange={(e) => setKeyword(e.target.value)}
                    />
                </div>

                {loadingVersions ? (
                    <div className="flex h-56 items-center justify-center">
                        <Spin description="正在加载项目资产…" />
                    </div>
                ) : filteredAssets.length === 0 ? (
                    <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="当前筛选下暂无项目视觉资产"
                        className="py-12"
                    />
                ) : (
                    <div className="grid max-h-[58vh] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
                        {filteredAssets.map((asset) => {
                            const versions = versionsByAsset[asset.id] || [];
                            const primaryVersion = getPrimaryVersion(asset.id);
                            const imgUrl = primaryVersion
                                ? resolveAssetVersionImageSource(primaryVersion, mediaList)?.url || ""
                                : "";
                            const isLinked = hasAnyLinkedVersionForAsset(versions, Array.from(linkedVersionIds));
                            const isSelected = !isLinked && selectedAssetIds.includes(asset.id);

                            return (
                                <div
                                    key={asset.id}
                                    role="button"
                                    tabIndex={isLinked ? -1 : 0}
                                    aria-disabled={isLinked}
                                    aria-pressed={isSelected}
                                    onClick={() => toggleAsset(asset)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            toggleAsset(asset);
                                        }
                                    }}
                                    className={`flex flex-col overflow-hidden rounded-xl border bg-[var(--studio-panel-solid)] text-left transition-all ${
                                        isLinked
                                            ? "cursor-not-allowed border-[var(--studio-line)] opacity-70"
                                            : isSelected
                                                ? "cursor-pointer border-[var(--studio-action)] ring-2 ring-[var(--studio-action)]/40"
                                                : "cursor-pointer border-[var(--studio-line)] hover:border-[var(--studio-line-strong)]"
                                    }`}
                                >
                                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--studio-page)]">
                                        {imgUrl ? (
                                            <img src={imgUrl} alt={asset.name} className="size-full object-cover" />
                                        ) : (
                                            <div className="flex size-full items-center justify-center text-[var(--studio-faint)]">
                                                <ImagePlus className="size-6" />
                                            </div>
                                        )}
                                        <div className="absolute left-2 top-2">
                                            {isLinked ? (
                                                <Tag className="m-0!" color="success">已关联</Tag>
                                            ) : (
                                                <Checkbox
                                                    checked={isSelected}
                                                    onClick={(e) => e.stopPropagation()}
                                                    onChange={() => toggleAsset(asset)}
                                                />
                                            )}
                                        </div>
                                        <Tag
                                            className="absolute right-2 top-2 m-0!"
                                            color={TYPE_TAG_COLORS[asset.assetType]}
                                        >
                                            {COMIC_DRAMA_ASSET_TYPE_LABELS[asset.assetType]}
                                        </Tag>
                                    </div>
                                    <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                                        <div className="truncate text-xs font-medium text-[var(--studio-ink)]" title={asset.name}>
                                            {asset.name}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </Modal>
    );
}
