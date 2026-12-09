import { cache } from "react";

import type { SiteSettings } from "@/services/api/site-settings";

function resolveInternalBackendOrigin(): string {
    const internal = process.env.INTERNAL_SERVER_URL?.trim().replace(/\/+$/, "");
    if (internal) return internal;
    const configured = process.env.NEXT_PUBLIC_SERVER_URL?.trim().replace(/\/+$/, "");
    if (configured) return configured;
    return process.env.NODE_ENV === "production" ? "http://server:8080" : "http://127.0.0.1:8080";
}

/**
 * 服务端首屏预取平台站点配置，单次请求内通过 React cache 去重。
 * 后端不可达或超时时静默返回 null，由前端回退默认品牌配置。
 */
export const getServerSiteSettings = cache(async (): Promise<SiteSettings | null> => {
    try {
        const response = await fetch(`${resolveInternalBackendOrigin()}/api/v1/platform/getSiteSettings`, {
            cache: "no-store",
            signal: AbortSignal.timeout(800),
        });
        if (!response.ok) return null;
        const payload = (await response.json()) as { code?: number; data?: SiteSettings | null };
        if (payload?.code !== 0 || !payload.data) return null;
        return payload.data;
    } catch {
        return null;
    }
});
