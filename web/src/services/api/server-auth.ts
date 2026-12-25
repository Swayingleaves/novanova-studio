"use client";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import { type ServerUserProfile } from "@/features/auth/stores/use-user-store";
import { serverGet, serverPost, type ServerRequestOptions } from "@/services/api/server-request";
import type { CreditBalance } from "@/services/api/server-credits";

export type AuthResponse = {
    token: string;
    tokenType: string;
    expiresAt: string;
    user: ServerUserProfile;
};

export type OAuth2ProviderInfo = {
    providerId: string;
    displayName: string;
    authorizationPath: string;
};

export type OAuth2ProviderListResponse = {
    providers: OAuth2ProviderInfo[];
};

export type OAuth2AuthorizationPreparation = {
    authorizationPath: string;
};

/** 首次第三方登录待绑定邮箱的账号摘要 */
export type OAuth2PendingBindingInfo = {
    providerId: string;
    displayName: string;
    nickname: string;
    avatar: string;
};

/** 当前用户已关联的第三方账号摘要 */
export type OAuth2LinkedIdentity = {
    providerId: string;
    displayName: string;
    nickname: string;
    avatar: string;
    linkedAt: string;
};

/** 已关联第三方账号列表响应 */
export type OAuth2LinkedIdentityListResponse = {
    identities: OAuth2LinkedIdentity[];
};

export type InvitationInfo = {
    invitationCode: string;
};

export type UserListResponse = {
    users: ServerUserProfile[];
    total: number;
};

/** 平台管理员查看的用户资料、登录关联和累计统计。 */
export type AdminUserDetail = {
    user: ServerUserProfile;
    registeredAt: string;
    linkedIdentities: OAuth2LinkedIdentity[];
    statistics: {
        rechargeAmount: string;
        imagePassAmount: string;
        totalPaidAmount: string;
        consumedCredits: CreditAmount;
        imageTaskCount: number;
        videoTaskCount: number;
        invitedUserCount: number;
    };
};

export type UserStatisticsResponse = {
    totalUsers: number;
    monthlyNewUsers: number;
    dailyNewUsers: number;
    onlineUsers: number;
};

/** 用户增长趋势的单日数据，totalUsers 为截至当日结束的累计用户数。 */
export type UserTrendPoint = {
    date: string;
    newUsers: number;
    totalUsers: number;
};

/** 用户增长趋势，points 按日期升序、缺失日期已补零。 */
export type UserTrendResponse = {
    startDate: string;
    endDate: string;
    totalUsers: number;
    newUsers: number;
    points: UserTrendPoint[];
};

/** 平台 OAuth 渠道配置，配置由管理后台维护，替代 .env 中的固定配置。 */
export type OAuthProviderInfo = {
    /** 渠道标识，例如 google、linuxDo。 */
    provider: string;
    /** 渠道展示名称。 */
    displayName: string;
    /** 是否启用该渠道登录。 */
    enabled: boolean;
    /** OAuth 客户端 ID。 */
    clientId: string;
    /** OAuth 客户端密钥，保存后由服务端按需返回。 */
    clientSecret: string;
    /** OAuth 回调地址，需要与第三方平台登记地址一致。 */
    redirectUri: string;
    /** 服务端回调路径，用于按当前域名拼出默认回调地址。 */
    callbackPath: string;
};

/** OAuth 渠道列表响应。 */
export type OAuthProviderListResponse = {
    providers: OAuthProviderInfo[];
};

/** 更新 OAuth 渠道配置的请求体。 */
export type OAuthProviderUpdateInput = Pick<OAuthProviderInfo, "provider" | "enabled" | "clientId" | "clientSecret" | "redirectUri">;

/** 平台标准 OAuth2 登录渠道配置，由管理后台维护并支持多渠道路由。 */
export type StandardOAuthProviderInfo = {
    /** 渠道标识，由管理后台创建时生成，创建后不可修改。 */
    provider: string;
    /** 渠道展示名称，展示在管理后台与登录页。 */
    displayName: string;
    /** 是否启用该登录渠道。 */
    enabled: boolean;
    /** OAuth2 客户端 ID。 */
    clientId: string;
    /** OAuth2 客户端密钥明文，仅管理员接口返回。 */
    clientSecret: string;
    /** 完整回调地址，路径必须是该渠道的回调路径。 */
    redirectUri: string;
    /** 服务端回调路径，由渠道标识拼接，只读展示。 */
    callbackPath: string;
    /** OAuth2 授权端点。 */
    authorizationUri: string;
    /** OAuth2 令牌端点。 */
    tokenUri: string;
    /** OAuth2 用户信息端点。 */
    userInfoUri: string;
    /** 授权范围，空格分隔，不支持 openid。 */
    scopes: string;
    /** 令牌端点的客户端认证方式。 */
    clientAuthenticationMethod: "client_secret_basic" | "client_secret_post";
    /** 用户信息接口中的用户标识字段名。 */
    userNameAttribute: string;
    /** 用户信息接口中的邮箱字段名。 */
    emailAttribute: string;
    /** 用户信息接口中的昵称字段名。 */
    nicknameAttribute: string;
    /** 用户信息接口中的头像字段名。 */
    avatarAttribute: string;
};

/** 新增或更新标准 OAuth2 渠道的请求体，callbackPath 由服务端生成。 */
export type StandardOAuthProviderInput = Omit<StandardOAuthProviderInfo, "callbackPath">;

/** 标准 OAuth2 渠道列表响应。 */
export type StandardOAuthProviderListResponse = {
    providers: StandardOAuthProviderInfo[];
};

/** 对外 OAuth2 授权客户端，供其他系统使用本站账号登录。 */
export type OAuthClientInfo = {
    /** 服务端生成的客户端标识。 */
    clientId: string;
    /** 应用名称。 */
    displayName: string;
    /** 是否允许该客户端发起授权。 */
    enabled: boolean;
    /** 客户端密钥明文，仅管理员接口返回。 */
    clientSecret: string;
    /** 允许的回调地址。 */
    redirectUris: string[];
    /** 应用图标读地址，未配置时为空。 */
    logoUrl: string;
    /** 应用图标的媒体存储键，未配置时为空。 */
    logoStorageKey: string;
    /** 授权页展示文字，未配置时为空。 */
    displayContent: string;
};

/** 对外授权客户端列表响应。 */
export type OAuthClientListResponse = {
    clients: OAuthClientInfo[];
};

/** 新增对外授权客户端的请求体。 */
export type OAuthClientCreateInput = Pick<OAuthClientInfo, "displayName" | "enabled" | "redirectUris" | "logoStorageKey" | "displayContent">;

/** 更新对外授权客户端的请求体。 */
export type OAuthClientUpdateInput = Pick<OAuthClientInfo, "clientId" | "displayName" | "enabled" | "redirectUris" | "logoStorageKey" | "displayContent">;

/** 授权确认页展示的应用信息。 */
export type OAuthAuthorizationRequestView = {
    displayName: string;
    scope: string;
    /** 应用图标读地址，未配置时为空。 */
    logoUrl: string;
    /** 授权页展示文字，未配置时为空。 */
    displayContent: string;
};

/** 同意或拒绝授权后的外部回调地址。 */
export type OAuthAuthorizationDecision = {
    redirectUrl: string;
};

export function sendEmailCode(email: string) {
    return serverPost("/auth/sendEmailCode", { email }, { auth: false });
}

export function registerByEmail(input: { email: string; code: string; password: string; nickname?: string; invitationCode?: string; username?: string }) {
    return serverPost<AuthResponse>("/auth/register", input, { auth: false });
}

export function loginByAccount(input: { account: string; password: string }) {
    return serverPost<AuthResponse>("/auth/login", input, { auth: false });
}

export function requestPasswordReset(email: string) {
    return serverPost("/auth/requestPasswordReset", { email }, { auth: false });
}

export function resetPassword(input: { token: string; newPassword: string }) {
    return serverPost("/auth/resetPassword", input, { auth: false });
}

export function listOAuth2Providers() {
    return serverGet<OAuth2ProviderListResponse>("/auth/oauth/listProviders", { auth: false });
}

export function prepareOAuth2Authorization(providerId: string, invitationCode?: string) {
    return serverPost<OAuth2AuthorizationPreparation>("/auth/oauth/prepareAuthorization", { providerId, invitationCode }, { auth: false });
}

export function exchangeOAuth2LoginCode(loginCode: string) {
    return serverPost<AuthResponse>("/auth/oauth/exchangeLoginCode", { loginCode }, { auth: false });
}

export function getOAuth2PendingBinding(bindToken: string) {
    return serverPost<OAuth2PendingBindingInfo>("/auth/oauth/getPendingBinding", { bindToken }, { auth: false });
}

export function sendOAuth2BindingEmailCode(input: { bindToken: string; email: string }) {
    return serverPost("/auth/oauth/sendBindingEmailCode", input, { auth: false });
}

export function completeOAuth2EmailBinding(input: { bindToken: string; email: string; code: string }) {
    return serverPost<AuthResponse>("/auth/oauth/completeEmailBinding", input, { auth: false });
}

export function logoutCurrentUser() {
    return serverPost("/auth/logout", {});
}

export function sendAuthHeartbeat() {
    return serverPost("/auth/heartbeat", {});
}

export function acknowledgeWelcome() {
    return serverPost("/auth/acknowledgeWelcome", {});
}

export function completeOnboarding(version: number) {
    return serverPost("/auth/completeOnboarding", { version });
}

export function completeCreationTour(version: number) {
    return serverPost("/auth/completeCreationTour", { version });
}

export function getCurrentUserInfo(options?: ServerRequestOptions) {
    return serverGet<ServerUserProfile>("/auth/userInfo", options);
}

export function listLinkedIdentities() {
    return serverGet<OAuth2LinkedIdentityListResponse>("/auth/listLinkedIdentities");
}

export function unlinkIdentity(providerId: string) {
    return serverPost("/auth/unlinkIdentity", { providerId });
}

export function getInvitationInfo() {
    return serverGet<InvitationInfo>("/invitation/getInvitationInfo");
}

export function updateCurrentUserProfile(input: Pick<ServerUserProfile, "username" | "nickname" | "avatar">) {
    return serverPost<ServerUserProfile>("/auth/updateUserProfile", input);
}

export function changeCurrentUserPassword(input: { currentPassword: string; newPassword: string }) {
    return serverPost("/auth/changePassword", input);
}

/** 完成登录后强制修改密码（无需重复输入临时密码）。 */
export function completeForcedPasswordChange(input: { newPassword: string }) {
    return serverPost<ServerUserProfile>("/auth/completeForcedPasswordChange", input);
}

export function sendBindEmailCode(email: string) {
    return serverPost("/auth/sendBindEmailCode", { email });
}

export function bindCurrentUserEmail(input: { email: string; code: string }) {
    return serverPost<ServerUserProfile>("/auth/bindEmail", input);
}

export function listServerUsers(params: { page: number; pageSize: number; filterTeamId?: number; keyword?: string; userId?: string; role?: string; status?: number; createdAfter?: string; createdBefore?: string }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
    if (params.filterTeamId !== undefined) query.set("filterTeamId", String(params.filterTeamId));
    if (params.keyword) query.set("keyword", params.keyword);
    if (params.userId) query.set("userId", params.userId);
    if (params.role) query.set("role", params.role);
    if (params.status !== undefined) query.set("status", String(params.status));
    if (params.createdAfter) query.set("createdAfter", params.createdAfter);
    if (params.createdBefore) query.set("createdBefore", params.createdBefore);
    return serverGet<UserListResponse>(`/admin/user/listUsers?${query}`);
}

/** 仅打开用户详情时查询，切换目标或关闭弹窗时可取消请求。 */
export function getServerUserDetail(userId: number, signal?: AbortSignal) {
    return serverGet<AdminUserDetail>(`/admin/user/getUserDetail?userId=${userId}`, { signal });
}

export function getServerUserStatistics(filterTeamId?: number) {
    return serverGet<UserStatisticsResponse>(`/admin/user/getUserStatistics${filterTeamId === undefined ? "" : `?filterTeamId=${filterTeamId}`}`);
}

/** 查询用户数量与每日增量趋势，日期为 yyyy-MM-dd。 */
export function getServerUserTrend(startDate: string, endDate: string, filterTeamId?: number) {
    const params = new URLSearchParams({ startDate, endDate });
    if (filterTeamId !== undefined) params.set("filterTeamId", String(filterTeamId));
    return serverGet<UserTrendResponse>(`/admin/user/getUserTrend?${params.toString()}`);
}

export function updateServerUserStatus(userId: number, status: number) {
    return serverPost("/admin/user/updateUserStatus", { userId, status });
}

export function updateServerUserRole(userId: number, role: "user" | "admin") {
    return serverPost("/admin/user/updateUserRole", { userId, role });
}

export function updateServerUserRemark(userId: number, remark: string) {
    return serverPost("/admin/user/updateUserRemark", { userId, remark });
}

export function adminCreateUser(input: { account: string; password: string; nickname?: string; role?: string }) {
    return serverPost("/admin/user/createUser", input);
}

/** 单条接口访问日志 */
export type ServerApiLog = {
    id: number;
    httpMethod: string;
    requestPath: string;
    clientIp: string;
    userId: number | null;
    statusCode: number;
    success: boolean;
    hasError: boolean;
    errorContent: string | null;
    requestBody: string | null;
    durationMs: number;
    createdAt: string;
};

/** 接口访问日志列表 */
export type ServerApiLogList = { logs: ServerApiLog[]; total: number };

export function listAdminApiLogs(params: { page: number; pageSize: number; keyword?: string; result?: "success" | "error" }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
    if (params.keyword?.trim()) query.set("keyword", params.keyword.trim());
    if (params.result) query.set("result", params.result);
    return serverGet<ServerApiLogList>(`/admin/apiLog/listApiLogs?${query}`);
}

/** 单条 IP 黑名单规则 */
export type ServerIpBlacklistRule = {
    id: number;
    ipRule: string;
    enabled: boolean;
    expiresAt: string | null;
    remark: string;
    createdBy: number | null;
    createdAt: string;
    updatedAt: string;
};

/** IP 黑名单分页响应 */
export type ServerIpBlacklistList = { rules: ServerIpBlacklistRule[]; total: number };

export function listAdminIpBlacklist(params: { page: number; pageSize: number; keyword?: string; enabled?: boolean }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
    if (params.keyword?.trim()) query.set("keyword", params.keyword.trim());
    if (typeof params.enabled === "boolean") query.set("enabled", String(params.enabled));
    return serverGet<ServerIpBlacklistList>(`/admin/ipBlacklist/listRules?${query}`);
}

export function createAdminIpBlacklistRule(input: { ipRule: string; enabled?: boolean; expiresAt?: string | null; remark?: string }) {
    return serverPost<ServerIpBlacklistRule>("/admin/ipBlacklist/createRule", input);
}

export function updateAdminIpBlacklistRule(input: { id: number; ipRule: string; enabled: boolean; expiresAt?: string | null; remark?: string }) {
    return serverPost<ServerIpBlacklistRule>("/admin/ipBlacklist/updateRule", input);
}

export function deleteAdminIpBlacklistRule(id: number) {
    return serverPost<void>("/admin/ipBlacklist/deleteRule", { id });
}

export function adjustServerUserCredits(input: { userId: number; changeAmount: CreditAmount; reason: string }) {
    return serverPost<CreditBalance>("/admin/user/adjustUserCredits", input);
}

export type TemporaryPasswordResetResult = {
    temporaryPassword: string;
};

export function resetServerUserPassword(input: { userId: number }) {
    return serverPost<TemporaryPasswordResetResult>("/admin/user/resetUserPassword", input);
}

export function unlockServerUserPassword(userId: number) {
    return serverPost("/admin/user/unlockUserPassword", { userId });
}

export function listOAuthProviders() {
    return serverGet<OAuthProviderListResponse>("/config/oauth/listOAuthProviders");
}

export function updateOAuthProvider(input: OAuthProviderUpdateInput) {
    return serverPost<OAuthProviderInfo>("/config/oauth/updateOAuthProvider", input);
}

export function listStandardOAuthProviders() {
    return serverGet<StandardOAuthProviderListResponse>("/config/oauth/listStandardOAuthProviders");
}

export function createStandardOAuthProvider(input: StandardOAuthProviderInput) {
    return serverPost<StandardOAuthProviderInfo>("/config/oauth/createStandardOAuthProvider", input);
}

export function updateStandardOAuthProvider(input: StandardOAuthProviderInput) {
    return serverPost<StandardOAuthProviderInfo>("/config/oauth/updateStandardOAuthProvider", input);
}

export function deleteStandardOAuthProvider(provider: string) {
    return serverPost("/config/oauth/deleteStandardOAuthProvider", { provider });
}

export function listOAuthClients() {
    return serverGet<OAuthClientListResponse>("/config/oauth/listOAuthClients");
}

export function createOAuthClient(input: OAuthClientCreateInput) {
    return serverPost<OAuthClientInfo>("/config/oauth/createOAuthClient", input);
}

export function updateOAuthClient(input: OAuthClientUpdateInput) {
    return serverPost<OAuthClientInfo>("/config/oauth/updateOAuthClient", input);
}

export function resetOAuthClientSecret(clientId: string) {
    return serverPost<OAuthClientInfo>("/config/oauth/resetOAuthClientSecret", { clientId });
}

export function deleteOAuthClient(clientId: string) {
    return serverPost("/config/oauth/deleteOAuthClient", { clientId });
}

export function getOAuthAuthorizationRequest(requestId: string) {
    return serverGet<OAuthAuthorizationRequestView>(`/oauth/getAuthorizationRequest?requestId=${encodeURIComponent(requestId)}`, { auth: false, scope: "platform" });
}

export function approveOAuthAuthorization(requestId: string) {
    return serverPost<OAuthAuthorizationDecision>("/oauth/approveAuthorization", { requestId }, { scope: "platform" });
}

export function denyOAuthAuthorization(requestId: string) {
    return serverPost<OAuthAuthorizationDecision>("/oauth/denyAuthorization", { requestId }, { scope: "platform" });
}
