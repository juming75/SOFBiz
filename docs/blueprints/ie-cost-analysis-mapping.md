# IE / 成本分析工具 → SOFBiz（本仓 OFBiz）落地映射清单

- 日期：2026-12-30
- 性质：**规划映射（只读调研产物，未落任何代码）**。每项「落点」均给到文件路径；「新增」项为本仓空白、需按 carpai 命名新建。
- 关联：[ofbiz-medusa-platform-plan](ofbiz-medusa-platform-plan.md)、[dealer-edition-trim-matrix](dealer-edition-trim-matrix.md)

## 0. 本仓关键前提（读清单前必看）

本仓**不是裁剪版**，而是基于 **Apache OFBiz 最新 trunk** 的 fork（fork 根提交 `e3430cb` 即上游 2026-12 trunk 提交；本地 116 个提交全部为新增 medusa/carpai 资产，未删任何上游模块）。之所以与"经典 OFBiz 目录认知"对不上，是**上游 trunk 自身做了大版本重构**：

1. **布局重构**：实体模型集中到 `applications/datamodel/entitydef/*.xml`（`product-entitymodel.xml`、`workeffort-entitymodel.xml`、`accounting-entitymodel.xml`、`manufacturing-entitymodel.xml` 等），种子数据在 `applications/datamodel/data/seed/`；不再有旧版 `framework/manufacturing|accounting/data/model/` 分散布局。
2. **实体改名**（旧名 → 新 trunk 名）：`AccountingTransaction/Entry` → `AcctgTrans/AcctgTransEntry`、`TimeSheet/TimeSheetEntry` → `Timesheet/TimeEntry`、`Position/PositionSkill` → `EmplPosition` 等。
3. **以下旧版经典实体在新 trunk 布局中不存在（被重构或移除），不要引用**（Explore 全仓 grep 零命中）：`ProductStandardCost`、`ProductStandardLabor`、`ProductRouting`、`ProductLabor`、`ManufacturingAction(Sequence)`、`LaborCode`、`AssetMaintenance`、`EquipmentDowntime`、`PlantEquipment*`、`WorkOrder`、`WorkEffortDetail`、`InventoryTransaction`、`MaterialRequirementPlan`。注意：这是**上游新布局的形态**，不是本仓缺文件；如需旧版 `framework/manufacturing` 那套（18.12 时代布局），属于**版本降级**，不建议。
4. **自研资产分两个插件**：`plugins/carpai-erp-bridge`（REST 服务面、MES 同步、成本快照）与 `plugins/carpai-erp`（成本实体族）。
5. 结论：IE 五大类中**数据底座约 60% 已有**（工单、工时、产出、成本组件、会计分录），**度量层（节拍/线平衡/OEE/停机/差异）在新布局下无原生载体**，缺口集中在少数几张新表（见 §6）。

## 1. 秒表时间研究 / 预定动作时间标准 → 标准工时、人效、人工成本

| 度量 | 落点 | 状态 |
|---|---|---|
| 产品标准工时 | **无原生载体**（`ProductStandardLabor` 不存在）。最接近：`Facility` 制造字段 + `TechDataCalendar`（机器可用性日历，含 mondayCapacity 等）→ [manufacturing-entitymodel.xml L80-150](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/manufacturing-entitymodel.xml#L80-L150) | 需新增 |
| 实际工时记录 | `TimeEntry`（timeEntryId/partyId/fromDate/thruDate/workEffortId/timesheetId/hours）+ `Timesheet` → [workeffort-entitymodel.xml L42-101](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/workeffort-entitymodel.xml#L42-L101)；服务 `createTimesheet/createTimeEntry/getTimeEntryRate` → [services_timesheet.xml](file:///d:/studying/Carpfamily/SOFBiz/applications/workeffort/servicedef/services_timesheet.xml) | 已有 |
| MES 报工工时 | `CarpaiMesReport.laborHours/machineHours/opSeqId/shiftId` → [entitymodel-mes.xml L67-118](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/entitydef/entitymodel-mes.xml#L67-L118)，服务 `carpaiMesReceiveTimeReport` | 已有 |
| 岗位/工资率 | `EmplPosition`（salaryFlag/fulltimeFlag）→ [humanres-entitymodel.xml L665-696](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/humanres-entitymodel.xml#L665-L696)；时薪取 `getTimeEntryRate` 服务 | 已有（时薪精度有限） |
| 小时费率/成本率 | `CarpaiCostRate` → [carpai-erp/entitymodel.xml L753](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/entitydef/entitymodel.xml#L753) | 已有 |
| 人工成本归集 | `CarpaiProductCost.laborCost` → [carpai-erp/entitymodel.xml L687](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/entitydef/entitymodel.xml#L687) | 已有 |
| **标准工时主数据（工序级标准工时、宽放、动作时间库）** | **新增 `CarpaiStdRoute`（产品×工序：opSeqId/stdMinutes/laborCodeId）+ `CarpaiActionStd`（动作单元时间库，MTM/MOD 式）** | 缺口 |
| **人效/件时看板** | 由 `TimeEntry.hours`/`CarpaiMesReport.laborHours` × `WorkEffort.quantityProduced` 计算，**新增聚合服务 `carpaiGetLaborEfficiency`**（无现成服务） | 缺口 |

## 2. 工作抽样 → 设备利用率、工位状态

| 度量 | 落点 | 状态 |
|---|---|---|
| 工位/设备层级 | 仅 `Facility`（facilityId/facilityTypeId/parentFacilityId/facilityLevel）→ [product-entitymodel.xml L996](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/product-entitymodel.xml#L996)；**无 PlantEquipment 系** | 粗粒度已有 |
| 设备维护履历 | `FixedAssetMaint`（maintHistSeqId/statusId/productMaintTypeId/intervalQuantity）→ [accounting-entitymodel.xml L800-820](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/accounting-entitymodel.xml#L800-L820) + `FixedAsset`；视图 `FixedAssetMaintWorkEffortAndTimeEntry` → [plugins/assetmaint/entitydef L93-132](file:///d:/studying/Carpfamily/SOFBiz/plugins/assetmaint/entitydef/entitymodel.xml#L93-L132) | 已有 |
| 设备停机（原因×时段→利用率） | **本仓不存在** `EquipmentDowntime`/`DowntimeReasonType` | 缺口 |
| 工位状态/人效抽样 | 人状态可近似用 `WorkEffort.currentStatusId`（[workeffort-entitymodel.xml L184-238](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/workeffort-entitymodel.xml#L184-L238)）；无工位状态实体 | 缺口 |
| **新增建议** | `CarpaiDowntime`（facilityId/downtimeReasonTypeId/fromDate/thruDate/quantity + Lookup `DOWNTIME_REASON`）+ `carpaiSampleWorkstation`（抽样事件）+ `carpaiGetFacilityUtilization`（利用率=1−停机/可用，可用取 `TechDataCalendar` 日历） | 缺口 |

## 3. 节拍 / TOC / 周期时间 → 线平衡率、产线效率、OEE

| 度量 | 落点 | 状态 |
|---|---|---|
| 产线/工序拓扑 | **无**（`ManufacturingAction` 系不存在）。`WorkEffort` 是单张工单粒度（workEffortId/currentStatusId/actualStartDate/actualCompletionDate/quantityToProduce/quantityProduced/facilityId/percentComplete） | 缺口 |
| 工单生命周期状态 | `WorkEffortStatus` 流水 → [workeffort-entitymodel.xml L823-836](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/workeffort-entitymodel.xml#L823-L836)；制造工单用途 `ROU_MANUFACTURING` → [WorkEffortSeedData.xml L45,91](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/data/seed/WorkEffortSeedData.xml#L45)；WEPR_* 状态运行时存在（carpai-erp-bridge 引用） | 已有 |
| MES 工单同步/产出/报废 | `CarpaiMesWorkOrderSync`（goodQtyTotal/scrapQtyTotal/quantityToProduce）→ [entitymodel-mes.xml L34-65](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/entitydef/entitymodel-mes.xml#L34-L65) | 已有 |
| 投入/产出事务 | `InventoryItemDetail`（quantityOnHandDiff/workEffortId/receiptId/itemIssuanceId/reasonEnumId）→ [product-entitymodel.xml L2128-2152](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/product-entitymodel.xml#L2128-L2152)；收发货 `ShipmentReceipt`/`ItemIssuance` → [shipment-entitymodel.xml L389-429](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/shipment-entitymodel.xml#L389-L429) | 已有 |
| 产量/合格率 | `CarpaiProcessingYield`（workEffortId/inputWeight/outputWeight/yieldRate）→ [carpai-erp/entitymodel.xml L45-54](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/entitydef/entitymodel.xml#L45-L54) | 已有 |
| MES 看板（按厂/状态/下载状态聚合） | 服务 `carpaiMesDashboard` + REST `/mes/v1/*` 10 个资源 → [api/carpai.rest.xml L864-922](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/api/carpai.rest.xml#L864-L922) | 已有（非 OEE） |
| **节拍/周期时间/线平衡** | **本仓无任何节拍或工序周期字段**（Explore 确认空白） | 缺口 |
| **新增建议** | ① `CarpaiManufacturingLine`（lineId/facilityId）+ `CarpaiLineOperation`（lineId/opSeqId/cycleTimeStd/taktTimeStd）——节拍=可用时间÷需求，落线级主数据；② OEE 三因子（时间开动率用 `CarpaiDowntime`+`TechDataCalendar`，性能=理论件时/实际件时，合格=goodQty/quantityProduced）由新服务 `carpaiGetOee` 计算 | 缺口 |

## 4. 标准成本法 / 差异分析 / 成本性态 / 批次作业成本归集

| 度量 | 落点 | 状态 |
|---|---|---|
| 成本组件（固定/变动/按秒） | `CostComponent`（cost/costUomId/fromDate）+ `CostComponentCalc`（**fixedCost/variableCost/perMilliSecond**）→ 定义在 product 模块，服务 `createCostComponent`/`calculateProductCosts`/`getProductCost` → [services_cost.xml L27-128](file:///d:/studying/Carpfamily/SOFBiz/applications/product/servicedef/services_cost.xml#L27-L128)；UI 已接 [ProductForms.xml L1266](file:///d:/studying/Carpfamily/SOFBiz/applications/product/widget/catalog/ProductForms.xml#L1266) | 已有（近似标准成本容器，非 OFBiz 标准三类型） |
| 采购/落地成本 | `CarpaiCostSnapshot`（costDomain PURCHASE/LANDED/PRODUCTION_RESERVED/weightedAvgUnitCost）→ [entitymodel-warehouse-foundation.xml L76-90](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/entitydef/entitymodel-warehouse-foundation.xml#L76-L90)；`CarpaiPurchaseCostBackfill`；服务 `carpaiRecordPurchaseReceiptCost/carpaiListCostSnapshots` → [purchase-cost-services.xml L8-41](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/servicedef/purchase-cost-services.xml#L8-L41) | 已有 |
| 产品成本族 | `CarpaiProductCost`（laborCost/logisticsCost/capitalCost/landedCost）+ `CarpaiLandedCost` → [carpai-erp/entitymodel.xml L687,825](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/entitydef/entitymodel.xml#L687)；服务 `carpaiGetProductCost/carpaiUpdateProductCost` | 已有 |
| 会计分录/科目 | `AcctgTrans`（transactionDate/isPosted/workEffortId/inventoryItemId）→ [accounting-entitymodel.xml L1764-1795](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/accounting-entitymodel.xml#L1764-L1795)；`AcctgTransEntry`（glAccountTypeId/glAccountId/amount/debitCreditFlag/productId）→ [L1869-1896](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/accounting-entitymodel.xml#L1869-L1896) | 已有 |
| 差异所需科目枚举 | GlAccountType 种子含 `PURCHASE_PRICE_VAR`、`COGS_ACCOUNT`、`INVENTORY_ACCOUNT` 等 → [AccountingSeedData.xml L358](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/data/seed/AccountingSeedData.xml#L358)；AcctgTransType 含 `ITEM_VARIANCE` → [L27](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/data/seed/AccountingSeedData.xml#L27)（**注意无 EXPENSE_INVENTORY_COST/COST_OF_SALES 旧枚举**，差异过账要用 ITEM_VARIANCE + PURCHASE_PRICE_VAR） | 已有 |
| 批次/工单级归集 | 物料消耗：`CarpaiMesBatchIssue`（quantity/inventoryItemId/lotId）→ [entitymodel-mes.xml L135-160](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/entitydef/entitymodel-mes.xml#L135-L160)；工时：`TimeEntry.workEffortId`/`CarpaiMesReport.opSeqId`；产出成本：`CarpaiCostSnapshot.PRODUCTION_RESERVED`；全部经 `AcctgTrans.workEffortId` 可过账 | 已有（需服务串联） |
| **标准成本 vs 实际差异报表** | 全仓 servicedef **无** StandardCost/Variance 命名服务（Explore 确认） | 缺口 |
| **新增建议** | `CarpaiCostVariance`（productId/workEffortId/varianceType MATERIAL_PRICE/MATERIAL_QTY/LABOR_RATE/LABOR_EFF/OVERHEAD/stdAmount/actualAmount/amount/fromDate）+ 服务 `carpaiCalculateCostVariance`（读 `CostComponent` 标准 vs `AcctgTransEntry`+`CarpaiCostSnapshot` 实际） | 缺口 |

## 5. 线平衡 / 防错 / TPM / OEE / 效率趋势看板

| 工具 | 落点 | 状态 |
|---|---|---|
| 线平衡率/产线效率 | 无工序级 CT 数据（见第 3 节），**依赖 `CarpaiLineOperation.cycleTimeStd` 新表后**由 `carpaiGetLineBalance` 计算 | 缺口 |
| 防错 Poka-Yoke | 最接近：`CarpaiQcPlan/QcOrder/QcOrderItem/QcDisposition`（检验计划/检验单/处置）→ [entitymodel-qc.xml L42-163](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/entitydef/entitymodel-qc.xml#L42-L163)；**无「防错装置/检查点配置」实体** | 半空白 |
| TPM | 维护计划近似：`FixedAssetMaint`（intervalQuantity/intervalUomId 预防性维护）→ [accounting-entitymodel.xml L800-820](file:///d:/studying/Carpfamily/SOFBiz/applications/datamodel/entitydef/accounting-entitymodel.xml#L800-L820)；**无保养工单/点检记录实体** | 半空白 |
| OEE | 三因子原料已备（停机→第 2 节新表；产量→`CarpaiMesWorkOrderSync.goodQtyTotal`；合格率→`CarpaiProcessingYield`），**缺计算服务 `carpaiGetOee`** | 缺口 |
| 效率趋势看板 | 服务面已有 `carpaiMesDashboard`（[mes-services.xml L40-217](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/servicedef/mes-services.xml#L40-L217)）可扩聚合维度；前端 Medusa Admin 定制页（现 `erp/growth/live` 三域）加 IE 域页面 | 已有骨架 |
| **新增建议（防错/TPM）** | `CarpaiPokaYokeCheck`（lineId/opSeqId/checkType/checkpoint 配置）+ `CarpaiAssetInspection`（点检记录，挂 FixedAsset） | 缺口 |

## 6. 缺口汇总（按优先级，全部按 carpai 命名约定新增）

> **IE-COST-1 已落（2026-12-30，spec 见 [ie-cost-mapping/spec.md](../../.trae/specs/ie-cost-mapping/spec.md)）**：第 1 项 `CarpaiStdRoute` + 第 3 项 `CarpaiDowntime`（新 trunk 无 Lookup 实体，原因字典改用自研 `CarpaiDowntimeReason` 表 8 条 seed）+ 服务族中 `carpaiGetFacilityUtilization`（重叠停机区间并集去重，利用率=可用−停机）。冒烟 21/21 全绿、契约 CONSISTENCY OK。动作时间库 `CarpaiActionStd` 独立成表顺延（本轮以 `CarpaiStdRoute.actionMinutes/allowancePct` 字段承载）。
>
> **IE-COST-2 已落（2026-12-31，spec 见 [ie-cost-mapping/spec-ie-cost-2.md](../../.trae/specs/ie-cost-mapping/spec-ie-cost-2.md)）**：第 2/4/5 项全部补齐 + 服务族 5/5 齐。`CarpaiManufacturingLine`/`CarpaiLineOperation`（节拍=日可用分钟÷日需求，线平衡率 ΣCT/(N×maxCT) 冒烟实测 75.00）、`CarpaiCostVariance`（5 类型、UPSERT 重算、LABOR_EFF 自动推导标准额）、`CarpaiPokaYokeCheck`/`CarpaiAssetInspection`（执行留痕、周期推导下次应检、缺检预警）；服务 `carpaiIec2GetOee`（三因子，availability 实测 93.75）/`carpaiIec2GetLineBalance`/`carpaiIec2GetLaborEfficiency`/`carpaiIec2CalculateCostVariance`。落 `entitydef/entitymodel-iec2.xml` + `servicedef/ie2-services.xml` + `/ie/v1/*` 追加 9 资源，错误码 §2.19（11 码）。冒烟 42/42 全绿、契约 CONSISTENCY OK。
>
> **IE-COST-3 已落（2026-12-31，spec 见 [ie-cost-mapping/spec-ie-cost-3.md](../../.trae/specs/ie-cost-mapping/spec-ie-cost-3.md)）**：§6 剩余 4 方向全部补齐。①`CarpaiWorkstationSample` 工位状态抽样（记录/列表聚合，workPct=WORKING 占比实测 66.67）；②OEE 线级下钻 `carpaiIec3GetLineOee`（REST `/ie/v1/lines/{lineId}/oee`）+ `TechDataCalendar` 日历化可用分钟（周容量逐日折算，`calendarConfigured` 标志，既有 `carpaiIec2GetOee` 同步升级，无日历回退自然分钟 10080/false 实测）；③标准成本差异自动对账引擎 `carpaiIec3ReconcileCostVariance`（实际侧自动取数：MATERIAL←BatchIssue×CostSnapshot 价/LABOR←MesReport 工时×StdRoute 费率/OVERHEAD←AcctgTransEntry 借方，UPSERT + sources 透明，缺源 42272）；④`CarpaiActionStd` 动作时间库（actionCode 唯一 40925）+ `CarpaiStdRoute.actionStdId` 软引用。落 `entitydef/entitymodel-iec3.xml` + `servicedef/ie3-services.xml`（6 服务）+ `/ie/v1/*` 追加 5 资源，错误码 §2.20（5 码：40451/40452/40925/42271/42272）。冒烟 43/43 全绿、契约 CONSISTENCY OK。**附带修复**：IE-COST-1/2 存量 11 处 `EntityQuery.where` 链式调用条件覆盖 bug（OFBiz `where` 每次调用覆盖上一次条件，链式只留最后一个条件——线工序/防错检查点冲突校验、标准路线/差异 UPSERT 唯一键查找均因此失真），全部改为单 `EntityCondition` AND 合并。
>
> **IE-COST-4 已落（2027-01-01，spec 见 [ie-cost-mapping/spec-ie-cost-4.md](../../.trae/specs/ie-cost-mapping/spec-ie-cost-4.md)）**：用户确认扩展方向——人机工效（工效学）风险登记。`CarpaiErgoAssessment` 评估事件（工位 × 方法 RULA/REBA/NIOSH/CUSTOM 留痕 × 统一 4 档风险分级服务端自动推导：score<3 低 / 3-6 中 / 6-8 高 / ≥8 严重 × 开放/闭环状态），与 `CarpaiWorkstationSample`（工位状态抽样）正交——前者记录"工位当时处于什么状态"，本实体记录"该工位岗位的人机工效风险有多大、是否已闭环"。服务 `carpaiIec4SaveErgoAssessment`（创建/更新，riskLevel 不接受调用方传入、改分重推导，method/score 域/枚举校验 42273，facility 不存在 42267，line 不存在 40446）+ `carpaiIec4ListErgoAssessments`（6 字段过滤 + 窗口 + riskSummary 分级计数占比 + openCount + 单查 40453）。落 `entitydef/entitymodel-iec4.xml` + `servicedef/ie4-services.xml`（2 服务）+ `/ie/v1/ergo-assessments[/{assessmentId}]` 追加 2 资源，错误码 §2.21（2 码：40453/42273）。Admin `ie` 域看板第 7 Tab「人机工效」（riskSummary 4 卡 + 列表 + 登记/更新闭环表单）。契约 CONSISTENCY OK。

| # | 新增实体 | 支撑的主题 | 一句话 | 状态 |
|---|---|---|---|---|
| 1 | `CarpaiStdRoute` | 1/3 | 产品×工序标准工时与动作时间库（MTM/MOD 落库） | ✅ IE-COST-1 |
| 2 | `CarpaiManufacturingLine` + `CarpaiLineOperation` | 3/5 | 产线拓扑、工序 CT/节拍主数据，线平衡与 OEE 的前置 | ✅ IE-COST-2 |
| 3 | `CarpaiDowntime`（+ `CarpaiDowntimeReason` 字典） | 2/5 | 设备停机台账，设备利用率与 OEE 时间开动率 | ✅ IE-COST-1 |
| 4 | `CarpaiCostVariance` | 4 | 标准成本差异（价/量/效率/能力四维） | ✅ IE-COST-2 |
| 5 | `CarpaiPokaYokeCheck` + `CarpaiAssetInspection` | 5 | 防错检查点与 TPM 点检 | ✅ IE-COST-2 |
| 6 | 服务族 `carpaiGetOee / carpaiGetLineBalance / ~~carpaiGetFacilityUtilization~~ / carpaiGetLaborEfficiency / carpaiCalculateCostVariance` | 1-5 | 计算层；REST 挂 `api/carpai.rest.xml` 新 `/ie/v1/*` 资源组，Admin 前端加 `ie` 域看板页 | 5/5 ✅ + Admin `ie` 域看板页已落地（2026-12-31，6 Tab，浏览器实测全绿） |
| 7 | `CarpaiWorkstationSample` / `CarpaiActionStd` | 1/3 | 工位状态抽样 + 动作时间库（独立表），IE-COST-3 | ✅ IE-COST-3 |
| 8 | `CarpaiErgoAssessment` | 5 | 人机工效（工效学）风险登记与闭环，统一 4 档分级 | ✅ IE-COST-4 |

**可立即复用的地基**（不动）：`TimeEntry/Timesheet`、`WorkEffort(+/Status)`、`CarpaiMes*` 同步与看板、`CarpaiCostSnapshot/CarpaiProductCost/CarpaiCostRate`、`CostComponent(Calc)`、`AcctgTrans(+/Entry)` + 差异科目枚举、`CarpaiProcessingYield`、`FixedAssetMaint`、`CarpaiQc*`。
