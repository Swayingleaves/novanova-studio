"use client";
import { LanguageMenu } from "@/features/locale/components/language-menu";
import { useTranslation } from "@/features/locale/use-translation";

import { Suspense, useEffect, useRef, useState } from "react";
import { App, Avatar, Button, Input, Space, Tag } from "antd";
import { CircleAlert, Mail, ShieldCheck, UserRound } from "lucide-react";
import { useRouter, useSearchParams } from "@/shared/lib/team-navigation";

import { TermsDialog } from "@/features/auth/components/terms-dialog";
import { BrandLoader } from "@/shared/components/brand-loader";
import { consumeOAuth2Redirect, isWeChatTermsPending, oauth2ErrorMessage } from "@/features/auth/lib/oauth2-login";
import { oauth2ProviderIconPath } from "@/features/auth/lib/oauth2-provider-icons";
import { completeAuthentication } from "@/features/auth/lib/complete-authentication";
import {
    completeOAuth2EmailBinding,
    exchangeOAuth2LoginCode,
    getOAuth2PendingBinding,
    sendOAuth2BindingEmailCode,
    type OAuth2PendingBindingInfo,
} from "@/services/api/server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function OAuth2CallbackPage() {
    return (
        <Suspense fallback={<OAuth2CallbackLoading />}>
            <OAuth2CallbackContent />
        </Suspense>
    );
}

function OAuth2CallbackContent() {
    const translate = useTranslation();
    const { message } = App.useApp();
    const router = useRouter();
    const searchParams = useSearchParams();
    const handled = useRef(false);
    const [termsStatus, setTermsStatus] = useState<"initial" | "pending" | "confirmed">("initial");
    const [errorMessage, setErrorMessage] = useState("");
    const [redirectTarget, setRedirectTarget] = useState("/");
    const [pendingBinding, setPendingBinding] = useState<OAuth2PendingBindingInfo | null>(null);
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [sendingCode, setSendingCode] = useState(false);
    const [countdown, setCountdown] = useState(0);
    const [submitting, setSubmitting] = useState(false);
    const authorizationError = searchParams.get("error");
    const loginCode = searchParams.get("loginCode");
    const bindToken = searchParams.get("bindToken");

    useEffect(() => {
        if (countdown <= 0) return;
        const timer = window.setTimeout(() => setCountdown((current) => Math.max(0, current - 1)), 1000);
        return () => window.clearTimeout(timer);
    }, [countdown]);

    useEffect(() => {
        if (handled.current) return;
        let redirectPath: string | null;
        try {
            if (!authorizationError && (bindToken || loginCode) && termsStatus !== "confirmed" && isWeChatTermsPending()) {
                setTermsStatus("pending");
                return;
            }
            handled.current = true;
            redirectPath = consumeOAuth2Redirect();
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : "登录跳转地址无效");
            return;
        }
        if (redirectPath === null) {
            setErrorMessage(translate("auth.sessionStorageUnavailableCannotFinishSignIn"));
            return;
        }
        setRedirectTarget(redirectPath);
        if (authorizationError) {
            setErrorMessage(oauth2ErrorMessage(authorizationError));
            return;
        }
        if (bindToken) {
            void getOAuth2PendingBinding(bindToken)
                .then((info) => setPendingBinding(info))
                .catch((error) => {
                    setErrorMessage(error instanceof Error ? error.message : translate("auth.oAuth2SignInFailedTryAgain"));
                });
            return;
        }
        if (!loginCode) {
            setErrorMessage(translate("auth.oAuth2CallbackHasNoOneTimeCodeSignIn"));
            return;
        }
        void exchangeOAuth2LoginCode(loginCode)
            .then((session) => {
                completeAuthentication(session, redirectPath);
                message.success(translate("auth.signedIn"));
            })
            .catch((error) => {
                setErrorMessage(error instanceof Error ? error.message : translate("auth.oAuth2SignInFailedTryAgain"));
            });
    }, [authorizationError, bindToken, loginCode, message, termsStatus, translate]);

    const handleSendCode = async () => {
        if (!bindToken) return;
        const normalizedEmail = email.trim();
        if (!normalizedEmail) {
            message.warning(translate("auth.enterYourEmailFirst"));
            return;
        }
        if (!EMAIL_PATTERN.test(normalizedEmail)) {
            message.warning(translate("auth.invalidEmailAddress"));
            return;
        }
        setSendingCode(true);
        try {
            await sendOAuth2BindingEmailCode({ bindToken, email: normalizedEmail });
            setCountdown(60);
            message.success(translate("auth.codeSentTo", { value0: normalizedEmail }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("auth.failedToSendCode"));
        } finally {
            setSendingCode(false);
        }
    };

    const handleCompleteBinding = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!bindToken) return;
        const normalizedEmail = email.trim();
        const normalizedCode = code.trim();
        if (!normalizedEmail) {
            message.warning(translate("auth.enterAnEmailAddress"));
            return;
        }
        if (!EMAIL_PATTERN.test(normalizedEmail)) {
            message.warning(translate("auth.invalidEmailAddress"));
            return;
        }
        if (!normalizedCode) {
            message.warning(translate("auth.enterVerificationCode"));
            return;
        }
        setSubmitting(true);
        try {
            const session = await completeOAuth2EmailBinding({
                bindToken,
                email: normalizedEmail,
                code: normalizedCode,
            });
            completeAuthentication(session, redirectTarget);
            message.success(translate("auth.signedIn"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("auth.oAuth2SignInFailedTryAgain"));
        } finally {
            setSubmitting(false);
        }
    };

    if (termsStatus === "pending") {
        return (
            <TermsDialog
                open
                providerName={translate("auth.weChatName")}
                onClose={() => router.replace("/auth")}
                onAgree={() => setTermsStatus("confirmed")}
            />
        );
    }

    if (errorMessage) {
        return (
            <main className="studio-shell-bg flex min-h-dvh items-center justify-center px-4">
                <div className="fixed right-4 top-4 z-50"><LanguageMenu /></div>
                <section className="studio-glass w-full max-w-[380px] rounded-xl p-8 text-center">
                    <CircleAlert className="mx-auto size-8 text-[var(--studio-danger)]" aria-hidden="true" />
                    <h1 className="studio-title mt-4 text-lg font-semibold">{translate("auth.signInIncomplete")}</h1>
                    <p className="studio-subtitle mt-2 text-sm leading-6">{errorMessage}</p>
                    <Button className="mt-6" type="primary" size="large" block onClick={() => router.replace("/auth")}>{translate("auth.backToSignIn")}</Button>
                </section>
            </main>
        );
    }

    if (pendingBinding) {
        const iconPath = oauth2ProviderIconPath(pendingBinding.providerId);
        return (
            <main className="studio-shell-bg flex min-h-dvh items-center justify-center px-4 py-10">
                <div className="fixed right-4 top-4 z-50"><LanguageMenu /></div>
                <section className="studio-glass w-full max-w-[400px] rounded-xl p-7">
                    <div className="flex items-center gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3">
                        <Avatar
                            size={42}
                            src={pendingBinding.avatar || undefined}
                            icon={<UserRound className="size-5" aria-hidden="true" />}
                        />
                        <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                                <span className="truncate text-sm font-semibold text-[var(--studio-ink)]">{pendingBinding.nickname || pendingBinding.displayName}</span>
                                <Tag className="!mr-0 inline-flex items-center gap-1">
                                    {iconPath ? <img src={iconPath} alt="" aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                                    <span>{pendingBinding.displayName}</span>
                                </Tag>
                            </div>
                        </div>
                    </div>

                    <h1 className="studio-title mt-5 text-lg font-semibold">{translate("auth.bindEmailTitle")}</h1>
                    <p className="studio-subtitle mt-1.5 text-xs leading-5">
                        {translate("auth.bindEmailDescription", { value0: pendingBinding.displayName })}
                    </p>

                    <form className="mt-5 space-y-4" onSubmit={(event) => void handleCompleteBinding(event)}>
                        <label className="block" htmlFor="oauth-bind-email">
                            <span className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">{translate("auth.email")}</span>
                            <Input
                                id="oauth-bind-email"
                                size="large"
                                className="w-full!"
                                type="email"
                                autoComplete="email"
                                prefix={<Mail className="size-4 text-[var(--studio-muted)]" aria-hidden="true" />}
                                placeholder={translate("auth.enterAnEmailAddress")}
                                value={email}
                                disabled={submitting}
                                onChange={(event) => setEmail(event.target.value)}
                            />
                        </label>

                        <div>
                            <label className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]" htmlFor="oauth-bind-code">
                                {translate("auth.verificationCode")}
                            </label>
                            <Space.Compact className="w-full!">
                                <Input
                                    id="oauth-bind-code"
                                    size="large"
                                    maxLength={6}
                                    prefix={<ShieldCheck className="size-4 text-[var(--studio-muted)]" aria-hidden="true" />}
                                    placeholder={translate("auth.6DigitCode")}
                                    value={code}
                                    disabled={submitting}
                                    onChange={(event) => setCode(event.target.value)}
                                />
                                <Button
                                    size="large"
                                    loading={sendingCode}
                                    disabled={submitting || countdown > 0}
                                    onClick={() => void handleSendCode()}
                                >
                                    {sendingCode
                                        ? translate("auth.sending")
                                        : countdown > 0
                                            ? translate("auth.resendInS", { value0: countdown })
                                            : translate("auth.sendCode")}
                                </Button>
                            </Space.Compact>
                        </div>

                        <Button
                            type="primary"
                            htmlType="submit"
                            size="large"
                            block
                            loading={submitting}
                        >
                            {submitting ? translate("auth.bindEmailSubmitting") : translate("auth.bindEmailSubmit")}
                        </Button>
                    </form>

                    <Button className="mt-3" type="text" block onClick={() => router.replace("/auth")}>
                        {translate("auth.backToSignIn")}
                    </Button>
                </section>
            </main>
        );
    }

    return <OAuth2CallbackLoading subtitle={bindToken ? translate("auth.bindEmailLoading") : undefined} />;
}

function OAuth2CallbackLoading({ subtitle }: { subtitle?: string }) {
    const translate = useTranslation();
    return (
        <main className="studio-shell-bg flex min-h-dvh items-center justify-center px-4" role="status" aria-label={translate("auth.completingSignIn")}>
            <div className="fixed right-4 top-4 z-50"><LanguageMenu /></div>
            <section className="studio-glass w-full max-w-[380px] rounded-xl p-8 text-center">
                <BrandLoader size="lg" className="mx-auto" ariaLabel={translate("auth.completingSignIn")} />
                <h1 className="studio-title mt-4 text-lg font-semibold">{translate("auth.completingSignIn")}</h1>
                <p className="studio-subtitle mt-2 text-sm">{subtitle ?? translate("auth.creatingYourLocalSignInSession")}</p>
            </section>
        </main>
    );
}
