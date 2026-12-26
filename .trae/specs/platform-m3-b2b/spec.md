# M3-A 多店混购、一次支付与按店拆单规格

## Overview

- **Summary**：本规格是平台级蓝图 M3「商城 MVP / B2B」的第一个可独立验收垂直切片，聚焦蓝图明确验收口径中的 **4 店铺商品混购、购物车一次结算支付、同一 Medusa 订单按店铺生成拆单行，并按店铺归属创建/重试 OFBiz 销售订单**。
- **Purpose**：把当前只有表结构和默认单店订单同步的 `store_profile`、`order_store_split` 骨架，补成可测试、可演示、可审计的交易闭环；同时不把 RFQ、账期信用、审批、批量导入、行业报价器等更大的 B2B 能力误报为本切片已完成。
- **Target Users**：
  - 买家：在一个购物车中购买纸箱、线缆、传感器、钢材四类店铺商品，一次支付并按店铺查看订单拆分；
  - 运营/客服：查看订单对应的店铺拆单、金额合计、OFBiz 单号和同步失败原因，执行幂等重试；
  - 财务/结算人员：获得订单级店铺拆单金额快照，为后续周期结算单和 OFBiz 应付/内部结算提供依据；
  - ERP/仓储人员：在 OFBiz 中按店铺 `ProductStore`、`Facility` 和销售订单处理履约。

## Goals

- 建立四个稳定的演示店铺档案及其 OFBiz 店铺/仓库映射。
- 支持同一购物车包含多个店铺商品，仍只进行一次结账和一次支付会话。
- 订单成立后生成幂等的 `order_store_split` 拆单记录，商品行、金额、税额、运费、折扣和应付金额可追溯。
- 多店订单按店铺创建一张或多张 OFBiz 销售订单；单店订单保持 M4 已验证的一订单一口径和短键兼容。
- 订单同步、售后路由、管理端查询/重试、Storefront 购物车/结账/订单页能够消费拆单结果。
- 提供纯 HTTP/API 可重放冒烟、单元测试、类型检查、构建和必要 CI 证据。

## Non-Goals

- **不实现完整 M3 B2B**：RFQ/报价单、审批流、客户账期、信用额度、开票资质、Excel/文本批量导入、四行业参数报价器、阶梯价展示和促销分摊规则，均留待后续 M3-B/M3-C 独立规格。
- **不拆成多个 Medusa 订单或多次支付**：本切片坚持“一个 Medusa 订单 + 一次支付 + N 条店铺拆单记录 + N 张按店 OFBiz 销售订单”的逻辑拆单模型。
- **不生成最终周期结算单或实际付款**：本切片只固化订单级拆单/应付快照；`settlement_statement` 汇总、佣金规则、平台/供应商补贴清算和 OFBiz 应付发票在后续结算切片实现。
- **不实现租户自助入驻**：四个店铺由种子/迁移数据维护；店铺管理 UI、权限和自助开通不在本切片。
- **不改造 OFBiz 原生订单模型**：优先复用 `ProductStore`、`Facility`、`OrderHeader`、`OrderItem`；仅允许新增种子数据和必要的 Medusa 投影/字段，不做 OFBiz 核心表结构破坏性修改。
- **不承诺历史脏数据自动修复**：已有未标记 `store_code` 的订单按默认店铺兼容；历史多店混合订单是否补拆，需要单独数据治理脚本和备份确认。
- 不提交 `.env`、真实密钥、本机运行日志或未经脱敏的客户数据。

## Background & Context

### 蓝图要求

蓝图将 M3 定义为“Medusa B2B Starter + 4 店铺 + 行业工具”，验收标准为 **4 店混购、一次支付、按店拆单**，见 [ofbiz-medusa-platform-plan.md#L149-L158](file:///d:/studying/Carpfamily/SOFBiz/docs/blueprints/ofbiz-medusa-platform-plan.md#L149-L158)。数据归属要求报价/合同、订单、结算分别有权威方、同步方向和幂等键，见 [ofbiz-medusa-platform-plan.md#L173-L188](file:///d:/studying/Carpfamily/SOFBiz/docs/blueprints/ofbiz-medusa-platform-plan.md#L173-L188)。

### 已确认可复用基础

- 店铺档案模型 [store-profile.ts#L7-L16](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/store-profile/models/store-profile.ts#L7-L16) 已有 `code`、`name`、`ofbiz_party_id`、`ofbiz_facility_id`、`sales_channel_id`，但缺少显式 OFBiz `ProductStore` 映射和业务消费。
- 订单拆单模型 [order-store-split.ts#L7-L19](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/order-store-split.ts#L7-L19) 已有 `order_id`、`store_code`、金额、退款、状态和 `metadata`，但没有 `(order_id, store_code)` 幂等约束、商品行集合、渠道订单键、OFBiz 订单号或同步状态。
- 结算模块服务目前只是 MedusaService 自动 CRUD，见 [service.ts#L1-L10](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/service.ts#L1-L10)；没有拆单生成工作流或订阅器。
- M4 已建立全局 `order.placed` → OFBiz 订单同步，见 [ofbiz-order-sync.ts#L9-L33](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/subscribers/ofbiz-order-sync.ts#L9-L33)，但订单请求固定使用默认 `storeId=9000`，见 [erp-order-sync.ts#L193-L222](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts#L193-L222)。
- `erp_order_sync` 当前以 `order_id` 唯一并只保存一个 `ofbiz_order_id`，见 [erp-order-sync.ts 模型#L7-L19](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/models/erp-order-sync.ts#L7-L19) 和 [erp-order-sync.ts#L250-L297](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/erp-order-sync.ts#L250-L297)；多店拆单需要子级状态或等效投影。
- Storefront 已支持单购物车完整结账，服务端动作依次更新地址、配送、支付会话并调用 `cart.complete`，见 [actions.ts#L172-L223](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/actions.ts#L172-L223)；结账页尚无按店铺分组和拆单预览，见 [checkout/page.tsx#L81-L260](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/checkout/page.tsx#L81-L260)。
- 行业能力目前是静态文案，见 [industries.ts#L9-L38](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/industries.ts#L9-L38)，本切片只把四个行业对应到四个演示店铺，不实现行业报价器。
- OFBiz M2 种子已有四个行业成品仓，见 [CarpaiErpSeedData.xml#L77-L84](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiErpSeedData.xml#L77-L84)，但渠道店铺当前只有 `9000`，见 [CarpaiErpSeedData.xml#L509-L511](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiErpSeedData.xml#L509-L511)。
- OFBiz 建单服务已校验 `ProductStore` 并把 `storeId` 写入 `OrderHeader.productStoreId`，见 [CarpaiBridgeServices.groovy#L268-L360](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy#L268-L360)，因此本切片原则上不需要改变 OFBiz 建单契约。
- M4 已有可复用的纯 HTTP 冒烟骨架、管理员登录、完整结账、轮询和脱敏输出，见 [platform-m4-smoke.cjs#L1-L49](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/platform-m4-smoke.cjs#L1-L49)。

### 当前工作区基线注意事项

- 开始实施前必须重新执行 `git status -sb`、`git fetch origin main` 和 `git rev-parse HEAD/origin/main`。上一阶段推送完成后，工作区又出现直播规格文档修改和根目录运行日志；这些可能来自并发会话或运行过程，不得在 M3 提交中盲目暂存、覆盖或回滚。
- 根目录 `medusa-m4-*.log`、`ofbiz-m4-*.log`、`medusa-run.log`、`ofbiz-direct-run.log` 等仍按上一轮用户选择保持本地未跟踪，不属于 M3 交付物。
- 本地 OFBiz 8089 在上下文压缩前状态不稳定；真实 E2E 前必须重新做端口和健康检查。服务不可用时，单元测试、类型检查、迁移/SQL 审查和静态契约检查仍须完成，真实冒烟记录为 blocked，不得伪造通过。

## Assumptions

- **A1 切片选择**：M3-A 优先于 RFQ、M5、M6、M7，因为 M4 订单/售后/对账闭环已稳定，且多店拆单是蓝图 M3 的明确验收项和后续结算、行业报价、按店履约的前置。
- **A2 拆单模型**：使用逻辑拆单而非多个 Medusa Order；客户支付总额仍是一个购物车/支付集合/订单总额。
- **A3 OFBiz 建单粒度**：单店订单保持一张 OFBiz 订单和现有 `M` 前缀短键；多店订单按店铺生成多张 OFBiz 订单，每店使用由 Medusa 订单 ID + 店铺 code 派生的 20 字符内确定性短键。
- **A4 店铺来源**：商品通过 `product.metadata.store_code` 或 `variant.product.metadata.store_code` 标记归属；订单行快照 metadata 优先。缺失时使用激活的默认店铺；标记了未知或停用店铺时同步失败并进入可重试错误，不静默猜测。
- **A5 金额口径**：店铺应付金额按订单行金额与订单级运费/税/折扣的确定性分摊计算，采用最小货币单位最大余额法处理舍入；所有店铺 `payable_amount` 之和必须等于 Medusa 订单 `total`。
- **A6 售后边界**：一张售后申请在本切片中只能包含同一店铺的商品行；跨店退货请分店铺提交。售后单的 `channel_order_id` 必须路由到对应店铺的拆单/OFBiz 订单。
- **A7 演示数据**：四个店铺 code 建议冻结为 `carton`、`cable`、`sensor`、`steel`；对应 OFBiz ProductStore ID 使用短 ID `M3_CTN`、`M3_CBL`、`M3_SEN`、`M3_STL`，分别映射到既有四个成品仓。最终命名在 T1 契约核对时可调整，但必须写入契约和种子，不得在代码中散落魔法字符串。
- **A8 验证环境**：沿用本机 PostgreSQL 17、Redis、Medusa 9000、OFBiz 8089、Storefront；写型冒烟必须由 `SMOKE_ALLOW_WRITES=1` 保护，CI 只在一次性 runner 或显式配置的联调环境执行。

## Functional Requirements

### FR-M3A-1：店铺主数据与商品归属

- 系统必须提供四个激活的演示店铺档案，每个档案包含稳定 `code`、名称、OFBiz `productStoreId`、OFBiz `facilityId`、币种和状态。
- 系统必须提供幂等种子或迁移脚本，使新环境执行迁移/种子后可重复得到相同店铺档案，重复执行不产生重复店铺。
- 商品归属解析必须按“订单行 metadata → variant/product metadata → 默认激活店铺”的顺序，并在结果中保留解析来源，便于排障。
- 未知店铺、停用店铺或缺少 OFBiz 映射时不得创建错误归属的 OFBiz 订单；订单仍保持已成立，同步记录失败并给出可读原因。

### FR-M3A-2：一次支付与多店购物车

- Storefront 必须允许同一购物车加入至少四个不同店铺的商品，不要求用户按店铺分别下单或分别支付。
- 购物车和结算页必须按店铺分组展示商品、数量、行金额和店铺小计；页面必须明确“一次支付，按店铺拆单履约”。
- 现有 Medusa 购物车、配送、支付会话和 `cart.complete` 主流程不得被替换成多次支付；如 Medusa 原生能力不足以表达分组，只允许在展示层和订单成立后的投影/同步层扩展。
- 结账提交仍必须执行地址、配送、支付提供商、区域国家和金额的既有服务端校验，不能只靠前端分组。

### FR-M3A-3：订单成立后幂等拆单

- `order.placed` 后必须为订单中的每个店铺组生成一条 `order_store_split`；同一 `(order_id, store_code)` 重复事件或重复执行不得产生重复拆单。
- 每条拆单必须保存：店铺 code、商品行 ID 集合、币种、商品金额、运费、税额、折扣、应付金额、状态、渠道订单键、OFBiz 订单号（创建成功后）、同步错误和时间戳。
- 拆单商品行集合必须完整覆盖订单全部非取消/非退款商品行，不重不漏；数量以 Medusa 订单快照为准。
- 金额分摊必须可单测：相同输入重复计算结果一致；各店铺应付合计等于订单总额；折扣/运费/税为 0 时不得产生非零舍入差异。
- 拆单生成失败不得回滚已成立的 Medusa 订单；必须留下可观测错误并可由重试/补偿任务重建。

### FR-M3A-4：按店同步 OFBiz 与幂等重试

- 单店订单必须保持 M4 行为：一个 `erp_order_sync` 主记录、一个渠道短键、一张 OFBiz 销售订单。
- 多店订单必须为每个店铺拆单生成独立渠道订单键和幂等键，并调用现有 `POST /rest/carpai/orders`；每个店铺的 OFBiz `storeId` 来自店铺档案。
- 同一店铺拆单的重复事件、重复 subscriber 执行、管理端重复 retry 和并发请求不得创建多张同渠道键 OFBiz 订单。
- 订单级 `erp_order_sync.status` 必须反映子拆单聚合状态：全部成功才 `synced`；任一失败为 `failed` 或部分失败状态；`attempts`、`last_error`、`next_retry_at` 语义保持可重试。
- 管理端 retry 必须只重试缺失或失败的店铺拆单，已成功拆单复用原 OFBiz 订单号，不得整单盲目重建。
- OFBiz 不可用、超时或返回可重试错误时，Medusa 下单仍成功；恢复后管理端/自动补偿可完成按店同步。

### FR-M3A-5：售后按店铺路由

- 创建售后申请时，系统必须根据售后商品行解析唯一店铺，并把售后 `channel_order_id` 路由到该店铺拆单对应的渠道订单键。
- 若售后行属于多个店铺，API 必须返回明确 400 业务错误，提示按店铺拆分售后申请，且不得写半成品售后记录（或在事务中等价回滚）。
- 单店历史订单和 M4 售后冒烟必须继续使用原渠道键并通过。
- OFBiz 售后状态 Webhook 回传后，Medusa 必须能定位到对应售后单、店铺拆单和订单，不要求本切片改变 HMAC、幂等和乱序处理机制。

### FR-M3A-6：运营与客户可见性

- Admin ERP 订单同步接口必须能返回订单对应的店铺拆单列表、每店金额、渠道键、OFBiz 订单号和同步状态；至少支持按 Medusa 订单 ID 查询。
- 管理端 ERP 页面必须能从订单同步列表查看拆单详情或在详情区域展示，运营无需直接查数据库即可定位失败店铺和错误原因。
- Storefront 订单详情/订单确认页必须展示店铺拆单卡片或等价分组信息；客户至少能看到店铺、商品行、应付金额和 OFBiz/渠道履约状态（若状态可安全暴露）。
- Store API 必须对订单归属做鉴权：客户登录态匹配或订单号 + 订单邮箱匹配；不得允许仅凭订单 ID 枚举他人订单拆单。
- 所有 API、页面和日志不得输出密码、JWT、完整支付密钥、Webhook secret 或敏感地址以外的个人信息；地址展示遵循现有订单页口径。

### FR-M3A-7：种子、冒烟与 CI

- 必须提供可重复的 M3 多店冒烟脚本，覆盖：四店商品准备、一个购物车混购、一次结账支付、一个 Medusa 订单、四条拆单、金额合计、四张 OFBiz 订单或单店兼容路径、重复事件/重试幂等、跨店售后负例和同店售后正例。
- 冒烟脚本必须仅从环境变量读取地址和凭据，不内置真实密钥；写操作必须由 `SMOKE_ALLOW_WRITES=1` 显式开启，并在结束时恢复或清理脚本创建的临时商品元数据。
- 必须提供/更新 CI 工作流，至少执行语法检查、后端 `tsc --noEmit`、拆单/分摊单元测试和契约一致性检查；完整写型 E2E 可作为独立 job 或手动触发，避免在缺少服务/凭据时伪造结果。
- 若修改 OFBiz REST、servicedef、Groovy、OpenAPI 或错误码，必须同批更新契约并通过四方一致性检查；若仅复用现有 `/carpai/orders` 端点，则需在契约映射文档中补充多店渠道键和 `storeId` 来源。

## Non-Functional Requirements

- **NFR-M3A-1 幂等与并发安全**：拆单 upsert、渠道键生成、OFBiz 建单和管理端重试必须能承受 `order.placed` 重复投递与并发执行；数据库唯一约束是最终兜底，不能只靠进程内 Map。
- **NFR-M3A-2 金额正确性**：所有金额计算使用整数分或十进制精确计算，禁止用浮点数直接舍入后持久化；分摊误差必须由确定性规则吸收并测试。
- **NFR-M3A-3 故障隔离**：拆单或 OFBiz 同步失败不得导致 Medusa 订单成立、支付完成或客户结账事务回滚；失败必须落库、可观测、可重试。
- **NFR-M3A-4 向后兼容**：未标记店铺的既有商品和单店订单继续按默认店铺/M4 短键运行；不得要求一次性迁移全部历史订单才能启动服务。
- **NFR-M3A-5 安全边界**：遵循 Medusa 与 OFBiz 不共享运行时数据库写入的约束；OFBiz 只通过 REST 接收订单，Medusa 只通过模块服务/查询访问自有数据库。冒烟中的数据库只读核验必须与业务运行时分离。
- **NFR-M3A-6 可维护性**：店铺解析、金额分摊、渠道键、拆单持久化、OFBiz 订单编排和 API 路由分层；核心纯函数必须可脱离数据库和服务单测。
- **NFR-M3A-7 可重放验证**：测试数据使用 `M3-SMOKE-*` 或等价唯一前缀；脚本输出 Run ID，失败信息脱敏，证据可保存到 `.trae/specs/platform-m3-b2b/`。
- **NFR-M3A-8 性能基线**：单订单 4–50 个商品行、2–4 个店铺时，拆单计算和同步编排不应产生明显 N+1 失控；管理端拆单查询在本地万级拆单记录下常规查询应使用索引并在 3 秒内返回。
- **NFR-M3A-9 迁移安全**：新增字段必须可空或有默认值，新增唯一索引前必须考虑重复数据；迁移不得删除列、删表或重置数据。

## Constraints

- **Technical**：
  - Medusa 2.23.1、Node 22、TypeScript 6、PostgreSQL 17；自定义模块模型变更需新增 migration，不重写已执行迁移。
  - OFBiz trunk/JDK 25；`OrderHeader.externalId`/`OrderItem.externalId` 为 varchar(20)，多店渠道键必须继续使用不超过 20 字符的确定性短键。
  - OFBiz 自定义状态/枚举 ID 长度不得超过 20；本切片优先不新增状态类型。
  - PowerShell 5 不支持 `&&`/`||`；本地验证命令需使用 `;`、`if ($LASTEXITCODE -eq 0)` 或 Node 脚本。
  - Jest 单测在 PowerShell 下应直接调用 `node ..\..\node_modules\jest\bin\jest.js` 并设置 `TEST_TYPE=unit`、`NODE_OPTIONS=--experimental-vm-modules`，不要依赖 Unix 风格 npm 环境变量前缀。
- **Business**：
  - 平台统一收款，店铺拆单是内部结算和按店履约依据，不是向客户重复收款。
  - 四个店铺对应四个行业演示业态；真实企业入驻、合同、账期、信用和发票资质属于后续 B2B 切片。
  - 售后遵循 Medusa 登记、OFBiz Return/Claim 执行并回传状态的 M4 边界。
- **Dependencies**：
  - 写型 E2E 依赖 Medusa 9000、OFBiz 8089、PostgreSQL、Redis、可用 publishable key、管理员凭据和 OFBiz REST 凭据。
  - 四店 OFBiz 种子必须已加载；若当前开发库未加载新 `ProductStore`，需要通过安全的 seed/ext reader 或手动幂等种子补齐，不得重置数据库。
  - 若现有 Medusa 商品缺少 `ofbiz_product_id`，冒烟可临时写入并恢复；CI 应使用固定合成商品或种子商品避免污染。

## Acceptance Criteria

### AC-M3A-1：四店铺主数据和商品归属确定可重放

- **Type**: `rule`
- **Given**：执行本切片迁移和幂等种子后的干净开发/CI 数据库。
- **When**：查询四个店铺档案及 OFBiz `ProductStore/Facility` 映射，并重复执行一次种子。
- **Then**：存在且仅存在一套 `carton/cable/sensor/steel` 店铺档案，均为 active，OFBiz 侧对应四个 `M3_*` ProductStore 和既有成品仓；重复种子不新增重复记录；商品可通过 metadata 解析到唯一店铺。
- **Pass Condition**：迁移/种子命令退出码 0；API 或只读 DB/seed 日志显示四店映射完整；重复执行计数不变；未知店铺用例返回同步失败而非静默落到错误店铺。
- **Evidence**：迁移文件、种子文件、命令输出、Admin/Store API 响应或只读查询结果、单元测试。

### AC-M3A-2：四店商品可混购且一次支付生成唯一 Medusa 订单

- **Type**: `rule`
- **Given**：四个店铺各至少有一个可售且映射 OFBiz 商品的 variant，购物车位于同一 region 并使用同一配送/支付流程。
- **When**：买家把四店商品加入同一购物车，完成地址、配送、支付会话并调用一次 `cart.complete`。
- **Then**：系统只创建一个 Medusa 订单和一个支付集合/订单支付总额；购物车和结算页在提交前按四店分组展示；订单包含全部所选商品行。
- **Pass Condition**：冒烟断言 HTTP 结账成功、`orderId` 唯一、支付/订单总额等于购物车总额，且 UI/SSR 文本或组件测试显示四个店铺分组。
- **Evidence**：M3 冒烟日志、订单 API JSON、Storefront 页面 HTML/浏览器走查记录、组件或工具函数测试。

### AC-M3A-3：拆单完整、幂等且金额合计零差异

- **Type**: `rule`
- **Given**：一个包含四个店铺商品、运费、税和折扣（如测试夹具包含）的 Medusa 订单。
- **When**：触发 `order.placed` 拆单逻辑，并重复触发同一事件/重试。
- **Then**：生成恰好四条 `order_store_split`，每条商品行 ID 不重不漏；每条保存渠道键、金额和状态；四店 `payable_amount` 之和等于订单 `total`；重复执行后仍为四条且 ID/金额不变。
- **Pass Condition**：单元测试覆盖分摊舍入、零运费/税/折扣、单行/多行和重复 upsert；冒烟断言拆单数、商品行覆盖、金额合计和幂等重放结果。
- **Evidence**：Jest 输出、拆单 API/DB 只读响应、冒烟 Run ID 和脱敏日志。

### AC-M3A-4：按店 OFBiz 建单幂等并保持 M4 单店兼容

- **Type**: `rule`
- **Given**：一个多店订单和一个既有单店订单，OFBiz 可用且四个 `ProductStore` 种子存在。
- **When**：自动同步或管理端 retry 执行，并对同一订单重复触发同步。
- **Then**：多店订单按四个店铺生成四张 OFBiz 销售订单，`OrderHeader.productStoreId` 与店铺映射一致，externalId 为各店短键；单店订单仍使用 M4 的 `M` 前缀订单键和一张 OFBiz 订单；重复同步不产生重复订单；订单级状态和每店状态可查询。
- **Pass Condition**：冒烟通过 OFBiz 对账快照或只读查询确认每店订单数为 1；M4 冒烟或其关键单店结账/同步子集不回归；并发/重复 retry 用例通过。
- **Evidence**：M3/M4 冒烟日志、OFBiz 订单/对账快照、Admin API 响应、并发或重复请求结果。

### AC-M3A-5：售后按店铺正确路由且跨店申请被拒绝

- **Type**: `rule`
- **Given**：一个已完成按店同步的多店订单，以及一个单店 M4 回归订单。
- **When**：分别提交同一店铺退货、跨店铺混合退货，并重复提交同键售后。
- **Then**：同店售后使用对应店铺的 `channelOrderId` 并在 OFBiz 定位到正确订单；跨店售后返回 400 且不创建有效售后记录；重复售后保持 M4 幂等行为；M4 售后主路径不回归。
- **Pass Condition**：M3 冒烟断言同店售后同步成功、跨店负例 400、重复提交不新增单据；M4 售后冒烟或等效自动化子集通过。
- **Evidence**：Store API 响应、Admin/售后记录、OFBiz Return/Claim 查询或对账快照、冒烟日志。

### AC-M3A-6：运营和客户可查询拆单且鉴权有效

- **Type**: `rule`
- **Given**：存在成功、失败或部分失败的多店订单拆单。
- **When**：管理员按订单 ID 查询 ERP 同步详情并执行 retry；客户登录或使用订单邮箱查询自己的订单拆单；未授权请求使用其他订单 ID/邮箱尝试访问。
- **Then**：管理员可见每店状态、金额、OFBiz 订单号、错误和重试结果；客户可见自己的拆单信息；未授权访问返回 401/403；管理端关键 retry 留下审计记录。
- **Pass Condition**：API 冒烟覆盖管理员、客户/邮箱归属和负向越权；浏览器走查 Admin ERP 页面与 Storefront 订单页成功；审计日志可查。
- **Evidence**：API 输出、浏览器截图或走查记录、审计日志、安全负例结果。

### AC-M3A-7：自动化验证、契约联动和工程质量

- **Type**: `rule`
- **Given**：本切片所有代码、迁移、种子、文档、脚本和 CI 变更完成。
- **When**：运行拆单/分摊单元测试、后端类型检查、Storefront 类型检查/构建、脚本语法检查、OFBiz 契约一致性检查和可用的 M3/M4 冒烟。
- **Then**：所有可在当前环境执行的验证通过；若 OFBiz/Medusa 服务不可用，真实 E2E 记录为 blocked 并说明恢复命令；修改 OFBiz 契约时 OpenAPI、REST、servicedef、Groovy 和错误码一致。
- **Pass Condition**：Jest、`tsc --noEmit`、Storefront build/typecheck、`node --check`、`check_consistency.py` 均有真实输出；CI 配置语法有效；没有未说明的 failed/skipped 项。
- **Evidence**：命令输出、CI 运行号或 YAML 校验、测试文件、契约 diff、规格证据日志。

### AC-M3A-8：实现与验证的工程质量

- **Type**: `rubric`
- **Dimension**：切片清晰度、纯函数可测性、幂等/并发、故障隔离、安全鉴权、证据可重放和可读性。
- **Scale**: 1-5
- **Anchors**：1 = 直接在路由/订阅器中堆逻辑、金额浮点分摊、重复事件可建多单、无自动化证据；3 = 主路径可跑通，但幂等、售后路由、UI 或失败补偿不完整；5 = 店铺解析/分摊/拆单/同步职责清晰，单测和 E2E 覆盖正常、重复、并发、失败、越权和回归，证据可重放且独立 Review 问题闭环。
- **Pass Threshold**: >= 4
- **Evidence**：代码结构、单元/冒烟/构建证据、独立 `review.md`、问题修复回归记录。

### AC-M3A-9：M3 后续 B2B 能力不被误报完成

- **Type**: `rule`
- **Given**：M3-A 切片完成并通过评审。
- **When**：向用户汇报 M3 状态或更新总规格/tasks。
- **Then**：仅宣称“多店混购、一次支付、按店拆单及按店 OFBiz 同步”完成；RFQ、审批、账期信用、批量导入、行业报价器、周期结算单和真实生产多店运营仍标记为后续 backlog 或 blocked。
- **Pass Condition**：`.trae/specs/platform-m3-m7/tasks.md` 与本规格 tasks 的状态、证据和边界一致；最终总结明确区分已实现、骨架、待实施和环境阻塞。
- **Evidence**：批准后的 spec/tasks、独立 Review、最终交付总结。

## Open Questions

- [ ] 是否批准首先实施 M3-A，而不是先做 M6 只读指标或 M7 运维整改？
- [ ] 四个 OFBiz ProductStore ID 是否采用建议的 `M3_CTN/M3_CBL/M3_SEN/M3_STL`，还是需要遵循既有 OFBiz 店铺编号规则？
- [ ] 店铺运费/税/折扣是否接受按商品金额权重和最小货币单位最大余额法分摊？若财务已有既定分摊规则，应在 T1 提供公式。
- [ ] Storefront 订单详情是否需要向客户展示 OFBiz 订单号，还是只展示“店铺已受理/履约中”等安全状态？
- [ ] M3-A 是否要求在本轮同时补齐 GitHub Actions 真实 E2E 首跑，还是先交付可本地重放脚本与静态 CI，真实 runner 首跑按 M4 经验单独校准？
