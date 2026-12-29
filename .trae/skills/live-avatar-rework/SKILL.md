---
name: live-avatar-rework
description: Rework SOFBiz live avatar images and AI talking-loop videos, with CDP verification and avatar-library wiring. Use when 用户要求返工或调整直播数字人、虚拟主播形象，包括脸型、下巴、发型、服装、耳麦、耳朵、嘴型，或要求重新生成主播说话循环视频. Do not use for OFBiz/REST/契约等后端改动。
---

# 直播数字人形象返工与说话视频接入

把「用户对现有主播形象不满 → AI 出候选并逐轮图文定稿 → 图生说话循环视频 → CDP 抽帧验收 → 接入形象库」做成固定闭环。典型对象是 `robot-001..004` 虚拟人，也适用于 `host-00X` 真人照片组（先有定稿静态图即可）。

## 资产地图（先核对路径存在再操作）

- 形象库配置：`medusa/apps/storefront/src/lib/live/avatars.ts`
  - `LIVE_AVATAR_PRESETS` 每项含 `id / group("photo"|"robot") / displayName / url / talkVideoUrl? / anchor / lipSync / note?`
  - `DEFAULT_AVATAR_PRESET_ID`、`resolveAvatarPreset()` 也在该文件
- 图片与视频目录：`medusa/apps/storefront/public/live/avatars/`（`<id>.jpg|png`、`<id>-talk.mp4`）
- CDP 验收脚本：`docs/research/poc/live-2d-video/calibrate-avatar.mjs`
- 运维/标定文档（附录 C 为形象库与返工台账）：`docs/research/poc/live-2d-video/DEPLOY-RUNBOOK.md`
- 证据归档目录：`docs/research/poc/live-2d-video/`
- 验收直播间：`http://localhost:8000/live/LIVE-SES-9001`（mock 环境即可）

## 总流程（用 TodoWrite 建清单跟踪）

1. 精读被返工形象的源头图，冻结必须保留/必须修改的特征。
2. 用 `integrated_default` MCP 的 `GenerateImage` 并行出候选，自己先用 Read 目检，再用 `computer://` 链接 + `AskUserQuestion` 让用户定稿；不满意就按具体意见出融合版，**用户未定稿前不要生成视频**。
3. 备份被否旧图到 docs，用定稿覆盖 `public/live/avatars/<id>.jpg`，候选中间图先保留到视频验收通过。
4. 用 `GenerateVideo` 以定稿图生成说话循环视频（先输出 `<id>-talk-vN.mp4`，验收后再覆盖正式 `<id>-talk.mp4`）。
5. 在 `avatars.ts` 给 `url` 和 `talkVideoUrl` 同时加/升版本查询串 `?v=YYYYMMDDrN` 破同名缓存，更新 `note`。
6. CDP 真实点击该形象抽帧验收：`aria-pressed`、`engine="video-2d"`、`lipSync="video"`、两帧嘴型不同、形象特征稳定；Read 整屏与嘴部放大帧目检。
7. 归档证据 PNG、更新 Runbook 附录 C（表格行 + 返工修订块）、删除候选与临时目录、跑 tsc + GetDiagnostics。
8. 不主动 git commit；完成后用 `computer://` 交付视频与证据链接，请用户最终看动态效果。

## 阶段 1：源头特征冻结

- 用 Read 打开该 preset 当前 `url` 对应的磁盘文件；若是 robot 返工，同时 Read 它依据的 `host-00X` 原图（照片组原图也在 avatars 目录）。
- 列出三类特征并在后续所有提示词中保持同一口径：
  - **必须保留**：如发色（深巧克力棕而非浅焦糖）、偏分位置、卷度（宽松大 S 卷而非细密小卷）、服装款式、背景色调。
  - **必须修正**：用户点名的缺陷（如 V 形尖下巴 → 圆润短下巴、土味西装 → 礼服、耳麦黑块 → 去掉）。
  - **合规项**：生成图右下角服务自带的「AI生成」水印必须保留；直播间「AI 虚拟主播」徽标与弹幕 AI 标注不撤。真人肖像（如 host-004）商用授权风险要在交付时再次提示。

## 阶段 2：候选生成与图文定稿（关键，避免视频返工）

- **只能**用 MCP 工具 `run_mcp` → `server_name="integrated_default"` → `GenerateImage`：
  - 参数 `prompt`（英文长提示词，模板见 [references/prompts.md](references/prompts.md)）、`path` 为**不含扩展名**的绝对路径、`image_size="square"`（成品自动加 `.jpg`，1920×1920）。
  - 禁止用终端直接 GET `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?...`：只会拿到 CDN 缓存的 2025-09-12「image is generating」占位 JPEG（`X-Cache-Lookup: Cache Hit`）。
- **能力边界（2026-12-28 v3 实测）**：`GenerateImage` 是纯文生图，工具 schema 没有参考图/图生图/强度参数，不要伪造参数。`GenerateVideo` 虽支持 `image_paths` 多图参考，但把**真人照片**（如 `host-001.png`）作为参考（即使声明「只参考眼睛」）或直接对真人照片图生视频，会被后端拒绝 `code=2001 video security check failed`（反深度伪造管控）；**禁止用裁剪眼部条带、拆分素材等方式规避审核**。需要真人原五官时，合规路径是先确认肖像授权，再走本地离线模型（Wav2Lip/眼部替换/高清人工精修），或让用户在纯 AI 通道的多个强化候选里选定近似方案。
- **本地像素移植慎用**：用 sharp 把低清原图五官贴到 1920 形象上时，先按瞳距算缩放比（实测约 2.9×）；源五官若只有约 50–60px，放大后必然发虚，原图暗部/妆影会变成黑眼圈或脏晕，椭圆羽化只能缓解接缝、救不回分辨率与光影差异。移植结果必须 Read 放大自检，不合格直接放弃，不要塞进候选让用户将就。
- 候选文件直接生成到 avatars 目录，命名 `<id>-cand-a.jpg`、`<id>-final.jpg`、`<id>-final2.jpg`、`<id>-final3a.jpg` 等；每轮可并行 2–3 张（同一消息多个 run_mcp 调用）。
- 每张图生成后**必须自己先用 Read 打开目检**，不把未检的图发给用户。重点查：脸型/下巴是否符合、发型分缝与卷度、耳朵解剖与耳麦、首饰、服装质感、有无多余圈卷/飞丝/畸形。
- 向用户展示时用 `computer:///` 绝对链接（正斜杠）+ 简短差异说明，并用 `AskUserQuestion` 给出 2–4 个互斥选项，推荐项 label 加「(推荐)」；选项放不下的细节写在问题正文前的回复里。用户可选「其他」写具体融合意见（如「2 的发型 + 1 的圆下巴」），据此再生成融合版，不要让用户在不满意的候选里硬选。
- 耳朵/耳麦经验：AI 耳麦在放大后高频渲染成畸形黑块、耳廓被挤尖。**默认方案是完全去掉耳麦、裸露正常耳朵**（合规由水印 + UI 角标承担）；只有用户明确要设备感时才生成「小巧耳挂式」版本，并在提示词里限制尺寸与结构。
- 静态定稿信号：用户明确选定某一版（或说「可以/按这个」）。记录定稿文件绝对路径。

## 阶段 3：覆盖正式静态资产

PowerShell 5（不要用 `&&`，用 `;` 分隔）：

```powershell
$avatars = "d:\studying\Carpfamily\SOFBiz\medusa\apps\storefront\public\live\avatars"
$docs = "d:\studying\Carpfamily\SOFBiz\docs\research\poc\live-2d-video"
# 1) 被否旧版留档（仅当旧资产存在且用户否定）
Copy-Item "$avatars\<id>.jpg" "$docs\<id>-v1-rejected.jpg" -Force
# 2) 定稿覆盖正式文件（jpg/png 按实际扩展名）
Copy-Item "$avatars\<定稿文件名>.jpg" "$avatars\<id>.jpg" -Force
```

- 若旧版已被多次替换，留档名按版本递增（`<id>-vN-rejected.jpg`），不要覆盖更早证据。
- 候选/中间文件本阶段**先不删**，等视频 CDP 验收通过后统一用 DeleteFile 清理（删除进回收站可恢复）。

## 阶段 4：图生说话循环视频

- 用 `run_mcp` → `integrated_default` → `GenerateVideo`，先读工具描述符 `c:\Users\巨明\.trae-cn\mcps\s_SOFBiz-137e3c90\solo_agent\integrated_default\tools\GenerateVideo.json` 核对参数。
- 固定参数：`image_paths=["<正式 <id>.jpg 绝对路径>"]`、`file_path="<avatars>\\<id>-talk-v2"`（**无扩展名**，客户端自动加 `.mp4`）、`resolution="720p"`、`ratio="1:1"`、`duration=5`。
- 提示词用 [references/prompts.md](references/prompts.md) 的视频模板，显式以 `<图片1>` 为唯一基准并复述本轮冻结的脸型/发型/耳朵/服装红线，要求固定镜头、小幅说话动作、首尾可循环、无声音/字幕/新增文字。
- 生成成功后覆盖正式视频：

```powershell
Move-Item "<avatars>\<id>-talk-v2.mp4" "<avatars>\<id>-talk.mp4" -Force
```

- 视频生成工具返回「用户会自行评审质量，不要主动反复优化/重生成」：遵守——只做阶段 5/6 的接入与 CDP 技术验收；除非验收失败（无法播放/形象漂移/嘴不动）或用户看完要求调整，否则不要自行重烧视频。

## 阶段 5：接入形象库并破缓存

编辑 `medusa/apps/storefront/src/lib/live/avatars.ts` 对应 preset：

- `url` 与 `talkVideoUrl` **同时**加或升版本查询串：`/live/avatars/<id>.jpg?v=YYYYMMDDrN`、`/live/avatars/<id>-talk.mp4?v=YYYYMMDDrN`（同日多次返工时 `r1→r2`）。同名替换不加 query 会被浏览器/CDP 缓存命中，CDP 与用户都可能看到旧素材。
- 视频模式下 `anchor` 保留原值即可（videoSrc 渲染不使用锚点），`lipSync` 保持 `false`（矢量嘴已对精致原唇弃用，嘴部由视频承载）。
- 更新 `note`：写明返工日期、被否原因、定稿形象要点、视频版本与已知偏差。
- 不要改 `id`，否则切换条、`data-avatar-preset`、mock/配置引用会断。

## 阶段 6：CDP 实机验收（必须拿到运行时证据）

1. 确认 dev server：`netstat -ano | findstr ":8000"`。若没有监听，在 `medusa/apps/storefront` 目录后台启动 mock 服务（PowerShell）：
   `$env:OFBIZ_LIVE_MOCK="true"; $env:NEXT_PUBLIC_LIVE_MOCK="true"; npm.cmd run dev`（用 Shell 的 `run_in_background`），等端口 LISTENING。
2. 运行脚本（Node 路径前缀必加；URL 整体放在引号内，`&` 只能出现在引号字符串中）：

```powershell
$env:Path = "C:\Users\巨明\.workbuddy\binaries\node\versions\22.23.4-6;" + $env:Path
node "docs\research\poc\live-2d-video\calibrate-avatar.mjs" `
  "http://localhost:8000/live/LIVE-SES-9001" `
  "$env:LOCALAPPDATA\Temp\<id>-vN\<id>-vN.png" `
  '[data-avatar-preset="<id>"]'
```

脚本内置 Edge headless（调试端口 9333），等待约 9s + 点击后 2.2s，输出 `EVAL` JSON、整屏 PNG 与 `<名>-mouth1.png`、`<名>-mouth2.png`（3× 嘴部裁剪，间隔约 1.4s）。
3. 判定标准（全部满足才算通过）：
   - `pressed` 中目标 id 为 `"true"`，其余为 `"false"`；`canvasCount:1`。
   - 第二次采样 `s2.engine === "video-2d"` 且 `lipSync === "video"`、canvas 物理缓冲约 `640×720`（DPR 超采样）。
   - **首次 `s1` 常为 `photo-2d`**：视频尚未 `loadeddata` 时按设计回退静态海报。不要判失败，**原样重跑一次**（第二次走缓存）即可看到 `video-2d`。全新替换的同名 mp4（新文件、Edge 全新临时 profile）首次运行可能 s1/s2 都是 `photo-2d`，属于加载/解码窗口不足，再跑 1–2 次即可。
   - 用 Read 打开整屏与两张 mouth 帧：两帧嘴型必须明显不同（证明在播），脸型/发型/耳朵/礼服/水印与定稿一致，无畸形、无「两张嘴」。返工眼部时额外放大确认眼型/眼线在视频帧中没有被模型淡化或漂移。
4. 若视频持续停在 `photo-2d`：检查 query 版本是否生效、mp4 是否能直接通过 `http://localhost:8000/live/avatars/<id>-talk.mp4?v=...` 访问（`Invoke-WebRequest -Method Head` 应 200、`video/mp4`、大小约 2.6–3.2MB）、文件大小是否正常，必要时重跑或重新生成。
5. CDP 脚本自身排障（2026-12-28 v3 实测）：
   - 刚编辑过 `avatars.ts` 就跑，可能赶上 Next 热更新重编译，报 `Execution context was destroyed` 且 `CLICK => NOT_FOUND`；先用 `Invoke-WebRequest` 确认直播间 URL 返回 200、编译稳定，再重跑。
   - 报 `CDP endpoint not ready` 多为上一次 headless Edge 异常退出后 9333 端口残留 `TIME_WAIT`（`netstat -ano | findstr :9333` 无 LISTENING 即正常），等待约 8s 重跑；必要时用 `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'"` 按 CommandLine 匹配 `edge-cdp-` 或 `remote-debugging-port=9333` 只清理这些临时实例，**不要杀用户正常 Edge**。
   - 脚本崩溃不会执行末尾清理；每次运行使用独立 `mkdtemp` profile，正常成功运行会自行 `edge.kill()`。

## 阶段 7：归档、文档与收尾

1. 证据复制到 docs 并统一命名：
   - 整屏：`docs/research/poc/live-2d-video/<id>-vN-gallery-YYYYMMDD.png`
   - 嘴帧：`<id>-vN-mouth1-YYYYMMDD.png`、`<id>-vN-mouth2-YYYYMMDD.png`
2. 更新 `DEPLOY-RUNBOOK.md` 附录 C：
   - 修改形象表中该 id 行（形象描述、素材列注明版本 query、口型列写「说话视频循环」）；若该组风格说明变化（如 robot-001 脱离统一科技风），同步改组引导句。
   - 在「落地结果」块后追加一条 `> **<id> 返工 vN（日期，用户逐轮图文定稿）**` 修订块：被否原因、候选与融合轮次、定稿特征、备份路径、视频参数与大小、缓存版本、CDP 证据（engine/lipSync/帧差异/证据文件名）、已知偏差与局限。
3. 用 DeleteFile 删除 avatars 目录下全部候选/中间图（cand/final/final2/final3* 等）；临时目录 `%LOCALAPPDATA%\Temp\<id>-vN` 可永久删除。确认 avatars 目录只剩正式 `<id>.jpg` 与 `<id>-talk.mp4`（以及其他形象资产）。
4. 类型与诊断：
   - cwd `medusa/apps/storefront`：`node node_modules\typescript\bin\tsc --noEmit -p tsconfig.json`，输出 `TSC_EXIT=0`（用 `$LASTEXITCODE` 打印）。
   - 对 `avatars.ts` 调 GetDiagnostics，应为 0。
5. 最终回复用 `computer:///` 交付视频、定稿图、整屏证据链接与直播间 URL；说明已知小偏差（如图生视频动态中脸型略收窄）与「氛围级循环对口型、非逐音素同步」的固有局限；提示改动未提交 git。

## 环境与红线速查

- Windows + PowerShell 5：禁 `&&`、禁 bash 语法；Node 用上述 `.workbuddy` 路径前缀；`npm` 用 `npm.cmd`。
- 本机无 ffmpeg 且不要安装/寻找：抽帧验收完全依赖 CDP 脚本对 canvas 截图。
- 生图/生视频只能走宿主 MCP `integrated_default`；不要用终端 GET 文生图 URL。
- 直播相关后端实体/REST 前缀等契约（CarpaiLive*、`/rest/carpai/live`）不在本 skill 范围；本流程只动 storefront 展示层、public 资产与 docs。
- 素材合规：保留「AI生成」水印与直播间 AI 标识；特定真人肖像商用前必须取得授权，默认优先使用原创 robot 组。
- 不创建 README/CHANGELOG 等额外文档；除 `SKILL.md` 与 `references/prompts.md` 外不新增 skill 文件，流程性内容一律回写既有 Runbook。
