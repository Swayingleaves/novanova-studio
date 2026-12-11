import { generateHTML, generateJSON, type Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { Table, TableKit } from "@tiptap/extension-table";
import { Markdown, MarkdownManager } from "@tiptap/markdown";

/** 图片在 Markdown 中保留上传标识，切换编辑模式后仍可生成邮件附件。 */
const EmailImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            storageKey: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute("data-storage-key"),
                renderHTML: (attributes: Record<string, unknown>) => ({ "data-storage-key": attributes.storageKey }),
            },
        };
    },
    renderMarkdown: node => `<div>${generateHTML({ type: "doc", content: [node] }, emailEditorExtensions)}</div>`,
});

/** Markdown 简单表格沿用官方序列化，合并单元格及复杂内容保留为 HTML 表格。 */
const EmailTable = Table.extend({
    renderMarkdown(node, helpers, context) {
        const complex = !node.content?.[0]?.content?.every(cell => cell.type === "tableHeader")
            || node.content.some(row => row.content?.some(cell => cell.attrs?.colspan > 1 || cell.attrs?.rowspan > 1
                || cell.content?.length !== 1 || cell.content[0].type !== "paragraph"
                || cell.content[0].content?.some(child => child.type !== "text" && child.type !== "hardBreak")));
        return complex ? generateHTML({ type: "doc", content: [node] }, emailEditorExtensions) : this.parent!(node, helpers, context);
    },
});

/** 邮件统一使用同一套富文本结构解析 HTML 与 Markdown，预览和发送都输出 HTML。 */
export const emailEditorExtensions: Extensions = [
    StarterKit.configure({ link: { openOnClick: false, protocols: ["https", "http", "mailto"] } }),
    EmailImage.configure({ allowBase64: false }),
    TableKit.configure({ table: false }),
    EmailTable,
    Markdown.configure({ markedOptions: { gfm: true } }),
];

/** 邮件渲染器附加的展示性属性；粘贴或复制时剥离，避免被富文本编辑器误转为额外加粗或行内样式。 */
const PRESENTATION_ATTRIBUTES = ["style", "width", "border", "cellpadding", "cellspacing", "valign", "align", "bgcolor"] as const;
const PRESENTATION_ATTR_REGEX = new RegExp(`\\s+(?:${PRESENTATION_ATTRIBUTES.join("|")})\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, "gi");

/** 清除邮件展示用内联样式与表格属性，仅保留语义标签与结构属性（href/src/colspan/rowspan/data-storage-key）。 */
export function stripEmailInlineStyles(html: string): string {
    if (!html) return "";
    if (typeof DOMParser !== "undefined") {
        const document = new DOMParser().parseFromString(html, "text/html");
        for (const element of Array.from(document.body.querySelectorAll("*"))) {
            for (const attribute of PRESENTATION_ATTRIBUTES) {
                element.removeAttribute(attribute);
            }
        }
        return document.body.innerHTML;
    }
    return html.replace(/<([a-z0-9-]+)([^>]*)>/gi, (_match, tag: string, attrs: string) => {
        const cleanedAttrs = attrs.replace(PRESENTATION_ATTR_REGEX, "");
        return `<${tag}${cleanedAttrs}>`;
    });
}

/** 将清理后的邮件 HTML 转为标准 Markdown，写入纯文本剪贴板以兼容 Markdown 编辑器粘贴。 */
export function emailHtmlToMarkdown(html: string): string {
    const cleaned = stripEmailInlineStyles(html);
    if (!cleaned) return "";
    try {
        const json = generateJSON(cleaned, emailEditorExtensions);
        return new MarkdownManager({ extensions: emailEditorExtensions }).serialize(json).trim();
    } catch {
        return "";
    }
}
