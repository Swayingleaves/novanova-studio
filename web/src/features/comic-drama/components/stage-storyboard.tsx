"use client";

import { productionParameterLabel } from "../lib/production-labels";

import { translateMessage } from "@/features/locale/translate";
import { useTranslation } from "@/features/locale/use-translation";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Dropdown, Empty, Form, Image, Input, InputNumber, Modal, Progress, Select, Space, Spin, Tag, Tooltip } from "antd";
import {
    AlertCircle,
    Captions,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Clapperboard,
    Copy,
    Download,
    Edit,
    Eye,
    EyeOff,
    ExternalLink,
    Film,
    Grid,
    Image as ImageIcon,
    Info,
    Layers,
    LayoutGrid,
    Maximize2,
    Pause,
    Play,
    RotateCcw,
    Save,
    SkipBack,
    SkipForward,
    Sliders,
    Sparkles,
    Type,
    Music2,
    Plus,
    Trash2,
    Video,
    Volume2,
    VolumeX,
    ZoomIn,
    ZoomOut,
} from "lucide-react";

import { listComicDramaAssetVersions, readComicDramaMediaSource, readComicDramaMediaUrl } from "@/services/api/comic-drama";
import { getServerMediaInfo } from "@/services/api/server-media";
import { EpisodeMergedVideoPanel } from "./episode-merged-video-panel";
import { readAudioMetadata, uploadAudioFile } from "@/features/storage/services/audio-storage";
import { downloadMedia } from "@/features/storage/services/media-download";
import { createMediaDownloadFileName } from "@/features/storage/services/media-download-name";
import { nanoid } from "nanoid";
import { useMediaAutoRefresh } from "../hooks/use-media-auto-refresh";
import { usePendingImpactTargets } from "../hooks/use-pending-impact-targets";
import { useComicDramaErrorGuide } from "../hooks/use-comic-drama-error-guide";
import { formatTextBillingRate, resolveModelTextBillingConfiguration } from "@/shared/lib/token-billing";
import { modelOptionName, useEffectiveConfig } from "@/features/settings/stores/use-config-store";
import { useComicDramaStore } from "../stores/use-comic-drama-store";
import type { ComicDramaAssetVersion, ComicDramaMediaResult, ComicDramaShot, ComicDramaShotInput, ComicDramaTimelineText, ComicDramaTimelineTextInput, ComicDramaVoiceTrack, ComicDramaVoiceTrackInput, StoryboardFontFamily } from "../types";
import { cameraMovementOptions } from "../lib/production-labels";
import { ShotGenerationModal } from "./shot-generation-modal";
import { getStoryboardFonts, getStoryboardFontOptions } from "./storyboard-fonts";
import "./storyboard-fonts.css";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { availableTextTrackPlacement, buildShotIntervals, clampPreviewPosition, clampTimelineStart, reorderTimelineTexts, timelineTextOverlaps, visibleTimelineTexts, voiceTrackEndMs, voiceTrackSourceTimeMs } from "./storyboard-timeline";

const getShotSizes = (translate = translateMessage) => ([
    { value: "多景别", label: "多景别" },
    { value: "远景", label: translate("comicDrama.extremeLongShot") },
    { value: "全景", label: translate("comicDrama.longShot") },
    { value: "中景", label: translate("comicDrama.mediumShot_ff6483") },
    { value: "近景", label: translate("comicDrama.mediumCloseUp") },
    { value: "特写", label: translate("comicDrama.closeUp") },
    { value: "大特写", label: translate("comicDrama.extremeCloseUp") },
]);

const getStatusMap = (translate = translateMessage): Record<string, { label: string; color: string }> => ({
    draft: { label: translate("comicDrama.draft"), color: "default" },
    ready: { label: translate("comicDrama.ready_b796f2"), color: "blue" },
    generating: { label: translate("comicDrama.generating"), color: "processing" },
    completed: { label: translate("comicDrama.completed_e99b48"), color: "success" },
    failed: { label: translate("comicDrama.failed_3e3c80"), color: "error" },
    needsUpdate: { label: translate("comicDrama.needsUpdate"), color: "warning" },
});

const getAssetTypeConfig = (translate = translateMessage): Record<string, { label: string; color: string }> => ({
    character: { label: translate("comicDrama.character"), color: "blue" },
    scene: { label: translate("comicDrama.scene"), color: "green" },
    prop: { label: translate("comicDrama.prop"), color: "purple" },
});

const getVariantTypeLabels = (translate = translateMessage): Record<string, string> => ({
    default: translate("comicDrama.defaultBaseline"),
    costume: translate("comicDrama.costumeChange"),
    age: translate("comicDrama.agePeriod"),
    weather: translate("comicDrama.lightingWeather"),
    status: translate("comicDrama.damageTransformation"),
});

const PPS_MIN = 16;
const PPS_MAX = 130;
/** 时间轴左侧安全留白，保证 0s 处的播放头把手与拖拽热区不被滚动容器裁切。 */
const TIMELINE_LEFT_PADDING = 8;
/** 拖动播放头靠近左右边缘时触发轨道自动滚动的阈值与速度（px/s）。 */
const SCRUB_EDGE_ZONE_PX = 40;
const SCRUB_EDGE_MIN_SPEED = 240;
const SCRUB_EDGE_MAX_EXTRA_SPEED = 1100;
const EMPTY_VOICE_TRACKS: ComicDramaVoiceTrack[] = [];
const EMPTY_TIMELINE_TEXTS: ComicDramaTimelineText[] = [];
type TimelineClipDraft = { kind: "text"; item: ComicDramaTimelineTextInput } | { kind: "audio"; item: ComicDramaVoiceTrackInput };
type TimelineClipDrag = { id: string; kind: TimelineClipDraft["kind"]; mode: "move" | "left" | "right"; pointerX: number; original: TimelineClipDraft; latest: TimelineClipDraft; reorder?: ComicDramaTimelineText[] };

function pad2(n: number) {
    return String(n).padStart(2, "0");
}

function fmtTime(sec: number) {
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const remainder = s - m * 60;
    return `${pad2(m)}:${remainder.toFixed(1).padStart(4, "0")}`;
}

/** 格式化模型名称：去除渠道或配置标识前缀（如 qiCBKIt9WescQN6oItB2I::minimax_h3_lightx2v_v5 -> minimax_h3_lightx2v_v5）。 */
function formatModelName(model?: string): string {
    if (!model) return "";
    const trimmed = String(model).trim();
    if (trimmed.includes("::")) {
        const parts = trimmed.split("::");
        return parts.slice(1).join("::").trim();
    }
    return trimmed;
}

/** 从媒体任务输入快照或生成结果中解析出真实的视频时长（秒）。 */
function getMediaDuration(media?: ComicDramaMediaResult): number | undefined {
    if (!media) return undefined;
    const input = (media.inputSnapshot as Record<string, unknown>) || {};
    const settings = (input.settings as Record<string, unknown>) || {};
    const result = (media.resultData as Record<string, unknown>) || {};
    const item = (result.item as Record<string, unknown>) || {};

    const candidates = [
        result.duration,
        result.videoSeconds,
        result.seconds,
        item.duration,
        item.videoSeconds,
        item.seconds,
        settings.videoSeconds,
        settings.seconds,
        settings.duration,
        input.videoSeconds,
        input.seconds,
        input.duration,
    ];

    for (const val of candidates) {
        if (typeof val === "number" && Number.isFinite(val) && val > 0) {
            return val;
        }
        if (typeof val === "string") {
            const parsed = parseFloat(val);
            if (Number.isFinite(parsed) && parsed > 0) {
                return parsed;
            }
        }
    }
    return undefined;
}

/** 判断媒体是否为视频格式。 */
function isVideoMedia(media?: ComicDramaMediaResult, url?: string): boolean {
    if (media?.mediaType === "video") return true;
    if (media?.mediaType === "image") return false;
    if (!url) return false;
    const cleanUrl = url.toLowerCase().split("?")[0].split("#")[0];
    if (cleanUrl.endsWith(".mp4") || cleanUrl.endsWith(".webm") || cleanUrl.endsWith(".mov") || cleanUrl.endsWith(".m4v")) {
        return true;
    }
    if (
        cleanUrl.endsWith(".png") ||
        cleanUrl.endsWith(".jpg") ||
        cleanUrl.endsWith(".jpeg") ||
        cleanUrl.endsWith(".webp") ||
        cleanUrl.endsWith(".gif") ||
        cleanUrl.endsWith(".svg")
    ) {
        return false;
    }
    return true;
}

/** 尝试从任务结果数据中读取封面图/缩略图地址。 */
function readComicDramaThumbnailUrl(resultData?: Record<string, unknown>): string {
    if (!resultData) return "";
    const item = resultData.item && typeof resultData.item === "object" ? (resultData.item as Record<string, unknown>) : undefined;
    const items = Array.isArray(resultData.items) ? (resultData.items as Record<string, unknown>[]) : [];
    const firstItem = items[0];
    const candidate =
        resultData.coverUrl ||
        resultData.thumbnailUrl ||
        resultData.posterUrl ||
        resultData.firstFrameUrl ||
        item?.coverUrl ||
        item?.thumbnailUrl ||
        item?.posterUrl ||
        item?.firstFrameUrl ||
        firstItem?.coverUrl ||
        firstItem?.thumbnailUrl;
    return typeof candidate === "string" ? candidate : "";
}

/** 分镜时间轴片段缩略预览：视频解码并显示首帧预览，未生成视频直接显示默认视频图标（无色纯净灰黑底）。 */
function TimelineClipThumbnail({
    url,
    hasVideo,
    posterUrl,
    alt,
}: {
    url: string;
    hasVideo: boolean;
    posterUrl?: string;
    alt: string;
}) {
    const translate = useTranslation();
    const [loadError, setLoadError] = useState(false);
    const videoRef = useRef<HTMLVideoElement>(null);

    // 未生成视频或视频加载失败：直接显示默认视频图标，不带有色背景
    if (!hasVideo || !url || loadError) {
        return (
            <div className="flex h-full w-full items-center justify-center bg-[var(--studio-surface-raised)] text-[var(--studio-muted)]">
                <Video className="size-5 text-[var(--studio-muted)]" />
            </div>
        );
    }

    const videoSrc = url.includes("#") ? url : `${url}#t=0.001`;

    return (
        <div className="relative h-full w-full overflow-hidden bg-black">
            <video
                ref={videoRef}
                src={videoSrc}
                poster={posterUrl || undefined}
                preload="metadata"
                muted
                playsInline
                onError={() => setLoadError(true)}
                onLoadedMetadata={(e) => {
                    try {
                        if (e.currentTarget.currentTime === 0) {
                            e.currentTarget.currentTime = 0.001;
                        }
                    } catch {}
                }}
                className="h-full w-full object-cover pointer-events-none opacity-85 group-hover:opacity-100 transition-opacity"
            />
        </div>
    );
}

/**
 * 激活/选中态：与左侧主导航（globals.css 的 .sidebar-rail-item-active）用同一组变量。
 * 走内联样式而不是 `bg-[var(--studio-primary)]` 这类任意值工具类 —— 任意值工具类依赖样式表下发，
 * 浏览器持有旧样式表（HMR 只热更 JS 不重取 CSS）时会静默失效，只剩继承来的白字。
 */
const ACTIVE_STYLE = { background: "var(--studio-action)", color: "var(--studio-action-foreground)" };

/** 分镜板组件：支持多轨精剪、字幕拖拽、音画对齐与成片导出。 */
export function StageStoryboard({
    pauseAutoSave = false,
    externalEpisodeId,
    onCollapseTimeline,
}: {
    pauseAutoSave?: boolean;
    /** 外部全局分集切换器传入的分集ID，变化时同步内部筛选。 */
    externalEpisodeId?: string;
    /** 嵌入一体化工作台时用于收起多轨精剪返回分镜清单。 */
    onCollapseTimeline?: () => void;
}) {
    const translate = useTranslation();
    const { message, modal } = App.useApp();
    const copyText = useCopyText();
    const { handleGenerationError } = useComicDramaErrorGuide();
    const pendingImpactTargets = usePendingImpactTargets();
    const workspace = useComicDramaStore((state) => state.workspace);
    const composePromptsBatch = useComicDramaStore((state) => state.composePromptsBatch);
    // 重新生成最终提示词沿用「生成并采用」链路：模型取默认文本模型，按 Token 实时结算。
    const modelConfig = useEffectiveConfig();
    const setActiveStage = useComicDramaStore((state) => state.setActiveStage);
    const saveShot = useComicDramaStore((state) => state.saveShot);
    const saveTimelineText = useComicDramaStore((state) => state.saveTimelineText);
    const deleteTimelineText = useComicDramaStore((state) => state.deleteTimelineText);
    const deleteTextTrack = useComicDramaStore((state) => state.deleteTextTrack);
    const syncTimelineSubtitles = useComicDramaStore((state) => state.syncTimelineSubtitles);
    const saveVoiceTrack = useComicDramaStore((state) => state.saveVoiceTrack);
    const pendingTimelineTexts = useComicDramaStore((state) => state.pendingTimelineTexts);
    const pendingTimelineVoices = useComicDramaStore((state) => state.pendingTimelineVoices);
    const queueTimelineText = useComicDramaStore((state) => state.queueTimelineText);
    const queueTimelineTextReorder = useComicDramaStore((state) => state.queueTimelineTextReorder);
    const queueTimelineVoice = useComicDramaStore((state) => state.queueTimelineVoice);
    const clearPendingTimelineText = useComicDramaStore((state) => state.clearPendingTimelineText);
    const clearPendingTimelineVoice = useComicDramaStore((state) => state.clearPendingTimelineVoice);
    const savePendingTimelineChanges = useComicDramaStore((state) => state.savePendingTimelineChanges);
    const timelineSaving = useComicDramaStore((state) => state.timelineSaving);
    const timelineSaveError = useComicDramaStore((state) => state.timelineSaveError);
    const pendingStage = useComicDramaStore((state) => state.pendingStage);

    // Filters & View Mode
    const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>(externalEpisodeId || "all");
    const [viewMode, setViewMode] = useState<"timeline" | "grid">("timeline");
    const [flipSide, setFlipSide] = useState<"preview" | "config">("preview");

    useEffect(() => {
        if (externalEpisodeId) {
            setSelectedEpisodeId(externalEpisodeId);
        }
    }, [externalEpisodeId]);

    // Timeline state
    const [pps, setPps] = useState<number>(46);
    const [currentTime, setCurrentTime] = useState<number>(0);
    const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
    const [selectedPreviewTimeMs, setSelectedPreviewTimeMs] = useState<number | null>(null);
    const [isPlaying, setIsPlaying] = useState<boolean>(false);
    const [isMuted, setIsMuted] = useState<boolean>(false);
    // 轨道开关仅控制当前工作台预览，不修改项目或导出内容。
    const [disabledTextTracks, setDisabledTextTracks] = useState<number[]>([]);
    const [audioTrackEnabled, setAudioTrackEnabled] = useState(true);
    const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
    const [previewVideoProgress, setPreviewVideoProgress] = useState({ sourceKey: "", currentTime: 0, duration: 0 });
    const [textDraft, setTextDraft] = useState<ComicDramaTimelineTextInput | null>(null);
    const [audioDraft, setAudioDraft] = useState<ComicDramaVoiceTrackInput | null>(null);
    const [audioFile, setAudioFile] = useState<File | null>(null);
    const [savingTrack, setSavingTrack] = useState(false);
    const [syncingSubtitles, setSyncingSubtitles] = useState(false);
    const [exportDialogOpen, setExportDialogOpen] = useState(false);
    const [shotDownloadingIds, setShotDownloadingIds] = useState<string[]>([]);
    const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
    const [audioErrors, setAudioErrors] = useState<Record<string, string>>({});
    const [previewRatio, setPreviewRatio] = useState(0);
    const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0 });
    const [textPositions, setTextPositions] = useState<Record<string, { x: number; y: number }>>({});
    const [textFontSizes, setTextFontSizes] = useState<Record<string, number>>({});
    const [selectedPreviewTextId, setSelectedPreviewTextId] = useState<string | null>(null);
    const [selectedTimelineNode, setSelectedTimelineNode] = useState<{ kind: "video" | "text" | "audio"; id: string } | null>(null);
    const [draggingPreviewTextId, setDraggingPreviewTextId] = useState<string | null>(null);
    const [clipDraft, setClipDraft] = useState<TimelineClipDraft | null>(null);
    const [textReorderDraft, setTextReorderDraft] = useState<ComicDramaTimelineText[]>([]);
    const clipDragRef = useRef<TimelineClipDrag | null>(null);
    const clearClipDragListenersRef = useRef<(() => void) | null>(null);
    const clipWasDraggedRef = useRef(false);

    useEffect(() => () => clearClipDragListenersRef.current?.(), []);

    // Project and assets
    const projectId = workspace?.projectId;

    useEffect(() => {
        setDisabledTextTracks([]);
        setAudioTrackEnabled(true);
    }, [projectId]);

    // 下载单个镜头已生成的视频：优先用存储键走后端代理，直链只作为兜底
    const downloadShotVideo = async (media: ComicDramaMediaResult | undefined) => {
        if (!media) return;
        const source = readComicDramaMediaSource(media.resultData);
        if (!source.storageKey && !source.url) {
            message.error(translate("comicDrama.videoDownloadFailed"));
            return;
        }
        if (shotDownloadingIds.includes(media.id)) return;
        setShotDownloadingIds((prev) => [...prev, media.id]);
        try {
            const extension = source.mimeType === "video/webm" ? "webm" : source.mimeType === "video/quicktime" ? "mov" : "mp4";
            await downloadMedia({ storageKey: source.storageKey, url: source.url }, createMediaDownloadFileName("video", extension));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("comicDrama.videoDownloadFailed"));
        } finally {
            setShotDownloadingIds((prev) => prev.filter((id) => id !== media.id));
        }
    };

    const episodes = workspace?.scriptProject.episodes || [];
    const shots = workspace?.shots || [];
    const mediaList = workspace?.media || [];
    const savedTimelineTexts = workspace?.timelineTexts || EMPTY_TIMELINE_TEXTS;
    const savedVoiceTracks = workspace?.voiceTracks || EMPTY_VOICE_TRACKS;
    const timelineTexts = useMemo(() => {
        // V36 将原有片段归入默认轨道；旧工作区响应尚未返回轨道编号时保持相同语义。
        const trackNumberOf = (item: ComicDramaTimelineText) => Number.isInteger(item.trackNumber) && item.trackNumber >= 0 && item.trackNumber <= 2 ? item.trackNumber : 0;
        const items = new Map<string, ComicDramaTimelineText>(savedTimelineTexts.map((item) => [
            item.id,
            { ...item, trackNumber: trackNumberOf(item) },
        ]));
        Object.values(pendingTimelineTexts).forEach((item) => items.set(item.id, { ...item, trackNumber: trackNumberOf(item) }));
        return [...items.values()];
    }, [savedTimelineTexts, pendingTimelineTexts]);
    const storyboardFontFamilies = [...new Set(timelineTexts.map((item) => item.fontFamily))].sort().join("|");
    useEffect(() => {
        if (!storyboardFontFamilies) return;
        let canceled = false;
        const families = new Set<StoryboardFontFamily>(["notoSansSc", ...(storyboardFontFamilies.split("|") as StoryboardFontFamily[])]);
        void Promise.all([...families].map(async (family) => {
            const font = getStoryboardFonts(translate)[family];
            if (!font) throw new Error(translate("comicDrama.unsupportedStoryboardFontCount", { value0: family }));
            const faces = await document.fonts.load(`400 16px ${font.cssFamily.split(",")[0]}`);
            if (!faces.length) throw new Error(translate("comicDrama.storyboardFontUnavailableInTheBrowserCount", { value0: font.label }));
        })).catch((error) => {
            if (!canceled) message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotLoadStoryboardFonts"));
        });
        return () => { canceled = true; };
    }, [storyboardFontFamilies, message]);
    const savedTextTrackCount = workspace?.textTrackCount;
    const textTrackCount = Math.min(3, Math.max(1,
        typeof savedTextTrackCount === "number" && Number.isInteger(savedTextTrackCount) ? savedTextTrackCount : 1,
        ...timelineTexts.map((item) => item.trackNumber + 1),
    ));
    const voiceTracks = useMemo(() => savedVoiceTracks.map((item) => pendingTimelineVoices[item.id] || item), [savedVoiceTracks, pendingTimelineVoices]);
    const pendingTimelineCount = Object.keys(pendingTimelineTexts).length + Object.keys(pendingTimelineVoices).length;

    useEffect(() => {
        if (!pendingTimelineCount || pauseAutoSave || pendingStage || textDraft || audioDraft || savingTrack || timelineSaveError) return;
        const interval = window.setInterval(() => {
            if (!clipDragRef.current && !textDragRef.current) void savePendingTimelineChanges();
        }, 15000);
        return () => window.clearInterval(interval);
    }, [pendingTimelineCount, pauseAutoSave, pendingStage, textDraft, audioDraft, savingTrack, timelineSaveError, savePendingTimelineChanges]);
    const assets = workspace?.assets || [];
    const promptVersions = workspace?.promptVersions || [];

    // 就地创建视频任务后，分镜板需自行同步媒体状态，避免只能到媒体生成中心查看完成结果。
    useMediaAutoRefresh(mediaList);

    // Asset versions lookup (assetId -> ComicDramaAssetVersion[])
    const [versionsByAsset, setVersionsByAsset] = useState<Record<string, ComicDramaAssetVersion[]>>({});

    useEffect(() => {
        if (!projectId || assets.length === 0) return;
        let cancelled = false;
        Promise.all(assets.map(async (asset) => [asset.id, await listComicDramaAssetVersions(projectId, asset.id)] as const))
            .then((entries) => {
                if (!cancelled) setVersionsByAsset(Object.fromEntries(entries));
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [projectId, assets]);

    // Active Shot Quick Edit Form State
    const [editModalOpen, setEditModalOpen] = useState<boolean>(false);
    const [editForm] = Form.useForm<ComicDramaShotInput>();
    const [savingShot, setSavingShot] = useState<boolean>(false);
    const [copiedPromptType, setCopiedPromptType] = useState<"final" | "snapshot" | null>(null);
    // 当前镜头的最终提示词正在重新生成，避免重复点击重复扣费。
    const [regeneratingFinalPrompt, setRegeneratingFinalPrompt] = useState(false);
    // 就地生成镜头视频的目标镜头；非空即表示生成弹窗打开（多于一个即批量生成当前分集镜头）
    const [generationShotIds, setGenerationShotIds] = useState<string[]>([]);

    // Refs
    const stageRef = useRef<HTMLDivElement>(null);
    const previewSurfaceRef = useRef<HTMLDivElement>(null);
    const previewFrameRef = useRef<HTMLDivElement>(null);
    const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
    const textDragRef = useRef<
        | { mode: "move"; id: string; x: number; y: number }
        | { mode: "resize"; id: string; fontSize: number; pointerX: number; pointerY: number; halfWidth: number; halfHeight: number; latestFontSize: number }
        | null
    >(null);
    const textWasDraggedRef = useRef(false);
    const tlBodyRef = useRef<HTMLDivElement>(null);
    const tlContentRef = useRef<HTMLDivElement>(null);
    /** 「生成配置」面板的内容滚动容器，用于把两侧留白区的滚轮转发进来 */
    const configScrollRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const isScrubbingRef = useRef<boolean>(false);
    const scrubPointerOffsetRef = useRef<number>(0);
    const scrubInitialClientXRef = useRef<number>(0);
    const scrubPointerClientXRef = useRef<number>(0);
    const scrubAutoScrollRafRef = useRef<number | null>(null);
    const scrubLastFrameTsRef = useRef<number>(0);
    const ppsRef = useRef<number>(pps);
    const totalDurationRef = useRef<number>(0);
    ppsRef.current = pps;

    const filteredShots = useMemo(() => {
        return shots
            .filter((shot) => {
                if (selectedEpisodeId !== "all" && shot.sourceEpisodeId !== selectedEpisodeId) return false;
                return true;
            })
            .sort((a, b) => a.sortOrder - b.sortOrder);
    }, [shots, selectedEpisodeId]);
    const timelineShots = useMemo(() => [...shots].sort((first, second) => first.sortOrder - second.sortOrder), [shots]);

    // Real probed video durations (cached by shotId)
    const [realVideoDurations, setRealVideoDurations] = useState<Record<string, number>>({});

    // 查找镜头当前媒体：优先进行中的最新视频任务，其次最新带有效 URL 的完成视频，再回退最新视频记录避免失败覆盖已有成片。
    const getShotMedia = useCallback((shotId: string): ComicDramaMediaResult | undefined => {
        const shotMedia = mediaList.filter((m) => m.targetType === "shot" && m.targetId === shotId);
        return (
            shotMedia.find((m) => m.mediaType === "video" && (m.status === "queued" || m.status === "processing")) ||
            shotMedia.find((m) => m.mediaType === "video" && (m.status === "completed" || m.status === "needsUpdate") && Boolean(readComicDramaMediaUrl(m.resultData))) ||
            shotMedia.find((m) => m.mediaType === "video") ||
            shotMedia.find((m) => m.adopted) ||
            shotMedia.find((m) => m.status === "completed") ||
            shotMedia[0]
        );
    }, [mediaList]);

    // Find keyframe/image media for a given shot to serve as poster
    const getShotImagePoster = useCallback((shotId: string): string => {
        // needsUpdate 只代表上游有变更，历史结果仍要展示给用户。
        const imageMedia = mediaList.find(
            (m) => m.targetType === "shot" && m.targetId === shotId && m.mediaType === "image" && (m.adopted || m.status === "completed" || m.status === "needsUpdate")
        );
        if (imageMedia) {
            return readComicDramaMediaUrl(imageMedia.resultData);
        }
        return "";
    }, [mediaList]);

    // Calculate effective duration: Prioritize probed real video duration, then media settings duration, then shot planned duration
    const getShotDuration = useCallback(
        (shot: ComicDramaShot): number => {
            if (realVideoDurations[shot.id] && realVideoDurations[shot.id] > 0) {
                return realVideoDurations[shot.id];
            }
            const media = getShotMedia(shot.id);
            const mediaDur = getMediaDuration(media);
            if (mediaDur && mediaDur > 0) {
                return mediaDur;
            }
            return shot.durationSeconds || 3;
        },
        [realVideoDurations, getShotMedia]
    );

    // Proactively probe real video metadata for all shots with video
    useEffect(() => {
        timelineShots.forEach((shot) => {
            const media = getShotMedia(shot.id);
            const url = media ? readComicDramaMediaUrl(media.resultData) : "";
            const isVid = isVideoMedia(media, url);
            if (url && isVid && !realVideoDurations[shot.id]) {
                const v = document.createElement("video");
                v.preload = "metadata";
                v.src = url;
                v.onloadedmetadata = () => {
                    if (v.duration && Number.isFinite(v.duration) && v.duration > 0) {
                        const preciseDur = Math.round(v.duration * 10) / 10;
                        setRealVideoDurations((prev) => {
                            if (prev[shot.id] === preciseDur) return prev;
                            return { ...prev, [shot.id]: preciseDur };
                        });
                    }
                };
            }
        });
    }, [timelineShots, getShotMedia, realVideoDurations]);

    const totalDuration = useMemo(() => {
        return timelineShots.reduce((acc, shot) => acc + getShotDuration(shot), 0);
    }, [timelineShots, getShotDuration]);
    totalDurationRef.current = totalDuration;
    const filteredDuration = useMemo(() => {
        return filteredShots.reduce((acc, shot) => acc + getShotDuration(shot), 0);
    }, [filteredShots, getShotDuration]);
    const shotIntervals = useMemo(() => buildShotIntervals(timelineShots, getShotDuration), [timelineShots, getShotDuration]);
    const selectedEpisodeFirstInterval = useMemo(() => {
        if (selectedEpisodeId === "all") return null;
        return shotIntervals.find(({ shot }) => shot.sourceEpisodeId === selectedEpisodeId) || null;
    }, [selectedEpisodeId, shotIntervals]);
    const lastFocusedEpisodeKeyRef = useRef<string>("");

    /** 将底部时间轴横向滚动到目标秒数附近，确保切换分集或首次进入时目标镜头进入可视区。 */
    const scrollTimelineToTime = useCallback((timeSec: number) => {
        window.requestAnimationFrame(() => {
            if (!tlBodyRef.current) return;
            tlBodyRef.current.scrollLeft = Math.max(0, timeSec * pps + TIMELINE_LEFT_PADDING - 24);
        });
    }, [pps]);

    /** 将播放头与底部轨道定位到指定分集首镜（全集则回到起点）。 */
    const focusEpisodeOnTimeline = useCallback((episodeId: string) => {
        setIsPlaying(false);
        setSelectedShotId(null);
        setSelectedPreviewTextId(null);
        setSelectedTimelineNode(null);
        if (episodeId === "all") {
            setCurrentTime(0);
            scrollTimelineToTime(0);
            return;
        }
        const target = shotIntervals.find(({ shot }) => shot.sourceEpisodeId === episodeId);
        if (target) {
            const targetSec = target.startMs / 1000;
            setCurrentTime(targetSec);
            scrollTimelineToTime(targetSec);
        }
    }, [shotIntervals, scrollTimelineToTime]);

    // 首次进入多轨精剪或外部切换分集时自动跳到本集首镜，避免停在更早的其它分集或孤儿未生成镜头上。
    useEffect(() => {
        const focusKey = `${projectId || ""}:${selectedEpisodeId}`;
        if (selectedEpisodeId === "all") {
            lastFocusedEpisodeKeyRef.current = focusKey;
            return;
        }
        if (!selectedEpisodeFirstInterval || lastFocusedEpisodeKeyRef.current === focusKey) {
            return;
        }
        lastFocusedEpisodeKeyRef.current = focusKey;
        const targetSec = selectedEpisodeFirstInterval.startMs / 1000;
        setIsPlaying(false);
        setSelectedShotId(null);
        setSelectedPreviewTextId(null);
        setSelectedTimelineNode(null);
        setCurrentTime(targetSec);
        scrollTimelineToTime(targetSec);
    }, [projectId, selectedEpisodeId, selectedEpisodeFirstInterval, scrollTimelineToTime]);

    // Locate active shot and local offset at time t
    const locate = useCallback(
        (t: number) => {
            if (timelineShots.length === 0) return { index: 0, local: 0, shot: null };
            let acc = 0;
            for (let i = 0; i < timelineShots.length; i++) {
                const s = timelineShots[i];
                const dur = getShotDuration(s);
                if (t < acc + dur || i === timelineShots.length - 1) {
                    return {
                        index: i,
                        local: Math.min(Math.max(t - acc, 0), dur),
                        shot: s,
                    };
                }
                acc += dur;
            }
            const last = timelineShots[timelineShots.length - 1];
            return {
                index: timelineShots.length - 1,
                local: last ? getShotDuration(last) : 0,
                shot: last,
            };
        },
        [timelineShots, getShotDuration]
    );

    const { index: playheadIndex, local: playheadLocalTime } = useMemo(
        () => locate(currentTime),
        [locate, currentTime]
    );
    const selectedIndex = selectedShotId === null ? -1 : timelineShots.findIndex((shot) => shot.id === selectedShotId);
    const activeIndex = selectedIndex >= 0 ? selectedIndex : playheadIndex;
    const activeShot = timelineShots[activeIndex] || null;
    const previewTimeMs = selectedIndex >= 0 ? selectedPreviewTimeMs ?? shotIntervals[selectedIndex].startMs : Math.round(currentTime * 1000);
    const localTime = selectedIndex >= 0 ? Math.max(0, (previewTimeMs - shotIntervals[selectedIndex].startMs) / 1000) : playheadLocalTime;

    useEffect(() => {
        if (isPlaying) {
            setSelectedShotId(null);
            setSelectedTimelineNode(null);
            setSelectedPreviewTextId(null);
        }
    }, [isPlaying]);
    const projectDurationMs = Math.round(totalDuration * 1000);
    const activeTexts = useMemo(() => visibleTimelineTexts(timelineTexts, previewTimeMs).filter((item) => !disabledTextTracks.includes(item.trackNumber)), [timelineTexts, previewTimeMs, disabledTextTracks]);
    const scheduledVoices = useMemo(() => voiceTracks.filter((track) => track.audioStorageKey && voiceTrackEndMs(track) !== null), [voiceTracks]);

    // 媒体 URL 由后端存储标识解析，不把可能过期的下载地址写入项目数据。
    useEffect(() => {
        const keys = [...new Set(voiceTracks.map((track) => track.audioStorageKey).filter((key): key is string => Boolean(key)))];
        let cancelled = false;
        Promise.all(keys.map(async (key) => {
            try {
                const media = await getServerMediaInfo(key);
                if (!media.url) throw new Error(translate("comicDrama.audioUrlUnavailable"));
                return { key, url: media.url, error: "" };
            } catch (error) {
                return { key, url: "", error: error instanceof Error ? error.message : translate("comicDrama.couldNotLoadAudio") };
            }
        })).then((items) => {
            if (cancelled) return;
            setAudioUrls(Object.fromEntries(items.filter((item) => item.url).map((item) => [item.key, item.url])));
            setAudioErrors(Object.fromEntries(items.filter((item) => item.error).map((item) => [item.key, item.error])));
        });
        return () => { cancelled = true; };
    }, [voiceTracks]);

    useEffect(() => {
        const surface = previewSurfaceRef.current;
        if (!surface) return;
        const update = () => setPreviewBounds({ width: surface.clientWidth, height: surface.clientHeight });
        update();
        const observer = new ResizeObserver(update);
        observer.observe(surface);
        return () => observer.disconnect();
    }, [viewMode, flipSide, workspace?.projectId]);

    useEffect(() => {
        const [width, height] = (workspace?.settings.aspectRatio || "").split(":").map(Number);
        setPreviewRatio(width > 0 && height > 0 ? width / height : 0);
    }, [workspace?.settings.aspectRatio, activeShot?.id]);

    useEffect(() => {
        const projectTimeMs = Math.round(currentTime * 1000);
        scheduledVoices.forEach((track) => {
            const audio = audioRefs.current[track.id];
            if (!audio) return;
            const sourceTimeMs = voiceTrackSourceTimeMs(track, projectTimeMs);
            audio.muted = isMuted || !audioTrackEnabled;
            if (sourceTimeMs === null || !isPlaying || !audioTrackEnabled) {
                audio.pause();
                if (sourceTimeMs !== null && Math.abs(audio.currentTime * 1000 - sourceTimeMs) > 50) audio.currentTime = sourceTimeMs / 1000;
                return;
            }
            if (Math.abs(audio.currentTime * 1000 - sourceTimeMs) > 250) audio.currentTime = sourceTimeMs / 1000;
            if (audio.paused && !audioErrors[track.audioStorageKey!]) audio.play().catch(() => setAudioErrors((current) => current[track.audioStorageKey!] ? current : { ...current, [track.audioStorageKey!]: translate("comicDrama.theBrowserCouldNotPlayTheAudioCheckTheFile") }));
        });
    }, [currentTime, isPlaying, isMuted, audioTrackEnabled, scheduledVoices, audioUrls, audioErrors]);

    const openNewText = () => {
        const startMs = Math.round(currentTime * 1000);
        if (projectDurationMs - startMs < 100) { message.warning(translate("comicDrama.cannotAddTextWithin01SecondsOfTheProject")); return; }
        const placement = availableTextTrackPlacement(timelineTexts, startMs, projectDurationMs);
        if (!placement) { message.warning(translate("comicDrama.allThreeTextTracksAlreadyContainClipsAtThisTime")); return; }
        setIsPlaying(false);
        setFlipSide("preview");
        const item = { id: nanoid(), content: translate("comicDrama.text"), startMs, endMs: placement.endMs, trackNumber: placement.trackNumber, positionX: 0.5, positionY: 0.82 - placement.trackNumber * 0.14, fontSize: 36, fontFamily: "notoSansSc" as const, color: "#ffffff", alignment: "center" as const, backgroundColor: null, revision: 0 };
        queueTimelineText(item);
        setSelectedPreviewTextId(item.id);
        setSelectedTimelineNode({ kind: "text", id: item.id });
    };

    const runSyncSubtitles = async (overwriteAuto: boolean) => {
        if (syncingSubtitles) return;
        setSyncingSubtitles(true);
        try {
            const shotDurationMsMap: Record<string, number> = {};
            for (const [shotId, sec] of Object.entries(realVideoDurations)) {
                if (Number.isFinite(sec) && sec > 0) {
                    shotDurationMsMap[shotId] = Math.round(sec * 1000);
                }
            }
            const res = await syncTimelineSubtitles({
                episodeId: selectedEpisodeId !== "all" ? selectedEpisodeId : null,
                overwriteAuto,
                shotDurationMsMap,
            });
            const parts: string[] = [];
            if (res.dialogueCreatedCount > 0) parts.push(`台词 ${res.dialogueCreatedCount} 条`);
            if (res.calloutCreatedCount > 0) parts.push(`花字 ${res.calloutCreatedCount} 条`);
            if (res.preservedManualCount > 0) parts.push(`保留手动修改 ${res.preservedManualCount} 条`);
            message.success(parts.length > 0 ? `字幕同步完成：${parts.join("，")}` : "字幕轨已是最新，无需新增条目");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "同步台词与花字失败");
        } finally {
            setSyncingSubtitles(false);
        }
    };

    const handleSyncSubtitlesClick = (overwriteAuto: boolean) => {
        if (!overwriteAuto) {
            void runSyncSubtitles(false);
            return;
        }
        modal.confirm({
            title: "覆盖重建本集自动字幕？",
            content: "将移除本集此前自动生成的字幕与花字片段，并按当前对白和花字重新生成。手动新增或手动编辑过的字幕会继续保留。",
            okText: "确认覆盖重建",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: () => runSyncSubtitles(true),
        });
    };

    const saveText = async (value: ComicDramaTimelineTextInput) => {
        const current = useComicDramaStore.getState().workspace?.timelineTexts.find((item) => item.id === value.id);
        if (!value.content.trim() || (!current && (value.startMs < 0 || value.endMs <= value.startMs || value.endMs > projectDurationMs
            || value.trackNumber < 0 || value.trackNumber >= textTrackCount
            || timelineTexts.some((item) => item.id !== value.id && item.trackNumber === value.trackNumber && timelineTextOverlaps(item, value))))) {
            message.error(translate("comicDrama.enterTextAndEnsureClipsOnTheSameTextTrack"));
            return false;
        }
        setSavingTrack(true);
        try {
            const editedFields = { content: value.content.trim(), fontSize: value.fontSize, fontFamily: value.fontFamily, color: value.color,
                alignment: value.alignment, backgroundColor: value.backgroundColor };
            const saved = await saveTimelineText({ ...(current || value), ...editedFields });
            const pending = useComicDramaStore.getState().pendingTimelineTexts[value.id];
            if (current && pending) queueTimelineText({ ...pending, ...editedFields, revision: saved.revision });
            else clearPendingTimelineText(value.id);
            message.success(translate("comicDrama.textClipSaved"));
            return true;
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotSaveTheTextClip"));
            return false;
        } finally {
            setSavingTrack(false);
        }
    };

    const openNewAudio = () => {
        setIsPlaying(false);
        setAudioFile(null);
        setAudioDraft({ id: `voice_${nanoid()}`, trackType: "music", content: "", voiceModel: "", speechRate: 1, tone: "", emotion: "", status: "ready", revision: 0, audioStorageKey: null, audioDurationMs: null, timelineStartMs: Math.round(currentTime * 1000), trimStartMs: 0, trimEndMs: null });
    };

    const saveAudio = async (draft: ComicDramaVoiceTrackInput) => {
        if (!draft.content.trim()) { message.error(translate("comicDrama.enterAudioEntryContent")); return false; }
        setSavingTrack(true);
        try {
            let value = draft;
            if (audioFile) {
                const uploaded = await uploadAudioFile(audioFile);
                value = { ...value, audioStorageKey: uploaded.storageKey, audioDurationMs: uploaded.durationMs, trimStartMs: value.trimStartMs ?? 0, trimEndMs: value.trimEndMs ?? uploaded.durationMs, timelineStartMs: value.timelineStartMs ?? Math.round(currentTime * 1000) };
                setAudioDraft(value);
                setAudioFile(null);
            }
            if (!value.audioStorageKey || !value.audioDurationMs) throw new Error(translate("comicDrama.uploadAnAudioFile"));
            if (value.timelineStartMs == null || value.trimStartMs == null || value.trimEndMs == null) throw new Error(translate("comicDrama.setTheAudioPositionAndTrimRange"));
            if (value.trimEndMs <= value.trimStartMs || value.trimEndMs > value.audioDurationMs || value.timelineStartMs + value.trimEndMs - value.trimStartMs > projectDurationMs) throw new Error(translate("comicDrama.theTrimRangeExceedsTheFileOrProjectDuration"));
            if (Object.keys(useComicDramaStore.getState().pendingTimelineTexts).length + Object.keys(useComicDramaStore.getState().pendingTimelineVoices).length > 0 && !await savePendingTimelineChanges()) throw new Error(translate("comicDrama.resolveUnsavedTimelineChangesFirst"));
            const current = useComicDramaStore.getState().workspace?.voiceTracks.find((item) => item.id === value.id);
            await saveVoiceTrack({ ...value, revision: current?.revision ?? value.revision, content: value.content.trim() });
            clearPendingTimelineVoice(value.id);
            setAudioDraft(null);
            message.success(translate("comicDrama.audioClipSaved"));
            return true;
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotSaveTheAudioClip"));
            return false;
        } finally {
            setSavingTrack(false);
        }
    };

    const movePreviewText = (event: React.PointerEvent<HTMLButtonElement>) => {
        const dragging = textDragRef.current;
        const frame = previewFrameRef.current;
        if (!dragging || !frame) return;
        if (dragging.mode === "resize") {
            const deltaX = event.clientX - dragging.pointerX;
            const deltaY = event.clientY - dragging.pointerY;
            const radiusSquared = dragging.halfWidth ** 2 + dragging.halfHeight ** 2;
            const scale = 1 + (deltaX * dragging.halfWidth + deltaY * dragging.halfHeight) / radiusSquared;
            const fontSize = Math.max(12, Math.min(120, Math.round(dragging.fontSize * scale)));
            if (Math.abs(deltaX) + Math.abs(deltaY) > 3) {
                textWasDraggedRef.current = true;
                setDraggingPreviewTextId(dragging.id);
            }
            textDragRef.current = { ...dragging, latestFontSize: fontSize };
            setTextFontSizes((current) => current[dragging.id] === fontSize ? current : { ...current, [dragging.id]: fontSize });
            return;
        }
        const bounds = frame.getBoundingClientRect();
        const x = clampPreviewPosition((event.clientX - bounds.left) / bounds.width, event.currentTarget.offsetWidth, bounds.width);
        const y = clampPreviewPosition((event.clientY - bounds.top) / bounds.height, event.currentTarget.offsetHeight, bounds.height);
        if (Math.abs(x - dragging.x) + Math.abs(y - dragging.y) > 0.002) {
            textWasDraggedRef.current = true;
            setDraggingPreviewTextId(dragging.id);
        }
        textDragRef.current = { ...dragging, x, y };
        setTextPositions((current) => ({ ...current, [dragging.id]: { x, y } }));
    };

    const finishPreviewTextDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
        const dragging = textDragRef.current;
        textDragRef.current = null;
        setDraggingPreviewTextId(null);
        if (!dragging) return;
        event.currentTarget.releasePointerCapture(event.pointerId);
        if (dragging.mode === "resize") {
            setTextFontSizes((current) => { const next = { ...current }; delete next[dragging.id]; return next; });
            const text = timelineTexts.find((item) => item.id === dragging.id);
            if (event.type !== "pointercancel" && text && dragging.latestFontSize !== text.fontSize) {
                queueTimelineText({ ...text, fontSize: dragging.latestFontSize });
            }
            return;
        }
        const text = timelineTexts.find((item) => item.id === dragging.id);
        if (text && (text.positionX !== dragging.x || text.positionY !== dragging.y)) {
            const updated = { ...text, positionX: dragging.x, positionY: dragging.y };
            queueTimelineText(updated);
            setTextPositions((current) => { const next = { ...current }; delete next[updated.id]; return next; });
        }
    };

    const startClipDrag = (event: React.PointerEvent<HTMLButtonElement>, original: TimelineClipDraft) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        if (event.pointerType !== "mouse") event.preventDefault();
        setIsPlaying(false);
        const mode = (event.target as HTMLElement).dataset.edge as TimelineClipDrag["mode"] | undefined;
        clipDragRef.current = { id: original.item.id, kind: original.kind, mode: mode || "move", pointerX: event.clientX, original, latest: original };
        clipWasDraggedRef.current = false;
        const pointerId = event.pointerId;
        const onMove = (pointerEvent: PointerEvent) => {
            if (pointerEvent.pointerId === pointerId) moveClip(pointerEvent.clientX);
        };
        const onUp = (pointerEvent: PointerEvent) => {
            if (pointerEvent.pointerId !== pointerId) return;
            clearClipDragListenersRef.current?.();
            finishClipDrag();
        };
        const onCancel = (pointerEvent: PointerEvent) => {
            if (pointerEvent.pointerId !== pointerId) return;
            clearClipDragListenersRef.current?.();
            clipDragRef.current = null;
            clipWasDraggedRef.current = false;
            setClipDraft(null);
            setTextReorderDraft([]);
        };
        clearClipDragListenersRef.current?.();
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);
        clearClipDragListenersRef.current = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onCancel);
            clearClipDragListenersRef.current = null;
        };
    };

    const moveClip = (clientX: number) => {
        const drag = clipDragRef.current;
        if (!drag) return;
        const deltaMs = Math.round((clientX - drag.pointerX) * 1000 / pps);
        if (Math.abs(deltaMs) < 20) return;
        clipWasDraggedRef.current = true;
        let latest: TimelineClipDraft;
        if (drag.original.kind === "text") {
            const item = drag.original.item;
            const durationMs = item.endMs - item.startMs;
            const startMs = drag.mode === "move" ? clampTimelineStart(item.startMs + deltaMs, durationMs, projectDurationMs)
                : drag.mode === "left" ? Math.max(0, Math.min(item.endMs - 100, item.startMs + deltaMs)) : item.startMs;
            const endMs = drag.mode === "right" ? Math.max(item.startMs + 100, Math.min(projectDurationMs, item.endMs + deltaMs))
                : drag.mode === "move" ? startMs + durationMs : item.endMs;
            latest = { kind: "text", item: { ...item, startMs, endMs } };
            if (drag.mode === "move") {
                const reordered = reorderTimelineTexts(timelineTexts, item.id, startMs);
                drag.reorder = reordered.length ? reordered : undefined;
                setTextReorderDraft(reordered);
            }
        } else {
            const item = drag.original.item;
            const start = item.timelineStartMs || 0;
            const trimStart = item.trimStartMs || 0;
            const trimEnd = item.trimEndMs || 0;
            const durationMs = trimEnd - trimStart;
            if (drag.mode === "move") latest = { kind: "audio", item: { ...item, timelineStartMs: clampTimelineStart(start + deltaMs, durationMs, projectDurationMs) } };
            else if (drag.mode === "left") {
                const nextTrimStart = Math.max(0, Math.min(trimEnd - 100, trimStart + deltaMs));
                const nextStart = Math.max(0, Math.min(projectDurationMs - (trimEnd - nextTrimStart), start + nextTrimStart - trimStart));
                latest = { kind: "audio", item: { ...item, timelineStartMs: nextStart, trimStartMs: nextTrimStart } };
            } else {
                const nextTrimEnd = Math.max(trimStart + 100, Math.min(item.audioDurationMs || trimEnd, projectDurationMs - start + trimStart, trimEnd + deltaMs));
                latest = { kind: "audio", item: { ...item, trimEndMs: nextTrimEnd } };
            }
        }
        drag.latest = latest;
        setClipDraft(latest);
    };

    const finishClipDrag = () => {
        const drag = clipDragRef.current;
        clipDragRef.current = null;
        if (!drag) return;
        if (!clipWasDraggedRef.current) { setClipDraft(null); setTextReorderDraft([]); return; }
        if (drag.latest.kind === "text") {
            const draggedText = drag.latest.item;
            if (drag.reorder?.length) {
                queueTimelineTextReorder(drag.reorder);
                setClipDraft(null);
                setTextReorderDraft([]);
                return;
            }
            if (timelineTexts.some((item) => item.id !== draggedText.id && item.trackNumber === draggedText.trackNumber && timelineTextOverlaps(item, draggedText))) {
                message.warning(translate("comicDrama.clipsOnTheSameTextTrackCannotOverlap"));
                setClipDraft(null);
                setTextReorderDraft([]);
                return;
            }
            queueTimelineText(drag.latest.item);
        }
        else queueTimelineVoice(drag.latest.item);
        setClipDraft(null);
        setTextReorderDraft([]);
    };

    const confirmDeleteText = (item: ComicDramaTimelineTextInput) => {
        modal.confirm({
            title: translate("comicDrama.deleteTextClip"),
            content: translate("comicDrama.deleteCount", { value0: item.content }),
            okText: translate("comicDrama.delete"), cancelText: translate("comicDrama.cancel"), okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    if (Object.keys(useComicDramaStore.getState().pendingTimelineTexts).length + Object.keys(useComicDramaStore.getState().pendingTimelineVoices).length > 0 && !await savePendingTimelineChanges()) throw new Error(translate("comicDrama.resolveUnsavedTimelineChangesFirst"));
                    await deleteTimelineText(item.id);
                    clearPendingTimelineText(item.id);
                    if (selectedPreviewTextId === item.id) setSelectedPreviewTextId(null);
                    if (selectedTimelineNode?.kind === "text" && selectedTimelineNode.id === item.id) setSelectedTimelineNode(null);
                    setTextDraft(null);
                    message.success(translate("comicDrama.textClipDeleted"));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotDeleteTheTextClip"));
                    throw error;
                }
            },
        });
    };

    const confirmDeleteTextTrack = (trackNumber: number) => {
        const clipCount = timelineTexts.filter((item) => item.trackNumber === trackNumber).length;
        modal.confirm({
            title: translate("comicDrama.deleteTextTrackCount", { value0: trackNumber }),
            content: clipCount ? translate("comicDrama.allCountTextClipsOnThisTrackWillAlsoBe", { value0: clipCount }) : translate("comicDrama.deleteThisTextTrack"),
            okText: translate("comicDrama.deleteTrack"), cancelText: translate("comicDrama.cancel"), okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    if (pendingTimelineCount && !await savePendingTimelineChanges()) throw new Error(translate("comicDrama.resolveUnsavedTimelineChangesFirst"));
                    await deleteTextTrack(trackNumber);
                    // 删除后后续轨道重新编号，临时开关随原轨道一起移动。
                    setDisabledTextTracks((tracks) => tracks.filter((number) => number !== trackNumber).map((number) => number > trackNumber ? number - 1 : number));
                    setSelectedPreviewTextId(null);
                    setSelectedTimelineNode(null);
                    message.success(translate("comicDrama.textTrackDeleted"));
                } catch (error) {
                    message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotDeleteTheTextTrack"));
                    throw error;
                }
            },
        });
    };

    const selectAudioFile = async (file: File | null) => {
        setAudioFile(file);
        if (!file) return;
        try {
            const metadata = await readAudioMetadata(file);
            setAudioDraft((current) => current ? { ...current, audioDurationMs: metadata.durationMs, trimStartMs: 0, trimEndMs: Math.min(metadata.durationMs, Math.max(100, projectDurationMs - (current.timelineStartMs || 0))) } : current);
        } catch (error) {
            setAudioFile(null);
            message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotParseAudio"));
        }
    };

    const removeAudioFromTimeline = async (item: ComicDramaVoiceTrackInput) => {
        setSavingTrack(true);
        try {
            if (Object.keys(useComicDramaStore.getState().pendingTimelineTexts).length + Object.keys(useComicDramaStore.getState().pendingTimelineVoices).length > 0 && !await savePendingTimelineChanges()) throw new Error(translate("comicDrama.resolveUnsavedTimelineChangesFirst"));
            const current = useComicDramaStore.getState().workspace?.voiceTracks.find((track) => track.id === item.id);
            await saveVoiceTrack({ ...item, revision: current?.revision ?? item.revision, timelineStartMs: null, trimStartMs: null, trimEndMs: null });
            clearPendingTimelineVoice(item.id);
            setAudioDraft(null);
            message.success(translate("comicDrama.audioRemovedFromTheTimelineTheAudioEntryAndFile"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : translate("comicDrama.couldNotRemoveTheAudioFromTheTimeline"));
        } finally {
            setSavingTrack(false);
        }
    };

    // 鼠标悬停位置仅用于显示时间辅助线，不参与播放位置计算。
    const [hoverTime, setHoverTime] = useState<number | null>(null);

    // 空格键仅切换播放状态，始终从当前进度线位置继续播放。
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (textDraft || audioDraft || editModalOpen) return;
            if (e.code === "Space" || e.key === " ") {
                const target = e.target as HTMLElement | null;
                if (
                    target &&
                    (target.tagName === "INPUT" ||
                        target.tagName === "TEXTAREA" ||
                        target.isContentEditable ||
                        target.closest("input, textarea, [contenteditable='true']"))
                ) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();

                setIsPlaying((prevPlaying) => !prevPlaying);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [textDraft, audioDraft, editModalOpen]);

    // Sync video play/pause and sound with isPlaying
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        video.muted = isMuted;
        if (isPlaying) {
            video.play().catch(() => {
                // If browser autoplay policy blocks unmuted audio on start, try muted
                if (!video.muted) {
                    video.muted = true;
                    video.play().catch(() => {});
                }
            });
        } else {
            video.pause();
        }
    }, [isPlaying, activeIndex, isMuted]);

    // Sync video playback currentTime with localTime when video is rendered
    useEffect(() => {
        const video = videoRef.current;
        if (!video || !isFinite(localTime)) return;
        const targetTime = Math.max(localTime, 0.001);
        if (!isPlaying) {
            if (Math.abs(video.currentTime - targetTime) > 0.05) {
                video.currentTime = targetTime;
            }
        } else {
            if (Math.abs(video.currentTime - targetTime) > 0.35) {
                video.currentTime = targetTime;
            }
        }
    }, [localTime, isPlaying]);

    // Playback loop when isPlaying
    useEffect(() => {
        if (!isPlaying || totalDuration <= 0) return;
        let animId: number;
        let lastTimestamp = performance.now();

        const step = (now: number) => {
            const delta = (now - lastTimestamp) / 1000;
            lastTimestamp = now;
            setCurrentTime((prev) => {
                const next = prev + delta;
                if (next >= totalDuration) {
                    setIsPlaying(false);
                    return 0;
                }
                return next;
            });
            animId = requestAnimationFrame(step);
        };

        animId = requestAnimationFrame(step);

        return () => {
            if (animId) {
                cancelAnimationFrame(animId);
            }
        };
    }, [isPlaying, totalDuration]);

    // Timeline navigation helpers
    const ensureTimeInView = useCallback((timeSec: number) => {
        const scroller = tlBodyRef.current;
        if (!scroller || scroller.clientWidth <= 0) return;
        const playheadX = timeSec * pps + TIMELINE_LEFT_PADDING;
        const viewLeft = scroller.scrollLeft;
        const viewRight = viewLeft + scroller.clientWidth;
        if (playheadX > viewRight - 24) {
            scroller.scrollLeft = Math.max(0, playheadX - scroller.clientWidth * 0.25);
        } else if (playheadX < viewLeft + 16) {
            scroller.scrollLeft = Math.max(0, playheadX - 24);
        }
    }, [pps]);

    useEffect(() => {
        if (!isPlaying || isScrubbingRef.current) return;
        const scroller = tlBodyRef.current;
        if (!scroller || scroller.clientWidth <= 0) return;
        const playheadX = currentTime * pps + TIMELINE_LEFT_PADDING;
        const viewLeft = scroller.scrollLeft;
        const viewRight = viewLeft + scroller.clientWidth;
        if (playheadX > viewRight - 40) {
            scroller.scrollLeft = Math.max(0, playheadX - scroller.clientWidth * 0.2);
        } else if (playheadX < viewLeft + 8) {
            scroller.scrollLeft = Math.max(0, playheadX - 24);
        }
    }, [currentTime, isPlaying, pps]);

    const seekToShotStart = (index: number) => {
        setSelectedShotId(null);
        setSelectedTimelineNode(null);
        const targetTime = (shotIntervals[index]?.startMs || 0) / 1000 + 0.05;
        setCurrentTime(targetTime);
        ensureTimeInView(targetTime);
    };

    const handlePrevShot = () => {
        if (activeIndex > 0) seekToShotStart(activeIndex - 1);
        else { setSelectedShotId(null); setSelectedTimelineNode(null); setCurrentTime(0); }
    };

    const handleNextShot = () => {
        if (activeIndex < timelineShots.length - 1) seekToShotStart(activeIndex + 1);
    };

    // Calculate time from clientX coordinate in timeline track
    const timeFromClientX = useCallback(
        (clientX: number) => {
            if (!tlContentRef.current) return 0;
            const rect = tlContentRef.current.getBoundingClientRect();
            const x = clientX - rect.left - TIMELINE_LEFT_PADDING;
            return Math.min(Math.max(x / pps, 0), totalDuration);
        },
        [pps, totalDuration]
    );

    // 点击刻度或使用方向键时，预览与播放头统一定位到所选时间。
    const seekTimelineTime = (time: number) => {
        setIsPlaying(false);
        setSelectedShotId(null);
        setSelectedTimelineNode(null);
        setSelectedPreviewTextId(null);
        setCurrentTime(Math.min(Math.max(time, 0), totalDuration));
    };

    const handleRulerKeyDown = (event: React.KeyboardEvent) => {
        const timeByKey: Record<string, number> = { ArrowLeft: currentTime - 1, ArrowRight: currentTime + 1, Home: 0, End: totalDuration };
        const time = timeByKey[event.key];
        if (time === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        const nextTime = Math.min(Math.max(time, 0), totalDuration);
        seekTimelineTime(nextTime);
        ensureTimeInView(nextTime);
    };

    const stopScrubAutoScroll = useCallback(() => {
        if (scrubAutoScrollRafRef.current !== null) {
            cancelAnimationFrame(scrubAutoScrollRafRef.current);
            scrubAutoScrollRafRef.current = null;
        }
        scrubLastFrameTsRef.current = 0;
    }, []);

    useEffect(() => () => stopScrubAutoScroll(), [stopScrubAutoScroll]);

    const updateScrubFromPointer = useCallback((clientX: number) => {
        const scroller = tlBodyRef.current;
        if (!scroller) return;
        const rect = scroller.getBoundingClientRect();
        const minViewportX = TIMELINE_LEFT_PADDING;
        const maxViewportX = Math.max(TIMELINE_LEFT_PADDING, scroller.clientWidth - TIMELINE_LEFT_PADDING);
        const playheadViewportX = Math.min(
            Math.max(clientX - rect.left - scrubPointerOffsetRef.current, minViewportX),
            maxViewportX
        );
        const nextTime = Math.min(
            Math.max((scroller.scrollLeft + playheadViewportX - TIMELINE_LEFT_PADDING) / ppsRef.current, 0),
            totalDurationRef.current
        );
        setCurrentTime(nextTime);
        setHoverTime(nextTime);
    }, []);

    const startScrubbing = useCallback((pointerId: number, clientX: number, pointerOffsetPx: number) => {
        stopScrubAutoScroll();
        isScrubbingRef.current = true;
        scrubPointerOffsetRef.current = pointerOffsetPx;
        scrubInitialClientXRef.current = clientX;
        scrubPointerClientXRef.current = clientX;
        scrubLastFrameTsRef.current = 0;
        if (tlBodyRef.current) {
            try {
                tlBodyRef.current.setPointerCapture(pointerId);
            } catch {}
        }

        const stepScrubAutoScroll = (now: number) => {
            if (!isScrubbingRef.current) {
                stopScrubAutoScroll();
                return;
            }
            const scroller = tlBodyRef.current;
            if (!scroller) {
                stopScrubAutoScroll();
                return;
            }
            const lastTs = scrubLastFrameTsRef.current;
            scrubLastFrameTsRef.current = now;
            if (lastTs > 0) {
                const dtSec = Math.min((now - lastTs) / 1000, 0.05);
                const rect = scroller.getBoundingClientRect();
                const currentClientX = scrubPointerClientXRef.current;
                const maxScrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
                const canScrollRight = currentClientX > rect.right || currentClientX >= scrubInitialClientXRef.current + 4;
                const canScrollLeft = currentClientX < rect.left || currentClientX <= scrubInitialClientXRef.current - 4;
                let scrollDelta = 0;
                if (canScrollRight && currentClientX > rect.right - SCRUB_EDGE_ZONE_PX && scroller.scrollLeft < maxScrollLeft) {
                    const ratio = Math.min((currentClientX - (rect.right - SCRUB_EDGE_ZONE_PX)) / SCRUB_EDGE_ZONE_PX, 1);
                    scrollDelta = (SCRUB_EDGE_MIN_SPEED + ratio * SCRUB_EDGE_MAX_EXTRA_SPEED) * dtSec;
                } else if (canScrollLeft && currentClientX < rect.left + SCRUB_EDGE_ZONE_PX && scroller.scrollLeft > 0) {
                    const ratio = Math.min((rect.left + SCRUB_EDGE_ZONE_PX - currentClientX) / SCRUB_EDGE_ZONE_PX, 1);
                    scrollDelta = -(SCRUB_EDGE_MIN_SPEED + ratio * SCRUB_EDGE_MAX_EXTRA_SPEED) * dtSec;
                }
                if (scrollDelta !== 0) {
                    const prevScrollLeft = scroller.scrollLeft;
                    scroller.scrollLeft = Math.min(Math.max(prevScrollLeft + scrollDelta, 0), maxScrollLeft);
                    if (scroller.scrollLeft !== prevScrollLeft) {
                        updateScrubFromPointer(currentClientX);
                    }
                }
            }
            scrubAutoScrollRafRef.current = requestAnimationFrame(stepScrubAutoScroll);
        };

        scrubAutoScrollRafRef.current = requestAnimationFrame(stepScrubAutoScroll);
    }, [stopScrubAutoScroll, updateScrubFromPointer]);

    // 仅从播放头开始拖动，按下时保留指针偏移，避免命中区边缘造成跳动。
    const handlePointerDown = (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        setIsPlaying(false);
        setSelectedShotId(null);
        setSelectedTimelineNode(null);
        setSelectedPreviewTextId(null);
        const scroller = tlBodyRef.current;
        const pointerOffsetPx = scroller
            ? (e.clientX - scroller.getBoundingClientRect().left + scroller.scrollLeft) - (currentTime * pps + TIMELINE_LEFT_PADDING)
            : 0;
        startScrubbing(e.pointerId, e.clientX, pointerOffsetPx);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (isScrubbingRef.current) {
            scrubPointerClientXRef.current = e.clientX;
            updateScrubFromPointer(e.clientX);
            return;
        }
        setHoverTime(timeFromClientX(e.clientX));
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        isScrubbingRef.current = false;
        stopScrubAutoScroll();
        if (tlBodyRef.current) {
            try {
                tlBodyRef.current.releasePointerCapture(e.pointerId);
            } catch {}
        }
    };

    const handlePointerLeave = () => {
        if (!isScrubbingRef.current) {
            setHoverTime(null);
        }
    };

    // Zoom handlers
    const zoomIn = () => setPps((prev) => Math.min(Math.round(prev * 1.25), PPS_MAX));
    const zoomOut = () => setPps((prev) => Math.max(Math.round(prev / 1.25), PPS_MIN));

    // Handle Wheel on timeline: Ctrl+wheel zooms, regular wheel scrolls
    const handleTimelineWheel = (e: React.WheelEvent) => {
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setPps((prev) => {
                const next = e.deltaY < 0 ? prev * 1.15 : prev * 0.85;
                return Math.min(Math.max(Math.round(next), PPS_MIN), PPS_MAX);
            });
        } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && tlBodyRef.current) {
            tlBodyRef.current.scrollLeft += e.deltaY;
        }
    };

    /**
     * 「生成配置」面板内容区被 max-w-5xl 收窄在中间，两侧留白仍属于面板但不在滚动容器内，
     * 鼠标停在那里滚轮会完全没反应（滚动条也不会出现）。这里把留白区的滚轮转发给内容滚动容器，
     * 内容区自身的滚动交回浏览器原生行为，避免滚两倍。
     */
    const handleConfigPanelWheel = (event: React.WheelEvent) => {
        const scroller = configScrollRef.current;
        if (!scroller || scroller.contains(event.target as Node)) return;
        scroller.scrollTop += event.deltaY;
    };

    // Open edit modal for active shot
    const handleOpenEditModal = () => {
        if (!activeShot) return;
        setEditModalOpen(true);
    };

    /**
     * 回填镜头设定必须等弹窗挂载之后再做。
     * 弹窗关闭时 Form 未挂载，直接 setFieldsValue 会触发 rc-field-form 的
     * 「Instance created by `useForm` is not connected to any Form element」告警，且回填不可靠。
     */
    useEffect(() => {
        if (!editModalOpen || !activeShot) return;
        editForm.setFieldsValue({
            id: activeShot.id,
            sourceEpisodeId: activeShot.sourceEpisodeId,
            sourceSceneId: activeShot.sourceSceneId,
            sourceScriptExcerpt: activeShot.sourceScriptExcerpt,
            shotNumber: activeShot.shotNumber,
            sortOrder: activeShot.sortOrder,
            durationSeconds: activeShot.durationSeconds,
            shotSize: activeShot.shotSize || "中景",
            composition: activeShot.composition || "",
            visualDescription: activeShot.visualDescription || "",
            actionDescription: activeShot.actionDescription || "",
            cameraMovement: activeShot.cameraMovement || "固定镜头",
            lightingAtmosphere: activeShot.lightingAtmosphere || "",
            dialogueVoiceover: activeShot.dialogueVoiceover || "",
            soundDescription: activeShot.soundDescription || "",
            styleOverride: activeShot.styleOverride || "",
            productionStatus: activeShot.productionStatus || "draft",
            assetVersionIds: activeShot.assetVersionIds || [],
            revision: activeShot.revision,
        });
        // 只在弹窗打开的那一帧回填一次；播放头移动导致的 activeShot 变化不重新回填
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editModalOpen]);

    // Save shot edits from modal
    const handleSaveEditModal = async () => {
        try {
            const values = await editForm.validateFields();
            setSavingShot(true);
            await saveShot({
                ...values,
                includeSubtitles: values.includeSubtitles ?? Boolean(activeShot?.includeSubtitles),
            });
            message.success(translate("comicDrama.settingsUpdatedForShotCount", { value0: activeShot?.shotNumber }));
            setEditModalOpen(false);
        } catch (err) {
            if (err instanceof Error) message.error(err.message);
        } finally {
            setSavingShot(false);
        }
    };

    // 触发当前镜头视频生成：任务进行中不允许重复发起，避免创建重复任务。
    const handleGenerateShot = () => {
        if (!activeShot) return;
        const media = getShotMedia(activeShot.id);
        if (media?.status === "queued" || media?.status === "processing") return;
        setGenerationShotIds([activeShot.id]);
    };

    // Copy prompt text
    const handleCopyPrompt = (text: string, type: "final" | "snapshot") => {
        if (!text) return;
        copyText(text, translate("comicDrama.promptCopiedToClipboard"));
        setCopiedPromptType(type);
        setTimeout(() => setCopiedPromptType((current) => current === type ? null : current), 2000);
    };

    const activeMedia = activeShot ? getShotMedia(activeShot.id) : undefined;
    const activeMediaUrl = activeMedia ? readComicDramaMediaUrl(activeMedia.resultData) : "";
    const isVideo = isVideoMedia(activeMedia, activeMediaUrl);
    const isActiveMediaGenerating = activeMedia?.status === "processing" || activeMedia?.status === "queued";
    // 失败原因只在分镜板就地展示，不再要求用户跑去媒体生成中心查看
    const isActiveMediaFailed = activeMedia?.status === "failed";
    const activeMediaFailureReason = activeMedia?.failureReason || "";
    // 上游变更只登记待确认项、不改镜头状态，因此「需要更新」由待确认项派生
    const activeShotStatusInfo = activeShot && activeShot.productionStatus !== "needsUpdate"
            && pendingImpactTargets.has(`shot:${activeShot.id}`)
        ? { label: translate("comicDrama.needsUpdate"), color: "warning" }
        : getStatusMap(translate)[activeShot?.productionStatus || ""] || getStatusMap(translate).draft;
    const activePosterUrl = activeShot
        ? readComicDramaThumbnailUrl(activeMedia?.resultData) || getShotImagePoster(activeShot.id)
        : "";
    const shotDuration = activeShot ? getShotDuration(activeShot) : 5;
    const previewVideoSourceKey = isVideo && activeShot ? `${activeShot.id}:${activeMediaUrl}` : "";
    const previewCurrentTime =
        isVideo && previewVideoProgress.sourceKey === previewVideoSourceKey ? previewVideoProgress.currentTime : localTime;
    const previewDuration =
        isVideo && previewVideoProgress.sourceKey === previewVideoSourceKey && previewVideoProgress.duration > 0
            ? previewVideoProgress.duration
            : shotDuration;
    const shotProgressPercent = Math.min(Math.max((previewCurrentTime / previewDuration) * 100, 0), 100);

    // 顶部进度条以视频实际播放位置为准；拖动分镜轨道后由 seeked 事件同步更新。
    const updatePreviewVideoProgress = useCallback(
        (video: HTMLVideoElement) => {
            if (!previewVideoSourceKey || !Number.isFinite(video.currentTime)) return;
            const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            setPreviewVideoProgress((previous) => {
                if (
                    previous.sourceKey === previewVideoSourceKey &&
                    Math.abs(previous.currentTime - video.currentTime) < 0.01 &&
                    Math.abs(previous.duration - duration) < 0.01
                ) {
                    return previous;
                }
                return { sourceKey: previewVideoSourceKey, currentTime: video.currentTime, duration };
            });
        },
        [previewVideoSourceKey]
    );

    // 生成配置只展示已采用的最终提示词，保证与下一次视频生成读取的版本一致。
    const finalVideoPrompt = useMemo(() => {
        if (!activeShot) return null;
        return promptVersions
            .filter((prompt) => prompt.shotId === activeShot.id && prompt.status === "adopted")
            .sort((first, second) => second.versionNumber - first.versionNumber)[0] || null;
    }, [activeShot, promptVersions]);

    // 重新生成当前镜头的最终提示词：统一走异步 SSE 合成链路并写入右侧 Nana助手实时进度卡片。
    const regenerateFinalVideoPrompt = () => {
        const projectId = workspace?.projectId;
        if (!activeShot || !projectId || regeneratingFinalPrompt) return;
        if (!workspace?.settings.visualStyle?.trim()) {
            handleGenerationError("视觉风格不能为空");
            return;
        }
        if (!modelConfig.textModel) {
            message.warning(translate("comicDrama.selectAPromptModel"));
            return;
        }
        const shotId = activeShot.id;
        const shotNumber = activeShot.shotNumber;
        const targetModel = modelConfig.textModel;
        const rateText = formatTextBillingRate(resolveModelTextBillingConfiguration(modelConfig.modelCosts, targetModel));
        modal.confirm({
            title: `重新生成镜头 #${shotNumber} 最终提示词`,
            content: `使用文本模型「${modelOptionName(targetModel)}」（${rateText}），按实际消耗 Token 实时结算。确认后将异步流式生成并自动采用。`,
            okText: "确认生成",
            cancelText: "取消",
            onOk: async () => {
                setRegeneratingFinalPrompt(true);
                try {
                    const latest = useComicDramaStore.getState().workspace;
                    if (!latest) return;
                    const { startComposeComicDramaPromptsAsync } = await import("@/services/api/comic-drama");
                    const started = await startComposeComicDramaPromptsAsync({
                        projectId: latest.projectId,
                        expectedRevision: latest.revision,
                        shotIds: [shotId],
                        model: targetModel,
                        confirmed: true,
                    });
                    useComicDramaStore.getState().upsertActiveOperation(started.operation, started.sessionId);
                    message.info(`已启动镜头 #${shotNumber} 提示词异步合成`);
                } catch (error) {
                    handleGenerationError(error, { shotId });
                    throw error;
                } finally {
                    setRegeneratingFinalPrompt(false);
                }
            },
        });
    };

    // 已生成视频保留本次任务的提示词快照，便于与当前最终提示词核对。
    const previousVideoPromptInfo = useMemo(() => {
        const mediaPrompt = (activeMedia?.inputSnapshot as Record<string, unknown> | undefined)?.prompt;
        if (typeof mediaPrompt === "string" && mediaPrompt.trim()) {
            return {
                text: mediaPrompt.trim(),
                label: translate("comicDrama.promptSnapshotForThisVideoGeneration"),
                model: typeof (activeMedia?.inputSnapshot as Record<string, unknown> | undefined)?.model === "string"
                    ? formatModelName(String((activeMedia?.inputSnapshot as Record<string, unknown>).model))
                    : undefined,
            };
        }
        return null;
    }, [activeMedia, translate.locale]);

    // 关联视觉资产解析：根据 activeShot.assetVersionIds 解析资产名、版本名及参考图
    const associatedAssets = useMemo(() => {
        if (!activeShot || !activeShot.assetVersionIds || activeShot.assetVersionIds.length === 0) {
            return [];
        }
        return activeShot.assetVersionIds.map((vId) => {
            const asset = assets.find((a) => (versionsByAsset[a.id] || []).some((v) => v.id === vId));
            const version = asset ? (versionsByAsset[asset.id] || []).find((v) => v.id === vId) : undefined;
            // 需要更新只代表上游有变更，历史结果仍要展示给用户，口径与资产阶段保持一致。
            const matchedMedia = mediaList.find(
                (m) => m.targetType === "assetVersion" && m.targetId === vId && (m.status === "completed" || m.status === "needsUpdate")
            );
            const imageUrl = matchedMedia ? readComicDramaMediaUrl(matchedMedia.resultData) : "";
            return {
                versionId: vId,
                assetId: asset?.id,
                assetName: asset?.name || translate("comicDrama.unknownAsset"),
                assetType: asset?.assetType || "character",
                versionName: version?.versionName || vId.split("_")[1] || vId,
                variantType: version?.variantType || "default",
                // 外观描述以资产为准，版本里的旧描述可能是模型改写过的值
                appearanceDescription: asset?.description || version?.appearanceDescription || "",
                imageUrl,
            };
        });
    }, [activeShot, assets, versionsByAsset, mediaList, translate.locale]);

    // 分镜图参考底图（分镜图已采用或已生成，作为图生视频参考；needsUpdate 只代表上游有变更，历史结果仍要展示）
    const storyboardReferenceImage = useMemo(() => {
        if (!activeShot) return "";
        const imageMedia = mediaList.find(
            (m) => m.targetType === "shot" && m.targetId === activeShot.id && m.mediaType === "image" && (m.adopted || m.status === "completed" || m.status === "needsUpdate")
        );
        if (imageMedia) {
            return readComicDramaMediaUrl(imageMedia.resultData);
        }
        return "";
    }, [activeShot, mediaList]);

    // 所属集与场次可读标签
    const shotEpisodeSceneLabel = useMemo(() => {
        if (!activeShot) return "";
        const ep = episodes.find((e) => e.id === activeShot.sourceEpisodeId);
        if (!ep) return "";
        return translate("comicDrama.episodeCountCount", { value0: ep.episodeNumber, value1: ep.title || translate("comicDrama.untitled") });
    }, [activeShot, episodes, translate.locale]);

    // 所有 Hook 必须在条件返回前执行；切换分集导致镜头列表为空时，仍保持固定调用顺序。
    if (!workspace) return null;

    return (
        <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--studio-bg)] text-[var(--studio-text)]">
            {/* Topbar: Subtitle, Episode Switcher, Views & Actions */}
            <header className="z-30 flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--studio-line)] bg-[var(--studio-panel-solid)]/90 px-5 py-2 backdrop-blur-md">
                <div className="flex items-center gap-3">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--studio-brand-start)] to-[var(--studio-brand-end)] text-[var(--studio-action-foreground)] shadow-md shadow-[var(--studio-brand-glow)] font-bold text-sm">
                        ◈
                    </div>
                    <div>
                        <div className="text-sm font-semibold tracking-wide text-[var(--studio-ink)]">
                            {translate("comicDrama.visualStoryboardWorkspace")}</div>
                        <div className="text-[11px] text-[var(--studio-muted)]">
                            {selectedEpisodeId !== "all"
                                ? `${workspace.scriptProject.overview.title || translate("comicDrama.comicDramaProject")} · 本集 ${filteredShots.length} 个镜头${filteredShots.length !== timelineShots.length ? `（全片 ${timelineShots.length}）` : ""}`
                                : translate("comicDrama.countCountShots_575e68", { value0: workspace.scriptProject.overview.title || translate("comicDrama.comicDramaProject"), value1: viewMode === "timeline" ? timelineShots.length : filteredShots.length })}
                        </div>
                    </div>
                </div>

                <div className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
                    <Select
                        className="w-36 [&_.ant-select-selector]:!bg-[var(--studio-surface)] [&_.ant-select-selector]:!border-[var(--studio-line)] [&_.ant-select-selection-item]:!text-[var(--studio-ink)]"
                        value={selectedEpisodeId}
                        onChange={(episodeId) => {
                            lastFocusedEpisodeKeyRef.current = `${projectId || ""}:${episodeId}`;
                            setSelectedEpisodeId(episodeId);
                            focusEpisodeOnTimeline(episodeId);
                        }}
                        options={[
                            { value: "all", label: translate("comicDrama.allEpisodes") },
                            ...episodes.map((ep) => ({
                                value: ep.id,
                                label: translate("comicDrama.episodeCountCount", { value0: ep.episodeNumber, value1: ep.title || translate("comicDrama.untitled") }),
                            })),
                        ]}
                    />

                    {timelineSaveError ? <span className="max-w-52 truncate text-xs text-rose-500" title={timelineSaveError}>{translate("comicDrama.saveFailedCount_e86f4e", { value0: timelineSaveError })}</span> : pendingTimelineCount > 0 ? <span className="text-xs text-[var(--studio-muted)]">{translate("comicDrama.unsavedCountItems_27a8aa", { value0: pendingTimelineCount })}</span> : null}
                    <Button size="small" icon={<Save className="size-3.5" />} disabled={!pendingTimelineCount} loading={timelineSaving} onClick={() => void savePendingTimelineChanges().then((saved) => { if (saved) message.success(translate("comicDrama.timelineSaved")); else message.error(useComicDramaStore.getState().timelineSaveError || translate("comicDrama.thereAreStillUnsavedChanges")); })}>{translate("comicDrama.save")}</Button>

                    <Button size="small" icon={<Download className="size-3.5" />} onClick={() => setExportDialogOpen(true)}>{translate("comicDrama.exportVideo")}</Button>

                    {/* View mode toggle */}
                    <div className="flex items-center rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-0.5">
                        <button
                            type="button"
                            style={viewMode === "timeline" ? ACTIVE_STYLE : undefined}
                            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                                viewMode === "timeline"
                                    ? "shadow-sm"
                                    : "text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"
                            }`}
                            onClick={() => setViewMode("timeline")}
                        >
                            <Film className="size-3.5" />
                            <span>{translate("comicDrama.timeline")}</span>
                        </button>
                        <button
                            type="button"
                            style={viewMode === "grid" ? ACTIVE_STYLE : undefined}
                            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-all ${
                                viewMode === "grid"
                                    ? "shadow-sm"
                                    : "text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"
                            }`}
                            onClick={() => setViewMode("grid")}
                        >
                            <LayoutGrid className="size-3.5" />
                            <span>{translate("comicDrama.grid")}</span>
                        </button>
                    </div>

                    <Button
                        type="primary"
                        className="!bg-[var(--studio-primary)] hover:!bg-[var(--studio-primary-hover)] !text-[var(--studio-action-foreground)] !border-none text-xs font-semibold shadow-md shadow-[var(--studio-primary-soft)]"
                        icon={<Sparkles className="size-3.5" />}
                        disabled={filteredShots.length === 0}
                        onClick={() => setGenerationShotIds(filteredShots.map((shot) => shot.id))}
                    >
                        {translate("comicDrama.batchMediaGeneration")}</Button>
                    {onCollapseTimeline ? (
                        <Button size="small" onClick={onCollapseTimeline}>
                            收起多轨精剪
                        </Button>
                    ) : null}
                </div>
            </header>

            <Modal
                title={translate("comicDrama.exportStoryboardVideo")}
                open={exportDialogOpen}
                onCancel={() => setExportDialogOpen(false)}
                footer={null}
                width={760}
                mask={{ closable: true }}
                destroyOnHidden
            >
                <div className="pt-2">
                    <EpisodeMergedVideoPanel
                        episodeId={selectedEpisodeId}
                        realVideoDurations={realVideoDurations}
                        compact
                        onBeforeUpload={async () => {
                            const pending = useComicDramaStore.getState();
                            if (Object.keys(pending.pendingTimelineTexts).length || Object.keys(pending.pendingTimelineVoices).length) {
                                const saved = await savePendingTimelineChanges();
                                if (!saved) {
                                    message.error(useComicDramaStore.getState().timelineSaveError || translate("comicDrama.timelineSaveFailedCannotExport"));
                                    return false;
                                }
                            }
                            return true;
                        }}
                    />
                </div>
            </Modal>

            {/* 分集切换控件始终保留，空分集仅替换内容区，避免用户无法切回有分镜的分集。 */}
            {shots.length === 0 || (viewMode === "grid" && filteredShots.length === 0) ? (
                <div className="flex flex-1 items-center justify-center p-8">
                    <Empty description={translate("comicDrama.thisEpisodeHasNoShotsYetCompleteShotBreakdownFirst")}>
                        <Button
                            type="primary"
                            icon={<Clapperboard className="size-4" />}
                            onClick={() => {
                                if (onCollapseTimeline) onCollapseTimeline();
                                else setActiveStage("shots");
                            }}
                        >
                            {translate("comicDrama.goToShotBreakdown")}</Button>
                    </Empty>
                </div>
            ) : viewMode === "grid" ? (
                /* Traditional Grid View */
                <div className="flex-1 overflow-y-auto p-6 bg-[var(--studio-bg)]">
                    <div className="grid gap-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                        {filteredShots.map((shot, idx) => {
                            const media = getShotMedia(shot.id);
                            const url = media ? readComicDramaMediaUrl(media.resultData) : "";
                            const isVid = isVideoMedia(media, url);
                            const poster = readComicDramaThumbnailUrl(media?.resultData) || getShotImagePoster(shot.id);
                            const d = getShotDuration(shot);
                            return (
                                <div
                                    key={shot.id}
                                    className="group flex flex-col overflow-hidden rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] shadow-sm transition-all hover:border-[var(--studio-primary)] hover:shadow-md"
                                >
                                    <div className="relative aspect-video w-full overflow-hidden bg-black/60">
                                        {url ? (
                                            isVid ? (
                                                <div
                                                    className="relative flex h-full w-full cursor-pointer items-center justify-center"
                                                    onClick={() => setPreviewVideoUrl(url)}
                                                >
                                                    <video
                                                        src={url.includes("#") ? url : `${url}#t=0.001`}
                                                        poster={poster || undefined}
                                                        className="h-full w-full object-contain"
                                                        muted
                                                        playsInline
                                                        preload="metadata"
                                                        onLoadedMetadata={(e) => {
                                                            try {
                                                                if (e.currentTarget.currentTime === 0) {
                                                                    e.currentTarget.currentTime = 0.001;
                                                                }
                                                            } catch {}
                                                        }}
                                                    />
                                                    <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-opacity group-hover:bg-black/10">
                                                        <Play className="size-8 text-white/90 drop-shadow" />
                                                    </div>
                                                </div>
                                            ) : (
                                                <img src={url} alt={translate("comicDrama.shotCount", { value0: shot.shotNumber })} className="h-full w-full object-cover" />
                                            )
                                        ) : media?.status === "failed" ? (
                                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center text-xs text-rose-500">
                                                <AlertCircle className="size-6" />
                                                <span>{translate("comicDrama.generationFailed")}</span>
                                            </div>
                                        ) : (
                                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center text-xs text-[var(--studio-muted)]">
                                                <Video className="size-6 text-[var(--studio-faint)]" />
                                                <span>{translate("comicDrama.noGeneratedVisuals")}</span>
                                            </div>
                                        )}
                                        <div className="absolute left-2 top-2 flex items-center gap-1">
                                            <span className="rounded bg-black/70 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                                                #{shot.shotNumber}
                                            </span>
                                            <span className="rounded bg-black/60 px-1 py-0.5 text-[10px] text-white/90">
                                                {Number.isInteger(d) ? `${d}s` : `${d.toFixed(1)}s`}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex flex-1 flex-col justify-between p-3">
                                        <p className="line-clamp-2 text-xs leading-5 text-[var(--studio-text)]">
                                            {shot.visualDescription || translate("comicDrama.noVisualDescription")}
                                        </p>
                                        {media?.status === "failed" && (
                                            <p
                                                className="mt-1.5 line-clamp-3 text-[10px] leading-4 text-rose-500"
                                                title={media?.failureReason || ""}
                                            >
                                                {media?.failureReason || translate("comicDrama.theTaskReturnedNoSpecificFailureReason")}
                                            </p>
                                        )}
                                        <div className="mt-2.5 flex items-center justify-between border-t border-[var(--studio-line)] pt-2">
                                            <span className="text-[11px] text-[var(--studio-muted)]">{productionParameterLabel(shot.cameraMovement || "", translate) || translate("comicDrama.staticCamera")}</span>
                                            <div className="flex items-center gap-0.5">
                                                {isVid && url ? (
                                                    <Button
                                                        size="small"
                                                        type="text"
                                                        icon={<Download className="size-3.5" />}
                                                        loading={shotDownloadingIds.includes(media?.id ?? "")}
                                                        title={translate("comicDrama.downloadVideo")}
                                                        onClick={() => void downloadShotVideo(media)}
                                                    />
                                                ) : null}
                                                <Button
                                                    size="small"
                                                    type="text"
                                                    className="!text-[var(--studio-primary)] hover:!text-[var(--studio-primary-hover)]"
                                                    onClick={() => {
                                                        seekToShotStart(timelineShots.findIndex((item) => item.id === shot.id));
                                                        setViewMode("timeline");
                                                    }}
                                                >
                                                    {translate("comicDrama.previewInWorkspace")}</Button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : (
                /* Timeline Workbench View */
                <main ref={stageRef} className="relative flex flex-1 min-h-0 w-full overflow-hidden bg-[var(--studio-bg-depth)]">
                    {/* Full-size Stage View */}
                    <div className="relative h-full w-full">
                        {/* Top Floating Pill Tabs */}
                        <div className="absolute left-5 top-4 z-20 flex rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel-solid)]/80 p-1 shadow-lg backdrop-blur-md">
                            <button
                                type="button"
                                style={flipSide === "preview" ? ACTIVE_STYLE : undefined}
                                className={`relative z-10 rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                                    flipSide === "preview"
                                        ? "shadow-sm"
                                        : "text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"
                                }`}
                                onClick={() => setFlipSide("preview")}
                            >
                                {translate("comicDrama.videoPreview")}</button>
                            <button
                                type="button"
                                style={flipSide === "config" ? ACTIVE_STYLE : undefined}
                                className={`relative z-10 rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                                    flipSide === "config"
                                        ? "shadow-sm"
                                        : "text-[var(--studio-muted)] hover:text-[var(--studio-ink)]"
                                }`}
                                onClick={() => setFlipSide("config")}
                            >
                                {translate("comicDrama.generationSettings")}</button>
                        </div>

                        {/* 3D Flip Container */}
                        <div className="h-full w-full [perspective:1800px]">
                            <div
                                className={`relative h-full w-full transition-transform duration-700 [transform-style:preserve-3d] ${
                                    flipSide === "config" ? "[transform:rotateY(180deg)]" : ""
                                }`}
                            >
                                {/* FRONT FACE: Video/Media Preview */}
                                {/* 翻转后正面仍留在同一平面，必须禁掉命中测试，否则会抢走背面底部按钮的点击 */}
                                <section
                                    className={`absolute inset-0 overflow-hidden bg-[var(--studio-bg-depth)] [backface-visibility:hidden] ${
                                        flipSide === "config" ? "pointer-events-none" : ""
                                    }`}
                                >
                                    <div ref={previewSurfaceRef} className="relative flex h-full w-full items-center justify-center bg-[var(--studio-media)] overflow-hidden" onPointerDown={() => setSelectedPreviewTextId(null)}>
                                        {/* Frame background or real media */}
                                        {activeMediaUrl ? (
                                            isVideo ? (
                                                        <video
                                                    ref={videoRef}
                                                    src={activeMediaUrl}
                                                    poster={activePosterUrl || undefined}
                                                    className="h-full w-full max-h-full max-w-full object-contain cursor-pointer"
                                                    playsInline
                                                    muted={isMuted}
                                                    loop
                                                    onClick={() => setIsPlaying((prev) => !prev)}
                                                    onLoadedMetadata={(e) => {
                                                        const d = e.currentTarget.duration;
                                                                if (activeShot && Number.isFinite(d) && d > 0) {
                                                                    if (e.currentTarget.videoWidth && e.currentTarget.videoHeight) setPreviewRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight);
                                                            const preciseDur = Math.round(d * 10) / 10;
                                                            setRealVideoDurations((prev) => {
                                                                if (prev[activeShot.id] === preciseDur) return prev;
                                                                return { ...prev, [activeShot.id]: preciseDur };
                                                            });
                                                        }
                                                        try {
                                                            if (e.currentTarget.currentTime === 0) {
                                                                e.currentTarget.currentTime = 0.001;
                                                            }
                                                        } catch {}
                                                        updatePreviewVideoProgress(e.currentTarget);
                                                    }}
                                                    onTimeUpdate={(e) => updatePreviewVideoProgress(e.currentTarget)}
                                                    onSeeked={(e) => updatePreviewVideoProgress(e.currentTarget)}
                                                />
                                            ) : (
                                                <img
                                                    src={activeMediaUrl}
                                                    alt={translate("comicDrama.shotCount", { value0: activeShot?.shotNumber })}
                                                    className="h-full w-full max-h-full max-w-full object-contain"
                                                    onLoad={(event) => {
                                                        const image = event.currentTarget;
                                                        if (image.naturalWidth && image.naturalHeight) setPreviewRatio(image.naturalWidth / image.naturalHeight);
                                                    }}
                                                />
                                            )
                                        ) : isActiveMediaGenerating ? (
                                            <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
                                                <Spin size="large" />
                                                <div className="mt-4 text-sm font-semibold tracking-wide text-[var(--studio-ink)]">
                                                    {translate("comicDrama.generatingVideoForThisShot")}</div>
                                                <div className="mt-1 text-xs text-[var(--studio-muted)]">
                                                    {translate("comicDrama.theStatusAndPreviewWillUpdateAutomaticallyWhenGenerationCompletes")}</div>
                                            </div>
                                        ) : isActiveMediaFailed ? (
                                            /* 生成失败：就地展示失败原因与重试入口 */
                                            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center">
                                                <AlertCircle className="size-8 text-rose-500" />
                                                <div className="text-sm font-semibold tracking-wide text-rose-500">{translate("comicDrama.videoGenerationFailed")}</div>
                                                <div className="max-h-24 max-w-xl overflow-y-auto whitespace-pre-wrap break-words text-xs leading-5 text-[var(--studio-muted)]">
                                                    {activeMediaFailureReason || translate("comicDrama.theTaskReturnedNoSpecificFailureReason")}
                                                </div>
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    ghost
                                                    className="mt-2 !border-[var(--studio-primary-line)] !text-[var(--studio-primary)]"
                                                    onClick={() => setFlipSide("config")}
                                                >
                                                    {translate("comicDrama.openSettingsToRegenerate")}</Button>
                                            </div>
                                        ) : (
                                            /* Aesthetic Empty Frame Placeholder */
                                            <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
                                                <div className="mb-3 flex size-14 items-center justify-center rounded-2xl border border-dashed border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]">
                                                    <Video className="size-7" />
                                                </div>
                                                <div className="text-sm font-semibold tracking-wide text-[var(--studio-ink)]">
                                                    {translate("comicDrama.thisShotHasNoGeneratedVideoYet")}</div>
                                                <div className="mt-1 text-xs text-[var(--studio-muted)]">
                                                    {translate("comicDrama.openGenerationSettingsAndGenerateAVideoToPreviewIt")}</div>
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    ghost
                                                    className="mt-4 !border-[var(--studio-primary-line)] !text-[var(--studio-primary)]"
                                                    onClick={() => setFlipSide("config")}
                                                >
                                                    {translate("comicDrama.openSettingsAndGenerate")}</Button>
                                            </div>
                                        )}

                                        {previewRatio > 0 ? <div
                                            ref={previewFrameRef}
                                            className="pointer-events-none absolute z-10 overflow-hidden"
                                            style={{
                                                width: Math.min(previewBounds.width, previewBounds.height * previewRatio),
                                                height: Math.min(previewBounds.height, previewBounds.width / previewRatio),
                                                left: "50%", top: "50%", transform: "translate(-50%, -50%)",
                                            }}
                                        >
                                            {activeTexts.map((item) => {
                                                const position = textPositions[item.id] || { x: item.positionX, y: item.positionY };
                                                const previewWidth = Math.min(previewBounds.width, previewBounds.height * previewRatio);
                                                const fontSize = (textFontSizes[item.id] ?? item.fontSize) * previewWidth / 1000;
                                                const shadowOffset = previewWidth / 1000;
                                                const selected = selectedPreviewTextId === item.id;
                                                return (
                                                    <button
                                                        key={item.id}
                                                        type="button"
                                                        aria-label={translate("comicDrama.dragTextOrResizeFromItsLowerRightCornerCount", { value0: item.content })}
                                                        aria-pressed={selected}
                                                        title={translate("comicDrama.dragToRepositionDragTheLowerRightCornerToResize")}
                                                        className={`pointer-events-auto absolute cursor-move touch-none whitespace-pre-wrap break-all rounded-sm focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] ${selected ? "ring-1 ring-[var(--studio-action)]" : ""}`}
                                                        style={{
                                                            left: `${position.x * 100}%`, top: `${position.y * 100}%`,
                                                            transform: "translate(-50%, -50%)", width: "max-content", maxWidth: "90%",
                                                            fontSize, fontFamily: getStoryboardFonts(translate)[item.fontFamily].cssFamily,
                                                            fontWeight: 400, fontVariantLigatures: "none", lineHeight: 1.2,
                                                            padding: `${fontSize / 16}px ${fontSize / 8}px`,
                                                            color: item.color, backgroundColor: item.backgroundColor || "transparent", textAlign: item.alignment,
                                                            textShadow: item.backgroundColor ? undefined : `${shadowOffset}px ${shadowOffset}px 0 rgb(0 0 0 / 75%)`,
                                                        }}
                                                        onPointerDown={(event) => {
                                                            event.stopPropagation();
                                                            if (event.button !== 0) return;
                                                            setIsPlaying(false);
                                                            setSelectedPreviewTextId(item.id);
                                                            setSelectedTimelineNode({ kind: "text", id: item.id });
                                                            event.currentTarget.setPointerCapture(event.pointerId);
                                                            textWasDraggedRef.current = false;
                                                            if ((event.target as HTMLElement).closest("[data-text-resize-handle]")) {
                                                                const bounds = event.currentTarget.getBoundingClientRect();
                                                                textDragRef.current = { mode: "resize", id: item.id, fontSize: item.fontSize,
                                                                    pointerX: event.clientX, pointerY: event.clientY,
                                                                    halfWidth: bounds.width / 2, halfHeight: bounds.height / 2, latestFontSize: item.fontSize };
                                                            } else {
                                                                textDragRef.current = { mode: "move", id: item.id, x: position.x, y: position.y };
                                                            }
                                                        }}
                                                        onPointerMove={movePreviewText}
                                                        onPointerUp={finishPreviewTextDrag}
                                                        onPointerCancel={finishPreviewTextDrag}
                                                        onClick={(event) => { event.stopPropagation(); textWasDraggedRef.current = false; }}
                                                        onDoubleClick={(event) => { event.stopPropagation(); setTextDraft(item); }}
                                                    >
                                                        {item.content}
                                                        {selected && <span data-text-resize-handle aria-hidden="true" className="absolute bottom-0 right-0 z-10 size-3 translate-x-1/2 translate-y-1/2 cursor-nwse-resize rounded-sm border border-[var(--studio-action-foreground)] bg-[var(--studio-action)] shadow-sm" />}
                                                    </button>
                                                );
                                            })}
                                        </div> : null}

                                        {/* Top-Right Badges */}
                                        <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
                                            <span className="rounded-full border border-[var(--studio-line)] bg-[var(--studio-panel-solid)]/85 px-3 py-1 text-xs font-semibold text-[var(--studio-ink)] backdrop-blur-md shadow-sm">{translate("comicDrama.shotCountCountCount_9a1ae5", { value0: pad2(activeShot?.shotNumber || activeIndex + 1), value1: productionParameterLabel(activeShot?.shotSize || "", translate) || translate("comicDrama.mediumShot"), value2: Number.isInteger(shotDuration) ? `${shotDuration}s` : `${shotDuration.toFixed(1)}s` })}</span>
                                            <span
                                                role="status"
                                                aria-live="polite"
                                                aria-atomic="true"
                                                className={`rounded-full border px-2.5 py-1 text-xs font-semibold backdrop-blur-md shadow-sm ${
                                                    activeMedia?.status === "completed" || activeMediaUrl
                                                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                                        : isActiveMediaGenerating
                                                        ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 animate-pulse"
                                                        : isActiveMediaFailed
                                                        ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
                                                        : "border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]"
                                                }`}
                                            >
                                                {activeMedia?.status === "completed" || activeMediaUrl
                                                    ? translate("comicDrama.generated_79c74f")
                                                    : isActiveMediaGenerating
                                                    ? translate("comicDrama.generating")
                                                    : isActiveMediaFailed
                                                    ? translate("comicDrama.generationFailed")
                                                    : translate("comicDrama.notGenerated")}
                                            </span>
                                        </div>

                                        {/* Transport Bar */}
                                        <div className="absolute inset-x-0 bottom-0 z-10 flex items-center gap-3 border-t border-[var(--studio-line)]/50 bg-gradient-to-t from-[var(--studio-panel-solid)]/95 via-[var(--studio-panel-solid)]/70 to-transparent px-5 py-3.5 text-xs text-[var(--studio-text)]">
                                            {/* Play / Pause & Skip buttons */}
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    className="flex size-6 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]"
                                                    onClick={handlePrevShot}
                                                    title={translate("comicDrama.previousShot_925e14")}
                                                >
                                                    <SkipBack className="size-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    style={ACTIVE_STYLE}
                                                    className="flex size-7 items-center justify-center rounded-md hover:bg-[var(--studio-primary-hover)] shadow-sm"
                                                    onClick={() => setIsPlaying((prev) => !prev)}
                                                    title={isPlaying ? translate("comicDrama.pause") : translate("comicDrama.play")}
                                                >
                                                    {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="flex size-6 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)]"
                                                    onClick={handleNextShot}
                                                    title={translate("comicDrama.nextShot")}
                                                >
                                                    <SkipForward className="size-3.5" />
                                                </button>
                                            </div>

                                            {/* Timecode */}
                                            <span className="font-mono text-xs font-semibold text-[var(--studio-ink)]">
                                                {fmtTime(previewCurrentTime)} / {fmtTime(previewDuration)}
                                            </span>

                                            {/* Micro progress fill */}
                                            <div className="relative h-1 flex-1 overflow-hidden rounded-full bg-[var(--studio-line)]">
                                                <div
                                                    className="h-full rounded-full bg-gradient-to-r from-[var(--studio-brand-start)] to-[var(--studio-brand-end)] shadow-sm transition-all duration-75"
                                                    style={{ width: `${shotProgressPercent}%` }}
                                                />
                                            </div>

                                            {/* Meta tags */}
                                            <span className="text-[11px] text-[var(--studio-muted)]">
                                                {productionParameterLabel(activeShot?.cameraMovement || "", translate) || translate("comicDrama.staticCamera")} · {productionParameterLabel(activeShot?.shotSize || "", translate) || translate("comicDrama.longShot_8cb9cf")} · {Number.isInteger(shotDuration) ? `${shotDuration}s` : `${shotDuration.toFixed(1)}s`}
                                            </span>

                                            {/* Sound Toggle */}
                                            <button
                                                type="button"
                                                className="flex size-6 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)] transition-colors ml-1"
                                                onClick={() => setIsMuted((prev) => !prev)}
                                                title={isMuted ? translate("comicDrama.unmute") : translate("comicDrama.mute")}
                                            >
                                                {isMuted ? (
                                                    <VolumeX className="size-3.5 text-rose-500" />
                                                ) : (
                                                    <Volume2 className="size-3.5 text-[var(--studio-primary)]" />
                                                )}
                                            </button>

                                            {/* 当前镜头视频下载 */}
                                            {isVideo && activeMediaUrl ? (
                                                <button
                                                    type="button"
                                                    className="flex size-6 items-center justify-center rounded-md text-[var(--studio-muted)] hover:bg-[var(--studio-surface-hover)] hover:text-[var(--studio-ink)] transition-colors disabled:opacity-50"
                                                    onClick={() => void downloadShotVideo(activeMedia)}
                                                    disabled={shotDownloadingIds.includes(activeMedia?.id ?? "")}
                                                    title={translate("comicDrama.downloadVideo")}
                                                >
                                                    {shotDownloadingIds.includes(activeMedia?.id ?? "")
                                                        ? <Spin size="small" />
                                                        : <Download className="size-3.5" />}
                                                </button>
                                            ) : null}
                                        </div>
                                    </div>
                                </section>

                                {/* BACK FACE: Generation Configuration & Shot Details */}
                                <section className="absolute inset-0 overflow-hidden bg-[var(--studio-panel-solid)] [backface-visibility:hidden] [transform:rotateY(180deg)]" onWheel={handleConfigPanelWheel}>
                                    <div className="mx-auto flex h-full max-w-5xl flex-col">
                                        {/* Scrollable Content Area */}
                                        <div ref={configScrollRef} className="flex-1 overflow-y-auto px-8 pb-6 pt-16 hover-scrollbar">
                                            {/* Shot Header Bar: Badges, Status & Episode info */}
                                            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-line)] pb-4">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="rounded bg-[var(--studio-line)] px-2.5 py-1 font-mono text-sm font-bold text-[var(--studio-ink)]">
                                                        #{pad2(activeShot?.shotNumber || activeIndex + 1)}
                                                    </span>
                                                    <Tag color="cyan" className="px-2 py-0.5 text-xs font-medium">
                                                        {productionParameterLabel(activeShot?.shotSize || "", translate) || translate("comicDrama.shotSizeNotSet")}
                                                    </Tag>
                                                    <Tag color="geekblue" className="px-2 py-0.5 text-xs font-medium">
                                                        {productionParameterLabel(activeShot?.cameraMovement || "", translate) || translate("comicDrama.staticCamera")}
                                                    </Tag>
                                                    <span className="text-xs font-semibold text-[var(--studio-muted)]">
                                                        {Number.isInteger(shotDuration) ? `${shotDuration}s` : `${shotDuration.toFixed(1)}s`}
                                                    </span>
                                                    {activeShot && (
                                                        <Tag color={activeShotStatusInfo.color}>{activeShotStatusInfo.label}</Tag>
                                                    )}
                                                    <Tag
                                                        color={
                                                            activeMedia?.status === "completed" || activeMediaUrl
                                                                ? "success"
                                                                : isActiveMediaGenerating
                                                                ? "processing"
                                                                : isActiveMediaFailed
                                                                ? "error"
                                                                : "default"
                                                        }
                                                    >
                                                        {activeMedia?.status === "completed" || activeMediaUrl
                                                            ? translate("comicDrama.videoGenerated")
                                                            : isActiveMediaGenerating
                                                            ? translate("comicDrama.generatingVideo")
                                                            : isActiveMediaFailed
                                                            ? translate("comicDrama.videoGenerationFailed")
                                                            : translate("comicDrama.videoNotGenerated")}
                                                    </Tag>
                                                </div>

                                                {shotEpisodeSceneLabel && (
                                                    <div className="text-xs font-medium text-[var(--studio-muted)]">
                                                        {shotEpisodeSceneLabel}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex flex-col gap-4">
                                                {/* 1. 下一次视频生成将使用的最终提示词 */}
                                                <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4 shadow-sm">
                                                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <Sparkles className="size-4 text-purple-500" />
                                                            <span className="text-xs font-bold text-[var(--studio-ink)]">
                                                                {translate("comicDrama.finalVideoPrompt_abd84d")}</span>
                                                            <Tag color={finalVideoPrompt ? "purple" : "default"} className="text-[10px]">
                                                                {finalVideoPrompt ? translate("comicDrama.adoptedVCount", { value0: finalVideoPrompt.versionNumber }) : translate("comicDrama.notGenerated")}
                                                            </Tag>
                                                            {finalVideoPrompt?.model && (
                                                                <Tag className="text-[10px]">{translate("comicDrama.modelCount_58dfe5", { value0: formatModelName(finalVideoPrompt.model) })}</Tag>
                                                            )}
                                                        </div>
                                                        <div className="flex items-center gap-1.5">
                                                            <Button
                                                                size="small"
                                                                icon={<RotateCcw className="size-3.5" />}
                                                                loading={regeneratingFinalPrompt}
                                                                disabled={!activeShot}
                                                                onClick={regenerateFinalVideoPrompt}
                                                            >
                                                                {translate("comicDrama.regenerateFinalPrompt")}
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                icon={copiedPromptType === "final" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                                                                onClick={() => handleCopyPrompt(finalVideoPrompt?.prompt || "", "final")}
                                                                disabled={!finalVideoPrompt?.prompt}
                                                            >
                                                                {copiedPromptType === "final" ? translate("comicDrama.copied") : translate("comicDrama.copyPrompt")}
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                className="!text-[var(--studio-primary)] hover:!text-[var(--studio-primary-hover)] text-xs"
                                                                onClick={() => setActiveStage("shots")}
                                                            >
                                                                {translate("comicDrama.shotList")}</Button>
                                                        </div>
                                                    </div>
                                                    <p className="mb-2 text-xs text-[var(--studio-muted)]">{translate("comicDrama.theNextVideoGenerationWillUseThisAdoptedVersion")}</p>
                                                    <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--studio-line)]/60 bg-[var(--studio-panel-solid)] p-3 text-xs leading-relaxed text-[var(--studio-text)] select-text whitespace-pre-wrap font-sans">
                                                        {finalVideoPrompt?.prompt || translate("comicDrama.noFinalVideoPromptYetGenerateAndAdoptOneWith")}
                                                    </div>
                                                </div>

                                                {/* 2. 上次视频生成的提示词快照 */}
                                                {previousVideoPromptInfo ? (
                                                    <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-4 shadow-sm">
                                                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <Clapperboard className="size-4 text-emerald-500" />
                                                                <span className="text-xs font-bold text-[var(--studio-ink)]">{translate("comicDrama.previousVideoGenerationPrompt")}</span>
                                                                <Tag color="green" className="text-[10px]">{previousVideoPromptInfo.label}</Tag>
                                                                {previousVideoPromptInfo.model ? <Tag className="text-[10px]">{translate("comicDrama.modelCount_58dfe5", { value0: previousVideoPromptInfo.model })}</Tag> : null}
                                                            </div>
                                                            <Button
                                                                size="small"
                                                                icon={copiedPromptType === "snapshot" ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                                                                onClick={() => handleCopyPrompt(previousVideoPromptInfo.text, "snapshot")}
                                                            >
                                                                {copiedPromptType === "snapshot" ? translate("comicDrama.copied") : translate("comicDrama.copyPrompt")}
                                                            </Button>
                                                        </div>
                                                        <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--studio-line)]/60 bg-[var(--studio-panel-solid)] p-3 text-xs leading-relaxed text-[var(--studio-text)] select-text whitespace-pre-wrap font-sans">
                                                            {previousVideoPromptInfo.text}
                                                        </div>
                                                    </div>
                                                ) : null}

                                                {/* 3. 镜头清单核心属性 (Roughly consistent with 镜头清单 3 columns) */}
                                                <div className="grid gap-3 text-xs sm:grid-cols-2 md:grid-cols-3">
                                                    {/* Column 1: 画面构图与内容 */}
                                                    <div className="flex flex-col rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3.5 shadow-sm">
                                                        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                                                            <Film className="size-3.5 text-cyan-500" />
                                                            <span>{translate("comicDrama.compositionAndContent_06cbdb")}</span>
                                                        </div>
                                                        <p className="flex-1 leading-5 text-[var(--studio-text)]">
                                                            {activeShot?.visualDescription || translate("comicDrama.noVisualDescription")}
                                                        </p>
                                                        {activeShot?.actionDescription && (
                                                            <div className="mt-2.5 border-t border-[var(--studio-line)] pt-2 text-[var(--studio-muted)]">
                                                                <span className="font-medium text-[var(--studio-ink)]">{translate("comicDrama.actionAndBlocking")}</span>
                                                                {activeShot.actionDescription}
                                                            </div>
                                                        )}
                                                        {activeShot?.composition && (
                                                            <div className="mt-1 text-[var(--studio-faint)]">
                                                                <span className="font-medium">{translate("comicDrama.composition")}</span>
                                                                {activeShot.composition}
                                                            </div>
                                                        )}
                                                    </div>

                                                    {/* Column 2: 对白与声音 */}
                                                    <div className="flex flex-col rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3.5 shadow-sm">
                                                        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                                                            <Volume2 className="size-3.5 text-blue-500" />
                                                            <span>{translate("comicDrama.dialogueAndSound_0a9b7c")}</span>
                                                        </div>
                                                        <div className="flex-1">
                                                            {activeShot?.dialogueVoiceover ? (
                                                                <p className="leading-5 font-medium italic text-[var(--studio-primary)]">
                                                                    “{activeShot.dialogueVoiceover}”
                                                                </p>
                                                            ) : (
                                                                <p className="leading-5 text-[var(--studio-muted)]">{translate("comicDrama.noDialogueVisualOnlyShot")}</p>
                                                            )}
                                                        </div>
                                                        <div className="mt-2.5 border-t border-[var(--studio-line)] pt-2 text-[var(--studio-muted)]">
                                                            {activeShot?.soundDescription ? (
                                                                <div>
                                                                    <span className="font-medium text-[var(--studio-ink)]">{translate("comicDrama.soundEffects")}</span>
                                                                    {activeShot.soundDescription}
                                                                </div>
                                                            ) : (
                                                                <div className="text-[var(--studio-faint)]">
                                                                    {translate("comicDrama.noSoundEffectsDefined")}</div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Column 3: 光线氛围与运镜 */}
                                                    <div className="flex flex-col rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-3.5 shadow-sm">
                                                        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                                                            <Sliders className="size-3.5 text-amber-500" />
                                                            <span>{translate("comicDrama.lightingAndCameraMovement")}</span>
                                                        </div>
                                                        <div className="flex-1 space-y-1.5 text-[var(--studio-text)]">
                                                            <div>
                                                                <span className="text-[var(--studio-muted)]">{translate("comicDrama.lightingAndMood_d35ac3")}</span>
                                                                {activeShot?.lightingAtmosphere || translate("comicDrama.naturalLighting")}
                                                            </div>
                                                            <div>
                                                                <span className="text-[var(--studio-muted)]">{translate("comicDrama.cameraMovement_76ba18")}</span>
                                                                <span className="font-medium text-[var(--studio-ink)]">
                                                                    {productionParameterLabel(activeShot?.cameraMovement || "", translate) || translate("comicDrama.staticCamera")}
                                                                </span>
                                                            </div>
                                                            {activeShot?.styleOverride && (
                                                                <div>
                                                                    <span className="text-[var(--studio-muted)]">{translate("comicDrama.styleOverride")}</span>
                                                                    {activeShot.styleOverride}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* 3. 关联资产与参考图 (Associated Assets & Reference Images) */}
                                                <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-4 shadow-sm">
                                                    <div className="mb-3 flex items-center justify-between">
                                                        <div className="flex items-center gap-2">
                                                            <Layers className="size-4 text-purple-500" />
                                                            <span className="text-xs font-bold text-[var(--studio-ink)]">
                                                                {translate("comicDrama.linkedVisualAssetsAndReferences")}</span>
                                                            <span className="text-xs text-[var(--studio-muted)]">{translate("comicDrama.countLinkedAssets_f32210", { value0: associatedAssets.length })}</span>
                                                        </div>
                                                    </div>

                                                    {associatedAssets.length === 0 && !storyboardReferenceImage ? (
                                                        <div className="rounded-lg border border-dashed border-[var(--studio-line)] p-4 text-center text-xs text-[var(--studio-muted)]">
                                                            {translate("comicDrama.noCharactersScenesOrPropsAreLinkedToThisShot")}</div>
                                                    ) : (
                                                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                                            {/* Keyframe / Storyboard Image if exists */}
                                                            {storyboardReferenceImage && (
                                                                <div className="flex gap-3 rounded-lg border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)]/20 p-2.5">
                                                                    <div className="relative size-16 shrink-0 overflow-hidden rounded bg-black/40">
                                                                        <Image
                                                                            src={storyboardReferenceImage}
                                                                            alt={translate("comicDrama.storyboardReferenceImage")}
                                                                            className="h-full w-full object-cover"
                                                                            preview={{ mask: translate("comicDrama.preview") }}
                                                                        />
                                                                    </div>
                                                                    <div className="flex flex-1 flex-col justify-center min-w-0">
                                                                        <div className="flex items-center gap-1">
                                                                            <Tag color="blue" className="text-[10px] m-0">{translate("comicDrama.referenceImage")}</Tag>
                                                                            <span className="truncate text-xs font-semibold text-[var(--studio-ink)]">
                                                                                {translate("comicDrama.storyboardReferenceImage")}</span>
                                                                        </div>
                                                                        <div className="mt-1 text-[11px] text-[var(--studio-muted)]">
                                                                            {translate("comicDrama.initialKeyframeForImageToVideo")}</div>
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {/* Associated Assets */}
                                                            {associatedAssets.map((assetItem) => {
                                                                const typeCfg = getAssetTypeConfig(translate)[assetItem.assetType] || { label: translate("comicDrama.asset"), color: "default" };
                                                                return (
                                                                    <div
                                                                        key={assetItem.versionId}
                                                                        className="flex gap-3 rounded-lg border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-2.5 transition-all hover:border-[var(--studio-line-strong)]"
                                                                    >
                                                                        <div className="relative size-16 shrink-0 overflow-hidden rounded bg-[var(--studio-line)]">
                                                                            {assetItem.imageUrl ? (
                                                                                <Image
                                                                                    src={assetItem.imageUrl}
                                                                                    alt={assetItem.assetName}
                                                                                    className="h-full w-full object-cover"
                                                                                    preview={{ mask: translate("comicDrama.preview") }}
                                                                                />
                                                                            ) : (
                                                                                <div className="flex h-full w-full items-center justify-center text-[var(--studio-muted)]">
                                                                                    <ImageIcon className="size-5" />
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                        <div className="flex flex-1 flex-col justify-center min-w-0">
                                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                                <Tag color={typeCfg.color} className="text-[10px] m-0">
                                                                                    {typeCfg.label}
                                                                                </Tag>
                                                                                <span className="truncate text-xs font-semibold text-[var(--studio-ink)]">
                                                                                    {assetItem.assetName}
                                                                                </span>
                                                                            </div>
                                                                            <div className="mt-1 truncate text-[11px] text-[var(--studio-muted)]">{translate("comicDrama.versionCountCount_570a50", { value0: assetItem.versionName, value1: getVariantTypeLabels(translate)[assetItem.variantType] || assetItem.variantType })}</div>
                                                                            {assetItem.appearanceDescription && (
                                                                                <div className="mt-0.5 line-clamp-1 text-[10px] text-[var(--studio-faint)]">
                                                                                    {assetItem.appearanceDescription}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* 4. 视频生成参数快照 (Video Generation Parameters Snapshot) */}
                                                {activeMedia && (
                                                    <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)]/60 p-3.5">
                                                        <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[var(--studio-ink)]">
                                                            <Clapperboard className="size-3.5 text-emerald-500" />
                                                            <span>{translate("comicDrama.generationSnapshotSettings")}</span>
                                                        </div>
                                                        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                                                            <div className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-2">
                                                                <span className="block text-[10px] text-[var(--studio-muted)]">{translate("comicDrama.generationModel")}</span>
                                                                <span
                                                                    className="block truncate font-semibold text-[var(--studio-ink)]"
                                                                    title={formatModelName(String((activeMedia.inputSnapshot as Record<string, unknown> | undefined)?.model || "")) || translate("comicDrama.notRecorded")}
                                                                >
                                                                    {formatModelName(String((activeMedia.inputSnapshot as Record<string, unknown> | undefined)?.model || "")) || translate("comicDrama.notRecorded")}
                                                                </span>
                                                            </div>
                                                            <div className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-2">
                                                                <span className="block text-[10px] text-[var(--studio-muted)]">{translate("comicDrama.aspectRatioAndResolution")}</span>
                                                                <span className="block font-semibold text-[var(--studio-ink)]">
                                                                    {String((activeMedia.inputSnapshot as Record<string, unknown> | undefined)?.size || workspace?.settings.aspectRatio || "16:9")} · {String((activeMedia.inputSnapshot as Record<string, unknown> | undefined)?.resolution || (activeMedia.inputSnapshot as Record<string, unknown> | undefined)?.vquality || "1080P")}
                                                                </span>
                                                            </div>
                                                            <div className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-2">
                                                                <span className="block text-[10px] text-[var(--studio-muted)]">{translate("comicDrama.generationMode")}</span>
                                                                <span className="block font-semibold text-[var(--studio-ink)]">
                                                                    {(activeMedia.inputSnapshot as Record<string, unknown> | undefined)?.videoGenerationMode === "image-to-video" ? translate("comicDrama.imageToVideo") : translate("comicDrama.textToVideo")}
                                                                </span>
                                                            </div>
                                                            <div className="rounded border border-[var(--studio-line)] bg-[var(--studio-panel-solid)] p-2">
                                                                <span className="block text-[10px] text-[var(--studio-muted)]">{translate("comicDrama.taskStatus")}</span>
                                                                <span
                                                                    className={`block font-semibold ${
                                                                        isActiveMediaFailed ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"
                                                                    }`}
                                                                >
                                                                    {activeMedia.status === "completed"
                                                                        ? translate("comicDrama.complete")
                                                                        : activeMedia.status === "processing"
                                                                        ? translate("comicDrama.generating")
                                                                        : activeMedia.status === "failed"
                                                                        ? translate("comicDrama.failed_3e3c80")
                                                                        : activeMedia.status}
                                                                </span>
                                                            </div>
                                                        </div>

                                                        {isActiveMediaFailed && (
                                                            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-500">
                                                                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                                                                <span className="min-w-0 whitespace-pre-wrap break-words leading-5">
                                                                    {activeMediaFailureReason || translate("comicDrama.theTaskReturnedNoSpecificFailureReason")}
                                                                </span>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Config Footer Actions */}
                                        <div className="relative z-20 flex shrink-0 items-center justify-between border-t border-[var(--studio-line)] bg-[var(--studio-panel-solid)] px-8 py-3.5">
                                            <Button
                                                size="small"
                                                type="text"
                                                className="!text-[var(--studio-muted)] hover:!text-[var(--studio-ink)]"
                                                onClick={() => setFlipSide("preview")}
                                            >
                                                {translate("comicDrama.backToPreview")}</Button>

                                            <div className="flex items-center gap-2">
                                                <Button
                                                    size="small"
                                                    icon={<Edit className="size-3.5" />}
                                                    onClick={handleOpenEditModal}
                                                >
                                                    {translate("comicDrama.editShot")}</Button>
                                                <Button
                                                    size="small"
                                                    type="primary"
                                                    className="!bg-[var(--studio-primary)] hover:!bg-[var(--studio-primary-hover)] !text-[var(--studio-action-foreground)] !border-none font-semibold shadow-md shadow-[var(--studio-primary-soft)]"
                                                    icon={<Sparkles className="size-3.5" />}
                                                    loading={isActiveMediaGenerating}
                                                    disabled={isActiveMediaGenerating}
                                                    onClick={handleGenerateShot}
                                                >
                                                    {activeMedia?.status === "completed" || activeMediaUrl ? translate("comicDrama.regenerateVideo") : translate("comicDrama.generateThisShot")}
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                </section>
                            </div>
                        </div>
                    </div>
                </main>
            )}

            {/* Bottom Timeline Dock */}
            {viewMode === "timeline" && (
                <footer className="z-20 flex shrink-0 flex-col border-t border-[var(--studio-line)] bg-[var(--studio-panel-solid)] pb-2 select-none" style={{ height: 286 + (textTrackCount - 1) * 48 }}>
                    {/* Timeline Head Bar */}
                    <div className="flex shrink-0 items-center justify-between px-5 py-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--studio-ink)]">
                            <span>{translate("comicDrama.storyboardTrack")}</span>
                            <span className="font-normal text-[var(--studio-muted)]">
                                {selectedEpisodeId !== "all"
                                    ? `本集 ${filteredShots.length} 个镜头 · ${filteredDuration.toFixed(1)}s${filteredShots.length !== timelineShots.length ? ` · 全片 ${timelineShots.length} 镜` : ""}`
                                    : translate("comicDrama.countShotsTotalDurationCounts_f9932c", { value0: timelineShots.length, value1: totalDuration.toFixed(1) })}
                            </span>
                            {selectedEpisodeFirstInterval && selectedEpisodeFirstInterval.startMs > 0 ? (
                                <button
                                    type="button"
                                    onClick={() => focusEpisodeOnTimeline(selectedEpisodeId)}
                                    className="cursor-pointer rounded border border-[var(--studio-line-strong)] bg-[var(--studio-surface-soft)] px-2 py-0.5 text-[11px]! font-medium leading-none text-[var(--studio-ink)]! transition-colors hover:border-[var(--studio-action)] hover:text-[var(--studio-action)]!"
                                >
                                    定位本集首镜
                                </button>
                            ) : null}
                        </div>

                        <div className="flex items-center gap-3 text-xs text-[var(--studio-muted)]">
                            <Space.Compact size="small">
                                <Button
                                    size="small"
                                    loading={syncingSubtitles}
                                    disabled={syncingSubtitles || filteredShots.length === 0}
                                    icon={<Captions className="size-3.5" aria-hidden="true" />}
                                    onClick={() => handleSyncSubtitlesClick(false)}
                                >
                                    同步台词与花字
                                </Button>
                                <Dropdown
                                    disabled={syncingSubtitles || filteredShots.length === 0}
                                    menu={{
                                        items: [
                                            {
                                                key: "incremental",
                                                label: "增量同步（保护手动修改）",
                                                onClick: () => handleSyncSubtitlesClick(false),
                                            },
                                            {
                                                key: "overwrite",
                                                label: "覆盖重建本集自动字幕",
                                                danger: true,
                                                onClick: () => handleSyncSubtitlesClick(true),
                                            },
                                        ],
                                    }}
                                >
                                    <Button
                                        size="small"
                                        disabled={syncingSubtitles || filteredShots.length === 0}
                                        icon={<ChevronDown className="size-3.5" aria-hidden="true" />}
                                        aria-label="更多字幕同步选项"
                                    />
                                </Dropdown>
                            </Space.Compact>

                            <span className="hidden rounded-full border border-[var(--studio-primary-line)] bg-[var(--studio-primary-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--studio-primary)] lg:inline-flex">
                                {translate("comicDrama.clickTheRulerOrDragThePlayheadPressSpaceTo")}</span>

                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    className="flex size-6 items-center justify-center rounded border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)] hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]"
                                    onClick={zoomOut}
                                    title={translate("comicDrama.zoomOutTimeline")}
                                >
                                    <ZoomOut className="size-3.5" />
                                </button>
                                <div className="relative h-1 w-20 overflow-hidden rounded-full bg-[var(--studio-line)]">
                                    <div
                                        className="h-full rounded-full bg-gradient-to-r from-[var(--studio-brand-start)] to-[var(--studio-brand-end)] transition-all"
                                        style={{ width: `${((pps - PPS_MIN) / (PPS_MAX - PPS_MIN)) * 100}%` }}
                                    />
                                </div>
                                <button
                                    type="button"
                                    className="flex size-6 items-center justify-center rounded border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)] hover:border-[var(--studio-line-strong)] hover:text-[var(--studio-ink)]"
                                    onClick={zoomIn}
                                    title={translate("comicDrama.zoomInTimeline")}
                                >
                                    <ZoomIn className="size-3.5" />
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Timeline Track Body */}
                    <div className="flex min-h-0 flex-1">
                        <div className="z-10 w-36 shrink-0 border-r border-[var(--studio-line)] bg-[var(--studio-panel-solid)] text-xs text-[var(--studio-ink)]">
                            <div className="h-6 border-b border-[var(--studio-line)]" />
                            <div className="flex h-[88px] items-center gap-2 border-b border-[var(--studio-line)] px-3 font-medium"><Video className="size-4" aria-hidden="true" />{translate("comicDrama.videoTrack")}</div>
                            {Array.from({ length: textTrackCount }, (_, trackNumber) => (
                                <div key={trackNumber} className="flex h-12 items-center justify-between border-b border-[var(--studio-line)] px-2 font-medium">
                                    <span className="flex items-center gap-1">
                                        <button type="button" className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--studio-muted)] hover:bg-[var(--studio-surface-soft)] hover:text-[var(--studio-ink)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]"
                                            aria-label={translate("comicDrama.countTextTrackCountPreview", { value0: disabledTextTracks.includes(trackNumber) ? translate("comicDrama.enable") : translate("comicDrama.disable"), value1: trackNumber === 0 ? "" : trackNumber })} aria-pressed={!disabledTextTracks.includes(trackNumber)} title={translate("comicDrama.countThisTextTrackPreview", { value0: disabledTextTracks.includes(trackNumber) ? translate("comicDrama.enable") : translate("comicDrama.disable") })}
                                            onClick={() => {
                                                setDisabledTextTracks((tracks) => tracks.includes(trackNumber) ? tracks.filter((number) => number !== trackNumber) : [...tracks, trackNumber]);
                                                if (timelineTexts.some((item) => item.id === selectedPreviewTextId && item.trackNumber === trackNumber)) setSelectedPreviewTextId(null);
                                            }}>
                                            {disabledTextTracks.includes(trackNumber) ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
                                        </button>
                                        {trackNumber === 0 ? translate("comicDrama.textTrack") : translate("comicDrama.textTrackCount", { value0: trackNumber })}
                                    </span>
                                    {trackNumber === 0
                                        ? (
                                            <span className="flex items-center gap-0.5">
                                                <Tooltip title="一键同步台词与花字到字幕轨（保留手动修改）">
                                                    <button
                                                        type="button"
                                                        disabled={syncingSubtitles || filteredShots.length === 0}
                                                        className="flex size-6 items-center justify-center rounded text-[var(--studio-muted)]! hover:bg-[var(--studio-surface-soft)] hover:text-[var(--studio-action)]! focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] disabled:opacity-45"
                                                        aria-label="同步台词与花字到字幕轨"
                                                        onClick={() => handleSyncSubtitlesClick(false)}
                                                    >
                                                        <Captions className="size-3.5" aria-hidden="true" />
                                                    </button>
                                                </Tooltip>
                                                <button type="button" className="flex size-6 items-center justify-center rounded hover:bg-[var(--studio-surface-soft)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" aria-label={translate("comicDrama.addText")} title={translate("comicDrama.addText")} onClick={openNewText}><Plus className="size-3.5" /></button>
                                            </span>
                                        )
                                        : <button type="button" className="flex size-8 items-center justify-center rounded text-[var(--studio-muted)] hover:bg-[var(--studio-surface-soft)] hover:text-rose-500 focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" aria-label={translate("comicDrama.deleteTextTrackCount", { value0: trackNumber })} title={translate("comicDrama.deleteTextTrackCount", { value0: trackNumber })} onClick={() => confirmDeleteTextTrack(trackNumber)}><Trash2 className="size-3.5" /></button>}
                                </div>
                            ))}
                            <div className="flex h-12 items-center justify-between px-2 font-medium">
                                <span className="flex items-center gap-1">
                                    <button type="button" className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--studio-muted)] hover:bg-[var(--studio-surface-soft)] hover:text-[var(--studio-ink)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]"
                                        aria-label={translate("comicDrama.countAudioTrackPreview", { value0: audioTrackEnabled ? translate("comicDrama.disable") : translate("comicDrama.enable") })} aria-pressed={audioTrackEnabled} title={translate("comicDrama.countThisAudioTrackPreview", { value0: audioTrackEnabled ? translate("comicDrama.disable") : translate("comicDrama.enable") })} onClick={() => setAudioTrackEnabled((enabled) => !enabled)}>
                                        {audioTrackEnabled ? <Eye className="size-3.5" aria-hidden="true" /> : <EyeOff className="size-3.5" aria-hidden="true" />}
                                    </button>
                                    {translate("comicDrama.audioTrack_fbe9eb")}</span>
                                <button type="button" className="flex size-8 items-center justify-center rounded hover:bg-[var(--studio-surface-soft)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]" aria-label={translate("comicDrama.addAudio")} title={translate("comicDrama.addAudio")} onClick={openNewAudio}><Plus className="size-3.5" /></button>
                            </div>
                        </div>
                    <div
                        ref={tlBodyRef}
                        className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden hover-scrollbar [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[var(--studio-scrollbar)] hover:[&::-webkit-scrollbar-thumb]:bg-[var(--studio-scrollbar)]/80"
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                        onPointerLeave={handlePointerLeave}
                        onWheel={handleTimelineWheel}
                    >
                        <div
                            ref={tlContentRef}
                            className="relative flex min-h-full min-w-full flex-col"
                            style={{ width: `${Math.max(totalDuration * pps + 100 + TIMELINE_LEFT_PADDING, 600)}px` }}
                        >
                            {/* 点击时间刻度定位播放头。 */}
                            <div
                                className="relative h-6 shrink-0 cursor-pointer border-b border-[var(--studio-line)] focus-visible:outline-2 focus-visible:outline-[var(--studio-action)]"
                                role="slider"
                                tabIndex={0}
                                aria-label={translate("comicDrama.timelinePlayheadPosition")}
                                aria-valuemin={0}
                                aria-valuemax={totalDuration}
                                aria-valuenow={currentTime}
                                aria-valuetext={fmtTime(currentTime)}
                                onPointerDown={(event) => {
                                    if (event.button !== 0) return;
                                    const nextTime = timeFromClientX(event.clientX);
                                    seekTimelineTime(nextTime);
                                    startScrubbing(event.pointerId, event.clientX, 0);
                                }}
                                onKeyDown={handleRulerKeyDown}
                                title={translate("comicDrama.clickToSeekUseArrowKeysToAdjustAndHome")}
                            >
                                {Array.from({ length: Math.ceil(totalDuration) + 2 }).map((_, sec) => {
                                    const left = sec * pps + TIMELINE_LEFT_PADDING;
                                    const step = pps < 30 ? 5 : pps < 50 ? 2 : 1;
                                    if (sec % step !== 0) return null;
                                    return (
                                        <div
                                            key={sec}
                                            className="absolute bottom-0 h-2 w-[1px] bg-[var(--studio-line-strong)]"
                                            style={{ left: `${left}px` }}
                                        >
                                            <span className="pointer-events-none absolute -top-3.5 left-1 font-mono text-[9px] leading-none text-[var(--studio-faint)]">
                                                {sec}s
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Shot Clips Container */}
                            <div className="relative flex h-[88px] shrink-0 items-start border-b border-[var(--studio-line)] pt-1 pl-2">
                                {timelineShots.map((shot, idx) => {
                                    const dur = getShotDuration(shot);
                                    const clipWidth = dur * pps;
                                    const media = getShotMedia(shot.id);
                                    const url = media ? readComicDramaMediaUrl(media.resultData) : "";
                                    const isVid = isVideoMedia(media, url);
                                    const hasVideo = Boolean(url && isVid);
                                    const posterUrl = readComicDramaThumbnailUrl(media?.resultData) || getShotImagePoster(shot.id);
                                    const isActive = selectedTimelineNode
                                        ? selectedTimelineNode.kind === "video" && selectedTimelineNode.id === shot.id
                                        : idx === activeIndex;

                                    return (
                                        <div
                                            key={shot.id}
                                            className={`group relative h-[80px] shrink-0 px-0.5 ${selectedEpisodeId !== "all" && shot.sourceEpisodeId !== selectedEpisodeId ? "opacity-35" : ""}`}
                                            style={{ width: `${clipWidth}px` }}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setIsPlaying(false);
                                                setSelectedShotId(shot.id);
                                                setSelectedPreviewTimeMs(null);
                                                setSelectedPreviewTextId(null);
                                                setSelectedTimelineNode({ kind: "video", id: shot.id });
                                            }}
                                        >
                                            <div
                                                className={`relative h-full w-full overflow-hidden rounded-lg border bg-[var(--studio-surface-raised)] transition-all duration-150 ${
                                                    isActive
                                                        ? "border-[var(--studio-primary)] shadow-lg shadow-[var(--studio-primary-soft)] ring-1 ring-[var(--studio-primary)]"
                                                        : "border-[var(--studio-line)] hover:border-[var(--studio-line-strong)]"
                                                }`}
                                            >
                                                {/* Clip Video Preview or Default Video Icon (Neutral Background) */}
                                                <TimelineClipThumbnail
                                                    url={url}
                                                    hasVideo={hasVideo}
                                                    posterUrl={posterUrl}
                                                    alt={translate("comicDrama.shotCount", { value0: shot.shotNumber })}
                                                />

                                                {/* Clip Index & Duration Tag */}
                                                <span className="absolute left-1.5 top-1.5 z-10 rounded bg-[var(--studio-panel-solid)]/90 border border-[var(--studio-line)] px-1.5 py-0.5 font-mono text-[9px] font-bold text-[var(--studio-ink)] backdrop-blur-sm shadow-sm">
                                                    #{pad2(shot.shotNumber)} · {Number.isInteger(dur) ? `${dur}s` : `${dur.toFixed(1)}s`}
                                                </span>

                                                {/* Status Tag */}
                                                <span
                                                    className={`absolute right-1.5 top-1.5 z-10 rounded px-1.5 py-0.5 text-[8.5px] font-medium backdrop-blur-sm shadow-sm ${
                                                        hasVideo
                                                            ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                                            : media?.status === "failed"
                                                            ? "border border-rose-500/30 bg-rose-500/10 text-rose-500"
                                                            : "border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] text-[var(--studio-muted)]"
                                                    }`}
                                                >
                                                    {hasVideo ? translate("comicDrama.generated_79c74f") : media?.status === "failed" ? translate("comicDrama.failed_3e3c80") : translate("comicDrama.notGenerated")}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {Array.from({ length: textTrackCount }, (_, trackNumber) => <div key={trackNumber} className="relative h-12 shrink-0 border-b border-[var(--studio-line)] bg-[var(--studio-surface-soft)]/35" style={{ opacity: disabledTextTracks.includes(trackNumber) ? 0.4 : 1 }}>
                                {timelineTexts.filter((item) => item.trackNumber === trackNumber).map((source) => {
                                    // 被拖动片段始终跟随鼠标；只有其他片段预览换位后的落点。
                                    const item = clipDraft?.kind === "text" && clipDraft.item.id === source.id
                                        ? clipDraft.item : textReorderDraft.find((draft) => draft.id === source.id) || source;
                                    return (
                                        <button key={source.id} type="button" title={translate("comicDrama.countDoubleClickToEditDragToMoveAndDrag", { value0: item.content })} aria-pressed={selectedTimelineNode?.kind === "text" && selectedTimelineNode.id === source.id} className={`absolute top-1.5 h-9 min-w-[8px] touch-none cursor-grab overflow-hidden rounded border bg-[var(--studio-primary-soft)] text-left text-xs text-[var(--studio-ink)] active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] ${selectedTimelineNode?.kind === "text" && selectedTimelineNode.id === source.id ? "border-[var(--studio-primary)] shadow-lg shadow-[var(--studio-primary-soft)] ring-1 ring-[var(--studio-primary)]" : "border-[var(--studio-primary-line)] hover:border-[var(--studio-primary)]"} ${clipDragRef.current?.id === source.id ? "z-30" : ""}`} style={{ left: item.startMs / 1000 * pps + TIMELINE_LEFT_PADDING, width: (item.endMs - item.startMs) / 1000 * pps }}
                                            onPointerDown={(event) => startClipDrag(event, { kind: "text", item })}
                                            onDragStart={(event) => event.preventDefault()}
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                if (clipWasDraggedRef.current) { clipWasDraggedRef.current = false; return; }
                                                setIsPlaying(false);
                                                setFlipSide("preview");
                                                const previewTimeMs = item.startMs + Math.min(50, (item.endMs - item.startMs) / 2);
                                                setSelectedShotId(locate(previewTimeMs / 1000).shot?.id || null);
                                                setSelectedPreviewTimeMs(previewTimeMs);
                                                setSelectedPreviewTextId(item.id);
                                                setSelectedTimelineNode({ kind: "text", id: item.id });
                                            }}
                                            onDoubleClick={(event) => { event.stopPropagation(); setIsPlaying(false); setTextDraft(item); }}
                                            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setIsPlaying(false); setTextDraft(item); }}>
                                            <span data-edge="left" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" />
                                            <span className="block truncate px-2 pt-2">{item.content}</span>
                                            <span data-edge="right" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" />
                                        </button>
                                    );
                                })}
                            </div>)}
                            <div className="relative h-12 shrink-0 bg-[var(--studio-surface-soft)]/15" style={{ opacity: audioTrackEnabled ? 1 : 0.4 }}>
                                {scheduledVoices.map((source) => {
                                    const item = clipDraft?.kind === "audio" && clipDraft.item.id === source.id ? clipDraft.item : source;
                                    const endMs = voiceTrackEndMs(item);
                                    if (item.timelineStartMs == null || endMs == null) return null;
                                    const error = item.audioStorageKey ? audioErrors[item.audioStorageKey] : "";
                                    return (
                                        <button key={source.id} type="button" title={error || translate("comicDrama.countClickToEditDragToMoveAndDragEither", { value0: item.content })} aria-pressed={selectedTimelineNode?.kind === "audio" && selectedTimelineNode.id === source.id} className={`absolute top-1.5 h-9 min-w-[8px] touch-none overflow-hidden rounded border bg-[var(--studio-surface-raised)] text-left text-xs focus-visible:outline-2 focus-visible:outline-[var(--studio-action)] ${clipDragRef.current?.id === source.id ? "z-30" : ""} ${selectedTimelineNode?.kind === "audio" && selectedTimelineNode.id === source.id ? "border-[var(--studio-primary)] shadow-lg shadow-[var(--studio-primary-soft)] ring-1 ring-[var(--studio-primary)]" : error ? "border-red-500" : "border-[var(--studio-line-strong)]"} ${error ? "text-red-500" : "text-[var(--studio-ink)]"}`} style={{ left: item.timelineStartMs / 1000 * pps + TIMELINE_LEFT_PADDING, width: (endMs - item.timelineStartMs) / 1000 * pps }}
                                            onPointerDown={(event) => startClipDrag(event, { kind: "audio", item })}
                                            onDragStart={(event) => event.preventDefault()}
                                            onClick={(event) => { event.stopPropagation(); if (clipWasDraggedRef.current) { clipWasDraggedRef.current = false; return; } setIsPlaying(false); setSelectedPreviewTextId(null); setSelectedTimelineNode({ kind: "audio", id: item.id }); setAudioFile(null); setAudioDraft(item); }}>
                                            <span data-edge="left" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize border-r border-[var(--studio-line-strong)]" />
                                            <span className="flex items-center gap-1 truncate px-2 pt-2"><Music2 className="size-3 shrink-0" />{error || item.content}</span>
                                            <span data-edge="right" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize border-l border-[var(--studio-line-strong)]" />
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Mouse Hover Ghost Needle & Time Tooltip */}
                            {hoverTime !== null && (() => {
                                const hoverPx = hoverTime * pps + TIMELINE_LEFT_PADDING;
                                const contentWidth = Math.max(totalDuration * pps + 100 + TIMELINE_LEFT_PADDING, 600);
                                const alignClass = hoverPx < 32
                                    ? "left-0 translate-x-0"
                                    : contentWidth - hoverPx < 32
                                        ? "right-0 translate-x-0"
                                        : "left-0 -translate-x-1/2";
                                return (
                                    <>
                                        {!isScrubbingRef.current && (
                                            <div
                                                className="pointer-events-none absolute inset-y-0 z-10 w-[1.5px] bg-[var(--studio-action)]/70"
                                                style={{
                                                    transform: `translateX(${hoverPx}px)`,
                                                    willChange: "transform",
                                                }}
                                            />
                                        )}
                                        <div
                                            className="pointer-events-none absolute top-[25px] z-30"
                                            style={{
                                                transform: `translateX(${hoverPx}px)`,
                                                willChange: "transform",
                                            }}
                                        >
                                            <span className={`absolute top-0 ${alignClass} rounded border border-[var(--studio-line-strong)] bg-[var(--studio-panel-solid)] px-1 py-0.5 font-mono text-[9px] leading-none whitespace-nowrap text-[var(--studio-action)] shadow`}>
                                                {fmtTime(hoverTime)}
                                            </span>
                                        </div>
                                    </>
                                );
                            })()}

                            {/* Playhead Needle */}
                            <div
                                className="pointer-events-none absolute inset-y-0 z-20 w-4"
                                style={{
                                    transform: `translateX(${currentTime * pps + TIMELINE_LEFT_PADDING - 8}px)`,
                                    willChange: "transform",
                                }}
                            >
                                <div className="pointer-events-none absolute top-[16px] bottom-0 left-1/2 w-[1.5px] -translate-x-1/2 bg-[color-mix(in_srgb,var(--studio-ink)_82%,transparent)]" />
                                <div className="pointer-events-none absolute top-[2px] left-1/2 h-[15px] w-[10px] -translate-x-1/2 rounded-t-[2px] rounded-b-[5px] border-2 border-[var(--studio-ink)] bg-[var(--studio-panel-solid)]" />
                                <div
                                    className="pointer-events-auto absolute top-0 left-0 h-6 w-4 cursor-ew-resize touch-none"
                                    onPointerDown={handlePointerDown}
                                    title={translate("comicDrama.dragTimelinePlayhead")}
                                />
                                <div
                                    className="pointer-events-auto absolute top-6 bottom-0 left-1/2 w-2 -translate-x-1/2 cursor-ew-resize touch-none"
                                    onPointerDown={handlePointerDown}
                                    title={translate("comicDrama.dragTimelinePlayhead")}
                                />
                            </div>
                        </div>
                    </div>
                    </div>
                </footer>
            )}

            {scheduledVoices.map((track) => track.audioStorageKey && audioUrls[track.audioStorageKey] ? (
                <audio
                    key={track.id}
                    ref={(element) => { audioRefs.current[track.id] = element; }}
                    src={audioUrls[track.audioStorageKey]}
                    preload="auto"
                    onError={() => setAudioErrors((current) => ({ ...current, [track.audioStorageKey!]: translate("comicDrama.couldNotLoadTheAudioFileUploadItAgain") }))}
                />
            ) : null)}

            <Modal
                title={timelineTexts.some((item) => item.id === textDraft?.id) ? translate("comicDrama.editTextClip") : translate("comicDrama.addTextClip")}
                open={Boolean(textDraft)}
                onCancel={() => setTextDraft(null)}
                onOk={() => { if (textDraft) void saveText(textDraft).then((saved) => { if (saved) setTextDraft(null); }); }}
                okText={translate("comicDrama.saveText")}
                confirmLoading={savingTrack}
                destroyOnHidden
                footer={textDraft ? [
                    timelineTexts.some((item) => item.id === textDraft.id) ? <Button key="delete" danger icon={<Trash2 className="size-4" />} onClick={() => confirmDeleteText(textDraft)}>{translate("comicDrama.delete")}</Button> : null,
                    <Button key="cancel" onClick={() => setTextDraft(null)}>{translate("comicDrama.cancel")}</Button>,
                    <Button key="save" type="primary" loading={savingTrack} onClick={() => { void saveText(textDraft).then((saved) => { if (saved) setTextDraft(null); }); }}>{translate("comicDrama.saveText")}</Button>,
                ] : undefined}
            >
                {textDraft ? <div className="space-y-4 pt-3">
                    <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.textContent")}</label><Input.TextArea rows={3} maxLength={2000} value={textDraft.content} onChange={(event) => setTextDraft({ ...textDraft, content: event.target.value })} /></div>
                    <div className="grid grid-cols-2 gap-3">
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.font")}</label><Select<StoryboardFontFamily> className="w-full" value={textDraft.fontFamily} options={getStoryboardFontOptions(translate)} onChange={(fontFamily) => setTextDraft({ ...textDraft, fontFamily })} /></div>
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.fontSize")}</label><InputNumber className="w-full" min={12} max={120} value={textDraft.fontSize} onChange={(value) => setTextDraft({ ...textDraft, fontSize: value || 12 })} /></div>
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.alignment")}</label><Select className="w-full" value={textDraft.alignment} options={[{ value: "left", label: translate("comicDrama.left") }, { value: "center", label: translate("comicDrama.center") }, { value: "right", label: translate("comicDrama.right") }]} onChange={(alignment) => setTextDraft({ ...textDraft, alignment })} /></div>
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.textColor")}</label><input type="color" className="h-9 w-full cursor-pointer rounded border border-[var(--studio-line)] bg-transparent" value={textDraft.color.slice(0, 7)} onChange={(event) => setTextDraft({ ...textDraft, color: event.target.value })} /></div>
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.backgroundColor")}</label><div className="flex h-9 items-center gap-2"><Checkbox checked={Boolean(textDraft.backgroundColor)} onChange={(event) => setTextDraft({ ...textDraft, backgroundColor: event.target.checked ? "#000000" : null })}>{translate("comicDrama.enable_d4e9ca")}</Checkbox>{textDraft.backgroundColor ? <input type="color" className="h-8 w-14 cursor-pointer rounded border border-[var(--studio-line)] bg-transparent" value={textDraft.backgroundColor.slice(0, 7)} onChange={(event) => setTextDraft({ ...textDraft, backgroundColor: event.target.value })} /> : null}</div></div>
                    </div>
                </div> : null}
            </Modal>

            <Modal
                title={translate("comicDrama.audioClip")}
                open={Boolean(audioDraft)}
                onCancel={() => { setAudioDraft(null); setAudioFile(null); }}
                footer={audioDraft ? [
                    audioDraft.timelineStartMs != null && voiceTracks.some((item) => item.id === audioDraft.id) ? <Button key="remove" danger onClick={() => void removeAudioFromTimeline(audioDraft)}>{translate("comicDrama.removeFromTrack")}</Button> : null,
                    <Button key="cancel" onClick={() => { setAudioDraft(null); setAudioFile(null); }}>{translate("comicDrama.cancel")}</Button>,
                    <Button key="save" type="primary" loading={savingTrack} onClick={() => void saveAudio(audioDraft)}>{translate("comicDrama.saveAudio")}</Button>,
                ] : undefined}
                destroyOnHidden
            >
                {audioDraft ? <div className="space-y-4 pt-3">
                    <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.audioEntry")}</label><Select className="w-full" value={voiceTracks.some((item) => item.id === audioDraft.id) ? audioDraft.id : undefined} placeholder={translate("comicDrama.newAudioEntry")} allowClear options={voiceTracks.filter((item) => voiceTrackEndMs(item) == null || item.id === audioDraft.id).map((item) => ({ value: item.id, label: `${item.trackType} · ${item.content}` }))} onChange={(id) => {
                        const track = voiceTracks.find((item) => item.id === id);
                        setAudioFile(null);
                        if (track) setAudioDraft({ ...track, timelineStartMs: Math.round(currentTime * 1000), trimStartMs: track.audioStorageKey ? 0 : null, trimEndMs: track.audioDurationMs || null });
                        else openNewAudio();
                    }} /></div>
                    <div className="grid grid-cols-2 gap-3"><div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.type")}</label><Select className="w-full" value={audioDraft.trackType} options={[{ value: "dialogue", label: translate("comicDrama.dialogue") }, { value: "narration", label: translate("comicDrama.narration") }, { value: "ambient", label: translate("comicDrama.ambientSound_b2c657") }, { value: "soundEffect", label: translate("comicDrama.soundEffects_505e64") }, { value: "music", label: translate("comicDrama.music") }]} onChange={(trackType) => setAudioDraft({ ...audioDraft, trackType })} /></div>
                    <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.uploadAudio")}</label><input type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" className="block w-full text-xs" onChange={(event) => void selectAudioFile(event.target.files?.[0] || null)} /></div></div>
                    <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.contentOrSoundDescription")}</label><Input value={audioDraft.content} maxLength={12000} onChange={(event) => setAudioDraft({ ...audioDraft, content: event.target.value })} /></div>
                    <div className="grid grid-cols-3 gap-3">
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.timelineStartSeconds")}</label><InputNumber className="w-full" min={0} max={totalDuration} step={0.1} value={(audioDraft.timelineStartMs || 0) / 1000} onChange={(value) => setAudioDraft({ ...audioDraft, timelineStartMs: Math.round((value || 0) * 1000) })} /></div>
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.trimStartSeconds")}</label><InputNumber className="w-full" min={0} max={(audioDraft.audioDurationMs || 0) / 1000} step={0.1} value={audioDraft.trimStartMs == null ? null : audioDraft.trimStartMs / 1000} onChange={(value) => setAudioDraft({ ...audioDraft, trimStartMs: Math.round((value || 0) * 1000) })} /></div>
                        <div><label className="mb-1 block text-sm font-medium">{translate("comicDrama.trimEndSeconds")}</label><InputNumber className="w-full" min={0} max={(audioDraft.audioDurationMs || 0) / 1000} step={0.1} value={audioDraft.trimEndMs == null ? null : audioDraft.trimEndMs / 1000} onChange={(value) => setAudioDraft({ ...audioDraft, trimEndMs: Math.round((value || 0) * 1000) })} /></div>
                    </div>
                    <p className="text-xs text-[var(--studio-muted)]">{audioFile ? translate("comicDrama.readyToUploadCount", { value0: audioFile.name }) : audioDraft.audioStorageKey ? translate("comicDrama.audioLinkedCountSeconds", { value0: ((audioDraft.audioDurationMs || 0) / 1000).toFixed(1) }) : translate("comicDrama.mp3OrWavUpTo15Mb")}</p>
                </div> : null}
            </Modal>

            {/* Shot Edit Modal */}
            <Modal
                title={translate("comicDrama.editSettingsForShotCount", { value0: pad2(activeShot?.shotNumber || activeIndex + 1) })}
                open={editModalOpen}
                onCancel={() => setEditModalOpen(false)}
                onOk={handleSaveEditModal}
                confirmLoading={savingShot}
                okText={translate("comicDrama.saveSettings_392c30")}
                cancelText={translate("comicDrama.cancel")}
                width={620}
                destroyOnHidden
            >
                <Form form={editForm} layout="vertical" className="mt-4">
                    <Form.Item name="id" hidden><Input /></Form.Item>
                    <Form.Item name="sourceEpisodeId" hidden><Input /></Form.Item>
                    <Form.Item name="sourceSceneId" hidden><Input /></Form.Item>
                    <Form.Item name="sourceScriptExcerpt" hidden><Input /></Form.Item>
                    <Form.Item name="shotNumber" hidden><Input /></Form.Item>
                    <Form.Item name="sortOrder" hidden><Input /></Form.Item>
                    <Form.Item name="revision" hidden><Input /></Form.Item>
                    <Form.Item name="assetVersionIds" hidden><Input /></Form.Item>

                    <div className="grid grid-cols-3 gap-3">
                        <Form.Item label={translate("comicDrama.shotSize_6867f7")} name="shotSize">
                            <Select options={getShotSizes(translate)} />
                        </Form.Item>
                        <Form.Item label={translate("comicDrama.cameraMovement_6809ea")} name="cameraMovement">
                            <Select options={cameraMovementOptions(translate)} />
                        </Form.Item>
                        <Form.Item label={translate("comicDrama.shotDurationSeconds")} name="durationSeconds" rules={[{ required: true, message: translate("comicDrama.enterADuration") }]}>
                            <InputNumber min={1} max={60} className="w-full" />
                        </Form.Item>
                    </div>

                    <Form.Item label={translate("comicDrama.compositionAndVisualDescription")} name="visualDescription" rules={[{ required: true, message: translate("comicDrama.enterAVisualDescription_3438b0") }]}>
                        <Input.TextArea rows={3} placeholder={translate("comicDrama.describeTheSubjectEnvironmentAndVisualFocus")} />
                    </Form.Item>

                    <Form.Item label={translate("comicDrama.actionAndBlockingOptional")} name="actionDescription">
                        <Input placeholder={translate("comicDrama.describeCharacterActionsAndMovement")} />
                    </Form.Item>

                    <div className="grid grid-cols-2 gap-3">
                        <Form.Item label={translate("comicDrama.dialogueNarration_76b776")} name="dialogueVoiceover">
                            <Input.TextArea rows={2} placeholder={translate("comicDrama.characterDialogueOrNarration")} />
                        </Form.Item>
                        <Form.Item label={translate("comicDrama.soundEffects_596637")} name="soundDescription">
                            <Input.TextArea rows={2} placeholder={translate("comicDrama.ambientSoundsOrSpecialEffects")} />
                        </Form.Item>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <Form.Item label={translate("comicDrama.lightingAndMood_013aba")} name="lightingAtmosphere">
                            <Input placeholder={translate("comicDrama.forExampleSlantingSunlightCoolTonedNightScene")} />
                        </Form.Item>
                        <Form.Item label={translate("comicDrama.productionStatus")} name="productionStatus">
                            <Select
                                options={Object.entries(getStatusMap(translate)).map(([val, { label }]) => ({
                                    value: val,
                                    label,
                                }))}
                            />
                        </Form.Item>
                    </div>
                </Form>
            </Modal>

            {/* 就地生成镜头视频：参数面板与媒体生成中心同一套，避免跳转阶段；多个镜头即批量提交 */}
            <ShotGenerationModal
                open={generationShotIds.length > 0}
                shotIds={generationShotIds}
                onClose={() => setGenerationShotIds([])}
            />

            {/* Video Modal Preview */}
            <Modal
                open={Boolean(previewVideoUrl)}
                onCancel={() => setPreviewVideoUrl(null)}
                footer={null}
                width={840}
                destroyOnHidden
                centered
            >
                {previewVideoUrl && (
                    <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-black">
                        <video src={previewVideoUrl} controls autoPlay className="h-full w-full object-contain" />
                    </div>
                )}
            </Modal>
        </div>
    );
}
