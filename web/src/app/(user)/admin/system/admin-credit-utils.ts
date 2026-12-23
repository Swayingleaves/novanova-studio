type AdminCreditUser = {
    username: string;
    nickname: string | null;
    email: string;
    remark?: string | null;
};

type AdminCreditFilters = {
    userId?: number;
    startDate: string;
    endDate: string;
    generationType?: "image" | "video" | "audio" | "text";
};

/**
 * 获取管理员积分筛选的稳定查询键参数。
 *
 * @param filters 管理员积分筛选条件
 * @return 查询键参数
 */
export function adminCreditFilterKey(filters: AdminCreditFilters) {
    return [filters.userId ?? null, filters.startDate, filters.endDate, filters.generationType ?? null] as const;
}

/**
 * 为管理后台展示的用户名或昵称追加备注，格式为 `名称(备注)`。
 */
export function formatAdminUserName(name: string, remark?: string | null): string {
    const base = name.trim();
    if (!base) return "";
    const trimmedRemark = remark?.trim();
    return trimmedRemark ? `${base}(${trimmedRemark})` : base;
}

/**
 * 将用户展示名拆分为基础名称与括号备注部分，便于前端对 `(备注)` 应用浅色弱化样式。
 */
export function splitAdminUserRemark(name?: string | null, remark?: string | null): { base: string; remarkText: string | null } {
    const trimmedName = name?.trim() ?? "";
    if (!trimmedName) return { base: "", remarkText: null };

    const trimmedRemark = remark?.trim();
    if (trimmedRemark) {
        return { base: trimmedName, remarkText: `(${trimmedRemark})` };
    }

    const match = trimmedName.match(/^(.+?)\(([^()]{1,20})\)$/);
    if (match) {
        return { base: match[1], remarkText: `(${match[2]})` };
    }
    return { base: trimmedName, remarkText: null };
}

/**
 * 获取管理员界面中的用户展示文案（有备注时自动附带 `(备注)`）。
 *
 * @param user 用户基础信息
 * @return 用户展示文案
 */
export function adminCreditUserLabel(user: AdminCreditUser) {
    const base = user.nickname || user.username || user.email;
    return formatAdminUserName(base, user.remark);
}
