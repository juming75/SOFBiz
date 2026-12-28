# 卖家数据决策层契约（归因 / 指标 / 适配器）

> 对应规格：[.trae/specs/seller-data-decisions/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md)（P0 归因与指标语义层，Task 1 冻结产物）。
> 错误码统一登记在 [contracts/errors/error-codes.md](../errors/error-codes.md) §2.5；接口前缀为 Medusa `/store/growth/*` 与 `/admin/growth/*`，不修改 OFBiz 契约。

## 1. 数据归属与边界

- **归属**：归因触达、身份关联、转化、指标阈值覆盖、外部流量观测全部由 Medusa 自定义模块 `growth` 持有，表前缀 `growth_`，模块名 `growth`。
- **权威边界**：OFBiz 仍是订单、库存、成本、售后、结算权威；Medusa 仍是交易、客户自助、第一方事件权威；carpai-desk 只读消费查询 API，不回写。
- **不修改 OFBiz 契约**：本切片不新增/修改 OFBiz REST/OpenAPI/servicedef，无需触发 `check_consistency.py`；`channel_order_id` 复用 `erp-order-sync` 的确定性短键 `toOfbizChannelOrderId(orderId)` 口径。
- **隐私边界**：只存匿名 `visitor_id`（`^[A-Za-z0-9_-]{8,64}$`）与业务 ID；不存明文邮箱/手机号/姓名/地址；点击 ID 仅白名单键且限长；同意前不采集非必要追踪。

## 2. 数据模型（新增迁移 `Migration20261227150000.ts`，仅新增表/索引）

### 2.1 `growth_touch`（归因触达）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | Medusa ID（前缀 `gtch_`） |
| `visitor_id` | text | 非空 | 匿名访客 ID |
| `session_id` | text | 可空 | 匿名会话 ID |
| `landing_path` | text | 非空 | 落地路径（`/` 开头，≤512，敏感文本掩码） |
| `referrer` | text | 可空 | 来源（仅 host 或 `http(s)://`，≤512） |
| `utm_source` / `utm_medium` / `utm_campaign` / `utm_term` / `utm_content` | text | 可空 | UTM（≤128） |
| `click_id_type` | text | 可空 | `gclid`/`fbclid`/`ttclid`/`msclkid` |
| `click_id_value` | text | 可空 | 点击 ID 值（`^[A-Za-z0-9_.-]{8,256}$`） |
| `consent` | boolean | 默认 true | 仅同意后采集；服务端写入恒为 true |
| `dedupe_key` | text | 唯一 | `gt_` + sha256(visitor\|session\|path\|utm_source\|utm_medium\|utm_campaign\|click_type\|click_value) 前 32 位 |
| `occurred_at` | timestamptz | 非空 | 触达时间（偏差 ≤24h） |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`visitor_id`、`occurred_at`、`dedupe_key` 唯一（`deleted_at IS NULL`）、`deleted_at`。保留策略：180 天（随事件清理脚本）。

### 2.2 `growth_identity_link`（身份缝合）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | 前缀 `gidn_` |
| `visitor_id` | text | 可空 | 匿名访客 ID（订单无 visitor 时为空） |
| `customer_id` | text | 可空 | Medusa 客户 ID（仅服务端登录/订单事实写入） |
| `order_id` | text | 可空 | Medusa 订单 ID |
| `channel_order_id` | text | 可空 | OFBiz 渠道短键（`toOfbizChannelOrderId`） |
| `ofbiz_order_id` | text | 可空 | OFBiz 订单 ID（同步成功后回填） |
| `link_type` | text | `LOGIN` / `ORDER` | 关联类型 |
| `source` | text | `server` / `order.placed` | 写入来源 |
| `idempotency_key` | text | 唯一 | `login:<visitor>:<customer>` 或 `order:<orderId>` |
| `linked_at` | timestamptz | 非空 | 关联时间 |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`idempotency_key` 唯一、`visitor_id`、`customer_id`、`order_id`、`channel_order_id`、`ofbiz_order_id`。

### 2.3 `growth_conversion`（转化）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | 前缀 `gcnv_` |
| `order_id` | text | 唯一（`deleted_at IS NULL`） | Medusa 订单 ID，幂等锚点 |
| `visitor_id` | text | 可空 | 来自订单 metadata 或最近触达 |
| `customer_id` | text | 可空 | Medusa 客户 ID |
| `channel_order_id` | text | 可空 | OFBiz 渠道短键 |
| `ofbiz_order_id` | text | 可空 | OFBiz 订单 ID（同步成功后回填） |
| `amount` | text | 非空 | 订单金额字符串（2 位小数，避免浮点误差） |
| `currency_code` | text | 非空 | 小写 3 位币种（如 `cny`/`usd`） |
| `item_count` | integer | 默认 0 | 订单行数量 |
| `status` | text | 默认 `PLACED` | 转化状态（P0 仅 `PLACED`） |
| `refund_amount` | text | 可空 | 退款金额字符串（预留，P1 售后接入） |
| `attribution_source` | text | 可空 | 来源归因：utm_source / 点击 ID 映射平台 / referrer host / `direct` |
| `first_touch_id` | text | 可空 | 首次触达 ID（预留） |
| `last_touch_id` | text | 可空 | 最近触达 ID |
| `occurred_at` | timestamptz | 非空 | 下单时间 |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`order_id` 唯一、`visitor_id`、`customer_id`、`channel_order_id`、`occurred_at`、`deleted_at`。

### 2.4 `growth_metric_threshold`（卖家阈值覆盖）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | 前缀 `gthr_` |
| `scope_type` | text | 固定 `seller` | 覆盖范围类型 |
| `scope_id` | text | `^[A-Za-z0-9_-]{1,64}$` | 店铺/卖家标识（缺省 `default`） |
| `metric_key` | text | 10 个决策指标之一 | 指标键 |
| `threshold_value` | text | 非空，数值字符串 | 生效阈值 |
| `target_value` | text | 可空，数值字符串 | 目标值 |
| `enabled` | boolean | 默认 true | 是否启用覆盖 |
| `updated_by` | text | 可空（≤64） | 修改人标识（不存敏感信息） |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除（删除=恢复平台默认） |

索引：`(scope_type, scope_id, metric_key)` 唯一（`deleted_at IS NULL`）、`metric_key`。

### 2.5 `growth_traffic_observation`（外部流量/花费观测）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `id` | text | PK | 前缀 `gtob_` |
| `provider` | text | `fixture`/`ga4`/`gtm`/`meta` | 适配器标识 |
| `data_origin` | text | `fixture`/`live` | 数据来源标记（fixture 不得当真实数据） |
| `metric_date` | timestamptz | 非空 | 观测日期（UTC 00:00） |
| `channel` | text | 可空（≤64） | 渠道/来源 |
| `campaign` | text | 可空（≤128） | 活动 |
| `sessions` | integer | 可空 | 会话数 |
| `users` | integer | 可空 | 用户数 |
| `conversions` | integer | 可空 | 转化数 |
| `spend_amount` | text | 可空 | 花费字符串（2 位小数） |
| `currency_code` | text | 可空 | 币种 |
| `impressions` | integer | 可空 | 展示 |
| `clicks` | integer | 可空 | 点击 |
| `dedupe_key` | text | 唯一 | `provider:metric_date:channel:campaign` |
| `created_at` / `updated_at` / `deleted_at` | timestamptz | 自动 | 软删除 |

索引：`dedupe_key` 唯一、`provider`、`metric_date`。

## 3. Store API 变更（`/store/growth/*`）

| # | Method / Path | 请求 | 成功响应 | 错误码 | 说明 |
|---|---|---|---|---|---|
| S4+ | `POST /store/growth/events` | 既有字段 + 可选 `click_ids?: {gclid?, fbclid?, ttclid?, msclkid?}`（顶层或单事件内）+ 可选顶层 `scope_id`/头 `x-growth-scope` | 同既有 `{accepted, rejected, errors?}` + `touchesCreated` | 40003, 40303, 42902 | 事件仍按既有白名单校验；带 UTM/点击 ID/referrer 的事件额外幂等写入 `growth_touch`（同 `(scope_id, dedupe_key)` 不重复）；**公开端 scope 必须在 `GROWTH_PUBLIC_SCOPE_IDS` 白名单内（始终含默认 scope），否则 403/40303**；Storefront BFF 用服务端 `GROWTH_SCOPE_ID` 强制覆盖客户端值 |
| S8 | `POST /store/growth/identity/link` | 需客户登录态（`auth_context.actor_id`）；body `{visitor_id, scope_id?}` 或头 `x-growth-scope` | `200 {linked:true, link:{id, scope_id, visitor_id, customer_id, link_type:"LOGIN"}}` | 40003, 40302, 40303, 42902 | 仅服务端从登录态取 customer_id，不信任客户端传入；幂等键 `(scope_id, login:<visitor>:<customer>)`；scope 白名单规则同 S4 |
| S9 | `POST /store/growth/rfq` | body 同既有 RFQ 字段 + 可选 `scope_id`/头 | `200/201 {rfq, duplicated?}` | 40003, 40303, 42902 | RFQ 落 `scope_id`；同 scope 同访客 5 分钟相同 message 去重；跨 scope 不互去重 |

事件白名单新增：`add_to_cart`、`begin_checkout`（用于商品页→加购率与结算漏斗）；`metadata` 白名单新增 `variant_id`、`quantity`。

### 3.1 行级 scope 隔离模型（2026-12-28 R1 闭环）

- **覆盖表**：`growth_event`、`growth_rfq`、`growth_touch`、`growth_identity_link`、`growth_conversion`、`growth_traffic_observation` 均有 `scope_id text NOT NULL DEFAULT 'default'`（迁移 `Migration20261228100000`，历史行回填 `default`）；`growth_metric_threshold` 在首版即带 scope。
- **幂等键升级为 scope 内唯一**：`growth_touch (scope_id, dedupe_key)`、`growth_identity_link (scope_id, idempotency_key)`、`growth_traffic_observation (scope_id, dedupe_key)` 为部分唯一索引（`deleted_at IS NULL`）；`growth_conversion.order_id` 保持全局唯一（Medusa 订单 ID 全局唯一，订单同步按 order_id 回填）。
- **公开写入（/store/growth/\*）**：访客无登录态，scope 表示店铺/站点渠道。允许的 scope 由 `GROWTH_PUBLIC_SCOPE_IDS`（逗号分隔，始终包含 `GROWTH_DEFAULT_SCOPE_ID`，缺省 `default`）限定；白名单外返回 `403/40303`，格式非法 `400/40003`。Storefront 同源 BFF（`/api/growth/[...path]`）用服务端 `GROWTH_SCOPE_ID` 注入 `x-growth-scope` 并强制覆盖 JSON body 顶层 `scope_id`，浏览器不可伪造。
- **管理端读取/操作（/admin/growth/\*）**：scope 解析顺序 query → body → `x-growth-scope` → `default`，格式非法 400；随后经 `enforceGrowthScope` 按 `SELLER_SCOPE_PARTY_MAP` 做主体授权（未配置映射=单商户模式放行；配置后 FACTORY 放行、MERCHANT 必须 party 匹配，未知 scope/无角色/无主体 fail-closed 并写 `growth.scope_deny` 审计）。所有 growth 列表/详情/聚合查询均带 `scope_id` 谓词；RFQ 详情/PATCH 跨 scope 一律按 `404/40415` 处理，不泄漏资源存在性。
- **订单归因 scope 来源**：`order.placed` 链路从 `order.metadata.growth_scope_id`（由 storefront 下单同意流程写入）解析，非法/缺失回落 `default`；触达查询、转化、身份链接使用同一 scope。
- **限制（如实标注）**：`growth_content/growth_clip/growth_assistant_*` 为平台运营内容表，不含租户 scope，R1 不做租户隔离；它们不承载卖家行为/经营数据。`SELLER_SCOPE_PARTY_MAP` 是入口授权层，行级隔离由本迁移的 `scope_id` 谓词+复合唯一索引保证；多商户生产仍需为每个 scope 配置独立 party 并补 HTTP 越权冒烟（管理员会话解锁后）。

## 4. Admin API（`/admin/growth/*`，Medusa Admin 会话鉴权）

| # | Method / Path | 请求 | 成功响应 | 错误码 | 说明 |
|---|---|---|---|---|---|
| A21 | `GET /admin/growth/metrics` | query: `days?`(1–90, 默认 30), `scope_id?`(默认 `default`) | `200 {range, dict_version, scope_id, metrics:[MetricResult]}` | 40003 | 10 个决策指标；缺数返回 `unavailable/degraded` 与原因 |
| A22 | `GET /admin/growth/metrics/[key]/drilldown` | query: `days?`, `scope_id?`, `limit?`(1–100, 默认 20) | `200 {key, name, rows, count, note?}` | 40003 | 指标下钻到事件/询盘/转化/售后/触达/观测 |
| A23 | `GET /admin/growth/attribution` | query: `visitor_id?` 或 `order_id?` 或 `channel_order_id?`（至少一项）+ `scope_id?` | `200 {filters:{scope_id,...}, touches, identity_links, conversions}` | 40003, 40303, 40421 | 归因回放；全部查询按 scope 过滤，跨 scope 同键不串数据；查无数据 40421 |
| A24 | `GET /admin/growth/thresholds` | query: `scope_id?` | `200 {scope_id, dict_version, thresholds:[{metric_key, threshold_value, target_value, source, updated_at, updated_by}]}` | 40003 | 平台默认 + 卖家覆盖合并结果 |
| A25 | `PUT /admin/growth/thresholds/[metricKey]` | body `{scope_id?, threshold_value, target_value?, updated_by?}` | `200 {threshold}` | 40003, 42247 | 新增/更新卖家覆盖；数值需有限且在 0–1e9 |
| A26 | `DELETE /admin/growth/thresholds/[metricKey]` | query: `scope_id?` | `200 {reset:true, threshold}` | 40003 | 删除覆盖，恢复平台默认（幂等） |
| A27 | `GET /admin/growth/adapters` | - | `200 {adapters:[{provider, configured, data_origin, status, message?}]}` | - | 不返回任何密钥明文；未配置返回 `not_configured` |
| A28 | `POST /admin/growth/adapters/[provider]/health` | path: provider | `200 {provider, status:"ok"|"not_configured", message?, checked_at}` | 42246 | 未配置 422/42246 |
| A29 | `POST /admin/growth/adapters/[provider]/sync` | body `{days?, scope_id?}`（或 query/`x-growth-scope`） | `200 {provider, scope_id, data_origin, observationsCreated, observationsUpdated, note}` | 40003, 40303, 42246, 50204 | 拉取流量/花费按授权 scope 戳记写入 `growth_traffic_observation`，幂等键为 `(scope_id, dedupe_key)`；fixture 明确标记 |
| A30 | `POST /admin/growth/adapters/[provider]/conversions` | body `{order_id, amount, currency_code, occurred_at?}` | `200 {provider, status:"accepted"|"not_configured", data_origin?}` | 40003, 42246 | 服务端转化回传；未配置 42246，不伪造成功 |

### MetricResult 结构

```json
{
  "key": "product_view_to_cart_rate",
  "name": "商品页访问→加购率",
  "category": "转化",
  "unit": "ratio",
  "formula": "加购会话数 / 商品页访问会话数",
  "window_days": 30,
  "status": "ok | degraded | unavailable",
  "value": 0.12,
  "breakdown": [],
  "threshold": {
    "threshold_value": 0.05,
    "target_value": 0.08,
    "source": "platform_default | seller_override",
    "updated_at": null,
    "updated_by": null
  },
  "action": "加购率低于阈值：检查商品详情页卖点、价格与信任信息",
  "reason": null,
  "data_sources": ["growth_event"],
  "dict_version": "2026-12-27.1"
}
```

## 5. 10 个决策指标字典（平台默认值版本 `2026-12-27.1`）

| key | 名称 | 公式 | 默认阈值/目标 | 数据来源 | 缺数语义 |
|---|---|---|---|---|---|
| `traffic_source_quality` | 流量来源质量 | 窗口内访客→下单转化率；按来源分解访客/订单/成交额 | 阈值 ≥ 0.02 / 目标 0.05（min） | growth_touch、growth_conversion、growth_event | 无触达/事件 → `unavailable` |
| `product_view_to_cart_rate` | 商品页访问→加购率 | 加购会话数 / 商品页访问会话数 | 阈值 ≥ 0.05 / 目标 0.08（min） | growth_event | 无商品页访问 → `unavailable` |
| `inquiry_order_conversion_rate` | 询盘/下单转化率 | 订单数 / 询盘数 | 阈值 ≥ 0.15 / 目标 0.30（min） | growth_rfq、growth_conversion | 无询盘 → `degraded`；无询盘且无订单 → `unavailable` |
| `gmv` | 成交额 | 窗口内订单金额合计（按币种） | 阈值 ≥ 0 / 目标 0（min） | growth_conversion | 无订单 → `unavailable` |
| `aov` | 客单价 | 成交额 / 订单数（按币种） | 阈值 ≥ 0 / 目标 0（min） | growth_conversion | 无订单 → `unavailable` |
| `real_gross_margin` | 真实毛利 | （成交额 − 落地成本）/ 成交额 | 阈值 ≥ 0.25 / 目标 0.35（min） | P1a 落地成本 | P0 未接入 → `unavailable`（不伪造） |
| `return_rate` | 退货率 | 存在退货/退款售后的订单数 / 订单数 | 阈值 ≤ 0.08 / 目标 0.03（max） | growth_conversion、erp_after_sales_case | 无订单 → `unavailable` |
| `repeat_purchase_rate` | 复购率 | 下单 ≥2 次客户数 / 下单客户数 | 阈值 ≥ 0.20 / 目标 0.30（min） | growth_conversion | 订单缺客户标识 → `unavailable` |
| `cac_roi` | 获客成本/ROI | ROI = 成交额 / 广告花费；CAC = 广告花费 / 订单数 | 阈值 ≥ 2.0 / 目标 3.0（min） | growth_traffic_observation、growth_conversion | 无花费观测 → `unavailable`；仅 fixture → `degraded` 并标注 `data_origin=fixture` |
| `compliance_cost_ratio` | 合规成本占比 | 合规成本 / 成交额 | 阈值 ≤ 0.15 / 目标 0.10（max） | P1c 合规成本 | P0 未接入 → `unavailable`（不伪造） |

阈值解析规则：`seller_override`（`growth_metric_threshold` 中 `scope_type=seller, scope_id=scope_id, metric_key=key, enabled=true`）优先；否则使用上表 `platform_default`。阈值调整记录修改人/时间/旧值/新值。

## 6. 外部流量适配器契约（`TrafficDataAdapter`）

- 接口：`provider`、`isConfigured()`、`healthCheck()`、`pullTraffic({days, now})`、`pullSpend({days, now})`、`pushConversion(input)`。
- 注册 provider：`fixture`（首期可用，数据来源 `data_origin="fixture"`，确定性生成，不调用外部网络）、`ga4`、`gtm`、`meta`（首期仅接口与配置占位，无凭据返回 `not_configured`；不得伪造成功）。
- 配置探测仅读取环境变量存在性（如 `GA4_CREDENTIALS_JSON`、`GTM_CONTAINER_ID`、`META_CAPI_TOKEN`），响应/日志绝不输出变量值。
- 外部调用失败统一映射 `50204`，`not_configured` 映射 `42246`；不影响站内埋点与下单。
- 数据落库 `growth_traffic_observation`，`fixture` 与 `live` 必须可区分；指标响应中保留 `data_origin` 提示。

## 7. 归因口径

- 来源解析优先级：`utm_source` → 点击 ID 平台映射（gclid→google、fbclid→facebook、ttclid→tiktok、msclkid→bing）→ referrer host → `direct`。
- 订单转化归因：`order.placed` 订阅器读取订单 metadata 中的 `visitor_id` 与 `growth_utm`/`growth_click_id_*`（由 storefront 在同意后写入 cart metadata 并随订单复制），落 `growth_conversion` 与 `growth_identity_link`（`order:<orderId>`）；OFBiz 同步成功后回填 `ofbiz_order_id`。
- 幂等：触达按 `dedupe_key` 唯一；身份关联按 `idempotency_key` 唯一；转化按 `order_id` 唯一；重复订阅/重试不产生重复记录。
- 同意：未同意（`consent !== granted`）时 storefront 不写归因 cookie、不上报事件、不把 visitor/UTM 写入 cart metadata；服务端事件入口仍只接收合法事件（服务端写入 touch 视为已同意采集的最小匿名数据）。

## 8. 错误码（已登记至 `contracts/errors/error-codes.md` §2.5）

| HTTP | code | 场景 |
|---|---|---|
| 400 | `40003` | 参数非法（复用 growth 既有码） |
| 403 | `40302` | 客户登录态缺失/越权（复用既有码） |
| 404 | `40421` | 归因触达/身份关联/转化记录不存在 |
| 422 | `42246` | 外部流量适配器未配置或不可用（`not_configured`） |
| 422 | `42247` | 指标阈值参数非法（未知指标/数值越界/scope_id 非法） |
| 429 | `42902` | 写接口限流（复用 growth 既有码） |
| 502 | `50204` | 外部流量适配器调用失败（同步/健康检查/转化回传异常） |
| 500 | `50001` | 未捕获异常（复用既有码，不泄露 SQL/堆栈） |

## 9. 纯函数用例清单

| 用例组 | 用例 | 测试文件 |
|---|---|---|
| 点击 ID/UTM/来源 | 点击 ID 白名单与长度、UTM 归一化、来源优先级（utm > click > referrer > direct） | `backend/src/lib/__tests__/seller-attribution.unit.spec.ts` |
| 触达去重/校验 | dedupe_key 稳定性、visitor/path/occurred_at 校验、敏感文本掩码 | 同上 |
| 身份/转化校验 | 幂等键派生、金额格式、币种、item_count、缺字段拒绝 | 同上 |
| 指标计算 | 10 个指标正常值、边界（0/无订单/无询盘/缺客户）、缺数/降级语义、fixture 标记 | `backend/src/lib/__tests__/seller-metrics.unit.spec.ts` |
| 阈值 | 平台默认、卖家覆盖优先、禁用覆盖回退、非法值拒绝、版本字段 | 同上 |
| 下钻 | 每个指标返回预期行结构、limit 截断、不可用指标返回 note | 同上 |
| 适配器 | fixture 确定性/可区分来源、ga4/gtm/meta 未配置 `not_configured`、未知 provider、pushConversion 不伪造成功 | `backend/src/lib/__tests__/seller-adapters.unit.spec.ts` |
