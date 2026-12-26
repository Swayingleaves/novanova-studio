"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useSpaceBrand } from "@/features/team/use-space-brand";
import { getMyImagePass } from "@/services/api/server-credits";

export const MY_IMAGE_PASS_QUERY_KEY = ["my-image-pass"] as const;

/** 查询当前用户在平台个人空间的生图畅享卡权益与今日剩余额度（团队空间不生效）。 */
export function useMyImagePass() {
    const user = useUserStore((state) => state.user);
    const brand = useSpaceBrand();
    return useQuery({
        queryKey: MY_IMAGE_PASS_QUERY_KEY,
        queryFn: ({ signal }) => getMyImagePass(signal),
        enabled: Boolean(user) && !brand.isTeam,
        staleTime: 15_000,
    });
}

/** 刷新当前用户生图畅享卡缓存。 */
export function invalidateMyImagePass(queryClient: QueryClient) {
    return queryClient.invalidateQueries({ queryKey: MY_IMAGE_PASS_QUERY_KEY });
}
