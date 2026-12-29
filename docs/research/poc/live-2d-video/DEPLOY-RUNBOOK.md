# SOFBiz 直播 P1 · 华数云部署操作单（运维交付版）

> 版本：v1.0（2026-12-28）
> 适用阶段：**P1 —— 1 店跑通**（单台华数云主机上完成「2D 数字人 + 双通道语音 → SRS → 浏览器观看」闭环）
> 交付对象：华数云运维 / 现场实施工程师
> 配套文件：同目录 [`README.md`](README.md)（PoC 说明）、[`start-push.sh`](start-push.sh)（渲染推流脚本）、[`srs/`](srs/)（SRS 配置与播放验证页）、[`MEASUREMENT.md`](MEASUREMENT.md)（实测回收表）
> 架构背景：[`../../live-rotation-scheduling-architecture.md`](../../live-rotation-scheduling-architecture.md)

---

## 0. 一页纸总览

P1 在**一台 Linux 云主机**上跑三个角色（后续 P2/P3 再拆分、横向扩展）：

```
┌─────────────────────────────── 一台华数云主机（Ubuntu 22.04）──────────────────────────────┐
│                                                                                            │
│  ① storefront 渲染页(Chrome/Xvfb)  ──采集屏幕+虚拟声卡──▶  ② ffmpeg ──RTMP 127.0.0.1:1935──▶  ③ SRS(Docker)
│     http://127.0.0.1:8000/live/...?automation=1                                             │   :1935 RTMP
│     （或项目组提供的外部渲染 URL）                                                            │   :8080 HTTP-FLV/HLS
│                                                                                            │   :1985 API
└────────────────────────────────────────────────────────────────────────────────────────────┘
                                                                              │ HTTP-FLV/HLS
                                                                              ▼
                                                         运维/业务方浏览器打开 play.html 观看
```

**P1 验收最小闭环**：浏览器打开 `http://<华数公网IP>:8080/play.html` → 看到数字人小 C 讲解画面、听到声音、嘴型随语音动、延迟 ≤ 5s、连续 5 分钟不断流。

**预计工时**：主机环境 + SRS 约 1–1.5 小时；渲染端与联调约 1–2 小时（不含 storefront 代码下发等待）。

---

## 1. 资源与权限前置（开工前必须齐备）

| # | 前置项 | 说明 / 确认 | 勾选 |
| --- | --- | --- | --- |
| 1 | 华数云 Linux 主机 | 建议 **4C8G 以上**（现网 8C16G/150M 控制面主机可复用做 P1 单机验证）；系统 **Ubuntu 22.04 LTS x86_64** | ☐ |
| 2 | SSH 管理员账号 | 可 `sudo`（root 或 ubuntu 用户）；提供 IP、端口、登录方式 | ☐ |
| 3 | 安全组/防火墙配置权限 | 能在华数云控制台放行/收口端口（见第 2 节） | ☐ |
| 4 | Docker 与 Compose 安装条件 | 主机可访问公网软件源，或华数云内网镜像源 / 离线安装包 | ☐ |
| 5 | **渲染页 URL（关键依赖）** | 二选一：**(A)** 项目组提供一个云主机可访问的 storefront 渲染地址（含 `?automation=1`）；**(B)** 在本机以 mock 模式部署 storefront（见附录 B，需代码仓库权限/部署包） | ☐ |
| 6 | 部署包 | 本目录整个 `live-2d-video/`（含 `srs/` 子目录）已上传到主机，如 `/opt/sofbiz/live-poc/` | ☐ |
| 7 | 浏览器验证终端 | 一台能访问华数公网 IP:8080 的办公电脑（Chrome/Edge） | ☐ |

> ⚠️ **依赖 5 是唯一可能阻塞联调的项**。若暂无公网 storefront，可先用附录 B 的 mock 模式在同机起渲染页，**不依赖 Medusa/OFBiz 后端与数据库**。

---

## 2. 端口与安全组矩阵（先配好，避免返工）

P1 单机闭环时 RTMP 走 `127.0.0.1`，**1935 无需对公网开放**；只需让观众访问 8080。

| 端口/协议 | 监听 | 华数安全组入向建议 | 用途 | 是否 P1 必需 |
| --- | --- | --- | --- | --- |
| 22/tcp | 主机 | **仅运维固定出口 IP**（不要 0.0.0.0/0） | SSH 管理 | 是 |
| **8080/tcp** | 0.0.0.0 | P1 可先限**测试人员办公出口 IP**；演示时再放开 | SRS HTTP-FLV / HLS / `play.html` | **是** |
| 1935/tcp | 0.0.0.0（Docker） | **不对公网放行**（单机推流走回环）；仅当渲染机与 SRS 分机时，限渲染机出口 IP | RTMP 推流 | 分机时 |
| 1985/tcp | 0.0.0.0（Docker） | **不对公网放行**；需要远程查 API 时用 SSH 隧道（见 8.3） | SRS 管理 API | 否 |
| 8000/tcp | 127.0.0.1（附录 B） | **不对公网放行** | 同机 mock storefront 渲染页 | 附录 B |
| 8000/udp | — | P1 不开 | WebRTC（P3 连麦再开） | 否 |

主机内 `ufw` 若启用，同步放行：`sudo ufw allow 8080/tcp`（并确保 SSH 已 allow，避免把自己关在外面）。

---

## 3. 部署包上传与目录约定

在运维办公电脑（已能 SSH 到主机）执行。Windows PowerShell 示例：

```powershell
# 1) 在主机建目录
ssh <USER>@<华数公网IP> "sudo mkdir -p /opt/sofbiz/live-poc && sudo chown -R `$USER:`$USER /opt/sofbiz"

# 2) 上传整个 PoC 目录（在仓库 docs\research\poc 下执行）
scp -r .\live-2d-video\* <USER>@<华数公网IP>:/opt/sofbiz/live-poc/
```

上传后在主机上**统一转换行尾为 LF**（Windows 编辑过的 `.sh/.conf` 若为 CRLF，Linux 会报 `bash\r` 错误）：

```bash
ssh <USER>@<华数公网IP>
cd /opt/sofbiz/live-poc
sudo apt-get update && sudo apt-get install -y dos2unix
dos2unix start-push.sh srs/srs.conf srs/docker-compose.yml srs/play.html 2>/dev/null || true
chmod +x start-push.sh
find . -type f \( -name "*.sh" -o -name "*.conf" -o -name "*.yml" -o -name "*.html" \) -exec sed -i 's/\r$//' {} \;
```

最终目录：

```
/opt/sofbiz/live-poc/
├── start-push.sh
├── README.md
├── MEASUREMENT.md
├── DEPLOY-RUNBOOK.md
└── srs/
    ├── docker-compose.yml
    ├── srs.conf
    ├── play.html
    └── data/html/        # 首次启动自动生成（HLS 切片等）
```

---

## 4. 主机基础环境（Docker + Compose）

### 4.1 安装 Docker（Ubuntu 22.04，官方源）

```bash
# 若主机已装 Docker 可跳过：docker --version && docker compose version
sudo apt-get remove -y docker docker-engine docker.io containerd runc 2>/dev/null || true
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
newgrp docker
docker --version && docker compose version
```

> 若华数主机访问 `download.docker.com` / Docker Hub 慢或失败：优先使用**华数云内网镜像/容器镜像服务**，或配置 `/etc/docker/daemon.json` 的 `registry-mirrors`（具体可用地址向华数云确认，勿轻信已失效的公共加速器）。离线环境可用 `docker save` / `docker load` 导入 `ossrs/srs:6.0.155` 镜像。

### 4.2 安装渲染端系统依赖

```bash
sudo apt-get install -y xvfb ffmpeg pulseaudio pactl tmux
# Google Chrome stable（脚本会自动探测 google-chrome-stable；用 Chromium 亦可）
wget -q https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
sudo apt-get install -y ./google-chrome-stable_current_amd64.deb || sudo apt-get -f install -y
google-chrome-stable --version
ffmpeg -version | head -n 1
Xvfb -help >/dev/null 2>&1 && echo "Xvfb OK"
```

> 若 Chrome 官方 deb 下载慢，可改用 `sudo apt-get install -y chromium-browser`（Ubuntu 22.04 为 snap 过渡包，服务器无 systemd 时可能受限，**优先 Google Chrome deb**）。脚本按 `google-chrome-stable → google-chrome → chromium → chromium-browser` 顺序探测，也可用环境变量 `CHROME_BIN` 显式指定。

---

## 5. 配置 PulseAudio 虚拟声卡（无物理声卡的云主机必做）

云主机通常没有声卡，Chrome 播放的 TTS 音频需要一个「虚拟扬声器 → 虚拟麦克风（monitor）」环路，ffmpeg 才能把声音和屏幕一起采进 RTMP。

```bash
# 启动用户态 PulseAudio 常驻（退出 SSH 也不退出）
pulseaudio --start --exit-idle-time=-1

# 创建虚拟 sink（幂等：已存在时报错可忽略）
pactl load-module module-null-sink sink_name=virtsink sink_properties=device.description="SOFBiz-Virtual" || true

# 设为默认输出/输入（monitor 即虚拟 sink 的回采源）
pactl set-default-sink virtsink
pactl set-default-source virtsink.monitor

# 确认能看到 virtsink 与 virtsink.monitor
pactl list short sinks
pactl list short sources
```

期望在 sources 列表看到 `virtsink.monitor`。后续推流用 `PULSE_SOURCE=virtsink.monitor`。

> 若 SSH 断开后 PulseAudio 消失，把上面 4 行放进 `~/.bashrc` 或用 `tmux` 常驻；生产化（systemd 用户服务）列入 P2。

---

## 6. 部署并启动 SRS 流媒体入口

```bash
cd /opt/sofbiz/live-poc/srs
mkdir -p data/html

# 校验 compose 配置并启动（后台）
docker compose config >/dev/null && echo "compose config OK"
docker compose up -d

# 确认容器与端口
docker ps --filter name=sofbiz-srs
ss -lntp | grep -E ':1935|:8080|:1985'

# 健康检查（应返回 SRS 版本 JSON）
curl -fsS http://127.0.0.1:1985/api/v1/versions/ && echo
```

浏览器（办公电脑）验证播放页可访问：

```
http://<华数公网IP>:8080/play.html
```

此时还没有推流，点播放会报错/黑屏属正常；页面能打开、右上角无 404 即说明 8080 与安全组已通。

**SRS 地址约定（P1 流密钥统一用 `demo`）**：

| 用途 | 地址 |
| --- | --- |
| 推流 `RTMP_URL`（同机） | `rtmp://127.0.0.1:1935/live/demo` |
| 推流 `RTMP_URL`（渲染机与 SRS 分机） | `rtmp://<SRS内网IP>:1935/live/demo` |
| HTTP-FLV 播放 | `http://<华数公网IP>:8080/live/demo.flv` |
| HLS 播放 | `http://<华数公网IP>:8080/live/demo.m3u8` |
| SRS 自带播放器 | `http://<华数公网IP>:8080/players/srs_player.html?stream=demo` |
| 流列表 API | `http://127.0.0.1:1985/api/v1/streams/` |

> **安全提示**：P1 因 1935 不对公网开放，`demo` 密钥仅本机可用，风险可控。若 1935 需跨公网，请把流密钥换成随机串（如 `demo-$(openssl rand -hex 6)`），并在 P2 接入 SRS `on_publish` 鉴权回调，不要长期使用弱密钥。

---

## 7. 准备渲染页 URL（二选一）

### 路径 A：使用项目组提供的外部渲染 URL（最省事）

向项目组获取形如下面的地址，确认**在华数主机本机**能访问：

```bash
curl -I "https://<RENDER_HOST>/live/LIVE-SES-9001?automation=1"
# 期望 HTTP/.. 200（或 200 系列）；automation=1 会自动开启双通道语音并启动讲解循环
```

记下完整 URL（含 `?automation=1`），第 8 节赋给 `RENDER_URL`。

### 路径 B：同机 mock 模式跑 storefront（无外部环境时）

见 [附录 B](#附录-b同机-mock-模式部署-storefront可选)。完成后：

```
RENDER_URL="http://127.0.0.1:8000/live/LIVE-SES-9001?automation=1"
```

---

## 8. 启动推流与联调验收

### 8.1 先做 5 分钟试推（推荐 tmux，防止 SSH 断开）

```bash
tmux new -s push
cd /opt/sofbiz/live-poc

export RENDER_URL="http://127.0.0.1:8000/live/LIVE-SES-9001?automation=1"   # 路径A则替换为外部 URL
export RTMP_URL="rtmp://127.0.0.1:1935/live/demo"
export PULSE_SOURCE="virtsink.monitor"
export DURATION_SEC=300          # 先推 300 秒；验证稳定后改 0（不限时）
# export CHROME_BIN="google-chrome-stable"   # 仅自动探测失败时需要

./start-push.sh
```

看到脚本依次打印 `[1/4] Xvfb`、`[2/4] Chrome`、`[3/4] 资源采样`、`[4/4] ffmpeg 推流`，且 ffmpeg 持续输出 `frame=` 无大量报错，即推流中。`Ctrl+B` 然后 `D` 脱离 tmux；`tmux attach -t push` 回来。

### 8.2 确认流已到达 SRS

```bash
# 应能看到 name 为 demo 的流，以及视频/音频 codec、码率、帧数
curl -s http://127.0.0.1:1985/api/v1/streams/ | python3 -m json.tool | grep -E '"name"|"codec"|"width"|"height"|"bitrate"' || \
curl -s http://127.0.0.1:1985/api/v1/streams/
```

### 8.3 观看与验收（业务方/运维浏览器）

1. 打开 `http://<华数公网IP>:8080/play.html`；
2. 协议选 **HTTP-FLV**，地址应为 `http://<华数公网IP>:8080/live/demo.flv`，点**播放**；
3. 播放器默认静音以满足浏览器自动播放策略——**点播放器音量键取消静音**；
4. 按下表逐项验收，并把实测值填入 [`MEASUREMENT.md`](MEASUREMENT.md)。

| # | 验收项 | 目标 | 结果 |
| --- | --- | --- | --- |
| 1 | 出画 | 720p 数字人小 C，呼吸/眨眼/口型可见 | ☐ |
| 2 | 出声 | 能听到中文讲解（TTS），无明显杂音/机械断续 | ☐ |
| 3 | 嘴型同步 | 嘴型跟随当前讲解分句 | ☐ |
| 4 | 端到端延迟 | 推流端动作/语音 → 播放端 **≤ 5s**（FLV 通常 1–3s） | ☐ |
| 5 | 稳定性 | 连续 **5 分钟无断流、无黑屏** | ☐ |
| 6 | 推流码率 | 视频+音频 **≤ 1.6 Mbps**（play.html「当前码率」或 SRS API） | ☐ |
| 7 | 主机资源 | Chrome ≤ ~1.5 核 / ≤2GB；ffmpeg ≤ ~0.5 核（`top`/`metrics/push-metrics.log`） | ☐ |
| 8 | 双通道语音 | 循环讲解正常；若渲染页触发实时问答，循环音轨自动压低（ducking）后恢复 | ☐ |

> 延迟粗测法：在推流机屏幕上打开一个毫秒计时器网页（或对脚本内可见的秒表），用手机同时拍摄「推流机屏幕」和「播放页画面」，两屏秒数差即端到端延迟。

### 8.4 停止试推

- 前台/tmux 中：在运行 `start-push.sh` 的窗口按 `Ctrl+C`，脚本会清理 Chrome/Xvfb/ffmpeg 子进程；
- 兜底清理（确认仅清理本 PoC 进程）：

```bash
pkill -f "remote-debugging-port=9222" 2>/dev/null || true
pkill -f "ffmpeg.*rtmp://127.0.0.1:1935/live/demo" 2>/dev/null || true
pkill -f "Xvfb :99" 2>/dev/null || true
```

---

## 9. 日常运维命令速查

```bash
# SRS 容器
cd /opt/sofbiz/live-poc/srs
docker compose ps                 # 状态
docker compose logs --tail=100 srs   # 最近日志
docker compose restart srs        # 重启 SRS（短暂断流）
docker compose down               # 停止并移除容器（保留 data/）
docker compose up -d              # 再次启动
docker stats sofbiz-srs --no-stream   # 容器 CPU/内存

# 流与健康
curl -s http://127.0.0.1:1985/api/v1/versions/
curl -s http://127.0.0.1:1985/api/v1/streams/
curl -s http://127.0.0.1:1985/api/v1/clients/

# 主机资源
top -o %CPU                       # 按 CPU 排序（q 退出）
free -h ; df -h / ; df -h /opt
ss -lntp | grep -E ':1935|:8080|:1985'

# PulseAudio 虚拟声卡
pactl list short sinks ; pactl list short sources

# 远程安全访问 SRS API（不开 1985 公网）：本地电脑执行
ssh -L 1985:127.0.0.1:1985 <USER>@<华数公网IP>
# 然后本地浏览器开 http://127.0.0.1:1985/api/v1/streams/
```

**开机自启（P1 可选，建议 P2 固化）**：SRS 已带 `restart: unless-stopped`，主机重启后 Docker 会拉起；渲染推流目前在 `tmux` 中手动启动。P2 再用 systemd 固化（需同时处理 PulseAudio 用户会话，避免无声）。

---

## 10. 已知边界与后续（避免误判为故障）

1. **P1 仅验证「采集→编码→RTMP→SRS→FLV/HLS」链路**，不含公网 HTTPS 播放页。若后续把播放器嵌入 **https** 的 storefront，浏览器会因 Mixed Content 拦截 `http://...flv`，届时需给 SRS 8080 套 Nginx/Caddy HTTPS（或统一走 HTTPS 域名反代），列入 P2。
2. **WebRTC 关闭**：P1 不开 UDP 8000，规避 candidate/公网端口可达性问题；P3 连麦需要 <1s 时再在 `srs.conf` 打开 `rtc_server` 并配置公网 candidate 与安全组 UDP。
3. **DVR 录制关闭**：合规回放（三年留存）在 P2 后开启，路径必须带日期/时间戳避免覆盖（`srs.conf` 内已留配置模板）。
4. **单机 150M 出口的观众容量**：约 100 路 ×1.5M 同时观看即接近上限；P3/P4 按架构文档做全局 admission control 与出口扩容（2G 待华数报价）。
5. **语音链路**：渲染页里的 TTS 走 storefront 配置的 `LIVE_TTS_SERVICE_URL`。若用附录 B 的 mock 全本地闭环，需要在主机另起 Piper 服务（参考 `../tts-local/`，Python 3.12 + `uvicorn service.tts_service:app --port 8132`）并让 storefront 指向它；若渲染 URL 由项目组环境提供，则语音由该环境负责，运维无需在本机起 TTS。

---

## 11. 故障排查表（按现象定位）

| 现象 | 先查什么 | 常见原因与处理 |
| --- | --- | --- |
| 办公电脑打不开 `http://IP:8080/play.html` | 主机 `curl 127.0.0.1:8080`；`ss -lntp`；华数安全组；主机 `ufw status` | 安全组未放行 8080；SRS 未起；ufw 拦截。主机本机通而外部不通 = 安全组/云防火墙问题，非应用问题 |
| `docker compose up -d` 拉镜像超时 | `docker images \| grep srs`；`/etc/docker/daemon.json` | Docker Hub 不可达：用华数内网镜像/加速器，或离线 `docker save/load` |
| play.html 一直黑屏/报 flv error | SRS streams API 是否有 `demo`；ffmpeg 是否在推；`docker compose logs srs` | 流没推上来（先看第 8.2）；`RTMP_URL` 的 app/stream 与播放地址不一致（必须同为 `live/demo`）；推流中途退出 |
| ffmpeg 报 `Connection refused` 1935 | SRS 容器状态、`ss -lntp \| grep 1935` | SRS 未启动或端口未映射；分机推流时安全组未放行渲染机 IP |
| ffmpeg 报 `pulseaudio`/`default`/source 错误 | `pactl info`；`pactl list short sources` | PulseAudio 未启动或 `PULSE_SOURCE` 名字错。按第 5 节建 `virtsink.monitor` 并用 `PULSE_SOURCE=virtsink.monitor` |
| 有画面但**无声** | ffmpeg 日志是否有 Audio stream；Chrome 是否在播 TTS；播放页是否取消静音；`pactl list sink-inputs` | 虚拟声卡环路未生效；TTS 服务不通（第 10.5）；浏览器静音；Chrome 音频未进 pulse |
| 画面卡顿/音画不同步 | `top` CPU；推流码率；`dmesg`；ffmpeg 是否丢帧 | CPU 不足（降 `FPS=24`、`WIDTH=960 HEIGHT=540`）；`--disable-dev-shm-usage` 已加；网络抖动 |
| 播放延迟越来越大 | play.html 缓冲统计；换 HTTP-FLV | HLS 延迟天然 5–10s，P1 优先 FLV；flv.js 已开追帧；必要时重启播放 |
| Chrome 启动即退出/白屏 | 脚本日志；`google-chrome-stable --no-sandbox --headless=new --disable-gpu about:blank` | 缺系统库：`sudo apt-get install -y libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libgbm1 libpango-1.0-0 libasound2`；或用 `CHROME_BIN` 指定 |
| 脚本报 `bash\r: No such file` | 文件行尾 | Windows CRLF：执行第 3 节 `sed -i 's/\r$//'` 或 `dos2unix` |
| SSH 断开后推流停止 | 是否在 tmux 中运行 | 用 `tmux new -s push` 常驻（第 8.1）；P2 改 systemd |
| 1985 API 外部访问不到 | 安全组（本就不开） | 用第 9 节 SSH 隧道，不要为图方便把 1985 对 0.0.0.0 开放 |

---

## 12. 部署信息回填表（实施完成后填写并回传项目组）

| 项 | 实际值 |
| --- | --- |
| 华数主机公网 IP / 内网 IP | |
| SSH 端口 / 登录账号 / 密钥或密码托管位置（**勿在本文档填密码**） | |
| 操作系统版本 / 内核（`lsb_release -a`、`uname -r`） | |
| Docker / Compose 版本 | |
| SRS 镜像版本 / 容器状态 | `ossrs/srs:______` / |
| 部署目录 | `/opt/sofbiz/live-poc` |
| 播放页外网 URL | `http://______:8080/play.html` |
| 实际流密钥与播放 URL（如改了默认 demo） | |
| 渲染页来源（路径 A 外部 URL / 路径 B 同机 mock） | |
| `RENDER_URL` 实际值 | |
| 渲染机出口公网 IP（分机/安全组限源用） | |
| 推流时长 / 验收日期 | |
| 实施人 / 验收人 / 联系方式 | |
| `MEASUREMENT.md` 实测数据是否已回传 | ☐ |

> 安全要求：本文档与回填表**不得写入任何密码、私钥、Token、publishable key 之外的密钥**；凭据通过华数云密钥管理/运维密码柜单独交接。

---

## 13. 回滚方案

P1 为新增的独立 PoC 进程与容器，不改动主机上既有业务（华数控制面/商城）。如需完全撤销：

```bash
# 1) 停止推流（tmux 内 Ctrl+C，或第 8.4 兜底命令）
# 2) 停止并移除 SRS 容器（保留镜像与 data/ 便于复现）
cd /opt/sofbiz/live-poc/srs && docker compose down
# 3) 如需彻底清除：
# sudo rm -rf /opt/sofbiz/live-poc
# docker rmi ossrs/srs:6.0.155 2>/dev/null || true
# 4) 华数安全组关闭 8080（若仅为 P1 临时放行），复核 22 端口限源
```

回滚后确认既有华数控制面/商城服务（如有）端口与进程不受影响。

---

## 附录 B：同机 mock 模式部署 storefront（可选）

适用：暂时没有可访问的外部渲染页，需要在华数主机本机提供 `?automation=1` 渲染地址。该模式开启 `OFBIZ_LIVE_MOCK=true`，直播频道使用内置演示数据，**不依赖 Medusa(9000)/OFBiz(8089)/PostgreSQL**。

> 推荐用 **Node 22 + npm workspaces**（仓库 `medusa/` 根已含 `package-lock.json`，`packageManager=npm@10.9.9`，要求 Node `>=22.23.4`）。以下为 dev 模式（P1 验证不在乎生产构建性能，且与本机已验证路径一致）；生产化 `build + start` 由项目组在 P2 提供镜像/部署脚本。

```bash
# 1) Node 22（若主机没有）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm install -g npm@10.9.9
node -v && npm -v        # 期望 v22.23.4+ / 10.9.9

# 2) 下发 medusa 代码（二选一）
#  (a) Git：sudo git clone <仓库地址> /opt/sofbiz/medusa  （需部署密钥/凭据）
#  (b) 由项目组提供干净部署包（已剔除 node_modules/.next）解压到 /opt/sofbiz/medusa

# 3) 安装依赖（monorepo 根目录）
cd /opt/sofbiz/medusa
npm ci || npm install

# 4) 配置 storefront 环境变量（仅直播 mock 必需项；占位 key 仅为通过变量校验）
cat > apps/storefront/.env.local <<'EOF'
OFBIZ_LIVE_MOCK=true
NEXT_PUBLIC_LIVE_MOCK=true
NEXT_PUBLIC_MEDUSA_BACKEND_URL=http://127.0.0.1:9000
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=pk_mock_placeholder
EOF

# 5) tmux 中启动 dev（端口 8000）
tmux new -s web
cd /opt/sofbiz/medusa/apps/storefront
npm run dev -- -p 8000
# 等待 “Ready”，Ctrl+B D 脱离

# 6) 本机验证渲染页
curl -I "http://127.0.0.1:8000/live/LIVE-SES-9001?automation=1"   # 期望 200
```

随后第 8 节 `RENDER_URL` 用 `http://127.0.0.1:8000/live/LIVE-SES-9001?automation=1`。

**附录 B 常见问题**：

- 首次访问 `/live/[sessionId]` 会触发 Next 按需编译，可能等待 5–30s，属正常（`curl` 超时设长一点）；
- 日志中 `POST /api/growth/events 502` 是 Medusa 未启动所致，**与直播/语音/推流无关**，可忽略；
- 若要在同机听到/合成 TTS，另起 Piper（Python 3.12）：参考 [`../tts-local/service/tts_service.py`](../tts-local/service/tts_service.py)，`pip install piper-tts fastapi uvicorn` 后在 `tts-local/` 目录执行 `python -m uvicorn service.tts_service:app --host 127.0.0.1 --port 8132`，并在 `apps/storefront/.env.local` 增加 `LIVE_TTS_SERVICE_URL=http://127.0.0.1:8132` 后重启 dev；
- 代码下发、私有仓库凭据与生产构建属于项目组开发侧事项，运维仅按本附录执行；受阻时改用第 7 节路径 A（外部渲染 URL）。

---

*本操作单为 P1 实施文档；实测数据回填 [`MEASUREMENT.md`](MEASUREMENT.md)，容量与调度演进以 [`../../live-rotation-scheduling-architecture.md`](../../live-rotation-scheduling-architecture.md) 为准。*

---

## 附录 C：主播形象图与嘴部锚点标定（写实照片路线）

产品形态为「店铺写实主播静态图 + 2D 视素口型叠加」（组件 `live-photo-avatar-canvas.tsx`，零 GPU）。每家店铺提供的照片构图/嘴位不同，接入时需标定一次嘴部锚点。

**图片要求**：写实正面或微侧半身，嘴部闭合/微笑、清晰无遮挡，建议 ≥1024px、PNG/WebP/JPG <2MB，光线均匀、背景干净。放置于 storefront 的 `apps/storefront/public/live/avatars/<storeId>.png`，并把 `robotConfig.avatarUrl` 指向 `/live/avatars/<storeId>.png`（mock 见 `src/lib/live/mock.ts` 的 `LIVE-ROBOT-9000`）。

**渲染原理与默认标定（host-001.png，621×541）**：图片以 cover 方式铺满 320×360 canvas（实际放大约 413×360、横向居中裁切）；闭口时**保留照片原唇形不遮盖**，仅在真实 TTS 朗读时于嘴内腔叠加口腔/齿/舌。默认锚点 `x=0.50, y=0.59, scaleX=1.85, scaleY=1.05`（2026-12-28 用 CDP 逐帧校准）。

**平台内置形象库（2026-12-28，`storefront/src/lib/live/avatars.ts`）**：直播间舞台下方提供形象切换条，分「真人照片 / 虚拟机器人」两组（圆形缩略图 + 名称 + 分组徽标，按钮带 `data-avatar-preset="<id>"` 与 `aria-pressed`）。共 8 个预置形象，锚点均经 CDP + `?mouthcal` 实机标定，并通过切换条真实点击复验：

真人照片组（`group:"photo"`，需求方提供）：

| id | 形象 | 素材尺寸 | 锚点 x, y, scaleX, scaleY | 口型叠加 |
| --- | --- | --- | --- | --- |
| host-001 | 小C · 写实亲和女主播 | 621×541 | `0.50, 0.59, 1.85, 1.05` | 开启 |
| host-002 | 小蓝 · 职业装女主播（蓝西装白丝巾） | 573×471 | `0.50, 0.59, 2.05, 1.00` | 开启 |
| host-003 | 小夏 · 3D 短发女孩（3/4 侧脸、原图嘴微张） | 262×340 | `0.63, 0.615, 1.30, 0.95` | **关闭（静态形象）** |
| host-004 | 阿哲 · 写实男性（微侧微笑） | 253×273 | `0.60, 0.64, 2.10, 1.00` | 开启 |

虚拟机器人组（`group:"robot"`，依据对应照片用 AI 文生图重新生成的拟真 3D 数字人，正面闭嘴、1920×1920 JPG，右下角保留生成服务自带的「AI生成」标识；robot-002..004 为统一深蓝/青科技主播风格，robot-001 已经两轮返工：v2 为贴近 host-001 原图的香槟露肩礼服 + 灰粉棚拍还原风格，v3 进一步按原图眼妆强化为锐利猫眼眼线（当前版本），见下方「robot-001 形象返工 v2 / 眼睛精修 v3」修订块）：

| id | 形象 | 素材 | 锚点 x, y, scaleX, scaleY | 口型叠加 |
| --- | --- | --- | --- | --- |
| robot-001 | 小C-R · **v3 眼睛精修（当前）**：细长杏眼 + 眼尾大幅上挑的锐利黑色猫眼飞尾 + 浓睫棕虹膜；深巧克力棕略偏分高颅顶浓密大波浪 / 香槟象牙白丝缎露肩礼服（圆润短下巴、双耳正常、无耳麦首饰、灰粉棚拍） | `robot-001.jpg`（v3=定稿 D1，URL 带 `?v=20261228r3`） | `0.50, 0.52, 1.42, 1.50`（视频模式不使用锚点） | 说话视频循环 `robot-001-talk.mp4`（v3） |
| robot-002 | 小蓝-R · 长直深棕发/深蓝西装白蝴蝶结丝巾 | `robot-002.jpg` | `0.50, 0.53, 1.52, 1.48` | 开启 |
| robot-003 | 小夏-R · 盘发空气刘海/正面科技制服（修正原照片侧脸问题） | `robot-003.jpg` | `0.50, 0.60, 1.20, 1.42` | 开启 |
| robot-004 | 阿哲-R · 原创虚构男性/黑蓝科技高领（不指向任何真人） | `robot-004.jpg` | `0.50, 0.625, 1.62, 1.52` | 开启 |

host-003 为大角度侧脸且原图嘴部已张开，正面椭圆口型叠加会与原唇形成“两张嘴”，故 preset 设 `lipSync: false`：组件完全不绘制叠加层（canvas 标记 `data-lip-sync="off"`），保留素材原唇，仅靠语音 + 字幕 + 声波表达讲解状态。robot 组在生成时已统一为正面构图并标定了锚点，但 2026-12-28 晚复验后全部改为默认静态（见下方修订）。

> **嘴部驱动方案修订（2026-12-28 晚，用户反馈“嘴巴非常难看”）**：CDP 多视素（A/E/I/O/U/M）3 倍放大帧复验表明，在已含精致闭合微笑唇的 AI 3D 形象与浓妆真人照上，Canvas 矢量口腔/牙/舌叠加无论怎么收敛（v2 已改为羽化“微笑形”内腔、窄矮半透明牙齿、仅大开口弱舌、渲染缓冲 ≥2x 超采样到 640×720），都会与素材原唇构成“第二张嘴/深色贴纸/小胡子”，放大或推流后尤明显。根因是矢量口腔无法替换/遮盖原图已有的嘴唇与光影。**故 8 个内置 preset 全部设为 `lipSync:false`**：舞台呈现素材原生嘴型 + 轻微呼吸动效 + 舞台声波 + 实时字幕；矢量绘制、`lipSync` 开关与 `?mouthcal=<视素>:<开度>` 校准钩子仍保留在 `live-photo-avatar-canvas.tsx`，供唇色简洁、无精致原唇的素材或后续嘴部分层模型使用。自然说话嘴型的候选路线：① **AI 图生视频循环轨**（宿主 `GenerateVideo` 工具，image_paths 传形象图、720p/1:1/5s；PoC 成品 `robot-001-talk-poc.mp4` 待评审；评审通过后在 PhotoCanvas 增加 video 经 `drawImage` cover 上屏，保持 `onCanvasReady→captureStream→RTMP` 推流契约不变，并按 speaking 在“说话循环/待机循环”间切换）；② **Wav2Lip 音频驱动**（用 Piper/讲解音频离线生成口型视频，音画同步更准，可按讲解词预生成，CPU 较慢、需集成模型与预生成流程）；③ 维持静态形象（最稳，P1 演示可接受）。

> **落地结果（2026-12-28 晚，用户选定路线①）**：4 个 robot 形象均已用 `GenerateVideo`（image_paths 传对应 robot-00N.jpg，720p / 1:1 / 5s，提示词固定“正面胸像、自然连续说话开合、轻点头眨眼、镜头固定、首尾接近可循环、无声音/字幕/文字”）生成说话循环视频并直接落盘 `storefront/public/live/avatars/robot-001-talk.mp4` … `robot-004-talk.mp4`（单个约 2.6–3.0MB）。`LivePhotoAvatarCanvas` 新增 `videoSrc` 模式：静音 `loop playsInline` 原生 `<video>` → rAF `drawImage` cover 到 320×360 逻辑画布（物理缓冲 ≥640×720，DPR 封顶 2.5），采样标记 `data-avatar-engine="video-2d"`、`data-lip-sync="video"`；视频未 `loadeddata` 前回退同名 `.jpg` 海报，卸载时 pause/removeSrc/load 释放。`talkVideoUrl` 经 `avatars.ts → live-room-view → LiveRtcStage → LiveAvatarStage → LivePhotoAvatarCanvas` 透传，`onCanvasReady → canvas.captureStream(30) → RTMP/SRS` 推流契约完全不变。CDP 点击切换 4 个形象均采样到 `video-2d`，间隔 1.4s 两帧嘴型不同（确认真实在播），3× 放大帧目检人脸稳定、牙齿/嘴唇自然、服装发型一致。已知边界：视频是固定“持续讲话”循环，与 Piper 实时 TTS 为氛围级同步而非逐音素对齐，语音停顿时嘴仍在动；若要逐讲解词精准对口型，下一步按 cue 用 Wav2Lip 预生成。photo 真人组 4 个仍为静态（矢量嘴全关），需要时用同一 GenerateVideo 流程（或 Wav2Lip）补齐并在 preset 填 `talkVideoUrl`。锚点取值优先级：URL `mx/my/msx/msy`（标定用）> preset `anchor` > host-001 组件默认值。切换条是 P1 演示/实施选型入口；店铺自助上传、按店铺落库 `CarpaiLiveRobotConfig` 列为 P2。

> **robot-001（小C-R）形象返工 v2（2026-12-28，用户逐轮图文定稿）**：用户反馈 v1「原图最漂亮、成品效果最差」：脸型被生成成 V 形尖下巴（要求圆润）、浅棕中分细密小卷远不如 host-001 原图的深巧克力棕偏分宽松大 S 卷、白/深蓝大翻领 + 荧光青条西装显土，且保留的黑色 AI 耳麦在耳部放大后渲染成畸形黑块、耳廓上缘被挤尖。返工过程：① 并行生成 3 个服装候选（A 香槟象牙白露肩丝缎礼服 / B 哑光象牙白西装 + 深海军蓝内搭 / C 孔雀蓝丝绒西装），用户选定 A；② 出「收束右侧飞丝」精修版（右胸前仍出现 O 形弹簧圈卷）与「去圈卷」变体（下巴略收），用户要求融合两版并追加修复耳朵；③ 再并行出「无耳麦 + 空气刘海」「精致小耳挂」两版，最终追加「深偏分无刘海 + 完全无耳麦 + 圆润短下巴」终极融合版，用户定稿该版（生成过程候选文件验收后已清理，定稿源画面与正式 `robot-001.jpg` 同源）。正式替换：旧 v1 图留档 `docs/research/poc/live-2d-video/robot-001-v1-rejected.jpg`，定稿覆盖 `storefront/public/live/avatars/robot-001.jpg`（1920×1920，约 344KB）；去掉 AI 耳麦后，AI 显式标识仍由素材右下角生成服务自带「AI生成」水印 + 直播间「AI 虚拟主播」徽标 + 弹幕 AI 标注承担，满足《人工智能生成合成内容标识办法》。随后以新图为 `<图片1>` 用同一 `GenerateVideo` 模板重生成 `robot-001-talk.mp4`（720p / 1:1 / 5s，约 2.92MB，提示词额外强约束「圆下巴不得变尖、不得变成弹簧小圈、双耳裸露无耳麦、首尾接近可循环」），并在 `avatars.ts` 对该 preset 的 `url` 与 `talkVideoUrl` 增加 `?v=20261228r2` 查询串，破除浏览器/CDP 对同名 jpg/mp4 的缓存（切换条缩略图、canvas 海报、videoSrc 同源加载均不受 query 影响）。CDP `calibrate-avatar.mjs` 点击 `[data-avatar-preset="robot-001"]` 复验：`aria-pressed="true"`、canvas 物理缓冲 640×720；首次采样视频尚未 `loadeddata` 为 `photo-2d` 回退，1.4s 后第二采样转为 `engine="video-2d" / data-lip-sync="video"`；两张 3× 嘴部帧分别为大张发音与半开微笑（嘴型确在变化），深偏分大波浪、圆润脸型、正常双耳、香槟礼服与右下角水印在视频中稳定保持。证据图：`robot-001-v2-gallery-20261228.png`（整屏）、`robot-001-v2-mouth1-20261228.png`、`robot-001-v2-mouth2-20261228.png`。已知小偏差：图生视频动态中脸型较静帧略微收窄，但仍为圆润鹅蛋而非 V 形尖脸；视频仍是固定「持续讲话」循环，与实时 TTS 为氛围级同步（局限同前）。

> **robot-001 眼睛精修 v3（2026-12-28，用户从 D1/D2 中选定 D1 猫眼妆）**：v2 验收后用户反馈文生图的眼睛不如 host-001 原图——原图是细长杏眼、眼尾微扬、锐利黑色上挑眼线、深黑虹膜配明亮眼神光，v2 被模型统一成又圆又大的柔和 CG 娃娃眼；用户希望「以图生图」保留原图眼睛。能力边界与实测：① 宿主 `integrated_default` 的 `GenerateImage` 工具仅暴露 `prompt/path/image_size`，**没有参考图或图生图参数**；② `GenerateVideo` 支持最多 9 张 `image_paths`，先后尝试「host-001.png 仅作眼睛参考（<图片1>）+ robot-001.jpg 为主体（<图片2>）」双参考融合，以及「host-001.png 直接图生视频」，两次都被后端拒绝：`code=2001, message=video security check failed`——两次调用唯一共同输入是真人照片，判定为真人照片驱动说话视频/换脸类反深度伪造管控；**明确不做裁剪眼部条带等规避审核的操作**，且 host-001 商用肖像授权本就待素材提供方确认；③ 本地 sharp 8.18.7 像素移植试验：按瞳距（原图双眼中心距约 107px vs 1920 形象约 310px，缩放约 2.9×）定位，裁双眼贴片、椭圆径向羽化（约 26px）+ 96% 不透明度合成到 v2，结果原图眼部源宽仅约 55px，放大近 3 倍后明显发虚，原图下眼睑暗部被放大成「黑眼圈/晕妆」，左右明暗与位置不对称，整图自检否决（候选未入库，临时脚本已删）。最终路线：仍走纯文生图，但把眼妆写成最高优先级强约束（`elongated narrow almond eyes / sharply lifted outer corners / crisp jet-black winged liner with clear flick / long separated lashes / dark brown-black iris / bright catchlights / soft smoky lower lash line`，并显式否定 `round oversized doll eyes / light-brown irises`），并行生成 D1（猫眼飞尾最浓最锐，但发型随之变为中央略偏分的浓密大波浪）与 D2（眼线克制、发型延续 v2）；用户选定 **D1**，并接受随带的发型变化。落地：D1 覆盖 `storefront/public/live/avatars/robot-001.jpg`（1920×1920，373,105B）；v2（3c 柔和圆眼）图与说话视频留档 `robot-001-v2-3c-20261228.jpg`、`robot-001-talk-v2-20261228.mp4`（同目录）；以新图为 `<图片1>` 用固定视频模板重生成 `robot-001-talk.mp4`（720p/1:1/5s，3,178,998B），`avatars.ts` 的 `url/talkVideoUrl` 版本号升到 `?v=20261228r3` 并更新 note。CDP 复验：首次运行恰逢 avatars.ts 热更新重编译，报 `Execution context was destroyed`（等页面 HTTP 200、编译稳定后重跑即可）；新 mp4 在全新 Edge profile 第一次采样两帧均停在 `photo-2d`（视频尚未 loadeddata，属既有回退机制），一次重跑遇 `CDP endpoint not ready`（残留客户端 TIME_WAIT，无 LISTENING；等待约 8s 后恢复，无需杀进程），最终运行 `aria-pressed=true`、`engine="video-2d"`、`lipSync="video"`、canvas 640×720；两张 3× 帧分别为大张露齿与半开微笑（嘴型确在变化），猫眼黑色飞尾、浓睫、棕虹膜在动态帧中保留，发型/礼服/右下角水印稳定。证据：`robot-001-v3-gallery-20261228.png`、`robot-001-v3-mouth1-20261228.png`、`robot-001-v3-mouth2-20261228.png`。遗留：当前眼睛是 **AI 按原图妆感重绘的近似眼妆，不是原图像素**；若后续必须使用真实原图眼睛，合规路径是先取得肖像授权，再在本地走 Wav2Lip/眼部替换模型等离线流程（不经宿主内容审核），或提供 ≥1024px 高清原图以提升像素移植可行性。

**虚拟机器人形象生成方式（可复现）**：使用宿主 `integrated_default` MCP 的 `GenerateImage` 工具（参数 `prompt` 带 `[用途]: [详细描述]` 前缀、`path` 为不含扩展名的绝对路径、`image_size="square"`，成品自动落为 `.jpg`）。注意直接在终端 GET `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=...` 会被 CDN 命中 2025-09-12 的统一“image is generating, refresh page”占位图（响应头 `X-Cache-Lookup: Cache Hit`、`Cache-Control: max-age=2592000`），不能作为正式素材来源。提示词要点：`high-end 3D virtual human anchor, premium game-CG metahuman quality, front-facing bust portrait, closed-lip gentle smile with natural visible lips (suitable for lip-sync alignment), clean navy-to-teal gradient studio background, subtle cyan glowing trim, tiny AI earpiece, no text/watermark`，并按原型追加发型/服装/性别特征与“no earrings/no jewelry / original fictional character, not resembling any real person”等约束。生成图自带的「AI生成」角标建议保留，作为《人工智能生成合成内容标识办法》要求的显式标识（直播间另有「AI 虚拟主播」徽标与弹幕 AI 标注）。

> 版权提示：host-004 素材为特定真人肖像，**仅限本地技术验证；商用前必须取得肖像权授权，或直接改用 robot-004 原创虚拟男性形象**。host-001/002/003 由需求方提供，商用授权需由素材提供方确认并留档；robot-001..004 为平台 AI 生成的原创虚拟形象，可作为默认安全形象，但仍应遵守生成服务条款并保留 AI 标识。

**逐店标定步骤（本机 Edge/Chrome + Node 22，用配套脚本 `calibrate-avatar.mjs`）**：

```powershell
# 1) 强制某个视素大开口用于对齐嘴内腔（mouthcal=视素:开合0~1）
node docs\research\poc\live-2d-video\calibrate-avatar.mjs `
  "http://localhost:8000/live/LIVE-SES-9001?avatar=/live/avatars/<storeId>.png&mx=50&my=59&msx=185&msy=105&mouthcal=A:0.9" `
  docs\research\poc\live-2d-video\_calib.png
# 产物：_calib.png（整页）与 _calib-mouth1/2.png（canvas 3x 放大帧），查看放大帧调整参数

# 2) 关键 URL 参数（均为百分比，msx/msy 为宽/高缩放百分比）
#    mx,my   唇缝中心在 canvas 的横/纵位置（%）
#    msx     嘴裂宽度缩放（%）；msy 口腔开合高度缩放（%）
#    mouthcal=A:0.9  仅标定用强制口型；正常直播不要带此参数

# 3) 验证页面内形象切换条：第 4 个参数传点击选择器，脚本点击后再采样/截图
node docs\research\poc\live-2d-video\calibrate-avatar.mjs `
  "http://localhost:8000/live/LIVE-SES-9001?mouthcal=A:0.9" `
  docs\research\poc\live-2d-video\_preset.png `
  '[data-avatar-preset="host-002"]'
# 采样 JSON 中 pressed 反映 aria-pressed，lipSync 为 on/off（host-003 应为 off）
```

标定达标后，把该店 `mx/my/msx/msy` 写入 `CarpaiLiveRobotConfig` 的扩展配置（P2 落库；P1 可先作为 `avatarUrl` 同店配置或实施记录回填），**正式推流 URL 不带 `mouthcal`**。验收：不带 `mouthcal` 时静态形象保持自然闭口（`data-viseme="CLOSED" data-mouth-open="0.00"`）；启用语音朗读时口型落在原唇区域、无明显错位/贴纸感。

> 说明：写实照片上**不做**程序化"假说话"（未朗读时嘴不动），避免恐怖谷；呼吸缩放与声波条保留"活着"的观感。若店铺要求照片级开口说话视频，走三期 GPU 路线（Wav2Lip/SadTalker，按 CUE 预生成），不在本 P1 零 GPU 范围。
