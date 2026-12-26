# -*- coding: utf-8 -*-
"""
engineering-audit 机械证据采集（只读）。

采集项（对应 audit-checklist 的 A4/A5/A6/C2/C3/C4 等）：
  - git 基线：分支、HEAD、工作区脏度、未跟踪交付物清单
  - 提交粒度与作者：近 20 个提交的增删行数、作者集合、单提交过大标记
  - 敏感文件与忽略状态：被跟踪且被修改的密钥文件、未忽略的配置文件/审计日志/PoC 目录
  - 密钥键名扫描（只输出键名与值长度，绝不输出值）
  - CI：工作流文件、是否监听当前分支、是否接入契约/测试/构建门禁
  - 测试清单、契约/规格/ADR 清单与规格状态行
  - 锁定文件与本地部署/Compose 等证据位置

用法：
  python collect_evidence.py [--root <repo>] [--json] [--diff-base <git-ref>]

退出码：0 采集完成（不代表通过）；2 路径/环境错误。
仅使用 Python 标准库。
"""
import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

EXCLUDE_DIRS = {
    ".git", "node_modules", "build", "dist", "target", "__pycache__",
    ".venv", ".venv-cv2", "venv", ".next", ".gradle", "vendor",
}
SECRET_NAME_RE = re.compile(
    r"(^|[._-])(secret|secrets|passwd|password|pwd|token|apikey|api[_-]?key|private[_-]?key|credential|credentials)([._-]|$)|\.(pem|key|p12|pfx|jks)$",
    re.IGNORECASE,
)
AUDIT_PATH_RE = re.compile(r"(^|/)(runtime|logs?|audit)(/|$)|\.jsonl$", re.IGNORECASE)
CODE_EXT = {".ts", ".tsx", ".js", ".jsx", ".java", ".groovy", ".py", ".go", ".rs",
            ".md", ".adoc", ".sql", ".xml", ".html", ".css", ".vue"}
SPEC_FILE_RE = re.compile(r"(^|/)(spec|tasks|checklist)\.md$", re.IGNORECASE)
TEST_FILE_RE = re.compile(
    r"(^|/)(tests?|__tests__|spec|e2e)(/|$)|(^|/)test_[^/]+\.py$|_test\.py$|\.(test|spec)\.[a-z]+$|(Test|Tests|IT)\.(java|groovy|kt|scala)$",
    re.IGNORECASE,
)
GATE_KEYWORDS = [
    "check_consistency", "contracts", "redocly", "openapi", "eslint", "lint",
    "typecheck", "tsc", "npm test", "pnpm test", "yarn test", "vitest", "jest",
    "pytest", "cargo test", "clippy", "gradle", "check", "testIntegration", "build",
]


def run(cmd, cwd, timeout=60):
    try:
        p = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, timeout=timeout,
                           encoding="utf-8", errors="replace")
        return p.returncode, p.stdout.strip(), p.stderr.strip()
    except Exception as e:  # noqa: BLE001
        return -1, "", str(e)


def is_ignored(root: Path, rel: str) -> bool:
    code, _, _ = run(["git", "check-ignore", "-q", "--", rel], root, timeout=10)
    return code == 0


def walk_files(root: Path, limit=20000):
    count = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS and not d.startswith(".venv")]
        for fn in filenames:
            count += 1
            if count > limit:
                return
            yield Path(dirpath) / fn


def scan_keys(text):
    """只提取疑似密钥键名与值长度，不输出值。"""
    keys = []
    for line in text.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or s.startswith("//") or "=" not in s:
            continue
        k, _, v = s.partition("=")
        k = k.strip().lstrip("export ").strip()
        if SECRET_NAME_RE.search(k) or re.search(r"(secret|key|token|password)", k, re.IGNORECASE):
            keys.append({"key": k, "value_chars": len(v.strip().strip('"').strip("'"))})
    return keys


def collect(root: Path, diff_base=None):
    rep = {"root": str(root), "git": {}, "flags": []}
    flags = rep["flags"]

    # ---------- git baseline ----------
    code, branch, _ = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], root)
    code2, head, _ = run(["git", "rev-parse", "HEAD"], root)
    code3, status, _ = run(["git", "status", "--porcelain"], root)
    rep["git"] = {"is_repo": code == 0, "branch": branch, "head": head}
    if code != 0:
        flags.append("A5: 不是 git 仓库或 git 不可用，无法验证版本基准与可重放性")
        mod, untracked = [], []
    else:
        mod = [l[3:] for l in status.splitlines() if l and not l.startswith("??")]
        untracked = [l[3:] for l in status.splitlines() if l.startswith("??")]
        rep["git"].update({"modified": mod, "untracked": untracked,
                           "dirty_count": len(mod) + len(untracked)})
        if len(mod) + len(untracked) > 0:
            flags.append(f"A5/C4: 工作区不干净，{len(mod)} 个修改 + {len(untracked)} 条未跟踪路径；未提交交付物无法版本化/回滚")
        if len(untracked) > 20:
            flags.append("A5: 未跟踪路径 >20，疑似整块交付物未入库")
        # default branch detection
        _, rbranch, _ = run(["git", "symbolic-ref", "refs/remotes/origin/HEAD"], root)
        rep["git"]["default_branch_hint"] = rbranch.split("/")[-1] if rbranch else ""

        # ---------- optional diff/incremental file list (append-only) ----------
        if diff_base:
            dc, tracked, derr = run(
                ["git", "diff", "--name-only", f"{diff_base}...HEAD"], root
            )
            _, untracked_all, _ = run(
                ["git", "ls-files", "--others", "--exclude-standard"], root
            )
            tracked_files = [p for p in tracked.splitlines() if p.strip()]
            untracked_files = [p for p in untracked_all.splitlines() if p.strip()]
            existing = sorted({
                p for p in tracked_files + untracked_files if (root / p).exists()
            })
            rep["changed_files"] = {
                "base": diff_base,
                "tracked_diff": tracked_files,
                "untracked": untracked_files,
                "existing_in_worktree": existing,
                "error": derr if dc != 0 else "",
            }
            if dc != 0:
                flags.append(
                    "A5/A6: --diff-base " + str(diff_base)
                    + " 的 git diff 失败，应回退 full 模式并在报告声明：" + derr[:160]
                )

    # ---------- commits ----------
    commits = []
    if code == 0:
        _, log, _ = run(["git", "log", "-20", "--pretty=format:__C__%H|%an|%ad|%s", "--date=short", "--shortstat"], root)
        cur = None
        for line in log.splitlines():
            if line.startswith("__C__"):
                parts = line[5:].split("|", 3)
                cur = {"hash": parts[0][:8], "author": parts[1] if len(parts) > 1 else "",
                       "date": parts[2] if len(parts) > 2 else "", "subject": parts[3] if len(parts) > 3 else "",
                       "insertions": 0, "deletions": 0}
                commits.append(cur)
            elif cur is not None and ("changed" in line or "insertion" in line or "deletion" in line):
                m = re.search(r"(\d+) insertion", line)
                d = re.search(r"(\d+) deletion", line)
                if m:
                    cur["insertions"] = int(m.group(1))
                if d:
                    cur["deletions"] = int(d.group(1))
        for c in commits:
            c["changed"] = c["insertions"] + c["deletions"]
        authors = sorted({c["author"] for c in commits})
        large = [c["hash"] + " " + c["subject"][:60] + f" (+{c['insertions']}/-{c['deletions']})"
                 for c in commits if c["changed"] > 400]
        rep["commits"] = {"recent": commits, "authors": authors, "large_commits": large}
        if large:
            flags.append(f"C4: 近 20 个提交中有 {len(large)} 个跨度 >400 行，需检查是否按可独立验证/可回滚切片")
        if len(authors) == 1:
            flags.append(f"A8: 近 20 个提交作者只有 1 人（{authors[0]}），需核对人类批准/评审留痕")
        # committed secrets in history (filename only)
        _, hist, _ = run(["git", "log", "--all", "--name-only", "--pretty=format:", "-20"], root)
        hist_hit = sorted({h for h in hist.splitlines() if h.strip() and (
            SECRET_NAME_RE.search(h) or Path(h).name in ("security.properties", "start.properties")
            or ".env" in Path(h).name)})
        if hist_hit:
            flags.append(f"A3: 近期提交历史出现疑似敏感文件名（仅文件名）：{', '.join(hist_hit[:10])}")

    # ---------- sensitive files ----------
    tracked_sensitive, untracked_sensitive = [], []
    for rel in (mod if code == 0 else []):
        if SECRET_NAME_RE.search(rel) or rel.endswith("security.properties") or rel.endswith("start.properties"):
            tracked_sensitive.append(rel)
    if tracked_sensitive:
        flags.append(f"A3/C2: 被 git 跟踪且本地已修改的敏感文件：{', '.join(tracked_sensitive)}；提交会带出本机密钥")
    for rel in untracked:
        cands = []
        if rel.endswith("/") and (root / rel).is_dir():
            cands = [fp.relative_to(root).as_posix() for fp in walk_files(root / rel, limit=500)]
        else:
            cands = [rel]
        for c in cands:
            name = c.rsplit("/", 1)[-1]
            suffix = Path(name).suffix.lower()
            secret_hit = bool(SECRET_NAME_RE.search(c)) and suffix not in CODE_EXT and suffix != ".template"
            env_hit = name.startswith(".env") and not name.endswith(".template")
            if secret_hit or name.endswith(".properties") or env_hit or AUDIT_PATH_RE.search(c):
                if not is_ignored(root, c):
                    untracked_sensitive.append(c)
    if untracked_sensitive:
        flags.append(f"A3/C2: 存在未跟踪且未被忽略的配置/审计类文件：{', '.join(untracked_sensitive[:10])}（应入 .gitignore 或提供 .template）")
    key_scan = []
    for rel in untracked_sensitive[:5]:
        fp = root / rel
        if fp.is_file() and fp.stat().st_size < 200000:
            try:
                keys = scan_keys(fp.read_text(encoding="utf-8", errors="replace"))
                if keys:
                    key_scan.append({"file": rel, "keys": keys})
            except OSError:
                pass
    rep["sensitive"] = {"tracked_modified": tracked_sensitive, "untracked_not_ignored": untracked_sensitive,
                        "key_names_only": key_scan, "history_filename_hits": hist_hit if code == 0 else []}

    # ---------- CI ----------
    wf_dir = root / ".github" / "workflows"
    workflows = []
    wf_texts = []
    branch = rep["git"].get("branch", "")
    if wf_dir.is_dir():
        for wf in sorted(wf_dir.glob("*.y*ml")):
            try:
                txt = wf.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            low = txt.lower()
            wf_texts.append(low)
            branches = re.findall(r"^\s*-?\s*['\"]?(trunk|main|master|release\*?)['\"]?\s*$", txt, re.M)
            hits = sorted({k for k in GATE_KEYWORDS if k in low})
            listens_branch = (branch in branches) or ("**" in branches)
            workflows.append({"file": wf.name, "branches": sorted(set(branches)), "gate_hits": hits,
                              "listens_current_branch": listens_branch})
    if not workflows:
        flags.append("A6: 未发现 .github/workflows，缺 CI 门禁")
    elif branch and not any(w["listens_current_branch"] for w in workflows):
        flags.append(f"A6: CI 工作流未监听当前分支 {branch}（分支过滤：{sorted({b for w in workflows for b in w['branches']})}），变更不会自动触发门禁")
    gate_text = " ".join(wf_texts)
    for must in ("contract", "lint", "test"):
        if must not in gate_text:
            flags.append(f"A6: CI 未见与 {must} 相关的门禁关键字")
    rep["ci"] = {"workflows": workflows, "pre_commit": (root / ".pre-commit-config.yaml").exists(),
                 "dependabot": (root / ".github" / "dependabot.yml").exists()}

    # ---------- tests ----------
    test_files = []
    for fp in walk_files(root):
        rel = fp.relative_to(root).as_posix()
        if TEST_FILE_RE.search(rel):
            test_files.append(rel)
    by_top = {}
    for rel in test_files:
        top = rel.split("/")[0] if "/" in rel else "."
        by_top[top] = by_top.get(top, 0) + 1
    rep["tests"] = {"count": len(test_files), "by_top_dir": dict(sorted(by_top.items(), key=lambda kv: -kv[1])[:12]),
                    "files": test_files[:40]}
    if len(test_files) <= 2:
        flags.append(f"A4/C3: 测试文件仅 {len(test_files)} 个，核心路径很可能缺少入库自动化测试与对抗性证据")

    # ---------- contracts / specs / docs ----------
    contracts, specs, adrs, skills = [], [], [], []
    spec_status = []
    for fp in walk_files(root):
        rel = fp.relative_to(root).as_posix()
        low = rel.lower()
        if re.search(r"(openapi|swagger)[^/]*\.(ya?ml|json)$|(^|/)openapi(/|$)", low):
            contracts.append(rel)
        if re.search(r"error[-_]?codes?.*\.(md|json|ya?ml)$|(^|/)contracts(/|$)", low):
            contracts.append(rel)
        if SPEC_FILE_RE.search(rel) or low.endswith("/adr.md") or "/specs/" in low:
            specs.append(rel)
            try:
                for i, line in enumerate(fp.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                    if re.search(r"状态[:：]|^\s*status\s*:", line, re.I):
                        spec_status.append({"file": rel, "line": i, "text": line.strip()[:120]})
                        if re.search(r"待批准|待评审|draft|wip|pending", line, re.I):
                            flags.append(f"A2/A8: {rel}:{i} 规格状态疑似未批准（{line.strip()[:60]}）")
            except OSError:
                pass
        if re.search(r"(^|/)adr(s)?(/|$)|decision[-_]?record", low):
            adrs.append(rel)
        if re.search(r"(^|/)\.trae/skills/|(^|/)AGENTS\.md$|(^|/)CLAUDE\.md$", rel):
            skills.append(rel)
    rep["contracts"] = sorted(set(contracts))[:40]
    rep["specs"] = sorted(set(specs))[:40]
    rep["spec_status_lines"] = spec_status[:20]
    rep["adr_files"] = sorted(set(adrs))[:20]
    rep["agent_context_files"] = sorted(set(skills))[:20]
    if not rep["adr_files"]:
        flags.append("A2: 未发现 ADR/决策记录目录，决策是否留痕需人工核对")
    if not contracts:
        flags.append("A1: 未发现 OpenAPI/错误码注册表等契约文件")

    # ---------- evidence & hygiene ----------
    lockfiles = [p for p in ("package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock",
                             "gradle.lockfile", "medusa/package-lock.json", "contracts/package-lock.json")
                 if (root / p).exists()]
    infra = [p for p in ("compose.yaml", "docker-compose.yml", "Dockerfile") if (root / p).exists()]
    audit_logs = []
    for fp in walk_files(root):
        rel = fp.relative_to(root).as_posix()
        if re.search(r"(^|/)runtime/audit/.*\.jsonl$", rel):
            audit_logs.append(rel)
    rep["evidence_locations"] = {"lockfiles": lockfiles, "container_files": infra,
                                 "audit_logs": audit_logs[:10], "has_docs": (root / "docs").is_dir()}
    if audit_logs:
        flags.append(f"A3: 发现运行期审计日志样本 {audit_logs[:3]}；确认其被 .gitignore 忽略且不含生产数据")

    rep["summary"] = {"flag_count": len(flags), "flags": flags}
    return rep


def main():
    ap = argparse.ArgumentParser(description="engineering-audit 机械证据采集")
    ap.add_argument("--root", default=str(Path(__file__).resolve().parents[4]), help="仓库根目录")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--diff-base", default=None,
                    help="输出该 ref...HEAD 的已跟踪变更与未跟踪文件，供 diff/incremental 模式使用")
    args = ap.parse_args()
    root = Path(args.root).resolve()
    if not root.is_dir():
        print(f"[FATAL] 根目录不存在: {root}")
        sys.exit(2)
    rep = collect(root, args.diff_base)
    if args.json:
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return
    g = rep.get("git", {})
    print("== Engineering Audit mechanical evidence ==")
    print(f"root            : {rep['root']}")
    print(f"branch / HEAD   : {g.get('branch')} / {g.get('head')}")
    print(f"dirty / untracked: {len(g.get('modified', []))} / {len(g.get('untracked', []))}")
    commits = rep.get("commits", {})
    print(f"recent commits  : {len(commits.get('recent', []))}; authors: {commits.get('authors')}")
    print(f"large commits   : {len(commits.get('large_commits', []))}")
    print(f"CI workflows    : {[w['file'] + ':' + ','.join(w['branches']) for w in rep.get('ci', {}).get('workflows', [])]}")
    print(f"tests           : {rep.get('tests', {}).get('count')} by top dir: {rep.get('tests', {}).get('by_top_dir')}")
    print(f"contracts       : {len(rep.get('contracts', []))}")
    print(f"specs           : {len(rep.get('specs', []))}")
    print(f"adr files       : {len(rep.get('adr_files', []))}")
    print(f"lockfiles       : {rep.get('evidence_locations', {}).get('lockfiles')}")
    print(f"\n-- FLAGS ({len(rep['flags'])}) --")
    for f in rep["flags"]:
        print(f"  [FLAG] {f}")
    print("\n-- spec status lines --")
    for s in rep.get("spec_status_lines", []):
        print(f"  {s['file']}:{s['line']}  {s['text']}")
    changed = rep.get("changed_files")
    if changed:
        print(f"\n-- changed files vs {changed.get('base')} --")
        print(
            f"tracked_diff={len(changed.get('tracked_diff', []))} "
            f"untracked={len(changed.get('untracked', []))} "
            f"existing={len(changed.get('existing_in_worktree', []))}"
            + (f"  error={changed.get('error')}" if changed.get("error") else "")
        )
        for p in changed.get("existing_in_worktree", [])[:40]:
            print(f"  {p}")
    print("\n说明：FLAGS 是待人工核对的线索，不是最终判定；判定必须以审计清单 A1–A8 / C1–C6 与证据为准。")


if __name__ == "__main__":
    main()
