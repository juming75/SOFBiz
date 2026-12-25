# -*- coding: utf-8 -*-
"""
TTS PoC 识别正确率（CER）评测 —— 选型报告第 11 章 TR-25.3 配套。

方法：
  1. 用 faster-whisper（默认 small / CPU int8）把 samples/piper/*.wav 回识别为文本；
  2. 与 corpus/carton-corpus.tsv 原文做归一化：
     NFKC 全角→半角、英文小写、去标点空白、中文数字读法→阿拉伯数字
     （二点三五→2.35、五千→5000、五十八→58、一千→1000）；
  3. 计算编辑距离 CER = Levenshtein(ref, hyp) / len(ref)；
  4. 统计直播关键锚点（型号/价格/券码/数字）在回识别文本中的召回；
  5. 写 results/cer-results.csv 与 results/cer-report.json。

注意：
  - CER ≤ 3% 是报告里的产品门槛；本脚本给出可复现的工程基线，small 模型本身有识别误差，
    报告中需区分「TTS 读错」与「ASR 听错」，必要时换 medium 模型或人工听辨复核。
  - 首次运行会从 HuggingFace 下载模型（small 约 460MB）；国内默认走 HF_ENDPOINT=https://hf-mirror.com。

用法：
  python eval_cer.py
  python eval_cer.py --model medium
  python eval_cer.py --limit 3        # 冒烟
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import unicodedata
from pathlib import Path

# 国内优先使用镜像（若用户已显式设置则不覆盖）
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

ROOT = Path(__file__).resolve().parent

CN_DIGIT = {"零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
            "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
NUM_RUN_RE = re.compile(r"[零〇一二两三四五六七八九十百千万亿点]+")
HAS_DIGIT_RE = re.compile(r"[零〇一二两三四五六七八九]")


def cn_int_to_arabic(s: str) -> int:
    total = 0
    section = 0
    num = 0
    for ch in s:
        if ch in CN_DIGIT:
            num = CN_DIGIT[ch]
        elif ch == "十":
            section += (num if num else 1) * 10
            num = 0
        elif ch == "百":
            section += num * 100
            num = 0
        elif ch == "千":
            section += num * 1000
            num = 0
        elif ch == "万":
            section += num
            total += section * 10000
            section = 0
            num = 0
        elif ch == "亿":
            section += num
            total += section * 100000000
            section = 0
            num = 0
    return total + section + num


def convert_num_run(run: str) -> str:
    if "点" in run:
        int_part, dec_part = run.split("点", 1)
        integer = cn_int_to_arabic(int_part) if int_part else 0
        decimals = "".join(str(CN_DIGIT[ch]) for ch in dec_part if ch in CN_DIGIT)
        return f"{integer}.{decimals}" if decimals else str(integer)
    return str(cn_int_to_arabic(run))


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).lower()
    # 中文数字读法 → 阿拉伯数字（仅处理含基本数字字的 run，避免误转单字「十」）
    def _repl(m: re.Match) -> str:
        run = m.group(0)
        return convert_num_run(run) if HAS_DIGIT_RE.search(run) else run

    text = NUM_RUN_RE.sub(_repl, text)
    # 只保留中日韩统一表意文字、字母、数字
    return "".join(ch for ch in text if "\u4e00" <= ch <= "\u9fff" or ch.isalnum())


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost))
        prev = cur
    return prev[-1]


def load_corpus(path: Path) -> dict[str, str]:
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        idx, text = line.split("\t", 1)
        out[idx.strip()] = text.strip()
    return out


KEY_ANCHORS = ["CTN-001", "STL-001", "CBL-001", "LIVE9001", "2.35", "3.95",
               "58", "1000", "5000", "200", "48"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="small", help="faster-whisper 模型名或本地路径")
    ap.add_argument("--samples", default=str(ROOT / "samples" / "piper"))
    ap.add_argument("--corpus", default=str(ROOT / "corpus" / "carton-corpus.tsv"))
    ap.add_argument("--results-dir", default=str(ROOT / "results"))
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    samples_dir = Path(args.samples).resolve()
    results_dir = Path(args.results_dir).resolve()
    results_dir.mkdir(parents=True, exist_ok=True)
    corpus = load_corpus(Path(args.corpus).resolve())

    wavs = sorted(samples_dir.glob("*.wav"))
    if args.limit:
        wavs = wavs[: args.limit]
    if not wavs:
        print(f"[FATAL] 未找到 WAV：{samples_dir}", file=sys.stderr)
        sys.exit(2)

    from faster_whisper import WhisperModel

    print(f"[INFO] loading ASR model={args.model} (cpu/int8, HF_ENDPOINT={os.environ.get('HF_ENDPOINT')})")
    model = WhisperModel(args.model, device="cpu", compute_type="int8")

    prompt = ("以下是工业品直播带货话术，包含纸箱 CTN-001、钢板 STL-001、电缆 CBL-001、"
              "优惠券 LIVE9001，以及 2.35、3.95、58、1000、5000、200、48 等数字和型号。")

    rows = []
    for wav in wavs:
        idx = wav.stem.split("_")[0]
        ref_raw = corpus.get(idx, "")
        segments, info = model.transcribe(
            str(wav), language="zh", beam_size=5, initial_prompt=prompt, vad_filter=False
        )
        hyp_raw = "".join(seg.text for seg in segments).strip()
        ref = normalize(ref_raw)
        hyp = normalize(hyp_raw)
        dist = levenshtein(ref, hyp)
        cer = round(dist / len(ref), 4) if ref else None
        anchor_hit = {a: (normalize(a) in hyp) for a in KEY_ANCHORS}
        rows.append({
            "id": idx,
            "wav": str(wav.relative_to(ROOT)).replace("\\", "/"),
            "ref_raw": ref_raw,
            "hyp_raw": hyp_raw,
            "ref_norm_len": len(ref),
            "hyp_norm": hyp,
            "edit_distance": dist,
            "cer": cer,
            **{f"anchor_{a.replace('.', '_').replace('-', '_')}": int(v) for a, v in anchor_hit.items()},
        })
        print(f"  {idx} CER={cer:.3f} dist={dist:3d}/{len(ref):3d} | {hyp_raw[:60]}")

    # 默认 piper + small 保持历史文件名；其他样本集/模型在文件名中加后缀，避免互相覆盖
    suffix = ""
    if samples_dir.name != "piper":
        suffix += f"-{samples_dir.name}"
    if args.model != "small":
        suffix += f"-{args.model.replace('/', '_')}"
    csv_path = results_dir / f"cer-results{suffix}.csv"
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    cers = [r["cer"] for r in rows if r["cer"] is not None]
    avg_cer = round(sum(cers) / len(cers), 4)
    anchor_recall = {}
    for a in KEY_ANCHORS:
        key = f"anchor_{a.replace('.', '_').replace('-', '_')}"
        hit = sum(r[key] for r in rows)
        anchor_recall[a] = {"hitFiles": hit, "totalFiles": len(rows),
                            "fileRecall": round(hit / len(rows), 3)}

    report = {
        "generatedAt": __import__("time").strftime("%Y-%m-%d %H:%M:%S"),
        "asr": {"engine": "faster-whisper", "model": args.model, "device": "cpu", "computeType": "int8"},
        "normalization": "NFKC + lower + 去标点空白 + 中文数字读法转阿拉伯数字",
        "fileCount": len(rows),
        "cer": {"mean": avg_cer, "min": min(cers), "max": max(cers),
                "thresholdTarget": 0.03,
                "note": "均值为工程基线；需人工区分 TTS 读错与 ASR 听错，建议 medium 复跑+人工听辨。"},
        "anchorRecall": anchor_recall,
        "csv": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
        "perFile": [{"id": r["id"], "cer": r["cer"], "editDistance": r["edit_distance"],
                     "hypRaw": r["hyp_raw"]} for r in rows],
    }
    report_path = results_dir / f"cer-report{suffix}.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n==== CER summary ====")
    print(f"files={len(rows)} meanCER={avg_cer:.4f} target<=0.03")
    print("anchor recall:", json.dumps({k: v["fileRecall"] for k, v in anchor_recall.items()}, ensure_ascii=False))
    print(f"[OK] {csv_path}")
    print(f"[OK] {report_path}")


if __name__ == "__main__":
    main()
