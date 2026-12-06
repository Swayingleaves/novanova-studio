package com.novanovastudio.service;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.common.ErrorCode;
import com.novanovastudio.common.SystemMessage;
import com.novanovastudio.dto.SkillDtos;
import com.novanovastudio.entity.SkillRecords;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 技能装配服务：校验用户权限、入口适配性及叠加规则（主流程最多 1 个，规则可多选叠加），并按顺序拼装系统提示词。
 */
@Service
@RequiredArgsConstructor
public class SkillPromptAssembler {

    /** 单次对话允许叠加的规则技能数量上限。 */
    private static final int MAX_RULE_SKILLS = 10;

    /** 技能服务。 */
    private final SkillService skillService;

    /**
     * 解析请求显式传入的技能ID列表；当 skillIds 与 legacySkillId 都未传入时返回 null（调用方可回退会话已有技能）。
     *
     * @param skillIds 请求体中的技能ID列表
     * @param legacySkillId 旧版单技能ID字段
     * @return 解析并去重后的数字ID列表；未传任何技能控制字段时返回 null
     */
    public List<Long> parseRequestedSkillIds(List<String> skillIds, String legacySkillId) {
        if (skillIds == null && !StringUtils.hasText(legacySkillId)) {
            return null;
        }
        Set<Long> ordered = new LinkedHashSet<>();
        if (skillIds != null) {
            for (String raw : skillIds) {
                addParsedId(ordered, raw);
            }
        }
        if (StringUtils.hasText(legacySkillId)) {
            addParsedId(ordered, legacySkillId);
        }
        return List.copyOf(ordered);
    }

    /**
     * 规范化数值型技能ID列表，保持顺序并去重。
     *
     * @param skillIds 原始数字ID列表，null 表示未传
     * @return 去重后的ID列表；传入 null 时返回 null
     */
    public List<Long> normalizeNumericIds(List<Long> skillIds) {
        if (skillIds == null) {
            return null;
        }
        Set<Long> ordered = new LinkedHashSet<>();
        for (Long id : skillIds) {
            if (id == null || id <= 0) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidSkillID"));
            }
            ordered.add(id);
        }
        return List.copyOf(ordered);
    }

    /**
     * 决定本轮对话实际生效的技能ID列表。
     *
     * @param explicitSkillIds 请求显式传入的列表（null 表示沿用会话）
     * @param sessionSkillIds 会话已持久化的技能ID列表
     * @return 生效的技能ID列表
     */
    public List<Long> resolveEffectiveSkillIds(List<Long> explicitSkillIds, List<Long> sessionSkillIds) {
        if (explicitSkillIds != null) {
            return explicitSkillIds;
        }
        return sessionSkillIds == null ? List.of() : sessionSkillIds;
    }

    /**
     * 校验、加载并组装指定入口的技能组合。
     *
     * @param userId 当前用户ID
     * @param entry 入口来源（imagePage | videoPage | canvas | comicDrama | script）
     * @param skillIds 按选择顺序排列的技能ID列表
     * @param includeWorkflowIdInstruction 是否为主 Agent 追加 workflowId 结构化约束
     * @return 装配结果
     */
    public Mono<ResolvedSkills> resolve(Long userId, String entry, List<Long> skillIds, boolean includeWorkflowIdInstruction) {
        if (skillIds == null || skillIds.isEmpty()) {
            return Mono.just(ResolvedSkills.empty());
        }
        return Flux.fromIterable(skillIds)
                .concatMap(id -> skillService.findUsableSkill(id, userId))
                .collectList()
                .map(skills -> assemble(entry, skills, includeWorkflowIdInstruction));
    }

    /**
     * 安全加载用于界面恢复的启用技能选项（忽略已删除、停用或不再适配的技能）。
     *
     * @param userId 当前用户ID
     * @param skillIds 会话持久化的技能ID列表
     * @return 仍可用的技能选项列表
     */
    public Mono<List<SkillDtos.SkillOption>> loadSessionSkillOptions(Long userId, List<Long> skillIds) {
        if (skillIds == null || skillIds.isEmpty()) {
            return Mono.just(List.of());
        }
        return Flux.fromIterable(skillIds)
                .concatMap(id -> skillService.findUsableSkill(id, userId)
                        .flatMap(skillService::toOption)
                        .onErrorResume(ignored -> Mono.empty()))
                .collectList();
    }

    /** 校验叠加约束与入口适配，并拼装提示词。 */
    private ResolvedSkills assemble(String entry, List<SkillRecords.SkillRecord> skills, boolean includeWorkflowIdInstruction) {
        SkillRecords.SkillRecord workflowSkill = null;
        List<SkillRecords.SkillRecord> ruleSkills = new ArrayList<>();
        for (SkillRecords.SkillRecord skill : skills) {
            if (!supportsEntry(entry, skill.getTargetType())) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.skillTypeDoesNotMatchAgentEntry"));
            }
            if (SkillRecords.MODE_RULE.equals(skill.getSkillMode())) {
                if (ruleSkills.size() >= MAX_RULE_SKILLS) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, "单次对话最多叠加 10 个规则技能");
                }
                ruleSkills.add(skill);
            } else {
                if (workflowSkill != null) {
                    throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.multipleWorkflowSkillsNotAllowed"));
                }
                workflowSkill = skill;
            }
        }
        String combined = buildCombinedPrompt(entry, workflowSkill, ruleSkills, includeWorkflowIdInstruction);
        return new ResolvedSkills(workflowSkill, List.copyOf(ruleSkills), List.copyOf(skills), combined);
    }

    /** 校验技能适用范围是否支持当前 Agent 入口。 */
    public static boolean supportsEntry(String entry, String targetType) {
        if (!StringUtils.hasText(targetType)) {
            return false;
        }
        return switch (entry == null ? "" : entry) {
            case "canvas" -> true;
            case "imagePage" -> SkillRecords.TYPE_IMAGE.equals(targetType) || SkillRecords.TYPE_GENERAL.equals(targetType);
            case "videoPage" -> SkillRecords.TYPE_VIDEO.equals(targetType) || SkillRecords.TYPE_GENERAL.equals(targetType);
            case "comicDrama", "script" -> SkillRecords.TYPE_GENERAL.equals(targetType);
            default -> false;
        };
    }

    /** 按「主流程技能 -> 多条规则技能」顺序拼接系统提示词。 */
    private String buildCombinedPrompt(String entry, SkillRecords.SkillRecord workflowSkill,
                                       List<SkillRecords.SkillRecord> ruleSkills, boolean includeWorkflowIdInstruction) {
        StringBuilder builder = new StringBuilder();
        boolean labeledWorkflow = "comicDrama".equals(entry) || "script".equals(entry);
        if (workflowSkill != null) {
            String basePrompt = workflowSkill.getSystemPrompt() == null ? "" : workflowSkill.getSystemPrompt().trim();
            if (labeledWorkflow) {
                builder.append("【当前主流程技能：").append(workflowSkill.getName()).append("】\n");
            }
            builder.append(basePrompt);
            if (includeWorkflowIdInstruction && StringUtils.hasText(workflowSkill.getWorkflowId())) {
                builder.append("\n\n工作流标识：CreationPlan 的 workflowId 必须填写为「")
                        .append(workflowSkill.getWorkflowId())
                        .append("」，与技能声明完全一致，不得留空或改写。workflowType 必须留空，由服务端根据 workflowId 确认工作流。");
            }
        }
        for (SkillRecords.SkillRecord rule : ruleSkills) {
            String rulePrompt = rule.getSystemPrompt() == null ? "" : rule.getSystemPrompt().trim();
            if (rulePrompt.isEmpty()) {
                continue;
            }
            if (!builder.isEmpty()) {
                builder.append("\n\n");
            }
            builder.append("【附加规则技能：").append(rule.getName()).append("】\n").append(rulePrompt);
        }
        return builder.toString();
    }

    private void addParsedId(Set<Long> target, String raw) {
        if (!StringUtils.hasText(raw)) {
            return;
        }
        try {
            long parsed = Long.parseLong(raw.trim());
            if (parsed <= 0) {
                throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidSkillID"));
            }
            target.add(parsed);
        } catch (NumberFormatException exception) {
            throw new BusinessException(ErrorCode.PARAM_INVALID, SystemMessage.of("business.invalidSkillID"));
        }
    }

    /**
     * 已解析的技能组合。
     *
     * @param workflowSkill 主流程技能（最多 1 个，可为空）
     * @param ruleSkills 按选择顺序排列的规则技能列表
     * @param orderedSkills 全部技能原始选择顺序列表
     * @param combinedSystemPrompt 拼接后的附加系统提示词
     */
    public record ResolvedSkills(
            SkillRecords.SkillRecord workflowSkill,
            List<SkillRecords.SkillRecord> ruleSkills,
            List<SkillRecords.SkillRecord> orderedSkills,
            String combinedSystemPrompt) {

        /** 空技能组合。 */
        public static ResolvedSkills empty() {
            return new ResolvedSkills(null, List.of(), List.of(), "");
        }

        /** 是否包含至少一个技能。 */
        public boolean isEmpty() {
            return orderedSkills == null || orderedSkills.isEmpty();
        }

        /** 用于日志和模型输入上下文的简明技能摘要列表。 */
        public List<Map<String, Object>> toSummaryList() {
            if (orderedSkills == null || orderedSkills.isEmpty()) {
                return List.of();
            }
            return orderedSkills.stream().map(skill -> {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("id", skill.getId());
                item.put("name", skill.getName());
                item.put("targetType", skill.getTargetType());
                item.put("skillMode", SkillRecords.MODE_RULE.equals(skill.getSkillMode()) ? SkillRecords.MODE_RULE : SkillRecords.MODE_WORKFLOW);
                return item;
            }).collect(Collectors.toList());
        }
    }
}
