# SOFBiz 契约层

`contracts/` 是 OFBiz（Java，ERP 权威）与 Medusa（TypeScript，渠道权威）之间**唯一的事实源**。
本目录语言无关：只有接口、字段、错误码与样例，没有可执行实现。两侧代码必须按本目录实现，
不允许各自定义字段名、路径或错误码。

## 1. 契约层在系统中的位置

```mermaid
flowchart TB
  subgraph ERP["OFBiz · Java（ERP 权威：库存/生产/成本/财务）"]
    E1["carpai-erp-bridge<br/>api/carpai.rest.xml"]
    E2["Groovy services<br/>CarpaiBridgeServices"]
  end

  subgraph COM["Medusa · TypeScript（渠道权威：店铺/订单/结算）"]
    M1["modules/ofbiz-adapter<br/>client.ts / types.ts"]
    M2["api/hooks/ofbiz/order-status"]
  end

  subgraph CT["contracts/ · 语言无关"]
    C1["openapi/sof-erp-commerce.yaml<br/>端点 + Schema"]
    C2["mappings/core-objects.md<br/>权威归属 + 字段映射"]
    C3["errors/error-codes.md<br/>错误码注册表"]
    C4["examples/*.json<br/>两侧共用测试夹具"]
  end

  E1 -->|按 Schema 实现| C1
  E2 -->|按映射读写字段| C2
  M1 -->|按 Schema 生成类型| C1
  M2 -->|按注册表返回错误码| C3
  E1 -.->|契约测试读夹具| C4
  M1 -.->|契约测试读夹具| C4
```

规则：箭头只能从实现指向契约；契约不引用任何一侧的类名、表名或 ORM 实体。

## 2. 目录清单

| 路径 | 性质 | 内容 |
|---|---|---|
| `openapi/sof-erp-commerce.yaml` | 权威 | 5 个端点（商品/库存/价格查询、订单受理、状态回传）的路径、参数、Schema、示例 |
| `mappings/core-objects.md` | 权威 | 6 个核心对象的权威写入方、同步方向、幂等键、字段映射、禁止事项 |
| `errors/error-codes.md` | 权威 | HTTP 状态与业务错误码的对应、触发端、客户端处理方式 |
| `examples/*.json` | 夹具 | 与 OpenAPI Schema 一一对应的请求/响应样例，供两侧测试直接加载 |

## 3. 统一维度（治理规则）

只统一下面 5 个维度，其余保持各侧自治：

| 维度 | 统一方式 | 落点 |
|---|---|---|
| 数据契约 | 同一概念只允许一个名字（如 `productId`、`facilityId`），用 OpenAPI / JSON Schema 固化，Java 与 TS 双方校验 | `openapi/`、`mappings/` |
| 主数据归属 | 商品、价格、库存、成本以 OFBiz 为准；店铺、渠道订单、结算以 Medusa 为准；禁止双写同一字段 | `mappings/core-objects.md` |
| 写路径 | 每个实体只有一个写入方：订单先在 Medusa 生成，再推送 OFBiz 建销售订单；库存只从 OFBiz 流向 Medusa | `mappings/core-objects.md` |
| 接口协议 | 统一信封 `{code, data, message, traceId}`、统一错误码、幂等键、鉴权头、traceId 贯穿 | `openapi/`、`errors/` |
| 运行与观测 | 一套 Compose（OFBiz 8089 / Medusa 9000 / PG / Redis）+ 统一日志字段（`traceId`、`channelOrderId`、`ofbizOrderId`） | `docs/deployment/` |

不需要统一的：语言、框架、数据库表结构（两边分库，不做跨库 JOIN）、业务实现代码。

## 4. 具体约定

- 传输：HTTP + JSON（UTF-8）。OFBiz 侧基址 `http://<host>:8089/rest`，Medusa 侧 `http://<host>:9000`。
- 信封：`{ "code": 0, "data": ..., "message": "ok", "traceId": "..." }`；`code != 0` 表示业务失败。
  错误信封见 [error-codes.md](errors/error-codes.md)，业务码规则为 `HTTP 状态码 × 100 + 序号`。
- 金额：字符串十进制（如 `"3.50"`），禁止浮点；币种用 ISO 4217（`CNY`）。
- 数量：`number`，单位由 `uomId` 显式给出（`WT_kg`、`LEN_m`、`UOM_PIECE`）。
- 时间：RFC 3339（`2026-11-28T08:00:00+08:00`）。
- 幂等：写接口必须带 `Idempotency-Key`；同键同内容返回首次结果，同键不同内容返回 `409/40901`。
- 追踪：请求头/响应体均带 `traceId`（`X-Trace-Id`），跨系统透传。

## 5. 两侧如何消费

| 契约 | OFBiz 消费点 | Medusa 消费点 |
|---|---|---|
| OpenAPI 路径与 Schema | `plugins/carpai-erp-bridge/api/carpai.rest.xml` + `servicedef/services.xml` | 生成的 `openapi.d.ts`，经 `types.ts` 重导出 |
| 字段映射 | Groovy 服务读取的实体字段 | `metadata.ofbiz_*` 投影字段 |
| 错误码 | 服务结果 `code/message/httpResponseStatus` | `OfbizApiError` 与 webhook 响应 |
| `examples/*.json` | 冒烟/契约测试的期望响应 | 单元测试的 mock 响应与断言 |

### 5.1 类型生成（OpenAPI 单源）

两侧类型都由本目录生成，禁止手写镜像字段：

```bash
cd contracts
npm install        # 首次
npm run gen:ts     # OpenAPI -> medusa/apps/backend/src/modules/ofbiz-adapter/openapi.d.ts
npm run gen:java   # OpenAPI -> plugins/carpai-erp-bridge/build/generated-contract
npm run check:ts   # CI：重新生成并校验 TS 产物无漂移
```

- TS：`openapi.d.ts` 由 `openapi-typescript` 生成，`types.ts` 只做重导出与运行时常量，不复制字段。
- Java：`openapi-generator-cli` 生成模型类到 `build/`（不提交）；脚本优先使用 `JAVA_HOME` 下的 `java`，避免 PATH 上的旧 JDK。
- 生成物不入库；改动契约后重新执行 `npm run gen`。

## 6. 变更流程

1. 先改契约（本目录），再改两侧实现；任何一侧先改代码都视为违约。
2. 契约变更必须同步更新 `mappings/core-objects.md` 与受影响的 `examples/*.json`。
3. 新增/修改错误码必须更新 `errors/error-codes.md`，两侧同时实现。
4. CI 校验：`cd contracts && npm run lint && npm run check:ts`。
5. 破坏性变更需提升 `info.version` 次版本号，并在提交正文写明迁移方式。

## 7. 非目标

- 不统一语言、框架与数据库表结构（两边分库，不做跨库 JOIN）；
- 不在契约中暴露内部表名或 ORM 实体；
- 不以数据库同步替代接口（离线报表场景除外）。
