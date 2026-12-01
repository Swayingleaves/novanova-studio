"use client";

import { splitAdminUserRemark } from "../admin-credit-utils";

/** 管理后台用户展示名称，将括号内的备注部分以浅色弱化样式呈现（如 `admin(老板)`）。 */
export function AdminUserLabel({ name, remark }: { name?: string | null; remark?: string | null }) {
    const { base, remarkText } = splitAdminUserRemark(name, remark);
    if (!base) return <>-</>;
    return (
        <>
            <span>{base}</span>
            {remarkText ? <span className="font-normal text-[var(--studio-muted)]">{remarkText}</span> : null}
        </>
    );
}
