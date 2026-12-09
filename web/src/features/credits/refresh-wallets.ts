import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTeamStore } from "@/features/team/stores/use-team-store";
import { getWalletBalances } from "@/services/api/team";

/** 重新拉取个人与团队钱包余额并同步到前端状态。 */
export async function refreshCreditWallets() {
    const wallets = await getWalletBalances();
    useTeamStore.getState().setWallets(wallets);
    useUserStore.getState().setCreditBalance(wallets.platformBalance);
    return wallets;
}
