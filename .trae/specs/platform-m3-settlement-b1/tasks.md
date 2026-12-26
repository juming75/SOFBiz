# M3-S1 实施任务：按店周期结算单闭环

> 父规格：[spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/spec.md)
> 总蓝图：[platform-m3-m7/tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/tasks.md)
> 执行规则：一次只推进一个 `in_progress` 任务；所有 rule TR 必须有命令、API、数据库或文件证据；rubric TR 必须记录分数、理由和证据。未经用户批准不得开始实施。

## Task 1: 冻结结算口径、错误码与纯函数内核

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: 无
- **Completion Evidence**:
  - 错误码 `40410`、`40904`、`40905`、`42216` 已登记到 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md#L38-L44)，HTTP 语义与编码规则一致。
  - 已新增纯函数内核 [store-settlement.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/store-settlement.ts)，覆盖 UTC 半开窗口、确定性 key、bigint 金额、退款筛选、同步/币种/缺失引用/订单缺失门禁、快照、重叠区间和确认前校验。
  - 新增 [store-settlement.unit.spec.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/__tests__/store-settlement.unit.spec.ts)：Jest 1 suite / 10 tests 全部通过（`Test Suites: 1 passed, 1 total; Tests: 10 passed`）。
  - 契约检查 `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` 输出 `CONSISTENCY OK`：168 个 fail 站点、38 个数字码 + 5 个字符串码、66 个 Medusa API 数字码站点均合规登记；1 个动态 HTTP 对齐项为既有 `res.status(variable)` 人工复核项。
- **Description**:
  - 在 [error-codes.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/errors/error-codes.md) 注册：`40410 settlement_statement_not_found`、`40904 settlement_status_conflict`、`40905 settlement_period_overlap`、`42216 settlement_query_invalid`。
  - 新建 `medusa/apps/backend/src/lib/store-settlement.ts`，实现店铺/币种/期间校验、UTC 半开窗口、`statement_key`、整数 minor 聚合、退款筛选、排除/阻塞项、快照与重叠判断纯函数。
  - 新建 `medusa/apps/backend/src/lib/__tests__/store-settlement.unit.spec.ts`，先覆盖核心口径，不依赖 Medusa 容器或数据库。
- **Acceptance Criteria Addressed**: AC-M3S1-1、AC-M3S1-2、AC-M3S1-3、AC-M3S1-4、AC-M3S1-6、AC-M3S1-10
- **Test Requirements**:
  - `rule` TR-1.1: 相同日期/时间输入生成同一 key；非法区间、超长窗口、未知店铺、不支持币种返回可识别错误。证据：Jest 用例。
  - `rule` TR-1.2: 多笔 CNY/零小数币种金额使用 bigint 聚合，结果与手工 minor 计算一致。证据：Jest 断言。
  - `rule` TR-1.3: 仅 refunded + 同店 + 同币种退款计入；其他状态/店铺/币种进入可解释排除集合。证据：Jest 夹具。
  - `rule` TR-1.4: 未同步、缺 OFBiz 单号、币种不符、订单缺失均生成带 reason code 的 blocking/excluded 项。证据：Jest 断言。
  - `rule` TR-1.5: 重叠区间判断为半开区间；相邻不重叠期间不误报；负应付在未确认标记时产生 warning。证据：Jest 断言。
  - `rule` TR-1.6: 新错误码在注册表中唯一且 HTTP 语义正确，契约检查脚本可解析。证据：错误码文档 diff 与契约检查输出。

## Task 2: 扩展结算单模型、迁移与模块快照

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Completion Evidence**:
  - [settlement-statement.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/settlement-statement.ts) 已增加 `statement_key` 唯一键、`source_split_ids`、`line_count/order_count/version`、`snapshot`、`created_by/confirmed_by/confirmed_at` 和 `(store_code,currency_code,status,period_start,period_end)` 复合索引。
  - 新增兼容迁移 [Migration20261226160500.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/migrations/Migration20261226160500.ts)：先加可空键列、用 `stl_legacy_<id>` 回填历史行、再 SET NOT NULL，最后创建唯一与查询索引；同步更新 [.snapshot-settlement.json](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/migrations/.snapshot-settlement.json)。
  - `medusa db:migrate` 成功应用 `Migration20261226160500`，再次执行时 settlement 模块 `Skipped. Database is up-to-date for module`，无重复迁移。
  - 只读 `information_schema.columns/pg_indexes` 查询确认新列均存在、`statement_key NOT NULL`，索引包含 `IDX_settlement_statement_statement_key_unique` 与 `idx_stl_scope_period`；当前表 0 行。
  - 历史行回填用临时事务模拟旧行（`statement_key=null`）→ 回填 → NOT NULL 校验，结果 `historical_backfill_transaction: PASS, rolled_back: true`，未保留测试数据。
- **Description**:
  - 修改 [settlement-statement.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/settlement-statement.ts)，增加幂等键、来源 split IDs、订单/明细计数、版本、快照、操作人、确认时间等字段。
  - 新增 `Migration20261226153000.ts`（若实施时时间戳需晚于当前最新迁移，则使用实际更晚时间戳），兼容已有 `settlement_statement` 行：加列、回填 `statement_key`、设置 NOT NULL、创建唯一索引和查询索引。
  - 更新 `.snapshot-settlement.json`，确保 settlement 模块迁移快照与模型一致。
  - 保持 [order-store-split.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/settlement/models/order-store-split.ts) 与 M3-A 字段不变；如确需补索引，只能新增非破坏性迁移。
- **Acceptance Criteria Addressed**: AC-M3S1-5、AC-M3S1-9
- **Test Requirements**:
  - `rule` TR-2.1: 在当前 `medusa_cn` 开发库执行迁移成功，`\d settlement_statement` 或等价只读查询显示新列、唯一索引和查询索引。证据：迁移命令输出与 DB 只读查询。
  - `rule` TR-2.2: 重复启动/迁移检查不产生重复迁移或快照漂移。证据：第二次迁移/status 或 Medusa 启动日志。
  - `rule` TR-2.3: 历史行回填失败路径有明确错误条件，不静默生成重复 key。证据：迁移 SQL/代码审查与本地空表/带行两种场景验证记录。

## Task 3: 实现结算聚合持久化服务与幂等生成/确认内核

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1、Task 2
- **Completion Evidence**:
  - 已新增 [store-settlements.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/store-settlements.ts)，批量读取 splits、Order Graph 订单和 refunded 售后单，无逐 split 查询；提供列表、详情、生成/重算、确认和统一错误映射。
  - 真实 PostgreSQL `medusa_cn` + 9001 后端 API 序列通过：首次生成 `201 created=true/version=1`，同键重试 `reused=true`，`regenerate=true` 保持同一 ID 且 version 递增到 2；确认后 version=3，重复确认 `reused=true`。
  - 确认使用 `PG_CONNECTION` Knex 条件 UPDATE（`id + version + status=draft + deleted_at is null`），错误版本返回 `40904 version_conflict`，PostgreSQL `23P01` 排他约束冲突转换为 `40905`；运行时重叠窗口确认已实测返回 `40905`。
  - 负应付草稿快照返回 `payable_minor=-500` 和 `negative_payable` 警告；未显式确认返回 `42216`，携带 `acknowledge_negative=true` 后确认成功。
  - 修复了请求容器不存在 `manager` 注册导致确认 500 的问题，改为 Medusa 2.23 可用的 `ContainerRegistrationKeys.PG_CONNECTION`；`tsc --noEmit` 通过。
- **Description**:
  - 新建 `medusa/apps/backend/src/lib/store-settlements.ts`，封装 settlement module、Order Graph、after-sales case 查询、split 批量查询、唯一键冲突重查和审计调用所需数据结构。
  - 实现 `generateStoreSettlement()`：校验输入 → 查/建 `statement_key` → 拉取窗口内订单与 splits → 拉取 refunded after-sales cases → 调用纯函数生成快照 → 持久化 draft；支持 `regenerate` 仅重算 draft。
  - 实现 `confirmStoreSettlement()`：加载结算单、校验 draft/blocking/负应付确认标记/重叠已确认单/`expected_version`，用版本条件更新为 confirmed，写确认人、确认时间和快照。
  - 保持 M3-A `ensureOrderStoreSplitsForOrder()` 与 ERP 同步路径不回归；结算服务只读消费 split，不在本切片改 OFBiz 订单。
- **Acceptance Criteria Addressed**: AC-M3S1-2、AC-M3S1-3、AC-M3S1-4、AC-M3S1-5、AC-M3S1-6
- **Test Requirements**:
  - `rule` TR-3.1: 同一 key 并发/重复生成返回同一记录，唯一冲突后重查不向调用方泄漏 500。证据：单测或真实 DB 并发脚本。
  - `rule` TR-3.2: draft 重算保持 ID 不变且 version 递增；confirmed 重算被拒绝且数据库快照不变。证据：服务级测试/API 冒烟 + DB 查询。
  - `rule` TR-3.3: confirm 使用版本条件更新；错误版本、状态冲突、blocking issue、重叠 confirmed 单、负应付缺确认标记分别返回登记错误码。证据：Jest/API 负例。
  - `rule` TR-3.4: 聚合查询无按 split 逐行 N+1；订单、split、售后均批量读取。证据：代码审查 + 查询计数/日志或冒烟耗时记录。
  - `rule` TR-3.5: 退款记录通过 `payload.store_code` 与售后状态过滤，不改变 M3-A 售后创建和 OFBiz 推送链路。证据：回归测试与 diff 审查。

## Task 4: 新增 Admin 结算 API 与审计

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3
- **Completion Evidence**:
  - 已新增 Admin 路由：[settlements/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/settlements/route.ts)、[generate/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/settlements/generate/route.ts)、[[id]/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/settlements/%5Bid%5D/route.ts)、[[id]/confirm/route.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/api/admin/erp/settlements/%5Bid%5D/confirm/route.ts)。
  - 9001 运行时验证 23/23 通过：四个端点未认证均 401；登录后列表、详情、生成、幂等、重算、确认、重复确认、非法期间、未知店铺、40410、40904、40905、42216 均符合预期。
  - 审计表只读查询确认 `settlement.generate`、`settlement.regenerate`、`settlement.confirm` 的 success/failure 记录均包含 actor、target id、状态码和结果；未知异常由统一错误映射返回 500/50001，不回传堆栈/SQL。
- **Description**:
  - 新增：
    - `src/api/admin/erp/settlements/route.ts`：`GET` 列表；
    - `src/api/admin/erp/settlements/generate/route.ts`：`POST` 生成/重算；
    - `src/api/admin/erp/settlements/[id]/route.ts`：`GET` 详情；
    - `src/api/admin/erp/settlements/[id]/confirm/route.ts`：`POST` 确认。
  - 所有写操作调用现有 `recordErpAdminAudit()` 或等价审计服务，记录 `settlement.generate`、`settlement.regenerate`、`settlement.confirm`。
  - 统一错误响应，使用注册错误码；未知异常走 500/50001 且不返回堆栈、SQL、连接串。
  - 不新增 Store 结算写接口；Store API 仍只提供 M3-A 已批准的订单拆单查询和售后创建。
- **Acceptance Criteria Addressed**: AC-M3S1-6、AC-M3S1-7、AC-M3S1-10
- **Test Requirements**:
  - `rule` TR-4.1: 未携带 Admin 认证访问四个端点均为 401/403，不泄露结算数据。证据：curl/冒烟输出。
  - `rule` TR-4.2: 管理员可完成 list → generate → detail → confirm 全流程，响应包含 id/key/status/version/totals/snapshot。证据：写型冒烟日志。
  - `rule` TR-4.3: 每次 generate/regenerate/confirm 在审计日志中可检索 actor、action、target id 和结果。证据：`/admin/erp/audit-logs` 响应或 DB 只读查询。
  - `rule` TR-4.4: 非法 body、不存在 id、状态冲突、重叠期间均返回正确 HTTP 与 `code/error_code`。证据：API 负例。

## Task 5: Admin ERP 台“周期结算”页签

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 4
- **Completion Evidence**:
  - 已扩展 [shared.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/shared.ts) 结算单、快照、问题项与响应类型；新增 [settlement-section.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/settlement-section.tsx)，并在 [page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/erp/page.tsx) 接入「周期结算」Tab；审计筛选补充 `settlement.generate`、`settlement.confirm`。
  - `medusa build` 成功（0 errors，15 个既有 warnings），Admin 产物 grep 命中 `/admin/erp/settlements`、`周期结算`、`生成结算单`、`确认结算单`、`负应付`、`阻塞项` 等 22 处。
  - 真实浏览器走查 PASS：筛选 CNY 草稿、打开 `01MARQFSJFEABJYJJG63PTFXSZ` 详情可见 `negative_payable`、`-3.25 CNY`、OFBiz 销售单 `STL-SMOKE-UI-NEG-ERP`；未勾选时确认按钮禁用，勾选后 `POST .../confirm` 返回 200，页面显示「已确认 v2 / 已冻结」，无白屏、无控制台错误、网络请求无失败。
  - 截图证据：[admin-settlement-pass.jpg](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/admin-settlement-pass.jpg)。
- **Description**:
  - 扩展 [shared.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/components/erp/shared.ts) 中结算单与快照类型。
  - 新建 `src/admin/components/erp/settlement-section.tsx`（可拆出详情组件），在 [erp/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/admin/routes/erp/page.tsx) 增加“周期结算”页签。
  - 实现筛选、生成表单、列表、详情快照、阻塞/警告/排除项展示、重算和确认操作；确认前展示负应付与 blocking 状态。
  - 复用现有 Admin fetch/session 机制，不把管理员 token 写入 localStorage 之外的新位置，不引入新的前端密钥。
- **Acceptance Criteria Addressed**: AC-M3S1-8
- **Test Requirements**:
  - `rule` TR-5.1: Backend Admin production bundle 构建成功且 bundle 中包含结算 API 路径与关键中文文案。证据：`medusa build` 输出与 bundle grep。
  - `rubric` TR-5.2: 运营可用性 0–2 分，目标 2 分；评分依据为独立浏览器走查能否无协助完成筛选、生成、查看详情、识别阻塞和确认。证据：浏览器截图、操作步骤、网络/控制台记录。
  - `rule` TR-5.3: 无数据/加载失败/400/409 均有可见错误或空态，不出现白屏或未捕获 Promise。证据：浏览器走查与手动负例。

## Task 6: 冒烟脚本、CI 静态门禁与契约映射

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 4
- **Completion Evidence**:
  - 新增 [platform-m3-settlement-smoke.cjs](file:///d:/studying/Carpfamily/SOFBiz/plugins/carpai-erp-bridge/smoke/platform-m3-settlement-smoke.cjs)：无内置凭据；未设 `SMOKE_ALLOW_WRITES=1` 时 dry-run 并跳过全部写场景；完整写模式从 `MEDUSA_BASE_URL`、`MEDUSA_ADMIN_EMAIL/PASSWORD`、`MEDUSA_DATABASE_URL` 读取配置，缺少 DB URL 时以退出码 2 中止，避免产生不可重复的数据依赖。
  - `node --check` 通过；无写授权 dry-run 输出 8 项 SKIPPED 并退出 0。独立 Review 修复后，本地 9001 + `medusa_cn` 写模式最终实跑 **26/26 PASS**，覆盖未认证 401、登录、列表、42216/40410、合成 CNY 拆单与退款、生成、幂等、重算版本递增、详情、非法 `expected_version` 42216、40904、确认、重复确认、40905、负应付 42216→显式确认成功、审计 API 与筛选。
  - 冒烟数据使用 `stl_smoke_` 前缀并在准备阶段清理同前缀历史拆单/售后/结算单夹具；不修改既有 `01...` M3-A 拆单，默认保留现场，`SMOKE_CLEANUP=1` 时结束清理。
  - 新增 [platform-m3-settlement-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m3-settlement-smoke.yml)：PR/push 静态 job 执行 Jest、backend tsc、backend production build、storefront typecheck/build、smoke 语法/dry-run、契约检查；写型 job 仅 `workflow_dispatch` 且 `run_write_smoke=true`，凭据来自 GitHub secrets。YAML 解析通过。
  - 已更新 [core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md) 的 Settlement 写路径与字段映射；`check_consistency.py` 输出 `CONSISTENCY OK`。
- **Description**:
  - 新建 `plugins/carpai-erp-bridge/smoke/platform-m3-settlement-smoke.cjs`：从环境变量读取 Medusa URL/管理员凭据/publishable key，未设置 `SMOKE_ALLOW_WRITES=1` 时只做语法/配置提示，不执行写操作。
  - 冒烟覆盖：管理员登录、生成草稿、幂等重复、详情、负例（非法期间/未知店铺/错误版本/重复确认/重叠期间）、确认、审计查询。
  - 新建 `.github/workflows/platform-m3-settlement-smoke.yml`：PR/push 路径触发静态 job（Jest、backend tsc、smoke `node --check`、契约检查），写型 job 仅 `workflow_dispatch` 且使用 GitHub secrets。
  - 更新 [core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md)：说明 `settlement_statement.statement_key`、`source_split_ids`、`snapshot` 与 `order_store_split`、`erp_after_sales_case`、OFBiz 销售订单的关系；明确本切片不创建 OFBiz AP 单据。
- **Acceptance Criteria Addressed**: AC-M3S1-7、AC-M3S1-9、AC-M3S1-10
- **Test Requirements**:
  - `rule` TR-6.1: `node --check` 冒烟脚本通过；无凭据/未允许写时不产生写请求。证据：本地命令输出。
  - `rule` TR-6.2: 写型冒烟在本地 `9001` 开发后端和 `medusa_cn` 库可重复执行，重复运行通过幂等键或唯一期间夹具避免冲突。证据：冒烟日志与 RunId。
  - `rule` TR-6.3: workflow YAML 解析通过，静态 job 命令与本地验证一致。证据：YAML 解析通过；2026-12-26 远端首跑 [Platform M3 Settlement Smoke run 51934455571](https://github.com/juming75/SOFBiz/actions/runs/51934455571) 的 `static-contract` job success，`write-smoke` 按设计 skipped（仅手动触发且需写型 secrets）。
  - `rule` TR-6.4: OFBiz 契约一致性脚本通过；本切片未改 OFBiz REST/Groovy 时不得伪造 OFBiz 契约变更。证据：`check_consistency.py` 输出。

## Task 7: 全量验证、独立 Review 与证据回填

- **Status**: `completed`（M3-S1 已精确提交 `2d411e796c7e4e5dbfc0cdef56289a52aea6dc3b` 并推送 `origin/main`；远端静态 CI 已通过，写型 CI 仍需手动 secrets）
- **Priority**: `high`
- **Depends On**: Task 1、Task 2、Task 3、Task 4、Task 5、Task 6
- **Completion Evidence（2026-12-26）**:
  - 独立只读 Review 已产出 [review.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/review.md)；初评 F1 退款跨期重复扣减、F2 重算缺条件更新，以及 F3 非法版本、F4 币种联动、F5 CI 构建覆盖、F7 迁移重叠预检均已修复/加固并复跑；F6 金额与未来佣金口径已登记为后续注意项。
  - Jest：`store-settlement.unit.spec.ts` 与 `m3-multi-store.unit.spec.ts` 合计 **2 suites / 19 tests PASS**。
  - Backend `tsc --noEmit` PASS；`@medusajs/cli build` PASS（Backend/Frontend 0 errors，15 个既有 warnings）；Storefront 早期本地 `tsc --noEmit` 与 `next build` PASS，本次 Review 修复未改 `medusa/apps/storefront`，CI 已补 Storefront 构建步骤。
  - 契约：`check_consistency.py` 输出 `CONSISTENCY OK`（193 fail sites、43 numeric codes、79 Medusa numeric sites；2 个动态 HTTP 对齐项为既有人工复核项）。
  - 冒烟：dry-run 8 SKIPPED / exit 0；写模式 **26/26 PASS**，代表单 `01MARTGQRZDT28Y2AXBPZJBV0S`、`01MARTGR3G50GYZVAEQDHDTSZA`、`01MARTGR6BNJSQ7J9T792YWPFN`。
  - 并发实测：同一草稿 v2 并发两个 regenerate，结果 1 个 `200 v3`、1 个 `409/40904 optimistic_lock_conflict`，最终版本只递增一次。
  - 浏览器最终复验 PASS：周期结算 Tab、CNY 币种联动、退款表「订单账期」列、详情/网络/控制台均正常；截图 [admin-settlement-review-pass.jpg](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/admin-settlement-review-pass.jpg)（初版截图 [admin-settlement-pass.jpg](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/admin-settlement-pass.jpg) 保留）。
  - `git diff --cached --check` PASS；M3-S1 提交为 `2d411e796c7e4e5dbfc0cdef56289a52aea6dc3b`（`feat(m3): add store settlement statements`，26 files / +4077 / -29），已按精确边界推送：`3bb94c7..2d411e7 HEAD -> main`。
  - pre-push 证据：主工作区首次推送被并行未跟踪 WIP `CarpaiAuthServices.groovy` 的 47 项 CodeNarc 风格违规阻断；未使用 `--no-verify`，改在基于 `2d411e7` 的干净 linked worktree 中执行同一 `checkstyleMain checkstyleTest codenarcMain codenarcTest` 钩子，结果 `BUILD SUCCESSFUL in 4m 34s` 后完成推送。临时 worktree 已删除，主工作区并行 WIP 未被提交或清理。
  - GitHub Actions 首跑（head `2d411e7`）：[Platform M3 Settlement Smoke run 51934455571](https://github.com/juming75/SOFBiz/actions/runs/51934455571) `success`（`static-contract` success，`write-smoke` skipped）；[Platform M3 Multi-store Smoke run 51934455576](https://github.com/juming75/SOFBiz/actions/runs/51934455576) `success`；[SOFBiz Quality Gate run 51934455526](https://github.com/juming75/SOFBiz/actions/runs/51934455526) `success`。
  - 既有 [Live API Smoke run 51934455604](https://github.com/juming75/SOFBiz/actions/runs/51934455604) 为 `failure`，失败步骤是第 10 步 `Run live services Groovy test suite (carpailivesvc)`，早于直播 API 冒烟；M3-S1 提交不含 OFBiz Groovy/REST 文件，且该失败在 M3 切片前的直播 CI 中已出现，归类为独立直播/Groovy 旧问题，未混入本次修复。匿名 API 无权下载完整 Actions 日志，后续需仓库管理员或已登录 CLI 取证具体断言。
- **Description**:
  - 运行并记录：新增 Jest、M3-A 回归 Jest、backend `tsc --noEmit`、`medusa build`、Storefront `tsc --noEmit`/`next build`、契约检查、smoke 语法与写型冒烟、Admin 浏览器走查。
  - 新建 `review.md`，由全新只读上下文执行独立 Review；实现者自测不得作为最终验收。
  - Review 通过后回填本文件与 [platform-m3-m7/tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-m7/tasks.md) 的 B1/M3-S1 状态、提交 hash、CI run 和遗留项。
  - 提交时只暂存 M3-S1 文件、契约、测试、CI、规格和证据；排除根目录运行日志、并发直播配额 WIP、`.env*`、密钥和本地凭据。
- **Acceptance Criteria Addressed**: AC-M3S1-1 至 AC-M3S1-10
- **Test Requirements**:
  - `rule` TR-7.1: 所有 rule AC 均有通过证据；失败项必须保持任务 `in_progress` 或在 Review 中生成 remediation issue，不得标记 completed。
  - `rubric` TR-7.2: 独立 Review 对契约一致性、金额安全、幂等/并发、权限、可审计性、范围诚实进行 0–2 评分，通过阈值按 Review 模板执行。证据：`review.md`。
  - `rule` TR-7.3: 提交前 `git diff --check`、密钥扫描、`git status` 文件边界核查通过；推送后记录 pre-push 与 CI 结果。证据：Git 输出和 CI 链接/run id。
