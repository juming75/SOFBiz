# SOFBiz 平台级 M3–M7 推进规格（首批：M4 集成与结算闭环）

## Overview

- **Summary**：以 `docs/blueprints/ofbiz-medusa-platform-plan.md` 的 M3–M7 蓝图为总纲，盘点并补齐 SOFBiz 在 B2B 商城、ERP 集成对账、生产与成本、分析 MCP、上线运营五个方向的缺口。本规格同时覆盖 M3–M7 的目标边界，但**首批请求批准实施的可验收切片为 M4：通用订单回写、售后/退货/质量异议双向同步、日对账差异为 0 的可重复证据**。
- **Purpose**：把当前以直播订单为中心的桥接能力泛化为平台级订单/售后/对账闭环，避免“只有直播归因单才创建 OFBiz 订单”“对账只看状态事件”“售后无双向链路”的局部实现被误认为 M4 完成；同时为 M3/M5/M6/M7 建立后续阶段边界，防止一次性大爆炸式改动。
- **Target Users**：
  - 商城买家与 B2B 客户：下单、退换货/质量异议、查看处理状态；
  - 运营/客服：订单同步重试、售后受理、差异核查；
  - 财务/结算人员：日对账、退款/退货核对、差异报告；
  - 工厂/ERP 操作员：在 OFBiz 处理销售订单、退货/索赔、生产与成本；
  - 平台/运维/审计人员：监控、备份恢复、安全与合规证据、诊断下钻。

## Goals

- 建立 M3–M7 的统一现状判断、阶段顺序和验收口径。
- 首批完成 M4 核心交易后链路：
  - 所有 Medusa `order.placed` 订单均进入可靠同步，而不是只有直播归因订单；
  - OFBiz 不可用时不阻断 Medusa 下单，恢复后可自动/手动重试且不重复建单；
  - 退货、退款、换货、质量异议在 Medusa 登记并同步 OFBiz Return/Claim，OFBiz 处理状态可回传；
  - 日对账覆盖订单头/行、金额、退货退款与状态，在隔离可重复数据集上证明差异为 0；
  - 新增接口、错误码、示例、冒烟和 CI/命令证据满足契约优先与独立评审要求。
- 为后续 M3 B2B、M5 生产质量成本、M6 分析 MCP、M7 上线运营保留可执行路线和非目标。

## Non-Goals

- **不在本首批切片中宣称完整实现 M3/M5/M6/M7**：RFQ 复杂审批流、MRP/报工/质检/成本差异模块、carpai-desk 完整 MCP、压测/监控/备份/等保整改体系分别需要独立详细规格与验收。
- 不允许 Medusa 与 OFBiz 运行时直接共享数据库表作为集成通道；跨系统写操作必须走 REST/Webhook/事件或正式适配层。数据库仅可在测试/冒烟中作为只读预言机或本地核验工具。
- 不做生产环境破坏性数据清理、不重置 `medusa_cn`/`ofbiz` 全量历史数据、不提交真实密钥或生产凭据。
- 不用文档、Mock、静态页面或 OFBiz 原生模块“存在”代替 SOFBiz 增量链路的端到端验证。
- 不替换 OFBiz 原生 Manufacturing/Order/Accounting 能力；优先复用原生实体与服务，只在缺口处增加 Carpai 契约、编排、投影和运营界面。
- 不在未取得外部 `carpai-desk` 仓库或真实 MCP endpoint/Key 前，假定其代码可修改或服务已可用。

## Background & Context

### 蓝图硬要求

蓝图在里程碑表中明确：

- M3：Medusa B2B Starter + 4 店铺 + 行业工具，验收为“4 店混购、一次支付、按店拆单”，见 [ofbiz-medusa-platform-plan.md#L149-L158](file:///d:/studying/Carpfamily/SOFBiz/docs/blueprints/ofbiz-medusa-platform-plan.md#L149-L158)。
- M4：商品/库存/价格/订单/售后同步 + 对账，交付接口契约、同步任务、对账报表，验收为“订单回写成功率 100%；日对账差异 0”，见 [ofbiz-medusa-platform-plan.md#L154-L156](file:///d:/studying/Carpfamily/SOFBiz/docs/blueprints/ofbiz-medusa-platform-plan.md#L154-L156)。
- M5：工单、MRP、报工、成本核算，验收为“3 个 MTO 场景跑通；成本差异可解释”。
- M6：carpai-desk MCP + 指标 + 健康度，验收为“6 维指标可查；诊断可下钻到单据”。
- M7：合规、监控、备份、压测，验收为“关键链路压测通过；备份可恢复”。

数据归属与硬规则要求：报价/合同、订单、售后/质量异议、结算分别有权威方、同步方向和幂等键；Medusa 不写库存、不记总账；所有写接口必须幂等且有对账兜底，见 [ofbiz-medusa-platform-plan.md#L173-L188](file:///d:/studying/Carpfamily/SOFBiz/docs/blueprints/ofbiz-medusa-platform-plan.md#L173-L188)。

M6 原规划的 `medusa_query`、`platform_metrics` 当前状态为“计划”，六维健康度需支持异常清单、归因下钻和自然语言诊断报告，见 [ofbiz-medusa-platform-plan.md#L194-L216](file:///d:/studying/Carpfamily/SOFBiz/docs/blueprints/ofbiz-medusa-platform-plan.md#L194-L216)。

### 仓库现状（2026-12-26 只读盘点）

#### 已有可复用基础

- 契约层已有商品、库存、价格、订单创建和 OFBiz→Medusa 状态回传五个端点，见 [sof-erp-commerce.yaml#L53-L231](file:///d:/studying/Carpfamily/SOFBiz/contracts/openapi/sof-erp-commerce.yaml#L53-L231)；对象权威方、幂等键和字段映射见 [core-objects.md#L8-L120](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md#L8-L120)。
- 直播订单已实现“先归因；OFBiz 订单不存在时用 Medusa 快照创建 OFBiz 订单；再归因”的桥接，见 [live-attribution-bridge.ts#L66-L96](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-attribution-bridge.ts#L66-L96)；其中 OFBiz `externalId varchar(20)` 的确定性短键方案见 [live-attribution-bridge.ts#L98-L115](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-attribution-bridge.ts#L98-L115)。
- Medusa 后端已有 OFBiz 适配器、订单状态事件模型和管理端对账只读接口；当前对账覆盖 `missing_writeback`、`status_mismatch`、`orphan_event`，见 [reconciliation/route.ts#L21-L107](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/ofbiz/reconciliation/route.ts#L21-L107)。
- 商品/库存/价格定时同步任务已存在，但只同步 OFBiz 商品目录、ATP 快照和价格，不处理订单/售后，见 [ofbiz-sync.ts#L19-L99](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/jobs/ofbiz-sync.ts#L19-L99)。
- M3 已有店铺与结算数据骨架：`store_profile`、`order_store_split`、`settlement_statement`，但当前只看到模块注册和模型，未见下单拆单/结算工作流消费，见 [store-profile.ts#L7-L16](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/store-profile/models/store-profile.ts#L7-L16)、[order-store-split.ts#L7-L20](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/order-store-split.ts#L7-L20)、[settlement-statement.ts#L6-L18](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/settlement-statement.ts#L6-L18)。
- Storefront 已有四行业介绍和普通商品/购物车/结账/账户订单页面，但行业选型报价、RFQ、审批、账期、批量加购、多店拆单 UI/API 未见闭环，见 [industries.ts#L1-L38](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/industries.ts#L1-L38)。
- OFBiz 原生 Manufacturing/Order/Accounting 模块存在（如 MRP、ProductionRun、OrderReturn 相关屏幕/服务），M2 已在 `plugins/carpai-erp` 中跑通四业态样例，但 MRP、报工、质检、成本差异尚未形成 SOFBiz 模块和验收链路。
- M7 已有 main 分支质量门禁、契约检查、密钥扫描、TS 检查和 OFBiz 编译工作流，见 [sofbiz-ci.yml#L1-L96](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/sofbiz-ci.yml#L1-L96)；已有只读审计报告和等保/安全设计文档，但压测、监控告警、备份恢复演练和等保落地证据仍不足，见 [2026-12-25-sofbiz.md#L35-L47](file:///d:/studying/Carpfamily/SOFBiz/docs/audit/2026-12-25-sofbiz.md#L35-L47)。

#### 已确认缺口

- `src/subscribers` 下当前仅见直播订单归因订阅器；没有面向全部 `order.placed` 的通用订单同步订阅器，也没有退货/退款/换货/质量异议订阅器。
- 直播桥接中的 Medusa 订单快照→OFBiz 订单创建逻辑尚未泛化为所有订单复用的应用服务。
- 现有对账接口主要核对 metadata 与状态事件，未核对订单行、金额、退款/退货，也未持久化日对账报告或证明“差异为 0”。
- 未发现售后/退货/质量异议的 Medusa 自定义模块、Store/Admin API、OFBiz 契约端点、回调或双向状态机。
- 未发现本仓内可运行的 `medusa_query`、`platform_metrics` MCP server 或六维诊断报告实现；外部 `carpai-desk` 仓不在当前工作区。
- 未发现成体系的 k6/Locust/JMeter 压测脚本、Prometheus/Grafana/alert 配置、PG/OFBiz/Medusa 备份恢复脚本与演练记录。

## Assumptions

> 用户跳过了澄清问题；以下采用推荐默认值形成待审批方案。若用户在审批时修改，本规格应回到 Specify 阶段调整后再进入实施。

- **A1 首批切片**：优先实施 M4 集成与结算闭环，因为现有订单桥接、OFBiz 契约、状态回调、适配器和冒烟基础设施复用度最高。
- **A2 规格粒度**：本目录保存 M3–M7 总规格与阶段路线；`tasks.md` 先展开 M4 的原子任务，M3/M5/M6/M7 仅登记后续阶段门禁，不在本轮直接编码。
- **A3 对账零差异口径**：使用隔离、可重复执行的演示/集成数据集与参数化冒烟脚本证明“日对账差异为 0”；不承诺未治理的本地/生产历史脏数据自动为 0。
- **A4 M6 落点**：M6 启动时优先在本仓新增受限只读 MCP/查询服务；若审批时明确 `carpai-desk` 外部仓将承载 MCP，则本仓只交付查询 API、指标字典和诊断数据契约。
- **A5 售后主数据**：遵循蓝图 [core-objects.md#L56-L67](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md#L56-L67)：Medusa 负责登记渠道售后请求，OFBiz 负责 Return/Claim 执行与 ERP 状态；双向事件均需幂等。
- **A6 本地环境**：沿用本机 PostgreSQL 17 portable、Redis、OFBiz 8089、Medusa 9000、Storefront 8123/8126；不重复启动仍在运行的后台命令，实施前先通过端口/健康检查确认现役进程。

## Functional Requirements

### M3 B2B 商城（目标态，后续独立切片）

- **FR-M3-1**：支持客户/企业资料、账期、信用额度、开票信息与客户等级价；下单时进行信用/账期可用性校验，超额或过期进入审批/人工处理。
- **FR-M3-2**：支持报价单/RFQ 创建、明细、有效期、审批、接受后转订单；报价快照价格在下单时不可被静默篡改。
- **FR-M3-3**：支持批量加购、Excel/文本批量导入、按行业参数选型与四行业报价工具；行业计算规则需有测试夹具。
- **FR-M3-4**：购物车/结账支持多店铺商品混购、一次支付、按店铺生成 `order_store_split` 与 OFBiz 门店/库存归属；支付总额与拆单金额合计必须一致。
- **FR-M3-5**：Storefront 提供 RFQ/报价、审批状态、账期、批量采购和多店拆单详情的可用界面，而非仅静态行业介绍。

### M4 集成与结算（本首批实施范围）

- **FR-M4-1**：所有 Medusa `order.placed` 订单必须进入统一 ERP 订单同步状态机（`pending`、`synced`、`failed`，可含 `retry_scheduled`），直播归因只作为订单同步成功后的附加动作。
- **FR-M4-2**：同步服务必须复用统一的 Medusa 订单快照映射、OFBiz 短键、商品映射、金额/地址/行项转换，保证直播订单与普通订单同口径，不产生两套订单创建逻辑。
- **FR-M4-3**：OFBiz 不可用、超时或返回可重试错误时，Medusa 下单仍成功；同步记录保留错误和重试次数，管理端可手动 retry，定时任务可自动补偿。
- **FR-M4-4**：OFBiz 订单创建必须以 `channelOrderId`/短键和 `Idempotency-Key` 幂等；重复事件、重复订阅器执行、管理端重复重试不得创建多个 OFBiz 订单。
- **FR-M4-5**：支持 Medusa 退货、退款、换货、质量异议申请的登记、查询、撤销/补充（按最小状态机）和管理端处理；售后单保留原始订单、行项、数量、金额、原因和证据元数据。
- **FR-M4-6**：Medusa 售后请求通过契约 API 推送 OFBiz；优先复用 OFBiz 原生 `ReturnHeader/ReturnItem` 等模型，若质量异议无法由原生 Return 语义承载，再新增最小 Carpai Claim/Quality Case 实体并明确与 Return 的关联。
- **FR-M4-7**：OFBiz 售后受理、收货、检验、退款/拒绝等状态通过 HMAC Webhook 回传 Medusa；Webhook 必须验签、幂等、可重放，并处理重复和乱序事件。
- **FR-M4-8**：日对账必须覆盖订单数、订单行数量/金额、退款/退货金额与状态、OFBiz 订单映射、同步失败/孤儿事件，并输出可持久化、可查询的报告和差异明细。
- **FR-M4-9**：对账报告必须区分 `missing_order_sync`、`duplicate_erp_order`、`amount_mismatch`、`line_mismatch`、`missing_after_sale`、`refund_mismatch`、`status_mismatch`、`orphan_event` 等类型；每条差异可下钻到 Medusa 订单/售后单、OFBiz orderId/returnId 和同步事件。
- **FR-M4-10**：提供参数化平台集成冒烟脚本与 CI/可重复命令，使用隔离演示数据覆盖普通订单、直播回归订单、退货/退款/质量异议、故障恢复重试和日对账零差异。
- **FR-M4-11**：新增/变更 OFBiz REST、servicedef、Groovy、OpenAPI、错误码、示例时必须通过四方一致性校验；Medusa 侧字符串错误码也必须登记或在契约中声明独立域。
- **FR-M4-12**：管理端至少提供订单同步、售后同步、对账报告/差异的列表、详情和重试入口；关键状态和失败原因可由运营直接定位，不要求本批次完成复杂财务结算单推送。

### M5 生产与成本（目标态，后续独立切片）

- **FR-M5-1**：盘点并启用 OFBiz 原生 MRP、Production Run、Work Effort、Quality/Return、Cost 模块能力，优先通过配置/服务编排扩展而非重造 ERP。
- **FR-M5-2**：支持至少 3 个 MTO 场景（建议纸箱定制、线缆定尺/铜价、传感器标定或钢材加工中选择已有 M2 基础最好的三个）跑通销售订单→MRP/缺料→工单/派工→报工→质检→入库/发运。
- **FR-M5-3**：归集材料、人工、制造费用、外协/质量成本，比较标准成本与实际成本，输出材料价差、工时差异、费用差异和可追溯单据。
- **FR-M5-4**：生产/成本结果通过只读 API 或 MCP 暴露给 M6 诊断，不允许 Medusa 直接写入生产/成本账。

### M6 分析接入（目标态，后续独立切片）

- **FR-M6-1**：提供受限只读 `medusa_query` 能力，支持订单、客户、商品、售后、同步/对账等白名单查询，不接受原始 SQL，不返回密钥/支付敏感明文。
- **FR-M6-2**：提供 `platform_metrics` 语义层和指标字典，至少覆盖蓝图五类指标域，并落地六维健康度：交易履约、商品库存、采购供应、生产质量、成本财务、集成与平台可靠性。
- **FR-M6-3**：健康度评分必须有明确权重、阈值、数据窗口、缺失数据处理和评分解释；不能只给一个无来源总分。
- **FR-M6-4**：诊断报告支持从异常指标下钻到订单、售后、OFBiz 单据、同步事件或对账差异，并给出证据链接/查询编号；报告可导出 JSON/Markdown。

### M7 上线运营（目标态，后续独立切片）

- **FR-M7-1**：建立关键链路压测（商品/价格查询、加购/结账、订单 Webhook、同步/对账），输出并发、P95/P99、错误率、资源水位和容量建议。
- **FR-M7-2**：建立应用、PostgreSQL、Redis、OFBiz、Medusa、Webhook 与同步任务的监控指标、日志聚合和告警规则，明确告警接收与处置 runbook。
- **FR-M7-3**：建立 PostgreSQL、OFBiz 配置/自定义数据、Medusa 配置/上传资产的备份与恢复演练，记录 RPO/RTO、恢复步骤和校验结果。
- **FR-M7-4**：依据已有审计报告和等保三级参考清单完成差距整改、密钥治理、最小权限、审计日志、限流、漏洞扫描、备份加密和制度/运维证据包。

## Non-Functional Requirements

- **NFR-1 幂等与一致性**：所有跨系统写接口必须支持幂等键；至少一次投递 + 幂等消费；同一 Medusa 订单/售后单重复同步不得产生重复 ERP 单据。
- **NFR-2 故障隔离**：OFBiz 或 Webhook 故障不得导致 Medusa 下单/售后登记主事务回滚；失败必须落为可观测、可重试状态。
- **NFR-3 可验证性**：每个 M4 验收项必须有自动化测试、冒烟断言、API/DB 只读证据或可重放脚本；不接受仅人工截图或“代码已写”作为完成证据。
- **NFR-4 性能基线**：日对账接口在本地 1,000 订单量级、每单至多 1 条售后和若干事件时应在 30 秒内返回或生成报告；超时需改为分页/异步任务，不得在管理端请求中无界扫描。
- **NFR-5 安全与信任边界**：OFBiz REST 使用认证/服务令牌，Webhook 使用 HMAC 与时间戳/重放保护；日志和报告不得输出密码、JWT、支付密钥或完整敏感地址。
- **NFR-6 可维护性**：订单映射、同步状态、对账差异计算、OFBiz 客户端和路由分层放置；避免继续扩大单文件 Groovy/React 巨型实现；新增核心逻辑应可单元测试。
- **NFR-7 契约与变更联动**：OpenAPI、REST 资源、servicedef、Groovy 服务、错误码注册表、示例和 Medusa 客户端类型必须同批更新；修改 OFBiz 切片后运行契约一致性检查。
- **NFR-8 环境可重放**：所有脚本通过环境变量接收地址和凭据，不内置密码；本地、CI 和未来生产使用同一套契约与冒烟入口，仅环境变量和写入许可不同。
- **NFR-9 数据保护**：测试优先使用合成订单和脱敏数据；冒烟写操作必须由显式 `SMOKE_ALLOW_WRITES=1` 或同等开关保护，禁止对未确认生产环境执行写测试。

## Constraints

- **Technical**：
  - OFBiz trunk/JDK 25、Gradle 9.9.1、PostgreSQL 17、Redis/Memurai、Medusa 2.23.1、Node 22。
  - OFBiz 核心 `OrderHeader.externalId`/`OrderItem.externalId` 为 varchar(20)，长 Medusa ID 必须继续使用确定性短键。
  - OFBiz `StatusType.statusTypeId`、`EnumerationType.enumTypeId` 主键长度仅 20，新增状态/枚举 ID 必须短且稳定。
  - Groovy `GenericEntity` 仅使用 `set(name, value)`；IN/组合查询使用 `EntityCondition.makeCondition`。
  - Medusa 业务写操作应优先使用 core-flows/workflow 与模块服务；自定义模块变更需生成并提交 migration。
  - Windows PowerShell 5 不支持 `&&`/`||`，验证命令需使用 PowerShell 兼容写法或 `node` 脚本。
- **Business**：
  - Medusa 是渠道订单/售后登记和结算编排方；OFBiz 是 ERP 订单执行、库存硬扣减、退货收货、发票/成本/总账权威方。
  - 四行业深度工具、账期/信用和复杂审批属于 M3 独立切片，本批不得用静态文案冒充。
  - 等保三级落地包含制度、运维和组织证据，不全是代码任务；代码整改不能替代测评/备案/制度签发。
- **Dependencies**：
  - 本地 OFBiz、Medusa、PostgreSQL、Redis 可用；若服务不可用，相关真实链路验收可标记 blocked，但静态检查、单元测试和契约校验仍须完成。
  - M5 依赖 OFBiz 原生制造/成本模块配置与演示数据；M6 依赖指标口径和（可选）carpai-desk 仓；M7 依赖部署目标、备份位置和告警通道决策。

## Acceptance Criteria

### AC-1：全部 Medusa 订单进入可靠同步状态机

- **Type**: `rule`
- **Given**：Medusa 中存在普通订单与直播订单，且 OFBiz 可用或按测试安排先停机后恢复。
- **When**：触发 `order.placed`，并在失败后执行自动/手动重试。
- **Then**：每个 Medusa 订单恰有一条同步主记录和一个 OFBiz 销售订单；成功后回写 `ofbiz_order_id`/同步状态；重复事件和重复重试不创建重复订单；OFBiz 停机不影响 Medusa 订单成立。
- **Pass Condition**：集成/冒烟脚本断言普通订单和直播订单均 `synced`，OFBiz 按幂等键查询订单数为 1，故障注入订单恢复后重试成功。
- **Evidence**：同步记录表/API 输出、OFBiz 订单查询结果、冒烟日志、自动化测试或可重放脚本输出。

### AC-2：售后/退货/质量异议双向同步闭环

- **Type**: `rule`
- **Given**：一个已同步到 OFBiz 的 Medusa 订单及其订单行。
- **When**：在 Medusa 创建退货、退款和质量异议请求，并推送 OFBiz；随后 OFBiz 发送受理/拒绝/收货/退款状态 Webhook。
- **Then**：OFBiz 生成对应 Return/Claim 单据且幂等；Medusa 售后单状态、OFBiz 单号和处理结果正确更新；重复/乱序 Webhook 不破坏最终状态；验签失败被拒绝。
- **Pass Condition**：三类售后场景至少各有一个可重放用例通过，重复推送不产生重复 OFBiz 单据，非法签名返回 401。
- **Evidence**：售后 API 响应、OFBiz Return/Claim 查询、Webhook 事件表、冒烟断言和契约示例。

### AC-3：隔离数据集日对账差异为 0

- **Type**: `rule`
- **Given**：同一对账窗口内由可重复种子/冒烟创建普通订单、直播订单、退货、退款和质量异议，且所有同步与 Webhook 均达到终态。
- **When**：运行日对账任务或管理端对账 API。
- **Then**：订单头/行、金额、退货退款、状态和事件全部匹配，报告 `issues=0`、`summary={}` 或等价零差异结果；人为注入一条金额/状态/缺单差异时，报告必须能检出并给出可下钻明细。
- **Pass Condition**：零差异数据集报告通过；差异注入用例证明报告不是恒返回成功；测试结束可清理或使用独立前缀隔离数据。
- **Evidence**：持久化/导出的对账报告 JSON、冒烟断言、差异注入前后对比、数据库只读核验记录。

### AC-4：契约、服务与错误码四方一致

- **Type**: `rule`
- **Given**：本切片新增或修改 OpenAPI、REST XML、servicedef、Groovy 服务、错误码和 Medusa 客户端类型。
- **When**：运行契约一致性检查、OpenAPI lint、Medusa/Storefront TypeScript 检查和相关单元测试。
- **Then**：所有新增端点在 OpenAPI、REST、servicedef、Groovy 中一致，错误码已登记，示例可解析，类型检查通过。
- **Pass Condition**：`check_consistency.py` 退出码 0；OpenAPI lint 无 error；`tsc --noEmit`/必要的 Storefront typecheck 通过；新增差异计算/短键/状态机单元测试通过。
- **Evidence**：CI 运行号或本地命令输出、修改文件清单、测试报告。

### AC-5：运营可重试、可查询、可审计

- **Type**: `rule`
- **Given**：存在同步失败、售后处理中和对账差异记录。
- **When**：运营打开管理端集成/对账页面或调用 Admin API。
- **Then**：可按订单号、售后单号、状态、时间窗口筛选，查看错误原因、OFBiz 单据号、重试次数/时间，并执行有权限控制的重试；关键操作留下日志或审计记录。
- **Pass Condition**：管理端 API/页面完成列表→详情→重试→刷新状态的闭环；失败原因可定位，不泄露密钥。
- **Evidence**：浏览器走查记录/截图或 API 脚本、管理端页面代码、操作日志。

### AC-6：安全边界和数据归属不被破坏

- **Type**: `rule`
- **Given**：Medusa 与 OFBiz 两侧服务、Webhook 和管理端接口均可访问。
- **When**：审查集成代码并执行未认证/错误签名/跨店或越权访问用例。
- **Then**：Medusa 运行时不直连 OFBiz 数据库写 ERP 单据；OFBiz 不直连 Medusa 数据库写订单/售后；Webhook 验签和管理端鉴权生效；敏感字段不进入日志和对账报告。
- **Pass Condition**：代码搜索未发现运行时跨库写；负向安全用例返回 401/403；报告/日志检查无密码、JWT 或完整密钥。
- **Evidence**：代码审查记录、负向测试输出、密钥扫描结果。

### AC-7：直播与既有契约能力无回归

- **Type**: `rule`
- **Given**：现役直播冒烟和既有 OFBiz 契约冒烟覆盖直播下单、归因、重试、计数对账和商品/库存/价格接口。
- **When**：完成通用订单同步重构和 M4 新增功能。
- **Then**：直播订单仍走同一订单创建口径并保留直播属性；既有 24 项直播冒烟或其等效 CI 子集通过；商品/库存/价格/状态回调契约不发生未批准破坏。
- **Pass Condition**：直播相关冒烟/CI 通过；如本地环境受限，必须记录 blocked 原因并运行可在当前环境执行的契约/单元测试，不得伪造通过。
- **Evidence**：冒烟输出、CI 链接、失败/阻塞说明和后续补跑条件。

### AC-8：实现与验证的工程质量

- **Type**: `rubric`
- **Dimension**：小步可回滚、函数级契约、机器验证、对抗性证据、缺陷闭环和可读性。
- **Scale**: 1-5
- **Anchors**：1 = 大爆炸改动、无测试、证据仅自述；3 = 主路径有测试和脚本，但失败/边界/回归证据不完整；5 = 切片清晰、测试分层、故障注入/幂等/安全负例齐备、证据可重放、独立 Review 问题闭环。
- **Pass Threshold**: >= 4
- **Evidence**：任务提交/变更切片、单元/集成/冒烟证据、独立 `review.md`、问题修复与回归记录。

### AC-9：M3/M5/M6/M7 后续阶段不被误报为完成

- **Type**: `rule`
- **Given**：M4 首批切片完成并通过独立评审。
- **When**：向用户汇报 M3–M7 状态。
- **Then**：仅宣称 M4 本规格范围内完成；M3/M5/M6/M7 保留明确 backlog、阻塞项和后续规格门禁；已有模型、原生模块、文档或样例只能表述为“基础/骨架/设计”，不得表述为完整交付。
- **Pass Condition**：`tasks.md` 中后续阶段状态和证据边界清楚，最终总结逐项区分“已实现/仅骨架/待实施/被环境阻塞”。
- **Evidence**：批准后的 spec/tasks、独立 Review、最终交付总结。

## Open Questions

- [ ] 用户是否批准“总规格 + 首批 M4”以及默认的 M4 范围？若希望首批改为 M3/M5/M6/M7，应调整本规格或另立规格。
- [ ] 日对账“差异 0”是否接受隔离合成数据集口径？是否需要随后对当前本地全量库跑一次差异体检并单独治理历史数据？
- [ ] 售后质量异议在 OFBiz 中优先映射为原生 Return/Claim，还是允许新增 `CarpaiQualityDispute` 最小实体？该决策在 T1 核对 OFBiz 数据模型后提交实现时确认。
- [ ] M6 的 MCP server 最终落在本仓还是外部 `carpai-desk` 仓？这会影响 M6 阶段目录和部署方式。
- [ ] M7 的压测目标吞吐、备份位置、告警通道和等保测评机构/范围尚未提供；在 M7 规格前需用户/运维确认。
