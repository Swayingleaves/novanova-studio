<p align="right"><b>简体中文</b> · <a href="README.en.md">English</a></p>

<p align="center">
  <img src="logo/novanovastudio.png" width="112" alt="Novanova Studio Logo">
</p>

<h1 align="center">Novanova Studio -> NanaiTV</h1>

<p align="center">
  <strong>Agent 驱动的一站式 AI 视觉创作、无限画布与漫剧 / 短剧全流程开源平台</strong>
</p>

<p align="center">
  从一句灵感或一本小说出发，在<strong>无限画布</strong>中贯通剧本拆解、世界观与角色沉淀、3D 导演台构图、分镜编排与图生视频成片；<br>
  基于 <code>Java 21 + Spring WebFlux + AgentScope + Next.js 16</code> 打造，内置多渠道模型聚合、异步任务恢复与完整运营管理后台。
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
  <a href="#-3-分钟快速启动">🚀 快速部署</a> ·
  <a href="#-核心场景一览">🎨 功能展示</a> ·
  <a href="https://nanai.tv/docs/zh-cn">📖 在线文档</a> ·
  <a href="https://nanai.tv/">🌐 在线体验</a> ·
  <a href="#-联系作者与交流群">💬 加入交流群</a>
</p>

> [!NOTE]
> **在线体验与渠道说明**：
> - 在线体验地址：[nanai.tv](https://nanai.tv/)（如果觉得自建部署或对接渠道较麻烦，可直接在线体验）
> - 官方高性价比渠道：`seedance` 系列最低 4 折官转 API（支持 30s 2.5 按条计费）、`minimax-h3` 高清最低 5 分钱/秒、`gpt-image-2.5 / 2.6` 最低 5 分钱/张。

<p align="center">
  <img src="github_images/homepage2-compressed.webp" alt="Novanova Studio 首页工作台截图">
</p>

---

## 🎯 为什么选择 Novanova Studio？

市面上已经有很多 AI 绘图前端或 API 聚合套壳工具，但真正用于**连续创作**和**团队/商业化落地**时，往往会遇到上下文割裂、长任务丢状态、缺乏编排能力等问题。Novanova Studio 从工程架构和创作流两条主线解决这些痛点：

| 维度 | 传统 AI 工具 / 套壳前端 | Novanova Studio |
| --- | --- | --- |
| **创作形态** | 聊天框与单页表单割裂，出图后只能下载再上传 | **无限画布 + Agent 编排**：文字、参考图、3D 导演台、图片、视频在同一空间流转 |
| **漫剧 / 短剧** | 手动复制提示词，角色与画风难以跨镜头保持一致 | **全流程工作台**：小说解析 → 剧本与世界观 → 角色/场景定妆 → 分镜与首尾帧衔接成片 |
| **Agent 能力** | 仅作一次性文本润色或简单接口转发 | 基于 **AgentScope Java**，可读取画布节点与工程阶段状态，直接驱动创建、连线与媒体任务 |
| **任务可靠性** | 长耗时视频生成容易超时断连，刷新即丢失 | **PostgreSQL + Redis Stream 消费组 + SSE 实时流**，支持任务锁、取消与失败恢复 |
| **私有化与运营** | 密钥放前端或缺少后台，难以多人使用与计费 | 服务端集中管理密钥，自带**用户、团队、积分计费、支付、提示词库、模型模板与访问日志** |

---

## 🎨 核心场景一览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="github_images/wxhb.png" alt="无限画布创作工作台">
      <br>
      <b>无限画布与 Agent 协同</b><br>
      <sub>把提示词、参考图、生成结果和连线关系放到同一张画布，Agent 可直接读写节点并推进下一步生成</sub>
    </td>
    <td width="50%" align="center">
      <img src="github_images/nova-s2.png" alt="Novanova Studio 多节点工作流">
      <br>
      <b>多模态节点流与风格化出图</b><br>
      <sub>支持引用历史节点、参考图编辑、多版本对比与一键沉淀进资产库，保持连续创作上下文</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="github_images/jbcz.png" alt="小说解析与剧本创作工作台">
      <br>
      <b>小说解析与结构化剧本创作</b><br>
      <sub>支持从小说素材或灵感拆解故事大纲、人物关系、世界观设定与分集分场剧本，配套剧本医生协助改稿</sub>
    </td>
    <td width="50%" align="center">
      <img src="github_images/mjcz.png" alt="AI 漫剧与短剧生产工作台">
      <br>
      <b>AI 漫剧 / 短剧全链路生产</b><br>
      <sub>贯通制作方案、角色/场景定妆、分镜脚本与视频出片，支持前镜尾帧自动衔接下一镜首帧</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="github_images/fgk.png" alt="风格库、提示词广场与工作台界面">
      <br>
      <b>风格预设、提示词库与资产管理</b><br>
      <sub>内置可运营的提示词封面、风格配置、技能市场与公开分享页，兼顾个人创作沉浸感与团队协同</sub>
    </td>
  </tr>
</table>

---

## 💖 感谢赞助商的鼎力支持

<table align="center">
  <thead>
    <tr>
      <th align="center">赞助商</th>
      <th align="center">简介与专属优惠</th>
    </tr>
  </thead>
  <tbody>
      <tr>
        <td align="center" width="33%">
          <img src="github_images/sponsor/yyzs.png" alt="优云智算" width="220" />
        </td>
        <td align="left" width="67%">
          <a href="https://www.compshare.cn/video-studio?ytag=GPU_YY_YX_git_novanova-studio">https://www.compshare.cn/video-studio?ytag=GPU_YY_YX_git_novanova-studio</a><br>
          优云智算提供高性价比 H3 视频生成服务，涵盖文生视频、首尾帧及全能参考。支持最长 30s 视频、4K 画质，768P 仅 0.08 元/秒。支持 API 调用、企业高并发、自助开票。通过专属链接注册，即可领取免费赠送额度。
        </td>
      </tr>
      <tr>
        <tr>
          <td align="center" width="33%">
            <img src="github_images/sponsor/mt.jpg" alt="优云智算" width="220" />
          </td>
          <td align="left" width="67%">
            视频生成 API｜秘塔科技  <br>
            【MiniMax H3】视频生成1分钱一秒，我们准备了8000张GPU支撑服务： <br>
            768P 低至0.01元/秒，1080P 低至0.016元/秒。 <br>
            支持直出30秒视频、API 兼容 OpenAI 协议、ComfyUI，比本地部署还便宜。  <br>
            【HappyWan】限时折扣：5.8折！ <br>
            🎁 通过 [novanova-studio专属链接注册]( https://metaso.cn/minimax-h3/?s=novanova-studio )，即可领取赠送额度及专属优惠。 <br>
          </td>
        </tr>
        <tr>
          <td align="center">
            <img src="github_images/sponsor/hiapi.png" alt="HiAPI" width="220" />
          </td>
          <td align="left">
            <a href="https://hiapi.ai/invite/nanai-tv?utm_source=github&utm_medium=sponsor&utm_campaign=novanova-studio">https://hiapi.ai</a><br>
            <b>HiAPI｜短剧全流程模型 API：一个 Key，低价出图 + 多模型全齐</b><br>
            <b>定妆/分镜出图</b>：Nano Banana 2.1 低至 &#36;0.011/张，另有 GPT Image 2.6、Seedream。<b>短剧视频模型</b>：Vidu、Kling 多图参考生视频，锁住跨镜头角色一致；OmniHuman、HeyGen 数字人对口型，直出对白镜头；Veo、Runway 扛起高质量关键镜头。按量付费、无月费，任务失败自动退额度。<br>
            🎁 Novanova 用户专享：通过<a href="https://hiapi.ai/invite/nanai-tv?utm_source=github&utm_medium=sponsor&utm_campaign=novanova-studio">专属链接</a>注册送 200 积分，首充在官网最高 12% 加赠的基础上，再多送 5%。
          </td>
        </tr>
        <tr>
          <td align="center" width="33%">
            <img src="logo/novanovastudio-108x108.png" alt="Novanova Studio" width="108" />
          </td>
          <td align="left" width="67%">
            <a href="https://api.nanai.tv">https://api.nanai.tv</a><br>
            <b>nana 官方 API</b><br>
            seedance2.0、wan3.0 渠道超低折扣；官链返回~
          </td>
        </tr>
  </tbody>
</table>

---

## ✨ 核心能力全景

- **🎨 无限画布 & 3D 导演台**：
  - 在画布中自由编排文本、图片、视频、参考图与生成流；画布 Agent 可读取当前画布状态并执行创建、更新、移动、缩放、删除和连线操作。
  - 内置 **3D 导演台**：支持三维人体模型、20 种动作预设与关节姿态关键帧、钢笔/贝塞尔运动轨迹、多段机位轨道与浏览器本地导出 PNG / MP4 回填为画布节点，为图生视频提供精准构图与动态控制。
- **📖 小说解析与剧本创作**：
  - 面向中文叙事场景打造的剧本工作台：自动归纳素材、生成故事梗概、大纲主支线、核心事件、人物关系图谱、世界观设定与分集分场正文（动作 / 对白 / 旁白 / 转场），支持全书分批改编与剧本医生审校。
- **🎬 AI 漫剧 & 短剧工作台**：
  - 按 `制作方案 (plan) → 剧本 (script) → 角色与场景定妆 (cast) → 分镜镜头 (shot) → 视频成片` 推进，各阶段产物结构化沉淀，支持单镜定向重做及首尾帧连续衔接。
- **💬 对话式图片 / 视频生成与提示词优化**：
  - 在同一会话中完成生成、参考图编辑、历史结果引用与多轮迭代；图片与视频采用独立提示词优化策略，优化成功后再回填输入框，失败不破坏原始提示词。
- **🧩 技能（Skills）与工作流编排**：
  - 支持引导式技能配置与多阶段工作流（如首尾帧视频工作流 `first-last-frame-to-video`），方便按团队业务扩展自定义创作流程。
- **🔌 开放式模型与存储接入**：
  - 渠道适配器与模型能力配置解耦，支持通过请求/响应模板接入自有图片或视频接口；模型名称、图标、能力、启停状态与按规格分档的积分计费规则均可在管理后台独立维护。
  - 对象存储支持腾讯云 COS、阿里云 OSS、七牛云 Kodo 和 [Cloudflare R2](docs-api/cloudflare-r2.md)。
- **🔒 企业级工程底座与运营体系**：
  - 邮箱登录、OAuth2 登录、团队空间、积分与充值/兑换记录、支付宝/微信支付后台配置、通知系统、接口访问日志，架构基于主流 Java 生态，便于向 SpringCloud / K8s 微服务演进。

---

## 🧠 Agent 贯穿创作链路

Agent 不是单独的聊天窗口，也不是一次性转发请求的网关，而是贯穿“意图理解 → 工具决策 → 异步任务 → 实时反馈 → 上下文沉淀”的中枢：

```mermaid
flowchart LR
    Creator[创作者] --> Workbench[Next.js 创作工作台]
    Workbench --> Agent[AgentScope Agent 编排]
    Agent --> Tools[工具调用与阶段决策]
    Tools --> TaskService[AI 任务服务]
    TaskService --> Database[(PostgreSQL 任务与资产)]
    TaskService --> Stream[(Redis Stream)]
    Stream --> Consumer[任务消费者]
    Consumer --> Provider[AI 渠道适配器]
    Provider --> Events[SSE 实时事件流]
    Events --> Workbench
    Workbench --> Context[画布、剧本、分镜与资产库]
```

| 阶段 | 系统与 Agent 职责 | 创作者体验 |
| --- | --- | --- |
| 1. 理解意图 | 接收自然语言、参考图/视频或小说文本，匹配图片、视频、画布、剧本或短剧 Agent Profile。 | 从一句话、一张参考图或章节文本直接开局。 |
| 2. 选择工具 | 基于当前画布节点或工程阶段，自主调用生成、编辑、历史查询或画布/分镜操作工具。 | 无需在多个割裂的功能页面间反复跳转。 |
| 3. 投递任务 | 校验模型能力与积分余额，写入 PostgreSQL 快照并投递到 Redis Stream 消费组。 | 长耗时视频任务异步执行，不阻塞当前创作。 |
| 4. 实时反馈 | 消费者调用对应 AI 渠道，状态变更、工具执行和结果通过 SSE 实时推回前端。 | 对话与画布内实时看到进度、取消与异常原因。 |
| 5. 沉淀复用 | 结果自动写入生成记录与项目阶段，回填画布节点并可一键收入资产库供下一轮引用。 | 每一轮修改与续写都保留完整的创作上下文。 |

---

## 🤖 支持的模型渠道与技术栈

### 已适配模型协议

| 协议标识 | 图片模型示例 | 视频模型示例 | 扩展方式 |
| --- | --- | --- | --- |
| `agnes` | agnes-image-2.x 系列 | agnes-video-2.x 系列 | 渠道适配器 |
| `openai`（OpenAI 兼容） | gpt-image-2.x 系列 | wan 系列 | 兼容标准协议与自定义模板 |
| `gemini` | Nanobanana 系列 | — | 官方 / 代理协议 |
| `seedance` | — | Seedance 2.x 系列 | 原生任务与首尾帧参考 |
| `minimax` | — | MiniMax-H3 系列 | 原生高清视频协议 |

> 管理后台还支持 **Evolink / Anthropic / loopling** 等渠道接入以及**自定义请求/响应模板**，关闭的模型不会出现在前端用户下拉列表中。

### 渠道接入与 PR 说明

> [!IMPORTANT]
> **不再接受第三方中转站 / API 网关渠道 PR**
>
> 为控制代码维护成本并避免引入第三方平台专属耦合，本仓库不再合并新增**第三方中转站 / API 聚合网关专属适配器**的 PR（例如类似 [#141](https://github.com/Swayingleaves/novanova-studio/pull/141) 这种绑定特定中转站接口、域名或计费体系的渠道接入）。
>
> - **自用接入**：请直接复用现有标准协议（`openai`、`gemini`、`seedance`、`minimax` 等）或使用管理后台的**自定义请求/响应模板**进行配置，也可在自己的 Fork 分支中维护。
> - **欢迎的 PR**：Bug 修复、性能优化、核心功能改进、模型厂商官方原生协议适配以及文档完善。

### 技术架构

| 层级 | 核心技术栈 | 职责说明 |
| --- | --- | --- |
| **前端工作台** | Next.js 16, React 19, TypeScript, Ant Design 6, Tailwind CSS, Zustand, React Flow | 无限画布、3D 导演台、剧本/漫剧工作台、对话创作与管理后台 |
| **后端服务** | Java 21, Spring Boot 3.5, Spring WebFlux, AgentScope Java, Fastjson2 | 全响应式 API、Agent 编排、任务调度、鉴权与计费服务 |
| **数据与异步队列** | PostgreSQL 17, Flyway, R2DBC, Redis 8.6, Redis Stream | 持久化任务/资产/剧本数据，异步队列分发、任务锁与断点恢复 |
| **部署与运维** | Docker Compose, Nginx, Node.js 22, Maven | 容器化一键编排、反向代理与生产环境部署 |

---

## 🚀 3 分钟快速启动

> 环境要求：Docker Engine 24+、Docker Compose v2。

### 1. 一键启动（Docker Compose）

```bash
# 1. 克隆仓库
git clone https://github.com/swayingleaves/novanova-studio.git
cd novanova-studio

# 2. 复制环境变量并生成安全密钥（写入 APP_SECRET_KEY= 后）
cp .env.example .env
openssl rand -base64 48

# 3. 构建并启动全套服务（PostgreSQL、Redis、后端、前端、Nginx）
docker compose up -d --build
```

启动完成后，默认通过 `http://127.0.0.1:5554` 访问（端口与默认管理员账号可在 `.env` 中修改，公网部署前请务必修改默认密码与 `FRONTEND_BASE_URL`）。

### 2. 进阶开发与生产部署文档

- 🛠️ **本地源码启动与调试**：[deploy_docs/local-source-development.md](deploy_docs/local-source-development.md)
- 🐳 **完整 Docker 生产部署指南**：[deploy_docs/docker-deploy.md](deploy_docs/docker-deploy.md)（含 HTTPS 反代、`TRUSTED_PROXY_ADDRESSES`、后台支付与邮件配置说明）

<details>
<summary>📌 已有数据库升级与 Flyway 迁移注意事项（新部署开源版可忽略）</summary>

Docker 部署会自动执行 Flyway 迁移：
- **新建开源数据库**：默认加载 `classpath:db/migration-community`。
- **原企业版继承数据库**：必须在 `.env` 中设置 `FLYWAY_MIGRATION_LOCATION=classpath:db/migration`（保留线上 V1–V76）。
- **原开源版升级**：沿用社区历史，从 V38 升级至 V77。已有数据库不可切换或混用两套迁移目录，升级前请先备份并参考 [数据库迁移说明](docs-api/backend-database.md#合并后的数据库迁移历史)。

生产环境还请妥善配置 `APP_SECRET_KEY`、`FRONTEND_BASE_URL`、`TRUSTED_PROXY_ADDRESSES`。

</details>

---

## 📁 目录说明

```text
.
├── web/                         # Next.js 16 前端工作台（无限画布、3D 导演台、剧本、漫剧、后台）
├── server/                      # Spring Boot 3.5 + WebFlux + AgentScope 后端服务
│   ├── config/prompts/          # 图片、视频、画布、剧本、漫剧、分镜等 Agent 提示词模板
│   └── src/main/resources/      # 应用配置与 Flyway 数据库迁移脚本
├── docker-compose.yml           # PostgreSQL、Redis、前后端与 Nginx 容器编排
├── .env.example                 # 本地开发与生产部署环境变量样例
├── docs/                        # 中英文用户使用文档源码（MDX）
├── docs-api/                    # API 设计、数据库说明与工程参考文档
├── deploy_docs/                 # 本地开发与 Docker 部署文档
└── logo/                        # 项目品牌资源
```

---

## 📚 相关文档与社区链接

- 📖 **在线文档站**：[nanai.tv/docs/zh-cn](https://nanai.tv/docs/zh-cn)（仓库内文档源码位于 [`docs/`](docs/)）
- 🧩 **工程与 API 文档**：[docs-api/](docs-api/)
- 🧭 **产品定位说明**：[PRODUCT.md](PRODUCT.md)
- 📄 **许可协议**：[Source-Available License（基于 MIT 修改，允许内部二开与对外 SaaS 运营，禁止转售源码/镜像及付费外包代部署）](LICENSE)
- 🔗 **友情链接**：[Linux Do 开源社区](https://linux.do/) · [AgentScope Java](https://java.agentscope.io/v2/en/intro.html)

---

## 💬 联系作者与交流群

欢迎反馈建议、探讨 Agent 编排实践，或咨询企业版 / 集群版部署与技术支持：

<table align="center">
  <thead>
    <tr>
      <th align="center">联系作者（备注来意）</th>
      <th align="center">加入微信交流群2（群满可加作者拉群）</th>
      <th align="center">加入微信交流群3（群满可加作者拉群）</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center" width="33%">
        <img src="github_images/wechat_me.png" alt="作者微信二维码" width="200" />
      </td>
      <td align="center" width="33%">
        <img src="github_images/wechat-group4.png" alt="Novanova Studio 交流群二维码" width="200" />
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

如果这个项目对你的创作或研发有所帮助，欢迎点一颗免费的 **Star** 支持我们持续迭代！

<a href="https://www.star-history.com/?repos=swayingleaves%2Fnovanova-studio&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=swayingleaves/novanova-studio&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=swayingleaves/novanova-studio&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=swayingleaves/novanova-studio&type=date&legend=top-left" />
 </picture>
</a>
