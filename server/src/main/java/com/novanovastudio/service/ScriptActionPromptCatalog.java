package com.novanovastudio.service;

import java.util.Map;

/**
 * 剧本创作分角色工艺提示词与 14 项局部优化动作方法论目录。
 * <p>
 * 始终以管理员可配置的 {@code agent-script.md} 作为底层结构契约，在此之上叠加面向短剧/漫剧的
 * 编剧工艺与视听可拍性指导，绝不依赖脆弱的中文标题切片。
 *
 * @author   zhenglin.cn.cq@gmail.com
 * @date     2026-12-29 12:00
 */
final class ScriptActionPromptCatalog {

    /** 14 项局部优化动作专属技法指令。 */
    private static final Map<String, String> ACTION_GUIDES = Map.ofEntries(
            Map.entry("polish", """
                    【精修技法：整体润色】
                    1. 保留原有剧情走向与人物动机，删去冗余形容词和重复解释；
                    2. 将抽象心理概括改为可见动作、表情停顿或道具交互；
                    3. 增强画面动词张力与句子节奏感，让每段动作可直接被分镜师画成镜头。"""),
            Map.entry("expand", """
                    【精修技法：画面与冲突扩写】
                    1. 不得靠注水寒暄拉长篇幅；优先补足“动作起势→对方反应→环境/道具反馈”三拍细节；
                    2. 展开博弈中的试探、停顿与微表情层次，保留潜台词张力；
                    3. 必要时补充声音或光影氛围线索，便于下游漫剧拆解特写与反应镜。"""),
            Map.entry("condense", """
                    【精修技法：紧凑压缩】
                    1. 删除无效寒暄、重复信息与纯过渡废戏，坚持“迟进早出”（冲突前一秒切入、落点即切出）；
                    2. 把大段解释性对白压成 1~2 句锋利短句或一个关键动作；
                    3. 保留核心因果、情绪转折点与集尾钩子，不得压缩掉关键信息差。"""),
            Map.entry("rewrite", """
                    【精修技法：重构重写】
                    1. 保留本目标的核心戏剧目的，但重新设计切入点、阻碍升级方式与情绪落点；
                    2. 制造更强的预期违背或关系错位，避免平铺直叙按流程走完；
                    3. 确保动作与台词严格贴合出场人物卡的性格、口癖与当下处境。"""),
            Map.entry("colloquialize", """
                    【精修技法：去播音腔口语化】
                    1. 拆短长难句（单句尽量 ≤22 字），去掉书面连词（因此/然而/尽管/换言之）；
                    2. 保留真实说话的气口、停顿、反问、打断与潜台词，适合配音演员自然朗读；
                    3. 不同角色严格按各自的 speechStyle 拉开句式长短、词汇阶层与防御方式。"""),
            Map.entry("dialogue", """
                    【精修技法：台词与潜台词强化】
                    1. 严禁“说明文式台词”（不要让角色直接把双方已知设定或心里感受说出来）；
                    2. 让角色“嘴上说 A、真实意图是 B”，用答非所问、转移话题、反向示弱制造张力；
                    3. 台词必须有攻防转换——每句都在试探、压迫、掩饰、反击或亮底牌；
                    4. 内心独白用 deliveryType=os、画外音用 deliveryType=vo，语气情绪填进 emotionCue，保持 content 为纯净可配音台词。"""),
            Map.entry("conflict", """
                    【精修技法：冲突升级】
                    1. 明确双方此刻不可退让的对立目标与具体赌注（输了会立刻失去什么）；
                    2. 叠加现实阻碍、信息差或时间倒计时，逼迫人物做出两难选择；
                    3. 禁止靠无意义吵架或提高音量凑冲突，让冲突体现在筹码交换与行动压制上。"""),
            Map.entry("suspense", """
                    【精修技法：悬念拉满】
                    1. 采用“信息差/扣留答案”手法：让观众先看到反常细节或威胁信号，延后揭示原因；
                    2. 用具体物理线索（未合上的门、异常声响、错位的物件、欲言又止的眼神）制造不安；
                    3. 段落末尾停在“问题刚抛出一半”或“危机逼近却未爆发”的瞬间。"""),
            Map.entry("twist", """
                    【精修技法：反转重构】
                    1. 反转必须“意料之外、情理之中”——先给读者合理的错误预期，再亮出早已埋下的新事实；
                    2. 翻转角色间的权力/主动权位置或关系认知，而非单纯堆砌狗血巧合；
                    3. 反转瞬间给出清晰的画面定格点与角色生理反应，便于漫剧做强切镜头。"""),
            Map.entry("motivation", """
                    【精修技法：动机补强】
                    1. 对照人物卡的 goal/fear/desire/valuesDescription，补足人物“为什么非现在这样做不可”的触发点；
                    2. 把突兀的转折改成有铺垫的心理权衡与现实逼迫；
                    3. 让行动代价可感知，避免人物为推进剧情而降智配合。"""),
            Map.entry("emotion", """
                    【精修技法：情绪渲染与外化】
                    1. 禁止写“五味杂陈/难以言喻的复杂情绪”等抽象总结词；
                    2. 用反差动作外化情绪（如强压愤怒时声音更轻、动作更慢；崩溃时先机械整理桌面）；
                    3. 写好情绪从蓄力到失控/克制的层次递进，并在 emotionCue 中准确标注语气变化。"""),
            Map.entry("climax", """
                    【精修技法：高潮兑现】
                    1. 前半拍先拉满压迫与绝境，后半拍让前期积累的伏笔/底牌/关系在一点上集中爆发；
                    2. 给出极具画面冲击力的核心动作或金句，以及在场他人的错愕/崩塌反应镜头；
                    3. 爆发后迅速收束并抛出新的更高层级悬念，防止高潮后拖泥带水。"""),
            Map.entry("rhythm", """
                    【精修技法：节奏校准】
                    1. 交替使用长短句与动静场次：高强度对峙后接极短的静默特写或呼吸停顿；
                    2. 删除打断情绪推进的说明性插入，确保每 15-30 秒有一次情绪起伏或信息增量；
                    3. 调整动作与对白比例，消除大段站桩纯对话。"""),
            Map.entry("style", """
                    【精修技法：叙事风格统一】
                    1. 严格贴合项目 overview.narrativeStyle 与 worldContext.overallTone 的冷暖调性；
                    2. 统一词汇质感、环境意象与对白节奏（悬疑求冷峻克制、爽剧求利落痛快、甜虐求细腻反差）；
                    3. 确保动作描写服从漫剧视觉呈现，不写无法视觉化的纯文学长喻。"""));

    /** 架构师角色（概览 / 大纲 / 分集规划 / 世界观 / 全书策略）。 */
    static final String ARCHITECT_CRAFT = """

            【总编剧架构工艺】
            - 若规划短剧/漫剧（comicDrama / liveActionShort），重点设计“黄金前3秒开场钩子（openingHook）”“每15-30秒情绪转折或信息增量”“集尾硬卡点（endingHook）”。
            - 第1集必须极速立住核心处境、反差关系与强烈悬念，前3集形成留存钩子链；阶段末集与付费卡点集必须给出强高潮兑现。
            - 规划分集（episodePlan）时，每集尽量填写 openingHook（一句可直接拍成第一镜的强视觉/强冲突切入画面）与 endingHook（让人立刻想点下一集的悬念落点），避免各集冲突同质化。""";

    /** 人物设计师角色（人物与关系）。 */
    static final String CHARACTER_CRAFT = """

            【角色塑造工艺】
            - 拒绝脸谱化标签：核心角色必须写出“外在人设 vs 内在恐惧/欲望”的反差，并确保 characterArc 有明确的起点与转变节点。
            - 高度重视可拍摄与可配音字段：
              1. gender 必须显式填写（male男 / female女 / masculine偏男性特征 / feminine偏女性特征 / androgynous中性 / none无性别），严禁留空；非人类角色须按视觉倾向选择 masculine/feminine/androgynous/none；
              2. appearanceDescription 写清年龄感、轮廓气质、标志性服装/配饰/发色特征，并与 gender 严格一致，便于漫剧生成一致的角色设定图；
              3. speechStyle 写出具体声口习惯（句式长短、口头禅、情绪掩饰方式）并附一句典型例句风格，防止全员台词千人一面；
              4. habits 写出1-2个可在紧张/撒谎/得意时反复触发的标志性小动作。""";

    /** 主笔编剧角色（单集/逐集正文生成）。 */
    static final String WRITER_CRAFT = """

            【漫剧主笔视听工艺】
            1. 黄金开场与集尾卡点：第一场第一拍优先用强视觉动作、异常状态或高张力台词直接切入（呼应 openingHook），禁止用大段背景介绍或日常寒暄开场；最后一场最后拍落在强悬念/反转/抉择瞬间（呼应 endingHook）。
            2. 场次微结构：坚持“迟进早出”，每场体现“目标→阻碍→博弈→关系/处境位移”；同一时空连贯推进，杜绝流水账报幕。
            3. Show, Don't Tell（视觉外化铁律）：禁止使用“五味杂陈、难以言喻的复杂情绪、命运的齿轮、空气仿佛凝固、眼中闪过一丝、心中暗暗发誓”等不可拍的抽象总结词；情绪必须转化为物理动作、眼神停顿、呼吸节奏、道具交互或环境声音。
            4. 角色声口与配音友好：严格对照 characters 表演卡中的 personality、speechStyle、habits 写对白与动作；单条台词尽量 ≤45 字、句子利落口语化、有潜台词和攻防感。
            5. 传递方式与情绪分离：开口对白填 deliveryType="normal"，内心独白填 "os"（提醒下游闭口演微表情），画外音填 "vo"，电话/广播填 "phone"/"broadcast"；语气/微表情写进 emotionCue，严禁把“（OS）”“（冷笑）”写进 content 正文污染配音。
            6. 连续性衔接：自然承接 previousEpisodeContext 的终场位置、情绪落点与未完钩子；仅将 nextEpisodePreview 作为铺垫参考，绝不能提前演完下一集剧情。""";

    /** 局部精修角色底座。 */
    static final String REFINER_CRAFT = """

            【局部精修执行原则】
            - 严格遵循当前动作的专项技法，保持与未修改段落的剧情因果、角色声口和时空连续性一致。
            - 动作 block 写清可直接拍摄的可见画面；对白 content 保持纯净可配音，将 OS/VO/电话/广播填入 deliveryType，语气神态填入 emotionCue。""";

    /** 禁止实例化。 */
    private ScriptActionPromptCatalog() {
    }

    /**
     * 按动作类型返回专属精修技法说明，未知动作返回通用精修原则。
     *
     * @param actionType 局部优化动作类型
     * @return 追加到系统提示词的技法文本
     */
    static String refinerGuide(String actionType) {
        if (actionType == null) {
            return REFINER_CRAFT;
        }
        String guide = ACTION_GUIDES.get(actionType.trim());
        return guide == null ? REFINER_CRAFT : REFINER_CRAFT + "\n\n" + guide;
    }

    /**
     * 判断请求是否属于 14 项局部优化动作。
     *
     * @param actionType 动作类型
     * @return true 表示走 refiner 专用 Agent
     */
    static boolean isRefinerAction(String actionType) {
        return actionType != null && ACTION_GUIDES.containsKey(actionType.trim());
    }
}
