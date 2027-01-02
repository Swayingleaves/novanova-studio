"use client";

import { useEffect, useMemo, useState } from "react";
import { App, Button, Empty, Modal, Segmented, Spin } from "antd";
import { Copy, Download, FileText } from "lucide-react";

import { extractSubtitlePlainText } from "@/features/generation/lib/evolink-seed-audio";
import { getMediaBlob } from "@/features/storage/services/file-storage";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import type { CanvasSubtitleFile } from "../types";

type CanvasSubtitleModalProps = {
    open: boolean;
    title: string;
    subtitles?: CanvasSubtitleFile[];
    sourceSubtitles?: CanvasSubtitleFile[];
    onClose: () => void;
    onExtractToTextNode: (text: string, label: string) => void;
};

/**
 * 画布音频/视频节点附着字幕预览弹窗。
 * 支持切换目标/原语言字幕、复制纯文本（去时间轴）、下载 SRT/JSONL 与提取为文本节点。
 */
export function CanvasSubtitleModal({
    open,
    title,
    subtitles,
    sourceSubtitles,
    onClose,
    onExtractToTextNode,
}: CanvasSubtitleModalProps) {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const hasTarget = (subtitles?.length ?? 0) > 0;
    const hasSource = (sourceSubtitles?.length ?? 0) > 0;
    const [track, setTrack] = useState<"target" | "source">(hasTarget ? "target" : "source");
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [loading, setLoading] = useState(false);
    const [rawContent, setRawContent] = useState("");
    const [loadError, setLoadError] = useState("");

    useEffect(() => {
        if (!open) return;
        setTrack(hasTarget ? "target" : "source");
        setSelectedIndex(0);
    }, [open, hasTarget, hasSource]);

    const activeList = useMemo(
        () => (track === "source" ? sourceSubtitles ?? [] : subtitles ?? []),
        [track, subtitles, sourceSubtitles],
    );
    const activeFile = activeList[selectedIndex] ?? activeList[0];

    useEffect(() => {
        if (!open || !activeFile) {
            setRawContent("");
            setLoadError("");
            return;
        }
        let cancelled = false;
        setLoading(true);
        setLoadError("");
        void (async () => {
            try {
                let text = "";
                if (activeFile.storageKey) {
                    const blob = await getMediaBlob(activeFile.storageKey);
                    if (blob) {
                        text = await blob.text();
                    } else if (activeFile.url) {
                        const response = await fetch(activeFile.url);
                        if (!response.ok) throw new Error(`HTTP ${response.status}`);
                        text = await response.text();
                    }
                } else if (activeFile.url) {
                    const response = await fetch(activeFile.url);
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    text = await response.text();
                }
                if (!cancelled) setRawContent(text);
            } catch (error) {
                if (!cancelled) {
                    setRawContent("");
                    setLoadError(error instanceof Error ? error.message : "加载字幕内容失败");
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, activeFile]);

    const plainText = useMemo(
        () => (activeFile && rawContent ? extractSubtitlePlainText(rawContent, activeFile.format) : ""),
        [activeFile, rawContent],
    );

    const handleDownload = async (file: CanvasSubtitleFile) => {
        const ext = (file.format || "srt").toLowerCase();
        const suffix = track === "source" ? "source" : "target";
        const fileName = `${title || "subtitle"}-${suffix}.${ext}`;
        try {
            let blob: Blob | null = file.storageKey ? await getMediaBlob(file.storageKey) : null;
            if (!blob && file.url) {
                const response = await fetch(file.url);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                blob = await response.blob();
            }
            if (!blob) throw new Error("未获取到字幕文件内容");
            const objectUrl = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = objectUrl;
            anchor.download = fileName;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            URL.revokeObjectURL(objectUrl);
        } catch {
            if (file.url) {
                window.open(file.url, "_blank", "noopener,noreferrer");
            } else {
                message.error("字幕下载失败");
            }
        }
    };

    return (
        <Modal
            open={open}
            title={`字幕预览 · ${title || "媒体"}`}
            width="min(680px, calc(100vw - 32px))"
            centered
            destroyOnHidden
            mask={{ closable: true }}
            footer={null}
            onCancel={onClose}
        >
            <div data-canvas-no-zoom onWheelCapture={(event) => event.stopPropagation()} className="space-y-3">
                {!hasTarget && !hasSource ? (
                    <Empty description="当前节点暂无附着字幕" />
                ) : (
                    <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            {hasTarget && hasSource ? (
                                <Segmented
                                    value={track}
                                    options={[
                                        { value: "target", label: "目标语言字幕" },
                                        { value: "source", label: "原语言字幕" },
                                    ]}
                                    onChange={(value) => {
                                        setTrack(value as "target" | "source");
                                        setSelectedIndex(0);
                                    }}
                                />
                            ) : (
                                <span className="text-xs font-medium text-[var(--studio-muted)]">
                                    {hasSource && !hasTarget ? "原语言字幕" : "目标语言字幕"}
                                </span>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5">
                                {activeList.map((file, idx) => (
                                    <Button
                                        key={`${file.format}-${idx}`}
                                        size="small"
                                        type={idx === selectedIndex ? "primary" : "default"}
                                        icon={<Download className="size-3.5" />}
                                        onClick={() => {
                                            setSelectedIndex(idx);
                                            void handleDownload(file);
                                        }}
                                    >
                                        下载 .{file.format.toLowerCase()}
                                    </Button>
                                ))}
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2">
                            <Button
                                size="small"
                                disabled={!plainText}
                                icon={<Copy className="size-3.5" />}
                                onClick={() => copyText(plainText, "已复制字幕纯文本")}
                            >
                                复制纯文本
                            </Button>
                            <Button
                                size="small"
                                type="primary"
                                disabled={!plainText}
                                icon={<FileText className="size-3.5" />}
                                onClick={() => {
                                    const label = track === "source" ? "原语言字幕" : "字幕文本";
                                    onExtractToTextNode(plainText, `${title || "媒体"} · ${label}`);
                                    onClose();
                                }}
                            >
                                提取为文本节点
                            </Button>
                        </div>

                        <div className="max-h-[380px] min-h-[180px] overflow-y-auto rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-raised)] p-3">
                            {loading ? (
                                <div className="flex h-[180px] items-center justify-center">
                                    <Spin />
                                </div>
                            ) : loadError ? (
                                <div className="text-xs text-[var(--studio-danger)]">{loadError}</div>
                            ) : (
                                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--studio-text)]">
                                    {rawContent || "（空内容）"}
                                </pre>
                            )}
                        </div>
                    </>
                )}
            </div>
        </Modal>
    );
}
