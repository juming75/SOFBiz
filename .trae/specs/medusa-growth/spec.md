# 独立站收口基线与自动获客 P0 规格（Medusa 独立站 + 增长引擎）

## Overview

- **Summary**：本规格是 SOFBiz 在现有 Medusa 交易闭环、OFBiz ERP 桥接与 M14 直播频道之后的增长切片，目标是把 storefront 从“可下单的交易站”升级为“可被搜索、可承接线索、可自动获客、效果可衡量”的工业品独立站。
- **Purpose**：先补齐独立站转化与 SEO 基线，再叠加用户确认的三条获客渠道，优先级为：**SEO 内容/自然流量 > AI 导购/客服 + 询价 > 直播切片/社媒分发**。本期不替换 Medusa 结算与 OFBiz 订单/库存链路，不伪造外部 MCP、社交平台或邮件服务能力。
- **Target Users**：
  - 采购商/访客：搜索、浏览、咨询、提交询价单、观看直播回放与切片；
  - 销售/运营：查看并跟进 RFQ 线索、AI 对话线索、内容与切片效果；
  - 内容运营：管理指南/案例/FAQ 内容、从直播与问答沉淀内容；
  - 增长/管理员：查看自然流量、线索、内容、助手、切片的转化概览。

## Goals

1. **独立站收口基线**：补齐 `sitemap.ts`、`robots.ts`、canonical、Open Graph、JSON-LD、面包屑、集合/搜索/筛选、商品详情信任信息与相关推荐。
2. **SEO 内容中心**：建立 Medusa 侧内容模型与管理端，storefront 提供 `/guides` 与 `/guides/[slug]`（指南/案例/FAQ 类型），SSR/ISR、结构化数据、产品卡片与内链、纳入 sitemap。
3. **RFQ 询价线索**：storefront `/quote` 表单 + Store API + Admin 线索管理，支持从商品/直播/切片/助手带入上下文，限流、校验、同意留痕与线索状态流转。
4. **AI 导购/客服 P0**：storefront 独立站助手入口，基于 Medusa 商品与现有 CarpAI 本地 RAG/MCP 抽象回答，显式 AI 标识，记录对话并可转 RFQ/线索，管理端可查看。
5. **直播切片/社媒分发 P0**：基于现有直播场次/回放元数据创建切片记录，提供公开切片页（OG/视频片段/CTA）、社媒导出包（标题/文案/话题/封面/二维码），管理端可管理；外部平台自动发布连接器不在 P0 伪造。
6. **归因与增长看板**：第一方事件采集（页面/搜索/商品/直播/内容/助手/RFQ/切片）、UTM/referrer 捕获、同意控制，Admin 增长概览，关联现有直播归因链路。
7. **可重放验证**：单测、契约/构建检查、写型冒烟 `growth-smoke.cjs`、浏览器走查与 CI，全链路仅从 env 读取凭据。

## Non-Goals

- **不做完整 B2B 报价/合同/账期/审批/开票/批量导入**：这些属于既有平台蓝图 M3-B/M3-C 后续切片；本期 RFQ 仅做“线索采集与跟进”，不自动生成正式报价单或 OFBiz 订单。
- **不自动发布到视频号/抖音/小红书/B站/LinkedIn**：外部平台授权、资质与 API 未就绪；P0 只做公开切片页与可复制/下载的社媒导出包，预留 `DistributionConnector` 接口。
- **不实现完整邮件/短信/企微自动化旅程**：用户本期未选择该渠道；P0 仅提供可配置的线索通知 webhook（env 注入，失败不阻塞线索落库）。
- **不依赖真实 MCP**：T10 真实 MCP 仍为外部阻塞；助手 P0 使用现有本地 RAG/规则兜底与 provider 抽象，真实 MCP 接入后按同一接口切换并补证据，不伪造 `provider=mcp`。
- **不做程序化 SEO 批量页、多语言/多币种**：属于 Phase 2；本期不生成无真实内容的薄页。
- **不替换/绕过 Medusa 结账、订单、支付与 OFBiz 订单/库存链路**；不直接跨库写 OFBiz；不修改现有直播契约/错误码语义。
- 不提交真实密钥、`.env`、客户个人信息或未脱敏日志；不重置数据库。

## Background & Context

### 已有可复用基础

- **交易闭环**：Medusa 9000 + storefront 8123 已具备首页、商品列表/详情（`q` 搜索 + 分页）、购物车、结账、订单、账户、登录/注册与直播频道；`medusa/apps/storefront/src/app` 尚无 `sitemap.ts`、`robots.ts`、集合页、内容页、询价页、助手页或切片页。
- **多店交易**：M3-A 已完成四店混购、一次支付、按店拆单与 OFBiz 按店建单（见 [platform-m3-b2b/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/spec.md)）；RFQ/报价等已明确留给 M3-B/M3-C。
- **ERP 与数据边界**：Medusa 通过 REST 调用 OFBiz；订单/库存/售后以既有映射与幂等键为准（[contracts/mappings/core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md)）；错误码统一登记在 [contracts/errors/error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md)。
- **直播与合规**：M14 已上线直播/回放页、回放元数据回写、流健康监控、AI 隐式标识与隐私脱敏（[compliance-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/compliance-checklist.md)）；回放 `CarpaiLiveSession.recordingUrl/replayContentId` 可直接作为切片来源。
- **AI 抽象**：storefront 已有 `lib/live/agent`（local-rag/mcp provider、敏感词、AI 标识）与 OFBiz 机器人应答链路，可作为独立站助手的 provider 与合规基线。
- **品牌与配置**：`SITE_NAME/SITE_TAGLINE`、`NEXT_PUBLIC_SITE_URL`、Medusa publishable key 已存在；`layout.tsx` 仅有基础 title/description 模板。

### 当前基线注意事项

- 工作区存在并发会话（M3/M4/认证/直播）；实施前必须检查 `git status`，只修改/暂存本规格相关文件，不覆盖或回滚其他会话改动。
- 本地联调依赖 PostgreSQL 17、Redis 8、Medusa 9000、OFBiz 8089、storefront 8123；写型冒烟必须显式 `SMOKE_ALLOW_WRITES=1` 并清理临时数据。
- 生产模式 storefront 使用真实 OFBiz token（约 30 分钟过期）；本地走查注意 token 刷新与 Cookie Secure 配置，不将本地覆盖写入生产默认。

## Assumptions

- **A1 本期范围**：独立站收口基线 + 获客 P0 三条渠道（SEO 内容、AI 导购/RFQ、直播切片/社媒分发）；邮件/短信/企微自动化旅程、程序化 SEO、多语言/多币种留待后续。
- **A2 数据归属**：增长域（内容、RFQ/线索、事件、切片、助手会话）由 Medusa 新自定义模块 `growth` 持有；OFBiz 继续是订单/库存/商品成本权威；跨系统仅走既有 REST，不共享运行时数据库写入。
- **A3 内容形态**：`growth_content` 支持 `GUIDE/CASE/FAQ`，正文采用受控 Markdown 子集，服务端渲染前清洗；P0 先支持后台录入与种子内容，不接外部 CMS。
- **A4 助手边界**：独立站助手不直接承诺价格/库存；涉及价格、库存、交期时引用 Medusa/OFBiz 可读数据并提示以询价/下单为准；输出必须带 AI 标识并做敏感词/长度/限流处理。
- **A5 切片边界**：切片记录引用直播场次与 `recordingUrl`，播放通过 `#t=start,end` 或既有回放地址；P0 不做视频转码/剪辑文件生成，外部媒体处理服务接入后替换 `clipUrl`。
- **A6 事件与隐私**：第一方事件只存匿名 `visitorId/sessionId`、路径、UTM、对象 ID、耗时等，不存手机号/邮箱/身份证等明文；非必要追踪需用户同意，提供隐私说明页。
- **A7 环境与凭据**：所有站点 URL、通知 webhook、助手 provider 开关、管理员凭据均从 env 读取，无内置密钥；新增 Medusa migration 不重写已执行迁移。
- **A8 验收环境**：本机 PostgreSQL/Redis/Medusa/OFBiz/storefront + 单元测试与构建；外部平台发布、真实 MCP、商用媒体转码等不可用时标记 `blocked`，不得伪造通过。

## Functional Requirements

### FR-G1 独立站 SEO 技术基线

- 提供 `sitemap.ts` 与 `robots.ts`，覆盖首页、`/products`、商品详情、集合页、内容页、直播/回放/切片页；排除账户/结账/订单/后台路径。
- 全站统一 metadata 工具：title 模板、description、canonical、Open Graph/Twitter、`metadataBase` 使用 `NEXT_PUBLIC_SITE_URL`；关键页面提供 JSON-LD（`Organization`、`WebSite`、`Product/Offer`、`BreadcrumbList`、`Article/FAQPage`、`VideoObject`）。
- 商品、内容、直播回放/切片页具备可被爬虫直接读取的 SSR HTML 正文与内链；不以纯客户端渲染作为唯一内容来源。
- 页面支持 `noindex` 规则：账户、购物车、结账、订单、后台及未发布内容不得进入 sitemap。

### FR-G2 商品发现与详情转化

- `/products` 支持关键词 `q`、分类/集合、排序（新品/价格升/降/名称）、分页与服务端筛选参数校验；无效参数不得 500。
- 新增集合页 `/collections/[handle]`（若 Medusa 集合数据存在则消费；不存在时返回 404 或受控空态）并纳入 sitemap。
- 商品详情增强：面包屑、JSON-LD Product/Offer、MOQ/交期/认证/产地（优先读取商品 metadata，缺省不编造）、信任说明、相关推荐、直播/内容关联入口、询价 CTA。
- 所有列表/详情页保持现有加购/直播小黄车与多店拆单流程兼容。

### FR-G3 SEO 内容中心

- Medusa 新增 `growth_content` 模型与 Admin CRUD API；字段至少包含 `slug`、`type`（GUIDE/CASE/FAQ）、`title`、`excerpt`、`body`、`status`（DRAFT/PUBLISHED）、`seoTitle`、`seoDescription`、`keywords`、`relatedProductIds`、`faqJson`、`publishedAt`、`updatedAt`。
- Store API 仅返回 `PUBLISHED` 内容；支持列表分页、类型筛选、slug 详情。
- Storefront 新增 `/guides` 列表与 `/guides/[slug]` 详情（按类型展示指南/案例/FAQ），支持静态/增量缓存（ISR 或按发布状态 revalidate），生成 Article/FAQPage JSON-LD、目录/内链、关联商品卡片与 RFQ CTA；未发布 slug 返回 404。
- Admin 提供内容列表/新建/编辑/发布/下架页面或等价管理入口（Medusa Admin route），无权限不可访问。
- 提供幂等种子脚本写入至少 6 篇可发布示例内容（指南/案例/FAQ），不覆盖运营已编辑内容。

### FR-G4 RFQ 询价与线索管理

- Storefront 新增 `/quote` 询价页：支持姓名、联系方式（手机/邮箱至少一项）、公司、需求描述、意向商品/数量、交期、同意隐私说明；支持从商品/内容/切片/助手带参预填。
- Store API `POST /store/growth/rfq`：校验必填/长度/格式/同意标记，服务端记录 `source`（product/content/clip/assistant/quote）与 UTM；按 IP/访客限流；不暴露内部错误或 SQL；返回可读受理编号。
- 线索状态：`NEW → CONTACTED → QUALIFIED → CLOSED`；Admin API 支持列表（筛选状态/来源/时间）、详情、状态更新、备注；写操作需管理员认证。
- 可选线索通知 webhook：从 env 读取地址，异步/失败隔离，不阻塞线索落库；不内置真实 webhook secret。
- RFQ 不自动创建正式报价单、合同或 OFBiz 订单；与 M3-B 正式报价边界在文档中写明。

### FR-G5 AI 导购/客服助手 P0

- Storefront 提供全站可呼出的助手组件与独立 `/assistant` 页面（或等价入口），支持首页/商品/内容/直播场景上下文带入。
- Store API `POST /store/growth/assistant/chat`：输入校验、限流、会话 ID、消息落库；provider 抽象优先复用现有本地 RAG/规则（无真实 MCP 时明确返回 `provider=local`），预留 MCP 配置但不得伪造 `mcp`。
- 回答必须包含 AI 生成显式标识；服务端记录 provider/model/latency 与脱敏后的消息（沿用 R-04/R-07 合规口径）；涉及价格/库存时只引用可验证数据或提示以询价/下单为准。
- 支持“转询价”：助手识别到采购意向后展示 RFQ 入口并带入商品/摘要；不自动提交 RFQ。
- Admin API/页面可查看会话列表与消息摘要、provider/降级状态；不展示敏感配置或密钥。

### FR-G6 直播切片与社媒分发 P0

- Medusa 新增 `growth_clip` 模型：关联 `liveSessionId`、`title`、`caption`、`hashtags`、`startSec`、`endSec`、`recordingUrl`、`coverUrl`、`platforms`、`status`（DRAFT/PUBLISHED）、`publishedAt`。
- Admin API/页面支持从已有直播场次/回放创建、编辑、发布/下架切片；校验 `startSec>=0`、`endSec>startSec`、录制 URL 仅 `http(s)://` 或站内绝对路径。
- Storefront 新增公开切片页 `/live/[sessionId]/clips/[clipId]`：SSR 正文、OG/Twitter 元数据、VideoObject JSON-LD、视频/回放片段播放或链接、商品/直播 CTA、RFQ CTA；仅展示 PUBLISHED 且所属场次存在；纳入 sitemap；回放页与直播间提供切片入口（如有已发布切片）。
- 提供社媒导出包（标题、正文文案、hashtags、封面 URL、公开页 URL/二维码文本）供运营复制/下载；不实现外部平台自动发帖。
- 录制元数据仍以直播 T45 `recordingUrl/replayContentId` 为准；切片不修改直播场次/订单数据。

### FR-G7 埋点、归因与增长看板

- Storefront 增加轻量第一方追踪：`page_view`、`product_view`、`search`、`content_view`、`rfq_submit`、`assistant_chat`、`clip_view`、`live_view`（复用现有直播 track 能力），携带 `path`、`referrer`、`utm_*`、匿名 `visitorId`；禁止发送明文个人敏感信息。
- Store API `POST /store/growth/events` 批量/单条接收并做校验、限流、事件白名单；`visitorId` 生成/存储不依赖第三方 Cookie；非必要追踪遵循同意状态。
- Admin 增长概览 `/app/growth`（或等价路由）展示：事件趋势、RFQ 线索量与状态、内容发布/浏览、助手会话与降级、切片数量/浏览、UTM 来源 Top；数据为空时展示空态，不伪造数据。
- 事件保留策略与删除/匿名化说明写入文档；与直播归因链路可在同一线索/会话维度关联，但不修改直播订单归因表语义。

### FR-G8 隐私、合规与安全

- 提供隐私说明/ Cookie 提示（可复用现有合规文案），RFQ 与助手表单明确告知收集目的与同意；未成年人提示与 AI 标识沿用直播合规基线。
- 所有新 Store API 具备输入校验、长度限制、限流、错误脱敏；Admin API 需管理员认证；不返回密钥/内部 SQL/堆栈。
- Markdown/HTML 内容渲染前清洗，防 XSS；URL 字段仅允许 `http(s)://` 或站内路径；上传/封面仅引用可信 URL。
- 日志不输出密码、JWT、完整联系方式、身份证号；线索列表对手机号/邮箱按角色最小化展示并支持脱敏。

### FR-G9 契约、测试与交付

- 新 Medusa 模块模型变更提供 migration（只新增，不重写历史）；API/错误码登记到契约文档（必要时更新 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) 或 growth 独立错误域并保持不冲突）。
- 新增单元测试覆盖 SEO metadata/JSON-LD、筛选参数、内容渲染清洗、RFQ 校验/状态流转、助手限流/脱敏/AI 标识、切片区间/URL 校验、事件白名单；新增 `plugins/carpai-erp-bridge/smoke/growth-smoke.cjs`（env 注入、写保护、清理）。
- `medusa/apps/backend` 与 `storefront` 类型检查/构建通过；若涉及 OFBiz 契约改动必须通过 `check_consistency.py`；CI 增加对应 job/步骤。
- 交付文档：`spec.md`、`tasks.md`、`review.md`、`runbook`/验收记录；浏览器走查关键页面并归档截图/日志，不伪造外部依赖结果。

## Non-Functional Requirements

- **NFR-G-1 性能**：列表/详情/内容/切片页以 SSR/ISR 输出核心内容，避免为每个商品/内容页引入客户端瀑布；列表分页与 sitemap 生成设置上限与超时保护。
- **NFR-G-2 可访问性与 SEO**：语义化标题层级、图片 alt、可聚焦表单、按钮/错误提示可读；JSON-LD 通过本地校验；不生成无内容的 SEO 薄页。
- **NFR-G-3 安全**：所有写接口限流与幂等/去重；内容 XSS 清洗；URL/参数白名单；管理员鉴权；敏感信息脱敏；无硬编码密钥。
- **NFR-G-4 数据一致性**：Medusa growth 数据与订单/OFBiz 数据边界清晰；线索状态更新原子；助手/事件失败不影响商品/结账主链路。
- **NFR-G-5 兼容性**：不影响现有首页、商品、购物车、结账、订单、账户、直播与 M3/M4 多店拆单/售后；旧 API 行为保持。
- **NFR-G-6 可重放**：种子/冒烟可重复执行且清理；Run ID/脱敏输出；测试数据唯一前缀（如 `GROWTH-SMOKE-*`）。
- **NFR-G-7 迁移安全**：新增列/表可空或有默认值；唯一索引考虑重复数据；不删表/删列/重置数据。
- **NFR-G-8 可观测**：助手降级、通知失败、事件拒收、RFQ 校验失败可定位；不记录敏感内容。

## Constraints

- **Technical**：Medusa 2.23.1、Node 22、TypeScript、PostgreSQL 17、Next.js App Router；Medusa 自定义模块模型/迁移遵循现有 `medusa/apps/backend/src/modules` 约定；storefront 复用 `lib/data` 与 `lib/medusa`；PowerShell 5 下避免 POSIX 环境变量语法；Windows 下 Jest 使用 `node .../jest.js` + `TEST_TYPE=unit`。
- **Business**：RFQ 是线索而非正式报价；平台/店铺关系沿用 M3-A 拆单模型；内容需真实可核验，不虚构认证/参数；AI 输出需标注且不替代正式合同。
- **Dependencies**：本地 Medusa 9000、OFBiz 8089、PostgreSQL、Redis、storefront 8123 用于写型验证；真实 MCP、社媒发布 API、邮件/短信服务、媒体转码服务未就绪时标记 blocked；外部依赖不得伪造。

## Acceptance Criteria

### AC-G1：SEO 技术基线可被爬虫与分享消费

- **Given**：已发布商品、至少 1 个集合（如存在）、已发布内容与直播回放/切片。
- **When**：访问 `/sitemap.xml`、`/robots.txt`、商品详情、内容页、回放/切片页。
- **Then**：sitemap 包含公开可索引 URL 且排除账户/结账/订单/后台；robots 指向 sitemap；关键页 SSR HTML 含 title/description/canonical/OG 与对应 JSON-LD；未发布内容不泄露。
- **Pass Condition**：本地构建与 HTTP/HTML 断言通过；JSON-LD 解析为合法 JSON；无 500/未处理参数。
- **Evidence**：单测、构建输出、`growth-smoke.cjs` 断言、页面 HTML 摘录。

### AC-G2：商品发现与详情转化可用

- **Given**：商品数据包含关键词、分类/集合与 metadata。
- **When**：在 `/products` 搜索/排序/筛选/翻页，访问集合页与商品详情。
- **Then**：结果与总数一致、参数非法有受控响应；详情页展示面包屑、结构化数据、MOQ/交期/认证（有则显示）、相关推荐与 RFQ CTA；现有加购/直播小黄车不被破坏。
- **Pass Condition**：列表/详情 SSR 与浏览器走查通过；相关单测通过；M3/M4 关键冒烟不回归。
- **Evidence**：单测、浏览器截图、冒烟日志。

### AC-G3：内容中心可发布、可索引、可转化

- **Given**：管理员创建 GUIDE/CASE/FAQ 内容并发布。
- **When**：访问 `/guides`、`/guides/[slug]` 与 sitemap；尝试访问草稿 slug。
- **Then**：公开列表/详情仅展示 PUBLISHED；正文清洗后渲染，含 JSON-LD、内链、关联商品与 RFQ CTA；草稿返回 404；sitemap 含已发布内容。
- **Pass Condition**：Admin CRUD 与 Store 读取冒烟通过；XSS 测试输入被清洗；构建通过。
- **Evidence**：Admin/Store API 响应、页面 HTML、单测、冒烟 Run ID。

### AC-G4：RFQ 线索可提交、可管理、可追溯来源

- **Given**：访客从商品/内容/切片/助手或 `/quote` 提交合法询价。
- **When**：提交 RFQ 并在 Admin 查看/更新状态；重复/超限/非法输入再试。
- **Then**：合法提交落库并返回受理编号，记录 source/UTM；Admin 可筛选、查看、流转状态与备注；非法输入 400 明确错误；超限 429；无明文敏感信息进入日志/事件。
- **Pass Condition**：写型冒烟覆盖正例/负例/限流/清理；Admin 鉴权失败 401/403；通知失败不影响落库。
- **Evidence**：冒烟日志、DB 只读核验、Admin API 响应。

### AC-G5：AI 助手可回答、可转询价、可审计

- **Given**：storefront 助手入口与商品/内容上下文。
- **When**：访客发起咨询，询问商品/价格/交期，并点击转询价。
- **Then**：回答带 AI 显式标识与 provider（本地兜底为 local），消息脱敏落库；超限/超长/敏感输入有受控响应；转询价带入上下文；Admin 可查看会话与降级信息。
- **Pass Condition**：单测覆盖限流/脱敏/标识/降级；浏览器或 API 冒烟通过；无真实 MCP 时不得出现 provider=mcp 虚假记录。
- **Evidence**：单测、冒烟、会话记录（脱敏）、浏览器截图。

### AC-G6：直播切片可创建、可分享、可追踪

- **Given**：存在已结束且有 `recordingUrl` 的直播场次。
- **When**：管理员创建并发布切片；访客访问公开切片页与导出包。
- **Then**：切片区间/URL 校验生效；公开页含 SSR 文案、OG、VideoObject JSON-LD、视频/回放片段与 CTA；导出包含标题/文案/hashtags/封面/公开 URL；草稿不可公开访问；不修改直播场次与订单。
- **Pass Condition**：Admin/Store API 冒烟通过；页面 HTML 断言通过；无效区间/URL 返回 400。
- **Evidence**：冒烟日志、页面 HTML/截图、DB 只读核验。

### AC-G7：增长看板与事件链路可验证

- **Given**：产生页面/商品/搜索/内容/助手/RFQ/切片/直播事件与线索。
- **When**：访问 Admin 增长概览并检查事件落库。
- **Then**：事件按白名单入库、非法事件被拒、UTM 来源可聚合；看板展示真实计数/空态；未同意状态不采集非必要事件（或按文档约定）。
- **Pass Condition**：单测 + 冒烟通过；看板无 500；无敏感字段入库；清理测试事件后计数可复现。
- **Evidence**：单测、冒烟、Admin 响应/截图、DB 查询。

### AC-G8：安全、合规与交付门禁

- **Given**：完成本期实现。
- **When**：执行类型检查、构建、单测、契约检查、写型冒烟与浏览器走查。
- **Then**：全部通过或外部依赖项明确 `blocked`；无硬编码密钥；无 XSS/未鉴权 Admin/敏感信息泄露；文档与任务清单回填真实证据。
- **Pass Condition**：命令退出码 0；`growth-smoke.cjs` 通过并清理；CI 配置更新；独立评审记录问题闭环。
- **Evidence**：命令输出、CI 文件、评审记录、证据归档。
