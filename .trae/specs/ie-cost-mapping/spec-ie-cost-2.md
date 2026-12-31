# IE 产线拓扑/节拍 · 标准成本差异 · 防错/TPM · OEE/线平衡服务（IE-COST-2）实施规格

- 状态：**Verified**（P0–P4 全闭环，2026-12-31；冒烟 42/42 全绿，契约 CONSISTENCY OK；P5 Medusa Admin 看板已落地，2026-12-31 浏览器实测全绿）
- 日期：2026-12-31
- 上游规划：[docs/blueprints/ie-cost-analysis-mapping.md](../../../docs/blueprints/ie-cost-analysis-mapping.md)（§6 缺口清单）
- 前置轮次：IE-COST-1（`CarpaiStdRoute`/`CarpaiDowntime`/`CarpaiDowntimeReason` + 6 服务，已 Verified）
- 本轮范围：§6 缺口第 **2** 项（`CarpaiManufacturingLine`+`CarpaiLineOperation` 产线拓扑/工序 CT/节拍）、第 **4** 项（`CarpaiCostVariance` 标准成本差异）、第 **5** 项（`CarpaiPokaYokeCheck`+`CarpaiAssetInspection` 防错+TPM 点检）、第 **6** 项服务族剩余 4 个（`carpaiGetOee`/`carpaiGetLineBalance`/`carpaiGetLaborEfficiency`/`carpaiCalculateCostVariance`）。
- 关联技能：`ofbiz-contract-check`（四方契约一致性）、`local-stack-recovery`（本地环境）
- 权威落点：**OFBiz 权威**，全部落 `plugins/carpai-erp-bridge`；REST 追加 `/ie/v1/*` 资源组；不新建插件、不动 `carpai-erp` 成本族。

---

## 0. 已确认决策

| 决策点 | 结论 |
|---|---|
| 本轮交付 | 5 新实体（线/线工序/成本差异/防错检查点/TPM 点检）+ 10 服务 + `/ie/v1` 追加 13 资源 + 错误码 12 个登记 + 冒烟 + 契约终检 |
| 落点插件 | `carpai-erp-bridge`（包名 `carpai.erp`，实现类 `org.apache.carpai.bridge`）；新文件独立：`entitymodel-iec2.xml` + `ie2-services.xml` + `CarpaiIec2Services.groovy`（复用 `CarpaiIecSupport` 工具类，不新建 Support） |
| 枚举承载 | 状态/类型一律字符串常量（`LINE_STATUS_*`/`VARIANCE_TYPES`/`CHECK_TYPES`/`CHECK_RESULTS`/`INSPECT_PERIODS`/`INSPECT_RESULTS`），与 `mesStatus` 同风格，**不建字典表**（无运行库自愈需求） |
| 权限 | 管理端 JWT（REST 默认 auth=true）；**写**=保存线/线工序/防错检查点/点检记录/差异计算（`CarpaiIecSupport.isIecWriter`：FULLADMIN/CARPAI_FAC_ADMIN）；**只读**=列表/详情/OEE/线平衡/人效 |
| 节拍口径 | 线级 `taktMinutesPerPiece`：`dailyDemand` 与 `availableMinutesPerDay` 均传时 = 可用分钟÷日需求（6 位小数）；缺参为 null 并回 `taktComputed=false`，不报错 |
| 线平衡口径 | `balancePct = ΣcycleTimeStd / (N × maxCT) × 100`（N=工序数）；`bottleneckOpSeqId` = maxCT 工序；空线（N=0）→ **42268** |
| OEE 口径（facility 级） | 时间开动率 `availability = 1 − 停机并集/窗口自然分钟`（复用 `CarpaiIecSupport.unionMinutes`，口径同 `carpaiIecGetFacilityUtilization`）；性能率 `performance = min(1, 理论应产件数/窗口实际运行分钟)` 其中 理论应产件数 = runMinutes ÷ ΣCT(线工序)（无 CT 数据时 = 1.0 并回 `performanceComputed=false`）；良率 `quality = good/(good+scrap+rework)`（窗口内 MES 工单累计，分母 0 → **42270**）；`oee = 三因子乘积`（4 位小数百分比） |
| 人效口径 | 按 `productId` 聚合：实际人工小时 = Σ`CarpaiMesReport.laborHours`（reportType=TIME，经 workEffort 归属产品）；标准小时 = Σ(`CarpaiStdRoute` ACTIVE stdMinutes×laborCount/60) × `WorkEffort.quantityProduced`；`efficiencyPct = stdHours/actualHours × 100`（actualHours≤0 → **42269**）；`laborCost = actualHours × ratePerHour`（首条 ACTIVE 工序 ratePerHour，缺失 null） |
| 差异口径 | 5 类型 `MATERIAL_PRICE/MATERIAL_QTY/LABOR_RATE/LABOR_EFF/OVERHEAD`；**实际侧**（actualHours/actualAmount）必填由调用方或上游对账服务提供，**标准侧**：LABOR_EFF 可省 actual 时从 `CarpaiStdRoute`+`WorkEffort.quantityProduced` 推导 stdHours；`amount = actual − std`（正=超支不利差异）；唯一键 `(workEffortId, productId, varianceType)` 重算覆盖（UPSERT 语义） |
| 错误码段 | 新增 12 码：`40315/40446/40447/40448/40449/40450/42267/42268/42269/42270` + 复用既有 `40922`（标准工时冲突）/`42265`（无）。初稿 `40923/40924` 经 Grep 确认 `40923` 已被 QC AQL 占用、`40924` 未占用但为保持 409 段紧凑性改用新码 `40924` 唯一键冲突（线工序/防错/点检/差异四类冲突统一一码，message 区分） |
| 不提交 git | 与并行会话同仓，只落工作区，不 commit/push |

> **实施修正位（P0 确认后冻结）**：新错误码 12 个 = `40315`（403 非写权限 IE2 写服务）、`40446`（产线不存在）、`40447`（线工序不存在）、`40448`（防错检查点不存在）、`40449`（点检计划/记录不存在）、`40450`（成本差异行不存在）、`40924`（唯一键冲突：线工序 (lineId,opSeqId)/防错 (lineId,opSeqId,checkType)/点检重复登记/差异重算并发冲突）、`42267`（IE2 参数非法：缺参/枚举非法/引用不存在/区间非法）、`42268`（线平衡不可计算：线无工序或 CT 全空）、`42269`（人效不可计算：无标准工时或实际小时 ≤ 0）、`42270`（OEE/差异窗口或数据非法：窗口倒置、产量分母为 0、差异金额非法）。全仓 Grep 确认未占用（40923 已占用，弃用）。

## 1. 目标与非目标

### 1.1 目标（本地可验证）

1. 产线拓扑主数据：`CarpaiManufacturingLine`（线挂 facility）+ `CarpaiLineOperation`（线内工序 CT/标准人数），同线唯一 opSeqId；线级节拍（日需求÷可用分钟）。
2. 线平衡服务 `carpaiGetLineBalance`：ΣCT/(N×maxCT)、瓶颈工序、节拍对照（takt vs maxCT 瓶颈 → `bottleneckExceedsTakt` 标志）。
3. OEE 服务 `carpaiGetOee`（facility 级三因子，数据源 `CarpaiDowntime`+`CarpaiMesWorkOrderSync`+线 CT）。
4. 人效服务 `carpaiGetLaborEfficiency`（产品级 标准小时 vs 实际小时、效率%、人工成本）。
5. 标准成本差异：`CarpaiCostVariance` + `carpaiCalculateCostVariance`（5 类型、UPSERT 重算）+ `carpaiListCostVariances`。
6. 防错/TPM：`CarpaiPokaYokeCheck`（检查点配置+执行结果留痕）+ `CarpaiAssetInspection`（点检计划/执行，挂 FixedAsset 软引用 + facility）。
7. 契约四方一致 + HTTP 冒烟全绿。

### 1.2 非目标（本轮不做）

- 动作时间库 `CarpaiActionStd` 独立成表（仍由 `CarpaiStdRoute.actionMinutes/allowancePct` 承载）。
- 工位状态抽样事件实体（工作抽样半段，后续轮）。
- ~~Medusa Admin UI / 看板前端~~（**已提前落地**，见 §9 P5，2026-12-31）。
- 日历化 OEE（`TechDataCalendar` 与 facility 无关联键，沿用自然分钟兜底 + `calendarConfigured=false` 标志）。
- OEE 线级下钻（本轮 facility 级；线级通过线→facility 复用同口径，不在 REST 单列）。
- 差异自动对账引擎（实际侧金额由调用方/后续成本对账服务提供，本轮服务只算差与留痕）。

## 2. 实体设计（新增 5 实体，无 seed 字典）

落点：`plugins/carpai-erp-bridge/entitydef/entitymodel-iec2.xml`（新建）。

### 2.1 CarpaiManufacturingLine（产线）

| 字段 | 类型 | 说明 |
|---|---|---|
| `lineId` | id (PK) | 主键 |
| `lineName` | name | 线名 |
| `facilityId` | id | 所属工厂/车间（Facility 软引用，存在性校验） |
| `taktMinutesPerPiece` | fixed-point | 节拍（分钟/件，日需求÷可用分钟，缺参 null） |
| `availableMinutesPerDay` | fixed-point (opt) | 日可用分钟（节拍计算输入） |
| `dailyDemand` | numeric (opt) | 日需求件数（节拍计算输入） |
| `taktComputed` | indicator | 节拍是否由服务按口径计算（N=手工录入） |
| `statusId` | id | `LINE_STATUS_ACTIVE/LINE_STATUS_DISABLED` |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC2_LINE_FAC`（facilityId, statusId）。

### 2.2 CarpaiLineOperation（线内工序 CT）

| 字段 | 类型 | 说明 |
|---|---|---|
| `lineOpId` | id (PK) | 主键 |
| `lineId` | id | 线（软引用，存在性校验） |
| `opSeqId` | numeric | 工序序号（010/020 步进 10，线内唯一） |
| `operationName` | name (opt) | 工序名 |
| `cycleTimeStd` | fixed-point (opt) | 工序标准周期时间 CT（分钟/件） |
| `laborCount` | numeric (opt) | 并行人数（默认 1） |
| `workstationFacilityId` | id (opt) | 工位（Facility 软引用） |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC2_LOP_UQ`（lineId, opSeqId **唯一**）；`CARPAI_IEC2_LOP_LINE`（lineId, opSeqId 排序用途由唯一索引覆盖）。

### 2.3 CarpaiCostVariance（标准成本差异）

| 字段 | 类型 | 说明 |
|---|---|---|
| `varianceId` | id (PK) | 主键 |
| `productId` | id | 产品（存在性校验） |
| `workEffortId` | id (opt) | 工单（如可归因） |
| `varianceType` | id | `MATERIAL_PRICE/MATERIAL_QTY/LABOR_RATE/LABOR_EFF/OVERHEAD` |
| `stdAmount` | currency-amount (opt) | 标准金额（LABOR_EFF 未传时推导 stdHours×rate，其余必填） |
| `actualAmount` | currency-amount | 实际金额（必填） |
| `stdHours` | fixed-point (opt) | 标准小时（人工类留痕） |
| `actualHours` | fixed-point (opt) | 实际小时（人工类留痕） |
| `rateStd` | fixed-point (opt) | 标准费率（人工 RATE 类留痕） |
| `rateActual` | fixed-point (opt) | 实际费率（人工 RATE 类留痕） |
| `amount` | currency-amount | 差异 = actual − std（正=超支） |
| `asOfDate` | date-time | 差异归属时间 |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC2_VAR_UQ`（workEffortId, productId, varianceType **唯一**，重算覆盖）；`CARPAI_IEC2_VAR_PROD`（productId, asOfDate）；`CARPAI_IEC2_VAR_TYPE`（varianceType）。

### 2.4 CarpaiPokaYokeCheck（防错检查点）

| 字段 | 类型 | 说明 |
|---|---|---|
| `checkpointId` | id (PK) | 主键 |
| `lineId` | id | 线（存在性校验） |
| `opSeqId` | numeric | 工序序号（线内） |
| `checkType` | id | `SENSOR/VISION/BARCODE/TORQUE/WEIGHT/COUNT/OTHER` |
| `checkItemName` | name (opt) | 检查项名 |
| `failureAction` | id | `STOP_LINE/ALARM/LOG`（缺省 ALARM） |
| `statusId` | id | `CHECK_STATUS_ACTIVE/CHECK_STATUS_DISABLED` |
| `lastCheckResult` | id (opt) | 最近一次结果 `CHECK_RESULT_PASS/CHECK_RESULT_FAIL` |
| `lastCheckedDate` | date-time (opt) | 最近检查时间 |
| `failCount` | numeric | 累计失败次数（初始 0） |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC2_PK_UQ`（lineId, opSeqId, checkType **唯一**）；`CARPAI_IEC2_PK_LINE`（lineId, statusId）。

### 2.5 CarpaiAssetInspection（TPM 点检）

| 字段 | 类型 | 说明 |
|---|---|---|
| `inspectionId` | id (PK) | 主键 |
| `assetId` | id (opt) | 固定资产（FixedAsset 软引用，可不挂资产） |
| `facilityId` | id | 设施（存在性校验） |
| `periodType` | id | `DAILY/WEEKLY/MONTHLY/QUARTERLY/YEARLY`（点检周期） |
| `checkItemName` | name (opt) | 点检项 |
| `lastInspectionDate` | date-time (opt) | 上次点检日期（首检为空） |
| `nextInspectionDate` | date-time (opt) | 下次应检日期（按周期推导） |
| `result` | id (opt) | `INSPECT_RESULT_OK/INSPECT_RESULT_ABNORMAL/INSPECT_RESULT_REPAIR` |
| `operatorUserLogin` | id-vlong (opt) | 点检人 |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC2_AI_ASSET`（assetId, facilityId）；`CARPAI_IEC2_AI_NEXT`（nextInspectionDate）。

## 3. 服务契约（servicedef/ie2-services.xml，新建）

统一实现 `CarpaiIec2Services.groovy`（`org.apache.carpai.bridge`），`engine="groovy" auth="true" use-transaction="false"`；信封 OUT 同 IE-COST-1：`data(Map)/code(Integer)/message(String)/httpResponseStatus(Integer)`。

### 3.1 carpaiIec2SaveLine — 保存产线（创建/更新）

IN（全 optional String）：`lineId, lineName, facilityId, taktMinutesPerPiece, availableMinutesPerDay, dailyDemand, statusId, remarks`。
- 创建：`lineName/facilityId` 必填；facility 不存在 **42267**；status 缺省 `LINE_STATUS_ACTIVE`。
- 节拍：`availableMinutesPerDay` 与 `dailyDemand` 均传 → `taktMinutesPerPiece = available/demand`（6 位小数），`taktComputed=Y`；否则保留传入值（缺则 null）。
- 更新：lineId 有 → 覆盖显式传入字段；节拍按新输入重算。
- OUT data：`{line: <lineView>, taktComputed}`；创建 201 / 更新 200。
- 写权限校验（非写权限 **40315**）。

### 3.2 carpaiIec2SaveLineOperation — 保存线工序（创建/更新）

IN：`lineOpId, lineId, opSeqId, operationName, cycleTimeStd, laborCount, workstationFacilityId, remarks`。
- 创建：`lineId/opSeqId` 必填；line 不存在 **40446**；`(lineId,opSeqId)` 已存在 **40924**；`cycleTimeStd` 传则必须 >0 否则 **42267**；workstation facility 传则校验存在 **42267**。
- 更新：lineOpId 有 → 覆盖显式字段，不改 (lineId,opSeqId)。
- OUT data：`{lineOp: <lineOpView>}`；创建 201 / 更新 200。

### 3.3 carpaiIec2ListLines — 产线列表/详情（含工序展开）

IN：`lineId, facilityId, statusId, pageSize, pageIndex`（全 optional）。
OUT data：`{items:[<lineView + operations:[...]>], count, pageSize, pageIndex}`；`lineId` 传入返回单对象，不存在 **40446**。

### 3.4 carpaiIec2GetLineBalance — 线平衡率

IN：`lineId`（必填）。
算法：线工序按 opSeqId 排序；`sumCT=ΣcycleTimeStd`（null 不计入并 `ctComplete=false` 标记）；`maxCT`、`N`=有效 CT 工序数；`balancePct = sumCT/(N×maxCT)×100`（2 位小数）；`bottleneckOpSeqId`=maxCT 工序；`bottleneckExceedsTakt` = (takt 存在 && maxCT > takt) 布尔。
- 线不存在 **40446**；N=0（无工序或 CT 全空）→ **42268**。
- OUT data：`{lineId, opCount, ctComplete, sumCycleTime, maxCycleTime, balancePct, bottleneckOpSeqId, taktMinutesPerPiece, bottleneckExceedsTakt, operations:[{opSeqId, cycleTimeStd, ratioPct}]}`（ratioPct=CT/maxCT×100）。

### 3.5 carpaiIec2GetOee — OEE 三因子（facility 级）

IN：`facilityId`（必填）、`lineId`（opt，提供 CT 性能因子）、`windowFrom/windowThru`（opt，默认最近 7 天）。
算法：
1. 窗口 `windowThru ≤ windowFrom` → **42270**；facility 不存在 → **42267**。
2. 时间开动率：窗口内 `CarpaiDowntime`（facilityId）区间并集 `downtimeMinutes`；`runMinutes = availableMinutes − downtimeMinutes`（available=窗口自然分钟，`calendarConfigured=false`）；`availabilityPct = run/available×100`。
3. 性能率：`lineId` 传且线工序 CT 齐全 → `theoreticalCapacity = runMinutes ÷ ΣCT`；窗口内该 facility 的 `CarpaiMesWorkOrderSync`（COMPLETED/IN_PROGRESS 均计累计）`goodQtyTotal` 合计 = `goodQty`；`performancePct = min(1, goodQty/theoreticalCapacity)×100`；无 CT 数据 → `performancePct=100.0` 且 `performanceComputed=false`。
4. 良率：窗口内（`lastReportTs` 在窗口）该 facility 工单 `good/scrap/rework` 合计；分母 0 → **42270**；`qualityPct = good/(good+scrap+rework)×100`。
5. `oeePct = availability × performance × quality / 10000`（4 位小数）。
- OUT data：`{facilityId, windowFrom, windowThru, availableMinutes, downtimeMinutes, runMinutes, goodQty, scrapQty, reworkQty, availabilityPct, performancePct, performanceComputed, qualityPct, oeePct, calendarConfigured}`。

### 3.6 carpaiIec2GetLaborEfficiency — 产品级人效

IN：`productId`（必填）、`windowFrom/windowThru`（opt 最近 30 天）。
算法：
1. 产品无 ACTIVE `CarpaiStdRoute` → **42269**；窗口倒置 → **42267**。
2. 实际人工小时：窗口内该产品工单（`CarpaiMesWorkOrderSync.workEffortId` 经 productId 过滤）对应 `CarpaiMesReport`（reportType=TIME）`ΣlaborHours`；`actualHours ≤ 0` → **42269**。
3. 标准小时：窗口内该产品 `WorkEffort.quantityProduced` 合计 × `Σ(op: stdMinutes×laborCount)/60`（ACTIVE 路线工序级标准件时求和）→ `stdHours`。
4. `efficiencyPct = stdHours/actualHours×100`（2 位小数）；`laborCost = actualHours × ratePerHour`（首条 ACTIVE 工序 ratePerHour，缺失 null）。
- OUT data：`{productId, windowFrom, windowThru, actualHours, stdHours, standardMinutesPerPiece, efficiencyPct, laborCost, ratePerHour}`。

### 3.7 carpaiIec2CalculateCostVariance — 计算/登记成本差异

IN：`productId, workEffortId, varianceType, stdAmount, actualAmount, stdHours, actualHours, rateStd, rateActual, asOfDate, remarks`。
- 必填：`productId/varianceType/actualAmount`；`varianceType` 不在 5 枚举 → **42267**；产品不存在 **42267**；`workEffortId` 传则校验 WorkEffort 存在 **42267**。
- 标准侧：`varianceType=LABOR_EFF` 且 `stdAmount` 缺 → 推导（标准件时×产量×ratePerHour，数据不足时退回必填报错 **42267**）；其余类型 `stdAmount` 必填 → 缺 **42267**；`actualAmount < 0` 或 `stdAmount < 0` → **42267**。
- `amount = actualAmount − stdAmount`；唯一键 `(workEffortId, productId, varianceType)` 已存在 → 覆盖更新（UPSERT，message 提示已重算）。
- OUT data：`{variance: <varianceView>, recalculated: boolean}`；201/200。写权限（**40315**）。

### 3.8 carpaiIec2ListCostVariances — 差异列表

IN：`productId, workEffortId, varianceType, windowFrom, windowThru, pageSize, pageIndex`（全 optional）。
OUT data：`{items:[...], count, pageSize, pageIndex, totalAmount}`（窗口内 amount 求和，正=净超支）。

### 3.9 carpaiIec2SavePokaYoke — 防错检查点（创建/更新/执行）

IN：`checkpointId, lineId, opSeqId, checkType, checkItemName, failureAction, statusId, lastCheckResult, remarks`。
- 创建：`lineId/opSeqId/checkType` 必填；line 不存在 **40446**；checkType 非法 **42267**；`(lineId,opSeqId,checkType)` 冲突 **40924**；failureAction 缺省 `ALARM`。
- **执行语义**：`lastCheckResult` 传（PASS/FAIL）→ 更新 `lastCheckResult/lastCheckedDate=now`，FAIL 时 `failCount+1` 并回 `failureAction`（供前端弹停线提示）；`statusId` 传则覆盖。
- OUT data：`{checkpoint: <checkpointView>}`。写权限（**40315**）。

### 3.10 carpaiIec2RecordInspection — TPM 点检登记/执行

IN：`inspectionId, assetId, facilityId, periodType, checkItemName, result, operatorUserLogin, remarks`。
- 登记（无 inspectionId）：`facilityId/periodType` 必填；facility 不存在 **42267**；assetId 传则校验 FixedAsset 存在 **42267**；periodType 非法 **42267**；`nextInspectionDate` 按周期从 today 推导（DAILY+1d/WEEKLY+7d/MONTHLY+1m/QUARTERLY+3m/YEARLY+1y）。
- 执行（有 inspectionId）：记录不存在 **40449**；`result` 传 → 更新 result/lastInspectionDate=now，nextInspectionDate 按周期从 now 重新推导。
- OUT data：`{inspection: <inspectionView>}`。写权限（**40315**）。

### 3.11 carpaiIec2ListPokaYokes / carpaiIec2ListInspections — 列表

IN：`lineId, statusId, checkType, pageSize, pageIndex`（poka-yoke）；`facilityId, assetId, periodType, dueWithinDays, pageSize, pageIndex`（点检；`dueWithinDays` 过滤 nextInspectionDate ≤ now+N 天，支持缺检预警）。
OUT data：`{items:[...], count, pageSize, pageIndex}`。

> 服务总数 11 个（§3.1–§3.11，其中 3.11 为两个列表服务）。

## 4. REST 契约（api/carpai.rest.xml 追加 /ie/v1 资源组）

管理端默认 auth=true，与既有 /ie/v1 同口径：

| 方法 | 路径 | 服务 |
|---|---|---|
| POST | `/ie/v1/lines` | carpaiIec2SaveLine |
| GET | `/ie/v1/lines` | carpaiIec2ListLines |
| GET | `/ie/v1/lines/{lineId}` | carpaiIec2ListLines（透传） |
| POST | `/ie/v1/lines/{lineId}/operations` | carpaiIec2SaveLineOperation（lineId 透传+body） |
| GET | `/ie/v1/lines/{lineId}/balance` | carpaiIec2GetLineBalance |
| GET | `/ie/v1/facilities/{facilityId}/oee` | carpaiIec2GetOee |
| GET | `/ie/v1/products/{productId}/labor-efficiency` | carpaiIec2GetLaborEfficiency |
| POST | `/ie/v1/cost-variances` | carpaiIec2CalculateCostVariance |
| GET | `/ie/v1/cost-variances` | carpaiIec2ListCostVariances |
| POST | `/ie/v1/poka-yokes` | carpaiIec2SavePokaYoke |
| GET | `/ie/v1/poka-yokes` | carpaiIec2ListPokaYokes |
| POST | `/ie/v1/inspections` | carpaiIec2RecordInspection |
| GET | `/ie/v1/inspections` | carpaiIec2ListInspections |

## 5. 错误码（追加登记 `contracts/errors/error-codes.md` §2.19）

| HTTP | code | 场景 |
|---|---|---|
| 403 | `40315` | 非写权限（非 FULLADMIN/CARPAI_FAC_ADMIN）调用 IE2 写服务（保存线/线工序/防错/点检/差异计算） |
| 404 | `40446` | 产线（CarpaiManufacturingLine）不存在 |
| 404 | `40447` | 线工序（CarpaiLineOperation）不存在 |
| 404 | `40448` | 防错检查点（CarpaiPokaYokeCheck）不存在 |
| 404 | `40449` | TPM 点检记录（CarpaiAssetInspection）不存在 |
| 404 | `40450` | 成本差异行（CarpaiCostVariance）不存在 |
| 409 | `40924` | 唯一键冲突：线工序 (lineId,opSeqId) / 防错 (lineId,opSeqId,checkType) / 差异 (workEffortId,productId,varianceType) 并发冲突（差异 UPSERT 正常重算不报此码，仅乐观锁竞争场景） |
| 422 | `42267` | IE2 参数非法：缺参、枚举非法（statusId/checkType/failureAction/periodType/result/varianceType）、引用实体不存在（facility/line/product/workEffort/fixedAsset）、金额/CT 非正、窗口倒置 |
| 422 | `42268` | 线平衡不可计算：线无工序或 CT 数据全空 |
| 422 | `42269` | 人效不可计算：产品无 ACTIVE 标准工时，或实际人工小时 ≤ 0 |
| 422 | `42270` | OEE 不可计算：窗口倒置/产量分母（good+scrap+rework）为 0/差异金额非法 |

## 6. 验收标准（全部 ✅，2026-12-31 实测）

- [x] 实体建表：5 表随 OFBiz detached 重启自动建出（`CARPAI_MANUFACTURING_LINE/CARPAI_LINE_OPERATION/CARPAI_COST_VARIANCE/CARPAI_POKA_YOKE_CHECK/CARPAI_ASSET_INSPECTION`），冒烟写入/查询/唯一键冲突全通。
- [x] HTTP 冒烟 **42/42 PASS**（`plugins/carpai-erp-bridge/smoke/ie2-smoke.sh` + 前置造数 `smoke/ie2-seed.cjs`，8443 JWT）：
  - 无 Bearer 401；建线节拍自动计算（480/240=2.000000，`taktComputed=true`）；
  - 线工序 ×3（CT 1.0/2.0/1.5）+ 同序冲突 40924；
  - 线平衡：balancePct=**75.00**（4.5/(3×2.0)）、瓶颈 opSeqId=20；空线 42268；
  - OEE（窗口=昨日 00:00→今日 00:00，1440min）：造数停机两段（09:00–10:00 + 09:30–10:30 重叠）并集 90min → availability=**93.75**（硬断言）；quality/performance 受窗口内既有 MES sync 环境数据影响 → 结构断言（因子 ∈(0,100]、performanceComputed=true）；无数据窗口 42270；
  - 人效：造数产品（ACTIVE 路线 12.5min×2人，WE 产量 200，TIME 回传 3.5h）→ efficiencyPct=**2380.95**（83.3333/3.5）、laborCost=**157.50**（3.5×45）；无工单产品 42269；
  - 成本差异：LABOR_EFF 自动推导 stdAmount=**3750.00**（83.333333h×45）；OVERHEAD 登记 amount=250.00 → UPSERT 重算 300.00（recalculated=true）；列表 totalAmount=**−1950.00**（−2250+300，正=净超支口径）；
  - 防错：创建（STOP_LINE）→ 执行 FAIL failCount=1 且回 failureActionOnFail=STOP_LINE；同键冲突 40924；
  - 点检：WEEKLY 登记 nextInspectionDate=today+7d（2027-01-07 实测）；执行 OK 回填 lastInspectionDate=today；缺检预警列表 dueWithinDays=7 命中；记录不存在 40449；
  - 缺参 42267（lineName/stdAmount/非法 checkType/非法 periodType）与 40446/40447 路径全命中；线详情工序展开 3 条。
- [x] `ofbiz-contract-check` CONSISTENCY OK（2026-12-31 终检：Groovy 427 方法、156 numeric + 8 string 错误码全合规登记）。
- [x] CodeNarc 0 error（20 warning，与既有 IE/QC/MES 文件 `catch (Exception)` 风格一致）。
- [x] 错误码 11 个新码（40315/40446/40447/40448/40449/40450/40924/42267/42268/42269/42270）登记 `contracts/errors/error-codes.md` §2.19。
- [x] 本 spec 与 mapping §6 状态列回填（#2/#4/#5 ✅、#6 → 5/5 ✅）。

## 7. 实施状态回填

- P0 spec：✅ 2026-12-31（新错误码 11 个全仓 Grep 未占用；40923 已占用弃用）
- P1 数据层：✅ 5 实体（无 seed 字典，枚举字符串常量）；`ofbiz-component.xml` +model +service-resource 接线
- P2 服务+REST：✅ 11 服务 + `/ie/v1` 追加 9 资源 13 操作 + 错误码 §2.19 登记
- P3 编译+契约检查：✅ CodeNarc 0 error + ofbiz-contract-check CONSISTENCY OK
- P4 冒烟+回填：✅ 42/42 全绿（线平衡 75.00、OEE availability 93.75、人效 2380.95/157.50、差异推导 3750.00/UPSERT −1950.00、点检周期推导 2027-01-07 实测）
- P5 Medusa Admin 看板：✅（2026-12-31，本轮落地）——见下节 P5 记录

**实施踩坑记录（供后续切片参考）**：
1. **裁剪版 OFBiz 实体列名与上游不同**：`PRODUCT` 仅 17 列（无 PRODUCT_TYPE_ID 之外多数选列，直接 `PRODUCT_ID/PRODUCT_TYPE_ID('FINISHED_GOOD')/DESCRIPTION/CREATED_DATE` 可插）；`WORK_EFFORT` 状态列名为 `CURRENT_STATUS_ID`（非 `STATUS_ID`）且可空，`WORK_EFFORT_TYPE_ID` 有效值样例 `PROD_ORDER_HEADER`（`WERE` 不存在）。造数脚本已按此固化（`smoke/ie2-seed.cjs`）。
2. **`CarpaiMesWorkOrderSync` 无 `REMARKS` 列**（MES 实体精简版），造数清理用 `SYNC_ID LIKE 'SMK-IE2-%'` 前缀。
3. **冒烟窗口时间口径**：bash `date` 是机器时区（UTC），服务按 `Asia/Shanghai` 解析 → 造数时间戳一律 `new Date('${yd}T09:00:00+08:00')` 显式东八区；冒烟窗口取「昨日 00:00→今日 00:00」（1440min 整日）避开跨日。
4. **OEE 的 good/scrap/rework 是 facility 级聚合**（窗口内所有产品 sync 行合计），环境残留 MES 冒烟数据会改变 quality 因子 → 冒烟对 availability 硬断言（由造数停机完全决定）、quality/performance 只做结构断言。
5. **Groovy 脚本顶层 `private final` 字段只对 run() 可见**，服务方法里访问会编译失败 → 日志模块名/枚举常量统一放 `CarpaiIecSupport` 静态类。
6. **bash `if` 中 `A && B || C && D` 优先级陷阱**：须写成 `{ A && B; } || { C && D; }`。

## 8. P5 实施记录：Medusa Admin 看板（本轮，2026-12-31）

### 8.1 链路（复用既有 erp/growth/live 三域模式，浏览器不直连 OFBiz）

浏览器 `fetch('/admin/ie/*', credentials:'include')`（仅 Medusa 会话 Cookie）→ `medusa/apps/backend/src/api/admin/ie/**/route.ts` **11 个薄代理路由**（`resolveOrgAdapter(req)` + `sendOrgError`，GET 过滤 query 透传 / POST 白名单字段透传）→ `OfbizAdapterModuleService`（+15 委托方法）→ `OfbizClient`（+15 方法，服务端持 OFBiz JWT：Basic 换票/缓存/续期/single-flight/401 重试，`unwrap()` 解 `{code:0,message,data}` 信封）→ OFBiz `https://localhost:8443/rest/carpai/ie/v1/*`。

### 8.2 路由与页面

- 薄代理 11 路由：`lines`（GET/POST）、`lines/[lineId]`、`lines/[lineId]/operations`（POST）、`lines/[lineId]/balance`、`facilities/[facilityId]/oee`、`facilities/[facilityId]/utilization`、`products/[productId]/labor-efficiency`、`cost-variances`（GET/POST）、`poka-yokes`（GET/POST）、`inspections`（GET/POST）、`downtime`（GET）。
- 页面 `src/admin/routes/ie/page.tsx`：`defineRouteConfig({ label: "IE 生产工程", icon: ChartBar })` 零配置进 Admin 菜单；6 Tab 单页：
  1. **产线拓扑/节拍**（`components/ie/lines-section.tsx`）：线列表+选中线工序条+线平衡卡（42268 空线降级提示）+建线/加工序表单；列表项无 operations 时自动 `GET /lines/{id}` 补拉 `data.line` 详情。
  2. **OEE 三因子**（`oee-section.tsx`）：facilityId + 窗口（1/3/7/14/30 天，`windowFrom/windowThru` 格式 `yyyy-MM-ddTHH:mm`）+ 可选 lineId → OEE 数字卡 + P/A/Q 三因子条 + 利用率对照 + 口径说明。
  3. **人效**（`labor-efficiency-section.tsx`）：productId + 窗口 → 8 指标卡（42269 无工单为预期错误态）。
  4. **标准成本差异**（`cost-variance-section.tsx`）：净差异卡 + 分页列表 + 登记表单（POST 白名单透传，LABOR_EFF 可省 stdAmount）。
  5. **防错检查点**（`poka-yokes-section.tsx`）：列表 + lineId 过滤 + 分页。
  6. **TPM 点检 + 停机台账**（`tpm-section.tsx`）：点检计划（逾期/临期徽章、行高亮）+ 停机台账（接口异常降级不阻塞）。
- 共享：`components/ie/shared.ts`（类型转发 + `ieFetch` + 10 个浏览器端 API + 枚举 label + 格式化）、`components/ie/ui.tsx`（StatCell/SectionError/SectionSkeleton/SectionEmpty）。
- 后端类型/客户端：`ofbiz-adapter/types.ts` 追加 15 个 Ie 类型（含 `IeLineDetail { line }` 单线详情结构）；`client.ts`/`service.ts`/`lib/org-admin.ts` 各 +15 方法/签名。

### 8.3 验证证据（浏览器实测，SSO 登录 admin/FACTORY）

- Tab1：线 10008（SMK IE2 Line A）节拍 2 分/件自动算；3 工序 #10 CT1 / #20 CT2 / #30 CT1.5；线平衡 **75%**、ΣCT 4.50、瓶颈 #20、节拍达标。
- Tab2：OEE **52.06%** = 99.11%（开动）× 52.84%（性能，lineId=10008）× 99.41%（良率）；停机 90 分 2 段、运行 9990 分、合格 1173 / 报废 6 / 返工 1。
- Tab3：净差异 **−1,950.00**、2 条（10007 制造费用 +300.00 超支 / 10006 人工效率 −2,250.00，均 SMK-IE2 造数）。
- Tab4：点检 5 条（10000–10004 每周 Spindle vibration 正常）+ 停机 2 条共 120 分钟（DT_BREAKDOWN 60 / DT_CHANGEOVER 60）。
- 工程质量：`npx tsc -p src/admin/tsconfig.json --noEmit` 0 新增错误、`npx medusa lint` 0 errors（顺带最小修复 bom/efficiency/reports 三页既有 lint error 解除 dev 挡启动）、`npx medusa build` 通过。

**P5 踩坑记录**：
1. **`GET /lines` 列表项不含 operations，`GET /lines/{id}` 返回 `data.line` 单对象**（含 operations 展开）——前端需 detail 补拉，勿假设列表含工序。
2. 运行时 JVM 曾出现 Iec2 部分方法 `MissingPropertyException: No such property: CarpaiIecSupport`（同包类找不到）但同文件另一些方法正常 → **重启 OFBiz 后消失**，疑似 Gradle 增量编译/类缓存竞态；遇该错先重启 OFBiz 再重试，勿信单接口样本。
3. `medusa develop` 启动被 3 个既有页面的 react-refresh lint error 拦截，本轮随页最小修复（箭头函数化 default export + 删无效 eslint-disable 注释）。
4. OFBiz 进程环境需 `CARPAI_USER_TOKEN_SECRET`（`sso-exchange` 缺失时 50301 fail-closed）：`setx` 用户级持久 + `start-ofbiz-ie.bat` 内 `set` 双保险（bat 内 set 对 gradle daemon 链未必生效，setx 后杀全进程重启最稳）。

## 9. 影响面（共享文件增量登记，实际）

| 文件 | 增量 |
|---|---|
| `plugins/carpai-erp-bridge/ofbiz-component.xml` | +1 行 entity-resource（model `entitymodel-iec2.xml`）+1 行 service-resource（`ie2-services.xml`） |
| `plugins/carpai-erp-bridge/api/carpai.rest.xml` | `/ie/v1` 追加 9 资源 13 操作（lines/operations/balance/oee/labor-efficiency/cost-variances/poka-yokes/inspections） |
| `contracts/errors/error-codes.md` | 新增 §2.19 表（11 码） |
| `plugins/carpai-erp-bridge/src/main/groovy/.../CarpaiIecSupport.groovy` | +8 个 IE2 枚举常量（LINE_STATUSES/VARIANCE_TYPES/CHECK_TYPES/FAILURE_ACTIONS/CHECK_STATUSES/CHECK_RESULTS/INSPECT_PERIODS/INSPECT_RESULTS） |
| 新建文件 | `entitydef/entitymodel-iec2.xml`、`servicedef/ie2-services.xml`、`CarpaiIec2Services.groovy`、`smoke/ie2-seed.cjs`、`smoke/ie2-smoke.sh` |

**P5（本轮）Medusa 侧增量**：

| 文件 | 增量 |
|---|---|
| `medusa/apps/backend/src/modules/ofbiz-adapter/types.ts` | +15 个 Ie 类型（`IeLineDetail`/`IeLineBalanceData`/`IeOeeData`/`IeLaborEfficiencyData`/`IeCostVarianceList`/`IePokaYokeList`/`IeInspectionList`/`IeDowntimeList`/`IeUtilizationData` 等） |
| `medusa/apps/backend/src/modules/ofbiz-adapter/client.ts` | +15 方法（`/carpai/ie/v1/*`，GET query / POST `toBakendQcParams` 透传） |
| `medusa/apps/backend/src/modules/ofbiz-adapter/service.ts` | +15 委托方法 |
| `medusa/apps/backend/src/lib/org-admin.ts` | `OrgAdapter` 接口 +15 签名 |
| `medusa/apps/backend/src/api/admin/ie/**` | 新建 11 个薄代理路由 |
| `medusa/apps/backend/src/admin/components/ie/**` | 新建 `shared.ts`/`ui.tsx` + 5 个 section |
| `medusa/apps/backend/src/admin/routes/ie/page.tsx` | 新建 6 Tab 页面（`label: "IE 生产工程"`） |
| `medusa/apps/backend/src/admin/routes/{bom,efficiency,reports}/page.tsx` | 最小 lint 修复（箭头函数 default export / 删无效 eslint-disable），解除 dev 挡启动 |
