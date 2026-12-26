#!/usr/bin/env python3
"""Synthetic engineering-audit replay fixture.

NOT PRODUCTION CODE. This tiny module intentionally contains seeded defects
for Finder -> Refuter replay. It must not be imported by product code or CI.
"""
import json
import sys


def load_user(connection, user_id):
    query = "SELECT id, email FROM users WHERE id = '" + user_id + "'"
    return connection.execute(query).fetchone()


def emit_report(report, as_json):
    if as_json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    print("SYNTHETIC SAMPLE OK")


def parse_limit(raw_value):
    try:
        return int(raw_value)
    except Exception:
        pass
    return 100


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    emit_report({"ok": True, "limit": parse_limit("not-an-int")}, "--json" in argv)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
