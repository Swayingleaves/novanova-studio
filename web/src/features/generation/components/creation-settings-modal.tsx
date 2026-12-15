"use client";

import type { ReactNode } from "react";
import { Modal } from "antd";

type CreationSettingsModalProps = {
    open: boolean;
    title: string;
    onClose: () => void;
    children: ReactNode;
};

export function CreationSettingsModal({ open, title, onClose, children }: CreationSettingsModalProps) {
    return (
        <Modal
            title={title}
            open={open}
            onCancel={onClose}
            footer={null}
            width={480}
            centered
            classNames={{ body: "hide-scrollbar" }}
            styles={{ body: { maxHeight: "72vh", overflowY: "auto", paddingTop: 8 } }}
        >
            {children}
        </Modal>
    );
}

/** 按真实宽高比绘制设置摘要前的小图标，未识别到比例时退回 16:9。 */
export function SettingsRatioGlyph({ ratio }: { ratio: string }) {
    const matched = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(ratio);
    const width = matched ? Number(matched[1]) : 16;
    const height = matched ? Number(matched[2]) : 9;
    const value = width / height;
    const boxWidth = value >= 1 ? 14 : Math.max(6, 14 * value);
    const boxHeight = value >= 1 ? Math.max(6, 14 / value) : 14;
    return (
        <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
            <span className="rounded-[2px] border border-current opacity-70" style={{ width: boxWidth, height: boxHeight }} />
        </span>
    );
}
