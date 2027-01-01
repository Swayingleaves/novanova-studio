import type { ReferenceImage } from "@/features/generation/types/image";
import type { MidjourneyImageParams } from "@/features/generation/lib/evolink-midjourney";
import type { AiConfig } from "@/features/settings/stores/use-config-store";
import type { GenerationStyleSnapshot } from "@/services/api/server-content";
import { imageReferenceAttachments } from "@/features/generation/lib/reference-attachments";

type ImageRoundRegenerateInput = {
    prompt: string;
    references: ReferenceImage[];
    generationStyleSnapshots?: GenerationStyleSnapshot[];
    config: ImageGenerationSettings;
};

type ImageGenerationSettings = Partial<Pick<AiConfig, "model" | "imageModel" | "quality" | "imageResolution" | "size" | "count" | "midjourney">> & { resolution?: string };

type ImageRoundAttachment = {
    url: string;
    type: string;
    name: string;
    storageKey?: string;
};

type ImageRoundRegeneratePayload = {
    prompt: string;
    attachments?: ImageRoundAttachment[];
    creationSettings: {
        model: string;
        size?: string;
        resolution?: string;
        quality?: string;
        count?: number;
        midjourney?: MidjourneyImageParams;
        generationStyleSnapshots?: GenerationStyleSnapshot[];
    };
};

type RegenerateImageRoundOptions = {
    fallbackModel: string;
    appendUserMessage: (message: string, generationStyles?: GenerationStyleSnapshot[]) => void;
    sendMessage: (message: string, attachments?: ImageRoundAttachment[], creationSettings?: ImageRoundRegeneratePayload["creationSettings"]) => Promise<void>;
};

export function buildImageRoundRegeneratePayload(round: ImageRoundRegenerateInput, fallbackModel: string): ImageRoundRegeneratePayload {
    const attachments = imageReferenceAttachments(round.references);
    // 服务端保存的轮次用的是任务参数名 resolution
    const resolution = round.config.imageResolution || round.config.resolution;
    return {
        prompt: round.prompt,
        attachments: attachments.length ? attachments : undefined,
        creationSettings: {
            model: round.config.imageModel || round.config.model || fallbackModel,
            ...(round.config.size ? { size: round.config.size } : {}),
            ...(resolution ? { resolution } : {}),
            ...(round.config.quality ? { quality: round.config.quality } : {}),
            count: 1,
            ...(round.config.midjourney ? { midjourney: round.config.midjourney } : {}),
            ...(round.generationStyleSnapshots?.length ? { generationStyleSnapshots: round.generationStyleSnapshots } : {}),
        },
    };
}

export async function regenerateImageRound(round: ImageRoundRegenerateInput, options: RegenerateImageRoundOptions) {
    const payload = buildImageRoundRegeneratePayload(round, options.fallbackModel);
    options.appendUserMessage(payload.prompt, payload.creationSettings.generationStyleSnapshots);
    await options.sendMessage(payload.prompt, payload.attachments, payload.creationSettings);
}
