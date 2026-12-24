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

    it("defaults video reference media counts to 9/3/3 and preserves explicit 0", () => {
        const snapshot = JSON.stringify({
            success: true,
            catalog_version: "v2",
            data: [
                {
                    id: "video-default-ref",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" } },
                    },
                },
                {
                    id: "video-zero-ref",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        max_reference_image_count: 4,
                        max_reference_video_count: 0,
                        max_reference_audio_count: 0,
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" } },
                    },
                },
            ],
        });
        const channel = {
            id: "ch2",
            name: "官方",
            baseUrl: "https://relay.example.com/v1",
            apiKey: "sk-test",
            apiFormat: "nana" as const,
            models: ["video-default-ref", "video-zero-ref"],
            creditsPerYuan: 10,
            priceMultiplier: 1,
            priceRoundingMode: "round" as const,
            priceRoundingScale: 2,
            catalogSnapshot: snapshot,
        };
        const baseDraft = (modelName: string) => ({
            id: modelName,
            channelId: "ch2",
            modelName,
            modelType: "video" as const,
            capabilities: [],
            defaultModel: false,
            enabled: true,
            sortOrder: 0,
            creditCost: 0,
            creditUnit: "generation" as const,
            thinkingEnabled: false,
            reasoningEffort: "high" as const,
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
        });

        const defaultFilled = applyNanaCatalogToDraftModelConfig(baseDraft("video-default-ref"), channel);
        assert.equal(defaultFilled.videoBillingConfiguration?.maximumReferenceImageCount, 9);
        assert.equal(defaultFilled.videoBillingConfiguration?.maximumReferenceVideoCount, 3);
        assert.equal(defaultFilled.videoBillingConfiguration?.maximumReferenceAudioCount, 3);

        const zeroFilled = applyNanaCatalogToDraftModelConfig(baseDraft("video-zero-ref"), channel);
        assert.equal(zeroFilled.videoBillingConfiguration?.maximumReferenceImageCount, 4);
        assert.equal(zeroFilled.videoBillingConfiguration?.maximumReferenceVideoCount, 0);
        assert.equal(zeroFilled.videoBillingConfiguration?.maximumReferenceAudioCount, 0);
    });

    it("defaults video duration bounds to 3..15 and preserves -1 or custom range", () => {
        const snapshot = JSON.stringify({
            success: true,
            catalog_version: "v3",
            data: [
                {
                    id: "video-default-dur",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" } },
                    },
                },
                {
                    id: "video-unlimited-dur",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "second",
                        min_duration_seconds: 4,
                        max_duration_seconds: -1,
                        mode_prices_cny: { "text-to-video": { "720p": "0.5" } },
                    },
                },
                {
                    id: "video-custom-dur",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "second",
                        min_duration_seconds: 5,
                        max_duration_seconds: 30,
                        mode_prices_cny: { "text-to-video": { "720p": "0.5" } },
                    },
                },
            ],
        });
        const channel = {
            id: "ch3",
            name: "官方",
            baseUrl: "https://relay.example.com/v1",
            apiKey: "sk-test",
            apiFormat: "nana" as const,
            models: ["video-default-dur", "video-unlimited-dur", "video-custom-dur"],
            creditsPerYuan: 10,
            priceMultiplier: 1,
            priceRoundingMode: "round" as const,
            priceRoundingScale: 2,
            catalogSnapshot: snapshot,
        };
        const baseDraft = (modelName: string) => ({
            id: modelName,
            channelId: "ch3",
            modelName,
            modelType: "video" as const,
            capabilities: [],
            defaultModel: false,
            enabled: true,
            sortOrder: 0,
            creditCost: 0,
            creditUnit: "generation" as const,
            thinkingEnabled: false,
            reasoningEffort: "high" as const,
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
        });

        const defaultFilled = applyNanaCatalogToDraftModelConfig(baseDraft("video-default-dur"), channel);
        assert.equal(defaultFilled.videoBillingConfiguration?.minimumDurationSeconds, 3);
        assert.equal(defaultFilled.videoBillingConfiguration?.maximumDurationSeconds, 15);

        const unlimitedFilled = applyNanaCatalogToDraftModelConfig(baseDraft("video-unlimited-dur"), channel);
        assert.equal(unlimitedFilled.videoBillingConfiguration?.minimumDurationSeconds, 4);
        assert.equal(unlimitedFilled.videoBillingConfiguration?.maximumDurationSeconds, -1);

        const customFilled = applyNanaCatalogToDraftModelConfig(baseDraft("video-custom-dur"), channel);
        assert.equal(customFilled.videoBillingConfiguration?.minimumDurationSeconds, 5);
        assert.equal(customFilled.videoBillingConfiguration?.maximumDurationSeconds, 30);
    });

    it("auto-enables image-to-video, reference-to-video and audio-input based on reference counts", () => {
        const snapshot = JSON.stringify({
            success: true,
            catalog_version: "v4",
            data: [
                {
                    id: "auto-both",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" }, "audio-input": { "720p": "9.9" } },
                    },
                },
                {
                    id: "auto-all-zero",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        max_reference_image_count: 0,
                        max_reference_video_count: 0,
                        max_reference_audio_count: 0,
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" } },
                    },
                },
                {
                    id: "auto-img-only",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        max_reference_image_count: 9,
                        max_reference_video_count: 0,
                        max_reference_audio_count: 0,
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" } },
                    },
                },
                {
                    id: "auto-vid-only",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        max_reference_image_count: 0,
                        max_reference_video_count: 2,
                        max_reference_audio_count: 0,
                        mode_prices_cny: { "text-to-video": { "720p": "1.2" } },
                    },
                },
                {
                    id: "auto-img-aud",
                    model_type: "video",
                    capabilities: ["text-to-video"],
                    video: {
                        billing_unit: "generation",
                        max_reference_image_count: 6,
                        max_reference_video_count: 0,
                        max_reference_audio_count: 3,
                        mode_prices_cny: { "reference-to-video": { "768p": "1.5" } },
                    },
                },
            ],
        });
        const channel = {
            id: "ch4",
            name: "官方",
            baseUrl: "https://relay.example.com/v1",
            apiKey: "sk-test",
            apiFormat: "nana" as const,
            models: ["auto-both", "auto-all-zero", "auto-img-only", "auto-vid-only", "auto-img-aud"],
            creditsPerYuan: 10,
            priceMultiplier: 1,
            priceRoundingMode: "round" as const,
            priceRoundingScale: 2,
            catalogSnapshot: snapshot,
        };
        const baseDraft = (modelName: string) => ({
            id: modelName,
            channelId: "ch4",
            modelName,
            modelType: "video" as const,
            capabilities: [],
            defaultModel: false,
            enabled: true,
            sortOrder: 0,
            creditCost: 0,
            creditUnit: "generation" as const,
            thinkingEnabled: false,
            reasoningEffort: "high" as const,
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
        });

        const both = applyNanaCatalogToDraftModelConfig(baseDraft("auto-both"), channel);
        assert.ok(both.capabilities.includes("image-to-video"));
        assert.ok(both.capabilities.includes("reference-to-video"));
        assert.ok(both.capabilities.includes("audio-input"));
        assert.equal(both.videoBillingConfiguration?.modePrices?.["image-to-video"]?.["720p"], "12");
        assert.equal(both.videoBillingConfiguration?.modePrices?.["reference-to-video"]?.["720p"], "12");
        assert.equal(both.videoBillingConfiguration?.modePrices?.["audio-input" as keyof typeof both.videoBillingConfiguration.modePrices], undefined);

        const allZero = applyNanaCatalogToDraftModelConfig(baseDraft("auto-all-zero"), channel);
        assert.ok(!allZero.capabilities.includes("image-to-video"));
        assert.ok(!allZero.capabilities.includes("reference-to-video"));
        assert.ok(!allZero.capabilities.includes("audio-input"));
        assert.equal(allZero.videoBillingConfiguration?.modePrices?.["image-to-video"], undefined);

        const imgOnly = applyNanaCatalogToDraftModelConfig(baseDraft("auto-img-only"), channel);
        assert.ok(imgOnly.capabilities.includes("image-to-video"));
        assert.ok(!imgOnly.capabilities.includes("reference-to-video"));
        assert.ok(!imgOnly.capabilities.includes("audio-input"));

        const vidOnly = applyNanaCatalogToDraftModelConfig(baseDraft("auto-vid-only"), channel);
        assert.ok(!vidOnly.capabilities.includes("image-to-video"));
        assert.ok(vidOnly.capabilities.includes("reference-to-video"));
        assert.ok(!vidOnly.capabilities.includes("audio-input"));

        const imgAud = applyNanaCatalogToDraftModelConfig(baseDraft("auto-img-aud"), channel);
        assert.ok(imgAud.capabilities.includes("image-to-video"));
        assert.ok(!imgAud.capabilities.includes("reference-to-video"));
        assert.ok(imgAud.capabilities.includes("audio-input"));
        assert.equal(imgAud.videoBillingConfiguration?.modePrices?.["image-to-video"]?.["768p"], "15");
    });
});
