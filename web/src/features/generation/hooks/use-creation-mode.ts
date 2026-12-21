"use client";

import { useCallback, useEffect, useState } from "react";

import {
    isComposerComponentEnabled,
    resolveEffectiveCreationMode,
} from "@/features/generation/lib/creation-composer-config";
import { readCreationMode, writeCreationMode, type CreationMode, type CreationModeTarget } from "@/features/generation/lib/creation-mode-preference";
import { useCreationComposerModuleConfig } from "@/features/generation/stores/use-creation-composer-config-store";
import type { CreationComposerModuleKey } from "@/services/api/creation-composer-config";

/**
 * 管理创作页的 Agent / Chat 模式选择。
 * <p>
 * 初始值固定为 agent，保证服务端首帧与客户端水合一致；挂载后再读取本地存储恢复上次选择。
 * 当平台管理员隐藏了该模块的模式切换按钮时，忽略本地选择并强制返回默认锁定模式。
 *
 * @param target 图片页或视频页
 * @param composerModule 对话框配置所属模块（默认与 target 一致）
 * @return 当前生效模式与切换方法
 */
export function useCreationMode(target: CreationModeTarget, composerModule: CreationComposerModuleKey = target) {
    const [storedMode, setStoredMode] = useState<CreationMode>("agent");
    const moduleConfig = useCreationComposerModuleConfig(composerModule);

    useEffect(() => {
        setStoredMode(readCreationMode(target));
    }, [target]);

    const modeEnabled = isComposerComponentEnabled(moduleConfig, "mode");
    const mode = resolveEffectiveCreationMode(storedMode, moduleConfig);

    const changeMode = useCallback(
        (next: CreationMode) => {
            if (!modeEnabled) return;
            setStoredMode(next);
            writeCreationMode(target, next);
        },
        [modeEnabled, target],
    );

    return { mode, changeMode, modeEnabled };
}
