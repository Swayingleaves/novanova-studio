package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ScriptDtos;

/**
 * 剧本单集目标时长解析与场次、篇幅预算换算工具。
 * <p>
 * 统一约束剧本分集规划与单集正文生成的场次数区间和文字密度上限，使产出的分集与场次体量
 * 能直接与下游漫剧镜头拆分对齐。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-11-18 09:35
 */
final class ScriptDurationBudget {

    /** 未设置时长时默认采用的单集秒数（3分钟）。 */
    static final int DEFAULT_EPISODE_SECONDS = 180;

    /** 单集最小时长秒数。 */
    static final int MIN_EPISODE_SECONDS = 30;

    /** 单集最大时长秒数（10分钟）。 */
    static final int MAX_EPISODE_SECONDS = 600;

    /** 单场最短秒数：短剧/漫剧（≤120s）15秒，中长剧（>120s）25秒。 */
    static final int MIN_SCENE_SECONDS = 25;

    /** 单场最长秒数：中长剧（>120s）45秒。 */
    static final int MAX_SCENE_SECONDS = 40;

    /** 禁止实例化工具类。 */
    private ScriptDurationBudget() {
    }

    /**
     * 按内容形式返回默认单集目标秒数。
     *
     * @param contentType 内容形式
     * @return 默认单集目标秒数
     */
    static int defaultEpisodeSeconds(String contentType) {
        if (contentType == null) {
            return DEFAULT_EPISODE_SECONDS;
        }
        return switch (contentType.trim()) {
            case "comicDrama", "liveActionShort" -> 90;
            case "advertisement" -> 30;
            default -> DEFAULT_EPISODE_SECONDS;
        };
    }

    /**
     * 解析本次AI生成采用的单集目标时长（秒）。
     *
     * @param requestedEpisodeSeconds 用户本次显式指定的单集秒数，可为空
     * @param episode 当前目标分集摘要，分集规划时为空
     * @param overview 项目故事概览，可为空
     * @return 落在合法区间内的单集目标秒数
     */
    static int resolveEpisodeSeconds(Integer requestedEpisodeSeconds, ScriptDtos.EpisodeSummary episode,
                                     ScriptDtos.ProjectOverview overview) {
        // 优先使用用户本次显式选择的单集时长，其次沿用单集自身已保存的时长。
        if (requestedEpisodeSeconds != null && requestedEpisodeSeconds > 0) {
            return clampEpisodeSeconds(requestedEpisodeSeconds);
        }
        if (episode != null && episode.targetDurationSeconds() > 0) {
            return clampEpisodeSeconds(episode.targetDurationSeconds());
        }
        // 概览里的 targetDurationSeconds 表示全剧总时长，多集项目按目标集数均摊得到单集时长。
        if (overview != null && overview.targetDurationSeconds() > 0) {
            int episodeCount = Math.max(1, overview.targetEpisodeCount());
            if (episodeCount > 1 && overview.targetDurationSeconds() >= episodeCount * MIN_EPISODE_SECONDS) {
                return clampEpisodeSeconds((int) Math.round((double) overview.targetDurationSeconds() / episodeCount));
            }
            return clampEpisodeSeconds(overview.targetDurationSeconds());
        }
        return overview != null ? defaultEpisodeSeconds(overview.contentType()) : DEFAULT_EPISODE_SECONDS;
    }

    /**
     * 按统一口径（去除空白后：对白/旁白 4 字/秒 + 动作/转场 12 字/秒）估算场次真实秒数。
     *
     * @param scenes 场次列表
     * @return 真实估算总秒数
     */
    static double estimateSeconds(java.util.List<ScriptDtos.Scene> scenes) {
        if (scenes == null || scenes.isEmpty()) {
            return 0.0;
        }
        double total = 0.0;
        for (ScriptDtos.Scene scene : scenes) {
            if (scene == null || scene.blocks() == null) {
                continue;
            }
            for (ScriptDtos.ScriptBlock block : scene.blocks()) {
                int len = countVisibleChars(block.content());
                if ("dialogue".equals(block.blockType()) || "narration".equals(block.blockType())) {
                    total += len / 4.0;
                } else {
                    total += len / 12.0;
                }
            }
        }
        return total;
    }

    /** 去除空白字符后统计有效字数。 */
    static int countVisibleChars(String text) {
        if (text == null || text.isEmpty()) {
            return 0;
        }
        int count = 0;
        for (int i = 0; i < text.length(); i++) {
            if (!Character.isWhitespace(text.charAt(i))) {
                count++;
            }
        }
        return count;
    }

    /**
     * 将秒数收敛到单集允许区间。
     *
     * @param seconds 原始秒数
     * @return 收敛后的秒数
     */
    static int clampEpisodeSeconds(int seconds) {
        return Math.min(MAX_EPISODE_SECONDS, Math.max(MIN_EPISODE_SECONDS, seconds));
    }

    /**
     * 计算给定单集时长对应的最少场次数。
     *
     * @param episodeSeconds 单集目标秒数
     * @return 最少场次数
     */
    static int minimumScenes(int episodeSeconds) {
        if (episodeSeconds < 60) {
            return 1;
        }
        int maxScene = episodeSeconds <= 120 ? 30 : 45;
        return Math.max(2, episodeSeconds / maxScene);
    }

    /**
     * 计算给定单集时长对应的最多场次数。
     *
     * @param episodeSeconds 单集目标秒数
     * @return 最多场次数
     */
    static int maximumScenes(int episodeSeconds) {
        int minimum = minimumScenes(episodeSeconds);
        int minScene = episodeSeconds <= 120 ? 15 : 25;
        return Math.max(minimum + 1, (int) Math.round((double) episodeSeconds / minScene));
    }

    /**
     * 计算给定单集时长建议的正文总字数上限（不含空白与标点）。
     * <p>
     * 中文对白每秒约 4 字，配合精炼的可拍摄动作描述，每秒总文字控制在约 5 字以内，
     * 避免模型堆砌大段无法拍成镜头的文学描写。
     *
     * @param episodeSeconds 单集目标秒数
     * @return 全集建议最大字数
     */
    static int maximumBodyCharacters(int episodeSeconds) {
        return Math.max(180, episodeSeconds * 5);
    }

    /**
     * 构建分集规划动作的单集时长预算说明。
     *
     * @param episodeSeconds 单集目标秒数
     * @return 追加到生成指令中的时长预算要求
     */
    static String episodePlanInstruction(int episodeSeconds) {
        return episodePlanInstruction(episodeSeconds, null);
    }

    /**
     * 构建分集规划动作的单集时长与目标集数预算说明。
     *
     * @param episodeSeconds 单集目标秒数
     * @param targetEpisodeCount 目标总集数，可为空
     * @return 追加到生成指令中的时长与集数要求
     */
    static String episodePlanInstruction(int episodeSeconds, Integer targetEpisodeCount) {
        int minimumSceneCount = minimumScenes(episodeSeconds);
        int maximumSceneCount = maximumScenes(episodeSeconds);
        String base = "单集目标时长为 " + episodeSeconds + " 秒（约 " + formatMinutes(episodeSeconds)
                + "），每集的 targetDurationSeconds 统一填写 " + episodeSeconds
                + "；每集事件容量按 " + minimumSceneCount + "-" + maximumSceneCount
                + " 个场次的叙事体量规划，聚焦核心冲突与结尾钩子，不要把超出单集时长的过多支线塞进同一集。";
        if (targetEpisodeCount != null && targetEpisodeCount > 0) {
            return base + "本次分集规划必须严格输出 " + targetEpisodeCount + " 集（episodeNumber 从 1 到 "
                    + targetEpisodeCount + "，sortOrder 从 0 到 " + (targetEpisodeCount - 1)
                    + "），不得受上下文中原有分集数量限制，可根据要求新增、扩写或重写分集；复用的已有分集保留原 id，新增分集生成唯一 id。";
        }
        return base + "若用户补充要求中指定了目标集数，必须严格按要求输出对应集数，不得受上下文中原有分集数量限制。";
    }

    /**
     * 构建单集场次与正文动作的场次数与篇幅双重预算说明。
     *
     * @param episodeSeconds 单集目标秒数
     * @return 追加到生成指令中的场次与字数预算要求
     */
    static String episodeBodyInstruction(int episodeSeconds) {
        int minimumSceneCount = minimumScenes(episodeSeconds);
        int maximumSceneCount = maximumScenes(episodeSeconds);
        int maximumCharacterCount = maximumBodyCharacters(episodeSeconds);
        int minimumCharacterCount = Math.max(60, (int) Math.round(episodeSeconds * 2.0));
        int minSceneSec = episodeSeconds <= 120 ? 15 : 25;
        int maxSceneSec = episodeSeconds <= 120 ? 30 : 45;
        return "本集目标时长为 " + episodeSeconds + " 秒（约 " + formatMinutes(episodeSeconds) + "）。"
                + "按每场 " + minSceneSec + "-" + maxSceneSec + " 秒编排，本集应拆分为 "
                + minimumSceneCount + "-" + maximumSceneCount + " 场；同一时空下连续发生的动作与对白应合并在同一场内写饱满（每场通常包含 4-8 个动作/对白块），"
                + "严禁把连续冲突拆成只有一两句话的碎片场次。"
                + "每场必须写清 sceneGoal（本场意图：一句话点明这一场要完成的冲突与叙事推进）、characterIds（出场人物）以及 previousRelation/nextRelation（承上与启下的衔接转场），不得用空洞描写充数。"
                + "同时在 episode.openingHook 中写清本集前3秒强视觉/冲突开场钩子；对白/旁白的传递方式填入 deliveryType（normal/os/vo/phone/broadcast），语气微表情填入 emotionCue，保持 content 为纯净可配音台词。"
                + "全集动作与对白总字数建议在 " + minimumCharacterCount + "-" + maximumCharacterCount + " 字（" + maximumCharacterCount + " 字以内），"
                + "按口播约4字/秒、动作约12字/秒合理分配动静节奏，避免纯站桩对话或干瘪大纲感，确保全部内容能在 "
                + episodeSeconds + " 秒内自然演完。";
    }

    /**
     * 将单集目标时长写回模型生成的草稿JSON，避免模型漏填或改写用户设定的时长。
     *
     * @param draftData 模型返回的结构化草稿
     * @param targetType 草稿目标类型
     * @param episodeSeconds 本次生效的单集目标秒数
     * @param forceOverwrite 用户是否显式指定了本次单集秒数
     */
    static void applyEpisodeDuration(JSONObject draftData, String targetType, int episodeSeconds, boolean forceOverwrite) {
        if (draftData == null || episodeSeconds <= 0) {
            return;
        }
        if ("episodes".equals(targetType)) {
            JSONArray episodes = draftData.getJSONArray("episodes");
            if (episodes == null) {
                return;
            }
            for (int index = 0; index < episodes.size(); index++) {
                JSONObject item = episodes.getJSONObject(index);
                if (item != null && (forceOverwrite || item.getIntValue("targetDurationSeconds") <= 0)) {
                    item.put("targetDurationSeconds", episodeSeconds);
                }
            }
        } else if ("episode".equals(targetType)) {
            JSONObject episode = draftData.getJSONObject("episode");
            if (episode != null && (forceOverwrite || episode.getIntValue("targetDurationSeconds") <= 0)) {
                episode.put("targetDurationSeconds", episodeSeconds);
            }
        }
    }

    /**
     * 将秒数格式化为可读分钟文本。
     *
     * @param seconds 秒数
     * @return 分钟描述
     */
    private static String formatMinutes(int seconds) {
        if (seconds % 60 == 0) {
            return (seconds / 60) + " 分钟";
        }
        return String.format(java.util.Locale.ROOT, "%.1f 分钟", seconds / 60.0);
    }
}
