package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.AiTaskDtos;
import com.novanovastudio.dto.PersistenceDtos;
import com.novanovastudio.entity.AiGenerationTask;
import java.util.Map;
import java.util.function.Function;
import java.util.function.IntFunction;
import java.util.function.Supplier;
import reactor.core.publisher.Mono;

/**
 * @title        AiTaskExecutionContext.java
 * @author       zhenglin.cn.cq@gmail.com
 * @description  AI任务执行上下文
 * @createTime   2026-06-24 20:35:00
 * @param task AiGenerationTask 当前任务实体
 * @param channel AiChannelConfig 当前渠道配置
 * @param model String 实际请求模型
 * @param thinkingEnabled boolean 是否开启思考模式
 * @param reasoningEffort String 思考强度
 * @param customBodyParameters JSONObject 模型JSON POST请求的自定义请求体参数
 * @param request CreateAiTaskRequest 原始任务请求
 * @param cancelChecker Supplier<Mono<Boolean>> 取消状态检查器
 * @param progressReporter IntFunction<Mono<Void>> 进度上报器
 * @param deltaEmitter Function<String, Mono<Void>> 流式文本片段推送器，输入增量文本，返回推送结果
 * @param isCustomModel boolean 是否启用自定义模型调用
 * @param customModelConfig Map<String, PersistenceDtos.CustomModelGroupConfig> 自定义模型按能力或模式分组的请求/响应模板配置
 * @param convertImageSizeToPixels boolean 是否将图片size比例转换为像素尺寸
 * @param imageSizeMappings Map<String, Map<String, String>> 模型独立的图片尺寸映射，null使用系统默认表
 * @param providerTaskIdRecorder Function<String, Mono<Void>> 供应商异步任务ID记录器，用于服务重启后恢复轮询
 * @param videoProtocol String NANA-API 视频请求协议（openai / seedance / dashscope / kling），为空时按模型默认路由
 * @param evolinkQualityAsResolution boolean Evolink图片模型是否将quality直接作为分辨率档位传递且不发送resolution
 */
public record AiTaskExecutionContext(AiGenerationTask task,
                                     AiTaskDtos.AiChannelConfig channel,
                                     String model,
                                     boolean thinkingEnabled,
                                     String reasoningEffort,
                                     JSONObject customBodyParameters,
                                     AiTaskDtos.CreateAiTaskRequest request,
                                     Supplier<Mono<Boolean>> cancelChecker,
                                     IntFunction<Mono<Void>> progressReporter,
                                     Function<String, Mono<Void>> deltaEmitter,
                                     boolean isCustomModel,
                                     Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                                     boolean convertImageSizeToPixels,
                                     Map<String, Map<String, String>> imageSizeMappings,
                                     Function<String, Mono<Void>> providerTaskIdRecorder,
                                     String videoProtocol,
                                     boolean evolinkQualityAsResolution) {

    /** 保持未传入 evolinkQualityAsResolution 的旧调用方兼容。 */
    public AiTaskExecutionContext(AiGenerationTask task, AiTaskDtos.AiChannelConfig channel, String model,
                                  boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                                  AiTaskDtos.CreateAiTaskRequest request, Supplier<Mono<Boolean>> cancelChecker,
                                  IntFunction<Mono<Void>> progressReporter, Function<String, Mono<Void>> deltaEmitter,
                                  boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                                  boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                  Function<String, Mono<Void>> providerTaskIdRecorder, String videoProtocol) {
        this(task, channel, model, thinkingEnabled, reasoningEffort, customBodyParameters, request, cancelChecker,
                progressReporter, deltaEmitter, isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings,
                providerTaskIdRecorder, videoProtocol, false);
    }

    /** 保持未传入视频请求协议的旧调用方兼容。 */
    public AiTaskExecutionContext(AiGenerationTask task, AiTaskDtos.AiChannelConfig channel, String model,
                                  boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                                  AiTaskDtos.CreateAiTaskRequest request, Supplier<Mono<Boolean>> cancelChecker,
                                  IntFunction<Mono<Void>> progressReporter, Function<String, Mono<Void>> deltaEmitter,
                                  boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                                  boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings,
                                  Function<String, Mono<Void>> providerTaskIdRecorder) {
        this(task, channel, model, thinkingEnabled, reasoningEffort, customBodyParameters, request, cancelChecker,
                progressReporter, deltaEmitter, isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings,
                providerTaskIdRecorder, null);
    }

    /** 保持未传入供应商任务ID记录器的旧调用方兼容。 */
    public AiTaskExecutionContext(AiGenerationTask task, AiTaskDtos.AiChannelConfig channel, String model,
                                  boolean thinkingEnabled, String reasoningEffort, JSONObject customBodyParameters,
                                  AiTaskDtos.CreateAiTaskRequest request, Supplier<Mono<Boolean>> cancelChecker,
                                  IntFunction<Mono<Void>> progressReporter, Function<String, Mono<Void>> deltaEmitter,
                                  boolean isCustomModel, Map<String, PersistenceDtos.CustomModelGroupConfig> customModelConfig,
                                  boolean convertImageSizeToPixels, Map<String, Map<String, String>> imageSizeMappings) {
        this(task, channel, model, thinkingEnabled, reasoningEffort, customBodyParameters, request, cancelChecker,
                progressReporter, deltaEmitter, isCustomModel, customModelConfig, convertImageSizeToPixels, imageSizeMappings, null);
    }

    /** 保持旧调用方使用空自定义请求体参数。 */
    public AiTaskExecutionContext(AiGenerationTask task, AiTaskDtos.AiChannelConfig channel, String model,
                                  boolean thinkingEnabled, String reasoningEffort, AiTaskDtos.CreateAiTaskRequest request,
                                  Supplier<Mono<Boolean>> cancelChecker, IntFunction<Mono<Void>> progressReporter,
                                  Function<String, Mono<Void>> deltaEmitter) {
        this(task, channel, model, thinkingEnabled, reasoningEffort, new JSONObject(), request, cancelChecker, progressReporter, deltaEmitter,
                false, null, false, null, null);
    }

    /**
     * 读取已落库的供应商异步任务ID；非空表示本次属于重启后的恢复轮询。
     *
     * @return String 已有的供应商异步任务ID，未记录时返回空字符串
     */
    public String existingProviderTaskId() {
        if (task == null || task.getProviderTaskId() == null) {
            return "";
        }
        return task.getProviderTaskId().trim();
    }

    /**
     * 持久化供应商返回的异步任务ID，便于服务重启后跳过重复提交并继续轮询。
     *
     * @param providerTaskId String 供应商异步任务ID
     * @return Mono<Void> 持久化结果
     */
    public Mono<Void> recordProviderTaskId(String providerTaskId) {
        if (providerTaskIdRecorder == null || providerTaskId == null || providerTaskId.isBlank()) {
            return Mono.empty();
        }
        String trimmed = providerTaskId.trim();
        if (task != null) {
            task.setProviderTaskId(trimmed);
        }
        return providerTaskIdRecorder.apply(trimmed);
    }

    /**
     * 判断任务是否已请求取消
     *
     * @return Mono<Boolean> true表示已请求取消
     */
    public Mono<Boolean> isCancelRequested() {
        return cancelChecker.get();
    }

    /**
     * 上报运行中进度
     *
     * @param progress int 任务进度，范围0到100
     * @return Mono<Void> 上报结果
     */
    public Mono<Void> updateRunningProgress(int progress) {
        return progressReporter.apply(progress);
    }

    /**
     * 推送流式文本增量片段
     *
     * @param delta String 增量文本片段
     * @return Mono<Void> 推送结果
     */
    public Mono<Void> emitTextDelta(String delta) {
        if (deltaEmitter == null || delta == null || delta.isEmpty()) {
            return Mono.empty();
        }
        return deltaEmitter.apply(delta);
    }
}
