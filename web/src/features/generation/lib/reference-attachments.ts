
import { translateMessage as translate } from "@/features/locale/translate";
import type { AgentAttachment } from "@/services/api/canvas-agent";

type ReferenceMedia = {
    name?: string;
    type?: string;
    mimeType?: string;
    dataUrl?: string;
    url?: string;
    storageKey?: string;
    objectStorage?: { url?: string } | null;
    /** 首尾帧槽位角色（first=首帧，last=尾帧）。 */
    frameRole?: "first" | "last";
    /** 显式媒体角色（如 first_frame / last_frame）。 */
    role?: string;
};

export function referenceMediaUrl(reference: ReferenceMedia): string {
    return [reference.objectStorage?.url, reference.url, reference.dataUrl]
        .map((value) => value?.trim() || "")
        .find(Boolean) || "";
}

export function referenceMediaType(reference: ReferenceMedia, fallbackType: string): string {
    return reference.type?.trim() || reference.mimeType?.trim() || fallbackType;
}

export function imageReferenceAttachments(references: readonly ReferenceMedia[]): AgentAttachment[] {
    return references.flatMap((reference) => toAgentAttachment(reference, "image/*", translate("generation.referenceImage_e8a1ec")));
}

export function videoReferenceAttachments(references: readonly ReferenceMedia[]): AgentAttachment[] {
    return references.flatMap((reference) => toAgentAttachment(reference, "video/*", translate("generation.referenceVideo_6ae00d")));
}

export function audioReferenceAttachments(references: readonly ReferenceMedia[]): AgentAttachment[] {
    return references.flatMap((reference) => toAgentAttachment(reference, "audio/mpeg", "参考音频"));
}

function toAgentAttachment(reference: ReferenceMedia, fallbackType: string, fallbackName: string): AgentAttachment[] {
    const url = referenceMediaUrl(reference);
    const storageKey = reference.storageKey?.trim() || "";
    if (!url && !storageKey) return [];
    const role = reference.role?.trim()
        || (reference.frameRole === "first" ? "first_frame" : reference.frameRole === "last" ? "last_frame" : "");
    return [{
        url,
        type: referenceMediaType(reference, fallbackType),
        name: reference.name?.trim() || fallbackName,
        ...(storageKey ? { storageKey } : {}),
        ...(role ? { role } : {}),
    }];
}
