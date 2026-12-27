# 多渠道协同（Channel Hub）契约与数据映射

> 对应规格：[.trae/specs/multi-channel-hub/spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/multi-channel-hub/spec.md)
> 上位映射：[core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md)（商品/价格/库存/订单权威边界不改变）
> 状态：**Task 1 统一契约冻结（2026-12-27）**；本文件冻结模型、API、状态机、幂等与错误码，业务实现按 tasks.md Task 2–8 推进。

## 1. 职责与数据归属

| 领域 | 权威方 | 写入方式 | 读取/投影方 |
|---|---|---|---|
| 渠道档案 `channel_account` | Medusa（`channel-hub` 模块） | Admin API | 适配器、Admin 页面 |
| 渠道 Listing / 展示覆盖 `channel_listing` | Medusa | Admin API / 发布任务回写 | 适配器、Storefront（自营站） |
| 发布任务 `channel_publish_job / channel_publish_task` | Medusa | 发布编排与处理器 | Admin、适配器 |
| Outbox / WebhookInbox / 库存推送状态 | Medusa | Outbox 写入、验签回调、处理器 | Admin、对账脚本 |
| 渠道库存分配桶与流水 `CarpaiChannelAllocation / Entry` | OFBiz | OFBiz 服务 / REST（事务 + advisory lock） | Medusa Admin 代理、对账脚本 |
| 商品基础数据/价格/成本/物理库存/订单执行 | OFBiz | 既有契约（不因本模块改变） | Medusa、适配器、运营 |
| 平台发布/库存推送到外部平台 | 各渠道适配器 | `ChannelAdapter` 实现；只做协议转换 | Medusa 任务系统 |

**禁止事项**：
- 禁止 Medusa 或适配器直接修改 OFBiz 的 `InventoryItem` / 库存数量；渠道分配与销售扣减只能通过 OFBiz 服务/REST。
- 禁止在 `channel_account.config` 或任何表中保存平台明文密钥/Token；只保存 `credentialsRef`（env 变量前缀或密钥管理引用）。
- 禁止 Listing 覆盖基础价/成本/库存；渠道只允许展示字段与渠道价格策略覆盖。

## 2. Medusa `channel-hub` 数据模型（新增表，仅新增迁移）

### 2.1 `channel_account`

| 字段 | 类型 | 约束/说明 |
|---|---|---|
| `id` | text PK | Medusa 生成 ID |
| `code` | text | **UNIQUE NOT NULL**，短码 ≤20（`STOREFRONT/PARK/DOUYIN/TAOBAO/JD/GOOGLE` 或环境后缀） |
| `name` | text | 展示名 |
| `platform_type` | text | `SELF_SITE/PARK_PLATFORM/DOUYIN/TAOBAO/JD/GOOGLE` |
| `adapter_key` | text | 适配器注册键（`self-site/park/mock` 等），未知值校验失败 |
| `status` | text default `ACTIVE` | `ACTIVE/DISABLED` |
| `sales_channel_id` | text nullable | 关联 Medusa Sales Channel（自营站/多店复用） |
| `store_profile_id` | text nullable | 关联 `store_profile` |
| `ofbiz_store_id` | text nullable | 订单落 OFBiz 的 `ProductStore` |
| `ofbiz_channel_code` | text nullable | OFBiz 分配桶/订单属性使用的 `channelCode`，缺省取 `code` |
| `inventory_mode` | text default `SHARED` | `SHARED/DEDICATED` |
| `config` | jsonb nullable | 非敏感配置：回调地址、类目映射、自动发布开关 `autoPublishUpdates`、库存缓冲 `stockBuffer` 等 |
| `credentials_ref` | text nullable | 密钥引用名（如 `CHANNEL_PARK_`），不存明文 |
| `created_at/updated_at/deleted_at` | timestamptz | 软删除 |

索引：`UNIQUE(code)`；`INDEX(platform_type,status)`。

### 2.2 `channel_listing`

| 字段 | 类型 | 约束/说明 |
|---|---|---|
| `id` | text PK | 生成 ID |
| `channel_account_id` | text | NOT NULL，逻辑关联 `channel_account.id` |
| `product_id` | text | Medusa 商品 ID |
| `variant_id` | text | Medusa 变体 ID |
| `ofbiz_product_id` | text nullable | 对应 OFBiz 商品 ID（与 Medusa metadata 对齐，预检必填） |
| `external_product_id` | text nullable | 平台商品 ID（发布成功回写） |
| `external_sku` | text | 渠道 SKU，NOT NULL |
| `category_path` | text nullable | 平台类目路径/类目 ID |
| `title_override` / `description_override` | text nullable | 渠道标题/描述覆盖 |
| `media_override` / `attribute_overrides` | jsonb nullable | 渠道图片/属性覆盖 |
| `price_override` | jsonb nullable | 渠道价格策略（加价率/促销/渠道价），不得覆盖基础价字段 |
| `status` | text default `DRAFT` | `DRAFT/READY/SUBMITTING/ONLINE/REJECTED/OFFLINE` |
| `listing_version` | integer default 1 | 可发布字段变更时 +1，用于任务幂等与乐观锁 |
| `last_published_version` | integer nullable | 最近一次发布成功的版本 |
| `last_error` | text nullable | 最近错误（校验/适配器/平台审核） |
| `external_status` | jsonb nullable | 平台原始状态/审核原因 |
| `published_at` / `last_synced_at` | timestamptz nullable | 时间戳 |
| `created_at/updated_at/deleted_at` | timestamptz | 软删除 |

索引：`UNIQUE(channel_account_id, variant_id)`；`UNIQUE(channel_account_id, external_sku)`；`INDEX(status)`。

### 2.3 `channel_publish_job`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | 任务批次 ID |
| `channel_account_id` | text nullable | 单渠道时填写；多渠道批量可空 |
| `action` | text | `PUBLISH/UPDATE/UNPUBLISH/REPUBLISH` |
| `scope` | text | `PRODUCT/VARIANT/BATCH` |
| `status` | text default `PENDING` | `PENDING/RUNNING/PARTIAL/SUCCEEDED/FAILED/CANCELLED` |
| `idempotency_key` | text | **UNIQUE NOT NULL**；用户传入或 API 生成并在响应回显 |
| `total_count/succeeded_count/failed_count` | integer default 0 | 汇总 |
| `requested_by` | text nullable | 管理员 ID |
| `error_summary` | text nullable | 失败摘要 |
| `created_at/updated_at/started_at/finished_at` | timestamptz | 时间戳 |

### 2.4 `channel_publish_task`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | 任务 ID |
| `job_id` | text | NOT NULL |
| `listing_id` / `channel_account_id` | text | NOT NULL |
| `action` | text | 同任务动作 |
| `status` | text default `PENDING` | `PENDING/SUBMITTING/SUCCEEDED/FAILED/REJECTED/SKIPPED` |
| `attempt_count` | integer default 0 | 重试次数 |
| `listing_version` | integer | 任务快照版本 |
| `idempotency_key` | text | **UNIQUE NOT NULL** = `jobId:listingId:action:listingVersion` |
| `external_task_id` | text nullable | 平台任务/审核单号 |
| `request_payload` / `response_payload` | jsonb nullable | 适配器请求/响应（脱敏，不含密钥） |
| `last_error` | text nullable | 最近错误 |
| `next_retry_at` | timestamptz nullable | 下次可重试时间 |
| `created_at/updated_at` | timestamptz | 时间戳 |

索引：`INDEX(job_id,status)`；`INDEX(listing_id,status)`；`INDEX(status,next_retry_at)`。

### 2.5 `channel_outbox`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | |
| `aggregate_type` / `aggregate_id` | text | 如 `product/{id}`、`listing/{id}` |
| `event_type` | text | 如 `listing.publish_requested`、`product.updated`、`allocation.changed` |
| `payload` | jsonb | 事件载荷（只含 ID 与必要快照版本，不含密钥） |
| `status` | text default `PENDING` | `PENDING/PROCESSING/DONE/FAILED/DEAD` |
| `attempts` | integer default 0 | 尝试次数；超过上限转 `DEAD` |
| `idempotency_key` | text | **UNIQUE NOT NULL** |
| `available_at` | timestamptz default now | 可消费时间 |
| `locked_at/processed_at` | timestamptz nullable | 锁与完成时间 |
| `last_error` | text nullable | |
| `created_at/updated_at` | timestamptz | |

### 2.6 `channel_webhook_inbox`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | |
| `channel_code` | text | 与 `channel_account.code` 对应 |
| `event_id` | text | 平台事件唯一 ID |
| `event_type` | text | 平台事件类型 |
| `payload_hash` | text | 原始 body SHA-256 |
| `signature_valid` | boolean default false | 验签结果；未验签进入 `IGNORED/FAILED`，不执行副作用 |
| `status` | text default `RECEIVED` | `RECEIVED/PROCESSING/PROCESSED/IGNORED/FAILED` |
| `attempts` | integer default 0 | |
| `error` | text nullable | |
| `received_at/processed_at` | timestamptz | |

索引：`UNIQUE(channel_code, event_id)`；`INDEX(status)`。

### 2.7 `channel_stock_sync_state`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | |
| `channel_account_id` | text | 逻辑关联渠道账号 |
| `variant_id` | text | Medusa 变体 |
| `last_pushed_qty` | numeric nullable | 最近成功推送数量（Medusa `model.bigNumber()` 会同时生成兜底列 `raw_last_pushed_qty`，实现阶段保留） |
| `last_pushed_version` | integer default 0 | 单调递增推送版本；回退需新版本并审计 |
| `platform_reported_qty` | numeric nullable | 平台回传/拉取的可售数量（`model.bigNumber()` 伴随列 `raw_platform_reported_qty` 同保留） |
| `status` | text default `PENDING` | `PENDING/SYNCED/FAILED` |
| `last_error` | text nullable | |
| `last_pushed_at/last_reported_at` | timestamptz nullable | |

索引：`UNIQUE(channel_account_id, variant_id)`。

## 3. OFBiz 渠道分配账本模型（Task 4 实现）

### 3.1 `CarpaiChannelAllocation`

| 字段 | 类型 | 说明 |
|---|---|---|
| `allocationId` | id-vlong PK | 序列生成 |
| `requestId` | long-varchar(80) | **UNIQUE**（`CARPAI_CA_REQ_UQ`）幂等键 |
| `channelCode` | id (varchar 20) | 渠道短码 |
| `productId` | id-vlong (varchar 20) | OFBiz 商品 ID |
| `facilityId` | id-vlong (varchar 20) | 分配所属仓 |
| `quantity` | numeric | 分配数量（>0） |
| `consumedQuantity` | numeric default 0 | 已由渠道订单消耗 |
| `releasedQuantity` | numeric default 0 | 已释放/回收 |
| `statusId` | id (varchar 20) | `ACTIVE`（有余量）/`CLOSED`（余量为 0） |
| `note` | long-varchar nullable | 备注 |
| `createdByUserLogin` | id-vlong nullable | 操作人 |
| `createdDate/updatedDate` | date-time | |

余量计算：`remaining = quantity - consumedQuantity - releasedQuantity`（服务内校验不变量 `0 <= remaining <= quantity`，DB 层更新同事务）。
索引：`UNIQUE(requestId)`；`INDEX(channelCode, productId, facilityId, statusId)`。

### 3.2 `CarpaiChannelAllocationEntry`

| 字段 | 类型 | 说明 |
|---|---|---|
| `entryId` | id-vlong PK | |
| `allocationId` | id-vlong | 归属分配批次 |
| `channelCode` | id (varchar 20) | 冗余便于对账 |
| `productId` / `facilityId` | id-vlong | 冗余便于对账 |
| `entryType` | id (varchar 20) | `ALLOCATE/CONSUME/RELEASE/RETURN` |
| `quantity` | numeric | 正数量（方向由 entryType 决定） |
| `orderId` / `orderItemSeqId` | id-vlong nullable | CONSUME 关联订单行 |
| `requestId` | long-varchar(80) nullable | 原始请求幂等键；CONSUME 填 `orderId:itemSeq` |
| `idempotencyKey` | long-varchar(120) | **UNIQUE**（`CARPAI_CAE_IDEM_UQ`），格式见 §6 |
| `note` | long-varchar nullable | |
| `createdDate` | date-time | Append-Only，不更新/不删除 |

索引：`INDEX(allocationId)`；`INDEX(channelCode, productId, createdDate)`；`INDEX(orderId)`。

### 3.3 订单关联字段

- `POST /carpai/orders` 可选请求字段：`channelCode`（短码）、`inventoryMode`（`SHARED|DEDICATED`，缺省 `SHARED`）。
- 订单建单成功后写 `OrderAttribute(orderId, attrName='CARPAI_CHANNEL_CODE', attrValue=channelCode)` 与 `CARPAI_INVENTORY_MODE`（可选），用于对账与追溯。
- 不新增订单表或修改现有订单主表字段语义。

### 3.4 自由可分配库存口径

- 物理口径：`facilityAtp = OFBiz InventoryItem.availableToPromiseTotal`（现有 `carpaiGetInventory` 口径）。
- 渠道已占：`allocatedRemainingAllChannels = Σ(quantity - consumedQuantity - releasedQuantity)`，按 `productId + facilityId` 聚合所有 `statusId=ACTIVE` 分配批次。
- 自由可分配：`freeToAllocate = facilityAtp - allocatedRemainingAllChannels`（不得为负；如为负说明数据异常，分配请求拒绝并告警）。
- 渠道库存接口返回分仓：`onHand`、`atp`、`allocatedRemaining`（本渠道）、`otherAllocated`、`freeToAllocate`、`sellable`（按 `inventoryMode` 与缓冲计算：`DEDICATED` 为 `max(0, remaining - buffer)`；`SHARED` 为 `max(0, freeToAllocate - buffer)`）。
- 不变量：物理 ATP 扣减与渠道消耗同时发生时，`freeToAllocate` 保持不变；向渠道划拨只增加 `allocatedRemaining`、不修改物理 onHand；释放只减少 `allocatedRemaining`。

## 4. Medusa API 契约（Task 2–3 实现）

所有 Admin API 需管理员登录（401/403），写接口支持 `Idempotency-Key`（或 body `requestId`）；错误体统一 `{ code, message }`。

### 4.1 Admin 渠道/Listing

| # | Method & Path | 说明 | 关键校验/幂等/错误 |
|---|---|---|---|
| A1 | `GET /admin/channels` | 渠道档案列表（可筛选 status/platformType） | — |
| A2 | `POST /admin/channels` | 创建渠道档案 | `code` 唯一（冲突 40908），`platformType/adapterKey` 合法（42241），缺字段 42201 |
| A3 | `PATCH /admin/channels/{id}` | 更新名称/config/状态/库存模式/映射 | 不存在 40417；不允许修改 `code`（42241）；`Idempotency-Key` 推荐 |
| A4 | `GET /admin/channels/{id}/listings` | 查询渠道 Listing（筛选 status/variantId） | 渠道不存在 40417 |
| A5 | `POST /admin/channels/{id}/listings` | 创建/绑定渠道 Listing | `(channel,variantId)`/`externalSku` 冲突 40908；缺必填 42242；不允许覆盖基础价/成本/库存（42242） |
| A6 | `PATCH /admin/channels/{id}/listings/{listingId}` | 更新覆盖字段，`expectedVersion` 乐观锁 | 版本不符 40908；不存在 40418；变更可发布字段 `listingVersion+1` |
| A7 | `POST /admin/channels/{id}/listings/{listingId}/validate` | 调用适配器预检并落校验结果/状态 `READY` | 校验失败返回 42242 与 errors 列表，状态保持 `DRAFT/REJECTED` |

### 4.2 Admin 发布任务

| # | Method & Path | 说明 | 关键校验/幂等/错误 |
|---|---|---|---|
| A8 | `POST /admin/channels/publish/jobs` | 创建一键发布任务（`channelAccountIds` 或 `channelCodes` + `listingIds`/`productIds`/`variantIds` + `action`）；异步拆分任务 | 缺范围 42241；重复 `idempotency_key` 返回同 job `200`；无匹配 Listing 时任务 `FAILED` 并说明（不 500） |
| A9 | `GET /admin/channels/publish/jobs/{id}` | 查询任务与子任务状态/错误 | 不存在 40419 |
| A10 | `POST /admin/channels/publish/jobs/{id}/retry` | 仅重试 `FAILED/REJECTED` 子任务；生成新 `attempt` 不重复成功任务 | 非 `PARTIAL/FAILED` 或无可重试任务返回 40908 |
| A11 | `POST /admin/channels/outbox/process` | 显式驱动 Outbox/发布任务处理器（本地/CI 冒烟用），返回处理计数 | 管理员鉴权；处理幂等 |
| A12 | `POST /hooks/channels/{channelCode}` | 渠道回调入口（平台适配器验签后写入 WebhookInbox） | 验签失败 401/`40101`；重复 `eventId` `200` 幂等 `ignored=true` |

> Task 3 实现补充（不改变既有契约语义）：
> - 可观测查询端点：`GET /admin/channels/outbox?status=&eventType=&aggregateId=`（含 `FAILED/DEAD` 死信查询）、`GET /admin/channels/webhooks?channelCode=&status=&eventId=`；
> - Webhook 验签失败审计：以 `event_id=invalid:<payload_hash>` 写入 `signature_valid=false, status=IGNORED`，不执行业务副作用且不占用合法 `eventId` 幂等键；
> - `park` 适配器按 env `CHANNEL_PARK_API_BASE`/`CHANNEL_PARK_API_TOKEN`（或 `credentialsRef`+`API_BASE`/`API_TOKEN`）发起真实 HTTP，未配置或不可达返回 `50203` 不伪造成功；
> - A8 同 `idempotency_key` 同请求 200 `idempotentReplay=true`、不同请求 409 `40901`；A10 重置 `FAILED/REJECTED` 子任务为 `PENDING` 并写 `publish.job.retry` Outbox，由 A11 执行（`SUCCEEDED/SKIPPED` 不重跑）；A6 可发布字段变更写 `listing.updated` Outbox，`autoPublishUpdates=false` 时处理为 `DONE` 且不触发外部推送。

### 4.3 Admin 渠道分配代理（Task 5）

| # | Method & Path | 转发/说明 | 错误 |
|---|---|---|---|
| A13 | `POST /admin/channels/{id}/inventory/allocations` | 代理 OFBiz `POST /carpai/channels/{channelCode}/allocations`，补齐 `channelCode=ofbizChannelCode` 与审计 | `42244` 可分配不足；`40901` 幂等冲突；渠道不存在 40417 |
| A14 | `GET /admin/channels/{id}/inventory/allocations` | 代理查询 OFBiz 分配列表 | 透传 OFBiz 错误 |
| A15 | `POST /admin/channels/{id}/inventory/allocations/{allocationId}/release` | 代理释放 OFBiz 分配 | `42245` 释放超额；`40420` 分配不存在 |
| A16 | `GET /admin/channels/{id}/inventory/{productId}` | 代理查询渠道分仓库存/可售快照 | 渠道未映射 `ofbizChannelCode` 返回 42241 |

## 5. OFBiz REST 契约（Task 4–5 实现并同步 OpenAPI）

统一前缀 `/rest/carpai`，业务信封 `{code, message, data}`，错误码见 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) §2.4。

| # | Method & Path | 请求 | 成功响应 data |
|---|---|---|---|
| O1 | `POST /channels/{channelCode}/allocations` | `{requestId, productId, facilityId?, quantity, note?}`（`Idempotency-Key` 如提供须与 `requestId` 一致） | `ChannelAllocationDocument`（含 `idempotentReplay`）状态 201/200 |
| O2 | `GET /channels/{channelCode}/allocations` | query：`productId`, `facilityId`, `statusId`, `limit` | `{items: ChannelAllocationDocument[], total}` |
| O3 | `POST /channels/{channelCode}/allocations/{allocationId}/release` | `{requestId, quantity?, note?}` | `ChannelAllocationDocument`（含释放后剩余与 `idempotentReplay`）状态 200/201 |
| O4 | `GET /channels/{channelCode}/inventory/{productId}` | query：`facilityId?`, `buffer?` | `{channelCode, productId, inventoryModeHint?, facilities: [{facilityId, onHand, atp, allocatedRemaining, otherAllocated, freeToAllocate, sellable}]}` |
| O5 | `POST /orders`（扩展既有契约） | 新增可选 `channelCode`, `inventoryMode` | 现有 `OrderCreateResponse` + `inventoryDeduction.channelAllocation?` |

> Task 4–5 实现补充：`facilityId` 缺省由 OFBiz `resolveSalesDeductionFacility(productId)` 解析为商品仓镜像仓（`CARPAI_FAC_<P>_GW`），本地演示种子库存位于成品仓（`CARPAI_FAC_<P>_FG`）时由调用方显式传 `facilityId`；`carpaiCreateOrder` 的 `channelCode/inventoryMode` 仅在显式提供时参与请求指纹，缺省保持既有 SHARED 行为与旧哈希兼容；DEDICATED 订单不跨仓回退，`inventoryDeduction.channelAllocation.shortageQuantity` 与 `CarpaiSalesDeductionItem.shortQuantity`、`CONSUME` 流水一致。

`ChannelAllocationDocument`：
```json
{
  "allocationId": "10001",
  "requestId": "ALLOC-...",
  "channelCode": "PARK",
  "productId": "CTN-001",
  "facilityId": "CARPAI_FAC_CTN_GW",
  "quantity": 20,
  "consumedQuantity": 0,
  "releasedQuantity": 0,
  "remainingQuantity": 20,
  "statusId": "ACTIVE",
  "idempotentReplay": false,
  "createdDate": "2026-12-27T10:00:00Z"
}
```

`inventoryDeduction.channelAllocation`（可选）：
```json
{
  "channelCode": "PARK",
  "inventoryMode": "DEDICATED",
  "consumedTotal": 2,
  "shortageQuantity": 0,
  "allocations": [
    { "allocationId": "10001", "facilityId": "CARPAI_FAC_CTN_GW", "consumedQuantity": 2 }
  ]
}
```

## 6. 幂等、锁与事务规则

### 6.1 幂等键

| 对象 | 幂等键 | 重放语义 |
|---|---|---|
| 渠道档案 | `code` 唯一 | 重复 `POST` 返回 40908（或明确 existing ID），不产生第二渠道 |
| 渠道 Listing | `(channelAccountId, variantId)`、`(channelAccountId, externalSku)` 唯一 | 冲突 40908；更新带 `expectedVersion` |
| 发布批次 | `channel_publish_job.idempotency_key` 唯一 | 同键同请求返回已存在 job（200），同键不同请求 40901/40908 |
| 发布子任务 | `jobId:listingId:action:listingVersion` 唯一 | 重复拆分跳过/返回已有任务，不重复调用适配器 |
| Outbox | `idempotency_key` 唯一 | 重复事件写入返回已存在记录 |
| WebhookInbox | `(channel_code, event_id)` 唯一 | 重复回调 200 `ignored=true`，不再执行副作用 |
| OFBiz 分配创建 | `CarpaiChannelAllocation.requestId` 唯一 | 同键同体 200 `idempotentReplay=true`；同键不同体 40901 |
| OFBiz 分配消耗 | `CarpaiChannelAllocationEntry.idempotencyKey = orderId:orderItemSeqId:allocationId`；叠加 `CarpaiSalesDeduction(orderId)` 唯一锚点 | 订单重放不重复写扣减/消耗流水 |
| OFBiz 分配释放 | `CarpaiChannelAllocationEntry.idempotencyKey = release:allocationId:requestId` | 同键重放 200 `idempotentReplay=true`；同键不同体 40901 |

### 6.2 锁顺序（必须固定，防死锁）

1. 计算涉及的 `(productId, facilityId)` 集合，按字符串排序去重。
2. 依次获取事务级 advisory lock：`carpai-deduct-stock:<productId>:<facilityId>`（复用现有锁名）。
3. 再获取 `carpai-channel-alloc:<productId>:<facilityId>`（同产品/仓分配与释放）。
4. 销售扣减（含 DEDICATED 消耗）先按 (1)(2) 锁仓，再按 (3) 锁分配；分配创建/释放先按 (1)(2) 锁仓再按 (3) 锁分配，保证相同全局顺序。
5. 使用 `acquireAdvisoryLock(lockKey)`（现有 `CarpaiBridgeServices` 辅助方法，基于 `pg_advisory_xact_lock(hashtextextended(?, 0))`）；事务结束自动释放；不得在持有锁期间调用外部 HTTP。

### 6.3 分配/消耗事务不变量

- 分配创建：`quantity > 0`；`facilityAtp >= allocatedRemainingAllChannels + quantity`；写入头 + `ALLOCATE` 流水，同一事务。
- 分配消耗（DEDICATED 订单）：只选 `channelCode + productId` 的 `ACTIVE` 批次，按 `createdDate, allocationId` 升序（FEFO 批次），且仅从对应 `facilityId` 物理扣减；`consumedQuantity + take <= quantity - releasedQuantity`；写入 `CONSUME` 流水；余量归零置 `CLOSED`。
- 分配释放：`releaseQty > 0 && releaseQty <= remaining`；写入 `RELEASE` 流水；余量归零置 `CLOSED`；不存在跨渠道释放。
- 销售扣减失败（异常）整体回滚，已扣物理库存与分配消耗同时撤销；不足时先按可用量 `consume/deduct`，剩余登记 `shortQuantity`，不产生负库存。
- DEDICATED 订单无有效分配或分配不足：不得从无分配库存回退（包括 FG 补扣）；响应含 `inventoryDeduction.channelAllocation.shortageQuantity` 且订单置 `CARPAI_INVENTORY_SHORTAGE=Y`。
- SHARED 订单：完全不读写分配桶，保持现有 `sales-deduction-smoke.cjs` 12 项断言行为不变。

## 7. 状态机

```
Listing:  DRAFT ──validate ok──> READY ──task submit──> SUBMITTING ──adapter ok──> ONLINE
            ▲                      ▲                         │ fail/reject
            └── update ────────────┴──────── REJECTED <──────┘
ONLINE ──unpublish task ok──> OFFLINE      ONLINE ──update task──> SUBMITTING

PublishTask: PENDING ──claim──> SUBMITTING ──ok──> SUCCEEDED
                              │              ├─fail──> FAILED   ──retry(new attempt)──> SUBMITTING
                              │              └─reject─> REJECTED ──fix listing──> retry
                              └─ version stale ──> SKIPPED

PublishJob: PENDING ──start──> RUNNING ──all ok──> SUCCEEDED
                              │          ├─some fail──> PARTIAL (retryable)
                              │          └─all fail──> FAILED (retryable)
Outbox:     PENDING ──claim──> PROCESSING ──ok──> DONE
                              │            └─fail──> FAILED ──retry──> PENDING
                              └─ attempts >= max ──> DEAD
WebhookInbox: RECEIVED ──verify ok──> PROCESSING ──ok──> PROCESSED
                  │                         ├─duplicate/no-op──> IGNORED
                  └─ signature invalid ─────┴─exception──> FAILED (manual replay)
```

## 8. 错误码（登记至 error-codes.md §2.4）

| HTTP | code | 场景 | 触发端 | 客户端处理 |
|---|---|---|---|---|
| 404 | `40417` | 渠道档案不存在 | Medusa | 刷新渠道列表 |
| 404 | `40418` | 渠道 Listing 不存在 | Medusa | 刷新 Listing |
| 404 | `40419` | 发布任务/子任务不存在 | Medusa | 刷新任务列表 |
| 404 | `40420` | 渠道库存分配批次不存在（OFBiz） | OFBiz | 刷新分配列表或核对 allocationId |
| 409 | `40908` | 渠道/Listing 唯一冲突、版本乐观锁不符或任务状态不允许当前操作 | Medusa | 刷新最新数据后调整请求 |
| 409 | `40909` | 渠道库存分配状态不允许当前操作（如已关闭批次继续释放） | OFBiz | 刷新分配状态 |
| 422 | `42241` | 渠道档案/发布任务参数非法（平台类型、适配器、范围、渠道映射缺失） | 双方 | 按 `message` 修正 |
| 422 | `42242` | 渠道 Listing 预检/覆盖字段非法（缺 ofbizProductId/externalSku、必填类目/属性/图片不满足、试图覆盖基础价/成本/库存） | Medusa | 按 `errors` 补齐后重新校验 |
| 422 | `42243` | 渠道库存分配参数非法（数量非正/非数字、商品或仓不存在、渠道码非法） | OFBiz | 按 `message` 修正 |
| 422 | `42244` | 渠道可分配库存不足（自由可分配 < 请求分配量） | OFBiz | 减少分配量或先补货/释放其他渠道分配 |
| 422 | `42245` | 渠道分配释放数量非法（超过剩余可释放量） | OFBiz | 刷新剩余量后调整释放数量 |
| 429 | `42903` | 渠道发布/库存推送触发限流或队列背压 | Medusa | 退避后重试 |
| 502 | `50203` | 渠道适配器调用外部平台失败（超时/非 2xx/平台拒绝） | Medusa | 查看任务 `lastError`，修正配置或平台资质后重试 |

> 既有 `40101`（回调验签失败）、`40901`（幂等键内容冲突）、`42201`（字段缺失/非法）、`50001`、`50202` 继续复用；`42244/42245` 不与既有 `42231/42232/42233` 语义混用。

## 9. 渠道适配器契约（Task 2 接口、Task 3 试点实现）

```ts
export interface ChannelAdapter {
  readonly key: string
  validateListing(input: ChannelListingSnapshot): Promise<ValidationResult>
  publishListing(input: PublishTaskInput): Promise<AdapterResult>
  unpublishListing(input: PublishTaskInput): Promise<AdapterResult>
  pushStock(input: StockPushInput): Promise<StockPushResult>
  verifyWebhook(input: RawWebhookRequest): Promise<WebhookVerification>
  parseWebhook(input: RawWebhookRequest): Promise<ParsedChannelEvent>
}
```

- **注册方式**：按 `adapterKey` 的静态映射注册，未知 key 抛错，不默认返回成功。
- **试点**：
  - `self-site`（自营站）：`validateListing` 校验 Medusa 商品/变体存在与 `ofbiz_product_id`；`publishListing` 将 Listing 绑定到对应 Medusa Sales Channel / 更新商品展示字段投影；`pushStock` 记录本地同步状态（自营站库存由 OFBiz 快照实时投影），不调用外部 HTTP。
  - `park`（园区平台）：仅通过 env 配置的园区接口基址/服务账号调用；未配置或不可达时任务置 `FAILED` 并记录原因，不伪造 `ONLINE`；Webhook 使用共享密钥 HMAC 验签（复用 `OFBIZ_WEBHOOK_SECRET` 或独立 `CHANNEL_PARK_WEBHOOK_SECRET` 从 env 读取）。
  - `mock`：测试/冒烟用确定性适配器，支持模拟成功、平台拒绝 `REJECTED`、超时 `FAILED`，仅允许在非生产环境显式配置。
- **外部平台（抖音/淘宝/京东/Google）**：本期只保留适配器接口与配置占位，Task 8 输出官方开放接口/资质/费率/类目/订单售后差异与准入门槛，不注册真实适配器。

## 10. 三方对账口径（Task 6）

输入：
1. **平台侧**：WebhookInbox/平台订单拉取结果（若平台接口不可用，标记 `blocked`，不以本地数据冒充平台数据）；
2. **分配账本**：按 `channelCode + productId + facilityId` 聚合 `ALLOCATE - CONSUME - RELEASE` 应与头表 `remainingQuantity` 一致，流水可逐笔重放；
3. **销售扣减**：`CarpaiSalesDeductionItem` 按 `channelCode`（来自订单 `CARPAI_CHANNEL_CODE` 属性）聚合消耗量应与 `CONSUME` 流水合计一致；
4. **库存快照**：`facilityAtp` 与 `freeToAllocate` 不出现负值；`Medusa 可售` 与 `OFBiz sellable` 在缓冲/时点差异内可解释。

差异输出字段：`channelCode`, `productId`, `facilityId`, `date`, `diffType`（`PLATFORM_NOT_POSTED`/`ALLOCATION_LEDGER_MISMATCH`/`DEDUCTION_MISMATCH`/`DUPLICATE_WEBHOOK`/`STOCK_PUSH_LAG`/`NEGATIVE_FREE_STOCK`）, `expected`, `actual`, `suggestion`（可重放修复入口）。对账只读，不自动改账；修复必须通过幂等 API 显式执行并留痕。

> Task 6 实现补充：OFBiz O6 `GET /carpai/channels/{channelCode}/reconcile?productId=` 提供只读快照（`allocations/entries/deductions/inventory`），Medusa `GET /admin/channels/[id]/reconcile` 合并 WebhookInbox/库存同步状态后调用纯函数 `reconcileSummary`；`reconcile` 输出 `balanced/platformBlocked/diffs/blocked/summary.diffByType`，平台订单不可用时固定输出 `platform={status:"blocked"}` 与 `blocked[source=platform_orders]`。重复 Webhook 以“同 payload_hash 多条或同 eventId 重复投递 attempts>1”识别，重复投递只递增 attempts 不重复副作用。库存同步 `POST /admin/channels/[id]/stock-sync` 的可售量：DEDICATED 为分配仓 `allocatedRemaining` 合计、SHARED 为 `freeToAllocate` 合计，统一减 buffer 下限 0；失败保持 `FAILED` 且版本不递增，仅在成功时写 `last_pushed_version=+1`，数量回退写 `stock.qty.rollback` 审计。A16 `GET .../inventory/{productId}` 每次 fresh 读取保存 `platform_reported_qty/last_reported_at`，OFBiz 不可达时回退最近快照并置 `stale=true/source=snapshot`。

## 11. 纯函数与测试映射（Task 2–6 实现清单）

| 纯函数/规则 | 用例要点 | 目标任务 |
|---|---|---|
| `resolveSellableQty({inventoryMode, remaining, freeToAllocate, buffer})` | DEDICATED 取剩余、SHARED 取自由库存、缓冲/下限 0、负数异常处理 | Task 2/6 |
| `planPublishTasks({listings, jobAction, channelAccounts})` | 拆分维度、幂等 key 稳定、跳过 DISABLED 渠道、无 Listing 返回空/failed 说明 | Task 2 |
| `validateListingSnapshot(listing, channelConfig)` | 必填 SKU/ofbizProductId、覆盖字段白名单、URL/长度/枚举校验、禁止基础价/成本/库存字段 | Task 2 |
| `deriveTaskIdempotencyKey` / `deriveConsumeKey` / `deriveReleaseKey` | 稳定性、长度、特殊字符转义 | Task 2/4 |
| `planAllocationConsumption({batches, requestedQty})` | FEFO 排序、部分扣减、归零状态、跨批次分配 | Task 4/5 |
| `evaluateFreeToAllocate({atp, allocations})` | 正常/不足/异常负值/多渠道聚合 | Task 4 |
| `reconcileSummary({remaining, entries, deductions})` | 平衡、流水与头表不一致、扣减不一致、无平台数据 `blocked` | Task 6 |
| `verifyWebhookSignature`（适配器） | 合法签名、篡改 body、缺签名、错误 secret | Task 3 |

冒烟与回归：
- `channel-hub-smoke.cjs`（新）：渠道创建、Listing 校验、发布任务创建/处理/失败重试、Outbox/Webhook 幂等、渠道分配代理（试点适配器）。
- `channel-allocation-smoke.cjs`（新）：OFBiz 分配创建/重放/释放/可分配不足（42244）/释放超额（42245）、并发分配与 DEDICATED 订单消耗、短缺不超卖、SHARED 回归。
- `channel-dedicated-order-smoke.cjs`（新）：DEDICATED 订单 FEFO 消耗、部分短缺不回退、重放/冲突、并发消耗不超分配、SHARED 兼容。
- `channel-admin-proxy-smoke.cjs`（新）：Admin A13–A16 代理、未映射 42241、幂等冲突 42202、释放状态错误 42245/40909/40420、审计可查。
- `channel-reconcile-smoke.cjs`（新）：库存推送版本/回退审计/失败重试、A16 快照、平衡差异 0、重复 Webhook/推送滞后分类、并发 DEDICATED 订单 + 释放、平台订单 blocked。
- 回归：`sales-deduction-smoke.cjs`（12 项保持通过）、`warehouse-pricing-smoke.cjs`（22 项）、`unified-auth-sso-smoke.cjs`（不受影响）、`check_consistency.py`、`secret_scan.py`。
