# 卖家数据决策层契约（P1c 合规知识库与合规门禁）

> 对应规格：[.trae/specs/seller-data-decisions/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md) FR-D6/FR-D8/FR-D9、AC-D6/AC-D8，任务 [tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/tasks.md) Task 7/Task 8。
> 错误码登记在 [contracts/errors/error-codes.md](../errors/error-codes.md) §2.7；前序契约见 [seller-data.md](./seller-data.md)、[seller-profit-stocking.md](./seller-profit-stocking.md)。

## 1. 边界与治理约束

- **权威边界（A3）**：OFBiz 是合规规则、证据登记、门禁检查记录的唯一权威；Medusa 为 Admin 工作台与渠道 Listing 发布预检控制面；carpai-desk 通过只读视图/查询 API 消费，不回写。
- **不伪造官方结论（A5）**：规则仅来自可引用的公开资料，必须记录 `sourceUrl`、`sourceExcerpt`、`sourceRetrievedDate`；平台只提供 `DRAFT`/`PENDING_REVIEW` 候选规则，**复核责任人为商家财务**，只有经商家财务复核确认（`VERIFIED`）的规则才参与强制门禁与成本承诺；未复核/过期/暂无规则时明确提示“待商家财务复核/暂无适用规则”，不视为合规通过，也不直接阻断（门禁 `WARN`）。
- **只读不回写**：门禁检查只写 `CarpaiComplianceGateCheck` 与 `CarpaiSellerDataAudit(domain=COMPLIANCE)`，不修改 Listing/商品/订单/库存；规则/证据/门禁结果不自动申报、不自动改价、不自动下采购单。
- **禁止编造成本**：`estimatedCost` 当前无公开报价，候选种子不填默认值；由商家财务复核时维护单件估算合规成本（per unit，用于进入订单行利润瀑布；一次性认证费可由财务按预计销量折算）。未复核估算只进入 `costSummary.reference`（仅参考），不进入 `costSummary.verified`（可承诺）。
- **首批品类/市场（A7）**：`categoryCode ∈ {CONNECTED_VEHICLE, DRONE, UGV, TEXTILE}`；`marketCode ∈ {US, EU, GB, JP, SEA, ME}`；规则类型 `ruleTypeId ∈ {CERTIFICATION, TAX_REGISTRATION, IMPORTER_QUALIFICATION, PRIVACY, LABELING, HS_TARIFF}`。
- **列宽**：`ruleCode`/`version`/枚举 ≤20–60 字符；ID 类字段按 OFBiz 类型；成本 `NUMERIC(18,2)`。

## 2. 数据模型（OFBiz，`plugins/carpai-erp/entitydef/entitymodel.xml`）

### 2.1 `CarpaiComplianceRule`（版本化合规规则）

| 字段 | 说明 |
|---|---|
| `ruleId` (PK) | 规则版本主键 |
| `ruleKey` (唯一) | 幂等键 `CP` + sha256(`categoryCode|marketCode|ruleTypeId|ruleCode|version`) 前 17 位 |
| `ruleCode` + `version` (唯一组合) | 同一规则编码保留多版本，版本号 ≤20 |
| `categoryCode` / `marketCode` / `ruleTypeId` | 适用维度（§1 枚举） |
| `title` / `requirement` | 标题与要求描述（公开资料整理，需复核） |
| `requiredEvidence` | JSON 数组 `[{code,name,mandatory}]`，`code` 为 2–20 位大写字母/数字/下划线且不重复 |
| `mandatoryFlag` | `Y`/`N`，VERIFIED 且必需证据缺失才触发门禁阻断 |
| `estimatedCost` / `costCurrencyUomId` / `costNote` | 单件估算合规成本（可空，币种 3 位大写；未填成本不得填币种） |
| `effectiveFrom` / `effectiveTo` | 生效区间 `[effectiveFrom, effectiveTo)`，`effectiveTo` 必须晚于 `effectiveFrom` |
| `sourceUrl` / `sourceExcerpt` / `sourceRetrievedDate` | 公开来源链接（http/https，≤255）、引用要点（≤4000）、检索日期 |
| `statusId` | `DRAFT` / `PENDING_REVIEW` / `VERIFIED` / `EXPIRED` |
| `reviewedBy` / `reviewedAt` / `reviewNote` | 商家财务复核留痕 |
| `supersedesRuleId` | 可选，指向同 `ruleCode`/品类/市场/规则类型的旧版本 |
| `createdByUserLogin` / `createdDate` / `lastUpdated` / `note` | 录入与更新留痕、免责声明 |

状态机：`DRAFT --submit--> PENDING_REVIEW --VERIFY--> VERIFIED --expire--> EXPIRED`；`PENDING_REVIEW --REJECT--> DRAFT`。新建始终为 `DRAFT`；`VERIFIED` 需先 `PENDING_REVIEW` 且来源三项齐全；重复 `VERIFY` 同复核人/同意见幂等重放，否则 `40912`。

### 2.2 `CarpaiComplianceEvidence`（合规证据登记）

| 字段 | 说明 |
|---|---|
| `evidenceId` (PK) | 证据主键 |
| `evidenceKey` (唯一) | 幂等键 `CE` + sha256(`ruleId|productId|categoryCode|marketCode|evidenceType`) 前 17 位（`productId` 空表示品类共享证据） |
| `ruleId` / `ruleCode` | 规则版本引用与编码快照 |
| `productId` | 可空；指定时须为存在的 Product，空表示品类共享 |
| `categoryCode` / `marketCode` | 必须与规则一致（未传时取规则值） |
| `evidenceType` | 必须命中规则 `requiredEvidence` 中的 `code` |
| `evidenceRef` | 证据引用（证书号/文件编号/链接，不含明文敏感信息），≤255 |
| `statusId` | `PROVIDED`（默认）/ `ACCEPTED` 视为已提供；`REJECTED` 不满足清单 |
| `submittedBy` / `submittedAt` / `note` / `createdDate` / `lastUpdated` | 提交留痕 |

### 2.3 `CarpaiComplianceGateCheck`（门禁检查记录）

| 字段 | 说明 |
|---|---|
| `checkId` (PK) | 检查主键 |
| `checkKey` (唯一) | 幂等键 `CG` + sha256(`channelId|listingId|productId|categoryCode|marketCode|requestId`) 前 17 位；无 `requestId` 时使用随机 nonce 生成 |
| `channelId` / `listingId` / `productId` / `channelCode` | 来源上下文（Listing 预检传入） |
| `categoryCode` / `marketCode` | 解析后的品类与市场 |
| `result` | `PASS` / `WARN` / `BLOCK` |
| `summary` / `details` | 摘要与 JSON 详情（lookupStatus/counts/gaps/warnings/costSummary/rules/disclaimer） |
| `checkedBy` / `checkedAt` / `createdDate` | 检查留痕 |

## 3. 匹配与门禁口径

### 3.1 `GET /rest/carpai/compliance/lookup`（`compliance_lookup`）

入参：`categoryCode?`（可由 `productId` 解析 OFBiz 品类）、`marketCode`（必填）、`productId?`、`asOf?`（默认当前时间）。

- 规则状态推导（按 `asOf`）：
  - `statusId=EXPIRED` 或 `effectiveTo <= asOf` → `EXPIRED`；
  - `effectiveFrom > asOf` → `SCHEDULED`（尚未生效，不参与当前判定）；
  - `VERIFIED` 且生效：同 `ruleCode` 多个生效 VERIFIED 版本时，按 `effectiveFrom` 最新（并列取 `reviewedAt` 最新）为 `VERIFIED_ACTIVE`，其余为 `SUPERSEDED`（`supersededBy` 指向当前版本）；
  - 其余按原状态 `PENDING_REVIEW` / `DRAFT`。
- 证据清单：逐条 `requiredEvidence` 匹配 `evidenceType` 且 `statusId ∈ {PROVIDED, ACCEPTED}` 的证据；有 `productId` 查询时匹配该商品证据或品类共享证据（`productId` 为空），无 `productId` 查询时仅匹配品类共享证据。
- 缺口 `gaps`：仅 `VERIFIED_ACTIVE` 且 `mandatoryFlag=Y` 的规则存在必需证据缺失时生成；非必需项缺失仅体现在 `evidenceChecklist`。
- 成本摘要 `costSummary`：`verified` 汇总 `VERIFIED_ACTIVE` 规则的 `estimatedCost`（按币种），`reference` 汇总 `PENDING_REVIEW`/`DRAFT` 规则的估算（仅参考），`verifiedRulesMissingCost` 列出缺成本的已复核规则。
- 总体状态 `status`：无规则 → `NO_RULES`；有缺口 → `GAPS`；有待复核/草稿 → `PENDING_REVIEW`；有已复核生效规则 → `COMPLIANT`；仅有过期规则 → `EXPIRED`；仅未来生效规则 → `PENDING_EFFECTIVE`。
- `warnings`：`NO_RULES` / `PENDING_REVIEW` / `EXPIRED` / `SCHEDULED` / `NOT_VERIFIED` / `COST_MISSING`，每条含 `code`、`message`；始终返回免责声明 `disclaimer`。未复核/过期/暂无规则不视为合规通过。

### 3.2 `POST /rest/carpai/compliance/gate/check`（门禁）

- 入参：`channelId?`、`listingId?`、`productId?`、`categoryCode?`、`marketCode`（必填）、`channelCode?`、`requestId?`；`categoryCode` 缺失时由 `productId` 解析，均缺失 → `42253`。
- 判定：`gaps` 非空 → `BLOCK`；否则 `verifiedActive>0` 且 `pendingReview=draft=expired=scheduled=0` → `PASS`；其余（`NO_RULES`/`PENDING_REVIEW`/`EXPIRED`/`PENDING_EFFECTIVE`/仅未来生效）→ `WARN`（提示性警告，不视为合规通过，不直接阻断）。
- 审计：`CarpaiSellerDataAudit` 写 `domain=COMPLIANCE`、`eventType=GATE_CHECKED`（规则创建/提交/复核/驳回/过期/证据登记同域留痕）。
- 幂等：相同 `requestId` 与相同上下文返回既有检查记录（`replayed=true`）；同 `checkKey` 不同上下文 → `40910`。

### 3.3 Task 8：渠道 Listing 预检接入（Medusa）

- `lib/channel-hub/compliance-gate.ts` 的 `resolveComplianceContext` 解析上下文：`categoryCode` 取 `body.categoryCode` → `channelConfig.complianceCategoryCode` → `attributeOverrides.sellerCategoryCode` → `attributeOverrides.categoryCode`；`marketCode` 取 `body.marketCode` → `channelConfig.complianceMarketCode` → `channelConfig.marketCode` → `attributeOverrides.marketCode`；`requestId` 取 `body.requestId` 或 `validate-<listingId>-v<listingVersion>`（截断 60）。
- `evaluateListingCompliance` 调用 `POST /rest/carpai/compliance/gate/check`，将 `PASS`/`WARN`/`BLOCK` 与 `warnings`/`gaps`/`gateCheckId`/`lookupStatus` 返回给 `POST /admin/channels/{id}/listings/{listingId}/validate`：
  - `BLOCK`（仅已复核 VERIFIED 必需证据缺失）→ 预检失败 `422/42242`，`errors` 含 `field=compliance`；
  - `WARN`（未复核/过期/暂无规则/待生效）→ 预检通过但响应附带 `compliance` 提示，不视为合规通过；
  - 缺少市场上下文 → `WARN` `COMPLIANCE_CONTEXT_MISSING`；OFBiz `42253/40003` → `WARN` `COMPLIANCE_CONTEXT_INVALID`；其他异常/不可达 → `WARN` `COMPLIANCE_UNAVAILABLE`（故障隔离，不破坏既有预检）。
- `PASS`/`WARN`/`BLOCK` 均写入 `CarpaiComplianceGateCheck` 与审计 `GATE_CHECKED`，不修改 Listing 业务数据（仅 `BLOCK` 时 validate 路由按既有失败语义更新 Listing 预检状态）。

### 3.4 Task 8：合规成本接入利润瀑布（OFBiz）

- 订单行计算 `carpaiComputeMarginWaterfall` 中，若未命中显式 `COMPLIANCE` 费率（`CarpaiCostRate` 仍可覆盖），则按订单行 `marketCode` + 商品 `SELLER_CATEGORY_CODE`（或 `primaryProductCategoryId`）调用 `SellerComplianceResolver.lookup` 回退读取规则成本（`estimatedCost` 为单件成本，按数量相乘，HALF_UP 2 位）：
  - 存在 `VERIFIED_ACTIVE` 规则且均有估算成本、汇率齐全 → `COMPLIANCE` 项 `RESOLVED`，`calcMethod=FIXED_PER_UNIT`、`sourceType=COMPLIANCE_RULE`、`sourceRef=<ruleCode@version,...>`（≤255），计入 `totalCost` 与毛利；
  - `VERIFIED_ACTIVE` 规则存在缺估算成本 → `MISSING`、`missingReason=COST_MISSING`，进入 `missingComponents` 与缺口，不猜测金额；
  - `VERIFIED_ACTIVE` 成本币种缺汇率 → `MISSING`、`missingReason=FX_RATE_MISSING`；
  - 仅有 `PENDING_REVIEW`/`DRAFT` 候选估算 → `REFERENCE`、`missingReason=UNVERIFIED`，金额仅参考展示，**不计入 `totalCost`/毛利，也不产生缺口**；
  - 无适用规则或缺少品类/市场上下文 → 不生成 `COMPLIANCE` 项（保持可选语义，不猜测）。

## 4. REST 资源（`plugins/carpai-erp-bridge/api/carpai.rest.xml`）

| 方法与路径 | 服务 | 说明 |
|---|---|---|
| `GET /compliance/rules` | `carpaiListComplianceRules` | 规则列表（categoryCode/marketCode/ruleTypeId/statusId/ruleCode/limit） |
| `POST /compliance/rules` | `carpaiCreateComplianceRule` | 录入候选规则（DRAFT，ruleKey 幂等） |
| `GET /compliance/rules/{ruleId}` | `carpaiGetComplianceRule` | 规则详情 + 同编码全部版本 |
| `POST /compliance/rules/{ruleId}/submit-review` | `carpaiSubmitComplianceRule` | DRAFT → PENDING_REVIEW |
| `POST /compliance/rules/{ruleId}/review` | `carpaiReviewComplianceRule` | `decision=VERIFY|REJECT`、`reviewer`（商家财务）、`note?` |
| `POST /compliance/rules/{ruleId}/expire` | `carpaiExpireComplianceRule` | 标记 EXPIRED（保留版本） |
| `GET /compliance/evidence` | `carpaiListComplianceEvidence` | 证据查询 |
| `POST /compliance/evidence` | `carpaiCreateComplianceEvidence` | 证据登记（evidenceKey 幂等） |
| `GET /compliance/lookup` | `carpaiLookupCompliance` | 品类×市场合规清单（`compliance_lookup` 只读契约） |
| `POST /compliance/gate/check` | `carpaiCheckComplianceGate` | 门禁检查（Listing 预检接入） |
| `GET /compliance/gate/checks` | `carpaiListComplianceGateChecks` | 门禁检查记录查询 |

统一信封 `{code,message,httpResponseStatus,data}`；错误码见 §2.7：`40428`（规则不存在）、`40912`（状态迁移/版本冲突）、`42253`（参数非法）、`40910`（幂等键冲突）、`40003`/`50001`。

## 5. 只读分析视图（`plugins/carpai-erp/sql/analytics/60-seller-compliance.sql`）

- `analytics.v_seller_compliance_rule`、`analytics.v_seller_compliance_evidence`、`analytics.v_seller_compliance_gate_check`；仅 `GRANT SELECT ... TO carpai_ro`，基表 `public.carpai_compliance_*` 不授权。

## 6. 种子候选规则（`plugins/carpai-erp/data/CarpaiComplianceSeedData.xml`）

- 首批 22 条公开资料候选规则，覆盖四类品类、六个市场、六类规则类型；全部为 `DRAFT`/`PENDING_REVIEW`（无 `VERIFIED`），来源 URL/摘录/检索日期（2026-12-27）真实可核；估算成本均未填写，待商家财务复核时维护。

## 7. 验收映射（Task 7）

- TR-7.1：JUnit 表驱动覆盖规则状态机、来源必填、复核 VERIFIED、过期/未来生效分支、版本 SUPERSEDED、品类×市场×asOf 匹配。
- TR-7.2：JUnit 与冒烟覆盖证据缺口/成本汇总/未复核提示/只读视图边界；`analytics` 视图仅 `carpai_ro` 可查。
- TR-7.3：OFBiz 契约一致性校验、Groovy 编译/CodeNarc、Medusa 单测/tsc/eslint、冒烟脚本通过。

## 8. 验收映射（Task 8）

- TR-8.1：JUnit `gateBlockWarnPassIdempotencyAuditAndListingContext` 与冒烟脚本覆盖齐全/缺项/未复核/过期/幂等/审计；Medusa 单测 `seller-compliance-proxy.unit.spec.ts` 覆盖上下文解析、`PASS`/`WARN`/`BLOCK` 与不可用降级。
- TR-8.2：JUnit `complianceCostFallsBackToRulesAndDegradesSafely` 覆盖 VERIFIED 成本入账（12.50×2=25.00，totalCost 131.00/毛利 49.00/毛利率 0.272222）、未复核仅 REFERENCE（不计入 totalCost）、`COST_MISSING`、`FX_RATE_MISSING`。
- TR-8.3：渠道 Listing validate 接入合规门禁；既有 channel-hub 单测（含 `channel-hub.unit.spec.ts`、`channel-hub-publish.unit.spec.ts`）全量回归通过。
- 运行命令：`node plugins/carpai-erp-bridge/smoke/compliance-smoke.cjs`（需 `SMOKE_ALLOW_WRITES=1`、`OFBIZ_DATABASE_URL`、`NODE_PATH=medusa/node_modules`）。
