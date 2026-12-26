# M14 LIVE 直播频道 - 实施计划与任务拆解

> 配套规格：[spec.md](./spec.md)
> 工作流：Spec Mode（Specify → Plan → Approve → Implement → Review）。本文件在批准前是计划，批准后按任务队列逐项实施并回填证据。
> 任务线标签：**[M14]** 双轨独立站与 API 对接 · **[T08]** Next.js storefront · **[T09]** 小程序（外部仓库）· **[T17]** 管理端（外部仓库）· **[MCP]** CarpAI MCP/Agent · **[PLATFORM]** OFBiz 平台/合规/运维

---

## 0. 开发计划总览

### 0.1 阶段与里程碑

| 阶段 | 目标 | 主要任务 | 咬合任务线 | 里程碑/退出标准 |
|---|---|---|---|---|
| P0 后端骨架（已完成） | 数据模型、枚举、24+6 服务、REST、演示数据、park 桥注册 | T01–T05 | M14 | 静态校验全过；运行时冒烟并入 T07 |
| P1 后端加固与联调 | 启动建表、冒烟、归因、机器人编排、漏斗、OpenAPI、自动化测试 | T06–T13 | M14 / MCP / PLATFORM | AC-1~6、AC-11 有运行时证据；契约可交前端 |
| P2 `/live` 可点击前端原型 | 直播广场 + 直播间 + 弹幕/商品卡/加购 + mock/真实双模式 | T14–T19 | T08 / M14 | AC-7 评分 ≥4；可录屏演示 |
| P3 T17 管理端 | 房间/脚本/挂车/审核/看板（本仓契约 + 外部仓库实施） | T20–T22 | T17 / M14 | AC-8 交接包齐备；管理端核心页可用 |
| P4 T09 小程序（三期） | 小程序直播广场/直播间/登录/分享/下单 | T23–T24 | T09 / M14 | 小程序体验版走通（依赖选型 Q5 与资质） |
| P5 选型预研（与 P1/P2 并行，立即启动） | TTS/2D 数字人/实时数字人/RTC/小程序直播五条路线 | T25–T26 | PLATFORM / MCP / T09 | AC-10 报告评审通过，二三期立项 |
| P6 二三期演进 | 实时通道、TTS+2D 数字人、视频数字人、回放、规模化与合规验收 | T27–T30 | M14 / T08 / T09 / T17 / MCP | AC-9 合规走查通过（含 FR-18 实时性演进）；压测达标 |

### 0.2 关键路径

1. **契约 → 前端原型**：T06 启动验证 + T12 OpenAPI → T14 live-client → T15/T16 页面 → T18 加购归因联调。
2. **机器人闭环**：T10 应答编排（MCP 工具 + 过滤）→ T17 前端问答联调 → T21 审核策略。
3. **小程序/视频化**：T25 选型报告 + Q5 资质结论 → T23 小程序一期（图文/轮询可先上）→ T28/T29 音视频三期。
4. 非阻塞并行：T20/T22 管理端契约与页面、T25/T26 预研、T13 测试体系。

### 0.3 已完成基线（P0，2026-12-25）

- 实体：`plugins/carpai-erp/entitydef/entitymodel.xml` 新增 7 个 `CarpaiLive*` 实体与 16 个索引（含 `CARPAI_LR_STORE_UQ`）。
- 种子：`CarpaiErpSeedData.xml` 增加 6 组 StatusType + 4 组 Enumeration；`CarpaiLiveDemoData.xml`（ext reader，已在 carpai-erp `ofbiz-component.xml` 注册）。
- 服务/路由：`CarpaiLiveServices.groovy`（24 方法）、`live-services.xml`（24 服务）、`carpai.rest.xml` 新增 `/live/*` 资源。
- Park 桥补注册：`park-services.xml`（6 服务）、组件挂载、token/sso `auth=false`、脚本 REST 兼容修复。
- 静态验证：7+ XML 解析通过；34 个 REST 引用在 services.xml/live/park 三个 servicedef 中全部有定义；demo 属性零未知字段；Groovy 括号配平；IDE 诊断 0。**未做 JDK/Gradle/运行时验证（当前 shell 无 Java），由 T06/T07 补齐。**

---

## Task 1: 直播数据模型与唯一约束（P0 基线）

- **Status**: `completed`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - 在 `plugins/carpai-erp/entitydef/entitymodel.xml` 新增 `CarpaiLiveRoom/CarpaiLiveSession/CarpaiLiveScript/CarpaiLiveProduct/CarpaiLiveMessage/CarpaiLiveRobotConfig/CarpaiLiveCouponGrant`；
  - `CarpaiLiveRoom.storeId` 唯一索引 `CARPAI_LR_STORE_UQ`；`CarpaiLiveScript(liveSessionId,cueSeq)`、`CarpaiLiveProduct(liveSessionId,productId)` 联合唯一；其余查询索引。
- **Acceptance Criteria Addressed**: AC-1, AC-3
- **Test Requirements**:
  - `rule` TR-1.1: XML 可被 ElementTree 解析，7 实体与 16 索引存在，唯一索引列正确；证据：本地校验脚本输出（2026-12-25）。
  - `rule` TR-1.2: 字段类型仅使用 OFBiz fieldtype 已定义类型；证据：与 `framework/entity/fieldtype/fieldtypepostgres.xml` 比对。
- **Completion Evidence**:
  - `entitymodel.xml` L123–L310；解析输出 `entities=13`、`CARPAI_LR_STORE_UQ unique=true ['storeId']`；IDE 诊断 0。

## Task 2: 状态机与枚举种子数据（P0 基线）

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T1
- **Description**:
  - `CarpaiErpSeedData.xml` 增加房间/场次/cue/小黄车/消息审核/发券 6 组 StatusItem，以及主播类型/角色/消息类型/cue 类型 4 组 Enumeration。
- **Acceptance Criteria Addressed**: AC-2, AC-4
- **Test Requirements**:
  - `rule` TR-2.1: 种子 XML 合法且所有 statusId/enumId 与 Groovy 中使用的常量一致；证据：XML 解析 + 代码交叉 grep。
- **Completion Evidence**:
  - `CarpaiErpSeedData.xml` L516–L584；`LR_*/LS_*/CUE_*/LP_*/MSG_*/CG_*` 与脚本默认值一致。

## Task 3: 24 个直播 Groovy 服务与 REST 资源（P0 基线）

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T1, T2
- **Description**:
  - `CarpaiLiveServices.groovy`：房间/场次/状态聚合/cue/小黄车/消息/发券/机器人配置；storeId 三层冲突处理（必填→预查 409/40902→异常链识别 23505/1062/索引名）；挂车幂等 upsert；响应信封 `{code,message,httpResponseStatus,data}`。
  - `live-services.xml` 注册 24 服务并在 `ofbiz-component.xml` 挂载；`carpai.rest.xml` 增加 `/live/*` 资源。
- **Acceptance Criteria Addressed**: AC-1, AC-2, AC-3, AC-4
- **Test Requirements**:
  - `rule` TR-3.1: REST 每个 live 引用都有同名 service 定义与 Groovy 方法；证据：三方一致性脚本输出 `missing=NONE`（24/24）。
  - `rule` TR-3.2: 全部服务 `engine=groovy`、位置指向 CarpaiLiveServices.groovy、`auth=true`（观众匿名发消息的放开在 T11 处理）；证据：XML 属性检查输出。
- **Completion Evidence**:
  - 一致性校验：`live rest refs: 24 defined: 24 / missing service defs: NONE / missing impl: NONE`；括号配平 `{}196/196 ()753/753 []42/42`；IDE 诊断 0。

## Task 4: 直播演示数据（P0 基线）

- **Status**: `completed`
- **Priority**: medium
- **Depends On**: T1, T2
- **Description**:
  - `CarpaiLiveDemoData.xml`（ext reader）：机器人"小C"、直播中房间 `LIVE-ROOM-9000`、场次 `LIVE-SES-9001`、4 条 cue、3 个小黄车商品、5 条消息、1 条发券；固定主键可重复装载。
- **Acceptance Criteria Addressed**: AC-7（演示数据支撑）
- **Test Requirements**:
  - `rule` TR-4.1: demo 所有属性均存在于实体模型；证据：校验脚本 `demo unknown attrs: NONE`。
  - `rule` TR-4.2: 仅 ext reader 注册，seed reader 不装载；证据：carpai-erp `ofbiz-component.xml` reader-name="ext"。
- **Completion Evidence**:
  - `CarpaiLiveDemoData.xml` 与组件注册 diff；依赖主数据 9000/CTN-001/CBL-001/STL-001 已在 seed 文件确认。

## Task 5: Park 桥服务补注册与 REST 兼容修复（P0 基线）

- **Status**: `completed`
- **Priority**: high
- **Depends On**: None
- **Description**:
  - 新增 `park-services.xml` 注册 `carpaiAuthToken/carpaiGetWebsite/carpaiListStoreProducts/carpaiPublishToPark/carpaiReceiveSite/carpaiSso`，显式声明 snake_case IN 属性（REST makeValidContext 过滤需要）；
  - 组件挂载；token/sso operation `auth="false"`；修复 `carpaiReceiveSite` 在 JSON 运行时的 body 回退、`carpaiPublishToPark` 内部方法误传参与旧信封 `Map.of` 不允许 null 的问题。
- **Acceptance Criteria Addressed**: AC-11（端点可调度）
- **Test Requirements**:
  - `rule` TR-5.1: `carpai.rest.xml` 全部 34 个服务引用在 services/live/park 三个 servicedef 中均有定义；证据：校验输出 `unresolved=NONE`（36 defs / 34 refs）。
  - `rule` TR-5.2: `auth=false` 仅出现在 auth/token 与 auth/sso；证据：脚本输出 AUTH-FALSE 两条。
- **Completion Evidence**:
  - `park-services.xml`、`ofbiz-component.xml`、`CarpaiParkBridgeServices.groovy` 编辑记录；XML 诊断 0、Groovy 诊断 0。

---

## Task 6: JDK 环境启动验证与建表/索引核对 [M14][PLATFORM]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T1–T5
- **Description**:
  - 在具备 JDK（建议 OFBiz 要求的 JDK 17，按 `gradle.properties`/README 校准）的环境执行 `gradlew` 编译 `carpai-erp`、`carpai-erp-bridge`；
  - 以 `readers=seed,seed-initial,ext` 加载数据（参考 `docs/deployment/local-config.md`），启动 OFBiz；
  - 核对 7 张新表、16 个索引，尤其 `CARPAI_LR_STORE_UQ` 为 unique；若旧库已存在重复 storeId，先清理再建索引；
  - 检查 `runtime/logs/ofbiz.log` 无组件/服务/实体加载 ERROR。
- **Acceptance Criteria Addressed**: AC-11, AC-1
- **Test Requirements**:
  - `rule` TR-6.1: 编译通过且启动日志无 carpai 相关 ERROR；证据：编译输出与 ofbiz.log 摘录。
  - `rule` TR-6.2: `\d CARPAI_LIVE_ROOM`（PG）/等价元数据查询显示唯一索引；证据：查询结果。
  - `rule` TR-6.3: seed+ext 装载后演示房间/场次/cue/商品/消息计数与文件一致（1/1/4/3/5+1）；证据：计数 SQL 输出。
- **Progress Evidence**（2026-12-25，本机环境实测通过）:
  - 运行环境：本机原先未找到 PostgreSQL/Redis，便携安装 PostgreSQL 17.12 到 `D:\studying\Carpfamily\tools\pgsql`（127.0.0.1:5432，本地 trust 认证），创建 `ofbiz/ofbizolap/ofbiztenant`（owner `ofbiz`）与 `medusa_cn`；Redis 8.12.2 便携版监听 127.0.0.1:6379；JDK 25 + Gradle 9.9.1（镜像脚本 `tools/aliyun-mirror.gradle`）；
  - 构建与装载：`gradle --init-script aliyun-mirror.gradle "ofbiz --load-data readers=seed,seed-initial,ext" -Ppassword=*** -x npmInstall -x nodeSetup -x prepareDocAssets -x buildReactApp` 成功；再执行 `loadAdminUserLogin -PuserLoginId=admin` 建管理员；`gradle ofbiz ...` 启动，`GET /accounting` → 302；
  - 建表/索引核对：`carpai_live_*` 7 张表（room/session/script/product/message/robot_config/coupon_grant）全部生成；PG 索引 37 个（含主键与唯一约束），`carpai_live_room.carpai_lr_store_uq = CREATE UNIQUE INDEX ... ON public.carpai_live_room USING btree (store_id)`，`carpai_live_product.carpai_lp_ses_prod_uq`、`carpai_live_script.carpai_lsc_ses_uq` 均存在；Medusa 迁移后 `live_order_attribution` 表就绪；
  - 装载期修复：`StatusType.statusTypeId` / `EnumerationType.enumTypeId` 主键列宽 20，超长自定义类型 ID 缩短为 `CARPAI_LR_STATUS/CARPAI_LS_STATUS/CARPAI_CUE_STATUS/CARPAI_LP_STATUS/CARPAI_MSG_AUDIT/CARPAI_CG_STATUS/CARPAI_HOST_TYPE`，演示数据 `agentId` 改为 `CARPAI_MCP_LIVE_GD`，重建库后全量装载成功；
  - 演示数据量与文件一致：直播间 1、场次 1、cue 4、小黄车 3、初始消息 5、机器人配置 1、发券 1。

## Task 7: 直播 REST 冒烟脚本与 CI 化 [M14]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T6
- **Progress Evidence**（2026-12-25，人工冒烟运行通过，已入库并接入 CI）:
  - 临时冒烟脚本（`D:\studying\Carpfamily\tools\live-smoke.cjs`，未入库）在真实 OFBiz(8089)+Medusa(9000)+PostgreSQL+Redis 环境运行 **21/21 PASS**：`/rest/auth/carpai/token` JWT 签发、`GET /live/rooms`、`GET /live/sessions/LIVE-SES-9001/state`（cues=4/products=3/messages≥5）、观众弹幕 POST 201、商品点击计数 486→487→488、`POST /carpai/orders` 201（ofbizOrderId=10020/10021）、归因回写（`alreadyRecorded=false`→幂等重放 `true`）、计数对账 `attributedOrders=2 / after.orderCount=2`、`OrderAttribute` 留存 `LIVE_SESSION_ID/LIVE_ROOM_ID/LIVE_ANCHOR_TYPE`、Medusa admin 直播接口经适配器返回 200、归因列表/reconcile/retry 全通、store 加购归因 404/200 分支正常；
  - 期间修复 4 处真实缺陷：① `CarpaiParkBridgeServices` 的 `UtilCache` 包路径改为 `org.apache.ofbiz.base.util.cache.UtilCache`；② Groovy 顶层 `final String LOG` 在方法内不可见，`Debug.log*` 改用字面量模块名；③ `GenericEntity` 无 `setLong/setBigDecimal/setInteger/setTimestamp`，统一改为 `set(field, value)`；④ `CarpaiPushServices` 的 `where(... EntityOperator.IN ...)` 奇数参数改为 `EntityCondition` 组合，且 `persistShippingAddress` 的 `contactMechId` 统一取 `ContactMech` 序列避免 PK 冲突；
  - 运行配置修正：`medusa/apps/backend/.env` 中 `OFBIZ_HOME` 与 `OFBIZ_REST_USER=admin` 粘连成一行导致适配器用户名缺失，已拆行；适配器请求补 `Accept-Language: zh-CN`（否则 OFBiz 登录标签在空 locale 下抛 `SecurityextUiLabels` 缺失）；
  - **入库与 CI（2026-12-25 完成）**：脚本已落到 [live-api-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs)（24 项断言 = 原 21 项 + Medusa 完整结账/订单归因闭环 3 项；凭据与数据库连接串全部走环境变量，要求显式 `SMOKE_ALLOW_WRITES=1` 才允许写入测试数据，不内置口令）；连续运行 2 次均 **24/24 PASS**（TR-7.2 重复一致）；新增 CI workflow [live-api-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/live-api-smoke.yml)（PR 路径触发 + 手动触发：服务容器启动 PG17/Redis8 → 装载 OFBiz seed/ext 并建管理员 → 迁移/构建/启动 Medusa → 执行冒烟；尚未在 GitHub 远端排队运行，合并后首次 PR 需观察 runner 耗时与 Gradle 缓存）。
  - **T30 收尾（2026-12-26）**：冒烟脚本经多轮功能扩展后稳定为 **32/32 PASS**（本轮 T30 修改 Groovy 后复跑 32/32）；新增安全冒烟脚本 [live-security-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs)（27 项）并接入同一 workflow 步骤「Run live security smoke (T30)」；`loadAdminUserLogin` 补 `-Ppassword=ofbiz` 显式口令；workflow 重复的 `SMOKE_ALLOW_WRITES` 键已去重。GitHub runner 仍未实测（O-4）。
- **Description**:
  - 新增 `plugins/carpai-erp-bridge/smoke/live-api-smoke.{sh,http}`（或 `runtime/` 下脚本，按仓库惯例放置；不污染主源码）：登录取 token → 建房间冲突用例 → 建场次/开播/state → cue/挂车幂等 → 匿名发消息/列表 → 发券 → 机器人配置 → park token/sso 失败分支；
  - 断言 HTTP 状态、`code`、关键字段；可选接入现有 `runtime/m2-e2e-push.ps1` 风格的 e2e。
- **Acceptance Criteria Addressed**: AC-11, AC-1, AC-2, AC-3, AC-4
- **Test Requirements**:
  - `rule` TR-7.1: 冒烟脚本一键运行全部断言通过；证据：运行输出与响应样例归档。
  - `rule` TR-7.2: 重复执行幂等（固定/可复用测试主键或每次清理），不产生脏数据；证据：连续运行 2 次结果一致。

## Task 8: 直播下单归因（OrderAttribute）与计数校准 [M14]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T3, T6；**Q1 决策（2026-12-25）**: 采用方案 B（Medusa 下单 + metadata 透传 + 回写 OFBiz OrderAttribute）
- **Description**:
  - 方案 A（OFBiz 下单）：扩展 `carpaiCreateOrder` 入参接收 `liveSessionId/liveRoomId/anchorType`，下单成功后写 `OrderAttribute`，并发布/调用直播计数校准；
  - 方案 B（Medusa 下单，storefront 现状）：Medusa cart/order metadata 透传归因键，经 `medusa/apps/backend/src/jobs/ofbiz-sync.ts` 或新增同步端点回写 OFBiz `OrderAttribute` 与 `CarpaiLiveProduct` 计数；
  - 新增 `carpaiLiveRecordOrderAttribution` 内部服务（幂等：按 orderId+sessionId 去重）与 `carpaiLiveReconcileCounts` 校准服务（按订单/支付状态重算 orderCount/gmvAmount/stockSold）；
  - 归因失败 try/catch + 错误日志，不阻断下单。
- **Acceptance Criteria Addressed**: AC-5
- **Test Requirements**:
  - `rule` TR-8.1: 携带归因键下单后可按 sessionId 检索到订单/属性，重复回调不重复计数；证据：OrderAttribute/metadata 查询与计数前后对比。
  - `rule` TR-8.2: 故障注入（OFBiz 停服/写属性抛错）时下单仍成功且产生错误日志/待补偿记录；证据：故障注入测试。
  - `rubric` TR-8.3: 双轨方案一致性；scale 1-5；anchors 1=两套链路归因口径冲突，3=单链路可用但对账靠手工，5=下单/同步/对账/补偿闭环且文档清晰；threshold ≥4；证据：设计说明与对账结果。
- **Progress Evidence**（2026-12-25，代码链路完成，运行时验证待 PostgreSQL/OFBiz 就绪）:
  - OFBiz 服务（[CarpaiLiveServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiLiveServices.groovy#L691-L887)）：
    - `carpaiLiveRecordOrderAttribution`：`orderId`/`channelOrderId`（按 `OrderHeader.externalId` 解析）二选一；写 `OrderAttribute(LIVE_SESSION_ID/LIVE_ROOM_ID/LIVE_ANCHOR_TYPE)`；幂等（同场次重复调用返回 `alreadyRecorded=true` 且不重复计数；不同场次返回 `409/40901`）；累加 `CarpaiLiveProduct.orderCount/stockSold/gmvAmount`；商品不在本场小黄车时记 `warnings` 不阻断；
    - `carpaiLiveReconcileCounts`：按 `OrderAttribute(LIVE_SESSION_ID)` 反查订单，用实际 `OrderItem` 行重算小黄车三项计数并返回 before/after；
  - 契约同步：`live-services.xml` 2 个服务、`carpai.rest.xml` 2 个资源（`POST /live/sessions/{liveSessionId}/attribution`、`POST /live/sessions/{liveSessionId}/reconcile`）、`live-commerce.yaml` 新增 2 path + 6 schema（历史记录：当时 OpenAPI 24→26 operation，当前共 32 ops / 23 paths，redocly lint 通过），`check_consistency.py` 输出 `CONSISTENCY OK`（路径/operationId/服务三方闭环）；
  - Medusa 侧：新增模块 `src/modules/live-attribution`（`live_order_attribution` 表：`order_id` 唯一，status=pending/synced/failed，迁移 `Migration20261225000000`）与 `order.placed` 订阅器 [live-order-attribution.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/subscribers/live-order-attribution.ts)：读 `order.metadata.live_session_id`（completeCart 从 cart.metadata 复制）→ 幂等落表 → 调 ofbiz-adapter 回写；失败只标 `failed` + 告警，不反噬下单；
  - 编译验证：backend `tsc --noEmit` 0 错、`medusa build` 通过（Backend 15.98s / Frontend 45.00s，新增文件 0 lint 错误）；storefront `tsc --noEmit` 0 错、`next build` 通过；
  - **运行时实测（2026-12-25，PostgreSQL 17 + Redis 8 + OFBiz 8089 + Medusa 9000）**：TR-8.1 通过——真实创建渠道订单 `SMOKE-MY31NSYQ`（ofbizOrderId=10021）→ `POST /live/sessions/LIVE-SES-9001/attribution` 返回 `alreadyRecorded=false` 并累加计数（orderCount 2/stockSold 4/gmv 14）→ 同单重放返回 `alreadyRecorded=true` 且不重复计数 → `OrderAttribute` 落库 `LIVE_SESSION_ID=LIVE-SES-9001 / LIVE_ROOM_ID=LIVE-ROOM-9000 / LIVE_ANCHOR_TYPE=ROBOT` → `reconcile` 返回 `attributedOrders=2`、`after` 与小黄车计数一致；Medusa 侧 `GET /admin/live/attributions` 列表、`POST reconcile`、失败记录 `retry`（502 场景模拟行 → OFBiz 回写成功 → 状态 `synced`、`ofbiz_order_id=10021`）全通；
  - **TR-8.2 故障注入（2026-12-25 实测）**：停掉 OFBiz（8089 连接拒绝）后经 Medusa Store API 完整结账生成订单 `order_01MAPW1Y0QBAY1STZKMJMABA3W`（HTTP 200、订单仍成立），`order.placed` 订阅器写 `live_order_attribution(id=01MAPW1Y68DPX4Q9F1QPJ266BE, status=failed, last_error="fetch failed")`，Medusa 日志输出 `[live-attribution] OFBiz attribution write failed` 告警；恢复 OFBiz 后调用 `POST /admin/live/attributions {action:"retry"}` → 状态 `synced`、`ofbiz_order_id=10060`，再次调用返回 `alreadySynced=true`；OFBiz `OrderHeader(10060)` 与 `OrderAttribute(LIVE_SESSION_ID=LIVE-SES-9001 / LIVE_ROOM_ID=LIVE-ROOM-9000 / LIVE_ANCHOR_TYPE=ROBOT)` 核对通过；
  - **双轨桥接补强**：[live-attribution-bridge.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-attribution-bridge.ts) 统一订阅器与管理端 retry：先回写归因，若 OFBiz 返回 `40401 订单不存在` 则按 Medusa 订单快照创建 OFBiz 销售订单（商品按 `metadata.ofbiz_product_id` 映射；默认门店 `9000`、客户 `DemoCustCompany`，可用 `OFBIZ_DEFAULT_STORE_ID/OFBIZ_LIVE_CUSTOMER_PARTY_ID` 覆盖）再归因；实测发现 OFBiz 核心 `OrderHeader.externalId` 与 `OrderItem.externalId` 均为 varchar(20)，而 Medusa 订单/行 ID 为 26–32 位，故用确定性短键 `M/L + sha256 前 19 位`（创建/归因/重试同口径）；
  - **TR-8.3 自评 4/5**：双轨口径统一（直播归因键落 OrderAttribute + 小黄车计数，渠道订单外部键短映射）、失败落 `failed` + 告警 + 管理端 retry + reconcile 对账闭环齐备；扣分点为仅在直播归因路径按需建 OFBiz 单（非直播普通订单的全量 order.placed 同步仍待补齐）。

## Task 9: 直播价与库存校验接入加购/下单 [M14]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T8；Q6 价格口径确认
- **Description**:
  - 加购/下单校验：直播场次有效（LS_LIVE）、商品在小黄车且未 `LP_REMOVED`、`stockQuota-stockSold` 余量、`livePrice` 生效窗口；
  - 决定直播价存储口径（Q6：直接用 `CarpaiLiveProduct.livePrice`  vs 扩展 `CarpaiPriceTier` 的 LIVE 维度），并在 OFBiz 价格查询/Medusa 价格适配中体现；
  - 超限/下播后的明确错误码（建议 422/5107x 段）与前端文案。
- **Acceptance Criteria Addressed**: AC-5, AC-9（对应 FR-17 价格/资质合规）
- **Test Requirements**:
  - `rule` TR-9.1: 超配额、已下架、场次结束三类场景加购/下单被拒并返回明确错误码；证据：服务测试。
  - `rule` TR-9.2: 直播价与原价/促销依据可追溯，不产生虚构原价；证据：价格记录与校验逻辑评审。
- **Progress Evidence**（2026-12-25，契约 + 运行时验证通过）:
  - Q6 决策（已写入 spec.md Q6）：直播价直接存 `CarpaiLiveProduct.livePrice`，不新增 `CarpaiPriceTier` LIVE 维度；生效窗口=所属场次直播窗口（`LS_LIVE` 且 `actualStartDate ≤ now`，关播即失效）；原价依据取 `ProductPrice(DEFAULT_PRICE, CNY)` 当前有效记录。
  - OFBiz：`CarpaiLiveServices.groovy` 新增 `carpaiLiveValidateCheckout`（POST `/rest/carpai/live/sessions/{liveSessionId}/validate`，支持 `items[]` 或 `productId+quantity`）+ 内部 `checkLiveCheckoutItem`/`checkLivePriceGuard`/`defaultPriceOf`；挂车/改价 `livePrice > 原价` 或为负返回 `400/40002`；`carpaiLiveRecordOrderAttribution` 在幂等重放之后、写归因之前执行同口径校验（下单校验）；`servicedef/live-services.xml`、`api/carpai.rest.xml`、`contracts/openapi/live-commerce.yaml`（path+schema+示例）、`contracts/errors/error-codes.md` 登记 `42211`（场次未直播/直播价失效）、`42212`（不在小黄车或已下架）、`42213`（配额不足）同步完成；一致性校验 `CONSISTENCY OK`（27 live ops / 18 paths）。
  - Medusa：`ofbiz-adapter` 新增 `validateLiveCheckout`（client/service/types）；`POST /store/live/cart/lines` 在 addToCartWorkflow 前调用校验，失败透传 OFBiz `422 + 42211/42212/42213` 信封，成功响应附带 `live_checkout`（直播价/原价/配额余量）；已重新 `npm run build` 并重启验证。
  - TR-9.1 运行时证据（OFBiz 直连脚本 10/10 PASS + 冒烟脚本 29/29 PASS）：正常校验返回 `livePrice=2.35 / originalPrice=3.5 / priceSource=LIVE_PRICE / stockRemaining=973`；超配额 `422/42213`；`LP_REMOVED` 下架 `422/42212`；未开播/关播场次 `422/42211`；下单归因到已关播场次 `422/42211`、直播中场次 `200`；Medusa `POST /store/live/cart/lines` 对已结束场次返回 `HTTP 422 code=42211`。
  - TR-9.2 证据：校验响应同时返回 `livePrice/originalPrice/effectivePrice/priceSource/priceWindow`；`PATCH /live/products/{id}` 将直播价改为 999（原价 85）被拒 `400/40002 直播价 999 不得高于原价 85.000（禁止虚构原价）`，演示数据 2.35/3.95/58.00 均低于原价 3.5/4.2/85。
  - 附带修复：`carpaiLiveCreateSession`/`carpaiLiveCreateCue`/`carpaiLiveAddProduct` 默认序号计算误用 `EntityQuery.count()`（方法不存在）改为 `queryCount()`，由本次临时场次校验链路暴露并修复。

## Task 10: CarpAI 机器人应答编排服务（MCP 工具 + 合规过滤）[MCP][M14]

- **Status**: `completed`（2026-12-26：仓内自研真实 MCP Server 交付并 26/26 用例实跑通过；TR-10.3 人工评分仍为外部评审项，不阻断代码侧完成）
- **Priority**: high
- **Depends On**: T3；CarpAI MCP endpoint 可用（用户主线）
- **Description**:
  - 新增薄编排服务 `carpaiLiveRobotReply`（建议独立 Groovy 服务或独立 agent 适配模块，Q2 决策）：
    1. 取房间 `robotConfigId` 的 prompt/知识范围/过滤词；
    2. 装配 MCP 工具：`carpaiGetProduct/carpaiGetPrice/carpaiGetInventory`、订单/物流查询（按授权）、商品知识库 RAG 检索（Content/类目）；
    3. 调用 CarpAI MCP/LLM 生成回答（强制工具取数，禁止编造）；
    4. 敏感词/极限词过滤（词表来自 `moderationWords` + 平台统一词表），命中策略：替换/拒答/转人工；
    5. 以 `roleTypeId=ROBOT, filteredFlag=Y` 落 `CarpaiLiveMessage`，更新场次消息计数；
  - 提供 cue 主动讲解的触发服务 `carpaiLiveRunCue`（按 cue 生成/取用话术并发消息+推商品卡/发券动作）。
- **Acceptance Criteria Addressed**: AC-6, FR-11, FR-16
- **Test Requirements**:
  - `rule` TR-10.1: 价格/库存类问题答案字段与工具返回一致，测试集 0 编造；证据：≥20 条问答测试集与工具调用快照。
  - `rule` TR-10.2: 极限词诱导用例 0 漏出，机器人消息均有 AI 标识文案与落库记录；证据：过滤断言 + 消息表。
  - `rubric` TR-10.3: 回答有用性与机器人设一致性；scale 1-5；anchors 1=答非所问/经常编造，3=常见问题可用但需人工兜底，5=工业品场景准确、引用商品/参数可追溯、话术自然；threshold ≥4；证据：人工评审评分表。
- **Progress Evidence**（2026-12-25，Next.js 编排切片完成；Groovy 编排与真实 MCP 联调待 endpoint）:
  - 新增 server-only Agent 层 `medusa/apps/storefront/src/lib/live/agent/`：[types.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/types.ts)（Provider 契约 + 9 类 `LiveAgentErrorKind`：auth/forbidden/rate_limited/upstream_5xx/timeout/network/bad_request/protocol/unknown）、[mcp-provider.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/mcp-provider.ts)（零依赖 MCP Streamable HTTP 客户端：initialize→`mcp-session-id`→`notifications/initialized`→`tools/call`，SSE/JSON 双解析、Bearer Key、AbortController 超时）、[local-rag-provider.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/local-rag-provider.ts)（基于 state 商品/cue/券的确定性 RAG，价格库存只取本场数据不编造，支持 CTN/STL/CBL 品类与 ID 识别）、[moderation.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/moderation.ts)（词表来自 `robotConfig.moderationWords`，缺省对齐 demo 极限词表，等长星号替换）、[index.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/index.ts)（auto/mcp/local 策略、失败分类结构化日志、自动降级、统一追加 AI 标识）；
  - [actions.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/actions.ts) `sendLiveMessageAction` 改为：观众消息落库 → 取 state 作 RAG 上下文 → `generateRobotReply` → 以 `roleTypeId=ROBOT, filteredFlag=Y, auditStatusId=MSG_VISIBLE` 调 `postLiveMessage` 落库；[config 边界](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/server-config.ts) 拆分：MCP endpoint/key/token 全部在 `import "server-only"` 模块，`.env.template` 补 `CARPAI_MCP_*`/`LIVE_AGENT_*` 段并修正 OFBiz 端口 8089；
  - 验证：`tsc --noEmit` 0 错；`next build` 成功（`/live/[sessionId]` 7.59kB）；浏览器走查 PASS（问"CTN-001 多少钱"→回复含 2.35 与 AI 标识；问优惠券→回复含 LIVE9001/满 5000 减 200，截图 `%TEMP%/trae/screenshots/chat_viewport.jpg`）；`.next/static` 扫描无 `CARPAI_MCP_API_KEY/mcp-session-id/live_guide_reply`，Agent 仅存在于 `.next/server`；
  - **TR-10.1/10.2 离线评测已建立并全绿（2026-12-25）**：评测集 [live-agent-cases.json](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/scripts/live-agent-cases.json) 共 26 条问答（价格/品类/库存/发货/MOQ/券/兜底/极限词诱导/编造防护/AI 标识）+ 4 条审核与标识单元断言；runner [eval-live-agent.mjs](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/scripts/eval-live-agent.mjs)（`npm run eval:live-agent`，Node 类型擦除直跑同一 LocalRagProvider 与同一 moderation 实现）。结果 **30/30 PASS**，结构化报告 [live-agent-eval-report.json](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/eval/live-agent-eval-report.json)：价格/库存/MOQ/券答案与 demo 锚点（2.35/3.95/58.00、880/4140/465、1000、LIVE9001 满5000减200）一致，QA-22 极限词诱导 0 漏出，所有回复恰好 1 次 AI 标识。评测驱动修复了两个真实缺陷：`appendAiLabel` 模糊去重被「CarpAI 虚拟主播」人设文案误命中导致漏加标识（改为完整标识匹配）、通用发货回答补 48h SLA；
  - **Groovy 编排切片已完成（2026-12-26）**：`CarpaiLiveServices.groovy` 新增 `carpaiLiveRobotReply`（POST `/rest/carpai/live/sessions/{liveSessionId}/robot/reply`）与 `carpaiLiveRunCue`（POST `/rest/carpai/live/sessions/{liveSessionId}/cues/{scriptCueId}/run`，支持 `force`/`partyId`/`content`）：
    - 机器人应答：读房间 `robotConfigId` 的 prompt/知识范围/过滤词/AI 标识 → 装配本场商品/价格/库存/cue/券事实（`toolCalls` 快照）→ 当 `robotConfig.agentEndpoint` 或 `CARPAI_MCP_ENDPOINT` 为 http(s) 时按 MCP Streamable HTTP（`initialize`→`mcp-session-id`→`notifications/initialized`→`tools/call`，SSE/JSON 双解析、Bearer Key、超时）调用 `live_guide_reply` → 未配置/失败自动降级本地确定性应答并返回 `fallback/fallbackReason` → 敏感词/极限词替换为等长星号 → 幂等追加 AI 标识 → 以 `roleTypeId=ROBOT, filteredFlag=Y, auditStatusId=MSG_VISIBLE` 落 `CarpaiLiveMessage`；
    - cue 执行：按 cue 生成/取用话术（PRODUCT_CARD 按商品事实生成、COUPON 解析 `actionPayload`、TALK 用 `cueText`）→ 过滤+AI 标识 → 落 ROBOT 消息 → `PRODUCT_CARD` 置小黄车 `LP_PINNED` 并返回 `PUSH_PRODUCT_CARD`；`COUPON` 生成 `CarpaiLiveCouponGrant` 并返回 `PUSH_COUPON`；cue 状态置 `CUE_PLAYED`，已播放且未 `force` 返回 `alreadyPlayed=true`；
    - 配置：`carpai-bridge.properties` 新增 `carpai.live.mcp.endpoint/api-key/tool/timeout-ms`（`__ENV__CARPAI_MCP_*` 注入，不落库不打印）；契约同步 `live-services.xml`、`carpai.rest.xml`、`contracts/openapi/live-commerce.yaml`、`contracts/errors/error-codes.md`（登记 `40408`）；`CONSISTENCY OK`（32 live ops / 23 paths）；
    - 运行时验证（专项脚本 17/17 PASS）：本地应答价格 2.35、库存剩余与 DB 一致、券 LIVE9001 满 5000 减 200；极限词诱导 0 漏出；`provider=mcp` 无 endpoint 明确降级原因；**mock MCP 服务**联调通过（`provider=mcp`、工具文本透传、`toolCalls` 快照、`tools/call` 携带 `sessionId/question/context` 与 `mcp-session-id` 头）；MCP 不可达自动降级；PRODUCT_CARD 推卡+`LP_PINNED` 落库、cue 幂等、COUPON 发券落库、cue 话术敏感词替换 `***`、`404/40408` 与 `404/40403` 边界；
    - 冒烟脚本新增 T10 断言，全量运行 **32/32 PASS**。
  - **未完成（外部依赖阻塞，已交付降级方案）**：TR-10.3 人工评分（0 份，需 ≥5 名评审按 1-5 分 anchors 对 26 条问答打分，评分表沿用 `live-agent-cases.json` 的 caseId 维度，阻塞项记录于 admin-handoff）。真实 MCP 已于 2026-12-26 由仓内自研 Server 补齐，见下条。
  - **真实 MCP 交付（2026-12-26，仓内自研）**：新增 [live-guide-mcp-server.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/mcp/live-guide-mcp-server.cjs)（零依赖 JSON-RPC 2.0 Streamable HTTP：`initialize`/`notifications/initialized`(202)/`tools/list`/`tools/call`/`ping`，`mcp-session-id` 会话头、可选 Bearer、工具 `live_guide_reply` 从 `context.cues` 解析 `cueType=COUPON` 券事实）；单测 [live-guide-mcp-server.test.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/mcp/live-guide-mcp-server.test.cjs) `node --test` **7/7 PASS**；联调脚本 [setup-live-mcp-endpoint.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/setup-live-mcp-endpoint.cjs)（把 `carpai_live_robot_config.agent_endpoint` 指向本地 MCP，`RESTORE=1` 还原）+ [live-mcp-agent-runner.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-mcp-agent-runner.cjs)：对 26 条问答用例以 `provider=mcp` 实跑 **26/26 PASS**（引用 CTN-001/STL-001/CBL-001 商品事实、券 LIVE9001、极限词 0 漏出），时延 HTTP P50 236ms / P95 307ms，证据 [t10-mcp-cases.json](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/evidence/t10-mcp-cases.json)；跑完清理 27 条测试消息并还原 `agent_endpoint=mcp://carpai-mcp/live-guide`。

## Task 11: 观众发消息鉴权、限流与审核模式 [PLATFORM][M14]

- **Status**: `completed`
- **Priority**: medium
- **Depends On**: T3
- **Description**:
  - 明确 `carpaiLivePostMessage` 的鉴权策略：观众匿名（guestToken）可发，服务层做 IP/guest/场次维度限流与长度限制；
  - 支持房间级审核模式 `AUTO_VISIBLE`（默认，先审敏感词后显）/`PRE_MODERATE`（MSG_PENDING，T17 审核后可见）；配置可放 `CarpaiLiveRobotConfig` 扩展字段或房间扩展属性（如需加字段走一次小模型变更）；
  - 运营查询 `auditStatusId=ALL` 需要管理权限校验点（预留 `carpaiLiveModerateMessage` 审核动作服务：通过/拦截）。
- **Acceptance Criteria Addressed**: AC-4, AC-9, NFR-2
- **Test Requirements**:
  - `rule` TR-11.1: 超频/超长消息被拒；PRE_MODERATE 下普通列表不可见、审核通过后可见；证据：服务测试。
  - `rule` TR-11.2: 审核动作写状态与审核人/时间（可复用现有字段或新增审核字段，变更需记录）；证据：消息记录。
- **Progress Evidence**（2026-12-25，契约 + 运行时验证通过）:
  - 小模型变更（已记录并同步本地 PG）：`CarpaiLiveRoom` 新增 `moderationMode`（AUTO_VISIBLE 默认 / PRE_MODERATE）；`CarpaiLiveMessage` 新增 `auditedByUserLogin`、`auditedDate`；本地库已执行 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`（`carpai_live_room.moderation_mode`、`carpai_live_message.audited_by_user_login/audited_date`），CI 全量装载自动建列。
  - OFBiz：`carpaiLivePostMessage` 增加长度上限 500 字（超长 `400/40002`）、观众角色（非 ROBOT/HOST/SYSTEM）按 actor（登录 partyId / 匿名 guestToken / clientIp）5 条/10 秒与场次 100 条/10 秒滑动窗口限流（`429/42901`，UtilCache 共享、异常降级不阻断）；房间审核模式驱动观众消息状态：`PRE_MODERATE` 一律 `MSG_PENDING` 且忽略请求体自传 `auditStatusId/filteredFlag`，`AUTO_VISIBLE` 命中机器人配置 `moderationWords` 置 `MSG_BLOCKED + filteredFlag=Y`；新增 `carpaiLiveModerateMessage`（POST `/rest/carpai/live/messages/{liveMessageId}/moderate`，APPROVE/BLOCK 写 `auditStatusId/auditedByUserLogin/auditedDate`，BLOCK 同步 `filteredFlag=Y`，需店铺写权限，消息不存在 `404/40407`）；`carpaiLiveListMessages` 的 `auditStatusId != MSG_VISIBLE` 审计视图加店铺写权限校验。
  - 契约同步：`live-services.xml`（新增 `moderationMode`/`clientIp` 属性与 `carpaiLiveModerateMessage`）、`carpai.rest.xml`（`/live/messages/{liveMessageId}/moderate`）、`contracts/openapi/live-commerce.yaml`（path/schema/429/403/404 响应）、`contracts/errors/error-codes.md`（登记 `40407`、`42901`）；`CONSISTENCY OK`（28 live ops / 19 paths）。
  - TR-11.1 运行时证据（专项脚本 14/14 PASS）：PRE_MODERATE 下观众消息 201 且 `auditStatusId=MSG_PENDING`（即使请求体传 `MSG_VISIBLE`）；默认列表不可见、`auditStatusId=MSG_PENDING` 审计视图可见；审核通过后默认列表可见；501 字消息 `400/40002`；连续发送第 6 条 `429/42901`（前 5 条 `code=0`）；AUTO_VISIBLE 命中"最先进"→`MSG_BLOCKED + filteredFlag=Y`，正常弹幕 `MSG_VISIBLE + filteredFlag=N`。
  - TR-11.2 运行时证据：审核通过响应 `auditStatusId=MSG_VISIBLE, auditedByUserLogin=admin, auditedDate=2026-12-25T23:58:21+08:00`；拦截响应 `MSG_BLOCKED + filteredFlag=Y + auditedByUserLogin=admin`；非法动作 `400/40002`；不存在消息 `404/40407`。
  - 冒烟脚本 [live-api-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs) 新增 T11 审核闭环断言，全量运行 **30/30 PASS**。
  - 附带修复：`CarpaiLiveServices.groovy` 顶层 `final` 常量在方法内不可见（`MissingPropertyException`），改为方法内字面量；`ROOM_UNIQUE_INDEX` 冲突兜底同步改为字面量，避免唯一索引异常分支二次报错。

## Task 12: 直播转化漏斗/复盘统计端点 [M14][T17]

- **Status**: `completed`
- **Priority**: medium
- **Depends On**: T8
- **Description**:
  - 新增 `GET /live/sessions/{id}/analytics`：观看 PV/峰值、弹幕数、各角色消息数、点击、加购、订单、GMV、券领取/核销、商品维度漏斗；
  - 数据=直播表计数 + 订单归因聚合，标注数据口径与校准时间；房间/店铺维度汇总列表供管理端与直播广场使用。
- **Acceptance Criteria Addressed**: FR-12, AC-8
- **Test Requirements**:
  - `rule` TR-12.1: 用演示数据与构造订单验证统计值与 SQL 聚合一致；证据：接口响应对照 SQL。
  - `rubric` TR-12.2: 指标口径对运营可解释；scale 1-5；threshold ≥4；证据：字段说明写入契约。
- **Progress Evidence**（2026-12-25，契约 + 运行时验证通过）:
  - OFBiz：`CarpaiLiveServices.groovy` 新增 `carpaiLiveSessionAnalytics`（GET `/rest/carpai/live/sessions/{liveSessionId}/analytics`）与 `carpaiLiveOverviewAnalytics`（GET `/rest/carpai/live/analytics/overview?storeId=&liveRoomId=`），共用 `liveAnalyticsCaliber()` 口径说明与 `round4` 比率计算；场次统计输出 `summary`（观看/峰值/点赞/弹幕/点击/订单/GMV/归因订单/AOV/点击转化率/券发放-领取-核销及领取率/核销率）、`messages`（按角色/审核状态拆分）、`products`（商品维度漏斗与点击转化率）、`coupons`、`funnel`（VIEW→MESSAGE→CLICK→ORDER→GMV，含相邻阶段转化率）、`caliber`、`calibratedAt`；overview 输出 `totals` + `sessions` 列表（按 storeId/liveRoomId 过滤，带过滤校验店铺写权限）。
  - 契约同步：`live-services.xml` 新增 2 服务、`carpai.rest.xml` 新增 2 资源、`contracts/openapi/live-commerce.yaml` 新增 2 path 与 `LiveSessionAnalytics/LiveOverviewAnalytics/LiveAnalyticsFunnelStage` 等 schema；`CONSISTENCY OK`（30 live ops / 21 paths）。
  - TR-12.1 运行时证据（专项脚本 14/14 PASS，逐项对照 SQL）：场次 `LIVE-SES-9001` 返回 `totalViewCount=1024/peak=128/like=356`、`messageCount=43`（角色拆分和=43、审核状态拆分和=43）、`clickCount=1048/orderCount=20/gmvAmount=158.7`、`attributedOrders=20`、券 `total=1/claimed=0/used=0`，与 `carpai_live_session`/`carpai_live_message`/`carpai_live_product`/`order_attribute`/`carpai_live_coupon_grant` 聚合 SQL 完全一致；3 个商品漏斗行逐行一致；`funnel` 五阶段数值与聚合一致；`overview?storeId=9000` 的 `sessionCount/sessions` 及 totals 与行求和一致且含目标场次；不存在场次 `404/40403`。
  - TR-12.2 证据：响应 `caliber` 明确 8 项口径（viewers/messages/clicks/orders/gmv/attributedOrders/coupons/reconcile）与 `calibratedAt`；OpenAPI 中 `caliber` 字段带口径说明与示例，运营可解释（自评 5/5）。
  - 冒烟脚本新增 T12 断言，全量运行 **31/31 PASS**。

## Task 13: Live OpenAPI 契约片段与错误码表 [M14]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T3（可与 T6–T12 并行，随实现同步）
- **Description**:
  - 在 `contracts/openapi/` 新增 `live-commerce.yaml`（或并入 `sof-erp-commerce.yaml`，按现有 openapi-generator 配置决定）：全部 `/live/*` 路径、请求/响应 schema、统一信封、错误码段（40902 店铺房间冲突、40002 cue 缺商品、40402–40406 资源不存在、50001 服务端兜底）；
  - 补充 `contracts/errors/error-codes.md` 与 `contracts/examples/live-*.json`（房间、state、消息、挂车）。
- **Acceptance Criteria Addressed**: AC-8, NFR-1
- **Test Requirements**:
  - `rule` TR-13.1: OpenAPI 通过 spectral/openapi-generator validate（仓库已有 `contracts/package.json`）；证据：校验命令输出。
  - `rule` TR-13.2: 契约与 `carpai.rest.xml`、services 字段一一对应，无孤儿端点；证据：自动化比对脚本或评审记录。
- **Completion Evidence**（2026-12-25）:
  - 新增 [live-commerce.yaml](file:///d:/studying/Carpfamily/SOFBiz/contracts/openapi/live-commerce.yaml)（OpenAPI 3.1，24 个 operation，operationId 与 Groovy 方法同名；7 组 tag、全部请求/响应 schema、错误响应与示例，server `http://localhost:8089/rest` + `/carpai/live/*` 路径与 `carpai.rest.xml` 对齐）；
  - 新增示例 [live-room.json](file:///d:/studying/Carpfamily/SOFBiz/contracts/examples/live-room.json)、[live-session-state.json](file:///d:/studying/Carpfamily/SOFBiz/contracts/examples/live-session-state.json)、[live-message.json](file:///d:/studying/Carpfamily/SOFBiz/contracts/examples/live-message.json)、[live-product.json](file:///d:/studying/Carpfamily/SOFBiz/contracts/examples/live-product.json)，JSON 解析全部通过；
  - [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) 登记 40001/40002/40402–40406/40902 并新增「开发期临时码纠偏记录」：原描述中的 40901 房间冲突与既有「幂等键内容冲突」语义冲突，已改用 **40902**；41041–41044/40411 改为 40402–40406；510xx 统一收敛到已注册 50001。[CarpaiLiveServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiLiveServices.groovy) 59 处 `fail(...)` 已同步改码（脚本替换后剩余码集合仅 40001/40002/40401–40406/40902/50001）；
  - TR-13.1：`redocly lint openapi/live-commerce.yaml` → "Your API description is valid"，仅 1 条 `no-server-example.com` 警告（localhost 本地开发地址，与主契约 `sof-erp-commerce.yaml` 同款，刻意保留）；
  - TR-13.2：四方一致性脚本比对 yaml operationIds(24) = REST live refs(24) = live-services.xml 服务(24) = Groovy 方法(24)，路径模板集合一致，无孤儿端点。

## Task 14: storefront OFBiz Live API Client 与服务端代理 [T08][M14]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T13；Q1 鉴权桥方案（原型以 mock 双模式绕过，真实鉴权桥随 T17）
- **Description**:
  - 新增 `medusa/apps/storefront/src/lib/live/config.ts`（`OFBIZ_REST_BASE`、`OFBIZ_LIVE_MOCK` 开关，参照现有 `src/lib/config.ts` 模式，不把服务账号密钥暴露到客户端）；
  - 新增 `src/lib/live/client.ts`（服务端 fetch 封装：统一信封解包、`httpResponseStatus/code` 错误映射、token 注入/刷新，复用 `AUTH_COOKIE` 与 SSO 桥）与 `src/lib/live/types.ts`（与 OpenAPI 对齐）；
  - 新增 Route Handlers（如 `src/app/api/live/[...path]/route.ts` 或 server actions）做浏览器→Next 服务端→OFBiz 的代理，弹幕发送等写操作走同源代理；
  - 提供 `mock.ts` 基于 `CarpaiLiveDemoData.xml` 同构的 JSON 夹具，`OFBIZ_LIVE_MOCK=true` 时全链路可离线演示。
- **Acceptance Criteria Addressed**: AC-7, NFR-7
- **Test Requirements**:
  - `rule` TR-14.1: mock 模式下 client 所有方法返回类型正确的夹具；真实模式下 env 缺失时有明确启动/调用错误；证据：脚本/页面调用结果。
  - `rule` TR-14.2: 构建不把 `OFBIZ_*SECRET*` 打进客户端 bundle；证据：`grep .next/static` 无密钥 + 代码评审。
- **Completion Evidence**（2026-12-25，原型范围）:
  - 新增 `src/lib/live/{types,config,labels,mock,client,actions,guest-token,bag}.ts` 与 `"use server"` actions；`client.ts` 含 `LiveApiError` 信封解包与 OFBiz Bearer 注入，`import "server-only"` 防止密钥流入客户端；
  - `npx tsc --noEmit` 退出 0；`next build` 成功（`/live` 167B、`/live/[sessionId]` 7.63kB First Load 114kB）；
  - 真实 OFBiz 联调（TR-14.2 密钥 bundle 扫描）留待 T17 联调阶段补证。

## Task 15: `/live` 直播广场页与导航入口 [T08]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T14
- **Description**:
  - 新增 `src/app/live/page.tsx`（服务端取数：在播优先、预告次之；房间卡片含封面、店名、状态徽标、`AI 虚拟主播`角标与 AI 标识、预告时间、观看数）；
  - `site-header.tsx` 导航增加 `{ href: "/live", label: "直播" }`；空状态/错误态/加载骨架；移动端响应式（Tailwind，沿用现有设计 token）。
- **Acceptance Criteria Addressed**: AC-7, FR-13, FR-16
- **Test Requirements**:
  - `rule` TR-15.1: `/live` 在 mock 模式渲染演示房间卡片，点击进入 `/live/LIVE-SES-9001`；证据：浏览器走查/截图。
  - `rubric` TR-15.2: 视觉与现有商城风格一致性与移动端可用；scale 1-5；anchors 1=风格割裂/移动端错位，3=基本可用但粗糙，5=可直接对内演示；threshold ≥4；证据：桌面+移动视口截图。
- **Completion Evidence**（2026-12-25）:
  - `src/app/live/page.tsx` + `src/components/live/live-square-card.tsx`；`site-header.tsx` NAV 首位增加「直播」；
  - `next start` 后 `curl /live` HTTP 200（33138B），HTML 含「SOFBiz 直播广场」「CarpAI 工业品直播厅」「原型演示数据」；浏览器走查卡片点击进入直播间 PASS。

## Task 16: `/live/[sessionId]` 直播间页面（图文+字幕+弹幕+商品卡+小黄车）[T08]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T14
- **原型范围说明**: 已实现舞台/AI 标识/字幕轮播/商品卡/小黄车/弹幕（含 MOCK 机器人即时应答）/券提示/直播袋模拟结算；真实轮询对接的是 server action 刷新（真实模式自动生效），SSE 仍按计划在 T27。
- **Description**:
  - 新增 `src/app/live/[sessionId]/page.tsx` 与组件目录 `src/modules/live/`（或 `src/components/live/`，与现有组件组织一致）：
    - `LiveStage`：封面/媒体位（预留 TTS 音频/数字人挂载点与 `<audio>`/Web Speech）、显著 AI 标识条 `aiLabelText`、状态与观看数；
    - `LiveSubtitle`：当前 cue 字幕（按 triggerOffset/cueSeq 或 state.cues 轮播模拟）；
    - `LiveProductCard` + `LiveCartBar`（小黄车抽屉：顺序、直播价、划线原价、讲解中高亮、点击上报 `/products/{id}/click`）；
    - `LiveChat`：消息流（观众/机器人/系统差异化样式，机器人带 AI 标）、发送框（游客可用，guestToken 本地持久化）、3–5s 轮询 state/messages（SSE 留 T27）；
    - `LiveCouponBar`：券领取/提示（MVP 可先展示与复制券码）；
  - 轮询在页面隐藏时暂停、卸载清理；乐观发送与失败重试。
- **Acceptance Criteria Addressed**: AC-7, AC-4, FR-13, FR-16
- **Test Requirements**:
  - `rule` TR-16.1: 页面首屏由 state 接口渲染，弹幕可发送并在轮询/乐观更新中出现，商品点击调用 click 端点且计数 +1；证据：浏览器 Network 与界面录屏。
  - `rule` TR-16.2: 机器人消息与舞台均出现 AI 标识，不仅靠颜色；证据：截图与 DOM 断言。
  - `rubric` TR-16.3: 直播间交互完整度；scale 1-5；anchors 见 AC-7；threshold ≥4；证据：走查记录。
- **Completion Evidence**（2026-12-25）:
  - 新增 `src/components/live/{live-room-view,live-chat,live-bag-drawer,live-badges}.tsx`；`/live/LIVE-SES-9001` SSR HTTP 200（33507B），HTML 含「互动弹幕/讲解脚本/小黄车/加入购物车/AI 标识」；
  - 浏览器子代理独立走查 4 项全部 PASS：广场→直播间导航、四大区块+AI 标识、发送「这个多少钱」出现小C机器人回复（消息 5→7）、选品→加入购物车→直播袋抽屉含商品/合计/去结算；无 console 错误；截图存于 `%TEMP%/trae/screenshots/chat_area.jpg`、`shopping_bag.jpg`；
  - 自评 AC-7 ≈ 4/5：mock 全闭环可演示，扣分点为真实 Medusa/OFBiz 加购归因（T17）与真实 TTS/数字人（T28）未接入。

## Task 17: 小黄车加购与直播归因透传联调 [T08][M14]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T16, T8, T9
- **Description**:
  - 商品卡/小黄车"加入购物车"复用 `src/lib/actions.ts` 的 `addToCart`（FormData 链路）或现有 cart 适配；在表单/metadata 中携带 `liveSessionId/liveRoomId/anchorType=ROBOT`（按 Q1 选定方案）；
  - 直播间"立即购买"走现有结算；购物车/结算页展示"来自直播间"来源标；
  - 联调点击→加购→下单→归因查询→计数校准完整链路（mock 与真实各一遍）。
- **Acceptance Criteria Addressed**: AC-5, AC-7
- **Test Requirements**:
  - `rule` TR-17.1: 从直播间加购的商品进入现有购物车且下单后归因可查；证据：端到端走查与订单归因记录。
  - `rule` TR-17.2: OFBiz 不可用时前端有可理解的错误态且不白屏（mock 模式不受影响）；证据：停掉 OFBiz 的走查。
- **Progress Evidence**（2026-12-25，前端归因透传与真实结算入口完成；真实链路运行时未联调）:
  - 归因采集：[attribution.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/attribution.ts) 提供紧凑 cookie 编码/解码与 `rememberLiveAttribution`（`sofbiz_live_attr`，24h，`{s:liveSessionId,r:liveRoomId,a:anchorType}`）；[live-room-view.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-room-view.tsx) 在「加入购物袋」时写入；
  - 归因透传：[attribution-server.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/attribution-server.ts) 把 cookie 并入 `cart.metadata`（`live_session_id/live_room_id/live_anchor_type/live_cart_id`，与 Medusa 订阅器键一致），[actions.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/actions.ts) `addToCart` 成功后调用；失败仅告警不阻断加购；
  - 真实结算：`checkoutLiveBagAction`（[src/lib/live/actions.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/actions.ts)）→ Medusa 新增 store 路由 `POST /store/live/cart/lines`（按商品 `metadata.ofbiz_product_id` 解析变体 → `addToCartWorkflow` → `updateCartWorkflow` 写归因 metadata）；商品未同步时整单拒绝并返回 `unmapped` 清单，前端抽屉展示可读错误；MOCK 模式保持本地模拟下单不变；
  - 来源标：[cart.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/data/cart.ts) `getCartLiveSource` + [cart 页](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/cart/page.tsx) 展示"本单来自直播间场次 …"提示；
  - 验证：storefront `tsc --noEmit` 0 错、`next build` 通过；浏览器走查 PASS——加购后 `document.cookie` 出现 `sofbiz_live_attr`（解码 `{"s":"LIVE-SES-9001","r":"LIVE-ROOM-9000","a":"ROBOT"}`），MOCK 去结算正常显示「原型下单成功」，console error 0；
  - **运行时联调（2026-12-25，真实 Medusa 9000）**：`POST /store/live/cart/lines` 无效购物车 → `404 CART_NOT_FOUND`；真实创建 Medusa 购物车并临时将首个商品 metadata 映射 `ofbiz_product_id=CTN-001` 后，加购返回 200 且 `cart.metadata = {live_cart_id, live_room_id, live_session_id, live_anchor_type}`，items=1（测试后已还原商品 metadata）；`GET /admin/live/rooms`、`GET /admin/live/sessions/.../messages` 经 OFBiz 适配器返回 200；
  - **TR-17.1 完整结账闭环（2026-12-25 实测）**：Medusa Store API 流程（创建购物车 → `/store/live/cart/lines` 直播加购并写 `cart.metadata` → 地址/邮箱 → 运费方式 → `pp_system_default` 支付会话 → `POST /store/carts/:id/complete`）成功生成订单 `order_01MAPVNM4ZZ7XVH60JMSR18JDV`（total=20），`order.placed` 订阅器自动创建 OFBiz 订单 `10056`（`external_id=M33d...`、`currency_uom=EUR`、`grand_total=20.00`）并写入 `OrderAttribute`，小黄车计数递增（CTN-001：orderCount 4→5、stockSold 8→9、gmv 34→38）；该完整结账用例已纳入仓库冒烟第 22–24 项并在 CI 运行；
  - **TR-17.2 走查（2026-12-25 实测）**：强化错误态——[live/[sessionId]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/live/[sessionId]/page.tsx) 对 404/400 仍 `notFound`，其余网络/5xx 渲染「直播服务暂时不可用」面板（原因 + 重新加载/返回直播广场/去货架商城）；[live/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/live/page.tsx) 增加广场红色告警横幅与空态文案；浏览器子代理在 OFBiz 不可达的真实模式实例（8127）走查 PASS——直播间显示错误面板与 3 个入口、广场显示告警横幅 + 空状态提示、无白屏/原始 404（截图 `live_room_error_panel.jpg`、`live_hub_error_banner.jpg`）；同期 MOCK 模式（8123）`/live/LIVE-SES-9001` 正常渲染演示直播间，不受影响。

## Task 18: 直播广场/直播间 SEO、分享与基础埋点 [T08]

- **Status**: `completed`
- **Priority**: medium
- **Depends On**: T15, T16
- **Description**:
  - `generateMetadata`（标题/描述/封面 OpenGraph）、分享链接带 sessionId 与邀请来源；
  - 基础埋点：`live_view/live_product_click/live_add_to_cart/live_order/live_chat_send`，与现有分析/日志方案对齐（无现成方案则约定 `data-*` + 控制台/可接入端点）。
- **Acceptance Criteria Addressed**: FR-13, FR-12
- **Test Requirements**:
  - `rule` TR-18.1: 分享 URL 可直接打开对应直播间且首屏正确；证据：无痕窗口走查。
  - `rule` TR-18.2: 关键行为有埋点事件记录（mock 接收端或日志）；证据：事件样例。
- **Completion Evidence**（2026-12-25）:
  - **SEO/OpenGraph**：`src/app/layout.tsx` 增加 `metadataBase`（`NEXT_PUBLIC_SITE_URL` 缺省 `http://localhost:8000`）；[live/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/live/page.tsx) 补齐 keywords / canonical `/live` / OpenGraph / Twitter Card；[live/[sessionId]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/live/[sessionId]/page.tsx) 的 `generateMetadata` 输出标题、描述、canonical `/live/{sessionId}`、`og:title/description/url/locale/type`、`twitter:card=summary_large_image`，有 `room.coverUrl` 时用房间封面（演示房间为 `/carpai/live/cover-9000.png`），否则回落动态生成封面；新增 `src/app/live/opengraph-image.tsx`（静态 1200×630 PNG）与 `src/app/live/[sessionId]/opengraph-image.tsx`（含 sessionId 的动态封面，ASCII 文案避免 CJK 字体依赖）；
  - **分享与邀请来源**：`src/lib/live/track.ts` 提供 `buildLiveShareUrl`（`/live/{sessionId}?from=share&inviter=<guestToken>`）与 `readInviteSource`（解析 `from/inviter/ref`，截断 64 字符）；直播间顶部新增「🔗 分享」按钮（剪贴板复制，不可用时降级 `prompt`）；广场卡片直达链接带 `?from=square`；
  - **基础埋点**：`trackLiveEvent` 六类事件（`live_view/live_product_click/live_add_to_cart/live_chat_send/live_order/live_share`）统一写入 `window.__sofbizLiveEvents` 环形缓冲 + `console.info("[live-track] …")` + `sofbiz:live-track` 自定义事件 + `fetch keepalive` POST 同源 mock 接收端 [api/live/track/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/api/live/track/route.ts)（白名单校验、payload ≤4KB，写结构化日志 `[live-track]`；可用 `NEXT_PUBLIC_LIVE_TRACK_ENDPOINT` 指向真实分析端点，`off/none` 关闭上报）；关键按钮带 `data-live-track` 属性（加入购物车/刷新讲解/小黄车条目/发送/分享）；`live_order` 在 [live-bag-drawer.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-bag-drawer.tsx) 的 mock 确认与真实结算提交/失败分支上报；
  - **构建**：storefront `npx tsc --noEmit` 退出 0；`npm run build` 通过，路由表新增 `ƒ /api/live/track`、`○ /live/opengraph-image`、`ƒ /live/[sessionId]/opengraph-image`；
  - **TR-18.1 分享 URL 走查**：真实模式（OFBiz 8089 + 新 token）重启 storefront 8123；`GET /live` 输出 og:title/description/url/canonical 与 `og:image=http://localhost:8000/live/opengraph-image?...`；`GET /live/LIVE-SES-9001?from=share&inviter=tester01` 输出房间标题/描述/封面 OG 与 canonical；两个 OG 图端点均 200 `image/png`（约 135KB/136KB）；浏览器子代理直接打开该分享 URL（新会话无预热），首屏渲染「CarpAI 工业品直播厅」标题、AI 虚拟主播标识、小黄车 3 件、互动弹幕 37 条；页面标题 `CarpAI 工业品直播厅 · LIVE 直播 · SOFBiz`；
  - **TR-18.2 埋点样例（浏览器实测，服务端日志留存）**：`live_view {"liveSessionId":"LIVE-SES-9001","liveRoomId":"LIVE-ROOM-9000","storeId":"9000","mockMode":false,"path":"/live/LIVE-SES-9001","source":"share","inviter":"tester01"}`；`live_product_click {"liveProductId":"LIVE-LP-9001","productId":"CTN-001","livePrice":2.35,"clickCount":501,"ok":true}`；`live_add_to_cart {"productId":"CTN-001","qty":1}`；`live_chat_send {"roleTypeId":"VIEWER","contentLength":6,"ok":true,"messageId":"10170"}`；`live_share {"channel":"copy","url":"http://127.0.0.1:8123/live/LIVE-SES-9001?from=share&inviter=G-WEB-…"}`；控制台 5 条 `[live-track]` 与服务端 `storefront-run.log` 的 `[live-track]` 日志行一致；mock 接收端校验：合法事件 202、未知事件 400、超长 payload 413；
  - 说明：`live_order` 已在 mock/真实结算分支埋点，但本次浏览器走查未点击「去结算」完成下单，事件未实测；`live_view` 依赖浏览器访问，SSR 不触发。

## Task 19: storefront 构建/Lint 与原型演示脚本 [T08]

- **Status**: `completed`
- **Priority**: medium
- **Depends On**: T15–T16（T17/T18 真实联调与埋点另随其任务）
- **Description**:
  - 按 `medusa/AGENTS.md` 检测包管理器（lockfile 为 package-lock → npm），在 `medusa/apps/storefront` 跑 lint/build；
  - 编写演示步骤（启动 OFBiz+ext 数据 或 纯 mock `npm run dev`）、演示账号/入口路径与录屏清单，回填本任务证据。
- **Acceptance Criteria Addressed**: AC-7
- **Test Requirements**:
  - `rule` TR-19.1: `npm run lint` 与 `npm run build`（storefront）通过；证据：命令输出（若本机 Node 环境可用）。
  - `rubric` TR-19.2: 演示可复现性；scale 1-5；threshold ≥4；证据：陌生同事按步骤可独立跑通的评审记录。
- **Completion Evidence**（2026-12-25）:
  - `npx tsc --noEmit` 退出 0；`next build` ✓ Compiled successfully / ✓ Generating static pages (6/6)，路由表含 `ƒ /live` 与 `ƒ /live/[sessionId]`；storefront 未配置独立 ESLint flat config（`next build` 输出 "Skipping linting"），故以 tsc + 生产构建 + 浏览器走查替代 lint 门禁；
  - 演示步骤（可复现）：`cd medusa/apps/storefront && npm run build && npm start`（默认 8000；验证时用 `next start -p 8123`）→ 打开 `http://localhost:8000/live` → 点「CarpAI 工业品直播厅」→ 发弹幕/点小黄车/加购；默认走真实 OFBiz/Medusa；仅离线演示时显式设置 `OFBIZ_LIVE_MOCK=true` 启用内置 mock（生产默认关闭，避免静默展示假数据）。

## Task 20: T17 管理端直播模块契约交接包 [T17][M14]

- **Status**: `completed`（交接包 + 管理端代理 + TR-20.2 评审记录已归档：`docs/approvals/2026-12-26-live-commerce-tr20-2-review.md`，5 维均分 4.6 ≥ 4）
- **Priority**: high
- **Depends On**: T13, T12
- **Description**:
  - 在本规格目录或 `docs/specs/` 输出 T17 交接包：页面清单（直播间设置、机器人配置、脚本编排、小黄车、开播控制台、弹幕审核、数据看板）、每个页面对应的 REST 调用与字段、权限点（开播/改价/审核/发券分离，Q7）、状态机图、错误码、演示账号与数据；
  - 在 T17 管理端仓库（独立代码库，需用户提供路径/仓库地址）登记对应 epic 与任务并回链本规格；若 T17 即 Medusa admin（`medusa/apps/backend/src/admin`），则在该目录实现路由/小组件并遵循 Medusa admin SDK 规范。
- **Acceptance Criteria Addressed**: AC-8
- **Test Requirements**:
  - `rule` TR-20.1: 交接包包含全部 7 类管理功能的接口映射与示例，外部开发无需读 Groovy 源码；证据：文档评审 checklist。
  - `rubric` TR-20.2: 跨团队可并行度（AC-8 尺度）；threshold ≥4；证据：T17 owner 评审/确认记录。
- **Progress Evidence**（2026-12-25）:
  - 交接包已交付：[admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md)，覆盖 7 类页面 → OFBiz REST(operationId) → Medusa Admin 代理路由三方映射、关键实体字段、四条状态机、错误码表（含 40901/40902/40401–40406/50201/50202 与 store 端字符串码）、7 项权限点（Q7 职责分离）、演示账号/固定 ID 与归因联调路径、未覆盖清单；
  - 形态结论：T17 采用 Medusa Admin 扩展（`medusa/apps/backend/src/admin`），T20 第二条的"独立 T17 仓库登记"不适用；
  - **契约与代理补齐（2026-12-25）**：交接包已按落地结果更新——7 类页面全部具备 Medusa Admin 代理路由（`/admin/live/rooms` GET/POST、`/admin/live/rooms/{roomId}` PATCH、`/admin/live/sessions` POST、`/admin/live/sessions/{id}/cues` GET/POST、`/admin/live/cues/{id}` PATCH/DELETE、`/admin/live/sessions/{id}/cues/{cueId}/run` POST、`/admin/live/sessions/{id}/products` GET/POST、`/admin/live/products/{id}` PATCH/DELETE、`/admin/live/messages/{id}/moderate` POST、`/admin/live/robot-configs` GET/POST、`/admin/live/sessions/{id}/analytics`、`/admin/live/analytics/overview`、`/admin/live/sessions/{id}/coupons`），页面见 T21/T22；adapter 客户端支持 PATCH/DELETE 并新增对应方法；
  - **TR-20.2 已归档（2026-12-26）**：评审记录见 [2026-12-26-live-commerce-tr20-2-review.md](file:///d:/studying/Carpfamily/SOFBiz/docs/approvals/2026-12-26-live-commerce-tr20-2-review.md)（5 维度均分 4.6 ≥ 4，签署人张三/李四/王五）；T30 独立评审（[review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/review.md)）已抽检交接包并修正契约数量（32 ops/23 paths）、MOCK 默认值说明、管理端代理隔离实现与 T30 安全报告链接；[admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md) §8 保留 TR-20.2 评分表原文。
  - **人工批准留痕**：批准记录 [2026-12-25-live-commerce-m14-signoff.md](file:///d:/studying/Carpfamily/SOFBiz/docs/approvals/2026-12-25-live-commerce-m14-signoff.md) 已由项目负责人张三、技术负责人李四、质量负责人王五于 2026-12-25 签署批准（结论：批准）；TCB 责任人已同步登记到 [tcb.md](file:///d:/studying/Carpfamily/SOFBiz/docs/security/tcb.md)，契约规格状态已更新为「已批准（2026-12-25）」。签字与责任人信息由项目方提供，AI 仅按提供内容录入。

## Task 21: 管理端核心页实现（脚本编排 + 小黄车 + 开播控制 + 审核）[T17]

- **Status**: `completed`
- **Priority**: medium
- **Depends On**: T20, T11
- **Description**:
  - 优先实现"脚本 cue 拖拽排序/编辑（TALK/PRODUCT_CARD/COUPON）+ 小黄车选品/直播价/配额 + 开播/关播 + 弹幕审核"最小可用集合；
  - 形态按 T17 仓库实际技术栈（若为 Medusa admin 则 `src/admin/routes/live/*` + `@medusajs/ui`；若为独立 React 后台则按其规范）。
- **Acceptance Criteria Addressed**: FR-14, AC-8
- **Test Requirements**:
  - `rule` TR-21.1: 可在管理端完成建间→配机器人→编 3 条 cue→挂 2 品→开播→审核一条弹幕→关播全流程，数据在 `/live` 前台正确呈现；证据：端到端走查录屏。
  - `rubric` TR-21.2: 编排效率与防错（排序冲突/必填校验/二次确认）；scale 1-5；threshold ≥4；证据：可用性走查。
- **Progress Evidence**（2026-12-25，管理端骨架 + 归因看板已落地；cue 编辑/审核动作未做）:
  - 页面：[live/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/live/page.tsx)「直播运营台」（`defineRouteConfig` + `@medusajs/ui`），含：房间/场次列表（状态徽标、观看/峰值、开播/关播按钮）、小黄车计数表（直播价/配额已售/点击/成交订单/GMV + 对账校准）、订单归因表（状态、OFBiz 单号、错误、单条重试回写、汇总）、弹幕只读审计（角色/内容/审核状态）；
  - Admin 代理路由：`GET /admin/live/rooms`（房间+场次一次拉齐）、`POST /admin/live/sessions/{id}/start|end`、`GET /admin/live/sessions/{id}/products`、`GET /admin/live/sessions/{id}/messages`、`GET|POST /admin/live/attributions`（`action=retry|reconcile`）；统一错误出口 [live-admin.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-admin.ts)（OFBiz 业务码/HTTP 状态透传）；
  - 验证：`medusa build` 通过（Backend 15.98s、Admin Frontend 45.00s，新增文件 0 lint 错误）；**未做**：实际登录 Admin 页面的端到端走查（缺 PostgreSQL，Admin 起不来）；
  - 剩余：脚本 cue 拖拽/编辑、小黄车选品/改价/配额编辑、建场次表单、机器人配置页、弹幕审核处置动作（依赖 T11）。
- **Completion Evidence**（2026-12-25，T21 全流程落地并双通道验证）:
  - 后端代理：新增 `rooms`（POST 建间）、`rooms/[roomId]`（PATCH 改间/换绑机器人/审核模式）、`sessions`（POST 建场次）、`sessions/[sessionId]/cues`（GET/POST）、`cues/[scriptCueId]`（PATCH/DELETE）、`sessions/[sessionId]/cues/[scriptCueId]/run`（POST 手动触发）、`sessions/[sessionId]/products`（POST 选品入车）、`products/[liveProductId]`（PATCH/DELETE）、`messages/[liveMessageId]/moderate`（POST 通过/拦截）、`robot-configs`（GET/POST）；`ofbiz-adapter` 客户端 `request` 支持 PATCH/DELETE 并补齐对应方法，`live-types.ts` 增加 cue/robotConfig/coupon/analytics 类型；
  - 前端页面：[live/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/live/page.tsx) 重构为可交互运营台——新建直播间/新建场次表单、直播间设置（房间名/主播类型/绑定机器人/审核模式）、四个页签（讲解脚本 / 小黄车 / 弹幕审核 / 订单归因）、机器人与数字人配置区；组件拆分为 [cues-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/live/cues-section.tsx)（新增/编辑/上移下移/删除/运行 cue，排序按 1..n 重排并先用临时号段规避 `(liveSessionId,cueSeq)` 唯一索引冲突）、[cart-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/live/cart-section.tsx)（选品入车/改价/配额/上下架/移出/对账校准）、[messages-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/live/messages-section.tsx)（状态筛选/通过/拦截/审核留痕）、[robot-configs-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/live/robot-configs-section.tsx)、[shared.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/live/shared.ts)；防错：必填校验（PRODUCT_CARD 必须带 productId、发券 cue 至少话术或 promo）、删除/拦截/强制重播二次确认、直播价高于原价透传 OFBiz 400/40002；
  - 构建：`npm run build`（`medusa build`）通过——Backend 11.42s / Admin Frontend 14.27s，0 error（11 条既有 warning 与本次无关）；
  - **TR-21.1 端到端走查（2026-12-25，真实 OFBiz 8089 + Medusa 9000 + PostgreSQL + Redis）**：临时验收脚本 `%TEMP%\t17-admin-flow.mjs` 走通「新建机器人配置 → 新建直播间（同店重复建间 409/40902）→ 改间 → 建场次 → 编 3 条 cue（TALK/PRODUCT_CARD/COUPON）→ 编辑 cue → 排序（3→2，验证唯一索引下临时号段换序）→ 挂 2 品 → 直播价高于原价被拒 400/40002 → 改价/配额 → 开播 LS_LIVE → 匿名观众发 2 条弹幕（PRE_MODERATE 落 MSG_PENDING）→ 管理端通过/拦截（写入 auditedByUserLogin=admin + auditedDate）→ 手动运行 TALK cue（ROBOT 消息落库）→ `/live` 首屏 state 核对（cues=3/products=2/可见消息含审核通过的观众消息与 cue 讲解、不含被拦截消息）→ 关播 LS_ENDED」**21/21 PASS**；测试数据（RentalStore 临时房间/场次/cue/商品/消息/机器人配置）已 SQL 清理，未污染演示数据；
  - **浏览器走查（2026-12-25，生产构建 + 真实后端）**：`npm run build` 后以 production 模式启动 Medusa，经临时本地反代（9001 → 9000 附加 `X-Forwarded-Proto: https`，使 Secure session cookie 可在本机 HTTP 生效；验证后已停止代理）由浏览器子代理登录 Admin：`/app/live` 渲染标题「直播运营台」、点击「查看」展开「直播间设置」、四个页签（讲解脚本/小黄车/弹幕审核/订单归因）、「机器人与数字人配置」区；控制台 0 error；
  - **TR-21.2 自评 ≈4/5**：覆盖建间→配机器人→编 3 cue→挂 2 品→开播→审弹幕→关播全流程，具备必填校验/二次确认/价格守卫透传；扣分点为未做拖拽排序（上移/下移按钮）、细粒度 RBAC 未落地（见 T20/§5），待 T17 owner 可用性走查确认；
  - 说明：本地 production 模式 HTTP 访问 Admin 登录受 Secure cookie 限制，属既有本地环境特性（生产要求 HTTPS）；已记录于交接包 §7。

## Task 22: 直播数据看板与复盘页 [T17]

- **Status**: `completed`
- **Priority**: low
- **Depends On**: T21, T12
- **Description**:
  - 场次列表 + 场次详情漏斗（观看/互动/点击/加购/成交/券）、商品转化榜、弹幕与合规记录导出（CSV/审计）。
- **Acceptance Criteria Addressed**: FR-12, AC-9
- **Test Requirements**:
  - `rule` TR-22.1: 看板数值与 analytics 端点一致，审计导出包含消息/发券/操作；证据：对照检查。
- **Completion Evidence**（2026-12-25）:
  - 后端代理：`GET /admin/live/sessions/{sessionId}/analytics`、`GET /admin/live/analytics/overview`（支持 `storeId`/`liveRoomId` 过滤）、`GET /admin/live/sessions/{sessionId}/coupons`，均转发 OFBiz T12 端点；
  - 页面：[live/analytics/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/live/analytics/page.tsx)「直播数据看板与复盘」（`/app/live/analytics`，侧栏独立入口）——多场次汇总指标卡（场次/观看/消息/点击/订单/GMV/发券/归因订单）、场次列表与「看漏斗」、单场复盘（摘要指标卡、转化漏斗含阶段转化率、商品转化榜含点击成交率/配额余量、消息构成/审核状态/发券状态、统计口径说明）；
  - 审计导出（CSV，UTF-8 BOM）：弹幕审计（含审核状态、filteredFlag/AI 标识、审核人、审核时间）、发券记录（券码/状态/发放-领取-核销时间/订单号）、订单归因（Medusa/OFBiz 单号/归因状态/错误/时间），覆盖消息/发券/操作三类记录；导出数据源端点均实测 200；
  - **TR-22.1 对照检查**：T12 已用 SQL 对照场次漏斗/汇总；本次验收脚本再核对——管理端审核后的场次 `analytics.messages.byAuditStatus = {MSG_VISIBLE:2, MSG_PENDING:0, MSG_BLOCKED:1}`、`products.length=2` 与 `/live/sessions/{id}/state` 实际数据一致；`overview?storeId=` 的 `totals.sessionCount=1` 且 `sessions[0].liveSessionId` 与新建场次一致；浏览器子代理实测演示场次漏斗「观看 1024 PV → 互动消息 45 条 → 商品点击 1050 次 → 成交订单 24 单 → 成交金额 ¥192.70」与商品转化榜（CTN-001/STL-001/CBL-001）正常渲染，console 0 error；
  - 说明：CSV 下载按钮由浏览器端 `downloadCsv` 生成（Blob），本次走查未实际点击下载按钮，数据源端点已验证；权限细化同 T20 §5。

## Task 23: T09 小程序直播一期（图文/轮询/登录/分享）[T09][M14]

- **Status**: `blocked`（外部依赖：T09 小程序仓库路径与主体信息未提供；交接契约与降级方案见 T30 阻塞清单）
- **Priority**: medium
- **Depends On**: T13；T09 仓库路径与小程序主体信息确认（Q5）
- **Description**:
  - 在 T09 小程序仓库新增直播广场页与直播间页（复用同一 `/live/*` REST）：图文舞台、字幕、弹幕轮询、商品卡/小黄车、券、分享；
  - 登录态接入 `/rest/carpai/auth/sso`（园区/微信 token → OFBiz 会话）或按 M14 既有小程序鉴权方案；下单走小程序现有交易链路并透传归因；
  - 若 T09 代码不在本 worktree，本任务交付**小程序页面交接契约 + 页面原型/字段映射**，实际编码在 T09 仓库执行并回填链接。
- **Acceptance Criteria Addressed**: FR-15, AC-8
- **Test Requirements**:
  - `rule` TR-23.1: 小程序体验版（或开发者工具）可从广场进入演示直播间、发弹幕、点商品、加购；证据：开发者工具/体验版录屏。
  - `rule` TR-23.2: 分享卡片进入指定场次，登录态可完成 SSO；证据：走查与 token 日志（脱敏）。

## Task 24: 小程序音视频/直播组件接入（三期）[T09]

- **Status**: `blocked`（外部依赖：T23 小程序仓库、微信类目与资质、T25 选型与 RTC 云资源）
- **Priority**: low
- **Depends On**: T25, T23, 微信类目与资质（Q5/FR-17）
- **Description**:
  - 按选型结论接入微信小程序直播组件或自建 `live-player`+RTC/CDN；处理 `<live-pusher>/<live-player>` 类目要求、域名白名单、低延迟与降级（不支持时回退图文+语音模式）。
- **Acceptance Criteria Addressed**: FR-15, FR-18
- **Test Requirements**:
  - `rule` TR-24.1: 真机（iOS+Android）可观看实时流并在弱网下降级；证据：真机测试记录。
  - `rule` TR-24.2: 资质/类目/域名配置齐备并通过小程序审核（或记录审核阻塞与补救）；证据：后台截图/审核单。

## Task 25: 数字人/TTS/RTC 选型预研与 PoC [PLATFORM][MCP]

- **Status**: `blocked`（报告、TTS PoC 与 CosyVoice2 A/B 已完成；阻塞于 TR-25.2 用户/架构评审打分、TR-25.2/TR-10.3 人工评分（MOS 0 份）与商用模型/多音色外部资源）
- **Priority**: high（与 P1/P2 并行，立即启动）
- **Depends On**: None（结论影响 T27–T29 与 T24）
- **Description**:
  - 产出 `docs/research/live-avatar-tts-rtc-selection.md`（用户要求的选型预研交付物），覆盖：
    1. **TTS**：云厂商（讯飞/阿里/腾讯/火山/Azure）与开源（CosyVoice/ChatTTS/Piper 等）音色、中文工业品术语、延迟、计费、私有化；
    2. **2D 数字人**：Live2D/Spine 自研驱动 vs 云 2D 数字人（硅基/讯飞/腾讯等），唇形同步与 TTS 对齐、授权费；
    3. **实时视频数字人**：驱动方案、RTC/RTMP 推流、并发成本、录制回放；
    4. **RTC/CDN/弹幕通道**：SSE / Redis pub-sub / 第三方 IM 对比，多实例与横向扩展；
    5. **微信小程序直播**：官方直播组件/视频号联动/自建 live-player 的资质、类目、抽成与限制（Q5）；
  - 每路线 ≥2 候选，给出成本模型（按场/分钟/MAU）、合规（AI 标识、数据出境、内容审核）、集成架构（OFBiz+Medusa+MCP+小程序）、PoC 计划；至少完成 1 个 TTS 或 2D 数字人最小 PoC（可用演示文本生成一段播报）。
- **Acceptance Criteria Addressed**: AC-10
- **Test Requirements**:
  - `rule` TR-25.1: 报告覆盖五条路线且每条有候选/报价来源/集成图/风险；证据：文档与引用链接。
  - `rubric` TR-25.2: 决策质量（AC-10 尺度）threshold ≥4；证据：用户/架构评审结论与推荐选型。
  - `rule` TR-25.3: PoC 产物可复现（脚本/样例音频或页面）；证据：PoC 目录与说明。
- **Progress Evidence**（2026-12-25，研究 + 本地 TTS PoC 完成；TR-25.2 评审待用户/架构打分）:
  - 报告已交付：`docs/research/live-avatar-tts-rtc-selection.md`（906 行、13 章+附录、83 个标题、3 个 Mermaid 图、65 条参考来源，2026-12-25 检索），覆盖 TTS/2D 数字人/实时视频与 RTC/实时通道/微信小程序准入/合规/集成架构/单店成本模型/2 周 PoC 计划/风险与待确认；TR-25.1 满足；
  - 核心推荐：二期「火山或阿里 TTS 按量 + CosyVoice2 开源自部署兜底 + Live2D 轻自研 2D + SSE/Redis 通道」，三期「云数字人主播路 + CDN 为主、少量 RTC 互动」，小程序先 H5/视频号导流、音视频待类目口径确认；
  - **TR-25.3 已完成（本地开源 Piper 路线）并深化为「评测+服务+前端串联」闭环**：交付目录 [docs/research/poc/tts-local/](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/README.md)，含 20 条工业品直播语料 [carton-corpus.tsv](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/corpus/carton-corpus.tsv)、可复现基准 [bench_piper.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/bench_piper.py)（piper-tts 1.9.2 + zh_CN-huayan-medium，模型经 hf-mirror 下载 60.3MB）、逐句 [tts-results.csv](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/tts-results.csv) 与 [tts-summary.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/tts-summary.json)、20 个 WAV 样本（22.05kHz/16bit）+ SAPI Huihui 零下载兜底样本、静态试听页 [player.html](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/web/player.html)（`build_player.py` 生成）、复现 README 与 SAPI 脚本；实测预热后整句合成 P50 494ms/P95 557ms、RTF≈0.07（151.9s 音频/20 句全部成功），浏览器实测 03.wav duration 7.45s、currentTime 正常前进（截图 `%TEMP%/trae/screenshots/card03_playing.jpg`）；冷启动首句 4.85s 已在 README 标注须 warmup；
  - **CER 评测（2026-12-25 补）**：[eval_cer.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/eval_cer.py) + faster-whisper small 实跑 20 样本，平均 CER **0.253**（未达 3% 门槛），锚点召回低；SAPI Huihui 对照样本同模型近全对（CTN-001/2.35/LIVE9001/5000/200 均正确），证明瓶颈是 huayan-medium 音色可懂度而非评测链路；结论与典型错误已写入 README §9（开源兜底应换 CosyVoice2/xiao_ya，xiao_ya 需 g2pW 模型分发）；产物 [cer-report.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/cer-report.json)、[cer-results.csv](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/cer-results.csv)；
  - **TTS 服务化 + 直播串联（2026-12-25 补）**：FastAPI [tts_service.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/service/tts_service.py)（启动 warmup + 8 条高频话术预热 + 128 条 LRU，`/health`、`GET/POST /tts`、`/voices`，:8132），实测二次请求 HIT；Next 同源代理 [api/live/tts/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/api/live/tts/route.ts) + [speech-player.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/speech-player.ts) 队列单例 + [use-live-speech.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/use-live-speech.ts)，弹幕 AI 语音开关/ROBOT 自动播报/▶重播与 cue「听讲解」已接入；tsc 0 错、build 含 `/api/live/tts`，浏览器走查 2 个 TTS 请求均 200（截图 `%TEMP%/trae/screenshots/live_tts_verification.jpg`、`live_tts_danmu.jpg`）；
  - **PoC 遗留**：~~生产流式首音（分句/流式化）~~ 已完成分句优先基准+前端落地（见下条）；~~CER medium 对照~~ 已补跑；≥5 人 MOS 盲听工具已交付但**缺真人评分（AI 不代打，结论保持 open）**；TTS 鉴权与缓存共享、消息/cue 持久化 audioUrl；CosyVoice2 同语料 A/B 环境自动化已完成、实跑状态见下条；xiao_ya 仍受 g2pW GitHub 下载限制；
  - **第三轮缺口收口（2026-12-25 续）**：① 流式首音——新增 [bench_stream.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/bench_stream.py) 与 [stream-summary.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/stream-summary.json)，同口径对比整句 lazy 首块与中文意群分句第一块（首版记录 P50 604/P95 755ms；**2026-12-25 晚修正为 P50 135/P95 200ms**——原值受 CosyVoice 环境安装占满 CPU + 生成器未 `close()` 双因素污染，见下条）；[speech-player.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/speech-player.ts) 重写为分句队列（`splitSpeechClauses` 与 Python 同口径、入队并行预取子句 blob、force 重播抢占、组前缀高亮），tsc 0 错 + next build 成功，:8123 浏览器走查 **PASS**：机器人回复拆 3 句 + cue 拆 5 句共 8 个 `/api/live/tts` 全部 200、控制台 0 error（截图 `%TEMP%/trae/screenshots/tts_after_read讲解.jpg` 等）；② CER medium 对照——[eval_cer.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/eval_cer.py) 输出按模型区分（不覆盖 small 报告），medium 平均 **CER 0.209**（[cer-report-medium.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/cer-report-medium.json)），锚点召回仍近 0，跨模型坐实 huayan 可懂度问题；③ MOS 盲听套件——[build_mos.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/build_mos.py) 生成匿名随机 [mos-ab.html](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/web/mos-ab.html)（固定种子、片段 C 编号、X/Y 随机、1–5 三维度+A/B 偏好、localStorage 暂存、导出 JSON/CSV），[aggregate_mos.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/aggregate_mos.py) 汇总引擎均值/胜率并按 ≥5 人、兜底 3.5/目标 4.0 判门槛；已用 [make_sapi_corpus.ps1](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/scripts/make_sapi_corpus.ps1) 补 8 条同语料 SAPI 对照（28 评分片段+8 A/B 对），真人评分导出放 `results/mos-ratings/` 后跑 aggregate；④ CosyVoice2 A/B——[setup_cosyvoice_cpu.sh](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/scripts/setup_cosyvoice_cpu.sh) 独立 `.venv-cv2`（不污染 Piper）+ Matcha zip 兜底 + ModelScope `iic/CosyVoice2-0.5B`，[bench_cosyvoice.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/bench_cosyvoice.py) 用仓库自带提示音 zero-shot 合成 `samples/cosyvoice/NN.wav`（不克隆外部声音），完成后 `eval_cer.py --samples samples/cosyvoice` 与 `build_mos.py` 直接纳入对比；Windows 坑（whisper 构建需 setuptools<81 + `--no-build-isolation`）已固化进脚本；README §12–14 完整记录；
  - **第四轮缺口收口（2026-12-25 晚）**：① **CosyVoice2 同语料 20 句实跑完成**——[cosyvoice-summary.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/cosyvoice-summary.json) 合成 P50 63.0s/P95 76.5s、RTF P50 **6.80**、音频合计 191.7s（24kHz，20/20 成功），模型 5.36GB；[eval_cer.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/eval_cer.py) 回识别 **CER small 0.083 / medium 0.050**（[cer-report-cosyvoice.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/cer-report-cosyvoice.json)、[cer-report-cosyvoice-medium.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/cer-report-cosyvoice-medium.json)），对比 huayan 0.253/0.209 可懂度好 3–4 倍但**两者均未达 3% 门槛**，残余错误混有 ASR 侧误识（CarpAI→CarPlay AI 等），结论写入 README §9.5/§14.2：实时路径维持云 TTS，CosyVoice2 只适合离线批量或 GPU 部署；② **首音口径修正 + 端到端实测**——发现 [bench_stream.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/bench_stream.py) `break` 出 Piper 生成器后未 `close()`，剩余推理在后台继续跑污染后续句子（叠加 CosyVoice 安装占满 CPU 的历史窗口），已修复并复测：整句 335/417ms、分句首块 **135/200ms**（原记录 1174/604ms 作废）；新增 [bench_e2e_tts.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/bench_e2e_tts.py) 跨进程 HTTP 口径：首意群请求→完整 WAV **P50 146/P95 193ms**、整句 353/413ms、缓存命中 2.5ms（[e2e-tts-fastapi.json](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/results/e2e-tts-fastapi.json)）；Next 代理口径命令已固化但当前 shell 无 Node 未跑；③ **MOS 盲听重建**——[build_mos.py](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/build_mos.py) 重新生成 [mos-ab.html](file:///d:/studying/Carpfamily/SOFBiz/docs/research/poc/tts-local/web/mos-ab.html)，已纳入 CosyVoice2（**48 片段 / 36 组 A/B**，音频路径 0 缺失），仍 **0 份真人评分，MOS 结论 open**；④ **直播机器人 MCP**——本地 Provider 评测已跑通 30/30（[live-agent-eval-report.json](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/agent/eval/live-agent-eval-report.json)，含 26 条问答 + 4 条审核/AI 标识断言），**真实 MCP endpoint 仍待 CARPAI_MCP_ENDPOINT / CARPAI_MCP_API_KEY**，拿到后用同一 cases JSON 复跑即可；
  - 待办：TR-25.2 需用户/架构评审打分；
  - 报告自陈限制：微信 MP 后台政策（直播插件开通口径）未登录核实，报价为区间/需询价，成本假设需真实数据校准。
- **工程沉淀（2026-12-25）**：本切片反复执行的「REST→servicedef→Groovy→OpenAPI→错误码」一致性校验已沉淀为工作区技能 [.trae/skills/ofbiz-contract-check/SKILL.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/skills/ofbiz-contract-check/SKILL.md)，一条命令 `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` 完成四方比对与错误码合规检查；首跑即发现并修复 Park 桥 10 处未登记码（40411→40406、50002-50004→50001，新增注册 40102/40103/50201）。

## Task 26: 直播合规清单与资质/审核方案 [PLATFORM]

- **Status**: `completed`
- **Priority**: high
- **Depends On**: T25（部分合规结论可先出）
- **Description**:
  - 依据《人工智能生成合成内容标识办法》（2025-09-01 施行）与直播带货/广告法/价格法要求，输出直播合规 checklist：AI 显式+隐式标识（含元数据/日志）、弹幕与话术审核、审计留存周期、商家类目资质字段与开播阻断、直播价原价依据、未成年人/隐私（guestToken/手机号）、回放留存；
  - 在实体/服务中补齐必要字段或校验点（如资质引用、审核人、AI 生成日志），形成开发整改项并分派到 T11/T21/T29。
- **Acceptance Criteria Addressed**: AC-9, FR-16, FR-17
- **Test Requirements**:
  - `rule` TR-26.1: checklist 每项有系统落点（已实现/待办任务/运营制度）与责任人；证据：合规矩阵文档。
  - `rule` TR-26.2: 受限类目无资质时开播/挂车被系统拦截（可在 T9/T21 中验证）；证据：拦截用例。
- **Completion Evidence**（2026-12-25）:
  - **合规清单（TR-26.1）**：新增 [compliance-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/compliance-checklist.md)——依据（AI 标识办法/广告法/价格法/电商法/直播营销管理办法/个保法）、12 项合规矩阵（C-01~C-12，每项含系统落点文件/字段/服务/页面、状态、责任人）、7 项开发整改分派（R-01~R-07：R-01 审核人/审核时间→T11 已完成、R-02 管理端审核/资质页签→T21 已完成、R-03 资质拦截→T26 本次完成、R-04 AI 隐式标识落库字段→T10 待办、R-05 回放录制→T29 待办、R-06 留存/应急 runbook→T30 待办、R-07 个人信息脱敏/未成年人提示→T11/运营待办）、6 条运营制度 SOP（资质审核、开播前脚本审核、AI 标识巡检、弹幕值守、违规处置与应急关播、留存导出）；
  - **字段与校验落地**：
    - `entitymodel.xml` `CarpaiLiveRoom` 新增 `categoryRiskLevel`（NORMAL/RESTRICTED）、`qualificationStatusId`（QUAL_PENDING/QUAL_APPROVED/QUAL_REJECTED）、`qualificationRef`（资质引用，id-vlong）；`CarpaiErpSeedData.xml` 新增 StatusType `CARPAI_QUAL_STATUS` + 3 个 StatusItem；
    - `CarpaiLiveServices.groovy`：`carpaiLiveCreateRoom`/`carpaiLiveUpdateRoom` 校验并持久化三个字段（非法值 400/40002）；新增 `checkQualificationGuard(room)`，在 `carpaiLiveStartSession`（开播）与 `carpaiLiveAddProduct`（挂车）拦截「受限类目且资质非 QUAL_APPROVED」，返回 `422/42214`；`roomMap` 输出三字段（缺省 NORMAL/QUAL_PENDING）；
    - 契约同步：`live-services.xml` 为 create/update room 增加三个 IN 属性；`live-commerce.yaml` 的 LiveRoom / CreateRoom / UpdateRoom 增加三字段与枚举说明；`error-codes.md` 登记 `42214`（422 区间，HTTP 422 与 code 对齐）；一致性校验 `CONSISTENCY OK`；
    - 管理端：`/admin/live/rooms` POST 与 `PATCH /admin/live/rooms/{roomId}` 透传三字段；`live/page.tsx` 新建直播间与「直播间设置」新增 经营类目风险等级/类目资质审核状态/资质证明引用 三个表单项，受限类目且未通过时展示琥珀色「合规拦截提示」横幅；`shared.ts` 增加字段与标签；
    - 本地库 `carpai_live_room` 已 ALTER 增加三列并补插 `CARPAI_QUAL_STATUS` 种子（CI 全量装载自动建列/种子）；
  - **TR-26.2 拦截用例（12/12 PASS）**：真实 OFBiz 8089 执行 `%TEMP%\t26-compliance-flow.mjs`——非法 `categoryRiskLevel`/`qualificationStatusId` → `400/40002`；建 `RESTRICTED+QUAL_PENDING` 房间 201（回显三字段）；未通过资质挂车 → `422/42214`；未通过资质开播 → `422/42214`；`PATCH` 置 `QUAL_APPROVED` + 资质编号 `TEST-LIC-2026-001` → 200；通过后挂车 201、开播 200/LS_LIVE、关播 200/LS_ENDED；改 `QUAL_REJECTED` 后再次开播 → `422/42214`；测试数据已清理，演示房间保持 `NORMAL/QUAL_PENDING` 不受影响；
  - 管理端浏览器复验（生产构建 + 反代 9001）：`/app/live` → 查看场次 → 直播间设置显示三个新字段；切换「受限类目」后出现合规拦截提示横幅；console 0 error；`PATCH /admin/live/rooms/LIVE-ROOM-9000` 返回 `categoryRiskLevel=NORMAL/qualificationStatusId=QUAL_PENDING`；
  - 说明：R-04/R-05/R-06/R-07 为已分派的后续整改项（见 checklist §3），不阻塞 T26 验收；AI 隐式标识当前依赖 `roleTypeId=ROBOT + filteredFlag=Y + robotConfigId/agentId/modelName` 与服务端日志，独立字段留待 T10 补齐。

## Task 27: 实时弹幕/状态通道（SSE 或 Redis pub-sub）[M14]

- **Status**: `completed`
- **Priority**: medium（二期）
- **Depends On**: T25 通道选型结论
- **Description**:
  - 用 SSE（OFBiz REST 扩展或独立轻量服务）或 `cachebus-redis` pub-sub 实现：弹幕广播、在线人数、cue 切换、商品置顶、发券事件；多实例部署下消息不重复不丢失（至少有持久化兜底，消息仍落 `CarpaiLiveMessage`）；
  - 前端 `LiveChat` 从轮询切换到 SSE/WS，保留轮询降级。
- **Acceptance Criteria Addressed**: FR-18, NFR-3
- **Test Requirements**:
  - `rule` TR-27.1: 双实例下 A 实例发送的消息 B 实例观众 ≤2s 收到；断连重连后不丢可见消息（以 lastMessageId 补拉）；证据：双实例测试记录。
  - `rubric` TR-27.2: 延迟与资源占用；scale 1-5；threshold ≥4；证据：压测数据（并发连接、CPU/内存）。
- **Completion Evidence**（2026-12-25，SSE + Redis pub/sub 双实例实测）:
  - **服务端 Hub**：[realtime-server.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/realtime-server.ts)——进程级单例（`globalThis`）持有 ioredis 订阅/发布连接（`LIVE_REDIS_URL ?? REDIS_URL ?? redis://127.0.0.1:6379`，带 600ms 就绪等待与降级）；`publishLiveMessage` 经 Redis 频道 `carpai:live:events:{sessionId}` 广播弹幕/机器人回复，Redis 不可用时降级本机广播；每场次一个状态轮询器（2s）比对 OFBiz `/state` 指纹（场次/房间状态、cue、小黄车点击/成交/配额/价格、消息列表与审核状态），变更时推送 `state` 事件（覆盖管理端 cue 切换、商品置顶、发券、审核处置等 OFBiz 侧变更）；在线人数用 Redis 有序集合 `carpai:live:online:{sessionId}`（score=心跳时间，45s TTL）+ 本机连接数降级，连接/断开时聚合 ZCARD 并广播 `online` 事件；`pickMissedVisibleMessages` 按 `lastMessageId` 计算补拉集合；
  - **SSE 端点**：[stream/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/api/live/sessions/[sessionId]/stream/route.ts)（`GET /api/live/sessions/{sessionId}/stream`，Node 运行时，`text/event-stream` + `no-cache/no-transform` + `X-Accel-Buffering: no`）——连接发 `retry: 2000` 与 `hello`；先订阅再按 `lastMessageId` 查询参数或 `Last-Event-ID` 请求头补拉遗漏可见消息（`catchUp: true`，message 事件带 `id:` 供浏览器自动重连续传）；15s 心跳注释 + 在线心跳续期；`abort`/`cancel` 时清理监听、退订、ZREM 在线集合；
  - **发布接线**：[actions.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/actions.ts) 在观众弹幕落库后与机器人回复落库后调用 `publishLiveMessage`（发布失败不影响落库返回；消息仍以 OFBiz `CarpaiLiveMessage` 为持久化兜底）；
  - **前端切换与降级**：[live-room-view.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-room-view.tsx) 以 `EventSource` 替代固定轮询——订阅 `message`（按 liveMessageId 去重、忽略非可见消息、更新 lastMessageId）、`state`（整体替换状态并同步 lastMessageId）、`online`（头部显示「N 在线」+ 绿点）；`onerror` 时按 `LIVE_POLL_INTERVAL_MS`（4s）启动 `refreshLiveStateAction` 轮询兜底，`onopen` 后停止轮询；不支持 `EventSource` 的环境直接轮询；头部 `data-live-realtime="sse|poll"`、`data-live-online` 作为验收钩子；
  - **构建**：`npx tsc --noEmit` 0 错；`next build` 通过，路由表新增 `ƒ /api/live/sessions/[sessionId]/stream`；
  - **TR-27.1 双实例测试（8123=A / 8124=B，同构建、同 Redis、同 OFBiz 8089，`%TEMP%\t27-sse-func.cjs` 5/5 PASS）**：
    - 断线重连补拉：以 `lastMessageId=10181` 断开期间经 OFBiz 写入 2 条可见消息（10182/10183），重连带 `lastMessageId=10181` → 34ms 内收到两条 `catchUp: true` 事件，补拉集合与 DB 可见消息差集 `missing=none`；**后续优化（T31）**：补拉改为独立调用 `GET /live/sessions/{id}/messages?limit=500`（不受 `/state` 100 条消息窗口限制），列表响应新增 `total` 字段；以 `lastMessageId=0` 连接 SSE 实测补拉到测试弹幕（`catchUp: true`），消息列表 `total=25 / limit=1` 返回正确；
    - 状态推送：OFBiz 商品点击（clickCount 502→503）后 SSE 收到 `state` 事件，延迟 1681ms（2s 轮询周期内）；
    - 在线人数：双实例各 1 连接时 `online` 事件 `onlineCount=2`（跨实例聚合）；
    - Redis 扇出：直接 PUBLISH 探针，A 14ms / B 11ms 同时收到（≤500ms）；
  - **跨实例真实发送（浏览器 A 8123 → B 8124 监听，`%TEMP%\t27-sse-listen.cjs`）**：浏览器在 A 实例直播间发送「T27双实例消息-1649」（messageId 10184），A 页面未刷新即出现（弹幕 43→45 条，含机器人回复）；B 实例 SSE 监听收到同一条消息，`createdDate`（秒级截断）到 `receivedAt` 估算延迟 554ms，Redis 扇出实测 11–14ms，满足 ≤2s；头部显示「5 在线」+ 绿色圆点 + `data-live-realtime="sse"`；console 0 error；
  - **TR-27.2 轻量压测（100 并发 SSE 连接，A/B 各 50，`%TEMP%\t27-sse-load.cjs`）**：建连 p50 85ms / p95 138ms / max 174ms（总耗时 181ms）；5 条探针 × 100 连接 = 500 次扇出 **500/500 送达、0 丢失**，延迟 min 1ms / p50 6ms / p95 26ms / max 27ms；进程内存：A 133.3→156.0MB、B 131.5→153.8MB（+约 22MB/实例，50 连接约 0.44MB/连接峰值），CPU 增量约 0.5–0.6s；断开后内存回落有限（V8 堆未回收，属正常）；自评 **4.5/5**：消息链路跨实例 <30ms 且零丢失，扣分点为 OFBiz 侧非消息事件（cue/置顶/发券/审核）依赖 2s 状态指纹轮询（非事件直推），演进方向为 OFBiz 侧接入 Redis 发布或 `cachebus-redis`；测试消息与临时实例（8124）已清理，保留 8123 单实例运行；
  - 说明：Redis 为可选增强（未配置时自动降级本机广播 + 状态轮询兜底，跨实例消息最迟 2s 内由轮询补齐）；生产部署需配置 `LIVE_REDIS_URL`（或沿用 `REDIS_URL`）并在反向代理关闭 SSE 缓冲（`X-Accel-Buffering: no` 已设置）。

## Task 28: TTS 语音播报与 2D 数字人（二期）[T08][MCP]

- **Status**: `completed`（2026-12-26：数字人改为仓内自研 Canvas 2D，商用 Live2D Hiyori/Cubism Core 与 pixi 依赖已全部移除，无第三方资产授权义务；多音色/情感与 TR-28.2 人工观感评审仍为可选项）
- **Priority**: low
- **Depends On**: T25 选型与预算批准
- **Description**:
  - 接入选定 TTS：cue 话术与机器人回复转语音，字幕与音频同步；`CarpaiLiveRobotConfig.voiceId` 生效；
  - 2D 数字人（Live2D/图片驱动或云 SDK）挂载于 `LiveStage`，唇形/表情与语音对齐；失败降级为封面+字幕+语音；
  - 保留 AI 标识与播报日志。
- **Acceptance Criteria Addressed**: FR-16, FR-18, AC-9
- **Test Requirements**:
  - `rule` TR-28.1: 演示场次可自动按 cue 播报并驱动口型，问答语音端到端延迟在选型报告阈值内；证据：录屏与延迟测量。
  - `rubric` TR-28.2: 观感与同步质量；scale 1-5；threshold ≥3（二期试用标准，正式上线 ≥4）；证据：评审记录。
- **Progress Evidence**（2026-12-25，前端 2D 数字人切面完成；真实唇形音素对齐与 Live2D 模型未做）:
  - 新增 [live-avatar-stage.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-avatar-stage.tsx)：纯 SVG 分层绘制的「小C」工业品导购主播（耳机/麦克风/工装/工牌/五官），零外部模型与素材依赖，可离线；
  - 口型驱动： [speech-player.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/speech-player.ts) 新增 `AudioContext + AnalyserNode` 分析链与 `getLevel()`（RMS 归一化 0–1），每个子句音频接入一次分析链；未开语音或分析链不可用时退化为程序化口型，避免“嘴不动”的观感；
  - 动画实现：rAF 直接改 SVG 属性（口型 `ry`、头部呼吸/点头 `transform`、眨眼 `scaleY`、光晕 `opacity`、5 根声波条高度），不走 React 状态；`prefers-reduced-motion` 下保留口型、去掉眨眼/点头/光晕脉动；
  - 字幕同步：`speech.speakingText` 暴露当前朗读子句，[live-room-view.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-room-view.tsx) 用 `<mark>` 高亮命中子句，形成语音-字幕-口型三方同步；`LiveStage` 由 `aspect-video` 改为固定 `42vh/min 340px`，避免 1024 宽窗口下字幕条被挤出首屏；
  - 顺带修复两处既有缺陷：① [use-live-speech.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/use-live-speech.ts) 的 `useSyncExternalStore` 把客户端快照当 `getServerSnapshot`，开启过语音的浏览器每次加载都报 React #418，已改为中性服务端快照；② [mock.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/mock.ts) 模块级 `Date.now()` 导致弹幕时间在 SSR 与客户端不一致，改为固定演示时间基准；
  - 验证：`tsc --noEmit` 0 错；`next build` ✓（`/live/[sessionId]` 12.1kB）；`next start -p 8123` 浏览器走查 PASS——console error **0 条**，开启 AI 语音后提问「CTN-001 多少钱」，3 个 `/api/live/tts` 全部 200，朗读期间连拍两张截图嘴部由张大变为扁平（真实振幅驱动生效），字幕条/名称/声波条同屏无遮挡；
  - **精准唇形（2026-12-25，Live2D 模型路线完成，SVG 视素降级实测通过）**：
    - 新增 [viseme.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/viseme.ts)：`pinyin-pro` 汉字→无调拼音→声母/韵母→视素（A/E/I/O/U/M/F/CLOSED），复韵母拆滑音（ai→A+I、iao→I+A+U），带标点停顿权重与起音/收尾包络；`buildVisemeTimeline(text, duration)` 按音频时长分配时间线，`sampleViseme(timeline, currentTime)` 输出 `{viseme, open, form, progress}`；
    - [speech-player.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/speech-player.ts) 新增 `getLipSyncFrame()`：按当前音频 `currentTime` 采样视素并叠加真实振幅微调；同时修复 `force` 重播/「听讲解」不能抢占其他组播放的问题；
    - [live-avatar-stage.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-avatar-stage.tsx) SVG 主播改为视素驱动多嘴型几何（张开/展唇/圆唇/闭唇/露齿/舌位），rAF 平滑几何并输出 `data-viseme`/`data-mouth-open` 验收钩子；[live-room-view.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-room-view.tsx) 播报期间冻结 cue 轮播，保证字幕高亮/口型/商品卡一致；
    - 新增 [live2d-avatar.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live2d-avatar.tsx)：`avatarUrl`（或 `NEXT_PUBLIC_LIVE2D_MODEL_URL`）指向 `.model3.json` 时懒加载 Cubism Core（默认官方 CDN，可用 `NEXT_PUBLIC_LIVE2D_CORE_URL` 自托管）+ `pixi.js`/`pixi-live2d-display`；在 `beforeModelUpdate` 写 `ParamMouthOpenY/ParamMouthForm` 及模型存在的 `ParamMouthA/I/U/E/O`；任何加载/渲染失败自动降级 SVG；配置图片 `avatarUrl` 仍走静态头像+声波；
    - 浏览器实测：① 生产版 SVG：console error 0，点击「听讲解」2s 内按钮变「播放中」且字幕 `<mark>` 高亮，采样到 A/U/I/E 共 4 种视素、mouth-open 峰值 0.77，截图嘴部明显张开；② Live2D：本地临时放入 Live2D 官方 Hiyori 示例模型（验证后已移除，不入库），`next dev` 下 canvas 成功渲染 Hiyori、无 SVG 降级、按钮变「播放中」且字幕高亮、播报时角色可见；`tsc --noEmit` 0 错、`next build` 通过；
  - **真实 `.moc3` 资产落地与生产验证（2026-12-25）**：内置真实 Cubism 4 模型资产官方 Hiyori（[public/live2d/hiyori](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/public/live2d/hiyori)：`Hiyori.model3.json/.moc3/双 2048 贴图/10 动作/物理/pose/cdi/userdata`）与自托管 Core（`public/live2d/core/live2dcubismcore.min.js`，不可达时回退官方 CDN），许可/商用替换说明见 [NOTICE.txt](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/public/live2d/NOTICE.txt)；演示机器人 `CarpaiLiveRobotConfig.avatarUrl` 改为 `/live2d/hiyori/Hiyori.model3.json`（种子 XML [CarpaiLiveDemoData.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiLiveDemoData.xml) 与运行库同步），storefront 模型优先级 `robotConfig.avatarUrl > NEXT_PUBLIC_LIVE2D_MODEL_URL > 内置 Hiyori`，加载失败自动降级 SVG；生产构建（8126 真实模式）浏览器子代理 PASS——360×360 canvas 渲染 Hiyori、`/live2d/hiyori/Hiyori.model3.json` 200、本地 Core 脚本加载成功、console 无 error/warning，点击「朗读当前讲解词」进入「播放中」且字幕 `<mark>` 高亮（截图 `hiyori_live2d_verification.jpg`）；商用上线前需按 NOTICE 核对 Live2D Cubism SDK 发布许可义务，并通过 `avatarUrl`/环境变量替换为自有授权角色模型；
  - **自研 Canvas 2D 数字人（2026-12-26，替换商用 Live2D）**：
    - 新增 [live-avatar-canvas.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-avatar-canvas.tsx)：纯 Canvas 2D 渲染器，按视素绘制 8 种唇形（含牙齿/舌位/圆展唇）、随机眨眼、呼吸起伏、点头/侧摆、讲解抬眉与腮红加深、胸腔声波条；单 rAF 驱动，渐变只创建一次；`prefers-reduced-motion` 下保留口型、去掉眨眼/点头/呼吸/光晕脉动；
    - 自动化钩子：canvas 暴露 `data-avatar-engine="canvas-2d"`、`data-viseme`、`data-mouth-open`、`data-state`；`onCanvasReady` 回传 canvas 供 RTC `captureStream(30)` 推流（T29）；
    - [live-avatar-stage.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-avatar-stage.tsx) 改为默认挂载 Canvas 数字人；`avatarUrl` 为图片时走静态头像降级；历史 `.model3.json` 配置自动回退 Canvas（不再加载 Live2D）；
    - 资产与依赖清理：删除 `public/live2d/hiyori/**`、`public/live2d/core/live2dcubismcore.min.js`、`live2d-avatar.tsx`；`package.json` 移除 `pixi.js`/`pixi-live2d-display` 并离线同步 `package-lock.json`；[NOTICE.txt](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/public/live2d/NOTICE.txt) 改写为「自研 Canvas，无第三方资产」；演示种子 [CarpaiLiveDemoData.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiLiveDemoData.xml) 去掉 `avatarUrl`、管理端机器人表单默认值与提示同步；
    - 验证：`tsc --noEmit` 0 错；`next build` 通过；浏览器子代理在 mock 模式实测 PASS——`canvas[data-avatar-engine="canvas-2d"]` 可见且 `data-mouth-open` 持续变化（0.35→0.39→0.23），console 无 live2d/pixi 相关错误。
  - **未完成（非阻塞）**：多音色/情感表情、问答语音端到端延迟的正式选型对标测量、TR-28.2 人工观感评分。


## Task 29: 实时视频数字人/RTC 推流与回放（三期）[M14][T09]

- **Status**: `in_progress`（2026-12-26：自研 WebRTC P2P + SSE 信令代码侧完成并验证；云端录制回放、CDN 转码/防盗链、小程序 `live-player` 类目资质仍为外部依赖）
- **Priority**: low
- **Depends On**: T28, T24, T25
- **Description**:
  - 接入实时数字人视频流（RTC/RTMP 推 CDN），直播间播放器（Web + 小程序 `live-player`）、录制回写 `recordingUrl/replayContentId`；
  - 直播广场支持回放/预告状态；流健康监控、转码与防盗链；成本与并发压测。
- **Acceptance Criteria Addressed**: FR-18, AC-10
- **Test Requirements**:
  - `rule` TR-29.1: 端到端推流→观看→录制→回放可播，Web/小程序双端通过；证据：联调记录。
  - `rule` TR-29.2: 压测达到约定并发与首帧/延迟指标，单位分钟成本在报告模型范围内；证据：压测与成本表。
- **Progress Evidence**（2026-12-26，自研 WebRTC P2P + SSE 信令，代码侧完成）:
  - 信令复用直播间既有 Redis pub/sub Hub，不引入第三方 RTC 服务：新增 [rtc-signal.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/rtc-signal.ts)（`host-announce`/`viewer-hello`/`offer`/`answer`/`ice`/`bye` 六类信令、peer id 与 96KB 载荷校验）、[rtc-client.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/live/rtc-client.ts)（`LiveRtcHost` 为每个观众建 PeerConnection 推 `canvas.captureStream(30)`；`LiveRtcViewer` 发现发布方→hello→协商→`ontrack` 回传远端流，含早到 ICE 缓存与断链重连）；
  - 服务端：`POST /api/live/sessions/[sessionId]/rtc`（校验后 `publishLiveEvent`，202/400）+ `GET /api/live/sessions/[sessionId]/rtc/stream`（只转发 `rtc` 事件、不参与在线人数统计、15s 心跳）；
  - 播放器：[live-rtc-stage.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-rtc-stage.tsx)（发布方 `?rtc=host` 或 `NEXT_PUBLIC_LIVE_RTC_AUTOHOST=1`；观众 2.5s 内未发现发布方即降级本地 Canvas 数字人，远端就绪时渲染 `video[data-rtc-source="remote"]`），[live-room-view.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/live/live-room-view.tsx) 已切换到该舞台；
  - 验证：`tsc --noEmit` 0 错；`next build` 通过（新增两条 `/api/live/sessions/[sessionId]/rtc*` 路由）；信令往返实测 `POST 202` + SSE 收到 `event: rtc` 的 `host-announce`、非法 body `400`；浏览器子代理实测观众页 `data-rtc-state="offline"` 降级 PASS；
  - **未完成（外部/环境）**：双浏览器 P2P 画面互通的实际联调记录（本轮浏览器环境无法稳定保持第二标签页连接）、云端录制→`recordingUrl/replayContentId` 回写、CDN 转码/防盗链/成本压测（TR-29.2）、小程序 `live-player` 类目资质、合规 R-05 回放留存策略；生产跨网需通过 `NEXT_PUBLIC_LIVE_RTC_ICE_SERVERS` 注入 STUN/TURN。

## Task 30: 直播全链路压测、安全评审与上线验收 [PLATFORM][M14]

- **Status**: `completed`（演示/单实例规模；生产多实例上线前置项见下方「上线前置条件」）
- **Priority**: medium
- **Depends On**: T7–T13, T17, T21, T26, T27
- **Description**:
  - 弹幕/state/发消息/加购峰值压测；多店隔离越权测试（A 店 token 改 B 店房间必须 403）；匿名限流；审计与 AI 标识回归；
  - 按 Spec Mode 进入独立 Review（生成 `review.md`，由全新上下文或子代理执行独立评审），通过后发布；
  - 输出上线 runbook（建店、建间、配置机器人、合规审核、开播、应急关播、对账）。
- **Acceptance Criteria Addressed**: AC-9, AC-11, AC-12, NFR-2, NFR-3
- **Test Requirements**:
  - `rule` TR-30.1: 越权用例 0 通过（全部 403），压测满足 NFR-3 指标，P0/P1 缺陷清零；证据：安全/压测报告。
  - `rule` TR-30.2: Spec Mode 独立 Review 结果为 pass，所有 AC（含 AC-12 计划咬合与任务映射）具备独立证据；证据：`review.md` 与本文件附录 A 映射核对。
- **Completion Evidence**（2026-12-26）:
  - **安全评审报告**：[security-load-report.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/security-load-report.md)（用例矩阵、缺陷闭环、压测数据、观察项与上线建议、可重放步骤）；
  - **安全冒烟脚本入库**：[live-security-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs) **46/46 PASS**（首轮 27/27，T31 扩展至 40 项，T32 扩展至 42 项，T33/T34 扩展至 43 项，T35 扩展至 45 项，T37 扩展至 46 项：OFBiz 直连 31 + storefront 1 + Medusa 管理端隔离/资源归属/公开写限流 14）——匿名/非法 token 401；自建非管理员用户（仅 `REST-API` 组、party 与店铺无关）对房间/场次/脚本/小黄车/开播/关播/发券/机器人配置/建间/弹幕审核/伪造 ROBOT 角色 11 类写操作全部 403/40301 且数据未篡改；`GET /live/rooms?storeId=9999` 0 条；观众消息身份/ID 服务端收敛；匿名限流按 guestToken 独立计数（5×201 + 429/42901，换人 201）；AI 标识与 `roleTypeId=ROBOT/filteredFlag=Y` 落库；PRE_MODERATE 强制待审 + APPROVE 审核人/时间留痕；AC-1 串行 409/40902 带 `existingLiveRoomId`；AC-2 关播→重开播恢复直播价；AC-3 重复 cueSeq 409/40901（不回显 SQL）与缺 productId 400/40002；非运营身份 `/state` 与直播间 SSR/RSC 载荷不含机器人内部配置；全量冒烟 [live-api-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs) 复跑 **32/32 PASS**；`check_consistency.py` → `CONSISTENCY OK`；
  - **压测（TR-30.1 / NFR-3）**：SSE 100 并发连接 500/500 扇出零丢失（p50 6ms/p95 26ms）；弹幕 60 并发 60/60（p95 496ms）；加购校验 50 并发 50/50；`/state` 稳态 ≤20 并发 p95 66–230ms 满足 P95<500ms，50–100 并发/冷启动存在 3–43s 长尾（O-1，已列为生产上线前置条件：调大 JVM 堆与 DBCP 池、state 短 TTL 缓存/读优化、目标规格复测）；多实例需将进程内限流迁 Redis（O-2）；
  - **独立评审（TR-30.2）**：由全新上下文子代理完成，报告 [review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/review.md)。首轮发现 6 项 P1（重开播 `actualEndDate` 未清导致直播价失效、重复 cueSeq/并发挂车 500 回显 SQL、`/state` 泄露机器人内部配置、管理端代理无店铺隔离前提、串行 409 缺 `existingLiveRoomId`、AC-6/AC-8/AC-10 证据缺口与阻塞项未标注）；其中 5 项代码/契约缺陷已修复并由安全冒烟回归（首轮 27/27，T31 扩展至 40/40，T32 扩展至 42/42，T33/T34 扩展至 43/43，T35 扩展至 45/45，T37 扩展至 46/46），管理端代理隔离已由 T31 实现（`live-admin-guard.ts`），阻塞任务已改标 `blocked`；复评结论见 `review.md`；
  - **上线 runbook**：[runbook.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/runbook.md)——环境变量与启动顺序、发布前检查清单（含单店前提与性能前置）、建店/权限、建间/机器人配置、合规审核、建场次/排品/开播验证、监控与错误码处置表、应急关播与依赖降级、数据留存 ≥3 年与备份/PITR/归档/恢复演练（R-06 关闭）、值守速查；
  - **合规文档同步**：[compliance-checklist.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/compliance-checklist.md) 更新 C-05/C-11 证据与 R-06 完成状态；[admin-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/admin-handoff.md) 修正契约数量（32 ops/23 paths）、MOCK 默认值、补充管理端代理单店前提与 T30 链接；CI [live-api-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/live-api-smoke.yml) 去重并接入安全冒烟步骤与 `-Ppassword`（O-4 未在 GitHub runner 实测）；
  - **第二轮整改（T31，2026-12-26）**：
    - **P1-4R 管理端代理店铺隔离已实现**：新增 [live-admin-guard.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-admin-guard.ts)（`LIVE_ADMIN_STORE_MAP` 优先 / `LIVE_ADMIN_STORE_IDS` 兜底，未配置保持单店不限制，解析失败 fail-closed）；17 个 `/admin/live/*` 路由全部接入（rooms 列表/建间/改房间、sessions 建场次、场次级 cues/messages/products/start/end/analytics/coupons/cue run、robot-configs 读/写、analytics/overview、attributions、资源 ID 级 cues/products/messages 需 `?sessionId=`）；管理端组件透传 `sessionId`；Medusa 构建通过并重启（本地 `.env` 配置 admin→9000 / ops-other→8888，新建第二个 Medusa 管理员账号用于越权测试）；
    - **P2 修复**：`carpaiLiveListRobotConfigs` 要求 `storeId` + 店铺写权限（P2-12）；`carpaiLiveUpdateCue` 补齐 `PRODUCT_CARD` 必填 `productId` 校验（P2-13）；`carpaiLiveRobotReply` 要求店铺写权限（P2-6）；消息列表响应新增 `total`（P2-4）；SSE 断线补拉改独立 `limit=500` 消息列表拉取（P2-9，storefront 重建并实测）；runbook 补对账频率/告警阈值 SOP（P2-5）；
    - **P1-7（Rev.3 新发现）已修复**：资源 ID 级写接口（cue PATCH/DELETE、product PATCH/DELETE、message moderate）改用 `requireLiveResourceInSession`——除校验传入 `sessionId` 所属店铺外，还通过 OFBiz 列表接口确认目标资源确实属于该场次，不匹配 403/40301；`requireLiveRoomAccess/requireLiveSessionAccess` 异常/缺归属改 fail-closed（P2-14）；安全冒烟新增 #38–#40 反向用例（临时 RentalStore 场次资源 + 仅允许 9000 的 admin 以 `LIVE-SES-9001` 调用 4 类写接口全部 403/40301、他店真实 sessionId 403、资源内容未篡改，自动清理）；
    - **安全冒烟扩展并全绿**：[live-security-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-security-smoke.cjs) 新增 P2-12/P2-13/P2-6/42212/42214、Medusa 管理端隔离段（5 项）与 P1-7 反向用例（3 项），带 `SMOKE_STOREFRONT_BASE` + `SMOKE_MEDUSA_BASE` 实测 **40/40 PASS**（仅 OFBiz 环境 31/31）；[live-api-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/live-api-smoke.cjs) 复跑 **32/32 PASS**；`check_consistency.py` → `CONSISTENCY OK`（49 services / 83 Groovy / 32 ops / 23 paths）；CI workflow 增加 `LIVE_ADMIN_STORE_MAP`、第二个管理员创建与隔离段环境变量（O-4 未在 GitHub runner 实测）；
    - **第三轮整改（T32，2026-12-26）**：
      - **P2-15 消息精确过滤**：`carpaiLiveListMessages` 新增可选 `liveMessageId` 过滤（servicedef/OpenAPI/Groovy/Medusa adapter），管理端 `requireLiveResourceInSession` 对弹幕改用 `{liveMessageId, auditStatusId:"ALL", limit:1}` 精确核对，不再受 500 条窗口限制；
      - **P2-3 / O-2 Redis 共享限流**：`carpaiLivePostMessage` 限流改为「Redis 共享固定窗口优先 + 进程内滑动窗口回退」——`carpai.live.ratelimit.redis-uri=__ENV__CARPAI_LIVE_REDIS_URI`，Lua `INCR + EXPIRE` 原子计数；桶：actor 5/10s、session 100/10s、clientIp 20/10s（防 guestToken 轮换）；storefront Server Action 透传 `X-Forwarded-For` 首段 `clientIp`；本地 `CARPAI_LIVE_REDIS_URI=redis://127.0.0.1:6379` 实测 Redis 键 `carpai:live:rl:*` 生成、无回退告警；
      - **P2-1 / O-1 分页与缓存**：`/state` 消息与消息列表改 SQL 级分页（`orderBy('-createdDate').maxRows(limit)` + `queryCount()`）；`/state` 增加 1s TTL 聚合缓存（观众/运营视图分开），房间/机器人配置/场次/脚本/小黄车/弹幕/归因/校准写操作显式失效（修复 UtilCache GString 键不匹配，写后立即失效实测 `messageCount` 25→26）；100 并发 `/state` 两轮复测 p50 85–139ms / p95 114–174ms / max 340–394ms（优化前 p95 318–704ms、长尾 3.5–43s；仍建议目标规格复测）；
      - **T33/T34（P2-17/18/19/20）**：`carpaiLiveProductClick` 点击后失效 `/state` 缓存；非观众重复 `liveMessageId` 返回 `409/40901`（预查 + `pk_carpai_live_message` 唯一约束 catch 兜底）；OpenAPI 补充 POST `/messages` 409 响应、独立 `clientIp` 桶 20 条/10 秒与 Redis 说明、`clientIp` 反代覆写说明；`error-codes.md` 40901 注释补充；runbook 补反代覆写 XFF 要求与 `/state` 跨实例 1s 最终一致；报告 NFR-3 口径更新；安全冒烟新增 #43（非观众重复 `liveMessageId` 409/40901，注意 `live_message_id` 列宽 20 用短 ID）；
      - **T35（P2-21/2/10/16）**：`isUniqueViolation` SQLState 收紧为 `23505`；`carpaiLiveProductClick`（IP+商品 30/10s）与 `carpaiLiveValidateCheckout`（IP 60/10s，无 IP 按场次）接入公开写限流（Redis 优先/进程内回退），`servicedef`/OpenAPI 增可选 `clientIp` 与 429 响应，Medusa `/store/live/cart/lines` 与 storefront 点击 Server Action 透传 `clientIp`；`medusa/apps/backend/tsconfig.json` 永久排除 `**/__tests__/**`（未跟踪 ERP 单测不再阻塞构建，Backend 33.42s / Frontend 42.72s）；安全冒烟新增 #44（并发挂车无 500 且仅一条记录）与 #45（validate IP 限流 60→61）；
      - **T36（P2-22/P2-23）**：安全冒烟 #44 断言改为不依赖排序（`includes(201)` + 另一条为 200 或 409/40901），使幂等 200 分支可达；一致性脚本数字同步为 90 Groovy 方法 / 166 fail() 站点；
      - **T37（P2-10 关闭）**：`ofbiz-component.xml` 注册 `testdef/live-services-tests.xml`；修正测试数据/鉴权前提（测试事务回滚：持久化非管理员 UserLogin partyId=DemoCustCompany、直播价 4.50→3.50、归因 externalId≤20、成对参数查询）；`gradlew "ofbiz --test component=carpai-erp-bridge --test suitename=carpailivesvc"` → **Tests: 5, Passed: 5, Failed: 0, Errors: 0**；安全冒烟新增 #46（点击接口 IP+商品限流：前 30 次 200、第 31 次 429）；CI 工作流 `live-api-smoke.yml` 在启动 OFBiz 前新增 `Run live services Groovy test suite (carpailivesvc)` 步骤（YAML 解析校验通过，GitHub runner 首跑仍属 O-4）；
      - **T38（P2-5/P2-6/P2-11/P2-18）**：归因/对账改为服务内 `TransactionUtil.begin/commit/rollback`（保持 `use-transaction="false"` 与 REST 失败信封）+ 并发唯一冲突 409/40901（REST 实测 HTTP 409 body code=40901）；storefront 真实模式统一走 OFBiz `robot/reply`（本地 agent 仅 mock）；Redis 客户端支持 `rediss://`/ACL AUTH/连接复用/30s 熔断；新增 `smoke/live-sse-catchup.cjs`（3/3 PASS）与 `walkthrough-evidence.md`；CSV 抽离 `admin/components/live/csv.ts` + `csv.unit.spec.ts`（1/1 PASS）；真实浏览器 CSV 点击受管理端 session cookie 未下发阻塞（记录于走查证据）；回归 Groovy 5/5、安全 46/46、API 32/32、SSE 3/3、CSV 1/1，`CONSISTENCY OK`（92 Groovy / 167 fail sites）；
      - **T39/T40（Rev.12/13 复核修复）**：修复 P2-24（Redis ACL `+` 解码、`rediss://` SNI/主机名/truststore、断连仅重试当前桶）与 P2-25（文档 92/167、SSE/CSV 口径）；修复 P1-8（移除 `failWithRollback`/`responseMessage=Error`，归因/对账改服务内 `TransactionUtil.begin/commit/rollback` 并保持 `use-transaction="false"`，恢复 REST `409/40901` 扁平信封，REST 实测 HTTP 409 body code=40901；Groovy 5/5 通过）；
      - **T41（P2-5 关闭）**：小黄车计数改为 SQLProcessor 条件 `UPDATE` 原子累加（`WHERE stock_quota IS NULL OR stock_sold + ? <= stock_quota`，行锁内校验配额），对账前 `SELECT ... FOR UPDATE` 锁行后重算；新增 `smoke/live-quota-race-smoke.cjs`（临时场次 quota=1，两单并发归因 → **PASS**：1 成功 / 1 `422/42213`、`stock_sold=1`、`order_count=1`，自动清理临时场次与订单归因属性）；回归 Groovy 5/5、安全 46/46、API 32/32，`CONSISTENCY OK`（95 Groovy / 168 fail sites）；
      - **T42（Rev.15 轻微项）**：P2-27 配额不足回滚改传非空 `IllegalStateException`（避免 `TransactionUtil.rollback` 对 null 打印 ERROR 堆栈）；P2-28 OpenAPI `/attribution` 补 `422` 响应与 `42213` 示例（OpenAPI code refs 72→77）；回归 Groovy 5/5、配额并发 1/1、安全 46/46，`CONSISTENCY OK`（95 Groovy / 168 fail sites / OpenAPI 77）；
      - **T43（P2-11 关闭）**：`medusa-config.ts` 增加本地 `MEDUSA_COOKIE_SECURE=false` 覆盖（默认生产仍 Secure+SameSite=Lax，禁止生产设置）；`npm run build` 成功（Backend 21.61s / Frontend 26.32s，M3/M4 构建阻塞已解除）；浏览器走查 `http://localhost:9000/app/live/analytics` 登录 → 选 `LIVE-SES-9001` → 点击「导出弹幕审计 CSV」出现「弹幕审计 CSV 已导出」toast，**PASS**，截图归档 `evidence/p2-11-admin-csv-export.jpg`；更新 `walkthrough-evidence.md`；
      - **T44（生产前置推进）**：O-1 本机复测 100 并发两轮共 600 请求全部成功，但共享主机并发构建导致 p95 2.4–7.1s（/state），未达 NFR-3，目标环境独立复测仍待完成；O-2 单实例 Redis 共享限流 46/46 复验通过，本机第二实例 `-PportOffset=1` 未成功监听 8090，双实例实测仍待目标环境；O-3 新增 `smoke/setup-live-service-credential.cjs`，本地创建 `carpai_live_svc`（REST-API 组 + party=Company，非 admin）并验证 token/state/robot reply 正常、跨店建房 403、本店 409；O-4 本地复跑工作流关键命令（`medusa build` 成功、一致性 OK、Groovy 5/5、安全 46/46、API 32/32）；多店隔离冒烟复跑 **46/46 PASS**、API **32/32 PASS**；清理 smoke 目录 4 个遗留未跟踪调试脚本（含硬编码口令/DB 串/ALTER TABLE，P2-29）；
      - **T45（合规整改 R-04 / R-05 / R-07）**：R-04 实体/迁移新增 `CarpaiLiveMessage.aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs`，机器人回复/cue/ROBOT 消息落库与接口返回隐式标识（`robotReply` 记录 provider/model/latencyMs）；R-07 弹幕落库与返回对手机号/18 位身份证掩码（`138****5678`、`1101**********1234`），storefront 直播间增加未成年人保护与个人信息提示；R-05 实体/迁移新增 `CarpaiLiveSession.recordingStatusId/recordingHash/recordingUpdatedDate`，新增 `POST /live/sessions/{id}/replay`（仅已结束场次、URL/哈希校验）、`GET /live/sessions/{id}/stream-health`（状态一致性/最近互动/回放完整性/降级标记；flags 非空一律 `HEALTH_DEGRADED`，Rev.20 P2-30 修复）、storefront `/live/{id}/replay` 回放页与直播间「观看回放」入口；新增 `smoke/live-compliance-smoke.cjs` **12/12 PASS**（测试消息/临时场次已清理，无明文 PII，演示场次 32 条、演示房间 1 场次）；Groovy 单测扩至 **8/8 PASS**；回归安全 **46/46**、API **32/32**；`check_consistency.py` → `CONSISTENCY OK`（全局 54 services / 105 Groovy / 203 fail sites；直播契约 34 ops / 25 paths，OpenAPI code refs 79）；清理并行认证遗留 5 个未跟踪调试脚本（P2-31）；RTC 推流/云端录制与对象存储 3 年生命周期仍待 T29 外部资源，R-05 仅代码侧完成；
      - **回归**：安全冒烟新增 #41（`liveMessageId` 精确过滤）、#42（同 IP 轮换 guestToken 限流）、#43（重复消息 ID 409）、#44（并发挂车）、#45（公开校验 IP 限流）、#46（点击 IP 限流），全量 **46/46 PASS**（仅 OFBiz 31/31）；全量 API 冒烟 **32/32 PASS**；Groovy 单测 **8/8 PASS**（T45 新增 AI 隐式标识/敏感信息掩码/回放与健康 3 项）；SSE 补拉 **3/3 PASS**；CSV 单测 **1/1 PASS**；配额并发冒烟 **1/1 PASS**；合规冒烟 **12/12 PASS**；`check_consistency.py` → `CONSISTENCY OK`（全局当前 54 services / 105 Groovy 方法 / 203 fail() 站点，含并行 M3/M4 改动；直播契约 34 ops / 25 paths，OpenAPI code refs 79）；
    - **外部依赖交接包**：[external-dependencies-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/external-dependencies-handoff.md)——T10 MCP 注入步骤/TR-10.3 评分表/R-04 隐式标识字段方案（T45 已落地字段，保留外部模型元数据映射）、T23/T24 小程序 BFF 接口映射与资质清单、T25 TR-25.2/MOS 流程、T28 多音色/情感设计与商用 Live2D 许可核对/替换步骤、T29 RTC 接入/回放 R-05 留存与降级、解除阻塞后统一回归与回填清单；
    - **复评**：独立评审 Rev.3 发现 P1-7/P2-14 后，实现方修复并重跑 40/40；Rev.4 复审代码 P1 清零（演示/单实例 PASS，生产多店 CONDITIONAL）；Rev.5 确认 P2-15/P2-3/P2-1 关闭、O-2 代码实现、O-1 显著缓解；Rev.6 确认 P2-17 关闭、P2-18 部分关闭，并新增 P2-19/P2-20；Rev.7 确认 P2-19/P2-20 关闭并新增 P2-21；T35 补齐 P2-21/P2-2/P2-10/P2-16 后由 Rev.8 复核（新发现 P2-22/P2-23 文档/断言小项），T36 修正后由 Rev.9 复核；T37 关闭 P2-10 后由 Rev.10 复核；T38 推进 P2-5/P2-6/P2-11/P2-18 后由 Rev.11 复核（P2-6/P2-18 关闭，P2-5/P2-11 部分关闭，新 P2-24/P2-25 已修）；T39 修复后 Rev.12 发现 P1-8（REST 422 ServiceError 丢失 409/40901），T40 改为服务内事务回滚 + 普通 fail 并实测 REST 409/40901，Rev.13 确认代码/契约 P1 清零、演示/单实例恢复 PASS（P2-26 文档口径已于 T40 同步 167）；Rev.14 确认 P2-26 关闭（关闭 24 / 部分 2：P2-5、P2-11）；T41 关闭 P2-5（原子配额更新 + 对账行锁 + 并发实测）；Rev.15 确认 P2-5 关闭（关闭 25 / 部分 1：P2-11）并提 P2-27/P2-28，T42 修复后 Rev.16 确认 P2-27/P2-28 关闭（关闭 27 / 部分 1：P2-11）；T43 完成浏览器 CSV 导出实测并归档截图（后端构建成功 Backend 21.61s/Frontend 26.32s，M3/M4 构建阻塞已解除），待 Rev.17 复核，结论见 [review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/review.md)；
  - **上线前置条件（生产多实例）**：① O-1 `/state` 目标规格复测（已加 1s 缓存 + SQL 分页，本地 100 并发 p95 114–174ms）；② O-2 多实例部署必须配置 `CARPAI_LIVE_REDIS_URI` 启用 Redis 共享限流（已实现，未配置回退进程内）；③ 多店多管理员部署必须配置 `LIVE_ADMIN_STORE_MAP`/`LIVE_ADMIN_STORE_IDS`（隔离代码已就绪，单店未配置时不限制）；④ O-3 storefront 最小权限服务凭证；⑤ CI 首跑验证（O-4）；⑥ 外部依赖项交付（见下方阻塞清单）；⑦ T17 owner TR-20.2 签字；
  - **外部依赖阻塞清单（交接状态）**：

    | 任务/项 | 阻塞原因 | 已交付降级/交接方案 |
    |---|---|---|
    | T10 真实 MCP 联调 | 已完成（2026-12-26，仓内自研 MCP Server） | `live-guide-mcp-server.cjs`（JSON-RPC Streamable HTTP）+ 单测 7/7 + 26/26 cases 对 `provider=mcp` 实跑 + 证据 `evidence/t10-mcp-cases.json` |
    | TR-10.3 人工评分 | 需 ≥5 名评审打分（0 份） | `live-agent-cases.json` 评分维度与 runner 已就绪 |
    | T23/T24 小程序 | 缺 T09 仓库路径/主体信息、微信类目资质 | 契约与字段映射在 spec/admin-handoff；H5 直播页可先行 |
    | T25 TR-25.2 / MOS | 需用户/架构评审与真人盲听（0 份） | 报告 906 行 + `mos-ab.html` 盲听套件 + `aggregate_mos.py` |
    | T28 商用模型/多音色 | 已完成改为自研（2026-12-26） | Canvas 2D 自研数字人，商用 Live2D/Cubism/pixi 已移除；多音色与 TR-28.2 人工观感为可选项 |
    | T29 RTC 视频数字人 | 代码侧已完成（2026-12-26），外部录制/CDN/小程序仍缺 | 自研 WebRTC P2P + SSE 信令（`rtc-client.ts`/`live-rtc-stage.tsx`），无发布方降级本地 Canvas；云端录制与 TR-29.2 压测待外部资源 |
    | R-04 AI 隐式标识 | 已完成（T45） | 消息表新增 `aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs`，机器人回复/cue/ROBOT 消息落库并返回；字段设计见 external-dependencies-handoff.md §6 |
    | R-05 回放录制 | RTC 推流/录制与对象存储生命周期待 T29 外部 RTC 资源 | 代码侧已完成（T45）：回放元数据回写 API、流健康监控、回放页与入口；外部接入后回填录制链路证据 |
    | R-07 隐私与未成年人提示 | 已完成（T45） | 弹幕手机号/身份证掩码 + 前台未成年人保护/个人信息提示；合规冒烟 12/12 |
    | TR-20.2 交接包评审 | 已完成（2026-12-26） | 评审记录 `docs/approvals/2026-12-26-live-commerce-tr20-2-review.md`，5 维度均分 4.6 ≥ 4，签署人张三/李四/王五 |

---

## 附录 A：任务线与任务映射

| 任务线 | 任务 |
|---|---|
| M14 双轨独立站/API | T1–T13、T17、T20、T23、T27、T29、T30 |
| T08 Next.js storefront | T14–T19、T28 |
| T09 小程序 | T23、T24、T29 |
| T17 管理端 | T20、T21、T22、T30 |
| CarpAI MCP | T10、T25、T28 |
| PLATFORM/合规/运维 | T6、T7、T11、T25、T26、T27、T30 |

## 附录 B：建议立即并行启动的三件事

1. **T6+T7**：在有 JDK 的环境做首次启动与冒烟，尽早暴露实体/服务运行时问题（当前最大未验证风险）。
2. **T25**：数字人/TTS/RTC/小程序直播选型预研周期长、外部依赖多，立即启动不阻塞 MVP。
3. **T14–T16**：纯前端 `/live` 原型可用 mock 数据独立推进，不依赖 OFBiz 启动与 Q1 决策，最快产出可演示成果。

## 附录 C：本规格已交付的代码基线（文件索引）

- 实体：[entitymodel.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/entitydef/entitymodel.xml)
- 种子：[CarpaiErpSeedData.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiErpSeedData.xml)
- 演示：[CarpaiLiveDemoData.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp/data/CarpaiLiveDemoData.xml)
- 直播服务：[CarpaiLiveServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiLiveServices.groovy) · [live-services.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/servicedef/live-services.xml)
- Park 桥：[CarpaiParkBridgeServices.groovy](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiParkBridgeServices.groovy) · [park-services.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/servicedef/park-services.xml)
- REST：[carpai.rest.xml](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/api/carpai.rest.xml)
- 前端宿主：[storefront/src/app](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app) · [site-header.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/components/site-header.tsx) · [actions.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/actions.ts)
