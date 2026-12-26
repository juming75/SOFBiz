---
name: ofbiz-contract-check
description: Check SOFBiz OFBiz service slice consistency across REST resources, servicedef, Groovy methods, OpenAPI live contract, and the error-code registry. Use when adding or changing carpai-erp-bridge Groovy/REST services, after editing CarpaiLiveServices or carpai.rest.xml, before committing OFBiz slices, or when the user asks for 一致性校验/契约核对/四方比对/错误码核对. Medusa error-code/route-response contract changes are in scope; do not use for storefront-only visual or UI changes.
---

# OFBiz 服务切片一致性收口

对 `plugins/carpai-erp-bridge` 的服务切片做一条命令的一致性校验，避免「REST 引用了不存在的服务」「错误码违反 HTTP×100+序号 规则」「OpenAPI 与实现漂移」。

## 何时执行

- 新增/修改 `src/main/groovy/**/*.groovy` 服务方法、`servicedef/*.xml`、`api/carpai.rest.xml` 之后；
- 修改 `contracts/openapi/live-commerce.yaml` 或 `contracts/errors/error-codes.md` 之后；
- 完成一个「实体→枚举→Groovy→servicedef/REST→契约」切片、提交前、回填 tasks.md 证据前；
- 用户要求一致性校验、四方比对、契约核对、错误码核对时。

## 运行

```bash
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py
```

脚本仅依赖 Python 标准库，自动以脚本位置定位工作区根（`scripts → ofbiz-contract-check → skills → .trae → <root>`，即 `Path(__file__).resolve().parents[4]`）。在其他机器/路径或多根工作区用 `--root`：

```bash
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --root D:/studying/Carpfamily/SOFBiz
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --json   # stdout 仅输出一个 JSON 对象
```

退出码：`0` 全部通过；`1` 发现不一致；`2` 必要路径缺失、XML 解析失败或文件 IO 错误。`--json` 模式的执行错误同样向 stdout 输出单个含 `fatal`/`missing_paths` 的 JSON 对象，干净诊断走 stderr。

检查器自身的负向回归（TEMP 夹具，不写仓库）：

```bash
node --test scripts/tests/contracts.test.mjs scripts/tests/contract-checker.test.mjs
```

## 校验内容（失败时怎么修）

1. **XML 可解析**：`api/carpai.rest.xml` 与 `servicedef/*.xml` 必须是合法 XML。解析失败先修标签/转义。
2. **REST → servicedef**：`carpai.rest.xml` 中每个 `<service name="...">` 必须在某个 `servicedef/*.xml` 有 `<service name>` 定义。缺失时在对应 servicedef（如 `live-services.xml`/`park-services.xml`）补声明，`engine="groovy"` 且 `location` 指向 Groovy 脚本。
3. **REST → Groovy**：每个 REST 服务名必须能在 `src/main/groovy/**/*.groovy` 找到同名 `Map xxx(` 方法。注意 Groovy 方法名与 servicedef `invoke`/服务名严格一致。
4. **/live REST → OpenAPI**：所有 `carpaiLive*` REST 服务必须在 `contracts/openapi/live-commerce.yaml` 有同名 `operationId`；路径集合也要一致（OpenAPI 路径带 `/carpai` 前缀，即 `/carpai/live/...`，REST 资源路径是 `/live/...`，脚本会自动归一化）。新增端点后同步补 schema、错误响应与 `contracts/examples/live-*.json`。
5. **错误码注册表**：Groovy 中每个 `fail(http, code, ...)` 的 `code` 必须已登记在 `contracts/errors/error-codes.md`，且满足 `code // 100 == http`、序号 `1..99`（`0` 仅表示成功）。
   - 新增错误场景先在注册表登记 HTTP/code/含义/客户端处理，再在 Groovy 使用；
   - 不得复用已占用码的语义（例：`40901` 是「幂等键内容冲突」，直播「一店一间冲突」使用 `40902`；`40401` 商品不存在可跨模块复用，房间/场次/cue/挂车/店铺分别用 `40402–40406`；未捕获异常统一 `50001`，用 message 前缀定位操作；Medusa 代理层回写失败用 `50202`，`50201` 保留给 OFBiz 调用上游园区被拒）。
6. **Medusa API 错误码**：`medusa/apps/backend/src/api/**/*.ts` 中的数字码必须在注册表登记并满足 `code // 100 == res.status`；脚本支持同一物理行或向上 8 行内的字面量 `res.status(...)` 关联。`res.status(variable)` 等动态状态无法静态判定，会计入报告 `medusa_codes.http_alignment_unverified`，必须人工复核，不能视为已自动验证。字符串码（如 `LIVE_CART_ID_REQUIRED`/`CART_NOT_FOUND`）必须在注册表 §2.2 字符串码域登记。
7. **sof-erp-commerce OpenAPI**：`contracts/openapi/sof-erp-commerce.yaml` 必须包含核心 `operationId`（`getErpProduct`/`getErpInventory`/`getErpPrice`/`createErpOrder`/`onErpOrderStatusChanged`）；两份 OpenAPI 中引用的 5 位错误码必须已在注册表登记。

## 配套手工检查（脚本不覆盖，切片完成时一并做）

- 实体字段：Groovy 读写的字段必须存在于 `plugins/carpai-erp/entitydef/entitymodel.xml` 对应实体；demo XML 属性必须与实体字段一致（可用 ElementTree 比对 attribute 集合）。
- 枚举/状态码：新状态值必须在 `data/CarpaiErpSeedData.xml` 的 StatusType/Enumeration 种子中登记。
- 前端契约：`medusa/apps/storefront/src/lib/live/types.ts` 与 OpenAPI schema、Groovy `xxxMap()` 返回键保持一致；信封是 `{code,message,httpResponseStatus,data}`（直播模块无 body 内 traceId）。
- 契约 lint（PowerShell 5 在仓库根逐行执行；localhost 警告可忽略，error 必须清零）：

```powershell
npm --prefix contracts ci
npm --prefix contracts run lint
npm --prefix contracts exec -- redocly lint openapi/live-commerce.yaml
```

bash/CI 等价写法是 `working-directory: contracts` 后执行 `npm ci && npm run lint && npx redocly lint openapi/live-commerce.yaml`。

- 运行时验证仍需 JDK 环境做 OFBiz 启动冒烟（静态校验不能替代 T6/T7）。

## 扩展

- 新的 REST 命名空间（非 live）若也要 OpenAPI 比对，在脚本 `collect_openapi_live` 旁复制一组规则并按前缀归一化，不要把无关服务塞进直播契约。
- 校验规则变化（如错误码段扩展到 5 位新段）时同步更新本文件与脚本断言，并在 `contracts/errors/error-codes.md` 说明编码规则。
