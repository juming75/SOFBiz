# M3-S1：按店周期结算单闭环规格

## 1. 背景与问题

M3-A 已实现“一个 Medusa 订单、一次支付、按店拆单、按店生成 OFBiz 销售订单、按店售后路由”，并在 [order_store_split.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/order-store-split.ts) 中沉淀每店每单的金额、渠道键、OFBiz 单号和同步状态。

平台已有 [settlement_statement.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/settlement-statement.ts) 骨架与 [ERP 集成运营台](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/erp/page.tsx)，但尚未形成可验证的周期结算能力：

- 不能按店铺、币种和时间窗口从拆单记录生成结算单；
- 没有结算明细快照、排除项、阻塞项和重算留痕；
- 没有草稿/已确认状态机、幂等生成、并发确认和运营审计；
- Admin 无法查看或复核按店结算单；
- 退款、佣金、应付金额之间的口径未被测试固化。

本切片先交付 Medusa 侧**按店周期结算凭证与运营复核闭环**，为后续 OFBiz 应付账款、付款、发票和周期对账提供稳定来源凭证。

## 2. 目标用户与价值

- **平台运营/财务人员**：按店铺和账期生成结算草稿，查看订单、退款、佣金、排除项和阻塞项，确认可用于后续 AP 流程的结算快照。
- **店铺/工厂主体（后续阶段）**：本切片不直接开放 Storefront 结算中心，但确认后的结算单必须具备未来向店铺展示和推送 OFBiz AP 的数据完整性。
- **系统审计/实施人员**：每次生成、重算、确认都有确定性键、版本、操作人和 Admin 审计记录，可重放、可排障。

## 3. 目标

1. 支持按 `store_code + currency_code + [period_start, period_end)` 生成确定性周期结算单。
2. 结算金额以整数最小货币单位聚合，禁止浮点累加和持久化舍入误差。
3. 结算快照应包含纳入订单、退款记录、金额汇总、排除项、阻塞项、警告和生成条件。
4. 仅允许 OFBiz 同步成功且关键字段完整的拆单进入可确认结算；未同步、失败、缺 OFBiz 单号的记录进入排除/阻塞清单。
5. 支持幂等生成、草稿重算、乐观锁确认、重复确认幂等和确认后冻结。
6. Admin ERP 台新增“周期结算”页签，支持筛选、生成、查看快照、查看阻塞原因和确认草稿。
7. 所有 Admin 写操作进入现有 ERP 管理审计日志，并补齐错误码、契约映射、单元测试和可重放冒烟脚本。

## 4. 非目标

以下能力**不属于 M3-S1**，不得在本切片中提前宣称完成：

- RFQ、询价单、报价单、报价审批流；
- 客户账期、信用额度、信用冻结、下单前信用校验；
- Excel/CSV 批量加购或报价导入；
- 纸箱/线缆/传感器/钢材行业选型报价器；
- 真实支付、平台钱包、店铺提现、银行转账或付款执行；
- OFBiz AP Invoice、Payment、Check Run、会计分录过账或结算单自动推送；
- 税务发票、红冲、合同和电子签章；
- Storefront 店铺自助结算中心；
- 跨币种汇总或汇率换算；本切片严格按同币种生成。
- 历史脏数据自动修复；只对选定窗口和可验证拆单数据负责。

## 5. 业务口径与假设

### 5.1 时间窗口

- 销售拆单窗口为半开区间：`period_start <= order.created_at < period_end`。
- 退款记录按其原订单 `order.created_at` 归属到同一账期，确保同一笔退款在相邻账期不会重复扣减；原订单日期缺失或无效时进入 blocking issue，原订单不在窗口内时进入 `refund_outside_period` 排除项。已确认账期之后才补录/状态变更的跨期退款不在后续账期重复计入，留待后续调整单/财务对账切片处理。
- 日期型输入（`YYYY-MM-DD`）按 UTC 当日 `00:00:00.000Z` 解释；带时间输入按 ISO 8601 解析。
- 同一店铺、币种、起止边界生成稳定 `statement_key`。
- 默认最大窗口跨度为 366 天，防止误传超大查询；确需更长窗口应拆分为多个结算单。

### 5.2 数据来源

- 销售拆单来源为 `order_store_split`，并通过 Medusa Order Graph 读取订单 `created_at`、`display_id` 等展示/期间字段。
- 退款来源为 `erp_after_sales_case` 中 `status = refunded`、`payload.store_code` 与目标店铺一致且原订单 `created_at` 落在账期窗口内的售后记录，金额取 `requested_amount`；快照退款明细同时保存 `order_id` 与 `order_created_at` 以便追溯。
- 本切片中的退款金额是**渠道售后登记口径的已退款申请金额快照**；若 OFBiz 实际退款/清算金额与申请金额不同，留待后续 OFBiz 退款回写与 AP 对账切片处理。
- 佣金直接汇总 `order_store_split.commission_amount`；当前 M3-A 写入值为 `0.00`，本切片不实现佣金费率配置。
- 只汇总与结算单币种一致的拆单和退款记录；币种不一致进入阻塞项，不做汇率换算。

### 5.3 金额公式

所有计算先转换为整数最小货币单位（复用或延续 M3-A 的 `amountToMinor/minorToAmount` 口径）：

```text
gross_amount      = Σ split.gross_amount
commission_amount = Σ split.commission_amount
refund_amount     = Σ 原订单 created_at 落在本账期内的 refunded after-sales requested_amount
payable_amount    = Σ split.payable_amount - commission_amount - refund_amount
```

- 若 `payable_amount < 0`，允许生成草稿并产生 `negative_payable` 警告，但确认时必须在请求中显式传递 `acknowledge_negative=true`，审计记录该确认。
- 金额结果写回 `settlement_statement` 的 `bigNumber` 字段，同时在快照中保存 minor 整数字符串，避免数据库十进制与 JS number 混用造成歧义。

### 5.4 同步与确认门禁

以下拆单不能作为可确认结算明细：

- `sync_status !== "synced"`；
- `ofbiz_order_id` 或 `channel_order_id` 缺失；
- `currency_code` 与结算币种不一致；
- 关联 Medusa 订单不存在；
- 金额字段无法解析为合法货币金额。

这些记录进入 `excluded` 或 `blocking_issues`。存在任何 `blocking_issues` 时，结算单可保存为草稿供排查，但不能确认。

### 5.5 状态机

```text
draft --confirm--> confirmed
```

- `draft`：可重复查看、可显式 `regenerate=true` 重算；重算递增 `version` 并保留最近一次快照。
- `confirmed`：财务冻结，不允许重算、删除或原地修改；重复确认返回同一结算单和 `reused=true`。
- 本切片不实现 `paid`、`closed`、`disputed`、`adjusted` 状态；后续付款/争议切片再扩展。
- 同一店铺和币种若已存在时间区间重叠的 `confirmed` 结算单，新结算单不能确认，返回 `40905 settlement_period_overlap`，防止重复结算。草稿之间允许重叠作为试算。

## 6. 功能需求

### FR-1：结算领域内核

- 提供确定性 `statement_key`、窗口校验、金额解析、整数聚合、退款匹配、排除项/阻塞项构造和快照生成纯函数。
- 领域内核不得依赖 HTTP req/res 或 Medusa 容器，便于 Jest 单测。

### FR-2：持久化与迁移

- 扩展 `settlement_statement`：`statement_key`、`source_split_ids`、`line_count`、`order_count`、`version`、`snapshot`、`created_by`、`confirmed_by`、`confirmed_at` 等字段。
- 为 `statement_key` 建唯一索引，为 `(store_code, currency_code, status, period_start, period_end)` 建查询索引。
- 迁移必须兼容已有表：若存在历史行，先回填非空 `statement_key` 再建立唯一约束。
- 更新 settlement 模块 snapshot，保证后续 Medusa 迁移生成不漂移。

### FR-3：Admin 结算 API

至少提供：

- `GET /admin/erp/settlements`：按店铺、状态、币种、分页查询；
- `GET /admin/erp/settlements/:id`：读取结算单及快照；
- `POST /admin/erp/settlements/generate`：按店铺、期间、币种生成或幂等获取结算草稿；
- `POST /admin/erp/settlements/:id/confirm`：乐观锁确认草稿。

所有接口沿用 Medusa Admin 鉴权；写接口记录 ERP 管理审计日志，不记录敏感凭据。错误响应使用统一 `code/message` 结构，不泄漏堆栈或数据库连接串。

### FR-4：Admin ERP 台 UI

在现有 `/app/erp` 页面新增“周期结算”页签：

- 筛选店铺、状态、币种；
- 打开发送生成表单，选择店铺、币种、开始/结束日期；
- 列表展示店铺、期间、币种、应付金额、状态、版本、更新时间；
- 详情区域/抽屉展示汇总金额、纳入订单、退款、排除项、阻塞项、警告和 OFBiz 单号；
- 草稿可重算和确认；确认前展示阻塞项与负应付警告；
- 已确认单显示确认人和确认时间，不展示可再次提交的主确认按钮。

### FR-5：契约、错误码与测试

- 在 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) 注册本切片新增错误码。
- 在 [core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md) 补充结算单、拆单、售后退款之间的口径和键关系。
- 新增 Jest 纯函数测试，覆盖金额、窗口、幂等键、退款、阻塞项、重叠区间和负应付确认。
- 新增可重放 Node 冒烟脚本，支持写模式环境变量；无凭据时不得执行写操作。
- 运行后端 tsc、Medusa build、Storefront typecheck/build、契约一致性检查和 smoke 语法检查。

## 7. 非功能需求

- **安全**：所有结算管理接口必须处于 `/admin/*` 鉴权之后；不得向 Store API 暴露平台全店铺结算数据。
- **可审计**：生成、重算、确认均记录 actor、动作、目标结算单 ID、关键请求条件和结果状态。
- **可重放**：相同店铺、期间、币种和源数据重复生成不得创建重复结算单。
- **可观测**：API 错误信息应能区分期间非法、店铺非法、结算单不存在、状态冲突、期间重叠和阻塞项未解决。
- **性能**：单窗口 10,000 条拆单以内的生成请求应在本地开发环境 10 秒内完成；实现应避免逐行 N+1 查询。
- **兼容**：不破坏 M3-A 的 `/store/erp/order-splits`、`/admin/erp/order-sync`、售后路由和既有 M4 对账流程。

## 8. 验收标准

### AC-M3S1-1：窗口与键确定性

- **Type**: `rule`
- 同一 `store_code/currency/period` 输入在不同时区的等价 UTC 日期下生成相同 `statement_key`；`period_start >= period_end` 或窗口超过 366 天时返回 `42216`。证据：Jest 用例与 API 负例。

### AC-M3S1-2：整数金额聚合正确

- **Type**: `rule`
- 多笔 CNY 拆单的 gross/commission/refund/payable 汇总与手工整数最小货币单位计算一致；快照中同时保存展示金额和 minor 字符串，不出现浮点累计误差。证据：Jest 断言。

### AC-M3S1-3：退款口径可追溯

- **Type**: `rule`
- 仅 `status=refunded`、同店铺、同币种且原订单 `created_at` 属于本半开账期的售后记录计入 `refund_amount`；非 refunded、其他店铺、其他币种、缺订单账期或属于其他账期的记录不参与金额汇总，并在快照中可解释；同一退款不会在相邻账期重复扣减。证据：Jest 跨期夹具和快照 JSON。

### AC-M3S1-4：同步门禁与排除清单

- **Type**: `rule`
- 未同步、同步失败、缺 OFBiz/渠道单号、币种不一致或订单缺失的拆单不会进入可确认明细；每条排除/阻塞记录包含原因码和来源 ID。存在 blocking issue 时确认接口返回 `40904`。证据：Jest/冒烟负例。

### AC-M3S1-5：幂等生成与草稿重算

- **Type**: `rule`
- 同一键首次生成返回 `created/reused=false`，重复生成返回同一 ID 且 `reused=true`；草稿 `regenerate=true` 通过 `id + version + status=draft` 条件更新，成功后 ID 不变、`version` 递增、快照更新；并发重算/确认交错导致条件更新影响行数不为 1 时返回 `40904`；已确认单调重算返回 `40904` 且原快照不变。证据：Jest/冒烟、代码审查和数据库只读查询。

### AC-M3S1-6：确认状态机、乐观锁与期间重叠

- **Type**: `rule`
- 草稿可确认；错误 `expected_version` 返回 `40904`；重复确认幂等返回同一 `confirmed` 单；同店铺同币种重叠期间存在已确认单时返回 `40905`；负应付未显式确认时返回 `42216`，带 `acknowledge_negative=true` 后可确认并写审计。证据：Jest/API 冒烟。

### AC-M3S1-7：Admin API 与审计

- **Type**: `rule`
- 未认证访问结算 Admin API 返回 401；认证管理员可 list/get/generate/confirm；每次写操作在 `erp_admin_audit_log` 中可按结算单 ID 或 action 检索。证据：冒烟脚本、API 响应和数据库/审计接口证据。

### AC-M3S1-8：Admin 运营界面可用

- **Type**: `rubric`
- **Scale**: 0–2
- **Anchors**: 0 = 无入口或主流程报错；1 = 能列表和生成但详情/阻塞/确认反馈不完整；2 = 运营人员可在 `/app/erp` 新页签独立完成筛选、生成、查看快照、识别阻塞并确认草稿，关键状态和错误可见。
- **Pass Threshold**: 2
- **Evidence**: 真实浏览器走查截图、网络记录和操作步骤。

### AC-M3S1-9：迁移与构建回归

- **Type**: `rule`
- 新迁移可在当前 PostgreSQL `medusa_cn` 开发库执行且重复启动不漂移；Backend `tsc --noEmit`、`medusa build`、Storefront `tsc --noEmit`/`next build`、契约一致性检查和 smoke `node --check` 全部通过。证据：命令输出和提交前检查。

### AC-M3S1-10：契约、错误码与范围诚实

- **Type**: `rule`
- 新增错误码全部登记且代码/文档一致；`core-objects.md` 能说明结算单与 split、售后、OFBiz 订单的关系；规格、任务和 Review 不把 RFQ、信用账期、导入、报价器、OFBiz AP/付款标记为已完成。证据：契约检查、文档 diff 和独立 Review。

## 9. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 售后退款金额只是申请金额，不等于 OFBiz/清算实退 | 结算应付可能与最终资金不一致 | 快照明确来源与口径；记录为渠道登记退款快照；OFBiz 实退/AP 对账列入后续切片 |
| 按 `order.created_at` 与按 split 创建时间归属期间可能不同 | 补建拆单时跨期 | 明确使用订单创建时间，并在快照保存 `order_created_at`；后续可加账期调整单 |
| 现有 `settlement_statement` 可能有测试数据 | 唯一键迁移失败 | 迁移先回填键，再建唯一索引；若发现无法回填的脏行，迁移失败并输出明确排查条件 |
| Admin UI 与并发直播/SSE 改动共用工作区 | 提交边界混乱 | 本切片只暂存结算相关文件、迁移、测试、契约和规格证据；不提交并发直播配额 WIP、根目录日志或密钥 |
| 大窗口查询产生性能问题 | Admin 请求慢 | 366 天限制、批量查询、索引和快照；冒烟记录数据量与耗时 |

## 10. 开放问题（审批时可调整）

1. 日期型账期是否按 UTC 还是业务时区 `Asia/Shanghai` 解释？本规格先采用 UTC，避免服务器时区漂移；若财务要求自然月按北京时间，可在批准前改为固定 `+08:00` 口径并写入快照。
2. 负应付结算是否允许财务直接确认？本规格要求显式 `acknowledge_negative=true`；若要求更高审批级别，可在后续审批流切片接入。
3. 已确认结算单的更正方式：本切片倾向“冻结 + 后续调整单”，不允许原地修改；若本期需要管理员强制重开，应在批准前明确权限和审计要求。
