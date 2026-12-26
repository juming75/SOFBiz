# T17 管理端直播模块交接包（T20 交付物）

> 面向 T17 管理端开发：不读 Groovy 源码即可完成页面对接。
> 契约源：`contracts/openapi/live-commerce.yaml`（OpenAPI 3.1，live-commerce 32 个 operation / 23 条路径）、`contracts/errors/error-codes.md`。
> 实现载体：Medusa Admin 扩展（`medusa/apps/backend/src/admin` + `src/api/admin/live/*` 代理），页面路由 `/app/live`（「直播运营台」）。

## 1. 页面清单与接口映射

管理端不直连 OFBiz，统一经 Medusa Admin 代理路由（`/admin/live/*`，自动带 Medusa Admin 会话鉴权）；代理再把请求转发到 OFBiz `/rest/carpai/live/*`（服务间 JWT，管理端不接触 OFBiz 地址与密钥）。

| # | 页面 | 用途 | OFBiz REST（operationId） | Medusa Admin 代理 | 实现状态 |
|---|---|---|---|---|---|
| 1 | 直播间设置 | 建间/改间（一店一间）、换绑机器人配置、审核模式、启停 | `GET/POST /carpai/live/rooms`（`carpaiLiveListRooms` / `carpaiLiveCreateRoom`）、`GET/PATCH /carpai/live/rooms/{liveRoomId}`（`carpaiLiveGetRoom` / `carpaiLiveUpdateRoom`） | `GET/POST /admin/live/rooms`、`PATCH /admin/live/rooms/{roomId}` | 已建（新建/编辑/绑定机器人/审核模式） |
| 2 | 机器人配置 | 提示词模板、知识范围、音色/形象、极限词表、AI 标识文案 | `GET/POST /carpai/live/robot-configs`（`carpaiLiveListRobotConfigs` / `carpaiLiveCreateRobotConfig`） | `GET/POST /admin/live/robot-configs` | 已建（列表/新建） |
| 3 | 脚本编排 | cue 增删改（TALK / PRODUCT_CARD / COUPON）、排序、时长、手动触发 | `GET/POST /carpai/live/sessions/{liveSessionId}/cues`（`carpaiLiveListCues` / `carpaiLiveCreateCue`）、`PATCH/DELETE /carpai/live/cues/{scriptCueId}`（`carpaiLiveUpdateCue` / `carpaiLiveDeleteCue`）、`POST /carpai/live/sessions/{liveSessionId}/cues/{scriptCueId}/run`（`carpaiLiveRunCue`） | `GET/POST /admin/live/sessions/{sessionId}/cues`、`PATCH/DELETE /admin/live/cues/{scriptCueId}`、`POST /admin/live/sessions/{sessionId}/cues/{scriptCueId}/run` | 已建（新增/编辑/上移下移/删除/运行） |
| 4 | 小黄车 | 选品、直播价、配额、上下架/置顶、移出 | `GET/POST /carpai/live/sessions/{liveSessionId}/products`（`carpaiLiveListProducts` / `carpaiLiveAddProduct`）、`PATCH/DELETE /carpai/live/products/{liveProductId}`（`carpaiLiveUpdateProduct` / `carpaiLiveRemoveProduct`） | `GET/POST /admin/live/sessions/{sessionId}/products`、`PATCH/DELETE /admin/live/products/{liveProductId}` | 已建（选品入车/改价/配额/上下架/移出/对账校准） |
| 5 | 开播控制台 | 建场次、开播、关播；实时看观看/小黄车/弹幕 | `POST /carpai/live/sessions`（`carpaiLiveCreateSession`）、`POST .../start`（`carpaiLiveStartSession`）、`POST .../end`（`carpaiLiveEndSession`）、`GET .../state`（`carpaiLiveSessionState`） | `POST /admin/live/sessions`、`POST /admin/live/sessions/{id}/start`、`.../end` | 已建（建场次/开播/关播） |
| 6 | 弹幕审核 | 待审/已拦截消息查看与处置、AI 回复审计 | `GET/POST /carpai/live/sessions/{liveSessionId}/messages`（`carpaiLiveListMessages` / `carpaiLivePostMessage`）、`POST /carpai/live/messages/{liveMessageId}/moderate`（`carpaiLiveModerateMessage`） | `GET /admin/live/sessions/{id}/messages`、`POST /admin/live/messages/{liveMessageId}/moderate` | 已建（筛选/通过/拦截/审核留痕） |
| 7 | 数据看板 | 归因成交、GMV、点击、券核销、漏斗、对账/补偿、审计导出 | `POST .../attribution`、`POST .../reconcile`、`GET .../coupons`、`GET .../analytics`（`carpaiLiveSessionAnalytics`）、`GET /carpai/live/analytics/overview`（`carpaiLiveOverviewAnalytics`） | `GET/POST /admin/live/attributions`、`GET /admin/live/sessions/{id}/analytics`、`GET /admin/live/analytics/overview`、`GET /admin/live/sessions/{id}/coupons` | 已建（运营台归因看板 + 独立数据看板页 `/app/live/analytics`，含漏斗/商品转化榜/CSV 导出） |

> 已交付的管理端页面：
> - `medusa/apps/backend/src/admin/routes/live/page.tsx`（直播运营台 `/app/live`：房间/场次列表 + 新建直播间/场次 + 开播/关播 + 直播间设置 + 四个页签「讲解脚本 / 小黄车 / 弹幕审核 / 订单归因」+ 机器人与数字人配置）。
> - `medusa/apps/backend/src/admin/routes/live/analytics/page.tsx`（直播数据看板 `/app/live/analytics`：多场次汇总、单场漏斗、商品转化榜、消息/券构成、统计口径说明、弹幕审计/发券/归因 CSV 导出）。
> - 复用组件：`src/admin/components/live/{cues-section,cart-section,messages-section,robot-configs-section,shared}.tsx|ts`。

## 2. 关键字段

- 直播间 `CarpaiLiveRoom`：`liveRoomId`、`storeId`、`roomName`、`hostType(ROBOT/HUMAN/HYBRID)`、`robotConfigId`、`statusId(LR_SETUP/LR_READY/LR_LIVE/LR_DISABLED)`。
- 场次 `CarpaiLiveSession`：`liveSessionId`、`liveRoomId`、`storeId`、`sessionSeq`、`statusId(LS_SCHEDULED/LS_LIVE/LS_ENDED/LS_CANCELLED)`、`actualStartDate/actualEndDate`、`peakViewerCount/totalViewCount`。
- cue `CarpaiLiveScriptCue`：`scriptCueId`、`cueSeq`、`cueType(TALK/PRODUCT_CARD/COUPON)`、`productId`、`productPromoId`、`cueText`、`actionPayload`、`triggerOffsetSec`、`durationSec`、`cueStatusId(CUE_DRAFT/CUE_READY/CUE_PLAYED/CUE_SKIPPED)`。
- 小黄车 `CarpaiLiveProduct`：`liveProductId`、`productId`、`displaySeq`、`livePrice`、`stockQuota`、`stockSold`、`clickCount`、`orderCount`、`gmvAmount`、`lpStatusId(LP_PENDING/LP_SHOWING/LP_PINNED/LP_REMOVED)`。
- 消息 `CarpaiLiveMessage`：`roleTypeId(VIEWER/ROBOT/HOST/SYSTEM)`、`msgType(TEXT/PRODUCT_CARD/ENTER/COUPON/ORDER)`、`auditStatusId(MSG_PENDING/MSG_VISIBLE/MSG_BLOCKED)`、`filteredFlag`（AI 生成标记）。
- 归因（Medusa `live_order_attribution`）：`order_id`（唯一，一单一次）、`live_session_id`、`live_room_id`、`anchor_type`、`status(pending/synced/failed)`、`ofbiz_order_id`、`last_error`。
- OFBiz 归因落库：`OrderAttribute`，`attrName ∈ {LIVE_SESSION_ID, LIVE_ROOM_ID, LIVE_ANCHOR_TYPE}`（与 `CARPAI_REQUEST_HASH` 同表）。

## 3. 状态机

- 直播间：`LR_SETUP → LR_READY → LR_LIVE → LR_READY`（关播回到可再次开播）；`LR_DISABLED` 为停用终态。
- 场次：`LS_SCHEDULED → LS_LIVE → LS_ENDED`；`LS_SCHEDULED → LS_CANCELLED`。
- 小黄车商品：`LP_PENDING → LP_SHOWING ⇄ LP_PINNED → LP_REMOVED`（`LP_REMOVED` 后不可再加购）。
- 订单归因：`pending → synced`（回写成功）；`pending → failed → synced`（管理端「重试回写」）；`failed` 场景可用「对账校准」按 `OrderAttribute` 全量重算计数。

## 4. 错误码（直播相关，完整表见 `contracts/errors/error-codes.md`）

| HTTP | code | 场景 | 管理端处置 |
|---|---|---|---|
| 400 | 40001 | 缺必填参数（storeId/liveSessionId/orderId 等） | 表单必填校验 |
| 400 | 40002 | 业务前置不满足（如 anchorType 非法、开播状态不允许） | 按 message 提示 |
| 404 | 40401 | 商品/价格/订单不存在 | 修正 ID |
| 404 | 40402 | 直播间不存在 | 返回房间列表 |
| 404 | 40403 | 直播场次不存在 | 返回场次列表 |
| 404 | 40406 | 建间/换绑店铺不存在 | 先补店铺主数据 |
| 409 | 40901 | 幂等键内容冲突（含：订单已归属其它直播场次） | 提示已归属场次，不可重复归属 |
| 409 | 40902 | 一店一间冲突（`data.existingLiveRoomId` 带回已有房间） | 跳转编辑已有房间 |
| 500 | 50001 | 未捕获异常 | 可重试并告警 |

> Medusa 代理层自有错误：`50202` = Medusa 向 OFBiz 回写失败（管理端重试接口返回，附 `record.last_error`）；`50201` = OFBiz 调用上游园区平台被拒（见 `contracts/errors/error-codes.md`）。`404 LIVE_PRODUCT_NOT_SYNCED` = 商品未同步到商城；`CART_NOT_FOUND` / `LIVE_CART_ID_REQUIRED` / `LIVE_SESSION_REQUIRED` / `LIVE_ITEMS_REQUIRED` 为 store 端加购字符串错误码，均登记于 `error-codes.md` §2.2。

## 5. 权限点（Q7：职责分离，待 T17 账号体系统一落地）

| 动作 | 建议权限点 | 说明 |
|---|---|---|
| 查看房间/场次/小黄车/归因/弹幕 | `live:read` | 只读运营与客服 |
| 建间/改间/换机器人配置/建场次 | `live:manage` | 运营主管 |
| 开播/关播 | `live:broadcast` | 当班主播/导播 |
| 小黄车改价/改配额/上下架 | `live:pricing` | 与开播权限分离，防临场乱价 |
| 发券（`carpaiLiveGrantCoupon`） | `live:coupon` | 财务/运营主管审批 |
| 弹幕审核（MSG_BLOCKED 处置） | `live:moderate` | 内容安全岗 |
| 归因重试/对账校准 | `live:reconcile` | 运营 + 财务 |

当前 Medusa Admin 扩展继承 Medusa 管理员会话鉴权，细粒度权限点需在 Medusa RBAC 或 T17 账号体系落地后接入。

> **T30 独立评审 P1-4R（已修复）**：`/admin/live/*` 代理已实现店铺隔离守卫 [live-admin-guard.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/live-admin-guard.ts)。**默认（未配置 `LIVE_ADMIN_STORE_MAP`/`LIVE_ADMIN_STORE_IDS`）保持一期「单店单管理员」行为不做限制**；多店部署必须配置 `LIVE_ADMIN_STORE_MAP='{"admin@example.com":["9000"],"ops@example.com":["9001"]}'`（或 `LIVE_ADMIN_STORE_IDS` 兜底），配置后管理端按登录用户邮箱/ID 限制可访问店铺：房间/场次/脚本/小黄车/弹幕/机器人配置/看板/归因代理均校验，越权返回 403/40301；资源 ID 级写接口（cue/product/message）多店隔离下必须带 `?sessionId=` 定位场次（缺参 400/40001），管理端组件已透传 `sessionId`。安全冒烟已覆盖：OFBiz 直连 31 项 + storefront SSR 1 项 + 管理端隔离/资源归属段 14 项（双管理员、11 类接口 403/40301、资源 ID 级 400/403、资源归属反向用例、`liveMessageId` 精确过滤、同 IP 轮换 guestToken 限流、非观众重复 `liveMessageId` 409、并发挂车、公开校验/点击 IP 限流、admin 正常路径）共 **46/46 PASS**；资源 ID 级写接口在隔离启用时除 `sessionId` 归属外还会校验目标资源确实属于该场次（`requireLiveResourceInSession`，弹幕按 `liveMessageId` 精确核对）。

## 6. 演示账号与数据

- 演示数据：`plugins/carpai-erp/data/CarpaiLiveDemoData.xml`（ext reader），固定 ID：房间 `LIVE-ROOM-9000`、场次 `LIVE-SES-9001`、商品 `CTN-001/CBL-002/STL-003`。
- 前台入口：`/live`、`/live/LIVE-SES-9001`（`OFBIZ_LIVE_MOCK` 默认 `false` 真实模式；显式设 `true` 才走本地夹具、无需 OFBiz/Medusa 后端）。
- 管理端入口：Medusa Admin 登录后侧栏「直播运营台」（`/app/live`）；需 OFBiz 与 Medusa 均运行，且已执行 `live_order_attribution` 迁移。
- 归因联调路径：直播间加购 → 写入 `sofbiz_live_attr` cookie → 加购/直播袋结算写入 `cart.metadata` → 下单 `order.placed` 订阅器落 `live_order_attribution` 并回写 `OrderAttribute` → 管理端「直播运营台」可见订单与状态，失败可重试或整场对账。

## 7. 未覆盖 / 后续任务

- 权限点落地：当前所有 `/admin/live/*` 代理路由继承 Medusa 管理员会话鉴权，店铺归属隔离已通过 `LIVE_ADMIN_STORE_MAP/LIVE_ADMIN_STORE_IDS` 环境变量配置实现（见 §5）；`live:pricing` / `live:broadcast` / `live:moderate` 等动作级 RBAC 仍待 Medusa RBAC 或 T17 账号体系落地。
- cue 拖拽排序：现为上移/下移按钮（按 1..n 重排并规避 `(liveSessionId,cueSeq)` 唯一索引冲突），未引入拖拽组件。
- 本地 HTTP 环境 Admin 登录：`production` 模式下 session cookie 带 `Secure`，纯 HTTP 访问时 `/auth/session` 不下发 cookie；本地验证可用 `NODE_ENV=development` 或 HTTPS 反向代理（生产部署须 HTTPS）。
- 商品映射：直播小黄车 → Medusa 变体依赖商品 `metadata.ofbiz_product_id`（`ofbiz-catalog-sync` 写入）；未映射商品在 `/store/live/cart/lines` 被整单拒绝并返回 `unmapped` 清单。

## 8. TR-20.2 交接包评审记录表（待 T17 owner 签字）

> 评审材料：本文件、[security-load-report.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/security-load-report.md)、[runbook.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/runbook.md)、[review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/review.md)、[external-dependencies-handoff.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/live-commerce-channel/external-dependencies-handoff.md)、冒烟脚本 `live-api-smoke.cjs` / `live-security-smoke.cjs`。
> T30 独立评审已抽检本交接包并修正过期项（契约数量 32 ops/23 paths、MOCK 默认值、管理端代理单店前提 → 已实现隔离守卫、安全冒烟项数）。

| 评审维度（1-5 分） | 评分要点 | 得分 | 备注 |
|---|---|---|---|
| 契约与入口完整性 | REST/OpenAPI/错误码/管理端代理/事件与埋点是否齐全且可核对 | | |
| 文档可操作性 | 建店/建间/机器人/合规/开播/应急/对账步骤能否按文档独立执行 | | |
| 证据可重放性 | 冒烟/安全/压测脚本与命令能否在一次性环境复现 | | |
| 交接边界清晰度 | 未覆盖项/外部阻塞/上线前置是否明确标注、责任到人 | | |
| 跨团队可并行度（TR-20.2 阈值 ≥4） | 前端/小程序/运营/运维能否依据本包并行推进 | | |

- 评审结论：`pass / conditional / fail`（均分 ≥4 为 pass）：______
- 必须整改项：______
- 评审人（T17 owner）：______　日期：______
