import type { CreationMode } from "@/features/generation/lib/creation-mode-preference";
import type {
    CreationComposerComponentKey,
    CreationComposerItemConfig,
    CreationComposerModuleConfig,
    CreationComposerModuleKey,
    SaveCreationComposerConfigInput,
} from "@/services/api/creation-composer-config";

export const CREATION_COMPOSER_MODULES: readonly CreationComposerModuleKey[] = ["image", "video", "homepage"];

export const LEFT_COMPOSER_COMPONENT_KEYS: readonly CreationComposerComponentKey[] = [
    "style",
    "skill",
    "upload",
    "prompt-library",
    "assets",
];

export const RIGHT_COMPOSER_COMPONENT_KEYS: readonly CreationComposerComponentKey[] = [
    "mode",
    "optimize-prompt",
];

export const ALL_COMPOSER_COMPONENT_KEYS: readonly CreationComposerComponentKey[] = [
    ...LEFT_COMPOSER_COMPONENT_KEYS,
    ...RIGHT_COMPOSER_COMPONENT_KEYS,
];

const LEFT_KEY_SET = new Set<string>(LEFT_COMPOSER_COMPONENT_KEYS);
const RIGHT_KEY_SET = new Set<string>(RIGHT_COMPOSER_COMPONENT_KEYS);

/** 构造单个模块的默认全开配置。 */
export function defaultCreationComposerModuleConfig(moduleKey: CreationComposerModuleKey): CreationComposerModuleConfig {
    return {
        moduleKey,
        defaultCreationMode: "agent",
        items: ALL_COMPOSER_COMPONENT_KEYS.map((componentKey, index) => ({
            componentKey,
            enabled: true,
            sortOrder: index,
        })),
    };
}

/** 构造全部三个模块的默认配置映射。 */
export function defaultCreationComposerConfigMap(): Record<CreationComposerModuleKey, CreationComposerModuleConfig> {
    return {
        image: defaultCreationComposerModuleConfig("image"),
        video: defaultCreationComposerModuleConfig("video"),
        homepage: defaultCreationComposerModuleConfig("homepage"),
    };
}

/** 归一化单个模块配置，补齐缺失组件并维持左侧顺序与右侧固定顺序。 */
export function normalizeCreationComposerModuleConfig(
    moduleKey: CreationComposerModuleKey,
    raw?: Partial<CreationComposerModuleConfig> | null,
): CreationComposerModuleConfig {
    const defaultCreationMode: CreationMode = raw?.defaultCreationMode === "chat" ? "chat" : "agent";
    const sourceItems = Array.isArray(raw?.items)
        ? [...raw.items].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        : [];
    const leftItems: CreationComposerItemConfig[] = [];
    const seenLeft = new Set<string>();
    const rightEnabled = new Map<CreationComposerComponentKey, boolean>();

    for (const item of sourceItems) {
        if (!item || typeof item.componentKey !== "string") continue;
        if (LEFT_KEY_SET.has(item.componentKey)) {
            if (!seenLeft.has(item.componentKey)) {
                seenLeft.add(item.componentKey);
                leftItems.push({
                    componentKey: item.componentKey,
                    enabled: Boolean(item.enabled),
                    sortOrder: leftItems.length,
                });
            }
        } else if (RIGHT_KEY_SET.has(item.componentKey) && !rightEnabled.has(item.componentKey)) {
            rightEnabled.set(item.componentKey, Boolean(item.enabled));
        }
    }

    for (const key of LEFT_COMPOSER_COMPONENT_KEYS) {
        if (!seenLeft.has(key)) {
            leftItems.push({
                componentKey: key,
                enabled: true,
                sortOrder: leftItems.length,
            });
        }
    }

    const items: CreationComposerItemConfig[] = [...leftItems];
    for (const key of RIGHT_COMPOSER_COMPONENT_KEYS) {
        items.push({
            componentKey: key,
            enabled: rightEnabled.get(key) ?? true,
            sortOrder: items.length,
        });
    }

    return { moduleKey, defaultCreationMode, items };
}

/** 将服务端返回的模块配置数组合并成完整映射。 */
export function mergeCreationComposerConfigs(
    configs: readonly CreationComposerModuleConfig[] | null | undefined,
): Record<CreationComposerModuleKey, CreationComposerModuleConfig> {
    const byModule = new Map<string, CreationComposerModuleConfig>();
    for (const item of configs || []) {
        if (item && typeof item.moduleKey === "string") {
            byModule.set(item.moduleKey, item);
        }
    }
    return {
        image: normalizeCreationComposerModuleConfig("image", byModule.get("image")),
        video: normalizeCreationComposerModuleConfig("video", byModule.get("video")),
        homepage: normalizeCreationComposerModuleConfig("homepage", byModule.get("homepage")),
    };
}

/** 判断指定组件在当前配置中是否启用（缺省为启用）。 */
export function isComposerComponentEnabled(
    config: CreationComposerModuleConfig | null | undefined,
    componentKey: CreationComposerComponentKey,
): boolean {
    if (!config) return true;
    const found = config.items.find((item) => item.componentKey === componentKey);
    return found ? found.enabled : true;
}

/** 按配置返回左侧工具栏 5 个组件的排列顺序。 */
export function orderedLeftComposerComponentKeys(
    config: CreationComposerModuleConfig | null | undefined,
): CreationComposerComponentKey[] {
    if (!config) return [...LEFT_COMPOSER_COMPONENT_KEYS];
    const normalized = normalizeCreationComposerModuleConfig(config.moduleKey, config);
    return normalized.items
        .filter((item) => LEFT_KEY_SET.has(item.componentKey))
        .map((item) => item.componentKey);
}

/** 解析当前实际生效的对话模式：隐藏 Agent/Chat 切换时忽略本地偏好，强制使用管理员配置。 */
export function resolveEffectiveCreationMode(
    userMode: CreationMode,
    config: CreationComposerModuleConfig | null | undefined,
): CreationMode {
    if (!isComposerComponentEnabled(config, "mode")) {
        return config?.defaultCreationMode === "chat" ? "chat" : "agent";
    }
    return userMode;
}

/** 生成用于脏检查与默认态比对的稳定签名。 */
export function creationComposerConfigSignature(config: CreationComposerModuleConfig): string {
    const normalized = normalizeCreationComposerModuleConfig(config.moduleKey, config);
    return JSON.stringify({
        moduleKey: normalized.moduleKey,
        defaultCreationMode: normalized.defaultCreationMode,
        items: normalized.items.map((item) => ({
            componentKey: item.componentKey,
            enabled: item.enabled,
        })),
    });
}

/** 转为保存接口请求体。 */
export function toSaveCreationComposerConfigInput(
    config: CreationComposerModuleConfig,
): SaveCreationComposerConfigInput {
    const normalized = normalizeCreationComposerModuleConfig(config.moduleKey, config);
    return {
        moduleKey: normalized.moduleKey,
        defaultCreationMode: normalized.defaultCreationMode,
        items: normalized.items.map((item) => ({
            componentKey: item.componentKey,
            enabled: item.enabled,
        })),
    };
}
