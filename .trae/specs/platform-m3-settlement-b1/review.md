# M3-S1 按店周期结算单闭环 — 独立 Review

- 日期：2026-12-26
- 规格：[spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/spec.md)
- 任务：[tasks.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/tasks.md)
- 独立只读评审会话：`6b2f8017bb0c98d55c15ccb3`
- 最终结论：**PASS（M3-S1 已提交并推送）**。提交 `2d411e796c7e4e5dbfc0cdef56289a52aea6dc3b` 已推送 `origin/main`；M3 结算、M3 多店与 SOFBiz Quality Gate 远端首跑均 success，写型 job 按设计保留为手动触发。

## 1. 评审范围与方法

全新上下文的独立代理只读审查了规格、任务、领域内核、持久化服务、迁移、Admin API、Admin UI、冒烟脚本、CI、错误码和契约映射，未修改代码。主会话根据评审发现完成修复、补测和复跑。

本 Review 只覆盖 M3-S1：Medusa Admin 按店铺、币种、UTC 半开账期生成与确认 `settlement_statement`。不包含 RFQ、报价审批、客户信用账期、Excel 导入、行业报价器，也不包含 OFBiz AP Invoice、Payment、应付或会计分录。

## 2. AC 结论

| AC | 结论 | 证据 |
|---|---|---|
| AC-M3S1-1 店铺/币种/UTC 半开窗口与确定性 key | PASS | [store-settlement.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/lib/store-settlement.ts)；Jest 窗口/key 用例通过。 |
| AC-M3S1-2 bigint 最小货币单位与快照 | PASS | 金额以 bigint 聚合，快照和持久化保存 minor 字符串；Jest 覆盖小数、千分位和负数。 |
| AC-M3S1-3 退款口径与可解释排除 | PASS（修复后） | 退款按原订单 `created_at` 归属账期；缺订单账期为 blocking，跨账期为 `refund_outside_period`；新增跨期 Jest 与写型冒烟退款夹具。 |
| AC-M3S1-4 同步/币种/引用/订单门禁 | PASS | 缺失同步、失败状态、币种不一致、订单缺失等进入 blocking/excluded；blocking 存在时禁止确认。 |
| AC-M3S1-5 幂等、草稿重算、版本与冻结 | PASS（修复后） | 同键幂等；重算使用 `id + version + status=draft + deleted_at is null` 条件更新；并发重算实测仅一个成功，另一个返回 `40904 optimistic_lock_conflict`。 |
| AC-M3S1-6 状态机、重叠约束、负应付确认 | PASS | 确认条件 UPDATE + PG `23P01` 转换 `40905`；负应付必须显式 `acknowledge_negative=true`；冒烟覆盖。 |
| AC-M3S1-7 Admin API 与审计 | PASS | 四个 `/admin/erp/settlements` 端点；success/failure 均写 `settlement.generate/regenerate/confirm` 审计；未认证返回 401。 |
| AC-M3S1-8 Admin UI 与异常/空态/冻结交互 | PASS（修复后复验） | 周期结算 Tab、筛选、详情、金额卡、来源表、问题项、快照 JSON、负应付勾选和冻结态完整；最终浏览器走查 PASS，截图 [admin-settlement-review-pass.jpg](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/admin-settlement-review-pass.jpg)。 |
| AC-M3S1-9 迁移、构建、测试与冒烟 | PASS | 历史行回填、NOT NULL、唯一索引、查询索引和 GiST 排他约束；Jest 19/19、backend build 0 errors、写型冒烟 26/26。 |
| AC-M3S1-10 契约、错误码与范围诚实 | PASS | `40410/40904/40905/42216` 已登记且 HTTP 对齐；契约检查 `CONSISTENCY OK`；文档明确未创建 OFBiz AP/付款/分录。 |

## 3. 独立评审发现与闭环

### F1（高，已修复）：退款未按账期归属，可能在相邻周期重复扣减

- 原问题：退款查询读取全部 `status=refunded` 记录，纯函数只校验店铺、状态和币种；同一笔退款可能同时进入 1 月和 2 月结算单。
- 修复：
  - 退款必须关联订单并读取原订单 `created_at`；日期缺失或无效进入 blocking issue。
  - 原订单日期不在 `[period_start, period_end)` 时进入 `excluded.refund_outside_period`，不计入退款金额。
  - 快照退款明细新增 `order_created_at`，UI 退款表新增「订单账期」列。
  - [spec.md](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-settlement-b1/spec.md) 与 [core-objects.md](file:///d:/studying/Carpfamily/SOFBiz/contracts/mappings/core-objects.md) 同步明确该口径。
- 验证：新增 Jest 跨期归属用例；写型冒烟加入 `stl_smoke_ci_pos_refund`，断言 `included_refunds=1`、`refund_minor=500`、`payable_minor=9500`。

### F2（中，已修复）：草稿重算缺少状态/版本条件更新，可能覆盖刚确认单

- 原问题：重算路径先读草稿再无条件 update，和确认请求交错时可能覆盖已确认快照。
- 修复：重算改为 Knex 条件 UPDATE，匹配 `id + expectedVersion + status='draft' + deleted_at is null`；影响行数不为 1 时重读并区分 `confirmed_frozen` 与 `optimistic_lock_conflict`，统一返回 `40904`。
- 修复后首轮写型冒烟发现 Knex 直写 JSON 列未序列化，PostgreSQL 报 `22P02 invalid input syntax for type json`；已对 `source_split_ids`、`snapshot`、`metadata` 显式 `JSON.stringify`，复跑通过。
- 并发证据：同一草稿 v2 并发两个重算请求，结果为一个 `200 v3/regenerated=true`、一个 `409 40904 optimistic_lock_conflict`，最终版本仅递增一次。

### F3（低，已修复）：非法 `expected_version` 被静默视为未传

- 修复：新增 `parseSettlementExpectedVersion()`，空值放行，非空非正整数返回 `42216`；冒烟新增 `expected_version="not-an-integer"` 断言并通过。

### F4（低，已修复）：选择仅支持 CNY 的店铺后仍可选择 EUR

- 修复：店铺筛选选中具体店铺时，币种下拉仅保留空选项和 CNY；切换到不兼容币种时清空旧筛选。浏览器复验确认 default 店铺下只有 CNY 选项。

### F5（低，已修复）：CI 静态 job 未覆盖生产构建

- 修复：[platform-m3-settlement-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m3-settlement-smoke.yml) 静态 job 增加 backend production build、storefront typecheck 和 storefront production build。写型 job 仍为手动触发并使用 GitHub secrets。

### F6（信息，接受为后续注意项）：金额解析与未来佣金公式

- 当前结算内核在调用金额转换前使用严格数字正则，非法字符串返回 `null` 并进入 blocking；`.5` 是合法十进制金额。
- 超位小数采用确定性四舍五入。当前佣金字段在 M3-A 夹具中为 0；未来接入非零佣金费率时，需要重新核对 `split.payable_amount - commission_amount - refund_amount` 是否与 M3-A 已含运费/税/折扣的口径重复扣减。

### F7（信息，已加固）：迁移依赖 btree_gist 权限且历史重叠会导致建约束失败

- 迁移保留 `create extension if not exists btree_gist`，并在建排他约束前检查历史 confirmed 重叠；存在重叠时抛出可操作的英文错误，提示先核对/冲销重复 confirmed 结算单。全新数据库迁移文件包含完整约束。

## 4. 最终验证证据

| 验证 | 结果 |
|---|---|
| Jest：`store-settlement.unit.spec.ts` + `m3-multi-store.unit.spec.ts` | **2 suites / 19 tests PASS**。 |
| Backend `tsc --noEmit` | PASS，退出 0。 |
| `@medusajs/cli build` | PASS：Backend/Frontend build completed successfully，0 errors；15 个既有 warnings（既有 route mutation/generic Error 规则）。 |
| Storefront | 本切片早期已通过本地 storefront `tsc --noEmit` 与 `next build`；Review 修复仅涉及 backend Admin 源码，未再改 `medusa/apps/storefront`；CI 已补齐 storefront 构建步骤。 |
| 契约一致性 | `python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` → `CONSISTENCY OK`。 |
| 冒烟 dry-run | 8 项 SKIPPED，退出 0；缺 `MEDUSA_DATABASE_URL` 的写模式退出 2 并明确提示。 |
| 写型冒烟 | **26/26 PASS**；代表性结算单：`01MARTGQRZDT28Y2AXBPZJBV0S`（正向 v3）、`01MARTGR3G50GYZVAEQDHDTSZA`（重叠/并发草稿）、`01MARTGR6BNJSQ7J9T792YWPFN`（负应付 v2）。 |
| 并发重算 | 真实 9001 API 双请求：1 个成功、1 个 40904，最终 v3，版本未丢失更新。 |
| 浏览器复验 | 周期结算 Tab、CNY 币种联动、退款「订单账期」列、详情和网络请求 PASS；截图 `admin-settlement-review-pass.jpg`。 |
| `git diff --cached --check` | PASS，无 whitespace error（仅 Git autocrlf 提示）。 |
| 提交与推送 | 提交 `2d411e796c7e4e5dbfc0cdef56289a52aea6dc3b`，精确推送 `3bb94c7..2d411e7 main`；干净 linked worktree 中 pre-push Checkstyle/CodeNarc 钩子 `BUILD SUCCESSFUL`。 |
| GitHub Actions | [Settlement run 51934455571](https://github.com/juming75/SOFBiz/actions/runs/51934455571) success（写型 job skipped）、[Multi-store run 51934455576](https://github.com/juming75/SOFBiz/actions/runs/51934455576) success、[Quality Gate run 51934455526](https://github.com/juming75/SOFBiz/actions/runs/51934455526) success。[Live API Smoke run 51934455604](https://github.com/juming75/SOFBiz/actions/runs/51934455604) 失败于既有 Groovy 测试步骤，不属于本切片改动。 |

## 5. 遗留项与上线边界

1. 远端首跑已完成：`Platform M3 Settlement Smoke`、`Platform M3 Multi-store Smoke` 与 `SOFBiz Quality Gate` 均 success；手动写型 job 仍需在配置 `MEDUSA_ADMIN_EMAIL`、`MEDUSA_ADMIN_PASSWORD`、`MEDUSA_DATABASE_URL` secrets 后由 `workflow_dispatch` 触发。
2. `Live API Smoke` 的 Groovy 测试失败属于直播模块独立跟进项；需仓库管理员或已登录 GitHub CLI 下载 run `51934455604` 日志定位具体断言，不能通过把直播 WIP 混入 M3-S1 证据提交来关闭。
3. 已确认账期之后才补录或变更为 refunded 的跨期退款，本切片不会计入后续账期以避免重复扣减；需在后续调整单/财务对账切片中处理。
4. 本切片不创建 OFBiz AP/AR Invoice、Payment、应付或总账分录；OFBiz 财务集成属于后续切片。
5. M3 总蓝图不得因 M3-S1 完成而标记整个 M3 完成；RFQ、报价审批、信用账期、Excel 导入、行业报价器和 AP/付款仍为 backlog。
6. 提交必须排除并行工作区中的统一认证、库存调拨、直播配额、engineering-audit 目录迁移、根目录日志和本地凭据等非 M3-S1 改动。
