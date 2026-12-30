package com.novanovastudio.service;

import com.alibaba.fastjson2.JSONArray;
import com.alibaba.fastjson2.JSONObject;
import com.novanovastudio.dto.ScriptDtos;
import com.novanovastudio.dto.StoryBibleDtos;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.util.StringUtils;

/**
 * 统一的剧本单集/局部正文写作上下文构造器。
 * <p>
 * 解决写正文时“设定失明”（仅传 {@code id+name}、清空人物关系与世界观）与“跨集断片”问题，
 * 同时严格遵守两项硬约束：
 * <ol>
 *   <li>容量安全：仅对召回的本集核心人物（≤20）和地点（≤12）填充字段级截断表演卡，未召回实体在全量引用模式下保留 {@code {id, name}}；</li>
 *   <li>免疫 {@link ScriptDraftReferences} 递归崩溃：{@code characterRelations} 与 {@code previousEpisodeContext} 采用纯展示结构，
 *       严禁包含 {@code characterId/characterIds/sourceCharacterId/targetCharacterId/locationId} 键名；
 *       {@code confirmedFacts} 去除 36 位事实 UUID，改为 {@code factRef: "f1".."fN"}。</li>
 * </ol>
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 12:10
 */
final class EpisodeWritingContextBuilder {

    /** 展开完整表演卡的核心人物上限。 */
    static final int MAX_DETAILED_CHARACTERS = 20;
    /** 展开详细设定的核心地点上限。 */
    static final int MAX_DETAILED_LOCATIONS = 12;
    /** 注入的人物关系上限。 */
    static final int MAX_RELATIONS = 20;
    /** 注入的世界观条目上限。 */
    static final int MAX_WORLD_ITEMS = 12;
    /** 上一集终场正文最大字符预算。 */
    static final int MAX_PREV_EPISODE_CHARS = 2_500;
    /** 小说原著引文最大字符预算。 */
    static final int MAX_SOURCE_EXCERPT_CHARS = 2_500;
    /** 单条原著引文最大字符数。 */
    static final int MAX_SINGLE_EXCERPT_CHARS = 200;

    /** 禁止实例化工具类。 */
    private EpisodeWritingContextBuilder() {
    }

    /**
     * 构建人物上下文列表：召回的核心人物携带紧凑表演卡（≤550 字/人），其余仅保留 {@code {id, name}}。
     *
     * @param all 全量或已收敛的人物列表
     * @param recalledIds 需要展开表演卡的核心人物 ID（有序优先）
     * @return 模型可用的人物视图（真实 UUID，由 {@link ScriptDraftReferences} 统一转换短序号）
     */
    static List<JSONObject> buildCharacterViews(List<ScriptDtos.Character> all, Set<String> recalledIds) {
        if (all == null || all.isEmpty()) {
            return List.of();
        }
        Set<String> detailedIds = new LinkedHashSet<>();
        if (recalledIds != null) {
            for (String id : recalledIds) {
                if (detailedIds.size() >= MAX_DETAILED_CHARACTERS) {
                    break;
                }
                if (StringUtils.hasText(id)) {
                    detailedIds.add(id);
                }
            }
        }
        List<JSONObject> result = new ArrayList<>(all.size());
        for (ScriptDtos.Character character : all) {
            if (detailedIds.contains(character.id())) {
                result.add(detailedCharacterCard(character));
            } else {
                result.add(JSONObject.of("id", character.id(), "name", safe(character.name())));
            }
        }
        return result;
    }

    /**
     * 构建地点上下文列表：召回的核心地点携带紧凑设定卡（≤240 字/地点），其余仅保留 {@code {id, name}}。
     *
     * @param all 全量或已收敛的地点列表
     * @param recalledIds 需要展开设定卡的核心地点 ID
     * @return 模型可用的地点视图（真实 UUID）
     */
    static List<JSONObject> buildLocationViews(List<ScriptDtos.Location> all, Set<String> recalledIds) {
        if (all == null || all.isEmpty()) {
            return List.of();
        }
        Set<String> detailedIds = new LinkedHashSet<>();
        if (recalledIds != null) {
            for (String id : recalledIds) {
                if (detailedIds.size() >= MAX_DETAILED_LOCATIONS) {
                    break;
                }
                if (StringUtils.hasText(id)) {
                    detailedIds.add(id);
                }
            }
        }
        List<JSONObject> result = new ArrayList<>(all.size());
        for (ScriptDtos.Location location : all) {
            if (detailedIds.contains(location.id())) {
                result.add(detailedLocationCard(location));
            } else {
                result.add(JSONObject.of("id", location.id(), "name", safe(location.name())));
            }
        }
        return result;
    }

    /**
     * 构建与本集核心人物相关的纯名称展示关系网（严禁包含 {@code sourceCharacterId/targetCharacterId} 键名）。
     *
     * @param allRelations 项目全部人物关系
     * @param allCharacters 项目全部人物
     * @param recalledCharacterIds 本集核心人物 ID
     * @return 纯展示关系列表
     */
    static List<JSONObject> buildDisplayRelations(List<ScriptDtos.CharacterRelation> allRelations,
                                                  List<ScriptDtos.Character> allCharacters,
                                                  Set<String> recalledCharacterIds) {
        if (allRelations == null || allRelations.isEmpty() || recalledCharacterIds == null || recalledCharacterIds.isEmpty()) {
            return List.of();
        }
        Map<String, String> nameById = new HashMap<>();
        if (allCharacters != null) {
            for (ScriptDtos.Character character : allCharacters) {
                nameById.put(character.id(), safe(character.name()));
            }
        }
        List<JSONObject> result = new ArrayList<>();
        // 优先收录两端都在本集出现的核心冲突关系，再补充单端关联关系。
        List<ScriptDtos.CharacterRelation> ordered = allRelations.stream()
                .filter(rel -> recalledCharacterIds.contains(rel.sourceCharacterId())
                        || recalledCharacterIds.contains(rel.targetCharacterId()))
                .sorted(Comparator.comparingInt((ScriptDtos.CharacterRelation rel) ->
                        (recalledCharacterIds.contains(rel.sourceCharacterId())
                                && recalledCharacterIds.contains(rel.targetCharacterId())) ? 0 : 1)
                        .thenComparingInt(ScriptDtos.CharacterRelation::sortOrder))
                .limit(MAX_RELATIONS)
                .toList();
        for (ScriptDtos.CharacterRelation rel : ordered) {
            String sourceName = nameById.getOrDefault(rel.sourceCharacterId(), "");
            String targetName = nameById.getOrDefault(rel.targetCharacterId(), "");
            if (!StringUtils.hasText(sourceName) || !StringUtils.hasText(targetName)) {
                continue;
            }
            JSONObject item = new JSONObject();
            item.put("sourceName", sourceName);
            item.put("targetName", targetName);
            item.put("relationshipType", safe(rel.relationshipType()));
            item.put("relationshipDirection", safe(rel.relationshipDirection()));
            putIfNotBlank(item, "storyStage", rel.storyStage(), 60);
            putIfNotBlank(item, "conflictDescription", rel.conflictDescription(), 120);
            result.add(item);
        }
        return result;
    }

    /**
     * 构建紧凑世界观上下文（基础时代氛围 + 最多 12 条核心规则/势力）。
     *
     * @param setting 世界观基础设定
     * @param items 世界观条目
     * @return 世界观上下文对象，无内容时返回空对象
     */
    static JSONObject buildWorldContext(ScriptDtos.WorldSetting setting, List<ScriptDtos.WorldItem> items) {
        JSONObject world = new JSONObject();
        if (setting != null) {
            putIfNotBlank(world, "era", setting.era(), 120);
            putIfNotBlank(world, "region", setting.region(), 120);
            putIfNotBlank(world, "overallTone", setting.overallTone(), 200);
            putIfNotBlank(world, "socialBackground", setting.socialBackground(), 260);
        }
        if (items != null && !items.isEmpty()) {
            JSONArray itemArray = new JSONArray();
            for (ScriptDtos.WorldItem item : items.stream().limit(MAX_WORLD_ITEMS).toList()) {
                JSONObject entry = new JSONObject();
                entry.put("itemType", safe(item.itemType()));
                entry.put("name", safe(item.name()));
                putIfNotBlank(entry, "description", item.description(), 150);
                itemArray.add(entry);
            }
            world.put("worldItems", itemArray);
        }
        return world;
    }

    /**
     * 构建上一集纯阅读衔接上下文（严禁包含 {@code characterId/characterIds/locationId} 键名）。
     * <p>
     * 若上一集已有场次正文，截取最后 1~2 场转化为可读台词/动作行（总长 ≤2500 字）；
     * 若上一集尚未生成正文，自动降级为上一集规划 {@code summary/climax/endingHook}。
     *
     * @param previousSummary 上一集摘要
     * @param previousDetail 上一集完整正文，可为空
     * @param allCharacters 项目人物表（仅用于翻译姓名）
     * @param allLocations 项目地点表（仅用于翻译地名）
     * @return 上一集衔接对象，无上一集时返回 null
     */
    static JSONObject buildPreviousEpisodeContext(ScriptDtos.EpisodeSummary previousSummary,
                                                  ScriptDtos.EpisodeDetail previousDetail,
                                                  List<ScriptDtos.Character> allCharacters,
                                                  List<ScriptDtos.Location> allLocations) {
        if (previousSummary == null && previousDetail == null) {
            return null;
        }
        ScriptDtos.EpisodeSummary summary = previousDetail != null ? previousDetail.episode() : previousSummary;
        JSONObject ctx = new JSONObject();
        ctx.put("episodeNumber", summary.episodeNumber());
        ctx.put("title", safe(summary.title()));
        putIfNotBlank(ctx, "endingHook", summary.endingHook(), 240);

        List<ScriptDtos.Scene> scenes = previousDetail == null || previousDetail.scenes() == null
                ? List.of() : previousDetail.scenes();
        boolean hasBody = scenes.stream().anyMatch(scene -> scene.blocks() != null && !scene.blocks().isEmpty());
        if (!hasBody) {
            // 上一集暂无正文时诚实降级为规划摘要，确保批量并发场景也有清晰承接锚点。
            putIfNotBlank(ctx, "summary", summary.summary(), 240);
            putIfNotBlank(ctx, "climax", summary.climax(), 200);
            ctx.put("handoffMode", "planSummaryOnly");
            return ctx;
        }

        Map<String, String> charNames = new HashMap<>();
        if (allCharacters != null) {
            allCharacters.forEach(c -> charNames.put(c.id(), safe(c.name())));
        }
        Map<String, String> locNames = new HashMap<>();
        if (allLocations != null) {
            allLocations.forEach(l -> locNames.put(l.id(), safe(l.name())));
        }

        int from = Math.max(0, scenes.size() - 2);
        List<ScriptDtos.Scene> tail = scenes.subList(from, scenes.size());
        JSONArray endingScenes = new JSONArray();
        int remainingBudget = MAX_PREV_EPISODE_CHARS;
        for (int i = tail.size() - 1; i >= 0 && remainingBudget > 80; i--) {
            ScriptDtos.Scene scene = tail.get(i);
            JSONObject sceneView = new JSONObject();
            sceneView.put("sceneNumber", scene.sceneNumber());
            putIfNotBlank(sceneView, "title", scene.title(), 80);
            if (StringUtils.hasText(scene.locationId())) {
                putIfNotBlank(sceneView, "locationName", locNames.get(scene.locationId()), 60);
            }
            putIfNotBlank(sceneView, "timeDescription", scene.timeDescription(), 40);
            JSONArray lines = new JSONArray();
            List<ScriptDtos.ScriptBlock> blocks = scene.blocks() == null ? List.of() : scene.blocks();
            for (int b = blocks.size() - 1; b >= 0 && remainingBudget > 20; b--) {
                String line = formatReadableBlock(blocks.get(b), charNames);
                if (line.isEmpty()) {
                    continue;
                }
                if (line.length() > remainingBudget) {
                    line = line.substring(0, remainingBudget);
                }
                lines.add(0, line);
                remainingBudget -= line.length();
            }
            sceneView.put("lines", lines);
            endingScenes.add(0, sceneView);
        }
        ctx.put("endingScenes", endingScenes);
        ctx.put("handoffMode", "endingScenes");
        return ctx;
    }

    /**
     * 构建下一集规划预览（仅作铺垫参考，不得提前演完）。
     *
     * @param nextSummary 下一集摘要
     * @return 预览对象，无下一集时返回 null
     */
    static JSONObject buildNextEpisodePreview(ScriptDtos.EpisodeSummary nextSummary) {
        if (nextSummary == null) {
            return null;
        }
        JSONObject next = new JSONObject();
        next.put("episodeNumber", nextSummary.episodeNumber());
        next.put("title", safe(nextSummary.title()));
        putIfNotBlank(next, "openingHook", nextSummary.openingHook(), 200);
        putIfNotBlank(next, "summary", nextSummary.summary(), 200);
        putIfNotBlank(next, "mainConflict", nextSummary.mainConflict(), 150);
        next.put("note", "仅作铺垫参考，不得在本集提前演完");
        return next;
    }

    /**
     * 将本集已确认事实转换为无 36 位 UUID 的短序号视图（{@code factRef: "f1".."fN"}）。
     *
     * @param rawFacts 原始事实 JSONObject 列表
     * @return 去除了数据库 UUID 的事实列表
     */
    static List<JSONObject> stripFactIdsToShortRefs(List<JSONObject> rawFacts) {
        if (rawFacts == null || rawFacts.isEmpty()) {
            return List.of();
        }
        List<JSONObject> out = new ArrayList<>(rawFacts.size());
        for (int index = 0; index < rawFacts.size(); index++) {
            JSONObject src = rawFacts.get(index);
            if (src == null) {
                continue;
            }
            JSONObject copy = new JSONObject(src);
            copy.remove("id");
            copy.put("factRef", "f" + (index + 1));
            out.add(copy);
        }
        return out;
    }

    /**
     * 从本集关联事实的原文引文中，按“含对白引号 → 冲突/高潮关键词 → 顺序”优先级筛选 ≤2500 字的原著引文。
     *
     * @param evidencesByFactName 事实名称到引文列表的映射
     * @return 筛选后的紧凑引文列表
     */
    static List<JSONObject> selectPrioritySourceExcerpts(Map<String, List<StoryBibleDtos.Evidence>> evidencesByFactName) {
        if (evidencesByFactName == null || evidencesByFactName.isEmpty()) {
            return List.of();
        }
        record ScoredQuote(String factName, String quote, int startOffset, int priority) { }
        List<ScoredQuote> candidates = new ArrayList<>();
        Set<String> seenQuotes = new LinkedHashSet<>();
        for (Map.Entry<String, List<StoryBibleDtos.Evidence>> entry : evidencesByFactName.entrySet()) {
            if (entry.getValue() == null) {
                continue;
            }
            for (StoryBibleDtos.Evidence evidence : entry.getValue()) {
                if (evidence == null || !StringUtils.hasText(evidence.quote())) {
                    continue;
                }
                String cleaned = clip(evidence.quote().replaceAll("\\s+", " ").trim(), MAX_SINGLE_EXCERPT_CHARS);
                if (!seenQuotes.add(cleaned)) {
                    continue;
                }
                candidates.add(new ScoredQuote(entry.getKey(), cleaned, evidence.startOffset(), scoreQuote(cleaned)));
            }
        }
        candidates.sort(Comparator.comparingInt(ScoredQuote::priority).reversed()
                .thenComparingInt(ScoredQuote::startOffset));

        List<JSONObject> selected = new ArrayList<>();
        int used = 0;
        for (ScoredQuote candidate : candidates) {
            int cost = candidate.quote().length() + candidate.factName().length() + 8;
            if (used + cost > MAX_SOURCE_EXCERPT_CHARS) {
                continue;
            }
            selected.add(JSONObject.of("fact", candidate.factName(), "quote", candidate.quote()));
            used += cost;
            if (selected.size() >= 18) {
                break;
            }
        }
        return selected;
    }

    /**
     * 按分集规划文本、已有场次引用与事实参与者召回本集核心人物 ID（保持原顺序，最多 20 人）。
     */
    static Set<String> recallCoreCharacterIds(ScriptDtos.EpisodeDetail target,
                                              List<ScriptDtos.Character> allCharacters,
                                              Set<String> extraNames) {
        Set<String> recalled = new LinkedHashSet<>();
        if (allCharacters == null || allCharacters.isEmpty()) {
            return recalled;
        }
        if (target != null && target.scenes() != null) {
            for (ScriptDtos.Scene scene : target.scenes()) {
                if (scene.characterIds() != null) {
                    recalled.addAll(scene.characterIds());
                }
                if (scene.blocks() != null) {
                    for (ScriptDtos.ScriptBlock block : scene.blocks()) {
                        if (StringUtils.hasText(block.characterId())) {
                            recalled.add(block.characterId());
                        }
                    }
                }
            }
        }
        String text = episodePlanningText(target == null ? null : target.episode());
        for (ScriptDtos.Character character : allCharacters) {
            if (recalled.size() >= MAX_DETAILED_CHARACTERS) {
                break;
            }
            String name = safe(character.name());
            if (name.length() >= 2 && (text.contains(name)
                    || (extraNames != null && extraNames.stream().anyMatch(n -> n.equals(name) || n.contains(name) || name.contains(n))))) {
                recalled.add(character.id());
            }
        }
        // 实在没召回到时，取项目排名前 8 的主要角色，避免主角丢失表演卡。
        if (recalled.isEmpty()) {
            allCharacters.stream().limit(8).map(ScriptDtos.Character::id).forEach(recalled::add);
        }
        return recalled;
    }

    /**
     * 按分集规划文本、已有场次引用与事实地点召回本集核心地点 ID（最多 12 个）。
     */
    static Set<String> recallCoreLocationIds(ScriptDtos.EpisodeDetail target,
                                             List<ScriptDtos.Location> allLocations,
                                             Set<String> extraNames) {
        Set<String> recalled = new LinkedHashSet<>();
        if (allLocations == null || allLocations.isEmpty()) {
            return recalled;
        }
        if (target != null && target.scenes() != null) {
            for (ScriptDtos.Scene scene : target.scenes()) {
                if (StringUtils.hasText(scene.locationId())) {
                    recalled.add(scene.locationId());
                }
            }
        }
        String text = episodePlanningText(target == null ? null : target.episode());
        for (ScriptDtos.Location location : allLocations) {
            if (recalled.size() >= MAX_DETAILED_LOCATIONS) {
                break;
            }
            String name = safe(location.name());
            if (name.length() >= 2 && (text.contains(name)
                    || (extraNames != null && extraNames.stream().anyMatch(n -> n.equals(name) || n.contains(name) || name.contains(n))))) {
                recalled.add(location.id());
            }
        }
        return recalled;
    }

    /** 根据当前集号在项目分集列表中查找上一集与下一集摘要。 */
    static ScriptDtos.EpisodeSummary[] findAdjacentSummaries(List<ScriptDtos.EpisodeSummary> episodes,
                                                             String currentEpisodeId) {
        if (episodes == null || episodes.isEmpty() || !StringUtils.hasText(currentEpisodeId)) {
            return new ScriptDtos.EpisodeSummary[]{null, null};
        }
        for (int i = 0; i < episodes.size(); i++) {
            if (currentEpisodeId.equals(episodes.get(i).id())) {
                ScriptDtos.EpisodeSummary prev = i > 0 ? episodes.get(i - 1) : null;
                ScriptDtos.EpisodeSummary next = i + 1 < episodes.size() ? episodes.get(i + 1) : null;
                return new ScriptDtos.EpisodeSummary[]{prev, next};
            }
        }
        return new ScriptDtos.EpisodeSummary[]{null, null};
    }

    private static JSONObject detailedCharacterCard(ScriptDtos.Character c) {
        JSONObject card = new JSONObject();
        card.put("id", c.id());
        card.put("name", safe(c.name()));
        putIfNotBlank(card, "gender", ScriptDtos.Character.genderVisualLabel(c.gender()), 40);
        putIfNotBlank(card, "roleType", c.roleType(), 40);
        putIfNotBlank(card, "identity", c.identity(), 80);
        putIfNotBlank(card, "age", c.age(), 24);
        putIfNotBlank(card, "occupation", c.occupation(), 40);
        putIfNotBlank(card, "personality", c.personality(), 100);
        putIfNotBlank(card, "speechStyle", c.speechStyle(), 100);
        putIfNotBlank(card, "habits", c.habits(), 80);
        putIfNotBlank(card, "goal", c.goal(), 80);
        putIfNotBlank(card, "fear", c.fear(), 60);
        putIfNotBlank(card, "appearanceDescription", c.appearanceDescription(), 80);
        putIfNotBlank(card, "characterArc", c.characterArc(), 80);
        return card;
    }

    private static JSONObject detailedLocationCard(ScriptDtos.Location l) {
        JSONObject card = new JSONObject();
        card.put("id", l.id());
        card.put("name", safe(l.name()));
        putIfNotBlank(card, "spacePurpose", l.spacePurpose(), 60);
        putIfNotBlank(card, "defaultTime", l.defaultTime(), 24);
        putIfNotBlank(card, "weather", l.weather(), 24);
        putIfNotBlank(card, "atmosphere", l.atmosphere(), 80);
        putIfNotBlank(card, "keyObjects", l.keyObjects(), 80);
        return card;
    }

    private static String formatReadableBlock(ScriptDtos.ScriptBlock block, Map<String, String> charNames) {
        String content = safe(block.content());
        if (content.isEmpty()) {
            return "";
        }
        return switch (safe(block.blockType())) {
            case "dialogue" -> {
                String speaker = charNames.getOrDefault(block.characterId(), "角色");
                String delivery = ScriptDtos.ScriptBlock.normalizeDeliveryType(block.deliveryType());
                String tag = "normal".equals(delivery) ? "" : "/" + delivery.toUpperCase(java.util.Locale.ROOT);
                String cue = StringUtils.hasText(block.emotionCue()) ? "/" + clip(block.emotionCue().trim(), 24) : "";
                yield "[对白·" + speaker + tag + cue + "] " + content;
            }
            case "narration" -> "[旁白] " + content;
            case "transition" -> "[转场] " + content;
            default -> "[动作] " + content;
        };
    }

    private static int scoreQuote(String quote) {
        int score = 0;
        if (quote.contains("“") || quote.contains("「") || quote.contains("\"")) {
            score += 3;
        }
        if (quote.matches(".*(真相|秘密|背叛|死|杀|滚|离婚|退婚|赌约|跪下|血|冷笑|震惊|警告|威胁|爆发|决裂).*")) {
            score += 2;
        }
        if (quote.contains("！") || quote.contains("？")) {
            score += 1;
        }
        return score;
    }

    private static String episodePlanningText(ScriptDtos.EpisodeSummary episode) {
        if (episode == null) {
            return "";
        }
        return safe(episode.title()) + "\n" + safe(episode.summary()) + "\n"
                + safe(episode.openingHook()) + "\n" + safe(episode.keyEvents()) + "\n"
                + safe(episode.mainConflict()) + "\n" + safe(episode.climax()) + "\n"
                + safe(episode.endingHook());
    }

    private static void putIfNotBlank(JSONObject obj, String key, String value, int maxChars) {
        if (StringUtils.hasText(value)) {
            obj.put(key, clip(value.trim(), maxChars));
        }
    }

    private static String clip(String text, int maxChars) {
        return text.length() <= maxChars ? text : text.substring(0, maxChars);
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }
}
