# T6 数据脱敏与审计日志方案

> 适用范围：`carpai-desk` → `mcp-servers/ofbiz` 安全网关 → PostgreSQL `analytics` 只读视图/宽表。
> 关联交付：P0 安全网关（`gateway.py` 替换自由 SQL）、T5 数据权限隔离（`40-isolation.sql` + 作用域过滤）、P1 物化宽表（`30-marts.sql`）。
> 状态：S1 / S2 / S4 已实现（掩码引擎、JSONL + 数据库审计、审计表与角色）；S3 客户/联系人 masked 视图 SQL 已落库并事务内验证（`47-masked-views.sql`），待部署上线与网关登记。

## 1. 目标与边界

1. **最小暴露**：分析链路只接触聚合与必要业务字段，原始个人信息与联系人信息不进入 AI 上下文。
2. **可追溯**：任何一次取数都能回答「谁、何时、通过哪个工具、查了哪张表/哪些列/什么过滤、返回多少行」。
3. **可验证**：脱敏规则与审计字段有单测口径，越权与异常访问可告警。
4. **不改变权威源**：脱敏只发生在分析层（视图/网关/展示），OFBiz 主库原始数据与 Medusa 交易数据保持不动。

## 2. 数据分级与字段映射

| 级别 | 定义 | 典型字段 | 默认策略 |
|---|---|---|---|
| L1 公开聚合 | 已聚合、无法反推个体 | `mv_*` 的产量/合格率/覆盖率、`mv_health_score.score` | 原样 |
| L2 内部业务 | 内部经营明细 | 单据号、产品/仓库 ID、数量、日期、状态 | 原样或按需截断 |
| L3 财务敏感 | 成本、价格、金额、客户/供应商 ID | `unit_cost`、`last_price`、`grand_total`、`line_amount`、`revenue`、`inventory_value`、`party_id` | 需 `OFBIZ_SCOPE_FINANCE=1`；输出按策略取整/掩码 |
| L4 个人信息 | 联系人、电话、地址、邮箱 | `PostalAddress.*`、`TelecomNumber.contact_number`、`EmailAddress.info_string` | 默认不进入 `analytics`；如确需，出网关前强制掩码 |

字段级映射（与 `gateway.REGISTRY[*].sensitive` 对齐）：

| 关系 | L3 字段 |
|---|---|
| `v_supply_inventory` | `unit_cost` |
| `v_supply_purchase` | `grand_total`, `unit_price` |
| `v_supply_supplier` | `last_price`, `party_id` |
| `mv_supply_snapshot` | `inventory_value`, `avg_unit_cost`, `min_supplier_price` |
| `v_sales_order` | `grand_total`, `unit_price`, `line_amount` |
| `v_sales_receivable` | `party_id` |
| `mv_sales_daily` | `revenue`, `avg_unit_price` |

> L4 目前不进入 analytics：`20-views.sql` 未暴露地址/电话/邮箱。后续如新增客户 360 视图，必须先在本表登记策略再授权。

## 3. 脱敏策略

### 3.1 三种执行位置

1. **视图层（静态）**：对必须暴露的 L4 字段建立 `v_*_masked` 视图，例如
   `regexp_replace(phone, '(\d{3})\d{4}(\d{4})', '\1****\2')`。
2. **网关层（动态）**：`ofbiz_query` 输出前按列的 `mask` 策略处理，策略随作用域变化（财务角色看原值，业务角色看区间）。
3. **展示层（呈现）**：报告/图表只显示区间与等级（如「毛利 25%–30%」），不显示可反推的单值。

第一优先在视图层做不可逆脱敏；网关层作为兜底，防止新增视图漏配。

### 3.2 策略字典

| 策略 | 规则 | 示例 |
|---|---|---|
| `none` | 原样返回 | 聚合指标 |
| `bucket` | 数值分桶/取整 | 金额按千元：`round(v/1000)*1000`；成本按 0.1 元 |
| `range` | 返回区间标签 | `margin` → `20%-30%` |
| `mask_middle` | 保留首尾，中间掩码 | `13800000000` → `138****0000` |
| `name_mask` | 名称保留首字 | `示例采购部` → `示***` |
| `hash` | 加盐哈希，保持一致可关联 | `party_id` → `bp_9f2c…`（salt 存密钥管理） |
| `suppress` | 小样本抑制 | `count < 5` 时返回 `null` |

### 3.3 聚合门槛（防反推）

- 任何含 `party_id` / 客户维度的分组，`count < 5` 的组输出 `null` 并计入 `suppressed_groups`。
- 行级导出上限由网关常量 `MAX_ROWS=200` 强制（不透传调用方），超过时返回截断标记而不是隐式聚合。
- 同一过滤条件在 60 秒内重复请求 > 20 次触发审计告警（防止逐次试探反推）。

### 3.4 与 GATEWAY 的接口约定

`gateway.build_query` 的 `meta` 增加 `masking`，`ofbiz_query` 响应额外返回 `masking` 与 `suppressed_groups`：

```json
{
  "relation": "mv_sales_daily",
  "domain": "sales",
  "scope": {"domains": ["sales"], "facilities": null, "stores": ["9000"], "allow_sensitive": false},
  "masking": {"revenue": "bucket", "party_id": "hash"},
  "suppressed_groups": 0
}
```

实现顺序：先输出 `masking` 声明（可见策略），再在 `server.ofbiz_query` 的 `jsonable` 之后应用策略，保证 SQL 仍由数据库完成过滤与聚合。

## 4. 审计日志

### 4.1 事件模型

每次 `ofbiz_query` / `ofbiz_metric` / `ofbiz_health` 调用产生一条事件（不含原始参数值）：

| 字段 | 说明 |
|---|---|
| `event_id` | UUID |
| `ts` | UTC 时间戳 |
| `trace_id` | 与 MCP 调用链一致，便于串联 |
| `actor` | `login_id` / 会话 / 租户（来自 MCP 认证上下文） |
| `tool` | `ofbiz_query` / `ofbiz_metric` / `ofbiz_health` |
| `relation` / `metric_key` | 目标对象 |
| `columns` | 请求列（去重排序） |
| `filter_keys` | 仅过滤字段名与算子，**不含值** |
| `filter_hash` | 规范化的「列+算子+值」SHA-256，用于发现重复试探 |
| `scope` | 生效的 domains/facilities/stores/finance |
| `row_count` | 返回行数 |
| `truncated` | 是否触发行数上限 |
| `latency_ms` | 数据库耗时 |
| `status` / `error_code` | `ok` / `denied` / `error` + 原因码（如 `scope_domain`、`scope_facility`、`sensitive_column`） |
| `sql_fingerprint` | 编译后 SQL 的模板哈希（参数占位），不含值 |

### 4.2 存储与保留

1. **主通道**：本地 JSONL，按天滚动 `runtime/audit/ofbiz-query-YYYY-MM-DD.jsonl`，append-only 文件权限。
2. **汇聚通道（可选）**：`analytics.audit_query_log` 表，仅 `carpai_audit_writer` 可写、`carpai_health_ro` 不可读；由采集器批量导入。
3. **保留**：热 90 天、冷归档 180 天；删除走归档任务，不允许人工 `DELETE`。
4. **完整性**：每行 `prev_hash` 串联前一行哈希，每日末条 `daily_anchor` 存档；校验脚本可发现篡改或缺口。

### 4.3 告警规则

| 规则 | 条件 | 级别 |
|---|---|---|
| 越权尝试 | 30 分钟内 `status=denied` ≥ 5 | 高 |
| 敏感列探测 | 被拒的 L3 列请求 ≥ 3 次 | 高 |
| 异常结果集 | `row_count` 达上限且同一 `filter_hash` 重复 ≥ 10 | 中 |
| 非工作时段取数 | 22:00–06:00 的 L3 查询 | 中 |
| 审计缺口 | 当日事件数 < 前 7 日均值 30% | 高 |

### 4.4 审计自身的权限

- 审计写入由网关进程完成，业务查询角色无写权限；
- 读取审计仅限安全管理员角色，且读取动作本身再记一条 `audit_read` 事件；
- 日志中禁止出现原始手机号、地址、邮箱与完整金额。

## 5. 落地步骤与验收

| 阶段 | 内容 | 验收 |
|---|---|---|
| S1（本迭代可做） | 网关 `meta.masking` 声明 + JSONL 审计事件（query/metric/health） | 任一查询产生 1 条事件；越权请求 `status=denied` 且含 `error_code` |
| S2 | L3 输出策略（bucket/range）+ 小样本抑制 | 单测覆盖 6 种策略；`party_id` 分组 `count<5` 被抑制 |
| S3 | `v_*_masked` 客户/联系人视图 | 手机号/地址在视图中不可逆；无原始 L4 字段授权 |
| S4 | 审计汇聚表 + 告警接线 | 五条告警规则各有一条演练记录；哈希链校验通过 |

### 实施状态

| 能力 | 落点 | 状态 |
|---|---|---|
| 六种脱敏策略 + 小样本抑制 | `mcp-servers/ofbiz/src/masking.py` | 已完成 |
| 网关 `meta.masking` 声明、`OFBIZ_L3_POLICY=deny|mask` | `src/gateway.py` / `src/server.py` | 已完成 |
| JSONL 审计（哈希链、无原值） | `src/audit.py` | 已完成 |
| 数据库审计表 + 只写角色 | `plugins/carpai-erp/sql/analytics/45-audit.sql` | 已完成 |
| 查询/指标/健康度三类事件接入 | `server.ofbiz_query / ofbiz_metric / ofbiz_health` | 已完成 |
| L4 masked 视图（客户 360） | `plugins/carpai-erp/sql/analytics/47-masked-views.sql`（`analytics.v_party_contact_masked`） | 本机 `ofbiz` 库已部署并验证（29 行 / 11 手机 / 24 邮箱 / 0 原值泄漏；`carpai_ro` 可读视图、直读基础表 `permission denied`）；生产上线与网关登记待办（补丁见 `docs/security/s3-gateway-registry-patch.md`） |

运行开关：`OFBIZ_AUDIT_ENABLED`（默认 1）、`OFBIZ_AUDIT_DIR`（默认 `$OFBIZ_HOME/runtime/audit`）、`OFBIZ_AUDIT_DB_URL`（可选，需 `carpai_audit_writer`）、`OFBIZ_AUDIT_ACTOR`、`OFBIZ_L3_POLICY`（`deny` 默认 / `mask`）、`OFBIZ_MASK_SALT`。
默认 `deny` 保持 T5 的列隔离；切到 `mask` 后 L3 列按本方案分桶/哈希输出，财务作用域仍取原值。

### 验收清单

- [ ] `pytest` 覆盖：策略函数、抑制逻辑、审计字段完整性、拒绝原因码；
- [ ] 同一 `filter_hash` 重复投递不会把原始值写入日志；
- [ ] 关闭 `OFBIZ_SCOPE_FINANCE` 时，全部 L3 列与 L3 过滤条件被拒；
- [ ] 审计文件权限仅服务账号可写，普通角色不可读；
- [ ] 与 T5 的域角色联动：`carpai_sales_ro` 查询生产视图返回 `permission denied` 且被记录为 `denied`。

## 6. 与现有实现的衔接点

- 网关注册表：`mcp-servers/ofbiz/src/gateway.py` 的 `REGISTRY`（`sensitive` 集合即 L3 清单）；
- 作用域解析：`server._data_scope()`（`OFBIZ_SCOPE_*` 环境变量）；
- 查询出口：`server.ofbiz_query`（在此写入审计事件并应用输出脱敏）；
- 指标出口：`server.ofbiz_metric` / `server.ofbiz_health`（聚合结果，仅记录事件，不做字段脱敏）；
- 数据库隔离：`plugins/carpai-erp/sql/analytics/40-isolation.sql`（域角色）；
- 脱敏引擎：`mcp-servers/ofbiz/src/masking.py`（策略字典、`MASK_RULES`、小样本抑制）；
- 审计：`mcp-servers/ofbiz/src/audit.py`（JSONL 哈希链、可选数据库落地）；
- 审计表与角色：`plugins/carpai-erp/sql/analytics/45-audit.sql`；
- 单测：`tests/test_masking_audit.py`。
