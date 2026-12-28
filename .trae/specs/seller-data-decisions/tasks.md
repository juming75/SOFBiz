# SOFBiz 卖家数据决策层总体任务计划（待审批）

> 本计划对应 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md)。
> 当前仅 Task 0 待用户批准；批准前所有实现任务保持 `pending`，仓库业务代码不得有本规格驱动的改动。
> 每个阶段进入编码前，需先冻结对应契约/映射文档（数据模型、API、错误码、指标/规则口径）并再次确认范围。

## Task 0: 规格审批与实施基线冻结

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: None
- **Description**:
  - 提交 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md) 与本任务清单，等待用户明确批准总体范围、阶段顺序和首批实施阶段。
  - 若用户调整首批阶段、外部适配器策略、合规首批品类/市场或 carpai-desk 落点，先回到规格修改并刷新本计划。
  - 批准后记录批准时间/渠道、首批范围与非目标；实测并记录 git 基线、服务健康（OFBiz 8089、Medusa 9000、Storefront 8123、PostgreSQL、Redis）与并行会话改动边界。
- **Acceptance Criteria Addressed**: AC-D8
- **Test Requirements**:
  - `rule` TR-0.1: 存在用户明确批准本规格与首批实施范围的记录；未批准前所有实现任务保持 `pending`。
  - `rule` TR-0.2: 批准后记录真实基线提交、服务健康与并发改动边界；不可用项如实标记，不伪造。
- **Notes**: 用户已确认“先出总体规格”与“GA4/GTM/Facebook 暂无真实账号，先做可插拔适配器”。2026-12-27 用户补充确认：首批合规与备货品类为车联网产品、无人机、无人车成品和配件、纺织产品（布匹/成衣/鞋袜/地毯/窗帘等）；合规市场按阿里/字节/eBay 等主要跨境站点覆盖美国/欧盟/英国/日本/东南亚/中东；合规来源仅公开网络资料，复核责任人=商家财务；备货海外仓以阿里/字节/eBay 等平台生态海外仓为主，仓储费/头程报价暂无数据；carpai-desk 为 AI 数据分析工具，本仓只交付查询 API 与视图；10 个指标阈值平台定默认值、允许卖家调整。见 spec Decisions/A7–A10。
- **Completion Evidence (2026-12-27)**:
  - 用户批准：用户选择“批准，从 P0 开始（推荐）”，批准 [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/spec.md) 与本计划 Task 0，首批实施范围 = P0 归因与指标语义层（Task 1–4）。
  - 基线：HEAD `9c213877aa2c7c03d854af4b3a369b5413f8139c`；工作区存在并行会话改动（`plugins/carpai-erp/ofbiz-component.xml`、`plugins/carpai-erp/entitydef/entitymodel.xml`、`plugins/carpai-erp-bridge/*`、`contracts/openapi/sof-erp-commerce.yaml`、`build.gradle`、`.trae/specs/live-commerce-channel/runbook.md`、新增渠道分配冒烟与 `plugins/carpai-erp/sql/medusa-analytics/`），本规格不覆盖/不回滚。
  - 服务健康实测：Medusa `http://127.0.0.1:9000/health` => 200；Storefront `http://127.0.0.1:8123/` => 200；PostgreSQL 5432 监听、Redis 6379 监听；OFBiz 8089 未监听（`无法连接到远程服务器`，本阶段 OFBiz 相关写型验证标记 `blocked`，不伪造）。

## Task 1: P0 归因与指标契约冻结（数据模型/API/错误码/指标字典）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 0
- **Description**:
  - 冻结归因与指标模型：`growth_touch`、`growth_identity_link`、`growth_conversion`（或等价命名）、`TrafficDataAdapter` 接口与 fixture 契约、10 个决策指标字典（名称/公式/窗口/来源/阈值/动作/缺数语义）。
  - 冻结 Admin/Store API（指标查询、下钻、归因回放、适配器配置/健康检查）、权限与跨店隔离、幂等键、错误码登记（不与既有 growth/live/channel 域冲突）。
  - 明确与现有 `growth_event`、直播归因 `OrderAttribute`、`erp_order_sync` 短键、`analytics.v_medusa_*` 的边界与复用口径；如需改 OFBiz 契约，先列明并纳入一致性检查。
  - 输出纯函数用例清单：触达归因口径、身份关联、指标公式、缺数/降级分支、同意门禁、适配器 `not_configured`。
- **Acceptance Criteria Addressed**: AC-D1, AC-D2, AC-D3
- **Test Requirements**:
  - `rule` TR-1.1: 每个模型/API/指标/错误码均有契约或映射文档引用，无冲突。
  - `rule` TR-1.2: 指标公式与阈值以受版本控制文档冻结，并与实现用例一一映射。
  - `rule` TR-1.3: 契约 lint / 错误码检查 / secret scan 通过。
- **Notes**: 只允许修改契约/文档/错误码/示例，不写业务实现。
- **Completion Evidence (2026-12-27)**:
  - 契约：[contracts/mappings/seller-data.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/seller-data.md)（数据模型 2.1–2.5、Store API、Admin API、MetricResult、10 指标字典 `2026-12-27.1`、适配器契约、归因口径、错误码、纯函数用例清单）。
  - 错误码：[contracts/errors/error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) §2.5 新增 `40421/42246/42247/50204`（复用 `40003/40302/42902/50001`，无冲突）。
  - 不修改 OFBiz 契约（复用 `toOfbizChannelOrderId` 口径），因此无需触发 `ofbiz-contract-check`。

## Task 2: P0 归因数据模型、身份缝合与转化关联

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 在 Medusa 新增迁移与模块/服务（仅新增表/索引，不重写既有迁移）：触达、身份关联、转化模型；注册模块与配置。
  - Storefront 在同意前提下采集点击 ID（gclid/fbclid/ttclid/msclkid）与落地信息，扩展埋点字段与事件白名单，保持现有事件兼容。
  - 服务端在登录、下单、订单同步（`order.placed`/`erp_order_sync`）与直播归因链路中幂等建立 `visitor ↔ customer ↔ order ↔ OFBiz 订单` 关联；不信任客户端传入的身份/订单映射。
  - 实现同意撤回、保留策略与脱敏查询边界；不存明文 PII。
- **Acceptance Criteria Addressed**: AC-D1, AC-D8
- **Test Requirements**:
  - `rule` TR-2.1: 迁移仅新增，`down` 仅删除本模块表；既有 growth/订单/直播表不受影响。
  - `rule` TR-2.2: 单测覆盖归因口径、幂等、重复事件、同意拒绝、越权/伪造参数负例。
  - `rule` TR-2.3: 隔离数据集冒烟验证 `visitor_id → customer_id → order_id → channel_order_id → ofbiz_order_id` 可追溯且无明文 PII。
- **Completion Evidence (2026-12-27)**:
  - 模型/迁移：`growth_touch`、`growth_identity_link`、`growth_conversion`（另含 `growth_metric_threshold`、`growth_traffic_observation`），[Migration20261227150000.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/growth/migrations/Migration20261227150000.ts) 仅新增表/索引；`medusa db:migrate` 成功，PostgreSQL 实测 5 张新表与全部唯一/查询索引存在。
  - 服务：`modules/growth/service.ts` 新增 `upsertTouches` / `upsertIdentityLink` / `upsertConversion` / `updateConversionOfbizOrder`（唯一键幂等 + 竞态回读）。
  - 纯函数：[lib/growth/attribution.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/growth/attribution.ts)（点击 ID 白名单、来源优先级、触达去重/校验、身份键、转化校验、订单 metadata 解析）。
  - 路由：[store/growth/events/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/events/route.ts) 支持 `click_ids` 并幂等写触达；[store/growth/identity/link/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/store/growth/identity/link/route.ts) 仅用 `auth_context.actor_id`；[admin/growth/attribution/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/growth/attribution/route.ts) 归因回放（40421）。
  - 转化链路：[subscribers/growth-attribution.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/subscribers/growth-attribution.ts) 订阅 `order.placed`；`ofbiz-order-sync.ts` 订阅器与 `jobs/erp-integration-retry.ts` 成功后回填 `ofbiz_order_id`。
  - Storefront：`visitor.ts` 采集 gclid/fbclid/ttclid/msclkid 与归因 cookie（同意门禁）；`browser.ts` 上报 `click_ids`；`lib/growth/server.ts` 在加购/下单前把匿名归因合并进 cart metadata（保留直播归因），登录/注册后 best-effort 绑定身份；`actions.ts` 发送 `add_to_cart`/`begin_checkout` 事件。
  - 测试：`seller-attribution.unit.spec.ts` 覆盖点击 ID/来源/去重/校验/身份键/转化/metadata；TR-2.3 全链路隔离冒烟未执行，标记 `blocked`：9000 端口管理员登录因 `SOFBIZ_MEDUSA_LOGIN_CONVERGE=true` 返回 `400 not_allowed`（emailpass 已收敛），临时 9100 实例与并行会话的 admin 构建目录冲突启动失败；待具备统一登录管理员会话或隔离实例后补跑。

## Task 3: P0 指标语义层、10 个决策指标与下钻

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 2
- **Description**:
  - 实现指标语义层与 10 个卖家决策指标计算（复用脱敏分析视图与 OFBiz 只读查询；缺失外部数据时返回 `unavailable/degraded` 并说明原因）。
  - 实现下钻查询：核心指标 → 维度（来源/商品/渠道/市场）→ 明细（事件/询盘/订单/售后/ERP 单据），白名单、分页、限流。
  - 新增/扩展 Admin API 与卖家工作台页面：指标卡片、趋势、阈值/动作建议、异常与下钻入口；跨店/跨卖家归属校验。
  - 阈值实现“平台默认值（版本化）+ 卖家按店铺/卖家覆盖（留痕：修改人/时间/旧值/新值）”；指标响应返回生效阈值及来源（platform_default / seller_override）。
  - 指标定义文件、阈值配置与版本留痕；与既有 `/admin/growth/overview` 的兼容或整合策略按 Task 1 契约执行。
- **Acceptance Criteria Addressed**: AC-D2, AC-D8
- **Test Requirements**:
  - `rule` TR-3.1: 指标公式表驱动单测覆盖正常/边界/缺数/空数据；10 个指标与字典一致。
  - `rule` TR-3.2: 下钻查询无原始 SQL、无跨店越权、分页与限流生效。
  - `rule` TR-3.3: 冒烟/API 脚本验证指标数值、来源、阈值/动作与下钻链路；`tsc --noEmit` 与 lint 通过。
- **Completion Evidence (2026-12-27)**:
  - 指标语义层：[lib/seller/metrics.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/metrics.ts) 实现 10 个决策指标、平台默认阈值 `2026-12-27.1`、卖家覆盖解析/校验、缺数 `unavailable/degraded`、`computeMetricDrilldown`；输入加载 [lib/seller/load-input.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/load-input.ts) 复用 `growth` 模块与 `erp-integration` 售后只读查询。
  - Admin API：`GET /admin/growth/metrics`、`GET /admin/growth/metrics/[key]/drilldown`、`GET/PUT/DELETE /admin/growth/thresholds...`。
  - 卖家工作台：[src/admin/routes/growth/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/growth/page.tsx) 新增「决策指标」Tab（指标卡片/状态/阈值来源/动作建议/下钻/调整阈值/恢复默认）。
  - 测试：`seller-metrics.unit.spec.ts` 覆盖 10 指标正常/边界/缺数、阈值解析与覆盖、下钻与 limit；后端全量单测 206/206 通过；`tsc --noEmit`（改动文件 0 错误；仓库另有并行会话 channel-hub 缺模块的既有 TS 错误，与本切片无关）；ESLint 0 errors。
  - 阻塞项：实时 API 冒烟未执行，标记 `blocked`（9000 管理员 emailpass 登录被收敛拒绝 400 not_allowed；临时 9100 实例因并行会话重建 admin 构建目录启动失败）。`medusa build` 已通过并生成新路由；待统一登录管理员会话或隔离实例后补跑。已用临时脚本探测 9000：`POST /auth/user/emailpass` 返回 `not_allowed`，未产生脏数据（脚本清理步骤执行成功）。

## Task 4: P0 外部流量适配器框架与 fixture

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 1
- **Description**:
  - 实现 `TrafficDataAdapter` 注册表与 `fixture` 适配器；`ga4`/`gtm`/`meta` 适配器契约与配置占位（无凭据时返回 `not_configured`，不得伪造成功）。
  - 转化回传接口遵循同意状态与最小化字段；失败落失败记录、可重试、不阻断下单。
  - 分析层新增外部流量/花费只读视图或表（仅新增、只读授权），提供同步/健康检查 Admin API（不展示密钥明文）。
  - 编写真实凭据到位后的切换说明与字段映射清单（Data API/Measurement Protocol/CAPI）。
- **Acceptance Criteria Addressed**: AC-D3, AC-D8
- **Test Requirements**:
  - `rule` TR-4.1: 未配置/失败/成功三类用例可重放；`fixture` 来源标记明确。
  - `rule` TR-4.2: 代码与配置无硬编码凭据，secret scan 通过。
  - `rule` TR-4.3: 外部不可用/未配置不影响站内埋点与下单（故障隔离用例）。
- **Completion Evidence (2026-12-27)**:
  - 适配器：[lib/seller/adapters.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/adapters.ts) 定义 `TrafficDataAdapter`、`AdapterNotConfiguredError(42246)`、`AdapterCallError(50204)`、确定性 `fixture`（`data_origin=fixture`）、`ga4/gtm/meta` 配置探测占位（无凭据 `not_configured`，有凭据也不伪造成功）。
  - Admin API：`GET /admin/growth/adapters`、`POST .../[provider]/health|sync|conversions`；`sync` 幂等写入 `growth_traffic_observation` 并显式返回 fixture 提示；`conversions` 未配置返回 42246。
  - 测试：`seller-adapters.unit.spec.ts` 覆盖确定性、来源标记、days 边界、未配置拒绝、配置探测不泄漏密钥值、未知 provider；ESLint 0 errors。
  - 阻塞项：实时 API 冒烟同 Task 3（管理员 emailpass 登录被收敛拒绝；临时 9100 实例启动失败），标记 `blocked`；fixture 确定性、未配置拒绝与不泄漏密钥值已由单测覆盖。

## Task 5: P1a 利润瀑布与落地成本

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 0（建议在 P0 数据口径稳定后启动）
- **Description**:
  - 在 OFBiz 新增成本参数与落地成本实体（如 `CarpaiCostRate`、`CarpaiLandedCost`）及 REST/servicedef/Groovy/OpenAPI/错误码（同步一致性检查）：采购、头程、关税（HS 编码×税率）、支付手续费、平台佣金、尾程、退货损耗、仓储分摊，按商品/品类×市场×渠道×生效日期版本化。
  - 成本参数支持人工维护/导入（来源、生效日期、币种、维护人）与“未配置”状态；仓储费/头程报价目前无数据，不得内置假默认值，缺参数返回缺口清单。
  - 按订单行计算利润瀑布与聚合真实毛利；金额精度/舍入规则固定；参数缺失返回缺口清单；重复计算幂等。
  - 暴露只读 API 与查询契约（`margin_waterfall` 或等价，供 carpai-desk 对接）；管理端参数维护与版本留痕。
- **Acceptance Criteria Addressed**: AC-D4, AC-D8
- **Test Requirements**:
  - `rule` TR-5.1: 表驱动单测覆盖各成本要素、缺数、币种/精度边界、幂等重算。
  - `rule` TR-5.2: 隔离数据集冒烟验证明细与聚合勾稽、零容差或已登记舍入规则。
  - `rule` TR-5.3: OFBiz 契约一致性校验、Groovy 编译/CodeNarc 通过；新增错误码登记无冲突。
- **Design Evidence (2026-12-27)**:
  - 数据层设计冻结：[contracts/mappings/seller-profit-stocking.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/seller-profit-stocking.md) §1–§3、§6–§11。
  - 实体：`CarpaiCostRate`（9 类要素、scope 优先级、版本化只追加、`rateKey` 幂等）、`CarpaiFxRate`（人工汇率，缺汇率不默认 1.0）、`CarpaiLandedCost`/`CarpaiLandedCostItem`（订单行快照+要素明细+缺口）、`CarpaiSellerDataAudit`。
  - 口径：8 个必需成本要素（`COMPLIANCE` 可选，Task 8 接入）；`FIXED_PER_UNIT`/`PERCENT` 两种方式；HALF_UP 2 位/毛利率 6 位；缺数 `INCOMPLETE` + 缺口清单；聚合与明细零容差勾稽；与 P0 `real_gross_margin` 对接（覆盖率不足 `degraded`、OFBiz 不可达 `unavailable`）。
  - API：OFBiz REST P1–P9、Medusa Admin 代理 `/admin/growth/costs/*` 与 `/admin/growth/margin/*`、carpai-desk 只读 GET 清单与 `analytics` 只读视图；错误码已登记 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) §2.6（`40422/40423/40910/42248/42249` 等）。
  - 待确认假设：A11 关税申报口径（CIF 简化=采购+头程，不含增值税/退税）、A12 币种/汇率人工维护、A13 品类编码、A15 成本参数无平台默认值。确认后按 §10 Task 5 拆分 1–5 实施。
- **Completion Evidence (2026-12-27)**:
  - 假设确认：A11 关税按 HS×市场 `PERCENT(DECLARED_VALUE)` 或 `FIXED_PER_UNIT`，申报货值=采购+头程（CIF 简化）；A12 汇率人工维护 `CarpaiFxRate`，缺汇率不默认 1.0；A13 品类 `CONNECTED_VEHICLE/DRONE/UGV/TEXTILE`、市场 `US/EU/GB/JP/SEA/ME`；A15 成本参数无平台默认值。
  - 数据层：`plugins/carpai-erp/entitydef/entitymodel.xml` 新增 `CarpaiCostRate`/`CarpaiFxRate`/`CarpaiLandedCost`/`CarpaiLandedCostItem`/`CarpaiSellerDataAudit`；`CarpaiErpSeedData.xml` 新增 `FacilityType CARPAI_WH_OVERSEAS`；`scopeType` 按 20 字符主键约束收敛为 `PRODUCT_MKT_CH/PRODUCT_MKT/PRODUCT/CATEGORY_MKT_CH/CATEGORY_MKT/CATEGORY`。
  - OFBiz 服务：`plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiSellerProfitServices.groovy`（P1–P9：`carpaiListCostRates/carpaiCreateCostRate/carpaiDisableCostRate/carpaiListFxRates/carpaiCreateFxRate/carpaiComputeMarginWaterfall/carpaiQueryMarginWaterfall/carpaiGetMarginSummary/carpaiListMarginGaps`），辅助类 `SellerProfitSupport.groovy`、`SellerProfitResolver.groovy`；`seller-profit-services.xml` 注册服务；`carpai.rest.xml` 新增 `/costs/rates`、`/costs/rates/{rateId}/disable`、`/costs/fx-rates`、`/margin/waterfall/compute`、`/margin/waterfall`、`/margin/summary`、`/margin/gaps`；`contracts/openapi/sof-erp-commerce.yaml` 同步 9 个操作。
  - 口径落地：8 个必需成本要素（`PURCHASE/FIRST_LEG/DUTY/PAYMENT_FEE/COMMISSION/LAST_MILE/RETURN_LOSS/WAREHOUSE`）+ 可选 `COMPLIANCE`；`FIXED_PER_UNIT`/`PERCENT`（基数 `ITEM_AMOUNT/NET_REVENUE/DECLARED_VALUE`）；BigDecimal HALF_UP，金额 2 位、毛利率 6 位；缺数输出 `INCOMPLETE` 与 `missingComponents` 缺口（`RATE_MISSING/FX_RATE_MISSING/HS_CODE_MISSING/MARKET_CODE_MISSING/BASE_MISSING`），不编造合计/毛利；订单行同 `calcVersion` 幂等（`LC`+sha256 前 17 位），`recalculate=true` 递增 revision；非 `MANUAL` 来源必须填写 `sourceRef`；聚合按 `OrderHeader.orderDate` 过滤并零容差勾稽；REST JSON 可能省略 `INCOMPLETE` 快照的 null 字段（`totalCost/grossProfit` 缺失而非 `null`）。
  - Medusa 接入：`modules/ofbiz-adapter` 新增 9 个客户端/服务方法与类型；Admin 代理 `/admin/growth/costs/rates`（GET/POST）、`/admin/growth/costs/rates/[rateId]/disable`、`/admin/growth/costs/fx-rates`（GET/POST）、`/admin/growth/margin/compute|waterfall|summary|gaps`；`lib/seller/metrics.ts` 的 `real_gross_margin` 接入 `marginSummary`（覆盖率不足 `degraded`、无快照/无 summary `unavailable`、OFBiz 失败 `unavailable`）；`lib/seller/load-input.ts` 读取 summary 并支持 `SELLER_SCOPE_STORE_MAP`；Admin 增长台新增「利润与成本」Tab（缺口检查/毛利汇总/瀑布查询/费率列表/新增/停用）。
  - 测试与门禁：OFBiz JUnit `carpaisellerprofit` 5/5 通过（费率校验/幂等/冲突/停用、完整瀑布零容差勾稽、缺数缺口、跨币种缺汇率与补录、聚合汇总与参数校验）；REST 冒烟 `seller-profit-smoke.cjs` 17/17 通过（隔离数据创建并清理）；Medusa 单测 231/231 通过（含 `seller-metrics.unit.spec.ts` 新增 3 个 `real_gross_margin` 用例）；Groovy 编译、`codenarcMain`/`codenarcTest` 通过；`tsc --noEmit` 退出 0；`check_consistency.py` CONSISTENCY OK；`secret_scan.py` OK。
  - 验证命令：`gradlew compileGroovy codenarcMain codenarcTest`、`gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpaisellerprofit" -PportOffset=100`、`node plugins/carpai-erp-bridge/smoke/seller-profit-smoke.cjs`（需 `SMOKE_ALLOW_WRITES=1`、`OFBIZ_DATABASE_URL`）。

## Task 6: P1b 海外仓备货决策

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 5
- **Description**:
  - 首批覆盖四类品类（车联网产品、无人机、无人车成品和配件、纺织产品：布匹/成衣/鞋袜/地毯/窗帘等）与平台生态海外仓（阿里、字节、eBay 等，先按仓库类型/平台维度配置）。
  - 定义备货输入信号（销量/增速、季节性、周转、在途/可用库存、采购交期、头程时效、MOQ、安全库存、退货率、仓储费、资金成本、真实毛利/关税）与可配置规则/评分模型（版本化）。
  - 仓储费/头程报价无现成数据时以人工维护参数为准；关键参数缺失时输出“数据不足/待补充”及缺口清单，不用默认值或编造。
  - 输出“建议备/不建议/试销”、数量区间、补货点、理由与假设；数据不足时输出“数据不足”；保存人工确认记录（确认人/时间/采纳或调整），不自动创建采购/调拨。
  - 提供只读 API 与查询契约（`stocking_advice` 或等价，供 carpai-desk 对接）与回测脚本。
- **Acceptance Criteria Addressed**: AC-D5, AC-D8
- **Test Requirements**:
  - `rule` TR-6.1: 规则单测覆盖建议类型、缺数、极值/样本过少与阈值边界。
  - `rule` TR-6.2: 回测脚本可重放并输出关键假设；确认记录可查；无业务写操作（只读边界检查）。
  - `rule` TR-6.3: 与 carpai-desk 接口契约核对记录。
- **Design Evidence (2026-12-27)**:
  - 数据层设计冻结：[contracts/mappings/seller-profit-stocking.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/seller-profit-stocking.md) §4–§6、§8–§11。
  - 实体：`CarpaiOverseasWarehouse`（平台/合作/第三方仓，映射 OFBiz `Facility`，新增 FacilityType `CARPAI_WH_OVERSEAS`）、`CarpaiStockingParam`（交期/头程时效/MOQ/安全库存/评审周期/资金成本率，版本化）、`CarpaiStockingInbound`（人工在途登记）、`CarpaiStockingRule`（规则版本，默认 `2026-12-27.1` 以 DRAFT 种子提供）、`CarpaiStockingAdvice`（四类建议快照 + 理由/假设/缺口/信号）、`CarpaiStockingConfirmation`（人工确认，一条建议仅一条有效确认）。
  - 规则：数据充分性门禁（缺仓储费/头程/采购成本/汇率/HS/MOQ/交期/资金成本 → `INSUFFICIENT_DATA` + 缺口清单，不填默认值）；利润门禁、需求/周转门禁 → `STOCK`/`DO_NOT_STOCK`/`TRIAL`；数量区间按 MOQ 向上取整，公式与权重版本化；`signalsHash`/`adviceKey` 保证同日同信号幂等、信号变化留新快照。
  - API：OFBiz REST S1–S13、Medusa Admin 代理 `/admin/growth/stocking/*`、carpai-desk 只读 GET 清单、回测脚本 `stocking-backtest.cjs`；错误码已登记 §2.6（`40424–40427/40911/42250–42252`）；只读边界：确认只写确认表+审计，不建采购单/调拨/改库存。
  - 待确认假设：A14 默认规则版本是否允许实现时直接激活（建议先 DRAFT，由管理员显式激活并留痕）。确认后按 §10 Task 6 拆分 1–6 实施。
- **Completion Evidence (2026-12-27)**:
  - 假设确认：A14 默认规则 `2026-12-27.1` 以 `DRAFT` 种子提供，由管理员显式激活并写 `RULE_ACTIVATED`/`RULE_RETIRED` 审计；成本/仓储/头程参数无平台默认值，缺失输出缺口。
  - 数据层：`plugins/carpai-erp/entitydef/entitymodel.xml` 新增 `CarpaiOverseasWarehouse`/`CarpaiStockingParam`/`CarpaiStockingInbound`/`CarpaiStockingRule`/`CarpaiStockingAdvice`/`CarpaiStockingConfirmation`；`CarpaiErpSeedData.xml` 新增默认 DRAFT 规则（`configHash=16653e16e3c4e7a4aeb067ddfc95dc48`）；执行 `--load-data readers=seed,seed-initial,ext` 建表并加载种子，重启 OFBiz。
  - OFBiz 服务：`plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiStockingServices.groovy`（S1–S13：`carpaiListOverseasWarehouses/carpaiCreateOverseasWarehouse/carpaiListStockingParams/carpaiCreateStockingParam/carpaiListStockingInbounds/carpaiCreateStockingInbound/carpaiListStockingRules/carpaiCreateStockingRule/carpaiActivateStockingRule/carpaiComputeStockingAdvice/carpaiQueryStockingAdvice/carpaiConfirmStockingAdvice/carpaiListStockingConfirmations`），辅助类 `SellerStockingSupport.groovy`、`SellerStockingEngine.groovy`、`SellerStockingResolver.groovy`；`servicedef/seller-stocking-services.xml` 注册；`api/carpai.rest.xml` 新增 9 个资源；`contracts/openapi/sof-erp-commerce.yaml` 同步 13 个操作与 `SellerStockingEnvelope`。
  - 口径落地：数据充分性/单件利润/需求周转/数量/评分五段门禁，四类建议 `STOCK/DO_NOT_STOCK/TRIAL/INSUFFICIENT_DATA`；`safetyStock=ceil(avgDailySales×safetyStockDays)`、`reorderPoint=ceil(avgDailySales×(lead+transit)+safetyStock)`、`targetStock=ceil(avgDailySales×(review+lead+transit)+safetyStock)`、`netNeed=max(0,targetStock−atp−inTransit)`，区间按 MOQ 向上取整、试销受 `trialDays/trialMaxQty` 限制；`signalsHash` 写入 `signalsSnapshot`，`adviceKey=SA+sha256(ruleVersionId|warehouseId|productId|asOfDate|signalsHash)` 前 17 位，同日同信号重放返回既有快照并保留历史；缺参数 `PARAM_MISSING/PARAM_INVALID`、缺成本 `RATE_MISSING/FX_RATE_MISSING/HS_CODE_MISSING/MARKET_CODE_MISSING/BASE_MISSING`、缺售价 `PRICE_MISSING`；确认 `ADOPTED/ADJUSTED/REJECTED` 幂等键冲突 40911，只写确认表与审计。
  - Medusa 接入：`modules/ofbiz-adapter` 新增 `seller-stocking-types.ts` 及 `client.ts`/`service.ts` 13 个方法；`lib/seller/stocking-proxy.ts`；Admin 代理 `/admin/growth/warehouses/overseas`（GET/POST）、`/admin/growth/stocking/params`、`/stocking/inbounds`、`/stocking/rules`（GET/POST）、`/stocking/rules/[ruleVersionId]/activate`、`/stocking/advice/compute`、`/stocking/advice`、`/stocking/advice/[adviceId]/confirm`、`/stocking/advice/[adviceId]/confirmations`；增长台新增「海外仓备货」Tab（档案/参数/在途/规则/建议/确认）。
  - 只读视图与边界：`plugins/carpai-erp/sql/analytics/50-seller-profit-stocking.sql` 创建 `analytics.v_seller_cost_rate`、`v_seller_landed_cost`、`v_seller_landed_cost_item`、`v_seller_stocking_advice_latest`（含确认状态/决策/数量）、`v_seller_stocking_confirmation`，仅 `GRANT SELECT ... TO carpai_ro`；实测 `carpai_ro` 可查 5 个视图，访问 `public.carpai_stocking_advice`/`carpai_stocking_confirmation`/`carpai_overseas_warehouse` 均返回 `42501`。
  - 测试与门禁：OFBiz JUnit `carpaisellerstocking` 4/4 通过（档案/参数/在途/规则校验与幂等、四类建议与确认、缺口与错误码）；回测脚本 `plugins/carpai-erp-bridge/smoke/stocking-backtest.cjs` 实机 **21/21 passed**（隔离数据、同 asOfDate 重放两次 `adviceKey/signalsHash/adviceType/qtyMin/qtyMax` 完全一致、缺数据统计 `PARAM_MISSING=6/RATE_MISSING=8`、命中统计后续 14 天实际 40 落在 30~40、确认幂等/冲突/记录可查、确认前后 `PURCHASE_ORDER/InventoryItem/inventory_transfer/carpai_inventory_transfer/carpai_sales_deduction` 行数不变、`carpai_ro` 视图可查且基表拒绝）；Groovy 编译、`codenarcMain`/`codenarcTest` 通过；Medusa 单测 234/234（新增 `seller-stocking-proxy.unit.spec.ts` 3 项）、`tsc --noEmit` 退出 0、ESLint 0 errors；`check_consistency.py` CONSISTENCY OK；`secret_scan.py` OK。
  - TR-6.3 carpai-desk 接口契约核对记录：只读 GET 清单为 S1 `/rest/carpai/warehouses/overseas`、S3 `/stocking/params`、S5 `/stocking/inbounds`、S7 `/stocking/rules`、S11 `/stocking/advice`、S13 `/stocking/advice/{adviceId}/confirmations`；建议字段 `adviceId/adviceKey/batchId/ruleVersionId/warehouseId/productId/categoryCode/marketCode/adviceType/qtyMin/qtyMax/reorderPoint/score/reasons/assumptions/gaps/signalsSnapshot/dataAsOf/asOfDate/confirmation` 与 `contracts/mappings/seller-profit-stocking.md` §4.5/§6.3 一致；只读 SQL 消费 `analytics.v_seller_stocking_advice_latest` 与 `analytics.v_seller_stocking_confirmation`，授权验证见上；写接口 POST 不纳入 carpai-desk 只读清单；未修改 carpai-desk 仓库，MCP 适配由其侧按本清单实现。
  - 验证命令：`gradlew compileGroovy codenarcMain codenarcTest`、`gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpaisellerstocking" -PportOffset=100`、`node plugins/carpai-erp-bridge/smoke/stocking-backtest.cjs`（需 `SMOKE_ALLOW_WRITES=1`、`OFBIZ_DATABASE_URL`）。

## Task 7: P1c 合规知识库模型、复核与查询

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 0（需先确认首批品类×市场与来源/复核责任人）
- **Description**:
  - 在 OFBiz 新增版本化合规规则实体（如 `CarpaiComplianceRule`）与 REST/servicedef/Groovy/OpenAPI/错误码：首批品类（车联网产品/无人机/无人车成品和配件/纺织产品：布匹、成衣、鞋袜、地毯、窗帘等）× 市场（美国/欧盟/英国/日本/东南亚/中东，按商家选择生效）× 规则类型（认证/税务登记/进口商资质/隐私/标签/HS 税率）、要求、证据清单、估算成本、生效区间、来源链接、来源摘录/检索日期、复核人（商家财务）、状态（DRAFT/PENDING_REVIEW/VERIFIED/EXPIRED）、版本。
  - 实现品类×市场清单查询、缺口与估算成本；只有商家财务复核后的 `VERIFIED` 规则参与强制拦截或成本承诺；未复核/过期/无规则明确提示“待商家财务复核/暂无适用规则”；规则变更保留版本与审计。
  - 首批候选规则仅来自公开网络资料（记录 URL/摘录/检索日期），由商家财务复核；平台侧不伪造官方结论；提供只读查询 API 与契约（`compliance_lookup` 或等价，供 carpai-desk 对接）。
- **Acceptance Criteria Addressed**: AC-D6, AC-D8
- **Test Requirements**:
  - `rule` TR-7.1: 规则匹配单测覆盖品类/市场/生效区间/状态/多规则组合与过期分支。
  - `rule` TR-7.2: 首批每条 VERIFIED 规则具备来源链接、复核人与复核时间；无来源/未复核记录不得标记 VERIFIED。
  - `rule` TR-7.3: 契约一致性校验、错误码登记、secret scan 通过。
- **Completion Evidence (2026-12-27)**:
  - 数据模型与种子：`plugins/carpai-erp/entitydef/entitymodel.xml` 新增 `CarpaiComplianceRule`（`ruleTypeId` 用 `id-long` 兼容 `IMPORTER_QUALIFICATION`）、`CarpaiComplianceEvidence`、`CarpaiComplianceGateCheck`；`plugins/carpai-erp/data/CarpaiComplianceSeedData.xml` 注册为 ext seed reader，提供 22 条公开来源候选规则（5 DRAFT + 17 PENDING_REVIEW，无 VERIFIED；`estimatedCost` 留空待商家财务补充；均带 `sourceUrl/sourceExcerpt/sourceRetrievedDate` 与免责声明），`--load-data readers=seed,seed-initial,ext` 后入库核对 22 条。
  - 服务与契约：`SellerComplianceSupport.groovy`/`SellerComplianceResolver.groovy`/`CarpaiComplianceServices.groovy` 实现 11 个服务（规则列表/详情/创建/提交复核/复核/过期、证据创建/列表、清单查询、门禁检查/检查记录）；`servicedef/seller-compliance-services.xml` 注册（所有 IN 属性 optional，由服务返回信封）；`api/carpai.rest.xml` 追加 9 个 resource；`contracts/openapi/sof-erp-commerce.yaml` 追加全部 compliance 路径与 `SellerComplianceEnvelope`；`contracts/errors/error-codes.md` §2.7 登记 `40428/40912/42253` 并说明未复核/过期/无规则不返回错误码；`contracts/mappings/seller-compliance.md` 冻结数据模型、匹配/门禁口径与验收映射。
  - 状态机与匹配口径：`DRAFT → PENDING_REVIEW → VERIFIED → EXPIRED`，`PENDING_REVIEW → DRAFT` 为 REJECT；VERIFY 要求处于 PENDING_REVIEW 且来源三项齐全，记录 `reviewedBy/reviewedAt/reviewNote`；同 `ruleCode` 多版本按 `effectiveFrom` 最新（并列 `reviewedAt`）为 `VERIFIED_ACTIVE`，旧版本 `SUPERSEDED`；`EXPIRED`/`SCHEDULED` 分支；证据仅 `PROVIDED/ACCEPTED` 满足清单，支持商品级与品类共享（`productId` 空）；仅 `VERIFIED_ACTIVE` 且 `mandatoryFlag=Y` 缺证据进入 `gaps`；成本 `verified` 为可承诺、`reference` 仅未复核参考。
  - 只读视图：`plugins/carpai-erp/sql/analytics/60-seller-compliance.sql` 创建 `analytics.v_seller_compliance_rule`/`v_seller_compliance_evidence`/`v_seller_compliance_gate_check`，仅 `GRANT SELECT ... TO carpai_ro`；冒烟实测 `carpai_ro` 可查 3 个视图，访问 3 张 public 基表均返回 `42501`。
  - Medusa 接入：`modules/ofbiz-adapter/seller-compliance-types.ts`、`client.ts`/`service.ts` 新增 11 个方法；`lib/seller/compliance-proxy.ts`；Admin 路由 9 个（`/admin/growth/compliance/rules`、`rules/[ruleId]`、`submit-review`、`review`、`expire`、`evidence`、`lookup`、`gate/check`、`gate/checks`，写操作记录 `recordErpAdminAudit`）；增长台新增「合规知识库」Tab（规则筛选/列表、提交复核/复核/过期、创建候选规则、清单查询、证据登记、门禁检查与检查记录）。
  - 测试与门禁：OFBiz JUnit `carpaisellercompliance` 4/4 通过（`seededCandidateRulesLookupPendingAndNoVerified`、`ruleLifecycleReviewGovernanceAndValidation`、`lookupMatchingEffectiveVersionEvidenceGapsAndCost`、`gateBlockWarnPassIdempotencyAuditAndListingContext`）；冒烟 `plugins/carpai-erp-bridge/smoke/compliance-smoke.cjs` 实机 **31/31 passed**（候选规则校验/幂等/冲突、提交复核、清单未复核仅参考成本、WARN→BLOCK→PASS→过期 WARN、证据幂等/冲突、审计留痕、种子无 VERIFIED、只读视图与基表拒绝）；Groovy `compileGroovy` 与 `codenarcMain`/`codenarcTest` 通过；Medusa 单测 **244/244**、`tsc --noEmit` 通过、ESLint 0 errors；`check_consistency.py` **CONSISTENCY OK**（104 services / 101 REST refs / 213 Groovy methods / 91 numeric + 8 string codes）；`secret_scan.py` OK。
  - 修复记录：Groovy 响应中 `gaps[].message` 与门禁 `summary` 为 GString，导致 OFBiz Jackson 序列化失败（HTTP 400/500，`AnnotatedTypeBaseImpl`），已统一 `.toString()` 并重启 OFBiz 验证；OFBiz 重启期间与 Gradle 重编译并发导致类解析瞬时失败，已改为编译完成后再重启。
  - 验证命令：`gradlew compileGroovy codenarcMain codenarcTest`、`gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpaisellercompliance" -PportOffset=100`、`node plugins/carpai-erp-bridge/smoke/compliance-smoke.cjs`（需 `SMOKE_ALLOW_WRITES=1`、`OFBIZ_DATABASE_URL`、`NODE_PATH=medusa/node_modules`）。

## Task 8: P1c 合规门禁与合规成本接入

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 7, Task 5
- **Description**:
  - 商品/渠道 Listing 发布预检接入合规清单查询：已复核 VERIFIED 且必需的项缺失时输出阻断/警告与原因；未复核/过期/暂无规则时输出提示性警告并记录“待商家财务复核”，不视为合规通过也不直接阻断；与渠道协同发布预检衔接，不重复实现渠道模型。
  - 合规估算成本接入落地成本/利润瀑布的合规成本项；规则缺失或未复核时按契约降级并提示缺口（未复核估算仅作参考）。
  - 管理端合规规则维护/复核与门禁结果展示、审计留痕。
- **Acceptance Criteria Addressed**: AC-D6, AC-D8
- **Test Requirements**:
  - `rule` TR-8.1: 门禁正/负例（齐全/缺项/未复核/过期）与审计记录验证。
  - `rule` TR-8.2: 合规成本进入利润瀑布的勾稽用例；缺规则降级不猜测。
  - `rule` TR-8.3: 渠道发布预检与既有回归无破坏。
- **Completion Evidence (2026-12-27)**:
  - 利润瀑布合规成本回退：`CarpaiSellerProfitServices.groovy` 在 `COMPLIANCE` 无显式 `CarpaiCostRate` 时按订单行 `marketCode` + 商品 `SELLER_CATEGORY_CODE`/`primaryProductCategoryId` 调用 `SellerComplianceResolver.lookup`：`VERIFIED_ACTIVE` 且有成本/汇率齐全 → `RESOLVED`（`calcMethod=FIXED_PER_UNIT`、`sourceType=COMPLIANCE_RULE`、`sourceRef=ruleCode@version`，计入 `totalCost`/毛利）；缺成本 → `MISSING/COST_MISSING` 进缺口；缺汇率 → `MISSING/FX_RATE_MISSING`；仅未复核候选 → `REFERENCE/UNVERIFIED`（金额仅参考，不计入 `totalCost`、不产生缺口）；无规则或缺品类/市场不生成项。
  - 勾稽用例：JUnit `complianceCostFallsBackToRulesAndDegradesSafely` 验证 VERIFIED 12.50 CNY × 2 → COMPLIANCE 25.00、`totalCost=131.00`、`grossProfit=49.00`、`grossMarginRate=0.272222`；未复核 8.00 CNY × 2 → REFERENCE 16.00、`totalCost=106.00`、无缺口；缺成本 → `INCOMPLETE` + `COST_MISSING`；JPY 缺汇率 → `INCOMPLETE` + `FX_RATE_MISSING`；Task 5 回归 `carpaisellerprofit` **6/6 通过**。
  - 渠道预检接入：`lib/channel-hub/compliance-gate.ts`（上下文解析/门禁调用/故障隔离）接入 `POST /admin/channels/{id}/listings/{listingId}/validate`：`BLOCK` → `422/42242`（`errors[field=compliance]`）并按既有失败语义更新 Listing；`PASS/WARN` → 响应附带 `compliance`；缺市场 → WARN `COMPLIANCE_CONTEXT_MISSING`；OFBiz `42253/40003` → WARN `COMPLIANCE_CONTEXT_INVALID`；其他异常 → WARN `COMPLIANCE_UNAVAILABLE`；提示码登记于 `contracts/errors/error-codes.md` §2.2。
  - 测试与门禁：`seller-compliance-proxy.unit.spec.ts` 10 项（字段白名单/错误映射/上下文解析/缺市场/PASS/WARN/BLOCK/参数非法/不可用降级）；Medusa 全量单测 **244/244**（含 `channel-hub.unit.spec.ts`、`channel-hub-publish.unit.spec.ts` 回归）；`tsc --noEmit` 通过、ESLint 0 errors；冒烟 `compliance-smoke.cjs` 覆盖未复核 WARN → 缺证据 BLOCK → 证据齐全 PASS → 幂等 → 审计 → 过期 WARN，**31/31 passed**；`check_consistency.py` CONSISTENCY OK；`secret_scan.py` OK。
  - 文档：`contracts/mappings/seller-compliance.md` 增补 §3.3 渠道预检接入、§3.4 利润瀑布接入与 §8 Task 8 验收映射。
  - 验证命令：`gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpaisellerprofit" -PportOffset=100`、`npx jest --runInBand --forceExit`（Medusa，`TEST_TYPE=unit`、`NODE_OPTIONS=--experimental-vm-modules`）、`node plugins/carpai-erp-bridge/smoke/compliance-smoke.cjs`。

## Task 9: P2 卖家健康度、激活清单与诊断报告

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 3, Task 5, Task 7
- **Description**:
  - 定义上线激活清单与健康度评分维度/权重/窗口/缺失数据处理（流量、转化、履约、库存、毛利、合规、内容更新）。
  - 计算风险信号（连续无流量/无转化、合规过期、毛利为负、库存呆滞等），生成周度诊断报告与行动清单，支持 JSON/Markdown 导出与下钻；`blocked` 项如实标注。
  - 与 carpai-desk 只读查询接口/报告模板衔接（`seller_health` 或等价契约，MCP 适配由 carpai-desk 侧实现）。
- **Acceptance Criteria Addressed**: AC-D7, AC-D8
- **Test Requirements**:
  - `rule` TR-9.1: 评分与风险信号表驱动单测覆盖缺数/降级/边界。
  - `rule` TR-9.2: 报告生成可重放、导出无敏感明文、下钻可定位到指标/单据。
  - `rule` TR-9.3: 与 carpai-desk 接口核对记录与冒烟/脚本输出。
- **Completion Evidence (2026-12-27)**:
  - 纯函数模块：[lib/seller/health.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/health.ts)（`HEALTH_VERSION=2026-12-27.1`）实现 7 维健康度定义/权重（流量 0.20、转化 0.20、履约 0.15、库存 0.10、毛利 0.20、合规 0.10、内容更新 0.05，合计 1.0）、阈值线性评分（达标 60/目标 100）、缺失/降级/blocked 语义（无分维度不计入加权、`overall.coverage` 暴露覆盖率、`overall.status` 取 ok/degraded/blocked）、19 类风险信号（含 `TRAFFIC_NO_VISITS`、`CONVERSION_NO_ORDERS`、`COMPLIANCE_EXPIRED`、`COMPLIANCE_PENDING_REVIEW`、`MARGIN_NEGATIVE`、`INVENTORY_SLOW_MOVING`、`DATA_SOURCE_BLOCKED` 等）、7 项上线激活清单（`site_basics`/`first_products`/`content_seo`/`payment_logistics`/`compliance_docs`/`first_inquiry`/`first_order`，`blocked` 如实标注）、行动清单（P0/P1/P2 + blocked 状态）、`report_hash=sha256(stableStringify(snapshot))`（不含 `generated_at`/`report_hash`，同 `as_of`+输入可重放）、JSON/Markdown 渲染（八节，仅聚合/业务 ID/下钻路径，无 PII/密钥）。
  - 只读加载：[lib/seller/load-health-input.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/load-health-input.ts) 复用 `loadSellerMetricsInput` 与 P0/P1a/P1c 数据源；合规/备货/利润调用失败标记 `blocked`、商品/支付物流模块失败标记 `blocked`，不伪造数据。
  - Admin 只读 API：`GET /admin/growth/health`、`GET /admin/growth/health/report?format=json|markdown&download=1`（支持 `days=1..90`、`scope_id`、`as_of` 重放；复用错误码 `40003/50001`，无新增错误码）；9000 实例路由已加载（未带管理员会话返回 401，非 404）。
  - 增长台 UI：[growth/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/growth/page.tsx) 新增「卖家健康」Tab（综合得分/覆盖率/维度表/风险信号/行动清单/激活清单/blocked 与缺失数据/JSON 与 Markdown 导出链接）。
  - 契约与 carpai-desk 核对：[contracts/mappings/seller-health.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/seller-health.md) 冻结七维口径、风险编码、激活清单、报告结构、可重放/导出/下钻、`seller_health` 只读契约与 §8 carpai-desk 核对记录；[error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) 新增 §2.8 说明复用既有码。
  - 单测：[seller-health.unit.spec.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/seller-health.unit.spec.ts) **17/17 通过**，覆盖权重、评分边界、全健康 7 维 100/覆盖 1、空数据全 unavailable+overall blocked（不伪造 0）、短窗口不触发连续无流量、OFBiz/模块 blocked、合规待复核/过期/版本取代、库存呆滞/数据不足、负毛利 P0、高退货率、内容过期/仅草稿、重放哈希与 Markdown 确定性、注入 PII/token 不泄漏、下钻路径与契约字段对齐；Medusa 全量单测 **261/261 通过**；改动文件 `tsc --noEmit` 0 错误、ESLint 0 errors；`check_consistency.py` CONSISTENCY OK、`secret_scan.py` OK。
  - 真实只读脚本输出：`npx medusa exec ./src/scripts/verify-seller-health.ts`（`HEALTH_VERIFY_DAYS=7`、`HEALTH_VERIFY_SCOPE_ID=default`、`HEALTH_VERIFY_AS_OF=2026-12-27T12:00:00Z`）**SELLER_HEALTH_VERIFY PASS**：`report_hash=a84bc42b108406e5d3dd27063eb3f6d5f39cdc3fb3c69be9ec8d3b8060a468cd`、`overall={score:100,status:"degraded",coverage:0.05}`（内容维度 6 篇已发布且 SEO 齐全得 100；合规 22 条待商家财务复核→degraded 不给分；流量/转化/履约/毛利因无窗口事实→unavailable；库存因备货规则仍 DRAFT 无建议→unavailable）、风险 `TRAFFIC_NO_VISITS/CONVERSION_NO_ORDERS/COMPLIANCE_PENDING_REVIEW/MARGIN_DATA_MISSING/STOCKING_NO_ADVICE/ACTIVATION_INCOMPLETE`、清单 `site_basics/first_products/content_seo/payment_logistics=done`、`compliance_docs/first_inquiry/first_order=pending`、`missing_data_count=16`、`replay_hash_match=true`、`replay_markdown_match=true`、`pii_free=true`、`contract_fields_ok=true`；未写入任何业务数据。
  - 阻塞说明：带管理员会话的实时 HTTP 冒烟未执行（统一登录收敛导致 emailpass 登录被拒，与 Task 3/4 同一限制）；已通过 `medusa exec` 真实数据脚本与 9000 路由注册探测（401）验证，待统一登录管理员会话可用后补跑 HTTP 层冒烟。
  - 验证命令：`npx jest --runInBand --forceExit`（Medusa，`TEST_TYPE=unit`、`NODE_OPTIONS=--experimental-vm-modules`）、`npx tsc --noEmit`、`npx eslint ...`、`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py`、`python scripts/ci/secret_scan.py`、`npx medusa exec ./src/scripts/verify-seller-health.ts`。

## Task 10: 各阶段独立 Review、问题修复与交付回填

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: 各阶段实现任务
- **Description**:
  - 每个阶段完成后执行独立 Review（契约、安全、数据保护、缺数/降级、幂等、性能、回归），问题修复后回填证据。
  - 汇总各阶段“已实现 / 仅骨架 / 待实施 / blocked”状态，不得把未实施阶段或未配置外部适配器表述为完成。
- **Acceptance Criteria Addressed**: AC-D8
- **Test Requirements**:
  - `rule` TR-10.1: 每阶段有独立评审记录与问题闭环证据；门禁命令输出齐全。
  - `rule` TR-10.2: 最终交付总结逐项区分实现/骨架/待实施/阻塞。
- **Completion Evidence (2026-12-27 晚)**:
  - 独立评审记录：[review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/review.md)，含逐阶段（Task 0–9）结论、独立上下文子代理对抗审计发现（2 P1/2 P2/2 P3）与主代理逐条核实、处置台账、门禁原始结果、TR-10.2 四分类交付清单。总体结论 **🟡 CONDITIONAL PASS（单商户演示/本地）**，无 P0。
  - 评审发现并在本轮闭环的问题：① **P1 复核人冒名**——新增 [review-governance.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/review-governance.ts)，合规复核路由强制以服务端会话 `userLoginId/actorId` 覆盖 body.reviewer，冒名值仅入审计，无会话 403；② **P1 跨 scope 越权第一阶段**——新增 [scope-guard.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/seller/scope-guard.ts) 并接入 metrics/drilldown/thresholds(GET/PUT/DELETE)/health/health-report 共 7 个处理器，`SELLER_SCOPE_PARTY_MAP` 配置后 party 匹配、未知 scope/无主体 fail-closed 并写 `growth.scope_deny` 审计，未配置为单商户模式（与直播 `LIVE_ADMIN_STORE_MAP` 同口径）；③ **P2 死错误码** `40423/40425` 在 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md#L160-L162) 标注预留；④ 前序交接 3 处修复（SSO [controller.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/webapp/sso/WEB-INF/controller.xml#L23-L26) XSD include 顺序、backend [client.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/ofbiz-adapter/client.ts#L182-L203) 换票单飞、storefront [ofbiz-token.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/ofbiz-token.ts) 端点基址兼容）经 tsc/启动实测验证。
  - 新增测试：[seller-review-governance.unit.spec.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/seller-review-governance.unit.spec.ts) 5 项 + [seller-scope-guard.unit.spec.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/seller-scope-guard.unit.spec.ts) 8 项。
  - 本轮实跑门禁：Medusa 全量 jest **21 suites / 274 tests 通过**（基线 261+13）；backend `tsc --noEmit` exit 0；storefront `tsc --noEmit` exit 0；11 个改动文件 ESLint **0 error**；`check_consistency.py` **CONSISTENCY OK**（104/101/213、34 ops、507 fail、91+8 码）；`secret_scan.py` **OK**（740 文件）。
  - 运行时证据：PG17 实查演示工单 **17 work_effort / 17 WEGS(ROU_PROD_TEMPLATE) / 16 近 30 天**，`analytics.v_prod_work_effort` 17 行全有 product_id、完成率 0.90–1.00；OFBiz 22:15 重启 SSO controller **0 process error** 成功加载（1 request）；Basic→`/rest/auth/carpai/token` **200/408ms** 取 JWT（expires_in=1800），Bearer GET `/carpai/compliance/rules` **200 返回 22 条**，无 Token **401**。
  - 如实保留的未闭环/阻塞（详见 review.md §5–§7）：~~**R1（P1，多商户生产前置）** growth 行为表行级 `scope_id` 迁移+谓词下推未做，当前仅入口授权~~ **R1 已于 2026-12-28 全链路闭环**：迁移 `Migration20261228100000` 对 medusa_cn 实跑成功（6 表加列回填 default、3 个 scope 复合唯一索引+6 个查询索引，事务实测跨 scope 同键可写/同 scope 重复 23505 拦截/回滚零残留），写入端公开白名单 `GROWTH_PUBLIC_SCOPE_IDS`+BFF `GROWTH_SCOPE_ID` 强制戳记+订单 metadata scope，查询端 load-input/service/attribution/rfq/overview 全下推，新增 15 个单测，全量 286/286、双 tsc/ESLint/契约/密钥全绿，证据见 [review.md §7](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/review.md)；**剩余仅**带统一登录管理员会话的实时 HTTP 越权冒烟（Task 2/3/4/9 及本轮守卫 403/200/404/40303 端到端实测）仍 **blocked**，解锁需先 `CONVERGE=false` 完成 `/admin/erp/sso/bind` 账号绑定再切 true；~~R2（P2）OFBiz 唯一键并发异常回读+双事务测试~~ **R2 已于 2026-12-28 闭环**：新增 `SellerIdempotencySupport`（23505/1062 分类 + 回滚中止事务 + 回读原语），改造成本费率/合规规则/备货参数/备货确认 4 个创建点（同体 200 `replayed:true`、异体 40910/40911/40912），新增分类器单测与 2 线程闸门并发 JUnit，seller 三套件 16/16 通过，独立 PG 双连接双事务探针实证 23505→25P02→ROLLBACK→回读获胜行→零残留，6 改动文件 CodeNarc 0 违规、契约/密钥复扫通过，证据见 [review.md §8](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/seller-data-decisions/review.md)；**残留**仅为带统一登录会话的真实 HTTP 并发端到端冒烟与生产多实例压测（环境 blocked，非代码缺口）；R3/R4（P3）异常文案/前端外链加固待实施；外部平台/真实流量适配器/carpai-desk MCP 适配保持 blocked/骨架表述，未声称完成。
