# -*- coding: utf-8 -*-
"""
CosyVoice2-0.5B 同语料 A/B benchmark（CPU）。

前置：bash scripts/setup_cosyvoice_cpu.sh
运行：.venv-cv2/Scripts/python.exe bench_cosyvoice.py

产出（与 Piper 样本同编号，便于 eval_cer.py 直接复评）：
  samples/cosyvoice/NN.wav
  results/cosyvoice-results.csv   逐句合成耗时/音频时长/RTF
  results/cosyvoice-summary.json  P50/P95 与 RTF 汇总

音色：使用仓库自带 zero-shot 提示音 asset/zero_shot_prompt.wav + 其参考文本，
不克隆任何真人外部声音；A/B 对比的是引擎可懂度/自然度，不是音色相似度。
"""
from __future__ import annotations

import csv
import json
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CV_ROOT = ROOT / "vendor" / "CosyVoice"
MODEL_DIR = CV_ROOT / "pretrained_models" / "CosyVoice2-0.5B"
PROMPT_WAV = CV_ROOT / "asset" / "zero_shot_prompt.wav"
PROMPT_TEXT = "希望你以后能够做的比我还好呦。"

# 让 `from cosyvoice...` 与 Matcha 的 `matcha` 包可导入
sys.path.insert(0, str(CV_ROOT))
sys.path.insert(0, str(CV_ROOT / "third_party" / "Matcha-TTS"))

import torch  # noqa: E402
import torchaudio  # noqa: E402
from cosyvoice.cli.cosyvoice import AutoModel  # noqa: E402


def percentile(xs, p):
    if not xs:
        return None
    xs = sorted(xs)
    if len(xs) == 1:
        return round(xs[0], 1)
    k = (len(xs) - 1) * p
    lo = int(k)
    hi = min(lo + 1, len(xs) - 1)
    return round(xs[lo] * (1 - (k - lo)) + xs[hi] * (k - lo), 1)


def load_corpus():
    rows = []
    for line in (ROOT / "corpus" / "carton-corpus.tsv").read_text(encoding="utf-8").splitlines():
        if line.strip():
            idx, text = line.split("\t", 1)
            rows.append((idx.strip(), text.strip()))
    return rows


def synth_one(model, text: str, out_wav: Path):
    t0 = time.perf_counter()
    chunks = []
    for out in model.inference_zero_shot(text, PROMPT_TEXT, str(PROMPT_WAV), stream=False):
        chunks.append(out["tts_speech"])
    synth_ms = round((time.perf_counter() - t0) * 1000, 1)
    if not chunks:
        raise RuntimeError("no audio chunk")
    speech = torch.cat(chunks, dim=-1)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    torchaudio.save(str(out_wav), speech, model.sample_rate)
    audio_sec = round(speech.shape[-1] / model.sample_rate, 3)
    return synth_ms, audio_sec


def main():
    if not MODEL_DIR.exists():
        print(f"[FATAL] 模型目录不存在：{MODEL_DIR}\n先运行 bash scripts/setup_cosyvoice_cpu.sh")
        return 2
    if not PROMPT_WAV.exists():
        print(f"[FATAL] 提示音不存在：{PROMPT_WAV}")
        return 2

    print(f"[INFO] torch={torch.__version__} cuda={torch.cuda.is_available()}")
    model = AutoModel(model_dir=str(MODEL_DIR))
    print(f"[INFO] sample_rate={model.sample_rate}")

    out_dir = ROOT / "samples" / "cosyvoice"
    out_dir.mkdir(parents=True, exist_ok=True)

    # warmup（不计入统计）
    warm_wav = out_dir / "_warmup.wav"
    synth_one(model, "预热。", warm_wav)
    warm_wav.unlink(missing_ok=True)

    records = []
    for idx, text in load_corpus():
        out_wav = out_dir / f"{idx}.wav"
        synth_ms, audio_sec = synth_one(model, text, out_wav)
        rtf = round(synth_ms / 1000 / audio_sec, 3) if audio_sec else None
        rec = {"id": idx, "chars": len(text), "synthMs": synth_ms,
               "audioSec": audio_sec, "rtf": rtf, "wav": str(out_wav.relative_to(ROOT)).replace("\\", "/")}
        records.append(rec)
        print(f"  {idx} synth={synth_ms:8.1f}ms audio={audio_sec:6.2f}s RTF={rtf}")

    results_dir = ROOT / "results"
    results_dir.mkdir(exist_ok=True)
    csv_path = results_dir / "cosyvoice-results.csv"
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(records[0].keys()))
        w.writeheader()
        w.writerows(records)

    summary = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "engine": "CosyVoice2-0.5B",
        "device": "cpu" if not torch.cuda.is_available() else "cuda",
        "sampleRate": model.sample_rate,
        "corpusLines": len(records),
        "promptWav": str(PROMPT_WAV.relative_to(ROOT)).replace("\\", "/"),
        "metrics": {
            "synth_p50_ms": percentile([r["synthMs"] for r in records], 0.5),
            "synth_p95_ms": percentile([r["synthMs"] for r in records], 0.95),
            "rtf_p50": round(statistics.median([r["rtf"] for r in records if r["rtf"]]), 3),
            "audio_total_sec": round(sum(r["audioSec"] for r in records), 2),
        },
        "cerNext": "python eval_cer.py --samples samples/cosyvoice --model small",
        "csv": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
    }
    (results_dir / "cosyvoice-summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n==== cosyvoice summary ====")
    print(json.dumps(summary["metrics"], ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
