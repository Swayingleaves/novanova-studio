package com.novanovastudio.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.novanovastudio.common.BusinessException;
import com.novanovastudio.entity.SkillRecords;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;

/**
 * 技能装配服务单元测试：验证主流程互斥、多规则叠加顺序及入口兼容性。
 */
class SkillPromptAssemblerTest {

    private SkillService skillService;
    private SkillPromptAssembler assembler;

    @BeforeEach
    void setUp() {
        skillService = mock(SkillService.class);
        assembler = new SkillPromptAssembler(skillService);
    }

    @Test
    void stacksOneWorkflowAndMultipleRulesInSelectionOrder() {
        when(skillService.findUsableSkill(1L, 10L)).thenReturn(Mono.just(skill(1L, "主流程", "image", "workflow", "执行主流程步骤", "img-flow")));
        when(skillService.findUsableSkill(2L, 10L)).thenReturn(Mono.just(skill(2L, "色彩规范", "general", "rule", "高对比胶片色调", null)));
        when(skillService.findUsableSkill(3L, 10L)).thenReturn(Mono.just(skill(3L, "构图约束", "image", "rule", "主体居中留白", null)));

        SkillPromptAssembler.ResolvedSkills resolved = assembler.resolve(10L, "imagePage", List.of(1L, 2L, 3L), true).block();

        assertThat(resolved).isNotNull();
        assertThat(resolved.workflowSkill().getId()).isEqualTo(1L);
        assertThat(resolved.ruleSkills()).extracting(SkillRecords.SkillRecord::getId).containsExactly(2L, 3L);
        assertThat(resolved.combinedSystemPrompt()).contains("执行主流程步骤");
        assertThat(resolved.combinedSystemPrompt()).contains("workflowId 必须填写为「img-flow」");
        assertThat(resolved.combinedSystemPrompt().indexOf("色彩规范"))
                .isLessThan(resolved.combinedSystemPrompt().indexOf("构图约束"));
    }

    @Test
    void rejectsMultipleWorkflowSkills() {
        when(skillService.findUsableSkill(1L, 10L)).thenReturn(Mono.just(skill(1L, "流程A", "general", "workflow", "A", null)));
        when(skillService.findUsableSkill(2L, 10L)).thenReturn(Mono.just(skill(2L, "流程B", "canvas", "workflow", "B", null)));

        assertThatThrownBy(() -> assembler.resolve(10L, "canvas", List.of(1L, 2L), false).block())
                .isInstanceOf(BusinessException.class);
    }

    @Test
    void enforcesEntryTypeCompatibility() {
        when(skillService.findUsableSkill(5L, 10L)).thenReturn(Mono.just(skill(5L, "图片技能", "image", "rule", "仅图片", null)));
        when(skillService.findUsableSkill(6L, 10L)).thenReturn(Mono.just(skill(6L, "通用编剧规则", "general", "rule", "悬疑节奏", null)));

        assertThatThrownBy(() -> assembler.resolve(10L, "script", List.of(5L), false).block())
                .isInstanceOf(BusinessException.class);

        SkillPromptAssembler.ResolvedSkills scriptResolved = assembler.resolve(10L, "script", List.of(6L), false).block();
        assertThat(scriptResolved).isNotNull();
        assertThat(scriptResolved.ruleSkills()).hasSize(1);
    }

    @Test
    void resolvesExplicitClearVersusSessionFallback() {
        List<Long> explicitEmpty = assembler.parseRequestedSkillIds(List.of(), null);
        assertThat(explicitEmpty).isEmpty();
        assertThat(assembler.resolveEffectiveSkillIds(explicitEmpty, List.of(9L))).isEmpty();

        List<Long> omitted = assembler.parseRequestedSkillIds(null, null);
        assertThat(omitted).isNull();
        assertThat(assembler.resolveEffectiveSkillIds(omitted, List.of(9L, 10L))).containsExactly(9L, 10L);

        List<Long> combined = assembler.parseRequestedSkillIds(List.of("2", "3"), "1");
        assertThat(combined).containsExactly(2L, 3L, 1L);
    }

    private SkillRecords.SkillRecord skill(Long id, String name, String targetType, String skillMode, String prompt, String workflowId) {
        SkillRecords.SkillRecord record = new SkillRecords.SkillRecord();
        record.setId(id);
        record.setName(name);
        record.setTargetType(targetType);
        record.setSkillMode(skillMode);
        record.setSystemPrompt(prompt);
        record.setWorkflowId(workflowId);
        return record;
    }
}
