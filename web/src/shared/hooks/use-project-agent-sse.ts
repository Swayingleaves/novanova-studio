"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { useUserStore } from "@/features/auth/stores/use-user-store";
import {
    agentSubscribeEvents,
    type AgentEvent,
    type AgentTimelineItem,
    type SuspendedQuestionPayload,
} from "@/services/api/canvas-agent";
import { notifyInsufficientCredits, useInsufficientCreditsStore } from "@/features/credits/insufficient-credits";
import { mergeTimelineItems } from "@/shared/lib/agent-timeline";
import type { TokenUsageSummary } from "@/shared/lib/token-billing";

const EVENT_TYPES = [
    "thought-delta",
    "thought-complete",
    "text-delta",
    "tool-batch",
    "tool-execute",
    "tool-result",
    "ask-user-question",
    "task-complete",
    "canceled",
    "notice",
    "comic-drama-op-init",
    "comic-drama-op-item",
    "comic-drama-op-stream",
    "comic-drama-op-complete",
];

export type ProjectStreamStart = {
    sessionId: string;
    requestId: string;
    status: string;
};

type UseProjectAgentSSECallbacks = {
    onConnected?: () => void;
    onToolResult?: (callId: string, ok: boolean, message: string, data?: Record<string, unknown>) => void;
    onAskUserQuestion?: (payload: SuspendedQuestionPayload) => void;
    onTaskComplete?: (payload: {
        sessionId: string;
        messageId?: string;
        text: string;
        tokenUsage?: TokenUsageSummary | null;
        timeline: AgentTimelineItem[];
    }) => void;
    onCanceled?: (message: string, timeline: AgentTimelineItem[]) => void;
    onError?: (error: string, timeline: AgentTimelineItem[]) => void;
    onComicDramaOperationEvent?: (event: AgentEvent) => void;
};

/**
 * 漫剧与剧本工作台共用的长程流式 ReAct SSE Hook：
 * 复用统一 `/ai/agent/events` 通道，按 sessionId / requestId 归集思考流、工具批次、ask_user 卡片与完成事件。
 */
export function useProjectAgentSSE(callbacks: UseProjectAgentSSECallbacks) {
    const locale = useLocale();
    const token = useUserStore((state) => state.token);

    const [isRunning, setIsRunning] = useState(false);
    const [streamingText, setStreamingText] = useState("");
    const [liveTimeline, setLiveTimeline] = useState<AgentTimelineItem[]>([]);
    const [pendingQuestion, setPendingQuestion] = useState<SuspendedQuestionPayload | null>(null);

    const activeSessionIdRef = useRef<string>("");
    const activeRequestIdRef = useRef<string>("");
    const isRunningRef = useRef(false);
    const endedRequestIdsRef = useRef<string[]>([]);
    const pendingEventsRef = useRef<AgentEvent[]>([]);
    const liveTimelineRef = useRef<AgentTimelineItem[]>([]);
    const streamingTextRef = useRef("");
    const callbacksRef = useRef(callbacks);
    callbacksRef.current = callbacks;

    const esRef = useRef<EventSource | null>(null);
    const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const enabledRef = useRef(false);
    const sseOpenSeqRef = useRef(0);

    const updateTimeline = useCallback((updater: (prev: AgentTimelineItem[]) => AgentTimelineItem[]) => {
        const next = updater(liveTimelineRef.current);
        liveTimelineRef.current = next;
        setLiveTimeline(next);
    }, []);

    const updateStreamingText = useCallback((updater: (prev: string) => string) => {
        const next = updater(streamingTextRef.current);
        streamingTextRef.current = next;
        setStreamingText(next);
    }, []);

    const finishRunningState = useCallback((endedRequestId?: string) => {
        const endedRid = endedRequestId || activeRequestIdRef.current;
        if (endedRid) {
            endedRequestIdsRef.current = [...endedRequestIdsRef.current.filter((id) => id !== endedRid), endedRid].slice(-20);
        }
        isRunningRef.current = false;
        activeRequestIdRef.current = "";
        setIsRunning(false);
    }, []);

    const clearRoundBuffer = useCallback(() => {
        liveTimelineRef.current = [];
        streamingTextRef.current = "";
        setLiveTimeline([]);
        setStreamingText("");
    }, []);

    const handleEvent = useCallback((data: AgentEvent) => {
        const activeSid = activeSessionIdRef.current;
        if (!activeSid || data.sessionId !== activeSid) return;
        // 漫剧异步操作事件独立于对话 requestId，避免被对话回合终结过滤误吞
        if (
            data.type === "comic-drama-op-init"
            || data.type === "comic-drama-op-item"
            || data.type === "comic-drama-op-stream"
            || data.type === "comic-drama-op-complete"
        ) {
            callbacksRef.current.onComicDramaOperationEvent?.(data);
            return;
        }
        // 忽略已终结（完成/取消/失败）回合的迟到事件，防止界面重新跳回运行中
        if (data.requestId && endedRequestIdsRef.current.includes(data.requestId)) return;
        const activeRid = activeRequestIdRef.current;
        if (activeRid && data.requestId && data.requestId !== activeRid) return;

        const ensureRunningFromEvent = (eventRequestId?: string) => {
            if (!isRunningRef.current) {
                isRunningRef.current = true;
                setIsRunning(true);
            }
            if (!activeRequestIdRef.current && eventRequestId) {
                activeRequestIdRef.current = eventRequestId;
            }
        };

        switch (data.type) {
            case "thought-delta": {
                ensureRunningFromEvent(data.requestId);
                const thoughtId = data.thoughtId || `thought:${activeRid || "live"}`;
                const delta = data.thoughtDelta || "";
                if (!delta) return;
                updateTimeline((prev) => {
                    const idx = prev.findIndex((item) => item.id === thoughtId && item.kind === "thinking");
                    if (idx < 0) {
                        return [
                            ...prev,
                            {
                                id: thoughtId,
                                roundId: activeRid || undefined,
                                kind: "thinking",
                                status: "running",
                                title: "思考过程",
                                text: delta,
                                createdAt: Date.now(),
                            },
                        ];
                    }
                    return prev.map((item, i) => (i === idx ? { ...item, text: (item.text || "") + delta } : item));
                });
                return;
            }
            case "thought-complete": {
                ensureRunningFromEvent(data.requestId);
                const thoughtId = data.thoughtId || "";
                const durationMs = data.thoughtDurationMs ?? 0;
                updateTimeline((prev) =>
                    prev.map((item) =>
                        item.kind === "thinking" && (!thoughtId || item.id === thoughtId) && item.status === "running"
                            ? { ...item, status: "done", durationMs }
                            : item,
                    ),
                );
                return;
            }
            case "tool-batch": {
                ensureRunningFromEvent(data.requestId);
                const batchId = data.callId || String(data.resultData?.id || `batch-${Date.now()}`);
                const tools = Array.isArray(data.resultData?.tools)
                    ? (data.resultData.tools as Array<{ callId: string; name: string; status: string }>)
                    : [];
                updateTimeline((prev) => {
                    const idx = prev.findIndex((item) => item.id === batchId && item.kind === "tool-batch");
                    const nextItem: AgentTimelineItem = {
                        id: batchId,
                        roundId: activeRid || undefined,
                        kind: "tool-batch",
                        status: data.status || "done",
                        title: data.text || (data.status === "running" ? `正在执行 ${tools.length} 个工具` : `已执行 ${tools.length} 个工具`),
                        tools,
                        createdAt: idx >= 0 ? prev[idx].createdAt : Date.now(),
                    };
                    if (idx < 0) return [...prev, nextItem];
                    return prev.map((item, i) => (i === idx ? nextItem : item));
                });
                return;
            }
            case "tool-result": {
                callbacksRef.current.onToolResult?.(
                    data.callId || "",
                    Boolean(data.resultOk),
                    data.resultMessage || "",
                    data.resultData || undefined,
                );
                return;
            }
            case "text-delta": {
                if (!data.delta) return;
                ensureRunningFromEvent(data.requestId);
                updateStreamingText((prev) => prev + data.delta);
                return;
            }
            case "ask-user-question": {
                finishRunningState();
                const payload: SuspendedQuestionPayload = {
                    requestId: data.requestId,
                    callId: data.callId || String(data.resultData?.callId || ""),
                    questions: Array.isArray(data.resultData?.questions)
                        ? (data.resultData.questions as SuspendedQuestionPayload["questions"])
                        : [],
                    tokenUsage: data.tokenUsage,
                };
                setPendingQuestion(payload.questions.length ? payload : null);
                callbacksRef.current.onAskUserQuestion?.(payload);
                return;
            }
            case "task-complete": {
                const finalText = (data.text || streamingTextRef.current || "").trim();
                const capturedTimeline = liveTimelineRef.current;
                finishRunningState(data.requestId);
                clearRoundBuffer();
                setPendingQuestion(null);
                callbacksRef.current.onTaskComplete?.({
                    sessionId: activeSid,
                    messageId: data.messageId,
                    text: finalText,
                    tokenUsage: data.tokenUsage,
                    timeline: capturedTimeline,
                });
                return;
            }
            case "canceled": {
                const capturedTimeline = liveTimelineRef.current;
                finishRunningState(data.requestId);
                clearRoundBuffer();
                callbacksRef.current.onCanceled?.(data.text || "已停止生成", capturedTimeline);
                return;
            }
            case "error": {
                notifyInsufficientCredits(
                    data.systemMessage?.key,
                    data.errorMessage,
                    data.requestId ? `agent:${data.requestId}` : undefined,
                    useInsufficientCreditsStore.getState().scope,
                );
                const capturedTimeline = liveTimelineRef.current;
                finishRunningState(data.requestId);
                clearRoundBuffer();
                callbacksRef.current.onError?.(data.errorMessage || "请求执行失败", capturedTimeline);
                return;
            }
            default:
                return;
        }
    }, [clearRoundBuffer, finishRunningState, updateStreamingText, updateTimeline]);

    const handleEventRef = useRef(handleEvent);
    handleEventRef.current = handleEvent;

    const connectSSE = useCallback(() => {
        if (reconnectRef.current) {
            clearTimeout(reconnectRef.current);
            reconnectRef.current = null;
        }
        esRef.current?.close();
        const es = agentSubscribeEvents();
        esRef.current = es;

        const dispatch = (event: AgentEvent) => {
            const isOpEvent = event.type === "comic-drama-op-init"
                || event.type === "comic-drama-op-item"
                || event.type === "comic-drama-op-stream"
                || event.type === "comic-drama-op-complete";
            if (!activeSessionIdRef.current) {
                if (pendingEventsRef.current.length >= 256) pendingEventsRef.current.shift();
                pendingEventsRef.current.push(event);
                return;
            }
            if (isOpEvent) {
                handleEventRef.current(event);
                return;
            }
            if (isRunningRef.current && !activeRequestIdRef.current) {
                if (pendingEventsRef.current.length >= 256) pendingEventsRef.current.shift();
                pendingEventsRef.current.push(event);
                return;
            }
            handleEventRef.current(event);
        };

        es.onopen = () => {
            if (!enabledRef.current || esRef.current !== es) return;
            sseOpenSeqRef.current += 1;
            callbacksRef.current.onConnected?.();
        };

        for (const type of EVENT_TYPES) {
            es.addEventListener(type, (raw: Event) => {
                const msg = raw as MessageEvent;
                if (!msg.data) return;
                try {
                    dispatch(JSON.parse(msg.data) as AgentEvent);
                } catch {
                    // 忽略非 JSON 事件
                }
            });
        }
        es.addEventListener("error", (raw: Event) => {
            const msg = raw as MessageEvent;
            if (!msg.data) return;
            try {
                dispatch({ ...(JSON.parse(msg.data) as AgentEvent), type: "error" });
            } catch {
                // 忽略
            }
        });
        es.onerror = (event) => {
            if (event instanceof MessageEvent && event.data) return;
            if (!enabledRef.current || esRef.current !== es || reconnectRef.current) return;
            reconnectRef.current = setTimeout(() => {
                reconnectRef.current = null;
                if (enabledRef.current && esRef.current === es) connectSSE();
            }, 3000);
        };
    }, []);

    useEffect(() => {
        if (!token) {
            enabledRef.current = false;
            if (reconnectRef.current) clearTimeout(reconnectRef.current);
            esRef.current?.close();
            esRef.current = null;
            return;
        }
        enabledRef.current = true;
        connectSSE();
        return () => {
            enabledRef.current = false;
            if (reconnectRef.current) clearTimeout(reconnectRef.current);
            esRef.current?.close();
            esRef.current = null;
        };
    }, [token, locale, connectSSE]);

    const isComicDramaOpType = (type: string) =>
        type === "comic-drama-op-init"
        || type === "comic-drama-op-item"
        || type === "comic-drama-op-stream"
        || type === "comic-drama-op-complete";

    const flushPending = useCallback((sid: string, rid: string) => {
        const queued = pendingEventsRef.current;
        pendingEventsRef.current = [];
        for (const ev of queued) {
            if (ev.sessionId !== sid) continue;
            if (isComicDramaOpType(ev.type) || !ev.requestId || ev.requestId === rid) {
                handleEventRef.current(ev);
            }
        }
    }, []);

    /** 仅在尚未绑定会话时绑定异步操作返回的 sessionId，并回放暂存的 comic-drama-op-* 事件而不干扰对话状态。 */
    const ensureOperationSession = useCallback((sessionId: string) => {
        if (!sessionId || activeSessionIdRef.current) return;
        activeSessionIdRef.current = sessionId;
        const queued = pendingEventsRef.current;
        pendingEventsRef.current = [];
        const remaining: AgentEvent[] = [];
        for (const ev of queued) {
            if (ev.sessionId === sessionId && isComicDramaOpType(ev.type)) {
                handleEventRef.current(ev);
            } else {
                remaining.push(ev);
            }
        }
        pendingEventsRef.current = remaining;
    }, []);

    const bindSession = useCallback((sessionId: string) => {
        activeSessionIdRef.current = sessionId;
        activeRequestIdRef.current = "";
        isRunningRef.current = false;
        pendingEventsRef.current = [];
        setIsRunning(false);
        clearRoundBuffer();
        setPendingQuestion(null);
    }, [clearRoundBuffer]);

    const getOpenSeq = useCallback(() => sseOpenSeqRef.current, []);

    /** 恢复并接管后端仍在执行的对话回合（切页返回或断线重连后对账）。 */
    const attachActiveTurn = useCallback((params: {
        sessionId: string;
        requestId: string;
        timeline?: AgentTimelineItem[];
        streamingText?: string;
    }) => {
        const sameRequest = activeSessionIdRef.current === params.sessionId
            && activeRequestIdRef.current === params.requestId
            && isRunningRef.current;
        activeSessionIdRef.current = params.sessionId;
        activeRequestIdRef.current = params.requestId;
        isRunningRef.current = true;
        setIsRunning(true);
        setPendingQuestion(null);

        const incomingTimeline = params.timeline || [];
        const nextTimeline = sameRequest
            ? (() => {
                  const byId = new Map<string, AgentTimelineItem>();
                  const merged: AgentTimelineItem[] = [];
                  for (const item of [...incomingTimeline, ...liveTimelineRef.current]) {
                      if (!item?.id) continue;
                      if (!byId.has(item.id)) {
                          byId.set(item.id, item);
                          merged.push(item);
                      } else {
                          const prev = byId.get(item.id)!;
                          const prevTextLen = prev.text?.length ?? 0;
                          const curTextLen = item.text?.length ?? 0;
                          const preferred = item.status === "done" || curTextLen >= prevTextLen ? item : prev;
                          byId.set(item.id, preferred);
                          const idx = merged.findIndex((entry) => entry.id === item.id);
                          if (idx >= 0) merged[idx] = preferred;
                      }
                  }
                  return merged;
              })()
            : incomingTimeline;
        liveTimelineRef.current = nextTimeline;
        setLiveTimeline(nextTimeline);

        const incomingText = params.streamingText || "";
        const nextText = sameRequest && streamingTextRef.current.length > incomingText.length
            ? streamingTextRef.current
            : incomingText;
        streamingTextRef.current = nextText;
        setStreamingText(nextText);

        const queued = pendingEventsRef.current;
        pendingEventsRef.current = [];
        const replayTypes = new Set(["tool-batch", "tool-result", "task-complete", "ask-user-question", "canceled", "error"]);
        for (const ev of queued) {
            if (ev.sessionId !== params.sessionId) continue;
            if (isComicDramaOpType(ev.type)) {
                handleEventRef.current(ev);
                continue;
            }
            if ((!ev.requestId || ev.requestId === params.requestId) && replayTypes.has(ev.type)) {
                handleEventRef.current(ev);
            }
        }
    }, []);

    const executeStart = useCallback(async (starter: () => Promise<ProjectStreamStart>, keepTimeline = false) => {
        if (isRunningRef.current) return;
        isRunningRef.current = true;
        activeRequestIdRef.current = "";
        pendingEventsRef.current = [];
        setIsRunning(true);
        if (!keepTimeline) {
            clearRoundBuffer();
        } else {
            streamingTextRef.current = "";
            setStreamingText("");
        }
        try {
            const started = await starter();
            if (started.sessionId) {
                activeSessionIdRef.current = started.sessionId;
            }
            activeRequestIdRef.current = started.requestId || "";
            flushPending(activeSessionIdRef.current, activeRequestIdRef.current);
            return started;
        } catch (err) {
            finishRunningState();
            throw err;
        }
    }, [clearRoundBuffer, finishRunningState, flushPending]);

    const runTurn = useCallback(
        (starter: () => Promise<ProjectStreamStart>) => executeStart(starter, false),
        [executeStart],
    );

    const resumeQuestion = useCallback(
        async (
            resumer: () => Promise<ProjectStreamStart>,
            options?: { answeredItem?: AgentTimelineItem; prefixTimeline?: AgentTimelineItem[] },
        ) => {
            const previousTimeline = liveTimelineRef.current;
            const previousPending = pendingQuestion;
            setPendingQuestion(null);
            if (options?.answeredItem || options?.prefixTimeline?.length) {
                const base = options?.prefixTimeline?.length
                    ? mergeTimelineItems(options.prefixTimeline, previousTimeline)
                    : previousTimeline;
                const next = options?.answeredItem
                    ? mergeTimelineItems(base, [options.answeredItem])
                    : base;
                liveTimelineRef.current = next;
                setLiveTimeline(next);
            }
            try {
                return await executeStart(resumer, true);
            } catch (error) {
                liveTimelineRef.current = previousTimeline;
                setLiveTimeline(previousTimeline);
                setPendingQuestion(previousPending);
                throw error;
            }
        },
        [executeStart, pendingQuestion],
    );

    const cancelTurn = useCallback(async (canceler: (sessionId: string) => Promise<void>) => {
        const sid = activeSessionIdRef.current;
        if (!sid) return;
        await canceler(sid);
    }, []);

    return {
        isRunning,
        streamingText,
        liveTimeline,
        pendingQuestion,
        setPendingQuestion,
        bindSession,
        ensureOperationSession,
        attachActiveTurn,
        getOpenSeq,
        runTurn,
        resumeQuestion,
        cancelTurn,
        clearRoundBuffer,
    };
}
