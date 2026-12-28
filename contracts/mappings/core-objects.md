# 6 个核心对象：写路径与权威归属

原则：**每个字段只有一个写入方**，另一方只读或保存投影；所有跨系统写入必须走契约接口。
同一概念只允许一个字段名（`productId`、`facilityId`、`channelOrderId` 等），禁止 `sku`、`goods_id` 之类别名。

## 1. 总表

| 对象 | 权威写入方 | 读取/投影方 | 同步方向 | 幂等键 | 冲突策略 |
|---|---|---|---|---|---|
| 商品 Product | OFBiz | Medusa | OFBiz → Medusa | `productId` + `version` | OFBiz 覆盖；Medusa 只改渠道展示字段 |
| 价格 Price | OFBiz | Medusa | OFBiz → Medusa | `productId` + `currencyUomId` + `fromDate` | OFBiz 覆盖；渠道促销在 Medusa 本地叠加 |
| 库存 Inventory | OFBiz | Medusa | OFBiz → Medusa（成品仓→商品仓调拨 `POST /carpai/inventory/transfer`、销售出库硬扣减随建单 `POST /carpai/orders` 自动执行、退货回补 `POST /carpai/after-sales/{channelAfterSaleId}/receive` 均已实现） | `productId` + `facilityId` + `asOf`；调拨用 `requestId`；扣减以 `CarpaiSalesDeduction(orderId)` 单次幂等 | 以 OFBiz ATP 为准，Medusa 仅保存快照；调拨按 `requestId` 幂等重放；销售扣减不足按可用量扣减并登记 shortage（不产生负库存） |
| 订单 Order | Medusa（受理）→ OFBiz（执行） | 双方 | Medusa → OFBiz（创建）；OFBiz → Medusa（状态） | `channelOrderId` | 以 OFBiz 订单状态为准，Medusa 只读 |
| 客户 Customer | OFBiz（Party 主数据） | Medusa | Medusa → OFBiz（注册/改资料）；OFBiz → Medusa（partyId/信用） | 邮箱 + `partyId` | 以 OFBiz Party 为准 |
| 结算 Settlement | Medusa（结算单/分账）→ OFBiz（记账） | 双方 | Medusa → OFBiz（结算单/发票）；OFBiz → Medusa（回执） | `settlementId` | 结算单金额以 Medusa 为准；记账/应收以 OFBiz 为准 |

## 2. 各对象写路径

### 2.1 商品 Product

```
运营/PLM → OFBiz (Product / ProductFeature / ProductAttribute)
        → 契约 GET /carpai/products/{productId}
        → Medusa 投影（product + variant，metadata.ofbiz_product_id）
```

- 写入字段：`productId`、`productName`、`productTypeId`、`quantityUomId`、特征、属性、类目。
- Medusa 只允许修改：渠道标题/描述/图片/SEO、上下架状态。
- 禁止：在 Medusa 新建独立 SKU 后反向写 OFBiz（如需新建，走 OFBiz 管理界面或后续商品写入接口）。

### 2.2 价格 Price

```
OFBiz (ProductPrice / CarpaiPriceLock) → GET /carpai/prices/{productId}
                                      → Medusa price list（基础价）
                                      → 渠道促销/优惠券在 Medusa 本地计算
进货价成本模型：GET/POST /carpai/costs/{productId}
              = 产品价（含制造毛利）+ 物流成本 + 资金成本 + 人工成本 + 其他成本
低价守卫：POST /carpai/prices/guard（成交价 <= 进货价 → 42236 阻断）
例外审批：POST /carpai/prices/exceptions（促销/清仓）→ POST /carpai/prices/exceptions/{id}/approve（人工确认）
```

- OFBiz 负责：基础价、阶梯价、锁价单（`CarpaiPriceLock`）、币种、进货成本构成（`CarpaiProductCost`）、低价守卫与例外审批（`CarpaiPriceException` / `CarpaiPriceAudit`）。
- Medusa 负责：渠道促销、优惠券、会员价叠加；不得回写基础价。
- 报价单（Quote）阶段的价格以 OFBiz 为准，Medusa 下单时只用快照。
- 成交价必须高于进货价；低于/等于进货价时阻断，仅 `APPROVED` 且在有效期内的例外审批单（`floorPrice <= 成交价`）可放行，审批需 `CARPAI_PRC_APPROVER` 组账号并写审计留痕。

### 2.3 库存 Inventory

```
OFBiz (InventoryItem / 批次 / 库位) → GET /carpai/inventory/{productId}
                                   → Medusa stock location（可售快照）
成品仓 → 商品仓划拨：POST /carpai/inventory/transfer（requestId 幂等，成品仓 -N / 商品仓 -GW 镜像仓 +N）
                     → Medusa Admin POST /admin/erp/inventory/allocate（按商品仓 onHand 绝对对齐商品仓库存水平）
Medusa 下单 → 预占（reservation，渠道软占用，不回写库存数）
订单推送 OFBiz → OFBiz 执行销售出库硬扣减（唯一硬扣减点，`carpaiCreateOrder` 同事务内完成）：
         POST /carpai/orders 建单 → 按订单商品行优先扣减商品仓镜像仓（CTN/CBL/SEN/STL→`CARPAI_FAC_<P>_GW`，其余→`CARPAI_FAC_GOODS`），
         商品仓不足时从对应成品仓 `CARPAI_FAC_<P>_FG` 补扣（fallbackFacilityId / fallbackDeductedQuantity）
         → CarpaiSalesDeduction / CarpaiSalesDeductionItem（唯一锚点 orderId，FEFO 批次扣减，写 InventoryItemDetail）
         → 响应新增 inventoryDeduction；仍不足时按可用量扣减并登记 shortQuantity + 订单 CARPAI_INVENTORY_SHORTAGE=Y
         历史订单补扣/重放 POST /carpai/orders/{orderId}/inventory-deduct；查询 GET /carpai/orders/{orderId}/inventory-deduction
退货回补：POST /carpai/after-sales/{channelAfterSaleId}/receive（requestId 幂等，商品仓 -N / 售后仓 +N）
         → Medusa Admin POST /admin/erp/after-sales/{id}/receive（编排渠道收货，回写实收数量）
```

- 现状：调拨流水 `CarpaiInventoryTransfer` 已实现，写入 `InventoryItemDetail`（ECA 维护 `InventoryItem` 总量）；商品仓可售 ATP 统计仅计成品仓与商品仓镜像仓（排除原料/半成品/售后仓）。
- 退货回补已实现（F2）：`CarpaiReturnReceipt` / `CarpaiReturnReceiptItem` 为幂等锚点与收货明细，累计回写 `ReturnItem.receivedQuantity`，收齐后 `ReturnHeader.needsInventoryReceive=N`，并追加 `ReturnStatus`；源仓（商品仓镜像仓）ATP 不足返回 `42231`，超收返回 `42233`。
- OFBiz 是唯一硬扣减方（`issueProductionRunTask`、`receiveInventoryProduct`、发运、**渠道订单销售出库硬扣减**）：`carpaiCreateOrder` 建单同一事务内调用 `deductSalesInventoryForOrder`，优先扣减商品仓镜像仓可用 ATP（FEFO），不足时从对应成品仓补扣，并落 `CarpaiSalesDeduction`/`CarpaiSalesDeductionItem`（`fallbackFacilityId`/`fallbackDeductedQuantity` 记录补扣来源）；同一 `orderId` 永不重复扣减（重放/补扣返回 `idempotentReplay=true`）；仍不足时不产生负库存，登记在扣减明细 `shortQuantity` 与订单属性 `CARPAI_INVENTORY_SHORTAGE=Y`，由补货调拨/`POST /admin/erp/inventory/allocate` 绝对对齐补偿对账。
- Medusa 的 `reserved_quantity` 只代表渠道软占用；对账口径：`Medusa 可售 = OFBiz ATP − 渠道未履约占用`。
- **多渠道协同（Channel Hub，Task 4–6）**：
  - OFBiz 新增渠道分配桶 `CarpaiChannelAllocation`（头表：`requestId` 唯一、`channelCode/productId/facilityId/quantity/consumedQuantity/releasedQuantity/statusId`）与 Append-Only 流水 `CarpaiChannelAllocationEntry`（`ALLOCATE/CONSUME/RELEASE`，`idempotencyKey` 唯一）；分配只是对可售 ATP 的逻辑预留，**不改变物理 `onHand`**。
  - 约束：`自由可分配 = 该仓物理 ATP − 所有渠道未消耗分配余量`；分配创建/释放/库存查询走 O1–O4（`POST/GET /carpai/channels/{channelCode}/allocations`、`POST .../allocations/{allocationId}/release`、`GET .../inventory/{productId}`），只读对账走 O6 `GET /carpai/channels/{channelCode}/reconcile`。
  - 销售出库扣减按订单 `CARPAI_INVENTORY_MODE` 分支：`SHARED`（缺省，保持既有 GW→FG 补扣行为，不读写分配桶）；`DEDICATED`（只按匹配 `CARPAI_CHANNEL_CODE` 的 ACTIVE 分配批次 FEFO 从分配仓物理扣减，**不回退 FG/无分配库存**，不足登记 `shortQuantity` 并在响应 `inventoryDeduction.channelAllocation` 返回渠道消耗摘要，写 `CONSUME` 流水与分配头 `consumedQuantity`）。
  - 锁顺序固定：`carpai-channel-req:<requestId>` → `carpai-deduct-stock:<product>:<facility>` → `carpai-channel-alloc:<product>:<facility>`；同一 `orderId` 永不重复扣减（`CarpaiSalesDeduction(orderId)` + 流水唯一键双锚点）。
  - Medusa 仅通过 Admin 代理 A13–A16 调用 OFBiz，并在 `channel_stock_sync_state` 记录可售推送/快照；对账差异仅输出建议，不自动改账，修复必须走幂等 API。
- **D2 主体-店铺-仓库角色映射**：OFBiz `CarpaiFacilityMapping` 是权威映射，支持 `partyId/storeId/storeCode/productId/productPrefix/categoryId + facilityRole(RAW/WIP/FG/GW/AS/BATCH/IN_TRANSIT/OVERSEAS) + facilityId/priority/statusId`；解析顺序为精确商品（1000）→ 商品前缀（500）→ 品类（100）→ 店铺（`storeId` 或 `storeCode` 任一命中，50）→ Party（20）→ `priority`。REST：`GET/POST /carpai/facility-mappings`、`POST /carpai/facility-mappings/resolve`、`POST /carpai/facility-mappings/{mappingId}/status`；Medusa `store_profile.facility_mappings` 仅保存投影，Admin 代理在 `/admin/erp/facility-mappings*`。
- **D3 采购成本自动回填与成本保密**：`receiveInventoryProduct` 提交后 ECA 调 `carpaiRecordPurchaseReceiptCost`，以 `ShipmentReceipt.receiptId` 为幂等锚点写 `CarpaiPurchaseCostBackfill` 与 `CarpaiCostSnapshot`；可售仓按移动加权平均更新 `CarpaiProductCost.basePrice`，工厂 RAW/WIP 只归集快照、不覆盖成品成本。补偿入口为 `POST /carpai/purchase-cost-backfills/{backfillId}/retry` 与 `POST /carpai/purchase-receipts/{receiptId}/cost-backfill`，敏感快照查询为 `GET /carpai/cost-snapshots`（`FULLADMIN/CARPAI_PRC_APPROVER`）。Medusa 仅把成本投影写入 admin-only `erp_cost_snapshot` 模块与 `/admin/erp/cost-snapshots`，禁止写入公开商品 metadata 或 Store API。
- **价格用途与全变体同步**：`carpaiGetPrice` 优先读取 `ProductPricePurposeId=CARPAI_SALES` 的销售价；缺失且显式允许时才回退 `PURCHASE`，响应返回 `pricePurpose/priceFallback`。Medusa `ofbiz-catalog-sync` 遍历全部已映射变体（SKU/metadata 映射 OFBiz `productId`），分别同步价格、ATP 与成本投影，旧商品级映射仅作兼容。
- **D4 直播 ATP 软配额**：`CarpaiLiveStockPolicy` 支持 `INDEPENDENT`（沿用 `stockQuota-stockSold`）与 `FACILITY_ATP`（指定仓 ATP 减 `safetyStock`，并与手工剩余配额取 min）；直播预校验响应携带 `quotaSource/atpFacilityId/atpAvailable/safetyStock/quotaDegraded/quotaReason`，并明确 `hardDeductionAuthority=OFBIZ_ORDER_TRANSACTION`。Medusa 管理代理为 `GET/POST /admin/live/products/{liveProductId}/stock-policy`。ATP 只是展示/预校验软上限，不是强预留。
- **D5 销售扣减人工冲销/更正**：错误扣减、盘差更正或人工补偿走 `GET/POST /carpai/sales-deduction-reversals` 与 `GET /carpai/sales-deduction-reversals/{reversalId}`；`requestId` 幂等、同键异体返回 `409/40915`，累计冲销不得超过原明细已扣数量（`422/42257`），仅 `FULLADMIN/CARPAI_INV_ADJUSTER` 可操作。冲销单 append-only 写 `CarpaiSalesDeductionReversal/Item`，并通过正向 `InventoryItemDetail` 把库存调回指定 `targetFacilityId`；不修改/删除原 `CarpaiSalesDeduction/Item`。客户退货仍必须走 `carpaiReceiveReturn`，`reasonCode=CUSTOMER_RETURN` 会被拒绝并引导至售后收货。Medusa Admin 代理位于 `/admin/erp/sales-deduction-reversals*`。
- 禁止 Medusa 直接改 OFBiz 库存数量。

### 2.4 订单 Order

```
Medusa 下单（渠道订单，状态 CREATED）
  → 契约 POST /carpai/orders（Idempotency-Key = channelOrderId）
  → OFBiz 建 SalesOrder（orderId 回写 Medusa metadata.ofbiz_order_id）
  → OFBiz 状态变化 → 回调 POST /hooks/ofbiz/order-status
```

- Medusa 写入：渠道订单、支付结果、店铺归属、拆单记录。
- M3-A 多店订单保持“一个 Medusa 订单 + 一次支付”，订单成立后按 `order_store_split` 逐店调用同一契约；单店订单沿用 `M + sha256(orderId)[:19]`，多店拆单使用 `S + sha256(orderId:storeCode)[:19]`，均满足 `OrderHeader.externalId varchar(20)`。
- 每个店铺拆单的 `storeId` 来自 `store_profile.ofbiz_store_id` / 内置 M3 店铺映射；售后单必须路由到同一店铺拆单的 `channelOrderId`，跨店售后由 Medusa 拒绝并要求按店拆分。
- OFBiz 写入：销售订单、履约、发运、发票、退货执行。
- 状态机以 OFBiz 为准；Medusa 的取消/退款只发起请求，由 OFBiz 执行并回传结果。
- **多渠道订单属性（Task 5）**：`carpaiCreateOrder` 可选接收 `channelCode`/`inventoryMode`，写入订单属性 `CARPAI_CHANNEL_CODE`/`CARPAI_INVENTORY_MODE`（缺省不传时保持旧哈希与 SHARED 行为；订单属性携渠道码用于需求侧 DEDICATED 消耗与对账归集）。Medusa 订单同步链路从订单 `metadata.channel_code/channelCode` 与 `metadata.inventory_mode/inventoryMode` 透传；渠道订单 `channelOrderId` 仍受 `OrderHeader.externalId varchar(20)` 限制。

### 2.5 客户 Customer

```
Medusa 注册（邮箱/手机号）
  → 契约请求 OFBiz 建 Party + PartyRole(CUSTOMER)（按邮箱去重）
  → partyId 回写 Medusa customer.metadata.party_id
后续资料修改：OFBiz → Medusa（单向）
```

- OFBiz 是 Party 主数据（含 B2B 信用额度、账期、开票信息）。
- Medusa 保存登录凭证、收货地址簿、营销偏好（本地属性，不回写 OFBiz）。
- 同一邮箱只允许一个 Party；冲突时以 OFBiz 已有 `partyId` 合并。

### 2.6 结算 Settlement

```
Medusa（A 模式平台收款）
  → order_store_split（订单归属店铺）
  → settlement_statement（平台应收店铺结算单）
  → 契约推送 OFBiz → Invoice / 应收凭证
  → OFBiz 回执（记账状态）→ Medusa 更新结算单状态
```

- Medusa 负责：分账规则、佣金、结算周期、店铺应收计算；**结算单金额以 Medusa 为准**。
- OFBiz 负责：发票、应收应付、总账凭证；**记账凭证与应收余额以 OFBiz 为准**，差异走调整单。
- 退款/调整先由 Medusa 生成调整单，再推 OFBiz 冲销。
- **M3-S1 当前落地范围（店铺周期结算单 B1）**：Medusa `settlement_statement` 按 `store_code + currency_code + [period_start, period_end)` 半开账期聚合 `order_store_split` 与 `erp_after_sales_case(status=refunded)`；销售与退款均按原订单 `created_at` 归属账期，跨期退款进入排除项而不在相邻周期重复扣减；`statement_key` 为 deterministic 幂等键，`source_split_ids` / `source_refund_ids` 保存来源 ID，`snapshot` 保存 `m3-s1-v1` 金额、纳入明细、排除项、阻塞项和警告。
- 结算单确认使用 `version` 乐观锁，并由 PostgreSQL 已确认账期 GiST 排他约束 `excl_stl_confirmed_period` 防止同店同币种重叠 confirmed 账期；`draft` 可重算，`confirmed` 冻结，后续更正走调整单。
- M3-S1 的退款金额是 Medusa 售后登记 `requested_amount` 快照，不等同 OFBiz 实际退款/清算金额；本切片**不创建 OFBiz AP Invoice、Payment、应付或会计分录**，这些属于后续财务集成切片。

## 3. 字段映射

| 概念 | OFBiz | Medusa | 说明 |
|---|---|---|---|
| 商品 ID | `Product.productId` | `product.metadata.ofbiz_product_id` | Medusa 侧不重编 SKU |
| 商品名称 | `Product.productName` | `product.title` | 渠道标题可覆盖展示 |
| 计量单位 | `Product.quantityUomId` | `variant.metadata.uom_id` | `WT_kg` / `LEN_m` / `UOM_PIECE` |
| 仓库 | `Facility.facilityId`（`FacilityType`：`CARPAI_WH_RAW/WIP/FG/AS/GOODS`） | `stock_location.metadata.ofbiz_facility_id` | 目标口径一仓对一 location；当前单 location 兼容（按 `ALLOCATION_FACILITIES` 店铺→成品仓/商品仓镜像仓映射，待补多 location 与元数据回填） |
| 在手数量 | `InventoryItem.quantityOnHandTotal` | `inventory_level.stocked_quantity` | 只读快照 |
| 可承诺量 | `InventoryItem.availableToPromiseTotal` | `inventory_level.available_quantity` | 契约字段 `availableToPromise` |
| 基础价 | `ProductPrice.price` | `price_list` 金额 | 字符串十进制 |
| 锁价 | `CarpaiPriceLock` | `metadata.price_lock_id` | 报价阶段使用 |
| 订单 ID | `OrderHeader.orderId` | `order.metadata.ofbiz_order_id` | 回写 |
| 渠道订单 ID | `OrderHeader.externalId` | 单店 `M:` 短键；多店 `order_store_split.channel_order_id`（`S:` 短键） | 订单/店铺拆单幂等键 |
| 订单行 | `OrderItem.orderItemSeqId` | `line_item.id` | 按行号映射 |
| 客户 | `Party.partyId` | `customer.metadata.party_id` | 邮箱去重 |
| 库存事务 | `InventoryItemDetail` | 不落库 | Medusa 只保存快照 |
| 结算单 | 后续 AP/AR Invoice（M3-S1 未创建） | `settlement_statement.id` / `statement_key` | `statement_key` 为同店同币种半开账期 deterministic 幂等键；`snapshot` 关联 `order_store_split`、`erp_after_sales_case` 与 OFBiz SalesOrder 号，OFBiz 发票回执字段待财务集成切片补齐 |
| 店铺 | `ProductStore` / `Facility` | `sales_channel` + `store_profile` | A 模式归属 |

## 4. 禁止事项

1. 两侧同时写同一字段（如库存数量、基础价）；
2. Medusa 直连 OFBiz 数据库；
3. 在契约之外自定义字段名（如 `sku`、`goods_id`）；
4. 用数据库时间戳做同步游标（统一用 `version` + `asOf`）。
