"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { Bot, Check, CloudUpload, Copy, Cpu, Images, KeyRound, Plug, Sparkles } from "lucide-react";

import { useUserStore } from "@/features/auth/stores/use-user-store";
import { useTranslation } from "@/features/locale/use-translation";
import { useCopyText } from "@/shared/hooks/use-copy-text";
import { cn } from "@/shared/lib/utils";

type AgentClientId = "codex" | "claude-code" | "cursor" | "antigravity" | "workbuddy" | "openclaw" | "generic";

const AGENT_CLIENTS: readonly { id: AgentClientId; label: string }[] = [
    { id: "codex", label: "Codex" },
    { id: "claude-code", label: "Claude Code" },
    { id: "cursor", label: "Cursor" },
    { id: "antigravity", label: "Antigravity" },
    { id: "workbuddy", label: "WorkBuddy" },
    { id: "openclaw", label: "OpenClaw" },
    { id: "generic", label: "MCP JSON" },
];

function buildClientSnippet(client: AgentClientId, mcpUrl: string, isChinese: boolean): string {
    const mcpJson = JSON.stringify({ mcpServers: { novanova: { type: "http", url: mcpUrl } } }, null, 2);
    switch (client) {
        case "codex":
            return isChinese
                ? `请帮我接入 NovaNova Studio 远程 MCP 插件，让我可以通过对话生成图片和视频：\n\n1. 添加 MCP 服务：codex mcp add novanova --url ${mcpUrl}\n2. 首次调用工具时如提示登录，请在浏览器中完成 NovaNova 账号 OAuth 授权。`
                : `Connect NovaNova Studio remote MCP so we can generate images and videos:\n\n1. Run: codex mcp add novanova --url ${mcpUrl}\n2. Complete the browser OAuth consent prompt on the first tool call.`;
        case "claude-code":
            return isChinese
                ? `请帮我连接 NovaNova Studio 远程 MCP 服务：\n\n1. 执行命令：claude mcp add --transport http novanova ${mcpUrl}\n2. 随后调用 list_models 并在弹出的浏览器窗口中授权 NovaNova 账号。`
                : `Connect NovaNova Studio remote MCP:\n\n1. Run: claude mcp add --transport http novanova ${mcpUrl}\n2. Run list_models and finish OAuth authorization in your browser.`;
        case "cursor":
        case "antigravity":
            return isChinese
                ? `请将以下远程 MCP 配置添加到你的 ${client === "cursor" ? "Cursor (.cursor/mcp.json)" : "Antigravity MCP"} 配置中，并在首次使用时完成 OAuth 登录授权：\n\n${mcpJson}`
                : `Add this remote MCP server to your ${client === "cursor" ? "Cursor (.cursor/mcp.json)" : "Antigravity MCP"} config and complete OAuth sign-in on first use:\n\n${mcpJson}`;
        case "workbuddy":
            return isChinese
                ? `请帮我在 WorkBuddy 中接入 NovaNova Studio 远程 MCP 服务（方式一：左侧「连接器」→「自定义连接器」填入地址 ${mcpUrl}；方式二：将以下配置写入 ~/.workbuddy/mcp.json），首次调用工具时在浏览器完成 OAuth 2.1 授权即可开始创作：\n\n${mcpJson}`
                : `Connect NovaNova Studio remote MCP in WorkBuddy (either via Connectors -> Custom Connector with URL ${mcpUrl}, or by adding this config to ~/.workbuddy/mcp.json) and complete OAuth 2.1 sign-in in your browser on first use:\n\n${mcpJson}`;
        case "openclaw":
            return isChinese
                ? `请为 OpenClaw 添加 NovaNova Studio 远程 MCP 工具源，并启用 OAuth 2.1 自动授权：\n\n${mcpJson}`
                : `Register NovaNova Studio as a remote HTTP MCP tool source in OpenClaw:\n\n${mcpJson}`;
        case "generic":
        default:
            return mcpJson;
    }
}

export default function PluginPage() {
    const translate = useTranslation();
    const copyText = useCopyText();
    const user = useUserStore((state) => state.user);
    const [selectedClient, setSelectedClient] = useState<AgentClientId>("codex");
    const [origin, setOrigin] = useState("");
    const [copiedSnippet, setCopiedSnippet] = useState(false);

    useEffect(() => {
        if (typeof window !== "undefined") {
            setOrigin(window.location.origin);
        }
    }, []);

    const mcpUrl = origin ? `${origin}/mcp` : "/mcp";
    const isChinese = translate.locale !== "en";
    const snippet = buildClientSnippet(selectedClient, mcpUrl, isChinese);

    const handleCopySnippet = () => {
        if (copyText(snippet)) {
            setCopiedSnippet(true);
            window.setTimeout(() => setCopiedSnippet(false), 1800);
        }
    };

    const capabilities = [
        {
            icon: Cpu,
            title: translate("plugin.capModelsTitle"),
            desc: translate("plugin.capModelsDesc"),
        },
        {
            icon: Images,
            title: translate("plugin.capAssetsTitle"),
            desc: translate("plugin.capAssetsDesc"),
        },
        {
            icon: CloudUpload,
            title: translate("plugin.capSyncTitle"),
            desc: translate("plugin.capSyncDesc"),
        },
    ];

    const examples = [
        {
            title: translate("plugin.exampleOneTitle"),
            prompt: translate("plugin.exampleOnePrompt"),
        },
        {
            title: translate("plugin.exampleTwoTitle"),
            prompt: translate("plugin.exampleTwoPrompt"),
        },
    ];

    return (
        <main className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-8 sm:px-6">
            {/* Hero */}
            <section className="flex flex-col items-center text-center">
                <div className="mb-4 flex items-center gap-2 rounded-full border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-1.5 text-xs text-[var(--studio-muted)]">
                    <Plug className="size-3.5 text-[var(--studio-action)]" aria-hidden="true" />
                    <span>Remote MCP + OAuth 2.1</span>
                </div>
                <h1 className="studio-title max-w-3xl text-2xl font-semibold sm:text-3xl">
                    {translate("plugin.heroTitle")}
                </h1>
                <p className="studio-subtitle mt-3 max-w-2xl text-sm leading-6">
                    {translate("plugin.heroSubtitle")}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] px-3.5 py-2 text-xs">
                    <span className="text-[var(--studio-muted)]">{translate("plugin.endpointLabel")}:</span>
                    <code className="font-mono text-[var(--studio-ink)]">{mcpUrl}</code>
                    <Button size="small" icon={<Copy className="size-3" />} onClick={() => copyText(mcpUrl)}>
                        {translate("plugin.copyEndpoint")}
                    </Button>
                </div>
            </section>

            {/* Client tabs + Two-step onboarding card */}
            <section className="studio-glass rounded-2xl p-5 sm:p-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--studio-line)] pb-4">
                    <div className="flex flex-wrap gap-2">
                        {AGENT_CLIENTS.map((client) => {
                            const active = client.id === selectedClient;
                            return (
                                <button
                                    key={client.id}
                                    type="button"
                                    onClick={() => setSelectedClient(client.id)}
                                    className={cn(
                                        "rounded-full border px-3.5 py-1.5 text-xs! font-medium transition",
                                        active
                                            ? "border-[var(--studio-action)] bg-[var(--studio-action)] text-[var(--studio-action-foreground)]!"
                                            : "border-[var(--studio-line)] bg-[var(--studio-surface)] text-[var(--studio-muted)]! hover:text-[var(--studio-ink)]!"
                                    )}
                                >
                                    {client.label}
                                </button>
                            );
                        })}
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--studio-line)] px-3 py-1 text-xs text-[var(--studio-muted)]">
                        <Bot className="size-3.5" aria-hidden="true" />
                        Plugin / MCP
                    </span>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                    {/* Step 1 */}
                    <div className="flex flex-col gap-3">
                        <div className="flex items-center gap-2.5">
                            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--studio-surface-soft)] text-xs font-semibold text-[var(--studio-ink)]">
                                {translate("plugin.stepOneBadge")}
                            </span>
                            <h2 className="studio-title text-base font-semibold">
                                {translate("plugin.stepOneTitle")}
                            </h2>
                        </div>
                        <p className="studio-subtitle text-xs leading-5">
                            {translate("plugin.stepOneDescription")}
                        </p>
                        <div className="relative rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] p-3.5">
                            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all pr-20 font-mono text-xs leading-5 text-[var(--studio-ink)]">
                                {snippet}
                            </pre>
                            <div className="absolute right-2.5 top-2.5">
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={copiedSnippet ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                                    onClick={handleCopySnippet}
                                >
                                    {translate("plugin.copyPrompt")}
                                </Button>
                            </div>
                        </div>
                    </div>

                    {/* Step 2 */}
                    <div className="flex flex-col justify-between gap-4 border-t border-[var(--studio-line)] pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                        <div className="flex flex-col gap-3">
                            <div className="flex items-center gap-2.5">
                                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--studio-surface-soft)] text-xs font-semibold text-[var(--studio-ink)]">
                                    {translate("plugin.stepTwoBadge")}
                                </span>
                                <h2 className="studio-title text-base font-semibold">
                                    {translate("plugin.stepTwoTitle")}
                                </h2>
                            </div>
                            <p className="studio-subtitle text-xs leading-5">
                                {translate("plugin.stepTwoDescription")}
                            </p>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                            <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3.5">
                                <div className="text-xs text-[var(--studio-muted)]">{translate("plugin.currentAccount")}</div>
                                <div className="mt-1 truncate text-sm font-medium text-[var(--studio-ink)]">
                                    {user?.displayName || user?.username || user?.email || "-"}
                                </div>
                            </div>
                            <div className="rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface)] p-3.5">
                                <div className="text-xs text-[var(--studio-muted)]">{translate("plugin.creditBalance")}</div>
                                <div className="mt-1 text-sm font-semibold text-[var(--studio-ink)]">
                                    {user?.creditBalance ?? "0"}
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 rounded-xl border border-[var(--studio-line)] bg-[var(--studio-surface-soft)] px-3.5 py-2.5 text-xs text-[var(--studio-muted)]">
                            <KeyRound className="size-4 shrink-0 text-[var(--studio-action)]" aria-hidden="true" />
                            <span>
                                {translate("plugin.authMethodTitle")}:{" "}
                                <strong className="font-medium text-[var(--studio-ink)]">{translate("plugin.authMethodValue")}</strong>
                            </span>
                        </div>
                    </div>
                </div>
            </section>

            {/* Capabilities */}
            <section className="flex flex-col gap-4">
                <h2 className="studio-title text-center text-lg font-semibold">
                    {translate("plugin.capabilitiesHeading")}
                </h2>
                <div className="grid gap-4 md:grid-cols-3">
                    {capabilities.map((item) => {
                        const Icon = item.icon;
                        return (
                            <article key={item.title} className="studio-glass flex flex-col gap-2.5 rounded-2xl p-5">
                                <div className="inline-flex size-9 items-center justify-center rounded-xl bg-[var(--studio-surface-soft)] text-[var(--studio-action)]">
                                    <Icon className="size-4" aria-hidden="true" />
                                </div>
                                <h3 className="studio-title text-sm font-semibold">{item.title}</h3>
                                <p className="studio-subtitle text-xs leading-5">{item.desc}</p>
                            </article>
                        );
                    })}
                </div>
            </section>

            {/* Example Prompts */}
            <section className="flex flex-col gap-4 pb-4">
                <h2 className="studio-title text-center text-lg font-semibold">
                    {translate("plugin.examplesHeading")}
                </h2>
                <div className="grid gap-4 md:grid-cols-2">
                    {examples.map((item) => (
                        <div key={item.title} className="studio-glass flex flex-col justify-between gap-3 rounded-2xl p-5">
                            <div>
                                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--studio-ink)]">
                                    <Sparkles className="size-4 text-[var(--studio-action)]" aria-hidden="true" />
                                    <span>{item.title}</span>
                                </div>
                                <p className="studio-subtitle mt-2 text-xs leading-5">{item.prompt}</p>
                            </div>
                            <div className="flex justify-end">
                                <Button size="small" icon={<Copy className="size-3" />} onClick={() => copyText(item.prompt)}>
                                    {translate("plugin.copyPrompt")}
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            </section>
        </main>
    );
}
