# -*- coding: utf-8 -*-
"""
汇总真人 MOS 盲听导出：读取 results/mos-ratings/*.json（build_mos.py 页面导出），
按引擎 × 维度计算均值、评分人数，并统计同语料 A/B 偏好胜率。

门槛（见 README §13）：
  - 开源兜底引擎（piper-huayan-medium）MOS 整体均值 >= 3.5 且有效评分人 >= 5 才算通过；
  - 目标生产音色（cosyvoice2 等）>= 4.0。

输出：
  results/mos-summary.json
  results/mos-summary.csv   （engine, dimension, n, mean, target, pass）

注意：本脚本只汇总真实导出的评分，不会生成或补全任何分数。
"""
from __future__ import annotations

import csv
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RATING_DIR = ROOT / "results" / "mos-ratings"
RESULTS = ROOT / "results"

TARGETS = {
    "piper-huayan-medium": 3.5,   # 开源兜底门槛
    "sapi-huihui": 3.5,
    "cosyvoice2": 4.0,            # 目标生产音色
    "piper-xiao_ya": 3.5,
}
DIMS = ["naturalness", "intelligibility", "overall"]


def main():
    files = sorted(RATING_DIR.glob("*.json")) if RATING_DIR.exists() else []
    if not files:
        print(f"[WARN] 未找到 {RATING_DIR.relative_to(ROOT)}/*.json")
        print("       请先打开 web/mos-ab.html 完成真人评分并导出 JSON 到该目录。")
        return 1

    # engine -> dim -> list[score]
    scores: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    raters_per_engine: dict[str, set[str]] = defaultdict(set)
    # pair: key=(corpusId, engineA, engineB) -> counters
    ab: dict[tuple, dict[str, int]] = defaultdict(lambda: {"X": 0, "Y": 0, "TIE": 0, "BAD": 0, "raters": set()})
    raters = set()

    for fp in files:
        data = json.loads(fp.read_text(encoding="utf-8"))
        rater = (data.get("rater") or fp.stem).strip()
        raters.add(rater)
        engine_of_code = {it["code"]: it["engine"] for it in data.get("ratingItems", [])}
        for code, vals in (data.get("ratings") or {}).items():
            engine = engine_of_code.get(code)
            if not engine:
                continue
            for dim in DIMS:
                v = vals.get(dim)
                if isinstance(v, (int, float)) and 1 <= v <= 5:
                    scores[engine][dim].append(float(v))
                    raters_per_engine[engine].add(rater)
        for t in data.get("pairTasks", []):
            choice = (data.get("prefs") or {}).get(t["pairCode"])
            if not choice:
                continue
            key = (t["id"], t["left"]["engine"], t["right"]["engine"])
            ab[key][choice] = ab[key].get(choice, 0) + 1
            ab[key]["raters"].add(rater)

    summary_rows = []
    summary = {"raterCount": len(raters), "raters": sorted(raters), "engines": {}, "ab": []}
    for engine, dims in sorted(scores.items()):
        target = TARGETS.get(engine, 3.5)
        eng = {"target": target, "raterCount": len(raters_per_engine[engine]), "dimensions": {}}
        for dim in DIMS:
            vals = dims[dim]
            mean = round(sum(vals) / len(vals), 3) if vals else None
            passed = bool(mean is not None and mean >= target and len(raters_per_engine[engine]) >= 5)
            eng["dimensions"][dim] = {"n": len(vals), "mean": mean, "pass": passed}
            summary_rows.append([engine, dim, len(vals), mean if mean is not None else "", target,
                                 "PASS" if passed else ("FAIL" if mean is not None else "NO_DATA")])
        overall = eng["dimensions"]["overall"]["mean"]
        eng["gate"] = {
            "minRaters": 5,
            "pass": bool(overall is not None and overall >= target and eng["raterCount"] >= 5),
            "reason": (
                "PASS" if (overall is not None and overall >= target and eng["raterCount"] >= 5)
                else ("评分人数不足 5" if eng["raterCount"] < 5 else f"overall {overall} < {target}")
            ),
        }
        summary["engines"][engine] = eng

    for (cid, left, right), c in sorted(ab.items()):
        total = c["X"] + c["Y"] + c["TIE"] + c["BAD"]
        # 归一化到 left/right 胜率（X 对应 left，Y 对应 right）
        left_wins = c["X"]
        right_wins = c["Y"]
        summary["ab"].append({
            "corpusId": cid, "left": left, "right": right,
            "leftWins": left_wins, "rightWins": right_wins,
            "ties": c["TIE"], "bothBad": c["BAD"], "votes": total,
            "leftWinRate": round(left_wins / total, 3) if total else None,
            "rightWinRate": round(right_wins / total, 3) if total else None,
            "raterCount": len(c["raters"]),
        })

    RESULTS.mkdir(exist_ok=True)
    (RESULTS / "mos-summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    with (RESULTS / "mos-summary.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["engine", "dimension", "n", "mean", "target", "status"])
        w.writerows(summary_rows)

    print(f"raters={len(raters)} ({', '.join(sorted(raters))})")
    for engine, eng in summary["engines"].items():
        o = eng["dimensions"]["overall"]
        print(f"  {engine:24s} overall={o['mean']} n={o['n']} raters={eng['raterCount']} -> {eng['gate']['reason']}")
    print(f"[OK] {RESULTS / 'mos-summary.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
