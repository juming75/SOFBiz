# IE 人机工效风险登记与看板（IE-COST-4）实施规格

- 状态：**Verified**（2027-01-01 完成；ie4 冒烟 32/32 全绿、契约 CONSISTENCY OK；Admin ie 域第 7 Tab「人机工效」+ tsc 0 新增错误）
- 日期：2027-01-01
- 上游规划：mapping 五大类之后的用户确认扩展方向——人机工效（工效学）风险登记：肌肉骨骼/重复性/负荷风险评估留痕 + 风险分级 + 改善闭环 + 看板 Tab
- 前置轮次：
  - IE-COST-1（标准工时/停机/利用率，Verified）
  - IE-COST-2（产线拓扑/线平衡/OEE/人效/差异/防错/TPM，Verified）
  - IE-COST-3（工位抽样/OEE 线级日历化/差异自动对账/动作时间库，Verified）
- 本轮范围（用户确认："IE-COST-4 立项（大致会是 CarpaiErgoAssessment 风险登记表 + 评估服务 + 看板 Tab）"）：
  1. **风险登记表**：新增 `CarpaiErgoAssessment` 实体（评估事件：工位 × 方法 × 得分 × 自动风险分级 × 状态闭环）。
  2. **评估服务**：`carpaiIec4SaveErgoAssessment`（创建/更新，riskLevel 自动推导）+ `carpaiIec4ListErgoAssessments`（过滤 + riskSummary 分级聚合 + 单查）。
  3. **REST**：`/ie/v1/ergo-assessments`（GET+POST）+ `/ie/v1/ergo-assessments/{assessmentId}`（GET 单查）。
  4. **错误码**：新增 2 码 §2.21。
  5. **看板 Tab**：Medusa Admin `ie` 域看板第 7 Tab「人机工效」（风险汇总卡 + 列表 + 登记/更新表单）。
- 权威落点：OFBiz 权威，全部落 `plugins/carpai-erp-bridge`；不新建插件。
- 关联技能：`ofbiz-contract-check`、`local-stack-recovery`、`git-slice-commits`

---

## 0. 已确认决策

| 决策点 | 结论 |
|---|---|
| 本轮交付 | 1 新实体 `CarpaiErgoAssessment` + 2 服务 + 2 REST 资源 + 错误码 2 个（§2.21）+ Admin ie 看板第 7 Tab「人机工效」+ 冒烟 + 契约终检 |
| 落点 | `carpai-erp-bridge`：`entitydef/entitymodel-iec4.xml`（新建）+ `servicedef/ie4-services.xml`（新建）+ `CarpaiIec4Services.groovy`（新建）；复用 `CarpaiIecSupport`（isIecWriter/normalizeUpper/parseDateTime/toBigDecimal）；`ofbiz-component.xml` 注册 entitymodel-iec4 + ie4-services |
| 枚举承载 | 字符串常量不建字典表（沿用 `CarpaiIecSupport` 风格），常量集中 `CarpaiIecSupport`：`ERGO_METHODS`（RULA/REBA/NIOSH/CUSTOM）、`ERGO_RISK_LEVELS`（ERGO_RISK_LOW/MODERATE/HIGH/CRITICAL）、`ERGO_ASSESS_STATUSES`（ERGO_ASSESS_OPEN/ERGO_ASSESS_CLOSED） |
| 风险分级口径 | **统一 4 档**（与 method 无关，简化 v1；method 仅留痕，阈值差异后续按需扩展）：score < 3 → LOW；3 ≤ score < 6 → MODERATE；6 ≤ score < 8 → HIGH；score ≥ 8 → CRITICAL。score 域 [0,10] 数值，非法 42273。riskLevel 由服务端推导，**不接受调用方传入**（传入忽略） |
| 状态闭环 | `statusId` 缺省 `ERGO_ASSESS_OPEN`；更新可置 `ERGO_ASSESS_CLOSED` 并附 `correctiveAction`（改善措施，建议非强制） |
| 权限 | 写=登记/更新（`CarpaiIecSupport.isIecWriter`：FULLADMIN/CARPAI_FAC_ADMIN，越权 40315）；只读=列表/单查 |
| 错误码段 | 新增 2 码（全仓 Grep 确认未占用）：`40453`（人机工效评估记录不存在）、`42273`（评估参数非法：缺参/method 枚举非法/score 非数值或超 [0,10]/statusId 非法/assessmentDate 非法）；复用 40315/40446/42267。登记 `contracts/errors/error-codes.md` §2.21 |
| 前端 | `medusa/apps/backend`：`ofbiz-adapter/client.ts` 2 方法 + `types.ts` 2 类型；`api/admin/ie/ergo-assessments/route.ts`（GET+POST 透传）+ `ergo-assessments/[assessmentId]/route.ts`（GET）；`admin/components/ie/ergo-section.tsx` 新建；`admin/routes/ie/page.tsx` 加第 7 Tab；`shared.ts` 加 3 组 label |
| 冒烟 | `smoke/ie4-seed.cjs`（facility IE4S-FAC-1 + 线 IE4S-LINE-1，幂等先删后插）+ `smoke/ie4-smoke.sh`（≈18 断言，bash + curl + `near()` 数值容差） |
| 不动项 | 不改 IE-COST-1/2/3 任何服务签名/实体；`CarpaiWorkstationSample`（工位抽样）与 `CarpaiErgoAssessment`（工效评估）正交：前者记录状态分布，后者记录风险评估事件 |
| 提交 | 并行会话同仓；`git-slice-commits` 流程切片 commit（中文 Conventional Commits），共享文件（ofbiz-component.xml / carpai.rest.xml / error-codes.md / client.ts / types.ts / page.tsx）行级 hunk 拆分 + `git diff --cached` 逐行核验；禁 `add -A`；提交前 `git log -1` 核对 |

## 1. 目标与非目标

### 1.1 目标（本地可验证）

1. `CarpaiErgoAssessment` 实体 + entitymodel-iec4.xml + component 注册。
2. `carpaiIec4SaveErgoAssessment`（创建/更新，riskLevel 自动推导，枚举/域校验）+ `carpaiIec4ListErgoAssessments`（过滤 + riskSummary 分级计数占比 + 单查 40453）。
3. REST 2 资源（`/ie/v1/ergo-assessments` GET+POST、`/ie/v1/ergo-assessments/{assessmentId}` GET）。
4. 错误码 §2.21（2 码）。
5. Admin ie 看板第 7 Tab「人机工效」：riskSummary 4 卡（LOW/MODERATE/HIGH/CRITICAL 计数+占比）+ 列表（分级徽章/状态筛选/窗口）+ 登记表单（创建或按 assessmentId 更新闭环）。
6. 契约四方一致（entitydef/servicedef/REST/error-codes）+ 冒烟全绿 + 门禁 4 任务。

### 1.2 非目标（本轮不做）

- 多部位分项评分明细（RULA A/B/C/D 分项、REBA 子项）——`bodyRegions` 以字符串承载受影响部位描述，不建明细表。
- 评估标准库主数据（method 参数化阈值表）——统一 4 档规则硬编码服务内。
- 自动采集/在线问卷——评估由管理端人工登记。
- 改善措施工单化（跟踪/到期提醒）——`correctiveAction` 仅文本留痕，闭环靠 statusId=CLOSED。
- 工效成本折算（如 MSD 损失成本）——后续轮视需要。

## 2. 实体设计（新增 1 实体，无 seed 字典）

落点：`plugins/carpai-erp-bridge/entitydef/entitymodel-iec4.xml`（新建）。

### 2.1 CarpaiErgoAssessment（人机工效风险评估事件）

| 字段 | 类型 | 说明 |
|---|---|---|
| `assessmentId` | id (PK) | 主键 |
| `facilityId` | id | 工位/设备（软引用 Facility，存在性校验 42267） |
| `lineId` | id (opt) | 关联产线（软引用 CarpaiManufacturingLine，传则 40446） |
| `opSeqId` | numeric (opt) | 工序序号（如可归因） |
| `workerUserLogin` | id-vlong (opt) | 被评估操作者（可空=岗位评估） |
| `method` | id | `RULA/REBA/NIOSH/CUSTOM`（方法留痕，大写归一） |
| `score` | numeric | 评估得分（[0,10]） |
| `riskLevel` | id | `ERGO_RISK_LOW/MODERATE/HIGH/CRITICAL`（服务端按 §0 统一规则推导，不落调用方值） |
| `bodyRegions` | very-long (opt) | 受影响部位（分号分隔，如 腰椎;右腕） |
| `statusId` | id | `ERGO_ASSESS_OPEN/ERGO_ASSESS_CLOSED`（缺省 OPEN） |
| `correctiveAction` | very-long (opt) | 改善措施（闭环时建议填写） |
| `assessmentDate` | date-time | 评估日期 |
| `remarks` | very-long (opt) | 备注 |
| `createdByUserLogin` | id-vlong | 创建人 |
| `createdDate` | date-time | 创建时间 |

索引：`CARPAI_IEC4_ERGO_FAC`（facilityId, assessmentDate）；`CARPAI_IEC4_ERGO_LINE`（lineId, riskLevel）；`CARPAI_IEC4_ERGO_RISK`（riskLevel, statusId）。

无唯一键：同一工位可多次评估（历史留痕），更新走 assessmentId。

## 3. 服务设计（2 服务，CarpaiIec4Services.groovy）

信封与私有 helper 沿用 IE-COST-3 模式：`ok(data, status?)` / `fail(httpStatus, code, msg)`；返回 Map **禁止 GString**（Jackson 序列化陷阱，字符串拼接）。

### 3.1 carpaiIec4SaveErgoAssessment

- 写权限 40315。
- **创建**（assessmentId 空）：`facilityId`/`method`/`score`/`assessmentDate` 必填；facility 不存在 42267；lineId 传则产线不存在 40446；method 归一后不在 `ERGO_METHODS` 42273；score 非数值或超 [0,10] 42273；statusId 传则枚举校验 42273，缺省 OPEN；riskLevel 推导；`created=true` 201。
- **更新**（assessmentId 传）：不存在 40453；可改 facilityId（存在性）/lineId/opSeqId/workerUserLogin/method（改后重新推导 riskLevel）/score（同校验重推导）/bodyRegions/statusId（枚举校验）/correctiveAction/assessmentDate（可空=不改）/remarks；`updated=true` 200。

### 3.2 carpaiIec4ListErgoAssessments

- 过滤：facilityId / lineId / workerUserLogin / method / riskLevel / statusId（均选填，枚举字段非法 42273）+ assessmentDate 窗口 `[windowFrom, windowThru]`（yyyy-MM-dd[THH:mm]，倒置 42273）+ 分页（pageSize 缺省 20 上限 200，pageIndex 缺省 1）。
- 排序：assessmentDate DESC, score DESC。
- `riskSummary`：对**全量过滤集**（不分页）按 riskLevel 计数 + pct（2 位小数）+ `openCount` + `total`。
- `assessmentId` 传入 → 单查（items + count=1），不存在 40453。

## 4. REST（api/carpai.rest.xml 追加 2 资源，/ie/v1 段内）

```
GET  /ie/v1/ergo-assessments            → carpaiIec4ListErgoAssessments
POST /ie/v1/ergo-assessments            → carpaiIec4SaveErgoAssessment
GET  /ie/v1/ergo-assessments/{assessmentId} → carpaiIec4ListErgoAssessments（assessmentId 单查）
```

## 5. 错误码（contracts/errors/error-codes.md §2.21，IE-COST-4 新增）

| HTTP | code | 含义 | 处置 |
|---|---|---|---|
| 404 | `40453` | 人机工效评估记录不存在（assessmentId 无对应行） | 先经列表/单查确认 ID |
| 422 | `42273` | 评估参数非法：facilityId/method/score/assessmentDate 缺失、method 非 RULA/REBA/NIOSH/CUSTOM、score 非数值或超 [0,10]、statusId 非法、窗口倒置 | 修正参数重试 |

复用：40315（非写权限）、40446（产线不存在）、42267（工厂/车间/设备不存在）。

## 6. 前端（Medusa Admin ie 域看板第 7 Tab「人机工效」）

- `ofbiz-adapter/client.ts`：`listIeErgoAssessments(query)` / `saveIeErgoAssessment(payload)`（透传 `/carpai/ie/v1/ergo-assessments`）。
- `types.ts`：`IeErgoAssessmentView` / `IeErgoAssessmentList`（含 riskSummary）。
- `api/admin/ie/ergo-assessments/route.ts`（GET+POST 透传）+ `api/admin/ie/ergo-assessments/[assessmentId]/route.ts`（GET 单查），模式同 `inspections/route.ts`。
- `admin/components/ie/ergo-section.tsx`：
  - 顶部 riskSummary 4 卡（LOW/MODERATE/HIGH/CRITICAL 计数 + pct，颜色分级）+ openCount；
  - 列表（工位/线/方法/得分/风险徽章/状态/评估日期/改善措施摘要）+ 筛选（facilityId/riskLevel/statusId/近 30 天窗口开关）；
  - 登记表单（facilityId/lineId 选填/method 下拉/score 0-10 步进 0.5/bodyRegions/statusId/correctiveAction/remarks；填 assessmentId=更新闭环）；
  - 标签走 `shared.ts` 新增 `ERGO_METHOD_LABEL` / `ERGO_RISK_LABEL` / `ERGO_ASSESS_STATUS_LABEL`。
- `admin/routes/ie/page.tsx`：`IeTab` 加 `"ergo"`，TABS 追加「人机工效」，条件渲染。

## 7. 冒烟（smoke/ie4-seed.cjs + smoke/ie4-smoke.sh）

seed（幂等，先删 `IE4S-` 前缀）：FACILITY `IE4S-FAC-1`（FACILITY_TYPE_ID='CARPAI_WH_GOODS'）+ 线 `IE4S-LINE-1`（挂 IE4S-FAC-1，LINE_STATUS_ACTIVE）；输出 facility/line 坐标。

断言（bash + curl，`near()` 数值容差 0.011；HTTP Basic admin/ofbiz，JWT 同 ie3 模式）：

| # | 场景 | 期望 |
|---|---|---|
| S1 | 创建 score=2 | 201 created，riskLevel=ERGO_RISK_LOW |
| S2 | 创建 score=4.5 | MODERATE |
| S3 | 创建 score=7 | HIGH |
| S4 | 创建 score=9，lineId=IE4S-LINE-1 | CRITICAL |
| S5 | 创建缺 facilityId | 422/42273 |
| S6 | 创建 facilityId=IE4S-NONE | 422/42267 |
| S7 | 创建 score=11 | 422/42273 |
| S8 | 创建 score=abc | 422/42273 |
| S9 | 创建 method=FOO | 422/42273 |
| S10 | 创建 lineId=IE4S-NONE-LINE | 404/40446 |
| S11 | 列表 facilityId=IE4S-FAC-1 | total=4，riskSummary 四档各 count=1 pct=25.00，openCount=4 |
| S12 | 列表 riskLevel=ERGO_RISK_HIGH | count=1 |
| S13 | 列表 assessmentId 单查（S1 行） | count=1 items[0].score=2 |
| S14 | 列表 assessmentId=IE4S-NONE | 404/40453 |
| S15 | 更新 S1 行 score=8.5 | 200 updated，riskLevel=ERGO_RISK_CRITICAL |
| S16 | 更新 S1 行 statusId=ERGO_ASSESS_CLOSED + correctiveAction | 200，statusId 回显 CLOSED |
| S17 | 更新 assessmentId=IE4S-NONE | 404/40453 |
| S18 | 列表窗口 windowFrom>windowThru | 422/42273 |
| S19 | 列表 pageSize=2 | items.length=2，count 仍为过滤集总数（≥2） |

## 8. 执行顺序与验证

1. entitymodel-iec4.xml + ofbiz-component.xml（2 行 hunk）→ 重启 OFBiz（`runtime/tmp/start-ofbiz-ie.bat` 后台，就绪轮询 `https://localhost:8443/webtools/control/main==200`，300-330s）。
2. CarpaiIec4Services.groovy + ie4-services.xml + carpai.rest.xml 2 资源 + error-codes.md §2.21 → 重启。
3. 冒烟 seed + smoke 全绿；ie3 冒烟回归（抽 3-5 条核心断言即可，避免重复长耗时）可选。
4. 前端：client/types/route/section/page Tab → `npx tsc -p src/admin/tsconfig.json --noEmit` 0 新增错误 + `npx medusa lint` 0 errors。
5. 契约终检 `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --root D:/studying/Carpfamily/SOFBiz` → CONSISTENCY OK；门禁 `./gradlew checkstyleMain checkstyleTest codenarcMain codenarcTest -q`（CarpaiIec4Services 若触发 codenarc 大文件规则，按 IE-COST-3 先例 build.gradle exclude + 台账一行）。
6. mapping 回填（§6 追加 IE-COST-4 段落）+ 本 spec 状态 Verified；切片 commit（feat 主切片 → 可选 chore → docs）+ push（push 前 `git log -1` 核对属本会话）。

## 9. 风险与备注

- 并行会话（ONB-1 商家入驻/org/APS 排程）同仓活跃：共享文件必须行级 hunk + 逐行核验；此前已发生并行会话回退已提交文件（rest.xml/component.xml 的 iec3 行被旧快照覆盖）的事故，本轮提交前对 `carpai.rest.xml`/`ofbiz-component.xml` 以 `git diff` 再核一次 iec3/iec4 行齐全。
- Groovy 改完必须重启 OFBiz 才生效。
- 所有业务表 PK varchar(20)：冒烟 ID 用 `IE4S-` 前缀（≤20）。
- OFBiz `EntityQuery.where` 链式覆盖陷阱：多条件一律单 `EntityCondition.makeCondition([...], AND)`。
