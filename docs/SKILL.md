---
name: code-audit
description: Audit code for quality, engineering practice, and MLPS Level 3 compliance. Use for code-review, code-audit, 代码审计, 等保三级审查, or repo health checks. Not for diff-only review or code edits.
---

# Code Audit

Read-only audit of a repository or module across three frameworks: code quality, software engineering discipline, and MLPS Level 3 (等保三级) compliance. Do not modify code while auditing; if the user later asks for fixes, finish the report first, then apply only the requested fixes.

## 1. Prepare

1. Confirm scope: target repo/module paths, branch and commit (`git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD`), working tree state (`git status --short`). Dirty tree or large untracked deliverables are findings (A5/C4), not footnotes.
2. Identify stacks in scope (Rust, Vue/TS, SQL migrations, Nginx/CI configs, etc.).
3. List available evidence: repo files, reproducible commands, CI logs, test output, production logs. Self-reports, chat claims, and screenshots without commands are never evidence.
4. Choose output: if the user wants a file (or repo keeps `docs/audit/`), write `docs/audit/<YYYY-MM-DD>-<scope>.md`; otherwise output the same structure inline. Use [audit-report-template.md](references/audit-report-template.md).
5. When auditing a Carpsanitms-like repo that already has `docs/audit/audit_checklist.md`, still follow this skill; treat the repo copy as the same A1–A8 / C1–C6 template and cite its path in the report.

## 2. Verdict and evidence rules

| Verdict | Meaning |
|---|---|
| 🟢 达标 | Artifact exists + replayable machine evidence + enforced in a gate |
| 🟡 部分达标 | Artifact or one-off evidence exists, but not replayable / incomplete coverage / not gated |
| 🔴 未达标 | Missing, self-report replaces evidence, or contradicts repository facts |

- Every finding and verdict cites `path:line` and/or exact command + key output. No evidence → at most 🟡, never 🟢.
- Overall conclusion: any critical item 🔴 (A4/A5/A6, C2/C3, or a P0 finding) → 🔴; any 🟡 or unsigned item → 🟡; otherwise 🟢.
- Separate confirmed facts from inferred risk; state what was not inspected or could not run.
- Severity: **P0** blocking (auth bypass, IDOR/tenant leak, secret in git, RCE, data loss, MLPS hard fail), **P1** high, **P2** medium, **P3** low/advice.
- Never let a green build/lint/test substitute for audit of error paths, security boundaries, or background tasks.

## 3. Mandatory frameworks

### 3.1 Engineering audit checklist (AnTT/Rattle)

Apply the full template in [references/audit-checklist.md](references/audit-checklist.md) and keep its IDs in the report:

- §1 审计三问: Q1 承诺清楚、Q2 承诺被机器验证到最终产物、Q3 未验证部分写明并有人签字
- §3 架构质量 A1–A8: 契约与非目标、决策可追溯、信任边界/依赖公理(TCB)、验证强度到最终产物、可重放、变更–证据联动、非正确性维度缺口、人的判断留痕
- §4 代码质量 C1–C6: 契约与失败行为、机器证据非自述、对抗性证据、小步可回滚、缺陷沉淀闭环、可读性可维护性
- §5 TCB 表、§6 证据包、§7 抽检 5 步、§8 单模块审计卡、§9 红旗速查、§10 度量
- Copy the checklist sections or map every A/C item to 判定 + 证据; do not silently skip items.

### 3.2 MLPS Level 3 (等保三级)

Use [references/mlps-level3.md](references/mlps-level3.md). Cover 身份鉴别、访问控制、安全审计、入侵防范、数据完整性、数据保密性、数据备份恢复、剩余信息保护、个人信息保护, plus code-verifiable parts of 通信传输/边界/管理中心 (TLS, debug exposure, CORS, error leakage, least ports).

Scope rule: ✅ code/config can prove → judge it. 🛠️ infra-only (host hardening, network zones, bastion, backup drills, trusted boot) → mark 「需运维/测评证据」; never mark 🟢 from code alone.

### 3.3 Software engineering requirements

Verify: explicit contracts/error-code registry and cross-layer consistency; boundary validation; idempotency and backward compatibility; fail-fast config/secret validation; migrations idempotent and rollback-safe; graceful shutdown; health/metrics/structured tracing; tests covering error/edge paths; CI gates actually running on changed modules; lockfiles committed; dependency vulnerability gate; reproducible build; ADR/docs status matches code; commit/PR granularity and human approval trail; evidence scripts live in the repo, not in temp folders.

## 4. Check dimensions

### 4.1 Rust

Run when environment allows and record exact output: `cargo clippy --all-targets -- -D warnings` (or scoped `-p`), `cargo fmt --all -- --check`, `cargo test` (unless forbidden), `cargo audit`/`cargo deny` if configured.

Scan and judge:

- **unwrap / expect / panic**: `rg -n '\.unwrap\(\)|\.expect\(|panic!\(|unreachable!\(|todo!\(|unimplemented!\('`. Request handlers, background tasks, parsers, and startup paths must not panic on user/external input. Legitimate invariants must be documented; counts alone are not findings, contexts are.
- **Swallowed errors**: `let _ =`, `.ok()`, `.ok_or`, `unwrap_or_default()`, empty `Err(_) => {}`. Each must be deliberate, with log or documented fallback; silent failure is 🟡/🔴 when it hides data loss or auth failure.
- **Silent config defaults**: `unwrap_or`/`unwrap_or_else` on secrets, modes, or limits; production default to mock/debug; missing fail-fast validation.
- **Background task robustness**: `tokio::spawn` handles errors and logs with context; panic isolation (`AssertUnwindSafe(...).catch_unwind()` or supervisor); loop survives per-iteration errors; `MissedTickBehavior` set; bounded concurrency; no unbounded memory cache; no lock held across `.await`; blocking work (`std::fs`, CPU-heavy, sync DB) off the async runtime; shutdown/cancellation path; idempotent reruns; slow rounds observable (warn/metrics); per-tenant scope restored correctly (`spawn` loses request context).
- **SQL and indexes** (read-only inspection; use `EXPLAIN (ANALYZE, BUFFERS)` only with permission):
  - dynamic SQL via `format!`/string interpolation: injection risk; values must bind (`$1`); identifiers whitelisted.
  - hot/background queries: sequential scan on large or partitioned tables; missing partition/timestamp predicate; function wrapping indexed column; non-sargable predicates; missing composite index for filter+order; `ORDER BY` without index; deep `OFFSET`; unbounded `LIMIT`; `COUNT(*)` on large tables.
  - **N+1**: `.query`/`.fetch_one`/`.fetch_all` inside `for`/`map`/`stream` per row/vehicle/tenant; per-entity `latest` lateral subqueries that explode cost; batch with `ANY($1)`/`unnest`; concurrency caps.
  - long-running request queries belong in background precompute/queue, not request path; add timeout; check pool exhaustion (long transactions, held connections, `max_connections`).
  - multi-statement writes wrapped in transaction; missing tenant filter or wrong tenant scope = IDOR risk.
- **Other**: `println!/eprintln!/dbg!` in service code (use `tracing`); error responses leaking SQL/stack/paths; `unsafe` justification.

### 4.2 Vue / TypeScript

Run when available: `vue-tsc --noEmit` (or project type-check script), ESLint, build. Check `tsconfig` `strict` and whether `any`/`@ts-ignore`/`@ts-expect-error` are suppressed broadly.

- **Types**: response types mirror backend contract; no `any` escapes on API/store boundaries; no `as unknown as` to silence mismatch; discriminated unions for status; error codes mapped consistently.
- **Null handling**: distinguish `null`/`undefined`/missing/empty; `??` defaults that mask real failure (e.g., null bucket count shown as 0); optional chaining hiding absent state; guard array/object access; form empty values vs absent fields.
- **Duplicate requests**: no overlapping polling (guard in-flight); dedupe identical concurrent fetches; debounce input-triggered requests; cancel stale requests with `AbortController`; avoid request storms in watchers/loops/multiple components mounting simultaneously.
- **State races**: async response from stale filter/route overwrites newer state (sequence token or abort); loading/error flags not race-prone; `watch`/`onMounted` cleanup for timers, listeners, websockets, subscriptions; store cache invalidation on tenant/user switch; optimistic update rollback; cross-component shared state mutation.
- **Security**: `v-html`, `innerHTML`, URL params → XSS; token storage (localStorage exposure); route guards vs backend auth consistency; frontend-only permission hiding is not access control; secrets in `VITE_*` env bundled to client.
- **Silent failures**: empty `catch {}`, `.catch(() => {})`, ignored non-2xx responses, error toast suppressed.

### 4.3 Cross-cutting (dead code, duplication, comments, logging)

- **Dead code**: unused functions/components/exports/routes/commands/config keys/feature flags/commented-out blocks; verify with compiler/linter warnings + `rg`; distinguish public API intentionally kept (document) from leftovers.
- **Duplicate logic**: same business rule or SQL/constant copied across modules/layers (backend/frontend/scripts); drift risk; flag two divergent copies as P1 when behavior differs.
- **Comments vs implementation**: comment claims old behavior, stale safety/limit note, incorrect unit/range (e.g., valid range mismatched with filter), TODO without owner/ticket, commented-out code. Comments must explain *why* and match current code.
- **Logging levels**: `error!` only for actionable failures; `warn!` degraded/fallback/retry; `info!` lifecycle/business milestones; `debug!` diagnostics (not emitted in prod by default); no `println!`/`dbg!`; structured fields; no secrets/tokens/passwords/PII/raw sensitive payloads; avoid hot-path spam at `info!`; user-facing messages include context but no stack/DB internals; verify log retention/config consistency.
- **Readability/maintainability**: oversized files/responsibilities, magic numbers, generated artifacts committed, inconsistent naming.

### 4.4 MLPS Level 3 code-level checks (summary — full detail in reference)

- **身份鉴别**: unique account IDs; password hashing bcrypt/argon2 (not MD5/SHA/plain); complexity/expiry enforced; login failure lockout + session timeout; logout/token revocation; MFA for admin/remote if applicable; no default/hardcoded/backdoor credentials; remote admin over encrypted channel.
- **访问控制**: default deny; RBAC and least privilege; admin/user separation; tenant/data isolation in every query; IDOR checks on object IDs; 403 vs 404 leak discipline; default accounts removed; expired accounts disabled; permission matrix enforced server-side.
- **安全审计**: audit events for login/logout/failure, privilege/config changes, sensitive business operations; record time/user/source/event/result; append-only/protected storage, centralized, retention ≥ 6 months; audit process protected; failures alarmed; no sensitive data in audit logs.
- **入侵防范**: input validation at all boundaries; SQL/command/path/SSRF/XXE/deserialization/file-upload defenses; rate limiting; error output does not leak stack/DB/internal paths; dependency CVE scanning; debug endpoints/actuator/swagger disabled or auth-protected in prod; least exposed ports.
- **数据完整性/保密性**: TLS 1.2+ enforced; sensitive data encrypted at rest or hashed; transport integrity for critical data; no secrets/keys in git (check working tree and history); config separation; personal data minimization and masking in logs/responses.
- **备份恢复/剩余信息/个人信息**: migrations idempotent with rollback plan; soft-delete/audit trail for critical data; sensitive temp/cache/log cleared; data export authorization; only necessary PII collected; unauthorized access/use blocked and audited.

### 4.5 Engineering delivery checks

Look for: API contract vs implementation vs docs drift; error-code registry & cross-end custom codes; missing tests for error/edge paths; CI skipping changed modules; absent dependency lock/CVE gate; one-off verification scripts outside repo; uncommitted/untracked deliverables; secrets or local config tracked; non-idempotent migrations; missing health/metrics; no graceful shutdown; commit identity only AI with no human approval; `--no-verify` / gate bypass; large cross-domain single commits; stale ADR/spec status.

## 5. Execution order

1. Baseline and scope: git state, repo layout, docs/audit presence, stacks.
2. Mechanical gates: clippy/fmt/type-check/lint/test/audit; capture pass/fail and unverified items.
3. Static pattern scans for panic/unwrap, swallowed errors, SQL construction, N+1 loops, logging, missing tenant filters, dead code, TODO/stale comments.
4. Manual hot-path audit: request auth → tenant/data filter → error handling → response serialization; background tasks; frontend data flow and race/cleanup; review 1–2 core modules end-to-end (checklist §7 sampling).
5. SQL review (indexes, partitions, EXPLAIN if allowed) and migration safety.
6. Cross-map findings to A1–A8, C1–C6, MLPS clauses, engineering requirements.
7. Write report: overall conclusion, 三问, A/C checklist verdict table, MLPS mapping table, findings sorted P0→P3 with evidence + fix, TCB/evidence pack, unverified/out-of-scope list, red flags, prioritized remediation.
8. Report only; do not edit code unless the user asks after seeing the report.

## 6. Guardrails

- No green without replayable evidence; command output or file:line only.
- Do not label infra/ops items as code failures or code passes; route them to ops evidence.
- Do not run deployments, migrations, load tests, or destructive commands during audit without explicit consent.
- Distinguish "not inspected / cannot run here" from "passed".
- Prefer fewer high-signal findings with evidence over dumping style nits; note confidence when inference is not proven.
- Check the actual runtime/product when performance or security promises depend on environment behavior; unit tests alone do not prove final artifact.
