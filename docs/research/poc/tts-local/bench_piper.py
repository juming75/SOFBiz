# -*- coding: utf-8 -*-
"""
TTS 本地开源方案 PoC 基准脚本（Piper / zh_CN-huayan-medium）。

做什么：
  1. 加载一次 Piper ONNX 中文模型；
  2. 读取 corpus/carton-corpus.tsv（每行 `编号<TAB>话术`，20 条工业品直播语料）；
  3. 逐句流式合成：记录首个音频块延迟(first_chunk_ms)、整句合成耗时(synth_ms)、
     音频时长(audio_sec)、RTF(synth_sec/audio_sec)，落 16k/16bit 单声道 WAV；
  4. 明细写 results/tts-results.csv，汇总(P50/P95)写 results/tts-summary.json。

只依赖 piper-tts + numpy（pip install piper-tts 已带 onnxruntime）。
用法：
  python bench_piper.py
  python bench_piper.py --model models/zh_CN-huayan-medium.onnx --runs 1
"""
import argparse
import csv
import json
import os
import platform
import sys
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def percentile(sorted_values, p):
    if not sorted_values:
        return None
    if len(sorted_values) == 1:
        return round(sorted_values[0], 2)
    k = (len(sorted_values) - 1) * p
    lo = int(k)
    hi = min(lo + 1, len(sorted_values) - 1)
    frac = k - lo
    return round(sorted_values[lo] * (1 - frac) + sorted_values[hi] * frac, 2)


def load_corpus(path: Path):
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            line = line.rstrip("\n")
            if not line.strip():
                continue
            if "\t" in line:
                idx, text = line.split("\t", 1)
            else:
                idx, text = f"{lineno:02d}", line
            rows.append((idx.strip(), text.strip()))
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(ROOT / "models" / "zh_CN-huayan-medium.onnx"))
    ap.add_argument("--corpus", default=str(ROOT / "corpus" / "carton-corpus.tsv"))
    ap.add_argument("--out-dir", default=str(ROOT / "samples" / "piper"))
    ap.add_argument("--results-dir", default=str(ROOT / "results"))
    ap.add_argument("--runs", type=int, default=1, help="每句重复轮次（默认 1）")
    args = ap.parse_args()

    model_path = Path(args.model)
    if not model_path.exists():
        print(f"[FATAL] model not found: {model_path}", file=sys.stderr)
        sys.exit(2)

    out_dir = Path(args.out_dir)
    results_dir = Path(args.results_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    results_dir.mkdir(parents=True, exist_ok=True)

    import numpy as np
    from piper import PiperVoice

    espeak_data = os.environ.get("PIPER_ESPEAK_DATA") or None
    t_load0 = time.perf_counter()
    try:
        voice = PiperVoice.load(str(model_path), espeak_data_dir=espeak_data) if espeak_data \
            else PiperVoice.load(str(model_path))
    except TypeError:
        # 旧/新版本签名差异兜底
        voice = PiperVoice.load(str(model_path))
    load_ms = round((time.perf_counter() - t_load0) * 1000, 1)

    try:
        import importlib.metadata as md
        piper_ver = md.version("piper-tts")
    except Exception:
        piper_ver = "unknown"
    try:
        import onnxruntime as ort
        ort_ver = ort.__version__
    except Exception:
        ort_ver = "unknown"

    corpus = load_corpus(Path(args.corpus))
    print(f"[INFO] corpus={len(corpus)} lines model={model_path.name} load_ms={load_ms} "
          f"piper={piper_ver} onnxruntime={ort_ver}")

    # 常驻服务形态预热：onnxruntime 首次推理包含图优化/线程池初始化（实测中文 medium
    # 首句约 4.8s），服务启动时应先合成若干短句完成 warmup，不计入基准指标。
    warmup_ms = None
    if corpus:
        t_w0 = time.perf_counter()
        for _ in voice.synthesize("预热。"):
            pass
        warmup_ms = round((time.perf_counter() - t_w0) * 1000, 1)
        print(f"[INFO] warmup done in {warmup_ms} ms (excluded from metrics)")

    csv_path = results_dir / "tts-results.csv"
    fieldnames = [
        "id", "run", "engine", "voice", "chars", "wav_relpath",
        "sample_rate", "channels", "audio_sec", "synth_ms",
        "first_chunk_ms", "rtf", "wav_bytes", "date",
    ]
    records = []
    date_str = time.strftime("%Y-%m-%d %H:%M:%S")

    for run in range(1, args.runs + 1):
        for idx, text in corpus:
            chunks = []
            first_chunk_ms = None
            t0 = time.perf_counter()
            for chunk in voice.synthesize(text):
                if first_chunk_ms is None:
                    first_chunk_ms = round((time.perf_counter() - t0) * 1000, 1)
                chunks.append(chunk)
            synth_ms = round((time.perf_counter() - t0) * 1000, 1)

            if not chunks:
                print(f"[WARN] {idx} no audio chunks", file=sys.stderr)
                continue

            sample_rate = int(getattr(chunks[0], "sample_rate", 22050))
            channels = int(getattr(chunks[0], "sample_channels", 1))
            parts = []
            for c in chunks:
                arr = np.asarray(c.audio_float_array, dtype=np.float32)
                parts.append(arr)
            audio = np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)
            audio_sec = round(len(audio) / float(sample_rate), 3)

            pcm16 = (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2")
            suffix = f"_r{run}" if args.runs > 1 else ""
            wav_name = f"{idx}{suffix}.wav"
            wav_path = out_dir / wav_name
            with wave.open(str(wav_path), "wb") as wf:
                wf.setnchannels(channels)
                wf.setsampwidth(2)
                wf.setframerate(sample_rate)
                wf.writeframes(pcm16.tobytes())

            rtf = round((synth_ms / 1000.0) / audio_sec, 3) if audio_sec > 0 else None
            rec = {
                "id": idx,
                "run": run,
                "engine": "piper-tts",
                "voice": model_path.stem,
                "chars": len(text),
                "wav_relpath": str(wav_path.relative_to(ROOT)).replace("\\", "/"),
                "sample_rate": sample_rate,
                "channels": channels,
                "audio_sec": audio_sec,
                "synth_ms": synth_ms,
                "first_chunk_ms": first_chunk_ms if first_chunk_ms is not None else "",
                "rtf": rtf if rtf is not None else "",
                "wav_bytes": wav_path.stat().st_size,
                "date": date_str,
            }
            records.append(rec)
            print(f"  {idx} chars={len(text):2d} audio={audio_sec:5.2f}s synth={synth_ms:7.1f}ms "
                  f"first={str(first_chunk_ms):>7}ms rtf={rtf}")

    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(records)

    synth_all = sorted(r["synth_ms"] for r in records)
    first_all = sorted(r["first_chunk_ms"] for r in records if isinstance(r["first_chunk_ms"], (int, float)))
    rtf_all = sorted(r["rtf"] for r in records if isinstance(r["rtf"], (int, float)))
    audio_all = [r["audio_sec"] for r in records]
    summary = {
        "generated_at": date_str,
        "machine": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "processor": platform.processor(),
            "cpu_count_logical": os.cpu_count(),
        },
        "engine": {
            "name": "piper-tts",
            "version": piper_ver,
            "onnxruntime": ort_ver,
            "model": model_path.name,
            "model_size_bytes": model_path.stat().st_size,
            "voice_config": model_path.with_suffix(".onnx.json").name,
            "model_load_ms": load_ms,
            "warmup_ms": warmup_ms,
        },
        "corpus": {"file": str(Path(args.corpus).relative_to(ROOT)).replace("\\", "/"), "lines": len(corpus)},
        "runs": args.runs,
        "metrics": {
            "synth_ms_p50": percentile(synth_all, 0.50),
            "synth_ms_p95": percentile(synth_all, 0.95),
            "first_chunk_ms_p50": percentile(first_all, 0.50),
            "first_chunk_ms_p95": percentile(first_all, 0.95),
            "rtf_p50": percentile(rtf_all, 0.50),
            "rtf_p95": percentile(rtf_all, 0.95),
            "audio_sec_total": round(sum(audio_all), 2),
            "audio_sec_avg": round(sum(audio_all) / len(audio_all), 2) if audio_all else None,
            "count": len(records),
        },
        "acceptance_reference": {
            "first_audio_p50_ms_target": 800,
            "first_audio_p95_ms_target": 1500,
            "note": "本 PoC 为本地 CPU 整句离线合成；first_chunk 为流式迭代器首个音频块时间，不等同生产链路首音延迟（含网络/排队）。CER/MOS 需另做听辨与 ASR 评测。",
        },
        "csv": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
    }
    summary_path = results_dir / "tts-summary.json"
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n==== summary ====")
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    print(f"[OK] CSV -> {csv_path}")
    print(f"[OK] summary -> {summary_path}")


if __name__ == "__main__":
    main()
