# 审计发现修复台账（Fix Ledger）模板

> 使用方法：仅当用户明确要求跟踪修复时，复制本文件到 `docs/audit/findings-ledger-<scope>.md`（或用户指定路径）。本模板由 engineering-audit 技能维护，字段口径见 [../references/findings-lifecycle.md](../references/findings-lifecycle.md)，严重级映射见 [../references/severity-mapping.md](../references/severity-mapping.md)。
>
> **台账是可变的当前状态；每轮审计的 Markdown/JSON 报告是不可变快照。** 关闭发现必须附可重放复验证据，不接受“已修复”自述。模板中所有 `AUDIT-000`、`path/to/file` 均为占位符，不得填入未经证据确认的内容，也不得记录密钥值或个人敏感数据。

---

## 0. 台账元信息

| 项 | 填写 |
|---|---|
| 台账 ID / Scope | `LEDGER-<YYYYMMDD>-<scope>` / 被审仓库或模块 |
| 仓库根 / 起始 HEAD | |
| Schema 版本 | `1.0.0`（见 [../schemas/audit-report.schema.json](../schemas/audit-report.schema.json)） |
| 指纹算法 | `sha1(规则/维度 + 相对文件路径 + 归一化 claim)`，剔除行号/时间戳/易变 ID |
| 建立日期 / 最近更新 | |
| 维护人 / 审计主持人 | |
| 关联报告 | `docs/audit/<日期>-<scope>.md` / `.json`（逐轮列出） |

---

## 1. 汇总视图

### 1.1 按状态

| 状态 | 数量 | 说明 |
|---|---:|---|
| open | | 已 CONFIRMED 入账，未开始 |
| in_progress | | 有 owner/方案/PR |
| fixed_pending_verify | | 待独立复验 |
| closed | | 复验通过并关闭 |
| wontfix | | 风险接受（需具名批准与补偿控制） |
| duplicate | | 重复发现（关联主 ID） |
| false_positive | | 误报（附反驳/复验证据） |
| **合计** | | 应等于全部 AUDIT 记录数 |

### 1.2 按严重级（仅统计未关闭：open/in_progress/fixed_pending_verify）

| 严重级 | 五档 | 未关闭 | 其中超期 | 已关闭累计 | 备注 |
|---|---|---:|---:|---:|---|
| P0 | critical | | | | 未关闭 P0 一票否决总体结论 |
| P1 | high | | | | |
| P2 | medium | | | | |
| P3 | low | | | | |

---

## 2. 发现明细

> 每条 AUDIT-NNN 使用一个详情块；点位较多的同模式主发现可在“位置/点位”中用表格列全。

### AUDIT-000：<一句话标题>

| 字段 | 内容 |
|---|---|
| 指纹 fingerprint | `<40 位 sha1>` |
| 严重级 / 五档 | `P?` / `critical\|high\|medium\|low`（调整需写 `severity_rationale`） |
| 维度 / 轴 | `A?/C?/MLPS/security/...` ／ `Standards/Spec/Both/None` |
| 主位置 | `path/to/file.ext:00` |
| 全部点位 | `path/to/file.ext:00`（逐条；无则填“单一位置”） |
| 首次发现轮次 / 最近出现 | 第 N 轮（日期，HEAD `xxxxxxxx`）／ 第 M 轮 |
| 当前状态 | `open`（状态机见 §4） |
| Owner / 目标日期 | 具名负责人 ／ YYYY-MM-DD |
| PR / Commit | 链接或短 SHA（可多个） |
| 关联发现 | `related_to` / `duplicate_of` / `supersedes` |

**问题与证据（不可变部分以报告快照为准）**

- Claim：
- 关键证据：`path:line` 或 命令 + 输出摘要 / CI run 引用：
- 假设与触发条件：
- 影响：
- 修复建议：
- Refuter 结论：`CONFIRMED`（理由与反驳证据见第 N 轮报告附录）

**状态时间线**

| 日期 | 状态变更 | 操作人 | 说明 / 证据链接 |
|---|---|---|---|
| YYYY-MM-DD | 发现 → open | | 第 N 轮报告 AUDIT-000 |
| | open → in_progress | | 方案/分支/PR |
| | in_progress → fixed_pending_verify | | commit/PR + 修复摘要 |
| | fixed_pending_verify → closed | | 复验命令 + 结果（见下） |

**复验与关闭（关闭必填）**

- 复验人（不得仅为修复者本人；可由独立 Agent/人/CI 证据承担）：
- 复验日期：
- 复验命令（可重放）：

```powershell
# 例如：
# python .trae/skills/engineering-audit/scripts/validate_audit_report.py --report <report.json> --root .
# <项目自己的冒烟/测试/契约校验命令>
```

- 复验结果（关键输出 / CI 链接 / 证据文件）：
- 关闭批准人（具名；wontfix 时为风险接受人）：
- 回归沉淀（C5，P0/P1 关闭建议必填）：
  - [ ] 新增/更新自动化测试（路径）：
  - [ ] 纳入 CI/冒烟/契约校验（workflow/脚本）：
  - [ ] 错误码/契约/注册表/技能清单更新：
  - [ ] 文档/Runbook/ADR 更新：
  - 若无任何沉淀，标记 `closure_without_regression` 并说明复发风险接受人。

**wontfix 专用（如适用）**

- 不修复理由与失效条件：
- 补偿控制（监控/限流/隔离/备份/人工流程）：
- 风险接受人（具名）/ 复审日期：

---

## 3. 跨轮次趋势

> 仅在同 scope、同 schema_version、同指纹算法、同计数口径下比较；增量/快速轮次需标注覆盖比例与未覆盖维度，不得与全量轮次直接比较总量。

| 轮次 | 日期 | base → HEAD | 模式 (full/diff/incremental; depth) | P0 | P1 | P2 | P3 | 新增 | 关闭 | 复发 | 遗留 | 修复率 | 健康分(可选) | 报告/JSON |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 1 | | | | | | | | | | | | | | |
| 2 | | | | | | | | | | | | | | |

口径说明：

- 复发：同一 fingerprint 在 `closed` 后再次被 CONFIRMED。
- 修复率 = 累计关闭 /（累计关闭 + 当前未关闭），建议 P0/P1 单独统计。
- 健康分（可选）= `max(0, 100 - P0×10 - P1×5 - P2×2 - P3×1)`；存在未关闭 P0 时总体结论强制 🔴，分数不得覆盖判定。
- 每轮报告 JSON 应通过 `scripts/validate_audit_report.py` 校验；校验结果（退出码）记录在上表或报告 §13。

---

## 4. 状态流转规则（精简版，权威定义见 references/findings-lifecycle.md §2）

```text
open → in_progress → fixed_pending_verify → closed
                         │ 复验失败
                         └──────────────► in_progress（保留同一 ID 与时间线）

open/in_progress/fixed_pending_verify ──► wontfix      （具名风险接受 + 补偿控制）
                                      ──► duplicate    （关联主 AUDIT-ID）
                                      ──► false_positive（Refuter/复验证据）
```

- 正式台账只接收 `CONFIRMED` 发现；`REFUTED`/`NEEDS-EVIDENCE` 留在报告附录，不建台账。
- 任何状态变更都必须在 §2 时间线留痕；没有复验证据不得 `closed`。
- 台账更新属于写盘操作，仅在用户要求修复跟踪时进行；技能自身目录不得存放运行台账。

---

**来源与版权说明**：本模板由 SOFBiz engineering-audit 技能本地维护，结构借鉴并改写自 GitHub `qwert702/skill-engineering-audit`（master 锁定 `c12e54e2e07d06a181103bc33fa3d88a3f04b78a`，自述 v2.2.0，README 声明 MIT）的 `templates/fix-tracking-template.md`。截至融合时该仓库完整 tree 中未见根 `LICENSE` 文件，因此本文采用原创改写而非逐字复制；如后续确认授权或上游补齐 LICENSE，可按 MIT 条款使用其原文。
