# SOFBiz 契约层

`contracts/` 存放 OFBiz（Java，ERP 权威）与 Medusa（TypeScript，商城）之间的接口契约。
两侧代码都必须以本目录为准，不允许各自定义字段名或错误码。

## 目录

| 路径 | 内容 |
|---|---|
| `openapi/sof-erp-commerce.yaml` | 5 个核心端点：商品查询、库存查询、价格查询、订单创建、订单状态回传 |
| `mappings/core-objects.md` | 6 个核心对象的写路径、权威归属与字段映射 |

## 统一约定

- 传输：HTTP + JSON（UTF-8），OFBiz 侧基址 `http://<host>:8089/rest`，Medusa 侧 `http://<host>:9000`。
- 信封：`{ "code": 0, "data": ..., "message": "ok", "traceId": "..." }`；`code != 0` 表示业务失败。
- 金额：字符串十进制（如 `"3.50"`），避免浮点误差；币种用 ISO 4217（`CNY`）。
- 数量：`number`，单位由 `uomId` 显式给出（`WT_kg`、`LEN_m`、`UOM_PIECE`）。
- 时间：RFC 3339（`2026-11-28T08:00:00+08:00`）。
- 幂等：写接口必须带 `Idempotency-Key`；同一键重复提交返回首次结果。
- 追踪：请求头/响应体均带 `traceId`（`X-Trace-Id`），跨系统透传。

## 变更流程

1. 先改契约（本目录），再改两侧实现；
2. 契约变更必须同步更新 `mappings/core-objects.md` 的字段映射；
3. CI 校验：`npx @redocly/cli lint contracts/openapi/sof-erp-commerce.yaml`；
4. 破坏性变更需升 `info.version` 的次版本号，并在提交正文写明迁移方式。

## 非目标

- 不共享业务实现代码，不跨库 JOIN；
- 不在契约中暴露内部表名或 ORM 实体；
- 不以数据库同步替代接口（除离线报表场景）。
