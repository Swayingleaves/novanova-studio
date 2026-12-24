"use client";

import { useEffect, useState } from "react";
import { Alert, App, Button, Modal, Spin } from "antd";
import { AlertTriangle } from "lucide-react";

import { getComicDramaAssetDeleteImpact, type ComicDramaAssetDeleteImpact } from "@/services/api/comic-drama";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaAsset } from "../types";

type AssetDeleteImpactModalProps = {
    assets: ComicDramaAsset[];
    open: boolean;
    onClose: () => void;
    onDeleted?: (deletedIds: string[]) => void;
};

/** 视觉资产（单条或批量）删除前影响预检与二次确认弹窗。 */
export function AssetDeleteImpactModal({ assets, open, onClose, onDeleted }: AssetDeleteImpactModalProps) {
    const { message } = App.useApp();
    const workspace = useComicDramaStore((state) => state.workspace);
    const deleteAssets = useComicDramaStore((state) => state.deleteAssets);

    const [loading, setLoading] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [impact, setImpact] = useState<ComicDramaAssetDeleteImpact | null>(null);

    const assetIdsKey = assets.map((asset) => asset.id).join(",");

    useEffect(() => {
        if (!open || !workspace || assets.length === 0) return;
        let cancelled = false;
        setLoading(true);
        setImpact(null);
        getComicDramaAssetDeleteImpact(workspace.projectId, assets.map((asset) => asset.id))
            .then((result) => {
                if (!cancelled) setImpact(result);
            })
            .catch((err) => {
                if (!cancelled) {
                    message.error(err instanceof Error ? err.message : "查询视觉资产删除影响失败");
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, workspace?.projectId, assetIdsKey, message]);

    if (!workspace || assets.length === 0) return null;

    const isBatch = assets.length > 1;
    const blockedByRunningTask = Boolean(impact && impact.runningTaskCount > 0);
    const previewNames = assets.slice(0, 5).map((asset) => asset.name).join("、");
    const extraCount = assets.length > 5 ? ` 等 ${assets.length} 项` : "";

    const handleDelete = async () => {
        if (blockedByRunningTask) return;
        setDeleting(true);
        try {
            const targetIds = assets.map((asset) => asset.id);
            await deleteAssets(targetIds, true);
            message.success(isBatch ? `已删除 ${targetIds.length} 项视觉资产` : `已删除视觉资产「${assets[0].name}」`);
            onDeleted?.(targetIds);
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "删除视觉资产失败");
        } finally {
            setDeleting(false);
        }
    };

    const shotLabels = impact?.affectedShots.slice(0, 12).map((shot) => `#${String(shot.shotNumber).padStart(2, "0")}`).join("、") || "";
    const hasMoreShots = Boolean(impact && impact.affectedShots.length > 12);

    return (
        <Modal
            title={
                <div className="flex items-center gap-2 text-rose-500">
                    <AlertTriangle className="size-5" />
                    <span>{isBatch ? `删除 ${assets.length} 项视觉资产` : `删除视觉资产「${assets[0].name}」`}</span>
                </div>
            }
            open={open}
            onCancel={onClose}
            mask={{ closable: true }}
            destroyOnHidden
            footer={[
                <Button key="cancel" onClick={onClose}>
                    取消
                </Button>,
                <Button
                    key="delete"
                    danger
                    type="primary"
                    loading={deleting}
                    disabled={loading || !impact || blockedByRunningTask}
                    onClick={() => void handleDelete()}
                >
                    确认删除
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-3.5 py-2">
                <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3 text-sm">
                    <p className="font-medium text-[var(--studio-ink)]">
                        {isBatch ? `待删除资产：${previewNames}${extraCount}` : assets[0].name}
                    </p>
                    <p className="mt-1 text-xs text-[var(--studio-muted)]">
                        删除操作不可撤销；来自全局资产库或其他资产仍在共享引用的图片文件不会被删除。
                    </p>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center py-5">
                        <Spin description="正在检查关联版本、镜头与生成任务…" />
                    </div>
                ) : impact ? (
                    <div className="flex flex-col gap-2.5">
                        {blockedByRunningTask ? (
                            <Alert
                                type="error"
                                showIcon
                                title={`存在 ${impact.runningTaskCount} 个排队中或生成中的生图任务，暂不可删除`}
                                description="请先等待任务完成或停止任务后再重试，避免出现孤立任务结果。"
                            />
                        ) : null}

                        {impact.affectedShots.length > 0 ? (
                            <Alert
                                type="warning"
                                showIcon
                                title={`将被 ${impact.affectedShots.length} 个镜头解除关联`}
                                description={
                                    <div className="space-y-1 text-xs">
                                        <div>受影响镜头：{shotLabels}{hasMoreShots ? ` 等共 ${impact.affectedShots.length} 个` : ""}</div>
                                        {impact.affectedPromptCount > 0 ? (
                                            <div>
                                                其中 {impact.affectedPromptCount} 个镜头已有已采用的最终提示词：原文会保留可见，但对应镜头会标记为「需要更新」，便于你后续核对或重写。
                                            </div>
                                        ) : null}
                                    </div>
                                }
                            />
                        ) : (
                            <Alert
                                type="info"
                                showIcon
                                title="当前没有镜头引用所选资产，可直接安全删除。"
                            />
                        )}

                        <div className="rounded-lg border border-[var(--studio-line)] bg-[var(--studio-page)] px-3 py-2 text-xs text-[var(--studio-muted)]">
                            将一并清理：{impact.versionCount} 个资产版本、{impact.affectedMediaCount} 条资产生成图记录，以及相关画布绑定与旧影响记录。
                        </div>

                        {impact.hasScriptSource ? (
                            <div className="text-xs text-[var(--studio-muted)]">
                                注：所选资产关联了剧本源角色/地点，本次仅删除漫剧视觉资产，不会影响剧本设定。
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
