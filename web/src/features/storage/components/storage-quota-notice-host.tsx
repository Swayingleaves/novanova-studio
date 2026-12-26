"use client";

import { useEffect } from "react";
import { App, Button, Space } from "antd";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useTranslation } from "@/features/locale/use-translation";
import { useRouter } from "@/shared/lib/team-navigation";
import { formatStorageFileBytes } from "../capacity-format";
import { useStorageCapacity } from "../use-storage-capacity";
import { useStorageQuotaNoticeStore } from "../storage-quota-notice";
import { StorageCapacityModal } from "./storage-capacity-modal";

/** 挂载在 AppProviders 下的全局存储空间提醒宿主，负责同步容量快照、弹出非阻塞提醒与懒挂载扩容弹窗。 */
export function StorageQuotaNoticeHost() {
    const translate = useTranslation();
    const router = useRouter();
    const { notification } = App.useApp();
    const userId = useUserStore((state) => state.user?.id);
    const teamId = useTeamStore((state) => state.team?.id ?? 0);
    const capacityQuery = useStorageCapacity();
    const notice = useStorageQuotaNoticeStore((state) => state.notice);
    const expansionModalOpen = useStorageQuotaNoticeStore((state) => state.expansionModalOpen);
    const openExpansionModal = useStorageQuotaNoticeStore((state) => state.openExpansionModal);
    const closeExpansionModal = useStorageQuotaNoticeStore((state) => state.closeExpansionModal);

    useEffect(() => {
        useStorageQuotaNoticeStore.getState().setScope(`${userId ?? "visitor"}:${teamId}`);
    }, [userId, teamId]);

    useEffect(() => {
        if (!userId) {
            useStorageQuotaNoticeStore.getState().setCapacity(null);
            return;
        }
        if (capacityQuery.data) {
            useStorageQuotaNoticeStore.getState().setCapacity(capacityQuery.data);
        }
    }, [userId, capacityQuery.data]);

    useEffect(() => {
        if (!userId || !notice) return;
        const notificationKey = `storage-quota-notice-${notice.seq}`;
        const mediaLabel =
            notice.taskType === "video"
                ? translate("storage.fileCategory_video")
                : notice.taskType === "image"
                  ? translate("storage.fileCategory_image")
                  : notice.taskType === "audio"
                    ? translate("storage.fileCategory_audio")
                    : translate("storage.fileCategory_other");

        let title: string;
        let description: string;
        if (notice.kind === "submitFull") {
            title = translate("storage.storageFullSubmitTitle");
            description = translate("storage.storageFullSubmitDesc");
        } else if (notice.kind === "submitLow") {
            title = translate("storage.storageLowSubmitTitle");
            description = translate("storage.storageLowSubmitDesc", {
                value0: formatStorageFileBytes(notice.availableBytes || "0"),
            });
        } else if (notice.kind === "resultQuota") {
            title = translate("storage.temporaryResultTitle");
            description = translate("storage.temporaryResultDesc", { value0: mediaLabel });
        } else {
            title = translate("storage.temporaryResultFallbackTitle");
            description = translate("storage.temporaryResultFallbackDesc", { value0: mediaLabel });
        }

        notification.warning({
            key: notificationKey,
            title,
            description,
            duration: 12,
            actions: (
                <Space size={8}>
                    <Button
                        size="small"
                        type="primary"
                        onClick={() => {
                            notification.destroy(notificationKey);
                            openExpansionModal();
                        }}
                    >
                        {translate("storage.expandStorageNow")}
                    </Button>
                    <Button
                        size="small"
                        onClick={() => {
                            notification.destroy(notificationKey);
                            router.push("/assets?tab=cloudFiles");
                        }}
                    >
                        {translate("storage.manageCloudStorage")}
                    </Button>
                </Space>
            ),
        });
    }, [userId, notice, notification, openExpansionModal, router, translate]);

    if (!userId || !expansionModalOpen) return null;
    return <StorageCapacityModal open={expansionModalOpen} onClose={closeExpansionModal} />;
}
