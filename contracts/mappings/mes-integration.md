# MES 集成契约映射（OFBiz ↔ 自研 MES）

> 契约权威：`docs/mes-contract-extracted.txt`（v1.0）。本文档描述契约 → SOFBiz OFBiz 实现的落地映射差异，
> 供 MES 侧联调与 OFBiz 侧维护共同遵守。代码位置：`plugins/carpai-erp-bridge`（`CarpaiMesServices.groovy` /
> `CarpaiMesSupport.groovy` / `servicedef/mes-services.xml` / `api/carpai.rest.xml` `/mes/v1/*`）。

## 1. 端点与基址映射

契约逻辑基址 → OFBiz 物理路径（Jersey REST，apiGroupPath=carpai）：

| 契约路径（§4） | OFBiz 物理路径 | 服务 |
| --- | --- | --- |
| `POST /ext/mes/v1/work-orders/{workEffortId}/completion` | `POST /rest/carpai/mes/v1/work-orders/{workEffortId}/completion` | `carpaiMesReceiveCompletion` |
| `POST /ext/mes/v1/time-reports` | `POST /rest/carpai/mes/v1/time-reports` | `carpaiMesReceiveTimeReport` |
| `POST /ext/mes/v1/quality-results` | `POST /rest/carpai/mes/v1/quality-results` | `carpaiMesReceiveQualityResult` |
| `POST /ext/mes/v1/material-consumptions` | `POST /rest/carpai/mes/v1/material-consumptions` | `carpaiMesReceiveMaterialConsumption` |
| `POST /webhooks/mes` | `POST /rest/carpai/mes/v1/webhooks/mes` | `carpaiMesReceiveWebhookEvent` |
| `POST /api/v1/work-orders`（下发，OFBiz 调 MES） | 由 `carpai.mes.endpoint`（含 `/api/v1`）+ `/work-orders` 组成 | `carpaiMesDownloadWorkOrder` |
| `GET /api/v1/work-orders/{woId}/status`（拉取） | `GET {endpoint}/work-orders/{woId}/status`；本地入口 `GET /rest/carpai/mes/v1/work-orders/{workEffortId}/mes-status` | `carpaiMesGetWorkOrderStatus` |
| —（本地档案查询） | `GET /rest/carpai/mes/v1/work-orders/{workEffortId}/sync-status` | `carpaiMesGetSyncStatus` |
| —（下发触发，管理面） | `POST /rest/carpai/mes/v1/work-order-downloads`，body `{"workEffortId": ...}` | `carpaiMesDownloadWorkOrder` |
| —（车间看板，管理端 JWT） | `GET /rest/carpai/mes/v1/dashboard`，查询参数 `facilityId` / `reportType`（非法 → 42260） | `carpaiMesDashboard` |
| —（台账下钻，管理端 JWT） | `GET /rest/carpai/mes/v1/reports`，过滤 `reportType/workEffortId/woId/facilityId/processedStatus/conservationStatus/dateFrom/dateTo` + 分页 `pageIndex/pageSize`（≤200） | `carpaiMesListReports` |
| —（SPC 控制图，管理端 JWT） | `GET /rest/carpai/mes/v1/spc`，`metric=MEASURE|LABOR_HOURS`（默认 MEASURE）、`itemName/inspectionType/facilityId/dateFrom/dateTo/subgroupSize`（2-10）；X-bar/R 控制限 + 判异规则 1/2/5/8；样本不足 42263 | `carpaiMesSpc` |

出站触发方式：计划确认/主数据变更场景由管理面或集成层调用 `POST /rest/carpai/mes/v1/work-order-downloads`；
MES 未上线（`carpai.mes.endpoint` 留空）时 **fail-closed**，返回 `502 / code 50205`。

## 2. 签名规范实现细节（对契约 §2.2 的补充约定）

- `signing_string = METHOD + "\n" + PATH + "\n" + X-Timestamp + "\n" + X-Nonce + "\n" + SHA256(body)`
- `SHA256(body)`：**小写 hex**（64 字符）；body 为空（GET）时对空串取摘要。
- `signature = BASE64(HMAC_SHA256(secret, signing_string))`：标准 Base64（非 URL-safe、非 hex）。
- **PATH 用物理路径**：调用 OFBiz 时签名路径必须含 `/rest/carpai/mes/v1` 前缀（例：
  `/rest/carpai/mes/v1/work-orders/WO-2026-1201/completion`），不使用契约示例中的 `/ext/mes/v1`。
- `X-Timestamp`：unix 秒；窗口 **±300 秒**。
- `X-Nonce`：全局唯一随机串；OFBiz 进程内 UtilCache 防重放（TTL 600s，键 `apiKey:nonce`）。
  Nonce 在签名通过后才登记；重放（含完整重发）返回 `401 / code 40107 / message 含 NONCE_REPLAY`。
- 请求头按客户端实际发送大小写接收；OFBiz 服务同时声明 canonical 与全小写两个形态。
- 鉴权失败统一 `HTTP 401 / code 40107`，message 带原因（MISSING_AUTH_HEADERS / API_KEY_MISMATCH /
  BAD_TIMESTAMP / TIMESTAMP_OUT_OF_WINDOW / SIGNATURE_MISMATCH / NONCE_REPLAY / CREDENTIALS_MISSING）。
  凭证未配置时同样 fail-closed 40107（`carpai.mes.api.key` / `carpai.mes.api.secret`）。

## 3. 响应信封映射（契约 §2.6 ↔ OFBiz 实际信封）

契约统一信封与 OFBiz REST 层实际信封字段不同，语义对齐如下：

| 契约字段 | OFBiz 实际字段 | 说明 |
| --- | --- | --- |
| `ok` | 无独立字段 | `code==0` 即成功 |
| `code` | `code`（数值） | 契约为字符串码（SUCCESS/…），OFBiz 用已登记数值码，见 §4 |
| `message` | `message` | 一致 |
| `traceId` | `traceId` | 一致（来自 `X-Trace-Id`） |
| `timestamp` | 无独立字段 | 由 `traceId` + 服务端日志定位 |
| `data` | `data` | 失败时可为 null |
| — | `status` / `reason` | OFBiz 附带 HTTP 状态与原因短语 |

示例（完工回传成功）：

```json
{"status":200,"reason":"OK","message":"ok","code":0,"data":{"conservationCheck":"OK","workOrderStatus":"IN_PROGRESS"},"traceId":"..."}
```

## 4. 错误码映射（契约 §5 ↔ contracts/errors/error-codes.md §2.14）

| 契约字符串码 | HTTP | OFBiz code | 场景 |
| --- | --- | --- | --- |
| AUTH_FAILED / SIGNATURE_INVALID / TIMESTAMP_EXPIRED / NONCE_REPLAYED | 401 | 40107 | 鉴权/签名/时间窗/nonce |
| WORK_ORDER_NOT_FOUND | 404 | 40434 | workEffortId 在 OFBiz 不存在 |
| SYNC_PROFILE_NOT_FOUND | 404 | 40435 | 无同步档案（从未下发/回传） |
| IDEMPOTENT_REPLAY / STATE_CONFLICT | 409 | 40917 | 幂等重放/幂等键冲突/工单映射冲突/未下发即查进度 |
| VALIDATION_ERROR | 422 | 42260 | 字段缺失/非法枚举/负数/时间不可解析 |
| BATCH_NOT_FOUND / INSUFFICIENT_STOCK | 422 | 42261 | 批次不存在或库存不足 |
| DOWNSTREAM_FAILURE | 502 | 50205 | OFBiz→MES 下发/查询失败（含 endpoint 未配置 fail-closed） |

成功 `code=0`（HTTP 200）。

### 幂等重放语义（对契约 §2.3 的收敛）

契约在 §2.3 写「HTTP 200」，§2.4 写「409」。实现取 **409 + code 40917**，`data.isReplay=true`
并携带首次结果（`reportLogId` / `reportType` / `externalRefId` / `firstProcessedTs` / `conservationCheck` /
`responseCode`），MES 侧按「视为成功、取回首次结果」处理即可。同幂等键不同报文（SHA256 内容哈希不一致）
同样 40917，message 前缀 `幂等键冲突`。重放会计入台账 `replayCount`，不重复入账。

幂等键规则（与契约 §2.3 一致，`Idempotency-Key` 头优先，缺失时按 body 派生）：
完工 `COMPLETION-{woId}-{reportId}`；工时 `TIME-{woId}-{opSeqId}-{partyId}-{reportDate}`；
质检 `QUALITY-{woId}-{opSeqId}-{sn|lotId|contentHash前16位}`；消耗 `CONSUMPTION-{woId}-{consumptionId}`；
Webhook 按 `eventId` 幂等（`CarpaiMesEvent` 主键）；下发 `WO-DOWNLOAD-{workEffortId}`（出站头）。

## 5. 状态机映射（契约 §7 ↔ OFBiz WorkEffort）

本仓 WorkEffort 状态枚举为 `WEPR_*`（非契约假设的 `PRODUCTION_*`）：

| OFBiz WorkEffort.currentStatusId | 契约 OFBiz statusId（下发报文） | MES woStatus（档案/回传） |
| --- | --- | --- |
| `WEPR_PLANNING` | `PRODUCTION_PLAN_DUE` | `RELEASED` |
| `WEPR_IN_PROGRESS` | `PRODUCTION_IN_PROCESS` | `IN_PROGRESS` |
| `WEPR_COMPLETE` | `PRODUCTION_DONE` | `COMPLETED` |
| `WEPR_ON_HOLD` | `PRODUCTION_HOLD` | `ON_HOLD` |
| `WEPR_CANCELLED` | `PRODUCTION_SCRAP` | `SCRAPPED` |

- 下发报文固定 `workEffortTypeId: "PRODORDER"`（契约词表）。
- 完工累计（合格+报废 ≥ 计划量）→ OFBiz 写 `WEPR_COMPLETE` + `actualCompletionDate`，
  档案 `mesStatus=COMPLETED`。
- Webhook `wo.status.changed`：更新档案 `mesStatus` 并回写 WorkEffort（`WEPR_COMPLETE` 不降级）；
  事件 `sn.traced` 等其余类型仅留痕（`CarpaiMesEvent.processingStatus=ACKED`）。

## 6. 数据落库与守恒对账

| 实体（entitydef/entitymodel-mes.xml） | 用途 |
| --- | --- |
| `CarpaiMesWorkOrderSync` | 工单同步档案：`workEffortId↔woId` 唯一映射、累计产量、`downloadStatus`（NOT_SENT/SENT/FAILED/EXTERNAL） |
| `CarpaiMesReport` | 回传台账：幂等键唯一索引 + 内容哈希 + payload 全文 + 守恒结果 |
| `CarpaiMesEvent` | Webhook 事件台账：`eventId` 主键幂等 |
| `CarpaiMesBatchIssue` | 批次扣减明细：QOH before/after + `postStatus` |

- **守恒对账**：完工累计（合格+报废+返工）> 计划量 → `data.conservationCheck=DEVIATION` +
  `data.conservationMessage`（前缀 `MES-CONSERVATION`），HTTP 仍 200 且正常入账（台账
  `processedStatus=WARNING`）；未超计划为 `OK`。阈值当前为 0（任何超出即告警）。
- **成品入库**（`postedToInventory=true`）：按 `productId+lotId+facilityId` 定位或创建
  `InventoryItem`，写 `InventoryItemDetail`（+qty，`workEffortId` 关联）。
- **物料扣减**（§4.4）：全量校验（批次存在 + QOH 足额）后统一扣减（原子），任一 item 失败整单
  `42261` 拒绝；台账 `CarpaiMesBatchIssue.postStatus=POSTED`。
- **工时**：落 `TimeEntry`（`hours=laborHours`，`fromDate=reportDate`）；`machineHours/shiftId`
  仅存台账。
- 回传引用未下发工单时**自动建档**（`downloadStatus=EXTERNAL`），不拒绝（契约 §1.3 容错优先）；
  `40435` 仅在查询 sync-status / mes-status 且无档案时返回。

## 7. 配置

`config/carpai-bridge.properties.template`（环境变量注入）：

| 键 | 环境变量 | 缺省行为 |
| --- | --- | --- |
| `carpai.mes.api.key` | `CARPAI_MES_API_KEY` | 未配置 → 所有 `/mes/v1/*` 40107 fail-closed；凭据表存在 ACTIVE 行后本全局 Key 入站失效（见 §7.1） |
| `carpai.mes.api.secret` | `CARPAI_MES_API_SECRET` | 同上 |
| `carpai.mes.endpoint` | `CARPAI_MES_ENDPOINT` | 留空 → 下发/进度查询 50205 fail-closed；租户凭据行带 endpoint 时优先于本值 |

### 7.1 租户级凭据（MES-TENANT-1，2027-01-01）

入站凭据从「实例级单 Key」升级为「租户级凭据表 + 实例级兼容回落」，消除多租户共用实例时的跨租户回传风险（背景见 [dealer-tenant-mode.md §4.3](dealer-tenant-mode.md) 与 [docs/plans/mes-tenant-credential-plan.md](../../docs/plans/mes-tenant-credential-plan.md)）：

- **凭据表**：`CarpaiMesCredential`（`apiKey` 全表唯一，`apiSecret` 绑定租户主体 `partyId`，可选 `endpoint` 出站基址覆盖、`facilityId` 归属白名单、`statusId` ACTIVE/DISABLED）。管理端点 `GET/POST /rest/carpai/mes/credentials`、`DELETE /rest/carpai/mes/credentials/{credentialId}`（管理端 JWT + 服务层 FULLADMIN 校验；secret 仅入参明文，回显一律掩码）。
- **入站解析链**：`X-Api-Key` 先查凭据表（ACTIVE）→ 命中用该行 secret 验签并解析 `partyId`；未命中且**凭据表无任何 ACTIVE 行** → 回落实例级 `carpai.mes.api.key/secret`；未命中但已有 ACTIVE 行 → 全局 Key 失效（40107）。凭据表查询异常 fail-closed，不静默回落。
- **兼容期语义**：表为空 = 现状行为（B/C 单租户形态零感知）；登记任一 ACTIVE 凭据后全局入站 Key 立即失效（防迁移后旧 Key 静默通行）。出站始终可回落实例级配置。
- **跨租户回传校验（403/40313）**：租户凭据回传/下发时校验工单归属，三级锚点命中即放行——① `WorkEffortPartyAssignment(roleTypeId=MANUFACTURER)` 当期有效；② `workEffortParentId` 父链上溯（工序工单挂 run 头）；③ 凭据 `facilityId` 白名单 == 工单 `facilityId`。三级全空 fail-closed 拒绝；实例级凭据（兼容期）跳过本校验。台账 `CarpaiMesReport.partyId`/`CarpaiMesWorkOrderSync.partyId` 回填凭据/厂商租户锚点（历史行为空）。
- **出站租户化**：工单同步档案已回填 `partyId` 且该租户凭据 ACTIVE 时，下发/进度拉取用租户凭据的 `endpoint`/`apiKey`/`apiSecret` 签名；否则回落实例级。
- **新增错误码**：`403/40313`（跨租户回传被拒）、`404/40442`（凭据不存在），登记见 [../errors/error-codes.md §2.14](../errors/error-codes.md)。

## 8. 验收对照（契约 §8）

| 验收项 | 验证方式 |
| --- | --- |
| 正确签名放行 / 错误签名 40107 | 单测 `CarpaiMesServicesTests.authRejectionsCover40107` + curl 冒烟 |
| 时间窗 ±300s | 单测（-4000s 用例） |
| Nonce 防重放 | 单测（同 nonce 二次请求 NONCE_REPLAY） |
| 幂等重放/冲突 | 单测 `completionFlowIdempotencyConservation` |
| 完工→状态推进→成品入库 | 单测（WEPR_COMPLETE + InventoryItemDetail） |
| 守恒偏差告警 | 单测（DEVIATION + MES-CONSERVATION 前缀） |
| 批次扣减与 42261 | 单测 `timeQualityConsumptionAnd42261` |
| Webhook ACK/eventId 幂等 | 单测 `webhookAckStatusSyncAnd40435` |
| 下发 fail-closed 50205 | 单测 `downloadFailClosedAndStatusGuards` |
| REST↔servicedef↔Groovy↔错误码一致性 | `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` |
| 车间看板聚合 | 单测 `CarpaiMesServicesTests.dashboardAggregationAndFilters` + 冒烟 `smoke/mes-dashboard-smoke.sh`（未授权 401 / totals / 状态分布 / 进行中进度 / 最近台账 / facilityId+reportType 过滤 / 42260） |
| 台账下钻分页 | 单测 `CarpaiMesServicesTests.listReportsDrilldownAndFilters` + 冒烟 `smoke/mes-dashboard-smoke.sh`（分页 / 枚举过滤 / pageSize 越界 42260） |
| SPC 控制图 | 单测 `CarpaiMesServicesTests.spcControlChartAndAlarms`（4 子组规则 1 触发 + 趋势序列判异 + 枚举/样本不足 42260/42263）+ 冒烟 `smoke/mes-dashboard-smoke.sh` |
| 检验模板库版本化 | 单测 `CarpaiQcServicesTests.planRevisionSnapshotAndHistory`（快照不可变/历史倒序/建单锁定版本/40438/40919）+ 冒烟 `smoke/qc-smoke.sh` 12b 段 |
| AQL 三态严格度查表 | 单测 `CarpaiQcServicesTests.aqlLookupSeverityTransitions`（NORMAL/TIGHTENED/REDUCED 转移 + 极限字码 Ac≥0 + 非法参数 42263）+ 冒烟 12c 段 |
| 检验单业务事件自动建单 ECA | 单测 `CarpaiQcServicesTests.ecaAutoCreateOrder`（收货→IQC/发货→OQC、幂等跳过、无方案静默跳过、全检跳过）；ECA 挂载见 `servicedef/bizac.xml`（receiveInventoryProduct/shipOrder commit，run-on-error=false 双保险） |
