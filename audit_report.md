# SOFBiz 开发质量审计报告（按 `audit_checklist.md`）

> 审计清单：`audit_checklist.md`（同目录）
> 审计方式：静态审计仓库 + 当前工作区（未启动 OFBiz/Medusa 运行时，未访问 CI 远端运行记录、聊天记录与人工签署记录）

---

## 0. 审计信息

| 项 | 填写 |
|---|---|
| 被审项目 | SOFBiz（OFBiz fork + carpai-erp / carpai-erp-bridge + Medusa 子系统 + contracts 契约层） |
| 审计范围 | `contracts/`、`docs/`、`.trae/`、`plugins/carpai-erp*`、`medusa/apps/*`、`framework/` 补丁、`compose.yaml`、`.github/workflows/` |
| 版本基准 | 分支 `main`，HEAD `edb0b82`；**工作区不干净：68 条变更（25 修改 + 43 未跟踪路径）** |
| 审计日期 | 2026-12-25 |
| 证据来源 | 仓库文件、`git` 历史/状态、本机运行 `check_consistency.py`、`.trae` 规格与任务证据、`docs/`、`runtime/audit` |
| 总体结论 | 🔴 **不通过（当前状态不建议作为可交付基线发布）**；但文档/契约/设计质量显著高于一般 AI 开发水平，主要问题集中在交付工程化 |
| 结论依据 | 契约与规格清楚且静态校验通过；但核心交付物大量未入库、无 `main` 分支 CI 门禁、核心路径无入库自动化测试、密钥边界失守、缺少人类批准与签署记录 |

## 1. 审计三问

| # | 问题 | 判定 | 关键证据 |
|---|---|---|---|
| Q1 | 承诺清楚吗？ | 🟡 | `contracts/README.md`、两份 OpenAPI、`errors/error-codes.md`、`.trae/specs/live-commerce-channel/spec.md`（FR/NFR/Non-Goals 完整）；但规格状态仍「待批准」，规格/任务与错误码注册表有漂移（`40901`→`40902`），Medusa 侧存在未登记的字符串错误码与 `50201` 双义 |
| Q2 | 承诺被机器验证过且验证到最终产物吗？ | 🔴 | `check_consistency.py` 可运行并通过（36 REST 引用/39 服务/26 live operation/20 注册码），但**只在人工触发**；`main` 分支无 CI；关键路径无入库自动化测试（仅 1 个 E2E 测试文件）；证据为 Markdown 记录的一次性临时脚本（在仓外） |
| Q3 | 未验证部分写明并有人签字了吗？ | 🔴 | tasks.md 如实登记了 pending/in_progress、已知缺口（并发幂等竞态、价格模型缺口、TR-8.2 故障注入待补、T7 冒烟待入库）；但无 TCB 单页清单、无具名批准/评审签字、全部提交仅 AI 身份、checklist 自述 `--no-verify` 绕过 hooks、密钥文件未隔离 |

## 2. 结论摘要

**做得好（值得保留）**

1. 契约层真正当成单一事实源：`contracts/README.md` 定义统一维度/写路径/幂等/信封/变更流程与非目标；两份 OpenAPI（`sof-erp-commerce.yaml` 573 行、`live-commerce.yaml` 1511 行）+ 错误码注册表（20 码，含编码规则与纠偏记录）+ 字段映射 + 样例夹具。
2. 规格与任务质量高：直播 spec 覆盖目标、6 条非目标、19 条 FR、8 条 NFR、约束与依赖；tasks 489 行逐任务带 AC、可执行测试要求（`rule`/`rubric` + threshold）和完成/进度证据。
3. 有自动化静态门禁：`.trae/skills/ofbiz-contract-check/scripts/check_consistency.py` 把「REST→servicedef→Groovy→OpenAPI→错误码注册表」串成一条命令，本次实跑 `CONSISTENCY OK`。
4. 诚实登记缺口：tasks 明确「未做 JDK/运行时验证」「仍待补」「尚未评审」；运行冒烟暴露的 4 个真实缺陷及修复被逐条记录。
5. 安全与合规有设计文档：`docs/security` 3 篇（分级/掩码/审计哈希链，S1/S2/S4 已实现、S3 待接入）；前端 AI 标识实现于 `live-badges.tsx`（含 aria 说明，不只靠颜色）。

**主要缺口（P0，发布前必须修）**

| # | 缺口 | 证据 | 风险 |
|---|---|---|---|
| 1 | 核心交付物大量未入库 | 68 条工作区变更；`CarpaiLiveServices.groovy`(1030 行)、`CarpaiParkBridgeServices.groovy`(606 行)、`CarpaiPushServices.groovy`(308 行)、`live-services.xml`、`contracts/openapi/live-commerce.yaml`(1511 行)、`medusa/apps/storefront/` 全量、`docs/security/`、`.trae/` 全部为未跟踪 | 无法版本化、无法回滚、CI 无从谈起；丢失即不可恢复 |
| 2 | 密钥边界失守 | `plugins/carpai-erp-bridge/config/carpai-bridge.properties` 未跟踪且**未被 `.gitignore` 忽略**，含 13 个键（`carpai.api.secret`、`carpai.park.webhook.secret`、`carpai.park.sso.secret` 等真实长度值）；`framework/security/config/security.properties` 与 `start.properties` 被 git 跟踪且本地已修改（`login.secret_key_string`、`security.token.key`、`ofbiz.admin.key` 已轮换） | 一次 `git add -A` 即泄漏生产级密钥；与 `docs/deployment/local-config.md`「永不提交」声明矛盾 |
| 3 | `main` 分支无 CI 门禁 | `.github/workflows/gradle.yml` 仅监听 `trunk`/`release*`（上游 ASF 模板）；无任何 workflow 运行 contracts lint、`check_consistency.py`、`tsc --noEmit`、`next build`、测试 | 所有校验依赖人工记得执行；「证据自动失效」不成立 |
| 4 | 核心路径无入库自动化测试 | `plugins/carpai-erp-bridge/src/test` 仅 `CarpaiPushE2eTests.groovy`（需运行中的 Medusa）；`medusa/apps/backend`、`medusa/apps/storefront`、`contracts` 无测试文件与 `test` 脚本；`examples/*.json` 无任何代码引用（与 `contracts/README.md` §5 声明矛盾） | 24 个直播服务、归因、幂等、唯一约束冲突等靠一次性脚本验证，不可重放 |
| 5 | 人类判断无留痕 | 8 个 fork 提交全部作者 `deepseek-carp-dev`；`docs/specs/ofbiz-medusa-contract/spec.md` 状态仍「待批准」而 checklist 已全勾完成；T20「T17 owner 评审确认记录（尚未评审）」；checklist 自述 `--no-verify` | Q3 直接不通过，责任无法追溯 |
| 6 | 契约漂移 | 规格/任务写 `409/40901`（`spec.md:51`、`tasks.md:74`）与注册表 `40902` 冲突；`admin-handoff.md:54` 把 `50201` 当 Medusa「OFBiz 回写失败」，而 `error-codes.md:34` 定义为「上游园区平台被拒」；`LIVE_PRODUCT_NOT_SYNCED` / `CART_NOT_FOUND` / `LIVE_CART_ID_REQUIRED` 等字符串码未入注册表 | 同一错误码多义，客户端无法按注册表处理 |
| 7 | 仓库卫生 | `runtime/audit/ofbiz-query-2026-11-28.jsonl` 未忽略（含真实查询审计数据）；`docs/research/poc/tts-local/` 含 vendor 模型/PoC 环境目录；`runtime/` 根目录散落 `m2-e2e-push.ps1` | 误提交运行产物、PoC 大文件、个人数据风险 |

**P1（进入下一迭代前）**

- 将 21/21 冒烟脚本从 `D:\studying\Carpfamily\tools\live-smoke.cjs` 脱敏参数化后落库并纳入 CI（T7 现状 `in_progress`）。
- 补关键路径自动化测试：一店一间冲突（预查 + 唯一约束并发兜底）、挂车幂等 upsert、start/end 状态重复迁移、归因幂等与对账、webhook HMAC/重放。
- 建一页 TCB 清单（见第 5 节），明确外部公理与被信任环节。
- 修 NFR 缺口：权限校验点（NFR-2 权限点表仍「待 T17 账号体系统一落地」）、TR-8.2 故障注入、state 接口 P95 实测；生产环境强制 `OFBIZ_LIVE_MOCK=false`（`storefront/src/lib/live/config.ts` 默认为 `"true"`）。
- 修正文档状态并补具名批准：spec 状态、blueprint 状态（仍写「待进入 M1」）、规格中的旧错误码。

**P2（持续改进）**

- 引入 PR 级评审（另一 agent 或人）与评审意见闭环记录；禁止 `--no-verify`。
- 建立度量：返工率、缺陷逃逸率、变更失败率、评审打回率。
- 把「同类缺陷沉淀」从任务记录升级为回归用例/校验规则（如错误码漂移检查应进脚本或 CI）。

---

## 3. 架构质量审计（A1–A8）

| 项 | 判定 | 证据 | 缺口 / 备注 |
|---|---|---|---|
| A1 契约与非目标可审计 | 🟢 | `contracts/README.md`（统一 5 维度、信封、幂等、变更流程、非目标）；2 份 OpenAPI；`error-codes.md`（编码规则 + 场景 + 触发端 + 客户端处理 + 新增流程）；`mappings/core-objects.md`；5 个 `examples/*.json`；两份 spec 均有 Non-Goals | 样例未被测试消费，契约的「可执行部分」只有静态一致性脚本；`sof-erp-commerce.yaml` 未纳入 `check_consistency.py` 与 `lint` |
| A2 决策与上下文可追溯 | 🟡 | 决策散落在 `docs/specs/.../spec.md` D1–D6（被否方案、已知模型缺口）、直播 tasks 的 Q1/Q2/Q6/Q7、`docs/blueprints/...`、`.trae/skills/ofbiz-contract-check`（可复用规则）；错误码纠偏有日期记录 | 无 ADR 目录与统一决策索引；无「决策人/批准日期」；`spec.md` 状态「待批准」、blueprint 状态「待进入 M1」与已实现矛盾；`contracts/README.md` 在被修改状态、live 契约/错误码未入库；`.trae` 规则未纳入版本控制 |
| A3 信任边界与依赖公理显式 | 🟡 | `docs/security/t6`（数据分级 L1–L4、三种脱敏位置、审计哈希链）、`t7`（身份作用域隔离）、`t8`（掩码审计运营）；spec 写明已知限制（D4 并发幂等竞态、D5 无阶梯价/版本字段、Mock 模式）；`runtime/audit/*.jsonl` 体现 `prev_hash/hash` 链式审计 | 无 TCB 单页；外部依赖（OFBiz fork、Medusa、PG/Redis、阿里云短信、微信、CarpAI MCP、TTS 模型）未逐项标注版本/假设/失效影响/降级；安全网关 `mcp-servers/ofbiz` 不在本仓，控制点在本仓外；**密钥文件未忽略且两个受跟踪密钥文件被本地修改**；`LIVE_MOCK_MODE` 默认 true |
| A4 验证强度分级且到最终产物 | 🟡 | 实跑 `check_consistency.py` 通过；tasks 记录 `tsc --noEmit`、`medusa build`、`next build`、PG 建表 37 索引、21/21 冒烟；唯一 E2E 走真实 HTTP 到 Medusa | 无风险分级表；核心服务无入库自动化测试；冒烟脚本在仓外且被 tasks 注明「含 dev 库测试写入与本地管理员口令，入库前需参数化」；证据存于 Markdown 不可重放；compile/build 证据出自 2026-12-25 人工记录，无 CI 运行号 |
| A5 可重放与可复现 | 🔴 | `compose.yaml`、`docker/initdb`、`docs/deployment/local-config.md`（脱敏模板）、`medusa/package-lock.json` | 68 条未提交变更，大量核心功能未入库；证据引用本机绝对路径（`D:\studying\Carpfamily\tools\live-smoke.cjs`）与便携安装的 PostgreSQL/Redis；`contracts/package-lock.json` 未入库；无干净环境重放记录 |
| A6 变更–证据联动 | 🔴 | `check_consistency.py` 设计上覆盖 REST/servicedef/Groovy/OpenAPI/错误码；`contracts/README.md` §6 规定变更流程 | 脚本不在 CI，不自动触发；规格/任务/注册表三方漂移已实际发生（40901/40902、50201 双义）；前端/Medusa 错误码不在校验范围；无「改完自动重验」机制 |
| A7 非正确性维度显式缺口 | 🟡 | NFR-1~NFR-8 覆盖一致性/隔离鉴权/性能/可演进/可测试/可观测/兼容/无障碍；tasks 如实登记 pending 项与已知风险；安全文档有审计与掩码口径 | 无性能预算与实测（P95<500ms 仅规格目标）；无负载/压测、故障注入（TR-8.2 未演练）；无 SLO；并发幂等竞态只在 spec 提为已知风险未入集中台账；TTS PoC 的 CER/MOS 指标未完成（`docs/research` 记录） |
| A8 人的判断留痕与度量 | 🔴 | 分包：所有 fork 提交作者均为 `deepseek-carp-dev`；checklist 自述三个提交 `--no-verify`；T20 评审记录缺失 | 无人类批准/签署；规格「待批准」照常实现；无返工率/缺陷逃逸率/变更失败率等度量；无法确认成本/风险偏好由谁接受 |

## 4. 代码质量审计（C1–C6）

| 项 | 判定 | 证据 | 缺口 / 备注 |
|---|---|---|---|
| C1 函数/接口级契约与失败行为 | 🟡 | Groovy 服务统一 `try/catch → Debug.logError → fail(500, 50001, 带操作上下文)`；`fail(http, code, ...)` 122 处均符合 `HTTP×100+序号` 且已登记（脚本校验）；响应信封统一；直播创建房间有「必填→预查 409→唯一约束并发兜底」三层 | Medusa/Store 侧字符串码未登记；`50201` 双义；规格残留 `40901`；catch-all 50001 粒度粗（靠 message 前缀定位）；`auth="false"` 2 处（SSO/token）需确认属预期 |
| C2 证据来自机器而非作者自述 | 🟡 | 一致性脚本是可运行机器检查（本次实跑 OK）；tasks 记录具体命令/输出/修复的 4 处真实缺陷 | 证据以 Markdown 记录而非 CI 运行产物；`contracts/README.md` 声称样例供两侧测试使用但无测试引用；冒烟脚本临时且「未入库」；`--no-verify` 使本机 hooks 被绕过 |
| C3 对抗性证据 | 🔴 | 仅见正常路径 + 边界（404/409/幂等重放）冒烟断言；一个 E2E 含 HMAC 校验与重放 | 无红队/错误注入记录（TR-8.2 未演练）；无属性测试/fuzz；无独立评审记录（T20 未评审）；无失败注入下的下单不阻断证据 |
| C4 小步与可回滚 | 🔴 | 提交粒度：`a8230dd` 1022 行、`dc88748` 738 行、`ea65ff3` 702 行、`da19e4e` 931 行；当前 68 条未提交变更跨越 OFBiz 插件、Medusa 后端、storefront 前端、契约、安全、运维 | 无法按功能回滚/二分；未提交内容包含完整业务线（直播/Park/Push/独立站）；单提交跨多领域 |
| C5 缺陷 → 沉淀闭环 | 🟡 | tasks 记录 4 处真实缺陷（UtilCache 包路径、Groovy 顶层常量不可见、GenericEntity setter、EntityCondition 参数）与环境修复；错误码注册表附「开发期临时码纠偏记录（2026-12-25）」 | 修复未沉淀为自动化回归用例/静态检查；同类问题已有复发迹象（规格→注册表错误码漂移） |
| C6 可读性与可维护性 | 🟡 | 契约/规格/交接包（`admin-handoff.md` 面向 T17 不读源码即可对接）可读性强；命名统一 `CarpaiLive*`、`/rest/carpai/live/*`；生成物 `openapi.d.ts` 已入库并配 `check:ts` | 单文件超大：`CarpaiLiveServices.groovy` 1030 行/24 方法（57 个 Groovy 方法分布在 4 个脚本）；仓库卫生待整（未忽略的 `runtime/audit`、未忽略的 bridge 配置文件、PoC vendor 树）；`contracts/README.md` 第 5 节声明与实际不一致 |

## 5. 信任边界与依赖公理清单（TCB，审计补齐要求）

| 组件 / 依赖 | 角色 | 保证方式 | 版本与假设 | 失效影响 | 隔离/降级 | 责任人 |
|---|---|---|---|---|---|---|
| Apache OFBiz fork（`framework/`、`applications/`） | ERP 权威 | 上游测试 + 本地 3 处补丁（`Success.java`、`RestApiUtil`、`ServiceRequestHandler`） | 本地修改未全部提交/未对比上游回归 | 现有 REST 端点兼容性 | 旧方法委托保留（spec D1） | 待指定 |
| `carpai-erp-bridge` Groovy 服务 | 业务实现 | 静态一致性校验 + 一次性冒烟（不可重放） | JDK 25 / Gradle 9.9.1 / PG 17 | 24+ 直播/6 Park/Push 服务 | 无灰度开关 | 待指定 |
| Medusa 后端 + storefront | 渠道权威 | `tsc`/`build` 人工记录；无自动化测试 | Medusa 版本见 lock | 独立站/直播/归因链路 | `OFBIZ_LIVE_MOCK` 默认 true | 待指定 |
| PostgreSQL / Redis | 状态存储 | 本机启动记录（索引 37 个） | 便携安装于仓外 `tools/` | 全链路 | 无 | 待指定 |
| CarpAI MCP / LLM | 机器人应答 | 本地 provider + 评测 JSON（真实 endpoint 待 Key） | 外部服务 | 问答降级本地 RAG | 代码已有 fallback（`mcp-provider` → `local-rag-provider`） | 待指定 |
| 阿里云短信 / 微信 OAuth | 登录鉴权 | `.env.template` 占位，无实测证据 | 外部服务 | 手机/微信登录 | 未记录 | 待指定 |
| 安全网关 `mcp-servers/ofbiz` | 数据脱敏与审计 | 方案文档 + `runtime/audit` 样本 | **不在本仓** | 分析链路与个人信息 | `t6` 分级/掩码/审计 | 待指定 |
| 密钥与配置 | 认证 | `security.properties` / `start.properties` 被跟踪且本地修改；`carpai-bridge.properties` 未忽略 | 真实值存在于工作区 | 凭证泄漏 | **无** | 待指定 |

## 6. 证据包现状

| 证据 | 现状 | 可重放？ |
|---|---|---|
| 契约文件 | 齐全（README/OpenAPI/错误码/映射/样例） | 读文件可重放；但 live 契约、错误码、样例未入库 |
| 机器门禁日志 | 仅本机执行记录与 tasks 文字 | 否（无 CI 运行号/产物） |
| 自动化测试 | 1 个 Push E2E（需运行 Medusa）；其余 0 | 条件可重放；覆盖极低 |
| 真实环境实测 | tasks 记录 21/21 冒烟、PG 37 索引、build 输出 | 否（脚本在仓外、依赖本机安装） |
| TCB 清单 | 无 | — |
| 人审/批准签字 | 无 | — |

## 7. 抽检全链路：「创建直播间 + 下单归因」

| 环节 | 产物 | 结果 |
|---|---|---|
| 契约 | `contracts/openapi/live-commerce.yaml`（26 operation/17 path）；`errors/error-codes.md`（40902、40406）；`spec.md` FR-1/FR-10 | 有，但 spec 仍是 `409/40901`（漂移） |
| 实现 | `CarpaiLiveServices.groovy`（未跟踪）；`live-services.xml` + `carpai.rest.xml`（部分未跟踪/已修改）；Medusa `live-attribution` 模块（未跟踪） | 静态一致（脚本 OK）；未入库 |
| 门禁 | `check_consistency.py` → `CONSISTENCY OK`（36 REST/39 服务/57 方法/26 ops/20 码） | 通过，但手工触发、范围仅直播 |
| 最终产物验证 | tasks 记录 21/21 冒烟、真实订单归因/对账/重试通过；临时脚本 `D:\...\tools\live-smoke.cjs` 未入库 | 有证据但不可重放；无入库测试 |
| 断点 | 契约→实现有静态闭环；实现→产物断在「人工临时脚本」；契约↔规格存在漂移 | 评 🟡（若按严格门禁口径为 🔴） |

## 8. 优先修复清单

**P0（发布前必须）**
1. 先隔离密钥再提交：`.gitignore` 增加 `plugins/carpai-erp-bridge/config/carpai-bridge.properties`、`runtime/audit/`、`runtime/*.ps1`、`.trae` 之外的本地临时物；为 `security.properties` / `start.properties` 做本地忽略或改为启动自动生成；提供 `.template` 版本；确认无真实密钥进入暂存区。
2. 按语义拆分提交并入库全部交付物（直播/Park/Push、live 契约、错误码、storefront、安全文档、spec、skill）。
3. 为 `main` 增加 CI：`check_consistency.py`、`redocly lint`（两份 OpenAPI）、`tsc --noEmit`、`next build`/`medusa build`、错误码规则检查、密钥扫描。
4. 把冒烟脚本脱敏参数化落库并接入 CI；补关键路径自动化测试（一店一间冲突/唯一约束、挂车幂等、开播关播幂等、归因幂等与对账、HMAC/重放）。
5. 修正契约漂移：`spec.md`/`tasks.md` 的 `40901`→`40902`；解决 `50201` 双义（Medusa 代理错误另起码段并登记）；字符串错误码登记或声明独立域；把 `sof-erp-commerce.yaml` 与前端错误码纳入校验。
6. 补人类签署：spec 批准人/日期、T20 owner 评审记录、发布裁决；禁止 `--no-verify`。

**P1**
7. 输出一页 TCB 清单并挂到每个模块审计卡。
8. 生产强制关闭 mock（启动时校验 `OFBIZ_LIVE_MOCK`），补充 MCP 降级路径的显式标识与开关。
9. 补 TR-8.2 故障注入、state P95 实测、NFR-2 权限校验点、安全 S3。
10. 清理仓库：移出 PoC vendor/模型树或改用下载脚本；`contracts/package-lock.json` 入库。

**P2**
11. 建立 AI + 人双评审与缺陷沉淀制度；按第 10 节度量指标建立看板；定期审计。

## 9. 审计局限

- 未运行 OFBiz/Medusa/PostgreSQL 全链路，未核实 tasks 中 21/21 冒烟、建表、构建记录的可重复性；
- 未查看仓库外的 CI 运行结果、PR/评审记录、聊天记录与人工签署；
- 「人类未批准/未评审」判定基于仓库与本地工作区无相关记录，若存在仓外记录请补证后更新对应项；
- 本审计不评上游 Apache OFBiz / Medusa 自身代码质量，只评 SOFBiz 增量与交付过程。
