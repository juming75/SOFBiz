#!/usr/bin/env python3
"""Validate the SOFBiz audit profile skill metadata and local Markdown links.

The checker uses only the Python standard library so it can run directly in
GitHub Actions and on a local Windows/macOS/Linux machine.

Exit codes:
  0  profile is valid
  1  profile content is invalid
  2  profile root or IO error
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from urllib.parse import unquote

DEFAULT_PROFILE_ROOT = Path(__file__).resolve().parents[1]
FRONTMATTER_RE = re.compile(r"^---\r?\n(.*?)\r?\n---\r?\n", re.S)
FIELD_RE_TEMPLATE = r"^{field}:\s*(.+?)\s*$"
LINK_RE = re.compile(r"!?\[[^\]\n]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
SKIP_LINK_PREFIXES = ("http://", "https://", "mailto:", "tel:", "#", "file://")
MAX_DESCRIPTION_LENGTH = 200
FORBIDDEN_DESCRIPTION_TOKENS = (": ", "<", ">", "TODO")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Validate SOFBiz audit profile skill")
    parser.add_argument("--profile-root", default=str(DEFAULT_PROFILE_ROOT), help="Profile skill root")
    return parser.parse_args(argv)


def extract_frontmatter(text: str) -> dict[str, str]:
    match = FRONTMATTER_RE.match(text)
    if not match:
        raise ValueError("missing YAML frontmatter")

    frontmatter = match.group(1)
    fields: dict[str, str] = {}
    for field in ("name", "description"):
        field_match = re.search(
            FIELD_RE_TEMPLATE.format(field=field),
            frontmatter,
            re.MULTILINE,
        )
        if not field_match:
            raise ValueError(f"missing frontmatter field: {field}")
        fields[field] = field_match.group(1).strip()
    return fields


def validate_frontmatter(profile_root: Path, text: str, errors: list[str]) -> int:
    try:
        fields = extract_frontmatter(text)
    except ValueError as exc:
        errors.append(str(exc))
        return 0

    expected_name = profile_root.name
    name = fields["name"]
    description = fields["description"]

    if name != expected_name:
        errors.append(f"frontmatter name {name!r} does not match directory {expected_name!r}")

    if not description:
        errors.append("frontmatter description must not be empty")
    elif len(description) > MAX_DESCRIPTION_LENGTH:
        errors.append(
            f"description is {len(description)} chars; maximum is {MAX_DESCRIPTION_LENGTH}"
        )

    for token in FORBIDDEN_DESCRIPTION_TOKENS:
        if token in description:
            errors.append(f"description contains forbidden token: {token!r}")

    return len(description)


def validate_markdown_links(profile_root: Path, text: str, errors: list[str]) -> int:
    link_count = 0
    skill_file = profile_root / "SKILL.md"
    for raw_target in LINK_RE.findall(text):
        target = raw_target.strip()
        if not target or target.startswith(SKIP_LINK_PREFIXES):
            continue

        path_part = target.split("#", 1)[0].split("?", 1)[0]
        if not path_part:
            continue

        link_count += 1
        candidate = (skill_file.parent / unquote(path_part)).resolve()
        if not candidate.exists():
            errors.append(f"broken local Markdown link: {target}")

    return link_count


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    profile_root = Path(args.profile_root).resolve()
    skill_file = profile_root / "SKILL.md"

    if not profile_root.is_dir():
        print(f"[FATAL] profile root does not exist or is not a directory: {profile_root}", file=sys.stderr)
        return 2
    if not skill_file.is_file():
        print(f"[FATAL] SKILL.md does not exist: {skill_file}", file=sys.stderr)
        return 2

    try:
        text = skill_file.read_text(encoding="utf-8")
    except OSError as exc:
        print(f"[FATAL] cannot read {skill_file}: {exc}", file=sys.stderr)
        return 2

    errors: list[str] = []
    description_length = validate_frontmatter(profile_root, text, errors)
    link_count = validate_markdown_links(profile_root, text, errors)

    if errors:
        print("SOFBIZ AUDIT PROFILE VALIDATION FAIL", file=sys.stderr)
        for error in errors:
            print(f"  [FAIL] {error}", file=sys.stderr)
        return 1

    print("SOFBIZ AUDIT PROFILE OK")
    print(f"  name               : {profile_root.name}")
    print(f"  description chars  : {description_length} (max {MAX_DESCRIPTION_LENGTH})")
    print(f"  local links checked: {link_count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
