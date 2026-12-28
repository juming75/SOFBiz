# 卖家数据决策层契约（P1a 利润瀑布 / P1b 海外仓备货）

> 对应规格：[.trae/specs/seller-data-decisions/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md) FR-D4/FR-D5/AC-D4/AC-D5/AC-D8，任务 [tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/tasks.md) Task 5/Task 6。
> 本文件为 **P1a/P1b 数据层设计冻结稿（2026-12-27）**，仅定义实体/字段/口径/API/错误码/验收映射，不改业务代码；实现需用户确认后按 §10 分阶段落地。
> 错误码登记在 [contracts/errors/error-codes.md](../errors/error-codes.md) §2.6；P0 归因与指标契约见 [seller-data.md](./seller-data.md)。

## 1. 边界与已确认约束

- **权威边界（A3）**：OFBiz 是成本参数、落地成本快照、库存、海外仓档案、备货建议与人工确认的唯一权威；Medusa 是交易、客户自助、第一方事件与 Admin 工作台；carpai-desk 只读消费查询 API/视图，不回写。
- **只读不回写（A9）**：备货建议与确认记录只落决策表，不自动创建采购单、调拨单或修改库存；利润瀑布只落快照表，不修改订单/库存/结算。
- **禁止编造（A8）**：仓储费、头程报价当前无数据，只能通过人工维护/导入写入 `CarpaiCostRate` / `CarpaiStockingParam`，必须带 `sourceType`、`sourceRef`、`effectiveFrom`、`currencyUomId`、维护人；缺参数输出缺口清单（`INCOMPLETE` / `INSUFFICIENT_DATA`），不得填默认值、不得用 0 或 1.0 汇率兜底。
- **首批范围（A7/A8）**：四类品类 `CONNECTED_VEHICLE`（车联网产品）、`DRONE`（无人机）、`UGV`（无人车成品和配件）、`TEXTILE`（纺织产品：布匹/成衣/鞋袜/地毯/窗帘等）；市场 `US`/`EU`/`GB`/`JP`/`SEA`/`ME`；海外仓以阿里/字节/eBay 等平台生态海外仓为主，按 `platformCode + warehouseType + marketCode` 配置。
- **不修改既有语义**：复用 `CarpaiProductCost`（价格守卫的进货价基线）不删除不改义；本契约新增成本要素参数表与落地成本快照表，`PURCHASE` 不从 `CarpaiProductCost` 静默回退（避免与头程/物流重复计入），需显式维护 `PURCHASE` 费率（实现可提供“从 CarpaiProductCost 导入”的显式管理动作并记审计）。
- **并发改动边界**：`entitymodel.xml`、`carpai.rest.xml`、`servicedef/*.xml`、`sof-erp-commerce.yaml` 存在并行会话未提交改动；实现时只追加本契约新增段落，不覆盖/回滚既有内容。
- **值域与列宽**：OFBiz `id`=VARCHAR(20)、`id-long`=VARCHAR(60)、`id-vlong`=VARCHAR(255)、`currency-amount`=NUMERIC(18,2)、`fixed-point`=NUMERIC(18,6)；本契约所有枚举/类型码均 ≤20 字符。

## 2. P1a 数据模型（OFBiz，追加至 `plugins/carpai-erp/entitydef/entitymodel.xml`）

### 2.1 `CarpaiCostRate`（成本要素参数，版本化只追加）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `rateId` | id-vlong | PK | 费率主键（服务端生成） |
| `rateKey` | id-long | 唯一 | 幂等键 = `CR` + sha256(`rateTypeId\|scopeType\|productId\|categoryCode\|marketCode\|channelCode\|hsCode\|currencyUomId\|effectiveFrom` 规范串) 前 17 位；同键同体重放返回既有行，同键不同体返回 `40910` |
| `rateTypeId` | id | 非空 | `PURCHASE`/`FIRST_LEG`/`DUTY`/`PAYMENT_FEE`/`COMMISSION`/`LAST_MILE`/`RETURN_LOSS`/`WAREHOUSE`/`COMPLIANCE`（≤20） |
| `scopeType` | id | 非空 | `PRODUCT_MKT_CH`/`PRODUCT_MKT`/`PRODUCT`/`CATEGORY_MKT_CH`/`CATEGORY_MKT`/`CATEGORY`（均 ≤20，与下方字段一致性由服务校验） |
| `productId` | id | 可空 | 商品范围（PRODUCT* 必填） |
| `categoryCode` | id | 可空 | 品类范围（CATEGORY* 必填），值域见 §1 |
| `marketCode` | id | 可空 | 市场（*_MARKET* 必填；`DUTY` 必填） |
| `channelCode` | id | 可空 | 渠道短码（`STOREFRONT`/`LIVE`/`PARK`/`ALL`，*_CHANNEL 必填） |
| `hsCode` | id-long | 可空 | HS 编码（`DUTY` 必填，6–12 位数字/点号） |
| `calcMethod` | id | 非空 | `FIXED_PER_UNIT`（按件固定额）或 `PERCENT`（按基数比例） |
| `unitAmount` | currency-amount | 可空 | `FIXED_PER_UNIT` 时必填且 ≥0 |
| `percentRate` | fixed-point | 可空 | `PERCENT` 时必填，小数比例（0.075=7.5%），范围 `[0,1]` |
| `percentBase` | id | 可空 | `PERCENT` 时必填：`ITEM_AMOUNT`（折前成交额）/`NET_REVENUE`（折后净额）/`DECLARED_VALUE`（申报货值=采购+头程） |
| `currencyUomId` | id | 非空 | 费率币种（ISO 4217 大写 3 位，如 `CNY`/`USD`） |
| `effectiveFrom` | date-time | 非空 | 生效起始（含） |
| `effectiveTo` | date-time | 可空 | 生效截止（不含；空=长期有效） |
| `statusId` | id | 默认 `ACTIVE` | `ACTIVE` / `INACTIVE`（停用不改历史快照） |
| `sourceType` | id | 非空 | `MANUAL`/`IMPORT`/`CONTRACT_QUOTE`/`PUBLIC_REF`/`FIXTURE`（fixture 仅隔离测试数据） |
| `sourceRef` | long-varchar | 可空 | 来源链接/报价单号/文件标识（`sourceType≠MANUAL` 时必填） |
| `createdByUserLogin` | id | 非空 | 维护人（取 `userLogin.userLoginId`） |
| `createdDate` | date-time | 非空 | 创建时间 |
| `lastUpdated` | date-time | 非空 | 最近更新时间（仅停用/备注变更） |
| `note` | very-long | 可空 | 备注/口径说明 |

索引：`CARPAI_CR_KEY_UQ`（`rateKey` 唯一）；`CARPAI_CR_LOOKUP`（`rateTypeId, statusId, marketCode, channelCode, productId, categoryCode, effectiveFrom`）；`CARPAI_CR_PRODUCT`（`productId`）。
规则：费率行只追加不覆盖金额；纠错=新 `effectiveFrom` 新版本或停用旧行（写 `CarpaiSellerDataAudit`）；`effectiveTo` 必须晚于 `effectiveFrom`。
`calcMethod` 白名单：`PURCHASE`/`FIRST_LEG`/`LAST_MILE`/`WAREHOUSE` 仅 `FIXED_PER_UNIT`；`PAYMENT_FEE`/`COMMISSION`/`RETURN_LOSS` 仅 `PERCENT`（基数限 `NET_REVENUE`/`ITEM_AMOUNT`）；`DUTY` 支持 `PERCENT`（基数 `DECLARED_VALUE`）或 `FIXED_PER_UNIT`；`COMPLIANCE` 支持两种。违反返回 `42248`。

### 2.2 `CarpaiFxRate`（汇率，人工维护，版本化）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `fxRateId` | id-vlong | PK | 主键 |
| `fxKey` | id-long | 唯一 | `FX` + sha256(`fromCurrencyUomId\|toCurrencyUomId\|effectiveFrom` 规范串) 前 17 位；同键不同体 `40910` |
| `fromCurrencyUomId` | id | 非空 | 源币种 |
| `toCurrencyUomId` | id | 非空 | 目标币种（≠源币种） |
| `conversionRate` | fixed-point | 非空 | 1 源币种 = N 目标币种，>0，6 位小数 |
| `effectiveFrom` / `effectiveTo` | date-time | 非空 / 可空 | 生效区间 |
| `statusId` | id | 默认 `ACTIVE` | `ACTIVE`/`INACTIVE` |
| `sourceType` / `sourceRef` | id / long-varchar | 非空 | 来源可追溯（如 `MANUAL` + 报价来源） |
| `createdByUserLogin` / `createdDate` / `lastUpdated` | id / date-time / date-time | 非空 | 维护留痕 |

解析：按 `effectiveFrom <= asOf < effectiveTo` 取最近生效行；缺汇率→利润瀑布缺口 `FX_RATE`（禁止默认 1.0）。同币种无需汇率行。

### 2.3 `CarpaiLandedCost`（订单行落地成本/利润瀑布快照）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `landedCostId` | id-vlong | PK | 快照主键 |
| `orderId` | id | 非空 | OFBiz 销售订单 `OrderHeader.orderId` |
| `orderItemSeqId` | id | 非空 | 订单行 `OrderItem.orderItemSeqId` |
| `productId` | id | 非空 | 商品 |
| `storeId` | id | 可空 | `OrderHeader.productStoreId`（聚合/店铺过滤） |
| `channelCode` | id | 非空 | `STOREFRONT`/`LIVE`/`PARK`（订单来源归一口径，缺省 `STOREFRONT`） |
| `marketCode` | id | 非空 | 目标市场（`OrderHeader`/订单属性解析；缺省按收货国映射，无法解析→缺口 `MARKET_CODE`） |
| `quantity` | fixed-point | 非空 | 订单行数量（>0） |
| `currencyUomId` | id | 非空 | 快照计算币种 = 订单币种（OFBiz `OrderHeader.currencyUom` 字段/`currency_uom` 列，缺省 `CNY`） |
| `itemAmount` | currency-amount | 非空 | 行成交额（折前，订单币种，2 位） |
| `discountAmount` | currency-amount | 默认 0 | 行折扣（2 位，≤ itemAmount） |
| `netRevenue` | currency-amount | 非空 | `itemAmount − discountAmount`（2 位） |
| `totalCost` | currency-amount | 可空 | 8 个必需要素合计（`COMPLETE` 时非空；`INCOMPLETE` 为空） |
| `grossProfit` | currency-amount | 可空 | `netRevenue − totalCost`（`COMPLETE` 时非空） |
| `grossMarginRate` | fixed-point | 可空 | `round(grossProfit / netRevenue, 6)`，`netRevenue=0` 时为空 |
| `statusId` | id | 非空 | `COMPLETE`（必需要素齐全）/`INCOMPLETE`（有缺口，不计算合计与毛利） |
| `missingComponents` | very-long | 可空 | 缺口 JSON 数组 `[{componentTypeId, reason, scope}]`，`reason` 如 `RATE_MISSING`/`FX_RATE_MISSING`/`HS_CODE_MISSING`/`MARKET_CODE_MISSING` |
| `calcVersion` | id | 非空 | 计算口径版本，本版 `2026-12-27.1` |
| `computedAt` | date-time | 非空 | 快照计算时间 |
| `revision` | numeric | 默认 1 | 重算版本号（首次 1，`recalculate=true` 递增） |
| `idempotencyKey` | id-long | 唯一 | 幂等锚点 = `LC` + sha256(`orderId\|orderItemSeqId\|calcVersion` 规范串) 前 17 位 |
| `createdByUserLogin` | id | 非空 | 触发人（`system` 表示自动/批处理） |
| `createdDate` / `lastUpdated` | date-time | 非空 | 创建/最近重算时间 |

索引：`CARPAI_LC_KEY_UQ`（`idempotencyKey` 唯一）；`CARPAI_LC_ORDER`（`orderId, orderItemSeqId`）；`CARPAI_LC_STORE_TIME`（`storeId, computedAt`）；`CARPAI_LC_PRODUCT`（`productId, computedAt`）。
幂等：同订单行同 `calcVersion` 重复计算返回既有行（200）；`recalculate=true` 原地重算并递增 `revision`、写审计 `WATERFALL_RECOMP`；已冻结的订单行不因费率后续变更自动变化，除非显式重算。

### 2.4 `CarpaiLandedCostItem`（落地成本要素明细）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `costItemId` | id-vlong | PK | 明细主键 |
| `landedCostId` | id-vlong | 非空 | 快照主键 |
| `orderId` / `orderItemSeqId` | id / id | 非空 | 冗余订单行键 |
| `componentTypeId` | id | 非空 | 9 类要素之一（同 `rateTypeId`） |
| `rateId` | id-vlong | 可空 | 命中的费率行；缺失时为空 |
| `rateKey` | id-long | 可空 | 命中的费率幂等键（追溯用） |
| `calcMethod` | id | 可空 | 快照时的计算方式 |
| `percentBase` | id | 可空 | 快照时的基数 |
| `unitAmount` | currency-amount | 可空 | 快照时的单件金额 |
| `percentRate` | fixed-point | 可空 | 快照时的比例 |
| `basisAmount` | currency-amount | 可空 | 计算基数金额（`PERCENT` 时） |
| `amount` | currency-amount | 非空 | 本要素行级金额（2 位，已换算到快照币种） |
| `currencyUomId` | id | 非空 | 快照币种 |
| `fxRate` | fixed-point | 可空 | 使用的汇率（费率币种≠快照币种时非空） |
| `statusId` | id | 非空 | `RESOLVED` / `MISSING` |
| `missingReason` | id | 可空 | 缺失原因（同 `missingComponents.reason`） |
| `sourceType` / `sourceRef` | id / long-varchar | 可空 | 命中费率的来源快照 |

索引：`CARPAI_LCI_COST`（`landedCostId`）；`CARPAI_LCI_ORDER`（`orderId, orderItemSeqId`）；`CARPAI_LCI_TYPE`（`componentTypeId`）。
约束：每行每 `componentTypeId` 唯一（服务层保证）；`COMPLETE` 时必需 8 要素均为 `RESOLVED`；`MISSING` 行 `amount=0` 仅作占位，不参与 `totalCost`。

### 2.5 `CarpaiSellerDataAudit`（P1a/P1b 统一审计）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `auditId` | id-vlong | PK | 主键 |
| `domain` | id | 非空 | `COST` / `STOCKING` |
| `eventType` | id | 非空 | `RATE_CREATED`/`RATE_DISABLED`/`FX_CREATED`/`WATERFALL_COMPUTED`/`WATERFALL_RECOMP`/`PARAM_CREATED`/`WAREHOUSE_CREATED`/`RULE_ACTIVATED`/`ADVICE_COMPUTED`/`ADVICE_CONFIRMED`/`INBOUND_CREATED`（均 ≤20） |
| `targetType` | id | 非空 | `COST_RATE`/`FX_RATE`/`LANDED_COST`/`STOCKING_PARAM`/`WAREHOUSE`/`STOCKING_RULE`/`STOCKING_ADVICE`/`STOCKING_CONFIRM`/`STOCKING_INBOUND`（`STOCKING_CONFIRM`=16，均 ≤20） |
| `targetId` | id-long | 非空 | 目标主键/幂等键 |
| `actor` | id | 非空 | 操作人（`system` 表示自动计算） |
| `detail` | very-long | 可空 | 脱敏上下文 JSON（旧值/新值/缺口/版本） |
| `createdDate` | date-time | 非空 | 事件时间 |

索引：`CARPAI_SDA_TARGET`（`domain, targetType, targetId`）；`CARPAI_SDA_TIME`（`createdDate`）。

## 3. P1a 计算口径（利润瀑布）

### 3.1 费率解析优先级（逐要素独立解析，命中即止，不叠加）

1. 先按 `rateTypeId + statusId=ACTIVE + effectiveFrom<=asOf<(effectiveTo 或 ∞)` 过滤；
2. 匹配范围优先级：`PRODUCT_MKT_CH` > `PRODUCT_MKT` > `PRODUCT` > `CATEGORY_MKT_CH` > `CATEGORY_MKT` > `CATEGORY`；`channelCode` 空值行视为通配渠道，但排序低于显式渠道行；
3. 同范围多行取 `effectiveFrom` 最大者；`DUTY` 还需匹配商品 HS 编码（`GoodIdentification.goodIdentificationTypeId='HS_CODE'` 或 `ProductAttribute.attrName='HS_CODE'`，无则缺口 `HS_CODE_MISSING`）；`DUTY` 无商品级 HS 编码时允许按 `CATEGORY_MKT` 的 `hsCode` 缺省匹配（记录 `scope` 便于追溯）；
4. `PURCHASE`/`FIRST_LEG`/`LAST_MILE`/`WAREHOUSE`/`PAYMENT_FEE`/`COMMISSION`/`RETURN_LOSS` 为 P1a 必需 8 要素；`COMPLIANCE` 在 P1a 为可选（配置了费率则计入并输出明细；Task 8 接入 P1c 合规成本后可按店铺配置为必需）。

### 3.2 金额、币种与舍入规则（零容差）

- 所有计算用 `BigDecimal`，统一 `HALF_UP`；订单币种为快照币种。
- 单要素行级金额：
  - `FIXED_PER_UNIT`：`amount = round(unitAmount × quantity, 2)`；
  - `PERCENT`：`amount = round(baseAmount × percentRate, 2)`，其中基数 `ITEM_AMOUNT=itemAmount`、`NET_REVENUE=netRevenue`、`DECLARED_VALUE=PURCHASE+FIRST_LEG`（两者均按订单行币种换算后的 `amount` 之和，按此顺序计算避免循环）。
- 费率币种≠订单币种时：先用 `CarpaiFxRate` 换算 `unitAmount`/基数再按上式取 2 位；`fxRate` 快照写入明细；缺汇率→该要素 `MISSING`（`FX_RATE_MISSING`）。
- 合计与毛利：`netRevenue = itemAmount − discountAmount`；`totalCost = Σ 8 个必需要素 RESOLVED amount`（先各自 2 位再相加，不再二次舍入）；`grossProfit = netRevenue − totalCost`；`grossMarginRate = round(grossProfit / netRevenue, 6)`（`netRevenue=0` 返回空）。
- 聚合：按商品/品类/渠道/市场/时间聚合 = 对快照行金额直接求和（`sum(netRevenue)`、`sum(totalCost)`、`sum(grossProfit)`），毛利率按聚合值重算；**禁止先四舍五入行毛利率再加权**。聚合与明细勾稽恒等式：`Σ行 grossProfit == Σ行 netRevenue − Σ行 totalCost`（零容差）。
- 多币种：按币种分组输出，不跨币种直接相加；如需统一币种，调用方显式传 `currencyUomId` 且必须有全部相关 `CarpaiFxRate`，否则返回缺口。

### 3.3 缺数与降级语义

| 场景 | 快照 `statusId` | 输出 |
|---|---|---|
| 8 必需要素全部解析成功 | `COMPLETE` | `totalCost`/`grossProfit`/`grossMarginRate` 有值 |
| 任一必需要素无费率/无汇率/无 HS/无市场 | `INCOMPLETE` | `totalCost`/`grossProfit`/`grossMarginRate` 为 `null`；`missingComponents` 列缺口；`CarpaiLandedCostItem` 保留已解析要素与 `MISSING` 占位 |
| 订单行不存在/无 OrderItem | 不落快照 | 计算接口返回 `40423` 或 `42249`（参数非法） |
| 查询窗口无快照 | - | 查询接口返回空集合 + `gaps` 说明；指标 `unavailable`，不伪造 0 |

### 3.4 与 P0 指标 `real_gross_margin` 对接（Task 5 实现时改 `lib/seller/metrics.ts`）

- 公式对齐 P0 字典：`真实毛利 = (Σ netRevenue(COMPLETE) − Σ totalCost(COMPLETE)) / Σ netRevenue(COMPLETE)`，按币种分组；`COMPLETE` 覆盖率 = `Σ netRevenue(COMPLETE) / Σ netRevenue(窗口订单)`，覆盖率 <100% 返回 `degraded` 并在 `reason`/`breakdown` 列出缺口要素与未覆盖金额；覆盖率 0 返回 `unavailable`。
- 数据来源：Medusa 后端经现有 `modules/ofbiz-adapter` 客户端调用 OFBiz 只读 `GET /rest/carpai/margin/summary`（`from`/`to`/`storeId?`/`groupBy=day`），`scope_id → storeId` 映射通过配置 `SELLER_SCOPE_STORE_MAP`（JSON，缺省 `default` 不过滤店铺并返回 `scope_filter_applied:false`）；OFBiz 不可达→`unavailable`（`reason="OFBiz 不可用"`），不伪造。
- 窗口订单来源仍为 `growth_conversion`（P0），`ofbiz_order_id` 缺失的订单计入“未覆盖金额”并说明原因（同步未完成）。
- `cac_roi` 等其余 9 指标口径不变；`compliance_cost_ratio` 仍在 P1c 接入，P1a 不改其 `unavailable` 状态。

## 4. P1b 数据模型（OFBiz，追加至 `entitymodel.xml`）

### 4.1 `CarpaiOverseasWarehouse`（海外仓档案）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `warehouseId` | id-vlong | PK | 主键 |
| `warehouseCode` | id-long | 唯一 | 仓库编码，如 `ALI-US-WEST` |
| `warehouseName` | long-varchar | 非空 | 展示名 |
| `warehouseType` | id | 非空 | `PLATFORM_OWNED`（平台仓）/`PLATFORM_PARTNER`（平台合作仓）/`THIRD_PARTY`（第三方仓） |
| `platformCode` | id | 非空 | `ALI`/`BYTE`/`EBAY`/`OTHER` |
| `marketCode` | id | 非空 | `US`/`EU`/`GB`/`JP`/`SEA`/`ME` |
| `countryCode` | id | 非空 | ISO2 国家码 |
| `facilityId` | id | 非空，唯一 | 映射 OFBiz `Facility`（新增 FacilityType `CARPAI_WH_OVERSEAS`），库存/ATP 复用 `InventoryItem` 既有模型 |
| `statusId` | id | 默认 `ACTIVE` | `ACTIVE`/`INACTIVE` |
| `sourceType` / `sourceRef` | id / long-varchar | 非空 / 可空 | 仓库信息来源（平台合同/公开资料/人工） |
| `createdByUserLogin` / `createdDate` / `lastUpdated` | id / date-time / date-time | 非空 | 留痕 |

索引：`CARPAI_OW_CODE_UQ`（`warehouseCode` 唯一）、`CARPAI_OW_FAC_UQ`（`facilityId` 唯一）、`CARPAI_OW_PLATFORM`（`platformCode, marketCode, statusId`）。

### 4.2 `CarpaiStockingParam`（备货参数，版本化只追加）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `paramId` | id-vlong | PK | 主键 |
| `paramKey` | id-long | 唯一 | `SP` + sha256(`paramType\|scopeType\|warehouseId\|categoryCode\|productId\|effectiveFrom`) 前 17 位；同键不同体 `40910` |
| `paramType` | id | 非空 | `LEAD_TIME_DAYS`（采购交期天）/`TRANSIT_DAYS`（头程时效天）/`MOQ`（最小起订量）/`SAFETY_STOCK_DAYS`（安全库存天数）/`REVIEW_CYCLE_DAYS`（补货评审周期天）/`CAPITAL_COST_RATE`（资金成本年化率，小数）/`MIN_HISTORY_DAYS`/`MIN_SAMPLE_ORDERS`/`GROWTH_LOOKBACK_DAYS`（均 ≤20） |
| `scopeType` | id | 非空 | `WAREHOUSE_PRODUCT`/`WAREHOUSE_CATEGORY`/`WAREHOUSE`/`CATEGORY`/`GLOBAL`（字段一致性由服务校验） |
| `warehouseId` | id-vlong | 可空 | 海外仓（WAREHOUSE* 必填） |
| `categoryCode` | id | 可空 | 品类（*_CATEGORY 必填） |
| `productId` | id | 可空 | 商品（WAREHOUSE_PRODUCT 必填） |
| `paramValue` | fixed-point | 非空 | 参数值（非负；`*_DAYS`/`MOQ` 允许整数或 6 位小数；`CAPITAL_COST_RATE` 范围 `[0,1]`） |
| `effectiveFrom` / `effectiveTo` | date-time | 非空 / 可空 | 生效区间 |
| `statusId` | id | 默认 `ACTIVE` | `ACTIVE`/`INACTIVE` |
| `sourceType` / `sourceRef` | id / long-varchar | 非空 / 可空 | 来源（报价单/平台文档/人工） |
| `createdByUserLogin` / `createdDate` / `lastUpdated` | id / date-time / date-time | 非空 | 留痕 |
| `note` | very-long | 可空 | 备注 |

索引：`CARPAI_SP_KEY_UQ`（`paramKey` 唯一）、`CARPAI_SP_LOOKUP`（`paramType, scopeType, statusId, warehouseId, categoryCode, productId, effectiveFrom`）。
解析优先级（逐 `paramType`）：`WAREHOUSE_PRODUCT` > `WAREHOUSE_CATEGORY` > `WAREHOUSE` > `CATEGORY` > `GLOBAL`；同范围取最近生效行。规则级默认值（如 `MIN_HISTORY_DAYS`）优先取 `CarpaiStockingRule.configJson`，再取参数表；**成本类参数（`FIRST_LEG`/`WAREHOUSE`/`PURCHASE`/`CAPITAL_COST_RATE`）不设平台默认值**，缺失即缺口。

### 4.3 `CarpaiStockingInbound`（在途入库登记，人工维护）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `inboundId` | id-vlong | PK | 主键 |
| `requestId` | id-long | 唯一 | 幂等请求键；同键同体重放，同键不同体 `40901` |
| `warehouseId` | id-vlong | 非空 | 目标海外仓 |
| `productId` | id | 非空 | 商品 |
| `quantity` | fixed-point | 非空 | 在途数量（>0） |
| `etaDate` | date-time | 可空 | 预计到仓日 |
| `statusId` | id | 默认 `OPEN` | `OPEN`（在途）/`RECEIVED`/`CANCELLED` |
| `sourceType` / `sourceRef` | id / long-varchar | 非空 / 可空 | 来源（采购单/货代/人工） |
| `createdByUserLogin` / `createdDate` / `lastUpdated` | id / date-time / date-time | 非空 | 留痕 |

索引：`CARPAI_SI_REQ_UQ`（`requestId` 唯一）、`CARPAI_SI_LOOKUP`（`warehouseId, productId, statusId`）。
在途量口径：`OPEN` 状态且 `warehouseId + productId` 的 `quantity` 合计；无登记行时 `inTransitQty=0`（事实性 0，`source="no_inbound_records"`），不视为缺口；若有 `OPEN` 行但 `etaDate` 为空则在 `assumptions` 标注。

### 4.4 `CarpaiStockingRule`（备货规则版本）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `ruleVersionId` | id | PK | 版本号，如 `2026-12-27.1`（≤20） |
| `name` | long-varchar | 非空 | 规则名 |
| `statusId` | id | 默认 `DRAFT` | `DRAFT`/`ACTIVE`/`RETIRED`；同一时刻仅一个 `ACTIVE`（激活新版本自动 `RETIRED` 旧版本并写审计） |
| `effectiveFrom` / `effectiveTo` | date-time | 非空 / 可空 | 生效区间 |
| `configJson` | very-long | 非空 | 规则阈值/权重/公式参数 JSON（字段见 §5.2），服务端校验 schema |
| `configHash` | id-long | 非空 | sha256(`configJson` 规范化串) 前 32 位 |
| `createdByUserLogin` / `createdDate` / `activatedBy` / `activatedDate` | id / date-time / id / date-time | 非空 / 非空 / 可空 / 可空 | 版本留痕 |
| `note` | very-long | 可空 | 变更说明 |

默认规则版本 `2026-12-27.1` 由 ext 种子以 `DRAFT` 写入，需管理员显式 `activate` 后才可计算（不隐式生效）；若实现阶段用户确认可直接激活，则记录在 Task 6 证据中。

### 4.5 `CarpaiStockingAdvice`（备货建议快照，只读决策输出）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `adviceId` | id-vlong | PK | 建议主键 |
| `adviceKey` | id-long | 唯一 | 幂等键 = `SA` + sha256(`ruleVersionId\|warehouseId\|productId\|asOfDate\|signalsHash` 规范串) 前 17 位；同日同信号重算返回既有行，信号变化生成新快照（保留历史） |
| `batchId` | id-long | 非空 | 计算批次号（一次 compute 请求内一致） |
| `ruleVersionId` | id | 非空 | 使用的规则版本 |
| `warehouseId` | id-vlong | 非空 | 海外仓 |
| `productId` | id | 非空 | 商品 |
| `categoryCode` | id | 非空 | 品类 |
| `marketCode` | id | 非空 | 市场（取仓库 `marketCode`） |
| `adviceType` | id | 非空 | `STOCK`（建议备）/`DO_NOT_STOCK`（不建议）/`TRIAL`（试销小批量）/`INSUFFICIENT_DATA`（数据不足/待补充） |
| `qtyMin` / `qtyMax` | fixed-point | 可空 | 建议备货数量区间（`STOCK`/`TRIAL` 时非空，且按 MOQ 向上取整；`DO_NOT_STOCK`/`INSUFFICIENT_DATA` 为空） |
| `reorderPoint` | fixed-point | 可空 | 补货点（`STOCK` 时非空） |
| `score` | fixed-point | 可空 | 0–100 可解释评分（`INSUFFICIENT_DATA` 为空） |
| `reasons` | very-long | 非空 | 理由数组 JSON（含命中/未命中规则项与阈值） |
| `assumptions` | very-long | 非空 | 关键假设 JSON（参数来源/生效版本/公式参数/季节性缺失说明等） |
| `gaps` | very-long | 可空 | 缺口数组 JSON `[{paramType, scopeType, warehouseId?, categoryCode?, productId?, reason}]` |
| `signalsSnapshot` | very-long | 非空 | 输入信号快照 JSON（销量/增速/库存/在途/交期/MOQ/退货率/成本/利润等，含 `signalsHash`） |
| `dataAsOf` | date-time | 非空 | 数据截止时间 |
| `asOfDate` | id | 非空 | 计算基准日 `YYYY-MM-DD`（幂等键组成） |
| `createdByUserLogin` / `createdDate` | id / date-time | 非空 | 触发人与时间 |

索引：`CARPAI_SA_KEY_UQ`（`adviceKey` 唯一）、`CARPAI_SA_LOOKUP`（`warehouseId, productId, asOfDate`）、`CARPAI_SA_TYPE`（`adviceType, createdDate`）、`CARPAI_SA_BATCH`（`batchId`）。

### 4.6 `CarpaiStockingConfirmation`（人工确认记录）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `confirmationId` | id-vlong | PK | 主键 |
| `adviceId` | id-vlong | 唯一 | 对应建议快照（一条建议仅一条有效确认） |
| `decision` | id | 非空 | `ADOPTED`（采纳）/`ADJUSTED`（调整后采纳）/`REJECTED`（不采纳） |
| `confirmedQtyMin` / `confirmedQtyMax` | fixed-point | 可空 | 确认数量区间：`ADOPTED` 缺省取建议区间；`ADJUSTED` 必填且需 `0 ≤ min ≤ max`；`REJECTED` 为空 |
| `confirmedBy` | id | 非空 | 确认人（`userLoginId`，服务端取，不信任客户端） |
| `confirmedAt` | date-time | 非空 | 确认时间（服务端时间） |
| `idempotencyKey` | id-long | 唯一 | `SC` + sha256(`adviceId\|decision\|confirmedQtyMin\|confirmedQtyMax\|confirmedBy` 规范串) 前 17 位；同键同体重放返回既有记录，同建议不同内容返回 `40911` |
| `note` | very-long | 可空 | 确认备注 |

索引：`CARPAI_SC_ADVICE_UQ`（`adviceId` 唯一）、`CARPAI_SC_KEY_UQ`（`idempotencyKey` 唯一）、`CARPAI_SC_TIME`（`confirmedAt`）。
边界：确认只写本表 + `CarpaiSellerDataAudit(ADVICE_CONFIRMED)`；**不创建采购单、不创建调拨、不修改库存**。

## 5. P1b 信号与规则口径

### 5.1 输入信号（全部在 OFBiz 内只读汇总，不跨库）

| 信号 | 来源 | 缺失处理 |
|---|---|---|
| `unitsSold` / `orderCount` / `historyDays` | OFBiz 销售订单 `OrderHeader(orderTypeId='SALES_ORDER')` + `OrderItem`，排除已取消（`statusId` 含 `CANCELLED`），按 `orderDate` 落在回看窗口 | 无订单→`historyDays=0`、样本不足→`INSUFFICIENT_DATA` |
| `avgDailySales`（全窗口）/`recentAvgDailySales`（近 14 天）/`growthRate` | 由上述销量派生；`growthRate = (recentAvg − priorAvg) / priorAvg`，`priorAvg=0` 时为 `null` 并记假设 | 样本不足不计算 |
| `seasonalityIndex` | 近 12 个月按月销量与月均比；`historyDays<365` 时 `null` 并在 `assumptions` 标注“历史不足一年，未计入季节性” | 允许为空（不阻断） |
| `atpQty` / `onHandQty` | OFBiz `InventoryItem`（`facilityId=海外仓.facilityId`，`productId`）求和 | 无库存行→0（事实性 0） |
| `inTransitQty` | `CarpaiStockingInbound(statusId='OPEN')` 合计 | 无登记→0（`source="no_inbound_records"`） |
| `returnRate` | OFBiz 售后/退货实收：`CarpaiReturnReceiptItem`/`ReturnItem` 关联订单行数量 ÷ `unitsSold`；无退货→0 | 无销量→样本不足 |
| `unitSellingPrice` | 近 30 天订单行成交均价（无则取 `ProductPrice`/`CarpaiPriceTier` 基础价） | 无价格→缺口 `UNIT_PRICE` |
| `landedCostPerUnit` | 复用 §3 费率解析 + 订单行/目标市场计算（不依赖已有订单快照；按目标 `marketCode`+`channelCode=ALL` 解析） | 缺任一必需成本要素→缺口（对应 `RATE_MISSING` 等） |
| `leadTimeDays`/`transitDays`/`moq`/`safetyStockDays`/`reviewCycleDays` | `CarpaiStockingParam`（§4.2 优先级） | 缺失→缺口 `PARAM_MISSING`（必填） |
| `capitalCostRate` | `CarpaiStockingParam(CAPITAL_COST_RATE)` | 缺失→缺口 `PARAM_MISSING`（必填，不默认 0） |
| `warehouseFeePerUnitDay` | `CarpaiCostRate(WAREHOUSE)` 目标市场解析 | 缺失→缺口 `RATE_MISSING`（必填） |
| `firstLegPerUnit` | `CarpaiCostRate(FIRST_LEG)` 目标市场解析 | 缺失→缺口 `RATE_MISSING`（必填） |

`signalsHash` = sha256(规范化信号 JSON 按 key 排序) 前 32 位，写入 `signalsSnapshot` 并参与 `adviceKey`。

### 5.2 规则配置 `configJson`（版本 `2026-12-27.1` 默认值）

```json
{
  "minHistoryDays": 30,
  "minSampleOrders": 10,
  "trialMaxDailySales": 2,
  "trialMaxQty": 100,
  "trialDays": 14,
  "rangePct": 0.2,
  "minMarginRate": 0.15,
  "highTurnoverDays": 120,
  "negativeGrowthThreshold": -0.3,
  "weights": { "demand": 0.4, "margin": 0.3, "turnover": 0.2, "return": 0.1 }
}
```
规则阈值属平台默认配置（版本化，可激活新版本），不属“编造成本数据”；成本/交期/MOQ 等经营参数必须来自 `CarpaiCostRate`/`CarpaiStockingParam`，缺失即 `INSUFFICIENT_DATA`。

### 5.3 评估顺序与决策（可解释、可回测）

1. **数据充分性门禁**：`historyDays < minHistoryDays` 或 `orderCount < minSampleOrders` 或任一必填缺口（成本要素/汇率/HS/市场/`leadTimeDays`/`transitDays`/`moq`/`safetyStockDays`/`reviewCycleDays`/`capitalCostRate`/`warehouseFeePerUnitDay`/`firstLegPerUnit`/`unitSellingPrice`）→ `adviceType=INSUFFICIENT_DATA`，`gaps` 列出全部缺口，`reasons` 说明未通过的门禁，不输出数量区间。
2. **单件利润门禁**：`unitCost = landedCostPerUnit + warehouseFeePerUnitDay × holdingDays + capitalCostPerUnit`（`holdingDays = max(reviewCycleDays + transitDays, 1)`；`capitalCostPerUnit = landedCostPerUnit × capitalCostRate × holdingDays / 365`）；`unitMarginRate = (unitSellingPrice − unitCost) / unitSellingPrice`；`unitMarginRate ≤ 0` 或 `< minMarginRate` → `DO_NOT_STOCK`（理由含各成本项与阈值）。
3. **需求/周转门禁**：
   - `recentAvgDailySales <= trialMaxDailySales` 或 `historyDays < minHistoryDays × 2` → `TRIAL`（试销小批量）；
   - `growthRate != null && growthRate < negativeGrowthThreshold` 且 `turnoverDays > highTurnoverDays` → `DO_NOT_STOCK`；
   - 其余 → `STOCK`。
4. **数量公式**（`STOCK`/`TRIAL`）：
   - `safetyStock = ceil(avgDailySales × safetyStockDays)`；
   - `reorderPoint = ceil(avgDailySales × (leadTimeDays + transitDays) + safetyStock)`；
   - `targetStock = ceil(avgDailySales × (reviewCycleDays + leadTimeDays + transitDays) + safetyStock)`；
   - `netNeed = max(0, targetStock − atpQty − inTransitQty)`；
   - `roundUpMoq(x) = ceil(x / moq) × moq`；
   - `STOCK`：`qtyMin = roundUpMoq(max(netNeed × (1 − rangePct), moq))`，`qtyMax = roundUpMoq(netNeed × (1 + rangePct))`；`netNeed=0` 时 `qtyMin=qtyMax=0`（`reasons` 标注“库存已覆盖目标水位，无需补货”，`adviceType` 仍 `STOCK` 但数量 0 表示暂不补货；如规则需要可后续拆 `NO_ACTION`，本版不新增枚举）；
   - `TRIAL`：`qtyMin = moq`，`qtyMax = min(roundUpMoq(ceil(avgDailySales × trialDays)), trialMaxQty)`；若 `moq > trialMaxQty` 则 `qtyMin=qtyMax=trialMaxQty` 并在 `reasons` 标注 MOQ 超试销上限；
   - `reorderPoint` 仅 `STOCK` 输出；`TRIAL` 输出 `null` 并在假设中说明试销期按人工复核。
5. **评分**（0–100，`INSUFFICIENT_DATA` 为空）：`score = round(100 × (0.4×demandScore + 0.3×marginScore + 0.2×turnoverScore + 0.1×returnScore), 2)`，各分项归一化公式写入规则版本说明与 `reasons`（`demandScore = clamp(recentAvgDailySales / (trialMaxDailySales×5), 0, 1)`；`marginScore = clamp((unitMarginRate − minMarginRate) / (0.35 − minMarginRate), 0, 1)`；`turnoverScore = clamp(1 − turnoverDays / highTurnoverDays, 0, 1)`；`returnScore = clamp(1 − returnRate / 0.2, 0, 1)`；分母为 0 时该分项 0 并记假设）。
6. **假设与理由**：`reasons` 必须包含每个门禁的输入值、阈值、是否通过；`assumptions` 包含规则版本、参数命中范围与 `effectiveFrom`、汇率、季节性缺失说明、在途来源；保证同一输入+规则版本可重放出同一结果。
7. **回测**：脚本按指定历史 `asOfDate` 序列重放（只读，不写快照），输出每期 `adviceType`/数量区间与后续实际销量的命中统计（如 `stockoutDays`、`overstockQty`）、关键假设与缺口计数；回测输入缺失同样输出 `INSUFFICIENT_DATA`，不得补默认值。

## 6. API 契约

### 6.1 OFBiz REST（新增资源追加至 `plugins/carpai-erp-bridge/api/carpai.rest.xml`，servicedef 新建 `seller-profit-services.xml`，Groovy 新建 `CarpaiSellerProfitServices.groovy` / `CarpaiStockingServices.groovy`；同步追加 `contracts/openapi/sof-erp-commerce.yaml`）

响应统一为既有 OFBiz 信封 `{ code, message, httpResponseStatus, data }`；除 `auth="true"` 外写接口需校验 `userLogin` 存在并记录操作人。

**P1a（Task 5）**

| # | Method / Path | service | 请求 | 成功 `data` | 错误码 |
|---|---|---|---|---|---|
| P1 | `GET /rest/carpai/costs/rates` | `carpaiListCostRates` | query: `rateTypeId?`、`productId?`、`categoryCode?`、`marketCode?`、`channelCode?`、`asOf?`、`statusId?`、`currencyUomId?`、`limit?`(1–200, 默认 50) | `{rates:[CostRate], count}` | 40003 |
| P2 | `POST /rest/carpai/costs/rates` | `carpaiCreateCostRate` | body: `rateTypeId, scopeType, productId?, categoryCode?, marketCode?, channelCode?, hsCode?, calcMethod, unitAmount?, percentRate?, percentBase?, currencyUomId, effectiveFrom, effectiveTo?, sourceType, sourceRef?, note?` | `201/200 {rate, replayed}`（同 `rateKey` 同体 200） | 40003, 40910, 42248 |
| P3 | `POST /rest/carpai/costs/rates/{rateId}/disable` | `carpaiDisableCostRate` | body: `{note?}` | `200 {rateId, statusId:"INACTIVE"}`（重复停用幂等） | 40422, 40003 |
| P4 | `GET /rest/carpai/costs/fx-rates` | `carpaiListFxRates` | query: `fromCurrencyUomId?`、`toCurrencyUomId?`、`asOf?` | `{fxRates:[FxRate], count}` | 40003 |
| P5 | `POST /rest/carpai/costs/fx-rates` | `carpaiCreateFxRate` | body: `fromCurrencyUomId, toCurrencyUomId, conversionRate, effectiveFrom, effectiveTo?, sourceType, sourceRef?` | `201/200 {fxRate, replayed}` | 40003, 40910, 42248 |
| P6 | `POST /rest/carpai/margin/waterfall/compute` | `carpaiComputeMarginWaterfall` | body: `orderId` 或 `orderIds`(≤200)，`recalculate?`(默认 false) | `{snapshots:[LandedCost], completeCount, incompleteCount, gaps}` | 40003, 42249, 50001 |
| P7 | `GET /rest/carpai/margin/waterfall` | `carpaiQueryMarginWaterfall` | query: `orderId?`、`productId?`、`storeId?`、`from?`、`to?`、`statusId?`、`currencyUomId?`、`limit?`(1–200, 默认 50) | `{snapshots:[{...LandedCost, items:[LandedCostItem]}], count, gaps}` | 40003, 42249 |
| P8 | `GET /rest/carpai/margin/summary` | `carpaiGetMarginSummary` | query: `from`、`to`、`storeId?`、`groupBy?`(`day`/`product`/`category`/`channel`/`market`，默认 `day`)、`currencyUomId?` | `{range, groupBy, rows:[{bucket, currencyUomId, netRevenue, totalCost, grossProfit, grossMarginRate, lineCount, completeCount, incompleteCount}], gaps, coverage:{netRevenueCovered, netRevenueTotal, ratio}, scope_filter_applied}` | 40003, 42249 |
| P9 | `GET /rest/carpai/margin/gaps` | `carpaiListMarginGaps` | query: `productId?`、`marketCode?`、`channelCode?`、`asOf?` | `{gaps:[{componentTypeId, reason, scope}], resolved:[...]}` | 40003, 42249 |

**P1b（Task 6）**

| # | Method / Path | service | 请求 | 成功 `data` | 错误码 |
|---|---|---|---|---|---|
| S1 | `GET /rest/carpai/stocking/warehouses` | `carpaiListOverseasWarehouses` | query: `platformCode?`、`marketCode?`、`statusId?`、`limit?` | `{warehouses:[...], count}` | 40003 |
| S2 | `POST /rest/carpai/stocking/warehouses` | `carpaiCreateOverseasWarehouse` | body: `warehouseCode, warehouseName, warehouseType, platformCode, marketCode, countryCode, facilityId, sourceType, sourceRef?` | `201 {warehouse}` | 40003, 40910, 42250 |
| S3 | `GET /rest/carpai/stocking/params` | `carpaiListStockingParams` | query: `paramType?`、`warehouseId?`、`categoryCode?`、`productId?`、`asOf?` | `{params:[...], count}` | 40003 |
| S4 | `POST /rest/carpai/stocking/params` | `carpaiCreateStockingParam` | body: `paramType, scopeType, warehouseId?, categoryCode?, productId?, paramValue, effectiveFrom, effectiveTo?, sourceType, sourceRef?, note?` | `201/200 {param, replayed}` | 40003, 40910, 42250 |
| S5 | `GET /rest/carpai/stocking/inbounds` | `carpaiListStockingInbounds` | query: `warehouseId?`、`productId?`、`statusId?`、`limit?` | `{inbounds:[...], count}` | 40003 |
| S6 | `POST /rest/carpai/stocking/inbounds` | `carpaiCreateStockingInbound` | body: `requestId, warehouseId, productId, quantity, etaDate?, sourceType, sourceRef?` | `201/200 {inbound, replayed}` | 40003, 40901, 42250 |
| S7 | `GET /rest/carpai/stocking/rules` | `carpaiListStockingRules` | query: `statusId?`、`limit?` | `{rules:[...], count, activeRuleVersionId}` | 40003 |
| S8 | `POST /rest/carpai/stocking/rules` | `carpaiCreateStockingRule` | body: `ruleVersionId, name, effectiveFrom, effectiveTo?, configJson, note?` | `201 {rule}` | 40003, 40910, 42251 |
| S9 | `POST /rest/carpai/stocking/rules/{ruleVersionId}/activate` | `carpaiActivateStockingRule` | body: `{}` | `200 {ruleVersionId, statusId:"ACTIVE", retiredRuleVersionId?}` | 40427, 40911, 42251 |
| S10 | `POST /rest/carpai/stocking/advice/compute` | `carpaiComputeStockingAdvice` | body: `warehouseId` 或 `warehouseIds`(≤20)、`productIds?`(≤200) 或 `categoryCodes?`(≤4)、`asOfDate?`(默认当日)、`ruleVersionId?`(默认当前 ACTIVE) | `{batchId, ruleVersionId, asOfDate, advice:[...], counts:{STOCK, DO_NOT_STOCK, TRIAL, INSUFFICIENT_DATA}}` | 40003, 40424, 42251 |
| S11 | `GET /rest/carpai/stocking/advice` | `carpaiQueryStockingAdvice` | query: `warehouseId?`、`productId?`、`categoryCode?`、`marketCode?`、`adviceType?`、`batchId?`、`asOfDate?`、`latestOnly?`(默认 true)、`limit?`(1–200, 默认 50) | `{advice:[{...advice, confirmation?: StockingConfirmation}], count}` | 40003, 42251 |
| S12 | `POST /rest/carpai/stocking/advice/{adviceId}/confirm` | `carpaiConfirmStockingAdvice` | body: `decision, confirmedQtyMin?, confirmedQtyMax?, note?` | `201/200 {confirmation, replayed}` | 40003, 40426, 40911, 42252 |
| S13 | `GET /rest/carpai/stocking/advice/{adviceId}/confirmations` | `carpaiListStockingConfirmations` | path: `adviceId` | `{confirmations:[...], count}` | 40003, 40426 |

错误码映射见 §7（已登记至 `contracts/errors/error-codes.md` §2.6）。实现时 `check_consistency.py` 必须校验 REST↔servicedef↔Groovy↔错误码全通过。

### 6.2 Medusa Admin 代理与卖家工作台（`/admin/growth/*`，管理员会话鉴权）

沿用现有 `ofbiz-adapter` 客户端（`OFBIZ_REST_URL` + Basic 换 JWT）与 `modules/ofbiz-adapter` 调用 OFBiz；OFBiz 不可用统一返回 `50202`（代理回写失败/调用失败），不伪造数据。Admin 路由只透传白名单字段，操作人取管理员会话标识写入 `actor`。

- **P1a 路由**：`GET/POST /admin/growth/costs/rates`、`POST /admin/growth/costs/rates/[rateId]/disable`、`GET/POST /admin/growth/costs/fx-rates`、`POST /admin/growth/margin/compute`、`GET /admin/growth/margin/waterfall`、`GET /admin/growth/margin/summary`、`GET /admin/growth/margin/gaps`。
- **P1b 路由**：`GET/POST /admin/growth/stocking/warehouses`、`GET/POST /admin/growth/stocking/params`、`GET/POST /admin/growth/stocking/inbounds`、`GET/POST /admin/growth/stocking/rules`、`POST /admin/growth/stocking/rules/[ruleVersionId]/activate`、`GET /admin/growth/stocking/advice`、`POST /admin/growth/stocking/advice/compute`、`POST /admin/growth/stocking/advice/[adviceId]/confirm`。
- **工作台页面**：在既有 [src/admin/routes/growth/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/growth/page.tsx) 新增 Tab「利润与成本」（费率/汇率维护、缺口清单、瀑布与汇总查询）与「海外仓备货」（仓库/参数/在途维护、计算建议、查看理由/缺口、人工确认）；不新增独立登录入口，沿用统一登录管理员会话。

### 6.3 carpai-desk 只读契约（MCP 适配由 carpai-desk 侧实现，A9）

- **允许消费的只读接口（仅 GET）**：P1/P4/P7/P8/P9、S1/S3/S5/S7/S11/S13；写接口（POST）仅面向 Admin/服务令牌，不纳入 carpai-desk 只读清单。
- **只读 SQL 视图**（OFBiz `ofbiz` 库 `analytics` schema，新增文件 `plugins/carpai-erp/sql/analytics/50-seller-profit-stocking.sql`，仅授权既有 `carpai_ro` 角色，禁止开放 `public` 原表）：
  - `analytics.v_seller_cost_rate`（有效费率，含 scope/source/effective）
  - `analytics.v_seller_landed_cost`（订单行快照 + 状态/缺口/计算版本）
  - `analytics.v_seller_landed_cost_item`（要素明细）
  - `analytics.v_seller_stocking_advice_latest`（每仓×商品最新建议 + 确认状态/决策/数量）
  - `analytics.v_seller_stocking_confirmation`（确认记录）
- **接口契约核对记录**：Task 5/6 完成时在 `tasks.md` 记录 `margin_waterfall` / `stocking_advice` 字段与 carpai-desk 侧（`medusa_query`/`platform_metrics` 工具）的核对结果；本仓不修改 carpai-desk 仓库。

## 7. 错误码（已登记至 `contracts/errors/error-codes.md` §2.6）

| HTTP | code | 场景 | 触发端 |
|---|---|---|---|
| 400 | `40003` | 参数非法（复用既有码） | 双方 |
| 404 | `40422` | 成本要素费率（`CarpaiCostRate`）不存在 | OFBiz |
| 404 | `40423` | 落地成本快照/利润瀑布（`CarpaiLandedCost`）不存在 | OFBiz |
| 404 | `40424` | 海外仓（`CarpaiOverseasWarehouse`）不存在 | OFBiz |
| 404 | `40425` | 备货参数（`CarpaiStockingParam`）不存在 | OFBiz |
| 404 | `40426` | 备货建议（`CarpaiStockingAdvice`）不存在 | OFBiz |
| 404 | `40427` | 备货规则版本（`CarpaiStockingRule`）不存在 | OFBiz |
| 409 | `40910` | 成本费率/汇率/备货参数/规则/海外仓幂等键或唯一键冲突（同键不同体或编码重复） | OFBiz |
| 409 | `40911` | 备货规则激活冲突或备货建议重复确认冲突（同建议不同确认内容；并发确认时获胜行决策/数量不同） | OFBiz |
| 409 | `40912` | 合规规则同 `ruleCode+version` 并发创建冲突（合规域错误码，备货映射仅引用） | OFBiz |
| 422 | `42248` | 成本要素费率/汇率参数非法（类型/范围/计算方式/基数/币种/生效区间/数值越界） | OFBiz |
| 422 | `42249` | 利润瀑布计算或查询参数非法（订单行不存在/期间倒置/窗口超长/聚合维度非法/币种不支持） | OFBiz |
| 422 | `42250` | 海外仓/备货参数/在途登记参数非法（类型/范围/平台/数值/生效区间非法） | OFBiz |
| 422 | `42251` | 备货建议计算或查询参数非法（范围超限/规则未激活/期间或基准日非法） | OFBiz |
| 422 | `42252` | 备货人工确认参数非法（decision 非法/调整数量缺失或为负/min>max） | OFBiz |
| 500 | `50001` | 未捕获异常（复用既有码） | 双方 |
| 502 | `50202` | Medusa 代理调用 OFBiz 失败（复用既有码） | Medusa |

> 缺参数/缺费率不返回 4xx：利润瀑布返回 `INCOMPLETE` + `missingComponents`，备货返回 `INSUFFICIENT_DATA` + `gaps`，由查询方按缺口清单补参数。

> **并发同键语义（R2，2026-12-28）**：成本费率（`CARPAI_CR_KEY_UQ`）、备货参数（`CARPAI_SP_KEY_UQ`）、备货确认（`CARPAI_SC_ADVICE_UQ`/`CARPAI_SC_KEY_UQ`）与合规规则（`CARPAI_COMP_RULE_KEY_UQ`/`CARPAI_COMP_RULE_CODE_UQ`）的「先查后写」在真实并发下被唯一索引拒绝时，服务端捕获 `23505/1062` 等唯一冲突 → 回滚已被 PG 中止的事务 → 按自然键回读获胜行：同体返回 `200 {…, replayed:true}`，异体返回 `409/40910`（备货确认决策或数量冲突为 `40911`，合规 `ruleCode+version` 为 `40912`）。失败方不再收到 `500/50001`；非唯一类异常（NOT NULL/FK/CHECK）不纳入该恢复分支。

## 8. 测试与验收映射

| 验收/测试要求 | 用例/证据 |
|---|---|
| TR-5.1 表驱动单测（要素/缺数/币种精度/幂等重算） | Groovy Spock/JUnit（`src/test/groovy/.../CarpaiSellerProfitServicesTests.groovy`）：9 要素两种 `calcMethod`、`FIXED_PER_UNIT`/`PERCENT` 基数、HALF_UP 2 位与 6 位毛利率边界、跨币种汇率缺失、8 要素缺一 `INCOMPLETE`、同 `rateKey` 重放/冲突 `40910`、同订单行重复 compute 幂等、`recalculate` 递增 revision |
| TR-5.2 隔离数据集冒烟勾稽 | `plugins/carpai-erp-bridge/smoke/seller-profit-smoke.cjs`：隔离订单行+费率+汇率→compute→`Σ明细金额 == totalCost`、`Σ行 grossProfit == Σ行 netRevenue − Σ行 totalCost`（零容差）、聚合 summary 与明细勾稽、缺数负例返回缺口清单；fixture 费率标记 `sourceType=FIXTURE`，测试结束清理 |
| TR-5.3 契约一致性/编译/错误码 | `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py`、Groovy 编译/CodeNarc、`python scripts/ci/secret_scan.py`、OpenAPI 追加 P1–P9 后校验 |
| AC-D4 来源可追溯 | 每条快照明细带 `rateId/rateKey/sourceType/sourceRef/fxRate/effectiveFrom` 快照；查询接口返回 `items` 与 `gaps` |
| TR-6.1 规则单测（建议类型/缺数/极值/阈值边界） | `CarpaiStockingServicesTests.groovy`：`STOCK`/`DO_NOT_STOCK`/`TRIAL`/`INSUFFICIENT_DATA` 四类；缺仓储费/头程/MOQ/交期/资金成本→缺口清单；`minHistoryDays`/`minSampleOrders` 边界；负毛利、高周转负增长、MOQ 取整、试销上限、季节性缺失假设、确定性重放同 `adviceKey` |
| TR-6.2 回测/确认记录/只读边界 | `plugins/carpai-erp-bridge/smoke/stocking-backtest.cjs`（只读、可重放、输出假设与命中统计）；确认接口幂等与冲突 `40911`；只读边界检查：确认前后 `PURCHASE_ORDER`/`OrderHeader`/`InventoryItem`/`CarpaiInventoryTransfer` 行数不变 |
| TR-6.3 carpai-desk 接口核对 | `tasks.md` 记录只读 GET 清单、字段核对与只读视图授权验证（`carpai_ro` 仅能读 `analytics` 视图） |
| AC-D5 首批品类/海外仓 | 种子示例（可选、标记 `FIXTURE`/`MANUAL`）：四类品类编码、平台生态海外仓样例（阿里/字节/eBay 类型），仓储费/头程报价**不预置真实值**，由测试/管理员显式维护 |
| AC-D8 质量门禁 | 单测、冒烟、`tsc --noEmit`（Medusa 改动文件）、ESLint、`check_consistency.py`、`secret_scan.py`、独立评审 |

## 9. 与既有模块的关系与回归边界

- 不修改 `CarpaiProductCost`、价格守卫、订单创建、库存扣减、售后退货、结算对账、P0 growth 表结构；仅新增实体/服务/路由/Tab。
- `real_gross_margin` 由 `unavailable` 变为按 §3.4 输出；其余 9 个 P0 指标、阈值接口、归因接口行为不变（回归单测）。
- OFBiz `--load-data readers=seed,seed-initial,ext` 后新实体表存在；新增种子（FacilityType `CARPAI_WH_OVERSEAS`、可选规则版本 `2026-12-27.1` 为 `DRAFT`）在 ext reader，不混入生产 seed 数据；无真实仓储费/头程值种子。
- 并行会话未提交改动文件（`entitymodel.xml`、`carpai.rest.xml`、`sof-erp-commerce.yaml`、`servicedef` 等）仅追加，不重排/回滚。

## 10. 实施拆分（已确认，Task 5/6 已实施）

**Task 5（P1a）**
1. 实体与种子：`CarpaiCostRate`/`CarpaiFxRate`/`CarpaiLandedCost`/`CarpaiLandedCostItem`/`CarpaiSellerDataAudit`、FacilityType `CARPAI_WH_OVERSEAS`（仅类型，仓库由用户/管理员维护）。
2. OFBiz 服务与 REST：`CarpaiSellerProfitServices.groovy`、`seller-profit-services.xml`、`carpai.rest.xml` 追加 P1–P9、`sof-erp-commerce.yaml` 追加路径/错误示例、错误码 §2.6 实装。
3. 计算与查询逻辑：费率解析、利润瀑布、幂等快照、聚合与缺口、审计。
4. Medusa：`ofbiz-adapter` 只读调用 + `/admin/growth/costs/*`、`/admin/growth/margin/*` 代理；`lib/seller/metrics.ts` 接入 `real_gross_margin`（含 OFBiz 不可达降级）；growth 页面「利润与成本」Tab。
5. 测试与冒烟：Groovy 单测、`seller-profit-smoke.cjs`、Medusa 指标单测扩展、门禁全跑与证据回填。

**Task 6（P1b，依赖 Task 5 费率/汇率/缺口能力）**
1. 实体与种子：`CarpaiOverseasWarehouse`/`CarpaiStockingParam`/`CarpaiStockingInbound`/`CarpaiStockingRule`/`CarpaiStockingAdvice`/`CarpaiStockingConfirmation`、规则版本 `2026-12-27.1`（DRAFT）。
2. OFBiz 服务与 REST：`CarpaiStockingServices.groovy`、`seller-stocking-services.xml`、S1–S13、OpenAPI 追加、错误码实装。
3. 信号汇总与规则引擎：§5 口径、确定性 `signalsHash`/`adviceKey`、缺口清单、人工确认只写决策表。
4. Medusa：`/admin/growth/stocking/*` 代理 + growth 页面「海外仓备货」Tab。
5. 只读视图：`plugins/carpai-erp/sql/analytics/50-seller-profit-stocking.sql` 并验证 `carpai_ro` 授权。
6. 测试与回测：Groovy 单测、`stocking-backtest.cjs`、只读边界检查、契约核对记录、门禁与评审证据。

## 11. 待用户确认的假设（进入实现前）

- **A11 关税与申报口径**：本设计按 `HS 编码 × 市场` 的 `PERCENT(DECLARED_VALUE)` 或 `FIXED_PER_UNIT` 建模，`DECLARED_VALUE = 采购成本 + 头程`（CIF 简化，不含保险/增值税/退税）；如需含增值税/退税或按 FOB 口径，需在 `CarpaiCostRate` 增加申报口径字段/新要素后再实现。HS 编码来源为 `GoodIdentification(HS_CODE)` 或费率行按品类缺省。
- **A12 币种与汇率**：成本费率按各自币种维护，跨币种依赖人工维护 `CarpaiFxRate`；不接入外部实时汇率，缺汇率输出缺口而非默认 1.0。
- **A13 首批品类编码**：`CONNECTED_VEHICLE`/`DRONE`/`UGV`/`TEXTILE` 与市场 `US`/`EU`/`GB`/`JP`/`SEA`/`ME` 作为枚举值域；如商品主数据已有既定品类编码，实施时以既有编码映射为准并在本文回填。
- **A14 备货规则默认版本（已确认）**：`2026-12-27.1` 以 `DRAFT` 种子提供，不随实现自动激活，由管理员通过 S9 显式激活并写 `RULE_ACTIVATED`/`RULE_RETIRED` 审计留痕。
- **A15 资金成本与仓储费**：`CAPITAL_COST_RATE` 放 `CarpaiStockingParam`，仓储费 `WAREHOUSE`/头程 `FIRST_LEG` 复用 `CarpaiCostRate`；均无平台默认值。
