# -*- coding: utf-8 -*-
"""
从 corpus/carton-corpus.tsv + results/tts-results.csv + results/tts-summary.json
生成自包含试听页 web/player.html（数据内嵌，file:// 双击也能播放相对路径 WAV）。
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent

rows = []
with (ROOT / "corpus" / "carton-corpus.tsv").open(encoding="utf-8") as f:
    for line in f:
        line = line.rstrip("\n")
        if not line.strip():
            continue
        idx, text = line.split("\t", 1)
        rows.append({"id": idx.strip(), "text": text.strip()})

metrics = {}
csv_path = ROOT / "results" / "tts-results.csv"
if csv_path.exists():
    with csv_path.open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            metrics[r["id"]] = r

summary = {}
summary_path = ROOT / "results" / "tts-summary.json"
if summary_path.exists():
    summary = json.loads(summary_path.read_text(encoding="utf-8"))

cards = []
for row in rows:
    m = metrics.get(row["id"], {})
    audio = f"../samples/piper/{row['id']}.wav"
    meta = []
    if m.get("audio_sec"):
        meta.append(f"音频 {m['audio_sec']}s")
    if m.get("synth_ms"):
        meta.append(f"合成 {float(m['synth_ms']):.0f}ms")
    if m.get("rtf"):
        meta.append(f"RTF {m['rtf']}")
    meta_html = " · ".join(meta)
    cards.append(f"""
    <figure class="card">
      <figcaption><span class="cid">{row['id']}</span><span class="ctext">{row['text']}</span></figcaption>
      <audio controls preload="none" src="{audio}"></audio>
      <p class="meta">{meta_html}</p>
    </figure>""")

sapi = ROOT / "samples" / "sapi" / "sapi-huihui-demo.wav"
sapi_block = ""
if sapi.exists():
    sapi_block = """
  <section class="block">
    <h2>兜底对照：Windows SAPI Huihui（系统自带，非开源）</h2>
    <figure class="card">
      <figcaption><span class="cid">SAPI</span><span class="ctext">欢迎来到 CarpAI 工业品直播厅。CTN-001 对口瓦楞纸箱，直播间单价 2.35 元一个；现在可领券码 LIVE9001，满 5000 元减 200 元。</span></figcaption>
      <audio controls preload="none" src="../samples/sapi/sapi-huihui-demo.wav"></audio>
      <p class="meta">Microsoft Huihui Desktop · zh-CN · 零下载系统语音，仅作离线兜底对照</p>
    </figure>
  </section>"""

met = summary.get("metrics", {})
eng = summary.get("engine", {})
summary_items = "".join(
    f"<li><b>{k}</b>: {v}</li>" for k, v in met.items()
)

html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>SOFBiz 直播 TTS 本地开源 PoC · Piper zh_CN-huayan-medium</title>
<style>
  :root {{ color-scheme: dark; }}
  * {{ box-sizing: border-box; }}
  body {{ margin:0; font-family: "Microsoft YaHei", system-ui, sans-serif; background:#0f1218; color:#e8ebf0; line-height:1.7; }}
  header {{ padding:28px 24px 18px; background:linear-gradient(135deg,#172033,#10131b); border-bottom:1px solid #232a38; }}
  h1 {{ margin:0 0 6px; font-size:20px; }}
  .sub {{ color:#9aa6b8; font-size:13px; }}
  main {{ max-width:920px; margin:0 auto; padding:20px 16px 60px; }}
  .block h2 {{ font-size:15px; color:#8ab4ff; margin:26px 0 12px; }}
  .stats {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:8px 18px; background:#151a24; border:1px solid #232a38; padding:14px 18px; border-radius:10px; font-size:13px; }}
  .stats ul {{ margin:0; padding-left:18px; }}
  .card {{ background:#151a24; border:1px solid #232a38; border-radius:10px; padding:12px 16px; margin:10px 0; }}
  figcaption {{ display:flex; gap:10px; align-items:baseline; font-size:14px; margin-bottom:8px; }}
  .cid {{ flex:0 0 auto; font-weight:700; color:#f0b45a; font-variant-numeric:tabular-nums; }}
  .ctext {{ color:#d7ddea; }}
  audio {{ width:100%; height:38px; }}
  .meta {{ margin:6px 0 0; font-size:11px; color:#7e8a9c; }}
  footer {{ color:#697589; font-size:12px; text-align:center; padding:20px; }}
  .note {{ background:#1d1a12; border:1px solid #3d3320; color:#d8c79a; border-radius:10px; padding:10px 16px; font-size:12.5px; margin:16px 0; }}
</style>
</head>
<body>
<header>
  <h1>SOFBiz 直播第二形态 · 本地 TTS PoC 试听页</h1>
  <div class="sub">引擎 {eng.get('name','piper-tts')} {eng.get('version','')} · 模型 {eng.get('model','zh_CN-huayan-medium.onnx')}（{round(eng.get('model_size_bytes',0)/1048576,1)} MB）· onnxruntime {eng.get('onnxruntime','')} · 生成时间 {summary.get('generated_at','')}</div>
</header>
<main>
  <div class="note">本页为离线 PoC 产物：20 条工业品直播语料全部由本机 CPU 合成，未调用任何云 API。当前 Piper 离线接口按整句产出音频块，first_chunk 指标近似整句合成延迟；生产链路的"首音延迟"需在服务层分句/流式化后另行测量。CER 与 MOS 主观评测见 README「限制与下一步」。</div>
  <section class="block">
    <h2>基准汇总（预热后，本机 CPU）</h2>
    <div class="stats"><ul>{summary_items}</ul></div>
  </section>
  <section class="block">
    <h2>Piper 中文语料样本（{len(cards)} 条）</h2>
    {''.join(cards)}
  </section>
  {sapi_block}
</main>
<footer>SOFBiz Live Commerce · T25 TR-25.3 本地开源 TTS PoC · 2026-12-25</footer>
</body>
</html>
"""

out = ROOT / "web" / "player.html"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(html, encoding="utf-8")
print(f"[OK] player -> {out} ({len(cards)} cards)")
