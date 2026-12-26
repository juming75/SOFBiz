# Platform M4「集成与结算闭环」独立只读评审

- 评审日期：2026-12-26
- 评审方式：独立只读代码/证据审查（未修改任何代码，未提交/推送，未重启服务，未写数据库）
- 规格基线：[spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/spec.md)、[tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/tasks.md)
- Git 基线：HEAD `5936363`（main）；**M4 全部产物目前均为未提交工作区文件**（`??` 状态，含本报告所评的新目录、smoke、CI workflow），`git status --short` 中 M4 相关改动未见任何 commit。
- 机械复跑（本评审实际执行）：
  - `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` → **CONSISTENCY OK**（servicedef 49 服务、REST 46/46、Groovy 88 方法、OpenAPI 10 ops、错误码 163 fail 站点/34 数字码+5 字符串码，两侧引用全部合规登记）。
  - `python -c "import yaml; yaml.safe_load(open('.github/workflows/platform-m4-smoke.yml', encoding='utf-8'))"` → **YAML_OK**。
  - 当前沙箱 PATH 中无 `node`/`node.exe`（`where.exe node` 与常见安装目录均未找到），**node --check、Jest 7/7、tsc 未能由本评审独立复跑**；这三项只能引用既有证据并标注待复跑。

---

## 1. 总体结论

**结论：需修复后交付（当前不建议在 tasks.md/汇报中宣称 M4 全部 AC 通过；可继续在隔离/测试环境验证）。**

- **P0：0 项。** 未发现可直接利用的管理端未授权、跨客户数据泄漏、运行时跨库写、密钥/JWT 落日志或 SQL 注入。管理端 `/admin/erp/*` 依赖 Medusa 框架对 `/admin/*` 的默认用户认证（已在 `node_modules/@medusajs/medusa/dist/api/middlewares.js` 核实默认 `authenticate("user", ...)`，三个 ERP 路由文件均未声明 `AUTHENTICATE=false`）；Store 端有登录态或订单邮箱因子；Webhook HMAC fail-closed；订单并发幂等有 PostgreSQL advisory xact lock + 唯一索引兜底，与提示中的并发运行证据在代码机制上一致。
- **P1：4 项。**
  1. 售后请求指纹包含 `status`/`occurredAt` 易变字段，"OFBiz 已建单但 Medusa 未确认"后的跨调用重试会被永久判 `40901`，自动/手动补偿不可收敛（[CarpaiAfterSaleServices.groovy#L556-L564](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L556-L564)、[erp-after-sales-sync.ts#L84](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts#L84)）。
  2. 日对账的行级/金额/长期失败覆盖低于 AC-3 与 Task 5 明示口径，叠加远程 1000 条静默截断，"issueCount=0" 不能外推为"行、金额全部匹配"（[erp-reconciliation.ts#L249-L290](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L249-L290)）。
  3. Admin 手动重试/触发对账等关键写操作没有操作者级审计留痕，不满足 AC-5 Then 与 Task 6 TR-6.3。
  4. 交付证据链未闭环：CI 从未在 GitHub runner 实跑、AC-1 故障注入恢复证据缺失、Admin 浏览器验收未做、AC-7 直播回归未复跑、24 PASS/并发/报告 JSON 等关键证据未归档进 spec 目录或仓内可重放产物。
- **P2：9 项**（重试 job 饥饿与退避、Webhook 时间戳窗口、退款状态映射硬编码、访客邮箱因子与超退校验、幂等键跨单碰撞、Admin 筛选/详情缺口、时区口径、CI paths 漏触发、日志卫生与杂项）。

审查覆盖：提示列出的全部 Medusa lib/subscriber/job/store+admin+hook 路由、erp-integration 模块 model/migration/service、Admin 页面与 4 个组件、OFBiz 两个 Groovy 服务、servicedef/REST/OpenAPI/错误码、smoke 与 CI workflow，以及 medusa-config、middlewares、框架默认鉴权、.gitignore、根目录运行日志。未覆盖：真实浏览器操作、OFBiz/Medusa 运行时复跑、前端 storefront（不在 M4 范围）、M3/M5/M6/M7 内容正确性。

---

## 2. P0 问题清单

无。

以下关键安全边界经代码核实成立，记录反驳复核后的结论：

1. **管理端鉴权**：`/admin/erp/**` 未写显式 guard，但 Medusa 框架默认中间件对 `/admin` 强制 user 认证（框架文件 [middlewares.js](file:///d:/studying/Carpfamily/SOFBiz/medusa/node_modules/@medusajs/medusa/dist/api/middlewares.js) 中默认 `authenticate("user", ["session","bearer"])`），ERP 路由未导出 `AUTHENTICATE=false`。未认证请求在框架层即 401。
2. **Store 归属**：GET/POST 均要求登录客户匹配 `customer_id`，或提供与订单一致的 `customer_email`（[route.ts#L96-L103](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L96-L103)、[#L47-L61](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L47-L61)）；`type` 有四值白名单（[#L8](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L8)、[#L79-L82](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L79-L82)）。
3. **Webhook**：secret 缺失即 401（fail-closed），HMAC-SHA256 + `timingSafeEqual` 长度保护（[route.ts#L44-L55](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/hooks/ofbiz/after-sale-status/route.ts#L44-L55)、[#L117-L121](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/hooks/ofbiz/after-sale-status/route.ts#L117-L121)）；重复 eventId 与乱序事件被丢弃（[#L69-L78](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/hooks/ofbiz/after-sale-status/route.ts#L69-L78)）。
4. **跨库写**：Medusa 经 HTTP 适配器访问 OFBiz（[client.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/ofbiz-adapter/client.ts)），OFBiz 售后回传经 HTTP Webhook（`pushAfterSaleStatusWebhook`），未发现运行时直连对方数据库写单据的代码。
5. **密钥泄漏**：smoke 对 token/密码/响应体有 `redactSecrets`/`clip` 脱敏，token 端点响应截断打印；CI 中的口令是 runner 一次性引导值且在注释中明确标注非真实凭据（[platform-m4-smoke.yml#L133-L156](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml#L133-L156)）；`.env` 均被 git ignore，仅 `.env.template` 入库。对根目录 `*.log` 扫描 JWT 形态（`eyJ...`）无命中。

---

## 3. P1 问题清单（建议交付前修复或正式登记豁免）

### P1-1 售后幂等指纹含易变字段，超时/未知结果后的重试永久 409，补偿不收敛

**位置**

- OFBiz 指纹构造：[CarpaiAfterSaleServices.groovy#L556-L564](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L556-L564)（`canonicalRequest` 含 `status: body.status`、`occurredAt: body.occurredAt`）；已存在 link 时哈希不一致即 `fail(409, 40901, ...)`（同文件 L41-L48 区段）。
- Medusa 每次推送重新生成易变字段：[erp-after-sales-sync.ts#L84](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts#L84)（`occurredAt: new Date().toISOString()`）、[#L57](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts#L57)（`status: record.status`）；推送失败后把业务状态改写为 `status:"failed"` 并落库（[#L109-L117](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts#L109-L117)）。
- 自动重试不识别 409 终态：[erp-integration-retry.ts#L52-L63](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/jobs/erp-integration-retry.ts#L52-L63) 对所有未 synced 记录重试至 8 次。

**证据链（失败时序）**

1. 首次 POST 推送：Medusa 记录 `status=submitted`，`occurredAt=T1`；OFBiz 创建 Return/Dispute 与 `CarpaiAfterSaleLink`，存 `requestHash=H1`，提交事务。
2. 响应丢失（读超时/连接重置/OFBiz 提交后 5xx/Medusa 落库前崩溃），Medusa catch 后将本地置为 `status=failed, sync_status=failed`。
3. job 或 Admin 重试重新进入 `pushAfterSalesCase`：body 中 `status="failed"`、`occurredAt=T2`，哈希 H2 ≠ H1。
4. OFBiz 按 `channelAfterSaleId` 查到已有 link（[CarpaiAfterSaleServices.groovy#L36-L48](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L36-L48)），哈希不一致 → `40901`；Medusa 不把 40901 当成功回读，继续按可重试失败处理，8 次后进入终态失败，只能人工改库。

**反驳复核**

- "HTTP 客户端本身有重试"：[client.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/ofbiz-adapter/client.ts) 的传输级重试复用同一 `body` 对象（同 H），可覆盖同一次调用内的网络抖动；**但覆盖不了跨 job/Admin/Store 重新构造 body 的重试**，而后者正是 Task 2 要求的持久化补偿。
- "OFBiz 唯一索引会兜底"：`CARPAI_ASL_CHAN_UQ` 保证不产生重复售后单（安全性成立），但落败/超时后的合法重试也无法返回已有单据，幂等的"重试返回同一结果"语义不成立。
- "smoke 已验证重试幂等"：smoke 的重试断言针对已 `synced` 记录的幂等重放（`pushAfterSalesCase` 对 synced 且有 doc id 提前返回，不发请求），未注入"OFBiz 已提交、Medusa 未确认"的未知结果场景，因此未覆盖本缺陷。

**风险**：生产环境 OFBiz 重启/超时窗口下，售后补偿队列永久失败并需要人工对账改库；与 AC-2"重复推送不产生重复 OFBiz 单据"的完整重试语义、NFR-1 可靠重试和 Task 2"超时重试"要求不符。不产生重复单据，故不定 P0。

**最小修复建议**

- OFBiz 指纹只保留稳定业务字段：`channelAfterSaleId/type/channelOrderId/items(orderLineId,quantity,unitAmount)/requestedAmount/reasonCode`，移除 `status`、`occurredAt`（或 `occurredAt` 取 link 首次落库值）。
- 或在 `40901` 分支区分"同业务键不同载荷"与"同键重试"：对同一 `channelAfterSaleId` 的重试直接回读并返回已建单据（推荐同时做，兼容已入库的 H1）。
- Medusa 侧将 OFBiz `40901` 识别为"需人工核对载荷"的不可重试错误（错误码契约中 40901 本就标注"不重试"），不要继续 8 次退避重试。
- 补一个故障注入单测/smoke：mock 首次请求在 OFBiz 提交后超时，第二次调用必须 `synced` 且 OFBiz 单据数为 1。

---

### P1-2 日对账行级/金额/陈旧记录覆盖不足 + 远程快照静默截断，零差异结论存在漏报面

**位置与证据**

1. **行比对是单向且只比数量**：[erp-reconciliation.ts#L254-L290](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L254-L290) 只遍历 Medusa `order.items` 检查 OFBiz 行存在与 `quantity`；没有反向遍历 `remoteItems` 检查"OFBiz 多出的行"，也不比对 `unitPrice`、行金额、行税/折扣。
2. **OFBiz 头金额直接采用请求值、不服务端重算**：[CarpaiBridgeServices.groovy#L354-L361](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy#L354-L361) 将 `totals.grandTotal` 直接落 `OrderHeader.grandTotal`，行单价/数量同样来自请求（[#L386-L395](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy#L386-L395)）。因此"远程多出/少掉一行但头总额沿用 Medusa 值"时，现有头金额检查（[erp-reconciliation.ts#L232-L247](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L232-L247)）与数量检查都可能漏报。
3. **Task 5 明示的"长期 failed/pending 记录"差异类型缺失**：引擎 issue 类型集中在缺同步/缺单/头金额/行数量/缺售后/退款额/状态/孤儿事件/重复单（[erp-reconciliation.ts#L297-L360](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L297-L360)），未见基于 `attempts/updated_at/next_retry_at` 的陈旧同步告警；而报告状态枚举已预留 `"incomplete"`（[service.ts#L111-L119](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/service.ts#L111-L119)）但引擎未使用。
4. **静默截断**：Medusa 侧同步/售后查询固定 `take:10000`（[erp-reconciliation.ts#L121-L130](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L121-L130)），远程快照固定 `limit:1000`（[#L134-L138](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L134-L138)）；OFBiz 快照超过 limit 时取前 N 条且响应无 `truncated/hasMore` 标志（[CarpaiAfterSaleServices.groovy#L297-L299](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L297-L299) 与售后快照同类截断）。超量窗口会同时产生漏报（尾部远程单不可见）与潜在误报（本地单被判 `missing_erp_order`）。

**反驳复核**

- 提示中的窄窗口 clean report（`01MAQY8J9D9XQFVP5J7QBWTKG1` HTTP200 issueCount=0）与注入 `missing_after_sale` 的 409 report（`01MAQY8JBVTP0AJ7S8321HHN26`）在服务日志 [medusa-m4-run.log](file:///d:/studying/Carpfamily/SOFBiz/medusa-m4-run.log) 中能找到对应时间窗的 reconciliation 409 访问行，**"引擎不是恒成功、合成窄窗口可零差异"这一 narrower claim 可信**；本项不否定该证据，只是否定把它外推为 AC-3 全口径"行、金额全部匹配"。
- 当前 M4 隔离数据集（冒烟合成、每窗少量单据）远低于 1000 上限，截断在现有证据中未实际触发，故不升级为 P0。

**风险**：真实日对账（NFR-4 按 ≤1000 单/日设计）在大促或窗口选择过大时，截断 + 单向行比对会给出虚假零差异；Task 5 要求的陈旧失败可视化缺失，运营可能漏看卡死记录。

**最小修复建议**

- 行级双向比对：补远程→本地多余行（`extra_line`）、`unitPrice`/行金额（含税/折扣）容差比对；折扣口径先与 OFBiz 确认（当前 Medusa 行 `discountAmount` 恒 `"0.00"`，[erp-order-sync.ts#L184](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts#L184)，头折扣在 [#L205](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts#L205)）。
- 新增 `stale_sync` 类 issue：`status/sync_status != synced` 且超过阈值（如 `updated_at` 早于 now-30min 或 attempts≥8）记 warning/error。
- 快照响应增加 `truncated`/`total`；任一侧 truncated 或命中 take 上限时报告落 `incomplete` 而非 `zero_diff`，Admin UI 明示"窗口数据不完整"。
- 补三类差异注入的 API 级证据（目前运行时仅注入 `missing_after_sale`；金额/行/状态分类只在 Jest 纯函数用例中构造）。

---

### P1-3 关键管理写操作缺少操作者级审计留痕（AC-5 / Task 6 TR-6.3 未满足）

**证据**

- Admin 订单重试 [order-sync/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/order-sync/route.ts) 与售后重试 [after-sales/[id]/retry/route.ts#L10-L33](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/after-sales/%5Bid%5D/retry/route.ts#L10-L33)、手动对账 [reconciliation/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/reconciliation/route.ts) 全文无 `logger`/审计写入，也未读取 `req.auth_context.actor_id`。
- [medusa-config.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/medusa-config.ts) 的 modules 仅新增 `erp-integration`，无 audit 模块；`apps/backend/package.json` 无 audit 依赖。
- 运行日志（如 [medusa-m4-run.log](file:///d:/studying/Carpfamily/SOFBiz/medusa-m4-run.log)）只有框架 HTTP 访问行（方法/路径/状态/耗时），不含管理员主体 ID；业务表的 `updated_at/attempts` 能反映"何时被重试"，但不能回答"哪个管理员触发"。
- Task 6 TR-6.3 明确要求"操作日志包含行为主体和目标 ID"；AC-5 Then 要求"关键操作留下日志或审计记录"。

**反驳复核**：框架 HTTP 日志 + 业务行更新时间提供了部分可追溯性，且管理端鉴权本身成立（不是未授权操作），因此不定 P0；但"行为主体"这一要素确实缺失，等保三级审计（审计记录可追溯到个人）在代码可证范围内不达标。

**最小修复建议**：在三个 POST 处理中用结构化 logger 记录 `actor_id`、action、target id、结果与 traceId（不要记录请求体中的邮箱以外敏感信息）；或启用/接入 Medusa audit 模块/独立审计表。对账触发还应记录 `windowStart/windowEnd/report_key/issueCount`。

---

### P1-4 交付证据链未闭环，当前证据不足以支撑"M4 全量通过"的措辞

| 证据项 | 现状（独立判断） |
|---|---|
| smoke 24 PASS / 0 FAIL（runId `MY3PZC2M8D9A68`，订单 10191/return 10044/dispute 10021） | 脚本与断言真实存在且覆盖面较全（订单、四类售后创建与 OFBiz GET 复核、Webhook HMAC/重放/乱序/负签、对账注入、重试），但**控制台汇总未存盘到 spec 目录**；`.trae/specs/platform-m3-m7/` 仅有 spec.md、tasks.md。仓内根日志只能旁证部分 HTTP 409/业务 ID，无法独立复核 24 项明细与该 runId。 |
| 并发同 channelOrderId → 同一 OFBiz 10181、DB 1 单（`M4LMY3PNS1J`） | 代码机制成立（advisory xact lock，[CarpaiBridgeServices.groovy#L481-L505](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy#L481-L505) 加锁、[#L300-L340](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy#L300-L340) check-then-create），但该并发用例**未固化进 smoke**（脚本内无 `Promise.all` 并发下单），仓内日志也未检索到 `M4LMY3PNS1J`/`10181`，证据为一次性人工执行、不可重放。 |
| 窄窗口 0 差异 + 注入 409 | 报告 ID 未归档；服务日志可旁证 reconciliation 409 访问行（与注入时间线一致），但报告 JSON 本体（issues 明细/summary/window）不在仓内，不符合 AC-3 Evidence"持久化/导出的对账报告 JSON"。 |
| CI | [platform-m4-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml) 为**未跟踪新文件且从未在 GitHub runner 运行**（提示已确认）。static-contract job 是真验证（契约检查 + node --check + `npm ci` + `tsc --noEmit` + jest，[#L77-L95](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml#L77-L95)），不是纯静态摆设；write-smoke job 默认仅 `workflow_dispatch` 或 `vars.PLATFORM_M4_SMOKE_ENABLED=true` 时运行（[#L105-L107](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml#L105-L107)），runner 上组装 OFBiz+PG+Medusa 的步骤尚未经首次实跑检验。 |
| AC-1 故障注入 | 未见"OFBiz 停机→订单仍创建→恢复后重试 synced"的运行证据；现有重试测试是对已同步记录的幂等重放。订阅器失败隔离代码正确（[ofbiz-order-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/subscribers/ofbiz-order-sync.ts) catch 不抛出），但"故障注入订单恢复成功"这一 Pass Condition 未被证据覆盖。 |
| AC-5 Admin 浏览器验收 | 未完成（提示确认）。代码层三态（loading/空/错误/重试）在四个组件中均有覆盖（约 90 处相关分支），但未在真实 Admin 构建中走查；且 [medusa-m4-final.log](file:///d:/studying/Carpfamily/SOFBiz/medusa-m4-final.log) 记录了一次生产模式启动因缺少 Admin 构建产物 `index.html` 失败（CI 虽含 `medusa build`，但未实跑验证）。 |
| AC-7 直播回归 | 已证实直播桥复用统一内核（[live-attribution-bridge.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-attribution-bridge.ts) 引用 `ensureOfbizOrderExists/buildOfbizOrderRequest`），但重构后直播冒烟（TR-7.4）未见复跑输出。 |
| Jest 7/7、node --check、tsc | 本评审沙箱无 node，未独立复跑；Jest 用例文件 [erp-integration.unit.spec.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/erp-integration.unit.spec.ts) 含 7 个 `it`（映射/短键/状态机/对账分类纯函数），与"7/7"数量吻合，但不覆盖 DB/HTTP/并发。 |

**最小补救（按成本排序）**

1. 把最近一次 smoke 的完整 stdout（含 `M4_SMOKE_SUMMARY` 24 项明细）、两份对账报告 JSON、并发下单的请求/响应与 DB 计数导出，存入 `.trae/specs/platform-m3-m7/evidence/`（或在 tasks.md 引用可重放命令 + runId）。
2. 将并发同键下单固化为 smoke 用例（两个并行 POST 同一 `channelOrderId`，断言同 `ofbizOrderId` 与 DB 计数 1）。
3. 提交 workflow 后手动 `workflow_dispatch` 跑一次 static + write，记录 GitHub run 号；在当前开发机补跑一次 `npm run test:unit`、`npx tsc --noEmit`、`node --check` 并保存输出。
4. 补一次 OFBiz 停机/超时注入的恢复演练并留存日志；完成 Admin 浏览器走查（列表→详情→重试→刷新）与直播冒烟复跑，任何 blocked 项按 AC-7 要求写明原因与补跑条件。

---

## 4. P2 问题清单

### P2-1 重试 job 存在饥饿、忽略退避时间且售后无并发合并

[erp-integration-retry.ts#L34-L40](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/jobs/erp-integration-retry.ts#L34-L40) 按 `updated_at ASC take:100` 拉全量后在内存跳过 `synced/attempts>=8`：稳态下最旧的 100 行可能几乎全是已同步记录，而持续失败、每次重试都刷新 `updated_at` 的记录排在末尾，数据量增长后会饥饿。订单侧已写 `next_retry_at`（[erp-order-sync.ts#L285-L300](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts#L285-L300) 区段）但 job 查询未使用；售后失败更新未写 `next_retry_at`；调度固定 `*/5 * * * *`（[#L66-L69](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/jobs/erp-integration-retry.ts#L66-L69)），与 Task 2"指数退避"不符。订单同步有进程内 `inflightOrderSyncs` 合并，售后推送没有，job 重叠或 Admin 并发可重复推送（靠 OFBiz 唯一索引兜底，但会产生 409/500 噪声并放大 P1-1）。
**建议**：过滤条件下推 DB（`status != synced AND attempts < 8 AND (next_retry_at IS NULL OR next_retry_at <= now())`），按 `next_retry_at ASC` 分页；售后加 in-flight Set；按 attempts 计算退避。

### P2-2 Webhook 缺独立时间戳新鲜度窗口，eventId 仅存最后一个且并发去重无锁

[route.ts#L50-L55](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/hooks/ofbiz/after-sale-status/route.ts#L50-L55) 签名只覆盖 body（含业务 `occurredAt`），没有独立 `x-ofbiz-timestamp` 头与 ±5 分钟新鲜度校验，与 NFR-5"时间戳/重放保护"的严格措辞有差距。**反驳后降级**：[#L69-L78](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/hooks/ofbiz/after-sale-status/route.ts#L69-L78) 的最后 eventId 去重 + 单调时间乱序丢弃使捕获的旧重放无法改变最终状态，实际可利用性低。残余问题：只保存最后一个 eventId，更早事件的重复投递依赖乱序判断；两个相同 eventId 并发投递时可能都读到旧值而重复应用（更新幂等，影响小）。
**建议**：增加时间戳头并纳入签名、做新鲜度校验；eventId 落独立去重表（`event_id` 唯一约束）或对 case 行加锁/条件更新。

### P2-3 Webhook 状态映射对 refund/quality_dispute 硬编码为 "return" 语义

[route.ts#L80](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/hooks/ofbiz/after-sale-status/route.ts#L80) 对所有事件调用 `mapOfbizStatus(event.status, "return")`；而 [erp-after-sales-sync.ts#L125](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts#L125) 对含 `REFUND` 的状态在 `type!=="refund"` 时映射为 `"received"`。退款单收到 `REFUNDED/MAN_REFUND` 时本地会被写成 `received` 而非 `refunded`；质量异议的 `COMPLETED` 也被归并为 `received`。当前 smoke 的 Webhook 四测只针对退货 case（[platform-m4-smoke.cjs#L804-L824](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/platform-m4-smoke.cjs#L804-L824)），未覆盖退款/异议事件。另：OFBiz 侧 `carpaiUpdateAfterSaleStatus`（含 `pushAfterSaleStatusWebhook`，[CarpaiAfterSaleServices.groovy#L203-L270](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L203-L270)）在全仓没有 SECA/ECA 或原生状态变更触发点，smoke 也未调用该 REST 端点——真实"OFBiz 状态变更→签名推送→Medusa 验签落库"的跨语言链路尚无端到端证据，现有证据是脚本用 Node 同构 HMAC 直打 Medusa。
**建议**：Webhook 按 `record.type` 映射（`CaseRecord` 补 `type` 字段），补 refund/dispute 事件用例；在 ReturnHeader/Dispute 状态变更处挂 SECA 或在 runbook 明确由运营/定时调用状态服务，并补一次真实 Groovy 签名链路 smoke。

### P2-4 访客邮箱授权面、入参校验与累计超退缺口

[route.ts#L96-L136](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L96-L136)：订单号+邮箱即可通过授权，且对**已有 `customer_id` 的注册客户订单同样接受该因子**，无频控/邮箱所有权验证（访客结账的固有设计，订单 ID 为不可枚举 ULID，故定 P2；建议对已注册客户订单收紧为登录态）。`items` 数量/金额在 Medusa 侧无校验（空数组、负数、任意 `requested_amount` 均可进入推送）；OFBiz 侧校验行存在与 `quantity>0`（[CarpaiAfterSaleServices.groovy#L99-L135](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L99-L135)），但未汇总该订单行历史 ReturnItem 数量，且直接写 `ReturnItem` 实体而非调用原生 `createReturnItem` 服务，绕过累计可退量校验，可对同一行多次退货。当前切片仅建 Return/Claim 单据、不触发真实退款，资金损失需经 OFBiz 人工收货/退款环节，故不定 P1。
**建议**：Medusa 侧加 zod/手写校验（正数量、行属于订单、金额上限）；OFBiz 侧汇总已退数量做超退拦截或改调原生 Return 服务；对邮箱因子加速率限制与告警。

### P2-5 售后幂等键全局查询无订单范围，创建路径缺唯一冲突兜底

[service.ts#L81-L109](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/service.ts#L81-L109) 仅按 `idempotency_key` 查已有 case，且没有订单同步那样的 unique-violation 重查（对比订单实现 [#L70-L78](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/service.ts#L70-L78)）；Store 路由允许客户端传入 `idempotency_key`（[route.ts#L110](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L110)、[#L134](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L134)）。当客户端键与其他订单的 case 碰撞时，会返回他人 case（`created:false`）并触发对该记录的推送，授权检查却针对 body 中的另一 `order_id`，形成混淆代理；并发同键插入则因唯一索引抛 500 而非优雅重放。利用前提是猜中服务端键（默认键含 ULID 订单号与明细哈希），风险有限。
**建议**：查询与唯一约束扩展为 `(idempotency_key, order_id)` 或服务端按客户/订单命名空间；捕获唯一冲突后重查返回；忽略或拒绝客户端自指定键。

### P2-6 Admin 对账 `report_key` 筛选被后端忽略；订单同步区无详情视图

- 前端发送 `report_key`（[reconciliation-section.tsx#L154](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/reconciliation-section.tsx#L154)），但 [admin/erp/reconciliation/route.ts#L12-L21](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/reconciliation/route.ts#L12-L21) 的 GET 只识别 `date/status`，该筛选被静默丢弃，UI 却显示已应用。
- AC-5 Pass Condition 要求"列表→详情→重试→刷新"闭环：售后与对账有详情抽屉，订单同步组件 [order-sync-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/order-sync-section.tsx) 无 detail/drawer/selected（grep 无命中），仅行内展示错误与重试；严格按"详情"字面，订单侧闭环缺一环（错误原因/ofbiz 单号在列表行内可见，影响较小）。
**建议**：GET 支持 `report_key` 精确查询（或移除该输入框）；订单同步行增加只读详情抽屉（完整 request/last_error/attempts/next_retry_at）。

### P2-7 对账窗口时区口径与边界运算符不对称

Medusa 的 `date` 窗口按 UTC 构造（[erp-reconciliation.ts#L60-L94](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts#L60-L94)）；OFBiz 快照的 `date` 分支按 JVM 默认时区 `Timestamp.valueOf("${date} 00:00:00")` 拼接（[CarpaiAfterSaleServices.groovy#L547](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L547) 附近），本机 JVM 若为 Asia/Shanghai，"日界"相差 8 小时。两侧时间字段也不同源：Medusa 订单按 `created_at`、OFBiz 订单按 `orderDate`（[#L291](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L291)）、售后按 `createdDate`（[#L342](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy#L342)）；边界混用 `$lte` 与半开 `<`。当前 smoke 显式传 `windowStart/windowEnd`（ISO 偏移）可规避，但 Admin 的"按日期"快捷入口走 `date`，存在窗口错位导致误报/漏报的可能。
**建议**：统一只接受带偏移的 `windowStart/windowEnd`，`date` 由前端按业务时区换算后传窗口；契约注明时区；两侧统一半开区间 `[start,end)` 并对齐比较字段。

### P2-8 CI 触发 paths 漏项，且 workflow 尚未经 runner 验证

[platform-m4-smoke.yml#L36-L45](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml#L36-L45) 的 PR paths 未包含：`medusa/apps/backend/src/subscribers/ofbiz-order-sync.ts`、`src/jobs/erp-integration-retry.ts`、`src/admin/**`、`plugins/.../servicedef/aftersale-services.xml`、`contracts/**`、`.trae/skills/ofbiz-contract-check/**`。仅改这些文件不会触发本 workflow（主门禁 [sofbiz-ci.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/sofbiz-ci.yml) 会跑契约检查与 tsc，部分缓解，但 ERP Jest 与 smoke `node --check` 不跑）。此外整个文件未提交、GitHub 未实跑，write job 的 OFBiz 构建/seed/启动编排存在首次调试成本。
**建议**：补齐 paths（或收敛到主门禁统一触发）；尽快手动 dispatch 验证并回填 run 号。

### P2-9 工程卫生与杂项

- **未跟踪运行日志有被误提交风险**：根目录 `medusa-m4-run.log`、`medusa-m4-final.log`、`medusa-m4-server-start.log`、`medusa-run.log`、`ofbiz-m4-restart*.log`、`ofbiz-direct-run.log` 均未被 .gitignore 命中（现有规则仅 `/ofbiz-run.log`、`runtime/logs/*`）。其中 OFBiz 日志含开发库管理员口令的 SHA1 哈希（`{SHA}47b56994...`，默认弱口令）与业务单据 ID；未发现明文 JWT。建议删除或在 .gitignore 增加 `/medusa-*.log`、`/ofbiz-*.log`、`/*-run.log`，提交前 `git status` 复核。
- **迁移可逆但回滚丢数据**：[Migration20261226000001.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/migrations/Migration20261226000001.ts) 的 `down` 直接 `DROP TABLE` 三张新表（新功能可接受），但需在 runbook 注明回滚即清除同步/对账数据；未见 Medusa migration snapshot，建议在干净库实跑一次 `medusa db:migrate` 验证（CI 的 build/启动不必然执行迁移）。
- **行级折扣恒 0**：[erp-order-sync.ts#L184](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts#L184) 与头折扣口径可能不一致，折扣/税/运费非零组合在 smoke 中覆盖不足（零差异证据主要对应无折扣/低运费合成单），建议补一单含折扣+运费+税的金额核对。
- **Admin 错误透传**：重试路由把 `error.message` 直接回显（[retry/route.ts#L28-L31](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/after-sales/%5Bid%5D/retry/route.ts#L28-L31)），当前 OFBiz 错误消息不含密钥（客户端只拼接 status/code/message），可接受；注意后续不要把请求头/堆栈带入 message。

---

## 5. 已验证证据与未验证事项

### 5.1 本评审独立验证（代码/命令级）

- 四方契约一致性检查复跑通过（CONSISTENCY OK，输出见文首）；CI YAML 语法解析通过。
- 订单并发幂等机制：PostgreSQL `pg_advisory_xact_lock(hashtextextended(channelOrderId,0))` 在 OFBiz 服务事务内于 check-then-create 前获取（[CarpaiBridgeServices.groovy#L481-L505](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy#L481-L505)、调用点 L300-L340），锁随 xact 提交/回滚释放；售后/订单表唯一索引存在（`CARPAI_ASL_CHAN_UQ`、`CARPAI_QD_CHAN_UQ`、Medusa 侧 `idempotency_key` 唯一索引）。
- 订阅器对 `order.placed` 失败 try/catch 隔离，不阻断事件总线与下单（[ofbiz-order-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/subscribers/ofbiz-order-sync.ts)）。
- 迁移 SQL 使用 `if not exists` 与部分唯一索引，`up/down` 成对。
- Admin 三组件 + 共享模块具备 loading/空/错误/重试/禁用态（[shared.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/shared.ts)、[order-sync-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/order-sync-section.tsx)、[after-sales-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/after-sales-section.tsx)、[reconciliation-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/reconciliation-section.tsx)）。
- smoke 密钥脱敏与 CI 一次性凭据处理到位；`.env` 未跟踪；根日志无 JWT 明文命中。
- smoke 覆盖经逐项阅读确认包含：普通订单同步、幂等重放、退货/退款/换货/质量异议四类创建与 OFBiz GET 复核、Webhook 正确签名/重复/乱序/错误签名、对账零差异与 `missing_after_sale` 注入 409、Admin 重试。

### 5.2 提示提供但本评审未能独立复核的运行时证据

- 24 PASS / 0 FAIL（`MY3PZC2M8D9A68`）：无仓内汇总产物；脚本断言计数与"24"量级吻合，倾向可信但需归档原始输出。
- 并发 `M4LMY3PNS1J` → OFBiz 10181 / DB 1 单：代码机制支持，但用例未入 smoke、日志无该 ID，属一次性人工证据。
- 对账报告 `01MAQY8J9D9XQFVP5J7QBWTKG1`（200/0）与 `01MAQY8JBVTP0AJ7S8321HHN26`（409/1）：服务日志可旁证 409 时间线，报告 JSON 未归档。
- Jest 7/7、node --check smoke、tsc：本沙箱无 node，未复跑（Jest 用例数 7 与声明一致）。
- CI GitHub runner 实跑：未发生；Admin 浏览器验收：未发生。

### 5.3 明确未验证/超出本次只读范围

- OFBiz/Medusa 真实服务当前存活状态、数据库实际索引与迁移版本（未连库）。
- 浏览器中 Admin 页面真实渲染、权限态与交互（仅有代码与一次失败的生产启动日志）。
- 折扣/税/运费非零、多商品、超 1000 单窗口下的对账正确性。
- OFBiz 原生 Return/Claim 后续收货/退款资金链路（M4 切片只到建单与状态回传，真实退款执行不在已读代码内）。
- M3/M5/M6/M7 的完成度（本报告不做评价，也不应借 M4 证据外推）。

---

## 6. AC 对照矩阵（独立判断）

| AC | 代码实现 | 机器/运行证据 | 评审判定 |
|---|---|---|---|
| AC-1 订单可靠状态机 | 基本完整：唯一主记录、in-flight 合并、advisory lock、订阅隔离、job 补偿 | 并发人工证据（未固化）；**缺故障注入恢复证据**；job 退避/饥饿 P2-1 | 🟡 部分达成 |
| AC-2 售后双向闭环 | 四类单据创建 + Webhook 验签/去重/乱序；指纹缺陷 P1-1、映射 P2-3、真实 OFBiz 推送触发缺失 P2-3 | smoke 覆盖创建与 Webhook 安全项；24 PASS 未归档；跨语言真实推送未验 | 🟡 部分达成（主路径可用，补偿边界有缺陷） |
| AC-3 隔离日对账 0 差异 | 引擎+持久化报告+409 语义+Admin 展示；覆盖盲区 P1-2、时区 P2-7 | 窄窗口 0 + 1 条注入 409 有日志旁证，报告 JSON 未归档；仅 1 类注入运行时证据 | 🟡 窄口径达成，全口径未达成 |
| AC-4 四方契约/类型/单测 | 契约、错误码、OpenAPI、客户端类型齐全 | 契约检查本评审复跑 OK；YAML OK；tsc/Jest/node --check 待复跑；CI 未跑 | 🟡 静态契约达标，门禁未实跑 |
| AC-5 可重试/查询/审计 | 列表/筛选/重试/详情（售后、对账）与三态完整；**审计主体缺失 P1-3**；订单无详情 P2-6 | 仅 API 脚本级证据；浏览器走查未做 | 🟡 部分达成 |
| AC-6 安全边界 | 框架鉴权、归属因子、HMAC、无跨库写、脱敏均成立 | 缺未认证/跨客户负向 smoke（仅有 Webhook 负签）；日志卫生 P2-9、邮箱因子 P2-4 | 🟢 代码级基本达标（建议补负向用例与日志清理） |
| AC-7 直播无回归 | 已复用统一订单内核，方向正确 | 重构后直播冒烟未复跑 | 🟡 未验证 |
| AC-8 工程质量 rubric（≥4） | 分层清晰、函数级单测、脚本可重放、迁移可逆 | 故障注入/并发/安全负例/证据归档不足，CI 未实跑 | 🟡 当前约 3 分，补证+修 P1 后可达 4 |
| AC-9 不误报后续阶段 | tasks.md 中 M5/M6/M7 仍为 pending/backlog，未发现把骨架表述为完成 | tasks.md M4 自身状态也未回填（Task1 仍 in_progress、Task2-8 pending） | 🟢 边界清楚（但 M4 状态回填需与本结论一致） |

---

## 7. 对 tasks.md「Completion Evidence」措辞的建议

总原则：**只陈述有仓内产物或可重放命令支撑的事实；一次性人工证据必须标注"待归档/待固化"；CI/浏览器/直播回归不得写"通过"，应写"未在本环境验证"及补跑条件。** 建议按下列口径回填（可直接改写后粘贴，行号/runId 以实际归档为准）：

- **Task 1（规格/契约基线）**：可写"spec/tasks 已批准；`check_consistency.py` 本地复跑 CONSISTENCY OK（评审日 2026-12-26）；OpenAPI/REST/servicedef/Groovy/错误码四方引用一致；CI 契约 job 已编写但尚未在 GitHub runner 运行（workflow 未提交）"。不要写"CI 通过"。
- **Task 2（订单同步状态机/重试）**：可写"`order.placed` 订阅 + 统一 `ensureOfbizOrderExists` 内核 + `erp_order_sync` 主记录 + 5 分钟补偿 job；OFBiz 侧 `pg_advisory_xact_lock` 与唯一索引保证同 channelOrderId 不重复建单；人工并发 POST 同键返回同一 OFBiz 10181、DB 1 单（runId `M4LMY3PNS1J`，一次性证据，待固化为 smoke 并发用例）"。同时必须保留已知限制："job 当前 `take:100`+内存过滤且未使用 `next_retry_at`，存在饥饿/未指数退避（review P2-1）；OFBiz 停机注入恢复用例尚未执行（AC-1 待补证）"。
- **Task 3（售后/退货/退款/异议）**：可写"Store/Admin API、四类类型（return/refund/exchange/quality_dispute）、OFBiz ReturnHeader/ReturnItem/CarpaiQualityDispute/CarpaiAfterSaleLink 与唯一索引已实现；write smoke 覆盖四类创建与 OFBiz GET 复核，最新一次本地运行报 24 PASS/0 FAIL（runId `MY3PZC2M8D9A68`，原始 stdout 待归档）"。必须附限制："已知缺陷 review P1-1：指纹含 status/occurredAt，未知结果跨调用重试会 40901，修复与故障注入用例完成前不宣称超时重试闭环；累计超退/入参校验为 P2-4；退款/异议 Webhook 映射为 P2-3"。
- **Task 4（Webhook 状态回传）**：可写"`/hooks/ofbiz/after-sale-status` 实现 HMAC-SHA256 验签（secret 缺失 fail-closed）、eventId 去重、乱序丢弃、401/404/202 语义；smoke 覆盖正确签名、重复、乱序、错误签名"。限制："无独立时间戳新鲜度窗口（P2-2）；refund/dispute 事件映射待修（P2-3）；OFBiz 端 `carpaiUpdateAfterSaleStatus` 推送服务尚无 SECA 自动触发，Groovy→Medusa 真实签名链路未做 E2E，现有为脚本同构签名直打"。
- **Task 5（日对账）**：可写"对账引擎 + `erp_reconciliation_report` 持久化 + Admin/API 手动触发（零差异 200、有差异 409）；窄窗口合成数据集报告 `01MAQY8J9D9XQFVP5J7QBWTKG1` issueCount=0，注入 missing_after_sale 报告 `01MAQY8JBVTP0AJ7S8321HHN26` HTTP409 issueCount=1（报告 JSON 待归档至 evidence/）"。必须限定结论范围："该零差异仅覆盖冒烟合成窄窗口；行金额/多余行/陈旧失败/超 1000 截断尚未覆盖（review P1-2），不得表述为'生产口径日对账差异恒为 0'；历史脏数据（如修复前重复单 10170/10171）明确不在承诺为 0 的范围内"。
- **Task 6（Admin /app/erp）**：可写"订单同步、售后、对账三个分区与列表/筛选/重试/详情（售后、对账）/加载空错误态已实现；框架默认 Admin 鉴权生效；smoke 覆盖 Admin API 轮询与重试"。限制："浏览器走查未完成；订单分区无详情抽屉、report_key 筛选后端未生效（P2-6）；**操作者级审计日志缺失（P1-3），TR-6.3 未闭环**；Admin 生产构建需在 CI/本地验证（曾缺 admin index.html 启动失败）"。
- **Task 7（冒烟与 CI）**：可写"`platform-m4-smoke.cjs`（node --check 通过为既有证据，本评审环境无 node 未复跑）覆盖主路径与若干负向用例，密钥脱敏；`platform-m4-smoke.yml` 含 static-contract（契约/tsc/jest/node --check）与 opt-in write job"。必须写："workflow 尚未提交、未在 GitHub runner 实跑；write smoke 需 `workflow_dispatch` 或 `PLATFORM_M4_SMOKE_ENABLED=true`；CI paths 漏 subscribers/jobs/admin/servicedef/contracts（P2-8）；并发用例与故障注入尚未固化；直播冒烟（AC-7）重构后未复跑"。
- **Task 8（证据归档/独立评审）**：本 review.md 即为独立评审产物；Completion Evidence 应链接本文件与 `evidence/` 目录（待补），并在 M4 状态行使用 **"代码完成、主路径本地冒烟通过；存在 4 项 P1（含证据补全），修复/豁免签字前不标记 M4 整体完成"** 的措辞；M3/M5/M6/M7 继续保持 pending/backlog，不得借本切片宣称完成（AC-9）。

---

## 8. 残余风险与复审建议

1. 优先处理 P1-1（售后重试收敛）与 P1-2（对账漏报面），二者直接影响"M4 闭环"与"差异 0"承诺的可信度；P1-3 审计与 P1-4 证据补全可与修复同批完成。
2. 修复后建议的最小复审/复跑组合：① 契约检查 + `tsc --noEmit` + Jest；② 新增"超时未知结果重试"与"并发售后同键"两个 smoke/集成用例；③ 归档一次完整 write smoke 汇总与零差异/注入两份报告 JSON；④ 一次 Admin 浏览器走查截图；⑤ 手动触发 GitHub CI 并记录 run 号；⑥ 复跑直播冒烟或按 AC-7 记录 blocked。
3. 本报告所有"未发现/未验证"均限定于本次只读静态审查与文首列出的可执行命令；运行时行为以补跑证据为准。历史脏数据（10170/10171 等修复前遗留重复单）应在对账证据中按 window/前缀隔离或单独标注，不得计入新机制的零差异承诺。
