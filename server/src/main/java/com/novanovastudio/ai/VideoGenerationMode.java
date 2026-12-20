package com.novanovastudio.ai;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.util.StringUtils;

/**
 * 视频生成模式常量。
 *
 * @author zhenglin.cn.cq@gmail.com
 * @date 2026-08-18 00:00
 */
public final class VideoGenerationMode {

    /** 文生视频模式。 */
    public static final String TEXT_TO_VIDEO = "text-to-video";

    /** 图生视频模式。 */
    public static final String IMAGE_TO_VIDEO = "image-to-video";

    /** 全能参考视频模式。 */
    public static final String REFERENCE_TO_VIDEO = "reference-to-video";

    /** 首尾帧原生视频模式。 */
    public static final String FIRST_LAST_FRAME_TO_VIDEO = "first-last-frame-to-video";

    /** 视频超分模式。 */
    public static final String VIDEO_UPSCALE = "video-upscale";

    /** 画布专用的深度动作捕捉。 */
    public static final String DEEP_MOTION_CAPTURE = "deep-motion-capture";

    /**
     * 判断是否为无需提示词的单视频处理操作。
     *
     * @param mode 视频模式
     * @return 是否仅处理一段输入视频
     */
    public static boolean isSingleVideoOperation(String mode) {
        return VIDEO_UPSCALE.equals(mode) || DEEP_MOTION_CAPTURE.equals(mode);
    }

    /** 所有支持的视频生成模式。 */
    private static final Set<String> SUPPORTED_VALUES = Set.of(
            TEXT_TO_VIDEO,
            IMAGE_TO_VIDEO,
            REFERENCE_TO_VIDEO,
            FIRST_LAST_FRAME_TO_VIDEO,
            VIDEO_UPSCALE, DEEP_MOTION_CAPTURE
    );

    /** 上游视频协议接受的图片角色白名单。 */
    private static final Set<String> PROTOCOL_IMAGE_ROLES = Set.of(
            "first_frame",
            "last_frame",
            "reference_image"
    );

    /**
     * 禁止实例化。
     */
    private VideoGenerationMode() {
    }

    /**
     * 判断视频生成模式是否受支持。
     *
     * @param value String 视频生成模式
     * @return boolean 是否受支持
     */
    public static boolean isSupported(String value) {
        return value != null && SUPPORTED_VALUES.contains(value);
    }

    /**
     * 返回未缺失的视频生成模式，缺失时使用文生视频默认值。
     *
     * @param value String 视频生成模式
     * @return String 规范化后的视频生成模式
     */
    public static String defaultIfBlank(String value) {
        return value == null || value.isBlank() ? TEXT_TO_VIDEO : value.trim();
    }

    /**
     * 返回全部支持的视频生成模式。
     *
     * @return Set<String> 模式集合
     */
    public static Set<String> values() {
        return SUPPORTED_VALUES;
    }

    /**
     * 保留上游协议支持的显式图片角色，将业务语义角色（如 subject）归一为 reference_image，
     * 缺失时按模式和图片位置确定。
     *
     * @param roles 显式图片角色列表
     * @param index 从零开始的图片位置
     * @param mode 视频生成模式
     * @return 发送给上游的图片角色
     */
    public static String imageRole(List<String> roles, int index, String mode) {
        if (roles != null && index < roles.size() && StringUtils.hasText(roles.get(index))) {
            String normalized = roles.get(index).trim().toLowerCase(Locale.ROOT);
            return PROTOCOL_IMAGE_ROLES.contains(normalized) ? normalized : "reference_image";
        }
        if (FIRST_LAST_FRAME_TO_VIDEO.equals(mode) && index == 1) return "last_frame";
        if (index == 0 && (IMAGE_TO_VIDEO.equals(mode)
                || FIRST_LAST_FRAME_TO_VIDEO.equals(mode))) return "first_frame";
        return "reference_image";
    }

    /**
     * 解析不允许混用首尾帧与参考素材的上游协议图片角色；
     * 若同时存在首尾帧角色与参考图/参考视频/参考音频，则全部降级为 reference_image。
     *
     * @param roles 显式图片角色列表
     * @param imageCount 图片数量
     * @param mode 视频生成模式
     * @param hasOtherReferenceMedia 是否同时包含参考视频或参考音频
     * @return 长度等于 imageCount 的上游图片角色列表
     */
    public static List<String> resolveNonMixedImageRoles(List<String> roles, int imageCount, String mode,
                                                         boolean hasOtherReferenceMedia) {
        List<String> resolved = new ArrayList<>(Math.max(0, imageCount));
        boolean hasFrameRole = false;
        boolean hasReferenceRole = hasOtherReferenceMedia;
        for (int index = 0; index < imageCount; index++) {
            String role = imageRole(roles, index, mode);
            resolved.add(role);
            if ("first_frame".equals(role) || "last_frame".equals(role)) {
                hasFrameRole = true;
            } else {
                hasReferenceRole = true;
            }
        }
        if (hasFrameRole && hasReferenceRole) {
            return Collections.nCopies(imageCount, "reference_image");
        }
        return resolved;
    }
}
