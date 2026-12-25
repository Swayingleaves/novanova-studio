import type { CanvasScriptContent } from "@/features/canvas/types";
import { getAuthToken } from "@/features/auth/stores/use-user-store";
import { serverBaseUrl } from "@/services/api/server-request";

export interface ParsedCanvasScriptResponse {
    title: string;
    createdDate: string;
    fileName: string;
    sourceFormat: string;
    markdown: string;
    sections: CanvasScriptContent["sections"];
    episodes: CanvasScriptContent["episodes"];
    assets: CanvasScriptContent["assets"];
}

/** 上传 doc/docx/txt/md 剧本文件并解析为画布剧本节点数据结构。 */
export async function parseCanvasScriptFile(file: File): Promise<ParsedCanvasScriptResponse> {
    const formData = new FormData();
    formData.append("file", file);
    const token = getAuthToken();
    const response = await fetch(`${serverBaseUrl()}/canvas/script/parseFile`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: formData,
    });
    const payload = (await response.json().catch(() => null)) as {
        code?: number;
        msg?: string;
        data?: ParsedCanvasScriptResponse;
    } | null;
    if (!response.ok || !payload || payload.code !== 0 || !payload.data) {
        throw new Error(payload?.msg || "剧本解析失败，请检查文件内容是否完整");
    }
    return payload.data;
}
