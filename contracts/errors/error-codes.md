# 错误码注册表

本表是 OFBiz 与 Medusa 共用的业务错误码唯一来源。两侧不得自定义新码，也不得改动既有码含义。

## 1. 编码规则

- `0` 表示成功。
- 业务码 = `HTTP 状态码 × 100 + 序号`，例如 `40401` = HTTP 404 的第 1 个场景。
- HTTP 状态负责传输语义，业务码负责定位场景；客户端先判 `code`，再决定是否重试。
- 错误响应体遵循 `ErrorEnvelope`：`{ "code": 40401, "message": "商品不存在: CTN-999", "data": null, "traceId": "..." }`。

## 2. 注册表

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 200 / 201 | `0` | 成功 | 双方 | 正常读取 `data` |
| 400 | `40001` | 请求缺少必填参数（通用；直播模块首发于缺 storeId/liveSessionId/content 等） | 双方 | 不重试；按 `message` 补齐参数 |
| 400 | `40002` | 请求参数业务前提不满足（如 `cueType=PRODUCT_CARD` 但未给 `productId`） | OFBiz | 不重试；按 `message` 修正请求体 |
| 401 | `40101` | 签名缺失或 HMAC 校验失败 | Medusa | 不重试；检查共享密钥与原始 body |
| 401 | `40102` | 园区/SSO 换发的 token 缺少必需 claim（如 party_id） | OFBiz | 不重试；检查 token 签发与 claim 映射，重新走 SSO |
| 401 | `40103` | SSO 换票/用户映射失败（上游园区平台异常或授权码无效） | OFBiz | 可重试一次；持续失败检查 SSO 配置与上游可用性 |
| 401 | `40104` | 直播写操作缺少登录上下文（OFBiz 服务层鉴权兜底，经统一业务信封返回） | OFBiz | 不重试；先完成登录/令牌换发 |
| 401 | `40105` | 统一登录账号或密码不正确（含账号不存在/禁用前置校验统一提示，避免枚举） | OFBiz | 不重试；核对账号密码 |
| 401 | `40106` | 统一登录身份绑定接口缺少管理员登录上下文（Medusa 管理端路由兜底，`POST /admin/erp/sso/bind`） | Medusa | 不重试；先以管理员身份登录商户后台 |
| 401 | `40108` | 园区桥入站鉴权失败：读端点缺/坏/过期 Bearer HS256 token，或写端点缺 `X-Signature`/`X-Timestamp`、HMAC 校验失败、时间戳超 ±300s 窗 | OFBiz | 不重试；读端点重新走 `/rest/carpai/auth/token` 换发，写端点核对共享密钥与签名串（body+timestamp_ms） |
| 403 | `40303` | 统一登录账号未分配 SOFBiz 业务角色（非 CARPAI_FACTORY/CARPAI_MERCHANT/CARPAI_BUYER）或账号已禁用 | OFBiz | 不重试；联系管理员分配角色/启用账号 |
| 403 | `40301` | 登录用户无该店铺直播间写权限（非 admin 且非 `ProductStore.payToPartyId` 主体成员；经统一业务信封返回） | OFBiz | 不重试；使用店铺主体账号或 admin |
| 404 | `40401` | 商品、价格或订单不存在（直播挂车时商品不存在也用此码） | OFBiz | 不重试；修正 ID 或转人工 |
| 404 | `40402` | 直播间（CarpaiLiveRoom）不存在 | OFBiz | 不重试；修正 liveRoomId |
| 404 | `40403` | 直播场次（CarpaiLiveSession）不存在 | OFBiz | 不重试；修正 liveSessionId |
| 404 | `40404` | 讲解脚本 cue（CarpaiLiveScript）不存在 | OFBiz | 不重试；刷新脚本列表 |
| 404 | `40405` | 小黄车商品（CarpaiLiveProduct）不存在 | OFBiz | 不重试；刷新小黄车 |
| 404 | `40406` | 直播建间/换绑时店铺（ProductStore）不存在 | OFBiz | 不重试；先补店铺主数据 |
| 409 | `40901` | 幂等键内容冲突（同键不同体） | OFBiz | 不重试；核对 body 后换新键 |
| 409 | `40902` | 该店铺已存在直播间（一店一间唯一约束 `CARPAI_LR_STORE_UQ` 冲突；首次预检响应 `data.existingLiveRoomId` 带回已有房间 ID） | OFBiz | 不重试；跳转/编辑已有房间，或换店铺 |
| 422 | `42201` | 请求字段缺失或非法 | 双方 | 不重试；按 `message` 修正请求 |
| 422 | `42202` | `Idempotency-Key` 与 `channelOrderId` 不一致 | OFBiz | 不重试；统一两者取值 |
| 422 | `42203` | 客户（Party）或店铺（ProductStore）不存在 | OFBiz | 不重试；先补主数据 |
| 404 | `40407` | 直播消息不存在（审核动作目标缺失） | OFBiz | 不重试；刷新弹幕列表 |
| 404 | `40408` | 直播讲解 cue 不存在（执行 cue 目标缺失） | OFBiz | 不重试；刷新脚本 cue 列表 |
| 404 | `40409` | 售后/退货/退款/质量异议单不存在（Medusa 售后记录或 OFBiz AfterSale Link 缺失） | 双方 | 不重试；核对渠道售后 ID 或先完成登记 |
| 404 | `40410` | 按店周期结算单不存在（settlement statement ID 或 statement key 缺失） | Medusa | 不重试；刷新结算单列表或核对结算单 ID |
| 404 | `40412` | 仓库（Facility）不存在（库存调拨源仓/目标仓缺失） | OFBiz | 不重试；补仓库主数据或修正 facilityId |
| 404 | `40413` | 商品进货成本不存在（商品无产品价，无法计算进货价） | OFBiz | 不重试；先补产品价或成本模型 |
| 404 | `40414` | 价格例外审批单不存在 | OFBiz | 不重试；核对 exceptionId |
| 403 | `40302` | 客户尝试访问/操作不属于自己的订单或售后单 | Medusa | 不重试；切换有权限的客户账号 |
| 403 | `40304` | 当前账号无价格例外审批权限（需 `CARPAI_PRC_APPROVER` 或 `FULLADMIN`） | OFBiz | 不重试；使用审批人账号 |
| 409 | `40903` | 售后单当前状态不允许请求的状态迁移（如已取消单再次退货） | OFBiz | 不重试；刷新状态后按合法状态机操作 |
| 409 | `40906` | 价格例外审批单状态不允许当前操作（非 `REQUESTED` 单重复审批） | OFBiz | 不重试；刷新审批单状态 |
| 409 | `40907` | OFBiz 统一账号已绑定其他 Medusa 管理员（`POST /admin/erp/sso/bind` provider_identity 冲突） | Medusa | 不重试；先解绑旧管理员或改用对应管理员账号 |
| 409 | `40904` | 结算单状态、版本或确认前提冲突（已确认冻结、乐观锁版本不符、存在 blocking issue） | Medusa | 不重试；刷新最新快照并按阻塞项处理后再提交 |
| 409 | `40905` | 同店铺、同币种的已确认结算周期与请求区间重叠（半开区间相邻不算重叠） | Medusa | 不重试；核对已有 confirmed 结算单或改走调整单 |
| 422 | `42215` | 售后类型、售后明细、数量/金额或状态迁移字段非法 | 双方 | 不重试；按 `message` 修正请求体 |
| 422 | `42216` | 结算查询/生成/确认参数非法（期间倒置、窗口超长、店铺/币种不支持、负应付未显式确认） | Medusa | 不重试；按 `message` 修正期间、店铺、币种或确认标记 |
| 422 | `42211` | 直播场次未在直播中（非 `LS_LIVE` 或不在直播价生效窗口内），直播价失效 | OFBiz | 不重试；回到直播广场/等待下场开播 |
| 422 | `42212` | 商品不在本场直播小黄车或已下架（`LP_REMOVED`） | OFBiz | 不重试；刷新小黄车后重选商品 |
| 422 | `42213` | 直播小黄车库存配额不足（请求数量 > `stockQuota - stockSold`） | OFBiz | 不重试；减少数量或等补货 |
| 422 | `42214` | 受限类目直播间未通过资质审核（`categoryRiskLevel=RESTRICTED` 且 `qualificationStatusId != QUAL_APPROVED`），禁止开播/挂车 | OFBiz | 不重试；在直播间设置登记资质并完成审核（`QUAL_APPROVED`）后再开播/挂车 |
| 422 | `42231` | 库存调拨源仓可用库存不足（`availableToPromise` 合计 < 请求数量） | OFBiz | 不重试；先补货/生产入库或减少调拨数量 |
| 422 | `42232` | 库存调拨参数非法（数量非正数/非数字、源仓与目标仓相同、店铺缺少仓映射） | 双方 | 不重试；按 `message` 修正调拨参数 |
| 422 | `42233` | 售后退货收货数量非法（小于等于 0，或累计实收超过 `ReturnItem.returnQuantity`） | OFBiz | 不重试；核对退货行与实收数量 |
| 422 | `42235` | 进货成本构成参数非法（成本项为负数或无法解析） | OFBiz | 不重试；按 `message` 修正成本项 |
| 422 | `42236` | 成交价低于/等于进货价且无有效例外审批（促销/清仓需先审批） | 双方 | 不重试；调价或走例外审批后携带 `exceptionId` |
| 422 | `42237` | 价格例外申请参数非法（最低价非法、原因码非法、有效期倒置或缺失、最低价高于进货价） | OFBiz | 不重试；按 `message` 修正申请 |
| 422 | `42238` | 当前 Medusa 管理员缺少 `auth_identity`，无法写入统一登录 `provider_identity`（`POST /admin/erp/sso/bind`） | Medusa | 不重试；通过 Medusa 正常管理员创建流程重建账号 |
| 429 | `42901` | 直播弹幕发送过于频繁（观众 5 条/10 秒、场次 100 条/10 秒） | OFBiz | 退避后重试；前端提示稍后再试 |
| 500 | `50001` | 未捕获异常（直播各服务的查询/写入异常统一收敛到此码，`message` 保留模块与操作上下文；Park 桥的拉取/发布/接收等内部异常也统一用此码） | 双方 | 可重试；连续失败告警 |
| 502 | `50201` | OFBiz 调用上游园区平台被拒（webhook/发布返回非成功 HTTP 状态，`message` 带 responseCode） | OFBiz | 按上游返回修正鉴权/报文后重试；持续失败联系园区平台 |
| 502 | `50202` | Medusa 代理层向 OFBiz 回写失败（管理端归因重试、统一登录身份绑定等代理回写接口返回，`record.last_error` / 响应 `message` 附原因） | Medusa | 可重试；持续失败检查 OFBiz 可用性与 `last_error` |
| 503 | `50301` | Park 桥共享密钥未配置，无法签发/校验：SSO token（`carpai.park.sso.secret`）、园区读端点 Bearer token（`carpai.api.secret`）、园区写端点入站 HMAC（`carpai.park.webhook.secret`），均 fail-closed | OFBiz | 在 `carpai.properties`/环境变量配置对应密钥后重试 |

> 直播模块（`/rest/carpai/live/*`）的完整接口契约见
> [../openapi/live-commerce.yaml](../openapi/live-commerce.yaml)，响应信封为
> `{ code, message, httpResponseStatus, data }`（不含 body 内 `traceId`，链路 ID 走 `X-Trace-Id` 头）。

### 2.1 直播模块开发期临时码纠偏记录（2026-12-25）

直播 Groovy 服务在契约评审前曾使用一版不符合本文编码规则的临时码，因尚无外部客户端对接，已在同一迭代内统一纠偏，任何文档/脚本不得再使用旧码：

| 旧临时码 | 新注册码 | 含义 |
|---|---|---|
| `40411` | `40406` | 店铺不存在 |
| `41041` | `40402` | 直播间不存在 |
| `41042` | `40403` | 直播场次不存在 |
| `41043` | `40404` | 讲解 cue 不存在 |
| `41044` | `40405` | 小黄车商品不存在 |
| `40901`（直播房间冲突用法） | `40902` | 一店一间冲突；`40901` 保留给幂等键内容冲突（含：直播消息非观众角色指定重复 `liveMessageId`，预查与并发唯一约束均返回 `409/40901`） |
| `51001`–`51062` | `50001` | 直播服务端未捕获异常，按 `message` 前缀定位具体操作 |
| Park 桥 `40411` | `40406` | 园区/店铺不存在（与直播建间共用店铺码） |
| Park 桥 `50002`–`50004` | `50001` | Park 桥内部异常统一兜底；上游平台拒绝用已登记的 `50201`，SSO 鉴权失败用 `40102/40103` |
| Medusa 回写失败误用 `50201` | `50202` | `50201` 保留给 OFBiz 调用上游园区平台被拒；Medusa 代理层回写失败改用 `50202` |

### 2.2 Medusa 路由层字符串错误码（Store 加购等本地校验）

以下字符串码由 Medusa 路由层本地校验直接返回（不进入 OFBiz 业务信封），与数字业务码共存；仅限本表已登记项，不得新增未登记字符串码：

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 400 | `LIVE_CART_ID_REQUIRED` | 加购缺少 `cart_id` | Medusa | 不重试；补齐购物车 ID |
| 400 | `LIVE_SESSION_REQUIRED` | 加购缺少 `live_session_id` | Medusa | 不重试；补齐直播场次 ID |
| 400 | `LIVE_ITEMS_REQUIRED` | 加购缺少 `items` | Medusa | 不重试；补齐待加购商品 |
| 404 | `CART_NOT_FOUND` | 购物车不存在 | Medusa | 不重试；重新创建或刷新购物车 |
| 404 | `LIVE_PRODUCT_NOT_SYNCED` | 直播商品未同步到商城 | Medusa | 不重试；先同步商品或转人工 |
| 200 | `COMPLIANCE_CONTEXT_MISSING` | 渠道 Listing 预检缺少目标市场 `marketCode`，合规门禁未执行（提示性 WARN，不阻断） | Medusa | 不视为合规通过；补齐市场上下文后重试预检 |
| 200 | `COMPLIANCE_CONTEXT_INVALID` | 合规门禁参数不完整（OFBiz 返回 `42253/40003`，降级为提示性 WARN，不阻断） | Medusa | 不视为合规通过；按合规规则补齐品类/市场/商品后重试 |
| 200 | `COMPLIANCE_UNAVAILABLE` | 合规门禁服务暂不可用（故障隔离为提示性 WARN，不影响既有预检，不阻断） | Medusa | 不视为合规通过；稍后重试或检查 OFBiz 状态 |

### 2.3 增长域（growth）错误码（2026-12-26 冻结）

增长域接口前缀为 Medusa `/store/growth/*` 与 `/admin/growth/*`（契约见 [../mappings/growth.md](../mappings/growth.md)），不修改 OFBiz 业务信封；错误体为 `{ code, message }`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 400 | `40003` | growth 请求参数非法（字段缺失/格式/长度/枚举/区间/URL 不合法/隐私同意缺失） | Medusa | 不重试；按 `message` 修正请求体 |
| 404 | `40413` | 增长内容不存在或未发布（Store 侧草稿按不存在处理） | Medusa | 不重试；核对 slug 或联系运营发布 |
| 404 | `40414` | 增长切片不存在或未发布（Store 侧草稿按不存在处理） | Medusa | 不重试；核对切片 ID 或联系运营发布 |
| 404 | `40415` | RFQ 线索不存在 | Medusa | 不重试；刷新线索列表 |
| 404 | `40416` | 助手会话不存在 | Medusa | 不重试；新建会话后重试 |
| 409 | `40906` | RFQ 线索状态迁移非法（仅允许 `NEW→CONTACTED→QUALIFIED→CLOSED` 及 `NEW/CONTACTED/QUALIFIED→CLOSED`） | Medusa | 不重试；刷新状态后按合法状态机操作 |
| 409 | `40907` | 增长内容 slug 已被占用（唯一约束冲突） | Medusa | 不重试；更换 slug |
| 429 | `42902` | 增长写接口触发限流（RFQ / 助手 / 事件按 IP 或访客滑动窗口） | Medusa | 退避后重试；前端提示稍后再试 |

### 2.4 多渠道协同（Channel Hub）错误码（2026-12-27 冻结）

渠道协同接口包含 Medusa `/admin/channels/*`、`/hooks/channels/{channelCode}` 与 OFBiz `/rest/carpai/channels/*`（契约见 [../mappings/multi-channel.md](../mappings/multi-channel.md)）；既有 `40101/40901/42201/50001/50202` 复用，不改变原语义。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40417` | 渠道档案不存在（Medusa `/admin/channels/*`） | Medusa | 不重试；刷新渠道列表 |
| 404 | `40418` | 渠道 Listing 不存在 | Medusa | 不重试；刷新 Listing 列表 |
| 404 | `40419` | 渠道发布任务/子任务不存在 | Medusa | 不重试；刷新任务列表 |
| 404 | `40420` | 渠道库存分配批次不存在（OFBiz `/carpai/channels/*/allocations/*`） | OFBiz | 不重试；核对 allocationId 或刷新分配列表 |
| 409 | `40908` | 渠道/Listing 唯一约束冲突、更新版本乐观锁不符或发布任务当前状态不允许该操作 | Medusa | 不重试；刷新最新数据后调整请求 |
| 409 | `40909` | 渠道库存分配批次当前状态不允许该操作（如已关闭批次继续释放） | OFBiz | 不重试；刷新分配状态 |
| 422 | `42241` | 渠道档案或发布任务参数非法（平台类型/适配器/范围非法、渠道映射缺失、试图修改渠道 code） | 双方 | 不重试；按 `message` 修正 |
| 422 | `42242` | 渠道 Listing 预检失败或覆盖字段非法（缺 ofbizProductId/externalSku、必填类目/属性/图片不满足、试图覆盖基础价/成本/库存） | Medusa | 不重试；按 `errors` 补齐后重新校验 |
| 422 | `42243` | 渠道库存分配参数非法（数量非正/非数字、商品或仓不存在、channelCode 非法） | OFBiz | 不重试；按 `message` 修正请求 |
| 422 | `42244` | 渠道可分配库存不足（仓物理 ATP − 所有渠道未消耗分配余量 < 请求分配量） | OFBiz | 不重试；减少分配量或先补货/释放其他渠道分配 |
| 422 | `42245` | 渠道分配释放数量非法（超过该批次剩余可释放量） | OFBiz | 不重试；刷新剩余量后调整释放数量 |
| 429 | `42903` | 渠道发布/库存推送触发限流或队列背压 | Medusa | 退避后重试；前端提示稍后再试 |
| 502 | `50203` | 渠道适配器调用外部平台失败（超时、非 2xx 或平台拒绝） | Medusa | 可重试；查看任务 `lastError`，修正配置/平台资质后重试 |

### 2.5 卖家数据决策层（归因 / 指标 / 适配器）错误码（2026-12-27 冻结）

接口前缀为 Medusa `/store/growth/*` 与 `/admin/growth/*`（契约见 [../mappings/seller-data.md](../mappings/seller-data.md)），复用 growth 错误体 `{ code, message }` 与既有 `40003/40302/42902/50001`，不改变原语义。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40421` | 归因触达/身份关联/转化记录不存在（`GET /admin/growth/attribution` 查无数据） | Medusa | 不重试；核对 visitor_id/order_id/channel_order_id |
| 422 | `42246` | 外部流量适配器未配置或不可用（`ga4`/`gtm`/`meta` 无凭据返回 `not_configured`） | Medusa | 不重试；先配置凭据或改用 fixture 适配器 |
| 422 | `42247` | 指标阈值参数非法（未知指标键、数值非有限/越界、scope_id 非法） | Medusa | 不重试；按 `message` 修正指标键与阈值 |
| 502 | `50204` | 外部流量适配器调用失败（同步/健康检查/转化回传异常） | Medusa | 可重试；查看响应 `message` 与适配器配置 |

### 2.6 卖家数据决策层（P1a 利润瀑布 / P1b 海外仓备货）错误码（2026-12-27 设计冻结，实现随 Task 5/6 落地）

接口前缀为 OFBiz `/rest/carpai/costs/*`、`/rest/carpai/margin/*`、`/rest/carpai/stocking/*` 与 Medusa `/admin/growth/costs/*`、`/admin/growth/margin/*`、`/admin/growth/stocking/*`（契约见 [../mappings/seller-profit-stocking.md](../mappings/seller-profit-stocking.md)）；复用 `40003/50001/50202`，不改变原语义。缺费率/缺参数不返回错误码，按契约返回缺口清单（`INCOMPLETE`/`INSUFFICIENT_DATA`）。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40422` | 成本要素费率（`CarpaiCostRate`）不存在 | OFBiz | 不重试；核对 rateId 或刷新费率列表 |
| 404 | `40423` | 【预留码，截至 2026-12-27 未在代码抛出】落地成本快照/利润瀑布（`CarpaiLandedCost`）不存在；当前版本无单快照 GET 端点，查询缺口以 200 响应内 `INCOMPLETE`/缺口清单表达，保留给后续 `GET /margin/waterfall/{snapshotId}` | OFBiz | 不重试；先计算快照或核对订单行 |
| 404 | `40424` | 海外仓（`CarpaiOverseasWarehouse`）不存在 | OFBiz | 不重试；核对 warehouseId 或先建档 |
| 404 | `40425` | 【预留码，截至 2026-12-27 未在代码抛出】备货参数（`CarpaiStockingParam`）不存在；当前版本无单参数 GET 端点，参数缺口以 `INSUFFICIENT_DATA` 缺口清单表达，保留给后续 `GET /stocking/params/{paramId}` | OFBiz | 不重试；核对 paramId 或刷新参数列表 |
| 404 | `40426` | 备货建议（`CarpaiStockingAdvice`）不存在 | OFBiz | 不重试；核对 adviceId 或先计算建议 |
| 404 | `40427` | 备货规则版本（`CarpaiStockingRule`）不存在 | OFBiz | 不重试；核对 ruleVersionId 或刷新规则列表 |
| 409 | `40910` | 成本费率/汇率/备货参数/规则/海外仓幂等键或唯一键冲突（同键不同体或编码重复） | OFBiz | 不重试；核对既有记录，修改内容后换新键/编码 |
| 409 | `40911` | 备货规则激活冲突（非 DRAFT/RETIRED 或并发激活）或备货建议重复确认冲突（同建议不同确认内容） | OFBiz | 不重试；刷新规则/建议与确认状态后调整 |
| 422 | `42248` | 成本要素费率/汇率参数非法（类型/范围/计算方式/基数/币种/生效区间/数值越界） | OFBiz | 不重试；按 `message` 修正请求 |
| 422 | `42249` | 利润瀑布计算或查询参数非法（订单行不存在/期间倒置/窗口超长/聚合维度非法/币种不支持） | OFBiz | 不重试；按 `message` 修正订单、期间或维度 |
| 422 | `42250` | 海外仓/备货参数/在途登记参数非法（类型/范围/平台/数值/生效区间非法） | OFBiz | 不重试；按 `message` 修正请求 |
| 422 | `42251` | 备货建议计算或查询参数非法（范围超限/规则未激活/基准日或期间非法） | OFBiz | 不重试；先激活规则或缩小计算范围 |
| 422 | `42252` | 备货人工确认参数非法（decision 非法/调整数量缺失或为负/min>max） | OFBiz | 不重试；按 `message` 修正确认内容 |

### 2.7 卖家数据决策层（P1c 合规知识库与门禁）错误码（2026-12-27 冻结）

接口前缀为 OFBiz `/rest/carpai/compliance/*` 与 Medusa `/admin/growth/compliance/*`（契约见 [../mappings/seller-compliance.md](../mappings/seller-compliance.md)）；复用 `40003/50001/50202/40910`，不改变原语义。未复核/过期/暂无规则不返回错误码，按契约返回提示性 `warnings` 与门禁 `WARN`（不视为合规通过，不直接阻断）。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40428` | 合规规则（`CarpaiComplianceRule`）不存在 | OFBiz | 不重试；核对 ruleId 或刷新规则列表 |
| 409 | `40912` | 合规规则状态迁移非法或版本冲突（非 DRAFT 提交复核、非 PENDING_REVIEW 复核、同 ruleCode+version 重复、已复核规则重复变更结论） | OFBiz | 不重试；刷新规则状态后按合法迁移操作 |
| 422 | `42253` | 合规规则/证据/查询/门禁参数非法（品类/市场/规则类型/状态/证据清单/来源 URL/生效区间/证据类型/商品不存在/复核人不存在） | OFBiz | 不重试；按 `message` 修正请求 |

### 2.8 卖家数据决策层（P2 卖家健康度与诊断报告）错误码（2026-12-27 冻结）

接口前缀为 Medusa `/admin/growth/health*`（契约见 [../mappings/seller-health.md](../mappings/seller-health.md)）；**无新增错误码**，仅复用 `40003`（`days/scope_id/as_of/format` 参数非法）与 `50001`（未捕获异常）。数据源缺失/降级/不可用不返回错误码，按契约在报告内标注 `unavailable/degraded/blocked`、`missing_data` 与 `DATA_SOURCE_BLOCKED` 风险信号。

### 2.9 经销商模式与租户守卫（D1）错误码（2026-12-28 冻结）

接口前缀为 OFBiz `/rest/carpai/tenant/*`（契约见 [../mappings/dealer-tenant-mode.md](../mappings/dealer-tenant-mode.md)），服务层守卫 `carpaiDealerDomainGuard` 经 `bizac.xml` 服务 ECA 在制造/人力等关闭域写服务执行前阻断；复用统一信封 `{ code, message, httpResponseStatus, data }`，拒绝事件写 `CarpaiAuthAudit(eventType='DLR_DOMAIN_DENY')`。`ENFORCED_CLOSED_DOMAINS` 当前仅 `MANUFACTURING/HUMANRES`（curated 首批 9 条 ECA）；QC/MES/直播/订单域**不在**守卫口径内，逐域防线与残余风险登记见契约映射 §4.3（QC=经销商保留域+40312 角色闸门；MES=实例级 API Key+制造源头 ECA 拦截；直播/订单=开放域）。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40305` | 经销商模式（`tenantMode=DEALER`）主体调用已关闭功能域（`MANUFACTURING`/`HUMANRES`）的写服务，被租户模式守卫阻断（ECA `auth` 事件 fail，目标服务不执行；审计事件 `DLR_DOMAIN_DENY`，`reason=<domain>:<targetService>`） | OFBiz | 不重试；该功能在经销商裁剪版未开放，改用进销存/成本/结算域接口或联系平台管理员 |
| 403 | `40306` | 非平台管理员（无 `FULLADMIN` 权限）尝试新建/变更租户模式档案 `CarpaiTenantProfile`（经销商主体不得自行切换 `tenantMode`/`dealerDeployment`，防提权） | OFBiz | 不重试；由平台运营管理员操作 |
| 404 | `40429` | 租户模式档案（`CarpaiTenantProfile`，按 `tenantProfileId` 查询）不存在 | OFBiz | 不重试；核对档案 ID 或先由平台管理员建档 |
| 409 | `40913` | 同一 `partyId` 已存在租户模式档案（`CARPAI_TP_PARTY_UQ` 唯一约束/预查冲突），重复建档 | OFBiz | 不重试；改为更新既有档案（upsert 按 partyId 定位） |
| 422 | `42254` | 租户模式参数非法：`tenantMode` 非 `FACTORY/DEALER`、`dealerDeployment` 非 `MULTI_TENANT/STANDALONE_TRIM/EXTERNAL_ERP`、DEALER 缺 deployment、守卫 `domain` 不在已登记关闭域集合 | OFBiz | 不重试；按 `message` 修正枚举值或补齐必填字段 |

### 2.10 主体-店铺-仓库角色映射（D2）错误码（2026-12-28 冻结）

接口前缀为 OFBiz `/rest/carpai/facility-mappings*`；映射权威在 OFBiz，Medusa StoreProfile 仅保存投影。复用统一信封 `{ code, message, httpResponseStatus, data }`，写操作要求 `FULLADMIN` 或 `CARPAI_FAC_ADMIN`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40307` | 非平台/仓库管理员尝试新增、更新或停用主体-仓库映射 | OFBiz | 不重试；由平台运营或仓库管理员操作 |
| 404 | `40430` | 按 mappingId 查询/变更映射不存在，或按商品/店铺/角色解析不到有效仓库映射 | OFBiz | 不重试；补齐映射主数据、修正 scope/role 或显式传 facilityId |
| 409 | `40914` | 同 party/store/product/prefix/category 作用域、同 facilityRole 与 facilityId 已存在 ACTIVE 映射；重复建档 | OFBiz | 不重试；更新既有映射或先停用旧映射 |
| 422 | `42255` | 仓库映射参数非法：facilityRole 不在 RAW/WIP/FG/GW/AS/BATCH/IN_TRANSIT/OVERSEAS、status/sourceType/priority/生效区间非法 | OFBiz | 不重试；按 `message` 修正参数 |

### 2.11 采购收货成本自动回填（D3）错误码（2026-12-28 冻结）

接口前缀为 OFBiz `/rest/carpai/purchase-cost-backfills*`、`/purchase-receipts/*/cost-backfill` 与 `/cost-snapshots`；采购收货后的自动回填由 `receiveInventoryProduct` commit ECA 触发。进货价/落地成本快照为敏感经营数据，查询与人工重试要求 `FULLADMIN` 或 `CARPAI_PRC_APPROVER`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40308` | 非成本管理员尝试查询成本快照或重试采购成本回填 | OFBiz | 不重试；由平台/价格管理员操作 |
| 404 | `40431` | 按 backfillId 查询采购成本回填台账不存在 | OFBiz | 不重试；核对台账 ID 或改用 receiptId 重放 |
| 422 | `42256` | 采购成本回填缺少 receiptId/backfillId、收货单不存在、收货数量或单位成本无效、收货记录缺少商品/仓库 | OFBiz | 不重试；补齐收货主数据后通过管理员重试入口补偿 |

### 2.12 直播 ATP 软配额与销售扣减冲销（D4/D5）错误码（2026-12-28 冻结）

直播 ATP 是加车/结算前的软配额展示与预校验，不替代订单事务内 OFBiz 硬扣减；销售扣减人工冲销用于错误扣减/盘差更正，客户退货仍走 `carpaiReceiveReturn`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40309` | 非库存调整管理员尝试创建销售扣减冲销单 | OFBiz | 不重试；由 `FULLADMIN` 或 `CARPAI_INV_ADJUSTER` 操作 |
| 403 | `40310` | 非直播/仓库管理员尝试维护直播 ATP 库存策略 | OFBiz | 不重试；由直播运营或仓库管理员操作 |
| 404 | `40432` | 按 deductionId/reversalId/requestId 查询不到原销售扣减单、扣减明细或冲销单 | OFBiz | 不重试；核对单据 ID |
| 409 | `40915` | 冲销 requestId 相同但请求内容哈希不一致，或原扣减单/冲销单状态不允许继续冲销 | OFBiz | 不重试；核对幂等键与原单状态，必要时换新 requestId |
| 422 | `42257` | 冲销数量超过未冲销余额、缺少原因码/明细/目标仓，或把客户退货误走人工冲销（应走 `carpaiReceiveReturn`） | OFBiz | 不重试；按 `message` 修正数量、原因或改走退货流程 |
| 422 | `42258` | 直播库存策略非法：来源不是 INDEPENDENT/FACILITY_ATP、安全库存为负、FACILITY_ATP 仓库/映射无法解析 | OFBiz | 不重试；补齐仓库映射或改用独立配额 |

### 2.13 平台商家入驻（ONB-1）错误码（2026-12-30 新增）

接口前缀为 OFBiz `/rest/carpai/merchant/*`；入驻申请、资质、审核与审核通过后的开店编排权威在 OFBiz，Medusa BFF/Admin 仅做渠道与审核台。统一信封 `{ code, message, httpResponseStatus, data }`；申请人侧服务要求登录经办人，审核侧要求 `FULLADMIN` 或 `CARPAI_ONB_REVIEWER`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40311` | 非审核员（非 `FULLADMIN`/`CARPAI_ONB_REVIEWER`）访问审核队列/审核动作/开通重试；或非申请主体成员访问、修改他人入驻申请与资质 | OFBiz | 不重试；切换有权限账号或仅操作本人申请 |
| 404 | `40433` | 按 applicationNo/qualificationId 查询的入驻申请、资质件或审核单不存在，或对当前角色不可见（不泄露存在性） | OFBiz | 不重试；核对单号或重新发起申请 |
| 409 | `40916` | 同一 USCC 已存在在途入驻申请（SUBMITTED/REVIEWING/SUPPLEMENT）；申请状态非法迁移（如未受理直接通过、终态再操作、非补正态调用重新提交）；开店编排幂等状态冲突 | OFBiz | 不重试；继续既有申请或按当前状态调用对应动作，失败可走 provision-retry |
| 422 | `42259` | 入驻申请材料非法：USCC 长度/校验位错误、店型不在 MST_FACTORY/MST_DEALER/MST_CATEGORY、联系人手机/邮箱格式非法、缺企业名称/法定代表人/店铺名/经营类目、提交时缺营业执照、授权经销店缺品牌授权书、未勾选入驻协议、资质类型/附件元数据非法 | OFBiz | 不重试；按 `message` 与字段明细补齐修正后重新提交 |

### 2.14 MES 集成（自研 MES 双向对接）错误码（2026-12-30 新增）

MES 回传接口前缀为 OFBiz `/rest/carpai/mes/v1/*`（契约基址 `/ext/mes/v1/*` 的映射见 [../mappings/mes-integration.md](../mappings/mes-integration.md)）；OFBiz→MES 下发为服务层出站调用。MES 写接口强制 `X-Api-Key` + `X-Signature`（HMAC-SHA256，签名串 = 原始 body + `X-Timestamp`）+ `X-Timestamp`（±300s 防重放窗口）+ `X-Nonce` + `Idempotency-Key`，全部在服务层自验（`auth="false"`，不依赖 OFBiz 登录态）。统一信封 `{ code, message, httpResponseStatus, data }`；幂等重放返回首次处理结果并带 `data.idempotentReplay=true`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 401 | `40107` | MES API Key 无效（含租户凭据模式下实例级全局 Key 已失效）、HMAC 签名校验失败、`X-Timestamp` 超出 ±300s 时间窗或 `X-Nonce` 重放 | OFBiz | 不重试；核对密钥/签名串（body+timestamp）/时钟同步与 nonce 唯一性 |
| 403 | `40313` | MES 租户凭据回传/下发指向不属于该凭据租户的工单（`CarpaiMesCredential.partyId` 与工单厂商指派/facility 白名单三级锚点均不匹配，跨租户回传被拒；凭据表为空时实例级 Key 兼容期跳过本校验） | OFBiz | 不重试；核对 `X-Api-Key` 对应租户与工单归属，用本租户凭据重发 |
| 404 | `40434` | MES 完工/质量/工时回报引用的工单（WorkEffort，经 `workEffortId` 或 MES `woId` 映射）不存在 | OFBiz | 不重试；先下发工单并确认同步档案后重放回报 |
| 404 | `40435` | MES 同步档案（工单同步/回报台账/事件台账）不存在 | OFBiz | 不重试；核对档案 ID |
| 404 | `40442` | MES 租户凭据按 credentialId 停用/查询不存在（`DELETE /mes/credentials/{credentialId}`） | OFBiz | 不重试；核对凭据 ID 或先 `GET /mes/credentials` |
| 409 | `40917` | MES 回报幂等冲突：同 `Idempotency-Key`/`reportId`/`consumptionId`/`eventId` 但内容哈希不一致，或工单状态不允许该回报（如已完工再报完工） | OFBiz | 不重试；核对既有回报内容或刷新工单状态；内容一致的重放直接返回首次结果（非错误） |
| 422 | `42260` | MES 回传参数非法（完工/工时/质量/物料消耗必填字段缺失、数量非正、`inspectionType` 不在 IQC/IPQC/OQC/FCT、`result` 不在 PASS/FAIL/REWORK、日期不可解析、事件信封缺 `eventId`/`eventType`/`payload`） | OFBiz | 不重试；按 `message` 修正回报体 |
| 422 | `42261` | MES 物料消耗批次不存在或消耗后库存不足（`items[].productId` 无 `lotId` 批次档案，或 `quantity` 超过批次可用量） | OFBiz | 不重试；核对批次发料单与批次库存 |
| 502 | `50205` | OFBiz→MES 下发被拒或不可达（MES 服务未配置真实基址保持 fail-closed、非 2xx、连接超时；`message` 带原因与 MES 响应） | OFBiz | 可重试；配置 `carpai.mes.endpoint` 后重试，持续失败检查 MES 可用性 |
| 502 | `50206` | OFBiz→独立 APS 求解服务（Timefold）调用失败（服务未启动、非 2xx、连接/求解超时；`message` 带异常类与原因） | OFBiz | 可重试；确认 `carpai.aps.endpoint` 可达后重试，持续失败检查 APS 求解服务（端口 8099） |

守恒对账（`finishedGoodQty + scrapQty + reworkQty` 与 `qtyPlanned` 偏差超阈值）不返回错误码，按契约在响应 `data.conservationCheck` 内标注 `OK/DEVIATION` 与偏差值，并写告警台账（message 前缀 `MES-CONSERVATION`）。

### 2.15 直播多语（阶段 2 契约化）错误码（2026-12-30 新增）

直播多语接口前缀为 OFBiz `/rest/carpai/live/cues/{scriptCueId}/i18n*` 与 `/rest/carpai/live/i18n/glossary*`（cue 译文子表 `CarpaiLiveCueI18n`、术语库 `CarpaiI18nGlossary`）；`carpaiLiveRunCue`/`carpaiLiveRobotReply`/`carpaiLivePostMessage` 新增 `locale` 等入参共用本段。审核状态机 `TRV_DRAFT/TRV_MT → TRV_REVIEWED → TRV_PUBLISHED`（另有 `TRV_STALE` 源文过期）。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40436` | cue 译文（CarpaiLiveCueI18n）按 `(scriptCueId, locale)` 查询/更新/删除不存在 | OFBiz | 不重试；刷新译文列表或先创建 |
| 404 | `40437` | 术语库条目（CarpaiI18nGlossary）不存在 | OFBiz | 不重试；刷新术语列表 |
| 409 | `40918` | 直播多语唯一约束冲突：同 cue 同 locale 重复创建译文，或同 `(sourceLang,targetLang,domainId,sourceTerm)` 重复建术语 | OFBiz | 不重试；改为 PATCH 更新既有译文/术语 |
| 422 | `42221` | 执行 cue 指定了 `locale` 但该语种译文缺失或未审核（非 `TRV_REVIEWED/TRV_PUBLISHED`），禁止未审核工业品脚本进公共播报链路 | OFBiz | 不重试；先完成该语种译文人工审核，或去掉 `locale` 用源文播报 |
| 422 | `42262` | 直播多语参数非法：`locale/detectedLocale/replyLocale` 不在平台 21 语白名单、`translateStatusId/domainId/statusId` 枚举非法 | 双方 | 不重试；按 `message` 修正枚举取值 |

### 2.16 检验流程引擎（IQC/IPQC/OQC）错误码（2026-12-30 新增）

接口前缀为 OFBiz `/rest/carpai/qc/v1/*`（方案 plans、检验单 orders、处置 dispositions、看板 dashboard），管理端 REST 会话鉴权 + 服务层角色校验：`CARPAI_QC_INSPECTOR`（检验员：方案维护/建单/开始/提交/取消/发起处置）、`CARPAI_QC_REVIEWER`（处置决策员：批准/驳回/执行处置）、`FULLADMIN` 直通。检验单状态机 `QC_CREATED → QC_IN_PROGRESS → QC_PASSED / QC_FAILED →(处置 EXECUTED) QC_DISPOSITIONED / QC_CANCELLED`。MES 质检回传（`/mes/v1/quality-results`）携带 `inspectionId/inspectionNo` 时自动挂单推进，挂单失败优雅降级记入 `data.inspectionAttachMessage`，不阻塞回传主流程。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40312` | 非检验员/处置决策员（非 `FULLADMIN`/`CARPAI_QC_INSPECTOR`/`CARPAI_QC_REVIEWER`）访问方案维护、建单、开始检验、提交结果、取消、处置发起/决策/执行 | OFBiz | 不重试；切换有权限账号或申请对应安全组 |
| 404 | `40438` | 检验方案（CarpaiQcPlan）不存在或非 ACTIVE 不可用于建单引用 | OFBiz | 不重试；核对 planId 或先启用方案 |
| 404 | `40439` | 检验单（CarpaiQcOrder）按 inspectionId 查询/操作不存在 | OFBiz | 不重试；核对检验单号或刷新列表 |
| 404 | `40440` | 处置单（CarpaiQcDisposition）按 dispositionId 决策/执行不存在 | OFBiz | 不重试；核对处置单号 |
| 409 | `40919` | 检验单/方案状态冲突：状态机非法迁移（终态再提交、QC_CREATED 直接无效操作）、方案版本唯一约束冲突、同类型同产品多 ACTIVE 方案、已判定不合格再提交结果、处置数量合计≠不合格数 | OFBiz | 不重试；按当前状态调用对应动作或刷新列表 |
| 409 | `40920` | 处置单状态冲突：非 PROPOSED 决策、非 APPROVED 执行、同检验单存在在途处置单 | OFBiz | 不重试；先完成在途处置决策 |
| 422 | `42263` | 检验参数非法：`inspectionType` 不在 IQC/IPQC/OQC/FCT、`sourceType/samplingType/itemType/verdict/dispositionType` 枚举非法、数量非正或越界（sampleQty>sourceQty）、FAIL 记录缺 defectCode、处置数量为负或合计不等于 failQty、引用的 Product/Facility/Party/WorkEffort 不存在、日期不可解析 | OFBiz | 不重试；按 `message` 修正参数后重试 |

### 2.16.1 QC 统计分析错误码（切片 1 新增，2026-12-30）

接口前缀为 OFBiz `/rest/carpai/qc/v1/analysis/*`（检查表 check-sheet、帕累托 pareto、层别 stratify、直方图 histogram、AQL 查表 aql-lookup），全部只读统计、管理端 REST 会话鉴权。复用 42263 覆盖统计参数非法：`strataBy` 不在 defectCode/itemType/facilityId（层别另含 inspectionType）、`topN` 非正或超 100、`lotSize` 非正整数、`aql` 不在 0.25/0.4/0.65/1.0/1.5/2.5/4.0、直方图计量值样本不足（<2 个 measuredValue）、日期不可解析。无新增专属错误码。

### 2.16.2 QC 统计分析错误码（切片 2/3 新增，2026-12-31）

接口前缀 `/rest/carpai/qc/v1/analysis/*` 新增：批次判定 judge-lot（POST）、判定记录 judge-lots（GET）、SPC 控制图 control-chart（GET）、过程能力 capability（GET），均管理端 REST 会话鉴权。复用 42263 覆盖：批次判定参数非法（`lotSize` 非正整、`aql` 不在白名单、`defectQty` 非负整、`inspectionType` 非法、缺 `productId`、无法匹配 AQL 表）；SPC 控制图/过程能力参数非法（`chartType` 不在 XBAR_R/I_MR/P、`subgroupSize` 越界 2~10、XBAR_R 完整子组不足 2 个、I_MR/P 有效样本/已检批不足 2、`usl`/`lsl` 均缺或 `usl ≤ lsl`、计量值 `measuredValue` 不足、日期不可解析）。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 409 | `40923` | AQL 转移状态冲突：连续批序列已处暂停检验（STEOPED，加严检验累计 5 批不接收），未带 `restart=Y` 继续判定 | OFBiz | 不重试；先根因整改并确认，后传 `restart=Y` 从加严检验重新起步 |

### 2.17 组织/人员管理（Party 模型）错误码（2026-12-30 新增）

接口前缀为 OFBiz `/rest/carpai/org/v1/*`（主体 parties、角色 roles、登录账号 user-logins），管理端 REST 会话鉴权 + 服务层角色校验：`CARPAI_ORG_ADMIN`（组织管理员：主体/角色/账号全流程维护）、`FULLADMIN` 直通。基于 OFBiz 标准 Party/Person/PartyGroup/PartyRole/RoleType/UserLogin 模型，无自建实体；建账号经 OFBiz `createUserLogin` 服务加密密码；内置 `admin` 账号拒绝停用。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40313` | 非组织管理员（非 `FULLADMIN`/`CARPAI_ORG_ADMIN`）访问主体列表/详情/创建/更新/状态、角色分配/撤销/字典、账号创建/启停 | OFBiz | 不重试；切换有权限账号或申请 CARPAI_ORG_ADMIN 安全组 |
| 404 | `40441` | 主体（Party）按 partyId 查询/更新/状态/角色/账号操作不存在 | OFBiz | 不重试；核对主体 ID 或先创建 |
| 404 | `40442` | 登录账号（UserLogin）按 userLoginId 启停操作不存在 | OFBiz | 不重试；核对账号 ID 或先创建 |
| 404 | `40443` | 主体未分配该角色（PartyRole 撤销时不存在） | OFBiz | 不重试；刷新角色列表 |
| 409 | `40921` | 组织档案冲突：自定义 partyId 重复、userLoginId 已存在、createUserLogin 服务拒绝（密码策略等） | OFBiz | 不重试；改用系统生成 ID 或换账号名/符合密码策略 |
| 422 | `42264` | 组织参数非法：`partyTypeId` 不在 PERSON/PARTY_GROUP、PERSON 缺姓名或 PARTY_GROUP 缺组织名、`statusId` 枚举非法、roleTypeId 不存在、userLoginId 缺失、密码少于 5 位或两次输入不一致、尝试停用内置 admin | OFBiz | 不重试；按 `message` 修正参数后重试 |

### 2.18 IE 标准工时 / 停机台账（IE-COST-1）错误码（2026-12-30 新增）

接口前缀为 OFBiz `/rest/carpai/ie/v1/*`（标准工时 std-routes、停机 downtime、设施利用率 facilities/{facilityId}/utilization），管理端 REST 会话鉴权 + 服务层写权限校验：`FULLADMIN` / `CARPAI_FAC_ADMIN` 可写，其余登录会话只读。实体 `CarpaiStdRoute`（产品×工序标准工时，同产品唯一 ACTIVE 版本）、`CarpaiDowntime`（停机台账）、`CarpaiDowntimeReason`（原因字典 8 条 seed）。spec：`.trae/specs/ie-cost-mapping/spec.md`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40314` | 非写权限（非 `FULLADMIN`/`CARPAI_FAC_ADMIN`）调用 IE 写服务（保存/变更标准工时状态/登记停机） | OFBiz | 不重试；切换有权限账号或申请 CARPAI_FAC_ADMIN 安全组 |
| 404 | `40444` | 标准工时（CarpaiStdRoute）按 stdRouteId 查询/更新/状态变更不存在 | OFBiz | 不重试；先创建或核对 ID |
| 404 | `40445` | 停机记录（CarpaiDowntime）按 downtimeId 操作不存在（预留：本期无按 ID 变更接口，供后续补偿/撤销服务使用） | OFBiz | 不重试；核对 ID |
| 409 | `40922` | 标准工时冲突：同产品已有另一 ACTIVE 行（启用冲突），或 (productId, version, opSeqId) 唯一键冲突 | OFBiz | 不重试；先停用旧版或改用新版本号 |
| 422 | `42265` | IE 参数非法：缺参、`stdMinutes`/`opSeqId` 非正数、`statusId` 枚举非法、产品/工厂/工单/停机原因码不存在、停机区间 `thruDate ≤ fromDate` | OFBiz | 不重试；按 `message` 修正参数后重试 |
| 422 | `42266` | 利用率窗口非法：`windowThru ≤ windowFrom`，或窗口可用分钟 ≤ 0 | OFBiz | 不重试；修正窗口参数后重试 |

### 2.19 IE 产线拓扑/成本差异/防错点检（IE-COST-2）错误码（2026-12-31 新增）

接口前缀为 OFBiz `/rest/carpai/ie/v1/*`（产线 lines、线工序 lines/{lineId}/operations、线平衡 lines/{lineId}/balance、OEE facilities/{facilityId}/oee、人效 products/{productId}/labor-efficiency、成本差异 cost-variances、防错 poka-yokes、点检 inspections），管理端 REST 会话鉴权 + 服务层写权限校验：`FULLADMIN` / `CARPAI_FAC_ADMIN` 可写，其余登录会话只读。实体 `CarpaiManufacturingLine`/`CarpaiLineOperation`/`CarpaiCostVariance`/`CarpaiPokaYokeCheck`/`CarpaiAssetInspection`。spec：`.trae/specs/ie-cost-mapping/spec-ie-cost-2.md`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 403 | `40315` | 非写权限（非 `FULLADMIN`/`CARPAI_FAC_ADMIN`）调用 IE2 写服务（保存产线/线工序/防错检查点/点检登记/成本差异计算） | OFBiz | 不重试；切换有权限账号或申请 CARPAI_FAC_ADMIN 安全组 |
| 404 | `40446` | 产线（CarpaiManufacturingLine）按 lineId 查询/更新/挂接不存在 | OFBiz | 不重试；先创建产线或核对 ID |
| 404 | `40447` | 线工序（CarpaiLineOperation）按 lineOpId 更新不存在 | OFBiz | 不重试；先创建或核对 ID |
| 404 | `40448` | 防错检查点（CarpaiPokaYokeCheck）按 checkpointId 更新不存在 | OFBiz | 不重试；先创建或核对 ID |
| 404 | `40449` | TPM 点检记录（CarpaiAssetInspection）按 inspectionId 执行不存在 | OFBiz | 不重试；先登记或核对 ID |
| 404 | `40450` | 成本差异行（CarpaiCostVariance）按 varianceId 操作不存在（预留：本期无按 ID 变更接口，供后续补偿/撤销服务使用） | OFBiz | 不重试；核对 ID |
| 409 | `40924` | 唯一键冲突：线工序 (lineId,opSeqId) 或 防错检查点 (lineId,opSeqId,checkType) 已存在 | OFBiz | 不重试；改用已有记录的 ID 做更新，或换工序序号/检查类型 |
| 422 | `42267` | IE2 参数非法：缺参、枚举非法（statusId/checkType/failureAction/periodType/result/varianceType）、引用实体不存在（facility/line/product/workEffort/fixedAsset）、CT/金额非正、窗口倒置 | OFBiz | 不重试；按 `message` 修正参数后重试 |
| 422 | `42268` | 线平衡不可计算：线无工序或 CT（cycleTimeStd）数据全空 | OFBiz | 不重试；先补线工序 CT 主数据 |
| 422 | `42269` | 人效不可计算：产品无 ACTIVE 标准工时，或窗口内实际人工小时 ≤ 0（无 MES TIME 回传） | OFBiz | 不重试；先建标准工时并等待工时回传 |
| 422 | `42270` | OEE 不可计算：窗口倒置/可用分钟 ≤ 0，或窗口内产量（good+scrap+rework）为 0 | OFBiz | 不重试；调整窗口或等待产量回传 |

### 2.20 IE 工位抽样/OEE 线级/差异自动对账/动作时间库（IE-COST-3）错误码（2026-12-31 新增）

接口前缀为 OFBiz `/rest/carpai/ie/v1/*`（工位抽样 workstation-samples、线级 OEE lines/{lineId}/oee、差异自动对账 cost-variances/reconcile、动作标准 action-stds[/{actionStdId}]），管理端 REST 会话鉴权 + 服务层写权限校验：`FULLADMIN` / `CARPAI_FAC_ADMIN` 可写，其余登录会话只读。实体 `CarpaiWorkstationSample`/`CarpaiActionStd`（新增），`CarpaiCostVariance`（复用 §2.19，UPSERT 唯一键 (workEffortId,productId,varianceType)）。OEE 线级与 §2.19 facility OEE 共用 `TechDataCalendar` 日历化可用分钟口径（`calendarConfigured` 标志，无日历回退自然分钟）。spec：`.trae/specs/ie-cost-mapping/spec-ie-cost-3.md`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40451` | 工位抽样记录（CarpaiWorkstationSample）按 sampleId 更新不存在 | OFBiz | 不重试；先登记或核对 ID |
| 404 | `40452` | 动作标准（CarpaiActionStd）按 actionStdId 更新/单查不存在 | OFBiz | 不重试；先创建或核对 ID |
| 409 | `40925` | 唯一键冲突：动作标准 actionCode 已存在 | OFBiz | 不重试；改用已有记录 ID 更新或换动作码 |
| 422 | `42271` | IE3 参数非法：缺参、抽样状态/抽样方式/动作标准状态枚举非法、引用实体不存在（facility/line/actionStd）、standardTime 非正 | OFBiz | 不重试；按 message 修正参数后重试 |
| 422 | `42272` | 差异对账不可计算：实际侧无数据（无已 POSTED 物料消耗/无工时回传/无对应分录）或标准侧不可推导（缺标准价/标准费率） | OFBiz | 不重试；先补权威源数据或显式传 stdAmount |

> 复用既有：`40315`（非写权限）、`40446`（产线不存在）、`42267`（IE 段通用参数非法，抽样/对账缺参/枚举/product 不存在沿用）、`42270`（OEE 族数据非法，线级 OEE 窗口/产量沿用）。`40445/40446..40450` 已占用，404xx 段从 40451 续接。

### 2.21 IE 人机工效风险评估（IE-COST-4）错误码（2027-01-01 新增）

接口前缀为 OFBiz `/rest/carpai/ie/v1/ergo-assessments[/{assessmentId}]`（评估列表 GET、登记/更新 POST、单查 GET），管理端 REST 会话鉴权 + 服务层写权限校验：`FULLADMIN` / `CARPAI_FAC_ADMIN` 可写，其余登录会话只读。实体 `CarpaiErgoAssessment`（新增，人机工效风险评估事件；method 留痕 RULA/REBA/NIOSH/CUSTOM，riskLevel 服务端统一 4 档推导 ERGO_RISK_LOW/MODERATE/HIGH/CRITICAL，statusId 开放/闭环 ERGO_ASSESS_OPEN/CLOSED）。spec：`.trae/specs/ie-cost-mapping/spec-ie-cost-4.md`。

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40453` | 人机工效评估记录（CarpaiErgoAssessment）按 assessmentId 更新/单查不存在 | OFBiz | 不重试；先经列表/单查核对 ID |
| 422 | `42273` | IE4 参数非法：缺参（facilityId/method/score/assessmentDate）、method 非 RULA/REBA/NIOSH/CUSTOM、score 非数值或超 [0,10]、riskLevel/statusId 枚举非法、窗口倒置 | OFBiz | 不重试；按 message 修正参数后重试 |

> 复用既有：`40315`（非写权限）、`40446`（产线不存在）、`42267`（工厂/设备不存在）。`40451/40452` 已占用（§2.20），404xx 段从 40453 续接。

## 3. 传输层错误（默认不进入业务信封）

下表只登记由 HTTP 框架、REST 网关或代理层直接产生的传输错误。OFBiz 服务层 `fail()` 显式返回的鉴权兜底码 `40104` 与 `40301` 属于统一业务信封，已在 §2 注册，不在本表重复登记。

| HTTP | 场景 | 触发端 | 说明 |
|---|---|---|---|
| 401 | HTTP Basic 认证失败 | OFBiz | 检查 `OFBIZ_REST_USER` / `OFBIZ_REST_PASSWORD` |
| 401 | `X-SOFBiz-Signature` HMAC 校验失败 | Medusa | 检查共享密钥与原始 body 编码 |
| 405 | 方法不支持 | 双方 | 对照 OpenAPI 的 `operationId` |
| 415 | `Content-Type` 不是 `application/json` | 双方 | 修正请求头 |

## 4. 新增错误码流程

1. 在本表登记 HTTP、code、场景、触发端、客户端处理；
2. 更新对应 OpenAPI 契约（`openapi/sof-erp-commerce.yaml` 或直播模块 `openapi/live-commerce.yaml`）中对应响应的 `example`；
3. 在两侧同一迭代内实现；
4. 不复用已废弃码，废弃时在表中标注 `deprecated` 并保留至少一个大版本。
