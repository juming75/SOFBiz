# IE 标准工时与停机台账（IE-COST-1）实施规格

- 状态：**Verified**（P0–P4 全闭环，2026-12-30；冒烟 21/21 全绿，契约 CONSISTENCY OK）
- 日期：2026-12-30
- 上游规划：[docs/blueprints/ie-cost-analysis-mapping.md](../../../docs/blueprints/ie-cost-analysis-mapping.md)（§6 缺口清单）
- 本轮范围：§6 缺口第 **1** 项（标准工时表）与第 **3** 项（停机台账）；节拍/线平衡（缺口 2）、标准成本差异（缺口 4）、OEE/线平衡服务（缺口 5）随本轮实体预留扩展位，服务实现顺延下一轮。
- 关联技能：`ofbiz-contract-check`（四方契约一致性）、`local-stack-recovery`（本地环境）
- 权威落点：**OFBiz 权威**，全部落 `plugins/carpai-erp-bridge`；Medusa 本轮不做 BFF（管理端直接用 /ie/v1/*，后续由 Admin 看板接入）。

---

## 0. 已确认决策

| 决策点 | 结论 |
|---|---|
| 本轮交付 | ① `CarpaiStdRoute`（产品×工序标准工时主数据）② `CarpaiDowntime`（设备停机台账）+ Lookup `CARPAI_DOWNTIME_REASON` seed；服务/REST/契约检查/冒烟全闭环 |
| 落点插件 | `carpai-erp-bridge`（与 MES/QC 同插件同模式，包名 `carpai.erp`）；不新建插件、不动 `carpai-erp` 成本族 |
| 动作时间库 | 本轮**不建**独立 `CarpaiActionStd` 表；`CarpaiStdRoute.allowancePct` 承载预定动作时间法的宽放合成，动作单元明细留下一轮（spec §5.2 扩展位） |
| 权限 | 管理端 JWT（REST 默认 auth=true），服务层 FULLADMIN/CARPAI_FAC_ADMIN 可写，其余 CARPAI 会话只读（与 QC/MES 看板同口径） |
| 停机利用率口径 | 可用时间 = 日历分钟 − 停机分钟；日历缺配时退化为 `thruDate-fromDate` 自然分钟并回 `calendarConfigured=false` |
| 错误码段 | 新增 `40314/40444/40445/40922/42265/42266`（6 码全仓未占用，登记 error-codes.md §2.18；初稿 40312/40313/42259/40433 已被 QC/ORG/ONB 占用，弃用） |
| 不提交 git | 与并行会话同仓，只落工作区，不 commit/push |

## 1. 目标与非目标

### 1.1 目标（本地可验证）

1. 标准工时主数据 CRUD：按 `productId` 建工序级标准工时（`opSeqId/stdMinutes/laborCodeId/ratePerHour`），同产品唯一 `ACTIVE` 版本（版本递增），停用旧版。
2. 停机台账：按 `facilityId` 记录停机区间（`downtimeReasonTypeId/fromDate/thruDate`），查询按设施+时间窗+原因聚合分钟数。
3. 利用率计算：`carpaiGetFacilityUtilization` 输出 `availableMinutes/downtimeMinutes/utilizationPct`，停机重叠区间不重复计。
4. 契约四方一致：servicedef ↔ Groovy ↔ `api/carpai.rest.xml` /ie/v1/* ↔ OpenAPI 生成；`ofbiz-contract-check` 通过。
5. HTTP 冒烟：建标准工时 → 查列表/详情 → 记停机 → 查利用率 → 非法态/缺参错误码全命中。

### 1.2 非目标（本轮不做）

- 节拍/周期时间/线平衡（`CarpaiManufacturingLine`/`CarpaiLineOperation`/`carpaiGetLineBalance`，缺口 2/5）。
- OEE 三因子服务 `carpaiGetOee`（依赖停机体量积累，下一轮）。
- 人效/件时看板服务 `carpaiGetLaborEfficiency`（缺口 1 的计算侧，下一轮，本轮 `stdMinutes` 已为其提供分母）。
- 标准成本 vs 实际差异 `CarpaiCostVariance`（缺口 4）。
- 工位状态抽样事件实体（缺口 3 的工作抽样半段）。
- Medusa Admin UI / 看板前端；Jupiter 测试下一轮随服务稳定性补（本轮以 HTTP 冒烟为验收证据）。

## 2. 实体设计（新增 3 实体 + 8 条 seed）

落点：`plugins/carpai-erp-bridge/entitydef/entitymodel-iec.xml`（新建）+ `data/CarpaiIecSeedData.xml`（新建 seed）。

> **实施发现（P1）**：新 trunk **没有 `Lookup`/`LookupType` 实体**（全仓 entitydef 零命中），spec 原稿的 Lookup 路线不可行 → 改用自研字典表 `CarpaiDowntimeReason`（downtimeReasonTypeId PK/description/isDefaultN），语义等价。

### 2.1 CarpaiStdRoute（产品×工序标准工时）

| 字段 | 类型 | 说明 |
|---|---|---|
| `stdRouteId` | id (PK) | 主键 |
| `productId` | id | 产品（FK 语义指向 Product，不做硬 FK，与 MES 实体同风格） |
| `version` | numeric | 版本（同产品递增，从 1 起） |
| `opSeqId` | numeric | 工序序号（010/020 步进 10） |
| `operationName` | name | 工序名称 |
| `stdMinutes` | fixed-point | 标准单件工时（分钟/件） |
| `laborCodeId` | id (opt) | 岗位/工种码（Lookup `CARPAI_LABOR_CODE` 语义，软引用） |
| `laborCount` | numeric (opt) | 该工序并行人数，默认 1 |
| `allowancePct` | fixed-point (opt) | 宽放百分比（预定动作时间法合成宽放） |
| `actionMinutes` | fixed-point (opt) | 纯动作时间（不含宽放），`stdMinutes` = 动作×(1+宽放) 校验基准 |
| `facilityId` | id (opt) | 标准适用工厂/车间；空=全局 |
| `ratePerHour` | fixed-point (opt) | 时薪快照（人工成本=stdMinutes×ratePerHour/60） |
| `effectiveFrom` | date-time | 版本生效时间 |
| `statusId` | id | `IEC_STD_DRAFT/IEC_STD_ACTIVE/IEC_STD_DISABLED` |
| `remarks` | very-long | 备注（测时方法：秒表/预定动作/工作定额） |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC_STD_UQ`（productId, version, opSeqId 唯一）；`CARPAI_IEC_STD_PROD`（productId, statusId）。

### 2.2 CarpaiDowntime（设备停机台账）

| 字段 | 类型 | 说明 |
|---|---|---|
| `downtimeId` | id (PK) | 主键 |
| `facilityId` | id | 设备/工位（Facility 软引用） |
| `downtimeReasonTypeId` | id | 停机原因（Lookup `CARPAI_DOWNTIME_REASON`） |
| `workEffortId` | id (opt) | 关联工单（如可归因） |
| `fromDate` | date-time | 停机开始 |
| `thruDate` | date-time | 停机结束 |
| `quantity` | fixed-point | 停机分钟（冗余存储，录入时由 thru−from 计算，供快速聚合） |
| `remarks` | very-long | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC_DT_FAC`（facilityId, fromDate）；`CARPAI_IEC_DT_REASON`（downtimeReasonTypeId）。

### 2.3 Lookup seed（CarpaiIecSeedData.xml）

`LookupType CARPAI_DOWNTIME_REASON`，8 条：

| 码 | 描述 |
|---|---|
| `DT_BREAKDOWN` | 设备故障 |
| `DT_MAINTENANCE` | 计划保养（TPM） |
| `DT_NO_MATERIAL` | 缺料等待 |
| `DT_NO_POWER` | 停电/停气 |
| `DT_QUALITY_HOLD` | 质量异常停线 |
| `DT_CHANGEOVER` | 换型/调机 |
| `DT_NO_ORDER` | 无工单待产 |
| `DT_OTHER` | 其他 |

状态枚举直接用字符串常量（`IEC_STD_*`），与 MES 的 `mesStatus` 同风格，不建 Lookup。

## 3. 服务契约（servicedef/ie-services.xml，新建）

统一实现类 `CarpaiIecServices.groovy`（`org.apache.carpai.bridge`），`engine="groovy" auth="true" use-transaction="false"`。统一信封 OUT：`data(Map)/code(Integer)/message(String)/httpResponseStatus(Integer)`。

### 3.1 carpaiIecSaveStdRoute — 保存标准工时（创建/更新）

IN（全部 optional String，REST 传 Map）：`stdRouteId, productId, version, opSeqId, operationName, stdMinutes, laborCodeId, laborCount, allowancePct, actionMinutes, facilityId, ratePerHour, effectiveFrom, statusId, remarks`。
- `stdRouteId` 空 → 创建：`productId/opSeqId/stdMinutes` 必填；status 缺省 `IEC_STD_DRAFT`；version 缺省取该产品已有 max+1。
- `stdRouteId` 有 → 更新可变字段（不改 PK/productId/opSeqId/version）。
- 启用约束（statusId=IEC_STD_ACTIVE 且同产品已有其他 ACTIVE 行）→ **40922**。
- 缺参 → **42265**；未知 statusId → **42265**；产品/工厂不存在 → **42265**。

### 3.2 carpaiIecSetStdRouteStatus — 启用/停用

IN：`stdRouteId, statusId(IEC_STD_ACTIVE|IEC_STD_DISABLED)`。
- ACTIVE 冲突（同产品另一 ACTIVE）→ **40922**；记录不存在 → **40444**；非法目标态 → **42265**。

### 3.3 carpaiIecListStdRoutes — 列表/详情

IN：`stdRouteId, productId, opSeqId, statusId, pageSize, pageIndex`（全 optional）。
OUT data：`{items:[...], count, pageSize, pageIndex}`；详情场景（stdRouteId 传入）返回单对象，不存在 **40444**。

### 3.4 carpaiIecRecordDowntime — 记录停机

IN：`facilityId, downtimeReasonTypeId, fromDate, thruDate, workEffortId, remarks`。
- `facilityId/downtimeReasonTypeId/fromDate/thruDate` 必填 → 缺参 **42265**。
- `thruDate <= fromDate` → **42265**（message 说明区间非法）。
- 原因码不在 `CarpaiDowntimeReason` 字典 → **42265**。
- OUT data：`{downtimeId, quantity(分钟)}`。

### 3.5 carpaiIecListDowntime — 停机查询

IN：`facilityId, downtimeReasonTypeId, windowFrom, windowThru, pageSize, pageIndex`（全 optional）。
OUT data：`{items:[...], count, pageSize, pageIndex, totalMinutes}`（窗口内合计分钟）。

### 3.6 carpaiIecGetFacilityUtilization — 设备利用率

IN：`facilityId, windowFrom, windowThru`（全 optional，默认最近 7 天）。
算法：
1. 窗口内查 `CarpaiDowntime`（facilityId），区间求**并集分钟数**（排序+扫描去重叠）→ `downtimeMinutes`。
2. 可用时间：`TechDataCalendar` 新 trunk 按 `calendarId` 组织、与 facility 无关联键（P2 确认），故 `availableMinutes` = 窗口自然分钟，`calendarConfigured=false`（日历化 OEE 留给缺口 5 轮）。
3. `utilizationPct = (available − downtime)/available × 100`，两位小数；`available<=0` 或窗口倒置 → **42266**。

## 4. REST 契约（api/carpai.rest.xml 追加 /ie/v1 组）

管理端默认 auth=true（JWT），与 /qc/v1/*、/mes/v1/dashboard 同口径：

| 方法 | 路径 | 服务 |
|---|---|---|
| GET | `/ie/v1/std-routes` | carpaiIecListStdRoutes |
| POST | `/ie/v1/std-routes` | carpaiIecSaveStdRoute |
| GET | `/ie/v1/std-routes/{stdRouteId}` | carpaiIecListStdRoutes（透传 stdRouteId） |
| POST | `/ie/v1/std-routes/{stdRouteId}/status` | carpaiIecSetStdRouteStatus |
| GET | `/ie/v1/downtime` | carpaiIecListDowntime |
| POST | `/ie/v1/downtime` | carpaiIecRecordDowntime |
| GET | `/ie/v1/facilities/{facilityId}/utilization` | carpaiIecGetFacilityUtilization |

## 5. 错误码（追加登记到 `contracts/errors/error-codes.md` §2.18）

> **实施修正（P2）**：spec 初稿拟用 `40312/40313/42259/40433`，但 `40312`（QC 角色越权）、`40313`（ORG 角色越权）、`42259`（ONB 材料非法）、`40433`（ONB 申请不存在）**均已被占用**，冲突不可用。改用以下全仓未占用新码段：

| code | http | 语义 |
|---|---|---|
| `40314` | 403 | 非写权限（非 `FULLADMIN`/`CARPAI_FAC_ADMIN`）调用 IE 写服务 |
| `40444` | 404 | 标准工时（CarpaiStdRoute）不存在 |
| `40445` | 404 | 停机记录（CarpaiDowntime）不存在 |
| `40922` | 409 | 标准工时版本/ACTIVE 冲突：同产品已存在另一 ACTIVE 行，或 (productId,version,opSeqId) 唯一键冲突 |
| `42265` | 422 | IE 参数非法：缺参、stdMinutes/opSeqId 非法、状态枚举非法、停机区间倒置、原因码不在字典、产品/工厂不存在 |
| `42266` | 422 | 利用率窗口非法：窗口倒置或可用分钟 ≤ 0，无法计算 |

## 6. 验收标准（全部 ✅，2026-12-30 实测）

- [x] 实体建表成功：`CARPAI_STD_ROUTE`/`CARPAI_DOWNTIME`/`CARPAI_DOWNTIME_REASON` 三表随 OFBiz 启动自动建出，冒烟写入/查询全通。
- [x] 停机原因字典 8 条（DT_BREAKDOWN…DT_OTHER）可查：ext seed 落库 + 服务层 `ensureDowntimeReasons` 幂等自愈双保险（ext 数据文件仅插件安装时加载，运行库需自愈兜底）。
- [x] HTTP 冒烟 **21/21 PASS**（`plugins/carpai-erp-bridge/smoke/ie-smoke.sh`，8443 JWT）：
  - 建 DRAFT(201) → 列表/详情(200) → 启用(200) → 同产品再启用(409/40922) → 换版本停用/启用闭环(200)；
  - 记停机两段（10:00–11:00 + 10:30–11:30，重叠 60min）→ 利用率窗口 09:00–12:00：**并集去重 downtimeMinutes=90.0、utilizationPct=50.00**；
  - 停机列表 totalMinutes=120（原始求和 60+60，非并集，语义见 §3.5）；
  - 缺参 42265 / 区间倒置 42265 / 不存在 40444 / 非法原因码 42265 / 无 Bearer 401 全部命中。
- [x] `ofbiz-contract-check` CONSISTENCY OK（2026-12-30 终检：servicedef 202 服务、REST 197 引用、Groovy 397 方法，错误码 145 numeric 全合规）。
- [x] CodeNarc 0 error（1 warning，与既有 QC/MES 文件 `catch (Exception)` 风格一致）。
- [x] 错误码 6 个（40314/40444/40445/40922/42265/42266）登记 `contracts/errors/error-codes.md` §2.18。

## 7. 实施状态回填

- P0 spec：✅ 2026-12-30
- P1 数据层：✅ 三实体 + 8 条字典 seed（ext reader，运行库幂等）
- P2 服务+REST：✅ 6 服务 + `/ie/v1` 5 资源 7 操作 + 错误码登记
- P3 编译+契约检查：✅ CodeNarc 0 error + ofbiz-contract-check CONSISTENCY OK
- P4 冒烟+回填：✅ 21/21 全绿（重叠区间并集去重 50.00% 实测）

**实施踩坑记录（供后续切片参考）**：
1. **新 trunk 无 `Lookup`/`LookupType` 实体**（全仓零命中）→ 自研 `CarpaiDowntimeReason` 字典表。
2. **ext/seed 数据文件仅在插件安装时加载**，运行中新增数据文件不会自动补 → 字典加服务层幂等自愈 `ensureDowntimeReasons`。
3. **java.time 陷阱两处**：`DateTimeFormatter` pattern 中 `T` 是非法 pattern letter（须转空格分隔格式）；`ZoneId.ofOffset` 第一参须 GMT/UTC 前缀（统一用 `ZoneId.of('Asia/Shanghai')`）。
4. **`EntityOperator` 常量名**：`GREATER_THAN_EQUAL_TO`/`LESS_THAN_EQUAL_TO`（无 `GREATER_EQUAL` 简写）。
5. **`EntityQuery.where` 不定长重载**：多条件用 `List<EntityCondition>` + `makeCondition(list, AND)` 组装，勿混用「field,value」对与 EntityCondition。
6. **OFBiz 孤儿 JVM**：多次启动会累积多个半启动 JVM 争抢 8443 导致 bind 失败自杀；批量清理用 `runtime/tmp/kill-ofbiz-orphans.ps1`（按 `-Dofbiz.json.log` 命令行特征杀）。

## 8. 影响面（共享文件增量登记，实际）

| 文件 | 增量 |
|---|---|
| `plugins/carpai-erp-bridge/ofbiz-component.xml` | +2 行 entity-resource（model `entitymodel-iec.xml` + ext `CarpaiIecSeedData.xml`）+1 行 service-resource `ie-services.xml` |
| `plugins/carpai-erp-bridge/api/carpai.rest.xml` | 文件尾追加 /ie/v1 资源组（5 resource / 7 operation） |
| `contracts/errors/error-codes.md` | +§2.18 六码（40314/40444/40445/40922/42265/42266） |

新建文件（无冲突面）：`entitydef/entitymodel-iec.xml`、`data/CarpaiIecSeedData.xml`、`servicedef/ie-services.xml`、`CarpaiIecServices.groovy`、`CarpaiIecSupport.groovy`、`smoke/ie-smoke.sh`。
