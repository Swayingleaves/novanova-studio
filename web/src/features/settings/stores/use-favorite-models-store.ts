"use client";

import { create } from "zustand";
import {
    favoriteModelsStorageKey,
    loadFavoriteModels,
    reorderVisibleFavoriteModels,
    saveFavoriteModels,
    toggleFavoriteModel,
} from "@/features/settings/lib/favorite-models";

type FavoriteModelsState = {
    ownerKey: string;
    favorites: string[];
    loaded: boolean;
    loading: boolean;
    ensureLoaded: (userId?: string | null) => Promise<void>;
    toggleFavorite: (model: string, userId?: string | null) => void;
    reorderVisible: (visibleModels: string[], fromModel: string, toModel: string, userId?: string | null) => void;
};

let loadRequestVersion = 0;

/**
 * 跨页面与跨 ModelPicker 共享当前账号的常用模型列表，收藏/排序后所有选择器即时同步。
 */
export const useFavoriteModelsStore = create<FavoriteModelsState>()((set, get) => ({
    ownerKey: "",
    favorites: [],
    loaded: false,
    loading: false,
    ensureLoaded: async (userId) => {
        const key = favoriteModelsStorageKey(userId);
        const state = get();
        if (state.ownerKey === key && (state.loaded || state.loading)) return;

        const version = ++loadRequestVersion;
        // 切换账号时立即清空上一账号内存快照，避免串号闪现。
        set({
            ownerKey: key,
            favorites: state.ownerKey === key ? state.favorites : [],
            loaded: false,
            loading: true,
        });
        const items = await loadFavoriteModels(userId);
        if (version !== loadRequestVersion || get().ownerKey !== key) return;
        set({ favorites: items, loaded: true, loading: false });
    },
    toggleFavorite: (model, userId) => {
        const key = favoriteModelsStorageKey(userId);
        const state = get();
        if (state.ownerKey !== key || !state.loaded) {
            void get()
                .ensureLoaded(userId)
                .then(() => {
                    if (get().ownerKey !== key) return;
                    const next = toggleFavoriteModel(get().favorites, model);
                    set({ ownerKey: key, favorites: next, loaded: true, loading: false });
                    void saveFavoriteModels(userId, next);
                });
            return;
        }
        const next = toggleFavoriteModel(state.favorites, model);
        set({ ownerKey: key, favorites: next, loaded: true, loading: false });
        void saveFavoriteModels(userId, next);
    },
    reorderVisible: (visibleModels, fromModel, toModel, userId) => {
        const key = favoriteModelsStorageKey(userId);
        const state = get();
        const base = state.ownerKey === key ? state.favorites : [];
        const next = reorderVisibleFavoriteModels(base, visibleModels, fromModel, toModel);
        if (next === base) return;
        set({ ownerKey: key, favorites: next, loaded: true, loading: false });
        void saveFavoriteModels(userId, next);
    },
}));
