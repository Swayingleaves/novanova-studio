package com.novanovastudio.ai;

import java.util.Set;

/**
 * AI生成任务来源常量。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-19 16:00
 */
public final class AiTaskSources {

    /** 电商工具箱来源 */
    public static final String ECOMMERCE = "ecommerce";

    /** 爆款复刻来源 */
    public static final String VIRAL_CLONE = "viralClone";

    /** 图片创作页来源 */
    public static final String IMAGE_PAGE = "imagePage";

    /** 视频创作页来源 */
    public static final String VIDEO_PAGE = "videoPage";

    /** 无限画布来源 */
    public static final String CANVAS = "canvas";

    /** 分镜来源 */
    public static final String STORYBOARD = "storyboard";

    /** 漫剧创作来源 */
    public static final String COMIC_DRAMA = "comicDrama";

    /** 外部 Agent MCP 插件来源 */
    public static final String MCP_PLUGIN = "mcpPlugin";

    /** 支持记录的生成来源 */
    private static final Set<String> SUPPORTED_SOURCES = Set.of(ECOMMERCE, VIRAL_CLONE, IMAGE_PAGE, VIDEO_PAGE, CANVAS, STORYBOARD, COMIC_DRAMA, MCP_PLUGIN);

    /**
     * 禁止实例化。
     */
    private AiTaskSources() {
    }

    /**
     * 判断生成来源是否受支持。
     *
     * @param generationSource String 生成来源
     * @return boolean 是否为受支持的来源
     */
    public static boolean isSupported(String generationSource) {
        return generationSource != null && SUPPORTED_SOURCES.contains(generationSource);
    }
}
