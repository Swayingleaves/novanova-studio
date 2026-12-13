import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(scriptDir, "..");
const sourceDir = resolve(webRoot, "node_modules/@lobehub/icons-static-svg/icons");
const targetDir = resolve(webRoot, "public/icons/lobe");
const manifestPath = resolve(webRoot, "src/features/settings/components/lobe-icons-manifest.generated.ts");

const VARIANT_SUFFIX_PATTERN = /-(text|text-cn|text-color|brand|brand-color|combine|cn)$/;

function formatLabelFromSlug(slug, svgText) {
    const titleMatch = /<title>([^<]+)<\/title>/i.exec(svgText);
    if (titleMatch?.[1]?.trim()) {
        return titleMatch[1].trim();
    }
    return slug
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
}

async function syncLobeIcons() {
    let files;
    try {
        files = await readdir(sourceDir);
    } catch (error) {
        if (error && error.code === "ENOENT") {
            console.warn(`[icons:sync] 未找到 ${sourceDir}，跳过同步。`);
            return;
        }
        throw error;
    }

    const grouped = new Map();
    for (const filename of files) {
        if (!filename.endsWith(".svg")) continue;
        const baseName = filename.slice(0, -".svg".length);
        if (VARIANT_SUFFIX_PATTERN.test(baseName)) continue;

        const isColor = baseName.endsWith("-color");
        const key = isColor ? baseName.slice(0, -"-color".length) : baseName;
        if (!key) continue;

        const existing = grouped.get(key);
        if (!existing || isColor) {
            grouped.set(key, { key, filename, monochrome: !isColor });
        }
    }

    await rm(targetDir, { recursive: true, force: true });
    await mkdir(targetDir, { recursive: true });

    const entries = [...grouped.values()].sort((a, b) => a.key.localeCompare(b.key));
    const manifestItems = [];

    for (const entry of entries) {
        const svgContent = await readFile(resolve(sourceDir, entry.filename), "utf8");
        await writeFile(resolve(targetDir, entry.filename), svgContent, "utf8");
        manifestItems.push({
            key: entry.key,
            label: formatLabelFromSlug(entry.key, svgContent),
            path: `/icons/lobe/${entry.filename}`,
            monochrome: entry.monochrome,
        });
    }

    const manifestSource = `// 此文件由 scripts/sync-lobe-icons.mjs 自动生成，请勿手工修改。

export type LobeIconEntry = {
    key: string;
    label: string;
    path: string;
    monochrome: boolean;
};

export const LOBE_ICON_ENTRIES: readonly LobeIconEntry[] = ${JSON.stringify(manifestItems, null, 4)};
`;

    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, manifestSource, "utf8");
    console.log(`[icons:sync] 已同步 ${manifestItems.length} 个 LobeHub 品牌图标到 public/icons/lobe/。`);
}

await syncLobeIcons();
