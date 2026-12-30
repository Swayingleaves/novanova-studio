import { translateMessage } from "@/features/locale/translate";

export type ComicDramaOrientation = "portrait" | "landscape" | "square";

/** 根据画幅比例推导画面方向（与服务端 ComicDramaService.deriveOrientation 一致）。 */
export function orientationFromAspectRatio(aspectRatio: string): ComicDramaOrientation {
    const parts = aspectRatio.trim().split(":");
    if (parts.length === 2) {
        const w = Number(parts[0]);
        const h = Number(parts[1]);
        if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
            if (w > h) return "landscape";
            if (w < h) return "portrait";
            return "square";
        }
    }
    return "portrait";
}

export const getComicDramaOrientations = (translate = translateMessage) => ([
    { value: "portrait" as const, label: translate("comicDrama.portrait916MobileFirst") },
    { value: "landscape" as const, label: translate("comicDrama.landscape169WidescreenFirst") },
    { value: "square" as const, label: translate("comicDrama.square11SocialMedia") },
]);

export const getComicDramaAspectRatios = (translate = translateMessage) => ([
    { value: "9:16", label: translate("comicDrama.message916ShortVideoDrama") },
    { value: "16:9", label: translate("comicDrama.message169LongVideoFilm") },
    { value: "1:1", label: translate("comicDrama.message11Square_f475e5") },
    { value: "4:3", label: translate("comicDrama.message43Classic") },
    { value: "2.35:1", label: translate("comicDrama.message2351CinematicWidescreen") },
]);

export const getComicDramaStylePresets = (translate = translateMessage) => ([
    translate("comicDrama.realisticChinese3dAnimationDetailedModelingCinematicVolumetricLightAnd"),
    translate("comicDrama.chineseInkAndFineLinePaintingSoftColorWashesNegative"),
    translate("comicDrama.retroJapaneseAnimationHandDrawnCelShadingFilmGrainAnd"),
    translate("comicDrama.cinematicCyberpunkNeonReflectionsOnRainyStreetsMechanicalStructuresAnd"),
    translate("comicDrama.cinematicLiveActionShortDramaDetailed8kLookShallowDepth"),
    translate("comicDrama.warm3dAnimationHandmadeClayStyleSoftWarmColorsAnd"),
    translate("comicDrama.americanSuperheroComicStylePainterlyRenderingBoldShadowsAndDynamic"),
]);
