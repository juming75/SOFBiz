# 卖家数据决策层契约（P2 卖家健康度、激活清单与诊断报告）

> 对应规格：[.trae/specs/seller-data-decisions/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md) FR-D7/FR-D8/FR-D9、AC-D7/AC-D8，任务 [tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/tasks.md) Task 9。
> 前序契约见 [seller-data.md](./seller-data.md)、[seller-profit-stocking.md](./seller-profit-stocking.md)、[seller-compliance.md](./seller-compliance.md)。
> 错误码复用既有 `40003`（参数非法）/`50001`（未捕获异常），不新增错误码；缺失/降级/不可用不返回 4xx，按本契约输出 `unavailable/degraded/blocked` 与 `missing_data`。

## 1. 边界与治理约束

- **只读诊断（A9）**：健康度与诊断报告完全只读，不回写 Medusa/OFBiz 业务数据，不自动改价、不自动下采购单、不自动申报；行动清单仅为建议，需人工执行与确认。
- **不伪造数据（A5/A6/A8）**：缺失数据、OFBiz/Medusa 模块不可用时如实标注 `unavailable`/`degraded`/`blocked`，不填 0 冒充，不给出无来源分数；`blocked` 项不参与加权。
- **合规口径（A5）**：合规维度仅对商家财务复核后的 `VERIFIED` 生效规则计分；待复核/草稿/过期/未来生效规则不视为合规通过，且触发对应风险信号。
- **数据保护（A4）**：报告与导出仅含聚合指标、业务单据 ID（订单/规则/建议/商品/仓库 ID）与下钻路径，不含姓名/邮箱/手机号/密钥等敏感明文；RFQ/内容等输入在加载时只取非 PII 字段。
- **数据来源**：指标事实复用 P0 `growth` 模块与 OFBiz 利润聚合；合规/备货复用 OFBiz 只读 REST（`/compliance/rules`、`/stocking/advice`、`/stocking/rules`）；内容复用 `growth_content`；站点清单复用 Medusa `product`/`fulfillment`/`payment` 模块只读计数。
- **窗口**：默认 7 天（周度诊断），支持 `1–90` 天；`as_of` 可指定统计时点用于重放。

## 2. 七维健康度定义（`HEALTH_DIMENSIONS`，版本 `2026-12-27.1`）

| 维度 key | 名称 | 权重 | 窗口 | 评分公式 | 缺失/降级处理 |
|---|---|---|---|---|---|
| `traffic` | 流量 | 0.20 | metrics_window（`days`） | 基于 `traffic_source_quality` 按阈值/目标线性评分（0–100，达标线 60） | 无触达/事件/外部流量观测→`unavailable`；仅有事件或外部观测缺归因触达→`degraded`（不给分） |
| `conversion` | 转化 | 0.20 | metrics_window | `product_view_to_cart_rate` 与 `inquiry_order_conversion_rate` 可计算项评分的算术平均 | 无事件/询盘/订单→`unavailable`；仅有询盘或订单但转化率不可算→`degraded`（不给分） |
| `fulfillment` | 履约 | 0.15 | metrics_window | 以 `return_rate`（越低越好，反向评分）代理；发货时效数据源未接入时不伪造 | 无成交订单→`unavailable`；退货率不可算→`degraded` |
| `inventory` | 库存 | 0.10 | stocking_latest_snapshot | `100 × (STOCK×1 + TRIAL×0.6) / (STOCK + TRIAL + DO_NOT_STOCK)`；`INSUFFICIENT_DATA` 不计入并降级 | OFBiz 不可用→`blocked`；无建议快照→`unavailable`；全部数据不足→`degraded`（不给分） |
| `margin` | 毛利 | 0.20 | metrics_window | 基于 `real_gross_margin` 按阈值/目标线性评分；为负记 0 并触发风险 | 无落地成本快照→`unavailable`；OFBiz 失败→`blocked`（不伪造 0） |
| `compliance` | 合规 | 0.10 | as_of_snapshot | `100 × VERIFIED_ACTIVE / (VERIFIED_ACTIVE + 待复核 + 草稿 + 过期 + 未来生效)`；被取代旧版本不计入分母 | OFBiz 不可用→`blocked`；无规则→`unavailable`；全部未复核/过期→`degraded`（不给分，不视为合规通过） |
| `content` | 内容更新 | 0.05 | content_freshness_30d | `0.6×新鲜度 + 0.4×SEO完整率`；新鲜度：≤14天=100、≤30天=70、≤60天=40、>60天=10；SEO 完整率=已发布内容中标题+描述齐全占比 | 无任何内容→`unavailable`；仅草稿无已发布→`degraded`（不给分） |

权重合计 1.0。线性评分（`scoreByThreshold`）：`min` 方向（越高越好）达到 `target`=100、等于 `threshold`=60、低于阈值按 `60×value/threshold` 递减；`max` 方向（越低越好）对称处理；结果 clamp 到 `[0,100]`。生效阈值取 P0 指标语义层的 `platform_default`/`seller_override`。

### 2.1 综合得分（`overall`）

| 字段 | 说明 |
|---|---|
| `score` | 已评分维度按权重归一化：`Σ(score×weight) / Σ(weight)`，保留 2 位；无任何可评分维度时为 `null` |
| `status` | `ok`（全部维度 `ok` 且有分）/ `degraded`（部分维度缺失/降级/blocked 但有分）/ `blocked`（无可评分维度） |
| `coverage` | 已评分维度权重占比（`0–1`，4 位小数） |
| `weights` | 七维权重映射 |
| `blocked_dimensions` | 状态为 `blocked` 的维度 key 列表 |
| `missing_dimensions` | `score === null` 的维度 key 列表 |
| `explanation` | 可解释说明（已评分维度数、覆盖率、归一化口径或 blocked 原因） |

## 3. 风险信号（`risk_signals`）

每条结构：`code`、`severity`（`high/medium/low`）、`title`、`detail`、`dimension`、`evidence`、`suggested_action`、`drilldown`。按 `severity`（high→medium→low）再按 `code` 排序，确定性输出。

| code | 级别 | 触发条件 | 维度 |
|---|---|---|---|
| `TRAFFIC_NO_VISITS` | high | `days ≥ 3` 且窗口内触达、事件、外部流量观测均为 0（连续无流量） | traffic |
| `ATTRIBUTION_MISSING` | low | 触达为 0 但存在事件或外部流量观测（缺归因触达） | traffic |
| `TRAFFIC_SOURCE_QUALITY_LOW` | medium | `traffic_source_quality` 可计算且低于阈值 | traffic |
| `CONVERSION_NO_ORDERS` | high/medium | `days ≥ 3` 且窗口内成交订单为 0；有询盘为 high，否则 medium（连续无转化） | conversion |
| `CONVERSION_BELOW_THRESHOLD` | medium | 商品页加购率或询盘转化率可计算且低于阈值 | conversion |
| `RETURN_RATE_HIGH` | medium | `return_rate` 高于阈值 | fulfillment |
| `MARGIN_NEGATIVE` | high | 任一币种聚合 `grossProfit < 0` 或真实毛利率 `< 0`（毛利为负） | margin |
| `MARGIN_DATA_MISSING` | medium | `real_gross_margin` 为 `unavailable` 且无 OFBiz 错误（缺落地成本快照） | margin |
| `MARGIN_BELOW_THRESHOLD` | medium | 真实毛利率 ≥0 且低于阈值 | margin |
| `CAC_ROI_LOW` | medium | `cac_roi` 可计算且低于阈值（fixture 来源在详情中标注） | traffic |
| `COMPLIANCE_EXPIRED` | high | 存在已过期规则（`statusId=EXPIRED` 或 `effectiveTo ≤ as_of`）（合规过期） | compliance |
| `COMPLIANCE_PENDING_REVIEW` | medium | 存在 `PENDING_REVIEW`/`DRAFT` 规则（待商家财务复核） | compliance |
| `COMPLIANCE_NO_RULES` | medium | 合规源可用但无适用规则 | compliance |
| `STOCKING_NO_ADVICE` | medium | 备货源可用但无建议快照（规则未激活或未计算） | inventory |
| `INVENTORY_SLOW_MOVING` | medium | 存在 `DO_NOT_STOCK` 建议或 `signalsSnapshot.turnoverDays > 120`（库存呆滞/不建议备货） | inventory |
| `INVENTORY_INSUFFICIENT_DATA` | medium | 存在 `INSUFFICIENT_DATA` 备货建议（缺成本/交期/MOQ/历史样本等） | inventory |
| `CONTENT_STALE` | medium | 内容中心为空、仅有草稿无已发布、或最近发布距统计时点 > 30 天（内容长期未更新） | content |
| `ACTIVATION_INCOMPLETE` | medium/low | 上线激活清单存在未完成项；含合规资料/首次订单为 medium，否则 low | content |
| `DATA_SOURCE_BLOCKED` | medium | 任一数据源 `blocked`（OFBiz 合规/备货/利润、Medusa 商品/支付物流模块不可用） | system |

## 4. 上线激活清单（`activation_checklist`）

每条结构：`key`、`name`、`category`、`status`（`done/pending/blocked`）、`detail`、`evidence`、`drilldown`。

| key | 名称 | 完成条件 | 数据来源/blocked 条件 |
|---|---|---|---|
| `site_basics` | 建站资料 | 已发布内容 ≥1 | `growth_content` |
| `first_products` | 首批商品 | 已上架商品数 ≥1 | Medusa product 模块；模块不可用→`blocked` |
| `content_seo` | 内容/SEO 基础 | 已发布内容 ≥1 且其中标题+描述齐全 ≥1 | `growth_content` |
| `payment_logistics` | 支付/物流 | 配送选项 ≥1 且已启用支付提供商 ≥1 | Medusa fulfillment/payment 模块；模块不可用→`blocked` |
| `compliance_docs` | 合规资料 | 合规源可用、已复核生效规则 ≥1、无待复核/草稿/过期/未来生效规则 | OFBiz `/compliance/rules`；不可用→`blocked`；未复核仅 `pending`（待商家财务复核） |
| `first_inquiry` | 首次询盘 | 累计询盘 ≥1（不限于窗口） | `growth_rfq` 计数 |
| `first_order` | 首次订单 | 累计订单 ≥1（不限于窗口） | `growth_conversion` 计数 |

## 5. 行动清单（`action_plan`）

- 由 `risk_signals` 与未完成 `activation_checklist` 生成，结构：`id`、`priority`（`P0/P1/P2`）、`title`、`detail`、`source`（`risk/checklist`）、`related`、`drilldown`、`status`（`todo/blocked`）。
- 优先级映射：风险 `high→P0`、`medium→P1`、`low→P2`；blocked 激活项 `P1`；合规资料/首次订单 `P1`；其余激活项 `P2`；`DATA_SOURCE_BLOCKED` 行动项状态为 `blocked`。
- 排序：优先级 → 风险优先于清单项 → `id`；不自动执行任何写操作。

## 6. 周度诊断报告与导出

### 6.1 报告结构（`GET /admin/growth/health` 与 `GET /admin/growth/health/report?format=json`）

顶层字段：`report_version`、`report_hash`、`generated_at`、`health_version`、`metric_dict_version`、`window`（`days/from/to`）、`scope_id`、`overall`、`dimensions`、`risk_signals`、`activation_checklist`、`action_plan`、`blocked`、`missing_data`、`metrics`、`data_sources`、`disclaimer`。

- `dimensions[]`：`key`、`name`、`weight`、`status`、`score`、`window`、`window_days`、`formula`、`reason`、`evidence`、`drilldown`、`missing_data`。
- `blocked[]`：`source`、`code`、`reason`、`dimension?`、`checklist_key?`。
- `missing_data[]`：`scope`（`dimension/metric`）、`key`、`status`、`reason`（含所有非 `ok` 的指标与无分维度）。
- `metrics[]`：P0 十个决策指标完整结果（值、阈值来源、窗口、原因），用于追溯与下钻。

### 6.2 可重放（`report_hash`）

- `report_hash = sha256(stableStringify(snapshot))`（64 位十六进制），`stableStringify` 递归按 key 排序；哈希**不含** `generated_at`/`report_hash`。
- 同一 `as_of` 与同一输入重复生成得到相同 `window`、`overall`、`dimensions`、`risk_signals`、`activation_checklist`、`action_plan`、`blocked`、`missing_data`、`metrics` 与 `report_hash`；`generated_at` 可不同。
- `as_of` 支持 ISO 时间（如 `2026-12-27T12:00:00Z`）；非法返回 `400/40003`。

### 6.3 导出

- `GET /admin/growth/health/report?format=json|markdown&days=7&scope_id=default&as_of=...&download=1`
  - `format=json`（默认）：`application/json; charset=utf-8`，返回完整报告；
  - `format=markdown`：`text/markdown; charset=utf-8`，返回八节 Markdown（综合健康度、七维评分、风险信号、行动清单、激活清单、blocked 与缺失数据、指标快照、数据来源与免责声明）；
  - `download=1` 时附加 `Content-Disposition: attachment; filename="seller-health-<scope_id>-<YYYY-MM-DD>.<json|md>"`；
  - `format` 非 `json/markdown`、`scope_id` 非法、`as_of` 非法 → `400/40003`。
- 导出内容不含姓名/邮箱/手机号/密钥等敏感明文，仅聚合指标、业务 ID 与下钻路径。

### 6.4 下钻

`drilldown` 结构 `{ kind, label, api_path, metric_key? }`，均指向只读查询接口：

| 场景 | api_path |
|---|---|
| 指标下钻 | `/admin/growth/metrics/{key}/drilldown?days={days}&scope_id={scope}` |
| 合规规则 | `/admin/growth/compliance/rules?limit=200` |
| 备货建议 | `/admin/growth/stocking/advice?latestOnly=true&limit=200` |
| 利润缺口 | `/admin/growth/margin/gaps` |
| 内容管理 | `/admin/growth/content?limit=100` |
| 询价线索 | `/admin/growth/rfq?limit=20` |
| 商品/区域 | `/admin/products?limit=20`、`/admin/regions` |

## 7. API 契约（Medusa Admin，管理员会话鉴权，只读）

| 方法/路径 | 说明 | 参数 | 成功响应 | 错误码 |
|---|---|---|---|---|
| `GET /admin/growth/health` | 卖家健康度查询（`seller_health` 只读契约） | query: `days?`(1–90, 默认 7)、`scope_id?`(默认 `default`)、`as_of?`(ISO 时间) | 完整报告 JSON（含 `report_hash`） | 400/`40003`、500/`50001` |
| `GET /admin/growth/health/report` | 周度诊断报告导出（JSON/Markdown） | query: 同上 + `format?`(`json/markdown`)、`download?`(`1`) | JSON 或 Markdown 文本 | 400/`40003`、500/`50001` |

- 跨店/跨卖家隔离：`scope_id` 校验 `^[A-Za-z0-9_-]{1,64}$`；`scope_id → storeId` 映射沿用 `SELLER_SCOPE_STORE_MAP`（与 P0/P1a 一致）。
- 写接口：无（本阶段不提供任何写接口；健康度报告不落库、不回写业务数据）。
- 数据源不可用不返回 502，按 `blocked`/`unavailable` 降级并计入 `blocked`、`missing_data`、`risk_signals(DATA_SOURCE_BLOCKED)`。

## 8. carpai-desk 只读契约核对记录（`seller_health`，TR-9.3）

- **只读消费接口**：`GET /admin/growth/health`（实时健康度快照/报告）与 `GET /admin/growth/health/report?format=json`（可重放诊断报告，带 `as_of` 与 `report_hash`）；均为 GET、只读、无写副作用。Markdown 导出供人工/报告归档使用。
- **字段核对**：`seller_health` 顶层字段与 §6.1 一致；维度键 `traffic/conversion/fulfillment/inventory/margin/compliance/content` 与权重、风险信号编码（§3）、激活清单键（§4）、行动清单优先级（§5）均已在本契约冻结，并由 `seller-health.unit.spec.ts` 的契约对齐用例（读取本文件校验字段/编码）与 `verify-seller-health.ts` 脚本输出核对。
- **下钻衔接**：`drilldown.api_path` 指向既有只读接口（指标下钻、合规规则、备货建议、利润缺口、内容、询价、商品/区域）；carpai-desk 侧 MCP 适配可直接按 `api_path` 调用或映射到既有 `platform_metrics` / `margin_waterfall` / `stocking_advice` / `compliance_lookup` 工具。
- **权限与脱敏**：仅管理员会话可访问 `/admin/growth/health*`；报告输出不含 PII/密钥明文；carpai-desk 仓库不在本工作区，MCP 适配由其侧按本契约实现，本仓不修改 carpai-desk 仓库、不新增其写能力。
- **只读 SQL 视图**：健康度为查询时实时计算（依赖 Medusa growth 表与 OFBiz 只读 REST），不新增持久化表；carpai-desk 如需 SQL 消费，继续使用既有 `analytics.v_seller_*` 只读视图（仅 `carpai_ro` 授权）。
- **核对结论**：接口路径、字段、错误码、下钻与脱敏口径已冻结；待 carpai-desk 侧适配完成后按其侧联调结果补充签字记录（本仓仅交付只读契约与验证脚本输出）。

## 9. 验收映射（Task 9）

| 验收/测试要求 | 用例/证据 |
|---|---|
| TR-9.1 评分与风险信号表驱动单测（缺数/降级/边界） | `medusa/apps/backend/src/lib/__tests__/seller-health.unit.spec.ts`：七维权重、阈值线性评分边界、健康全量（7 维 100/覆盖 1）、空数据全 unavailable+overall blocked、短窗口不触发连续无流量、OFBiz/模块 blocked、合规待复核/过期/版本取代、库存呆滞/数据不足、负毛利、高退货率、内容过期/仅草稿 |
| TR-9.2 报告可重放、导出无敏感明文、下钻可定位 | 单测：同 `as_of` 两次生成 `report_hash` 与 Markdown 完全一致、不同窗口哈希不同；注入 RFQ/转化/内容 PII 与 token 后 JSON/Markdown 均不包含；所有维度/风险均含 `drilldown.api_path`（指标/规则/备货/内容）；`parseHealthAsOf` 边界 |
| TR-9.3 与 carpai-desk 接口核对记录与冒烟/脚本输出 | 本文件 §8 核对记录；单测契约对齐用例读取本文件校验 `seller_health` 顶层字段/风险码/清单键；`medusa/apps/backend/src/scripts/verify-seller-health.ts` 通过 `medusa exec` 以真实只读数据生成报告并校验重放哈希、无 PII、下钻路径与契约字段，输出摘要记录于 `tasks.md` |
