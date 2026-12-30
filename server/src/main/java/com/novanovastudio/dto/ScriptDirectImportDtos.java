package com.novanovastudio.dto;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 剧本免改编直导预览、校对、AI 行级标注与确认入库接口数据结构。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-21 11:05
 */
public final class ScriptDirectImportDtos {

    /** 禁止实例化数据结构容器。 */
    private ScriptDirectImportDtos() { }

    /** 预览中的人物条目。 */
    public record CharacterDraft(
            /** 稳定人物标识。 */
            String id,
            /** 人物名称。 */
            String name,
            /** 性别/视觉性别特征。 */
            String gender,
            /** 身份标签。 */
            String identity,
            /** 年龄描述。 */
            String age,
            /** 职业描述。 */
            String occupation,
            /** 角色定位。 */
            String roleType,
            /** 性格描述。 */
            String personality,
            /** 外貌描述。 */
            String appearanceDescription,
            /** 背景故事或原稿小传。 */
            String backgroundStory,
            /** 语言风格。 */
            String speechStyle) {
        /** 规范构造器并归一化性别。 */
        @com.alibaba.fastjson2.annotation.JSONCreator
        public CharacterDraft {
            gender = ScriptDtos.Character.normalizeGender(gender);
        }

        /** 兼容不包含 gender 的既有 10 参数构造调用。 */
        public CharacterDraft(
                String id, String name, String identity, String age, String occupation,
                String roleType, String personality, String appearanceDescription,
                String backgroundStory, String speechStyle) {
            this(id, name, "", identity, age, occupation, roleType, personality,
                    appearanceDescription, backgroundStory, speechStyle);
        }
    }

    /** 预览中的地点条目。 */
    public record LocationDraft(
            /** 稳定地点标识。 */
            String id,
            /** 地点名称。 */
            String name,
            /** 常见时间。 */
            String defaultTime,
            /** 氛围描述。 */
            String atmosphere,
            /** 空间用途。 */
            String spacePurpose) { }

    /** 预览中的正文块条目。 */
    public record BlockDraft(
            /** 稳定正文块标识。 */
            String id,
            /** 块类型：action / dialogue / narration / transition。 */
            String blockType,
            /** 绑定的人物标识（仅 dialogue 可填）。 */
            String characterId,
            /** 冗余人物名，便于前端显示与校对。 */
            String characterName,
            /** 逐字保留的正文内容。 */
            String content,
            /** 在规范化原文中的起始行号（1起，包含）。 */
            int startLine,
            /** 在规范化原文中的结束行号（1起，包含）。 */
            int endLine,
            /** 是否需要人工核对。 */
            boolean needsReview,
            /** 识别来源：rule / ai / manual。 */
            String sourceMethod) { }

    /** 预览中的场次条目。 */
    public record SceneDraft(
            /** 稳定场次标识。 */
            String id,
            /** 原稿场号（如 1-1、第1场）。 */
            String sceneCode,
            /** 场次标题。 */
            String title,
            /** 绑定的地点标识。 */
            String locationId,
            /** 地点名称。 */
            String locationName,
            /** 内外景：interior / exterior / mixed。 */
            String interiorExterior,
            /** 时间描述。 */
            String timeDescription,
            /** 场次摘要。 */
            String actionSummary,
            /** 起始行号（1起，包含）。 */
            int startLine,
            /** 结束行号（1起，包含）。 */
            int endLine,
            /** 是否需要人工核对。 */
            boolean needsReview,
            /** 识别来源：rule / ai / manual。 */
            String sourceMethod,
            /** 本场出场人物标识列表。 */
            List<String> characterIds,
            /** 场次正文块列表。 */
            List<BlockDraft> blocks) { }

    /** 预览中的分集条目。 */
    public record EpisodeDraft(
            /** 稳定分集标识。 */
            String id,
            /** 集号（1起）。 */
            int episodeNumber,
            /** 分集标题。 */
            String title,
            /** 分集梗概或摘要。 */
            String summary,
            /** 起始行号（1起，包含）。 */
            int startLine,
            /** 结束行号（1起，包含）。 */
            int endLine,
            /** 场次数量。 */
            int sceneCount,
            /** 正文块数量。 */
            int blockCount,
            /** 待核对正文块数量。 */
            int reviewCount,
            /** 是否建议 AI 智能识别。 */
            boolean needsAiReview,
            /** 识别来源：rule / ai / manual。 */
            String sourceMethod,
            /** 场次列表。 */
            List<SceneDraft> scenes) { }

    /** 从原稿头部提取或由 AI 补全的项目概览元信息。 */
    public record HeaderMeta(
            /** 剧名或项目名。 */
            String title,
            /** 一句话梗概。 */
            String logline,
            /** 故事简介。 */
            String synopsis,
            /** 题材类型。 */
            String genre,
            /** 叙事风格。 */
            String narrativeStyle) { }

    /** 原文识别覆盖率与规模统计。 */
    public record CoverageStats(
            /** 原文总行数。 */
            int totalLines,
            /** 非空行数。 */
            int nonEmptyLines,
            /** 规则或 AI 已明确归类的非空行数。 */
            int classifiedLines,
            /** 待人工核对的正文块数。 */
            int reviewLines,
            /** 分集总数。 */
            int episodeCount,
            /** 场次总数。 */
            int sceneCount,
            /** 正文块总数。 */
            int blockCount,
            /** 去重人物数。 */
            int characterCount,
            /** 去重地点数。 */
            int locationCount,
            /** 明确归类覆盖率（0~100）。 */
            double coverageRate) { }

    /** 直导预览完整快照。 */
    public record Preview(
            /** 原文文档标识。 */
            String documentId,
            /** 剧本项目标识。 */
            String projectId,
            /** 原始文件名。 */
            String fileName,
            /** 导入模式（direct）。 */
            String importMode,
            /** 直导状态：ready / confirmed。 */
            String status,
            /** 预览修订号（乐观锁）。 */
            long revision,
            /** 对应的原文修订号。 */
            long sourceRevision,
            /** 非致命提示信息。 */
            String warning,
            /** 项目头部信息。 */
            HeaderMeta header,
            /** 覆盖率统计。 */
            CoverageStats stats,
            /** 汇总去重的人物列表。 */
            List<CharacterDraft> characters,
            /** 汇总去重的地点列表。 */
            List<LocationDraft> locations,
            /** 分集结构列表。 */
            List<EpisodeDraft> episodes,
            /** 最近一次确认写入正式剧本的时间。 */
            OffsetDateTime confirmedAt) { }

    /** AI 行级结构标注模型返回的单个片段（仅含行号与标签，禁止返回改写正文）。 */
    public record AiTagSegment(
            /** 起始行号（批内1起，包含）。 */
            int startLine,
            /** 结束行号（批内1起，包含）。 */
            int endLine,
            /** 类型：episode / scene / action / dialogue / narration / transition / meta。 */
            String kind,
            /** 场次或分集标题（可选）。 */
            String title,
            /** 场次内外景：interior / exterior / mixed。 */
            String interiorExterior,
            /** 场次时间描述。 */
            String timeDescription,
            /** 场次地点名称。 */
            String locationName,
            /** 对白说话人名称（仅 dialogue）。 */
            String speaker) { }

    /** AI 行级结构标注结果。 */
    public record AiTagResult(List<AiTagSegment> segments) { }

    /** AI 补全设定返回的单个人物补全。 */
    public record EnrichedCharacter(
            /** 批内短序号（c1、c2...）。 */
            String ref,
            /** 性别/视觉性别特征（male/female/masculine/feminine/androgynous/none 或空串）。 */
            String gender,
            /** 身份。 */
            String identity,
            /** 年龄。 */
            String age,
            /** 职业。 */
            String occupation,
            /** 角色定位。 */
            String roleType,
            /** 性格。 */
            String personality,
            /** 外貌描述。 */
            String appearanceDescription,
            /** 背景故事。 */
            String backgroundStory,
            /** 语言风格。 */
            String speechStyle) {
        /** 规范构造器并归一化性别。 */
        @com.alibaba.fastjson2.annotation.JSONCreator
        public EnrichedCharacter {
            gender = ScriptDtos.Character.normalizeGender(gender);
        }

        /** 兼容不包含 gender 的既有 9 参数构造调用。 */
        public EnrichedCharacter(
                String ref, String identity, String age, String occupation, String roleType,
                String personality, String appearanceDescription, String backgroundStory, String speechStyle) {
            this(ref, "", identity, age, occupation, roleType, personality,
                    appearanceDescription, backgroundStory, speechStyle);
        }
    }

    /** AI 补全设定返回的单个地点补全。 */
    public record EnrichedLocation(
            /** 批内短序号（l1、l2...）。 */
            String ref,
            /** 常见时间。 */
            String defaultTime,
            /** 氛围描述。 */
            String atmosphere,
            /** 空间用途。 */
            String spacePurpose) { }

    /** AI 补全设定返回的单集摘要补全。 */
    public record EnrichedEpisode(
            /** 批内短序号（ep1、ep2...）。 */
            String ref,
            /** 分集摘要。 */
            String summary) { }

    /** AI 补全设定与梗概结构化输出。 */
    public record AiEnrichOutput(
            /** 一句话梗概。 */
            String logline,
            /** 故事简介。 */
            String synopsis,
            /** 题材类型。 */
            String genre,
            /** 叙事风格。 */
            String narrativeStyle,
            /** 人物设定补全。 */
            List<EnrichedCharacter> characters,
            /** 地点设定补全。 */
            List<EnrichedLocation> locations,
            /** 分集摘要补全。 */
            List<EnrichedEpisode> episodes) { }

    /** 仅携带项目标识的请求。 */
    public record ProjectRequest(String projectId) { }

    /** 重新规则解析请求。 */
    public record ReparseRequest(String projectId, long expectedRevision) { }

    /** 保存人工校对后的预览请求。 */
    public record SavePreviewRequest(String projectId, long expectedRevision, Preview preview) { }

    /** AI 行级智能识别报价或执行请求。 */
    public record AiRecognizeRequest(String projectId, long expectedRevision, List<String> episodeIds, String model) { }

    /** AI 行级智能识别免费报价响应。 */
    public record AiRecognizeQuote(long revision, int episodeCount, int lineCount, String model,
                                   TextBillingConfiguration billingConfiguration, TokenCostEstimate costEstimate) { }

    /** AI 行级智能识别执行响应。 */
    public record AiRecognizeResponse(Preview preview, TokenUsageSummary tokenUsage, int updatedEpisodes) { }

    /** AI 补全设定与梗概报价或执行请求。 */
    public record AiEnrichRequest(String projectId, long expectedRevision, String model) { }

    /** AI 补全设定与梗概免费报价响应。 */
    public record AiEnrichQuote(long revision, int episodeCount, int characterCount, int locationCount, String model,
                                TextBillingConfiguration billingConfiguration, TokenCostEstimate costEstimate) { }

    /** AI 补全设定与梗概执行响应。 */
    public record AiEnrichResponse(Preview preview, TokenUsageSummary tokenUsage) { }

    /** 确认写入正式剧本请求。 */
    public record ConfirmRequest(String projectId, long expectedRevision) { }

    /** 确认写入正式剧本结果。 */
    public record ConfirmResult(long projectRevision, String stage, int completionRate, int episodeCount,
                                int sceneCount, int blockCount, int characterCount, int locationCount,
                                long directImportRevision) { }
}
