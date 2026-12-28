# P1 PoC：2D 数字人双通道语音推流验证

## 目标

在 1 台华数云 Linux 云主机（2C4G/20M）上，跑通"canvas 2D 数字人 + 双通道语音 → RTMP 推流"端到端链路，验证：

| 验证项 | 目标值 |
| --- | --- |
| 端到端延迟（页面加载 → 播放器可见） | ≤ 5s |
| 单台 2C4G 云服务器跑 1 路的 CPU 占用 | ≤ 1.5 核 |
| 单路推流带宽 | ≤ 1.6 Mbps（1.5M 视频 + 0.13M 音频） |
| 双通道语音状态机 | 预生成循环 + 实时打断 ducking 正常 |
| 2D 数字人嘴型同步 | 与当前在播语音轨对齐 |

## 前置依赖（运维准备）

| 项 | 说明 |
| --- | --- |
| 华数云 Linux 云主机 | 2C4G/20M，Ubuntu 22.04，开放出向 1935 端口 |
| RTMP 推流地址 | 华数云统一流媒体入口，格式 `rtmp://HOST:1935/live/STREAM_KEY` |
| storefront 渲染页 URL | `https://YOUR_STOREFRONT/live/SESSION_ID?automation=1` |
| 云主机安全组 | 出向全通（或至少 1935/443），入向无需开放 |
| ffmpeg / chromium / xvfb | `apt-get install -y xvfb chromium-browser ffmpeg` |

## 运行步骤

### 1. 云主机环境准备

```bash
# SSH 登录云主机
ssh ubuntu@YOUR_CLOUD_HOST

# 安装依赖
sudo apt-get update
sudo apt-get install -y xvfb chromium-browser ffmpeg pulseaudio

# 创建工作目录
mkdir -p ~/poc && cd ~/poc
```

### 2. 上传启动脚本

把 `start-push.sh` 上传到云主机 `~/poc/`：

```bash
# 本地执行（Windows PowerShell）
scp start-push.sh ubuntu@YOUR_CLOUD_HOST:~/poc/
```

### 3. 启动推流

```bash
# 在云主机上执行
chmod +x start-push.sh

RENDER_URL="https://YOUR_STOREFRONT/live/YOUR_SESSION_ID?automation=1" \
RTMP_URL="rtmp://YOUR_RTMP_HOST:1935/live/YOUR_STREAM_KEY" \
DURATION_SEC=300 \
./start-push.sh
```

参数说明：
- `RENDER_URL`：storefront 渲染页，必须带 `?automation=1`（自动启用双通道语音）
- `RTMP_URL`：华数云统一流媒体入口
- `DURATION_SEC=300`：推 5 分钟后自动停止（0 = 无限）

### 4. 验证播放

用任意 HLS/FLV 播放器拉流：

```bash
# 本地用 ffplay 验证
ffplay "http://YOUR_RTMP_HOST:8080/live/YOUR_STREAM_KEY.m3u8"
```

或用 VLC / OBS 拉流测试。

## 指标采集

推流期间自动采集到 `~/poc/metrics/push-metrics.log`：

```bash
# 每 10s 一条
2026-12-28T10:30:00+08:00 chrome_cpu=45.2 chrome_mem=512000
2026-12-28T10:30:10+08:00 chrome_cpu=42.8 chrome_mem=515000
...
```

推流结束后汇总：

```bash
# 平均 CPU
awk -F'chrome_cpu=' '{print $2}' metrics/push-metrics.log | awk '{sum+=$1; n++} END {print "avg_cpu=" sum/n "%"}'

# 平均内存（KB → MB）
awk -F'chrome_mem=' '{print $2}' metrics/push-metrics.log | awk '{sum+=$1; n++} END {print "avg_mem=" sum/1024 "MB"}'
```

## 验收清单

| # | 检查项 | 通过标准 | 实测值 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | Chrome 正常加载渲染页 | `?automation=1` 后双通道语音自动启动 | | ☐ |
| 2 | ffmpeg 推流稳定 | 连续推流 5 分钟无断流 | | ☐ |
| 3 | 端到端延迟 | 播放器可见画面 ≤ 5s | | ☐ |
| 4 | CPU 占用 | 单路 ≤ 1.5 核 | | ☐ |
| 5 | 推流带宽 | ≤ 1.6 Mbps | | ☐ |
| 6 | 双通道语音 | 预生成循环 + 实时打断 ducking 正常 | | ☐ |
| 7 | 2D 数字人嘴型 | 与当前在播语音轨对齐 | | ☐ |
| 8 | 视频画面 | 720p30，数字人 + 背景 + 字幕可见 | | ☐ |

## 常见问题

| 问题 | 原因 | 解决 |
| --- | --- | --- |
| Chrome 无法自动播放音频 | `?automation=1` 未生效 | 检查 URL 参数，或手动在页面点击启用语音 |
| ffmpeg 找不到 pulse 设备 | pulseaudio 未启动 | `pulseaudio --start` 或用 `-f lavfi -i anullsrc` 替代 |
| 推流后播放器无画面 | RTMP 地址错误或端口不通 | 检查安全组出向 1935，或 `nc -zv YOUR_RTMP_HOST 1935` |
| Chrome CPU 过高 | 页面动画/特效过多 | 降低 `WIDTH/HEIGHT`，或精简 canvas 渲染 |
