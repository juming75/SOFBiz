#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
validate_audit_report.py — engineering-audit 机器报告校验器（零第三方依赖）。

它只校验报告的 JSON 结构、枚举/模式与本技能的本地证据硬规则：
  * 正式 findings 必须是 Refuter CONFIRMED，且至少有一条可定位/可重放证据；
  * P0/P1 必须有 Refuter reason + 反驳证据；
  * REFUTED / NEEDS-EVIDENCE 必须进入对应附录数组；
  * summary 计数必须与 findings 实际分级一致；
  * 存在未关闭 P0 时 overall 必须为 red 且 p0_veto=true；
  * P0 关闭必须有 verification.evidence_ref；
  * fingerprint 必须是 40 位 sha1 hex 且报告内唯一；
  * 缩面模式（diff/incremental/quick）必须声明 uncovered_dimensions。

注意：本脚本不证明审计结论本身正确，也不替代人工/Refuter 判断；
它防止“无证据 P0、计数漂移、附录混入正式发现、健康分覆盖 P0 否决”等报告失真。

用法（Windows PowerShell）：
  python .trae/skills/engineering-audit/scripts/validate_audit_report.py `
      --report docs/audit/2026-12-26-demo.json --root .
  python .trae/skills/engineering-audit/scripts/validate_audit_report.py --self-test

退出码：0 = 无 error（可能有 warning，--strict 时 warning 也导致 1）
        1 = 存在 error（或 --strict 下存在 warning）
        2 = 用法 / 文件 IO / JSON 解析错误
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
import sys
import tempfile
from pathlib import Path
from typing import Any

try:  # Windows 控制台默认 GBK 时尽量用 UTF-8 输出，避免中文/特殊字符崩溃
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
except Exception:
    pass

SCHEMA_VERSION = "1.0.0"
ID_RE = re.compile(r"^AUDIT-\d{3}$")
FINGERPRINT_RE = re.compile(r"^[0-9a-f]{40}$")

SEVERITIES = ("P0", "P1", "P2", "P3")
FIVE_TIERS = ("critical", "high", "medium", "low", "info")
SEV_TO_FIVE = {
    "P0": "critical",
    "P1": "high",
    "P2": "medium",
    "P3": "low",
}
AXES = ("standards", "spec", "both", "none")
CONFIDENCE = ("high", "medium", "low")
STATUSES = (
    "open",
    "in_progress",
    "fixed_pending_verify",
    "closed",
    "wontfix",
    "duplicate",
    "false_positive",
)
EVIDENCE_TYPES = ("path_line", "command_output", "ci_run", "log", "artifact")
STRONG_EVIDENCE_TYPES = ("path_line", "command_output", "ci_run")
MODES = ("full", "diff", "incremental")
DEPTHS = ("quick", "standard", "deep")
FOCUS_VALUES = (
    "all",
    "quality",
    "security",
    "architecture",
    "performance",
    "dependencies",
    "compliance",
    "standards",
    "spec",
    "mlps",
)

TOP_REQUIRED = (
    "schema_version",
    "meta",
    "scope",
    "verdict",
    "summary",
    "findings",
    "refuted_findings",
    "needs_evidence_findings",
    "evidence_manifest",
    "limitations",
)

FORMAL_REQUIRED = (
    "id",
    "title",
    "severity",
    "five_tier",
    "dimensions",
    "axis",
    "location",
    "claim",
    "evidence",
    "assumptions",
    "impact",
    "recommendation",
    "confidence",
    "refutation",
    "fingerprint",
    "status",
)


def _is_nonempty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _check_evidence_list(evidence: Any, errors: list[str], where: str) -> None:
    if not isinstance(evidence, list) or not evidence:
        errors.append(f"{where}: evidence 必须是非空数组，且至少包含 1 条可定位/可重放证据")
        return
    strong = 0
    for idx, item in enumerate(evidence):
        item_where = f"{where}.evidence[{idx}]"
        if not isinstance(item, dict):
            errors.append(f"{item_where}: 必须是对象，含 type/ref")
            continue
        etype = item.get("type")
        ref = item.get("ref")
        if etype not in EVIDENCE_TYPES:
            errors.append(
                f"{item_where}.type={etype!r} 非法，允许 {', '.join(EVIDENCE_TYPES)}"
            )
        if not _is_nonempty_str(ref):
            errors.append(f"{item_where}.ref 必须是非空字符串（path:line 或命令输出/CI 引用）")
        if etype in STRONG_EVIDENCE_TYPES and _is_nonempty_str(ref):
            strong += 1
    if strong == 0:
        errors.append(
            f"{where}: 至少需要 1 条 path_line / command_output / ci_run 类型的强证据，"
            "仅 log/artifact 说明不足以支撑正式发现"
        )


def _check_location(
    location: Any,
    root: Path | None,
    where: str,
    errors: list[str],
) -> None:
    if not isinstance(location, dict):
        errors.append(f"{where}.location: 必须是对象且至少含 file")
        return
    file_value = location.get("file")
    if not _is_nonempty_str(file_value):
        errors.append(f"{where}.location.file 必须是非空相对路径")
        return
    line_start = location.get("line_start")
    if line_start is not None and (not isinstance(line_start, int) or line_start < 1):
        errors.append(f"{where}.location.line_start 必须是 >=1 的整数，实际 {line_start!r}")
    if root is None:
        return
    file_path = Path(file_value)
    if not file_path.is_absolute():
        file_path = root / file_path
    if not file_path.exists():
        errors.append(f"{where}.location.file 在 --root 下不存在: {file_value}")
        return
    if isinstance(line_start, int) and line_start >= 1 and file_path.is_file():
        try:
            with file_path.open("r", encoding="utf-8", errors="replace") as fh:
                line_count = sum(1 for _ in fh)
            if line_start > line_count:
                errors.append(
                    f"{where}.location.line_start={line_start} 超过 {file_value} 行数 {line_count}"
                )
        except OSError:
            # 不可读（二进制/权限）不致命，仅在需要时由人工核对
            pass


def validate_report(data: Any, root: Path | None = None) -> tuple[list[str], list[str]]:
    """返回 (errors, warnings)。纯函数，便于 --self-test 直接调用。"""
    errors: list[str] = []
    warnings: list[str] = []

    if not isinstance(data, dict):
        return ["报告根节点必须是 JSON 对象"], warnings

    # 1. 顶层 required 与 schema 版本 -------------------------------------------------
    for key in TOP_REQUIRED:
        if key not in data:
            errors.append(f"顶层缺少必填字段: {key}")
    if data.get("schema_version") != SCHEMA_VERSION:
        errors.append(
            f"schema_version 必须是 const {SCHEMA_VERSION!r}，实际 {data.get('schema_version')!r}"
        )

    # 2. meta -----------------------------------------------------------------------
    meta = data.get("meta")
    if isinstance(meta, dict):
        for key in ("generated_at", "mode", "repo_root"):
            if not _is_nonempty_str(meta.get(key)):
                errors.append(f"meta.{key} 必须是非空字符串")
        mode = meta.get("mode")
        if mode is not None and mode not in MODES:
            errors.append(f"meta.mode={mode!r} 非法，允许 {', '.join(MODES)}")
    elif "meta" in data:
        errors.append("meta 必须是对象")

    # 3. scope ----------------------------------------------------------------------
    scope = data.get("scope")
    if isinstance(scope, dict):
        paths = scope.get("paths")
        if not isinstance(paths, list) or not paths or not all(isinstance(p, str) and p for p in paths):
            errors.append("scope.paths 必须是非空字符串数组")
        focus = scope.get("focus")
        if not isinstance(focus, list) or not all(isinstance(f, str) and f in FOCUS_VALUES for f in focus):
            errors.append(f"scope.focus 必须是数组且取值属于 {', '.join(FOCUS_VALUES)}")
        depth = scope.get("depth")
        if depth not in DEPTHS:
            errors.append(f"scope.depth={depth!r} 非法，允许 {', '.join(DEPTHS)}")
        for key in ("files_audited", "total_files"):
            value = scope.get(key)
            if not isinstance(value, int) or isinstance(value, bool) or value < 0:
                errors.append(f"scope.{key} 必须是 >=0 的整数")
        # 缩面模式必须声明未覆盖维度（warning，--strict 时升级为失败）
        mode = meta.get("mode") if isinstance(meta, dict) else None
        narrowed = mode in ("diff", "incremental") or depth == "quick"
        uncovered = scope.get("uncovered_dimensions")
        if narrowed and (not isinstance(uncovered, list) or len(uncovered) == 0):
            warnings.append(
                "diff/incremental/quick 缩面审计应在 scope.uncovered_dimensions 声明未覆盖维度，"
                "且不得把缩面结果表述为全量结论"
            )
    elif "scope" in data:
        errors.append("scope 必须是对象")

    # 4. verdict --------------------------------------------------------------------
    verdict = data.get("verdict")
    if isinstance(verdict, dict):
        overall = verdict.get("overall")
        if overall not in ("green", "yellow", "red"):
            errors.append("verdict.overall 必须是 green/yellow/red")
        if not _is_nonempty_str(verdict.get("rationale")):
            errors.append("verdict.rationale 必须是非空字符串（一句话结论依据）")
        if not isinstance(verdict.get("p0_veto"), bool):
            errors.append("verdict.p0_veto 必须是布尔值")
    elif "verdict" in data:
        errors.append("verdict 必须是对象")

    # 5. 数组容器存在性 ---------------------------------------------------------------
    findings = data.get("findings")
    refuted = data.get("refuted_findings")
    needs = data.get("needs_evidence_findings")
    if not isinstance(findings, list):
        errors.append("findings 必须是数组（正式 CONFIRMED 发现）")
        findings = []
    if not isinstance(refuted, list):
        errors.append("refuted_findings 必须是数组")
        refuted = []
    if not isinstance(needs, list):
        errors.append("needs_evidence_findings 必须是数组")
        needs = []

    # 6. 正式 findings 硬规则 --------------------------------------------------------
    seen_ids: set[str] = set()
    seen_fingerprints: set[str] = set()
    sev_counts = {s: 0 for s in SEVERITIES}
    five_counts = {t: 0 for t in FIVE_TIERS}
    axis_counts = {"standards": 0, "spec": 0, "both": 0, "unclassified": 0}
    open_p0 = False

    for idx, finding in enumerate(findings):
        where = f"findings[{idx}]"
        if not isinstance(finding, dict):
            errors.append(f"{where}: 必须是对象")
            continue

        for key in FORMAL_REQUIRED:
            if key not in finding:
                errors.append(f"{where}: 缺少必填字段 {key}")

        fid = finding.get("id")
        if not isinstance(fid, str) or not ID_RE.match(fid):
            errors.append(f"{where}.id={fid!r} 必须匹配 ^AUDIT-\\d{{3}}$（如 AUDIT-001）")
        elif fid in seen_ids:
            errors.append(f"{where}.id={fid} 在报告中重复")
        else:
            seen_ids.add(fid)

        severity = finding.get("severity")
        if severity not in SEVERITIES:
            errors.append(f"{where}.severity={severity!r} 必须是 P0/P1/P2/P3")
        else:
            sev_counts[severity] += 1

        five_tier = finding.get("five_tier")
        if five_tier not in FIVE_TIERS:
            errors.append(f"{where}.five_tier={five_tier!r} 必须是 {', '.join(FIVE_TIERS)}")
        else:
            five_counts[five_tier] += 1

        # P 级与五档默认映射；偏离必须给 severity_rationale
        if severity in SEV_TO_FIVE and five_tier in FIVE_TIERS:
            if five_tier != SEV_TO_FIVE[severity] and not _is_nonempty_str(
                finding.get("severity_rationale")
            ):
                errors.append(
                    f"{where}({fid}): severity={severity} 与 five_tier={five_tier} 不符合默认映射 "
                    f"{severity}->{SEV_TO_FIVE[severity]}；如为上下文调整必须填写 severity_rationale"
                )

        dimensions = finding.get("dimensions")
        if not isinstance(dimensions, list) or not dimensions or not all(
            isinstance(d, str) and d for d in dimensions
        ):
            errors.append(f"{where}.dimensions 必须是非空字符串数组（A?/C?/MLPS/...）")

        axis = finding.get("axis")
        if axis not in AXES:
            errors.append(f"{where}.axis={axis!r} 必须是 {', '.join(AXES)}")
        elif axis == "none":
            axis_counts["unclassified"] += 1
        else:
            axis_counts[axis] += 1

        for text_key in ("title", "claim", "impact", "recommendation"):
            if not _is_nonempty_str(finding.get(text_key)):
                errors.append(f"{where}.{text_key} 必须是非空字符串")
        if "assumptions" in finding and not isinstance(finding.get("assumptions"), list):
            errors.append(f"{where}.assumptions 必须是字符串数组")

        confidence = finding.get("confidence")
        if confidence not in CONFIDENCE:
            errors.append(f"{where}.confidence={confidence!r} 必须是 high/medium/low")

        status = finding.get("status")
        if status not in STATUSES:
            errors.append(f"{where}.status={status!r} 非法，允许 {', '.join(STATUSES)}")

        # 位置与文件存在性
        _check_location(finding.get("location"), root, where, errors)

        # 证据
        _check_evidence_list(finding.get("evidence"), errors, where)

        # 指纹
        fingerprint = finding.get("fingerprint")
        if not isinstance(fingerprint, str) or not FINGERPRINT_RE.match(fingerprint):
            errors.append(
                f"{where}({fid}): fingerprint 必须是 40 位小写 sha1 hex（剔除行号/时间戳等易变字段）"
            )
        elif fingerprint in seen_fingerprints:
            errors.append(f"{where}({fid}): fingerprint {fingerprint} 与另一条发现重复")
        else:
            seen_fingerprints.add(fingerprint)

        # 对抗复核：正式发现必须 CONFIRMED
        refutation = finding.get("refutation")
        if not isinstance(refutation, dict):
            errors.append(f"{where}({fid}): 缺少 refutation 对象，正式发现必须经 Finder/Refuter 复核")
        else:
            verdict_value = refutation.get("verdict")
            if verdict_value != "CONFIRMED":
                errors.append(
                    f"{where}({fid}): 正式 findings 的 refutation.verdict 必须为 CONFIRMED，"
                    f"实际 {verdict_value!r}；REFUTED/NEEDS-EVIDENCE 请放入对应附录数组"
                )
            if not _is_nonempty_str(refutation.get("reason")):
                errors.append(f"{where}({fid}): refutation.reason 必须是非空字符串（反驳/确认依据）")
            ref_evidence = refutation.get("evidence", refutation.get("refuter_evidence"))
            if severity in ("P0", "P1"):
                if not isinstance(ref_evidence, list) or not ref_evidence:
                    errors.append(
                        f"{where}({fid}): {severity} 推断类发现必须有 Refuter 证据 "
                        "refutation.evidence/refuter_evidence（独立反驳记录）"
                    )

        # P0 否决与关闭证据
        if severity == "P0" and status != "closed":
            open_p0 = True
        if severity == "P0" and status == "closed":
            verification = finding.get("verification")
            if not isinstance(verification, dict) or not _is_nonempty_str(
                verification.get("evidence_ref")
            ):
                errors.append(
                    f"{where}({fid}): P0 已关闭必须提供 verification.evidence_ref "
                    "（复验命令输出/CI/证据引用），不接受仅自述已修复"
                )

    # 7. 附录数组：裁决必须匹配，ID 全局唯一 -------------------------------------------
    def _check_appendix(items: list[Any], expected_verdict: str, field_name: str) -> None:
        for idx, item in enumerate(items):
            where = f"{field_name}[{idx}]"
            if not isinstance(item, dict):
                errors.append(f"{where}: 必须是对象")
                continue
            fid = item.get("id")
            if not isinstance(fid, str) or not ID_RE.match(fid):
                errors.append(f"{where}.id={fid!r} 必须匹配 ^AUDIT-\\d{{3}}$")
            elif fid in seen_ids:
                errors.append(f"{where}.id={fid} 与正式 findings 或其他附录重复（同一 ID 不得跨数组）")
            else:
                seen_ids.add(fid)
            refutation = item.get("refutation")
            if not isinstance(refutation, dict):
                errors.append(f"{where}({fid}): 附录发现必须含 refutation 对象")
                continue
            if refutation.get("verdict") != expected_verdict:
                errors.append(
                    f"{where}({fid}): {field_name} 中每项 refutation.verdict 必须为 "
                    f"{expected_verdict}，实际 {refutation.get('verdict')!r}"
                )
            if not _is_nonempty_str(refutation.get("reason")):
                errors.append(f"{where}({fid}): refutation.reason 必须是非空字符串")

    _check_appendix(refuted, "REFUTED", "refuted_findings")
    _check_appendix(needs, "NEEDS-EVIDENCE", "needs_evidence_findings")

    # 8. summary 计数一致性 -----------------------------------------------------------
    summary = data.get("summary")
    if isinstance(summary, dict):
        by_sev = summary.get("by_severity")
        if isinstance(by_sev, dict):
            for sev in SEVERITIES:
                actual = sev_counts[sev]
                reported = by_sev.get(sev.lower())
                if reported != actual:
                    errors.append(
                        f"summary.by_severity.{sev.lower()}={reported!r} 与正式 findings 实际 "
                        f"{sev} 数量 {actual} 不一致（REFUTED/NEEDS-EVIDENCE 不计入）"
                    )
        else:
            errors.append("summary.by_severity 必须是对象且含 p0/p1/p2/p3")

        by_five = summary.get("by_severity_five_tier")
        if isinstance(by_five, dict):
            for tier in FIVE_TIERS:
                actual = five_counts[tier]
                reported = by_five.get(tier)
                if reported != actual:
                    errors.append(
                        f"summary.by_severity_five_tier.{tier}={reported!r} 与正式 findings 实际 "
                        f"{tier} 数量 {actual} 不一致"
                    )
        else:
            errors.append("summary.by_severity_five_tier 必须是对象")

        by_axis = summary.get("by_axis")
        if isinstance(by_axis, dict):
            for axis_key, actual in axis_counts.items():
                reported = by_axis.get(axis_key)
                if reported != actual:
                    errors.append(
                        f"summary.by_axis.{axis_key}={reported!r} 与正式 findings 实际 {actual} 不一致"
                    )
        else:
            errors.append("summary.by_axis 必须是对象")

        ref_counts = summary.get("refutation")
        if isinstance(ref_counts, dict):
            expected_ref = {
                "confirmed": len(findings),
                "refuted": len(refuted),
                "needs_evidence": len(needs),
            }
            for key, actual in expected_ref.items():
                reported = ref_counts.get(key)
                if reported != actual:
                    errors.append(
                        f"summary.refutation.{key}={reported!r} 与实际数组长度 {actual} 不一致"
                    )
        else:
            errors.append("summary.refutation 必须是对象")
    elif "summary" in data:
        errors.append("summary 必须是对象")

    # 9. P0 否决与总体结论 ------------------------------------------------------------
    if open_p0:
        if not isinstance(verdict, dict) or verdict.get("overall") != "red":
            errors.append(
                "存在未关闭 P0：verdict.overall 必须为 red（健康分/趋势不得覆盖 P0 否决）"
            )
        if not isinstance(verdict, dict) or verdict.get("p0_veto") is not True:
            errors.append("存在未关闭 P0：verdict.p0_veto 必须为 true")
    elif isinstance(verdict, dict) and verdict.get("p0_veto") is True:
        warnings.append("verdict.p0_veto=true 但未发现未关闭 P0，请确认口径")

    # 10. evidence_manifest / limitations --------------------------------------------
    manifest = data.get("evidence_manifest")
    if isinstance(manifest, dict):
        if not isinstance(manifest.get("commands_run"), list):
            errors.append("evidence_manifest.commands_run 必须是数组")
        if not isinstance(manifest.get("artifacts"), list):
            errors.append("evidence_manifest.artifacts 必须是数组")
    elif "evidence_manifest" in data:
        errors.append("evidence_manifest 必须是对象")

    limitations = data.get("limitations")
    if "limitations" in data and not isinstance(limitations, list):
        errors.append("limitations 必须是字符串数组（允许空数组，但字段必须存在）")

    return errors, warnings


# --------------------------------------------------------------------------------------
# self-test：在系统临时目录构造 valid / invalid 两份最小报告，不污染仓库
# --------------------------------------------------------------------------------------

def _fingerprint(seed: str) -> str:
    return hashlib.sha1(seed.encode("utf-8")).hexdigest()


def _valid_report() -> dict[str, Any]:
    return {
        "schema_version": SCHEMA_VERSION,
        "meta": {
            "generated_at": "2026-12-26T00:00:00Z",
            "mode": "full",
            "repo_root": ".",
        },
        "scope": {
            "paths": ["."],
            "focus": ["all"],
            "depth": "standard",
            "files_audited": 1,
            "total_files": 1,
        },
        "verdict": {
            "overall": "yellow",
            "rationale": "自检用例：1 条 CONFIRMED P2，证据齐全",
            "p0_veto": False,
        },
        "summary": {
            "by_severity": {"p0": 0, "p1": 0, "p2": 1, "p3": 0},
            "by_severity_five_tier": {
                "critical": 0,
                "high": 0,
                "medium": 1,
                "low": 0,
                "info": 0,
            },
            "by_axis": {"standards": 0, "spec": 0, "both": 0, "unclassified": 1},
            "refutation": {"confirmed": 1, "refuted": 0, "needs_evidence": 0},
        },
        "findings": [
            {
                "id": "AUDIT-001",
                "title": "selftest valid finding",
                "severity": "P2",
                "five_tier": "medium",
                "dimensions": ["C6"],
                "axis": "none",
                "location": {"file": "README.md", "line_start": 1},
                "claim": "selftest claim",
                "evidence": [
                    {"type": "path_line", "ref": "README.md:1", "excerpt": "selftest"}
                ],
                "assumptions": [],
                "impact": "selftest impact",
                "recommendation": "selftest recommendation",
                "confidence": "high",
                "refutation": {
                    "verdict": "CONFIRMED",
                    "reason": "selftest refuter confirmed with path evidence",
                    "evidence": [{"type": "path_line", "ref": "README.md:1"}],
                },
                "fingerprint": _fingerprint("selftest-valid"),
                "status": "open",
            }
        ],
        "refuted_findings": [],
        "needs_evidence_findings": [],
        "evidence_manifest": {"commands_run": [], "artifacts": []},
        "limitations": ["self-test synthetic report"],
    }


def _invalid_report() -> dict[str, Any]:
    report = copy.deepcopy(_valid_report())
    report["verdict"] = {
        "overall": "green",  # 与未关闭 P0 冲突
        "rationale": "自检 invalid 用例：故意制造多处违规",
        "p0_veto": False,
    }
    bad = report["findings"][0]
    bad.update(
        {
            "id": "BAD-ID",  # 违反 AUDIT-NNN
            "severity": "P0",
            "five_tier": "low",  # 与 P0 默认映射冲突且无 severity_rationale
            "axis": "weird",  # 非法枚举
            "evidence": [],  # 无证据
            "claim": "",  # 空 claim
            "fingerprint": "deadbeef",  # 非 40 位 hex
            "status": "open",  # 未关闭 P0
            "refutation": {
                "verdict": "NEEDS-EVIDENCE",  # 正式数组中必须 CONFIRMED
                "reason": "",
            },
        }
    )
    # summary 故意保留 P2=1，与实际 P0=1 不一致
    return report


def run_self_test() -> int:
    failures: list[str] = []

    with tempfile.TemporaryDirectory(prefix="ea-validate-selftest-") as tmp:
        tmp_path = Path(tmp)
        valid_file = tmp_path / "valid.json"
        invalid_file = tmp_path / "invalid.json"
        valid_file.write_text(json.dumps(_valid_report()), encoding="utf-8")
        invalid_file.write_text(json.dumps(_invalid_report()), encoding="utf-8")

        # 同时验证文件可被读回（覆盖 CLI 的 JSON IO 路径约定）
        valid_loaded = json.loads(valid_file.read_text(encoding="utf-8"))
        invalid_loaded = json.loads(invalid_file.read_text(encoding="utf-8"))

    valid_errors, valid_warnings = validate_report(valid_loaded, root=None)
    if valid_errors:
        failures.append("valid 用例期望 0 error，实际：\n  - " + "\n  - ".join(valid_errors))
    else:
        print("[SELF-TEST] valid 用例 PASS（0 error，%d warning）" % len(valid_warnings))

    invalid_errors, _ = validate_report(invalid_loaded, root=None)
    joined = "\n".join(invalid_errors)
    expected_tokens = (
        "AUDIT-",
        "fingerprint",
        "evidence",
        "CONFIRMED",
        "p0_veto",
        "by_severity",
    )
    if not invalid_errors:
        failures.append("invalid 用例期望出现 error，实际 0 条")
    else:
        missing = [token for token in expected_tokens if token not in joined]
        if missing:
            failures.append(
                "invalid 用例错误信息缺少关键规则 token: "
                + ", ".join(missing)
                + "\n实际错误：\n  - "
                + "\n  - ".join(invalid_errors)
            )
        else:
            print(
                f"[SELF-TEST] invalid 用例 PASS（预期 FAIL，捕获 {len(invalid_errors)} 个 error，"
                "覆盖 id/fingerprint/evidence/CONFIRMED/P0 否决/计数）"
            )

    if failures:
        print("[SELF-TEST] FAIL")
        for failure in failures:
            print(f"  [ERROR] {failure}")
        return 1

    print("[SELF-TEST] ALL PASS（临时文件已清理，未写入仓库）")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="engineering-audit 机器报告校验器（零第三方依赖）"
    )
    parser.add_argument("--report", help="待校验的审计报告 JSON 路径")
    parser.add_argument("--root", default=".", help="审计仓库根，用于核对 location.file 存在性（默认当前目录）")
    parser.add_argument("--strict", action="store_true", help="warning 也以退出码 1 失败")
    parser.add_argument("--self-test", action="store_true", help="运行内置 valid/invalid 合成用例")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test()

    if not args.report:
        parser.error("必须提供 --report <path>，或使用 --self-test")

    report_path = Path(args.report)
    try:
        raw = report_path.read_text(encoding="utf-8-sig")
        data = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[FATAL] 无法读取/解析报告 {report_path}: {exc}", file=sys.stderr)
        return 2

    root = Path(args.root) if args.root else None
    if root is not None and not root.exists():
        print(f"[FATAL] --root 不存在: {root}", file=sys.stderr)
        return 2

    errors, warnings = validate_report(data, root=root)

    for warn in warnings:
        print(f"[WARN] {warn}")
    for err in errors:
        print(f"[ERROR] {err}")

    if errors:
        print(f"FAIL: {len(errors)} error(s), {len(warnings)} warning(s) — 报告未通过硬校验")
        return 1
    if args.strict and warnings:
        print(f"FAIL(strict): 0 error, {len(warnings)} warning(s)")
        return 1

    print(f"PASS: 报告通过证据硬校验（0 error, {len(warnings)} warning(s)）")
    print("注意：PASS 仅表示结构与证据规则成立，不代表审计结论本身必然正确。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
