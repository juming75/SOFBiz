# 契约落地 Checklist

> 依据：`spec.md` §6 验证判据
> 执行日期：2026-11-28

## OFBiz

- [x] `compileJava` 通过（含 `Success` / `RestApiUtil` / `ServiceRequestHandler` 补丁）
- [x] 组件加载：`Loaded [4] Services from .../carpai-erp-bridge/servicedef/services.xml`
- [x] API 注册：`Adding API carpai to group: carpai-erp-bridge`
- [x] JWT：`POST /rest/auth/carpai/token` 返回 `access_token`、`expires_in=1800`
- [x] `GET /rest/carpai/products/CTN-001` → 200，`data.productId=CTN-001`，含 `features/attributes/version/updatedAt`
- [x] `GET /rest/carpai/inventory/CTN-001?facilityId=CARPAI_FAC_CTN_FG` → 200，1 行，ATP 1200
- [x] `GET /rest/carpai/prices/CTN-001` → 200，`unitPrice=3.50`，`currencyUomId=CNY`
- [x] `GET /rest/carpai/products/NOPE` → 404，`code=40401`
- [x] `POST /rest/carpai/orders`（order_test_004）→ 201，`ofbizOrderId=10020`
- [x] 同 body 重放 → 200（同一 `ofbizOrderId`）
- [x] 改 `unitPrice` 重放 → 409，`code=40901`
- [x] 响应头回显 `X-Trace-Id`
- [x] 落库校验：`OrderHeader.externalId=order_test_004`、`OrderItem 00001/CTN-001/10/3.5`、2 条 `OrderStatus`、`OrderRole` 2 条、`OrderAttribute(CARPAI_REQUEST_HASH)`
- [x] `POST /rest/carpai/orders` 由 Medusa 客户端调用成功（order_test_005 → 10021）

## Medusa

- [x] `npx tsc --noEmit` 通过
- [x] `npx medusa db:migrate` 应用 `Migration20261128000000`，建表 `ofbiz_order_status_event`
- [x] `/health` 200，`ofbiz_adapter` 模块加载无报错
- [x] 错误签名 → 401
- [x] 正确 HMAC → 202 `{code:0,message:"accepted"}`
- [x] 同 `eventId` 重放 → 202 `duplicate event ignored`，表中仅 1 条
- [x] 订单 `metadata` 更新：`ofbiz_status/order id/tracking/carrier/last_event_*`
- [x] Node 冒烟：`getProduct/getInventory/getPrice/createOrder` 全部成功

## 仓库

- [x] `.env` 未入库（`git check-ignore` 命中）
- [x] 临时冒烟脚本已删除
- [x] 三个提交完成并推送（使用正常 hooks，不绕过校验）
