package com.novanovastudio.agent.dto;

import com.novanovastudio.dto.GenerationStyleDtos;
import java.util.List;
import java.util.Map;

/**
 * 页面提交的结构化生成设置，所有非空值均作为Agent不可修改的硬约束。
 *
 * @param model String 模型编码
 * @param size String 画面尺寸或比例
 * @param resolution String 清晰度或分辨率
 * @param quality String 质量等级
 * @param count Integer 生成数量
 * @param seconds String 视频时长秒数
 * @param watermark Boolean 是否添加水印
 * @param generationStyleIds List<Long> 普通生成提交的风格ID
 * @param generationStyleSnapshots List<GenerationStyleSnapshot> 历史重生成使用的风格快照
 * @param generationStyleIdsByType Map<String, List<Long>> 画布Agent按图片和视频分组的风格ID
 * @param videoGenerationMode String 视频生成模式
 * @param videoModel String 画布Agent固定使用的视频模型
 * @param imageModel String 视频工作流生成图片阶段使用的图片模型
 * @param imageSize String 工作流图片阶段宽高比
 * @param imageResolution String 工作流图片阶段清晰度
 * @param imageQuality String 工作流图片阶段画质
 * @param textModel String 画布对话与Agent使用的文本模型编码（channelId::modelName）
 * @param midjourney Map<String, Object> Evolink Midjourney 图片系列结构化参数
 * @param generateAudio Boolean 视频是否生成声音，页面只在能开关声音的模型上提交
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-23 00:00
 */
public record CreationSettings(
        String model,
        String size,
        String resolution,
        String quality,
        Integer count,
        String seconds,
        Boolean watermark,
        List<Long> generationStyleIds,
        List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
        Map<String, List<Long>> generationStyleIdsByType,
        String videoGenerationMode,
        String videoModel,
        String imageModel,
        String imageSize,
        String imageResolution,
        String imageQuality,
        String textModel,
        Map<String, Object> midjourney,
        Boolean generateAudio
) {

    /**
     * 保留生成音频扩展前的18参数构造方式。
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType, String videoGenerationMode,
                            String videoModel, String imageModel, String imageSize, String imageResolution,
                            String imageQuality, String textModel, Map<String, Object> midjourney) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, videoGenerationMode, videoModel,
                imageModel, imageSize, imageResolution, imageQuality, textModel, midjourney, null);
    }

    /**
     * 保留 Midjourney 与生成音频扩展前的17参数构造方式。
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType, String videoGenerationMode,
                            String videoModel, String imageModel, String imageSize, String imageResolution,
                            String imageQuality, String textModel) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, videoGenerationMode, videoModel,
                imageModel, imageSize, imageResolution, imageQuality, textModel, null);
    }

    /**
     * 保留文本模型扩展前的16参数构造方式。
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType, String videoGenerationMode,
                            String videoModel, String imageModel, String imageSize, String imageResolution,
                            String imageQuality) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, videoGenerationMode, videoModel,
                imageModel, imageSize, imageResolution, imageQuality, null, null);
    }

    /**
     * 保留图片模型扩展前的完整参数构造方式。
     *
     * @param model String 模型编码
     * @param size String 画面尺寸或比例
     * @param resolution String 清晰度或分辨率
     * @param quality String 质量等级
     * @param count Integer 生成数量
     * @param seconds String 视频时长秒数
     * @param watermark Boolean 是否添加水印
     * @param generationStyleIds List<Long> 普通生成风格ID
     * @param generationStyleSnapshots List<GenerationStyleSnapshot> 历史风格快照
     * @param generationStyleIdsByType Map<String, List<Long>> 按类型风格ID
     * @param videoGenerationMode String 视频生成模式
     * @param videoModel String 视频模型
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType, String videoGenerationMode,
                            String videoModel) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, videoGenerationMode, videoModel, null, null, null, null, null, null);
    }

    /**
     * 保留工作流图片参数扩展前的完整参数构造方式。
     *
     * @param model String 模型编码
     * @param size String 画面尺寸或比例
     * @param resolution String 清晰度或分辨率
     * @param quality String 质量等级
     * @param count Integer 生成数量
     * @param seconds String 视频时长秒数
     * @param watermark Boolean 是否添加水印
     * @param generationStyleIds List<Long> 普通生成风格ID
     * @param generationStyleSnapshots List<GenerationStyleSnapshot> 历史风格快照
     * @param generationStyleIdsByType Map<String, List<Long>> 按类型风格ID
     * @param videoGenerationMode String 视频生成模式
     * @param videoModel String 视频模型
     * @param imageModel String 视频工作流生成图片阶段使用的图片模型
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType, String videoGenerationMode,
                            String videoModel, String imageModel) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, videoGenerationMode, videoModel, imageModel, null, null, null, null, null);
    }

    /**
     * 保留视频模型扩展前的完整参数构造方式。
     *
     * @param model String 模型编码
     * @param size String 画面尺寸或比例
     * @param resolution String 清晰度或分辨率
     * @param quality String 质量等级
     * @param count Integer 生成数量
     * @param seconds String 视频时长秒数
     * @param watermark Boolean 是否添加水印
     * @param generationStyleIds List<Long> 普通生成风格ID
     * @param generationStyleSnapshots List<GenerationStyleSnapshot> 历史风格快照
     * @param generationStyleIdsByType Map<String, List<Long>> 按类型风格ID
     * @param videoGenerationMode String 视频生成模式
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType, String videoGenerationMode) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, videoGenerationMode, null, null, null, null, null, null, null);
    }

    /**
     * 保留既有完整参数构造方式。
     *
     * @param model String 模型编码
     * @param size String 画面尺寸或比例
     * @param resolution String 清晰度或分辨率
     * @param quality String 质量等级
     * @param count Integer 生成数量
     * @param seconds String 视频时长秒数
     * @param watermark Boolean 是否添加水印
     * @param generationStyleIds List<Long> 普通生成风格ID
     * @param generationStyleSnapshots List<GenerationStyleSnapshot> 历史风格快照
     * @param generationStyleIdsByType Map<String, List<Long>> 按类型风格ID
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots,
                            Map<String, List<Long>> generationStyleIdsByType) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, generationStyleIdsByType, null, null, null, null, null, null, null, null);
    }

    /**
     * 保留旧版七参数构造方式，画布和既有调用方无需感知风格字段。
     *
     * @param model String 模型编码
     * @param size String 画面尺寸或比例
     * @param resolution String 清晰度或分辨率
     * @param quality String 质量等级
     * @param count Integer 生成数量
     * @param seconds String 视频时长秒数
     * @param watermark Boolean 是否添加水印
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark) {
        this(model, size, resolution, quality, count, seconds, watermark, null, null, null, null, null, null, null, null, null, null, null);
    }

    /**
     * 创建包含风格字段的生成设置，供图片/视频页面历史重生成使用。
     *
     * @param model String 模型编码
     * @param size String 画面尺寸或比例
     * @param resolution String 清晰度或分辨率
     * @param quality String 质量等级
     * @param count Integer 生成数量
     * @param seconds String 视频时长秒数
     * @param watermark Boolean 是否添加水印
     * @param generationStyleIds List<Long> 普通生成风格ID
     * @param generationStyleSnapshots List<GenerationStyleSnapshot> 历史风格快照
     */
    public CreationSettings(String model, String size, String resolution, String quality, Integer count,
                            String seconds, Boolean watermark, List<Long> generationStyleIds,
                            List<GenerationStyleDtos.GenerationStyleSnapshot> generationStyleSnapshots) {
        this(model, size, resolution, quality, count, seconds, watermark, generationStyleIds,
                generationStyleSnapshots, null, null, null, null, null, null, null, null, null);
    }
}
