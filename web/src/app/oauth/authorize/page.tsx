"use client";

import { LanguageMenu } from "@/features/locale/components/language-menu";
import { useTranslation } from "@/features/locale/use-translation";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { approveOAuthAuthorization, denyOAuthAuthorization, getOAuthAuthorizationRequest, type OAuthAuthorizationRequestView } from "@/services/api/server-auth";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "antd";
import { CircleAlert, LoaderCircle } from "lucide-react";

const BLOCKED_CALLBACK_SCHEMES = new Set(["javascript:", "data:", "vbscript:", "file:", "blob:", "about:", "mailto:", "tel:"]);

/** 只允许跳回安全的外部回调（http(s) 或原生桌面端协议如 workbuddy://），避免跳回站内或危险协议。 */
const externalCallback = (value: string) => {
    try {
        const url = new URL(value);
        if (BLOCKED_CALLBACK_SCHEMES.has(url.protocol.toLowerCase())) {
            return "";
        }
        return /^[a-z][a-z0-9+.-]*:$/i.test(url.protocol) ? url.toString() : "";
    } catch {
        return "";
    }
};

const isHttpCallback = (value: string) => {
    try {
        const protocol = new URL(value).protocol.toLowerCase();
        return protocol === "https:" || protocol === "http:";
    } catch {
        return false;
    }
};

export default function OAuthAuthorizePage() {
    const translate = useTranslation();
    return (
        <Suspense fallback={<OAuthAuthorizeStatus label={translate("auth.externalAuthorizationPreparing")} />}>
            <OAuthAuthorizeContent />
        </Suspense>
    );
}

function OAuthAuthorizeContent() {
    const translate = useTranslation();
    const searchParams = useSearchParams();
    const requestId = searchParams.get("requestId")?.trim() ?? "";
    const hydrateSession = useUserStore((state) => state.hydrateSession);
    const hydrated = useUserStore((state) => state.hydrated);
    const user = useUserStore((state) => state.user);
    const userId = user?.id ?? "";
    const [request, setRequest] = useState<OAuthAuthorizationRequestView | null>(null);
    const [errorMessage, setErrorMessage] = useState("");
    const [submitting, setSubmitting] = useState<"allow" | "deny" | "">("");
    const [completedCallback, setCompletedCallback] = useState("");

    useEffect(() => {
        hydrateSession();
    }, [hydrateSession]);

    useEffect(() => {
        if (!hydrated || !requestId || user) return;
        const redirect = `/oauth/authorize?requestId=${encodeURIComponent(requestId)}`;
        window.location.replace(`/auth?redirect=${encodeURIComponent(redirect)}`);
    }, [hydrated, requestId, user]);

    useEffect(() => {
        if (!hydrated || !userId || !requestId || completedCallback) return;
        let cancelled = false;
        void getOAuthAuthorizationRequest(requestId)
            .then((view) => {
                if (!cancelled) setRequest(view);
            })
            .catch((error) => {
                if (!cancelled) setErrorMessage(error instanceof Error ? error.message : translate("auth.externalAuthorizationExpired"));
            });
        return () => {
            cancelled = true;
        };
    }, [completedCallback, hydrated, requestId, translate, userId]);

    const finish = async (decision: "allow" | "deny") => {
        setSubmitting(decision);
        try {
            const result = decision === "allow" ? await approveOAuthAuthorization(requestId) : await denyOAuthAuthorization(requestId);
            const callback = externalCallback(result.redirectUrl);
            if (!callback) {
                setErrorMessage(translate("auth.externalAuthorizationFailed"));
                setSubmitting("");
                return;
            }
            if (isHttpCallback(callback)) {
                window.location.replace(callback);
                return;
            }
            setCompletedCallback(callback);
            setSubmitting("");
            window.location.href = callback;
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : translate("auth.externalAuthorizationFailed"));
            setSubmitting("");
        }
    };

    if (!requestId) return <OAuthAuthorizeError message={translate("auth.externalAuthorizationMissingRequest")} />;
    if (errorMessage) return <OAuthAuthorizeError message={errorMessage} />;
    if (!request) return <OAuthAuthorizeStatus label={translate("auth.externalAuthorizationPreparing")} />;

    return (
        <main className="studio-shell-bg flex min-h-dvh items-center justify-center px-4">
            <div className="fixed right-4 top-4 z-50"><LanguageMenu /></div>
            <section className="studio-glass w-full max-w-[440px] rounded-xl p-8">
                <div className="flex items-center gap-4">
                    {request.logoUrl ? (
                        <img src={request.logoUrl} alt="" className="size-14 shrink-0 rounded-2xl object-cover" />
                    ) : (
                        <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--studio-surface-soft)] text-lg font-semibold text-[var(--studio-ink)]">{request.displayName.slice(0, 1)}</div>
                    )}
                    <div className="min-w-0">
                        <h1 className="studio-title truncate text-xl font-semibold">{request.displayName}</h1>
                        <p className="studio-subtitle mt-1 text-sm leading-6">{translate("auth.externalAuthorizationDescription", { value0: request.displayName })}</p>
                    </div>
                </div>
                {request.displayContent ? <p className="studio-subtitle mt-5 whitespace-pre-wrap break-words text-sm leading-6">{request.displayContent}</p> : null}
                {completedCallback ? (
                    <div className="mt-6 flex flex-col gap-3">
                        <p className="text-sm font-medium text-[var(--studio-ink)]">{translate("auth.externalAuthorizationCompletedTitle")}</p>
                        <p className="studio-subtitle text-xs leading-5">{translate("auth.externalAuthorizationCompletedHint", { value0: request.displayName })}</p>
                        <Button type="primary" size="large" block href={completedCallback}>{translate("auth.externalAuthorizationOpenApp", { value0: request.displayName })}</Button>
                    </div>
                ) : (
                    <div className="mt-6 flex flex-col gap-3">
                        <Button type="primary" size="large" block loading={submitting === "allow"} disabled={submitting === "deny"} onClick={() => void finish("allow")}>{translate("auth.externalAuthorizationAllow")}</Button>
                        <Button size="large" block loading={submitting === "deny"} disabled={submitting === "allow"} onClick={() => void finish("deny")}>{translate("auth.externalAuthorizationDeny")}</Button>
                    </div>
                )}
            </section>
        </main>
    );
}

function OAuthAuthorizeStatus({ label }: { label: string }) {
    return (
        <main className="studio-shell-bg flex min-h-dvh items-center justify-center px-4" role="status" aria-label={label}>
            <div className="fixed right-4 top-4 z-50"><LanguageMenu /></div>
            <LoaderCircle className="size-6 animate-spin text-[var(--studio-muted)]" aria-hidden="true" />
        </main>
    );
}

function OAuthAuthorizeError({ message }: { message: string }) {
    const translate = useTranslation();
    return (
        <main className="studio-shell-bg flex min-h-dvh items-center justify-center px-4">
            <div className="fixed right-4 top-4 z-50"><LanguageMenu /></div>
            <section className="studio-glass w-full max-w-[420px] rounded-xl p-8 text-center">
                <CircleAlert className="mx-auto size-8 text-[var(--studio-danger)]" aria-hidden="true" />
                <h1 className="studio-title mt-4 text-lg font-semibold">{translate("auth.externalAuthorization")}</h1>
                <p className="studio-subtitle mt-2 text-sm leading-6">{message}</p>
            </section>
        </main>
    );
}
