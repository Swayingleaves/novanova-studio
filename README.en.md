<p align="right"><a href="README.md">简体中文</a> · <b>English</b></p>

<p align="center">
  <img src="logo/novanovastudio.png" width="112" alt="Novanova Studio Logo">
</p>

<h1 align="center">Novanova Studio -> NanaiTV</h1>

<p align="center">
  <strong>An Agent-Powered Open-Source Platform for AI Visual Creation, Infinite Canvas, and AI Drama Production</strong>
</p>

<p align="center">
  Go from a single prompt or full novel to structured scripts, story bibles, 3D director staging, storyboards, and video generation on an <strong>infinite canvas</strong>.<br>
  Built with <code>Java 21 + Spring WebFlux + AgentScope + Next.js 16</code>, featuring multi-provider model routing, resilient async tasks, and a full operations console.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Source%20Available%20(No%20Resale)-orange.svg" alt="Source-Available License"></a>
  <img src="https://img.shields.io/badge/Java-21-orange.svg" alt="Java 21">
  <img src="https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg" alt="Spring Boot 3.5">
  <img src="https://img.shields.io/badge/Next.js-16-black.svg" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED.svg" alt="Docker Compose">
  <a href="https://github.com/swayingleaves/novanova-studio"><img src="https://img.shields.io/github/stars/swayingleaves/novanova-studio?style=social" alt="GitHub Stars"></a>
</p>

<p align="center">
  <a href="#-quick-start-in-3-minutes">🚀 Quick Start</a> ·
  <a href="#-feature-showcase">🎨 Showcase</a> ·
  <a href="https://nanai.tv/docs/en">📖 Docs</a> ·
  <a href="https://nanai.tv/">🌐 Live Site</a> ·
  <a href="#-contact--community">💬 Community</a>
</p>

> [!NOTE]
> **Online Demo**:
> - Live Demo: [nanai.tv](https://nanai.tv/)

<p align="center">
  <img src="github_images/homepage2-compressed.webp" alt="Novanova Studio Workbench">
</p>

---

## 🎯 Why Novanova Studio?

| Dimension | Typical AI Wrappers / Standalone Tools | Novanova Studio |
| --- | --- | --- |
| **Workspace** | Disconnected chat boxes and isolated forms | **Infinite Canvas + Agent Orchestration**: text, references, 3D staging, images, and videos share one persistent workspace |
| **AI Drama / Scripts** | Manual prompt copying with inconsistent characters across shots | **End-to-End Studio**: novel parsing → script & story bible → cast/location design → storyboard & frame-linked video |
| **Agent Architecture** | One-shot prompt rewriting or simple API proxying | Powered by **AgentScope Java**: reads canvas nodes and production stages to create, connect, and trigger tasks |
| **Task Reliability** | Long-running video generations drop or lose progress on refresh | **PostgreSQL + Redis Stream + SSE**: task locks, cancellation, polling recovery, and live event streaming |
| **Self-Hosting & Ops** | Keys exposed in client or missing team/billing primitives | Server-side key management with **users, teams, credits, payment settings, prompt library, and access logs** |

---

## 🎨 Feature Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="github_images/wxhb.png" alt="Infinite Canvas Workspace">
      <br>
      <b>Infinite Canvas & Agent Collaboration</b><br>
      <sub>Arrange prompts, references, and outputs on one canvas while the Agent reads and manipulates nodes directly</sub>
    </td>
    <td width="50%" align="center">
      <img src="github_images/nova-s2.png" alt="Multimodal Node Workflow">
      <br>
      <b>Multimodal Node Flows & Iterative Generation</b><br>
      <sub>Reference prior nodes, edit images, compare versions, and save reusable materials into your asset library</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="github_images/jbcz.png" alt="Novel Parsing and Script Studio">
      <br>
      <b>Novel-to-Script Studio</b><br>
      <sub>Break down novels or ideas into outlines, character relations, world-building, episodes, and structured scenes</sub>
    </td>
    <td width="50%" align="center">
      <img src="github_images/mjcz.png" alt="AI Comic and Short Drama Production">
      <br>
      <b>AI Comic & Short Drama Pipeline</b><br>
      <sub>Go from production plan and cast/location sheets to shot lists and continuous frame-linked video generation</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="github_images/fgk.png" alt="Style Presets, Prompt Library, and Workspace">
      <br>
      <b>Styles, Prompt Library & Asset Management</b><br>
      <sub>Built-in prompt covers, style presets, skill market, and shareable project links for creators and teams</sub>
    </td>
  </tr>
</table>

---

## 💖 Sponsors

<table align="center">
  <thead>
    <tr>
      <th align="center">Sponsor</th>
      <th align="center">Details</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center" width="33%">
        <img src="github_images/sponsor/yyzs.png" alt="Compshare" width="220" />
      </td>
      <td align="left" width="67%">
        <a href="https://www.compshare.cn/video-studio?ytag=GPU_YY_YX_git_novanova-studio">https://www.compshare.cn/video-studio?ytag=GPU_YY_YX_git_novanova-studio</a><br>
        Compshare provides cost-effective H3 video generation (text-to-video, first/last-frame, and multi-reference) up to 30s and 4K, with API access, high concurrency, and free starter credits via the partner link.
      </td>
    </tr>
    <tr>
      <td align="center" width="33%">
        <img src="github_images/sponsor/mt.jpg" alt="优云智算" width="220" />
      </td>
      <td align="left" width="67%">
        <br>
        MiniMax H3 视频生成 API｜秘塔科技 <br>
        秘塔科技提供高性价比的 MiniMax H3 视频生成服务：<br>
        视频生成1分钱一秒，我们准备了8000张GPU支撑服务：<br>
        768P 低至0.01元/秒，1080P 低至0.016元/秒。<br>
        支持直出30秒视频、API 兼容 OpenAI 协议、ComfyUI，比本地部署还便宜。<br>
        🎁通过 <a href="https://metaso.cn/minimax-h3/?s=novanova-studio">novanova-studio专属链接注册</a>，即可领取赠送额度及专属优惠。
      </td>
    </tr>
    <tr>
      <td align="center" width="33%">
        <img src="logo/novanovastudio-108x108.png" alt="Novanova Studio" width="108" />
      </td>
      <td align="left" width="67%">
        <a href="https://api.nanai.tv">https://api.nanai.tv</a><br>
        <b>nana Official API</b><br>
        Discounted official-link access for Seedance 2.0 and Wan 3.0 channels
      </td>
    </tr>
  </tbody>
</table>

---

## ✨ Core Capabilities

- **🎨 Infinite Canvas & 3D Director Desk**:
  - Compose text, images, videos, references, and generation chains in one space; the Canvas Agent reads canvas state to create, move, scale, connect, and run nodes.
  - Built-in **3D Director Desk**: poseable 3D character models, 20 motion presets with joint keyframes, Bezier/pen motion paths, camera timelines, and browser-side PNG/MP4 export directly back into canvas nodes.
- **📖 Novel Parsing & Script Creation**:
  - Structured screenplay workbench supporting story summaries, outlines, story events, character relations, world items, episode/scene breakdowns, and an AI script doctor.
- **🎬 AI Comic & Short Drama Production**:
  - End-to-end orchestration across `plan → script → cast → shot → media`, with automatic tail-frame-to-next-shot-first-frame continuity for video generation.
- **💬 Conversational Image/Video Generation & Prompt Optimization**:
  - Generate, edit with references, inspect history, and iterate in one session; separate optimization strategies for image and video prompts preserve your original input if optimization fails.
- **🧩 Skills & Multi-Stage Workflows**:
  - Configurable prompt skills and workflows (such as `first-last-frame-to-video`) with explicit media roles and tiered credit pricing.
- **🔌 Open Model & Storage Integration**:
  - Decoupled provider adapters with custom request/response template support; independent admin controls for display names, icons, capabilities, visibility, and credit billing.
  - Supports Tencent Cloud COS, Alibaba Cloud OSS, Qiniu Kodo, and [Cloudflare R2](docs-api/cloudflare-r2.md#english).
- **🔒 Enterprise-Ready Operations**:
  - Email & OAuth2 login, team workspaces, credits and transaction logs, admin-configured Alipay/WeChat Pay, notifications, and API access logs on a scalable Java stack.

---

## 🧠 An Agent Across the Creative Workflow

```mermaid
flowchart LR
    Creator[Creator] --> Workbench[Next.js Creation Workspace]
    Workbench --> Agent[AgentScope Agent Orchestration]
    Agent --> Tools[Tool Calls and Stage Decisions]
    Tools --> TaskService[AI Task Service]
    TaskService --> Database[(PostgreSQL Tasks and Assets)]
    TaskService --> Stream[(Redis Stream)]
    Stream --> Consumer[Task Consumer]
    Consumer --> Provider[AI Provider Adapter]
    Provider --> Events[Real-Time SSE Events]
    Events --> Workbench
    Workbench --> Context[Canvas, Scripts, Storyboards, and Assets]
```

| Stage | Agent & System Responsibilities | Creative Experience |
| --- | --- | --- |
| 1. Define intent | Accept natural language, media references, or novel text and route to the image, video, canvas, script, or drama Agent Profile. | Start from a single sentence, image, or story chapter. |
| 2. Choose tools | Use project and canvas context to call generation, editing, history-query, or canvas/storyboard tools. | No constant switching between disconnected pages. |
| 3. Create task | Validate model capabilities and credits, persist a snapshot in PostgreSQL, and publish to a Redis Stream consumer group. | Long-running generations never block your workflow. |
| 4. Execute & stream | Consumers invoke configured AI providers; status updates, tool calls, and results stream via SSE. | Real-time progress, cancellation, and error visibility. |
| 5. Preserve context | Outputs populate generation records, project stages, and canvas nodes, ready to save to the asset library. | Every follow-up round retains full creative context. |

---

## 🤖 Supported Models & Technical Architecture

### Supported Model Protocols

| Protocol | Image Models | Video Models |
| --- | --- | --- |
| `agnes` | agnes-image-2.x series | agnes-video-2.x series |
| `openai` (OpenAI-compatible) | gpt-image-2.x series | wan series |
| `gemini` | Nanobanana series | — |
| `seedance` | — | Seedance 2.x series |
| `minimax` | — | MiniMax-H3 series |

> Also supports **Evolink / Anthropic / loopling** channels and **custom request/response templates** configured from the admin console.

### Channel Integration and PR Policy

> [!IMPORTANT]
> **Third-Party Relay / API Gateway Channel PRs Are No Longer Accepted**
>
> To keep maintenance costs manageable and avoid tight coupling with third-party platforms, this repository no longer accepts PRs that add dedicated adapters for **third-party relay / API gateway providers** (for example, PRs like [#141](https://github.com/Swayingleaves/novanova-studio/pull/141) that bind specific third-party domains, custom routes, or provider-specific billing behaviors).
>
> - **For your own deployment**: Please reuse existing standard protocols (`openai`, `gemini`, `seedance`, `minimax`, etc.), configure **custom request/response templates** in the admin console, or maintain the adapter in your own fork.
> - **Welcome PRs**: Bug fixes, performance improvements, core features, native official-vendor protocol support, and documentation updates.

### Technical Stack

| Layer | Technologies | Purpose |
| --- | --- | --- |
| **Web** | Next.js 16, React 19, TypeScript, Ant Design 6, Tailwind CSS, Zustand, React Flow | Infinite canvas, 3D director desk, script/drama studio, and admin console |
| **Server** | Java 21, Spring Boot 3.5, Spring WebFlux, AgentScope Java, Fastjson2 | Reactive APIs, Agent orchestration, task scheduling, auth, and billing |
| **Data & Queue** | PostgreSQL 17, Flyway, R2DBC, Redis 8.6, Redis Stream | Persistent projects/tasks/assets, async delivery, locks, and recovery |
| **Deployment** | Docker Compose, Nginx, Node.js 22, Maven | Local dev dependencies, containerized builds, and Linux server deployment |

---

## 🚀 Quick Start in 3 Minutes

> Prerequisites: Docker Engine 24+ and Docker Compose v2.

### 1. Run with Docker Compose

```bash
# 1. Clone the repository
git clone https://github.com/swayingleaves/novanova-studio.git
cd novanova-studio

# 2. Create .env and generate a strong APP_SECRET_KEY
cp .env.example .env
openssl rand -base64 48

# 3. Build and start all services (PostgreSQL, Redis, Server, Web, Nginx)
docker compose up -d --build
```

Once running, open `http://127.0.0.1:5554` (update default admin credentials, `APP_SECRET_KEY`, and `FRONTEND_BASE_URL` in `.env` before exposing to the public internet).

### 2. Development & Production Guides

- 🛠️ **Run & Debug from Source**: [deploy_docs/local-source-development.md](deploy_docs/local-source-development.md)
- 🐳 **Full Docker Deployment Guide**: [deploy_docs/docker-deploy.md](deploy_docs/docker-deploy.md)

---

## 📁 Repository Layout

```text
.
├── web/                         # Next.js 16 frontend (canvas, 3D director desk, script & drama studio)
├── server/                      # Spring Boot 3.5 + WebFlux + AgentScope backend
│   ├── config/prompts/          # Image, video, canvas, script, drama, and storyboard Agent prompts
│   └── src/main/resources/      # Application config and Flyway database migrations
├── docker-compose.yml           # PostgreSQL, Redis, frontend, backend, and Nginx orchestration
├── .env.example                 # Example local and deployment environment variables
├── docs/                        # Public Chinese/English user documentation (MDX)
├── docs-api/                    # API, database, ADR, and engineering reference docs
├── deploy_docs/                 # Local development and Docker deployment guides
└── logo/                        # Project brand assets
```

---

## 📚 Documentation & Links

- 📖 **Documentation Portal**: [nanai.tv/docs/en](https://nanai.tv/docs/en) (MDX source in [`docs/`](docs/))
- 🧩 **Engineering & API Docs**: [docs-api/](docs-api/)
- 🧭 **Product Overview**: [PRODUCT.md](PRODUCT.md)
- 📄 **License**: [Source-Available License (MIT-based; allows internal modification & SaaS operation, prohibits resale of source/images, outsourcing & paid deployment)](LICENSE)
- 🔗 **Community Links**: [Linux Do](https://linux.do/) · [AgentScope Java](https://java.agentscope.io/v2/en/intro.html)

---

## 💬 Contact & Community

<table align="center">
  <thead>
    <tr>
      <th align="center">Contact the Author</th>
      <th align="center">WeChat Community Group</th>
      <th align="center">WeChat Community Group2</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center" width="33%">
        <img src="github_images/wechat_me.png" alt="Author WeChat QR Code" width="200" />
      </td>
      <td align="center" width="33%">
        <img src="github_images/wechat-group4.png" alt="WeChat Community Group QR Code" width="200" />
      </td>
      <td align="center" width="33%">
        <img src="github_images/wc-g-5.png" alt="Novanova Studio 交流群二维码2" width="200" />
      </td>
    </tr>
  </tbody>
</table>

📧 **Email**: `zhenglin.cn.cq@gmail.com`

---

## ⭐ Star History

If Novanova Studio helps your creative workflow or engineering project, please consider giving us a **Star**!

<a href="https://www.star-history.com/?repos=swayingleaves%2Fnovanova-studio&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=swayingleaves/novanova-studio&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=swayingleaves/novanova-studio&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=swayingleaves/novanova-studio&type=date&legend=top-left" />
 </picture>
</a>
