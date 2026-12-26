package com.novanovastudio.common;

import java.util.Set;

/**
 * 分镜文字字体白名单。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-09-24 00:00
 */
public final class StoryboardFontCatalog {

    /** 支持的中文及英文字体稳定标识。 */
    private static final Set<String> FONT_FAMILIES = Set.of(
            "notoSansSc", "notoSerifSc", "lxgwWenKai", "inter", "montserrat", "lora", "caveat");

    /** 默认中文补字字体标识。 */
    public static final String DEFAULT_FONT_FAMILY = "notoSansSc";

    /**
     * 禁止实例化字体目录。
     */
    private StoryboardFontCatalog() {
    }

    /**
     * 校验字体是否在支持白名单中。
     *
     * @param fontFamily 字体稳定标识
     * @throws BusinessException 字体不在支持目录中
     */
    public static void requireSupported(String fontFamily) {
        if (fontFamily == null || !FONT_FAMILIES.contains(fontFamily)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "不支持的分镜文字字体: " + fontFamily);
        }
    }

    /**
     * 判断字体是否为仅支持西文的选项。
     *
     * @param fontFamily 字体稳定标识
     * @return 是否需要使用默认中文字体补字
     */
    public static boolean isLatinFont(String fontFamily) {
        return "inter".equals(fontFamily) || "montserrat".equals(fontFamily)
                || "lora".equals(fontFamily) || "caveat".equals(fontFamily);
    }
}
