# T8 数据脱敏与审计日志运营化方案

> 范围：在 T6（脱敏引擎 + JSONL/DB 审计）与 T7（身份作用域）之上，补齐生产运行所需的
> 密钥管理、L4 masked 视图、审计汇聚与告警、归档与演练。
> 状态：方案 + 本机配置已落地（密钥注入、MCP 启动校验）；S3 masked 视图 SQL 已落库并事务内验证，待部署与网关登记；告警接线、归档与密钥轮换演练仍为待实施项。

## 1. 目标

1. 脱敏与审计从“代码可用”转为“可运营”：密钥可轮换、审计可汇聚、异常可告警、数据可归档。
2. L4（联系人/电话/地址/邮箱）即使进入分析链路也以不可逆形式呈现。
3. 任一取数事件在 90 天内可追溯到 actor、作用域、关系、列、过滤指纹与返回规模。

## 2. 密钥与配置

| 密钥 | 变量 | 用途 | 轮换周期 |
|---|---|---|---|
| 作用域令牌密钥 | `OFBIZ_SCOPE_SECRET` | T7 令牌 HMAC 验签 | 90 天 |
| 脱敏哈希盐 | `OFBIZ_MASK_SALT` | `party_id` 等哈希伪名 | 180 天（换盐会使旧伪名不可关联） |

本机配置位置：`~/.carpai/mcp_servers.json` 的 `ofbiz.env`（desk 按该文件 spawn MCP）。

```json
"env": {
  "OFBIZ_HOME": "D:/studying/Carpfamily/SOFBiz",
  "OFBIZ_REST_URL": "http://localhost:8089/rest",
  "OFBIZ_DB_URL": "postgresql://carpai_ro:...@127.0.0.1:5432/ofbiz",
  "OFBIZ_SCOPE_SECRET": "<32 字节随机>",
  "OFBIZ_MASK_SALT": "<独立随机盐>",
  "OFBIZ_SCOPE_REQUIRE_TOKEN": "0",
  "OFBIZ_L3_POLICY": "deny",
  "OFBIZ_AUDIT_ENABLED": "1",
  "OFBIZ_AUDIT_DIR": "D:/studying/Carpfamily/SOFBiz/runtime/audit",
  "OFBIZ_AUDIT_ACTOR": "carpai-desk"
}
```

轮换步骤：

1. 生成新密钥，双写 `OFBIZ_SCOPE_SECRET`（新）与 `OFBIZ_SCOPE_SECRET_PREV`（旧，需在 identity 中支持过渡校验）；
2. 重新签发令牌，观察 1 个周期后移除旧密钥；
3. 换 `OFBIZ_MASK_SALT` 前评估：下游若按伪名关联历史数据，需保留映射窗口。

## 3. L4 masked 视图（S3）

当前 `analytics` 未暴露 L4 字段。接入客户 360 时按下列模板，**只授权 masked 视图**：

已落库至 `plugins/carpai-erp/sql/analytics/47-masked-views.sql`（与 `analytics` schema 初始化脚本同序执行）：

```sql
CREATE OR REPLACE VIEW analytics.v_party_contact_masked AS
SELECT pcm.party_id,
       max(regexp_replace(tn.contact_number, '(\d{3})\d{4}(\d{4})', '\1****\2')) AS phone_masked,
       max(regexp_replace(cm.info_string, '^(.{2}).*(@.*)$', '\1***\2'))          AS email_masked,
       max(pa.city)                                                               AS city,
       max(pa.state_province_geo_id)                                              AS state_province_geo_id,
       max(pa.country_geo_id)                                                     AS country_geo_id
  FROM public.party_contact_mech pcm
  LEFT JOIN public.telecom_number tn ON tn.contact_mech_id = pcm.contact_mech_id
  LEFT JOIN public.contact_mech cm
         ON cm.contact_mech_id = pcm.contact_mech_id
        AND cm.contact_mech_type_id = 'EMAIL_ADDRESS'
  LEFT JOIN public.postal_address pa ON pa.contact_mech_id = pcm.contact_mech_id
 GROUP BY pcm.party_id;

GRANT SELECT ON analytics.v_party_contact_masked TO carpai_ro;
```

约束：

- 视图不暴露 `contact_number`、`info_string`、`address1/2` 原值（本仓 OFBiz 邮箱在 `contact_mech.info_string`，按 `party_id` 聚合输出掩码值）；
- 在 `gateway.REGISTRY` 注册该关系（`domain=sales`，`sensitive=∅`，因为已脱敏）；登记补丁与验收说明见 `docs/security/s3-gateway-registry-patch.md`；
- 同一视图同时受 T7 的 `carpai.facilities` / `carpai.stores` GUC 约束时，需按订单/门店关联补过滤条件。

## 4. 审计汇聚与告警

### 4.1 打开数据库通道

1. `45-audit.sql` 已建表与角色；为 MCP 增加 `OFBIZ_AUDIT_DB_URL`（`carpai_audit_writer`）。
2. 双通道：JSONL 为准（本地不可篡改文件），数据库用于查询与告警；任一路失败只告警不阻断业务。

### 4.2 告警 SQL（接入现有告警/巡检）

```sql
-- 越权尝试：30 分钟内 denied ≥ 5
SELECT actor, count(*) FROM audit.ofbiz_query_log
 WHERE status = 'denied' AND ts > now() - interval '30 minutes'
 GROUP BY actor HAVING count(*) >= 5;

-- 敏感列探测：gateway_denied 中同 actor 3 次以上
SELECT actor, error_code, count(*) FROM audit.ofbiz_query_log
 WHERE error_code IN ('gateway_denied', 'identity_denied')
   AND ts > now() - interval '1 hour'
 GROUP BY actor, error_code HAVING count(*) >= 3;

-- 异常结果集：同过滤指纹高频取数
SELECT filter_hash, count(*) FROM audit.ofbiz_query_log
 WHERE ts > now() - interval '1 hour' AND truncated
 GROUP BY filter_hash HAVING count(*) >= 10;
```

### 4.3 保留与归档

- 热保留 90 天；每月将 `audit.ofbiz_query_log` 分区数据导出为压缩 JSONL，冷存 180 天；
- JSONL 每日末条记录的 `hash` 作为当日锚点，写入只追加的 `runtime/audit/anchors.log`；
- 删除只允许归档任务执行，且每次删除写一条 `audit_retention` 事件。

## 5. 运行态检查

| 检查 | 方法 | 期望 |
|---|---|---|
| 密钥生效 | 用新密钥签发令牌并 `resolve_scope` | actor/设施正确 |
| 审计写入 | 调一次 `ofbiz_query` 后查看当日 JSONL | 新增 1 条，链校验通过 |
| 脱敏生效 | `OFBIZ_L3_POLICY=mask` 查 `revenue` | 分桶值 + `masking` 声明 |
| 库内二次过滤 | `psql` 设 `carpai.facilities` 后计数 | 计数收窄 |
| MCP 启动 | 以配置 env 启动 `server.py` 并完成工具调用 | `ofbiz_status.db.ok=true` |

## 6. 验收清单

- [x] 本机 `ofbiz.env` 注入 `OFBIZ_SCOPE_SECRET`、`OFBIZ_MASK_SALT`、审计目录与只读 DSN；
- [x] 令牌签发/校验、作用域求交、GUC 过滤实测通过（T7 验收记录）；
- [x] `v_party_contact_masked` SQL 落库（`plugins/carpai-erp/sql/analytics/47-masked-views.sql`）；
- [x] 本机 `ofbiz` 库部署验证（2026-12-26：`analytics` schema + `carpai_ro` + 视图；29 行 / 11 手机 / 24 邮箱 / 0 原值泄漏；`carpai_ro` 直读 `public.telecom_number` 返回 `permission denied`）；
- [ ] 生产/共享环境部署上线（由运维执行并留档；`carpai_ro` 口令不得沿用本地默认值）；
- [ ] 安全网关 `REGISTRY` 登记（登记补丁与验收说明：`docs/security/s3-gateway-registry-patch.md`，待 `mcp-servers/ofbiz` 维护方合入）；
- [ ] 审计数据库通道开启并接入 3 条告警；
- [ ] 双密钥轮换演练（含过期令牌拒绝）；
- [ ] 90 天热保留 + 归档脚本与锚点校验。

## 7. 已知风险

1. 本机密钥保存在 `~/.carpai/mcp_servers.json`，属用户目录访问控制范围；共享部署需迁移到密钥管理（DPAPI / Vault）。
2. `OFBIZ_SCOPE_SECRET_PREV` 过渡校验尚未实现，轮换当前需一次性切换。
3. 审计库写入失败不会阻断取数，需依赖告警监控 `audit db write failed` 日志。
