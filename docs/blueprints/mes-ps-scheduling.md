# 排产（PS）基础排班切片：需求与设计前提

文档版本 | v1.0
编制日期 | 2026-12-31
适用系统 | SOFBiz 自研车间执行层（carpai-erp-bridge 插件 + Medusa Admin）
关联文档 | [mes-benchmark-scoring.md](mes-benchmark-scoring.md) §2 第二优先第 7 项（APS 排产 v0）
密级 | 内部

---

## 0. 设计前提（中国中小制造业真实场景）

**核心判断：不能照搬 SFC/APS/SCADA 的重型全自动工厂模型。**
目标客户的车间是人机混合形态——关键节点（数控机床、机械臂）是设备，
其余大量半机械化环节靠"工位人数 × 工效标准"产出。排产必须以**工位/工序**为粒度，
以**工位级工效统计**驱动，而不是整线全自动设备排程。

五条硬约束（后续所有排产设计的不可违背前提）：

1. **排产粒度**：按工位/工序排产，不按整线全自动设备排程。
2. **产能模型**：区分「人」与「机」两类资源——关键节点按设备产能（机时/班），
   半机械化环节按工位人数 × 工效标准。
3. **工效基础**：先按工位统计实际工效（标准工时 / 实测工时 / 人均产出），
   形成排班与有限产能提示的依据（工效分析切片已交付，数据链路现成）。
4. **调度形态**：`PS 基础排班` 与 `APS 有限产能排程` **并存**，不是二选一——
   PS 管"人/机资源怎么投放到工位"，APS 管"工序在时间轴上怎么排"。
5. **执行闭环**：ERP 订单/交期 → 人机混合排班 → MES 执行反馈 → 回写工位工效。

---

## 1. 三阶段路线（落地边界）

| 阶段 | 内容 | 状态 |
|---|---|---|
| 第二阶段（本次） | ① 有限产能提示：按工位/设备/班组汇总负荷，超载/缺口/交期风险可视化预警，**不做优化求解**；② 基础排班：班次模板、班组/人员/工位分配、设备占用、日/周排班表与看板 | 后端本切片落地；前端看板留下轮 |
| 第三阶段（预留） | APS 扩展：工序级排程 OperationOrder、甘特图、排产方案版本管理、前向/后向启发式排程 | 数据模型已预留语义，不建实体 |

明确不做（本阶段）：自动优化求解器、整线设备排程、防错引擎。
提示性预警 + 人工确认下发，与对标文档 §2「APS 排产 v0」结论一致。

---

## 2. 数据模型（entitymodel-ps.xml，3 实体）

### 2.1 CarpaiWorkstation 工位主数据（人机混合资源载体）

| 字段 | 说明 |
|---|---|
| workstationCode | 工位编码（唯一） |
| facilityId | 所属工厂/车间（软引用 OFBiz Facility） |
| **resourceType** | `MACHINE` 关键设备 / `MANUAL` 人力工位 / `HYBRID` 人机混合 |
| laborCountStd | 标准配置人数（MANUAL/HYBRID 用）——人力容量基准 |
| machineCapacityHours | 单班设备机时容量（MACHINE/HYBRID 用）——设备容量基准 |
| opSeqId | 默认承接工序号（对齐 CarpaiStdRoute.opSeqId，可空） |
| statusId | PS_WS_ACTIVE / PS_WS_DISABLED |

resourceType 是人机混合约束的落点：一台数控机床 = MACHINE；
一个装配工位 3 人 = MANUAL；带机械臂的人工上下料工位 = HYBRID。

### 2.2 CarpaiShiftTemplate 班次模板

shiftCode（D1/D2/N1）+ startHhmm/endHhmm（跨零点用 thru<from 表达）+
hoursPerShift（扣休净工时）。与 CarpaiMesReport.shiftId 回传口径对齐，
使工效总览的 byShift 维度可直接关联排班。

### 2.3 CarpaiWorkstationAssign 工位排班分配

某日某班次下「人员/班组 → 工位」的资源投放：

- partyId（人员，软引用 Party）/ teamLabel（轻量班组标签，无 Party 主数据兜底）
- equipmentId（设备占用登记，软引用）
- plannedHours：人时或机时，按所投工位 resourceType 语义
- statusId：PS_ASSIGN_CONFIRMED / PS_ASSIGN_CANCELLED

APS 阶段预留语义（暂不建实体）：工序级排程结果（OperationOrder 时序）、
排产方案版本（方案对比/回滚）、前向/后向启发式排程记录。

---

## 3. 服务契约（/rest/carpai/mes/v1/scheduling/*，4 端点）

| 端点 | 服务 | 说明 |
|---|---|---|
| GET `/scheduling/load` | carpaiSchedulingLoadOverview | 有限产能负荷总览：工位×窗口的人/机负荷 vs 容量、利用率、状态 |
| GET `/scheduling/warnings` | carpaiSchedulingWarnings | 预警清单：OVERLOAD(HIGH) / UNDERSTAFF(MEDIUM) / NO_ASSIGN(LOW) |
| GET `/scheduling/board` | carpaiSchedulingBoard | 排班表：日/周窗口（缺省今起 7 天）「日期×班次×工位」分配矩阵 |
| POST `/scheduling/assign` | carpaiSchedulingAssignSave | 分配保存：幂等 upsert（同工位+班次+日期+人员/设备 → 覆盖） |

错误码复用 `42260/42263/40434/50001`，不新增（契约纪律）。

### 3.1 人机混合产能口径（负荷计算）

```
机侧容量 = machineCapacityHours × 窗口班次数
人侧容量 = 标准人数 laborCountStd × 班次净工时 × 窗口班次数
负荷     = 分配 plannedHours 合计（设备占用计机时，人员计人时）

MACHINE：容量取机侧；负荷 > 容量 → OVERLOAD
MANUAL ：容量取人侧；负荷 > 容量 → OVERLOAD；排班人数 < 标准 → UNDERSTAFF
HYBRID ：人侧/机侧分别评估，任一超载 → OVERLOAD；人数不足 → UNDERSTAFF
无分配 → NO_ASSIGN；否则 OK
```

效率修正因子（efficiencyPct）来自工效分析切片的标准工时 vs 实测对比；
无标准工时数据时按 100% 提示，不编造。

### 3.2 执行闭环挂接（既有链路，无新增采集）

- 工单/交期来源：CarpaiMesWorkOrderSync（工单同步档案）+ WorkEffort 交期字段；
- 执行反馈：CarpaiMesReport TIME/COMPLETION 回传（HMAC 签名通道）；
- 工效回写：carpaiEfficiencyStation/Overview（已交付）以 CarpaiStdRoute 为基准；
- 本切片消费上述数据做**提示**，不反向修改工单——人工确认后经既有下发通道执行。

---

## 4. 验证与遗留

- 回归：carpaiqc 套件新增 `scheduling` 用例（保存/幂等/错误分支/看板/负荷/预警）；
- 门禁：check_consistency.py CONSISTENCY OK（servicedef↔Groovy↔REST↔错误码）；
- 端到端：8443 实例四端点 200/404/422 契约验证；
- 遗留（下轮）：~~Medusa Admin 排班表页与负荷看板页、工位/班次维护页、交期风险维度~~
  **已交付（本轮）**：Admin「排产排班」页（负荷看板/排班表+分配保存/交期风险三 Tab，
  /admin/mes/scheduling/{load,warnings,board,risk,assign}）+「排产维护」页（工位/班次幂等 upsert，
  /admin/mes/scheduling/{workstation,shift}）；OFBiz 侧新增 carpaiSchedulingRisk
  （交期 HIGH/MEDIUM/LOW/UNKNOWN 提示）与 carpaiSchedulingWorkstationSave/ShiftSave；
  仍遗留：~~交期风险维度的订单交期回写联动（排产方案发布后回写 WorkEffort 承诺交期）~~
  **已交付（本轮，提交 31853d9 + f8697b9）**：`carpaiSchedulePlanTransition` 流转到 `PS_PLAN_PUBLISHED` 时联动回写——
  按工单在方案内**最后一道工序的计划完工时点**（`mapSlotToTime` 的 plannedEndAt）写
  `WorkEffort.estimatedCompletionDate`；口径为「仅全指派工单回写、未指派/工单缺失/值未变化记入
  skipped 且不阻断发布、重复发布幂等不虚增 revision」，回写痕迹留痕在方案上
  （`CarpaiSchedulePlan.promotedDate/promotedByUserLogin/promisedWrittenCount`），
  方案列表/详情与 APS 甘特图页同步展示回写工单数。

---

## 5. 与 OrderMOM 研发计划的映射（治理对齐，2026-12-31）

关联：[OrderMOM_研发计划_V1.2.md](../OrderMOM_研发计划_V1.2.md) §3.1/§3.2（V1.3 存量抵扣）、[OrderMOM_产品规格书_V1.4.md](../OrderMOM_产品规格书_V1.4.md) §4.7（V1.5）。

| 本切片内容 | OrderMOM 对应项 | 关系 |
|---|---|---|
| CarpaiWorkstation 三态（MACHINE/MANUAL/HYBRID） | PRD APS-02 资源建模（人机混合约束） | **本模型 = APS-02 的人机混合落地形态**；APS 独立子系统立项时资源模型必须直接对齐三态，不得另建不兼容模型 |
| 有限产能负荷提示（load/warnings） | 研发计划无独立 WP（对标文档 §2「APS 排产 v0」） | 保持插件形态交付，不进入 WP11-WP13 排期 |
| 第三阶段预留（工序级排程/方案版本/启发式） | WP11 Timefold 建模 / WP12 求解服务 | 本切片抵扣 WP11 建模 0.5 人月（研发计划 §3.1）；工序级语义预留不建实体，迁移时以 CarpaiWorkstationAssign 为资源投放基线 |
| 工效数据链路（CarpaiStdRoute 标准 vs 实测） | PRD APS-04 工时参数 | 求解服务立项时作为工时/效率修正参数源 |
| 错误码复用纪律（42260/42263/40434/50001） | 研发计划 §5 质量门禁 | 迁移到独立服务时错误码注册表随契约门禁一并迁移 |

**口径约束**：本切片在 OFBiz 18.12 系底座上以插件形态交付（服务增强版客户）；Java 25 / OFBiz 24.09+ 迁移以研发计划 WP26 评审为前置，迁移后 carpaiqc 套件全绿方可声明「迁移复用」抵扣兑现。