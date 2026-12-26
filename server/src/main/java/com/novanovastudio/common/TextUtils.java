package com.novanovastudio.common;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import org.springframework.util.StringUtils;

/**
 * 多处共用的文本与时间格式化小工具。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 00:00
 */
public final class TextUtils {

    /**
     * 禁止实例化工具类。
     */
    private TextUtils() {
    }

    /**
     * 依次返回第一个有实际文本的候选值，已去除首尾空白，全部为空时返回空串。
     *
     * @param values String[] 候选值
     * @return String 第一个非空文本或空串
     */
    public static String firstNonEmpty(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return "";
    }

    /**
     * 按最大长度截断文本，不追加后缀。
     *
     * @param value String 原文本
     * @param max int 最大长度
     * @return String 截断后的文本
     */
    public static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }

    /**
     * 对外响应时间统一输出 ISO 偏移时间，空值返回空串。
     *
     * @param value OffsetDateTime 时间
     * @return String ISO 偏移时间或空串
     */
    public static String formatIsoTime(OffsetDateTime value) {
        return value == null ? "" : value.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }
}
