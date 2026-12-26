#!/usr/bin/env python3
"""engineering-audit 技能资产与 D3 合成回放清单校验器（零第三方依赖）。

检查：
  1. 技能必需文件存在；
  2. 技能内 Markdown 相对链接（含 references/templates）均可解析；
  3. tests/fixtures/**/expected-findings.json 结构完整，且证据锚点能在目标文件中命中。

本脚本只做静态完整性校验，不运行 Agent，也不声称合成 fixture 上的检出率。

退出码：0 全部通过；1 资产/清单错误；2 技能根或 IO 错误。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote

DEFAULT_SKILL_ROOT = Path(__file__).resolve().parents[1]

REQUIRED_FILES = [
    "SKILL.md",
    "references/audit-checklist.md",
    "references/audit-report-template.md",
    "references/adversarial-refutation.md",
    "references/severity-mapping.md",
    "schemas/audit-report.schema.json",
    "scripts/collect_evidence.py",
    "scripts/validate_audit_report.py",
    "tests/fixtures/synthetic-python-cli/expected-findings.json",
]

LINK_RE = re.compile(r"!?\[[^\]\n]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
FINDING_ID_RE = re.compile(r"^EF-\d{3}$")
ALLOWED_SEVERITIES = {"P0", "P1", "P2", "P3"}
ALLOWED_AXES = {"standards", "spec", "both", "unclassified"}
SKIP_LINK_PREFIXES = ("http://", "https://", "mailto:", "tel:", "#", "file://")


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Validate engineering-audit skill assets")
    parser.add_argument("--skill-root", default=str(DEFAULT_SKILL_ROOT), help="技能根目录")
    return parser.parse_args(argv)


def check_required_files(root: Path, errors: list[str]) -> None:
    for rel in REQUIRED_FILES:
        path = root / rel
        if not path.is_file():
            errors.append(f"缺少必需技能文件: {rel}")


def check_markdown_links(root: Path, errors: list[str]) -> tuple[int, int]:
    md_files = sorted(root.rglob("*.md"))
    link_count = 0
    for md_file in md_files:
        text = md_file.read_text(encoding="utf-8", errors="replace")
        for raw_target in LINK_RE.findall(text):
            target = raw_target.strip()
            if not target or target.startswith(SKIP_LINK_PREFIXES):
                continue
            path_part = target.split("#", 1)[0].split("?", 1)[0]
            if not path_part:
                continue
            link_count += 1
            candidate = (md_file.parent / unquote(path_part)).resolve()
            if not candidate.exists():
                rel_md = md_file.relative_to(root)
                errors.append(f"失效相对链接: {rel_md} -> {target}")
    return len(md_files), link_count


def _validate_manifest(manifest_path: Path, root: Path, errors: list[str]) -> int:
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f"fixture manifest 无法解析: {manifest_path}: {exc}")
        return 0

    rel_manifest = manifest_path.relative_to(root)
    if data.get("schema_version") != "1.0.0":
        errors.append(f"{rel_manifest}: schema_version 必须为 1.0.0")
    if data.get("kind") != "synthetic_audit_replay_fixture":
        errors.append(f"{rel_manifest}: kind 必须为 synthetic_audit_replay_fixture")
    if data.get("agent_benchmark") is not False:
        errors.append(f"{rel_manifest}: agent_benchmark 必须显式为 false（不得声称 Agent 检出率）")

    target_name = data.get("target_file")
    if not isinstance(target_name, str) or not target_name:
        errors.append(f"{rel_manifest}: target_file 必须是非空字符串")
        return 0
    target_path = (manifest_path.parent / target_name).resolve()
    try:
        target_path.relative_to(manifest_path.parent.resolve())
    except ValueError:
        errors.append(f"{rel_manifest}: target_file 不得通过 .. 逃逸 fixture 目录: {target_name}")
        return 0
    if not target_path.is_file():
        errors.append(f"{rel_manifest}: target_file 不存在: {target_name}")
        return 0

    try:
        target_lines = target_path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError as exc:
        errors.append(f"{rel_manifest}: 无法读取 target_file {target_name}: {exc}")
        return 0

    findings = data.get("expected_findings")
    if not isinstance(findings, list) or not findings:
        errors.append(f"{rel_manifest}: expected_findings 必须是非空数组")
        return 0

    seen_ids: set[str] = set()
    for index, finding in enumerate(findings, 1):
        prefix = f"{rel_manifest} expected_findings[{index}]"
        if not isinstance(finding, dict):
            errors.append(f"{prefix}: 必须是对象")
            continue
        finding_id = finding.get("id", "")
        if not FINDING_ID_RE.fullmatch(str(finding_id)):
            errors.append(f"{prefix}: id 必须匹配 EF-NNN，实际 {finding_id!r}")
        elif finding_id in seen_ids:
            errors.append(f"{prefix}: finding id 重复: {finding_id}")
        else:
            seen_ids.add(finding_id)
        if finding.get("severity") not in ALLOWED_SEVERITIES:
            errors.append(f"{prefix} {finding_id}: severity 非法: {finding.get('severity')!r}")
        if finding.get("axis") not in ALLOWED_AXES:
            errors.append(f"{prefix} {finding_id}: axis 非法: {finding.get('axis')!r}")

        line_start = finding.get("line_start")
        line_end = finding.get("line_end", line_start)
        if not isinstance(line_start, int) or not isinstance(line_end, int):
            errors.append(f"{prefix} {finding_id}: line_start/line_end 必须是整数")
            continue
        if not (1 <= line_start <= line_end <= len(target_lines)):
            errors.append(
                f"{prefix} {finding_id}: 行号越界 "
                f"({line_start}-{line_end}, target 共 {len(target_lines)} 行)"
            )
            continue

        must_contain = finding.get("must_contain")
        if isinstance(must_contain, str) and must_contain:
            window = "\n".join(target_lines[line_start - 1:line_end])
            if must_contain not in window:
                errors.append(
                    f"{prefix} {finding_id}: 证据锚点未在 {target_name}:{line_start}-{line_end} 命中: {must_contain!r}"
                )

    return len(seen_ids)


def check_fixtures(root: Path, errors: list[str]) -> tuple[int, int]:
    manifests = sorted((root / "tests/fixtures").rglob("expected-findings.json"))
    if not manifests:
        errors.append("未找到 tests/fixtures/**/expected-findings.json 合成回放清单")
        return 0, 0
    finding_count = 0
    for manifest in manifests:
        finding_count += _validate_manifest(manifest, root, errors)
    return len(manifests), finding_count


def main(argv=None) -> int:
    args = parse_args(argv)
    root = Path(args.skill_root).resolve()
    if not root.is_dir():
        print(f"[FATAL] skill root 不存在或不是目录: {root}", file=sys.stderr)
        return 2

    errors: list[str] = []
    check_required_files(root, errors)
    md_count, link_count = check_markdown_links(root, errors)
    fixture_count, finding_count = check_fixtures(root, errors)

    if errors:
        print("ENGINEERING-AUDIT SKILL ASSETS FAIL", file=sys.stderr)
        for error in errors:
            print(f"  [FAIL] {error}", file=sys.stderr)
        return 1

    print("ENGINEERING-AUDIT SKILL ASSETS OK")
    print(f"  required files    : {len(REQUIRED_FILES)}")
    print(f"  markdown files    : {md_count}, local links checked: {link_count}")
    print(f"  synthetic fixtures: {fixture_count}, expected findings: {finding_count}")
    print("  注：fixture 只固定回放证据，不代表 Agent 检出率基准。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
