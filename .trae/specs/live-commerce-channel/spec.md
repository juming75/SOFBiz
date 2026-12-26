# M14 LIVE 直播频道（AI 虚拟机器人带货）- 产品需求规格

## Overview

- **Summary**：在 M14「双轨独立站 + API 对接」体系内，为企业独立站增加与货架商城（京东式）并列的第二前台形态——**LIVE 直播频道**：以店铺为直播经营主体（一店一直播间，模型保留一店多间能力），由 AI 虚拟机器人承担主播讲解、商品推荐与弹幕问答，支持图文/语音/商品卡的轻量直播，并分阶段演进到 2D 数字人与实时视频数字人、微信小程序直播。
- **Purpose**：
  1. 让园区制造企业以低成本（无需真人主播与直播间团队）获得直播带货与商品讲解能力；
  2. 为 CarpAI MCP 智能体提供"直播销售"落地场景，把商品、价格、库存、订单能力组织成 Agent 工具；
  3. 在不改动 OFBiz 核心表与现有货架交易链路的前提下，用增量数据模型与 REST 契约支撑 T08 独立站前端、T09 小程序、T17 管理端三条交付线。
- **Target Users**：
  - **采购商/观众**：在独立站 H5、未来小程序中观看直播、提问、领券、加购下单（含未登录访客）；
  - **店铺运营/主播**：在 T17 管理端创建直播间、编排讲解脚本、挂车、开播/关播、审核弹幕、查看转化；
  - **平台运营**：运营跨店「直播广场」、合规审计、AI 标识与内容安全抽查；
  - **CarpAI Agent（机器人员工）**：通过 MCP/REST 工具实时查询商品、价格、库存，生成受约束的讲解与问答。

## Goals

- G1：直播作为独立站的**频道**存在（`/live` 直播广场 + `/live/[sessionId]` 直播间），与 `/products` 货架频道并列，共享同一店铺、商品、库存、购物车与订单体系。
- G2：直播间归属 `ProductStore`，**首期一店一间**（`CarpaiLiveRoom.storeId` 数据库唯一约束 `CARPAI_LR_STORE_UQ`），平台层只做跨店聚合的直播广场，不做全商城共享交易直播间。
- G3：首期（MVP）以"**图文封面 + 字幕 + TTS 语音 + 商品卡 + 机器人文字问答 + 小黄车**"跑通"开播 → 讲解 → 互动 → 点击 → 加购 → 下单归因 → 复盘"闭环，不依赖音视频采购。
- G4：直播全链路数据可审计、可归因（场次/脚本/弹幕/发券/订单归因），满足 AI 生成内容标识与直播带货合规要求。
- G5：分期演进：二期 TTS + 2D 数字人 + 实时弹幕通道；三期实时视频数字人（RTC/RTMP）与微信小程序直播接入。
- G6：与 M14 双轨独立站、T08 storefront、T09 小程序、T17 管理端、CarpAI MCP 现有任务线直接咬合，契约先行、并行开发。

## Non-Goals

- N1：不做全商城/园区平台统一的交易型直播间（平台官方活动房例外：平台以自己的 `ProductStore` 开店，仍遵循一店一间）。
- N2：不替换 OFBiz `OrderHeader/OrderItem` 订单模型与 Medusa 购物车/结算主链路；直播订单归因通过 `OrderAttribute`（`liveSessionId/liveRoomId/anchorType`）与 Medusa 侧 metadata 实现。
- N3：首期不自研实时音视频引擎、不自研数字人渲染与 TTS 声学模型，优先复用现有 MCP/LLM 能力并外采/集成成熟组件（选型预研后决策）。
- N4：不在本期实现真人主播连麦、跨店连麦/PK、打赏、虚拟礼物等娱乐直播能力。
- N5：不绕过直播带货资质与平台类目准入；食品、医疗器械等受限类目的直播规则由商家资质与平台审核保障，系统只做资质字段与拦截点。
- N6：不改造 OFBiz 核心框架（`framework/`、`applications/`），所有增量落在 `plugins/carpai-erp` 与 `plugins/carpai-erp-bridge`、`medusa/apps/storefront` 及外部 T09/T17 代码库。

## Background & Context

- 现有独立站定位为"京东式货架商城"（见 `docs/blueprints/ofbiz-medusa-platform-plan.md`、`docs/specs/ofbiz-medusa-contract/spec.md`），OFBiz ↔ Medusa 双轨通过 `plugins/carpai-erp-bridge` 的 `/rest/carpai/*` 契约对接，统一响应信封 `{code,message,httpResponseStatus,data}`。
- 已确认的架构决策：房间跟随店铺；平台只做直播广场聚合；跨店联动放二期"连麦/串场"，观众回各自店铺房间下单。
- 本规格立项时，后端第一阶段已落地（作为本规格的既有实现基线，需在实施阶段做启动级验证与加固）：
  - `plugins/carpai-erp/entitydef/entitymodel.xml` 新增 7 实体：`CarpaiLiveRoom / CarpaiLiveSession / CarpaiLiveScript / CarpaiLiveProduct / CarpaiLiveMessage / CarpaiLiveRobotConfig / CarpaiLiveCouponGrant`；
  - `CarpaiLiveRoom.storeId` 唯一索引 `CARPAI_LR_STORE_UQ`；`CarpaiLiveScript(liveSessionId,cueSeq)`、`CarpaiLiveProduct(liveSessionId,productId)` 联合唯一；
  - `plugins/carpai-erp/data/CarpaiErpSeedData.xml` 播种 6 组状态机与 4 组枚举；`data/CarpaiLiveDemoData.xml`（ext reader）提供店铺 9000 的演示房间/场次/cue/商品/弹幕/发券；
  - `CarpaiLiveServices.groovy`（24 服务）+ `servicedef/live-services.xml` + `carpai.rest.xml` 的 `/rest/carpai/live/*` 资源；
  - 同期补齐园区桥 `servicedef/park-services.xml`（`carpaiAuthToken/carpaiSso` 标记 `auth=false`，修复 REST 参数过滤与响应信封兼容）。
- 前端现状：T08 代码即本仓 `medusa/apps/storefront`（Next.js App Router、React Server Actions `addToCart/placeOrder`、Tailwind、`src/components/site-header.tsx` 导航），当前通过 Medusa JS SDK 访问 9000 后端；直播 REST 在 OFBiz 8080，需要服务端代理/适配层与鉴权桥。
- T09 小程序与 T17 管理端代码库不在本 worktree（独立仓库/工作树），本规格对其只定义**契约与交接物**，任务在对应代码库实施。

## Functional Requirements

### 一、店铺/房间/场次

- **FR-1 房间归属与唯一约束**：每个 `ProductStore` 至多有一个 `CarpaiLiveRoom`；创建必填 `storeId`，服务层预查返回 `409/40902` 并带回已有 `liveRoomId`，数据库唯一索引 + 异常链识别（PG `23505`/MySQL `1062`/索引名）作为并发兜底；换绑 `storeId` 的更新执行同等校验。模型保留未来放开一店多间的迁移路径（删除唯一索引即可）。
- **FR-2 房间管理**：支持房间创建、查询（列表/详情，可按 storeId/statusId 过滤）、更新（名称、主播类型 `ROBOT/HUMAN/HYBRID`、机器人配置、封面、简介、状态、预告时间）。
- **FR-3 场次生命周期**：一个房间 1:N 场次；支持创建场次（场次序号自动递增、冗余 `storeId`）、开播 `start`（场次→`LS_LIVE`、房间→`LR_LIVE`、写实际开始时间）、关播 `end`（场次→`LS_ENDED`、房间→`LR_READY`、写结束时间）；状态迁移幂等（重复 start/end 不报错、不覆盖已存在的实际时间）。
- **FR-4 首屏聚合状态**：`GET /live/sessions/{id}/state` 一次返回 session、room、robotConfig、有序 cues、小黄车商品、最近可见消息与消息总数，供直播间首屏渲染。

### 二、脚本/商品/互动/营销

- **FR-5 讲解脚本 cue**：场次内按 `cueSeq` 排序的 cue 表，类型 `TALK/PRODUCT_CARD/COUPON`；`PRODUCT_CARD` 必填 `productId`；支持增（序号缺省追加）、改、删、查；cue 状态 `CUE_DRAFT/CUE_READY/CUE_PLAYED/CUE_SKIPPED`；支持触发偏移秒数、时长与附加动作 JSON。
- **FR-6 小黄车**：场次维度挂车，字段含展示顺序、直播专享价、币种、场次库存配额/已售、点击/订单/GMV 计数、状态 `LP_PENDING/LP_SHOWING/LP_PINNED/LP_REMOVED`；`(场次,商品)` 唯一，重复挂车走幂等 upsert（更新价格/顺序/重新上架，不产生重复行）；支持改、删、点击计数 +1。
- **FR-7 弹幕与消息**：`CarpaiLiveMessage` 记录观众（含 `guestToken` 匿名）、机器人、真人主播、系统四类角色的文本/商品卡/进场/发券/成交通知消息；含审核状态 `MSG_PENDING/MSG_VISIBLE/MSG_BLOCKED` 与过滤标记；列表默认只返回可见消息、按时间正序、限 500 条以内；发送时未登录观众用 guestToken。
- **FR-8 发券留痕**：`CarpaiLiveCouponGrant` 记录场次/房间/促销或券码/领取人/触发消息/状态（发放→领取→核销→过期）与核销订单。
- **FR-9 机器人配置**：`CarpaiLiveRobotConfig` 按店铺保留多版配置（不做唯一约束）：Agent/MCP 标识与端点、模型、人设提示词、知识范围 JSON、TTS 音色、数字人头像、语言、合规过滤词表、AI 标识文案、启用开关。

### 三、交易归因与机器人

- **FR-10 直播交易链路与归因**：观众从小黄车点击 → 商品详情/加购 → 复用现有购物车与下单链路；下单成功后在订单上写归因（OFBiz：`OrderAttribute` 的 `liveSessionId/liveRoomId/anchorType=ROBOT`；Medusa：cart/order metadata 同名键），并回写 `CarpaiLiveProduct.orderCount/gmvAmount/stockSold`（以订单/支付确认口径为准，允许异步校准）。
- **FR-11 机器人应答与讲解编排**：机器人回答必须基于 RAG 商品/内容知识与**实时工具调用**（查商品、价格、库存、活动、售后政策），不得编造价格库存；输出经敏感词/极限词过滤与（可选的）人工审核策略后落 `CarpaiLiveMessage(roleTypeId=ROBOT, filteredFlag=Y)`；脚本 cue 驱动的主动讲解与观众提问的被动应答共用同一应答服务。
- **FR-12 转化漏斗与复盘**：提供场次维度的观看（PV/峰值）、弹幕数、商品点击、加购、下单、GMV、券领取/核销统计，以及按商品的点击→成交转化；数据来源为直播表计数 + 订单归因，支持 T17 看板与直播复盘页。

### 四、前台（T08）/管理端（T17）/小程序（T09）

- **FR-13 直播广场与直播间（Next.js）**：storefront 新增 `/live`（跨店/按店列出预告与在播房间卡片：封面、店名、主播类型含"AI"角标、状态、预告时间）与 `/live/[sessionId]`（直播间：媒体/数字人展示位、AI 身份标识与说明、字幕条、商品卡/小黄车、弹幕流与发送框、券入口、加购/立即购买、分享）；导航 `site-header` 增加"直播"入口；支持 mock 数据模式与真实 OFBiz 数据模式切换（环境变量控制），在 OFBiz 未启动时原型仍可演示。
- **FR-14 管理端（T17 代码库，契约交接）**：直播间设置与机器人配置、脚本 cue 可视化编排（排序/类型/商品关联/话术编辑/预览）、小黄车管理（选品、直播价、配额）、开播/关播、弹幕审核与敏感词维护、场次数据看板与复盘；本期在本仓提供 REST 与契约文档，T17 页面在其独立仓库实施。
- **FR-15 小程序（T09 代码库，三期）**：直播广场与直播间原生页面；三期经选型预研确定 `live-player`/小程序直播组件或 RTC 方案后接入；支持微信登录态与 OFBiz SSO（`/rest/carpai/auth/sso` 已有端点）、分享卡片、小程序内加购下单与归因透传。

### 五、合规与演进

- **FR-16 AI 标识与内容安全**：虚拟主播形象/昵称、AI 语音、机器人弹幕回复均带显著"AI/虚拟"标识（配置 `aiLabelText`，默认"本直播间由 AI 虚拟主播提供讲解"）；全部机器人/观众消息留存审计；敏感词与广告法极限词过滤；弹幕支持先审后发/先发后审两种策略配置。
- **FR-17 资质与价格合规**：直播间与商品关联商家经营资质（复用/扩展现有商家资质字段，缺失时对受限类目禁止开播/挂车的校验点）；直播专享价必须有真实原价/促销依据，禁止虚构原价；直播话术过滤极限词。
- **FR-18 实时性演进**：MVP 弹幕与状态采用短轮询/SWR；二期引入 SSE 或 Redis pub-sub（项目已有 `cachebus-redis` 插件）支持多实例弹幕广播、在线人数与 cue 同步；三期 RTC/RTMP 音视频与回放（`recordingUrl/replayContentId` 字段已预留）。
- **FR-19 选型预研交付**：完成 TTS、2D 数字人、实时视频数字人、RTC/CDN/RTMP、微信小程序直播准入五条技术路线的选型报告（自研 vs 外采、成本、数据合规、延迟、与 OFBiz/Medusa/小程序集成方式、PoC 计划），作为二期/三期立项依据。

## Non-Functional Requirements

- **NFR-1 契约一致性**：所有直播端点沿用 `/rest/carpai/live/*` 与统一信封；REST 引用的每个服务必须在 servicedef 注册（本规格完成时 34 个 REST 引用已全部有定义）；新增端点同步更新 `contracts/openapi/sof-erp-commerce.yaml` 或单独的 live OpenAPI 片段。
- **NFR-2 多店隔离与鉴权**：读接口按 `storeId` 过滤；写操作（房间配置、脚本、挂车、开播关播、发券）要求登录且校验该用户对 `storeId` 的归属/运营权限（首期可复用 OFBiz 用户-店铺关系或 `admin`，但服务层必须预留权限校验点并在 T17 对接时补齐）；观众发消息允许匿名（guestToken），但需限流与内容审核。
- **NFR-3 可用性与性能**：直播间首屏 state 接口 P95 < 500ms（演示数据量级）；弹幕列表查询走 `(liveSessionId, createdDate)` 索引；计数类更新避免长事务；轮询间隔与分页上限在服务端强制。
- **NFR-4 可演进性**：不写死一店一间到代码分支逻辑（仅唯一索引与创建预查）；主播类型、消息角色、状态全部走枚举/StatusItem 播种，不硬编码中文状态；音视频与数字人能力通过 `CarpaiLiveRobotConfig` 配置和适配接口隔离。
- **NFR-5 可测试性**：Groovy 服务具备服务级/集成测试路径（OFBiz `testIntegration` 或独立 Spock/JUnit），唯一约束冲突、幂等挂车、状态机重复迁移、匿名发消息为必测用例；前端原型提供可点击验收路径与 mock 数据。
- **NFR-6 可观测性**：关键操作（建间冲突、开播关播、发券、机器人回复、下单归因失败）写 OFBiz `Debug` 日志并带 `liveSessionId/liveRoomId`；归因回写失败不得阻断下单主链路，进入补偿/对账。
- **NFR-7 兼容与部署**：实体增量在 PostgreSQL 与 OFBiz 自动建表/`entityrecord` 流程下可创建；演示数据仅 ext reader 装载，生产 seed 安装不引入业务演示数据；前端通过环境变量配置 OFBiz 地址与 token 桥，不把密钥暴露到浏览器。
- **NFR-8 中文与无障碍**：前台文案中文；直播间颜色/对比度与键盘可达性满足基本可用性；AI 标识不能仅靠颜色传达。

## Constraints

- **Technical**：
  - 后端只能使用 OFBiz 既有实体引擎、Groovy 服务、REST API 模块与现有 `cachebus-redis`；新增表必须 `CarpaiLive*` 前缀并在 `carpai-erp` 实体模型内登记；
  - 当前开发 shell 无 JDK/Java，Groovy 与 Gradle 编译、OFBiz 启动级验证需在具备 JDK 与运行环境的终端/CI 完成（已有 `ofbiz-run.log` 表明机器上曾以其他方式启动）；
  - storefront 为 Next.js App Router，服务端密钥（OFBiz 服务账号/JWT）只能在 Route Handler/Server Action 使用，浏览器端只接触会话态；
  - 小程序与 T17 为独立代码库，本仓只能交付契约、OpenAPI、演示数据与联调环境。
- **Business**：
  - 一店一间是当前阶段产品规则（数据库强制）；放开需走规格变更与索引迁移；
  - AI 生成内容标识、直播带货资质、价格与广告合规为上线前置条件，不可裁剪；
  - 直播交易必须复用现有购物车/订单/支付与售后体系，不允许资金绕过平台订单链路。
- **Dependencies**：
  - CarpAI MCP Agent 提供模型/工具编排能力（用户主线任务之一）；
  - T08 storefront 发版节奏、T09 小程序发版与微信类目/资质审核、T17 管理端排期；
  - 二三期供应商（TTS/数字人/RTC）选型与预算审批；
  - OFBiz 数据库需要执行新实体建表与唯一索引创建（若表已存在重复 `storeId` 会导致索引创建失败，需先清理）。

## Assumptions

- A1：店铺 9000 与商品 `CTN-001/CBL-001/STL-001/SEN-001` 等演示主数据已由 `CarpaiErpSeedData.xml` 播种，直播演示数据依赖它们。
- A2：MVP 阶段机器人"语音"可用浏览器 Web Speech API 或轻量 TTS 接入做演示，正式 TTS 供应商在选型后于二期替换；字幕与商品卡始终是第一优先级。
- A3：MVP 弹幕实时性用 3–5 秒轮询即可满足演示与早期试用，不需要一期引入 WebSocket 基础设施。
- A4：直播订单归因首期允许"下单时前端透传 + 服务端写 Attribute"，计数回写允许定时/手动校准，不要求实时强一致的 GMV 看板。
- A5：T17 管理端可先以 OFBiz 原生 screen（如有必要）或直接调用 REST 的独立页面过渡，但正式管理端以 T17 仓库为准。
- A6：微信小程序直播三期前需完成主体资质、类目与小程序直播组件/自建方案的合规确认。

## Acceptance Criteria

### AC-1：一店一间数据库强制
- **Type**: `rule`
- **Given**：`CarpaiLiveRoom` 表已建并存在 `storeId=9000` 的房间
- **When**：对同一 `storeId=9000` 再次调用 `POST /rest/carpai/live/rooms`，或并发提交两个建间请求
- **Then**：服务层预查返回业务错误 `code=40902/http=409` 且响应 `data.existingLiveRoomId` 为已有房间；并发漏过预查时数据库唯一索引 `CARPAI_LR_STORE_UQ` 冲突被捕获并转成同一语义响应，不向前端暴露 500/SQL 异常
- **Pass Condition**：串行重复创建与并发双创建均只保留一间房，响应为 409/40902；`CARPAI_LR_STORE_UQ` 在数据库元数据中为 unique
- **Evidence**：服务集成测试结果 + 数据库索引元数据截图/查询 + curl 响应样例

### AC-2：直播状态机与首屏聚合正确
- **Type**: `rule`
- **Given**：演示场次 `LIVE-SES-9001` 处于 `LS_LIVE`
- **When**：依次调用 state、end、重复 end、start
- **Then**：state 返回 room/session/cues/products/messages 完整聚合；end 后场次 `LS_ENDED`、房间 `LR_READY` 且 actualEndDate 被写入；重复 end 幂等不覆盖时间；再次 start 后场次/房间回到 LIVE 且 actualStartDate 保留首次值
- **Pass Condition**：状态与时间字段符合 FR-3，重复调用无 5xx、无脏数据
- **Evidence**：集成测试/接口调用记录与数据库前后镜像

### AC-3：脚本与小黄车约束生效
- **Type**: `rule`
- **Given**：一个已存在场次
- **When**：创建 `PRODUCT_CARD` 类型 cue 不传 productId；重复以同 `(session,product)` 调用挂车两次（第二次带新直播价）；重复 `(session,cueSeq)` 插入
- **Then**：缺 productId 返回 400/40002；重复挂车不新增行且价格/状态被更新为最新提交；重复 cueSeq 被联合唯一约束拒绝或被服务层转为明确 409
- **Pass Condition**：cue 与挂车数据满足唯一约束与幂等语义
- **Evidence**：服务测试 + 表行数与字段断言

### AC-4：弹幕审计与匿名支持
- **Type**: `rule`
- **Given**：未携带登录态的访客
- **When**：以 guestToken 发送 TEXT 消息；查询默认消息列表；以 `auditStatusId=ALL` 查询（运营）
- **Then**：消息落库且 `partyId` 为空、guestToken 保留、默认 `MSG_VISIBLE`；默认列表不含 `MSG_PENDING/MSG_BLOCKED`；ALL 可查全部；超过 500 条的 limit 被截断到 500
- **Pass Condition**：匿名消息可发可查，审核过滤与分页上限生效
- **Evidence**：接口测试与 `CarpaiLiveMessage` 记录

### AC-5：交易归因不阻断下单
- **Type**: `rule`
- **Given**：观众从某场次直播间进入商品并完成下单（Medusa 或 OFBiz 链路其一）
- **When**：下单请求携带 `liveSessionId/liveRoomId/anchorType`
- **Then**：订单（或其 metadata/OrderAttribute）包含三个归因键；`CarpaiLiveProduct` 计数可被校准更新；若归因写入库失败，下单主流程仍成功且错误进入日志/补偿
- **Pass Condition**：归因键可按场次检索到订单；故障注入下下单成功率 100% 且有错误日志/补偿记录
- **Evidence**：订单查询、OrderAttribute/metadata 记录、故障注入测试

### AC-6：机器人回答受工具与合规约束
- **Type**: `rule`
- **Given**：机器人应答服务接入商品/价格/库存工具与过滤词表
- **When**：观众询问"XX 现在多少钱、有多少库存"以及诱导"说全网第一"
- **Then**：回答中的价格/库存来自实时工具结果并可追溯到调用记录；极限词/违禁承诺被过滤或替换；每条机器人回复以 `roleTypeId=ROBOT` 落消息表且带 AI 标识文案
- **Pass Condition**：测试集中价格/库存问题答案与工具返回一致率 100%，合规词用例 0 漏出
- **Evidence**：应答服务测试集报告（含工具调用快照与过滤断言）

### AC-7：/live 可点击前端原型闭环
- **Type**: `rubric`
- **Dimension**：原型完整度与演示流畅度
- **Scale**: 1-5
- **Anchors**：1 = 只有静态列表；3 = 广场→直播间→弹幕/商品卡可点但加购链路断裂或仅 mock；5 = 广场、直播间、弹幕发送、商品卡/小黄车、加购跳转、AI 标识与 mock/真实双模式全部可点击走通，视觉达到内部演示水准且移动端可用
- **Pass Threshold**: >= 4
- **Evidence**：浏览器走查记录/截图、`npm run build` 或 lint 结果、mock 模式下的操作录屏/步骤记录

### AC-8：管理端与小程序契约交接质量
- **Type**: `rubric`
- **Dimension**：跨团队可并行实施程度
- **Scale**: 1-5
- **Anchors**：1 = 仅口头描述；3 = 有 REST 列表但缺字段语义/示例/错误码；5 = OpenAPI/契约片段、枚举与状态机、鉴权与错误码、示例报文、T09/T17 任务清单与验收标准齐备，外部团队无需反向读 OFBiz 源码即可开工
- **Pass Threshold**: >= 4
- **Evidence**：契约文档/OpenAPI diff、交接任务在 T09/T17 仓库的登记或本规格 tasks.md 中的交接包清单

### AC-9：合规与 AI 标识完备性
- **Type**: `rule`
- **Given**：直播间所有观众可见界面与消息
- **When**：走查机器人主播形象位、弹幕机器人回复、直播广场卡片、分享卡片
- **Then**：每个 AI/虚拟主播出现点均有显著"AI/虚拟"标识；审计消息留存可按场次导出；资质缺失的受限类目存在阻断或明确拦截点；直播价展示原价依据
- **Pass Condition**：走查清单全部通过，无标识缺失点；审计导出包含消息/发券/操作日志
- **Evidence**：合规走查表、界面截图、审计导出样例

### AC-10：选型预研可支撑二三期决策
- **Type**: `rubric`
- **Dimension**：技术选型报告的决策质量
- **Scale**: 1-5
- **Anchors**：1 = 资料堆砌无结论；3 = 列了方案与报价但缺 PoC 与集成设计；5 = 五条路线均有候选（≥2 家/方案）、成本模型、合规与资质要求、延迟/画质指标、与 OFBiz+Medusa+小程序的集成架构、PoC 验证结果或计划、明确推荐与风险
- **Pass Threshold**: >= 4
- **Evidence**：`docs/research/` 下选型报告与 PoC 记录、评审结论

### AC-11：后端可启动与契约自动化校验
- **Type**: `rule`
- **Given**：具备 JDK 的环境与 PostgreSQL（或演示数据库）
- **When**：执行数据加载（含 seed/ext）、OFBiz 启动、直播 REST 冒烟脚本
- **Then**：实体与唯一索引创建成功；种子与演示数据装载成功；24 个直播端点 + 6 个 park 端点通过冒烟（至少覆盖房间冲突、state、发消息、挂车幂等、token、sso 失败分支）；XML/服务注册无启动错误
- **Pass Condition**：启动日志无组件/服务加载 ERROR，冒烟脚本全部断言通过
- **Evidence**：启动日志片段、冒烟脚本与运行结果（作为实施阶段补录证据；当前环境无 JDK，允许标记 blocked 直至有 JDK 环境）

### AC-12：与 M14/T08/T09/T17/CarpAI MCP 计划咬合
- **Type**: `rubric`
- **Dimension**：任务编排与依赖管理质量
- **Scale**: 1-5
- **Anchors**：1 = 任务与现有任务线脱节；3 = 列出关联但依赖/交接物不清；5 = tasks.md 中每个任务标注对应任务线（M14/T08/T09/T17/MCP）、依赖、交付物与验收，关键路径（契约→前端原型→联调；选型→二期）清晰，且已完成基线有证据
- **Pass Threshold**: >= 4
- **Evidence**：本规格 `tasks.md` 与用户评审记录

## Open Questions

- [ ] Q1：直播下单主链路首期走哪条——Medusa 购物车/订单（storefront 现状）还是 OFBiz `carpaiCreateOrder`？归因双写如何对账（建议：storefront 继续 Medusa 下单，OFBiz 侧经 M14 同步/`ofbiz-sync` 回写归因；需与 M14 契约 owner 确认）。
- [ ] Q2：机器人应答服务的部署形态——OFBiz Groovy 内直接调 MCP HTTP 端点，还是独立 `live-agent` 编排服务（建议独立薄编排层，OFBiz 只存消息与工具 REST）。
- [ ] Q3：弹幕实时通道二期选型——SSE vs `cachebus-redis` pub-sub vs 第三方 IM/弹幕 SaaS；是否需要支撑多实例水平扩展。
- [ ] Q4：TTS/数字人供应商与预算：自研/开源（如本地 TTS + Live2D）与云厂商方案（讯飞/硅基智能/腾讯/阿里）的取舍；是否有园区统一采购。
- [ ] Q5：小程序直播路径——微信小程序直播组件（需类目与资质、规则限制）vs 自建 `live-player`+RTC/CDN vs 视频号联动；T09 仓库主体资质是否已具备。
- [x] Q6（2026-12-25 已决）：直播专享价仅存 `CarpaiLiveProduct.livePrice`，不新增 `CarpaiPriceTier` 的 `LIVE` 维度；生效窗口=所属场次直播窗口（`LS_LIVE` 且 `actualStartDate ≤ now`，关播即失效）；原价依据取 `ProductPrice(DEFAULT_PRICE, CNY)` 当前有效价，挂车/改价时 `livePrice > originalPrice` 拒绝（400/40002，禁止虚构原价）；加购与下单归因共用 `carpaiLiveValidateCheckout` 校验口径（42211/42212/42213）。
- [ ] Q7：管理端权限模型：T17 账号与 OFBiz `UserLogin/Party/Role`、店铺归属如何映射；主播运营角色是否需要细粒度权限（开播、改价、审核、发券分离）。
- [ ] Q8：直播回放与内容留存周期、弹幕审计留存周期与隐私（访客 guestToken/手机号）合规要求。
