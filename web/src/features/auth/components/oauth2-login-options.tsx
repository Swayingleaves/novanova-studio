"use client";
import { useTranslation } from "@/features/locale/use-translation";


import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { App, Button, Divider, Skeleton } from "antd";
import { LogIn } from "lucide-react";

import { storeOAuth2Redirect } from "@/features/auth/lib/oauth2-login";
import { oauth2ProviderIconPath } from "@/features/auth/lib/oauth2-provider-icons";
import { listOAuth2Providers, prepareOAuth2Authorization, type OAuth2ProviderInfo } from "@/services/api/server";

type OAuth2LoginOptionsProps = {
    /** OAuth2登录成功后的站内跳转目标 */
    redirectPath?: string;
    /** 首次第三方登录时使用的邀请码 */
    invitationCode?: string;
    /** 发起第三方登录前的前置校验（如服务协议勾选） */
    onBeforeLogin?: () => boolean;
};

const PROVIDER_DISPLAY_ORDER: Record<string, number> = {
    google: 0,
    linuxDo: 1,
    douyin: 2,
};

export function OAuth2LoginOptions({ redirectPath, invitationCode, onBeforeLogin }: OAuth2LoginOptionsProps) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const [preparingProviderId, setPreparingProviderId] = useState("");
    const providerQuery = useQuery({
        queryKey: ["oauth2Providers"],
        queryFn: listOAuth2Providers,
        staleTime: 5 * 60 * 1000,
    });
    const providers = [...(providerQuery.data?.providers || [])]
        .sort((left, right) => (PROVIDER_DISPLAY_ORDER[left.providerId] ?? Number.MAX_SAFE_INTEGER)
            - (PROVIDER_DISPLAY_ORDER[right.providerId] ?? Number.MAX_SAFE_INTEGER));

    const startLogin = async (provider: OAuth2ProviderInfo) => {
        if (onBeforeLogin && !onBeforeLogin()) return;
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

    if (providerQuery.isPending) {
        return (
            <OAuth2LoginSection>
                <div className="grid grid-cols-2 gap-2" aria-label={translate("auth.loadingSignInOptions")}>
                    <Skeleton.Button active block size="large" />
                    <Skeleton.Button active block size="large" />
                </div>
            </OAuth2LoginSection>
        );
    }

    if (providers.length) {
        return (
            <OAuth2LoginSection>
                <div className="grid grid-cols-2 gap-2">
                    {providers.map((provider, index) => {
                        const spanFullRow = providers.length % 2 === 1 && index === providers.length - 1;
                        return (
                            <Button
                                key={provider.providerId}
                                size="large"
                                block
                                className={`h-11 min-w-0 border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-2 text-[var(--studio-text)] shadow-none hover:!border-[var(--studio-primary-line)] hover:!bg-[var(--studio-surface-hover)] hover:!text-[var(--studio-ink)] focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-[var(--studio-primary-line)] ${spanFullRow ? "col-span-2" : ""}`}
                                icon={providerIcon(provider)}
                                loading={preparingProviderId === provider.providerId}
                                disabled={Boolean(preparingProviderId)}
                                onClick={() => void startLogin(provider)}
                            >
                                <span className="truncate">{provider.displayName}</span>
                            </Button>
                        );
                    })}
                </div>
            </OAuth2LoginSection>
        );
    }

    return providerQuery.isError ? <OAuth2LoginSection><div className="text-center text-sm text-[var(--studio-muted)]">{translate("auth.thirdPartySignInUnavailable")}</div></OAuth2LoginSection> : null;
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

function providerIcon(provider: OAuth2ProviderInfo) {
    const iconPath = oauth2ProviderIconPath(provider.providerId);
    return iconPath
        ? <img src={iconPath} alt="" aria-hidden="true" className="size-5 shrink-0" />
        : <LogIn className="size-4" aria-hidden="true" />;
}
