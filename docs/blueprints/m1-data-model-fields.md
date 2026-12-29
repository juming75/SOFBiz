# M1 数据模型字段清单（四业态）

> 范围：纸箱厂 / 线缆厂 / 车载称重传感器厂 / 钢材批发与零售。
> 术语口径（2026-12-28）：本文「钢材批发/零售」为行业业态与字段口径名；在产品模式、租户与配置中统一称**经销商模式（DEALER）**，模式裁剪与交付形态以 [dealer-edition-trim-matrix.md](./dealer-edition-trim-matrix.md) 为权威。
> 目标：在 OFBiz 现有实体基础上，用「原生实体 + 属性扩展 + 少量自定义实体」完成四业态建模，不重复造主数据。
> 状态：已建 `plugins/carpai-erp` 组件并加载种子数据（54 个商品、51 个特征、8 个仓库、4 个自定义实体），等待业务复核字段口径。

## 1. 建模原则

1. **主数据只在 OFBiz**：商品、BOM、工艺、库存、价格、供应商、客户全部落 OFBiz；Medusa 只同步展示。
2. **优先用原生实体**：
   - 可选规格（影响选型/计价）→ `ProductFeature` + `ProductFeatureAppl`
   - 描述型/追溯型字段 → `ProductAttribute`
   - 库存批次属性 → `InventoryItemAttribute`
   - 报价附加条款 → `QuoteAttribute` / `QuoteTerm`
3. **只有「一对多记录」才新建实体**（如多次标定记录、多次磅差复检）。
4. **单位规范**：库存与成本计算统一用基本单位（kg / m / ㎡ / 个），展示层再换算；禁止用浮点存金额。
5. **价格与库存分离**：价格进 `ProductPrice`/报价单，库存进 `InventoryItem`，不在商品表冗余库存。

## 2. 通用主数据字段

| 业务字段 | 目标实体/字段 | 类型 | 说明 |
|---|---|---|---|
| 商品编码 | `Product.productId` | id | 全局唯一，建议 `业态前缀-规格码` |
| 商品类型 | `Product.productTypeId` | id | 成品/半成品/原料/虚拟商品 |
| 商品名称 | `Product.productName` | name | 前台展示名 |
| 内部名称 | `Product.internalName` | description | 内部规范名 |
| 主类目 | `Product.primaryProductCategoryId` | id | 四业态各一个根类目 |
| 基本单位 | `Product.quantityUomId` | id | kg/m/㎡/个 |
| 尺寸 | `Product.productHeight/Width/Depth` + `*UomId` | fixed-point/id | 纸箱、钢材使用 |
| 重量 | `Product.productWeight` + `weightUomId` | fixed-point/id | 线缆、钢材使用 |
| 规格特征 | `ProductFeature` + `ProductFeatureAppl` | — | 材质、楞型、截面、量程等 |
| 扩展属性 | `ProductAttribute` | — | 标准号、钢厂、阻燃等级等 |
| 客户料号 | `GoodIdentification`（type=`CUSTOMER_SKU`） | — | 一客一码 |
| 条形码 | `GoodIdentification`（type=`BARCODE`） | — | 扫码出入库 |
| BOM | `ProductAssoc`（type=`MANUF_COMPONENT`） | — | `quantity` + `scrapFactor`（损耗率） |
| 替代料 | `ProductAssoc`（type=`ALTERNATE`） | — | 线缆铜/铝替代 |
| 仓库 | `Facility.facilityId/Name/TypeId/ownerPartyId` | id/name | 原料仓/成品仓/线边仓/加工中心 |
| 库位 | `FacilityLocation.locationSeqId` + 区/架/层/位 | id | 钢材垛位、线缆盘位 |
| 库存 | `InventoryItem.quantityOnHandTotal/availableToPromiseTotal` | fixed-point | 权威 ATP |
| 批次 | `InventoryItem.lotId` → `Lot` | id | 炉号、纸卷批、线缆批 |
| 序列号 | `InventoryItem.serialNumber` | value | 传感器单台追溯 |
| 单位换算 | `UomConversion.uomId/uomIdTo/conversionFactor/decimalScale` | — | 吨↔kg、千个↔个、km↔m |
| 销售价 | `ProductPrice.price` + `currencyUomId` + 有效期 | currency-amount | 支持客户等级/数量阶梯 |
| 采购价 | `SupplierProduct.lastPrice` + `minimumOrderQuantity` + `standardLeadTimeDays` | — | 供应商报价 |
| 报价 | `Quote` + `QuoteItem` | — | `validFromDate/validThruDate` 锁价 |
| 工单 | `WorkEffort.quantityToProduce/Produced/Rejected` | fixed-point | 生产执行 |
| BOM 与工单关联 | `WorkEffortGoodStandard` | — | 工单用料标准 |
| 成本 | `CostComponent.costComponentTypeId/cost` | — | 材料/人工/制造费用 |

## 3. 纸箱厂

### 3.1 商品与规格

| 字段 | 目标 | 类型 | 示例 |
|---|---|---|---|
| 箱型 | `ProductFeature`（type=`BOX_TYPE`） | id | 对口箱/天地盖/异形 |
| 长/宽/高 | `Product.productWidth/Height/Depth` | fixed-point | 400×300×250 mm |
| 楞型 | `ProductFeature`（type=`FLUTE`） | id | A/B/C/E/AB |
| 面纸/芯纸克重 | `ProductAttribute` | name | 面纸 150g，芯纸 110g |
| 材质配比 | `ProductAttribute` | name | 130/110/130 |
| 印刷色数 | `ProductAttribute` | numeric | 2 色 |
| 印刷方式 | `ProductFeature`（type=`PRINT`） | id | 水性/胶印 |
| 刀模编号 | `ProductAttribute` | name | DM-2026-001 |
| 耐破/边压 | `ProductAttribute` | numeric | 按 GB/T 6543 |
| 最小起订量 | `ProductAttribute` | numeric | 500 个 |

### 3.2 BOM 与计价

| 字段 | 目标 | 说明 |
|---|---|---|
| 原纸用量 | `ProductAssoc.quantity`（单位 kg/千个） | 按展开面积×克重 |
| 损耗率 | `ProductAssoc.scrapFactor` | 3%–8% |
| 油墨/胶水/钉线 | `ProductAssoc` | 辅料 |
| 计价面积 | 公式字段（报价服务） | `((L+W+40)*(W+H+40)*2)/1e6` ㎡/个 |
| 单价 | `ProductPrice` | 元/㎡ 或 元/个 |
| 印刷版费 | `QuoteItem` 附加项/`QuoteAdjustment` | 一次性 |
| 刀模费 | `QuoteItem` 附加项 | 一次性或摊销 |

### 3.3 生产与库存

- 仓库：原纸仓、辅料仓、成品仓、线边仓。
- 批次：原纸卷批号（`Lot`），成品按工单批。
- 工单工序：瓦楞 → 印刷 → 模切 → 粘箱/钉箱 → 打包。
- 关键字段：`WorkEffort.quantityToProduce/Produced/Rejected`、`estimatedSetupMillis`、`actualMilliSeconds`。

## 4. 线缆厂

### 4.1 商品与规格

| 字段 | 目标 | 类型 | 示例 |
|---|---|---|---|
| 型号 | `ProductFeature`（type=`CABLE_MODEL`） | id | YJV/WDZ-YJY |
| 芯数 | `ProductAttribute` | numeric | 4 |
| 标称截面 | `ProductFeature`（type=`SECTION`） | id | 25 mm² |
| 电压等级 | `ProductFeature`（type=`VOLTAGE`） | id | 0.6/1kV |
| 导体材质 | `ProductFeature`（type=`CONDUCTOR`） | id | 铜/铝 |
| 绝缘/护套 | `ProductAttribute` | name | XLPE/PVC |
| 执行标准 | `ProductAttribute` | name | GB/T 12706 |
| 阻燃等级 | `ProductAttribute` | name | ZR/ZA |
| 定尺长度 | `ProductAttribute` | numeric | 500 m |

### 4.2 BOM 与铜价联动

| 字段 | 目标 | 说明 |
|---|---|---|
| 铜杆/铝杆 | `ProductAssoc`（kg/km） | 按截面×芯数折算 |
| 绝缘料/护套料 | `ProductAssoc`（kg/km） | 按体积×密度 |
| 钢带/屏蔽/填充 | `ProductAssoc` | 按结构 |
| 铜重 | 计算字段 | `kg/km = 截面(mm²) × 芯数 × 8.89` |
| 铜价基准 | `ProductAttribute` / 价格服务 | 当日现货价 |
| 加工费 | `ProductPrice` 或独立价目 | 元/km |
| 锁价有效期 | `Quote.validThruDate` | 超过即转人工 |

### 4.3 库存与生产

- 半成品：铜杆、绝缘线芯；成品：成品线缆。
- 批次/盘号：`InventoryItem.lotId` + `serialNumber`（盘号）。
- 单位：m / km / 盘；`UomConversion` 必须配置。
- 工序：拉丝 → 绞线 → 绝缘 → 成缆 → 护套 → 耐压试验。
- 质检：耐压、导体电阻、绝缘厚度（记录到 `ProductAttribute`/质检单据）。

## 5. 车载称重传感器厂

### 5.1 商品与规格

| 字段 | 目标 | 类型 | 示例 |
|---|---|---|---|
| 量程 | `ProductFeature`（type=`CAPACITY`） | id | 0–5t |
| 精度等级 | `ProductFeature`（type=`ACCURACY`） | id | 0.5%FS |
| 输出信号 | `ProductFeature`（type=`OUTPUT`） | id | 4–20mA/RS485/CAN |
| 供电 | `ProductAttribute` | name | 12/24V DC |
| 防护等级 | `ProductAttribute` | name | IP67 |
| 材质 | `ProductAttribute` | name | 合金钢/不锈钢 |
| 接口/线缆长度 | `ProductAttribute` | numeric | M12，2 m |
| 认证 | `ProductAttribute` | name | CE/EMC |

### 5.2 BOM 与追溯

| 层级 | 物料 | 目标 |
|---|---|---|
| 一级 | 弹性体、应变片、PCB、线缆、外壳 | `ProductAssoc`（多层 BOM） |
| 二级 | 电子元件 | `ProductAssoc` |
| 单台追溯 | 序列号 | `InventoryItem.serialNumber` |
| 标定记录 | 多次标定 | **自定义实体** `CarpaiCalibrationRecord` |
| 质检报告 | 附件 | `Content` 关联序列号 |

自定义实体 `CarpaiCalibrationRecord` 字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `calibrationId` | id | 主键 |
| `serialNumber` | value | 关联库存序列号 |
| `calibrationDate` | date-time | 标定时间 |
| `standardId` | id | 标定规程 |
| `loadPoints` | very-long | 加载点与输出值（JSON） |
| `calibrationResult` | id | PASS/FAIL |
| `operatorPartyId` | id | 标定人 |
| `certificateUrl` | url | 证书 |

### 5.3 生产与售后

- 工序：贴片 → 组装 → 标定 → 温度补偿 → 老化 → 终检。
- 工单按销售订单（MTO），小批量多型号。
- 售后按序列号查标定记录与保修期。

## 6. 钢材批发/零售

### 6.1 商品与规格

| 字段 | 目标 | 类型 | 示例 |
|---|---|---|---|
| 材质 | `ProductFeature`（type=`STEEL_GRADE`） | id | Q235B/Q355B |
| 厚度/宽度/长度 | `Product.productHeight/Width/Depth` | fixed-point | 10×2000×8000 mm |
| 产地/钢厂 | `ProductAttribute` | name | 沙钢/宝钢 |
| 执行标准 | `ProductAttribute` | name | GB/T 700 |
| 表面/镀层 | `ProductAttribute` | name | 热轧/镀锌 |
| 理论重量 | `ProductAttribute` | numeric | 按 7.85×厚×宽 |
| 允许偏差 | `ProductAttribute` | name | 厚度负差范围 |

### 6.2 双计量与批次

| 字段 | 目标 | 说明 |
|---|---|---|
| 理计重量 | `InventoryItemAttribute`（`theoreticalWeight`） | 按公式 |
| 实重 | `InventoryItem.quantityOnHandTotal` + `uomId=kg` | 磅单 |
| 磅差 | 计算字段 | `(实重-理计)/理计` |
| 炉号 | `InventoryItem.lotId` → `Lot.lotId` | 质保书追溯 |
| 质保书 | `InventoryItemAttribute`（`certificateUrl`） | 附件地址 |
| 仓库/垛位 | `Facility` + `FacilityLocation` | 多仓 |
| 单位 | kg / t | `UomConversion` |

### 6.3 加工与价格

| 字段 | 目标 | 说明 |
|---|---|---|
| 加工方式 | `WorkEffort.workEffortTypeId` | 开平/纵剪/切割 |
| 投料/产出/边丝 | `WorkEffort.quantityToProduce/Produced/Rejected` | 成材率 |
| 加工费 | `ProductPrice` 附加项 | 元/吨 |
| 日价/锁价 | `ProductPrice` + `Quote.validThruDate` | 锁价时效 |
| 客户等级价 | `ProductPrice.productStoreGroupId` | 协议户/零售 |

## 7. 自定义实体清单（最小化）

| 实体 | 用途 | 是否必须 |
|---|---|---|
| `CarpaiCalibrationRecord` | 传感器多次标定记录 | 必须 |
| `CarpaiWeightInspection` | 钢材磅差复检记录 | 建议 |
| `CarpaiProcessingYield` | 加工成材率（投料/产出/边丝） | 建议 |
| `CarpaiPriceLock` | 锁价单（基准价+升贴水+有效期） | 建议 |

其余全部用 `ProductFeature` / `ProductAttribute` / `InventoryItemAttribute` / `QuoteAttribute` 承载，不新增表。

## 8. 单位与精度规范

| 业态 | 基本单位 | 展示单位 | 小数位 |
|---|---|---|---|
| 纸箱 | 个 / ㎡ | 个、千个 | 面积 3 位 |
| 线缆 | m / kg | m、km、盘 | 长度 2 位，重量 3 位 |
| 传感器 | 个 | 个、套 | 0 位 |
| 钢材 | kg | t、支、张 | 重量 3 位（吨） |

金额统一用最小货币单位（分）存储，禁止浮点。

## 9. M1 验收清单

- [ ] 四业态各 10 个 SKU 建档，规格特征完整
- [ ] 单位换算（吨↔kg、千个↔个、km↔m）验证通过
- [ ] 每业态 2 个仓库 + 库位，批次/序列号可查
- [ ] 每业态 1 套 BOM，含损耗率/成材率
- [ ] 每业态 1 套价格（含阶梯价/锁价）
- [ ] 报价单可生成并带有效期
- [ ] 工单可下达、报工、产出/报废记录
- [ ] 成本组件可归集材料/人工/制造费用
- [ ] 关键查询：库存 ATP、批次追溯、订单成本

## 10. 待确认项

1. 纸箱计价是否含印刷版费摊销策略（一次性/按单摊销）。
2. 线缆铜价基准来源（现货/期货/协议价）与锁价时长。
3. 传感器是否需要计量院证书编号与校准周期提醒。
4. 钢材理计公式是否全品类统一（板材/型材/管材不同）。
5. 四业态是否共用同一套客户/供应商主数据（建议共用）。

## 11. M1 落地结果（2026-11-28）

| 项 | 结果 |
|---|---|
| 组件 | `plugins/carpai-erp`（自动加载，无需登记） |
| 实体 | `CarpaiCalibrationRecord`、`CarpaiWeightInspection`、`CarpaiProcessingYield`、`CarpaiPriceLock` |
| 商品 | 54 个：纸箱 10、线缆 10、传感器 10、钢材 10、原材料 14 |
| 特征 | 11 个特征类型、51 个特征、110 条特征应用 |
| 类目/仓库 | 5 个类目、8 个仓库 |
| 价格/属性 | 40 条价格、130 条商品属性、40 条类目成员 |
| BOM/库存 | 12 条 BOM、4 条库存、4 个批次（含 1 个序列号） |
| 自定义数据 | 标定 1、磅差复检 1、成材率 1、锁价 1 |
| 验证 | `gradle loadAll` 成功；实体模型 0 错误 |
| 重启验证（2026-11-28） | PG 数据源已生效（8089、池上限 30/10/5）；`ofbiz` 库 849 表（原 845 + 自定义 4）、`carpai_*` 四表各 1 条；delegator 使用 `localpostgres` / `localpostgrestenant` |

> 已知问题已处理（2026-11-28）：`RESULT` 保留字改名为 `calibrationResult` / `inspectionResult`，两表已删除重建并重载种子数据（502 行）；启动日志的 `Column [...] IS NOT a primary key` 误报已修复——根因为 `DatabaseUtil` 把规范化后的大写表名传给 JDBC `getPrimaryKeys`，PostgreSQL 按大小写精确匹配导致返回空集（Reviewed 0）；已改为对 lowercase-storing 数据库使用物理小写表名查询，启动日志现为 `Reviewed 1664 primary key fields`、无主键告警。

文件：
- [ofbiz-component.xml](../../plugins/carpai-erp/ofbiz-component.xml)
- [entitymodel.xml](../../plugins/carpai-erp/entitydef/entitymodel.xml)
- [CarpaiErpSeedData.xml](../../plugins/carpai-erp/data/CarpaiErpSeedData.xml)
- [m1-data-model-fields.md](m1-data-model-fields.md)
