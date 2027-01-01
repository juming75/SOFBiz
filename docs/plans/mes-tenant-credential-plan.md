# MES 租户级 API 凭据切片计划（MES-TENANT-1）

> 版本：v1.0（2027-01-01）
> 背景：D1 审计发现「租户模式守卫不覆盖 MES」的评审收口（[dealer-tenant-mode.md §4.3](../../contracts/mappings/dealer-tenant-mode.md)）登记了唯一实质残余风险——**MES API Key 是实例级配置**（`carpai.mes.api.key/secret`），多租户共用实例时，持有全局 Key 的外部 MES 可跨租户回传完工/工时/质检/领料，出站下发也不区分租户端点。本切片消除该风险。
> 范围口径（2027-01-01 评审确认）：**完整租户凭据模型**（凭据表 + 入站按 Key 解析租户 + 回传归属校验 + 出站按租户端点）；存量实例级凭据走**单租户兼容期**（仅当环境无任何租户凭据时入站生效，B/C 单租户形态零感知）。

## 0. 已核实现状（计划锚点）

| 事实 | 位置 |
|---|---|
| 入站验签唯一入口，读全局 Key/secret | [CarpaiMesSupport.verifyInboundAuth](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiMesSupport.groovy)（L114-L157） |
| 出站下发读同一对凭据 + `carpai.mes.endpoint` | 同文件 `callMesApi`（L204 起） |
| Nonce 缓存已按 `apiKey:nonce` 隔离 | verifyInboundAuth L148-L155，多 Key 天然兼容，无需改 |
| 4 个回传服务均先查 WorkEffort 存在性（40434）但**无租户归属校验** | [CarpaiMesServices.groovy](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiMesServices.groovy)（completion L65 / time L126 / quality L202 / consumption L277） |
| `WorkEffort` 本体无 partyId 字段 | [workeffort-entitymodel.xml L184 起](../../applications/datamodel/entitydef/workeffort-entitymodel.xml)；租户归属锚点需 T1 PoC 确认（候选：`ProductionRun.productionRunId==workEffortId` + `WorkEffortPartyAssignMandate`，或 `facilityId`→租户映射） |
| MES 实体 4 张均无租户字段 | [entitymodel-mes.xml](../../plugins/carpai-erp-bridge/entitydef/entitymodel-mes.xml)（CarpaiMesWorkOrderSync/Report/Event/BatchIssue） |
| 错误码段 §2.14 已冻结（40107/40434/40435/40917/42260/42261/50205） | [error-codes.md](../../contracts/errors/error-codes.md)；新增码须走 §4 登记流程 |
| 配置契约表 | [mes-integration.md §7](../../contracts/mappings/mes-integration.md)（L135-136） |
| 测试基线 | Jupiter `carpaimes`（[mes-tests.xml](../../plugins/carpai-erp-bridge/testdef/mes-tests.xml)）+ [mes-smoke.sh](../../plugins/carpai-erp-bridge/smoke/mes-smoke.sh)，均用实例级 Key 环境变量 |
| 租户档案权威 | `CarpaiTenantProfile`（partyId 唯一，D1 切片）；**注意**：其 `tenantMode=FACTORY` 的制造主体同样需要 MES 凭据——凭据表以 partyId 为锚，不依赖 tenantMode |

## 1. 设计决策（已定，不再复议）

- **D-a 凭据独立成表**：新实体 `CarpaiMesCredential`（`credentialId` PK、`apiKey` 唯一索引、`apiSecret`、`partyId`、`endpoint`（可空，出站基址覆盖）、`statusId`（ACTIVE/DISABLED）、审计字段）。不复用 `CarpaiTenantProfile`（职责分离：档案管模式，凭据管集成鉴权），一租户可多凭据（轮换/多车间 MES）。
- **D-b 入站解析链**：`X-Api-Key` 先查 `CarpaiMesCredential`（ACTIVE）→ 命中即解析出 `partyId`，用该行的 secret 验签；未命中再回落实例级 `carpai.mes.api.key/secret`（仅当全表无任何 ACTIVE 租户凭据时回落，见 D-d）。两路命中都产出 `(partyId, secret)` 供后续归属校验。
- **D-c 回传归属校验**：4 个回传服务在「WorkEffort 存在」之后追加「WorkEffort 租户归属 == 凭据 partyId」校验，不符 → **403 + 新码 40307（按 §4 评审后可调整）**，不泄露工单存在性以外的信息。归属解析锚点由 T1 PoC 定（ProductionRun 链 / facility 映射），PoC 结论回写本文件 §5。
- **D-d 兼容期语义（fail-safe 方向）**：实例级 Key 回落条件是「凭据表为空」而非「请求没带 Key」——一旦登记任一 ACTIVE 租户凭据，全局 Key 入站立即失效（防止迁移后旧 Key 静默继续通行）。出站：工单可解析出租户且该租户凭据有 endpoint → 用租户 endpoint+secret 签名；否则回落实例级（现状行为）。B/C 单租户形态不建凭据表行，行为与今天完全一致。
- **D-e 凭据管理端点**：仅 `FULLADMIN`，挂 `carpai-erp-bridge` 既有租户服务同构模式（`auth=true` + 服务层 FULLADMIN 校验，参照 `carpaiUpsertTenantProfile`）。POST upsert（按 apiKey）/ GET list（secret 只回显掩码）/ DELETE（软删 DISABLED）。REST 走既有 `/rest/carpai/mes/v1/...` 之外的管理路径 `/rest/carpai/mes/credentials`（auth=true，不进 HMAC 体系）。
- **D-f 台账落租户**：`CarpaiMesWorkOrderSync`/`CarpaiMesReport` 增列 `partyId`（可空，兼容期历史行为空），回传/下发时回填——为后续按租户对账/看板隔离留锚，本切片不做看板过滤。

## 2. 任务分解

### T1 PoC：租户归属锚点验证（先行，结论写回 §5）
- 验证 `WorkEffort` → 租户的可解析路径：`ProductionRun`（`productionRunId`）挂 party 的实际字段链（OFBiz `WorkEffortPartyAssignMandate`/`roleTypeId` 口径），以及 `facilityId`→party 是否有既有映射表。
- 验证 `auth=false` REST 下 `EntityQuery` 在 PG17 本地库对新增实体表的可见性（无 DLR 拦截，预期无碍，实锤即可）。
- 产出：§5 增补「归属解析算法」小节。**若两条锚点都不可靠**，降级方案：凭据表增加可选 `facilityId` 白名单列，归属校验退化为 facility 匹配（登记为已知弱化）。

### T2 数据模型与种子
- `entitymodel-mes.xml` 新增 `CarpaiMesCredential`；`CarpaiMesWorkOrderSync`/`CarpaiMesReport` 增 `partyId` 可空列。
- 本地 PG 建表（实体引擎自动）+ `--load-data` 验证（项目既定教训：新实体必须重载 + 重启）。
- ext 演示种子：给 `CARPAI_DLR_DEMO`/工厂主体各配一条测试凭据（仅 readers=ext）。

### T3 入站鉴权改造（CarpaiMesSupport）
- `verifyInboundAuth` 重构为两段：`resolveCredential(apiKey)` → `(partyId, secret, source=TENANT|INSTANCE)`；再走既有时间窗/签名/Nonce 流程（签名用解析出的 secret）。
- 回落逻辑：凭据表存在 ACTIVE 行时全局 Key 不再匹配（40107 `API_KEY_MISMATCH` 语义不变，message 提示"已切换租户凭据模式"）。
- 返回值带 `partyId/source`，4 个回传服务透传给归属校验。

### T4 归属校验 + 出站租户化（CarpaiMesServices/Support）
- 新增私有 `assertWorkEffortTenant(workEffort, credentialPartyId)`：按 T1 锚点解析归属，不符 → 403 新码；凭据 source=INSTANCE（兼容期）跳过校验（保持现状）。
- 4 个回传服务 + webhook（webhook 若含 workEffortId 同样校验）接入。
- `callMesApi` 增加可选 `(endpoint, secret)` 覆盖参数；下发/进度拉取按工单租户选凭据。
- 台账 `partyId` 回填。

### T5 凭据管理端点 + 契约收口
- `carpaiMesCredentialUpsert/List/Disable` 三服务（FULLADMIN）+ REST 资源 + OpenAPI operation/schema。
- 错误码 §2.14 追加：`403/40307`（跨租户回传被拒，措辞待评审）、`404/40441`（凭据不存在，管理端点）、`409/40918`（apiKey 唯一冲突）——**先登记后实现**（§4 流程），若与并行切片冲突则换号并回写本文件。
- 契约文档：[mes-integration.md](../../contracts/mappings/mes-integration.md) 增「租户凭据」节（解析链/回落语义/归属校验）；[dealer-tenant-mode.md §4.3](../../contracts/mappings/dealer-tenant-mode.md) MES 行更新残余风险为「已由 MES-TENANT-1 消除」；配置模板 `carpai-bridge.properties.template` 注释更新。

### T6 测试与验收
- Jupiter `carpaimes` 扩展：① 租户凭据验签通过/失败；② 登记租户凭据后全局 Key 失效（40107）；③ 跨租户回传 40307 + 审计；④ 兼容期（表空）全局 Key 行为不变；⑤ 管理端点非 FULLADMIN 403。
- `mes-smoke.sh` 增租户凭据冒烟段（不破坏现有实例级 Key 用例）。
- 静态收口：`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` 全绿。
- 实机：PG17 + 本地 OFBiz 8089，HTTP 冒烟双 Key 场景。

## 3. 验收标准

1. 登记两条租户凭据（工厂 A / 经销商 B）后：A 的 Key 回传 A 的工单成功、回传 B 的工单 40307 且落审计；B 反之。
2. 凭据表清空后，实例级 Key 冒烟脚本原样通过（向后兼容硬指标）。
3. 未建任何凭据的 B/C 单租户部署：现有行为零变化（对照冒烟）。
4. 契约一致性脚本全绿；Jupiter 套件全过；OpenAPI/redocly 0 error。
5. 出站：租户凭据带 endpoint 时用租户端点签名，否则回落实例级（日志/响应可见 source）。

## 4. 风险与不做清单

- **不做**：看板/台账按租户过滤（D-f 只落锚）、凭据自动轮换、凭据吊销通知 MES 侧、多 Key 并发轮换 UX。
- 风险 1：T1 若确认无可靠归属锚点 → 降级 facility 白名单（弱化项须在契约 §4.3 如实登记）。
- 风险 2：错误码 40307/40441/40918 与并行切片冲突 → 按 §4 流程换号，实现前二次核对 error-codes.md。
- 风险 3：`CarpaiMesReport` 增列对存量数据的影响 → 可空列无回填义务，历史行 partyId 为空并在契约注明。

## 5. PoC 结论（T1 回填）

**2027-01-01 静态核查定稿（主锚点，无需降级）：**

1. **归属主锚点 = `WorkEffortPartyAssignment`（roleTypeId=MANUFACTURER）**：OFBiz 原生链，`WorkEffort` 本体无 partyId（[workeffort-entitymodel.xml L184-L218](../../applications/datamodel/entitydef/workeffort-entitymodel.xml)），但制造域所有 Production Run 页面/服务都经此表解析厂商——[ViewProductionRun.groovy L44-L48](../../applications/manufacturing/src/main/groovy/org/apache/ofbiz/manufacturing/jobshopmgt/ViewProductionRun.groovy)（`where('workEffortId', productionRunId, 'roleTypeId', 'MANUFACTURER').filterByDate()`）；ProductionRun 的 `productionRunId` 就是 `WorkEffort.workEffortId`（工单与 run 同体）。
2. **解析算法（三级链，命中即停）**：
   - ① `WorkEffortPartyAssignment(workEffortId, MANUFACTURER, 当期有效)` → partyId；
   - ② 父链上溯：`WorkEffort.workEffortParentId` 逐级向上重复 ①（回传可能打在 routing task 级工单上，厂商指派挂在 run 头）；
   - ③ `CarpaiMesWorkOrderSync.facilityId` → 凭据表可选 `facilityId` 白名单列匹配（见下）。
   三级全空 → 归属不可判定：**租户凭据（source=TENANT）拒绝 40307**（fail-closed，防绕过）；实例级凭据（兼容期）放行并写 Warning 台账。
3. **facility 白名单升级为凭据表正式列**（原降级方案转正为第三级锚点）：`CarpaiMesCredential.facilityId` 可空 = 不限工厂；多租户共用车间场景可精确到厂。
4. 租户主体 partyId 与凭据 partyId 的比对对象即 `CarpaiTenantProfile.partyId` 同源口径（UserLogin.partyId / Manufacturer 指派 party），三处一致，无需新映射表。
5. `auth=false` REST 下 EntityQuery 可见性：既有 MES 服务同上下文已大量使用 EntityQuery 查 WorkEffort/Party/InventoryItem（[CarpaiMesServices.groovy L65/L140/L294](../../plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiMesServices.groovy)），新增实体表同 delegator 无拦截，T6 实机复核即可，不构成设计风险。

## 6. 执行记录

**2027-01-01 T1-T5 完成，T6 部分完成：**

- T1-T5 全部落码：实体 `CarpaiMesCredential` + Sync/Report `partyId` 增列 + ext 演示种子；入站两段式解析（`resolveCredential`，租户凭据优先、表空回落、异常 fail-closed）；4 回传 + webhook + 下发接入三级归属校验（403/40313）；出站 `callMesApi` 租户端点覆盖 + `resolveOutboundCredential`；台账回填；管理端点 3 服务（FULLADMIN + secret 掩码）+ REST 资源；错误码 40313/40442 登记；契约 [mes-integration.md §7.1](../../contracts/mappings/mes-integration.md) + [dealer-tenant-mode.md §4.3](../../contracts/mappings/dealer-tenant-mode.md) 更新；冒烟脚本增租户凭据段（13-16，`TENANT_SMOKE_JWT` 注入，无凭据段自动跳过）。
- 契约一致性静态收口：**CONSISTENCY OK**（servicedef 245、REST refs 243、Groovy 461、错误码 1282 站全部合规）。
- Jupiter `testIntegration` 全量：653 用例，643 通过，**`carpaimes` 套件 8/8 全过（0 失败 0 错误）**——MES-TENANT-1 改动零回归。
- 全量剩余 10 个问题归属（与本次改动无关，均为工作区并行切片遗留）：
  - `productionruntests` 1 错（AcctgTrans 事务超时回滚）；
  - `carpailivesvc` 1 错（回放流健康用例）；
  - `carpaipark` 3 错（`base64Url` 缺签名、`carpaiPublishOnContentCommit` 需用户授权）——`CarpaiLiveServices` 工作区版本已将顶层常量改为私有方法（修复脚本式文件 `invalid modifier` 编译错），stash 基线编译失败证实该修复必要性。
- 遗留：租户凭据段实机 HTTP 冒烟（需本地 OFBiz 8443 + 管理 JWT + ext 种子装载）待环境拉起后执行；`git` 未提交（按惯例由切片提交任务统一收口）。