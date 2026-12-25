# 本地开源 TTS PoC：Piper 中文（直播第二形态 / T25 TR-25.3）

> 对应选型报告：[../../live-avatar-tts-rtc-selection.md](../../live-avatar-tts-rtc-selection.md) 第 11 章「TTS PoC 计划」。
> 目标：在**本机、离线、零 API 费用**条件下验证开源 TTS 能否支撑直播话术合成，拿到可复现的延迟/RTF 数据与可试听样本。
> 首次产出日期：2026-12-25。

## 1. 结论（TL;DR）

| 项 | 结果 |
|---|---|
| 引擎 | [Piper](https://github.com/rhasspy/piper) `piper-tts==1.9.2`（ONNX Runtime 1.32.0，CPU） |
| 音色 | `zh_CN-huayan-medium`（中文女声，模型 60.3 MB，HF `rhasspy/piper-voices`，可经 hf-mirror 下载） |
| 语料 | 20 条工业品直播话术（纸箱 CTN-001 / 钢板 STL-001 / 电缆 CBL-001 / 券 LIVE9001），共 151.9s 音频 |
| 整句合成延迟（预热后，句均 41 字 / 7.6s 音频） | **P50 494 ms，P95 557 ms** |
| RTF（合成耗时 / 音频时长，越小越快） | **P50/P95 ≈ 0.07**，即 CPU 合成速度约为播放速度的 14 倍 |
| 冷启动 | 模型加载 1.04s；加载后**首次推理约 4.85s**（ONNX 图优化/线程池初始化）；一次 warmup（约 107ms 短句）后进入稳态 |
| 首音门槛（报告：P50 ≤ 800ms / P95 ≤ 1500ms） | 进程内分句首块 P50 135 / P95 200ms（修正后）；**跨进程 + HTTP 端到端 146 / 193ms，达标**（见 §12） |
| 试听 | 打开 [web/player.html](web/player.html)（20 条样本 + SAPI 对照，双击即可）；盲听评分用 [web/mos-ab.html](web/mos-ab.html)（见 §13） |
| CER 评测（2026-12-25 补测） | faster-whisper 回识别：huayan small **0.253** / medium **0.209**；同语料 CosyVoice2 为 **0.083 / 0.050**，可懂度好 3–4 倍但**两者都没跨过 3% 门槛**；SAPI Huihui 对照样本近全对，证明评测链路可信，详见 §9 / §9.5 |
| 流式首音（2026-12-25 新增） | [bench_stream.py](bench_stream.py) 进程内对比整句 vs 意群分句：首音 P50 335→135ms；[bench_e2e_tts.py](bench_e2e_tts.py) 跨进程 HTTP 口径整句 353ms vs 首意群 **146ms**（P95 193ms），缓存命中重播 2.5ms；前端 [speech-player.ts](../../../medusa/apps/storefront/src/lib/live/speech-player.ts) 已改为分句入队 + 子句并行预取，见 §12 |
| MOS 盲听套件（2026-12-25 新增） | [build_mos.py](build_mos.py) 生成匿名随机 A/B 页（**48 个评分片段 + 36 个跨引擎偏好题**，自动纳入 piper 20 / sapi 8 / cosyvoice 20），[aggregate_mos.py](aggregate_mos.py) 汇总 ≥5 名真人评分；**AI 不代打分**，见 §13 |
| CosyVoice2 A/B（2026-12-25 完成实跑） | 同 20 条语料 zero-shot 合成 **P50 63.0s / P95 76.5s，RTF 6.80（CPU 不实时）**；回识别 CER **0.083（small）**，比 huayan 的 0.253 好 3 倍但仍高于 3% 门槛；模型 5.36GB，见 §14 |
| 服务化（2026-12-25 新增） | [service/tts_service.py](service/tts_service.py) FastAPI：启动 warmup + 8 条高频话术预热 + LRU 缓存（实测二次请求 `X-TTS-Cache: HIT`），`GET /health`、`GET/POST /tts`、`GET /voices`，默认 `127.0.0.1:8132`，详见 §10 |
| 前端串联（2026-12-25 新增） | Next 同源代理 `/api/live/tts` + 弹幕「AI 语音」开关/机器人回复自动播报/单条重播 + cue 字幕「听讲解」，浏览器走查 2/2 TTS 请求 200，详见 §11 |
| 兜底链路 | 另产出 Windows SAPI `Microsoft Huihui Desktop` 样本（[samples/sapi/sapi-huihui-demo.wav](samples/sapi/sapi-huihui-demo.wav)），验证零下载内网兜底，但 SAPI **非开源**，不建议作为生产方案 |

**总体判断**：Piper + huayan-medium 在普通开发机 CPU 上延迟与 RTF 余量充足、模型小、可完全离线，适合作为报告所述「一期本地兜底/低成本批量生成回放话术」方案；但同语料回识别 CER 20.9%（medium）远未达 3% 门槛，CosyVoice2 的 5.0% 也不达标，两者都不能直接承载面向客户的实时讲解 —— 实时路径维持报告推荐的云 TTS，本地开源只用于离线预生成（详见 §9.5 / §14）。

## 2. 目录结构

```text
tts-local/
├─ README.md                     # 本文件
├─ bench_piper.py                # 整句基准：加载模型→预热→逐句合成→打点→CSV/JSON
├─ bench_stream.py               # 首音基准（进程内）：整句 lazy 首块 vs 意群分句首块
├─ bench_e2e_tts.py              # 首音基准（跨进程 + HTTP）：请求→首个 WAV 可用
├─ bench_cosyvoice.py            # CosyVoice2 同语料 zero-shot 合成（CPU，独立 .venv-cv2）
├─ eval_cer.py                   # faster-whisper 回识别算 CER + 锚点召回（--samples 切引擎）
├─ build_player.py               # 由语料+结果生成自包含试听页
├─ build_mos.py                  # 生成匿名盲听 A/B 页（48 片段 / 36 对）
├─ aggregate_mos.py              # 汇总真人 MOS 评分并按 3.5 / 4.0 门槛判定
├─ service/tts_service.py        # FastAPI 常驻服务（warmup + 热句预热 + LRU）
├─ corpus/carton-corpus.tsv      # 20 条语料：编号<TAB>话术（数字/型号/单位/券码考点）
├─ models/zh_CN-huayan-medium.*  # 60.3 MB（不入库/按需下载）
├─ results/                      # 各基准与 CER/MOS 的 CSV/JSON 报告
├─ samples/{piper,sapi,cosyvoice}/NN.wav   # 22.05kHz/24kHz WAV 样本
├─ scripts/                      # SAPI 复现、CosyVoice 环境安装脚本
└─ web/{player,mos-ab}.html      # 试听页 / 盲听评分页
```

## 3. 环境（本次实测）

- OS：Windows 11（10.0.26300），Python 3.12.10，CPU Intel x86_64（16 逻辑核），纯 CPU 推理。
- Python 包：`piper-tts==1.9.2`（自动安装 `onnxruntime==1.32.0`、`numpy==2.5.5`）。
- 模型：`zh_CN-huayan-medium`（中文女声，22.05 kHz）。

## 4. 复现步骤

以下命令在 Git Bash + 系统 Python 3.12 下验证通过；工作目录为本目录。

### 4.1 安装 Piper（建议虚拟环境）

```bash
python -m pip install piper-tts==1.9.2
python -m piper --help    # 验证安装（注意：piper 包未来更名为 piper_tts）
```

### 4.2 下载中文模型（HuggingFace 直连受限时用 hf-mirror）

```bash
mkdir -p models
cd models
curl -L -o zh_CN-huayan-medium.onnx \
  "https://hf-mirror.com/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx"
curl -L -o zh_CN-huayan-medium.onnx.json \
  "https://hf-mirror.com/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx.json"
cd ..
```

> 上游原始地址为 `https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/...`。
> 若公司内网完全隔离，可在外网机下载后拷贝整个 `models/` 目录。

### 4.3 运行基准合成

```bash
python bench_piper.py
# 可选：--runs 3 做三轮取分布；--model 指定其他音色
```

脚本会：加载模型（约 1s）→ 用「预热。」完成首次推理 warmup（不计入指标）→ 逐句合成 20 条 WAV 到 `samples/piper/` → 写 `results/tts-results.csv` 与 `results/tts-summary.json`，并在 stdout 打印每句音频时长/合成耗时/RTF。

### 4.4 生成试听页

```bash
python build_player.py
# 直接双击 web/player.html，或：
python -m http.server 8131   # 然后访问 http://localhost:8131/web/player.html
```

### 4.5（可选）Windows SAPI 零下载兜底对照

```bash
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/make_sapi_sample.ps1
```

脚本显式选择 `Microsoft Huihui Desktop (zh-CN)`，输出 `samples/sapi/sapi-huihui-demo.wav`。
注意：Windows PowerShell 5.1 对**无 BOM 的 UTF-8** `.ps1` 会按 GBK 解析导致中文语法错误，仓库中的脚本已保存为 **UTF-8 with BOM**；自行编辑后请保留 BOM。

## 5. 实测结果（2026-12-25，预热后）

| 指标 | P50 | P95 | 备注 |
|---|---:|---:|---|
| 整句合成耗时 synth_ms | 494.2 ms | 556.9 ms | 句均 41 字、音频均长 7.6s |
| 首块时间 first_chunk_ms | 494.2 ms | 556.9 ms | 本版 Piper 首块≈整句返回，见 §7 口径说明 |
| RTF | 0.07 | 0.07 | 远小于 1，单路 CPU 可实时合成并富余大量算力 |

- 20 条语料音频合计 **151.92s**，全部成功，无合成失败；WAV 均为 22050 Hz/16bit/单声道（抽查 `01.wav` 8.45s、372,780 字节，文件头正常）。
- 逐句数据见 [results/tts-results.csv](results/tts-results.csv)，机器/版本信息见 [results/tts-summary.json](results/tts-summary.json)。
- 冷启动观察：未预热时第 1 句合成耗时 **4853ms**（RTF 0.558，仍快于实时但延迟尖峰明显），第 2 句起回落到 400–550ms。**服务化部署必须在启动健康检查前做 warmup**，或在首个直播会话建立时预合成开场话术。
- 听感的主观初判（非正式 MOS）：中文吐字清晰，数字「2.35」「3.95」「58」「5000」「200」与字母型号「CTN-001 / STL-001 / CBL-001 / LIVE9001」可被正确读出；机器感与停顿仍较明显，长句韵律一般，符合 medium 模型预期。

## 6. 对照选型报告第 11 章验收门槛

| 门槛 | 目标 | 本次证据 | 状态 |
|---|---|---|---|
| 首音延迟 | P50 ≤ 800ms，P95 ≤ 1500ms | 分句 + HTTP 端到端 **P50 146 / P95 193ms**（[e2e-tts-fastapi.json](results/e2e-tts-fastapi.json)）；进程内分句首块 135/200ms | **达标**（浏览器音频启动未含，见 §12.4） |
| 识别正确率 CER | ≤ 3%（术语错误 ≤ 5%） | huayan medium **20.9%**；CosyVoice2 medium **5.0%**（[cer-report-cosyvoice-medium.json](results/cer-report-cosyvoice-medium.json)） | **两者均未达标**，本地开源音色不建议直接上生产（见 §9.4 / §9.5） |
| 主观 MOS | ≥ 4.0（开源兜底 ≥ 3.5） | 48 个盲听片段 + 36 组 A/B 已就绪，0 份真人评分 | **open**，需 ≥5 人盲听（§13） |
| 单场 TTS 成本 | ≤ 2 元/场 | 本地推理无调用费用，仅摊薄硬件/电费 | 本地口径 ≈ 0 元；若用云方案按报告第 11 章另计 |
| 可复现 | 脚本+语料+版本+样本留存 | 本目录全量留存，命令可重跑 | 完成 |

## 7. 限制与下一步

1. **首音口径（已收口）**：`PiperVoice.synthesize()` 按句一次性产出 `AudioChunk`，整句口径的 `first_chunk_ms` 等同整句耗时，不代表直播首音。现已完成三层：① 服务/前端按意群分句、第一意群优先请求（§12.3）；② 进程内分句首块基准 [bench_stream.py](bench_stream.py)（P50 135ms）；③ 跨进程 HTTP 端到端 [bench_e2e_tts.py](bench_e2e_tts.py)（P50 146ms）。**残余**：仍缺「浏览器 `AudioContext` 启动 + 设备缓冲」的真机埋点，可在有 Node 的环境跑 `--base-url http://127.0.0.1:8123/api/live/tts --label next-proxy` 并配合 Performance 面板补齐。
2. **CER 自动化（已完成，含跨引擎对照，见 §9 / §9.5）**：[eval_cer.py](eval_cer.py) 用 `faster-whisper`（默认 small，可 `--model medium`）转写样本，归一化（NFKC/去标点/中文数字读法转阿拉伯数字）后按编辑距离算 CER，并统计型号/数字/券码锚点召回；`--samples` 可切换 piper / cosyvoice 等引擎目录，报告按引擎+模型分文件输出。**残余**：CER 只反映可懂度且混入 ASR 误识，仍需人工听辨区分「读错 / 听错」。
3. **MOS 主观评测（工具就绪，待真人）**：`web/mos-ab.html` 已含 48 片段（piper 20 / sapi 8 / cosyvoice2 20）与 36 组同语料 A/B，需 ≥5 名真人打分；**AI 不代打分**，结论保持 open。
4. **CosyVoice2 / 更好的开源中文音色对照（已完成实跑，见 §14）**：CosyVoice2-0.5B 在同语料上 CER 0.050（medium）显著优于 huayan 0.209，但 CPU RTF 6.80、模型 5.36GB，只能离线批量或 GPU 部署。Piper 生态内 `zh_CN-xiao_ya-medium` 未验证，运行时需 `unicode-rbnf` 并从 GitHub 下载 `g2pW` 模型（本机网络未完成）。
5. **服务化（已完成最小版，见 §10）**：[service/tts_service.py](service/tts_service.py) 已提供 FastAPI、启动 warmup、高频话术预热与 LRU 缓存；后续可加按意群分句的流式输出与多音色。
6. **合规**：Piper 模型与声音的商用授权需按上游仓库 LICENSE 与音色来源确认；直播场景必须保留「AI 虚拟主播」显著标识（前端 `AiBadge`、回复后缀与语音开关均已落地），克隆真人声音需取得书面授权。

## 8. 与直播契约/前端的衔接

- 机器人配置实体 `CarpaiLiveRobotConfig.voiceId` 已预留音色字段，演示数据取值 `zh_CN-huayan-medium`，与本 PoC 模型 ID 一致；见 [live-commerce.yaml](../../../contracts/openapi/live-commerce.yaml) 的 `LiveRobotConfig`。
- 前端直播间 `/live/[sessionId]` 已接入语音：弹幕「AI 语音」开关开启后新机器人回复自动朗读，每条 ROBOT 消息有 ▶ 重播按钮，字幕条有「🔈 听讲解」朗读当前 cue；浏览器统一走 Next 同源代理 `/api/live/tts`，再由服务端转发本 FastAPI 服务（见 §11）。

## 9. CER 评测结果（2026-12-25）

### 9.1 方法与复现

```bash
python -m pip install -r requirements-poc.txt   # 注意 av 需钉 13.1.0
python eval_cer.py                              # 默认 faster-whisper small（首次自动下载约 460MB，已走 hf-mirror）
# python eval_cer.py --model medium             # 更高识别精度对照（模型更大）
```

归一化：NFKC 全角→半角、英文小写、去标点空白、中文数字读法转阿拉伯数字（二点三五→2.35、五千→5000、五十八→58）。CER = 编辑距离 / 归一化参考文本长度。

### 9.2 结果

| 指标 | 数值 |
|---|---:|
| 样本数 | 20（全部成功转写） |
| **平均 CER（small）** | **0.253**（区间 0.081–0.529），报告 [results/cer-report.json](results/cer-report.json) |
| **平均 CER（medium 对照）** | **0.209**（区间 0.028–0.471），报告 [results/cer-report-medium.json](results/cer-report-medium.json) |
| 门槛 | ≤ 0.03 |
| 关键锚点召回（文件级，small） | 2.35→0.10、1000→0.15、5000/200/48/3.95/58→0.05；CTN/STL/CBL/LIVE9001 型号串≈0 |
| 关键锚点召回（medium） | 2.35→0.10、1000→0.15，其余数字≈0.05；CTN/STL/LIVE9001 仍为 0（CBL-001 0.05） |

medium 模型 CER 仅从 0.253 降到 0.209，且数字/型号锚点召回没有实质改善，说明 small 的识别误差只占小头，**huayan 音色的可懂度缺陷在更强 ASR 下依然成立**。

典型错误（ASR 原文）：「纸箱」→「只向/纸像」、「库存」→「枯存」、「瓦楞」→「瓦愣」、「优惠券码 LIVE9001」→「圈马泪 9000」、「钢板 Q235B」→「热炸钢板牌号国 235B」。

### 9.3 对照实验（区分 TTS 问题还是 ASR 问题）

用同一个 small 模型转写 Windows SAPI `Microsoft Huihui` 清晰样本，结果近乎全对：

> 欢迎来到 **CarpAI** 工业品直播厅。**CTN-001** 对口瓦楞纸箱，直播间单价 **2.35** 元一个，现在可领券码 **Live 9001**，满 **5000** 元减 **200** 元。本回复由 AI 虚拟主播生成。

说明评测脚本、归一化与 small ASR 对「清晰中文 + 工业品术语」具备识别能力，**25.3% 的主因是 Piper `huayan-medium` 音色本身的发音/韵律可懂度不足**（多音字、字母型号与数字混读、含糊），而非评测链路错误。

### 9.4 结论与建议

- 本地零成本的 huayan-medium **达不到直播口播的 CER 门槛**，只适合非关键的离线旁白/草稿试听，不建议直接承载面向客户的直播讲解。
- 生产路径仍按选型报告：优先云 TTS（火山/阿里，数字与工业品术语合成更稳），开源兜底改用 **CosyVoice2** 或 Piper **xiao_ya/chaowen**（需解决 g2pW 模型分发），并用同一 `eval_cer.py` 与语料做回归，门槛维持 CER≤3%、术语错误≤5%。
- 评测局限：small 模型本身有识别误差；2026-12-25 已补 `medium` 复跑（CER 0.209，见 §9.2），结论不变。最终验收仍需人工 MOS 盲听（§13），把「TTS 读错」与「ASR 听错」分开登记。

### 9.5 同语料引擎对照：CosyVoice2 vs Piper huayan（2026-12-25 晚）

用同一 `eval_cer.py`、同一 20 条语料、同一 ASR 设置回识别两个引擎的样本：

| 引擎 | CER small | CER medium | 区间（medium） | 关键锚点 |
|---|---:|---:|---|---|
| Piper `zh_CN-huayan-medium` | 0.253 | 0.209 | 0.028–0.471 | 型号/数字召回 ≈0–0.15 |
| **CosyVoice2-0.5B（zero-shot）** | **0.083** | **0.050** | 0.000–0.139 | 与 huayan 同级（同语料同锚点，两侧都低） |

报告：[cer-report-cosyvoice.json](results/cer-report-cosyvoice.json)、[cer-report-cosyvoice-medium.json](results/cer-report-cosyvoice-medium.json)。CosyVoice2 相对 huayan 把 CER 从 20.9% 降到 5.0%（medium 口径，**降幅约 76%**），可懂度差距显著。

但仍有两点必须写明：

- **仍未达 3% 门槛**（5.0% vs 3%）。且残余错误里混有明确属于 ASR 侧的误识（`CarpAI`→`CarPlay AI`、`增值税专用发票`→`遵执税征用发票`、`材质异议`→`材质意义`），说明真实 TTS 发音的 CER 已接近门槛但未跨过；需要人工听辨逐条登记「读错 / 听错」后才能给出最终判定（§13 盲听同步做这件事）。
- 同一批锚点召回两侧都低，原因是锚点只在少数句子出现（文件级召回 0.05 ≈ 1/20），不是引擎差异；对照时应看同句的 CER 差值而不是召回绝对值。


## 10. FastAPI 服务化

[service/tts_service.py](service/tts_service.py) 在 `bench_piper.py` 的合成核心上提供常驻 HTTP 服务：

- 启动加载模型并 warmup（实测 load≈0.59s、warmup≈67ms），随后预合成 [corpus/hot-phrases.txt](corpus/hot-phrases.txt) 8 条高频直播话术进 LRU；
- 内容缓存 key = `sha1(voice|length_scale|text)`，默认 128 条 LRU；命中返回 `X-TTS-Cache: HIT`，未命中 `MISS` 并带 `X-TTS-Synth-Ms`；
- 接口：`GET /health`（模型/warmup/缓存命中率/累计合成均值）、`GET /voices`、`GET /tts?text=...`、`POST /tts {"text","length_scale","use_cache"}`，统一 `audio/wav`（22.05kHz/16bit/单声道），文本限 500 字。

```bash
cd docs/research/poc/tts-local
python -m uvicorn service.tts_service:app --host 127.0.0.1 --port 8132
# 或 python service/tts_service.py
curl "http://127.0.0.1:8132/health"
curl -D - -o out.wav "http://127.0.0.1:8132/tts?text=CTN-001%20直播间价%202.35%20元"
```

实测：冷请求 `X-TTS-Cache: MISS` 918ms（含较长句），相同文本第二次 `X-TTS-Cache: HIT` 直接返回缓存字节。

## 11. 与直播前端的语音串联

- 服务端代理：[medusa/apps/storefront/src/app/api/live/tts/route.ts](../../../medusa/apps/storefront/src/app/api/live/tts/route.ts) 提供同源 `GET /api/live/tts?text=`，读取仅服务端的 `LIVE_TTS_SERVICE_URL`（默认 `http://127.0.0.1:8132`，见 `.env.template`），15s 超时，上游不可用返回 503 且不影响文字直播。
- 浏览器播放层：[speech-player.ts](../../../medusa/apps/storefront/src/lib/live/speech-player.ts) 为队列单例（顺序播放、去重、`localStorage` 记忆开关），[use-live-speech.ts](../../../medusa/apps/storefront/src/components/live/use-live-speech.ts) 用 `useSyncExternalStore` 暴露状态（snapshot 保持稳定引用，避免 React #185 死循环）。
- 交互：[live-chat.tsx](../../../medusa/apps/storefront/src/components/live/live-chat.tsx) 弹幕头「AI 语音 开/关」（开启后新 ROBOT 回复自动播报，开启前历史不补播）+ 每条机器人消息 ▶ 重播；[live-room-view.tsx](../../../medusa/apps/storefront/src/components/live/live-room-view.tsx) 字幕条「🔈 听讲解」手动朗读当前 cue（用户手势内强制播放，绕过自动播放限制）。
- 验证（2026-12-25）：`tsc --noEmit` 0 错、`next build` 成功（路由表含 `ƒ /api/live/tts`）；Next :8123 + Piper :8132 联调，浏览器走查 cue 播放与机器人回复重播共 2 个 `/api/live/tts` 请求均 200（transferSize 567KB/601KB），按钮「播放中」状态正确，截图 `%TEMP%/trae/screenshots/live_tts_*.jpg`。
- 生产化待办：~~分句流式首音~~ 已完成客户端分句优先（见 §12）；TTS 服务鉴权与多实例共享缓存（Redis）、`CarpaiLiveMessage`/cue 增加 `audioUrl` 持久化以支持刷新后重播与回放音轨对齐；服务端 SSE/分块流式端点（当前为「分句 + 逐句 HTTP」，非单连接音频流）。

## 12. 流式首音：分句基准与前端分句播报（2026-12-25）

### 12.1 口径修正

§5 的 `first_chunk_ms` 来自 `list(voice.synthesize(...))`，是整句合成完的耗时；Piper 虽返回生成器，但中文长句通常只有一个句末停顿，首个 `AudioChunk` 即整句。生产直播话术 30–50 字，必须按意群切分、第一意群（平均 16.2 字）优先合成出声。

### 12.2 基准方法与结果

[bench_stream.py](bench_stream.py) 对同一 20 条语料、同一 warmup 后实例，分别测量：

- `wholeLazyFirstChunkMs`：直接迭代整句生成器的首个 chunk；
- `clauseFirstAudioMs`：按 `，、；：,;:` 切意群（合并 <8 字碎片、首段 >28 字在最后一个停顿处再切），仅合成第一意群并取首块。

复现：`python bench_stream.py`，明细 [results/stream-latency.csv](results/stream-latency.csv)、汇总 [results/stream-summary.json](results/stream-summary.json)。

| 口径（20 句，CPU，预热后） | P50 | P95 |
|---|---:|---:|
| 整句 lazy 首块 | 335.4 ms | 416.6 ms |
| **第一意群优先首音** | **135.1 ms** | **200.4 ms** |
| 中位提前量 | **180.3 ms**（单句最大提前约 290ms） | — |

> **口径修正（2026-12-25 晚）**：首版记录的 1174/604ms 是在 CosyVoice 环境安装、模型下载并行占满 CPU 的窗口内测得的，且脚本 `break` 出生成器后未 `close()`，Piper 剩余推理继续在后台跑，污染了后续句子的耗时（虚高约 3–4 倍）。现已修复 `bench_stream.py`（`finally: gen.close()`）并在空闲机器上复测，上表为修正后数据；[results/e2e-tts-fastapi.csv](results/e2e-tts-fastapi.csv) 的跨进程口径（146ms）与之互相印证。

报告门槛为首音 P50 ≤ 800ms / P95 ≤ 1500ms：**分句口径大幅达标**。上表是进程内合成首块，不含 HTTP；跨进程 + HTTP 的实测见 §12.4。

### 12.3 前端落地

[speech-player.ts](../../../medusa/apps/storefront/src/lib/live/speech-player.ts) 重写为「意群队列」：

- 导出纯函数 `splitSpeechClauses()`，与 `bench_stream.py` 同口径（TS 版）；
- `speak()` 把一段回复拆成多个子句 item（key 为 `<group>#<i>`），**入队即并行预取**各子句 blob URL（第一句尽快请求，其余在首句播放期间下载，句间接近无间隙）；
- 重播（`force`）抢占同组子句并中止当前播放；blob URL 按文本缓存，重播零请求；
- 弹幕气泡与 cue 按钮的「播放中」高亮改为组前缀匹配 `speakingKey.startsWith("<group>#")`。

验证：`tsc --noEmit` 0 错；`next build` 成功；浏览器走查见 §11 同链路（分句改造后的构建/走查记录回填于 [tasks.md](../../../.trae/specs/live-commerce-channel/tasks.md) T25）。

### 12.4 端到端（HTTP 链路）首音实测（2026-12-25 晚）

[bench_e2e_tts.py](bench_e2e_tts.py) 补上「进程内首块 ≠ 端到端首音」这一缺口：对同一 20 条语料，按播放器真实动作发请求 —— 取第一意群 → `GET /tts?text=<第一意群>&use_cache=false` → 记录从发出请求到收到完整 WAV 的耗时（= 浏览器可开始播放的时刻）；同时记录整句一次性请求与缓存命中（重播/预取）往返。

```bash
python -m uvicorn service.tts_service:app --host 127.0.0.1 --port 8132   # 先起服务
python bench_e2e_tts.py --base-url http://127.0.0.1:8132 --label fastapi
# 有 Node 的环境可再跑代理口径（含 Next 转发开销）：
python bench_e2e_tts.py --base-url http://127.0.0.1:8123/api/live/tts --label next-proxy
```

| 口径（20 句，本机 CPU，服务已 warmup + 高频话术预热） | P50 | P95 |
|---|---:|---:|
| 第一意群请求 → 完整 WAV（冷合成） | **146.2 ms** | **193.0 ms** |
| 整句一次性请求 → 完整 WAV（对照） | 353.3 ms | 412.9 ms |
| 第一意群缓存命中（重播/预取） | **2.5 ms** | — |
| 分句相对整句的提前量 | 184.4 ms | — |

- 明细 [results/e2e-tts-fastapi.csv](results/e2e-tts-fastapi.csv)、汇总 [results/e2e-tts-fastapi.json](results/e2e-tts-fastapi.json)；首意群平均 16.2 字 / 2.93s 音频。
- 含 HTTP 建连、JSON 序列化与传输，但不含浏览器解码、`AudioContext` 启动与设备缓冲，因此是首音下界（偏乐观），但已跨进程、跨网络栈，比 §12.2 的进程内口径更接近生产。
- 经 Next 同源代理 `/api/live/tts` 的口径未在本轮实跑（当前 shell 无 Node），命令已固化在脚本里；代理只转发 wav 且不透传 `use_cache`，预期只增加一次本机 loopback 转发开销。
- 结论：分句 + 服务化后 **首音 P50 146ms / P95 193ms**，相对 800/1500ms 门槛有 5–8 倍余量；主要风险从「合成慢」转为「浏览器音频启动与网络抖动」。


## 13. MOS 盲听 / A-B 套件（2026-12-25，工具交付，待真人评分）

CER 只能衡量可懂度且依赖 ASR，自然度/可信度必须由真人 MOS 评分；AI 不能代替真人打分，因此本轮交付**盲听工具与汇总管线，不生成任何伪造分数**。

### 13.1 生成与使用

```bash
cd docs/research/poc/tts-local
python scripts/make_sapi_corpus.ps1 -Ids 03,05,08,09,11,15,17,19  # 可选：补 SAPI 同语料对照（已生成 8 条）
python build_mos.py        # 扫描 samples/{piper,sapi,cosyvoice,xiaoya} 生成 web/mos-ab.html
cd web && python -m http.server 8131   # 浏览器打开 http://localhost:8131/mos-ab.html
```

- 每次构建固定随机种子（20261225）：片段统一匿名编号 `C01…`，同语料跨引擎配对的 X/Y 左右随机；页面内嵌的引擎映射经 base64 编码，仅在评分人导出的 JSON 中带回，便于离线解读。
- 两类题目：① 每个匿名片段按 **自然度 / 数字与术语可懂度 / 整体印象** 打 1–5 分；② 同语料跨引擎 A/B 偏好（X / Y / 均可 / 都差）。
- 自动暂存 `localStorage`，支持断点续评；评分人填姓名/编号后导出 `mos-ratings-<rater>-<date>.json`（或长表 CSV），统一放到 `results/mos-ratings/`。

### 13.2 汇总与门槛

```bash
python aggregate_mos.py    # 读 results/mos-ratings/*.json -> results/mos-summary.{json,csv}
```

- 输出每个引擎 × 维度的均值、样本数、评分人数，以及 A/B 左右胜率；
- 门槛（与选型报告一致）：开源兜底音色（piper-huayan / cosyvoice2 / xiao_ya）**整体 MOS ≥ 3.5 且 ≥5 名评分人**；目标生产音色（cosyvoice2/云 TTS）**≥ 4.0**；
- 当前状态：工具与 **48 个评分片段（piper 20 + sapi 8 + cosyvoice2 20）、36 个 A/B 对**已就绪（2026-12-25 晚随 CosyVoice2 样本重建），**0 份真人评分，MOS 结论保持 open**；评分模板表头见 [results/mos-scores-template.csv](results/mos-scores-template.csv)。
- 工具自测（2026-12-25 首版）：`node --check` 内联 JS 通过、音频相对路径全部存在、引擎映射 base64 可解码；浏览器冒烟 PASS（渲染 audio 元素、三维度打分与刷新后 localStorage 持久化、A/B 选择、进度统计、导出 JSON 逻辑无报错、首个 wav `readyState=4` 可加载）。该自测只验证工具可用性，**不产生任何 MOS 分数**；重建后已复核 48 条音频路径全部存在。

## 14. CosyVoice2 同语料 A/B（2026-12-25，环境自动化 + 执行状态）

为在同一 20 条语料上与 Piper huayan 做可懂度（CER）+ 自然度（MOS A/B）对比，新增独立 CPU 环境，避免污染已验证的 Piper  venv：

```bash
cd docs/research/poc/tts-local
bash scripts/setup_cosyvoice_cpu.sh
#   1. 浅克隆 FunAudioLLM/CosyVoice 到 vendor/（.gitignore 忽略）
#   2. git 子模块抖动时用 Matcha-TTS main 分支 zip 兜底解压到 third_party/Matcha-TTS
#   3. 建 .venv-cv2（Python 3.12），装 torch/torchaudio==2.3.1 CPU 轮 + 推理依赖
#      （含 Matcha 的 rich/rootutils/matplotlib、hyperpyyaml、wetext、pyarrow、pyworld；
#        numpy 钉 1.26.4 + contourpy 1.2.1，避免 pandas/matplotlib 拉 numpy2 导致 onnxruntime 1.18 ABI 崩溃）
#   4. modelscope 下载 iic/CosyVoice2-0.5B 到 vendor/CosyVoice/pretrained_models/CosyVoice2-0.5B
.venv-cv2/Scripts/python.exe bench_cosyvoice.py
# 产出 samples/cosyvoice/01..20.wav + results/cosyvoice-{results.csv,summary.json}
python eval_cer.py --samples samples/cosyvoice --model small   # 同口径 CER
python build_mos.py                                            # 自动把 cosyvoice 纳入盲听 A/B
```

实现要点：

- [bench_cosyvoice.py](bench_cosyvoice.py) 使用仓库自带 `asset/zero_shot_prompt.wav` 与其参考文本做 zero-shot，不克隆外部真人声音；warmup 一句后逐句记录合成耗时/音频时长/RTF，并按 `01.wav` 编号输出，保证 `eval_cer.py` 按文件名前两位匹配语料的逻辑直接复用。
- 已知 Windows 风险与兜底（均已在本机实测并固化进脚本）：① Matcha 固定 commit 经 github 子模块协议拉取超时（`Failed to connect github.com:443`），脚本改用 codeload main zip；② 文本前端优先 `ttsfrd`（未装）后成功使用 `wetext`（日志 `use wetext frontend`）；③ `openai-whisper==20231117` 的 setup.py 依赖 `pkg_resources`，需先在 venv 装 `setuptools<81 wheel` 再 `--no-build-isolation`；④ hyperpyyaml 加载 `cosyvoice2.yaml` 时会解析 `cosyvoice.dataset.processor`，故 **pyarrow/pyworld 不能按「训练依赖」省略**；Matcha 的 `matcha.utils` 导入期还需要 `rich/rootutils/Unidecode/matplotlib/pandas/hydra-colorlog`；⑤ 装 matplotlib/pandas 时 pip 会被 contourpy 1.4 拖到 numpy 2.x，导致 onnxruntime 1.18 `ImportError`，必须同事务钉 `numpy==1.26.4 contourpy==1.2.1`；⑥ 若 torch 2.3.1 CPU 轮在 Python 3.12 解析失败，可改用 `py -3.11` 建独立解释器后 `PYTHON_BIN=py -3.11 bash scripts/setup_cosyvoice_cpu.sh`。
- 本机冒烟（2026-12-25 12:30，i5 级 CPU、无 GPU）：模型加载 8.8s（含 ONNX 会话初始化）；0.8s「预热。」zero-shot 合成 14.6s（RTF≈17，短句固定开销占比高且有「文本短于提示音」告警），说明 **CPU 可跑通离线 A/B 但不适合实时流式生产**。

### 14.1 20 句实跑结果（2026-12-25 12:52 合成 / 19:55 回识别）

| 指标 | 数值 |
|---|---|
| 语料 | 同 20 条工业品直播话术，zero-shot（仓库自带 `zero_shot_prompt.wav`，不克隆真人音色） |
| 音频产物 | `samples/cosyvoice/01..20.wav`，24kHz，合计 **191.7s**，20/20 成功 |
| 逐句合成耗时 | **P50 63.0s / P95 76.5s**（单句 51–80s），见 [results/cosyvoice-summary.json](results/cosyvoice-summary.json)、[cosyvoice-results.csv](results/cosyvoice-results.csv) |
| RTF | **P50 6.80**（区间 6.13–8.55），即 CPU 合成 1 秒音频需约 6.8 秒 |
| CER（faster-whisper small） | **0.083**（区间 0–0.294），[cer-report-cosyvoice.json](results/cer-report-cosyvoice.json) |
| CER（faster-whisper medium） | **0.050**（区间 0–0.139），[cer-report-cosyvoice-medium.json](results/cer-report-cosyvoice-medium.json) |
| 模型体积 | 5.36 GB（22 个文件，含 LLM/Flow/HiFiGAN 权重） |

### 14.2 与 Piper huayan 的 A/B 结论

| 维度 | Piper `huayan-medium` | CosyVoice2-0.5B | 判定 |
|---|---|---|---|
| 模型分发 | 60.3 MB 单文件 | 5.36 GB 目录 | Piper 适合内网/边缘分发 |
| 整句合成 P50 | 494 ms | 63.0 s | Piper 快约 128 倍 |
| RTF P50 | 0.07 | 6.80 | Piper 实时富余；CosyVoice2 **CPU 不可实时** |
| 分句首音（e2e P50，§12.4） | 146 ms | 不具备（首句即数十秒） | 实时直播口播只有 Piper 可行 |
| CER small / medium | 0.253 / 0.209 | **0.083 / 0.050** | CosyVoice2 可懂度好 3–4 倍 |
| 是否达 3% 门槛 | 否 | 否（5.0% vs 3%） | 两者都未达标 |
| 主观 MOS | 未测（真人盲听 open） | 未测（真人盲听 open） | 36 组 A/B 已就绪，待 ≥5 人评分 |

结论（用于选型报告第 11 章 TR-25.3 回收）：

1. **实时直播口播**：本机 CPU 上 CosyVoice2 单句 63s，无法承载分句首音；Piper 满足延迟门槛但 CER 20.9% 明显不合格。**开源本地方案仍不建议直接上生产，实时路径维持报告推荐「云 TTS」。**
2. **离线/预生成**：CosyVoice2 可懂度显著优于 huayan（medium CER 5.0% vs 20.9%），适合直播话术批量预生成回放、有声物料；若要上实时，需 GPU（模型 5.36GB、CPU RTF 6.8）。
3. **门槛判定仍 open**：CER 5.0% 尚未跨过 3%，且残余错误混有 ASR 侧误识（`CarpAI`→`CarPlay AI`、`增值税专用发票`→`遵执税征用发票`）。最终判定必须靠 §13 的盲听把「读错 / 听错」分开登记；MOS 仍缺 ≥5 名真人评分，工具与 48 个片段已就绪。


