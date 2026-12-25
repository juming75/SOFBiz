#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""SOFBiz 密钥边界扫描（CI / 本地均可运行，仅标准库）。

检查：
  1. 已知本地敏感路径被 .gitignore 忽略；
  2. 受跟踪 framework 安全配置中的密钥字段不得为非空真实值；
  3. 自定义代码/配置目录中的高置信度凭据模式（私钥、云 AK、GitHub Token 等）；
  4. 配置文件中的 secret/password/token 字段不得填非占位符长值；
  5. 不得跟踪 .env（.env.template 除外）。

退出码：0 通过；1 发现疑似泄漏；2 执行错误。
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

IGNORE_RULES = [
    "plugins/carpai-erp-bridge/config/carpai-bridge.properties",
    "runtime/audit/ofbiz-query-2026-11-28.jsonl",
    "runtime/m2-e2e-push.ps1",
]

TRACKED_KEY_FIELDS = {
    "framework/security/config/security.properties": ["login.secret_key_string", "security.token.key"],
    "framework/start/src/main/resources/org/apache/ofbiz/base/start/start.properties": ["ofbiz.admin.key"],
}

SCAN_ROOTS = [
    "plugins/carpai-erp",
    "plugins/carpai-erp-bridge",
    "contracts",
    "docs",
    ".trae",
    "medusa/apps/backend/src",
    "medusa/apps/storefront/src",
    ".github",
    "scripts",
    "compose.yaml",
    "docker",
]

TEXT_EXTS = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".groovy", ".xml", ".yaml", ".yml", ".md",
             ".properties", ".json", ".template", ".sh", ".ps1", ".py", ".env"}
CONFIG_EXTS = {".properties", ".yaml", ".yml", ".env", ".template", ".json"}
MAX_BYTES = 1024 * 1024
# 明确的一次性 CI/示例环境夹具（均为临时值，非生产凭据）；其余路径一律扫描。
ALLOWLIST_PREFIXES = (
    ".github/workflows/live-api-smoke.yml",
    "docker/examples/postgres-demo/",
)

HIGH_CONFIDENCE = [
    ("private-key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("aws-access-key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("github-token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b")),
    ("openai-key", re.compile(r"\bsk-[A-Za-z0-9]{32,}\b")),
]
ASSIGNMENT = re.compile(
    r"(?i)^\s*(?:export\s+)?([A-Za-z0-9_.-]*(?:secret|password|passwd|token[_-]?key|api[_-]?key)[A-Za-z0-9_.-]*)\s*[:=]\s*(.+?)\s*$"
)
PLACEHOLDER_HINTS = ("__env__", "${", "$(", "<", "***", "example", "placeholder", "changeme",
                     "your_", "xxx", "localhost", "dummy", "test", "postgres://user:pass")


def git(*args):
    return subprocess.run(["git", *args], cwd=str(ROOT), capture_output=True, text=True)


def is_ignored(rel: str) -> bool:
    return git("check-ignore", "-q", rel).returncode == 0


def tracked_files():
    res = git("ls-files")
    return [line for line in res.stdout.splitlines() if line.strip()]


def untracked_files():
    res = git("ls-files", "--others", "--exclude-standard")
    return [line for line in res.stdout.splitlines() if line.strip()]


def main():
    problems = []

    # 1. 忽略规则
    for rel in IGNORE_RULES:
        if not is_ignored(rel):
            problems.append({"rule": "missing-ignore", "path": rel})

    # 2. 受跟踪 framework 密钥字段
    for rel, fields in TRACKED_KEY_FIELDS.items():
        p = ROOT / rel
        if not p.exists():
            problems.append({"rule": "missing-config", "path": rel})
            continue
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        for field in fields:
            for line in lines:
                if line.strip().startswith(field + "="):
                    value = line.split("=", 1)[1].strip()
                    if len(value) > 4:
                        problems.append({"rule": "real-secret-in-tracked-config", "path": rel,
                                         "field": field, "value_len": len(value)})

    # 3/4. 扫描自定义路径（跟踪 + 未忽略未跟踪）
    candidates = set()
    for rel in tracked_files() + untracked_files():
        if any(rel == r or rel.startswith(r + "/") for r in SCAN_ROOTS):
            candidates.add(rel)
    for rel in sorted(candidates):
        p = ROOT / rel
        if any(rel.startswith(pref) for pref in ALLOWLIST_PREFIXES):
            continue
        if not p.is_file() or p.stat().st_size > MAX_BYTES:
            continue
        suffix = p.suffix.lower()
        if suffix not in TEXT_EXTS and p.name != ".env.template":
            continue
        if p.name.endswith(".template"):
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        for rule, pat in HIGH_CONFIDENCE:
            if pat.search(text):
                problems.append({"rule": rule, "path": rel})
        if suffix in CONFIG_EXTS or p.name.startswith(".env"):
            for lineno, line in enumerate(text.splitlines(), 1):
                if line.lstrip().startswith("#"):
                    continue
                m = ASSIGNMENT.match(line)
                if not m:
                    continue
                key, value = m.group(1), m.group(2).strip().strip("\"'")
                low = value.lower()
                if not value or low in ("true", "false", "null") or any(h in low for h in PLACEHOLDER_HINTS):
                    continue
                if len(value) >= 16 and re.fullmatch(r"[A-Za-z0-9+/=_\-]+", value):
                    problems.append({"rule": "hardcoded-secret-value", "path": rel,
                                     "line": lineno, "key": key, "value_len": len(value)})

    # 5. .env 不得被跟踪
    for rel in tracked_files():
        name = rel.rsplit("/", 1)[-1]
        if name == ".env" or name.startswith(".env.") and not name.endswith(".template"):
            problems.append({"rule": "tracked-env-file", "path": rel})

    if problems:
        print("SECRET SCAN FAIL")
        for item in problems:
            print("  [FAIL]", item)
        return 1

    print(f"SECRET SCAN OK ({len(IGNORE_RULES)} ignore rules, {len(TRACKED_KEY_FIELDS)} tracked config files, {len(candidates)} candidate files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
