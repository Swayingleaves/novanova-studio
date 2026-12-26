# 短视频一键复刻 V2 设计方案（自研架构 · 吸收 Hypit 核心理念）

> **定位**：完全基于本项目现有技术栈（Spring Boot 3.5 WebFlux + PostgreSQL R2DBC + Redis + Next.js + 浏览器 WebCodecs/`mediabunny`）自主研发，零 Hypit 源码依赖（彻底规避其多租户/商业分发协议限制）。
> **策略**：当前阶段弱化重型语音（ASR/TTS）链路，优先把**视觉还原度、切分准确率、一键体验、并发安全性与合片自动化**做到好用（**Phase A**），再补齐**画字解耦与爆款包装层**（**Phase B**），最后实现**爆款蓝图沉淀与批量变体生产**（**Phase C**）。
> **修订记录**：已整合产品与用户体验、服务端架构与数据库、前端多媒体与 WebCodecs 三位专家的代码级审核意见，补齐全部 P0/P1 阻断项与核心 P2 细节。

---

## 一、现状痛点与 V2 核心升级目标

| 维度 | 当前 V1 问题 | V2 改造目标（借鉴 Hypit 思路 + 专家审核加固） | 所属阶段 |
| :--- | :--- | :--- | :---: |
| **入口与报价** | 5 个雷同页面（4 个硬锁 `15s/1镜`）；点击提交后才切分，报价按 `ceil(时长/15s)` 估算与实际扣费严重偏差 | 收敛为 `/viral-clone` 统一主工作台（场景预设一键切，上限统一 `60s/12镜`）；**两段式预拆解**：上传后纯本地 1~2s 切点检测并传 `estimatedSegments` 精确报价 | **Phase A** |
| **镜头切分与抽帧** | ≤15s 不切分、>15s 贪心合并到 15s；`<video>` 随机 `seeked` 极慢且长 GOP 超时漏切；`catch` 静默返回 `[]` | 全面切至 **`mediabunny` `CanvasSink` 单遍顺序解码**（快 10~30 倍）+ 归一化直方图/亮度 MAE/`median+k*MAD` 自适应阈值 + 黑场检测；废除 ≤15s 不切与强合并；单遍遍历同时产出干净首帧与 **2×2 网格图** | **Phase A** |
| **原片理解** | 只看 1 张首帧静态图、看不见替换素材；Gemini/NANA 文本适配器丢弃图片引用；JSON 失败静默回退假文案 | 补齐多模态渠道图片传递与图文交错角色标签；传入各镜 2×2 网格图 + 替换图 + JSON Schema 约束；失败先纯文本修复（硬限重试 ≤1 次且不二次扣费），严禁静默降级 | **Phase A** |
| **跨镜一致性** | 多镜首帧完全独立生图，人物穿搭/场景光线跨镜漂移；生图无参考图上限画像 | 引入 **主视觉锚点（Anchor Shot）**，参考图优先级重排为 `[当前原首帧, 锚点替换首帧, 替换人物..., 替换商品...]` 并按模型上限裁剪；视频阶段不传锚点图防挤占配额 | **Phase A** |
| **并发与防烧积分** | 串行 `concatMap` 慢；直接改并发会引发终态复活、进度倒退、丢弃已扣费产物及整阶段清空重跑 | 采用 **`flatMapDelayError(..., 3, 1)`** + 原子单调进度 SQL + 心跳保活 + 取消守卫；单镜失败保留已成功产物，默认「仅续跑失败镜头」不重复扣费 | **Phase A** |
| **无感自动出片** | 单镜 `storyboard` 仍停在 `composing` 且无封面；多 DOM 保活/多标签页会重复触发合片；后台 Tab `setTimeout` 节流卡死 | **单镜直通直接 `success`**（补齐封面与宽高）；多镜抽离 **Zustand 单例合片队列 + Web Locks 跨标签互斥**；`MessageChannel` + `AudioBufferSink` 摆脱后台节流与全文件解码 | **Phase A** |
| **成片包装** | 纯视频拼接，缺少字幕、开场 Hook 标题和带货贴纸 | **画面层与包装层解耦**：AI 只拍纯净底片；多模态读屏提取原片花字；浏览器 Canvas 叠加字幕/角标/Hook 与 **Dip-to-Black 时长守恒转场**，改字 0 积分重出片 | **Phase B** |
| **模板与批量** | 每次从头拆解；原视频被删导致蓝图失效；跨团队/官方蓝图读取无权；批量提交无幂等与余额门禁 | 沉淀 **爆款蓝图（Blueprint）**：GC 全局引用保护 + `sharedCopyRef` 只读引用解决跨团队读取；批次级原子幂等 + 余额门禁 + 单用户并发限流防止队头阻塞 | **Phase C** |

---

## 二、总体架构与执行流程

### 2.1 系统分层架构

```mermaid
flowchart TB
    subgraph FE["Web 前端（Next.js + WebCodecs / mediabunny）"]
        UI["统一复刻工作台 / 蓝图广场 / 批量变体看板"]
        CACHE["有界内存 LRU Blob 缓存<br/>（最多 3 条 / ≤150MB，严禁入 IndexedDB）"]
        PRE["浏览器单遍预拆解引擎<br/>CanvasSink/VideoSampleSink 单遍解码<br/>直方图+MAE+MAD 切点 + 2×2 网格图 + 720p 切片"]
        QUEUE["Zustand 单例自动合片队列<br/>Web Locks 跨标签互斥 + BroadcastChannel 同步"]
        COMP["浏览器合片与包装引擎<br/>AudioBufferSink + OfflineAudioContext + MessageChannel<br/>CanvasSource 24fps + Overlay 渲染 + Dip-to-Black 转场"]
    end

    subgraph BE["服务端（Spring Boot WebFlux + PostgreSQL + Redis）"]
        API["ViralCloneController（统一 REST API）"]
        SVC["ViralCloneService + BlueprintService + BatchService"]
        RUN["ViralCloneWorkflowRunner（安全并发状态机）"]
        ANA["多模态分析引擎<br/>（补齐 Gemini/NANA + 图文交错标签 + JSON 修复重试）"]
        GEN["锚点优先 + flatMapDelayError(3) 并发调度<br/>（原子进度 SQL + 单镜失败续跑 + 取消守卫）"]
        GC["StorageReferenceRepository（GC 全局引用保护）"]
        SHARE["SharedWorkMedia 轻量只读引用（sharedCopyRef）"]
        AI["既有 AiTaskService（TEXT / IMAGE / VIDEO + 计费与限流队列）"]
    end

    subgraph DB["持久化与存储"]
        PG[("PostgreSQL<br/>viral_clone_tools / blueprints / batches / jobs / shots")]
        OSS[("对象存储 OSS/S3<br/>原片 / 网格图 / 切片 / 首帧 / 镜头视频 / 成片")]
    end

    UI --> CACHE --> PRE
    PRE -->|"上传首帧/网格图/切片"| OSS
    UI --> API
    API --> SVC --> PG
    SVC --> SHARE --> PG
    SVC --> RUN
    RUN --> ANA --> AI
    RUN --> GEN --> AI
    AI --> OSS
    GC -.->|"保护网格图/蓝图素材"| PG
    RUN -->|"单镜免合片直接 success / 多镜进入 composing"| PG
    QUEUE --> COMP
    COMP -->|"拉取纯净分镜与原音轨"| OSS
    COMP -->|"带 compositionVersion 回传成片与封面"| API
```

### 2.2 核心执行时序图（两段式预拆解 + 锚点并发 + 自动合片）

```mermaid
sequenceDiagram
    autonumber
    participant User as 用户
    participant Web as 前端工作台
    participant Pre as 浏览器拆解与合片引擎
    participant Queue as 单例合片队列(Web Locks)
    participant Svc as ViralCloneService
    participant Runner as WorkflowRunner
    participant AI as AiTaskService

    User->>Web: 1. 上传/选定原视频 + 替换人物/商品素材
    activate Web
    Web->>Pre: 2. 阶段1：纯本地单遍检测切点（不上传）
    activate Pre
    Pre-->>Web: 3. 1~2s 返回 estimatedSegments 与智能路由（直出 vs 多镜）
    deactivate Pre
    Web->>Svc: 4. POST /api/v1/viralClone/quoteJob（携带 estimatedSegments）
    activate Svc
    Svc-->>Web: 5. 返回精确分步报价（镜数与实际 100% 一致）
    deactivate Svc

    User->>Web: 6. 点击「开始复刻」（WebCodecs 环境前置校验已通过）
    Web->>Pre: 7. 阶段2：单遍解码抽首帧 + 2×2 网格图 + 720p R2V 切片并上传
    activate Pre
    Pre-->>Web: 8. 实时进度回调并返回 preparedShots（含 contactSheetStorageKey）
    deactivate Pre
    Web->>Svc: 9. POST /api/v1/viralClone/createJob（校验全部媒体归属与 MIME）
    activate Svc
    Svc-->>Web: 10. 返回 jobId 并异步入队
    deactivate Svc
    deactivate Web

    Svc->>Runner: 11. 认领任务进入 analyzing（启动带容错的租约续期心跳）
    activate Runner
    Runner->>AI: 12. 发起多模态分析（图文交错网格图 + 替换图 + JSON 约束）
    activate AI
    AI-->>Runner: 13. 返回结构化分镜 JSON 与 anchorShot（异常时纯文本修复 ≤1 次）
    deactivate AI

    alt 开启关键节点暂停确认
        Runner-->>Web: 14a. 暂停在 waitingScript（支持编辑提示词与改选锚点镜）
        User->>Web: 15a. 确认脚本与锚点镜
        Web->>Svc: 16a. POST /api/v1/viralClone/confirmScript
    end

    Runner->>AI: 17. 串行生成锚点镜首帧图（失败即中止，不触发其余镜头）
    activate AI
    AI-->>Runner: 18. 返回锚点首帧图（锁定穿搭/光影/画风）
    deactivate AI

    opt 开启关键节点暂停确认
        Runner-->>Web: 19a. 暂停在 waitingFrames（锚点镜角标展示，支持单镜/级联重抽）
        User->>Web: 20a. 确认全部首帧图
        Web->>Svc: 21a. POST /api/v1/viralClone/confirmFrames
    end

    Runner->>AI: 22. flatMapDelayError(3) 并发生成其余首帧（锚点置图2，按上限裁剪）
    activate AI
    AI-->>Runner: 23. 原子更新进度并落库首帧（失败仅标该镜 failed，保留成功产物）
    deactivate AI

    Runner->>AI: 24. flatMapDelayError(3) 并发生成视频（不传锚点图防挤占配额）
    activate AI
    AI-->>Runner: 25. 全部镜头视频就绪（含未取消守卫）
    deactivate AI

    alt 单镜且非 keepSource 且未启用视觉包装
        Runner-->>Web: 26a. 补齐封面（复用 frameStorageKey）与宽高，直接标记 success
    else 多镜头 / keepSource / 启用视觉包装
        Runner-->>Web: 26b. 标记 composing（90%）
        Web->>Queue: 27. 侦测到 composing 自动入队（navigator.locks 跨标签互斥）
        activate Queue
        Queue->>Pre: 28. 拉取纯净分镜执行合片（AudioBufferSink + Overlay + Dip-to-Black）
        activate Pre
        Pre-->>Queue: 29. 上传成片与 0.5s 封面
        deactivate Pre
        Queue->>Svc: 30. POST /completeComposition（校验 compositionVersion）→ success
        deactivate Queue
    end
    deactivate Runner
```

---

## 三、分阶段详细设计

### Phase A：一键短视频换人/换品复刻重构（优先级 P0）

#### A1. 统一主工作台、5 模式收敛与两段式精准报价
- **路由与 5 模式收敛**：
  - `/viral-clone` 直接渲染统一主工作台，移除侧栏 5 个独立工具页切换。
  - 将业务预设收敛为 **「通用复刻 / 人物换角 / 商品带货 / 口播复刻」**，取消“单镜/多镜”人工入口划分（交由智能路由自动决定）。
  - 旧路由 `/viral-clone/tools/[mode]` 保留兼容映射：`singleShot`/`multiShot` →「通用复刻」，其余 3 个 → 对应场景预设，并透传 `?persona=` / `?product=`（消费后立即 `window.history.replaceState` 清理参数，防止切预设时重复覆盖用户刚选的素材）。
  - 统一工作台使用单一草稿（`draft-storage.ts` 去掉按 `toolKey` 隔离，切预设不丢素材）；右侧 `CloneHistory` 默认展示全部作品（`toolKey=""`），卡片角标标注场景预设；原有 12 个 `TemplateGallery` 风格模板收敛为轻量单行标签（默认选中第 1 个）。
  - 通过 Flyway 新迁移将 `viral_clone_tools` 各场景上限统一放开至 `maxDurationSeconds = 60, maxShots = 12`（解决原先除 `multiShot` 外其余 4 个模式硬锁 `15s/1镜` 导致智能路由失效的问题）。
  - 管理后台 `viral-clone-management.tsx` 收敛为「全局基础配置（模型白名单/默认模型/时长镜头上限）」+「场景预设与效果模板指令」，避免管理员维护 5 份相互冲突的模型配置。
- **两层极简参数区**：
  - **主操作区（默认露出的 3 步）**：① 上传原参考视频；② 选择替换目标（人物图/角色档案、商品图/电商商品库、简短改动说明）；③ 一键「开始复刻」。
  - **折叠高级区（默认收起）**：生成模式（自动 / 直出 / 首帧精控）、音频策略（保留原音轨 / 模型原生配音 / 静音）、视频与首帧模型及清晰度、暂停确认开关。
  - **移除/隐藏冗余项**：默认隐藏与视频模型单次上限重叠的 `maxShotDurationSeconds`（自动对齐当前所选视频模型的最大单镜时长，避免选 `45s` 超过模型上限误导用户）。
- **两段式预拆解与精准报价闭环**：
  - **阶段 1（上传/选定视频后立即触发，纯本地 1~2s，不上传文件）**：调用本地探测 + 切点检测 + 分段计算，立刻得出真实镜头数、时间区间与路由结论，在原视频下方实时展示路由状态条（如：「检测到 5 个转场镜头（12.4s）→ 自动匹配【多镜精控】」或「单镜 8.2s → 自动匹配【单镜直出 · 更省积分】」）。
  - **精准报价**：`POST /api/v1/viralClone/quoteJob` 扩展接收前端传入的 `estimatedSegments: [{startMs, endMs, durationSeconds}]` 与路由模式，按**真实镜头数与逐镜时长**计算报价（消除“报价 1 镜 10 积分，提交后变 6 镜 90 积分”的严重偏差）。高级区切换视频模型或强制模式时立即重算路由并刷新报价，同时给出轻量提示。
  - **阶段 2（点击「开始复刻」后触发）**：执行抽帧、合成 2×2 网格图、裁剪 720p 切片并上传 OSS，全程接入 `onProgress` 展示中文分步进度。
  - **智能路由规则**：时长 ≤ 视频模型单次 R2V 上限 **且** 仅 1 镜 **且** 模型支持 `reference-to-video` → `direct`；否则 → `storyboard`。
  - **修复 `includeClips` 竞态**：直接根据本地模型能力 `videoSupportsReference` 判定是否裁剪参考切片，不再依赖异步防抖的 `quote.data?.videoMode`。R2V 参考切片限制长边 `720p`、码率 `3 Mbps`（提速 2 倍并减半上传体积）。
- **WebCodecs 环境前置探测**：进入工作台或上传多镜头视频时即检测 `isSecureContext && typeof VideoEncoder !== "undefined"`，不支持时提前告知并给出「逐镜下载 / 切换桌面 Chrome 或 Edge 继续合片」兜底，不让用户花完积分后才报错。
- **有界内存 LRU `Blob` 缓存（`web/src/features/viral-clone/source-blob-cache.ts`）**：
  - 键为 `storageKey`，**上限最多 3 条且总字节数 ≤ 150MB**（单文件 >150MB 仅保留当前 1 条；**严禁把大视频 `Blob` 写入 `localforage`/IndexedDB** 以防触发 `QuotaExceededError`）。
  - 覆盖全部 5 条视频来源：本地上传（上传成功后立即写入）、浏览器裁剪（命中缓存零下载，产出 `clippedLocal.blob` 上传后立即缓存并 `evict` 旧原片）、跨预设/同标签页跳转直接复用；刷新恢复草稿/资产库/最近素材/参数复用未命中时透明下载并回填缓存。

#### A2. `mediabunny` 单遍切点检测与单遍抽帧网格
- **废弃 `<video>` 随机 `seeked` 轮询**：
  - 原方案在 250ms 步长下 60s 视频需 seek 240 次，在长 GOP（5~10s 一个关键帧）下极易触发 1500ms 超时漏切。
  - 全面改用 `mediabunny` 的 `CanvasSink(videoTrack, { width: 96, height: 54, fit: "fill", poolSize: 2 })` + `canvasesAtTimestamps(sortedTimestamps)` **单遍顺序解码**（每个压缩包仅解码一次，自动应用视频 `rotation`/`flip`，比 `<video>` seek 快 10~30 倍）。
  - 仅在 `!globalThis.VideoDecoder` 时才降级至 `<video>` 方案（强制步长 500ms）；解码异常明确抛错或返回可观测降级标记，**严禁 `catch { return [] }` 静默吞错**。
- **双特征 + 自适应阈值 + 黑场转场检测**：
  - 采样步长 `250ms`（>30s 自动退至 `350ms`）。
  - 计算 **归一化 8-bin RGB/HSV 颜色直方图交集距离 + 像素亮度 MAE**，结合 **`median + k * MAD`（中位数绝对偏差）自适应阈值**（防单次爆闪拉高标准差漏检）。
  - 增加**黑场/淡入淡出检测**（连续多帧平均亮度 < 12 时在黑场中点补切点）。
- **重构分段算法**（同步改造 `web/src/features/viral-clone/segment-video.ts` 与 `server/src/main/java/com/novanovastudio/task/ViralCloneMediaProcessor.java`）：
  - **废除 `durationMs > maxShotDurationSeconds * 1000` 才切分的限制**，只要启用多镜能力，10s 快剪也按真实转场切分。
  - **废除贪心合并到 15s 的逻辑**，仅保留：① 合并 `< 1500ms` 噪点短片段；② 等分拆分超视频模型单镜上限的超长镜头；③ 仅当总镜数 > `maxShots` 时按“合并后最短优先”压缩至上限内。
- **单遍遍历产出全部首帧与 2×2 网格图（Contact Sheet）**：
  - 把全部镜头的 5 个采样点（干净首帧 `startMs + 200ms`，以及 `5% / 35% / 65% / 90%` 四个网格帧；首帧与 `5%` 相差 < 100ms 时直接复用）合并为升序时间戳数组，通过**单次 `Input` 单遍遍历**抽取（替代 `5N` 次 `<video>` 重建）。
  - 若使用 `VideoSampleSink`，迭代内必须 `try/finally { sample.close(); }` 防止 WebCodecs `VideoFrame` 显存耗尽死锁。
  - 网格图限制最大边 `1024px`、JPEG `0.82`，顶部/左上角烧录清晰标识（如 `SHOT s1 | 0.0s-3.2s`）；时长 `< 2s` 改为 1×2 拼图。
- **DTO 约束对齐与前置归属校验**：
  - 将 `CloneInput.preparedShots` 的 `@Size(max = 20)` 与 `ToolSettings.maxShots`（`@Max(24)`）统一对齐为 **`24`**。
  - `createJob` 阶段前置校验全部 `preparedShots` 的 `frameStorageKey`、`contactSheetStorageKey`（必须为 `image/*`）与 `clipStorageKey`（必须为 `video/*`）的用户归属及 `startMs < endMs`，杜绝无效切片拖到视频阶段才报错。

#### A3. 多模态深度拆解、渠道补齐与防重复扣费重试
- **前置补齐丢图渠道**：
  - 现有 `GeminiProviderAdapter.executeTextTask`（L81-93）与 `NanaProviderAdapter.executeTextTask`（L144-160）完全丢弃了 `context.request().references()`。Phase A **必须前置补齐**（Gemini 复用 `buildGeminiImageParts`），并在 `ViralCloneService.saveTool` 校验 `analysisModel` 时拦截不支持视觉输入的渠道/模型。
- **图文交错角色绑定与动态分批上限**：
  - 在 OpenAI / OpenRouter / Anthropic / DashScope / Gemini 文本适配器中，当 `reference.name()` 非空时采用**图文交错块**（每张图前插入 `[图N: 镜头s1 2×2网格图]` 或 `[图M: 替换人物参考图1]` 文本标签），配合 Prompt 总索引表与网格图烧录标题形成双重角色隔离，防止模型混淆原片与替换素材。
  - 分批上限按**总图片数预算**动态计算：`perBatchShots = Math.max(1, MAX_VISION_IMAGES - replaceImageCount)`（建议 `MAX_VISION_IMAGES = 8`，防止 Anthropic Base64 内嵌 413 或百炼等 10 张上限）；多批合并时明确按“清晰正脸/主商品清晰度评分”跨批择优 `anchorShot`。
- **防错优先 + 低成本修复 + 防二次扣费**：
  - 分析请求优先传入结构化 JSON 约束（OpenAI/OpenRouter/DashScope `response_format={"type":"json_object"}`，Gemini `responseMimeType="application/json"`）。
  - `parseAnalysisJson` 解析失败或关键字段缺失时，严禁静默回退到硬编码默认文案；第 1 次失败优先发起**纯文本 JSON 修复请求**（不重传网格图，节省 90%+ Token）；仅内容实质残缺时才重传图片。
  - 新增 `analysis_attempt` 硬限自动重试 **≤ 1 次**，且**系统容错重试不向用户重复扣费**（通过系统免单标记或退回失败首单费用）；多批与重试的子任务 ID 写入 `analysis_task_ids jsonb` 支持断点续跑与审计。仍失败则置 `failed` 并清晰提示“本次分析未触发后续生图与视频扣费”。

#### A4. 锚点优先级、安全并发状态机、单镜直通与单例自动合片
- **跨镜一致性锚定（Anchor-First）**：
  - `anchor_shot_index` 落库前校验命中真实 `shotIndexes`（非法回退首个镜头），数据库增加 `CHECK (anchor_shot_index > 0)`。
  - `waitingScript` 阶段支持用户查看并**手动改选主视觉锚点镜**；`waitingFrames` 阶段对锚点镜打「主视觉锚点」角标。
  - 多镜任务先串行生成锚点镜首帧图；失败立即中止并标为 `failed`，**绝不启动非锚点镜**，前端高亮提示一键重抽锚点镜。
  - **参考图顺序与上限裁剪**：生图阶段组装顺序固定为 **`[图1: 当前原镜头首帧, 图2: 锚点镜替换首帧, 替换人物图..., 替换商品图...]`**（锚点置图 2 防止被截断）；Prompt 中图片编号按实际数组下标动态生成；在 `AiTaskService` 新增 `resolveImageCloneModelProfile` 按模型上限（如 4~6 张，部分渠道 1~3 张）裁剪。**视频生成阶段不再把锚点图加入 `imageRefs`**，避免挤占 `profile.referenceMaxImages()` 配额。
  - **重抽锚点联动**：`RegenerateShotFrameRequest` 新增 `cascadeOtherShots`（默认让用户选择「仅重抽本镜」或「重抽锚点并同步重绘其余镜头首帧与视频（会重新计费）」）。
- **并发状态机安全加固**：
  - **专用原子进度 SQL**（严禁复用 `updateJobState`）：
    ```sql
    UPDATE viral_clone_jobs
    SET progress = GREATEST(progress, :progress), updated_at = now()
    WHERE id = :id AND status = :expectedStatus
    ```
    彻底杜绝并发完成分支把 `failed` 终态覆盖回 `generatingFrames`（引发 1 分钟后恢复队列反复扣费）以及进度倒退。
  - **容错并发调度**：锚点后的首帧图与视频生成使用 **`flatMapDelayError(..., 3, 1)`**（单镜 `.onErrorResume` 捕获异常并立即更新对应 `viral_clone_shots.status = 'failed', error_message = err`，**允许同批在途的其余并发镜头自然完成并保存已扣费产物**，仅收到 `JobCanceledException` 立即短路退出），所有分支收敛后再统一判定阶段成功或失败。
  - **区分「仅续跑失败镜头（默认）」与「全阶段重跑」**：任务 `failed` 时，详情页主按钮为「仅重试失败镜头（已完成 X 镜不重复扣费）」，服务端仅清空 `status = 'failed'` 镜头的 `frame_task_id`/`video_task_id` 并跳过已有存储键的镜头；全阶段清空重跑仅作次级危险操作。
  - **心跳保活与取消竞态守卫**：`renewer` 的 `Flux.interval(30s).flatMap(...)` 必须加 `.onErrorResume` 防止单次 DB 抖动导致心跳永久终止；`updateShotFrameTask`/`updateShotVideoTask` 增加 `AND EXISTS (SELECT 1 FROM viral_clone_jobs WHERE id = :jobId AND status <> 'canceled')` 守卫，返回 0 行立刻异步补调 `cancelTaskForUser` 并抛 `JobCanceledException`。
  - **单镜重做展示防误导**：当任务 `status !== 'success'`（如单镜重做/重抽首帧中）时，UI 以 `status` 优先于旧 `resultUrl` 渲染状态遮罩，防止用户误把旧成片当新成片下载。
- **单镜直通免合片与元数据补齐**：
  - 当同时满足 `shots.size() == 1` && `!"keepSource".equals(job.audioStrategy())` && **未启用任何 Phase B 视觉包装**时，后端直接写入 `result_data` 并标记 `success`，跳过浏览器二次编码。
  - `ResultData` 降级补齐链：① `coverStorageKey` 直接复用 `shot.frameStorageKey()`（已替换人物/商品，不再退回原视频封面）；② `width`/`height` 按视频 → 首帧图 → `sourceWidth/sourceHeight` 降级；③ `durationMs` 按视频 → `shot.durationSeconds() * 1000L` 降级；④ `videoTrackMode` 取真实 `shot.videoMode()`。
- **单例自动合片引擎与 `browser-compose.ts` 缺陷修复**：
  - **模块级 Zustand 单例（`web/src/features/viral-clone/compose-queue-store.ts`）**：彻底脱离 `tools/layout.tsx` 多模式 DOM 保活与 `CloneDetailDrawer` unmount 影响。维护 `activeJobId`、`queue`、`progressByJobId`、`failedByJobId`（**失败熔断**：不再无限重试同一失败任务）与 `activeAbortController`；SPA 切路由不中断进行中合片，仅真正关/刷页面时触发 `beforeunload` 提示。
  - **跨标签页互斥**：每次合片前调用 **Web Locks API（`navigator.locks.request("novanova:viral-clone:compose:" + jobId, { ifAvailable: true })`）**（不支持时降级 `localStorage` 10s TTL + 3s 心跳租约），持锁后二次调 `getViralCloneJob` 确认仍为 `composing`；进度与终态通过 `BroadcastChannel("viral-clone-compose")` 同步至其他标签页。
  - **抵御后台 Tab 节流与消除 `AudioContext` 瓶颈**：封装 `yieldToMain()`（优先 `scheduler.yield()`，回退 `MessageChannel` 宏任务替代 `setTimeout(0)`，每 12 帧或 50ms 让出一次）；音轨解码改用 **`mediabunny` `AudioBufferSink` 流式解码 + `OfflineAudioContext` 重采样**，彻底告别全文件 `arrayBuffer()` 与 Autoplay Policy 挂起。
  - **修复 5 个既有合片边界**：
    1. `sample === null` 时 **Hold Last Frame**（保留上一有效帧）消除拼接黑闪；
    2. 输出画幅按目标 `aspectRatio` + 各镜众数分辨率计算，H.264 长边上限 `1920`，`canEncodeVideo` 失败自动等比降档（1080p→720p）；纵横比误差 `≤ 5%` 时 **`cover` 铺满**消除微黑边；
    3. `canEncodeAudio("aac")` 为 `false` 时自动探测 `opus` 或提示切换静音合片/逐镜下载；
    4. 逐镜编码完立即置空 `shotBlobs[i] = null` 降内存峰值，码率自适应（720p `3.5~4.5 Mbps` / 1080p `6 Mbps`），结束显式释放 `canvas.width = canvas.height = 0`；
    5. 封面截取时机改为第 `min(12, Math.floor(totalFrames / 4))` 帧（约 0.5s），规避黑场首帧与淡入过渡；Canvas 统一声明 `{ colorSpace: "srgb" }`。

---

### Phase B：画字解耦与爆款包装层（优先级 P1，弱化语音强依赖）

> **核心理念**：不强依赖 ASR/TTS，先用「多模态读屏 + 轻量文本编辑 + 浏览器 Canvas 程序化渲染」升级成片观感，且改字/换样式 **0 积分秒级重出片**。

1. **结构化包装配置（`CompositionSpec`）**：
   - 全片级：`subtitleStyle`（`none` 纯画面 / `douyinBold` 抖音大字高亮 / `xiaohongshuClean` 小红书胶囊 / `promoCard` 带货角标+标题）、`transition`（`cut` 硬切 / `fadeShort` 200ms 时长守恒过渡）、`hookBanner`（开场前 3 秒顶部标题条）。
   - 分镜级（`overlay_data`）：`captionText`、`highlightWords[]`、`badgeText`。
   - **纯净底片与并发防覆盖约束**：重合成永远拉取 `shots[].videoStorageKey`（纯净无字底片），确保切换 `none` 无损恢复无字画面、绝不双层叠字；新增 `composition_version`（`/updateCompositionSpec` 仅非运行态可调并递增版本，`completeComposition` 回传校验版本防旧合片覆盖新包装）。
   - **直出模式说明**：`direct` 跳过多模态分析，包装区默认空字幕供手动填写（或提供按需单次 AI 读屏提取按钮）。
2. **时长守恒转场与 `keepSource` 音轨对齐**：
   - `fadeShort` 默认采用 **200ms 快速黑场过渡（Dip-to-Black：前镜尾 100ms 淡出 + 后镜首 100ms 淡入）**，严格保证**总帧数与每镜起止时间戳 100% 不变**，零音画漂移、无需双解码器并发；如未来支持真交叉叠化，`keepSource` 模式强制回退 Dip-to-Black。
   - 修复 `keepSource` 音画错位：当单镜因 `clampDurationSeconds`（min 4s）与原片时长有偏差时，按原镜区间 `(shot.startMs, shot.endMs)` 逐镜对齐原音轨。
3. **Canvas 2D 中文排版、安全区与字体预加载**：
   - 新增纯函数模块 `web/src/features/viral-clone/overlay-renderer.ts`，既供 `browser-compose.ts` 导出调用，也叠在详情页 `<video>` 上方透明 `<canvas>` 实现**零延迟所见即所得实时预览**。
   - **竖屏 9:16 安全区（Safe Zone）**：避开抖音/小红书顶部 13%H、右侧 16%W 点赞栏与底部 24%H 文案区——字幕 `maxWidth = 0.78W, bottomY = 0.74H`（最多 2 行）；`hookBanner` 置于 `0.16H~0.24H`；**`badgeText` 卖点角标强制放左上角** `0.06W, 0.12H`（严禁放右上角）。16:9/1:1 字幕 `maxWidth = 0.84W, bottomY = 0.88H`。
   - **精确排版算法**：连续英文/数字/货币/百分号视为不可拆原子 token；禁首标点避头尾；高亮词（`1.18x`）按每个 Span 切换 `ctx.font` 分别 `measureText` 求和精准水平居中，`textBaseline = "alphabetic"`；粗描边强制设置 `ctx.lineJoin = "round"` 且 `ctx.miterLimit = 2` 防尖刺。
   - **中文字体预加载**：自托管 1~2 款开源商用中文字体（WOFF2 子集化），首帧绘制前 `await Promise.all([document.fonts.load(...), document.fonts.ready])`（带 5s 超时回退系统黑体）。
4. **未来语音能力扩展槽位（当前不实现）**：
   - 在 `overlay_data` 中预留 `audioOverlayKey`（单镜配音）和 `wordTimings[]`（`{ word, startMs, endMs }`），未来补齐 ASR/TTS 后无缝升级为词级精准卡点。

---

### Phase C：爆款蓝图沉淀与批量变体生产（优先级 P2）

> **核心理念**：借鉴 Hypit「蓝图 × 变体」分离，**原片拆解一次，换人/换品/换文案批量生产多条变体**。

1. **爆款蓝图（`viral_clone_blueprints`）与跨团队权限闭环**：
   - `scope` 取值 `personal`（个人私有）/ `team`（团队共享）/ `official`（仅 `team_id = 0` 且平台管理员可维护）。**首期不开放普通用户直接投稿公开广场**，避免真人肖像与版权审核风险。下架/删除采用软删除，不影响已派生的历史任务与运行中批次。
   - **GC 全局引用保护**：`StorageReferenceRepository` 登记蓝图内所有媒体键——私有/团队蓝图按 `(team_id, user_id)` 保护；官方/共享蓝图参照 `shared_work_media` 按 `(storage_id, object_key)` 全局保护，防止原作者删素材或 GC 误删。
   - **跨用户/跨团队读取方案（复用 `SharedWorkMediaService` 范式）**：广场浏览由 `BlueprintService` 校验 `scope='official'` 后直接 `signObject`；用户套用共享蓝图创建变体时，服务端在 `media_files` 为目标用户创建 `metadata.sharedCopyRef = true` 轻量只读引用（共享底层物理对象不占双倍空间，赋予目标用户独立 `storageKey`），**零侵入下游 `AiTaskService` 与 `getMediaInfoForUser` 归属校验，零水平越权风险**。
2. **基于蓝图一键批量派生变体（`viral_clone_batches`）**：
   - **跳过拆解提速省积分**：每个变体直接复用蓝图切好的原镜素材，仅做一次轻量的提示词改写（**允许附带 1~3 张新替换人物/商品图或强制注入 `personaSnapshot`/`productDetails`**，防止纯文本改写沿用原蓝图外观描述）。
   - **批次级原子幂等**：`viral_clone_batches` 含 `(team_id, user_id, request_id)` 唯一约束；子变体 `i` 的 `request_id` 由 `UUID.nameUUIDFromBytes((batchRequestId + ":" + i).getBytes(UTF_8))` 确定性派生，同事务落库。
   - **积分预检与防队头阻塞**：提交前校验全批次预估总积分 ≤ 钱包可用余额（不足阻断并提示缺口）；增加单用户并发上限（最多 2 个任务同时进入全局 `CONCURRENCY = 3` 的 `ViralCloneJobQueue`），其余变体排队自动推进，防止单用户打满全站队列。
   - **批次状态机与计费口径**：`running` / `success` / `partialSuccess` / `failed` / `canceled`。每条变体独立按实际成功步骤扣费、失败子步骤自动退费，不因单条失败回滚已成功变体；批次看板支持「一键重试全部失败变体」「一键停止未完成变体」、串联自动合片排队提示（`当前第 X/N 条 · 预计剩余 Y 秒`）及批量导出/入资产库。

---

## 四、数据模型与模块变更清单

> 遵循项目规范：项目未上线不写旧数据兼容兜底；Flyway 迁移**同步新增**至 `server/src/main/resources/db/migration/`（当前最新 `V176`，下一个 `V177`）与 `server/src/main/resources/db/migration-community/`（当前最新 `V177`，下一个 `V178`），所有新增表和字段统一使用下划线并写全中文 `COMMENT`，同步更新 `docs-api/backend-database.md`。

### 4.1 数据库变更
- **Phase A 迁移（`V177` / `V178`）**：
  - `viral_clone_jobs` 新增：
    - `anchor_shot_index integer NOT NULL DEFAULT 1 CHECK (anchor_shot_index > 0)`
    - `analysis_attempt integer NOT NULL DEFAULT 0`
    - `analysis_task_ids jsonb NOT NULL DEFAULT '[]'::jsonb`
    - `composition_version integer NOT NULL DEFAULT 1`
    - `composition_spec jsonb NOT NULL DEFAULT '{}'::jsonb`
    - `blueprint_id uuid`、`batch_id uuid`（Phase A 先不建外键，Phase C 建表后再补外键及部分索引）
  - `viral_clone_shots` 新增：
    - `contact_sheet_key varchar(500)`
    - `overlay_data jsonb NOT NULL DEFAULT '{}'::jsonb`
  - `viral_clone_tools` 更新：统一各内置模式的 `maxDurationSeconds = 60`、`maxShots = 12`。
  - **GC 引用同步**：同步修改 `StorageReferenceRepository.java`，在 `viral_clone_shots` 扫描列中补入 `contact_sheet_key` 与 `overlay_data`。
- **Phase C 迁移（届时顺延版本号）**：
  - 新增 `viral_clone_blueprints`：`id uuid PRIMARY KEY`、`team_id bigint NOT NULL`、`user_id bigint NOT NULL`、`storage_id_snapshot varchar(64)`、`version bigint NOT NULL DEFAULT 1`、`scope varchar(24) NOT NULL CHECK (scope IN ('personal','team','official'))`、`title varchar(120)`、`category varchar(32)`、`cover_storage_key varchar(500)`、`source_video_key varchar(500)`、`duration_ms integer`、`shot_count integer`、`blueprint_spec jsonb NOT NULL`、`use_count integer DEFAULT 0`、`status varchar(16) NOT NULL DEFAULT 'active'`、`created_at`、`updated_at`；建索引 `(scope, team_id, updated_at DESC)` 与 `(team_id, user_id, updated_at DESC)`。
  - 新增 `viral_clone_batches`：`id uuid PRIMARY KEY`、`team_id bigint NOT NULL REFERENCES teams(id)`、`user_id bigint NOT NULL`、`storage_id_snapshot varchar(64)`、`request_id uuid NOT NULL`、`blueprint_id uuid NOT NULL`、`title varchar(120)`、`total_count integer NOT NULL`、`status varchar(24) NOT NULL`、`created_at`、`updated_at`；加 `UNIQUE (team_id, user_id, request_id)` 与 `capture_task_resources` 触发器。
  - 为 `viral_clone_jobs(team_id, user_id, batch_id) WHERE batch_id IS NOT NULL` 建索引并补外键；在 `StorageReferenceRepository.java` 登记蓝图全局/作用域媒体引用保护。

### 4.2 关键代码模块
- **后端**（`server/src/main/java/com/novanovastudio/`）：
  - **Phase A**：`ai/provider/GeminiProviderAdapter.java` & `NanaProviderAdapter.java`（补齐文本多模态 `references()` 传递）、OpenAI/OpenRouter/Anthropic/DashScope 适配器（图文交错角色标签）、`ai/AiTaskService.java`（新增 `resolveImageCloneModelProfile`）、`dto/ViralCloneDtos.java`（`preparedShots` 对齐 24、`estimatedSegments`、`contactSheetStorageKey`、`anchorShotIndex`、`cascadeOtherShots`）、`task/ViralCloneMediaProcessor.java`、`service/ViralCloneWorkflowRunner.java`、`repository/ViralCloneRepository.java`（原子进度 SQL、失败镜头续跑 SQL、取消守卫）、`repository/StorageReferenceRepository.java`、`service/ViralCloneService.java`。
  - **Phase B**：`controller/ViralCloneController.java` 新增 `/updateCompositionSpec`（校验与递增 `composition_version`）。
  - **Phase C**：新增 `service/ViralCloneBlueprintService.java`（复用 `SharedWorkMediaService` 轻量只读引用）及蓝图/批次 CRUD 与批量派单接口。
- **前端**（`web/src/`）：
  - **Phase A**：`features/media/browser-media.ts`（`CanvasSink` 单遍切点 + `median+k*MAD` + 黑场检测 + 单遍首帧/2×2 网格图）、`features/viral-clone/source-blob-cache.ts`（有界 LRU）、`features/viral-clone/compose-queue-store.ts`（Zustand 单例 + Web Locks + `BroadcastChannel`）、`features/viral-clone/segment-video.ts`、`features/viral-clone/browser-compose.ts`（`AudioBufferSink` + `MessageChannel` + 5 项边界修复）、`features/viral-clone/draft-storage.ts`、`app/(user)/viral-clone/clone-tool.tsx`、`clone-history.tsx`、`clone-detail-drawer.tsx`、`app/(user)/admin/system/components/viral-clone-management.tsx`。
  - **Phase B**：新增 `features/viral-clone/overlay-renderer.ts`（纯函数安全区排版 + 实时预览复用），接入 `browser-compose.ts` 与 `clone-detail-drawer.tsx`。
  - **Phase C**：新增 `app/(user)/viral-clone/blueprints/page.tsx`（蓝图库/官方广场 + 批量变体生成器 + 批次结果看板）。

---

## 五、关键风险与应对

1. **并发状态机竞态与重复扣费**：强制使用 `GREATEST(progress, :progress) WHERE status = :expectedStatus` 原子 SQL、`flatMapDelayError` 保留成功产物、心跳 `.onErrorResume` 保活、`updateShot*Task` 取消守卫及「仅续跑失败镜头」。
2. **多模态渠道静默丢图或超图片上限**：前置补齐 Gemini/NANA 图片传递并拦截无视觉能力模型；按 `perBatchShots = Math.max(1, 8 - replaceImageCount)` 动态分批并图文交错标注角色。
3. **浏览器后台 Tab 节流与多标签页重复合片**：`scheduler.yield()` / `MessageChannel` 取代 `setTimeout(0)`；`AudioBufferSink` + `OfflineAudioContext` 避开 Autoplay 挂起；Zustand 单例 + `navigator.locks` + `BroadcastChannel` 彻底杜绝重复合片。
4. **对象存储 GC 误删与跨团队权限阻断**：`contact_sheet_key` 与蓝图全部媒体键强制登记至 `StorageReferenceRepository`；官方/共享蓝图通过 `metadata.sharedCopyRef = true` 轻量只读引用实现无越权、零双倍存储复用。
5. **批量变体队头阻塞与中途欠费**：提交前校验全批次余额；单用户最多 2 路任务同时进入全局 `CONCURRENCY = 3` 队列；批次原子幂等防止重复派单。

---

## 六、分阶段验收标准（AC）

- **Phase A（全部可量化门禁）**：
  1. **切分准确率与性能**：5 条 10~30s 典型多镜头短视频（含 ≤15s 快剪）无强行单镜或贪心合并成 15s；转场切点召回率 ≥ 90%、时间误差 ≤ ±500ms、无 `<1.5s` 噪点碎片；30s 视频单遍检测耗时 ≤ 3s（不支持 `VideoDecoder` 时降级 `<video>` 且不吞错）。
  2. **缓存与报价零偏差**：本地刚上传视频裁剪+拆解全程 0 次 `downloadServerMedia`；提交前展示的路由模式与镜头数与实际入库 `viral_clone_shots` 数量 **100% 一致**；全程展示分步中文进度。
  3. **多模态拆解与防降级**：Gemini/NANA/OpenAI 等分析请求 100% 携带带标签的 2×2 网格图（≤1024px）与替换图；模拟非法 JSON 时优先纯文本修复且硬限重试 ≤ 1 次、不重复扣费，仍失败则置 `failed` 且后续生图/生视频子任务数为 0。
  4. **一致性、并发提速与防烧积分**：6 镜任务中非锚点镜首帧请求 100% 在图 2 携带锚点首帧，视频请求不携带锚点图；并发度=3 下总耗时较 V1 串行缩短 ≥ 40%；锚点首帧失败立即中止不扣其余镜头积分；第 3 镜视频失败时，点「仅重试失败镜头」仅扣 1 镜费用且保留已成功的 5 镜产物；并发中无终态覆盖与进度倒退。
  5. **无感出片与兼容回归**：单镜（无 `keepSource` 且无包装）100% 后端直通 `success` 且封面为替换首帧；多镜在单例队列串行合片，双标签页与多模式保活均不重复合片/上传，切后台 Tab 不卡死；非 WebCodecs 环境上传前预警并支持逐镜下载；旧路由 `/viral-clone/tools/[mode]` 及 `?persona=`/`?product=` 预填回归正常。
- **Phase B（量化门禁）**：
  1. 支持 4 套包装预设、字幕/高亮词/左上角角标/Hook 标题编辑与透明 Canvas 实时预览；9:16 竖屏内容全部落在安全区内无截断、无描边尖刺；字体预加载无前几秒字体突变。
  2. 修改文案/样式后重出片 `user_credit_transactions` 新增扣费 = 0；15s 720p 视频重编码+上传 ≤ 15s；切回 `none` 无损恢复无字画面；`fadeShort`（Dip-to-Black）与 `keepSource` 全片音画误差 ≤ 50ms。
- **Phase C（量化门禁）**：
  1. 已拆解任务一键存为蓝图；尝试删除原任务云文件时受引用保护拦截；管理员上架官方蓝图后，不同团队普通用户套用派单 100% 成功无 403/资源缺失。
  2. 一次提交 2~5 组变体：提交前展示总预估积分与余额门禁；跳过原片切分拆解；并发请求同 `requestId` 保持批次幂等；模拟 1~2 条失败时批次状态为 `partialSuccess`，仅对成功步骤扣费，支持一键重试失败变体与批量导出/入库。
