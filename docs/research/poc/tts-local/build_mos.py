# -*- coding: utf-8 -*-
"""
生成 MOS 盲听/A-B 页面 web/mos-ab.html（纯静态、无外部依赖）。

自动发现 samples/<engine>/NN.wav：
  - piper       -> piper-huayan-medium（20 条语料）
  - sapi        -> sapi-huihui（同语料对照，当前 8 条）
  - cosyvoice   -> cosyvoice2（若已用 bench_cosyvoice.py 合成则自动纳入）
  - xiaoya      -> piper-xiao_ya（若 g2pW 问题解决并合成则自动纳入）

页面能力：
  1) 匿名 clip 绝对评分：自然度 / 数字与术语可懂度 / 整体印象，1-5 分；
  2) 同语料跨引擎 A/B 偏好（X / Y / 均可 / 都差），左右随机；
  3) 自动暂存 localStorage，导出带引擎映射的 JSON 与长表 CSV；
  4) 不内置任何真人分数——MOS 必须由真实评分人完成，禁止伪造。

同时写出空白结果模板 results/mos-scores-template.csv。
"""
from __future__ import annotations

import base64
import csv
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
RESULTS = ROOT / "results"
SEED = 20261225

ENGINE_DIRS = [
    ("piper-huayan-medium", "piper"),
    ("sapi-huihui", "sapi"),
    ("cosyvoice2", "cosyvoice"),
    ("piper-xiao_ya", "xiaoya"),
]


def load_corpus() -> dict[str, str]:
    corpus = {}
    tsv = ROOT / "corpus" / "carton-corpus.tsv"
    for line in tsv.read_text(encoding="utf-8").splitlines():
        if line.strip():
            idx, text = line.split("\t", 1)
            corpus[idx.strip()] = text.strip()
    return corpus


def discover_clips() -> dict[str, list[dict]]:
    """engine -> [{id, src(相对 web/ 的路径)}]"""
    found: dict[str, list[dict]] = {}
    for engine, dirname in ENGINE_DIRS:
        d = ROOT / "samples" / dirname
        if not d.exists():
            continue
        clips = []
        for wav in sorted(d.glob("*.wav")):
            if wav.name.startswith("sapi-"):
                continue
            cid = wav.stem
            if not cid.isdigit():
                continue
            clips.append({"id": cid, "src": f"../samples/{dirname}/{wav.name}"})
        if clips:
            found[engine] = clips
    return found


def build_tasks(corpus: dict[str, str], clips_by_engine: dict[str, list[dict]]):
    rng = random.Random(SEED)

    # ---- 1) 匿名评分 clip：所有引擎的全部片段，统一随机编号 ----
    all_clips = []
    for engine, clips in clips_by_engine.items():
        for c in clips:
            all_clips.append({**c, "engine": engine, "text": corpus.get(c["id"], "")})
    rng.shuffle(all_clips)
    rating_items = []
    for i, clip in enumerate(all_clips, 1):
        code = f"C{i:02d}"
        rating_items.append({
            "code": code,
            "id": clip["id"],
            "engine": clip["engine"],
            "src": clip["src"],
            "text": clip["text"],
        })

    # ---- 2) 同语料跨引擎 A/B：每个 id 的引擎两两配对，顺序与左右随机 ----
    by_id: dict[str, dict[str, dict]] = {}
    for item in rating_items:
        by_id.setdefault(item["id"], {})[item["engine"]] = item

    pair_tasks = []
    pair_no = 0
    for cid in sorted(by_id.keys()):
        engines = sorted(by_id[cid].keys())
        for ai in range(len(engines)):
            for bi in range(ai + 1, len(engines)):
                e1, e2 = engines[ai], engines[bi]
                left, right = (e1, e2) if rng.random() < 0.5 else (e2, e1)
                pair_no += 1
                pair_tasks.append({
                    "pairCode": f"P{pair_no:02d}",
                    "id": cid,
                    "text": corpus.get(cid, ""),
                    "left": {"engine": left, "src": by_id[cid][left]["src"]},
                    "right": {"engine": right, "src": by_id[cid][right]["src"]},
                })
    rng.shuffle(pair_tasks)
    # 重新编号，避免编号本身携带顺序信息
    for i, t in enumerate(pair_tasks, 1):
        t["pairCode"] = f"P{i:02d}"

    # 盲听映射仅在导出结果时由页面解码使用（operator 持有同份 build 产物即可离线解读）
    engine_codes = {e: base64.b64encode(e.encode("utf-8")).decode("ascii") for e in clips_by_engine}
    return rating_items, pair_tasks, engine_codes


HTML_TEMPLATE = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>直播 TTS  MOS 盲听 / A-B 评分</title>
<style>
  :root { color-scheme: light; --accent:#7c3aed; --line:#e5e7eb; --muted:#6b7280; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; background:#f8f7ff; color:#1f2430; }
  header { position:sticky; top:0; z-index:5; background:#fff; border-bottom:1px solid var(--line); padding:14px 22px; display:flex; gap:14px; align-items:center; flex-wrap:wrap; }
  header h1 { font-size:17px; margin:0; }
  header .meta { color:var(--muted); font-size:12px; }
  .progress { flex:1; min-width:180px; height:8px; background:#ede9fe; border-radius:99px; overflow:hidden; }
  .progress > i { display:block; height:100%; width:0; background:var(--accent); transition:width .2s; }
  main { max-width:920px; margin:0 auto; padding:22px 18px 120px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:14px; padding:18px 20px; margin-bottom:16px; }
  .card h2 { font-size:15px; margin:0 0 4px; }
  .sub { color:var(--muted); font-size:12.5px; line-height:1.7; }
  .clip-head { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
  .code { font-weight:700; background:#ede9fe; color:#5b21b6; border-radius:8px; padding:2px 10px; font-size:14px; }
  .cid { color:var(--muted); font-size:12px; }
  .reftext { font-size:13px; background:#faf9ff; border-left:3px solid #c4b5fd; padding:8px 12px; border-radius:0 8px 8px 0; margin:10px 0; line-height:1.7; }
  audio { width:100%; max-width:430px; height:38px; }
  .dims { display:grid; grid-template-columns: repeat(auto-fit,minmax(240px,1fr)); gap:12px; margin-top:12px; }
  .dim { border:1px solid var(--line); border-radius:10px; padding:10px 12px; }
  .dim .label { font-size:13px; font-weight:600; margin-bottom:6px; }
  .stars { display:flex; gap:4px; }
  .stars button { width:34px; height:30px; border:1px solid var(--line); background:#fff; border-radius:8px; cursor:pointer; font-size:13px; color:#9ca3af; }
  .stars button.on { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:700; }
  .ab-grid { display:grid; grid-template-columns:1fr 1fr; gap:14px; margin:12px 0; }
  .ab-cell { border:1px solid var(--line); border-radius:12px; padding:14px; text-align:center; }
  .ab-cell .tag { font-weight:700; font-size:15px; margin-bottom:8px; }
  .prefs { display:flex; gap:8px; flex-wrap:wrap; }
  .prefs button { border:1px solid var(--line); background:#fff; border-radius:99px; padding:7px 16px; cursor:pointer; font-size:13px; }
  .prefs button.on { background:#111827; color:#fff; border-color:#111827; }
  .actions { position:fixed; bottom:0; left:0; right:0; background:#fff; border-top:1px solid var(--line); padding:12px 20px; display:flex; gap:10px; justify-content:center; flex-wrap:wrap; z-index:6; }
  .btn { border:none; border-radius:10px; padding:10px 20px; font-size:14px; cursor:pointer; }
  .btn.primary { background:var(--accent); color:#fff; }
  .btn.ghost { background:#f3f4f6; color:#1f2430; }
  input[type=text] { border:1px solid var(--line); border-radius:10px; padding:9px 12px; font-size:13px; min-width:200px; }
  .done-tip { text-align:center; color:#059669; font-weight:600; display:none; }
  .legend { font-size:12px; color:var(--muted); line-height:1.8; }
  @media (max-width:640px){ .ab-grid{ grid-template-columns:1fr; } }
</style>
</head>
<body>
<header>
  <h1>直播 TTS · MOS 盲听 / A-B 评分</h1>
  <input id="rater" type="text" placeholder="评分人姓名/编号（必填，导出用）" />
  <div class="progress"><i id="bar"></i></div>
  <div class="meta" id="counter"></div>
</header>
<main>
  <div class="card">
    <h2>评分说明</h2>
    <div class="sub">
      ① 请佩戴耳机，逐条播放匿名样本，可反复听；<b>不要根据文本先入为主</b>，数字/型号（如 2.35、LIVE9001、Q235B）以实际朗读为准。<br/>
      ② 三个维度均为 1–5 分：5 优秀 / 4 良好（可接受上线）/ 3 一般（兜底门槛）/ 2 较差 / 1 不可用。<br/>
      ③ A-B 偏好题中 X、Y 为同一文案的不同合成引擎，左右顺序已随机；请按整体听感选择。<br/>
      ④ 页面自动暂存本机浏览器，可随时关闭后继续；完成后点底部「导出评分 JSON / CSV」并发送给项目组汇总（目标 ≥5 名评分人）。
    </div>
  </div>
  <div id="list"></div>
  <p class="done-tip" id="doneTip">全部题目已作答，可导出结果。感谢评分！</p>
</main>
<div class="actions">
  <button class="btn ghost" id="saveBtn">暂存进度</button>
  <button class="btn primary" id="exportJson">导出评分 JSON</button>
  <button class="btn ghost" id="exportCsv">导出长表 CSV</button>
</div>

<script id="mos-data" type="application/json">__DATA__</script>
<script>
"use strict";
const DATA = JSON.parse(document.getElementById("mos-data").textContent);
const STORE_KEY = "sofbiz_tts_mos_v1_" + DATA.buildSeed;
const DIMS = [
  ["naturalness", "自然度（停顿/语调/机器人感）"],
  ["intelligibility", "数字与术语可懂度（价格/库存/券码/型号）"],
  ["overall", "整体印象（是否适合直播间兜底播报）"]
];
let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return { rater: "", ratings: {}, prefs: {} };
}
function saveState() {
  state.rater = document.getElementById("rater").value.trim();
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
  updateProgress();
}
document.getElementById("rater").value = state.rater || "";
document.getElementById("rater").addEventListener("input", saveState);

function answeredCount() {
  let r = 0, p = 0;
  for (const it of DATA.ratingItems) {
    const v = state.ratings[it.code];
    if (v && DIMS.every(([d]) => Number.isInteger(v[d]))) r++;
  }
  for (const t of DATA.pairTasks) {
    if (state.prefs[t.pairCode]) p++;
  }
  return { r, p };
}
function updateProgress() {
  const { r, p } = answeredCount();
  const total = DATA.ratingItems.length + DATA.pairTasks.length;
  const done = r + p;
  document.getElementById("bar").style.width = (100 * done / total) + "%";
  document.getElementById("counter").textContent = done + " / " + total;
  document.getElementById("doneTip").style.display = done === total ? "block" : "none";
}

function el(tag, cls, html) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
}

function renderRatings() {
  const list = document.getElementById("list");
  DATA.ratingItems.forEach((item) => {
    const card = el("section", "card");
    card.appendChild(el("div", "clip-head",
      '<span class="code">' + item.code + '</span><span class="cid">语料 ' + item.id + '</span>'));
    const ref = el("div", "reftext");
    ref.textContent = "参考文案：" + item.text;
    card.appendChild(ref);
    const audio = document.createElement("audio");
    audio.controls = true; audio.preload = "none"; audio.src = item.src;
    card.appendChild(audio);

    const dims = el("div", "dims");
    const cur = state.ratings[item.code] || {};
    DIMS.forEach(([key, label]) => {
      const box = el("div", "dim");
      box.appendChild(el("div", "label", label));
      const stars = el("div", "stars");
      for (let score = 1; score <= 5; score++) {
        const b = el("button", cur[key] === score ? "on" : "", String(score));
        b.setAttribute("aria-label", label + " " + score + " 分");
        b.addEventListener("click", () => {
          state.ratings[item.code] = Object.assign({}, state.ratings[item.code], { [key]: score });
          saveState(); render();
        });
        stars.appendChild(b);
      }
      box.appendChild(stars);
      dims.appendChild(box);
    });
    card.appendChild(dims);
    list.appendChild(card);
  });
}

function renderPairs() {
  const list = document.getElementById("list");
  if (!DATA.pairTasks.length) return;
  list.appendChild(el("h2", "", '<div class="card" style="margin-bottom:16px"><b>A-B 偏好题（同一文案，两个匿名引擎）</b><div class="sub">请分别播放 X / Y 后选择偏好；若两者无明显差异可选「均可」，都无法接受选「都差」。</div></div>'));
  DATA.pairTasks.forEach((t) => {
    const card = el("section", "card");
    card.appendChild(el("div", "clip-head",
      '<span class="code">' + t.pairCode + '</span><span class="cid">语料 ' + t.id + '</span>'));
    const ref = el("div", "reftext");
    ref.textContent = "参考文案：" + t.text;
    card.appendChild(ref);

    const grid = el("div", "ab-grid");
    [["X", t.left], ["Y", t.right]].forEach(([tag, side]) => {
      const cell = el("div", "ab-cell");
      cell.appendChild(el("div", "tag", "样本 " + tag));
      const a = document.createElement("audio");
      a.controls = true; a.preload = "none"; a.src = side.src;
      cell.appendChild(a);
      grid.appendChild(cell);
    });
    card.appendChild(grid);

    const prefRow = el("div", "prefs");
    const cur = state.prefs[t.pairCode];
    [["X", "偏好 X"], ["Y", "偏好 Y"], ["TIE", "均可"], ["BAD", "都差"]].forEach(([val, label]) => {
      const b = el("button", cur === val ? "on" : "", label);
      b.addEventListener("click", () => { state.prefs[t.pairCode] = val; saveState(); render(); });
      prefRow.appendChild(b);
    });
    card.appendChild(prefRow);
    list.appendChild(card);
  });
}

function render() {
  // 简单全量重绘（题目数量 < 60，可接受）；暂停中的 audio 会被重建，仅在点击评分后发生
  const list = document.getElementById("list");
  list.innerHTML = "";
  renderRatings();
  renderPairs();
  updateProgress();
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime || "application/json;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function payload() {
  return {
    schema: "sofbiz-tts-mos/v1",
    buildSeed: DATA.buildSeed,
    exportedAt: new Date().toISOString(),
    rater: state.rater,
    engineKey: DATA.engineKey,
    ratingItems: DATA.ratingItems,
    pairTasks: DATA.pairTasks,
    ratings: state.ratings,
    prefs: state.prefs
  };
}

document.getElementById("saveBtn").addEventListener("click", () => { saveState(); alert("进度已暂存到本浏览器。"); });
document.getElementById("exportJson").addEventListener("click", () => {
  saveState();
  if (!state.rater) { alert("请先在顶部填写评分人姓名/编号。"); return; }
  const stamp = new Date().toISOString().slice(0, 10);
  download("mos-ratings-" + state.rater.replace(/[^\\w\\-一-龥]+/g, "_") + "-" + stamp + ".json",
    JSON.stringify(payload(), null, 2));
});
document.getElementById("exportCsv").addEventListener("click", () => {
  saveState();
  if (!state.rater) { alert("请先在顶部填写评分人姓名/编号。"); return; }
  const rows = [["rater", "exportedAt", "taskType", "itemCode", "corpusId", "engine", "dimension", "scoreOrChoice", "engineX", "engineY"]];
  const p = payload();
  for (const it of DATA.ratingItems) {
    const v = state.ratings[it.code] || {};
    for (const [d] of DIMS) {
      rows.push([state.rater, p.exportedAt, "mos", it.code, it.id, it.engine, d, v[d] ?? "", "", ""]);
    }
  }
  for (const t of DATA.pairTasks) {
    rows.push([state.rater, p.exportedAt, "ab", t.pairCode, t.id, "", "preference", state.prefs[t.pairCode] ?? "",
      t.left.engine, t.right.engine]);
  }
  const csv = "\\ufeff" + rows.map((r) => r.map((x) => '"' + String(x).replace(/"/g, '""') + '"').join(",")).join("\\r\\n");
  download("mos-ratings-long-" + state.rater + ".csv", csv, "text/csv;charset=utf-8");
});

render();
</script>
</body>
</html>
"""


def main():
    corpus = load_corpus()
    clips_by_engine = discover_clips()
    rating_items, pair_tasks, engine_codes = build_tasks(corpus, clips_by_engine)

    data = {
        "buildSeed": SEED,
        "engineKey": engine_codes,
        "ratingItems": rating_items,
        "pairTasks": pair_tasks,
    }
    html = HTML_TEMPLATE.replace("__DATA__", json.dumps(data, ensure_ascii=False))
    WEB.mkdir(exist_ok=True)
    out = WEB / "mos-ab.html"
    out.write_text(html, encoding="utf-8")

    RESULTS.mkdir(exist_ok=True)
    template = RESULTS / "mos-scores-template.csv"
    if not template.exists():
        with template.open("w", encoding="utf-8-sig", newline="") as f:
            csv.writer(f).writerow([
                "rater", "date", "taskType(mos/ab)", "itemCode", "corpusId",
                "engine", "dimension", "scoreOrChoice", "engineX", "engineY", "comment",
            ])

    print(f"[OK] {out.relative_to(ROOT)}")
    print(f"     rating clips: {len(rating_items)}  A/B pairs: {len(pair_tasks)}")
    for engine, clips in clips_by_engine.items():
        print(f"     - {engine}: {len(clips)} clips")
    print("     评分人导出 JSON 后放入 results/mos-ratings/，运行 python aggregate_mos.py 汇总（≥5 人）")


if __name__ == "__main__":
    main()
