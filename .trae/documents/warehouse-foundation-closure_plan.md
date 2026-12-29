# 仓储/价格共同底座残余闭环实施计划

## Repository Research

本计划只覆盖工厂版与经销商版共用的仓储/价格底座，范围已经用户确认：**共同底座残余 + 统一成本快照并预留工厂制造卷积**。不包含 D1 经销商模式裁剪包、D4 外部进销存连接器、D7 生产部署基建；工厂完整材料/工时/制造费用卷积与差异分析仍属于 M5。

### 已闭环、不得重复建设

2026-12-26 第一轮仓储价格审计曾给出 🔴，但同日第二轮与 2026-12-27 第三轮已将核心 P1 上调为 🟡 有条件通过。当前代码证据：

- 仓型与种子：`plugins/carpai-erp/data/CarpaiErpSeedData.xml` 已有 `CARPAI_WH_RAW/WIP/FG/AS/GOODS/OVERSEAS` 与 CTN/CBL/SEN/STL 多仓。
- 调拨：`CarpaiBridgeServices.groovy` 的 `carpaiTransferInventory` 已实现 `requestId` 幂等、源仓 ATP 校验、advisory lock、`CarpaiInventoryTransfer` 流水与 `InventoryItemDetail`。
- 销售硬扣减：`carpaiCreateOrder` 同事务调用销售出库扣减，GW 优先、FG 补扣、短缺登记且不产生负库存；实体为 `CarpaiSalesDeduction/Item`。
- 退货回补：`CarpaiAfterSaleServices.groovy` 的 `carpaiReceiveReturn` 已实现商品仓 -N、售后仓 +N、幂等重放、超收校验与 `CarpaiReturnReceipt/Item`。
- 成本与低价守卫：`CarpaiProductCost`、`CarpaiPriceException`、`CarpaiPriceAudit` 与 `/costs`、`/prices/guard`、`/prices/exceptions` 已存在。
- 分仓快照：Medusa `jobs/ofbiz-sync.ts` 已写 `metadata.ofbiz_atp` 与 `metadata.ofbiz_atp_by_facility`，并通过 `isSellableFacility` 排除原料/半成品/售后仓。

### 本轮真实缺口

1. **D2 主体-店铺-仓库映射仍硬编码**：Medusa `lib/inventory-allocation.ts` 的 `ALLOCATION_FACILITIES` 与 OFBiz 按商品前缀解析仓的逻辑分离；`StoreProfile` 只有单个 `ofbiz_facility_id`，不能表达 RAW/WIP/FG/GW/AS/在途/海外等角色。
2. **D3 采购入库不会自动回填成本**：全仓未发现采购收货到 `CarpaiProductCost` 的 ECA/服务/幂等台账；成本组件仍手工维护。
3. **成本未同步到 Medusa 管理端**：`ofbiz-sync.ts` 只同步库存和价格，不同步 `getProductCost`；当前也没有 admin-only 成本快照模块。不能把成本写入公开商品 metadata，避免 Store API 泄露进货价。
4. **价格用途与变体同步不完整**：OFBiz 种子价格均为 `PURCHASE`，`latestProductPrice` 未显式区分采购成本价与销售价；Medusa 只处理 `product.variants[0]`。
5. **直播配额是独立计数**：`CarpaiLiveProduct.stockQuota/stockSold` 不接 OFBiz 分仓 ATP；直播前校验不能反映真实库存。
6. **销售扣减缺人工冲销链路**：现有扣减/流水是 append-only，缺少经审批、可幂等重放的更正/冲销单与 Medusa 管理入口。
7. **工厂成本口径需预留边界**：原料采购收货可归集采购成本台账，但不能直接覆盖工厂成品的标准/卷积成本；制造卷积与差异分析留 M5。

## Files and Modules

### OFBiz（`plugins/carpai-erp` 与 `plugins/carpai-erp-bridge`）

- `plugins/carpai-erp/entitydef/entitymodel.xml`
  - 新增主体-仓库角色映射、采购成本回填台账、销售扣减冲销单/明细、直播库存来源字段。
  - 所有新实体使用 `Carpai*` 前缀；ID 主键与状态 ID 遵守 OFBiz 列宽约束，状态/类型 ID 不超过 20 字符。
- `plugins/carpai-erp/data/`
  - 新增或扩展 ext 种子：现有 5 组映射、经销商商品/批次/在途/售后/海外仓模板、必要销售价种子。
  - 独立 ext reader，不混入生产 seed；保持种子幂等。
- `plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/`
  - 新增 `CarpaiFacilityMappingServices.groovy`：映射 CRUD、解析、启用/停用、审计。
  - 新增 `CarpaiPurchaseCostServices.groovy`：采购收货识别、幂等台账、采购价/落地成本回填、失败重试。
  - 新增 `CarpaiStockCorrectionServices.groovy`：销售扣减人工冲销/更正，区别于客户退货回补。
  - 修改 `CarpaiPricingServices.groovy`：显式区分 `PURCHASE` 成本价与销售报价；支持采购成本回填来源与工厂成品保护规则。
  - 修改 `CarpaiLiveServices.groovy`：支持 `INDEPENDENT` 与 `FACILITY_ATP` 两种配额来源，返回 ATP 上限与降级原因。
  - 修改 `CarpaiBridgeServices.groovy`：销售扣减仓解析优先读映射服务；保留现有前缀逻辑作为种子/测试兜底。
- `plugins/carpai-erp-bridge/servicedef/`
  - 注册新增服务；在 `bizac.xml` 增加采购收货提交后 ECA，失败不得破坏物理收货主事务。
- `plugins/carpai-erp-bridge/api/carpai.rest.xml`
  - 增加仓库映射、采购成本回填/重试、扣减冲销、成本快照查询等 REST 路由。
- `plugins/carpai-erp-bridge/smoke/`
  - 新增或扩展采购成本、映射配置、冲销、直播 ATP 配额冒烟；复用现有认证与显式 `SMOKE_ALLOW_WRITES=1` 约束。

### Medusa Backend（`medusa/apps/backend`）

- `src/modules/store-profile/models/store-profile.ts` 与新迁移
  - 增加 `facility_mappings` JSON 快照/版本字段；OFBiz 映射仍是权威，Medusa 只存投影与本地店铺配置。
- 新增 `src/modules/erp-cost/`
  - admin-only 成本快照模型、service、迁移；保存 OFBiz 商品/变体 ID、采购价、落地成本、来源、同步时间、原始摘要。
  - 不通过公开 Store API 暴露，不写入 store-visible product metadata。
- `src/modules/ofbiz-adapter/client.ts`、`service.ts`、`types.ts`
  - 增加仓库映射、采购成本回填、扣减冲销、直播 ATP 配额相关客户端方法与类型。
- `src/jobs/ofbiz-sync.ts`
  - 同步所有已映射变体，而不是只处理 `variants[0]`；拉取成本并 upsert 到 `erp-cost` 模块。
  - 价格同步按 SKU/变体 metadata 映射到 OFBiz `productId`，保留旧商品级映射兼容。
- `src/api/admin/erp/`
  - 新增 facility mappings、cost snapshots、sales deduction reversal 代理路由；沿用管理员鉴权、输入校验与 OFBiz 错误透传。
- `src/admin/`
  - 在现有 ERP/价格/库存管理界面增加仓库映射、成本快照、扣减冲销操作卡片；直播 `cart-section.tsx` 增加配额来源与 ATP 展示。
- `src/lib/inventory-allocation.ts` 与对应单测
  - 写操作优先使用服务端解析的映射；静态 `ALLOCATION_FACILITIES` 降级为本地默认/测试基线，并明确降级条件。
- 直播相关 `src/api/admin/live/...`、`src/admin/components/live/`、`live-types.ts`
  - 透传并展示 `stockSourceTypeId/facilityId/atpAvailable/effectiveQuota`。

### 契约与治理

- `contracts/mappings/core-objects.md`：更新仓库映射、采购成本回填、冲销与直播 ATP 口径。
- `contracts/mappings/multi-channel.md`：如涉及渠道库存/直播配额边界，同步软配额与硬扣减关系。
- `contracts/errors/error-codes.md`：先查当前最大错误码并分配新码段；禁止复用 `40910–40912`、`42250–42253` 等已登记语义码。
- 必要时更新 `contracts/openapi/sof-erp-commerce.yaml` 与 Medusa 侧契约类型，保持 REST、servicedef、Groovy、OpenAPI、错误码五方一致。
- `docs/blueprints/dealer-edition-trim-matrix.md` 与 `docs/audit/2026-12-26-warehouse-pricing.md`：仅在验证完成后回填真实状态与残余；历史审计原始结论不改写。

## Implementation Steps

### 阶段 0：契约与基线冻结

1. 运行只读盘点，确认工作区除并行 SRS POC 外无其他未提交改动；不触碰 `docs/research/poc/live-2d-video/srs/`。
2. 阅读当前 OpenAPI、错误码表、`services.xml`、`carpai.rest.xml` 与现有冒烟，确定新增码段、实体名、REST 路径和幂等键。
3. 先更新契约草案与错误码注册，再写实现；契约变更通过 `ofbiz-contract-check`。

### 阶段 1：D2 主体-店铺-仓库映射配置化

1. 新增 OFBiz `CarpaiFacilityMapping` 实体，至少覆盖 `partyId/storeCode/productScope/categoryCode/facilityRole/facilityId/priority/active/validFrom`，建立唯一约束与查询索引。
2. 实现映射 CRUD、启用/停用、按商品/店铺/角色解析服务和 REST；所有写操作要求管理权限并写审计。
3. 把现有 CTN/CBL/SEN/STL/默认仓映射做成幂等 ext 种子；新增经销商 `CARPAI_FAC_DLR_*` 商品仓、批次仓、在途仓、售后仓、海外仓模板。
4. OFBiz 销售扣减、退货默认仓、直播 ATP 查询优先走映射解析；解析缺失时 fail-closed 或使用显式请求仓，不静默猜仓。
5. Medusa `StoreProfile` 增加映射投影/版本，Admin 代理 OFBiz 映射；`inventory-allocation.ts` 保留纯校验函数，但来源改为映射响应。
6. 增加映射解析、冲突、停用、未知店铺、跨主体访问的 Groovy/Jest 测试与越权冒烟。

### 阶段 2：D3 采购入库成本自动回填与管理端成本快照

1. 新增 `CarpaiPurchaseCostBackfill` 幂等台账，以 `receiptId` 或采购单+行+批次/库存明细作为唯一锚点，记录来源、数量、单位成本、处理状态与错误摘要。
2. 实现 `carpaiRecordPurchaseReceiptCost`：
   - 识别采购订单收货，过滤销售退货、生产入库、盘点调整等非采购库存移动；
   - 对经销商可售成品，按配置采用最新采购价或加权平均价更新 `CarpaiProductCost.basePrice`，保留物流/资金/人工/其他费用并重算 `landedCost`；
   - 对工厂原料/半成品，只写采购成本台账与统一成本快照，不覆盖成品标准成本；
   - 重复收货事件同体重放，失败状态可通过显式重试端点补偿。
3. 在 `bizac.xml` 挂 `receiveInventoryProduct` 提交后 ECA；先在本机 OFBiz/PG 验证原生服务实际字段（`orderId/orderItemSeqId/inventoryItemId/lotId/shipmentReceiptId` 等），不基于猜测写字段。
4. 新增统一成本快照实体/模块：OFBiz 侧用 `CarpaiCostSnapshot` 记录 `PURCHASE/LANDED/PRODUCTION_RESERVED` 域；Medusa 侧新增 admin-only `erp-cost` 模块保存投影。
5. 扩展 `ofbiz-sync.ts`：按变体 SKU/`ofbiz_product_id` 同步所有变体的成本、价格、ATP；成本只进 admin-only 模块，不写公开 metadata。
6. 在 Medusa Admin 现有 ERP/价格界面增加成本快照与同步状态卡片；Storefront 不展示进货价/落地成本。
7. 增加采购收货回填、重复事件、非采购收货跳过、加权成本、工厂成品保护、Medusa 快照同步的单元/集成/冒烟测试。

### 阶段 3：价格用途拆分与全变体同步

1. OFBiz 成本解析显式读取 `PURCHASE` 用途；销售报价读取销售用途价格，缺失时可按显式开关回退到演示采购价并在响应/日志标记 `priceFallback=true`。
2. 为核心演示 SKU 增加幂等销售价种子；不修改历史审计报告中的时点证据。
3. Medusa 价格同步从 `variants[0]` 改为遍历全部变体，优先使用 `variant.sku`，其次 `variant.metadata.ofbiz_product_id`，最后兼容商品级 `metadata.ofbiz_product_id`。
4. 覆盖多变体、缺失映射、币种/价格集缺失、旧商品级映射兼容的 Jest 测试。

### 阶段 4：直播配额接入真实 ATP 软上限

1. `CarpaiLiveProduct` 增加 `stockSourceTypeId`、`facilityId`、`safetyStock` 等字段；`INDEPENDENT` 保持现有行为，`FACILITY_ATP` 以 OFBiz 可售 ATP 减安全库存作为展示和预校验上限。
2. 直播加车/改车/下单前校验返回 `quotaSource`、`atpAvailable`、`effectiveQuota`、`degradedReason`；ATP 服务不可用时按配置 fail-closed 或降级为独立配额并显式标记，不伪造库存。
3. 明确直播 ATP 是软配额/展示口径，不替代订单创建同事务的 OFBiz 硬扣减；并发最终以销售扣减、短缺登记和不允许负库存为准。
4. Medusa 直播管理卡片增加来源选择、仓库选择、ATP/安全库存展示；扩展 `live-quota-race-smoke.cjs` 或新增 ATP 配额冒烟。

### 阶段 5：销售扣减人工冲销/更正

1. 新增 `CarpaiSalesDeductionReversal/Item`：`requestId` 唯一、原扣减单/订单/行、冲销数量、目标仓、原因码、审批人、状态与审计。
2. 实现 `carpaiReverseSalesDeduction`：
   - 只允许冲销原扣减单中已扣减且未累计冲销的数量；
   - 校验管理/库存调整权限、原因码和审批状态；
   - 以正向 `InventoryItemDetail` 把库存调回指定仓，写冲销流水，不修改/删除原扣减记录；
   - 客户退货仍走 `carpaiReceiveReturn`，本服务只处理错误扣减、盘差更正或人工补偿。
3. 增加 REST 与 Medusa Admin 代理/操作入口；UI 必须要求填写原因、确认数量并展示幂等结果。
4. 增加部分冲销、超额冲销、重复 `requestId`、跨主体越权、退货与冲销语义不混淆的测试和冒烟。

### 阶段 6：全量验证与文档回填

1. OFBiz：
   - `$env:JAVA_HOME="D:\programs\JDK"` 后运行 `compileGroovy`、改动文件 CodeNarc、相关 Jupiter/JUnit；
   - 新增实体/种子后按项目约定重载 `readers=seed,seed-initial,ext` 并重启 OFBiz；
   - 运行现有 `warehouse-pricing-smoke.cjs`、`sales-deduction-smoke.cjs`、`channel-allocation-smoke.cjs`、`live-quota-race-smoke.cjs` 与新增冒烟。
2. Medusa：
   - 运行成本/映射/直播/冲销相关 Jest 单测、`tsc --noEmit`、ESLint；
   - 新迁移在 `medusa_cn` 实跑并验证回滚/前进策略；
   - 如改动 Admin UI，执行 backend/admin 构建或等价类型检查。
3. 契约与安全：
   - 运行 `ofbiz-contract-check`/`check_consistency.py`、密钥扫描、错误码注册表核对；
   - 验证成本字段没有进入公开 Store API，映射/冲销/成本写接口具备管理员鉴权与审计。
4. 只有真实执行过的命令和结果才能写入文档/汇报；若本机 OFBiz/PG/Medusa 服务不可用，明确标为未实机验证，不伪造 PASS。
5. 验证完成后更新 `core-objects.md`、经销商矩阵缺口台账和审计报告的“后续修复回填”；不新建重复审计报告，除非用户明确要求。

## Dependencies and Considerations

- **权威边界**：OFBiz 是物理库存、成本基线、销售扣减和冲销的权威；Medusa 只做管理投影、代理、缓存和运营 UI，不直接写 OFBiz 库存表。
- **映射主数据**：OFBiz 映射实体是权威，`StoreProfile.facility_mappings` 是投影/本地配置；避免 Medusa、环境变量、OFBiz 三处同时可写。
- **成本保密**：进货价/落地成本属于敏感经营数据，只进入 admin-only 模块和 Admin 页面；禁止为了“展示层同步”写入公开商品 metadata。
- **工厂/经销商差异**：
  - 经销商：采购可售成品收货 → 更新采购价/落地成本 → 利润瀑布与低价守卫使用新基线。
  - 工厂：原料采购收货 → 采购成本台账；成品成本仍由标准成本/BOM/工单/工时/制造费用卷积（M5），本轮只预留 `PRODUCTION_RESERVED` 快照域。
- **直播配额**：ATP 软上限不能被描述成强预留；强一致仍依赖 OFBiz 订单同事务硬扣减、唯一锚点和 advisory lock。
- **OFBiz ECA**：采购收货 ECA 必须能识别非采购收货并安全跳过；若原生服务上下文不足，以显式重试端点 + 幂等台账兜底。
- **数据库变更**：OFBiz 新实体可能需要增量 SQL；Medusa 新模块必须生成并执行迁移。不得重写已执行迁移。
- **种子重载**：ext 种子必须幂等；重载前记录当前演示余额，冒烟产生的残留按既有 cleanup 路径恢复或在汇报中说明。
- **并行工作区**：SRS POC 目录和相关 README/start-push 改动由并行会话维护，本计划不暂存、不修改、不删除。
- **提交策略**：实施完成后默认不提交；如用户要求提交，使用本工作区 `git-slice-commits` 技能按契约/OFBiz/Medusa/测试文档切片，且不主动 push。

## Validation

- 契约一致性：REST 路径、servicedef、Groovy 返回、OpenAPI、错误码表一致；`ofbiz-contract-check` 通过。
- OFBiz 编译/质量：Groovy 编译通过；改动文件 CodeNarc 无新增违规；相关自动化测试通过。
- 真实链路冒烟：
  - 仓库映射新增/解析/停用/越权；
  - 采购收货后成本只回填一次，重复事件不重复改价；
  - 工厂原料收货不覆盖成品成本；
  - 全变体价格/成本同步；
  - 直播 ATP 配额展示与降级；
  - 销售扣减人工冲销幂等、部分/超额校验和审计；
  - 现有调拨、退货、销售硬扣减、低价守卫不回归。
- Medusa：Jest、TypeScript、ESLint、迁移、Admin 构建/类型检查通过。
- 安全：成本不对公开 Store API 泄露；所有管理写接口具备鉴权、幂等、审计；错误码无冲突。
- 数据：真实 PostgreSQL/OFBiz/Medusa 验证结果附命令、脚本和关键查询证据；无法运行的项目明确标记 blocked/not-run。

## Risks

- **原生采购收货模型与预期不一致**：先做只读运行时/数据核验，再确定 ECA 字段；风险通过幂等台账和显式重试端点兜底。
- **ECA 影响收货主流程**：ECA 只做提交后异步/同步补偿与失败台账，成本回填失败不回滚物理收货，另提供修复入口。
- **映射迁移影响现有演示**：保留现有静态映射作为种子/测试基线，新映射表先 shadow 解析并对比，再切为权威；切换前后输出差异。
- **直播 ATP 并发超卖认知偏差**：文档和 UI 明确“软配额 + OFBiz 硬扣减”双层口径，不承诺直播配额本身具备强预留能力。
- **成本同步导致敏感数据泄露**：使用 admin-only 模块而非公开 metadata，并增加 Store API 响应检查测试。
- **范围蔓延到 D1/D4/D7/M5**：发现必须纳入时先更新本计划并重新请求批准；未经确认不实现模式裁剪、外部 ERP 连接器、生产基建或完整工厂成本卷积。
