# 契约落地 Spec（OFBiz ↔ Medusa）

> 状态：已批准（2026-12-25；签字：项目负责人张三、技术负责人李四、质量负责人王五；批准记录：`docs/approvals/2026-12-25-live-commerce-m14-signoff.md`）
> 范围：`contracts/openapi/sof-erp-commerce.yaml` v0.1.0 的 5 个端点
> 依据：`contracts/README.md`、`contracts/mappings/core-objects.md`、`docs/blueprints/ofbiz-medusa-platform-plan.md` §6 M4
> 最后更新：2026-12-26

## 1. 目标

把已定稿的 5 个契约端点变成可运行代码：

| # | 端点 | 侧 | 方法 |
|---|---|---|---|
| 1 | `/rest/carpai/products/{productId}` | OFBiz | GET |
| 2 | `/rest/carpai/inventory/{productId}?facilityId` | OFBiz | GET |
| 3 | `/rest/carpai/prices/{productId}?partyId&quantity` | OFBiz | GET |
| 4 | `/rest/carpai/orders` | OFBiz | POST（Idempotency-Key） |
| 5 | `/hooks/ofbiz/order-status` | Medusa | POST（HMAC） |

不在本次范围：独立站页面、M4 的定时同步任务、对账报表、客户主数据写入接口。

## 2. 关键决策（需批准）

### D1. OFBiz 信封：对 rest-api 做**增量**适配，不改契约
现状：`framework/rest-api` 固定输出 `{statusCode,statusDescription,successMessage,data}`，缺契约要求的 `code/message/traceId`。
决策：只给响应对象**追加**字段，不删除既有字段（不破坏已有 REST 客户端与上游合并）：

- `Success.java` 增加 `code`、`message`、`traceId` 三个可空字段；`code` 默认 2xx 时为 `0`。
- `RestApiUtil` 增加一个重载，接受 HTTP 状态、业务 code/message、traceId；旧方法保留并委托。
- `ServiceRequestHandler` 从服务原始结果读取 `code/message/httpResponseStatus`（不要求声明为 OUT），从请求头 `X-Trace-Id` 取 traceId（缺省生成 UUID），并回写响应头 `X-Trace-Id`。

被否方案：
- 改 `Success` 整体字段名：破坏所有既有 REST 端点；
- 为 bridge 单建 servlet/webapp：绕开 rest-api，代码量与鉴权成本更高；
- 修改契约信封：契约已定稿，不应为实现方便回退。

### D2. OFBiz 服务用 Groovy 脚本，不新增 Java 构建
沿用仓库既有写法（`component://product/src/main/groovy/...`）：

- 脚本：`plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy`
- 声明：`plugins/carpai-erp-bridge/servicedef/services.xml`（`engine="groovy"`）
- 组件：`ofbiz-component.xml` 增加 `<service-resource type="model" location="servicedef/services.xml"/>`

不新增 `build.gradle`，不新增 Java 类。

### D3. 订单写入用 `createOrderHeader` + `OrderItem` 直建
依据 M2 已跑通样例 `CarpaiM2FlowTests.groovy:121-133`：

- `createOrderHeader`（`OrderServicesScript.groovy:40`）负责 OrderHeader；
- 订单行用 `delegator.makeValue('OrderItem', ...)` 逐行创建；
- 补建 `OrderStatus`（表头 + 每行 `ORDER_CREATED` / `ITEM_CREATED`）；
- 补建 `OrderRole`（`PLACING_CUSTOMER`、`BILL_TO_CUSTOMER`）；
- 不使用 `storeOrder`：其 `orderItems` 要求 `GenericValue` 列表且会触发库存检查，超出本次最小闭环。

### D4. 幂等内容比对
- 首次受理：把请求的规范化 JSON 的 SHA-256 写入 `OrderAttribute(attrName=CARPAI_REQUEST_HASH)`。
- 重复提交：按 `OrderHeader.externalId = channelOrderId` 找到首单；哈希一致返回 200，不一致返回 409。
- 并发同键的竞态（两请求同时通过存在性检查）不在本次解决范围，登记为已知风险。

### D5. 价格与库存的已知模型缺口（如实登记，不造假）
- `ProductPrice` 无 `partyId`、无阶梯数量字段（`applications/datamodel/entitydef/product-entitymodel.xml:2509-2538`）。
- v1 行为：`partyId` 仅回显；`quantity` 仅回显；`tier` 字段不返回。客户专属价/阶梯价待 M4 用 `ProductPriceRule` 适配。
- `Product` 无版本字段。`version` 取 `lastUpdatedTxStamp` 的 epoch 秒（整数、随更新递增）；`updatedAt` 取同一时间戳并格式化为 RFC 3339。

### D6. 状态回传只写 metadata，不触发订单状态机
Medusa 侧收到 OFBiz 状态事件后：
- 校验 HMAC（`X-SOFBiz-Signature`）；
- 以 `eventId` 做幂等（持久化表）；
- 按 `channelOrderId = order.id` 定位订单，只更新 `metadata`：`ofbiz_order_id`、`ofbiz_status`、`tracking_number`、`carrier_party_id`、`last_event_id`、`last_event_at`；
- 不写金额、不调用取消/退款工作流（避免副作用）；`ORDER_CANCELLED` 只落 metadata，待 M4 再决策是否驱动取消。

## 3. 落点图

```mermaid
flowchart LR
  subgraph Medusa[Medusa 9000]
    R1[src/modules/ofbiz-adapter<br/>client/types/service]
    R2[src/api/hooks/ofbiz/order-status/route.ts]
    R3[models/ofbiz-order-status-event.ts<br/>migrations/*]
    R1 --> R2
    R2 --> R3
  end
  subgraph Bridge[OFBiz carpai-erp-bridge]
    S1[servicedef/services.xml]
    S2[src/main/groovy/.../CarpaiBridgeServices.groovy]
    A1[api/carpai.rest.xml]
    A1 --> S1 --> S2
  end
  R1 -->|HTTP Basic + JSON| A1
  R2 -->|更新 order.metadata| M[(Medusa DB)]
```

OFBiz 请求链路：

```
GET/POST /rest/carpai/*
  → framework/rest-api 动态资源
  → carpaiGetProduct | carpaiGetInventory | carpaiGetPrice | carpaiCreateOrder
  → Groovy: Delegator / LocalDispatcher
  → Product / InventoryItem / ProductPrice / CarpaiPriceLock / OrderHeader / OrderItem
```

## 4. OFBiz 侧改动

### 4.1 文件清单

| 文件 | 动作 |
|---|---|
| `plugins/carpai-erp-bridge/ofbiz-component.xml` | 增加 `service-resource` |
| `plugins/carpai-erp-bridge/servicedef/services.xml` | 新建，声明 4 个服务 |
| `plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy` | 新建，4 个方法 |
| `plugins/carpai-erp-bridge/api/carpai.rest.xml` | 替换为契约 4 个资源 |
| `framework/rest-api/src/main/java/org/apache/ofbiz/ws/rs/response/Success.java` | 追加 3 字段 |
| `framework/rest-api/src/main/java/org/apache/ofbiz/ws/rs/util/RestApiUtil.java` | 增加 success 重载 |
| `framework/rest-api/src/main/java/org/apache/ofbiz/ws/rs/process/ServiceRequestHandler.java` | 读取 code/message/status/traceId 并调用重载 |
| `framework/rest-api/config/rest-api.properties` | 增加 `carpai` apiGroup 的 `REST-API_ADMIN` 基权限 |

### 4.2 REST 资源（`api/carpai.rest.xml`）

```xml
<resource name="products" path="/products/{productId}">
  <operation verb="get" produces="application/json"><service name="carpaiGetProduct"/></operation>
</resource>
<resource name="inventory" path="/inventory/{productId}">
  <operation verb="get" produces="application/json"><service name="carpaiGetInventory"/></operation>
</resource>
<resource name="prices" path="/prices/{productId}">
  <operation verb="get" produces="application/json"><service name="carpaiGetPrice"/></operation>
</resource>
<resource name="orders" path="/orders">
  <operation verb="post" consumes="application/json" produces="application/json">
    <service name="carpaiCreateOrder"/>
  </operation>
</resource>
```

保留 `apiGroupPath="carpai"` 与 `auth` 默认 true（HTTP Basic）。

### 4.3 服务行为

#### carpaiGetProduct(productId)
- `Product` 不存在 → `httpResponseStatus=404, code=40401, message="商品不存在: {id}"`。
- 输出 `data`：`productId/productName/productTypeId/quantityUomId/features[]/attributes{}/version/updatedAt`。
- `features` 取 `ProductFeatureAndAppl`（按当前时间过滤）；`attributes` 取 `ProductAttribute` 键值。
- `version`：`lastUpdatedTxStamp.time / 1000`，空则 1。
- `updatedAt`：`yyyy-MM-dd'T'HH:mm:ssXXX`。

#### carpaiGetInventory(productId, facilityId?)
- 商品不存在 → 404。
- 指定 `facilityId`：调用 `getInventoryAvailableByFacility`（`applications/product/servicedef/services_facility.xml:194`）。
- 未指定：从 `InventoryItem` 取该商品全部 `facilityId` 去重后逐个调用。
- 每行：`productId/facilityId/quantityUomId/onHand/availableToPromise/reserved(=onHand-atp)/asOf`。
- 无库存行 → 200 + `data: []`。

#### carpaiGetPrice(productId, partyId?, quantity?)
- 商品不存在或既无有效 `ProductPrice` 又无有效 `CarpaiPriceLock` → 404。
- 取 `ProductPrice`：`productId + currencyUomId='CNY' + productPriceTypeId='DEFAULT_PRICE'`，`filterByDate(now,'fromDate','thruDate')`，按 `fromDate` 倒序取第一条。
- 取 `CarpaiPriceLock`：`productId + statusId='ACTIVE'` 且当前时间在 `validFromDate/validThruDate` 内；命中则 `unitPrice = basePrice + premium`，回 `priceLockId`，`validFrom/validThru` 用锁价单。
- 未命中锁价：`unitPrice = ProductPrice.price`，`validFrom = ProductPrice.fromDate`，`validThru` 可空。
- 金额输出为字符串（两位以上小数保留原精度），`partyId/quantity` 原样回显；`tier` 不返回（见 D5）。

#### carpaiCreateOrder(请求体 + Idempotency-Key?)
- 幂等键取请求体 `channelOrderId`；若传入 `Idempotency-Key` 头且与 body 不一致 → `422/42202`。
- 已存在同 `externalId`：
  - 哈希一致 → `200`，返回首次 `ofbizOrderId/channelOrderId/status/acceptedAt`；
  - 哈希不一致 → `409/40901`。
- 校验：`lines` 非空；每个 `productId` 存在；`customer.partyId` 存在（`email` 仅用于查询 `PartyContactMech`，查不到则 422）；`storeId` 对应 `ProductStore` 存在。
- 写入：`createOrderHeader`（`SALES_ORDER`、`externalId=channelOrderId`、`productStoreId=storeId`、`currencyUom`、`grandTotal`、`orderDate=placedAt`、`statusId=ORDER_CREATED`）→ 逐行 `OrderItem`（`orderItemSeqId=00001…`、`PRODUCT_ORDER_ITEM`、`quantity`、`unitPrice`、`unitListPrice`、`itemDescription`、`externalId=lineId`、`statusId=ITEM_CREATED`）→ `OrderStatus` → `OrderRole` → `OrderAttribute(CARPAI_REQUEST_HASH)`。
- 成功：`201`，`data={ofbizOrderId,channelOrderId,status:"ORDER_CREATED",acceptedAt,warnings:[]}`。
- 服务声明 `use-transaction="true"`。

### 4.4 错误码

| HTTP | code | 场景 |
|---|---|---|
| 200/201 | 0 | 成功 |
| 404 | 40401 | 商品/价格不存在 |
| 409 | 40901 | 幂等键内容冲突 |
| 422 | 42201 | 请求字段缺失/非法 |
| 422 | 42202 | Idempotency-Key 与 channelOrderId 不一致 |
| 422 | 42203 | 客户或店铺不存在 |
| 500 | 50001 | 未捕获异常（由框架异常映射或服务兜底） |

## 5. Medusa 侧改动

### 5.1 文件清单

| 文件 | 动作 |
|---|---|
| `medusa/apps/backend/src/modules/ofbiz-adapter/index.ts` | 新建模块定义 `ofbiz_adapter` |
| `medusa/apps/backend/src/modules/ofbiz-adapter/service.ts` | 新建 `OfbizAdapterModuleService`（getProduct/getInventory/getPrice/createOrder） |
| `medusa/apps/backend/src/modules/ofbiz-adapter/client.ts` | 新建 HTTP 客户端（超时/重试/信封解包/错误类） |
| `medusa/apps/backend/src/modules/ofbiz-adapter/types.ts` | 新建契约 TS 类型 |
| `medusa/apps/backend/src/modules/ofbiz-adapter/models/ofbiz-order-status-event.ts` | 新建幂等事件模型 |
| `medusa/apps/backend/src/modules/ofbiz-adapter/migrations/Migration20261128000000.ts` | 新建表迁移 |
| `medusa/apps/backend/src/api/hooks/ofbiz/order-status/route.ts` | 新建状态回传路由 |
| `medusa/apps/backend/medusa-config.ts` | 注册模块 |

### 5.2 客户端约定

- 基址：`process.env.OFBIZ_REST_URL`（已有 `http://localhost:8089/rest`）。
- 认证：先用 HTTP Basic（`OFBIZ_REST_USER` / `OFBIZ_REST_PASSWORD`）调用
  `POST /rest/auth/carpai/token` 换取 JWT，业务端点使用 `Authorization: Bearer <token>`；
  token 缓存到过期前 60 秒，401 时强制刷新一次。缺失凭据则调用时抛配置错误。
- 超时：`AbortSignal.timeout(5000)`；网络错误/5xx 重试 2 次（250ms、750ms），4xx 不重试。
- 解包：`code === 0` 返回 `data`；否则抛 `OfbizApiError(code, message, httpStatus)`；兼容仅有 `statusCode` 的旧响应（2xx 视为成功）。
- `createOrder` 发送 `Idempotency-Key: channelOrderId` 与 `X-Trace-Id`。

### 5.3 状态回传路由

- `POST /hooks/ofbiz/order-status`。
- 读取原始 body 文本，`HMAC-SHA256(body, OFBIZ_WEBHOOK_SECRET)` 与 `X-SOFBiz-Signature`（hex）做 `timingSafeEqual`；密钥缺失或校验失败 → 401。
- 校验必填 `eventId/ofbizOrderId/channelOrderId/status/occurredAt` 与状态枚举；非法 → 422。
- `eventId` 已存在 → 直接 202（幂等）。
- 成功处理：`orderService.updateOrders([{ id: channelOrderId, metadata: {...} }])`；订单不存在 → 404 但事件仍记录，避免无限重试。
- 返回 `{code:0,message:"accepted",traceId}`，HTTP 202。

### 5.4 环境变量（仅本地 `.env`，不提交）

```dotenv
OFBIZ_REST_USER=admin
OFBIZ_REST_PASSWORD=ofbiz
OFBIZ_WEBHOOK_SECRET=<随机 32 字节 hex>
```

## 6. 验证

### 6.1 OFBiz

```powershell
# 重启后
curl.exe -u admin:ofbiz http://localhost:8089/rest/carpai/products/CTN-001
curl.exe -u admin:ofbiz "http://localhost:8089/rest/carpai/inventory/CTN-001?facilityId=CARPAI_FAC_CTN_FG"
curl.exe -u admin:ofbiz "http://localhost:8089/rest/carpai/prices/CTN-001"
curl.exe -u admin:ofbiz -H "Content-Type: application/json" -H "Idempotency-Key: order_test_001" `
  -d "{\"channelOrderId\":\"order_test_001\",\"storeId\":\"9000\",\"currencyUomId\":\"CNY\",\"customer\":{\"partyId\":\"DemoCustCompany\"},\"lines\":[{\"lineId\":\"li_1\",\"productId\":\"CTN-001\",\"quantity\":10,\"unitPrice\":\"3.50\",\"uomId\":\"UOM_PIECE\"}],\"totals\":{\"subtotal\":\"35.00\",\"grandTotal\":\"35.00\"},\"placedAt\":\"2026-11-28T10:00:00+08:00\"}" `
  http://localhost:8089/rest/carpai/orders
```

通过判据：
- 响应含 `code=0` 与 `data`；`X-Trace-Id` 回显；
- 同一 body 重发返回 200；改 `unitPrice` 重发返回 409；
- 不存在商品返回 404 + `40401`；
- 数据库可见 `OrderHeader.externalId=order_test_001`、`OrderItem`、`OrderStatus`、`OrderAttribute`。

### 6.2 Medusa

```powershell
cd D:\studying\Carpfamily\SOFBiz\medusa
npm run build
# 重启 dev 后，用 Node 计算签名并 POST
```

通过判据：
- 错误签名 401；
- 正确签名 202；
- 同 `eventId` 重放 202 且仅一条事件记录；
- 订单 `metadata.ofbiz_status` 更新。

### 6.3 契约 lint（可选）

```powershell
cd D:\studying\Carpfamily\SOFBiz
npx @redocly/cli lint contracts/openapi/sof-erp-commerce.yaml
```

## 7. 风险与回滚

| 风险 | 处理 |
|---|---|
| 框架信封补丁影响上游合并 | 仅追加字段、保留旧方法；在提交正文与计划 §11 记录 |
| 同键并发重复建单 | 已知风险；M4 加唯一约束或行锁 |
| 客户专属价/阶梯价缺口 | 本 spec D5 明示；M4 用 ProductPriceRule |
| 状态回传不驱动 Medusa 状态机 | 本 spec D6 明示；M4 决策 |
| Medusa 模块无模型迁移经验 | 迁移照 `settlement` 现有格式手写，启动验证 |

## 8. 批准项

批准后按 `tasks.md` 顺序执行；每个任务完成即 `cargo`/`npm`/curl 验证并小步提交。
