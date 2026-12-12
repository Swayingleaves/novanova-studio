import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { getWalletBalances } from "@/services/api/team";
import {
    createDeduplicatedLoader,
    type DeduplicatedLoadOptions,
} from "@/shared/lib/page-activity-polling";

const WALLET_COOLDOWN_MS = 5_000;

const loadWalletsDeduplicated = createDeduplicatedLoader(async () => {
    const wallets = await getWalletBalances();
    useTeamStore.getState().setWallets(wallets);
    useUserStore.getState().setCreditBalance(wallets.platformBalance);
    return wallets;
}, WALLET_COOLDOWN_MS);

/** 重新拉取个人与团队钱包余额并同步到前端状态，内置并发去重与短冷却窗口。 */
export async function refreshCreditWallets(options?: DeduplicatedLoadOptions) {
    return loadWalletsDeduplicated(options);
}
