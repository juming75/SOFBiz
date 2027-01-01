# SOFBiz 经销商模式（DEALER）业态差异与模块裁剪矩阵

> 版本：v1.0（统一发布稿）
> 发布日期：2026-12-28
> 状态：**架构口径发布，待 TCB/业务负责人签字后成为治理基线**；签字前作为产品、研发、交付的统一设计口径执行。本文件由 AI 辅助整理，不构成已批准记录（批准栏见 §10）。
> 适用范围：SOFBiz 平台工厂业态与经销商业态的模式划分、OFBiz 裁剪边界、三种交付形态、外部进销存适配、准入缺口台账。
> 关联文件：[ofbiz-medusa-platform-plan.md](./ofbiz-medusa-platform-plan.md)、[m1-data-model-fields.md](./m1-data-model-fields.md)、[../audit/2026-12-26-warehouse-pricing.md](../audit/2026-12-26-warehouse-pricing.md)、[../../contracts/errors/error-codes.md](../../contracts/errors/error-codes.md)。

---

## 0. 状态图例与阅读方式

| 标记 | 含义 |
|---|---|
| ✅ | 已落地：代码存在且有实机冒烟/单测/契约证据（注意多数仅为**单实例演示级**，不等于生产就绪） |
| 🟡 | 部分落地/有条件通过：主链路已通，但存在登记在案的残余项或仅单商户模式验证 |
| ⬜ | 待建：本矩阵发布后需立项、走契约与错误码流程的能力 |
| ➖ | 经销商模式关闭/不适用 |

- 本文所有"现状"均以 2026-12-28 仓库 `main` 工作区为准；审计报告是**时点证据**，后续修复以其 §15/§16 回填与最新代码为准，历史结论原文不回改。
- 所有文件链接为仓库内相对路径，可在 Git 托管端或本地 Markdown 预览中直接点击。

---

## 1. 术语统一（"经销商"为正式模式名）

1. **经销商模式（`DEALER`）**：指买断商品、持有库存、赚取进销差价，并可能有简单加工/组套、多渠道分销、海外仓备货的贸易型主体。即日常语言中的"批发商/批发商零售/商户销售/卖家"。
2. **工厂模式（`FACTORY`）**：制造型主体（纸箱厂、线缆厂、传感器厂等），使用含 BOM/MRP/工单/工艺/质检/生产成本的全量 OFBiz。
3. **采购商/消费者（`BUYER`）**：平台买家角色，只使用独立站与自助能力，不持有 ERP 后台。
4. 历史文档中的"钢材**批发**与零售"（[蓝图 §范围](./ofbiz-medusa-platform-plan.md#L3)、[M1 字段清单 §6](./m1-data-model-fields.md#L166)）是**行业业态与字段口径描述，继续保留**；产品形态、租户模式、合同与配置项中**统一使用"经销商（DEALER）"**，不再新造"批发商模式"。
5. "裁剪版 ERP"不是新系统，而是 **OFBiz 同一主干的角色化启用形态**：保留进销存、成本、结算与平台对接，关闭制造与人力等域（见 §4、§6）。

### 1.1 两个正交维度，禁止混用

| 维度 | 取值 | 说明 |
|---|---|---|
| 主体角色模式 `tenantMode`（**目标态配置，当前代码不存在，见 §6**） | `FACTORY` / `DEALER` | 决定功能域、菜单、权限组、种子模板与守卫口径 |
| 经销商交付形态 `dealerDeployment`（目标态） | `MULTI_TENANT`（A 平台多租户）/ `STANDALONE_TRIM`（B 裁剪发行独立部署）/ `EXTERNAL_ERP`（C 外部进销存适配） | 仅在 `DEALER` 下有意义，决定库存/成本/财务权威位置与部署拓扑 |

---

## 2. 一句话架构公式与不可动摇的边界

- **工厂**：`SOFBiz = OFBiz 全量 ERP（制造 + 进销存 + 成本财务） + Medusa 交易层 + CarpAI 分析/接口`。
- **经销商（A/B）**：`SOFBiz = OFBiz 裁剪版 ERP（进销存 + 成本 + 结算，关闭制造/人力） + Medusa 交易层 + growth/seller 经营决策 + CarpAI 接口`。
- **经销商（C，已有进销存的大商户）**：`SOFBiz = 外部进销存/ERP（库存、成本、采购、实物仓权威） + OFBiz 最小平台账本（渠道库存分配桶 + 平台订单 + 结算对账） + Medusa 交易层 + 适配层`。

延续[蓝图 §1、§8](./ofbiz-medusa-platform-plan.md#L12-L14)冻结的硬规则，经销商模式**不例外**：

1. **OFBiz 是库存事务、成本、结算/对账的权威（模式 C 下实物账权威外移，但渠道可售分配桶与平台结算仍在 OFBiz，见 §7）**；
2. **Medusa 不写库存、不记总账**——"给经销商去掉 OFBiz、只用 Medusa"不在可选方案内，除非另走架构变更评审修改该边界；
3. 跨系统只走 API/事件，不共享数据库写入；所有写接口必须幂等、有对账兜底；
4. **"关闭功能"必须是服务端强制（权限 + 模式守卫 fail-closed），不能只靠前端隐藏菜单**；
5. 裁剪**不删库表、不删主干组件源码**，保证升级漂移可控、审计可追溯；
6. 新增/变更错误码必须先登记 [contracts/errors/error-codes.md](../../contracts/errors/error-codes.md)，契约先行（[contracts/mappings/](../../contracts/mappings/)）。

---

## 3. 工厂业态 vs 经销商业态：业务差异总览

| 比较项 | 工厂（FACTORY） | 经销商（DEALER） |
|---|---|---|
| 价值流 | 采购原料 → 生产加工 → 成品销售 | 采购成品 → 仓储/分拣/组套 → 多渠道销售（可能有简单加工） |
| 核心库存形态 | 原料仓 RAW、半成品仓 WIP、成品仓 FG、商品仓镜像 GW、售后仓 AS | 商品仓/批次仓、在途仓、海外仓、售后仓；**RAW/WIP/FG 工厂语义默认隐藏**（钢材开平、纺织裁剪等轻加工例外） |
| 成本模型 | 材料 + 工时 + 制造费用 + 成本卷积 + 差异分析（M5） | **进货价 + 落地费用（物流/资金/人工/其他）+ 批次/加权成本 + 利润瀑布**；不做工单成本卷积 |
| 加工 | BOM、工艺路线、MRP、生产工单、报工、质检、成材率 | 仅按需启用**轻量加工/组装单**（开平纵剪、贴标、套装组合），不上 MRP/工艺路线（⬜ 待建） |
| 价格重点 | 铜价/钢价联动、面积计价、加工费、报价审批 | 协议户/等级价、阶梯价、**锁价时效**、低于进货价守卫与人工例外审批、渠道价差 |
| 销售渠道 | 独立站 B2B 为主、直播可选 | 独立站 + **多渠道平台分销（Channel Hub）+ 直播 + 海外仓备货**，渠道库存分配与对账是刚需 |
| 结算 | 平台统一收款 + 内部结算（A 模式）、发票/应收应付/总账 | 同左；大经销商可能保留外部财务/开票系统，OFBiz 退为平台结算与对账账本 |
| 分析重点（carpai-desk / seller） | 工单达成、MRP 缺料、良率、材料价差 | 库存周转/库龄/缺货、利润瀑布、海外仓备货、应收/账期、卖家健康度、合规门禁 |
| 典型主体 | 纸箱厂、线缆厂、传感器厂、钢材加工厂 | 钢材贸易商、纺织布匹/成衣批发商、无人机/无人车/车联网配件经销商、跨境卖家、园区连锁商户 |
| OFBiz 启用组件（见 [applications/component-load.xml](../../applications/component-load.xml)） | datamodel/party/securityext/content/workeffort/product/**manufacturing**/accounting/humanres/order/marketing/commonext 全量 | 默认加载全部组件保证依赖完整，但**通过权限组 + 菜单 + 服务守卫关闭 manufacturing/humanres 等域**；B 形态可评估定制 `component-load` 物理排除（见 §6.1） |

> 行业字段口径不因模式改名而变化：钢材的理计/实重、磅差、炉号、质保书、锁价仍按 [M1 §6](./m1-data-model-fields.md#L166-L200) 建模；纺织缸号/批次、车联网与无人机品类沿用既有种子与 seller 品类码。

---

## 4. 模块裁剪矩阵（权威总表）

> 落点缩写：**ERP** = OFBiz（`plugins/carpai-erp` 实体/种子 + `plugins/carpai-erp-bridge` 服务/REST，前缀 `/rest/carpai`）；**MED** = Medusa（`medusa/apps/backend`）；**SF** = Storefront。
> A/B 列合并表示经销商裁剪版（多租户或独立裁剪发行）；C 列为外部进销存适配形态。

### 4.1 主数据、客商与商品

| 能力 | 实际落点（证据） | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 商品/SKU/规格/单位换算/特征 | OFBiz `product` 组件 + `ProductFeature/ProductAttribute/UomConversion`；M1 四业态字段清单 | ✅ | ✅ 启用，品类模板换经销商品类，BOM/工艺字段不必填 | 主数据权威按客户现状二选一（外部→ERP 镜像，或平台建档下发），写入适配契约 | 🟡 四业态 54 商品种子已建（[M1](./m1-data-model-fields.md)）；**经销商专用品类/单据模板 ⬜** |
| 多仓/货位/批次（炉号、缸号、序列号） | `Facility/FacilityLocation/InventoryItem.lotId`；库存服务在 [applications/product/servicedef/services_facility.xml](../../applications/product/servicedef/services_facility.xml)（本 trunk **无独立 facility 组件**）；自定义仓型种子 `CARPAI_WH_RAW/WIP/FG/AS/GOODS` | ✅ | ✅ 核心；仓型展示重映射为商品仓/批次仓/在途仓/售后仓/海外仓 | 实物仓主数据外部权威，OFBiz 保留渠道分配桶所需逻辑仓 | 🟡 种子与映射为工厂语义；店铺→仓映射集中在 `ALLOCATION_FACILITIES` 硬编码（审计 F6），**配置化与经销商仓型模板 ⬜** |
| 主体/客户/供应商 | `party` 组件；MED [store-profile](../../medusa/apps/backend/src/modules/store-profile/service.ts)（店铺↔OFBiz Party/Facility） | ✅ | ✅ | 客商可由外部 ERP 权威，OFBiz 保留平台 Party 映射 | ✅ 店铺映射已建；多主体映射治理见 §6.4 |
| 价格体系：等级价/阶梯价/锁价 | `ProductPrice`（`productStoreGroupId`）、`CarpaiPriceTier`、`CarpaiPriceLock`（[entitymodel.xml](../../plugins/carpai-erp/entitydef/entitymodel.xml)） | ✅ | ✅ 核心（协议户价/零售/锁价时效） | 平台渠道价仍在 OFBiz/MED，外部价目表周期同步 | 🟡 价格用途复用 `PURCHASE`、同步仅 `variants[0]`（审计 F6 残余），用途拆分与全变体同步 ⬜ |

### 4.2 采购、进货成本与利润

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 采购订单/供应商/到货 | OFBiz `order` 组件采购单能力 | ✅ 原料采购 | ✅ **"进"的核心**：成品采购入库、在途登记 | ✖ 实物采购在外部进销存执行，OFBiz 可只存平台渠道采购/结算数据 | 🟡 OFBiz 原生采购能力可用；**经销商采购流程模板与采购单→成本自动回填 ⬜** |
| 进货价/落地成本 | 实体 `CarpaiProductCost`（产品价 + 物流/资金/人工/其他，服务端计算 `landedCost`）、`CarpaiCostRate`、`CarpaiFxRate`、`CarpaiLandedCost(+Item)`；服务 `carpaiGetProductCost/carpaiUpdateProductCost`；REST `GET/PUT /costs/{productId}`（[carpai.rest.xml](../../plugins/carpai-erp-bridge/api/carpai.rest.xml#L133-L138)） | ✅ | ✅ **核心** | 成本要素可外部权威；OFBiz 保留平台费用、汇率与结算口径 | 🟡 审计 F3 已闭环（22 项冒烟），但**成本组件手工维护、无采购单自动回填**；`ofbiz-sync` 未把进货价写入 MED 商品元数据 |
| 利润瀑布/毛利/缺口清单 | REST `/margin/waterfall/compute`、`/margin/waterfall`、`/margin/summary`、`/margin/gaps`；Groovy `CarpaiSellerProfitServices/SellerProfitResolver/SellerProfitSupport`；MED [lib/seller/profit-proxy.ts](../../medusa/apps/backend/src/lib/seller/profit-proxy.ts)、`/admin/growth/costs/*`、`/admin/growth/margin/*`；契约 [seller-profit-stocking.md](../../contracts/mappings/seller-profit-stocking.md) | 🟡 | ✅ 经销商主打 | 取数经适配器切到外部成本/库存（⬜） | ✅ 单商户演示级；缺费率/参数返回 `INCOMPLETE/INSUFFICIENT_DATA` 缺口清单而非报错；错误码 40422/40423/40910/42248/42249（[错误码 §2.6](../../contracts/errors/error-codes.md#L153-L171)） |

### 4.3 库存、仓储作业与渠道分配

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 库存查询/ATP | `carpaiGetInventory` → `GET /inventory/{productId}`；MED `ofbiz-adapter` + `jobs/ofbiz-sync.ts`（仅统计可售仓 FG/GW，写 `metadata.ofbiz_atp_by_facility` 分仓明细） | ✅ | ✅ | OFBiz 渠道桶 ATP + 外部实物 ATP 双口径，适配层合并 | 🟡 快照为同步缓存，非实时强一致；生产多实例需 Redis/频率与对账 |
| 仓间调拨 | 实体 `CarpaiInventoryTransfer`；`carpaiTransferInventory`（事务 + `requestId` 幂等 + 源仓 ATP 校验 + advisory lock）；`POST /inventory/transfer`；MED `POST /admin/erp/inventory/allocate`（先 ERP 划拨再绝对对齐 MED 库存）；纯函数 `lib/inventory-allocation.ts` | ✅ | ✅ 核心（总仓→门店仓/海外仓/平台商品仓） | 调拨在外部 WMS 执行；OFBiz 仅渠道桶分配/释放 | ✅ 审计 F1 已闭环，实机 22/22 + Medusa 5/5；错误码 40412/42231/42232/40901 |
| 销售出库硬扣减 | `carpaiCreateOrder` 同事务调用 `deductSalesInventoryForOrder`；实体 `CarpaiSalesDeduction(+Item)`，`orderId` 唯一索引；优先 GW 商品仓、不足由 FG 补扣并记 `fallback*`；短缺只登记 `OrderAttribute(CARPAI_INVENTORY_SHORTAGE)` 不产生负库存；`POST /orders/{id}/inventory-deduct`、`GET /orders/{id}/inventory-deduction` | ✅ | ✅ **核心（防超卖）** | 两种口径：①平台订单回写 OFBiz 并扣渠道桶（默认）；②外部为库存权威时下单预占外部库存、OFBiz 转镜像/对账模式——**切换开关与适配器 ⬜** | ✅ 审计 §16 实机 12/12；残余：无人工冲销管理页、未做多实例/大批量压测 |
| 渠道库存分配桶/释放/对账 | 实体 `CarpaiChannelAllocation(+Entry)`；`/channels/{channelCode}/allocations`、`.../release`、`/channels/{channelCode}/inventory/{productId}`、`/channels/{channelCode}/reconcile`；MED [channel-hub 模块](../../medusa/apps/backend/src/modules/channel-hub)；契约 [multi-channel.md](../../contracts/mappings/multi-channel.md) | ✅ | ✅ 多平台分销刚需 | ✅ **OFBiz 在形态 C 下必须保留的最小库存控制面** | 🟡 控制面与契约已建；真实平台接口无凭据时保持 `blocked`，禁止伪造联调；合规门禁错误码见 [错误码 §2.4](../../contracts/errors/error-codes.md#L122-L141) |
| 盘点 | OFBiz 原生盘点/库存差异能力（`product` 组件库存服务与屏幕） | ✅ | 🟡 可用但无经销商盘点单/差异审批专项 UI 与冒烟 | 外部 WMS 权威，盘点结果同步 OFBiz | ⬜ 经销商盘点作业模板、差异审批留痕待补 |
| 海外仓与备货决策 | `CarpaiOverseasWarehouse`、`CarpaiStockingParam/Inbound/Rule/Advice/Confirmation`；`/stocking/*`；MED `/admin/growth/stocking/*` 与 [lib/seller/stocking-proxy.ts](../../medusa/apps/backend/src/lib/seller/stocking-proxy.ts)；契约 [seller-profit-stocking.md](../../contracts/mappings/seller-profit-stocking.md) | ➖/可选 | ✅ 跨境经销商主打 | 海外仓实物可在外部/平台仓，参数与建议可对接外部 | ✅ 默认规则 DRAFT，需管理员显式激活才参与计算；错误码 40424–40427/40910/40911/42250–42252 |

### 4.4 交易、订单与售后

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 商品展示/购物车/结账/支付 | Medusa 2.23 + Next.js 独立站（[蓝图 §3](./ofbiz-medusa-platform-plan.md#L27-L39)） | ✅ | ✅ | ✅ | ✅ 结账全链路与 order.placed 归因桥接已验证 |
| 店铺归属/拆单/结算单 | MED `store-profile`、`settlement`（`order_store_split`、`settlement_statement`）、`order-attribution`、直播归因桥 | ✅ | ✅ 多商户/多店必需 | ✅ | 🟡 平台统一收款与内部结算已建模；多商户真实分账/账期结算产品化待补 |
| OFBiz 销售订单/渠道短键 | 复用 `OrderHeader/OrderItem`；`externalId` 限 varchar(20)，渠道单号走 `M/L + sha256 前 19 位` 或 `SD/SS+base36` 短键 | ✅ | ✅ | ✅ 平台订单账本保留 | ✅ 约束与冒烟已固化（见项目教训） |
| 售后登记与状态回传 | MED `/store/erp/after-sales`、Admin 售后编排、`erp_after_sales_case`；ERP `CarpaiAfterSaleLink`、`carpaiCreateAfterSale/GetAfterSale/UpdateAfterSaleStatus`、`/after-sales*` | ✅ | ✅ | 售后工单可在外部系统，状态经适配回传 | ✅ 登记/状态链路已通 |
| 退货收货与库存回补 | 实体 `CarpaiReturnReceipt(+Item)`；`carpaiReceiveReturn`（`requestId` 幂等、超收校验、商品仓 -N/售后仓 +N、回写 `ReturnItem.receivedQuantity`）；`POST /after-sales/{id}/receive`；MED `POST /admin/erp/after-sales/{id}/receive` + `lib/return-receipt.ts` | ✅ | ✅ | 实物退货入库在外部 WMS，回传收货结果触发渠道桶释放/退款 | ✅ 审计 F2 闭环：ERP 22/22、Medusa 8/8、单测 5/5；错误码 42233。**触发入口为 Admin 编排端点**（Medusa 原生收货工作流不发事件），自动事件化 ⬜ |
| 直播频道（可选） | ERP `CarpaiLive*` 实体与 `/live/*` 服务；MED `live-attribution`、`/admin/live/*` 多店守卫；SF `/live` 与数字人/双通道语音 | 可选 | 可选（直播带货经销商） | 同左，库存口径遵循形态 C 切换 | 🟡 单店演示/本地验证通过，T30 评审 CONDITIONAL PASS；直播配额仍为独立计数，**未接入真实库存**；生产多店需 O-1~O-4 前置 |

### 4.5 价格守卫、合规与经营决策

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 低于进货价守卫/例外审批 | `CarpaiPriceException/CarpaiPriceAudit`；`carpaiEvaluatePrice/carpaiRequestPriceException/carpaiApprovePriceException`（审批角色 `CARPAI_PRC_APPROVER/FULLADMIN`，状态机 REQUESTED→APPROVED/REJECTED）；`/prices/guard`、`/prices/exceptions*`；MED `lib/pricing-guard.ts` + `/admin/erp/pricing/*`；直播挂车价已接入 | ✅ | ✅ **经销商核心风控**（防止亏损倾销、审批留痕） | 可与外部审批流并存，但平台渠道最低价底线建议在平台侧 fail-closed | ✅ 审计 F3 冒烟通过；错误码 40304/40413/40414/40906/42235/42236/42237 |
| 合规知识库与门禁 | ERP `CarpaiComplianceRule/Evidence/GateCheck` + `/compliance/*`；MED `/admin/growth/compliance/*`、[lib/seller/compliance-proxy.ts](../../medusa/apps/backend/src/lib/seller/compliance-proxy.ts)、`channel-hub/compliance-gate.ts`；契约 [seller-compliance.md](../../contracts/mappings/seller-compliance.md) | 可选 | ✅ 跨境/多平台经销商刚需 | 同左；外部平台合规状态可经适配器汇入 | ✅ 默认 WARN 不阻断、未复核不视为通过；错误码 40428/40912/42253 与 Channel Hub `COMPLIANCE_CONTEXT_*`（[§2.7/§2.4](../../contracts/errors/error-codes.md#L173-L181)） |
| 卖家健康度/周度诊断 | MED [lib/seller/health.ts](../../medusa/apps/backend/src/lib/seller/health.ts)（7 维纯函数，权重合计 1.0，缺失标 `unavailable/degraded/blocked`）、`/admin/growth/health*`；契约 [seller-health.md](../../contracts/mappings/seller-health.md) | 🟡 | ✅ 主打 | 指标可来自外部适配 | ✅ Task10 评审 CONDITIONAL PASS；`review-governance.ts` 复核人取服务端会话；无新增错误码 |
| 增长中台（SEO/内容/RFQ/切片/埋点/AI 助手） | MED `growth` 模块与 `/store/growth/*`、`/admin/growth/*`；SF 增长页面；契约 [growth.md](../../contracts/mappings/growth.md) | ✅ | ✅ | ✅ | 🟡 独立评审 CONDITIONAL PASS：限流需迁 Redis、RFQ 状态/备注原子化、sitemap 分页、OFBiz 令牌自动续期、压测与 CI 实跑为生产前置 |
| 归因与指标语义层 | MED [lib/seller/metrics.ts](../../medusa/apps/backend/src/lib/seller/metrics.ts)、`attribution-sync.ts`；`/store/growth/events`、`/identity/link` | ✅ | ✅ | 外部订单/流量可经适配器入语义层 | 🟡 错误码 40421/42246/42247/50204；scope 行级隔离见 §4.7 |

### 4.6 财务、结算与对账

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 发票/应收应付/总账/成本会计 | OFBiz `accounting` 组件（`services_invoice/ledger/payment`、`services_cost` 等） | ✅ 全量（含生产成本核算） | 🟡 **保留 AR/AP、发票、收款、对账与简化科目；总账深度按经销商主体配置，税务/发票合规不得裁剪** | 外部财务/开票系统为权威；OFBiz 仅保留平台结算相关科目与对账凭证 | 🟡 尚无经销商简化科目表/开局模板（⬜）；等保与财务数据隔离按主体 scope 控制 |
| 平台统一收款/内部结算 | MED `settlement`：`settlement_statement`、`order_store_split`；蓝图 §1 A 模式 | ✅ | ✅ 平台型经销商/入驻商户必需 | ✅ 平台侧仍需结算账本 | 🟡 结算单与拆分行已建表与服务；真实分账、账期、发票联动产品化待补 |
| 日对账快照 | `carpaiGetDailyReconciliationSnapshot` → `GET /reconciliation/daily`；渠道 `/channels/{code}/reconcile` | ✅ | ✅ 核心 | ✅ 必须覆盖"外部账 ↔ OFBiz 渠道桶 ↔ Medusa 订单"三方对账 | 🟡 日对账差异 0 验证沿用**隔离可重复合成数据集**口径，不承诺历史脏数据为 0；三方对账适配器 ⬜ |

### 4.7 身份、租户隔离与安全

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状与残余 |
|---|---|---|---|---|---|
| 统一登录/换票/绑定 | ERP `/auth/unified-login`、`/auth/sso-exchange`、`/auth/sso-ticket`、`/auth/bind-medusa`、`/auth/token`；实体 `CarpaiSsoTicket/CarpaiIdentityMap/CarpaiAuthAudit`；MED `auth-sofbiz`（自定义 `sofbiz` redirect provider）、`auth-phone`、`auth-wechat`；SF 转交路由 | ✅ | ✅ 三类角色：FACTORY / **MERCHANT（经销商）** / BUYER；权限组 `CARPAI_MERCHANT`、`CARPAI_BUYER` | ✅ 同一套；外部系统账号映射经 `CarpaiIdentityMap`/适配层 | ✅ 三角色实机冒烟通过（错误码 40102/40105 等，审计 §15）；**上线顺序约束**：`SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` 前必须先完成 `/admin/erp/sso/bind` 绑定；多实例 SSO state 需 Redis；生产禁止 `MEDUSA_COOKIE_SECURE=false` |
| 店铺/主体数据隔离 | MED [lib/seller/scope-guard.ts](../../medusa/apps/backend/src/lib/seller/scope-guard.ts)：`SELLER_SCOPE_PARTY_MAP`（如 `{"default":"DemoCustCompany","store-9001":"PartyB"}`），未配置=单商户模式；直播 `live-admin-guard.ts` + `LIVE_ADMIN_STORE_MAP/LIVE_ADMIN_STORE_IDS` | ✅ | ✅ 多商户刚需，未配置时 fail-open 仅适用单商户演示 | 同左，外部 ERP 主体映射纳入同一 party 映射 | 🟡 入口守卫已接入 metrics/drilldown/thresholds/health 等 7 处理器；growth 六张行为表 `scope_id` 迁移 [Migration20261228100000.ts](../../medusa/apps/backend/src/modules/growth/migrations/Migration20261228100000.ts) 已建（行级隔离代码层闭环），**多商户生产部署仍需跨 scope 404/越权冒烟与部署验证** |
| 服务端写权限/审计 | 直播店铺写权限校验、`CarpaiSellerDataAudit`、`CarpaiPriceAudit`、合规复核服务端会话身份 | ✅ | ✅ 经销商所有写入口沿用 | ✅ 适配层写入口同样要求幂等+签名+主体校验 | ✅ 原则已固化；新增经销商守卫须复用同一审计模式 |
| 等保 S3 脱敏 | `ofbiz_query` 仅允许 analytics 视图/宽表；S3 脱敏视图已在本机 `ofbiz` 库验证并授权 `carpai_ro`；安全网关登记补丁待 `mcp-servers/ofbiz` 维护方合入 | ✅ | ✅ | ✅ | 🟡 **补丁合入与网关登记完成前禁止开放原表访问/上生产** |

### 4.8 分析与 CarpAI 接口

| 能力 | 实际落点 | FACTORY | DEALER A/B | DEALER C | 现状 |
|---|---|---|---|---|---|
| CarpAI MCP/只读查询 | `ofbiz_query`（安全网关）、`ofbiz_rest`、`ofbiz_index`、`medusa_query`、`platform_metrics`（[蓝图 §9](./ofbiz-medusa-platform-plan.md#L194-L216)） | ✅ | ✅ | ✅ 增加外部 ERP 只读适配器（⬜） | 🟡 部分工具已实现；经销商指标字典需补"进销存/周转/库龄/账期/备货"口径 |
| 经销商经营看板 | MED `/admin/growth/health`、`/stocking/advice`、`/margin/summary`；SF/Admin 增长台 | ➖/可选 | ✅ 主打 | ✅ | 🟡 单商户演示级，见 §9 缺口 |

### 4.9 明确关闭/默认不向经销商开放的 OFBiz 域

| 域 | 组件/落点 | 经销商策略 | 备注 |
|---|---|---|---|
| 生产制造 | [applications/manufacturing](../../applications/manufacturing)：BOM、MRP、Production Run、工艺路线、工时成本；`CarpaiCalibrationRecord/CarpaiWeightInspection/CarpaiProcessingYield` | ➖ 关闭（菜单/权限/服务守卫；B 形态可评估组件加载排除） | 钢材开平/纵剪、纺织裁剪、组套等**轻量加工**以新建"轻量加工/组装单"承接（⬜），不向经销商暴露 MRP/工艺卷积 |
| 人力资源 | [applications/humanres](../../applications/humanres) | ➖ 关闭 | 经销商组织/人员用 Party + 用户登录 + `CARPAI_MERCHANT` 组即可 |
| 营销自动化（OFBiz marketing） | [applications/marketing](../../applications/marketing) | ➖ 默认关闭 | 促销/优惠券/活动默认由 Medusa promotions + growth 承担，避免双营销权威 |
| CMS/电商参考插件 | `applications/content`、`plugins/ecommerce` | ➖ 不作为商户入口 | 统一入口为独立站 + Medusa Admin；`ecommerce` 仅作 OFBiz 能力参考；登录入口按统一登录收敛阶段下线（项目既定约束） |
| 直播/园区桥等并行模块 | `CarpaiLive*`、`CarpaiParkBridge*` | 🟡 按经销商开通的业务可选 | 与"经销商基础进销存"解耦，不构成 A/B 形态的强制启用项 |

---

## 5. 三种交付形态与选择决策

| 形态 | 适用商户 | 库存/成本/采购权威 | 部署与隔离 | 优点 | 主要代价/前置 |
|---|---|---|---|---|---|
| **A 平台多租户（MULTI_TENANT）** | 无系统或仅有表格的中小经销商、园区入驻商户、直播卖家 | OFBiz（逻辑多组织 Party/Facility + scope 行级隔离） | 平台统一部署，共享实例 + 主体隔离；统一登录三角色 | 开箱即用；库存/结算/渠道/直播/决策全链路原生打通；升级一处完成 | 多商户隔离需生产验证（§9-D5）；OFBiz 较重，需经销商工作台降低复杂度 |
| **B 裁剪发行独立部署（STANDALONE_TRIM）** | 有一定 IT 能力、要求数据/系统独立的中大型经销商、区域连锁 | OFBiz 裁剪版（同主干 + `CARPAI_DEALER` 权限/菜单/种子 profile） | 独立 PG/Redis/OFBiz/Medusa，版本跟随主线升级 | 数据独立、可定制；仍复用全部 carpai 切片与契约 | 升级与运维责任在交付方；经销商种子/简化科目/工作台需产品化（§9-D1/D2） |
| **C 外部进销存适配（EXTERNAL_ERP）** | 已用管家婆/金蝶/用友/行业 WMS 或跨境 ERP 的大经销商 | **外部系统**为实物库存、采购、成本、应收应付权威；OFBiz 保留渠道分配桶、平台订单、结算对账 | 商户侧外部系统 + 云端 SOFBiz 最小账本，适配层双向同步 | 不强迫替换既有系统，上线阻力小 | 需适配契约/连接器、三方对账、冲突裁决与真实沙箱联调（§7、§9-D4）；无凭据时状态为 blocked |

**决策顺序（建议交付访谈脚本）**：

1. 是否已有进销存/ERP/WMS 且库存账在其中？——是 → 评估 **C**；否 → 2。
2. 是否接受平台统一托管、多商户共享实例？——接受 → **A**；要求独立部署/数据独立 → **B**。
3. 是否有生产制造/深加工（MRP、工单、工艺）？——有 → 该主体应使用 **FACTORY** 模式而非 DEALER（同一集团可并存工厂主体与经销主体，通过 Party 关系与内部结算连接）；仅简单分拣/裁剪/组套 → DEALER + 轻量加工单（⬜）。
4. 是否做直播/跨境/多平台？——在 DEALER 基础上叠加可选模块与对应合规、备货能力，不改变模式判定。

---

## 6. 模式开关与四层裁剪的目标态设计（🟡 D1 后端切片已落地，菜单/导航/签字未闭环）

> 现状（2026-12-28 初版）：全仓库检索不存在 `tenantMode`/`CARPAI_DEALER`/`DEALER_ERP` 等配置。当前"经销商口径"仅由统一登录角色 `MERCHANT`、`SELLER_SCOPE_PARTY_MAP`、`LIVE_ADMIN_STORE_MAP` 与人工部署选择承担。
>
> **2026-12-28 D1 更新**：数据级 `tenantMode`（`CarpaiTenantProfile` 实体，partyId 唯一）、`CARPAI_DEALER` 权限组与枚举种子、服务端模式守卫（显式自检服务 + 9 条 auth ECA）、错误码段 40305/40306/40429/40913/42254、五方契约与 Jupiter 2/2 已落地，详见 [D1 契约映射](../../contracts/mappings/dealer-tenant-mode.md) 与 §9.2-D1 状态。本节其余层（屏幕菜单可视化验收、Medusa 动态导航、部署清单固化）仍为目标态规格，未完成项不得宣称生产就绪。

### 6.1 第一层：组件加载与部署装配

- 现状 [applications/component-load.xml](../../applications/component-load.xml) 硬编码加载全部 12 个组件（含 `manufacturing`、`humanres`、`marketing`）。
- A（多租户）：**不做物理卸载**，保持单主干单构建，用权限/守卫裁剪，避免多租户实例因主体模式不同产生依赖差异与升级漂移。
- B（独立裁剪发行）：可提供经销商专用装配（如 `dealer-component-load.xml` 或发行打包清单）排除 `humanres`（以及评估后的 `manufacturing`/`marketing`），但必须先跑全量回归（order/accounting/commonext 可能存在引用依赖），并保留"一键恢复全量组件"的升级路径。
- 数据库表不删除：`datamodel` 实体随主干初始化，关闭组件/菜单不等于 drop 表，保证历史数据与审计可追溯。

### 6.2 第二层：菜单、屏幕与管理台导航

- OFBiz 后台：新增 `CARPAI_DEALER` 安全组与经销商菜单 profile，隐藏制造（BOM/MRP/工单/工艺/质检）、人力资源、OFBiz marketing 入口；保留订单、采购、库存/调拨/盘点、价格/审批、售后、发票/收付款、对账、报表。
- Medusa Admin：导航与路由按 `tenantMode` 注册（growth/seller/channel/erp 售后与库存编排保留；制造类页面当前本就不存在，未来也不进入经销商导航）。
- 原则：前端隐藏只解决体验，**不能作为安全边界**。

### 6.3 第三层：服务与 REST 模式守卫（安全边界）

- 参照已有 [scope-guard.ts](../../medusa/apps/backend/src/lib/seller/scope-guard.ts) 与直播 `live-admin-guard.ts` 的 fail-closed 模式，在 ERP 侧新增经销商模式守卫：`DEALER` 主体调用制造/人力等被关闭域的写服务时返回 403；模式配置缺失或无法判定时，对经销商专属写入口按"未配置多商户映射"的既有策略处理（单商户放行需显式环境声明，生产多商户 fail-closed）。
- 所有守卫拒绝必须写审计（沿用 `CarpaiSellerDataAudit`/`CarpaiAuthAudit` 模式），错误码**新增并登记**到 [error-codes.md](../../contracts/errors/error-codes.md)（建议在 §2 新增"经销商模式与外部 ERP 适配段"，具体码值以注册评审分配为准，禁止复用 `40910–40912` 等既有语义码）。
- 模式 C 下库存写路径需有"权威切换"开关：默认 OFBiz 硬扣减；切换为外部权威后，OFBiz 侧仅保留渠道桶预占/释放与对账，避免双账本同时扣减。

### 6.4 第四层：种子数据、权限组与模板

- 新增经销商 ext 种子（独立 reader，**不混入生产 seed**，沿用项目约定）：经销商仓型（商品仓/批次仓/在途仓/售后仓/海外仓）与 `CARPAI_FAC_DLR_*` 编码、`CARPAI_DEALER` 权限组、单据类型/编号规则、简化会计科目模板、品类与计量单位模板、审批角色（价格审批、退款审批、对账确认）。
- 店铺↔主体↔仓库映射配置化：替换/收敛 `ALLOCATION_FACILITIES` 硬编码，与 `store-profile`、`SELLER_SCOPE_PARTY_MAP`、`LIVE_ADMIN_STORE_MAP` 使用同一套主体映射主数据，避免多处环境变量口径漂移。
- 种子变更后必须按项目教训执行 `--load-data readers=seed,seed-initial,ext` 重载并重启 OFBiz。

### 6.5 建议配置项命名（最终以评审为准）

```text
CARPAI_TENANT_MODE=FACTORY|DEALER              # 主体模式；多租户下应改为按 Party/Store 的数据级字段而非全局变量
CARPAI_DLR_DEPLOY=MULTI_TENANT|STANDALONE_TRIM|EXTERNAL_ERP
CARPAI_DEALER_EXTERNAL_ERP_VENDOR=...          # 模式 C：kingdee|yonyou|guanjiapo|industry-wms|custom
CARPAI_DEALER_EXTERNAL_ERP_BASE_URL=...        # 密钥不入库，走 .carpai/local-secrets/ 与 __ENV__ 占位模板
```

> 多租户 A 形态下，`tenantMode` 必须是**店铺/Party 级数据字段**（建议扩展 `store_profile` 或 OFBiz Party 属性），全局环境变量只适用于单租户 B/C 部署；不能用一个全局开关描述多租户混合业态。

---

## 7. 模式 C：外部进销存适配专章

### 7.1 权威划分（实施时必须在适配契约中逐对象确认，禁止默认双向可写）

| 对象 | 外部进销存/ERP | OFBiz | Medusa |
|---|---|---|---|
| 商品/SKU/客商主数据 | 通常为权威（客户既有系统） | 映射镜像 + 平台渠道商品 | 展示目录（同步副本） |
| 采购单/应付/进货成本 | **权威** | 仅平台费用、汇率、结算成本要素 | 不写 |
| 实物库存/批次/调拨/盘点 | **权威** | 逻辑仓 + **渠道可售分配桶**（按渠道预占/释放） | 库存缓存/展示 |
| 渠道库存分配/超卖防护 | 接收预占结果/回调 | **权威**（Channel Hub 冻结边界） | 发起预占/释放 |
| 购物车/结账/支付/促销 | 不参与 | 订单回写 `OrderHeader`（复用短键与归因链路） | **交易权威** |
| 销售出库成本/毛利 | 实际成本权威，回传 | 平台口径利润瀑布可取外部成本要素 | 经营展示 |
| 售后实物收货/退货入库 | **权威**（WMS 收货） | 售后单、渠道桶释放、平台退款协同 | 售后登记/退款 |
| 发票/总账/报税 | **权威**（外部财务/开票） | 平台结算单、对账凭证、内部结算 | 交易单据 |
| 会员/店铺/内容/直播 | 不参与 | 店铺归属/直播/归因 | **权威** |

### 7.2 同步、幂等与冲突裁决

1. 只走 API/事件/适配层，不共享数据库表；凭据放 `.carpai/local-secrets/` 或环境变量，配置模板使用 `__ENV__` 占位，真实密钥禁止提交。
2. 每个写方向必须有稳定幂等键（外部单据号 + 行号 + 事件版本），重试与去重哈希剔除 `timestamp/synced_at` 等易变字段（项目既有教训）。
3. 外部系统不提供 advisory lock 时，用"幂等唯一键 + 版本号/时间戳乐观锁 + 对账补偿"替代；OFBiz 渠道桶侧仍使用既有唯一索引与锁顺序。
4. 冲突裁决默认：**实物账以外部进销存为准；渠道超卖防护以 OFBiz 分配桶预占为准；平台订单/支付以 Medusa + OFBiz 回写链路为准**；三者不一致进入对账差异工单，不自动覆盖。
5. 对账覆盖三方：外部进销存 ↔ OFBiz（库存/入库/退货）、OFBiz ↔ Medusa（订单/扣减/售后）、OFBiz ↔ 渠道平台（分配/发布/库存）。日对账"差异 0"验收沿用**隔离可重复的合成数据集**，不承诺历史脏数据为 0。
6. 缺少真实外部系统凭据/沙箱时，适配器状态必须标记 `blocked` 或 `fixture`，**禁止伪造联调成功**（项目既定纪律）；先交付契约测试、fixture 与冒烟脚本，再做真实沙箱验收。

### 7.3 契约与错误码治理

- 新增契约：`contracts/mappings/dealer-external-erp.md`（对象权威表、字段映射、同步方向、幂等键、冲突策略、状态机）与必要的 OpenAPI 片段；纳入契约一致性校验与 `ofbiz-contract-check` 四方比对。
- 新增错误码段：在 [error-codes.md](../../contracts/errors/error-codes.md) §2 登记"经销商模式/外部 ERP 适配"错误（如外部系统不可用、凭据缺失、映射缺失、版本冲突、对账差异阻断、模式守卫 403 等），**先登记码值与语义再写实现**；Channel Hub 已有 `COMPLIANCE_CONTEXT_MISSING/INVALID/UNAVAILABLE`（提交 `a34a365`）不得挪作 ERP 适配语义。

---

## 8. 资产索引（经销商视角）

### 8.1 OFBiz 服务与 REST（前缀 `/rest/carpai`，总定义 [carpai.rest.xml](../../plugins/carpai-erp-bridge/api/carpai.rest.xml)）

| 域 | 端点/服务前缀 |
|---|---|
| 商品/库存/价格 | `/products/{id}`、`/inventory/{id}`、`/inventory/transfer`、`/prices/{id}`、`/prices/guard`、`/prices/exceptions*`、`/costs/{id}` |
| 订单/出库 | `/orders`、`/orders/{id}/inventory-deduct`、`/orders/{id}/inventory-deduction` |
| 渠道分配/对账 | `/channels/{code}/allocations*`、`/channels/{code}/inventory/{id}`、`/channels/{code}/reconcile`、`/reconciliation/daily` |
| 售后/退货 | `/after-sales*`、`/after-sales/{id}/receive` |
| 利润/备货/合规 | `/margin/*`、`/stocking/*`、`/compliance/*` |
| 统一身份 | `/auth/unified-login`、`/auth/sso-exchange`、`/auth/sso-ticket`、`/auth/bind-medusa`、`/auth/token`、`/auth/audit-logs` |
| 直播/园区/内容 | `/live/*`、`/content/website/{storeId}`、`/store/{storeId}/products`、`/publish-hook`、`/receive-site`（经销商按开通可选） |

服务定义文件：[services.xml](../../plugins/carpai-erp-bridge/servicedef/services.xml)、[aftersale-services.xml](../../plugins/carpai-erp-bridge/servicedef/aftersale-services.xml)、[pricing-services.xml](../../plugins/carpai-erp-bridge/servicedef/pricing-services.xml)、[seller-profit-services.xml](../../plugins/carpai-erp-bridge/servicedef/seller-profit-services.xml)、[seller-stocking-services.xml](../../plugins/carpai-erp-bridge/servicedef/seller-stocking-services.xml)、[seller-compliance-services.xml](../../plugins/carpai-erp-bridge/servicedef/seller-compliance-services.xml)、[auth-services.xml](../../plugins/carpai-erp-bridge/servicedef/auth-services.xml)、[live-services.xml](../../plugins/carpai-erp-bridge/servicedef/live-services.xml)。

### 8.2 经销商相关 Carpai 实体（全量 42 个，[entitymodel.xml](../../plugins/carpai-erp/entitydef/entitymodel.xml)）

- 库存/仓储：`CarpaiInventoryTransfer`、`CarpaiSalesDeduction(+Item)`、`CarpaiChannelAllocation(+Entry)`、`CarpaiReturnReceipt(+Item)`
- 价格/成本：`CarpaiProductCost`、`CarpaiPriceTier`、`CarpaiPriceLock`、`CarpaiPriceException`、`CarpaiPriceAudit`、`CarpaiCostRate`、`CarpaiFxRate`、`CarpaiLandedCost(+Item)`
- 备货/海外仓：`CarpaiOverseasWarehouse`、`CarpaiStockingParam/Inbound/Rule/Advice/Confirmation`
- 合规：`CarpaiComplianceRule/Evidence/GateCheck`
- 售后/身份/审计：`CarpaiAfterSaleLink`、`CarpaiIdentityMap`、`CarpaiSsoTicket`、`CarpaiAuthAudit`、`CarpaiSellerDataAudit`、`CarpaiQualityDispute`
- 工厂/直播/园区（经销商默认不启用或仅可选）：`CarpaiCalibrationRecord`、`CarpaiWeightInspection`、`CarpaiProcessingYield`、`CarpaiLive*`（8 个）、`CarpaiStatusPush`

### 8.3 Medusa 模块与路由

- 模块（[src/modules](../../medusa/apps/backend/src/modules)）：`store-profile`、`settlement`、`ofbiz-adapter`、`erp-integration`、`channel-hub`、`growth`、`live-attribution`、`auth-sofbiz`、`auth-phone`、`auth-wechat`。
- Admin：`/admin/growth/{attribution,stocking,compliance,health,costs,margin,...}`、`/admin/erp/inventory/allocate`、`/admin/erp/after-sales/{id}/receive`、`/admin/erp/pricing/*`、`/admin/live/*`。
- Store：`/store/growth/{events,rfq,content,clips,assistant,identity}`、`/store/erp/{after-sales,order-splits}`。
- 卖家纯逻辑层：[src/lib/seller/](../../medusa/apps/backend/src/lib/seller)（scope 守卫、健康度、利润/备货/合规代理、归因同步、复核治理）。

### 8.4 契约与错误码

- 对象映射：[core-objects.md](../../contracts/mappings/core-objects.md)、[seller-data.md](../../contracts/mappings/seller-data.md)、[seller-profit-stocking.md](../../contracts/mappings/seller-profit-stocking.md)、[seller-compliance.md](../../contracts/mappings/seller-compliance.md)、[seller-health.md](../../contracts/mappings/seller-health.md)、[multi-channel.md](../../contracts/mappings/multi-channel.md)、[growth.md](../../contracts/mappings/growth.md)。
- 错误码：[error-codes.md](../../contracts/errors/error-codes.md) §2.4 渠道、§2.5–2.8 卖家决策；仓储价格码（40412/40901/42231–42233/40304/40413/40414/40906/42235–42237）见 [审计报告 §15](../audit/2026-12-26-warehouse-pricing.md)。

---

## 9. 经销商版准入缺口台账（发布后门禁）

### 9.1 已闭环、可作为基础复用（仍属单实例演示级）

1. 销售出库 OFBiz 同事务硬扣减、幂等重放、短缺登记不产生负库存（审计 §16，12/12 冒烟）。
2. 成品仓→商品仓调拨与并发幂等（审计 §15-F1，22/22 + Medusa 5/5）。
3. 退货收货与售后仓回补（审计 §15-F2，22/22 + 8/8）。
4. 进货价/落地成本模型、低于进货价守卫与人工例外审批留痕（审计 §15-F3）。
5. 分仓 ATP 快照（排除原料/半成品/售后仓）与 `ofbiz_atp_by_facility`（F4）。
6. 利润瀑布、海外仓备货、合规门禁、卖家健康度（Task 5/6/9/10，默认规则 DRAFT/显式激活，复核人取会话身份）。
7. 统一登录三角色（FACTORY/MERCHANT/BUYER）与 SSO 换票/绑定（审计 §15 附）。
8. growth 六张行为表 `scope_id` 行级隔离迁移（[Migration20261228100000.ts](../../medusa/apps/backend/src/modules/growth/migrations/Migration20261228100000.ts)）与入口 scope 守卫。

### 9.2 经销商模式 GA 前必须关闭的缺口（建议排期）

| # | 优先级 | 缺口 | 验收要点 |
|---|---|---|---|
| D1 🟡 后端已落地 | P1 | **模式开关与 `CARPAI_DEALER` 裁剪包**：tenantMode 数据级字段、权限组、菜单/导航裁剪、服务端模式守卫、审计与新错误码段 | DEALER 主体访问制造/人力写服务被 403 且留审计；FACTORY 不受影响；契约一致性 + 越权冒烟 + 文档签字。**后端+契约+Jupiter 2/2+REST HTTP 冒烟 13 项已过（见下方 D1 实施状态）；屏幕菜单可视化、原生制造写端点越权冒烟入 CI、人工签字未闭环** |
| D2 | P1 | 经销商仓型模板/ext 种子与主体-仓映射配置化（去工厂语义、收敛 `ALLOCATION_FACILITIES` 与三处环境变量映射） | 新经销商租户重载 ext 后开箱得到商品/批次/在途/售后/海外仓；映射变更无需改代码；迁移与回滚脚本 |
| D3 | P1 | 采购入库单→进货成本自动回填；进货价/成本同步 Medusa 商品元数据与展示层 | 采购收货后 `CarpaiProductCost.landedCost` 自动更新；同步幂等；审计可追溯（审计 F3/F6 残余） |
| D4 | P1（形态 C） | 外部进销存适配契约 + 至少一个真实或沙箱连接器 + 三方对账 + 权威切换开关 | 契约四方一致、错误码登记、fixture/真实两轮冒烟、断网/限流/重复推送/版本冲突测试；无凭据状态如实标 blocked |
| D5 | P1（形态 A） | 多商户 scope 行级隔离生产验证：跨 scope 404、越权写、幂等键 scope 内唯一、BFF 强制注入、部署文档 | 双主体真实 DB 并发/越权探针；CI 安全冒烟覆盖；多实例 Redis（SSO state、限流、缓存） |
| D6 | P2 | 经销商轻量加工/组装单（钢材开平纵剪、纺织裁剪、套装/贴标），不引入 MRP | 投料/产出/损耗/加工费可入库存与成本；与制造工单边界清晰；仅在有该业态客户时排入 |
| D7 | P1（生产） | 生产前置合集：限流迁 Redis、SSO 多实例 Redis、OFBiz 令牌自动续期、密钥与 `.carpai/local-secrets` 治理、备份恢复、等保 S3 网关补丁合入、压测与上线 Runbook | 对照 [production-env-checklist.md](../deployment/production-env-checklist.md) 逐项签字；安全评审通过 |
| D8 | P2/P3 | 直播配额接入真实库存、销售扣减人工冲销页、价格用途拆分与全变体同步、RFQ 原子化、sitemap 全量分页等既有残余 | 按 [2026-12-26 仓储价格审计](../audit/2026-12-26-warehouse-pricing.md) 与 growth 独立评审台账跟踪，不得在发布材料中宣称生产就绪 |

#### 9.2.1 D1 实施状态（2026-12-28，本地实机）

**已交付（后端切片，未提交 git，等待人工评审/签字）：**

- 数据模型：`CarpaiTenantProfile`（tenantProfileId PK、partyId 唯一索引 `CARPAI_TP_PARTY_UQ`、tenantMode、dealerDeployment、externalErpVendor、statusId + 审计字段），表 `carpai_tenant_profile` 已在本地 PG 由实体引擎自动建成。
- 种子：`SecurityGroup CARPAI_DEALER`；枚举 `CARPAI_TENANT_MODE`(TM_FACTORY/TM_DEALER)、`CARPAI_DLR_DEPLOY`(DD_MULTI/DD_TRIM/DD_EXT)、`CARPAI_TENANT_STATUS`(TS_ACTIVE/TS_DISABLED) 已落库（枚举类型 ID 均 ≤20 字符，规避 `EnumerationType` 主键宽度限制）；ext 演示 `CarpaiDealerDemoData.xml`（demo 主体/登录 `carpai_dealer`/组绑定/DEALER 档案）。
- 服务与契约：[dealer-tenant-services.xml](../../plugins/carpai-erp-bridge/servicedef/dealer-tenant-services.xml) 5 服务 + [CarpaiTenantServices.groovy](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiTenantServices.groovy) + [CarpaiTenantModeSupport.groovy](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiTenantModeSupport.groovy)；REST 4 端点（`GET /rest/carpai/tenant/mode`、`GET /tenant/domains/{domain}/guard`、`GET|POST /tenant/profiles`）；OpenAPI 4 operationId + 7 schema；契约映射 [dealer-tenant-mode.md](../../contracts/mappings/dealer-tenant-mode.md)。
- 守卫：9 条 `auth` 事件 ECA（制造 5：createProductionRun/addProductionRunRoutingTask/createProductionRunTaskCosts/createMrpEvent/createBOMAssoc；人力 4：createEmployment/createEmployee/createPartyQual/createPerfReview），`ignore-failure="false"` 强制；DEALER 命中返回 40305 文案并在独立事务写 `CarpaiAuthAudit(DLR_DOMAIN_DENY)`；解析顺序 SYSTEM→FULLADMIN/admin→Party 档案→`CARPAI_TENANT_MODE` 环境变量→默认 FACTORY，异常 fail-open 仅用于基础设施故障（正向判定 DEALER 且命中关闭域才拒绝）。
- 错误码（[error-codes.md](../../contracts/errors/error-codes.md) §2.9）：`40305` 模式守卫阻断、`40306` 非平台管理员写档案、`40429` 档案不存在（预留，按 ID 查询端点未建）、`40913` partyId 唯一冲突、`42254` 参数非法。
- 验证证据：契约一致性 `ok=true, problems=[]`（servicedef 121、REST 117 引用、Groovy 248 方法、OpenAPI 69 operation/120 错误码引用）；redocly 0 error；定向 CodeNarc 3 文件 0 违规（P1/P2/P3=0）；`compileGroovy + compileTestGroovy` BUILD SUCCESSFUL；Jupiter `carpaidealertenant` **2/2 通过**（含 ECA 端到端阻断与审计断言，报告 `runtime/logs/test-results/carpaidealertenant.xml`）；`ofbiz --load-data readers=seed,seed-initial,ext` 全量 BUILD SUCCESSFUL（D1 种子 + ext 演示 8 values 入库，PG 计数核验）；本机 OFBiz 8089 **HTTP 冒烟 13 项断言全过**（dealer 换票、mode=DEALER/PROFILE、MANUFACTURING guard 403/40305、INVENTORY 200、非法域 422/42254、dealer 查档案 403/40306、admin 切 FACTORY 后同 JWT 实时放行再切回 DEALER 恢复 403、`DLR_DOMAIN_DENY` 与 `TENANT_UPSERT` 审计落库），详见 [D1 契约映射 §7](../../contracts/mappings/dealer-tenant-mode.md)。

**未闭环（不得在发布材料宣称 D1 全部完成）：**

1. OFBiz 屏幕级菜单/权限可视化裁剪未做浏览器验收；`CARPAI_DEALER` 组目前只建组，尚未逐屏核对菜单隐藏与 webtools 访问面（服务端 fail-closed 已就位，菜单仅是体验层）。
2. HTTP 冒烟已覆盖 REST 守卫/档案/模式切换/审计；但 OFBiz 原生制造写服务（如 `createProductionRun`）未通过真实 HTTP 写端点直连验证（REST 未暴露 stock 服务），生产部署后应经真实制造写入口补一轮持宽权账号的越权冒烟并纳入 CI 安全套件。
3. 40429 对应的按 `tenantProfileId` 查询端点未实现（码已登记预留）。
4. Medusa Admin 动态导航仍按既有角色 capability（`authz.ts`），本切片明确不引入第二权威；经销商导航裁剪待 D5/统一登录收敛后一起做。
5. 生产前置（多实例、Redis、密钥、越权冒烟 CI、人工签字）沿用 D7；本切片未提交 git。
6. **「ECA 仅挂 9 条、MES/QC/直播/订单域无模式强制」已评审收口（2027-01-01）**：不扩 ECA，逐域口径登记于 [D1 契约映射 §4.3](../../contracts/mappings/dealer-tenant-mode.md)——QC 为经销商保留域（IQC/OQC 挂开放域收货/发货事件，另有 40312 角色闸门）；MES `auth=false` 不入租户守卫体系（实例级 API Key + 制造工单源头已被 ECA 拦截；多租户共用实例的跨租户回传残余风险由 D4/租户级 Key 拆分处置）；直播为开放域（矩阵 §4.4 可选形态）；订单为经销商核心开放域。

> 治理提醒：仓储与价格模块当前为 🟡 **有条件通过**（非 🔴 不通过，也非生产就绪）；卖家决策 Task10 为 🟡 CONDITIONAL PASS（单商户演示/本地）；直播 T30 为 CONDITIONAL PASS（生产多店有 O-1~O-4 前置）；D1 后端为 🟡 **本地实机验证通过、GA 未闭环**。经销商版对外发布材料必须沿用这些限定语。

---

## 10. 发布治理与批准

1. 本文件是"经销商模式业态差异与模块裁剪"的**唯一权威矩阵**；如与早期口头结论或聊天记录冲突，以本文件和其引用的契约/审计原文为准。
2. 后续变更流程：修改本矩阵 → 同步 [蓝图](./ofbiz-medusa-platform-plan.md)/[M1](./m1-data-model-fields.md) 相关口径 → 若涉及服务/实体/错误码/契约，先走 [contracts/](../../contracts/) 与 [error-codes.md](../../contracts/errors/error-codes.md) 变更并通过 `ofbiz-contract-check`、一致性校验、密钥扫描、编译与回归 → 评审签字后升版本号。
3. 历史审计/评审报告是时点证据，**不得为统一术语回改其原始结论**；术语映射以 §1 为准。
4. 批准栏（本 v1.0 发布稿需人工签字后方可作为治理基线；AI 整理不构成批准）：

| 角色 | 姓名 | 结论（批准/有条件/驳回） | 日期 | 签字/记录位置 |
|---|---|---|---|---|
| 业务/产品负责人 |  |  |  |  |
| TCB/架构负责人 |  |  |  |  |
| 安全/等保负责人 |  |  |  |  |
| QA/交付负责人 |  |  |  |  |

---

## 附录 A：术语表

| 术语 | 含义 |
|---|---|
| 经销商（Dealer/Distributor） | 本文件定义的正式模式名，覆盖历史语境的批发商、批发零售、商户销售、平台卖家 |
| 工厂模式（FACTORY） | 含制造域的全量 OFBiz 业态 |
| 裁剪版 ERP | OFBiz 同主干的经销商角色化形态：进销存 + 成本 + 结算，关闭制造/人力等 |
| 形态 A/B/C | 平台多租户 / 裁剪发行独立部署 / 外部进销存适配 |
| 渠道分配桶 | OFBiz 按销售渠道维护的可售库存预占/分配账本（`CarpaiChannelAllocation`），多渠道枢纽的库存控制面 |
| 商品仓镜像仓（GW） | 与 Medusa/店铺商品库存对齐的 OFBiz 逻辑仓 `CARPAI_FAC_<P>_GW` / `CARPAI_FAC_GOODS` |
| 成品仓（FG）/售后仓（AS） | 工厂成品仓 `_FG`；退货售后仓 `CARPAI_FAC_GOODS_AS`；经销商模式下 FG 语义弱化、AS 保留 |
| scope / scope_id | 卖家行为数据的主体/店铺隔离边界；`SELLER_SCOPE_PARTY_MAP` 为入口映射，行级隔离见 growth 迁移 |
| 权威方（System of Record） | 某类数据唯一可信的写入与裁决系统；跨系统同步不得出现双写权威 |

## 附录 B：关键文件索引

- 蓝图与字段：[ofbiz-medusa-platform-plan.md](./ofbiz-medusa-platform-plan.md) · [m1-data-model-fields.md](./m1-data-model-fields.md)
- 审计与评审：[2026-12-26-warehouse-pricing.md](../audit/2026-12-26-warehouse-pricing.md) · [2026-12-25-sofbiz.md](../audit/2026-12-25-sofbiz.md) · [2026-12-26-growth-security-load.md](../audit/2026-12-26-growth-security-load.md)
- 部署清单：[production-env-checklist.md](../deployment/production-env-checklist.md)
- OFBiz：[carpai.rest.xml](../../plugins/carpai-erp-bridge/api/carpai.rest.xml) · [entitymodel.xml](../../plugins/carpai-erp/entitydef/entitymodel.xml) · [component-load.xml](../../applications/component-load.xml)
- Medusa：[src/modules](../../medusa/apps/backend/src/modules) · [src/lib/seller](../../medusa/apps/backend/src/lib/seller) · [growth scope 迁移](../../medusa/apps/backend/src/modules/growth/migrations/Migration20261228100000.ts)
- 契约：[contracts/mappings](../../contracts/mappings) · [error-codes.md](../../contracts/errors/error-codes.md)
