import assert from "node:assert/strict";
import test from "node:test";

const { creditTransactionDetail, creditTransactionTypeLabel, formatCreditChange, formatCredits, generationSourceLabel, normalizeGenerationDistribution, normalizeModelDistribution } = await import(new URL("./credit-page-utils.ts", import.meta.url).href);

test("任务类型分布固定显示图片和视频的有效消耗", () => {
    assert.deepEqual(normalizeGenerationDistribution([
        { name: "video", consumedCredits: 18 },
        { name: "image", consumedCredits: 6 },
    ]), [
        { name: "图片生成", value: 6 },
        { name: "视频生成", value: 18 },
    ]);
});

test("模型分布忽略零消耗项", () => {
    assert.deepEqual(normalizeModelDistribution([
        { name: "模型一", consumedCredits: 0 },
        { name: "模型二", consumedCredits: 12 },
    ]), [{ name: "模型二", value: 12 }]);
});

test("历史流水缺少来源时明确显示未记录", () => {
    assert.equal(generationSourceLabel(null), "未记录");
    assert.equal(generationSourceLabel("canvas"), "无限画布");
});

test("分镜任务来源显示为无限画布 · 分镜脚本", () => {
    assert.equal(generationSourceLabel("storyboard"), "无限画布 · 分镜脚本");
});

test("全部触发来源文案映射正确", () => {
    assert.equal(generationSourceLabel("imagePage"), "图片创作");
    assert.equal(generationSourceLabel("videoPage"), "视频创作");
    assert.equal(generationSourceLabel("ecommerce"), "电商工具箱");
    assert.equal(generationSourceLabel("viralClone"), "爆款复刻");
    assert.equal(generationSourceLabel("drama"), "漫剧创作");
    assert.equal(generationSourceLabel("mcpPlugin"), "Agent 插件");
});

test("积分流水类型映射为中文文案", () => {
    assert.equal(creditTransactionTypeLabel("task_requery_charge"), "任务重查补扣");
    assert.equal(creditTransactionTypeLabel("task_charge"), "任务扣费");
    assert.equal(creditTransactionTypeLabel("task_refund"), "任务退款");
    assert.equal(creditTransactionTypeLabel("admin_adjustment"), "管理员调整");
    assert.equal(creditTransactionTypeLabel("card_redeem"), "卡密兑换");
    assert.equal(creditTransactionTypeLabel("initial_grant"), "初始发放");
    assert.equal(creditTransactionTypeLabel("invitation_reward"), "邀请奖励");
    assert.equal(creditTransactionTypeLabel("daily_check_in"), "每日签到");
    assert.equal(creditTransactionTypeLabel("credit_expired"), "积分过期");
    assert.equal(creditTransactionTypeLabel("storage_purchase"), "永久存储扩容");
    assert.equal(creditTransactionTypeLabel("storage_adjustment"), "存储容量调整");
    assert.equal(creditTransactionTypeLabel("storage_charge"), "历史存储月费");
});

test("积分变动格式化保留正负号", () => {
    assert.equal(formatCreditChange(1000), "+1,000");
    assert.equal(formatCreditChange(-500), "-500");
    assert.equal(formatCreditChange(0), "0");
});

test("缺失字段时积分格式化不崩溃", () => {
    assert.equal(formatCreditChange(undefined), "0");
    assert.equal(formatCredits(null), "0");
    assert.equal(creditTransactionTypeLabel(undefined), "未知类型");
});

test("积分显示保留大额六位小数和不足一积分的负号", () => {
    assert.equal(formatCredits("12345678901234567890.123456"), "12,345,678,901,234,567,890.123456");
    assert.equal(formatCredits("-0.000001"), "-0.000001");
    assert.equal(formatCreditChange("0.000001"), "+0.000001");
});

test("任务流水详情显示生成类型与模型", () => {
    assert.equal(creditTransactionDetail("task_charge", "video", "agnes-video-v2.0", "视频生成任务扣费"), "视频生成 · agnes-video-v2.0");
    assert.equal(creditTransactionDetail("task_refund", "image", null, "图片生成任务退款"), "图片生成");
});

test("非任务流水详情显示变动原因", () => {
    assert.equal(creditTransactionDetail("card_redeem", null, null, "兑换积分卡密"), "兑换积分卡密");
    assert.equal(creditTransactionDetail("admin_adjustment", null, null, "活动补偿"), "活动补偿");
    assert.equal(creditTransactionDetail("invitation_reward", null, null, "邀请新用户注册奖励"), "邀请新用户注册奖励");
});

test("没有生成任务的业务操作流水用原因说明来源并隐藏内部操作标识", () => {
    assert.equal(creditTransactionDetail("task_charge", null, null, "生成最终提示词扣费（操作ID：9f1c7d2e）"), "生成最终提示词");
    assert.equal(creditTransactionDetail("task_refund", null, null, "生成最终提示词退款（操作ID：9f1c7d2e）"), "生成最终提示词");
    assert.equal(creditTransactionDetail("task_charge", null, null, "分镜首次生成扣费（操作ID：abc）"), "分镜首次生成");
    assert.equal(creditTransactionDetail("task_charge", null, null, "无格式说明"), "无格式说明");
    assert.equal(creditTransactionDetail("task_charge", null, null, null), "");
});

test("Token扣费流水支持文本类型、来源与Token估算明细", () => {
    assert.equal(creditTransactionTypeLabel("token_charge"), "Token 消耗");
    assert.equal(generationSourceLabel("script"), "剧本创作");
    assert.equal(generationSourceLabel("comicDrama"), "漫剧创作");
    assert.deepEqual(normalizeGenerationDistribution([
        { name: "text", consumedCredits: 3 },
        { name: "image", consumedCredits: 6 },
    ]), [
        { name: "图片生成", value: 6 },
        { name: "文本 / Agent", value: 3 },
    ]);
    assert.equal(
        creditTransactionDetail("token_charge", "text", "deepseek-chat", "剧本生成", {
            inputTokens: 1200,
            outputTokens: 350,
            cachedTokens: 200,
            tokenEstimated: true,
            generationSource: "script",
        }),
        "文本 / Agent · 剧本创作 · deepseek-chat（输入 1,200 / 输出 350 / 缓存 200 · 估算）",
    );
    assert.equal(
        creditTransactionDetail("token_charge", "text", "deepseek-chat", "画布Agent对话（共 6 次调用，输入 15000 / 输出 3200 / 缓存 10000 tokens）", {
            inputTokens: 15000,
            outputTokens: 3200,
            cachedTokens: 10000,
            tokenEstimated: false,
            generationSource: "canvas",
        }),
        "文本 / Agent · 无限画布 · deepseek-chat（共 6 次调用 / 输入 15,000 / 输出 3,200 / 缓存 10,000）",
    );
    assert.equal(
        creditTransactionDetail("token_charge", "text", "claude-sonnet", "剧本创作（输入 5000 / 输出 800 tokens / 缓存 1000 / 缓存写入 2500）", {
            inputTokens: 5000,
            outputTokens: 800,
            cachedTokens: 1000,
            cacheWriteTokens: 2500,
            tokenEstimated: false,
            generationSource: "script",
        }),
        "文本 / Agent · 剧本创作 · claude-sonnet（输入 5,000 / 输出 800 / 缓存 1,000 / 缓存写入 2,500）",
    );
});

test("音频任务流水文案与分布统计独立显示", () => {
    assert.equal(creditTransactionDetail("task_charge", "audio", "fish-audio/s3-pro:free", "音频生成任务扣费"), "音频生成 · fish-audio/s3-pro:free");
    assert.deepEqual(normalizeGenerationDistribution([
        { name: "audio", consumedCredits: 5 },
        { name: "image", consumedCredits: 6 },
    ]), [
        { name: "图片生成", value: 6 },
        { name: "音频生成", value: 5 },
    ]);
});
