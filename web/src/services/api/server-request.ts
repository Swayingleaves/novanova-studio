"use client";

import { useTeamStore } from "@/features/team/stores/use-team-store";
import { notifyInsufficientCredits, useInsufficientCreditsStore } from "@/features/credits/insufficient-credits";
import { notifyStorageCapacityChanged } from "@/features/storage/capacity-events";
import { translateMessage as translate } from "@/features/locale/translate";
import { currentLanguageTag } from "@/features/locale/translate";
import { getAuthToken, useUserStore } from "@/features/auth/stores/use-user-store";

export type ApiResponse<T> = {
    code: number;
    data: T;
    msg: string;
};

/** 服务端业务错误，保留HTTP状态和业务错误码供并发冲突等场景判断。 */
export class ServerApiError extends Error {
    readonly status: number;
    readonly messageKey: string | null;
    readonly code: number;

    constructor(message: string, status: number, code: number, messageKey: string | null = null) {
        super(message);
        this.name = "ServerApiError";
        this.status = status;
        this.messageKey = messageKey;
        this.code = code;
    }
}

export { ServerApiError as ServerRequestError };

const serverApiPrefix = "/api/v1";

const defaultServerUrl = "http://127.0.0.1:8080";

export function readOptionalText(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export type ServerRequestOptions = { auth?: boolean; signal?: AbortSignal; scope?: "platform" };

export async function serverGet<T>(path: string, options?: ServerRequestOptions) {
    return serverFetch<T>(path, { method: "GET", signal: options?.signal }, options);
}

export async function serverPost<T = string>(path: string, body: unknown, options?: ServerRequestOptions & { allowEmpty?: boolean }) {
    return serverFetch<T>(
        path,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        },
        options,
    );
}

export function serverUpload<T = string>(path: string, formData: FormData) {
    return serverFetch<T>(path, { method: "POST", body: formData });
}

const READ_ONLY_MEDIA_PATH_PATTERN = /^\/media\/(?:getMediaInfo|getDownloadUrl|batch[A-Za-z]*Access|downloadMedia)(?:[/?#]|$)/;

/** 判断接口调用是否可能变更存储空间占用，避免只读媒体查询触发容量刷新风暴。 */
export function shouldNotifyStorageCapacityChange(method: string | undefined, path: string): boolean {
    if (method !== "POST") return false;
    if (!/^\/(?:media|script\/source|storage|sharedWork)\//.test(path)) return false;
    return !READ_ONLY_MEDIA_PATH_PATTERN.test(path);
}

export async function serverFetch<T>(path: string, init: RequestInit, options: ServerRequestOptions & { allowEmpty?: boolean } = {}) {
    const creditPromptScope = useInsufficientCreditsStore.getState().scope;
    const response = await requestServer(path, init, options);
    const payload = (await response.json().catch(() => null)) as ApiResponse<T> | null;
    // 允许空响应体的查询接口（例如“项目最近一次任务”没有任务时）返回 undefined，而不是抛错。
    if (!payload && options.allowEmpty && response.ok) return undefined as T;
    if (!response.ok || (payload && payload.code !== 0)) {
        notifyInsufficientCredits(response.headers.get("X-System-Message-Key"), payload?.msg, undefined, creditPromptScope);
    }
    if (!response.ok || !payload) {
        throw new ServerApiError(payload?.msg || translate("common.serverRequestFailed", { value0: response.status }), response.status, payload?.code ?? -1, response.headers.get("X-System-Message-Key"));
    }
    if (payload.code !== 0) {
        throw new ServerApiError(payload.msg || translate("common.serverRequestFailed_5ed90b"), response.status, payload.code, response.headers.get("X-System-Message-Key"));
    }
    if (shouldNotifyStorageCapacityChange(init.method, path)) notifyStorageCapacityChanged();
    return payload.data;
}

export async function requestServer(path: string, init: RequestInit, options: ServerRequestOptions = {}) {
    const headers = new Headers(init.headers);
    headers.set("Accept-Language", currentLanguageTag());
    const teamId = useTeamStore.getState().team?.id;
    if (teamId && options.scope !== "platform") headers.set("X-Team-Id", String(teamId));
    if (options.auth !== false) {
        const token = getAuthToken();
        if (token) headers.set("Authorization", `Bearer ${token}`);
    }
    const response = await fetch(`${serverBaseUrl()}${path}`, {
        ...init,
        headers,
        cache: init.cache ?? "no-store",
        credentials: "include",
    });
    if (response.status === 401 && options.auth !== false && !init.signal?.aborted) {
        const store = useUserStore.getState();
        // 旧请求的失败不能退出后来登录的新账号；会话失效由空间边界统一导航。
        if (headers.get("Authorization") === `Bearer ${store.token}` && store.token) store.clearSession();
        else if (!headers.has("Authorization") && !store.token) store.openAuthModal();
    }
    return response;
}

export function serverBaseUrl() {
    const configured = process.env.NEXT_PUBLIC_SERVER_URL?.trim().replace(/\/+$/, "");
    if (configured) return withServerApiPrefix(configured);
    if (typeof window !== "undefined") return withServerApiPrefix(window.location.origin);
    return withServerApiPrefix(defaultServerUrl);
}

function withServerApiPrefix(baseUrl: string) {
    return baseUrl.endsWith(serverApiPrefix) ? baseUrl : `${baseUrl}${serverApiPrefix}`;
}

export function appendFormValue(formData: FormData, key: string, value: string | number | undefined) {
    if (value === undefined || value === "") return;
    formData.set(key, String(value));
}
