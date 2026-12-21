package com.novanovastudio.dto;

import java.util.List;

/**
 * 平台全局 AI 对话框组件配置数据传输对象。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 19:58:00
 */
public final class CreationComposerConfigDtos {

    private CreationComposerConfigDtos() {
    }

    /**
     * 单个可配置组件条目。
     *
     * @param componentKey 组件唯一标识
     * @param enabled 是否显示
     * @param sortOrder 展示排序值（仅左侧工具栏组件参与排序）
     */
    public record CreationComposerItemConfig(
            String componentKey,
            boolean enabled,
            int sortOrder) {
    }

    /**
     * 单个模块的 AI 对话框完整配置。
     *
     * @param moduleKey 模块标识（image、video、homepage）
     * @param defaultCreationMode 隐藏 Agent/Chat 切换后强制使用的模式（agent、chat）
     * @param items 全量可配置组件列表（按 sortOrder 升序排列）
     */
    public record CreationComposerModuleConfig(
            String moduleKey,
            String defaultCreationMode,
            List<CreationComposerItemConfig> items) {
    }

    /**
     * 保存请求中的单个组件输入项。
     *
     * @param componentKey 组件唯一标识
     * @param enabled 是否显示
     */
    public record CreationComposerItemInput(
            String componentKey,
            Boolean enabled) {
    }

    /**
     * 平台管理员保存单个模块 AI 对话框配置的请求体。
     *
     * @param moduleKey 模块标识（image、video、homepage）
     * @param defaultCreationMode 隐藏模式切换后的默认锁定模式（agent、chat）
     * @param items 全量可配置组件列表，提交顺序即左侧工具栏排序
     */
    public record SaveCreationComposerConfigRequest(
            String moduleKey,
            String defaultCreationMode,
            List<CreationComposerItemInput> items) {
    }
}
