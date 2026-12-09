export type ReasoningEffort = "default" | "low" | "medium" | "high" | "max";

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "default";

export const reasoningEffortOptions: Array<{ value: ReasoningEffort; label: string }> = [
    { value: "default", label: "默认（跟随模型）" },
    { value: "low", label: "低（快速 / 省积分）" },
    { value: "medium", label: "中（均衡）" },
    { value: "high", label: "高（深度推理）" },
    { value: "max", label: "极高（极限推理）" },
];

export function supportsThinkingConfiguration(
    model: { modelType: string },
) {
    return model.modelType === "text";
}

export function isReasoningEffortDisabled(isSaving: boolean, thinkingEnabled: boolean) {
    return isSaving || !thinkingEnabled;
}
