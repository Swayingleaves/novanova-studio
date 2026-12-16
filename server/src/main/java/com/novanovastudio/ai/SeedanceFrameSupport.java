package com.novanovastudio.ai;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.AiTaskDtos;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 统一 Seedance 首帧和首尾帧的图片角色与画幅限制。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-12-16 09:37
 */
public final class SeedanceFrameSupport {

    /** 方舟直连的 2.5 系列要求画幅跟随首帧，2.0 系列仍可指定比例。 */
    private static final Pattern SEEDANCE_2_5 = Pattern.compile("seedance-?2[-.]5(?!\\d)", Pattern.CASE_INSENSITIVE);

    /** 禁止实例化。 */
    private SeedanceFrameSupport() {
    }

    /**
     * 判断实际图片角色是否触发官转或方舟直连的自适应限制。
     *
     * @param model 上游模型名称
     * @param nanaSeedance 是否走 NANA 的 Seedance 官转协议
     * @param mode 视频生成模式
     * @param roles 显式图片角色列表，允许角色为空
     * @return 是否必须跟随首帧比例
     */
    public static boolean requiresAdaptiveRatio(String model, boolean nanaSeedance, String mode, List<String> roles) {
        if (!nanaSeedance && (model == null || !SEEDANCE_2_5.matcher(model).find())) return false;
        if ("first_frame".equals(VideoGenerationMode.imageRole(roles, 0, mode))) return true;
        return roles != null && roles.stream().anyMatch(role -> "first_frame".equals(role) || "last_frame".equals(role));
    }

    /**
     * 在任务快照落库前统一画幅，保留原始请求的其他参数和所有素材。
     *
     * @param request 已校验的视频请求
     * @param format 渠道调用格式
     * @param model 上游模型名称
     * @param protocol 渠道的视频请求协议
     * @return 使用实际画幅的任务请求
     */
    public static AiTaskDtos.CreateAiTaskRequest normalizeRequest(AiTaskDtos.CreateAiTaskRequest request,
            String format, String model, String protocol) {
        boolean nanaSeedance = "nana".equals(format) && "seedance".equals(protocol);
        if (!nanaSeedance && !"seedance".equals(format)) return request;
        List<String> roles = AiTaskParameterReader.safeReferences(request.references()).stream()
                .map(AiTaskDtos.AiTaskMediaReference::role).toList();
        if (!requiresAdaptiveRatio(model, nanaSeedance, request.videoGenerationMode(), roles)) return request;
        Map<String, Object> parameters = new LinkedHashMap<>();
        if (request.parameters() != null) parameters.putAll(request.parameters());
        parameters.put("size", "adaptive");
        return new AiTaskDtos.CreateAiTaskRequest(request.taskType(), request.prompt(), request.model(), parameters,
                request.references(), request.videoReferences(), request.generationSource(), request.generationStyleIds(),
                request.generationStyleSnapshots(), request.videoGenerationMode(), request.audioReferences());
    }

    /**
     * 合并模型请求参数，只在必须跟随首帧时禁止自定义比例覆盖协议限制。
     *
     * @param payload 已构建的 Seedance 请求体
     * @param custom 模型额外请求参数
     * @param adaptiveRequired 是否必须使用自适应画幅
     * @return 最终发送的请求体
     */
    public static Map<String, Object> mergeParameters(Map<String, Object> payload, JSONObject custom, boolean adaptiveRequired) {
        Map<String, Object> merged = AiRequestBodySupport.mergeCustomBodyParameters(payload, custom);
        if (adaptiveRequired) merged.put("ratio", "adaptive");
        return merged;
    }
}
