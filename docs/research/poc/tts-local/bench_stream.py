# -*- coding: utf-8 -*-
"""
流式首音基准（报告第 11 章缺口收口）。

背景：bench_piper.py 的 first_chunk_ms 是「整句 list() 跑完」的口径，
Piper 对中文按句末标点切句，直播话术多为一个长句，首块≈整句耗时，
不能代表生产环境「分句优先合成、首段先播」的端到端首音。

本脚本对同一份语料测量两种口径：
  A. whole_lazy   —— 直接迭代 voice.synthesize(整句)，记录第一个 AudioChunk 到达时间
                     （Piper 内部句级流式；中文长句通常只有 1 块）；
  B. clause_first —— 先用 split_clauses 按中文意群标点切分（保留标点），
                     只对第一个 clause 调 synthesize 并取首个 chunk，
                     模拟生产播放器「第一意群（通常 8–24 字）优先出声」的首音；
                     同时记录第一 clause 的字数/音频时长与整句总合成耗时作对照。

输出：
  results/stream-latency.csv  逐句明细
  results/stream-summary.json P50/P95 对比与门槛判定（首音 P50≤800 / P95≤1500ms）

运行：python bench_stream.py
"""
from __future__ import annotations

import csv
import json
import re
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# 意群切分：在标点之后断句；保留标点在片段末尾，避免韵律断裂
CLAUSE_SPLIT_RE = re.compile(r"(?<=[，、；：,;:])")
# 过长的第一意群（>28 字）再在停顿助词/空格处兜底切（尽量不拆词）
MAX_FIRST_CLAUSE_CHARS = 28


def split_clauses(text: str) -> list[str]:
    text = text.strip()
    if not text:
        return []
    parts = [p.strip() for p in CLAUSE_SPLIT_RE.split(text) if p and p.strip()]
    # 把过短的片段（如开头称呼）合并到后续片段，避免首段 2-3 字
    merged: list[str] = []
    buf = ""
    for p in parts:
        if buf:
            buf = buf + p
        else:
            buf = p
        if len(buf) >= 8 or re.search(r"[。！？!?]$", buf):
            merged.append(buf)
            buf = ""
    if buf:
        if merged and len(merged[-1]) + len(buf) <= MAX_FIRST_CLAUSE_CHARS:
            merged[-1] += buf
        else:
            merged.append(buf)
    # 若第一片段仍超长，按「的/了/在/是/和/与」等虚词后的空格或语义边界二次切（保守：仅按空格/逗号已处理）
    if merged and len(merged[0]) > MAX_FIRST_CLAUSE_CHARS:
        head = merged[0]
        cut = max(head.rfind("，", 0, MAX_FIRST_CLAUSE_CHARS), head.rfind("、", 0, MAX_FIRST_CLAUSE_CHARS),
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


def first_chunk_latency(voice, text: str) -> tuple[float, int, float]:
    """返回 (首块到达ms, 首块采样率, 首块音频时长s)。

    取到首块后必须显式 close() 生成器：Piper 的 synthesize 是惰性生成器，
    中途 break 而不关闭会让剩余推理继续在后台跑，污染后续被测句的耗时
    （2026-12-25 复测时曾因未关闭导致整句/分句首块双双虚高约 2 倍）。
    """
    t0 = time.perf_counter()
    first_ms = None
    sr = 22050
    dur = 0.0
    gen = voice.synthesize(text)
    try:
        for chunk in gen:
            if first_ms is None:
                first_ms = (time.perf_counter() - t0) * 1000
                sr = int(getattr(chunk, "sample_rate", 22050))
                arr = getattr(chunk, "audio_float_array", None)
                if arr is not None:
                    dur = round(len(arr) / sr, 3)
                break
    finally:
        gen.close()
    if first_ms is None:
        raise RuntimeError("no chunk")
    return round(first_ms, 1), sr, dur


def main():
    from piper import PiperVoice

    model = ROOT / "models" / "zh_CN-huayan-medium.onnx"
    voice = PiperVoice.load(str(model))
    # warmup（与常驻服务一致，不计入）
    list(voice.synthesize("预热。"))

    rows = load_corpus()
    records = []
    for idx, text in rows:
        clauses = split_clauses(text)
        first_clause = clauses[0] if clauses else text

        whole_first_ms, whole_sr, whole_chunk_dur = first_chunk_latency(voice, text)
        clause_first_ms, clause_sr, clause_audio_dur = first_chunk_latency(voice, first_clause)

        rec = {
            "id": idx,
            "chars": len(text),
            "clauseCount": len(clauses),
            "firstClause": first_clause,
            "firstClauseChars": len(first_clause),
            "wholeLazyFirstChunkMs": whole_first_ms,
            "wholeFirstChunkAudioSec": whole_chunk_dur,
            "clauseFirstAudioMs": clause_first_ms,
            "clauseFirstAudioSec": clause_audio_dur,
            # 首音相对整句口径的提前量（正值=分句更快）
            "gainMs": round(whole_first_ms - clause_first_ms, 1),
        }
        records.append(rec)
        print(f"  {idx} clauses={len(clauses)} first={len(first_clause):2d}字 "
              f"whole={whole_first_ms:7.1f}ms clause={clause_first_ms:7.1f}ms "
              f"gain={rec['gainMs']:7.1f}ms")

    results_dir = ROOT / "results"
    results_dir.mkdir(exist_ok=True)
    csv_path = results_dir / "stream-latency.csv"
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(records[0].keys()))
        writer.writeheader()
        writer.writerows(records)

    summary = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "model": model.name,
        "corpusLines": len(records),
        "method": {
            "wholeLazyFirstChunkMs": "直接迭代整句 synthesize 生成器的首个 AudioChunk（Piper 句级流式，中文长句≈整块）",
            "clauseFirstAudioMs": "按中文意群标点分句后，仅合成并取第一意群首块，模拟生产分句优先播报的首音",
        },
        "metrics": {
            "whole_first_p50": percentile([r["wholeLazyFirstChunkMs"] for r in records], 0.5),
            "whole_first_p95": percentile([r["wholeLazyFirstChunkMs"] for r in records], 0.95),
            "clause_first_p50": percentile([r["clauseFirstAudioMs"] for r in records], 0.5),
            "clause_first_p95": percentile([r["clauseFirstAudioMs"] for r in records], 0.95),
            "gain_p50_ms": percentile([r["gainMs"] for r in records], 0.5),
            "first_clause_chars_avg": round(sum(r["firstClauseChars"] for r in records) / len(records), 1),
        },
        "threshold": {"first_audio_p50_ms": 800, "first_audio_p95_ms": 1500},
        "csv": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
        "note": "本机 CPU、单路、已 warmup；未含浏览器/网络与音频缓冲。端到端首音还需在 /api/live/tts 链路上用浏览器 Performance/音频 currentTime 埋点复测。",
    }
    (results_dir / "stream-summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("\n==== stream summary ====")
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    print(f"[OK] {csv_path}")


if __name__ == "__main__":
    main()
