"use client";

import { useEffect, useState } from "react";
import { App, Button, Input, Modal } from "antd";
import { KeyRound } from "lucide-react";

import { useUserStore } from "@/features/auth/stores/use-user-store";
import { completeForcedPasswordChange, logoutCurrentUser } from "@/services/api/server-auth";

/**
 * 登录后强制修改密码弹窗：
 * 针对管理员重置为临时密码的账号，未完成改密前禁止关闭或继续页面操作。
 */
export function ForceChangePasswordModal() {
    const { message } = App.useApp();
    const user = useUserStore((state) => state.user);
    const setUser = useUserStore((state) => state.setUser);
    const clearSession = useUserStore((state) => state.clearSession);

    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [newPasswordError, setNewPasswordError] = useState<string | null>(null);
    const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const open = Boolean(user?.passwordChangeRequired);

    useEffect(() => {
        if (!open) {
            setNewPassword("");
            setConfirmPassword("");
            setNewPasswordError(null);
            setConfirmPasswordError(null);
            setFormError(null);
        }
    }, [open]);

    if (!open) return null;

    const handleSubmit = async () => {
        const nextPasswordError = !newPassword
            ? "请输入新密码"
            : newPassword.length < 8
              ? "新密码至少 8 位"
              : null;
        const nextConfirmError = !confirmPassword
            ? "请再次输入新密码"
            : confirmPassword !== newPassword
              ? "两次输入的密码不一致"
              : null;
        setNewPasswordError(nextPasswordError);
        setConfirmPasswordError(nextConfirmError);
        setFormError(null);
        if (nextPasswordError || nextConfirmError) return;

        setSubmitting(true);
        try {
            const updated = await completeForcedPasswordChange({ newPassword });
            setUser(updated);
            message.success("密码修改成功");
        } catch (error) {
            setFormError(error instanceof Error ? error.message : "密码修改失败，请稍后重试");
        } finally {
            setSubmitting(false);
        }
    };

    const handleLogout = async () => {
        try {
            await logoutCurrentUser();
        } catch {
            // 退出登录以清理本地会话为准。
        }
        clearSession();
    };

    return (
        <Modal
            open={open}
            closable={false}
            keyboard={false}
            mask={{ closable: false }}
            footer={null}
            centered
            width={440}
            zIndex={2200}
        >
            <div className="space-y-4 py-1">
                <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--studio-primary-soft)] text-[var(--studio-primary)]">
                        <KeyRound className="size-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-[var(--studio-ink)]">请立即修改登录密码</h2>
                        <p className="mt-1 text-xs leading-5 text-[var(--studio-muted)]">
                            你的账号密码已被管理员重置为临时密码。为了保障账号安全，请先设置新的登录密码后再继续使用。
                        </p>
                    </div>
                </div>

                <div className="space-y-3">
                    <div>
                        <label htmlFor="force-new-password-input" className="mb-1 block text-xs font-medium text-[var(--studio-text)]">
                            新密码
                        </label>
                        <Input.Password
                            id="force-new-password-input"
                            size="large"
                            value={newPassword}
                            status={newPasswordError ? "error" : undefined}
                            placeholder="请输入至少 8 位的新密码"
                            autoComplete="new-password"
                            autoFocus
                            className="text-[var(--studio-ink)]!"
                            onChange={(event) => {
                                setNewPassword(event.target.value);
                                setNewPasswordError(null);
                                setFormError(null);
                            }}
                            onPressEnter={() => void handleSubmit()}
                        />
                        {newPasswordError ? <p className="mt-1 text-xs leading-5 text-[var(--studio-danger)]">{newPasswordError}</p> : null}
                    </div>

                    <div>
                        <label htmlFor="force-confirm-password-input" className="mb-1 block text-xs font-medium text-[var(--studio-text)]">
                            确认新密码
                        </label>
                        <Input.Password
                            id="force-confirm-password-input"
                            size="large"
                            value={confirmPassword}
                            status={confirmPasswordError ? "error" : undefined}
                            placeholder="请再次输入新密码"
                            autoComplete="new-password"
                            className="text-[var(--studio-ink)]!"
                            onChange={(event) => {
                                setConfirmPassword(event.target.value);
                                setConfirmPasswordError(null);
                                setFormError(null);
                            }}
                            onPressEnter={() => void handleSubmit()}
                        />
                        {confirmPasswordError ? <p className="mt-1 text-xs leading-5 text-[var(--studio-danger)]">{confirmPasswordError}</p> : null}
                    </div>
                </div>

                {formError ? <p className="text-xs leading-5 text-[var(--studio-danger)]">{formError}</p> : null}

                <div className="space-y-2 pt-1">
                    <Button type="primary" size="large" block loading={submitting} onClick={() => void handleSubmit()}>
                        确认修改并继续
                    </Button>
                    <Button type="text" size="small" block disabled={submitting} onClick={() => void handleLogout()}>
                        退出当前账号
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
