# M14 直播电商频道 — Spec Mode 独立评审报告（T30 / TR-30.2）· 复评版 Rev.9

- 评审轮次：Rev.1（首评）→ Rev.2 → Rev.3 → Rev.4 → Rev.5 → Rev.6 → Rev.7 → Rev.8 → **Rev.9（2026-12-26，针对 T36：P2-22 / P2-23）**
- 评审角色：独立评审人（未参与任何设计/编码/测试/部署，与实现者无共享上下文）
- 评审对象：`spec.md`、`tasks.md`（T1–T36）、`admin-handoff.md`、`compliance-checklist.md`、`security-load-report.md`、`runbook.md`、`external-dependencies-handoff.md` 及实现代码
- 评审基线：HEAD `97f8d47` + 未提交改动（T30–T36 整体尚未提交，`git status --short` 含大量 `M`/`??` 条目；T36 涉及 `live-security-smoke.cjs` #44 断言与 `tasks.md` T36 记录/回归数字）；`framework/security/config/security.properties` 干净；`medusa/apps/backend/tsconfig.json` 仅保留 T35 的 `"**/__tests__/**"` exclude（`git diff --stat` 1 insertion，有意保留）
- 复评方法：逐项读码/读文档独立核实（不采信摘要）；`python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py` → `CONSISTENCY OK`（49 services / 46 REST refs / **90** Groovy 方法 / 32 ops·23 paths / **166** fail() 站点、34 数值码 + 5 字符串码；Medusa 61 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs 72）；`git status --short` 与 `git diff --stat`。**未执行**任何写库冒烟、构建、重启、Redis 直连。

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
| Rev.9 | **CONDITIONAL PASS**（演示/单实例 **PASS**；生产多店 **CONDITIONAL，不可放行**） | T36 关闭 P2-22（#44 断言改为集合判定，201+200 与 201+409 两分支均可达）与 P2-23（tasks.md 回归数字同步 90 Groovy / 166 fail() 站点）；P2 共 23 项：关闭 18 / 部分关闭 4 / 未关闭 1 / 新 0 |

---

## 2. Rev.9 结论摘要

> **总判定：CONDITIONAL PASS**
> - **演示 / 单实例上线：PASS，可放行**（P0 = 0；代码/契约 P1 = 0；P2-22/P2-23 已关闭；P2-10 部分关闭仅余单测执行记录/click 冒烟，不阻断）。
> - **生产多店 / 多实例上线：CONDITIONAL PASS，尚不可放行**：O-1 目标规格复测/调优、O-2 多实例配置 `CARPAI_LIVE_REDIS_URI` 并验证共享限流、O-3 最小权限服务凭证、O-4 CI 首跑、外部依赖交付、TR-20.2 签字未闭环；残留 P2：5/6/10/11/18（无新 P2）。
> - **仍未关闭 P1：代码类 0 项**；非代码条件项：P1-6R（外部阻塞/人工评审）、O-1（生产前置，已缓解）、O-2（代码已实现，部署验证保留）。
> - **T36 不改变生产多店结论**：仅修正冒烟断言与文档数字，生产多店前置条件（O-1~O-4、多店配置复跑、外部依赖、签字）一项都未因此闭环。

| 维度 | Rev.1 | Rev.2 | Rev.3 | Rev.4 | Rev.5 | Rev.6 | Rev.7 | Rev.8 | Rev.9 |
|---|---|---|---|---|---|---|---|---|---|
| P0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **0** |
| P1 未关闭（代码/契约） | 5+1 | 0（2 条件项） | 1（P1-7） | 0 | 0 | 0 | 0 | 0 | **0** |
| P2 总数 | 11 | 13 | 14 | 16 | 18 | 20 | 21（13/4/3/1） | 23（16/4/1/2） | **23**（关闭 18 / 部分 4 / 未关闭 1 / 新 0） |
| AC | 4/4/2/3 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | 6/4/0/2 | **6 通过 / 4 条件通过（AC-7/8/9/11）/ 2 阻塞（AC-6/AC-10）** |
| TR-30.1 | CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | 演示 PASS·生产 CONDITIONAL | **演示 PASS·生产 CONDITIONAL** |
| TR-30.2 | FAIL | CONDITIONAL PASS | CONDITIONAL PASS | CONDITIONAL PASS | CONDITIONAL PASS | CONDITIONAL PASS | 演示 PASS；整体 CONDITIONAL | 演示 PASS；整体 CONDITIONAL | **演示范围 PASS；整体 CONDITIONAL PASS** |

---

## 3. 本轮（T36）整改复核

### 3.1 P2-22 #44 并发挂车断言 → **已关闭**

| 核查点 | 结论 | 证据 |
|---|---|---|
| 断言改写 | 已实现，逻辑正确 | `live-security-smoke.cjs` L483-503：L489 仍排序取 `concStatuses`；L493-498 `concHas201 = concStatuses.includes(201)`、`concOther = concStatuses.find((s) => s !== 201)`、`concOk = concHas201 && (concOther === 200 || (concOther === 409 && concConflict?.body?.code === 40901))`；L501 仍要求 `concOk && cblRows.length === 1` |
| 分支可达性推演 | 两分支均可达 | ① 201+200 → 排序 `[200,201]`，`includes(201)=true`，`concOther=200` → 通过（Rev.8 的死分支已修复）；② 201+409（code=40901）→ `concOther=409` 且 `concConflict` 找到 409 响应且 `code===40901` → 通过；③ 201+500 / 200+200 / 409+409 → `concHas201=false` 或 `concOther` 不匹配 → 失败；④ 201+201 → `concOther=undefined` → 失败（双 201 说明可能重复建行，失败合理，`cblRows.length===1` 兜底仍在） |
| 实测记录 | 两分支均被观察到 | 实现方记录：本轮 `statuses=201,200 rows=1` 通过；此前一轮 `statuses=409,201 conflictCode=40901 rows=1` 通过；本次未重放，仅核对断言与实现路径（`CarpaiLiveServices` 小黄车预查 + `(liveSessionId,productId)` 唯一约束 `isUniqueViolation` 23505 兜底 → 幂等 200 或 409/40901，均无 500） |
| 备注 | 轻微、不另立 P2 | L483 注释仍写「应返回 201 + 409/40901（不出现 500）」，未提 200 幂等分支，属注释表述滞后；不影响断言与结论 |

### 3.2 P2-23 回归数字口径 → **已关闭**

| 核查点 | 结论 | 证据 |
|---|---|---|
| `tasks.md` 回归数字 | 已同步 | `tasks.md` L658 更新为「49 services / 90 Groovy 方法 / 32 ops / 23 paths / 166 fail() 站点，OpenAPI code refs 72」；与本次 `check_consistency.py` 独立输出（90 Groovy、166 fail() 站点、49 services、46 REST refs、32 ops/23 paths、OpenAPI code refs 72）逐项一致 |
| T36 记录 | 已补 | `tasks.md` L657 T36 条目（#44 断言不依赖排序、数字同步）；L660 复评链更新至 Rev.9；L661 上线前置条件未变 |
| 其他文档残留 | 无 | 全目录 grep「88 Groovy / 88 个」无残留（除历史带轮次记录）；`security-load-report.md` L120 仅记 OpenAPI code refs 72、未写 Groovy 数，无冲突；`runbook.md`/`admin-handoff.md`/`external-dependencies-handoff.md` 的 45 项口径与 #44 无数字冲突 |

### 3.3 其他复核

- `check_consistency.py` 独立复现：`CONSISTENCY OK`（49 services / 46 REST refs / 90 Groovy 方法 / 32 ops·23 paths / 166 fail() 站点、34 数值码 + 5 字符串码；Medusa 61 numeric + 5 string；sof-erp 10 ops；OpenAPI code refs 72）。
- `git status --short`：`framework/security/config/security.properties` 无改动；`medusa/apps/backend/tsconfig.json` 仍为 T35 的 1 行 exclude（有意保留，Rev.8 §3.4 结论不变）；工作区仍含 T30–T36 大量未提交改动（本评审基线即如此，不属新问题）。
- 安全冒烟 45/45、API 冒烟 32/32、演示场次 32 条 seed 消息、测试消息清理：均为实现方过程记录，本次未重放（见 §8）。

### 3.4 P2 逐项关闭状态（Rev.9，共 23 项）

| 编号 | 内容 | 状态 | 证据 / 复核意见 |
|---|---|---|---|
| P2-1 | `/state` 与消息列表无 SQL 级分页 | **已关闭** | SQL 分页 + 1s 缓存，失效覆盖已核对（Rev.5）；O-1 目标规格复测另列生产前置 |
| P2-2 | 公开写接口无限流（click/validate/cart lines） | **已关闭** | Rev.8 §3.2：click 30/10s、validate 60/10s，Redis 优先 + 进程内回退，`clientIp` 全链路与契约一致；备注：click 无冒烟、无 IP 时全局桶、Redis 无熔断（归 P2-18） |
| P2-3 | 匿名限流可被 `guestToken` 轮换绕过 | **已关闭** | Redis 优先 + 进程内回退均含 IP 桶 20/10s；storefront 透传 XFF；冒烟 #42 |
| P2-4 | `listMessages` `count` 语义 | **已关闭** | `count`（本次返回）+ `total`（命中总数） |
| P2-5 | 配额非原子 / 归因非事务 | **部分关闭** | runbook §7 SOP；代码仍 `use-transaction=false`（A4 放宽口径） |
| P2-6 | 机器人双实现 + `carpaiLiveRobotReply` 无权限 | **部分关闭** | 权限已补；Next/Groovy 双实现并存 |
| P2-7 | 文档数字/口径残留 | **已关闭** | 45 项口径一致；Groovy 数已同步（Rev.9 §3.2） |
| P2-8 | CI 未首跑 + `--load-data` 参数 | **已关闭** | 参数经 `build.gradle` 核实；CI 未首跑归 O-4 |
| P2-9 | SSE 补拉受 `/state` 100 条上限 | **已关闭** | 独立 `limit:500` 拉取 |
| P2-10 | 测试覆盖缺口 | **部分关闭** | #44（断言已修正，两分支可达）、#45 已补；仍缺：`CarpaiLiveServicesTests.groovy` 执行记录、click 限流冒烟 |
| P2-11 | 走查证据未入库 | **未关闭** | `%TEMP%` 截图/临时脚本未归档；CSV 下载未实测 |
| P2-12 | `GET /live/robot-configs` 读权限偏宽 | **已关闭** | Groovy + Medusa 路由均强制 `storeId` + 授权 |
| P2-13 | `PATCH cue` 未校验 `PRODUCT_CARD` 必填 `productId` | **已关闭** | Groovy 校验 + 冒烟 #29 |
| P2-14 | 隔离守卫异常 fail-open | **已关闭** | `denyGuardUnavailable` fail-closed |
| P2-15 | 弹幕归属核对仅覆盖最近 500 条 | **已关闭** | `liveMessageId` 精确过滤全链路 + 冒烟 #41 |
| P2-16 | 工作区未跟踪 ERP 单测致后端类型检查失败 | **已关闭** | Rev.8 §3.4：`tsconfig.json` L35 排除 `**/__tests__/**`，构建阻塞解除（有意保留）；未跟踪文件归属待 M4/ERP 清理 |
| P2-17 | 状态缓存边缘（点击不失效、多实例 ≤1s 陈旧） | **已关闭** | 点击后 `invalidateLiveStateCache`；runbook 注明跨实例 1s 最终一致 |
| P2-18 | Redis 限流客户端健壮性与契约描述小项 | **部分关闭** | 已修：409、OpenAPI IP 桶、runbook 反代 XFF、报告口径、公开写限流复用同一客户端；保留：每请求短连接无熔断/复用（Redis 不可达时单请求最多 500ms 连接超时）、仅 `AUTH password` 无 ACL 用户名、仅 `redis://` 无 TLS |
| P2-19 | POST `/messages` 409 未入 OpenAPI/错误码、无冒烟 | **已关闭** | Rev.7 §3.1 |
| P2-20 | T33 改动未记入 tasks/报告 | **已关闭** | Rev.7 §3.2 |
| P2-21 | `isUniqueViolation` 将 SQLState 23 类全部判为唯一冲突 | **已关闭** | Rev.8 §3.1：L2521 `state == '23505'` |
| P2-22 | #44 并发断言升序排序致「201+200」分支不可达 | **已关闭** | Rev.9 §3.1：L493-498 集合判定，两分支可达（实测 201,200 与 409,201 均通过） |
| P2-23 | `tasks.md` L657 回归数字「88 Groovy」与现状 90 不一致 | **已关闭** | Rev.9 §3.2：L658 已同步为 90 Groovy 方法 / 166 fail() 站点 |

---

## 4. 仍未关闭 / 新发现风险

### 4.1 P1
- **代码/契约 P1：0 项**（Rev.4 清零，Rev.5–9 未回退；`check_consistency.py` 独立复现 `CONSISTENCY OK`）。
- **P1-6R（外部阻塞/人工评审）**：T10 真实 MCP 与 TR-10.3、TR-25.2/MOS、T23/T24/T28/T29、R-04/R-05/R-07、TR-20.2 签字。不阻断演示，阻断 AC-6/AC-10 闭合与二期立项。

### 4.2 生产前置观察项（O-1~O-4，T36 未改变）
- **O-1（生产前置，已缓解未关闭）**：本地 100 并发两轮 p95 114–174ms（GC 噪声轮 731ms）；目标规格复测（P99/max、冷启动、GC 轮次、SSE 2s 轮询 + 前端 4s 轮询叠加、JVM 堆/连接池/分机）仍必需。
- **O-2（代码已实现，部署验证保留）**：多实例必须配置 `CARPAI_LIVE_REDIS_URI` 并验证跨实例共享限流（未配置/异常回退进程内，多实例限额放大 N 倍）；公开写限流与弹幕限流共用该配置，未配置时同样回退进程内。
- **O-3（P2 信任边界）**：storefront 仍以 admin 服务 token 代理观众请求；需最小权限服务凭证与轮换。
- **O-4（P3 测试覆盖）**：CI 未首跑；P2-16 构建阻塞已在 `tsconfig` 层面排除，首跑时仍需确认 runner 上 `medusa build` 与排除 `__tests__` 后的类型检查行为。

### 4.3 P2
- 未关闭 1：P2-11；部分关闭 4：P2-5、P2-6、P2-10、P2-18；新 0。均不阻断演示上线。

---

## 5. AC 状态（Rev.9）

| AC | 判定 | 说明 |
|---|---|---|
| AC-1 / AC-2 / AC-3 / AC-4 / AC-5 / AC-12 | **通过** | 无回退；#43（消息幂等 409）与 #44（并发挂车无 500，断言已修正，201+200 与 201+409 两分支均可达）补充了并发/幂等证据 |
| AC-6 / AC-10 | **阻塞（不计通过）** | 真实 MCP、TR-10.3、TR-25.2/MOS 未交付（已登记交接包） |
| AC-7 / AC-9 | **条件通过** | 走查证据未入库（P2-11）、CSV 下载未实测；R-04/R-07 待办 |
| AC-8 | **条件通过** | 交接包含 §8 评分表；TR-20.2 待 T17 owner 签字 |
| AC-11 | **条件通过** | 32/32、45/45 有记录（本次未重放）；`CONSISTENCY OK` 独立复现且数字与 tasks 一致；CI 未首跑（O-4）；P2-16 构建阻塞已在 `tsconfig` 层面排除 |

---

## 6. TR-30.1 / TR-30.2 最终判定

### TR-30.1（越权 0 通过、压测满足 NFR-3、P0/P1 清零）

| 范围 | 判定 | 依据 |
|---|---|---|
| **演示 / 单实例** | **PASS** | P0=0；代码/契约 P1=0；安全断言 45 项经读码核对（含 #33–#45；#44 断言缺陷已由 T36 修正，两分支可达）；NFR-3 在演示并发与单机 100 并发优化后达标（报告 §3.2） |
| **生产多店 / 多实例** | **CONDITIONAL PASS（不可放行）** | O-1 目标规格复测、O-2 多实例配置与验证、O-3、O-4、外部依赖、TR-20.2 签字未闭环；多店须配置 `LIVE_ADMIN_STORE_MAP/IDS` 并复跑 45 项冒烟。**T36 仅修正冒烟断言与文档数字，不构成生产多店放行依据** |

### TR-30.2（独立 Review 结果为 pass、所有 AC 具备独立证据）

- **演示/单实例范围：PASS**；**整体：CONDITIONAL PASS**（AC-1~5、12 通过；AC-7/8/9/11 条件通过；AC-6/AC-10 阻塞且已登记，不计通过）。
- 转无条件 PASS 条件：① 规格 owner 书面确认 AC-6/AC-10 延后至二期（或交付真实 MCP、TR-10.3/TR-25.2/MOS）；② TR-20.2 T17 owner 签字；③ AC-7/AC-9 走查证据归档或登记可复跑命令；④ 生产上线前完成 §7-B。

---

## 7. 必须完成项

### A. 演示 / 单实例上线（放行条件）
1. `runbook.md` §2 发布前检查清单逐项确认（单店前提；单实例可不配置 `CARPAI_LIVE_REDIS_URI`，需接受回退进程内限流）。
2. 规格 owner 书面确认 AC-6/AC-10 延后至二期并在 `tasks.md` T30 备注本复评结论；发起 TR-20.2 T17 owner 签字（`admin-handoff.md` §8）。
3. 归档冒烟记录：`live-api-smoke.cjs` 32/32、`live-security-smoke.cjs` 45/45（含 #44 实测输出）、`CONSISTENCY OK`（本次已独立复现）。
4. 建议随演示版本处理：P2-10 余项（`CarpaiLiveServicesTests.groovy` 执行记录、click 限流冒烟）与 P2-11（走查证据归档）。

### B. 生产多店 / 多实例上线（缺一不可）
5. **O-1**：目标部署规格复测 NFR-3（P95<500ms、P99/max、冷启动、GC 轮次、SSE 2s 轮询 + 前端 4s 轮询叠加），落地 JVM 堆/DBCP 池调优与分机部署。
6. **O-2**：多实例配置 `CARPAI_LIVE_REDIS_URI` 并验证跨实例共享限流（弹幕 + 公开写 click/validate 均覆盖）；同步处理 P2-18 残留（熔断/连接复用，如需 ACL/TLS 则扩展客户端）；确保反代按 runbook §2 覆写 XFF/X-Real-IP（否则 click 退化为全局桶、弹幕/IP 桶失真）。
7. **O-3**：storefront 最小权限服务凭证并定期轮换。
8. **O-4**：CI 在 GitHub runner 首跑通过（确认 `tsconfig` 排除 `**/__tests__/**` 后构建与类型检查行为；未跟踪 ERP 单测由 M4/ERP 归属任务入库或移除）。
9. 多店部署配置 `LIVE_ADMIN_STORE_MAP`/`LIVE_ADMIN_STORE_IDS` 并在目标环境重跑 45 项安全冒烟（尤其 #33–#45）。
10. 外部依赖交付：T10 真实 MCP 与 TR-10.3、TR-25.2/MOS、T23/T24/T28/T29、R-04/R-05/R-07（按 `external-dependencies-handoff.md` 注入并回填）。
11. 其余 P2：P2-5/6/10/11/18 建议随下一迭代收敛。

---

## 8. 只能由环境 / 人工后续确认的事项

- 冒烟运行结果（32/32、45/45，含 #44 本轮 `statuses=201,200 rows=1` 与此前 `409,201`）、`compileGroovy`/OFBiz 重启、Redis 键 `carpai:live:rl:*` 实际生成（含公开写 `carpai:live:rl:click:*` / `validate:*`）、100 并发压测数据、Medusa/storefront 构建结果（Backend 33.42s / Frontend 42.72s）：本次复评仅读码核对源码/契约/文档，未重放、未直连 Redis；可复核命令见 `security-load-report.md` §5。
- #45 61 次请求是否稳定落在 10s 窗口内：本次未重放，仅核对断言与代码路径。
- GitHub Actions runner 首跑（O-4）；多实例共享限流在目标环境的实测（O-2 部署验证）；反代 XFF/X-Real-IP 覆写策略在目标环境的确认。
- TR-20.2 T17 owner 签字、TR-10.3 人工评分、TR-25.2 架构评审与 MOS 真人盲听、合规/法务对 AI 标识（R-04）与留存周期（R-06）的正式确认。

---

## 9. 独立评审声明

- 本次复评由未参与 M14 直播频道任何设计、编码、测试、部署工作的独立评审人执行；与实现者无共享上下文，未接受实现者对结论的任何引导；本轮每项改动均通过逐行阅读源码、契约、错误码登记、冒烟脚本与文档独立核实，未仅采信整改摘要。
- 结论仅基于仓库内文件与只读命令（`check_consistency.py`、`git status`、`git diff --stat`、只读日志）；未执行写库脚本、未重启服务、未修改除本文件外的任何文件。
- 证据边界：运行期证据（冒烟/压测/构建/走查/人工评分）为实现方过程记录，本评审按「脚本断言可核对性 + 代码一致性 + 文档口径一致性 + 只读日志」交叉验证，无法重放者已在 §3/§4/§8 标注。
- 本评审不替代合规负责人/法务对 AI 标识、类目资质、留存周期的正式确认，也不替代 T17/T09 外部团队对其仓库交付物的验收。
