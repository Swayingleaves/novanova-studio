"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "@/features/locale/use-translation";
import { Button, Empty, Input, Modal, Pagination, Segmented, Skeleton, Table, Tag, DatePicker, type TableProps } from "antd";
import { AudioLines, Captions, Copy, Download, Image as ImageIcon, Play, Search, Video } from "lucide-react";

import { getAiTaskInfo } from "@/services/api/server-ai-task";
import { formatTrackTypeLabel } from "@/features/generation/lib/evolink-seed-audio";
import { listAdminTaskRecords, listTaskRecords, type ServerAdminTaskRecord, type ServerTaskRecord } from "@/services/api/server-credits";
import { RequeryFailedTaskButton } from "@/features/ai-task/requery-failed-task-button";
import { ImageListThumbnail } from "@/features/generation/components/image-list-thumbnail";
import { VideoListCover } from "@/features/generation/components/video-list-cover";
import { useCopyText } from "@/shared/hooks/use-copy-text";

import { AdminUserLabel } from "@/app/(user)/admin/system/components/admin-user-label";
import { formatCreditTime, generationSourceLabel, generationTypeLabel } from "../credit-page-utils";
import { formatConsumedCredits, formatTaskElapsedTime, TASK_RECORD_PAGE_SIZE, taskRecordStatusLabel, taskRecordStatusTone, taskRecordUserLabel } from "../task-record-utils";

type TaskTypeFilter = "all" | "image" | "video" | "audio";
type MediaPreview = { taskId: string; index: number; taskType: "image" | "video" | "audio"; url: string; source?: "result" | "reference" };
type TaskRecordView = ServerTaskRecord & Partial<Pick<ServerAdminTaskRecord, "userId" | "username" | "nickname" | "email" | "channelName" | "referenceImageUrls" | "referenceVideoUrls" | "referenceAudioUrls" | "generationSource">>;

/**
 * 渲染积分页下方的图片与视频生成任务记录。
 *
 * @param props 管理员模式开启时查询全站记录并显示用户列
 * @return 任务记录面板
 */
export function TaskRecordPanel({ admin = false }: { admin?: boolean } = {}) {
    const translate = useTranslation();
    const [dateRange, setDateRange] = useState<[Dayjs, Dayjs]>(() => [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")]);
    const [taskType, setTaskType] = useState<TaskTypeFilter>("all");
    const [keyword, setKeyword] = useState("");
    const [keywordDraft, setKeywordDraft] = useState("");
    const [page, setPage] = useState(1);
    const [detailId, setDetailId] = useState<string | null>(null);
    const [detailSnapshot, setDetailSnapshot] = useState<TaskRecordView | null>(null);
    const [preview, setPreview] = useState<MediaPreview | null>(null);
    const refreshedTaskIds = useRef(new Set<string>());

    const filters = useMemo(() => ({
        startDate: dateRange[0].format("YYYY-MM-DD"),
        endDate: dateRange[1].format("YYYY-MM-DD"),
        taskType: taskType === "all" ? undefined : taskType,
        keyword: keyword || undefined,
    }), [dateRange, taskType, keyword]);

    const recordsQuery = useQuery({
        queryKey: [admin ? "admin-task-records" : "task-records", filters.startDate, filters.endDate, filters.taskType, filters.keyword, page],
        queryFn: () => admin
            ? listAdminTaskRecords({ ...filters, page, pageSize: TASK_RECORD_PAGE_SIZE })
            : listTaskRecords({ ...filters, page, pageSize: TASK_RECORD_PAGE_SIZE }),
    });

    const records: TaskRecordView[] = recordsQuery.data?.records || [];
    const freshDetail = records.find((record) => record.taskId === detailId) ?? null;
    const detail = freshDetail ?? (detailSnapshot?.taskId === detailId ? detailSnapshot : null);
    const previewUrl = preview
        ? preview.source === "reference"
            ? preview.url
            : records.find((record) => record.taskId === preview.taskId)?.resultUrls[preview.index] || preview.url
        : undefined;
    useEffect(() => {
        refreshedTaskIds.current.clear();
    }, [filters.startDate, filters.endDate, filters.taskType, filters.keyword, page]);
    /** 结果地址失效后重新拉取当前页。同一条任务只自动续签一次，避免对象不存在时反复请求。 */
    const refreshExpiredResult = useCallback((taskId: string) => {
        if (refreshedTaskIds.current.has(taskId)) return;
        refreshedTaskIds.current.add(taskId);
        void recordsQuery.refetch();
    }, [recordsQuery]);
    /** 查询按钮与搜索框回车共用：关键词变化时更新筛选条件，否则只刷新当前结果。 */
    const queryRecords = () => {
        const nextKeyword = keywordDraft.trim();
        if (nextKeyword !== keyword) {
            setKeyword(nextKeyword);
            setPage(1);
            return;
        }
        refreshedTaskIds.current.clear();
        void recordsQuery.refetch();
    };
    const openDetail = useCallback((record: TaskRecordView) => {
        setDetailId(record.taskId);
        setDetailSnapshot(record);
    }, []);
    useEffect(() => {
        if (freshDetail) setDetailSnapshot(freshDetail);
    }, [freshDetail]);
    const searchPlaceholder = admin ? translate("credits.searchTaskIdPromptOrModel") : translate("credits.searchPromptOrModel");
    const columns = useMemo<TableProps<TaskRecordView>["columns"]>(() => [
        ...(admin ? [{
            title: translate("credits.taskId"),
            dataIndex: "taskId",
            width: 180,
            render: (taskId: string) => <TaskIdCell taskId={taskId} />,
        }] : []),
        ...(admin ? [{
            title: translate("administration.user"),
            dataIndex: "username",
            width: 200,
            render: (_: string | null | undefined, record: TaskRecordView) => (
                <div className="min-w-0">
                    <span className="block truncate text-[var(--studio-text)]" title={taskRecordUserLabel(record)}>
                        <AdminUserLabel name={taskRecordUserLabel(record)} />
                    </span>
                    {record.email ? <span className="mt-0.5 block truncate text-xs text-[var(--studio-muted)]" title={record.email}>{record.email}</span> : null}
                </div>
            ),
        }] : []),
        {
            title: translate("credits.time"),
            dataIndex: "createdAt",
            width: 168,
            render: (createdAt: string) => <span className="tabular-nums text-[var(--studio-muted)]">{formatCreditTime(createdAt)}</span>,
        },
        ...(admin ? [{
            title: translate("credits.elapsed"),
            key: "elapsed",
            width: 100,
            render: (_: unknown, record: TaskRecordView) => <span className="tabular-nums text-[var(--studio-muted)]">{formatTaskElapsedTime(record.createdAt, record.completedAt)}</span>,
        }] : []),
        {
            title: translate("credits.taskType"),
            dataIndex: "taskType",
            width: 120,
            render: (taskTypeValue: ServerTaskRecord["taskType"]) => {
                const Icon = taskTypeValue === "video" ? Video : taskTypeValue === "audio" ? AudioLines : ImageIcon;
                return <span className="inline-flex items-center gap-2 text-[var(--studio-text)]"><Icon className="size-4 text-[var(--studio-primary)]" />{generationTypeLabel(taskTypeValue)}</span>;
            },
        },
        {
            title: translate("credits.model"),
            dataIndex: "model",
            width: 200,
            ellipsis: true,
            render: (model: string, record: TaskRecordView) => (
                <div className="min-w-0">
                    <span className="block truncate text-[var(--studio-text)]" title={model || undefined}>{model || "—"}</span>
                    {admin && record.channelName ? (
                        <span className="mt-0.5 block truncate text-xs text-[var(--studio-muted)]" title={record.channelName}>
                            {record.channelName}
                        </span>
                    ) : null}
                </div>
            ),
        },
        {
            title: translate("credits.consumedCredits"),
            dataIndex: "consumedCredits",
            width: 108,
            align: "right",
            render: (consumedCredits: ServerTaskRecord["consumedCredits"]) => <span className="font-medium tabular-nums text-[var(--studio-ink)]">{formatConsumedCredits(consumedCredits)}</span>,
        },
        {
            title: translate("credits.taskStatus"),
            dataIndex: "status",
            width: 108,
            render: (status: ServerTaskRecord["status"]) => <Tag color={taskRecordStatusTone(status)}>{taskRecordStatusLabel(status)}</Tag>,
        },
        {
            title: translate("credits.details"),
            dataIndex: "resultUrls",
            width: 200,
            render: (_, record) => (
                <div className="flex items-center gap-3">
                    <TaskRecordThumbnails record={record} onPreview={setPreview} onExpired={refreshExpiredResult} />
                    <Button size="small" onClick={() => openDetail(record)}>{translate("credits.details")}</Button>
                </div>
            ),
        },
    ], [admin, openDetail, refreshExpiredResult, translate, translate.locale]);

    return (
        <div>
            <div className="flex flex-wrap items-center gap-3">
                <DatePicker.RangePicker
                    value={dateRange}
                    allowClear={false}
                    disabledDate={(date) => date.isAfter(dayjs(), "day")}
                    onChange={(nextDateRange) => {
                        if (!nextDateRange?.[0] || !nextDateRange[1]) return;
                        setDateRange([nextDateRange[0], nextDateRange[1]]);
                        setPage(1);
                    }}
                />
                <Segmented
                    value={taskType}
                    options={[
                        { label: translate("credits.all"), value: "all" },
                        { label: translate("credits.generateImage"), value: "image" },
                        { label: translate("credits.generateVideo"), value: "video" },
                        { label: translate("credits.generateAudio"), value: "audio" },
                    ]}
                    onChange={(value) => {
                        setTaskType(value as TaskTypeFilter);
                        setPage(1);
                    }}
                />
                <div className="flex w-full items-center gap-3 sm:w-auto">
                    <Input
                        allowClear
                        className="w-full sm:w-64"
                        value={keywordDraft}
                        placeholder={searchPlaceholder}
                        prefix={<Search className="size-3.5 text-[var(--studio-faint)]" />}
                        aria-label={searchPlaceholder}
                        onChange={(event) => setKeywordDraft(event.target.value)}
                        onPressEnter={(event) => {
                            if (!event.nativeEvent.isComposing) queryRecords();
                        }}
                    />
                    <Button icon={<Search className="size-4" />} loading={recordsQuery.isFetching} onClick={queryRecords}>
                        {translate("credits.query")}
                    </Button>
                </div>
                <span className="ml-auto text-sm tabular-nums text-[var(--studio-muted)]">{recordsQuery.data?.total || 0} {translate("credits.records")}</span>
            </div>

            <div className="mt-4 hidden md:block">
                <Table<TaskRecordView>
                    rowKey="taskId"
                    columns={columns}
                    dataSource={records}
                    loading={recordsQuery.isLoading}
                    pagination={false}
                    scroll={{ x: admin ? 1_364 : 884 }}
                    locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("credits.noTaskRecordsInThisPeriod")} /> }}
                />
            </div>
            <div className="mt-4 md:hidden">
                {recordsQuery.isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : null}
                {!recordsQuery.isLoading && !records.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate("credits.noTaskRecordsInThisPeriod")} /> : null}
                {records.map((record) => (
                    <article key={record.taskId} className="flex gap-3 border-b border-[var(--studio-line)] py-4">
                        <div className="shrink-0"><TaskRecordThumbnails record={record} onPreview={setPreview} onExpired={refreshExpiredResult} compact /></div>
                        <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                                <span className="text-sm font-medium text-[var(--studio-ink)]">{generationTypeLabel(record.taskType)}</span>
                                <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--studio-ink)]">{formatConsumedCredits(record.consumedCredits)}</span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-xs text-[var(--studio-muted)]">
                                <Tag color={taskRecordStatusTone(record.status)} className="mr-0">{taskRecordStatusLabel(record.status)}</Tag>
                                <span className="tabular-nums">{formatCreditTime(record.createdAt)}</span>
                                {admin ? <span className="tabular-nums">{formatTaskElapsedTime(record.createdAt, record.completedAt)}</span> : null}
                            </div>
                            {admin ? (
                                <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--studio-muted)]">
                                    <span className="shrink-0">{translate("credits.taskId")} ·</span>
                                    <TaskIdCell taskId={record.taskId} />
                                </div>
                            ) : null}
                            {admin ? <p className="mt-1 truncate text-xs text-[var(--studio-muted)]">{translate("administration.user")} · {taskRecordUserLabel(record)}{record.email ? ` · ${record.email}` : ""}</p> : null}
                            <p className="mt-1 truncate text-xs text-[var(--studio-muted)]" title={record.model}>{record.model || "—"}</p>
                            <p className="mt-1 line-clamp-2 text-xs text-[var(--studio-muted)]">{record.prompt || translate("credits.noPrompt")}</p>
                            <div className="mt-2">
                                <Button size="small" onClick={() => openDetail(record)}>{translate("credits.details")}</Button>
                            </div>
                        </div>
                    </article>
                ))}
            </div>

            {recordsQuery.data && recordsQuery.data.total > TASK_RECORD_PAGE_SIZE ? (
                <div className="mt-5 flex justify-end">
                    <Pagination current={page} pageSize={TASK_RECORD_PAGE_SIZE} total={recordsQuery.data.total} showSizeChanger={false} onChange={setPage} />
                </div>
            ) : null}

            <TaskRecordDetail record={detail} admin={admin} onClose={() => setDetailId(null)} onPreview={setPreview} onExpired={refreshExpiredResult} onRequeried={() => void recordsQuery.refetch()} />
            <MediaPreviewDialog preview={preview} url={previewUrl} onClose={() => setPreview(null)} onExpired={refreshExpiredResult} />
        </div>
    );
}

/**
 * 渲染可复制的任务 ID。
 *
 * @param props 任务 ID 与是否允许换行展示
 * @return 任务 ID 文本与复制按钮
 */
function TaskIdCell({ taskId, wrap = false }: { taskId: string; wrap?: boolean }) {
    const translate = useTranslation();
    const copyText = useCopyText();
    return (
        <div className="flex min-w-0 items-center gap-1">
            <span className={`font-mono text-xs text-[var(--studio-text)] ${wrap ? "break-all" : "truncate"}`} title={taskId}>{taskId}</span>
            <Button
                type="text"
                size="small"
                className="shrink-0 text-[var(--studio-muted)]!"
                aria-label={translate("credits.taskId")}
                icon={<Copy className="size-3.5" />}
                onClick={(event) => {
                    event.stopPropagation();
                    copyText(taskId);
                }}
            />
        </div>
    );
}

/**
 * 渲染任务结果缩略图，视频显示首帧并提示可播放。
 *
 * @param props 任务记录、预览回调与紧凑模式
 * @return 缩略图列表
 */
function TaskRecordThumbnails({ record, onPreview, onExpired, compact }: { record: ServerTaskRecord; onPreview: (preview: MediaPreview) => void; onExpired: (taskId: string) => void; compact?: boolean }) {
    const translate = useTranslation();
    if (!record.resultUrls.length) {
        const generating = record.status === "pending" || record.status === "running";
        return (
            <span className="text-xs text-[var(--studio-muted)]">
                {generating ? translate("credits.generatingResult") : translate("credits.failedWithoutResult")}
            </span>
        );
    }
    const visibleUrls = record.resultUrls.slice(0, compact ? 1 : 2);
    return (
        <div className="flex flex-wrap items-center gap-2">
            {visibleUrls.map((url, index) => {
                const thumbnailUrl = record.thumbnailUrls?.[index]?.trim();
                const storageKey = record.storageKeys?.[index]?.trim();
                return (
                    <button
                        key={url}
                        type="button"
                        className="relative size-14 shrink-0 overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-media)]"
                        onClick={(event) => {
                            event.stopPropagation();
                            onPreview({ taskId: record.taskId, index, taskType: record.taskType, url });
                        }}
                    >
                        {record.taskType === "video" ? (
                            <>
                                {thumbnailUrl ? (
                                    <VideoListCover storageKey={storageKey} url={thumbnailUrl} className="size-full object-cover" />
                                ) : (
                                    <video src={`${url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover" onError={() => onExpired(record.taskId)} />
                                )}
                                <span className="absolute inset-0 grid place-items-center bg-black/25"><Play className="size-4 fill-white text-white" /></span>
                            </>
                        ) : record.taskType === "audio" ? (
                            <span className="grid size-full place-items-center text-[var(--studio-primary)]">
                                <AudioLines className="size-5" />
                            </span>
                        ) : thumbnailUrl ? (
                            <ImageListThumbnail storageKey={storageKey} url={thumbnailUrl} className="size-full object-cover" />
                        ) : (
                            <img src={url} alt="" loading="lazy" className="size-full object-cover" onError={() => onExpired(record.taskId)} />
                        )}
                    </button>
                );
            })}
            {record.resultUrls.length > visibleUrls.length ? (
                <span className="text-xs tabular-nums text-[var(--studio-muted)]">+{record.resultUrls.length - visibleUrls.length}</span>
            ) : null}
        </div>
    );
}

/**
 * 渲染任务详情弹窗，展示参数、提示词与生成结果。
 *
 * @param props 任务记录、关闭回调与媒体预览回调
 * @return 任务详情弹窗
 */
function TaskRecordDetail({ record, admin = false, onClose, onPreview, onExpired, onRequeried }: { record: TaskRecordView | null; admin?: boolean; onClose: () => void; onPreview: (preview: MediaPreview) => void; onExpired: (taskId: string) => void; onRequeried?: () => void }) {
    const translate = useTranslation();
    const details = record ? [
        ...(admin ? [{ label: translate("credits.taskId"), value: <TaskIdCell taskId={record.taskId} wrap /> }] : []),
        { label: translate("credits.model"), value: record.model || "—" },
        ...(admin ? [{ label: translate("credits.channel"), value: record.channelName || "—" }] : []),
        { label: translate("credits.taskType"), value: generationTypeLabel(record.taskType) },
        ...(admin ? [{ label: translate("credits.triggerSource"), value: generationSourceLabel(record.generationSource ?? null) }] : []),
        { label: translate("credits.resolution"), value: record.resolution || "—" },
        { label: translate("credits.aspectRatio"), value: record.size || "—" },
        { label: translate("credits.durationSeconds"), value: record.seconds ? `${record.seconds}s` : "—" },
        { label: translate("credits.consumedCredits"), value: formatConsumedCredits(record.consumedCredits) },
        { label: translate("credits.taskStatus"), value: taskRecordStatusLabel(record.status) },
        { label: translate("credits.time"), value: formatCreditTime(record.createdAt) },
    ] : [];
    const referenceImageUrls = record?.referenceImageUrls || [];
    const referenceVideoUrls = record?.referenceVideoUrls || [];
    const referenceAudioUrls = record?.referenceAudioUrls || [];
    const hasReferences = referenceImageUrls.length > 0 || referenceVideoUrls.length > 0 || referenceAudioUrls.length > 0;

    return (
        <Modal
            open={Boolean(record)}
            onCancel={onClose}
            footer={null}
            width={880}
            centered
            destroyOnHidden
            mask={{ closable: true }}
            title={translate("credits.taskDetail")}
            styles={{ body: { maxHeight: "76vh", overflowY: "auto" } }}
        >
            {record ? (
                <div className="flex flex-col gap-5">
                    <TaskRecordResult record={record} onPreview={onPreview} onExpired={onExpired} />
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                        {details.map((item) => (
                            <div key={item.label} className="min-w-0">
                                <dt className="text-xs text-[var(--studio-muted)]">{item.label}</dt>
                                <dd className="mt-1 break-words text-sm text-[var(--studio-ink)]">{item.value}</dd>
                            </div>
                        ))}
                    </dl>
                    {record.errorMessage ? (
                        <div>
                            <p className="text-xs text-[var(--studio-muted)]">{translate("credits.failureReason")}</p>
                            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--studio-danger)]">{record.errorMessage}</p>
                            {admin || record.status !== "failed" ? null : <div className="mt-3"><RequeryFailedTaskButton taskId={record.taskId} onRestarted={() => onRequeried?.()} /></div>}
                        </div>
                    ) : null}
                    <div>
                        <p className="text-xs text-[var(--studio-muted)]">{translate("credits.prompt")}</p>
                        <p className="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-[var(--studio-surface-raised)] p-3 text-sm leading-6 text-[var(--studio-text)]">
                            {record.prompt || translate("credits.noPrompt")}
                        </p>
                    </div>
                    {hasReferences ? (
                        <div className="space-y-3">
                            <p className="text-xs text-[var(--studio-muted)]">{translate("credits.referenceMaterials")}</p>
                            {referenceImageUrls.length ? (
                                <div>
                                    <p className="mb-1.5 text-xs text-[var(--studio-muted)]">
                                        {translate("credits.referenceImages")} ({referenceImageUrls.length})
                                    </p>
                                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                                        {referenceImageUrls.map((url, index) => (
                                            <button
                                                key={`${url}-${index}`}
                                                type="button"
                                                className="overflow-hidden rounded-md border border-[var(--studio-line)] bg-[var(--studio-media)]"
                                                onClick={() => onPreview({ taskId: record.taskId, index, taskType: "image", url, source: "reference" })}
                                            >
                                                <img src={url} alt="" loading="lazy" className="aspect-square w-full object-cover" onError={() => onExpired(record.taskId)} />
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                            {referenceVideoUrls.length ? (
                                <div>
                                    <p className="mb-1.5 text-xs text-[var(--studio-muted)]">
                                        {translate("credits.referenceVideos")} ({referenceVideoUrls.length})
                                    </p>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        {referenceVideoUrls.map((url, index) => (
                                            <video
                                                key={`${url}-${index}`}
                                                src={url}
                                                controls
                                                playsInline
                                                preload="metadata"
                                                className="max-h-48 w-full rounded-md border border-[var(--studio-line)] bg-black"
                                                onError={() => onExpired(record.taskId)}
                                            />
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                            {referenceAudioUrls.length ? (
                                <div>
                                    <p className="mb-1.5 text-xs text-[var(--studio-muted)]">
                                        {translate("credits.referenceAudios")} ({referenceAudioUrls.length})
                                    </p>
                                    <div className="space-y-2">
                                        {referenceAudioUrls.map((url, index) => (
                                            <audio
                                                key={`${url}-${index}`}
                                                src={url}
                                                controls
                                                preload="metadata"
                                                className="w-full"
                                                onError={() => onExpired(record.taskId)}
                                            />
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </Modal>
    );
}

/**
 * 渲染任务详情中的生成结果。
 *
 * @param props 任务记录与媒体预览回调
 * @return 图片网格、视频播放器或空状态
 */
function TaskRecordResult({ record, onPreview, onExpired }: { record: ServerTaskRecord; onPreview: (preview: MediaPreview) => void; onExpired: (taskId: string) => void }) {
    const translate = useTranslation();
    if (!record.resultUrls.length) {
        const generating = record.status === "pending" || record.status === "running";
        return (
            <div className="grid place-items-center rounded-lg border border-dashed border-[var(--studio-line)] px-4 py-10 text-sm text-[var(--studio-muted)]">
                {generating ? translate("credits.generatingResult") : translate("credits.failedWithoutResult")}
            </div>
        );
    }
    if (record.taskType === "video") {
        return <video key={record.resultUrls[0]} src={record.resultUrls[0]} controls playsInline className="mx-auto max-h-[420px] w-full rounded-lg bg-black" onError={() => onExpired(record.taskId)} />;
    }
    if (record.taskType === "audio") {
        return <AudioTaskResultView record={record} onExpired={onExpired} />;
    }
    return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {record.resultUrls.map((url, index) => (
                <button
                    key={url}
                    type="button"
                    className="overflow-hidden rounded-lg border border-[var(--studio-line)] bg-[var(--studio-media)]"
                    onClick={() => onPreview({ taskId: record.taskId, index, taskType: "image", url })}
                >
                    <img src={url} alt="" loading="lazy" className="aspect-square w-full object-cover" onError={() => onExpired(record.taskId)} />
                </button>
            ))}
        </div>
    );
}

type AudioDetailSubtitle = { format?: string; url?: string };
type AudioDetailItem = {
    url?: string;
    mimeType?: string;
    trackType?: string;
    description?: string;
    video?: { url?: string };
    subtitles?: AudioDetailSubtitle[];
    sourceSubtitles?: AudioDetailSubtitle[];
};

function isPcmAudioUrl(url: string, mimeType?: string): boolean {
    return Boolean(mimeType?.toLowerCase().includes("pcm")) || /\.pcm(?:[?#]|$)/i.test(url);
}

/** 音频任务详情结果视图：支持多轨标签、PCM 降级下载、伴生视频播放及 SRT/JSONL 字幕下载。 */
function AudioTaskResultView({ record, onExpired }: { record: TaskRecordView; onExpired: (taskId: string) => void }) {
    const [detailItems, setDetailItems] = useState<AudioDetailItem[] | null>(null);

    useEffect(() => {
        let cancelled = false;
        setDetailItems(null);
        void getAiTaskInfo(record.taskId)
            .then((task) => {
                if (cancelled) return;
                const data = task.resultData && typeof task.resultData === "object" ? (task.resultData as Record<string, unknown>) : null;
                if (!data) return;
                const rawItems = Array.isArray(data.items) ? (data.items as AudioDetailItem[]) : data.item && typeof data.item === "object" ? [data.item as AudioDetailItem] : [];
                const valid = rawItems.filter((entry) => entry && typeof entry.url === "string" && entry.url);
                if (valid.length > 0) setDetailItems(valid);
            })
            .catch(() => {
                // 静默回退至列表提供的 resultUrls
            });
        return () => {
            cancelled = true;
        };
    }, [record.taskId]);

    const items: AudioDetailItem[] =
        detailItems && detailItems.length > 0
            ? detailItems
            : record.resultUrls.map((url) => ({ url }));

    return (
        <div className="space-y-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] p-4">
            {items.map((item, idx) => {
                const url = item.url || "";
                const isPcm = isPcmAudioUrl(url, item.mimeType);
                const label = item.trackType ? formatTrackTypeLabel(item.trackType, idx) : items.length > 1 ? `音轨 ${idx + 1}` : "";
                const targetSubs = (item.subtitles || []).filter((s) => s.url);
                const sourceSubs = (item.sourceSubtitles || []).filter((s) => s.url);
                return (
                    <div key={`${url}-${idx}`} className="space-y-2 rounded-md border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3">
                        {label || item.description ? (
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                {label ? <span className="rounded bg-[var(--studio-surface-raised)] px-2 py-0.5 font-medium text-[var(--studio-ink)]">{label}</span> : null}
                                {item.description ? <span className="text-[var(--studio-muted)]">{item.description}</span> : null}
                            </div>
                        ) : null}
                        {isPcm ? (
                            <div className="flex items-center justify-between gap-2 text-xs text-[var(--studio-muted)]">
                                <span>原始 PCM 格式不支持浏览器直接播放</span>
                                <a
                                    href={url}
                                    download={`audio-track-${idx + 1}.pcm`}
                                    className="inline-flex items-center gap-1 rounded-md border border-[var(--studio-line-strong)] bg-[var(--studio-surface-raised)] px-2.5 py-1 text-xs! text-[var(--studio-ink)]! hover:bg-[var(--studio-surface-hover)]"
                                >
                                    <Download className="size-3.5" />
                                    下载 PCM
                                </a>
                            </div>
                        ) : (
                            <audio src={url} controls preload="metadata" className="w-full" onError={() => onExpired(record.taskId)} />
                        )}
                        {targetSubs.length > 0 || sourceSubs.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <Captions className="size-3.5 text-[var(--studio-muted)]" />
                                {targetSubs.map((sub, sIdx) => (
                                    <a
                                        key={`t-${sIdx}`}
                                        href={sub.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        download
                                        className="inline-flex items-center gap-1 rounded border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-2 py-0.5 text-[11px] text-[var(--studio-text)] hover:bg-[var(--studio-surface-hover)]"
                                    >
                                        <Download className="size-3" />
                                        字幕 .{(sub.format || "srt").toLowerCase()}
                                    </a>
                                ))}
                                {sourceSubs.map((sub, sIdx) => (
                                    <a
                                        key={`s-${sIdx}`}
                                        href={sub.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        download
                                        className="inline-flex items-center gap-1 rounded border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] px-2 py-0.5 text-[11px] text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)]"
                                    >
                                        <Download className="size-3" />
                                        原语言 .{(sub.format || "srt").toLowerCase()}
                                    </a>
                                ))}
                            </div>
                        ) : null}
                        {item.video?.url ? (
                            <div className="space-y-1.5 border-t border-[var(--studio-line)] pt-2">
                                <div className="text-xs font-medium text-[var(--studio-muted)]">伴生合成视频</div>
                                <video src={item.video.url} controls playsInline preload="metadata" className="max-h-[320px] w-full rounded-md bg-black" />
                            </div>
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}

/**
 * 渲染图片大图或视频播放弹窗。
 *
 * @param props 待预览媒体与关闭回调
 * @return 媒体预览弹窗
 */
function MediaPreviewDialog({ preview, url, onClose, onExpired }: { preview: MediaPreview | null; url?: string; onClose: () => void; onExpired: (taskId: string) => void }) {
    const translate = useTranslation();
    return (
        <Modal
            open={Boolean(preview && url)}
            onCancel={onClose}
            footer={null}
            width={preview?.taskType === "video" ? 900 : 760}
            centered
            destroyOnHidden
            mask={{ closable: true }}
            title={translate("credits.generationResult")}
            styles={{ body: { padding: 0 } }}
        >
            {preview?.taskType === "video" ? (
                <video key={url} src={url} controls autoPlay playsInline className="max-h-[76vh] w-full rounded-lg bg-black" onError={() => preview && onExpired(preview.taskId)} />
            ) : preview?.taskType === "audio" ? (
                <div className="p-6">
                    <audio key={url} src={url} controls autoPlay preload="metadata" className="w-full" onError={() => preview && onExpired(preview.taskId)} />
                </div>
            ) : preview && url ? (
                <img key={url} src={url} alt={translate("credits.generationResult")} className="max-h-[76vh] w-full object-contain" onError={() => onExpired(preview.taskId)} />
            ) : null}
        </Modal>
    );
}
