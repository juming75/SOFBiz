# IE 工位状态抽样 · OEE 线级下钻+日历化 · 标准成本差异自动对账 · 动作时间库（IE-COST-3）实施规格

- 状态：**Verified**（2026-12-31 完成；P1→P4 全部落地，ie3 冒烟 43/43 全绿 + ie2 回归（OEE 93.75 保持）、契约 CONSISTENCY OK）
- 日期：2026-12-31
- 上游规划：[docs/blueprints/ie-cost-analysis-mapping.md](../../../docs/blueprints/ie-cost-analysis-mapping.md)（§2 工作抽样 / §3 节拍-OEE / §4 标准成本差异 / §1 动作时间库）
- 前置轮次：
  - IE-COST-1（`CarpaiStdRoute`/`CarpaiDowntime`/`CarpaiDowntimeReason` + 利用率 6 服务，Verified）
  - IE-COST-2（`CarpaiManufacturingLine`/`CarpaiLineOperation`/`CarpaiCostVariance`/`CarpaiPokaYokeCheck`/`CarpaiAssetInspection` + 11 服务 + 13 REST，Verified；OEE 为 facility 级、自然分钟兜底、差异实际侧手工登记）
- 本轮范围（用户确认的 §6 剩余 4 方向，顺序 ①→④）：
  1. **工位状态抽样**（mapping §2）：新增 `CarpaiWorkstationSample` 抽样事件实体 + 记录/聚合服务（人/设备状态抽样，工作抽样半段）。
  2. **OEE 线级下钻 + 日历化**（mapping §3）：新增 `carpaiIec3GetLineOee`（线级 OEE，REST 单列 `/ie/v1/lines/{lineId}/oee`）；`TechDataCalendar` 日历化可用分钟替代自然分钟兜底（`calendarConfigured` 标志），并同步升级既有 `carpaiIec2GetOee` 复用同一日历口径。
  3. **标准成本差异自动对账引擎**（mapping §4）：新增 `carpaiIec3ReconcileCostVariance`，实际侧金额自动从 OFBiz 权威源（`CarpaiMesBatchIssue`/`CarpaiCostSnapshot`/`CostComponent`/`CarpaiMesReport`/`AcctgTrans(+Entry)`）取数，替代手工登记，UPSERT 到 `CarpaiCostVariance`。
  4. **动作时间库独立成表**（mapping §1）：新增 `CarpaiActionStd`（MTM/MOD 式动作标准库）+ 保存/列表服务；`CarpaiStdRoute` 增可选 `actionStdId` 软引用（兼容 IE-COST-1 的 `actionMinutes` 快照承载，不破坏既有）。
- 关联技能：`ofbiz-contract-check`（四方契约一致性）、`local-stack-recovery`（本地环境）、`git-slice-commits`（并行会话切片提交）
- 权威落点：**OFBiz 权威**，全部落 `plugins/carpai-erp-bridge`；REST 追加 `/ie/v1/*`；不新建插件、不动 `carpai-erp` 成本族。

---

## 0. 已确认决策

| 决策点 | 结论 |
|---|---|
| 本轮交付 | 2 新实体（`CarpaiWorkstationSample` 工位抽样事件 / `CarpaiActionStd` 动作时间库）+ 6 服务 + `/ie/v1` 追加 5 资源 + 错误码 5 个登记 + 既有 `carpaiIec2GetOee` 日历化升级 + `CarpaiStdRoute.actionStdId` 软引用字段 + 冒烟 + 契约终检 |
| 落点插件 | `carpai-erp-bridge`（包名 `carpai.erp`，实现类 `org.apache.carpai.bridge`）；新文件：`entitydef/entitymodel-iec3.xml` + `servicedef/ie3-services.xml` + `CarpaiIec3Services.groovy`（复用 `CarpaiIecSupport` 工具类，日历化可用分钟 helper 亦入 `CarpaiIecSupport`） |
| 枚举承载 | 状态/类型一律字符串常量，**不建字典表**（沿用 `CarpaiIecSupport` 既有风格）：`WS_SAMPLE_STATUSES`（工位抽样状态）、`SAMPLE_TYPES`（抽样方式）、`ACTION_STD_STATUSES`（动作标准状态）；常量集中登记 `CarpaiIecSupport` |
| 权限 | 管理端 JWT（REST 默认 auth=true）；**写**=登记抽样/对账/动作标准（`CarpaiIecSupport.isIecWriter`：FULLADMIN/CARPAI_FAC_ADMIN）；**只读**=列表/聚合/OEE 线级 |
| ①抽样口径 | `CarpaiWorkstationSample` 单条抽样事件（抽样时刻 × 工位 × 可选操作者 × 状态）；聚合服务回 `statusSummary`（各状态 count + 占比%）+ `workPct`（WORKING 占比，工作抽样核心产出）；窗口 = `[windowFrom, windowThru]` 按 `sampleTime` |
| ②日历化口径 | `TechDataCalendar` 周容量（`mondayCapacity`..`sundayCapacity`，单位**小时/天**）→ 逐日重叠折算分钟：窗口内每个日历日取其星期容量×60，首/末日按窗口覆盖当日比例折算；无日历配置/容量全空 → 回退窗口自然分钟且 `calendarConfigured=false`；有配置 → `calendarConfigured=true`。既有 `carpaiIec2GetOee` 与新增 `carpaiIec3GetLineOee` 共用 `CarpaiIecSupport.calendarAvailableMinutes` |
| ②OEE 线级口径 | `carpaiIec3GetLineOee(lineId)`：availability 用 `line.facilityId` 停机并集 ÷ 日历化可用分钟；performance 用**本线**工序 CT（`ΣCarpaiLineOperation.cycleTimeStd`）理论应产；quality 用 `line.facilityId` MES 工单累计（线无产品归属，沿用 facility 级产量源）；输出结构同 facility OEE + `lineId` + `calendarConfigured` |
| ③对账口径 | `carpaiIec3ReconcileCostVariance` **实际侧自动取数**（不再要求调用方传 actualAmount）：`MATERIAL_*`←`CarpaiMesBatchIssue`(posted 数量)×单价（实际价=`CarpaiCostSnapshot` 最新 PURCHASE/LANDED，标准价=`CostComponent`）；`LABOR_*`←`CarpaiMesReport`(TIME 窗口内 ΣlaborHours)×费率（标准费率=`CarpaiStdRoute.ratePerHour`，标准小时=IEC-2 推导）；`OVERHEAD`←`AcctgTransEntry`(workEffort 关联+窗口+借方) Σamount。stdAmount 可省（按类型推导），缺实际侧数据 → **42272**；UPSERT 到 `CarpaiCostVariance`（同 IEC-2 唯一键 `(workEffortId,productId,varianceType)`），回 `sources` 透明说明取数来源 |
| ④动作库口径 | `CarpaiActionStd`（`actionCode` 唯一 / `standardTime` 分钟/次 / `unitCount` 每次单位数 / `actionGroup` MTM 分组 / `statusId`）；`actionCode` 冲突 **40925**；`CarpaiStdRoute` 增可选 `actionStdId`（软引用动作库，**不**改 `actionMinutes` 既有承载，工序可引用动作库但不强制） |
| 错误码段 | 新增 5 码（全仓 Grep 确认未占用）：`40451`（工位抽样记录不存在）、`40452`（动作标准不存在）、`40925`（动作标准 actionCode 唯一键冲突）、`42271`（抽样/动作标准参数非法：缺参/枚举非法/引用不存在/时间非法）、`42272`（差异对账不可计算：实际侧无数据 或 标准侧不可推导）。登记 `contracts/errors/error-codes.md` 新 §2.20 |
| 不动项 | 不删/不改 IE-COST-1/2 既有服务签名（`carpaiIec2CalculateCostVariance` 保留手工登记路径；`carpaiIec3ReconcileCostVariance` 为自动对账新增路径，二者并存）；不改 `CarpaiStdRoute.actionMinutes` 语义 |
| 提交 | 与并行会话同仓；按 `git-slice-commits` 流程按功能切片 commit（Conventional Commits 中文），共享文件行级 hunk 拆分；禁 `add -A`；提交前 `git log -1` 确认 HEAD 属本会话 |

> **实施修正位**：新错误码 5 个 = `40451`/`40452`/`40925`/`42271`/`42272`，P0 冻结。日历容量单位按**小时/天**理解（OFBiz `TechDataCalendarWeek` capacity 约定），冒烟按同一口径造数（如周一~五 8.0h、周末 0.0h），若运行库实际单位不符则仅调整常量不改变契约。

## 1. 目标与非目标

### 1.1 目标（本地可验证）

1. 工位状态抽样事件实体 + 记录服务 + 聚合服务（状态占比分布，工作抽样产出）；REST `/ie/v1/workstation-samples`。
2. OEE 线级下钻服务 `carpaiIec3GetLineOee`（线级三因子）+ REST `/ie/v1/lines/{lineId}/oee`。
3. 日历化可用分钟 helper（`CarpaiIecSupport.calendarAvailableMinutes`，`TechDataCalendar` 周容量逐日折算），既有 facility OEE 与线级 OEE 共用，`calendarConfigured` 标志。
4. 标准成本差异自动对账引擎 `carpaiIec3ReconcileCostVariance`（实际侧自动取数、5 类型、UPSERT、`sources` 透明）+ REST `/ie/v1/cost-variances/reconcile`。
5. 动作时间库 `CarpaiActionStd` + 保存/列表服务 + REST `/ie/v1/action-stds`；`CarpaiStdRoute.actionStdId` 软引用。
6. 契约四方一致 + HTTP 冒烟全绿。

### 1.2 非目标（本轮不做）

- Medusa Admin UI 看板扩展（上轮 P5 已建 6 Tab；本轮以 OFBiz 服务+REST 为准，Admin 扩展后置）。
- BOM 标准用量主数据（`MATERIAL_QTY` 标准数量取 `WorkEffort.quantityProduced` 或调用方 `stdQty`，不新建 BOM 表）。
- 自动过账差异到 `AcctgTrans`（对账引擎只算差 + 写 `CarpaiCostVariance` 留痕，不过账；过账留后续轮）。
- 抽样数据的自动采集（IoT/MES 上报）；本轮抽样事件由管理端登记/上游服务写入。
- `CarpaiActionStd` 与 `CarpaiStdRoute.actionMinutes` 的双向自动换算/校验（仅提供软引用，不强制一致）。

## 2. 实体设计（新增 2 实体 + 1 字段扩展，无 seed 字典）

落点：`plugins/carpai-erp-bridge/entitydef/entitymodel-iec3.xml`（新建）；`CarpaiStdRoute` 扩展字段在既有 `entitydef/entitymodel-iec.xml`（行级追加可选列）。

### 2.1 CarpaiWorkstationSample（工位状态抽样事件）

| 字段 | 类型 | 说明 |
|---|---|---|
| `sampleId` | id (PK) | 主键 |
| `facilityId` | id | 工位/设备（软引用 Facility，存在性校验） |
| `lineId` | id (opt) | 关联产线（软引用 CarpaiManufacturingLine） |
| `workEffortId` | id (opt) | 关联工单（如可归因） |
| `workerUserLogin` | id-vlong (opt) | 被抽样操作者（账号软引用，可空=设备抽样） |
| `sampleStatus` | id | `WS_SAMPLE_WORKING/WS_SAMPLE_IDLE_WAIT/WS_SAMPLE_OFF_TASK/WS_SAMPLE_REPAIR/WS_SAMPLE_OTHER` |
| `sampleType` | id | `WS_SAMPLE_MANUAL/WS_SAMPLE_AUTO`（人工观察 / 自动采集，缺省 MANUAL） |
| `sampleTime` | date-time | 抽样时刻 |
| `operatorUserLogin` | id-vlong (opt) | 记录/观察人 |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC3_WS_FAC`（facilityId, sampleTime）；`CARPAI_IEC3_WS_LINE`（lineId, sampleStatus）；`CARPAI_IEC3_WS_TIME`（sampleTime）。

### 2.2 CarpaiActionStd（动作时间库，MTM/MOD 式）

| 字段 | 类型 | 说明 |
|---|---|---|
| `actionStdId` | id (PK) | 主键 |
| `actionCode` | id | 动作码（全库唯一，MTM/MOD 编码如 `T110`） |
| `actionName` | name | 动作名（如 取件/装配/拧紧） |
| `standardTime` | fixed-point | 标准动作时间（分钟/次，不含宽放） |
| `unitCount` | numeric | 每次动作单位数（默认 1） |
| `actionGroup` | id (opt) | 动作分组（MTM 臂/身/手 或企业自定义分组） |
| `statusId` | id | `ACTION_STD_ACTIVE/ACTION_STD_DISABLED`（缺省 ACTIVE） |
| `remarks` | very-long | 备注（测时方法/宽放说明） |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC3_ACT_UQ`（actionCode **唯一**）；`CARPAI_IEC3_ACT_GRP`（actionGroup, statusId）。

### 2.3 CarpaiStdRoute 扩展（兼容增量）

在 `entitymodel-iec.xml` 的 `CarpaiStdRoute` 追加可选字段 `actionStdId`（id，软引用 `CarpaiActionStd`，说明该工序引用了哪个动作标准；不新建索引，保留既有唯一键不变）。**不**改 `actionMinutes` 语义（仍为该工序纯动作时间快照）。

## 3. 服务契约（servicedef/ie3-services.xml，新建）

统一实现 `CarpaiIec3Services.groovy`（`org.apache.carpai.bridge`），`engine="groovy" auth="true" use-transaction="false"`；信封 OUT 同 IEC-1/2：`data(Map)/code(Integer)/message(String)/httpResponseStatus(Integer)`；`ok(data, status?)` / `fail(httpStatus, code, msg)` 复用 IEC-2 同文件风格（Groovy 全局方法）。

### 3.1 carpaiIec3RecordWorkstationSample — 登记工位抽样事件

IN（全 optional String）：`sampleId, facilityId, lineId, workEffortId, workerUserLogin, sampleStatus, sampleType, sampleTime, operatorUserLogin, remarks`。
- 创建（`sampleId` 空）：`facilityId/sampleStatus/sampleTime` 必填；facility 不存在 **42267**（复用 IEC-2 产线服务对 facility 的存在性口径，保持 IEC 段错误码一致）；`lineId` 传则校验线存在 **40446**；`sampleStatus` 非法 **42271**；`sampleType` 缺省 `WS_SAMPLE_MANUAL`，非法 **42271**。
- 更新（`sampleId` 有）：覆盖显式传入字段；记录不存在 **40451**。
- OUT data：`{sample: <sampleView>}`；创建 201 / 更新 200。写权限（非写 **40315**）。

### 3.2 carpaiIec3ListWorkstationSamples — 抽样列表 + 状态聚合

IN：`facilityId, lineId, workEffortId, sampleStatus, sampleType, windowFrom, windowThru, pageSize, pageIndex`（全 optional）。
- 窗口按 `sampleTime`；`statusSummary` 对**当前过滤集（不分页，全量）** 按 `sampleStatus` 计数并算占比（2 位小数%）；`workPct` = `WS_SAMPLE_WORKING` 占比。
- OUT data：`{items:[<sampleView>], count, pageSize, pageIndex, statusSummary:{<status>:{count,pct}}, workPct}`。

### 3.3 carpaiIec3GetLineOee — 线级 OEE（日历化）

IN：`lineId`（必填）、`windowFrom`、`windowThru`（同 facility OEE 口径，缺省近 7 日）。
- 线不存在 **40446**；窗口倒置 **42270**（复用 OEE 数据非法码，保持 OEE 族一致）。
- `facilityId = line.facilityId`；`availableMinutes = CarpaiIecSupport.calendarAvailableMinutes(facilityId, window)`（有日历用日历，否则自然分钟 + `calendarConfigured` 标志）。
- availability = 1 − 停机并集（`CarpaiDowntime` by facilityId，窗口裁剪）/ 可用分钟；performance = min(1, 合格/理论应产)，理论应产 = run ÷ `Σ本线 CT`（`CarpaiLineOperation` by lineId，无 CT → `performanceComputed=false` 且 100）；quality = good/(good+scrap+rework)（`CarpaiMesWorkOrderSync` by facilityId 窗口累计，分母 0 → **42270**）。
- OUT data：`{lineId, facilityId, windowFrom, windowThru, availableMinutes, calendarConfigured, downtimeMinutes, runMinutes, goodQty, scrapQty, reworkQty, availabilityPct, performancePct, performanceComputed, qualityPct, oeePct}`。

### 3.4 carpaiIec3ReconcileCostVariance — 差异自动对账（实际侧自动取数）

IN：`productId`（必填）、`workEffortId`（opt）、`varianceType`（必填，5 类型）、`windowFrom`/`windowThru`（opt，缺省近 30 日）、`stdAmount`（opt，可省=自动推导）、`stdQty`（opt，MATERIAL_QTY 标准数量）、`rateActual`（opt，LABOR_RATE 实际费率）、`asOfDate`（opt）、`remarks`（opt）。
- 写权限（非写 **40315**）；product 不存在 / varianceType 非法 **42267**。
- **实际侧自动取数**（按类型）：
  - `MATERIAL_PRICE`/`MATERIAL_QTY`：`qty = Σ CarpaiMesBatchIssue(workEffortId[+productId], postStatus='POSTED').quantity`；`actualUnit = 最新 CarpaiCostSnapshot(productId, costDomain∈{PURCHASE,LANDED}).weightedAvgUnitCost`；`stdUnit = 最新 CostComponent(productId, material 型).cost`。`MATERIAL_PRICE`：actual=qty×actualUnit，std=qty×stdUnit；`MATERIAL_QTY`：actual=qty×stdUnit，std=(stdQty?:workEffort.quantityProduced)×stdUnit。
  - `LABOR_RATE`/`LABOR_EFF`：`actualHours = Σ CarpaiMesReport(workEffortId[+productId 经 sync], reportType='TIME', 窗口).laborHours`；`stdRate = CarpaiStdRoute(ACTIVE).ratePerHour`（首条工序）；`stdHours` 按 IEC-2 推导（stdMinutes×laborCount/60 × quantityProduced）。`LABOR_RATE`：actual=actualHours×(rateActual?:stdRate)，std=actualHours×stdRate；`LABOR_EFF`：actual=actualHours×stdRate，std=stdHours×stdRate。
  - `OVERHEAD`：`actual = Σ AcctgTransEntry.amount`（`AcctgTrans.workEffortId` 匹配 + `transactionDate` 窗口内 + `debitCreditFlag='D'` + 费用类科目）；`std = stdAmount?:CostComponent(overhead 型).cost`。
- **缺实际侧数据**（对应源 0 行 / 关键价格缺失）→ **42272**（message 指明缺哪类源）。
- `amount = actual − std`；UPSERT 到 `CarpaiCostVariance`（同 IEC-2 唯一键，覆盖重算 `recalculated`）。
- OUT data：`{variance: <varianceView>, recalculated, sources:{actualFrom, stdFrom, qty?, hours?}}`。

### 3.5 carpaiIec3SaveActionStd — 保存动作标准（创建/更新）

IN：`actionStdId, actionCode, actionName, standardTime, unitCount, actionGroup, statusId, remarks`。
- 创建：`actionCode/standardTime` 必填；`actionCode` 已存在 **40925**；`standardTime` 须 >0 否则 **42271**；`statusId` 缺省 `ACTION_STD_ACTIVE`，非法 **42271**。
- 更新：`actionStdId` 有 → 覆盖显式字段（不改 actionCode，防唯一键漂移）；不存在 **40452**。
- OUT data：`{actionStd: <actionStdView>}`；创建 201 / 更新 200。写权限（非写 **40315**）。

### 3.6 carpaiIec3ListActionStds — 动作标准列表

IN：`actionCode, actionGroup, statusId, pageSize, pageIndex`（全 optional）。
- OUT data：`{items:[<actionStdView>], count, pageSize, pageIndex}`；`actionCode` 传入返回单对象（不存在 **40452**）。

### 3.7 CarpaiIecSupport 扩展（共享，无独立服务）

- 新增枚举常量：`WS_SAMPLE_STATUSES`（5）、`SAMPLE_TYPES`（2）、`ACTION_STD_STATUSES`（2）。
- 新增 helper `calendarAvailableMinutes(delegator, facilityId, windowFrom, windowThru)` → `Map[minutes:BigDecimal, configured:BigDecimal?|boolean]`：查 `FacilityCalendar`(facilityId, fromDate≤thru) → `TechDataCalendar` → `TechDataCalendarWeek` 周容量；逐日折算（见 §0 ②口径）；无配置/容量全空 → 回退 `minutesBetween(windowFrom,windowThru)` 且 `configured=false`。
- 新增视图：`sampleView`、`actionStdView`（REST 序列化友好）。

### 3.8 carpaiIec2GetOee 升级（既有文件小改）

`CarpaiIec2Services.groovy` 中 `carpaiIec2GetOee` 的 `availableMinutes = minutesBetween(...)` + `calendarConfigured:false` 替换为 `calendarAvailableMinutes(facilityId, window)`（`availableMinutes`/`calendarConfigured` 取 helper 结果），其余因子口径不变。**仅这一处替换**，签名/输出字段不变（向后兼容：`calendarConfigured` 字段已在 IEC-2 输出中）。

## 4. REST 追加（api/carpai.rest.xml `/ie/v1` 段，追加 5 资源）

```xml
<resource name="iec3-workstation-samples" path="/ie/v1/workstation-samples">
    <operation verb="get" produces="application/json"><service name="carpaiIec3ListWorkstationSamples"/></operation>
    <operation verb="post" consumes="application/json" produces="application/json"><service name="carpaiIec3RecordWorkstationSample"/></operation>
</resource>
<resource name="iec3-line-oee" path="/ie/v1/lines/{lineId}/oee">
    <operation verb="get" produces="application/json"><service name="carpaiIec3GetLineOee"/></operation>
</resource>
<resource name="iec3-cost-variance-reconcile" path="/ie/v1/cost-variances/reconcile">
    <operation verb="post" consumes="application/json" produces="application/json"><service name="carpaiIec3ReconcileCostVariance"/></operation>
</resource>
<resource name="iec3-action-stds" path="/ie/v1/action-stds">
    <operation verb="get" produces="application/json"><service name="carpaiIec3ListActionStds"/></operation>
    <operation verb="post" consumes="application/json" produces="application/json"><service name="carpaiIec3SaveActionStd"/></operation>
</resource>
<resource name="iec3-action-std" path="/ie/v1/action-stds/{actionStdId}">
    <operation verb="get" produces="application/json"><service name="carpaiIec3ListActionStds"/></operation>
</resource>
```

> 路径冲突核查：`/ie/v1/cost-variances/reconcile` 与既有 `/ie/v1/cost-variances`（POST=Calculate）不同路径，不冲突；`/ie/v1/lines/{lineId}/oee` 与既有 `/ie/v1/lines/{lineId}/balance`、`/ie/v1/lines/{lineId}/operations` 同级不冲突。

## 5. 错误码（contracts/errors/error-codes.md 新 §2.20，5 码）

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40451` | 工位抽样记录（CarpaiWorkstationSample）按 sampleId 更新不存在 | OFBiz | 不重试；先登记或核对 ID |
| 404 | `40452` | 动作标准（CarpaiActionStd）按 actionStdId 更新/单查不存在 | OFBiz | 不重试；先创建或核对 ID |
| 409 | `40925` | 唯一键冲突：动作标准 actionCode 已存在 | OFBiz | 不重试；改用已有记录 ID 更新或换动作码 |
| 422 | `42271` | IE3 参数非法：缺参、抽样状态/抽样方式/动作标准状态枚举非法、引用实体不存在（facility/line/actionStd）、standardTime 非正 | OFBiz | 不重试；按 message 修正参数后重试 |
| 422 | `42272` | 差异对账不可计算：实际侧无数据（无已 posting 物料消耗 / 无工时回传 / 无对应分录）或标准侧不可推导（缺标准价/标准费率） | OFBiz | 不重试；先补权威源数据或显式传 stdAmount |

> 复用既有：`40315`（非写权限）、`40446`（产线不存在）、`42267`（IE 段通用参数非法，抽样/对账缺参/枚举/product 不存在沿用）、`42270`（OEE 族数据非法，线级 OEE 窗口/产量沿用）。`40445/40446..` 已占用，404xx 段从 40451 续接。

## 6. 验收标准

1. **契约四方一致**：`ofbiz-contract-check` 脚本 `CONSISTENCY OK`（REST↔servicedef↔Groovy 实现↔error-codes.md）。
2. **冒烟全绿**（`smoke/ie3-seed.cjs` + `smoke/ie3-smoke.sh`，造数时间戳显式 +08:00、窗口取整日/整周）：
   - ① 抽样：登记 3 条（WORKING×2 / IDLE_WAIT×1）→ 列表 `workPct=66.67`；缺参 42271；更新不存在 40451。
   - ② 日历化：造 `FacilityCalendar`+`TechDataCalendar`+`TechDataCalendarWeek`（周一~五 8.0h=480min/天、周末 0）；整周窗口 `availableMinutes=2400`、`calendarConfigured=true`；无日历 facility 回退自然分钟 `calendarConfigured=false`。线级 OEE：`/lines/{lineId}/oee` 回三因子 + `calendarConfigured`。
   - ③ 对账：造 `CarpaiMesBatchIssue`(POSTED)+`CarpaiCostSnapshot`(LANDED 单价)+`CostComponent`(标准价)+`CarpaiMesReport`(TIME)+`CarpaiStdRoute`(rate)；`MATERIAL_PRICE` actual/std 自动推导 amount 硬断言；`LABOR_EFF` 自动推导；缺源 42272。
   - ④ 动作库：创建 `T110`(standardTime>0) 201；actionCode 重复 40925；standardTime≤0 42271；单查不存在 40452；列表过滤。
   - 写权限：非写账号调用写服务 40315。
3. **向后兼容**：既有 IE-COST-1/2 冒烟（`ie-smoke.sh` 21/21、`ie2-smoke.sh` 42/42）重跑仍全绿（`carpaiIec2GetOee` 日历化升级不破坏原断言——原断言 `availabilityPct=93.75` 依赖自然分钟 1440，故该 facility 不配日历时 helper 回退自然分钟，断言保持成立）。
4. **构建门禁**：`gradlew checkstyleMain codenarcMain` 通过（新 Groovy 文件若触发 codenarc，按文件粒度登记 `build.gradle` codenarc 豁免 + `docs/audit/2026-12-25-sofbiz.md` 台账，勿动 org 域临时豁免）。
5. **文档回填**：mapping §6 状态列补 IE-COST-3（4 方向）；本 spec 状态列 → Verified。

## 7. 落地顺序（P1→P4，每 P 冒烟 + 契约检查）

- **P1 工位状态抽样**：`entitymodel-iec3.xml`(CarpaiWorkstationSample) + `CarpaiIecSupport` 枚举/sampleView + `CarpaiIec3Services.groovy`(record+list) + `ie3-services.xml`(2 服务) + component.xml(entity/service 注册) + rest.xml(1 资源) + 错误码 40451/42271 + `ie3-seed.cjs`/`ie3-smoke.sh`(抽样段)。
- **P2 OEE 线级 + 日历化**：`CarpaiIecSupport.calendarAvailableMinutes` + `carpaiIec3GetLineOee` + rest.xml(`lines/{lineId}/oee`) + `carpaiIec2GetOee` 小改 + 冒烟日历/线级 OEE 段（造 FacilityCalendar 等）。
- **P3 差异自动对账**：`carpaiIec3ReconcileCostVariance` + rest.xml(`cost-variances/reconcile`) + 错误码 42272 + 冒烟对账段（造 batch/snapshot/costcomponent/report/std）。
- **P4 动作时间库**：`entitymodel-iec3.xml`(CarpaiActionStd) + `CarpaiStdRoute.actionStdId`(iec.xml 行级追加) + save/list + rest.xml(2 资源) + 错误码 40452/40925 + 冒烟动作库段。
- **终检**：`ofbiz-contract-check` CONSISTENCY OK + 既有 ie/ie2 冒烟重跑 + 文档回填 + 切片 commit/push。
