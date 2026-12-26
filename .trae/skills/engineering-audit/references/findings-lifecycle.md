# 发现生命周期：稳定指纹、修复状态机、台账与跨轮次趋势

本文件把审计发现从“报告里的一条问题”延伸到“可追踪、可复验、可跨轮次比较的闭环”，对应 [../SKILL.md](../SKILL.md) 的 C5（缺陷→沉淀闭环）、A8（人的判断留痕）与报告模板 §12。

适用边界：

- 审计本身默认**只读**。建立台账、写历史、更新状态都属于**用户明确要求后**才执行的写盘动作，位置限定 `docs/audit/` 或用户指定路径。
- 台账是“可变的当前状态”；每轮 JSON/Markdown 审计报告是“不可变快照”。二者通过 AUDIT-ID 与稳定指纹关联。
- 正式入账的发现必须已经过 [adversarial-refutation.md](adversarial-refutation.md) 判定为 `CONFIRMED`；`REFUTED` 进报告附录，`NEEDS-EVIDENCE` 待补证，均不建修复台账。

---

## 1. 稳定指纹（跨轮次同一问题不换 ID）

### 1.1 生成规则

```text
fingerprint = sha1(
  规范化维度/规则 ID
  + "|" + 仓库相对文件路径（正斜杠，去前导 ./）
  + "|" + 归一化核心 claim
)
```

- 维度/规则 ID：优先使用稳定规则码（如 `MLPS-AC-IDOR`、`C1-SWALLOWED-ERROR`、`CUSTOM-002`、`STANDARDS-NAMING`、`SPEC-CONTRACT-DRIFT`）；没有规则码时使用 `dimension + 归一化标题`。
- 归一化 claim：小写化、合并空白、去除行号/列号/临时变量名/随机 ID/时间戳/命令耗时/报告轮次/证据文件临时路径。

### 1.2 必须剔除的易变字段

行号、列号、时间戳、`generated_at`/`audited_at`/`synced_at`、命令执行耗时、轮次序号、`$env:TEMP` 路径、CI run 号（作为证据保留，但不进指纹）、随机生成的测试数据 ID。

> 该规则与项目既有教训一致：去重/幂等哈希必须剔除 timestamp、synced_at 等易变字段，否则同一问题每次计算都是新哈希，去重与趋势永远无法命中。

### 1.3 何时视为“同一问题” vs “新发现”

- 行号漂移、代码小幅移动、措辞/严重级调整、补充证据：**同一 fingerprint**，保留原 AUDIT-ID，在时间线记录变化。
- 文件移动但根因与规则不变：沿用 ID，在台账记录 `relocated: old/path → new/path` 与证据。
- 根因/失效模式变化（例如从“接口未鉴权”变为“已鉴权但缺店铺归属过滤”；从“缺索引”变为“索引存在但谓词函数包裹导致失效”）：**新 AUDIT-ID + 新 fingerprint**，并在两条记录间用 `related_to` / `supersedes` 关联。
- 同模式多点位汇总为一条主发现时，主指纹绑定规则码 + 主文件 + claim；全部点位放入 `locations[]`，点位级变化通过每轮点位集合 diff 体现，不为主指纹制造漂移。

---

## 2. 修复状态机

```text
                ┌──────────────────────────┐
                │                          │
open ──► in_progress ──► fixed_pending_verify ──► closed
  │            │                  │                    ▲
  │            │                  └── 复验失败 ──► in_progress（重开）
  │            │
  ├────────────┼──► wontfix（需风险接受批准 + 理由 + 补偿控制）
  ├────────────┼──► duplicate（关联主 AUDIT-ID）
  └────────────┴──► false_positive（附 Refuter/复验证据）
```

| 状态 | 进入条件 | 必需留痕 |
|---|---|---|
| `open` | 发现经 CONFIRMED 进入正式报告并建账 | AUDIT-ID、指纹、严重级、位置、证据、首次发现轮次 |
| `in_progress` | 有 owner 与处理计划 | owner、目标日期、处理方案/PR 链接（可后补） |
| `fixed_pending_verify` | 开发声明修复并提交/开 PR | commit/PR、修复说明、自查证据（命令/截图/测试） |
| `closed` | **独立复验通过**（复验人不能只是修复者本人；可由另一 Agent/人/CI 证据承担） | 复验命令 + 关键输出/CI 链接、复验日期、关闭批准人、回归沉淀项 |
| `wontfix` | 接受风险、延期或不修 | 书面理由、风险接受人（具名）、补偿控制、失效条件与复审日期（对应 A8/TCB） |
| `duplicate` | 与已存在主发现同指纹/同根因 | 主 AUDIT-ID、判定依据 |
| `false_positive` | 后续证据证明不成立 | Refuter/复验证据、误报原因（规则/上下文变化）、是否反哺规则改进 |

纪律：

- 仅有“已修复/AI 说改好了”的自述**不得**进入 `closed`；必须有可重放复验（测试、冒烟、契约校验、构建、只读命令输出或人工签字）。
- 复验失败回到 `in_progress`，保留同一 AUDIT-ID 与完整时间线；重复复发的问题在趋势中计入“复发”。
- `wontfix` 不允许只有 AI 或匿名“团队”批准；必须有具名责任人（A8）。未签字的风险接受在报告中仍按未闭环 🟡/🔴 呈现。

---

## 3. 台账字段（与 `../templates/fix-ledger-template.md` 对齐）

每条记录至少包含：

| 字段 | 说明 |
|---|---|
| AUDIT-ID | `AUDIT-NNN`，报告内唯一且稳定 |
| fingerprint | 第 1 节的 40 位 sha1 |
| 标题 / 维度 / 轴 | 维度：A/C/MLPS/security/performance/dependencies/...；轴：Standards/Spec/Both/None |
| 严重级 | P0–P3 + 五档（映射见 [severity-mapping.md](severity-mapping.md)） |
| 位置 | 主 `path:line` + 汇总点位 `locations[]` |
| 证据 | 报告证据清单与证据包位置（命令输出/CI/日志） |
| 轮次 | 首次发现轮次、最近出现轮次、最近报告链接 |
| 状态 | 第 2 节状态机当前值 |
| owner / 目标日期 | 具名负责人；AI 可协助但不替代人负责 |
| PR / commit | 修复载体（可多个） |
| 复验 | 复验命令、结果摘要、证据引用、复验人/日期 |
| 关闭批准 | 关闭或 wontfix 的具名批准人 |
| 回归沉淀 | 新增/更新的回归测试、CI 门禁、错误码/契约校验、技能规则或文档（C5） |

P0/P1 关闭时若 `regression_action` 为空（没有任何测试/规则/门禁/文档沉淀），台账标记 `closure_without_regression`，并在新一轮报告的 C5 项与趋势中提示复发风险。

---

## 4. 跨轮次趋势口径

### 4.1 可比前提

只有满足以下全部条件的轮次才能做数值趋势比较：

1. 同一 scope（同一仓库/模块/路径集合；整仓 vs 单模块不得直接比较）。
2. 同一 `schema_version` 与同一指纹算法版本。
3. 同一计数口径（主发现条数 vs 点位数；五档/P 级映射版本；是否含 NEEDS-EVIDENCE）。
4. 范围模式一致或已显式修正：full 与 incremental/diff/quick 不得直接比较总量；增量轮次必须记录覆盖文件比例与未覆盖维度。

### 4.2 推荐指标

- 新增发现数、已关闭数、遗留未关闭数、**复发数**（同指纹 `closed` 后再次 CONFIRMED）。
- 修复率 = 累计已关闭 /（累计已关闭 + 当前未关闭）；按严重级分层（P0/P1 修复率单独看）。
- 平均关闭时长（可选，需台账时间线完整）；超期未关闭（按响应时限，见 [severity-mapping.md](severity-mapping.md)）。
- 证据可重放率 = 判定为 🟢 且证据可独立重放的审计项 / 全部已判定项（对应 audit-checklist §10）。
- 健康分（可选）：`100 - P0×10 - P1×5 - P2×2 - P3×1`；仅展示，P0 未关闭时总体强制 🔴。

### 4.3 历史文件策略

- **默认不创建** `.audit-history.yaml`，也不向技能目录写任何历史。
- 若用户明确要求持久化历史/趋势：
  - Markdown 台账：`docs/audit/findings-ledger-<scope>.md`（或用户指定路径）。
  - 机器快照：每轮 `docs/audit/<YYYY-MM-DD>-<scope>.json`（通过 schema 校验）。
  - 如用户明确偏好单一 YAML 历史，可用 `docs/audit/history.yaml`，字段至少含 round/date/mode/base/head/counts_by_severity/new/closed/reopened/report_ref；写入前再次向用户确认路径与格式。
- 历史文件若包含内部路径、漏洞细节或敏感信息，应提醒用户评估是否入库或加入 `.gitignore`；审计产物默认不应包含密钥值与个人敏感数据（`collect_evidence.py` 只采集键名与值长度）。

---

## 5. 与报告、schema、校验器的关系

- 报告模板 §12 是台账/趋势的报告视图；`../templates/fix-ledger-template.md` 是台账实体模板。
- `../schemas/audit-report.schema.json` 的 `findings[].fingerprint/status/verification/regression_action` 与本文件字段一一对应；`history[]` 仅在用户要求趋势时出现。
- `../scripts/validate_audit_report.py` 校验指纹格式/唯一性、P0 否决、计数一致与关闭证据；**台账 Markdown 本身不做自动状态流转**，状态更新由审计主持人在用户要求下基于复验证据执行。
- 每轮审计结束时，报告中的正式发现集合应与台账 open/in_progress/fixed_pending_verify 记录可双向对应；对不上的 ID（报告有台账无、台账有但本轮未覆盖）需在报告“范围与局限”说明（例如增量模式未覆盖历史模块）。

---

**来源与版权说明**：本文件由 SOFBiz engineering-audit 技能本地维护，状态机/台账/趋势思路借鉴并改写自 GitHub `qwert702/skill-engineering-audit`（master 锁定 `c12e54e2e07d06a181103bc33fa3d88a3f04b78a`，自述 v2.2.0，README 声明 MIT）的 `templates/fix-tracking-template.md` 与 SKILL.md 历史章节，并结合本项目去重哈希与证据闭环教训重写。截至融合时该仓库完整 tree 中未见根 `LICENSE` 文件，因此本文采用原创改写而非逐字复制；如后续确认授权或上游补齐 LICENSE，可按 MIT 条款使用其原文。本文件内容服从本技能 [SKILL.md](../SKILL.md) 的证据与对抗复核规则。
