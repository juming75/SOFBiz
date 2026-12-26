# engineering-audit 技能融合（本地主干 + 远程 v2.2.0 摘编）实施计划

> 目标：把 GitHub `qwert702/skill-engineering-audit`（master 锁定 `c12e54e2e07d06a181103bc33fa3d88a3f04b78a`，自述 v2.2.0）的六维检查、机器报告 schema、修复台账、增量/趋势/自定义规则等**产品化能力**，以**摘编适配**方式融入本地项目级技能 [.trae/skills/engineering-audit](../skills/engineering-audit/SKILL.md)；同时保持本地已有的证据门禁、双轴审查、Finder/Refuter 对抗复核、等保三级边界不被稀释。
>
> 本文件是**实施前计划**，经批准后才动手改技能文件。默认不提交 git、不改产品代码、不改产品 CI。
>
> **第二阶段迁移说明（2026-12-26）**：本计划记录的是第一阶段仓库内融合过程；第二阶段已将通用核心迁移至用户级全局 `engineering-audit` 技能源，仓库内只保留 [sofbiz-audit-profile](../skills/sofbiz-audit-profile/SKILL.md) 与 profile-only CI。下文中的 `.trae/skills/engineering-audit/` 路径和旧 workflow 命令属于迁移前历史方案；当前工作区已删除该仓库副本，删除尚未提交，Git 历史仍可追溯。

---

## 1. 仓库调研结论

### 1.1 本地基线（已逐文件读取确认）

技能根：`D:\studying\Carpfamily\SOFBiz\.trae\skills\engineering-audit\`

| 现有文件 | 行数规模 | 现状与融合态度 |
|---|---:|---|
| `SKILL.md` | 122 | 主入口，7 节：Prepare / Verdict / Mandatory frameworks（3.1–3.5）/ 检查维度 / Execution order / Guardrails / 资源索引。**作为融合主干，仅做接线式增补** |
| `references/audit-checklist.md` | 211 | A1–A8、C1–C6、TCB、证据包、抽检、审计卡、红旗、度量。保留，仅加模式元数据行与六维补充指针 |
| `references/spec-axis-review.md` | 86 | Standards + Spec 双轴独立审查。**完全保留，远程无对应物** |
| `references/adversarial-refutation.md` | 87 | Finder/Refuter 隔离、发现卡 schema、CONFIRMED/REFUTED/NEEDS-EVIDENCE、轮次上限。**完全保留并作为所有新检查项的上游门禁** |
| `references/mlps-level3.md` | 109 | 等保三级代码可证 vs 运维/测评待证边界。完全保留 |
| `references/stack-checks.md` | 55 | Rust / Vue-TS / Java-Groovy / 横切。保留，新增“依赖/许可/复杂度/资源”通用节 |
| `references/audit-report-template.md` | 139 | 12 节报告骨架。保留，新增模式元数据、修复闭环与机器报告节 |
| `scripts/collect_evidence.py` | 322 | 纯标准库只读采集；已有 `--root/--json`；退出码 0/2；默认文本输出与 FLAGS 结构稳定。**仅建议新增非破坏性 `--diff-base`** |

本地方法论的不可让步项：

1. 🟢 = 产物存在 + 可重放机器证据 + 已纳入门禁；无证据最多 🟡（`SKILL.md` L20–33）。
2. 推断类 P0/P1 必须经独立 Refuter `CONFIRMED`（`SKILL.md` L33、`adversarial-refutation.md`）。
3. 等保严格区分代码证据与运维/测评证据（`mlps-level3.md` L5–12）。
4. 审计期间只读，报告后只改用户点名部分（`SKILL.md` L8、L99）。

### 1.2 远程基线（GitHub API tree + 原文抓取确认）

远程 commit `c12e54e2e07d06a181103bc33fa3d88a3f04b78a`，tree `truncated=false`，实际资产：

- `SKILL.md`（20,323 B，frontmatter 标 `version: 2.2.0`，含 Claude 专属字段 `context: fork`、`allowed-tools`、`metadata.hermes`、`user-invocable`）。
- `references/audit-dimensions.md`（13,325 B，六维总纲：质量/安全/架构/性能/依赖/合规）。
- `references/code-quality-checklist.md`（8,405 B，死代码/重复/复杂度/命名/注释/TS 类型/吞错/资源泄漏，含具体阈值与正反例）。
- `references/severity-classification.md`（4,544 B，五档 + 响应时限 + 升降级规则）。
- `templates/audit-report-schema.json`（4,494 B，draft-07，meta/scope/summary/findings/history）。
- `templates/audit-report-template.md`（3,207 B）、`templates/fix-tracking-template.md`（3,309 B，状态机+台账+趋势）。
- `examples/sample-audit-report.md`（3,379 B，是“全部修复后 0 发现、100 分”的样本，**不能作为技能检出率证据**）。
- `test-fixture/`（6 个 TS 源文件 + package.json/tsconfig）、`install.sh/install.ps1/uninstall.*`、`.github/workflows/ci.yml`、`.audit-history.yaml`、`README.md/README.en.md/CHANGELOG.md`。

远程能力的真实成熟度（避免高估）：

- `--focus/--depth/--incremental/--rules/--history/--trend/--output-format json` 主要是 **SKILL.md 提示词协议**，仓库内没有对应审计引擎；不能在 SOFBiz 宣称这些是已实现的确定性工具。
- 远程 CI 只做 frontmatter 首行、文件命名、README 章节数、链接、fixture `tsc`/`npm audit`、shellcheck；**没有运行技能本身，也没有 expected-findings 断言**。
- README 自称 MIT，但完整 tree 中**未见根 `LICENSE` 文件**；大段逐字复制存在授权瑕疵。
- 健康分公式（critical−10/high−5/medium−2/low−1）是简易趋势指标，不具备证据门禁效力。

### 1.3 融合总原则

1. **本地为主、远程为用**：A/C 清单、双轴、Refuter、等保、证据规则、SOFBiz 栈检查不动摇；远程内容只作为补充清单、schema、模板和可选流程。
2. **结构/思想借鉴 + 本地化原创改写 + 来源标注**：默认不逐字复制远程长文；每个吸收文件尾部标注来源 commit 与“上游未见 LICENSE”的事实。若用户确认远程仓库为本人所有或补了 LICENSE，可升级为逐字摘编（见 §10 决策 D1）。
3. **双轴不混淆**：风险严重级（P0–P3 / 五档）与证据达标判定（🟢🟡🔴）是两个正交轴；健康分仅作趋势，P0 与关键项 🔴 有否决权。
4. **一切写盘 opt-in**：默认对话出报告；只有用户明确要求文件/JSON/台账/历史时才写 `docs/audit/`。技能目录自身永不写入运行产物（含 `.audit-history.yaml`）。
5. **所有新检查项都接现有门禁**：自定义规则、六维扫描、fixture 线索产出的都是“候选发现”，正式入报告前必须过证据规则与 Refuter。
6. **最小 diff、可回滚**：改动限定在 `.trae/skills/engineering-audit/` 与本计划文档；不碰产品代码、`.github/workflows/`、Medusa/OFBiz 工程。

---

## 2. 文件级变更总表

根目录前缀：`.trae/skills/engineering-audit/`

| # | 文件 | 动作 | 来源/依据 | 改动性质 |
|---|---|---|---|---|
| 1 | `SKILL.md` | 修改（E0–E7，§3.1） | 本地主干 + 远程参数/产物流程 | 接线、新增 3.6 节与索引 |
| 2 | `references/audit-checklist.md` | 修改（C1–C2，§3.2） | 本地 §0/§10 + 远程六维 | 加 2 个元数据行 + 新增 §11 指针 |
| 3 | `references/audit-report-template.md` | 修改（R1–R3，§3.3） | 本地 12 节 + 远程报告/台账/schema | 加元数据行、新增 2 节、原末节重编号 |
| 4 | `references/stack-checks.md` | 修改（S1，§3.4） | 远程两份 checklist 的命令/阈值部分 | 新增 §5 |
| 5 | `scripts/collect_evidence.py` | 修改（P1，**可选**，§3.5） | 远程增量模式的文件收集思路 | 新增 `--diff-base`，默认行为不变 |
| 6 | `references/severity-mapping.md` | **新增**（§4.1） | 远程 `severity-classification.md` 本地化 | 两轴映射 + 上下文升降级 |
| 7 | `references/generic-quality-performance.md` | **新增**（§4.2） | 远程 `audit-dimensions.md` + `code-quality-checklist.md` 摘编改写 | 通用补充清单，阈值降级为线索 |
| 8 | `references/findings-lifecycle.md` | **新增**（§4.3） | 远程 `fix-tracking-template.md` + 本地 C5/A8 + 项目去重哈希教训 | 指纹、状态机、台账、趋势口径 |
| 9 | `references/custom-rules.md` | **新增**（§4.4） | 远程 SKILL.md `.auditrules.yaml` 章节 | 支持子集与“非确定性引擎”边界 |
| 10 | `schemas/audit-report.schema.json` | **新增**（§4.5） | 远程 schema 扩展本地字段 | 机器契约 + 硬校验所需结构 |
| 11 | `templates/fix-ledger-template.md` | **新增**（§4.6） | 远程 fix-tracking 模板本地化 | 台账模板（证据/复验列） |
| 12 | `scripts/validate_audit_report.py` | **新增**（§4.7） | 本地证据/Refuter 硬规则 + 远程 JSON 输出 | 零依赖校验器 + `--self-test` |

合计：**修改 5 个、新增 7 个**（其中 #5 与 #12 的一部分为可选项，见 §10）。

**明确不引入**（见 §5）：远程安装/卸载脚本、远程 CI workflow、`.audit-history.yaml` 自动写盘、Claude 专属 frontmatter、远程示例报告与 test-fixture 整套、README 营销文案。

---

## 3. 现有文件的 diff 级编辑规格

> 格式：`定位`（现有原文锚点）→ `动作` → `新增/替换文本草案`。实施时保持 Markdown 风格与现有中文口径。

### 3.1 `SKILL.md`（主入口，7 处）

#### E0 — frontmatter description 追加触发词（可选，默认做最小追加）

- 定位：L3 `description: ... repo health check. Do not use for code edits.`
- 动作：在 `repo health check.` 后、`Do not use` 前插入一句。
- 文本：

```text
也用于增量/diff 聚焦审计、机器可读审计 JSON、修复台账与跨轮次趋势分析。
```

- 约束：保留“只读审计 / Do not use for code edits”边界；不加入“自动修复”等会改变技能定位的词。

#### E1 — §1 Prepare 末尾（现第 7 步，L18 之后）新增第 8、9 步

- 定位锚点：`7. 只给 diff/PR 时：标记为「diff 模式」……A5/A6 结合 CI 状态判断，并声明未覆盖的整仓维度。`
- 新增：

```markdown
8. 确认运行形态（用户未指定时按默认值执行，不反复追问）：
   - 范围模式：整仓 `full`（默认）/ `diff`（用户给定 base、branch、tag 或 merge-base）/ `incremental`（`--since`、`HEAD~N` 或上一轮审计记录的 commit；无法确定基点时显式回退 full 并在报告中声明原因）。
   - `focus`：`all`（默认）或 quality / security / architecture / performance / dependencies / compliance 子集；focus 只缩小扫描面，不豁免与该范围相关的 A1–A8、C1–C6、双轴审查与对抗复核条目。
   - `depth`：quick / standard / deep 只改变取证广度与子代理并发，不改变证据判定：任何深度下无证据不得评 🟢，P0/P1 必须经 Refuter 复核为 CONFIRMED。
9. 输出与落盘边界：默认在对话中按 `references/audit-report-template.md` 输出；仅当用户明确要求文件/JSON/台账/历史时才落盘——Markdown 报告默认 `docs/audit/<YYYY-MM-DD>-<scope>.md`，机器报告同名 `.json`，修复台账 `docs/audit/findings-ledger-<scope>.md`（或用户指定路径）。技能目录 `.trae/skills/engineering-audit/` 是只读资产，不得向其中写入 `.audit-history.yaml`、运行报告或台账。
```

#### E2 — §2 Verdict and evidence rules 末尾（L33 之后）追加“两轴”规则

- 定位锚点：`推断类发现必须经过第 3.3 节独立反驳后才可升级为 P0/P1 正式发现。`
- 新增：

```markdown
- 两个正交轴不得混用：**风险严重级**（P0–P3，回答“后果多严重、多快修”）与**达标判定**（🟢/🟡/🔴，回答“证据是否充分、是否可重放、是否纳门禁”）。对外机器报告可同时输出远程风格五档（critical/high/medium/low/info），映射见 [references/severity-mapping.md](references/severity-mapping.md)。
- 健康分/趋势分（若用户要求输出）只是跨轮次统计视图，**不得覆盖证据判定**：存在未关闭 P0 或关键项（A4/A5/A6、C2/C3）🔴 时总体结论仍为 🔴，不允许用高分稀释。
```

#### E3 — §3 Mandatory frameworks 新增 3.6（在 3.5 之后、`## 4.` 之前）

```markdown
### 3.6 六维补充检查、机器报告与修复闭环（可选增强）

在不替代 3.1–3.5 强制框架的前提下，按用户要求与仓库实际加载：

- **通用质量 / 性能 / 依赖 / 许可线索**：[references/generic-quality-performance.md](references/generic-quality-performance.md) 补充复杂度与函数长度阈值、资源泄漏、N+1/内存/低效算法、依赖 CVE/废弃/未使用、LICENSE 与 API 版本化。所有数值阈值只是人工排查入口，不是自动违规判决；命中必须给出具体后果与 `path:line`，纯风格问题最多 P3。
- **严重级与五档映射**：[references/severity-mapping.md](references/severity-mapping.md) 定义 critical/high/medium/low/info ↔ P0–P3、🟢🟡🔴 的关系，以及上下文升级/降级条件。
- **机器可读报告**：[schemas/audit-report.schema.json](schemas/audit-report.schema.json) 是报告字段契约；生成 JSON 后必须运行 `python .trae/skills/engineering-audit/scripts/validate_audit_report.py --report <report.json> --root <repo>`（无 `python` 试 `py -3`）。校验未通过不得声称“机器报告符合 schema / 可用于 CI 阻断”。正式 `findings` 数组只放 Refuter 判定 CONFIRMED 的项；REFUTED / NEEDS-EVIDENCE 进入 `refuted_findings` / `needs_evidence_findings` 附录数组。
- **修复台账与跨轮次趋势**：仅当用户要求跟踪修复时，按 [templates/fix-ledger-template.md](templates/fix-ledger-template.md) 在 `docs/audit/` 建立台账，规则与稳定指纹见 [references/findings-lifecycle.md](references/findings-lifecycle.md)。发现关闭必须附复验命令与输出证据，不接受“已修复”自述；趋势对比只在同 scope、同 schema 口径下进行。
- **自定义规则**：目标仓库存在 `.auditrules.yaml` 且用户要求启用时，按 [references/custom-rules.md](references/custom-rules.md) 执行当前支持的规则子集；规则命中只是候选发现，仍须进入 3.3 对抗复核，不得绕过证据规则直接成为正式结论。
```

#### E4 — §5 Execution order 第 8、9 步改写（L98–99）

- 定位原文：

```markdown
8. 写报告：总体结论、三问、A/C 判定表、等保映射表、正式发现（含复核状态）、已反驳/待补证附录、TCB、证据包现状、抽检链路、未检查/无法运行项、红旗、优先修复清单。
9. 只交报告；用户要求后再改代码。
```

- 替换为：

```markdown
8. 写报告：总体结论、三问、A/C 判定表、等保映射表、正式发现（含复核状态）、已反驳/待补证附录、TCB、证据包现状、抽检链路、未检查/无法运行项、红旗、优先修复清单。若同时产出机器 JSON：按 3.6 通过 `validate_audit_report.py` 校验；若用户要求台账/历史：按 findings-lifecycle 用稳定指纹登记或更新，**不得自动创建或追加 `.audit-history.yaml`**。
9. 审计全程只读：不改代码、不改配置、不执行部署/迁移/压测/破坏性命令；只交付报告与（用户明确要求的）审计产物。用户看完报告要求修复时，先完成报告，再只改用户点名的部分。
```

#### E5 — §6 Guardrails 末尾（L110 之后）追加 4 条

```markdown
- 复杂度、函数长度、TODO 数量等阈值只是排查线索而非违规判决；没有具体后果与证据的风格命中最多 P3，不得堆砌为正式发现。
- 不自动写 `.audit-history.yaml`、不自动建台账或报告文件；所有运行期产物落盘必须由用户明确要求，且只能进入 `docs/audit/` 或用户指定路径，绝不写入技能目录。
- JSON 报告未通过 `validate_audit_report.py` 时，不得宣称其符合 schema 或可直接用于 CI 阻断；健康分/趋势分不得覆盖证据判定与 P0 否决。
- incremental / focus / quick 等缩面模式必须在报告“审计范围与局限”写明未覆盖的整仓维度，不得把增量或快速结果表述为全量体检结论。
```

#### E6 — §7 资源索引表格末尾（L122 后）追加 7 行

```markdown
| [references/severity-mapping.md](references/severity-mapping.md) | 五档严重级 ↔ P0–P3 / 🟢🟡🔴 正交映射、上下文升降级 |
| [references/generic-quality-performance.md](references/generic-quality-performance.md) | 质量/性能/依赖/许可/资源泄漏通用补充清单（阈值仅为线索） |
| [references/findings-lifecycle.md](references/findings-lifecycle.md) | 发现稳定指纹、修复状态机、台账与跨轮次趋势口径 |
| [references/custom-rules.md](references/custom-rules.md) | `.auditrules.yaml` 支持子集、解释执行边界与 Refuter 要求 |
| [schemas/audit-report.schema.json](schemas/audit-report.schema.json) | 机器可读审计报告字段契约（本地扩展版，draft-07） |
| [templates/fix-ledger-template.md](templates/fix-ledger-template.md) | 修复台账模板（状态流转 + 复验证据列） |
| [scripts/validate_audit_report.py](scripts/validate_audit_report.py) | 报告 schema 与本地硬规则校验器（零第三方依赖，含 `--self-test`） |
```

> 说明：E0–E6 全部使用相对链接，与现有 §7 风格一致；新增文件必须先于或同批于 SKILL.md 改动落地，避免悬空链接。

---

### 3.2 `references/audit-checklist.md`（2 处）

#### C1 — §0 审计信息表（L11–19）追加 2 行

- 定位：`| 结论依据（一句话） | |` 之后。
- 新增行：

```markdown
| 审计模式与基点 | full / diff / incremental；base 或 since：；focus / depth： |
| 机器报告校验 | JSON 路径（如有）：；validate_audit_report.py 退出码与结果： |
```

#### C2 — 文末 §10 度量建议表之后（L211 后）新增 §11

```markdown
## 11. 六维通用补充检查（指针，不替代 A/C 主清单）

远程六维（质量/安全/架构/性能/依赖/合规）的通用操作清单已本地化到
[generic-quality-performance.md](generic-quality-performance.md)，严重级口径见
[severity-mapping.md](severity-mapping.md)。映射关系：

| 远程六维 | 本清单主承载条款 | 关系 |
|---|---|---|
| 代码质量 | C1 失败行为、C6 可读性、§9 红旗 | 阈值/正反例作为取证入口 |
| 安全 | A3 信任边界、等保 §1.1–1.4、stack-checks 各栈安全项 | 远程 OWASP 条目仅作补充扫描面 |
| 架构 | A1 契约、A2 决策、A3 边界 | 分层/循环依赖检查补充 A1/A3 |
| 性能 | A7 非正确性维度、stack-checks SQL/后台任务 | N+1/内存/算法清单为线索，需运行或 EXPLAIN 证据 |
| 依赖 | A3 依赖公理、A6 门禁、C6 仓库卫生 | CVE/废弃/未使用/锁定/许可证 |
| 合规 | 等保全篇、A8 人的判断留痕 | LICENSE/隐私/日志脱敏补充，不等同等保测评 |

判定纪律不变：每条仍需 `path:line` 或命令证据，推断类 P0/P1 走对抗复核，无证据最多 🟡。
```

---

### 3.3 `references/audit-report-template.md`（3 处）

#### R1 — §0 审计信息表（L11–20）追加 2 行

在 `| 结论依据（一句话） | |` 后追加与 C1 相同的两行（模式基点、机器报告校验），保持两个模板口径一致。

#### R2 — 新增两章并把原 §12 顺延为 §14

- 现有 §12「未检查项 / 无法运行项 / 审计局限」（L137–139）是收尾章，保留在最后。
- 在 §11 优先修复清单之后、原 §12 之前插入：

```markdown
## 12. 修复台账与跨轮次趋势（仅当用户要求跟踪）

- 台账路径：`docs/audit/findings-ledger-<scope>.md`（模板：`../templates/fix-ledger-template.md`）。
- 稳定指纹：每条发现使用 `fingerprint = sha1(维度/规则 + 仓库相对文件路径 + 归一化核心 claim)`，**剔除行号、时间戳、命令耗时、synced_at 等易变字段**；行号漂移不换 ID，同一问题跨轮次可追踪。
- 状态机：`open → in_progress → fixed_pending_verify → closed`；旁路 `wontfix / duplicate / false_positive`，旁路也必须写理由与批准/复核证据。
- 关闭证据：复验命令 + 关键输出（或 CI run 链接/截图编号）；仅有“已修复”自述不得关闭。
- 趋势口径：仅同 scope、同 schema_version、同指纹规则的轮次可比较；健康分为可选辅助指标（参考 `100 - P0×10 - P1×5 - P2×2 - P3×1`，可按五档映射换算），存在未关闭 P0 时总体结论强制 🔴。

| 轮次 | 日期 | base/HEAD | 模式 | P0 | P1 | P2 | P3 | 已关闭 | 健康分(可选) | 报告/台账 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | |

## 13. 机器可读输出（可选）

- JSON 路径：`docs/audit/<YYYY-MM-DD>-<scope>.json`（或用户指定）。
- Schema：`../schemas/audit-report.schema.json`（schema_version `1.0.0`，本地扩展版）。
- 校验命令与结果：

```powershell
python .trae/skills/engineering-audit/scripts/validate_audit_report.py --report <report.json> --root .
# 退出码：0 通过（可能有 warning）；1 存在 error；2 用法/IO 错误
```

- 正式 `findings` 仅含 `refutation.verdict = CONFIRMED`；`REFUTED` / `NEEDS-EVIDENCE` 分别进入 `refuted_findings` / `needs_evidence_findings`，不计入正式严重级统计。
- 校验未通过时，本节必须如实记录错误，不得宣称“机器报告可用于 CI 门禁”。
```

#### R3 — 原 §12 标题改编号

- `## 12. 未检查项 / 无法运行项 / 审计局限` → `## 14. 未检查项 / 无法运行项 / 审计局限`，内容不动。

---

### 3.4 `references/stack-checks.md`（新增 §5，L55 后）

标题：`## 5. 依赖、许可证、复杂度与资源泄漏（通用补充线索）`

内容规格（撰写时改编远程两份 checklist，不逐字复制）：

1. **依赖与漏洞命令矩阵（可用时运行并记录原始输出；不可用记入“无法运行项”）**

   | 生态 | 命令（按仓库实际包管理器选择） |
   |---|---|
   | npm | `npm audit --audit-level=high`；`npm outdated`（线索）；未使用依赖用 `depcheck` 但需人工确认真入口/动态引用 |
   | pnpm | `pnpm audit --audit-level high`；`pnpm outdated` |
   | yarn | `yarn audit`（classic）/ `yarn npm audit`（berry） |
   | Rust | `cargo audit`；配置 cargo-deny 时 `cargo deny check` |
   | JVM/Gradle | 已配置 OWASP dependency-check 时 `gradlew dependencyCheckAnalyze`；否则只做依赖版本与 lockfile 人工核对 |
   | Python | `pip-audit` 或 `safety check`（环境可用时） |

   检查点：lockfile 入库（与 `collect_evidence.py` lockfiles 对齐）、dependencies/devDependencies 错位、废弃/停止维护包、为小功能引入巨型依赖、版本范围失控；CVE 必须核对“当前实际解析版本 + 可利用前置条件”，不得把 audit 输出条数直接当正式发现。

2. **许可证合规线索**：根 `LICENSE` 是否存在；依赖许可证清单（可用 `license-checker`/`cargo license`/`pip-licenses` 时）；GPL/AGPL/LGPL 等传染性许可证与商业分发/SaaS 交付的兼容性需人工/法务确认，Agent 只标线索不下法律结论；本技能自身融合来源的 LICENSE 状态也在此类检查中如实记录。

3. **复杂度/长度阈值（仅人工入口，不是违规判决）**：圈复杂度 >20、函数 >60 行、嵌套 >3 层、单文件 >400 行、长参数列表/布尔旗标、TODO/FIXME/HACK 聚集——命中后必须阅读上下文，说明可维护性后果或缺陷关联；纯风格且无后果者最多 P3（与 `spec-axis-review.md` L85 护栏一致）。

4. **资源泄漏通用清单（补充 §2/§3）**：文件/流/Response/连接/事务在所有分支（含异常）关闭；数据库连接池与事务边界；事件监听、定时器、WebSocket/SSE/订阅、`AbortController` 与组件卸载清理；后台任务有界并发与取消路径（与 §1 Rust 后台任务、§2 Vue 清理项交叉引用，不重复展开）。

5. **API 版本化与兼容性**：公开 REST/错误码/事件 schema 的版本声明、向后兼容与废弃策略；与 A1 契约、错误码注册表和 `ofbiz-contract-check` 技能联动。

6. 节尾加来源脚注（见 §4.1 统一 footer 文案）。

---

### 3.5 `scripts/collect_evidence.py`（可选 P1：新增 `--diff-base`）

目的：为 `incremental` / `diff` 模式提供可重放的变更文件清单，避免 Agent 各自拼 git 命令造成口径漂移。**默认行为、文本输出、JSON 既有字段保持不变。**

- 改动点 A：`main()` argparse（L286–289）增加：

```python
ap.add_argument("--diff-base", default=None,
                help="输出该 ref...HEAD 的已跟踪变更文件与未跟踪文件，供 diff/incremental 模式使用")
```

- 改动点 B：`collect(root, diff_base=None)` 签名增加可选参数；在 `rep` 初始化后、git baseline 段内（约 L98 之后），当 `diff_base` 且 `code == 0` 时执行（subprocess list 传参，不经 shell，PowerShell 下无引号问题）：

```python
if diff_base:
    dc, tracked, derr = run(["git", "diff", "--name-only", f"{diff_base}...HEAD"], root)
    uc, untracked_all, _ = run(["git", "ls-files", "--others", "--exclude-standard"], root)
    existing = [p for p in (tracked.splitlines() + untracked_all.splitlines())
                if p and (root / p).exists()]
    rep["changed_files"] = {
        "base": diff_base,
        "tracked_diff": [p for p in tracked.splitlines() if p],
        "untracked": [p for p in untracked_all.splitlines() if p],
        "existing_in_worktree": sorted(set(existing)),
        "error": derr if dc != 0 else "",
    }
    if dc != 0:
        flags.append(f"A5/A6: --diff-base {diff_base} 解析或 diff 失败，应回退 full 模式并在报告声明：{derr[:160]}")
```

- 改动点 C：文本输出末尾（L318 说明行之前）当 `rep.get("changed_files")` 时打印 base、tracked/untracked/existing 计数与前 40 个文件。
- 约束：不修改 `summary.flags` 既有生成逻辑；新字段为追加；`--json` 自动包含。
- 若批准范围希望最小化，本项可整体取消，diff 文件清单改由 SKILL.md 指示直接运行 git 原命令（功能不缺失，只是口径未脚本化）。

---

## 4. 新增文件规格

### 4.1 `references/severity-mapping.md`

目的：解决“远程五档 vs 本地 P0–P3 vs 🟢🟡🔴”三套口径并存问题。

章节结构：

1. **两个正交轴**：严重级 = 风险/修复优先级（可随上下文升降）；判定 = 证据与门禁状态（🟢 必须机器证据）。一张二维说明表 + “P0 发现可以证据充分=🔴，也可以证据不足=🟡/待证；证据状态不改变风险级别”。
2. **映射表（默认口径，审计主持人可按上下文调整并记录理由）**：

   | 远程五档 | 本地优先级 | 典型情形（改编远程示例并本地化） | 总体结论影响 |
   |---|---|---|---|
   | critical | P0 | 越权/租户泄漏、密钥入库、注入、未鉴权管理口、数据损坏、等保硬伤（见 mlps §3） | 未关闭即总体 🔴 |
   | high | P1 | 可利用条件较苛刻的安全风险、N+1/长事务明显退化、契约漂移、关键错误路径被吞、缺关键测试 | 存在未闭环 P1 通常不得 🟢 |
   | medium | P2 | 局部可维护性/资源泄漏隐患、空 catch 但影响有限、重复逻辑有漂移风险、缺注释的复杂逻辑 | 总体最多 🟡 |
   | low | P3 | 命名/风格/次要版本过期/无后果坏味道 | 不阻断，计入趋势 |
   | info | —（记录不定级） | 观察项、待确认线索、REFUTED 之外的背景信息 | 不进正式 findings 统计 |

3. **上下文升降级规则（吸收远程并加本地护栏）**：
   - 升级：生产关键路径；涉及隐私/合规/资金/库存/归因；同类问题跨模块重复出现或一个发布周期未修；吞错发生在鉴权/支付/审计/订单链路。
   - 降级：仅测试/fixture/演示代码且与生产隔离；官方文档明确接受的已知风险且有补偿控制（必须在 TCB/风险台账留痕）。
   - **禁止降级**：已有 `path:line` 与利用路径的越权/注入/密钥/审计篡改类，不得以“风格问题/AI 误报”降级；争议走 Refuter。
4. **置信度标签**：high/medium/low 与 `[需确认]`/`[疑似]` 的使用；low 置信不得作为行动项（与远程一致），推断项必须经 Refuter。
5. **批量模式**：同模式多点位可汇总为一条 finding + 点位清单，但每个 P0/P1 点位仍需可定位证据；计数口径写入报告。
6. 来源 footer（统一文案）。

### 4.2 `references/generic-quality-performance.md`

定位：远程 `audit-dimensions.md` 与 `code-quality-checklist.md` 的**本地化摘编改写版**，是“操作清单与正反例库”，不新增强制流程（强制流程仍在 SKILL §3 与 audit-checklist）。

章节与要点：

1. 代码质量：死代码（import/变量/函数/导出/注释代码/恒假分支，需跨文件引用核实，警惕动态导出与插件 SPI）；重复（字符串/逻辑/配置魔数，重复 2 次以上且有漂移风险才升级）；复杂度（阈值见 stack-checks §5，仅入口）；命名（项目既有约定优先于通用 camelCase 表）；注释（过时/误导/声称与实现不符是证据问题，不只是风格）；TS 类型安全（any/断言/非空断言/@ts-ignore 需理由，与 stack-checks §2 合并引用）；错误处理（空 catch、`console.log` 式吞错、未 await 的 async、`.catch(()=>{})`，按失败所在链路定严重级）；资源泄漏（句柄/连接/监听/定时器）。
2. 安全（只保留远程通用扫描面并显式交棒本地强文件）：OWASP Top10 快速扫描清单（注入、认证、访问控制、敏感数据、安全配置、XSS/CSRF、依赖、XXE/反序列化、日志监控、SSRF）；每项末尾标注“正式判定与等保映射以 `mlps-level3.md`、`stack-checks.md` 和 Refuter 为准”，避免两套安全口径竞争。
3. 架构：分层违规、循环依赖、接口粒度、SRP、抽象程度、API 一致性；与 A1/A2/A3 绑定，发现必须说明边界被破坏后的具体代价。
4. 性能：N+1（循环内 DB/API、懒加载、逐条批量）、内存泄漏（无界缓存/监听器/闭包）、不必要分配与热路径正则重编译、低效算法（O(n²)/线性查找/深拷贝）、缓存机会（TTL/LRU/写穿透与一致性/失效风险）；性能结论需代码证据 + 运行/EXPLAIN/压测证据分级，静态怀疑最多 🟡（呼应 A4/A7 与项目“并发/性能承诺需真实环境证据”的教训）。
5. 依赖：与 stack-checks §5.1 同一命令矩阵（此处展开判定方法，stack-checks 保留速查）；lockfile、废弃、未使用、体积、dev/prod 错位、CVE 实际可达性。
6. 合规：LICENSE 兼容性线索、编码标准一致性（AGENTS.md/CONTRIBUTING/linter 优先）、日志脱敏（与 mlps §1.3/§1.6 一致）、个人信息（PIPL 最小化/同意/删除/导出授权）、API 版本化。
7. 每条检查项统一格式：`排查方法（grep/命令线索） → 需要的证据 → 常见误报/反例 → 映射 A/C/MLPS 条款`。
8. 来源 footer。

### 4.3 `references/findings-lifecycle.md`

定位：把远程修复跟踪能力与本地 C5（缺陷→沉淀闭环）、A8（人的留痕）及项目“去重哈希剔除易变字段”的教训固化为口径。

内容：

1. **稳定指纹规则**：
   - `fingerprint = sha1( schema 化维度/规则 ID + 仓库相对文件路径（正斜杠） + 归一化 claim（去行号、去空白、去时间/耗时/ID 前缀）)`。
   - 显式排除：行号、列号、时间戳、`synced_at/generated_at`、命令耗时、报告轮次、临时证据路径、随机 ID。
   - 行号漂移、措辞微调不换 ID；文件移动或根因变化（如从“未鉴权”变为“鉴权后缺租户过滤”）视为新发现并在台账关联旧 ID。
2. **状态机**（与模板一致）：
   - `open`（已 CONFIRMED 入账）→ `in_progress`（有 owner/计划）→ `fixed_pending_verify`（提交/PR + 自查）→ `closed`（独立复验通过，附命令/输出/CI）。
   - 旁路：`wontfix`（风险接受人书面理由，对应 A8/TCB 签字）、`duplicate`（关联主 AUDIT-ID）、`false_positive`（附 Refuter/复验证据）。
   - `REFUTED` 与 `NEEDS-EVIDENCE` 不进正式台账；后者补证 CONFIRMED 后才建账。
3. **台账字段**：AUDIT-ID、指纹、标题、严重级/五档、维度/轴、位置、首次/最近发现轮次、状态、owner、目标日期、PR/commit、复验命令与结果、关闭批准人、关联回归用例/规则/文档（C5 沉淀）。
4. **跨轮次趋势口径**：
   - 仅同 scope、同 schema_version、同指纹算法可比；一轮报告对应一个 immutable 快照（JSON+MD），台账是可变当前状态。
   - 指标：新增/已关闭/遗留/复发（同指纹 closed 后再次出现）/修复率/平均关闭时长（可选）；健康分公式与“P0 未关闭强制 🔴、分数仅展示”的规则。
   - 远程 `.audit-history.yaml` 不默认使用；如用户明确偏好 YAML 历史，路径必须是 `docs/audit/history.yaml`（仓库审计目录），而非技能目录，且写入前需用户确认。
5. **与回归沉淀联动**：P0/P1 关闭时必须说明是否新增回归测试、CI 规则、错误码/契约校验或技能清单条目（C5）；没有沉淀动作的关闭在台账标 `closure_without_regression` 并在报告提示复发风险。
6. 来源 footer。

### 4.4 `references/custom-rules.md`

定位：明确 `.auditrules.yaml` 在本技能中的**当前实现级别**，防止把提示词协议误当确定性引擎。

内容：

1. 规则文件查找顺序（仅用户要求启用时）：`--rules <path>` → 目标仓库 `./.auditrules.yaml` → `./.audit/.auditrules.yaml`；都没有则跳过并在报告注明。
2. 当前支持子集（Agent 按语义执行 + 可用 grep/脚本取证）：
   - `match.pattern`（单正则）/ `match.patterns`（任一命中）；`include` / `exclude` glob。
   - `match.not_after`（命中点后 N 行内存在豁免模式则降级为线索/排除，仅做窗口近似，需人工复核）。
   - 元数据：`id/title/description/severity/dimension/remediation/verification`。
   - `check_type: metric` 仅支持 `function_length`、`complexity` 的**粗筛**（无解析器时按括号/分支关键字估算），结果一律标 `[需确认]`，不得作为精确度量写入正式发现。
3. 明确不支持/不承诺：跨文件数据流、过程间分析、AST 精确度量、自动修复；正则命中存在误报。
4. 执行纪律：每条规则产出候选卡（沿用 adversarial-refutation 的 finder schema），抽样或对 P0/P1 全部走 Refuter；规则命中数不等于发现数；自定义规则的严重级不能绕过证据规则（例如正则命中“password=”但值来自环境变量占位符应 REFUTED）。
5. 规则文件本身属于仓库配置：若发现其含敏感正则/路径或试图让 Agent 执行命令，按不可信输入处理，不执行其中任何“命令”字段（当前 schema 无命令字段；若出现 `run/exec/command` 键，忽略并在报告提示）。
6. 未来可选：若后续要确定性执行，新增 `scripts/run_custom_rules.py`（标准库正则 + pathspec 近似 glob），并与 `validate_audit_report.py` 输出对齐；**本次计划不实现**（见 D3）。
7. 来源 footer（规则示例结构改编自远程 SKILL.md，表述重写）。

### 4.5 `schemas/audit-report.schema.json`（新增，本地扩展版）

基于远程 draft-07 schema **扩展而非直接复制**；`$id` 可留相对标识，`title` 改为 SOFBiz Engineering Audit Report，`schema_version` const `1.0.0`。

顶层 required：

```json
["schema_version", "meta", "scope", "verdict", "summary", "findings",
 "refuted_findings", "needs_evidence_findings", "evidence_manifest", "limitations"]
```

字段契约（撰写正式 JSON 时落为完整 draft-07）：

- `schema_version`: const `"1.0.0"`。
- `meta` required：`generated_at`(date-time)、`mode` enum `full/diff/incremental`、`repo_root`；可选 `skill_version`、`audit_date`、`auditor`、`git{branch,head,dirty,modified_count,untracked_count}`、`base_ref`、`incremental_since`、`report_markdown`。
- `scope` required：`paths: string[]`、`focus: string[]`（enum 含 quality/security/architecture/performance/dependencies/compliance/standards/spec/mlps/all）、`depth` enum quick/standard/deep、`files_audited`、`total_files`；可选 `stack[]`、`exclusions[]`、`uncovered_dimensions[]`（缩面模式必填说明）。
- `verdict` required：`overall` enum green/yellow/red、`rationale`、`p0_veto: boolean`（存在未关闭 P0 必须 true 且 overall=red）。
- `summary` required：`by_severity{p0,p1,p2,p3}`、`by_severity_five_tier{critical,high,medium,low,info}`、`by_axis{standards,spec,both,unclassified}`、`refutation{confirmed,refuted,needs_evidence}`；可选 `health_score`(0–100)、`health_score_formula`、`counts_basis`（如“同模式汇总”说明）。
- `findings[]` items required：
  - `id` pattern `^AUDIT-\d{3}$`；`title`；`severity` enum P0/P1/P2/P3；`five_tier` enum critical/high/medium/low/info；
  - `dimensions: string[]`（A1–A8/C1–C6/MLPS/security/performance/...）；`axis` enum standards/spec/both/none；
  - `location{file(required), line_start, line_end}`（相对仓库根正斜杠路径）；
  - `claim`、`evidence[]`（每项 `{type: path_line|command_output|ci_run|log|artifact, ref, excerpt?}`，至少 1 条）、`assumptions[]`、`impact`、`recommendation`、`confidence` enum high/medium/low；
  - `refutation{verdict: const CONFIRMED, reason, evidence[]}`；
  - `fingerprint`（sha1 40 位 hex）；`status` enum open/in_progress/fixed_pending_verify/closed/wontfix/duplicate/false_positive（默认 open）；可选 `owner`、`verification{command,result,evidence_ref}`、`regression_action`。
- `refuted_findings[]` / `needs_evidence_findings[]`：复用 finding 宽松 schema（允许 Refuter 非 CONFIRMED），分别要求 `refutation.verdict = REFUTED / NEEDS-EVIDENCE`。
- `axis_reviews`：`standards{counts by P 级}`、`spec{...}`，与报告 §4 表对齐（可选但推荐）。
- `mlps[]`：`{domain, verdict green/yellow/red/na, code_evidence[], ops_evidence_required[], gaps[]}`。
- `evidence_manifest` required：`commands_run[] {cmd, exit_code, output_ref?}`、`artifacts[] {path, kind, replayable}`、`collect_evidence{ran:boolean, json_ref?}`。
- `ledger`：可选 `{path, fingerprint_algorithm, last_round}`。
- `history[]`：可选轮次快照（仅用户要求趋势时），结构参考远程 history 但使用 P0–P3 计数。
- `limitations: string[]` required（允许空数组但字段必须存在）；`signoffs[] {role,name,date,decision}` 可选。

硬校验规则在 §4.7 由脚本实现（不依赖 `jsonschema` 第三方包，避免本机环境装包）。

### 4.6 `templates/fix-ledger-template.md`

本地化远程 `fix-tracking-template.md`，章节：

1. 头部：审计/台账 ID、scope、schema/fingerprint 版本、审计日期、最近更新、维护人；声明“台账是可变当前状态，JSON/MD 审计报告是 immutable 快照”。
2. 汇总表：按状态（open/in_progress/fixed_pending_verify/closed/wontfix/duplicate/false_positive）与按严重级双视图。
3. 明细表（每条 AUDIT-NNN 一节或一张宽表 + 详情块）：位置、指纹、维度/轴、发现日期、owner/目标日期、状态时间线（发现→指派→开始→PR/commit→复验→关闭）、修复方案 diff 摘要、**复验命令 + 结果 + 证据链接**、关闭批准人、回归沉淀（测试/CI/规则/文档）。
4. 跨轮次趋势表：轮次/日期/base-HEAD/模式/各严重级/新增/关闭/复发/修复率/健康分(可选)/报告链接。
5. 状态流转规则（与 `findings-lifecycle.md` §2 一致，模板内保留一份精简图）。
6. 来源 footer。
7. 模板中不得预填任何 SOFBiz 真实漏洞或示例密钥；如需示例，使用明显占位符（`AUDIT-000`、`path/to/file.ts:00`）。

### 4.7 `scripts/validate_audit_report.py`（新增）

目标：零第三方依赖（仅 stdlib：argparse/json/re/pathlib/sys/tempfile），Windows PowerShell 可运行，UTF-8 输出。

CLI：

```powershell
python .trae/skills/engineering-audit/scripts/validate_audit_report.py --report <json> [--root <repo>] [--strict]
python .trae/skills/engineering-audit/scripts/validate_audit_report.py --self-test
```

校验层次：

1. JSON 可解析、顶层 required 与 enum/type/pattern（手写最小校验器，覆盖 §4.5 全部 required 与枚举；若检测到已安装 `jsonschema` 可选地用它做完整 draft-07 校验，但不依赖）。
2. 跨字段硬规则（本地特色）：
   - `findings[*].id` 唯一且匹配 `^AUDIT-\d{3}$`；`fingerprint` 为 40 位 hex 且在报告内唯一。
   - 正式 findings 每条：`evidence` 非空且至少一条 `path_line`（带 file）或 `command_output/ci_run`（带 ref）；`refutation.verdict == "CONFIRMED"`；P0/P1 必须有 Refuter reason+evidence，否则 error。
   - `refuted_findings` 中每项 verdict 必须 REFUTED；`needs_evidence_findings` 必须 NEEDS-EVIDENCE；若同一 ID 同时出现在正式数组 → error。
   - `summary.by_severity` 计数与正式 findings 实际分级一致（warning 或 error：默认 error，防止统计漂移）。
   - 存在 `severity=P0` 且 `status != closed` 的正式 finding → `verdict.overall` 必须 `red` 且 `p0_veto=true`，否则 error；P0 已 closed 时要求 `verification.evidence_ref` 非空，否则 error。
   - `location.file` 为相对路径且 `--root` 下文件存在 → 不存在记 error；`line_start` 不超过文件行数（可读时；无法读取记 warning）。
   - `schema_version` 必须为 `1.0.0`；`limitations` 字段存在；incremental/diff/quick 模式下 `scope.uncovered_dimensions` 为空 → warning（`--strict` 时升 error）。
   - 报告内引用的 `evidence_manifest.commands_run` 与 findings evidence 的 `ref` 命名可不一致时只做格式提醒，不做 join 强校验（避免误报）。
3. 输出：`PASS` / `FAIL` + 分组 `[ERROR]` / `[WARN]`；退出码 0（无 error）/1（有 error）/2（用法或 IO 错误）；`--strict` 时 warning 也返回 1。
4. `--self-test`：用 `tempfile` 在系统临时目录构造 2 份最小报告：
   - valid：1 条 CONFIRMED P2，证据/指纹/附录齐全 → 期望退出 0；
   - invalid：1 条 P0 无证据且未经 Refuter、overall 误标 green、计数不一致 → 期望退出 1 且错误信息包含关键规则名。
   不向仓库写入任何测试文件；自检结束清理临时目录。
5. 文件头 docstring 注明：校验器只验证报告结构与本地证据硬规则，**不证明审计结论本身正确**。

---

## 5. 明确不引入的远程资产（及理由）

| 远程资产 | 处理 | 理由 |
|---|---|---|
| `install.sh` / `install.ps1` / `uninstall.*` | 不复制 | 面向 `~/.claude/skills` 全局安装；当前是 Trae 项目级技能，路径与机制不同；`irm | iex` 形式有供应链风险 |
| `.github/workflows/ci.yml` 及其 mlc config | 不并入产品 `.github/workflows/` | 那是技能仓库自检（命名/链接/fixture tsc）；SOFBiz 产品 CI 有自己的门禁，技能 CI 化属独立后续决策（D4） |
| `.audit-history.yaml` + 自动追加逻辑 | 不引入自动写盘 | 与本地“只读审计、写盘需明确要求”冲突；趋势能力由 `findings-lifecycle.md` + 可选 `docs/audit/history.yaml` 承接 |
| Claude frontmatter：`context: fork`、`allowed-tools`、`platforms`、`metadata.hermes`、`user-invocable` | 不复制 | Trae 技能仅需 `name/description`；未知字段可能造成兼容噪音；版本号写正文 |
| `examples/sample-audit-report.md` | 不复制 | 是“修复后 0 发现/100 分”样本，不能证明检出能力；其模板合理字段已吸收进本地模板与 schema |
| `test-fixture/` 整套 | 默认不复制（D3 可选） | 无 expected-findings 断言的 fixture 不能验证技能；Agent 技能也无自动执行引擎。validate 脚本用 `--self-test` 覆盖机器校验侧 |
| README 营销表述（“独此一家”“30 秒”等） | 不引入 | 无可重放证据，违背技能自身的证据纪律 |
| 远程五档健康分作为总评分 | 降级为可选趋势字段 | 公式简单且可被刷分；P0/🔴 否决权优先 |
| 远程默认严重级表（如空 catch 一律 medium） | 改写为上下文相关 | SOFBiz 存在支付/鉴权/审计/订单归因链路，吞错可能 P0/P1 |

---

## 6. 实施步骤（依赖排序）

> 全部操作限定在 `.trae/skills/engineering-audit/` 与本计划文档；使用 Edit/Write，不使用 shell 写文件。每步完成后可在 Todo 中勾选。

1. **Step 0 基线与边界确认**
   - `git status --short -- .trae/skills/engineering-audit .trae/documents` 确认该目录当前是否干净、是否已有他人改动；记录 `git rev-parse HEAD`。
   - 采用 §10 默认决策（D1 原创摘编+来源标注；D2 执行 #5 `--diff-base`；D3 不建 fixture；D4 不改产品 CI）。若用户在审批时另有选择，按审批意见调整本计划。
2. **Step 1 新建严重级映射** `references/severity-mapping.md`（其他新文件引用它，先落地）。
3. **Step 2 新建三份 references**：`generic-quality-performance.md` → `findings-lifecycle.md` → `custom-rules.md`，全部带统一来源 footer。
4. **Step 3 新建 schema** `schemas/audit-report.schema.json`（先作为字段契约）。
5. **Step 4 新建台账模板** `templates/fix-ledger-template.md`。
6. **Step 5 新建校验器** `scripts/validate_audit_report.py`，立即运行 `--self-test` 与 `py_compile`，不通过先修脚本。
7. **Step 6（D2）扩展** `scripts/collect_evidence.py` 增加 `--diff-base`，回归默认 `--json` 与无参数文本输出，确认既有字段/FLAGS 不漂移。
8. **Step 7 改 `SKILL.md`**：按 E0–E6 接线（此时所有被链接文件均已存在，无悬空链接）。
9. **Step 8 改三份现有文档**：`audit-checklist.md`（C1/C2）→ `audit-report-template.md`（R1–R3，注意原 §12 重编号）→ `stack-checks.md`（S1）。
10. **Step 9 全量验证**（§7）。
11. **Step 10 交付摘要**：用 `git status --short` 与 `git diff --stat -- .trae/skills/engineering-audit` 核对实际改动文件清单与 §2 总表一致；向用户汇报，**不 git add/commit**（除非用户明确要求）。

---

## 7. 验证方案（PowerShell 5，命令可重放）

> 本机 Python 命令优先 `python`，若不可用试 `py -3`。终端 cwd 使用工作区根 `D:\studying\Carpfamily\SOFBiz`。

1. **Python 语法编译（两个脚本）**

```powershell
python -m py_compile .trae/skills/engineering-audit/scripts/validate_audit_report.py .trae/skills/engineering-audit/scripts/collect_evidence.py
```

期望：无输出、退出码 0。

2. **校验器自检**

```powershell
python .trae/skills/engineering-audit/scripts/validate_audit_report.py --self-test
```

期望：valid 用例 PASS（exit 0），invalid 用例被自检捕获并报告“预期 FAIL 符合”，整体 exit 0；临时目录自动清理。

3. **JSON schema 自身合法性**

```powershell
python -c "import json,io; json.load(io.open('.trae/skills/engineering-audit/schemas/audit-report.schema.json', encoding='utf-8')); print('schema json ok')"
```

4. **取证脚本回归（默认 JSON 不被破坏；输出落临时文件避免刷屏）**

```powershell
python .trae/skills/engineering-audit/scripts/collect_evidence.py --root . --json | Out-File -Encoding utf8 $env:TEMP\sof_biz_ce.json; "exit=$LASTEXITCODE"; python -c "import json,io,os; d=json.load(io.open(os.environ['TEMP']+'/sof_biz_ce.json',encoding='utf-8-sig')); print(d['git']['branch'], d['summary']['flag_count'], 'changed_files' in d)"
```

期望：`exit=0`；打印当前分支、FLAG 数与 `False`（未传 `--diff-base` 时不应出现 changed_files 键，或出现为空——以实现为准，但既有字段必须存在）。

5. **`--diff-base` 新功能冒烟（D2 执行时）**

```powershell
python .trae/skills/engineering-audit/scripts/collect_evidence.py --root . --diff-base HEAD~1 --json | Out-File -Encoding utf8 $env:TEMP\sof_biz_ce_diff.json; "exit=$LASTEXITCODE"; python -c "import json,io,os; d=json.load(io.open(os.environ['TEMP']+'/sof_biz_ce_diff.json',encoding='utf-8-sig')); cf=d.get('changed_files',{}); print(cf.get('base'), len(cf.get('tracked_diff',[])), len(cf.get('existing_in_worktree',[])))"
```

期望：exit 0，打印 `HEAD~1` 与变更文件计数；若仓库历史不足或 HEAD~1 不可解析，FLAGS 中出现 A5/A6 提示且脚本仍 exit 0（采集器不因 git 错误退出）。

6. **Markdown 相对链接完整性**：用 Glob/LS 列出 `SKILL.md` §7 与各文档引用的 `references/*`、`schemas/*`、`templates/*`、`scripts/*`，逐个确认存在（实施 Agent 在 Step 9 用工具核对，等价于远程 CI 的链接检查但范围限定本技能）。

7. **编辑器诊断**：所有编辑完成后调用 GetDiagnostics（重点两个 .py 与 schema .json；Markdown 若无诊断器则以链接检查为准）。

8. **技能资产只读回放（轻量，可选）**：不触发完整 SOFBiz 审计（耗时长）；由用户在审批后决定是否立刻用新技能对一个小模块（如 `.trae/skills/ofbiz-contract-check` 自身或指定插件目录）做一次 dry-run，报告输出到对话或 `$env:TEMP`，验证新索引可被加载、校验器可对合成/真实 JSON 工作。**不主动写 `docs/audit/`。**

---

## 8. 风险与处理

| 风险 | 影响 | 处理/回滚 |
|---|---|---|
| 远程 README 标 MIT 但无 LICENSE，逐字复制有授权瑕疵 | 合规风险 | 默认采用“结构/思想借鉴 + 本地原创改写 + 来源 commit 标注”，不大段逐字复制；D1 由用户确认权利后再决定是否逐字摘编。 footer 如实说明 |
| 三套严重级/评分口径混淆，报告自相矛盾 | 审计严谨性下降 | severity-mapping 明确正交轴；schema 同时存 P 级与五档并由校验器核对计数；健康分降级可选且 P0 否决 |
| 技能上下文膨胀、触发误命中 | Agent 加载负担/误触发 | SKILL.md 只加接线与短摘要，细节全部放 references 按需读取；description 仅追加少量触发词，保留只读定位 |
| 自动写 `.audit-history.yaml`/台账违背只读承诺 | 污染工作区、违背技能纪律 | 所有写盘 opt-in，默认对话输出；技能目录永不写入；校验器自检只用 tempfile |
| 正则/阈值类规则误报（尤其自定义规则与复杂度） | 产生噪声发现，损害可信度 | 阈值仅作线索；候选发现强制走 Refuter；低置信不行动；metric 粗筛标 `[需确认]` |
| schema 与报告模板/脚本漂移 | 机器契约失效 | schema 为唯一字段源；模板字段与之一一对应；validate 脚本校验计数与枚举；Step 9 链接与 JSON 校验 |
| `collect_evidence.py` 改动影响既有审计/CI 习惯 | 回归风险 | 仅追加可选参数与输出字段，不改既有字段与默认行为；Step 7 做默认 JSON 回归；如有异常立即回滚该文件（其余新增文件不受影响） |
| Windows PowerShell 5 编码/引号问题 | 验证命令失败 | Python 文件统一 UTF-8、subprocess list 传参；JSON 经文件与 `Out-File -Encoding utf8` 读取时用 `utf-8-sig`；不在 ps1 脚本中持久化 |
| 工作区存在其他未提交改动，混入本次 diff | 提交/回滚困难 | Step 0 先看状态；所有 Edit/Write 路径限定在技能目录与 `.trae/documents/`；结束用 `git diff --stat` 核对；不执行 `git add -A`、不提交 |
| 远程示例/CI 被误当“有效性证明” | 错误宣称技能经过验证 | 计划与 SKILL 均明确：远程 CI 未测技能检出率；本地仅完成资产级与校验器自检；真实审计有效性需后续回放或合成 fixture（D3） |
| 融合后技能仍可能漏报（无 AST/数据流引擎） | 审计覆盖预期过高 | custom-rules 与 generic 文档显式声明静态线索边界；A4 验证强度与“未检查项”章节要求写明局限；不承诺 OWASP 全量自动覆盖 |

**整体回滚**：所有改动集中在一个目录，批准后若不满意且未提交，可按文件清单 `git checkout -- .trae/skills/engineering-audit`（仅对已跟踪文件）并删除 7 个新增文件与本计划文档；执行阶段不会自行做任何破坏性 git 操作，删除前会再次列出清单确认。

---

## 9. 完成定义（DoD）

1. §2 总表中 12 个文件全部落地（若 D2 取消 #5，则为 11 个，并在交付说明注明）。
2. `SKILL.md` 新增 E0–E6，相对链接全部可解析；原有 A/C、双轴、Refuter、等保章节正文未被删改（仅允许 E2/E4/E5 的追加与 E4 第 9 步强化）。
3. 两个 Python 脚本 `py_compile` 通过；`validate_audit_report.py --self-test` 符合预期；`collect_evidence.py` 默认 `--json` 字段与退出码无回退。
4. schema 是合法 JSON，且校验器实现 §4.5 全部 required/enum 与 §4.7 硬规则（P0/P1 证据 + CONFIRMED、P0 否决、附录分离、计数一致）。
5. 台账模板与 findings-lifecycle 的状态机/指纹/趋势口径一致；模板无真实密钥/真实漏洞数据。
6. 不引入 §5 清单中的任何资产；不修改 `.github/workflows/`、产品代码、`medusa/`、`plugins/`、OFBiz 相关文件。
7. `git status --short` 显示的变更路径全部位于 `.trae/skills/engineering-audit/` 与 `.trae/documents/engineering-audit-skill-fusion_plan.md`；向用户给出文件级 diff 摘要与验证证据（命令结果），不提交。

---

## 10. 审批时可调整的默认决策

- **D1 版权策略（默认 A）**
  - A. 结构/思想借鉴 + 本地原创改写 + 来源 commit 与“上游缺 LICENSE”标注（安全，可立即执行）。
  - B. 用户确认 `qwert702/skill-engineering-audit` 为本人仓库或已补 MIT `LICENSE` 后，允许更大段逐字摘编并保留 MIT 声明。
- **D2 `collect_evidence.py --diff-base`（默认执行）**：执行则增量/diff 口径脚本化；取消则只在文档中规定 git 命令流程，改动文件从 12 降为 11。
- **D3 技能自测夹具（默认不建）**：如需“植入缺陷 → 期望发现”的人工/子代理回放夹具，可在 `.trae/skills/engineering-audit/tests/fixtures/` 增加最小合成样例与 `expected-findings.json`（不进产品构建、不接产品 CI）；注意它不能被自动化判定为 Agent 检出率，除非另建评测流程。
- **D4 是否把技能校验接入 CI（默认不改）**：后续可在产品 `.github/workflows/` 增加独立 job 运行 `py_compile`、`validate --self-test`、链接检查与 `collect_evidence.py` 冒烟；本次不做，避免扩大变更面。

---

## 11. 批准后的执行入口

批准本计划后，实施 Agent 将按 §6 顺序执行，并在完成后按 §7 提供可重放验证证据与 §9.7 的文件清单。若执行中发现计划与仓库事实冲突（例如目标文件锚点已变化），暂停对应编辑并回到本计划更新差异，不擅自扩大范围。
