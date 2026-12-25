package com.novanovastudio.agent;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Agent 工具 JSON Schema 构造与参数读取的共享工具。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-25 00:00
 */
public final class ToolSchema {

    /**
     * 禁止实例化工具类。
     */
    private ToolSchema() {
    }

    /**
     * 构造禁止额外属性的 object 类型 Schema。
     *
     * @param properties Map 属性定义
     * @param required List 必填属性名
     * @return Map 工具参数 Schema
     */
    public static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "object");
        s.put("properties", properties);
        s.put("required", required);
        s.put("additionalProperties", false);
        return s;
    }

    /**
     * 构造带描述的简单类型属性。
     *
     * @param type String JSON Schema 类型
     * @param description String 属性描述
     * @return Map 属性定义
     */
    public static Map<String, Object> prop(String type, String description) {
        return Map.of("type", type, "description", description);
    }

    /**
     * 构造带描述的数组属性。
     *
     * @param description String 属性描述
     * @param itemsSchema Map 数组元素 Schema
     * @return Map 属性定义
     */
    public static Map<String, Object> arrayProp(String description, Map<String, Object> itemsSchema) {
        return Map.of("type", "array", "description", description, "items", itemsSchema);
    }

    /**
     * 把工具参数转成去除首尾空白的文本，null 转为空串。
     *
     * @param raw Object 原始参数
     * @return String 文本
     */
    public static String str(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }
}
