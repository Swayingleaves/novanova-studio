package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ScriptDtos;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;

/**
 * 剧本草稿三维分级规则质量门禁（0 Token）。
 * <p>
 * 严格区分两类问题：
 * <ul>
 *   <li>{@code hardIssues}：致命不可用硬伤（仅针对整集生成/重写/扩写，{@code condense/scene/block} 豁免），允许触发最多 1 次免费定向重试；</li>
 *   <li>{@code warnings}：编剧工艺与漫剧可拍性建议，绝不触发重试，仅记录并透出提示，避免误杀特定题材或浪费调用。</li>
 * </ul>
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 12:05
 */
@Slf4j
final class ScriptQualityGate {

    /** 触发整集硬性体量/时长门禁的动作类型。 */
    private static final Set<String> FULL_EPISODE_GATE_ACTIONS = Set.of(
            "episodeDraft", "novelAdaptationepisode", "rewrite", "expand");

    /** 真正不可拍的抽象总结/播音腔套话短语（仅扫描 action 与 narration，绝不封杀漫画感动作词）。 */
    private static final List<String> ABSTRACT_AI_CLICHES = List.of(
            "五味杂陈", "难以言喻的复杂情绪", "命运的齿轮", "心中暗暗发誓",
            "空气仿佛凝固", "眼中闪过一丝", "深吸一口气，缓缓", "他深知事情没那么简单",
            "她深知没那么简单", "陷入了沉思");

    /** 单句对白触发可拍性建议的长度阈值。 */
    private static final int LONG_DIALOGUE_WARNING_CHARS = 100;

    /** 单场连续对白触发“站桩场次”警告的最小句数。 */
    private static final int TALKING_HEAD_STREAK = 3;

    /** 单场动作字数低于该值且存在连续对白时判定为站桩场次风险。 */
    private static final int TALKING_HEAD_MIN_ACTION_CHARS = 30;

    /** 单场出场人物超过该数量时提醒特写角色收口（防止 AI 视频多人崩脸）。 */
    private static final int CROWD_SCENE_WARNING_COUNT = 5;

    /** 质检结果：致命硬伤与软性建议严格分离。 */
    record Report(List<String> hardIssues, List<String> warnings) {
        /** 是否需要触发免费定向重试。 */
        boolean requiresRetry() {
            return !hardIssues.isEmpty();
        }

        /** 生成精确到场次与问题的重试修改提示。 */
        String buildRetryHint() {
            if (hardIssues.isEmpty()) {
                return "";
            }
            return "上一轮生成未通过剧本基础质量门禁，请严格修复以下问题后重新输出完整结构化草稿：\n- "
                    + String.join("\n- ", hardIssues);
        }
    }

    /** 禁止实例化工具类。 */
    private ScriptQualityGate() {
    }

    /**
     * 对已通过结构校验的草稿执行三维分级规则质检。
     *
     * @param draftData 已校验通过的草稿 JSON
     * @param actionType 动作类型
     * @param targetType 目标类型（episode/scene/block/...）
     * @param contentType 项目内容形式（影响微剧/广告体量系数）
     * @param episodeSeconds 本集目标时长（秒）
     * @return 质检报告
     */
    static Report inspect(JSONObject draftData, String actionType, String targetType,
                          String contentType, int episodeSeconds) {
        if (draftData == null) {
            return new Report(List.of(), List.of());
        }
        return switch (targetType) {
            case "episode" -> inspectEpisode(draftData, actionType, contentType, episodeSeconds);
            case "scene" -> inspectSceneOnly(draftData, actionType);
            case "block" -> inspectBlockOnly(draftData, actionType);
            default -> new Report(List.of(), List.of());
        };
    }

    private static Report inspectEpisode(JSONObject draftData, String actionType,
                                         String contentType, int episodeSeconds) {
        ScriptDtos.EpisodeDetail detail;
        try {
            detail = ScriptStructuredDraftParser.parseEpisodeDetail(draftData);
        } catch (RuntimeException exception) {
            return new Report(List.of(), List.of());
        }
        List<ScriptDtos.Scene> scenes = detail.scenes() == null ? List.of() : detail.scenes();
        List<String> hardIssues = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        boolean fullGate = actionType != null && FULL_EPISODE_GATE_ACTIONS.contains(actionType);
        int effectiveSeconds = ScriptDurationBudget.clampEpisodeSeconds(
                episodeSeconds > 0 ? episodeSeconds : ScriptDurationBudget.DEFAULT_EPISODE_SECONDS);

        if (scenes.isEmpty()) {
            if (fullGate) {
                hardIssues.add("本集未生成任何场次，请按目标时长写出完整场次与正文");
            }
            return new Report(hardIssues, warnings);
        }

        int totalBlocks = 0;
        int totalBodyChars = 0;
        int totalSpokenChars = 0;
        int actionBlockCount = 0;
        int clicheHits = 0;

        for (ScriptDtos.Scene scene : scenes) {
            List<ScriptDtos.ScriptBlock> blocks = scene.blocks() == null ? List.of() : scene.blocks();
            totalBlocks += blocks.size();
            int sceneActionChars = 0;
            int dialogueStreak = 0;
            int maxDialogueStreak = 0;
            Set<String> sceneCharacters = new LinkedHashSet<>(
                    scene.characterIds() == null ? List.of() : scene.characterIds());

            for (ScriptDtos.ScriptBlock block : blocks) {
                String content = block.content() == null ? "" : block.content();
                int len = ScriptDurationBudget.countVisibleChars(content);
                totalBodyChars += len;
                String type = block.blockType();
                if ("dialogue".equals(type) || "narration".equals(type)) {
                    totalSpokenChars += len;
                    if ("dialogue".equals(type)) {
                        dialogueStreak++;
                        maxDialogueStreak = Math.max(maxDialogueStreak, dialogueStreak);
                        if (StringUtils.hasText(block.characterId())) {
                            sceneCharacters.add(block.characterId());
                        }
                        if (len > LONG_DIALOGUE_WARNING_CHARS) {
                            warnings.add("第" + scene.sceneNumber() + "场存在超长对白（" + len + "字），建议拆分为“台词+微反应+台词”利于切镜与配音");
                        }
                    } else {
                        dialogueStreak = 0;
                        clicheHits += countCliches(content);
                    }
                } else {
                    dialogueStreak = 0;
                    if ("action".equals(type)) {
                        actionBlockCount++;
                        sceneActionChars += len;
                    }
                    clicheHits += countCliches(content);
                }
            }
            if (maxDialogueStreak >= TALKING_HEAD_STREAK && sceneActionChars < TALKING_HEAD_MIN_ACTION_CHARS) {
                warnings.add("第" + scene.sceneNumber() + "场连续" + maxDialogueStreak + "句对白且动作描写不足30字，存在站桩风险");
            }
            if (sceneCharacters.size() > CROWD_SCENE_WARNING_COUNT) {
                warnings.add("第" + scene.sceneNumber() + "场出场人物达" + sceneCharacters.size() + "人，建议特写说话角色收口到≤4人以防画面崩脸");
            }
        }

        if (fullGate) {
            if (totalBlocks == 0 || totalBodyChars == 0) {
                hardIssues.add("本集正文内容为空，请补全动作与对白块");
            } else {
                int minScenes = ScriptDurationBudget.minimumScenes(effectiveSeconds);
                double factor = ("advertisement".equals(contentType) || "musicVideo".equals(contentType)) ? 1.2 : 1.8;
                int minBodyChars = Math.max(60, (int) Math.round(effectiveSeconds * factor));
                int minBlocks = Math.max(3, minScenes * 2);
                if (totalBodyChars < minBodyChars && totalBlocks < minBlocks) {
                    hardIssues.add("正文严重偏短呈大纲感（当前 " + totalBodyChars + " 字 / " + totalBlocks
                            + " 块，建议至少 " + minBodyChars + " 字或 " + minBlocks + " 块），请展开可拍摄的动作过程与交锋对白");
                }
                int maxHardSpokenChars = (int) Math.round(effectiveSeconds * 6.0);
                if (totalSpokenChars > maxHardSpokenChars) {
                    hardIssues.add("口播台词与旁白总字数严重超拍（当前 " + totalSpokenChars + " 字，超过 "
                            + effectiveSeconds + " 秒目标上限的150%即 " + maxHardSpokenChars + " 字），请精简冗余对白确保能自然演完");
                }
                if (scenes.size() >= 2 && actionBlockCount == 0) {
                    hardIssues.add("整集共有 " + scenes.size() + " 场但缺少任何可见动作（action）块，请补充环境、肢体与道具交互画面");
                }
            }
        }
        if (clicheHits >= 3 && !"style".equals(actionType)) {
            warnings.add("动作/旁白命中抽象套话 " + clicheHits + " 次，建议改为具体肢体动作、眼神与道具反应");
        }
        return new Report(hardIssues, warnings);
    }

    private static Report inspectSceneOnly(JSONObject draftData, String actionType) {
        ScriptDtos.Scene scene;
        try {
            scene = ScriptStructuredDraftParser.parseScene(draftData);
        } catch (RuntimeException exception) {
            return new Report(List.of(), List.of());
        }
        List<String> warnings = new ArrayList<>();
        int clicheHits = 0;
        for (ScriptDtos.ScriptBlock block : scene.blocks()) {
            String content = block.content() == null ? "" : block.content();
            if ("dialogue".equals(block.blockType()) && ScriptDurationBudget.countVisibleChars(content) > LONG_DIALOGUE_WARNING_CHARS) {
                warnings.add("本场存在超长对白，建议拆分为短句并穿插微反应动作");
            } else if (!"dialogue".equals(block.blockType())) {
                clicheHits += countCliches(content);
            }
        }
        if (clicheHits >= 2 && !"style".equals(actionType)) {
            warnings.add("本场动作/旁白命中抽象套话 " + clicheHits + " 次，建议进一步视觉外化");
        }
        return new Report(List.of(), warnings);
    }

    private static Report inspectBlockOnly(JSONObject draftData, String actionType) {
        ScriptDtos.ScriptBlock block;
        try {
            block = ScriptStructuredDraftParser.parseScriptBlock(draftData);
        } catch (RuntimeException exception) {
            return new Report(List.of(), List.of());
        }
        List<String> warnings = new ArrayList<>();
        String content = block.content() == null ? "" : block.content();
        int maxWarn = "expand".equals(actionType) ? 140 : LONG_DIALOGUE_WARNING_CHARS;
        if ("dialogue".equals(block.blockType()) && ScriptDurationBudget.countVisibleChars(content) > maxWarn) {
            warnings.add("单条对白偏长，可能不利于漫剧配音与切镜节奏");
        }
        if (!"dialogue".equals(block.blockType()) && !"style".equals(actionType) && countCliches(content) > 0) {
            warnings.add("命中抽象心理套话，建议改为可拍摄的具体动作细节");
        }
        return new Report(List.of(), warnings);
    }

    private static int countCliches(String text) {
        if (!StringUtils.hasText(text)) {
            return 0;
        }
        int hits = 0;
        for (String phrase : ABSTRACT_AI_CLICHES) {
            if (text.contains(phrase)) {
                hits++;
            }
        }
        return hits;
    }
}
