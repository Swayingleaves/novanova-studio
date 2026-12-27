"use client";
import { useTranslation } from "@/features/locale/use-translation";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { App, Button, Divider, Spin, Tooltip } from "antd";
import { LogIn } from "lucide-react";

import { storeOAuth2Redirect } from "@/features/auth/lib/oauth2-login";
import { oauth2ProviderIconPath } from "@/features/auth/lib/oauth2-provider-icons";
import { TermsDialog } from "./terms-dialog";
import { prepareOAuth2Authorization, type OAuth2ProviderInfo } from "@/services/api/server-auth";

type OAuth2LoginOptionsProps = {
    /** OAuth2登录成功后的站内跳转目标 */
    redirectPath?: string;
    /** 首次第三方登录时使用的邀请码 */
    invitationCode?: string;
    providers: OAuth2ProviderInfo[];
    agreedToTerms: boolean;
    onAgree: () => void;
    onWeChat: () => void;
};

const PROVIDER_DISPLAY_ORDER: Record<string, number> = {
    google: 0,
    linuxDo: 1,
    douyin: 2,
    wechat: 3,
};

export function OAuth2LoginOptions({ redirectPath, invitationCode, providers: availableProviders, agreedToTerms, onAgree, onWeChat }: OAuth2LoginOptionsProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [preparingProviderId, setPreparingProviderId] = useState("");
    const [pendingProvider, setPendingProvider] = useState<OAuth2ProviderInfo | null>(null);
    const providers = [...availableProviders]
        .sort((left, right) => (PROVIDER_DISPLAY_ORDER[left.providerId] ?? Number.MAX_SAFE_INTEGER)
            - (PROVIDER_DISPLAY_ORDER[right.providerId] ?? Number.MAX_SAFE_INTEGER));
    const iconProviders = providers.filter((provider) => Boolean(oauth2ProviderIconPath(provider.providerId)));
    const customProviders = providers.filter((provider) => !oauth2ProviderIconPath(provider.providerId));

    const startLogin = async (provider: OAuth2ProviderInfo) => {
        if (provider.providerId === "wechat") {
            onWeChat();
            return;
        }
        if (!storeOAuth2Redirect(redirectPath)) {
            message.error(translate("auth.sessionStorageUnavailableCannotStartSignIn"));
            return;
        }
        setPreparingProviderId(provider.providerId);
        try {
            const preparation = await prepareOAuth2Authorization(provider.providerId, invitationCode);
            window.location.assign(preparation.authorizationPath);
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("auth.failedToPrepareAuthorization"));
            setPreparingProviderId("");
        }
    };

    const selectProvider = (provider: OAuth2ProviderInfo) => {
        if (agreedToTerms) void startLogin(provider);
        else setPendingProvider(provider);
    };

    if (providers.length) {
        return (
            <OAuth2LoginSection>
                <TermsDialog
                    open={Boolean(pendingProvider)}
                    providerName={pendingProvider?.displayName}
                    onClose={() => setPendingProvider(null)}
                    onAgree={() => {
                        if (!pendingProvider) return;
                        setPendingProvider(null);
                        onAgree();
                        void startLogin(pendingProvider);
                    }}
                />
                <div className="space-y-3">
                    {iconProviders.length ? (
                        <div className="flex flex-wrap items-center justify-center gap-4">
                            {iconProviders.map((provider) => {
                                const iconPath = oauth2ProviderIconPath(provider.providerId);
                                const isLoading = preparingProviderId === provider.providerId;
                                return (
                                    <Tooltip key={provider.providerId} title={provider.displayName}>
                                        <Button
                                            type="text"
                                            size="large"
                                            aria-label={provider.displayName}
                                            className="inline-flex h-11! w-11! min-w-0! items-center justify-center rounded-full! border-0! bg-transparent! p-0! text-[var(--studio-text)] shadow-none! hover:!bg-[var(--studio-surface-hover)] focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-[var(--studio-primary-line)]"
                                            icon={isLoading ? undefined : <img src={iconPath} alt="" aria-hidden="true" className="size-6 shrink-0" />}
                                            loading={isLoading}
                                            disabled={Boolean(preparingProviderId)}
                                            onClick={() => selectProvider(provider)}
                                        />
                                    </Tooltip>
                                );
                            })}
                        </div>
                    ) : null}

                    {customProviders.length ? (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                            {customProviders.map((provider) => (
                                <Button
                                    key={provider.providerId}
                                    size="middle"
                                    className="h-10 min-w-0 border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-3.5 text-[var(--studio-text)] shadow-none hover:!border-[var(--studio-primary-line)] hover:!bg-[var(--studio-surface-hover)] hover:!text-[var(--studio-ink)] focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-[var(--studio-primary-line)]"
                                    icon={<LogIn className="size-4" aria-hidden="true" />}
                                    loading={preparingProviderId === provider.providerId}
                                    disabled={Boolean(preparingProviderId)}
                                    onClick={() => selectProvider(provider)}
                                >
                                    <span className="max-w-[140px] truncate">{provider.displayName}</span>
                                </Button>
                            ))}
                        </div>
                    ) : null}
                </div>
            </OAuth2LoginSection>
        );
    }

    return null;
}

/** 内嵌微信官方扫码页，切回密码登录时销毁该次授权，重新进入时获取新的授权状态。 */
export function WeChatLogin({ invitationCode, redirectPath, agreedToTerms }: Pick<OAuth2LoginOptionsProps, "invitationCode" | "redirectPath" | "agreedToTerms">) {
    const translate = useTranslation();
    const [storageReady, setStorageReady] = useState<boolean | null>(null);
    useEffect(() => {
        setStorageReady(storeOAuth2Redirect(redirectPath, !agreedToTerms));
    }, [redirectPath, agreedToTerms]);
    const authorization = useQuery({
        queryKey: ["weChatAuthorization", invitationCode],
        queryFn: () => prepareOAuth2Authorization("wechat", invitationCode),
        enabled: storageReady === true,
        gcTime: 0,
        staleTime: Infinity,
        retry: false,
    });
    return (
        <div className="mb-4 text-center">
            <div className="grid min-h-[200px] place-items-center">
                {storageReady === false ? <p role="alert">{translate("auth.sessionStorageUnavailableCannotStartSignIn")}</p>
                    : storageReady === null || authorization.isFetching ? <Spin />
                    : authorization.isError ? <p role="alert">{authorization.error.message || translate("auth.failedToPrepareAuthorization")}</p>
                    : authorization.data ? (
                        // 微信精简模式的码区为顶部居中的 160px 正方形，包含四周留白。
                        <div className="relative size-[200px] overflow-hidden rounded-lg border border-[var(--studio-line)] bg-white">
                            <iframe
                                title={translate("auth.weChatSignIn")}
                                src={authorization.data.authorizationPath}
                                className="absolute left-1/2 top-0 h-[400px] w-[300px] max-w-none origin-top -translate-x-1/2 scale-125 border-0"
                            />
                        </div>
                    ) : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 text-sm text-[var(--studio-text)]">
                <span>{translate("auth.weChatSignIn")}</span>
                <Button type="link" size="small" className="px-0!" disabled={!storageReady || authorization.isFetching} onClick={() => void authorization.refetch()}>
                    {translate("auth.refreshWeChatCode")}
                </Button>
            </div>
        </div>
    );
}

function OAuth2LoginSection({ children }: { children: ReactNode }) {
    const translate = useTranslation();
    return (
        <div className="mt-5">
            <Divider plain className="!my-4 !text-xs !text-[var(--studio-muted)]">{translate("auth.orContinueWith")}</Divider>
            {children}
        </div>
    );
}
