# M14 直播电商频道 — Spec Mode 独立评审报告（T30 / TR-30.2）· 复评版 Rev.14

- 评审轮次：Rev.1（首评）→ Rev.2 → Rev.3 → Rev.4 → Rev.5 → Rev.6 → Rev.7 → Rev.8 → Rev.9 → Rev.10 → Rev.11 → Rev.12 → Rev.13 → **Rev.14（2026-12-26，确认 P2-26 文档口径同步）**
- 评审角色：独立评审人（未参与任何设计/编码/测试/部署，与实现者无共享上下文）
- 评审对象：`spec.md`、`tasks.md`（T1–T41）、`admin-handoff.md`、`compliance-checklist.md`、`security-load-report.md`、`runbook.md`、`external-dependencies-handoff.md`、`walkthrough-evidence.md` 及实现代码
- 评审基线：HEAD `1f866f8` + 工作区未提交改动（直播改动：`live-services.xml`、`CarpaiLiveServices.groovy`、`carpai-bridge.properties.template`、storefront `client.ts`/`actions.ts`、`admin/components/live/{shared,csv}.ts`、`__tests__/csv.unit.spec.ts`、`smoke/live-sse-catchup.cjs`、`walkthrough-evidence.md`、`live-api-smoke.yml` 及直播文档；**并存大量 M3/M4 未提交改动**：`modules/settlement/models/order-store-split.ts`、`modules/store-profile/models/store-profile.ts`、`erp-*`、`platform-m3-multi-store-smoke.cjs` 等，非本轮直播改动）；`framework/security/config/security.properties` 干净
- 复评方法：逐项读码/读文档/读 diff 独立核实（不采信摘要）；`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` → `CONSISTENCY OK`（49 services / 46 REST refs / **92** Groovy 方法 / 32 ops·23 paths / **167** fail() 站点、34 数值码 + 5 字符串码；Medusa 66 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs 72）；核对 OFBiz REST 响应路径（`ServiceRequestHandler` L108-121、`RestApiUtil.success`/`buildErrorFromServiceResult`）。**未执行**任何写库冒烟、构建、重启、Redis 直连。

---

## 1. 评审历史（追溯）

| 轮次 | 结论 | 要点 |
|---|---|---|
| Rev.1 | FAIL | P0=0、P1=6、P2=11（重开播直播价失效、重复 cueSeq 500、`/state` 泄露、管理端无隔离、串行 409 缺字段、证据/阻塞标注） |
| Rev.2 | CONDITIONAL PASS | P1-1/2/3/5 关闭；P1-4 转单店前提；P1-6 部分关闭；新增 P2-12/P2-13 |
| Rev.3 | CONDITIONAL PASS | P1-4R 隔离守卫落地（17 路由、37/37）；P2-4/9/12/13 关闭；新发现 P1-7、P2-14 |
| Rev.4 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | P1-7、P2-14 关闭；代码/契约 P1 = 0；P2-7/P2-8 关闭；新 P2-15、P2-16 |
| Rev.5 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | P2-15、P2-3、P2-1 关闭；O-2 代码实现；O-1 显著缓解；新 P2-17、P2-18 |
| Rev.6 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | P2-17 关闭；P2-18 部分关闭；新 P2-19、P2-20（均轻微） |
| Rev.7 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | P2-19、P2-20 关闭；新 P2-21（`isUniqueViolation` 23 类过宽，轻微）；P2 共 21 项：关闭 13 / 部分关闭 4 / 未关闭 3 / 新 1 |
| Rev.8 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | T35 关闭 P2-21、P2-2、P2-16；P2-10 仍部分关闭；新 P2-22（#44 断言排序致 200 分支不可达）、P2-23（tasks Groovy 数 88 vs 90）；P2 共 23 项：关闭 16 / 部分关闭 4 / 未关闭 1 / 新 2 |
| Rev.9 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | T36 关闭 P2-22、P2-23；P2 共 23 项：关闭 18 / 部分关闭 4 / 未关闭 1 / 新 0 |
| Rev.10 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | T37 关闭 P2-10（testdef 注册、Groovy 单测 5/5 报告可核对、#46 点击限流冒烟）；P2 共 23 项：关闭 19 / 部分关闭 3 / 未关闭 1 / 新 0 |
| Rev.11 | CONDITIONAL PASS（演示 PASS / 生产多店 CONDITIONAL） | T38：P2-6、P2-18 关闭；P2-5、P2-11 仍部分关闭；新 P2-24（Redis ACL/TLS 分支细节）、P2-25（文档数字/追溯残留）；P2 共 24 项：关闭 21 / 部分关闭 2 / 未关闭 0 / 新 1 |
| Rev.12 | CONDITIONAL PASS（演示 CONDITIONAL 暂不放行 / 生产多店 CONDITIONAL） | T39：P2-24、P2-25 关闭；P2-5 回滚边界已补但引入 **P1-8**（`failWithRollback` 置 `responseMessage=Error` → REST 422 通用 `ServiceError`，丢失 `409/40901`、`500/50001` 与 5xx 重试）；新 P2-26；P2 共 26 项：关闭 23 / 部分关闭 2 / 未关闭 0 / 新 1 |
| Rev.13 | **CONDITIONAL PASS**（演示/单实例 **PASS，恢复放行**；生产多店 **CONDITIONAL，不可放行**） | P1-8 已修复（服务内 `TransactionUtil.begin/commit/rollback` + 普通 `fail()`，恢复 REST `409/40901` 扁平信封）；代码/契约 P1 重新清零；P2-5、P2-11 仍部分关闭，P2-26 部分关闭（数字 168 vs 167、复评链未补 T40）；P2 共 26 项：关闭 23 / 部分关闭 3 / 未关闭 0 / 新 0 |
| Rev.14 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | T41 文档同步核实：`security-load-report.md` L16/L135 与 `tasks.md` L661 已为 167 fail() 站点；L18 记录 T39/T40 修复 P2-24/P2-25/P1-8；`tasks.md` 新增 T39/T40 条目并补齐复评链（Rev.11→Rev.12 P1-8→Rev.13 清零）；`check_consistency.py` 独立复现 92 Groovy / 167 fail() 站点 → **P2-26 关闭**；P2 共 26 项：关闭 24 / 部分关闭 2（P2-5、P2-11）/ 未关闭 0 / 新 0；代码/契约 P1 = 0 维持 |

---

## 2. Rev.13 结论摘要

> **总判定：CONDITIONAL PASS**
> - **代码/契约 P1：0 项**（P1-8 已关闭；P1-1~P1-7、P1-4R 未回退）。
> - **演示 / 单实例上线：PASS，可放行**（P0=0；代码/契约 P1=0；REST `409/40901` 扁平信封已恢复并经代码 + 实现方 REST 实测确认；残留 P2-5/P2-11 均不阻断）。
> - **生产多店 / 多实例上线：CONDITIONAL PASS，尚不可放行**：O-1 目标规格复测/调优、O-2 多实例配置 `CARPAI_LIVE_REDIS_URI` 并验证共享限流（含 ACL/TLS 接真实 Redis 验证）、O-3 最小权限服务凭证（保留 `robot/reply` 写权限）、O-4 CI 首跑（后端构建受 M3/M4 模型阻塞待确认）、外部依赖交付、TR-20.2 签字未闭环；残留 P2：5/11（部分关闭），P2-26 已关闭。
> - **P1-8 修复不改变生产多店结论**：事务回滚改为服务内显式管理属代码层修正，生产多店前置条件一项都未因此闭环。

| 维度 | Rev.1 | Rev.4 | Rev.8 | Rev.10 | Rev.11 | Rev.12 | Rev.13 | Rev.14 |
|---|---|---|---|---|---|---|---|---|
| P0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **0** |
| P1 未关闭（代码/契约） | 5+1 | 0 | 0 | 0 | 0 | 1（P1-8） | 0 | **0** |
| P2 总数 | 11 | 16 | 23（16/4/1/2） | 23（19/3/1/0） | 24（21/2/0/1） | 26（23/2/0/1） | 26（23/3/0/0） | **26**（关闭 24 / 部分 2 / 未关闭 0 / 新 0） |
| AC | 4/4/2/3 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | **6 通过 / 4 条件通过（AC-7/8/9/11）/ 2 阻塞（AC-6/AC-10）** |
| TR-30.1 | CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 CONDITIONAL·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | **演示 PASS·生产 CONDITIONAL** |
| TR-30.2 | FAIL | CONDITIONAL PASS | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 CONDITIONAL；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | **演示范围 PASS；整体 CONDITIONAL PASS** |

---

## 3. 本轮（P1-8 修复）复核

### 3.1 P1-8 REST 错误契约回归 → **已关闭**

| 核查点 | 结论 | 证据 |
|---|---|---|
| 事务方式 | 已改为服务内显式管理 | `live-services.xml` L405、L420：`carpaiLiveRecordOrderAttribution`、`carpaiLiveReconcileCounts` 恢复 `use-transaction="false"`；`grep use-transaction="true"` 无命中（全部直播服务均为 false，不再由 ServiceDispatcher 管事务） |
| `failWithRollback`/`responseMessage` | 已移除 | `CarpaiLiveServices.groovy` 无 `failWithRollback`、`responseMessage`、`ServiceUtil` 引用；新增 `import org.apache.ofbiz.entity.transaction.TransactionUtil`（L57） |
| 归因事务边界 | 正确 | `boolean began = false`（L1154，try 之前）；所有校验/读取/预检（含既有归属 409/40901 L1181-1185、幂等 `alreadyRecorded` L1186-1195、下单校验 L1226-1229）均在 `began = TransactionUtil.begin()`（L1232）**之前**返回；begin 后为 3 条 `writeOrderAttr` + 小黄车循环（闭包内 `return` 仅退出闭包，无方法级早返回）→ `TransactionUtil.commit(began)`（L1266）→ `began = false`（L1267）→ `invalidateLiveStateCache`（L1268）→ `ok(...)`；catch（L1279-1288）`if (began) TransactionUtil.rollback(true, 'carpaiLiveRecordOrderAttribution', e)`，随后 `isUniqueViolation(e, 'order_attribute')` → 普通 `fail(409, 40901, "订单 … 正在/已被其他请求归因，请重试确认")`，其余 → 普通 `fail(500, 50001, ...)` |
| 对账事务边界 | 正确 | `boolean began = false`（L1299）；重算读取（订单/归因聚合）在 `begin()`（L1339）之前；begin 后查询小黄车并批量 `store()` → `commit(began)`（L1365）→ `began = false` → 失效缓存 → `ok(...)`；无方法级早返回；catch（L1374-1380）`if (began) rollback(true, 'carpaiLiveReconcileCounts', e)` → 普通 `fail(500, 50001, ...)` |
| REST 信封 | 已恢复 | 两服务返回 Map 均不含 `responseMessage` → `ServiceRequestHandler` L108 `ServiceUtil.isSuccess(result)` 为 true → `RestApiUtil.success(...)` 按 `httpResponseStatus` 输出 HTTP 状态并带 `code/message/data/traceId`；与其它直播服务（`fail()` 扁平信封）口径一致，不再进入 `buildErrorFromServiceResult`（422 通用 `ServiceError`） |
| REST 实测记录 | 与代码一致（附证据边界） | 实现方实测：临时 session 10162 对已归属 `LIVE-SES-9001` 的订单 10311 调 `POST /attribution` → HTTP 409，body `{"statusCode":409,"statusDescription":"Conflict","code":40901,"message":"订单 10311 已归属直播场次 LIVE-SES-9001，不能重复归属到 10162","traceId":"…"}`，临时 session 已删、演示场次仍 1 个。**该用例命中的是预检路径（L1184 文案）**，不是并发唯一冲突 catch 路径（L1284 文案）；但两条路径均返回普通 `fail(409, 40901, ...)`，REST 信封路径完全相同（代码核实），且 Groovy 单测（走 dispatcher）已覆盖冲突结果 `code=40901/httpResponseStatus=409`；建议 O-4 时补一条 REST 级并发/强制冲突断言 |
| 回归记录 | 实现方记录 | Groovy 单测 `carpailivesvc` 5/5 PASS（`Tests: 5, Passed: 5`，BUILD SUCCESSFUL）；安全冒烟 46/46、API 冒烟 32/32、SSE 3/3、CSV 1/1、storefront build 成功（本次未重放，仅核对源码/文档） |
| 备注 | — | 回滚的真实原子性（begin 后中途失败 → 回滚无残留）未做故障注入验证，仅有源码核对 + 正常/冲突路径单测；`TransactionUtil.rollback(true, …)` 的 `useTransaction=true` 参数与 OFBiz 签名一致（`rollback(boolean, String, Throwable)`） |

### 3.2 P2-5 / P2-11 / P2-26 状态

| 编号 | 状态 | 说明 |
|---|---|---|
| P2-5 | **部分关闭** | 归因/对账已实现服务内事务（begin/commit/rollback）且保持 REST 失败信封，原「catch 吞异常提交半成品」与 P1-8 均已解决；**配额并发原子扣减仍无行锁/条件更新**（`carpaiLiveValidateCheckout` 只读校验，扣减在归因累加 `stockSold` 读-改-写），并发下单仍可能超卖、依赖对账补偿 → 维持部分关闭（演示可接受，生产高并发需行级锁/条件扣减或串行化） |
| P2-11 | **部分关闭** | 本轮无变化：`walkthrough-evidence.md` + `live-sse-catchup.cjs`（3/3）归档、`csv.ts` + 单测（1/1）；真实浏览器 UI 走查与 CSV 点击下载仍被管理端登录 session cookie 未下发（`/admin/modules` 401）阻塞，待平台/管理端定位 |
| P2-26 | **已关闭** | T41 文档同步核实：`security-load-report.md` L16（92 Groovy / 167 fail sites）、L135（92 Groovy 方法 / 167 fail() 站点 + REST 409/40901 说明）、L18（记录 T39/T40 修复 P2-24/P2-25/P1-8）；`tasks.md` L660（新增 T39/T40 条目）、L661（167 fail() 站点）、L663（复评链补 Rev.11→Rev.12 P1-8→Rev.13 清零/P2-26 同步 167）；`check_consistency.py` 独立复现 92 Groovy / **167** fail() 站点、全部合规 → 数字与追溯一致。备注：`security-load-report.md` L18 的「P2 中 12/13/6/… 已修复」列举清单为旧枚举（同段已写 P2-24/25/P1-8），属行文残留，不影响数字口径 |

### 3.3 文档 / 数字核对

- `security-load-report.md` L131（FIX-13）已更新为「保持 `use-transaction="false"` + 服务内 `TransactionUtil.begin/commit/rollback` + REST 实测 HTTP 409 / body `code=40901`，非通用 ServiceError」；`tasks.md` L659（T38 行）已并入 T40 修复说明。
- 数字同步（T41 核实）：`security-load-report.md` L16、L135 与 `tasks.md` L660、L661 已统一为「92 Groovy / **167** fail() 站点」（T40 删除 `failWithRollback` 辅助、恢复 3 处字面量 `fail()`，相对 T38 的 168 净 −1）；`tasks.md` L660 新增 T39/T40 条目、L663 复评链已补「T39 修复后 Rev.12 发现 P1-8 → T40 服务内事务回滚 + 普通 fail 并实测 REST 409/40901 → Rev.13 清零/P2-26 同步 167」；`security-load-report.md` L18 已记 T39/T40 修复 P2-24/P2-25/P1-8（其「P2 中 12/13/6/… 已修复」为旧枚举行文残留，不影响口径）。`check_consistency.py` 独立复现：49 services / 46 REST refs / 92 Groovy / 32 ops·23 paths / 167 fail() 站点、34 数值码 + 5 字符串码；Medusa 66 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs 72 → `CONSISTENCY OK`。
- `runbook.md`、`admin-handoff.md`、`external-dependencies-handoff.md`、`walkthrough-evidence.md` 未回退（46 项/5 项/3 项/1 项口径一致）。
- `git status --short`：直播改动与 M3/M4 改动均未提交；`framework/security/config/security.properties` 干净；`tsconfig.json` 的 `**/__tests__/**` exclude 保留。

### 3.4 P2 逐项关闭状态（Rev.13，共 26 项）

| 编号 | 内容 | 状态 | 证据 / 复核意见 |
|---|---|---|---|
| P2-1 | `/state` 与消息列表无 SQL 级分页 | **已关闭** | SQL 分页 + 1s 缓存，失效覆盖已核对（Rev.5）；O-1 目标规格复测另列生产前置 |
| P2-2 | 公开写接口无限流（click/validate/cart lines） | **已关闭** | Rev.8 §3.2 + #46 点击冒烟（Rev.10） |
| P2-3 | 匿名限流可被 `guestToken` 轮换绕过 | **已关闭** | Redis 优先 + 进程内回退均含 IP 桶 20/10s；storefront 透传 XFF；冒烟 #42 |
| P2-4 | `listMessages` `count` 语义 | **已关闭** | `count`（本次返回）+ `total`（命中总数） |
| P2-5 | 配额非原子 / 归因非事务 | **部分关闭** | Rev.13 §3.2：服务内事务 begin/commit/rollback + 普通 fail 信封已实现（P1-8 解决）；配额仍校验+对账边界（无行锁，可超卖） |
| P2-6 | 机器人双实现 + `carpaiLiveRobotReply` 无权限 | **已关闭** | Rev.11 §3.2：真实模式统一走 OFBiz `robot/reply`，本地 agent 仅 mock；O-3 凭证需保留店铺写权限 |
| P2-7 | 文档数字/口径残留 | **已关闭** | 46 项/5/5 口径一致；T40 新残留归 P2-26 |
| P2-8 | CI 未首跑 + `--load-data` 参数 | **已关闭** | 参数经 `build.gradle` 核实；CI 未首跑归 O-4（workflow 已含 `carpailivesvc` 步骤 L139-142） |
| P2-9 | SSE 补拉受 `/state` 100 条上限 | **已关闭** | 独立 `limit:500` 拉取；`live-sse-catchup.cjs` 3/3 归档 |
| P2-10 | 测试覆盖缺口 | **已关闭** | Rev.10 §3.1：testdef 注册 + 5/5 + #44/#45/#46；CI 已补 Groovy 步骤 |
| P2-11 | 走查证据未入库 | **部分关闭** | Rev.13 §3.2：归档 + CSV 单测已闭环；真实浏览器 UI 走查与 CSV 下载仍受管理端 session cookie 阻塞 |
| P2-12 | `GET /live/robot-configs` 读权限偏宽 | **已关闭** | Groovy + Medusa 路由均强制 `storeId` + 授权 |
| P2-13 | `PATCH cue` 未校验 `PRODUCT_CARD` 必填 `productId` | **已关闭** | Groovy 校验 + 冒烟 #29 |
| P2-14 | 隔离守卫异常 fail-open | **已关闭** | `denyGuardUnavailable` fail-closed |
| P2-15 | 弹幕归属核对仅覆盖最近 500 条 | **已关闭** | `liveMessageId` 精确过滤全链路 + 冒烟 #41 |
| P2-16 | 工作区未跟踪 ERP 单测致后端类型检查失败 | **已关闭** | `tsconfig.json` 排除 `**/__tests__/**`（已入库保留）；未跟踪文件归属待 M4/ERP 清理 |
| P2-17 | 状态缓存边缘（点击不失效、多实例 ≤1s 陈旧） | **已关闭** | 点击后 `invalidateLiveStateCache`；runbook 注明跨实例 1s 最终一致 |
| P2-18 | Redis 限流客户端健壮性 | **已关闭** | Rev.11 §3.3 + P2-24（Rev.12 §3.2）；ACL/TLS 未接真实 Redis 验证（归 O-2） |
| P2-19 | POST `/messages` 409 未入 OpenAPI/错误码、无冒烟 | **已关闭** | Rev.7 §3.1 |
| P2-20 | T33 改动未记入 tasks/报告 | **已关闭** | Rev.7 §3.2 |
| P2-21 | `isUniqueViolation` 将 SQLState 23 类全部判为唯一冲突 | **已关闭** | Rev.8 §3.1：L2521 `state == '23505'` |
| P2-22 | #44 并发断言升序排序致「201+200」分支不可达 | **已关闭** | Rev.9 §3.1：集合判定，两分支可达 |
| P2-23 | `tasks.md` 回归数字「88 Groovy」与现状 90 不一致 | **已关闭** | Rev.9 §3.2 同步 |
| P2-24 | Redis ACL/TLS 分支细节缺陷 | **已关闭** | Rev.12 §3.2：`+` 解码、SNI/主机名校验/truststore、仅重试当前桶；ACL/TLS 未接真实 Redis 验证（归 O-2） |
| P2-25 | T38 文档数字/追溯残留 | **已关闭** | Rev.12 §3.3：L16/L18/L131、tasks L660/L662、runbook L15、external-deps L34、token origin 均核实修复 |
| P2-26 | T39/T40 文档数字与追溯残留 | **已关闭** | Rev.14 §3.3：L16/L18/L135、tasks L660/L661/L663 已同步 92/167 与 T39/T40/Rev.12-13 追溯；脚本复现 92/167 全部合规 |

---

## 4. 仍未关闭 / 新发现风险

### 4.1 P1
- **代码/契约 P1：0 项**（Rev.4 清零，Rev.12 因 P1-8 回退 1 项，Rev.13 修复后重新清零；`check_consistency.py` 独立复现 `CONSISTENCY OK`）。
- **P1-6R（外部阻塞/人工评审）**：T10 真实 MCP 与 TR-10.3、TR-25.2/MOS、T23/T24/T28/T29、R-04/R-05/R-07、TR-20.2 签字。不阻断演示，阻断 AC-6/AC-10 闭合与二期立项。

### 4.2 生产前置观察项（O-1~O-4）
- **O-1（生产前置，已缓解未关闭）**：本地 100 并发两轮 p95 114–174ms（GC 噪声轮 731ms）；目标规格复测（P99/max、冷启动、GC 轮次、SSE 2s 轮询 + 前端 4s 轮询叠加、JVM 堆/连接池/分机）仍必需。
- **O-2（代码已实现并加固，部署验证保留）**：多实例必须配置 `CARPAI_LIVE_REDIS_URI` 并验证跨实例共享限流（未配置/异常/熔断 30s 回退进程内，多实例限额放大 N 倍）；ACL/TLS/truststore 分支仍未接真实 Redis 验证，目标环境启用前须实测。
- **O-3（P2 信任边界）**：storefront 仍以 admin 服务 token 代理观众请求；需最小权限服务凭证与轮换，且须保留 `messages` 写与 `robot/reply` 所需店铺写权限。
- **O-4（P3 测试覆盖）**：CI 未首跑；workflow 已含 `carpailivesvc`（L139-142）、`medusa build`（L161）、安全冒烟 46 项与 TR-8.2 故障注入；首跑须确认 ① 后端构建不被 M3/M4 模型问题（`order-store-split.ts` 等）阻塞，② `tsconfig` 排除 `**/__tests__/**` 后类型检查行为，③ Groovy 步骤可跑通，④ 建议补 REST 级归因并发冲突/对账失败断言（覆盖本次 P1-8 同类回归）。

### 4.3 P2
- 部分关闭 2：P2-5（配额原子扣减）、P2-11（真实浏览器走查与 CSV 下载）；未关闭 0；新 0。均不阻断演示上线。

---

## 5. AC 状态（Rev.13）

| AC | 判定 | 说明 |
|---|---|---|
| AC-1 / AC-2 / AC-3 / AC-4 / AC-5 / AC-12 | **通过** | 无回退；P1-8 修复后归因/对账 REST 错误信封恢复 `409/40901`、`500/50001`（代码核实 + 实现方 REST 实测 409/40901）；Groovy 5/5 与冒烟 #41–#46 维持 |
| AC-6 / AC-10 | **阻塞（不计通过）** | 真实 MCP、TR-10.3、TR-25.2/MOS 未交付（已登记交接包） |
| AC-7 / AC-9 | **条件通过** | 走查证据部分归档（`walkthrough-evidence.md`、SSE 3/3、CSV 单测 1/1），真实浏览器 UI 走查与 CSV 下载未完成（P2-11，管理端 session cookie 阻塞）；R-04/R-07 待办 |
| AC-8 | **条件通过** | 交接包含 §8 评分表；TR-20.2 待 T17 owner 签字；管理端本地浏览器登录阻塞待平台/管理端定位 |
| AC-11 | **条件通过** | 32/32、46/46、5/5、3/3、1/1 有记录（本次未重放）；`CONSISTENCY OK` 独立复现（92/167，与文档一致）；CI 未首跑（O-4）；后端构建受 M3/M4 模型阻塞 |

---

## 6. TR-30.1 / TR-30.2 最终判定

### TR-30.1（越权 0 通过、压测满足 NFR-3、P0/P1 清零）

| 范围 | 判定 | 依据 |
|---|---|---|
| **演示 / 单实例** | **PASS（恢复放行）** | P0=0；代码/契约 P1=0（P1-8 已关闭）；安全断言 46 项、Groovy 单测 5/5、NFR-3 演示达标均维持；归因/对账 REST 错误信封已恢复并经代码 + REST 实测确认 |
| **生产多店 / 多实例** | **CONDITIONAL PASS（不可放行）** | O-1 目标规格复测、O-2 多实例配置与验证（含 ACL/TLS 实测）、O-3、O-4（CI 未首跑、后端构建受 M3/M4 阻塞待确认）、外部依赖、TR-20.2 签字均未闭环；多店须配置 `LIVE_ADMIN_STORE_MAP/IDS` 并复跑 46 项冒烟；P2-5 配额并发需行锁/条件扣减 |

### TR-30.2（独立 Review 结果为 pass、所有 AC 具备独立证据）

- **演示/单实例范围：PASS**；**整体：CONDITIONAL PASS**（AC-1~5、12 通过；AC-7/8/9/11 条件通过；AC-6/AC-10 阻塞且已登记，不计通过）。
- 转无条件 PASS 条件：① 规格 owner 书面确认 AC-6/AC-10 延后至二期（或交付真实 MCP、TR-10.3/TR-25.2/MOS）；② TR-20.2 T17 owner 签字；③ AC-7/AC-9 走查证据归档或登记可复跑命令；④ 生产上线前完成 §7-B。

---

## 7. 必须完成项

### A. 演示 / 单实例上线（放行条件）
1. `runbook.md` §2 发布前检查清单逐项确认（单店前提；单实例可不配置 `CARPAI_LIVE_REDIS_URI`，需接受回退进程内限流）。
2. 规格 owner 书面确认 AC-6/AC-10 延后至二期并在 `tasks.md` T30 备注本复评结论；发起 TR-20.2 T17 owner 签字（`admin-handoff.md` §8）。
3. 归档冒烟与单测记录：`live-api-smoke.cjs` 32/32、`live-security-smoke.cjs` 46/46、`carpailivesvc` 5/5、`live-sse-catchup.cjs` 3/3、`csv.unit.spec.ts` 1/1、`CONSISTENCY OK`（本次已独立复现）、REST 归因 409/40901 实测输出。
4. 建议随演示版本处理：P2-11 余项（管理端登录会话定位后补真实浏览器 CSV 下载走查）；P2-26 已于 T41 关闭。

### B. 生产多店 / 多实例上线（缺一不可）
5. **O-1**：目标部署规格复测 NFR-3（P95<500ms、P99/max、冷启动、GC 轮次、SSE 2s 轮询 + 前端 4s 轮询叠加），落地 JVM 堆/DBCP 池调优与分机部署。
6. **O-2**：多实例配置 `CARPAI_LIVE_REDIS_URI` 并验证跨实例共享限流（弹幕 + 公开写 click/validate 均覆盖）；如使用 ACL/TLS，接真实 Redis 验证 `rediss://` + truststore + ACL AUTH 分支；确保反代按 runbook §2 覆写 XFF/X-Real-IP。
7. **O-3**：storefront 最小权限服务凭证并定期轮换；凭证须保留 `messages` 写与 `robot/reply` 所需的店铺写权限。
8. **O-4**：CI 在 GitHub runner 首跑通过：确认 `carpailivesvc` Groovy 步骤（L139-142）可跑通、`medusa build` 不被 M3/M4 模型问题阻塞、`tsconfig` 排除 `**/__tests__/**` 后类型检查行为正常；建议补 REST 级归因并发冲突（409/40901）与对账失败（500/50001）断言；未跟踪 ERP 单测由 M4/ERP 归属任务入库或移除。
9. 多店部署配置 `LIVE_ADMIN_STORE_MAP`/`LIVE_ADMIN_STORE_IDS` 并在目标环境重跑 46 项安全冒烟（尤其 #33–#46）。
10. 外部依赖交付：T10 真实 MCP 与 TR-10.3、TR-25.2/MOS、T23/T24/T28/T29、R-04/R-05/R-07（按 `external-dependencies-handoff.md` 注入并回填）。
11. 其余 P2：P2-5（配额原子扣减/条件更新）、P2-11（浏览器走查/CSV 下载）建议随下一迭代收敛。

---

## 8. 只能由环境 / 人工后续确认的事项

- 冒烟/单测运行结果（32/32、46/46、5/5、3/3、1/1）与测试消息清理（演示场次 32 条 seed）：本次复评仅读码核对源码/契约/脚本/报告，未重放；可复核命令见 `security-load-report.md` §5 与 `walkthrough-evidence.md`。
- REST 实测 409 响应（实现方记录）命中预检路径（L1184 文案）；并发唯一冲突 catch 路径（L1284）与事务中途失败回滚（begin 后异常 → rollback 无残留）未做 REST/故障注入实测，仅源码核对与 Groovy 单测（dispatcher 级）覆盖。
- `rediss://` TLS + truststore、ACL `AUTH user pass`、熔断 30s、连接复用在真实 Redis（含认证）环境的行为：本次未直连 Redis、未重放；实现方仅在本地无认证 `redis://` 实测。
- 管理端 `http://localhost:9000/app` 登录 session cookie 未下发（`/admin/modules` 401）的根因定位（平台/管理端侧），以及修复后的真实浏览器 UI 走查与 CSV 下载验证。
- `medusa/apps/backend` 构建失败点（`modules/settlement/models/order-store-split.ts`，M3/M4 改动）是否仍在当前工作区复现：本次未重跑构建；需由 M3/M4 归属任务确认，并在 O-4 CI 首跑时确认不阻塞 `medusa build`。
- GitHub Actions runner 首跑（O-4）；多实例共享限流在目标环境的实测（O-2 部署验证）；反代 XFF/X-Real-IP 覆写策略在目标环境的确认。
- TR-20.2 T17 owner 签字、TR-10.3 人工评分、TR-25.2 架构评审与 MOS 真人盲听、合规/法务对 AI 标识（R-04）与留存周期（R-06）的正式确认。

---

## 9. 独立评审声明

- 本次复评由未参与 M14 直播频道任何设计、编码、测试、部署工作的独立评审人执行；与实现者无共享上下文，未接受实现者对结论的任何引导；本轮每项改动均通过逐行阅读源码、契约、错误码登记、冒烟/走查脚本、测试源码、diff、OFBiz 框架源码与文档独立核实，未仅采信整改摘要。
- 结论仅基于仓库内文件与只读命令（`check_consistency.py`、`git status`、`git log`、`git diff`、只读测试报告与日志）；未执行写库脚本、未重启服务、未修改除本文件外的任何文件。
- 证据边界：运行期证据（冒烟/压测/构建/走查/单测/REST 实测）为实现方过程记录，本评审按「脚本断言可核对性 + 代码/框架源码一致性 + 文档口径一致性」交叉验证，无法重放者已在 §3/§4/§8 标注。
- 本评审不替代合规负责人/法务对 AI 标识、类目资质、留存周期的正式确认，也不替代 T17/T09 外部团队对其仓库交付物的验收。
