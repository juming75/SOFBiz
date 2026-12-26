# -*- coding: utf-8 -*-
"""
SOFBiz OFBiz 服务切片一致性收口校验（工作区技能 ofbiz-contract-check）。

检查链路：
  REST 资源(carpai.rest.xml) 引用的 service
    ├─ 必须在某个 servicedef/*.xml 中定义（engine/location 由 servicedef 负责）
    ├─ 必须在某个 Groovy 脚本中存在同名方法
    └─ /live/* 资源必须与 contracts/openapi/live-commerce.yaml 的 operationId/path 一一对应
  Groovy fail(http, code, ...) 抛出的业务码
    ├─ 必须已在 contracts/errors/error-codes.md 注册表登记
    └─ 必须符合 code = HTTP*100 + 序号（1..99）

用法：
  python check_consistency.py                 # 自动定位工作区根（脚本位于 <root>/.trae/skills/...）
  python check_consistency.py --root D:/studying/Carpfamily/SOFBiz
  python check_consistency.py --json          # stdout 仅输出机器可读 JSON

退出码：0 全部通过；1 存在不一致；2 路径/XML/IO 等执行错误。
--json 模式成功/失败均只向 stdout 输出一个 JSON 对象；执行错误输出含 fatal 字段的 JSON。
仅使用 Python 标准库。
"""
import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


class ContractCheckFatalError(RuntimeError):
    """输入路径、XML 或 IO 导致检查器无法执行；对应退出码 2。"""


def parse_xml(path: Path):
    try:
        return ET.parse(str(path)).getroot()
    except (ET.ParseError, OSError) as exc:
        raise ContractCheckFatalError(f"XML 读取/解析失败 {path}: {exc}") from exc


def collect_servicedef_services(svc_dir: Path):
    """返回 {service_name: servicedef 文件名}。"""
    found = {}
    files = sorted(svc_dir.glob("*.xml"))
    for f in files:
        root = parse_xml(f)
        for svc in root.iter("service"):
            name = svc.get("name")
            if name:
                found[name] = f.name
    return found, [f.name for f in files]


def collect_rest_resources(rest_xml: Path):
    """返回 [(resource_path, http_method, service_name)] 与 /live 路径集合。"""
    root = parse_xml(rest_xml)
    refs = []
    live_paths = set()
    for res in root.iter("resource"):
        path = res.get("path", "")
        if path.startswith("/live"):
            live_paths.add(path)
        # 兼容两种 REST 描述形态：
        #   OFBiz 原生 <operation verb="get"><service .../></operation>
        #   部分插件使用 <method type="get"><service .../></method>
        for op_el in res:
            local = op_el.tag.lower().split("}")[-1]
            if local not in ("operation", "method"):
                continue
            verb = (op_el.get("verb") or op_el.get("type") or "").upper()
            for svc in op_el.iter("service"):
                name = svc.get("name")
                if name:
                    refs.append((path, verb, name))
    return refs, live_paths


def collect_groovy_methods(groovy_dir: Path):
    found = {}
    for f in sorted(groovy_dir.rglob("*.groovy")):
        text = f.read_text(encoding="utf-8", errors="replace")
        for m in re.finditer(r"Map\s+([A-Za-z_]\w*)\s*\(", text):
            found.setdefault(m.group(1), str(f.relative_to(groovy_dir)))
        # 兼容 def/void 声明风格
        for m in re.finditer(r"(?:def|void|Object)\s+([A-Za-z_]\w*)\s*\(", text):
            found.setdefault(m.group(1), str(f.relative_to(groovy_dir)))
    return found


def collect_groovy_error_codes(groovy_dir: Path):
    """返回 [(file, line, http, code, message_head)]。"""
    hits = []
    pat = re.compile(r"fail\(\s*(\d{3})\s*,\s*(\d+)\s*,")
    for f in sorted(groovy_dir.rglob("*.groovy")):
        for lineno, line in enumerate(f.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            m = pat.search(line)
            if m:
                hits.append((str(f.name), lineno, int(m.group(1)), int(m.group(2)), line.strip()[:160]))
    return hits


def _split_md_row(line: str):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _iter_named_code_tables(error_md: Path):
    """只遍历表头为 | HTTP | code | ... 的 Markdown 数据表。

    错误码文档还包含旧码映射表（旧临时码/新注册码）和传输层表（HTTP/场景/...），
    不能按“任意表格第二列”提取注册码，避免把其他码域误当成业务注册码。
    """
    lines = error_md.read_text(encoding="utf-8", errors="replace").splitlines()
    separator_pat = re.compile(r"^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$")
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.strip().startswith("|") and i + 1 < len(lines) and separator_pat.match(lines[i + 1]):
            header = _split_md_row(line)
            j = i + 2
            if len(header) >= 2 and header[0] == "HTTP" and header[1] == "code":
                rows = []
                while j < len(lines) and lines[j].strip().startswith("|"):
                    rows.append(_split_md_row(lines[j]))
                    j += 1
                yield header, rows
                i = j
                continue
        i += 1


def collect_registered_codes(error_md: Path):
    """从表头为 | HTTP | code | 的注册表提取整数 code（含成功码 0）。"""
    codes = set()
    for _header, rows in _iter_named_code_tables(error_md):
        for cells in rows:
            if len(cells) < 2:
                continue
            m = re.fullmatch(r"`?(\d{1,5})`?", cells[1])
            if m:
                codes.add(int(m.group(1)))
    return codes


def collect_registered_string_codes(error_md: Path):
    """从同一注册表提取字符串错误码（如 LIVE_CART_ID_REQUIRED）。"""
    codes = set()
    for _header, rows in _iter_named_code_tables(error_md):
        for cells in rows:
            if len(cells) < 2:
                continue
            m = re.fullmatch(r"`?([A-Z][A-Z0-9_]{2,})`?", cells[1])
            if m:
                codes.add(m.group(1))
    return codes


def _resolve_http_status(lines, zero_based_index, status_pat, dynamic_status_pat):
    """把 code 行关联到同一响应中的 HTTP 状态。

    返回 (http_status, source)：
      same_line       —— status(400).json({ code }) 在同一物理行
      preceding_line  —— res.status(400).json({ 与 code 分行书写，向上最多回看 8 行
      dynamic         —— res.status(variable)，静态无法确定状态码
      unresolved      —— 未找到可关联状态；调用方必须计入 skipped，不得静默跳过
    """
    line = lines[zero_based_index]
    m = status_pat.search(line)
    if m:
        return int(m.group(1)), "same_line"
    if dynamic_status_pat.search(line):
        return None, "dynamic"
    for j in range(zero_based_index - 1, max(-1, zero_based_index - 9), -1):
        previous = lines[j]
        m = status_pat.search(previous)
        if m:
            return int(m.group(1)), "preceding_line"
        if dynamic_status_pat.search(previous):
            return None, "dynamic"
    return None, "unresolved"


def collect_medusa_api_codes(api_dir: Path):
    """扫描 Medusa API 路由中的数字/字符串错误码。

    numeric 元组：(file, line, code, http_status, http_source)。
    strings 元组：(file, line, code, http_status)。
    """
    numeric, strings = [], []
    num_pat = re.compile(r"code\s*:\s*(\d{1,5})")
    str_pat = re.compile(r"code\s*:\s*[\"']([A-Z][A-Z0-9_]{2,})[\"']")
    status_pat = re.compile(r"\.status\(\s*(\d{3})\s*\)")
    dynamic_status_pat = re.compile(r"\.status\(\s*[A-Za-z_$][\w$]*\s*\)")
    for f in sorted(api_dir.rglob("*.ts")):
        lines = f.read_text(encoding="utf-8", errors="replace").splitlines()
        rel = str(f.relative_to(api_dir))
        for lineno, line in enumerate(lines, 1):
            http, http_source = _resolve_http_status(lines, lineno - 1, status_pat, dynamic_status_pat)
            for m in num_pat.finditer(line):
                numeric.append((rel, lineno, int(m.group(1)), http, http_source))
            for m in str_pat.finditer(line):
                strings.append((rel, lineno, m.group(1), http))
    return numeric, strings


def collect_openapi_operation_ids(openapi_yaml: Path):
    text = openapi_yaml.read_text(encoding="utf-8")
    return set(re.findall(r"operationId:\s*([A-Za-z_]\w*)", text))


def collect_openapi_error_code_refs(openapi_files):
    refs = []
    pat = re.compile(r"(?<![\d.])([45]\d{4})(?![\d])")
    for f in openapi_files:
        for m in pat.finditer(f.read_text(encoding="utf-8")):
            refs.append((f.name, int(m.group(1))))
    return refs


def collect_openapi_live(openapi_yaml: Path):
    """正则提取 operationId 与 /carpai/live 路径（避免依赖 PyYAML）。"""
    text = openapi_yaml.read_text(encoding="utf-8")
    op_ids = set(re.findall(r"operationId:\s*([A-Za-z_]\w*)", text))
    paths = set(re.findall(r"^\s{2}(/carpai/live/\S+?):\s*$", text, re.M))
    normalized = {p[len("/carpai"):] if p.startswith("/carpai") else p for p in paths}
    return op_ids, normalized


def main():
    ap = argparse.ArgumentParser(description="OFBiz 服务切片一致性校验")
    # scripts -> <skill-dir> -> skills -> .trae -> <workspace-root>
    default_root = Path(__file__).resolve().parents[4]
    ap.add_argument("--root", default=str(default_root), help="SOFBiz 工作区根目录")
    ap.add_argument("--json", action="store_true", help="输出 JSON 报告")
    args = ap.parse_args()

    root = Path(args.root).resolve()
    bridge = root / "plugins" / "carpai-erp-bridge"
    rest_xml = bridge / "api" / "carpai.rest.xml"
    svc_dir = bridge / "servicedef"
    groovy_dir = bridge / "src" / "main" / "groovy"
    openapi_yaml = root / "contracts" / "openapi" / "live-commerce.yaml"
    sof_openapi_yaml = root / "contracts" / "openapi" / "sof-erp-commerce.yaml"
    medusa_api_dir = root / "medusa" / "apps" / "backend" / "src" / "api"
    error_md = root / "contracts" / "errors" / "error-codes.md"

    report = {"root": str(root), "checks": {}, "problems": []}

    required = [rest_xml, svc_dir, groovy_dir, openapi_yaml, sof_openapi_yaml, medusa_api_dir, error_md]
    missing = [str(p) for p in required if not p.exists()]
    if missing:
        message = "缺少必要路径；可用 --root 指定正确的工作区根。"
        if args.json:
            report.update({"ok": False, "fatal": "missing required paths", "missing_paths": missing})
            print(json.dumps(report, ensure_ascii=False, indent=2))
        else:
            print("[FATAL] 缺少必要路径:", file=sys.stderr)
            for p in missing:
                print("  -", p, file=sys.stderr)
            print(message, file=sys.stderr)
        sys.exit(2)

    # 1) servicedef
    svc_names, svc_files = collect_servicedef_services(svc_dir)
    report["checks"]["servicedef"] = {"count": len(svc_names), "files": svc_files}

    # 2) REST refs
    rest_refs, live_paths = collect_rest_resources(rest_xml)
    rest_service_names = {name for _, _, name in rest_refs}
    report["checks"]["rest"] = {"service_refs": len(rest_refs), "unique_services": len(rest_service_names),
                                "live_paths": sorted(live_paths)}

    # 3) Groovy methods
    groovy_methods = collect_groovy_methods(groovy_dir)
    report["checks"]["groovy"] = {"methods": len(groovy_methods)}

    # 4) OpenAPI
    op_ids, openapi_live_paths = collect_openapi_live(openapi_yaml)
    live_rest_services = {name for path, _, name in rest_refs if path.startswith("/live")}
    report["checks"]["openapi_live"] = {"operation_ids": len(op_ids & live_rest_services),
                                        "paths": len(openapi_live_paths)}

    # 5) error registry + codes
    registered = collect_registered_codes(error_md)
    registered_strings = collect_registered_string_codes(error_md)
    code_hits = collect_groovy_error_codes(groovy_dir)
    report["checks"]["error_codes"] = {"registered": sorted(registered),
                                       "registered_strings": sorted(registered_strings),
                                       "groovy_fail_sites": len(code_hits)}

    # 6) Medusa API 路由错误码
    medusa_numeric, medusa_strings = collect_medusa_api_codes(medusa_api_dir)
    medusa_http_unverified = [
        {"file": file, "line": line, "code": code, "reason": source}
        for file, line, code, http, source in medusa_numeric
        if code != 0 and http is None
    ]
    report["checks"]["medusa_codes"] = {
        "numeric_sites": len(medusa_numeric),
        "string_sites": len(medusa_strings),
        "http_aligned_sites": sum(1 for item in medusa_numeric if item[3] is not None),
        "http_alignment_unverified": medusa_http_unverified,
    }

    # 7) sof-erp-commerce OpenAPI 核心 operation 与两份 OpenAPI 的码引用
    sof_op_ids = collect_openapi_operation_ids(sof_openapi_yaml)
    required_sof_ops = {"getErpProduct", "getErpInventory", "getErpPrice", "createErpOrder", "onErpOrderStatusChanged"}
    openapi_code_refs = collect_openapi_error_code_refs([openapi_yaml, sof_openapi_yaml])
    report["checks"]["sof_openapi"] = {"operation_ids": len(sof_op_ids),
                                       "error_code_refs": len(openapi_code_refs)}

    problems = report["problems"]

    # ── 断言 A：REST -> servicedef ──
    missing_svc = sorted(rest_service_names - set(svc_names))
    if missing_svc:
        problems.append({"check": "rest->servicedef", "missing": missing_svc,
                         "hint": "carpai.rest.xml 引用了未在 servicedef/*.xml 定义的 service"})

    # ── 断言 B：REST -> Groovy ──
    missing_groovy = sorted(rest_service_names - set(groovy_methods))
    if missing_groovy:
        problems.append({"check": "rest->groovy", "missing": missing_groovy,
                         "hint": "REST 引用的 service 在 Groovy 目录中找不到同名 Map 方法"})

    # ── 断言 C：/live REST <-> OpenAPI operationId（均为 carpaiLive* 命名空间）──
    live_op_ids = {x for x in op_ids if x.startswith("carpaiLive")}
    missing_op = sorted(live_rest_services - live_op_ids)
    if missing_op:
        problems.append({"check": "live-rest->openapi-operationId", "missing": missing_op,
                         "hint": "直播 REST 服务未写入 live-commerce.yaml 的 operationId"})
    extra_op = sorted(live_op_ids - live_rest_services)
    if extra_op:
        problems.append({"check": "openapi->live-rest", "missing": extra_op,
                         "hint": "live-commerce.yaml 声明了 carpaiLive operationId 但 REST 未引用"})

    # ── 断言 D：路径模板一致 ──
    missing_paths = sorted(live_paths - openapi_live_paths)
    extra_paths = sorted(openapi_live_paths - live_paths)
    if missing_paths:
        problems.append({"check": "live-path->openapi", "missing": missing_paths,
                         "hint": "REST /live 资源路径未进入 OpenAPI（OpenAPI 中以 /carpai/live 书写）"})
    if extra_paths:
        problems.append({"check": "openapi->live-path", "missing": extra_paths,
                         "hint": "OpenAPI /carpai/live 路径在 carpai.rest.xml 中不存在"})

    # ── 断言 E：错误码注册 + 编码规则 ──
    bad_registry, bad_rule = [], []
    for file, line, http, code, snippet in code_hits:
        if code != 0 and code not in registered:
            bad_registry.append({"file": file, "line": line, "http": http, "code": code, "snippet": snippet})
        if code != 0:
            if code // 100 != http or not (1 <= code % 100 <= 99):
                bad_rule.append({"file": file, "line": line, "http": http, "code": code,
                                 "hint": "业务码必须等于 HTTP*100 + 序号(1..99)"})
    if bad_registry:
        problems.append({"check": "error-code-registered", "sites": bad_registry,
                         "hint": "Groovy 使用了未在 contracts/errors/error-codes.md 登记的 code"})
    if bad_rule:
        problems.append({"check": "error-code-rule", "sites": bad_rule})

    # ── 断言 F：Medusa API 数字码已登记 + 编码规则 ──
    medusa_bad_registry, medusa_bad_rule = [], []
    for file, line, code, http, http_source in medusa_numeric:
        if code != 0 and code not in registered:
            medusa_bad_registry.append({"file": file, "line": line, "code": code})
        if code != 0 and (not (400 <= code // 100 <= 599) or not (1 <= code % 100 <= 99)):
            medusa_bad_rule.append({"file": file, "line": line, "code": code,
                                    "hint": "业务码必须等于 HTTP*100 + 序号(1..99)"})
        if code != 0 and http is not None and code // 100 != http:
            medusa_bad_rule.append({"file": file, "line": line, "code": code, "http": http,
                                    "http_source": http_source,
                                    "hint": "code 前三位必须与 res.status(http) 一致（支持同行或向上 8 行内关联）"})
    if medusa_bad_registry:
        problems.append({"check": "medusa-error-code-registered", "sites": medusa_bad_registry,
                         "hint": "Medusa API 路由使用了未在 contracts/errors/error-codes.md 登记的数字码"})
    if medusa_bad_rule:
        problems.append({"check": "medusa-error-code-rule", "sites": medusa_bad_rule})

    # ── 断言 G：Medusa 字符串错误码已登记（§2.2 字符串码域）──
    medusa_bad_strings = []
    for file, line, code, http in medusa_strings:
        if code not in registered_strings:
            medusa_bad_strings.append({"file": file, "line": line, "code": code})
    if medusa_bad_strings:
        problems.append({"check": "medusa-string-code-registered", "sites": medusa_bad_strings,
                         "hint": "Medusa 路由使用了未在 error-codes.md §2.2 登记的字符串错误码"})

    # ── 断言 H：sof-erp-commerce.yaml 核心 operationId 齐备 ──
    missing_sof_ops = sorted(required_sof_ops - sof_op_ids)
    if missing_sof_ops:
        problems.append({"check": "sof-openapi-required-ops", "missing": missing_sof_ops,
                         "hint": "sof-erp-commerce.yaml 缺少 ERP 契约核心 operationId"})

    # ── 断言 I：两份 OpenAPI 引用的错误码均已登记 ──
    openapi_unknown_codes = [{"file": f, "code": c} for f, c in openapi_code_refs if c not in registered]
    if openapi_unknown_codes:
        problems.append({"check": "openapi-error-code-registered", "sites": openapi_unknown_codes,
                         "hint": "OpenAPI 文档引用了未在 error-codes.md 登记的错误码"})

    report["ok"] = not problems

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
        sys.exit(1 if problems else 0)

    if problems:
        print("CONSISTENCY FAIL")
        for p in problems:
            print(f"  [FAIL] {p['check']}: {p.get('missing') or p.get('sites')}")
            if p.get("hint"):
                print(f"         hint: {p['hint']}")
        sys.exit(1)

    print("CONSISTENCY OK")
    print(f"  servicedef services : {len(svc_names)} ({', '.join(svc_files)})")
    print(f"  REST refs           : {len(rest_refs)} / unique {len(rest_service_names)}")
    print(f"  Groovy methods      : {len(groovy_methods)}")
    print(f"  live OpenAPI ops    : {len(live_rest_services & op_ids)} / paths {len(openapi_live_paths)}")
    print(f"  error codes         : {len(code_hits)} fail() sites, {len(registered)} numeric codes + {len(registered_strings)} string codes")
    print(f"  Medusa API codes    : {len(medusa_numeric)} numeric sites, {len(medusa_strings)} string sites, "
          f"{len(medusa_http_unverified)} HTTP alignment unresolved/dynamic")
    print(f"  sof-erp OpenAPI ops : {len(sof_op_ids)}, OpenAPI code refs {len(openapi_code_refs)}")
    print("  所有 REST 引用均有 servicedef + Groovy 实现；直播契约/路径一一对应；两侧错误码与 OpenAPI 引用全部合规登记。")


if __name__ == "__main__":
    try:
        main()
    except ContractCheckFatalError as exc:
        if "--json" in sys.argv:
            print(json.dumps({"ok": False, "fatal": str(exc), "problems": []}, ensure_ascii=False, indent=2))
        else:
            print(f"[FATAL] {exc}", file=sys.stderr)
        sys.exit(2)
    except (OSError, UnicodeError) as exc:
        message = f"文件读取/IO 失败: {exc}"
        if "--json" in sys.argv:
            print(json.dumps({"ok": False, "fatal": message, "problems": []}, ensure_ascii=False, indent=2))
        else:
            print(f"[FATAL] {message}", file=sys.stderr)
        sys.exit(2)
