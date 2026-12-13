package com.novanovastudio.agent;

import com.novanovastudio.agent.dto.AgentChoice;
import com.novanovastudio.agent.dto.CreationPlan;
import java.util.List;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;

/** 用户动作标识收敛测试。 */
class SkillPromptActionsTest {

    @Test
    void shouldTurnModelConfigTokenInQuestionIntoChoice() {
        CreationPlan plan = plan("请先 @ask_user_model_config ，再继续。", List.of());

        CreationPlan result = SkillPromptActions.normalize(plan);

        Assertions.assertEquals("请先 ，再继续。", result.clarificationQuestion());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_MODEL_CONFIG, result.choices().getFirst().action());
        Assertions.assertEquals("设置模型", result.choices().getFirst().label());
    }

    @Test
    void shouldRewriteConfirmChoiceAndHideToken() {
        CreationPlan plan = plan("是否继续？", List.of(new AgentChoice("@ask_user_confirm", "@ask_user_confirm", false, null)));

        CreationPlan result = SkillPromptActions.normalize(plan);

        Assertions.assertEquals("是否继续？", result.clarificationQuestion());
        Assertions.assertEquals("确认", result.choices().getFirst().label());
        Assertions.assertEquals("确认", result.choices().getFirst().value());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_CONFIRM, result.choices().getFirst().action());
    }

    @Test
    void shouldTurnPlainReplyTokenIntoChoice() {
        SkillPromptActions.NormalizedReply reply = SkillPromptActions.normalizeReply("请先 @ask_user_confirm 后再继续。");

        Assertions.assertEquals("请先 后再继续。", reply.text());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_CONFIRM, reply.choices().getFirst().action());
        Assertions.assertEquals("确认", reply.choices().getFirst().value());
    }

    @Test
    void shouldTurnUploadTokensIntoChoices() {
        CreationPlan plan = plan("请 @ask_user_upload_image ，或 @ask_user_upload_video 。", List.of());

        CreationPlan result = SkillPromptActions.normalize(plan);

        Assertions.assertEquals("请 ，或 。", result.clarificationQuestion());
        Assertions.assertEquals("上传图片", result.choices().get(0).label());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_UPLOAD_IMAGE, result.choices().get(0).action());
        Assertions.assertEquals("上传视频", result.choices().get(1).label());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_UPLOAD_VIDEO, result.choices().get(1).action());
    }

    @Test
    void shouldKeepPlanWithoutSkillTokens() {
        CreationPlan plan = plan("选择风格", List.of(new AgentChoice("极简", "极简", false, null)));

        Assertions.assertSame(plan, SkillPromptActions.normalize(plan));
    }

    @Test
    void shouldNormalizePresentChoicesWithMixedUploadAndPromptConfirmButtons() {
        String fullPrompt = "角色设定参考图，同一角色的四视角组合展示，超宽幅横向排版，所有视角为同一个人。";
        SkillPromptActions.NormalizedReply uploadStep = SkillPromptActions.normalizeChoices(
                "请问这次是否使用参考图？",
                List.of(
                        new AgentChoice("上传图片", "@ask_user_upload_image", false, "upload_image"),
                        new AgentChoice("没有参考图，从零定制", "没有参考图，从零定制", false, null)));

        Assertions.assertEquals("请问这次是否使用参考图？", uploadStep.text());
        Assertions.assertEquals(2, uploadStep.choices().size());
        Assertions.assertEquals("上传图片", uploadStep.choices().get(0).label());
        Assertions.assertEquals(SkillPromptActions.ASK_USER_UPLOAD_IMAGE, uploadStep.choices().get(0).action());
        Assertions.assertEquals("没有参考图，从零定制", uploadStep.choices().get(1).label());
        Assertions.assertEquals("没有参考图，从零定制", uploadStep.choices().get(1).value());
        Assertions.assertNull(uploadStep.choices().get(1).action());

        SkillPromptActions.NormalizedReply confirmStep = SkillPromptActions.normalizeChoices(
                fullPrompt,
                List.of(new AgentChoice("确认生成", fullPrompt, false, null)));
        Assertions.assertEquals(1, confirmStep.choices().size());
        Assertions.assertEquals("确认生成", confirmStep.choices().getFirst().label());
        Assertions.assertEquals(fullPrompt, confirmStep.choices().getFirst().value());
        Assertions.assertNull(confirmStep.choices().getFirst().action());
    }

    private CreationPlan plan(String question, List<AgentChoice> choices) {
        return new CreationPlan("plan", "技能", "videoPage", "摘要", question, false, null, List.of(), choices);
    }
}