import assert from "node:assert/strict";
import test from "node:test";
import {
    applyComicDramaOperationEvent,
    buildComicDramaCardMessage,
    buildComicDramaTextMessage,
    buildPipelineTrackerCard,
    collectConfirmedSuggestionKeys,
    formatCardErrorMessage,
    formatSplitConfigDetails,
    isPipelineAwaitingVideoConfirm,
    mergePersistedAgentMessages,
    parseComicDramaMessageMeta,
    pipelineCardRecordId,
    pipelineVideoConfirmCardRecordId,
    readPipelinePendingVideoShotIds,
    resolveMediaTrackerState,
    resolvePipelineTrackerState,
    resolvePipelineVideoConfirmState,
} from "./agent-card-history";

test("parseComicDramaMessageMeta 能安全解析合法 JSON 并对非法内容返回空对象", () => {
    assert.deepEqual(parseComicDramaMessageMeta(undefined), {});
    assert.deepEqual(parseComicDramaMessageMeta("{not-json"), {});
    assert.deepEqual(parseComicDramaMessageMeta('{"recordId":"r1","kind":"comicDramaCard"}'), {
        recordId: "r1",
        kind: "comicDramaCard",
    });
});

test("buildComicDramaCardMessage 生成带 recordId 的消息并按状态追加后缀与截断超长文本", () => {
    const confirmed = buildComicDramaCardMessage(
        { title: "待确认 · 批量合成提示词", outcome: "confirmed" },
        { now: 1700000000000, recordId: "card_1" },
    );
    assert.equal(confirmed.message.text, "待确认 · 批量合成提示词（已确认）");
    assert.equal(confirmed.message.role, "assistant");
    assert.equal(parseComicDramaMessageMeta(confirmed.message.meta).recordId, "card_1");
    assert.equal(parseComicDramaMessageMeta(confirmed.message.meta).eventCard?.outcome, "confirmed");

    const cancelled = buildComicDramaCardMessage(
        { title: "待确认 · AI 拆分镜头", outcome: "cancelled" },
        { now: 1700000000000, recordId: "card_2" },
    );
    assert.equal(cancelled.message.text, "待确认 · AI 拆分镜头（已取消）");

    const long = buildComicDramaCardMessage(
        { title: "长".repeat(4500), outcome: "done" },
        { now: 1700000000000, recordId: "card_3" },
    );
    assert.equal(long.message.text.length, 4000);
});

test("mergePersistedAgentMessages 按 id 和 recordId 去重并保留未落库的本地消息", () => {
    const synced = buildComicDramaCardMessage(
        { title: "已落库卡片", outcome: "confirmed" },
        { now: 1, recordId: "card_synced" },
    ).message;
    const pending = buildComicDramaTextMessage("assistant", "已停止生成", undefined, {
        now: 2,
        recordId: "rec_pending",
    }).message;
    const serverMessages = [
        { id: "srv_1", role: "user" as const, text: "你好" },
        { ...synced, id: "srv_2" },
    ];
    const merged = mergePersistedAgentMessages(serverMessages, [synced, pending]);
    assert.equal(merged.length, 3);
    assert.equal(merged[2]?.text, "已停止生成");
});

test("collectConfirmedSuggestionKeys 能从历史卡片提取已确认的建议 key", () => {
    const m1 = buildComicDramaCardMessage({
        title: "已完成合成",
        outcome: "done",
        suggestionKey: "msg_1:0",
    }).message;
    const m2 = buildComicDramaCardMessage({
        title: "普通卡片",
        outcome: "confirmed",
    }).message;
    const keys = collectConfirmedSuggestionKeys([m1, m2]);
    assert.deepEqual(Array.from(keys), ["msg_1:0"]);
});

test("formatSplitConfigDetails 与 formatCardErrorMessage 输出规范中文文案", () => {
    assert.deepEqual(
        formatSplitConfigDetails(
            { rhythm: "悬疑铺垫", shotDuration: "long", shotCount: 12, focus: "强化开场钩子" },
            "gpt-6.2-sol",
        ),
        [
            "叙事节奏：悬疑铺垫",
            "单镜时长：较长 (10~15s)",
            "预计镜头数：12 镜",
            "拆分文本模型：gpt-6.2-sol",
            "重点补充：强化开场钩子",
        ],
    );
    assert.deepEqual(
        formatSplitConfigDetails(
            { rhythm: "", shotDuration: "medium", shotCount: null, focus: "  " },
            "",
        ),
        ["叙事节奏：默认", "单镜时长：中等 (5~8s)", "预计镜头数：自动判断"],
    );
    assert.equal(formatCardErrorMessage(new Error("积分不足"), "默认失败"), "积分不足");
    assert.equal(formatCardErrorMessage("模型超时", "默认失败"), "模型超时");
    assert.equal(formatCardErrorMessage({}, "默认失败"), "默认失败");
});

test("applyComicDramaOperationEvent 正确处理 init / item / stream / complete 生命周期", () => {
    const initialOp = {
        operationId: "op-1",
        projectId: "p-1",
        kind: "splitShots" as const,
        title: "正在拆分镜头",
        model: "gpt-6.2-sol",
        status: "running" as const,
        summary: "0/2 场",
        totalCount: 2,
        completedCount: 0,
        failedCount: 0,
        startedAt: 1000,
        items: [
            { id: "seg-0", name: "第1场", status: "pending" as const, statusText: "排队中" },
            { id: "seg-1", name: "第2场", status: "pending" as const, statusText: "排队中" },
        ],
    };
    let state = applyComicDramaOperationEvent([], {
        type: "comic-drama-op-init",
        sessionId: "s-1",
        resultData: { operation: initialOp },
    }).operations;
    assert.equal(state.length, 1);

    state = applyComicDramaOperationEvent(state, {
        type: "comic-drama-op-stream",
        sessionId: "s-1",
        resultData: { operationId: "op-1", itemId: "seg-0", streamKind: "thinking", delta: "分析节奏" },
    }).operations;
    assert.equal(state[0]?.items[0]?.streamThinking, "分析节奏");

    state = applyComicDramaOperationEvent(state, {
        type: "comic-drama-op-stream",
        sessionId: "s-1",
        resultData: { operationId: "op-1", itemId: "seg-0", streamKind: "text", delta: "{\"shots\":[]}" },
    }).operations;
    assert.equal(state[0]?.items[0]?.streamOutput, "{\"shots\":[]}");

    state = applyComicDramaOperationEvent(state, {
        type: "comic-drama-op-item",
        sessionId: "s-1",
        resultData: {
            operationId: "op-1",
            summary: "1/2 场 · 0.025 积分",
            completedCount: 1,
            failedCount: 0,
            item: { id: "seg-0", name: "第1场", status: "done", statusText: "已完成", meta: "生成 3 镜" },
        },
    }).operations;
    assert.equal(state[0]?.completedCount, 1);
    assert.equal(state[0]?.items[0]?.meta, "生成 3 镜");
    assert.equal(state[0]?.items[0]?.streamThinking, "分析节奏");

    const doneRes = applyComicDramaOperationEvent(state, {
        type: "comic-drama-op-complete",
        sessionId: "s-1",
        resultData: { operationId: "op-1", kind: "splitShots", status: "done", draftId: "draft-1", workspaceChanged: true },
    });
    assert.equal(doneRes.operations.length, 0);
    assert.equal(doneRes.completed?.draftId, "draft-1");
    assert.equal(doneRes.completed?.workspaceChanged, true);
});

test("resolveMediaTrackerState 正确聚合排队、渲染中、完成与失败态", () => {
    const tracker = {
        mediaType: "image" as const,
        modelLabel: "flux",
        chargedCredits: "1.2",
        items: [
            { mediaId: "m1", targetId: "v1", name: "陈钥-初始" },
            { mediaId: "m2", targetId: "v2", name: "内景-走廊" },
            { mediaId: "m3", targetId: "v3", name: "道具-台灯" },
        ],
    };
    const running = resolveMediaTrackerState(tracker, [
        { id: "m1", targetType: "assetVersion", targetId: "v1", mediaType: "image", inputSnapshot: {}, resultData: {}, status: "completed", adopted: true },
        { id: "m2", targetType: "assetVersion", targetId: "v2", mediaType: "image", inputSnapshot: {}, resultData: {}, status: "processing", adopted: false },
        { id: "m3", targetType: "assetVersion", targetId: "v3", mediaType: "image", inputSnapshot: {}, resultData: {}, status: "failed", adopted: false, failureReason: "超时" },
    ]);
    assert.equal(running.status, "running");
    assert.equal(running.hasActive, true);
    assert.equal(running.summary, "1/3 项 · 1 生成中 · 1 失败 · 预扣 1.2 积分");
    assert.equal(running.items[2]?.detailText, "超时");

    const settled = resolveMediaTrackerState(tracker, [
        { id: "m1", targetType: "assetVersion", targetId: "v1", mediaType: "image", inputSnapshot: {}, resultData: {}, status: "completed", adopted: true },
        { id: "m2", targetType: "assetVersion", targetId: "v2", mediaType: "image", inputSnapshot: {}, resultData: {}, status: "completed", adopted: true },
        { id: "m3", targetType: "assetVersion", targetId: "v3", mediaType: "image", inputSnapshot: {}, resultData: {}, status: "completed", adopted: true },
    ]);
    assert.equal(settled.status, "done");
    assert.equal(settled.hasActive, false);
});

test("applyComicDramaOperationEvent 防乱序覆盖、防终结后僵尸复活、支持 resetStream 与余额不足透传", () => {
    const runningOp = {
        operationId: "op-race",
        projectId: "p-1",
        kind: "composePrompts" as const,
        title: "合成中",
        model: "gpt",
        status: "running" as const,
        summary: "1/2 镜",
        totalCount: 2,
        completedCount: 1,
        failedCount: 0,
        startedAt: 1000,
        items: [
            { id: "s1", name: "镜头 #1", status: "done" as const, streamThinking: "旧思考", streamOutput: "残缺JSON" },
            { id: "s2", name: "镜头 #2", status: "running" as const },
        ],
    };
    // 迟到的 init 不应覆盖已推进进度
    const afterLateInit = applyComicDramaOperationEvent([runningOp], {
        type: "comic-drama-op-init",
        sessionId: "s-1",
        resultData: { operation: { ...runningOp, completedCount: 0 } },
    }).operations;
    assert.equal(afterLateInit[0]?.completedCount, 1);

    // 已终结 ID 收到迟到 init 不应复活
    const afterCompletedInit = applyComicDramaOperationEvent(
        [],
        { type: "comic-drama-op-init", sessionId: "s-1", resultData: { operation: runningOp } },
        new Set(["op-race"]),
    ).operations;
    assert.equal(afterCompletedInit.length, 0);

    // resetStream 触发时应清空旧思考和残缺输出
    const afterRetry = applyComicDramaOperationEvent([runningOp], {
        type: "comic-drama-op-item",
        sessionId: "s-1",
        resultData: {
            operationId: "op-race",
            resetStream: true,
            item: { id: "s1", name: "镜头 #1", status: "warning", statusText: "第 1 次重试", streamThinking: "", streamOutput: "" },
        },
    }).operations;
    assert.equal(afterRetry[0]?.items[0]?.streamThinking, "");
    assert.equal(afterRetry[0]?.items[0]?.streamOutput, "");

    // insufficientCredits 字段透传
    const completed = applyComicDramaOperationEvent([runningOp], {
        type: "comic-drama-op-complete",
        sessionId: "s-1",
        resultData: {
            projectId: "p-1",
            operationId: "op-race",
            kind: "composePrompts",
            status: "failed",
            insufficientCredits: true,
            systemMessageKey: "business.insufficientCredits",
            errorMessage: "可用积分不足",
        },
    }).completed;
    assert.equal(completed?.insufficientCredits, true);
    assert.equal(completed?.systemMessageKey, "business.insufficientCredits");
    assert.equal(completed?.projectId, "p-1");
});

test("resolveMediaTrackerState 区分手动停止与媒体被删除且不误判为完成", () => {
    const tracker = {
        mediaType: "video" as const,
        modelLabel: "seedance",
        items: [
            { mediaId: "m-stop", targetId: "s1", name: "镜头 #1" },
            { mediaId: "m-del", targetId: "s2", name: "镜头 #2" },
        ],
    };
    const state = resolveMediaTrackerState(tracker, [
        { id: "m-stop", targetType: "shot", targetId: "s1", mediaType: "video", inputSnapshot: {}, resultData: {}, status: "failed", adopted: false, failureReason: "任务已取消" },
    ]);
    assert.equal(state.status, "warning");
    assert.equal(state.items[0]?.statusText, "已停止");
    assert.equal(state.items[1]?.statusText, "已移除");
    assert.ok(state.summary.includes("1 已停止"));
    assert.ok(state.summary.includes("1 已移除"));
});

test("buildPipelineTrackerCard 与 resolvePipelineTrackerState 正确派生 6 种流水线状态", () => {
    const basePipeline = {
        id: "pipe-42",
        projectId: "p-1",
        episodeId: "ep-1",
        executionMode: "review" as const,
        currentStep: "assets",
        status: "running" as const,
        config: {
            includeSplit: true,
            includeAssets: true,
            includePrompts: true,
            includeVideos: true,
        },
        progress: {
            percent: 38,
            message: "正在补齐资产设定图（已完成 10/27）...",
            steps: { split: "completed", assets: "running" },
            stepMessages: {
                split: "本集镜头拆分并生效完成",
                assets: "正在补齐资产设定图（已完成 10/27）...",
            },
        },
        errorMessage: "",
    };

    const card = buildPipelineTrackerCard(basePipeline, { suggestionKey: "msg-1:0" });
    assert.equal(pipelineCardRecordId("pipe-42"), "pipeline_pipe-42");
    assert.equal(card.suggestionKey, "msg-1:0");
    const tracker = card.pipelineTracker!;
    assert.equal(tracker.pipelineId, "pipe-42");

    // 1. running
    const running = resolvePipelineTrackerState(tracker, basePipeline, "第1集《没有伤口的人》");
    assert.equal(running.title, "一键出集 · 第1集《没有伤口的人》");
    assert.equal(running.status, "running");
    assert.equal(running.defaultExpanded, true);
    assert.equal(running.summary, "38% · 执行中");
    assert.equal(running.items[0]?.status, "done");
    assert.equal(running.items[1]?.status, "running");
    assert.equal(running.items[2]?.status, "pending");

    // 2. paused
    const paused = resolvePipelineTrackerState(tracker, {
        ...basePipeline,
        currentStep: "paused",
        status: "paused",
        progress: {
            percent: 48,
            message: "分镜与资产图已就绪，请检查后点击「继续生成视频」",
            steps: { split: "completed", assets: "completed" },
        },
    });
    assert.equal(paused.status, "warning");
    assert.equal(paused.pipelineStatus, "paused");
    assert.equal(paused.summary, "待确认继续 · 48%");
    assert.equal(paused.defaultExpanded, true);
    assert.equal(paused.items[2]?.statusText, "待继续");

    // 3. completed
    const completed = resolvePipelineTrackerState(tracker, {
        ...basePipeline,
        currentStep: "completed",
        status: "completed",
        progress: {
            percent: 100,
            message: "本集镜头视频已全部就绪",
            steps: { split: "completed", assets: "completed", prompts: "completed", videos: "completed" },
        },
    });
    assert.equal(completed.status, "done");
    assert.equal(completed.percent, 100);
    assert.equal(completed.defaultExpanded, false);

    // 4. failed
    const failed = resolvePipelineTrackerState(tracker, {
        ...basePipeline,
        currentStep: "prompts",
        status: "failed",
        progress: {
            percent: 54,
            steps: { split: "completed", assets: "completed", prompts: "failed" },
        },
        errorMessage: "可用积分不足",
    });
    assert.equal(failed.status, "failed");
    assert.equal(failed.items[2]?.status, "failed");
    assert.equal(failed.items[2]?.detailText, "可用积分不足");
    assert.equal(failed.defaultExpanded, true);

    // 5. canceled
    const canceled = resolvePipelineTrackerState(tracker, {
        ...basePipeline,
        currentStep: "canceled",
        status: "canceled",
        progress: {
            percent: 32,
            steps: { split: "completed" },
        },
    });
    assert.equal(canceled.status, "warning");
    assert.equal(canceled.summary, "已停止");
    assert.equal(canceled.items[1]?.statusText, "已停止");
    assert.equal(canceled.defaultExpanded, false);

    // 6. unknown (缺失实时记录：加载中 vs 已归档)
    const unknown = resolvePipelineTrackerState(tracker, null);
    assert.equal(unknown.pipelineStatus, "unknown");
    assert.equal(unknown.summary, "状态同步中");
    const archived = resolvePipelineTrackerState(tracker, null, undefined, { historyLoaded: true });
    assert.equal(archived.summary, "历史记录");
    assert.equal(archived.liveMessage, "该次流水线状态已归档");

    // 7. mergePersistedAgentMessages 对 inFlight 内部重复 recordId 去重
    const dupCard = buildComicDramaCardMessage(card, { recordId: "pipeline_pipe-42" }).message;
    const dupCard2 = { ...dupCard, id: "local_dup_2" };
    const merged = mergePersistedAgentMessages([], [dupCard, dupCard2]);
    assert.equal(merged.length, 1);

    // 8. 视频阶段 paused 态映射为 warning / 待确认
    const awaitingVideosPipeline = {
        ...basePipeline,
        currentStep: "videos",
        status: "paused" as const,
        progress: {
            percent: 68,
            awaitingStage: "videos",
            pendingVideoShotIds: ["s1", "s2"],
            steps: { split: "completed", assets: "completed", prompts: "completed", videos: "paused" },
            stepMessages: { videos: "待确认批量生成 2 个镜头视频，请选择视频模型与参数" },
        },
    };
    const videoPaused = resolvePipelineTrackerState(tracker, awaitingVideosPipeline);
    assert.equal(videoPaused.status, "warning");
    assert.equal(videoPaused.items[3]?.status, "warning");
    assert.equal(videoPaused.items[3]?.statusText, "待确认");
});

test("视频确认卡片辅助函数正确判断待确认、已确认与已取消态", () => {
    assert.equal(pipelineVideoConfirmCardRecordId("p1"), "pipeline_video_confirm_p1");
    const confirmMeta = { pipelineId: "p1", episodeId: "ep-1", shotIds: ["s1", "s2"], totalShotCount: 3 };
    const waiting = {
        id: "p1",
        projectId: "proj-1",
        episodeId: "ep-1",
        executionMode: "auto" as const,
        currentStep: "videos",
        status: "paused" as const,
        config: { videoModel: "muse2" },
        progress: { awaitingStage: "videos", pendingVideoShotIds: ["s1", "s2", ""] },
        errorMessage: "",
    };
    assert.equal(isPipelineAwaitingVideoConfirm(waiting), true);
    assert.deepEqual(readPipelinePendingVideoShotIds(waiting), ["s1", "s2"]);
    assert.equal(resolvePipelineVideoConfirmState(confirmMeta, waiting).status, "pending");

    const confirmed = resolvePipelineVideoConfirmState(confirmMeta, {
        ...waiting,
        status: "running",
        config: {
            videoModel: "muse2",
            videoSize: "16:9",
            videoResolution: "1080p",
            generateAudio: true,
            selectedVideoShotIds: ["s2"],
        },
        progress: {},
    }, { modelLabel: "Muse 2" });
    assert.equal(confirmed.status, "confirmed");
    assert.deepEqual(confirmed.details, [
        "视频模型：Muse 2",
        "画面规格：16:9 · 1080p",
        "生成音频：开启",
        "目标镜头：1 镜",
    ]);

    const cancelled = resolvePipelineVideoConfirmState(confirmMeta, {
        ...waiting,
        status: "canceled",
        progress: {},
    });
    assert.equal(cancelled.status, "cancelled");
});
