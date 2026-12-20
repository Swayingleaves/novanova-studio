import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    applyNanaCatalogToDraftModelConfig,
    convertCnyToCreditsString,
    filterChannelModelsByType,
} from "./nana-catalog-mapper.ts";

describe("nana-catalog-mapper", () => {
    it("converts CNY to credits accurately across rounding modes", () => {
        assert.equal(
            convertCnyToCreditsString("0.132", {
                creditsPerYuan: 100,
                priceMultiplier: 1.15,
                roundingMode: "ceil",
                roundingScale: 0,
            }),
            "16",
        );
        assert.equal(
            convertCnyToCreditsString("0.33334", {
                creditsPerYuan: 100,
                priceMultiplier: 1,
                roundingMode: "round",
                roundingScale: 2,
            }),
            "33.33",
        );
        assert.equal(
            convertCnyToCreditsString("0.33334567", {
                creditsPerYuan: 100,
                priceMultiplier: 1,
                roundingMode: "none",
                roundingScale: 2,
            }),
            "33.334567",
        );
    });

    it("fills video model billing config from official catalog snapshot", () => {
        const snapshot = JSON.stringify({
            success: true,
            catalog_version: "v1",
            data: [
                {
                    id: "doubao-seedance-2-0",
                    model_type: "video",
                    capabilities: ["text-to-video", "image-to-video", "reference-to-video"],
                    video_protocol: "seedance",
                    video: {
                        billing_unit: "second",
                        min_duration_seconds: 4,
                        max_duration_seconds: 15,
                        max_reference_image_count: 9,
                        max_reference_video_count: 3,
                        max_reference_audio_count: 2,
                        mode_prices_cny: {
                            "text-to-video": { "720p": "0.36" },
                            "reference-to-video": { "720p": "0.4" },
                        },
                        reference_video_input_prices_cny: { "720p": "0.52" },
                    },
                },
                {
                    id: "deepseek-flash",
                    model_type: "text",
                },
            ],
        });
        const channel = {
            id: "ch1",
            name: "官方",
            baseUrl: "https://relay.example.com/v1",
            apiKey: "sk-test",
            apiFormat: "nana" as const,
            models: ["doubao-seedance-2-0", "deepseek-flash"],
            creditsPerYuan: 100,
            priceMultiplier: 1,
            priceRoundingMode: "round" as const,
            priceRoundingScale: 2,
            catalogSnapshot: snapshot,
        };

        assert.deepEqual(filterChannelModelsByType(channel, "video"), ["doubao-seedance-2-0"]);
        assert.deepEqual(filterChannelModelsByType(channel, "text"), ["deepseek-flash"]);

        const filled = applyNanaCatalogToDraftModelConfig(
            {
                id: "draft-1",
                channelId: "ch1",
                modelName: "doubao-seedance-2-0",
                modelType: "video",
                capabilities: [],
                defaultModel: false,
                enabled: true,
                sortOrder: 0,
                creditCost: 0,
                creditUnit: "generation",
                thinkingEnabled: false,
                reasoningEffort: "high",
                requestConcurrency: 1,
                convertImageSizeToPixels: false,
                imageSizeMappings: null,
                customBodyParameters: {},
                videoBillingConfiguration: null,
                imageBillingConfiguration: null,
                textBillingConfiguration: null,
                displayName: null,
                modelIcon: null,
                description: null,
                isCustomModel: false,
                customModelConfig: {},
            },
            channel,
        );

        assert.equal(filled.followOfficialSync, true);
        assert.equal(filled.creditUnit, "second");
        assert.equal(filled.videoBillingConfiguration?.videoProtocol, "seedance");
        assert.equal(filled.videoBillingConfiguration?.minimumDurationSeconds, 4);
        assert.equal(filled.videoBillingConfiguration?.maximumDurationSeconds, 15);
        assert.equal(filled.videoBillingConfiguration?.maximumReferenceImageCount, 9);
        assert.equal(filled.videoBillingConfiguration?.maximumReferenceVideoCount, 3);
        assert.equal(filled.videoBillingConfiguration?.maximumReferenceAudioCount, 2);
        assert.equal(filled.videoBillingConfiguration?.modePrices?.["text-to-video"]?.["720p"], "36");
        assert.equal(filled.videoBillingConfiguration?.referenceVideoInputPrices?.["720p"], "52");
    });
});
