"use client";

import type { CreditAmount } from "@/shared/lib/credit-amounts";
import type { ServerAiTaskStatus, ServerGenerationSource, ServerGenerationTaskType } from "@/services/api/server-ai-task";
import { serverGet, serverPost } from "@/services/api/server-request";

export type InvitationRewardSettings = {
    invitationRewardCredits: CreditAmount;
};

export type CreditSettings = {
    initialCredits: CreditAmount;
};

export type FirstPurchaseBonusSettings = {
    percent: CreditAmount;
};

export type FirstPurchaseBonusStatus = {
    /** 首充赠送比例，单位为百分数。 */
    percent: CreditAmount;
    /** 是否开启赠送（比例大于 0）。 */
    enabled: boolean;
    /** 当前账号是否仍享有赠送资格（首次付费前为 true）。 */
    eligible: boolean;
    /** 购买页弹窗是否已展示过。 */
    noticeSeen: boolean;
};

export type CreditBalance = {
    userId: number;
    creditBalance: CreditAmount;
};

export type ServerCreditDistributionItem = {
    name: string;
    consumedCredits: CreditAmount;
};

export type ServerCreditTrendItem = {
    period: string;
    consumedCredits: CreditAmount;
};

export type ServerCreditOverview = {
    generationTypeDistribution: ServerCreditDistributionItem[];
    modelDistribution: ServerCreditDistributionItem[];
    trend: ServerCreditTrendItem[];
};

export type ServerCreditTransactionType = "task_charge" | "task_requery_charge" | "token_charge" | "task_refund" | "admin_adjustment" | "card_redeem" | "initial_grant" | "invitation_reward" | "daily_check_in" | "credit_expired" | "storage_purchase" | "storage_adjustment" | "storage_charge" | "credit_purchase" | "first_purchase_bonus";

export type ServerCreditDirection = "add" | "spend";

export type ServerCreditSource = "image" | "video" | "audio" | "text" | "token_charge" | "task_refund" | "card_redeem" | "admin_adjustment" | "initial_grant" | "invitation_reward" | "daily_check_in" | "credit_expired" | "storage_purchase" | "storage_adjustment" | "storage_charge" | "credit_purchase" | "first_purchase_bonus";

export type ServerGiftImagePassSummary = {
    id: number;
    name: string;
    description: string;
    durationDays: number;
    dailyLimit: number;
    allowedModels: string[];
    maxResolution: string | null;
};

export type ServerCreditProduct = {
    id: number;
    credits: CreditAmount;
    bonusCredits: CreditAmount;
    totalCredits: CreditAmount;
    priceAmount: string;
    sortOrder: number;
    enabled: boolean;
    giftImagePassProductId?: number | null;
    giftImagePass?: ServerGiftImagePassSummary | null;
};

export type ServerCreditProductList = {
    products: ServerCreditProduct[];
    availablePaymentMethods?: string[];
};

export type ServerCreateCreditOrderResponse = {
    orderNo: string;
    paymentMethod: string;
    status: "pending" | "processing" | "paid" | "closed" | string;
    paymentUrl: string;
    priceAmount: string;
    expiresAt: string;
};

export type ServerCreditOrderStatus = {
    orderNo: string;
    credits: CreditAmount;
    /** 该订单实发的首充赠送积分，未获得时为 0。 */
    bonusCredits: CreditAmount;
    priceAmount: string;
    paymentMethod: string;
    status: "pending" | "processing" | "paid" | "closed" | string;
    paidAt: string | null;
    productType?: "credit" | "image_pass" | string | null;
    productName?: string | null;
};

export type ServerCreditOrderItem = {
    orderNo: string;
    credits: CreditAmount;
    priceAmount: string;
    paymentMethod: string;
    status: "pending" | "processing" | "paid" | "closed" | string;
    createdAt: string;
    expiresAt: string;
    paidAt: string | null;
    productType?: "credit" | "image_pass" | string | null;
    productName?: string | null;
};

export type ServerImagePassProduct = {
    id: number;
    name: string;
    description: string;
    priceAmount: string;
    durationDays: number;
    dailyLimit: number;
    allowedModels: string[];
    maxResolution: string | null;
    bonusCredits: CreditAmount;
    sortOrder: number;
    enabled: boolean;
};

export type ServerImagePassProductList = {
    products: ServerImagePassProduct[];
};

export type ServerUserImagePassStatus = {
    hasActivePass: boolean;
    passId: number | null;
    productId: number | null;
    productName: string | null;
    dailyLimit: number;
    usedToday: number;
    remainingToday: number;
    allowedModels: string[];
    maxResolution: string | null;
    startsAt: string | null;
    expiresAt: string | null;
    source: "purchase" | "admin_grant" | string | null;
    usageDate: string | null;
};

export type ServerAdminUserImagePassItem = {
    passId: number;
    userId: number;
    username: string;
    nickname: string | null;
    email: string;
    productId: number;
    productName: string;
    dailyLimit: number;
    usedToday: number;
    allowedModels: string[];
    maxResolution: string | null;
    status: "active" | "expired" | "revoked" | string;
    startsAt: string;
    expiresAt: string;
    source: "purchase" | "admin_grant" | string;
    lastOrderNo: string | null;
    remark: string | null;
    createdAt: string;
};

export type ServerAdminUserImagePassList = {
    items: ServerAdminUserImagePassItem[];
    total: number;
};

export type ServerCreditOrderList = {
    orders: ServerCreditOrderItem[];
};

export type ServerUserCreditTransaction = {
    id: number;
    transactionType: ServerCreditTransactionType;
    direction: ServerCreditDirection;
    generationType: ServerGenerationTaskType | null;
    model: string | null;
    generationSource: ServerGenerationSource | null;
    changeAmount: CreditAmount;
    reason: string;
    balanceAfter: CreditAmount;
    invitedUserId: number | null;
    createdAt: string;
    inputTokens?: number | null;
    outputTokens?: number | null;
    cachedTokens?: number | null;
    cacheWriteTokens?: number | null;
    tokenEstimated?: boolean | null;
};

export type ServerUserCreditTransactionList = {
    transactions: ServerUserCreditTransaction[];
    total: number;
};

export type ServerTaskRecord = {
    taskId: string;
    taskType: "image" | "video" | "audio";
    model: string;
    status: ServerAiTaskStatus;
    prompt: string;
    resolution: string | null;
    size: string | null;
    seconds: string | null;
    consumedCredits: CreditAmount;
    resultUrls: string[];
    /** 生成结果的媒体存储键，与 resultUrls 一一对应，取不到时为空串。 */
    storageKeys: string[];
    /** 列表缩略图地址，与 resultUrls 一一对应，图片取读取时缩放的小图、视频取封面，取不到时为空串。 */
    thumbnailUrls: string[];
    errorMessage: string | null;
    createdAt: string;
    completedAt: string | null;
};

export type ServerTaskRecordList = {
    records: ServerTaskRecord[];
    total: number;
};

export type ServerAdminTaskRecord = ServerTaskRecord & {
    userId: number;
    username: string | null;
    nickname: string | null;
    email: string | null;
    channelName?: string | null;
    referenceImageUrls?: string[];
    referenceVideoUrls?: string[];
    referenceAudioUrls?: string[];
    generationSource?: ServerGenerationSource | null;
};

export type ServerAdminTaskRecordList = {
    records: ServerAdminTaskRecord[];
    total: number;
};

export type ServerAdminCreditTransaction = ServerUserCreditTransaction & {
    userId: number;
    username: string;
    nickname: string | null;
    email: string;
};

export type ServerAdminCreditTransactionList = {
    transactions: ServerAdminCreditTransaction[];
    total: number;
};

export type ServerRevenueDistributionItem = {
    name: string;
    revenueAmount: string;
    orderCount: number;
};

export type ServerRevenueTrendItem = {
    period: string;
    revenueAmount: string;
};

export type ServerRevenueOverview = {
    /** 本期收入合计，单位元。 */
    totalRevenue: string;
    /** 本期已消耗金额，单位元（按个人钱包净消耗积分 ÷ 10 折算）。 */
    consumedAmount: string;
    /** 本期剩余金额，单位元（收入合计 - 已消耗金额）。 */
    remainingAmount: string;
    /** 本期已支付订单数。 */
    orderCount: number;
    /** 本期购买积分合计。 */
    baseCredits: CreditAmount;
    /** 本期商品赠送合计。 */
    bonusCredits: CreditAmount;
    /** 本期首充赠送合计。 */
    firstPurchaseBonusCredits: CreditAmount;
    /** 本期实际到账合计。 */
    totalCredits: CreditAmount;
    /** 支付方式收入分布。 */
    paymentMethodDistribution: ServerRevenueDistributionItem[];
    /** 按月收入趋势。 */
    trend: ServerRevenueTrendItem[];
};

export type ServerAdminRevenueRecord = {
    orderId: number;
    orderNo: string;
    userId: number;
    username: string;
    nickname: string | null;
    email: string;
    /** 下单时的商品基础积分。 */
    baseCredits: CreditAmount;
    /** 订单到账积分，含商品赠送。 */
    credits: CreditAmount;
    /** 商品赠送积分。 */
    bonusCredits: CreditAmount;
    /** 该订单带来的积分变动，含首充赠送。 */
    changeAmount: CreditAmount;
    /** 支付金额，单位元。 */
    priceAmount: string;
    paymentMethod: string;
    /** 到账后的余额快照，流水缺失时为空。 */
    balanceAfter: CreditAmount | null;
    paidAt: string;
    productType?: "credit" | "image_pass" | string | null;
    productName?: string | null;
};

export type ServerAdminRevenueRecordList = {
    records: ServerAdminRevenueRecord[];
    total: number;
};

export type ServerCheckInStatus = {
    today: string;
    checkedInToday: boolean;
    monthCheckedCount: number;
    monthCheckedDates: string[];
    dailyCredits: CreditAmount;
    todayCredits: CreditAmount;
};

export type ServerCheckInResult = {
    checkInDate: string;
    earnedCredits: CreditAmount;
    creditBalance: CreditAmount;
};

export type ServerCheckInRewardSettings = {
    checkInCredits: CreditAmount;
};

export type ServerRedeemCreditsResponse = {
    cardId: number;
    cardMasked: string;
    credits: CreditAmount;
    creditBalance: CreditAmount;
    redeemedAt: string;
};

export type ServerRedemptionRecord = {
    id: number;
    transactionId: number;
    cardCode: string;
    cardMasked: string;
    cardSuffix: string;
    credits: CreditAmount;
    balanceAfter: CreditAmount;
    redeemedAt: string;
};

export type ServerRedemptionRecordList = {
    records: ServerRedemptionRecord[];
    total: number;
};

export type ServerCreditCardBatch = {
    id: number;
    quantity: number;
    creditsPerCard: CreditAmount;
    redeemedCount: number;
    availableCount: number;
    createdByUserId: number;
    createdByName: string;
    createdByEmail: string;
    createdAt: string;
};

export type ServerCreditCardBatchList = {
    batches: ServerCreditCardBatch[];
    total: number;
};

export type ServerCreditCard = {
    id: number;
    batchId: number;
    code: string | null;
    codeMasked: string;
    codeSuffix: string;
    credits: CreditAmount;
    status: "available" | "redeemed";
    redeemedByUserId: number | null;
    redeemedByUsername: string | null;
    redeemedByNickname: string | null;
    redeemedByEmail: string | null;
    redeemedAt: string;
    createdAt: string;
    transactionId: number | null;
    balanceAfter: CreditAmount | null;
};

export type ServerCreditCardList = {
    cards: ServerCreditCard[];
    total: number;
};

export function getCreditSettings() {
    return serverGet<CreditSettings>("/config/credit/getCreditSettings");
}

export function updateCreditSettings(initialCredits: CreditAmount) {
    return serverPost<CreditSettings>("/config/credit/updateCreditSettings", { initialCredits });
}

export function getFirstPurchaseBonusSettings() {
    return serverGet<FirstPurchaseBonusSettings>("/config/credit/getFirstPurchaseBonusSettings");
}

export function updateFirstPurchaseBonusSettings(percent: CreditAmount) {
    return serverPost<FirstPurchaseBonusSettings>("/config/credit/updateFirstPurchaseBonusSettings", { percent });
}

export function getFirstPurchaseBonusStatus() {
    return serverGet<FirstPurchaseBonusStatus>("/payment/credit/getFirstPurchaseBonusStatus", { scope: "platform" });
}

export function acknowledgeFirstPurchaseBonus() {
    return serverPost<null>("/payment/credit/acknowledgeFirstPurchaseBonus", {}, { scope: "platform" });
}

export function listCreditProducts() {
    return serverGet<ServerCreditProductList>("/payment/credit/listProducts", { scope: "platform" });
}

export function createCreditPurchaseOrder(input: { productId: number; paymentMethod: string }) {
    return serverPost<ServerCreateCreditOrderResponse>("/payment/credit/createOrder", input, { scope: "platform" });
}

export function getCreditPurchaseOrderStatus(orderNo: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ orderNo });
    return serverGet<ServerCreditOrderStatus>(`/payment/credit/getOrderStatus?${query}`, { scope: "platform", signal });
}

export function getCreditPurchasePayment(orderNo: string, signal?: AbortSignal) {
    const query = new URLSearchParams({ orderNo });
    return serverGet<ServerCreateCreditOrderResponse>(`/payment/credit/getOrderPayment?${query}`, { scope: "platform", signal });
}

export function listCreditOrders(limit = 30, signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: String(limit) });
    return serverGet<ServerCreditOrderList>(`/payment/credit/listOrders?${query}`, { scope: "platform", signal });
}

export function cancelCreditOrder(orderNo: string) {
    return serverPost<ServerCreditOrderStatus>("/payment/credit/cancelOrder", { orderNo }, { scope: "platform" });
}

export function listAdminCreditProducts() {
    return serverGet<ServerCreditProduct[]>("/config/creditProduct/listCreditProducts", { scope: "platform" });
}

export function createAdminCreditProduct(input: { credits: CreditAmount; bonusCredits: CreditAmount; priceAmount: string; sortOrder: number; enabled: boolean; giftImagePassProductId?: number | null }) {
    return serverPost<ServerCreditProduct>("/config/creditProduct/createCreditProduct", input, { scope: "platform" });
}

export function updateAdminCreditProduct(input: { id: number; credits: CreditAmount; bonusCredits: CreditAmount; priceAmount: string; sortOrder: number; enabled: boolean; giftImagePassProductId?: number | null }) {
    return serverPost<ServerCreditProduct>("/config/creditProduct/updateCreditProduct", input, { scope: "platform" });
}

export function updateAdminCreditProductStatus(id: number, enabled: boolean) {
    return serverPost<ServerCreditProduct>("/config/creditProduct/updateCreditProductStatus", { id, enabled }, { scope: "platform" });
}

export function listImagePassProducts() {
    return serverGet<ServerImagePassProductList>("/payment/imagePass/listProducts", { scope: "platform" });
}

export function getMyImagePass(signal?: AbortSignal) {
    return serverGet<ServerUserImagePassStatus>("/payment/imagePass/getMyPass", { scope: "platform", signal });
}

export function createImagePassOrder(input: { productId: number; paymentMethod: string }) {
    return serverPost<ServerCreateCreditOrderResponse>("/payment/imagePass/createOrder", input, { scope: "platform" });
}

export function listAdminImagePassProducts() {
    return serverGet<ServerImagePassProduct[]>("/admin/imagePass/listProducts", { scope: "platform" });
}

export function createAdminImagePassProduct(input: {
    name: string;
    description: string;
    priceAmount: string;
    durationDays: number;
    dailyLimit: number;
    allowedModels: string[];
    maxResolution: string | null;
    bonusCredits: CreditAmount;
    sortOrder: number;
    enabled: boolean;
}) {
    return serverPost<ServerImagePassProduct>("/admin/imagePass/createProduct", input, { scope: "platform" });
}

export function updateAdminImagePassProduct(input: {
    id: number;
    name: string;
    description: string;
    priceAmount: string;
    durationDays: number;
    dailyLimit: number;
    allowedModels: string[];
    maxResolution: string | null;
    bonusCredits: CreditAmount;
    sortOrder: number;
    enabled: boolean;
}) {
    return serverPost<ServerImagePassProduct>("/admin/imagePass/updateProduct", input, { scope: "platform" });
}

export function updateAdminImagePassProductStatus(id: number, enabled: boolean) {
    return serverPost<ServerImagePassProduct>("/admin/imagePass/updateProductStatus", { id, enabled }, { scope: "platform" });
}

export function listAdminUserImagePasses(params: {
    userId?: number;
    status?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
}) {
    const query = new URLSearchParams({
        page: String(params.page ?? 1),
        pageSize: String(params.pageSize ?? 20),
    });
    if (params.userId !== undefined) query.set("userId", String(params.userId));
    if (params.status) query.set("status", params.status);
    if (params.keyword?.trim()) query.set("keyword", params.keyword.trim());
    return serverGet<ServerAdminUserImagePassList>(`/admin/imagePass/listUserPasses?${query}`, { scope: "platform" });
}

export function grantAdminUserImagePass(input: { userId: number; productId: number; durationDays?: number | null; remark?: string | null }) {
    return serverPost<ServerAdminUserImagePassItem>("/admin/imagePass/grantUserPass", input, { scope: "platform" });
}

export function extendAdminUserImagePass(input: { passId: number; extraDays: number; remark?: string | null }) {
    return serverPost<ServerAdminUserImagePassItem>("/admin/imagePass/extendUserPass", input, { scope: "platform" });
}

export function revokeAdminUserImagePass(input: { passId: number; remark?: string | null }) {
    return serverPost<ServerAdminUserImagePassItem>("/admin/imagePass/revokeUserPass", input, { scope: "platform" });
}

export function getInvitationRewardSettings() {
    return serverGet<InvitationRewardSettings>("/config/invitation/getInvitationRewardSettings");
}

export function updateInvitationRewardSettings(invitationRewardCredits: CreditAmount) {
    return serverPost<InvitationRewardSettings>("/config/invitation/updateInvitationRewardSettings", { invitationRewardCredits });
}

export function getCheckInRewardSettings() {
    return serverGet<ServerCheckInRewardSettings>("/config/checkIn/getCheckInRewardSettings");
}

export function updateCheckInRewardSettings(settings: ServerCheckInRewardSettings) {
    return serverPost<ServerCheckInRewardSettings>("/config/checkIn/updateCheckInRewardSettings", settings);
}

export function getCheckInStatus(month?: string) {
    const query = month ? `?${new URLSearchParams({ month })}` : "";
    return serverGet<ServerCheckInStatus>(`/checkIn/getCheckInStatus${query}`);
}

export function submitCheckIn() {
    return serverPost<ServerCheckInResult>("/checkIn/checkIn", {});
}

export function getCreditOverview(params: { startDate: string; endDate: string; generationType?: ServerGenerationTaskType; trendUnit: "day" | "month" }) {
    const query = new URLSearchParams({ startDate: params.startDate, endDate: params.endDate, trendUnit: params.trendUnit });
    if (params.generationType) query.set("generationType", params.generationType);
    return serverGet<ServerCreditOverview>(`/credit/getCreditOverview?${query}`);
}

export function listCreditTransactions(params: { startDate: string; endDate: string; direction?: ServerCreditDirection; source?: ServerCreditSource; excludeToken?: boolean; page: number; pageSize: number }) {
    const query = new URLSearchParams({
        startDate: params.startDate,
        endDate: params.endDate,
        page: String(params.page),
        pageSize: String(params.pageSize),
    });
    if (params.direction) query.set("direction", params.direction);
    if (params.source) query.set("source", params.source);
    if (params.excludeToken) query.set("excludeToken", "true");
    return serverGet<ServerUserCreditTransactionList>(`/credit/listCreditTransactions?${query}`);
}

export function listTaskRecords(params: { startDate: string; endDate: string; taskType?: "image" | "video" | "audio"; keyword?: string; page: number; pageSize: number }) {
    const query = new URLSearchParams({
        startDate: params.startDate,
        endDate: params.endDate,
        page: String(params.page),
        pageSize: String(params.pageSize),
    });
    if (params.taskType) query.set("taskType", params.taskType);
    if (params.keyword) query.set("keyword", params.keyword);
    return serverGet<ServerTaskRecordList>(`/credit/listTaskRecords?${query}`);
}

/** 查询管理员可见的全站图片与视频任务记录。 */
export function listAdminTaskRecords(params: { startDate: string; endDate: string; taskType?: "image" | "video" | "audio"; keyword?: string; page: number; pageSize: number }) {
    const query = new URLSearchParams({
        startDate: params.startDate,
        endDate: params.endDate,
        page: String(params.page),
        pageSize: String(params.pageSize),
    });
    if (params.taskType) query.set("taskType", params.taskType);
    if (params.keyword) query.set("keyword", params.keyword);
    return serverGet<ServerAdminTaskRecordList>(`/admin/credit/listTaskRecords?${query}`);
}

export function redeemCredits(cardCode: string) {
    return serverPost<ServerRedeemCreditsResponse>("/credit/redeemCredits", { cardCode });
}

export function listRedemptionRecords(params: { startDate?: string; endDate?: string; cardCode?: string; page: number; pageSize: number }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
    if (params.startDate) query.set("startDate", params.startDate);
    if (params.endDate) query.set("endDate", params.endDate);
    if (params.cardCode?.trim()) query.set("cardCode", params.cardCode.trim());
    return serverGet<ServerRedemptionRecordList>(`/credit/listRedemptionRecords?${query}`);
}

export function getAdminCreditOverview(params: { filterTeamId?: number; userId?: number; startDate: string; endDate: string; generationType?: ServerGenerationTaskType; trendUnit: "day" | "month" }) {
    const query = new URLSearchParams({ startDate: params.startDate, endDate: params.endDate, trendUnit: params.trendUnit });
    if (params.filterTeamId !== undefined) query.set("filterTeamId", String(params.filterTeamId));
    if (params.userId !== undefined) query.set("userId", String(params.userId));
    if (params.generationType) query.set("generationType", params.generationType);
    return serverGet<ServerCreditOverview>(`/admin/credit/getCreditOverview?${query}`);
}

export function listAdminCreditTransactions(params: { filterTeamId?: number; userId?: number; startDate: string; endDate: string; direction?: ServerCreditDirection; source?: ServerCreditSource; keyword?: string; excludeToken?: boolean; page: number; pageSize: number }) {
    const query = new URLSearchParams({
        startDate: params.startDate,
        endDate: params.endDate,
        page: String(params.page),
        pageSize: String(params.pageSize),
    });
    if (params.filterTeamId !== undefined) query.set("filterTeamId", String(params.filterTeamId));
    if (params.userId !== undefined) query.set("userId", String(params.userId));
    if (params.direction) query.set("direction", params.direction);
    if (params.source) query.set("source", params.source);
    if (params.keyword) query.set("keyword", params.keyword);
    if (params.excludeToken) query.set("excludeToken", "true");
    return serverGet<ServerAdminCreditTransactionList>(`/admin/credit/listCreditTransactions?${query}`);
}

export function getAdminRevenueOverview(params: { userId?: number; startDate: string; endDate: string }) {
    const query = new URLSearchParams({ startDate: params.startDate, endDate: params.endDate });
    if (params.userId !== undefined) query.set("userId", String(params.userId));
    return serverGet<ServerRevenueOverview>(`/admin/credit/getRevenueOverview?${query}`);
}

export function listAdminRevenueRecords(params: { userId?: number; startDate: string; endDate: string; page: number; pageSize: number }) {
    const query = new URLSearchParams({
        startDate: params.startDate,
        endDate: params.endDate,
        page: String(params.page),
        pageSize: String(params.pageSize),
    });
    if (params.userId !== undefined) query.set("userId", String(params.userId));
    return serverGet<ServerAdminRevenueRecordList>(`/admin/credit/listRevenueRecords?${query}`);
}

export function generateCreditCards(input: { quantity?: number; creditsPerCard: CreditAmount }) {
    return serverPost<{ batchId: number; quantity: number; creditsPerCard: CreditAmount; cardCodes: string[]; createdAt: string }>("/admin/credit/generateCreditCards", input);
}

export function listCreditCardBatches(params: { page: number; pageSize: number }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
    return serverGet<ServerCreditCardBatchList>(`/admin/credit/listCreditCardBatches?${query}`);
}

export function listCreditCards(params: { batchId?: number; status?: "available" | "redeemed"; cardCode?: string; redeemedUserKeyword?: string; includeCode?: boolean; page: number; pageSize: number }) {
    const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize), includeCode: String(params.includeCode === true) });
    if (params.batchId !== undefined) query.set("batchId", String(params.batchId));
    if (params.status) query.set("status", params.status);
    if (params.cardCode?.trim()) query.set("cardCode", params.cardCode.trim());
    if (params.redeemedUserKeyword?.trim()) query.set("redeemedUserKeyword", params.redeemedUserKeyword.trim());
    return serverGet<ServerCreditCardList>(`/admin/credit/listCreditCards?${query}`);
}
