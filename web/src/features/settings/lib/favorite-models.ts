import localforage from "localforage";

const favoriteModelsStorage = localforage.createInstance({
    name: "novanova-studio",
    storeName: "favorite_models",
});

const writeQueues = new Map<string, Promise<void>>();

/**
 * 生成按用户账号隔离的常用模型存储键。
 */
export function favoriteModelsStorageKey(userId?: string | null): string {
    const trimmed = userId?.trim();
    return trimmed ? `user:${trimmed}` : "anonymous";
}

/**
 * 规范化常用模型列表：去除空白与重复项并保持既有顺序。
 */
export function normalizeFavoriteModels(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of raw) {
        if (typeof item !== "string") continue;
        const normalized = item.trim();
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        result.push(normalized);
    }
    return result;
}

/**
 * 切换模型收藏状态：已收藏则移除，未收藏则置顶插入到列表最前面。
 */
export function toggleFavoriteModel(favorites: string[], model: string): string[] {
    const normalized = model.trim();
    const list = normalizeFavoriteModels(favorites);
    if (!normalized) return list;
    if (list.includes(normalized)) {
        return list.filter((item) => item !== normalized);
    }
    return [normalized, ...list];
}

/**
 * 仅保留当前选择器可用选项中的已收藏模型，保持收藏顺序且不修改原列表。
 */
export function filterVisibleFavoriteModels(favorites: string[], options: string[]): string[] {
    const available = new Set(options.map((item) => item.trim()).filter(Boolean));
    return normalizeFavoriteModels(favorites).filter((item) => available.has(item));
}

/**
 * 在当前可见的收藏子集中调整顺序，并将结果写回原位置，避免打乱其他能力下被隐藏的收藏项。
 */
export function reorderVisibleFavoriteModels(
    favorites: string[],
    visibleModels: string[],
    fromModel: string,
    toModel: string,
): string[] {
    const list = normalizeFavoriteModels(favorites);
    const from = fromModel.trim();
    const to = toModel.trim();
    if (!from || !to || from === to) return list;

    const visibleSet = new Set(visibleModels.map((item) => item.trim()).filter(Boolean));
    const orderedVisible = list.filter((item) => visibleSet.has(item));
    const fromIndex = orderedVisible.indexOf(from);
    const toIndex = orderedVisible.indexOf(to);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return list;

    const nextVisible = [...orderedVisible];
    const [moved] = nextVisible.splice(fromIndex, 1);
    nextVisible.splice(toIndex, 0, moved);

    let cursor = 0;
    return list.map((item) => (visibleSet.has(item) ? nextVisible[cursor++] : item));
}

/**
 * 读取指定账号保存的常用模型列表。
 */
export async function loadFavoriteModels(userId?: string | null): Promise<string[]> {
    const key = favoriteModelsStorageKey(userId);
    try {
        const saved = await favoriteModelsStorage.getItem<unknown>(key);
        return normalizeFavoriteModels(saved);
    } catch {
        return [];
    }
}

/**
 * 串行持久化指定账号的常用模型列表，避免连续点击/拖拽时写入乱序覆盖。
 */
export function saveFavoriteModels(userId: string | null | undefined, models: string[]): Promise<void> {
    const key = favoriteModelsStorageKey(userId);
    const normalized = normalizeFavoriteModels(models);
    const previous = writeQueues.get(key) ?? Promise.resolve();
    const next = previous
        .catch(() => undefined)
        .then(async () => {
            await favoriteModelsStorage.setItem(key, normalized);
        });
    writeQueues.set(key, next);
    return next;
}
