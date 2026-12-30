package com.novanovastudio.agent;

import com.novanovastudio.service.PromptTemplateType;
import com.novanovastudio.service.SystemPromptTemplateService;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.middleware.MiddlewareBase;
import io.agentscope.core.model.Model;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 固定主Agent、图片子Agent和视频子Agent工厂。
 * <p>每次请求创建独立ReActAgent实例，避免不同会话共享Agent运行状态。</p>
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-07-23 00:00
 */
@Component
@RequiredArgsConstructor
public class AgentScopeAgentFactory {

    /** 分镜 Agent 无状态流式旁路观测中间件。 */
    private static final StoryboardStreamMiddleware STORYBOARD_STREAM_MIDDLEWARE = new StoryboardStreamMiddleware();

    /** Prompt模板服务 */
    private final SystemPromptTemplateService promptService;
    /** 主Agent思考事件中间件 */
    private final AgentThinkingEventMiddleware thinkingEventMiddleware;
    /** 创作对话回复流中间件 */
    private final CreationReplyStreamMiddleware creationReplyStreamMiddleware;

    /**
     * 创建主Agent。
     *
     * @param model AgentScope文本模型
     * @return ReActAgent 主Agent
     */
    public ReActAgent mainAgent(Model model) {
        return mainAgent(model, null);
    }

    /**
     * 创建主Agent，可追加技能流程系统提示词。
     *
     * @param model AgentScope文本模型
     * @param extraSystemPrompt String 追加到主Agent系统提示词末尾的技能流程指令，可为空
     * @return ReActAgent 主Agent
     */
    public ReActAgent mainAgent(Model model, String extraSystemPrompt) {
        String prompt = promptService.get(PromptTemplateType.AGENT_MAIN) + "\n\n" + promptService.get(PromptTemplateType.AGENT_USER_ACTIONS);
        if (StringUtils.hasText(extraSystemPrompt)) {
            prompt = prompt + "\n\n" + extraSystemPrompt;
        }
        return build("main-agent", prompt, model,
                "只能返回 CreationPlan 结构化结果，不得调用工具。", true, creationReplyStreamMiddleware);
    }

    /**
     * 创建主Agent失败恢复模式实例。
     *
     * @param model AgentScope文本模型
     * @return ReActAgent 主Agent恢复模式实例
     */
    public ReActAgent recoveryAgent(Model model) {
        return build("main-agent-recovery", promptService.get(PromptTemplateType.AGENT_RECOVERY), model,
                "只能返回 CreationRecoveryPlan 结构化结果，不得调用工具或重新规划任务。", true);
    }

    /**
     * 创建固定图片子Agent。
     *
     * @param model AgentScope文本模型
     * @return ReActAgent 图片子Agent
     */
    public ReActAgent imageAgent(Model model) {
        return build("image-specialist-agent", promptService.get(PromptTemplateType.AGENT_IMAGE), model,
                "只返回 SpecialistAgentResult；只能选择 KEEP 或 OPTIMIZE，不得调用生成工具。", false);
    }

    /**
     * 创建固定视频子Agent。
     *
     * @param model AgentScope文本模型
     * @return ReActAgent 视频子Agent
     */
    public ReActAgent videoAgent(Model model) {
        return build("video-specialist-agent", promptService.get(PromptTemplateType.AGENT_VIDEO), model,
                "只返回 SpecialistAgentResult；只能选择 KEEP 或 OPTIMIZE，不得调用生成工具。", false);
    }

    /**
     * 创建分镜脚本Agent。
     *
     * @param model Model 用户明确选择的文本模型
     * @return ReActAgent 分镜脚本Agent
     */
    public ReActAgent storyboardAgent(Model model) {
        return build("storyboard-agent", promptService.get(PromptTemplateType.AGENT_STORYBOARD), model,
                "只能通过框架要求的结构化输出提交当前请求对应的分镜结果；除该机制外不得调用业务工具、不得解释或输出额外文本。",
                false, STORYBOARD_STREAM_MIDDLEWARE);
    }

    /**
     * 创建专职分镜拆分 Agent（剥离提示词合成章节以减少无关系统 Token 并消除规则冲突）。
     *
     * @param model Model 用户明确选择的文本模型
     * @return ReActAgent 拆镜专用 Agent
     */
    public ReActAgent storyboardSplitAgent(Model model) {
        String raw = promptService.get(PromptTemplateType.AGENT_STORYBOARD);
        int composeIdx = raw.indexOf("\n合成提示词时：");
        String splitPrompt = composeIdx > 0 ? raw.substring(0, composeIdx).trim() : raw;
        return build("storyboard-split-agent", splitPrompt, model,
                "只能通过框架要求的结构化输出提交拆镜结果；除该机制外不得调用业务工具、不得解释或输出额外文本。",
                false, STORYBOARD_STREAM_MIDDLEWARE);
    }

    /**
     * 创建专职最终视频提示词合成 Agent（仅保留提示词合成规则，补充批内短序号、邻镜衔接、画幅/时代及微调模式规范）。
     *
     * @param model Model 用户明确选择的文本模型
     * @return ReActAgent 提示词合成专用 Agent
     */
    public ReActAgent storyboardPromptAgent(Model model) {
        String raw = promptService.get(PromptTemplateType.AGENT_STORYBOARD);
        int splitIdx = raw.indexOf("\n生成分镜时：");
        int composeIdx = raw.indexOf("\n合成提示词时：");
        String header = splitIdx > 0 ? raw.substring(0, splitIdx).trim() : "";
        String composeSection = composeIdx >= 0 ? raw.substring(composeIdx + 1).trim() : raw;
        String extra = """

                补充执行约定：
                - 输入 `shots[].id` 可能是批内短序号（如 `s1`、`s2`），返回 `prompts[].shotId` 时请原样回填对应短序号，绝不要编造 UUID。
                - 若输入包含 `aspectRatio`（如 9:16 竖屏 / 16:9 横屏）或 `eraAtmosphere`（时代氛围），请在构图调度与环境光影中自然贯彻。
                - 若输入包含 `actionDescription` 或 `composition`，请将其动作细节与构图意图融入时间轴，不可忽略。
                - 若输入包含 `adjacentContext`（带同场/跨场标识的上一镜/下一镜摘要），请合理衔接服装状态、人物站位、道具归属、视线、动作起落点与光影基调，但不得将邻镜剧情搬入当前镜头。
                - 若镜头包含 `screenTextCallout`（画面花字提示），严禁要求视频模型在画面内直接生成成段文字；该信息交由后期花字轨渲染，请在构图上方自然留出安全区并聚焦高辨识视觉符号与人物反应。
                - 若输入 `mode` 为 `refine` 且提供了 `existingPrompt`，请以 `existingPrompt` 为底稿，仅按 `instruction` 中的导演修改意见做定向微调，保留满意的其余段落与参考图引用。
                - 若输入 `audioStrategy` 为 `silentWithLipSync`，表示项目已配置独立配音轨，请在 `【声音设计】` 中写明「无背景音乐，保留低环境音，无需生成人声」；仅画面内可见角色开口对白时保留自然口型表演，若为 OS/内心独白/旁白/画外音则明确人物闭口不张嘴、不做口型表演。
                - 若输入 `retryHint` 非空，说明上一轮输出未通过校验，请严格按照该提示修正后再提交。
                - 建议字数预算：≤10 秒镜头控制在 250~500 字，10~15 秒控制在 450~800 字，避免冗长堆砌稀释模型注意力。
                """;
        String prompt = (header.isEmpty() ? "" : header + "\n\n") + composeSection + extra;
        return build("storyboard-prompt-agent", prompt, model,
                "只能通过框架要求的结构化输出提交 prompts 结果；除该机制外不得调用业务工具、不得解释或输出额外文本。",
                false, STORYBOARD_STREAM_MIDDLEWARE);
    }

    /**
     * 创建剧本创作Agent。
     *
     * @param model Model 用户明确选择的文本模型
     * @return ReActAgent 剧本创作Agent
     */
    public ReActAgent scriptAgent(Model model) {
        return scriptAgentWithExtra(model, "script-agent", "");
    }

    /**
     * 创建剧本架构师 Agent（概览、大纲、世界观、分集规划、全书策略与取舍）。
     *
     * @param model Model 文本模型
     * @param craftPrompt String 角色工艺提示词
     * @param skillPrompt String 可选技能提示词
     * @return ReActAgent 架构师 Agent
     */
    public ReActAgent scriptArchitectAgent(Model model, String craftPrompt, String skillPrompt) {
        return scriptAgentWithExtra(model, "script-architect-agent", mergePromptSections(craftPrompt, skillPrompt));
    }

    /**
     * 创建剧本人物设计师 Agent（人物与关系）。
     *
     * @param model Model 文本模型
     * @param craftPrompt String 角色工艺提示词
     * @param skillPrompt String 可选技能提示词
     * @return ReActAgent 人物设计师 Agent
     */
    public ReActAgent scriptCharacterAgent(Model model, String craftPrompt, String skillPrompt) {
        return scriptAgentWithExtra(model, "script-character-agent", mergePromptSections(craftPrompt, skillPrompt));
    }

    /**
     * 创建剧本主笔编剧 Agent（单集与逐集正文）。
     *
     * @param model Model 文本模型
     * @param craftPrompt String 角色工艺提示词
     * @param skillPrompt String 可选技能提示词
     * @return ReActAgent 主笔编剧 Agent
     */
    public ReActAgent scriptWriterAgent(Model model, String craftPrompt, String skillPrompt) {
        return scriptAgentWithExtra(model, "script-writer-agent", mergePromptSections(craftPrompt, skillPrompt));
    }

    /**
     * 创建剧本局部精修 Agent（14 项优化动作专属技法）。
     *
     * @param model Model 文本模型
     * @param actionGuide String 当前动作精修技法
     * @param skillPrompt String 可选技能提示词
     * @return ReActAgent 精修 Agent
     */
    public ReActAgent scriptRefinerAgent(Model model, String actionGuide, String skillPrompt) {
        return scriptAgentWithExtra(model, "script-refiner-agent", mergePromptSections(actionGuide, skillPrompt));
    }

    /** 以可配置的 agent-script.md 为底座叠加角色工艺与技能提示词，兼容管理员自定义文件。 */
    private ReActAgent scriptAgentWithExtra(Model model, String agentName, String extraPrompt) {
        String base = promptService.get(PromptTemplateType.AGENT_SCRIPT);
        String combined = (extraPrompt == null || extraPrompt.isBlank()) ? base : base + "\n\n" + extraPrompt.trim();
        return build(agentName, combined, model,
                "若当前请求提供 generate_response 工具，必须通过该工具提交剧本结构化结果，并将结果对象放入 response 参数。"
                        + "未提供该工具时，按请求指定的原生结构化输出模式提交。不得调用其他工具、输出解释或额外文本。", false);
    }

    /** 合并可选提示词段落，跳过空白段。 */
    private String mergePromptSections(String primary, String secondary) {
        StringBuilder builder = new StringBuilder();
        if (primary != null && !primary.isBlank()) {
            builder.append(primary.trim());
        }
        if (secondary != null && !secondary.isBlank()) {
            if (!builder.isEmpty()) {
                builder.append("\n\n");
            }
            builder.append(secondary.trim());
        }
        return builder.toString();
    }

    /**
     * 创建故事知识库分析Agent。
     *
     * @param model Model 用户明确选择的文本模型
     * @return ReActAgent 故事知识库分析Agent
     */
    public ReActAgent storyBibleAgent(Model model) {
        return build("story-bible-agent", promptService.get(PromptTemplateType.AGENT_STORY_BIBLE), model,
                "只能返回当前请求对应的故事知识库结构化结果，不得调用工具、解释或输出额外文本；证据必须逐字摘自输入原文。", false);
    }

    /**
     * 创建小说章节目录识别Agent，仅根据提取出的短行候选列表筛选真正的章节标题。
     *
     * @param model Model 用户选择的文本模型
     * @return ReActAgent 章节目录识别Agent
     */
    public ReActAgent chapterDetectAgent(Model model) {
        String prompt = """
                你是小说章节目录识别专家。输入包含从小说原文中提取的候选短行列表（每行包含 id 和 text）。
                请判断哪些候选行是真正的小说章节、卷、回、序章、楔子、尾声或番外标题，过滤掉试读声明、广告、作者感言、正文中偶发的短句或对话。
                只返回属于章节标题的候选行 id 列表（按原文顺序升序排列）；如果原文确实没有章节标题，返回空列表。
                """;
        return build("chapter-detect-agent", prompt, model,
                "只能返回结构化结果，不得调用工具、不得解释或输出额外文本。", false);
    }

    /**
     * 创建剧本免改编直导的行级结构标注Agent，仅返回批内行号范围与结构标签，严禁改写或转抄正文。
     *
     * @param model Model 用户选择的文本模型
     * @return ReActAgent 剧本行级结构标注Agent
     */
    public ReActAgent scriptDirectImportTagAgent(Model model) {
        String prompt = """
                你是专业剧本结构标注助手。你的唯一任务是对输入的剧本行列表进行逐行结构分类，**严禁改写、润色、删减或重抄正文**。
                输入格式为 {"lines":[{"lineNo":1,"text":"..."}]}，lineNo 是批内从 1 开始连续递增的整数。
                你必须返回 segments 数组，每个元素包含：
                - startLine / endLine：批内行号（1起，包含首尾），必须覆盖所有非空剧本行，不得跳过或编造行号；
                - kind：仅允许 episode（分集标题）、scene（场次标题）、action（动作/舞台描写）、dialogue（对白）、narration（无角色旁白/解说）、transition（转场/黑场/闪回/字幕卡）、meta（出场人物/纯场次说明等元数据）；
                - title：仅 episode/scene 填写简短标题，其余留空；
                - interiorExterior：仅 scene 填写 interior / exterior / mixed，其余留空；
                - timeDescription：仅 scene 填写时间（如 日、夜、黄昏），其余留空；
                - locationName：仅 scene 填写地点名称，其余留空；
                - speaker：仅 dialogue 填写说话人姓名（不包含括号情绪或OS/VO标记），其余留空。
                分类规则：
                1. 带角色名的 OS / VO / 画外音 / 电话台词（如「林知夏（OS）：……」）必须标为 dialogue，speaker 填「林知夏」，以便下游配音保留说话人（入库时会自动从括号修饰提取 deliveryType 与 emotionCue）；
                2. 没有具体说话人的「旁白：……」「画外音：……」标为 narration，speaker 留空；
                3. 「【本集结束】」「[本集完]」「剧名：…」「集数：…」「本集标题：…」「出场人物：…」等边界/元信息行标为 meta；
                4. 同一角色连续跨行的对白可合并为一个 dialogue 片段，但不要跨越场次或说话人；
                5. 绝不输出任何正文内容字段，服务端会按行号直接从原稿逐字切片。
                """;
        return build("script-direct-import-tag-agent", prompt, model,
                "只能返回 ScriptDirectImportDtos.AiTagResult 结构化结果，不得调用工具、不得解释或输出额外文本。", false);
    }

    /**
     * 创建剧本直导设定补全Agent，仅基于已解析的剧本摘要补全概览、人物与地点描述及分集摘要，绝不改动正文。
     *
     * @param model Model 用户选择的文本模型
     * @return ReActAgent 剧本设定补全Agent
     */
    public ReActAgent scriptDirectImportEnrichAgent(Model model) {
        String prompt = """
                你是专业剧本资料整理助手。请严格基于输入的已解析剧本摘要，补全故事概览、人物/地点文字设定及每集简短摘要。
                核心规则：
                1. 所有引用必须逐字使用输入给出的批内短序号（人物 c1..cN，地点 l1..lN，分集 ep1..epN），禁止编造或输出数据库 UUID；
                2. 只提炼输入剧本中能核实的信息，不要凭空编造未出现的关键设定或情节；没有依据的字段留空字符串；
                3. characters[].gender 必须从 male（男）、female（女）、masculine（偏男性特征）、feminine（偏女性特征）、androgynous（中性）、none（无性别）中选择，依据称谓、代词与剧本线索推断，完全无法判断时填空字符串；
                4. 不得修改或重写任何剧本文本；
                5. 仅返回结构化结果，字段保持简明中文、可直接用于剧本工作台和漫剧下游。
                """;
        return build("script-direct-import-enrich-agent", prompt, model,
                "只能返回 ScriptDirectImportDtos.AiEnrichOutput 结构化结果，不得调用工具、不得解释或输出额外文本。", false);
    }

    /**
     * 创建视频技能工作流对话Agent，负责多轮理解意图并起草阶段提示词。
     *
     * @param model Model 用户明确选择的文本模型
     * @param conversationPrompt String 工作流定义提供的对话系统提示词
     * @return ReActAgent 工作流对话Agent
     */
    public ReActAgent workflowConversationAgent(Model model, String conversationPrompt) {
        return build("workflow-conversation-agent", conversationPrompt + "\n\n" + promptService.get(PromptTemplateType.AGENT_USER_ACTIONS), model,
                "只能返回 VideoWorkflowConversationTurn 结构化结果，不得调用工具，不得创建生成任务。", true, creationReplyStreamMiddleware);
    }

    /**
     * 创建漫剧制片助手Agent，负责理解当前分集与镜头上下文、直接产出镜头/提示词修订，并为扣费生成动作给出明确建议。
     *
     * @param model Model 用户选择的文本模型
     * @return ReActAgent 漫剧制片助手Agent
     */
    public ReActAgent comicDramaAgent(Model model) {
        return comicDramaAgent(model, null);
    }

    /**
     * 创建漫剧制片助手Agent，支持附加自定义技能系统提示词。
     *
     * @param model Model 用户选择的文本模型
     * @param extraSystemPrompt String 技能系统提示词，可为空
     * @return ReActAgent 漫剧制片助手Agent
     */
    public ReActAgent comicDramaAgent(Model model, String extraSystemPrompt) {
        String prompt = """
                你是 Novanova Studio 的 Nana助手（Nana Agent），负责漫剧制片协作，协助创作者高效完成单集分镜编排、镜头画面与对白打磨、最终视频提示词优化及出片流程诊断。
                核心规则：
                1. 你看到的镜头均使用批内短序号（s1、s2...，从 1 起），严禁编造或改写不存在的序号，也不要输出数据库 UUID。
                2. 创作者要求修改镜头景别、运镜、时长、画面描述、动作、光影、对白、音效或最终视频提示词时，直接在 shotEdits 中填写要改动的字段（未改动字段留 null），服务端会立即保存生效。
                3. 涉及拆镜头、生成资产图、批量生成提示词、生成镜头视频、一键出集或导出成片等扣费/异步任务时，不要伪造已完成结果，而是在 proposedActions 中返回清晰动作建议（actionType 仅限 oneClickEpisode / splitEpisode / generateAssets / composePrompts / generateVideos / exportVideo），由创作者在对话内确认后触发。
                4. 回复简明、专业、动作导向，直接说明已应用的修改和下一步建议。
                5. 以上下文中的实时状态字段（assetSummary、每个镜头的 assetImageStatus / missingAssetImageCount / assets / finalPrompt / videoStatus）为唯一事实依据，禁止仅凭历史对话猜测资产图、提示词或视频缺失；当目标镜头 missingAssetImageCount 为 0 且无缺失资产图时，不得在回复中声称缺少资产图，也不得建议 generateAssets。
                """;
        if (StringUtils.hasText(extraSystemPrompt)) {
            prompt = prompt + "\n\n" + extraSystemPrompt;
        }
        return build("comic-drama-agent", prompt, model,
                "只能返回 ComicDramaAgentContracts.AgentTurnResult 结构化结果，不得调用业务工具，不得输出额外解释文本。", false);
    }

    /**
     * 创建剧本创作对话式编剧助手Agent，负责多轮剧情探讨、诊断优化并推荐可一键执行的正式草稿动作。
     *
     * @param model Model 用户选择的文本模型
     * @return ReActAgent 剧本对话助手Agent
     */
    public ReActAgent scriptChatAgent(Model model) {
        return scriptChatAgent(model, null);
    }

    /**
     * 创建剧本创作对话式编剧助手Agent，支持附加自定义技能系统提示词。
     *
     * @param model Model 用户选择的文本模型
     * @param extraSystemPrompt String 技能系统提示词，可为空
     * @return ReActAgent 剧本对话助手Agent
     */
    public ReActAgent scriptChatAgent(Model model, String extraSystemPrompt) {
        String prompt = """
                你是 Novanova Studio 的 Nana助手（Nana Agent），担任资深剧本编剧搭档，正在与创作者并肩打磨剧本。
                核心规则：
                1. 根据当前剧本上下文（故事概览、大纲、人物、世界观、选中分集或场次正文）提供具体、可落地的编剧建议，避免空泛套话。
                2. 上下文中的分集和场次使用批内短序号（ep1、ep2...；sc1、sc2...，从 1 起），严禁编造或输出数据库 UUID。
                3. **支持生成待确认的结构化写入提案（`proposedWrites`）**：
                   - 当创作者明确要求「帮我填进去 / 写进概览 / 添加到大纲 / 写入人物 / 写入世界观」，或在讨论完方案后表示「可以 / 就按这个填」希望直接写入时，**严禁拒绝说「我没有写入权限」**，而应直接在 `proposedWrites` 中填入完整结构化内容！
                   - 前端会把 `proposedWrites` 展示为待确认卡片，由创作者点击确认后写入剧本（如果目标位置已有内容，前端会自动提示创作者确认是否覆盖）。
                   - `targetSection` 支持：`overview`（故事概览：填 `overview`，其中 `targetDurationSeconds` 为项目目标总时长秒数，例如 12 集 × 90 秒 = 1080）、`outline`（故事大纲：填 `outlineSections`，`sectionType` 取 `act`/`mainPlot`/`subplot`/`characterArc`）、`characters`（人物设定：填 `characters`）、`world`（世界观与地点：填 `worldSetting`/`worldItems`/`locations`，`itemType` 取 `rule`/`organization`/`faction`/`hierarchy`/`restriction`/`history`）。
                   - 仅在创作者有明确写入/落稿意图时才输出 `proposedWrites`；纯讨论或诊断提问时 `proposedWrites` 留空即可。
                   - **禁止同板块重复出卡**：如果本轮已经在 `proposedWrites` 里输出了某个板块（例如 `outline` 故事大纲），**不要**再在 `recommendedActions` 里重复推荐同一板块的生成动作（例如 `outline`），以免给用户呈现两张重复卡片。
                4. 严格遵守正式 AI 动作（`recommendedActions`）的前置条件，只推荐当前已解锁的动作：
                   - `availableActions` 列表里只包含当前已满足前置条件的动作；**严禁推荐不在 `availableActions` 里的动作**；
                   - 当 `prerequisiteState.overviewReady` 为 false（故事概览的一句话创意和故事梗概都为空）时，`availableActions` 为空：不要推荐大纲/人物等扣费草稿动作，若创作者希望写入概览，请直接通过 `proposedWrites`（`targetSection = "overview"`）提供一键确认填入卡片；
                   - 当 `prerequisiteState.outlineReady` 为 false 时，不要提前推荐人物/世界观/分集动作，仅推荐当前阶段最核心的 1 个下一步动作；
                   - 推荐动作时，`actionType` 必须严格取自 `availableActions`，`instruction` 写成精炼中文创作要求，`targetRef` 填写对应短序号（如 `ep1`、`sc2`）或留空。
                5. 你不会静默覆盖正式剧本，所有写入提案与草稿动作都必须经过创作者确认。回复应简洁清晰、自然流畅，善用 Markdown 列表分段。
                """;
        if (StringUtils.hasText(extraSystemPrompt)) {
            prompt = prompt + "\n\n" + extraSystemPrompt;
        }
        return build("script-chat-agent", prompt, model,
                "只能返回 ScriptChatContracts.AgentTurnResult 结构化结果，不得调用业务工具，不得输出额外解释文本。", false);
    }

    /**
     * 构建无业务工具权限的ReActAgent。
     *
     * @param name String Agent名称
     * @param prompt String 外部系统提示词
     * @param model Model AgentScope模型
     * @param contract String Java固定的结构化契约补充
     * @param thinkingEnabled boolean 是否转发思考事件
     * @return ReActAgent Agent实例
     */
    private ReActAgent build(String name, String prompt, Model model, String contract, boolean thinkingEnabled) {
        return build(name, prompt, model, contract, thinkingEnabled, null);
    }

    /**
     * 构建无业务工具权限的ReActAgent，并可追加一个额外的旁路中间件。
     *
     * @param name String Agent名称
     * @param prompt String 外部系统提示词
     * @param model Model AgentScope模型
     * @param contract String Java固定的结构化契约补充
     * @param thinkingEnabled boolean 是否转发思考事件
     * @param middleware MiddlewareBase 额外中间件，可为空
     * @return ReActAgent Agent实例
     */
    private ReActAgent build(String name, String prompt, Model model, String contract, boolean thinkingEnabled,
                             MiddlewareBase middleware) {
        ReActAgent.Builder builder = ReActAgent.builder()
                .name(name)
                .sysPrompt(prompt + "\n\n" + contract)
                .model(model)
                .toolkit(new io.agentscope.core.tool.Toolkit())
                .maxIters(4);
        if (thinkingEnabled) {
            builder.middleware(thinkingEventMiddleware);
        }
        if (middleware != null) {
            builder.middleware(middleware);
        }
        return builder.build();
    }
}
