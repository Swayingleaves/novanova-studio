"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Checkbox, Empty, Input, Modal, Pagination, Select, Skeleton, Table, Tag, Tooltip } from "antd";
import { Download, Eye, File, FileAudio, FileImage, FileText, FileVideo, RefreshCw, Search, Trash2 } from "lucide-react";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { useTranslation } from "@/features/locale/use-translation";
import { currentLanguageTag } from "@/features/locale/translate";
import { formatStorageFileBytes, storageFileCategories } from "@/features/storage/capacity-format";
import { createMediaDownloadFileName } from "@/features/storage/services/media-download-name";
import {
    deleteStorageFile,
    deleteStorageFiles,
    getStorageFileAccess,
    listStorageFiles,
    type StorageFile,
    type StorageFileBatchDeleteResult,
    type StorageFileQuery,
} from "@/services/api/storage";

const fileIcons = { image: FileImage, video: FileVideo, audio: FileAudio, document: FileText, other: File };

/** 实际云文件列表独立于收藏，按当前用户和空间查询、预览及清理。 */
export function CloudFiles() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const userId = useUserStore((state) => state.user?.id);
    const teamId = useTeamStore((state) => state.team?.id || 0);
    const ready = useTeamStore((state) => state.ready);
    const [query, setQuery] = useState<StorageFileQuery>({ page: 1, pageSize: 20, keyword: "", category: "", sort: "newest" });
    const [search, setSearch] = useState("");
    const [previewFile, setPreviewFile] = useState<StorageFile | null>(null);
    const [previewFailed, setPreviewFailed] = useState(false);
    const [downloadingId, setDownloadingId] = useState<string>();
    const [deletingFile, setDeletingFile] = useState<StorageFile | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
    const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
    const [batchDeleting, setBatchDeleting] = useState(false);
    const [batchResult, setBatchResult] = useState<StorageFileBatchDeleteResult | null>(null);
    const files = useQuery({ queryKey: ["storageFiles", userId, teamId, query], queryFn: () => listStorageFiles(query), enabled: !!userId && ready, refetchInterval: 15_000 });
    const access = useQuery({
        queryKey: ["storageFileAccess", userId, teamId, previewFile?.objectId],
        queryFn: () => getStorageFileAccess(previewFile!.objectId, "preview"),
        enabled: !!previewFile && !!userId && ready,
        staleTime: 0,
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: false,
    });

    useEffect(() => {
        const timer = window.setTimeout(() => setQuery((current) => (current.keyword === search.trim() ? current : { ...current, keyword: search.trim(), page: 1 })), 300);
        return () => window.clearTimeout(timer);
    }, [search]);

    useEffect(() => {
        if (!files.data) return;
        const lastPage = Math.max(1, Math.ceil(files.data.total / query.pageSize));
        if (query.page > lastPage) setQuery((current) => ({ ...current, page: lastPage }));
    }, [files.data, query.page, query.pageSize]);

    useEffect(() => {
        setSelectedRowKeys([]);
    }, [query, userId, teamId]);

    const selectableFiles = useMemo(() => (files.data?.items ?? []).filter((file) => file.status !== "pendingDeletion"), [files.data?.items]);
    const activeSelectedFiles = useMemo(() => selectableFiles.filter((file) => selectedRowKeys.includes(file.objectId)), [selectableFiles, selectedRowKeys]);
    const activeSelectedKeys = useMemo(() => activeSelectedFiles.map((file) => file.objectId), [activeSelectedFiles]);
    const selectedTotalBytes = useMemo(
        () => activeSelectedFiles.reduce((sum, file) => sum + BigInt(file.fileBytes || "0"), BigInt(0)).toString(),
        [activeSelectedFiles],
    );
    const allSelectableChecked = selectableFiles.length > 0 && activeSelectedFiles.length === selectableFiles.length;
    const someSelectableChecked = activeSelectedFiles.length > 0 && activeSelectedFiles.length < selectableFiles.length;
    const toggleSelectAll = (checked: boolean) => setSelectedRowKeys(checked ? selectableFiles.map((file) => file.objectId) : []);
    const toggleFileSelected = (objectId: string, checked: boolean) => {
        setSelectedRowKeys((current) => (checked ? (current.includes(objectId) ? current : [...current, objectId]) : current.filter((key) => key !== objectId)));
    };

    const canPreview = (file: StorageFile) => file.status === "available" && /^(image|video|audio)\//.test(file.mimeType);
    const openPreview = (file: StorageFile) => {
        setPreviewFailed(false);
        setPreviewFile(file);
    };
    const retryPreview = () => {
        setPreviewFailed(false);
        void access.refetch();
    };
    const download = async (file: StorageFile) => {
        setDownloadingId(file.objectId);
        try {
            const result = await getStorageFileAccess(file.objectId, "download");
            if ((useTeamStore.getState().team?.id || 0) !== teamId || useUserStore.getState().user?.id !== userId) return;
            const anchor = document.createElement("a");
            anchor.href = result.url;
            if (file.category === "image" || file.category === "video") {
                const extension = file.fileName.match(/\.([^.]+)$/)?.[1] || file.mimeType.split("/")[1];
                anchor.download = createMediaDownloadFileName(file.category === "image" ? "img" : "video", extension);
            } else {
                anchor.download = file.fileName;
            }
            anchor.referrerPolicy = "no-referrer";
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("storage.fileAccessFailed"));
        } finally {
            setDownloadingId(undefined);
        }
    };
    const confirmDelete = async () => {
        if (!deletingFile || deleting) return;
        setDeleting(true);
        try {
            const result = await deleteStorageFile(deletingFile.objectId);
            setSelectedRowKeys((current) => current.filter((key) => key !== deletingFile.objectId));
            setDeletingFile(null);
            if (result.referencedUsages?.length) {
                message.warning(translate("storage.fileDeletionQueuedWithReferences", { value0: result.referencedUsages.join("、") }));
            } else {
                message.success(translate("storage.fileDeletionQueued"));
            }
            void files.refetch();
            void queryClient.invalidateQueries({ queryKey: ["storageCapacity"] });
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("storage.fileDeleteFailed"));
        } finally {
            setDeleting(false);
        }
    };
    const confirmBatchDelete = async () => {
        if (!activeSelectedKeys.length || batchDeleting) return;
        setBatchDeleting(true);
        try {
            const result = await deleteStorageFiles(activeSelectedKeys);
            setBatchDeleteOpen(false);
            const failedKeys = result.results.filter((item) => item.status === "failed").map((item) => item.objectId);
            setSelectedRowKeys(failedKeys);
            void files.refetch();
            void queryClient.invalidateQueries({ queryKey: ["storageCapacity"] });
            if (failedKeys.length === 0) {
                const referencedItems = result.results.filter((item) => item.status === "pendingDeletion" && item.referencedUsages?.length);
                const suffix = result.deletedCount > 0 ? translate("storage.filesAlreadyDeletedNotice", { value0: result.deletedCount }) : "";
                if (referencedItems.length > 0) {
                    const usages = [...new Set(referencedItems.flatMap((item) => item.referencedUsages || []))].join("、");
                    message.warning(
                        `${translate("storage.filesDeletionQueuedWithReferences", {
                            value0: result.pendingDeletionCount,
                            value1: referencedItems.length,
                            value2: usages,
                        })}${suffix}`,
                    );
                } else {
                    message.success(`${translate("storage.filesDeletionQueued", { value0: result.pendingDeletionCount })}${suffix}`);
                }
            } else {
                setBatchResult(result);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("storage.fileDeleteFailed"));
        } finally {
            setBatchDeleting(false);
        }
    };
    const status = (file: StorageFile) =>
        file.status === "available" ? (
            <span className="text-xs text-[var(--studio-muted)]">{translate("storage.fileStatus_available")}</span>
        ) : (
            <Tag color={file.status === "deletionFailed" ? "error" : "processing"}>{translate(`storage.fileStatus_${file.status}`)}</Tag>
        );
    const actions = (file: StorageFile) => (
        <div className="flex flex-wrap items-center gap-1">
            {canPreview(file) ? (
                <Tooltip title={translate("storage.previewFile")}>
                    <Button type="text" icon={<Eye className="size-4" aria-hidden />} aria-label={`${translate("storage.previewFile")} ${file.fileName}`} onClick={() => openPreview(file)} />
                </Tooltip>
            ) : null}
            <Tooltip title={translate("storage.downloadFile")}>
                <Button
                    type="text"
                    disabled={file.status !== "available"}
                    loading={downloadingId === file.objectId}
                    icon={<Download className="size-4" aria-hidden />}
                    aria-label={`${translate("storage.downloadFile")} ${file.fileName}`}
                    onClick={() => void download(file)}
                />
            </Tooltip>
            <Tooltip title={translate(file.status === "deletionFailed" ? "storage.retryDeletion" : "storage.deleteFile")}>
                <Button type="text" danger disabled={file.status === "pendingDeletion"} icon={<Trash2 className="size-4" aria-hidden />} aria-label={`${translate("storage.deleteFile")} ${file.fileName}`} onClick={() => setDeletingFile(file)} />
            </Tooltip>
        </div>
    );
    const fileName = (file: StorageFile) => {
        const Icon = fileIcons[file.category];
        return (
            <div className="flex min-w-0 items-center gap-2">
                <Icon className="size-5 shrink-0 text-[var(--studio-muted)]" aria-hidden />
                <span className="min-w-0 truncate text-sm text-[var(--studio-ink)]" title={file.fileName}>
                    {file.fileName}
                </span>
            </div>
        );
    };
    const storedTime = (file: StorageFile) => new Date(file.storedAt).toLocaleString(currentLanguageTag(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

    return (
        <section className="space-y-4" aria-label={translate("storage.cloudFiles")}>
            <div className="flex flex-wrap gap-3">
                <Input
                    className="min-w-0! sm:max-w-sm"
                    prefix={<Search className="size-4 text-[var(--studio-muted)]" aria-hidden />}
                    allowClear
                    maxLength={200}
                    aria-label={translate("storage.searchFiles")}
                    placeholder={translate("storage.searchFiles")}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                />
                <Select
                    className="min-w-28"
                    aria-label={translate("storage.fileType")}
                    value={query.category}
                    options={[{ value: "", label: translate("storage.allFiles") }, ...storageFileCategories.map((category) => ({ value: category, label: translate(`storage.fileCategory_${category}`) }))]}
                    onChange={(category) => setQuery((current) => ({ ...current, category, page: 1 }))}
                />
                <Select
                    className="min-w-36"
                    aria-label={translate("storage.sortFiles")}
                    value={query.sort}
                    options={["newest", "oldest", "largest", "smallest"].map((sort) => ({ value: sort, label: translate(`storage.fileSort_${sort}`) }))}
                    onChange={(sort: StorageFileQuery["sort"]) => setQuery((current) => ({ ...current, sort, page: 1 }))}
                />
                <Tooltip title={translate("storage.refreshFiles")}>
                    <Button className="ml-auto" icon={<RefreshCw className="size-4" aria-hidden />} aria-label={translate("storage.refreshFiles")} loading={files.isFetching} onClick={() => void files.refetch()} />
                </Tooltip>
            </div>
            {files.isError ? (
                <Alert
                    type="error"
                    showIcon
                    title={translate("storage.filesLoadFailed")}
                    action={
                        <Button size="small" onClick={() => void files.refetch()}>
                            {translate("storage.retry")}
                        </Button>
                    }
                />
            ) : null}
            {files.isPending ? (
                <Skeleton active paragraph={{ rows: 6 }} />
            ) : files.data?.items.length ? (
                <>
                    {activeSelectedFiles.length ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-3 py-2">
                            <span className="text-xs tabular-nums text-[var(--studio-text)]">
                                {translate("storage.selectedFilesCount", { value0: activeSelectedFiles.length })} · {formatStorageFileBytes(selectedTotalBytes)}
                            </span>
                            <div className="flex items-center gap-2">
                                <Button type="text" size="small" onClick={() => setSelectedRowKeys([])}>
                                    {translate("storage.clearSelection")}
                                </Button>
                                <Button
                                    danger
                                    size="small"
                                    icon={<Trash2 className="size-3.5" aria-hidden />}
                                    onClick={() => setBatchDeleteOpen(true)}
                                >
                                    {translate("storage.batchDelete")}
                                </Button>
                            </div>
                        </div>
                    ) : null}
                    <div className="hidden md:block">
                        <Table<StorageFile>
                            rowKey="objectId"
                            dataSource={files.data.items}
                            pagination={false}
                            size="middle"
                            scroll={{ x: 900 }}
                            rowSelection={{
                                selectedRowKeys: activeSelectedKeys,
                                onChange: (keys) => setSelectedRowKeys(keys.map(String)),
                                getCheckboxProps: (file) => ({
                                    disabled: file.status === "pendingDeletion",
                                    "aria-label": `${translate("storage.selectFile")} ${file.fileName}`,
                                }),
                            }}
                            columns={[
                                { title: translate("storage.fileName"), key: "name", width: 260, render: (_, file) => fileName(file) },
                                { title: translate("storage.fileType"), dataIndex: "category", width: 80, render: (category: StorageFile["category"]) => translate(`storage.fileCategory_${category}`) },
                                { title: translate("storage.fileSize"), dataIndex: "fileBytes", width: 100, render: (bytes: string) => <span className="tabular-nums">{formatStorageFileBytes(bytes)}</span> },
                                { title: translate("storage.fileSource"), dataIndex: "sourceType", width: 110, render: (source: StorageFile["sourceType"]) => translate(`storage.fileSourceType_${source}`) },
                                { title: translate("storage.storedAt"), key: "time", width: 160, render: (_, file) => <span className="text-xs text-[var(--studio-muted)]">{storedTime(file)}</span> },
                                { title: translate("storage.fileState"), key: "status", width: 120, render: (_, file) => status(file) },
                                { title: translate("storage.capacityActions"), key: "actions", width: 120, render: (_, file) => actions(file) },
                            ]}
                        />
                    </div>
                    <div className="md:hidden">
                        {selectableFiles.length ? (
                            <div className="border-b border-[var(--studio-line)] pb-2">
                                <Checkbox
                                    checked={allSelectableChecked}
                                    indeterminate={someSelectableChecked}
                                    onChange={(event) => toggleSelectAll(event.target.checked)}
                                >
                                    <span className="text-xs text-[var(--studio-text)]">{translate("storage.selectAllOnPage")}</span>
                                </Checkbox>
                            </div>
                        ) : null}
                        <ul className="divide-y divide-[var(--studio-line)]">
                            {files.data.items.map((file) => (
                                <li key={file.objectId} className="space-y-3 py-4">
                                    <div className="flex min-w-0 items-center gap-2.5">
                                        <Checkbox
                                            checked={activeSelectedKeys.includes(file.objectId)}
                                            disabled={file.status === "pendingDeletion"}
                                            aria-label={`${translate("storage.selectFile")} ${file.fileName}`}
                                            onChange={(event) => toggleFileSelected(file.objectId, event.target.checked)}
                                        />
                                        <div className="min-w-0 flex-1">{fileName(file)}</div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 pl-6 text-xs text-[var(--studio-muted)]">
                                        <span className="tabular-nums">{formatStorageFileBytes(file.fileBytes)}</span>
                                        <span>{translate(`storage.fileCategory_${file.category}`)}</span>
                                        <span>{translate(`storage.fileSourceType_${file.sourceType}`)}</span>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                                        <div className="space-y-1">
                                            <p className="text-xs text-[var(--studio-muted)]">{storedTime(file)}</p>
                                            {status(file)}
                                        </div>
                                        {actions(file)}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </div>
                </>
            ) : files.data ? (
                <Empty className="py-12" image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate(query.keyword || query.category ? "storage.noMatchingFiles" : "storage.noCloudFiles")} />
            ) : null}
            {files.data?.total ? (
                <Pagination
                    className="justify-center!"
                    responsive
                    current={query.page}
                    pageSize={query.pageSize}
                    total={files.data.total}
                    showSizeChanger
                    pageSizeOptions={[20, 50, 100]}
                    onChange={(page, pageSize) => setQuery((current) => ({ ...current, page, pageSize }))}
                />
            ) : null}
            <p className="text-xs text-[var(--studio-muted)]">{translate("storage.deletionReleaseNotice")}</p>
            <Modal open={!!previewFile} title={previewFile?.fileName} footer={null} width={820} style={{ maxWidth: "calc(100vw - 32px)" }} onCancel={() => setPreviewFile(null)} destroyOnHidden>
                {access.isFetching ? (
                    <Skeleton active paragraph={{ rows: 4 }} />
                ) : access.isError || previewFailed ? (
                    <Alert type="error" showIcon title={translate("storage.fileAccessFailed")} action={<Button onClick={retryPreview}>{translate("storage.retry")}</Button>} />
                ) : access.data && previewFile ? (
                    <div className="space-y-4 pt-2">
                        {previewFile.category === "image" ? (
                            <img src={access.data.url} alt={previewFile.fileName} className="max-h-[60vh] w-full rounded-lg object-contain" referrerPolicy="no-referrer" onError={() => setPreviewFailed(true)} />
                        ) : previewFile.category === "video" ? (
                            <video key={access.data.url} src={access.data.url} controls playsInline preload="none" className="max-h-[60vh] w-full rounded-lg" onError={() => setPreviewFailed(true)} />
                        ) : (
                            <audio key={access.data.url} src={access.data.url} controls preload="metadata" className="w-full" onError={() => setPreviewFailed(true)} />
                        )}
                        <Button icon={<Download className="size-4" aria-hidden />} loading={downloadingId === previewFile.objectId} onClick={() => void download(previewFile)}>
                            {translate("storage.downloadFile")}
                        </Button>
                    </div>
                ) : null}
            </Modal>
            <Modal
                title={translate("storage.deleteFile")}
                open={!!deletingFile}
                onCancel={() => !deleting && setDeletingFile(null)}
                onOk={() => void confirmDelete()}
                okText={translate("storage.confirmDeleteFile")}
                cancelText={translate("storage.cancelCapacityPurchase")}
                okButtonProps={{ danger: true }}
                confirmLoading={deleting}
                closable={!deleting}
                mask={{ closable: !deleting }}
            >
                <p className="break-all py-2 text-sm">{translate("storage.deleteFileConfirmation", { value0: deletingFile?.fileName ?? "" })}</p>
                <Alert type="warning" showIcon title={translate("storage.fileReferenceWarning")} />
            </Modal>
            <Modal
                title={translate("storage.batchDeleteFilesTitle")}
                open={batchDeleteOpen}
                onCancel={() => !batchDeleting && setBatchDeleteOpen(false)}
                onOk={() => void confirmBatchDelete()}
                okText={translate("storage.confirmBatchDeleteFiles")}
                cancelText={translate("storage.cancelCapacityPurchase")}
                okButtonProps={{ danger: true }}
                confirmLoading={batchDeleting}
                closable={!batchDeleting}
                mask={{ closable: !batchDeleting }}
            >
                <p className="py-2 text-sm">
                    {translate("storage.batchDeleteFilesConfirmation", {
                        value0: activeSelectedFiles.length,
                        value1: formatStorageFileBytes(selectedTotalBytes),
                    })}
                </p>
                <Alert type="warning" showIcon title={translate("storage.fileReferenceWarning")} />
            </Modal>
            <Modal
                title={translate(
                    batchResult && batchResult.pendingDeletionCount + batchResult.deletedCount === 0
                        ? "storage.batchDeleteResultAllFailedTitle"
                        : "storage.batchDeleteResultTitle",
                )}
                open={!!batchResult}
                onCancel={() => setBatchResult(null)}
                footer={[
                    <Button key="close" type="primary" onClick={() => setBatchResult(null)}>
                        {translate("storage.batchDeleteResultClose")}
                    </Button>,
                ]}
            >
                {batchResult ? (
                    <div className="space-y-3 py-1">
                        <Alert
                            type={batchResult.pendingDeletionCount + batchResult.deletedCount === 0 ? "error" : "warning"}
                            showIcon
                            title={translate("storage.batchDeleteResultSummary", {
                                value0: batchResult.pendingDeletionCount,
                                value1: batchResult.deletedCount,
                                value2: batchResult.failedCount,
                            })}
                        />
                        <ul className="max-h-64 space-y-2 overflow-y-auto pr-1 text-xs">
                            {batchResult.results
                                .filter((item) => item.status === "failed")
                                .map((item) => (
                                    <li key={item.objectId} className="rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] p-2.5">
                                        <p className="break-all font-medium text-[var(--studio-ink)]">{item.fileName || translate("storage.unknownFileName")}</p>
                                        <p className="mt-1 text-[var(--studio-muted)]">{item.reason || translate("storage.fileDeleteFailed")}</p>
                                    </li>
                                ))}
                        </ul>
                    </div>
                ) : null}
            </Modal>
        </section>
    );
}
