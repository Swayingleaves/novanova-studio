package com.novanovastudio.common;

/**
 * 管理后台用户展示名格式化工具。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-01 22:26:00
 */
public final class AdminUserDisplay {

    private AdminUserDisplay() {
    }

    /**
     * 为管理后台展示的用户名或昵称追加备注，格式为 {@code 名称(备注)}。
     *
     * @param displayName 基础展示名称（可空）
     * @param remark      管理员备注（可空）
     * @return 追加备注后的展示文案；若无备注或基础名称为空则返回原值
     */
    public static String withRemark(String displayName, String remark) {
        if (displayName == null || displayName.isBlank()) {
            return displayName;
        }
        if (remark == null) {
            return displayName;
        }
        String trimmedRemark = remark.trim();
        if (trimmedRemark.isEmpty()) {
            return displayName;
        }
        return displayName + "(" + trimmedRemark + ")";
    }
}
