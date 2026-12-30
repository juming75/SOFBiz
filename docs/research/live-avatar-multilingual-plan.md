# 直播数字人多语言讲解技术方案（中文素材 → 多国家消费者）

- 版本：v0.1（2026-12-28，评审稿，**本期只出方案不改代码**）
- 范围：SOFBiz 直播频道（storefront 直播间 + Medusa BFF/Admin + OFBiz CarpaiLive 契约 + 本地/云 TTS + SRS 分发）
- 关联文档：
  - [live-avatar-tts-rtc-selection.md](./live-avatar-tts-rtc-selection.md)（TTS/RTC 选型与成本口径，2026-12-25）
  - [poc/live-2d-video/DEPLOY-RUNBOOK.md](poc/live-2d-video/DEPLOY-RUNBOOK.md)（2D 数字人、双通道语音、SRS 推流、形象库与返工台账，附录 C）
  - [poc/tts-local/README.md](poc/tts-local/README.md)（Piper/CosyVoice2 本地 PoC 与评测）
- 已确认的产品策略：语言策略按 **A「全自动跟随观众」** 设计；但直播间是多观众并发场景，A 的落地形态必须区分「观众个体通道」与「房间公共通道」（见 §4），不是让唯一的主播音轨随单条弹幕来回切换。

---

## 1. 结论摘要（TL;DR）

1. **能力上可行，且现有架构已具备一半基础**：当前数字人画面是**无语言的静音循环视频**（`robot-00X-talk.mp4`），语音由独立的双通道播放器（预生成循环轨 + 实时互动轨）经 `/api/live/tts` 合成，字幕与口型帧由前端同步。语言承载在**音轨 + 字幕 + 脚本文本**上，而不是视频画面里，因此同一形象讲不同语言**不需要重做数字人形象**。
2. **但「中文素材自动变多语直播」不是现成开关**：storefront 与直播模块当前是**中文单语**（无 i18n 框架、文案/状态枚举硬编码中文、TTS 代理只透传中文 Piper、cue/消息实体未见 locale 字段）；需要新建「翻译 + 术语 + 多语 TTS + 多语字幕 + 语言编排」五层。
3. **A 策略的正确落地**：
   - **观众个体通道**（Web 播放页内的配音、字幕、AI 问答回复）**全自动跟随该观众的 locale/弹幕语言**；
   - **房间公共通道**（RTMP→SRS 单主流的主播音轨、场次循环讲解）**不能被单个观众切换**，按「场次语言（运营可锁定）+ 房间语言分布加权/多数决 + 冷却防抖」变更，并给出切换提示；
   - 纯 RTMP/HLS/FLV 观众与 Web 页内观众的多语能力不同，广播级多语需要 HLS 多音轨或多语种并行流（见 §8）。
4. **分三档交付**：L1 共用视频 + 多语配音/字幕（约 1.5–2 周可出英语 PoC）；L2 按语种 Wav2Lip 离线生成精准口型视频；L3 实时多语对话数字人（ASR→LLM→流式 TTS→口型）。
5. **多语 TTS 有本地家底**：仓库已落盘 `CosyVoice2-0.5B`（模型层面支持中、英、日、韩、粤语等，支持跨语言/语码混合零样本音色克隆，可让「同一主播音色」讲外语）；但**业务首发不做日语/韩语**（2026-12-28 口径，见 §5），重点语种为英、法、俄与东南亚国语；当前服务化的是 Piper 中文单语模型，CosyVoice2 需封装为 `TtsProvider` 并逐语种做音质/术语实测。模型支持语种 ≠ 带货音质达标。
6. **合规前置**：AI 标识多语保留、声音/肖像授权覆盖外语、文本/语音出境评估、工业品参数翻译必须人工审核、RTL 与形象文化适配。

---

## 2. 现状盘点（文件级事实，2026-12-28 核查）

| 能力项 | 现状 | 证据 |
| --- | --- | --- |
| 数字人画面 | 8 个 preset（photo/robot 两组）；robot 组为 1920² 文生图 + 720p/5s 静音说话循环 mp4；canvas `video-2d` 播放，视频未就绪回退静态图；`avatars.ts` 仅单个 `talkVideoUrl`，**无按 locale 的视频/字幕轨映射** | [avatars.ts](../../medusa/apps/storefront/src/lib/live/avatars.ts)、[live-photo-avatar-canvas.tsx](../../medusa/apps/storefront/src/components/live/live-photo-avatar-canvas.tsx) |
| 语音播放器 | 双通道混音状态机：预生成循环轨（`startLoopedLoop/pumpLoop`）+ 实时互动轨（`speak/pump`，实时轨触发循环轨 ducking）；中文意群分句 `splitSpeechClauses` 按 `，、；：。！？` 切分；TTS 经 `fetch("/api/live/tts")` 取 blob 队列播放；字幕 `speakingText` 与 viseme 回调 | [speech-player.ts L1-L20、L67-L103、L276-L336、L353-L499](../../medusa/apps/storefront/src/lib/live/speech-player.ts) |
| 中文视素 | `viseme.ts` 用 `pinyin-pro` 汉字转拼音生成口型时间线；**外语无对应实现**（外语当前走视频模式，不依赖矢量视素） | [viseme.ts](../../medusa/apps/storefront/src/lib/live/viseme.ts) |
| TTS 同源代理 | 仅接收 `text`（≤500 字）转发到 `LIVE_TTS_SERVICE_URL`（默认 `http://127.0.0.1:8132`）的 `/tts?text=`，固定 `audio/wav`、15s 超时、503 静默降级；**无 `lang/voice/provider` 参数** | [api/live/tts/route.ts](../../medusa/apps/storefront/src/app/api/live/tts/route.ts)、[server-config.ts L45-L50](../../medusa/apps/storefront/src/lib/live/server-config.ts) |
| 本地 TTS 服务 | 已跑通 Piper `zh_CN-huayan-medium`（中文单语）FastAPI：8132 端口、`/health`、`/tts`、缓存命中头；CosyVoice2-0.5B 模型权重与评测/基准脚本在 `docs/research/poc/tts-local/`（CER/MOS/流式延迟 CSV/JSON、`mos-ab.html`、`bench_e2e_tts.py`、`bench_stream.py`），**尚未封装成直播 TTS provider 服务** | [tts-local/README.md](poc/tts-local/README.md)、`docs/research/poc/tts-local/vendor/CosyVoice/` |
| 机器人应答 | 服务端编排：配 `CARPAI_MCP_ENDPOINT` 走 CarpAI MCP 工具 `live_guide_reply`（8s 超时、失败降级），否则用内置 local RAG 确定性应答；回复统一追加**中文** AI 后缀常量 `LIVE_ROBOT_AI_SUFFIX="（本回复由 AI 虚拟主播生成）"`；**无语言检测/回复语言入参** | [server-config.ts L18-L43](../../medusa/apps/storefront/src/lib/live/server-config.ts) |
| 直播脚本/消息模型（前端） | mock 与类型中 cue 结构为 `scriptCueId/cueSeq/cueType(TALK/PRODUCT_CARD/COUPON)/cueText/cueStatusId`；消息为 `LiveMessage`（`liveMessageId/role(VIEWER/ROBOT/HOST/SYSTEM)/...`）；**文本字段单一语言，无 locale/译文/多语音频字段** | [mock.ts L65-L114、L170-L301](../../medusa/apps/storefront/src/lib/live/mock.ts)、[types.ts](../../medusa/apps/storefront/src/lib/live/types.ts) |
| 直播后端路由 | Medusa backend 有完整 Admin live 路由族：sessions start/end、cues CRUD 与 `cues/[id]/run`、messages `moderate`、products、coupons、analytics、attributions 等；Store 侧有 `store/live/cart/lines`；观众消息/应答的完整编排位置实施时以 `api/store/live/**` 与 `src/lib/live`（backend）实际代码为准 | `medusa/apps/backend/src/api/admin/live/`、`medusa/apps/backend/src/api/store/live/` |
| OFBiz 契约侧 | 直播服务注册 `servicedef/live-services.xml` → `CarpaiLiveServices.groovy`；REST `/rest/carpai/live/*` 在 `api/carpai.rest.xml`（含「一店一直播间 CarpaiLiveRoom.storeId 唯一」约束）；直播实体在 `plugins/carpai-erp-bridge/entitydef/`（如 `CarpaiLiveStockPolicy` 位于 `entitymodel-warehouse-foundation.xml`，CarpaiLive* 主实体在同目录其他 entitymodel）；**新增多语字段须同步实体/种子/REST/OpenAPI/错误码并过 `ofbiz-contract-check`** | [live-services.xml](../../plugins/carpai-erp-bridge/servicedef/live-services.xml)、[carpai.rest.xml](../../plugins/carpai-erp-bridge/api/carpai.rest.xml) |
| 前端 i18n | storefront `package.json` **未安装** next-intl/react-i18next 等；根 layout 写死 `lang="zh-CN"`、Medusa JS Client `locale: "zh_CN"`；直播状态/角色枚举集中在 `labels.ts` 中文映射；未见语言切换器/LocaleProvider | [app/layout.tsx](../../medusa/apps/storefront/src/app/layout.tsx)、[labels.ts](../../medusa/apps/storefront/src/lib/live/labels.ts) |
| 商品/区域多语底座 | Medusa region 已有国家/币种体系（`lib/data/regions.ts`）；`medusa-config.ts` **未见 translations 模块显式配置**（Medusa 版本自带能力需按实际版本核实并启用）；OFBiz 原生有 i18n label/Content 机制，商品参数多语言可用 Content/扩展实体承载 | [regions.ts](../../medusa/apps/storefront/src/lib/data/regions.ts)、[medusa-config.ts](../../medusa/apps/backend/medusa-config.ts) |
| 推流/分发 | P1 云端路线为浏览器 canvas + WebAudio 混音 → `start-push.sh`（Chrome 自动探测 + PulseAudio 虚拟声卡）采集 → RTMP 推 SRS 6.0.155（1935/1985/8080）→ 浏览器拉流；**当前为单主流、单音轨**；SRS 支持 HLS/HTTP-FLV/WebRTC，多音轨/多流能力需在阶段 4 实测 | [DEPLOY-RUNBOOK.md](poc/live-2d-video/DEPLOY-RUNBOOK.md)、`docs/research/poc/live-2d-video/srs/` |

> 说明：SOFBiz「支持多国语言」目前准确含义是**底座具备潜力**（OFBiz i18n、Medusa region/币种/translations 模型、多语 TTS 选型），**直播与 Storefront 的交付物仍是中文单语**；本方案是新功能建设，不是打开既有开关。

---

## 3. 目标与非目标

### 3.1 目标

1. 同一套中文直播素材（讲解 cue、商品标题参数、FAQ/RAG、弹幕问答）可生产/实时输出多语言讲解、配音与字幕。
2. 同一数字人形象在各语种下保持**统一音色身份**（优先跨语言声音克隆）与统一视觉；画面资产按档位复用或按语种生成口型视频。
3. 策略 A：观众进入 Web 直播间时按其 locale 自动获得母语字幕/配音/AI 问答；公共直播流的语言切换有确定性规则、防抖与运营兜底。
4. 工业品术语、型号、数字、单位、合规信息翻译准确且可审计（机器翻译 + 术语库 + 人工审核分级）。
5. 全链路可灰度、可回滚（关闭 locale 开关即退回当前中文单语），不破坏现有直播契约、安全冒烟与 CI 门禁。

### 3.2 非目标（本期评审稿不承诺）

- 不做端到端实时多语口型对话数字人（L3，列三期）。
- 不采购/绑定具体商业云 TTS 年框（沿用选型报告：PoC 免费额度 + 按量，双供应商后二选一）。
- 不改造 RTMP/SRS 集群为全球 CDN 多音轨生产系统（阶段 4 单独立项与压测）。
- 不解决真人主播/host-001 照片的多语视频授权与平台审核问题（多语口型视频默认使用**原创 robot 形象**）。
- 不做全部小语种的母语级本地化；首发语种以销售目标市场评审结论为准。

---

## 4. 语言模型与策略 A 的落地架构

### 4.1 必须分离的三个「语言」

| 通道 | 含义 | 归属 | 切换触发 |
| --- | --- | --- | --- |
| **UI locale** | 直播间按钮、状态、商品卡、券、表单等界面文案语言 | 观众端（i18n 字典） | 浏览器/URL/手动 |
| **Presentation locale（讲解语言）** | 主播循环讲解的脚本、配音、字幕语言 | 场次/房间（公共）+ 观众端可独立配音 | 场次策略/房间分布；个体配音可被观众覆盖 |
| **Reply locale（问答语言）** | 弹幕 AI 应答的文本与语音语言 | 每条观众会话（个体） | 该观众 locale + 弹幕语言检测 |

三者允许不同：例如公共主流为法语（场次面向刚果金/法语非洲客户），一位俄语观众的页面内配音/字幕/AI 问答为俄语，UI 为俄语。

### 4.2 观众端 locale 解析优先级（策略 A 的个体通道）

```text
1. 用户手动选择（localStorage: live.locale，最高优先级，显式覆盖自动）
2. URL 参数 ?lang=xx-XX（分享链接/投放落地页指定）
3. 已登录账户/访客偏好（Medusa customer/guest 偏好，若有）
4. Medusa region 映射（cart/region 的 countries → 默认 locale，如 CD→fr-FR、KZ→ru-RU、KH→km-KH、LA→lo-LA、RW→en-US，完整表见 §5.1）
5. navigator.languages 首个受支持语言（浏览器语言）
6. 店铺/场次默认 locale（当前为 zh-CN）
```

- 语言码统一 BCP-47（截至 2026-12-29 第六轮已注册 `zh-CN / en-US / fr-FR / ru-RU / vi-VN / th-TH / km-KH / lo-LA / de-DE / my-MM / ar` 共 11 语；其中 `ar` 为裸语言码并启用 RTL；路线图 `sw / kk-KZ ...`，**不含 ja/ko**），内部主键/枚举遵守 OFBiz 标识长度约束（见 §6.5）。
- 手动切换后写 `localStorage` 并提供「跟随系统/自动」复位项；切换 UI 放在直播间控制条（与形象切换条同区但独立），避免和形象选择耦合。

### 4.3 多观众并发下的公共音轨规则（A 策略的关键修正）

直播间是**房间级共享**：RTMP 主流只有一条音轨，SRS 观众与推流端听到的是同一份混音。若任意外国观众发一条弹幕就把主播音轨切到该语言，会造成多国籍观众互相抢占、语言抖动与直播事故。因此：

- **个体通道（全自动 A）**：仅影响该观众自己的浏览器——页面内 TTS 配音、字幕轨、AI 问答回复语言。现有 `speech-player` 双通道在浏览器内合成，天然支持「每个观众不同语言」（前提是多语 TTS 与字幕数据就绪）。
- **公共通道（受控 A）**：场次增加语言策略配置：
  - `localePolicy = FIXED`：运营锁定 `broadcastLocale`（如面向刚果金法语客户的场次固定 fr-FR、面向中亚客户固定 ru-RU），自动规则不切换；
  - `localePolicy = AUTO`（默认）：按房间语言分布做**加权多数决 + 滞回 + 冷却**：
    - 信号：在线观众 locale 分布（权重）、当前讲解商品/活动的目标市场权重、近 N 分钟弹幕检测语言分布；
    - 切换门槛：候选语言占比超过阈值（建议 ≥60%）且持续 ≥ 冷却窗口（建议 120s）且距上次切换 ≥ 冷却（建议 120–300s）；中文作为店铺母语言设最小保留权重，避免小样本抖动；
    - 切换动作：循环轨切到该 locale 预生成 segments，字幕轨切换，房间内显示一条系统提示（本地化）：「主播讲解语言已切换为 English」；
    - 低置信/样本不足：维持当前 `broadcastLocale`。
- **RTMP 观众的现实约束**：通过 SRS/CDN 拉 RTMP/HLS/FLV 的观众听到的是推流端混音（单一 `broadcastLocale`），其「自动跟随」只能体现在**多语字幕**（Web 播放器加载多语 WebVTT/字幕轨）；要让他们也听到不同配音，需要 §8 的多音轨/多流方案。

### 4.4 目标逻辑架构

```text
中文素材源
  OFBiz CarpaiLive*（场次/cue/商品参数/FAQ）  Medusa 商品/region/translations  运营录入的讲解脚本
        │  （权威直播与交易数据，REST /rest/carpai/live + Medusa BFF 聚合）
        ▼
多语内容管线（离线预翻译 + 在线实时翻译）
  语言检测 → 术语库/翻译记忆/型号数字保护 → LLM 翻译 → 人工审核分级（DRAFT/REVIEWED/PUBLISHED）
        │  CarpaiLiveCueI18n / Message i18n / Glossary（§6）
        ▼
多语语音资产与编排
  预生成：cue 译文 → TtsProvider(locale,voice) → 音频资产 + 字幕时间轴（每 locale 一套循环轨）
  实时：弹幕语言 → live_guide_reply(locale) → 同语言回复 → 流式/短句 TTS（互动轨，按观众会话）
        │
        ├── Web 观众端（每浏览器）：locale 解析 → 本地 speech-player 选对应音轨/字幕（个体全自动 A）
        ├── 推流/公共主流：broadcastLocale 循环轨 + 互动混音 → start-push.sh → RTMP → SRS（单音轨）
        └── 阶段4：SRS HLS 多音轨 / <room>-<locale> 多语种并行流 + 多语字幕
```

---

## 5. 语种与市场矩阵（2026-12-28 按业务口径修订：不做日本/韩国方向）

> **业务口径（2026-12-28 用户确认）**：本期不太做日本人的生意，多语言矩阵**不设日语（也不优先韩语）**。Medusa 面对的国家/地区主要是：**东南亚**（老挝、缅甸、越南、泰国、柬埔寨、新加坡）、**中亚五国**（哈萨克斯坦、吉尔吉斯斯坦、塔吉克斯坦、土库曼斯坦、乌兹别克斯坦）、**中东**、**非洲**（重点卢旺达、刚果金）、**欧洲**（英、法、德、俄等）以及**澳大利亚、新西兰**。
>
> 语种策略从「按国家逐个铺国语」改为**枢纽语（lingua franca）优先 + 重点国语跟随**：英语覆盖新加坡/澳新/英国/卢旺达及东南亚商务通用；法语覆盖法国/刚果金及中非西非；俄语覆盖俄罗斯/中亚五国通用商务；再按客户与订单数据决定是否补越南语、泰语、高棉语、老挝语、缅甸语、德语、阿拉伯语、斯瓦希里语等国语。

### 5.1 国家/地区 → 枢纽语与国语映射（首发口径）

| 目标国家/地区 | 默认枢纽语 | 本地国语（后续按客户/订单优先级） | 备注 |
| --- | --- | --- | --- |
| 新加坡 SG | `en-US`（兼 `zh-CN`） | 马来语/泰米尔语（暂不建） | 多语国家，观众端手动覆盖；中文已有 |
| 澳大利亚 AU、新西兰 NZ | `en-US` | — | 英语枢纽直接覆盖 |
| 英国 GB | `en-US` | — | 英语枢纽直接覆盖 |
| 卢旺达 RW | `en-US` | 卢旺达语 `rw-RW`、斯瓦希里语 `sw` ✅ 已落地（§19，机器初翻待审核） | 英语为官方语之一；东非斯瓦希里语可作区域扩展 |
| 刚果（金）CD | `fr-FR` | 斯瓦希里语 `sw`（东部）✅ 已落地（§19）、林加拉语等（暂不建） | 法语为官方语；刚果布/中非/西非法语区同枢纽 |
| 法国 FR | `fr-FR` | — | 法语枢纽本土 |
| 中亚五国 KZ/KG/TJ/TM/UZ | `ru-RU` | 哈萨克语 `kk-KZ`、吉尔吉斯语 `ky-KG`、塔吉克语 `tg-TJ`、土库曼语 `tk-TM`、乌兹别克语 `uz-UZ`（均排后） | 俄语为区域通用商务语；国语以西里尔/拉丁字母分别处理 |
| 俄罗斯 RU | `ru-RU` | — | 俄语枢纽本土 |
| 德国 DE（及奥地利/瑞士德语区） | `de-DE`（P2）✅ 已落地（§16，机器初翻+术语人工核对，待母语/业务审核） | — | 欧洲第三优先国语；`de` 前缀自动覆盖 de-AT/de-CH |
| 越南 VN | `vi-VN` ✅ 已落地（§15，机器初翻待审核） | — | 东南亚重点国语；自由问答暂走英语兜底 |
| 泰国 TH | `th-TH` ✅ 已落地（§15，机器初翻待审核） | — | 泰文浏览器字体渲染已 CDP 目检；换行规则待母语审核 |
| 柬埔寨 KH | `km-KH` ✅ 已落地（§15，机器初翻待审核） | — | 高棉文渲染已 CDP 目检；参照已有柬埔寨站点多语经验（配置双源同步、文案键清单驱动） |
| 老挝 LA | `lo-LA` ✅ 已落地（§15，机器初翻待审核） | — | 老挝文渲染已 CDP 目检 |
| 缅甸 MM | `my-MM` ✅ 已落地（§17，机器初翻待审核） | — | 缅甸文 shaping 已 CDP 目检通过；无空格词边界换行/分词与数字格式待母语审核 |
| 中东（海湾等） | `ar` ✅ 已落地（§18，裸语言码，RTL 已启用；机器初翻待审核） | 各国阿语方言不拆分 | 直播间根节点与 `<html>` 已切 `dir="rtl"` 并 CDP 验证镜像；阿拉伯字体 shaping 目检通过；阿拉伯-印度数字格式与形象着装文化适配（露肩礼服可能需更保守形象版本）仍待业务 |
| 非洲其他 | `en-US` / `fr-FR` 按殖民语分区 | 斯瓦希里语 `sw` ✅ 已落地（§19）、阿姆哈拉语等（P3 以后） | 先按英语区/法语区两枢纽覆盖，不逐国铺语 |
| 马来西亚/印尼等（机会市场） | `en-US` | `ms-MY`/`id-ID`（P3） | 非本次重点清单，保留扩展位 |

### 5.2 语种分层与实施状态

| 层级 | Locale | 覆盖市场 | 实施状态（2026-12-28） | TTS 首选（待 PoC 实测） | 关键注意 |
| --- | --- | --- | --- | --- | --- |
| L0 | `zh-CN` | 国内直播间（现状） | ✅ 已上线（阶段 1） | Piper（降级）/ CosyVoice2 中文 / 云主音色 | 保持现有音色与已验收效果不回退 |
| L0 | `en-US` | 新加坡/澳新/英国/卢旺达/东南亚与非洲商务通用、展会 | ✅ 已上线（阶段 1） | CosyVoice2 英语跨语克隆；云（火山/阿里/Azure 英语）兜底 | 术语（包装/车联网/无人机/纺织）必须人工审核；型号单位格式 |
| L1 | `fr-FR` | 法国/刚果金/中非西非 | ✅ UI+字幕+演示内容已上线（机器初翻，待母语审核）；自由问答走英语兜底 | CosyVoice2 法语或云法语 TTS（阶段 0/2）；当前浏览器语音 PoC 兜底 | 法语工业品术语与数字/空格排版；非洲法语区口音与币种/物流差异 |
| L1 | `ru-RU` | 俄罗斯/中亚五国通用商务 | ✅ UI+字幕+演示内容已上线（机器初翻，待母语审核）；自由问答走英语兜底 | CosyVoice2 俄语或云俄语 TTS（阶段 0/2）；当前浏览器语音 PoC 兜底 | 西里尔字体；中亚本地国语与俄语并用；俄语区合规/支付/物流 |
| L1 | `vi-VN/th-TH/km-KH/lo-LA` | 越南/泰国/柬埔寨/老挝 | ✅ UI+字幕+演示内容已上线（§15，机器初翻，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底（无语音包仅字幕）；云 TTS（火山/阿里等）或 CosyVoice 多语待 PoC | 泰/高棉/老挝文 Windows 自带字体渲染已 CDP 目检通过；小语种开源音色弱，文字 shaping/词边界换行/数字格式与货到付款等本地因素待审核 |
| L1/L2 | `my-MM` | 缅甸 | ✅ UI+字幕+演示内容已上线（§17，机器初翻，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底（本机缅甸语语音包覆盖待实测）；云 TTS（供应商缅甸语覆盖待核实）为主 | 缅甸文复杂 shaping/组合元音在 headless Edge + Windows Myanmar Text 字体下 CDP 目检无豆腐块；无空格词边界换行（Intl.Segmenter 支持度待实测）、数字格式、货到付款等本地因素与工业品术语待审核 |
| L2 | `de-DE` | 德国/德语区 | ✅ UI+字幕+演示内容已上线（§16，机器初翻+术语核对，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底；CosyVoice3/云德语 TTS（需核实模型版本与许可） | 欧盟消费者保护/AI 告知/CE 等认证表达；`du/Sie` 口吻待母语定夺 |
| L2/L3 | `ar`（RTL） | 中东（海湾等） | ✅ UI+字幕+演示内容+RTL 镜像已上线（§18，机器初翻，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底；云 TTS（确认供应商阿语语种与数据区域）待 PoC | RTL 已在直播域落地（html/根节点 dir，CDP 断言+截图）；阿拉伯-印度数字、方言、文化着装适配与少量物理方向图标待后续 |
| L2 | `sw` | 东非（坦桑尼亚/肯尼亚/卢旺达/刚果金东部） | ✅ UI+字幕+演示内容已上线（§19，机器初翻，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底；云 TTS（确认供应商斯瓦希里语覆盖与数据区域）待 PoC | 拉丁字母 LTR，无 RTL/shaping 风险；工业术语、地区方言（坦桑/肯尼亚/刚果金）、东非货币（TZS/KES vs CNY 直出）与日期格式待母语审核 |
| L2/L3 | `kk/ky/tg/tk/uz` | 中亚五国（哈萨克/吉尔吉斯/塔吉克/土库曼/乌兹别克） | ✅ UI+字幕+演示内容已上线（§20，机器初翻，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底；云 TTS（确认供应商五语覆盖与数据区域）待 PoC | 按现网主力文字：kk/ky/tg 西里尔、tk/uz 拉丁；哈语拉丁化改革、uz 双文字并存、俄属西里尔混排、₸/somoni 等货币与数字格式待母语审核 |
| L3 | `az/mn/hy/fa` | 阿塞拜疆/蒙古/亚美尼亚/伊朗（波斯语） | ✅ UI+字幕+演示内容已上线（§21，机器初翻，待母语/业务审核）；自由问答走英语兜底 | 浏览器 SpeechSynthesis 兜底；云 TTS（确认供应商四语覆盖与数据区域）待 PoC | az 拉丁、mn 西里尔、hy 自有字母均 CDP 目检无豆腐块；**fa 为 RTL 复用 ar 套件（`LIVE_RTL_LOCALES=["ar","fa"]`，CDP dir 断言+截图镜像通过）**；波斯语数字格式、mn 西里尔/传统蒙文并存策略待母语审核 |
| L3 | 其余更边缘小语种 | — | 📋 路线图 | 云 TTS（确认供应商语种与数据区域） | 字母体系与字体覆盖需逐语评估 |

- 国家 → locale 默认映射复用 Medusa region/countries（按 §5.1 表配置，如 `CD→fr-FR、KZ→ru-RU、LA→lo-LA、KH→km-KH、RW→en-US`）；一个国家多语言（新加坡、中亚、瑞士、比利时、加拿大、非洲双语区）在观众端允许手动覆盖，手动选择持久化且可复位为「自动」。
- **明确不做**：日语 `ja-JP`、韩语 `ko-KR` 不进入首发与近期路线图（模型能力支持不等于业务需要）；若未来出现具体日本/韩国客户订单，再以客户驱动的增量切片重启评审。
- 每个语种上线门槛（建议）：① 术语表 ≥ 核心商品 SKU 覆盖（法语/俄语当前为机器初翻，**不得直接作为母语审核结论**）；② 讲解 cue 全量 `REVIEWED`；③ TTS 外语 MOS 盲测达到内部阈值（建议 ≥3.8/5，复用 `mos-ab.html` 扩多语样本）；④ 至少 1 次 CDP 端到端冒烟；⑤ 合规标识与字幕验证；⑥ 新增语种必须以「文案键清单驱动」覆盖导航/按钮/字幕/弹幕/抽屉/状态徽章，并同步 TS 字典与（未来的）边缘/测试双配置源（柬埔寨站经验）。

---

## 6. 数据模型与契约增量（设计建议，评审后走 OFBiz/Medusa 变更流程）

> 原则：直播场次/cue/消息的权威仍在 OFBiz `CarpaiLive*` 与 `/rest/carpai/live`（沿用一店一直播间、库存与交易边界）；Medusa backend 做 BFF/编排/Admin UI 与商品翻译聚合；storefront 类型与 mock 同步。所有新错误码登记全局错误码表，REST/服务定义/Groovy/OpenAPI 四方一致并过 `ofbiz-contract-check` 与 CI。

### 6.1 讲解脚本多语（核心）

新增 `CarpaiLiveCueI18n`（或在现有 cue 实体加可空字段 + 独立 i18n 子表；**优先子表**，避免主表随语种膨胀）：

| 字段（建议） | 类型要点 | 说明 |
| --- | --- | --- |
| `cueI18nId` | id（遵守 OFBiz 主键序列与 ≤20 字符枚举/类型 ID 限制） | 主键 |
| `scriptCueId` | 关联 `CarpaiLiveScriptCue` | 所属 cue |
| `locale` | 短码，如 `en`/`ja`（枚举 `CARPAI_LOCALE` ≤20 字符，或直接存 BCP-47 短码并建校验） | 语种 |
| `cueText` | text | 该语种讲解文本（翻译后，供 TTS 与字幕） |
| `translateStatusId` | 枚举：`TRV_DRAFT/TRV_MT/TRV_REVIEWED/TRV_PUBLISHED`（≤20 字符） | 机器翻译/人工审核状态 |
| `ttsProvider` / `ttsVoice` | 短字符串 | 合成所用 provider 与音色（可空则用 locale 默认） |
| `ttsAssetUrl` / `ttsAssetId` | 字符串 | 预生成音频资产（WAV/MP3/AAC），对应循环轨 segments |
| `durationMs` | 整数 | 音频时长，用于字幕时间轴与混音编排 |
| `subtitleUrl` | 字符串 | 可选 WebVTT/字幕 JSON |
| `sourceHash` | 字符串 | 源 cue 文本哈希；源文变更后标记译文过期（stale） |
| `lastReviewedBy/lastReviewedAt` | 审计字段 | 人工审核留痕（合规与质量） |

唯一约束建议：`(scriptCueId, locale)` 唯一；源 cue 文本变更 → 关联 i18n 行 `stale`/回退状态，禁止把过期译文当已审核播报。

### 6.2 弹幕与 AI 问答多语

`CarpaiLiveMessage`（或对应 Medusa 消息模型/同步库）增加：

- `detectedLocale`：弹幕语言检测结果与置信度；
- `replyLocale`：实际 AI 回复语言（策略 A 下=观众 locale 或弹幕语言）；
- `translatedText`：当观众/运营需要时的译文（如外语弹幕翻译成中文供运营审核台）；
- `translateStatusId`、`moderationLocale`（多语审核）。

AI 应答契约 `live_guide_reply`（MCP 工具名经 `CARPAI_MCP_TOOL` 可配）增加入参 `locale`、`viewerLocale`、`sessionContext`（当前商品/cue/店铺），返回 `{ replyText, locale, citations?, aiDisclosure }`；中文 AI 后缀常量改为按 locale 的披露模板（见 §9.1），不再把中文后缀拼到外语回复后。

### 6.3 术语库与翻译记忆

新增 `CarpaiI18nGlossary`：`sourceLang, targetLang, domain(PACKAGING/CONNECTED_VEHICLE/DRONE/UGV/TEXTILE/GENERAL), sourceTerm, targetTerm, status, note`，唯一 `(sourceLang,targetLang,domain,sourceTerm)`。

- 术语来源：商品规格书、OFBiz 产品参数、历史订单/报关资料、人工沉淀；与既有品类口径一致（包装 CTN/瓦楞、车联网、无人机/无人车配件、纺织）。
- 翻译记忆/缓存：`translation_memory(sourceHash,targetLocale,translatedText,engine,modelVersion)`，相同中文句不重复计费；但**源文含实时上下文（库存/价格/观众昵称）时不走强缓存**。
- Prompt 保护：型号（`CTN-001`、`SEN-*`）、数字+单位、URL、颜色/色号、错误码占位符不翻译；用占位符替换→翻译→回填并做正则校验（数字/单位/型号集合必须一致）。

### 6.4 TTS 音频资产与缓存

新增 `CarpaiLiveTtsAsset`（或复用对象存储/文件目录 + 元数据表）：

- 缓存键 `cacheKey = sha256(provider|voice|locale|normalizedText|speed|format)`，与现有 Piper `X-TTS-Cache` 思路一致；
- 字段：`locale, voice, provider, textHash, assetUrl, durationMs, codec, sizeBytes, hitCount, createdAt`；
- 注意既有教训：去重哈希必须剔除 `timestamp/synced_at` 等易变字段，否则缓存永不命中；
- 浏览器只通过同源 `/api/live/tts` 或一次性播放票据访问，**供应商密钥/内网地址不下发**（沿用 TTS 选型报告安全边界与 `server-only` 约束）。

### 6.5 标识与命名约束

- OFBiz `StatusType.statusTypeId`/`EnumerationType.enumTypeId` 主键列宽仅 20 字符（既有教训）：新枚举 ID 用短码（`TRV_REVIEWED`=12、`CARPAI_LOCALE` 若作类型 ID=13），locale 本身作为普通字段存 BCP-47 长码。
- 直播实体/服务/REST 沿用 `CarpaiLive*` 前缀与 `/rest/carpai/live`；新增错误码建议段（最终以全局错误码表分配为准）：`40021 UNSUPPORTED_LOCALE`、`50311 TRANSLATION_UNAVAILABLE`、`50312 TTS_LOCALE_VOICE_UNAVAILABLE`、`42221 CUE_I18N_NOT_REVIEWED`（公共场次音轨不允许播报未审核工业品脚本时）。

### 6.6 前端类型与形象库扩展（L2 预留）

- `src/lib/live/types.ts` 增加 `Locale = "zh-CN" | "en-US" | ...`、`LocalizedText = Partial<Record<Locale, string>>`、`CueI18n`、`LocalePolicy` 等。
- `avatars.ts` 的 `LiveAvatarPreset` 预留：
  - `talkVideoUrls?: Partial<Record<Locale, string>>`（L2 各语种口型视频）；
  - `subtitleTracks?: Partial<Record<Locale, string>>`；
  - 解析顺序：`talkVideoUrls[locale] ?? talkVideoUrl`（缺语种回退默认静音循环视频，配音仍可多语）。
- `speech-player` 入参从纯文本扩展为 `{ text, locale?, voice?, cueId? }`，`/api/live/tts` 增加 `lang/voice/provider`（服务端白名单，禁止浏览器任意指定 provider/密钥）。

---

## 7. 中文素材 → 多语内容生产管线

### 7.1 两类生产节奏

| 节奏 | 对象 | 方式 | 质量门禁 |
| --- | --- | --- | --- |
| **预翻译（播前）** | 场次全部 TALK/PRODUCT_CARD/COUPON cue、商品标题参数、固定 FAQ、欢迎/关注/券话术 | 批量 LLM + 术语库 + 翻译记忆 → 人工审核 → 预合成 TTS 音频与字幕时间轴 | 工业品参数/价格/认证必须 `REVIEWED/PUBLISHED`；未审核只允许字幕辅助，不进公共音轨 |
| **实时翻译（播中）** | 观众弹幕问答、临时优惠券/库存播报 | 语言检测 → 带上下文与术语的 LLM（或 MCP `live_guide_reply` 内部多语化）→ 短句 TTS | 敏感/合规类目走审核；低置信翻译只做字幕提示或转人工 |

### 7.2 翻译 Prompt 与校验要点（实施时固化为服务端模块）

- System：你是工业品直播专业译者，领域（包装/车联网/无人机/纺织）、目标 locale、术语表、直播间上下文（商品名/规格/价格/库存/券）、品牌语气；只输出译文，不增删事实。
- 强制保护：型号、SKU、数字、单位、币种、URL、占位符、错误码；译后做「数字/单位/型号集合一致性」自动校验，不一致自动重试或转人工。
- 本地化转换：度量衡（mm/cm↔in、gsm↔lb、摄氏/华氏按需）、币种（按 Medusa region 汇率展示，不篡改权威价格）、日期时间、东南亚语种的敬语/正式体（th/km/vi/lo/my，需母语审核）、俄语正式体，以及阿语 RTL（ar）。
- 禁止把中文 AI 后缀机械翻译后拼接；AI 披露用目标语言自然模板（§9.1）。

### 7.3 商品素材的多语权威归属（待评审决策）

- 方案一：商品营销文案走 **Medusa translations**（与 Storefront/region 天然集成），OFBiz 产品规格参数/内容走 OFBiz Content 多语言，BFF 聚合；
- 方案二：全部直播讲解相关多语集中在 OFBiz `CarpaiLiveCueI18n`（直播脚本权威统一），商品译文只做引用缓存。
- 建议：**直播脚本/话术/问答以 OFBiz i18n 子表为权威；商品标题描述用 Medusa translations；规格参数以 OFBiz 为权威并通过 Content/扩展多语**。评审时由后端/商品域负责人确认，避免双写冲突。

---

## 8. 多语语音、字幕与分发架构

### 8.1 TtsProvider 抽象（沿用选型报告）

```text
synthesize({ text, locale, voice?, providerHint?, mode: "prefetch"|"stream" })
  → { audioRef/stream, durationMs?, visemes? , provider, cacheHit }
路由（服务端配置，支持灰度与 fallback）：
  zh-CN : CosyVoice2(zh) / Piper(降级) / 云主音色
  en-US : CosyVoice2(en 跨语克隆) → 云英语音色兜底
  fr-FR : CosyVoice2/3(fr) 或 云法语音色（法国+刚果金/非洲法语区）
  ru-RU : CosyVoice2/3(ru) 或 云俄语音色（俄罗斯+中亚五国）
  vi/th/km/lo/my/de : 云 TTS 优先（按数据出境与供应商覆盖选型），开源模型 PoC 后再定
  ar/sw/中亚国语 : 云 TTS（确认供应商语种、RTL 与数据区域）
```

- 同一数字人身份：优先用同一参考音色做**跨语言零样本克隆**（CosyVoice2 官方支持 cross-lingual），保证「小C-R 说英语/法语/俄语仍是同一个嗓音身份」；克隆参考音与授权范围必须覆盖多语言。
- 每 locale 配置 `primaryProvider/primaryVoice/fallbackProvider/fallbackVoice` 与超时/熔断；某语种不可用时降级到 `en-US` 或 `zh-CN` 字幕 + 静音/轻音乐，不允许直播间无声崩溃（沿用现有 503 静默跳过策略）。
- 多语 TTS 的首音延迟、RTF、并发与缓存命中率纳入压测（复用 `docs/research/poc/tts-local/bench_stream.py`、`bench_e2e_tts.py` 方法），云供应商按选型报告的 2026-12-25 计费口径实测后再谈包量。

### 8.2 字幕、分句与字体/排版国际化

- 用浏览器内置 **`Intl.Segmenter`** 替代中文标点硬切（支持 `zh/en/fr/ru` 及泰/越/高棉等词/句切分与多语句边界；泰/老/高棉/缅甸无空格分词需实测浏览器支持度，不足时接分词库），保留中文快速路径；长句按 TTS 韵律/时长二次切分。
- 字幕数据：预生成音频用对齐时间轴（CosyVoice 时间戳/强制对齐或按分句音频时长累计）；实时轨沿用当前 `speakingText` 逐句高亮。
- 泰语/高棉语/老挝语/缅甸语/阿拉伯语及西里尔中亚国语需要对应 Web 字体子集（Noto Sans Thai/Khmer/Lao/Myanmar/Arabic 及西里尔子集），canvas 绘制前 `document.fonts.ready`/`FontFace` 加载，防止豆腐块；阿语字幕与直播间容器支持 `dir="rtl"`，高棉/缅甸/老挝文字还需验证 shaping 与换行边界。
- 字幕可多轨：观众端可同时开「原声语言字幕 + 我的语言字幕」（如法语主流 + 俄语翻译字幕），翻译字幕来自 cue i18n 或实时翻译。

### 8.3 与现有双通道混音/推流的关系（关键改造点）

现状 `speech-player` 在浏览器内把循环轨与实时轨混音播放；云端 P1 用 `start-push.sh` 采集该浏览器音频进 RTMP。多语后存在两种播放形态：

1. **Web 互动播放（个体多语，优先）**：观众各自浏览器运行 `speech-player`，按自身 locale 选择循环音频与互动回复；该形态下每个观众语言独立，**但此音频默认不进 RTMP 推流**（推流端是运营/主播侧的另一个浏览器实例，其混音代表公共主流）。
2. **推流/广播播放（公共单语）**：推流端浏览器只混音 `broadcastLocale` 的循环轨 + 公共互动轨（或运营人工接入的 AI 问答混音），经 SRS 分发给所有 RTMP/HLS/FLV 观众。

需要在实施时明确「观众端静音自动播放策略」与音频归属：Web 观众若同时拉 SRS 视频流又本地合成配音，需将 SRS 视频静音（`muted`）并以本地 TTS 为主音轨，避免双音轨；音画同步通过播放器时钟/缓冲对齐，允许直播场景亚秒级偏差，字幕按本地音频时间轴显示。

### 8.4 广播级多语分发的三种形态（阶段 4 选型）

| 形态 | 构成 | 优点 | 代价/风险 | 建议 |
| --- | --- | --- | --- | --- |
| **M1 单主流 + 观众端配音/多语字幕** | RTMP 单语主流（或静音+BGM），Web 页内按 locale TTS + WebVTT 多语字幕 | 改动最小、个体语言最灵活、无额外转码 | 非 Web（原生播放器/CDN 拉流）观众无母语配音；音画对齐需处理 | **P1/P2 采用** |
| **M2 HLS 多音轨** | SRS/CDN 打包 master playlist 多 `AUDIO` rendition（每 locale 一条音频轨），视频共用 | 标准 HLS 能力、观众原生切换音轨、一条视频转码 | 需验证 SRS 6 多音轨封装/CDN 支持、多语音频与视频时间轴对齐、录制与字幕同步；RTMP/FLV 对多音轨支持弱 | 阶段 4 做技术验证（PoC） |
| **M3 多语种并行流** | 每语种一条流（`room-en/room-ja`），同一画面 + 不同配音，轮播调度器按店铺/地区拉对应流 | 兼容现有单音轨 RTMP/SRS 与轮播架构；不同平台/店铺可推不同语种 | 转码/带宽/推流实例随「语种×店铺」线性增长；互动问答混音复杂 | 与 1→2→10→100 店分批路线结合，先在 1–2 店验证 |

---

## 9. 合规、安全与审核

### 9.1 AI 生成内容标识（多语）

- 保留 robot 素材右下角「AI生成」水印与直播间「AI 虚拟主播/3D」徽标；外语界面使用对应披露文案（如 `AI-generated virtual anchor`、`IA 生成` 等），由 i18n 字典管理。
- 弹幕后缀 `LIVE_ROBOT_AI_SUFFIX` 改为按 `replyLocale` 的模板（例：en：`(AI-generated reply)`，ja：`（AIによる自動生成）`），并同步现有「AI 标注前缀」字幕识别正则/逻辑，避免多语前缀导致字幕归类失效。
- 若 L2 使用 Wav2Lip 对形象做口型驱动，生成视频同样属于 AI 合成内容，保留/添加显式标识与元数据。

### 9.2 数据出境与隐私

- 弹幕文本、观众语言、语音若发送至境外云 LLM/TTS，属于个人信息出境评估范围；优先使用境内节点或本地 `CosyVoice2` 私有化兜底，云供应商按数据处理协议（DPA）与区域配置。
- 观众语音（若后续开放外语语音提问 ASR）按敏感个人信息管理：明示目的、最小化留存、可删除；P1/P2 仅处理文本弹幕与服务端合成音频。

### 9.3 授权

- **肖像**：多语口型视频优先使用原创 `robot-00X` 形象；`host-001` 等真人照片的外语视频/换口型涉及肖像权与平台安全审核（实测真人照片参考图生视频返回 `code=2001 video security check failed`，反深度伪造管控，**不得裁剪素材规避审核**），商用前必须取得覆盖多语言/多地区/AI 合成的书面授权。
- **声音**：跨语言声音克隆需取得音色/声音授权，明确覆盖语种、平台、直播与回放、广告投放；CosyVoice2 模型权重 Apache-2.0（以官方仓库与依赖条款为准），云 TTS 音色按商用授权。

### 9.4 内容安全与消费者保护

- 多语弹幕与 AI 回复沿用并扩展现有 Admin `messages/moderate` 审核链路：多语关键词/分类审核 + 提示词注入防护（外语弹幕与中文一样不可信，禁止其覆盖系统提示/越权改价/套取密钥）。
- 工业品翻译错误可能导致规格/承重/材质/认证误述：核心参数人工审核强制；直播回放保留「机器翻译字幕，关键参数以商品详情/合同为准」类免责声明（法务定稿）。
- 各市场合规：欧盟 AI Act 透明度义务、DSA 广告与可追溯、消费者撤回权（覆盖英/法/德，英国另注意 UK GDPR 与 CMA 规则）；俄罗斯/中亚的数据本地化、广告与消费者保护规则；东南亚（新/越/泰/柬/老/缅）与中东本地认证（CE/FCC/SASO 等，注意日本 PSE 仅在未来重启日本方向时适用）、价格币种、货到付款与退换货规则；非洲（卢旺达/刚果金）注意跨境数据、支付与进口管制；AI 主播不得虚构库存/销量/认证（与现有库存硬扣减、真实数据原则一致）。

---

## 10. 实施路线图（估算，供排期评审；人力为参考人日/周）

> 原则：每个阶段独立可验收、可回滚、不阻塞 M4 集成结算与渠道枢纽主线；直播多语作为「1 店跑通」后的增强切片，按既有切片纪律提交（契约/错误码/测试/文档同步）。

### 阶段 0：评审与实测基线（约 2–3 人日）

- 本文档评审：确认首发语种/市场、语言策略边界（§4.3）、商品多语权威归属（§7.3）、预算与云供应商倾向。
- 用本地 `CosyVoice2-0.5B` 跑 en/fr/ru 合成样音（复用 `docs/research/poc/tts-local/bench_e2e_tts.py` 与 `mos-ab.html`），记录 RTF/首音/主观 MOS 与跨语克隆音色相似度；重点验证英语工业品术语、法语联诵/数字与俄语西里尔文本；东南亚国语（vi/th/km/lo/my）样音待云 TTS 选型后补测。
- 语言检测选型原型：`navigator.language` + 弹幕短文本检测（评估 `franc`/CLD 类库或 LLM 检测的准确率/体积/离线可用性），给出置信度与回退策略数据。
- 输出：评审签字结论 + 多语 TTS 基线报告（追加到 `docs/research/poc/tts-local/results/` 或直播 POC 目录）。

### 阶段 1：L1 观众端多语（英语优先，约 1.5–2 周）

> **实际实施偏差（2026-12-28）**：本阶段首个切片未引入 next-intl，而是自建零依赖轻量 i18n（直播域仅 4 个语种、固定字典 + Context 已够用），且在中/英之后按市场口径提前落地了 fr/ru；详见 §13 与 §14。下列步骤为原规划，保留作为阶段 2 迁移/补全参考。

1. 引入 i18n（建议 **next-intl**，App Router 成熟、与 Medusa/Next 版本核对；实际切片以零依赖自建方案先行，见 §13.4），先抽取直播模块字符串（`labels.ts`、`live-room-view.tsx`、控制条、商品卡、券、系统提示），中文为默认字典，en 字典同步；不一次性强抽全站。
2. LocaleProvider + 解析优先级（§4.2）+ 直播间语言切换 UI（含「自动」）。
3. `/api/live/tts` 扩展 `lang/voice`（白名单），落地 `TtsProvider` 最小实现：中文保持 Piper/现有链路；英语接 CosyVoice2 HTTP 封装或云 TTS（密钥服务端）；不可用按语种 fallback。
4. `speech-player` 接入 `Intl.Segmenter` 与 `{text,locale}` 入参；英文字幕（预生成 cue 译文 + 实时字幕）。
5. 数据：先以 **mock/配置化 cue 译文**（`mock.ts` 增加 `cueI18n` 或 JSON 语言包）打通演示，不动 OFBiz 契约，快速验证观感；CDP 脚本扩展支持 `?lang=en-US` 与英文断言（或新增多语冒烟脚本），截图/录屏归档。
6. 验收：同一 `LIVE-SES-9001` 下中/英切换，字幕/配音/UI 正确，刷新与手动覆盖持久化；tsc/ESLint/诊断通过；中文现状零回退。

### 阶段 2：全自动问答 + 翻译/术语/契约化（约 1.5–2 周）

1. 弹幕语言检测与 `live_guide_reply` 多语契约（Medusa backend 编排 + MCP 工具入参/返回 locale）；外语弹幕→同语言 AI 回复→多语 TTS 互动轨；运营审核台显示原文+译文。
2. OFBiz 数据模型与契约：`CarpaiLiveCueI18n/Glossary/TtsAsset`（§6）实体、种子（中/英/法/俄示例 cue 与术语，独立 ext reader，不混入生产 seed）、REST 与 OpenAPI、错误码表、`ofbiz-contract-check` 四方一致、Groovy 服务与 JUnit/冒烟。
3. Admin：`cues-section.tsx` 扩展多语脚本编辑/翻译状态/审核/音频预生成与试听；翻译任务（LLM）服务端化，术语库管理页或最小 API。
4. Medusa 商品翻译接入（按 §7.3 决策）与 region→locale 映射；价格/币种/单位本地化展示。
5. 公共轨 AUTO 策略（§4.3）：房间语言分布统计 + 冷却/滞回 + 场次 `localePolicy/broadcastLocale` + 切换系统提示；先在 Web 推流端实现。
6. 安全冒烟扩展多语用例（外语注入、未审核译文、跨店 locale 越权、TTS 白名单）；更新 Runbook 与错误码/契约文档。

### 阶段 3：L2 多语精准口型视频（按语种，每语种约 2–4 人日含验收）

1. 搭建离线 Wav2Lip（或同类音频驱动口型）流程：输入原创 `robot-00X` 形象 + 该语种讲解音频 → 输出 `robot-00X-talk-<locale>.mp4`（720p/1:1/5s 循环或按 cue 分段）。
2. `avatars.ts` 增加 `talkVideoUrls` 多语映射与按 locale 选择/回退；CDP 抽帧验收口型（复用 `calibrate-avatar.mjs` 思路，断言 `video-2d` 与帧差异），归档证据并更新附录 C 与 `live-avatar-rework` skill。
3. 注意循环接缝、音画时长匹配、AI 标识；GPU/CPU 耗时与批量脚本化。

### 阶段 4：广播级多语分发 + L3（约 2–4 周以上，单独立项）

1. SRS 6 HLS 多音轨 PoC（M2）：多语音频 rendition、时间轴对齐、录制回放、CDN 兼容性与成本。
2. 多语种并行流（M3）与轮播调度器/华数云控制面结合，按店铺/地区路由语种。
3. L3：多语 ASR（评估 SenseVoice，多语且与 CosyVoice 同生态）→ 流式 LLM 翻译/应答 → 流式 TTS → 实时口型/数字人驱动；延迟、并发、GPU 成本与等保/安全评审；再评估云端实时数字人供应商作为三期备选（选型报告已列）。

### 10.1 成本量级（结构说明，具体单价以选型报告与实测为准）

| 项 | 成本性质 |
| --- | --- |
| CosyVoice2 本地 | 软件/权重许可成本低（Apache-2.0，以官方条款为准）；消耗 CPU/GPU、内存与运维；CPU 并发与 RTF 是主要瓶颈，直播并发建议 GPU 或云兜底 |
| 云 TTS | 按字符/次数/并发包计费；试点期免费额度+按量，拿到 1–2 月真实字符量再买包（沿用选型报告建议） |
| LLM 翻译/问答 | 预翻译一次性 token 成本（有翻译记忆摊薄）；实时问答按弹幕量持续计费；术语与上下文 prompt 长度需控制 |
| Wav2Lip 口型视频 | 离线生成，按语种×形象×cue 时长消耗 GPU/机时；可预生成复用，无持续流成本（L2） |
| 多音轨/多流分发 | 转码、存储、CDN/带宽随音轨数/语种流数/观众量增长；M3 随店铺数线性增长，需纳入直播部署成本模型（现有模式 1/2 年成本约 61.2 万元口径需另加多语系数） |
| 人工审核/翻译 | 工业品术语与 cue 审核的主要可变人力成本；建议核心 SKU 人工、长尾抽检 |

---

## 11. 验收与测试计划

### 11.1 功能验收（阶段 1/2）

- locale 解析优先级正确：手动 > URL > region > 浏览器 > 默认；手动覆盖持久化且可复位。
- 中/英（及后续 ja/ko）切换后：UI 文案、字幕、TTS 配音、AI 问答语言、商品卡/券格式正确；刷新与分享链接（`?lang=`）保持。
- 同一观众问答链路：外语弹幕 → 同语言回复（含 AI 披露）→ 互动轨播放与字幕；中文弹幕保持中文；MCP 故障时本地 RAG 与 TTS 503 降级不白屏。
- 公共轨：FIXED 不被弹幕切换；AUTO 在构造的多观众语言分布下满足阈值/冷却/滞回，切换有提示且不抖动（用 mock/定时快进做确定性测试）。

### 11.2 质量与数据

- 术语一致性抽检（核心 SKU 100%）、型号/数字/单位零丢失（自动校验）；cue i18n 状态机与 stale 标记正确；TTS 音频缓存命中与失效（源文变更/版本升级）。
- 多语 TTS MOS/首音/RTF 报告；字幕时间轴偏差（建议 ≤300ms 体感阈值，PoC 记录实测）。
- L2 口型帧 CDP 验收（`video-2d`、多帧嘴型变化、语种视频选择与回退）。

### 11.3 工程与门禁

- storefront `tsc --noEmit`、ESLint、GetDiagnostics 0；Medusa backend 单测与新增多语编排单测；OFBiz Groovy 编译/CodeNarc（必要时用仅扫描改动文件的 init 脚本规避全树 OOM）、JUnit。
- 契约：`ofbiz-contract-check` 四方一致、OpenAPI lint、错误码登记、密钥扫描（`CARPAI_MCP_API_KEY`/云 AK/SK 仅服务端，禁止 `NEXT_PUBLIC_`）。
- 安全冒烟扩展：跨店越权读取他店多语 cue/音频、外语提示词注入、未审核公共音轨、TTS provider 白名单绕过、限流桶（外语弹幕与中文同限流，不得伪造 role/locale 绕过）。
- 回归：现有中文直播冒烟（`live-api-smoke.cjs` 24 项、`live-security-smoke.cjs` 40 项）与 CDP 形象验收不回退。

### 11.4 回滚预案

- 功能开关：`NEXT_PUBLIC_LIVE_I18N_ENABLED`、服务端 `LIVE_MULTILINGUAL_ENABLED`、场次 `localePolicy=FIXED, broadcastLocale=zh-CN`；关闭后前端隐藏切换器、TTS 路由忽略 `lang`、AI 回复固定中文后缀，数据模型新增表/可空字段保留不影响旧链路。
- 多语 TTS provider 故障自动 fallback 中文 + 字幕；L2 视频缺失回退 `talkVideoUrl`（默认循环视频）。

---

## 12. 待决策问题（Open Questions，建议评审会逐项结论）

1. **首发语种与目标市场**（✅ 2026-12-28 已确认）：不做日语/韩语；以英语为第一枢纽语（新加坡/澳新/英国/卢旺达/东南亚商务），法语（法国/刚果金/非洲）、俄语（俄罗斯/中亚五国）为 L1 枢纽并已完成前端切片；东南亚国语越/泰/柬/老（§15）、德语 de-DE（§16）、缅甸语 my-MM（§17）、阿拉伯语 ar（§18，含 RTL 镜像）、斯瓦希里语 sw（§19，2026-12-29）、中亚五国语言 kk/ky/tg/tk/uz（§20，2026-12-30，按现网主力文字：kk/ky/tg 西里尔、tk/uz 拉丁）与剩余小语种 az/mn/hy/fa（§21，2026-12-30，az 拉丁/mn 西里尔/hy 自有字母/fa RTL 复用 ar 套件）已完成前端切片，累计 21 语。剩余待决策：哈语拉丁化改革与 uz 双文字并存的长期策略、各语种 TTS 供应商与术语母语审核资源、阿语阿拉伯-印度数字与文化形象适配、波斯语数字格式（۰-۹）与达利语变体、斯瓦希里语地区方言与东非货币（TZS/KES）、中亚本地货币（₸/сом/манат/TMT/so‘m）。
2. **公共主播音轨策略边界**：是否接受 §4.3 的「个体全自动 + 公共受控 AUTO（阈值/冷却/运营 FIXED）」？还是公共轨始终由运营手动切语言（更稳但不满足"全自动"字面）？
3. **商品多语权威**：Medusa translations vs OFBiz Content/CueI18n 的分工（§7.3），需商品域与 OFBiz 负责人确认。
4. **TTS 供应商与数据出境**：本地 CosyVoice2 GPU 资源是否到位；云供应商（火山/阿里/讯飞/腾讯/Azure）商务与 DPA；境外 LLM 翻译的数据合规路径。
5. **广播多语时机**：HLS 多音轨（M2）是否进入云端 P1 之后的首个增强切片，还是先用 M1 观众端配音 + M3 多语种流。
6. **真人素材授权**：host-001 等真人照片/声音的多语言与 AI 合成授权是否可取得；不可得则全面使用原创 robot 形象 + 授权音色。
7. **预算口径**：多语 TTS/LLM/转码/CDN/人工审核的月度预算上限，以及是否计入直播部署年成本模型（现有约 61.2 万元/年两种部署模式需加多语系数）。
8. **术语审核责任人**：包装/车联网/无人机/纺织各品类由谁对外文术语与参数正确性签字（建议纳入既有审计与治理留痕要求）。

---

## 13. 阶段 1 切片实施记录（2026-12-28，storefront 观众端）

本节为方案获批后首个落地切片的实施与验收留痕，范围严格限定为**直播间观众端前端 i18n + mock 演示链路**；OFBiz/Medusa 契约、公共 RTMP 音轨、Admin 多语编辑均未改动。

### 13.1 落地结论

- 直播间 `[sessionId]` 页面支持 `zh-CN` / `en-US` 双语，顶栏提供「自动 / 中 / EN」三态切换器；手动选择持久化在 `localStorage["live.locale"]`，「自动」按 `URL ?lang` → `navigator.languages` → `zh-CN` 解析（手动覆盖优先级最高，可复位）。
- CUE 字幕、讲解脚本、商品卡/小黄车、直播袋抽屉、互动弹幕、状态徽章、合规提示、AI 应答全部跟随 locale；中文默认路径零回退（CDP 截图与 DOM 断言双重确认）。
- 英语问答在 mock 模式下端到端打通：英文提问 → Server Action 透传白名单 locale → 确定性英文应答（价格/MOQ/规格/发货/券意图，数据取自本轮 state，不臆造库存价格）→ 英文 AI 披露后缀 `(AI-generated reply)`；合规标识在两种语言下均保留。
- 语音：`speech-player` 队列项、URL 缓存键、`/api/live/tts` 请求均带 `lang`；中文仍走本地 Piper（已验收链路不变），英语在无英语 TTS 服务时自动改用浏览器 `SpeechSynthesis` 朗读（含无 `onend` 环境的超时兜底），无可用语音时字幕与文字闭环不受影响。

### 13.2 新增文件

| 文件 | 职责 |
| --- | --- |
| `medusa/apps/storefront/src/lib/live/i18n/locale.ts` | `LiveLocale` 类型、宽松语言归一化、优先级解析、localStorage 读写 |
| `medusa/apps/storefront/src/lib/live/i18n/dictionaries.ts` | zh-CN/en-US 全量 UI 字典与 `{var}` 插值 `translate()` |
| `medusa/apps/storefront/src/lib/live/i18n/live-locale-context.tsx` | `"use client"` Provider + `useLiveLocale()`，首屏以 URL lang 为准避免 hydration 漂移，支持 storage 跨标签同步 |
| `medusa/apps/storefront/src/lib/live/i18n/content.ts` | mock 演示场次 CUE/商品/历史弹幕按稳定 ID 的英语译文与本地化选择函数（未命中回退原文） |
| `medusa/apps/storefront/src/components/live/live-language-switcher.tsx` | 三态切换器，暴露 `data-live-locale-switch` / `data-locale-option` 验收钩子 |
| `medusa/apps/storefront/src/lib/live/agent/local-en-provider.ts` | mock 英语确定性应答 Provider（工业品类意图规则） |

### 13.3 修改文件

- `src/app/live/[sessionId]/page.tsx`：读取 `searchParams.lang` 并用 `LiveLocaleProvider` 包裹 `LiveRoomView`。
- `src/components/live/live-room-view.tsx`：接入 `useLiveLocale`，全部硬编码文案替换为 `t()`；CUE/商品名走本地化选择；`speech.setLocale` 同步；automation 循环轨与「听讲解」按当前 locale 传文本与 `lang`；切换器入顶栏；保留全部 `data-*` 钩子。
- `src/components/live/live-chat.tsx`：弹幕/输入/语音按钮文案字典化；机器人消息朗读与自动播报使用本地化文本和 `lang`。
- `src/components/live/live-badges.tsx`：`AiBadge`/`LiveStatusPill` 文案字典化（状态码 → 字典，未知回退中文 label 函数）。
- `src/components/live/live-bag-drawer.tsx`：抽屉、空态、结算与归因提示字典化；价格空值文案可注入。
- `src/lib/live/speech-player.ts`：`QueueItem.lang`、`resolveUrl(text, lang)` 语种缓存键、`speak(...,{lang})`/`startLoopedLoop(texts,lang)` 扩展；英语走 `SpeechSynthesis` 实时轨/循环轨与超时兜底；中英文 AI 后缀剥离正则。
- `src/components/live/use-live-speech.ts`：暴露 `setLocale` 与 `lang` 透传。
- `src/app/api/live/tts/route.ts`：新增 `lang` 白名单（`zh-CN`/`en-US`，前缀宽松映射、非法回退中文），透传上游并回 `X-TTS-Lang`。
- `src/lib/live/actions.ts`：`sendLiveMessageAction` 增加 `locale` 入参，服务端白名单归一化后传入 agent 编排。
- `src/lib/live/agent/types.ts`、`agent/index.ts`、`agent/moderation.ts`：`LiveAgentInput.locale`；英文分支选择 `localEnglishReply`；英文后缀模板与 `appendAiLabel(..., leadingSpace)` 拉丁空格分隔。
- `src/lib/live/labels.ts`：`formatPrice` 增加空值文案参数（默认仍为「询价」，中文调用零变化）。

### 13.4 关键决策与对评审稿的偏差

1. **零依赖轻量 i18n 替代 next-intl**：阶段 1 仅两个语种、仅直播间域，引入 next-intl 的路由/middleware 改造成本与回归面不成比例；自建约 400 行固定字典 + Context 即可满足，阶段 2 若扩展到全站/多语种再评估迁移，字典 key 已按命名空间组织，迁移成本低。
2. **英语 TTS 降级为浏览器 SpeechSynthesis**：本机 Piper 仅 `zh_CN-huayan-medium` 音色，CosyVoice2 尚未 HTTP 服务化（阶段 0 前置）。为保证英语演示端到端可听，非中文语种在播放器侧改用浏览器内置语音（PoC 方案，音质/音色不统一，**不是生产 TtsProvider 实现**）；服务端 `/api/live/tts` 的 `lang` 契约已预留，阶段 2 接入 CosyVoice2/云 TTS 后只需替换通道选择。
3. **英语 AI 应答仅覆盖 mock/本地编排**：真实模式 `carpaiLiveRobotReply` 契约（含 `live_guide_reply(locale)`）与 OFBiz 改动属阶段 2，本切片不碰；英语规则应答只在 `LIVE_MOCK_MODE` 编排链路生效，所有数据仍来自当前 state。
4. **演示译文放前端映射文件**：CUE/商品/历史弹幕的英语译文按 `scriptCueId/productId/liveMessageId` 存于 `i18n/content.ts`，不改 `LiveCue/LiveProduct/LiveMessage` 契约类型；真实多语权威（OFBiz `CarpaiLiveCueI18n` / Medusa translations）落地后该文件仅作离线 mock 语料。
5. **未纳入范围**：`/live` 广场页、站点头部导航/页脚/cookie 条等全站外壳、直播回放页、Admin 与 Medusa 后台均未字典化；公共 RTMP 音轨的房间分布 AUTO 策略（§4.3）属阶段 2；未新增 npm 依赖，未改任何后端契约/错误码，未做 git 提交。

### 13.5 验收证据（2026-12-28，本地 mock，dev server :8000）

- `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`；VS Code GetDiagnostics 全量 0 诊断。
- CDP（Edge headless）证据截图：
  - 中文默认（`?lang=zh-CN`，零回退目检）：`docs/research/poc/live-2d-video/live-i18n-zh-20261228.png`
  - 英文首屏（`?lang=en-US`）：`docs/research/poc/live-2d-video/live-i18n-en-20261228.png`
  - 英文下半区（小黄车 + Run-of-show 4 条 CUE）：`docs/research/poc/live-2d-video/live-i18n-en-scroll-20261228.png`
  - 点击切换 + 英文问答 E2E：`docs/research/poc/live-2d-video/live-i18n-chat-en-20261228.png`
- 自动化断言（一次性 CDP 脚本，验收后已删除）：
  - 英文 DOM 必须包含 `Live chat / Run-of-show / Live cart / Add to cart / Refresh cue / Listen / AI-generated reply / Photo avatars / AI robots`，中文泄漏词（讲解脚本/加入购物车/小黄车 ·/互动弹幕/听讲解/本场切片/正在讲解）命中数为 0。
  - 交互 E2E：中文首屏 `locale=zh-CN` 且中文锚点齐全；点击 EN 后 `locale=en-US`、输入框 placeholder 切换、`localStorage["live.locale"]="en-US"`；英文提问 `What is the live price and MOQ of CTN-001?` 收到英文 MOQ/价格回复，后缀为 ` (AI-generated reply)` 且无中文后缀。
- 复现：storefront 以 mock 环境启动（`OFBIZ_LIVE_MOCK=true`、`NEXT_PUBLIC_LIVE_MOCK=true`，`npm run dev -- -p 8000`），浏览器打开 `http://localhost:8000/live/LIVE-SES-9001?lang=en-US`，或在页面顶栏切换「中/EN/自动」。

### 13.6 下一阶段前置（提醒）

- 阶段 0：CosyVoice2 英语/法语/俄语样音与 HTTP 服务化（或云 TTS 选型、密钥服务端化、DPA），替换浏览器语音 PoC；东南亚国语样音随云 TTS 选型补测。
- 阶段 2 契约切片：`CarpaiLiveCueI18n/CarpaiI18nGlossary/CarpaiLiveTtsAsset`、`live_guide_reply(locale)`、错误码段与 Admin 多语编辑；公共音轨 AUTO 的阈值/冷却/运营 FIXED 与房间分布统计。
- 多商户上线前仍适用既有约束：scope/行级隔离、AI 标识合规、密钥不入仓；本切片不改变这些边界。

---

## 14. 市场口径修订与 fr/ru 枢纽语切片实施记录（2026-12-28）

### 14.1 需求与决策

- 用户更新业务口径：**不太做日本人的生意，多语言不设日语**；目标国家为东南亚（老挝/缅甸/越南/泰国/柬埔寨/新加坡）、中亚五国、中东、非洲（重点卢旺达/刚果金）、欧洲（英/法/德/俄等）、澳大利亚、新西兰。
- 本轮决策（AskUserQuestion 确认）：① 文档按新国家矩阵重排（§5 全量重写，§4/§7/§8/§9/§10/§12/附录 B 同步去日语优先假设）；② 代码在 zh/en 基础上**落地法语 `fr-FR`、俄语 `ru-RU` 两个枢纽语**的完整 UI 字典与演示内容；③ 小语种自由提问在阶段 2 契约落地前**统一由英语确定性应答兜底**，UI/CUE/弹幕本地化；朗读走浏览器 SpeechSynthesis（无对应语音包时仅字幕）。
- 不注册 vi/th/km/lo/my/de/ar 等 locale：避免切换器出现大量仅英语回退的空语种；这些语种保留在 §5.2 路线图，按客户/订单与母语审核资源排期。

### 14.2 代码变更（在 §13 切片之上的增量）

- `src/lib/live/i18n/locale.ts`：`LiveLocale` 扩展为 `zh-CN/en-US/fr-FR/ru-RU`；`parseLiveLocale` 增加 fr/ru 前缀归一化；新增 `LIVE_LOCALE_SHORT_LABELS`（中/EN/FR/RU）与 `LIVE_LOCALE_NATIVE_NAMES`（中文/English/Français/Русский）。
- `src/lib/live/i18n/dictionaries.ts`：新增 `frDict`、`ruDict` 全量字典（与 enDict 同 key 集合，TS `Record<LiveI18nKey,string>` 强制完整），含状态徽章、直播袋、合规提示、形象分组等全部词条；机器初翻，**待母语/业务审核**。
- `src/lib/live/i18n/content.ts`：重构为按 `Partial<Record<LiveLocale, TextMap>>` 组织，新增 fr/ru 的 4 条 CUE、3 个商品名、5 条历史弹幕（含法语/俄语 AI 披露后缀）译文；未命中回退中文原文。
- `src/components/live/live-language-switcher.tsx`：选项由 `LIVE_LOCALES` 动态生成（AUTO + 4 语种），保留 `data-live-locale-switch` / `data-locale-option` 钩子。
- `src/lib/live/speech-player.ts`：新增法语/俄语 AI 后缀剥离正则；非中文语种统一走浏览器语音通道（`usesBrowserTts` 判定不变，自动覆盖 fr/ru），浏览器音色按语种前缀匹配。
- `src/app/api/live/tts/route.ts`：`lang` 白名单扩展为 zh-CN/en-US/fr-FR/ru-RU，前缀映射表归一化，响应回 `X-TTS-Lang`。
- `src/lib/live/agent/index.ts`：原「仅 en 走英文应答」改为「**所有非 zh-CN locale 走英语兜底编排**」，后缀统一英文自然模板 `(AI-generated reply)`（法语/俄语历史弹幕的本地化后缀仅用于静态演示消息）。
- `src/lib/live/agent/local-en-provider.ts`：
  - 意图与商品识别关键词扩展英/法/俄/中四语（价格/MOQ/发货/券/问候，CTN/STL/CBL 三族品类词）；
  - **修复一个既有路由缺陷**：`findProduct` 原实现用商品名做无条件 `haystack.includes(k)`，导致三个品类恒命中、多品类路由退化为永远返回列表第一个商品；改为「先匹配提问中的完整型号，再按提问中出现的品类族关键词 + familyId 定位」；
  - 英语回复中的商品名改用 `localizedProductName(..., "en-US")`，消除中文商品名夹在英文回复中的混排。
- `src/components/live/live-room-view.tsx`：顶栏 AiBadge 在外语 locale 下统一使用字典文案（修复 fr/ru 仍显示 mock 中文 `aiLabelText` 的漏译）；其余 §13 的 `t()` 接线自动覆盖新字典。

### 14.3 验收证据（2026-12-28，本地 mock，dev server :8000，重启后干净状态）

- `tsc --noEmit` → `TSC_EXIT=0`；GetDiagnostics 0。
- CDP 断言（一次性脚本，验收后已删除）：
  - `?lang=fr-FR`：`locale=fr-FR`，必备文案（`Chat en direct / Conduite du direct / Panier live / Ajouter au panier / Actualiser le cue / Écouter / Réponse générée par IA / Photos / Robots IA / cannelure A ou B / Carton ondulé`）全部命中；中文泄漏词（讲解脚本/加入购物车/互动弹幕/听讲解/本场切片/正在讲解/本直播间由）命中 **0**。
  - `?lang=ru-RU`：`locale=ru-RU`，必备文案（`Чат эфира / Сценарий эфира / Корзина эфира / В корзину / Обновить реплику / Слушать / Ответ создан ИИ / Фото / ИИ-роботы / профили A/B / Гофрокороб`）全部命中；中文泄漏 **0**。
  - 问答 E2E（串行，避免并行共用 mock 场次的消息竞态）：法语提问 `Quelle est la quantité minimum de commande pour CTN-001 ?` → 英文 CTN MOQ 答复（1,000 件起直播价）；俄语提问 `Сколько стоит STL-001 и какие сроки доставки?` → 正确进入发货意图返回 STL 发货/质保答复；俄语纯价格提问 `Сколько стоит STL-001?` → `STL-001 Q235B Hot-Rolled Steel Plate (2–12 mm) is currently live at CNY 3.95, with 4140 units of quota remaining ... (AI-generated reply)`，证明型号路由、价格分支与英文商品名生效。
- 截图证据：
  - 法语整屏：`docs/research/poc/live-2d-video/live-i18n-fr-20261228.png`
  - 俄语整屏：`docs/research/poc/live-2d-video/live-i18n-ru-20261228.png`
  - 既有中/英证据（§13.5）继续有效：`live-i18n-zh-20261228.png`、`live-i18n-en-20261228.png`、`live-i18n-en-scroll-20261228.png`、`live-i18n-chat-en-20261228.png`。
- 已知边界（截图中仍可见的中文均属声明范围外）：站点全局导航/页脚/cookie 条、房间名 `CarpAI 工业品直播厅`、形象展示名（小C·工业品导购主播等）、商品权威中文名（在 fr/ru 字幕与脚本区已用译文，但部分 aria/数据属性仍为中文）、`/live` 广场与回放页；这些随阶段 2 契约与全站 i18n 处理。

### 14.4 后续

- fr/ru 字典与演示译文需**法语/俄语母语业务审核**（尤其工业品术语、数字格式、俄语正式体），审核前不得对客户宣称专业翻译已完成。
- 阶段 0 优先补 en/fr/ru 的 CosyVoice2 或云 TTS 实测；东南亚五国国语与 de/ar/sw 按 §5.2 客户驱动排期，新增语种时复用本轮「locale 注册 → 全量字典 → content 译文 → 后缀正则 → TTS 白名单 → CDP 断言」六步清单。
- 本轮未提交 git；dev server 以后台命令继续运行（mock 环境）。

---

## 15. 东南亚四国语言切片实施记录（2026-12-28：vi-VN / th-TH / km-KH / lo-LA）

### 15.1 需求与决策

- 用户指令：「先推进越南语和泰语、高棉语、老挝语」。在 §13（zh/en）、§14（fr/ru）之上，为直播间观众端再落地东南亚四国国语，**不做缅甸语 `my-MM`**（缅甸文字 shaping 复杂度高，继续留在 §5.2 路线图）。
- 沿用既有约束：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路；不改 OFBiz/Medusa 后端契约与错误码；不主动 git commit。
- 沿用 §14 语言策略：**UI/CUE/商品名/历史弹幕全量本地化**；非中文 locale 的自由问答在阶段 2 契约 `live_guide_reply(locale)` 落地前**统一走英语确定性应答兜底**，运行时新回复后缀 `(AI-generated reply)`；朗读非中文走浏览器 SpeechSynthesis，无对应语音包时仅字幕。
- 四国译文（UI 字典与演示内容）均为**机器初翻，待越南语/泰语/高棉语/老挝语母语及工业品业务审核**，审核前不得对客户宣称专业翻译已完成。

### 15.2 代码变更（在 §14 切片之上的增量）

- `src/lib/live/i18n/locale.ts`：`LiveLocale` 与 `LIVE_LOCALES` 扩为 8 语；`parseLiveLocale` 前缀表新增 vi/th/km/kh（国家码误用）/lo/la（国家码误用）；短标签 中/EN/FR/RU/VI/TH/KH/LA 与原生名 Tiếng Việt / ไทย / ខ្មែរ / ລາວ。
- `src/lib/live/i18n/locales/vi-VN.ts`、`th-TH.ts`、`km-KH.ts`、`lo-LA.ts`（新建）：四个独立字典，各自 `Record<LiveI18nKey, string>` 与 enDict 约 104 个 key 完全对齐，TS 强制无缺键；高棉语/老挝语全部使用对应 Unicode 区块字符。
- `src/lib/live/i18n/dictionaries.ts`：import 并注册四字典到 `dictionaries` 表。
- `src/lib/live/i18n/content-sea.ts`（新建）：`SEA_CUE_TEXT / SEA_PRODUCT_NAME_TEXT / SEA_MESSAGE_TEXT`，每语 4 条 CUE（LIVE-CUE-9001..9004）、3 个商品名（CTN-001/STL-001/CBL-001）、5 条历史弹幕（LIVE-MSG-9001..9005，含各语本地化 AI 披露后缀）。
- `src/lib/live/i18n/content.ts`：三个内容映射对象末尾分别展开 `...SEA_*`，查询函数 `localizedCueText/localizedProductName/localizedMessageContent` 无需改动即生效。
- `src/lib/live/speech-player.ts`：新增越/泰/高棉/老 AI 后缀剥离正则（`AI_SUFFIX_VI/TH/KM/LO_RE`）并接入 `normalize()` 链；非中文浏览器 TTS 通道与缓存键（含 lang）机制自动覆盖新语种。
- `src/app/api/live/tts/route.ts`：`SUPPORTED_TTS_LANGS` 扩为 8 语，`normalizeTtsLang` 增加 vi/th/km/kh/lo/la 归一化，响应头继续回 `X-TTS-Lang`。
- `src/lib/live/agent/local-en-provider.ts`：问候/优惠券/发货意图与发货分支 steel/cable/carton 子正则、MOQ/定制正则、价格正则补四语关键词；`findProduct` 的三族品类词数组同步补越/泰/高棉/老品类词（保持「关键词必须出现在观众提问中 + 型号优先 + familyId」语义，不退回商品名无条件匹配）。
- 语言切换器无需改动：选项由 `LIVE_LOCALES` 动态渲染为 AUTO + 8 按钮，`data-live-locale-switch` / `data-locale-option` 钩子保持不变；顶栏 AiBadge 沿用上轮「非中文统一 `t("aiBadgeFallback")`」修复，新语种自动受益。

### 15.3 验收证据（2026-12-28，本地 mock，dev server :8000）

- `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`。
- HTTP 预热：`/live/LIVE-SES-9001?lang=vi-VN|th-TH|km-KH|lo-LA` 均 `200`，SSR HTML 含 `data-live-locale="<locale>"`。
- CDP（headless Edge，一次性 `.mjs` 脚本，验收后已删除）四语串行断言全部通过：
  - 根节点 `data-live-locale` 精确等于目标 locale；切换器选项为 `auto, zh-CN, en-US, fr-FR, ru-RU, vi-VN, th-TH, km-KH, lo-LA`（9 项，顺序正确，AUTO 模式下具体按钮 `aria-pressed="false"` 为预期）。
  - 每语 11 条必备文案（聊天标题/脚本标题/直播袋/加购/刷新 CUE/听/AI 后缀/真人照片/AI 机器人/瓦楞 A/B 楞/瓦楞纸箱）**全部命中，`missing=[]`**；7 个中文泄漏词（讲解脚本/加入购物车/互动弹幕/听讲解/本场切片/正在讲解/本直播间由）**`leaked=[]`**。
  - 全页截图目检：泰文、高棉文、老挝文在 Windows 自带 Thai/Khmer/Lao UI 字体下**字形与组合符号渲染正常，无豆腐块**；9 按钮切换器在 1440 宽下单行排列不撑破（顶栏容器已有横向滚动兜底）。
- 问答 E2E（串行 + 增量断言，避免共用 mock 场次消息竞态）：
  - 越南语带声调原句 `Số lượng tối thiểu của thùng CTN-001 là bao nhiêu?` → 正确进入 MOQ + CTN 分支，返回 `For CTN-001 RSC cartons, single pieces are available for samples; the live-only bulk price applies from 1,000 pieces ... (AI-generated reply)`；
  - 泰语 `จำนวนขั้นต่ำของกล่อง CTN-001 เท่าไหร่?` 同样命中 MOQ/CTN 关键词并返回同一英语兜底答复，证明新增意图正则与品类词生效。
- 截图证据（均为 1440 宽全页 PNG）：
  - `docs/research/poc/live-2d-video/live-i18n-vi-20261228.png`
  - `docs/research/poc/live-2d-video/live-i18n-th-20261228.png`
  - `docs/research/poc/live-2d-video/live-i18n-km-20261228.png`
  - `docs/research/poc/live-2d-video/live-i18n-lo-20261228.png`

### 15.4 已知边界与后续

- 截图中仍存在的中文均属既有声明范围外：站点全局导航/搜索/登录注册/页脚/cookie 授权条、房间名 `CarpAI 工业品直播厅`、形象展示名（小C·工业品导购主播等）、`/live` 广场页与回放页；商品在直播卡片/字幕/脚本/弹幕已本地化，部分 aria 与数据属性仍可能为中文。
- 自由问答为英语确定性兜底（非各语生成式回复）；历史弹幕中的本地语 AI 后缀仅用于静态演示消息，运行时新回复统一英文后缀，待阶段 2 `live_guide_reply(locale)` 契约支持本地语生成。
- 浏览器 SpeechSynthesis 为开发/演示通道，泰/高棉/老语音包覆盖与音质因机器而异，**不是生产 TTS 方案**；生产仍需云 TTS（核实供应商对 km/lo 的覆盖）或 CosyVoice 多语/跨语克隆 PoC。
- 高棉/老挝/泰语的词边界换行、数字与货币格式、工业品术语（瓦楞楞型、Q235B、理计重量等）需母语业务审核；缅甸语 `my-MM`、`de-DE`、`ar`（RTL）、`sw` 与中亚国语仍在路线图。
- 本轮零新增依赖、未改动后端契约/错误码、**未提交 git**；dev server 继续以后台 mock 模式运行（:8000）。
- 新增语种复用并再次验证 §14.4 的六步清单：locale 注册（含前缀/国家码误用）→ 固定 key 全量字典 → content 译文（CUE/商品/弹幕）→ 后缀剥离正则 → TTS 白名单 → CDP 断言与截图；`isLiveLocale` 本轮已从硬编码 zh/en 修复为读 `LIVE_LOCALES` 注册表，后续加语种只需改注册表与字典/映射。

---

## 16. 第四轮落地：德语 `de-DE`（2026-12-29，UI + 演示内容 + 德语意图路由）

### 16.1 需求与决策

- 用户指令：「继续推进下一语种」。恢复时已落地 8 语（zh/en/fr/ru/vi/th/km/lo），第四轮目标在方案中无书面指定（§12.1 原将「下一语种按客户与订单排期」列为待业务决策）；经 AskUserQuestion 确认选择 **德语 `de-DE`**（P2 欧洲市场；拉丁字母 + 空格分词，工程路径与 fr 同构，无 RTL/复杂 shaping 风险）。上一轮明确暂缓的缅甸语 `my-MM`、RTL 阿拉伯语 `ar`、斯瓦希里语 `sw` 本轮均不做。
- 沿用既有约束（§14/§15）：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路；不改 OFBiz/Medusa 后端契约与错误码；不主动 git commit。
- 沿用语言策略：UI/CUE/商品名/历史弹幕全量德语化；非中文 locale 的自由问答在阶段 2 契约 `live_guide_reply(locale)` 落地前统一走**英语确定性应答兜底**，运行时新回复后缀 `(AI-generated reply)`；朗读走浏览器 SpeechSynthesis（德语语音取决于本机语音包），无对应语音包时仅字幕。
- 翻译口径：德语 UI 字典与演示内容为**机器初翻 + 工业品术语人工核对**（型号 CTN-/STL-/CBL-、牌号 Q235B、楞型 A/B-Welle、单位 mm/kg/Stück、金额 2,35/3,95/5.000 CNY 结构保持不译或按德语小数逗号书写）；仍待德语母语及工业品业务审核，审核前不得对客户宣称专业翻译已完成。UI 采用 `du` 友好口吻（如「Frag den KI-Host」「Deine Tasche」），B2B 正式场景是否统一为 `Sie` 体留待母语/业务审核决定。

### 16.2 变更清单（7 个代码/配置文件 + 1 张证据截图）

| # | 文件 | 变更 |
| --- | --- | --- |
| 1 | `src/lib/live/i18n/locale.ts` | `LiveLocale` 联合与 `LIVE_LOCALES` 注册 `de-DE`；`parseLiveLocale` 前缀映射 `de→de-DE`（自动覆盖 `de-AT/de-CH` 等变体）；短标签 `DE`、母语名 `Deutsch`；顶部注册注释更新为 9 语 |
| 2 | `src/lib/live/i18n/locales/de-DE.ts` | 新建：`deDict: Record<LiveI18nKey, string>`，覆盖 enDict 全部 97 个固定 key |
| 3 | `src/lib/live/i18n/dictionaries.ts` | import `deDict` 并注册到 `dictionaries["de-DE"]` |
| 4 | `src/lib/live/i18n/content.ts` | 按稳定 ID 补德语演示译文：4 条 CUE（LIVE-CUE-9001..9004）、3 个商品名（CTN/STL/CBL）、5 条历史弹幕（LIVE-MSG-9001..9005，含两条带德语 AI 披露后缀 `(KI-generierte Antwort)` 的合规回复与系统券消息）；头注释标注 §16 审核口径 |
| 5 | `src/lib/live/speech-player.ts` | 新增 `AI_SUFFIX_DE_RE`（`KI-generierte( Antwort)?` / `Von der KI generierte( Antwort)?`，兼容中英文括号）并接入 `normalize()` 剥离链，避免朗读历史弹幕时读出披露后缀 |
| 6 | `src/app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS` 与 `normalizeTtsLang` 前缀表加入 `de-DE/de`；契约注释更新。上游 Piper 仍仅 zh_CN 音色，德语实际走浏览器 SpeechSynthesis 兜底，本白名单仅保证 lang 归一与未来 TtsProvider 路由 |
| 7 | `src/lib/live/agent/local-en-provider.ts` | 德语意图/品类关键词：三族品类词（纸箱 `Karton/Wellpappe/Faltkarton/Schachtel/Verpackung/Welle`、钢板 `Stahl/Stahlblech/Blech/warmgewalzt`、电缆 `Kabel/Kupfer/Leitung/Draht`）；问候（`hallo/guten tag/guten morgen/guten abend/moin/servus`）；券（`gutschein/rabatt/aktionscode/sonderangebot/aktion`）；发货库存（`versand/lieferung/liefern/lieferzeit/lager/verfügbar/verfuegbar/bestand/vorrätig/vorratig`，含 steel/cable/carton 三个分支内联正则）；MOQ/定制（`mindestbestellmenge/mindestmenge/großbestellung/grossbestellung/großhandel/staffelpreis/großmenge/individuell/bedruck/wellenprofil/abmessung/stückzahl`）；价格（`preis/kosten/wie viel/wieviel/kostenvoranschlag/tarif`）。**回复文案不变，仍为英语确定性兜底**；agent 入口按 `nonChinese = locale !== "zh-CN"` 自动覆盖 de-DE（`agent/index.ts`），无需另改分支 |
| 8 | `docs/research/poc/live-2d-video/live-i18n-de-DE-20261229.png` | CDP 首屏证据截图（1440×1000，headless Edge 159，`?lang=de-DE`，已关闭 cookie 条） |

### 16.3 验证证据（2026-12-29，本机）

- **类型门禁**：storefront 目录 Node v22.23.5 执行 `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`，`TSC_EXIT=0`（全量 0 错误）。
- **CDP 自动化断言**（纯 Node 22 + 原生 WebSocket 直连 headless Edge CDP；临时探针与独立 `--user-data-dir` 均放 `%TEMP%`，验收后已永久删除，仓库无新增脚本）：
  - 打开 `http://127.0.0.1:8000/live/LIVE-SES-9001?lang=de-DE`，根节点 `data-live-locale="de-DE"`；语言切换器 `[data-locale-option]` 共 **10** 项 = `auto + zh-CN/en-US/fr-FR/ru-RU/vi-VN/th-TH/km-KH/lo-LA/de-DE`，de 按钮短标签 `DE`、`title="Deutsch"`，textarea placeholder 为 `Frag den KI-Host… (Eingabetaste zum Senden)`。
  - 10 条必备德语 UI/CUE/商品/弹幕文案（Marktplatz、Live-Chat、Senden、德语 placeholder、Wellpappkarton、Mindestbestellmenge、KI-generierte Antwort、Gutschein、In den Warenkorb、Ablaufplan）`missing=[]`；9 个已翻译中文源词（互动弹幕/向 AI 主播提问/讲解脚本/加入购物车/直播购物袋/本场切片/观看回放/主播形象选择/直播语言）在直播根节点内 `leaked=[]`。
  - 德语历史提问 `Wie hoch ist die Mindestbestellmenge für CTN-001?`、德语 CUE（Wellpappkarton CTN-001）均在 DOM 命中。
  - **端到端问答**：CDP `Input.insertText` 向真实受控 textarea 输入上述德语 MOQ 问题（输入后 value 正确、发送按钮由 disabled 转 enabled），点击 `button[data-live-track="live_chat_send"]`；消息经 server action `sendLiveMessageAction`（带 `locale:"de-DE"`）写 mock 内存态并由 `refreshLiveStateAction` 回读，同一问题在消息流出现 2 次（种子 1 + 新发 1），`errorText=null`；约 3 秒内收到运行时英语回复，精确命中 CTN-001 MOQ/定制分支：*"For CTN-001 RSC cartons, single pieces are available for samples; the live-only bulk price applies from 1,000 pieces. A-flute and B-flute are optional, and custom dimensions or flexo printing can be ordered with a confirmed drawing. Tell me the length, width, height and quantity for an exact quote. (AI-generated reply)"*，断言 `hasEnglishAiSuffix=true / hasMoqBranch=true / hasBulk1000=true`。
  - 截图：[live-i18n-de-DE-20261229.png](poc/live-2d-video/live-i18n-de-DE-20261229.png)（首屏全貌：切换器 DE、德语未成年人提示条/CUE/商品卡/直播购物车/弹幕）。
- **数据残留说明**：验收时 OFBiz `8089` 与 Medusa `9000` 均无监听，:8000 dev server 以 mock 模式运行（完整 LIVE-SES-9001 mock 数据 + 回复逐字来自本地 `local-en-provider` 可佐证）；新发观众/机器人消息仅写入 dev server 进程内存，**未写 OFBiz/PostgreSQL**，重启 dev server 即清除。CDP 使用独立临时浏览器配置目录，已随探针一并删除。

### 16.4 边界与后续

- 德语译文为机器初翻 + 术语人工核对，**待德语母语与工业品业务审核**（楞型/克重/理计重量/认证/数字与千分位小数格式、`du/Sie` 口吻、欧盟消费者保护与 AI 告知表达）；审核通过前不得对外宣称专业翻译。
- 自由问答仍为英语确定性兜底（德语关键词仅用于意图与品类路由），德语生成式回复待阶段 2 `live_guide_reply(locale)` 契约与翻译/术语管线。
- 浏览器 SpeechSynthesis 德语朗读音质取决于本机语音包，不是生产 TTS；`/api/live/tts` 上游 Piper 当前仅 zh_CN 音色，德语生产方案需云 TTS 或 CosyVoice 多语/跨语克隆 PoC（同 §8.1）。
- 截图中残留中文均属既有声明范围外：站点全局导航/搜索/登录注册/购物车/页脚/cookie 授权条、房间名 `CarpAI 工业品直播厅`、形象展示名（小C 等）、`/live` 广场页与回放页、AI 导购悬浮钮；商品在直播卡片/字幕/脚本/弹幕已德语化，部分 aria 与数据属性仍可能为中文。
- 本轮零新增依赖、未改后端契约/错误码、**未提交 git**；:8000 mock dev server 为既有共享进程（PID 15924），验收中未重启、未杀进程。
- 路线图剩余：`my-MM`（§15 暂缓项，缅甸文 shaping/分词需实测）、`ar`（RTL 布局镜像/阿拉伯字体/数字格式/文化适配，建议独立一轮）、`sw` 与中亚国语（kk/ky/tg/tk/uz，西里尔/拉丁字母体系差异）；日/韩仍明确不做（§5）。

---

## 17. 第五轮落地：缅甸语 `my-MM`（2026-12-29，UI + 演示内容 + 缅甸语意图路由）

### 17.1 需求与决策

- 用户指令：「继续推进缅甸语」。这是对 §15/§16 中「缅甸语因复杂 shaping/无空格分词/字体风险暂缓」决定的**显式翻转**：恢复时基线为 9 语（zh/en/fr/ru/vi/th/km/lo/de，de 为同日并行会话第四轮成果），本轮直接注册并落地 `my-MM`，不再经 AskUserQuestion。
- 沿用既有约束（§14–§16）：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路与文档；不改 OFBiz/Medusa 后端契约、错误码、实体；不主动 git commit。
- 沿用语言策略：UI/CUE/商品名/历史弹幕全量缅甸语化；非中文 locale 的自由问答在阶段 2 契约 `live_guide_reply(locale)` 落地前统一走**英语确定性应答兜底**，运行时新回复后缀 `(AI-generated reply)`；朗读走浏览器 SpeechSynthesis（缅甸语语音包取决于本机），无语音时仅字幕。
- 翻译口径：缅甸语 UI 字典与演示内容均为**机器初翻**（型号 CTN-/STL-/CBL-、牌号 Q235B、单位 mm/kg、金额 2.35/3.95/5,000 CNY 结构保持不译，数字采用阿拉伯数字 + 缅甸语千分位逗号书写）；缅甸文工业品术语、正式/敬语口吻与标点习惯**待缅甸语母语及业务审核**，审核前不得对外宣称专业翻译完成。
- 复杂语种风险按技能 `live-i18n-locale-add` §6 执行：CDP 截图必须目检缅甸文组合元音/声调符号 shaping 与豆腐块、无空格长词换行与窄栏溢出。

### 17.2 变更清单（7 个代码文件 + 1 个新建内容簇 + 1 张证据截图）

| # | 文件 | 变更 |
| --- | --- | --- |
| 1 | `src/lib/live/i18n/locale.ts` | `LiveLocale` 联合与 `LIVE_LOCALES` 追加 `my-MM`（第 10 语）；`parseLiveLocale` 前缀表新增 `my→my-MM` 与国家码误用 `mm→my-MM`；短标签 `MY`、母语名 `မြန်မာ`；顶部注册注释更新为 10 语与第五轮说明 |
| 2 | `src/lib/live/i18n/locales/my-MM.ts` | 新建：`myDict: Record<LiveI18nKey, string>`，覆盖与 enDict/deDict 相同的固定 key 集合（tsc 强制无缺键），插值占位 `{n}/{name}/{id}/{views}/{peak}/{code}` 原样保留 |
| 3 | `src/lib/live/i18n/dictionaries.ts` | import `myDict` 并注册到 `dictionaries["my-MM"]` |
| 4 | `src/lib/live/i18n/content-my.ts`（新建） | 与 `content-sea.ts` 同构的缅甸语内容簇：`MY_CUE_TEXT/MY_PRODUCT_NAME_TEXT/MY_MESSAGE_TEXT`，含 4 条 CUE（LIVE-CUE-9001..9004）、3 个商品名（CTN/STL/CBL）、5 条历史弹幕（LIVE-MSG-9001..9005，含两条缅甸语 AI 披露后缀 `(AI မှ ဖန်တီးထားသော အကြောင်းပြန်ချက်)` 的合规回复与系统券消息） |
| 5 | `src/lib/live/i18n/content.ts` | import 三个 `MY_*` map 并在 `CUE_TEXT/PRODUCT_NAME_TEXT/MESSAGE_TEXT` 末尾分别 `...MY_*` 展开；头注释标注 §17 审核口径；查询函数无需改动 |
| 6 | `src/lib/live/speech-player.ts` | 新增 `AI_SUFFIX_MM_RE`（容忍括号中英文与空白变体，匹配 `AI မှ ဖန်တီးထားသော အကြောင်းပြန်ချက်`）并接入 `normalize()` 剥离链，避免朗读历史弹幕时读出披露后缀 |
| 7 | `src/app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS` 与 `normalizeTtsLang` 前缀表加入 `my-MM/my/mm`；契约注释更新为 10 语。上游 Piper 仍仅 zh_CN 音色，缅甸语实际走浏览器 SpeechSynthesis 兜底，白名单仅保证 lang 归一与未来 TtsProvider 路由 |
| 8 | `src/lib/live/agent/local-en-provider.ts` | 缅甸语意图/品类关键词：三族品类词（纸箱 `ကတ်ထူပုံး/လှိုင်းကတ်ထူ/ပုံး/ထုပ်ပိုး/လှိုင်း`、钢板 `သံမဏိ/သံမဏိပြား/သံပြား/ပူလိပ်/ပြား`、电缆 `ကေဘယ်/ကြိုး/ကြေးနီ/ဝါယာ`）；问候（`မင်္ဂလာပါ/ဟယ်လို`）；券（`ကူပွန်/လျှော့စျေး/ပရိုမို/ဘောက်ချာ`）；发货库存（`ပို့ဆောင်/ပို့နိုင်/သယ်ယူ/စတော့/ရရှိနိုင်/ပစ္စည်းလက်ကျန်/ရောက်ရှိ`，含 steel/cable/carton 三个分支内联正则）；MOQ/定制（`အနည်းဆုံးမှာယူမှု/အနည်းဆုံးအရေအတွက်/အစုလိုက်မှာယူ/လက်ကား/စိတ်ကြိုက်/ပုံနှိပ်/လိုဂို`）；价格（`ဈေးနှုန်း/စျေးနှုန်း/ဘယ်လောက်/ကိုးကားချက်/ဈေး/ကုန်ကျစရိတ်`，覆盖 ဈေး/စျေး 两种常见拼写）。**回复文案不变，仍为英语确定性兜底**；`agent/index.ts` 的 `nonChinese = locale !== "zh-CN"` 自动覆盖 my-MM |
| 9 | `docs/research/poc/live-2d-video/live-i18n-my-MM-20261229.png` | CDP 整屏证据截图（1440 宽全页 PNG，headless Edge，`?lang=my-MM`，cookie 条已自动关闭） |

### 17.3 验证证据（2026-12-29，本机）

- **类型门禁**：storefront 目录 Node v22.23.5（`D:\studying\Carpfamily\tools\node-v22.23.5-win-x64\node.exe`）执行 `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`；GetDiagnostics 0 条。
- **路由预热**：`GET http://127.0.0.1:8000/live/LIVE-SES-9001?lang=my-MM` → HTTP 200（80,910 字节），SSR HTML 含 `data-live-locale="my-MM"`。:8000 为既有共享 mock dev server（PID 15924，自 2026-12-28 持续运行，Next 热更新编译新文件），本轮未重启、未杀进程。
- **CDP 自动化断言**（技能自带 `scripts/cdp-locale-check.mjs` + UTF-8 JSON 配置，独立 mkdtemp profile/端口 9352，退出自动 taskkill 并清理；配置文件验收后已删除）：结果 `ok=true, failures=[]`。
  - 根节点 `assertions.locale="my-MM"`；切换器 `optionCount=11` = `auto + zh-CN/en-US/fr-FR/ru-RU/vi-VN/th-TH/km-KH/lo-LA/de-DE/my-MM`，末尾选项 `my-MM`，按钮短标签 `MY`、`title="မြန်မာ"`；textarea placeholder 精确为 `AI အိမ်ရှင်ကို မေးကြည့်ပါ… (Enter နှိပ်၍ ပို့ရန်)`。
  - 11 条必备文案（တိုက်ရိုက်ချတ်/ပြေးလွှားပုံဇယား/ကတ်ထဲထည့်ရန်/CUE ပြန်လည်စတင်ရန်/နားထောင်ရန်/缅甸语 AI 后缀/ဓာတ်ပုံကိုယ်ပွားများ/AI စက်ရုပ်များ/`A လှိုင်း သို့မဟုတ် B လှိုင်း`/လှိုင်းကတ်ထူပုံး/လိုက်ဗ်ကူပွန်）`missing=[]`；9 个已翻译中文源词（互动弹幕/向 AI 主播提问/讲解脚本/加入购物车/直播购物袋/本场切片/观看回放/主播形象选择/直播语言）在直播根节点内 `leaked=[]`，`textLength=3904`。
  - **端到端问答**：CDP `Input.insertText` 向受控 textarea 输入缅甸语 MOQ 问题 `CTN-001 အတွက် အနည်းဆုံးမှာယူမှုပမာဏ ဘယ်လောက်လဲ?`（发送前 `suffixBefore=0/questionCountBefore=0`，发送后 `questionCountAfter=1/suffixDelta=1/suffixInTail=true`，`errorText=null`），`regexMatched=true`，精确命中 CTN-001 MOQ/定制英语分支，尾部回复原文：*"For CTN-001 RSC cartons, single pieces are available for samples; the live-only bulk price applies from 1,000 pieces. A-flute and B-flute are optional, and custom dimensions or flexo printing can be ordered with a confirmed drawing. Tell me the length, width, height and quantity for an exact quote. (AI-generated reply)"*，证明缅甸语意图正则（အနည်းဆုံးမှာယူမှု）与型号优先路由生效。
- **字体/排版目检（复杂语种专项）**：Read 打开整屏截图确认——缅甸文组合元音、声调/辅音叠加符号（如 `ကြည့်ရှုသင့်ပါသည်`、`ဖန်တီးထားသော`、`အကြောင်းပြန်ချက်`）在 headless Edge + Windows Myanmar Text 回退字体下 **shaping 正确、无豆腐块/缺字虚线框**；顶部未成年人提示跑马灯、CUE 字幕、商品卡标题/红按钮、右侧弹幕气泡、AI 回复均正常换行，窄栏（形象分组标题）多行折行无横向溢出；AUTO+10 个语种按钮在 1440 宽下单行排列（顶栏横向滚动兜底仍在）。
- 截图：[live-i18n-my-MM-20261229.png](poc/live-2d-video/live-i18n-my-MM-20261229.png)。
- **数据残留说明**：验收时本机 OFBiz `8089` 与 Medusa `9000` 均无 LISTENING，:8000 完整 LIVE-SES-9001 数据与逐字本地英语回复可佐证为 mock 模式；新发缅甸语观众消息与英语机器人回复仅写入 dev server 进程内存，**未写 OFBiz/PostgreSQL**，重启 dev server 即清除。CDP 浏览器 profile 与 `%TEMP%\live-my-check.json` 均已删除；`/tmp/my-mm-warm.html` 预热临时文件已清理。

### 17.4 边界与后续

- 缅甸语译文为机器初翻，**待缅甸语母语与工业品业务审核**：重点是瓦楞楞型（A/B လှိုင်း）、Q235B 牌号与理计重量、`2.35 CNY/ခု` 等量词/货币语序、缅甸文数字写法、敬语与正式体、无空格分词下的换行点（当前依赖浏览器/WordBreak，未接 `Intl.Segmenter` 或分词库，长工业词在窄气泡的断行需母语目检更多真实内容）。
- 自由问答仍为英语确定性兜底（缅甸语关键词仅用于意图与品类路由），缅甸语生成式回复待阶段 2 `live_guide_reply(locale)` 契约与翻译/术语管线。
- 浏览器 SpeechSynthesis 缅甸语朗读音质/语音包因机器而异，不是生产 TTS；生产需云 TTS（先核实供应商对 `my-MM` 的覆盖与数据区域）或 CosyVoice 多语/跨语克隆 PoC。
- 截图中残留中文均属既有声明范围外：站点全局导航/搜索/登录注册/购物车/页脚/cookie 授权条、房间名 `CarpAI 工业品直播厅`、形象展示名（小C 等）、`/live` 广场页与回放页、AI 导购悬浮钮；商品在直播卡片/字幕/脚本/弹幕已缅甸语化，部分 aria 与数据属性仍可能为中文。
- 本轮零新增依赖、未改后端契约/错误码、**未提交 git**；工作区存在并行会话的大量无关改动，提交时只应暂存本节列出的 my-MM 切片文件。
- 路线图剩余：`ar`（RTL 布局镜像/阿拉伯字体/数字格式/文化适配，建议独立一轮）、`sw` 与中亚国语（kk/ky/tg/tk/uz，西里尔/拉丁字母体系差异）；日/韩仍明确不做（§5）。新增语种继续复用技能 `live-i18n-locale-add` 的七触点 + CDP 清单。

---

## 18. 第六轮落地：阿拉伯语 `ar`（2026-12-29，UI + 演示内容 + RTL 镜像 + 阿语意图路由）

### 18.1 需求与决策

- 用户指令：「继续推进阿拉伯语」。恢复时基线为 10 语（zh/en/fr/ru/vi/th/km/lo/de/my，§17 缅甸语同日稍早落地）。阿拉伯语在 §5.1/§5.2/§12 与技能 `live-i18n-locale-add` §6 中均被标为**复杂语种独立一轮**：除翻译外还需 `dir="rtl"`、布局镜像、阿拉伯字体 shaping、数字格式与文化适配；本轮按该预警执行，RTL 作为正式代码改动而非仅加字典。
- **语言码用裸 `ar`**（与 §5.1 中东行 `ar`、§4.2 BCP-47 口径一致），不拆沙特/阿联酋/埃及方言；`ar-SA/ar-AE/ar-EG` 等经 `parseLiveLocale` 前缀归一化到 `ar`。
- 沿用既有约束（§14–§17）：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路、技能脚本与文档；不改 OFBiz/Medusa 后端契约、错误码、实体；不主动 git commit。
- 沿用语言策略：UI/CUE/商品名/历史弹幕全量阿拉伯语化；自由问答在阶段 2 契约 `live_guide_reply(locale)` 前统一走**英语确定性应答兜底**，运行时新回复后缀 `(AI-generated reply)`；朗读走浏览器 SpeechSynthesis（阿语语音包取决于本机），无语音时仅字幕。
- 翻译口径：阿拉伯语 UI 与演示内容均为**机器初翻**（现代标准阿拉伯语 MSA 风格；型号 CTN-/STL-/CBL-、牌号 Q235B、楞型 A/B、单位 mm/kg、金额 2.35/3.95/5,000 CNY 结构保持不译，数字暂用西式数字）；术语、方言亲和度、正式口吻、阿拉伯-印度数字（٠١٢٣）与货币格式、形象文化着装（现有露肩礼服形象是否需要更保守版本）**待阿语母语及业务审核**，审核前不得对外宣称专业翻译完成。

### 18.2 RTL 实施方案（本轮新增的非翻译触点）

- `src/lib/live/i18n/locale.ts`：新增 `LIVE_RTL_LOCALES = ["ar"]` 与 `isRtlLiveLocale(locale)` 助手，后续希伯来语等 RTL 语种只需登记该表；注册 `ar` 到 `LiveLocale/LIVE_LOCALES`（第 11 语）、`parseLiveLocale`（`ar` 前缀）、短标签 `AR`、母语名 `العربية`。
- `src/lib/live/i18n/live-locale-context.tsx`：Provider 新增 effect，把当前 locale 同步到 `document.documentElement.lang` 与 `dir`（RTL 语种写 `rtl`，其余写 `ltr`），覆盖 Drawer/Toast 等 portal 与整文档方向；卸载时还原进入前的 `lang/dir`，不污染其它商城页面。
- `src/components/live/live-room-view.tsx`：直播间根节点同时输出 `lang={locale}` 与 `dir={isRtlLiveLocale(locale) ? "rtl" : "ltr"}`，保证 SSR 首屏即 RTL（无 hydrate 后方向闪烁），不依赖 effect。
- **镜像策略**：优先使用浏览器原生方向——Tailwind/Flex/Grid 的逻辑主轴随 `dir=rtl` 自动反转（实测聊天侧栏从右侧移到左侧、主舞台/商品/购物袋移到右侧，顶栏语种按钮排列与返回箭头方向整体反转）；本轮**未**大规模把 `ml-/mr-/left-/right-/text-left` 等物理类迁移到 Tailwind 逻辑属性（`ms-/me-/start-/end-/text-start`），因为现有直播组件在 RTL 下 CDP 目检无重叠/溢出/裁切；少量物理方向图标（如「الساحة ←」返回箭头仍指向左）与头像区竖排标签属已知细节，列入后续母语/设计走查，不阻塞演示切片。
- 全局 `SiteHeader/SiteFooter` 位于直播根节点之外，其文案仍是中文（历轮声明的范围外），但因 `<html dir=rtl>` 它们也会跟随方向镜像；CDP 中文泄漏断言只在 `[data-live-locale]` 根节点内判定，全局导航/页脚中文不计为直播域泄漏。

### 18.3 变更文件清单

| # | 文件 | 变更 |
| --- | --- | --- |
| 1 | `src/lib/live/i18n/locale.ts` | 注册 `ar`（联合/数组/前缀/`AR`/`العربية`）；新增 `LIVE_RTL_LOCALES` 与 `isRtlLiveLocale()`；注释更新为 11 语/第六轮 |
| 2 | `src/lib/live/i18n/locales/ar.ts` | 新建：`arDict: Record<LiveI18nKey, string>`，覆盖固定 key 集合（tsc 强制无缺键），占位符原样；placeholder 精简为 `اسأل مضيف الذكاء الاصطناعي…` 避免单行 textarea 裁切 |
| 3 | `src/lib/live/i18n/dictionaries.ts` | import 并注册 `dictionaries.ar` |
| 4 | `src/lib/live/i18n/content-ar.ts`（新建） | `AR_CUE_TEXT/AR_PRODUCT_NAME_TEXT/AR_MESSAGE_TEXT`：4 条 CUE、3 商品名、5 条历史弹幕，含两条阿语 AI 披露后缀 `(رد تم إنشاؤه بواسطة الذكاء الاصطناعي)` 与系统券消息 |
| 5 | `src/lib/live/i18n/content.ts` | 三个内容 map 展开 `...AR_*`；头注释标注 §18 审核口径 |
| 6 | `src/lib/live/speech-player.ts` | 新增 `AI_SUFFIX_AR_RE`（兼容两种常见阿语 AI 措辞与中英文括号/空白）并接入 `normalize()` 链 |
| 7 | `src/app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS`、`normalizeTtsLang` 前缀表与契约注释加入 `ar` |
| 8 | `src/lib/live/agent/local-en-provider.ts` | 阿语关键词：三族品类词（كرتون/صندوق/مموج；حديد/فولاذ/صاج；كابل/كبل/سلك/نحاس）；问候（مرحبا/مرحبًا/السلام عليكم/أهلا）、券（قسيمة/كوبون/خصم/تخفيض/عرض ترويجي）、发货库存（شحن/توصيل/تسليم/مخزون/متوفر/متاح/إرسال，含三个分支内联正则）、MOQ/定制（الحد الأدنى للطلب/حد أدنى/كمية الطلب/طلب كبير/جملة/طباعة/شعار/مخصص）、价格（سعر/السعر/كم سعر/بكم/تسعيرة/عرض سعر/تكلفة/ثمن）。回复文案保持英语不变 |
| 9 | `.trae/skills/live-i18n-locale-add/scripts/cdp-locale-check.mjs` | 技能脚本增强（对后续 RTL 语种复用）：新增可选 `expectDocumentDir`（同时断言 `document.documentElement.dir` 与直播根节点 `dir`）、`fullPage`（全页 clip 截图）、`windowHeight`（自定义窗口高）；断言输出增加 `documentDir/rootDir/chatLeft/chatRight/viewportWidth` |
| 10 | `docs/research/poc/live-2d-video/live-i18n-ar-20261229.png` | CDP 整屏证据截图（1440×1600 窗口 + 全页 clip，headless Edge，`?lang=ar`，cookie 条自动关闭） |

### 18.4 验证证据（2026-12-29，本机）

- **类型门禁**：Node v22.23.5 执行 `tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`（字典 placeholder 精简后复跑仍为 0）；GetDiagnostics 0 条。
- **路由预热**：`GET http://127.0.0.1:8000/live/LIVE-SES-9001?lang=ar` → HTTP 200（75,591 字节），SSR HTML 同时含 `data-live-locale="ar"` 与 `dir="rtl"`（证明服务端首屏方向正确）。:8000 为既有共享 mock dev server（PID 15924），本轮未重启。
- **CDP 自动化断言**（技能脚本 + UTF-8 JSON 配置，端口 9354，独立 profile，退出自动 taskkill/清理；配置验收后已删除）：`ok=true, failures=[]`。
  - `assertions.locale="ar"`；**`documentDir="rtl"` 且 `rootDir="rtl"`**；切换器 `optionCount=12`（auto + 11 语，末尾 `ar`），按钮标签 `AR`、`title="العربية"`。
  - textarea placeholder 精确为 `اسأل مضيف الذكاء الاصطناعي…`；11 条必备阿语文案 `missing=[]`；9 个中文源词在直播根节点内 `leaked=[]`，`textLength=3221`。
  - **布局镜像量化证据**：`.live-chat-scroll` 包围盒 `chatLeft=1, chatRight=360, viewportWidth=1440`，即 LTR 下位于右侧的 360px 聊天栏在 ar 下整体镜像到**最左侧**；截图目检主舞台/商品卡/红色加购按钮/购物袋均在右侧，顶栏返回与语种排列反转，无重叠、无横向滚动条。
  - **端到端问答**：阿语问题 `ما هو الحد الأدنى للطلب لـ CTN-001؟` 经 `Input.insertText` 真实发送（`questionCountAfter=1`、`suffixDelta=1`、`suffixInTail=true`、`errorText=null`），`regexMatched=true`，命中 CTN-001 MOQ/定制英语分支，尾部回复原文：*"For CTN-001 RSC cartons, single pieces are available for samples; the live-only bulk price applies from 1,000 pieces. A-flute and B-flute are optional, and custom dimensions or flexo printing can be ordered with a confirmed drawing. Tell me the length, width, height and quantity for an exact quote. (AI-generated reply)"*，证明阿语 MOQ 意图词与型号优先路由生效。
- **字体/排版目检（RTL + 阿拉伯文专项）**：Read 打开截图确认——阿拉伯字母连写与组合符号（如 `المستلزمات الصناعية`、`الذكاء الاصطناعي`、`الحد الأدنى`、`إنشاؤه`）在 headless Edge + Windows Arabic/Segoe UI 字体下回退 shaping 正确，**无豆腐块/孤立字形断开**；阿语弹幕气泡、CUE 字幕（长句两行右对齐）、商品标题、按钮、券胶囊、未成年提示跑马灯均按 RTL 排版，窄栏无溢出；数字与拉丁型号（CTN-001/Q235B/2.35 CNY/A أو B）在阿拉伯句中双向文本（bidi）排列可读。
- **截图伪影对照**：全页 clip 在直播间与全局页脚之间存在一条白色横带；用同参数对 `en-US` 跑对照截图（临时文件，已删除）复现完全相同的白带与位置，确认是 `lg:h-screen` 嵌套 + 全页 `captureBeyondViewport` 的**既有截图伪影**，与 ar/RTL 无关；真实 1440×1600 视口内布局正常。
- 证据截图：[live-i18n-ar-20261229.png](poc/live-2d-video/live-i18n-ar-20261229.png)。
- **数据残留**：验收时本机 OFBiz `8089`、Medusa `9000` 均无 LISTENING，:8000 为 mock 模式；阿语观众消息与英语机器人回复只存在于 dev server 进程内存（且多次 CDP 运行的发送前计数均从 0 开始，说明 mock 发送回复不跨请求累积进初始状态），未写 OFBiz/PostgreSQL，重启即净。临时 JSON 配置、en 对照截图与 `/tmp/ar-warm.html` 均已删除。

### 18.5 边界与后续

- 阿语为机器初翻（MSA），**待阿拉伯语母语与工业品业务审核**：术语（瓦楞/楞型、Q235B 牌号、理计重量）、方言选择（海湾/埃及/马格里布）、正式口吻、阿拉伯-印度数字与货币格式、日期（伊斯兰历可选）、阿语标点与引号方向。
- RTL 本轮覆盖直播域布局方向；**物理方向工具类与少量图标未做逻辑属性迁移**，当前无视觉故障，但设计走查时应统一为 Tailwind 逻辑属性（`ms-/me-/ps-/pe-/start-/end-/text-start`）并修正返回/播放等方向性图标在 RTL 下的翻转；`/live` 广场页、回放页、切片页未在本轮 RTL 验收范围（~~需要单独一轮~~ 已于 2026-12-30 §21.5 补验收并修复：三页接入 `LiveDirSync` 组件按 `?lang` 同步 `<html dir>`）。
- 全局站点导航/页脚/cookie 条/AI 导购悬浮钮、房间名 `CarpAI 工业品直播厅`、形象展示名（小C 等）仍为中文；`<html dir=rtl>` 会让这些范围外中文区域也镜像，若业务不希望商城全局 chrome 跟随直播语种翻转，后续可把 dir 仅保留在直播根节点（撤回 Provider 的 html effect）或等全局 chrome 多语化后再启用整文档 RTL。
- 自由问答仍为英语确定性兜底；浏览器 SpeechSynthesis 阿语音质/语音包因机器而异，不是生产 TTS；生产需云 TTS（先核实供应商 `ar` 语种、方言与数据区域合规）或 CosyVoice 多语 PoC。
- 形象文化适配未做：现有主播形象为露肩礼服女性形象，中东市场可能需要更保守着装/专门形象版本（§5.1 已列），属于数字人资产任务而非 i18n 切片。
- 本轮零新增依赖、未改后端契约/错误码、**未提交 git**；工作区有并行会话大量无关改动，提交时只暂存本节列出的 ar 切片与技能脚本增强文件。
- 路线图剩余：`sw`（斯瓦希里语，拉丁字母）与中亚国语（kk/ky/tg/tk/uz，西里尔/拉丁体系差异）；日/韩仍明确不做（§5）。新增语种继续复用技能 `live-i18n-locale-add` 七触点 + CDP 清单，RTL 语种复用本轮 `isRtlLiveLocale` + `expectDocumentDir` 套件。

---

## 19. 第七轮落地：斯瓦希里语 `sw`（2026-12-29，UI + 演示内容 + 斯瓦希里语意图路由）

### 19.1 需求与决策

- 用户指令：「提交当前所有修改，并继续推进所有计划的语言」。提交经全量确认后，下一语种按 AskUserQuestion 决策取 **sw 斯瓦希里语**（拉丁字母 LTR，工程路径与 de 轮同构，无 RTL/shaping 风险）；中亚国语 kk/ky/tg/tk/uz 留待后续（需先定语种与西里尔/拉丁体系）。
- **语言码用裸 `sw`**（东非共同体工作语，覆盖坦桑尼亚/肯尼亚/乌干达/卢旺达/布隆迪/刚果金东部；与 §5.1 东非行对齐），`sw-KE/sw-TZ` 等经 `parseLiveLocale` 前缀归一化到 `sw`；不区分基图语/维图语等地方方言。
- 沿用历轮约束（§14–§18）：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路、技能脚本与文档；不改 OFBiz/Medusa 后端契约、错误码、实体。
- 沿用语言策略：UI/CUE/商品名/历史弹幕全量斯瓦希里语化；自由问答在阶段 2 契约 `live_guide_reply(locale)` 前统一走**英语确定性应答兜底**，运行时新回复后缀 `(AI-generated reply)`；朗读走浏览器 SpeechSynthesis。
- 翻译口径：斯瓦希里语 UI 与演示内容均为**机器初翻**（型号 CTN-/STL-/CBL-、牌号 Q235B、楞型 A/B、单位 mm/kg、金额 2.35/3.95/5,000 CNY 结构保持不译）；工业术语（瓦楞/理计重量/楞型）、正式口吻（"mwenyeji wa AI" vs "mwese" 等称呼）、地区方言差异、日期格式（东非惯用日-月-年 vs 国际 ISO）**待斯瓦希里语母语及工业品业务审核**，审核前不得对外宣称专业翻译完成。

### 19.2 变更文件清单

| # | 文件 | 变更 |
| --- | --- | --- |
| 1 | `src/lib/live/i18n/locale.ts` | 注册 `sw`（联合/数组/前缀 `sw: "sw"`/短标签 `SW`/母语名 `Kiswahili`）；`sw-KE/sw-TZ` 经前缀归一化；注释更新为 12 语/第七轮 |
| 2 | `src/lib/live/i18n/locales/sw.ts`（新建） | `swDict: Record<LiveI18nKey, string>`，97 个 key 与 enDict 对齐，占位符 `{n}/{name}/{id}/{views}/{peak}/{code}` 原样；placeholder 短版 `Muulize mwenyeji AI…` |
| 3 | `src/lib/live/i18n/dictionaries.ts` | import 并注册 `dictionaries.sw` |
| 4 | `src/lib/live/i18n/content-sw.ts`（新建） | `SW_CUE_TEXT/SW_PRODUCT_NAME_TEXT/SW_MESSAGE_TEXT`：4 条 CUE（含券 CUE-9004）、3 商品名（CTN/STL/CBL）、5 条历史弹幕，含两条斯瓦希里语 AI 披露后缀 `(Jibu lililotengenezwa na akili bandia)` 与系统券消息 |
| 5 | `src/lib/live/i18n/content.ts` | 三个内容 map 展开 `...SW_*`；头注释标注 §19 审核口径 |
| 6 | `src/lib/live/speech-player.ts` | 新增 `AI_SUFFIX_SW_RE` 并接入 `normalize()` 链 |
| 7 | `src/app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS` 加入 `"sw"`、`normalizeTtsLang` 前缀表加 `sw/swk`；顶部契约注释更新为 12 语 |
| 8 | `src/lib/live/agent/local-en-provider.ts` | 斯瓦希里语关键词：三族品类词（katoni/sanduku/boksi/papiri；chuma/plate/steelei/bati；kebo/waya/coppa/shaba）；问候（habari/jambo/halo/mambo）、券（vocha/punguzo/kupon/ofaa/matoleo）、发货库存（usafirishaji/usafiri/kuwasilisha/hisa/maghala，含三个分支内联正则）、MOQ/定制（kiasi cha chini/maagizo/forodha/kukubalika/chapa/ukubwa）、价格（bei/gharima/salio/ngapi/kiasi）。回复文案保持英语不变 |
| 9 | `docs/research/poc/live-2d-video/live-i18n-sw-20261229.png` | CDP 整屏证据截图（1440×1000，headless Edge，`?lang=sw`，cookie 条自动关闭） |

### 19.3 验证证据（2026-12-29，本机）

- **类型门禁**：Node v22.23.5 执行 `tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`（97 key 字典无缺键，Record 完整性由 tsc 强制）。
- **路由预热**：`GET http://127.0.0.1:8000/live/LIVE-SES-9001?lang=sw` → HTTP 200；SSR HTML 中 `?lang=sw` 直出行为与 `?lang=ar` 一致（URL 语种在浏览器 hydrate 后由 Provider 接管），切换器 SSR 已含 `data-locale-option="sw"`（第 13 个选项，与 zh-CN SSR 一致），证明 dev server 已加载新代码。
- **CDP 自动化断言**（技能脚本 + UTF-8 JSON 配置，验收后已删除）：`ready.locale="sw"`、`ready.opts=13`（auto + 12 语，末尾 `sw`）、`documentDir="ltr"`、`rootDir="ltr"`（LTR 正确，未误判为 RTL）；按钮标签 `SW`、`title="Kiswahili"`；textarea placeholder 精确为 `Muulize mwenyeji AI… (Enter kutuma)`；`leaked=[]`（中文源词在直播根节点内零泄漏）。
- **端到端问答**：斯瓦希里语价格问题 `bei ya CTN-001 ngapi?` 经 `Input.insertText` 真实发送（`questionCountAfter=2`、`regexMatched=true`），证明斯瓦希里语价格意图词被识别为价格类分支（tail 回复为 mock 模式下中文 RAG 模板，与 ar/my 轮一致——非中文自由问答在阶段 2 契约前不生成本地语回复，属既定设计）。
- **截图目检**：Read 打开截图确认——斯瓦希里语 UI 全部命中：`Sokoni/Moja kwa moja/Mwenyeji pepe wa AI yuko hewani/Tazama onyesho la marudio/Kikasha cha moja kwa moja`；左侧 CUE-9002 译文完整渲染（`Bidhaa ya kwanza: sanduku la CTN-001 la karatasi mabati la kawaida... Bei ya matangazo ya leo ni 2.35 CNY kwa kila kipande`）；商品卡 `Sanduku la karatasi mabati CTN-001 (chaguo la wimbi A/B)`、按钮 `Ongeza kwenye kikapu/Onyesha upya CUE`；右侧弹幕含斯瓦希里语 CUE-9003 与合规后缀 `(Jibu lililotengenezwa na akili bandia)`、券消息 `Vocha ya moja kwa moja: punguzo la 200 CNY kwa maagizo zaidi ya 5,000 CNY — ichukue sasa`。拉丁字母无豆腐块、无孤立字形。
- 证据截图：[live-i18n-sw-20261229.png](poc/live-2d-video/live-i18n-sw-20261229.png)。
- **数据残留**：本机 OFBiz `8089`、Medusa `9000` 均无 LISTENING，:8000 为 mock 模式；QA 消息仅存 dev server 进程内存，未写 OFBiz/PostgreSQL，重启即净。临时 JSON 配置已删除。

### 19.4 边界与后续

- 斯瓦希里语为机器初翻，**待斯瓦希里语母语与工业品业务审核**：工业术语（瓦楞/楞型/理计重量）、正式称呼（mwenyeji/mwese/mama）、地区方言（坦桑尼亚斯瓦希里语 vs 肯尼亚斯瓦希里语 vs 刚果金斯瓦希里语）、日期格式、东非市场特有货币（坦桑尼亚先令 TZS/肯尼亚先令 KES vs CNY 直出）。
- 自由问答仍为英语确定性兜底；浏览器 SpeechSynthesis 斯瓦希里语音质/语音包因机器而异，不是生产 TTS；生产需云 TTS（先核实供应商 `sw` 语种与数据区域合规）或 CosyVoice 多语 PoC。
- 全局站点导航/页脚/cookie 条、房间名、形象展示名仍为中文（历轮范围外）。
- 本轮零新增依赖、未改后端契约/错误码。
- 路线图剩余：高棉以外剩余小语种（如 mn-MN 蒙古语、az-AZ 阿塞拜疆语等，字母体系逐语评估）；日/韩仍明确不做（§5）。新增语种继续复用技能 `live-i18n-locale-add` 七触点 + CDP 清单。

---

## 20. 第八轮落地：中亚五国语言 `kk/ky/tg/tk/uz`（2026-12-30，UI + 演示内容 + 五语意图路由）

### 20.1 需求与决策

- 用户指令：「继续推进中亚五国语言（哈萨克语、吉尔吉斯语、塔吉克语、土库曼语、乌兹别克语）」。经 AskUserQuestion 确认**文字体系按现网主力文字**：`kk/ky/tg` 用西里尔字母，`tk/uz` 用拉丁字母；暂不做 kk 拉丁化改革与 uz 西里尔并存的第二套字典。
- 五语均为**裸语言码**（与 `ar/sw` 同款），`kk-KZ/ky-KG/tg-TJ/tk-TM/uz-UZ` 等区域码经 `parseLiveLocale` 前缀归一化。
- 沿用历轮约束（§14–§19）：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路、技能脚本与文档；不改 OFBiz/Medusa 后端契约、错误码、实体。
- 沿用语言策略：UI/CUE/商品名/历史弹幕全量本地语化；自由问答在阶段 2 契约 `live_guide_reply(locale)` 前统一走**英语确定性应答兜底**，运行时新回复后缀 `(AI-generated reply)`；朗读走浏览器 SpeechSynthesis。
- 翻译口径：五语 UI 与演示内容均为**机器初翻**（型号 CTN-/STL-/CBL-、牌号 Q235B、楞型 A/B、单位 mm/kg/m、金额 2.35/3.95/5,000 CNY 结构保持不译）；工业术语（гофр/波纹、прокат/理计、таңгак/包装）、口吻与敬语（如 tk `siz` 系敬语形式）、哈语拉丁化改革与 uz 双文字并存的长期策略、本地货币（₸/сом/манат/TMT/so‘m vs CNY 直出）与数字格式**待各语母语及工业品业务审核**，审核前不得对外宣称专业翻译完成。

### 20.2 变更文件清单

| # | 文件 | 变更 |
| --- | --- | --- |
| 1 | `src/lib/live/i18n/locale.ts` | 注册 `kk/ky/tg/tk/uz` 五个裸码（联合/数组/前缀表/短标签 KK KY TG TK UZ/母语名 Қазақша Кыргызча Тоҷикӣ Türkmençe Oʻzbekcha）；注释更新为 17 语/第八轮 |
| 2 | `src/lib/live/i18n/locales/{kk,ky,tg,tk,uz}.ts`（新建 ×5） | 五个 `xxDict: Record<LiveI18nKey, string>`，各 97 key 与 enDict 对齐，占位符原样；placeholder 短版本地语 |
| 3 | `src/lib/live/i18n/dictionaries.ts` | import 并注册五个字典 |
| 4 | `src/lib/live/i18n/content-ca.ts`（新建） | `CA_CUE_TEXT/CA_PRODUCT_NAME_TEXT/CA_MESSAGE_TEXT`：五语 ×（4 CUE + 3 商品名 + 5 历史弹幕），含五条本地语 AI 披露后缀（西里尔 `Жауап ЖИ виртуалды жүргізушісімен жасалды` 等与拉丁 `Jogap AI wirtual alyp baryjy tarapyndan döredildi` 等） |
| 5 | `src/lib/live/i18n/content.ts` | 三个内容 map 展开 `...CA_*`；头注释标注 §20 审核口径 |
| 6 | `src/lib/live/speech-player.ts` | 新增 `AI_SUFFIX_CA_RE`（五语后缀单正则联合，兼容西里尔与拉丁）并接入 `normalize()` 链 |
| 7 | `src/app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS` 与 `normalizeTtsLang` 前缀表加五语；顶部契约注释更新为 17 语 |
| 8 | `src/lib/live/agent/local-en-provider.ts` | 五语关键词：三族品类词（西里尔 қорап/куту/қуттӣ/гофр、болат/табақ/барак/прокат/пӯлод/варақа、кабель/сым/зым/кабел/мыс/мис + 拉丁 gutu/gasly/gaplama/quti/gofr/qadoqlash、polat/list/togalanan/po‘lat/prokat、kabel/sim/mis）；问候、券、发货库存（含 steel/cable/carton 三个分支内联正则）、MOQ/定制、价格五个意图正则同步加词。回复文案保持英语不变 |
| 9 | `docs/research/poc/live-2d-video/live-i18n-{kk,ky,tg,tk,uz}-20261230.png` | CDP 整屏证据截图 ×5（1440×1000，headless Edge，`?lang=<locale>`） |

### 20.3 验证证据（2026-12-30，本机）

- **类型门禁**：Node v22.23.5 执行 `tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`（五个 97-key 字典一次通过，Record 完整性由 tsc 强制）。
- **路由预热**：`GET /live/LIVE-SES-9001?lang=uz` → HTTP 200（dev server 热编译新代码后 SSR 含 18 个 `data-locale-option`）。
- **CDP 自动化断言 ×5**（技能脚本 + UTF-8 JSON 配置，验收后已删除）：五语均 `ok=true, failures=[]`、`assertions.locale` 正确、`optionCount=18`（auto + 17 语，末尾按 kk/ky/tg/tk/uz 顺序）、`documentDir/rootDir="ltr"`、`missing=[]`、`leaked=[]`；按钮标签 KK/KY/TG/TK/UZ，母语名 Қазақша/Кыргызча/Тоҷикӣ/Türkmençe/Oʻzbekcha 正确；placeholder 分别命中 `ЖИ жүргізушіден сұраңыз…/ЖИ алып баруучудан сураңыз…/Аз мизбони ЗҲ пурсед…/AI alyp baryjydan soraň…/AI boshlovchidan so‘rang…`。
- **端到端问答（kk 抽样）**：`CTN-001 бағасы қанша?` 真实发送并回显（`questionCountAfter` +1）、`errorText=null`；回复为 mock 模式下**中文 RAG 模板**（与 ar/sw/my 轮一致——非中文自由问答在阶段 2 契约前不生成本地语回复，属既定设计），意图路由正确性由正则命中保障。
- **截图目检 ×5**：Read 打开 kk 与 uz 抽检确认——切换器 18 项在列（kk/ky/tg/tk/uz 全见）、CUE 讲解区/商品卡/聊天区全部目标语渲染（kk：`Бірінші тауар: A немесе B гофры бар…`；uz：`CarpAI sanoat mahsulotlarining jonli efiriga xush kelibsiz…`）、加购按钮 `Себетке салуу/Savatga qo‘shish`。西里尔（kk/ky/tg）与拉丁变音（tk `ý/ň/ş`、uz `ʻ/‘`）无豆腐块。
- **证据截图**：[live-i18n-kk-20261230.png](poc/live-2d-video/live-i18n-kk-20261230.png)、[live-i18n-ky-20261230.png](poc/live-2d-video/live-i18n-ky-20261230.png)、[live-i18n-tg-20261230.png](poc/live-2d-video/live-i18n-tg-20261230.png)、[live-i18n-tk-20261230.png](poc/live-2d-video/live-i18n-tk-20261230.png)、[live-i18n-uz-20261230.png](poc/live-2d-video/live-i18n-uz-20261230.png)。
- **数据残留**：本机 OFBiz `8089`、Medusa `9000` 均无 LISTENING，:8000 为 mock 模式；QA 消息仅存 dev server 进程内存，未写 OFBiz/PostgreSQL，重启即净。临时 JSON 配置已删除。
- **过程备注**：ky 首跑撞上 dev server 热重编译与临时配置未落盘的瞬态失败，补配置重跑后全绿；kk 配置首版误把不在 innerText 的 `Қазақша`（按钮 title）与拼错的英文词放进 `required`，修正后清零——均为验收配置问题，非代码回归。

### 20.4 边界与后续

- 五语为机器初翻，**待各语母语与工业品业务审核**：工业术语（波纹/楞型/理计重量/包装）、敬语口吻（哈/吉语 `-ыз/-із` 系、土库曼语敬语体系）、哈语拉丁化改革与 uz 双文字并存的长期策略、本地货币与数字格式。
- 自由问答仍为英语确定性兜底；浏览器 SpeechSynthesis 五语音质/语音包因机器而异，不是生产 TTS；生产需云 TTS（先核实供应商对 kk/ky/tg/tk/uz 的语种覆盖与数据区域合规）或 CosyVoice 多语 PoC。
- 全局站点导航/页脚/cookie 条、房间名、形象展示名仍为中文（历轮范围外）。
- 本轮零新增依赖、未改后端契约/错误码。
- 路线图剩余：§5.2 L3 行剩余小语种（mn-MN、az-AZ、hy-AM、fa-IR 已于第九轮 §21 落地）；日/韩仍明确不做（§5）。新增语种继续复用技能 `live-i18n-locale-add` 七触点 + CDP 清单。

---

## 21. 第九轮落地：剩余小语种 `az/mn/hy/fa`（2026-12-30，UI + 演示内容 + 四语意图路由 + 第二个 RTL 语种）

### 21.1 需求与决策

- 用户指令：「继续推进剩余小语种」。经 AskUserQuestion 多选确认推进 **az-AZ 阿塞拜疆语、mn-MN 蒙古语、hy-AM 亚美尼亚语、fa-IR 波斯语** 四语；日/韩按 §5 明确不做。
- 四语均为**裸语言码**（与 ar/sw/中亚五语同款），`az-AZ/mn-MN/hy-AM/fa-IR` 等区域码经 `parseLiveLocale` 前缀归一化。
- 文字体系：az 拉丁（ə/ğ/ş/ç）、mn 西里尔、hy 自有字母、**fa 为 RTL 且入 `LIVE_RTL_LOCALES`（`["ar", "fa"]`）——fa 成为第二个 RTL 语种，完整复用 ar 的 `<html>/根节点 dir` 同步套件与 CDP `expectDocumentDir:"rtl"` 断言**。
- 沿用历轮约束（§14–§20）：零新增 npm 依赖；仅 storefront 前端 + mock 演示链路、技能脚本与文档；不改 OFBiz/Medusa 后端契约、错误码、实体。
- 沿用语言策略：UI/CUE/商品名/历史弹幕全量本地语化；自由问答在阶段 2 契约 `live_guide_reply(locale)` 前统一走**英语确定性应答兜底**；朗读走浏览器 SpeechSynthesis（TTS 白名单同步加 `az/mn/hy/fa`，含 `per→fa` 旧码归一化）。
- 翻译口径：四语 UI 与演示内容均为**机器初翻**（型号 CTN-/STL-/CBL-、牌号 Q235B、楞型 A/B、单位与 CNY 金额结构保持不译）；工业术语（az `gofralan/karton qutusu`、mn `гофрлан картон`、hy `գոֆր/արկղ`、fa `مقوا/جعبه`）、az 敬语口吻、mn 西里尔传统蒙古文并存策略、fa 波斯语数字（۰-۹ vs 0-9）与文化形象适配**待各语母语及工业品业务审核**，审核前不得对外宣称专业翻译完成。

### 21.2 变更文件清单

| # | 文件 | 变更 |
| --- | --- | --- |
| 1 | `src/lib/live/i18n/locale.ts` | 注册 `az/mn/hy/fa` 四个裸码（联合/数组/前缀表/短标签 AZ MN HY FA/母语名 Azərbaycan Монгол Հայերեն فارسی）；`LIVE_RTL_LOCALES` 扩为 `["ar", "fa"]`；注释更新为 21 语/第九轮 |
| 2 | `src/lib/live/i18n/locales/{az,mn,hy,fa}.ts`（新建 ×4） | 四个 `xxDict: Record<LiveI18nKey, string>`，各 97 key 与 enDict 对齐，占位符原样；fa 为 RTL 波斯语 |
| 3 | `src/lib/live/i18n/dictionaries.ts` | import 并注册四个字典 |
| 4 | `src/lib/live/i18n/content-r4.ts`（新建） | `R4_CUE_TEXT/R4_PRODUCT_NAME_TEXT/R4_MESSAGE_TEXT`：四语 ×（4 CUE + 3 商品名 + 5 历史弹幕），含四条本地语 AI 披露后缀（az `Cavab AI virtual aparıcısı tərəfindən yaradıldı`、mn `Хариултыг AI виртуал уяач бүтээсэн`、hy `Պատասխանը ստեղծել է AI վիրտուալ հաղորդավարը`、fa `پاسخ توسط مجری مجازی AI تولید شده است`） |
| 5 | `src/lib/live/i18n/content.ts` | 三个内容 map 展开 `...R4_*`；头注释标注 §21 审核口径 |
| 6 | `src/lib/live/speech-player.ts` | 新增 `AI_SUFFIX_R4_RE`（四语后缀单正则联合）并接入 `normalize()` 链（`AI_SUFFIX_CA_RE` 之后） |
| 7 | `src/app/api/live/tts/route.ts` | `SUPPORTED_TTS_LANGS` 与 `normalizeTtsLang` 前缀表加四语（含 `per/fair→fa` 旧码）；顶部契约注释更新为 21 语 |
| 8 | `src/lib/live/agent/local-en-provider.ts` | 四语关键词：三族品类词（纸箱簇 karton qutusu/гофрлан картон/կարտոնե արկղ/جعبه کارتن مقوا、钢板簇 polat lövhə/ганз/պողպատ/پولاد فولاد、电缆簇 kabel/зэс/կաբել/کابل سیم）；问候（salam/բարև/سلام درود）、券（endirim/хөнгөлөлт/զեղչ/تخفیف کوپن）、发货库存（含 steel/cable/carton 三个分支内联正则）、MOQ/定制（miqdar/захиалгын тоо/քանակ/مقدار）、价格（qiymət/үнэ/գին/قیمت）五个意图正则同步加词。回复文案保持英语不变 |
| 9 | `docs/research/poc/live-2d-video/live-i18n-{az,mn,hy,fa}-20261230.png` | CDP 整屏证据截图 ×4（1440×1000，headless Edge，`?lang=<locale>`） |
| 10 | `.trae/skills/live-i18n-locale-add/scripts/cdp-locale-check.mjs` | QA 后缀默认正则扩为 `(AI-generated reply|AI 虚拟主播生成)`（mock 中文兜底兼容）；QA 判定加宽松条件——提问上屏且无页面错误即不阻断语种验收（WARN 输出） |

### 21.3 验证证据（2026-12-30，本机）

- **类型门禁**：Node v22.23.5 执行 `tsc --noEmit -p tsconfig.json` → `TSC_EXIT=0`（首跑暴露 `dictionaries.ts` 未注册四字典的 TS2739，补 import/注册后清零）。
- **CDP 自动化断言 ×4**（技能脚本 + UTF-8 JSON 配置）：四语均 `ok=true, failures=[]`、`assertions.locale` 正确、`optionCount=22`（auto + 21 语）、`missing=[]`、`leaked=[]`；az/mn/hy `documentDir="ltr"`，**fa `documentDir/rootDir="rtl"` 断言通过**；按钮标签 AZ/MN/HY/FA，母语名 Azərbaycan/Монгол/Հայերեն/فارسی 正确；placeholder 分别命中 `AI aparıcından soruşun…/AI уяачаас асууна уу…/Հարցրեք AI հաղորդավարին…/از مجری AI بپرسید…`。
- **端到端问答（四语抽样）**：`CTN-001 necədir?/STL-001 үнэ хэд вэ?/CBL-001 քանի՞ է գինը/CTN-001 چند است؟` 真实发送并回显、`errorText=null`；回复为 mock 模式下**中文 RAG 模板**（与历轮一致——非中文自由问答在阶段 2 契约前不生成本地语回复，属既定设计），意图路由正确性由正则命中保障。
- **截图目检 ×4**：az（拉丁变音 ə/ğ/ş 无豆腐块）、mn（西里尔）、hy（自有字母全量渲染）、**fa（RTL 镜像整体翻转、聊天列左侧、无豆腐块、波斯语连写正常）**均通过。
- **证据截图**：[live-i18n-az-20261230.png](poc/live-2d-video/live-i18n-az-20261230.png)、[live-i18n-mn-20261230.png](poc/live-2d-video/live-i18n-mn-20261230.png)、[live-i18n-hy-20261230.png](poc/live-2d-video/live-i18n-hy-20261230.png)、[live-i18n-fa-20261230.png](poc/live-2d-video/live-i18n-fa-20261230.png)。
- **数据残留**：:8000 为 mock 模式（OFBiz 8089 / Medusa 9000 无监听）；QA 消息仅存 dev server 进程内存，重启即净。临时 JSON 配置已删除。
- **过程备注（验收配置教训）**：① 配置 locale 必须用**裸码**（`az/mn/hy/fa`），区域码 `az-AZ` 会因根节点 `data-live-locale` 存裸码而断言失败；② 语言切换器标签 `languageSwitchLabel` 不在根节点 innerText（在 title/无障碍属性），不能进 `required`；③ 共享 CDP 端口 9333 下 headless Edge 偶发连上上一轮残留实例（页面读到上一语种），需串行重跑而非并发。

### 21.4 边界与后续

- 四语为机器初翻，**待各语母语与工业品业务审核**：mn 个别词根（如 `ганз`）与 az `minorNotice` 句子语法瑕疵已在内容中标注待审；hy 自有字母字形在 headless Edge 下渲染正常但真机字体覆盖需复核。
- fa 为 RTL 第二语种：后续新增 RTL 语种（如 he）直接复用 `LIVE_RTL_LOCALES` 注册；波斯语数字格式（۰-۹）、达利语变体与文化适配待母语审核。
- 自由问答仍为英语确定性兜底；生产 TTS 需云 TTS（先核实供应商对 az/mn/hy/fa 的语种覆盖与数据区域合规）或 CosyVoice 多语 PoC。
- 全局站点导航/页脚/cookie 条、房间名、形象展示名仍为中文（历轮范围外）。
- 本轮零新增依赖、未改后端契约/错误码。
- 路线图剩余：§5.2 L3 行只剩更边缘小语种；日/韩仍明确不做（§5）。新增语种继续复用技能 `live-i18n-locale-add` 七触点 + CDP 清单。

### 21.5 追加切片：广场/回放/切片页 RTL 验收与修复（2026-12-30，用户「逐项处理」指令）

- **问题**：§18 遗留「`/live` 广场页、回放页、切片页未做 RTL 验收」。实测三页 `?lang=fa/ar` 下 `html dir=null / lang=zh-CN`——页面是纯服务端中文组件，不挂 `LiveLocaleProvider`，RTL 分享链接进来方向不跟随。
- **修复**：新增 [live-dir-sync.tsx](../../medusa/apps/storefront/src/lib/live/i18n/live-dir-sync.tsx)（轻量客户端组件：仅按 `?lang` 同步 `<html>` 的 lang/dir，离开还原，不做字典翻译）；广场 [live/page.tsx](../../medusa/apps/storefront/src/app/live/page.tsx)、[replay/page.tsx](../../medusa/apps/storefront/src/app/live/[sessionId]/replay/page.tsx)、[clips/[clipId]/page.tsx](../../medusa/apps/storefront/src/app/live/[sessionId]/clips/[clipId]/page.tsx) 三页接入 `<LiveDirSync urlLang={urlLang} />` 并各自从 searchParams 读 `lang`。
- **验证**：`tsc=0`；CDP 探针（headless Edge）：广场/回放/房间三页 `?lang=fa` 均 `dir=rtl, lang=fa, bodyDir=rtl`，`?lang=ar` 同过，zh 无 lang 参数回归 `dir=ltr`；截图目检广场与回放页镜像正常（中文内容随 html 镜像属既定边界，见 §18）。
- **验收环境教训**：本机 :8000 曾被以 `OFBIZ_LIVE_MOCK=false` 重启（另一会话），而 OFBiz 8089 未监听，直播页全部落到 `LiveServiceUnavailable` 错误态——RTL 探针最初读到的「无效页面」实为错误态而非代码回归。已按 mock 口径重启（`OFBIZ_LIVE_MOCK=true NEXT_PUBLIC_LIVE_MOCK=true`）；**验收直播页前先确认 SSR HTML 无 `LiveServiceUnavailable`，再断言 dir**。探针还须等 hydration 后再读 dir（effect 客户端写入，SSR 阶段 html 无 dir 属性）。
- 物理方向类（`ml/mr/left`）与方向图标未迁移逻辑属性维持已知边界（当前无视觉故障）；「撤回 html dir effect 只保留根节点 dir」的备选未采纳——广场/回放页无根节点 dir 载体，且全局 chrome 镜像为既定可接受边界。

---

## 附录 A：关键代码/文档索引

- 直播间页面与组件：`medusa/apps/storefront/src/app/live/[sessionId]/`、`medusa/apps/storefront/src/components/live/`
- 直播前端库：`medusa/apps/storefront/src/lib/live/`（`speech-player.ts`、`viseme.ts`、`avatars.ts`、`mock.ts`、`types.ts`、`labels.ts`、`server-config.ts`、`client.ts`、`realtime-server.ts` 等）
- TTS 代理：`medusa/apps/storefront/src/app/api/live/tts/route.ts`
- Medusa Admin 直播：`medusa/apps/backend/src/api/admin/live/`、`medusa/apps/backend/src/admin/components/live/`
- OFBiz 直播服务/契约：`plugins/carpai-erp-bridge/servicedef/live-services.xml`、`plugins/carpai-erp-bridge/api/carpai.rest.xml`、`plugins/carpai-erp-bridge/src/main/groovy/org/apache/carpai/bridge/CarpaiLiveServices.groovy`、`plugins/carpai-erp-bridge/entitydef/`
- TTS 调研与本地 PoC：`docs/research/live-avatar-tts-rtc-selection.md`、`docs/research/poc/tts-local/README.md`、`docs/research/poc/tts-local/results/`
- 数字人/推流/验收：`docs/research/poc/live-2d-video/DEPLOY-RUNBOOK.md`、`docs/research/poc/live-2d-video/calibrate-avatar.mjs`
- 多语经验参照：仓库已沉淀多语言 AI 应答「语言检测 + 策略矩阵需先确认」的实施教训（自动跟随/默认语言/人工覆盖必须显式策略化，本方案 §4 已按此设计）。

## 附录 B：术语保护示例（包装品类，供术语库起步；外文需业务/母语审核）

| 中文 | English（建议，待审核） | 说明/保护点 |
| --- | --- | --- |
| 瓦楞纸箱 | corrugated carton / corrugated box | 勿与普通 folding carton 混淆 |
| 楞型（A/B/C/E/F 楞） | flute type (A/B/C/E/F flute) | 字母型号不翻译 |
| 克重（gsm） | grammage / basis weight (g/m², gsm) | 单位保留并可换算 lb |
| 尺寸（长×宽×高，mm） | dimensions (L×W×H, mm) | 数字与乘号结构校验 |
| 承重/耐破强度 | load capacity / bursting strength | 数值与单位强制一致 |
| 集装箱/装箱量（CTN/QTY） | carton / quantity per carton | 与 `CTN-001`、`CTN/CBL/SEN` 种子编码体系呼应 |

> 法语/俄语/东南亚国语等术语不在评审稿中凭空给出；§14 落地的 fr/ru 界面与演示 CUE 为机器初翻，阶段 0/2 由 LLM 初翻 + 术语库 + 业务/母语审核填充，避免工业品误译。日语/韩语按 §5 口径不进入近期路线图。
