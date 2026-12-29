#!/usr/bin/env bash
# P1 PoC：2D 数字人双通道语音 → RTMP 推流
# 在华数云 Linux 云主机（Ubuntu 22.04，建议 4C8G 以上）上运行
#
# 前置依赖（Ubuntu 22.04）：
#   apt-get install -y xvfb ffmpeg pulseaudio
#   Chrome 推荐用 Google Chrome stable（脚本自动探测 google-chrome(-stable)/chromium）：
#     wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
#     apt-get install -y ./google-chrome-stable_current_amd64.deb
#   无物理声卡的云主机需配置 PulseAudio 虚拟声卡（见 DEPLOY-RUNBOOK.md 第 5 节）：
#     pulseaudio --start --exit-idle-time=-1
#     pactl load-module module-null-sink sink_name=virtsink
#     pactl set-default-sink virtsink
#     pactl set-default-source virtsink.monitor
#   然后用 PULSE_SOURCE=virtsink.monitor ./start-push.sh
#
# 用法（SRS 入口，见 srs/docker-compose.yml）：
#   RENDER_URL="https://storefront.example.com/live/SESSION_ID?automation=1" \
#   RTMP_URL="rtmp://127.0.0.1:1935/live/demo" \
#   ./start-push.sh
#
# 观众拉流：
#   HTTP-FLV http://<SRS_HOST>:8080/live/demo.flv （低延迟，推荐）
#   HLS      http://<SRS_HOST>:8080/live/demo.m3u8

set -euo pipefail

RENDER_URL="${RENDER_URL:?必须设置 RENDER_URL（含 ?automation=1）}"
RTMP_URL="${RTMP_URL:?必须设置 RTMP_URL（rtmp://.../app/stream）}"
WIDTH="${WIDTH:-1280}"
HEIGHT="${HEIGHT:-720}"
FPS="${FPS:-30}"
DURATION_SEC="${DURATION_SEC:-0}"  # 0 = 无限
PULSE_SOURCE="${PULSE_SOURCE:-default}"  # 虚拟声卡用 virtsink.monitor

# 探测 Chrome/Chromium 可执行文件（可用 CHROME_BIN 显式覆盖）
CHROME_BIN="${CHROME_BIN:-}"
if [ -z "$CHROME_BIN" ]; then
  for c in google-chrome-stable google-chrome chromium chromium-browser; do
    if command -v "$c" >/dev/null 2>&1; then CHROME_BIN="$c"; break; fi
  done
fi
if [ -z "$CHROME_BIN" ]; then
  echo "[FATAL] 未找到 Chrome/Chromium，请按脚本头注释安装 google-chrome-stable，或用 CHROME_BIN=/path/to/chrome 覆盖"
  exit 1
fi

echo "=== P1 2D 数字人推流 ==="
echo "RENDER_URL=$RENDER_URL"
echo "RTMP_URL=$RTMP_URL"
echo "CHROME_BIN=$CHROME_BIN"
echo "PULSE_SOURCE=$PULSE_SOURCE"
echo "分辨率=${WIDTH}x${HEIGHT}@${FPS}fps"

# 1. 启动虚拟显示（Xvfb）
echo "[1/4] 启动 Xvfb :99 ..."
Xvfb :99 -screen 0 "${WIDTH}x${HEIGHT}x24" &
XVFB_PID=$!
sleep 1
export DISPLAY=:99

# 2. 启动 headless Chrome（加载渲染页）
echo "[2/4] 启动 headless Chrome ..."
"$CHROME_BIN" \
  --headless=new \
  --disable-gpu \
  --no-sandbox \
  --disable-dev-shm-usage \
  --window-size="${WIDTH},${HEIGHT}" \
  --autoplay-policy=no-user-gesture-required \
  --mute-audio=false \
  --hide-scrollbars \
  "$RENDER_URL" &
CHROME_PID=$!
sleep 5  # 等待页面加载 + 双通道语音启动

# 3. 采集指标（后台）
echo "[3/4] 启动指标采集 ..."
mkdir -p ./metrics
(
  while true; do
    echo "$(date -Iseconds) chrome_cpu=$(ps -o %cpu= -p $CHROME_PID 2>/dev/null || echo 0) chrome_mem=$(ps -o rss= -p $CHROME_PID 2>/dev/null || echo 0)" >> ./metrics/push-metrics.log
    sleep 10
  done
) &
METRICS_PID=$!

# 4. ffmpeg 采集屏幕 + 音频 → RTMP
echo "[4/4] 启动 ffmpeg 推流 ..."
if ! pactl info >/dev/null 2>&1; then
  echo "[WARN] PulseAudio 未运行，音频轨可能无声；请按 DEPLOY-RUNBOOK.md 第 5 节配置虚拟声卡后用 PULSE_SOURCE=virtsink.monitor 重跑"
fi
FFMPEG_EXTRA_ARGS=""
if [ "$DURATION_SEC" -gt 0 ]; then
  FFMPEG_EXTRA_ARGS="-t ${DURATION_SEC}"
fi

ffmpeg \
  -f x11grab \
  -video_size "${WIDTH}x${HEIGHT}" \
  -framerate "${FPS}" \
  -i "${DISPLAY}" \
  -f pulse \
  -i "${PULSE_SOURCE}" \
  -c:v libx264 \
  -preset veryfast \
  -tune zerolatency \
  -b:v 1500k \
  -maxrate 1500k \
  -bufsize 3000k \
  -pix_fmt yuv420p \
  -g 60 \
  -c:a aac \
  -b:a 128k \
  -ar 44100 \
  -f flv \
  ${FFMPEG_EXTRA_ARGS} \
  "${RTMP_URL}" &
FFMPEG_PID=$!

echo "=== 推流运行中（Chrome PID=$CHROME_PID, ffmpeg PID=$FFMPEG_PID）==="
echo "按 Ctrl+C 停止"

# 清理函数
cleanup() {
  echo ""
  echo "=== 停止推流 ==="
  kill $FFMPEG_PID 2>/dev/null || true
  kill $CHROME_PID 2>/dev/null || true
  kill $METRICS_PID 2>/dev/null || true
  kill $XVFB_PID 2>/dev/null || true
  echo "指标已保存到 ./metrics/push-metrics.log"
}
trap cleanup EXIT INT TERM

wait $FFMPEG_PID
