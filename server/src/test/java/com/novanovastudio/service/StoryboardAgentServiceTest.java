package com.novanovastudio.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.clearInvocations;

import com.alibaba.fastjson2.JSON;
import com.novanovastudio.agent.AgentScopeAgentFactory;
import com.novanovastudio.agent.AgentScopeModelFactory;
import com.novanovastudio.common.BusinessException;
import com.novanovastudio.dto.StoryboardDtos;
import com.novanovastudio.config.NovanovaProperties;
import com.novanovastudio.security.CurrentUserProvider;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.List;
import java.util.function.Function;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * 分镜脚本Agent结构化结果与计费失败处理测试。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-08-08 00:00
 */
class StoryboardAgentServiceTest {

    /** 测试使用的整体视觉风格。 */
    private static final String VISUAL_STYLE = "国风手绘厚涂，电影级质感";

    /** 积分服务。 */
    private CreditService creditService;

    /** 系统提示词模板服务。 */
    private SystemPromptTemplateService promptTemplateService;

    /** 待测试分镜服务。 */
    private StoryboardAgentService storyboardAgentService;

    /**
     * 初始化测试依赖。
     */
    @BeforeEach
    void setUp() {
        creditService = mock(CreditService.class);
        promptTemplateService = mock(SystemPromptTemplateService.class);
        storyboardAgentService = new StoryboardAgentService(
                mock(CurrentUserProvider.class), mock(AgentScopeModelFactory.class), mock(AgentScopeAgentFactory.class),
                new NovanovaProperties(), creditService, promptTemplateService, mock(AiTaskService.class));
    }

    /**
     * 合成结果应按输入镜头顺序回写，且保留稳定镜头标识。
     */
    @Test
    void shouldOrderChinesePromptMappingsByInputShotIdentifier() {
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1), shot("shot-2", 2));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-2", formattedPrompt("雨夜街道，角色快步穿过霓虹倒影")),
                new StoryboardDtos.StoryboardPrompt("shot-1", formattedPrompt("清晨公园，角色站在树下，柔和逆光"))));

        List<StoryboardDtos.StoryboardPrompt> prompts = invokePromptValidation(shots, result);

        Assertions.assertEquals(List.of("shot-1", "shot-2"), prompts.stream().map(StoryboardDtos.StoryboardPrompt::shotId).toList());
        Assertions.assertTrue(prompts.getFirst().finalPrompt().contains("清晨公园"));
    }

    /**
     * 最终提示词以英文为主时应被拒绝，避免中文工作流返回英文提示词。
     */
    @Test
    void shouldRejectPredominantlyLatinPrompt() {
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", """
                        【视觉风格与约束】
                        %s。Dark wet cobblestones, cold blue neon reflections, no subtitles, no watermark, no background music.

                        【分镜时间轴（5秒）】
                        0-5秒（远景缓推）：A warrior walks slowly through a rain-soaked street under cinematic lighting.

                        【声音设计】
                        Rainfall and distant thunder with subtle footsteps.
                        """.formatted(VISUAL_STYLE).trim())));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(shots, result));

        Assertions.assertEquals("分镜Agent返回的最终提示词必须以中文为主", exception.getMessage());
    }

    /**
     * 用户指定视觉风格中的技术标识应原样保留，不能被中文校验误判。
     */
    @Test
    void shouldAllowTechnicalLatinCharactersInVisualStyle() {
        String visualStyle = "国风动漫3D";
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", formattedPrompt("雨夜街道中的角色缓慢前行", visualStyle))));

        List<StoryboardDtos.StoryboardPrompt> prompts = invokePromptValidation(shots, visualStyle, result);

        Assertions.assertTrue(prompts.getFirst().finalPrompt().contains("【视觉风格与约束】\n国风动漫3D"));
    }

    /**
     * 多行视觉风格中的空行不应破坏固定提示词段落校验。
     */
    @Test
    void shouldAllowMultilineVisualStyleWithBlankLines() {
        String visualStyle = "暖琥珀色电影风格。\n\n主色调：低饱和暖棕色。\n\n光线：柔和自然光。";
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", formattedPrompt("旧书店中的来客", visualStyle))));

        List<StoryboardDtos.StoryboardPrompt> prompts = invokePromptValidation(shots, visualStyle, result);

        Assertions.assertTrue(prompts.getFirst().finalPrompt().contains("【视觉风格与约束】\n" + visualStyle));
    }

    /**
     * 用户指定较长的纯英文视觉风格时，只要提示词正文以中文为主，就应允许通过校验。
     */
    @Test
    void shouldAllowLongEnglishVisualStyleWhenBodyIsChinese() {
        String visualStyle = """
                **Visual Style: Dramatic Japanese Manga-Inspired Anime**

                High-end Japanese anime visual aesthetic inspired by dramatic manga illustration, extravagant character design, theatrical action direction, and avant-garde fashion illustration.
                """.trim();
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", formattedPrompt("雨夜街道中的角色缓慢前行", visualStyle))));

        List<StoryboardDtos.StoryboardPrompt> prompts = invokePromptValidation(shots, visualStyle, result);

        Assertions.assertTrue(prompts.getFirst().finalPrompt().contains(visualStyle));
    }

    /**
     * 即使原样保留了英文视觉风格，提示词正文以英文为主时仍应被拒绝。
     */
    @Test
    void shouldStillRejectEnglishBodyWhenVisualStyleIsEnglish() {
        String visualStyle = "Dramatic Japanese Manga-Inspired Anime";
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", """
                        【视觉风格与约束】
                        %s. Dark wet cobblestones, cold blue neon reflections, no subtitles, no watermark, no background music.

                        【分镜时间轴（5秒）】
                        0-5秒（远景缓推）：A warrior walks slowly through a rain-soaked street under cinematic lighting.

                        【声音设计】
                        Rainfall and distant thunder with subtle footsteps.
                        """.formatted(visualStyle).trim())));

        BusinessException exception = Assertions.assertThrows(
                BusinessException.class, () -> invokePromptValidation(shots, visualStyle, result));

        Assertions.assertEquals("分镜Agent返回的最终提示词必须以中文为主", exception.getMessage());
    }

    /**
     * 当模型遗漏或改写 visualStyle 时应确定性补全原样视觉风格（0 Token 自愈），
     * 缺失【视觉风格与约束】段落标题时仍应拒绝并给出明确诊断信息。
     */
    @Test
    void shouldRejectPromptWithoutRequiredVisualStyleSection() {
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1));
        StoryboardDtos.PromptCompositionResult missingHeader = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", "普通中文画面描述，没有段落标题。")));
        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(shots, missingHeader));
        Assertions.assertTrue(exception.getMessage().contains("【视觉风格与约束】"));

        StoryboardDtos.PromptCompositionResult alteredStyle = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", formattedPrompt("雨夜街道").replace(VISUAL_STYLE, "赛博霓虹风格"))));
        List<StoryboardDtos.StoryboardPrompt> healed = invokePromptValidation(shots, alteredStyle);
        Assertions.assertTrue(healed.getFirst().finalPrompt().contains(VISUAL_STYLE));
        Assertions.assertTrue(healed.getFirst().finalPrompt().contains("雨夜街道"));
    }

    /**
     * 合成结果缺失输入镜头或携带额外镜头标识时应拒绝回写。
     */
    @Test
    void shouldRejectMissingOrExtraPromptShotIdentifier() {
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-1", 1), shot("shot-2", 2));
        StoryboardDtos.PromptCompositionResult result = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("shot-1", formattedPrompt("清晨公园，角色站在树下")),
                new StoryboardDtos.StoryboardPrompt("extra-shot", formattedPrompt("雨夜街道，角色奔跑"))));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(shots, result));

        Assertions.assertEquals("分镜Agent返回了缺失、重复或额外的镜头标识", exception.getMessage());
    }

    /**
     * 分镜Agent返回非法景别或资产类别时应拒绝其结构化结果。
     */
    @Test
    void shouldRejectIllegalGeneratedShotSizeAndAssetKind() {
        StoryboardDtos.GeneratedStoryboardResult invalidShot = new StoryboardDtos.GeneratedStoryboardResult(List.of(
                new StoryboardDtos.GeneratedStoryboardShot(1, 5, "雨夜街道", "鸟瞰景", "霓虹光", "", "雨声", "推进", List.of())), List.of());
        StoryboardDtos.GeneratedStoryboardResult invalidAsset = new StoryboardDtos.GeneratedStoryboardResult(List.of(
                new StoryboardDtos.GeneratedStoryboardShot(1, 5, "雨夜街道", "远景", "霓虹光", "", "雨声", "推进", List.of())), List.of(
                new StoryboardDtos.GeneratedStoryboardAsset("vehicle", "car", "汽车", "黑色轿车")));

        BusinessException shotException = Assertions.assertThrows(BusinessException.class, () -> invokeGeneratedStoryboardValidation(invalidShot));
        BusinessException assetException = Assertions.assertThrows(BusinessException.class, () -> invokeGeneratedStoryboardValidation(invalidAsset));

        Assertions.assertEquals("分镜Agent返回的镜头景别不合法", shotException.getMessage());
        Assertions.assertEquals("分镜Agent返回了不支持的资产类别", assetException.getMessage());
    }

    /**
     * Agent返回的资产类别应去除首尾空白后再写入画布数据。
     */
    @Test
    void shouldTrimGeneratedStoryboardAssetKind() {
        StoryboardDtos.GeneratedStoryboardResult result = new StoryboardDtos.GeneratedStoryboardResult(List.of(
                new StoryboardDtos.GeneratedStoryboardShot(1, 5, "雨夜街道", "远景", "霓虹光", "", "雨声", "推进", List.of("detective"))), List.of(
                new StoryboardDtos.GeneratedStoryboardAsset(" character ", "detective", "侦探", "黑色风衣")));

        Object normalized = invokeGeneratedStoryboardValidation(result);

        Assertions.assertEquals("character", JSON.parseObject(JSON.toJSONString(normalized))
                .getJSONArray("assets").getJSONObject(0).getString("kind"));
    }

    /**
     * 当前资产标识重复时应在调用Agent前拒绝请求。
     */
    @Test
    void shouldRejectDuplicateStoryboardAssetIdentifiers() {
        StoryboardDtos.ComposePromptsRequest request = new StoryboardDtos.ComposePromptsRequest(
                "剧本文本", "生成追逐片段", VISUAL_STYLE, "channel::story-model", List.of(shot("shot-1", 1)), List.of(
                new StoryboardDtos.StoryboardAsset("asset-1", "character", "主角", "年轻侦探"),
                new StoryboardDtos.StoryboardAsset("asset-1", "prop", "手电筒", "金属手电筒")));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invoke("validateComposeRequest", new Class<?>[]{StoryboardDtos.ComposePromptsRequest.class}, request));

        Assertions.assertEquals("资产标识不能重复", exception.getMessage());
    }

    /**
     * Agent初始分镜的资产引用键应映射为画布资产标识。
     */
    @Test
    void shouldMapGeneratedAssetReferenceKeysToCanvasAssetIdentifiers() {
        StoryboardDtos.GeneratedStoryboardResult result = new StoryboardDtos.GeneratedStoryboardResult(List.of(
                new StoryboardDtos.GeneratedStoryboardShot(1, 5, "雨夜街道", "远景", "霓虹光", "", "雨声", "推进", List.of("detective", "street"))), List.of(
                new StoryboardDtos.GeneratedStoryboardAsset("character", "detective", "侦探", "黑色风衣"),
                new StoryboardDtos.GeneratedStoryboardAsset("scene", "street", "雨夜街道", "潮湿的霓虹街道")));

        var normalized = JSON.parseObject(JSON.toJSONString(invokeGeneratedStoryboardValidation(result)));
        List<String> assetIds = normalized.getJSONArray("assets").stream()
                .map(item -> ((com.alibaba.fastjson2.JSONObject) item).getString("id"))
                .toList();
        List<String> shotAssetIds = normalized.getJSONArray("shots").getJSONObject(0).getList("assetIds", String.class);

        Assertions.assertEquals(assetIds, shotAssetIds);
    }

    /**
     * Agent引用未声明的资产时应拒绝整次生成结果。
     */
    @Test
    void shouldRejectUnknownGeneratedAssetReferenceKey() {
        StoryboardDtos.GeneratedStoryboardResult result = new StoryboardDtos.GeneratedStoryboardResult(List.of(
                new StoryboardDtos.GeneratedStoryboardShot(1, 5, "雨夜街道", "远景", "霓虹光", "", "雨声", "推进", List.of("unknown"))), List.of());

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invokeGeneratedStoryboardValidation(result));

        Assertions.assertEquals("分镜Agent返回了不存在的镜头资产引用", exception.getMessage());
    }

    /**
     * Agent返回重复资产引用键时应拒绝整次生成结果。
     */
    @Test
    void shouldRejectDuplicateGeneratedAssetReferenceKeys() {
        StoryboardDtos.GeneratedStoryboardResult result = new StoryboardDtos.GeneratedStoryboardResult(List.of(
                new StoryboardDtos.GeneratedStoryboardShot(1, 5, "雨夜街道", "远景", "霓虹光", "", "雨声", "推进", List.of("detective"))), List.of(
                new StoryboardDtos.GeneratedStoryboardAsset("character", "detective", "侦探", "黑色风衣"),
                new StoryboardDtos.GeneratedStoryboardAsset("character", "detective", "搭档", "深色夹克")));

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invokeGeneratedStoryboardValidation(result));

        Assertions.assertEquals("分镜Agent返回了重复的资产引用键", exception.getMessage());
    }

    /**
     * 方案 A 格式违规场景（小数秒、时间断层、禁用旧字段、缺失声音设计等）应被严格拒绝，纯静默镜头允许省略声音设计。
     */
    @Test
    void shouldValidateSchemeATimelineAndConstraintsStrictly() {
        StoryboardDtos.StoryboardShot silentShot = new StoryboardDtos.StoryboardShot(
                "shot-silent", 1, 5, "空旷雪原", "远景", "冷白微光", "", "", "固定", "", List.of());
        String validSilent = """
                【视觉风格与约束】
                %s，冷白微光，真实雪粒质感；画面纯净无字幕、无文字、无水印，无背景音乐。

                【分镜时间轴（5秒）】
                0-5秒（远景固定）：雪原之上寒风掠过地面积雪，远处山脊冷雾微动。
                """.formatted(VISUAL_STYLE).trim();
        Assertions.assertDoesNotThrow(() -> invokePromptValidation(
                List.of(silentShot), new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-silent", validSilent)))));

        // 存在音效或对白但省略【声音设计】应被拒绝
        Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(
                List.of(shot("shot-1", 1)), new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-1", validSilent)))));

        // 小数秒应被拒绝
        String decimalTimeline = formattedPrompt("角色前行").replace("0-5秒", "0-2.5秒").replace("前行。", "前行。\n2.5-5秒（中景）：停步。");
        Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(
                List.of(shot("shot-1", 1)), new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-1", decimalTimeline)))));

        // 出现【参考资产】时自动确定性剥离（避免无谓重试扣费），“声音：无”占位仍必须拒绝
        String withForbiddenRef = formattedPrompt("角色前行") + "\n\n【参考资产】\n@图片1";
        List<StoryboardDtos.StoryboardPrompt> stripped = invokePromptValidation(
                List.of(shot("shot-1", 1)), new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-1", withForbiddenRef))));
        Assertions.assertFalse(stripped.getFirst().finalPrompt().contains("【参考资产】"));
        String withForbiddenEmptySound = formattedPrompt("角色前行").replace("雨声沙沙作响，无背景音乐。", "声音：无。");
        Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(
                List.of(shot("shot-1", 1)), new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-1", withForbiddenEmptySound)))));
    }

    /**
     * 合成Agent只应接收当前镜头关联的资产、声线描述与有序参考图片映射；
     * ≥10 秒长镜头自动规整为「多景别」并剥离笼统单一运镜词，同时保留多段调度走向。
     */
    @Test
    void shouldPassOnlyAssociatedAssetsToComposeAgent() {
        StoryboardDtos.StoryboardShot shortShot = new StoryboardDtos.StoryboardShot(
                "shot-1", 1, 5, "雨夜街道中的角色", "远景", "霓虹反光", "", "雨声", "推进", "", List.of("asset-1"));
        StoryboardDtos.StoryboardShot longShotExplicit = new StoryboardDtos.StoryboardShot(
                "shot-2", 2, 13, "修复舱苏醒过程", "中景", "冷青体积光", "……第几次了。", "嗡鸣", "固定镜头", "", List.of("asset-1"));
        StoryboardDtos.StoryboardShot longShotDetailed = new StoryboardDtos.StoryboardShot(
                "shot-3", 3, 15, "舱内苏醒与检查手背", "多景别", "冷青体积光", "", "嗡鸣",
                "全景缓推至中景 → 硬切手背特写", "", List.of("asset-1"));
        StoryboardDtos.StoryboardShot longShotMultiGeneric = new StoryboardDtos.StoryboardShot(
                "shot-4", 4, 15, "走廊巡视", "多景别", "冷青体积光", "", "脚步", "固定镜头", "", List.of("asset-1"));
        StoryboardDtos.ComposePromptsRequest request = new StoryboardDtos.ComposePromptsRequest(
                "剧本文本", "生成追逐片段", VISUAL_STYLE, "channel::story-model",
                List.of(shortShot, longShotExplicit, longShotDetailed, longShotMultiGeneric), List.of(
                new StoryboardDtos.StoryboardAsset("asset-1", "character", "主角", "年轻侦探", "年轻男性，低沉克制"),
                new StoryboardDtos.StoryboardAsset("asset-2", "prop", "手电筒", "金属手电筒")),
                List.of(new StoryboardDtos.PromptReferenceImage("@图片1", "character", "主角", "外观与服装参考")));

        var shots = JSON.parseArray(JSON.toJSONString(invoke("buildComposeAgentShots",
                new Class<?>[]{StoryboardDtos.ComposePromptsRequest.class, java.util.Map.class},
                request, java.util.Map.of())));
        var associatedAssets = shots.getJSONObject(0).getJSONArray("associatedAssets");

        Assertions.assertEquals(1, associatedAssets.size());
        Assertions.assertEquals("asset-1", associatedAssets.getJSONObject(0).getString("id"));
        Assertions.assertEquals("年轻男性，低沉克制", associatedAssets.getJSONObject(0).getString("voiceProfile"));
        Assertions.assertEquals("@图片1", request.referenceImages().getFirst().tag());

        // 短镜头保留原景别与运镜
        Assertions.assertEquals("远景", shots.getJSONObject(0).getString("shotSize"));
        Assertions.assertEquals("推进", shots.getJSONObject(0).getString("cameraMovement"));
        // 显式指定单景别的长镜头尊重创作者一镜到底意图，不再强制覆盖为多景别
        Assertions.assertEquals("中景", shots.getJSONObject(1).getString("shotSize"));
        Assertions.assertEquals("固定镜头", shots.getJSONObject(1).getString("cameraMovement"));
        // 多景别长镜头已有多段调度描述时原样保留
        Assertions.assertEquals("多景别", shots.getJSONObject(2).getString("shotSize"));
        Assertions.assertEquals("全景缓推至中景 → 硬切手背特写", shots.getJSONObject(2).getString("cameraMovement"));
        // 多景别长镜头若填写笼统“固定镜头”则自动清空
        Assertions.assertEquals("多景别", shots.getJSONObject(3).getString("shotSize"));
        Assertions.assertEquals("", shots.getJSONObject(3).getString("cameraMovement"));

        // 首次拆镜允许返回「多景别」
        StoryboardDtos.GeneratedStoryboardResult multiShotResult = new StoryboardDtos.GeneratedStoryboardResult(
                List.of(new StoryboardDtos.GeneratedStoryboardShot(
                        1, 13, "修复舱苏醒长片段", "多景别", "冷青体积光", "", "嗡鸣",
                        "全景缓推至中景 → 硬切手背特写", List.of())),
                List.of());
        Assertions.assertDoesNotThrow(() -> invokeGeneratedStoryboardValidation(multiShotResult));
    }

    /**
     * 用户提交未知镜头资产关联时应在调用Agent前拒绝。
     */
    @Test
    void shouldRejectUnknownAssociatedAssetIdentifier() {
        StoryboardDtos.StoryboardShot shot = new StoryboardDtos.StoryboardShot(
                "shot-1", 1, 5, "雨夜街道中的角色", "远景", "霓虹反光", "", "雨声", "推进", "", List.of("missing-asset"));
        StoryboardDtos.ComposePromptsRequest request = new StoryboardDtos.ComposePromptsRequest(
                "剧本文本", "生成追逐片段", VISUAL_STYLE, "channel::story-model", List.of(shot), List.of());

        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invoke("validateComposeRequest", new Class<?>[]{StoryboardDtos.ComposePromptsRequest.class}, request));

        Assertions.assertEquals("镜头关联了不存在的资产", exception.getMessage());
    }

    /**
     * 分镜生成请求缺少视觉风格时应在调用Agent前拒绝。
     */
    @Test
    void shouldRejectGenerateRequestWithoutVisualStyle() {
        StoryboardDtos.GenerateStoryboardRequest request = new StoryboardDtos.GenerateStoryboardRequest(
                "剧本文本", "生成追逐片段", "", "channel::story-model");

        BusinessException exception = Assertions.assertThrows(BusinessException.class,
                () -> invoke("validateGenerateRequest", new Class<?>[]{StoryboardDtos.GenerateStoryboardRequest.class}, request));

        Assertions.assertEquals("视觉风格不能为空", exception.getMessage());
    }

    /** 提示词合成应通过 resolveBillableTextModel 绑定用户与累加器，并透传余额不足异常。 */
    @Test
    void shouldUseBillableModelAndPropagateInsufficientCredits() {
        var currentUser = mock(CurrentUserProvider.class);
        var modelFactory = mock(AgentScopeModelFactory.class);
        var agentFactory = mock(AgentScopeAgentFactory.class);
        var agent = mock(io.agentscope.core.ReActAgent.class);
        var message = mock(io.agentscope.core.message.Msg.class);
        var billingConfig = new com.novanovastudio.dto.TextBillingConfiguration(
                java.math.BigDecimal.TEN, java.math.BigDecimal.valueOf(20), null, null);
        var model = new AgentScopeModelFactory.TextModelSelection(
                null, "model-config", "channel::model", "模型", "渠道", java.math.BigDecimal.ZERO, 801L, billingConfig);
        var request = new StoryboardDtos.ComposePromptsRequest("剧本文本", "生成镜头", VISUAL_STYLE,
                "channel::model", List.of(shot("shot-1", 1)), List.of());
        when(currentUser.currentUserId()).thenReturn(Mono.just(8L));
        when(modelFactory.resolveBillableTextModel(eq("channel::model"), any(com.novanovastudio.agent.TokenBillingContext.class)))
                .thenAnswer(invocation -> {
                    com.novanovastudio.agent.TokenBillingContext ctx = invocation.getArgument(1);
                    ctx.accumulator().record(1000L, 500L, 0L, false, com.novanovastudio.common.CreditAmounts.of("1.234567"));
                    return Mono.just(model);
                });
        when(agentFactory.storyboardPromptAgent(null)).thenReturn(agent);
        when(message.getStructuredData(StoryboardDtos.PromptCompositionResult.class)).thenReturn(
                new StoryboardDtos.PromptCompositionResult(List.of(new StoryboardDtos.StoryboardPrompt("s1", formattedPrompt("角色穿过雨夜街道")))));
        when(agent.call(anyString(), eq(StoryboardDtos.PromptCompositionResult.class), any(io.agentscope.core.agent.RuntimeContext.class)))
                .thenReturn(Mono.just(message));
        var service = new StoryboardAgentService(currentUser, modelFactory, agentFactory,
                new NovanovaProperties(), creditService, mock(SystemPromptTemplateService.class), mock(AiTaskService.class));

        var response = service.composePrompts(request).block();
        Assertions.assertNotNull(response);
        Assertions.assertEquals(0, com.novanovastudio.common.CreditAmounts.of("1.234567").compareTo(response.chargedCredits()));
        Assertions.assertNotNull(response.tokenUsage());
        Assertions.assertEquals(1500L, response.tokenUsage().totalTokens());

        // 余额不足拦截时禁止继续创建 Agent
        clearInvocations(agentFactory);
        when(modelFactory.resolveBillableTextModel(eq("channel::model"), any(com.novanovastudio.agent.TokenBillingContext.class)))
                .thenReturn(Mono.error(new BusinessException(com.novanovastudio.common.ErrorCode.BUSINESS_ERROR, "积分不足")));
        Assertions.assertThrows(BusinessException.class, () -> service.composePrompts(request).block());
        verify(agentFactory, never()).storyboardPromptAgent(any());
    }

    /**
     * 结构化工具Schema必须声明shots等必填字段，避免OpenAI兼容模型将shots视为可省字段提交空对象。
     */
    @Test
    @SuppressWarnings("unchecked")
    void shouldGenerateRequiredFieldsInStructuredToolSchema() {
        var schema = io.agentscope.core.util.JsonSchemaUtils.generateSchemaFromClass(StoryboardDtos.GeneratedStoryboardResult.class);
        List<String> rootRequired = (List<String>) schema.get("required");
        Assertions.assertNotNull(rootRequired);
        Assertions.assertTrue(rootRequired.containsAll(List.of("shots", "assets")));
    }

    /**
     * 多场并发生成时单场偶发返回空镜头应自动重跑该场，且整单只扣费一次。
     */
    @Test
    void shouldRetryFailedSegmentOnEmptyShotsWithoutRechargingCredits() {
        var currentUser = mock(CurrentUserProvider.class);
        var modelFactory = mock(AgentScopeModelFactory.class);
        var agentFactory = mock(AgentScopeAgentFactory.class);
        var agent = mock(io.agentscope.core.ReActAgent.class);
        var validMessage = mock(io.agentscope.core.message.Msg.class);
        var emptyMessage = mock(io.agentscope.core.message.Msg.class);
        var model = new AgentScopeModelFactory.TextModelSelection(
                null, "model-config", "channel::model", "模型", "渠道", java.math.BigDecimal.ZERO, 801L);
        when(currentUser.currentUserId()).thenReturn(Mono.just(8L));
        when(modelFactory.resolveBillableTextModel(eq("channel::model"), any(com.novanovastudio.agent.TokenBillingContext.class)))
                .thenReturn(Mono.just(model));
        when(agentFactory.storyboardSplitAgent(null)).thenReturn(agent);
        when(emptyMessage.getStructuredData(StoryboardDtos.GeneratedStoryboardResult.class))
                .thenReturn(new StoryboardDtos.GeneratedStoryboardResult(List.of(), List.of()));
        when(validMessage.getStructuredData(StoryboardDtos.GeneratedStoryboardResult.class))
                .thenReturn(new StoryboardDtos.GeneratedStoryboardResult(List.of(
                        new StoryboardDtos.GeneratedStoryboardShot(1, 5, "夜雨长街主角缓步前行", "中景", "冷色霓虹", "", "雨声", "推进", null)), List.of()));
        var secondSegmentAttempts = new java.util.concurrent.atomic.AtomicInteger(0);
        when(agent.call(anyString(), eq(StoryboardDtos.GeneratedStoryboardResult.class), any(io.agentscope.core.agent.RuntimeContext.class)))
                .thenAnswer(invocation -> {
                    String payload = invocation.getArgument(0, String.class);
                    if (payload.contains("第二场") && secondSegmentAttempts.incrementAndGet() == 1) {
                        return Mono.just(emptyMessage);
                    }
                    return Mono.just(validMessage);
                });

        var service = new StoryboardAgentService(currentUser, modelFactory, agentFactory,
                new NovanovaProperties(), creditService, mock(SystemPromptTemplateService.class), mock(AiTaskService.class));
        var requests = List.of(
                new StoryboardDtos.GenerateStoryboardRequest("第一场剧本内容", "拆解第一场", VISUAL_STYLE, "channel::model"),
                new StoryboardDtos.GenerateStoryboardRequest("第二场剧本内容", "拆解第二场", VISUAL_STYLE, "channel::model"));

        StoryboardAgentService.StoryboardSegmentsResult result = service.generateStoryboardSegments(requests, "channel::model").block();

        Assertions.assertNotNull(result);
        Assertions.assertEquals(2, result.segments().size());
        Assertions.assertEquals(1, result.segments().get(0).shots().size());
        Assertions.assertEquals(1, result.segments().get(1).shots().size());
        Assertions.assertEquals(2, secondSegmentAttempts.get());
        verify(modelFactory).resolveBillableTextModel(eq("channel::model"), any(com.novanovastudio.agent.TokenBillingContext.class));
        verify(creditService, never()).refundOperation(any(), anyString(), anyString());
    }

    /**
     * 兼容模型未调用结构化工具而输出代码块JSON，或在工具参数中使用字符串化数组时应正确提取分镜结果。
     */
    @Test
    void shouldExtractGeneratedStoryboardFromMarkdownJsonTextOrStringifiedArrays() {
        var currentUser = mock(CurrentUserProvider.class);
        var modelFactory = mock(AgentScopeModelFactory.class);
        var agentFactory = mock(AgentScopeAgentFactory.class);
        var agent = mock(io.agentscope.core.ReActAgent.class);
        var markdownMessage = mock(io.agentscope.core.message.Msg.class);
        var stringifiedArrayMessage = mock(io.agentscope.core.message.Msg.class);
        var model = new AgentScopeModelFactory.TextModelSelection(
                null, "model-config", "channel::model", "模型", "渠道", java.math.BigDecimal.ZERO, 801L);
        when(currentUser.currentUserId()).thenReturn(Mono.just(8L));
        when(modelFactory.resolveBillableTextModel(eq("channel::model"), any(com.novanovastudio.agent.TokenBillingContext.class)))
                .thenReturn(Mono.just(model));
        when(agentFactory.storyboardSplitAgent(null)).thenReturn(agent);

        when(markdownMessage.hasStructuredData()).thenReturn(false);
        when(markdownMessage.getStructuredData(StoryboardDtos.GeneratedStoryboardResult.class))
                .thenThrow(new IllegalStateException("No structured data in message. Use hasStructuredData() to check first."));
        when(markdownMessage.getTextContent()).thenReturn("""
                ```json
                {
                  "shots": [
                    {
                      "shotNumber": 1,
                      "durationSeconds": 6,
                      "visualDescription": "破庙屋檐滴落雨水，少年握紧佩剑",
                      "shotSize": "近景",
                      "lightingAtmosphere": "烛火摇曳"
                    }
                  ],
                  "assets": []
                }
                ```
                """);

        when(stringifiedArrayMessage.hasStructuredData()).thenReturn(true);
        when(stringifiedArrayMessage.getStructuredData(StoryboardDtos.GeneratedStoryboardResult.class))
                .thenThrow(new IllegalArgumentException("Cannot deserialize value of type ArrayList from String value"));
        when(stringifiedArrayMessage.getStructuredData(true)).thenReturn(java.util.Map.of(
                "shots", "[{\"shotNumber\":1,\"durationSeconds\":4,\"visualDescription\":\"山门石阶云雾翻涌\",\"shotSize\":\"远景\",\"assetReferenceKeys\":[\"gate\"]}]",
                "assets", "[{\"kind\":\"scene\",\"referenceKey\":\"gate\",\"name\":\"山门石阶\",\"description\":\"青石古阶\"}]"));

        var service = new StoryboardAgentService(currentUser, modelFactory, agentFactory,
                new NovanovaProperties(), creditService, mock(SystemPromptTemplateService.class), mock(AiTaskService.class));
        var request = new StoryboardDtos.GenerateStoryboardRequest("剧本内容", "拆解镜头", VISUAL_STYLE, "channel::model");

        when(agent.call(anyString(), eq(StoryboardDtos.GeneratedStoryboardResult.class), any(io.agentscope.core.agent.RuntimeContext.class)))
                .thenReturn(Mono.just(markdownMessage));
        StoryboardDtos.GenerateStoryboardResponse fromMarkdown = service.generateStoryboard(request).block();
        Assertions.assertNotNull(fromMarkdown);
        Assertions.assertEquals(1, fromMarkdown.shots().size());
        Assertions.assertEquals(List.of(), fromMarkdown.shots().getFirst().assetIds());

        when(agent.call(anyString(), eq(StoryboardDtos.GeneratedStoryboardResult.class), any(io.agentscope.core.agent.RuntimeContext.class)))
                .thenReturn(Mono.just(stringifiedArrayMessage));
        StoryboardDtos.GenerateStoryboardResponse fromStringified = service.generateStoryboard(request).block();
        Assertions.assertNotNull(fromStringified);
        Assertions.assertEquals(1, fromStringified.shots().size());
        Assertions.assertEquals(1, fromStringified.assets().size());
        Assertions.assertEquals(fromStringified.assets().getFirst().id(), fromStringified.shots().getFirst().assetIds().getFirst());
    }

    /**
     * 构造有效镜头。
     *
     * @param id String 稳定镜头标识
     * @param shotNumber Integer 镜号
     * @return StoryboardShot 有效镜头
     */
    private StoryboardDtos.StoryboardShot shot(String id, int shotNumber) {
        return new StoryboardDtos.StoryboardShot(id, shotNumber, 5, "雨夜街道中的角色", "远景", "霓虹反光", "", "雨声", "推进", "", List.of());
    }

    /**
     * 构造满足固定段落格式的中文最终提示词。
     *
     * @param visualContent String 画面内容
     * @return String 固定格式的最终提示词
     */
    private String formattedPrompt(String visualContent) {
        return formattedPrompt(visualContent, VISUAL_STYLE);
    }

    /**
     * 构造满足固定段落格式的中文最终提示词。
     *
     * @param visualContent String 画面内容
     * @param visualStyle String 整体视觉风格
     * @return String 固定格式的最终提示词
     */
    private String formattedPrompt(String visualContent, String visualStyle) {
        return """
                【视觉风格与约束】
                %s，霓虹冷光洒满潮湿街面，避免廉价塑料感；画面纯净无字幕、无文字、无水印，无背景音乐。

                【分镜时间轴（5秒）】
                0-5秒（远景缓推）：%s。

                【声音设计】
                雨声沙沙作响，无背景音乐。
                """.formatted(visualStyle, visualContent).trim();
    }

    /**
     * 反射调用提示词结构化结果校验。
     *
     * @param shots List<StoryboardShot> 输入镜头
     * @param result PromptCompositionResult Agent返回结果
     * @return List<StoryboardPrompt> 校验后的提示词映射
     */
    private List<StoryboardDtos.StoryboardPrompt> invokePromptValidation(
            List<StoryboardDtos.StoryboardShot> shots, StoryboardDtos.PromptCompositionResult result) {
        return invokePromptValidation(shots, VISUAL_STYLE, result);
    }

    /**
     * 反射调用提示词结构化结果校验。
     *
     * @param shots List<StoryboardShot> 输入镜头
     * @param visualStyle String 用户指定的整体视觉风格
     * @param result PromptCompositionResult Agent返回结果
     * @return List<StoryboardPrompt> 校验后的提示词映射
     */
    @SuppressWarnings("unchecked")
    private List<StoryboardDtos.StoryboardPrompt> invokePromptValidation(
            List<StoryboardDtos.StoryboardShot> shots, String visualStyle, StoryboardDtos.PromptCompositionResult result) {
        return (List<StoryboardDtos.StoryboardPrompt>) invoke("validatePromptComposition",
                new Class<?>[]{List.class, String.class, List.class, java.util.Map.class, StoryboardDtos.PromptCompositionResult.class},
                shots, visualStyle, List.of(), java.util.Map.of(), result);
    }

    @Test
    @SuppressWarnings("unchecked")
    void shouldNormalizeAltImageTagMapShortIdAndRejectOutOfRangeRef() {
        List<StoryboardDtos.StoryboardShot> shots = List.of(shot("shot-real-1", 1));
        List<StoryboardDtos.PromptReferenceImage> refs = List.of(
                new StoryboardDtos.PromptReferenceImage("@图片1", "character", "陈钥", "外观与服装参考"));
        java.util.Map<String, String> shortMap = java.util.Map.of("s1", "shot-real-1");

        // @图1 自动规范化为 @图片1，批内短序号 s1 映射回真实 UUID
        var okResult = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("s1", formattedPrompt("@图1（陈钥）穿过雨夜街道"))));
        List<StoryboardDtos.StoryboardPrompt> mapped = (List<StoryboardDtos.StoryboardPrompt>) invoke("validatePromptComposition",
                new Class<?>[]{List.class, String.class, List.class, java.util.Map.class, StoryboardDtos.PromptCompositionResult.class},
                shots, VISUAL_STYLE, refs, shortMap, okResult);
        Assertions.assertEquals("shot-real-1", mapped.getFirst().shotId());
        Assertions.assertTrue(mapped.getFirst().finalPrompt().contains("@图片1（陈钥）"));

        // 越界 @图片9 必须被拦截并返回明确中文提示
        var badResult = new StoryboardDtos.PromptCompositionResult(List.of(
                new StoryboardDtos.StoryboardPrompt("s1", formattedPrompt("@图片1（陈钥）看着 @图片9"))));
        BusinessException ex = Assertions.assertThrows(BusinessException.class, () -> invoke("validatePromptComposition",
                new Class<?>[]{List.class, String.class, List.class, java.util.Map.class, StoryboardDtos.PromptCompositionResult.class},
                shots, VISUAL_STYLE, refs, shortMap, badResult));
        Assertions.assertTrue(ex.getMessage().contains("@图片9"));
    }

    /**
     * 反射调用首次生成结构化结果校验。
     *
     * @param result GeneratedStoryboardResult Agent返回结果
     * @return Object 已规范化分镜结果
     */
    private Object invokeGeneratedStoryboardValidation(StoryboardDtos.GeneratedStoryboardResult result) {
        return invoke("normalizeGeneratedStoryboard", new Class<?>[]{StoryboardDtos.GeneratedStoryboardResult.class}, result);
    }

    /**
     * 调用私有方法并保留业务异常语义。
     *
     * @param methodName String 方法名称
     * @param parameterTypes Class<?>[] 参数类型
     * @param arguments Object[] 调用参数
     * @return Object 方法返回值
     */
    private Object invoke(String methodName, Class<?>[] parameterTypes, Object... arguments) {
        try {
            Method method = StoryboardAgentService.class.getDeclaredMethod(methodName, parameterTypes);
            method.setAccessible(true);
            return method.invoke(storyboardAgentService, arguments);
        } catch (InvocationTargetException exception) {
            Throwable cause = exception.getCause();
            if (cause instanceof RuntimeException runtimeException) {
                throw runtimeException;
            }
            throw new AssertionError("调用分镜服务私有方法失败", cause);
        } catch (ReflectiveOperationException exception) {
            throw new AssertionError("读取分镜服务私有方法失败", exception);
        }
    }

    /**
     * 验证场景资产图提示词按 sceneViewMode 路由至四宫格、单幅空景与 45° 轴测剖面模板，并在自定义旧模板缺少子段落时安全回落默认段落。
     */
    @Test
    void shouldRouteSceneAssetImagePromptByViewModeAndFallbackWhenMissing() {
        String template = """
                # scene
                场景：{{name}}
                版式：2×2 四宫格多视角

                # scene:panoramic
                场景：{{name}}
                构图：单幅电影空景设定图

                # scene:isometric
                场景：{{name}}
                版式：45° 等轴测立体剖面空间设定图
                """;
        when(promptTemplateService.get(PromptTemplateType.IMAGE_STORYBOARD_ASSET)).thenReturn(template);

        StoryboardDtos.StoryboardAsset sceneAsset = new StoryboardDtos.StoryboardAsset(
                "asset-1", "scene", "实验室", "未来科研空间");

        StoryboardDtos.CreateAssetImageTaskRequest defaultReq = new StoryboardDtos.CreateAssetImageTaskRequest(
                "node-1", sceneAsset, "国漫写实 3D", "img-model",
                new StoryboardDtos.AssetImageSettings("medium", "2K", "16:9"));
        StoryboardDtos.CreateAssetImageTaskRequest quadReq = new StoryboardDtos.CreateAssetImageTaskRequest(
                "node-1", sceneAsset, "国漫写实 3D", "img-model",
                new StoryboardDtos.AssetImageSettings("medium", "2K", "16:9", "quadView"));
        StoryboardDtos.CreateAssetImageTaskRequest panoramicReq = new StoryboardDtos.CreateAssetImageTaskRequest(
                "node-1", sceneAsset, "国漫写实 3D", "img-model",
                new StoryboardDtos.AssetImageSettings("medium", "2K", "16:9", "panoramic"));
        StoryboardDtos.CreateAssetImageTaskRequest isoReq = new StoryboardDtos.CreateAssetImageTaskRequest(
                "node-1", sceneAsset, "国漫写实 3D", "img-model",
                new StoryboardDtos.AssetImageSettings("medium", "2K", "16:9", "isometric"));

        String defaultPrompt = (String) invoke("renderAssetImagePrompt",
                new Class<?>[]{StoryboardDtos.CreateAssetImageTaskRequest.class}, defaultReq);
        String quadPrompt = (String) invoke("renderAssetImagePrompt",
                new Class<?>[]{StoryboardDtos.CreateAssetImageTaskRequest.class}, quadReq);
        String panoramicPrompt = (String) invoke("renderAssetImagePrompt",
                new Class<?>[]{StoryboardDtos.CreateAssetImageTaskRequest.class}, panoramicReq);
        String isoPrompt = (String) invoke("renderAssetImagePrompt",
                new Class<?>[]{StoryboardDtos.CreateAssetImageTaskRequest.class}, isoReq);

        Assertions.assertTrue(defaultPrompt.contains("2×2 四宫格多视角"));
        Assertions.assertTrue(quadPrompt.contains("2×2 四宫格多视角"));
        Assertions.assertTrue(panoramicPrompt.contains("单幅电影空景设定图"));
        Assertions.assertTrue(isoPrompt.contains("45° 等轴测立体剖面空间设定图"));

        // 历史自定义模板没有 # scene:isometric 时应安全回落到 # scene
        when(promptTemplateService.get(PromptTemplateType.IMAGE_STORYBOARD_ASSET)).thenReturn("""
                # scene
                场景：{{name}}
                版式：回落默认场景模板
                """);
        String fallbackPrompt = (String) invoke("renderAssetImagePrompt",
                new Class<?>[]{StoryboardDtos.CreateAssetImageTaskRequest.class}, isoReq);
        Assertions.assertTrue(fallbackPrompt.contains("回落默认场景模板"));

        // 非法 sceneViewMode 必须在校验阶段拒绝
        StoryboardDtos.CreateAssetImageTaskRequest invalidReq = new StoryboardDtos.CreateAssetImageTaskRequest(
                "node-1", sceneAsset, "国漫写实 3D", "img-model",
                new StoryboardDtos.AssetImageSettings("medium", "2K", "16:9", "unknownMode"));
        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invoke("validateAssetImageRequest",
                new Class<?>[]{StoryboardDtos.CreateAssetImageTaskRequest.class}, invalidReq));
        Assertions.assertTrue(exception.getMessage().contains("场景视图类型不受支持"));
    }

    /**
     * 验证纯 OS/画外音镜头出现正向口型同步要求时会被校验拒绝；
     * 写明「不张嘴、不对口型」以及普通对白与 OS 混排镜头均正常放行。
     */
    @Test
    void shouldRejectLipSyncInstructionForPureOffscreenVoiceoverAndAllowValidCases() {
        StoryboardDtos.StoryboardShot osShot = new StoryboardDtos.StoryboardShot(
                "shot-os", 1, 5, "陈钥半靠修复舱喘息", "近景", "冷白顶光",
                "陈钥（OS，呼吸紊乱、咬紧牙关）：我记得气断了。不是疼醒，是死了。",
                "低频舱体运转声", "平稳缓拉", "", List.of());

        String conflictingPrompt = """
                【视觉风格与约束】
                %s，冷白舱灯压下，避免塑料质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                【分镜时间轴（5秒）】
                0-5秒（近景，平稳缓拉）：陈钥半靠舱内捂住后颈，呼吸急促。

                【声音设计】
                低频舱体运转声。陈钥OS压抑克制，口型与呼吸动作同步。
                """.formatted(VISUAL_STYLE).trim();
        BusinessException exception = Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(
                List.of(osShot),
                new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-os", conflictingPrompt)))));
        Assertions.assertTrue(exception.getMessage().contains("OS"));
        Assertions.assertTrue(exception.getMessage().contains("口型"));

        String validOsPrompt = """
                【视觉风格与约束】
                %s，冷白舱灯压下，避免塑料质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                【分镜时间轴（5秒）】
                0-5秒（近景，平稳缓拉）：陈钥半靠舱内捂住后颈，紧抿双唇压住呼吸。

                【声音设计】
                低频舱体运转声。画外OS，画面中人物紧抿双唇不张嘴、不对口型，成年男性中低音。
                """.formatted(VISUAL_STYLE).trim();
        List<StoryboardDtos.StoryboardPrompt> passedOs = invokePromptValidation(
                List.of(osShot),
                new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-os", validOsPrompt))));
        Assertions.assertEquals(1, passedOs.size());

        StoryboardDtos.StoryboardShot mixedShot = new StoryboardDtos.StoryboardShot(
                "shot-mixed", 1, 5, "林晚先开口说话，再转内心独白", "中景", "冷光",
                "林晚：你终于来了。\n林晚（OS）：希望还不算太晚。",
                "雨声", "固定", "", List.of());
        String mixedPrompt = """
                【视觉风格与约束】
                %s，避免塑料质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                【分镜时间轴（5秒）】
                0-5秒（中景，固定）：林晚抬头开口说话，随后闭口凝视门外。

                【声音设计】
                雨声沙沙。林晚第一句口型同步，第二句为画外OS不张嘴。
                """.formatted(VISUAL_STYLE).trim();
        List<StoryboardDtos.StoryboardPrompt> passedMixed = invokePromptValidation(
                List.of(mixedShot),
                new StoryboardDtos.PromptCompositionResult(List.of(
                        new StoryboardDtos.StoryboardPrompt("shot-mixed", mixedPrompt))));
        Assertions.assertEquals(1, passedMixed.size());

        // 普通画面内对白正文出现“旁白”“OS”等词时，绝不能误判为画外音镜头
        for (String normalDialogue : List.of("张三：别听他当旁白了", "林晚：这套系统跑的是 OS 内核")) {
            StoryboardDtos.StoryboardShot normalShot = new StoryboardDtos.StoryboardShot(
                    "shot-normal", 1, 5, "角色正常说话", "近景", "冷光",
                    normalDialogue, "环境音", "固定", "", List.of());
            String lipSyncPrompt = """
                    【视觉风格与约束】
                    %s，避免塑料质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                    【分镜时间轴（5秒）】
                    0-5秒（近景，固定）：角色直视前方开口说话。

                    【声音设计】
                    轻微环境音，口型同步。
                    """.formatted(VISUAL_STYLE).trim();
            Assertions.assertEquals(1, invokePromptValidation(
                    List.of(normalShot),
                    new StoryboardDtos.PromptCompositionResult(List.of(
                            new StoryboardDtos.StoryboardPrompt("shot-normal", lipSyncPrompt)))).size());
        }

        // 多样 OS 写法及多行纯 OS 续行，配合正向口型短语均须拦截
        List<String> offscreenDialogues = List.of(
                "陈钥（呼吸紊乱，OS）：我记得气断了。",
                "陈钥（OS/混响）：我记得气断了。",
                "陈钥OS：我记得气断了。",
                "陈钥（OS）：我记得气断了。\n不是疼醒，是死了。",
                "陈钥：（OS）我记得气断了。");
        List<String> badPhrases = List.of("口型精准同步", "同步口型", "无背景音乐，口型同步");
        for (String dialogue : offscreenDialogues) {
            for (String phrase : badPhrases) {
                StoryboardDtos.StoryboardShot shotItem = new StoryboardDtos.StoryboardShot(
                        "shot-os-var", 1, 5, "陈钥闭口喘息", "近景", "冷光",
                        dialogue, "低频声", "固定", "", List.of());
                String badPrompt = """
                        【视觉风格与约束】
                        %s，避免塑料质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                        【分镜时间轴（5秒）】
                        0-5秒（近景，固定）：陈钥紧抿双唇喘息。

                        【声音设计】
                        %s。
                        """.formatted(VISUAL_STYLE, phrase).trim();
                BusinessException ex = Assertions.assertThrows(BusinessException.class, () -> invokePromptValidation(
                        List.of(shotItem),
                        new StoryboardDtos.PromptCompositionResult(List.of(
                                new StoryboardDtos.StoryboardPrompt("shot-os-var", badPrompt)))));
                Assertions.assertTrue(ex.getMessage().contains("OS"), "未能拦截: " + dialogue + " / " + phrase);
            }
        }

        // 常见否定表述均须正常放行
        for (String negated : List.of(
                "不需口型同步", "不用对口型", "严禁口型同步",
                "不保留自然口型表演", "不要做任何口型同步", "禁止「口型同步」")) {
            String okPrompt = """
                    【视觉风格与约束】
                    %s，避免塑料质感；无背景音乐；画面纯净无字幕、无文字、无水印。

                    【分镜时间轴（5秒）】
                    0-5秒（近景，固定）：陈钥紧抿双唇喘息。

                    【声音设计】
                    低频声。画外OS，%s。
                    """.formatted(VISUAL_STYLE, negated).trim();
            Assertions.assertEquals(1, invokePromptValidation(
                    List.of(osShot),
                    new StoryboardDtos.PromptCompositionResult(List.of(
                            new StoryboardDtos.StoryboardPrompt("shot-os", okPrompt)))).size(),
                    "误杀合法否定写法: " + negated);
        }
    }

    @Test
    void shouldNormalizeAndPassThroughScreenTextCallout() throws Exception {
        String longCallout = "印".repeat(140);
        StoryboardDtos.GeneratedStoryboardShot genShot = new StoryboardDtos.GeneratedStoryboardShot(
                1, 5, "特写红章契约", "特写", "冷光", "", "翻页声", "固定", List.of(), "  " + longCallout + "  ");
        StoryboardDtos.GeneratedStoryboardResult raw = new StoryboardDtos.GeneratedStoryboardResult(
                List.of(genShot), List.of());

        Method method = StoryboardAgentService.class.getDeclaredMethod(
                "normalizeGeneratedStoryboard", StoryboardDtos.GeneratedStoryboardResult.class);
        method.setAccessible(true);
        Object normalized = method.invoke(storyboardAgentService, raw);
        Method shotsGetter = normalized.getClass().getDeclaredMethod("shots");
        shotsGetter.setAccessible(true);
        @SuppressWarnings("unchecked")
        List<StoryboardDtos.StoryboardShot> normalizedShots =
                (List<StoryboardDtos.StoryboardShot>) shotsGetter.invoke(normalized);
        Assertions.assertEquals(120, normalizedShots.getFirst().screenTextCallout().length());
    }
}
