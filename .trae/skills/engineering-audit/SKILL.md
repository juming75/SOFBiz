---
name: engineering-audit
description: 只读审计仓库或模块的工程质量与等保三级合规，含规格轴审查与独立反驳复核。Use when the user asks 审计这个项目, 代码审计, code-review, code-audit, 等保三级审查, or repo health check. 也用于增量/diff 聚焦审计、机器可读审计 JSON、修复台账与跨轮次趋势分析。Do not use for code edits.
---

# Engineering Audit（工程质量审计）

对仓库或模块做只读审计：代码质量、工程实践、等保三级（MLPS）合规，并通过「规范轴 + 规格轴」与「找问题 agent vs 独立反驳 agent」提升判定可信度。审计期间不改代码；用户看完报告后要求修复时，先完成报告，再只改用户点名的部分。

## 1. Prepare

1. 确认范围：目标仓库/模块路径、分支与 commit（`git rev-parse --abbrev-ref HEAD`、`git rev-parse HEAD`）、工作区状态（`git status --short`）。工作区脏、大量未提交或未跟踪交付物本身就是 A5/C4 的发现，不是脚注。
2. 识别范围内技术栈（Rust、Vue/TS、Java/Groovy、SQL migrations、Nginx/CI/Compose 等），按栈加载 [references/stack-checks.md](references/stack-checks.md) 对应小节。
3. 先跑机械取证，再人工判断：`python .trae/skills/engineering-audit/scripts/collect_evidence.py --root <repo>`（无 `python` 试 `py`/`python3`；脚本失败则按脚本列出的检查项手工采集）。把命令与关键输出写入报告。
4. 盘点证据来源：仓库文件、可重放命令、CI 运行记录、测试输出、生产日志。自述、聊天记录、无命令的截图不算证据。
5. 选输出形态：用户要文件，或仓库已有 `docs/audit/` → 写 `docs/audit/<YYYY-MM-DD>-<scope>.md`；否则在对话中按同一结构输出。骨架见 [references/audit-report-template.md](references/audit-report-template.md)。
6. 仓库已带 `docs/audit/audit_checklist.md` 或根目录 `audit_checklist.md` 时，仍按本技能执行；把仓库副本视为同一 A/C 模板并在报告中引用其路径。
7. 只给 diff/PR 时：标记为「diff 模式」，以双轴审查与验证门禁为主，A5/A6 结合 CI 状态判断，并声明未覆盖的整仓维度。
8. 确认运行形态（用户未指定时按默认值执行，不反复追问）：
   - 范围模式：整仓 `full`（默认）/ `diff`（用户给定 base、branch、tag 或 merge-base）/ `incremental`（`--since`、`HEAD~N` 或上一轮审计记录的 commit；无法确定基点时显式回退 full 并在报告中声明原因）。diff/incremental 可用 `--diff-base <ref>` 让采集脚本输出变更文件清单。
   - `focus`：`all`（默认）或 quality / security / architecture / performance / dependencies / compliance 子集；focus 只缩小扫描面，不豁免与该范围相关的 A1–A8、C1–C6、双轴审查与对抗复核条目。
   - `depth`：quick / standard / deep 只改变取证广度与子代理并发，不改变证据判定：任何深度下无证据不得评 🟢，P0/P1 必须经 Refuter 复核为 CONFIRMED。
9. 输出与落盘边界：默认在对话中按 [references/audit-report-template.md](references/audit-report-template.md) 输出；仅当用户明确要求文件/JSON/台账/历史时才落盘——Markdown 报告默认 `docs/audit/<YYYY-MM-DD>-<scope>.md`，机器报告同名 `.json`，修复台账 `docs/audit/findings-ledger-<scope>.md`（或用户指定路径）。技能目录 `.trae/skills/engineering-audit/` 是只读资产，不得向其中写入 `.audit-history.yaml`、运行报告或台账。

## 2. Verdict and evidence rules

| Verdict | Meaning |
|---|---|
| 🟢 达标 | 产物存在 + 可重放的机器证据 + 已纳入门禁 |
| 🟡 部分达标 | 有产物或一次性证据，但不可重放 / 覆盖不全 / 未纳门禁 |
| 🔴 未达标 | 缺失、用自述替代证据、或与仓库事实矛盾 |

- 每条发现与判定必须引用 `path:line` 和/或精确命令 + 关键输出；无证据最多 🟡，不得 🟢。
- 总体结论：任一关键项 🔴（A4/A5/A6、C2/C3，或 P0 发现）→ 🔴；存在 🟡 或未签字项 → 🟡；否则 🟢。
- 区分「已确认事实」与「推断风险」；写明未检查项与无法在本机运行的项。
- 严重级：**P0** 阻断（越权/租户泄漏/密钥入库/注入/数据丢失/等保硬伤），**P1** 高，**P2** 中，**P3** 低/建议。
- 不得用「构建/lint/测试全绿」替代对错误路径、安全边界、后台任务的审计。
- 推断类发现必须经过第 3.3 节独立反驳后才可升级为 P0/P1 正式发现。
- 两个正交轴不得混用：**风险严重级**（P0–P3，回答“后果多严重、多快修”）与**达标判定**（🟢/🟡/🔴，回答“证据是否充分、是否可重放、是否纳门禁”）。对外机器报告可同时输出五档（critical/high/medium/low/info），映射见 [references/severity-mapping.md](references/severity-mapping.md)。
- 健康分/趋势分（若用户要求输出）只是跨轮次统计视图，**不得覆盖证据判定**：存在未关闭 P0 或关键项（A4/A5/A6、C2/C3）🔴 时总体结论仍为 🔴，不允许用高分稀释。

## 3. Mandatory frameworks（四项都要做）

### 3.1 工程审计清单（A1–A8 / C1–C6）

按 [references/audit-checklist.md](references/audit-checklist.md) 全表执行并在报告中保留编号：

- §1 审计三问：Q1 承诺清楚、Q2 承诺被机器验证到最终产物、Q3 未验证部分写明并有人签字
- §3 架构 A1–A8：契约与非目标、决策可追溯、信任边界/依赖公理（TCB）、验证强度到最终产物、可重放、变更–证据联动、非正确性维度缺口、人的判断留痕
- §4 代码 C1–C6：契约与失败行为、机器证据非自述、对抗性证据、小步可回滚、缺陷沉淀闭环、可读性可维护性
- §5 TCB 表、§6 证据包、§7 抽检 5 步、§8 单模块审计卡、§9 红旗速查、§10 度量

逐项给出判定 + 证据；不得无说明跳过任何 A/C 项。

### 3.2 双轴审查：规范轴 + 规格轴（spec-axis）

两个轴分开执行、并排出结论、**不合并**。有子代理能力时并行启动两个只读子代理，各自独立输出；没有则顺序执行两遍并分开记录，互不参照结论。

- **规范轴（Standards）**：对照仓库编码规范与团队约定（`AGENTS.md`、`CONTRIBUTING`、`.trae/skills`、既有范式、配置的 linter 规则），辅以 12 条 Fowler 坏味道作为判断基线（不是硬性违规）。
- **规格轴（Spec）**：对照原始规格与验收来源（`spec.md`、`tasks.md`、ADR、PR/issue 验收条件、OpenAPI、错误码注册表、蓝图/非目标），检查遗漏、偏离、未写非目标、状态与代码不一致（如「待批准」却已实现、旧错误码残留）。
- 范围：HEAD 与用户给定基点（commit/branch/tag/merge-base）的 diff，或指定模块；两轴使用同一范围。
- 每条发现标注轴（`Standards` / `Spec` / `Both`）、位置 `path:line`、规格依据（若为 Spec 轴）。
- 坏味道基线、审查步骤与输出格式见 [references/spec-axis-review.md](references/spec-axis-review.md)。

### 3.3 对抗式复核：找问题 agent vs 独立反驳 agent

把 C3（对抗性证据）自动化：**任何发现都要经过一个不知道作者是谁的独立反驳者尝试推翻后才能进入正式结论。**

1. **Finder（找问题）**：按 A1–A8 / C1–C6、安全与等保要点，将范围切分为单元（模块 / 请求热路径 / 后台任务 / 配置与迁移 / 前端数据流），产出候选发现。每条固定字段：ID、标题、位置 `path:line`、维度（A/C/MLPS/安全/规范/规格）、问题描述、证据（代码路径或命令）、关键假设、影响、建议修法、置信度（高/中/低）。
2. **Refuter（独立反驳）**：在独立上下文中运行，不告知 Finder 身份与原始措辞，只拿到「发现卡 + 仓库只读访问」。逐条尝试反驳：是否误读代码/控制流？调用方或上游是否已有保证？是否有校验、测试、门禁、平台约束覆盖？是否只是风格偏好？是否超出审计范围？是否已被文档明确接受为已知风险？输出 `CONFIRMED / REFUTED / NEEDS-EVIDENCE` + 理由 + 证据命令或 `path:line`。
3. **收敛规则**：只有 `CONFIRMED` 或用户补充证据后的 `NEEDS-EVIDENCE` 进入正式发现；`REFUTED` 与未闭环的 `NEEDS-EVIDENCE` 放进报告附录「已复核/已反驳」，保留完整记录以证明对抗过程。
4. **轮次上限**：默认 1 轮反驳 + 1 轮补证，最多 2 轮；未闭环的降级为 🟡/待证，不得写成既定事实。
5. **证据要求**：反驳者也必须引用代码或命令输出；「看起来没问题」「应该没事」不构成 REFUTED。

发现卡 schema、反驳检查表与输出表见 [references/adversarial-refutation.md](references/adversarial-refutation.md)。

### 3.4 等保三级（MLPS Level 3）

按 [references/mlps-level3.md](references/mlps-level3.md) 逐控制域映射：身份鉴别、访问控制、安全审计、入侵防范、数据完整性、数据保密性、数据备份恢复、剩余信息保护、个人信息保护，以及通信传输 / 边界 / 管理中心中代码可证部分（TLS、debug 暴露、CORS、错误泄漏、最小端口）。

范围规则：✅ 代码/配置能证明 → 判定；🛠️ 仅运维/测评可证（主机加固、网络分区、堡垒机、备份演练、可信启动）→ 标「需运维/测评证据」，不得仅凭代码判 🟢。

### 3.5 工程化交付要求

核对：显式契约/错误码注册表与跨层一致；边界校验；幂等与向后兼容；配置/密钥 fail-fast；迁移幂等可回滚；优雅停机；健康检查/指标/结构化追踪；覆盖错误与边界路径的测试；真正在变更模块上运行的 CI 门禁；lockfile 入库；依赖漏洞门禁；可复现构建；ADR/文档状态与代码一致；提交/PR 粒度与人类批准留痕；证据脚本在仓库内而非临时目录。

### 3.6 六维补充检查、机器报告与修复闭环（可选增强）

在不替代 3.1–3.5 强制框架的前提下，按用户要求与仓库实际加载：

- **通用质量 / 性能 / 依赖 / 许可线索**：[references/generic-quality-performance.md](references/generic-quality-performance.md) 补充复杂度与函数长度阈值、资源泄漏、N+1/内存/低效算法、依赖 CVE/废弃/未使用、LICENSE 与 API 版本化。所有数值阈值只是人工排查入口，不是自动违规判决；命中必须给出具体后果与 `path:line`，纯风格问题最多 P3。
- **严重级与五档映射**：[references/severity-mapping.md](references/severity-mapping.md) 定义 critical/high/medium/low/info ↔ P0–P3、🟢🟡🔴 的关系，以及上下文升级/降级条件。
- **机器可读报告**：[schemas/audit-report.schema.json](schemas/audit-report.schema.json) 是报告字段契约；生成 JSON 后必须运行 `python .trae/skills/engineering-audit/scripts/validate_audit_report.py --report <report.json> --root <repo>`（无 `python` 试 `py -3`）。校验未通过不得声称“机器报告符合 schema / 可用于 CI 阻断”。正式 `findings` 数组只放 Refuter 判定 CONFIRMED 的项；REFUTED / NEEDS-EVIDENCE 进入 `refuted_findings` / `needs_evidence_findings` 附录数组。
- **修复台账与跨轮次趋势**：仅当用户要求跟踪修复时，按 [templates/fix-ledger-template.md](templates/fix-ledger-template.md) 在 `docs/audit/` 建立台账，规则与稳定指纹见 [references/findings-lifecycle.md](references/findings-lifecycle.md)。发现关闭必须附复验命令与输出证据，不接受“已修复”自述；趋势对比只在同 scope、同 schema 口径下进行。
- **自定义规则**：目标仓库存在 `.auditrules.yaml` 且用户要求启用时，按 [references/custom-rules.md](references/custom-rules.md) 执行当前支持的规则子集；规则命中只是候选发现，仍须进入 3.3 对抗复核，不得绕过证据规则直接成为正式结论。
- **合成回放 fixture（D3）**：[tests/fixtures/](tests/fixtures/) 保存“植入缺陷 → 期望发现/反驳演练”的最小合成样例，只用于人工或子代理回放，不代表 Agent 检出率基准，也不得被产品代码导入。修改技能后运行 `python .trae/skills/engineering-audit/scripts/check_skill_assets.py`，校验 Markdown 链接、fixture manifest 与证据锚点。

## 4. 检查维度（详细扫描与判定见 references/stack-checks.md）

- **Rust**：`cargo clippy --all-targets -- -D warnings`、`cargo fmt --check`、`cargo test`、`cargo audit/deny`（可用时记录原始输出）；重点扫 unwrap/expect/panic、吞错（`let _ =`、`.ok()`、空 `Err` 分支）、配置静默默认（尤其 mock/debug 默认）、后台任务健壮性与 panic 隔离、SQL 拼接与索引/N+1/长事务、日志泄漏与 `println!`。
- **Vue / TypeScript**：`vue-tsc --noEmit` / type-check、ESLint、build；响应类型与后端契约对齐、`any` 逃逸、null/undefined/空值区分、并发重复请求与竞态、清理与订阅、XSS/`v-html`/token 存储、静默失败。
- **Java / Groovy / 其他栈**：按 `stack-checks.md` 通用原则（panic 等价物、吞错、动态调用、事务与索引、日志与配置）执行；构建工具命令按仓库实际脚本。
- **横切**：死代码、重复逻辑与漂移、注释与实现不符、日志级别与脱敏、超大文件/魔法数/生成物入库。
- **等保代码级**：见 [references/mlps-level3.md](references/mlps-level3.md)。
- **工程交付**：契约 vs 实现 vs 文档漂移；未登记错误码；错误/边界路径无测试；CI 跳过变更模块；一次性验证脚本在仓外；未提交/未跟踪交付物；密钥或本地配置被跟踪或未忽略；非幂等迁移；缺健康检查/指标；无优雅停机；提交身份只有 AI 且无人类批准；`--no-verify`；单提交跨多领域；ADR/规格状态过期。

## 5. Execution order

1. 基线：git 状态、目录结构、契约/规格/测试/CI/ADR 清单、技术栈。
2. 机械门禁：类型检查、lint、测试、构建、依赖审计；记录通过与无法运行项。
3. 静态扫描：panic/吞错、SQL 拼接、N+1、日志、租户过滤、死代码、过期注释/TODO。
4. 人工热路径：请求鉴权 → 租户/数据过滤 → 错误处理 → 响应序列化；后台任务；前端数据流与竞态/清理；按清单 §7 抽检 1–2 个模块全链路（契约 → 实现 → 最终产物）。
5. SQL 与迁移安全（索引、分区、长事务；`EXPLAIN` 需授权）。
6. 双轴审查（3.2）与对抗式复核（3.3）：Finder → Refuter → 收敛。
7. 映射全部发现到 A1–A8、C1–C6、等保控制域、工程化要求，按 P0→P3 排序。
8. 写报告：总体结论、三问、A/C 判定表、等保映射表、正式发现（含复核状态）、已反驳/待补证附录、TCB、证据包现状、抽检链路、未检查/无法运行项、红旗、优先修复清单。若同时产出机器 JSON：按 3.6 通过 `validate_audit_report.py` 校验；若用户要求台账/历史：按 findings-lifecycle 用稳定指纹登记或更新，**不得自动创建或追加 `.audit-history.yaml`**。
9. 审计全程只读：不改代码、不改配置、不执行部署/迁移/压测/破坏性命令；只交付报告与（用户明确要求的）审计产物。用户看完报告要求修复时，先完成报告，再只改用户点名的部分。

## 6. Guardrails

- 无重放证据不得 🟢；只认命令输出与 `file:line`。
- 不把运维/基础设施项当代码失败或代码通过，统一路由到「需运维/测评证据」。
- 未经用户明确同意，不执行部署、迁移、压测、破坏性命令。
- 区分「未检查/本机跑不了」与「已通过」。
- REFUTED 不得进入正式发现；Finder 不得自证；猜测必须标为推断并进入反驳流程。
- 优先少量高信号、有证据的发现，不堆风格细节；推断性结论注明置信度。
- 性能或安全承诺依赖真实环境行为时，必须看实际运行/产物；单测不代表最终产物。
- 不把「构建/lint 全绿」当审计通过；不把「规格与任务写得很详细」当执行到位。
- 复杂度、函数长度、TODO 数量等阈值只是排查线索而非违规判决；没有具体后果与证据的风格命中最多 P3，不得堆砌为正式发现。
- 不自动写 `.audit-history.yaml`、不自动建台账或报告文件；所有运行期产物落盘必须由用户明确要求，且只能进入 `docs/audit/` 或用户指定路径，绝不写入技能目录。
- JSON 报告未通过 `validate_audit_report.py` 时，不得宣称其符合 schema 或可直接用于 CI 阻断；健康分/趋势分不得覆盖证据判定与 P0 否决。
- incremental / focus / quick 等缩面模式必须在报告“审计范围与局限”写明未覆盖的整仓维度，不得把增量或快速结果表述为全量体检结论。

## 7. 资源索引

| 文件 | 用途 |
|---|---|
| [references/audit-checklist.md](references/audit-checklist.md) | A1–A8 / C1–C6 清单模板（含三问、TCB、证据包、审计卡、红旗、度量） |
| [references/spec-axis-review.md](references/spec-axis-review.md) | 双轴审查：规范轴 + 规格轴 + 12 条坏味道基线 |
| [references/adversarial-refutation.md](references/adversarial-refutation.md) | Finder / Refuter 协议、发现卡 schema、输出表 |
| [references/mlps-level3.md](references/mlps-level3.md) | 等保三级控制域：代码可证项 vs 需运维证据项 |
| [references/stack-checks.md](references/stack-checks.md) | Rust / Vue-TS / Java-Groovy 与横切检查细则 |
| [references/audit-report-template.md](references/audit-report-template.md) | 审计报告骨架 |
| [scripts/collect_evidence.py](scripts/collect_evidence.py) | 机械证据采集（git 基线、密钥与忽略、CI 触发、测试/契约/规格清单、可选 `--diff-base` 变更清单） |
| [references/severity-mapping.md](references/severity-mapping.md) | 五档严重级 ↔ P0–P3 / 🟢🟡🔴 正交映射、上下文升降级 |
| [references/generic-quality-performance.md](references/generic-quality-performance.md) | 质量/性能/依赖/许可/资源泄漏通用补充清单（阈值仅为线索） |
| [references/findings-lifecycle.md](references/findings-lifecycle.md) | 发现稳定指纹、修复状态机、台账与跨轮次趋势口径 |
| [references/custom-rules.md](references/custom-rules.md) | `.auditrules.yaml` 支持子集、解释执行边界与 Refuter 要求 |
| [schemas/audit-report.schema.json](schemas/audit-report.schema.json) | 机器可读审计报告字段契约（本地扩展版，draft-07） |
| [templates/fix-ledger-template.md](templates/fix-ledger-template.md) | 修复台账模板（状态流转 + 复验证据列） |
| [scripts/validate_audit_report.py](scripts/validate_audit_report.py) | 报告 schema 与本地硬规则校验器（零第三方依赖，含 `--self-test`） |
| [scripts/check_skill_assets.py](scripts/check_skill_assets.py) | 技能必需文件、Markdown 相对链接与 D3 合成 fixture 清单/证据锚点校验 |
| [tests/fixtures/](tests/fixtures/) | D3 合成回放 fixture 与 `expected-findings.json`（非 Agent 检出率基准） |
