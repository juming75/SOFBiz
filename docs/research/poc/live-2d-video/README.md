# P1 PoC：2D 数字人双通道语音推流验证

> **运维/华数云实施请直接按 [DEPLOY-RUNBOOK.md](DEPLOY-RUNBOOK.md) 操作单执行**（含端口安全组、SRS Docker 部署、PulseAudio 虚拟声卡、验收、排障与回填）。本 README 为 PoC 原理与步骤说明。

## 目标

在 1 台华数云 Linux 主机（可复用现网 8C16G/150M 控制面主机；独立渲染机建议 4C8G 以上）上，跑通"canvas 2D 数字人 + 双通道语音 → SRS/RTMP → HTTP-FLV/HLS 播放"端到端链路，验证：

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
| 渲染云主机 | Linux（Ubuntu 22.04），2C4G/20M，装 xvfb/chromium/ffmpeg |
| **SRS 流媒体入口** | 用 [`srs/docker-compose.yml`](srs/docker-compose.yml) 一键起 SRS 6（RTMP 1935 / HTTP-FLV·HLS 8080 / API 1985） |
| storefront 渲染页 URL | `https://YOUR_STOREFRONT/live/SESSION_ID?automation=1`（P1 也可先用本机/测试环境） |
| 网络/安全组 | 渲染机出向 1935；观众侧入向 8080（HTTP-FLV/HLS）；P1 不开 WebRTC/UDP |
| 渲染机依赖 | `apt-get install -y xvfb chromium-browser ffmpeg pulseaudio` |

## 第 1 步：启动 SRS 流媒体入口（推荐，Docker）

在作为统一入口的 Linux 主机（可以就是渲染云主机本身，P1 单机闭环）：

```bash
cd docs/research/poc/live-2d-video/srs
mkdir -p data/html
docker compose up -d
docker compose logs -f srs          # 看到 "SRS started" 即成功
curl http://127.0.0.1:1985/api/v1/versions/   # 健康检查
```

端口与地址（假设 SRS 主机 IP 为 `SRS_HOST`，流密钥用 `demo`）：

| 用途 | URL |
| --- | --- |
| **RTMP 推流（start-push.sh 目标）** | `rtmp://SRS_HOST:1935/live/demo` |
| HTTP-FLV 播放（低延迟 1–3s，推荐） | `http://SRS_HOST:8080/live/demo.flv` |
| HLS 播放（兼容，延迟 5–10s） | `http://SRS_HOST:8080/live/demo.m3u8` |
| 拉流验证页（本套件自带） | `http://SRS_HOST:8080/play.html` |
| SRS 自带播放器 | `http://SRS_HOST:8080/players/srs_player.html?stream=demo` |
| 流列表 API | `http://SRS_HOST:1985/api/v1/streams/` |

> 无 Docker 时可用 SRS 官方二进制/systemd 部署，配置直接复用 [`srs/srs.conf`](srs/srs.conf)；P1 不启用 WebRTC，规避 UDP candidate/公网端口坑。

## 运行步骤（渲染端）

### 1. 云主机环境准备

```bash
# SSH 登录渲染云主机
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

### 3. 启动推流到 SRS

```bash
# 在云主机上执行
chmod +x start-push.sh

RENDER_URL="https://YOUR_STOREFRONT/live/YOUR_SESSION_ID?automation=1" \
RTMP_URL="rtmp://127.0.0.1:1935/live/demo" \
DURATION_SEC=300 \
./start-push.sh
```

> 若 SRS 与渲染机不是同一台，把 `127.0.0.1` 换成 `SRS_HOST`。

参数说明：
- `RENDER_URL`：storefront 渲染页，必须带 `?automation=1`（自动启用双通道语音）
- `RTMP_URL`：SRS 的 RTMP 推流地址（app=`live`，stream=`demo`）
- `DURATION_SEC=300`：推 5 分钟后自动停止（0 = 无限）

### 4. 验证播放

三选一：

1. **浏览器验证页**：打开 `http://SRS_HOST:8080/play.html`，选 HTTP-FLV 点播放（页面自带码率/缓冲统计）；
2. **ffplay/VLC**：`ffplay http://SRS_HOST:8080/live/demo.flv`；
3. **SRS 自带播放器**：`http://SRS_HOST:8080/players/srs_player.html?stream=demo`。

推流是否到达 SRS：`curl http://SRS_HOST:1985/api/v1/streams/` 应能看到 `demo` 流及码率/帧数。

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
