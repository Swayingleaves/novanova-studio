"use client";

import { App } from "antd";

/** 将富文本及纯文本同时写入剪贴板，让目标编辑器保留表格和文字排版。 */
export function useCopyRichText() {
    const { message } = App.useApp();

    return async (html: string, plainText?: string) => {
        try {
            const document = new DOMParser().parseFromString(html, "text/html");
            const fallbackText = extractReadablePlainText(document.body);
            await navigator.clipboard.write([new ClipboardItem({
                "text/html": new Blob([html], { type: "text/html" }),
                "text/plain": new Blob([plainText && plainText.trim() ? plainText : fallbackText], { type: "text/plain" }),
            })]);
            message.success("邮件内容已复制，可粘贴到新建邮件的编辑正文中");
        } catch {
            message.error("复制失败，请检查浏览器剪贴板权限后重试");
        }
    };
}

/** 提取保留段落与列表换行的纯文本，避免无 plainText 时块级内容粘连成一行。 */
function extractReadablePlainText(root: HTMLElement): string {
    const blocks = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE", "PRE", "TR", "HR"]);
    const lines: string[] = [];
    const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            lines.push(node.textContent || "");
            return;
        }
        if (!(node instanceof HTMLElement)) return;
        if (node.tagName === "BR") {
            lines.push("\n");
            return;
        }
        if (node.tagName === "HR") {
            lines.push("\n---\n");
            return;
        }
        for (const child of Array.from(node.childNodes)) {
            walk(child);
        }
        if (blocks.has(node.tagName)) {
            lines.push("\n");
        }
    };
    walk(root);
    return lines.join("").replace(/\n{3,}/g, "\n\n").trim();
}
