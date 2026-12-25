# T7 调用方身份注入的数据权限隔离

> 范围：`carpai-desk` → `mcp-servers/ofbiz`（`identity.py` / `gateway.py` / `server.py`）→ PostgreSQL `analytics`。
> 前置：T5 域角色与网关作用域（`40-isolation.sql`）、T6 脱敏与审计（`masking.py` / `audit.py`）。
> 状态：已实现（令牌校验、作用域求交、事务级 GUC 二次过滤、审计贯通）。

## 1. 目标

T5 的作用域来自进程环境变量，同一实例的所有调用共享一个身份。T7 把作用域下沉到**每次请求**：

1. 调用方携带签名令牌（`scope_token` 参数或 `OFBIZ_SCOPE_TOKEN`），令牌声明 `domains / facilities / stores / finance / l3_policy`；
2. 服务端用 HMAC-SHA256 验签并校验 `exp`，伪造、过期、缺少密钥一律拒绝；
3. 生效作用域 = **环境作用域 ∩ 令牌声明**，环境始终是部署级上限，令牌只能在其中收窄；
4. 网关按生效作用域注入过滤条件，同时在事务内设置 GUC，由分析视图做第二道行级过滤；
5. 审计事件记录 `actor`（令牌 `sub`）与生效作用域。

## 2. 令牌格式

```
base64url(JSON 载荷) + "." + hex(HMAC-SHA256(secret, base64url 载荷))
```

载荷示例：

```json
{
  "sub": "analyst-ctn",
  "domains": ["production", "quality"],
  "facilities": ["CARPAI_FAC_CTN_FG"],
  "stores": ["9000"],
  "finance": false,
  "l3_policy": "deny",
  "exp": 1799999999
}
```

- 密钥：`OFBIZ_SCOPE_SECRET`（未配置时，携带令牌的请求直接失败，避免“有令牌不校验”）。
- 强制模式：`OFBIZ_SCOPE_REQUIRE_TOKEN=1` 时匿名请求被拒（`identity_denied`）。
- `l3_policy` 只能取 `deny` / `mask`；`deny` 优先，任一来源为 `deny` 即为 `deny`。
- `finance` 需要环境与令牌同时为真，单靠令牌不能提升为原值访问。

签发示例（运维/测试）：

```python
import sys; sys.path.insert(0, "mcp-servers/ofbiz/src")
from identity import sign_scope_token
print(sign_scope_token({"sub": "analyst-ctn", "facilities": ["CARPAI_FAC_CTN_FG"]}, "your-secret"))
```

## 3. 两层执行

| 层 | 位置 | 行为 |
|---|---|---|
| 网关谓词 | `gateway.build_query` | 域/设施/门店/财务列校验，`facility_id`、`product_store_id` 参数化谓词 |
| 数据库 GUC | `_scoped_fetch` + `46-scope-guc.sql` | 事务内 `set_config('carpai.facilities' / 'carpai.stores', …, true)`，详情视图按 GUC 过滤 |

GUC 说明：

- `true` 表示事务级，查询结束自动失效，连接池不会串号；
- GUC 未设置或为空字符串时不限制，保证指标、宽表刷新、OFBiz 自身读取不受影响；
- 即使未来有消费者绕过网关直接查询视图，也无法越出已设置的设施/门店范围。

## 4. 生效范围

| 能力 | 是否按身份收窄 |
|---|---|
| `ofbiz_query`（网关查询） | 是（域 + 设施 + 门店 + 财务/L3） |
| `ofbiz_metric`（12 个预置指标） | 是（设施/门店 GUC；域由指标本身限定） |
| `ofbiz_health`（五维评分） | 设施 GUC 生效；评分卡为聚合结果，不按门店拆分 |
| `ofbiz_data_catalog` / `ofbiz_index` / `ofbiz_rest` | 否（元数据/协同接口） |

覆盖视图：`v_prod_work_effort`、`v_quality_weight_inspection`、`v_quality_yield`、`v_supply_inventory`、`v_sales_order`。无设施/门店维度的视图（供应商、采购、应收、校准）保持 T5 的域角色隔离。

## 5. 验收记录（2026-11-28）

| 用例 | 期望 | 实测 |
|---|---|---|
| 令牌仅含 `CARPAI_FAC_CTN_FG` 查询工单 | 只返回该设施 2 条 | 2 条（WE-01 / WE-05） |
| 同令牌聚合产量 | 750 | 750 |
| 同令牌跑 `production.output` 指标 | 仅 CTN-001 | 1 行，产量 500 |
| 环境上限 `CARPAI_FAC_CBL_FG` ∩ 令牌 CTN | 拒绝 | `facility scope is empty` |
| 篡改签名 | 拒绝 | `identity_denied`，审计 actor=local |
| 直接 `psql` + GUC | 49 → 2 行 | 49 / 2 |
| 审计内容 | 记录 actor 与 scope，不含令牌 | 通过 |

单元测试：`tests/test_identity.py` 9 项、`tests/test_masking_audit.py` 12 项，合计 **45 passed**。

## 6. 配置清单

| 变量 | 默认 | 说明 |
|---|---|---|
| `OFBIZ_SCOPE_SECRET` | 空 | 令牌验签密钥，生产使用密钥管理注入 |
| `OFBIZ_SCOPE_REQUIRE_TOKEN` | `0` | `1` 时拒绝匿名调用 |
| `OFBIZ_SCOPE_TOKEN` | 空 | 进程级默认令牌（stdio 部署可用） |
| `OFBIZ_SCOPE_DOMAINS` / `_FACILITIES` / `_STORES` | 未设置 | 部署级上限，与令牌求交 |
| `OFBIZ_SCOPE_FINANCE` | `0` | 财务原值上限，令牌需同时声明 |
| `OFBIZ_L3_POLICY` | `deny` | `mask` 时允许 L3 列但按 T6 脱敏 |

## 7. 已知边界

1. 指标 SQL 以 `analytics.v_*` 显式引用，设施过滤依赖上述 GUC 视图；新增指标若引用未覆盖的视图，需要同步补 `46-scope-guc.sql`。
2. 无法按设施拆分的聚合（`mv_health_score`）只做部署级授权，不随令牌收窄。
3. 令牌无撤销列表，短 `exp` + 密钥轮换是当前失效手段；需要即时吊销时再引入 `jti` 黑名单。
