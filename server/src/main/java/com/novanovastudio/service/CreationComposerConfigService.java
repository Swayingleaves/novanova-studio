package com.novanovastudio.service;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.dto.CreationComposerConfigDtos;
import com.novanovastudio.entity.PlatformCreationComposerConfigRecords;
import com.novanovastudio.repository.CreationComposerConfigRepository;
import com.novanovastudio.security.CurrentUser;
import com.novanovastudio.security.CurrentUserProvider;
import com.novanovastudio.security.TeamScope;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/**
 * 平台全局 AI 对话框组件配置业务服务。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 19:58:00
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CreationComposerConfigService {

    /** 支持配置的 AI 对话框模块清单（固定顺序）。 */
    public static final List<String> DEFAULT_MODULE_KEYS = List.of("image", "video", "homepage");

    /** 左侧工具栏支持显隐与排序的组件清单（默认顺序）。 */
    public static final List<String> LEFT_TOOLBAR_COMPONENT_KEYS = List.of(
            "style", "skill", "upload", "prompt-library", "assets"
    );

    /** 右侧控制区支持显隐的组件清单（保持固定位置）。 */
    public static final List<String> RIGHT_COMPONENT_KEYS = List.of(
            "mode", "optimize-prompt"
    );

    /** 全部可配置组件清单。 */
    public static final List<String> DEFAULT_COMPONENT_KEYS = List.of(
            "style", "skill", "upload", "prompt-library", "assets", "mode", "optimize-prompt"
    );

    /** 允许的模块标识集合。 */
    private static final Set<String> ALLOWED_MODULE_KEYS = Set.copyOf(DEFAULT_MODULE_KEYS);

    /** 允许的组件标识集合。 */
    private static final Set<String> ALLOWED_COMPONENT_KEYS = Set.copyOf(DEFAULT_COMPONENT_KEYS);

    /** 允许的默认对话模式集合。 */
    private static final Set<String> ALLOWED_CREATION_MODES = Set.of("agent", "chat");

    /** AI 对话框配置仓储。 */
    private final CreationComposerConfigRepository repository;

    /** 当前登录用户提供者。 */
    private final CurrentUserProvider currentUserProvider;

    /**
     * 读取全部模块的 AI 对话框配置，数据库中缺失的模块或组件按默认全开补齐。
     *
     * @return 按固定模块顺序排列的完整配置列表
     */
    public Mono<List<CreationComposerConfigDtos.CreationComposerModuleConfig>> listConfigs() {
        return repository.listAll()
                .collectList()
                .map(this::mergeWithDefaults);
    }

    /**
     * 平台管理员独立保存单个模块的 AI 对话框组件配置。
     *
     * @param request 单模块配置保存请求
     * @return 保存完成信号
     */
    public Mono<CreationComposerConfigDtos.CreationComposerModuleConfig> saveConfig(
            CreationComposerConfigDtos.SaveCreationComposerConfigRequest request) {
        return requirePlatformAdministrator().then(Mono.defer(() -> {
            ValidatedConfig validated = validateAndBuild(request);
            return repository.upsert(validated.record())
                    .doOnSuccess(ignored -> log.info(
                            "保存平台 AI 对话框配置成功: moduleKey={}, defaultCreationMode={}, itemCount={}",
                            validated.config().moduleKey(),
                            validated.config().defaultCreationMode(),
                            validated.config().items().size()))
                    .thenReturn(validated.config());
        }));
    }

    /**
     * 合并数据库记录与默认配置，确保前端始终拿到 3 个模块和全部 7 个组件的完整列表。
     *
     * @param records 数据库查询出的配置记录
     * @return 合并后的完整模块配置列表
     */
    private List<CreationComposerConfigDtos.CreationComposerModuleConfig> mergeWithDefaults(
            List<PlatformCreationComposerConfigRecords.CreationComposerConfigRecord> records) {
        Map<String, PlatformCreationComposerConfigRecords.CreationComposerConfigRecord> byModule = new HashMap<>();
        for (PlatformCreationComposerConfigRecords.CreationComposerConfigRecord record : records) {
            if (record != null && ALLOWED_MODULE_KEYS.contains(normalize(record.getModuleKey()))) {
                byModule.put(normalize(record.getModuleKey()), record);
            }
        }
        List<CreationComposerConfigDtos.CreationComposerModuleConfig> result = new ArrayList<>(DEFAULT_MODULE_KEYS.size());
        for (String moduleKey : DEFAULT_MODULE_KEYS) {
            PlatformCreationComposerConfigRecords.CreationComposerConfigRecord record = byModule.get(moduleKey);
            if (record == null) {
                result.add(defaultModuleConfig(moduleKey));
                continue;
            }
            String mode = normalizeMode(record.getDefaultCreationMode());
            List<CreationComposerConfigDtos.CreationComposerItemConfig> mergedItems = mergeItems(record.getItemsJson());
            result.add(new CreationComposerConfigDtos.CreationComposerModuleConfig(moduleKey, mode, mergedItems));
        }
        return result;
    }

    /**
     * 解析并补齐单个模块的组件 JSON 数组，维持左侧工具栏顺序与右侧固定顺序。
     *
     * @param itemsJson 数据库保存的 JSON 字符串
     * @return 规范化后的 7 项组件配置列表
     */
    private List<CreationComposerConfigDtos.CreationComposerItemConfig> mergeItems(String itemsJson) {
        List<CreationComposerConfigDtos.CreationComposerItemConfig> parsed = List.of();
        if (itemsJson != null && !itemsJson.isBlank()) {
            try {
                List<CreationComposerConfigDtos.CreationComposerItemConfig> list =
                        JSON.parseArray(itemsJson, CreationComposerConfigDtos.CreationComposerItemConfig.class);
                if (list != null) {
                    parsed = list;
                }
            } catch (Exception ex) {
                log.warn("解析 AI 对话框组件配置 JSON 失败，回退默认值: error={}", ex.getMessage());
            }
        }

        List<CreationComposerConfigDtos.CreationComposerItemConfig> leftOrdered = new ArrayList<>();
        Map<String, Boolean> rightEnabled = new HashMap<>();
        Set<String> seenLeft = new HashSet<>();
        for (CreationComposerConfigDtos.CreationComposerItemConfig item : parsed) {
            if (item == null) {
                continue;
            }
            String key = normalize(item.componentKey());
            if (LEFT_TOOLBAR_COMPONENT_KEYS.contains(key)) {
                if (seenLeft.add(key)) {
                    leftOrdered.add(new CreationComposerConfigDtos.CreationComposerItemConfig(
                            key, item.enabled(), leftOrdered.size()));
                }
            } else if (RIGHT_COMPONENT_KEYS.contains(key)) {
                rightEnabled.putIfAbsent(key, item.enabled());
            }
        }
        // 未落库的左侧组件按默认顺序以显示状态补齐
        for (String key : LEFT_TOOLBAR_COMPONENT_KEYS) {
            if (seenLeft.add(key)) {
                leftOrdered.add(new CreationComposerConfigDtos.CreationComposerItemConfig(
                        key, true, leftOrdered.size()));
            }
        }

        List<CreationComposerConfigDtos.CreationComposerItemConfig> merged = new ArrayList<>(DEFAULT_COMPONENT_KEYS.size());
        merged.addAll(leftOrdered);
        for (String key : RIGHT_COMPONENT_KEYS) {
            merged.add(new CreationComposerConfigDtos.CreationComposerItemConfig(
                    key, rightEnabled.getOrDefault(key, true), merged.size()));
        }
        return merged;
    }

    /**
     * 构造指定模块的默认全开配置。
     *
     * @param moduleKey 模块标识
     * @return 默认配置
     */
    private CreationComposerConfigDtos.CreationComposerModuleConfig defaultModuleConfig(String moduleKey) {
        List<CreationComposerConfigDtos.CreationComposerItemConfig> items = new ArrayList<>(DEFAULT_COMPONENT_KEYS.size());
        for (int index = 0; index < DEFAULT_COMPONENT_KEYS.size(); index++) {
            items.add(new CreationComposerConfigDtos.CreationComposerItemConfig(
                    DEFAULT_COMPONENT_KEYS.get(index), true, index));
        }
        return new CreationComposerConfigDtos.CreationComposerModuleConfig(moduleKey, "agent", items);
    }

    /**
     * 校验保存请求并转换为数据库记录与返回 DTO。
     *
     * @param request 保存请求
     * @return 已校验的持久化记录与返回 DTO
     * @throws BusinessException 参数缺失、模块或组件标识非法、存在重复或遗漏项时抛出
     */
    private ValidatedConfig validateAndBuild(CreationComposerConfigDtos.SaveCreationComposerConfigRequest request) {
        if (request == null || request.items() == null) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "AI 对话框配置参数不能为空");
        }
        String moduleKey = normalize(request.moduleKey());
        if (!ALLOWED_MODULE_KEYS.contains(moduleKey)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "AI 对话框模块标识无效");
        }
        String defaultMode = normalize(request.defaultCreationMode());
        if (defaultMode.isEmpty()) {
            defaultMode = "agent";
        }
        if (!ALLOWED_CREATION_MODES.contains(defaultMode)) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "默认对话模式无效，仅支持 agent 或 chat");
        }

        List<CreationComposerConfigDtos.CreationComposerItemConfig> leftItems = new ArrayList<>();
        Map<String, Boolean> rightEnabled = new HashMap<>();
        Set<String> seenKeys = new HashSet<>();
        for (CreationComposerConfigDtos.CreationComposerItemInput input : request.items()) {
            if (input == null || input.enabled() == null) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "组件显隐配置项无效");
            }
            String key = normalize(input.componentKey());
            if (!ALLOWED_COMPONENT_KEYS.contains(key)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "存在不支持的组件标识: " + key);
            }
            if (!seenKeys.add(key)) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, "组件配置项存在重复: " + key);
            }
            if (LEFT_TOOLBAR_COMPONENT_KEYS.contains(key)) {
                leftItems.add(new CreationComposerConfigDtos.CreationComposerItemConfig(
                        key, input.enabled(), leftItems.size()));
            } else {
                rightEnabled.put(key, input.enabled());
            }
        }
        if (seenKeys.size() != DEFAULT_COMPONENT_KEYS.size()) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, "请提交全部可配置组件项");
        }

        List<CreationComposerConfigDtos.CreationComposerItemConfig> normalizedItems =
                new ArrayList<>(DEFAULT_COMPONENT_KEYS.size());
        normalizedItems.addAll(leftItems);
        for (String key : RIGHT_COMPONENT_KEYS) {
            normalizedItems.add(new CreationComposerConfigDtos.CreationComposerItemConfig(
                    key, rightEnabled.getOrDefault(key, true), normalizedItems.size()));
        }

        PlatformCreationComposerConfigRecords.CreationComposerConfigRecord record =
                new PlatformCreationComposerConfigRecords.CreationComposerConfigRecord();
        record.setModuleKey(moduleKey);
        record.setDefaultCreationMode(defaultMode);
        record.setItemsJson(JSON.toJSONString(normalizedItems));

        CreationComposerConfigDtos.CreationComposerModuleConfig dto =
                new CreationComposerConfigDtos.CreationComposerModuleConfig(moduleKey, defaultMode, normalizedItems);
        return new ValidatedConfig(record, dto);
    }

    /**
     * 限定仅平台空间的全局管理员可修改 AI 对话框配置。
     *
     * @return 当前平台管理员
     */
    private Mono<CurrentUser> requirePlatformAdministrator() {
        return currentUserProvider.currentUser().flatMap(user -> TeamScope.current()
                .filter(scope -> scope.teamId() == 0 && "admin".equals(user.role()))
                .switchIfEmpty(Mono.error(new BusinessException(ErrorCode.PERMISSION_DENIED,
                        "仅平台管理员可修改 AI 对话框配置")))
                .thenReturn(user));
    }

    /**
     * 规范化字符串参数，去除首尾空白并将 null 转为空串。
     *
     * @param value 原始字符串
     * @return 规范化后的字符串
     */
    private String normalize(String value) {
        return value == null ? "" : value.trim();
    }

    /**
     * 规范化默认对话模式，异常值回退到 agent。
     *
     * @param value 原始模式字符串
     * @return agent 或 chat
     */
    private String normalizeMode(String value) {
        return "chat".equals(normalize(value)) ? "chat" : "agent";
    }

    /** 校验完成后的持久化记录与返回数据组合。 */
    private record ValidatedConfig(
            PlatformCreationComposerConfigRecords.CreationComposerConfigRecord record,
            CreationComposerConfigDtos.CreationComposerModuleConfig config) {
    }
}
