> 本计划对应 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/multi-channel-hub/spec.md) 与 [multi-channel.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/multi-channel.md)。
> 用户已确认推进顺序：**1 统一契约 → 2 发布控制面 → 3 渠道库存分配桶 → 4 外部平台适配调研**；首发试点渠道为**园区平台 + 自营站**。Task 0–8 已完成（本地提交，不 push；园区真实接口/外部平台缺凭据项标记 `blocked`）。

## Task 0: 规格审批与实施基线冻结

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: None
- **Description**:
  - 记录用户对总体协同架构、推进顺序与试点渠道的确认；冻结非目标（不真实接入抖音/淘宝/京东/Google、不伪造发布成功、不直接改库存）。
  - 记录当前基线提交、服务工作区/并发改动边界。
- **Acceptance Criteria Addressed**: AC-C7, AC-C8
- **Test Requirements**:
  - `rule` TR-0.1: 存在用户明确确认推进顺序与试点渠道的记录；未确认前不写业务代码。
  - `rule` TR-0.2: 基线提交与服务健康真实记录，不伪造。
- **Completion Evidence (2026-12-27)**:
  - 用户确认：从给出的下一步选项中选择“1-2-3-4逐项推进”，试点渠道选择“园区平台 + 自营站”；确认 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/multi-channel-hub/spec.md) 的分期顺序。
  - 基线：HEAD `26d50d5569b1325ab26d2d83d6a203f7bbce4d43`；实测 Medusa `http://127.0.0.1:9000/health` => 200、Storefront `http://127.0.0.1:8123/` => 200、OFBiz `http://127.0.0.1:8089/` => 404（端口监听）；工作区存在并行会话改动（`plugins/carpai-erp/ofbiz-component.xml`、`plugins/carpai-erp/data/CarpaiProductionDemoData.xml`、`plugins/carpai-erp/sql/medusa-analytics/`、`.trae/specs/live-commerce-channel/runbook.md`），本规格不覆盖。

## Task 1: 统一契约与错误码冻结（步骤 1）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 0
- **Description**:
  - 冻结 Medusa `channel-hub` 7 张表（渠道档案、Listing、发布批次/子任务、Outbox、WebhookInbox、库存推送状态）、OFBiz 2 张渠道分配账本实体与订单关联字段。
  - 冻结 Admin API A1–A16、OFBiz REST O1–O5、状态机、幂等键、advisory lock 固定顺序与分配/扣减事务不变量。
  - 冻结试点适配器（`self-site`、`park`、`mock`）接口与外部平台占位边界；登记 Channel Hub 错误码 §2.4。
  - 明确 OpenAPI 同步随 Task 4–5 实现落地（避免提前声明未实现端点破坏一致性门禁）。
- **Acceptance Criteria Addressed**: AC-C1, AC-C2, AC-C4, AC-C5, AC-C6
- **Test Requirements**:
  - `rule` TR-1.1: 每个模型/API/状态机/幂等规则均有文档引用；错误码无与既有语义冲突。
  - `rule` TR-1.2: 计划中的 OFBiz 端点需在实现任务同步 OpenAPI 并通过 `check_consistency.py`。
  - `rule` TR-1.3: 纯函数与冒烟用例清单在编码前映射到 Task 2–6。
- **Completion Evidence**:
  - 契约文档：[multi-channel.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/multi-channel.md)（§2 Medusa 7 表、§3 OFBiz 2 实体与自由可分配口径、§4 Admin A1–A16、§5 OFBiz REST O1–O5、§6 幂等/锁/事务不变量、§7 状态机、§8 错误码、§9 适配器契约、§10 对账口径、§11 纯函数/测试映射）。
  - 规格文档：[spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/multi-channel-hub/spec.md)（Goals/Non-Goals/Assumptions/FR-C1–C6/AC-C1–C8/Risks/Phases）。
  - 错误码：[error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) §2.4 新增 `40417/40418/40419/40420/40908/40909/42241/42242/42243/42244/42245/42903/50203`，复用 `40101/40901/42201/50001/50202`。
  - 门禁：`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` => CONSISTENCY OK；`python scripts/ci/secret_scan.py` => SECRET SCAN OK（本任务仅文档，不新增密钥/代码）。

## Task 2: Medusa `channel-hub` 模块、迁移与适配器抽象（步骤 2 上半）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 新增 `medusa/apps/backend/src/modules/channel-hub`：7 张表模型、service、仅新增 migration（不重写既有迁移）；注册到 `medusa-config.ts`。
  - 实现纯函数：`resolveSellableQty`、`planPublishTasks`、`validateListingSnapshot`、幂等键派生函数，配套 unit spec。
  - 实现 `ChannelAdapter` 类型与注册表（`self-site`、`mock`；`park` 预留 env 配置）；`self-site` 真实操作 Medusa 商品/Sales Channel/库存状态投影，`mock` 仅非生产使用。
  - 实现 Admin API A1–A7（渠道档案/Listing/校验）与渠道配置校验：`code` 唯一、platformType/adapterKey 合法、覆盖字段禁止改基础价/成本/库存。
  - 种子脚本（幂等）：`STOREFRONT`（自营站，SHARED）与 `PARK`（园区平台试点，可配 DEDICATED）渠道档案，不写入任何真实密钥。
- **Acceptance Criteria Addressed**: AC-C1, AC-C2, AC-C7
- **Test Requirements**:
  - `rule` TR-2.1: 迁移仅 CREATE 新表/索引，`down` 仅删除本模块表；既有订单/库存/增长表不受影响。
  - `rule` TR-2.2: 重复 `POST` 渠道/Listing 返回 40908；覆盖基础价/成本/库存/非法 URL/缺必填返回 42242；未认证 401/403。
  - `rule` TR-2.3: 纯函数 unit spec 覆盖 §11 全部边界；`tsc --noEmit` 通过。
- **Completion Evidence (2026-12-27)**:
  - 新增模块：`medusa/apps/backend/src/modules/channel-hub/`（`index.ts`、`service.ts`、`models/`×7、`migrations/Migration20261227120000.ts` 仅 CREATE 7 表/索引，`down()` 仅 DROP 本模块表）；`medusa-config.ts` 仅新增 `{ resolve: "./src/modules/channel-hub" }`（模块名 `channel_hub`）。
  - 纯函数/适配器/种子：`src/lib/channel-hub/{types,rules,validation,adapters,http,seed-accounts}.ts`（`resolveSellableQty`/`planPublishTasks`/`validateListingSnapshot`/`deriveTaskIdempotencyKey`/`deriveConsumeKey`/`deriveReleaseKey`、`self-site`/`mock` 适配器、`park` 未配置占位返回失败不伪造成功、禁止 config 明文密钥、禁止覆盖基础价/成本/库存）；`src/scripts/seed-channel-accounts.ts`（`STOREFRONT` SHARED / `PARK` DEDICATED，幂等）。
  - Admin API A1–A7：`src/api/admin/channels/route.ts`、`[id]/route.ts`、`[id]/listings/route.ts`、`[id]/listings/[listingId]/route.ts`、`[id]/listings/[listingId]/validate/route.ts`（错误码 40417/40418/40908/42201/42241/42242，预检返回 `errors`）。
  - 验证：`tsc -p . --noEmit` 退出码 0；`TEST_TYPE=unit jest src/lib/__tests__/channel-hub.unit.spec.ts` => 1 suite passed / **57 tests passed**（覆盖可售计算、任务拆分、幂等键、URL 白名单、覆盖字段拦截、config secret 拦截、适配器与种子）。
  - 说明：`channel_stock_sync_state` 因 Medusa `model.bigNumber()` 额外包含 `raw_last_pushed_qty`/`raw_platform_reported_qty` 两列，已回填到 mapping §2.7；`PARK` 真实预检/发布与 A8–A16 留待 Task 3/5。

## Task 3: 一键发布编排、Outbox/WebhookInbox 与试点冒烟（步骤 2 下半）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2
- **Description**:
  - 实现 Admin API A8–A12：发布批次创建/查询/重试、显式处理器 A11、回调入口 A12（验签→WebhookInbox 幂等）。
  - 实现发布状态机与任务执行：预检失败→`REJECTED`；适配器失败→`FAILED` 保留 `lastError` 不置 `ONLINE`；旧版本任务 `SKIPPED`；成功回写 `externalProductId/status/publishedAt/lastPublishedVersion`。
  - 实现 Outbox 生成与消费（商品变更/发布请求），`autoPublishUpdates=false` 默认不自动推外部；死信 `DEAD` 可查询。
  - 编写 `plugins/carpai-erp-bridge/smoke/channel-hub-smoke.cjs`：覆盖渠道创建、Listing 校验失败/成功、一键发布（自营站+园区模拟成功/拒绝/失败重试）、幂等重放、Webhook 重复/篡改签名、Outbox 处理；园区真实接口不可用时标记 `blocked` 不伪造。
- **Acceptance Criteria Addressed**: AC-C2, AC-C3, AC-C7
- **Test Requirements**:
  - `rule` TR-3.1: 同 `idempotency_key` 重放返回同 job，不重复调用适配器；重试不重跑 `SUCCEEDED` 任务。
  - `rule` TR-3.2: 未验签/重复 Webhook 不产生副作用；外部失败不标记 `ONLINE`；所有错误码已登记。
  - `rule` TR-3.3: `channel-hub-smoke.cjs` 实机运行并记录通过/`blocked` 证据。
- **Completion Evidence (2026-12-27)**:
  - 迁移与重启：`medusa db:migrate` 执行 `Migration20261227120000`（channel_hub 7 表建立，DB 实查 7 张 `channel_*` 表存在）；`medusa build` 后重启 :9000，`/health` 200。
  - 新增纯规则/处理器：`src/lib/channel-hub/publish.ts`（A8 校验、Job 汇总状态机、请求指纹、Outbox/幂等键）、`src/lib/channel-hub/publish-engine.ts`（Outbox 消费、Job/Task 状态机执行、失败不置 ONLINE、旧版本 SKIPPED、重试仅失败任务、autoPublishUpdates=false 不自动推外部）；`park` 适配器实现真实 env HTTP 调用（未配置/不可达失败 50203，不伪造成功）。
  - Admin API：`POST/GET`（A8/A9）`/admin/channels/publish/jobs`、`/admin/channels/publish/jobs/[id]`、`[id]/retry`（A10）、`POST /admin/channels/outbox/process`（A11）、`GET /admin/channels/outbox`（含 DEAD 死信查询）、`GET /admin/channels/webhooks`（WebhookInbox 查询）、`POST /hooks/channels/[channelCode]`（A12 验签→40101/验签失败仅 IGNORED 审计→重复 eventId 200 ignored=true）；A6 Listing 变更写入 `listing.updated` Outbox。
  - 验证：`tsc -p . --noEmit` 0；unit `channel-hub.unit.spec.ts` + `channel-hub-publish.unit.spec.ts` => 2 suites / **71 tests passed**；`channel-hub-smoke.cjs` 实机 => **44 passed / 0 failed / 1 blocked**（blocked：园区真实接口未配置 `CHANNEL_PARK_API_BASE`，mock 仅模拟结果，不冒充真实对接）；`secret_scan.py` SECRET SCAN OK；`check_consistency.py` 合规。
  - 说明：本地后端 `.env`（未跟踪）临时配置 `CHANNEL_MOCK_ALLOW_PRODUCTION=true` 供 mock 模拟园区成功/拒绝/失败用例；Webhook HMAC 复用 `OFBIZ_WEBHOOK_SECRET`/`CHANNEL_PARK_WEBHOOK_SECRET`。

## Task 4: OFBiz 渠道库存分配桶实体/服务/契约（步骤 3 上半）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 新增 `CarpaiChannelAllocation` / `CarpaiChannelAllocationEntry` 实体与索引（`entitymodel.xml`）；本地执行 `--load-data readers=seed,seed-initial,ext` 建表并重启 OFBiz。
  - 实现 OFBiz 服务：分配创建/列表/释放/渠道库存查询，REST O1–O4；复用 `acquireAdvisoryLock`，按 §6.2 锁顺序；自由可分配校验；幂等重放/冲突语义；错误 40420/40901/40909/42241/42243/42244/42245。
  - 同步 REST `carpai.rest.xml`、`servicedef/*.xml`、OpenAPI `sof-erp-commerce.yaml`（ChannelAllocation schemas + 4 paths）、`check_consistency.py` 通过。
  - 编写 `channel-allocation-smoke.cjs`：正常创建/重放 200 `idempotentReplay=true`、同键不同体 40901、可分配不足 42244、释放/重放/超额 42245、`GET /channels/{code}/inventory/{productId}` 口径一致、并发相同请求不超分配。
- **Acceptance Criteria Addressed**: AC-C4, AC-C7
- **Test Requirements**:
  - `rule` TR-4.1: 分配创建不改变物理 `onHand`；`freeToAllocate = facilityAtp - allocatedRemainingAllChannels` 校验严格；负数/超分配拒绝。
  - `rule` TR-4.2: 每笔写操作都有对应 `CarpaiChannelAllocationEntry`；头表余量 = 流水派生余量（对账可重放）。
  - `rule` TR-4.3: 并发相同/不同 `requestId` 与释放并发实测无重复占用/超释放；`check_consistency.py`、`compileGroovy`、`codenarcMain` 通过。
- **Completion Evidence (2026-12-27)**:
  - 实体：`plugins/carpai-erp/entitydef/entitymodel.xml` 新增 `CarpaiChannelAllocation`（`requestId` 唯一 `CARPAI_CA_REQ_UQ`）与 `CarpaiChannelAllocationEntry`（`idempotencyKey` 唯一 `CARPAI_CAE_IDEM_UQ`，ALLOC/CHANNEL_PRODUCT/ORDER 索引）；执行 `gradlew.bat --no-daemon "ofbiz --load-data readers=seed,seed-initial,ext" ...` 建表并重启 OFBiz，DB 实查两表与索引生效。
  - 服务/REST：`CarpaiBridgeServices.groovy` 新增 `carpaiCreateChannelAllocation`（O1）/`carpaiListChannelAllocations`（O2）/`carpaiReleaseChannelAllocation`（O3）/`carpaiGetChannelInventory`（O4），`servicedef/services.xml` 注册（`quantity`/`buffer` 为 `java.math.BigDecimal`），`api/carpai.rest.xml` 新增 4 个资源；`contracts/openapi/sof-erp-commerce.yaml` 同步 4 个 path 与 schema；`check_consistency.py` 通过。
  - 约束实现：创建按 `facilityAtp - allocatedRemainingAllChannels` 严格校验自由可分配；锁顺序固定为 `carpai-channel-req:<requestId>` → `carpai-deduct-stock:<product>:<facility>` → `carpai-channel-alloc:<product>:<facility>`；每笔写操作写 `ALLOCATE/RELEASE` 流水；`facilityId` 缺省按 `resolveSalesDeductionFacility` 取商品仓镜像仓（本地 GW 无库存种子，冒烟显式传 FG 仓验证）。
  - 验证：`compileGroovy` 通过；`channel-allocation-smoke.cjs` 实机 **31 passed / 0 failed**（含非法参数 42243/42201/42202、创建/重放 200、同键异体 40901、可分配不足 42244、部分/全部释放与重放、超额 42245、关闭 40909、陌生/跨渠道 40420、O4 快照口径与缓冲、并发同键单分配、并发不同键不超分配）；DB 实查头表 `consumed/released/remaining` 与流水一致。

## Task 5: 订单按渠道消耗分配 + Medusa 管理端代理（步骤 3 下半）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 4
- **Description**:
  - 扩展 `POST /carpai/orders` 可选 `channelCode/inventoryMode`：写订单属性；`DEDICATED` 仅消耗匹配渠道分配批次（FEFO）并只从有分配仓物理扣减，不足登记 shortage 不补扣无分配库存；`SHARED` 保持现有行为；响应追加 `channelAllocation` 摘要。
  - 消耗与 `CarpaiSalesDeduction` 同事务：先扣减头/明细，再逐批 `consumedQuantity` + `CONSUME` 流水（幂等键 `orderId:itemSeq:allocationId`）；订单重放不重复消耗。
  - Medusa `ofbiz-adapter` 新增分配/释放/渠道库存方法；Admin API A13–A16 代理 + 审计；订单同步链路透传渠道 `channelCode/inventoryMode`。
  - 扩展/补充冒烟：DEDICATED 有分配下单扣减并消耗分配、分配不足只扣可用并短缺（不产生负库存、不跨仓回退）、订单重放不重复、取消/退货不自动恢复分配；`sales-deduction-smoke.cjs` 12/12 回归通过。
- **Acceptance Criteria Addressed**: AC-C5, AC-C7
- **Test Requirements**:
  - `rule` TR-5.1: DEDICATED 订单绝不从无分配库存扣减；`shortQuantity` 与分配消耗一致；`inventoryDeduction.channelAllocation` 字段与分配流水一致。
  - `rule` TR-5.2: 失败回滚整体撤销物理扣减与分配消耗；重放幂等由 `CarpaiSalesDeduction(orderId)` + 流水唯一键双重保证。
  - `rule` TR-5.3: 既有无 `channelCode` 调用方行为不变；`sales-deduction-smoke.cjs`、`warehouse-pricing-smoke.cjs` 回归通过。
- **Completion Evidence (2026-12-27)**:
  - OFBiz 订单扩展：`CarpaiBridgeServices.groovy` 的 `carpaiCreateOrder` 支持可选 `channelCode`/`inventoryMode`（写 `CARPAI_CHANNEL_CODE`/`CARPAI_INVENTORY_MODE` 属性，缺省不传保持旧哈希）；`deductSalesInventoryForOrder` 新增 DEDICATED 分支按匹配渠道 ACTIVE 分配 FEFO 只从分配仓扣减、不回退 FG/无分配库存、短缺登记，写 `CONSUME` 流水（幂等键 `orderId:itemSeq:allocationId`）并同步更新分配头 `consumedQuantity/statusId`；`buildSalesDeductionDocument` 附 `channelAllocation` 摘要。
  - Medusa 链路：`ofbiz-adapter` 新增渠道分配/释放/渠道库存类型与客户端方法；`src/lib/channel-hub/ofbiz-proxy.ts` 与 A13–A16 路由（`/admin/channels/[id]/inventory/allocations`、`.../[allocationId]/release`、`.../[productId]`）实现代理、缺 `ofbizChannelCode` 返回 42241、幂等头/体冲突 42202 与 `recordErpAdminAudit` 审计；`src/lib/erp-order-sync.ts` 从订单 metadata 透传 `channelCode/inventoryMode`。
  - 验证：Medusa 重新 `build --no-lint` 并重启 :9000；`channel-dedicated-order-smoke.cjs` 实机 **15 passed / 0 failed**（参数校验、无分配短缺不回退、FEFO 多批消耗、部分短缺、订单重放、同单异模式 40901、并发 DEDICATED 总消耗不超分配、SHARED 兼容）；`channel-admin-proxy-smoke.cjs` 实机 **19 passed / 0 failed**（未认证拒绝、未映射 42241、A13 创建/重放/42202、A14 列表、A16 fresh 快照与 DEDICATED+buffer 可售、A15 42245/部分释放/重放/全部释放 CLOSED/40909/40420、三类审计可查）；回归 `sales-deduction-smoke.cjs` **12 passed / 0 failed**、`warehouse-pricing-smoke.cjs`（显式 FG/AS 仓与退货收货设施）**22 passed / 0 failed**；DB 实查 DEDICATED CONSUME 流水与分配头一致。

## Task 6: 渠道可售同步状态、三方对账与并发回归（步骤 4 前收口）

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 3, Task 5
- **Description**:
  - 实现 `channel_stock_sync_state` 推送计算/处理器：按 `resolveSellableQty` 计算分仓/渠道可售，带缓冲与单调版本；失败保持 `FAILED` 可重试。
  - 实现对账脚本/API（只读）：平台侧 WebhookInbox/订单（不可用标 `blocked`） vs 分配流水/头表 vs 销售扣减 vs 库存快照，输出差异分类与修复建议。
  - 编写 `channel-reconcile-smoke.cjs` 与并发/短缺回归：并发 DEDICATED 订单 + 分配释放、重复 Webhook、分配不足、SHARED 回归。
  - 实机证据记录：通过项与因外部平台/园区接口不可用的 `blocked` 项分开列示，不伪造。
- **Acceptance Criteria Addressed**: AC-C6, AC-C7
- **Test Requirements**:
  - `rule` TR-6.1: 对账平衡数据集差异为 0；人为构造差异可被分类识别；脚本不自动改账。
  - `rule` TR-6.2: 推送失败不伪造 `SYNCED`；版本单调且回退有审计；外部数据不可用时明确 `blocked`。
  - `rule` TR-6.3: 并发与重放冒烟全部通过，既有库存/销售/售后冒烟无回归。
- **Completion Evidence (2026-12-27)**:
  - 推送状态机：`src/lib/channel-hub/stock-sync.ts` 实现 `computeChannelSellable`（DEDICATED 聚合分配余量、SHARED 聚合自由可分配，按 buffer 计算并透传 `resolveSellableQty` 负数异常）、`nextPushVersion`（仅成功递增）、`isQuantityRollback`、`toStockSyncStateView`；`channel-hub/service.ts` 新增 `findChannelStockSyncState`/`upsertChannelStockSyncState`。
  - Admin API：新增 `POST/GET /admin/channels/[id]/stock-sync`（按 OFBiz O4 快照计算可售并调用适配器 `pushStock`；成功写 SYNCED + 单调版本；失败返回 502/50203 且保留 FAILED/last_error、版本不变；数量回退写 `stock.qty.rollback` 审计并记录 `channel.stock_sync.push`）；A16 `GET /admin/channels/[id]/inventory/[productId]` 保存 `platform_reported_qty/last_reported_at` 快照并实现 OFBiz 不可达回退最近快照 `stale=true`（无快照时返回错误，不伪造）；`/hooks/channels/[channelCode]` 对重复 eventId 递增 `attempts` 供对账观测。
  - 只读对账：OFBiz 新增 `carpaiReconcileChannel`（O6 `GET /carpai/channels/{channelCode}/reconcile`，只读聚合分配头/流水、DEDICATED 销售扣减与相关库存余额；同步 `servicedef/services.xml`、`carpai.rest.xml`、OpenAPI、ofbiz-adapter 与 `ofbiz-proxy`）；Medusa 新增纯函数 `src/lib/channel-hub/reconcile.ts` 的 `reconcileSummary`（6 类差异与 blocked 输出）与 `GET /admin/channels/[id]/reconcile`（平台订单侧未接入标记 `platform.status=blocked`，不伪造平台数据；写 `channel.reconcile.read` 审计）。
  - 单测：`src/lib/__tests__/channel-reconcile.unit.spec.ts` 新增对账 9 项 + 库存同步 5 项；与 Task 3 单测合计 **3 suites / 84 tests passed**（覆盖 6 类差异分类与平台订单不可用 blocked）。
  - 实机验证：OFBiz `compileGroovy` 通过并重启（O6 实查返回 200 空快照结构正确）；Medusa 重新 build 并重启 :9000；`channel-reconcile-smoke.cjs` 实机 **21 passed / 0 failed / 1 blocked**（平衡数据集差异 0；DEDICATED+buffer 推送 9/v1、回退 6/v2 且审计可查；A16 fresh 快照落库；推送失败保持 FAILED/v0 且恢复后重试 v1；重复 Webhook attempts=2 且对账分类 `DUPLICATE_WEBHOOK`；失败态分类 `STOCK_PUSH_LAG`；并发两单各 2 件 + 释放 1 件不超分配、余量与流水/扣减一致；平台订单 `platform.status=blocked`）。
  - 回归：`channel-hub-smoke.cjs` **42 passed / 0 failed / 2 blocked**、`channel-allocation-smoke.cjs` **31 passed / 0 failed**、`channel-dedicated-order-smoke.cjs` **15 passed / 0 failed**、`channel-admin-proxy-smoke.cjs` **19 passed / 0 failed**、`sales-deduction-smoke.cjs` **12 passed / 0 failed**、`warehouse-pricing-smoke.cjs` **22 passed / 0 failed**；`check_consistency.py` 与 `secret_scan.py` 通过。说明：A16 的 `stale=true` 回退路径已实现但本轮未做停机演练（仅验证 fresh 快照与选路代码）；外部平台订单 API 未接入项按 `blocked` 列示。

## Task 7: 文档回填、全量门禁与精确提交

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2, Task 3, Task 4, Task 5, Task 6
- **Description**:
  - 回填 [core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md) 库存/订单章节（渠道分配桶、DEDICATED/SHARED）、[production-env-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/docs/deployment/production-env-checklist.md) 渠道适配 env 占位与运行步骤、`spec.md` 状态与残余限制。
  - 运行全量门禁：Medusa tsc/unit/build/lint、Storefront tsc（如涉及）、OFBiz compileGroovy/codenarcMain、`check_consistency.py`、`secret_scan.py`、新旧冒烟脚本。
  - 精确暂存本规格相关文件并本地提交（不 push），排除并行会话在途文件。
- **Acceptance Criteria Addressed**: AC-C7
- **Test Requirements**:
  - `rule` TR-7.1: 所有命令真实输出记录，失败项修复后复验；不可运行项标记 `blocked`。
  - `rule` TR-7.2: `git status` 无本任务遗留未暂存文件；提交不包含并发会话文件与真实密钥。
- **Completion Evidence (2026-12-27)**:
  - 文档回填：`contracts/mappings/core-objects.md` 补充渠道分配桶/流水、自由可分配约束、DEDICATED/SHARED 销售出库分支、锁序与订单属性透传；`docs/deployment/production-env-checklist.md` 新增 Channel Hub 配置表（园区 env 占位、Webhook 密钥、禁止生产开启 mock 开关）、上线步骤、验收命令与 blocked 限制；`spec.md` 新增 Implementation Status 与 5 项残余限制；`contracts/mappings/multi-channel.md` 补充 Task 4–6 实现说明。
  - 全量门禁真实输出：Medusa `tsc -p . --noEmit` **0 errors**；全量单测 **14 suites / 219 tests passed**；`medusa lint` **0 errors（30 warnings）**；Medusa `build --no-lint` 成功并重启 :9000；Storefront `tsc -p . --noEmit` **0 errors**；OFBiz `compileGroovy` 成功、`codenarcMain` **BUILD SUCCESSFUL**（`CarpaiBridgeServices.groovy` 为 build.gradle 既有豁免文件，未改动豁免清单）；`check_consistency.py` 与 `secret_scan.py` 通过。
  - 冒烟回归：`channel-hub-smoke.cjs` 42 passed / 0 failed / 2 blocked、`channel-allocation-smoke.cjs` 31 passed、`channel-dedicated-order-smoke.cjs` 15 passed、`channel-admin-proxy-smoke.cjs` 19 passed、`channel-reconcile-smoke.cjs` 21 passed / 1 blocked、`sales-deduction-smoke.cjs` 12 passed、`warehouse-pricing-smoke.cjs` 22 passed、`unified-auth-sso-smoke.cjs` 16 passed。
  - 精确提交：Task 4–5、Task 6、Task 8 及本 Task 7 文档变更仅按文件清单本地提交（不 push），未包含并行会话在途的 growth/seller/storefront 等文件与任何真实密钥。
  - 备注：本地执行期间 D 盘空间耗尽导致一次冒烟失败，已将生成的 `docs/research/poc/tts-local/.venv-cv2` 移至 `C:\sofbiz-temp-backup\tts-local-venv-cv2` 释放空间后全部复跑通过（未删除文件）；外部平台/园区真实接口缺凭据的 `blocked` 项保持列示。

## Task 8: 外部平台适配调研与准入清单（步骤 4）

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 1
- **Description**:
  - 输出 `docs/research/multi-channel-platforms.md`（或并入 spec 附录）：对比园区平台、自营站、抖音商城、淘宝、京东、Google Merchant 的开放接口/授权模式、商品发布与类目审核、库存同步方式、订单/售后回调、限流、费用、资质与准入周期。
  - 明确哪些能力可复用现有 `ChannelAdapter` 接口、哪些需要平台专属扩展；列出每个平台接入所需的 env/凭据/资质与验证计划；列出当前仓库能力差距与建议下一期范围。
  - 不依赖未验证的平台凭据生成“已接入”结论；调研引用官方文档链接并标注核查日期。
- **Acceptance Criteria Addressed**: AC-C8
- **Test Requirements**:
  - `rule` TR-8.1: 每个外部平台至少有授权/发布/库存/订单/售后/限制六项结论并标注来源与日期。
  - `rule` TR-8.2: 明确首发园区平台 + 自营站仍需补齐的对接资料/凭据；未获取项标记 `blocked`。
- **Completion Evidence (2026-12-27)**:
  - 新增 `docs/research/multi-channel-platforms.md`，核查日期 2026-12-27，覆盖园区平台、自营站、抖音商城（抖店）、淘宝/天猫、京东（JD）、Google Merchant 六平台；每平台均给出授权/发布/库存/订单/售后/限制（含费用与准入）六项结论并附官方来源链接。
  - 首发试点：园区平台列出接口基址/Token/Webhook 密钥/接口清单/沙箱等 `blocked` 清单与验证计划；自营站列出生产 SSO/会话密钥/域名/库存投影等 `blocked` 配置清单。
  - 差距与下期：记录当前无真实外部适配器、无统一 OAuth/Token 管理、无平台订单/售后拉取、无限流配额治理等差距，并给出 P0–P2 下期范围建议；明确本轮未调用真实外部平台接口，外部平台与园区真实接口全部标记 `blocked`，不伪造“已接入”。
