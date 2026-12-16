
import { translateMessage as translate } from "@/features/locale/translate";
import { resolveAuthenticationRedirect } from "./authentication-path";
import { parseSpacePath } from "@/features/team/space-path";
const OAUTH2_REDIRECT_SESSION_KEY = "novanova:oauth2:redirect:v1";

const WECHAT_TERMS_PENDING_KEY = "novanova:oauth2:wechatTermsPending";

const OAUTH2_ERROR_MESSAGES: Record<string, string> = {
    get accessDenied() { return translate("auth.thirdPartyAuthorizationCanceled"); },
    get accountInactive() { return translate("auth.thirdPartyAccountIsNotActive"); },
    get accountDisabled() { return translate("auth.yourLocalAccountIsDisabled"); },
    get accountAlreadyBound() { return translate("auth.thisAccountIsAlreadyLinkedToAnotherIdentityFrom"); },
    get accountUnavailable() { return translate("auth.thisAccountCannotSignInRightNow"); },
    get emailUnavailable() { return translate("auth.noUsableEmailFromProviderSignInUnavailable"); },
    get emailUnverified() { return translate("auth.thirdPartyEmailIsUnverifiedSignInUnavailable"); },
    get emailSuffixNotAllowed() { return translate("auth.emailSuffixNotAllowed"); },
    get providerIdentityUnavailable() { return translate("auth.cannotReadThirdPartyIdentity"); },
    get providerProfileInvalid() { return translate("auth.thirdPartyProfileExceedsFieldLimits"); },
    get providerUnavailable() { return translate("auth.thisSignInProviderIsDisabled"); },
    get invitationContextExpired() { return translate("auth.invitationAuthorizationExpiredSignInFromTheInvitationAgain"); },
    get invitationContextInvalid() { return translate("auth.invalidInvitationAuthorizationSignInFromTheInvitationAgain"); },
    get authorizationFailed() { return translate("auth.authorizationFailedTryAgain"); },
};

/** 校验站内重定向目标，拒绝外部地址和认证页面循环跳转。 */
export function safeAuthRedirect(value: string | null | undefined) {
    try { return resolveAuthenticationRedirect(value, null); }
    catch { return "/"; }
}

/** 保存OAuth2登录完成后的站内跳转目标。 */
export function storeOAuth2Redirect(value: string | null | undefined, weChatTermsPending = false) {
    if (typeof window === "undefined") return false;
    try {
        window.sessionStorage.setItem(OAUTH2_REDIRECT_SESSION_KEY, resolveAuthenticationRedirect(value, parseSpacePath(window.location.pathname).teamSlug));
        if (weChatTermsPending) window.sessionStorage.setItem(WECHAT_TERMS_PENDING_KEY, "1");
        else window.sessionStorage.removeItem(WECHAT_TERMS_PENDING_KEY);
        return true;
    } catch {
        return false;
    }
}

/** 微信可直接扫码，未在扫码页勾选时需要在回调页先确认协议。 */
export function isWeChatTermsPending() {
    return window.sessionStorage.getItem(WECHAT_TERMS_PENDING_KEY) === "1";
}

/** 读取并清除OAuth2登录完成后的站内跳转目标。 */
export function consumeOAuth2Redirect() {
    if (typeof window === "undefined") return "/";
    let value: string | null;
    try {
        value = window.sessionStorage.getItem(OAUTH2_REDIRECT_SESSION_KEY);
        window.sessionStorage.removeItem(OAUTH2_REDIRECT_SESSION_KEY);
        window.sessionStorage.removeItem(WECHAT_TERMS_PENDING_KEY);
    } catch {
        return null;
    }
    return resolveAuthenticationRedirect(value, null);
}

/** 将服务端固定OAuth2错误码转换为中文提示。 */
export function oauth2ErrorMessage(errorCode: string | null | undefined) {
    if (!errorCode) return translate("auth.oAuth2SignInFailedTryAgain");
    return OAUTH2_ERROR_MESSAGES[errorCode] || translate("auth.oAuth2SignInFailedTryAgain");
}
