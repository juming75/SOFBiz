# -*- coding: utf-8 -*-
"""
端到端（HTTP 链路）首音基准 —— 收口 README §12 的「合成侧首块不算端到端」缺口。

口径：
  bench_stream.py 只测 Piper 进程内首块到达时间，不含 HTTP 请求/序列化/传输。
  本脚本对同一 20 条语料，按生产播放器的真实动作发请求：
    1) 取第一意群（与 bench_stream.py / speech-player.ts 同口径 split_clauses）；
    2) HTTP GET <base-url>/?text=<第一意群>&use_cache=false；
    3) 记录 t0 → 收到完整 WAV 的耗时（= 浏览器可开始播放的时刻，不含解码与音频缓冲）。
  同时记录「整句一次性请求」的耗时作对照，以及缓存命中（重播）时的网络往返基线。

用法：
  # 直连 TTS 服务
  python bench_e2e_tts.py --base-url http://127.0.0.1:8132 --label fastapi
  # 经 Next 同源代理（含代理转发开销）
  python bench_e2e_tts.py --base-url http://127.0.0.1:8123/api/live/tts --label next-proxy

产出：
  results/e2e-tts-<label>.csv    逐句明细
  results/e2e-tts-<label>.json   P50/P95 与门槛判定
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
import statistics
import time
import urllib.parse
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# 与 bench_stream.py / speech-player.ts 保持同口径
CLAUSE_SPLIT_RE = re.compile(r"(?<=[，、；：,;:])")
MAX_FIRST_CLAUSE_CHARS = 28


def split_clauses(text: str) -> list[str]:
    text = text.strip()
    if not text:
        return []
    parts = [p.strip() for p in CLAUSE_SPLIT_RE.split(text) if p and p.strip()]
    merged: list[str] = []
    buf = ""
    for p in parts:
        buf = buf + p if buf else p
        if len(buf) >= 8 or re.search(r"[。！？!?]$", buf):
            merged.append(buf)
            buf = ""
    if buf:
        if merged and len(merged[-1]) + len(buf) <= MAX_FIRST_CLAUSE_CHARS:
            merged[-1] += buf
        else:
            merged.append(buf)
    if merged and len(merged[0]) > MAX_FIRST_CLAUSE_CHARS:
        head = merged[0]
        cut = max(head.rfind("，", 0, MAX_FIRST_CLAUSE_CHARS),
                  head.rfind("、", 0, MAX_FIRST_CLAUSE_CHARS),
                  head.rfind("；", 0, MAX_FIRST_CLAUSE_CHARS))
        if cut >= 8:
            merged = [head[: cut + 1].strip(), head[cut + 1:].strip()] + merged[1:]
    return merged


def percentile(values, p):
    vals = sorted(values)
    if not vals:
        return None
    if len(vals) == 1:
        return round(vals[0], 1)
    k = (len(vals) - 1) * p
    lo = int(k)
    hi = min(lo + 1, len(vals) - 1)
    return round(vals[lo] * (1 - (k - lo)) + vals[hi] * (k - lo), 1)


def load_corpus():
    rows = []
    for line in (ROOT / "corpus" / "carton-corpus.tsv").read_text(encoding="utf-8").splitlines():
        if line.strip():
            idx, text = line.split("\t", 1)
            rows.append((idx.strip(), text.strip()))
    return rows


def fetch_wav(base_url: str, text: str, use_cache: bool) -> tuple[float, float, float]:
    """返回 (端到端耗时ms, 首字节耗时ms, 音频时长s)。"""
    query = urllib.parse.urlencode({"text": text, "use_cache": "true" if use_cache else "false"})
    url = f"{base_url}{'&' if '?' in base_url else '?'}{query}"
    req = urllib.request.Request(url, headers={"Accept": "audio/wav"})
    t0 = time.perf_counter()
    first_byte_ms = None
    buf = bytearray()
    with urllib.request.urlopen(req, timeout=60) as res:
        while True:
            chunk = res.read(8192)
            if not chunk:
                break
            if first_byte_ms is None:
                first_byte_ms = round((time.perf_counter() - t0) * 1000, 1)
            buf.extend(chunk)
    total_ms = round((time.perf_counter() - t0) * 1000, 1)
    audio_sec = 0.0
    try:
        with wave.open(io.BytesIO(bytes(buf)), "rb") as wf:
            audio_sec = round(wf.getnframes() / float(wf.getframerate()), 3)
    except Exception:
        audio_sec = 0.0
    return total_ms, (first_byte_ms if first_byte_ms is not None else total_ms), audio_sec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="http://127.0.0.1:8132")
    ap.add_argument("--label", default="fastapi", help="输出文件名后缀，如 fastapi / next-proxy")
    ap.add_argument("--timeout", type=float, default=60.0)
    args = ap.parse_args()
    base_url = args.base_url.rstrip("/")
    if not base_url.endswith("/tts"):
        base_url += "/tts"

    # 健康检查，避免把「服务没起」误算成高延迟
    health_url = base_url.rsplit("/tts", 1)[0] + "/health"
    try:
        with urllib.request.urlopen(health_url, timeout=args.timeout) as res:
            health = json.loads(res.read().decode("utf-8"))
        print(f"[INFO] health={json.dumps(health, ensure_ascii=False)[:200]}")
    except Exception as e:  # 代理端点无 /health 属正常
        print(f"[WARN] 健康检查不可用（可能经代理）：{e}")

    records = []
    for idx, text in load_corpus():
        clauses = split_clauses(text)
        first_clause = clauses[0] if clauses else text

        # 冷路径：首意群（生产播放器第一条请求）
        first_total, first_ttfb, first_audio = fetch_wav(base_url, first_clause, use_cache=False)
        # 对照：整句一次性请求
        whole_total, whole_ttfb, whole_audio = fetch_wav(base_url, text, use_cache=False)
        # 重播基线：首意群先走一次带缓存请求完成写入，再测真正 HIT 的往返
        fetch_wav(base_url, first_clause, use_cache=True)
        hit_total, _, _ = fetch_wav(base_url, first_clause, use_cache=True)

        rec = {
            "id": idx,
            "chars": len(text),
            "clauseCount": len(clauses),
            "firstClauseChars": len(first_clause),
            "firstClauseAudioSec": first_audio,
            "firstClauseE2eMs": first_total,
            "firstClauseTtfbMs": first_ttfb,
            "wholeE2eMs": whole_total,
            "wholeTtfbMs": whole_ttfb,
            "wholeAudioSec": whole_audio,
            "cacheHitE2eMs": hit_total,
            "gainMs": round(whole_total - first_total, 1),
        }
        records.append(rec)
        print(f"  {idx} clause={len(first_clause):2d}字 e2e={first_total:7.1f}ms "
              f"whole={whole_total:7.1f}ms hit={hit_total:6.1f}ms gain={rec['gainMs']:7.1f}ms")

    results_dir = ROOT / "results"
    results_dir.mkdir(exist_ok=True)
    csv_path = results_dir / f"e2e-tts-{args.label}.csv"
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(records[0].keys()))
        writer.writeheader()
        writer.writerows(records)

    firsts = [r["firstClauseE2eMs"] for r in records]
    wholes = [r["wholeE2eMs"] for r in records]
    summary = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "baseUrl": base_url,
        "label": args.label,
        "corpusLines": len(records),
        "method": {
            "firstClauseE2eMs": "GET /tts?text=<第一意群>&use_cache=false 从发出请求到收到完整 WAV 的耗时（浏览器可开始播放时刻）",
            "wholeE2eMs": "同上，但 text=整句，作整句口径对照",
            "cacheHitE2eMs": "首意群 use_cache=true 的往返（模拟重播/预取命中）",
        },
        "metrics": {
            "first_clause_p50_ms": percentile(firsts, 0.5),
            "first_clause_p95_ms": percentile(firsts, 0.95),
            "whole_p50_ms": percentile(wholes, 0.5),
            "whole_p95_ms": percentile(wholes, 0.95),
            "cache_hit_p50_ms": percentile([r["cacheHitE2eMs"] for r in records], 0.5),
            "gain_p50_ms": percentile([r["gainMs"] for r in records], 0.5),
            "first_clause_chars_avg": round(statistics.mean([r["firstClauseChars"] for r in records]), 1),
            "first_clause_audio_avg_sec": round(statistics.mean([r["firstClauseAudioSec"] for r in records]), 2),
        },
        "threshold": {"first_audio_p50_ms": 800, "first_audio_p95_ms": 1500},
        "csv": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
        "note": "含 HTTP/序列化/传输；不含浏览器解码、AudioContext 启动与设备缓冲，故是首音下界、偏乐观但已跨进程。",
    }
    report_path = results_dir / f"e2e-tts-{args.label}.json"
    report_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    m = summary["metrics"]
    ok = (m["first_clause_p50_ms"] or 1e9) <= 800 and (m["first_clause_p95_ms"] or 1e9) <= 1500
    print("\n==== e2e summary ====")
    print(json.dumps(m, ensure_ascii=False, indent=2))
    print(f"gate P50<=800 / P95<=1500 -> {'PASS' if ok else 'FAIL'}")
    print(f"[OK] {csv_path}")
    print(f"[OK] {report_path}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
