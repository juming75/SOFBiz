# 增长域（growth）契约与数据模型冻结

> 对应规格：[.trae/specs/medusa-growth/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/spec.md)（Task 1 冻结产物）。
> 错误码统一登记在 [contracts/errors/error-codes.md](../errors/error-codes.md)（growth 独立码段，不与 OFBiz/直播既有码冲突）。

## 1. 数据归属与系统边界

- **归属**：增长域数据（内容、RFQ 线索、第一方事件、直播切片、助手会话/消息）全部由 Medusa 自定义模块 `growth` 持有，表前缀 `growth_`，模块名 `growth`（注册于 `medusa/apps/backend/medusa-config.ts`）。
- **权威边界**：OFBiz 仍是订单、库存、商品成本与直播场次/回放的权威；Medusa 仍是商品、购物车、结账、订单与直播归因的权威。
- **跨系统**：growth 模块不直连 OFBiz 数据库、不新增/修改 OFBiz REST 或 OpenAPI 契约；本期**不修改 OFBiz 契约**，无需触发 `check_consistency.py`（若后续切片/线索需要回写 OFBiz，须先补契约并过一致性检查）。
- **直播边界**：切片只引用直播场次 ID 与 `recordingUrl`（来自既有 T45 回放元数据），不修改直播场次、回放元数据、归因表（`live_order_attribution`）语义；与直播归因仅在同一 `liveSessionId`/`visitorId` 维度做只读关联统计。
- **M3-A 拆单边界**：RFQ 只是线索采集与跟进，不生成报价单、合同、支付或 OFBiz 订单，不参与多店拆单；正式 B2B 报价/合同/账期留给 M3-B/M3-C。

## 2. 数据模型（Medusa `growth` 模块）

> 迁移：`medusa/apps/backend/src/modules/growth/migrations/Migration20261226180000.ts`，只新增表/索引，不重写历史迁移，不含 DROP/DELETE 既有表。

### 2.1 `growth_content`（SEO 内容：指南/案例/FAQ）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa 生成 ID（前缀 `gcont_`） |
| `slug` | text | 唯一（`deleted_at IS NULL` 部分唯一索引） | URL 标识，`^[a-z0-9][a-z0-9-]{1,79}$` |
| `type` | text | `GUIDE` / `CASE` / `FAQ` | 内容类型 |
| `title` | text | 非空 | 标题 |
| `excerpt` | text | 可空 | 摘要（列表/OG 描述） |
| `body` | text | 非空 | 受控 Markdown 子集正文（渲染前清洗） |
| `status` | text | `DRAFT` / `PUBLISHED`，默认 `DRAFT` | 发布状态 |
| `seo_title` | text | 可空 | SEO 标题（缺省用 title） |
| `seo_description` | text | 可空 | SEO 描述（缺省用 excerpt） |
| `keywords` | jsonb | 可空（string[]） | 关键词 |
| `related_product_ids` | jsonb | 可空（string[]） | 关联商品 ID |
| `faq` | jsonb | 可空（`{question,answer}[]`） | FAQ 结构化数据源 |
| `published_at` | timestamptz | 可空 | 首次发布时间 |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`slug` 唯一、`status`、`type`、`published_at`、`deleted_at`。

### 2.2 `growth_rfq`（询价线索）

> `items` 采用 JSON 数组（`{product_id?, title?, quantity?, note?}[]`）替代独立明细表，避免 P0 阶段多表事务；单条上限 20 项，由校验函数保证。

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa ID（前缀 `grfq_`） |
| `reference` | text | 唯一 | 可读受理编号 `RFQ-YYYYMMDD-XXXXXX` |
| `name` | text | 非空 | 联系人姓名 |
| `phone` | text | 可空 | 手机号（响应/日志按最小化脱敏） |
| `email` | text | 可空 | 邮箱（同上） |
| `company` | text | 可空 | 公司 |
| `message` | text | 非空 | 需求描述（≤2000 字符） |
| `items` | jsonb | 可空 | 意向商品/数量数组 |
| `delivery_date` | text | 可空 | 期望交期（`YYYY-MM-DD` 或可读文本，≤64） |
| `source` | text | `product`/`content`/`clip`/`assistant`/`quote`，默认 `quote` | 来源渠道 |
| `source_ref` | text | 可空 | 来源对象 ID（商品/内容/切片/会话） |
| `consent` | boolean | 默认 false，必须为 true | 隐私同意留痕 |
| `utm` | jsonb | 可空（`{source?,medium?,campaign?,term?,content?}`） | 归因参数 |
| `visitor_id` | text | 可空 | 匿名访客 ID（非个人信息） |
| `status` | text | `NEW`/`CONTACTED`/`QUALIFIED`/`CLOSED`，默认 `NEW` | 线索状态 |
| `notes` | jsonb | 可空（`{at,by,text}[]`） | 跟进备注（追加，原子） |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`reference` 唯一、`status`、`source`、`created_at`、`deleted_at`。保留策略：线索长期保留（运营跟进依据），删除走软删除。

### 2.3 `growth_event`（第一方事件）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa ID（前缀 `gevt_`） |
| `event_name` | text | 非空，白名单校验 | 见 §6 事件白名单 |
| `visitor_id` | text | 非空（匿名） | 匿名访客 ID，仅 `^[A-Za-z0-9_-]{8,64}$` |
| `session_id` | text | 可空 | 会话 ID（匿名） |
| `path` | text | 非空 | 站内路径（必须以 `/` 开头，≤512） |
| `referrer` | text | 可空 | 来源（仅 host 或 `http(s)://`，≤512） |
| `utm_source` / `utm_medium` / `utm_campaign` / `utm_term` / `utm_content` | text | 可空 | UTM（≤128 每项） |
| `object_type` | text | 可空（`product`/`content`/`clip`/`live`/`rfq`/`assistant`） | 关联对象类型 |
| `object_id` | text | 可空（≤128） | 关联对象 ID |
| `metadata` | jsonb | 可空 | 白名单键（如 `query` 搜索词、`duration_ms`），禁止个人敏感信息 |
| `occurred_at` | timestamptz | 非空 | 客户端事件时间（服务端校验偏差 ≤24h） |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`event_name`、`created_at`、`visitor_id`、`deleted_at`。保留策略：默认保留 180 天，超期由清理脚本删除/匿名化（`scripts` 说明见 §8）；不存手机号/邮箱/身份证等明文。

### 2.4 `growth_clip`（直播切片）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa ID（前缀 `gclip_`） |
| `live_session_id` | text | 非空，索引 | 关联直播场次 ID（`CarpaiLiveSession`） |
| `title` | text | 非空（≤160） | 切片标题 |
| `caption` | text | 可空（≤2000） | 社媒文案 |
| `hashtags` | jsonb | 可空（string[]，每项 ≤64，≤20 个） | 话题标签 |
| `start_sec` | integer | 非空，`>= 0` | 片段起点（秒） |
| `end_sec` | integer | 非空，`> start_sec` | 片段终点（秒） |
| `recording_url` | text | 非空 | 录制/回放地址，仅 `http(s)://` 或站内 `/` 路径 |
| `cover_url` | text | 可空 | 封面地址，同上 URL 白名单 |
| `platforms` | jsonb | 可空（`douyin`/`shipinhao`/`xiaohongshu`/`bilibili`/`linkedin`/`other`） | 目标平台 |
| `product_ids` | jsonb | 可空（string[]，≤20） | CTA 关联商品 |
| `status` | text | `DRAFT`/`PUBLISHED`，默认 `DRAFT` | 发布状态 |
| `published_at` | timestamptz | 可空 | 发布时间 |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`live_session_id`、`status`、`published_at`、`deleted_at`。保留策略：长期保留（内容资产）。

### 2.5 `growth_assistant_conversation`（助手会话）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa ID（前缀 `gconv_`） |
| `visitor_id` | text | 非空（匿名，`^[A-Za-z0-9_-]{8,64}$`） | 匿名访客 ID |
| `context` | jsonb | 可空（`{path?,product_id?,source?}`） | 场景上下文（白名单键） |
| `provider` | text | 默认 `local` | 最近一次回答的 provider（`local`，预留 `mcp` 但不得伪造） |
| `degraded` | boolean | 默认 false | 是否降级 |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`visitor_id`、`created_at`、`deleted_at`。保留策略：90 天清理（内容已脱敏）。

### 2.6 `growth_assistant_message`（助手消息）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa ID（前缀 `gmsg_`） |
| `conversation_id` | text | 非空，索引 | 所属会话 ID |
| `role` | text | `USER`/`ASSISTANT` | 角色 |
| `content` | text | 非空 | 消息内容（落库前按 R-07 口径脱敏：手机号/身份证掩码） |
| `provider` | text | 可空（仅 ASSISTANT） | 实际 provider（`local`） |
| `model` | text | 可空 | 模型/规则标识 |
| `latency_ms` | integer | 可空 | 回答耗时 |
| `ai_generated` | boolean | 默认 false（ASSISTANT 恒 true） | AI 隐式标识（沿用 R-04） |
| `ai_label` | text | 可空 | 显式标识文案（默认 `本回答由 AI 生成，仅供参考`） |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`conversation_id`、`created_at`、`deleted_at`。

## 3. Store API（`/store/growth/*`，publishable key 鉴权，响应 `{ code, message }` 错误体）

| # | Method / Path | 请求 | 成功响应 | 错误码 | 限流/幂等 |
|---|---|---|---|---|---|
| S1 | `GET /store/growth/content` | query: `type?`(GUIDE/CASE/FAQ), `page?`(≥1), `limit?`(1–24, 默认 12) | `200 {items:[{id,slug,type,title,excerpt,seo_title,seo_description,keywords,faq,published_at,updated_at}], count, page, limit}` | 40003 | 读接口，无写限流 |
| S2 | `GET /store/growth/content/[slug]` | path: `slug` | `200 {content:{id,slug,type,title,excerpt,body,seo_title,seo_description,keywords,related_product_ids,faq,published_at,updated_at}}` | 40413 | 仅 `PUBLISHED`；DRAFT/不存在均 40413 |
| S3 | `POST /store/growth/rfq` | body: `{name(2–64,必填), phone?, email?, company?, message(5–2000,必填), items?([{product_id?,title?,quantity?,note?}]≤20), delivery_date?, source?(product/content/clip/assistant/quote), source_ref?, consent(true,必填), visitor_id?, utm?}`，phone/email 至少一项 | `201 {id, reference, status:"NEW", created_at}` | 40003, 42902 | 限流：同 IP+visitor 10 次/分钟（Redis ZSET 滑动窗口 `growth:rl:rfq:<sha256前24位>`，Redis 不可用时降级进程内滑窗，超限 429/42902）；同一 `visitor_id+message` 5 分钟内去重返回已有记录（200 + `deduplicated:true`） |
| S4 | `POST /store/growth/events` | body: `{events:[{event_name, visitor_id, path, occurred_at?, session_id?, referrer?, utm?, object_type?, object_id?, metadata?}]}`（1–20 条；单条也接受 `event_name` 顶层写法） | `200 {accepted, rejected, errors?:[{index, reason}]}` | 40003（全部非法/空批次）, 42902 | 限流：同 IP 60 次/分钟（Redis ZSET 滑动窗口 `growth:rl:events:<sha256前24位>`，降级同 S3）；事件名/字段白名单校验；超限批次整体 429 |
| S5 | `POST /store/growth/assistant/chat` | body: `{message(1–1000,必填), conversation_id?, visitor_id(必填), context?{path?,product_id?,source?}}` | `200 {conversation_id, provider:"local", degraded, ai_generated:true, ai_label, message:{id, role:"ASSISTANT", content, provider, model, latency_ms, ai_generated, ai_label}, suggested_actions?:[{type:"rfq",href,label}]}` | 40003, 40416（conversation_id 不存在）, 42902 | 限流：同 visitor 20 次/分钟（Redis ZSET 滑动窗口 `growth:rl:assistant:<sha256前24位>`，降级同 S3）；provider 无真实 MCP 时固定 `local` |
| S6 | `GET /store/growth/clips` | query: `live_session_id?`, `limit?`(1–24) | `200 {items:[{id,live_session_id,title,caption,hashtags,start_sec,end_sec,recording_url,cover_url,platforms,product_ids,published_at}], count}` | 40003 | 仅 `PUBLISHED` |
| S7 | `GET /store/growth/clips/[id]` | path: `id` | `200 {clip:{...同上}}` | 40414 | 仅 `PUBLISHED` |

## 4. Admin API（`/admin/growth/*`，Medusa Admin 会话鉴权；未认证由框架返回 401）

| # | Method / Path | 请求 | 成功响应 | 错误码 | 说明 |
|---|---|---|---|---|---|
| A1 | `GET /admin/growth/content` | query: `status?`, `type?`, `q?`, `page?`, `limit?` | `200 {items, count, page, limit}` | 40003 | 含 DRAFT |
| A2 | `POST /admin/growth/content` | body: 内容字段（slug/type/title/body 必填；excerpt/seo_*/keywords/related_product_ids/faq/status?） | `201 {content}` | 40003, 40907（slug 冲突） | 创建默认 DRAFT；status=PUBLISHED 时写 published_at |
| A3 | `GET /admin/growth/content/[id]` | path id | `200 {content}` | 40413 | |
| A4 | `PUT /admin/growth/content/[id]` | body: 可更新字段 | `200 {content}` | 40003, 40413, 40907 | 更新不改他人内容；slug 冲突 40907 |
| A5 | `DELETE /admin/growth/content/[id]` | path id | `200 {deleted:true}` | 40413 | 软删除 |
| A6 | `POST /admin/growth/content/[id]/publish` | - | `200 {content}` | 40413 | 幂等：已发布保持原 published_at |
| A7 | `POST /admin/growth/content/[id]/unpublish` | - | `200 {content}` | 40413 | 回到 DRAFT |
| A8 | `GET /admin/growth/rfq` | query: `status?`, `source?`, `from?`, `to?`, `page?`, `limit?` | `200 {items, count, page, limit}` | 40003 | 列表对 phone/email 脱敏展示 |
| A9 | `GET /admin/growth/rfq/[id]` | path id | `200 {rfq}` | 40415 | 完整字段（管理员可见） |
| A10 | `PATCH /admin/growth/rfq/[id]` | body: `{status?, note?}` | `200 {rfq}` | 40003, 40415, 40906 | 状态机 `NEW→CONTACTED→QUALIFIED→CLOSED` 及 `NEW/CONTACTED/QUALIFIED→CLOSED`；备注追加原子 |
| A11 | `GET /admin/growth/clips` | query: `status?`, `live_session_id?`, `page?`, `limit?` | `200 {items, count, page, limit}` | 40003 | 含 DRAFT |
| A12 | `POST /admin/growth/clips` | body: `{live_session_id, title, caption?, hashtags?, start_sec, end_sec, recording_url, cover_url?, platforms?, product_ids?}` | `201 {clip}` | 40003 | 校验区间/URL/字段 |
| A13 | `GET /admin/growth/clips/[id]` | path id | `200 {clip}` | 40414 | |
| A14 | `PUT /admin/growth/clips/[id]` | body: 可更新字段 | `200 {clip}` | 40003, 40414 | 重新校验区间/URL |
| A15 | `DELETE /admin/growth/clips/[id]` | path id | `200 {deleted:true}` | 40414 | 软删除 |
| A16 | `POST /admin/growth/clips/[id]/publish` | - | `200 {clip}` | 40414 | 幂等；写 published_at |
| A17 | `POST /admin/growth/clips/[id]/unpublish` | - | `200 {clip}` | 40414 | 回到 DRAFT |
| A18 | `GET /admin/growth/assistant/conversations` | query: `page?`, `limit?`, `visitor_id?` | `200 {items:[{id,visitor_id,context,provider,degraded,message_count,last_message_at,created_at}], count, page, limit}` | 40003 | 不返回密钥/内部配置 |
| A19 | `GET /admin/growth/assistant/conversations/[id]` | path id | `200 {conversation, messages:[...]}` | 40416 | 消息已脱敏 |
| A20 | `GET /admin/growth/overview` | query: `days?`(1–90, 默认 7) | `200 {range:{days,from,to}, events:{total,byName,byDay,topUtmSources}, rfq:{total,byStatus,bySource}, content:{total,published,draft}, assistant:{conversations,messages,degraded}, clips:{total,published}, liveAttribution?:{...}}` | 40003 | 空数据返回 0/空数组，不伪造 |

## 5. 错误码（已登记至 `contracts/errors/error-codes.md` §2.3）

| HTTP | code | 场景 |
|---|---|---|
| 400 | `40003` | growth 请求参数非法（字段缺失/格式/长度/枚举/区间/URL 不合法/同意标记缺失） |
| 404 | `40413` | 增长内容不存在或未发布 |
| 404 | `40414` | 增长切片不存在或未发布 |
| 404 | `40415` | RFQ 线索不存在 |
| 404 | `40416` | 助手会话不存在 |
| 409 | `40906` | RFQ 状态迁移非法 |
| 409 | `40907` | 增长内容 slug 冲突 |
| 429 | `42902` | 增长写接口触发限流 |
| 500 | `50001` | 复用既有未捕获异常码（message 带 growth 上下文，不泄露 SQL/堆栈） |

## 6. 事件白名单与隐私口径

- 允许事件名：`page_view`、`product_view`、`search`、`content_view`、`rfq_submit`、`assistant_chat`、`clip_view`、`live_view`。
- `metadata` 允许键：`query`（≤128）、`duration_ms`（0–3600000）、`position`、`result_count`、`type`、`product_id`、`content_id`、`clip_id`、`live_session_id`、`source`；其余键丢弃。
- 禁止字段：手机号、邮箱、身份证、姓名、地址、任何 `password`/`token`/`cookie`/`authorization` 键；服务端按正则兜底剥离 `metadata` 中的敏感键与值。
- 同意控制：storefront 端非必要追踪（`page_view`/`product_view`/`search`/`content_view`/`clip_view`/`live_view`）仅在同意状态为 `granted` 时发送；`rfq_submit` 由 RFQ 提交动作在用户同意后触发。

## 7. 助手 Provider 抽象与合规口径

- 抽象：`GrowthAssistantProvider` 接口 `{ name: "local" | "mcp"; answer(input): Promise<{content, model, degraded, references?}> }`。
- 默认 `local`：基于 Medusa 商品查询（关键词匹配标题/描述/handle）+ 规则模板回答；涉及价格/库存/交期时只引用可验证字段或提示“以询价/下单为准”；不编造认证/参数。
- MCP：预留 `GrowthAssistantProvider` 工厂，只有配置 `GROWTH_ASSISTANT_MCP_URL` 且真实可调用时才可返回 `provider="mcp"`；本期未接真实 MCP，固定返回 `provider="local"`，配置缺失/调用失败时 `degraded=true` 并回退 local，绝不伪造 `mcp`。
- AI 标识：每条 ASSISTANT 消息落库 `ai_generated=true`、`ai_label="本回答由 AI 生成，仅供参考"`，响应同字段返回。
- 脱敏：沿用 R-04/R-07 口径，USER/ASSISTANT 内容落库前手机号（11 位 `1[3-9]\d{9}`）与身份证（18 位）掩码；日志不输出完整消息与联系方式。

## 8. 种子、保留与清理

- 种子脚本：`medusa/apps/backend/src/scripts/seed-growth-content.ts`（`medusa exec`），按 slug 幂等写入 6 篇内容（2 指南/2 案例/2 FAQ），仅创建不存在的记录，不覆盖运营已编辑内容；可选创建 1 条示例切片（仅当指定 `--with-clip` 或 env `GROWTH_SEED_CLIP=1` 且存在直播场次时，默认不建，避免伪造直播数据）。
- 保留策略：`growth_event` 180 天、`growth_assistant_message`/`growth_assistant_conversation` 90 天、RFQ/内容/切片长期保留（软删除）；清理脚本 `medusa/apps/backend/src/scripts/cleanup-growth-data.ts`（按 env `GROWTH_EVENT_RETENTION_DAYS` / `GROWTH_ASSISTANT_RETENTION_DAYS` 软删除超期记录，默认 dry-run，`--apply` 才执行）。

## 9. 纯函数用例清单（Task 1 冻结，映射到实施任务）

| 用例组 | 用例 | 归属任务 | 测试文件 |
|---|---|---|---|
| SEO metadata/JSON-LD | canonical/OG/title 模板、Organization/WebSite/Product/Breadcrumb/Article/FAQPage/VideoObject 生成合法 JSON、缺省字段不编造 | Task 3/4/5/8 | `storefront/src/lib/__tests__/seo.test.mjs`（或等价 node 测试） |
| 筛选参数 | `page/limit/sort/q/collection` 非法值回退默认不 500；排序枚举校验 | Task 4 | `storefront/src/lib/__tests__/catalog-params.test.mjs` |
| Markdown 清洗 | `<script>`、`onerror`、`javascript:` 链接、原始 HTML 被剥离；白名单标签保留 | Task 5 | `storefront/src/lib/__tests__/markdown.test.mjs` |
| RFQ 校验/状态机 | 必填/长度/手机邮箱至少一项/consent 必填；状态合法迁移与非法跳转 | Task 2/6 | `backend/src/lib/__tests__/growth.unit.spec.ts` |
| 切片区间/URL | `startSec>=0`、`endSec>startSec`、URL 白名单（http/https/站内 `/`）、hashtags 上限 | Task 2/8 | `backend/src/lib/__tests__/growth.unit.spec.ts` |
| 事件白名单 | 允许事件/字段通过；非法事件/路径/visitor/敏感 metadata 被拒或剥离 | Task 2/9 | `backend/src/lib/__tests__/growth.unit.spec.ts` |
| 助手脱敏/标识/降级 | 手机号/身份证掩码、AI 标识字段、无 MCP 时 provider=local、超长输入拒绝 | Task 2/7 | `backend/src/lib/__tests__/growth.unit.spec.ts` |
| 限流 | 滑动窗口达到阈值返回 429/42902，窗口过期恢复；Redis 原子脚本结果解析、key 摘要脱敏、Redis 故障/未配置时降级进程内滑窗 | Task 2 / 上线门禁 | `backend/src/lib/__tests__/growth.unit.spec.ts` |
