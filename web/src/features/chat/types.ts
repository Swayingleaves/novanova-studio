import type { AgentAction, AgentTimelineItem } from "@/services/api/canvas-agent";

export type ChatRole = "user" | "assistant" | "system" | "tool" | "error";

export type ChatMessageItem = {
  id: string;
  role: ChatRole;
  title?: string;
  text: string;
  meta?: string;
  detail?: unknown;
  attachments?: ChatAttachment[];
  generationStyles?: ChatGenerationStyle[];
  /** 该用户消息发送时选中的技能快照（当前会话聊天区展示用，与历史区 round.skill 一致） */
  skill?: { id: number; name: string; targetType: string } | null;
  action?: AgentAction;
  /** 本轮用户提交 ask_user_questions 后生成的问答回显时间线项。 */
  questionEcho?: AgentTimelineItem;
};

export type ChatGenerationStyle = {
  id: number;
  name: string;
  generationType: "image" | "video";
  stylePrompt?: string;
};

export type ChatAttachment = {
  id: string;
  name: string;
  url: string;
  type?: string;
  /** 媒体存储键，用于回显时优先读取缓存并自动续签私有存储桶临时地址。 */
  storageKey?: string;
};

export type ThinkingBlockState = {
  id: string;
  text: string;
  durationMs: number;
  collapsed: boolean;
};

export type ToolCallState = {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
  status: "executing" | "success" | "failed" | "canceled" | "noop";
  progress: number;
  taskId?: string;
  resultMessage?: string;
  resultData?: Record<string, unknown>;
};

export type AgentActivityType = "plan-created" | "plan-task-status" | "prompt-prepared" | "tool-execute";

export type AgentActivityStatus = "pending" | "running" | "success" | "failed" | "canceled" | "skipped";

export type AgentActivityState = {
  id: string;
  type: AgentActivityType;
  title: string;
  description?: string;
  status: AgentActivityStatus;
  progress?: number;
};
