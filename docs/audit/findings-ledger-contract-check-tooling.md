# 修复台账：OFbiz 契约检查器与 engineering-audit 技能资产

> 台账是可变的当前状态；审计报告快照不可变。本台账按 engineering-audit 技能的修复台账口径补建，用于追踪 AUDIT-001～007 与 D3/D4 增强项的修复载体、复验证据和提交边界。
>
> 本文件由 AI 依据会话内已执行的命令输出与 Git 历史整理；最终 `closed` 仍需远端 CI 运行号或具名独立复核/批准，AI 不代签。
>
> **迁移说明（2026-12-26 第二阶段）**：通用 `engineering-audit` 核心已迁出本仓库，源码级 CI 由独立全局技能源维护；SOFBiz 项目画像与 profile 校验器位于 [.trae/skills/sofbiz-audit-profile/](../../.trae/skills/sofbiz-audit-profile/SKILL.md)，仓库 CI 改为 [sofbiz-audit-profile.yml](../../.github/workflows/sofbiz-audit-profile.yml)。本台账保留迁移前路径、旧 CI 名称和证据锚点作为历史记录；当前工作区删除尚未提交，迁移前提交（含 `3bb94c7`）仍保留旧文件。

---

## 0. 台账元信息

| 项 | 内容 |
|---|---|
| 台账 ID / Scope | `LEDGER-20261226-contract-check-tooling` / `.trae/skills/ofbiz-contract-check`、`.trae/skills/engineering-audit` D3/D4、相关 CI/测试/契约文档 |
| 审计发现基线 | `1f866f878864b6970657a460383e05b6f874cb06`（上一轮只读审计与会话交接记录中的基线） |
| 建账时 HEAD | `02a9f1b8011641843d5274ae080f229419a1a84f`（`main`） |
| 建账时 `origin/main` | `02a9f1b8011641843d5274ae080f229419a1a84f`；`4b6ccd23250ce70cc7e3446ff2ca06396e0e09af` 已包含在远端跟踪分支 |
| 修复载体 | `4b6ccd23250ce70cc7e3446ff2ca06396e0e09af` `feat: deliver M3-A multi-store order split` |
| Schema / 台账口径 | 审计报告 schema `1.0.0`；指纹口径见 [findings-lifecycle.md](../../.trae/skills/engineering-audit/references/findings-lifecycle.md) |
| 建立日期 / 最近更新 | 2026-12-26 / 2026-12-26 |
| 维护人 | Trae 辅助整理；关闭批准人待具名 |
| 关联报告 | [2026-12-25-sofbiz.md](./2026-12-25-sofbiz.md)（整仓审计报告；AUDIT-001～007 为后续契约检查器专项审计编号，专项报告原文未落盘 `docs/audit/`） |

### 0.1 提交边界说明

建账时核对发现：AUDIT-001～007 与 D3/D4 的代码、测试、CI 和文档改动均已进入提交 `4b6ccd2`，且当前工作区中这 12 个目标路径相对 `HEAD` 无差异、暂存区为空。因此无法再创建一个只包含这些代码文件的新提交，除非制造空提交或改写已推送历史。

`4b6ccd2` 是一个**混合范围提交**：除本台账记录的契约检查器/技能资产改动外，还包含 M3-A 多店铺拆单、直播安全、engineering-audit 既有融合、规格与运行日志等文件。本台账不把它追溯描述为“专用审计修复提交”，也不通过 rebase/force-push 拆分已推送历史。

本次台账提交只新增并提交本文件；其他工作区修改与未跟踪日志均不暂存。若后续要求拆分 `4b6ccd2`，需另行明确授权历史改写、强推与并发会话协调方案。

---

## 1. 汇总视图

### 1.1 按状态

| 状态 | 数量 | 说明 |
|---|---:|---|
| open | 0 | 无未开始项 |
| in_progress | 0 | 无正在修改项 |
| fixed_pending_verify | 7 | AUDIT-001～007 均已有修复载体和本地复验证据；待远端 CI/独立关闭批准 |
| closed | 0 | 本台账不替代具名关闭批准或远端 CI 证据归档 |
| wontfix / duplicate / false_positive | 0 | 无 |
| **合计** | **7** | 仅统计 AUDIT 正式发现；D3/D4 为增强项，见 §4 |

### 1.2 按严重级（未关闭口径）

| 严重级 | 五档 | 未关闭 | 其中超期 | 已关闭累计 | 备注 |
|---|---|---:|---:|---:|---|
| P0 | critical | 0 | 0 | 0 | 本轮专项审计未登记 P0 |
| P1 | high | 0 | 0 | 0 | 本轮专项审计未登记 P1 |
| P2 | medium | 3 | 0 | 0 | AUDIT-001、AUDIT-002、AUDIT-005；按首批优先项与工具链影响补登 |
| P3 | low | 4 | 0 | 0 | AUDIT-003、AUDIT-004、AUDIT-006、AUDIT-007 |

> 严重级说明：AUDIT-003/004/006/007 在任务交接中明确归为后续 P3 批次；AUDIT-001/002/005 属于首批高优先级工具契约与回归防护项，台账按 P2 补登。若后续找到原始专项审计快照，应以快照中的正式定级为准并在本台账留痕调整原因。

---

## 2. 发现明细

### AUDIT-001：`--json` 成功路径混入非 JSON 摘要

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `4b571886c72fc517c0d4fb2a57ca7cd5b322f41b` |
| 严重级 / 五档 | P2 / medium |
| 维度 / 轴 | C1/C2/A6 ／ Both（机器契约与文档承诺一致性） |
| 主位置 | [check_consistency.py:403-405](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L403-L405) |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |
| 回归沉淀 | [contract-checker.test.mjs:108](../../scripts/tests/contract-checker.test.mjs#L108)、[:120](../../scripts/tests/contract-checker.test.mjs#L120) |

**问题与证据**

- Claim：`--json` 模式的成功或检查失败 stdout 必须只有一个可 `JSON.parse` 的对象，不能追加人类摘要。
- 修复：JSON 报告打印后立即以 `0/1` 退出；人类摘要仅在非 JSON 模式输出。
- 复验：真实仓库 JSON 测试与未注册码退出码 `1` 测试均通过；实跑输出 `"ok": true`、`"problems": []`。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | `4b6ccd2` 已含修复；Node 联合测试 17/17，待远端 CI 运行号归档后关闭 |

---

### AUDIT-002：XML/IO/缺失路径错误未稳定满足退出码 `2` 与干净诊断契约

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `3eb30d2fabb2afc611d4c8487405965ae8cc12d9` |
| 严重级 / 五档 | P2 / medium |
| 维度 / 轴 | C1/C2/A5 ／ Standards |
| 主位置 | [check_consistency.py:31-35](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L31-L35)、[:253-261](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L253-L261)、[:431-442](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L431-L442) |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |
| 回归沉淀 | [contract-checker.test.mjs:148](../../scripts/tests/contract-checker.test.mjs#L148)、[:164](../../scripts/tests/contract-checker.test.mjs#L164)、[:181](../../scripts/tests/contract-checker.test.mjs#L181) |

**问题与证据**

- Claim：XML 解析失败、必要路径缺失、文件 IO 或编码错误属于检查器无法执行，应返回退出码 `2`；人类模式输出干净 `[FATAL]` 诊断且无 traceback，JSON 模式输出单个 fatal JSON。
- 修复：新增 `ContractCheckFatalError`，统一包装 XML/IO 异常；顶层捕获 fatal、`OSError` 与 `UnicodeError`；缺失路径输出 `missing_paths`。
- 复验：坏 XML 人类模式、坏 XML JSON 模式、缺失路径 JSON 三个负向夹具测试均通过。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | 本地负向测试与真实仓库 JSON 冒烟通过；待 CI 远端证据 |

---

### AUDIT-003：Medusa 跨行 `res.status(...)` 与业务 `code` 未关联

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `bf665442b22a30bcfb629133ca7a8d0d32b51468` |
| 严重级 / 五档 | P3 / low |
| 维度 / 轴 | C1/C6 ／ Standards + Spec（HTTP 状态与错误码契约） |
| 主位置 | [check_consistency.py:158](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L158)、[:301-302](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L301-L302) |
| 当前真实仓库样本 | [route.ts:131-134](../../medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L131-L134)（动态 `res.status(status)`，按设计进入人工复核） |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |
| 回归沉淀 | [contract-checker.test.mjs:191](../../scripts/tests/contract-checker.test.mjs#L191)、[:216](../../scripts/tests/contract-checker.test.mjs#L216) |

**问题与证据**

- Claim：原解析器容易漏掉 `res.status(502)` 与下一行 `json({ code: 50202 })` 的跨行关联，也无法区分静态一致与动态状态。
- 修复：新增 `_resolve_http_status()`，支持同行、向上最多 8 行的前置状态和 dynamic/unresolved 来源；报告输出 `http_aligned_sites` 与 `http_alignment_unverified`。
- 复验：当前仓库实跑为 66 个数字码站点、65 个静态对齐、1 个 `dynamic` 待人工复核；跨行一致/不一致两个夹具测试通过。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | 已知动态样本被显式标为人工复核，不计为静态通过；待远端 CI 归档 |

---

### AUDIT-004：错误码注册表解析可被任意 Markdown 表第二列误采集

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `adb693ffb35957f16067a25394add149826962df` |
| 严重级 / 五档 | P3 / low |
| 维度 / 轴 | C1/C5/Spec ／ Spec（注册表唯一事实源） |
| 主位置 | [check_consistency.py:107](../../.trae/skills/ofbiz-contract-check/scripts/check_consistency.py#L107) |
| 契约修正 | [error-codes.md:22-23](../../contracts/errors/error-codes.md#L22-L23)、[:84-86](../../contracts/errors/error-codes.md#L84-L86) |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |
| 回归沉淀 | [contract-checker.test.mjs:138](../../scripts/tests/contract-checker.test.mjs#L138) |

**问题与证据**

- Claim：不能把“旧临时码/新注册码”“序号/编号”等普通 Markdown 表的第二列数字当作正式错误码；只有 `HTTP | code | ...` 表头加 Markdown 分隔行的表才是注册表。
- 修复：新增 `_split_md_row()` 与 `_iter_named_code_tables()`，数字码和字符串码采集均改为表头感知；同时将实际已在服务层 `fail()` 使用的 `40104`、`40301` 补登到 §2，并澄清 §3 传输层错误默认不进入业务信封。
- 复验：非注册表 `99999` 不会被采集的夹具测试通过；真实仓库识别 34 个数字注册码、5 个字符串注册码，检查结果 `problems: []`。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | 契约文档与解析器口径已对齐；待远端 CI 归档 |

---

### AUDIT-005：检查器缺负向夹具和自动化测试

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `eb4229a54e2e05b7541b97ef811403cd463d41ff` |
| 严重级 / 五档 | P2 / medium |
| 维度 / 轴 | C3/C4/C5 ／ Standards |
| 主位置 | [contract-checker.test.mjs](../../scripts/tests/contract-checker.test.mjs) |
| CI 沉淀 | [sofbiz-ci.yml:43-44](../../.github/workflows/sofbiz-ci.yml#L43-L44) |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |

**问题与证据**

- Claim：只有真实仓库正向冒烟，无法证明 JSON 纯度、退出码 2、坏 XML、缺失路径和跨行状态等错误路径被锁定。
- 修复：新增基于 `node:test` 与 `spawnSync` 的 8 个测试；夹具在系统 TEMP 创建最小仓库，不向仓库写运行产物；CI 联合运行 `contracts.test.mjs` 与 `contract-checker.test.mjs`。
- 复验：本机 Node v22.23.5 联合运行 17 个测试，结果 17 pass / 0 fail。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | 本地 17/17 通过；待 GitHub Actions 远端运行号 |

---

### AUDIT-006：SKILL.md 根目录、JSON/退出码与 PowerShell 命令说明偏差

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `c133ab28f6a1a063310fcbf77db766f5fbcc3ff3` |
| 严重级 / 五档 | P3 / low |
| 维度 / 轴 | A5/A6/C6 ／ Standards |
| 主位置 | [ofbiz-contract-check/SKILL.md:23-35](../../.trae/skills/ofbiz-contract-check/SKILL.md#L23-L35)、[:55](../../.trae/skills/ofbiz-contract-check/SKILL.md#L55) |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |

**问题与证据**

- Claim：文档需与 `parents[4]` 根定位、`--json` 纯 JSON、退出码 `0/1/2`、动态 HTTP 状态人工复核和 Windows PowerShell 5 命令保持一致。
- 修复：修正根目录四跳说明；补充检查器自测命令；将 Redocly 手工命令改为 PowerShell 5 可执行的 `npm --prefix ...` 形式，并保留 CI/bash 等价口径。
- 复验：按文档中的联合测试命令在本机复跑通过；YAML 与 Markdown 相对链接由技能资产校验器覆盖。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | 文档命令已在本机 PowerShell 5 环境验证；待远端 CI |

---

### AUDIT-007：缺少 Python 字节码/缓存忽略规则

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `996d57e30b49cc8779ecd9ef2fc5974792ae95d6` |
| 严重级 / 五档 | P3 / low |
| 维度 / 轴 | C6/A5 ／ Standards |
| 主位置 | [.gitignore:46-48](../../.gitignore#L46-L48) |
| 回归断言 | [contracts.test.mjs:38-39](../../scripts/tests/contracts.test.mjs#L38-L39) |
| 修复载体 | `4b6ccd2` |
| 当前状态 | `fixed_pending_verify` |

**问题与证据**

- Claim：Python 编译/测试会生成 `__pycache__/` 与 `*.pyc/*.pyo`，若未忽略可能污染 `git status` 或误提交运行产物。
- 修复：新增 `__pycache__/` 与 `*.py[cod]`，并在既有 `.gitignore` 契约测试中加入断言。
- 复验：联合测试中的 `.gitignore` 保护用例通过；实施过程中生成的技能 `__pycache__` 已清理，最终 Glob 未发现技能目录残留。

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据 |
|---|---|---|---|
| 2026-12-26 | 发现 → fixed_pending_verify | Trae 辅助 | 规则与测试断言已入库；待远端 CI 归档 |

---

## 3. 复验证据包（2026-12-26 建账时复跑）

### 3.1 Node 契约测试

本机 `node` 不在 PATH，使用仓外工具链绝对路径；CI Ubuntu 可直接使用 `node`。

```powershell
& 'D:\studying\Carpfamily\tools\node-v22.23.5-win-x64\node.exe' --test scripts/tests/contracts.test.mjs scripts/tests/contract-checker.test.mjs
```

关键结果：

```text
# tests 17
# pass 17
# fail 0
# cancelled 0
# skipped 0
```

### 3.2 契约检查器 JSON 冒烟

```powershell
python .trae/skills/ofbiz-contract-check/scripts/check_consistency.py --json
```

关键结果：退出码 `0`，JSON 中 `"ok": true`、`"problems": []`；`registered` 含 `40104`、`40301`；`medusa_codes` 为 66 个数字站点、65 个静态对齐、1 个 `dynamic` 人工复核项。

### 3.3 engineering-audit 技能资产与 schema

```powershell
python .trae/skills/engineering-audit/scripts/check_skill_assets.py
python .trae/skills/engineering-audit/scripts/validate_audit_report.py --self-test
```

关键结果：

```text
ENGINEERING-AUDIT SKILL ASSETS OK
  required files    : 9
  markdown files    : 12, local links checked: 76
  synthetic fixtures: 1, expected findings: 3

[SELF-TEST] ALL PASS（临时文件已清理，未写入仓库）
```

### 3.4 Workflow 与空白检查

```powershell
python -c "import yaml; [yaml.safe_load(open(p, encoding='utf-8')) for p in ['.github/workflows/sofbiz-ci.yml', '.github/workflows/engineering-audit-skill.yml']]; print('workflow YAML parse OK: 2 files')"
git diff --check
```

关键结果：两个 workflow YAML 解析通过；`git diff --check` 未报告空白错误（仅有 Windows 工作区既有的 LF→CRLF warning）。

### 3.5 尚未完成的证据

- 新增 [engineering-audit-skill.yml](../../.github/workflows/engineering-audit-skill.yml) 尚未观察到 GitHub Actions 远端运行号；本地只完成 YAML 解析与等价命令复跑。
- 本台账状态为 `fixed_pending_verify`；`closed` 需远端 CI 通过记录或具名独立复核/批准。
- 动态 Medusa 状态样本 [route.ts:133](../../medusa/apps/backend/src/api/store/erp/after-sales/route.ts#L133) 仍需在后续人工评审中确认两个分支的 HTTP 状态均与业务码语义一致。

---

## 4. D3/D4 增强项跟踪（非 AUDIT 编号）

### D3：engineering-audit 合成回放 fixture

| 字段 | 内容 |
|---|---|
| 状态 | `fixed_pending_verify` |
| 载体 | `4b6ccd2` |
| 主要文件 | [sample_cli.py](../../.trae/skills/engineering-audit/tests/fixtures/synthetic-python-cli/sample_cli.py)、[expected-findings.json](../../.trae/skills/engineering-audit/tests/fixtures/synthetic-python-cli/expected-findings.json)、[check_skill_assets.py](../../.trae/skills/engineering-audit/scripts/check_skill_assets.py) |
| 技能说明 | [engineering-audit/SKILL.md:96](../../.trae/skills/engineering-audit/SKILL.md#L96)、[:151-153](../../.trae/skills/engineering-audit/SKILL.md#L151-L153) |

证据与边界：

- 合成 CLI 植入 `EF-001` SQL 拼接、`EF-002` JSON 后额外打印、`EF-003` 异常吞没三个回放发现。
- manifest 显式设置 `"agent_benchmark": false`；该 fixture 只固定“植入缺陷 → 期望发现/反驳演练”，不宣称 Agent 检出率基准。
- `check_skill_assets.py` 校验必需文件、Markdown 相对链接、manifest 字段、EF 编号唯一性、严重级/轴枚举、行号窗口与 `must_contain` 证据锚点。
- 本地资产校验通过：1 个 fixture、3 条期望发现、76 个 Markdown 本地链接。

### D4：engineering-audit 技能 CI

| 字段 | 内容 |
|---|---|
| 状态 | `fixed_pending_verify`（待远端 Actions 首跑） |
| 载体 | `4b6ccd2` |
| 主要文件 | [engineering-audit-skill.yml](../../.github/workflows/engineering-audit-skill.yml)、[sofbiz-ci.yml:43-44](../../.github/workflows/sofbiz-ci.yml#L43-L44) |

CI 覆盖：

1. Python 脚本编译；
2. `validate_audit_report.py --self-test`；
3. `check_skill_assets.py` 链接与 fixture 校验；
4. `collect_evidence.py --root . --json` JSON 冒烟；
5. push 事件下 `--diff-base HEAD~1` JSON 冒烟；
6. 主 CI 的 Node 契约回归加入 `contract-checker.test.mjs`。

---

## 5. 提交与后续纪律

- 本次台账提交只允许包含 `docs/audit/findings-ledger-contract-check-tooling.md`。
- 不暂存当前工作区中的直播/Groovy、审批文档、根目录日志或其他并发会话改动。
- 不改写 `4b6ccd2` 已推送历史；如未来需要提交粒度治理，应另开方案并获得明确授权。
- 远端 CI 首跑通过后，可在本台账追加运行号、日期和复验人；若失败，应把对应 AUDIT 项从 `fixed_pending_verify` 回退为 `in_progress` 并保留同一指纹与时间线。
- 本台账不记录密钥值、个人敏感数据或临时目录中的一次性审计报告内容。
