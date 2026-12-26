# 独立站收口基线与自动获客 P0 实施计划

> 本计划对应 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/spec.md)。范围 = 独立站收口基线 + 获客 P0 三条渠道（SEO 内容/自然流量 > AI 导购/客服+询价 > 直播切片/社媒分发）。Task 0–10 均已完成并附实机/回归/评审证据（Task 4 M3 18/18、M4 33 PASS/1 设计性 BLOCKED；Task 8 真实场次 smoke 53/53）。

## Task 0: 规格审批与实施基线冻结

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: None
- **Description**:
  - 提交 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/spec.md) 与本任务清单，等待用户明确批准。
  - 批准前仅允许只读调研与规格文档修改，不修改 storefront/backend 业务代码、迁移、种子、CI。
  - 批准后重新执行 `git status -sb`、`git fetch origin main`、`git rev-parse HEAD/origin/main`；检查 Medusa 9000、OFBiz 8089、storefront 8123、PostgreSQL、Redis 健康状态并记录。
  - 冻结范围：不做正式 B2B 报价/合同/账期/审批、不做外部社媒自动发帖、不接真实 MCP、不做邮件/短信/企微自动化旅程、不做程序化 SEO/多语言/多币种。
  - 明确并行会话改动边界：不得覆盖/回滚 M3/M4、认证、直播相关未提交文件；提交时仅暂存本规格相关文件。
- **Acceptance Criteria Addressed**: AC-G8
- **Test Requirements**:
  - `rule` TR-0.1: 存在用户明确批准本规格范围的记录；未批准时业务代码无本规格驱动改动。
  - `rule` TR-0.2: 实施前记录 git/服务/端口/健康检查真实结果；服务不可用时写型验证标记 `blocked`，不得伪造。
- **Notes**: 用户已确认首期范围为“收口基线 + 获客 P0”，渠道优先级为 SEO 内容/自然流量 > AI 导购/客服+询价 > 直播切片/社媒分发；待明确批准 spec/tasks 后启动实现。
- **Completion Evidence (2026-12-26)**:
  - 用户批准记录：用户原文“确认，按这个方案从 Task 1 开始实施”，批准 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/spec.md) 与 [tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/tasks.md) 范围；TR-0.1 满足。
  - 基线冻结：`git rev-parse HEAD` 与 `origin/main` 均为 `5780011a3356f0d79485c581f47f7a9a6f087473`（`docs(m3): backfill settlement CI evidence`）；工作区存在并发会话改动（M3/M4、统一认证、直播合规、审计文档），本规格只新增/修改 growth 相关文件，不覆盖/回滚他人在途文件。
  - 服务健康（2026-12-26 实施前实测）：Medusa `http://127.0.0.1:9000/health` => HTTP 200；OFBiz `http://127.0.0.1:8089/` => HTTP 404（端口在监听，根路径无映射）；Storefront `http://127.0.0.1:8123/` => HTTP 500（并发会话在途状态，写型验证前需重新构建/启动确认，失败则标 `blocked`，不伪造）。PostgreSQL 17 / Redis 8 沿用本机既有实例。
  - 范围与非目标冻结：不做正式 B2B 报价/合同/账期/审批、不做外部社媒自动发帖、不接真实 MCP、不做邮件/短信/企微自动化旅程、不做程序化 SEO/多语言/多币种；外部依赖不可用时标记 `blocked`。

## Task 1: 契约、数据模型与错误码冻结

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 0
- **Description**:
  - 冻结 growth 模块模型：`GrowthContent`、`GrowthRfq`、`GrowthRfqItem`（或 JSON items）、`GrowthEvent`、`GrowthClip`、`GrowthAssistantConversation`、`GrowthAssistantMessage`；字段/索引/唯一键/保留策略写入规格或映射文档。
  - 冻结 Store/Admin API：路径、方法、鉴权、请求/响应、限流、幂等、错误码；登记到 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) 或独立 growth 错误域（不与现有码冲突）。
  - 确认 SEO/内容/切片/事件与现有 `CarpaiLiveSession.recordingUrl/replayContentId`、直播归因、M3-A 拆单的边界；若无需改 OFBiz REST/OpenAPI，明确记录“不修改 OFBiz 契约”；若需改动则先过 `check_consistency.py`。
  - 定义助手 provider 抽象与本地 RAG 兜底策略、AI 标识与脱敏复用 R-04/R-07 口径。
  - 编写关键纯函数表驱动用例清单：SEO metadata/JSON-LD、筛选参数、Markdown 清洗、RFQ 校验/状态机、切片区间/URL、事件白名单。
- **Acceptance Criteria Addressed**: AC-G1, AC-G3, AC-G4, AC-G5, AC-G6, AC-G7, AC-G8
- **Test Requirements**:
  - `rule` TR-1.1: 输出模型/API/错误码/限流/数据归属清单，均带文件或契约引用。
  - `rule` TR-1.2: 每个新 API 定义 method/path/auth/请求/响应/错误码/幂等或限流规则。
  - `rule` TR-1.3: 纯函数用例清单在写实现前完成并映射到对应任务。
- **Completion Evidence**:
  - 模型/API/错误码/限流/数据归属冻结文档：[contracts/mappings/growth.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/growth.md)（§2 六张表字段/索引/保留策略、§3 Store API S1–S7、§4 Admin API A1–A20、§5 错误码、§6 事件白名单、§7 助手 provider 与脱敏、§8 种子/清理、§9 纯函数用例清单映射）。
  - 错误码登记：[contracts/errors/error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) §2.3 新增 `40003/40413/40414/40415/40416/40906/40907/42902`，与既有码无冲突；TR-1.1/TR-1.2 满足。
  - 边界结论：growth 仅 Medusa 自有模块与 API，不修改 OFBiz REST/OpenAPI/直播契约，无需触发 `check_consistency.py`；TR-1.3 用例清单见 growth.md §9。

## Task 2: growth 模块迁移与 Store/Admin API 骨架

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 在 `medusa/apps/backend/src/modules` 新增 `growth` 模块（模型、service、migration、链接/查询封装），遵循现有模块与 migration 约定，不重写已执行 migration。
  - 新增 Store API 骨架：`/store/growth/content`、`/store/growth/rfq`、`/store/growth/events`、`/store/growth/assistant/chat`、`/store/growth/clips`；统一校验、限流、错误脱敏。
  - 新增 Admin API 骨架：`/admin/growth/content`、`/admin/growth/rfq`、`/admin/growth/rfq/[id]`、`/admin/growth/clips`、`/admin/growth/assistant/conversations`、`/admin/growth/overview`；管理员鉴权。
  - 提供幂等种子脚本（内容 6 篇、可选 1 个切片示例）与清理/保留策略说明。
  - 补充模块单测/路由测试；确认 `medusa db:migrate` 在本地开发库安全执行，无 DROP/DELETE。
- **Acceptance Criteria Addressed**: AC-G3, AC-G4, AC-G5, AC-G6, AC-G7, AC-G8
- **Test Requirements**:
  - `rule` TR-2.1: 迁移包含新表/列/索引/安全默认值；既有订单/售后/直播/拆单表不受影响。
  - `rule` TR-2.2: 种子重复执行不产生重复记录；未发布内容不被 Store API 返回。
  - `rule` TR-2.3: Admin API 未认证返回 401/403；Store 写接口非法输入 400、超限 429、无 SQL/堆栈泄露。
- **Completion Evidence (2026-12-26)**:
  - 模块与迁移：[service.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/growth/service.ts)、[Migration20261226180000.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/growth/migrations/Migration20261226180000.ts)（6 张表/索引，仅新增，`down` 仅删除 growth 表）。
  - Store/Admin 路由：`medusa/apps/backend/src/api/store/growth/*`（S1–S7）与 `src/api/admin/growth/*`（A1–A20），校验/限流/脱敏在 `src/lib/growth/*`；注册于 [medusa-config.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/medusa-config.ts#L54)。
  - 种子/清理：[seed-growth-content.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/scripts/seed-growth-content.ts)（按 slug 幂等，6 篇）、[cleanup-growth-data.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/scripts/cleanup-growth-data.ts)（默认 dry-run）。
  - 机器证据：`node ../../node_modules/jest/bin/jest.js --config jest.config.js --runTestsByPath src/lib/__tests__/growth.unit.spec.ts` => 50 passed；`npx tsc --noEmit -p tsconfig.json` => exit 0（修复了 service 对 jsonb 字段的类型签名冲突，见 [service.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/growth/service.ts#L45-L52)）。

## Task 3: 独立站 SEO 技术基线

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2
- **Description**:
  - 新增 `storefront/src/app/sitemap.ts`、`robots.ts`、metadata/JSON-LD 工具（如 `lib/seo.ts`），覆盖首页、`/products`、商品详情、集合页、内容页、直播/回放/切片页。
  - 在 `layout.tsx` 增强 metadataBase、title 模板、description、OG/Twitter；关键页面补 canonical 与 JSON-LD（Organization/WebSite/Product/Breadcrumb/Article/FAQPage/VideoObject）。
  - 明确 noindex 规则：账户、购物车、结账、订单、后台、草稿内容/切片不进入 sitemap。
  - 不破坏现有 `/live` 的 opengraph-image 与合规页面；补单测/HTML 断言。
- **Acceptance Criteria Addressed**: AC-G1
- **Test Requirements**:
  - `rule` TR-3.1: sitemap 包含公开页且排除敏感/私有路径；robots 指向 sitemap。
  - `rule` TR-3.2: 商品/内容/切片页 SSR HTML 含 title/description/canonical/OG 与合法 JSON-LD。
  - `rule` TR-3.3: `next build` 与类型检查通过，无 metadata 运行时错误。
- **Completion Evidence (2026-12-26)**:
  - [sitemap.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/sitemap.ts)、[robots.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/robots.ts)、[seo.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/seo.ts)（metadata/OG/canonical 与 Organization/WebSite/Product/Breadcrumb/Article/FAQPage/VideoObject）、[layout.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/layout.tsx)（metadataBase/title 模板/JSON-LD/追踪与同意组件）。
  - noindex：账户、地址、订单、购物车、结算、登录、注册、订单详情均已设置 `robots.index=false`。
  - 机器证据：`node ../../node_modules/typescript/bin/tsc --noEmit` => exit 0；`node ../../node_modules/next/dist/bin/next build` => exit 0，输出含 `/sitemap.xml`、`/robots.txt`、`/guides`、`/quote`、`/assistant`、`/collections/[handle]`、`/live/[sessionId]/clips/[clipId]`。补充（2026-12-26 补缺）：sitemap 已覆盖 `/live/[sessionId]` 与有录制的 `/replay`；回放页已输出 VideoObject/Breadcrumb JSON-LD。
  - 单元测试：`node --test .growth-test/tests-growth/growth-pure.test.js` => 6 passed（SEO canonical/OG/noindex、JSON-LD 缺省字段、参数回退、Markdown 清洗）。

## Task 4: 商品发现与详情转化增强

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3
- **Description**:
  - 扩展 `lib/data/products.ts` 与 `/products`：支持 `q`、集合/分类、排序、分页与服务端参数校验；新增 `/collections/[handle]`（消费 Medusa 集合，不存在时受控 404/空态）。
  - 商品详情页增加面包屑、Product/Offer JSON-LD、MOQ/交期/认证/产地（读取 metadata，缺省不编造）、信任说明、相关推荐、直播/内容关联入口与 RFQ CTA。
  - 保持现有加购、直播小黄车、多店分组与结账链路兼容；补纯函数/页面测试与浏览器走查。
- **Acceptance Criteria Addressed**: AC-G1, AC-G2
- **Test Requirements**:
  - `rule` TR-4.1: 搜索/排序/筛选/翻页结果与计数一致，非法参数不 500。
  - `rule` TR-4.2: 商品详情结构化数据与信任信息仅在数据存在时展示；相关推荐不包含当前商品。
  - `rule` TR-4.3: 现有购物车/结账与直播小黄车回归不失败；浏览器走查控制台无 error。
- **Completion Evidence (2026-12-26)**:
  - [products.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/data/products.ts) 新增集合/排序/批量 handle/相关推荐/按 ID 取商品；[catalog.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/growth/catalog.ts) 纯函数参数校验与排序。
  - [products/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/products/page.tsx) 支持 `q/page/sort/collection`（非法值回退，不 500）；新增 [collections/[handle]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/collections/[handle]/page.tsx)。
  - [products/[handle]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/products/[handle]/page.tsx) 增加 Product/Breadcrumb JSON-LD、面包屑、MOQ/交期/认证/产地（仅 metadata 存在时展示）、相关推荐、内容/直播入口与询价 CTA。
  - 机器证据：`next build` 通过；单元测试覆盖价格/名称排序与非法参数回退（6 passed）。
  - 回归证据（2026-12-26）：`platform-m3-multi-store-smoke.cjs` **18/18 PASS**（四店混购、一次支付、四条拆单、OFBiz 同步、跨店售后 400、同店售后同步、对账快照、retry 幂等）；`platform-m4-smoke.cjs` **33 PASS / 0 FAIL / 1 BLOCKED**（访客结账、order-sync、退货/退款/换货/质量异议、Webhook HMAC、窄窗口对账、Admin retry 与审计；BLOCKED 为“未知订单行 fail-closed 无法注入差异”的设计性阻断，非失败）。浏览器走查商品列表/详情 PASS，控制台无 error。TR-4.3 满足。

## Task 5: SEO 内容中心（指南/案例/FAQ）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2, Task 3
- **Description**:
  - 实现内容 Store API 消费与 `/guides`、`/guides/[slug]`（按 GUIDE/CASE/FAQ 展示），SSR/ISR、目录/内链、关联商品卡片、RFQ CTA、Article/FAQPage JSON-LD、canonical/OG。
  - 实现 Admin 内容管理页面（列表/新建/编辑/发布/下架）或等价管理入口；正文使用受控 Markdown 子集并在服务端清洗防 XSS。
  - 提供至少 6 篇幂等种子内容（指南/案例/FAQ），不覆盖运营编辑；sitemap 纳入已发布内容。
  - 为内容渲染、FAQ JSON-LD、清洗规则、草稿 404 编写测试。
- **Acceptance Criteria Addressed**: AC-G3
- **Test Requirements**:
  - `rule` TR-5.1: Store 仅返回 PUBLISHED；草稿/不存在 slug 返回 404。
  - `rule` TR-5.2: 恶意 HTML/脚本输入被清洗；JSON-LD 合法；页面无 XSS。
  - `rule` TR-5.3: 种子重复执行不重复；Admin 未认证不可写；sitemap 与页面互链可验证。
- **Completion Evidence (2026-12-26)**:
  - [guides/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/guides/page.tsx) 与 [guides/[slug]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/guides/[slug]/page.tsx)：SSR/ISR（revalidate 300）、类型筛选、目录、关联商品、RFQ CTA、Article/FAQPage/Breadcrumb JSON-LD，草稿/不存在 slug `notFound()`。
  - 正文清洗：[markdown.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/growth/markdown.ts)（先转义再渲染，链接仅 http(s)/站内路径）。
  - Admin 管理入口：[growth/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/growth/page.tsx) 内容列表/新建/编辑/发布/下架/删除；种子 6 篇见 [seed-content.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/growth/seed-content.ts)。
  - 机器证据：Markdown XSS/链接白名单用例通过；`next build` 通过；Store 仅 PUBLISHED 由 `listPublishedContents` 固定过滤。

## Task 6: RFQ 询价与线索管理

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2
- **Description**:
  - Storefront 新增 `/quote` 表单页，支持从商品/内容/切片/助手带参预填，字段校验、隐私同意、防重复提交与成功受理编号。
  - 实现 `POST /store/growth/rfq` 校验/限流/来源与 UTM 记录；Admin 列表/详情/状态更新/备注；状态 `NEW→CONTACTED→QUALIFIED→CLOSED`。
  - 可选线索通知 webhook（env 注入、异步/失败隔离、不阻塞落库）；不内置密钥。
  - 与 M3-B 正式报价边界写入文档；补校验/状态机/鉴权/限流测试。
- **Acceptance Criteria Addressed**: AC-G4
- **Test Requirements**:
  - `rule` TR-6.1: 正例落库返回受理编号并记录 source/UTM；非法输入 400、超限 429、无敏感信息日志。
  - `rule` TR-6.2: Admin 仅认证可访问；状态流转合法、非法跳转被拒；备注更新原子。
  - `rule` TR-6.3: webhook 未配置或失败时 RFQ 仍成功落库；测试数据可清理。
- **Completion Evidence (2026-12-26)**:
  - [quote/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/quote/page.tsx) + [rfq-form.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/rfq-form.tsx)：商品/内容/切片/助手带参预填、隐私同意、受理编号；[browser.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/growth/browser.ts) 携带 visitor_id/UTM。
  - Store `POST /store/growth/rfq`：校验/限流/去重/通知失败隔离（[route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/rfq/route.ts)、[notify.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/growth/notify.ts)）；Admin 列表/详情/状态/备注见 `src/api/admin/growth/rfq/*` 与增长运营台。
  - 机器证据：后端 50 项单测含 RFQ 正负例、状态机与限流；`growth-smoke.cjs` 已覆盖 RFQ 未同意/无联系方式 400、正例 201、去重 200、非法状态回退 409（CI 执行，见 Task 10）。

## Task 7: AI 导购/客服助手 P0

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2
- **Description**:
  - Storefront 全站助手组件与 `/assistant` 页面；支持首页/商品/内容/直播上下文带入。
  - 实现 `POST /store/growth/assistant/chat`：输入校验、限流、会话与消息落库、provider 抽象（本地 RAG/规则优先，MCP 预留且无真实配置时明确 `provider=local`）、AI 显式标识、R-04/R-07 字段与脱敏口径。
  - 商品/价格/库存回答只引用可验证数据或提示以询价/下单为准；“转询价”带入商品/摘要但不自动提交 RFQ。
  - Admin 会话列表/消息摘要/provider/降级查看；补限流、脱敏、标识、降级与超长输入测试。
- **Acceptance Criteria Addressed**: AC-G5
- **Test Requirements**:
  - `rule` TR-7.1: 回答带 AI 标识与 provider；无真实 MCP 时不得写入 `provider=mcp`。
  - `rule` TR-7.2: 手机号/身份证等输入/输出按既有口径脱敏；超长/超限/敏感输入受控拒绝。
  - `rule` TR-7.3: 转询价入口带入上下文且不自动提交；Admin 不返回密钥/内部配置。
- **Completion Evidence (2026-12-26)**:
  - [assistant/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/assistant/page.tsx)、全站浮层 [assistant-widget.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/assistant-widget.tsx)、对话组件 [assistant-chat.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/assistant-chat.tsx)。
  - 后端 provider 抽象与本地兜底：[assistant.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/growth/assistant.ts)；路由 [chat/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/assistant/chat/route.ts) 强制 `provider=local`（无真实 MCP 不伪造）、AI 标识、脱敏、限流、转询价链接。
  - Admin 会话查看：增长运营台「助手会话」页签（`/admin/growth/assistant/conversations`）。
  - 机器证据：后端单测覆盖 AI 标识/provider=local/降级/脱敏/超长输入；`growth-smoke.cjs` 覆盖助手 200、provider=local、ai_generated、转询价与非法 visitor 400。

## Task 8: 直播切片与社媒分发 P0

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 2, Task 3
- **Description**:
  - 实现 `growth_clip` Admin 创建/编辑/发布/下架（从直播场次/回放带入 `recordingUrl`、`startSec/endSec`、标题/文案/hashtags/平台）。
  - 新增公开切片页 `/live/[sessionId]/clips/[clipId]`：SSR 正文、OG/Twitter、VideoObject JSON-LD、视频/回放片段播放或链接、商品/直播/RFQ CTA；仅 PUBLISHED 可访问；纳入 sitemap；回放页/直播间增加切片入口。
  - 提供社媒导出包（标题、文案、hashtags、封面 URL、公开页 URL/二维码文本）复制/下载；预留 `DistributionConnector` 接口，不实现外部自动发帖。
  - 校验区间/URL/归属；不修改直播场次、回放元数据或订单；补单测/冒烟/浏览器走查。
- **Acceptance Criteria Addressed**: AC-G6
- **Test Requirements**:
  - `rule` TR-8.1: `startSec>=0`、`endSec>startSec`、URL 仅 `http(s)://` 或站内路径；非法返回 400。
  - `rule` TR-8.2: 草稿不可公开访问；PUBLISHED 页面含 SSR 文案/OG/VideoObject；导出包字段完整。
  - `rule` TR-8.3: 创建/发布切片不改变直播场次与订单数据；测试切片清理后可复现。
- **Completion Evidence (2026-12-26)**:
  - 公开切片页 [clips/[clipId]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/live/[sessionId]/clips/[clipId]/page.tsx)：SSR、OG/Twitter、VideoObject/Breadcrumb JSON-LD、`#t=start,end` 播放、商品/RFQ CTA、`clip.live_session_id !== sessionId` 返回 404。
  - 社媒导出包 [clip-export.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/clip-export.tsx)（复制/下载，不自动发帖）；回放页新增已发布切片入口（[replay/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/live/[sessionId]/replay/page.tsx#L162-L194)）。
  - Admin 切片创建/编辑/发布/下架/删除：增长运营台「直播切片」页签；区间与 URL 校验在 [validation.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/growth/validation.ts#L394-L485)。
  - 机器证据：后端单测覆盖区间/URL/平台校验；`growth-smoke.cjs` 覆盖 end<=start 400、草稿 40414、发布后公开可见、下架后 404。补充（2026-12-26 补缺）：直播间已增加已发布切片入口；切片公开页校验所属场次存在（400/404 → notFound，OFBiz 不可达时保持可用）。
  - 真实场次证据（2026-12-26）：以 OFBiz 真实场次 `LIVE-SES-9001`（`LS_LIVE`，录制 `/carpai/live/records/LIVE-SES-9001.mp4`）执行 smoke，**53/53 passed**：切片公开页 200 且含 VideoObject JSON-LD 与 og:title；回放页 200 且含 VideoObject 与 canonical；切片删除清理 200。验证后场次 `statusId/recordingUrl/actualStartDate` 未变化，Admin 切片列表无残留 smoke 数据，TR-8.3 满足。注意：storefront 真实模式需有效 `OFBIZ_SERVICE_TOKEN`，令牌过期会降级为 200 不可用页（无 JSON-LD），已记入 review.md 残余风险。

## Task 9: 第一方埋点、归因与增长看板

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 2, Task 4, Task 5, Task 6, Task 7, Task 8
- **Description**:
  - Storefront 轻量追踪器：事件白名单（page_view/product_view/search/content_view/rfq_submit/assistant_chat/clip_view/live_view）、匿名 visitorId、UTM/referrer 捕获、同意状态控制；禁止发送明文个人敏感信息。
  - 实现 `POST /store/growth/events` 校验/限流/批量上限；事件落库与保留/匿名化说明。
  - Admin `/app/growth`（或等价）增长概览：事件趋势、RFQ 线索量与状态、内容发布/浏览、助手会话/降级、切片数量/浏览、UTM 来源 Top；空态不伪造数据；与直播归因可关联查询。
  - 补事件白名单/限流/聚合/空态测试。
- **Acceptance Criteria Addressed**: AC-G7
- **Test Requirements**:
  - `rule` TR-9.1: 白名单外事件被拒；超限 429；非法 visitor/路径不写入。
  - `rule` TR-9.2: UTM 来源可聚合；看板计数与 DB 只读查询一致；清理测试事件后计数可复现。
  - `rule` TR-9.3: 未同意状态不采集非必要事件（或按文档约定）；事件表无明文联系方式/身份证。
- **Completion Evidence (2026-12-26)**:
  - 客户端：[tracker.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/tracker.tsx)（page_view）、[track-view.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/track-view.tsx)（搜索/商品/内容/切片）、[consent-banner.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/growth/consent-banner.tsx) 与 [visitor.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/growth/visitor.ts)（匿名 visitorId、UTM/referrer、同意控制）。
  - 服务端：`POST /store/growth/events` 白名单/限流/敏感 metadata 剥离；增长看板 [growth/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/growth/page.tsx) 概览含事件/线索/内容/助手/切片/UTM Top，空数据展示 0。
  - 隐私说明页：[privacy/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/privacy/page.tsx)；事件 180 天/助手 90 天保留与清理脚本见契约 §8。
  - 机器证据：后端单测覆盖事件白名单/敏感字段剥离/UTM 聚合/空态；`growth-smoke.cjs` 覆盖非法事件被拒与白名单事件接收。补充（2026-12-26 补缺）：前端已在 RFQ 成功与助手回复后上报 `rfq_submit`/`assistant_chat`；Admin 概览已渲染按日事件趋势（byDay）。

## Task 10: 冒烟、浏览器走查、CI 与独立评审

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3, Task 4, Task 5, Task 6, Task 7, Task 8, Task 9
- **Description**:
  - 新增 `plugins/carpai-erp-bridge/smoke/growth-smoke.cjs`：覆盖 sitemap/robots/JSON-LD、商品筛选、内容发布/草稿 404、RFQ 正负例/限流/Admin 状态、助手标识/脱敏/转询价、切片创建/公开页/导出、事件白名单/看板；env 注入、`SMOKE_ALLOW_WRITES=1`、清理测试数据、Run ID。
  - 执行 `medusa/apps/backend` 类型检查/构建/单测、storefront 类型检查/构建、`check_consistency.py`（若触及 OFBiz 契约）、`growth-smoke.cjs`。
  - 浏览器走查首页/商品/搜索/内容/助手/询价/回放/切片/Admin 增长页并归档截图与日志。
  - 更新 CI（如 `.github/workflows/` 新增 growth job/步骤）；编写验收/运行说明；送独立评审并闭环问题，回填任务证据与状态。
- **Acceptance Criteria Addressed**: AC-G1, AC-G2, AC-G3, AC-G4, AC-G5, AC-G6, AC-G7, AC-G8
- **Test Requirements**:
  - `rule` TR-10.1: 构建/类型检查/单测/契约检查/冒烟退出码 0；外部依赖阻塞项明确标记 `blocked`。
  - `rule` TR-10.2: 冒烟清理测试数据，无硬编码密钥；浏览器走查关键页面无控制台 error、无 401/403 越权。
  - `rule` TR-10.3: 独立评审记录问题闭环；任务状态/证据真实可追溯。
- **Notes**: 外部社媒自动发布、真实 MCP、邮件/短信自动化、媒体转码不在本期；相关验证待外部资源就绪后补，不伪造通过。
- **Progress Evidence (2026-12-26)**:
  - 冒烟脚本：[growth-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/growth-smoke.cjs)（env 注入、`SMOKE_ALLOW_WRITES=1`、Run ID、RFQ/事件/助手 pg 清理；不可用时明确提示手工清理）。
  - CI：[sofbiz-ci.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/sofbiz-ci.yml#L74-L84) 新增后端 growth 单测与 storefront growth 纯函数测试；新增 [growth-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/growth-smoke.yml)（PG17/Redis8/Medusa/storefront 全链路）。
  - 已实跑：后端 growth 单测 50 passed；storefront `tsc --noEmit` exit 0；`next build` exit 0；storefront growth 纯函数测试 6 passed。
  - **blocked（未伪造）**：本机 9000 端口运行中的 Medusa 构建早于 growth 模块（`GET /store/growth/content` => 404），storefront `.env.local` 中的 publishable key 对当前库无效（`/store/products` => 400），且 8123 端口被并发会话占用；为避免中断并发会话，未重启 Medusa/storefront，故本地 `growth-smoke.cjs` 与浏览器走查尚未执行。需在隔离环境或经确认重启后补跑，并回填退出码、截图与独立评审结论。（2026-12-26 补缺后已重跑 storefront `tsc` 与 `next build`，均 exit 0；`growth-smoke.cjs` 新增 `SMOKE_LIVE_SESSION_ID`：提供真实场次才断言切片公开页 200，否则显式 skip。）
  - **Execution Evidence (2026-12-26)**：Medusa 重建、`db:migrate`、growth 种子（6 篇）后重启，storefront 重建重启；`growth-smoke.cjs` => **47/47 passed**（含 RFQ 正例/去重/429、内容发布与草稿 404、切片发布/下架、助手 provider=local、事件白名单、Admin 401、数据清理）。浏览器走查：商品列表/详情、指南/详情/询价、AI 助手全部 PASS，控制台无 error。走查中发现并修复：同源代理路径重复前缀 404、Medusa `STORE_CORS` 拦截（改同源 `/api/growth/*` 代理）。
  - 独立评审：[review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/review.md)，结论 CONDITIONAL PASS；2 项 P1（代理限流 IP、事件 path 明文）已修复并复测，P2 已修复或记录为后续。
  - 仍受环境限制：Task 4 的 M3/M4 关键冒烟未跑；Task 8 因本机无真实直播场次，切片公开页/回放页 HTML 断言未执行（smoke 显式 skip，可传 `SMOKE_LIVE_SESSION_ID` 补测），故二者保持 `in_progress`。
  - **上线前门禁复测（2026-12-26 干净库）**：`growth-smoke.cjs` 48/48 PASS；`platform-m3-multi-store-smoke.cjs` 18/18 PASS；`platform-m3-settlement-smoke.cjs` 26/26 PASS（`cleaned=true`）；`platform-m4-smoke.cjs` 33 PASS / 0 FAIL / 1 BLOCKED（设计性阻断）；`live-api-smoke.cjs` 32/32 PASS；新增 `growth-security-load.cjs` 63/63 PASS（越权/限流/PII/Redis key/压测/清理，证据 [2026-12-26-growth-security-load.json](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/medusa-growth/evidence/2026-12-26-growth-security-load.json)）。生产环境变量清单见 [production-env-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/docs/deployment/production-env-checklist.md)；安全与压测报告见 [2026-12-26-growth-security-load.md](file:///d:/studying/Carpfamily/SOFBiz/docs/audit/2026-12-26-growth-security-load.md)。GitHub CI 实跑：Growth Smoke run 51970164697 ✅、SOFBiz Quality Gate run 51980815992 ✅（contracts/medusa-types/ofbiz-compile 全绿）、Live API Smoke run 51980816015 ✅。
