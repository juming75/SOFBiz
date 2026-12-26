# M3-A 独立 Review 与验证报告

- 切片：M3-A 四店混购、一次支付、按店拆单、按店 OFBiz 同步与可见性
- 评审日期：2026-12-26
- 评审方式：全新只读上下文 Review + 实现者修复后重跑证据
- 结论：**CONDITIONAL PASS（本地演示/单实例 E2E 可放行；生产多店与 CI 门禁仍有遗留项）**

## 1. 范围判定

M3-A 已实现冻结模型：一个 Medusa Order、一次支付、N 条 `order_store_split`、N 张按店 OFBiz 销售订单；**未拆分 Medusa 订单，未发起多次支付**。

明确未实现且不得在本切片虚报完成：RFQ/报价审批、账期与信用控制、Excel 批量导入、行业报价器、周期结算单、M5 生产成本、M6 分析接入、M7 上线运营体系。

## 2. 验收标准证据

| AC | 结论 | 证据 |
|---|---|---|
| AC-M3A-1 四店主数据与映射 | PASS | 本地 `store_profile` 存在 default/carton/cable/sensor/steel 五店；OFBiz `ProductStore` 存在 `9000/M3_CTN/M3_CBL/M3_SEN/M3_STL`；种子脚本重复执行 `created=5` 后 `updated=5`。 |
| AC-M3A-2 四店混购与一次支付 | PASS | M3 冒烟 Run `MY41H637446E63`：同一购物车 4 商品、一次结账生成 `order_01MARGMGQB1V5FCYHN0N92PXDD`，HTTP 200；Storefront `/cart`、`/checkout` SSR HTML 均出现四店分组。 |
| AC-M3A-3 拆单金额零差异 | PASS（合成数据） | 订单金额 `50.00`，四 split 各 `12.50`，合计 `50.00`；整数最小货币单位分摊与最大余数法由 Jest 覆盖。 |
| AC-M3A-4 按店 OFBiz 同步、幂等与重试 | PASS | 四店对应 OFBiz `10360–10363`，`productStoreId` 分别为 `M3_CBL/M3_CTN/M3_SEN/M3_STL`；Admin retry 返回 `reused:true`、`splitCount:4` 与同一组 OFBiz 单号。 |
| AC-M3A-5 按店售后与跨店阻断 | PASS | 跨店售后 HTTP 400 `cross_store_after_sales`；同店售后 HTTP 201，OFBiz Return `10141`；M4 退货/退款/换货/质量异议回归通过。 |
| AC-M3A-6 买家/运营可见性 | PARTIAL | Store API 正例 200、错误邮箱 403；真实浏览器订单页 PASS；购物车/结算 SSR HTML PASS。`/app/erp` 管理端组件已构建且 Admin API 冒烟通过，但最终人工浏览器视觉走查未完成。 |
| AC-M3A-7 契约、错误码与安全边界 | PASS（本地） | `check_consistency.py` 输出 `CONSISTENCY OK`；店铺归属 fail-closed；Store API 不返回 sync_error 堆栈。GitHub Actions 尚未首跑。 |
| AC-M3A-8 测试与回归 | PASS WITH NOTES | Jest 18/18、后端 tsc 0、后端 build 0 error、Storefront build 成功、M3 18/18、M4 33/0/1 BLOCKED。后端 build 有 15 个 lint warning（0 error）。 |
| AC-M3A-9 范围与提交纪律 | PASS | 未实现 RFQ/账期/审批/导入/报价器/周期结算；提交仍需精确暂存，排除并发直播/SSE、审计 Skill、根目录日志和密钥/环境文件。 |

## 3. 自动化与运行时证据

### 3.1 单元与静态验证

```text
Jest: Test Suites 2 passed; Tests 18 passed
Backend tsc --noEmit: exit 0
Backend medusa build: Backend/Frontend build completed successfully; 15 warnings, 0 errors
Storefront local TypeScript 5.9.3 tsc --noEmit: exit 0
Storefront next build: Compiled successfully; all routes generated
OFBiz contract check: CONSISTENCY OK
Smoke syntax: platform-m3-multi-store-smoke.cjs / platform-m4-smoke.cjs node --check OK
Workflow YAML: parsed OK; jobs=static-contract,write-smoke
```

说明：直接使用仓库根的 TypeScript 6.0.3 对 Storefront 执行 `tsc` 会报 CSS side-effect 声明问题；Storefront 自身 TypeScript 5.9.3 与 `next build` 均通过。CI 已改为在 Storefront 目录执行 `npm run typecheck`，避免误用提升后的编译器版本。

### 3.2 M3 写型冒烟

日志：[m3-adjustment-smoke-run.log](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/m3-adjustment-smoke-run.log)

```text
RunId: MY41H637446E63
结果: 18 PASS / 0 FAIL / 0 BLOCKED
Medusa order: order_01MARGMGQB1V5FCYHN0N92PXDD
OFBiz orders: 10360(cable), 10361(carton), 10362(sensor), 10363(steel)
金额: order=50.00; splits total=50.00
Store API: 正确邮箱 HTTP 200; 错误邮箱 HTTP 403
跨店售后: HTTP 400 cross_store_after_sales
同店售后: HTTP 201; OFBiz returnId=10141
Admin retry: reused=true; splitCount=4; ofbizOrderIds=[10360,10361,10362,10363]
```

### 3.3 M4 回归

日志：[m4-regression-after-adjustments.log](file:///d:/studying/Carpfamily/SOFBiz/.trae/specs/platform-m3-b2b/m4-regression-after-adjustments.log)

```text
RunId: MY41I9F3773B61
结果: 33 PASS / 0 FAIL / 1 BLOCKED
M4 order: order_01MARGNP4MJD0P1D97N5FSFY48; OFBiz 10364
并发同渠道键: 10365 复用成功
合成窗口零差异报告: 01MARGNRXXYTC174J8157QXD2Q; status=zero_diff; issueCount=0
BLOCKED: 旧伪造订单行差异注入被 M3 店铺归属 Guard 以
         after_sales_store_missing / HTTP 400 提前拦截，属于预期行为变更。
```

### 3.4 OFBiz 金额 granularity 抽查

对 `10360–10363` 的只读 SQL 抽查确认：

- `OrderHeader.grand_total = 12.50`
- `OrderItem.unit_price = 10.000`，数量 `1`
- 每单存在一条 `OrderAdjustment`：`SHIPPING_CHARGES amount=2.500`

这证明订单级运费不再只存在于 Medusa split 而未落 OFBiz 调整表。当前 M3 合成订单税/折扣均为 0，因此**非零税与非零折扣 adjustment 路径只有代码与单测/契约层面的支撑，尚缺真实非零金额 E2E 夹具**，不得宣称完整财务/过账闭环已验证。

### 3.5 Storefront 浏览器/HTML 验证

- 真实浏览器（dev server 8126 + 有效 publishable key）登录客户账号后访问订单 `order_01MARFRQEYW1EKWFNH6PR7HRXM`：PASS。页面显示订单 #41、四店名称及 OFBiz `10356–10359`，无错误边界。
- 带 `sofbiz_cart_id` Cookie 的 SSR 验证：`/cart` HTTP 200，包含四店名称；带客户登录 Cookie 与购物车 Cookie 的 `/checkout` HTTP 200，包含“一次支付”和四店名称。
- 验证中发现并修复两个集成缺陷：
  1. 订单详情自定义 `/store/erp/order-splits` fetch 漏带 `x-publishable-api-key`，会导致生产 Store API 拒绝；
  2. `CART_FIELDS` 未显式请求 `items.product.metadata`，购物车/结算只能看到默认店；已补 `items.product.metadata`、`items.variant.metadata` 等字段。

## 4. Review Findings 与处置

| ID | 级别 | 发现 | 处置 |
|---|---|---|---|
| R-0 | P0 | 独立 Review 未发现数据泄露、跨店写入、重复支付或破坏性迁移级 P0。 | 无需修复。 |
| P1-1 | P1 | 显式传入 `store_code` 时曾可能绕过订单行归属校验，形成 fail-open。 | 已修复为显式店铺也必须逐行匹配；未知行 missing、跨店 mismatch，并补单元测试。 |
| P1-2 | P1 | M3 冒烟曾使用 patch 前商品快照判断店铺，跨店负例可能误报。 | 已改为从 selected variants 解析，并规范化 PASS/FAIL 记录；最终 18/18。 |
| P1-3 | P1 | OFBiz 建单主要消费 `grandTotal`，运费/税/折扣未完整落到 OFBiz adjustment；多店会放大金额粒度风险。 | 已新增 `persistChannelOrderAdjustments()` 写入运费/税/折扣调整，售后对账快照增加 `shippingTotal`，冒烟新增 adjustment 断言；运费运行时已验证。非零税/折扣 E2E 仍列 P2-7。 |
| P1-4 | P1 | Storefront 订单页请求 splits 时漏带 publishable key。 | 已修复 [order/[id]/page.tsx](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/app/order/%5Bid%5D/page.tsx) 并通过真实浏览器验证。 |
| P1-5 | P1 | 购物车/结算查询字段未取商品 metadata，导致四店分组退化为默认店。 | 已修复 [cart.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/storefront/src/lib/data/cart.ts)，SSR HTML 复测四店可见。 |
| P2-1 | P2 | 迁移唯一索引前历史重复数据可能导致建索引失败，`split_key` 约束需加固。 | 迁移 SQL 已加清理/回填与安全默认，开发库手动对齐。 |
| P2-2 | P2 | settlement snapshot 漂移并生成冗余迁移。 | 已重新生成 snapshot，删除冗余 `Migration20261226060515.ts`。 |
| P2-3 | P2 | 售后同键并发唯一冲突可能返回 500，且未校验已有记录归属。 | [erp-integration/service.ts](file:///d:/studying/Carpfamily/SOFBiz/medusa/apps/backend/src/modules/erp-integration/service.ts) 已捕获唯一冲突并重查；异单冲突返回 `CONFLICT`，同单返回既有记录。真实数据库双事务并发复测仍待补。 |
| P2-4 | P2 | Store API/订单页向客户展示 `ofbiz_order_id`。 | M3-A 演示/运营可见性需要该字段，本切片接受；生产上线前应由安全/产品确认是否替换为客户可读履约单号或脱敏展示。 |
| P2-5 | P2 | CI paths 最初未覆盖售后、对账、Admin route、模型/迁移和 Storefront 页面。 | 已扩展 [platform-m3-smoke.yml](file:///d:/studying/Carpfamily/SOFBiz/.github/workflows/platform-m3-smoke.yml) paths，并修正 Storefront typecheck 命令。GitHub 首跑未完成。 |
| P2-6 | P2 | 全局对账窗口存在 M4 幂等/事件夹具产生的 `orphan_event` warning。 | 窄窗口合成数据集已取得 `zero_diff` 报告；不声称历史全局数据零差异。后续应隔离事件夹具或清理开发库测试事件。 |
| P2-7 | P2 | OFBiz 非零税/折扣 adjustment、GL/会计过账未做真实 E2E；售后并发 catch 未做真实并发实测；`/app/erp` 浏览器视觉走查未完成。 | 列入 M3-A 收尾/生产准入遗留，不得在后续汇报中省略。 |
| P2-8 | P2 | 后端 build 有 15 个 lint warning，包含本切片若干通用 `Error` 建议改为 `MedusaError`。 | 不阻塞演示；后续应收敛错误类型与 workflow 分层 warning。 |

## 5. 未闭环项与恢复条件

1. **`/app/erp` 管理端浏览器走查**：当前 Bearer Admin API 与生产 Admin bundle 构建均通过；自动化浏览器中 session cookie 未持久化导致 `/admin/users/me` 401。恢复条件：人工浏览器登录 Admin，打开 ERP 同步页，确认四店子行、金额、OFBiz 单号、错误态和 retry 交互，并保存截图/录屏。
2. **GitHub Actions 首跑**：本地 YAML/语法/静态检查通过，但远端 workflow 尚未运行。恢复条件：精确提交并推送后观察 `platform-m3-smoke.yml` 的 `static-contract` 全绿；写型 job 仅在配置 secrets 且手动 `workflow_dispatch` 时运行。
3. **非零税/折扣 OFBiz 财务粒度**：补充带税/折扣的隔离合成订单或直接服务级夹具，验证 `SALES_TAX`、负金额 `DISCOUNT_ADJUSTMENT`、对账字段和 OFBiz 总计。
4. **售后并发真实双事务**：使用两个真实数据库事务/HTTP 请求验证唯一键冲突后返回同一记录或预期 409，而不是仅依赖代码路径与单测。
5. **客户可见 OFBiz ID 产品/安全决策**：生产多店前确认是否对买家隐藏内部 ERP 单号。
6. **全局历史数据对账**：M3-A 只承诺隔离合成窗口零差异；开发库历史 orphan event 与并发测试数据不代表生产初始化数据。

## 6. 提交与推送边界

本报告不构成提交或推送授权。M3-A 提交时应只精确暂存本规格代码、迁移、种子、冒烟、CI、契约映射、本目录规格/证据文件；不得加入：

- 根目录 `medusa-*.log`、`ofbiz-*.log` 等未跟踪运行日志；
- 并发直播/SSE、工程审计 Skill 的无关修改；
- `.env*`、`.carpai/local-secrets/`、密钥或本地凭据；
- 未经核查的数据库快照或临时脚本（临时验证脚本位于工作区外临时目录）。

用户此前“提交并推送当前所有修改”的要求已在 M3-A 之前的基线阶段处理；M3-A 新改动按交接约束保留在工作区，等待再次明确授权后精确提交。
