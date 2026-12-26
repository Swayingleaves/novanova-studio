"use client";

import { useState } from "react";
import { Alert, App, Button, Input, Modal } from "antd";
import { Copy } from "lucide-react";
import { useTranslation } from "@/features/locale/use-translation";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { resetServerUserPassword } from "@/services/api/server-auth";
import { resetMemberPassword } from "@/services/api/team";
import { useCopyText } from "@/shared/hooks/use-copy-text";

/** 管理入口共用的临时密码重置弹窗：先二次确认，重置成功后一次性展示临时密码。 */
export function ResetAccountPasswordModal({ target, onClose, onReset }: {
    target: { userId: number; username: string } | null;
    onClose: () => void;
    onReset: () => Promise<unknown>;
}) {
    const translate = useTranslation();
    const { message } = App.useApp();
    const copyText = useCopyText();
    const team = useTeamStore((state) => state.team);
    const [saving, setSaving] = useState(false);
    const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);

    const submit = async () => {
        if (!target) return;
        setSaving(true);
        try {
            const reset = team ? resetMemberPassword : resetServerUserPassword;
            const result = await reset({ userId: target.userId });
            setTemporaryPassword(result.temporaryPassword);
            message.success(translate("administration.passwordReset"));
            await onReset();
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("administration.passwordResetFailed"));
        } finally {
            setSaving(false);
        }
    };

    const hasResult = temporaryPassword !== null;

    return (
        <Modal
            title={`${hasResult ? translate("administration.temporaryPasswordTitle") : translate("administration.resetPassword")} · ${target?.username || ""}`}
            open={!!target}
            destroyOnHidden
            mask={{ closable: !hasResult }}
            confirmLoading={saving}
            onCancel={onClose}
            afterClose={() => setTemporaryPassword(null)}
            footer={hasResult ? (
                <Button type="primary" onClick={onClose}>
                    {translate("administration.temporaryPasswordClose")}
                </Button>
            ) : (
                <>
                    <Button disabled={saving} onClick={onClose}>{translate("profile.cancel")}</Button>
                    <Button type="primary" danger loading={saving} onClick={() => void submit()}>
                        {translate("administration.confirmResetPassword")}
                    </Button>
                </>
            )}
        >
            {hasResult ? (
                <div className="space-y-4">
                    <Alert type="warning" showIcon title={translate("administration.temporaryPasswordNotice")} />
                    <div>
                        <label htmlFor="temporary-password-display" className="mb-1.5 block text-xs font-medium text-[var(--studio-muted)]">
                            {translate("administration.temporaryPasswordLabel")}
                        </label>
                        <div className="flex items-center gap-2">
                            <Input
                                id="temporary-password-display"
                                readOnly
                                size="large"
                                value={temporaryPassword}
                                className="flex-1 font-mono! text-base! tracking-wider!"
                            />
                            <Button
                                size="large"
                                type="primary"
                                icon={<Copy className="size-4" />}
                                onClick={() => copyText(temporaryPassword)}
                            >
                                {translate("administration.copyTemporaryPassword")}
                            </Button>
                        </div>
                    </div>
                </div>
            ) : (
                <Alert type="warning" showIcon title={translate("administration.globalPasswordResetNotice")} />
            )}
        </Modal>
    );
}
