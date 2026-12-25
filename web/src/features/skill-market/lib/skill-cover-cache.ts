import { createBlobCache } from "@/shared/lib/blob-cache";

/**
 * 技能封面缓存键。
 * <p>
 * 服务端返回的是临时签名地址，去掉查询参数后同一个封面始终用同一把缓存键，重新签名也能命中。
 */
export function skillCoverCacheKey(url?: string) {
    return url?.trim().split("?")[0] || "";
}

/**
 * 读取技能封面。
 * <p>
 * 服务端已按卡片尺寸缩放，这里按原字节缓存，命中后不再请求对象存储。
 */
export const loadSkillCover = createBlobCache("skill_covers", skillCoverCacheKey, "读取技能封面失败");
