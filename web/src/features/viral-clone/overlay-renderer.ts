export type SubtitleStyle = "none" | "douyinBold" | "xiaohongshuClean" | "promoCard";
export type TransitionStyle = "cut" | "fadeShort";

export type HookBannerSpec = {
    enabled: boolean;
    text: string;
    durationMs?: number;
};

export type CompositionSpec = {
    subtitleStyle: SubtitleStyle;
    transition: TransitionStyle;
    hookBanner?: HookBannerSpec;
};

/** 预留未来 ASR/TTS 词级对齐与单镜配音字段。 */
export type WordTiming = {
    word: string;
    startMs: number;
    endMs: number;
};

export type ShotOverlayData = {
    captionText?: string;
    highlightWords?: string[];
    badgeText?: string;
    audioOverlayKey?: string;
    wordTimings?: WordTiming[];
};

export type StyledSpan = {
    text: string;
    isHighlight: boolean;
};

export const SUBTITLE_STYLE_OPTIONS: Array<{ value: SubtitleStyle; label: string; hint: string }> = [
    { value: "none", label: "纯画面", hint: "不叠加字幕与花字，无损输出原画面" },
    { value: "douyinBold", label: "抖音大字高亮", hint: "白字黑描边 + 黄色高亮关键词" },
    { value: "xiaohongshuClean", label: "小红书极简", hint: "圆角半透明胶囊底条，清新易读" },
    { value: "promoCard", label: "带货角标+标题", hint: "左上角卖点角标 + 开场 Hook 横幅 + 底部字幕" },
];

export const TRANSITION_OPTIONS: Array<{ value: TransitionStyle; label: string; hint: string }> = [
    { value: "cut", label: "硬切", hint: "干脆利落直接切换镜头" },
    { value: "fadeShort", label: "200ms 轻黑场", hint: "时长守恒快速淡出/淡入，零音画漂移" },
];

const NO_LINE_START_PUNCT = new Set(["，", "。", "！", "？", "、", "；", "：", "）", "》", "】", "”", "’", "…", ",", ".", "!", "?", ";", ":", ")"]);
const DEFAULT_FONT_FAMILY = '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

let fontLoadPromise: Promise<void> | null = null;

/** 在首帧绘制前预加载粗体中文字体（3s 超时兜底），避免前几秒出现默认字体跳变。 */
export async function ensureOverlayFontLoaded(): Promise<void> {
    if (typeof document === "undefined" || !("fonts" in document)) return;
    if (!fontLoadPromise) {
        const loadTask = Promise.allSettled([
            document.fonts.load('900 48px "Noto Sans SC"'),
            document.fonts.load('700 40px "PingFang SC"'),
            document.fonts.ready,
        ]).then(() => undefined);
        const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000));
        fontLoadPromise = Promise.race([loadTask, timeout]);
    }
    await fontLoadPromise;
}

/**
 * 中英数字原子分词：
 * 连续 ASCII 字母/数字/小数点/百分号/货币符号（如 ¥99.9、50%、Pro）保持不可拆分；
 * 中文及其他字符逐字拆分。
 */
export function tokenizeChineseAndLatin(text: string): string[] {
    if (!text) return [];
    const matches = text.match(/[¥$€£]?\d+(?:[.,]\d+)?%?(?:\s?[A-Za-z]+)?|[A-Za-z0-9_'-]+|./gu);
    return matches ?? [];
}

/** 将文本按关键词拆分为高亮/普通 Span 数组（最长关键词优先）。 */
export function splitHighlightSpans(text: string, highlightWords: string[] = []): StyledSpan[] {
    if (!text) return [];
    const words = [...new Set(highlightWords.map((w) => w.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
    if (words.length === 0) return [{ text, isHighlight: false }];

    const spans: StyledSpan[] = [];
    let cursor = 0;
    while (cursor < text.length) {
        let matched = "";
        for (const w of words) {
            if (text.startsWith(w, cursor)) {
                matched = w;
                break;
            }
        }
        if (matched) {
            spans.push({ text: matched, isHighlight: true });
            cursor += matched.length;
        } else {
            const last = spans[spans.length - 1];
            if (last && !last.isHighlight) {
                last.text += text[cursor];
            } else {
                spans.push({ text: text[cursor], isHighlight: false });
            }
            cursor += 1;
        }
    }
    return spans;
}

/** 按最大行宽折行（最多 2 行，含禁首标点避头尾），输出带高亮标记的 Span 行。 */
export function wrapStyledLines(
    measureTextWidth: (text: string, isHighlight: boolean) => number,
    text: string,
    highlightWords: string[],
    maxWidth: number,
    maxLines = 2,
): StyledSpan[][] {
    const clean = text.trim();
    if (!clean) return [];
    const tokens = tokenizeChineseAndLatin(clean);
    const lines: string[] = [];
    let current = "";
    let currentWidth = 0;

    for (const token of tokens) {
        const w = measureTextWidth(token, false);
        if (current && currentWidth + w > maxWidth && !NO_LINE_START_PUNCT.has(token)) {
            lines.push(current.trimEnd());
            current = token.trimStart();
            currentWidth = measureTextWidth(current, false);
            if (lines.length >= maxLines) break;
        } else {
            current += token;
            currentWidth += w;
        }
    }
    if (lines.length < maxLines && current.trim()) {
        lines.push(current.trim());
    }
    return lines.slice(0, maxLines).map((line) => splitHighlightSpans(line, highlightWords));
}

/**
 * 计算时长守恒 Dip-to-Black（快速黑场过渡）遮罩透明度（0~1）。
 * 严禁缩短总时长，确保 keepSource 与 native 零音画漂移。
 */
export function computeDipToBlackAlpha(
    shotIndexZeroBased: number,
    totalShots: number,
    shotLocalMs: number,
    shotDurationMs: number,
    transition: TransitionStyle,
): number {
    if (transition !== "fadeShort" || totalShots <= 1) return 0;
    const halfWindowMs = 100;
    if (shotIndexZeroBased > 0 && shotLocalMs >= 0 && shotLocalMs < halfWindowMs) {
        return Math.max(0, Math.min(1, 1 - shotLocalMs / halfWindowMs));
    }
    const remaining = shotDurationMs - shotLocalMs;
    if (shotIndexZeroBased < totalShots - 1 && remaining >= 0 && remaining < halfWindowMs) {
        return Math.max(0, Math.min(1, 1 - remaining / halfWindowMs));
    }
    return 0;
}

/** 在 Canvas 上应用 Dip-to-Black 转场遮罩。 */
export function applyDipToBlackTransition(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    shotIndexZeroBased: number,
    totalShots: number,
    shotLocalMs: number,
    shotDurationMs: number,
    transition: TransitionStyle,
): void {
    const alpha = computeDipToBlackAlpha(shotIndexZeroBased, totalShots, shotLocalMs, shotDurationMs, transition);
    if (alpha <= 0.005) return;
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
}

/** 归一化服务端返回的 compositionSpec 对象。 */
export function normalizeCompositionSpec(raw?: Record<string, unknown> | null): CompositionSpec {
    const style = raw?.subtitleStyle;
    const subtitleStyle: SubtitleStyle =
        style === "douyinBold" || style === "xiaohongshuClean" || style === "promoCard" ? style : "none";
    const trans = raw?.transition;
    const transition: TransitionStyle = trans === "fadeShort" ? "fadeShort" : "cut";
    const hb = raw?.hookBanner as Record<string, unknown> | undefined;
    const hookBanner: HookBannerSpec | undefined = hb
        ? {
              enabled: Boolean(hb.enabled),
              text: typeof hb.text === "string" ? hb.text : "",
              durationMs: typeof hb.durationMs === "number" ? hb.durationMs : 2800,
          }
        : undefined;
    return { subtitleStyle, transition, hookBanner };
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
}

/** 判断指定时间点是否存在生效中的视觉包装（与后端 hasVisualOverlay 语义一致）。 */
export function hasActiveVisualOverlay(spec: CompositionSpec | null | undefined, shots: ShotOverlayData[]): boolean {
    if (spec && spec.subtitleStyle !== "none") return true;
    if (spec?.hookBanner?.enabled && spec.hookBanner.text?.trim()) return true;
    return shots.some((s) => Boolean(s?.captionText?.trim() || s?.badgeText?.trim()));
}

/**
 * 纯函数 Canvas 2D 爆款包装渲染器：
 * 同时供 browser-compose.ts 导出管线与详情抽屉透明预览 Canvas 复用，保证所见即所得。
 */
export function renderOverlayFrame(
    ctx: CanvasRenderingContext2D,
    params: {
        width: number;
        height: number;
        globalTimeMs: number;
        shotLocalMs: number;
        shotDurationMs: number;
        spec: CompositionSpec;
        overlay?: ShotOverlayData | null;
    },
): void {
    const { width, height, globalTimeMs, shotLocalMs, spec, overlay } = params;
    const isPortrait = height > width;
    const style = spec.subtitleStyle;

    // 1. 开场 Hook 标题横幅（前 durationMs 显示）
    if (spec.hookBanner?.enabled && spec.hookBanner.text.trim()) {
        const bannerDur = spec.hookBanner.durationMs ?? 2800;
        if (globalTimeMs <= bannerDur) {
            const text = spec.hookBanner.text.trim();
            const fontSize = Math.round((isPortrait ? width : height) * 0.056);
            const maxW = width * (isPortrait ? 0.8 : 0.7);
            const centerY = height * (isPortrait ? 0.19 : 0.11);
            ctx.save();
            ctx.font = `900 ${fontSize}px ${DEFAULT_FONT_FAMILY}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const measured = Math.min(maxW, ctx.measureText(text).width + fontSize * 1.1);
            const pillH = fontSize * 1.65;
            drawRoundedRect(ctx, (width - measured) / 2, centerY - pillH / 2, measured, pillH, fontSize * 0.45);
            ctx.fillStyle = "rgba(255, 62, 62, 0.92)";
            ctx.fill();
            ctx.lineJoin = "round";
            ctx.miterLimit = 2;
            ctx.lineWidth = Math.max(2, fontSize * 0.08);
            ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
            ctx.strokeText(text, width / 2, centerY, maxW - fontSize * 0.6);
            ctx.fillStyle = "#FFFFFF";
            ctx.fillText(text, width / 2, centerY, maxW - fontSize * 0.6);
            ctx.restore();
        }
    }

    if (style === "none" || !overlay) return;

    // 2. 卖点角标：竖屏强制放左上角，避开抖音/小红书右上与右侧互动控件。
    if (overlay.badgeText?.trim()) {
        const badge = overlay.badgeText.trim();
        const badgeFontSize = Math.round((isPortrait ? width : height) * 0.036);
        const bx = width * (isPortrait ? 0.06 : 0.04);
        const by = height * (isPortrait ? 0.11 : 0.06);
        ctx.save();
        ctx.font = `800 ${badgeFontSize}px ${DEFAULT_FONT_FAMILY}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const tw = ctx.measureText(badge).width;
        const padX = badgeFontSize * 0.7;
        const ph = badgeFontSize * 1.7;
        drawRoundedRect(ctx, bx, by, tw + padX * 2, ph, ph / 2);
        ctx.fillStyle = style === "xiaohongshuClean" ? "rgba(255, 255, 255, 0.88)" : "rgba(0, 0, 0, 0.68)";
        ctx.fill();
        ctx.fillStyle = style === "xiaohongshuClean" ? "#1F2329" : "#FFE600";
        ctx.fillText(badge, bx + padX, by + ph / 2);
        ctx.restore();
    }

    // 3. 底部字幕（有未来 wordTimings 时按当前 spoken 词高亮，否则按关键词数组高亮）
    const caption = overlay.captionText?.trim() || "";
    if (!caption) return;

    const activeWord = overlay.wordTimings?.find((wt) => shotLocalMs >= wt.startMs && shotLocalMs <= wt.endMs)?.word;
    const highlightWords = activeWord ? [activeWord] : overlay.highlightWords ?? [];
    const baseFontSize = Math.round((isPortrait ? width : height) * (style === "douyinBold" ? 0.056 : 0.046));
    const highlightScale = style === "douyinBold" || style === "promoCard" ? 1.18 : 1.05;
    const maxWidth = width * (isPortrait ? 0.78 : 0.84);
    const centerX = isPortrait ? width * 0.47 : width * 0.5;
    const bottomY = height * (isPortrait ? 0.74 : 0.88);
    const lineHeight = baseFontSize * 1.38;

    ctx.save();
    const measureWidth = (txt: string, isHl: boolean) => {
        const size = isHl ? Math.round(baseFontSize * highlightScale) : baseFontSize;
        ctx.font = `${style === "xiaohongshuClean" ? 700 : 900} ${size}px ${DEFAULT_FONT_FAMILY}`;
        return ctx.measureText(txt).width;
    };
    const lines = wrapStyledLines(measureWidth, caption, highlightWords, maxWidth, 2);
    if (lines.length === 0) {
        ctx.restore();
        return;
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;

    const totalBlockH = lines.length * lineHeight;
    const startBaselineY = bottomY - totalBlockH + lineHeight * 0.82;

    if (style === "xiaohongshuClean") {
        let maxLineW = 0;
        for (const line of lines) {
            const lw = line.reduce((sum, sp) => sum + measureWidth(sp.text, sp.isHighlight), 0);
            if (lw > maxLineW) maxLineW = lw;
        }
        const padX = baseFontSize * 0.65;
        const padY = baseFontSize * 0.36;
        drawRoundedRect(
            ctx,
            centerX - maxLineW / 2 - padX,
            bottomY - totalBlockH - padY * 0.5,
            maxLineW + padX * 2,
            totalBlockH + padY,
            baseFontSize * 0.45,
        );
        ctx.fillStyle = "rgba(18, 18, 22, 0.72)";
        ctx.fill();
    }

    lines.forEach((line, lineIdx) => {
        const baselineY = startBaselineY + lineIdx * lineHeight;
        const lineWidth = line.reduce((sum, sp) => sum + measureWidth(sp.text, sp.isHighlight), 0);
        let cursorX = centerX - lineWidth / 2;

        for (const span of line) {
            const size = span.isHighlight ? Math.round(baseFontSize * highlightScale) : baseFontSize;
            const weight = style === "xiaohongshuClean" ? 700 : 900;
            ctx.font = `${weight} ${size}px ${DEFAULT_FONT_FAMILY}`;
            const w = ctx.measureText(span.text).width;

            if (style === "douyinBold" || style === "promoCard") {
                ctx.lineWidth = Math.max(3, size * 0.16);
                ctx.strokeStyle = "#111111";
                ctx.strokeText(span.text, cursorX, baselineY);
            }
            ctx.fillStyle = span.isHighlight
                ? style === "xiaohongshuClean"
                    ? "#FF5C77"
                    : "#FFE600"
                : "#FFFFFF";
            ctx.fillText(span.text, cursorX, baselineY);
            cursorX += w;
        }
    });
    ctx.restore();
}
