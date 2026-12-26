"use client";

import { useTeamStore } from "@/features/team/stores/use-team-store";
import { translateMessage as translate } from "@/features/locale/translate";
import { getAuthToken, useUserStore } from "@/features/auth/stores/use-user-store";
import { type ApiResponse, requestServer, serverGet, serverPost } from "@/services/api/server-request";

export type GenerationStyleType = "image" | "video";

export type SkillMode = "workflow" | "rule";

export type SkillType = "image" | "video" | "canvas" | "general" | "canvasSettingGraph";

export type SkillOption = {
    id: number;
    name: string;
    description: string;
    targetType: SkillType;
    coverUrl: string;
    /** 服务端从技能提示词识别的视频工作流类型。 */
    workflowType?: string | null;
    /** 画布设定图技能的流程提示词快照。 */
    systemPrompt?: string;
    /** 技能默认生成比例。 */
    aspectRatio?: string;
    /** 技能模式：workflow主流程（单选互斥） | rule规则叠加（多选）。 */
    skillMode?: SkillMode;
};

export type SkillOptionListResponse = {
    skills: SkillOption[];
};

export type GenerationStyleSnapshot = {
    id: number;
    name: string;
    generationType: GenerationStyleType;
    stylePrompt: string;
};

export type GenerationStyleOption = {
    id: number;
    name: string;
    generationType: GenerationStyleType;
    thumbnailVersion?: string;
    coverUrl: string;
    category: string;
};

export type ServerGenerationStyle = GenerationStyleSnapshot & {
    thumbnailVersion?: string;
    coverRevision: string;
    coverUrl: string;
    category: string;
    status: number;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
};

export type GenerationStyleListResponse = {
    styles: ServerGenerationStyle[];
    total: number;
};

export type GenerationStyleOptionListResponse = {
    styles: GenerationStyleOption[];
};

// ---- 系统公告 ----

export type NotificationType = "announcement" | "banner";

export type BannerActionType = "trial" | "recharge";

export type SystemNotification = {
    id: number;
    title: string;
    content: string;
    imageUrl?: string | null;
    actionLabel?: string | null;
    targetPath?: string | null;
    targetModel?: string | null;
    notificationType?: NotificationType;
    bannerActionType?: BannerActionType | null;
    countdownEndAt?: string | null;
    priority: "normal" | "high";
    status: number;
    publishedAt?: string;
    read: boolean;
    createdAt: string;
};

// ---- 首页精选内容 ----

export type HomepageShowcase = {
    id: number;
    title: string;
    description: string;
    category: string;
    creatorName: string;
    mediaType: "image" | "video";
    mediaUrl: string;
    thumbnailUrl: string;
    targetType: "image" | "video" | "canvas" | "asset";
    targetPath: string;
    promptContent: string;
    sortOrder: number;
    status: number;
    createdAt?: string;
    updatedAt?: string;
};

export type HomepageShowcaseInput = {
    title: string;
    description?: string;
    category: string;
    creatorName: string;
    mediaType: HomepageShowcase["mediaType"];
    mediaUrl: string;
    thumbnailUrl?: string;
    targetType: HomepageShowcase["targetType"];
    targetPath?: string;
    promptContent?: string;
    sortOrder?: number;
    status?: number;
};

export function listHomepageShowcases(limit = 24) {
    return serverGet<{ items: HomepageShowcase[]; total: number }>(`/homepage/listShowcases?limit=${limit}`, { auth: Boolean(useUserStore.getState().token) });
}

export function listAdminHomepageShowcases() {
    return serverGet<{ items: HomepageShowcase[]; total: number }>("/admin/homepage/listShowcases");
}

export function createAdminHomepageShowcase(input: HomepageShowcaseInput) {
    return serverPost("/admin/homepage/createShowcase", input);
}

export function updateAdminHomepageShowcase(input: HomepageShowcaseInput & { id: number }) {
    return serverPost("/admin/homepage/updateShowcase", input);
}

export function updateAdminHomepageShowcaseStatus(id: number, status: number) {
    return serverPost("/admin/homepage/updateShowcaseStatus", { id, status });
}

export function deleteAdminHomepageShowcases(ids: number[]) {
    return serverPost("/admin/homepage/deleteShowcases", { ids });
}

// ---- 提示词库 ----

export type ServerPrompt = {
    id: number;
    title: string;
    coverUrl: string;
    prompt: string;
    tags: string[];
    category: string;
    githubUrl: string;
    preview: string;
    status?: number;
    sortOrder?: number;
    createdAt: string;
    updatedAt: string;
};

export type ServerPromptListResponse = {
    items: ServerPrompt[];
    tags: string[];
    categories: string[];
    total: number;
};

export type ServerPromptListParams = {
    keyword?: string;
    tag?: string[];
    category?: string;
    status?: number;
    page?: number;
    pageSize?: number;
};

export type ServerPromptInput = {
    id?: number;
    title: string;
    prompt: string;
    category: string;
    tags?: string[];
    coverUrl?: string;
    preview?: string;
    sourceUrl?: string;
    status?: number;
    sortOrder?: number;
};

export function listServerPrompts(params: ServerPromptListParams = {}) {
    return serverGet<ServerPromptListResponse>(`/prompt/listPrompts${promptQuery(params)}`);
}

export function listAdminPrompts(params: ServerPromptListParams = {}) {
    return serverGet<ServerPromptListResponse>(`/admin/prompt/listPrompts${promptQuery(params)}`);
}

export function createAdminPrompt(input: ServerPromptInput) {
    return serverPost("/admin/prompt/createPrompt", input);
}

export function updateAdminPrompt(input: ServerPromptInput & { id: number }) {
    return serverPost("/admin/prompt/updatePrompt", input);
}

export function updateAdminPromptStatus(id: number, status: number) {
    return serverPost("/admin/prompt/updatePromptStatus", { id, status });
}

export function deleteAdminPrompts(ids: number[]) {
    return serverPost("/admin/prompt/deletePrompts", { ids });
}

// ---- 图片和视频生成风格 ----

export function listGenerationStyles(generationType: GenerationStyleType) {
    return serverGet<GenerationStyleOptionListResponse>(`/style/listStyles?generationType=${encodeURIComponent(generationType)}`);
}

// ---- 图片和视频生成技能 ----

export function listSkills(targetType: SkillType) {
    return serverGet<SkillOptionListResponse>(`/skill/listSkills?targetType=${encodeURIComponent(targetType)}`);
}

export type SkillMarketCategory = "image" | "video" | "ecommerce" | "portrait" | "viralReplica";

export type SkillReviewStatus = "private" | "pending" | "published" | "rejected";

export type SkillUsageStep = {
    title: string;
    detail: string;
};

export type SkillMarketCard = {
    id: number;
    name: string;
    subtitle: string;
    description: string;
    category?: SkillMarketCategory | null;
    targetType: SkillType;
    coverUrl: string;
    aspectRatio?: string;
    workflowType?: string | null;
    authorName: string;
    official: boolean;
    favorited: boolean;
    skillMode?: SkillMode;
};

export type SkillPendingRevision = {
    name: string;
    subtitle: string;
    description: string;
    category?: SkillMarketCategory | null;
    targetType: SkillType;
    coverUrl: string;
    aspectRatio: string;
    audience: string;
    usageSteps: SkillUsageStep[];
    systemPrompt: string;
    workflowId?: string | null;
    skillMode?: SkillMode;
};

export type SkillMarketDetail = SkillMarketCard & {
    audience: string;
    usageSteps: SkillUsageStep[];
    status: number;
    reviewStatus: SkillReviewStatus;
    rejectReason: string;
    systemPrompt?: string | null;
    owned: boolean;
    related: SkillMarketCard[];
    workflowId?: string | null;
    revisionStatus?: string;
    revisionRejectReason?: string;
    pendingRevision?: SkillPendingRevision | null;
};

export type SkillMineCard = SkillMarketCard & {
    status: number;
    reviewStatus: SkillReviewStatus;
    rejectReason: string;
    owned: boolean;
    revisionStatus?: string;
};

export type SaveUserSkillInput = {
    id?: number;
    name: string;
    subtitle?: string;
    description?: string;
    category?: SkillMarketCategory | null;
    targetType: SkillType;
    skillMode?: SkillMode;
    systemPrompt: string;
    aspectRatio?: string;
    coverUrl?: string;
    audience?: string;
    usageSteps?: SkillUsageStep[];
    workflowId?: string | null;
};

export type ServerSkill = {
    id: number;
    name: string;
    description: string;
    targetType: SkillType;
    skillMode?: SkillMode;
    systemPrompt: string;
    aspectRatio?: string;
    coverUrl: string;
    status: number;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
    category?: string | null;
    subtitle?: string;
    audience?: string;
    usageSteps?: SkillUsageStep[];
    ownerUserId?: number | null;
    reviewStatus?: SkillReviewStatus;
    revisionStatus?: string;
    rejectReason?: string;
    authorName?: string;
    workflowId?: string | null;
};

export type ServerSkillListResponse = {
    skills: ServerSkill[];
    total: number;
};

export type ServerSkillListParams = {
    keyword?: string;
    targetType?: "all" | SkillType;
    status?: number;
    reviewStatus?: "all" | SkillReviewStatus;
    page?: number;
    pageSize?: number;
};

function skillQuery(params: ServerSkillListParams = {}) {
    const query = new URLSearchParams({ page: String(params.page || 1), pageSize: String(params.pageSize || 20) });
    if (params.keyword) query.set("keyword", params.keyword);
    if (params.targetType) query.set("targetType", params.targetType);
    if (params.status !== undefined) query.set("status", String(params.status));
    if (params.reviewStatus) query.set("reviewStatus", params.reviewStatus);
    return `?${query.toString()}`;
}

export function listAdminSkills(params: ServerSkillListParams = {}) {
    return serverGet<ServerSkillListResponse>(`/admin/skill/listSkills${skillQuery(params)}`);
}

export type ServerSkillInput = {
    id?: number;
    name: string;
    description?: string;
    targetType: SkillType;
    skillMode?: SkillMode;
    systemPrompt: string;
    aspectRatio?: string;
    coverUrl?: string;
    status?: number;
    sortOrder?: number;
    category?: string | null;
    subtitle?: string;
    audience?: string;
    usageSteps?: SkillUsageStep[];
    workflowId?: string | null;
};

export function createAdminSkill(input: Omit<ServerSkillInput, "id">) {
    return serverPost("/admin/skill/createSkill", input);
}

export function updateAdminSkill(input: ServerSkillInput & { id: number }) {
    return serverPost("/admin/skill/updateSkill", input);
}

export function updateAdminSkillStatus(id: number, status: number) {
    return serverPost("/admin/skill/updateSkillStatus", { id, status });
}

export function deleteAdminSkills(ids: number[]) {
    return serverPost("/admin/skill/deleteSkills", { ids });
}

export function reviewAdminSkill(input: { id: number; approved: boolean; reason?: string }) {
    return serverPost("/admin/skill/reviewSkill", input);
}

function skillMarketQuery(params: { category?: string; keyword?: string; tab?: string; page?: number; pageSize?: number } = {}) {
    const query = new URLSearchParams({ page: String(params.page || 1), pageSize: String(params.pageSize || 12) });
    if (params.category) query.set("category", params.category);
    if (params.keyword) query.set("keyword", params.keyword);
    if (params.tab) query.set("tab", params.tab);
    return `?${query.toString()}`;
}

export function listMarketSkills(params: { category?: string; keyword?: string; page?: number; pageSize?: number } = {}) {
    return serverGet<{ skills: SkillMarketCard[]; total: number }>(`/skill/listMarketSkills${skillMarketQuery(params)}`);
}

export function getSkillDetail(id: number) {
    return serverGet<SkillMarketDetail>(`/skill/getSkillDetail?id=${id}`);
}

export function listMySkills(params: { tab: "created" | "favorite"; keyword?: string; page?: number; pageSize?: number }) {
    return serverGet<{ skills: SkillMineCard[]; total: number }>(`/skill/listMySkills${skillMarketQuery(params)}`);
}

export function createUserSkill(input: SaveUserSkillInput) {
    return serverPost<SkillOption>("/skill/createSkill", input);
}

export function updateUserSkill(input: SaveUserSkillInput & { id: number }) {
    return serverPost("/skill/updateSkill", input);
}

export function deleteUserSkill(id: number) {
    return serverPost("/skill/deleteSkill", { id });
}

export function submitSkillReview(id: number) {
    return serverPost("/skill/submitSkillReview", { id });
}

export function withdrawSkill(id: number) {
    return serverPost("/skill/withdrawSkill", { id });
}

export function favoriteSkill(id: number) {
    return serverPost("/skill/favoriteSkill", { id });
}

export function unfavoriteSkill(id: number) {
    return serverPost("/skill/unfavoriteSkill", { id });
}

export type ServerGenerationStyleListParams = {
    keyword?: string;
    generationType?: "all" | GenerationStyleType;
    status?: number;
    page?: number;
    pageSize?: number;
};

function generationStyleQuery(params: ServerGenerationStyleListParams = {}) {
    const query = new URLSearchParams({ page: String(params.page || 1), pageSize: String(params.pageSize || 20) });
    if (params.keyword) query.set("keyword", params.keyword);
    if (params.generationType) query.set("generationType", params.generationType);
    if (params.status !== undefined) query.set("status", String(params.status));
    return `?${query.toString()}`;
}

export function listAdminGenerationStyles(params: ServerGenerationStyleListParams = {}) {
    return serverGet<GenerationStyleListResponse>(`/admin/style/listStyles${generationStyleQuery(params)}`);
}

export type ServerGenerationStyleInput = {
    id?: number;
    generationType: GenerationStyleType;
    name: string;
    stylePrompt: string;
    coverUrl?: string;
    coverThumbnail?: string;
    category: string;
    status?: number;
    sortOrder?: number;
};

export function createAdminGenerationStyle(input: Omit<ServerGenerationStyleInput, "id"> & { coverUrl: string }) {
    return serverPost("/admin/style/createStyle", input);
}

export function updateAdminGenerationStyle(input: ServerGenerationStyleInput & { id: number }) {
    return serverPost("/admin/style/updateStyle", input);
}

export function replaceAdminGenerationStyleCover(input: { id: number; coverRevision: string; coverUrl: string; coverThumbnail: string }) {
    return serverPost("/admin/style/replaceCover", input);
}

export async function readAdminGenerationStyleCover(style: Pick<ServerGenerationStyle, "id" | "coverRevision">) {
    const query = new URLSearchParams({ styleId: String(style.id), coverRevision: style.coverRevision });
    const response = await requestServer(`/admin/style/readCoverForCompression?${query}`, { method: "GET" });
    if (response.status === 204) return null;
    if (response.ok) return response.blob();
    const error = (await response.json().catch(() => null)) as ApiResponse<unknown> | null;
    throw new Error(error?.msg || translate("administration.failedToCompressStyleCover"));
}

export function getGenerationStyleCoverPreview(styleId: number, admin: boolean, signal: AbortSignal) {
    return serverGet<string>(`${admin ? "/admin" : ""}/style/getCoverPreview?styleId=${styleId}`, { signal });
}

const pendingStyleThumbnails = new Map<string, Promise<Blob | null>>();

export function getGenerationStyleThumbnail(styleId: number, version: string, admin: boolean) {
    const query = new URLSearchParams({ styleId: String(styleId), version });
    const path = `${admin ? "/admin" : ""}/style/getCoverThumbnail?${query}`;
    const key = JSON.stringify([path, useTeamStore.getState().team?.id, getAuthToken()]);
    const pending = pendingStyleThumbnails.get(key);
    if (pending) return pending;
    const request = requestServer(path, { method: "GET", cache: "default" })
        .then((response) => response.ok ? response.blob() : null)
        .finally(() => pendingStyleThumbnails.delete(key));
    pendingStyleThumbnails.set(key, request);
    return request;
}

export function updateAdminGenerationStyleStatus(id: number, status: number) {
    return serverPost("/admin/style/updateStyleStatus", { id, status });
}

export function deleteAdminGenerationStyles(ids: number[]) {
    return serverPost("/admin/style/deleteStyles", { ids });
}

export function listAdminNotifications(notificationType?: NotificationType) {
    const query = notificationType ? `?notificationType=${encodeURIComponent(notificationType)}` : "";
    return serverGet<{ notifications: SystemNotification[] }>(`/admin/notification/list${query}`);
}

export function createAdminNotification(input: {
    title?: string;
    content?: string;
    imageUrl?: string | null;
    actionLabel?: string | null;
    targetPath?: string | null;
    targetModel?: string | null;
    notificationType?: NotificationType;
    bannerActionType?: BannerActionType | null;
    countdownEndAt?: string | null;
    priority?: string;
}) {
    return serverPost("/admin/notification/create", input);
}

export function publishAdminNotification(id: number) {
    return serverPost(`/admin/notification/publish?id=${id}`, {});
}

export function deleteAdminNotification(id: number) {
    return serverPost(`/admin/notification/delete?id=${id}`, {});
}

export function updateAdminNotification(input: {
    id: number;
    title?: string;
    content?: string;
    imageUrl?: string | null;
    actionLabel?: string | null;
    targetPath?: string | null;
    targetModel?: string | null;
    notificationType?: NotificationType;
    bannerActionType?: BannerActionType | null;
    countdownEndAt?: string | null;
}) {
    return serverPost("/admin/notification/update", input);
}

export function listMyNotifications() {
    return serverGet<{ notifications: SystemNotification[] }>("/notification/list");
}

export function listPublishedBanners() {
    return serverGet<{ notifications: SystemNotification[] }>("/notification/listBanners", {
        auth: Boolean(useUserStore.getState().token),
    });
}

export function markNotificationRead(notificationId: number) {
    return serverPost("/notification/read", { notificationId });
}

export function markAllNotificationsRead() {
    return serverPost("/notification/markAllRead", {});
}

function promptQuery(params: ServerPromptListParams) {
    const query = new URLSearchParams();
    if (params.keyword) query.set("keyword", params.keyword);
    params.tag?.forEach((tag) => query.append("tag", tag));
    if (params.category) query.set("category", params.category);
    if (params.status !== undefined) query.set("status", String(params.status));
    if (params.page) query.set("page", String(params.page));
    if (params.pageSize) query.set("pageSize", String(params.pageSize));
    return query.size ? `?${query}` : "";
}
