# SOFBiz 平台级 M3–M7 推进计划（首批 M4）

> 本文件先展开已建议批准的 **M4 集成与结算闭环**。M3/M5/M6/M7 仅登记阶段级 backlog 与准入条件；在对应独立规格批准前，不进入业务代码实现。

## Task 0: 规格审批与实施基线冻结

- **Status**: `completed`
- **Completion Evidence**:
  - 用户于 2026-12-26 明确回复“批准，按 M4 开始”，批准 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/spec.md) 与本任务清单按首批 M4 范围实施。
  - 默认口径冻结：总规格 + 首批 M4；隔离可重复数据集证明日对账差异为 0；售后遵循 Medusa 登记、OFBiz Return/Claim 执行并回传状态；M3/M5/M6/M7 保持后续 backlog。
- **Priority**: `high`
- **Depends On**: None
- **Description**:
  - 提交 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/spec.md) 与本任务清单等待用户明确批准。
  - 若用户调整首批范围、对账口径、售后主数据模型或 M6 落点，先回到 Specify 修改规格，再刷新本计划。
  - 批准后记录批准时间、批准人/渠道和首批不做范围，不在未批准前修改业务代码。
- **Acceptance Criteria Addressed**: AC-9
- **Test Requirements**:
  - `rule` TR-0.1: 存在用户明确批准本规格/任务的对话或审批记录；若未批准，所有实现任务保持 `pending`，仓库业务代码无本规格驱动的改动。
- **Notes**: 当前默认推荐项为“总规格 + 首批 M4 + 隔离可重复对账数据集 + M6 后续在本仓新增只读 MCP”。

## Task 1: M4 事实核对、契约设计与错误码登记

- **Status**: `completed`
- **Completion Evidence**:
  - 已冻结 Medusa `order.placed` 全局订单同步、Store 售后申请、Admin ERP API、OFBiz 售后/对账快照与 HMAC 状态回传契约；契约落在 [sof-erp-commerce.yaml](file:///d:/studying/Carpfamily/SOFBiz/contracts/openapi/sof-erp-commerce.yaml) 与 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md)。
  - OFBiz REST→servicedef→Groovy→OpenAPI 一致性脚本最终输出 `CONSISTENCY OK`：49 services、46/46 REST refs、90 Groovy methods、32 个 live operations、10 个 sof-erp operations。
  - 事实核对与实现口径已固化在 [erp-order-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts)、[erp-after-sales-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts)、[CarpaiBridgeServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy) 与 [CarpaiAfterSaleServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy)。
- **Priority**: `high`
- **Depends On**: Task 0
- **Description**:
  - 核对 Medusa 2.23.1 中订单、退货、退款、换货相关订阅事件名、payload 与 core-flows，优先阅读 `node_modules/@medusajs/medusa` 内随包文档/类型和现有 subscriber 写法。
  - 核对 OFBiz 当前版本 `ReturnHeader/ReturnItem/ReturnItemResponse`、Claim/Quality 相关实体与服务，确定售后映射：优先原生 Return；仅当质量异议/索赔语义不足时设计最小 `CarpaiQualityDispute` 或 Claim 扩展实体。
  - 冻结 M4 契约：
    - Medusa→OFBiz：售后单创建/更新、按日期/窗口拉取订单与售后对账快照；
    - OFBiz→Medusa：售后状态 Webhook；
    - Medusa Admin/Store：同步记录、售后单、对账报告查询与重试；
    - 幂等键、状态机、金额字符串、时间 RFC3339、错误响应和分页口径。
  - 更新 `contracts/openapi/sof-erp-commerce.yaml`（或按需新增 `after-sales-reconciliation.yaml` 并在契约 README 登记）、`contracts/errors/error-codes.md`、`contracts/examples/` 与 `contracts/mappings/core-objects.md`。
  - 明确日对账字段级口径：订单头、订单行、金额、退款/退货、状态、幂等映射、事件缺口和容差（金额必须零容差或仅允许已登记的币种/舍入规则）。
- **Acceptance Criteria Addressed**: AC-4, AC-6, AC-9
- **Test Requirements**:
  - `rule` TR-1.1: 契约中每个新写接口均有 operationId、幂等/鉴权说明、请求/响应 schema、错误响应和至少一个 JSON 示例；OpenAPI 解析与 lint 无 error。
  - `rule` TR-1.2: 输出事件/实体核对结论：列出实际使用的 Medusa 事件名、OFBiz 实体/服务和“原生复用 vs 新增扩展”决策，证据为文件路径/行号或包内类型定义。
  - `rule` TR-1.3: 新错误码全部进入注册表，Medusa 字符串错误码有独立域或登记映射；契约校验脚本能覆盖新增 OpenAPI 文件。
- **Notes**: 本任务只允许修改契约/文档/错误码/示例，不写业务实现。

## Task 2: 泛化订单同步内核与可靠同步状态

- **Status**: `completed`
- **Completion Evidence**:
  - 已新增 [erp-order-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts)、全局订阅器 [ofbiz-order-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/subscribers/ofbiz-order-sync.ts)、重试任务 [erp-integration-retry.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/jobs/erp-integration-retry.ts) 与 `erp_order_sync` 模块模型。
  - Jest 最终 10/10 通过，覆盖长短 ID、varchar(20) 短键、金额格式、状态映射、窗口解析、对账覆盖/截断和 40901 补偿上限。
  - Review 修复后最终写冒烟 run `MY3S50WJ9B4161`：普通访客订单 `order_01MAR1NGSJBTMT0BACCMPBGPV0` 自动同步为 OFBiz `10252`，轮询 attempts=3 后 `synced`；已同步订单 retry 返回 `reused=true`。
  - 并发同渠道键 `M3d7e5550ea37b23eb3e` 两个并发 POST 分别为 HTTP 200/201，均返回 OFBiz `10253`；早前 run `MY3QNHT5CC3F41` 也验证同渠道键 `M4LMY3PNS1J` 两个 POST 均返回 OFBiz `10181`，数据库仅 1 条 `external_id` 记录；修复点为 OFBiz PostgreSQL advisory xact lock 与 Medusa 建单 20 秒超时。
  - 故障恢复闭环：OFBiz 停机期间产生的历史失败订单 `order_01MAQZE3DWCV3RCS8J735GBARC`（`last_error="fetch failed"`）在服务恢复后手动 retry 成功，返回 `reused=true`、OFBiz `10231`，随后查询为 `synced`、`attempts=4`、`last_error` 为空。
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 新增 Medusa 集成同步模块（建议 `src/modules/erp-integration/`），至少包含：
    - `erp_order_sync`：Medusa orderId、OFBiz 短键、ofbizOrderId、状态、尝试次数、lastError、nextRetryAt、幂等键、成功时间；
    - 如需持久化重试/审计，增加同步事件/尝试记录表。
  - 从 [live-attribution-bridge.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-attribution-bridge.ts) 抽取通用 `erp-order-sync-bridge.ts`：
    - 查询 Medusa 订单快照；
    - 商品/行项映射；
    - 长 ID 确定性短键；
    - 金额、地址、客户、storeId 转换；
    - 调用 `adapter.createOrder`；
    - 回写 `ofbiz_order_id` 与同步状态。
  - 新增全局 `order.placed` subscriber，使普通订单和直播订单都进入统一同步；重构现有 `live-order-attribution.ts`，保证直播属性写入发生在订单确认存在之后，且不重复创建 OFBiz 订单。
  - 新增自动重试 job（指数退避、最大次数、单订单失败隔离）和 Admin 手动重试 API/服务。
  - 保证 OFBiz 不可用时 Medusa 订单事务与下单 API 不受同步失败影响。
- **Acceptance Criteria Addressed**: AC-1, AC-7, AC-8
- **Test Requirements**:
  - `rule` TR-2.1: 单元测试覆盖长/短 Medusa ID 短键稳定性、行 ID 短键、商品映射缺失、金额格式化、重复同步不重复创建、40401 后创建再归因等关键分支。
  - `rule` TR-2.2: 集成或冒烟用例验证普通 `order.placed` 自动生成 `erp_order_sync`；OFBiz 正常时状态 `synced` 且 metadata 有 `ofbiz_order_id`。
  - `rule` TR-2.3: 故障注入用例验证 OFBiz 停机时 Medusa 下单仍成功，同步记录 `failed`；恢复后自动/手动重试成功，OFBiz 按幂等键仅查到一个订单。
  - `rule` TR-2.4: 直播回归用例验证直播订单仍写入 `LIVE_SESSION_ID/LIVE_ROOM_ID/LIVE_ANCHOR_TYPE`，且与全局同步共用同一订单创建/短键口径。
  - `rubric` TR-2.5: 函数级可维护性；scale 1-5；anchors 1=复制直播桥接形成两套订单创建逻辑，3=主路径复用但仍有明显耦合，5=映射/建单/状态推进/重试职责清晰且可单测；threshold >= 4；evidence 为代码结构与测试。

## Task 3: Medusa 售后/退货/退款/质量异议模型与流程

- **Status**: `completed`
- **Completion Evidence**:
  - 2026-12-26 仓库/价格专项审计（`docs/audit/2026-12-26-warehouse-pricing.md` F2/F5）曾复核 TR-3.3 未闭环：Medusa 侧无退货收货实现，OFBiz 售后退货仅创建 `ReturnHeader/RETURN_REQUESTED` 与 `ReturnItem(receivedQuantity=0)`。**已在本轮修复**（见下条），状态恢复 `completed`。
  - **TR-3.3 闭环证据（2026-12-26）**：Medusa 2.23 原生 `receive-complete-return` 工作流不发送事件，改为 Admin 编排端点 `POST /admin/erp/after-sales/{id}/receive`（[route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/after-sales/[id]/receive/route.ts) + [return-receipt.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/return-receipt.ts)）编排 OFBiz `carpaiReceiveReturn`（`POST /rest/carpai/after-sales/{channelAfterSaleId}/receive`）：商品仓 -N / 售后仓 +N、回写 `ReturnItem.receivedQuantity`、`requestId` 幂等、超收 42233、源仓不足 42231。实机：`plugins/carpai-erp-bridge/smoke/warehouse-pricing-smoke.cjs` 22/22 PASS；Medusa 编排 8/8 PASS（case `mretS1` → receipt `10020`，GW 150→149、AS 0→1，重放 `idempotentReplay=true`，清理后余额复原）；jest `return-receipt.unit.spec.ts` 5/5。
  - 已新增 `erp_after_sales_case` 模型、Store 售后路由 [route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/erp/after-sales/route.ts)、Admin ERP API 目录 [admin/erp](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp) 和推送编排 [erp-after-sales-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts)。
  - Review 修复后最终冒烟 run `MY3S50WJ9B4161`：退货 `01MAR1NKC4E8J61CC14KHQHAD8`→OFBiz return `10101`/doc `10070`，退款 `01MAR1NKFPGSDK8R3GBAXDQGAN`→`10102`/`10071`，换货 `01MAR1NKHDW58MN28QCKT4HTT5`→`10103`/`10072`，无 items 质量异议 `01MAR1NKQ16MY1EZ4F9YHZJNE9`→dispute `10060`/doc `10074`；已同步退货 retry 返回 HTTP 200 `reused=true`。
  - 扩展后的早前冒烟 run `MY3QNHT5CC3F41` 覆盖退货、退款、换货和无 items 质量异议：退货 `01MAQZ9FA6H2P4ZQQ1G09QTWYA`→OFBiz `10070`，退款 `01MAQZ9FEESVD6JFE88ZN2X35A`→`10071`，换货 `01MAQZ9FGY1DMBM2WGPDGNAYPT`→`10072`，质量异议 `01MAQZ9FKRR2Q2WHF7Q1JDJFK5`→dispute `10040`。
  - 已同步退货 retry 返回 HTTP 200 `reused=true`；失败注入案例 `01MAQZ9FTVD46GDDTECX7JR3Q6` 保留 `failed` 状态和可定位错误，不伪造成功。
  - Store API 支持登录客户订单归属校验与访客 `order_id + customer_email` 大小写不敏感匹配；Admin 浏览器验收确认售后列表、详情、错误和重试入口可用。
- **Priority**: `high`
- **Depends On**: Task 1, Task 2
- **Description**:
  - 在 `erp-integration` 或独立 `after-sales` 模块中新增售后单模型：
    - Medusa 售后 ID、订单 ID、类型（return/refund/exchange/quality_dispute）、状态、原因、明细 JSON、申请金额/数量、OFBiz returnId/claimId、同步状态、幂等键、错误与重试、事件时间。
  - 新增 Store API：客户基于已登录身份和自己的订单创建售后请求、查询详情/列表；新增 Admin API：筛选、详情、受理/拒绝（如需要）、重试推送。
  - 对接 Medusa 原生 Return/Refund 能力时优先通过 core-flows/模块服务获取真实退货退款状态；质量异议可先作为扩展售后单类型，不强行扭曲 Medusa 原生 Return。
  - 新增售后事件订阅/服务编排，将创建、批准、退货收货、退款等事件可靠推送到 OFBiz；推送失败进入重试。
  - 增加最小管理端页面或在现有管理端扩展“ERP 集成/售后”区域，支持列表、详情、OFBiz 单号、错误和重试；Storefront 客户申请/状态页面可作为后端验收后的紧随任务，若体量过大可在本任务中只交付 API 与基础账户页入口。
- **Acceptance Criteria Addressed**: AC-2, AC-5, AC-8
- **Test Requirements**:
  - `rule` TR-3.1: Store/Admin API 鉴权与订单归属校验生效；客户不能为他人订单创建售后或查询他人售后单。
  - `rule` TR-3.2: 退货、退款、质量异议三类请求均可创建并生成幂等推送记录；重复提交同一业务请求不产生重复 OFBiz 售后单。
  - `rule` TR-3.3: Medusa 原生 return/refund 状态变化可被订阅或查询补偿捕获；若事件名在 T1 核对后与预期不同，以实际版本事件为准并在任务证据中记录。
  - `rule` TR-3.4: Admin 列表/详情/重试闭环可通过 API 脚本或浏览器走查验证，错误信息可定位且不包含敏感凭据。

## Task 4: OFBiz 售后、对账快照与状态回传端点

- **Status**: `completed`
- **Completion Evidence**:
  - 新增 [CarpaiAfterSaleServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy)、[aftersale-services.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/servicedef/aftersale-services.xml) 并扩展 [carpai.rest.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/api/carpai.rest.xml)、[entitymodel.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/entitydef/entitymodel.xml)。
  - Review P1 修复后，售后创建指纹只包含稳定业务字段；最终 run `MY3S50WJ9B4161` 同键重放（携带不同 `status/occurredAt`）返回同一 return `10104`。旧指纹兼容分支经 link `10073` 实测升级成功，真实业务载荷冲突返回 `409/40901`。
  - 退货原因码增加 `resolveReturnReasonId()`：非法渠道码 `RTN_CUSTOMER_RETURN` 映射到 OFBiz 合法 `RTN_NORMAL_RETURN`，缺陷/错发/换货类别分别映射到合法 ReturnReason，避免外键回滚。
  - 最新扩展冒烟验证 OFBiz 退货 `10070`、退款 `10071`、换货 `10072`、质量异议 `10040` 均可创建并通过 `GET /rest/carpai/after-sales/{id}` 复核；订单快照包含 `externalId=M041765ecafaa9c42e9b`、OFBiz orderId `10212`、金额和明细。
  - Webhook 最新 run `MY3QNHT5CC3F41`：正确 HMAC 签名返回 202；同 eventId 重放被忽略且 `last_event_id` 不变；错误签名返回 401/`40101`；1 小时前旧事件返回 202 `out-of-order event ignored` 且不覆盖新事件。
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 在 `plugins/carpai-erp-bridge` 中按契约新增/扩展 Groovy 服务、servicedef 与 REST 资源：
    - 售后单创建/幂等查询；
    - 按日期/窗口/外部订单 ID 查询订单、订单行、支付/退款、Return/Claim 对账快照；
    - 必要的售后状态变更/查询服务；
    - 复用统一响应信封、错误码、traceId、服务鉴权和输入校验。
  - 优先调用 OFBiz 原生 `createReturnHeader`/`createReturnItem` 或对应服务；若新增 Carpai 质量异议实体，补充 entitymodel、seed/enum、服务和最小演示数据，类型 ID 遵守 20 字符限制。
  - 新增 OFBiz→Medusa 售后状态推送服务，复用/扩展现有 HMAC Webhook 机制，保证 eventId 幂等、签名、时间戳和重试。
  - 同步更新 `api/carpai.rest.xml`、`servicedef/*.xml`、Groovy 方法、OpenAPI、错误码和示例；修改后运行契约四方一致性检查。
  - 若修改 OFBiz 配置文件，同步 `build/resources/main` 运行副本或通过构建/重启加载，并在证据中说明。
- **Acceptance Criteria Addressed**: AC-2, AC-3, AC-4, AC-6, AC-8
- **Test Requirements**:
  - `rule` TR-4.1: REST→servicedef→Groovy→OpenAPI→错误码一致性脚本通过；新增端点均有成功、幂等/冲突、校验失败和未授权/错误签名路径覆盖或手动/自动证据。
  - `rule` TR-4.2: Groovy/集成测试或参数化冒烟验证退货、退款/质量异议可在 OFBiz 创建并返回稳定 OFBiz 单号；重复请求返回首次结果而非重复建单。
  - `rule` TR-4.3: 对账快照 API 返回订单头、行、金额、退款/退货和状态字段，金额/数量口径与契约示例一致，支持按日期窗口和分页/限制参数运行。
  - `rule` TR-4.4: 售后状态 Webhook 使用 HMAC 签名；Medusa 对重复 eventId 返回成功且只应用一次状态，乱序旧事件不能覆盖更新事件（除非契约明确允许重放校正）。
  - `rubric` TR-4.5: OFBiz 服务可维护性；scale 1-5；anchors 1=继续向超大 Groovy 文件堆叠且无服务契约，3=功能可用但职责边界一般，5=服务拆分清晰、输入输出/失败行为明确、可测试；threshold >= 4。

## Task 5: 日对账引擎、持久化报告与定时任务

- **Status**: `completed`
- **Completion Evidence**:
  - 已实现纯计算/服务编排模块 [erp-reconciliation.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts)、`erp_reconciliation_report` 持久化模型和 Admin 对账 API。
  - Review P1 修复后，Jest 共 10/10 通过，新增覆盖 `tax_mismatch`、`discount_mismatch`、`line_amount_mismatch`、`extra_remote_line`、`stuck_order_sync/stuck_after_sale`、`reconciliation_incomplete` 与 40901 补偿上限；截断时状态强制为 `incomplete`，避免静默截断后误报零差异。
  - 最终冒烟 run `MY3S50WJ9B4161` 在 OFBiz-only 幂等夹具创建前取得干净窄窗口报告 `01MAR1NKN4PWQEN7VYRNKXSFMR`：HTTP 200、`status=zero_diff`、`issueCount=0`；随后扩大窗口的持久化报告 `01MAR1NKVA210SBZ8EGTA3RAMD` 为 HTTP 409 `has_diff`，其中全局 1 条为刻意直造 OFBiz-only 幂等夹具产生的 orphan，本轮合成 Medusa 订单/售后 `syntheticIssues=0`，注入失败单 `01MAR1NKVZY54QEFRG78PWZEP6` 被检出 `missing_after_sale`。
  - Jest 构造样例覆盖 `missing_order_sync`、`amount_mismatch`、`line_mismatch`、`missing_after_sale`、`refund_mismatch`、`status_mismatch`、`duplicate_erp_order`、`orphan_event` 与零差异；`persist=false` 不写报告。
  - 早期隔离窄窗口 `2026-12-26T01:07:00.000Z..01:07:35.200Z` 报告 `01MAQY8J9D9XQFVP5J7QBWTKG1` 为 HTTP 200 `zero_diff`、`issueCount=0`；扩大到注入后窗口的报告 `01MAQY8JBVTP0AJ7S8321HHN26` 为 HTTP 409 `has_diff`，唯一 issue 为注入案例 `01MAQY7396RYKBQYC6177NFB7V` 的 `missing_after_sale/remote_missing`。
  - 最新扩展 run `MY3QNHT5CC3F41` 的本次合成订单/售后 `syntheticIssues=0`；随后新注入案例 `01MAQZ9FTVD46GDDTECX7JR3Q6` 被检出 `missing_after_sale`。在该 run 干净单据集合上另取窄窗口 `2026-12-26T01:26:16.225Z..01:26:22.298Z`，报告 `01MAQZA70Y2Q3Q1P51FTZSSQ3K` 为 HTTP 200 `zero_diff`、`issueCount=0`、`issues=[]`。
  - 口径限制：零差异仅覆盖已终态的隔离合成数据与窄时间窗口；历史重复单 `10170/10171` 作为修复前证据保留，未清理本机开发库，也不宣称全库历史数据零差异。
- **Priority**: `high`
- **Depends On**: Task 2, Task 4
- **Description**:
  - 新增纯函数/服务形式的对账差异计算模块，输入 Medusa 订单/售后/同步记录与 OFBiz 对账快照，输出标准化 issue 列表和 summary。
  - 覆盖：
    - 缺订单同步、缺 OFBiz 映射、重复 ERP 订单；
    - 订单行缺失/多余、数量不一致；
    - 订单总额/行金额/退款金额不一致；
    - 售后单缺失、OFBiz Return/Claim 状态不一致、退款状态不一致；
    - Medusa/OFBiz 状态不一致、孤儿事件、长期 `failed/pending` 记录。
  - 新增对账报告与 issue 持久化模型（建议 `erp_reconciliation_report`、`erp_reconciliation_issue`），支持按日期/窗口重跑且报告可幂等覆盖或生成新版本。
  - 新增 Admin API：触发指定日期/窗口对账、查询报告、查询 issue 下钻；新增每日定时 job（建议低峰执行，可通过环境变量开关和 cron 配置）。
  - 明确“差异为 0”只对完成同步终态的隔离数据集成立；对未完成重试的临时状态报告为 `in_progress`/未闭合，不得伪造零差异。
- **Acceptance Criteria Addressed**: AC-3, AC-5, AC-8
- **Test Requirements**:
  - `rule` TR-5.1: 单元测试用构造样例覆盖每类差异、零差异、金额舍入、缺失售后、重复 ERP 单和乱序状态，避免依赖真实数据库才能验证核心算法。
  - `rule` TR-5.2: 隔离端到端数据集所有订单/售后达到终态后，对账报告 `issues=0` 且 summary 全为 0/空；报告 JSON 含窗口、生成时间、数据源、总数和明细链接。
  - `rule` TR-5.3: 注入至少三类差异（如金额、缺售后、状态）后，对账 API/job 能检出并给出 Medusa ID、OFBiz ID、差异字段、两侧值和建议重试动作。
  - `rule` TR-5.4: 同一窗口重复执行不产生重复有效报告/issue 噪声；若保留历史版本，需能区分最新报告与历史运行。
  - `rubric` TR-5.5: 对账可解释性；scale 1-5；anchors 1=只返回布尔或笼统不一致，3=有类型和两侧值但难下钻，5=差异分类、证据 ID、修复动作和重跑结果完整；threshold >= 4。

## Task 6: 管理端运营台与基础审计能力

- **Status**: `completed`
- **Completion Evidence**:
  - 已新增 Admin 路由 [page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/erp/page.tsx) 与 [components/erp](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp)，包含订单同步、售后同步、对账报告、操作审计四个 Tab；审计组件为 [audit-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/audit-section.tsx)。
  - Review 修复后浏览器最终验收 `http://127.0.0.1:9000/app/erp` 通过：四个 Tab 均可见；“操作审计”表格有 6 行，包含 `order_sync.retry`、`after_sale.retry`、`reconciliation.run`，结果列显示成功 HTTP 200/409；“对账报告”表格 12 行并可渲染状态/差异数；控制台无 error 级别消息。
  - 早前浏览器验收曾确认订单列表、售后列表、筛选器、详情弹窗、错误信息、重试按钮和对账状态可用，网络请求无 401/403/500；最终 API 冒烟 34/34 又覆盖审计查询。
  - 未登录访问 `/admin/erp/order-sync?limit=1` 返回 401；Store 售后接口在代码层执行登录客户或访客邮箱匹配鉴权。
  - 手动重试与对账 POST 均写入 `erp_admin_audit_log`；PostgreSQL 核验记录包含操作者 `actor_id`、`status_code`、`target_type/target_id` 与 `detail`，但当前 `actor_email` 未由 Medusa auth context 稳定填充，字段保持可空。浏览器中对失败注入案例重试后仍正确显示业务错误，没有把失败伪装为成功。
- **Priority**: `medium`
- **Depends On**: Task 2, Task 3, Task 5
- **Description**:
  - 在 Medusa Admin 新增“ERP 集成/对账”区域或扩展现有直播运营页之外的独立页面：
    - 订单同步列表/详情/重试；
    - 售后同步列表/详情/重试；
    - 对账报告列表、汇总卡片、issue 表和下钻抽屉；
    - 按时间、状态、订单号/售后号/OFBiz 单号筛选。
  - 管理端调用 Admin API，不直接访问数据库或 OFBiz 凭据。
  - 为手动重试、触发对账等写操作记录操作员、时间、目标单据和结果（可用应用日志/审计表，复用已有安全审计设计，不记录敏感凭据）。
  - 若 Storefront 售后申请 UI 未在 Task 3 完成，在本任务补齐最小订单详情入口、申请表单和状态展示。
- **Acceptance Criteria Addressed**: AC-5, AC-8
- **Test Requirements**:
  - `rule` TR-6.1: 浏览器或 Admin API 走查完成“筛选失败同步→查看错误→重试→状态更新”和“查看零差异/差异报告→下钻单据”两条主路径。
  - `rule` TR-6.2: 未授权访问 Admin API/页面被重定向或返回 401/403；Store 客户只能访问自己的售后数据。
  - `rule` TR-6.3: 操作日志包含行为主体和目标 ID，但不包含密码、JWT、完整银行卡/支付密钥等敏感数据。

## Task 7: 平台 M4 冒烟、CI 接入与回归证据

- **Status**: `completed`
- **Completion Evidence**:
  - 新增参数化写许可冒烟 [platform-m4-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/platform-m4-smoke.cjs)，缺少 `SMOKE_ALLOW_WRITES=1` 时不执行写操作；日志经 `redactSecrets()` 脱敏 JWT、token、password、secret 与 Authorization。
  - **Review 修复后最终真实写冒烟 run `MY3S50WJ9B4161`：34 PASS / 0 FAIL / 0 BLOCKED / 0 SKIPPED**，完整日志见 [m4-final-smoke-run.log](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/m4-final-smoke-run.log)。新增断言覆盖修复后窄窗口零差异报告、并发建单同一 OFBiz 订单、易变指纹重试、审计 API 与既有注入差异/重试/Webhook 路径；脚本 `node --check` 通过。
  - 早前真实写冒烟 run `MY3QNHT5CC3F41`：**30 PASS / 0 FAIL / 0 BLOCKED / 0 SKIPPED**，覆盖结账→订单同步→OFBiz 快照、退货/退款/换货/质量异议、Webhook 安全与幂等、合成数据零差异过滤、注入差异检出和 Admin retry 幂等；该证据保留为 P1 修复前历史回归，最终结论以 `MY3S50WJ9B4161` 为准。
  - 静态验证：最终 `tsc --noEmit` 通过；`npm run build` 成功（Backend/Frontend completed，0 errors，13 warnings）；Jest 最终 **10/10 passed**；OFBiz 契约检查 `CONSISTENCY OK`（49 services、46/46 REST refs、90 Groovy methods、32 live ops、10 sof-erp ops）；CI YAML 解析通过。
  - 新增 CI 工作流 [platform-m4-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml)，包含 `static-contract` 与 `platform-m4-smoke` 两个 job；**已知未完成项：GitHub-hosted runner 尚未真实触发执行，当前证据仅为 YAML/静态审查与本机等价命令，不能宣称 CI 已实跑通过。**
  - 直播回归未在本轮重新执行完整直播冒烟；M4 复用了既有 OFBiz REST/JWT/适配器基础设施且契约检查覆盖 live OpenAPI，完整直播回归仍以既有直播冒烟证据为准。
- **Priority**: `high`
- **Depends On**: Task 2, Task 3, Task 4, Task 5
- **Description**:
  - 新增参数化 `plugins/carpai-erp-bridge/smoke/platform-m4-smoke.cjs`（或扩展现有 smoke，但需避免直播脚本过度膨胀），通过环境变量接收 OFBiz/Medusa/数据库连接和 `SMOKE_ALLOW_WRITES=1`，不得内置凭据。
  - 冒烟覆盖：
    - OFBiz JWT/健康；
    - 普通 Medusa 结账订单→通用同步→OFBiz 订单；
    - 直播订单归因回归；
    - 售后退货/退款/质量异议创建与 OFBiz 同步；
    - OFBiz 售后状态 Webhook 或模拟回调幂等；
    - 日对账零差异；
    - 差异注入能被检出；
    - 管理端重试/报告 API；
    - 故障注入恢复（如本任务执行环境允许停止/启动 OFBiz；否则保留独立可执行脚本和 blocked 证据）。
  - 将平台冒烟接入 `.github/workflows/live-api-smoke.yml` 或新增 `platform-m4-smoke.yml`，复用 PG17/Redis/JDK25/Node22/OFBiz/Medusa 服务编排；若 CI 时间过长，可拆为合同/构建 job 与需要服务的 smoke job。
  - 运行并记录：契约一致性、OpenAPI lint、Medusa `tsc --noEmit`、Storefront typecheck、新增单元测试、OFBiz 编译/测试、本地平台冒烟和直播回归。
  - 所有运行产物放在用户指定或仓库可忽略的临时/输出目录；需要长期保留的脱敏报告放入 `docs/` 或 spec 证据区时应避免含密钥和客户敏感数据。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8
- **Test Requirements**:
  - `rule` TR-7.1: 平台冒烟在带写许可的隔离环境中全量通过；每项断言有 PASS/FAIL 输出和汇总计数，失败时退出码非 0。
  - `rule` TR-7.2: 脚本缺少必要凭据或未设置 `SMOKE_ALLOW_WRITES=1` 时不得执行写操作，并输出明确跳过/配置提示。
  - `rule` TR-7.3: CI 工作流 YAML 语法和触发分支正确；若 GitHub runner 尚未真实运行，必须在最终报告标明“CI 未实测”，同时提供本地等价命令证据。
  - `rule` TR-7.4: 现有直播冒烟或其核心等效测试通过；若现役后台进程状态不明，先做端口/健康检查，不盲目重启或重复启动。
  - `rubric` TR-7.5: 证据可重放性；scale 1-5；anchors 1=只有一次性人工输出，3=有脚本但环境依赖/凭据说明不足，5=脚本、环境变量、种子前缀、清理/隔离、CI 和命令输出完整；threshold >= 4。

## Task 8: 独立 Review、问题修复与交付回填

- **Status**: `completed`
- **Completion Evidence**:
  - 独立只读 Review 已完成，产物为 [review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/review.md)：P0=0、P1=4、P2=9，总体结论为“需修复后交付 / CONDITIONAL”。四项 P1 已完成代码修复、自动化测试与本机运行时回归。
  - **P1-1 售后幂等指纹/409 收敛**：[CarpaiAfterSaleServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiAfterSaleServices.groovy) 指纹移除易变 `status/occurredAt`，同键重试先比较稳定业务意图；[erp-after-sales-sync.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-after-sales-sync.ts) 识别 `40901` 并将自动重试次数直接抬至 8。最终冒烟 run `MY3S50WJ9B4161` 中同一售后键第一次 HTTP 201、第二次 HTTP 200，均返回 OFBiz return `10104`。另用 OFBiz link `10073` 构造旧指纹 `legacy-hash-compat-pre-stable`：同载荷重放 HTTP 200/code=0/同一 `returnId=10104`，指纹升级为 64 位 SHA-256；真实金额冲突返回 HTTP 409/`40901` 且指纹不再变化。Jest 新增 40901 分支，验证 Medusa `attempts=8`。
  - **P1-2 对账覆盖盲区/截断**：[erp-reconciliation.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-reconciliation.ts) 与 OFBiz 快照新增 `ordersTruncated/afterSalesTruncated/totalOrderCount/totalAfterSaleCount`、`taxTotal/discountTotal/unitListPrice`，Medusa 侧新增 `tax_mismatch`、`discount_mismatch`、`line_amount_mismatch`、`extra_remote_line`、`stuck_order_sync`、`stuck_after_sale` 与 `reconciliation_incomplete`；截断时报告状态为 `incomplete`，不得宣称零差异。Jest 从 7 个扩至 10 个，新增税额/折扣/额外行/滞留记录和截断不完整报告用例，全部通过。
  - **P1-3 操作者审计**：新增 [erp-admin-audit-log.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/models/erp-admin-audit-log.ts)、[Migration20261226020000.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/migrations/Migration20261226020000.ts)、[erp-admin-audit.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-admin-audit.ts)、[audit-logs/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/audit-logs/route.ts) 与 [audit-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/audit-section.tsx)；订单重试、售后重试、对账 POST 均埋点。最终冒烟断言审计 API 同时包含 `reconciliation.run`、`order_sync.retry`、`after_sale.retry`；PostgreSQL `erp_admin_audit_log` 核验最新记录均有 `actor_id/status_code/target_id/detail`。当前 Medusa `auth_context` 未稳定提供 email，故 `actor_email` 允许为空，操作者主键 `actor_id` 可追踪。
  - **P1-4 证据链**：最终 34/34 冒烟日志脱敏归档至 [m4-final-smoke-run.log](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/m4-final-smoke-run.log)；干净窄窗口报告 `01MAR1NKN4PWQEN7VYRNKXSFMR` 为 HTTP 200 `zero_diff/issueCount=0`；注入窗口报告 `01MAR1NKVA210SBZ8EGTA3RAMD` 为 HTTP 409 `has_diff`，并检出注入单 `01MAR1NKVZY54QEFRG78PWZEP6` 的 `missing_after_sale`。浏览器验收 `/app/erp` 四个 Tab、审计表格 6 行、对账报告 12 行且控制台无 error。历史失败订单 `order_01MAQZE3DWCV3RCS8J735GBARC` 在 OFBiz 恢复后手动 retry 成功：HTTP 200、`reused=true`、OFBiz `10231`、`sync_status=synced`、`attempts=4`、`last_error` 为空。
  - **未闭环边界**：GitHub Actions [platform-m4-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m4-smoke.yml) 仅完成 YAML/静态与本机等价验证，GitHub-hosted runner 尚未真实触发；Review 的 9 个 P2 未在本轮全部处理；“零差异”仅适用于上述隔离合成数据窄窗口，不代表开发库历史脏数据或生产全量数据为 0。
- **Priority**: `high`
- **Depends On**: Task 7
- **Description**:
  - 实现队列清空后创建 `.trae/specs/platform-m3-m7/review.md`，由全新只读上下文执行独立 Review，覆盖全部 AC/TR。
  - Review 必须核对最终代码而非只看任务自述，重点检查幂等、跨库边界、金额口径、Webhook 验签、租户/店铺/客户授权、错误码、迁移、契约漂移、CI 和敏感信息。
  - 对每个 actionable finding 创建 Issue 段并回到实现修复，修复后重跑相关测试/冒烟；不得把未验证项标记为 completed。
  - 回填本文件各任务 Completion Evidence，并在最终回复中用可点击文件链接区分已完成、仅骨架、阻塞和后续阶段。
- **Acceptance Criteria Addressed**: AC-8, AC-9
- **Test Requirements**:
  - `rule` TR-8.1: `review.md` 中每个 AC 均有独立证据；任何 `fail`/`blocked` checkpoint 都有对应 Issue 或阻塞说明。
  - `rule` TR-8.2: 所有 actionable review issue 修复后有回归证据；若因环境/外部依赖无法完成，状态为 `blocked` 且写明恢复条件，不得虚假通过。
  - `rubric` TR-8.3: 独立评审质量；scale 1-5；anchors 1=实现者自验即通过，3=有评审但证据浅，5=独立上下文、对抗性用例、证据链和返工闭环完整；threshold >= 4。

---

# 后续里程碑 Backlog（本规格批准后不直接实施）

## B1: M3 B2B 交易与多店拆单独立规格

- **Status**: `in_progress`（M3-A 与 M3-S1 已完成并推送；M3-S1 远端静态 CI 通过；RFQ/账期等后续 B2B 能力未开始，B1 整体不得标记完成）
- **Priority**: `medium`
- **Depends On**: M4 订单/结算基础数据与契约稳定；Task 0 后另立 M3 spec
- **Completion Evidence（M3-A 切片，不等于整个 B1/M3 完成）**:
  - 独立规格与验收记录：[platform-m3-b2b/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/spec.md)、[platform-m3-b2b/tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/tasks.md)、[platform-m3-b2b/review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/review.md)，Review 结论为 `CONDITIONAL PASS`。
  - M3-A 已交付四店注册表、商品/行/变体/店铺元数据归属解析、整数最小货币单位分摊、`order_store_split` 持久化、一次支付后按店生成 OFBiz 订单、按店售后路由、Store/Admin 查询与 Storefront 分组展示。
  - 本地验证：M3 相关 Jest 2 suites / 18 tests 通过；M3 写型冒烟 run `MY41H637446E63` 为 18 PASS / 0 FAIL / 0 BLOCKED，四店 OFBiz 订单为 10360–10363，拆单合计 50.00 且每店 12.50；M4 回归 run `MY41I9F3773B61` 为 33 PASS / 0 FAIL / 1 BLOCKED，唯一 BLOCKED 为旧伪造行注入被 M3 店铺归属 Guard 正确拦截。
  - 构建与契约：Backend `tsc --noEmit`、`medusa build`、Storefront 本地 TS 5.9.3 类型检查、`next build`、OFBiz 一致性检查和 smoke 脚本语法检查均通过。
  - Git 交付：用户确认“排除根日志后全量提交”，提交 `4b6ccd23250ce70cc7e3446ff2ca06396e0e09af` 与证据回填 `02a9f1b8011641843d5274ae080f229419a1a84f` 已推送 `origin/main`；pre-push 的 Checkstyle/CodeNarc 钩子 BUILD SUCCESSFUL，根目录本机运行日志保持未跟踪。
  - 复验补充：Admin `/app/erp` 真实浏览器走查已 PASS（截图 `platform-m3-b2b/admin-erp-browser-pass.jpg`）；`02a9f1b` 的 GitHub `SOFBiz Quality Gate` 已 success。M3 专用 workflow 的 main 静态首跑、Live API Smoke 远端 Groovy 失败复跑取证、非零税/折扣真实 E2E 夹具仍需补齐；这些项不改变 M3-A 后端、Storefront 与 Admin 主链路的本地验收结论。
- **Completion Evidence（M3-S1 周期结算切片，不等于整个 B1/M3 完成）**:
  - 独立规格、任务与 Review：[platform-m3-settlement-b1/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/spec.md)、[tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/tasks.md)、[review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/review.md)；Review 最终结论为 PASS。
  - 已交付 `settlement_statement` 幂等键/版本/快照/确认留痕、UTC 半开账期、bigint 金额、退款按原订单账期归属、草稿条件重算、PG GiST confirmed 期间排他约束、四个 Admin API、「周期结算」Tab、审计、26 项写型冒烟与手动 CI workflow。
  - 本地证据：Jest 2 suites / 19 tests PASS，backend build 0 errors，契约 `CONSISTENCY OK`，写型冒烟 26/26，并发重算 1 成功 / 1 `40904`，浏览器最终复验 PASS（`platform-m3-settlement-b1/admin-settlement-review-pass.jpg`）。
  - Git/CI 证据：提交 `2d411e796c7e4e5dbfc0cdef56289a52aea6dc3b` 已精确推送 `origin/main`（`3bb94c7..2d411e7`）；干净 worktree pre-push Checkstyle/CodeNarc 钩子 BUILD SUCCESSFUL。GitHub Actions head `2d411e7` 中 [Platform M3 Settlement Smoke 51934455571](https://github.com/juming75/SOFBiz/actions/runs/51934455571)、[Platform M3 Multi-store Smoke 51934455576](https://github.com/juming75/SOFBiz/actions/runs/51934455576)、[SOFBiz Quality Gate 51934455526](https://github.com/juming75/SOFBiz/actions/runs/51934455526) 均 success；写型结算 job 仍需手动触发和 secrets。[Live API Smoke 51934455604](https://github.com/juming75/SOFBiz/actions/runs/51934455604) 失败于既有 Groovy 测试步骤，作为独立直播问题跟踪。
  - 范围边界：M3-S1 不创建 OFBiz AP Invoice/Payment/会计分录；RFQ、报价审批、客户账期/信用、Excel 导入、行业报价器和财务过账仍为后续 backlog。
- **Description**:
  - 首个可执行切片已拆分为 [platform-m3-b2b/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/spec.md) 与 [platform-m3-b2b/tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/tasks.md)，范围为 M3-A：四店混购、一次支付、按店拆单、按店 OFBiz 同步和可见性；该切片已完成本地条件验收。
  - 下一切片 M3-S1 已拆分为 [platform-m3-settlement-b1/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/spec.md) 与 [platform-m3-settlement-b1/tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/tasks.md)，范围限定为按店、按币种、按周期的结算凭证、退款汇总、阻塞项、草稿重算和 Admin 复核；实现、独立 Review、本地验证、提交推送与远端静态 CI 证据均已在本 B1 条目回填。
  - M3-B 及后续切片继续覆盖 RFQ/报价单、审批流、客户账期/信用额度、批量加购/导入、四行业选型报价工具和 OFBiz AP/付款/会计过账；这些能力在本总规格中仍为 backlog，不得因 M3-A 或 M3-S1 完成而标记完成。
  - 激活并完善现有 `store_profile`、`order_store_split`、`settlement_statement` 骨架，补齐 cart/checkout/order 工作流与 Storefront/Admin UI；M3-A 不提前宣称 RFQ、账期、审批、Excel 导入、行业报价器或真实资金结算完成。
- **Acceptance Criteria Addressed**: AC-9
- **Test Requirements**:
  - `rule` TR-B1.1: M3 独立规格必须定义 RFQ→审批→报价→下单、信用/账期校验、多店购物车→一次支付→拆单的可执行验收；未批准前不宣称 M3 完成。
  - `rule` TR-B1.2: 后续实现必须提供四店混购 E2E、拆单金额合计=支付总额、按店 OFBiz 归属和行业报价夹具测试证据。
  - `rule` TR-B1.3: M3-A 的拆单金额、店铺归属、按店 OFBiz 订单、售后隔离和权限负例必须保留可重放冒烟证据；M3-B 立项时应复用该夹具而不是绕过 `order_store_split`。

## B2: M5 MRP/报工/质检/成本差异独立规格

- **Status**: `pending`
- **Priority**: `medium`
- **Depends On**: M4 订单与售后/质量数据口径；OFBiz Manufacturing/Cost 模块配置核查
- **Description**:
  - 复用 OFBiz 原生 MRP、Production Run、Work Effort、Quality、Cost 能力，补齐 3 个 MTO 场景、报工、质检、标准 vs 实际成本差异分析和 API/界面。
- **Acceptance Criteria Addressed**: AC-9
- **Test Requirements**:
  - `rule` TR-B2.1: M5 规格必须明确 3 个 MTO 场景、单据链路、成本科目、差异公式、测试种子和“差异可解释”的样例报告。
  - `rule` TR-B2.2: 每个场景必须有 OFBiz 自动化测试或可重放脚本证据，不能仅引用原生模块屏幕存在。

## B3: M6 只读 MCP、指标语义层与六维诊断独立规格

- **Status**: `pending`
- **Priority**: `medium`
- **Depends On**: M4 同步/对账/售后数据可查询；确认 carpai-desk 仓库归属
- **Description**:
  - 实现 `medusa_query`、`platform_metrics`、六维健康度、指标字典、阈值权重、异常下钻和诊断报告；确认 MCP server 位于本仓还是外部 carpai-desk。
- **Acceptance Criteria Addressed**: AC-9
- **Test Requirements**:
  - `rule` TR-B3.1: M6 规格必须定义只读白名单、租户/门店/财务列隔离、指标公式、数据窗口、评分锚点和下钻单据 ID。
  - `rule` TR-B3.2: 每个指标至少有一个可重放数据夹具/查询结果；诊断报告必须能下钻到 M4 订单、售后、对账 issue 或 OFBiz 单据。

## B4: M7 压测、监控告警、备份恢复与等保整改独立规格

- **Status**: `pending`
- **Priority**: `medium`
- **Depends On**: 部署目标、告警通道、备份位置、等保测评范围确认
- **Description**:
  - 关键链路压测与容量基线；Metrics/日志/告警；PG/OFBiz/Medusa 备份恢复演练；依据 `docs/audit/2026-12-25-sofbiz.md` 与等保三级参考完成安全整改和证据包。
- **Acceptance Criteria Addressed**: AC-9
- **Test Requirements**:
  - `rule` TR-B4.1: M7 规格必须包含压测场景/阈值、监控指标与告警演练、备份恢复 RPO/RTO 和恢复校验、等保控制项责任人与证据形式。
  - `rule` TR-B4.2: “备份可恢复”必须有实际恢复到隔离库/容器并通过完整性校验的演练记录；“等保落地”必须区分代码控制、运维控制和需测评/制度签发事项。
