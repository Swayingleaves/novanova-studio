import type { SystemNotification } from "@/services/api/server-content";

const SESSION_BANNER_DISMISSED_KEY_PREFIX = "novanova:top-banner:session-dismissed:";

export type BannerCountdownParts = {
    days: string;
    hours: string;
    minutes: string;
    seconds: string;
};

/** 筛选当前应当展示在顶部通栏的横幅通知（团队空间自动隐藏充值类横幅）。 */
export function selectActiveTopBanner(
    banners: readonly SystemNotification[],
    options: {
        isTeam: boolean;
        dismissedIds: ReadonlySet<number>;
    },
): SystemNotification | null {
    const visible = banners
        .filter((item) => {
            if (item.notificationType && item.notificationType !== "banner") return false;
            if (options.dismissedIds.has(item.id)) return false;
            if (options.isTeam && item.bannerActionType === "recharge") return false;
            return Boolean(item.title?.trim());
        })
        .sort((first, second) => {
            const firstTime = Date.parse(first.publishedAt || first.createdAt || "") || 0;
            const secondTime = Date.parse(second.publishedAt || second.createdAt || "") || 0;
            return secondTime - firstTime || second.id - first.id;
        });
    return visible[0] ?? null;
}

/** 计算倒计时天、时、分、秒，未设置或已到期时返回 null。 */
export function computeCountdownParts(
    countdownEndAt?: string | null,
    nowMs: number = Date.now(),
): BannerCountdownParts | null {
    if (!countdownEndAt?.trim()) return null;
    const endMs = Date.parse(countdownEndAt);
    if (!Number.isFinite(endMs)) return null;
    const diffSeconds = Math.floor((endMs - nowMs) / 1000);
    if (diffSeconds <= 0) return null;

    const days = Math.floor(diffSeconds / 86400);
    const hours = Math.floor((diffSeconds % 86400) / 3600);
    const minutes = Math.floor((diffSeconds % 3600) / 60);
    const seconds = diffSeconds % 60;
    const pad = (value: number) => String(value).padStart(2, "0");
    return {
        days: pad(days),
        hours: pad(hours),
        minutes: pad(minutes),
        seconds: pad(seconds),
    };
}

/** 读取当前会话内已关闭的横幅 ID 集合。 */
export function readSessionDismissedBannerIds(scopeKey: string): Set<number> {
    if (typeof window === "undefined" || !scopeKey) return new Set();
    try {
        const raw = window.sessionStorage.getItem(`${SESSION_BANNER_DISMISSED_KEY_PREFIX}${scopeKey}`);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter((id): id is number => typeof id === "number"));
    } catch {
        return new Set();
    }
}

/** 记录用户本次会话内关闭的横幅 ID。 */
export function markBannerSessionDismissed(scopeKey: string, bannerId: number): void {
    if (typeof window === "undefined" || !scopeKey) return;
    try {
        const current = readSessionDismissedBannerIds(scopeKey);
        current.add(bannerId);
        window.sessionStorage.setItem(`${SESSION_BANNER_DISMISSED_KEY_PREFIX}${scopeKey}`, JSON.stringify([...current]));
    } catch {
        // 忽略受限环境写入异常
    }
}
