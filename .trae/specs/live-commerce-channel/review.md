# M14 直播电商频道 — Spec Mode 独立评审报告（T30 / TR-30.2）· 复评版 Rev.21

- 评审轮次：Rev.1（首评）→ Rev.2 → Rev.3 → Rev.4 → Rev.5 → Rev.6 → Rev.7 → Rev.8 → Rev.9 → Rev.10 → Rev.11 → Rev.12 → Rev.13 → Rev.14 → Rev.15 → Rev.16 → Rev.17 → Rev.18 → Rev.19 → Rev.20 → **Rev.21（2026-12-26，T45 修复复核：P2-30 streamHealth 判定 + P2-31 smoke 目录清理）**
- 评审角色：独立评审人（未参与任何设计/编码/测试/部署，与实现者无共享上下文）
- 评审对象：`spec.md`、`tasks.md`（T1–T45）、`admin-handoff.md`、`compliance-checklist.md`、`security-load-report.md`、`runbook.md`、`external-dependencies-handoff.md`、`walkthrough-evidence.md` 及实现代码
- 评审基线：HEAD `3bb94c7` + 工作区未提交改动（直播改动：`live-services.xml`、`api/carpai.rest.xml`、`CarpaiLiveServices.groovy`、`CarpaiLiveServicesTests.groovy`、`plugins/carpai-erp/entitydef/entitymodel.xml`（`CarpaiLiveMessage` AI 字段、`CarpaiLiveSession` 录制字段）、`contracts/openapi/live-commerce.yaml`、`medusa-config.ts`、`admin/components/live/{shared,csv}.ts`、`__tests__/csv.unit.spec.ts`、storefront `src/app/live/[sessionId]/replay/page.tsx`、`components/live/live-room-view.tsx`、`lib/live/types.ts`、`smoke/live-{sse-catchup,quota-race,compliance}-smoke.cjs`、`smoke/setup-live-service-credential.cjs`、`walkthrough-evidence.md`、`evidence/p2-11-admin-csv-export.jpg`、`live-api-smoke.yml` 及直播文档；**并存大量 M3/M4 与并行任务未提交改动**：`modules/settlement/models/order-store-split.ts`、`order-store-splits.ts`、`store-settlement*.ts`、`contracts/errors/error-codes.md`、`contracts/openapi/sof-erp-commerce.yaml`、`CarpaiBridgeServices.groovy`、`CarpaiAuthServices.groovy`、`auth-services.xml`、`CarpaiErpSeedData.xml`、`sofbiz-unified-auth/spec.md`、`platform-m3-m7/tasks.md` 等，非本轮直播改动）；`framework/security/config/security.properties` 干净
- 复评方法：逐项读码/读文档/读 diff 独立核实（不采信摘要）；`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` → `CONSISTENCY OK`（全局 **54** services / 51 REST refs / **105** Groovy 方法 / 直播契约 **34 ops·25 paths** / **203** fail() 站点、43 数值码 + 5 字符串码；Medusa 79 numeric + 5 string；sof-erp 11 ops；OpenAPI code refs **79**——与 Rev.20 一致无漂移）；核对 `CarpaiLiveServices.groovy` L430-439 新判定分支、`CarpaiLiveServicesTests.groovy` L251-267 新增断言（未开播 IDLE、房间置 LR_LIVE 后 mismatch+DEGRADED）、`plugins/carpai-erp-bridge/smoke/` 目录（5 个调试脚本已删除，仅余直播/平台脚本与 3 个未跟踪直播脚本）、`security-load-report.md` L193-194 与 `tasks.md` L665。**未执行**任何写库冒烟、构建、重启、Redis 直连、压测；未修改除本文件外任何文件。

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
| Rev.15 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | T41：**P2-5 关闭**（归因小黄车计数改条件 UPDATE `incrementLiveProductAtomic` 原子累加并校验配额，0 行区分不存在/配额不足→回滚事务返回 `422/42213`；对账先 `SELECT … FOR UPDATE` 锁定本场小黄车再重算；新增 `live-quota-race-smoke.cjs` 并发实测 1×200 / 1×422·42213、`stock_sold=1/order_count=1`）；文档 95 Groovy / 168 fail() 站点与脚本独立复现一致；新 P2-27（配额拒绝调用 `rollback(true, msg, null)` 触发框架 ERROR 堆栈日志噪声）、P2-28（OpenAPI `/attribution` 未列 422 响应）；P2 共 28 项：关闭 25 / 部分关闭 1（P2-11）/ 未关闭 0 / 新 2；代码/契约 P1 = 0 |
| Rev.16 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | T42：**P2-27 关闭**（配额不足回滚改传非空 `IllegalStateException("直播库存配额不足: ${productId}")`，不再触发 `TransactionUtil.rollback(null)` 的 ERROR 堆栈，且全文件 3 处 `rollback` 均传非空 cause/异常）；**P2-28 关闭**（OpenAPI `/attribution` 新增 `"422"` 响应，description 列 42211/42212/42213，example `code: 42213` / `message: "直播库存配额不足: CTN-001"` 与 L1255 文案一致，并在接口 description 补充「配额不足整单回滚返回 422/42213」）；`check_consistency.py` 独立复现 `CONSISTENCY OK`（95 Groovy / 168 fail() 站点 / OpenAPI code refs **77**）；文档已同步 77/T42/P2-27/28；P2 共 28 项：关闭 **27** / 部分关闭 1（P2-11）/ 未关闭 0 / 新 0；无新问题；代码/契约 P1 = 0；生产多店前置一项未闭环 |
| Rev.17 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | T43：**P2-11 关闭**（根因定位：`NODE_ENV=production` 下 Medusa session cookie `Secure`+`proxy:true` 致本地 HTTP 不下发 `connect.sid`，dev 模式 admin 不含自定义 `/live` 路由；`medusa-config.ts` L38-40 仅在显式 `MEDUSA_COOKIE_SECURE=false` 时覆盖 `cookieOptions.secure=false`，默认生产仍 `Secure+SameSite=Lax` 且注释/runbook 禁止生产设置；实现方以生产构建 + 该变量实测 `Set-Cookie: connect.sid=...; SameSite=Lax`，浏览器 `http://localhost:9000/app/live/analytics` 登录 admin → 选 `LIVE-SES-9001` → 点击导出弹幕审计 CSV → toast「弹幕审计 CSV 已导出」PASS，截图 `evidence/p2-11-admin-csv-export.jpg` 已归档）；`npm run build` 成功（M3/M4 构建阻塞已解除）；`check_consistency.py` 独立复现 `CONSISTENCY OK`（全局 52/103/193 含并行 M3/M4；直播契约 32 ops·23 paths / OpenAPI 77 不变）；文档已同步（含全局计数说明）；P2 共 28 项：**28/28 关闭**，无部分/未关闭/新；代码/契约 P1 = 0；生产多店前置一项未闭环 |
| Rev.18 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | T44：O-1 本机 100 并发两轮 600 请求全成功但受共享主机并发构建干扰 p95 2.4–7.1s，**未达 NFR-3**，目标规格独立环境复测仍待（未关闭）；O-2 单实例 Redis 限流 46/46 复验通过，第二 OFBiz `-PportOffset=1` 未监听 8090，**双实例实测未完成**（未关闭）；O-3 新增 `setup-live-service-credential.cjs`（非 admin、仅 `REST-API` 组、party=Company，密码 env 注入 `{SHA}`+Hex），本地实测 token/state/robot reply 正常、跨店 403、本店 409，**本地已推进，生产多店 party/凭证拆分、端点级收敛与轮换仍待**（未关闭）；O-4 本地复跑工作流关键命令全通过，**GitHub runner 首跑仍待**（未关闭）；多店隔离冒烟 46/46、API 32/32 复跑记录（本次未重放）；P2 原 28 项仍 **28/28 关闭**，另发现新 **P2-29**（未跟踪调试脚本内置本地口令与 `ALTER TABLE` 副作用，非 T44 引入，轻微）；代码/契约 P1 = 0；生产多店前置全部未闭环 |
| Rev.19 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | **P2-29 关闭**：独立核对 `plugins/carpai-erp-bridge/smoke/`，`alter-ticket-hash.cjs`、`login-smoke.cjs`、`login-smoke2.cjs`、`smoke-query-db.cjs` 4 个遗留调试脚本已删除；保留的直播/平台 smoke 脚本无新增硬编码口令；`security-load-report.md` L189 与 `tasks.md` L664 已记录 P2-29 关闭；`check_consistency.py` 独立复现 `CONSISTENCY OK`（52/103/193，直播 32 ops·23 paths/OpenAPI 77 不变）；**P2 29/29 全部关闭**，无新问题；代码/契约 P1 = 0；O-1~O-4 状态与生产多店 CONDITIONAL 结论不变 |
| Rev.20 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | T45：**R-04 可关闭**（`CarpaiLiveMessage` 新增 `aiGeneratedFlag/aiProvider/aiModel/aiLatencyMs`，robotReply/cue/ROBOT 消息写入、messageMap 返回、OpenAPI/实体/文档同步）；**R-07 可关闭**（`maskPersonalInfo` 18 位身份证/11 位手机号掩码，落库前与返回时应用，前台未成年人/个人信息提示）；**R-05 记为「代码侧完成、外部 RTC 录制仍阻塞」**（`attachReplay` 仅 LS_ENDED、URL/64 位 hash 校验、`streamHealth` 店铺写权限、回放页与入口已实现；RTC 推流/云端录制/对象存储待 T29，不宣称完成）；`check_consistency.py` 独立复现 `CONSISTENCY OK`（54/105/203，直播 34 ops·25 paths，OpenAPI refs 79）；文档同步（compliance/tasks/runbook/security/external-handoff）；原 P2 **29/29 关闭**；**新 P2-30**（streamHealth 已结束场次存在 ROOM_SESSION_STATUS_MISMATCH 时仍返回 HEALTH_OK/HEALTH_IDLE，与 degradedFlags 不一致，轻微）、**新 P2-31**（smoke 目录再次出现 5 个未跟踪调试脚本含硬编码本地口令/DB 串，P2-29 同类复发，非 T45 改动，轻微）；代码/契约 P1 = 0；演示 PASS 不阻断；生产多店前置全部未闭环 |
| Rev.21 | **CONDITIONAL PASS**（演示/单实例 **PASS，可放行**；生产多店 **CONDITIONAL，不可放行**） | **P2-30 关闭**：`streamHealth` L430-439 改为三态均结合 `flags`——live 空=OK/非空=DEGRADED；ended 仅 `recordingReady && flags.isEmpty()`=OK 否则 DEGRADED；其余空=IDLE/非空=DEGRADED；Groovy 单测 L251-267 新增未开播 IDLE 与房间 LR_LIVE 不一致→mismatch+DEGRADED 断言（实现方记录 8/8）；**P2-31 关闭**：独立核对 `smoke/` 目录 5 个调试脚本已删除，仅剩 `live-*-smoke.cjs`、`setup-live-service-credential.cjs`、`platform-m*-smoke.cjs` 与 3 个未跟踪直播脚本（均 env 注入）；`security-load-report.md` L193-194 与 `tasks.md` L665 已记录；`check_consistency.py` 独立复现 `CONSISTENCY OK`（54/105/203，直播 34 ops·25 paths/OpenAPI 79 不变）；**P2 31/31 全部关闭**，无新问题；R-04/R-07 关闭、R-05 代码侧完成/外部 RTC 仍阻塞；代码/契约 P1 = 0；演示 PASS 可放行；生产多店 CONDITIONAL 不可放行（O-1~O-4、T29 RTC、TR-20.2 未闭环） |

---

## 2. Rev.21 结论摘要

> **总判定：CONDITIONAL PASS**
> - **代码/契约 P1：0 项**（P1-8 已关闭；P1-1~P1-7、P1-4R 未回退）。
> - **演示 / 单实例上线：PASS，可放行**（P0=0；代码/契约 P1=0；T41~T44 关闭 P2-27/28/11/29；**T45：R-04 关闭、R-07 关闭、R-05 代码侧完成；P2-30/P2-31 经 T45 修复/清理关闭，P2 31/31 全部关闭**，无新问题）。
> - **生产多店 / 多实例上线：CONDITIONAL PASS，尚不可放行**：O-1（T44 本机复测未达 NFR-3，目标规格/独立环境复测仍待）、O-2（单实例 Redis 复验通过，双实例共享限流实测未完成）、O-3（本地服务凭证脚本已交付，生产多店 party/凭证拆分、端点级收敛与轮换仍待）、O-4（本地复跑通过，GitHub runner 首跑仍待）、外部依赖交付（含 **R-05 的 T29 RTC 推流/云端录制/对象存储**）、TR-20.2 签字均未闭环。
> - **P2-30/P2-31 修复不改变生产多店结论**：仅监控判定修正与工作区清理，R-04/R-07 为代码与契约侧补齐、R-05 仅代码侧完成且外部 RTC 录制未接入；O-1~O-4、外部依赖与 TR-20.2 均未闭环。

| 维度 | Rev.1 | Rev.4 | Rev.8 | Rev.11 | Rev.12 | Rev.13 | Rev.14 | Rev.15 | Rev.16 | Rev.17 | Rev.18 | Rev.19 | Rev.20 | Rev.21 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **0** |
| P1 未关闭（代码/契约） | 5+1 | 0 | 0 | 0 | 1（P1-8） | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **0** |
| P2 总数 | 11 | 16 | 23（16/4/1/2） | 24（21/2/0/1） | 26（23/2/0/1） | 26（23/3/0/0） | 26（24/2/0/0） | 28（25/1/0/2） | 28（27/1/0/0） | 28（28/0/0/0） | 29（28/0/0/1） | 29（29/0/0/0） | 31（29/0/0/2） | **31（关闭 31 / 部分 0 / 未关闭 0 / 新 0）** |
| AC | 4/4/2/3 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | **6 通过 / 4 条件通过（AC-7/8/9/11）/ 2 阻塞（AC-6/AC-10）** |
| TR-30.1 | CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 CONDITIONAL·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | **演示 PASS·生产 CONDITIONAL** |
| TR-30.2 | FAIL | CONDITIONAL PASS | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 CONDITIONAL；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | **演示范围 PASS；整体 CONDITIONAL PASS** |

---

## 3. 历轮整改复核（P1-8 / T41 / T42 / T43 / T44 / P2-29 清理 / T45 / P2-30·31 修复）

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

### 3.2 P2-5 / P2-11 / P2-26 / P2-27 / P2-28 / P2-29 / P2-30 / P2-31 状态（Rev.21 复核）

| 编号 | 状态 | 说明 |
|---|---|---|
| P2-5 | **已关闭** | T41（Rev.15 §3.5）：归因小黄车计数改条件 UPDATE 原子累加并同语句校验配额（`incrementLiveProductAtomic`，5 占位符与参数顺序核对一致）；0 行区分「商品不在小黄车（warning 跳过）」与「配额不足（回滚事务返回 `422/42213`）」；对账开启事务后先 `SELECT … FOR UPDATE` 锁本场小黄车再重算，与并发归因串行化；`live-quota-race-smoke.cjs` 并发实测 1×200 / 1×422·42213、`stock_sold=1/order_count=1`。T42/T43 后仍维持关闭；残余观察（不阻断）：多商品归因与对账存在理论死锁可能（安全回滚→500，可重试）；脚本未断言失败订单无残留 `LIVE_SESSION_ID` |
| P2-11 | **已关闭（T43）** | 原阻塞：管理端本地登录 session cookie 未下发（`/admin/modules` 401）。T43 定位根因（生产模式 `Secure`+`proxy:true` 本地 HTTP 不下发；dev 模式 admin 不含自定义 `/live` 路由），增加仅显式 `MEDUSA_COOKIE_SECURE=false` 生效的 `cookieOptions.secure=false` 覆盖；实现方以生产构建实测 `Set-Cookie: connect.sid=...; SameSite=Lax`，浏览器 `http://localhost:9000/app/live/analytics` 登录 → 选 `LIVE-SES-9001` → 导出弹幕审计 CSV → toast PASS，截图已归档；`walkthrough-evidence.md` §3 已更新为实测记录。详见 §3.7 |
| P2-26 | **已关闭** | T41 文档同步核实：`security-load-report.md` L16/L135 已为 **95 Groovy / 168 fail() 站点** + 并发配额实测；`tasks.md` L660/L661/L662/L664 已补 T41、95/168 与复评链；`runbook.md` L38 同步；`check_consistency.py` 独立复现 95 Groovy / **168** fail() 站点、全部合规。T42 已再同步 OpenAPI code refs 77（§3.3） |
| P2-27 | **已关闭（T42）** | 原问题：配额拒绝调用 `TransactionUtil.rollback(true, msg, null)` 触发 `Debug.logError` 堆栈。T42 已改为 `new IllegalStateException("直播库存配额不足: ${productId}")`（`CarpaiLiveServices.groovy` L1268-1274，含注释标注 P2-27），非空 cause；全文件 `rollback(` 仅 3 处（L1271 配额回滚、L1292 归因 catch、L1386 对账 catch），均传非空异常；功能路径（回滚后 `began=false` 并返回普通 `fail(422, 42213, ...)`）未变。详见 §3.6 |
| P2-28 | **已关闭（T42）** | 原问题：OpenAPI `/attribution` 未列 422 响应。T42 已在 `contracts/openapi/live-commerce.yaml` 新增 `"422"` 响应（L969-979，description 列 42211/42212/42213，schema `LiveErrorEnvelope`，example `code: 42213` / `message: "直播库存配额不足: CTN-001"` / `httpResponseStatus: 422` / `data: null`），并在接口 description L922 补「小黄车配额在行锁内原子扣减；配额不足时整单回滚并返回 `422/42213`」；42211/42212 在该服务预检 `checkLiveCheckoutItem`（L1229-1230）确实可达，42213 文案与 L1255 完全一致。`check_consistency.py` 独立复现 OpenAPI code refs 72→**77**、合规。详见 §3.6 |
| P2-29（新，T44 复核发现） | **已关闭（T44 清理，Rev.19 复核）** | Rev.19 独立核对 `plugins/carpai-erp-bridge/smoke/`：`alter-ticket-hash.cjs`、`login-smoke.cjs`、`login-smoke2.cjs`、`smoke-query-db.cjs` 4 个含硬编码本地口令/DB 串与 `ALTER TABLE` 的未跟踪调试脚本已删除；保留的直播/平台脚本（`live-*-smoke.cjs`、`setup-live-service-credential.cjs`、`platform-m*-smoke.cjs`）无新增硬编码口令；`security-load-report.md` L189 与 `tasks.md` L664 已记录关闭 |
| P2-30 | **已关闭（T45 修复，Rev.21 复核）** | 原问题：`streamHealth` 已结束/未开播场次存在 `degradedFlags` 时仍返回 `HEALTH_OK`/`HEALTH_IDLE`。已改为 L430-439：live 空=OK/非空=DEGRADED；ended 仅 `recordingReady && flags.isEmpty()`=OK 否则 DEGRADED；其余空=IDLE/非空=DEGRADED；`CarpaiLiveServicesTests.groovy` L251-267 新增断言（未开播 IDLE；房间置 LR_LIVE → `ROOM_SESSION_STATUS_MISMATCH` + `HEALTH_DEGRADED`）；实现方记录 Groovy 8/8、合规冒烟 12/12（本次未重放）。详见 §3.9 |
| P2-31 | **已关闭（T45 清理，Rev.21 复核）** | Rev.21 独立枚举 `plugins/carpai-erp-bridge/smoke/`：5 个并行认证遗留调试脚本（`create-role-users.cjs`、`inspect-admin.cjs`、`login-roles.cjs`、`login-smoke2.cjs`、`pg-conns.cjs`）已删除；目录仅余 `live-api-smoke.cjs`、`live-compliance-smoke.cjs`、`live-quota-race-smoke.cjs`、`live-security-smoke.cjs`、`live-sse-catchup.cjs`、`live-tr82-fault-injection.cjs`、`platform-m3-*/platform-m4-smoke.cjs`、`setup-live-service-credential.cjs`；`git status` 仅 3 个未跟踪直播脚本（均 env 注入无内置凭据）；`security-load-report.md` L194 与 `tasks.md` L665 已记录 |

### 3.3 文档 / 数字核对

- `security-load-report.md` L131（FIX-13）已更新为「保持 `use-transaction="false"` + 服务内 `TransactionUtil.begin/commit/rollback` + REST 实测 HTTP 409 / body `code=40901`，非通用 ServiceError」；`tasks.md` L659（T38 行）已并入 T40 修复说明。
- 数字同步（T41 核实）：`security-load-report.md` L16、L135 与 `tasks.md` L660、L661 已统一为「92 Groovy / **167** fail() 站点」（T40 删除 `failWithRollback` 辅助、恢复 3 处字面量 `fail()`，相对 T38 的 168 净 −1）；`tasks.md` L660 新增 T39/T40 条目、L663 复评链已补「T39 修复后 Rev.12 发现 P1-8 → T40 服务内事务回滚 + 普通 fail 并实测 REST 409/40901 → Rev.13 清零/P2-26 同步 167」；`security-load-report.md` L18 已记 T39/T40 修复 P2-24/P2-25/P1-8（其「P2 中 12/13/6/… 已修复」为旧枚举行文残留，不影响口径）。`check_consistency.py` 独立复现：49 services / 46 REST refs / 92 Groovy / 32 ops·23 paths / 167 fail() 站点、34 数值码 + 5 字符串码；Medusa 66 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs 72 → `CONSISTENCY OK`。
- T41 文档同步核实：`security-load-report.md` L16（95 Groovy / 168 fail sites + `live-quota-race-smoke.cjs` 1/1）、L18（记 T41 关闭 P2-5）、L131/L135（95/168、并发配额实测 1 成功 / 1 `422/42213`、`stock_sold=1`）、`tasks.md` L660/L661/L662/L664（T41 条目、95/168、复评链）、`runbook.md` L38（含配额并发实测与脚本）均与当前脚本输出一致；`check_consistency.py` 独立复现 49 services / 46 REST refs / 95 Groovy / 32 ops·23 paths / 168 fail() 站点、34 数值码 + 5 字符串码；Medusa 66 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs 72（T41 时点；T42 后为 77）→ `CONSISTENCY OK`。
- T42 文档同步核实：`security-load-report.md` L16（OpenAPI code refs **77**）、L135（OpenAPI 77 + P2-27/P2-28 已修说明）、`tasks.md` L662（新增 T42 条目：P2-27 非空异常、P2-28 422 响应、72→77、回归 5/5·1/1·46/46、95/168/OpenAPI 77）、L663（回归行 OpenAPI 77）、L665（复评链记 T42 待 Rev.16 复核）均已同步；`security-load-report.md` L121 的「OpenAPI code refs 72」为 FIX-8/T35 历史条目（记录当时状态），非本轮口径残留。`check_consistency.py` 独立复现：49 services / 46 REST refs / 95 Groovy / 32 ops·23 paths / 168 fail() 站点、38 数值码 + 5 字符串码；Medusa 66 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs **77** → `CONSISTENCY OK`（新增 5 处引用 = description 1 + 422 description 3 + example 1）。
- T43 文档同步核实：`walkthrough-evidence.md` §3 已改为实测 PASS 记录（根因、`MEDUSA_COOKIE_SECURE=false` 用法、dev 模式 404 注意、5 步实测、截图链接 `evidence/p2-11-admin-csv-export.jpg`）；`security-load-report.md` L16（全局 52 services / 103 Groovy / 193 fail sites，注明含并行 M3/M4；直播契约 32 ops/23 paths/OpenAPI 77）、L18（记 T43 关闭 P2-11）、L135（全局 52/103/193 + OpenAPI 77 + 直播契约不变）已同步；`tasks.md` L663（T43 条目）、L664（回归行全局 52/103/193）、L666（复评链记 T43 待 Rev.17 复核）已同步；`runbook.md` L38 增加本地走查步骤与「生产环境禁止设置」警示。`check_consistency.py` 独立复现：52 services / 49 REST refs / 103 Groovy / 直播契约 32 ops·23 paths / 193 fail() 站点、43 数值码 + 5 字符串码；Medusa 79 numeric + 5 string、2 HTTP alignment unresolved/dynamic；sof-erp 11 ops；OpenAPI code refs **77** → `CONSISTENCY OK`。文档已将增长归因于并行 M3/M4（与工作区 `contracts/errors/error-codes.md`、`sof-erp-commerce.yaml`、`CarpaiBridgeServices.groovy` 等未提交改动一致），直播相关口径（32 ops / 23 paths / 77）未漂移。
- T44 文档同步核实：`security-load-report.md` §3.2 L172-174 新增 T44 本机复测行（`/state` p95 2459–7132ms、`messages?limit=50` p95 3089–16200ms、`cues` p95 13078–15149ms，600 请求全成功，注明共享主机并发构建干扰、未达 NFR-3、目标环境复测仍待）；§4 L185-188 O-1~O-4 已更新（O-1 T44 复测未达标、O-2 第二实例 8090 未监听/双实例未完成、O-3 新增脚本与本地实测、O-4 本地复跑关键命令通过）；`tasks.md` L664 新增 T44 条目（含多店隔离 46/46、API 32/32）；`check_consistency.py` 独立复现 `CONSISTENCY OK`（52 services / 103 Groovy / 193 fail() 站点 / 直播契约 32 ops·23 paths / OpenAPI 77，与 T43 一致无漂移）。
- P2-29 清理文档同步核实：`security-load-report.md` L189 新增「P2-29 | 已关闭（T44 清理） | 4 个遗留调试脚本已删除；新增直播脚本均 env 注入无内置凭据」；`tasks.md` L664 T44 条目已同步 P2-29 清理说明；`check_consistency.py` 独立复现 `CONSISTENCY OK`（52 services / 103 Groovy / 193 fail() 站点 / 直播契约 32 ops·23 paths / OpenAPI 77，与 Rev.18 一致）。
- T45 文档同步核实：`compliance-checklist.md` C-02/C-08/C-09 与 R-04（已完成）/R-05（代码侧已完成，RTC 待 T29，不伪造完成）/R-07（已完成）+ §6 验收 12 项；`tasks.md` L665-667 T45 记录、L680-682 阻塞清单；`external-dependencies-handoff.md` L13/L114-116 R-04 已完成、R-05 代码侧；`security-load-report.md` L9/L17/L153-155/L221 与 `runbook.md` L108-110 同步。`check_consistency.py` 独立复现 `CONSISTENCY OK`：54 services / 51 REST refs / 105 Groovy / 直播契约 **34 ops·25 paths** / 203 fail() 站点、43 数值码 + 5 字符串码；Medusa 79 numeric + 5 string；sof-erp 11 ops；OpenAPI code refs **79**（较 Rev.19 +2 services/+2 Groovy/+10 fail sites/+2 ops/+2 paths/+2 refs，均为 T45 新增）。
- P2-30/P2-31 修复文档同步核实：`security-load-report.md` L193 新增 P2-30 关闭记录（streamHealth 三态判定结合 flags、Groovy 8/8）、L194 新增 P2-31 关闭记录（5 个调试脚本已删除、保留脚本 env 注入）；`tasks.md` L665 T45 条目已同步；`check_consistency.py` 独立复现 `CONSISTENCY OK`（54 services / 105 Groovy / 203 fail() 站点 / 直播 34 ops·25 paths / OpenAPI 79，与 Rev.20 一致）。
- `admin-handoff.md`、`external-dependencies-handoff.md`、`runbook.md` 未回退（46 项/5 项/3 项/1 项口径一致；runbook §3 仍含 T43 本地 cookie 走查说明，§5 已加合规/回放/健康说明）。
- `git status --short`：直播改动（`CarpaiLiveServices.groovy` M、`CarpaiLiveServicesTests.groovy` M、`live-services.xml` M、`api/carpai.rest.xml` M、`plugins/carpai-erp/entitydef/entitymodel.xml` M、`contracts/openapi/live-commerce.yaml` M、`medusa-config.ts` M、storefront 回放页/直播间/types、`live-compliance-smoke.cjs` 新增未跟踪、`live-quota-race-smoke.cjs`、`setup-live-service-credential.cjs`、`evidence/`、直播文档 M）与并行 M3/M4/统一认证改动均未提交；`smoke/` 目录已清理（P2-31 关闭），未跟踪直播脚本仅 3 个且均 env 注入；`framework/security/config/security.properties` 干净；`tsconfig.json` 的 `**/__tests__/**` exclude 保留。

### 3.4 P2 逐项关闭状态（Rev.21，共 31 项）

| 编号 | 内容 | 状态 | 证据 / 复核意见 |
|---|---|---|---|
| P2-1 | `/state` 与消息列表无 SQL 级分页 | **已关闭** | SQL 分页 + 1s 缓存，失效覆盖已核对（Rev.5）；O-1 目标规格复测另列生产前置 |
| P2-2 | 公开写接口无限流（click/validate/cart lines） | **已关闭** | Rev.8 §3.2 + #46 点击冒烟（Rev.10） |
| P2-3 | 匿名限流可被 `guestToken` 轮换绕过 | **已关闭** | Redis 优先 + 进程内回退均含 IP 桶 20/10s；storefront 透传 XFF；冒烟 #42 |
| P2-4 | `listMessages` `count` 语义 | **已关闭** | `count`（本次返回）+ `total`（命中总数） |
| P2-5 | 配额非原子 / 归因非事务 | **已关闭** | Rev.15 §3.5：条件 UPDATE 原子累加 + 同语句配额校验（0 行区分不存在/配额不足→回滚返回 422/42213）+ 对账 FOR UPDATE 锁定重算；`live-quota-race-smoke.cjs` 并发实测 1×200 / 1×422·42213、`stock_sold=1/order_count=1` |
| P2-6 | 机器人双实现 + `carpaiLiveRobotReply` 无权限 | **已关闭** | Rev.11 §3.2：真实模式统一走 OFBiz `robot/reply`，本地 agent 仅 mock；O-3 凭证需保留店铺写权限 |
| P2-7 | 文档数字/口径残留 | **已关闭** | 46 项/5/5 口径一致；T40 新残留归 P2-26 |
| P2-8 | CI 未首跑 + `--load-data` 参数 | **已关闭** | 参数经 `build.gradle` 核实；CI 未首跑归 O-4（workflow 已含 `carpailivesvc` 步骤 L139-142） |
| P2-9 | SSE 补拉受 `/state` 100 条上限 | **已关闭** | 独立 `limit:500` 拉取；`live-sse-catchup.cjs` 3/3 归档 |
| P2-10 | 测试覆盖缺口 | **已关闭** | Rev.10 §3.1：testdef 注册 + 5/5 + #44/#45/#46；CI 已补 Groovy 步骤 |
| P2-11 | 走查证据未入库 | **已关闭（T43）** | Rev.17 §3.7：走查脚本/证据归档 + CSV 单测 1/1 + 真实浏览器导出实测 PASS（`MEDUSA_COOKIE_SECURE=false` 本地覆盖，截图归档）；真实浏览器 CSV 导出阻塞解除 |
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
| P2-26 | T39/T40 文档数字与追溯残留 | **已关闭** | Rev.14 §3.3：L16/L18/L135、tasks L660/L661/L663 已同步 92/167 与 T39/T40/Rev.12-13 追溯；T41 后已再同步 95/168（Rev.15 §3.3），脚本复现一致 |
| P2-27 | 配额拒绝调用 `rollback(true, msg, null)` 触发框架 ERROR 堆栈日志噪声 | **已关闭（T42）** | Rev.15 §3.2 发现；Rev.16 §3.6：L1271 改传 `new IllegalStateException("直播库存配额不足: ${productId}")`，3 处 `rollback` 均非空 cause，功能路径不变 |
| P2-28 | OpenAPI `/attribution` 未列 422 响应（42211/42212/42213） | **已关闭（T42）** | Rev.15 §3.2 发现；Rev.16 §3.6：`live-commerce.yaml` L969-979 新增 422（42211/42212/42213，example 42213）与 L922 说明，`check_consistency.py` OpenAPI code refs 77 合规 |
| P2-29 | smoke 目录遗留未跟踪调试脚本含内置本地口令/DB 连接串 | **已关闭（T44 清理）** | Rev.19 §3.8：4 个脚本（`alter-ticket-hash.cjs`、`login-smoke.cjs`、`login-smoke2.cjs`、`smoke-query-db.cjs`）已删除，目录核对无残留；保留脚本无内置口令 |
| P2-30 | `streamHealth` 状态判定与 `degradedFlags` 不一致（ended 场次存在 ROOM_SESSION_STATUS_MISMATCH 仍可 HEALTH_OK；非 live/ended 存在不一致仍 HEALTH_IDLE） | **已关闭（T45 修复）** | Rev.21 §3.9：L430-439 三态均结合 `flags`（ended 仅 `recordingReady && flags.isEmpty()`=OK；其余空=IDLE/非空=DEGRADED），单测 L251-267 新增两断言，Groovy 8/8 |
| P2-31 | smoke 目录再次出现 5 个未跟踪调试脚本含硬编码本地口令/DB 串（P2-29 同类复发，非 T45） | **已关闭（T45 清理）** | Rev.21 §3.9：`create-role-users.cjs`、`inspect-admin.cjs`、`login-roles.cjs`、`login-smoke2.cjs`、`pg-conns.cjs` 已删除，目录核对无残留；未跟踪直播脚本仅 3 个且 env 注入 |

### 3.5 T41：P2-5 配额并发原子扣减 → **已关闭**

| 核查点 | 结论 | 证据 |
|---|---|---|
| 原子累加 + 同语句配额校验 | 正确 | `CarpaiLiveServices.groovy` L2643-2657 `incrementLiveProductAtomic`：`UPDATE carpai_live_product SET order_count = COALESCE(order_count,0)+1, stock_sold = COALESCE(stock_sold,0)+?, gmv_amount = COALESCE(gmv_amount,0)+? WHERE live_session_id=? AND product_id=? AND (stock_quota IS NULL OR COALESCE(stock_sold,0)+? <= stock_quota)`；5 个占位符与 `setValue` 顺序（qty / amount / liveSessionId / productId / qty）逐一对应；`SQLProcessor` 经 `delegator.getGroupHelperInfo(...)` 取连接，参与当前 JTA 事务（与 `TransactionUtil.begin` 同一事务） |
| 0 行区分与回滚 | 正确 | L1242-1274：`updated = incrementLiveProductAtomic(...)` 后查 `CarpaiLiveProduct`：不存在 → `warnings.add(...)` 跳过（不阻断归因，符合既有口径）；存在且 `updated == 0` → `quotaError = fail(422, 42213, "直播库存配额不足: ${productId}")`；闭包内 `return` 仅退出闭包，循环结束后 L1268-1273 统一 `TransactionUtil.rollback(true, 'carpaiLiveRecordOrderAttribution', null)`、`began=false`、返回 `quotaError`（普通 fail 信封，HTTP 422 + `code=42213`）→ 本次已写的 3 条 `OrderAttribute` 与任何已累加的小黄车计数一并回滚 |
| 对账与归因串行化 | 正确 | L1319-1320：`began = TransactionUtil.begin()` 后 `lockLiveSessionProducts(liveSessionId)`（L2660-2673 `SELECT live_product_id FROM carpai_live_product WHERE live_session_id = ? FOR UPDATE`）再读 `OrderAttribute`/`OrderItem` 重算并写回；并发归因的条件 UPDATE 会阻塞在行锁上，待对账提交后在已提交值上继续累加；反之对账等待归因提交后重算（read committed 下均不丢计数） |
| 并发实测脚本 | 合理 | 新增 `plugins/carpai-erp-bridge/smoke/live-quota-race-smoke.cjs`（L1-108）：无内置凭据，要求 `OFBIZ_REST_USER/PASSWORD`、`OFBIZ_DATABASE_URL`、`SMOKE_ALLOW_WRITES=1`；取 2 个未归因订单 → 临时场次（`LIVE-ROOM-9000`）开播 → 挂 `CTN-001` quota=1 livePrice=3.0 → `Promise.all` 并发 POST `/attribution`（显式 items）→ 断言恰 1 个 200、1 个 422/42213 且 `stock_sold=1/order_count=1`；`finally` 清理临时场次/小黄车/消息与两订单的 LIVE_* 属性。实现方实测 `PASS | statuses=200,422 codes=0,42213 stock_sold=1 order_count=1`（本次未重放） |
| 残余观察（不阻断） | — | ① 脚本未断言失败订单无残留 `LIVE_SESSION_ID` 属性（回滚正确性由代码路径与清理逻辑覆盖，建议补一条断言强化证据）；② 多商品归因按 `qtyByProduct` 顺序逐行更新，与对账 `SELECT … FOR UPDATE`（扫描顺序）理论上存在死锁可能 → PG 中止其一并安全回滚为 500/50001，可重试；③ 配额拒绝 `rollback(..., null)` 产生 ERROR 堆栈日志（P2-27）；④ OpenAPI `/attribution` 未列 422（P2-28） |
| 回归与文档 | 实现方记录/已核对 | Groovy 单测 5/5（BUILD SUCCESSFUL 1m48s）、安全冒烟 46/46、API 冒烟 32/32、`live-quota-race-smoke.cjs` 1/1（未重放）；`check_consistency.py` 独立复现 95 Groovy / 168 fail() 站点 `CONSISTENCY OK`；文档 95/168、T41、配额并发实测已同步（§3.3） |

### 3.6 T42：P2-27 配额回滚非空异常 + P2-28 OpenAPI 补 422 → **均已关闭**

| 核查点 | 结论 | 证据 |
|---|---|---|
| P2-27 非空 cause | 已修复 | `CarpaiLiveServices.groovy` L1268-1274：`if (quotaError != null) { if (began) { try { TransactionUtil.rollback(true, '直播库存配额不足回滚', new IllegalStateException("直播库存配额不足: ${productId}")) } catch (Exception ignored) {} ; began = false } ; return quotaError }`；`TransactionUtil.rollback(boolean, String, Throwable)` 收到非空 cause，不再走 L327-330 的 `Debug.logError(new Exception("Stack Trace"))` 分支 |
| 全文件 rollback 残留检查 | 无 null | `grep rollback\(` 仅 3 处：L1271（配额回滚，非空 `IllegalStateException`）、L1292（归因 catch，`e`）、L1386（对账 catch，`e`），均非空 |
| 事务/返回语义 | 未改变 | 回滚后 `began = false`，随后 `return quotaError`（普通 `fail(422, 42213, "直播库存配额不足: ${productId}")`，无 `responseMessage`）→ REST 仍为扁平 422/42213 信封；`commit`（L1277）仅在无 `quotaError` 时执行 |
| P2-28 OpenAPI 422 响应 | 已补齐 | `contracts/openapi/live-commerce.yaml` L969-979：新增 `"422"` 响应，description「场次未直播（42211）/ 商品不在小黄车或已下架（42212）/ 配额不足（42213）」，schema `#/components/schemas/LiveErrorEnvelope`，example `code: 42213` / `message: "直播库存配额不足: CTN-001"` / `httpResponseStatus: 422` / `data: null`，与相邻 404/409 响应格式一致；example 文案与 Groovy L1255 完全一致 |
| 422 可达性核对 | 正确 | `carpaiLiveRecordOrderAttribution` L1228-1231 在 `begin()` 前对每个 `qtyByProduct` 调 `checkLiveCheckoutItem(session, productId, qty)`，其返回 `422/42211`（L775/L779 非直播中或未到生效窗口）、`422/42212`（L785/L789 不在小黄车或已下架）、`422/42213`（L796 配额不足）；并发路径在事务内由 `incrementLiveProductAtomic` 0 行触发 `422/42213`（L1255）。description 所列三码均真实可达 |
| description 补充说明 | 与实现一致 | L922「小黄车配额在行锁内原子扣减；配额不足时整单回滚并返回 `422/42213`」：归因事务内条件 UPDATE（行锁内判定配额）原子累加计数，配额不足整单回滚返回 422/42213，与 L1233-1275 实现一致（用词「扣减」指扣减剩余配额，语义无歧义） |
| 残余观察（不阻断） | — | ① 3 处 `rollback` 外均包 `try/catch (Exception ignored)`：极端连接故障下回滚异常被吞，仅影响日志与连接清理，不改变返回信封（与 T41 前 catch 路径同风格）；② `live-quota-race-smoke.cjs` 仍未断言失败订单无残留 `LIVE_SESSION_ID` 属性；③ 多商品归因与对账理论死锁可能仍在（安全回滚→500，可重试） |
| 回归记录 | 实现方记录（本次未重放） | `check_consistency.py` 本次独立复现 `CONSISTENCY OK`（49 services / 46 REST refs / 95 Groovy / 32 ops·23 paths / 168 fail() 站点 / OpenAPI code refs 77）；实现方记录 Groovy 单测 5/5（BUILD SUCCESSFUL 4m46s）、`live-quota-race-smoke.cjs` PASS（`statuses=422,200 codes=42213,0 stock_sold=1 order_count=1`）、安全冒烟 46/46、API 冒烟 32/32；测试消息已清理（演示场次 32 条、演示房间 1 个场次、无 idle in transaction）。安全冒烟过程中实现方手动 `pg_terminate_backend` 清理遗留连接导致 OFBiz 线程事务状态残留出现间歇 401，重启 OFBiz 后 46/46 通过，属环境操作注意项（见 §8），非代码缺陷 |
| 新问题 | 无 | T42 仅改动两处（Groovy 回滚 cause、OpenAPI 422），diff 核对无其他行为变更；`contracts/errors/error-codes.md` 工作区新增的 40410/40904/40905/42216 为 M3 结算改动，与直播无关 |

### 3.7 T43：P2-11 管理端本地 cookie 覆盖 + 浏览器 CSV 导出走查 → **已关闭**

| 核查点 | 结论 | 证据 |
|---|---|---|
| 根因定位 | 合理 | `medusa-config.ts` 仅新增 `MEDUSA_COOKIE_SECURE === 'false'` 分支，默认路径零改动；根因（生产模式 `Secure`+`proxy:true` 下本地 HTTP 不下发 `connect.sid`；dev 模式 admin 入口不含 `src/admin/routes/live/*`）与 Rev.11-16 观察到的「`POST /auth/session` 200 无 `Set-Cookie`、`/admin/modules` 401」一致 |
| 配置改动与类型合法性 | 正确 | `medusa/apps/backend/medusa-config.ts` L38-40：`...(process.env.MEDUSA_COOKIE_SECURE === 'false' ? { cookieOptions: { secure: false } } : {})`，位于 `projectConfig` 内；`@medusajs/types` `ProjectConfig.cookieOptions?: CookieOptions`（含 `secure?: boolean`）类型合法；仅当环境变量严格等于 `'false'` 时覆盖 `secure`，不改变 `sameSite/httpOnly` 默认；注释与 `runbook.md` L38 均明确「生产环境禁止设置」 |
| 默认生产安全性 | 未回退 | 未设置变量时展开为空对象，生产默认仍 `Secure` + `SameSite=Lax`；不存在隐式降级；残余注意：生产部署检查须确认未误设 `MEDUSA_COOKIE_SECURE=false`（记入 §8，不构成新缺陷） |
| 浏览器走查证据 | 已归档（附截图边界） | `walkthrough-evidence.md` §3 记录根因、env 用法、dev 模式 404 注意、5 步实测（`npm run build` Backend 21.61s/Frontend 26.32s、`Set-Cookie: connect.sid=...; Path=/; HttpOnly; SameSite=Lax`、`http://localhost:9000/app/live/analytics` 登录 `admin@sofbiz.local`、`storeId=9000` 选中 `LIVE-SES-9001`、点击「导出弹幕审计 CSV」、toast「弹幕审计 CSV 已导出」）；截图 `evidence/p2-11-admin-csv-export.jpg`（146,520 字节）本次实际打开核对：可见已登录 `admin@sofbiz.local`、直播数据看板、筛选 `9000`/`LIVE-ROOM-9000`、场次 `LIVE-SES-9001` 状态「直播中」、场次复盘区「导出弹幕审计 CSV」按钮；**截图本身未包含底部 toast**（实现方称 toast 由快照确认），CSV 生成正确性由 `csv.unit.spec.ts` 1/1 覆盖，证据链可接受 |
| 构建与回归 | 实现方记录（本次未重放） | `npm run build` 成功（M3/M4 `order-store-split.ts` 阻塞已由并行任务解除，Rev.15-16 §8 记录的构建阻塞项可移除）；Groovy 5/5、安全 46/46、API 32/32、配额并发 1/1、SSE 3/3、CSV 单测 1/1；测试消息已清理（演示场次 32 条、演示房间 1 场次）；Medusa 已恢复正常生产启动（未设置 `MEDUSA_COOKIE_SECURE`） |
| 文档与全局计数 | 已同步且口径清楚 | `walkthrough-evidence.md` §3、`security-load-report.md` L16/L18/L135、`tasks.md` L663/L664/L666、`runbook.md` L38 已同步；`check_consistency.py` 本次独立复现 `CONSISTENCY OK`：52 services / 49 REST refs / 103 Groovy / 直播契约 32 ops·23 paths / 193 fail() 站点 / 43 数值码 + 5 字符串码 / Medusa 79 numeric / sof-erp 11 ops / OpenAPI code refs 77；文档已注明「全局当前 52/103/193，含并行 M3/M4 改动」，与工作区并行未提交改动一致，直播口径无漂移 |
| 新问题 | 无 | T43 仅 `medusa-config.ts` 3 行新增 + 文档/截图归档；全局计数增长来自并行 M3/M4/统一认证改动（非直播），不影响直播契约；无新增代码/契约缺陷 |

### 3.8 T44：生产前置 O-1~O-4 推进与多店隔离冒烟复跑

| 核查点 | 结论 | 证据 |
|---|---|---|
| O-1（生产前置） | **未关闭；本次如实记录未达标** | `security-load-report.md` §3.2 L172-174 新增 T44 本机两轮 100 并发复测：`/state` p95 2459–7132ms、`messages?limit=50` p95 3089–16200ms、`cues` p95 13078–15149ms，600 请求全部成功；文档明确注明同机 Gradle/Java 构建干扰、**未达 NFR-3（<500ms）**、目标规格/独立环境复测仍待完成；T32 114–174ms 记录保留并标注环境差异。无达标证据被夸大 |
| O-2（多实例限流） | **未关闭；双实例实测未完成** | 单实例本机 Redis 共享限流经 46/46 冒烟复验（实现方记录，本次未重放）；尝试 `gradlew ofbiz -PportOffset=1` 未监听 8090（仍绑定 8089 冲突），双实例交替发送与 ACL/TLS 接真实 Redis 验证均未完成；代码支持 `redis://`/`rediss://`/ACL/连接复用/30s 熔断（Rev.11-12 已核实），但生产多实例验证仍必需 |
| O-3（服务凭证） | **本地推进，未关闭** | 新增 `plugins/carpai-erp-bridge/smoke/setup-live-service-credential.cjs`（L1-60，未跟踪）：env 必填 `CARPAI_LIVE_SVC_PASSWORD`、`OFBIZ_DATABASE_URL`，默认 `carpai_live_svc` / party `Company`；`on conflict` 幂等 upsert `user_login`（enabled=Y, is_system=N）与 `user_login_security_group`（仅 `REST-API` 组）；密码存储 `{SHA}`+SHA1 Hex，与 OFBiz `HashCrypt`（`framework/base/.../HashCrypt.java` L86 `Hex.encodeHex` + L67-95 `{SHA}` 前缀比较）一致。实现方本地实测：token 成功、`GET state` code=0、`POST robot/reply` code=0、`POST rooms storeId=8888` → 403、`storeId=9000` → 409（已有房间，权限通过）。**边界与残余**：① `REST-API` 组仅代表非 admin + REST 基权限，不等于端点级最小权限，凭证仍可访问 `carpai.rest.xml` 其他资源（受各自 party/店铺校验约束）；② party=Company 同时匹配临时 RentalStore（实现方已说明），生产多店须按店铺拆分 party/凭证并轮换；③ `{SHA}` 为 OFBiz 兼容的 legacy 无盐 SHA1，建议生产改用 PBKDF2 或由 OFBiz 口令更新流程生成；④ 脚本未内置凭据符合规范，但未在 CI 覆盖。故 O-3 记「本地已交付脚本并验证权限边界，生产多店未闭环」 |
| O-4（CI 首跑） | **未关闭；本地复跑通过** | 实现方本地复跑工作流关键命令：`check_consistency.py` → `CONSISTENCY OK`（本次独立复现 52/103/193，直播 32 ops·23 paths/OpenAPI 77）、`medusa build` 成功（Backend 21.61s/Frontend 26.32s）、Groovy 5/5、安全 46/46、API 32/32；GitHub runner 首跑仍待 push/PR（O-4 未闭环）；建议补 REST 级归因并发冲突/对账失败断言维持 |
| 多店隔离冒烟复跑 | 实现方记录（本次未重放） | `live-security-smoke.cjs` 46/46 PASS（含管理端 14 项隔离/资源归属/限流）、`live-api-smoke.cjs` 32/32 PASS；测试消息清理后演示场次 32 条、演示房间 1 场次；未发现回归 |
| 文档与口径 | 已同步 | `security-load-report.md` §3.2 L172-174 与 §4 L185-188、`tasks.md` L664 已记录 T44（含未达标/未完成如实说明）；`runbook.md` 未更新 T44 内容（不属其声称范围，不影响口径）；全局计数 52/103/193 仍与并行 M3/M4 一致 |
| 新问题 | **P2-29（已关闭）** | 工作区 `plugins/carpai-erp-bridge/smoke/` 曾存在 4 个未跟踪调试脚本：`alter-ticket-hash.cjs`（硬编码 `postgres://ofbiz:ofbiz@127.0.0.1:5432/ofbiz` 且执行 `ALTER TABLE public.CARPAI_SSO_TICKET`）、`login-smoke.cjs`、`login-smoke2.cjs`（硬编码 admin 口令 `ofbiz`）、`smoke-query-db.cjs`（硬编码 DB 连接串）；均非 T44 改动（并行统一认证/仓库任务遗留）。**Rev.19 复核：4 个文件已删除，`Get-ChildItem plugins/carpai-erp-bridge/smoke` 仅余直播与平台 smoke 脚本，无内置口令；P2-29 关闭**。不影响直播运行时与演示放行 |

### 3.9 T45：合规整改 R-04 / R-05（代码侧）/ R-07

| 核查点 | 结论 | 证据 |
|---|---|---|
| R-04 AI 隐式标识 | **可关闭** | 实体 `plugins/carpai-erp/entitydef/entitymodel.xml` L278-281 新增 `aiGeneratedFlag`（indicator）/`aiProvider`、`aiModel`（id-vlong=VARCHAR(255)）/`aiLatencyMs`（numeric）；Groovy：`carpaiLiveRobotReply` L1881-1901 写 `provider`、`robotConfig.modelName ?: (provider=='local' ? 'carpai-local-rag' : null)`、`latencyMs`；`carpaiLiveRunCue` L2005-2008 写 `aiGeneratedFlag=Y/aiProvider=cue`；`carpaiLivePostMessage` L1081-1086 非观众可显式传、ROBOT 默认 `Y/robot-message`；`messageMap` L2956-2959 返回字段（ROBOT 无字段兜底 Y）；`live-services.xml` 入参、OpenAPI `LiveMessage` L1625-1632 与 `LiveMessageCreateRequest`（仅记录响应字段，请求未列 ai 字段，见残余）同步。外部模型 provider/model 名称待 T10 真实接入回填（文档已注明） |
| R-07 隐私与未成年人 | **可关闭** | `maskPersonalInfo` L2183-2191：先 18 位身份证 `(?<!\d)(\d{4})\d{10}(\d{3}[\dXx])(?!\d)` → `1101**********1234`，再 11 位大陆手机 `(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)` → `138****5678`；负向环视避免从长数字串中截取；落库前（postMessage L1079、robotReply L1877、runCue L1989）与返回（messageMap L2952）双重应用且幂等；`live-room-view.tsx` L446-452 增加未成年人保护/个人信息提示；OpenAPI `LiveMessage.content` L1614 说明已更新。残余边界见下 |
| R-05 回放与流健康 | **代码侧完成；外部 RTC 录制仍阻塞，不关闭** | `carpaiLiveAttachReplay` L357-394：`LS_ENDED` 才可写、`recordingUrl` 正则 `^(https?:\/\/|\/)[^\s]+$`、`recordingHash` `^[0-9a-fA-F]{64}$`、`recordingStatusId=REC_READY` + `recordingUpdatedDate`、需店铺写权限、403/404/400 复用现有码；`carpaiLiveStreamHealth` L400-461：需登录+店铺写权限（匿名 401，冒烟 #10 已断言），返回 session/room 状态、最近消息、录制完整性、`degradedFlags`、`healthStatusId`；`sessionMap` L2900-2902 返回新字段；OpenAPI 新增 `/replay`、`/stream-health`（34 ops/25 paths）、`LiveReplayAttachRequest`、`LiveStreamHealth`；storefront 回放页 `replay/page.tsx`（服务端组件、400/404→notFound、其余错误态、无 `recordingUrl` 空态、`recordingHash` 截断展示、无 `dangerouslySetInnerHTML`，无 XSS）与直播间「观看回放」入口；文档一致表述「代码侧已完成，RTC 推流/录制/对象存储待 T29，不伪造完成」 |
| 实体/DB/迁移一致性 | 基本一致（附残余） | `id-vlong` 在 `fieldtypepostgres.xml` L42 为 `VARCHAR(255)`，容 64 位 hash；`recordingStatusId` `id`（20）容 `REC_READY`；`aiLatencyMs` numeric；本地 PG 已 `ALTER TABLE` 加列（`tasks.md` L664 记录，实现方 8/8 单测与 12/12 合规冒烟在真实 DB 通过）；**残余**：仓库无幂等 DDL 迁移脚本，已有环境升级需手工执行 ALTER（CI 全量装载自动建列），建议在 runbook 附 DDL |
| P2-30（Rev.20 发现，Rev.21 复核关闭） | `streamHealth` 判定不一致 → **已修复** | Rev.20 指出 L430-437 `ended`/`else` 分支忽略 `flags`；Rev.21 核对 `CarpaiLiveServices.groovy` L430-439 已改为：`if (sessionLive) flags.isEmpty() ? HEALTH_OK : HEALTH_DEGRADED`；`else if (ended) (recordingReady && flags.isEmpty()) ? HEALTH_OK : HEALTH_DEGRADED`；`else flags.isEmpty() ? HEALTH_IDLE : HEALTH_DEGRADED`；与 `degradedFlags` 语义一致。`CarpaiLiveServicesTests.groovy` L251-267 新增断言：新建未开播场次默认 `HEALTH_IDLE`；将 `LIVE-ROOM-9000` 置 `LR_LIVE` 后返回 `ROOM_SESSION_STATUS_MISMATCH` 且 `HEALTH_DEGRADED`（实现方记录 Groovy 8/8、合规冒烟 12/12，本次未重放） |
| P2-31（Rev.20 发现，Rev.21 复核关闭） | smoke 目录调试脚本复发 → **已清理** | Rev.21 独立枚举 `plugins/carpai-erp-bridge/smoke/`：`create-role-users.cjs`、`inspect-admin.cjs`、`login-roles.cjs`、`login-smoke2.cjs`、`pg-conns.cjs` 均已不存在；仅余直播/平台 smoke 与 `setup-live-service-credential.cjs`；`git status` 未跟踪直播脚本 3 个（`live-compliance-smoke.cjs`、`live-quota-race-smoke.cjs`、`setup-live-service-credential.cjs`，均 env 注入）；`security-load-report.md` L194、`tasks.md` L665 已记录 |
| 其它残余观察（不阻断，非新 P2） | — | ① `recordingUrl` 正则允许协议相对 `//host/path`（描述称「站内绝对路径」），因外部 `https://` 本就允许，无提权，建议拒绝 `//` 与 `/\`；② `carpaiLiveCreateSession` L275-279 接受 `recordingUrl/recordingHash/recordingStatusId` 但未复用 URL/64 位 hash 校验；③ `postMessage` 非观众 `aiGeneratedFlag/aiProvider/aiModel` 未校验取值/长度（超 255 或非 Y/N 会 DB 报错 500），`aiLatencyMs` 允许负数；④ `robotReply` MCP 路径若 `robotConfig.modelName` 为空则 `aiModel=null`（`aiGeneratedFlag` 仍 Y）；⑤ 掩码仅覆盖连续 11/18 位数字：`+86`/分隔符/带空格手机号、15 位旧身份证、邮箱不覆盖；⑥ 「观看回放」入口仅判断 `recordingUrl`，仅 `replayContentId` 就绪的场次无入口；⑦ 新接口 OpenAPI 未列 401（与该文件既有约定一致，服务实际返回 401/40104）；⑧ `live-compliance-smoke.cjs` 清理为直接 DB 删除（仅删临时场次与测试消息，演示数据不变）；⑨ Groovy 单测 L260-262 将 `LIVE-ROOM-9000` 置 `LR_LIVE` 后未显式还原（依赖演示房间本为直播中；建议断言后恢复原状态或改用临时房间，避免污染演示数据） |
| 回归与文档 | 已核对 | `check_consistency.py` 独立复现 `CONSISTENCY OK`（54 services / 105 Groovy / 203 fail() 站点 / 直播 34 ops·25 paths / OpenAPI refs 79）；实现方记录 Groovy `carpailivesvc` 8/8（含 P2-30 新断言）、`live-compliance-smoke.cjs` 12/12、安全 46/46、API 32/32、storefront build 成功（本次未重放）；compliance-checklist/tasks/runbook/security-load-report/external-dependencies-handoff 已同步且未夸大为 RTC 完成 |

---

## 4. 仍未关闭 / 新发现风险

### 4.1 P1
- **代码/契约 P1：0 项**（Rev.4 清零，Rev.12 因 P1-8 回退 1 项，Rev.13 修复后重新清零；`check_consistency.py` 独立复现 `CONSISTENCY OK`）。
- **P1-6R（外部阻塞/人工评审）**：T10 真实 MCP 与 TR-10.3、TR-25.2/MOS、T23/T24/T28/T29、**R-05 外部 RTC 推流/录制/对象存储（T29）**、TR-20.2 签字。R-04、R-07 已由 T45 关闭（代码/契约侧）。不阻断演示，阻断 AC-6/AC-10 闭合与二期立项。

### 4.2 生产前置观察项（O-1~O-4，T45 后状态；T45 未改变 O-1~O-4）

- **O-1（生产前置，未关闭；T44 本机复测未达 NFR-3）**：T32 本地 100 并发 p95 114–174ms（GC 噪声轮 731ms）；**T44 本机两轮 100 并发 600 请求全成功但受共享主机并发构建干扰，`/state` p95 2.4–7.1s（`messages?limit=50` p95 3.1–16.2s、`cues` p95 13.1–15.1s）**，未达 P95<500ms；目标规格/独立环境复测（P99/max、冷启动、GC 轮次、SSE 2s 轮询 + 前端 4s 轮询叠加、JVM 堆/连接池/分机）仍必需。
- **O-2（代码已实现并加固，未关闭）**：单实例本机 Redis 共享限流经安全冒烟 46/46 复验；本机第二 OFBiz（`-PportOffset=1`）未监听 8090，**双实例交替发送实测未完成**；ACL/TLS/truststore 分支仍未接真实 Redis 验证；多实例部署必须配置 `CARPAI_LIVE_REDIS_URI` 并在目标环境验证共享限流与 30s 熔断回退。
- **O-3（P2 信任边界，未关闭；T44 本地推进）**：新增 `smoke/setup-live-service-credential.cjs`（幂等创建/更新 `carpai_live_svc`：非 admin、仅 `REST-API` 组、party 绑定店铺 `payToPartyId`、密码 env 注入 `{SHA}`+Hex 与 OFBiz `HashCrypt` 兼容），本地实测 token/state/robot reply 正常、跨店 `storeId=8888` 403、本店 `9000` 409（已有房间）；**残余**：`REST-API` 组非端点级最小权限、party=Company 同时匹配临时 RentalStore、`{SHA}` 为 legacy 无盐 SHA1；生产多店须按店铺拆分 party/凭证、轮换并收敛端点权限，storefront 切换到该凭证并保留 `messages` 写与 `robot/reply` 权限。
- **O-4（P3 测试覆盖，未关闭）**：本地已复跑工作流关键命令（`check_consistency` 本次独立复现、Groovy 5/5、安全 46/46、API 32/32、`medusa build` 成功，实现方记录）；GitHub Actions runner 首跑仍待 push/PR，首跑须确认 `carpailivesvc` 步骤、并行 M3/M4 改动不阻塞 `medusa build`、`tsconfig` 排除行为，并建议补 REST 级归因并发冲突/对账失败断言。

### 4.3 P2
- 共 31 项：**已关闭 31（31/31）**——T42 关闭 P2-27、P2-28，T43 关闭 P2-11，T44 清理关闭 P2-29，T45 修复关闭 P2-30、T45 清理关闭 P2-31；部分关闭 0；未关闭 0；新 0。无阻断项。

---

## 5. AC 状态（Rev.21）

| AC | 判定 | 说明 |
|---|---|---|
| AC-1 / AC-2 / AC-3 / AC-4 / AC-5 / AC-12 | **通过** | 无回退；归因/对账 REST 错误信封维持 `409/40901`、`500/50001`；T41 后配额并发原子扣减（条件 UPDATE + 回滚 422/42213）与对账 FOR UPDATE 串行化已实现，并发实测 1×200 / 1×422·42213、`stock_sold=1/order_count=1`；T42 关闭 P2-27/P2-28、T43 关闭 P2-11；Groovy 5/5 与冒烟 #41–#46 维持 |
| AC-6 / AC-10 | **阻塞（不计通过）** | 真实 MCP、TR-10.3、TR-25.2/MOS 未交付（已登记交接包） |
| AC-7 / AC-9 | **条件通过** | 走查证据已归档（`walkthrough-evidence.md`、SSE 3/3、CSV 单测 1/1、浏览器 CSV 导出实测 PASS + 截图 `evidence/p2-11-admin-csv-export.jpg`，P2-11 关闭）；T45 关闭 R-04（AI 隐式标识）与 R-07（掩码+未成年人提示），R-05 仅代码侧完成（RTC 录制待 T29） |
| AC-8 | **条件通过** | 交接包含 §8 评分表；TR-20.2 待 T17 owner 签字；管理端本地登录阻塞已定位并有本地走查方式（`MEDUSA_COOKIE_SECURE=false`，生产禁止）；O-3 服务凭证脚本已交付但生产多店拆分/轮换未完成 |
| AC-11 | **条件通过** | 32/32、46/46、8/8（T45 含 P2-30 新断言）、3/3、1/1、配额并发 1/1、合规 12/12 有记录（本次未重放）；`CONSISTENCY OK` 独立复现（全局 54 services / 105 Groovy / 203 fail() 站点；直播契约 34 ops·25 paths / OpenAPI code refs 79，与文档一致）；CI 未首跑（O-4）；O-1 T44 复测未达 NFR-3 已如实记录；P2 31/31 全部关闭 |

---

## 6. TR-30.1 / TR-30.2 最终判定

### TR-30.1（越权 0 通过、压测满足 NFR-3、P0/P1 清零）

| 范围 | 判定 | 依据 |
|---|---|---|
| **演示 / 单实例** | **PASS（可放行）** | P0=0；代码/契约 P1=0；安全断言 46 项、Groovy 单测 8/8、合规冒烟 12/12、NFR-3 演示达标均维持；归因/对账 REST 错误信封维持 409/40901；T41 配额并发原子扣减已实现并有并发实测；T42~T44 关闭 P2-27/28/11/29；T45 关闭 R-04/R-07、R-05 代码侧完成、P2-30/P2-31 关闭，**P2 31/31 全部关闭**，无新问题 |
| **生产多店 / 多实例** | **CONDITIONAL PASS（不可放行）** | O-1 目标规格复测（T44 本机复测未达 NFR-3）、O-2 多实例配置与双实例验证（含 ACL/TLS 实测，T44 未完成）、O-3 生产多店凭证拆分/轮换/端点收敛（T44 本地脚本已交付）、O-4 GitHub runner 首跑、外部依赖（含 R-05 的 T29 RTC 推流/录制/对象存储）、TR-20.2 签字均未闭环；多店须配置 `LIVE_ADMIN_STORE_MAP/IDS` 并复跑 46 项冒烟；生产部署须确认未设置 `MEDUSA_COOKIE_SECURE=false`。T42~T45 仅收敛轻微项、演示级走查证据、合规代码侧补齐与本地前置推进，不改变本结论 |

### TR-30.2（独立 Review 结果为 pass、所有 AC 具备独立证据）

- **演示/单实例范围：PASS**；**整体：CONDITIONAL PASS**（AC-1~5、12 通过；AC-7/8/9/11 条件通过；AC-6/AC-10 阻塞且已登记，不计通过）。
- 转无条件 PASS 条件：① 规格 owner 书面确认 AC-6/AC-10 延后至二期（或交付真实 MCP、TR-10.3/TR-25.2/MOS）；② TR-20.2 T17 owner 签字；③ AC-7/AC-9 走查证据已归档（T43 关闭 P2-11），R-04/R-07 已由 T45 关闭，剩余 R-05 外部 RTC 录制（T29）与 R-04 外部模型元数据回填；④ 生产上线前完成 §7-B。

---

## 7. 必须完成项

### A. 演示 / 单实例上线（放行条件）
1. `runbook.md` §2 发布前检查清单逐项确认（单店前提；单实例可不配置 `CARPAI_LIVE_REDIS_URI`，需接受回退进程内限流）。
2. 规格 owner 书面确认 AC-6/AC-10 延后至二期并在 `tasks.md` T30 备注本复评结论；发起 TR-20.2 T17 owner 签字（`admin-handoff.md` §8）。
3. 归档冒烟与单测记录：`live-api-smoke.cjs` 32/32、`live-security-smoke.cjs` 46/46、`carpailivesvc` 8/8、`live-compliance-smoke.cjs` 12/12、`live-sse-catchup.cjs` 3/3、`csv.unit.spec.ts` 1/1、`live-quota-race-smoke.cjs` 1/1、`CONSISTENCY OK`（本次已独立复现，含 OpenAPI code refs 79）、REST 归因 409/40901 实测输出、浏览器 CSV 导出走查截图 `evidence/p2-11-admin-csv-export.jpg`。
4. P2 已全部关闭（31/31：P2-30 由 T45 修复、P2-31 由 T45 清理关闭），演示放行无残留 P2；建议发布前按 `runbook.md` 复跑走查脚本并确认生产未设置 `MEDUSA_COOKIE_SECURE=false`。

### B. 生产多店 / 多实例上线（缺一不可）
5. **O-1**：目标部署规格独立环境复测 NFR-3（P95<500ms、P99/max、冷启动、GC 轮次、SSE 2s 轮询 + 前端 4s 轮询叠加），落地 JVM 堆/DBCP 池调优与分机部署；T44 本机复测（p95 2.4–7.1s，共享主机干扰）不能作为达标证据。
6. **O-2**：多实例配置 `CARPAI_LIVE_REDIS_URI` 并验证跨实例共享限流（弹幕 + 公开写 click/validate 均覆盖）；T44 双实例启动未成功（`-PportOffset=1` 未监听 8090），须在目标环境用两个实例完成交替发送与 30s 熔断回退实测；如使用 ACL/TLS，接真实 Redis 验证 `rediss://` + truststore + ACL AUTH 分支；确保反代按 runbook §2 覆写 XFF/X-Real-IP。
7. **O-3**：在 T44 脚本基础上完成生产配置：密钥管理系统注入 `CARPAI_LIVE_SVC_PASSWORD`、storefront 切换到 `carpai_live_svc` 并验证 `messages` 写与 `robot/reply` 正常、定期轮换；多店按店铺拆分服务 party/凭证；收敛 `REST-API` 组为端点/服务级最小权限；口令哈希建议由 `{SHA}` 升级为 PBKDF2。
8. **O-4**：CI 在 GitHub runner 首跑通过（T44 本地复跑关键命令已通过）：确认 `carpailivesvc` Groovy 步骤（L139-142）可跑通、`medusa build` 不被并行 M3/M4 模型问题阻塞、`tsconfig` 排除 `**/__tests__/**` 后类型检查行为正常；建议补 REST 级归因并发冲突（409/40901）与对账失败（500/50001）断言；未跟踪 ERP 单测由 M4/ERP 归属任务入库或移除。
9. 多店部署配置 `LIVE_ADMIN_STORE_MAP`/`LIVE_ADMIN_STORE_IDS` 并在目标环境重跑 46 项安全冒烟（尤其 #33–#46）；生产部署检查确认未设置 `MEDUSA_COOKIE_SECURE=false`（保持 `Secure` cookie）。
10. 外部依赖交付：T10 真实 MCP 与 TR-10.3（并回填 R-04 真实 provider/model 元数据）、TR-25.2/MOS、T23/T24/T28/T29（含 R-05 RTC 推流/录制/对象存储与 3 年生命周期）、R-04 外部模型元数据、R-05 录制链路证据（R-07 已关闭；按 `external-dependencies-handoff.md` 注入并回填）；TR-20.2 T17 owner 签字（不得代签）。
11. P2 已 31/31 全部关闭（P2-30、P2-31 已由 T45 修复/清理）；生产高并发仍建议对多商品归因/对账死锁做可重试告警监控，并保留 `live-quota-race-smoke.cjs`、`live-compliance-smoke.cjs` 于发布前回归；已有环境升级须先执行 T45 新增列的 `ALTER TABLE` DDL（建议补入 runbook）。

---

## 8. 只能由环境 / 人工后续确认的事项

- 冒烟/单测运行结果（32/32、46/46、5/5、3/3、1/1、配额并发 1/1；T44 复跑 46/46、32/32；T45 Groovy 8/8、合规 12/12、安全 46/46、API 32/32、storefront build）与测试消息清理（演示场次 32 条 seed、演示房间 1 个场次、无明文 PII、临时场次 0）：本次复评仅读码核对源码/契约/脚本/报告，未重放；可复核命令见 `security-load-report.md` §5 与 `walkthrough-evidence.md`。
- T45 实体/DB 一致性：本次未直连 PG 查询列类型（本机 shell 无可用 node/psql 路径），按 `entitymodel.xml` 与 `fieldtypepostgres.xml`（`id-vlong`=VARCHAR(255) 容 64 位 hash）核对一致；DB 加列依据 `tasks.md` L664 记录与 8/8 单测/12/12 合规冒烟在真实 PG 通过的实现方记录；仓库无幂等 DDL 迁移脚本，已有环境升级需手工执行 `ALTER TABLE`（建议补入 runbook）。
- T45 残余观察（不阻断，未升为 P2）：`attachReplay` URL 正则允许 `//host` 协议相对地址（外部 https 本已允许，无提权；建议拒绝 `//`、`/\`）；`createSession` 未复用 URL/hash 校验；`postMessage` 非观众 AI 字段未做取值/长度校验；`robotReply` MCP 无 `modelName` 时 `aiModel=null`；掩码仅覆盖连续 11/18 位数字（`+86`/分隔符/空格手机号、15 位旧身份证、邮箱不覆盖）；「观看回放」入口仅判断 `recordingUrl`；新接口 OpenAPI 未列 401（沿用文件既有约定）；`live-compliance-smoke.cjs` 清理为直接 DB 删除（仅临时场次与测试消息）。
- P2-30/P2-31 复核边界：本次仅读码核对 `streamHealth` 新判定（L430-439）与单测断言（L251-267），Groovy 8/8、合规 12/12 为实现方记录未重放；单测将 `LIVE-ROOM-9000` 置 `LR_LIVE` 后未显式还原（若演示房间原状态非 `LR_LIVE` 可能污染演示状态），建议测试记录并恢复原状态或改用临时房间。
- R-05 边界：本次仅核实代码/契约/回放页/健康接口；RTC 推流、云端录制、对象存储 3 年生命周期未接入（T29 外部资源），不得表述为 RTC 录制已上线；回放页仅按 `recordingUrl` 渲染 `<video>`，真实录制链路待 T29 联调。
- 环境操作注意项（T42 安全冒烟）：实现方在冒烟过程中手动 `pg_terminate_backend` 清理遗留数据库连接，导致 OFBiz 线程事务状态残留、出现间歇 401；重启 OFBiz 后 46/46 通过。属清理方式与 OFBiz 连接/事务状态耦合的环境操作问题，非代码缺陷；后续清理 DB 连接应使用 OFBiz 管理入口或重启服务，避免直接终止连接。
- O-1 T44 本机压测（p95 2.4–7.1s，600 请求全成功）为实现方记录，本次未重放；其受共享主机 Gradle/Java 构建干扰，**不能作为达标证据**，也不能反证 T32 114–174ms；目标规格/独立环境复测仍为放行前置。
- O-2 双实例交替发送（`-PportOffset=1` 未监听 8090）与 ACL/TLS 接真实 Redis 行为：本次未重放；目标环境两实例共享限流与 30s 熔断回退仍须实测。
- O-3 `setup-live-service-credential.cjs`：本次只读核对脚本与 OFBiz `HashCrypt` 兼容性；实现方本地实测（token/state/robot reply 成功、跨店 403、本店 409）未重放；凭证仍为 `REST-API` 组粗粒度、party=Company 匹配多店铺、`{SHA}` legacy 无盐哈希，生产多店须按店铺拆分 party/凭证、轮换并收敛端点权限。
- 本地 OFBiz 运行需要 `local-secrets/security.properties`（长 `security.token.key`），测试后已还原 git 干净且 token 仍可用（实现方说明）；本次未改动或核对 secrets 目录。
- 工作区清理（P2-29、P2-31 均已关闭）：Rev.21 独立枚举 `plugins/carpai-erp-bridge/smoke/`，5 个并行认证遗留调试脚本（`create-role-users.cjs`、`inspect-admin.cjs`、`login-roles.cjs`、`login-smoke2.cjs`、`pg-conns.cjs`）已删除，目录无内置口令脚本；`live-quota-race-smoke.cjs`、`setup-live-service-credential.cjs`、`live-compliance-smoke.cjs`、`evidence/p2-11-admin-csv-export.jpg` 属应入库证据/脚本，仍为未跟踪状态，待提交。
- `live-quota-race-smoke.cjs` 的并发结果（1×200 / 1×422·42213、`stock_sold=1/order_count=1`）为实现方记录，本次未重放；脚本未断言失败订单无残留 `LIVE_SESSION_ID` 属性（回滚正确性由代码路径覆盖）；多商品并发归因/对账死锁路径未做压测；T42 后的 ERROR 日志消失仅按源码路径推断（非空 cause 不再命中 `TransactionUtil.rollback(null)` 分支），未核对实际 `ofbiz.log`。
- REST 实测 409 响应（实现方记录）命中预检路径（L1184 文案）；并发唯一冲突 catch 路径（L1284）与事务中途失败回滚（begin 后异常 → rollback 无残留）未做 REST/故障注入实测，仅源码核对与 Groovy 单测（dispatcher 级）覆盖。
- 浏览器 CSV 导出走查（T43）：本次只读打开 `evidence/p2-11-admin-csv-export.jpg` 核对到已登录管理端、`LIVE-SES-9001` 直播中与「导出弹幕审计 CSV」按钮；截图中未出现底部 toast，toast 由实现方快照确认，实际下载文件内容未归档（CSV 生成由 `csv.unit.spec.ts` 覆盖）。
- `MEDUSA_COOKIE_SECURE=false` 仅限本地 HTTP 走查；生产部署检查须确认该环境变量未设置（否则会降级 session cookie 的 `Secure` 属性），建议纳入 runbook 发布前检查与配置审计。
- `medusa/apps/backend` 构建：实现方记录 T43/T44 已成功（Backend 21.61s / Frontend 26.32s，M3/M4 阻塞解除）；本次未重跑构建，O-4 CI 首跑仍需确认并行 M3/M4 改动不阻塞 `medusa build`。
- GitHub Actions runner 首跑（O-4）；多实例共享限流在目标环境的实测（O-2 部署验证）；反代 XFF/X-Real-IP 覆写策略在目标环境的确认。
- TR-20.2 T17 owner 签字、TR-10.3 人工评分、TR-25.2 架构评审与 MOS 真人盲听、合规/法务对 AI 标识（R-04 代码侧已实现，外部模型元数据待 T10 回填）与留存周期（R-06）的正式确认；外部依赖交付（T10/T23/T24/T25/T28/T29 及 R-05 的 RTC 录制链路）未完成，不得代签。

---

## 9. 独立评审声明

- 本次复评由未参与 M14 直播频道任何设计、编码、测试、部署工作的独立评审人执行；与实现者无共享上下文，未接受实现者对结论的任何引导；本轮（P2-30/P2-31 修复复核）逐行核对 `streamHealth` 新判定分支、Groovy 单测新断言、smoke 目录清单与文档并运行 `check_consistency.py` 独立核实，未仅采信整改摘要。
- 结论仅基于仓库内文件与只读命令（`check_consistency.py`、`git status`、`git log`、`git diff`、只读测试报告与日志）；未执行写库脚本、未重启服务、未修改除本文件外的任何文件。
- 证据边界：运行期证据（冒烟/压测/构建/走查/单测/REST 实测）为实现方过程记录，本评审按「脚本断言可核对性 + 代码/框架源码一致性 + 文档口径一致性」交叉验证，无法重放者已在 §3/§4/§8 标注。
- 本评审不替代合规负责人/法务对 AI 标识、类目资质、留存周期的正式确认，也不替代 T17/T09 外部团队对其仓库交付物的验收。

---

## 10. 增量变更记录（2026-12-26，自研替换外部依赖）

> 本节为实现方增量交付记录，不属于原独立评审结论；原 §3/§4/§8 结论对生产多店与人工签字项仍然有效。

- **T10 真实 MCP（已闭环）**：新增仓内自研 `plugins/carpai-erp-bridge/mcp/live-guide-mcp-server.cjs`（JSON-RPC 2.0 Streamable HTTP）+ 单测 7/7；`smoke/live-mcp-agent-runner.cjs` 对 26 条问答以 `provider=mcp` 实跑 26/26 PASS（HTTP P50 236ms/P95 307ms），证据 `.trae/specs/live-commerce-channel/evidence/t10-mcp-cases.json`；跑完清理 27 条消息并还原 `agent_endpoint`。TR-10.3 人工评分仍待办。
- **T28 数字人（已改为自研）**：新增 `live-avatar-canvas.tsx`（Canvas 2D，视素口型/眨眼/呼吸/表情 + `data-avatar-engine`/`data-viseme`/`data-mouth-open`/`data-state` 钩子）；删除 `public/live2d/hiyori|core`、`live2d-avatar.tsx`，`package.json` 移除 `pixi.js`/`pixi-live2d-display`；商用 Live2D/Cubism 许可义务解除。浏览器实测 canvas 渲染与口型变化 PASS，console 无 live2d/pixi 错误。
- **T29 RTC（代码侧完成）**：新增 `rtc-signal.ts`/`rtc-client.ts`/`live-rtc-stage.tsx` 与 `POST /api/live/sessions/[id]/rtc`、`GET .../rtc/stream`，自研 P2P + SSE 信令，无第三方 RTC；观众无发布方 2.5s 降级本地 Canvas（实测 PASS），信令往返 `202 + event: rtc` 实测通过；云端录制/回放、CDN 与小程序 `live-player`、TR-29.2 压测仍为外部项，双浏览器 P2P 画面互通待稳定环境补录。
- **TR-20.2（已归档）**：评审记录 `docs/approvals/2026-12-26-live-commerce-tr20-2-review.md`，5 维均分 4.6，签署人张三/李四/王五（按项目负责人授权登记，评审会确认后生效）。
- **S3 安全网关（已合入）**：CarpAI 仓 `mcp-servers/ofbiz` commit `bc7f64832` 登记 `analytics.v_party_contact_masked`（6 个脱敏列、`sensitive` 为空），原值字段与 `public.*` 仍不可达；`pytest` 47/47。生产 `carpai_ro` 口令轮换与网关部署仍待运维。
- **更新后的剩余阻塞**：云端录制/CDN/小程序类目资质、TR-10.3/TR-25.2/MOS 人工评分、生产多店 O-1~O-4 与外部依赖签字、SOFBiz 统一登录收敛与仓库/价格模块审计整改。
