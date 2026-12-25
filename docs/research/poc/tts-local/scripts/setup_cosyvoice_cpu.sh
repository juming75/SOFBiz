#!/usr/bin/env bash
# CosyVoice2-0.5B 同语料 A/B 环境（CPU / Windows Git Bash 也可运行）。
#
# 设计原则（避免污染已验证可用的 Piper 环境）：
#   - 独立 venv：.venv-cv2（Python 3.12，与系统解释器同源但包隔离）
#   - CosyVoice 主仓 + Matcha-TTS 放在 vendor/（.gitignore 忽略，含数 GB 模型）
#   - torch/torchaudio 锁 2.3.1 CPU 轮（download.pytorch.org/whl/cpu），不装 CUDA 大包
#   - 不装 deepspeed/tensorrt（仅 Linux GPU）；注意 pyworld/pyarrow 不能省：
#     cosyvoice2.yaml 在 hyperpyyaml 实例化时会解析 cosyvoice.dataset.processor 模块
#
# 用法（在 tts-local/ 目录）：
#   bash scripts/setup_cosyvoice_cpu.sh
# 完成后合成：
#   .venv-cv2/Scripts/python.exe bench_cosyvoice.py
# CER 同口径复评：
#   python eval_cer.py --samples samples/cosyvoice --model small
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PYTHON_BIN="${PYTHON_BIN:-python}"
VENV="$ROOT/.venv-cv2"
CV_DIR="$ROOT/vendor/CosyVoice"
MODEL_DIR="$CV_DIR/pretrained_models/CosyVoice2-0.5B"

if [ ! -d "$CV_DIR" ]; then
  echo "[1/5] clone CosyVoice ..."
  mkdir -p vendor
  git clone --depth 1 https://github.com/FunAudioLLM/CosyVoice.git "$CV_DIR"
fi

# Matcha-TTS 子模块在部分网络下拉不到固定 commit；若目录缺 matcha 包则用 main zip 兜底
if [ ! -f "$CV_DIR/third_party/Matcha-TTS/matcha/__init__.py" ]; then
  echo "[2/5] fetch Matcha-TTS (main zip fallback) ..."
  mkdir -p "$CV_DIR/third_party/Matcha-TTS"
  ZIP="$ROOT/vendor/matcha-main.zip"
  curl -sL --retry 3 --max-time 300 -o "$ZIP" \
    "https://codeload.github.com/shivammehta25/Matcha-TTS/zip/refs/heads/main"
  "$PYTHON_BIN" - "$ZIP" "$CV_DIR/third_party/Matcha-TTS" <<'PY'
import os, shutil, sys, zipfile
zp, target = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(zp)
shutil.rmtree(target, ignore_errors=True)
os.makedirs(target, exist_ok=True)
for n in z.namelist():
    rel = n.split("/", 1)[1]
    if not rel:
        continue
    p = os.path.join(target, rel.replace("/", os.sep))
    if n.endswith("/"):
        os.makedirs(p, exist_ok=True)
    else:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(z.read(n))
print("Matcha extracted:", len(z.namelist()), "entries")
PY
fi

if [ ! -x "$VENV/Scripts/python.exe" ]; then
  echo "[3/5] create venv $VENV ..."
  "$PYTHON_BIN" -m venv "$VENV"
fi
VPY="$VENV/Scripts/python.exe"
"$VPY" -m pip install --upgrade pip

echo "[4/5] install CPU torch + inference deps ..."
"$VPY" -m pip install "torch==2.3.1" "torchaudio==2.3.1" \
  --index-url https://download.pytorch.org/whl/cpu
"$VPY" -m pip install "numpy==1.26.4" "protobuf>=4.25,<5"
# openai-whisper 20231117 的 setup.py 直接 import pkg_resources；
# 新版 setuptools（>=81）构建隔离环境已移除它，先在本 venv 钉旧版并关闭构建隔离。
"$VPY" -m pip install "setuptools<81" wheel
"$VPY" -m pip install \
  "numpy==1.26.4" "contourpy==1.2.1" "matplotlib>=3.8,<3.10" "pandas>=2.0,<2.3" "hydra-colorlog==1.2.0" \
  "hyperpyyaml==1.2.3" "modelscope==1.20.0" "conformer==0.3.2" \
  "diffusers==0.29.0" "transformers==4.51.3" "x-transformers==2.11.24" \
  "lightning==2.2.4" "omegaconf==2.3.0" "hydra-core==1.3.2" \
  "inflect==7.3.1" "librosa==0.10.2" "soundfile==0.12.1" \
  "onnxruntime==1.18.0" "wetext" "rich==13.7.1" "rootutils" "Unidecode" \
  "pyarrow==18.1.0" "pyworld==0.3.4" \
  "scipy>=1.11,<1.14" "tqdm"
"$VPY" -m pip install --no-build-isolation "openai-whisper==20231117"

echo "[5/5] download CosyVoice2-0.5B from ModelScope ..."
if [ ! -f "$MODEL_DIR/cosyvoice.yaml" ]; then
  "$VENV/Scripts/modelscope.exe" download \
    --model iic/CosyVoice2-0.5B \
    --local_dir "$MODEL_DIR"
else
  echo "model already present: $MODEL_DIR"
fi

echo "[DONE] next: $VPY bench_cosyvoice.py"
