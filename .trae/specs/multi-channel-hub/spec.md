# SOFBiz 多渠道协同（Channel Hub）规格

## Overview

- **Summary**：本规格定义 SOFBiz 独立站（Medusa）作为商品与渠道发布控制面，与 OFBiz 库存权威账本、渠道适配层协同，实现“一键多渠道发布、渠道库存分配、销售出库自动减计、三方对账”的总体设计与分期落地。首发试点渠道为**园区平台 + 自营站**，外部平台（抖音、淘宝、京东、Google Merchant）先冻结适配器契约与调研清单，不在本期伪造真实平台接入。
- **Purpose**：在不破坏现有 M3/M4 订单、库存、退货与统一登录契约的前提下，把商品发布、渠道展示管理、渠道库存划拨与防超卖纳入可审计、可重放的事务边界；解决“商品源头在 Medusa、库存落账在 OFBiz、渠道在外部平台”之间的职责与一致性难题。
- **Target Users**：
  - 商品/运营：维护渠道档案、渠道 Listing（标题/图片/类目/价格覆盖）、一键发布与下架、查看各渠道审核与同步状态；
  - 仓储/供应链：给指定渠道划拨库存、释放分配、查看渠道可售与占用、处理短缺与对账差异；
  - 渠道/销售：管理平台凭证引用、查看订单/售后回传状态、查看渠道销售与库存同步状态；
  - 运维/研发：通过幂等 API、Outbox、WebhookInbox、对账脚本与冒烟脚本定位问题。

## Goals

1. **职责边界冻结**：Medusa 管“商品主数据投影 + 渠道 Listing/展示覆盖 + 发布编排 + 订单受理”；OFBiz 管“物理库存 + 渠道分配桶 + 调拨/硬扣减/回补”；适配层只做平台协议转换，不直接改库存。
2. **一键多渠道发布**：以渠道 Listing 为中心，支持单渠道/多渠道发布任务、预检校验、任务拆分、失败重试、审核状态回传与渠道展示覆盖管理。
3. **渠道库存分配与安全减计**：在 OFBiz 新增渠道分配桶与 Append-Only 流水；划拨/占用与物理库存变动分离；销售出库沿用现有 `CarpaiSalesDeduction` 唯一硬扣减并在同事务消耗渠道分配；幂等、不超卖、不产生负库存。
4. **渠道可售同步与对账**：向渠道推送可售量时使用“分配余量/共享 ATP − 缓冲”，记录推送状态与版本；提供平台订单、分配流水、OFBiz 扣减三方对账与差异输出。
5. **试点可运行**：园区平台 + 自营站先跑通“渠道注册 → 渠道 Listing → 一键发布 → 渠道划拨 → 下单自动扣减 → 取消/售后退货 → 对账”全链路，使用可注入适配器与真实本地服务验证。
6. **可验证、可回滚**：模型仅新增表/实体/接口，不重写既有迁移；所有写接口要求幂等键与管理员鉴权；外部凭据只从 env 读取，不提交密钥。

## Non-Goals

- **不实现抖音、淘宝、京东、Google Merchant 的真实发布/库存/订单接口**：本期只定义 `ChannelAdapter` 契约、Mock/SelfSite 适配器与试点园区适配器；外部平台资质、OpenAPI 审批、ISV 接入与真实凭据不在本期伪造。
- **不把 Medusa 做成库存主账本**：Medusa 不直接修改 OFBiz 库存表，`reserved_quantity` 仍只作为渠道软占用投影。
- **不做跨平台强一致分布式事务**：外部调用使用 Outbox + 幂等 + 状态机 + 对账补偿，不将数据库事务包裹外部 HTTP。
- **不重做商品/价格主数据写入**：基础商品、基础价、成本仍以 OFBiz 为源头；Medusa 只做渠道标题/描述/图片/SEO 与渠道价格策略覆盖。
- **不实现平台结算/发票/资金清分**：沿用现有 M3/M4 结算与对账切片，不新增平台资金账户体系。
- **不修改现有 M3/M4 订单、售后、直播归因和统一登录语义**；新增字段均为可选扩展。

## Background & Context

### 已有可复用基础

- **职责与幂等基线**：[core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md#L8-L15) 已明确商品/价格/库存/订单权威方；§2.3 已定义 OFBiz 为唯一硬扣减方、Medusa `reserved_quantity` 为渠道软占用、`Medusa 可售 = OFBiz ATP − 渠道未履约占用`。
- **库存链路**：`CarpaiInventoryTransfer`（成品仓→商品仓调拨，`requestId` 幂等 + 源仓 ATP 校验 + advisory lock）、`CarpaiSalesDeduction / CarpaiSalesDeductionItem`（建单同事务硬扣减，`orderId` 唯一锚点，GW 优先/FG 补扣、短缺登记不产生负库存）、`CarpaiReturnReceipt / CarpaiReturnReceiptItem`（退货回补）均已实现并有实机冒烟。
- **服务与契约**：OFBiz REST 前缀 `/rest/carpai`，服务定义在 `plugins/carpai-erp-bridge/servicedef/*.xml` 与 `api/carpai.rest.xml`；OpenAPI 在 [sof-erp-commerce.yaml](file:///d:/studying/Carpfamily/SOFBiz/contracts/openapi/sof-erp-commerce.yaml)；错误码注册在 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md)。
- **Medusa 扩展范式**：`growth` 模块已验证“自定义模块 + 新增迁移 + Admin/Store API + 纯函数单测 + smoke”的落地方式；`store-profile` 已有 `code/sales_channel_id/ofbiz_facility_id` 映射；`ofbiz-adapter` 已统一封装 OFBiz REST 调用与服务令牌刷新。
- **现有渠道相关**：`store_profile.sales_channel_id` 与 Medusa Sales Channel 可复用作自营站/多店归属；尚无渠道档案、渠道 Listing、发布任务、渠道分配桶与 Webhook 收件箱。

### 当前基线与并行注意事项

- 设计基线提交：`26d50d5`（fix(unified-auth,warehouse)）；本规格实施前实测 Medusa `:9000/health` 200、Storefront `:8123/` 200、OFBiz `:8089/` 404（端口在监听，根路径无映射）。
- 工作区存在并行会话在途改动（`plugins/carpai-erp/ofbiz-component.xml`、`plugins/carpai-erp/data/CarpaiProductionDemoData.xml`、`plugins/carpai-erp/sql/medusa-analytics/`、`.trae/specs/live-commerce-channel/runbook.md` 等），本规格只修改自己相关文件，不覆盖/回滚他人在途改动。
- 本地演示库存已被销售扣减冒烟消耗（CTN-001 FG 1200→1198）；写型冒烟前需按说明决定是否重载 `seed,seed-initial,ext` 恢复基线，或使用独立测试 SKU 避免污染演示数据。

## Assumptions

- **A1 试点范围**：首发只做“园区平台 + 自营站”；抖音/淘宝/京东/Google 以 `ChannelAdapter` 接口和调研清单交付，真实接入需外部资质/凭据到位后再立项，不伪造 `ONLINE` 状态。
- **A2 渠道分配账本归属**：`CarpaiChannelAllocation` / `CarpaiChannelAllocationEntry` 归 OFBiz 权威持有，与 `InventoryItem` 同库事务；Medusa 只通过 OFBiz REST 创建/释放/查询分配并保存投影。
- **A3 渠道编码**：渠道编码 `channelCode` 为短码（≤20 字符，如 `STOREFRONT`、`PARK`、`DOUYIN`、`TAOBAO`、`JD`、`GOOGLE`），同时用于 OFBiz 分配桶、订单属性与适配器配置；Medusa `channel_account.code` 与之对应且唯一。
- **A4 库存模式**：渠道档案声明 `inventoryMode`：`SHARED`（共享 OFBiz 可售库存，沿用现有 GW→FG 扣减）或 `DEDICATED`（仅允许消耗该渠道分配桶，不再从无分配库存扣减）。自营站默认 `SHARED`，园区平台试点可配置为 `DEDICATED` 以验证划拨隔离。
- **A5 平台调用失败语义**：外部平台不可达/限流时，发布任务与库存推送保持 `FAILED/PENDING` 并记录错误与重试时间，不得把本地 Listing 标记为 `ONLINE` 或把平台库存标记为已同步。
- **A6 迁移与环境**：Medusa 新增 `channel-hub` 模块使用新迁移，不修改既有已执行迁移；OFBiz 新实体通过 `--load-data readers=seed,seed-initial,ext` 建表并重启生效；所有真实凭据从 env 读取，仓库只保留 `.env.template` 与占位说明。

## Functional Requirements

### FR-C1 渠道档案与 Listing 管理（Medusa）

- 新增 `channel_account`：`code` 唯一、`name`、`platformType`（`SELF_SITE/PARK_PLATFORM/DOUYIN/TAOBAO/JD/GOOGLE`）、`adapterKey`、`status`（`ACTIVE/DISABLED`）、`salesChannelId`、`storeProfileId`、`ofbizStoreId`、`ofbizChannelCode`、`inventoryMode`（`SHARED/DEDICATED`）、`config`（非敏感配置 JSON）、`credentialsRef`（env 前缀/引用，不存明文密钥）。
- 新增 `channel_listing`：按 `(channelAccountId, variantId)` 唯一，保存 `externalSku`、`ofbizProductId`、`externalProductId`、类目、标题/描述/图片/属性/价格策略覆盖、`status`、`listingVersion`、`lastPublishedVersion`、`lastError`、平台原始状态与时间戳。
- 新增 Admin API：渠道列表/创建/更新、Listing 列表/创建/更新/校验；写接口要求管理员登录与 `Idempotency-Key`（更新可接受 `expectedVersion` 做乐观锁）。
- 渠道展示覆盖字段与基础价/成本/库存分离：校验拦截试图覆盖基础价、成本或库存的请求；渠道价格策略只允许加价/折扣/促销价等本地计算规则，成交仍受价格守卫约束。

### FR-C2 一键发布任务与状态机（Medusa）

- 新增 `channel_publish_job` 与 `channel_publish_task`：发布请求支持按渠道账号、Listing 或商品/变体范围创建；按“渠道账号 × Listing × 动作 × listingVersion”拆分任务。
- 状态机冻结：
  - Listing：`DRAFT → READY → SUBMITTING → ONLINE`，失败转 `REJECTED`，下架成功转 `OFFLINE`；`REJECTED` 可修正后回 `READY`；`ONLINE` 重新发布时经 `SUBMITTING` 回到 `ONLINE/REJECTED`。
  - PublishJob：`PENDING → RUNNING → SUCCEEDED | PARTIAL | FAILED`（可 `CANCELLED` 仅限未开始任务）。
  - PublishTask：`PENDING → SUBMITTING → SUCCEEDED | FAILED | REJECTED`，重试仅针对 `FAILED/REJECTED` 且记录 `attemptCount`。
- `ChannelAdapter` 接口冻结：`validateListing(listingSnapshot)`、`publishListing(task)`、`unpublishListing(task)`、`pushStock?(channelAccount, variantId, qty, version)`、`verifyWebhook(request)`、`parseWebhook(payload)`。适配器实现通过 `adapterKey` 注册；未知 adapterKey 返回明确错误，不静默默认成功。
- 纯函数/规则层负责预检：`ofbiz_product_id` 必填、externalSku 必填且渠道内唯一、渠道必填类目/属性/图片规格、覆盖字段类型/长度/URL 校验；校验结果写入任务 `requestPayload` 与 `lastError`。

### FR-C3 Outbox、WebhookInbox 与同步可靠性（Medusa）

- 新增 `channel_outbox`：商品/变体更新、Listing 变更、渠道推送事件先落 Outbox（唯一 `idempotencyKey`），由处理器异步消费；`PENDING → PROCESSING → DONE | FAILED → DEAD`，超过最大尝试次数转 `DEAD` 并告警。
- 新增 `channel_webhook_inbox`：所有渠道回调先验签再按 `(channelCode, eventId)` 幂等落库，状态 `RECEIVED → PROCESSING → PROCESSED | IGNORED | FAILED`；失败可重放且不重复处理业务副作用。
- 默认 `autoPublishUpdates=false`：商品更新只生成待发布提示，不自动推送外部平台；渠道配置允许时才对 `ONLINE` Listing 自动生成更新任务。
- 提供可重放的处理器入口（Admin API 或 CLI 脚本）用于本地/CI 冒烟显式驱动 Outbox 与任务执行，不依赖进程内定时器作为唯一执行方式。

### FR-C4 渠道库存分配桶（OFBiz）

- 新增实体：
  - `CarpaiChannelAllocation`：`allocationId`（主键）、`requestId`（唯一幂等键）、`channelCode`、`productId`、`facilityId`、`quantity`、`consumedQuantity`、`releasedQuantity`、`statusId`（`ACTIVE/CLOSED`）、`note`、`createdByUserLogin`、`createdDate`、`updatedDate`。
  - `CarpaiChannelAllocationEntry`：Append-Only 流水，`entryId`、`allocationId`、`channelCode`、`productId`、`facilityId`、`entryType`（`ALLOCATE/CONSUME/RELEASE/RETURN`）、`quantity`、`orderId`、`orderItemSeqId`、`requestId`、`idempotencyKey`（唯一）、`note`、`createdDate`。
- REST 契约（实现阶段同步 OpenAPI）：
  - `POST /carpai/channels/{channelCode}/allocations`：请求 `{requestId, productId, facilityId?, quantity, note?}`；不指定 facilityId 时按商品仓默认映射解析；源仓可用约束 `自由可分配 = 该仓物理 ATP − 所有渠道未消耗分配余量`，不足返回 `42244`；同 `requestId` 重放返回 `200 idempotentReplay=true`，不重复占用。
  - `GET /carpai/channels/{channelCode}/allocations`：按渠道/商品/仓/状态筛选。
  - `POST /carpai/channels/{channelCode}/allocations/{allocationId}/release`：请求 `{requestId, quantity?}`，默认释放全部剩余；超额释放返回 `42245`；同 `requestId` 重放幂等。
  - `GET /carpai/channels/{channelCode}/inventory/{productId}`：返回分仓 `onHand`、`atp`、本渠道 `allocatedRemaining`、其他渠道占用、`freeToAllocate`。
- 所有写操作使用 PostgreSQL 事务级 advisory lock，锁顺序固定为 `carpai-deduct-stock:<product>:<facility>` 先于 `carpai-channel-alloc:<product>:<facility>`，多仓按 key 排序获取，避免与销售扣减、其他分配并发死锁/重复占用。

### FR-C5 订单消耗渠道分配与自动减计（OFBiz + Medusa）

- `POST /carpai/orders` 请求新增可选 `channelCode` 与 `inventoryMode`（`SHARED/DEDICATED`，缺省 `SHARED`）；订单写入 `OrderAttribute(attrName='CARPAI_CHANNEL_CODE')` 便于对账；既有调用方不传时行为保持不变。
- `SHARED`：沿用现有销售出库硬扣减（GW 优先、FG 补扣、幂等、短缺不产生负库存），不消耗渠道分配桶。
- `DEDICATED`：只允许消耗该 `channelCode + productId` 的有效分配桶（按批次创建时间 FEFO 消耗）；物理扣减仅从存在分配桶的 `facilityId` 出库；分配余量不足时只扣可用分配量，剩余登记 `shortQuantity` 与 `CARPAI_INVENTORY_SHORTAGE=Y`，绝不从无分配库存补扣、不产生负库存。
- 消耗分配与物理硬扣减在同一 OFBiz 事务内完成：先写 `CarpaiSalesDeduction/Item`，再逐批次扣减 `consumedQuantity` 并追加 `CONSUME` 流水（`idempotencyKey = orderId:orderItemSeqId:allocationId`）；失败整体回滚。订单重放由 `CarpaiSalesDeduction(orderId)` 唯一锚点保证不重复消耗。
- 响应 `inventoryDeduction` 增加可选 `channelAllocation` 摘要：`{channelCode, inventoryMode, consumedTotal, shortageQuantity, allocations: [{allocationId, facilityId, consumedQuantity}]}`。
- Medusa `ofbiz-adapter` 与订单同步链路透传渠道 `channelCode/inventoryMode`；Medusa Admin 提供渠道分配管理代理：创建分配、释放、查询渠道库存与分配列表。
- 取消/售后退货：退货回补仍走 `CarpaiReturnReceipt` 增加售后仓/商品仓物理库存；已消耗的渠道分配不自动回滚为未消耗分配，是否重新分配由仓储/运营显式发起，避免“退款后配额凭空恢复”造成超卖。

### FR-C6 渠道可售同步与三方对账

- 渠道可售快照计算：`DEDICATED` 渠道可售 = 该渠道分配合计剩余 − 缓冲数量；`SHARED` 渠道可售 = 可售仓自由可分配库存 − 缓冲数量；下限为 0。
- 新增 `channel_stock_sync_state`：按 `(channelAccountId, variantId)` 记录 `lastPushedQty`、`lastPushedVersion`（单调整数，回退需新版本且审计）、`platformReportedQty`、`status`、`lastError`、时间戳；推送失败保留失败态并支持重试，不伪造成功。
- 三方对账脚本/接口按日期与渠道核对：平台订单/回调事件（WebhookInbox）、OFBiz 渠道分配流水（ALLOCATE/CONSUME/RELEASE）、OFBiz 销售扣减（CarpaiSalesDeduction）与库存余额；输出差异分类（平台有单未入账、分配扣减不一致、重复回调、推送滞后）和可重放修复建议。
- 并发与短缺回归：覆盖同仓并发分配/销售扣减不超卖、同 `requestId` 重放幂等、DEDICATED 分配不足登记短缺、SHARED 回归不破坏既有销售扣减冒烟。

## Acceptance Criteria

- **AC-C1**：渠道档案与 Listing 模型/迁移/Admin API 可运行，`channel_account.code`、`(channelAccountId, variantId)`、`(channelAccountId, externalSku)` 唯一约束生效。
- **AC-C2**：一键发布任务可创建、拆分、通过 Mock/SelfSite 适配器驱动状态机；失败任务可重试且不重复调用已成功任务；状态与错误可查询。
- **AC-C3**：Outbox 与 WebhookInbox 幂等可重放；未验签/重复事件不产生重复业务副作用；外部适配器不可用时任务保持失败态。
- **AC-C4**：OFBiz 渠道分配 API 具备创建/查询/释放/渠道库存查询，`requestId` 幂等、自由可分配校验、并发锁与错误码均通过真实数据库冒烟。
- **AC-C5**：`DEDICATED` 订单只消耗对应渠道分配并物理扣减同仓库存；分配不足登记短缺不超卖；`SHARED` 订单回归既有销售扣减 12/12 冒烟通过；重放不重复扣减。
- **AC-C6**：渠道可售计算与推送状态可观测；对账脚本能输出真实差异并标注无法验证的外部数据为 `blocked`。
- **AC-C7**：新增 jests/单测、`ofbiz-contract-check` 一致性校验、`secret_scan`、Medusa tsc/构建、OFBiz `compileGroovy`/`codenarcMain` 全通过。
- **AC-C8**：外部平台适配调研文档明确园区平台/自营站试点路径与抖音/淘宝/京东/Google 的资质、授权、限流、字段/订单差异及后续准入条件，不含虚构已接入结论。

## Technical Considerations & Risks

| 风险 | 缓解 |
|---|---|
| 把外部平台库存同步当成强一致，导致跨平台超卖 | 渠道分配桶 + 缓冲库存 + `DEDICATED` 模式 + 对账；不承诺跨平台实时强一致 |
| 渠道分配与销售扣减并发导致重复占用/负库存 | 单事务 + 固定顺序 advisory lock + 唯一幂等键 + `CarpaiSalesDeduction(orderId)` 锚点 + 并发冒烟 |
| 外部平台接口失败造成本地状态失真 | 状态机区分 `SUBMITTING/FAILED/REJECTED`，失败不置 `ONLINE`，Outbox 重试与 `DEAD` 告警 |
| 平台字段/类目/图片差异大，发布校验缺失 | `ChannelAdapter.validateListing` 预检 + 渠道模板/必填校验 + 任务错误留痕 |
| 渠道凭证泄露 | 只存 `credentialsRef`，真实密钥只从部署 env/Secret 读取；`secret_scan` 门禁 |
| 现有 M3/M4/库存链路回归 | 新增字段均可选、缺省 `SHARED` 保持旧行为；逐任务跑既有 `warehouse-pricing-smoke`、`sales-deduction-smoke`、M3/M4 回归 |
| 并发会话覆盖在途文件 | 每任务开始检查 `git status`，仅暂存本规格相关文件，不 `reset`/不覆盖他人在途改动 |

## Implementation Phases

1. **Task 1（本阶段）**：统一契约冻结 —— 本 spec、`contracts/mappings/multi-channel.md`、错误码 §2.4；不修改业务代码。
2. **Task 2–3（步骤 2：发布控制面）**：Medusa `channel-hub` 模块/迁移、渠道档案与 Listing Admin API、`ChannelAdapter` 抽象与 Mock/SelfSite 适配器、发布任务状态机、Outbox/WebhookInbox 与冒烟。
3. **Task 4–5（步骤 3：渠道库存分配桶）**：OFBiz 分配实体/服务/REST/OpenAPI/锁定与幂等、Medusa Admin 代理与渠道库存查询、订单 `DEDICATED/SHARED` 消耗与既有行为回归。
4. **Task 6–7（步骤 4 前收口）**：可售快照/推送状态、三方对账、文档回填、全量验证与精确提交。
5. **Task 8（步骤 4：外部平台适配调研）**：园区平台/自营站试点差距与抖音、淘宝/京东、Google Merchant 接入清单与准入条件。

## Implementation Status（2026-12-27）

- Task 1–8 已完成并本地提交（不 push）：渠道档案/Listing、一键发布与 Outbox/WebhookInbox（Task 2–3）、OFBiz 渠道分配桶与 DEDICATED 订单消耗（Task 4–5）、可售推送状态/只读三方对账/并发回归（Task 6）、文档回填与全量门禁（Task 7）、外部平台调研与准入清单（Task 8）。
- 实机验证：OFBiz 建表/`compileGroovy`、Medusa 迁移/build/单测/tsc（本任务文件）、`check_consistency.py`、`secret_scan.py`；冒烟 `channel-hub-smoke.cjs` 42 passed / 2 blocked、`channel-allocation-smoke.cjs` 31/31、`channel-dedicated-order-smoke.cjs` 15/15、`channel-admin-proxy-smoke.cjs` 19/19、`channel-reconcile-smoke.cjs` 21 passed / 1 blocked、`sales-deduction-smoke.cjs` 12/12、`warehouse-pricing-smoke.cjs` 22/22。
- 残余限制与 blocked 项：
  1. 园区平台真实接口（基址/令牌/Webhook 密钥/接口清单/沙箱）未提供，`park` 仅完成适配器与占位联调；管理端对账平台订单侧输出 `platform.status=blocked`，不伪造平台数据。
  2. 抖音/淘宝/京东/Google Merchant 未接入真实适配器、无账号/资质/凭据（全部 `blocked`），仅交付调研与准入清单（见 `docs/research/multi-channel-platforms.md`）。
  3. 本地演示库存位于 OFBiz 成品仓，`CARPAI_FAC_<P>_GW` 镜像仓无初始库存种子；渠道分配 `facilityId` 缺省按契约解析 GW，写型冒烟显式传 FG 仓验证，生产需按真实分仓模型初始化/调拨。
  4. A16 `stale=true` 回退路径已实现但本轮未做 OFBiz 停机演练；`channel-hub-smoke` 的 `selfSite.publish` 因历史 Listing 绑定跳过、`park.realAdapter` 为 blocked。
  5. 写型冒烟真实消耗本地演示库存（如 CTN/CBL 成品仓），基线恢复可重载 `seed,seed-initial,ext`；并行会话在途改动未纳入本规格提交。
