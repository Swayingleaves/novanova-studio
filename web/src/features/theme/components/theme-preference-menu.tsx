"use client";
import { translateMessage as translate } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";


import type { MenuProps } from "antd";
import { Dropdown } from "antd";
import { Check, SunMoon } from "lucide-react";

import { useThemeStore } from "@/features/theme/stores/use-theme-store";
import { cn } from "@/shared/lib/utils";
import { normalizeThemePreference, type ResolvedTheme, type ThemePreference } from "@/shared/lib/theme-preference";

type ThemePreferenceMenuProps = {
    variant?: "icon" | "drawer" | "toolbar";
    className?: string;
    onAfterSelect?: () => void;
};

const createThemeLabels = (translator: typeof translate = translate): Record<ThemePreference, string> => ({
    get system() { return translator("theme.system"); },
    get light() { return translator("theme.lightMode"); },
    get forest() { return translator("theme.forestMode"); },
    get dark() { return translator("theme.darkMode"); },
    get aurora() { return translator("theme.auroraMode"); },
    get purple() { return translator("theme.purpleMode"); },
});

const createResolvedThemeLabels = (translator: typeof translate = translate): Record<ResolvedTheme, string> => ({
    get light() { return translator("theme.light"); },
    get forest() { return translator("theme.forest"); },
    get dark() { return translator("theme.dark"); },
    get aurora() { return translator("theme.aurora"); },
    get purple() { return translator("theme.purple"); },
});

type ThemeMenuGroup = {
    key: string;
    labelKey: "theme.lightMode" | "theme.darkMode";
    options: readonly { value: ThemePreference; labelKey: "theme.default" | "theme.forest" | "theme.aurora" }[];
};

const LIGHT_THEME_GROUP: ThemeMenuGroup = {
    key: "light-group",
    labelKey: "theme.lightMode",
    options: [
        { value: "light", labelKey: "theme.default" },
        { value: "forest", labelKey: "theme.forest" },
    ],
};

const DARK_THEME_GROUP: ThemeMenuGroup = {
    key: "dark-group",
    labelKey: "theme.darkMode",
    options: [
        { value: "dark", labelKey: "theme.default" },
        { value: "aurora", labelKey: "theme.aurora" },
    ],
};

/**
 * 全局主题偏好切换菜单。
 *
 * @param props ThemePreferenceMenuProps 渲染形态与回调
 * @return JSX.Element
 */
export function ThemePreferenceMenu({ variant = "icon", className, onAfterSelect }: ThemePreferenceMenuProps) {
    const translate = useTranslation();
    const preference = useThemeStore((state) => state.preference);
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const setThemePreference = useThemeStore((state) => state.setThemePreference);
    const themeLabels = createThemeLabels(translate);
    const resolvedLabels = createResolvedThemeLabels(translate);

    const checkIcon = (active: boolean) =>
        active ? <Check className="size-4" /> : <span className="block size-4" aria-hidden="true" />;

    const buildGroupItem = (group: ThemeMenuGroup): NonNullable<MenuProps["items"]>[number] => {
        const activeOption = group.options.find((option) => option.value === preference);
        return {
            key: group.key,
            icon: checkIcon(Boolean(activeOption)),
            label: (
                <div className="flex min-w-40 items-center justify-between gap-3 pr-2">
                    <span>{translate(group.labelKey)}</span>
                    {activeOption ? <span className="text-xs text-[var(--studio-faint)]">{translate(activeOption.labelKey)}</span> : null}
                </div>
            ),
            children: group.options.map((option) => ({
                key: option.value,
                icon: checkIcon(preference === option.value),
                label: <span className="block min-w-24">{translate(option.labelKey)}</span>,
            })),
        };
    };

    const items: MenuProps["items"] = [
        {
            key: "system",
            icon: checkIcon(preference === "system"),
            label: (
                <div className="flex min-w-40 items-center justify-between gap-3">
                    <span>{themeLabels.system}</span>
                    {preference === "system" ? <span className="text-xs text-[var(--studio-faint)]">{translate("theme.current")}{resolvedLabels[resolvedTheme]}</span> : null}
                </div>
            ),
        },
        buildGroupItem(LIGHT_THEME_GROUP),
        buildGroupItem(DARK_THEME_GROUP),
        {
            key: "purple",
            icon: checkIcon(preference === "purple"),
            label: <span className="block min-w-40">{themeLabels.purple}</span>,
        },
    ];

    return (
        <Dropdown
            trigger={["click"]}
            placement={variant === "icon" ? "topLeft" : "bottomRight"}
            arrow={false}
            menu={{
                items,
                onClick: ({ key }) => {
                    const next = normalizeThemePreference(key);
                    if (!next) return;
                    setThemePreference(next);
                    onAfterSelect?.();
                },
            }}
        >
            {variant === "drawer" ? (
                <button
                    type="button"
                    className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel)] px-3 py-3 text-left transition hover:bg-[var(--studio-glass-strong)]",
                        className,
                    )}
                    aria-label={translate("theme.changeTheme")}
                    title={translate("theme.changeTheme")}
                >
                    <span className="flex items-center gap-3">
                        <span className="inline-flex size-9 items-center justify-center rounded-lg bg-[var(--studio-primary-soft)] text-[var(--studio-ink)]">
                            <SunMoon className="size-4.5" />
                        </span>
                        <span>
                            <span className="block text-sm font-medium text-[var(--studio-ink)]">{translate("theme.theme")}</span>
                            <span className="block text-xs text-[var(--studio-faint)]">
                                {preference === "system" ? translate("theme.systemCurrently", { value0: createResolvedThemeLabels(translate)[resolvedTheme] }) : createThemeLabels(translate)[preference]}
                            </span>
                        </span>
                    </span>
                    <span className="text-xs text-[var(--studio-muted)]">{translate("theme.switch")}</span>
                </button>
            ) : (
                <button
                    type="button"
                    className={cn(
                        variant === "toolbar"
                            ? "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-[var(--studio-ink)] transition-colors hover:bg-[var(--studio-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-action)] motion-reduce:transition-none [&_svg]:size-4"
                            : "sidebar-rail-action sidebar-rail-action-emphasis",
                        className,
                    )}
                    aria-label={translate("theme.changeTheme")}
                    title={translate("theme.changeTheme")}
                >
                    <SunMoon className="size-4.5" />
                </button>
            )}
        </Dropdown>
    );
}
