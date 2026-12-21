package com.novanovastudio.entity;

import java.time.OffsetDateTime;
import lombok.Data;

/**
 * 平台全局 AI 对话框组件配置持久化记录。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 19:58:00
 */
public final class PlatformCreationComposerConfigRecords {

    private PlatformCreationComposerConfigRecords() {
    }

    /** AI 对话框模块配置记录。 */
    @Data
    public static class CreationComposerConfigRecord {
        /** 模块唯一标识（image、video、homepage）。 */
        private String moduleKey;
        /** 隐藏模式切换后的默认锁定模式（agent、chat）。 */
        private String defaultCreationMode;
        /** 组件显隐与排序配置 JSON 数组字符串。 */
        private String itemsJson;
        /** 创建时间。 */
        private OffsetDateTime createdAt;
        /** 更新时间。 */
        private OffsetDateTime updatedAt;
    }
}
