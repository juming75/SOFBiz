# T17 管理端直播模块交接包（T20 交付物）

> 面向 T17 管理端开发：不读 Groovy 源码即可完成页面对接。
> 契约源：`contracts/openapi/live-commerce.yaml`（OpenAPI 3.1，live-commerce 24 → 26 个 operation）、`contracts/errors/error-codes.md`。
> 实现载体：Medusa Admin 扩展（`medusa/apps/backend/src/admin` + `src/api/admin/live/*` 代理），页面路由 `/app/live`（「直播运营台」）。

## 1. 页面清单与接口映射

管理端不直连 OFBiz，统一经 Medusa Admin 代理路由（`/admin/live/*`，自动带 Medusa Admin 会话鉴权）；代理再把请求转发到 OFBiz `/rest/carpai/live/*`（服务间 JWT，管理端不接触 OFBiz 地址与密钥）。

| # | 页面 | 用途 | OFBiz REST（operationId） | Medusa Admin 代理 | 实现状态 |
|---|---|---|---|---|---|
| 1 | 直播间设置 | 建间/改间（一店一间）、换绑机器人配置、启停 | `GET/POST /carpai/live/rooms`（`carpaiLiveListRooms` / `carpaiLiveCreateRoom`）、`GET/PUT /carpai/live/rooms/{liveRoomId}`（`carpaiLiveGetRoom` / `carpaiLiveUpdateRoom`） | `GET /admin/live/rooms`（已建，含场次） | 列表已建；建/改未建 |
| 2 | 机器人配置 | 提示词模板、知识范围、音色/形象、极限词表、AI 标识文案 | `GET/POST /carpai/live/robot-configs`（`carpaiLiveListRobotConfigs` / `carpaiLiveCreateRobotConfig`） | 未建 | 待建 |
| 3 | 脚本编排 | cue 增删改（TALK / PRODUCT_CARD / COUPON）、排序、时长 | `GET/POST /carpai/live/sessions/{liveSessionId}/cues`（`carpaiLiveListCues` / `carpaiLiveCreateCue`）、`PUT/DELETE /carpai/live/cues/{scriptCueId}`（`carpaiLiveUpdateCue` / `carpaiLiveDeleteCue`） | 未建 | 待建 |
| 4 | 小黄车 | 选品、直播价、配额、上下架/置顶 | `GET/POST /carpai/live/sessions/{liveSessionId}/products`（`carpaiLiveListProducts` / `carpaiLiveAddProduct`）、`PUT/DELETE /carpai/live/products/{liveProductId}`（`carpaiLiveUpdateProduct` / `carpaiLiveRemoveProduct`） | `GET /admin/live/sessions/{id}/products`（已建，只读） | 只读已建；编辑未建 |
| 5 | 开播控制台 | 建场次、开播、关播；实时看观看/小黄车/弹幕 | `POST /carpai/live/sessions`（`carpaiLiveCreateSession`）、`POST .../start`（`carpaiLiveStartSession`）、`POST .../end`（`carpaiLiveEndSession`）、`GET .../state`（`carpaiLiveSessionState`） | `POST /admin/live/sessions/{id}/start`、`.../end`（已建）；页面已建开播/关播 | 已建（建场次未建） |
| 6 | 弹幕审核 | 待审/已拦截消息查看与处置、AI 回复审计 | `GET/POST /carpai/live/sessions/{liveSessionId}/messages`（`carpaiLiveListMessages` / `carpaiLivePostMessage`） | `GET /admin/live/sessions/{id}/messages`（已建，只读，默认 `auditStatusId=ALL`） | 查看已建；审核动作待 T11 |
| 7 | 数据看板 | 归因成交、GMV、点击、券核销、对账/补偿 | `POST /carpai/live/sessions/{liveSessionId}/attribution`（`carpaiLiveRecordOrderAttribution`）、`POST .../reconcile`（`carpaiLiveReconcileCounts`）、`GET .../coupons`（`carpaiLiveListCouponGrants`） | `GET /admin/live/attributions`、`POST /admin/live/attributions`（`action=retry` / `reconcile`）（已建）；页面已建归因看板 + 对账校准 + 重试 | 归因看板已建；券/漏斗未建 |

> 已交付的管理端页面：`medusa/apps/backend/src/admin/routes/live/page.tsx`（直播运营台：房间/场次列表 + 开播/关播 + 小黄车计数 + 归因列表/重试/对账 + 弹幕只读审计）。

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

## 6. 演示账号与数据

- 演示数据：`plugins/carpai-erp/data/CarpaiLiveDemoData.xml`（ext reader），固定 ID：房间 `LIVE-ROOM-9000`、场次 `LIVE-SES-9001`、商品 `CTN-001/CBL-002/STL-003`。
- 前台入口：`/live`、`/live/LIVE-SES-9001`（MOCK 模式默认开启，无需 OFBiz/Medusa 后端）。
- 管理端入口：Medusa Admin 登录后侧栏「直播运营台」（`/app/live`）；需 OFBiz 与 Medusa 均运行，且已执行 `live_order_attribution` 迁移。
- 归因联调路径：直播间加购 → 写入 `sofbiz_live_attr` cookie → 加购/直播袋结算写入 `cart.metadata` → 下单 `order.placed` 订阅器落 `live_order_attribution` 并回写 `OrderAttribute` → 管理端「直播运营台」可见订单与状态，失败可重试或整场对账。

## 7. 未覆盖 / 后续任务

- T21 余项：脚本 cue 拖拽编辑、小黄车选品/改价/配额编辑、建场次表单、弹幕审核处置动作（依赖 T11 审核服务）。
- T22：场次漏斗、商品转化榜、CSV 导出。
- 商品映射：直播小黄车 → Medusa 变体依赖商品 `metadata.ofbiz_product_id`（`ofbiz-catalog-sync` 写入）；未映射商品在 `/store/live/cart/lines` 被整单拒绝并返回 `unmapped` 清单。
