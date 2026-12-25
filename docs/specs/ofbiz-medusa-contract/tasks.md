# 契约落地 Tasks

> 依赖：`spec.md` 已批准
> 约定：每完成一项立即验证；OFBiz 相关改动合并为 1 个 commit，Medusa 相关改动合并为 1 个 commit。

## [x] T1. rest-api 信封增量适配

**文件**
- `framework/rest-api/src/main/java/org/apache/ofbiz/ws/rs/response/Success.java`
- `framework/rest-api/src/main/java/org/apache/ofbiz/ws/rs/util/RestApiUtil.java`
- `framework/rest-api/src/main/java/org/apache/ofbiz/ws/rs/process/ServiceRequestHandler.java`

**改动**
1. `Success` 增加 `Integer code`、`String message`、`String traceId` 及 getter/setter；构造时 `code = 2xx ? 0 : statusCode`，`message = successMessage`。
2. `RestApiUtil` 增加重载：
   `success(String successMessage, Object data, Integer httpStatus, Integer code, String message, String traceId)`；旧 `success(String,Object)` 委托到新方法并传 `null`。
3. `ServiceRequestHandler.execute`：
   - 从 `result` 读 `httpResponseStatus`、`code`、`message`（`instanceof Number` 转 Integer）；
   - 从请求头 `X-Trace-Id` 取值，空则 `UUID.randomUUID()`；
   - 调用新重载；响应头写 `X-Trace-Id`。

**验证**
- `gradlew :framework:rest-api:compileJava` 通过；
- 重启后任一既有 REST 端点仍返回原字段且新增 `code/message/traceId`。

## [x] T2. OFBiz bridge 服务声明与实现

**文件**
- `plugins/carpai-erp-bridge/ofbiz-component.xml`
- `plugins/carpai-erp-bridge/servicedef/services.xml`（新建）
- `plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy`（新建）

**改动**
1. `ofbiz-component.xml` 增加
   `<service-resource type="model" location="servicedef/services.xml"/>`。
2. `services.xml` 声明：
   - `carpaiGetProduct(productId)`，OUT `data`；
   - `carpaiGetInventory(productId, facilityId?)`，OUT `data`；
   - `carpaiGetPrice(productId, partyId?, quantity?)`，OUT `data`；
   - `carpaiCreateOrder(channelOrderId, storeId, currencyUomId, customer, lines, totals, shippingAddress, placedAt, note, Idempotency-Key?)`，OUT `data`；`use-transaction="true"`。
   四个服务 `engine="groovy"`，`location="component://carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiBridgeServices.groovy"`，`auth="true"`。
3. Groovy 实现四个方法，返回 `[data:..., code:..., message:..., httpResponseStatus:...]`；异常统一返回 500/50001。
4. 时间格式化工具方法：`yyyy-MM-dd'T'HH:mm:ssXXX`。
5. 订单幂等：`OrderHeader.externalId` 查询 + `OrderAttribute(CARPAI_REQUEST_HASH)` + 规范化 JSON SHA-256。

**验证**
- `gradlew :plugins:carpai-erp-bridge:classes` 或全量启动无组件加载错误；
- 直接 `dispatcher.runSync` 冒烟（可在临时 Groovy 测试中跑，不入库）。

## [x] T3. OFBiz REST 资源替换

**文件**
- `plugins/carpai-erp-bridge/api/carpai.rest.xml`

**改动**
- 删除 4 个旧只读资源，替换为 `/products/{productId}`、`/inventory/{productId}`、`/prices/{productId}`、`/orders`。
- 保持 `apiGroupPath="carpai"`；POST 声明 `consumes="application/json"`。

**验证**
- 重启后 `GET /rest/carpai/products/CTN-001` 返回契约字段；
- 旧路径 `/rest/carpai/product/products/CTN-001` 返回 404（确认替换生效）。

## [x] T4. OFBiz 端到端 curl 验收

**步骤**
1. 重启 OFBiz（后台 `gradlew ofbiz`）。
2. 执行 `spec.md` §6.1 的 4 条 curl。
3. 重复 POST 两次（同 body）→ 201/200；改价再发 → 409。
4. 查库确认 `OrderHeader/OrderItem/OrderStatus/OrderRole/OrderAttribute`。

**验证**
- 所有响应 `code` 与 HTTP 状态符合 §4.4；
- 响应头有 `X-Trace-Id`。

## [x] T5. Medusa ofbiz-adapter 模块

**文件**
- `medusa/apps/backend/src/modules/ofbiz-adapter/{index.ts,service.ts,client.ts,types.ts}`
- `medusa/apps/backend/medusa-config.ts`

**改动**
1. `index.ts`：`export const OFBIZ_ADAPTER_MODULE = "ofbiz_adapter"`，`Module(...)` 注册 service。
2. `service.ts`：`getProduct/getInventory/getPrice/createOrder` 四个方法，委托 client。
3. `client.ts`：
   - Basic auth；`AbortSignal.timeout(5000)`；
   - 5xx/网络错误重试 2 次；4xx 不重试；
   - 解包 `code===0 → data`；否则抛 `OfbizApiError`；
   - `createOrder` 带 `Idempotency-Key` 与 `X-Trace-Id`。
4. `types.ts`：契约 5 组 schema 的 TS 类型。
5. `medusa-config.ts` 的 `modules` 增加 `{ resolve: "./src/modules/ofbiz-adapter" }`。

**验证**
- `npm run build` 通过；
- 启动日志出现模块加载，无重复注册报错。

## [x] T6. Medusa 状态回传路由与幂等表

**文件**
- `medusa/apps/backend/src/modules/ofbiz-adapter/models/ofbiz-order-status-event.ts`
- `medusa/apps/backend/src/modules/ofbiz-adapter/migrations/Migration20261128000000.ts`
- `medusa/apps/backend/src/api/hooks/ofbiz/order-status/route.ts`

**改动**
1. 模型字段：`id`(eventId, PK)、`channel_order_id`、`ofbiz_order_id`、`status`、`occurred_at`、`payload`(json)、`received_at`。
2. 迁移建表，命名风格照 `settlement` 迁移。
3. 路由：
   - HMAC 校验（hex、`timingSafeEqual`），失败 401；
   - 必填与枚举校验，失败 422；
   - `eventId` 重复 → 202；
   - 先落事件，再 `orderService.updateOrders` 更新 metadata；订单不存在仍 202/404 按 spec D6。

**验证**
- `npm run build` 通过；`medusa db:migrate` 成功建表；
- 错误签名 401；正确签名 202；重放 202 且表内仅一条。

## [x] T7. 文档与提交

**改动**
- `docs/blueprints/ofbiz-medusa-platform-plan.md` §11 增补一行：框架信封补丁 + 契约实现状态。
- 提交正文写「验证：」实跑命令与结果。

**提交**
1. `feat(bridge): implement carpai commerce contract endpoints`
2. `feat(medusa): add ofbiz adapter and order status webhook`
3. `docs: record contract implementation status`

**验证**
- `git status --short` 无 `.env`/密钥/构建产物；
- 推送使用正常 hooks；遇 pre-push 缺 jar 先修复本地环境，禁止绕过 hooks。
