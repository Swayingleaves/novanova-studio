# 后端数据库说明（已实现）

## IP 黑名单封禁（migration V174 / migration-community V175）

管理后台「IP 封禁」用于维护应用层 IP/CIDR 黑名单规则。服务端 `IpBlacklistWebFilter`（`@Order(Ordered.HIGHEST_PRECEDENCE + 5)`）在 CORS 之后、Token 认证之前拦截命中规则的请求，返回 `403` 标准 JSON；放行 `OPTIONS` 预检和 `/api/v1/health`。内存快照在启动时加载，规则变更后立即刷新本机，并每 30 秒从数据库兜底刷新。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `BIGSERIAL` | 主键 ID |
| `ip_rule` | `VARCHAR(64)` | 封禁规则（单个 IPv4/IPv6 或 CIDR 网段），唯一索引 `uk_ip_blacklist_ip_rule` |
| `enabled` | `BOOLEAN` | 是否启用封禁规则，默认 `true` |
| `expires_at` | `TIMESTAMPTZ` | 过期时间，为空表示永久封禁 |
| `remark` | `VARCHAR(255)` | 封禁备注 |
| `created_by` | `BIGINT` | 创建管理员用户 ID |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 更新时间 |

管理接口为 `/api/v1/admin/ipBlacklist/listRules`、`createRule`、`updateRule`、`deleteRule`；创建/启用/修改时禁止封禁操作管理员当前 IP 与回环地址（`127.0.0.1`、`::1`）。

## 电商工具箱（migration V151 / migration-community V152）

- `ecommerce_image_sets` 以 `set_id` 为主键，按 `team_id, user_id, created_at, set_id` 读取个人套图。只读快照 `plan` 保存商品、方案、模型、顺序、比例与主视觉位置。`selected_attempt` 表示已确认的主视觉版本，`stopped` 阻止后续提交。
- `ecommerce_image_set_attempts` 以 `set_id, position, attempt` 唯一定位每次尝试，`request_id` 唯一防重。模型分项在扣费事务中关联唯一的 `task_id`，本地白底只保存 `white_key`。记录提交时间 `created_at`。清理模型任务后保留序号，清理存储时检查套图输入与白底素材。
- `ecommerce_poster_drafts` 保存营销海报的图层草稿。主键 `draft_id`，`team_id, user_id, updated_at, draft_id` 索引用于按最近编辑时间列出个人草稿。首次保存记录 `created_at`，覆盖保存和删除检查 `version`。列表只读取名称 `name`、标识和版本。`document` 保存尺寸、底色、版式、底图和品牌标志的素材标识、按绘制顺序排列的图层，纳入存储引用检查。保存和导出均不创建生成任务。
- `ecommerce_products` 以 `product_id` 为主键，按 `team_id, user_id, updated_at, product_id` 查询本人的商品。创建时记录 `created_at`，更新及删除检查 `version`。资料 `profile` 保存名称、品类、品牌、描述、卖点、规格、默认风格和图片素材标识。生成时将确认的资料单独写入 `ecommerce_runs.inputs`，不跟随档案变更。按工具查询历史使用 `idx_ecommerce_runs_tool_history`。
- `ecommerce_tools` 以 `tool_key` 为主键。配置 `settings` 保存模型、工具指令和有序模板。模板按工具维护名称、分类 `category`、简介 `description`、封面 `coverUrl` 和内部指令。预置示意图使用站内路径，自定义封面只保存无签名的对象地址，更新使用 `version` 乐观锁，记录 `updated_at`。公开响应去除内部指令。
- 视图 `ecommerce_image_set_progress` 按每个位置的最新尝试汇总整套状态及已完成张数，待确认主视觉或待继续提交显示为待继续。
- `ecommerce_runs` 以 `team_id, user_id, request_id` 防止重复提交，`tool_key` 关联工具，`task_id` 唯一关联通用生成任务，`inputs` 存放公开输入快照。按团队、用户和 `created_at, request_id` 倒序分页读取历史，按通用任务状态筛选。任务删除时关联记录同步删除。
- 积分流水的生成来源新增 `ecommerce`。

## 平台 OAuth2 登录渠道配置（企业版 V83、V148、V149 / 社区版 V84、V149、V150）

OAuth2 第三方登录（Google、linux.do、抖音、微信）的启用状态与凭据从 `.env` 迁移到数据库，管理后台「系统管理 · 身份认证 · OAuth 集成」可直接维护。渠道标识、展示名称和回调路径属于代码固定值（`OAuth2ProviderCatalog`），表中只保存可运营的配置项。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `provider` | `VARCHAR(32)` | 主键，内置渠道标识：`google`、`linuxDo`、`douyin`、`wechat` |
| `enabled` | `BOOLEAN` | 是否启用该登录渠道，默认 `false` |
| `client_id` | `VARCHAR(255)` | 第三方应用客户端 ID（抖音对应 `Client Key`，微信对应 `AppID`） |
| `client_secret_encrypted` | `VARCHAR(1024)` | 应用密钥的 AES-GCM 密文，空字符串表示未配置 |
| `redirect_uri` | `VARCHAR(512)` | 完整回调地址，必须是绝对 HTTP(S) 地址且路径等于该渠道固定回调路径 |
| `updated_at` | `TIMESTAMPTZ` | 配置最后更新时间 |

首次部署写入 `google`、`linuxDo`、`douyin`、`wechat` 四行空配置。密钥使用 `SensitiveDataCrypto`（`APP_SECRET_KEY`）加密，管理接口只对管理员返回明文用于回填；保存时密钥留空表示清空已保存的密钥。保存成功后立即刷新内存缓存，登录流程按 `registrationId` 实时构建 Spring Security 客户端注册信息，不需要重启服务。

管理接口为 `/api/v1/config/oauth/listOAuthProviders`、`updateOAuthProvider`；登录入口仍为 `/api/v1/auth/oauth/listProviders`、`/api/v1/auth/oauth/authorize/{registrationId}`。抖音与微信渠道首次登录未返回邮箱时，会通过 `/api/v1/auth/oauth/getPendingBinding`、`/api/v1/auth/oauth/sendBindingEmailCode`、`/api/v1/auth/oauth/completeEmailBinding` 引导用户验证并绑定邮箱。原 `.env` 的 `OAUTH2_*`、`application.yml` 的 `oauth2` 与 `NovanovaProperties.OAuth2` 已删除。

## 平台标准 OAuth2 自定义登录渠道（企业版 V84 / 社区版 V85）

管理后台「系统管理 · 身份认证 · 标准 OAuth2」支持维护多个自定义标准 OAuth2 登录渠道，使用授权码流程并通过 UserInfo 接口读取账号资料，不支持 OIDC 的 `openid` 作用域、id_token、issuer 与 JWK。渠道标识由前端创建时生成（`c` + 20 位小写十六进制，创建后不可修改），回调路径固定为 `/api/v1/auth/oauth/callback/{provider}`；登录页会自动展示所有已启用渠道。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `provider` | `VARCHAR(30)` | 主键，渠道标识，格式为 `c` 加 10 到 29 位小写字母或数字 |
| `display_name` | `VARCHAR(50)` | 渠道名称，展示在管理后台与登录页 |
| `enabled` | `BOOLEAN` | 是否启用该登录渠道，默认 `false` |
| `client_id` | `VARCHAR(255)` | OAuth2 客户端 ID |
| `client_secret_encrypted` | `VARCHAR(1024)` | 客户端密钥的 AES-GCM 密文，空字符串表示未配置 |
| `redirect_uri` | `VARCHAR(512)` | 完整回调地址，必须是绝对 HTTP(S) 地址且路径等于渠道回调路径 |
| `authorization_uri` | `VARCHAR(512)` | 授权端点，必须是绝对 HTTP(S) 地址 |
| `token_uri` | `VARCHAR(512)` | 令牌端点，必须是绝对 HTTP(S) 地址 |
| `user_info_uri` | `VARCHAR(512)` | 用户信息端点，必须是绝对 HTTP(S) 地址 |
| `scopes` | `VARCHAR(255)` | 授权范围，空格分隔，默认 `profile email`，不允许包含 `openid` |
| `client_authentication_method` | `VARCHAR(32)` | 令牌端点客户端认证方式：`client_secret_basic` 或 `client_secret_post` |
| `user_name_attribute` | `VARCHAR(64)` | 用户信息 JSON 中的用户标识字段名，默认 `sub` |
| `email_attribute` | `VARCHAR(64)` | 用户信息 JSON 中的邮箱字段名，默认 `email` |
| `nickname_attribute` | `VARCHAR(64)` | 用户信息 JSON 中的昵称字段名，默认 `name` |
| `avatar_attribute` | `VARCHAR(64)` | 用户信息 JSON 中的头像字段名，默认 `picture` |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 配置最后更新时间 |

保存时始终校验渠道标识格式、名称、端点 URI、回调路径、作用域和字段名；启用时还要求 Client ID、Client Secret、回调地址、三个端点、作用域、用户标识字段和邮箱字段全部填写。密钥使用 `SensitiveDataCrypto`（`APP_SECRET_KEY`）加密，管理接口只对管理员返回明文用于回填，保存时密钥留空表示清空。已存在 `user_identity_bindings` 绑定的渠道不允许删除，应改为停用；渠道返回的邮箱会被当作可信邮箱用于创建或绑定本地账号，管理员需要确认该渠道会校验邮箱归属。UserInfo 仅支持顶层 JSON 字段。

管理接口为 `/api/v1/config/oauth/listStandardOAuthProviders`、`createStandardOAuthProvider`、`updateStandardOAuthProvider`、`deleteStandardOAuthProvider`；登录入口复用 `/api/v1/auth/oauth/listProviders`、`/api/v1/auth/oauth/authorize/{registrationId}`。

## 对外 OAuth2 授权客户端（企业版 V87、V88 / 社区版 V88、V89）

本站作为 OAuth2 授权方，让 NewAPI 等外部系统用授权码登录本站账号。管理后台「系统管理 · 身份认证 · 对外授权」可维护多个客户端。不签发 `id_token`，也不提供 OIDC Discovery。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `client_id` | `VARCHAR(64)` | 主键，服务端生成，格式为 `nv` 加 32 位小写十六进制，创建后不可修改 |
| `display_name` | `VARCHAR(50)` | 应用名称，展示在授权确认页 |
| `enabled` | `BOOLEAN` | 是否允许该客户端发起授权，默认 `false` |
| `client_secret_encrypted` | `VARCHAR(1024)` | 客户端密钥的 AES-GCM 密文 |
| `redirect_uris` | `TEXT` | 回调地址 JSON 数组，每项必须是绝对 HTTP(S) 地址，授权与换令牌时全字匹配 |
| `logo_storage_key` | `VARCHAR(128)` | 应用图标的媒体存储键，可空，用来识别管理员上传的图片 |
| `logo_storage_id` | `VARCHAR(64)` | 应用图标所在的对象存储配置，可空 |
| `logo_object_key` | `VARCHAR(512)` | 应用图标对象键，可空；授权确认页按此签发读地址，不依赖上传者所在团队 |
| `logo_mime_type` | `VARCHAR(128)` | 应用图标的媒体类型，可空 |
| `display_content` | `VARCHAR(500)` | 授权确认页展示的说明文字，可空；为空时只显示默认授权说明 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 配置最后更新时间 |

密钥使用 `SensitiveDataCrypto`（`APP_SECRET_KEY`）加密。管理接口对管理员返回明文，便于复制到外部系统；重新生成密钥会立即替换旧密钥。应用图标沿用现有图片上传。保存时确认图片属于当前管理员，并把对象存储配置和对象键记到客户端上；授权确认页和管理列表按对象键签发读地址，不随访问者的团队变化。展示文字原样显示，不解析 HTML。授权码和访问令牌只放在 Redis，不落库。授权码一次性、约 60 秒；访问令牌约 10 分钟，且不能当作本站登录令牌。

管理接口为 `/api/v1/config/oauth/listOAuthClients`、`createOAuthClient`、`updateOAuthClient`、`resetOAuthClientSecret`、`deleteOAuthClient`。授权协议接口为 `GET /api/v1/oauth/authorize`、`POST /api/v1/oauth/token`、`GET /api/v1/oauth/userinfo`。令牌和用户信息响应是 OAuth 原文，不是 `{ code, data, msg }`。

## 生成结果分享（企业版 V81 / 社区版 V82）

分享业务使用独立表，不在管理员精选内容表中保存投稿状态。所有媒体均复制为私有对象，通过现有容量预占、对象台账与异步删除队列计量；源记录、源对象后续变化不会改变分享快照。

| 表 | 核心字段与用途 | 查询索引 |
| --- | --- | --- |
| `shared_works` | `share_code` 为公开标识；`user_id`、`team_id` 保存发布归属；`source_type`、`source_id` 只用于内部溯源；`snapshot_data` 保存公开字段白名单快照；`work_type` 区分图片、视频、画布；`request_id` 防重复投稿 | 已发布作品按 `published_at` 倒序的部分索引；空间、作者、创建时间索引；空间、状态、创建时间审核队列索引；空间、作者、请求标识唯一约束 |
| `shared_work_media` | 分享内 `asset_id` 与 `share_code` 联合主键；`storage_id`、`object_key`、`file_bytes` 记录独立私有副本；`cover_object_key`、`cover_mime_type` 记录视频副本封面，非视频或截帧失败时为空（企业版 V95，社区版 V98）；`cleaned_at` 标记已交给异步删除队列 | 存储配置、对象键唯一约束 |
| `shared_work_reviews` | 记录操作人、前后状态、原因、操作时间，审核状态变更与记录写入在同一事务 | 分享标识、操作序号索引 |
| `shared_work_copy_jobs` | 在上传前持久化目标媒体清单，复制全部完成后原子保存个人画布并标记完成，失败或进程中断后按清单回收 | 未完成任务更新时间部分索引 |
| `fantastic_work_likes` | `target_key` 为首页内容标识（`official:精选内容ID` 或 `user:分享标识`），`user_id` 与内容组成联合主键，保证每人每内容仅一条点赞记录，取消点赞直接删除该行 | 内容标识、用户联合主键，按内容统计点赞总数 |

状态流转：`preparing`（后台准备）→ `pending`（待审核）→ `published`（已发布）或 `rejected`（已驳回）；已发布可 `takenDown`（下架），作者可 `withdrawn`（撤回）。提交接口在登记后立即返回，媒体副本在后台从 `preparing` 准备到 `pending`。作者列表可见准备中和准备失败，审核队列仍不接收这两种状态。投稿不可修改，需要更新内容时创建新投稿。媒体清理登记完成后，物理删除失败仍由原队列重试，删除成功前不提前释放已占容量。

强制 RLS（数据库行级权限）限定投稿写入和审核记录的所属空间，访客跨空间只可读 `published` 作品；作者身份及管理员角色继续由业务服务显式校验。个人投稿由平台管理员审核，团队投稿仅团队所有者、管理员提交，并由当前团队管理员审核。公开响应按字段构造，不返回内部来源、媒体存储记录或账号配置。

接口位于 `/api/v1/sharedWork/`、`/api/v1/admin/sharedWork/` 与 `/api/v1/homepage/listFantasticWorks`。公开列表与详情不要求登录；媒体签名有效期最多 300 秒，撤回或下架立即停止新的公开授权。登录复制强制写入个人空间，重新分配文档、节点、连线和媒体标识，并清除原作者模型配置与聊天。复制出的媒体和画布独立保留。

## 合并后的数据库迁移历史

线上部署沿用企业版历史。2026-10-31 只读核对 `flyway_schema_history`：V1–V76 全部成功，且与 `db/migration/` 中的 76 个原始文件校验和逐一相同。本次合并不修改这些已执行的迁移，也不需要对线上数据库执行修复或重新建库。

| 数据库来源 | `FLYWAY_MIGRATION_LOCATION` | 迁移历史 |
| --- | --- | --- |
| 企业版已有数据库 | `classpath:db/migration`（生产显式指定） | 保留企业版 V1–V76 |
| 新建开源库或开源版已有数据库 | `classpath:db/migration-community`（默认） | 保留原开源版 V1–V38，新增 V39–V77 补齐企业版结构 |

两套历史从 V32 起内容不同，必须根据数据库来源显式选择，不能同时加载或在已有数据库上切换。目录不存在或校验失败时直接停止启动，不自动探测、`repair`、改写历史表或重放迁移。后续结构变更应在对应历史下新增更高版本，禁止修改任何已执行文件。本文件以下版本号使用企业版历史。

开源版升级中，原企业版 V32–V54 顺延为 V39–V61，V56–V61 顺延为 V62–V67，V65–V74 顺延为 V68–V77；已存在的任务双语消息、图片尺寸与定价、社群配置和模型开关不重复执行。开源版 V44 复用 V32 的 `video_composition_tasks.task_type`，增加 `project_id` 和 `input_snapshot` 并保留导演台索引。

部署只使用 `docker-compose.yml`，容器、镜像名称及端口由 `.env` 配置。已有数据库必须显式保留原迁移目录，部署配置不能切换或同时加载两套迁移历史。

## 剧本 AI 助手动作独立定价（V74）

新增 `script_ai_action_pricing`，按「文本模型 × 动作」维护每次调用的积分。此前单价直接取模型自身的 `credit_cost`，「润色一段」与「生成整集」同价，管理员无法分别定价。首次部署不填充价格；无记录表示该动作未定价，显式保存 `0` 表示免费。后台入口为「创作定价 · 剧本创作-AI 助手动作」。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `model_config_id` | `VARCHAR(64)` | 与 `action_type` 组成主键，关联平台模型配置，删除模型时级联删除 |
| `action_type` | `VARCHAR(48)` | 助手动作标识，取值受服务端 `ScriptAiActions` 目录约束 |
| `credits` | `NUMERIC(24,6)` | 非空、非负的该动作单次积分，最多六位小数 |
| `revision` | `BIGINT` | 正整数修订号；同一模型所有动作共享同一值，保存时整组替换 |
| `team_id` | `BIGINT` | 所属空间，默认当前空间，关联团队并建立索引 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 最后更新时间 |

启用并强制行级权限：所属空间维护自有模型价格，获授权团队只读可见平台模型价格；归属触发器禁止团队覆盖平台模型价格。保存为「校验修订号 → 删除该模型旧价 → 整组写入」的单事务操作，修订号不一致时拒绝。管理接口为 `/api/v1/admin/scriptAiAction/getPricing`、`savePricing`；用户通过 `/api/v1/script/getAiActionPricing?model=` 读取所选模型的动作单价。

未定价的动作不允许发起：`generateDraft` 扣费前按模型与动作取价，取不到即报错，不再回落模型自身的 `credit_cost`；草稿记录的 `charged_credits` 也写该动作的实际扣费。

## 漫剧最终提示词独立定价（V73）

新增 `comic_drama_final_prompt_pricing`，按文本模型维护每镜头积分。首次部署不填充价格；无记录表示未配置，显式保存 `0` 表示免费。后台入口为「创作定价 · 漫剧创作-生成最终提示词定价」。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `model_config_id` | `VARCHAR(64)` | 主键，关联平台模型配置，删除模型时级联删除 |
| `credits` | `NUMERIC(24,6)` | 非空、非负的每镜头积分，最多六位小数 |
| `revision` | `BIGINT` | 正整数修订号，首次保存为 1，修改递增 |
| `team_id` | `BIGINT` | 所属空间，默认当前空间，关联团队并建立索引 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 最后更新时间 |

启用并强制行级权限：所属空间维护自有模型价格，获授权团队只读可见平台模型价格；归属触发器禁止团队覆盖平台模型价格。保存采用修订号条件更新和原子返回，避免并发覆盖。管理接口为 `/api/v1/admin/comicDramaFinalPrompt/getPricing`、`savePricing`；用户通过 `/api/v1/comicDrama/getFinalPromptUnitPrice` 获取单价及修订号。

漫剧单镜头与批量生成均要求 `expectedPricingRevision`；启动前只读取一次价格，未配置或修订冲突时拒绝模型调用与扣费。同批镜头共用该单价，逐镜头计费、失败退款，提示词版本及响应记录实际积分。钱包沿用模型所属空间，画布保持模型通用价格。

## 积分商品与支付宝支付（V70）

积分购买只写入平台钱包（`team_id`、`wallet_team_id` 和 `beneficiary_team_id` 均为 `0`），付费积分不创建可过期发放批次。团队空间不能读取商品、创建订单或查询订单，平台请求也不会携带 `X-Team-Id`。

| 表 | 作用 | 关键字段、约束与索引 |
| --- | --- | --- |
| `credit_products` | 平台可售积分商品配置 | `credits` 为基础积分数量，`bonus_credits` 为购买时额外赠送的积分数量，`price_amount` 为人民币金额；`gift_image_pass_product_id` 为可选关联的附赠生图畅享卡商品标识（为空表示不赠送）；`enabled` 控制启停，`sort_order` 控制展示顺序；启用状态、排序和标识联合索引；仅平台作用域可读写 |
| `credit_purchase_orders` | 用户购买积分的订单和渠道快照 | `order_no` 唯一；保存商品、最终到账积分和金额快照，客户端不能覆盖金额；`payment_method` 支持 `alipay` 和 `wechat`；状态为 `pending`、`processing`、`paid`、`closed` 或 `cancelled`；`wallet_team_id` 固定为 `0`；用户+创建时间、待支付过期时间、钱包+状态及微信待支付分页扫描索引；渠道交易号按支付方式唯一；`first_purchase_bonus_credits` 记录该单实发的首充赠送积分，大于 `0` 时由部分唯一索引保证每个用户最多一条 |
| `user_credit_transactions` | 积分余额变更流水 | 新增 `credit_purchase` 类型；`billing_reference` 使用平台订单号并建立唯一约束，支付宝重复通知不会重复入账；V77 追加 `first_purchase_bonus` 类型，`billing_reference` 为订单号加 `:first-bonus` 后缀 |

首次迁移创建 `10/20/50/100` 积分商品，默认价格分别为 `1/2/5/10` 元。管理员可在系统管理的“积分商品”配置中新增、编辑、排序和停用商品；已创建订单继续使用订单快照，不受商品后续修改影响。

订单创建接口为 `GET /api/v1/payment/credit/listProducts`、`POST /api/v1/payment/credit/createOrder` 和 `GET /api/v1/payment/credit/getOrderStatus`。支付宝回调接口为 `POST /api/v1/payment/alipay/notify` 和 `GET /api/v1/payment/alipay/return`；微信 Native 回调为 `POST /api/v1/payment/wechat/notify`。同步回跳只重定向到前端购买页，到账必须以验签后的异步通知或渠道查单为准；服务端核对支付渠道、应用标识、商户订单号、金额和成功状态（支付宝 `TRADE_SUCCESS`/`TRADE_FINISHED`、微信 `SUCCESS`），微信额外核对商户号、人民币币种和 Native 交易类型，在事务内更新订单、余额和 `credit_purchase` 流水，并发布积分余额事件。微信待支付订单由后台每 30 秒分页查单，新增 `idx_credit_purchase_orders_wechat_pending` 部分索引（索引键 `id`，限定平台钱包的微信待支付订单）；超时订单先查单、关单，再更新本地状态。新商户订单号统一为 32 位随机标识。微信部署要求见 [微信支付接入说明](wechatpay/接入说明.md)。

商品管理接口位于 `/api/v1/config/creditProduct/`，仅平台管理员可用。支付宝和微信支付的密钥、网关与通知地址在管理后台「支付配置」维护，见「支付配置」。异步通知地址必须可以被对应支付渠道公网访问。

## 首充赠送（V77、V79）

账号首笔已支付订单可按配置比例额外赠送积分，赠送基数为支付金额折算积分（1 元 = 10 积分），结果保留六位小数向下取整。例：支付 20 元的商品，比例 50%，则到账 200 积分并入 100 积分赠送，共 300 积分。

商品自带的 `bonus_credits` 与首充赠送**取较大额度，不叠加**：基础 100 积分、商品赠送 50 积分、首充额度 50 积分的商品，到账为 150 积分；若首充额度为 100 积分，则到账 200 积分（首充补差额 50）。展示与到账使用同一口径。

| 变更 | 说明 |
| --- | --- |
| `platform_credit_settings.first_purchase_bonus_percent` | `NUMERIC(5,2)`，单位百分数，取值 `0`–`100`，默认 `0` 表示关闭。仅结算时读取一次，后台修改不影响已支付订单。 |
| `credit_purchase_orders.first_purchase_bonus_credits` | 该订单实际发放的赠送积分，未获得时为 `0`；`first_purchase_bonus_credits > 0` 上建部分唯一索引，保证每名用户最多一条。 |
| `credit_purchase_orders.base_credits` | V79 新增，下单时的商品基础积分快照；与 `credits` 的差额即商品自带赠送，用于计算首充应补差额。 |
| `users.first_purchase_bonus_notice_seen_at` | 首充弹窗关闭时间，由 `POST /api/v1/payment/credit/acknowledgeFirstPurchaseBonus` 写入；仅记录是否展示过，不消耗赠送资格。 |

结算在原有事务内按固定顺序执行：先用 `SELECT ... FOR UPDATE` 锁定用户平台钱包，使同一用户的多笔订单串行化；再 `NOT EXISTS` 判定是否存在其他已支付订单；命中则按「首充额度 − 商品自带赠送」补差额，落 `first_purchase_bonus_credits`，并在主入账后追加 `first_purchase_bonus` 流水。赠送与主入账同事务，任一步失败整体回滚，由支付宝重试与订单查单补偿。配置读写接口为 `GET/POST /api/v1/config/credit/getFirstPurchaseBonusSettings`、`updateFirstPurchaseBonusSettings`（管理员），用户侧查询与确认接口为 `GET /api/v1/payment/credit/getFirstPurchaseBonusStatus`、`POST /api/v1/payment/credit/acknowledgeFirstPurchaseBonus`。

## 生图畅享卡 / 权益包（V146 / 社区版 V147）

生图畅享卡支持后台配置多档位周期包（如月卡/季卡），仅在平台个人空间生效；购买和续费复用现有支付宝/微信收银台与收入统计，但不触发也不消耗积分「首充赠送」资格。

| 表 / 变更 | 作用 | 关键字段、约束与索引 |
| --- | --- | --- |
| `image_pass_products` | 生图畅享卡商品配置 | `name`、`description`、`price_amount`、`duration_days`、`daily_limit`、`allowed_models`（`JSONB` 允许模型数组，空数组不限）、`max_resolution`（`1K`/`2K`/`4K`/`8K`，为空不限）、`bonus_credits`（可选附赠积分）、`sort_order`、`enabled`；平台作用域 RLS |
| `user_image_passes` | 用户持有的生图畅享卡 | 快照商品名称、每日上限、模型与分辨率范围；`status` 为 `active`/`expired`/`revoked`；`source` 为 `purchase`/`admin_grant`；按用户和左闭右开的生效区间排斥重叠。已支付的跨档订单从末张到期时起完整生效，未到开始时间显示为待生效，下单时仍拦截跨档换购 |
| `user_image_pass_daily_usages` | 每日额度消耗统计 | `(pass_id, usage_date)` 唯一（`usage_date` 为北京时间 `Asia/Shanghai` 自然日），通过 `INSERT ... ON CONFLICT ... WHERE used_count + count <= daily_limit` 原子扣减 |
| `image_pass_task_consumptions` | 生图任务扣减与退还幂等记录 | 主键 `task_id`，`status` 为 `consumed` 或 `refunded`，保证任务失败或未发往供应商取消时幂等退还当日张数。重查成功从 refunded 原子恢复为 consumed，仅补记原卡原日，可能超过当日上限，不转扣积分 |
| `credit_purchase_orders`（扩展） | 兼容多商品订单 | 新增 `product_type`（`credit`/`image_pass`）、`image_pass_product_id`、`product_name` 和下单时固定的 `image_pass_snapshot`（JSONB）。支持 `product_type = 'image_pass'` 直购以及 `product_type = 'credit'` 随积分商品附赠生图畅享卡（同时记录畅享卡标识、名称和规则快照）。同款且每日额度、适用模型和分辨率一致时按快照天数续期，权益变化时另排完整时段；`product_id` 允许为空、`credits >= 0` 并校验与 `product_type` 一致；首充统计与抢占仅限 `product_type = 'credit'` |

## 邮件群发（V65、V66、V67、V126 / 社区版 V127）

| 表 | 作用 | 关键约束与索引 |
| --- | --- | --- |
| `email_campaigns` | 管理员创建的邮件任务；固定主题、清理后的正文、发件人和收件范围 | `request_id` 唯一，重复提交只创建一个任务；创建时间倒序索引；活动任务部分索引 |
| `email_campaign_images` | 已上传图片的二进制快照，发送时通过 MIME 内容标识内嵌 | `(campaign_id, content_id)` 主键；单图最多5MB、合计最多10MB、最多10张，支持PNG、JPEG、GIF |
| `email_deliveries` | 提交时收件用户的邮箱和昵称快照，以及逐封结果 | 任务+用户、任务+邮箱唯一；任务+状态+主键索引；在途邮件部分索引 |
| `email_dispatch_control` | 固定主键为1的全局派发控制行 | 短事务行锁串行分配跨实例并发领取名额 |

全部有邮箱用户模式包含禁用用户，排除无邮箱账号；提交后新增用户或邮箱变化不会改变已有任务。指定用户中任何一人失去邮箱或被删除时，整次提交失败，不会静默缩小范围。每位收件人单独一封邮件，不暴露其他用户的邮箱。

邮箱后缀按 `lower(split_part(btrim(email), '@', 2))` 精确匹配完整域名，多选域名取并集，不包含子域名或相似后缀；空列表不限制。用户列表、搜索人数和全选结果快照使用相同条件。指定用户模式可以手动勾选用户，或通过 `recipientFilter` 提交搜索词和后缀以全选筛选结果，两者不能混用。全选由一次 `INSERT ... SELECT` 固定全部匹配收件人，不受分页和手动名单一万人限制，提交后用户或邮箱变化不会改变任务；空结果拒绝创建任务。切换筛选保留手动选择并取消筛选全选，全部用户模式包含所有有邮箱用户。筛选条件不作为任务字段持久化，任务仅保留实际收件快照。V66 为 `users` 表新增 `idx_users_email_domain` 表达式部分索引，仅覆盖非空邮箱，避免对邮箱使用前置通配符扫描；V67 移除任务级 `email_domains` 字段。

任务状态为 `queued`（排队）、`running`（发送中）、`completed`（所有收件人均已处理）和 `cancelled`（剩余任务已取消）。逐封状态为 `queued`、`sending`、`sent`（邮件服务器已接受）、`failed`（明确未发送成功）、`unknown`（结果不确定）和 `cancelled`。`completed` 不代表全部投递成功，须结合逐封数量判断。

派发使用跨实例并发队列，不再限制逐封发送间隔及分钟/小时额度（V126 / 社区版 V127 移除 `email_campaigns.interval_seconds` 与 `email_dispatch_control.next_send_at`）。每轮按当前剩余并发名额批量领取并并发逐封发送，发完立即领取下一批直至队列清空。默认全局并发 10 封、最多 20 个活动任务，可用 `EMAIL_CAMPAIGN_CONCURRENCY` 与 `EMAIL_CAMPAIGN_MAXIMUM_ACTIVE_CAMPAIGNS` 环境变量调整。事务不跨越图片下载或 SMTP 网络请求。SMTP 服务器、发件人和注册邮箱白名单不在环境变量中配置，见「邮件服务配置」。

发送结果不确定或服务中断后在途超过5分钟的记录标为 `unknown`，不自动重发；尚未领取的记录重启后继续排队。发件服务器认证失败（包括 SMTP 535）时，当前邮件记为 `failed`，同一事务内将该任务及剩余待发送邮件记为 `cancelled`，保留已发送结果，重启后也不自动恢复；管理员检查发件账号与授权码后可重新创建任务。普通收件地址或内容错误只影响当前一封。取消只终止 `queued` 记录，已经发送中的邮件保留实际结果。正文经 jsoup 白名单清理，图片按现有媒体归属校验读取后保存独立快照，避免临时签名链接过期。四张表均限制平台空间访问，接口还要求平台管理员身份，团队管理员不可使用。

## 剧本创作（V32）

剧本正式数据采用关系模型；只有不可变版本快照和待确认 AI 草稿使用 `JSONB`。项目级 `revision` 负责乐观锁，旧修订号提交返回数据冲突，不允许多标签页静默覆盖。

| 表 | 作用 | 关键索引或约束 |
| --- | --- | --- |
| `script_projects` | 项目概览、封面、阶段、完成度、软删除与修订号 | `(user_id, status, updated_at DESC, id)`、用户+阶段、用户+内容形式 |
| `script_templates`、`script_template_sections` | 16 个内置模板及可编辑大纲骨架 | 启用状态+顺序、模板+结构段顺序 |
| `script_outline_sections`、`script_story_events` | 大纲结构段与关键剧情事件 | 项目+顺序；事件按分集、场次定位 |
| `script_characters`、`script_character_relations` | 人物文字设定与人物关系 | 项目+顺序；关系起点、终点索引 |
| `script_world_settings`、`script_world_items`、`script_locations` | 世界观基础、规则条目和地点文字设定 | 项目+类型+顺序、项目+地点顺序 |
| `script_episodes`、`script_scenes` | 分集摘要与场次 | 项目+分集顺序、分集+场次顺序、地点索引 |
| `script_scene_characters`、`script_blocks` | 场次人物与动作/对白/旁白/转场正文块 | 人物反查、场次+正文顺序、对白人物索引 |
| `script_versions` | 手动命名版本与 AI 修改前完整快照 | 项目+创建时间倒序；`snapshot_data` 必须为 JSON 对象 |
| `script_ai_drafts` | 待确认、已应用或已放弃的结构化 AI 草稿 | 项目+状态+时间、用户+时间；保存目标原内容用于冲突检查 |
| `script_analysis_reports`、`script_analysis_issues` | 小说改编一致性分析报告及具体问题锚点 | 项目+时间、报告+问题顺序 |

正式实体使用不超过 64 字符的稳定标识。人物和地点仍被场次或对白引用时禁止删除；场次和正文块保存采用稳定标识更新，只有请求中明确缺失的实体才会删除。

V39 移除 `script_projects` 的 `selling_points` 和 `target_audience` 字段，故事概览不再收集核心卖点和目标受众。

企业版 V85 / 社区版 V86 为 `script_projects` 增加 `cover_url`，保存封面图片的公开访问地址，空字符串表示未设置。剧本创作和漫剧创作共用这一字段：漫剧项目与剧本一对一，承接已有剧本时直接读到同一封面；任一侧更换都写回该字段。封面不进入故事概览，保存时不推进 `revision`，版本恢复和漫剧下游变更标记也不会改动它。接口为 `POST /api/v1/script/updateCover`，创建项目时也可以带上 `coverUrl`。

V52 为 `script_blocks` 增加 `origin` 字段（`original` 原著事实 / `adapted` AI 改编创作）。此前提示词要求把「【改编创作】」写在正文 `content` 里，标记会随正文流入分集工作台与后续配音、成片链路，且实测半数以上正文块都被标注而失去区分度；改为结构化字段承载，迁移同时摘除了存量正文里的标记并把来源记为 `adapted`。

企业版 V183 / 社区版 V184 新增剧本质量与漫剧桥接字段：`script_projects.template_key` 保存创建项目采用的剧本模板标识以透传结构段写作指引；`script_episodes.opening_hook` 保存本集前 3 秒视觉或冲突开场钩子；`script_blocks.delivery_type`（`normal|os|vo|phone|broadcast`）与 `script_blocks.emotion_cue` 将对白传递方式、表演情绪提示与纯台词文本解耦。

企业版 V184 / 社区版 V185 为 `script_characters` 新增 `gender` 字段（`VARCHAR(40) NOT NULL DEFAULT ''`），保存人物性别/视觉性别特征（`male` 男、`female` 女、`masculine` 偏男性特征、`feminine` 偏女性特征、`androgynous` 中性、`none` 无性别、空串未指定），用于贯通剧本 AI 生成、分集写作上下文、漫剧角色资产承接、声线默认值与资产图生图强约束。

V53 新增 `episode_bodies_pricing`（`model_config_id` 主键、`credits`、`revision`）：分集正文生成按文本模型配置「每生成一集的积分」。此前单价直接取模型自身的 `credit_cost`，管理员无法针对这一步单独定价。未配置的模型不参与报价。

完成度固定为：故事概览 20%、大纲 20%、人物/世界观/地点 20%、已完成集数占目标集数比例 40%。阶段由正式内容自动推导为 `idea`、`outline`、`writing`、`completed` 或 `production`。

---

## 密码重置

### `users`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `token_version` | `INTEGER` | 登录令牌版本；密码重置成功后递增，令牌版本不一致的既有登录令牌将失效。 |

### `password_reset_tokens`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `user_id` | `BIGINT` | 用户 ID，同时为主键，每名用户仅保留最新一条密码重置令牌。 |
| `token_hash` | `VARCHAR(64)` | 一次性重置令牌的 SHA-256 哈希，唯一且不保存明文。 |
| `expires_at` | `TIMESTAMPTZ` | 重置链接过期时间。 |
| `used_at` | `TIMESTAMPTZ` | 链接使用或因邮件发送失败而失效的时间。 |
| `created_at` | `TIMESTAMPTZ` | 最新重置链接创建时间。 |
| `updated_at` | `TIMESTAMPTZ` | 记录更新时间。 |

---

## 邀请注册奖励

### `users`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `invitation_code` | `VARCHAR(16)` | 用户唯一邀请码，创建用户时由服务端安全随机生成，长期有效并建立唯一约束。 |
| `invited_by_user_id` | `BIGINT` | 邀请人用户 ID，关联 `users.id`；无邀请注册时为空。 |
| `first_purchase_bonus_notice_seen_at` | `TIMESTAMPTZ` | 首充赠送弹窗关闭时间；为空表示从未展示，关闭弹窗不消耗赠送资格。 |

### `platform_credit_settings`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `invitation_reward_credits` | `INTEGER` | 每名受邀请新用户注册后发给邀请人的积分，默认 `0` 且不得小于 `0`。 |
| `first_purchase_bonus_percent` | `NUMERIC(5,2)` | 账号首笔已支付订单的赠送比例，单位百分数，默认 `0` 表示关闭，取值 `0`–`100`。 |

### `user_credit_transactions`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `transaction_type` | `VARCHAR(30)` | 新增 `invitation_reward` 邀请奖励类型；`task_requery_charge` 表示失败任务再次查询成功后补扣已退积分，同一任务最多一条；`token_charge` 表示剧本、漫剧、画布、短剧等文本模型/Agent 按 Token 实时计费流水（企业版 V138 / 社区版 V139）；`task_token_refund` 与 `task_token_charge` 表示图片/视频按 Token 计费完成后的多退少补结算流水（企业版 V150 / 社区版 V151）。 |
| `invited_user_id` | `BIGINT` | 邀请奖励关联的被邀请新用户 ID；通过部分唯一索引保证每名新用户最多产生一条邀请奖励流水。 |
| `generation_source` | `VARCHAR(30)` | 来源场景：`imagePage`、`videoPage`、`canvas`、`storyboard`、`drama`、`mcpPlugin`、`script`、`comicDrama`。 |
| `model_name` | `VARCHAR(200)` | 文本模型名称，用于无 `task_id` 的 `token_charge` 流水归属模型统计。 |
| `input_tokens` | `BIGINT` | 输入 Token 数（`token_charge` 时记录）。 |
| `output_tokens` | `BIGINT` | 输出 Token 数（`token_charge` 时记录）。 |
| `cached_tokens` | `BIGINT` | 缓存命中输入 Token 数（`token_charge` 时记录）。 |
| `cache_write_tokens` | `BIGINT` | 缓存写入输入 Token 数（`token_charge` 时记录）。 |
| `token_estimated` | `BOOLEAN` | 上游未返回 `usage` 时是否按字符数估算 Token。 |

配置为 `0` 时仅保留 `users.invited_by_user_id` 邀请关系，不修改余额，也不创建零金额积分流水。

---

## 1、设计目标

- 目标：支持图像、视频模型按全站同一模型配置同时执行请求数量，并保证超额任务顺序排队。
- 约束：并发数最小为 `1`；任务必须保留创建时使用的模型配置 ID，重启后不得改投其他模型队列。
- 目标：支持画布中多个已持久化视频按用户排序异步合成为单个 MP4 文件。
- 约束：合成任务不使用 AI 模型、不占用模型并发额度、不扣积分；单次最少 2 段、最多 20 段，源视频总时长最多 10 分钟。
- 目标：支持运营维护图片和视频生成风格的封面与分类，并向用户侧风格库提供视觉元数据。
- 约束：历史 `GenerationStyleSnapshot` 只保存生成语义字段，不保存封面和分类，保证历史任务可独立重生成。
- 目标：支持统一主 Agent 按用户和入口类型串行执行，图片、视频和画布入口互不阻塞。
- 约束：`imagePage`、`videoPage`、`canvas` 每个用户分区固定同时运行 `1` 个请求；排队记录服务重启后恢复，失去活动租约的运行记录仅中断不重放。

## 2、总体架构

- 架构说明：`platform_ai_model_configs` 保存模型同时并发数；`ai_generation_tasks` 保存模型配置 ID；Redis 以模型配置 ID 作为队列分区键执行并发控制。
- 主 Agent 调度使用 `creation_agent_request` 保存完整请求快照；Redis 以 `{user_id:entry_source}` 为 FIFO 分区键并持有单槽活动租约，SSE 事件通过按用户的 Redis Pub/Sub 通道转发。

```mermaid
flowchart TB
    subgraph ConfigurationLayer[模型配置层]
        direction LR
        A[全站模型配置]
        A1[并发数配置]
    end
    subgraph TaskLayer[任务持久化层]
        direction LR
        B[AI生成任务]
        B1[模型配置路由ID]
    end
    subgraph SchedulingLayer[任务调度层]
        direction LR
        C[Redis FIFO等待队列]
        C1[活动任务租约]
    end
    subgraph ExecutionLayer[任务执行层]
        direction LR
        D[统一AI任务执行器]
    end
    A --> B
    A1 --> C
    B1 --> C
    C --> D
    A ~~~ A1
    B ~~~ B1
    C ~~~ C1
    classDef configuration fill:#ffffff,stroke:#2563eb,color:#0f172a;
    classDef task fill:#ffffff,stroke:#16a34a,color:#0f172a;
    classDef scheduling fill:#ffffff,stroke:#d97706,color:#0f172a;
    classDef execution fill:#ffffff,stroke:#7c3aed,color:#0f172a;
    class A,A1 configuration;
    class B,B1 task;
    class C,C1 scheduling;
    class D execution;
    style ConfigurationLayer fill:#eff6ff,stroke:#93c5fd;
    style TaskLayer fill:#f0fdf4,stroke:#86efac;
    style SchedulingLayer fill:#fffbeb,stroke:#fcd34d;
    style ExecutionLayer fill:#faf5ff,stroke:#c4b5fd;
```

## 3、技术选型

- PostgreSQL：保存模型配置和任务恢复路由信息。
- Redis：保存按模型分区的 FIFO 等待队列和活动任务租约。
- FFmpeg / FFprobe：服务端探测视频元数据并统一转码为 H.264 视频、AAC 音频的 MP4 成片。

## 4、数据库设计

### `platform_ai_model_configs`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `request_concurrency` | `INTEGER` | 模型同时执行请求数量，最小值为 `1`，默认值为 `1`。 |
| `convert_image_size_to_pixels` | `BOOLEAN` | 图像模型是否将 `size` 比例转换为像素尺寸，默认 `false`，普通模型和自定义模型共用。开启后按模型的 `image_size_mappings` 精确查表，未指定档位默认2K；不再按长边或公式计算。已给定像素尺寸原样使用，模板及自定义JSON中手写的size保持优先。接口字段为 `convertImageSizeToPixels`。 |
| `evolink_quality_as_resolution` | `BOOLEAN` | Evolink 图片模型是否将 `quality` 字段直接作为分辨率档位传递（`1K`/`2K`/`4K`/`8K`）且不发送 `resolution` 字段，默认 `false`。关闭时 `quality` 作为渲染质量（缺省或 `auto` 时默认 `"high"`）并正常发送 `resolution`（适用于 gpt-image、minimax-h3-image 等系列）；开启时直接发送 `"quality": "2K"` 等分辨率档位且不发送 `resolution`（适用于 Nano Banana 等系列）。接口字段为 `evolinkQualityAsResolution`。 |
| `image_size_mappings` | `JSONB` | 图像模型的尺寸映射，形如 `{"1:1":{"1K":"1024x1024","2K":"2048x2048","4K":"2880x2880"}}`，接口字段为 `imageSizeMappings`。SQL空值或JSON null使用系统默认表；自定义表独立保存，不与默认表逐项合并，未填档位明确报错。文本、视频模型不使用。 |
| `custom_body_parameters` | `JSONB` | 模型 JSON POST 请求的自定义请求体参数，顶层必须为 JSON 对象，默认 `{}`。 |
| `video_billing_configuration` | `JSONB` | 视频模型分档计费配置，包含唯一计费方式、最短生成秒数，以及文生视频、图生视频、全能参考三个模式各自的 `Auto/480p/720p/768p/1080p/2k/4k` 单价；空价格表示该模式和分辨率不可用。 |
| `image_billing_configuration` | `JSONB` | 图片模型的分辨率价目表，形如 `{"resolutionPrices":{"1K":1,"2K":4,"4K":9}}`，接口字段为 `imageBillingConfiguration`。配置后按请求 `parameters.resolution`（缺省或 `auto` 按 `2K`）取价，请求档位未配置时直接报错；整列为空表示沿用模型 `credit_cost` 单价。文本、视频模型不使用。 |
| `text_billing_configuration` | `JSONB` | 文本模型按 Token 计费配置、可选知识库切批容量覆写及高级分时段计费（`inputCreditsPerMillion`、`outputCreditsPerMillion`、`cachedInputCreditsPerMillion`、`cacheWriteCreditsPerMillion`、`storyBibleCapacity`、`offPeakPricing`），接口字段为 `textBillingConfiguration`。文本模型 `credit_unit` 固定为 `token`，`credit_cost` 固定为 `0`（企业版 V138 / 社区版 V139；缓存写入见企业版 V145 / 社区版 V146）。 |
| `audio_billing_configuration` | `JSONB` | 音频模型多维计费配置（`billingUnit` 支持 `generation` 按次、`second` 按秒、`token` 按百万 Token、`character` 按万字符，含 `creditsPerSecond`、`inputCreditsPerMillion`、`outputCreditsPerMillion`、`creditsPerTenThousandCharacters`、`minimumPreChargeCredits`），接口字段为 `audioBillingConfiguration`。整列为空等价于按次计费，沿用模型 `credit_cost` 单价（企业版 V189 / 社区版 V190）。 |
| `is_enabled` | `BOOLEAN` | 模型是否开启，默认 `true`，接口字段为 `enabled`。关闭后该模型不出现在用户的模型下拉选择中；默认模型不能关闭，必须先切换该类型的默认模型。关闭只影响模型目录，已进入队列的任务仍按原模型执行。 |
| `display_name` | `VARCHAR(255)` | 模型展示名称，为空或与真实模型名相同时展示真实模型名，仅影响展示不影响调用。 |
| `model_icon` | `VARCHAR(64)` | 模型展示图标标识，为空时按模型名或渠道自动匹配，仅影响展示不影响调用。 |
| `description` | `VARCHAR(500)` | 模型说明，展示在生成页模型选择列表中，为空时不展示。 |
| `is_custom_model` | `BOOLEAN` | 是否启用自定义模型调用，独立于渠道调用格式，仅图片/视频模型支持，默认 `false`。 |
| `custom_model_config` | `JSONB` | 自定义模型配置，按图片能力（`text-to-image`、`image-to-image`）或视频模式（`text-to-video`、`image-to-video`、`reference-to-video`、`first-last-frame-to-video`）分组；每组含请求路径（以 `/` 开头，与渠道 Base URL 拼接，支持 `{{taskId}}` 占位符）、请求方法（`GET`/`POST`，默认 POST）、请求模型名称、请求示例 JSON 模板（支持 `{{prompt}}`、`{{model}}`、`{{references}}`、`{{videoReferences}}`、`{{audioReferences}}`、`{{size}}` 等占位符）、AI 构造请求体提示词（可选，配置后由 Agent 按提示词与本次参数生成请求体，替代模板拼接）、响应示例、结果路径（如 `data.image.url`）；视频模式额外含查询路径（支持 `{{taskId}}`）、查询方法、查询请求示例、AI 构造查询请求体提示词、查询响应示例、查询结果路径，用于异步任务轮询；图片分组同样支持这组查询字段，并另含 `asyncQuery` 布尔开关：为 `true` 时提交响应按结果路径取出任务 ID 后轮询查询接口（必须配置查询路径与查询结果路径，POST 查询必须配置查询请求示例或 AI 构造提示词），缺省为同步（残留查询字段原样保留但不生效）；视频沿用查询字段非空即异步的判定以兼容旧配置。轮询间隔统一使用系统超时设置中的 `ai_task_polling_interval_seconds` 配置，最多轮询 120 次。 每个启用的视频模式必须配置 `videoGenerationConstraints`：`minimumDurationSeconds`、`maximumDurationSeconds`（正整数秒）、`minimumImageCount`、`maximumImageCount`（非负整数，最小值不超过最大值）、`supportedAspectRatios`（至少一项：`16:9`、`9:16`、`1:1`、`4:3`、`3:4`、`21:9`、`auto`）；全能参考另需 `maximumVideoCount`、`maximumAudioCount`（非负整数），图片上限复用 `maximumImageCount`；文生视频、图生视频、首尾帧在开启 `audio-input` 时也可按需配置 `maximumAudioCount`（非负整数，留空视为 `0`）。文生视频图片范围固定为 0，首尾帧固定为 2，图生视频最少 1 张；全能参考至少允许一类素材且使用时至少提供一个素材；音频开关关闭时所有模式的 `maximumAudioCount` 必须为 0 或未填，开启时至少需要一个已启用的标准视频生成模式将 `maximumAudioCount` 设为正整数。有效最短时长取模式最短时长与计费最短时长的较大值，不能超过最长时长；缺失限制不自动补值。视频任务 `parameters.size` 使用比例字符串，自动比例为 `auto`。 |

#### 图像模型默认尺寸表

开启尺寸转换后使用下表，管理员可为每个图像模型修改或恢复默认值，未配置的组合不会自动推算。

| 画幅比例 | 1K | 2K | 4K |
| --- | --- | --- | --- |
| 1:1 | 1024x1024 | 2048x2048 | 2880x2880 |
| 1:2 | 512x1024 | 1024x2048 | 1648x3296 |
| 2:1 | 1024x512 | 2048x1024 | 3296x1648 |
| 9:16 | 720x1280 | 1152x2048 | 2160x3840 |
| 16:9 | 1280x720 | 2048x1152 | 3840x2160 |
| 3:4 | 864x1152 | 1536x2048 | 2448x3264 |
| 4:3 | 1152x864 | 2048x1536 | 3264x2448 |
| 3:2 | 1536x1024 | 2400x1600 | 3456x2304 |
| 2:3 | 1024x1536 | 1600x2400 | 2304x3456 |
| 5:4 | 1120x896 | 2240x1792 | 3200x2560 |
| 4:5 | 896x1120 | 1792x2240 | 2560x3200 |
| 21:9 | 1344x576 | 2016x864 | 3808x1632 |
| 9:21 | 576x1344 | 864x2016 | 1632x3808 |


### `ai_generation_tasks`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `trace_id` | `VARCHAR(32)` | 请求与异步任务共用的链路标识，重启恢复时沿用。 |
| `origin_request_id` | `VARCHAR(128)` | 创建任务的原始请求标识，独立后台任务可为空。 |
| `task_type` | `VARCHAR(20)` | 任务类型：`text`、`image`、`video`、`audio`。 |
| `model_config_id` | `VARCHAR(64)` | 创建任务使用的全站模型配置业务 ID，用于任务恢复时进入正确的模型队列。 |
| `provider_request_sent` | `BOOLEAN` | 图片、视频或音频生成请求是否已经发往供应商。发出后用户取消不退积分，默认 `false`。企业版 V86 / 社区版 V87。 |
| `provider_task_id` | `VARCHAR(255)` | 供应商返回的异步任务 ID，用于后端重启后恢复轮询上游结果，默认空字符串。企业版 V112 / 社区版 V113。 |
| `error_message_key` | `VARCHAR(180)` | 与语言无关的系统消息键，空值表示无系统提示。 |
| `error_message_arguments` | `JSONB` | 消息插值参数数组；原始诊断保留在 `error_message` 中。 |

### `video_composition_tasks`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `VARCHAR(64)` | 视频合成任务 ID，主键。 |
| `user_id` | `BIGINT` | 任务所属用户 ID，外键关联 `users.id`。 |
| `status` | `VARCHAR(20)` | 任务状态：`pending`、`running`、`succeeded`、`failed`、`canceled`。 |
| `progress` | `INTEGER` | 当前进度，取值范围为 `0` 至 `100`。 |
| `source_storage_keys` | `JSONB` | 按最终合成顺序固化的源视频媒体存储键数组。 |
| `task_type` | `VARCHAR(32)` | `canvasComposition` 画布拼接或 `storyboardExport` 分镜导出。 |
| `project_id` | `VARCHAR(64)` | 分镜导出所属漫剧项目 ID，画布任务为空。 |
| `input_snapshot` | `JSONB` | 分镜导出时冻结的镜头、文字和声音时间轴。 |
| `result_data` | `JSONB` | 成片的存储键、URL、MIME、尺寸、字节数和时长。 |
| `error_message` | `TEXT` | 下载、探测、转码或上传失败时的中文原始诊断。 |
| `error_message_key` | `VARCHAR(180)` | 与语言无关的系统消息键，空值表示无系统提示。 |
| `error_message_arguments` | `JSONB` | 消息插值参数数组；原始诊断保留在 `error_message` 中。 |
| `started_at` | `TIMESTAMPTZ` | 实际开始处理时间。 |
| `completed_at` | `TIMESTAMPTZ` | 成功、失败或取消的完成时间。 |
| `created_at` | `TIMESTAMPTZ` | 任务创建时间。 |
| `updated_at` | `TIMESTAMPTZ` | 状态或进度最后更新时间。 |

### `creation_agent_request`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `VARCHAR(64)` | 主 Agent 请求 ID，主键。 |
| `user_id` | `BIGINT` | 请求所属用户 ID，关联 `users.id`。 |
| `session_id` | `VARCHAR(64)` | 关联 Agent 会话 ID，关联 `agent_session.id`。 |
| `entry_source` | `VARCHAR(20)` | 入口来源：`imagePage`、`videoPage`、`canvas`、`drama`。`drama` 是智能短剧工作台，与图片视频画布分开排队。 |
| `request_data` | `JSONB` | 完整 `AgentChatRequest` 请求快照。 |
| `status` | `VARCHAR(20)` | `queued`、`running`、`success`、`failed`、`canceled`、`interrupted`。 |
| `plan_id` | `VARCHAR(64)` | 主 Agent 创建后的创作计划 ID，可为空。 |
| `task_ids` | `JSONB` | 已创建底层 AI 任务 ID 数组，用于精确取消和重启中断。 |
| `error_message` | `TEXT` | 失败、取消或中断的中文诊断。 |
| `error_message_key` | `VARCHAR(180)` | 与语言无关的系统消息键，空值表示无系统提示。 |
| `error_message_arguments` | `JSONB` | 消息插值参数数组；原始诊断保留在 `error_message` 中。 |
| `started_at` | `TIMESTAMPTZ` | 调度器领取后的开始时间。 |
| `completed_at` | `TIMESTAMPTZ` | 进入终态的完成时间。 |
| `created_at` | `TIMESTAMPTZ` | 请求创建时间。 |
| `updated_at` | `TIMESTAMPTZ` | 记录最后更新时间。 |

### `generation_styles`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `cover_url` | `TEXT` | 完整风格封面的对象存储地址，点击查看时按需签发临时访问地址。 |
| `cover_thumbnail` | `BYTEA` | 单独保存后台生成的 WebP 缩略图，最大 256 KiB。 |
| `thumbnail_version` | `VARCHAR(64)` | 缩略图内容的 SHA-256 摘要，用于浏览器缓存。 |
| `category` | `VARCHAR(100)` | 运营维护的风格分类；旧记录默认空字符串，用户侧不生成分类筛选标签。 |

```sql
ALTER TABLE platform_ai_model_configs
    ADD COLUMN request_concurrency INTEGER NOT NULL DEFAULT 1,
    ADD CONSTRAINT ck_platform_ai_model_configs_request_concurrency CHECK (request_concurrency >= 1);

COMMENT ON COLUMN platform_ai_model_configs.request_concurrency IS '模型同时执行请求数量，最小值为1';

ALTER TABLE ai_generation_tasks
    ADD COLUMN model_config_id VARCHAR(64);

COMMENT ON COLUMN ai_generation_tasks.model_config_id IS '创建任务时使用的全站模型配置业务ID，用于模型队列恢复';

CREATE INDEX idx_ai_generation_tasks_model_config_active
    ON ai_generation_tasks(model_config_id)
    WHERE status IN ('pending', 'running');
```

```sql
CREATE TABLE video_composition_tasks (
    id VARCHAR(64) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
    source_storage_keys JSONB NOT NULL,
    result_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_message TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE video_composition_tasks IS '画布视频合成异步任务表';
COMMENT ON COLUMN video_composition_tasks.id IS '视频合成任务ID';
COMMENT ON COLUMN video_composition_tasks.user_id IS '任务所属用户ID';
COMMENT ON COLUMN video_composition_tasks.status IS '任务状态：pending等待，running执行中，succeeded成功，failed失败，canceled已取消';
COMMENT ON COLUMN video_composition_tasks.progress IS '任务进度，范围0-100';
COMMENT ON COLUMN video_composition_tasks.source_storage_keys IS '按合成顺序保存的源视频媒体存储键数组';
COMMENT ON COLUMN video_composition_tasks.result_data IS '合成结果媒体JSON数据';
COMMENT ON COLUMN video_composition_tasks.error_message IS '失败或取消原因';
COMMENT ON COLUMN video_composition_tasks.started_at IS '任务开始执行时间';
COMMENT ON COLUMN video_composition_tasks.completed_at IS '任务完成时间';
COMMENT ON COLUMN video_composition_tasks.created_at IS '任务创建时间';
COMMENT ON COLUMN video_composition_tasks.updated_at IS '任务更新时间';

CREATE INDEX idx_video_composition_tasks_user_updated
    ON video_composition_tasks(user_id, updated_at DESC);

CREATE INDEX idx_video_composition_tasks_recovery
    ON video_composition_tasks(status, created_at, id)
    WHERE status IN ('pending', 'running');
```

V37 为该表增加 `task_type`、`project_id`、`input_snapshot`，并建立 `(user_id, project_id, created_at DESC, id DESC)` 的分镜导出任务索引；旧迁移不修改。

```sql
ALTER TABLE generation_styles
    ADD COLUMN cover_url TEXT NOT NULL DEFAULT '',
    ADD COLUMN category VARCHAR(100) NOT NULL DEFAULT '';

COMMENT ON COLUMN generation_styles.cover_url IS '风格封面公开访问地址';
COMMENT ON COLUMN generation_styles.category IS '风格分类';
```

### `skills`

内置技能没有封面时按工作流标识或设定图名称写入站内 `/skill-covers/*.webp` 路径。保留用户技能及已有封面。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `BIGINT` | 技能 ID，主键自增。 |
| `name` | `VARCHAR(100)` | 技能名称。 |
| `description` | `TEXT` | 技能简介，展示在用户侧选择面板。 |
| `target_type` | `VARCHAR(20)` | 适用范围：`image` 图片生成、`video` 视频生成、`canvas` 画布助手、`general` 全场景通用、`canvasSettingGraph` 画布设定图。 |
| `skill_mode` | `VARCHAR(32)` | 技能模式：`workflow` 主流程技能（单选互斥）、`rule` 补充规则或规范（可多选叠加）。 |
| `workflow_id` | `VARCHAR(64)` | 技能工作流标识，关联内置编排工作流时填写（未删除技能间唯一），自定义技能可留空。 |
| `system_prompt` | `TEXT` | 技能流程系统提示词，驱动主 Agent 引导式多轮对话。 |
| `aspect_ratio` | `VARCHAR(16)` | 技能默认生成比例，例如 `16:9`、`9:16`；图片和视频生成时优先使用。 |
| `cover_url` | `TEXT` | 技能封面公开访问地址。 |
| `status` | `INTEGER` | 状态：`1` 启用，`0` 停用。 |
| `sort_order` | `INTEGER` | 排序值，越小越靠前。 |
| `category` | `VARCHAR(32)` | 市场分类：`image` 图片、`video` 视频、`ecommerce` 电商、`portrait` 人像、`viralReplica` 爆款复刻。私有自定义技能和画布设定图可为空，不进市场。 |
| `subtitle` | `VARCHAR(200)` | 一句话介绍。 |
| `audience` | `TEXT` | 适合人群。 |
| `usage_steps` | `TEXT` | 使用步骤 JSON，最多三步，每步包含 `title` 与 `detail`。 |
| `owner_user_id` | `BIGINT` | 作者用户 ID。空表示官方技能。 |
| `review_status` | `VARCHAR(20)` | 审核状态：`private` 未发布、`pending` 审核中、`published` 已发布、`rejected` 已驳回。 |
| `reject_reason` | `TEXT` | 审核驳回原因。 |
| `created_at` | `TIMESTAMPTZ` | 创建时间。 |
| `updated_at` | `TIMESTAMPTZ` | 更新时间。 |
| `deleted_at` | `TIMESTAMPTZ` | 软删除时间。 |

```sql
CREATE TABLE skills (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    target_type VARCHAR(20) NOT NULL,
    skill_mode VARCHAR(32) NOT NULL DEFAULT 'workflow',
    workflow_id VARCHAR(64),
    system_prompt TEXT NOT NULL,
    aspect_ratio VARCHAR(16) NOT NULL DEFAULT '16:9',
    cover_url TEXT NOT NULL DEFAULT '',
    status INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 1000,
    category VARCHAR(32),
    subtitle VARCHAR(200) NOT NULL DEFAULT '',
    audience TEXT NOT NULL DEFAULT '',
    usage_steps TEXT NOT NULL DEFAULT '[]',
    owner_user_id BIGINT REFERENCES users(id),
    review_status VARCHAR(20) NOT NULL DEFAULT 'published',
    reject_reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMPTZ,
    CONSTRAINT ck_skills_target_type CHECK (target_type IN ('image', 'video', 'canvas', 'general', 'canvasSettingGraph')),
    CONSTRAINT ck_skills_skill_mode CHECK (skill_mode IN ('workflow', 'rule')),
    CONSTRAINT ck_skills_status CHECK (status IN (0, 1)),
    CONSTRAINT ck_skills_aspect_ratio CHECK (aspect_ratio ~ '^[0-9]+:[0-9]+$'),
    CONSTRAINT ck_skills_category CHECK (category IS NULL OR category IN ('image', 'video', 'ecommerce', 'portrait', 'viralReplica')),
    CONSTRAINT ck_skills_review_status CHECK (review_status IN ('private', 'pending', 'published', 'rejected'))
);

COMMENT ON TABLE skills IS '图片、视频和画布设定图生成技能表';
COMMENT ON COLUMN skills.id IS '技能ID';
COMMENT ON COLUMN skills.name IS '技能名称';
COMMENT ON COLUMN skills.description IS '技能简介，展示在用户侧选择面板';
COMMENT ON COLUMN skills.target_type IS '适用生成类型：image图片，video视频，canvasSettingGraph画布设定图';
COMMENT ON COLUMN skills.system_prompt IS '技能流程系统提示词，驱动主Agent引导式多轮对话';
COMMENT ON COLUMN skills.aspect_ratio IS '技能默认生成比例，例如16:9、9:16；图片和视频生成时优先使用';
COMMENT ON COLUMN skills.cover_url IS '技能封面公开访问地址';
COMMENT ON COLUMN skills.status IS '状态：1启用，0停用';
COMMENT ON COLUMN skills.sort_order IS '排序值，越小越靠前';
COMMENT ON COLUMN skills.category IS '市场分类：image图片，video视频，ecommerce电商，portrait人像，viralReplica爆款复刻；画布设定图为空';
COMMENT ON COLUMN skills.subtitle IS '一句话介绍';
COMMENT ON COLUMN skills.audience IS '适合人群';
COMMENT ON COLUMN skills.usage_steps IS '使用步骤JSON，最多三步，每步包含title和detail';
COMMENT ON COLUMN skills.owner_user_id IS '作者用户ID，空表示官方技能';
COMMENT ON COLUMN skills.review_status IS '审核状态：private未发布，pending审核中，published已发布，rejected已驳回';
COMMENT ON COLUMN skills.reject_reason IS '审核驳回原因';
COMMENT ON COLUMN skills.created_at IS '创建时间';
COMMENT ON COLUMN skills.updated_at IS '更新时间';
COMMENT ON COLUMN skills.deleted_at IS '软删除时间';

CREATE INDEX idx_skills_type_status_sort
    ON skills(target_type, status, sort_order, id)
    WHERE deleted_at IS NULL;
CREATE INDEX idx_skills_deleted_at
    ON skills(deleted_at);
CREATE INDEX idx_skills_market
    ON skills(category, sort_order, id)
    WHERE deleted_at IS NULL AND status = 1 AND review_status = 'published' AND category IS NOT NULL;
CREATE INDEX idx_skills_owner
    ON skills(owner_user_id, updated_at DESC, id)
    WHERE deleted_at IS NULL AND owner_user_id IS NOT NULL;
```

企业版 `V92__Add_Skill_Market.sql`、社区版 `V93__Add_Skill_Market.sql` 增加市场分类、介绍、适合人群、使用步骤、作者和审核状态。已有技能视为官方已发布；名称为「电商商品图片制作」的图片技能补充分类 `ecommerce`。画布设定图 `category` 为空，不出现在市场。用户新建技能默认 `private`，提交后进入 `pending`，管理员通过后才为 `published`。作者修改已发布技能会退回 `pending`。

企业版 `V131__Add_Builtin_Market_Skills.sql`、社区版 `V132__Add_Builtin_Market_Skills.sql` 写入 8 条官方市场技能，`owner_user_id` 为空、`review_status` 为 `published`。电商分类为白底商品主图（`ecommerce-white-bg`）、商品场景图（`ecommerce-scene`）、卖点详情切片（`ecommerce-selling-points`）；图片分类为海报与封面（`poster-cover`）；人像分类为形象照（`portrait-headshot`）、换装定妆（`portrait-outfit`）；视频分类为静图动起来（`still-to-video`）；爆款复刻分类为复刻封面构图（`viral-cover-replica`）。这些 `workflow_id` 都未注册为视频工作流，仍由主 Agent 按技能提示词多轮引导，每轮只创建 1 个生成任务。卖点详情切片按卖点逐张确认，用户回复「下一个」后再生成剩余卖点。

### `skill_favorites`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `user_id` | `BIGINT` | 收藏用户 ID，与 `skill_id` 组成主键。 |
| `skill_id` | `BIGINT` | 技能 ID。 |
| `created_at` | `TIMESTAMPTZ` | 收藏时间。 |

只允许收藏已发布且启用的市场技能。取消收藏直接删除该行。

迁移 `V24__Add_Canvas_Setting_Graph_Skills.sql` 会初始化四条启用的 `canvasSettingGraph` 技能：**角色脸部三视图、角色设定图、角色三视图、场景设定图**。迁移 `V25__Add_Skill_Aspect_Ratio.sql` 为技能增加 `aspect_ratio`，默认值为 `16:9`；节点或图片/视频页面选择技能后，优先使用该比例。迁移 `V26__Update_Character_Three_View_Skill.sql` 同步更新四条画布设定图技能的提示词：**角色三视图**按正面、左侧面、背面生成全身正交三视图，**场景设定图、角色设定图、角色脸部三视图**分别强化场景、角色设计板和脸部三视图要求，并统一保留用户原始描述、上游引用、尺寸询问与现有节点生成约束。每条技能的 `system_prompt` 保存中文多步骤流程、缺项询问规则、提示词组装要求及最终必须调用 `canvas_run_generation` 的约束，节点创建时会将其快照持久化。

### 视频技能工作流

```sql
ALTER TABLE agent_plan ADD COLUMN workflow_type VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE agent_plan_task ADD COLUMN task_role VARCHAR(100) NOT NULL DEFAULT '';

CREATE TABLE video_workflow_context (
    id VARCHAR(64) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    session_id VARCHAR(64) NOT NULL REFERENCES agent_session(id) ON DELETE CASCADE,
    workflow_type VARCHAR(100) NOT NULL,
    skill_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    original_request TEXT NOT NULL,
    clarification_question TEXT NOT NULL DEFAULT '',
    answers JSONB NOT NULL DEFAULT '[]'::jsonb,
    drafted_prompts JSONB NOT NULL DEFAULT '{}'::jsonb,
    creation_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(30) NOT NULL,
    context_version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_video_workflow_context_status CHECK (status IN ('clarifying', 'pending_confirm', 'planned', 'completed', 'failed', 'canceled'))
);
```

`agent_plan.workflow_type` 为空时表示普通计划；`agent_plan_task.task_role` 由工作流定义解释。`video_workflow_context` 保存技能快照、原始需求、澄清问答与页面设置，确保后续回复继续原工作流而不会重新被解释成普通视频请求。状态流转：`clarifying`（多轮对话理解意图）→ `pending_confirm`（助手已起草提示词，等待用户确认）→ `planned`（用户确认，开始执行）→ 终态 `completed`/`failed`/`canceled`。`drafted_prompts` 保存助手起草的首帧、尾帧和视频提示词，用户确认后由工作流定义生成任务。

```sql
CREATE TABLE creation_agent_request (
    id VARCHAR(64) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    session_id VARCHAR(64) NOT NULL REFERENCES agent_session(id) ON DELETE CASCADE,
    entry_source VARCHAR(20) NOT NULL,
    request_data JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'queued',
    plan_id VARCHAR(64) REFERENCES agent_plan(id) ON DELETE SET NULL,
    task_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    error_message TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_creation_agent_request_entry_source CHECK (entry_source IN ('imagePage', 'videoPage', 'canvas', 'drama')),
    CONSTRAINT ck_creation_agent_request_status CHECK (status IN ('queued', 'running', 'success', 'failed', 'canceled', 'interrupted'))
);

COMMENT ON TABLE creation_agent_request IS '统一主Agent请求队列持久化记录表';
COMMENT ON COLUMN creation_agent_request.id IS '主Agent请求ID';
COMMENT ON COLUMN creation_agent_request.user_id IS '请求所属用户ID';
COMMENT ON COLUMN creation_agent_request.session_id IS '关联Agent会话ID';
COMMENT ON COLUMN creation_agent_request.entry_source IS '入口来源：imagePage、videoPage、canvas、drama';
COMMENT ON COLUMN creation_agent_request.request_data IS '完整AgentChatRequest请求快照JSON';
COMMENT ON COLUMN creation_agent_request.status IS '请求状态：queued排队、running运行、success成功、failed失败、canceled取消、interrupted重启中断';
COMMENT ON COLUMN creation_agent_request.plan_id IS '主Agent创建后的创作计划ID';
COMMENT ON COLUMN creation_agent_request.task_ids IS '已创建底层AI任务ID数组';
COMMENT ON COLUMN creation_agent_request.error_message IS '失败、取消或中断原因';
COMMENT ON COLUMN creation_agent_request.started_at IS '请求被领取并开始执行的时间';
COMMENT ON COLUMN creation_agent_request.completed_at IS '请求进入终态的时间';
COMMENT ON COLUMN creation_agent_request.created_at IS '请求创建时间';
COMMENT ON COLUMN creation_agent_request.updated_at IS '请求最后更新时间';

CREATE INDEX idx_creation_agent_request_recovery
    ON creation_agent_request(status, created_at ASC, id ASC)
    WHERE status IN ('queued', 'running');

CREATE INDEX idx_creation_agent_request_user_entry_created
    ON creation_agent_request(user_id, entry_source, created_at ASC, id ASC);

CREATE INDEX idx_creation_agent_request_session_created
    ON creation_agent_request(session_id, created_at DESC);
```

### `api_logs`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `BIGSERIAL` | 主键，自增。 |
| `http_method` | `VARCHAR(10)` | HTTP 方法（GET/POST 等，大写）。 |
| `request_path` | `TEXT` | 请求地址（路径+查询参数已脱敏）。 |
| `client_ip` | `VARCHAR(64)` | 访问者客户端 IP（含 X-Forwarded-For 解析）。 |
| `user_id` | `BIGINT` | 访问用户 ID，未登录为 NULL；用户删除时置空。 |
| `status_code` | `INTEGER` | HTTP 响应状态码。 |
| `success` | `BOOLEAN` | 是否成功（status_code < 400）。 |
| `has_error` | `BOOLEAN` | 是否有错误（status_code >= 400，等价于 NOT success）。 |
| `error_content` | `TEXT` | 失败响应正文（截断，最长 20000 字符）；成功为 NULL。 |
| `request_body` | `TEXT` | 请求体/参数（脱敏并截断，最长 20000 字符；multipart 为摘要）。 |
| `duration_ms` | `INTEGER` | 请求耗时（毫秒）。 |
| `created_at` | `TIMESTAMPTZ` | 创建时间，用于保留期清理与默认倒序。 |

- 由 `ApiAccessLogWebFilter` 在每次 `/api/**` 请求响应完成后异步落库，仅记录元数据；失败响应（>=400）才会缓冲并存储响应正文。
- SSE 长连接与文件上传仅记录元数据，不缓冲响应体。
- 保留期：由 `ApiLogRetentionScheduler` 每日 03:00 清理 30 天前的记录。

```sql
CREATE TABLE api_logs (
    id BIGSERIAL PRIMARY KEY,
    http_method VARCHAR(10) NOT NULL,
    request_path TEXT NOT NULL,
    client_ip VARCHAR(64) NOT NULL,
    user_id BIGINT NULL,
    status_code INTEGER NOT NULL,
    success BOOLEAN NOT NULL,
    has_error BOOLEAN NOT NULL,
    error_content TEXT NULL,
    request_body TEXT NULL,
    duration_ms INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_api_logs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX idx_api_logs_created_at ON api_logs (created_at DESC);
CREATE INDEX idx_api_logs_user_id ON api_logs (user_id);
CREATE INDEX idx_api_logs_status_code ON api_logs (status_code);
```

## 5、接口设计

- 复用既有模型配置接口：`/config/model/listModelConfigs`、`/config/model/createModelConfig`、`/config/model/updateModelConfig`。
- 模型配置响应和创建、更新请求新增 `requestConcurrency` 字段。
- `POST /api/v1/ai/video/composeVideo`：创建视频合成任务，请求体为按顺序排列的 `sourceStorageKeys`。
- `POST /api/v1/ai/video/getCompositionTask`：查询当前用户的视频合成任务状态与成片媒体。
- `POST /api/v1/ai/video/cancelCompositionTask`：取消当前用户尚未结束的视频合成任务。
- `POST /api/v1/ai/agent/chat`：返回本次 `sessionId`、`requestId` 和 `queued` 或 `running` 状态。
- `POST /api/v1/ai/agent/cancelChat`：按 `requestId` 精确取消排队或运行中的统一主 Agent 请求。
- `GET /api/v1/style/listStyles`：返回当前类型的启用风格，包含 `coverUrl`、`category`，不改变风格 ID 和历史快照语义。
- `GET /api/v1/admin/style/listStyles`、`POST /api/v1/admin/style/createStyle`、`POST /api/v1/admin/style/updateStyle`：管理端维护风格封面与分类；创建和更新请求均要求非空 `coverUrl`、`category`。
- `GET /api/v1/skill/listSkills?targetType=image`：返回当前生成类型的启用技能列表（含 `id`、`name`、`description`、`targetType`、`coverUrl`、`aspectRatio`）。
- `GET /api/v1/admin/skill/listSkills`、`POST /api/v1/admin/skill/createSkill`、`POST /api/v1/admin/skill/updateSkill`、`POST /api/v1/admin/skill/updateSkillStatus`、`POST /api/v1/admin/skill/deleteSkills`：管理端维护技能（创建/更新要求非空 `name`、`system_prompt`，支持 `aspectRatio`，`targetType` 支持 `image`、`video`、`canvasSettingGraph`）。

## 6、测试与验收

- 并发数为 `1` 时，同一模型任务顺序执行。
- 并发数为 `3` 时，同一模型最多同时执行三个任务。
- 调高并发数后立即补位，调低时不终止已运行任务。
- 视频合成仅接受当前用户已持久化的视频媒体；重复媒体、少于 2 段、超过 20 段或总时长超过 10 分钟均会失败。
- 服务实例异常后，未完成合成任务会根据 Redis 活动任务租约重新进入 FIFO 队列；同一任务不会被重复领取。
- 管理端创建、更新风格时，封面与分类均会持久化并返回到用户侧风格列表。
- 历史空封面、空分类记录仍可显示并用于历史重生成；普通生成最多选择 1 个风格，历史重生成最多保留 3 个风格快照。
- 同一用户的图片请求按提交顺序串行，视频和画布请求可并行；不同用户的相同入口请求互不阻塞。
- 取消排队请求不会影响运行请求和其他入口分区；取消运行请求会继续取消关联计划及已创建的底层任务。
- 服务重启后 `queued` 请求按创建顺序恢复；没有有效活动租约的 `running` 请求标记为 `interrupted`，不会重复执行或重复写画布。

## 7、部署说明

- 发布时由 Flyway 执行至 `V20__Add_Skills.sql`。
- 服务新增每日 03:00 清理 30 天前 `api_logs` 记录的定时任务（依赖 `@EnableScheduling`）。
- Redis 必须可用；模型队列、视频合成队列和统一主 Agent 队列均使用各自的 Redis 活动租约配置。
- 服务端已全面移除 `ffmpeg` 与 `ffprobe` 依赖，视频合成、裁剪、分镜导出与爆款复刻拆解均在浏览器端（WebCodecs + `mediabunny`）完成；音频上传校验使用纯 Java 实现。

## 8、附录说明

- 文档状态：已实现。

## 9、V33 漫剧生产工作台

`V33__Add_Comic_Drama_Production.sql` 在共享 `script_projects` 之上增加漫剧下游生产模型。`comic_drama_projects.script_project_id` 同时是主键和剧本项目外键，因此剧本始终只有一份；人物、地点、分集、场次与正文块的下游来源标识不建立限制删除的外键，保证剧本替换和版本恢复不会被漫剧数据阻塞。

| 表 | 用途 | 关键索引或约束 |
| --- | --- | --- |
| `comic_drama_projects` | 一对一漫剧项目、用户归属、生产状态和工作区乐观锁 | 用户更新时间索引、`script_project_id` 主键 |
| `comic_drama_project_settings` | 项目类型、时长、横竖屏、比例、视觉风格和目标平台 | 项目一对一主键 |
| `comic_drama_assets` | 人物、场景与道具视觉资产 | 项目+类型、来源实体索引 |
| `comic_drama_asset_versions` | 服装、年龄、时间、天气和剧情状态等多版本 | 资产+创建时间索引、实体修订号 |
| `comic_drama_shot_drafts` | AI自动拆镜头的待确认草稿 | 项目+状态+创建时间索引 |
| `comic_drama_shots` | 关系化正式镜头清单 | 项目排序、来源场次、制作状态索引 |
| `comic_drama_shot_asset_versions` | 镜头实际引用的具体资产版本 | 镜头+资产版本复合主键 |
| `comic_drama_prompt_versions` | AI或人工提示词不可变版本 | 镜头+版本号唯一约束 |
| `comic_drama_media_results` | 图片、视频、音频与合成任务及输入快照 | 目标、任务ID索引；每目标每媒体类型只允许一个采用版本 |
| `comic_drama_change_impacts` | 上游剧本变化产生的待更新影响 | 项目+状态+创建时间索引 |
| `comic_drama_canvas_bindings` | 结构化实体与无限画布节点绑定 | 项目+画布+节点唯一约束 |
| `comic_drama_voice_tracks` | P1对白、旁白、环境音、音效与音乐轨 | 项目+镜头索引、实体修订号 |
| `comic_drama_batch_tasks` | P1批量生产范围、报价、确认和进度统计 | 项目时间、用户状态索引 |

所有项目读写先按 `comic_drama_projects.user_id` 校验当前用户归属。项目级写操作使用 `expectedRevision` 更新 `comic_drama_projects.revision`；资产、资产版本、镜头和声音轨同时保留各自修订号。视频任务创建后只记录底层 `task_id`、输入快照和真实排队状态，不会在底层任务完成前写成 `completed`。

上游剧本保存由独立 `ComicDramaImpactService` 单向标记影响，覆盖故事概览、人物、世界观、分集场次正文和版本恢复。该过程保留全部下游内容，只把镜头、资产、提示词、声音与已完成媒体标记为 `needsUpdate`，用户通过更新中心确认范围后再决定是否重新生成。

### V33 漫剧接口

- 项目与设置：`GET /api/v1/comicDrama/listProjects`、`POST /api/v1/comicDrama/getWorkspace`、`initializeProject`、`updateSettings`、`getReadiness`。
- 项目删除：`POST /api/v1/comicDrama/deleteProjects` 按项目修订号批量删除漫剧生产数据，级联清理资产、镜头、分镜、媒体等下游记录，共享 `script_projects` 剧本项目保留。
- 视觉资产：`listAssets`、`saveAsset`、`listAssetVersions`、`saveAssetVersion`。
- 镜头与提示词：`generateShotDraft`、`confirmShotDraft`、`listShots`、`saveShot`、`reorderShots`、`deleteShot`、`composePrompt`、`savePrompt`。
- 媒体生产：`estimateGeneration`、`createGenerationTask`、`listMedia`、`adoptMedia`。
- 联动与P1：`listImpacts`、`confirmUpdate`、`listVoiceTracks`、`saveVoiceTrack`、`listBatchTasks`、`createBatchTask`。
- 无限画布：`listCanvasBindings`、`bindCanvas`。

## 10、V34 镜头草稿双修订基线

`V34__Add_Shot_Draft_Script_Revision.sql` 为 `comic_drama_shot_drafts` 新增 `base_script_revision`。镜头草稿生成时同时保存漫剧项目修订号 `base_project_revision` 和共享剧本修订号 `base_script_revision`。

确认镜头草稿时必须同时满足：

- 漫剧工作区当前修订号与 `base_project_revision` 一致，避免生产设置、视觉资产或镜头清单变化后继续应用旧草稿。
- 共享剧本当前修订号与 `base_script_revision` 一致，避免故事、分集、场次或正文变化后静默确认旧拆镜结果。

最终状态更新仍在写入正式镜头的同一事务内再次通过数据库子查询校验两条修订线；并发变化会使确认更新行数为零并回滚已追加镜头，不会形成部分写入。

企业版 V183 / 社区版 V184 为 `comic_drama_shot_drafts` 新增 `base_scope_digest`（拆分范围内剧本与视觉设定的 SHA-256 前 32 位内容指纹），用于替代全项目 `base_script_revision` / `base_project_revision` 锁，避免编辑其他分集误杀当前草稿；同时在 `comic_drama_assets` 上建立部分唯一索引 `uq_comic_drama_assets_source_entity`（限定 `source_entity_id IS NOT NULL AND asset_type IN ('character', 'scene')`），防止并发初始化重复预建同一角色/场景资产（道具允许多个道具共用来源实体）。

## 11、V35 分镜多轨时间轴

`V35__Add_Comic_Drama_Timeline_Tracks.sql` 新增 `comic_drama_timeline_texts`，按项目绝对毫秒时间保存文字叠层及归一化画面位置，并建立项目与起点索引。`comic_drama_voice_tracks` 增加音频存储标识、原始时长、排期起点及源音频裁剪范围；未排期的声音条目仍可保留描述和已上传文件。新增 `listTimelineTexts`、`saveTimelineText`、`deleteTimelineText` 接口，工作区聚合响应增加 `timelineTexts`。文字与音频保存沿用项目修订号，文字和声音条目分别使用实体修订号。

同轨文字片段拖动换位使用 `/comicDrama/reorderTimelineTexts` 批量接口，在同一事务中校验最终时间区间、实体修订号并保存受影响片段，项目修订号只推进一次。

## 12、V36 文字轨道分层

`V36__Add_Comic_Drama_Text_Track_Lanes.sql` 为 `comic_drama_projects` 增加 `text_track_count`，范围为 1 至 3、默认 1；为 `comic_drama_timeline_texts` 增加从 0 开始的 `track_number`，并建立项目、轨道及时间组合索引。默认 0 号轨道不可删除。同一轨道的片段时间不得重叠，不同轨道允许重叠。保存文字时可顺序新增轨道；`deleteTextTrack` 删除指定新增轨道及片段，并将后续轨道编号前移。

`V38__Add_Storyboard_Text_Font_Family.sql` 为 `comic_drama_timeline_texts` 增加 `font_family`，使用固定字体目录标识；已有文字片段默认 `notoSansSc`，数据库约束限定七款随产品分发的免费字体。文字保存接口与分镜导出快照均保留该字段。

`V117__Add_Comic_Drama_Agent_And_Pipeline.sql`（社区版 `V118__Add_Comic_Drama_Agent_And_Pipeline.sql`）为 `comic_drama_projects` 新增 `agent_session_id`，复用 `agent_session` 保存漫剧工作台 AI 制片助手的多轮会话；同时新增 `comic_drama_episode_pipelines` 表持久化单集一键出集流水线的执行策略（`review` 关键节点停顿 / `auto` 全自动直出）、当前阶段、配置与实时进度，支持刷新页面或重启后恢复查询。

`V118__Add_Script_Agent_Session.sql`（社区版 `V119__Add_Script_Agent_Session.sql`）为 `script_projects` 新增 `agent_session_id`，复用 `agent_session`（`profile='script'`）持久化剧本创作工作台右侧 AI 剧本助手的多轮编剧对话记录。




## 13、V40 原文导入与人工校对

`V40__Add_Script_Source_Import.sql` 新增导入原文层，与 V32 的正式剧本数据分离保存（见 ADR-006）。脚本创作阶段只写入本节四张表，不生成人物、Story Bible、分集或正式剧本场次。

| 表 | 作用 | 关键索引或约束 |
| --- | --- | --- |
| `script_source_documents` | 不可变原文件元信息与仅规范换行后的完整正文 | `project_id` 唯一；`(user_id, client_request_id)` 唯一用于上传幂等；单文件与单项目一条原文 |
| `script_source_sections` | 章节与场景结构投影，偏移基于规范化正文 | 自关联 `parent_id` 级联；`(document_id, parent_id, sort_order)` 与 `(document_id, start_offset, end_offset)` 索引 |
| `script_source_chunks` | 供后续分析使用的有序文本片段 | `(section_id, chunk_index)` 唯一保证重复解析幂等；`(document_id, start_offset)` 索引 |
| `script_source_import_tasks` | 解析任务状态、阶段、进度、失败原因与检查点 | `document_id` 唯一；`(status, updated_at)` 用于重启恢复扫描 |

约定：

- 数据库只保存对象存储配置标识 `storage_config_id` 与私有对象键 `object_key`，接口不返回原文件公开地址；原文件保持不可变，校对只修改结构投影。
- 所有位置使用规范化文本的 UTF-16 偏移，起点包含、终点不包含。片段按段落边界切分，`character_count` 为 UTF-16 字符数，不代表模型令牌数。
- 结构段标识由 `原文标识 + 解析下标` 推导，重复投递会命中主键冲突而不重复写入；`processed_sections` 记录已落库的顶层结构段数，服务重启后从检查点续跑。
- 上游规则未识别到标题时保存为单个 `needs_review` 结构段并写入 `warning`，由用户人工校对标题与边界。
- 校对操作（改名、拆分、合并）以 `expectedRevision` 更新 `script_source_documents.revision`，冲突返回 `DATA_CONFLICT`；拆分与合并会重建受影响结构段的片段。

### V40 原文接口

- 导入与进度：`POST /api/v1/script/source/uploadSource`、`getImportStatus`、`retryImport`。
- 读取：`getSourceTree`、`getSourceSection`。
- 校对：`renameSection`、`splitSection`、`mergeSections`。

每个接口都按当前用户校验项目归属；`uploadSource` 使用 `client_request_id` 防止重复创建剧本项目，并在写入对象存储前确认默认桶拒绝匿名读取。

### 剧本免改编直导（migration V166 / migration-community V167）

在 `script_source_documents` 上补充直导模式与预览状态字段，并新增 1:1 预览草稿表 `script_direct_import_drafts`：

| 表/字段 | 作用 | 关键索引或约束 |
| --- | --- | --- |
| `script_source_documents.import_mode` | 导入模式：`adapt` 原文校对/改编、`direct` 剧本免改编直导 | `CHECK (import_mode IN ('adapt', 'direct'))`，默认 `'adapt'` |
| `script_source_documents.direct_import_status` | 免改编直导状态：`none` 未启用、`ready` 待核对、`confirmed` 已写入正式剧本 | `CHECK (direct_import_status IN ('none', 'ready', 'confirmed'))`，默认 `'none'` |
| `script_source_documents.direct_import_revision` | 直导预览修订号，用于保存校对、重解析与 AI 识别乐观锁 | 默认 `0` |
| `script_source_documents.direct_import_confirmed_at` | 直导结果最近一次确认写入正式剧本的时间 | 可空 |
| `script_direct_import_drafts` | 暂存直导结构化预览 JSON（头部信息、人物、地点、分集、场次、正文块、覆盖率统计） | `document_id` 主键级联；`project_id` 唯一级联 |

约定：

- 免改编直导跳过故事知识库与全书改编，先经确定性规则解析落入 `script_direct_import_drafts`；AI 行级标注仅返回批内行号范围与结构标签，服务端从 `normalized_text` 逐字切片回填正文。
- 确认写入正式剧本时在一个事务内自动留检查点版本（若项目已有正式内容），替换人物/地点/分集/场次/正文块（`origin='original'`）并在已进入漫剧制作时标记下游变更影响。
- 直导接口：`POST /api/v1/script/directImport/{getPreview,reparse,savePreview,quoteAiRecognize,aiRecognize,quoteAiEnrich,aiEnrich,confirm}`。


## 故事知识库（Story Bible）

`V41__Add_Story_Bible.sql` 新增故事知识库与分析任务（见 ADR-007、ADR-008），同时补充原文层字段：

`V43__Remove_Story_Bible_Analysis_Mode.sql` 移除分析模式列，新写入的工作单元仅允许分批分析及故事线归纳。类型约束使用 `NOT VALID`，保留已有精细分析检查点，不扫描或删除历史记录（见 ADR-010）。

`V44__Add_Story_Bible_Initial_Batch_Count.sql` 保存报价时规划的初始批数，取消结算以此为分母；旧任务按已规划的初始批次回填。尚未规划批次的旧任务在取消时全额退款。

| 变更 | 作用 |
| --- | --- |
| `script_source_documents.confirmed_revision` | 用户确认过的结构修订号；与 `revision` 相等时才允许报价和启动分析，拆分、合并、改名后需重新确认 |
| `script_source_import_tasks.lease_until` | 导入任务执行租约；执行中定期续租，过期后由恢复扫描重新抢占，不再在启动时无条件重置执行中任务 |

| 表 | 作用 | 关键索引或约束 |
| --- | --- | --- |
| `story_bible_pricing` | 每个文本模型的字数档位、积分价格和分析容量配置 | `quick_configuration` 为管理员验证的输入字符、上下文、输出和补分析次数，空值禁用该模型的分析；`revision` 用于报价校验 |
| `story_bible_analysis_jobs` | 分析任务、范围、计费快照与进度 | `quick_configuration` 为启动时分批分析配置快照；`initial_batch_count` 固定退款分母；`supplement_calls` 限制补分析；`partial` 表示预算耗尽后有缺口；同项目仅允许一个活跃任务 |
| `story_bible_analysis_units` | 分析批次与故事线归纳的工作单元及检查点 | `batch` 批次逐批事务提交条目和结果；`book` 用于故事线归纳；`result.gap` 标记未覆盖章节片段；取消结算仅把初始批次下所有叶子结果成功的批次计为已完成；`(job_id, unit_type, unit_key)` 唯一 |
| `story_bible_items` | 人物、地点、关系、事件、故事线条目 | `(project_id, item_type, status, narrative_offset)` 列表索引；`(project_id, item_type, match_key)` 重分析匹配；`suggest_for_item_id` 自关联级联 |
| `story_bible_aliases` | 人物与地点别名 | `(item_id, normalized_alias)` 唯一 |
| `story_bible_links` | 关系双方、事件参与者与地点、故事线包含事件 | `(item_id, related_item_id, role)` 唯一；两端均级联删除 |
| `story_bible_evidences` | 条目的原文证据 | 偏移为规范化正文 UTF-16 起点含、终点不含；`(item_id, start_offset)`、`(document_id, start_offset)` 索引 |

分批分析按管理员配置的单次正文最大字符数装批，最多 50 万字符；章节片段仅用于原文引文定位与覆盖校验，不限制单批章节数量。`estimatedBatches` 表示初始批数，截断或结果不完整时可能增加补分析调用。

约定：

- 证据不引用片段或结构段标识；写入前校验证据文字与原文范围完全一致，且不切开代理对。
- 计费字数为所选范围内非空白 Unicode 码点数；任务创建与积分预扣在同一事务中完成，积分流水操作标识为任务标识。
- 任务状态：`queued`、`running`、`retryable`、`completed`、`partial`、`failed`、`canceled`。可重试任务续跑不再扣费；主动取消保留已完成内容，仅按成功完成的初始批次分摊扣费，未成功批次退款向下取整；拆分批次全部叶子成功才算原批次成功，补分析不额外分摊；最终失败全额退款。任务状态接口以 `credits` 返回预扣积分、`refundedCredits` 返回已退积分。
- `origin` 区分 AI 与人工条目；人工编辑、确认、合并、拆分后 `locked=TRUE`。重分析只更新未锁定 AI 条目；命中锁定条目时写入待审建议；`rejected` 条目保留以抑制重复生成。
- 叙事顺序：事件等条目按 `narrative_offset`（首条证据起点）排序；时间不明的事件保持 `uncertain`。`V114__Drop_Story_Bible_Story_Order.sql`（社区版 `V115`）移除了未参与改编流程的 `story_order` 字段。

### V41 接口

- 原文：`POST /api/v1/script/source/confirmStructure`。
- 用户：`POST /api/v1/script/storyBible/quoteAnalysis`、`startAnalysis`、`getAnalysisStatus`、`retryAnalysis`、`cancelAnalysis`、`listItems`、`getItem`、`saveItem`、`confirmItem`、`confirmItems`、`confirmAllItems`、`rejectItem`、`mergeEntities`、`splitEntity`。
- 管理员：`GET /api/v1/admin/storyBible/getPricing`、`POST /api/v1/admin/storyBible/savePricing`。

每个用户接口都按当前用户校验项目归属。
`confirmItems` 接收 `projectId` 和至多 200 个 `{ itemId, expectedRevision }`，在同一事务中校验全部条目后确认；待审建议的别名与证据并入目标条目，任一条目状态、修订号或目标不符则整批回滚。
`confirmAllItems` 接收 `projectId` 和 `itemType`，确认该类型下全部待确认条目，不受分页与筛选影响；修订号由服务端读取，确认逻辑与批量确认一致，没有待确认内容时返回空结果。

## 画布音频与模型输入能力

本次复用现有字段，不新增表、字段或 Flyway 迁移。

| 存储位置 | 约定 |
| --- | --- |
| `platform_ai_model_configs.capabilities` | JSON 数组可包含 `audio-input`，表示音频输入能力；默认未开启，管理员可为任意视频模型配置，只需至少包含一个标准视频生成模式（`text-to-video`、`image-to-video`、`first-last-frame-to-video`、`reference-to-video`），不再强绑定 `reference-to-video`。 |
| 视频分档计费配置 | `audio-input` 不是生成模式，不作为价格映射的键；继续按所选视频生成模式的价格计算积分。 |
| 媒体记录 | 音频 `kind` 为 `audio`、存储标识前缀为 `audio:`；保存 MIME 类型、实际字节数、上传时解析的毫秒时长及对象存储信息。 |
| 画布文档 JSON | `audio` 节点保存媒体信息与 128 段波形采样，不保存播放进度；视频节点的 `audioReferences` 保存音频引用。 |
| AI 任务请求 JSON | `audioReferences` 保存有序音频引用，贯通任务快照、恢复和重试。 |

参考音频在扣费前校验归属及存储元数据：MP3/WAV，单文件不超过 15 MB，最多 3 段，每段 2～15 秒，合计不超过 15 秒。普通画布播放只受文件大小约束。
## 小说改编来源与任务表（V45、V46、V47、V48、V49、V51）

| 表名 | 用途 | 核心字段与索引 |
| --- | --- | --- |
| `novel_adaptation_jobs` | 一键改编流水线与逐集正文批量的任务、计费快照与人工停点状态（`phase` 阶段：`materials` 素材与策略、`planning` 统一规划、`bodies` 逐集正文，另有升级前遗留的 `skeleton`、`episodes`、`drafts`；`stage` 单元阶段：概览、人物与关系、世界观与地点、大纲、分集规划、单集剧本，以及 `material`、`summary`、`strategy`、`locations`、`relations`、`assignment`、`episodePlan`、`draft`（草稿）、`body`（正文），`done` 表示结束；状态：排队、运行、等待确认、完成、失败、取消） | `id` 主键；`(user_id, client_request_id)` 唯一约束；项目活跃任务唯一索引 `uq_novel_adaptation_job_active`；`(status, updated_at)` 恢复扫描索引；`retry_count` 为非负整数、默认0，记录失败续跑次数并隔离计费流水 |
| `novel_adaptation_drafts` | 保存改编草稿的阶段（故事概览、人物与关系、世界观与地点、故事大纲、分集规划、单集剧本）、用户设置和已确认事实快照；`job_id` 指向产出它的一键改编任务，同步单阶段生成为空 | `draft_id` 主键；`(project_id, created_at)`、`(job_id, stage)` 索引 |
| `novel_adaptation_sources` | 保存已应用正式产物与故事事实的引用及生成时修订号 | `(draft_id, target_type, target_id, fact_id)` 唯一约束；项目事实和项目目标索引 |
| `novel_adaptation_workflows` | 全书改编的不可变输入：全部已确认事实与关联快照、人物及地点事实到正式条目的固定映射、统一策略、人工确认后固定的分集标识与集号、启动时确认的单次调用单价 | `job_id` 主键并外键指向任务；`strategy` 可为空、`episode_slots` 默认空数组，分别表示尚未归纳或尚未确认集数；`episode_ids` 默认空数组，非空表示逐集正文批量任务且元素顺序即生成顺序 |
| `novel_adaptation_units` | 全书改编与逐集正文批量的持久化生成单元：单元身份、输入边界、已校验输出、对应草稿与预扣标识；成功输出是恢复与结算的唯一依据；正文批量单元固定为 `episode:<分集标识>`，`input_snapshot` 为 `{episodeId}`、`output_snapshot` 为 `{draftId}`，`completed_at` 表示已写回正式剧本 | `(job_id, unit_key)` 主键；`job_id` 外键指向工作流快照；`(job_id, phase, sequence)` 进度索引、`(job_id, charge_id)` 计费索引 |

V48 新增 `retry_count` 字段及约束，表字段注释见 `V48__Add_Novel_Adaptation_Retry_Count.sql`。失败任务通过 `quoteRetryPipeline` 报价、`retryPipeline` 用户确认后续跑；草稿的阶段、目标分集及事实标识集合为成功批次检查点，只生成缺失批次。续跑按原单价预扣已退款的剩余内容，使用每次独立的计费标识；一键任务的生成调用不再重复按单次扣费。`listActivePipeline` 优先返回进行中任务，否则返回最近任务，刷新页面后保留失败续跑入口。

V49 新增全书改编工作流与生成单元，并把任务阶段扩展为 `materials`（素材与策略）与 `planning`（统一规划），表字段注释见 `V49__Add_Whole_Book_Adaptation.sql`。素材阶段按容量决定是否分层归并：素材摘要装得下就一次归纳全书策略，不再按固定根数归并，因为根汇总数量决定模型可划分的故事阶段上限。策略完成后任务停在集数确认停点，确认时按最大余数法分配各故事阶段配额并固定全部分集身份。预扣标识按阶段区分（`{jobId}:stage:{phase}`），避免三段计费共用同一标识被幂等判重而跳过扣费；结算与退款只依据 `output_snapshot` 已写入的单元。任务是否存在工作流快照决定队列分发到全书改编执行器还是升级前的遗留执行器；`wholeBookAdaptation/active` 优先返回进行中任务，否则返回最近任务。

四张表的表和字段注释见 `V45__Add_Novel_Adaptation.sql`、`V46__Expand_Novel_Adaptation_Stages.sql` 与 `V47__Add_Novel_Adaptation_Jobs.sql`。正式剧本仍由 `script_*` 表维护；事实修订差异由来源表与 `story_bible_items` 联查，不覆盖既有媒体结果。来源关联表示本次生成选用了哪些事实作为上下文，不代表逐句原文证据。一键改编在启动时按估算调用次数预扣积分，取消或失败时按已结算调用数退还；同一项目同时只允许一个未结束任务。

V51 新增逐集正文批量生成，复用全书改编的任务、工作流快照与生成单元，把已固定的分集排队写成场次与正文，表字段注释见 `V51__Add_Episode_Body_Batch.sql`。任务阶段扩展为 `bodies`（逐集正文），单元阶段扩展为 `draft`（草稿）与 `body`（正文）；队列按 `novel_adaptation_workflows.episode_ids` 是否非空把任务分发给正文批量执行器，而不是新增任务类型列。

| 约定 | 说明 |
| --- | --- |
| 目标分集 | `episode_ids` 保存本次批量的目标分集，由服务端按项目集号排列，顺序即生成顺序；空数组表示不是正文批量任务 |
| 生成单元 | `unit_key='episode:<分集标识>'`、`phase='bodies'`、`stage='body'`，`sequence` 即生成顺序；`input_snapshot` 为 `{episodeId}`，`output_snapshot` 为 `{draftId}` |
| 完成判定 | `output_snapshot` 非空表示已生成草稿，`completed_at` 非空表示草稿已写回正式剧本。只出草稿模式生成即完成，立即写入模式必须写回才算完成 |
| 续跑 | 只重做未完成分集（只出草稿看 `output_snapshot`，立即写入模式还要看 `completed_at`），已完成单元保持原样，预扣标识沿用原值，不重复扣费 |
| 计费 | 预扣标识为 `{jobId}:stage:bodies`，按分集预扣（单集单价取所选文本模型的单次调用积分）；失败或取消按未完成分集退回，已完成产出保留 |
| 版本 | 整批启动前只保存一个检查点版本「批量生成分集正文前」，批量写入不逐集保存版本 |

### V51 逐集正文批量接口

接口均在 `/api/v1/script/episodeBodies` 下，统一返回 `{ code, data, msg }`（成功为 `code=0`、`msg=success`），并按当前用户校验项目归属。

| 接口 | 请求字段（校验约束） | 成功 `data` |
| --- | --- | --- |
| `POST /quote` | `projectId` 非空；`expectedRevision` ≥ 0；`model` 非空；`mode` 非空且为 `draft` 或 `apply`；`episodeIds` 必填、最多 1000 个、元素非空 | `Quote`：`revision`、`episodes`、`calls`、`credits`、`fingerprint`、`episodeIds` |
| `POST /start` | 同 `quote`，另加 `clientRequestId` 非空且不超过 64 字符、`expectedCredits` ≥ 0、`expectedFingerprint` 非空 | `Job` |
| `POST /status` | `projectId`、`jobId` 非空 | `Job` |
| `POST /latest` | `projectId` 非空 | `Job`；项目还没有正文批量任务时返回空响应体 |
| `POST /retry` | `projectId`、`jobId` 非空 | `Job` |
| `POST /cancel` | `projectId`、`jobId` 非空 | `Job` |

`Job` 结构：`jobId`、`phase`、`status`、`totalEpisodes`、`processedEpisodes`、`credits`（整批预扣积分）、`refundedCredits`（失败或取消时按未完成分集计出的退款，其他状态为 0）、`errorMessage`、`revision`（本批生成基线修订号）、`retryCount`、`failedEpisodeIds`（失败或取消时的未完成分集，其他状态为空数组）。任务状态取值为 `queued`、`running`、`completed`、`failed`、`canceled`。

`mode` 语义：

| `mode` | 语义 |
| --- | --- |
| `draft` | 每集只生成待审草稿，在剧本工作台审阅后再由用户应用；生成出草稿即算该集完成 |
| `apply` | 每集生成后立即写回正式剧本；写回成功后才算该集完成，该路径不逐条保存版本 |

约定：

- 目标分集必须是项目内已固定的分集：空数组、重复选择、不属于本项目或项目还没有分集时以 `PARAM_INVALID` 拒绝；服务端按项目集号排列目标，请求顺序不影响生成顺序。
- `status`、`retry`、`cancel` 按当前用户的项目归属查找任务，任务不存在或不属于该项目时返回 `RESOURCE_NOT_FOUND`。
- `model` 为 `渠道标识::模型名称`，格式不合法返回 `PARAM_INVALID`，不是启用的文本模型返回 `BUSINESS_ERROR`。
- `start` 会用当前输入重新规划并比对 `expectedCredits` 与 `expectedFingerprint`，不一致返回 `DATA_CONFLICT` 并要求重新报价；指纹覆盖项目修订号、模型、模式与目标分集。
- 任务按集顺序串行生成，一集失败即停在当前分集并保留已完成分集；`retry` 只接受 `failed` 或 `canceled` 任务，没有未完成分集时返回 `DATA_CONFLICT`。
- `cancel` 只对 `queued`、`running` 生效，其他状态直接返回当前进度；已完成产出保留，只退未完成分集的积分。


## 网站双语任务提示（V55）

`V55__Add_Localized_Task_Messages.sql` 为 `ai_generation_tasks`、`creation_agent_request`、`video_composition_tasks` 同步增加 `error_message_key` 与 `error_message_arguments`。写入终态时原子保存诊断、消息键和JSON参数；查询及事件订阅按当前请求语言格式化。主Agent的运行态、取消、中断和失败路径使用相同约束，不需要按语言增加索引。


## 团队空间与小数钱包（V56、V57）

新增迁移 `V56__Add_Team_Spaces.sql`、`V57__Add_Team_Wallets_And_Storage_Billing.sql`，原数据保留在 `team_id=0` 平台空间，不修改已执行迁移。积分相关整数列精确转换为 `NUMERIC(24,6)`，服务端使用 `BigDecimal`，接口输出十进制字符串，禁止用浮点数累计积分。

| 表 | 用途与主要约束 |
| --- | --- |
| `teams` | 名称、介绍、Logo、唯一 `team_slug`、唯一主管理员、启用状态、必填子账号上限；零号为平台占位 |
| `team_members` | `(team_id,user_id)` 主键；每团队一名主管理员；禁用成员占名额，移除释放；数据库行锁触发器防止并发超额 |
| `team_invitations` | 绑定邮箱、团队、角色及7天有效期；本人接受、撤销、重新邀请；待接受不占名额 |
| `team_resource_grants` | 按模型或对象存储显式授权平台资源；新增模型不自动开放 |
| `team_resource_preferences` | 团队启用及默认项；平台资源参数、价格、密钥不由团队修改 |
| `team_configuration_modes` | 提示词、通知、风格、技能、首页分别选择实时继承或团队独立内容 |
| `team_disabled_periods` | 禁用起止区间，按实际重叠秒数免收存储费用 |
| `team_member_cleanup_jobs` | 可重试移除清理；取消任务并按原钱包退款，物理对象删除确认后清理本空间私有数据 |
| `storage_objects` | 实际对象大小、用户、空间、配置、资源所有者、写入时间、删除请求、确认时间及用户确认强制删除标记 `force_delete`；配置和对象键唯一，重复引用不重复收费 |
| `storage_billing_rates` | 费率版本及生效时间；首次启用不追收历史，后续改价下月生效 |
| `storage_bills` | 用户、发生空间、收费方、自然月唯一；保存用量和费率快照，欠费与实收分开 |

`user_credit_accounts` 主键调整为 `(user_id,team_id)`，零号钱包是用户通用平台余额，团队钱包互不通用。`frozen` 标记成员移除后的余额，清理完成并重新接受邀请后恢复。企业版 V150 / 社区版 V151 移除 `ck_user_credit_accounts_balance` 非负检查约束，允许图片/视频按 Token 计费结算补扣时产生负余额（后续充值自动抵扣）。

`user_credit_transactions` 增加发生空间 `team_id`、扣款钱包 `wallet_team_id`、收入归属 `beneficiary_team_id`、资源标识及唯一结算引用。退款恢复原钱包并冲减原收入；发放和欠费不计收入。账本与全局账号不随成员移除而删除。

画布、资产、媒体、生成记录、剧本及子表、小说改编、Agent会话、计划、队列请求、后台任务及用户业务配置增加 `team_id`。数据库启用并强制执行行级安全策略（Row Level Security，RLS），关联触发器检查跨空间外键引用；创作数据仍由既有用户归属校验保持成员私有。平台授权资源只读开放，继承内容只从一个明确空间读取，独立空内容保持为空。

R2DBC连接在每次借出时切换至无登录、无RLS绕过权限的 `novanova_pro_runtime` 角色，并覆盖团队、钱包、系统扫描和管理员筛选参数。迁移账户需要创建及授予此角色的权限。后台扫描可以跨团队读取，执行前从任务记录恢复用户与空间并撤销扫描权限。AI及视频合成任务保存创建时的OSS标识，AI任务额外记录模型提供方；修改默认配置不改变原任务归属。

存储费用以十亿字节为1GB，上海时区自然月实际秒数折算，扣除团队禁用时间后按用户、空间和收费方汇总，四舍五入为6位小数。V60起停止产生及补出新月费账单，仅保留已有账单支付。余额不足时整单保留欠费及余额，补款后定时按旧账单优先重试；欠费空间禁止新增上传和产生文件的任务。对象删除失败保留台账及错误，确认成功后停止计量。文件公开链接保持原行为。

接口与管理流程见 [团队管理接口](team-management-api.md)。

`media_files.object_storage_config_id` 明确关联实际上传配置。历史原文按原配置补录，历史媒体按唯一存储身份登记；存在多个相同提供方、桶和区域的配置时，通过显式确认接口补录对象台账，V60起不再维护月费率。成员移除后，AI任务标记 `data_purged` 并清空请求及结果，账本关联字段保留，重新入团不能读取已清理任务内容。


## 用户名账号与邀请目标（V58）

`users.email` 允许为空，无邮箱账号不使用虚拟邮箱。`username` 保持全平台唯一、区分大小写；邮箱账号初始用户名沿用邮箱，新用户名为1–50字符且禁止空白和 `@`。

| 表与字段 | 类型 | 说明 |
| --- | --- | --- |
| `users.created_by_team_id` | `BIGINT NULL` | 首次创建账号的团队，引用 `teams.id` 且必须大于0。平台创建及历史账号为空，入团和移除不改变。 |
| `users.created_by_user_id` | `BIGINT NULL` | 首次创建账号的管理员，引用 `users.id`；公开注册及历史账号为空。 |
| `team_invitations.invited_user_id` | `BIGINT NULL` | 已注册目标账号的稳定标识，引用 `users.id`，改名不改变。 |
| `team_invitations.invited_account` | `VARCHAR(255) NOT NULL` | 发出邀请时的用户名或邮箱展示快照，不参与已绑定用户的鉴权。 |
| `team_invitations.email` | `VARCHAR(255) NULL` | 受邀邮箱；无邮箱用户名邀请为空。邮箱和目标用户标识至少一项非空。 |

迁移将已有邮箱邀请匹配到已注册用户，填充展示快照，不回填历史账号的创建归属。保留待处理邮箱唯一索引，增加待处理用户唯一索引 `(team_id, invited_user_id)` 及本人邀请查询索引 `(invited_user_id, invitation_status, expires_at)`。重复邀请先撤销原目标的待处理邀请，再写入新邀请；团队锁与唯一索引共同阻止并发重复。

管理员密码重置复用 `users.token_version`：在锁定用户行的事务中更新密码哈希并递增版本；团队重置先持有团队行锁并校验来源及成员状态，不能修改全局角色、启用状态或其他空间数据。

## 团队成员身份授权（V59）

`team_members.member_role` 保留 `administrator`（团队管理员）和 `member`（普通成员）两种值。移除限制同一团队只能存在一名管理员的 `uk_team_administrator` 索引；`teams.administrator_user_id` 继续唯一指定主管理员，成员授权不会变更该字段。成员列表返回 `is_primary_administrator` 的接口映射 `isPrimaryAdministrator` 区分主管理员与授权管理员。

成员人数、管理列表统计与 `enforce_team_member_limit` 触发器统一按未移除且非主管理员的账号统计。授权管理员、禁用成员均占名额，身份升降不会释放名额；创建主管理员时在同一事务内先设置主管理员归属，再写入成员关系，保证零名额团队仍可建立主管理员。角色调整仅更新当前团队和目标用户主键对应的成员记录，不变更全局用户角色、状态、钱包或其他团队身份。


## 永久云存储容量（V60）

| 表 | 关键字段及约束 |
| --- | --- |
| `storage_capacity_settings` | `team_id`主键，`free_bytes`默认3000000000；创建空间时触发初始化，免费调整实时生效 |
| `user_storage_capacity_accounts` | `(team_id,user_id)`主键，`purchased_bytes`永久累加；购买、上传预占和完成登记共用该行锁 |
| `storage_capacity_packages` | 提供方`team_id`、名称、整数`capacity_gigabytes`、六位小数正数`credits`、`enabled`及`revision`；只读平台套餐按授权可见 |
| `storage_capacity_purchases` | `(team_id,user_id,client_request_id)`唯一；保存套餐版本、实际钱包、增加字节数、实付积分及完整快照 |
| `storage_upload_reservations` | 配置及对象键唯一，所属用户空间、真实大小、状态、租约、清理错误；账户查询索引和失败清理轮转索引 |
| `storage_capacity_adjustments` | 管理员手动增减用户永久扩容容量的审计记录，包含 `team_id`、`user_id`、`operator_user_id`、`change_bytes`（非零，1 G = 1,000,000,000 字节）、`purchased_bytes_after`（非负）、`deducted_credits`（本次同步扣减积分，默认 0）、`wallet_team_id`（扣款或记录对应钱包空间）、`reason` 及 `created_at`；启用强制 RLS 按空间隔离，建有 `(team_id, user_id, created_at DESC)` 索引。同步写入 `user_credit_transactions`（`transaction_type = 'storage_adjustment'`，免费调整允许 `change_amount = 0`），并在 `system_notifications`（新增 `target_user_id` 定向字段及个人通知 RLS 策略）写入仅目标用户可见的已发布站内通知 |

所有新增表和字段带中文注释，并强制行级空间隔离。容量字节数在接口中以十进制字符串传输。已用量聚合`storage_objects.deleted_at IS NULL`的实际对象，不含远程链接；预占统计所有未释放租约，包括删除失败的对象。成员移除后保留容量账户与购买审计，重新加入原空间恢复已购容量。

套餐编辑与购买使用同一PostgreSQL事务级咨询锁（按套餐标识加锁），不扩大团队对平台套餐的更新权限。购买在短事务内完成钱包扣减、购买快照、`storage_purchase`流水和容量增加，使用原有过期积分优先规则；流水结算标识`storage-purchase:购买标识`唯一。

上传在短事务内预占、事务外执行对象上传、短事务内将租约转为对象台账。上传运行时每分钟续租一小时；失败、取消等待上传结束再清理对象，进程中断租约到期由清理任务接管，删除失败保留占用等待重试。已发出的生成调用也必须通过容量预占，不能借在途上下文绕过。

## 云文件明细与分类占用（V61）

`storage_objects` 新增 `file_name`（原始文件名）、`file_category`（`image/video/audio/document/other`）、`mime_type`（媒体类型）、`source_type`（`upload/generated/remoteImport/sourceImport/unrecorded`）。这些字段随统一上传登记写入，同一对象的重复引用不创建额外台账。缺少原名的对象使用实际对象键文件名，无法验证的来源明确标为未记录。

V61 按空间、用户、原配置和对象键精确关联已有媒体及原文记录补充元数据，多条媒体引用先按台账主键去重；不改变对象大小和计量归属。新增当前空间本人按分类时间及文件大小查询的部分索引，均排除已物理删除对象。

容量分类以 `deleted_at IS NULL` 的同一台账快照汇总，分类之和等于已用容量；`pending_deletion_bytes` 是已用量的子集，不能重复累计。上传预占单独计量。文件列表及操作同时限定 `team_id = current_team_id()` 和当前用户，客户端只提交字符串对象标识，不接收原始存储配置或对象键。

访问授权与删除请求使用对象行锁协调。验证所有权后才在服务端读取原配置并签发五分钟GET链接，配置停用或默认配置切换不改变文件归属；私有原文不修改公开权限。删除请求只标记台账并复用现有物理清理任务，失败继续占用且自动重试，成功后释放。画布、收藏、生成历史和已解析原文不级联删除；已删除原文件不能再用于原文导入重试。

## 产品引导版本（V68）

`users` 新增 `onboarding_version`（`INTEGER NOT NULL DEFAULT 0`）：已完成的产品引导版本，0 表示尚未完成。引导改版时递增前端常量 `ONBOARDING_VERSION`，旧用户下次登录会重新看到新引导。

写入走 `POST /api/v1/auth/completeOnboarding`，SQL 使用 `GREATEST(onboarding_version, :targetVersion)`，重复或乱序请求都不会回退版本。迁移不写 `UPDATE`，存量账号保持 0，因此升级后已登录用户会各看一次引导；移动端不参与引导，也不会写该字段。

## 创作页导览版本（V69）

`users` 新增 `creation_tour_version`（`INTEGER NOT NULL DEFAULT 0`）：已完成创作页导览的版本，0 表示尚未完成。图片创作与视频创作共用同一个字段，因此先进哪一个就由哪一个展示导览，另一个不再重复展示。

写入走 `POST /api/v1/auth/completeCreationTour`，同样使用 `GREATEST(...)` 保证幂等。迁移不写 `UPDATE`，存量账号保持 0。

## 平台社群配置（V75）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_community_configs` | `name`（最长 60，同一份配置内不区分大小写唯一）、`image_url`（最长 2048，仅 `http/https`）、`sort_order`（按提交顺序从 0 递增）、`created_at`/`updated_at`；索引 `(sort_order, id)` |

社群配置是平台级单份列表，不归属任何团队，也不保存创建人。公开读取走 `GET /api/v1/community/listCommunityConfigs`，只返回 `name`、`imageUrl`、`sortOrder`，按 `sort_order` 升序；平台管理员整批保存走 `POST /api/v1/admin/community/saveCommunityConfigs`，请求中的数组顺序即展示顺序，服务端重算排序值。

保存时先在事务内用咨询锁 `hashtext('platform-community-configs')` 串行化，再删除旧行并按序重新插入，任何一条校验失败或写入失败都整批回滚，数据库不会留下部分更新。团队作用域一律拒绝写入，只有平台空间的全局管理员可以修改；图片地址不做下载校验，上传复用媒体上传接口，删除配置不会删除已上传的媒体文件。

## 平台展示外链配置（V96）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_external_link_config` | 单行表，`id` 固定为 1；`title`（最长 80）、`url`（最长 2048，仅 `http/https`）、`description`（最长 1000，可为空）、`cover_url`（最长 2048，仅 `http/https`，可为空，弹窗展示用）、`created_at`/`updated_at` |

右上角入口只展示标题，点击后弹窗展示封面、说明与「前往」按钮；表里没有记录时不渲染入口。封面在 `db/migration/V97` 中由 `logo_url` 重命名而来。公开读取走 `GET /api/v1/platform/getExternalLinkConfig`（未配置时 `data` 为 `null`），平台管理员保存走 `POST /api/v1/admin/platform/saveExternalLinkConfig`。标题和链接同时为空表示移除入口，服务端直接删除该行；只填其中一项时返回参数错误，logo 地址可以留空。团队作用域一律拒绝写入。

## 平台超时设置（V89）

新增单行表 `platform_timeout_settings`（`id` 固定为 1）。后台入口为「配置与用户偏好 · 超时和轮询」，接口为 `GET/POST /api/v1/config/timeout/getTimeoutSettings`、`updateTimeoutSettings`，仅平台空间的全局管理员可读写。服务端启动后读取该行，并每 5 秒刷新；保存后当前实例立即生效。这些时间不再通过环境变量配置。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `ai_request_body_timeout_seconds` | 60 | AI 构造请求体，以及从响应提取媒体地址 |
| `storyboard_agent_timeout_seconds` | 600 | 分镜 Agent 单次调用 |
| `script_agent_timeout_seconds` | 600 | 剧本 Agent 单次调用 |
| `story_bible_agent_timeout_seconds` | 600 | 故事知识库 Agent 单次调用 |
| `task_wait_timeout_seconds` | 300 | 图片等常规生成任务等待完成 |
| `video_task_wait_timeout_seconds` | 900 | 视频生成任务等待完成 |
| `video_composition_execution_timeout_seconds` | 1800 | 视频合成和音频裁剪进程 |
| `tencent_cos_socket_timeout_milliseconds` | 120000 | 腾讯云 COS 单次读取 |
| `ai_task_polling_interval_seconds` | 5 | 异步 AI 任务查询结果的轮询间隔秒数（供应商轮询、任务等待、视频合成恢复和前端状态查询共享，V121 / 社区版 V122 新增） |
| `official_catalog_sync_interval_minutes` | 5 | 官方（nana）渠道远程目录与价格定时拉取间隔分钟数（V165 / 社区版 V166 新增） |

以秒为单位的超时字段取值 `1`–`86400`，毫秒字段取值 `1`–`3600000`，异步任务轮询间隔字段取值 `1`–`300` 秒，官方渠道同步间隔字段取值 `1`–`1440` 分钟。进行中的任务仍使用开始时读到的超时。

## 邮件服务配置（企业版 V90、社区版 V91）

新增单行表 `platform_email_settings`（`id` 固定为 1）。后台入口为「邮件群发 · 邮件配置」，接口为 `GET/POST /api/v1/admin/email/getEmailServiceSettings`、`updateEmailServiceSettings`，仅平台空间的全局管理员可读写。服务端启动后读取该行，并每 5 秒刷新；保存后当前实例立即生效，下一次发信即使用新的 SMTP 连接。这些配置不再通过环境变量注入。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `smtp_host` | 空 | SMTP 服务地址 |
| `smtp_port` | 465 | SMTP 端口，取值 `1`–`65535`。连接固定启用 SSL |
| `smtp_username` | 空 | SMTP 登录用户名 |
| `smtp_password` | 空 | SMTP 登录密码或授权码。使用应用密钥加密后保存，接口只返回是否已设置；保存时留空表示不修改 |
| `from_email` | 空 | 发件人邮箱。与 `smtp_host` 同时非空时，验证码、密码重置、团队邀请和群发才视为已配置 |
| `from_name` | 空 | 发件人名称（最多 120 字符，禁止换行），留空则只显示发件人邮箱（企业版 V120、社区版 V121 新增） |
| `allowed_suffixes` | 常见邮箱域名 | 注册邮箱白名单，逗号分隔，支持 `qq.com` 或 `@qq.com`。空值或包含独立 `*` 表示不限制。邮箱验证码和第三方首次注册共用；已有账号登录和绑定不受影响 |

授权码依赖 `APP_SECRET_KEY` 加解密。更换应用密钥后，已保存的授权码无法解密，需要在后台重新填写。未配置邮件服务器时，Actuator 不检查 SMTP 连通性。

## 支付配置（企业版 V91、社区版 V92）

新增单行表 `platform_payment_settings`（`id` 固定为 1）。后台入口为「支付配置」，支付宝和微信支付分成两个页签。接口为 `GET /api/v1/admin/payment/getPaymentSettings`、`POST /api/v1/admin/payment/updateAlipaySettings` 和 `POST /api/v1/admin/payment/updateWechatSettings`，仅平台空间的全局管理员可读写。服务端启动后读取该行，并每 5 秒刷新；保存后当前实例立即生效。这些配置不再通过环境变量或证书目录注入。

支付宝保存应用标识、应用私钥、支付宝公钥、网关、异步通知地址和同步回跳地址。微信 Native 支付保存应用标识、商户号、商户 API 证书序列号、商户私钥 PEM、32 字节 APIv3 密钥、微信支付公钥 PEM、公钥 ID 和通知地址。应用私钥、商户私钥和 APIv3 密钥使用 `APP_SECRET_KEY` 加密；支付宝公钥和微信支付公钥按原文保存，但接口都不返回密钥正文，只返回是否已设置。保存时对应密钥留空表示不修改。启用某一渠道时，该渠道的必填项必须已经齐全。更换应用密钥后，已加密的密钥无法解密，需要重新填写。未启用微信支付时，后台不扫描微信待支付订单。

## 平台导航菜单配置（企业版 V102、社区版 V103）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_navigation_menu_configs` | `menu_key`（最长 64，主键，对应前端可配置导航工具键）、`enabled`（布尔值，默认 `TRUE`，控制是否展示）、`sort_order`（非负整数，按提交顺序从 0 递增）、`created_at`/`updated_at`；索引 `(sort_order, menu_key)` |

导航菜单配置用于控制应用主界面桌面端左侧导航栏和移动端导航抽屉中普通菜单项的展示开关与排列顺序（`admin/system` 保持固定对管理员在底部显示，不纳入隐藏开关）。公开查询走 `GET /api/v1/platform/listNavigationMenuConfigs`，未登录及全部团队空间均可读取，服务端将已保存配置与默认菜单清单合并并按最终顺序返回；平台管理员保存走 `POST /api/v1/admin/platform/saveNavigationMenuConfigs`，必须覆盖全部可配置菜单项，数组顺序即展示顺序。

保存时在事务内使用咨询锁 `pg_advisory_xact_lock(hashtext('platform-navigation-menu-configs'))` 串行化后整表重建，任何校验或写入失败整批回滚。团队作用域一律拒绝写入，仅平台空间的全局管理员可修改。

## 平台客户端下载链接配置（V105 / 社区版 V106）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_client_download_settings` | 单行表，`id` 固定为 1；`mac_intel_url`（最长 1024，Mac 英特尔芯片下载链接）、`mac_apple_silicon_url`（最长 1024，Mac M 系列芯片下载链接）、`windows_url`（最长 1024，Windows 下载链接）、`created_at`/`updated_at` |

后台入口为「配置与用户偏好 · 客户端下载」。公开读取走 `GET /api/v1/platform/getClientDownloadSettings`，未登录及全部团队空间均可读取；平台管理员保存走 `POST /api/v1/admin/platform/saveClientDownloadSettings`，仅平台空间的全局管理员可修改。侧边栏与登录页的下载按钮点击后弹出平台选择弹窗，展示 macOS（M 系列芯片 / Intel 芯片）与 Windows 下载入口。

## AI 渠道模型分组映射（V106 / 社区版 V107）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `platform_ai_channels` | `model_groups` | `JSONB` | 模型名到上游 `/v1/models` 返回 `groups` 分组标识列表的映射，默认 `{}` |
| `user_ai_channels` | `model_groups` | `JSONB` | 模型名到上游 `/v1/models` 返回 `groups` 分组标识列表的映射，默认 `{}` |

拉取渠道模型列表（`POST /api/v1/config/channel/refreshChannelModels`）时同步解析各模型的 `groups` 数组并随渠道保存。`nana` 官方中转站视频任务优先按模型所属 `groups` 路由协议：`doubao-gz` 走官转 Seedance 通道、`seedance-cheap` 走 `/v1/videos` JSON 通道；未命中专用协议时回退为 OpenAI 兼容视频协议兜底。

## 官方渠道目录自动同步字段

| 表 | 字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `platform_ai_channels` | `credits_per_yuan` | `NUMERIC(18, 6)` | 每 1 元人民币换算积分数量，默认 `10` |
| `platform_ai_channels` | `price_multiplier` | `NUMERIC(18, 6)` | 加价倍率，默认 `1` |
| `platform_ai_channels` | `price_rounding_mode` | `VARCHAR(16)` | 取整方式：`ceil` / `round` / `none`，默认 `round` |
| `platform_ai_channels` | `price_rounding_scale` | `INTEGER` | 保留小数位数（`0..6`），默认 `2` |
| `platform_ai_channels` | `auto_sync_enabled` | `BOOLEAN` | 是否开启自动远程同步，默认 `TRUE` |
| `platform_ai_channels` | `sync_interval_minutes` | `INTEGER` | 自动同步探测间隔（分钟），默认 `5` |
| `platform_ai_channels` | `catalog_version` | `VARCHAR(128)` | 已应用的远程目录 SHA-256 版本号 |
| `platform_ai_channels` | `pending_catalog_version` | `VARCHAR(128)` | 检测到未应用的远程新目录版本号 |
| `platform_ai_channels` | `catalog_snapshot` | `TEXT` | 最近一次成功拉取的官方目录 JSON 快照 |
| `platform_ai_channels` | `last_synced_at` | `TIMESTAMPTZ` | 最近一次成功同步或探测时间 |
| `platform_ai_channels` | `last_sync_status` | `VARCHAR(32)` | 最近一次同步状态：`idle` / `success` / `failed` |
| `platform_ai_channels` | `last_sync_error` | `TEXT` | 最近一次同步失败错误信息 |
| `platform_ai_channels` | `evolink_cost_settlement_enabled` | `BOOLEAN` | Evolink 渠道是否按上游返回的 `usage.cost.cny` 对图片与视频任务执行多退少补结算，复用渠道的 `credits_per_yuan`、`price_multiplier`、`price_rounding_mode`、`price_rounding_scale` 换算规则，默认 `FALSE` |
| `platform_ai_model_configs` | `follow_official_sync` | `BOOLEAN` | 是否跟随官方远程更新，存量模型默认 `FALSE` |
| `platform_ai_model_configs` | `official_sync_status` | `VARCHAR(32)` | 官方同步状态：`synced` / `unavailable` / `removed` / `manual` |
| `platform_ai_model_configs` | `official_synced_at` | `TIMESTAMPTZ` | 最近一次跟随官方同步时间 |

## 平台模型调用成功率统计配置（V107 / 社区版 V108）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_model_stats_settings` | 单行表，`id` 固定为 1；`success_rate_window_days`（整型，默认 `3`，范围 `1~365`，控制前端模型选择器展示最近多少天的调用成功率）、`created_at`/`updated_at` |

后台入口为「配置与用户偏好 · 模型成功率设置」。平台管理员读取走 `GET /api/v1/admin/platform/getModelStatsSettings`，保存走 `POST /api/v1/admin/platform/saveModelStatsSettings`（仅平台空间的全局管理员可修改）。各模型的成功/失败调用计数按自然日存储在 Redis Hash（`novanova:ai:model:stats:daily:{yyyy-MM-dd}`，TTL 366 天），服务端按配置天数聚合后随 `GET /api/v1/ai/model/listModels` 和 `GET /api/v1/config/model/listModelConfigs` 返回。

## 平台导航菜单外观扩展字段（V108 / 社区版 V109）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `platform_navigation_menu_configs` | `display_name` | `VARCHAR(32)` | 自定义菜单显示名称，为空时沿用系统默认名称 |
| `platform_navigation_menu_configs` | `icon_key` | `VARCHAR(64)` | 自定义菜单图标标识，为空时沿用系统默认图标 |
| `platform_navigation_menu_configs` | `badge_text` | `VARCHAR(16)` | 右上角角标文案，为空时不显示角标 |
| `platform_navigation_menu_configs` | `badge_color` | `VARCHAR(32)` | 右上角角标文字颜色（如十六进制色值），为空时沿用系统默认颜色 |

## 系统公告图片支持（V109 / 社区版 V110）

| 表 | 变更字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `system_notifications` | `title` | `VARCHAR(200) NOT NULL DEFAULT ''` | 放宽允许为空字符串以支持纯图片公告 |
| `system_notifications` | `image_url` | `TEXT` | 公告图片地址，可与标题、正文任意组合，三者至少填写一项 |

## 系统公告引导跳转与预选模型字段（V110 / 社区版 V111）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `system_notifications` | `action_label` | `VARCHAR(32)` | 引导按钮文案，留空且配置了 `target_path` 时前端默认展示「去试一试」 |
| `system_notifications` | `target_path` | `VARCHAR(255)` | 点击按钮或公告图片后跳转的站内路由路径（必须以 `/` 开头） |
| `system_notifications` | `target_model` | `VARCHAR(255)` | 跳转后自动预选的模型标识（`channelId::modelName`） |

## 漫剧镜头画面字幕开关（V119 / 社区版 V120）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `comic_drama_shots` | `include_subtitles` | `BOOLEAN NOT NULL DEFAULT FALSE` | 是否生成画面字幕：勾选后合成最终视频提示词时要求画面呈现对应字幕 |

## 漫剧镜头花字提示与时间轴自动同步来源（V185 / 社区版 V186）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `comic_drama_shots` | `screen_text_callout` | `VARCHAR(120) NOT NULL DEFAULT ''` | 画面关键信息花字提示，用于非对白文字证据、规则牌或身份标识的后期花字轨同步（建议不超过24字） |
| `comic_drama_timeline_texts` | `source_shot_id` | `VARCHAR(64)` | 自动同步来源镜头标识，人工创建或脱离镜头的片段可为空 |
| `comic_drama_timeline_texts` | `auto_generated` | `BOOLEAN NOT NULL DEFAULT FALSE` | 是否由系统从镜头对白或花字自动同步生成；人工编辑保存后置为 FALSE 以防覆盖 |

新增部分索引 `idx_comic_drama_timeline_texts_source_shot`：`ON comic_drama_timeline_texts(script_project_id, source_shot_id) WHERE source_shot_id IS NOT NULL`。

同步接口：`POST /api/v1/comicDrama/syncTimelineSubtitles`，请求包含 `projectId`、可选 `episodeId`、`overwriteAuto`、`shotDurationMsMap`；按镜头时长自动将对白同步至 0 号字幕轨、将 `screenTextCallout` 同步至 1 号花字轨，保留全部人工片段并做同轨避让，返回最新 `timelineTexts`、`textTrackCount`、各类型新建/删除/保留统计与项目 `revision`。

## 资产库参考图库（V122~V123、V127~V130 / 社区版 V123~V124、V128~V131）

表 `reference_gallery_items` 统一存储资产库下的参考图库条目（动作姿势库 `pose`、服装穿搭库 `costume`、人像颜值库 `portrait`、人物库 `character`、物品库 `prop`、场景库 `scene`），支持系统内置公开数据与用户自建数据并存。V123 / 社区版 V124 增量迁移扩充至全量 SFW 数据（共 4,769 条：动作姿势库 765 条含素体白模与深度图、服装穿搭库 2,505 条含写实/中国历代/二次元、人像颜值库 1,499 位含 Top10 热门标记），本地图片经 WebP 压缩后内置于 `web/public/reference-gallery/`，并新增 `metadata_data->>'styleGroup'` 与 `metadata_data->>'angle'` 表达式索引。V127 / 社区版 V128 为人物库补入 8 张写实全身定妆照（现代都市、现代职场、古装）。V128 / 社区版 V129 再补入 4 张美女与 4 张萌娃，图片位于 `web/public/reference-gallery/character/`。V129 / 社区版 V130 为物品库补入 25 张写实单品（现代日用、职场文书、情感信物、古风器物、美食饮品、儿童玩具），图片位于 `web/public/reference-gallery/prop/`。V130 / 社区版 V131 为场景库补入 18 张 16:9 空镜（现代家居、现代职场、城市街景、餐饮空间、古风建筑、自然户外），图片位于 `web/public/reference-gallery/scene/`。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `VARCHAR(64)` | 主键，参考图条目 ID |
| `library_type` | `VARCHAR(32)` | 参考图库类型：`pose` / `costume` / `portrait` / `character` / `prop` / `scene` |
| `source_item_id` | `VARCHAR(128)` | 外部来源条目标识 |
| `title` | `VARCHAR(255)` | 参考图标题 |
| `category` | `VARCHAR(128)` | 一级分类 |
| `sub_category` | `VARCHAR(128)` | 二级分类 |
| `tags_data` | `JSONB` | 标签 JSON 数组 |
| `prompt_keywords` | `TEXT` | 提示词与检索关键词 |
| `thumbnail_url` | `TEXT` | 缩略图 URL |
| `image_url` | `TEXT` | 原图或高清预览图 URL |
| `metadata_data` | `JSONB` | 扩展元数据 JSON（如媒体存储键 `storageKey`、对象存储信息、角度、尺寸等） |
| `is_builtin` | `BOOLEAN` | 是否系统内置数据 |
| `user_id` | `VARCHAR(64)` | 创建人用户 ID，系统内置数据为空 |
| `status` | `SMALLINT` | 状态：1 启用，0 停用 |
| `sort_order` | `INT` | 排序值，越小越靠前 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 更新时间 |

接口为 `GET /api/v1/referenceGallery/listItems`、`POST /api/v1/referenceGallery/createItem`、`POST /api/v1/referenceGallery/deleteItem`。

## 用户头像与第三方登录头像字段扩容（V124 / 社区版 V125）

| 表 | 变更字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `users` | `avatar` | `VARCHAR(1024)` | 放宽用户头像 URL 最大长度至 1024 字符 |
| `user_identity_bindings` | `provider_avatar` | `VARCHAR(1024)` | 放宽第三方 OAuth2 返回头像 URL 最大长度至 1024 字符，避免 Google 等渠道长头像地址导致登录失败 |

## 用户管理员备注字段（V125 / 社区版 V126）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `users` | `remark` | `VARCHAR(20)` | 管理员为用户设置的内部备注（最多 20 字符），仅在管理后台展示为 `用户名(备注)`，不向普通用户侧暴露 |

## 顶部横幅通知字段（V134 / 社区版 V135）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `system_notifications` | `notification_type` | `VARCHAR(32) NOT NULL DEFAULT 'announcement'` | 通知类型：`announcement` 系统公告、`banner` 顶部横幅通知 |
| `system_notifications` | `banner_action_type` | `VARCHAR(32)` | 横幅跳转类型：`trial` 试用、`recharge` 充值 |
| `system_notifications` | `countdown_end_at` | `TIMESTAMPTZ` | 横幅倒计时结束时间，为空时不显示倒计时 |

## 自定义技能与会话技能绑定（V135 / 社区版 V136）

| 表 | 变更字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `skills` | `skill_mode` | `VARCHAR(32) NOT NULL DEFAULT 'workflow'` | 技能模式：`workflow` 主流程技能（单选互斥），`rule` 补充规则或规范（可多选叠加） |
| `skills` | `target_type` | `VARCHAR(20)` | 放宽范围至 `image`、`video`、`canvas`、`general`、`canvasSettingGraph`；私有自定义技能允许省略 `workflow_id` 与 `category` |
| `agent_session` | `skill_ids` | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 会话当前加载的技能 ID 列表（按选择顺序保存，如 `[12, 34]`） |

## 画布 Agent 长程工作区与断点恢复（V136 / 社区版 V137）

| 表 | 变更/新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `agent_workspace_doc` | 新建表 | — | 会话创作工作区文档表：`id`、`session_id`、`user_id`、`doc_key`、`title`、`doc_type`（`spec`/`checklist`/`storyboard`/`verification`/`note`）、`content`、`canvas_node_id`、`byte_size`、`line_count`、`version`、`created_at`、`updated_at` |
| `agent_session` | `timeline` | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 持久化画布交错时间线事件（思考过程、折叠工具批次、创作文档卡片、计划进度、提问卡片、回复文本） |
| `agent_session` | `suspended_state` | `JSONB` | `ask_user_questions` 挂起时的 AgentScope 断点状态快照 |
| `creation_agent_request` | `status` | `VARCHAR(20)` | 扩展约束支持 `'waiting_user'`（等待用户回答多步提问卡片） |

## 平台站点配置（发卡网配置、页头和页尾）（V139 / 社区版 V140，页脚分组 V141 / 社区版 V142）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_site_settings` | 单行表，`id` 固定为 1；`credit_store_url`（最长 1024，发卡网站地址，留空时购买积分页面不显示外部购买入口）、`brand_name`（最长 100，非空，平台品牌名称，默认 `Novanova Studio`）、`brand_logo_url`（最长 1024，平台品牌图标地址，支持站内路径或 `http(s)`，留空时使用默认图标）、`brand_introduction`（最长 300，平台品牌简介/副标题，留空时使用默认文案）、`github_url`（最长 1024，页头 GitHub 仓库地址，留空时不显示入口，默认 `https://github.com/Swayingleaves/novanova-studio`）、`icp_record_number`（最长 128，页脚 ICP 备案号，留空时不显示备案链接）、`footer_brand_text`（最长 200，非空，页脚左侧品牌文案，默认 `Novanova Studio`）、`footer_copyright_text`（最长 200，非空，页脚右侧版权文案，默认 `© 2026 All rights reserved`）、`footer_link_groups`（`JSONB NOT NULL DEFAULT '[]'::jsonb`，页脚自定义链接分组 JSON 数组，含分组标题与条目列表，支持链接、图标与二维码弹窗）、`created_at`/`updated_at` |

后台入口为「配置与用户偏好 · 发卡网配置」和「配置与用户偏好 · 站点品牌与页头页尾」。公开读取走 `GET /api/v1/platform/getSiteSettings`，未登录及全部团队空间均可读取；平台管理员保存分别走 `POST /api/v1/admin/platform/saveCreditStoreSettings` 与 `POST /api/v1/admin/platform/saveHeaderFooterSettings`，仅平台空间的全局管理员可修改。这些配置不再通过前端 `NEXT_PUBLIC_*` 环境变量注入。

## 画布项目乐观锁修订号（V143 / 社区版 V144）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `canvas_projects` | `revision` | `BIGINT NOT NULL DEFAULT 1` | 画布修订版本号，保存时校验并递增；仅允许更新 `status = 1` 且 `revision` 匹配的记录，防止多窗口旧内容覆盖与已删除画布迟到保存复活 |


## 爆款复刻工作台（企业版 V160 / 社区版 V161）

- `viral_clone_tools` 以 `tool_key` 为主键，维护 5 个复刻模式（`singleShot`、`multiShot`、`characterSwap`、`productPromo`、`talkingHead`）的启用状态、分析/生图/生视频模型限制、原视频时长与镜头上限、系统指令与效果模板列表，更新使用 `version` 乐观锁。
- `viral_clone_personas` 以 `persona_id` 为主键，按 `(team_id, user_id, updated_at DESC, persona_id DESC)` 维护用户的专属爆款角色档案（角色名称、性别、外貌特征、口播风格与参考图存储键），修改与删除校验 `version`。
- `viral_clone_jobs` 以 `id` 为主键，通过 `(team_id, user_id, request_id)` 防止重复提交，保存 `storage_id_snapshot` 供后台队列恢复团队存储作用域；维护工作流状态机（`pending`/`analyzing`/`waitingScript`/`generatingFrames`/`waitingFrames`/`generatingVideos`/`composing`/`success`/`failed`/`canceled`）、检查点开关 `pause_at_checkpoints`、音频策略 `audio_strategy`、输入快照 `inputs`、分析汇总 `analysis_summary`、成片结果 `result_data` 与执行租约 `lease_expires_at`。
- `viral_clone_shots` 以 `(job_id, shot_index)` 为复合主键，保存原视频镜头时间区间、抽帧图 `source_frame_key`、原片段 `source_clip_key`、脚本提示词 `script_data`、首帧替换图结果与重试次数、单镜视频结果与生成轨模式，支持断点续跑与单镜重生成后重新合片。
- 积分流水表 `user_credit_transactions` 的生成来源约束 `ck_user_credit_transactions_generation_source` 新增 `viralClone`。
- 爆款复刻模板示意图回填（企业版 V161 / 社区版 V162）：为 12 个内置模板补充站内 `.webp` 示意图封面地址，已由管理员自定义上传的封面保留不变。
- 爆款复刻 V2 Phase A 扩展（企业版 V177 / 社区版 V178）：
  - `viral_clone_jobs` 新增 `anchor_shot_index`（`integer NOT NULL DEFAULT 1 CHECK (anchor_shot_index > 0)`，主视觉锚点镜头序号）、`analysis_attempt`（`integer NOT NULL DEFAULT 0`，分析修复自动重试次数）、`analysis_task_ids`（`jsonb NOT NULL DEFAULT '[]'::jsonb`，多批及修复重试分析任务 ID 列表）、`composition_version`（`integer NOT NULL DEFAULT 1`，成片包装乐观锁版本号）、`composition_spec`（`jsonb NOT NULL DEFAULT '{}'::jsonb`，合成与视觉包装配置）、`blueprint_id`（`uuid`，预留源蓝图标识）与 `batch_id`（`uuid`，预留批量变体批次标识）。
  - `viral_clone_shots` 新增 `contact_sheet_key`（`varchar(500)`，2×2 关键帧网格图存储键）与 `overlay_data`（`jsonb NOT NULL DEFAULT '{}'::jsonb`，单镜字幕/高亮词/角标及语音扩展槽位）。
  - `viral_clone_tools` 将 `singleShot`、`characterSwap`、`productPromo`、`talkingHead` 的 `maxDurationSeconds` 统一放开为 `60`、`maxShots` 统一放开为 `12`。
- 爆款复刻 V2 Phase C 扩展（企业版 V178 / 社区版 V179）：
  - 新增 `viral_clone_blueprints` 表（`id` 主键、`team_id`、`user_id`、`storage_id_snapshot`、`version` 乐观锁、`scope` 限定 `personal`/`team`/`official`、`blueprint_spec` 存摘要/槽位/镜头模板/默认包装与物理媒体坐标 `mediaObjects`、`use_count`、`status` 软删状态）。
  - 新增 `viral_clone_batches` 表（`id` 主键、`(team_id, user_id, request_id)` 唯一幂等、`blueprint_id` 外键、`total_count`、`status` 含 `running`/`success`/`partialSuccess`/`failed`/`canceled`）。
  - 为 `viral_clone_jobs` 补充 `blueprint_id`、`batch_id` 外键及 `(team_id, user_id, batch_id) WHERE batch_id IS NOT NULL` 部分索引。
- 爆款复刻「复刻模板」（migration V186 / migration-community V187）：
  - 在 `viral_clone_tools` 新增 `tool_key = 'templateHub'` 种子行，保存全局默认模型与策略（`defaultCloneMode`、`defaultVideoModel`、`defaultImageModel`、`defaultResolution`、`defaultAspectRatio`、`defaultImageQuality`、`defaultImageResolution`、`defaultAudioStrategy`、`maxDurationSeconds`、`instruction`），复用 `viral_clone_jobs.tool_key` 外键与乐观锁。
  - 新增 `viral_clone_templates` 表（`id` 主键、`title`、`description`、`category`、`tags`、`cover_storage_key`、`source_video_key`、`source_frame_key`、`duration_ms`、`width`、`height`、`clone_mode` 空串继承全局或 `direct`/`storyboard`、隐藏内部 `prompt` 与 `frame_prompt`、`audio_strategy` 空串继承全局或 `native`/`keepSource`/`mute`、`model_overrides`、`media_snapshot`、`sort_weight`、`use_count`、`status` 含 `draft`/`published`/`offline`/`deleted`、`version` 乐观锁、`created_by`、`created_at`、`updated_at`）。
  - 为 `viral_clone_jobs` 新增 `template_id`（可空外键 `ON DELETE SET NULL`）与 `internal_prompt_snapshot`（服务端内部隐藏提示词快照，严禁下发普通用户），并补充部分索引 `idx_viral_clone_jobs_template_id`。
  - 模板上传图片上限扩展（migration V187 / migration-community V188）：`viral_clone_templates` 新增 `max_images`（`INTEGER NOT NULL DEFAULT 1 CHECK (max_images BETWEEN 1 AND 9)`，允许用户上传的参考图片最大张数）。
  - 模板自定义图片槽位配置（migration V188 / migration-community V189）：`viral_clone_templates` 新增 `image_slots`（`JSONB NOT NULL DEFAULT '[]'::jsonb`，数组每项含 `index`/`label`/`description`/`required`，与内部提示词 `@图片N` 对应，空数组时服务端按 `max_images` 自动合成默认槽位）。

## 平台 AI 对话框组件配置（企业版 V168 / 社区版 V169）

| 表 | 关键字段及约束 |
| --- | --- |
| `platform_creation_composer_configs` | `module_key`（最长 32，主键，限定 `image`/`video`/`homepage`）、`default_creation_mode`（最长 16，默认 `'agent'`，限定 `agent`/`chat`，隐藏模式切换按钮时强制生效）、`items_json`（`JSONB`，默认 `'[]'::jsonb`，保存组件 `{ componentKey, enabled, sortOrder }` 有序列表）、`created_at`/`updated_at` |

后台入口为「界面管理 · AI对话框」，按图片页（`image`）、视频页（`video`）、首页（`homepage`）独立配置并保存。公开读取走 `GET /api/v1/platform/listCreationComposerConfigs`，未登录及全部团队空间均可读取，缺失模块或组件按默认全开补齐；平台管理员保存走 `POST /api/v1/admin/platform/saveCreationComposerConfig`，仅平台空间的全局管理员可修改。

## 平台首页欢迎词扩展字段（企业版 V169 / 社区版 V170）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `platform_site_settings` | `homepage_greeting_text` | `VARCHAR(80)` | 首页欢迎词自定义文案（最多 80 字，为空时沿用系统默认多语言欢迎词） |
| `platform_site_settings` | `homepage_greeting_show_logo` | `BOOLEAN NOT NULL DEFAULT TRUE` | 首页欢迎词左侧是否显示站点品牌 Logo |
| `platform_site_settings` | `homepage_greeting_spans` | `JSONB NOT NULL DEFAULT '[]'::jsonb` | 首页欢迎词分段字体配置数组，元素含 `start`、`end`、`fontKey` |

后台入口为「界面管理 · 首页欢迎词」。读取沿用公开接口 `GET /api/v1/platform/getSiteSettings`，平台管理员保存走 `POST /api/v1/admin/platform/saveHomepageGreetingSettings`（仅平台空间的全局管理员可修改）。

## 平台对话框上方动效扩展字段（企业版 V170 / 社区版 V171）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `platform_site_settings` | `composer_effect_enabled` | `BOOLEAN NOT NULL DEFAULT FALSE` | 对话框上方动效总开关：true 开启、false 关闭（默认关闭） |
| `platform_site_settings` | `composer_effect_theme` | `VARCHAR(32) NOT NULL DEFAULT 'snow'` | 预设主题：`snow`（雪花）、`firecracker`（爆竹礼炮）、`flower`（鲜花花瓣）、`leaf`（秋日落叶）、`confetti`（彩纸屑庆典）、`apple`（平安果/下苹果）、`christmas`（圣诞欢庆） |
| `platform_site_settings` | `composer_effect_density` | `INTEGER NOT NULL DEFAULT 60` | 飘落密度（`20`–`100`，默认 `60`） |
| `platform_site_settings` | `composer_effect_pile_height` | `INTEGER NOT NULL DEFAULT 16` | 底部堆积高度像素（`0`–`28`，`0` 表示不堆积，默认 `16`） |
| `platform_site_settings` | `composer_effect_cascade_enabled` | `BOOLEAN NOT NULL DEFAULT FALSE` | 首页对话框动效是否开启向下流淌效果：`true` 沿输入框与下方卡片外沿流淌飘落、`false` 仅在对话框上方展示（默认关闭；V176 / 社区版 V177） |

后台入口为「界面管理 · 对话框上方动效」。读取沿用公开接口 `GET /api/v1/platform/getSiteSettings`，平台管理员保存走 `POST /api/v1/admin/platform/saveComposerEffectSettings`（仅平台空间的全局管理员可修改）。

## 管理员重置临时密码与强制改密标记（V171 / 社区版 V172）

| 表 | 新增字段 | 类型 | 说明 |
| --- | --- | --- | --- |
| `users` | `must_change_password` | `BOOLEAN NOT NULL DEFAULT FALSE` | 是否需要在下次登录后强制修改密码；管理员/团队重置为临时密码后置为 `TRUE` 并递增 `token_version`，用户完成强制改密或通过邮件重置链接改密后置为 `FALSE` |
