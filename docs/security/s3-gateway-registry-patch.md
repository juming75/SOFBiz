# S3 安全网关 REGISTRY 登记补丁与验收说明

> 关联：`docs/security/t8-masking-audit-operations.md` §3、`plugins/carpai-erp/sql/analytics/47-masked-views.sql`
> 状态：待 `mcp-servers/ofbiz` 维护方合入（该目录不在本仓；本仓已在本机 `ofbiz` 库完成视图部署与权限验证）

## 1. 补丁目标

在安全网关 `mcp-servers/ofbiz/src/gateway.py` 的 `REGISTRY` 中登记已脱敏的客户/联系人视图，使
`ofbiz_query` / `ofbiz_metric` 只能以白名单列访问 `analytics.v_party_contact_masked`，且不会因其
已脱敏字段而误触发 L3/L4 拒绝；同时不得放开任何 `public.*` 原表。

## 2. REGISTRY 登记片段

按当前网关 `gateway.REGISTRY` 的实际结构（字典或 dataclass）加入以下等价条目：

```python
# 已脱敏的客户/联系人视图（S3）：sensitive 为空，因为原始手机号/邮箱已在视图层不可逆脱敏。
# 注意：请与现有条目保持同一键名风格（如 v_sales_order / mv_sales_daily）与字段名。
"v_party_contact_masked": {
    "schema": "analytics",
    "relation": "v_party_contact_masked",
    "domain": "sales",
    "sensitive": frozenset(),
    "columns": (
        "party_id",
        "phone_masked",
        "email_masked",
        "city",
        "state_province_geo_id",
        "country_geo_id",
    ),
    "masking": {},
},
```

实现要点：

- `domain` 固定 `sales`；`sensitive` 必须为空集合，禁止把 `contact_number` / `info_string` 等原值字段列入允许列。
- 仅允许选择上述 6 个视图列；请求 `contact_number`、`info_string`、`address1/2` 或 `public.*` 表时按
  `gateway_denied` / `identity_denied` 拒绝并写审计事件。
- 该视图无门店/设施列，无法在视图内落实 T7 `carpai.facilities`/`carpai.stores` GUC；网关应按现有
  `OFBIZ_L3_POLICY`/域作用域规则限制为具备客户 360 权限的角色，或在后续版本通过关联订单/门店补充过滤条件。
- 不修改 `public` 基础表权限，不新增其他 `GRANT`。

## 3. 验收步骤

1. **数据库部署核对（目标库）**
   - 依序执行 `plugins/carpai-erp/sql/analytics/10-role.sql`（首次）与 `47-masked-views.sql`；
   - `SELECT count(*) FROM analytics.v_party_contact_masked;` 可查询；
   - `has_table_privilege('carpai_ro','analytics.v_party_contact_masked','SELECT')` 为 true；
   - `has_table_privilege('carpai_ro','public.telecom_number','SELECT')` 为 false。
2. **只读角色直连核对**
   - 以 `carpai_ro` 连接查询视图，返回列仅为
     `party_id, phone_masked, email_masked, city, state_province_geo_id, country_geo_id`；
   - `SELECT contact_number FROM public.telecom_number LIMIT 1` 返回 `permission denied`；
   - 抽样断言 `phone_masked` 形如 `138****0000`、`email_masked` 形如 `ab***@domain`，无 11 位原手机号/完整邮箱。
3. **网关接口核对**
   - 合入补丁并重启网关后，调用 `ofbiz_query`：
     - `relation=v_party_contact_masked`，`columns=[party_id, phone_masked, email_masked]` → 成功，返回脱敏值；
     - `columns=[phone_masked]`，过滤 `party_id='...'` → 成功；
     - `columns=[contact_number]` 或 `relation=telecom_number` → 被拒绝并记录 `gateway_denied`/`identity_denied`；
     - 无 `sales` 域作用域调用 → 被拒绝。
4. **审计留痕核对**
   - 每次调用生成一条 JSONL 审计事件（字段含 `actor/tool/relation/columns/row_count/status/error_code`）；
   - 事件文本中不出现完整手机号/邮箱原值；审计文件权限仅服务账号可写。

## 4. 本机已验证记录（2026-12-26）

- 已在本机 PostgreSQL `ofbiz` 库创建 `analytics` schema、`carpai_ro` 角色并部署 `47-masked-views.sql`。
- 验证结果：视图 29 行（手机 11 行、邮箱 24 行）；`carpai_ro` 可读视图；直读 `public.telecom_number`
  返回 `permission denied`；原值泄漏 0 行。
- 该部署仅用于本机开发验证；生产/共享环境需替换 `carpai_ro` 口令，由运维按本节步骤执行并留档。
