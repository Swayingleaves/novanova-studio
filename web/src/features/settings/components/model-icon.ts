
import { translateMessage as translate } from "@/features/locale/translate";
import type { ApiCallFormat } from "@/features/settings/stores/use-config-store";
import { LOBE_ICON_ENTRIES } from "./lobe-icons-manifest.generated.ts";

function isSandAiModel(name: string): boolean {
    return name.includes("sandai")
        || /(?:^|[^a-z0-9])sand[-.]ai(?=$|[^a-z0-9])/.test(name)
        || /(?:^|[^a-z0-9])magi(?=$|[^a-z0-9]|\d)/.test(name);
}

export function resolveModelIcon(model: string, apiFormat?: ApiCallFormat): string {
    if (apiFormat === "agnes") return "/icons/agnes.svg";
    if (apiFormat === "seedance") return "/icons/bytedance.svg";
    if (apiFormat === "minimax") return "/icons/minimax.svg";
    if (apiFormat === "dashscope") return "/icons/qwen.svg";

    const name = model.toLowerCase();
    if (name.includes("qwen") || name.includes("happywan") || /(?:^|[^a-z0-9])wan(?:x)?(?=$|[^a-z0-9]|\d)/.test(name)) return "/icons/qwen.svg";
    if (name.includes("claude") || name.includes("anthropic")) return "/icons/claude.svg";
    if (name.includes("gemini") || name.includes("google")) return "/icons/gemini.svg";
    if (name.includes("gpt") || name.includes("openai")) return "/icons/openai.svg";
    if (name.includes("grok")) return "/icons/grok.svg";
    if (name.includes("seedance") || name.includes("seed-audio")) return "/icons/bytedance.svg";
    if (name.includes("minimax")) return "/icons/minimax.svg";
    if (name.includes("deepseek")) return "/icons/deepseek.svg";
    if (name.includes("glm")) return "/icons/glm.svg";
    if (name.includes("kling")) return "/icons/kling.svg";
    if (name.includes("vidu")) return "/icons/vidu.svg";
    if (isSandAiModel(name)) return "/icons/sandai-color.svg";
    if (/(?:^|[^a-z0-9])muse(?=$|[^a-z0-9]|\d)/.test(name)) return "/icons/meta-color.svg";
    if (name.includes("midjourney") || /(?:^|[^a-z0-9])mj[-_]?v\d/.test(name)) return "/icons/lobe/midjourney.svg";
    return "";
}

/**
 * 需要在暗色主题下反色的图标：OpenAI、Grok 用 currentColor，在 img 里渲染成黑色；
 * Sand.ai（MAGI）为浅灰底深灰字黑白单色图标，暗色下反色为深底浅字以适配主题。
 * Seedance、MiniMax、Agnes、Qwen 等本身带品牌色或深浅双色，保持原色，避免反色后偏离品牌配色。
 */
export function isMonochromeModelIcon(model: string, apiFormat?: ApiCallFormat): boolean {
    const icon = resolveModelIcon(model, apiFormat);
    return icon === "/icons/openai.svg" || icon === "/icons/grok.svg" || icon === "/icons/sandai-color.svg" || icon === "/icons/lobe/midjourney.svg";
}

/**
 * 模型展示图标可选项：空串表示自动匹配（按模型名/渠道解析），clapperboard 表示默认图标。
 * 内置品牌图标置顶保留（优先使用项目本地定制 SVG），其余来自 @lobehub/icons-static-svg 自动同步清单。
 * 供管理端「模型能力配置」编辑弹窗选择使用。
 */
/** 按调用方语言生成显示文案，业务值保持不变。 */
export const createModelIconOptions = (translator: typeof translate = translate): Array<{ value: string; label: string; path: string }> => {
    const builtin: Array<{ value: string; label: string; path: string }> = [
        { value: "", get label() { return translator("settings.autoMatch"); }, path: "" },
        { value: "clapperboard", get label() { return translator("settings.defaultClapperboard"); }, path: "" },
        { value: "agnes", label: "Agnes", path: "/icons/agnes.svg" },
        { value: "seedance", get label() { return translator("settings.seedanceByteDance"); }, path: "/icons/bytedance.svg" },
        { value: "claude", label: "Claude", path: "/icons/claude.svg" },
        { value: "openai", label: "OpenAI", path: "/icons/openai.svg" },
        { value: "gemini", label: "Gemini", path: "/icons/gemini.svg" },
        { value: "deepseek", label: "DeepSeek", path: "/icons/deepseek.svg" },
        { value: "glm", label: "GLM", path: "/icons/glm.svg" },
        { value: "grok", label: "Grok", path: "/icons/grok.svg" },
        { value: "minimax", label: "MiniMax", path: "/icons/minimax.svg" },
        { value: "qwen", label: "Qwen", path: "/icons/qwen.svg" },
        { value: "kling", label: "Kling", path: "/icons/kling.svg" },
        { value: "vidu", label: "Vidu", path: "/icons/vidu.svg" },
        { value: "sandai", label: "Sand.ai (MAGI)", path: "/icons/sandai-color.svg" },
        { value: "meta", label: "Meta", path: "/icons/meta-color.svg" },
    ];
    const builtinKeys = new Set(builtin.map((item) => item.value));
    const lobeOptions = LOBE_ICON_ENTRIES
        .filter((entry) => !builtinKeys.has(entry.key))
        .map((entry) => ({
            value: entry.key,
            label: entry.label,
            path: entry.path,
        }));
    return [...builtin, ...lobeOptions];
};

export const MODEL_ICON_OPTIONS = createModelIconOptions();

const BUILTIN_ICON_KEYS = new Set([
    "agnes", "seedance", "claude", "openai", "gemini", "deepseek", "glm",
    "grok", "minimax", "qwen", "kling", "vidu", "sandai", "meta",
]);

/** 按配置的图标标识解析 SVG 路径，自动匹配/默认图标返回空串。 */
export function resolveModelIconByKey(key: string | null | undefined): string {
    if (!key || key === "clapperboard") return "";
    const found = MODEL_ICON_OPTIONS.find((option) => option.value === key);
    return found?.path || "";
}

/** 需要暗色反色处理的品牌图标标识集合：包含内置黑白单色图标以及 LobeHub 单色图标。 */
export const MODEL_ICON_MONOCHROME_KEYS = new Set([
    "openai",
    "grok",
    "sandai",
    ...LOBE_ICON_ENTRIES
        .filter((entry) => !BUILTIN_ICON_KEYS.has(entry.key) && entry.monochrome)
        .map((entry) => entry.key),
]);
